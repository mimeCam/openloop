import XCTest
import SQLite
import shared

final class ScriptBlockLedgerTests: XCTestCase {

    var path: String!

    override func setUpWithError() throws {
        path = NSTemporaryDirectory() + "openloop-ledger-\(UUID().uuidString)"
        try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)
        try GraphStore.createTables(at: path)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(atPath: path)
    }

    // MARK: helpers

    private func node(_ id: String, parent: String? = nil) throws {
        try GraphStore.insertNode(GraphNode(
            id: id, parentId: parent, prompt: "p", agent: "a", status: "success",
            output: nil, took: nil, mcp: nil, createdAt: 1, completedAt: nil
        ), at: path)
    }

    private func runLog(_ id: String, node: String = "a", createdAt: Double = 1, parent: String? = nil, root: String? = nil) throws {
        try GraphStore.insertRunLog(GraphRunLog(
            id: id, nodeId: node, prompt: "p", status: "success", output: nil, took: nil,
            createdAt: createdAt, completedAt: nil, parentRunId: parent, rootRunId: root
        ), at: path)
    }

    private func block(_ id: String, contents: String? = nil, syntaxOk: Bool = true, safety: String? = nil, estimate: String? = nil) -> ScriptBlock {
        ScriptBlock(id: id, contents: contents ?? "echo \(id)", safety: safety, estimate: estimate, syntaxOk: syntaxOk)
    }

    // MARK: round-trip

    func testRoundTripPreservesVerbatimFieldsAndZeroCounters() throws {
        try node("a")
        try runLog("r1")
        let contents = "echo hi\nsecond line\n"
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1", contents: contents, safety: "orange", estimate: "~30s")], at: path)
        let row = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "b1", at: path))
        XCTAssertEqual(row.runId, "r1")
        XCTAssertEqual(row.contents, contents, "contents never re-worded or wrapped")
        XCTAssertEqual(row.type, .shellScript)
        XCTAssertEqual(row.safety, "orange")
        XCTAssertEqual(row.estimate, "~30s")
        XCTAssertTrue(row.syntaxOk)
        XCTAssertEqual(row.totalRuns, 0)
        XCTAssertEqual(row.exit0Runs, 0)
        XCTAssertEqual(row.nonZeroRuns, 0)
        XCTAssertGreaterThan(row.createdAt, 0)
    }

    func testTextBlockRoundTripStoresVerbatimWithNoVerdict() throws {
        try node("a")
        try runLog("r1")
        let contents = "Run the tests first:\nsecond line\n"
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [ScriptBlock(id: "t1", contents: contents, type: .text)], at: path)
        let row = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "t1", at: path))
        XCTAssertEqual(row.runId, "r1")
        XCTAssertEqual(row.contents, contents, "a text block carries its contents verbatim")
        XCTAssertEqual(row.type, .text)
        XCTAssertNil(row.safety, "a text block never carries a safety tier")
        XCTAssertNil(row.estimate, "a text block never carries an estimate")
        XCTAssertFalse(row.syntaxOk, "a text block is never executable")
        XCTAssertEqual(row.totalRuns, 0)
        XCTAssertGreaterThan(row.createdAt, 0)
    }

    func testSyntaxFailedBlockIsStoredButNeverExecutable() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1", syntaxOk: false)], at: path)
        let row = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "b1", at: path))
        XCTAssertFalse(row.syntaxOk)
        XCTAssertFalse(row.contents.isEmpty, "a syntax-failed block is still stored — never dropped")
    }

    func testUnrecognizedTierRendersBlankAndBlockStillStores() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1", safety: nil, estimate: nil)], at: path)
        let row = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "b1", at: path))
        XCTAssertNil(row.safety, "an unrecognized tier stores as nil, never a gate")
        XCTAssertNil(row.estimate)
    }

    // MARK: fetch + isolation

    func testFetchScriptBlocksReturnsCreationOrderAndIsolatesRuns() throws {
        try node("a")
        try runLog("r1")
        try runLog("r2")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1"), block("b2"), block("b3")], at: path)
        try GraphStore.insertScriptBlocks(runId: "r2", blocks: [block("b4")], at: path)
        let r1 = try GraphStore.fetchScriptBlocks(runId: "r1", at: path)
        XCTAssertEqual(r1.map(\.id), ["b1", "b2", "b3"], "rows born in the same tick still read in extraction order")
        XCTAssertEqual(try GraphStore.fetchScriptBlocks(runId: "r2", at: path).map(\.id), ["b4"])
        XCTAssertFalse(r1.contains { $0.id == "b4" }, "a run never sees another run's blocks")
    }

    func testFetchScriptBlocksPreservesMixedTypeOrder() throws {
        try node("a")
        try runLog("r1")
        let t1 = ScriptBlock(id: "t1", contents: "prose one", type: .text)
        let s1 = block("s1")
        let t2 = ScriptBlock(id: "t2", contents: "prose two", type: .text)
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [t1, s1, t2], at: path)
        let rows = try GraphStore.fetchScriptBlocks(runId: "r1", at: path)
        XCTAssertEqual(rows.map(\.id), ["t1", "s1", "t2"], "text and shell-script blocks read in extraction order")
        XCTAssertEqual(rows.map(\.type), [.text, .shellScript, .text])
    }

    func testFetchScriptBlocksByUnknownRunIdIsEmpty() throws {
        XCTAssertTrue(try GraphStore.fetchScriptBlocks(runId: "nope", at: path).isEmpty)
    }

    func testFetchScriptBlockReturnsNilForUnknownId() throws {
        try node("a")
        try runLog("r1")
        XCTAssertNil(try GraphStore.fetchScriptBlock(id: "nope", at: path))
    }

    // MARK: replace semantics

    func testReplaceOnReExtractionDeletesStaleRows() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("old1"), block("old2")], at: path)
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("new1")], at: path)
        let rows = try GraphStore.fetchScriptBlocks(runId: "r1", at: path)
        XCTAssertEqual(rows.map(\.id), ["new1"])
        XCTAssertNil(try GraphStore.fetchScriptBlock(id: "old1", at: path))
        XCTAssertNil(try GraphStore.fetchScriptBlock(id: "old2", at: path))
    }

    func testEmptyBatchClearsStaleRows() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1"), block("b2")], at: path)
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [], at: path)
        XCTAssertTrue(try GraphStore.fetchScriptBlocks(runId: "r1", at: path).isEmpty)
        XCTAssertNil(try GraphStore.fetchScriptBlock(id: "b1", at: path))
    }

    // MARK: re-extraction — history carries by contents, ids stay fresh

    func testReExtractionCarriesHistoryByContents() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("old", contents: "echo same")], at: path)
        _ = try GraphStore.recordScriptBlockRun(id: "old", exitCode: 0, durationMs: 42, output: "ran", at: path)
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("new", contents: "echo same", safety: "red")], at: path)
        let row = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "new", at: path))
        XCTAssertEqual(row.totalRuns, 1, "identical contents inherit the execution history")
        XCTAssertEqual(row.exit0Runs, 1)
        XCTAssertEqual(row.lastExitCode, 0)
        XCTAssertEqual(row.lastDurationMs, 42)
        XCTAssertEqual(row.lastOutput, "ran")
        XCTAssertEqual(row.safety, "red", "safety is re-earned on the fresh extraction, not carried")
        XCTAssertNil(try GraphStore.fetchScriptBlock(id: "old", at: path), "the old id dies with the replace")
    }

    func testReExtractionWithChangedContentsStartsFresh() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("old", contents: "echo before")], at: path)
        _ = try GraphStore.recordScriptBlockRun(id: "old", exitCode: 3, durationMs: 9, output: "boom", at: path)
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("new", contents: "echo after")], at: path)
        let row = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "new", at: path))
        XCTAssertEqual(row.totalRuns, 0)
        XCTAssertNil(row.lastRunAt)
        XCTAssertNil(row.lastOutput)
    }

    func testReExtractionCarriesHistoryOnlyOnceForDuplicateContents() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("old", contents: "echo dup")], at: path)
        _ = try GraphStore.recordScriptBlockRun(id: "old", exitCode: 0, durationMs: 1, output: "once", at: path)
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("first", contents: "echo dup"), block("second", contents: "echo dup")], at: path)
        let rows = try GraphStore.fetchScriptBlocks(runId: "r1", at: path)
        XCTAssertEqual(rows.map(\.id), ["first", "second"])
        XCTAssertEqual(rows[0].totalRuns, 1)
        XCTAssertEqual(rows[1].totalRuns, 0, "one history is inherited once, not duplicated")
    }

    // MARK: deletions — blocks die with their runs

    func testNodeCascadeDeletesBlocks() throws {
        try node("a")
        try node("b")
        try runLog("r1", node: "a")
        try runLog("r2", node: "b")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        try GraphStore.insertScriptBlocks(runId: "r2", blocks: [block("b2")], at: path)
        try GraphStore.deleteNode(id: "a", at: path)
        XCTAssertTrue(try GraphStore.fetchScriptBlocks(runId: "r1", at: path).isEmpty)
        XCTAssertEqual(try GraphStore.fetchScriptBlocks(runId: "r2", at: path).map(\.id), ["b2"], "the unrelated node's blocks stay")
    }

    func testSingleDeleteDeletesBlocks() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        try GraphStore.deleteRunLog(id: "r1", at: path)
        XCTAssertTrue(try GraphStore.fetchScriptBlocks(runId: "r1", at: path).isEmpty)
    }

    func testThreadDeleteDeletesBlocks() throws {
        try node("a")
        try runLog("r1")
        try runLog("r2", parent: "r1", root: "r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        try GraphStore.insertScriptBlocks(runId: "r2", blocks: [block("b2")], at: path)
        try GraphStore.deleteRunThread(id: "r1", at: path)
        XCTAssertTrue(try GraphStore.fetchScriptBlocks(runId: "r1", at: path).isEmpty)
        XCTAssertTrue(try GraphStore.fetchScriptBlocks(runId: "r2", at: path).isEmpty)
    }

    func testThreadDeleteKeepsUnrelatedThreads() throws {
        try node("a")
        try runLog("r1")
        try runLog("t1")
        try runLog("t2", parent: "t1", root: "t1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        try GraphStore.insertScriptBlocks(runId: "t1", blocks: [block("b-t1")], at: path)
        try GraphStore.insertScriptBlocks(runId: "t2", blocks: [block("b-t2")], at: path)
        try GraphStore.deleteRunThread(id: "r1", at: path)
        XCTAssertTrue(try GraphStore.fetchScriptBlocks(runId: "r1", at: path).isEmpty)
        XCTAssertEqual(try GraphStore.fetchScriptBlocks(runId: "t1", at: path).map(\.id), ["b-t1"])
        XCTAssertEqual(try GraphStore.fetchScriptBlocks(runId: "t2", at: path).map(\.id), ["b-t2"])
    }

    func testPurgeDeletesBlocks() throws {
        try node("a")
        try runLog("old", createdAt: 1)
        try runLog("new", createdAt: 1000)
        try GraphStore.insertScriptBlocks(runId: "old", blocks: [block("b-old")], at: path)
        try GraphStore.insertScriptBlocks(runId: "new", blocks: [block("b-new")], at: path)
        try GraphStore.purgeOldRunLogs(olderThan: 500, at: path)
        XCTAssertTrue(try GraphStore.fetchScriptBlocks(runId: "old", at: path).isEmpty)
        XCTAssertEqual(try GraphStore.fetchScriptBlocks(runId: "new", at: path).map(\.id), ["b-new"])
    }

    func testSqueezeDeletesBlocks() throws {
        try node("a")
        for (id, parent, at) in [("r1", nil as String?, 1.0), ("r2", "r1", 2.0), ("r3", "r2", 3.0)] {
            try GraphStore.insertRunLog(GraphRunLog(
                id: id, nodeId: "a", prompt: "p", status: "success", output: "o", took: 1,
                createdAt: at, completedAt: nil, parentRunId: parent, rootRunId: "r1"
            ), at: path)
            try GraphStore.finishRunSummary(id: id, summary: "s-\(id)", at: path)
        }
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b-r1")], at: path)
        try GraphStore.insertScriptBlocks(runId: "r2", blocks: [block("b-r2")], at: path)
        try GraphStore.insertScriptBlocks(runId: "r3", blocks: [block("b-r3")], at: path)
        let logs = try GraphStore.fetchRunLogs(nodeId: "a", at: path)
        let selection = ["r2", "r3"].compactMap { id in logs.first { $0.id == id } }
        let operation = try GraphStore.markRunSqueezing(ids: ["r2", "r3"], at: path)
        try GraphStore.finishRunSqueeze(
            selection: selection, operation: operation, anchor: "a",
            prompt: "steer", summary: "block", at: path
        )
        XCTAssertTrue(try GraphStore.fetchScriptBlocks(runId: "r2", at: path).isEmpty,
                      "the merged rows' blocks die with the rows")
        XCTAssertTrue(try GraphStore.fetchScriptBlocks(runId: "r3", at: path).isEmpty)
        XCTAssertEqual(try GraphStore.fetchScriptBlocks(runId: "r1", at: path).map(\.id), ["b-r1"],
                       "the untouched row's blocks stay")
    }

    func testSplitRunCopiesStartPlainAndKeepOriginalBlocks() throws {
        try node("a")
        try runLog("r1")
        try runLog("r2", parent: "r1", root: "r1")
        try GraphStore.insertScriptBlocks(runId: "r2", blocks: [block("b1")], at: path)
        let tip = try XCTUnwrap(try GraphStore.fetchRunLogs(nodeId: "a", at: path).first { $0.id == "r2" })
        let fork = try GraphStore.splitRun(prefix: [tip], at: path)
        XCTAssertNil(try GraphStore.fetchScriptBlock(id: fork.id, at: path))
        XCTAssertEqual(try GraphStore.fetchScriptBlocks(runId: "r2", at: path).map(\.id), ["b1"],
                       "the original run's blocks stay with the original")
    }

    // MARK: failure honesty + whole-batch rollback

    func testInsertAfterRunDeletedFailsHonestly() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        try GraphStore.deleteNode(id: "a", at: path)
        XCTAssertThrowsError(try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("orphan")], at: path)) { error in
            XCTAssertEqual(error as? GraphStore.ScriptBlockLedgerError, .runMissing(runId: "r1"))
        }
        XCTAssertNil(try GraphStore.fetchScriptBlock(id: "orphan", at: path))
    }

    func testWholeBatchRollsBackOnDuplicateId() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("survivor")], at: path)
        let dup = block("once")
        XCTAssertThrowsError(try GraphStore.insertScriptBlocks(runId: "r1", blocks: [dup, dup], at: path))
        let rows = try GraphStore.fetchScriptBlocks(runId: "r1", at: path)
        XCTAssertEqual(rows.map(\.id), ["survivor"], "the stale row survives — the whole transaction rolled back")
        XCTAssertNil(try GraphStore.fetchScriptBlock(id: "once", at: path))
    }

    // MARK: counter columns

    func testCounterColumnsDecode() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        let db = try Connection(GraphStore.dbPath(at: path))
        try db.run("UPDATE script_blocks SET total_runs = 3, exit0_runs = 2, non_zero_runs = 1 WHERE id = ?;", "b1")
        let row = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "b1", at: path))
        XCTAssertEqual(row.totalRuns, 3)
        XCTAssertEqual(row.exit0Runs, 2)
        XCTAssertEqual(row.nonZeroRuns, 1)
    }

    // MARK: execution record

    func testRecordRunBumpsCountersAndStoresLatestInfo() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        let updated = try GraphStore.recordScriptBlockRun(id: "b1", exitCode: 0, durationMs: 1234, output: "hello world", at: path)
        XCTAssertEqual(updated.totalRuns, 1)
        XCTAssertEqual(updated.exit0Runs, 1)
        XCTAssertEqual(updated.nonZeroRuns, 0)
        XCTAssertEqual(updated.lastExitCode, 0)
        XCTAssertEqual(updated.lastDurationMs, 1234)
        XCTAssertEqual(updated.lastOutput, "hello world")
        XCTAssertGreaterThan(try XCTUnwrap(updated.lastRunAt), 0)
        let stored = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "b1", at: path))
        XCTAssertEqual(stored.totalRuns, 1)
        XCTAssertEqual(stored.lastExitCode, 0)
        XCTAssertEqual(stored.lastDurationMs, 1234)
        XCTAssertEqual(stored.lastOutput, "hello world")
        XCTAssertGreaterThan(try XCTUnwrap(stored.lastRunAt), 0)
    }

    func testRecordRunTwiceReplacesLatestInfoWithoutLosingCounters() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        _ = try GraphStore.recordScriptBlockRun(id: "b1", exitCode: 0, durationMs: 100, output: "first", at: path)
        let updated = try GraphStore.recordScriptBlockRun(id: "b1", exitCode: 3, durationMs: 42, output: "   \n  ", at: path)
        XCTAssertEqual(updated.totalRuns, 2)
        XCTAssertEqual(updated.exit0Runs, 1)
        XCTAssertEqual(updated.nonZeroRuns, 1)
        XCTAssertEqual(updated.lastExitCode, 3)
        XCTAssertEqual(updated.lastDurationMs, 42)
        XCTAssertNil(updated.lastOutput, "a blank output stores as nil — never a stored empty bubble")
        let stored = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "b1", at: path))
        XCTAssertEqual(stored.totalRuns, 2)
        XCTAssertNil(stored.lastOutput)
    }

    func testRecordRunFillsTheWireFields() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        _ = try GraphStore.recordScriptBlockRun(id: "b1", exitCode: 1, durationMs: 99, output: "boom", at: path)
        let row = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "b1", at: path))
        XCTAssertNotNil(row.lastRunAt)
        XCTAssertNotNil(row.lastExitCode)
        XCTAssertNotNil(row.lastDurationMs)
        XCTAssertNotNil(row.lastOutput)
        XCTAssertEqual(row.lastExitCode, 1)
        XCTAssertEqual(row.lastOutput, "boom")
    }

    func testRecordRunUnknownBlockThrows() throws {
        try node("a")
        try runLog("r1")
        XCTAssertThrowsError(try GraphStore.recordScriptBlockRun(id: "no-such-block", exitCode: 0, durationMs: 1, output: nil, at: path)) {
            XCTAssertEqual($0 as? GraphStore.ScriptBlockLedgerError, .blockMissing(id: "no-such-block"))
        }
    }

    func testRecordRunCapsOutputWithTruncationMarker() throws {
        let overCapExtraChars = 500
        let truncationMarker = "\n…[truncated]"
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        let big = String(repeating: "x", count: GraphStore.scriptBlockOutputMaxChars + overCapExtraChars)
        let updated = try GraphStore.recordScriptBlockRun(id: "b1", exitCode: 0, durationMs: 1, output: big, at: path)
        let stored = try XCTUnwrap(updated.lastOutput)
        XCTAssertTrue(stored.hasSuffix(truncationMarker), "over-cap output is capped and marked — never silently cut")
        XCTAssertLessThanOrEqual(stored.count, GraphStore.scriptBlockOutputMaxChars + truncationMarker.count)
    }

    func testRecordRunAfterBlockDeletedThrows() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        try GraphStore.deleteRunLog(id: "r1", at: path)
        XCTAssertThrowsError(try GraphStore.recordScriptBlockRun(id: "b1", exitCode: 0, durationMs: 1, output: nil, at: path)) {
            XCTAssertEqual($0 as? GraphStore.ScriptBlockLedgerError, .blockMissing(id: "b1"))
        }
    }

    // MARK: legacy DBs — createTables upgrades a copy, never a live instance

    func testCreateTablesCreatesScriptBlocksOnPreFeatureDb() throws {
        let legacy = try legacyPath()
        defer { try? FileManager.default.removeItem(atPath: legacy) }
        let db = try legacyConnection(legacy)
        try db.execute("CREATE TABLE graph_run_logs (id TEXT PRIMARY KEY, node_id TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL, output TEXT, took INTEGER, created_at REAL NOT NULL, completed_at REAL);")
        try db.run("INSERT INTO graph_run_logs (id, node_id, prompt, status, created_at) VALUES ('r1', 'a', 'p', 'success', 1);")
        try GraphStore.createTables(at: legacy)
        XCTAssertTrue(try GraphStore.fetchScriptBlocks(runId: "r1", at: legacy).isEmpty)
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: legacy)
        XCTAssertEqual(try GraphStore.fetchScriptBlocks(runId: "r1", at: legacy).map(\.id), ["b1"])
        XCTAssertTrue(try scriptBlocksIndexExists(at: legacy))
    }

    func testCreateTablesMigratesScriptBlocksWithoutLastColumns() throws {
        let legacy = try legacyPath()
        defer { try? FileManager.default.removeItem(atPath: legacy) }
        let db = try legacyConnection(legacy)
        try seedLegacyRunLogs(db)
        try db.execute("CREATE TABLE script_blocks (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, contents TEXT NOT NULL, type TEXT NOT NULL, safety TEXT, estimate TEXT, syntax_ok INTEGER NOT NULL DEFAULT 0, total_runs INTEGER NOT NULL DEFAULT 0, exit0_runs INTEGER NOT NULL DEFAULT 0, non_zero_runs INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL);")
        try db.run("INSERT INTO script_blocks (id, run_id, contents, type, syntax_ok, total_runs, exit0_runs, non_zero_runs, created_at) VALUES ('b1', 'r1', 'echo old', 'shell-script', 1, 2, 1, 1, 1);")
        try GraphStore.createTables(at: legacy)
        let row = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "b1", at: legacy))
        XCTAssertEqual(row.totalRuns, 2, "migration adds last_* without dropping counters")
        XCTAssertNil(row.lastRunAt)
        XCTAssertNil(row.lastOutput)
        XCTAssertTrue(try scriptBlocksIndexExists(at: legacy))
    }

    func testCreateTablesMigratesScriptBlocksWithOnlySomeLastColumns() throws {
        let legacy = try legacyPath()
        defer { try? FileManager.default.removeItem(atPath: legacy) }
        let db = try legacyConnection(legacy)
        try seedLegacyRunLogs(db)
        try db.execute("CREATE TABLE script_blocks (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, contents TEXT NOT NULL, type TEXT NOT NULL, safety TEXT, estimate TEXT, syntax_ok INTEGER NOT NULL DEFAULT 0, total_runs INTEGER NOT NULL DEFAULT 0, exit0_runs INTEGER NOT NULL DEFAULT 0, non_zero_runs INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL, last_run_at REAL);")
        try db.run("INSERT INTO script_blocks (id, run_id, contents, type, syntax_ok, total_runs, created_at, last_run_at) VALUES ('b1', 'r1', 'echo old', 'shell-script', 1, 1, 1, 5.0);")
        try GraphStore.createTables(at: legacy)
        let row = try XCTUnwrap(try GraphStore.fetchScriptBlock(id: "b1", at: legacy))
        XCTAssertEqual(row.lastRunAt, 5.0, "a column that already exists keeps its value")
        XCTAssertNil(row.lastExitCode)
        XCTAssertNil(row.lastOutput)
    }

    func testCreateTablesIsIdempotentOnMigratedDb() throws {
        try node("a")
        try runLog("r1")
        try GraphStore.insertScriptBlocks(runId: "r1", blocks: [block("b1")], at: path)
        try GraphStore.createTables(at: path)
        try GraphStore.createTables(at: path)
        XCTAssertEqual(try GraphStore.fetchScriptBlocks(runId: "r1", at: path).map(\.id), ["b1"])
        XCTAssertTrue(try scriptBlocksIndexExists(at: path))
    }

    private func legacyPath() throws -> String {
        let legacy = NSTemporaryDirectory() + "openloop-legacy-\(UUID().uuidString)"
        try FileManager.default.createDirectory(atPath: legacy, withIntermediateDirectories: true)
        return legacy
    }

    private func legacyConnection(_ legacy: String) throws -> Connection {
        let dbDir = (GraphStore.dbPath(at: legacy) as NSString).deletingLastPathComponent
        try FileManager.default.createDirectory(atPath: dbDir, withIntermediateDirectories: true)
        return try Connection(GraphStore.dbPath(at: legacy))
    }

    private func seedLegacyRunLogs(_ db: Connection) throws {
        try db.execute("CREATE TABLE graph_run_logs (id TEXT PRIMARY KEY, node_id TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL, output TEXT, took INTEGER, created_at REAL NOT NULL, completed_at REAL);")
        try db.run("INSERT INTO graph_run_logs (id, node_id, prompt, status, created_at) VALUES ('r1', 'a', 'p', 'success', 1);")
    }

    private func scriptBlocksIndexExists(at instancePath: String) throws -> Bool {
        let db = try Connection(GraphStore.dbPath(at: instancePath))
        let count = try db.scalar("SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_script_blocks_run';") as? Int64
        return count == 1
    }
}
