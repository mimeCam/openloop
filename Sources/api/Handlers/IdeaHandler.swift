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
private let thisMachineLabel = "this machine"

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
    func queueResponse(_ all: [IdeaInfo], enginePaused: Bool, projectPauses: [String: Bool],
                       now: Double = Date().timeIntervalSinceReferenceDate) -> IdeaQueueResponse {
        assert(now.isFinite, "now must be a finite reference-date timestamp")
        let running = all.filter { $0.state == .running }
        return IdeaQueueResponse(ideas: rotation(all, running: running, now: now), paused: pausedIdeas(all),
                                 done: doneIdeas(all), blocked: blockedIdeas(all), running: running,
                                 current: running.first { IdeaExecutor.isMine($0.claimedBy) },
                                 machine: IdeaExecutor.machineIdentity,
                                 enginePaused: enginePaused, projectPauses: projectPauses)
    }

    /// This machine's rotation: busy projects last, in the rotation's own order (`sorted` is not stable — two filters).
    private func rotation(_ all: [IdeaInfo], running: [IdeaInfo], now: Double) -> [IdeaInfo] {
        let closed = IdeaExecutor.foreignClaimedProjects(all, now: now)
        let queue = queueOrder(all)
        assert(queue.count + pausedIdeas(all).count + doneIdeas(all).count + blockedIdeas(all).count + running.count == all.count,
               "every idea is queued, paused, done, blocked, or running")
        let free = queue.filter { !closed.contains($0.instanceId) }
        let locked = queue.filter { closed.contains($0.instanceId) }
        assert(free.count + locked.count == queue.count, "free and locked lanes must partition the queue")
        return free + locked
    }

    func create(req: Request) async throws -> IdeaResponse {
        let instancePath = try await req.validatedInstancePath()
        let body = try req.content.decode(IdeaCreateRequest.self)
        let text = body.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.notEmpty else { throw Abort(.badRequest, reason: "Idea text is empty") }
        try await ensureOwnWorkflow(body.workflowId, at: instancePath)
        return try await persist(text: text, workflowId: body.workflowId, at: instancePath)
    }

    func getOne(req: Request) async throws -> IdeaInfo {
        let instancePath = try await req.validatedInstancePath()
        let ideaId = try req.routeParam("iid")
        guard isSafeId(ideaId) else { throw Abort(.badRequest, reason: "Unsafe idea id `\(ideaId)`") }
        let fp = ideasDir(instancePath).appending("\(ideaId).\(json)")
        guard let idea = await IdeaExecutor.loadIdeaWithRetry(fp) else {
            throw Abort(.notFound, reason: "No idea `\(ideaId)` at this instance")
        }
        let wfNames = try await ownWorkflowNames(for: instancePath)
        return info(file: "\(ideaId).\(json)", idea: idea, wfNames: wfNames, at: instancePath)
    }

    func feedback(req: Request) async throws -> Response {
        let (fp, fresh) = try await loadFreshIdea(req)
        let text = try await feedbackText(req)
        if let refusal = feedbackRefusal(fresh) { throw Abort(.conflict, reason: refusal) }
        var idea = fresh
        answer(&idea, with: text)
        try await FileLoader.saveIdea(idea, at: fp)
        return Response(status: .ok)
    }

    private func loadFreshIdea(_ req: Request) async throws -> (FilePath, Idea) {
        let instancePath = try await req.validatedInstancePath()
        if isShareInstance(instancePath) {
            throw Abort(.badRequest, reason: "The global share is read-only — answer a blocked idea in its own project.")
        }
        let ideaId = try req.routeParam("iid")
        guard isSafeId(ideaId) else { throw Abort(.badRequest, reason: "Unsafe idea id `\(ideaId)`") }
        let fp = ideasDir(instancePath).appending("\(ideaId).\(json)")
        guard let fresh = await IdeaExecutor.loadIdeaWithRetry(fp) else {
            throw Abort(.notFound, reason: "No idea `\(ideaId)` at this instance")
        }
        return (fp, fresh)
    }

    private func feedbackText(_ req: Request) async throws -> String {
        let text = try req.content.decode(FeedbackRequest.self).feedback
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.notEmpty else { throw Abort(.badRequest, reason: "Feedback is empty") }
        return text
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
        let ideaId = try req.routeParam("iid")
        guard isSafeId(ideaId) else { throw Abort(.badRequest, reason: "Unsafe idea id `\(ideaId)`") }
        let fp = ideasDir(try await req.validatedInstancePath()).appending("\(ideaId).\(json)")
        guard var fresh = await IdeaExecutor.loadIdeaWithRetry(fp) else {
            throw Abort(.notFound, reason: "No idea `\(ideaId)` at this instance")
        }
        if let reason = refusedMove(fresh, to: state) { throw Abort(.conflict, reason: reason) }
        try await applyLever(state, to: &fresh, at: fp)
        return Response(status: .ok)
    }

    /// Internal, not private — the ISOLATED_RUN_IDEAS sanity suite drives the real write through it (C48, C53).
    func applyLever(_ state: IdeaState, to fresh: inout Idea, at fp: FilePath) async throws {
        try await FileLoader.applyLever(state, to: &fresh, at: fp)
    }

    /// Every 409 the lever can earn, in one place: the UI's disabled lever is the first line, this is the second.
    /// Internal, not private: the sanity suite pins the refusals without manufacturing a `Request`.
    func refusedMove(_ idea: Idea, to state: IdeaState) -> String? {
        let now = Date().timeIntervalSinceReferenceDate
        return [Self.heldByAnotherMachine(idea, now: now),
                Self.resumeDuringTheStep(idea, to: state, now: now),
                Self.illegalMove(on: idea, to: state)]
            .compactMap { $0 }
            .first
    }

    /// One question, no state matrix: does ANOTHER machine hold this idea on a fresh claim, whatever the state? Running, or paused while it
    /// finishes its step — its lever is not this machine's to move. An expired holder refuses nothing: the stale clock is the only takeover.
    private static func heldByAnotherMachine(_ idea: Idea, now: Double) -> String? {
        guard let holder = IdeaExecutor.freshClaimHolder(idea, now: now), !IdeaExecutor.isMine(holder) else { return nil }
        assert(idea.isFinishing || idea.state == .running, "a fresh foreign holder sits on a running turn or a finishing park — never an idle or done idea")
        return idea.isFinishing ? finishingRefusal(holder) : heldTurnRefusal(holder)
    }

    /// An `idle` write here would let the next tick on another computer claim a step that is still running.
    private static func resumeDuringTheStep(_ idea: Idea, to state: IdeaState, now: Double) -> String? {
        guard state == .idle, idea.isFinishing, let holder = IdeaExecutor.freshClaimHolder(idea, now: now) else { return nil }
        return finishingRefusal(holder)
    }

    /// `idealever.alertText` interpolates this sentence verbatim — the rule first, then the way out.
    private static func finishingRefusal(_ holder: String) -> String {
        assert(holder.notEmpty, "a refusal always names its holder — `machineLabel` slices it")
        let who = IdeaExecutor.isMine(holder) ? thisMachineLabel : machineLabel(holder)
        return "\(who) is still finishing this idea's current step — resume it once that step ends."
    }

    /// The live-claim refusal — a running idea belongs to the machine whose turn it is.
    private static func heldTurnRefusal(_ holder: String) -> String {
        "\(machineLabel(holder)) holds this idea's current turn — pause it there, or wait for the turn to finish."
    }

    // TODO: the machine name roster (UX spec §12 rule 4) makes this say `mbp-1` instead.
    /// The holder's spelling on the wire's every surface — ideas.js's `holderLabel()` is the JS twin of this function.
    private static func machineLabel(_ id: String) -> String {
        assert(id.notEmpty)
        return "\(machineLabelPrefix)\(id.prefix(machineLabelIdLength))"
    }

    /// Internal, not private: the sanity suite pins the moves without manufacturing a `Request`.
    static func illegalMove(on idea: Idea, to state: IdeaState) -> String? {
        if idea.state == .blocked { return "This idea needs a decision — answer first." }
        return leverRefusal(on: idea, to: state)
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
        shelf(ideas, .paused, by: \.createdAt)
    }

    /// The finished shelf, newest-finished first. Internal, not private: the executor's sanity suite pins its order.
    func doneIdeas(_ ideas: [IdeaInfo]) -> [IdeaInfo] {
        shelf(ideas, .done, by: doneKey)
    }

    fileprivate func blockedIdeas(_ ideas: [IdeaInfo]) -> [IdeaInfo] {
        shelf(ideas, .blocked, by: queueKey)
    }

    /// One shelf: a single state, newest by its key first, id breaking ties.
    private func shelf(_ ideas: [IdeaInfo], _ state: IdeaState, by key: (IdeaInfo) -> Int64) -> [IdeaInfo] {
        ideas.filter { $0.state == state }
            .sorted { (key($0), $0.id) > (key($1), $1.id) }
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

    /// Fileprivate, not private: the sanity suite builds its wire fixtures THROUGH this mapper, so a fixture can never restate the wire's rules.
    fileprivate func info(
        file: String, idea: Idea, wfNames: [String: String], at instancePath: String,
        now: Double = Date().timeIntervalSinceReferenceDate
    ) -> IdeaInfo {
        assert(idea.state == .done || idea.doneAt == nil, "done_at rides only on a done idea — the wire promises it")
        assert(idea.ownerIsLegal, "Idea.ownerIsLegal is false — the wire promises a legal owner shape")
        return IdeaInfo(id: String(file.dropLast(".\(json)".count)), text: idea.text,
                 workflowId: idea.workflowId, workflowName: wfNames[idea.workflowId],
                 createdAt: idea.createdAt.refToUnixMs, instanceId: instancePath,
                 state: idea.state, lastExecutedAt: idea.lastExecutedAt.map { $0.refToUnixMs },
                 doneAt: idea.doneAt.map { $0.refToUnixMs },
                 steps: idea.miniSubtasks.count,
                 miniSubtasks: idea.miniSubtasks.isEmpty ? nil : idea.miniSubtasks,
                 claimedBy: idea.claimedBy,
                 // The ONE clock that decides whether a NAMED holder is still on the idea: 16 h, owned by IdeaExecutor, whatever the state —
                 // a running turn, or a park whose step a machine is still finishing. Born here, on the wire, so a browser never guesses
                 // staleness from its own clock (two machines may disagree).
                 live: IdeaExecutor.freshClaimHolder(idea, now: now) != nil)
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
    case .running, .paused, .done, .blocked: return false
    }
}

private func isShareInstance(_ instancePath: String) -> Bool {
    FilePath(instancePath) == Paths.globalShareRoot
}

private func feedbackRefusal(_ idea: Idea) -> String? {
    guard idea.state == .blocked, let last = idea.miniSubtasks.last,
          last.result == .blocked, last.feedback == nil else {
        return "This idea is not waiting on a decision — it is \(idea.state.rawValue)."
    }
    return nil
}

private func answer(_ idea: inout Idea, with feedback: String) {
    assert(!feedback.isEmpty && !idea.miniSubtasks.isEmpty, "answer needs a non-blank text and a last step to write it on")
    assert(idea.state == .blocked && idea.miniSubtasks.last?.result == .blocked && idea.miniSubtasks.last?.feedback == nil,
           "answer writes only an unanswered .blocked last step on a .blocked idea")
    idea.miniSubtasks.indices.last.map { idea.miniSubtasks[$0].feedback = feedback }
    idea.state = .idle
    idea.doneAt = nil
    idea.claimedBy = nil
    assert(idea.blockedInvariantHolds, "answering must leave no unanswered .blocked step")
}

private func leverRefusal(on idea: Idea, to state: IdeaState) -> String? {
    switch state {
    case .idle: return idleRefusal(on: idea)
    case .paused: return pausedRefusal(on: idea)
    case .running, .done, .blocked:
        return "`\(state.rawValue)` is written by the executor alone — no lever sets it."
    }
}

private func idleRefusal(on idea: Idea) -> String? {
    idea.state == .running
        ? "This idea is running — resuming it would drop a live turn; wait for the turn to finish." : nil
}

private func pausedRefusal(on idea: Idea) -> String? {
    idea.state == .done
        ? "This idea is done — resume it to bring it back into the rotation; pausing a finished idea means nothing." : nil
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
        /// The machine holding the current turn (`MachineIdentity.id`); nil = nobody — `running` names one always, `paused` names one only while
        /// that machine is still finishing its step, `idle`/`done`/`blocked` never (`Idea.ownerIsLegal`).
        var claimedBy: String? = nil
        /// True while a NAMED holder's claim is younger than the executor's 16 h window, whatever the state — a stale seat or a dead machine's
        /// leftover marker reads false, so the page never paints a lock or a "finishing" that no longer exists. False on every unowned idea.
        var live: Bool = false

        /// The wire's twin of `Idea.carriesOwner` — never `isMine(nil)`, which reads true.
        var carriesOwner: Bool { claimedBy != nil }

        var holdsStep: Bool {
            if let owner = claimedBy { assert(owner.notEmpty, "claimedBy must be nil, never empty") }
            return state.holdsStep(hasOwner: carriesOwner)
        }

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
        var blocked: [IdeaInfo]
        var running: [IdeaInfo]
        /// THIS machine's own seat (kept beside `running` until the frontend migrates to the rail).
        var current: IdeaInfo?
        var machine: MachineIdentity
        var enginePaused: Bool
        var projectPauses: [String: Bool]

        enum CodingKeys: String, CodingKey {
            case ideas, paused, done, blocked, current, running, machine
            case enginePaused = "engine_paused"
            case projectPauses = "project_pauses"
        }
    }

    struct FeedbackRequest: Content, Sendable {
        var feedback: String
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
/// One hour past the executor's 16 h stale clock — the age at which a holder refuses nothing. Internal: both ideas suites read it.
let staleClaimSecs: Double = 17 * 3600
private let staleClaimMs: Int64 = Int64(staleClaimSecs * 1000)
private let fixedSanityNowRefDate: Double = 700_000_000
private let finishingProjectPath = "/p-fin"
private let runningProjectPath = "/p-run"
private let firstFreeProjectPath = "/p-q1"
private let secondFreeProjectPath = "/p-q2"
private let freeProjectPath = "/p-q"
private let foreignMachineA = "other-a"
private let foreignMachineB = "other-b"
private let oldestQueuedCreatedMs: Int64 = 100
private let secondQueuedCreatedMs: Int64 = 200
private let thirdQueuedCreatedMs: Int64 = 300
private let fourthQueuedCreatedMs: Int64 = 400
private let newerFreeQueuedCreatedMs: Int64 = 500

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
        try await isolatedSanityCheckTheLeverWritesTheOwner(dir: dir)
        // C56 (repeat no-op lever → bytes + mtime) retired into swift test — Tests/sharedTests/IdeaLeverNoOpTests.swift
        isolatedSanityCheckAResumeDuringTheFinishingStepIsRefused(h)
        isolatedSanityCheckAPauseOnAnotherMachinesLiveIdeaIsStillRefused(h)
        isolatedSanityCheckBlockedFeedback()
        assert(0.0.refToUnixMs == unixMsAtReferenceDate, "reference-date → unix ms conversion")
        print("OK. ISOLATED_RUN_IDEAS (api) completed.")
    }
}

private func isolatedSanityCheckBlockedFeedback() {
    var blocked = blockedFeedbackFixture()
    assertBlockedAcceptsAndLeverRefuses(blocked)
    answer(&blocked, with: "blue")
    assertBlockedAnswer(blocked)
    assertBlockedShelfOrder()
    print("OK. ISOLATED_RUN_IDEAS (api) blocked: feedback refusal/answer + lever refusal + blocked shelf order.")
}

private func blockedFeedbackFixture() -> Idea {
    Idea(text: "t", workflowId: "w", createdAt: 1, state: .blocked, lastExecutedAt: 2,
         miniSubtasks: [MiniSubtask(id: "s1", task: "pick", result: .blocked, output: "which one?")])
}

private func assertBlockedAcceptsAndLeverRefuses(_ blocked: Idea) {
    assert(feedbackRefusal(blocked) == nil, "a fresh blocked idea accepts feedback")
    assert(IdeaHandler.illegalMove(on: blocked, to: .paused) != nil && IdeaHandler.illegalMove(on: blocked, to: .idle) != nil,
           "the lever refuses a blocked idea — answer first")
    assert(feedbackRefusal(Idea(text: "t", workflowId: "w", createdAt: 1)) != nil,
           "a non-blocked idea refuses feedback")
}

private func assertBlockedAnswer(_ blocked: Idea) {
    assert(blocked.state == .idle && blocked.miniSubtasks.last?.feedback == "blue" && blocked.lastExecutedAt == 2 && blocked.doneAt == nil,
           "answering writes feedback, returns to idle, keeps lastExecutedAt")
    assert(feedbackRefusal(blocked) != nil, "an answered idea refuses a second feedback")
}

private func assertBlockedShelfOrder() {
    let pool = [wireInfo("b1", at: "/p", state: .blocked, last: 200), wireInfo("b2", at: "/p", state: .blocked, last: 100)]
    assert(IdeaHandler().blockedIdeas(pool).map(\.id) == ["b1", "b2"], "blocked shelf is newest-blocked first")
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
    print("OK. ISOLATED_RUN_IDEAS (api) C4: claimed_by format (rides the file; a missing, null, or empty owner is nobody; an illegal owner shape is a DEBUG assert).")
}

private func isolatedSanityCheckTheLeverWritesTheOwner(dir: String) async throws {
    let h = IdeaHandler()
    let running = FilePath(dir).appending("lever-running.\(json)")
    try await FileLoader.saveIdea(Idea(text: "t", workflowId: "w", createdAt: 1, state: .running, lastExecutedAt: 2,
                                       claimedBy: IdeaExecutor.machineId), at: running)
    var fresh = try await FileLoader.loadIdeaAtPath(running)
    try await h.applyLever(.paused, to: &fresh, at: running)
    let paused = try await FileLoader.loadIdeaAtPath(running)
    assert(paused.state == .paused && paused.claimedBy == IdeaExecutor.machineId && paused.isFinishing,
           "a pause on a running idea keeps its machine — paused + owner IS finishing — got \(String(describing: paused.claimedBy))")
    try await h.applyLever(.paused, to: &fresh, at: running)
    let repeated = try await FileLoader.loadIdeaAtPath(running)
    assert(repeated.claimedBy == IdeaExecutor.machineId, "a repeat pause changes nothing — got \(String(describing: repeated.claimedBy))")
    try await h.applyLever(.idle, to: &fresh, at: running)
    let resumed = try await FileLoader.loadIdeaAtPath(running)
    assert(resumed.claimedBy == nil && resumed.state == .idle, "a resume parks the idea clean — got \(String(describing: resumed.claimedBy))")
    let parked = FilePath(dir).appending("lever-parked.\(json)")
    var unowned = Idea(text: "t", workflowId: "w", createdAt: 1)
    try await h.applyLever(.paused, to: &unowned, at: parked)
    let parkedRaw = try String(contentsOfFile: parked.string, encoding: .utf8)
    assert(!parkedRaw.contains("claimed_by"), "a parked idea writes no owner key at all — raw: \(parkedRaw)")
    print("OK. ISOLATED_RUN_IDEAS (api) C53: the lever's write (a pause keeps the machine, a repeat pause changes nothing, a resume clears it, a parked idea writes no owner key).")
}

/// The wire's three promises: busy projects sort last, `current` is THIS machine's seat, `running` carries every owner.
private func isolatedSanityCheckQueueWire(_ h: IdeaHandler) {
    let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
    let mine = wireInfo("mine", at: "/p1", state: .running, by: IdeaExecutor.machineId, last: nowMs)
    let theirs = wireInfo("theirs", at: "/p2", state: .running, by: "other-machine", last: nowMs)
    let stale = wireInfo("stale", at: "/p2", state: .running, by: "other-machine", last: nowMs - staleClaimMs)
    let blocked = wireInfo("blocked", at: "/p2", created: 100)
    let open = wireInfo("open", at: "/p3", created: 5_000)
    let finishing = wireInfo("finishing", at: "/p1", state: .paused, by: "other-machine", last: nowMs)
    let deadMarker = wireInfo("dead-marker", at: "/p1", state: .paused, by: "other-machine", last: nowMs - staleClaimMs)
    let response = h.queueResponse([mine, theirs, stale, blocked, open, finishing, deadMarker], enginePaused: false, projectPauses: [:])
    assert(response.ideas.map(\.id) == ["open", "blocked"],
           "busy projects sort last, so ideas[0] is a promise this machine keeps — got \(response.ideas.map(\.id))")
    assert(response.current?.id == "mine", "current is THIS machine's own seat, never another machine's")
    assert(response.running.map(\.id) == ["mine", "theirs", "stale"], "running carries every seat in the pool, live or stale")
    assert(response.running.first { $0.id == "stale" }?.live == false && theirs.live,
           "a stale seat rides running as NOT live — the page must not paint a lock that does not exist")
    assert(response.paused.map(\.id) == ["finishing", "dead-marker"],
           "a finishing marker rides the PAUSED lane beside parked ideas — one lane, never a fifth shelf — got \(response.paused.map(\.id))")
    assert(finishing.live && finishing.claimedBy == "other-machine" && !deadMarker.live,
           "the wire's live is a staleness verdict on the NAMED holder, whatever the state — a fresh finishing marker reads true, a dead one false")
    guard let wire = String(data: try! JSONEncoder().encode(response), encoding: .utf8) else {
        return assertionFailure("JSONEncoder output is always valid UTF-8 — a wire that cannot be read is not a wire")
    }
    assert(wire.contains("\"running\":[") && wire.contains("\"machine\":{") && wire.contains("\"claimed_by\":")
           && wire.contains("\"live\":"),
           "the wire names the running lane, this machine, every owner, and its liveness — got \(wire.prefix(240))")
    isolatedSanityCheckAProjectWithAForeignFinishingPauseSortsBehindFreeProjectsInTheQueueWireUntilItsStepEndsOrExpires(h)
    isolatedSanityCheckIllegalMoves()
}

private func isolatedSanityCheckAProjectWithAForeignFinishingPauseSortsBehindFreeProjectsInTheQueueWireUntilItsStepEndsOrExpires(
    _ h: IdeaHandler
) {
    assertForeignFinishingPushesProjectBehindFreeProjectsWhilePreservingRelativeOrder(h, now: fixedSanityNowRefDate)
    assertForeignFinishingStepEndRestoresNormalQueuePosition(h, now: fixedSanityNowRefDate)
    assertExpiredForeignFinishingRestoresNormalQueuePositionAndClearsLive(h, now: fixedSanityNowRefDate)
    print("OK. ISOLATED_RUN_IDEAS (api) C58: queue wire pushes foreign-finishing projects behind free ones and reopens cleanly on step end or expiry.")
}

private func assertForeignFinishingPushesProjectBehindFreeProjectsWhilePreservingRelativeOrder(_ h: IdeaHandler, now: Double) {
    let res = queueWire(h, foreignFinishingOrderingPool(now: now), now: now)
    assert(res.ideas.map(\.id) == ["free-old", "free-new", "busy-fin", "busy-run"],
           "free projects sort ahead of finishing- and running-locked projects in relative order — got \(res.ideas.map(\.id))")
    assert(res.paused.map(\.id) == ["finishing"] && res.paused.first?.live == true,
           "finishing idea stays in paused with live=true")
    assert(res.running.map(\.id) == ["running"] && res.current == nil,
           "finishing idea never enters running or current")
}

private func foreignFinishingOrderingPool(now: Double) -> [IdeaHandler.IdeaInfo] {
    let nowMs = now.refToUnixMs
    return [wireInfo("finishing", at: finishingProjectPath, state: .paused, by: foreignMachineA, last: nowMs, now: now),
            wireInfo("busy-fin", at: finishingProjectPath, created: oldestQueuedCreatedMs, now: now),
            wireInfo("running", at: runningProjectPath, state: .running, by: foreignMachineB, last: nowMs, now: now),
            wireInfo("busy-run", at: runningProjectPath, created: secondQueuedCreatedMs, now: now),
            wireInfo("free-old", at: firstFreeProjectPath, created: thirdQueuedCreatedMs, now: now),
            wireInfo("free-new", at: secondFreeProjectPath, created: fourthQueuedCreatedMs, now: now)]
}

private func assertForeignFinishingStepEndRestoresNormalQueuePosition(_ h: IdeaHandler, now: Double) {
    let ended = wireInfo("ended", at: finishingProjectPath, state: .paused, by: nil, last: now.refToUnixMs, now: now)
    let sib = wireInfo("busy-fin", at: finishingProjectPath, created: oldestQueuedCreatedMs, now: now)
    let free = wireInfo("free-q", at: freeProjectPath, created: newerFreeQueuedCreatedMs, now: now)
    let res = queueWire(h, [ended, sib, free], now: now)
    assert(res.ideas.map(\.id) == ["busy-fin", "free-q"], "step end clears claimed_by and restores normal queue order")
    assert(res.paused.map(\.id) == ["ended"] && res.paused.first?.live == false, "ended pause stays parked with live=false")
}

private func assertExpiredForeignFinishingRestoresNormalQueuePositionAndClearsLive(_ h: IdeaHandler, now: Double) {
    let expired = wireInfo("expired", at: finishingProjectPath, state: .paused, by: foreignMachineA, last: (now - staleClaimSecs).refToUnixMs, now: now)
    let sib = wireInfo("busy-fin", at: finishingProjectPath, created: oldestQueuedCreatedMs, now: now)
    let free = wireInfo("free-q", at: freeProjectPath, created: newerFreeQueuedCreatedMs, now: now)
    let res = queueWire(h, [expired, sib, free], now: now)
    assert(res.ideas.map(\.id) == ["busy-fin", "free-q"], "expired foreign finishing reopens normal queue order")
    assert(res.paused.map(\.id) == ["expired"] && res.paused.first?.live == false, "expired foreign finishing paints live=false in paused")
}

private func queueWire(_ h: IdeaHandler, _ all: [IdeaHandler.IdeaInfo], now: Double) -> IdeaHandler.IdeaQueueResponse {
    h.queueResponse(all, enginePaused: false, projectPauses: [:], now: now)
}

/// A foreign claim of a given age — the seat behind the elsewhere lane's two states.
private func foreignClaim(ageSecs: Double) -> Idea {
    Idea(text: "t", workflowId: "w", createdAt: 1, state: .running,
         lastExecutedAt: Date().timeIntervalSinceReferenceDate - ageSecs, claimedBy: "other-machine")
}

private func finishingClaim(ageSecs: Double, by machine: String) -> Idea {
    Idea(text: "t", workflowId: "w", createdAt: 1, state: .paused,
         lastExecutedAt: Date().timeIntervalSinceReferenceDate - ageSecs, claimedBy: machine)
}

private func isolatedSanityCheckAResumeDuringTheFinishingStepIsRefused(_ h: IdeaHandler) {
    let refusal = h.refusedMove(finishingClaim(ageSecs: 0, by: "other-machine"), to: .idle)
    assert(refusal == "machine · othe is still finishing this idea's current step — resume it once that step ends.",
           "the 409 names the machine and the step — got \(String(describing: refusal))")
    let mine = finishingClaim(ageSecs: 0, by: IdeaExecutor.machineId)
    assert(h.refusedMove(mine, to: .idle)?.hasPrefix("this machine is still finishing") == true,
           "THIS machine's own finishing idea refuses a resume too — the next tick elsewhere would claim a step still running")
    assert(h.refusedMove(mine, to: .paused) == nil, "a repeat pause of one's own park changes nothing — legal")
    let stale = finishingClaim(ageSecs: staleClaimSecs, by: "other-machine")
    assert(h.refusedMove(stale, to: .idle) == nil && h.refusedMove(stale, to: .paused) == nil,
           "a 17 h-old marker is a dead machine's footprint — neither lever is refused on it")
    let parked = Idea(text: "t", workflowId: "w", createdAt: 1, state: .paused, lastExecutedAt: 2)
    assert(h.refusedMove(parked, to: .idle) == nil, "a parked idea with no owner resumes cleanly")
    print("OK. ISOLATED_RUN_IDEAS (api) C50: a resume during the finishing step is refused (a fresh marker, any holder; a cleared or 17 h-old one resumes).")
}

private func isolatedSanityCheckAPauseOnAnotherMachinesLiveIdeaIsStillRefused(_ h: IdeaHandler) {
    let liveRefusal = h.refusedMove(foreignClaim(ageSecs: 0), to: .paused)
    assert(liveRefusal?.hasPrefix("machine · othe") == true && liveRefusal?.contains("pause it there") == true,
           "a live foreign claim refuses the lever, naming its holder — got \(String(describing: liveRefusal))")
    assert(h.refusedMove(foreignClaim(ageSecs: staleClaimSecs), to: .paused) == nil,
           "a 17 h-old claim no longer holds the turn — the stale clock already released it")
    let finishingPause = h.refusedMove(finishingClaim(ageSecs: 0, by: "other-machine"), to: .paused)
    assert(finishingPause?.hasPrefix("machine · othe is still finishing") == true,
           "a pause on another machine's finishing idea is refused too — got \(String(describing: finishingPause))")
    print("OK. ISOLATED_RUN_IDEAS (api) C51: a pause on another machine's live idea is still refused (running and finishing alike; a stale holder refuses nothing).")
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

/// A wire fixture built THROUGH the production mapper (`info()`), so the suite can never restate the wire's own rules — `live` included.
private func wireInfo(
    _ id: String, at instance: String, state: IdeaState = .idle,
    by claimedBy: String? = nil, last: Int64? = nil, created: Int64 = 1,
    now: Double = Date().timeIntervalSinceReferenceDate
) -> IdeaHandler.IdeaInfo {
    let idea = Idea(text: "t", workflowId: "wf", createdAt: created.unixMsToRefDate, state: state,
                    lastExecutedAt: last.map { $0.unixMsToRefDate }, claimedBy: claimedBy)
    return IdeaHandler().info(file: "\(id).\(json)", idea: idea, wfNames: [:], at: instance, now: now)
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
