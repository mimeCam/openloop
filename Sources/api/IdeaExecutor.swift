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
    // The deadline `var`s are the isolated-sanity seam — `checkDeadline` (IdeaExecutorSanity.swift) shrinks `askDeadlineSecs` to prove a timeout in seconds.
    static var askDeadlineSecs = 60.0 * 60
    /// Legit workflows run 2–10 h — the cap exists for hangs, not pace.
    private static var runDeadlineSecs = 60.0 * 60 * 12
    /// The post-run minimization is a text pass, but a huge output can take a while.
    private static var minimizeDeadlineSecs = 60.0 * 15
    /// Must exceed ask + run + minimize deadlines plus clock skew — never steal a live turn; a dead executor wedges the rotation at most this long.
    private static let claimValiditySecs = 60.0 * 60 * 14
    static let replyCap = 4096 // internal: the sanity reply-hygiene check sizes its fixture against it

    /// Throwing: a failed ask must reach the idea file as an error, not as "no reply".
    typealias Ask = @Sendable (IdeaInfo, Workflow) async throws -> String?
    /// Returns the workflow's raw output — the micro-task's id rides the run to the runner; the turn hands the output to the minimizer right after.
    typealias Run = @Sendable (IdeaInfo, MiniSubtask) async throws -> String
    /// The post-run text pass: (idea, micro-task text, raw workflow output) → the minimized note.
    typealias Minimize = @Sendable (IdeaInfo, String, String) async throws -> String?

    static func loop(logger: Logger) async {
        while true {
            await tick(logger: logger)
            try? await Task.sleep(for: .seconds(tickSecs))
        }
    }

    /// One turn boundary — the engine gate sits BEFORE the scan (a paused engine starts no turns); `scan`/`process` are the sanity seam.
    static func tick(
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

    /// Same fail-open rule as the machine flag: absent/unreadable = not paused; same file NAME, different folder — the worker's `.gitignore` ignores `state.json5` by exact name, so the hold travels with the project.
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
        await FileLoader.withReadRetry { await FileLoader.loadIdeaEngineStateIfReadable(fp) }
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
    static func collectRotationPool(paths: [String], logger: Logger) async -> [IdeaInfo] {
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
    static func queueHead(_ all: [IdeaInfo], now: Double) -> IdeaInfo? {
        let live = all.filter { $0.state == .running && !claimable($0, now: now) }
        if live.notEmpty { return nil }
        let pool = all
            .filter { FilePath($0.instanceId) != Paths.globalShareRoot } // the share is a library, not a run target
            .filter { claimable($0, now: now) }
            .map { $0.state == .running ? asIdle($0) : $0 }
        return IdeaHandler().queueOrder(pool).first
    }

    private static func claimable(_ idea: IdeaInfo, now: Double) -> Bool {
        claimable(idea.state, stamp: idea.lastExecutedAt.map { $0.unixMsToRefDate }, now: now)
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

    private static func asIdle(_ idea: IdeaInfo) -> IdeaInfo {
        var copy = idea
        copy.state = .idle
        return copy
    }

    static func processOne(
        _ idea: IdeaInfo, logger: Logger,
        ask: @escaping Ask = { i, w in try await askAgentForSubtask(i, w) },
        run: @escaping Run = { i, s in try await runWorkflow(i, s) },
        minimize: @escaping Minimize = { i, t, o in try await minimizeOutput(i, t, o) }
    ) async {
        do {
            try await claim(idea)
        } catch {
            // Never claimed — no turn ran: no verdict to stamp, no seat to release (a lost race/pause/share is another writer's business).
            logger.warning("ideas: skipped `\(idea.id)` at \(idea.instanceId): \(error)")
            return
        }
        await claimedTurn(idea, logger: logger, ask: ask, run: run, minimize: minimize)
    }

    /// A claimed turn: every exit stamps its verdict on the micro-task's own entry — the only verdict an idea has — then releases the seat; pending notes settle BEFORE the ask.
    private static func claimedTurn(
        _ idea: IdeaInfo, logger: Logger, ask: @escaping Ask, run: @escaping Run,
        minimize: @escaping Minimize
    ) async {
        var seat: SubtaskSeat? // set the moment the micro-task lands — its verdict rides this seat
        do {
            let wf = try await ownWorkflow(of: idea)
            await settlePending(idea, logger: logger, minimize: minimize)
            let current = await refreshed(idea)
            let subtask = try await decideSubtask(current, wf: wf, ask: ask)
            let entry = MiniSubtask(id: UUID().uuidString, task: subtask)
            let landed = try await appendAndSave(current, entry: entry)
            seat = landed
            let output = try await withDeadline(runDeadlineSecs, what: "running the workflow") {
                try await run(current, entry)
            }
            await stampSeat(idea, seat: landed, .ok, logger: logger)
            await minimizeEntry(idea, seat: landed, output: output, logger: logger, minimize: minimize)
        } catch {
            logger.warning("ideas: rotated `\(idea.id)` at \(idea.instanceId): \(error)")
            await stampSeat(idea, seat: seat, .failed, logger: logger)
        }
        await release(idea, logger: logger)
    }

    /// The exact `mini_subtasks` seat a turn took — index + id, so a verdict can never land on a rewritten entry.
    private struct SubtaskSeat { let index: Int; let id: String; let task: String }

    /// The turn's verdict on its OWN micro-task — nil seat = the ask failed before any micro-task existed; load-modify-save, so a mid-turn pause sticks and the verdict lands anyway.
    private static func stampSeat(
        _ idea: IdeaInfo, seat: SubtaskSeat?, _ result: MiniSubtaskResult, logger: Logger
    ) async {
        await stampOnSeat(idea, seat: seat, what: "verdict `\(result.rawValue)`", logger: logger) {
            $0.result = result
        }
    }

    /// One load-verify-write pass for every seat stamp: reload, refuse a seat that moved (index or id rewritten underneath), mutate only that entry, save.
    private static func stampOnSeat(
        _ idea: IdeaInfo, seat: SubtaskSeat?, what: String, logger: Logger,
        _ write: (inout MiniSubtask) -> Void
    ) async {
        guard let seat else { return }
        let fp = ideaFile(idea)
        guard var fresh = await loadIdeaWithRetry(fp) else {
            logger.warning("ideas: could not record the \(what) for `\(idea.id)` — file unreadable")
            return
        }
        guard fresh.miniSubtasks.indices.contains(seat.index),
              fresh.miniSubtasks[seat.index].id == seat.id else {
            logger.warning("ideas: subtask seat moved under `\(idea.id)` — the \(what) is dropped, not guessed")
            return
        }
        write(&fresh.miniSubtasks[seat.index])
        do { try await FileLoader.saveIdea(fresh, at: fp) }
        catch { logger.warning("ideas: \(what) save failed for `\(idea.id)`: \(error)") }
    }

    /// Resume FIRST: every window entry with a recorded run is settled from its logs.db row BEFORE this turn asks — a reboot never loses a run's outcome; only the prompt window is settled.
    private static func settlePending(
        _ idea: IdeaInfo, logger: Logger, minimize: @escaping Minimize
    ) async {
        guard let fresh = await loadIdeaWithRetry(ideaFile(idea)) else { return }
        let window = fresh.miniSubtasks.windowed(miniSubtaskWindow)
        let offset = fresh.miniSubtasks.count - window.count
        assert(offset >= 0, "the window is a suffix of the list — seat indices must address it")
        // Settle only what a row can settle — an in-flight entry has none.
        let pending = window.enumerated().filter { _, entry in
            entry.result == nil || (entry.result == .ok && entry.needsNote)
        }
        guard pending.notEmpty else { return }
        let recorded = outcomes(idea)
        for (i, entry) in pending {
            let seat = SubtaskSeat(index: offset + i, id: entry.id, task: entry.task)
            guard let run = recorded[entry] else {
                continue // no recorded run: still in flight, or logs purged long ago
            }
            switch entry.result {
            case nil:
                // The run happened, but the verdict write never landed — the row says which.
                await stampSeat(idea, seat: seat, run.success ? .ok : .failed, logger: logger)
                if run.success, entry.needsNote {
                    await minimizeEntry(idea, seat: seat, output: run.output, logger: logger, minimize: minimize)
                }
            case .ok?:
                await minimizeEntry(idea, seat: seat, output: run.output, logger: logger, minimize: minimize)
            case .failed?:
                assertionFailure(".failed never enters `pending` — the filter above excludes it")
                continue
            }
        }
    }

    /// One post-run minimization — a failed pass leaves the note pending (`settlePending` resumes it); the raw text stays in logs.db meanwhile.
    private static func minimizeEntry(
        _ idea: IdeaInfo, seat: SubtaskSeat, output raw: String,
        logger: Logger, minimize: @escaping Minimize
    ) async {
        guard raw.notEmpty else { return }
        do {
            let note = try await withDeadline(minimizeDeadlineSecs, what: "minimizing the workflow output") {
                try await minimize(idea, seat.task, raw)
            }
            guard let text = normalizeMinimized(note) else {
                logger.warning("ideas: minimization produced no text for `\(idea.id)` step \(seat.index + 1) — retried next turn")
                return
            }
            await stampOutput(idea, seat: seat, output: text, logger: logger)
        } catch {
            logger.warning("ideas: minimization failed for `\(idea.id)` step \(seat.index + 1): \(error) — retried next turn")
        }
    }

    /// The minimized note lands on the SAME seat as the verdict — a moved seat stamps nothing, exactly like `stampSeat`.
    private static func stampOutput(
        _ idea: IdeaInfo, seat: SubtaskSeat, output: String, logger: Logger
    ) async {
        await stampOnSeat(idea, seat: seat, what: "minimized output", logger: logger) {
            $0.output = output
        }
    }

    /// The turn's in-memory idea was read at scan time; the file is the seat — reload so an ask that follows a resume reads the just-written notes.
    private static func refreshed(_ idea: IdeaInfo) async -> IdeaInfo {
        var copy = idea
        guard let fresh = await loadIdeaWithRetry(ideaFile(idea)) else { return copy }
        copy.steps = fresh.miniSubtasks.count
        copy.miniSubtasks = fresh.miniSubtasks.wireWindow
        return copy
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
        let raw = try await withDeadline(askDeadlineSecs, what: "asking the agent for the next micro-task") {
            try await ask(idea, wf)
        }
        guard let subtask = raw.flatMap(normalizeReply) else {
            throw IdeaRotateError("agent gave no usable subtask")
        }
        assert(subtask.notEmpty)
        return subtask
    }

    private static func throwIfShareIdea(_ idea: IdeaInfo) throws {
        if FilePath(idea.instanceId) == Paths.globalShareRoot {
            throw IdeaRotateError("the global share is a library, not a run target")
        }
    }

    private static func ownWorkflow(of idea: IdeaInfo) async throws -> Workflow {
        guard isSafeId(idea.workflowId) else {
            throw IdeaRotateError("unsafe workflow id `\(idea.workflowId)`")
        }
        let dir = Paths.objectsRoot(forInstance: idea.instanceId).appending("workflows")
        guard let wf = await FileLoader.loadWorkflowIfReadable(dir.appending("\(idea.workflowId).\(json)")) else {
            throw IdeaRotateError("workflow `\(idea.workflowId)` is gone")
        }
        guard wf.everySecs == 0 else {
            throw IdeaRotateError("workflow `\(idea.workflowId)` is scheduled (every_secs=\(wf.everySecs))")
        }
        return wf
    }

    /// The micro-task lands verdict-less first — the returned seat (index + id) is where its verdict must land.
    private static func appendAndSave(_ idea: IdeaInfo, entry: MiniSubtask) async throws -> SubtaskSeat {
        let fp = ideaFile(idea)
        guard var fresh = await loadIdeaWithRetry(fp) else {
            throw IdeaRotateError("idea file unreadable: \(fp.string)")
        }
        let seat = SubtaskSeat(index: fresh.miniSubtasks.count, id: entry.id, task: entry.task)
        fresh.miniSubtasks.append(entry)
        try await FileLoader.saveIdea(fresh, at: fp)
        return seat
    }

    private static func ideaFile(_ idea: IdeaInfo) -> FilePath {
        assert(isSafeId(idea.id), "idea ids are file names")
        return IdeaHandler().ideasDir(idea.instanceId).appending("\(idea.id).\(json)")
    }

    /// One retry beats one skip: the read may hit another writer's flock'd write window.
    static func loadIdeaWithRetry(_ fp: FilePath) async -> Idea? {
        await FileLoader.withReadRetry { await FileLoader.loadIdeaIfReadable(fp) }
    }

    // MARK: production wiring (the two execs; override both in sanity runs)

    /// Throwing by design (AgentBridge.askAgent): the rotation warning in processOne's catch must say WHY the agent produced nothing.
    private static func askAgentForSubtask(_ idea: IdeaInfo, _ wf: Workflow) async throws -> String? {
        let steps = recentSteps(idea, read: { outcomes($0) })
        assert(steps.count <= miniSubtaskWindow, "the prompt header promises at most this window")
        return try await AgentBridge.askAgent(
            wf.agent,
            prompt: subtaskPrompt(text: idea.text, steps: steps),
            instancePath: idea.instanceId
        )
    }

    /// Returns the run's raw output — the same text the runner writes to logs.db, handed straight to the minimizer; the entry's id rides along for the row pairing.
    private static func runWorkflow(_ idea: IdeaInfo, _ entry: MiniSubtask) async throws -> String {
        try await AgentBridge.runWorkflowViaRunner(
            instancePath: idea.instanceId, workflowId: idea.workflowId,
            ask: entry.task, microtaskId: entry.id
        )
    }

    /// The RUN-item summary technique: the raw output rides a throwaway context file (a long report cannot ride argv), the workflow's own agent reads it, MCP stays out.
    private static func minimizeOutput(
        _ idea: IdeaInfo, _ task: String, _ output: String
    ) async throws -> String? {
        let wf = try await ownWorkflow(of: idea)
        let runId = UUID().uuidString
        let dir = GraphStore.contextRunDir(runId)
        guard PathIO.createDirectoryIfNotExists(atPath: dir.string) else {
            throw IdeaRotateError("could not create the minimization context folder: \(dir.string)")
        }
        defer { GraphStore.deleteContextRunDir(runId) }
        _ = try GraphStore.writeContextFile(output, in: dir, fileName: "output.md")
        return try await AgentBridge.askAgent(
            wf.agent, prompt: minimizePrompt(task: task), instancePath: idea.instanceId,
            env: ["GRAPH_RUN_DIR": dir.string]
        )
    }

    private static func withDeadline<T: Sendable>(
        _ secs: Double, what: String, _ op: @escaping @Sendable () async throws -> T
    ) async throws -> T {
        try await withThrowingTaskGroup(of: T.self) { group in
            group.addTask { try await op() }
            group.addTask { try await Task.sleep(for: .seconds(secs)); throw IdeaRotateError("timed out \(what)") }
            guard let first = try await group.next() else {
                assertionFailure("a two-task group always yields one result")
                throw IdeaRotateError("deadline group yielded no result")
            }
            group.cancelAll()
            return first
        }
    }

    // MARK: pure pieces (sanity-run drivable without any real agent)

    static func normalizeReply(_ raw: String) -> String? {
        normalizeAgentLine(raw, cap: replyCap)
    }

    /// Same hygiene as a micro-task reply — a note is a status line, never a second report.
    static func normalizeMinimized(_ raw: String?) -> String? {
        raw.flatMap { normalizeAgentLine($0, cap: minimizedCap) }
    }
}

/// Agent-line hygiene: trim, unwrap one symmetric quote pair (agents love to wrap), reject empty, cap.
private func normalizeAgentLine(_ raw: String, cap: Int) -> String? {
    let text = raw.trimmingCharacters(in: .whitespacesAndNewlines).unquotedOnce
    guard text.notEmpty else { return nil }
    return String(text.prefix(cap))
}

struct IdeaRotateError: Error, CustomStringConvertible {
    let message: String
    init(_ message: String) { self.message = message }
    var description: String { message }
}

/// One name, two seats — the machine flag (file scope: same-file readers + the sanity seam that swaps it for a temp fixture) and every project flag (`projectIdeasFlagFile`) both write `state-ideas.json5`.
private let ideasStateFileName = "state-ideas.\(json)"

/// `var` = the isolated-sanity seam swaps in a temp fixture (`checkEnginePauseGate`, IdeaExecutorSanity.swift).
var engineStateFile = Paths.machineStateRoot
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
