import Vapor
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import shared

let ideasStateFileName = "state-ideas.\(json)"

/// The machine flag's seat. A `var`, and internal, for one reason: the sanity suite points it at a throwaway folder (C11) and puts it back.
var engineStateFile = Paths.machineStateRoot
    .appending(ideasStateFileName)

/// What is peeled off BOTH ends of a reply before the lookup: whitespace, quotes, backticks, dots, markdown `*`/`_`.
/// `~` and `!` stay out — strikethrough or a leading `!` can negate the letter they wrap.
private let doneWrapper = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\"'`.*_"))

private let replyPeekCap = 80

/// The env the agent wrappers mount read-only at `/context` — every staged file reaches the agent through this one name.
private let stagedDirEnv = "GRAPH_RUN_DIR"

private let cachedIdentity = FileLoader.loadMachineIdentity()

// MARK: - The executor (v2: the idea file is the seat — no RAM state, claims travel with the files)

typealias IdeaInfo = IdeaHandler.IdeaInfo

enum IdeaExecutor {

    private static let tickSecs = 60.0
    // The two deadlines are vars only for the sanity suite, which shrinks them to win a race.
    static var askDeadlineSecs = 60.0 * 60
    private static let runDeadlineSecs = 60.0 * 60 * 12
    private static let minimizeDeadlineSecs = 60.0 * 15
    static var doneDeadlineSecs = 60.0 * 10
    static let claimValiditySecs = 60.0 * 60 * 16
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
        await FileLoader.loadIdeaEngineStateWithRetry(engineStateFile).effective.paused
    }

    static func setEnginePaused(_ paused: Bool) async throws {
        try await applyState(paused: paused, at: engineStateFile, seat: .machine)
    }

    // MARK: - Project pause (gate 2 — one file per project; travels with the project, unlike the machine flag)

    /// Fails OPEN exactly like the machine flag: an unreadable project flag holds nothing back (C12).
    static func projectIdeasPaused(at instancePath: String) async -> Bool {
        await FileLoader.loadIdeaEngineStateWithRetry(projectIdeasFlagFile(instancePath)).effective.paused
    }

    static func setProjectIdeasPaused(_ paused: Bool, at instancePath: String) async throws {
        try await applyState(paused: paused, at: projectIdeasFlagFile(instancePath), seat: .project)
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
        assert(now.isFinite, "now must be a finite reference-date timestamp")
        if all.contains(where: { isMyLiveClaim($0, now: now) }) { return nil }
        let closed = foreignClaimedProjects(all, now: now)
        let open = IdeaHandler().rotationIdeas(all).filter { !closed.contains($0.instanceId) }
        guard let head = IdeaHandler().queueOrder(claimables(open, now: now)).first else { return nil }
        assert(claimable(head, now: now) && !closed.contains(head.instanceId),
               "queue head must be claimable and outside foreign-claimed projects")
        return head
    }

    /// A stale claim is reclaimed (painted idle for the order); everything unclaimable is dropped here, once.
    private static func claimables(_ ideas: [IdeaInfo], now: Double) -> [IdeaInfo] {
        ideas.filter { claimable($0, now: now) }.map { $0.state == .running ? asIdle($0) : $0 }
    }

    private static func claimable(_ idea: IdeaInfo, now: Double) -> Bool {
        claimable(idea.state, stamp: idea.lastExecutedAt.map { $0.unixMsToRefDate }, now: now)
    }

    private static func claimable(_ state: IdeaState, stamp: Double?, now: Double) -> Bool {
        assert(claimValidityHolds(),
               "claimValiditySecs must outlive settle + ask + run + minimize + the done check — a live turn must never look stale")
        switch state {
        case .idle: return true
        case .running: return !isFresh(stamp, now: now)
        case .paused, .done, .blocked: return false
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

    // MARK: - Ownership (the claim is a fact about the file AND its owner — every gate and writer asks these, nobody inlines the comparison)

    static let machineId = cachedIdentity.id

    static let machineIdentity = cachedIdentity

    /// A nil owner is no owner — an unclaimed idea reads as this machine's, exactly as before the field existed.
    static func isMine(_ claimedBy: String?) -> Bool {
        claimedBy == nil || claimedBy == machineId
    }

    /// The holder when the claim is NOT this machine's — nil for mine or unclaimed, so a refusal never names a missing owner.
    static func foreignHolder(_ claimedBy: String?) -> String? {
        isMine(claimedBy) ? nil : claimedBy
    }

    static func isLive(_ idea: IdeaInfo, now: Double) -> Bool {
        liveClaim(of: idea, now: now).isActive
    }

    static func isLive(_ idea: Idea, now: Double) -> Bool {
        assert(now.isFinite, "now must be a finite reference-date timestamp")
        return idea.holdsStep && isFresh(idea.lastExecutedAt, now: now)
    }

    /// THIS machine's live claim — the seat that holds the whole tick.
    static func isMyLiveClaim(_ idea: IdeaInfo, now: Double) -> Bool {
        switch liveClaim(of: idea, now: now) {
        case .mine: return true
        case .none, .foreign: return false
        }
    }

    /// Another machine's live claim — the ONLY thing that closes an idea (and its whole project) to this machine.
    static func isForeignLiveClaim(_ idea: IdeaInfo, now: Double) -> Bool {
        switch liveClaim(of: idea, now: now) {
        case .foreign(let owner):
            assert(owner.notEmpty, "a foreign live claim must name a non-empty owner")
            return true
        case .none, .mine:
            return false
        }
    }

    /// The holder behind a claim younger than the stale clock, whatever the state — nil when unclaimed or stale, so neither the wire's `live` nor a refusal ever names a dead machine.
    static func freshClaimHolder(_ idea: Idea, now: Double) -> String? {
        assert(claimValidityHolds(), "a fresh holder is judged by the same clock that keeps a live turn unclaimed — the budget must hold")
        guard isFresh(idea.lastExecutedAt, now: now) else { return nil }
        return idea.claimedBy
    }

    /// Strict project exclusivity: while ANY machine holds a live claim on ANY of its ideas, the project is closed.
    static func foreignClaimedProjects(_ all: [IdeaInfo], now: Double) -> Set<String> {
        assert(now.isFinite, "now must be a finite reference-date timestamp")
        let closed = Set(all.filter { isForeignLiveClaim($0, now: now) }.map(\.instanceId))
        assert(closed.allSatisfy(\.notEmpty), "every foreign-claimed project must carry a non-empty instance id")
        return closed
    }

    static func processOne(
        _ idea: IdeaInfo, logger: Logger,
        ask: @escaping Ask = { i, w in try await askAgentForSubtask(i, w) },
        run: @escaping Run = { i, s in try await runWorkflow(i, s) },
        minimize: @escaping Minimize = { i, t, o in try await minimizeOutput(i, t, o) },
        doneCheck: @escaping DoneCheck = { i, s in try await askAgentIfDone(i, s) }
    ) async {
        do {
            try await claim(idea, logger: logger)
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
            let landed = try await appendAndSave(current, entry: entry, logger: logger)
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
            logger.warning("ideas: the done check gave no usable Y/N/B for `\(idea.id)` — the idea stays in the rotation (\(replyPeek(raw)))")
            return
        }
        switch done {
        case .keepGoing:
            logger.info("ideas: `\(idea.id)` is not finished yet — the done check said N")
            return
        case .done:
            do {
                let retired = try await markDone(idea, logger: logger)
                if retired {
                    logger.info("ideas: `\(idea.id)` is DONE — the done check says the idea is implemented end-to-end")
                }
            } catch {
                logger.warning("ideas: the done check said Y for `\(idea.id)` but the retirement could not be saved — the queue re-asks after the next micro-task: \(error)")
            }
        case .blocked:
            do {
                let blocked = try await markBlocked(idea, logger: logger)
                if blocked {
                    logger.info("ideas: `\(idea.id)` is BLOCKED — the done check needs a user decision")
                }
            } catch {
                logger.warning("ideas: the done check said B for `\(idea.id)` but blocking could not be saved — the queue re-asks after the next micro-task: \(error)")
            }
        }
    }

    private static func markBlocked(_ idea: IdeaInfo, logger: Logger) async throws -> Bool {
        guard var fresh = await ownedIdea(idea, what: "block", logger: logger) else { return false }
        guard fresh.state == .running else {
            logger.warning("ideas: `\(idea.id)` left the running state before the B verdict landed — blocked is not written over a \(fresh.state.rawValue) idea")
            return false
        }
        guard hasLandedNote(of: fresh) else {
            logger.info("ideas: `\(idea.id)` got B with no landed note on its last step — falling back to N so settlePending retries the minimize")
            return false
        }
        writeBlocked(&fresh)
        try await FileLoader.saveIdea(fresh, at: ideaFile(idea))
        return true
    }

    /// The one writer of `done`: a pause written mid-turn wins, exactly as `release` keeps it.
    private static func markDone(_ idea: IdeaInfo, logger: Logger) async throws -> Bool {
        guard var fresh = await ownedIdea(idea, what: "retire", logger: logger) else { return false }
        guard fresh.state == .running else {
            logger.warning("ideas: `\(idea.id)` left the running state before the verdict landed — done is not written over a \(fresh.state.rawValue) idea")
            return false
        }
        fresh.state = .done
        fresh.doneAt = Date().timeIntervalSinceReferenceDate
        fresh.claimedBy = nil
        try await FileLoader.saveIdea(fresh, at: ideaFile(idea))
        return true
    }

    /// Every load-modify-save writer's entry ticket: the idea AS IT STANDS and still OURS. Nil (with a log line naming
    /// the reason) when the file is unreadable or the turn lost its seat mid-flight — such a turn writes nothing, ever.
    /// The state is deliberately not asked: a mid-step pause keeps it, and only `done` refuses a non-running idea.
    private static func ownedIdea(_ idea: IdeaInfo, what: String, logger: Logger) async -> Idea? {
        guard let fresh = await loadIdeaWithRetry(ideaFile(idea)) else {
            logger.warning("ideas: could not \(what) `\(idea.id)` — file unreadable")
            return nil
        }
        guard let holder = foreignHolder(fresh.claimedBy) else { return fresh }
        logger.warning("ideas: could not \(what) `\(idea.id)` — machine `\(holder)` holds this turn")
        return nil
    }

    private static func stampSeat(
        _ idea: IdeaInfo, seat: SubtaskSeat?, _ result: MiniSubtaskResult, logger: Logger
    ) async {
        await stampOnSeat(idea, seat: seat, what: "record the `\(result.rawValue)` verdict on", logger: logger) {
            $0.result = result
        }
    }

    private static func stampOnSeat(
        _ idea: IdeaInfo, seat: SubtaskSeat?, what: String, logger: Logger,
        _ write: (inout MiniSubtask) -> Void
    ) async {
        guard let seat, var fresh = await ownedIdea(idea, what: what, logger: logger) else { return }
        guard seatMatches(fresh, seat) else {
            return logger.warning("ideas: subtask seat moved under `\(idea.id)` — the verdict is dropped, not guessed")
        }
        let before = fresh.miniSubtasks[seat.index]
        write(&fresh.miniSubtasks[seat.index])
        if fresh.miniSubtasks[seat.index] == before { return }
        do { try await FileLoader.saveIdea(fresh, at: ideaFile(idea)) }
        catch { logger.warning("ideas: could not \(what) `\(idea.id)`: \(error)") }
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
                // No row in logs.db = the turn died before it recorded anything (killed container, lost
                // tmpfs, hard reboot). Close the verdict-less step as failed — an open verdict keeps the
                // ask blind ("NO RECORDED OUTCOME") forever and is never retried. A known `.ok` keeps its
                // verdict: it is only waiting for a note.
                if entry.result == nil {
                    await stampSeat(idea, seat: seat, .failed, logger: logger)
                }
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
            case .blocked?:
                assertionFailure(".blocked never enters `pending` — the filter above excludes it (result non-nil, not ok)")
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
        await stampOnSeat(idea, seat: seat, what: "record the minimized note on", logger: logger) {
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

    /// The seat is taken in ONE write: state, stamp and owner together, so a takeover leaves no half-claimed file.
    private static func claim(_ idea: IdeaInfo, logger: Logger) async throws {
        try throwIfShareIdea(idea)
        let fp = ideaFile(idea)
        let now = Date().timeIntervalSinceReferenceDate
        var fresh = try await claimableFreshIdea(idea, at: fp, now: now)
        logTakeoverIfForeign(fresh, idea: idea, now: now, logger: logger)
        fresh.state = .running
        fresh.lastExecutedAt = now
        fresh.claimedBy = machineId
        try await FileLoader.saveIdea(fresh, at: fp)
    }

    /// The file as it stands NOW, never the scan-time copy: unreadable or unclaimable throws, so a turn that lost its
    /// seat between the scan and the claim writes nothing at all.
    private static func claimableFreshIdea(_ idea: IdeaInfo, at fp: FilePath, now: Double) async throws -> Idea {
        guard let fresh = await loadIdeaWithRetry(fp) else {
            throw IdeaRotateError("idea file unreadable: \(fp.string)")
        }
        guard claimable(fresh.state, stamp: fresh.lastExecutedAt, now: now) else {
            throw IdeaRotateError("idea is `\(fresh.state.rawValue)`, not claimable")
        }
        return fresh
    }

    /// The stale clock is the ONLY takeover mechanism — this one line is the entire takeover history.
    private static func logTakeoverIfForeign(_ fresh: Idea, idea: IdeaInfo, now: Double, logger: Logger) {
        guard let holder = foreignHolder(fresh.claimedBy) else { return }
        assert(!isLive(fresh, now: now), "a takeover is logged only for a claim the stale clock has already released")
        logger.warning("ideas: took over `\(idea.id)` at \(idea.instanceId) from machine `\(holder)` — its \(Int(claimValiditySecs / 3600)) h claim expired")
    }

    /// `carriesOwner` is asked first on purpose: `isMine(nil)` reads true, and an unowned idea must never be re-saved by the boot sweep.
    private static func stateAfterRelease(_ idea: Idea) -> IdeaState? {
        guard idea.carriesOwner, isMine(idea.claimedBy) else { return nil }
        switch idea.state {
        case .running: return .idle
        case .paused: return .paused
        case .idle, .done, .blocked: return nil
        }
    }

    /// Only the holder releases, and only a claim that still stands — a takeover elsewhere leaves the file exactly as its last writer meant it.
    /// Quiet on purpose: an ended turn is the normal case.
    @discardableResult
    private static func release(_ idea: IdeaInfo, logger: Logger) async -> Bool {
        guard var fresh = await loadIdeaWithRetry(ideaFile(idea)),
              let state = stateAfterRelease(fresh) else { return false }
        fresh.state = state
        fresh.claimedBy = nil
        return await saveReleased(fresh, of: idea, logger: logger)
    }

    private static func saveReleased(_ fresh: Idea, of idea: IdeaInfo, logger: Logger) async -> Bool {
        do {
            try await FileLoader.saveIdea(fresh, at: ideaFile(idea))
            return true
        } catch {
            logger.warning("ideas: release save failed for `\(idea.id)` at \(idea.instanceId): \(error)")
            return false
        }
    }

    // MARK: - Boot reconciliation (a claim cannot outlive the process that made it)

    /// Only THIS machine's dead turns are released — a foreign claim is a live process on another computer and must survive the reboot.
    static func sweepStaleClaimsAtBoot(
        logger: Logger,
        paths: @escaping @Sendable () async throws -> [String] = { try await machineInstancePaths() }
    ) async {
        let known: [String]
        do { known = try await paths() } catch {
            logger.error("ideas: boot sweep cannot enumerate instances: \(error)")
            return
        }
        var released = 0
        for path in known {
            released += await releaseOwnedClaims(at: path, logger: logger)
        }
        if released > 0 { logger.info("ideas: boot sweep released \(released) stale claim(s)") }
    }

    private static func releaseOwnedClaims(at path: String, logger: Logger) async -> Int {
        let ideas: [IdeaInfo]
        do { ideas = try await IdeaHandler().collectIdeas(at: path, logger: logger) } catch { return 0 }
        var released = 0
        for idea in ideas where idea.carriesOwner && isMine(idea.claimedBy) {
            if await release(idea, logger: logger) { released += 1 }
        }
        return released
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

    private static func appendAndSave(
        _ idea: IdeaInfo, entry: MiniSubtask, logger: Logger
    ) async throws -> SubtaskSeat {
        guard var fresh = await ownedIdea(idea, what: "append a micro-task to", logger: logger) else {
            throw IdeaRotateError("the turn lost its seat on `\(idea.id)` — no micro-task is invented for another machine")
        }
        let seat = SubtaskSeat(index: fresh.miniSubtasks.count, id: entry.id, task: entry.task)
        fresh.miniSubtasks.append(entry)
        try await FileLoader.saveIdea(fresh, at: ideaFile(idea))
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
            ask: microtaskRunPrompt(text: idea.text, task: entry.task), microtaskId: entry.id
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

    /// ONE letter, `Y`, `N` or `B`: wrappers peel off both ends, prose is no answer. Asymmetric on purpose — a wrongly
    /// retired idea is lost for good, a wrongly kept one costs one micro-task.
    static func parseDone(_ raw: String?) -> DoneVerdict? {
        assert(!doneWrapper.contains("Y"), "the wrapper set must never peel the answer itself")
        guard let raw else { return nil }
        return DoneAnswer(rawValue: raw.trimmingCharacters(in: doneWrapper).uppercased())?.verdict
    }
}

private func hasLandedNote(of idea: Idea) -> Bool {
    idea.miniSubtasks.last?.note != nil
}

private func writeBlocked(_ idea: inout Idea) {
    assert(idea.state == .running && hasLandedNote(of: idea), "only a running idea with a landed note on its last step can block")
    idea.miniSubtasks.indices.last.map { idea.miniSubtasks[$0].result = .blocked }
    idea.state = .blocked
    idea.doneAt = nil
    idea.claimedBy = nil
    assert(idea.blockedInvariantHolds, "markBlocked must leave exactly one unanswered .blocked last step")
}

/// The done check's whole vocabulary — adding a word means adding a case.
private enum DoneAnswer: String {
    case y = "Y"
    case yes = "YES"
    case n = "N"
    case no = "NO"
    case b = "B"
    case blocked = "BLOCKED"

    /// Exhaustive, no `default`: a new word cannot reach the runtime until it says what it does.
    var verdict: DoneVerdict {
        switch self {
        case .y, .yes: return .done
        case .n, .no: return .keepGoing
        case .b, .blocked: return .blocked
        }
    }
}

enum DoneVerdict: Equatable {
    case done
    case keepGoing
    case blocked
}

private struct SubtaskSeat {
    let index: Int
    let id: String
    let task: String
}

private enum LiveClaim {
    case none
    case mine
    case foreign(owner: String)

    var isActive: Bool {
        switch self {
        case .none: return false
        case .mine, .foreign: return true
        }
    }
}

private func liveClaim(of idea: IdeaInfo, now: Double) -> LiveClaim {
    assert(now.isFinite, "now must be a finite reference-date timestamp")
    guard idea.holdsStep, isFresh(idea.lastExecutedAt.map(\.unixMsToRefDate), now: now) else {
        return .none
    }
    if let holder = IdeaExecutor.foreignHolder(idea.claimedBy) { return .foreign(owner: holder) }
    if idea.state == .paused {
        assert(idea.carriesOwner, "an unowned paused idea must never read as this machine's live claim")
    }
    return .mine
}

// MARK: - The pause levers' helpers

private func projectIdeasFlagFile(_ instancePath: String) -> FilePath {
    Paths.objectsRoot(forInstance: instancePath).appending(ideasStateFileName)
}

private func applyState(paused: Bool, at fp: FilePath, seat: EngineFlagSeat) async throws {
    do {
        try await FileLoader.applyEngineState(IdeaEngineState(paused: paused), at: fp, seat: seat)
    } catch {
        let reason = String(describing: error)
        assert(reason.notEmpty, "the lever's alert is built from this reason — an empty one mutes the refusal")
        throw Abort(.internalServerError, reason: reason)
    }
}

/// The stale clock's one comparison — the live verdict, the fresh holder and the takeover all read it here.
private func isFresh(_ stamp: Double?, now: Double) -> Bool {
    assert(now.isFinite, "now must be a finite reference-date timestamp")
    assert(IdeaExecutor.claimValidityHolds(), "claimValiditySecs must outlive the full turn budget")
    guard let stamp else { return false }
    assert(stamp.isFinite, "claim timestamp must be finite")
    return stamp >= now - IdeaExecutor.claimValiditySecs
}

private func seatMatches(_ idea: Idea, _ seat: SubtaskSeat) -> Bool {
    idea.miniSubtasks.indices.contains(seat.index) && idea.miniSubtasks[seat.index].id == seat.id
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

private extension String {
    var unquotedOnce: String {
        count >= 2 && hasPrefix("\"") && hasSuffix("\"")
            ? String(dropFirst().dropLast()) : self
    }
}
