import XCTest
import shared

final class InterruptedRunsTests: XCTestCase {

    var path: String!

    override func setUpWithError() throws {
        path = NSTemporaryDirectory() + "openloop-interrupted-\(UUID().uuidString)"
        // Production boot sequence: runner.run() → LogManager.createTables
        // (which needs `.openloop` to exist, as `openloop` boot guarantees).
        try FileManager.default.createDirectory(
            atPath: path + "/.openloop", withIntermediateDirectories: true
        )
        try LogManager.createTables(at: path)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(atPath: path)
    }

    private func insertLog(session: String, startedAt: Double, workflowId: String, personaId: String? = "persona") throws {
        try LogManager.saveLog(
            RunLog(
                success: true, took: 1,
                startedAt: startedAt, endedAt: startedAt + 1,
                workflowId: workflowId, personaId: personaId,
                agent: "agent",
                msg: RunLog.Message(input: "in", output: "out", parents: []),
                session: session,
                level: 0
            ),
            at: path
        )
    }

    private func insertRunEnd(session: String, startedAt: Double, success: Bool = true) throws {
        try LogManager.insertRunEnd(
            RunEnd(session: session, workflowId: "wf", success: success, took: 1,
                   startedAt: startedAt, endedAt: startedAt + 1),
            at: path
        )
    }

    func testListsSessionsWithLogsButNoRunEnd() throws {
        let now = Date().timeIntervalSinceReferenceDate
        try insertLog(session: "s1", startedAt: now, workflowId: "wf")
        let interrupted = try LogManager.fetchInterruptedRuns(at: path, since: now - 10)
        XCTAssertEqual(interrupted.count, 1)
        XCTAssertEqual(interrupted[0].session, "s1")
        XCTAssertEqual(interrupted[0].workflowIds, ["wf"])
    }

    func testExcludesSessionsWithRunEndsRegardlessOfSuccess() throws {
        let now = Date().timeIntervalSinceReferenceDate
        try insertLog(session: "done", startedAt: now, workflowId: "wf")
        try insertRunEnd(session: "done", startedAt: now)
        try insertLog(session: "failed", startedAt: now, workflowId: "wf")
        try insertRunEnd(session: "failed", startedAt: now, success: false)
        XCTAssertTrue(try LogManager.fetchInterruptedRuns(at: path, since: now - 10).isEmpty)
    }

    func testFiltersBySince() throws {
        let now = Date().timeIntervalSinceReferenceDate
        try insertLog(session: "old", startedAt: now - 100, workflowId: "wf")
        try insertLog(session: "fresh", startedAt: now - 1, workflowId: "wf")
        let interrupted = try LogManager.fetchInterruptedRuns(at: path, since: now - 10)
        XCTAssertEqual(interrupted.map(\.session), ["fresh"])
    }

    func testGroupsDistinctWorkflowIdsAndTakesEarliestStart() throws {
        let now = Date().timeIntervalSinceReferenceDate
        try insertLog(session: "s1", startedAt: now - 5, workflowId: "root")
        try insertLog(session: "s1", startedAt: now - 3, workflowId: "inner")
        try insertLog(session: "s1", startedAt: now - 2, workflowId: "root")
        let interrupted = try LogManager.fetchInterruptedRuns(at: path, since: now - 10)
        XCTAssertEqual(interrupted.count, 1)
        XCTAssertEqual(interrupted[0].workflowIds, ["inner", "root"])
        XCTAssertEqual(interrupted[0].startedAt, now - 5)
    }

    func testWorkflowLevelRowsCountAsLogs() throws {
        let now = Date().timeIntervalSinceReferenceDate
        // workflow-level row: personaId nil
        try insertLog(session: "s1", startedAt: now, workflowId: "wf", personaId: nil)
        let interrupted = try LogManager.fetchInterruptedRuns(at: path, since: now - 10)
        XCTAssertEqual(interrupted.count, 1)
        XCTAssertEqual(interrupted[0].session, "s1")
    }
}
