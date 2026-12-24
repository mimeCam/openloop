import XCTest
import SystemPackage
import shared

private let sampleIdeaText = "t"
private let sampleWorkflowId = "w"
private let sampleStampRefDate: Double = 1
private let sampleOwnerId = "m"
private let sampleLastExecutedRefDate: Double = 2
private let sampleDoneRefDate: Double = 3
private let sampleSubtaskId = "s1"
private let sampleSubtaskTask = "do"
private let sampleSubtaskOutput = "done"
private let sampleClaimedMachineId = "mbp-1"
private let expectedFullIdeaKeys = ["claimed_by", "created_at", "done_at", "last_executed_at", "mini_subtasks", "state", "text", "workflow_id"]
private let expectedMinimalIdeaKeys = ["created_at", "mini_subtasks", "state", "text", "workflow_id"]
private let expectedSubtaskKeys = ["id", "output", "result", "task"]

private func sampleIdea(
    state: IdeaState,
    lastExecutedAt: Double? = nil,
    doneAt: Double? = nil,
    claimedBy: String? = nil
) -> Idea {
    Idea(text: sampleIdeaText, workflowId: sampleWorkflowId, createdAt: sampleStampRefDate,
         state: state, lastExecutedAt: lastExecutedAt, doneAt: doneAt, claimedBy: claimedBy)
}

/// The ideas file-format tripwire — `.openloop/ideas/*.json5` lands in users' git repos.
final class IdeaCodableTests: XCTestCase {

    private var tmp: String!

    override func setUpWithError() throws {
        tmp = NSTemporaryDirectory() + "openloop-ideas-\(UUID().uuidString)"
        try FileManager.default.createDirectory(atPath: tmp, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(atPath: tmp)
    }

    func testRoundTripPreservesEveryField() async throws {
        let idea = Idea(
            text: "dark-mode support?\nauto-detect system pref and follow it live…",
            workflowId: "nightly-guard",
            createdAt: 700_000_000.123
        )
        let fp = FilePath(tmp).appending("idea.\(json)")
        try await FileLoader.saveIdea(idea, at: fp)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.text, idea.text)
        XCTAssertEqual(back.workflowId, idea.workflowId)
        XCTAssertEqual(back.createdAt, idea.createdAt, accuracy: 0.0001)
        XCTAssertEqual(back.state, .idle, "no state chosen = idle, and it survives the trip")
        XCTAssertNil(back.claimedBy, "no owner chosen = unclaimed, and it survives the trip")
    }

    func testWireKeysAreSnakeCase() async throws {
        let fp = FilePath(tmp).appending("idea.\(json)")
        try await FileLoader.saveIdea(Idea(text: "t", workflowId: "w", createdAt: 1), at: fp)
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertTrue(raw.contains("\"workflow_id\""), "stage 2 reads this key — raw: \(raw)")
        XCTAssertTrue(raw.contains("\"created_at\""), "raw: \(raw)")
    }

    func testDecodingIgnoresFutureStage2Fields() async throws {
        let fp = FilePath(tmp).appending("future-idea.\(json)")
        try """
        {
          text: "ship it",
          workflow_id: "nightly-guard",
          created_at: 700000000.0,
          claimed_by: "",
          status: "new", // stage-2 addition, not schema change
          result: "pending"
        }
        """.write(toFile: fp.string, atomically: true, encoding: .utf8)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.text, "ship it")
        XCTAssertEqual(back.workflowId, "nightly-guard")
        XCTAssertEqual(back.createdAt, 700_000_000, accuracy: 0.0001)
    }

    func testLegacyFileDecodesIdleNeverExecuted() async throws {
        let fp = FilePath(tmp).appending("legacy.\(json)")
        try """
        { text: "old", workflow_id: "w", created_at: 5.0, claimed_by: "" }
        """.write(toFile: fp.string, atomically: true, encoding: .utf8)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.state, .idle, "no state key = idle, in the rotation")
        XCTAssertNil(back.lastExecutedAt, "no last_executed_at key = never ran")
    }

    func testExplicitLegacyActiveDecodesIdle() async throws {
        let fp = FilePath(tmp).appending("legacy-active.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0, claimed_by: \"\", state: \"active\" }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.state, .idle, "the pre-\"idle\" vocabulary value still decodes")
    }

    func testRunningStateRoundTrip() async throws {
        let idea = Idea(text: "t", workflowId: "w", createdAt: 1, state: .running, lastExecutedAt: 2,
                        claimedBy: "machine-1")
        let fp = FilePath(tmp).appending("running.\(json)")
        try await FileLoader.saveIdea(idea, at: fp)
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertTrue(raw.contains("\"running\""), "the executor's claim marker rides the file — raw: \(raw)")
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.state, .running)
        XCTAssertEqual(back.claimedBy, "machine-1", "a running idea carries its owner through the trip")
    }

    func testUnknownStateValueIsRejected() async throws {
        let fp = FilePath(tmp).appending("unknown.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0, state: \"Pauseed\" }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        do {
            _ = try await FileLoader.loadIdeaAtPath(fp)
            XCTFail("an unknown state value must throw, not default")
        } catch { /* desired — extend IdeaState to add states */ }
    }

    func testStateAndLastExecutedRoundTrip() async throws {
        let idea = Idea(text: "t", workflowId: "w", createdAt: 1, state: .paused, lastExecutedAt: 2)
        let fp = FilePath(tmp).appending("paused.\(json)")
        try await FileLoader.saveIdea(idea, at: fp)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.state, .paused)
        let last = try XCTUnwrap(back.lastExecutedAt, "a paused idea that ran carries its last run")
        XCTAssertEqual(last, 2, accuracy: 0.0001)
    }

    // MARK: - the retired idea-level verdict (last_result / last_error) — gone, and old files must still load

    func testFreshIdeaCarriesNoVerdictKeys() async throws {
        let fp = FilePath(tmp).appending("fresh.\(json)")
        try await FileLoader.saveIdea(Idea(text: "t", workflowId: "w", createdAt: 1), at: fp)
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertFalse(raw.contains("last_result") || raw.contains("last_error"),
                       "an idea carries no verdict of its own — raw: \(raw)")
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.miniSubtasks, [], "the verdict lives on micro-tasks; a fresh idea has none")
    }

    func testRetiredIdeaLevelVerdictKeysAreIgnored() async throws {
        let fp = FilePath(tmp).appending("retired.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0, claimed_by: \"\", last_result: \"failed\", last_error: \"boom\" }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.text, "x", "a file from the retired shape still loads")
        XCTAssertEqual(back.miniSubtasks, [], "the retired keys decode into nothing — micro-tasks are the only verdict seat")
    }

    // MARK: - claimed_by (WHOSE turn it is — several machines may share one synced project folder)

    func testClaimOwnerRoundTrip() async throws {
        let idea = Idea(text: "t", workflowId: "w", createdAt: 1, state: .running, lastExecutedAt: 2,
                        claimedBy: "C0F0E0D0-0000-0000-0000-000000000001")
        let fp = FilePath(tmp).appending("claimed.\(json)")
        try await FileLoader.saveIdea(idea, at: fp)
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertTrue(raw.contains("\"claimed_by\""), "the encoder must snake_case the key — raw: \(raw)")
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.claimedBy, idea.claimedBy, "the owner survives the trip")
        XCTAssertEqual(back.state, .running, "the owner rides a running idea")
    }

    func testMissingOwnerDecodesNil() async throws {
        let fp = FilePath(tmp).appending("legacy-claim.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0 }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertNil(back.claimedBy, "an old file without claimed_by decodes nil — nobody holds the turn")
    }

    func testEmptyOwnerDecodesNil() async throws {
        let fp = FilePath(tmp).appending("empty-owner.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0, claimed_by: \"\" }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertNil(back.claimedBy, "the interim empty-owner spelling is nobody too")
    }

    func testUnclaimedOwnerIsWrittenAbsentNeverNull() async throws {
        let fp = FilePath(tmp).appending("unowned.\(json)")
        try await FileLoader.saveIdea(Idea(text: "t", workflowId: "w", createdAt: 1), at: fp)
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertFalse(raw.contains("claimed_by"), "an unclaimed idea writes no owner key at all — raw: \(raw)")
        XCTAssertFalse(raw.contains("null"), "nil is absent on the wire, never null — raw: \(raw)")
    }

    // MARK: - the finishing marker (a pause issued mid-step: `paused` + the machine still finishing it — no new key)

    func testAPausedIdeaCarriesItsFinishingOwnerRoundTripAndAParkedOneWritesNoOwnerKey() async throws {
        let finishing = FilePath(tmp).appending("finishing.\(json)")
        try await FileLoader.saveIdea(
            Idea(text: "t", workflowId: "w", createdAt: 1, state: .paused, lastExecutedAt: 2, claimedBy: "machine-1"), at: finishing)
        let raw = try String(contentsOfFile: finishing.string, encoding: .utf8)
        XCTAssertTrue(raw.contains("\"claimed_by\"") && raw.contains("\"paused\""), "the finishing marker rides the file — raw: \(raw)")
        let back = try await FileLoader.loadIdeaAtPath(finishing)
        XCTAssertEqual(back.state, .paused)
        XCTAssertEqual(back.claimedBy, "machine-1", "the machine still finishing the step survives the trip")
        XCTAssertTrue(back.isFinishing, "paused + owner reads as finishing")
        let parked = FilePath(tmp).appending("parked.\(json)")
        try await FileLoader.saveIdea(Idea(text: "t", workflowId: "w", createdAt: 1, state: .paused, lastExecutedAt: 2), at: parked)
        let parkedRaw = try String(contentsOfFile: parked.string, encoding: .utf8)
        XCTAssertFalse(parkedRaw.contains("claimed_by"), "a merely parked idea writes no owner key — raw: \(parkedRaw)")
        let parkedBack = try await FileLoader.loadIdeaAtPath(parked)
        XCTAssertNil(parkedBack.claimedBy, "a parked idea decodes with no owner")
        XCTAssertFalse(parkedBack.isFinishing, "a merely parked idea is not finishing")
    }

    func testOwnerIsLegalIsExhaustivePerState() {
        XCTAssertTrue(Idea(text: "t", workflowId: "w", createdAt: 1, state: .running, lastExecutedAt: 1, claimedBy: "m").ownerIsLegal)
        XCTAssertFalse(Idea(text: "t", workflowId: "w", createdAt: 1, state: .running, lastExecutedAt: 1).ownerIsLegal, "running needs a holder")
        XCTAssertTrue(Idea(text: "t", workflowId: "w", createdAt: 1, state: .paused).ownerIsLegal, "parked alone is legal")
        XCTAssertTrue(Idea(text: "t", workflowId: "w", createdAt: 1, state: .paused, claimedBy: "m").ownerIsLegal, "finishing is legal")
        XCTAssertFalse(Idea(text: "t", workflowId: "w", createdAt: 1, state: .idle, claimedBy: "m").ownerIsLegal, "idle names nobody")
        XCTAssertFalse(Idea(text: "t", workflowId: "w", createdAt: 1, state: .done, doneAt: 1, claimedBy: "m").ownerIsLegal, "done names nobody")
        XCTAssertFalse(Idea(text: "t", workflowId: "w", createdAt: 1, state: .blocked, claimedBy: "m").ownerIsLegal, "blocked names nobody")
    }

    func testBlockedRoundTripWithFeedbackOmittedWhenNil() async throws {
        let blocked = Idea(text: "t", workflowId: "w", createdAt: 1, state: .blocked, lastExecutedAt: 2,
                           miniSubtasks: [MiniSubtask(id: "s1", task: "pick a colour", result: .blocked, output: "which one?")])
        XCTAssertTrue(blocked.blockedInvariantHolds)
        let fp = FilePath(tmp).appending("blocked.\(json)")
        try await FileLoader.saveIdea(blocked, at: fp)
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertTrue(raw.contains("\"blocked\"") && !raw.contains("\"feedback\""), "nil feedback is absent, never null — raw: \(raw)")
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.state, .blocked)
        XCTAssertEqual(back.miniSubtasks, blocked.miniSubtasks)
        let answered = Idea(text: "t", workflowId: "w", createdAt: 1, state: .idle, lastExecutedAt: 2,
                            miniSubtasks: [MiniSubtask(id: "s1", task: "pick a colour", result: .blocked, output: "which one?", feedback: "blue")])
        XCTAssertTrue(answered.blockedInvariantHolds, "an answered blocked step rides idle")
        let fp2 = FilePath(tmp).appending("answered.\(json)")
        try await FileLoader.saveIdea(answered, at: fp2)
        let back2 = try await FileLoader.loadIdeaAtPath(fp2)
        XCTAssertEqual(back2.miniSubtasks.first?.feedback, "blue")
    }

    func testRunningAndOwnedPausedHoldAnActiveStepWhilePlainPausedIdleAndDoneNeverDo() {
        XCTAssertTrue(IdeaState.running.holdsStep(hasOwner: true), "running with owner holds an active step")
        XCTAssertTrue(IdeaState.running.holdsStep(hasOwner: false), "legacy unowned running still holds a step")
        XCTAssertTrue(IdeaState.paused.holdsStep(hasOwner: true), "paused with a finishing owner holds an active step")
        XCTAssertFalse(IdeaState.paused.holdsStep(hasOwner: false), "plain parked paused holds no step — avoids isMine(nil) freeze")
        XCTAssertFalse(IdeaState.idle.holdsStep(hasOwner: true) || IdeaState.idle.holdsStep(hasOwner: false), "idle never holds a step")
        XCTAssertFalse(IdeaState.done.holdsStep(hasOwner: true) || IdeaState.done.holdsStep(hasOwner: false), "done never holds a step")
        XCTAssertFalse(IdeaState.blocked.holdsStep(hasOwner: true) || IdeaState.blocked.holdsStep(hasOwner: false), "blocked never holds a machine slot")
    }

    func testIdeaHoldsStepDelegatesToStateAndOwnerPresence() {
        XCTAssertTrue(sampleIdea(state: .running, lastExecutedAt: sampleStampRefDate, claimedBy: sampleOwnerId).holdsStep)
        XCTAssertTrue(sampleIdea(state: .paused, lastExecutedAt: sampleStampRefDate, claimedBy: sampleOwnerId).holdsStep)
        XCTAssertFalse(sampleIdea(state: .paused, lastExecutedAt: sampleStampRefDate).holdsStep)
        XCTAssertFalse(sampleIdea(state: .idle).holdsStep)
        XCTAssertFalse(sampleIdea(state: .done, doneAt: sampleStampRefDate).holdsStep)
    }

    // MARK: - mini_subtasks (the executor's sediment — one dict per micro-task, no-wipe contract)

    func testMissingMiniSubtasksDecodesEmpty() async throws {
        let fp = FilePath(tmp).appending("no-subtasks.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0, claimed_by: \"\", mini_subtasks_typo: [\"a\"] }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.miniSubtasks, [], "no (or mis-keyed) mini_subtasks = empty sediment")
    }

    func testRawSaveContainsMiniSubtasksKey() async throws {
        let idea = Idea(text: "t", workflowId: "w", createdAt: 1, miniSubtasks: [MiniSubtask(id: "s1", task: "step one")])
        let fp = FilePath(tmp).appending("subtasks.\(json)")
        try await FileLoader.saveIdea(idea, at: fp)
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertTrue(raw.contains("\"mini_subtasks\""), "the encoder must snake_case the key — raw: \(raw)")
        XCTAssertTrue(raw.contains("\"id\""), "each entry saves its pairing id — raw: \(raw)")
        XCTAssertTrue(raw.contains("\"task\""), "each entry saves as a dict keyed by task — raw: \(raw)")
    }

    func testSubtaskVerdictRoundTrip() async throws {
        let idea = Idea(text: "t", workflowId: "w", createdAt: 1, miniSubtasks: [
            MiniSubtask(id: "s1", task: "did one", result: .ok),
            MiniSubtask(id: "s2", task: "boom", result: .failed),
            MiniSubtask(id: "s3", task: "in flight") // no verdict yet — its turn is still running
        ])
        let fp = FilePath(tmp).appending("verdicts.\(json)")
        try await FileLoader.saveIdea(idea, at: fp)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.miniSubtasks, idea.miniSubtasks, "each micro-task carries its OWN verdict through the trip")
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertEqual(raw.components(separatedBy: "\"result\"").count - 1, 2,
                       "only the two landed verdicts ride the file — the in-flight entry stays verdict-less — raw: \(raw)")
    }

    func testSubtaskMinimizedOutputRoundTrip() async throws {
        let idea = Idea(text: "t", workflowId: "w", createdAt: 1, miniSubtasks: [
            MiniSubtask(id: "s1", task: "did one", result: .ok, output: "all done"),
            MiniSubtask(id: "s2", task: "pending note", result: .ok), // run finished, note not written yet
            MiniSubtask(id: "s3", task: "in flight")
        ])
        let fp = FilePath(tmp).appending("notes.\(json)")
        try await FileLoader.saveIdea(idea, at: fp)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.miniSubtasks, idea.miniSubtasks, "the minimized note survives the trip")
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertEqual(raw.components(separatedBy: "\"output\"").count - 1, 1,
                       "only the written note rides the file — nil stays absent, not null — raw: \(raw)")
    }

    func testUnknownSubtaskResultValueIsRejected() async throws {
        let fp = FilePath(tmp).appending("unknown-entry-result.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0, mini_subtasks: [{id: \"s1\", task: \"a\", result: \"succesful\"}] }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        do {
            _ = try await FileLoader.loadIdeaAtPath(fp)
            XCTFail("an unknown result VALUE inside an entry must throw, never read as ok")
        } catch { /* desired — a typo can never masquerade as success */ }
    }

    func testSubtasksSurviveLoadModifySave() async throws {
        let idea = Idea(text: "t", workflowId: "w", createdAt: 1,
                        miniSubtasks: [MiniSubtask(id: "s1", task: "one", result: .ok),
                                       MiniSubtask(id: "s2", task: "two", result: .failed)])
        let fp = FilePath(tmp).appending("grow.\(json)")
        try await FileLoader.saveIdea(idea, at: fp)
        var fresh = try await FileLoader.loadIdeaAtPath(fp)
        fresh.miniSubtasks.append(MiniSubtask(id: "s3", task: "three")) // the executor's append — verdict-less until its run ends
        fresh.lastExecutedAt = 9                                         // the executor's stamp
        try await FileLoader.saveIdea(fresh, at: fp)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.miniSubtasks, [MiniSubtask(id: "s1", task: "one", result: .ok),
                                           MiniSubtask(id: "s2", task: "two", result: .failed),
                                           MiniSubtask(id: "s3", task: "three")],
                       "a re-save must never wipe the sediment, its ids, or its verdicts")
        XCTAssertEqual(back.lastExecutedAt ?? 0, 9, accuracy: 0.0001)
    }

    func testBareStringEntryIsRejected() async throws {
        let fp = FilePath(tmp).appending("bare-string-subtask.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0, mini_subtasks: [\"already done\"] }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        do {
            _ = try await FileLoader.loadIdeaAtPath(fp)
            XCTFail("a bare-string entry (the pre-id shape) must throw — ids are required, never guessed")
        } catch { /* desired — an entry without its id cannot pair with its run row */ }
    }

    func testEntryWithoutIdIsRejected() async throws {
        let fp = FilePath(tmp).appending("idless-subtask.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0, mini_subtasks: [{task: \"a\", result: \"ok\"}] }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        do {
            _ = try await FileLoader.loadIdeaAtPath(fp)
            XCTFail("an entry missing its `id` must throw — the id is the pairing key, never optional")
        } catch { /* desired — an id-less entry cannot pair with its run row */ }
    }

    // MARK: - stamps must be real dates (JSON5 decodes NaN/Infinity; Int64(refToUnixMs) would trap the api)

    /// A hand-edited `created_at: NaN` DECODES (the file dialect is JSON5) and the first poll then traps in
    /// `Int64(refToUnixMs)` — the whole api down on every `/api/ideas`, until someone edits the file by hand.
    /// A stamp that is not a real date must throw HERE, where "unreadable" still means "skipped with a warning",
    /// exactly like an unknown state VALUE.
    func testStampsThatAreNotRealDatesAreRejected() async throws {
        let notDates = ["NaN", "Infinity", "-Infinity", "1e300"]
        for field in ["created_at", "last_executed_at", "done_at"] {
            for (i, bad) in notDates.enumerated() {
                let fp = FilePath(tmp).appending("not-a-date-\(i).\(json)")
                // no second `created_at` when it IS the field under test — a duplicate key would shadow the bad one
                let rest = field == "created_at" ? "" : "created_at: 1.0, "
                try "{ text: \"x\", workflow_id: \"w\", \(rest)state: \"done\", \(field): \(bad) }"
                    .write(toFile: fp.string, atomically: true, encoding: .utf8)
                do {
                    _ = try await FileLoader.loadIdeaAtPath(fp)
                    XCTFail("`\(field): \(bad)` must throw, never decode — it is not a date")
                } catch { /* desired — the file reads as unreadable, not as a time bomb */ }
            }
        }
    }

    /// The rejection is about real dates, not about old or negative ones: Foundation's own outer bounds still
    /// decode, and the API-edge conversion on them never traps.
    func testEveryRealDateStillDecodesAndConverts() async throws {
        let real = [Date.distantPast.timeIntervalSinceReferenceDate, -1, 0, Date.distantFuture.timeIntervalSinceReferenceDate]
        for stamp in real {
            let fp = FilePath(tmp).appending("real-date-\(Int(stamp)).\(json)")
            try await FileLoader.saveIdea(
                Idea(text: "t", workflowId: "w", createdAt: stamp, state: .done, lastExecutedAt: stamp, doneAt: stamp),
                at: fp)
            let back = try await FileLoader.loadIdeaAtPath(fp)
            XCTAssertEqual(back.createdAt, stamp, accuracy: 0.0001)
            XCTAssertEqual(back.lastExecutedAt, stamp)
            XCTAssertEqual(back.doneAt, stamp)
            _ = back.createdAt.refToUnixMs // the API-edge conversion — it would TRAP on a stamp that slipped through
        }
    }

    // MARK: - Canonical layout & idempotent writes (folder-sync safeguards)

    // Gate 2 lives here; gate 1 — the value compare that protects a legacy idea file — is IdeaLeverNoOpTests.swift.

    func testSaveIdeaWritesTopLevelAndSubtaskKeysInAlphabeticalOrder() async throws {
        let subtask = MiniSubtask(id: sampleSubtaskId, task: sampleSubtaskTask, result: .ok, output: sampleSubtaskOutput)
        let full = Idea(text: sampleIdeaText, workflowId: sampleWorkflowId, createdAt: sampleStampRefDate, state: .paused,
                        lastExecutedAt: sampleLastExecutedRefDate, doneAt: sampleDoneRefDate, miniSubtasks: [subtask], claimedBy: sampleClaimedMachineId)
        let fp = FilePath(tmp).appending("sorted-full.\(json)")
        try await FileLoader.saveIdea(full, at: fp)
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertEqual(jsonObjectKeys(in: raw, at: .topLevel), expectedFullIdeaKeys, "top-level order: \(raw)")
        XCTAssertEqual(jsonObjectKeys(in: raw, at: .nestedSubtask), expectedSubtaskKeys, "subtask order: \(raw)")
    }

    func testSaveMinimalIdeaOmitsNilOptionalsInSortedOrder() async throws {
        let fp = FilePath(tmp).appending("sorted-minimal.\(json)")
        try await FileLoader.saveIdea(Idea(text: sampleIdeaText, workflowId: sampleWorkflowId, createdAt: sampleStampRefDate), at: fp)
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertFalse(raw.contains("null"), "nil optionals must never serialize as null — raw: \(raw)")
        XCTAssertEqual(jsonObjectKeys(in: raw, at: .topLevel), expectedMinimalIdeaKeys,
                       "minimal idea omits nil optionals in sorted order — raw: \(raw)")
    }

    func testSaveUnchangedIdeaSkipsDiskWriteAndPreservesMtime() async throws {
        let fp = FilePath(tmp).appending("unchanged-save.\(json)")
        let idea = sampleIdea(state: .idle, lastExecutedAt: sampleLastExecutedRefDate)
        try await FileLoader.saveIdea(idea, at: fp)
        let before = try backdateAndSnapshot(fp.string)
        try await FileLoader.saveIdea(idea, at: fp)
        let after = try fileSnapshot(fp.string)
        XCTAssertEqual(after, before, "unchanged save must preserve both bytes and mtime")
    }

    func testSaveChangedIdeaUpdatesBytesAndAdvancesMtime() async throws {
        let fp = FilePath(tmp).appending("changed-save.\(json)")
        try await FileLoader.saveIdea(sampleIdea(state: .idle, lastExecutedAt: sampleLastExecutedRefDate), at: fp)
        let before = try backdateAndSnapshot(fp.string)
        try await FileLoader.saveIdea(sampleIdea(state: .paused, lastExecutedAt: sampleLastExecutedRefDate), at: fp)
        let after = try fileSnapshot(fp.string)
        XCTAssertNotEqual(after.bytes, before.bytes, "changed save must update bytes on disk")
        XCTAssertGreaterThan(after.mtime, before.mtime, "changed save must advance mtime")
    }
}

private enum JSONObjectDepth: Int {
    case topLevel = 1
    case nestedSubtask = 2
}

private enum JSONKeyScan {
    case balanced([String])
    case unbalanced(depth: Int)
}

private let jsonKeyPattern = #/^"([^"]+)"\s*:/#

private func jsonObjectKeys(in raw: String, at depth: JSONObjectDepth, file: StaticString = #filePath, line: UInt = #line) -> [String] {
    assert(raw.notEmpty, "JSON fixture must be non-empty")
    switch scanJSONObjectKeys(in: raw, at: depth) {
    case .balanced(let keys): return keys
    case .unbalanced(let remaining):
        assertionFailure("unbalanced braces (depth \(remaining)) in JSON fixture: \(raw)")
        XCTFail("unbalanced braces (depth \(remaining)) in JSON fixture: \(raw)", file: file, line: line)
        return []
    }
}

private func scanJSONObjectKeys(in raw: String, at depth: JSONObjectDepth) -> JSONKeyScan {
    let state = raw.split(separator: "\n").reduce(into: (depth: 0, keys: [String]())) { state, line in
        let trimmed = line.drop(while: \.isWhitespace)
        if state.depth == depth.rawValue, let key = jsonKey(on: trimmed) { state.keys.append(key) }
        state.depth += braceDelta(trimmed)
    }
    return state.depth == 0 ? .balanced(state.keys) : .unbalanced(depth: state.depth)
}

private func jsonKey(on trimmedLine: Substring) -> String? {
    assert(trimmedLine == trimmedLine.drop(while: \.isWhitespace), "jsonKey expects leading whitespace trimmed")
    return trimmedLine.prefixMatch(of: jsonKeyPattern).map { String($0.1) }
}

private func braceDelta(_ line: Substring) -> Int {
    assert(!line.contains("\n"), "braceDelta expects a single line")
    return line.reduce(0) { delta, char in
        if char == "{" { return delta + 1 }
        if char == "}" { return delta - 1 }
        return delta
    }
}
