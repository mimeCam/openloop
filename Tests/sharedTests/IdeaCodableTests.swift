import XCTest
import SystemPackage
import shared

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
        { text: "old", workflow_id: "w", created_at: 5.0 }
        """.write(toFile: fp.string, atomically: true, encoding: .utf8)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.state, .idle, "no state key = idle, in the rotation")
        XCTAssertNil(back.lastExecutedAt, "no last_executed_at key = never ran")
    }

    func testExplicitLegacyActiveDecodesIdle() async throws {
        let fp = FilePath(tmp).appending("legacy-active.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0, state: \"active\" }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.state, .idle, "the pre-\"idle\" vocabulary value still decodes")
    }

    func testRunningStateRoundTrip() async throws {
        let idea = Idea(text: "t", workflowId: "w", createdAt: 1, state: .running, lastExecutedAt: 2)
        let fp = FilePath(tmp).appending("running.\(json)")
        try await FileLoader.saveIdea(idea, at: fp)
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertTrue(raw.contains("\"running\""), "the executor's claim marker rides the file — raw: \(raw)")
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.state, .running)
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

    // MARK: - mini_subtasks (the executor's sediment — the no-wipe contract)

    func testMissingMiniSubtasksDecodesEmpty() async throws {
        let fp = FilePath(tmp).appending("no-subtasks.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0, mini_subtasks_typo: [\"a\"] }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.miniSubtasks, [], "no (or mis-keyed) mini_subtasks = empty sediment")
    }

    func testRawSaveContainsMiniSubtasksKey() async throws {
        let idea = Idea(text: "t", workflowId: "w", createdAt: 1, miniSubtasks: ["step one"])
        let fp = FilePath(tmp).appending("subtasks.\(json)")
        try await FileLoader.saveIdea(idea, at: fp)
        let raw = try String(contentsOfFile: fp.string, encoding: .utf8)
        XCTAssertTrue(raw.contains("\"mini_subtasks\""), "the encoder must snake_case the key — raw: \(raw)")
    }

    func testSubtasksSurviveLoadModifySave() async throws {
        let idea = Idea(text: "t", workflowId: "w", createdAt: 1, miniSubtasks: ["one", "two"])
        let fp = FilePath(tmp).appending("grow.\(json)")
        try await FileLoader.saveIdea(idea, at: fp)
        var fresh = try await FileLoader.loadIdeaAtPath(fp)
        fresh.miniSubtasks.append("three") // the executor's append
        fresh.lastExecutedAt = 9           // the executor's stamp
        try await FileLoader.saveIdea(fresh, at: fp)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.miniSubtasks, ["one", "two", "three"], "a re-save must never wipe the sediment")
        XCTAssertEqual(back.lastExecutedAt ?? 0, 9, accuracy: 0.0001)
    }

    func testLegacyFileWithSubtasksDecodes() async throws {
        let fp = FilePath(tmp).appending("legacy-subtasks.\(json)")
        try "{ text: \"x\", workflow_id: \"w\", created_at: 1.0, mini_subtasks: [\"already done\"] }"
            .write(toFile: fp.string, atomically: true, encoding: .utf8)
        let back = try await FileLoader.loadIdeaAtPath(fp)
        XCTAssertEqual(back.miniSubtasks, ["already done"])
    }
}
