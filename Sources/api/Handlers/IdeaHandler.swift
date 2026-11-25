import Vapor
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import shared

struct IdeaHandler: Sendable {

    func getAll(req: Request) async throws -> IdeaListResponse {
        let instancePath = try await req.validatedInstancePath()
        var ideas = try await collectIdeas(at: instancePath, logger: req.logger)
        ideas.sort { $0.createdAt > $1.createdAt }
        return IdeaListResponse(instanceId: instancePath, ideas: ideas)
    }

    func getQueue(req: Request) async throws -> IdeaQueueResponse {
        var all: [IdeaInfo] = []
        var heldProjects: [String: Bool] = [:]
        for instancePath in try await req.knownInstancePaths() {
            let ideas = rotationIdeas(try await collectIdeas(at: instancePath, logger: req.logger))
            all += ideas
            if ideas.notEmpty, await IdeaExecutor.projectIdeasPaused(at: instancePath) {
                heldProjects[instancePath] = true
            }
        }
        let queue = queueOrder(all)
        let paused = pausedIdeas(all)
        let done = doneIdeas(all)
        let running = all.filter { $0.state == .running }
        assert(queue.count + paused.count + done.count + running.count == all.count,
               "every idea is queued, paused, done, or running")
        return IdeaQueueResponse(ideas: queue, paused: paused, done: done, current: running.first,
                                 enginePaused: await IdeaExecutor.enginePaused(),
                                 projectPauses: heldProjects)
    }

    func create(req: Request) async throws -> IdeaResponse {
        let instancePath = try await req.validatedInstancePath()
        let body = try req.content.decode(IdeaCreateRequest.self)
        let text = body.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.notEmpty else { throw Abort(.badRequest, reason: "Idea text is empty") }
        try await ensureOwnWorkflow(body.workflowId, at: instancePath)
        return try await persist(text: text, workflowId: body.workflowId, at: instancePath)
    }

    // MARK: - Pause / resume (the web UI's lever on the rotation)

    func pause(req: Request) async throws -> Response {
        try await setState(req: req, .paused)
    }

    func resume(req: Request) async throws -> Response {
        try await setState(req: req, .idle)
    }

    /// TODO: refuse the ILLEGAL moves with 409 — resume on `running`, pause on `done`; the UI never offers them, the API does.
    private func setState(req: Request, _ state: IdeaState) async throws -> Response {
        let instancePath = try await req.validatedInstancePath()
        let ideaId = try req.routeParam("iid")
        guard isSafeId(ideaId) else { throw Abort(.badRequest, reason: "Unsafe idea id `\(ideaId)`") }
        let fp = ideasDir(instancePath).appending("\(ideaId).\(json)")
        guard var fresh = await IdeaExecutor.loadIdeaWithRetry(fp) else {
            throw Abort(.notFound, reason: "No idea `\(ideaId)` at this instance")
        }
        fresh.state = state
        fresh.doneAt = nil // leaving `done` (a resume, or a pause) retires the stamp — the state is the fact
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

    /// The global share is a library, never a run target — ONE owner of that rule for the engine and the UI.
    func rotationIdeas(_ ideas: [IdeaInfo]) -> [IdeaInfo] {
        ideas.filter { !Self.isShareIdea($0) }
    }

    static func isShareIdea(_ idea: IdeaInfo) -> Bool {
        FilePath(idea.instanceId) == Paths.globalShareRoot
    }

    func queueOrder(_ ideas: [IdeaInfo]) -> [IdeaInfo] {
        ideas.filter { inRotation($0.state) }
            .sorted { (queueKey($0), $0.id) < (queueKey($1), $1.id) }
    }

    fileprivate func pausedIdeas(_ ideas: [IdeaInfo]) -> [IdeaInfo] {
        ideas.filter { $0.state == .paused }
            .sorted { ($0.createdAt, $0.id) > ($1.createdAt, $1.id) }
    }

    /// The finished shelf, newest-finished first. Internal, not private: the executor's sanity suite pins its order.
    func doneIdeas(_ ideas: [IdeaInfo]) -> [IdeaInfo] {
        ideas.filter { $0.state == .done }
            .sorted { (doneKey($0), $0.id) > (doneKey($1), $1.id) }
    }

    /// The retirement moment, else creation — an idea retired before the stamp existed has only that moment.
    private func doneKey(_ idea: IdeaInfo) -> Int64 {
        idea.doneAt ?? idea.createdAt
    }

    /// The rotation's order: least recently served first — an idea that never ran is served by its creation time.
    private func queueKey(_ idea: IdeaInfo) -> Int64 {
        idea.lastExecutedAt ?? idea.createdAt
    }

    // MARK: - Private

    private func persist(text: String, workflowId: String, at instancePath: String) async throws -> IdeaResponse {
        assert(text.notEmpty)
        assert(isSafeId(workflowId))
        let dir = ideasDir(instancePath)
        _ = PathIO.createDirectoryIfNotExists(atPath: dir.string)
        let idea = Idea(text: text, workflowId: workflowId, createdAt: Date().timeIntervalSinceReferenceDate)
        let id = UUID().uuidString
        try await FileLoader.saveIdea(idea, at: dir.appending("\(id).\(json)"))
        return IdeaResponse(instanceId: instancePath, ideaId: id, text: idea.text,
                            workflowId: idea.workflowId, createdAt: idea.createdAt.refToUnixMs)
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
        assert(idea.state == .done || idea.doneAt == nil, "done_at rides only on a done idea — the wire promises it")
        return IdeaInfo(id: String(file.dropLast(".\(json)".count)), text: idea.text,
                 workflowId: idea.workflowId, workflowName: wfNames[idea.workflowId],
                 createdAt: idea.createdAt.refToUnixMs, instanceId: instancePath,
                 state: idea.state, lastExecutedAt: idea.lastExecutedAt.map { $0.refToUnixMs },
                 doneAt: idea.doneAt.map { $0.refToUnixMs },
                 steps: idea.miniSubtasks.count,
                 miniSubtasks: idea.miniSubtasks.isEmpty ? nil : idea.miniSubtasks)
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

private func inRotation(_ state: IdeaState) -> Bool {
    switch state {
    case .idle: return true
    case .running, .paused, .done: return false
    }
}

extension IdeaHandler {
    struct IdeaInfo: Content, Sendable {
        var id: String
        var text: String
        var workflowId: String
        var workflowName: String?
        var createdAt: Int64
        var instanceId: String
        var state: IdeaState
        var lastExecutedAt: Int64?
        /// When the done check retired the idea (unix ms) — present on a `done` idea only.
        var doneAt: Int64?
        var steps: Int
        var miniSubtasks: [MiniSubtask]?

        /// The idea's micro-task ledger: nil on the wire means "none recorded yet", never "unknown".
        var ledger: [MiniSubtask] {
            guard let miniSubtasks else { return [] }
            return miniSubtasks
        }

        enum CodingKeys: String, CodingKey {
            case id, text, state, steps
            case workflowId = "workflow_id"
            case workflowName = "workflow_name"
            case createdAt = "created_at"
            case instanceId = "instance_id"
            case lastExecutedAt = "last_executed_at"
            case doneAt = "done_at"
            case miniSubtasks = "mini_subtasks"
        }
    }

    struct IdeaListResponse: Content, Sendable {
        var instanceId: String
        var ideas: [IdeaInfo]

        enum CodingKeys: String, CodingKey {
            case ideas
            case instanceId = "instance_id"
        }
    }

    struct IdeaQueueResponse: Content, Sendable {
        var ideas: [IdeaInfo]
        var paused: [IdeaInfo]
        var done: [IdeaInfo]
        var current: IdeaInfo?
        var enginePaused: Bool
        var projectPauses: [String: Bool]

        enum CodingKeys: String, CodingKey {
            case ideas, paused, done, current
            case enginePaused = "engine_paused"
            case projectPauses = "project_pauses"
        }
    }

    struct IdeaEngineStateResponse: Content, Sendable {
        var paused: Bool
    }

    private struct IdeaCreateRequest: Content, Sendable {
        var text: String
        var workflowId: String

        enum CodingKeys: String, CodingKey {
            case text
            case workflowId = "workflow_id"
        }
    }

    struct IdeaResponse: Content, Sendable {
        var instanceId: String
        var ideaId: String
        var text: String
        var workflowId: String
        var createdAt: Int64

        enum CodingKeys: String, CodingKey {
            case text
            case instanceId = "instance_id"
            case ideaId = "idea_id"
            case workflowId = "workflow_id"
            case createdAt = "created_at"
        }
    }
}

#if ISOLATED_RUN_IDEAS
// Isolated sanity run — enable via the ISOLATED_RUN_IDEAS + ISOLATED_RUN defines in Package.swift.
#if !DEBUG
#error("assert() compiles out under -O: this suite would print `completed` while checking nothing. Build debug (or drop the define for release).")
#endif
private let unixMsAtReferenceDate: Int64 = 978_307_200_000

private func isolatedSanitySeedWorkflow(at dir: String) {
    let wf = FilePath(dir).appending(".openloop/workflows/nightly-guard.\(json)")
    try? FileManager.default.createDirectory(
        atPath: wf.removingLastComponent().string, withIntermediateDirectories: true
    )
    try? #"{name: "Nightly guard", desc: "d", every_secs: 0, agent: "a", ask: "", levels: [[]]}"#
        .write(toFile: wf.string, atomically: true, encoding: .utf8)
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
        assert(0.0.refToUnixMs == unixMsAtReferenceDate, "reference-date → unix ms conversion")
        print("OK. ISOLATED_RUN_IDEAS (api) completed.")
    }
}

private func isolatedSanityCheckModelRoundtrip(dir: String) async throws {
    let legacy = FilePath(dir).appending("legacy.\(json)")
    try #"{text: "old", workflow_id: "w", created_at: 5.0}"#
        .write(toFile: legacy.string, atomically: true, encoding: .utf8)
    let old = try await FileLoader.loadIdeaAtPath(legacy)
    assert(old.state == .idle && old.lastExecutedAt == nil, "legacy idea decodes idle/never-executed")
    let active = FilePath(dir).appending("active.\(json)")
    try #"{text: "a", workflow_id: "w", created_at: 5.0, state: "active"}"#
        .write(toFile: active.string, atomically: true, encoding: .utf8)
    let migrated = try await FileLoader.loadIdeaAtPath(active)
    assert(migrated.state == .idle, "the legacy value `active` decodes idle")
    for state in [IdeaState.paused, .running, .done] {
        let fresh = FilePath(dir).appending("fresh-\(state.rawValue).\(json)")
        try await FileLoader.saveIdea(
            Idea(text: "t", workflowId: "w", createdAt: 1, state: state, lastExecutedAt: 2,
                 doneAt: state == .done ? 3 : nil), at: fresh
        )
        let back = try await FileLoader.loadIdeaAtPath(fresh)
        assert(back.state == state && back.lastExecutedAt == 2, "\(state.rawValue) survives the save/load trip")
        assert(back.doneAt == (state == .done ? 3 : nil), "done_at rides only on a done idea — got \(String(describing: back.doneAt))")
    }
    assert(old.miniSubtasks.isEmpty, "a legacy idea has no micro-tasks yet")
    let failed = FilePath(dir).appending("failed.\(json)")
    try await FileLoader.saveIdea(
        Idea(text: "t", workflowId: "w", createdAt: 1,
             miniSubtasks: [MiniSubtask(id: "s1", task: "the step", result: .failed)]), at: failed
    )
    let failedBack = try await FileLoader.loadIdeaAtPath(failed)
    assert(failedBack.miniSubtasks == [MiniSubtask(id: "s1", task: "the step", result: .failed)],
           "a micro-task's own verdict survives the save/load trip")
    let stepped = FilePath(dir).appending("stepped.\(json)")
    try await FileLoader.saveIdea(
        Idea(text: "t", workflowId: "w", createdAt: 1,
             miniSubtasks: [MiniSubtask(id: "s1", task: "did one", result: .ok),
                            MiniSubtask(id: "s2", task: "boom", result: .failed),
                            MiniSubtask(id: "s3", task: "in flight")]),
        at: stepped
    )
    let steppedRaw = try String(contentsOfFile: stepped.string, encoding: .utf8)
    assert(steppedRaw.contains("\"id\"") && steppedRaw.contains("\"task\"") && steppedRaw.contains("\"result\""),
           "entries save as dicts — raw: \(steppedRaw)")
    let steppedBack = try await FileLoader.loadIdeaAtPath(stepped)
    assert(steppedBack.miniSubtasks == [MiniSubtask(id: "s1", task: "did one", result: .ok),
                                         MiniSubtask(id: "s2", task: "boom", result: .failed),
                                         MiniSubtask(id: "s3", task: "in flight")],
           "each micro-task carries its OWN verdict through the trip")
    let mixedDicts = FilePath(dir).appending("mixed-dicts.\(json)")
    try #"{text: "x", workflow_id: "w", created_at: 1.0, mini_subtasks: [{id: "m1", task: "one"}, {id: "m2", task: "dict one", result: "ok"}]}"#
        .write(toFile: mixedDicts.string, atomically: true, encoding: .utf8)
    let mixed = try await FileLoader.loadIdeaAtPath(mixedDicts)
    assert(mixed.miniSubtasks == [MiniSubtask(id: "m1", task: "one"), MiniSubtask(id: "m2", task: "dict one", result: .ok)],
           "verdict-less and verdict-carrying dicts decode side by side")
    let bareLegacy = FilePath(dir).appending("bare-legacy.\(json)")
    try #"{text: "x", workflow_id: "w", created_at: 1.0, mini_subtasks: ["bare one"]}"#
        .write(toFile: bareLegacy.string, atomically: true, encoding: .utf8)
    do {
        _ = try await FileLoader.loadIdeaAtPath(bareLegacy)
        assertionFailure("a bare-string entry (the pre-id shape) must throw, not migrate")
    } catch { /* desired: entries without ids cannot pair with their run rows */ }
    let wire = try JSONEncoder().encode(IdeaInfo(
        id: "i", text: "t", workflowId: "w", workflowName: nil, createdAt: 1,
        instanceId: "/p", state: .idle, lastExecutedAt: nil, doneAt: nil,
        steps: 2, miniSubtasks: [MiniSubtask(id: "w1", task: "did one", result: .ok, output: "all done"),
                                 MiniSubtask(id: "w2", task: "boom", result: .failed)]))
    guard let json = String(data: wire, encoding: .utf8) else {
        return assertionFailure("JSONEncoder output is always valid UTF-8 — got \(wire) bytes")
    }
    assert(json.contains("\"id\":\"w1\"") && json.contains("\"task\":\"did one\"") && json.contains("\"result\":\"ok\"")
               && json.contains("\"output\":\"all done\"")
               && json.contains("\"task\":\"boom\"") && json.contains("\"result\":\"failed\""),
           "each micro-task's id + verdict + minimized note ride the wire — got \(json)")
    assert(json.contains("\"workflow_id\":\"w\"") && json.contains("\"created_at\":1")
               && json.contains("\"instance_id\":") && json.contains("\"mini_subtasks\":["),
           "camelCase properties still encode their snake_case wire keys (CodingKeys conversion) — got \(json)")
    print("OK. ISOLATED_RUN_IDEAS (api) C0: legacy decode + field roundtrip.")
}

private func isolatedSanityCheckDirShape(_ h: IdeaHandler, dir: String) async throws {
    assert(h.ideasDir(dir) == FilePath(dir).appending(".openloop/ideas"), "ideas dir shape")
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
    try #"{name: "S", desc: "d", every_secs: 60, agent: "a", ask: "", levels: [[]]}"#
        .write(toFile: fp.string, atomically: true, encoding: .utf8)
    do { try await h.ensureOwnWorkflow("sched", at: dir); assertionFailure("scheduled workflow must reject") }
    catch let abort as Abort where abort.status == .badRequest { }
    catch { assertionFailure("wrong error for scheduled workflow: \(error)") }
}

private func sanityInfo(_ id: String, _ created: Int64, _ last: Int64?, _ state: IdeaState = .idle,
                        doneAt: Int64? = nil) -> IdeaInfo {
    IdeaInfo(id: id, text: "t", workflowId: "w", workflowName: nil, createdAt: created,
             instanceId: "/p", state: state, lastExecutedAt: last, doneAt: doneAt,
             steps: 0, miniSubtasks: nil)
}

private func isolatedSanityCheckQueueOrder(_ h: IdeaHandler) {
    let a = sanityInfo("a", 100, nil), b = sanityInfo("b", 200, 500), c = sanityInfo("c", 300, 400)
    let p = sanityInfo("p", 50, nil, .paused)
    let r = sanityInfo("r", 60, nil, .running)
    let d = sanityInfo("d", 70, nil, .done, doneAt: 900)
    let all = [b, p, a, c, r, d]
    assert(h.queueOrder(all).map(\.id) == ["a", "c", "b"], "ascending (last ?? created), paused/done/running excluded")
    assert(h.pausedIdeas(all).map(\.id) == ["p"], "paused ideas land in their own list")
    assert(h.doneIdeas(all).map(\.id) == ["d"], "a DONE idea lands on the finished shelf, never in the rotation")
    let finished = sanityInfo("a", 100, 999)
    let rotated = h.queueOrder([finished, b, c])
    assert(rotated.map(\.id) == ["c", "b", "a"], "fresh completion drops to the rotation's top")
    assert(rotated[0].id == "c" && rotated[2].id == "a", "rendered [2] = just-finished, [3] = ran before it")
    let share = IdeaInfo(id: "lib", text: "t", workflowId: "w", workflowName: nil, createdAt: 1,
                         instanceId: Paths.globalShareRoot.string, state: .idle, lastExecutedAt: nil,
                         doneAt: nil, steps: 0, miniSubtasks: nil)
    assert(h.rotationIdeas([share, b]).map(\.id) == ["b"],
           "a share idea never enters the rotation — the UI must not paint an unclaimable UP NEXT")
    assert(IdeaHandler.isShareIdea(share) && !IdeaHandler.isShareIdea(b), "one predicate owns the share rule")
    print("OK. ISOLATED_RUN_IDEAS (api) C3: queue order contract (rotation + paused + done + the share gate).")
}
#endif
