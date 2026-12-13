import XCTest
import shared

/// A run written twice collapses to the latest workflow-level row — never a mixture, never another session's row.
final class FetchLatestWorkflowRunLogTests: XCTestCase {

    var path: String!

    override func setUpWithError() throws {
        path = NSTemporaryDirectory() + "openloop-latest-wf-log-\(UUID().uuidString)"
        try FileManager.default.createDirectory(
            atPath: path + "/.openloop", withIntermediateDirectories: true
        )
        try LogManager.createTables(at: path)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(atPath: path)
    }

    private func insertWorkflowRow(session: String, startedAt: Double, workflowId: String, input: String = "in") throws {
        try LogManager.saveLog(
            RunLog(
                success: true, took: 1,
                startedAt: startedAt, endedAt: startedAt + 1,
                workflowId: workflowId, personaId: nil,
                agent: "agent",
                msg: RunLog.Message(input: input, output: "out", parents: []),
                session: session, level: nil
            ),
            at: path
        )
    }

    private func insertPersonaRow(session: String, startedAt: Double, workflowId: String, personaId: String) throws {
        try LogManager.saveLog(
            RunLog(
                success: true, took: 1,
                startedAt: startedAt, endedAt: startedAt + 1,
                workflowId: workflowId, personaId: personaId,
                agent: "agent",
                msg: RunLog.Message(input: "in", output: "out", parents: []),
                session: session, level: 0
            ),
            at: path
        )
    }

    func testReturnsLatestOfTwoWorkflowLevelRowsForOneRun() throws {
        let now = Date().timeIntervalSinceReferenceDate
        try insertWorkflowRow(session: "s", startedAt: now - 10, workflowId: "wf", input: "older")
        try insertWorkflowRow(session: "s", startedAt: now, workflowId: "wf", input: "newer")

        let row = try LogManager.fetchLatestWorkflowRunLog(session: "s", workflowId: "wf", at: path)
        XCTAssertEqual(row?.msg.input, "newer")
    }

    func testRowsForDifferentWorkflowIdsNeverMix() throws {
        let now = Date().timeIntervalSinceReferenceDate
        try insertWorkflowRow(session: "s", startedAt: now - 10, workflowId: "wf-a", input: "a")
        try insertWorkflowRow(session: "s", startedAt: now, workflowId: "wf-b", input: "b")

        let row = try LogManager.fetchLatestWorkflowRunLog(session: "s", workflowId: "wf-a", at: path)
        XCTAssertEqual(row?.msg.input, "a")
    }

    func testNewerPersonaRowDoesNotSurfaceAsWorkflowRow() throws {
        let now = Date().timeIntervalSinceReferenceDate
        try insertWorkflowRow(session: "s", startedAt: now - 10, workflowId: "wf", input: "wf")
        try insertPersonaRow(session: "s", startedAt: now, workflowId: "wf", personaId: "p")

        let row = try LogManager.fetchLatestWorkflowRunLog(session: "s", workflowId: "wf", at: path)
        XCTAssertEqual(row?.msg.input, "wf")
        XCTAssertNil(row?.personaId)
    }

    func testRowsFromAnotherSessionNeverLeak() throws {
        let now = Date().timeIntervalSinceReferenceDate
        try insertWorkflowRow(session: "other", startedAt: now, workflowId: "wf", input: "other")

        let row = try LogManager.fetchLatestWorkflowRunLog(session: "s", workflowId: "wf", at: path)
        XCTAssertNil(row)
    }

    func testEmptyHistoryReturnsNil() throws {
        let row = try LogManager.fetchLatestWorkflowRunLog(session: "s", workflowId: "wf", at: path)
        XCTAssertNil(row)
    }
}
