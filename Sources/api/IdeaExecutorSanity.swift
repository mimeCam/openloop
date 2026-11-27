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
#if !DEBUG
#error("assert() compiles out under -O: this suite would print `completed` while checking nothing. Build debug (or drop the define for release).")
#endif
extension IdeaExecutor {

    // TODO: a `SanityLedger.passes(done:)` tuple would turn the 4-closure `processOne` noise into one line per check.

    static func runIsolatedSanity() async throws {
        print("OK. ISOLATED_RUN_IDEAS (executor) started.")
        let log = Logger(label: "sanity.ideas")
        try checkPromptBuilder()
        checkDonePrompt()
        checkMinimizePrompt()
        checkMinimizeHandoff()
        checkMinimizedHandoffSurvivesCap()
        checkPromptHandoffPickup()
        checkNoteRidesItsStep()
        checkStagedTrail()
        checkPromptNamesTrail()
        try await checkStagedFileLifecycle()
        checkReplyHygiene()
        checkDoneReply()
        try await checkOutcomeHistory()
        checkMinimizedHistory()
        try await checkFailureRecorded(logger: log)
        try await checkAskFailureRecorded(logger: log)
        try await checkSeatMovedUnderRun(logger: log)
        try await checkNoResultWithoutClaim(logger: log)
        try await checkFullRotation(logger: log)
        try await checkDoneCheckRetires(logger: log)
        try await checkDoneCheckSeesTrueCount(logger: log)
        try await checkDoneCheckKeeps(logger: log)
        try await checkDoneCheckProse(logger: log)
        try await checkDoneCheckFailureKeepsTheTurn(logger: log)
        try await checkDoneCheckDeadline(logger: log)
        try await checkDoneNeverClaimed(logger: log)
        try await checkPauseMidRun(logger: log)
        try await checkMinimizeFailureStaysPending(logger: log)
        try await checkPendingMinimizationResumed(logger: log)
        try await checkUnstampedRunSettled(logger: log)
        try await checkFailedRunSettled(logger: log)
        try await checkRotationGates(logger: log)
        try await checkDeadline(logger: log)
        checkClaimValidity()
        try await checkTheIdeasRotationIsMachineAwareOneTurnPerMachineAndOneProjectPerMachineSoSeveralComputersMayShareOneSyncedProjectFolderAndStillWorkInParallel(logger: log)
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
        assert(p.contains("no \"evaluate the project overall\""),
               "the ask is told to start small — never a whole-project survey")
        checkKeepMoving()
        checkPromptWindow()
        checkPromptOutcomeStates()
        print("OK. ISOLATED_RUN_IDEAS (executor) C4: prompt builder.")
    }

    private static func checkKeepMoving() {
        let young = subtaskPrompt(text: "t", steps: [], trailTotal: keepMovingAt - 1)
        assert(!young.contains("KEEP THE IDEA MOVING"),
               "a ledger under \(keepMovingAt) micro-tasks gets no nudge — the ask stays exactly as it was")
        let seasoned = subtaskPrompt(text: "t", steps: [], trailTotal: keepMovingAt)
        assert(seasoned.contains("KEEP THE IDEA MOVING — this idea already has \(keepMovingAt) micro-tasks"),
               "the nudge rides once the idea holds \(keepMovingAt) micro-tasks — pinned to the constant, never a magic number")
        print("OK. ISOLATED_RUN_IDEAS (executor) C45: the keep-it-moving nudge rides only after \(keepMovingAt) micro-tasks.")
    }

    private static func checkDonePrompt() {
        let p = donePrompt(text: "nightly dark-mode", totalSteps: 7,
                           steps: [Step(text: "did this", outcome: .minimized("done: wired the toggle"))])
        assert(p.contains("nightly dark-mode"), "done-check prompt: the idea rides verbatim")
        assert(p.contains("7 total") && p.contains("did this") && p.contains("done: wired the toggle"),
               "done-check prompt: the trail carries its notes and the true step count")
        assert(p.contains("ONE letter") && p.contains("no punctuation") && p.contains("when in doubt, N"),
               "done-check prompt: one letter, and the doubt defaults to N")
        assert(p.contains("Judge the IDEA, not the notes"), "done-check prompt: the notes are not proof")
        print("OK. ISOLATED_RUN_IDEAS (executor) C25: done-check prompt.")
    }

    // MARK: the minimize prompt — the note the NEXT micro-task reads as its only history

    private static func checkMinimizePrompt() {
        let p = minimizePrompt(task: "wire the toggle")
        assert(p.contains("wire the toggle") && p.contains("@\(GraphStore.containerCtxDir)/output.md"),
               "minimize prompt: the task rides verbatim beside the staged output path")
        assert(p.contains("plain text, no preamble, no quotes") && p.contains("at most \(minimizedCap) characters"),
               "minimize prompt: the reply contract and the cap stay pinned to the constant")
        assert(p.contains("most important things the output leaves undone or broken"),
               "minimize prompt: the what's-left rule survives the handoff addition")
        print("OK. ISOLATED_RUN_IDEAS (executor) C37: minimize prompt contract.")
    }

    private static func checkMinimizeHandoff() {
        let p = minimizePrompt(task: "t")
        assert(p.contains("## Recommendations ...") && p.contains("## Handoffs ...")
               && p.contains("TODO") && p.contains("owner-tagged item"),
               "minimize prompt: the handoff sources are named — the heading, TODOs, owner-tagged items")
        assert(p.contains("ONE handoff sentence") && p.contains("why it matters"),
               "minimize prompt: one sentence carrying the owner, the next unit and the why")
        checkHandoffOutranksDone(p)
        print("OK. ISOLATED_RUN_IDEAS (executor) C38: minimize prompt handoff rule.")
    }

    private static func checkHandoffOutranksDone(_ p: String) {
        assert(p.contains("never cancels the handoff") && p.contains("never invent"),
               "minimize prompt: done never suppresses the handoff, and nothing is ever invented")
        assert(p.contains("shorten the list, never the verdict or the handoff"),
               "minimize prompt: the cap eats the list, not the baton")
    }

    private static func checkMinimizedHandoffSurvivesCap() {
        let verdict = "Done — lang.js is typed and strict-clean."
        let handoff = "↳ For scripts/agent/_check_js.sh: add lang.js to typed= (line 21) — the next pass can regress the check without it."
        let head = verdict + "\n" + handoff
        let note = normalizeMinimized(head + "\nRemaining:\n" + String(repeating: "x", count: minimizedCap))
        assert(note?.count == minimizedCap && note?.hasPrefix(head) == true,
               "the cap keeps the head — a cut note still carries its verdict and handoff sentence")
        print("OK. ISOLATED_RUN_IDEAS (executor) C39: a capped note keeps its verdict and handoff sentence.")
    }

    private static func checkPromptHandoffPickup() {
        let p = subtaskPrompt(text: "t", steps: [])
        assert(p.contains("a recommendation an outcome hands to another scope"),
               "the ask is told a handed-off recommendation is valid next work")
        print("OK. ISOLATED_RUN_IDEAS (executor) C40: the ask picks up a handed-off recommendation.")
    }

    private static func checkNoteRidesItsStep() {
        let note = "Done — the toggle is wired.\n↳ For docs/ideas.en.md: sync the note wording — or the docs drift."
        let idea = notedInfo([MiniSubtask(id: "s1", task: "one", result: .ok, output: note)])
        let p = subtaskPrompt(text: "t", steps: recentSteps(idea, read: { _ in RunOutcomes.empty }))
        assert(p.contains("1. one\n   OUTCOME (minimized):\n   Done — the toggle is wired.\n   ↳ For docs/ideas.en.md:"),
               "every line of a multi-line note rides under its step — got \(p.prefix(200))")
        print("OK. ISOLATED_RUN_IDEAS (executor) C41: a multi-line note rides its step as one block.")
    }

    private static func checkStagedTrail() {
        let ledger = [
            MiniSubtask(id: "s1", task: "first", result: .ok, output: "Done — wired."),
            MiniSubtask(id: "s2", task: "second", result: .ok),
            MiniSubtask(id: "s3", task: "third", result: .failed),
            MiniSubtask(id: "s4", task: "fourth"),
            MiniSubtask(id: "s5", task: "fifth", result: .ok, output: "all done — the toggle is wired"),
            MiniSubtask(id: "s6", task: "sixth", result: .failed),
            MiniSubtask(id: "s7", task: "seventh", result: .ok, output: "Done.\n↳ For docs/ideas.en.md: sync — or they drift."),
        ]
        let file = trailFile(ledger)
        assert(file.hasPrefix("THE IDEA'S FULL MICRO-TASK TRAIL — 7 so far, oldest first, numbered by ledger position"),
               "the trail header counts the whole ledger and names its numbering")
        assert(file.contains("1. first\n   OUTCOME (minimized):\n   Done — wired."),
               "a noted step renders exactly as the prompt's window renders it — one code path, two artifacts")
        assert(file.contains("2. second\n   VERDICT: ok — no note saved"), "an ok step without its note says so — never a blank, never a guess")
        assert(file.contains("3. third\n   RUN FAILED — no note saved"), "a failed step keeps its verdict visible")
        assert(file.contains("4. fourth\n   NO VERDICT — this step never landed"), "a verdict-less step is named as never landed")
        assert(file.contains("7. seventh\n   OUTCOME (minimized):\n   Done.\n   ↳ For docs/ideas.en.md:"),
               "numbering runs by ledger position to the very end — the newest step is 7, never renumbered to 5")
        assert(!file.contains("8. "), "the trail holds exactly the ledger — no phantom step past its end")
        print("OK. ISOLATED_RUN_IDEAS (executor) C42: staged trail (whole ledger, absolute numbering, note or bare verdict).")
    }

    private static func checkPromptNamesTrail() {
        let steps = (1...miniSubtaskWindow).map { Step(text: "step \($0)", outcome: .minimized("done \($0)")) }
        let windowed = subtaskPrompt(text: "t", steps: steps)
        assert(!windowed.contains(stagedTrailFileName) && !windowed.contains(GraphStore.containerCtxDir),
               "no trail staged — the prompt names no file, exactly as before the trail existed")
        assert(windowed.contains("   done 5\n\nKinds of micro-task"),
               "without a trail the blank line after the window survives — the clause's nil case is a true no-op")
        let withTrail = subtaskPrompt(text: "t", steps: steps, trailTotal: 37)
        assert(withTrail.contains("THE FULL TRAIL — all 37 micro-tasks so far") && withTrail.contains("@\(GraphStore.containerCtxDir)/trail.md"),
               "a staged trail is named with its count and its container path — the literal pins the constant's value")
        assert(withTrail.contains("already done or tried") && withTrail.contains("RECENT MICRO-TASKS AND THEIR OUTCOMES"),
               "the agent is told WHEN to open the trail, and the window stays the primary history")
        assert(withTrail.contains("   done 5\nTHE FULL TRAIL — all 37 micro-tasks so far")
               && withTrail.contains("already done or tried.\n\nKinds of micro-task to consider"),
               "the trail clause sits right under the window, one blank line before the kinds")
        print("OK. ISOLATED_RUN_IDEAS (executor) C43: the prompt names the trail only when one is staged.")
    }

    private static func checkStagedFileLifecycle() async throws {
        var seen = ""
        let reply = try await withStagedFile("the whole trail", fileName: stagedTrailFileName) { dir -> String in
            seen = dir
            let file = FilePath(dir).appending(stagedTrailFileName)
            aassert(PathIO.isFileExistent(atPath: file.string), "the staged file exists while the pass runs")
            let text = try String(contentsOfFile: file.string, encoding: .utf8)
            aassert(text == "the whole trail", "the pass reads exactly what was staged")
            aassert(FilePath(dir) == GraphStore.contextRunDir(FilePath(dir).lastComponent?.string ?? ""),
                    "the dir is one graph-runs/<runId> folder — the 24 h sweep's territory, never the project")
            return "asked"
        }
        aassert(reply == "asked", "the pass's reply rides back through the stage")
        aassert(!PathIO.isDirectoryExistent(atPath: seen), "the staged dir is swept the moment the pass returns")
        var failed = ""
        do {
            _ = try await withStagedFile("x", fileName: "x.md") { dir -> String in
                failed = dir
                throw IdeaRotateError("the pass exploded")
            }
            assertionFailure("a failing pass must throw through the stage")
        } catch { }
        aassert(failed.notEmpty && !PathIO.isDirectoryExistent(atPath: failed),
                "a failing pass sweeps its dir on the way out — nothing lingers for the sweep")
        print("OK. ISOLATED_RUN_IDEAS (executor) C44: staged file lifecycle (present during the pass, swept after — success or throw).")
    }

    private static func checkDoneReply() {
        assert(parseDone("Y") == true && parseDone(" y ") == true, "a bare Y is a done answer")
        assert(parseDone("N") == false && parseDone("\nn") == false, "a bare N keeps the idea rotating")
        assert(parseDone("\"Y\"") == true && parseDone("`Y`") == true && parseDone("Y.") == true,
               "wrappers are stripped — a quoted Y is still a Y")
        assert(parseDone("**Y**") == true && parseDone("__Y__") == true && parseDone("*Y*") == true,
               "markdown emphasis is wrapper — a bold or italic Y is still a Y")
        assert(parseDone("YES") == true && parseDone("No") == false, "the spelled-out pair reads the same")
        assert(parseDone("y") == true && parseDone("n") == false && parseDone("Yes") == true && parseDone("nO") == false,
               "case never decides the answer — y/Y and n/N read the same")
        assert(parseDone("` Y `") == true && parseDone("\" Y \"") == true && parseDone("```\nY\n```") == true,
               "whitespace BETWEEN wrappers is wrapper too — a spaced or fenced Y is still the clean Y it is")
        assert(parseDone("Y N") == nil && parseDone("Y.E.S") == nil && parseDone("<Y>") == nil,
               "only the ends are peeled — the middle must still be the whole vocabulary, and it did not grow")
        assert(parseDone("Y — the tests are missing") == nil, "prose is never an answer")
        assert(parseDone("Maybe") == nil && parseDone("") == nil && parseDone(nil) == nil,
               "no answer at all on anything else")
        print("OK. ISOLATED_RUN_IDEAS (executor) C26: done-check reply hygiene (asymmetric — only a clean Y retires).")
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
                 instanceId: instance, state: .idle, lastExecutedAt: nil, doneAt: nil,
                 steps: subtasks.count,
                 miniSubtasks: subtasks.isEmpty
                     ? nil
                     : subtasks.enumerated().map { MiniSubtask(id: "s\($0.offset)", task: $0.element) })
    }

    private static func notedInfo(_ entries: [MiniSubtask], instance: String = "/p") -> IdeaInfo {
        IdeaInfo(id: "i", text: "t", workflowId: "wf", workflowName: nil, createdAt: 1,
                 instanceId: instance, state: .idle, lastExecutedAt: nil, doneAt: nil,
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
        let allNoted = notedInfo([
            MiniSubtask(id: "s1", task: "one", result: .ok, output: "one done"),
            MiniSubtask(id: "s2", task: "two", result: .ok, output: "two done"),
        ])
        let counter = ReadCounter()
        _ = recentSteps(allNoted, read: { _ in counter.bump(); return RunOutcomes.empty })
        aassert(counter.count == 0, "a fully noted window never reads the raw run rows")
        checkContradictoryRow()
        print("OK. ISOLATED_RUN_IDEAS (executor) C20: minimized history (note first, row fallback, no needless db read).")
    }

    /// The entry's OWN `.failed` verdict outranks a run row that claims success.
    private static func checkContradictoryRow() {
        let stamped = notedInfo([MiniSubtask(id: "s9", task: "silent run", result: .failed)])
        let lyingRow = RecordedRun(taskId: "s9", input: "silent run", success: true, output: "")
        let p = subtaskPrompt(text: "t", steps: recentSteps(
            stamped, read: { _ in RunOutcomes(byId: ["s9": lyingRow], byInput: [:]) }))
        assert(p.contains("1. silent run\n   RUN FAILED:"),
               "a failed entry renders as RUN FAILED even when its row says success — got \(p.prefix(160))")
        assert(!p.contains("OUTCOME:"), "no outcome line may contradict the executor's own verdict")
        let rowless = notedInfo([MiniSubtask(id: "s8", task: "no row", result: .failed)])
        let q = subtaskPrompt(text: "t", steps: recentSteps(rowless, read: { _ in RunOutcomes.empty }))
        assert(q.contains("1. no row\n   RUN FAILED:"), "a failed entry with no row at all still says so")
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
        let dup = notedInfo([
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
        let windowed = recentSteps(
            info(["step a", "step b", "step c", "step d", "step e", "step f", "step g", "step h"]),
            read: { _ in found })
        assert(windowed.map(\.text) == ["step d", "step e", "step f", "step g", "step h"]
               && windowed.allSatisfy { $0.outcome == .unknown },
               "only the window rides, oldest → newest — and rows never answer an id they don't own")
        print("OK. ISOLATED_RUN_IDEAS (executor) C13: outcome pairing (id-first, text fallback, windowed, no-row = unknown).")
    }

    private static func checkOutcomeDbRead() async throws {
        let dir = try await seedExecutorFixture(ideas: ["honest"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        try LogManager.createTables(at: dir)
        try seedOutcomeRows(dir)
        let entries = [
            MiniSubtask(id: "id-one", task: "one"),
            MiniSubtask(id: "id-two", task: "two"),
            MiniSubtask(id: "id-three", task: "three"),
            MiniSubtask(id: "id-fallback", task: "one"),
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
        // The REAL path, not a plausible one: `.openloop/logs.db` (a wrong path makes both asserts below vacuous).
        let db = FilePath(try LogManager.logsDbPath(at: dir))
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
    try #"{name: "Tend", desc: "d", every_secs: 0, agent: "a", ask: "", levels: [[]]}"#
        .write(toFile: openloop.appending("workflows/wf.\(json)").string, atomically: true, encoding: .utf8)
    for (i, text) in ideas.enumerated() {
        try await seedIdeaFile(Idea(text: text, workflowId: "wf", createdAt: Double(100 + i)),
                               id: "idea\(i)", at: dir)
    }
    return dir
}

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
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { i, s in await ledger.doneCheck(i, s) })
        try await assertRotationLanded(ledger: ledger, dir: dir, headId: head.id, logger: logger)
        let doneAnswers = await ledger.doneReplies
        aassert(doneAnswers.count == 1, "the turn's third pass is the done check — exactly one per landed micro-task, got \(doneAnswers.count)")
        print("OK. ISOLATED_RUN_IDEAS (executor) C6: full rotation (claim → append → run → minimize → done check → release).")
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

    // MARK: the done check — the third pass of a turn, and the only writer of `done`

    private static func checkDoneCheckRetires(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["finished idea"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let ledger = SanityLedger(reply: "Wire the toggle", done: "Y")
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { i, s in await ledger.doneCheck(i, s) })
        let order = await ledger.callOrder
        aassert(order == ["ask", "minimize", "done"],
                "the done check is the LAST pass, after the note — got \(order)")
        let window = await ledger.doneSteps
        aassert(window?.first?.outcome == .minimized("all done"),
                "the done check reads the just-written note — got \(String(describing: window))")
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .done && $0.doneAt != nil
                && oneLandedStep($0, task: "Wire the toggle", result: .ok, note: "all done")
        }, "a Y retires the idea with its stamp — and the micro-task's own ok verdict + note survive it")
        let after = try await executorFixtureInfo(dir, logger: logger)
        aassert(IdeaHandler().queueOrder(after).isEmpty, "a DONE idea leaves the rotation entirely")
        aassert(IdeaHandler().doneIdeas(after).map(\.id) == [head.id], "a DONE idea sits on the finished shelf")
        print("OK. ISOLATED_RUN_IDEAS (executor) C27: a Y answer retires the idea (stamp + out of the rotation).")
    }

    /// The done check judges the idea AS IT STANDS after this turn's micro-task landed — the header must count it.
    private static func checkDoneCheckSeesTrueCount(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["counted idea"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let ledger = SanityLedger(reply: "Wire the toggle", done: "N")
        let head = try await headOf(dir, logger: logger)
        aassert(head.steps == 0, "fixture: a fresh idea has landed no micro-task yet")
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { i, s in await ledger.doneCheck(i, s) })
        guard let handed = await ledger.doneIdea, let window = await ledger.doneSteps else {
            return assertionFailure("the ledger records the idea AND the window the done check was handed")
        }
        aassert(handed.steps == 1, "the done check sees the step this turn just landed — got \(handed.steps)")
        let rendered = donePrompt(text: handed.text, totalSteps: handed.steps, steps: window)
        aassert(rendered.contains("1 total"), "the header counts the landed micro-task — got \(rendered.prefix(200))")
        print("OK. ISOLATED_RUN_IDEAS (executor) C33: the done check carries the TRUE step count.")
    }

    private static func checkDoneCheckKeeps(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["half-built idea"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let ledger = SanityLedger(reply: "Add the toggle", done: "N")
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { i, s in await ledger.doneCheck(i, s) })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .idle && $0.doneAt == nil
                && oneLandedStep($0, task: "Add the toggle", result: .ok, note: "all done")
        }, "an N answer leaves the idea idle and un-stamped — the queue is the retry")
        print("OK. ISOLATED_RUN_IDEAS (executor) C28: an N answer keeps the idea rotating.")
    }

    private static func checkDoneCheckProse(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["verbose verifier"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let ledger = SanityLedger(reply: "Add the toggle", done: "Y — but the settings screen is missing")
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { i, s in await ledger.doneCheck(i, s) })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .idle && $0.doneAt == nil
                && oneLandedStep($0, task: "Add the toggle", result: .ok, note: "all done")
        }, "a prose reply is no answer — the idea stays idle and the turn's own ok verdict stands")
        print("OK. ISOLATED_RUN_IDEAS (executor) C29: a verbose reply retires nothing.")
    }

    private static func checkDoneCheckFailureKeepsTheTurn(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["dead verifier"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let ledger = SanityLedger(reply: "Add the toggle")
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { _, _ in throw IdeaRotateError("verifier exploded") })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .idle && $0.doneAt == nil
                && oneLandedStep($0, task: "Add the toggle", result: .ok, note: "all done")
        }, "a failed done check never stamps .failed on a micro-task that DID succeed, and the idea releases idle")
        print("OK. ISOLATED_RUN_IDEAS (executor) C30: a failed done check keeps the turn's own verdict intact.")
    }

    private static func checkDoneCheckDeadline(logger: Logger) async throws {
        let saved = doneDeadlineSecs
        doneDeadlineSecs = 0.2
        defer { doneDeadlineSecs = saved }
        let dir = try await seedExecutorFixture(ideas: ["slow verifier"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let ledger = SanityLedger(reply: "Add the toggle", done: "Y", doneDelaySecs: 5)
        let t0 = Date()
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { i, s in await ledger.doneCheck(i, s) })
        aassert(Date().timeIntervalSince(t0) < 4, "the done check's deadline won the race")
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .idle && $0.doneAt == nil
                && oneLandedStep($0, task: "Add the toggle", result: .ok, note: "all done")
        }, "a timed-out done check retires nothing — the idea releases idle with its turn intact")
        print("OK. ISOLATED_RUN_IDEAS (executor) C31: the done check's own wall-clock deadline.")
    }

    private static func checkDoneNeverClaimed(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["only one"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let retired = try await headOf(dir, logger: logger)
        var seeded = try await FileLoader.loadIdeaAtPath(
            FilePath(dir).appending(".openloop/ideas/\(retired.id).\(json)"))
        seeded.state = .done
        seeded.doneAt = 5
        try await FileLoader.saveIdea(seeded, at: FilePath(dir).appending(".openloop/ideas/\(retired.id).\(json)"))
        let info = try await executorFixtureInfo(dir, logger: logger)
        aassert(IdeaHandler().queueOrder(info).isEmpty, "a project holding only a DONE idea has no queue head")
        aassert(queueHead(info, now: Date().timeIntervalSinceReferenceDate) == nil, "no tick ever claims it")
        let ledger = SanityLedger(reply: "must not ask")
        await processOne(info[0], logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { i, s in await ledger.doneCheck(i, s) })
        aassert(await ledger.askCount == 0, "a DONE idea is never asked for a micro-task again")
        try await assertIdeaFile(dir: dir, id: retired.id, { $0.state == .done && $0.doneAt == 5 && $0.miniSubtasks.isEmpty },
                                 "a DONE idea is left exactly as the verifier wrote it")
        print("OK. ISOLATED_RUN_IDEAS (executor) C32: DONE is terminal — never claimed, never asked.")
    }

    private static func checkRotationGates(logger: Logger) async throws {
        try await assertRotatesWithoutWorking(
            IdeaInfo(id: "s", text: "share", workflowId: "wf", workflowName: nil, createdAt: 1,
                     instanceId: Paths.globalShareRoot.string, state: .idle,
                     lastExecutedAt: nil, doneAt: nil, steps: 0, miniSubtasks: nil),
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
        try #"{name: "S", desc: "d", every_secs: 60, agent: "a", ask: "", levels: [[]]}"#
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
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { _, _ in nil })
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
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { _, _ in nil })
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
                             var mid = try await FileLoader.loadIdeaAtPath(fp)
                             mid.state = .paused
                             mid.claimedBy = nil // the lever clears the owner with the state
                             try await FileLoader.saveIdea(mid, at: fp)
                             return "did the step"
                         },
                         minimize: { _, _, _ in "the step is done" },
                         doneCheck: { _, _ in "Y" })
        try await assertIdeaFile(dir: dir, id: head.id,
                                 { $0.state == .paused && $0.doneAt == nil && $0.claimedBy == nil
                                     && oneLandedStep($0, task: "the step", result: .ok, note: "the step is done") },
                                 "release keeps a pause written mid-run — the user's word outranks even a Y answer")
        print("OK. ISOLATED_RUN_IDEAS (executor) C9: mid-run pause sticks (and beats the done check).")
    }

    private static func checkClaimValidity() {
        let now = Date().timeIntervalSinceReferenceDate
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        func info(_ id: String, _ state: IdeaState, _ stampMs: Int64?,
                  created: Int64 = 1, instance: String = "/p", by claimedBy: String? = nil) -> IdeaInfo {
            IdeaInfo(id: id, text: "t", workflowId: "wf", workflowName: nil, createdAt: created,
                     instanceId: instance, state: state, lastExecutedAt: stampMs, doneAt: nil,
                     steps: 0, miniSubtasks: nil, claimedBy: claimedBy)
        }
        aassert(queueHead([info("live", .running, nowMs, by: IdeaExecutor.machineId)], now: now) == nil,
                "a fresh running claim of THIS machine holds the seat — a taken idea always names its owner")
        aassert(queueHead([info("dead", .running, 1000, by: "other-machine"), info("rested", .idle, nil, created: 5000),
                           info("share", .idle, nil, instance: Paths.globalShareRoot.string)], now: now)?.id == "dead",
                "a stale claim is reclaimed; share ideas never head")
        aassert(queueHead([info("p", .paused, nil)], now: now) == nil, "paused ideas never head")
        aassert(queueHead([info("d", .done, nil)], now: now) == nil,
                "a DONE idea never heads — the rotation is over for it")
        aassert(claimValidityHolds(),
                "the claim outlives the longest turn (settle + ask + run + minimize + done) — a live turn must never look stale")
        print("OK. ISOLATED_RUN_IDEAS (executor) C10+C36: claim validity (fresh holds, stale reclaims, budget fits).")
    }

    // MARK: machine-owned claims — one seat per machine, one project per machine, never the same project twice

    /// MY live claim holds the whole tick; ANOTHER machine's closes only its idea and project.
    private static func checkTheIdeasRotationIsMachineAwareOneTurnPerMachineAndOneProjectPerMachineSoSeveralComputersMayShareOneSyncedProjectFolderAndStillWorkInParallel(logger: Logger) async throws {
        let now = Date().timeIntervalSinceReferenceDate
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let mine = claimInfo("mine", at: "/p1", state: .running, by: IdeaExecutor.machineId, last: nowMs)
        aassert(queueHead([mine], now: now) == nil, "a fresh running claim of MINE holds the seat")
        let foreign = claimInfo("foreign", at: "/p1", state: .running, by: "other-machine", last: nowMs)
        let elsewhere = claimInfo("elsewhere", at: "/p2", created: 5_000)
        aassert(queueHead([foreign, elsewhere], now: now)?.id == "elsewhere",
                "another machine's live claim closes only its own idea and project — the other project heads")
        let sibling = claimInfo("sibling", at: "/p1", created: 5_000)
        aassert(queueHead([foreign, sibling], now: now) == nil,
                "strict project exclusivity — a project with a foreign live claim is closed, whole")
        let abandoned = claimInfo("abandoned", at: "/p1", state: .running, by: "other-machine", last: 1000)
        aassert(queueHead([abandoned, sibling], now: now)?.id == "abandoned",
                "a foreign claim older than the stale clock is reclaimed — and its project reopens with it")
        try await checkClaimWritesOwner(logger: logger)
        try await checkBootSweepOwnership(logger: logger)
        try await checkTakeover(logger: logger)
        try await checkLostClaimMidRun(logger: logger)
        print("OK. ISOLATED_RUN_IDEAS (executor) C46: machine-owned claims (seat, project exclusivity, takeover, lost seat).")
    }

    private static func claimInfo(
        _ id: String, at instance: String, state: IdeaState = .idle,
        by claimedBy: String? = nil, last: Int64? = nil, created: Int64 = 1
    ) -> IdeaInfo {
        IdeaInfo(id: id, text: "t", workflowId: "wf", workflowName: nil, createdAt: created,
                 instanceId: instance, state: state, lastExecutedAt: last, doneAt: nil,
                 steps: 0, miniSubtasks: nil, claimedBy: claimedBy)
    }

    /// The claim writes state + stamp + owner in ONE save, and the release clears the owner with the state.
    private static func checkClaimWritesOwner(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["owned"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let probe = ClaimProbe()
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in
                             await probe.record(try await FileLoader.loadIdeaAtPath(ideaPath(dir, head.id)))
                             return "did the step"
                         },
                         minimize: { _, _, _ in "the step is done" },
                         doneCheck: { _, _ in nil })
        let midTurn = await probe.claim
        aassert(midTurn?.state == .running && midTurn?.claimedBy == IdeaExecutor.machineId,
                "the claim writes state + owner in the same save — got \(String(describing: midTurn?.claimedBy))")
        try await assertIdeaFile(dir: dir, id: head.id, { $0.state == .idle && $0.claimedBy == nil },
                                 "a released claim clears its owner — no idle idea carries an owner")
    }

    /// The sharp edge: a reboot must release THIS machine's dead turns and nobody else's.
    private static func checkBootSweepOwnership(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["mine", "theirs", "untouched"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        try await seedClaim(ideaPath(dir, "idea0"), by: IdeaExecutor.machineId)
        try await seedClaim(ideaPath(dir, "idea1"), by: "other-machine")
        await sweepStaleClaimsAtBoot(logger: logger, paths: { [dir] })
        try await assertIdeaFile(dir: dir, id: "idea0", { $0.state == .idle && $0.claimedBy == nil },
                                 "my own dead claim is released at boot")
        try await assertIdeaFile(dir: dir, id: "idea1",
                                 { $0.state == .running && $0.claimedBy == "other-machine" },
                                 "a FOREIGN claim survives the reboot — that computer is still working")
        try await assertIdeaFile(dir: dir, id: "idea2", { $0.state == .idle && $0.claimedBy == nil },
                                 "a non-running idea carries no owner and the boot sweep leaves it alone")
    }

    /// The 16 h stale clock is the only takeover: a foreign dead claim is reclaimed and rewritten to this machine.
    private static func checkTakeover(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["abandoned"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        try await seedClaim(ideaPath(dir, head.id), by: "other-machine")
        let probe = ClaimProbe()
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in
                             await probe.record(try await FileLoader.loadIdeaAtPath(ideaPath(dir, head.id)))
                             return "did the step"
                         },
                         minimize: { _, _, _ in "the step is done" },
                         doneCheck: { _, _ in nil })
        let took = await probe.claim
        aassert(took?.claimedBy == IdeaExecutor.machineId,
                "a takeover rewrites the owner in the same save — got \(String(describing: took?.claimedBy))")
        try await assertIdeaFile(dir: dir, id: head.id, { $0.state == .idle && $0.claimedBy == nil },
                                 "a taken-over turn still releases normally")
    }

    /// A turn that lost its seat mid-flight writes NOTHING: no verdict, no note, no retirement, no release.
    private static func checkLostClaimMidRun(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["contested"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in try await seedClaim(ideaPath(dir, head.id), by: "other-machine"); return "did the step" },
                         minimize: { _, _, _ in "the step is done" },
                         doneCheck: { _, _ in "Y" })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .running && $0.claimedBy == "other-machine" && $0.doneAt == nil
                && $0.miniSubtasks.last?.result == nil && $0.miniSubtasks.last?.output == nil
        }, "a hijacked turn stamps no verdict, writes no note, retires nothing, releases nothing")
    }

    private static func ideaPath(_ dir: String, _ id: String) -> FilePath {
        FilePath(dir).appending(".openloop/ideas/\(id).\(json)")
    }

    /// A `running` idea with an owner — the shape every ownership fixture starts from.
    private static func seedClaim(_ fp: FilePath, by machine: String) async throws {
        var idea = try await FileLoader.loadIdeaAtPath(fp)
        idea.state = .running
        idea.lastExecutedAt = 0
        idea.claimedBy = machine
        try await FileLoader.saveIdea(idea, at: fp)
    }

    private static func checkEnginePauseGate(logger: Logger) async throws {
        let saved = engineStateFile
        let dir = FilePath(NSTemporaryDirectory() + "openloop-ideas-engine-\(UUID().uuidString)")
        engineStateFile = dir.appending("state-ideas.\(json)")
        defer {
            engineStateFile = saved
            try? FileManager.default.removeItem(atPath: dir.string)
        }

        aassert(!PathIO.isDirectoryExistent(atPath: dir.string), "the fixture starts with no state folder")
        aassert(await !enginePaused(), "missing state file = not paused (a fresh machine never starts paused)")

        try await setEnginePaused(true)
        aassert(PathIO.isDirectoryExistent(atPath: dir.string), "the write provisions the state folder")
        aassert(try String(contentsOfFile: dir.appending(".gitignore").string, encoding: .utf8) == "*\n",
                "the state folder carries a blanket .gitignore shield")
        let scans = ScanCounter()
        await tick(logger: logger, scan: { _ in await scans.bumpAndEnd() })
        aassert(await scans.count == 0, "a paused engine never scans — no claim, ever")

        try await setEnginePaused(false)
        await tick(logger: logger, scan: { _ in await scans.bumpAndEnd() })
        aassert(await scans.count == 1, "an unpaused engine scans — the head is claimed next tick")

        try await checkEnginePauseMidRun(logger: logger)
        await tick(logger: logger, scan: { _ in await scans.bumpAndEnd() })
        aassert(await scans.count == 1, "the mid-run engine pause stuck — the gate is closed again")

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
                         run: { _, _ in try await setEnginePaused(true); return "did the step" },
                         minimize: { _, _, _ in "the step is done" },
                         doneCheck: { _, _ in nil })
        try await assertIdeaFile(dir: dir, id: head.id,
                                 { $0.state == .idle && oneLandedStep($0, task: "the step", result: .ok, note: "the step is done") },
                                 "an engine pause mid-run lets the turn finish and release")
        aassert(await enginePaused(), "the mid-run engine pause stuck — the next tick gates")
    }

    private static func checkProjectPauseGate(logger: Logger) async throws {
        let dirA = try await seedExecutorFixture(ideas: ["alpha idea"])
        let dirB = try await seedExecutorFixture(ideas: ["beta idea"])
        defer {
            try? FileManager.default.removeItem(atPath: dirA)
            try? FileManager.default.removeItem(atPath: dirB)
        }
        let flagA = FilePath(dirA).appending(".openloop/state-ideas.\(json)")

        let fresh = await collectRotationPool(paths: [dirA, dirB], logger: logger)
        aassert(fresh.count == 2, "fresh projects — both ideas pool, got \(fresh.count)")

        try "{paused: true}".write(toFile: flagA.string, atomically: true, encoding: .utf8)
        let held = await collectRotationPool(paths: [dirA, dirB], logger: logger)
        aassert(held.count == 1 && held[0].instanceId == dirB,
                "a held project's ideas never join the pool — B rotates alone, got \(held.map(\.instanceId))")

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

        try "{ not json5".write(toFile: flagA.string, atomically: true, encoding: .utf8)
        let failedOpen = await collectRotationPool(paths: [dirA, dirB], logger: logger)
        aassert(failedOpen.count == 2, "an unreadable project flag fails open, got \(failedOpen.count)")

        try await checkProjectPauseMidRun(logger: logger)
        print("OK. ISOLATED_RUN_IDEAS (executor) C12: project pause gate (hold, fail-open, mid-run).")
    }

    private static func checkProjectPauseMidRun(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["project-pausable"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in try await setProjectIdeasPaused(true, at: dir); return "did the step" },
                         minimize: { _, _, _ in "the step is done" },
                         doneCheck: { _, _ in nil })
        try await assertIdeaFile(dir: dir, id: head.id,
                                 { $0.state == .idle && oneLandedStep($0, task: "the step", result: .ok, note: "the step is done") },
                                 "a project pause mid-run lets the turn finish and release")
        let pool = await collectRotationPool(paths: [dir], logger: logger)
        aassert(pool.isEmpty, "after the mid-run hold the project's ideas stay out of the pool")
    }

    private static func checkFailureRecorded(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["doomed"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in throw IdeaRotateError("runner exploded") },
                         minimize: { _, _, _ in nil },
                         doneCheck: { _, _ in nil })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .idle && oneLandedStep($0, task: "the step", result: .failed, note: nil)
        }, "a failed run is recorded on its micro-task and still releases")
        print("OK. ISOLATED_RUN_IDEAS (executor) C16: failed turn recorded on its micro-task.")
    }

    private static func checkAskFailureRecorded(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["blank"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let ledger = SanityLedger(reply: "   ")
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { _, _ in nil })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .idle && $0.miniSubtasks.isEmpty
        }, "an unusable reply invents no micro-task — there is nothing to stamp")
        let ran = await ledger.runLines
        aassert(ran.isEmpty, "an unusable reply must never run")
        print("OK. ISOLATED_RUN_IDEAS (executor) C17: ask failure leaves no invented micro-task.")
    }

    private static func checkSeatMovedUnderRun(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["moving"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, _ in
                             var mid = try await FileLoader.loadIdeaAtPath(fp)
                             mid.miniSubtasks = []
                             try await FileLoader.saveIdea(mid, at: fp)
                             return "did the step"
                         },
                         minimize: { _, _, _ in "the step is done" },
                         doneCheck: { _, _ in nil })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.miniSubtasks.isEmpty
        }, "a vanished seat stamps no borrowed verdict")
        print("OK. ISOLATED_RUN_IDEAS (executor) C19: moved seat stays verdict-less.")
    }

    private static func checkNoResultWithoutClaim(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["not-mine"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        var paused = try await FileLoader.loadIdeaAtPath(fp)
        paused.state = .paused
        try await FileLoader.saveIdea(paused, at: fp)
        await processOne(head, logger: logger,
                         ask: { _, _ in "the step" },
                         run: { _, s in throw IdeaRotateError("must not run: \(s)") },
                         minimize: { _, _, _ in nil },
                         doneCheck: { _, _ in nil })
        try await assertIdeaFile(dir: dir, id: head.id, {
            $0.state == .paused && $0.miniSubtasks.isEmpty
        }, "an unclaimed turn records nothing and leaves the pause alone")
        print("OK. ISOLATED_RUN_IDEAS (executor) C18: no verdict without a claim.")
    }

    private static func checkMinimizeFailureStaysPending(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["patient"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        var seeded = try await FileLoader.loadIdeaAtPath(fp)
        seeded.miniSubtasks = [MiniSubtask(id: "s0", task: "the step", result: .ok)]
        try await FileLoader.saveIdea(seeded, at: fp)
        try LogManager.createTables(at: dir)
        try seedRunLog(dir, taskId: "s0", input: "the step", output: "RAW OUTPUT", success: true, personaId: nil, workflowId: "wf", at: 100)
        let ledger = SanityLedger(reply: "next step")
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { _, _, _ in throw IdeaRotateError("minimizer exploded") },
                         doneCheck: { _, _ in nil })
        let after = try await FileLoader.loadIdeaAtPath(fp)
        aassert(after.miniSubtasks.first == MiniSubtask(id: "s0", task: "the step", result: .ok),
                "a failed minimization leaves result ok + no note — the resumable state, got \(String(describing: after.miniSubtasks.first))")
        aassert(after.miniSubtasks.count == 2, "the ask still ran — a bad note never blocks the next micro-task")
        aassert(after.state == .idle, "the idea still releases")
        print("OK. ISOLATED_RUN_IDEAS (executor) C21: failed minimization stays pending and never blocks the turn.")
    }

    private static func checkPendingMinimizationResumed(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["resumable"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        var seeded = try await FileLoader.loadIdeaAtPath(fp)
        seeded.miniSubtasks = [MiniSubtask(id: "s0", task: "the step", result: .ok)]
        try await FileLoader.saveIdea(seeded, at: fp)
        try LogManager.createTables(at: dir)
        try seedRunLog(dir, taskId: "s0", input: "the step", output: "RAW OUTPUT", success: true, personaId: nil, workflowId: "wf", at: 100)

        let ledger = SanityLedger(reply: "next step", note: "the step is done")
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { _, _ in nil })
        let order = await ledger.callOrder
        aassert(Array(order.prefix(2)) == ["minimize", "ask"],
                "the pending note is minimized BEFORE the ask — got \(order)")
        let notes = await ledger.minimizedRaw
        aassert(notes.first == "RAW OUTPUT", "the minimizer read the run's recorded output, got \(notes)")
        let after = try await FileLoader.loadIdeaAtPath(fp)
        aassert(after.miniSubtasks.first == MiniSubtask(id: "s0", task: "the step", result: .ok, output: "the step is done"),
                "the pending note landed on its own entry — got \(String(describing: after.miniSubtasks.first))")
        let handed = await ledger.askLedger
        aassert(handed?.first?.output == "the step is done",
                "the ask's ledger carried the just-written note — got \(String(describing: handed))")
        print("OK. ISOLATED_RUN_IDEAS (executor) C22: pending minimization resumes before the ask.")
    }

    private static func checkUnstampedRunSettled(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["unstamped"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        var seeded = try await FileLoader.loadIdeaAtPath(fp)
        seeded.miniSubtasks = [MiniSubtask(id: "s0", task: "the step")]
        try await FileLoader.saveIdea(seeded, at: fp)
        try LogManager.createTables(at: dir)
        try seedRunLog(dir, taskId: "s0", input: "the step", output: "RAW OUTPUT", success: true, personaId: nil, workflowId: "wf", at: 100)
        let ledger = SanityLedger(reply: "next step", note: "the step is done")
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { _, _ in nil })
        let after = try await FileLoader.loadIdeaAtPath(fp)
        aassert(after.miniSubtasks.first == MiniSubtask(id: "s0", task: "the step", result: .ok, output: "the step is done"),
                "the row's verdict is stamped and its note written — got \(String(describing: after.miniSubtasks.first))")
        print("OK. ISOLATED_RUN_IDEAS (executor) C23: an unstamped finished run is settled from its logs.db row.")
    }

    private static func checkFailedRunSettled(logger: Logger) async throws {
        let dir = try await seedExecutorFixture(ideas: ["crashed"])
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let head = try await headOf(dir, logger: logger)
        let fp = FilePath(dir).appending(".openloop/ideas/\(head.id).\(json)")
        var seeded = try await FileLoader.loadIdeaAtPath(fp)
        seeded.miniSubtasks = [MiniSubtask(id: "s0", task: "the step")]
        try await FileLoader.saveIdea(seeded, at: fp)
        try LogManager.createTables(at: dir)
        try seedRunLog(dir, taskId: "s0", input: "the step", output: "runner exploded", success: false, personaId: nil, workflowId: "wf", at: 100)
        let ledger = SanityLedger(reply: "next step", note: "the next step is done")
        await processOne(head, logger: logger,
                         ask: { i, w in await ledger.ask(i, w) },
                         run: { i, s in try await ledger.recordRun(i, s) },
                         minimize: { i, t, o in await ledger.minimize(i, t, o) },
                         doneCheck: { _, _ in nil })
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

private actor ScanCounter {
    private var n = 0
    func bumpAndEnd() -> IdeaInfo? {
        n += 1
        return nil
    }
    var count: Int { n }
}

/// A snapshot of the idea file taken from INSIDE a turn — the only way to see the claim while it is held.
private actor ClaimProbe {
    private var seen: Idea?
    func record(_ idea: Idea) { seen = idea }
    var claim: Idea? { seen }
}

private actor SanityLedger {
    private var asks = 0
    private var runs: [String] = []
    private var notes: [String] = []
    private var order: [String] = []
    private var ledgerSeen: [MiniSubtask]?
    private var doneWindow: [Step]?
    private var handed: IdeaInfo?
    private var doneAnswers: [String?] = []
    private let reply: String
    private let askDelaySecs: Double
    private let runOutput: String
    private let note: String?
    private let done: String?
    private let doneDelaySecs: Double

    init(reply: String, askDelaySecs: Double = 0, runOutput: String = "did the work", note: String? = "all done",
         done: String? = nil, doneDelaySecs: Double = 0) {
        self.reply = reply
        self.askDelaySecs = askDelaySecs
        self.runOutput = runOutput
        self.note = note
        self.done = done
        self.doneDelaySecs = doneDelaySecs
    }

    func ask(_ idea: IdeaInfo, _ wf: Workflow) async -> String? {
        if askDelaySecs > 0 { try? await Task.sleep(for: .seconds(askDelaySecs)) }
        asks += 1
        order.append("ask")
        ledgerSeen = idea.miniSubtasks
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

    func doneCheck(_ idea: IdeaInfo, _ steps: [Step]) async -> String? {
        if doneDelaySecs > 0 { try? await Task.sleep(for: .seconds(doneDelaySecs)) }
        doneAnswers.append(done)
        order.append("done")
        doneWindow = steps
        handed = idea
        return done
    }

    var askCount: Int { asks }
    var runLines: [String] { runs }
    var minimizedRaw: [String] { notes }
    var callOrder: [String] { order }
    var askLedger: [MiniSubtask]? { ledgerSeen }
    var doneReplies: [String?] { doneAnswers }
    var doneSteps: [Step]? { doneWindow }
    var doneIdea: IdeaInfo? { handed }
}
#endif
