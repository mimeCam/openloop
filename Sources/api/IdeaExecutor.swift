import Vapor
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import shared

private let log = PrintLog(module: "ideas")

// MARK: - The executor (v2: the idea file is the seat — no RAM state, claims travel with the files)

typealias IdeaInfo = IdeaHandler.IdeaInfo

enum IdeaExecutor {

    private static let tickSecs = 60.0
    private static var askDeadlineSecs = 60.0 * 60
    /// Legit workflows run 2–10 h — the cap exists for hangs, not pace.
    private static var runDeadlineSecs = 60.0 * 60 * 12
    /// Must exceed ask + run deadlines plus clock skew — never steal a live turn; a dead executor wedges the rotation at most this long.
    private static let claimValiditySecs = 60.0 * 60 * 14
    private static let replyCap = 4096
    private static let readRetryDelayMs = 50

    private typealias Ask = @Sendable (IdeaInfo, Workflow) async -> String?
    private typealias Run = @Sendable (IdeaInfo, String) async throws -> Void

    static func loop(logger: Logger) async {
        while true {
            await tick(logger: logger)
            try? await Task.sleep(for: .seconds(tickSecs))
        }
    }

    /// One turn boundary — the engine gate sits BEFORE the scan (a paused engine starts no turns); `scan`/`process` are the sanity seam.
    private static func tick(
        logger: Logger,
        scan: @escaping @Sendable (Logger) async -> IdeaInfo? = { logger in
            await queueHead(logger: logger)
        },
        process: @escaping @Sendable (IdeaInfo, Logger) async -> Void = { idea, logger in
            await processOne(idea, logger: logger)
        }
    ) async {
        if await enginePaused() { return }
        guard let head = await scan(logger) else { return }
        await process(head, logger)
    }

    // MARK: - Engine pause (the machine-level lever — one tiny file, no RAM state)

    /// Absent or unreadable flag = not paused — a fresh machine never starts paused; a wedged flag must never wedge the queue (fail-open, llms.txt).
    static func enginePaused() async -> Bool {
        await loadEngineStateWithRetry(engineStateFile)?.paused ?? false
    }

    /// The pause/resume routes' write — first use provisions the folder (fresh machine) plus its shielding .gitignore.
    static func setEnginePaused(_ paused: Bool) async throws {
        let dir = engineStateFile.removingLastComponent()
        guard PathIO.createDirectoryIfNotExists(atPath: dir.string) else {
            throw Abort(.internalServerError, reason: "Failed to create the ideas engine state folder: \(dir.string)")
        }
        ensureMachineStateGitignore(at: dir)
        try await FileLoader.saveIdeaEngineState(IdeaEngineState(paused: paused), at: engineStateFile)
    }

    // MARK: - Project pause (gate 2 — one file per project; travels with the project, unlike the machine flag)

    /// Same fail-open rule as the machine flag: absent/unreadable = not paused. Same file NAME, different folder — `<project>/.openloop/state-ideas.json5` is deliberately NOT gitignored (the worker's `.openloop/.gitignore` lists `state.json5` as an exact name), so the hold travels with the project exactly like its `ideas/` do.
    static func projectIdeasPaused(at instancePath: String) async -> Bool {
        await loadEngineStateWithRetry(projectIdeasFlagFile(instancePath))?.paused ?? false
    }

    /// The pause/resume routes' write — provisions `<project>/.openloop` (a project can be paused before its first idea). Last-write-wins like the machine flag: toggles, no claim protocol.
    static func setProjectIdeasPaused(_ paused: Bool, at instancePath: String) async throws {
        let dir = Paths.objectsRoot(forInstance: instancePath)
        guard PathIO.createDirectoryIfNotExists(atPath: dir.string) else {
            throw Abort(.internalServerError, reason: "Failed to create the instance data folder: \(dir.string)")
        }
        try await FileLoader.saveIdeaEngineState(IdeaEngineState(paused: paused), at: projectIdeasFlagFile(instancePath))
    }

    /// One retry beats one miss: the read may hit a pause route's flock'd write window — works for either seat.
    private static func loadEngineStateWithRetry(_ fp: FilePath) async -> IdeaEngineState? {
        if let first = await FileLoader.loadIdeaEngineStateIfReadable(fp) { return first }
        try? await Task.sleep(for: .milliseconds(readRetryDelayMs))
        return await FileLoader.loadIdeaEngineStateIfReadable(fp)
    }

    private static func projectIdeasFlagFile(_ instancePath: String) -> FilePath {
        Paths.objectsRoot(forInstance: instancePath).appending(ideasStateFileName)
    }

    private static func queueHead(logger: Logger) async -> IdeaInfo? {
        let paths: [String]
        do { paths = try await machineInstancePaths() }
        catch {
            logger.warning("ideas: queue scan failed — no rotation this tick: \(error)")
            return nil
        }
        let all = await collectRotationPool(paths: paths, logger: logger)
        return queueHead(all, now: Date().timeIntervalSinceReferenceDate)
    }

    /// The scan loop, gate 2 included: a held project's ideas never join the pool. Collect first, read its flag only if it has any — a project with no ideas costs zero extra reads.
    private static func collectRotationPool(paths: [String], logger: Logger) async -> [IdeaInfo] {
        var all: [IdeaInfo] = []
        for path in paths {
            let ideas: [IdeaInfo]
            do { ideas = try await IdeaHandler().collectIdeas(at: path, logger: logger) }
            catch {
                logger.warning("ideas: skipping instance at \(path): \(error)")
                continue
            }
            guard ideas.notEmpty else { continue }
            if await projectIdeasPaused(at: path) { continue } // gate 2 — the project's own hold
            all += ideas
        }
        return all
    }

    /// The disk is the seat: a fresh running claim (any machine's) blocks the tick; a stale one is reclaimed — scheduled as idle, healed by the next claim write.
    private static func queueHead(_ all: [IdeaInfo], now: Double) -> IdeaInfo? {
        let live = all.filter { $0.state == .running && !claimable($0, now: now) }
        if live.notEmpty { return nil }
        let pool = all
            .filter { FilePath($0.instance_id) != Paths.globalShareRoot } // the share is a library, not a run target
            .filter { claimable($0, now: now) }
            .map { $0.state == .running ? asIdle($0) : $0 }
        return IdeaHandler().queueOrder(pool).first
    }

    private static func claimable(_ idea: IdeaInfo, now: Double) -> Bool {
        claimable(idea.state, stamp: idea.last_executed_at.map(msToRefDate), now: now)
    }

    private static func claimable(_ state: IdeaState, stamp: Double?, now: Double) -> Bool {
        switch state {
        case .idle: return true
        case .running:
            guard let stamp else { return true } // a running claim with no stamp is unknowable — it must never wedge the seat
            return stamp < now - claimValiditySecs
        case .paused: return false
        }
    }

    /// Inverse of IdeaHandler's unixMs — the wire stamp is ms, the file stamp is a reference-date Double.
    private static func msToRefDate(_ ms: Int64) -> Double {
        Date(timeIntervalSince1970: Double(ms) / 1000).timeIntervalSinceReferenceDate
    }

    private static func asIdle(_ idea: IdeaInfo) -> IdeaInfo {
        var copy = idea
        copy.state = .idle
        return copy
    }

    private static func processOne(
        _ idea: IdeaInfo, logger: Logger,
        ask: @escaping Ask = { i, w in await askAgentForSubtask(i, w) },
        run: @escaping Run = { i, s in try await runWorkflow(i, s) }
    ) async {
        do {
            try await claim(idea)
            let wf = try await ownWorkflow(of: idea)
            let subtask = try await decideSubtask(idea, wf: wf, ask: ask)
            try await appendAndSave(idea, subtask: subtask)
            try await withDeadline(runDeadlineSecs) { try await run(idea, subtask) }
        } catch {
            logger.warning("ideas: rotated `\(idea.id)` at \(idea.instance_id): \(error)")
        }
        await release(idea, logger: logger)
    }

    /// The claim IS the stamp: `state: running` + `last_executed_at` now — both rotate the idea for every machine at once.
    private static func claim(_ idea: IdeaInfo) async throws {
        try throwIfShareIdea(idea)
        let fp = ideaFile(idea)
        guard var fresh = await loadIdeaWithRetry(fp) else {
            throw IdeaRotateError("idea file unreadable: \(fp.string)")
        }
        let now = Date().timeIntervalSinceReferenceDate
        guard claimable(fresh.state, stamp: fresh.lastExecutedAt, now: now) else {
            throw IdeaRotateError("idea is `\(fresh.state.rawValue)`, not claimable")
        }
        fresh.state = .running
        fresh.lastExecutedAt = now
        try await FileLoader.saveIdea(fresh, at: fp)
    }

    /// Running → idle; a pause written mid-turn sticks. The stamp already landed at claim.
    private static func release(_ idea: IdeaInfo, logger: Logger) async {
        guard var fresh = await loadIdeaWithRetry(ideaFile(idea)) else { return }
        guard fresh.state == .running else { return }
        fresh.state = .idle
        do { try await FileLoader.saveIdea(fresh, at: ideaFile(idea)) }
        catch { logger.warning("ideas: release save failed for `\(idea.id)`: \(error)") }
    }

    private static func decideSubtask(_ idea: IdeaInfo, wf: Workflow, ask: @escaping Ask) async throws -> String {
        let raw = try await withDeadline(askDeadlineSecs) { await ask(idea, wf) }
        guard let subtask = raw.flatMap(normalizeReply) else {
            throw IdeaRotateError("agent gave no usable subtask")
        }
        assert(subtask.notEmpty)
        return subtask
    }

    private static func throwIfShareIdea(_ idea: IdeaInfo) throws {
        if FilePath(idea.instance_id) == Paths.globalShareRoot {
            throw IdeaRotateError("the global share is a library, not a run target")
        }
    }

    private static func ownWorkflow(of idea: IdeaInfo) async throws -> Workflow {
        guard isSafeId(idea.workflow_id) else {
            throw IdeaRotateError("unsafe workflow id `\(idea.workflow_id)`")
        }
        let dir = Paths.objectsRoot(forInstance: idea.instance_id).appending("workflows")
        guard let wf = await FileLoader.loadWorkflowIfReadable(dir.appending("\(idea.workflow_id).\(json)")) else {
            throw IdeaRotateError("workflow `\(idea.workflow_id)` is gone")
        }
        guard wf.everySecs == 0 else {
            throw IdeaRotateError("workflow `\(idea.workflow_id)` is scheduled (every_secs=\(wf.everySecs))")
        }
        return wf
    }

    private static func appendAndSave(_ idea: IdeaInfo, subtask: String) async throws {
        let fp = ideaFile(idea)
        guard var fresh = await loadIdeaWithRetry(fp) else {
            throw IdeaRotateError("idea file unreadable: \(fp.string)")
        }
        fresh.miniSubtasks.append(subtask)
        try await FileLoader.saveIdea(fresh, at: fp)
    }

    private static func ideaFile(_ idea: IdeaInfo) -> FilePath {
        assert(isSafeId(idea.id), "idea ids are file names")
        return IdeaHandler().ideasDir(idea.instance_id).appending("\(idea.id).\(json)")
    }

    /// One retry beats one skip: the read may hit another writer's flock'd write window.
    static func loadIdeaWithRetry(_ fp: FilePath) async -> Idea? {
        if let first = await FileLoader.loadIdeaIfReadable(fp) { return first }
        try? await Task.sleep(for: .milliseconds(readRetryDelayMs))
        return await FileLoader.loadIdeaIfReadable(fp)
    }

    // MARK: production wiring (the two execs; override both in sanity runs)

    private static func askAgentForSubtask(_ idea: IdeaInfo, _ wf: Workflow) async -> String? {
        await AgentBridge.askAgent(
            wf.agent,
            prompt: subtaskPrompt(text: idea.text, lastTen: idea.mini_subtasks ?? []),
            instancePath: idea.instance_id
        )
    }

    private static func runWorkflow(_ idea: IdeaInfo, _ subtask: String) async throws {
        _ = try await AgentBridge.runWorkflowViaRunner(
            instancePath: idea.instance_id, workflowId: idea.workflow_id, ask: subtask
        )
    }

    private static func withDeadline<T: Sendable>(
        _ secs: Double, _ op: @escaping @Sendable () async throws -> T
    ) async throws -> T {
        try await withThrowingTaskGroup(of: T.self) { group in
            group.addTask { try await op() }
            group.addTask { try await Task.sleep(for: .seconds(secs)); throw IdeaRotateError("timed out") }
            guard let first = try await group.next() else {
                assertionFailure("a two-task group always yields one result")
                throw IdeaRotateError("deadline group yielded no result")
            }
            group.cancelAll()
            return first
        }
    }

    // MARK: pure pieces (sanity-run drivable without any real agent)

    private static func normalizeReply(_ raw: String) -> String? {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines).unquotedOnce
        guard text.notEmpty else { return nil }
        return String(text.prefix(replyCap))
    }

    private static func subtaskPrompt(text: String, lastTen: [String]) -> String {
        let window = lastTen.suffix(miniSubtaskWindow)
        let history = window.isEmpty
            ? "(none yet — this is the first step)"
            : window.enumerated()
                .map { "\($0.offset + 1). \($0.element)" }
                .joined(separator: "\n")
        return """
        You tend ONE raw idea, piece by piece. Decide the next very small piece of work for it — the useful incremental iteration (micro-task) that drives towards the idea.

        THE IDEA (verbatim, from the user):
        `
        \(text)
        `

        MICRO-TASKS ALREADY DONE (oldest first, at most the last \(miniSubtaskWindow)):
        \(history)

        Kinds of micro-task to consider: identifying or standardizing components for later reuse; extending existing functionality; adding a UI element that may be needed in the future; improving  UX or creating shared UI components; implementing a reusable algorithm that is used from multiple hot paths; maintaining hot / critical code speed & resilience; hooking a dummy UI element to real business logic. Build on what is already done — never repeat a finished micro-task.
        
        Think of user's IDEA as final goal, achievable by hundreds of micro-tasks.
        
        Dont just plug something in randomly - find the next logical unit of work:
         - how does it fit with existing system?
         - dont just build smth new, dance from existing system:
            - by improving it 
            - extending it
            - and most of all - simplifying it
         - maintenance work is crucial 

        Reply with the next micro-task text ONLY: 1-3 short sentences. Your output will be used for direct task creation, hence output micro-task plain text, no preamble, no quotes - micro-task body only.
        """
    }
}

#if ISOLATED_RUN_IDEAS
// Isolated sanity run — enable via the ISOLATED_RUN_IDEAS + ISOLATED_RUN defines in Package.swift.
extension IdeaExecutor {

    static func runIsolatedSanity() async throws {
        print("OK. ISOLATED_RUN_IDEAS (executor) started.")
        let log = Logger(label: "sanity.ideas")
        try checkPromptBuilder()
        checkReplyHygiene()
        try await checkFullRotation(logger: log)
        try await checkRotationGates(logger: log)
        try await checkDeadline(logger: log)
        try await checkPauseMidRun(logger: log)
        checkClaimValidity()
        try await checkEnginePauseGate(logger: log)
        try await checkProjectPauseGate(logger: log)
        print("OK. ISOLATED_RUN_IDEAS (executor) completed.")
    }

    private static func checkPromptBuilder() throws {
        let p = subtaskPrompt(text: "nightly dark-mode", lastTen: [])
        assert(p.contains("nightly dark-mode"), "idea text rides verbatim")
        assert(p.contains("(none yet — this is the first step)"), "empty sediment renders")
        assert(p.contains("standardizing components"), "the micro-task kinds are named")
        let many = subtaskPrompt(text: "t", lastTen: (1...12).map { "step \($0)" })
        assert(many.contains("\(miniSubtaskWindow). step 12") && !many.contains("step 2"), "only the LAST \(miniSubtaskWindow) ride, numbered by window position")
        print("OK. ISOLATED_RUN_IDEAS (executor) C4: prompt builder.")
    }

    private static func checkReplyHygiene() {
        assert(normalizeReply("  \"Standardize the button\" \n") == "Standardize the button", "trim + unwrap")
        assert(normalizeReply("   ") == nil, "empty rejected")
        assert(normalizeReply(String(repeating: "x", count: replyCap + 100))?.count == replyCap, "cap enforced")
        print("OK. ISOLATED_RUN_IDEAS (executor) C5: reply hygiene.")
    }
}

private func seedExecutorFixture(ideas: [String]) throws -> String {
    let dir = NSTemporaryDirectory() + "openloop-ideas-executor-\(UUID().uuidString)"
    try FileManager.default.createDirectory(atPath: dir + "/.openloop/workflows", withIntermediateDirectories: true)
    try FileManager.default.createDirectory(atPath: dir + "/.openloop/ideas", withIntermediateDirectories: true)
    try "{name: \"Tend\", desc: \"d\", every_secs: 0, agent: \"a\", ask: \"\", levels: [[]]}"
        .write(toFile: dir + "/.openloop/workflows/wf.\(json)", atomically: true, encoding: .utf8)
    for (i, text) in ideas.enumerated() {
        try seedIdeaFile(Idea(text: text, workflowId: "wf", createdAt: Double(100 + i)),
                         id: "idea\(i)", at: dir)
    }
    return dir
}

/// Same on-disk shape as FileLoader.saveIdea (shared's encoder is internal to shared).
private func seedIdeaFile(_ idea: Idea, id: String, at dir: String) throws {
    let e = JSONEncoder()
    e.keyEncodingStrategy = .convertToSnakeCase
    e.outputFormatting = [.prettyPrinted, .withoutEscapingSlashes]
    try e.encode(idea).write(to: URL(fileURLWithPath: dir + "/.openloop/ideas/\(id).\(json)"), options: .atomic)
}

private func executorFixtureInfo(_ dir: String, logger: Logger) async throws -> [IdeaInfo] {
    try await IdeaHandler().collectIdeas(at: dir, logger: logger)
}

/// assert() autoclosures cannot await — sanity checks hop through this instead.
private func aassert(_ cond: Bool, _ msg: String) {
    assert(cond, msg)
}

private extension IdeaExecutor {

    private static func checkFullRotation(logger: Logger) async throws {
        let dir = try seedExecutorFixture(ideas: ["first idea", "second idea"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let ledger = SanityLedger(reply: "  \"Wire the settings toggle to the theme store\" ")
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger, ask: { i, w in await ledger.ask(i, w) }, run: { i, s in try await ledger.recordRun(i, s) })
        try await assertRotationLanded(ledger: ledger, dir: dir, headId: head.id, logger: logger)
        print("OK. ISOLATED_RUN_IDEAS (executor) C6: full rotation (claim → append → run → release).")
    }

    private static func assertRotationLanded(
        ledger: SanityLedger, dir: String, headId: String, logger: Logger
    ) async throws {
        let ran = await ledger.runLines
        aassert(ran == ["Wire the settings toggle to the theme store"], "the workflow ran the normalized subtask, got: \(ran)")
        try await assertIdeaFile(dir: dir, id: headId, {
            $0.state == .idle && $0.lastExecutedAt != nil
                && $0.miniSubtasks == ["Wire the settings toggle to the theme store"]
        }, "released idle with the claim stamp and the subtask saved")
        let next = IdeaHandler().queueOrder(try await executorFixtureInfo(dir, logger: logger)).first?.id
        aassert(next != headId, "the claim stamp drops the idea to the back")
    }

    private static func assertIdeaFile(dir: String, id: String, _ check: (Idea) -> Bool, _ what: String) async throws {
        let idea = try await FileLoader.loadIdeaAtPath(FilePath(dir).appending(".openloop/ideas/\(id).\(json)"))
        aassert(check(idea), "\(what) — got state `\(idea.state.rawValue)`, stamp \(String(describing: idea.lastExecutedAt))")
    }

    private static func checkRotationGates(logger: Logger) async throws {
        try await assertRotatesWithoutWorking(
            IdeaInfo(id: "s", text: "share", workflow_id: "wf", workflow_name: nil, created_at: 1,
                     instance_id: Paths.globalShareRoot.string, state: .idle,
                     last_executed_at: nil, steps: 0, mini_subtasks: nil),
            because: "share idea", logger: logger)
        let dir = try seedExecutorFixture(ideas: ["orphan"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        try FileManager.default.removeItem(atPath: dir + "/.openloop/workflows/wf.\(json)")
        let orphan = try await headOf(dir, logger: logger)
        try await assertRotatesWithoutWorking(orphan, because: "gone workflow", logger: logger)
        try await assertIdeaFile(dir: dir, id: orphan.id,
                                 { $0.state == .idle && $0.lastExecutedAt != nil },
                                 "a failed turn still releases + rotates")
        try "{name: \"S\", desc: \"d\", every_secs: 60, agent: \"a\", ask: \"\", levels: [[]]}"
            .write(toFile: dir + "/.openloop/workflows/wf.\(json)", atomically: true, encoding: .utf8)
        try await assertRotatesWithoutWorking(headOf(dir, logger: logger), because: "scheduled workflow", logger: logger)
        print("OK. ISOLATED_RUN_IDEAS (executor) C7: rotation gates (share, gone, scheduled).")
    }

    private static func headOf(_ dir: String, logger: Logger) async throws -> IdeaInfo {
        try IdeaHandler().queueOrder(await executorFixtureInfo(dir, logger: logger)).first!
    }

    private static func assertRotatesWithoutWorking(
        _ idea: IdeaInfo, because reason: String, logger: Logger
    ) async throws {
        let ledger = SanityLedger(reply: "x")
        await processOne(idea, logger: logger, ask: { i, w in await ledger.ask(i, w) }, run: { i, s in try await ledger.recordRun(i, s) })
        let asked = await ledger.askCount, ran = await ledger.runLines
        aassert(asked == 0 && ran.isEmpty, "\(reason) must rotate before any exec")
    }

    private static func checkDeadline(logger: Logger) async throws {
        let saved = askDeadlineSecs
        askDeadlineSecs = 0.2
        defer { askDeadlineSecs = saved }
        let dir = try seedExecutorFixture(ideas: ["slow"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let ledger = SanityLedger(reply: "late", askDelaySecs: 5)
        let t0 = Date()
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger, ask: { i, w in await ledger.ask(i, w) }, run: { i, s in try await ledger.recordRun(i, s) })
        try await assertDeadlineWon(ledger: ledger, t0: t0, dir: dir, headId: head.id)
        print("OK. ISOLATED_RUN_IDEAS (executor) C8: wall-clock deadline.")
    }

    private static func assertDeadlineWon(ledger: SanityLedger, t0: Date, dir: String, headId: String) async throws {
        aassert(Date().timeIntervalSince(t0) < 4, "the deadline won the race")
        let ran = await ledger.runLines
        aassert(ran.isEmpty, "a timed-out ask must never run")
        try await assertIdeaFile(dir: dir, id: headId,
                                 { $0.state == .idle && $0.lastExecutedAt != nil },
                                 "a timed-out turn still releases + rotates")
    }

    private static func checkPauseMidRun(logger: Logger) async throws {
        let dir = try seedExecutorFixture(ideas: ["pausable"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in
                             var mid = try await FileLoader.loadIdeaAtPath(fp) // the user pauses mid-run
                             mid.state = .paused
                             try await FileLoader.saveIdea(mid, at: fp)
                         })
        try await assertIdeaFile(dir: dir, id: head.id,
                                 { $0.state == .paused && $0.miniSubtasks == ["the step"] },
                                 "release keeps a pause written mid-run")
        print("OK. ISOLATED_RUN_IDEAS (executor) C9: mid-run pause sticks.")
    }

    private static func checkClaimValidity() {
        let now = Date().timeIntervalSinceReferenceDate
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        func info(_ id: String, _ state: IdeaState, _ stampMs: Int64?,
                  created: Int64 = 1, instance: String = "/p") -> IdeaInfo {
            IdeaInfo(id: id, text: "t", workflow_id: "wf", workflow_name: nil, created_at: created,
                     instance_id: instance, state: state, last_executed_at: stampMs,
                     steps: 0, mini_subtasks: nil)
        }
        aassert(queueHead([info("live", .running, nowMs)], now: now) == nil,
                "a fresh running claim holds the seat — any machine's")
        aassert(queueHead([info("dead", .running, 1000), info("rested", .idle, nil, created: 5000),
                           info("share", .idle, nil, instance: Paths.globalShareRoot.string)], now: now)?.id == "dead",
                "a stale claim is reclaimed; share ideas never head")
        aassert(queueHead([info("p", .paused, nil)], now: now) == nil, "paused ideas never head")
        print("OK. ISOLATED_RUN_IDEAS (executor) C10: claim validity (fresh holds, stale reclaims).")
    }

    /// The engine-level pause: fresh-machine read, write-time provisioning + shield, gate-before-scan, mid-run toggle, fail-open.
    private static func checkEnginePauseGate(logger: Logger) async throws {
        let saved = engineStateFile
        let dir = FilePath(NSTemporaryDirectory() + "openloop-ideas-engine-\(UUID().uuidString)")
        engineStateFile = dir.appending("state-ideas.\(json)")
        defer {
            engineStateFile = saved
            try? FileManager.default.removeItem(atPath: dir.string)
        }

        // fresh machine: no folder, no file — the engine reads as running
        aassert(!PathIO.isDirectoryExistent(atPath: dir.string), "the fixture starts with no state folder")
        aassert(await !enginePaused(), "missing state file = not paused (a fresh machine never starts paused)")

        // pause provisions the (missing) folder + shield, and gates BEFORE the scan
        try await setEnginePaused(true)
        aassert(PathIO.isDirectoryExistent(atPath: dir.string), "the write provisions the state folder")
        aassert(try String(contentsOfFile: dir.appending(".gitignore").string, encoding: .utf8) == "*\n",
                "the state folder carries a blanket .gitignore shield")
        let scans = ScanCounter()
        await tick(logger: logger, scan: { _ in await scans.bumpAndEnd() })
        aassert(await scans.count == 0, "a paused engine never scans — no claim, ever")

        // resume: the next tick scans again — the head is claimable
        try await setEnginePaused(false)
        await tick(logger: logger, scan: { _ in await scans.bumpAndEnd() })
        aassert(await scans.count == 1, "an unpaused engine scans — the head is claimed next tick")

        // pausing the ENGINE mid-run: the turn in flight is untouched — completes and releases
        try await checkEnginePauseMidRun(logger: logger)
        await tick(logger: logger, scan: { _ in await scans.bumpAndEnd() })
        aassert(await scans.count == 1, "the mid-run engine pause stuck — the gate is closed again")

        // garbage must fail open — a wedged flag never wedges the queue
        try "{ not json5".write(toFile: engineStateFile.string, atomically: true, encoding: .utf8)
        aassert(await !enginePaused(), "an unreadable state file fails open")
        print("OK. ISOLATED_RUN_IDEAS (executor) C11: engine pause gate (provision, fail-open, mid-run).")
    }

    private static func checkEnginePauseMidRun(logger: Logger) async throws {
        let dir = try seedExecutorFixture(ideas: ["engine-pausable"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in try await setEnginePaused(true) }) // the user pauses the ENGINE mid-run
        try await assertIdeaFile(dir: dir, id: head.id,
                                 { $0.state == .idle && $0.miniSubtasks == ["the step"] },
                                 "an engine pause mid-run lets the turn finish and release")
        aassert(await enginePaused(), "the mid-run engine pause stuck — the next tick gates")
    }

    /// The project-level pause (gate 2): a held project's ideas never join the pool while others rotate; the write provisions the folder; garbage fails open; a hold written mid-run lets the turn finish.
    private static func checkProjectPauseGate(logger: Logger) async throws {
        let dirA = try seedExecutorFixture(ideas: ["alpha idea"])
        let dirB = try seedExecutorFixture(ideas: ["beta idea"])
        defer {
            try? FileManager.default.removeItem(atPath: dirA)
            try? FileManager.default.removeItem(atPath: dirB)
        }
        let flagA = FilePath(dirA).appending(".openloop/state-ideas.\(json)")

        // fresh projects, no flag anywhere — both ideas join the pool
        let fresh = await collectRotationPool(paths: [dirA, dirB], logger: logger)
        aassert(fresh.count == 2, "fresh projects — both ideas pool, got \(fresh.count)")

        // pause A at file level — its idea never heads while B rotates
        try "{paused: true}".write(toFile: flagA.string, atomically: true, encoding: .utf8)
        let held = await collectRotationPool(paths: [dirA, dirB], logger: logger)
        aassert(held.count == 1 && held[0].instance_id == dirB,
                "a held project's ideas never join the pool — B rotates alone, got \(held.map(\.instance_id))")

        // the write API provisions <project>/.openloop (a project can be paused before its first idea) and the read reads it back
        let dirC = NSTemporaryDirectory() + "openloop-ideas-project-\(UUID().uuidString)"
        defer { try? FileManager.default.removeItem(atPath: dirC) }
        let flagC = FilePath(dirC).appending(".openloop/state-ideas.\(json)")
        aassert(!PathIO.isDirectoryExistent(atPath: FilePath(dirC).appending(".openloop").string),
                "fixture C starts with no .openloop")
        try await setProjectIdeasPaused(true, at: dirC)
        aassert(PathIO.isFileExistent(atPath: flagC.string),
                "the write provisions the folder and lands the flag file")
        aassert(await projectIdeasPaused(at: dirC), "the read reads back the write")
        try await setProjectIdeasPaused(false, at: dirA)
        aassert(await !projectIdeasPaused(at: dirA), "resume clears the hold")

        // garbage must fail open — a wedged project flag never wedges the queue
        try "{ not json5".write(toFile: flagA.string, atomically: true, encoding: .utf8)
        let failedOpen = await collectRotationPool(paths: [dirA, dirB], logger: logger)
        aassert(failedOpen.count == 2, "an unreadable project flag fails open, got \(failedOpen.count)")

        // a project hold written MID-RUN: the turn in flight completes and releases
        try await checkProjectPauseMidRun(logger: logger)
        print("OK. ISOLATED_RUN_IDEAS (executor) C12: project pause gate (hold, fail-open, mid-run).")
    }

    private static func checkProjectPauseMidRun(logger: Logger) async throws {
        let dir = try seedExecutorFixture(ideas: ["project-pausable"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in try await setProjectIdeasPaused(true, at: dir) }) // the user holds the PROJECT mid-run
        try await assertIdeaFile(dir: dir, id: head.id,
                                 { $0.state == .idle && $0.miniSubtasks == ["the step"] },
                                 "a project pause mid-run lets the turn finish and release")
        let pool = await collectRotationPool(paths: [dir], logger: logger)
        aassert(pool.isEmpty, "after the mid-run hold the project's ideas stay out of the pool")
    }
}

/// Tick-scan probe: counts scans, always answers "queue empty" — the sanity tick can never reach a real processOne.
actor ScanCounter {
    private var n = 0
    func bumpAndEnd() -> IdeaInfo? {
        n += 1
        return nil
    }
    var count: Int { n }
}

actor SanityLedger {
    private var asks = 0
    private var runs: [String] = []
    private let reply: String
    private let askDelaySecs: Double

    init(reply: String, askDelaySecs: Double = 0) {
        self.reply = reply
        self.askDelaySecs = askDelaySecs
    }

    func ask(_ idea: IdeaInfo, _ wf: Workflow) async -> String? {
        if askDelaySecs > 0 { try? await Task.sleep(for: .seconds(askDelaySecs)) }
        asks += 1
        return reply
    }

    func recordRun(_ idea: IdeaInfo, _ subtask: String) async throws {
        runs.append(subtask)
    }

    var askCount: Int { asks }
    var runLines: [String] { runs }
}
#endif

private struct IdeaRotateError: Error, CustomStringConvertible {
    let message: String
    init(_ message: String) { self.message = message }
    var description: String { message }
}

/// One name, two seats — the machine flag (file scope: same-file readers + the sanity seam that swaps it for a temp fixture) and every project flag (`projectIdeasFlagFile`) both write `state-ideas.json5`.
private let ideasStateFileName = "state-ideas.\(json)"

private var engineStateFile = Paths.machineStateRoot
    .appending(ideasStateFileName)

private let machineStateGitignoreRule = "*\n"

/// The state folder's shield, same idea as the worker's `.openloop/.gitignore` (openloop.swift) — machine-local state must never commit.
private func ensureMachineStateGitignore(at dir: FilePath) {
    let fp = dir.appending(".gitignore")
    if PathIO.isFileExistent(atPath: fp.string) { return }
    let created = FileManager.default.createFile(atPath: fp.string, contents: Data(machineStateGitignoreRule.utf8))
    // assert() compiles out in release — without this line a failed shield write is invisible.
    if !created { log.err("ideas: machine-state shield write failed at \(fp.string) — state under it may try to commit") }
    assert(created)
}

private extension String {
    /// One symmetric surrounding double-quote pair off — agents love to wrap.
    var unquotedOnce: String {
        count >= 2 && hasPrefix("\"") && hasSuffix("\"")
            ? String(dropFirst().dropLast()) : self
    }
}
