import Vapor
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import shared

private let log = PrintLog(module: "ideas")

private let ideasStateFileName = "state-ideas.\(json)"

var engineStateFile = Paths.machineStateRoot
    .appending(ideasStateFileName)

private let machineStateGitignoreRule = "*\n"

/// What is peeled off BOTH ends of a reply before the lookup: whitespace, quotes, backticks, dots, markdown `*`/`_`.
/// `~` and `!` stay out — strikethrough or a leading `!` can negate the letter they wrap.
private let doneWrapper = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\"'`.*_"))

private let replyPeekCap = 80

/// The env the agent wrappers mount read-only at `/context` — every staged file reaches the agent through this one name.
private let stagedDirEnv = "GRAPH_RUN_DIR"

// MARK: - The executor (v2: the idea file is the seat — no RAM state, claims travel with the files)

typealias IdeaInfo = IdeaHandler.IdeaInfo

enum IdeaExecutor {

    private static let tickSecs = 60.0
    // The two deadlines are vars only for the sanity suite, which shrinks them to win a race.
    static var askDeadlineSecs = 60.0 * 60
    private static let runDeadlineSecs = 60.0 * 60 * 12
    private static let minimizeDeadlineSecs = 60.0 * 15
    static var doneDeadlineSecs = 60.0 * 10
    private static let claimValiditySecs = 60.0 * 60 * 16
    static let replyCap = 4096

    typealias Ask = @Sendable (IdeaInfo, Workflow) async throws -> String?
    typealias Run = @Sendable (IdeaInfo, MiniSubtask) async throws -> String
    typealias Minimize = @Sendable (IdeaInfo, String, String) async throws -> String?
    /// The turn's last pass: `Y`/`N` on the IDEA itself, never on the micro-task.
    typealias DoneCheck = @Sendable (IdeaInfo, [Step]) async throws -> String?

    static func loop(logger: Logger) async {
        while true {
            await tick(logger: logger)
            try? await Task.sleep(for: .seconds(tickSecs))
        }
    }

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

    /// Fails OPEN: no flag file or an unreadable one is "not paused" (C11 pins both halves).
    static func enginePaused() async -> Bool {
        guard let state = await loadEngineStateWithRetry(engineStateFile) else { return false }
        return state.paused
    }

    static func setEnginePaused(_ paused: Bool) async throws {
        let dir = engineStateFile.removingLastComponent()
        guard PathIO.createDirectoryIfNotExists(atPath: dir.string) else {
            throw Abort(.internalServerError, reason: "Failed to create the ideas engine state folder: \(dir.string)")
        }
        ensureMachineStateGitignore(at: dir)
        try await FileLoader.saveIdeaEngineState(IdeaEngineState(paused: paused), at: engineStateFile)
    }

    // MARK: - Project pause (gate 2 — one file per project; travels with the project, unlike the machine flag)

    /// Fails OPEN exactly like the machine flag: an unreadable project flag holds nothing back (C12).
    static func projectIdeasPaused(at instancePath: String) async -> Bool {
        guard let state = await loadEngineStateWithRetry(projectIdeasFlagFile(instancePath)) else {
            return false
        }
        return state.paused
    }

    static func setProjectIdeasPaused(_ paused: Bool, at instancePath: String) async throws {
        let dir = Paths.objectsRoot(forInstance: instancePath)
        guard PathIO.createDirectoryIfNotExists(atPath: dir.string) else {
            throw Abort(.internalServerError, reason: "Failed to create the instance data folder: \(dir.string)")
        }
        try await FileLoader.saveIdeaEngineState(IdeaEngineState(paused: paused), at: projectIdeasFlagFile(instancePath))
    }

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
            if await projectIdeasPaused(at: path) { continue }
            all += ideas
        }
        return all
    }

    static func queueHead(_ all: [IdeaInfo], now: Double) -> IdeaInfo? {
        let live = all.filter { $0.state == .running && !claimable($0, now: now) }
        if live.notEmpty { return nil }
        let pool = IdeaHandler().rotationIdeas(all)
            .filter { claimable($0, now: now) }
            .map { $0.state == .running ? asIdle($0) : $0 }
        let head = IdeaHandler().queueOrder(pool).first
        if let head { assert(claimable(head, now: now), "the queue head is always claimable — never done, paused, or a live claim") }
        return head
    }

    private static func claimable(_ idea: IdeaInfo, now: Double) -> Bool {
        claimable(idea.state, stamp: idea.lastExecutedAt.map { $0.unixMsToRefDate }, now: now)
    }

    private static func claimable(_ state: IdeaState, stamp: Double?, now: Double) -> Bool {
        assert(claimValidityHolds(),
               "claimValiditySecs must outlive settle + ask + run + minimize + the done check — a live turn must never look stale")
        switch state {
        case .idle: return true
        case .running:
            guard let stamp else { return true }
            return stamp < now - claimValiditySecs
        case .paused, .done: return false
        }
    }

    static func claimValidityHolds() -> Bool {
        claimValiditySecs > settleBudgetSecs + askDeadlineSecs + runDeadlineSecs + minimizeDeadlineSecs + doneDeadlineSecs
    }

    private static var settleBudgetSecs: Double {
        Double(miniSubtaskWindow) * minimizeDeadlineSecs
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
        minimize: @escaping Minimize = { i, t, o in try await minimizeOutput(i, t, o) },
        doneCheck: @escaping DoneCheck = { i, s in try await askAgentIfDone(i, s) }
    ) async {
        do {
            try await claim(idea)
        } catch {
            logger.warning("ideas: skipped `\(idea.id)` at \(idea.instanceId): \(error)")
            return
        }
        await claimedTurn(idea, logger: logger, ask: ask, run: run, minimize: minimize, doneCheck: doneCheck)
    }

    private static func claimedTurn(
        _ idea: IdeaInfo, logger: Logger, ask: @escaping Ask, run: @escaping Run,
        minimize: @escaping Minimize, doneCheck: @escaping DoneCheck
    ) async {
        var seat: SubtaskSeat?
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
            await finishIfComplete(idea, logger: logger, doneCheck: doneCheck)
        } catch {
            logger.warning("ideas: rotated `\(idea.id)` at \(idea.instanceId): \(error)")
            await stampSeat(idea, seat: seat, .failed, logger: logger)
        }
        await release(idea, logger: logger)
    }

    // MARK: - The done check (the last pass of a turn — the IDEA's own completion question)

    /// Runs only behind a micro-task that landed `ok`, and swallows its own failures — a good turn is never stamped `.failed`.
    private static func finishIfComplete(
        _ idea: IdeaInfo, logger: Logger, doneCheck: @escaping DoneCheck
    ) async {
        let current = await refreshed(idea)
        let raw: String?
        do {
            // `current`, never `idea`: the scan-time copy is one landed step behind the file the verifier judges.
            raw = try await withDeadline(doneDeadlineSecs, what: "checking whether the idea is done") {
                try await doneCheck(current, recentSteps(current, read: { outcomes($0) }))
            }
        } catch {
            logger.warning("ideas: the done check itself failed for `\(idea.id)` — the idea stays in the rotation, retried after the next micro-task: \(error)")
            return
        }
        guard let done = parseDone(raw) else {
            logger.warning("ideas: the done check gave no usable Y/N for `\(idea.id)` — the idea stays in the rotation (\(replyPeek(raw)))")
            return
        }
        guard done else {
            logger.info("ideas: `\(idea.id)` is not finished yet — the done check said N")
            return
        }
        do {
            let retired = try await markDone(idea, logger: logger)
            if retired {
                logger.info("ideas: `\(idea.id)` is DONE — the done check says the idea is implemented end-to-end")
            }
        } catch {
            logger.warning("ideas: the done check said Y for `\(idea.id)` but the retirement could not be saved — the queue re-asks after the next micro-task: \(error)")
        }
    }

    /// The one writer of `done`: a pause written mid-turn wins, exactly as `release` keeps it.
    private static func markDone(_ idea: IdeaInfo, logger: Logger) async throws -> Bool {
        let fp = ideaFile(idea)
        guard var fresh = await loadIdeaWithRetry(fp) else {
            throw IdeaRotateError("idea file unreadable: \(fp.string)")
        }
        guard fresh.state == .running else {
            logger.warning("ideas: `\(idea.id)` left the running state before the verdict landed — done is not written over a \(fresh.state.rawValue) idea")
            return false
        }
        fresh.state = .done
        fresh.doneAt = Date().timeIntervalSinceReferenceDate
        try await FileLoader.saveIdea(fresh, at: fp)
        return true
    }

    private struct SubtaskSeat { let index: Int; let id: String; let task: String }

    private static func stampSeat(
        _ idea: IdeaInfo, seat: SubtaskSeat?, _ result: MiniSubtaskResult, logger: Logger
    ) async {
        await stampOnSeat(idea, seat: seat, what: "verdict `\(result.rawValue)`", logger: logger) {
            $0.result = result
        }
    }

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

    private static func settlePending(
        _ idea: IdeaInfo, logger: Logger, minimize: @escaping Minimize
    ) async {
        guard let fresh = await loadIdeaWithRetry(ideaFile(idea)) else { return }
        let window = fresh.miniSubtasks.windowed(miniSubtaskWindow)
        let offset = fresh.miniSubtasks.count - window.count
        assert(offset >= 0, "the window is a suffix of the list — seat indices must address it")
        let pending = window.enumerated().filter { _, entry in
            entry.result == nil || (entry.result == .ok && entry.needsNote)
        }
        guard pending.notEmpty else { return }
        let recorded = outcomes(idea)
        for (i, entry) in pending {
            let seat = SubtaskSeat(index: offset + i, id: entry.id, task: entry.task)
            guard let run = recorded[entry] else {
                continue
            }
            switch entry.result {
            case nil:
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

    private static func stampOutput(
        _ idea: IdeaInfo, seat: SubtaskSeat, output: String, logger: Logger
    ) async {
        await stampOnSeat(idea, seat: seat, what: "minimized output", logger: logger) {
            $0.output = output
        }
    }

    private static func refreshed(_ idea: IdeaInfo) async -> IdeaInfo {
        var copy = idea
        guard let fresh = await loadIdeaWithRetry(ideaFile(idea)) else { return copy }
        copy.steps = fresh.miniSubtasks.count
        copy.miniSubtasks = fresh.miniSubtasks
        return copy
    }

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
        if IdeaHandler.isShareIdea(idea) {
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

    static func loadIdeaWithRetry(_ fp: FilePath) async -> Idea? {
        await FileLoader.withReadRetry { await FileLoader.loadIdeaIfReadable(fp) }
    }

    // MARK: production wiring (the two execs; override both in sanity runs)

    private static func askAgentForSubtask(_ idea: IdeaInfo, _ wf: Workflow) async throws -> String? {
        let steps = recentSteps(idea, read: { outcomes($0) })
        assert(steps.count <= miniSubtaskWindow, "the prompt header promises at most this window")
        let ledger = idea.ledger
        guard ledger.count > miniSubtaskWindow else {
            return try await AgentBridge.askAgent(
                wf.agent,
                prompt: subtaskPrompt(text: idea.text, steps: steps),
                instancePath: idea.instanceId
            )
        }
        let prompt = subtaskPrompt(text: idea.text, steps: steps, trailTotal: ledger.count)
        return try await withStagedFile(trailFile(ledger), fileName: stagedTrailFileName) { dir in
            try await AgentBridge.askAgent(wf.agent, prompt: prompt, instancePath: idea.instanceId, env: [stagedDirEnv: dir])
        }
    }

    private static func runWorkflow(_ idea: IdeaInfo, _ entry: MiniSubtask) async throws -> String {
        try await AgentBridge.runWorkflowViaRunner(
            instancePath: idea.instanceId, workflowId: idea.workflowId,
            ask: entry.task, microtaskId: entry.id
        )
    }

    private static func minimizeOutput(
        _ idea: IdeaInfo, _ task: String, _ output: String
    ) async throws -> String? {
        let wf = try await ownWorkflow(of: idea)
        // TODO: stage `_my/report.md` too when the handoff section lands there instead of stdout (runner owner's call).
        return try await withStagedFile(output, fileName: stagedOutputFileName) { dir in
            try await AgentBridge.askAgent(
                wf.agent, prompt: minimizePrompt(task: task), instancePath: idea.instanceId,
                env: [stagedDirEnv: dir]
            )
        }
    }

    /// One agent pass beside one staged file: a throwaway graph-runs dir, handed to the agent under `stagedDirEnv` (the wrappers mount it read-only at /context), swept the moment the pass returns.
    static func withStagedFile<A>(
        _ text: String, fileName: String, _ pass: (String) async throws -> A
    ) async throws -> A {
        let runId = UUID().uuidString
        let dir = GraphStore.contextRunDir(runId)
        guard PathIO.createDirectoryIfNotExists(atPath: dir.string) else {
            throw IdeaRotateError("could not create the agent context folder: \(dir.string)")
        }
        defer { GraphStore.deleteContextRunDir(runId) }
        _ = try GraphStore.writeContextFile(text, in: dir, fileName: fileName)
        return try await pass(dir.string)
    }

    private static func askAgentIfDone(_ idea: IdeaInfo, _ steps: [Step]) async throws -> String? {
        assert(steps.count <= miniSubtaskWindow, "the done check is offered the window, never the full ledger")
        let wf = try await ownWorkflow(of: idea)
        return try await AgentBridge.askAgent(
            wf.agent,
            prompt: donePrompt(text: idea.text, totalSteps: idea.steps, steps: steps),
            instancePath: idea.instanceId
        )
    }

    /// The wall-clock cut of every agent pass — advisory unless `op` is cancellation-aware.
    /// TODO: cancel the child process on timeout; `Launcher`'s subprocess handle must expose a kill first.
    private static func withDeadline<T: Sendable>(
        _ secs: Double, what: String, _ op: @escaping @Sendable () async throws -> T
    ) async throws -> T {
        assert(secs > 0, "a non-positive deadline is no deadline — it wins every race instantly")
        return try await withThrowingTaskGroup(of: T.self) { group in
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

    static func normalizeMinimized(_ raw: String?) -> String? {
        raw.flatMap { normalizeAgentLine($0, cap: minimizedCap) }
    }

    /// ONE letter, `Y` or `N`: wrappers peel off both ends, prose is no answer. Asymmetric on purpose — a wrongly
    /// retired idea is lost for good, a wrongly kept one costs one micro-task.
    static func parseDone(_ raw: String?) -> Bool? {
        assert(!doneWrapper.contains("Y"), "the wrapper set must never peel the answer itself")
        guard let raw else { return nil }
        return DoneAnswer(rawValue: raw.trimmingCharacters(in: doneWrapper).uppercased())?.retires
    }
}

/// The done check's whole vocabulary — adding a word means adding a case.
private enum DoneAnswer: String {
    case y = "Y"
    case yes = "YES"
    case n = "N"
    case no = "NO"

    /// Exhaustive, no `default`: a new word cannot reach the runtime until it says what it does.
    var retires: Bool {
        switch self {
        case .y, .yes: return true
        case .n, .no: return false
        }
    }
}

private func normalizeAgentLine(_ raw: String, cap: Int) -> String? {
    let text = raw.trimmingCharacters(in: .whitespacesAndNewlines).unquotedOnce
    guard text.notEmpty else { return nil }
    return String(text.prefix(cap))
}

/// One folded, capped line of an agent reply for the log.
private func replyPeek(_ raw: String?) -> String {
    guard let raw else { return "no reply" }
    let folded = raw.split(whereSeparator: \.isWhitespace).joined(separator: " ") // drops the empty runs: one space per fold
    return folded.notEmpty ? "reply `\(folded.prefix(replyPeekCap))`" : "an empty reply"
}

struct IdeaRotateError: Error, CustomStringConvertible {
    let message: String
    init(_ message: String) { self.message = message }
    var description: String { message }
}

private func ensureMachineStateGitignore(at dir: FilePath) {
    let fp = dir.appending(".gitignore")
    if PathIO.isFileExistent(atPath: fp.string) { return }
    let created = FileManager.default.createFile(atPath: fp.string, contents: Data(machineStateGitignoreRule.utf8))
    // assert() compiles out in release — without this line a failed shield write is invisible.
    if !created { log.err("ideas: machine-state shield write failed at \(fp.string) — state under it may try to commit") }
    assert(created)
}

private extension String {
    var unquotedOnce: String {
        count >= 2 && hasPrefix("\"") && hasSuffix("\"")
            ? String(dropFirst().dropLast()) : self
    }
}
