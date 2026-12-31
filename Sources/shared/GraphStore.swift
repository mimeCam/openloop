import Foundation
import SQLite
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif

private let storeLog = PrintLog(module: "graph-store")

private let sqliteBusyTimeout: Double = 3

public struct GraphNode: Sendable {
    public let id: String
    public let parentId: String?
    public let prompt: String
    public let agent: String
    public let status: String
    public let output: String?
    public let took: Int?
    public let mcp: String?
    /// Marker only: this node's MCP endpoint requires an auth key. The key
    /// itself lives in `.openloop/secrets.json5` (SecretStore), keyed by
    /// `mcp` — per machine, never in the committed node file.
    public let mcpRequiresAuth: Bool
    public let summary: String?
    public let name: String?
    public let personas: [String]
    /// Standing assignment ids (see ChainResolver): roots only, dormant once the node gains a parent.
    public let assignedNodeIds: [String]
    public let createdAt: Double
    public let completedAt: Double?
    public let active: Bool

    public init(
        id: String,
        parentId: String?,
        prompt: String,
        agent: String,
        status: String,
        output: String?,
        took: Int?,
        mcp: String?,
        mcpRequiresAuth: Bool = false,
        summary: String? = nil,
        name: String? = nil,
        personas: [String] = [],
        assignedNodeIds: [String] = [],
        createdAt: Double,
        completedAt: Double?,
        active: Bool = true
    ) {
        self.id = id
        self.parentId = parentId
        self.prompt = prompt
        self.agent = agent
        self.status = status
        self.output = output
        self.took = took
        self.mcp = mcp
        self.mcpRequiresAuth = mcpRequiresAuth
        self.summary = summary
        self.name = name
        self.personas = personas
        self.assignedNodeIds = assignedNodeIds
        self.createdAt = createdAt
        self.completedAt = completedAt
        self.active = active
    }
}

public struct GraphRunLog: Sendable, Equatable {
    public let id: String
    public let nodeId: String
    public let prompt: String
    public let status: String
    public let output: String?
    public let took: Int?
    public let createdAt: Double
    public let completedAt: Double?
    public let parentRunId: String?
    public let summary: String?
    public let rootRunId: String?
    /// `#node` reference ids the prompt carried — persisted so a retry re-resolves the same ladder references.
    public let refNodeIds: [String]?
    /// Advisory scope-audit verdict text (nil = never ran / failed / cleared). Execution-state advice about ONE run — never node-file data.
    public let audit: String?
    /// The only non-nil value is "analyzing" (a live audit's marker, swept at boot). Terminal writes always clear it.
    public let auditStatus: String?
    /// nil = plain; otherwise the squeeze operation holding this row (transient, swept at boot).
    public let squeezeOperationId: Int?

    public init(
        id: String,
        nodeId: String,
        prompt: String,
        status: String,
        output: String?,
        took: Int?,
        createdAt: Double,
        completedAt: Double?,
        parentRunId: String? = nil,
        summary: String? = nil,
        rootRunId: String? = nil,
        refNodeIds: [String]? = nil,
        audit: String? = nil,
        auditStatus: String? = nil,
        squeezeOperationId: Int? = nil
    ) {
        self.id = id
        self.nodeId = nodeId
        self.prompt = prompt
        self.status = status
        self.output = output
        self.took = took
        self.createdAt = createdAt
        self.completedAt = completedAt
        self.parentRunId = parentRunId
        self.summary = summary
        self.rootRunId = rootRunId
        self.refNodeIds = refNodeIds
        self.audit = audit
        self.auditStatus = auditStatus
        self.squeezeOperationId = squeezeOperationId
    }
}

public struct GraphMcpEndpoint: Hashable, Sendable {
    public let url: String
    public let auth: String?

    public init(url: String, auth: String?) {
        self.url = url
        self.auth = auth
    }
}

private struct McpConfig: Codable {
    let mcpServers: [String: McpServer]
}

private struct McpServer: Codable {
    // stored (not computed) so "type" rides the wire both ways — encode emits it, decode requires it
    static let httpServerType = "http"
    let type: String
    let url: String
    let headers: [String: String]?

    init(url: String, auth: String?) {
        self.type = Self.httpServerType
        self.url = url
        self.headers = auth.map { ["Authorization": $0] }
    }
}

public struct RunCounts: Sendable {
    public var total: Int
    public var success: Int
    public var failed: Int
    /// Run-log rows currently in "progress" — NOT the node `active` (dormant) flag.
    /// Invariant: total == success + failed + active (GROUP BY counts every status into total).
    public var active: Int

    public init(total: Int = 0, success: Int = 0, failed: Int = 0, active: Int = 0) {
        self.total = total
        self.success = success
        self.failed = failed
        self.active = active
    }
}

public struct GraphStore {

    public static func dbPath(at instancePath: String) -> String {
        FilePath(instancePath)
            .appending(Paths.dataFolderName)
            .appending("logs.db")
            .string
    }

    private struct ConnectStageError: Error, CustomStringConvertible {
        let stage: String
        let underlying: Error
        var description: String { "\(stage): \(GraphStore.describeSqliteError(underlying))" }
    }

    private static func connect(at instancePath: String) throws -> Connection {
        _ = PathIO.createDirectoryIfNotExists(
            atPath: FilePath(instancePath).appending(Paths.dataFolderName).string
        )
        let path = dbPath(at: instancePath)
        let db: Connection
        do {
            db = try Connection(path)
        } catch {
            throw ConnectStageError(stage: "open \(path)", underlying: error)
        }
        db.busyTimeout = sqliteBusyTimeout
        do {
            try db.execute("PRAGMA journal_mode=WAL;")
        } catch {
            throw ConnectStageError(stage: "PRAGMA journal_mode=WAL on \(path)", underlying: error)
        }
        do {
            try db.execute("PRAGMA synchronous=NORMAL;")
        } catch {
            throw ConnectStageError(stage: "PRAGMA synchronous=NORMAL on \(path)", underlying: error)
        }
        return db
    }

    private static func describeSqliteError(_ error: Error) -> String {
        if case let SQLite.Result.error(message, code, _) = error {
            return "\(message) [code \(code) \(sqliteCodeName(code))]"
        }
        if case let SQLite.Result.extendedError(message, extendedCode, _) = error {
            return "\(message) [extended code \(extendedCode) \(sqliteCodeName(extendedCode))]"
        }
        return String(describing: error)
    }

    private static let sqliteResultCodeNames: [Int32: String] = [
        0: "SQLITE_OK", 1: "SQLITE_ERROR", 2: "SQLITE_INTERNAL", 3: "SQLITE_PERM",
        4: "SQLITE_ABORT", 5: "SQLITE_BUSY", 6: "SQLITE_LOCKED", 7: "SQLITE_NOMEM",
        8: "SQLITE_READONLY", 9: "SQLITE_INTERRUPT", 10: "SQLITE_IOERR", 11: "SQLITE_CORRUPT",
        12: "SQLITE_NOTFOUND", 13: "SQLITE_FULL", 14: "SQLITE_CANTOPEN", 15: "SQLITE_PROTOCOL",
        17: "SQLITE_SCHEMA", 18: "SQLITE_TOOBIG", 19: "SQLITE_CONSTRAINT", 20: "SQLITE_MISMATCH",
        21: "SQLITE_MISUSE", 23: "SQLITE_AUTH", 25: "SQLITE_RANGE", 26: "SQLITE_NOTADB",
    ]

    private static func sqliteCodeName(_ code: Int32) -> String {
        sqliteResultCodeNames[code] ?? "SQLITE_CODE_\(code)"
    }

    private static let runLogTableDdl = """
    CREATE TABLE IF NOT EXISTS graph_run_logs (
        id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL,
        output TEXT,
        took INTEGER,
        created_at REAL NOT NULL,
        completed_at REAL,
        root_run_id TEXT
    );
    """

    private static let scriptBlocksTableDdl = """
    CREATE TABLE IF NOT EXISTS script_blocks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        contents TEXT NOT NULL,
        type TEXT NOT NULL,
        safety TEXT,
        estimate TEXT,
        syntax_ok INTEGER NOT NULL DEFAULT 0,
        total_runs INTEGER NOT NULL DEFAULT 0,
        exit0_runs INTEGER NOT NULL DEFAULT 0,
        non_zero_runs INTEGER NOT NULL DEFAULT 0,
        created_at REAL NOT NULL,
        last_run_at REAL,
        last_exit_code INTEGER,
        last_duration_ms INTEGER,
        last_output TEXT
    );
    """

    public static func createTables(at instancePath: String) throws {
        try NodeStore.ensureDir(at: instancePath)
        try createRunLogTables(at: instancePath)
    }

    private static func sqliteMasterHas(_ table: String, _ db: Connection) throws -> Bool {
        guard let n = try db.scalar(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?;", table
        ) as? Int64 else {
            assertionFailure("COUNT(*) always returns one integer row")
            return false
        }
        return n > 0
    }

    private static func createRunLogTables(at instancePath: String) throws {
        let db = try connect(at: instancePath)
        try db.execute(runLogTableDdl)
        try db.run("CREATE INDEX IF NOT EXISTS idx_graph_run_logs_node ON graph_run_logs(node_id);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_graph_run_logs_completed_at ON graph_run_logs(completed_at);")
        migrateRunLogColumns(db)
        try db.run("CREATE INDEX IF NOT EXISTS idx_graph_run_logs_root ON graph_run_logs(root_run_id);")
        try createScriptBlocksTable(db)
        // the session insert writes row + kind marker in ONE transaction — the marker table must exist wherever the run-log tables do
        try db.execute(LogManager.notificationKindsDdl)
    }

    private static func createScriptBlocksTable(_ db: Connection) throws {
        try db.execute(scriptBlocksTableDdl)
        migrateScriptBlockColumns(db)
        try db.run("CREATE INDEX IF NOT EXISTS idx_script_blocks_run ON script_blocks(run_id);")
    }

    private static func migrateScriptBlockColumns(_ db: Connection) {
        for (column, type) in [("last_run_at", "REAL"), ("last_exit_code", "INTEGER"), ("last_duration_ms", "INTEGER"), ("last_output", "TEXT")] {
            _ = try? db.run("ALTER TABLE script_blocks ADD COLUMN \(column) \(type);")
        }
    }

    private static func migrateRunLogColumns(_ db: Connection) {
        // pre-existing columns → ALTER no-ops; the failure is the point
        _ = try? db.run("ALTER TABLE graph_run_logs ADD COLUMN parent_run_id TEXT;")
        _ = try? db.run("ALTER TABLE graph_run_logs ADD COLUMN summary TEXT;")
        _ = try? db.run("ALTER TABLE graph_run_logs ADD COLUMN root_run_id TEXT;")
        _ = try? db.run("ALTER TABLE graph_run_logs ADD COLUMN ref_node_ids TEXT;")
        _ = try? db.run("ALTER TABLE graph_run_logs ADD COLUMN audit TEXT;")
        _ = try? db.run("ALTER TABLE graph_run_logs ADD COLUMN audit_status TEXT;")
        _ = try? db.run("ALTER TABLE graph_run_logs ADD COLUMN squeeze_operation_id INTEGER;")
        backfillRootRunIds(db)
    }

    private static func backfillRootRunIds(_ db: Connection) {
        repairRootRunIds(db)
    }

    // One invariant, two callers (the boot backfill above, and deleteRunLog's
    // splice below): a row whose root is NULL or dangles at a run that no
    // longer exists re-derives it from the parent chain — boot self-heals
    // legacy corruption, delete heals its own splice. Dangling extends the
    // original NULL-only contract without changing any boot outcome.
    private static func repairRootRunIds(_ db: Connection) {
        let ids = repairableRunIds(db)
        guard !ids.isEmpty else { return }
        let parentOf = runParentMap(db)
        for id in ids {
            guard let root = convoRoot(of: id, parentOf: parentOf) else { continue }
            _ = try? db.run("UPDATE graph_run_logs SET root_run_id = ? WHERE id = ?;", root, id)
        }
    }

    private static func repairableRunIds(_ db: Connection) -> [String] {
        let sql = """
        SELECT id FROM graph_run_logs
        WHERE root_run_id IS NULL OR root_run_id NOT IN (SELECT id FROM graph_run_logs);
        """
        guard let statement = try? db.prepare(sql) else { return [] }
        return statement.compactMap { $0[0] as? String }
    }

    // Parent edges among LIVING rows only: a parent_run_id pointing at a
    // deleted run (raw corruption, pre-feature manual deletes) reads as no
    // parent, so convoRoot terminates at the orphan itself, never at a ghost.
    private static func runParentMap(_ db: Connection) -> [String: String] {
        let sql = "SELECT c.id, c.parent_run_id FROM graph_run_logs c JOIN graph_run_logs p ON p.id = c.parent_run_id;"
        guard let statement = try? db.prepare(sql) else { return [:] }
        let pairs = statement.compactMap { row -> (String, String)? in
            guard let id = row[0] as? String, let parent = row[1] as? String else { return nil }
            return (id, parent)
        }
        return Dictionary(uniqueKeysWithValues: pairs)
    }

    private static func convoRoot(of id: String, parentOf: [String: String]) -> String? {
        var seen: Set<String> = []
        var cur = id
        while let parent = parentOf[cur] {
            if !seen.insert(cur).inserted { return nil }
            cur = parent
        }
        return cur
    }

    // MARK: - Node CRUD (facade → NodeStore files)
    // Signatures frozen: api handlers, runner and tests keep compiling as-is.
    // Node metadata lives in `.openloop/nodes/<UUID>.json5` (see NodeStore).

    public static func insertNode(_ node: GraphNode, at instancePath: String) throws {
        try NodeStore.save(node, at: instancePath)
    }

    public static func fetchNodes(at instancePath: String) throws -> [GraphNode] {
        NodeStore.list(at: instancePath)
    }

    public static func updateNode(
        id: String,
        status: String,
        output: String?,
        took: Int?,
        at instancePath: String
    ) throws {
        try NodeStore.mutate(id: id, at: instancePath) { file in
            file.status = status
            file.output = output
            file.took = took
            file.completedAt = Date().timeIntervalSinceReferenceDate
        }
    }

    public static func updatePrompt(
        id: String,
        prompt: String,
        at instancePath: String
    ) throws {
        try NodeStore.mutate(id: id, at: instancePath) { $0.prompt = prompt }
    }

    public static func updateAgent(
        id: String,
        agent: String,
        at instancePath: String
    ) throws {
        try NodeStore.mutate(id: id, at: instancePath) { $0.agent = agent }
    }

    public static func updateSummary(
        id: String,
        summary: String,
        at instancePath: String
    ) throws {
        try NodeStore.mutate(id: id, at: instancePath) { $0.summary = summary }
    }

    public static func updateName(
        id: String,
        name: String?,
        at instancePath: String
    ) throws {
        try NodeStore.mutate(id: id, at: instancePath) { $0.name = name }
    }

    /// Auth keys live per machine in SecretStore keyed by the node's MCP
    /// URL (dedup: one key serves every node on that URL). The node file
    /// keeps only the `mcp_requires_auth` marker. Clearing (`auth` nil/empty)
    /// removes the URL's key and the marker.
    public static func updateMcpAuth(
        id: String,
        auth: String?,
        at instancePath: String
    ) throws {
        guard let node = NodeStore.load(id: id, at: instancePath) else {
            assertionFailure("updateMcpAuth on missing node \(id) — caller must validate existence")
            return
        }
        if let url = node.mcp, url.notEmpty {
            try SecretStore.setSecret(auth, for: url, at: instancePath)
        }
        try NodeStore.mutate(id: id, at: instancePath) { $0.mcpRequiresAuth = (auth?.notEmpty == true) }
    }

    /// How many nodes wait on an MCP key this computer doesn't hold: marker
    /// on (the repo says "this MCP requires a key") and no local secret for
    /// the node's URL — the same pair `mcp_requires_auth`/`mcp_auth_local` the
    /// graph wire exposes per node. Read-only and dir-missing tolerant
    /// (NodeStore.list → []): powers the graph header warning and the
    /// instances-list cell badge without creating anything.
    public static func mcpAuthMissingCount(at instancePath: String) -> Int {
        let secrets = SecretStore.load(at: instancePath)
        func hasLocalKey(_ url: String?) -> Bool {
            url.flatMap { secrets[$0] }?.notEmpty == true
        }
        return NodeStore.list(at: instancePath)
            .filter { $0.mcpRequiresAuth && !hasLocalKey($0.mcp) }
            .count
    }

    public static func updateMcp(
        id: String,
        mcp: String?,
        at instancePath: String
    ) throws {
        try NodeStore.mutate(id: id, at: instancePath) { $0.mcp = mcp }
    }

    public static func updatePersonas(
        id: String,
        personas: [String],
        at instancePath: String
    ) throws {
        try NodeStore.mutate(id: id, at: instancePath) { $0.personas = personas }
    }

    public static func updateStatus(
        id: String,
        status: String,
        at instancePath: String
    ) throws {
        try NodeStore.mutate(id: id, at: instancePath) { $0.status = status }
    }

    public static func finishSummary(
        id: String,
        summary: String?,
        at instancePath: String
    ) throws {
        try NodeStore.mutate(id: id, at: instancePath) { file in
            file.summary = summary
            file.status = summary == nil ? "answered" : "success"
        }
    }

    public static func updateParent(
        id: String,
        parent: String?,
        at instancePath: String
    ) throws {
        try NodeStore.mutate(id: id, at: instancePath) { $0.parentId = parent }
    }

    public static func chain(of node: GraphNode, in nodes: [GraphNode]) -> [GraphNode] {
        var lineage: [GraphNode] = []
        var current: GraphNode? = node
        while let c = current {
            if c.active { lineage.append(c) }
            current = nodes.first { $0.id == c.parentId }
        }
        return lineage.reversed()
    }

    public static func updateActive(id: String, active: Bool, at instancePath: String) throws {
        try NodeStore.mutate(id: id, at: instancePath) { $0.active = active }
    }

    public static func subtreeIds(of node: GraphNode, in nodes: [GraphNode]) -> Set<String> {
        var children: [String: [String]] = [:]
        // roots (nil parent) start no children-map entry — the map keys are real parents only
        for n in nodes { if let parent = n.parentId { children[parent, default: []].append(n.id) } }
        var seen: Set<String> = [node.id]
        var queue = [node.id]
        while let id = queue.popLast() {
            for child in children[id] ?? [] where !seen.contains(child) {
                seen.insert(child)
                queue.append(child)
            }
        }
        return seen
    }

    // Delete semantics preserved from the SQL era: single delete bridges
    // children to the deleted node's parent; subtree delete removes all.
    // Files are removed children-first (deepest first), so an interrupted
    // delete leaves orphans the frontend already tolerates — never a parent
    // whose subtree half-exists. Run-log cleanup stays one sqlite transaction.
    public static func deleteNode(id: String, at instancePath: String) throws {
        try bridgeChildren(of: id, at: instancePath)
        try NodeStore.delete(id: id, at: instancePath)
        try deleteRunLogs(underNodeIds: [id], at: instancePath)
    }

    public static func deleteNodes(ids: Set<String>, at instancePath: String) throws {
        for id in deepestFirst(ids, at: instancePath) {
            try NodeStore.delete(id: id, at: instancePath)
        }
        try deleteRunLogs(underNodeIds: ids, at: instancePath)
    }

    private static func bridgeChildren(of id: String, at instancePath: String) throws {
        guard let gone = NodeStore.load(id: id, at: instancePath) else { return }
        for child in NodeStore.list(at: instancePath) where child.parentId == id {
            try NodeStore.mutate(id: child.id, at: instancePath) { $0.parentId = gone.parentId }
        }
    }

    // Takes NODE ids (cascade companion to deleteNode/deleteNodes): removes
    // every run-log row anchored at those nodes — a run thread is never left
    // dangling under a node that no longer exists. Blocks die with their runs.
    private static func deleteRunLogs(underNodeIds ids: Set<String>, at instancePath: String) throws {
        let db = try connect(at: instancePath)
        try db.transaction {
            let runIds = try runIdsForNodeIds(ids, db)
            for id in ids { try db.run("DELETE FROM graph_run_logs WHERE node_id = ?;", id) }
            dropScriptBlockRows(db, runIds: Array(runIds))
        }
    }

    private static func runIdsForNodeIds(_ ids: Set<String>, _ db: Connection) throws -> Set<String> {
        assert(ids.allSatisfy { $0.notEmpty }, "run ids are collected for non-empty node ids")
        var runIds = Set<String>()
        for id in ids {
            for row in try db.prepare("SELECT id FROM graph_run_logs WHERE node_id = ?;", id) {
                guard let runId = row[0] as? String else {
                    assertionFailure("graph_run_logs.id is TEXT, got \(String(describing: row[0]))")
                    continue
                }
                runIds.insert(runId)
            }
        }
        return runIds
    }

    public static func runLog(id: String, at instancePath: String) throws -> GraphRunLog? {
        let db = try connect(at: instancePath)
        let sql = "SELECT \(runLogColumns) FROM graph_run_logs WHERE id = ?;"
        return try db.prepare(sql, id).compactMap(toRunLog).first
    }

    // The "delete a turn" contract, node and session threads alike: one row splices out in ONE transaction, no "has children" guard — deleting a parent is the feature.
    public static func deleteRunLog(id: String, at instancePath: String) throws {
        let db = try connect(at: instancePath)
        try db.transaction {
            try bridgeRunChildren(of: id, db)
            try db.run("DELETE FROM graph_run_logs WHERE id = ?;", id)
            dropRunMarkerRows(db, runId: id)
            dropScriptBlockRows(db, runIds: [id])
            repairRootRunIds(db)
        }
    }

    // `next` reparents to `deleted.parent` — the splice that lets a
    // follow-up turn survive the deletion of the turn it answered. Must run
    // BEFORE the row dies: the subselect reads the deleted run's parent.
    private static func bridgeRunChildren(of id: String, _ db: Connection) throws {
        let sql = """
        UPDATE graph_run_logs
        SET parent_run_id = (SELECT parent_run_id FROM graph_run_logs WHERE id = ?)
        WHERE parent_run_id = ?;
        """
        try db.run(sql, id, id)
    }

    // Hygiene, not correctness: the notification LIST derives from rows (a
    // deleted run's notification vanishes with its row), but the kind marker
    // and read rows would linger forever. notification_reads may not exist
    // on graph-only instances — that failure must not fail the delete.
    private static func dropRunMarkerRows(_ db: Connection, runId: String) {
        // notification_reads may not exist on graph-only instances — see comment above
        _ = try? db.run("DELETE FROM notification_kinds WHERE run_id = ?;", runId)
        _ = try? db.run("DELETE FROM notification_reads WHERE ref_id = ?;", runId)
    }

    private static func dropScriptBlockRows(_ db: Connection, runIds: [String]) {
        assert(runIds.allSatisfy { $0.notEmpty }, "blocks die by run id, never by an empty id")
        for runId in Set(runIds) {
            _ = try? db.run("DELETE FROM script_blocks WHERE run_id = ?;", runId)
        }
    }

    // MARK: - Blocks (extraction ledger)

    public struct ScriptBlockRecord: Sendable, Equatable {
        public let id: String
        public let runId: String
        public let contents: String
        public let type: ScriptBlock.Kind
        public let safety: String?
        public let estimate: String?
        public let syntaxOk: Bool
        public let totalRuns: Int
        public let exit0Runs: Int
        public let nonZeroRuns: Int
        public let createdAt: Double
        public let lastRunAt: Double?
        public let lastExitCode: Int?
        public let lastDurationMs: Int?
        public let lastOutput: String?

        public init(
            id: String, runId: String, contents: String, type: ScriptBlock.Kind,
            safety: String?, estimate: String?, syntaxOk: Bool,
            totalRuns: Int = 0, exit0Runs: Int = 0, nonZeroRuns: Int = 0,
            createdAt: Double = Date().timeIntervalSinceReferenceDate,
            lastRunAt: Double? = nil, lastExitCode: Int? = nil,
            lastDurationMs: Int? = nil, lastOutput: String? = nil
        ) {
            Self.assertLedgerRecord(id: id, runId: runId, contents: contents, type: type, safety: safety, estimate: estimate, totalRuns: totalRuns, exit0Runs: exit0Runs, nonZeroRuns: nonZeroRuns, lastDurationMs: lastDurationMs)
            self.id = id
            self.runId = runId
            self.contents = contents
            self.type = type
            self.safety = safety
            self.estimate = estimate
            self.syntaxOk = syntaxOk
            self.totalRuns = totalRuns
            self.exit0Runs = exit0Runs
            self.nonZeroRuns = nonZeroRuns
            self.createdAt = createdAt
            self.lastRunAt = lastRunAt
            self.lastExitCode = lastExitCode
            self.lastDurationMs = lastDurationMs
            self.lastOutput = lastOutput
        }

        private static func assertLedgerRecord(id: String, runId: String, contents: String, type: ScriptBlock.Kind, safety: String?, estimate: String?, totalRuns: Int, exit0Runs: Int, nonZeroRuns: Int, lastDurationMs: Int?) {
            assert(id.notEmpty && runId.notEmpty && contents.trimmingCharacters(in: .whitespacesAndNewlines).notEmpty, "a ledger record carries id, run id and verbatim contents")
            assert(totalRuns >= 0 && exit0Runs >= 0 && nonZeroRuns >= 0, "ledger counters are non-negative")
            assert(type != .text || (safety == nil && estimate == nil), "a text ledger record carries no safety or estimate")
            if let lastDurationMs { assert(lastDurationMs >= 0, "ledger lastDurationMs is non-negative") }
        }
    }

    public enum ScriptBlockLedgerError: Error, Equatable {
        case runMissing(runId: String)
        case blockMissing(id: String)
    }

    public static let scriptBlockOutputMaxChars = 8192
    private static let scriptBlockOutputTruncationMarker = "\n…[truncated]"
    private static let scriptBlockFreshCounter = 0
    private static let scriptBlockSyntaxOkStored = 1
    private static let scriptBlockSyntaxNotOkStored = 0
    private static let scriptBlockHistoryKeySeparator = "\u{1F}"

    private static func capScriptBlockOutput(_ output: String?) -> String? {
        guard let raw = output?.trimmingCharacters(in: .whitespacesAndNewlines), raw.notEmpty else { return nil }
        guard raw.count > scriptBlockOutputMaxChars else { return raw }
        return String(raw.prefix(scriptBlockOutputMaxChars)) + scriptBlockOutputTruncationMarker
    }

    public static func insertScriptBlocks(runId: String, blocks: [ScriptBlock], at instancePath: String) throws {
        assert(runId.notEmpty, "the ledger write belongs to a run")
        let db = try connect(at: instancePath)
        try db.transaction { try replaceScriptBlocks(db, runId: runId, blocks: blocks) }
    }

    /// A fresh batch replaces the previous one inside ONE transaction: the delete and the insert land together or not at all.
    private static func replaceScriptBlocks(_ db: Connection, runId: String, blocks: [ScriptBlock]) throws {
        assert(runId.notEmpty, "replace belongs to a run")
        try requireRunExists(db, runId)
        let history = historyByContents(try previousScriptBlocks(db, runId: runId))
        try db.run("DELETE FROM script_blocks WHERE run_id = ?;", runId)
        try insertBlocks(db, runId: runId, blocks: blocks, history: history, createdAt: Date().timeIntervalSinceReferenceDate)
    }

    private static func requireRunExists(_ db: Connection, _ runId: String) throws {
        assert(runId.notEmpty, "the run-existence guard needs a run id")
        guard let exists = try db.scalar("SELECT COUNT(*) FROM graph_run_logs WHERE id = ?;", runId) as? Int64 else {
            assertionFailure("COUNT(*) always returns one integer row")
            throw ScriptBlockLedgerError.runMissing(runId: runId)
        }
        guard exists > 0 else { throw ScriptBlockLedgerError.runMissing(runId: runId) }
    }

    private static func previousScriptBlocks(_ db: Connection, runId: String) throws -> [ScriptBlockRecord] {
        assert(runId.notEmpty, "previous blocks belong to a run")
        return try db.prepare(
            "SELECT \(scriptBlockColumns) FROM script_blocks WHERE run_id = ? ORDER BY rowid ASC;", runId
        ).compactMap(toScriptBlockRecord)
    }

    private static func historyByContents(_ rows: [ScriptBlockRecord]) -> [String: ScriptBlockRecord] {
        Dictionary(rows.map { (historyKey($0), $0) }, uniquingKeysWith: { first, _ in first })
    }

    private static func historyKey(_ record: ScriptBlockRecord) -> String {
        historyKey(contents: record.contents, type: record.type)
    }

    private static func historyKey(contents: String, type: ScriptBlock.Kind) -> String {
        contents + scriptBlockHistoryKeySeparator + type.rawValue
    }

    private static func insertBlocks(_ db: Connection, runId: String, blocks: [ScriptBlock], history: [String: ScriptBlockRecord], createdAt: Double) throws {
        assert(runId.notEmpty && createdAt > 0, "ledger rows belong to a run, stamped in reference-date time")
        var history = history
        for block in blocks { try insertBlock(db, block, runId: runId, history: &history, createdAt: createdAt) }
    }

    private static func assertInsertableBlock(_ block: ScriptBlock) {
        assert(block.id.notEmpty, "a ledger row needs the minted block id")
        assert(block.contents.trimmingCharacters(in: .whitespacesAndNewlines).notEmpty, "a ledger row carries verbatim contents")
    }

    private static func insertBlock(_ db: Connection, _ block: ScriptBlock, runId: String, history: inout [String: ScriptBlockRecord], createdAt: Double) throws {
        assert(runId.notEmpty && createdAt > 0, "ledger rows belong to a run, stamped in reference-date time")
        assertInsertableBlock(block)
        let prior = history.removeValue(forKey: historyKey(contents: block.contents, type: block.type))
        try db.run(
            "INSERT INTO script_blocks (id, run_id, contents, type, safety, estimate, syntax_ok, created_at, total_runs, exit0_runs, non_zero_runs, last_run_at, last_exit_code, last_duration_ms, last_output) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);",
            block.id, runId, block.contents, block.type.rawValue, block.safety, block.estimate, block.syntaxOk ? scriptBlockSyntaxOkStored : scriptBlockSyntaxNotOkStored, createdAt,
            carriedCounter(prior, \.totalRuns), carriedCounter(prior, \.exit0Runs), carriedCounter(prior, \.nonZeroRuns),
            prior?.lastRunAt, prior?.lastExitCode, prior?.lastDurationMs, prior?.lastOutput
        )
    }

    private static func carriedCounter(_ prior: ScriptBlockRecord?, _ keyPath: KeyPath<ScriptBlockRecord, Int>) -> Int {
        guard let prior else { return scriptBlockFreshCounter }
        return prior[keyPath: keyPath]
    }

    public static func fetchScriptBlock(id: String, at instancePath: String) throws -> ScriptBlockRecord? {
        assert(id.notEmpty, "a ledger fetch needs a block id")
        return try scriptBlockRow(id: id, in: connect(at: instancePath))
    }

    private static func scriptBlockRow(id: String, in db: Connection) throws -> ScriptBlockRecord? {
        assert(id.notEmpty, "a ledger fetch needs a block id")
        return try db.prepare(
            "SELECT \(scriptBlockColumns) FROM script_blocks WHERE id = ?;", id
        ).compactMap(toScriptBlockRecord).first
    }

    private static func requireScriptBlockRow(id: String, in db: Connection) throws -> ScriptBlockRecord {
        assert(id.notEmpty, "a required ledger row needs a block id")
        guard let row = try scriptBlockRow(id: id, in: db) else { throw ScriptBlockLedgerError.blockMissing(id: id) }
        return row
    }

    public static func recordScriptBlockRun(id: String, exitCode: Int, durationMs: Int, output: String?, at instancePath: String) throws -> ScriptBlockRecord {
        assert(id.notEmpty, "a completed run belongs to a block")
        assert(durationMs >= 0, "a completed run carries a non-negative duration")
        let db = try connect(at: instancePath)
        let bump = scriptBlockRunBump(try requireScriptBlockRow(id: id, in: db), exitCode: exitCode, durationMs: durationMs, output: output)
        try updateScriptBlockRun(db, id: id, bump)
        return try requireScriptBlockRow(id: id, in: db)
    }

    private struct ScriptBlockRunBump {
        let exitCode: Int
        let totalRuns: Int
        let exit0Runs: Int
        let nonZeroRuns: Int
        let lastRunAt: Double
        let lastDurationMs: Int
        let lastOutput: String?
    }

    private static func scriptBlockRunBump(_ row: ScriptBlockRecord, exitCode: Int, durationMs: Int, output: String?) -> ScriptBlockRunBump {
        assert(row.totalRuns >= 0 && row.exit0Runs >= 0 && row.nonZeroRuns >= 0, "a bump starts from non-negative counters")
        assert(durationMs >= 0, "a bump carries a non-negative duration")
        return ScriptBlockRunBump(
            exitCode: exitCode,
            totalRuns: row.totalRuns + 1,
            exit0Runs: row.exit0Runs + (exitCode == 0 ? 1 : 0),
            nonZeroRuns: row.nonZeroRuns + (exitCode == 0 ? 0 : 1),
            lastRunAt: Date().timeIntervalSinceReferenceDate,
            lastDurationMs: durationMs,
            lastOutput: capScriptBlockOutput(output)
        )
    }

    private static func updateScriptBlockRun(_ db: Connection, id: String, _ bump: ScriptBlockRunBump) throws {
        assert(id.notEmpty && bump.lastDurationMs >= 0, "a terminal write belongs to a block, with a non-negative duration")
        assert(bump.totalRuns >= 0 && bump.exit0Runs >= 0 && bump.nonZeroRuns >= 0, "a terminal write carries non-negative counters")
        try db.transaction {
            try db.run(
                "UPDATE script_blocks SET total_runs = ?, exit0_runs = ?, non_zero_runs = ?, last_run_at = ?, last_exit_code = ?, last_duration_ms = ?, last_output = ? WHERE id = ?;",
                bump.totalRuns, bump.exit0Runs, bump.nonZeroRuns, bump.lastRunAt, bump.exitCode, bump.lastDurationMs, bump.lastOutput, id
            )
        }
    }

    public static func fetchScriptBlocks(runId: String, at instancePath: String) throws -> [ScriptBlockRecord] {
        assert(runId.notEmpty, "a ledger fetch needs a run id")
        let db = try connect(at: instancePath)
        return try db.prepare(
            "SELECT \(scriptBlockColumns) FROM script_blocks WHERE run_id = ? ORDER BY rowid ASC;", runId
        ).compactMap(toScriptBlockRecord)
    }

    private static let scriptBlockColumns = "id, run_id, contents, type, safety, estimate, syntax_ok, total_runs, exit0_runs, non_zero_runs, created_at, last_run_at, last_exit_code, last_duration_ms, last_output"
    private static let scriptBlockColumnCount = scriptBlockColumns.split(separator: ",").count

    private enum ScriptBlockColumn {
        static let id = 0
        static let runId = 1
        static let contents = 2
        static let type = 3
        static let safety = 4
        static let estimate = 5
        static let syntaxOk = 6
        static let totalRuns = 7
        static let exit0Runs = 8
        static let nonZeroRuns = 9
        static let createdAt = 10
        static let lastRunAt = 11
        static let lastExitCode = 12
        static let lastDurationMs = 13
        static let lastOutput = 14
    }

    private static func toScriptBlockRecord(_ row: [Binding?]) -> ScriptBlockRecord? {
        assert(row.count == scriptBlockColumnCount, "a ledger row matches scriptBlockColumns order")
        guard let required = scriptBlockRequired(row) else { return nil }
        return scriptBlockRecord(required: required, row: row)
    }

    private static func scriptBlockRecord(required: (id: String, runId: String, contents: String, type: ScriptBlock.Kind, createdAt: Double), row: [Binding?]) -> ScriptBlockRecord {
        ScriptBlockRecord(
            id: required.id, runId: required.runId, contents: required.contents, type: required.type,
            safety: row[ScriptBlockColumn.safety] as? String, estimate: row[ScriptBlockColumn.estimate] as? String, syntaxOk: scriptBlockSyntaxOk(row[ScriptBlockColumn.syntaxOk]),
            totalRuns: scriptBlockIntAt(row, ScriptBlockColumn.totalRuns), exit0Runs: scriptBlockIntAt(row, ScriptBlockColumn.exit0Runs), nonZeroRuns: scriptBlockIntAt(row, ScriptBlockColumn.nonZeroRuns),
            createdAt: required.createdAt,
            lastRunAt: row[ScriptBlockColumn.lastRunAt] as? Double, lastExitCode: scriptBlockOptionalIntAt(row, ScriptBlockColumn.lastExitCode), lastDurationMs: scriptBlockOptionalIntAt(row, ScriptBlockColumn.lastDurationMs), lastOutput: row[ScriptBlockColumn.lastOutput] as? String
        )
    }

    private static func scriptBlockRequired(_ row: [Binding?]) -> (id: String, runId: String, contents: String, type: ScriptBlock.Kind, createdAt: Double)? {
        assert(row.indices.contains(ScriptBlockColumn.createdAt), "a ledger row matches scriptBlockColumns order")
        guard let id = row[ScriptBlockColumn.id] as? String, let runId = row[ScriptBlockColumn.runId] as? String,
              let contents = row[ScriptBlockColumn.contents] as? String, let type = (row[ScriptBlockColumn.type] as? String).flatMap(ScriptBlock.Kind.init(rawValue:)),
              let createdAt = row[ScriptBlockColumn.createdAt] as? Double else {
            assertionFailure("corrupt script_blocks row: \(String(describing: row[ScriptBlockColumn.id]))")
            return nil
        }
        return (id, runId, contents, type, createdAt)
    }

    private static func scriptBlockSyntaxOk(_ value: Binding?) -> Bool {
        guard let raw = value as? Int64 else {
            assertionFailure("script_blocks.syntax_ok is NOT NULL INTEGER, got \(String(describing: value))")
            return false
        }
        return raw != 0
    }

    private static func scriptBlockIntAt(_ row: [Binding?], _ index: Int) -> Int {
        assert(row.indices.contains(index), "a ledger counter index matches scriptBlockColumns order")
        guard let raw = row[index] as? Int64 else {
            assertionFailure("script_blocks counter at \(index) is NOT NULL INTEGER, got \(String(describing: row[index]))")
            return 0
        }
        return Int(raw)
    }

    private static func scriptBlockOptionalIntAt(_ row: [Binding?], _ index: Int) -> Int? {
        assert(row.indices.contains(index), "a ledger optional index matches scriptBlockColumns order")
        guard let raw = row[index] as? Int64 else {
            if row[index] != nil { assertionFailure("script_blocks optional counter at \(index) is INTEGER or NULL, got \(String(describing: row[index]))") }
            return nil
        }
        return Int(raw)
    }

    // The "delete a full RUN" contract (the runs-list delete): the thread
    // root AND every row of its thread go together — the conversation twin
    // of deleteNodes' subtree cascade. Ids are collected BEFORE the delete
    // (marker/read hygiene for each); repairRootRunIds stays the safety net
    // for any stray row still pointing into the dead thread.
    public static func deleteRunThread(id: String, at instancePath: String) throws {
        let db = try connect(at: instancePath)
        try db.transaction {
            let ids = threadRunIds(id, db)
            try db.run("DELETE FROM graph_run_logs WHERE id = ? OR root_run_id = ?;", id, id)
            for runId in ids { dropRunMarkerRows(db, runId: runId) }
            dropScriptBlockRows(db, runIds: ids)
            repairRootRunIds(db)
        }
    }

    private static func threadRunIds(_ rootId: String, _ db: Connection) -> [String] {
        let sql = "SELECT id FROM graph_run_logs WHERE id = ? OR root_run_id = ?;"
        guard let rows = try? db.prepare(sql, rootId, rootId) else { return [] }
        return rows.compactMap { $0[0] as? String }
    }

    public static func purgeOldRunLogs(olderThan cutoff: Double, at instancePath: String) throws {
        let db = try connect(at: instancePath)
        guard try sqliteMasterHas("graph_run_logs", db) else { return }
        let ids = try oldRunIds(cutoff, db)
        try db.transaction {
            try db.run("DELETE FROM graph_run_logs WHERE created_at < ?;", cutoff)
            for runId in ids { dropRunMarkerRows(db, runId: runId) }
            dropScriptBlockRows(db, runIds: ids)
            repairRootRunIds(db)
        }
    }

    private static func deepestFirst(_ ids: Set<String>, at instancePath: String) -> [String] {
        let parentOf = NodeStore.list(at: instancePath)
            .reduce(into: [:]) { $0[$1.id] = $1.parentId }
        return ids.sorted { (depth(of: $0, parentOf: parentOf), $1) > (depth(of: $1, parentOf: parentOf), $0) }
    }

    // Cycle-safe hop count up the parent chain (0 = root).
    private static func depth(of id: String, parentOf: [String: String?]) -> Int {
        var hops = 0
        var seen: Set<String> = []
        var cur: String? = id
        while let c = cur, seen.insert(c).inserted, let p = parentOf[c] ?? nil {
            cur = p
            hops += 1
        }
        return hops
    }

    public struct PersonaContext {
        public let texts: [String]
        public let mcps: Set<GraphMcpEndpoint>

        public init(texts: [String], mcps: Set<GraphMcpEndpoint>) {
            self.texts = texts
            self.mcps = mcps
        }

        public static let empty = PersonaContext(texts: [], mcps: [])
    }

    public static func personaContext(
        personaId: String,
        at instancePath: String,
        globalRoot: FilePath = Paths.globalShareRoot
    ) throws -> PersonaContext {
        let nodes = try fetchNodes(at: instancePath)
        let chains = longestAssignedChains(personaId: personaId, nodes: nodes)
        var resolver = ChainResolver(globalRoot: globalRoot)
        var texts: [String] = []
        var sets: [Set<GraphMcpEndpoint>] = []
        for chain in chains {
            guard let holder = chain.last else { continue }
            // persona chains resolve through the SAME resolver a node RUN uses
            let resolved = resolver.resolve(node: holder, at: instancePath)
            texts.append(chainText(resolved.nodes))
            sets += resolved.mcpEndpointSets()
        }
        return PersonaContext(texts: texts, mcps: nearestWinsMcpUnion(sets))
    }

    public static func chainText(_ chain: [GraphNode]) -> String {
        chain.compactMap(\.summary).joined(separator: "\n\n---\n\n")
    }

    /// The multi-block fence every joiner uses — and squeeze's merge output splits on the same seam.
    public static let summaryFence = "\n\n---\n\n"

    /// chainText's join rule lifted to multi-chain joins: non-empty blocks fenced by `---`, empties dropped.
    public static func joinedText(_ texts: [String]) -> String {
        texts.filter(\.notEmpty).joined(separator: summaryFence)
    }

    /// One persona's context across the WHOLE lookup ladder: texts in ladder order, MCPs nearest-wins by URL.
    public static func personaContextAcrossLadder(
        personaId: String,
        from dir: FilePath,
        globalRoot: FilePath = Paths.globalShareRoot
    ) throws -> PersonaContext {
        var texts: [String] = []
        var perDir: [Set<GraphMcpEndpoint>] = []
        for folder in Paths.contextLookupDirs(from: dir, globalRoot: globalRoot)
        where PathIO.isDirectoryExistent(atPath: NodeStore.nodesDir(at: folder.string).string) {
            let ctx = try personaContext(personaId: personaId, at: folder.string, globalRoot: globalRoot)
            texts += ctx.texts
            perDir.append(ctx.mcps)
        }
        return PersonaContext(texts: texts, mcps: nearestWinsMcpUnion(perDir))
    }

    public static func updateAssignedNodeIds(
        id: String,
        assignedNodeIds: [String],
        at instancePath: String
    ) throws {
        try NodeStore.mutate(id: id, at: instancePath) { $0.assignedNodeIds = assignedNodeIds }
    }

    // MARK: - Assignments (the ladder resolver)
    // Standing, READ-ONLY input: nothing is ever written to the folder an assigned node lives in.

    /// One folder's contribution to a resolved chain; the segment's MCP auth reads THAT folder's secrets store.
    public struct ChainSegment: Sendable {
        public let nodes: [GraphNode]
        public let instance: String

        fileprivate init(nodes: [GraphNode], instance: String) {   // built only by ChainResolver (this file)
            self.nodes = nodes
            self.instance = instance
        }
    }

    /// A root's fully resolved chain: own active line + every assignment segment, oldest first, id-deduped first-wins.
    public struct ResolvedChain: Sendable {
        /// The root's own active line, oldest first.
        public let own: [GraphNode]
        /// Assignment segments in resolved order (the own line is NOT among them).
        public let segments: [ChainSegment]
        /// The instance the root's own line lives in.
        public let ownInstance: String

        fileprivate init(own: [GraphNode], segments: [ChainSegment], ownInstance: String) {   // built only by ChainResolver (this file)
            self.own = own
            self.segments = segments
            self.ownInstance = ownInstance
        }

        /// Resolved order: assignment segments first, then the own line — oldest material first.
        public var nodes: [GraphNode] { segments.flatMap(\.nodes) + own }

        /// Per-folder endpoint sets, own line first — feed to `nearestWinsMcpUnion`.
        public func mcpEndpointSets() -> [Set<GraphMcpEndpoint>] {
            [chainMcpEndpoints(own, at: ownInstance)]
                + segments.map { chainMcpEndpoints($0.nodes, at: $0.instance) }
        }

        /// Count-only twin for the ladder wire (`chain_mcp_count`); never reads a secrets store.
        public func mcpUrlCount() -> Int {
            chainMcpUrls(nodes).count
        }
    }

    /// HOLDER = a root (dormant otherwise); TARGET = strictly UP the ladder, nearest folder wins; SPLICE = the target's active ancestor line; RECURSION expands the splice root's assignments first; DEDUPE first-wins; cycles cannot close (lookup only goes UP). No summary gate; a dead id logs one line and is skipped.
    public struct ChainResolver: Sendable {
        private let globalRoot: FilePath
        private var nodesByInstance: [String: [GraphNode]] = [:]

        public init(globalRoot: FilePath = Paths.globalShareRoot) {
            self.globalRoot = globalRoot
        }

        /// `node` = ANY member of the line being run: its ancestor line IS the own line, never truncated at the root.
        public mutating func resolve(node: GraphNode, at instancePath: String) -> ResolvedChain {
            assert(nodes(at: instancePath).contains(where: { $0.id == node.id }),
                   "resolve: the node must live in the given instance")
            let own = chain(of: node, in: nodes(at: instancePath))
            var seen = Set(own.map(\.id))
            var expanding = Set<String>()
            var segments: [ChainSegment] = []
            if let liveRoot = own.first {
                expand(liveRoot, at: instancePath, into: &segments, seen: &seen, expanding: &expanding)
            } else {
                expand(node, at: instancePath, into: &segments, seen: &seen, expanding: &expanding)
            }
            return ResolvedChain(own: own, segments: segments, ownInstance: instancePath)
        }

        private mutating func expand(
            _ root: GraphNode,
            at instancePath: String,
            into segments: inout [ChainSegment],
            seen: inout Set<String>,
            expanding: inout Set<String>
        ) {
            // only ROOTS carry assignments — the parent check ignores hand-edited mid-line fields.
            // A parent that is not in the node's own folder (deleted upstream, or a copied node
            // file) does not make it mid-line: the canvas re-roots it, so it keeps root privileges.
            let holder: GraphNode
            if let parent = root.parentId,
               nodes(at: instancePath).contains(where: { $0.id == parent }) {
                guard let drawnRoot = drawnRoot(of: root, at: instancePath) else { return }
                holder = drawnRoot
            } else {
                holder = root
            }
            guard expanding.insert(holder.id).inserted else { return }
            for id in holder.assignedNodeIds where id != holder.id {
                guard let target = find(id, from: instancePath) else {
                    storeLog.warn(
                        "assignment to missing node \(id) skipped (root \(holder.id) at \(instancePath))"
                    )
                    continue
                }
                let line = chain(of: target.node, in: nodes(at: target.instance))
                if let lineRoot = line.first {
                    expand(lineRoot, at: target.instance, into: &segments, seen: &seen, expanding: &expanding)
                }
                let fresh = line.filter { seen.insert($0.id).inserted }
                if fresh.notEmpty {
                    segments.append(ChainSegment(nodes: fresh, instance: target.instance))
                }
            }
        }

        private mutating func drawnRoot(of node: GraphNode, at instancePath: String) -> GraphNode? {
            assert(!node.id.isEmpty, "drawnRoot: node id must not be empty")
            let folder = nodes(at: instancePath)
            // last-wins, not uniqueKeysWithValues — a malformed duplicate must never trap
            let byId = folder.reduce(into: [String: GraphNode]()) { $0[$1.id] = $1 }
            var cur: GraphNode? = node
            var seen = Set<String>()
            while let c = cur, !seen.contains(c.id) { // malformed links must never hang the walk
                seen.insert(c.id)
                guard let parentId = c.parentId else { return c }
                guard let parent = byId[parentId] else { return c }
                cur = parent
            }
            return nil
        }

        /// Nearest-folder-wins id lookup strictly ABOVE the holder's folder.
        private mutating func find(_ id: String, from holderInstance: String) -> (node: GraphNode, instance: String)? {
            for dir in Paths.contextLookupDirs(from: FilePath(holderInstance), globalRoot: globalRoot).dropFirst() {
                if let hit = nodes(at: dir.string).first(where: { $0.id == id }) {
                    return (hit, dir.string)
                }
            }
            return nil
        }

        private mutating func nodes(at instancePath: String) -> [GraphNode] {
            if let cached = nodesByInstance[instancePath] { return cached }
            let list = NodeStore.list(at: instancePath)
            nodesByInstance[instancePath] = list
            return list
        }
    }

    /// The persona channel's rule: GATE on the referenced node's OWN summary (nil = no file), CONTENT = chainText of the resolved chain.
    public static func refContextText(node: GraphNode, chain: [GraphNode]) -> String? {
        guard let summary = node.summary, summary.notEmpty else { return nil }
        return chainText(chain)
    }

    /// Auth is resolved HERE, by URL, from the secrets store OF THE INSTANCE
    /// THE NODES CAME FROM — never stored on the node. Parent-instance
    /// semantics fall out for free: every caller builds its chain from one
    /// dir's node files and passes that same dir, so a node living in
    /// `/prj/root/.openloop/nodes` reads `/prj/root/.openloop/secrets.json5`
    /// while a node in `/prj/root/inner/.openloop` reads its own — the
    /// runner/collectContext and sessionPersonaContext per-dir loops keep
    /// that pairing intact. Marker-less URLs on a machine that happens to
    /// hold their key still get auth: the store is keyed by endpoint, and a
    /// configured endpoint's key applies to every node that calls it.
    public static func chainMcpEndpoints(_ chain: [GraphNode], at instancePath: String) -> Set<GraphMcpEndpoint> {
        let secrets = SecretStore.load(at: instancePath)
        return Set(chain.compactMap { node in
            guard let url = node.mcp, url.notEmpty else { return nil }
            return GraphMcpEndpoint(url: url, auth: secrets[url])
        })
    }

    /// Count-only twin of `chainMcpEndpoints` — a count never reads a secrets store.
    public static func chainMcpUrls(_ chain: [GraphNode]) -> Set<String> {
        Set(chain.compactMap(\.mcp).filter { $0.notEmpty })
    }

    /// URL-deduped union of per-folder endpoint sets, NEAREST FOLDER WINS:
    /// `perDir` must be ordered nearest-first (see
    /// `Paths.contextLookupDirs`), and the first folder to contribute a URL
    /// owns its auth — two folders holding different keys for the same URL
    /// must not surface the loser as a ghost `host-2` server in the run's
    /// mcp config (which plain `formUnion` would keep).
    public static func nearestWinsMcpUnion(
        _ perDir: [Set<GraphMcpEndpoint>]
    ) -> Set<GraphMcpEndpoint> {
        var byUrl: [String: GraphMcpEndpoint] = [:]
        for set in perDir {
            for endpoint in set where byUrl[endpoint.url] == nil {
                byUrl[endpoint.url] = endpoint
            }
        }
        return Set(byUrl.values)
    }

    public static let containerCtxDir = "/context"

    public static func contextRunDir(_ runId: String) -> FilePath {
        Paths.tmpRoot.appending("graph-runs").appending(runId)
    }

    public static func deleteContextRunDir(_ id: String) {
        _ = PathIO.deleteDirectoryAndItsContents(atPath: contextRunDir(id).string)
    }

    private static let staleArtifactsMaxAge: TimeInterval = 24 * 3600

    public static func sweepStaleRunArtifacts() {
        sweepStaleRunArtifacts(maxAge: staleArtifactsMaxAge)
    }

    public static func sweepStaleRunArtifacts(maxAge: TimeInterval) {
        let tmp = Paths.tmpRoot
        sweepStaleEntries(in: tmp.appending("graph-runs").string, maxAge: maxAge)
        sweepStaleEntries(in: tmp.appending("graph-mcp").string, maxAge: maxAge)
    }

    private static func sweepStaleEntries(in dir: String, maxAge: TimeInterval) {
        let cutoff = Date().addingTimeInterval(-maxAge)
        for entry in (try? PathIO.contentsOfDirectory(atPath: dir)) ?? [] {
            let path = (dir as NSString).appendingPathComponent(entry)
            if let mtime = PathIO.modificationDate(atPath: path), mtime < cutoff {
                _ = PathIO.deleteDirectoryAndItsContents(atPath: path)
            }
        }
    }

    public static func mcpConfigPath(_ runId: String) -> FilePath {
        Paths.tmpRoot.appending("graph-mcp").appending(runId + ".json")
    }

    public static func writeMcpConfig(_ endpoints: Set<GraphMcpEndpoint>, runId: String) -> String? {
        guard !endpoints.isEmpty, let json = encodeMcpConfig(endpoints) else { return nil }
        let file = mcpConfigPath(runId)
        _ = PathIO.createDirectoryIfNotExists(atPath: file.removingLastComponent().string)
        do {
            try json.write(toFile: file.string, atomically: true, encoding: .utf8)
            return file.string
        } catch {
            assertionFailure("\(error)")
            return nil
        }
    }

    public static func encodeMcpConfig(_ endpoints: Set<GraphMcpEndpoint>) -> String? {
        var used = Set<String>()
        var servers = [String: McpServer]()
        for endpoint in endpoints {
            let name = uniqueServerName(for: endpoint.url, used: used)
            used.insert(name)
            servers[name] = McpServer(url: endpoint.url, auth: endpoint.auth)
        }
        let data = try? JSONEncoder().encode(McpConfig(mcpServers: servers))
        return data.flatMap { String(data: $0, encoding: .utf8) }
    }

    private static func uniqueServerName(for url: String, used: Set<String>) -> String {
        let host = URL(string: url)?.host ?? url
        let base = String(host.split(separator: ".").first ?? Substring(host))
        guard used.contains(base) else { return base }
        var i = 2
        while used.contains("\(base)-\(i)") { i += 1 }
        return "\(base)-\(i)"
    }

    public static func writeContextFile(_ text: String, in dir: FilePath, fileName: String? = nil) throws -> FilePath {
        let file = dir.appending(fileName ?? UUID().uuidString + ".md")
        try text.write(toFile: file.string, atomically: true, encoding: .utf8)
        return file
    }

    private static func longestAssignedChains(personaId: String, nodes: [GraphNode]) -> [[GraphNode]] {
        let matched = assignedWithSummary(personaId: personaId, nodes: nodes)
        return matched
            .filter { node in !matched.contains { isAncestor(node, of: $0, nodes: nodes) } }
            .map { chain(of: $0, in: nodes) }
    }

    private static func assignedWithSummary(personaId: String, nodes: [GraphNode]) -> [GraphNode] {
        nodes.filter { $0.active && $0.personas.contains(personaId) && $0.summary?.notEmpty == true }
    }

    private static func isAncestor(_ node: GraphNode, of other: GraphNode, nodes: [GraphNode]) -> Bool {
        guard other.id != node.id else { return false }
        return chain(of: other, in: nodes).contains { $0.id == node.id }
    }

    private static let runLogColumns = "id, node_id, prompt, status, output, took, created_at, completed_at, parent_run_id, summary, root_run_id, ref_node_ids, audit, audit_status, squeeze_operation_id"

    /// `ref_node_ids` rides as a JSON-encoded id array (nil/absent = none) in one TEXT column.
    public static func encodeRefNodeIds(_ ids: [String]?) -> String? {
        guard let ids, !ids.isEmpty, let data = try? JSONEncoder().encode(ids) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    public static func decodeRefNodeIds(_ text: String?) -> [String]? {
        guard let text, !text.isEmpty,
              let ids = try? JSONDecoder().decode([String].self, from: Data(text.utf8)),
              !ids.isEmpty else { return nil }
        return ids
    }

    public static func insertRunLog(_ log: GraphRunLog, at instancePath: String) throws {
        let db = try connect(at: instancePath)
        try db.run(
            "INSERT INTO graph_run_logs (id, node_id, prompt, status, output, took, created_at, parent_run_id, root_run_id, ref_node_ids) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);",
            log.id, log.nodeId, log.prompt, log.status, log.output, log.took, log.createdAt, log.parentRunId, log.rootRunId, encodeRefNodeIds(log.refNodeIds)
        )
    }

    /// Session-anchored insert: `nodeId` carries the session UUID, the kind marker lands in the SAME transaction, and `completed_at` persists (the seeded run-0 is born completed).
    public static func insertSessionRunLog(
        _ log: GraphRunLog,
        session: String,
        workflowId: String,
        at instancePath: String
    ) throws {
        let db = try connect(at: instancePath)
        try db.transaction {
            try db.run(
                "INSERT INTO graph_run_logs (id, node_id, prompt, status, output, took, created_at, completed_at, parent_run_id, root_run_id, ref_node_ids) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);",
                log.id, log.nodeId, log.prompt, log.status, log.output, log.took, log.createdAt, log.completedAt, log.parentRunId, log.rootRunId, encodeRefNodeIds(log.refNodeIds)
            )
            try db.run(
                "INSERT OR REPLACE INTO notification_kinds (run_id, kind, session, workflow_id) VALUES (?, 'session_run', ?, ?);",
                log.id, session, workflowId
            )
        }
    }

    /// Every summary rewrite clears the audit pair in the same statement — a badge must never lie over a rewritten summary; status/completed_at untouched, so notifications can't re-fire.
    public static func finishRunSummary(id: String, summary: String?, at instancePath: String) throws {
        let db = try connect(at: instancePath)
        try db.run(
            "UPDATE graph_run_logs SET summary = ?, status = ?, audit = NULL, audit_status = NULL WHERE id = ?;",
            summary,
            summary == nil ? "answered" : "success",
            id
        )
    }

    // MARK: - Advisory scope audit (execution state, display-only)

    /// The one spelling of the live-audit marker — written by the arm, swept at boot.
    public static let auditAnalyzing = "analyzing"

    /// Arms the marker before the detached analysis spawns — the only write a restart can find; a previous attempt's verdict dies with it.
    public static func markRunAuditing(id: String, at instancePath: String) throws {
        let db = try connect(at: instancePath)
        try db.run("UPDATE graph_run_logs SET audit = NULL, audit_status = '\(auditAnalyzing)' WHERE id = ?;", id)
    }

    /// The terminal audit write: verdict text (nil = failed analysis, renders neutral) and the marker clear in ONE statement; a deleted row matches nothing.
    public static func finishRunAudit(id: String, audit: String?, at instancePath: String) throws {
        let db = try connect(at: instancePath)
        try db.run("UPDATE graph_run_logs SET audit = ?, audit_status = NULL WHERE id = ?;", audit, id)
    }

    /// Boot-only sweep (a per-process ledger guards the call site): an interrupted analysis must not pulse forever; a missing table is tolerated.
    public static func sweepStuckRunAudits(at instancePath: String) throws {
        let db = try connect(at: instancePath)
        guard try sqliteMasterHas("graph_run_logs", db) else { return }
        try db.run("UPDATE graph_run_logs SET audit_status = NULL WHERE audit_status = '\(auditAnalyzing)';")
    }

    // MARK: - Follow-up squeeze (convo compression)

    public static let squeezeMinimumTurns = 2

    /// Arms the operation on every selected row before the detached merge spawns — blocking until the landing clears it.
    @discardableResult
    public static func markRunSqueezing(ids: [String], at instancePath: String) throws -> Int {
        assert(!ids.isEmpty, "squeeze arms markers over a non-empty selection")
        let db = try connect(at: instancePath)
        var operation = 0
        try db.transaction {
            // a decode failure lands on the no-operation sentinel 0 — nothing downstream mistakes 0 for a live id
            operation = Int((try db.scalar("SELECT COALESCE(MAX(squeeze_operation_id), 0) + 1 FROM graph_run_logs;") as? Int64) ?? 0)
            for id in ids {
                try db.run("UPDATE graph_run_logs SET squeeze_operation_id = ? WHERE id = ?;", operation, id)
            }
        }
        assert(operation > 0, "operation ids are positive — the first is 1")
        return operation
    }

    /// The merged block fence-split into per-row summaries — joinedText's inverse.
    public static func squeezeBlocks(_ summary: String) -> [String] {
        summary.components(separatedBy: summaryFence)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter(\.notEmpty)
    }

    /// The terminal write, one transaction — an empty summary or a lost seat aborts with every row untouched; else the rows die and fence-split plain rows take their seat.
    public static func finishRunSqueeze(
        selection: [GraphRunLog], operation: Int, anchor: String, prompt: String, summary: String?, at instancePath: String
    ) throws {
        assert(selection.count >= squeezeMinimumTurns, "squeezeSelection delivers ≥2 chain-ordered rows")
        assert(operation > 0, "markRunSqueezing armed this operation before the merge spawned")
        let ids = selection.map(\.id)
        assert(Set(ids).count == ids.count, "squeezeSelection delivers distinct rows — the held-count IN clause binds one seat per id")
        guard let summary, summary.notEmpty, squeezeBlocks(summary).notEmpty else {
            return try abortRunSqueeze(ids: ids, operation: operation, at: instancePath)
        }
        let blocks = squeezeBlocks(summary)
        assert(!blocks.isEmpty, "the guard above routed fence-empty summaries to the abort")
        let seat = selection[0]
        // The chain orders by parent links, not timestamps — clamp so a tied clock degenerates to the seat's own instant.
        let span = max(selection.last!.createdAt - seat.createdAt, 0)
        let freshIds = (0..<blocks.count).map { _ in UUID().uuidString }
        let tail = freshIds.last!
        let root = seat.parentRunId == nil ? freshIds[0] : seat.rootRunId
        let db = try connect(at: instancePath)
        try db.transaction {
            guard try squeezeHeldCount(ids, operation: operation, db) == ids.count else {
                storeLog.warn("squeeze operation \(operation) no longer holds its rows — landing aborted, rows stay put")
                return clearRunSqueezeMarkers(operation: operation, db)
            }
            for id in ids {
                try db.run("UPDATE graph_run_logs SET parent_run_id = ? WHERE parent_run_id = ?;", tail, id)
                try db.run("DELETE FROM graph_run_logs WHERE id = ?;", id)
                dropRunMarkerRows(db, runId: id)
            }
            dropScriptBlockRows(db, runIds: ids)
            for (i, block) in blocks.enumerated() {
                // completed_at stays NULL on purpose: a synthetic row must never surface as a fresh terminal notification.
                // output mirrors its block: the row's answer cell is the merged text, never "(empty)".
                try db.run(
                    "INSERT INTO graph_run_logs (id, node_id, prompt, status, output, summary, created_at, parent_run_id, root_run_id) VALUES (?, ?, ?, 'success', ?, ?, ?, ?, ?);",
                    freshIds[i], anchor, prompt, block, block,
                    seat.createdAt + span * Double(i + 1) / Double(blocks.count),
                    i == 0 ? seat.parentRunId : freshIds[i - 1],
                    root
                )
            }
            repairRootRunIds(db)
        }
    }

    /// The abort path: this operation's markers clear, rows never moved.
    private static func abortRunSqueeze(ids: [String], operation: Int, at instancePath: String) throws {
        let db = try connect(at: instancePath)
        for id in ids {
            try db.run("UPDATE graph_run_logs SET squeeze_operation_id = NULL WHERE id = ? AND squeeze_operation_id = ?;", id, operation)
        }
    }

    private static func squeezeHeldCount(_ ids: [String], operation: Int, _ db: Connection) throws -> Int {
        let seats = ids.map { _ in "?" }.joined(separator: ", ")
        let bindings: [Binding?] = [operation] + ids
        let n = try db.scalar(
            "SELECT COUNT(*) FROM graph_run_logs WHERE squeeze_operation_id = ? AND id IN (\(seats));", bindings
        ) as? Int64
        return Int(n ?? 0)
    }

    private static func clearRunSqueezeMarkers(operation: Int, _ db: Connection) {
        _ = try? db.run("UPDATE graph_run_logs SET squeeze_operation_id = NULL WHERE squeeze_operation_id = ?;", operation)
    }

    /// Boot-only twin of sweepStuckRunAudits: an interrupted merge must not hold its rows hostage — every marker clears except a live operation's.
    public static func sweepStuckRunSqueezes(at instancePath: String, excludingLive: [Int] = []) throws {
        assert(excludingLive.allSatisfy { $0 > 0 }, "the registry's snapshot carries armed operations only — operation ids start at 1")
        let db = try connect(at: instancePath)
        guard try sqliteMasterHas("graph_run_logs", db) else { return }
        let live = excludingLive.map(String.init).joined(separator: ", ")
        let exempt = live.isEmpty ? "" : " AND squeeze_operation_id NOT IN (\(live))"
        try db.run("UPDATE graph_run_logs SET squeeze_operation_id = NULL WHERE squeeze_operation_id IS NOT NULL\(exempt);")
    }

    // MARK: - Interrupted-run reconciliation (registry-vs-DB sweep)

    /// Durable "running" rows the caller's `isLive` oracle cannot attest flip terminal — at boot the registry is empty, so every running-looking row is stale. Never creates a db.
    @discardableResult
    public static func sweepInterruptedRuns(
        at instancePath: String,
        isLive: (String) async -> Bool
    ) async throws -> Int {
        let nodes = try await sweepInterruptedNodes(at: instancePath, isLive: isLive)
        let logs = try await sweepInterruptedRunLogs(at: instancePath, isLive: isLive)
        return nodes + logs
    }

    private static func sweepInterruptedNodes(
        at instancePath: String, isLive: (String) async -> Bool
    ) async throws -> Int {
        let stale = try fetchNodes(at: instancePath).filter { runningStatuses.contains($0.status) }
        var flips = 0
        for node in stale where !(await isLive(node.id)) {
            try sweepInterruptedNode(node, at: instancePath)
            flips += 1
        }
        return flips
    }

    /// A stale summarizing node still HAS its answer — "answered"; a stale progress row fails with the literal `interruptedOutputToken` the UI maps.
    private static func sweepInterruptedNode(_ node: GraphNode, at instancePath: String) throws {
        assert(runningStatuses.contains(node.status), "the sweep visits running-looking nodes only")
        if node.status == "summarizing" {
            return try updateStatus(id: node.id, status: "answered", at: instancePath)
        }
        try updateNode(id: node.id, status: "failed", output: interruptedOutputToken, took: nil, at: instancePath)
    }

    private static func sweepInterruptedRunLogs(
        at instancePath: String, isLive: (String) async -> Bool
    ) async throws -> Int {
        guard PathIO.isFileExistent(atPath: dbPath(at: instancePath)),
              try hasRunLogTable(at: instancePath) else { return 0 }
        let stale = try fetchProgressRunLogs(at: instancePath)
        guard stale.notEmpty else { return 0 }
        return try await flipStaleRunLogs(stale, at: instancePath, isLive: isLive)
    }

    private static func flipStaleRunLogs(
        _ stale: [GraphRunLog], at instancePath: String, isLive: (String) async -> Bool
    ) async throws -> Int {
        // session rows never sweep to "answered" — an answered thread root would silently block every follow-up
        let sessionRunIds = Set(try LogManager.fetchNotificationKinds(at: instancePath).keys)
        var flips = 0
        for log in stale where !(await isLive(log.id)) {
            try sweepInterruptedRunLog(log, sessionRunIds: sessionRunIds, at: instancePath)
            flips += 1
        }
        return flips
    }

    private static func sweepInterruptedRunLog(
        _ log: GraphRunLog, sessionRunIds: Set<String>, at instancePath: String
    ) throws {
        assert(runningStatuses.contains(log.status), "fetchProgressRunLogs delivers running-looking rows only")
        if log.status == "summarizing" {
            if sessionRunIds.contains(log.id) {
                return try updateRunLog(id: log.id, status: "failed", output: log.output, took: log.took, at: instancePath)
            }
            return try finishRunSummary(id: log.id, summary: nil, at: instancePath)
        }
        try updateRunLog(id: log.id, status: "failed", output: interruptedOutputToken, took: nil, at: instancePath)
    }

    private static func hasRunLogTable(at instancePath: String) throws -> Bool {
        try sqliteMasterHas("graph_run_logs", connect(at: instancePath))
    }

    /// Pure: ids (≥ 2, deduped) all sit in `chain` as ONE unbroken stretch — input order never matters.
    public static func isContiguousRun(_ ids: [String], in chain: [GraphRunLog]) -> Bool {
        let pick = Set(ids)
        guard ids.count >= squeezeMinimumTurns, pick.count == ids.count else { return false }
        let seats = chain.enumerated().compactMap { pick.contains($0.element.id) ? $0.offset : nil }
        guard seats.count == pick.count else { return false }
        return zip(seats, seats.dropFirst()).allSatisfy { $1 == $0 + 1 }
    }

    public static func runChain(of log: GraphRunLog, in logs: [GraphRunLog]) -> [GraphRunLog] {
        let byId = Dictionary(logs.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var lineage: [GraphRunLog] = []
        var seen = Set<String>()
        var current: GraphRunLog? = log
        while let c = current, !seen.contains(c.id) {
            seen.insert(c.id)
            lineage.append(c)
            current = c.parentRunId.flatMap { byId[$0] }
        }
        return lineage.reversed()
    }

    /// The chain's head — the thread's root row, and the squeeze registry's claim key.
    public static func runThreadRoot(of log: GraphRunLog, in logs: [GraphRunLog]) -> String {
        let chain = runChain(of: log, in: logs)
        guard let head = chain.first else {
            assertionFailure("runChain's lineage always holds its seed")
            return log.id
        }
        return head.id
    }

    /// Questions ride along, labelled — each turn is a `Question:` + `Answer:` pair; the `---` fence between pairs lets a reader take convo.md in whole or in parts.
    public static func runTurns(_ chain: [GraphRunLog]) -> String {
        chain.compactMap { log in
            log.summary.map { "Question: \(log.prompt)\n\nAnswer: \($0)" }
        }.joined(separator: summaryFence)
    }

    // MARK: - Follow-up split (convo fork)

    /// Copies the thread's prefix (root → tapped row, inclusive) as a separate conversation — copies are born plain; returns the fork's new root.
    @discardableResult
    public static func splitRun(prefix: [GraphRunLog], at instancePath: String) throws -> GraphRunLog {
        assert(prefix.notEmpty, "the handler delivers the tapped row at minimum")
        let copies = splitCopies(of: prefix)
        assert(copies[0].parentRunId == nil && copies[0].rootRunId == copies[0].id, "the first copy is born the fork's root")
        let db = try connect(at: instancePath)
        try db.transaction {
            for copy in copies { try insertSplitRow(copy, db) }
            repairRootRunIds(db)
        }
        return copies[0]
    }

    /// Pure: carried columns ride onto fresh ids, parents re-chained onto them — born-plain columns (completedAt/audit/markers) default to nil.
    private static func splitCopies(of prefix: [GraphRunLog]) -> [GraphRunLog] {
        let fresh = prefix.map { _ in UUID().uuidString }
        return prefix.enumerated().map { i, row in
            GraphRunLog(
                id: fresh[i], nodeId: row.nodeId, prompt: row.prompt, status: row.status,
                output: row.output, took: row.took, createdAt: row.createdAt, completedAt: nil,
                parentRunId: i == 0 ? nil : fresh[i - 1], summary: row.summary, rootRunId: fresh[0],
                refNodeIds: row.refNodeIds
            )
        }
    }

    /// insertRunLog's shape, completed_at absent — a copy must never notify.
    private static func insertSplitRow(_ row: GraphRunLog, _ db: Connection) throws {
        try db.run(
            "INSERT INTO graph_run_logs (id, node_id, prompt, status, output, took, created_at, parent_run_id, root_run_id, summary, ref_node_ids) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);",
            row.id, row.nodeId, row.prompt, row.status, row.output, row.took, row.createdAt,
            row.parentRunId, row.rootRunId, row.summary, encodeRefNodeIds(row.refNodeIds)
        )
    }

    public static func updateRunLog(
        id: String,
        status: String,
        output: String?,
        took: Int?,
        at instancePath: String
    ) throws {
        let db = try connect(at: instancePath)
        try db.run(
            "UPDATE graph_run_logs SET status = ?, output = ?, took = ?, completed_at = ? WHERE id = ?;",
            status, output, took, Date().timeIntervalSinceReferenceDate, id
        )
    }

    public static func restartRunLog(id: String, at instancePath: String) throws {
        let db = try connect(at: instancePath)
        try db.run(
            "UPDATE graph_run_logs SET status = 'progress', output = NULL, took = NULL, completed_at = NULL, audit = NULL, audit_status = NULL WHERE id = ?;",
            id
        )
    }

    public static func fetchRunLogs(nodeId: String, at instancePath: String) throws -> [GraphRunLog] {
        let db = try connect(at: instancePath)
        let rows = try db.prepare(
            "SELECT \(runLogColumns) FROM graph_run_logs WHERE node_id = ? ORDER BY created_at DESC;", nodeId
        )
        return rows.compactMap(toRunLog)
    }

    /// One thread by its root id (root included), oldest first — the
    /// liveness-guard source for the full-RUN delete.
    public static func fetchRunThread(rootId: String, at instancePath: String) throws -> [GraphRunLog] {
        let db = try connect(at: instancePath)
        let rows = try db.prepare(
            "SELECT \(runLogColumns) FROM graph_run_logs WHERE id = ? OR root_run_id = ? ORDER BY created_at ASC;", rootId, rootId
        )
        return rows.compactMap(toRunLog)
    }

    public static func fetchProgressRunLogs(at instancePath: String) throws -> [GraphRunLog] {
        let db = try connect(at: instancePath)
        let rows = try db.prepare(
            "SELECT \(runLogColumns) FROM graph_run_logs WHERE status IN (\(runningStatusesSqlList));"
        )
        return rows.compactMap(toRunLog)
    }

    public static let runningStatuses = ["progress", "summarizing"]

    /// The literal failed-output token a swept row carries — graph.js maps it to the phase-5 INTERRUPTED pose.
    public static let interruptedOutputToken = "interrupted"

    /// A swept row's token is a PLACEHOLDER, never an answer — the retry gate asks this, so a run that died
    /// before it answered re-asks the agent instead of summarizing the placeholder as if it were a reply.
    /// Only a real recorded answer (a summarizing row that kept its output) may retry the summarization alone.
    public static func isRecordedAnswer(_ output: String?) -> Bool {
        guard let output else { return false }
        let trimmed = output.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.notEmpty && trimmed != interruptedOutputToken
    }

    private static let runningStatusesSqlList = runningStatuses.map { "'\($0)'" }.joined(separator: ", ")

    public static func countRunningRunLogs(at instancePath: String) -> (node: Int, session: Int) {
        let path = dbPath(at: instancePath)
        guard PathIO.isFileExistent(atPath: path) else { return (0, 0) }
        var stage = "connect (open + pragmas)"
        do {
            let db = try connect(at: instancePath)
            stage = "sqlite_master table probe"
            let hasRunLogs = try sqliteMasterHas("graph_run_logs", db)
            let hasKinds = try sqliteMasterHas("notification_kinds", db)
            guard hasRunLogs, hasKinds else {
                storeLog.warn(
                    "running-count: tolerated state at \(path): graph_run_logs=\(hasRunLogs) notification_kinds=\(hasKinds) — returning 0/0"
                )
                return (0, 0)
            }
            stage = "count query"
            return try runningRunCounts(on: db)
        } catch {
            storeLog.err("running-count: FAILED at stage [\(stage)] on \(path): \(describeSqliteError(error))")
            logDbDiagnostics(at: path)
            assertionFailure("graph_run_logs read failed on an existing db [stage \(stage)]: \(describeSqliteError(error))")
            return (0, 0)
        }
    }

    private static func logDbDiagnostics(at path: String) {
        let fm = FileManager.default
        func sizeInfo(_ p: String) -> String {
            guard let attrs = try? fm.attributesOfItem(atPath: p),
                  let size = attrs[.size] as? Int,
                  let mtime = attrs[.modificationDate] as? Date else { return "missing" }
            return "\(size)B mtime=\(Int(mtime.timeIntervalSinceReferenceDate))"
        }
        storeLog.err(
            "diag: db=\(sizeInfo(path)) wal=\(sizeInfo(path + "-wal")) shm=\(sizeInfo(path + "-shm"))"
        )
        do {
            let db = try Connection(path)
            let tables = (try? db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name;"))?
                .compactMap { $0[0] as? String } ?? ["<unreadable>"]
            storeLog.err("diag: tables: \(tables.joined(separator: ", "))")
            if tables.contains("graph_run_logs") {
                let histogram = (try? db.prepare("SELECT status, COUNT(*) FROM graph_run_logs GROUP BY status;"))?
                    .compactMap { row -> String? in
                        guard let status = row[0] as? String, let n = row[1] as? Int64 else { return nil }
                        return "\(status)=\(n)"
                    } ?? []
                storeLog.err(
                    "diag: graph_run_logs by status: \(histogram.joined(separator: ", ")) (counted as running: \(runningStatuses.joined(separator: ", ")))"
                )
            }
        } catch {
            storeLog.err("diag: diagnostics read failed: \(describeSqliteError(error))")
        }
    }

    private static func runningRunCounts(on db: Connection) throws -> (node: Int, session: Int) {
        var counts = (node: 0, session: 0)
        for row in try db.prepare(runningRunCountSql) {
            guard let isSession = row[0] as? Int64,
                  let n = row[1] as? Int64 else {
                storeLog.err(
                    "running-count: undecodable row is_session=\(String(describing: row[0])) count=\(String(describing: row[1]))"
                )
                assertionFailure("corrupt graph_run_logs running-count row")
                continue
            }
            if isSession == 1 { counts.session = Int(n) } else { counts.node = Int(n) }
        }
        return counts
    }

    private static let runningRunCountSql = """
    SELECT (COALESCE(k.kind, '') = 'session_run') AS is_session, COUNT(*)
    FROM graph_run_logs g
    LEFT JOIN notification_kinds k ON k.run_id = g.id
    WHERE g.status IN (\(runningStatusesSqlList))
    GROUP BY is_session;
    """

    public static func oldestRunningRunLogCreatedAt(at instancePath: String) -> Double? {
        guard let db = openExistingRunLogsDb(at: instancePath, reader: "oldest-running") else { return nil }
        do {
            return try oldestRunningCreatedAt(on: db)
        } catch {
            storeLog.err("oldest-running: FAILED at stage [oldest query] on \(dbPath(at: instancePath)): \(describeSqliteError(error))")
            return nil
        }
    }

    private static func openExistingRunLogsDb(at instancePath: String, reader: String) -> Connection? {
        let path = dbPath(at: instancePath)
        guard PathIO.isFileExistent(atPath: path) else { return nil }
        do {
            return try probedRunLogsDb(try connect(at: instancePath), at: path, reader: reader)
        } catch {
            storeLog.err("\(reader): FAILED at stage [connect/probe] on \(path): \(describeSqliteError(error))")
            return nil
        }
    }

    private static func probedRunLogsDb(_ db: Connection, at path: String, reader: String) throws -> Connection? {
        let hasRunLogs = try sqliteMasterHas("graph_run_logs", db)
        let hasKinds = try sqliteMasterHas("notification_kinds", db)
        guard hasRunLogs, hasKinds else {
            storeLog.warn("\(reader): tolerated state at \(path): graph_run_logs=\(hasRunLogs) notification_kinds=\(hasKinds) — returning nil")
            return nil
        }
        return db
    }

    private static func oldestRunningCreatedAt(on db: Connection) throws -> Double? {
        let oldest = try db.scalar("""
        SELECT MIN(g.created_at) FROM graph_run_logs g
        WHERE g.status IN (\(runningStatusesSqlList));
        """) as? Double
        if let oldest {
            assert(oldest > 0, "created_at is a reference-date epoch (2001+) — a non-positive MIN is a corrupt row")
        }
        return oldest
    }

    /// Terminal one-off node runs (Run button) ended after `since` — the
    /// node-run source for notifications. `since` is exclusive;
    /// `completed_at` is a reference-date Double, like the rest of this table.
    public static func fetchTerminalRunLogs(since: Double, at instancePath: String) throws -> [GraphRunLog] {
        let db = try connect(at: instancePath)
        let rows = try db.prepare(
            """
            SELECT \(runLogColumns) FROM graph_run_logs
            WHERE completed_at IS NOT NULL AND completed_at > ?
              AND status IN ('success', 'failed')
            ORDER BY completed_at ASC;
            """,
            since
        )
        return rows.compactMap(toRunLog)
    }

    public static func fetchRunCounts(at instancePath: String) throws -> [String: RunCounts] {
        let db = try connect(at: instancePath)
        let rows = try db.prepare(
            """
            SELECT g.node_id, g.status, COUNT(*) FROM graph_run_logs g
            LEFT JOIN notification_kinds k ON k.run_id = g.id
            WHERE g.parent_run_id IS NULL AND COALESCE(k.kind, '') <> 'session_run'
            GROUP BY g.node_id, g.status;
            """
        )
        return rows.reduce(into: [:]) { counts, row in
            guard let parts = countParts(row) else { return }
            counts[parts.id, default: RunCounts()].total += parts.n
            if parts.status == "success" { counts[parts.id]!.success += parts.n }
            if parts.status == "failed" { counts[parts.id]!.failed += parts.n }
            if parts.status == "progress" || parts.status == "summarizing" { counts[parts.id]!.active += parts.n }
        }
    }

    private static func countParts(_ row: [Binding?]) -> (id: String, status: String, n: Int)? {
        guard let id = row[0] as? String,
              let status = row[1] as? String,
              let n = row[2] as? Int64 else {
            assertionFailure("corrupt graph_run_logs count row")
            return nil
        }
        return (id, status, Int(n))
    }

    private static func toRunLog(_ row: [Binding?]) -> GraphRunLog? {
        guard let id = row[0] as? String,
              let nodeId = row[1] as? String,
              let prompt = row[2] as? String,
              let status = row[3] as? String,
              let createdAt = row[6] as? Double else {
            assertionFailure("corrupt graph_run_logs row: \(row[0] ?? "nil")")
            return nil
        }
        return GraphRunLog(
            id: id, nodeId: nodeId, prompt: prompt, status: status,
            output: row[4] as? String, took: (row[5] as? Int64).map(Int.init),
            createdAt: createdAt, completedAt: row[7] as? Double,
            parentRunId: row[8] as? String, summary: row[9] as? String, rootRunId: row[10] as? String,
            refNodeIds: decodeRefNodeIds(row[11] as? String),
            audit: row[12] as? String, auditStatus: row[13] as? String,
            squeezeOperationId: (row[14] as? Int64).map(Int.init)
        )
    }
}

private func oldRunIds(_ cutoff: Double, _ db: Connection) throws -> [String] {
    let sql = "SELECT id FROM graph_run_logs WHERE created_at < ?;"
    return try db.prepare(sql, cutoff).compactMap { $0[0] as? String }
}
