import Vapor
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import shared

private let machineLabelPrefix = "machine · "
private let machineLabelIdLength = 4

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
        return queueResponse(all, enginePaused: await IdeaExecutor.enginePaused(), projectPauses: heldProjects)
    }

    /// Internal, not private: the sanity suite pins the wire's three lists (rotation, the fleet's seats, this machine's own).
    func queueResponse(
        _ all: [IdeaInfo], enginePaused: Bool, projectPauses: [String: Bool]
    ) -> IdeaQueueResponse {
        let running = all.filter { $0.state == .running }
        return IdeaQueueResponse(ideas: rotation(all, running: running), paused: pausedIdeas(all),
                                 done: doneIdeas(all), running: running,
                                 current: running.first { IdeaExecutor.isMine($0.claimedBy) },
                                 machine: IdeaExecutor.machineIdentity,
                                 enginePaused: enginePaused, projectPauses: projectPauses)
    }

    /// This machine's rotation: busy projects last, in the rotation's own order (`sorted` is not stable — two filters).
    private func rotation(_ all: [IdeaInfo], running: [IdeaInfo]) -> [IdeaInfo] {
        let closed = IdeaExecutor.foreignClaimedProjects(all, now: Date().timeIntervalSinceReferenceDate)
        let queue = queueOrder(all)
        assert(queue.count + pausedIdeas(all).count + doneIdeas(all).count + running.count == all.count,
               "every idea is queued, paused, done, or running")
        return queue.filter { !closed.contains($0.instanceId) } + queue.filter { closed.contains($0.instanceId) }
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

    /// The illegal moves are refused with 409 — the UI never offers them, the API does.
    private func setState(req: Request, _ state: IdeaState) async throws -> Response {
        let instancePath = try await req.validatedInstancePath()
        let ideaId = try req.routeParam("iid")
        guard isSafeId(ideaId) else { throw Abort(.badRequest, reason: "Unsafe idea id `\(ideaId)`") }
        let fp = ideasDir(instancePath).appending("\(ideaId).\(json)")
        guard var fresh = await IdeaExecutor.loadIdeaWithRetry(fp) else {
            throw Abort(.notFound, reason: "No idea `\(ideaId)` at this instance")
        }
        if let reason = refusedMove(fresh, to: state) { throw Abort(.conflict, reason: reason) }
        assert(state == .paused || state == .idle, "the lever writes only paused or idle — running and done are the executor's alone")
        fresh.state = state
        fresh.doneAt = nil // leaving `done` (a resume, or a pause) retires the stamp — the state is the fact
        fresh.claimedBy = nil
        try await FileLoader.saveIdea(fresh, at: fp)
        return Response(status: .ok)
    }

    /// Every 409 the lever can earn, in one place: the UI's disabled lever is the first line, this is the second.
    /// Internal, not private: the sanity suite pins the foreign claim's 409 without manufacturing a `Request`.
    func refusedMove(_ idea: Idea, to state: IdeaState) -> String? {
        if let holder = IdeaExecutor.foreignLiveHolder(idea, now: Date().timeIntervalSinceReferenceDate) {
            return "\(machineLabel(holder)) holds this idea's current turn — pause it there, or wait for the turn to finish."
        }
        return Self.illegalMove(on: idea, to: state)
    }

    // TODO: the machine name roster (UX spec §12 rule 4) makes this say `mbp-1` instead.
    /// The holder's spelling on the wire's every surface — ideas.js's `holderLabel()` is the JS twin of this function.
    private func machineLabel(_ id: String) -> String {
        assert(id.notEmpty)
        return "\(machineLabelPrefix)\(id.prefix(machineLabelIdLength))"
    }

    /// Internal, not private: the sanity suite pins the moves without manufacturing a `Request`.
    /// A pause on this machine's OWN running idea stays legal on purpose — the user's word outranks the turn (C9).
    static func illegalMove(on idea: Idea, to state: IdeaState) -> String? {
        switch state {
        case .idle:
            return idea.state == .running
                ? "This idea is running — resuming it would drop a live turn; wait for the turn to finish." : nil
        case .paused:
            return idea.state == .done
                ? "This idea is done — resume it to bring it back into the rotation; pausing a finished idea means nothing." : nil
        case .running, .done:
            return "`\(state.rawValue)` is written by the executor alone — no lever sets it."
        }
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
        assert(idea.state == .running ? idea.claimedBy != nil : idea.claimedBy == nil,
               "claimed_by rides exactly a running idea — the wire promises it")
        return IdeaInfo(id: String(file.dropLast(".\(json)".count)), text: idea.text,
                 workflowId: idea.workflowId, workflowName: wfNames[idea.workflowId],
                 createdAt: idea.createdAt.refToUnixMs, instanceId: instancePath,
                 state: idea.state, lastExecutedAt: idea.lastExecutedAt.map { $0.refToUnixMs },
                 doneAt: idea.doneAt.map { $0.refToUnixMs },
                 steps: idea.miniSubtasks.count,
                 miniSubtasks: idea.miniSubtasks.isEmpty ? nil : idea.miniSubtasks,
                 claimedBy: idea.claimedBy,
                 // The ONE clock that decides "elsewhere" is alive: 16 h, owned by IdeaExecutor. Born here, on
                 // the wire, so a browser never guesses staleness from its own clock (two machines may disagree).
                 live: IdeaExecutor.isLive(idea, now: Date().timeIntervalSinceReferenceDate))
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
        /// The machine holding the current turn (`MachineIdentity.id`); nil = nobody — a non-running idea carries no owner.
        var claimedBy: String? = nil
        /// True while a running idea's claim is younger than the executor's 16 h window — a stale seat reads false,
        /// so the page never paints a lock that no longer exists. False on every non-running idea.
        var live: Bool = false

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
            case claimedBy = "claimed_by"
            case live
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
        var running: [IdeaInfo]
        /// THIS machine's own seat (kept beside `running` until the frontend migrates to the rail).
        var current: IdeaInfo?
        var machine: MachineIdentity
        var enginePaused: Bool
        var projectPauses: [String: Bool]

        enum CodingKeys: String, CodingKey {
            case ideas, paused, done, current, running, machine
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
        try await isolatedSanityCheckClaimOwnership(h, dir: dir)
        assert(0.0.refToUnixMs == unixMsAtReferenceDate, "reference-date → unix ms conversion")
        print("OK. ISOLATED_RUN_IDEAS (api) completed.")
    }
}

private func isolatedSanityCheckClaimOwnership(_ h: IdeaHandler, dir: String) async throws {
    let claimed = FilePath(dir).appending("claimed.\(json)")
    try await FileLoader.saveIdea(
        Idea(text: "t", workflowId: "w", createdAt: 1, state: .running, lastExecutedAt: 2, claimedBy: "mbp-1"),
        at: claimed)
    let raw = try String(contentsOfFile: claimed.string, encoding: .utf8)
    assert(raw.contains("\"claimed_by\"") && raw.contains("mbp-1"), "claimed_by rides the file — raw: \(raw)")
    let back = try await FileLoader.loadIdeaAtPath(claimed)
    assert(back.claimedBy == "mbp-1" && back.state == .running, "claimed_by survives the roundtrip")
    let legacyFile = FilePath(dir).appending("legacy.\(json)")
    try #"{text: "x", workflow_id: "w", created_at: 1.0}"#
        .write(toFile: legacyFile.string, atomically: true, encoding: .utf8)
    let legacy = try await FileLoader.loadIdeaAtPath(legacyFile)
    assert(legacy.claimedBy == nil && legacy.state == .idle,
           "an old file without claimed_by decodes nil — nobody holds the turn")
    let emptyFile = FilePath(dir).appending("empty-owner.\(json)")
    try #"{text: "x", workflow_id: "w", created_at: 1.0, claimed_by: ""}"#
        .write(toFile: emptyFile.string, atomically: true, encoding: .utf8)
    let empty = try await FileLoader.loadIdeaAtPath(emptyFile)
    assert(empty.claimedBy == nil, "the interim empty-owner spelling reads as nobody too")
    let unowned = FilePath(dir).appending("unowned.\(json)")
    try await FileLoader.saveIdea(Idea(text: "t", workflowId: "w", createdAt: 1), at: unowned)
    let unownedRaw = try String(contentsOfFile: unowned.string, encoding: .utf8)
    assert(!unownedRaw.contains("claimed_by") && !unownedRaw.contains("null"),
           "an unclaimed idea writes no owner at all — absent, never null — raw: \(unownedRaw)")
    isolatedSanityCheckQueueWire(h)
    print("OK. ISOLATED_RUN_IDEAS (api) C4: claimed_by format (rides the file; a missing, null, or empty owner is nobody; a running idea without one is a DEBUG assert).")
}

/// The wire's three promises: busy projects sort last, `current` is THIS machine's seat, `running` carries every owner.
private func isolatedSanityCheckQueueWire(_ h: IdeaHandler) {
    let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
    let mine = wireInfo("mine", at: "/p1", state: .running, by: IdeaExecutor.machineId, last: nowMs)
    let theirs = wireInfo("theirs", at: "/p2", state: .running, by: "other-machine", last: nowMs)
    let stale = wireInfo("stale", at: "/p2", state: .running, by: "other-machine", last: nowMs - staleClaimMs)
    let blocked = wireInfo("blocked", at: "/p2", created: 100)
    let open = wireInfo("open", at: "/p3", created: 5_000)
    let response = h.queueResponse([mine, theirs, stale, blocked, open], enginePaused: false, projectPauses: [:])
    assert(response.ideas.map(\.id) == ["open", "blocked"],
           "busy projects sort last, so ideas[0] is a promise this machine keeps — got \(response.ideas.map(\.id))")
    assert(response.current?.id == "mine", "current is THIS machine's own seat, never another machine's")
    assert(response.running.map(\.id) == ["mine", "theirs", "stale"], "running carries every seat in the pool, live or stale")
    assert(response.running.first { $0.id == "stale" }?.live == false && theirs.live,
           "a stale seat rides running as NOT live — the page must not paint a lock that does not exist")
    let wire = String(data: try! JSONEncoder().encode(response), encoding: .utf8) ?? ""
    assert(wire.contains("\"running\":[") && wire.contains("\"machine\":{") && wire.contains("\"claimed_by\":")
           && wire.contains("\"live\":"),
           "the wire names the running lane, this machine, every owner, and its liveness — got \(wire.prefix(240))")
    isolatedSanityCheckIllegalMoves()
    isolatedSanityCheckElsewhereLane(h)
}

/// A foreign claim of a given age — the seat behind the elsewhere lane's two states.
private func foreignClaim(ageSecs: Double) -> Idea {
    Idea(text: "t", workflowId: "w", createdAt: 1, state: .running,
         lastExecutedAt: Date().timeIntervalSinceReferenceDate - ageSecs, claimedBy: "other-machine")
}

private let staleClaimMs: Int64 = 17 * 3_600_000

/// C47 — the elsewhere lane: a live foreign seat is a lock, a stale one is claimable, and the 409 names the holder.
private func isolatedSanityCheckElsewhereLane(_ h: IdeaHandler) {
    let liveRefusal = h.refusedMove(foreignClaim(ageSecs: 0), to: .paused)
    assert(liveRefusal?.hasPrefix("machine · othe") == true && liveRefusal?.contains("pause it there") == true,
           "a live foreign claim refuses the lever, naming its holder — got \(String(describing: liveRefusal))")
    assert(h.refusedMove(foreignClaim(ageSecs: 17 * 3600), to: .paused) == nil,
           "a 17 h-old claim no longer holds the turn — the stale clock already released it")
    print("OK. ISOLATED_RUN_IDEAS (api) C47: elsewhere lane (a live seat locks, a stale one is claimable, the 409 names the holder).")
}

/// The lever's refusals: what a stale tab must never write, and what stays legal on purpose.
private func isolatedSanityCheckIllegalMoves() {
    let idle = Idea(text: "t", workflowId: "w", createdAt: 1)
    assert(IdeaHandler.illegalMove(on: idle, to: .paused) == nil && IdeaHandler.illegalMove(on: idle, to: .idle) == nil,
           "an idle idea accepts both levers")
    let running = Idea(text: "t", workflowId: "w", createdAt: 1, state: .running, lastExecutedAt: 1, claimedBy: "other")
    assert(IdeaHandler.illegalMove(on: running, to: .paused) == nil,
           "a pause on a running idea stays legal — the user's word outranks the turn (C9)")
    assert(IdeaHandler.illegalMove(on: running, to: .idle) != nil,
           "a resume on a running idea would silently drop a live turn — refused")
    let done = Idea(text: "t", workflowId: "w", createdAt: 1, state: .done, doneAt: 2)
    assert(IdeaHandler.illegalMove(on: done, to: .idle) == nil, "a done idea resumes back into the rotation")
    assert(IdeaHandler.illegalMove(on: done, to: .paused) != nil, "a pause on a done idea means nothing — refused")
}

private func wireInfo(
    _ id: String, at instance: String, state: IdeaState = .idle,
    by claimedBy: String? = nil, last: Int64? = nil, created: Int64 = 1
) -> IdeaHandler.IdeaInfo {
    var info = IdeaHandler.IdeaInfo(id: id, text: "t", workflowId: "wf", workflowName: nil, createdAt: created,
                                    instanceId: instance, state: state, lastExecutedAt: last, doneAt: nil,
                                    steps: 0, miniSubtasks: nil, claimedBy: claimedBy)
    info.live = IdeaExecutor.isLive(info, now: Date().timeIntervalSinceReferenceDate)
    return info
}

private func isolatedSanityCheckModelRoundtrip(dir: String) async throws {
    let legacy = FilePath(dir).appending("legacy.\(json)")
    try #"{text: "old", workflow_id: "w", created_at: 5.0, claimed_by: ""}"#
        .write(toFile: legacy.string, atomically: true, encoding: .utf8)
    let old = try await FileLoader.loadIdeaAtPath(legacy)
    assert(old.state == .idle && old.lastExecutedAt == nil, "legacy idea decodes idle/never-executed")
    let active = FilePath(dir).appending("active.\(json)")
    try #"{text: "a", workflow_id: "w", created_at: 5.0, claimed_by: "", state: "active"}"#
        .write(toFile: active.string, atomically: true, encoding: .utf8)
    let migrated = try await FileLoader.loadIdeaAtPath(active)
    assert(migrated.state == .idle, "the legacy value `active` decodes idle")
    for state in [IdeaState.paused, .running, .done] {
        let fresh = FilePath(dir).appending("fresh-\(state.rawValue).\(json)")
        try await FileLoader.saveIdea(
            Idea(text: "t", workflowId: "w", createdAt: 1, state: state, lastExecutedAt: 2,
                 doneAt: state == .done ? 3 : nil, claimedBy: state == .running ? "mbp-1" : nil), at: fresh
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
    try #"{text: "x", workflow_id: "w", created_at: 1.0, claimed_by: "", mini_subtasks: [{id: "m1", task: "one"}, {id: "m2", task: "dict one", result: "ok"}]}"#
        .write(toFile: mixedDicts.string, atomically: true, encoding: .utf8)
    let mixed = try await FileLoader.loadIdeaAtPath(mixedDicts)
    assert(mixed.miniSubtasks == [MiniSubtask(id: "m1", task: "one"), MiniSubtask(id: "m2", task: "dict one", result: .ok)],
           "verdict-less and verdict-carrying dicts decode side by side")
    let bareLegacy = FilePath(dir).appending("bare-legacy.\(json)")
    try #"{text: "x", workflow_id: "w", created_at: 1.0, claimed_by: "", mini_subtasks: ["bare one"]}"#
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
