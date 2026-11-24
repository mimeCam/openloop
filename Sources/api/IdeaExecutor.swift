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

// MARK: - The executor (v2: the idea file is the seat — no RAM state, claims travel with the files)

typealias IdeaInfo = IdeaHandler.IdeaInfo

enum IdeaExecutor {

    private static let tickSecs = 60.0
    static var askDeadlineSecs = 60.0 * 60
    private static let runDeadlineSecs = 60.0 * 60 * 12
    private static let minimizeDeadlineSecs = 60.0 * 15
    private static let claimValiditySecs = 60.0 * 60 * 14
    static let replyCap = 4096

    typealias Ask = @Sendable (IdeaInfo, Workflow) async throws -> String?
    typealias Run = @Sendable (IdeaInfo, MiniSubtask) async throws -> String
    typealias Minimize = @Sendable (IdeaInfo, String, String) async throws -> String?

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

    static func enginePaused() async -> Bool {
        await loadEngineStateWithRetry(engineStateFile)?.paused ?? false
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

    static func projectIdeasPaused(at instancePath: String) async -> Bool {
        await loadEngineStateWithRetry(projectIdeasFlagFile(instancePath))?.paused ?? false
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
        let pool = all
            .filter { FilePath($0.instanceId) != Paths.globalShareRoot }
            .filter { claimable($0, now: now) }
            .map { $0.state == .running ? asIdle($0) : $0 }
        return IdeaHandler().queueOrder(pool).first
    }

    private static func claimable(_ idea: IdeaInfo, now: Double) -> Bool {
        claimable(idea.state, stamp: idea.lastExecutedAt.map { $0.unixMsToRefDate }, now: now)
    }

    private static func claimable(_ state: IdeaState, stamp: Double?, now: Double) -> Bool {
        assert(claimValiditySecs > askDeadlineSecs + runDeadlineSecs + minimizeDeadlineSecs,
               "claimValiditySecs must outlive ask + run + minimize — a live turn must never look stale")
        switch state {
        case .idle: return true
        case .running:
            guard let stamp else { return true }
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
            logger.warning("ideas: skipped `\(idea.id)` at \(idea.instanceId): \(error)")
            return
        }
        await claimedTurn(idea, logger: logger, ask: ask, run: run, minimize: minimize)
    }

    private static func claimedTurn(
        _ idea: IdeaInfo, logger: Logger, ask: @escaping Ask, run: @escaping Run,
        minimize: @escaping Minimize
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
        } catch {
            logger.warning("ideas: rotated `\(idea.id)` at \(idea.instanceId): \(error)")
            await stampSeat(idea, seat: seat, .failed, logger: logger)
        }
        await release(idea, logger: logger)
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
        copy.miniSubtasks = fresh.miniSubtasks.windowed(miniSubtaskWindow)
        assert((copy.miniSubtasks ?? []).count <= miniSubtaskWindow,
               "refreshed() hands the ask the window, never the full ledger the wire carries")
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
        return try await AgentBridge.askAgent(
            wf.agent,
            prompt: subtaskPrompt(text: idea.text, steps: steps),
            instancePath: idea.instanceId
        )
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

    static func normalizeMinimized(_ raw: String?) -> String? {
        raw.flatMap { normalizeAgentLine($0, cap: minimizedCap) }
    }
}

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
