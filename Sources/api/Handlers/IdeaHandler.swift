import Vapor
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import shared

let miniSubtaskWindow = 10

struct IdeaHandler: Sendable {

    func getAll(req: Request) async throws -> IdeaListResponse {
        let instancePath = try await req.validatedInstancePath()
        var ideas = try await collectIdeas(at: instancePath, logger: req.logger)
        ideas.sort { $0.created_at > $1.created_at }
        return IdeaListResponse(instance_id: instancePath, ideas: ideas)
    }

    func getQueue(req: Request) async throws -> IdeaQueueResponse {
        var all: [IdeaInfo] = []
        var heldProjects: [String: Bool] = [:]
        for instancePath in try await req.knownInstancePaths() {
            let ideas = try await collectIdeas(at: instancePath, logger: req.logger)
            all += ideas
            // only projects that HOLD ideas get an entry — the map mirrors the disk (absent = not held)
            if ideas.notEmpty, await IdeaExecutor.projectIdeasPaused(at: instancePath) {
                heldProjects[instancePath] = true
            }
        }
        let queue = queueOrder(all)
        let paused = pausedIdeas(all)
        let running = all.filter { $0.state == .running }
        assert(queue.count + paused.count + running.count == all.count,
               "every idea is queued, paused, or running")
        return IdeaQueueResponse(ideas: queue, paused: paused, current: running.first,
                                 engine_paused: await IdeaExecutor.enginePaused(),
                                 project_pauses: heldProjects)
    }

    func create(req: Request) async throws -> IdeaResponse {
        let instancePath = try await req.validatedInstancePath()
        let body = try req.content.decode(IdeaCreateRequest.self)
        let text = body.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.notEmpty else { throw Abort(.badRequest, reason: "Idea text is empty") }
        try await ensureOwnWorkflow(body.workflow_id, at: instancePath)
        return try await persist(text: text, workflowId: body.workflow_id, at: instancePath)
    }

    // MARK: - Pause / resume (the web UI's lever on the rotation)

    func pause(req: Request) async throws -> Response {
        try await setState(req: req, .paused)
    }

    func resume(req: Request) async throws -> Response {
        try await setState(req: req, .idle)
    }

    /// Load-modify-save, same as the executor's writes — a concurrent claim/append never gets clobbered.
    private func setState(req: Request, _ state: IdeaState) async throws -> Response {
        let instancePath = try await req.validatedInstancePath()
        let ideaId = try req.routeParam("iid")
        guard isSafeId(ideaId) else { throw Abort(.badRequest, reason: "Unsafe idea id `\(ideaId)`") }
        let fp = ideasDir(instancePath).appending("\(ideaId).\(json)")
        guard var fresh = await IdeaExecutor.loadIdeaWithRetry(fp) else {
            throw Abort(.notFound, reason: "No idea `\(ideaId)` at this instance")
        }
        fresh.state = state
        try await FileLoader.saveIdea(fresh, at: fp)
        return Response(status: .ok)
    }

    // MARK: - Engine pause / resume (the machine-level lever — distinct from the per-idea one)

    func engineState(req: Request) async throws -> IdeaEngineStateResponse {
        IdeaEngineStateResponse(paused: await IdeaExecutor.enginePaused())
    }

    func enginePause(req: Request) async throws -> Response {
        try await IdeaExecutor.setEnginePaused(true)
        return Response(status: .ok)
    }

    func engineResume(req: Request) async throws -> Response {
        try await IdeaExecutor.setEnginePaused(false)
        return Response(status: .ok)
    }

    // MARK: - Project ideas pause / resume (gate 2 — this project's ideas stay on disk, held out of the rotation)

    func projectEngineState(req: Request) async throws -> IdeaEngineStateResponse {
        let instancePath = try await req.validatedInstancePath()
        return IdeaEngineStateResponse(paused: await IdeaExecutor.projectIdeasPaused(at: instancePath))
    }

    func projectEnginePause(req: Request) async throws -> Response {
        let instancePath = try await req.validatedInstancePath()
        try await IdeaExecutor.setProjectIdeasPaused(true, at: instancePath)
        return Response(status: .ok)
    }

    func projectEngineResume(req: Request) async throws -> Response {
        let instancePath = try await req.validatedInstancePath()
        try await IdeaExecutor.setProjectIdeasPaused(false, at: instancePath)
        return Response(status: .ok)
    }

    // MARK: - The queue contract

    /// Ascending (last_executed_at ?? created_at); the response array order IS the contract (llms.txt).
    func queueOrder(_ ideas: [IdeaInfo]) -> [IdeaInfo] {
        ideas.filter { inRotation($0.state) }
            .sorted { (queueKey($0), $0.id) < (queueKey($1), $1.id) }
    }

    fileprivate func pausedIdeas(_ ideas: [IdeaInfo]) -> [IdeaInfo] {
        ideas.filter { $0.state == .paused }
            .sorted { ($0.created_at, $0.id) > ($1.created_at, $1.id) }
    }

    private func queueKey(_ idea: IdeaInfo) -> Int64 {
        idea.last_executed_at ?? idea.created_at
    }

    // MARK: - Private

    private func persist(text: String, workflowId: String, at instancePath: String) async throws -> IdeaResponse {
        assert(text.notEmpty)
        assert(isSafeId(workflowId))
        let dir = ideasDir(instancePath)
        _ = PathIO.createDirectoryIfNotExists(atPath: dir.string) // worker may not have prepared folders yet
        let idea = Idea(text: text, workflowId: workflowId, createdAt: Date().timeIntervalSinceReferenceDate)
        let id = UUID().uuidString
        try await FileLoader.saveIdea(idea, at: dir.appending("\(id).\(json)"))
        return IdeaResponse(instance_id: instancePath, idea_id: id, text: idea.text,
                            workflow_id: idea.workflowId, created_at: unixMs(idea.createdAt))
    }

    func collectIdeas(at instancePath: String, logger: Logger) async throws -> [IdeaInfo] {
        let wfNames = try await ownWorkflowNames(for: instancePath)
        var ideas: [IdeaInfo] = []
        for file in try json5Files(in: ideasDir(instancePath)) {
            await appendIdea(file: file, instancePath: instancePath, wfNames: wfNames, into: &ideas, logger: logger)
        }
        return ideas
    }

    func ideasDir(_ instancePath: String) -> FilePath {
        Paths.objectsRoot(forInstance: instancePath).appending("ideas")
    }

    private func appendIdea(file: String, instancePath: String, wfNames: [String: String],
                            into ideas: inout [IdeaInfo], logger: Logger) async {
        assert(file.hasSuffix(".\(json)"))
        let fp = ideasDir(instancePath).appending(file)
        guard let idea = await IdeaExecutor.loadIdeaWithRetry(fp) else {
            logger.warning("ideas: skipping unreadable file: \(fp.string)")
            return
        }
        ideas.append(info(file: file, idea: idea, wfNames: wfNames, at: instancePath))
    }

    private func info(file: String, idea: Idea, wfNames: [String: String], at instancePath: String) -> IdeaInfo {
        IdeaInfo(id: String(file.dropLast(".\(json)".count)), text: idea.text,
                 workflow_id: idea.workflowId, workflow_name: wfNames[idea.workflowId],
                 created_at: unixMs(idea.createdAt), instance_id: instancePath,
                 state: idea.state, last_executed_at: idea.lastExecutedAt.map(unixMs),
                 steps: idea.miniSubtasks.count,
                 mini_subtasks: idea.miniSubtasks.isEmpty ? nil : Array(idea.miniSubtasks.suffix(miniSubtaskWindow)))
    }

    fileprivate func ownWorkflowNames(for instancePath: String) async throws -> [String: String] {
        let dir = Paths.objectsRoot(forInstance: instancePath).appending("workflows")
        var names: [String: String] = [:]
        for file in try json5Files(in: dir) {
            assert(file.hasSuffix(".\(json)"))
            if let wf = try? await FileLoader.loadWorkflowAtPath(dir.appending(file)) {
                names[String(file.dropLast(".\(json)".count))] = wf.name
            }
        }
        return names
    }

    private func json5Files(in dir: FilePath) throws -> [String] {
        guard PathIO.isDirectoryExistent(atPath: dir.string) else { return [] }
        return try PathIO.contentsOfDirectory(atPath: dir.string).filter { $0.hasSuffix(".\(json)") }
    }

    fileprivate func ensureOwnWorkflow(_ id: String, at instancePath: String) async throws {
        let fp = Paths.objectsRoot(forInstance: instancePath)
            .appending("workflows").appending("\(id).\(json)")
        guard isSafeId(id), PathIO.isFileExistent(atPath: fp.string) else {
            throw Abort(.notFound, reason: "Workflow `\(id)` is not one of this project's own workflows")
        }
        guard let wf = await FileLoader.loadWorkflowIfReadable(fp) else {
            throw Abort(.badRequest, reason: "Workflow `\(id)` is unreadable")
        }
        guard wf.everySecs == 0 else {
            throw Abort(.badRequest, reason: "Ideas need a manual-only workflow (every_secs = 0); `\(id)` has every_secs = \(wf.everySecs)")
        }
    }

}

/// No `default` on purpose — a new IdeaState case must earn its rotation verdict here, at compile time.
private func inRotation(_ state: IdeaState) -> Bool {
    switch state {
    case .idle: return true
    case .running, .paused: return false
    }
}

/// Reference-date Double (on disk) → unix ms (API edge only) — house rule.
private func unixMs(_ refDate: Double) -> Int64 {
    Int64(Date(timeIntervalSinceReferenceDate: refDate).timeIntervalSince1970 * 1000)
}

extension IdeaHandler {
    struct IdeaInfo: Content, Sendable {
        var id: String
        var text: String
        var workflow_id: String
        var workflow_name: String?
        var created_at: Int64
        var instance_id: String
        var state: IdeaState
        var last_executed_at: Int64?
        /// Count of `mini_subtasks` on disk — feeds the collapsed steps toggle.
        var steps: Int
        /// The LAST ≤10 mini-subtasks (nil when none) — the same window the executor's prompt uses.
        var mini_subtasks: [String]?
    }

    struct IdeaListResponse: Content, Sendable {
        var instance_id: String
        var ideas: [IdeaInfo]
    }

    struct IdeaQueueResponse: Content, Sendable {
        var ideas: [IdeaInfo]
        var paused: [IdeaInfo]
        var current: IdeaInfo? // the idea whose file says running — any machine's executor claim
        var engine_paused: Bool // this machine's engine-level pause (the /api/ideas/engine lever)
        /// instance path → true for every HELD project that has ideas (absent = rotating). Held ideas stay in `ideas` — clients dim them by matching instance_id.
        var project_pauses: [String: Bool]
    }

    struct IdeaEngineStateResponse: Content, Sendable {
        var paused: Bool
    }

    private struct IdeaCreateRequest: Content, Sendable {
        var text: String
        var workflow_id: String
    }

    struct IdeaResponse: Content, Sendable {
        var instance_id: String
        var idea_id: String
        var text: String
        var workflow_id: String
        var created_at: Int64
    }
}

#if ISOLATED_RUN_IDEAS
// Isolated sanity run — enable via the ISOLATED_RUN_IDEAS + ISOLATED_RUN defines in Package.swift.
private let unixMsAtReferenceDate: Int64 = 978_307_200_000

private func isolatedSanitySeedWorkflow(at dir: String) {
    let wf = dir + "/.openloop/workflows/nightly-guard.\(json)"
    try? FileManager.default.createDirectory(
        atPath: (wf as NSString).deletingLastPathComponent, withIntermediateDirectories: true
    )
    try? "{name: \"Nightly guard\", desc: \"d\", every_secs: 0, agent: \"a\", ask: \"\", levels: [[]]}"
        .write(toFile: wf, atomically: true, encoding: .utf8)
}

extension IdeaHandler {
    static func runIsolatedSanity() async throws {
        print("OK. ISOLATED_RUN_IDEAS (api) started.")
        let dir = NSTemporaryDirectory() + "openloop-isolated-ideas-api-\(UUID().uuidString)"
        defer { try? FileManager.default.removeItem(atPath: dir) }
        isolatedSanitySeedWorkflow(at: dir)
        let h = IdeaHandler()
        try await isolatedSanityCheckModelRoundtrip(dir: dir)
        try await isolatedSanityCheckDirShape(h, dir: dir)
        try await isolatedSanityCheckWorkflowGate(h, dir: dir)
        isolatedSanityCheckQueueOrder(h)
        assert(unixMs(0) == unixMsAtReferenceDate, "reference-date → unix ms conversion")
        print("OK. ISOLATED_RUN_IDEAS (api) completed.")
    }
}

private func isolatedSanityCheckModelRoundtrip(dir: String) async throws {
    let legacy = FilePath(dir).appending("legacy.\(json)")
    try "{text: \"old\", workflow_id: \"w\", created_at: 5.0}"
        .write(toFile: legacy.string, atomically: true, encoding: .utf8)
    let old = try await FileLoader.loadIdeaAtPath(legacy)
    assert(old.state == .idle && old.lastExecutedAt == nil, "legacy idea decodes idle/never-executed")
    let active = FilePath(dir).appending("active.\(json)")
    try "{text: \"a\", workflow_id: \"w\", created_at: 5.0, state: \"active\"}"
        .write(toFile: active.string, atomically: true, encoding: .utf8)
    let migrated = try await FileLoader.loadIdeaAtPath(active)
    assert(migrated.state == .idle, "the legacy value `active` decodes idle")
    for state in [IdeaState.paused, .running] {
        let fresh = FilePath(dir).appending("fresh-\(state.rawValue).\(json)")
        try await FileLoader.saveIdea(
            Idea(text: "t", workflowId: "w", createdAt: 1, state: state, lastExecutedAt: 2), at: fresh
        )
        let back = try await FileLoader.loadIdeaAtPath(fresh)
        assert(back.state == state && back.lastExecutedAt == 2, "\(state.rawValue) survives the save/load trip")
    }
    print("OK. ISOLATED_RUN_IDEAS (api) C0: legacy decode + field roundtrip.")
}

private func isolatedSanityCheckDirShape(_ h: IdeaHandler, dir: String) async throws {
    assert(h.ideasDir(dir).string == dir + "/.openloop/ideas", "ideas dir shape")
    let names = try await h.ownWorkflowNames(for: dir)
    assert(names["nightly-guard"] == "Nightly guard", "workflow name join, got: \(names)")
    print("OK. ISOLATED_RUN_IDEAS (api) C1: dir shape + name join.")
}

private func isolatedSanityCheckWorkflowGate(_ h: IdeaHandler, dir: String) async throws {
    try await h.ensureOwnWorkflow("nightly-guard", at: dir)
    for hostile in ["../escape", "a/b", "no-such-wf", ""] {
        do { try await h.ensureOwnWorkflow(hostile, at: dir); assertionFailure("must reject `\(hostile)`") }
        catch let abort as Abort where abort.status == .notFound { }
        catch { assertionFailure("wrong error for `\(hostile)`: \(error)") }
    }
    try await isolatedSanityAssertScheduledRejected(h, dir: dir)
    print("OK. ISOLATED_RUN_IDEAS (api) C2: own-workflow gate (traversal ids + manual-only).")
}

private func isolatedSanityAssertScheduledRejected(_ h: IdeaHandler, dir: String) async throws {
    let fp = FilePath(dir).appending(".openloop/workflows/sched.\(json)")
    try "{name: \"S\", desc: \"d\", every_secs: 60, agent: \"a\", ask: \"\", levels: [[]]}"
        .write(toFile: fp.string, atomically: true, encoding: .utf8)
    do { try await h.ensureOwnWorkflow("sched", at: dir); assertionFailure("scheduled workflow must reject") }
    catch let abort as Abort where abort.status == .badRequest { }
    catch { assertionFailure("wrong error for scheduled workflow: \(error)") }
}

private func sanityInfo(_ id: String, _ created: Int64, _ last: Int64?, _ state: IdeaState = .idle) -> IdeaInfo {
    IdeaInfo(id: id, text: "t", workflow_id: "w", workflow_name: nil, created_at: created,
             instance_id: "/p", state: state, last_executed_at: last, steps: 0, mini_subtasks: nil)
}

private func isolatedSanityCheckQueueOrder(_ h: IdeaHandler) {
    let a = sanityInfo("a", 100, nil), b = sanityInfo("b", 200, 500), c = sanityInfo("c", 300, 400)
    let p = sanityInfo("p", 50, nil, .paused)
    let r = sanityInfo("r", 60, nil, .running)
    let all = [b, p, a, c, r]
    assert(h.queueOrder(all).map(\.id) == ["a", "c", "b"], "ascending (last ?? created), paused/running excluded")
    assert(h.pausedIdeas(all).map(\.id) == ["p"], "paused ideas land in their own list")
    let done = sanityInfo("a", 100, 999)
    let rotated = h.queueOrder([done, b, c])
    assert(rotated.map(\.id) == ["c", "b", "a"], "fresh completion drops to the rotation's top")
    assert(rotated[0].id == "c" && rotated[2].id == "a", "rendered [2] = just-finished, [3] = ran before it")
    print("OK. ISOLATED_RUN_IDEAS (api) C3: queue order contract (rotation + paused).")
}
#endif
