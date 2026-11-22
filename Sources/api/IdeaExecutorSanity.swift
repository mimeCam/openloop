import Vapor
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import shared

#if ISOLATED_RUN_IDEAS
// Isolated sanity run — enable via the ISOLATED_RUN_IDEAS + ISOLATED_RUN defines in Package.swift.
extension IdeaExecutor {

    static func runIsolatedSanity() async throws {
        print("OK. ISOLATED_RUN_IDEAS (executor) started.")
        let log = Logger(label: "sanity.ideas")
        try checkPromptBuilder()
        checkReplyHygiene()
        try await checkOutcomeHistory()
        checkMinimizedHistory()
        try await checkFailureRecorded(logger: log)
        try await checkAskFailureRecorded(logger: log)
        try await checkSeatMovedUnderRun(logger: log)
        try await checkNoResultWithoutClaim(logger: log)
        try await checkFullRotation(logger: log)
        try await checkMinimizeFailureStaysPending(logger: log)
        try await checkPendingMinimizationResumed(logger: log)
        try await checkUnstampedRunSettled(logger: log)
        try await checkFailedRunSettled(logger: log)
        try await checkRotationGates(logger: log)
        try await checkDeadline(logger: log)
        try await checkPauseMidRun(logger: log)
        checkClaimValidity()
        try await checkEnginePauseGate(logger: log)
        try await checkProjectPauseGate(logger: log)
        print("OK. ISOLATED_RUN_IDEAS (executor) completed.")
    }

    private static func checkPromptBuilder() throws {
        let p = subtaskPrompt(text: "nightly dark-mode", steps: [])
        assert(p.contains("nightly dark-mode"), "idea text rides verbatim")
        assert(p.contains("(none yet — this is the first step)"), "empty sediment renders")
        assert(p.contains("standardizing components"), "the micro-task kinds are named")
        assert(p.contains("RECENT MICRO-TASKS AND THEIR OUTCOMES") && !p.contains("ALREADY DONE"),
               "the header claims recency, never completion")
        assert(p.contains("continuing work an outcome leaves unfinished or failed is a valid next micro-task"),
               "the guidance blesses continuing unfinished work")
        checkPromptWindow()
        checkPromptOutcomeStates()
        print("OK. ISOLATED_RUN_IDEAS (executor) C4: prompt builder.")
    }

    private static func checkPromptWindow() {
        let idea = info((1...12).map { "step \($0)" })
        let p = subtaskPrompt(text: "t", steps: recentSteps(idea, read: { _ in RunOutcomes.empty }))
        assert(p.contains("\(miniSubtaskWindow). step 12") && !p.contains("step 2"),
               "only the LAST \(miniSubtaskWindow) ride, numbered by window position")
    }

    private static func checkPromptOutcomeStates() {
        let overCapWords = outcomeCapWords + 100
        let maxPromptChars = 20_000
        let long = (1...overCapWords).map { "w\($0)" }.joined(separator: " ") + " OWN TAIL"
        let p = subtaskPrompt(text: "t", steps: [
            Step(text: "did this", outcome: .done("done: wired the toggle")),
            Step(text: "did that", outcome: .unknown),
            Step(text: "boom", outcome: .failed("agent exited after 4 h, no changes written")),
            Step(text: "long one", outcome: .done(long)),
            Step(text: "mini one", outcome: .minimized("all done — the toggle is wired")),
        ])
        checkOutcomeAdjacency(p)
        checkLongOutcomeRendering(p)
        assert(p.count < maxPromptChars, "the full prompt stays small even at max-size outcomes")
    }

    private static func checkOutcomeAdjacency(_ p: String) {
        assert(p.contains("1. did this\n   OUTCOME:\n   done: wired the toggle"),
               "an outcome rides directly under its instruction")
        assert(p.contains("2. did that\n   NO RECORDED OUTCOME — this run may be incomplete."),
               "a run with no row renders as the honest unknown")
        assert(p.contains("3. boom\n   RUN FAILED:\n   agent exited after 4 h, no changes written"),
               "a failed run carries its text — the strongest continue-this clue")
        assert(p.contains("5. mini one\n   OUTCOME (minimized):\n   all done — the toggle is wired"),
               "a saved note rides the history as the minimized outcome")
    }

    private static func checkLongOutcomeRendering(_ p: String) {
        guard let range = p.range(of: "4. long one\n   OUTCOME:\n   ...")
        else { return assertionFailure("a cut outcome renders with the `...` cut marker") }
        let rendered = p[range.upperBound...].prefix { $0 != "\n" }
        let words = rendered.split(separator: " ")
        assert(words.count == outcomeCapWords && rendered.hasSuffix("OWN TAIL"),
               "a huge outcome keeps its LAST \(outcomeCapWords) words — a report's conclusion lives at the end")
    }

    private static func info(_ subtasks: [String], instance: String = "/p") -> IdeaInfo {
        IdeaInfo(id: "i", text: "t", workflowId: "wf", workflowName: nil, createdAt: 1,
                 instanceId: instance, state: .idle, lastExecutedAt: nil,
                 steps: subtasks.count,
                 miniSubtasks: subtasks.isEmpty
                     ? nil
                     : subtasks.enumerated().map { MiniSubtask(id: "s\($0.offset)", task: $0.element) })
    }

    private static func notedInfo(_ entries: [MiniSubtask], instance: String = "/p") -> IdeaInfo {
        IdeaInfo(id: "i", text: "t", workflowId: "wf", workflowName: nil, createdAt: 1,
                 instanceId: instance, state: .idle, lastExecutedAt: nil,
                 steps: entries.count, miniSubtasks: entries.isEmpty ? nil : entries)
    }

    private static func checkReplyHygiene() {
        assert(normalizeReply("  \"Standardize the button\" \n") == "Standardize the button", "trim + unwrap")
        assert(normalizeReply("   ") == nil, "empty rejected")
        assert(normalizeReply(String(repeating: "x", count: replyCap + 100))?.count == replyCap, "cap enforced")
        assert(normalizeMinimized("  \"All done\" \n") == "All done", "a note gets the same trim + unwrap")
        assert(normalizeMinimized("   ") == nil, "an empty note is no note")
        assert(normalizeMinimized(String(repeating: "x", count: minimizedCap + 100))?.count == minimizedCap,
               "a note is capped — a status line, not a second report")
        print("OK. ISOLATED_RUN_IDEAS (executor) C5: reply hygiene.")
    }

    private static func checkOutcomeHistory() async throws {
        checkOutcomePairing()
        try await checkOutcomeDbRead()
        try await checkOutcomeFailOpen()
    }

    /// The saved note IS the history; the raw run rows are only the fallback for entries without one.
    private static func checkMinimizedHistory() {
        let noted = notedInfo([
            MiniSubtask(id: "s1", task: "one", result: .ok, output: "one done"),
            MiniSubtask(id: "s2", task: "two", result: .failed),
        ])
        let failedRow = RecordedRun(taskId: "s2", input: "two", success: false, output: "boom")
        let p = subtaskPrompt(text: "t", steps: recentSteps(noted, read: { _ in RunOutcomes(byId: ["s2": failedRow], byInput: [:]) }))
        assert(p.contains("1. one\n   OUTCOME (minimized):\n   one done"),
               "a saved note replaces the raw row for that micro-task")
        assert(p.contains("2. two\n   RUN FAILED:\n   boom"),
               "an entry without a note still falls back to its recorded row — verdict from the flag, not the text")
        // A window where every entry carries a note must not touch the database at all.
        let allNoted = notedInfo([
            MiniSubtask(id: "s1", task: "one", result: .ok, output: "one done"),
            MiniSubtask(id: "s2", task: "two", result: .ok, output: "two done"),
        ])
        let counter = ReadCounter()
        _ = recentSteps(allNoted, read: { _ in counter.bump(); return RunOutcomes.empty })
        aassert(counter.count == 0, "a fully noted window never reads the raw run rows")
        print("OK. ISOLATED_RUN_IDEAS (executor) C20: minimized history (note first, row fallback, no needless db read).")
    }

    private static func checkOutcomePairing() {
        let found = RunOutcomes(
            byId: [
                "d1": RecordedRun(taskId: "d1", input: "same text", success: true, output: "first done"),
                "d2": RecordedRun(taskId: "d2", input: "same text", success: false, output: "second boom"),
            ],
            byInput: [
                "manual twin": RecordedRun(taskId: nil, input: "manual twin", success: true, output: "typed by hand"),
            ]
        )
        let dup = notedInfo([ // window-sized: every entry rides
            MiniSubtask(id: "d1", task: "same text"),
            MiniSubtask(id: "d2", task: "same text"),
            MiniSubtask(id: "d3", task: "manual twin"),
        ])
        let steps = recentSteps(dup, read: { _ in found })
        assert(steps.map(\.outcome) == [.done("first done"), .failed("second boom"), .done("typed by hand")],
               "ids pair duplicate texts apart; a manual run pairs by exact text — got \(steps.map(\.outcome))")
        let miss = notedInfo([
            MiniSubtask(id: "d4", task: "unlogged"),
            MiniSubtask(id: "d5", task: "manual twi"),
        ])
        assert(recentSteps(miss, read: { _ in found }).allSatisfy { $0.outcome == .unknown },
               "no fuzzy match: near-miss and unlogged inputs never pair")
        let windowed = recentSteps(info(["step a", "step b", "step c", "step d", "step e", "step f"]), read: { _ in found })
        assert(windowed.map(\.text) == ["step d", "step e", "step f"]
               && windowed.allSatisfy { $0.outcome == .unknown },
               "only the window rides, oldest → newest — and rows never answer an id they don't own")
        print("OK. ISOLATED_RUN_IDEAS (executor) C13: outcome pairing (id-first, text fallback, windowed, no-row = unknown).")
    }

    private static func checkOutcomeDbRead() async throws {
        let dir = try await seedExecutorFixture(ideas: ["honest"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        try LogManager.createTables(at: dir) // the fixture ships no logs.db — provisioning is the runner's job in production
        try seedOutcomeRows(dir)
        let entries = [
            MiniSubtask(id: "id-one", task: "one"),
            MiniSubtask(id: "id-two", task: "two"),
            MiniSubtask(id: "id-three", task: "three"),
            MiniSubtask(id: "id-fallback", task: "one"), // no row owns its id — the exact-text fallback must answer
        ]
        let found = outcomes(notedInfo(entries, instance: dir))
        assert(found[entries[0]]?.output == "did one v2" && found[entries[0]]?.success == true,
               "id pairing, the newest duplicate id wins — got \(String(describing: found[entries[0]]))")
        assert(found[entries[1]]?.output == "did two" && found[entries[2]]?.output == "did three",
               "each id pairs its own row")
        assert(found[entries[3]]?.output == "did one v2",
               "the text fallback pairs this workflow's newest top-level row — never the persona row, never another workflow's")
        print("OK. ISOLATED_RUN_IDEAS (executor) C14: db outcome read (join, filters, id-first, newest-wins).")
    }

    private static func seedOutcomeRows(_ dir: String) throws {
        try seedRunLog(dir, taskId: "id-one", input: "one", output: "did one v1", success: true, personaId: nil, workflowId: "wf", at: 100)
        try seedRunLog(dir, taskId: "id-one", input: "one", output: "did one v2", success: true, personaId: nil, workflowId: "wf", at: 200)
        try seedRunLog(dir, taskId: nil, input: "one", output: "PERSONA LEAK", success: true, personaId: "p", workflowId: "wf", at: 300)
        try seedRunLog(dir, taskId: "id-two", input: "two", output: "did two", success: true, personaId: nil, workflowId: "wf", at: 400)
        try seedRunLog(dir, taskId: "id-three", input: "three", output: "did three", success: true, personaId: nil, workflowId: "wf", at: 500)
        try seedRunLog(dir, taskId: nil, input: "manual ask", output: "manual out", success: true, personaId: nil, workflowId: "wf", at: 600)
        try seedRunLog(dir, taskId: nil, input: "one", output: "OTHER WORKFLOW", success: true, personaId: nil, workflowId: "other", at: 700)
    }

    private static func checkOutcomeFailOpen() async throws {
        let dir = try await seedExecutorFixture(ideas: ["fresh"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        assert(outcomes(info(["step one"], instance: dir)) == RunOutcomes.empty, "a project that never ran has no outcomes")
        let db = FilePath(dir).appending(".openloop/data/logs.db")
        assert(!PathIO.isFileExistent(atPath: db.string), "a read must never create a db")
        try FileManager.default.createDirectory(atPath: db.removingLastComponent().string, withIntermediateDirectories: true)
        try "not a database".write(toFile: db.string, atomically: true, encoding: .utf8)
        let p = subtaskPrompt(text: "t", steps: recentSteps(info(["step one"], instance: dir), read: { outcomes($0) }))
        assert(p.contains("NO RECORDED OUTCOME — this run may be incomplete."),
               "a corrupt db renders as unknown — the queue keeps rotating")
        print("OK. ISOLATED_RUN_IDEAS (executor) C15: fail-open read (no db created, garbage tolerated).")
    }
}

private func seedExecutorFixture(ideas: [String]) async throws -> String {
    let dir = NSTemporaryDirectory() + "openloop-ideas-executor-\(UUID().uuidString)"
    let openloop = FilePath(dir).appending(".openloop")
    try FileManager.default.createDirectory(atPath: openloop.appending("workflows").string, withIntermediateDirectories: true)
    try FileManager.default.createDirectory(atPath: openloop.appending("ideas").string, withIntermediateDirectories: true)
    try "{name: \"Tend\", desc: \"d\", every_secs: 0, agent: \"a\", ask: \"\", levels: [[]]}"
        .write(toFile: openloop.appending("workflows/wf.\(json)").string, atomically: true, encoding: .utf8)
    for (i, text) in ideas.enumerated() {
        try await seedIdeaFile(Idea(text: text, workflowId: "wf", createdAt: Double(100 + i)),
                               id: "idea\(i)", at: dir)
    }
    return dir
}

/// The fixture rides `FileLoader.saveIdea` — the exact production write path, not a re-implemented encoder.
private func seedIdeaFile(_ idea: Idea, id: String, at dir: String) async throws {
    try await FileLoader.saveIdea(idea, at: FilePath(dir).appending(".openloop/ideas/\(id).\(json)"))
}

private func seedRunLog(_ dir: String, taskId: String?, input: String, output: String, success: Bool,
                        personaId: String?, workflowId: String, at: Double) throws {
    try LogManager.saveLog(
        RunLog(success: success, took: 1, startedAt: at, endedAt: at + 1,
               workflowId: workflowId, personaId: personaId, agent: "a",
               msg: RunLog.Message(input: input, output: output, parents: [], taskId: taskId)),
        at: dir)
}

/// One appended micro-task with its verdict + note landed — field asserts; the id is a runtime UUID, never fixture-predictable.
private func oneLandedStep(_ idea: Idea, task: String, result: MiniSubtaskResult, note: String?) -> Bool {
    idea.miniSubtasks.count == 1
        && idea.miniSubtasks[0].task == task
        && idea.miniSubtasks[0].result == result
        && idea.miniSubtasks[0].note == note
}

private func executorFixtureInfo(_ dir: String, logger: Logger) async throws -> [IdeaInfo] {
    try await IdeaHandler().collectIdeas(at: dir, logger: logger)
}

// assert() autoclosures cannot await — sanity checks hop through this instead.
private func aassert(_ cond: Bool, _ msg: String) {
    assert(cond, msg)
}

private extension IdeaExecutor {

    private static func checkFullRotation(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["first idea", "second idea"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let ledger = SanityLedger(reply: "  \"Wire the settings toggle to the theme store\" ")
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) })
        try await assertRotationLanded(ledger: ledger, dir: dir, headId: head.id, logger: logger)
        print("OK. ISOLATED_RUN_IDEAS (executor) C6: full rotation (claim → append → run → minimize → release).")
    }

    private static func assertRotationLanded(
        ledger: SanityLedger, dir: String, headId: String, logger: Logger
    ) async throws {
        let ran = await ledger.runLines
        aassert(ran == ["Wire the settings toggle to the theme store"], "the workflow ran the normalized subtask, got: \(ran)")
        let notes = await ledger.minimizedRaw
        aassert(notes == ["did the work"], "the run's raw output went through the minimizer, got: \(notes)")
        try await assertIdeaFile(dir: dir, id: headId, {
            $0.state == .idle && $0.lastExecutedAt != nil
                && $0.miniSubtasks.count == 1 && $0.miniSubtasks[0].id.notEmpty
                && oneLandedStep($0, task: "Wire the settings toggle to the theme store", result: .ok, note: "all done")
        }, "released idle with the claim stamp and the micro-task saved (its own id, ok verdict, minimized note)")
        let next = IdeaHandler().queueOrder(try await executorFixtureInfo(dir, logger: logger)).first?.id
        aassert(next != headId, "the claim stamp drops the idea to the back")
    }

    private static func assertIdeaFile(dir: String, id: String, _ check: (Idea) -> Bool, _ what: String) async throws {
        let idea = try await FileLoader.loadIdeaAtPath(FilePath(dir).appending(".openloop/ideas/\(id).\(json)"))
        aassert(check(idea), "\(what) — got state `\(idea.state.rawValue)`, stamp \(String(describing: idea.lastExecutedAt))")
    }

    private static func checkRotationGates(logger: Logger) async throws {
        try await assertRotatesWithoutWorking(
            IdeaInfo(id: "s", text: "share", workflowId: "wf", workflowName: nil, createdAt: 1,
                     instanceId: Paths.globalShareRoot.string, state: .idle,
                     lastExecutedAt: nil, steps: 0, miniSubtasks: nil),
            because: "share idea", logger: logger)
        let dir = try await seedExecutorFixture(ideas: ["orphan"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let wf = FilePath(dir).appending(".openloop/workflows/wf.\(json)")
        try FileManager.default.removeItem(atPath: wf.string)
        let orphan = try await headOf(dir, logger: logger)
        try await assertRotatesWithoutWorking(orphan, because: "gone workflow", logger: logger)
        try await assertIdeaFile(dir: dir, id: orphan.id,
                                 { $0.state == .idle && $0.lastExecutedAt != nil && $0.miniSubtasks.isEmpty },
                                 "an ask that never produced a micro-task still releases + rotates — with nothing to stamp")
        try "{name: \"S\", desc: \"d\", every_secs: 60, agent: \"a\", ask: \"\", levels: [[]]}"
            .write(toFile: wf.string, atomically: true, encoding: .utf8)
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
        await processOne(idea, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) })
        let asked = await ledger.askCount, ran = await ledger.runLines
        aassert(asked == 0 && ran.isEmpty, "\(reason) must rotate before any exec")
    }

    private static func checkDeadline(logger: Logger) async throws {
        let saved = askDeadlineSecs
        askDeadlineSecs = 0.2
        defer { askDeadlineSecs = saved }
        let dir = try await seedExecutorFixture(ideas: ["slow"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let ledger = SanityLedger(reply: "late", askDelaySecs: 5)
        let t0 = Date()
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) })
        try await assertDeadlineWon(ledger: ledger, t0: t0, dir: dir, headId: head.id)
        print("OK. ISOLATED_RUN_IDEAS (executor) C8: wall-clock deadline.")
    }

    private static func assertDeadlineWon(ledger: SanityLedger, t0: Date, dir: String, headId: String) async throws {
        aassert(Date().timeIntervalSince(t0) < 4, "the deadline won the race")
        let ran = await ledger.runLines
        aassert(ran.isEmpty, "a timed-out ask must never run")
        try await assertIdeaFile(dir: dir, id: headId,
                                 { $0.state == .idle && $0.lastExecutedAt != nil && $0.miniSubtasks.isEmpty },
                                 "a timed-out ask still releases + rotates — no micro-task, nothing to stamp")
    }

    private static func checkPauseMidRun(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["pausable"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in
                             var mid = try await FileLoader.loadIdeaAtPath(fp) // the user pauses mid-run
                             mid.state = .paused
                             try await FileLoader.saveIdea(mid, at: fp)
                             return "did the step"
                         },
                         minimize: { _, _, _ in "the step is done" })
        try await assertIdeaFile(dir: dir, id: head.id,
                                 { $0.state == .paused && oneLandedStep($0, task: "the step", result: .ok, note: "the step is done") },
                                 "release keeps a pause written mid-run — and the micro-task's verdict + note survive it")
        print("OK. ISOLATED_RUN_IDEAS (executor) C9: mid-run pause sticks.")
    }

    private static func checkClaimValidity() {
        let now = Date().timeIntervalSinceReferenceDate
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        func info(_ id: String, _ state: IdeaState, _ stampMs: Int64?,
                  created: Int64 = 1, instance: String = "/p") -> IdeaInfo {
            IdeaInfo(id: id, text: "t", workflowId: "wf", workflowName: nil, createdAt: created,
                     instanceId: instance, state: state, lastExecutedAt: stampMs,
                     steps: 0, miniSubtasks: nil)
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
        let dir = try await seedExecutorFixture(ideas: ["engine-pausable"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in try await setEnginePaused(true); return "did the step" }, // the user pauses the ENGINE mid-run
                         minimize: { _, _, _ in "the step is done" })
        try await assertIdeaFile(dir: dir, id: head.id,
                                 { $0.state == .idle && oneLandedStep($0, task: "the step", result: .ok, note: "the step is done") },
                                 "an engine pause mid-run lets the turn finish and release")
        aassert(await enginePaused(), "the mid-run engine pause stuck — the next tick gates")
    }

    /// The project-level pause (gate 2): a held project's ideas never join the pool while others rotate; the write provisions the folder; garbage fails open; a hold written mid-run lets the turn finish.
    private static func checkProjectPauseGate(logger: Logger) async throws {
        let dirA = try await seedExecutorFixture(ideas: ["alpha idea"])
        let dirB = try await seedExecutorFixture(ideas: ["beta idea"])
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
        aassert(held.count == 1 && held[0].instanceId == dirB,
                "a held project's ideas never join the pool — B rotates alone, got \(held.map(\.instanceId))")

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
        let dir = try await seedExecutorFixture(ideas: ["project-pausable"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in try await setProjectIdeasPaused(true, at: dir); return "did the step" }, // the user holds the PROJECT mid-run
                         minimize: { _, _, _ in "the step is done" })
        try await assertIdeaFile(dir: dir, id: head.id,
                                 { $0.state == .idle && oneLandedStep($0, task: "the step", result: .ok, note: "the step is done") },
                                 "a project pause mid-run lets the turn finish and release")
        let pool = await collectRotationPool(paths: [dir], logger: logger)
        aassert(pool.isEmpty, "after the mid-run hold the project's ideas stay out of the pool")
    }

    /// A dead run must leave its trace on the micro-task's own entry — and still release.
    private static func checkFailureRecorded(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["doomed"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in throw IdeaRotateError("runner exploded") },
                         minimize: { _, _, _ in nil })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .idle && oneLandedStep($0, task: "the step", result: .failed, note: nil)
        }, "a failed run is recorded on its micro-task and still releases")
        print("OK. ISOLATED_RUN_IDEAS (executor) C16: failed turn recorded on its micro-task.")
    }

    /// The ask phase failing leaves no trace but the warning — and never invents a micro-task.
    private static func checkAskFailureRecorded(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["blank"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let ledger = SanityLedger(reply: "   ")
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .idle && $0.miniSubtasks.isEmpty
        }, "an unusable reply invents no micro-task — there is nothing to stamp")
        let ran = await ledger.runLines
        aassert(ran.isEmpty, "an unusable reply must never run")
        print("OK. ISOLATED_RUN_IDEAS (executor) C17: ask failure leaves no invented micro-task.")
    }

    /// A subtask list rewritten mid-run must never receive a borrowed verdict — a gone seat stamps nothing.
    private static func checkSeatMovedUnderRun(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["moving"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in
                             var mid = try await FileLoader.loadIdeaAtPath(fp) // the list shifts under the run
                             mid.miniSubtasks = []
                             try await FileLoader.saveIdea(mid, at: fp)
                             return "did the step"
                         },
                         minimize: { _, _, _ in "the step is done" })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.miniSubtasks.isEmpty
        }, "a vanished seat stamps no borrowed verdict")
        print("OK. ISOLATED_RUN_IDEAS (executor) C19: moved seat stays verdict-less.")
    }

    /// A turn that never claimed must stamp nothing — a lost race/pause is not this idea's failure.
    private static func checkNoResultWithoutClaim(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["not-mine"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        var paused = try await FileLoader.loadIdeaAtPath(fp)
        paused.state = .paused // the user paused it between the scan and the claim
        try await FileLoader.saveIdea(paused, at: fp)
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, s in throw IdeaRotateError("must not run: \(s)") },
                         minimize: { _, _, _ in nil })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .paused && $0.miniSubtasks.isEmpty
        }, "an unclaimed turn records nothing and leaves the pause alone")
        print("OK. ISOLATED_RUN_IDEAS (executor) C18: no verdict without a claim.")
    }

    /// A failed minimization leaves the note pending — the idea still rotates and the next turn retries.
    private static func checkMinimizeFailureStaysPending(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["patient"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        var seeded = try await FileLoader.loadIdeaAtPath(fp)
        seeded.miniSubtasks = [MiniSubtask(id: "s0", task: "the step", result: .ok)] // a previous crash left the note unwritten
        try await FileLoader.saveIdea(seeded, at: fp)
        try LogManager.createTables(at: dir)
        try seedRunLog(dir, taskId: "s0", input: "the step", output: "RAW OUTPUT", success: true, personaId: nil, workflowId: "wf", at: 100)
        let ledger = SanityLedger(reply: "next step")
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { _, _, _ in throw IdeaRotateError("minimizer exploded") })
        let after = try await FileLoader.loadIdeaAtPath(fp)
        aassert(after.miniSubtasks.first == MiniSubtask(id: "s0", task: "the step", result: .ok),
                "a failed minimization leaves result ok + no note — the resumable state, got \(String(describing: after.miniSubtasks.first))")
        aassert(after.miniSubtasks.count == 2, "the ask still ran — a bad note never blocks the next micro-task")
        aassert(after.state == .idle, "the idea still releases")
        print("OK. ISOLATED_RUN_IDEAS (executor) C21: failed minimization stays pending and never blocks the turn.")
    }

    /// The resume-first contract: a finished-but-noteless entry is minimized BEFORE the ask, which then sees the note in its own window.
    private static func checkPendingMinimizationResumed(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["resumable"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        var seeded = try await FileLoader.loadIdeaAtPath(fp)
        seeded.miniSubtasks = [MiniSubtask(id: "s0", task: "the step", result: .ok)] // crash after the verdict, before the note
        try await FileLoader.saveIdea(seeded, at: fp)
        try LogManager.createTables(at: dir)
        try seedRunLog(dir, taskId: "s0", input: "the step", output: "RAW OUTPUT", success: true, personaId: nil, workflowId: "wf", at: 100)

        let ledger = SanityLedger(reply: "next step", note: "the step is done")
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) })
        let order = await ledger.callOrder
        aassert(Array(order.prefix(2)) == ["minimize", "ask"],
                "the pending note is minimized BEFORE the ask — got \(order)")
        let notes = await ledger.minimizedRaw
        aassert(notes.first == "RAW OUTPUT", "the minimizer read the run's recorded output, got \(notes)")
        let after = try await FileLoader.loadIdeaAtPath(fp)
        aassert(after.miniSubtasks.first == MiniSubtask(id: "s0", task: "the step", result: .ok, output: "the step is done"),
                "the pending note landed on its own entry — got \(String(describing: after.miniSubtasks.first))")
        let window = await ledger.askWindow
        aassert(window?.first?.output == "the step is done",
                "the ask's history window carried the just-written note — got \(String(describing: window))")
        print("OK. ISOLATED_RUN_IDEAS (executor) C22: pending minimization resumes before the ask.")
    }

    /// The other crash window: run finished, verdict never landed — the row is the evidence; recovery stamps the verdict AND writes the note.
    private static func checkUnstampedRunSettled(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["unstamped"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        var seeded = try await FileLoader.loadIdeaAtPath(fp)
        seeded.miniSubtasks = [MiniSubtask(id: "s0", task: "the step")] // appended + run, verdict never landed
        try await FileLoader.saveIdea(seeded, at: fp)
        try LogManager.createTables(at: dir)
        try seedRunLog(dir, taskId: "s0", input: "the step", output: "RAW OUTPUT", success: true, personaId: nil, workflowId: "wf", at: 100)
        let ledger = SanityLedger(reply: "next step", note: "the step is done")
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) })
        let after = try await FileLoader.loadIdeaAtPath(fp)
        aassert(after.miniSubtasks.first == MiniSubtask(id: "s0", task: "the step", result: .ok, output: "the step is done"),
                "the row's verdict is stamped and its note written — got \(String(describing: after.miniSubtasks.first))")
        print("OK. ISOLATED_RUN_IDEAS (executor) C23: an unstamped finished run is settled from its logs.db row.")
    }

    /// A finished-but-FAILED row settles .failed — the row's flag carries the verdict, never the output text; a failed run never minimizes.
    private static func checkFailedRunSettled(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["crashed"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        var seeded = try await FileLoader.loadIdeaAtPath(fp)
        seeded.miniSubtasks = [MiniSubtask(id: "s0", task: "the step")] // appended + run failed, verdict never landed
        try await FileLoader.saveIdea(seeded, at: fp)
        try LogManager.createTables(at: dir)
        try seedRunLog(dir, taskId: "s0", input: "the step", output: "runner exploded", success: false, personaId: nil, workflowId: "wf", at: 100)
        let ledger = SanityLedger(reply: "next step", note: "the next step is done")
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) })
        let after = try await FileLoader.loadIdeaAtPath(fp)
        aassert(after.miniSubtasks.first == MiniSubtask(id: "s0", task: "the step", result: .failed),
                "the row's failure FLAG stamps .failed — got \(String(describing: after.miniSubtasks.first))")
        aassert(after.miniSubtasks.count == 2 && after.miniSubtasks[1].result == .ok,
                "the ask still ran and its own turn landed normally")
        let order = await ledger.callOrder
        aassert(order.first == "ask", "a failed run's settle never minimizes — got \(order)")
        print("OK. ISOLATED_RUN_IDEAS (executor) C24: a failed run settles from its row's flag and never minimizes.")
    }
}

/// Read probe for the history-window check — counts raw-row reads; a class (not actor) because the read seam is synchronous.
private final class ReadCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var n = 0
    func bump() {
        lock.lock()
        n += 1
        lock.unlock()
    }
    var count: Int {
        lock.lock()
        defer { lock.unlock() }
        return n
    }
}

/// Tick-scan probe: counts scans, always answers "queue empty" — the sanity tick can never reach a real processOne.
private actor ScanCounter {
    private var n = 0
    func bumpAndEnd() -> IdeaInfo? {
        n += 1
        return nil
    }
    var count: Int { n }
}

private actor SanityLedger {
    private var asks = 0
    private var runs: [String] = []
    private var notes: [String] = []
    private var order: [String] = []
    private var window: [MiniSubtask]?
    private let reply: String
    private let askDelaySecs: Double
    private let runOutput: String
    private let note: String?

    init(reply: String, askDelaySecs: Double = 0, runOutput: String = "did the work", note: String? = "all done") {
        self.reply = reply
        self.askDelaySecs = askDelaySecs
        self.runOutput = runOutput
        self.note = note
    }

    func ask(_ idea: IdeaInfo, _ wf: Workflow) async -> String? {
        if askDelaySecs > 0 { try? await Task.sleep(for: .seconds(askDelaySecs)) }
        asks += 1
        order.append("ask")
        window = idea.miniSubtasks
        return reply
    }

    func recordRun(_ idea: IdeaInfo, _ subtask: MiniSubtask) async throws -> String {
        assert(subtask.id.notEmpty, "the run must carry the micro-task's id — it pairs the logs.db row")
        runs.append(subtask.task)
        return runOutput
    }

    func minimize(_ idea: IdeaInfo, _ task: String, _ output: String) async -> String? {
        notes.append(output)
        order.append("minimize")
        return note
    }

    var askCount: Int { asks }
    var runLines: [String] { runs }
    var minimizedRaw: [String] { notes }
    var callOrder: [String] { order }
    var askWindow: [MiniSubtask]? { window }
}
#endif
