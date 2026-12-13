import XCTest
import shared

/// Same levels, same ordinals, same skip map — pre-pass and runtime agree.
final class ResumeWalkTests: XCTestCase {

    // MARK: - Helpers

    private func log(
        personaId: String? = "p",
        level: Int? = 0,
        output: String = "out",
        startedAt: Double = 10,
        success: Bool = true,
        workflowId: String = "wf",
        session: String = "s"
    ) -> RunLog {
        RunLog(
            success: success, took: 1,
            startedAt: startedAt, endedAt: startedAt + 1,
            workflowId: workflowId, personaId: personaId,
            agent: "agent",
            msg: RunLog.Message(input: "in", output: output, parents: []),
            session: session, level: level
        )
    }

    private func innerWorkflow(_ id: String, levels: [[String]], name: String = "inner") -> Workflow {
        Workflow(name: name, desc: "", everySecs: 0, agent: "agent", ask: "", levels: levels)
    }

    // MARK: - Parsing + rules

    func testParsePersonaRefStripsRwAndKeepsNestedWhole() {
        XCTAssertEqual(parsePersonaRef(":inner").id, ":inner")
        XCTAssertFalse(parsePersonaRef(":inner").isRW)
        XCTAssertEqual(parsePersonaRef("p:rw").id, "p")
        XCTAssertTrue(parsePersonaRef("p:rw").isRW)
        XCTAssertEqual(parsePersonaRef("p").id, "p")
        XCTAssertFalse(parsePersonaRef("p").isRW)
        // a `:`-prefixed reference stays whole — the read-only rule never sees it
        XCTAssertEqual(parsePersonaRef(":rw").id, ":rw")
        XCTAssertFalse(parsePersonaRef(":rw").isRW)
    }

    func testNeedsSyntheticBottomMatchesRunWorkflowRule() {
        XCTAssertTrue(needsSyntheticBottom(levels: [] as [[String]]))
        XCTAssertFalse(needsSyntheticBottom(levels: [["a"]]))
        XCTAssertFalse(needsSyntheticBottom(levels: [["a"], ["b"]]))
        XCTAssertTrue(needsSyntheticBottom(levels: [["a", "b"]]))
        // the last level is what decides — an earlier multi-item level does not
        XCTAssertFalse(needsSyntheticBottom(levels: [["a", "b"], ["c"]]))
    }

    // MARK: - The ordinal contract with the runtime

    func testWalkOrdinalsMatchRuntimeCursorAssignment() async throws {
        let levels = [["a"], ["b", "b", "c"]]
        let logs = [log(personaId: "a", level: 0, output: "a-out"), log(personaId: "b", level: 1, output: "b-out")]
        let skip = try await Resume.buildSkip(levels: levels, rootId: "wf", logs: logs)

        // The runtime's lookup rule, applied independently here — same levels, same order.
        // Keep the FIRST ordinal per pair (the runtime registers an item only once).
        var cursor = ResumeOrdinalCursor()
        var runtimeOrdinal: [ResumeLevelKey: Int] = [:]
        for (levelIndex, level) in levels.enumerated() {
            for item in level {
                let pair = ResumeLevelKey(level: levelIndex, realId: item)
                let ordinal = cursor.assign(level: levelIndex, realId: item)
                if runtimeOrdinal[pair] == nil { runtimeOrdinal[pair] = ordinal }
            }
        }

        // the walk's hits land at the very same ordinals the runtime's lookup computes
        let aOrdinal = runtimeOrdinal[ResumeLevelKey(level: 0, realId: "a")]!
        XCTAssertEqual(skip.outputs[ResumeStepKey(level: 0, realId: "a", ordinal: aOrdinal)], "a-out")
        let bOrdinal = runtimeOrdinal[ResumeLevelKey(level: 1, realId: "b")]!
        XCTAssertEqual(skip.outputs[ResumeStepKey(level: 1, realId: "b", ordinal: bOrdinal)], "b-out")
        // c never ran — its ordinal is reserved, no output
        let cOrdinal = runtimeOrdinal[ResumeLevelKey(level: 1, realId: "c")]!
        XCTAssertNil(skip.outputs[ResumeStepKey(level: 1, realId: "c", ordinal: cOrdinal)])
        // the second b has no row either — ordinal 1 reserved, no output
        XCTAssertNil(skip.outputs[ResumeStepKey(level: 1, realId: "b", ordinal: bOrdinal + 1)])
    }

    func testWalkConsumesNewestRowFirst() async throws {
        let logs = [
            log(personaId: "a", output: "old-out", startedAt: 1),
            log(personaId: "a", output: "new-out", startedAt: 9),
        ]
        let skip = try await Resume.buildSkip(levels: [["a"]], rootId: "wf", logs: logs)
        XCTAssertEqual(skip.outputs[ResumeStepKey(level: 0, realId: "a", ordinal: 0)], "new-out")
    }

    func testFailedStepHasNoSkipEvenWithRows() async throws {
        let logs = [log(personaId: "a", level: 0, output: "never", success: false)]
        let skip = try await Resume.buildSkip(levels: [["a"]], rootId: "wf", logs: logs)
        XCTAssertNil(skip.outputs[ResumeStepKey(level: 0, realId: "a", ordinal: 0)])
    }

    func testWorkflowLevelRowsAreIgnored() async throws {
        let logs = [log(personaId: nil, level: nil, output: "wf-out"), log(personaId: "a", level: 0, output: "a-out")]
        let skip = try await Resume.buildSkip(levels: [["a"]], rootId: "wf", logs: logs)
        XCTAssertEqual(skip.outputs[ResumeStepKey(level: 0, realId: "a", ordinal: 0)], "a-out")
        XCTAssertEqual(skip.outputs.count, 1)
    }

    // MARK: - Structural rules

    func testEmptyLevelsDropSilently() async throws {
        let logs = [log(personaId: "a", level: 0, output: "a-out")]
        let skip = try await Resume.buildSkip(levels: [[], ["a"], []], rootId: "wf", logs: logs)
        // "a" rides level 0, not level 1
        XCTAssertEqual(skip.outputs[ResumeStepKey(level: 0, realId: "a", ordinal: 0)], "a-out")
    }

    func testMultiItemRunClosesWithSyntheticBottom() async throws {
        let logs = [log(personaId: "a", level: 0, output: "a-out"), log(personaId: "b", level: 0, output: "b-out")]
        let skip = try await Resume.buildSkip(levels: [["a", "b"]], rootId: "wf", logs: logs)
        // the synthetic bottom closes the run — it never gets a row
        let bottomKey = ResumeStepKey(level: 1, realId: bottomItemId, ordinal: 0)
        XCTAssertNil(skip.outputs[bottomKey])
        XCTAssertEqual(skip.outputs[ResumeStepKey(level: 0, realId: "a", ordinal: 0)], "a-out")
        XCTAssertEqual(skip.outputs[ResumeStepKey(level: 0, realId: "b", ordinal: 0)], "b-out")
    }

    func testRwPersonaSkipsByPersonaId() async throws {
        let logs = [log(personaId: "a", level: 0, output: "a-out")]
        let skip = try await Resume.buildSkip(levels: [["a:rw"]], rootId: "wf", logs: logs)
        XCTAssertEqual(skip.outputs[ResumeStepKey(level: 0, realId: "a", ordinal: 0)], "a-out")
    }

    // MARK: - Nested subtree rules

    func testNestedSubtreeSkipsWholeWhenEveryInnerStepLanded() async throws {
        // one persona per level — the inner tail is the last persona, no synthetic bottom
        let inner = innerWorkflow("inner", levels: [["p"], ["q"]])
        let logs = [
            log(personaId: "p", level: 0, output: "p-out"),
            log(personaId: "q", level: 1, output: "q-out"),
        ]
        let skip = try await Resume.buildSkip(
            levels: [[":inner"]], rootId: "wf", logs: logs,
            loadWorkflow: { _ in inner }
        )
        let nestedKey = ResumeStepKey(level: 0, realId: ":inner", ordinal: 0)
        XCTAssertEqual(skip.outputs[nestedKey], "q-out")
    }

    func testNestedSubtreeNotSkippedWhenAnInnerStepFailed() async throws {
        let inner = innerWorkflow("inner", levels: [["p"], ["q"]])
        let logs = [log(personaId: "p", level: 0, output: "p-out")]
        let skip = try await Resume.buildSkip(
            levels: [[":inner"]], rootId: "wf", logs: logs,
            loadWorkflow: { _ in inner }
        )
        let nestedKey = ResumeStepKey(level: 0, realId: ":inner", ordinal: 0)
        XCTAssertNil(skip.outputs[nestedKey])
    }

    func testBlockedLevelRefusesEverySkipAtThatLevel() async throws {
        let inner = innerWorkflow("inner", levels: [["p"]])
        let logs = [log(personaId: "p", level: 0, output: "p-out")]
        // two distinct subtrees own the same (0, "p") pair — which row is whose is unknowable
        let skip = try await Resume.buildSkip(
            levels: [[":inner", "p"]], rootId: "wf", logs: logs,
            loadWorkflow: { _ in inner }
        )
        XCTAssertEqual(skip.blockedLevels, [0])
        XCTAssertNil(skip.cachedOutput(level: 0, realId: "p", ordinal: 0))
        // the whole-subtree hit must NOT survive the block either (its touched level is blocked)
        let nestedKey = ResumeStepKey(level: 0, realId: ":inner", ordinal: 0)
        XCTAssertNil(skip.outputs[nestedKey])
    }

    func testSelfReferencingNestedWorkflowStopsAtVisitedOnceRooted() async throws {
        let selfRef = innerWorkflow("self", levels: [[":self"]])
        let skip = try await Resume.buildSkip(
            levels: [[":self"]], rootId: "self", logs: [],
            loadWorkflow: { _ in selfRef }
        )
        // the root's own id is visited from the start — the inner reference never follows
        let nestedKey = ResumeStepKey(level: 0, realId: ":self", ordinal: 0)
        XCTAssertNil(skip.outputs[nestedKey])
    }

    func testDepthCapStopsWithoutRecursingPastTheCap() async throws {
        let walk = ResumeWalk(rowsByKey: [:])
        // depth is already at the cap — the nested reference must not recurse at all
        let subtree = try await walk.workflow(
            [[":x"]], baseLevel: 0, owner: [], depth: resumeMaxDepth, visited: []
        )
        // the cap is a structural refusal, not a throw — the subtree is registered, the inner is not
        XCTAssertEqual(subtree.itemKeys.count, 1)
    }

    // MARK: - Plain sanity on empty history

    func testEmptyLogsProduceNoSkip() async throws {
        let skip = try await Resume.buildSkip(levels: [["a"]], rootId: "wf", logs: [])
        XCTAssertTrue(skip.outputs.isEmpty)
        XCTAssertTrue(skip.blockedLevels.isEmpty)
    }
}
