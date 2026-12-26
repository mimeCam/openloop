import Foundation
import SQLite
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif

private func getConnection(_ dbPath: String) throws -> Connection {
    let db = try Connection(dbPath)
    db.busyTimeout = 3
    try db.execute("PRAGMA journal_mode=WAL;")
    try db.execute("PRAGMA synchronous=NORMAL;")
    return db
}

// The column list both log fetchers SELECT — its order is mapLogRow's contract.
private let logRowColumns =
    "l.success, l.took, l.started_at, l.ended_at, l.workflow_id, l.persona_id, l.agent, m.input, m.output, m.id, l.session, l.level, m.task_id"

/// One fetched row before its parents — the shape both fetchers map identically.
private struct LogRowData {
    let success: Bool
    let took: Int
    let startedAt: Double
    let endedAt: Double
    let workflowId: String
    let personaId: String?
    let agent: String
    let input: String
    let output: String
    let messageId: Int64
    let session: String?
    let level: Int?
    let taskId: String?
}

/// NOT NULL columns must decode — nil means a corrupt row or schema drift, never a zero to
/// smuggle through (a silent `started_at: 0` would poison the newest-wins history pairing).
/// Nullable columns (`persona_id`, `session`, `level`) stay honest optionals.
private func mapLogRow(_ row: [Binding?]) -> LogRowData? {
    guard let success = row[0] as? Int64,
          let took = row[1] as? Int64,
          let startedAt = row[2] as? Double,
          let endedAt = row[3] as? Double,
          let workflowId = row[4] as? String,
          let agent = row[6] as? String,
          let input = row[7] as? String,
          let output = row[8] as? String,
          let messageId = row[9] as? Int64
    else {
        assertionFailure("corrupt log row — NOT NULL columns must decode: \(row)")
        return nil
    }
    return LogRowData(
        success: success != 0, took: Int(took),
        startedAt: startedAt, endedAt: endedAt,
        workflowId: workflowId, personaId: row[5] as? String, agent: agent,
        input: input, output: output, messageId: messageId,
        session: row[10] as? String, level: (row[11] as? Int64).map { Int($0) },
        taskId: row[12] as? String
    )
}

/// Rows → RunLogs, fetching each message's parents once — both fetchers share this pass.
private func assembleRunLogs(logRows: [LogRowData], on db: Connection) throws -> [RunLog] {
    var parentsByMessage: [Int64: [RunLog.Message.Parent]] = [:]
    return try logRows.map { row in
        runLog(from: row, parents: try parentsFor(row.messageId, cache: &parentsByMessage, on: db))
    }
}

private func runLog(from row: LogRowData, parents: [RunLog.Message.Parent]) -> RunLog {
    RunLog(
        success: row.success, took: row.took,
        startedAt: row.startedAt, endedAt: row.endedAt,
        workflowId: row.workflowId, personaId: row.personaId, agent: row.agent,
        msg: RunLog.Message(input: row.input, output: row.output, parents: parents, taskId: row.taskId),
        session: row.session, level: row.level
    )
}

private func parentsFor(
    _ messageId: Int64,
    cache: inout [Int64: [RunLog.Message.Parent]],
    on db: Connection
) throws -> [RunLog.Message.Parent] {
    if let cached = cache[messageId] { return cached }
    let stmt = try db.prepare("SELECT parent_id, text FROM parents WHERE message_id = ?;", messageId)
    let parents: [RunLog.Message.Parent] = stmt.compactMap { row in
        guard let id = row[0] as? String, let text = row[1] as? String else { return nil }
        return RunLog.Message.Parent(id: id, text: text)
    }
    cache[messageId] = parents
    return parents
}

public struct LogManager {

    public static func createTables(at instancePath: String) throws {
        let dbPath = FilePath(instancePath)
            .appending(Paths.dataFolderName)
            .appending("logs.db")
            .string
        let db = try getConnection(dbPath)
        try createTables(on: db)
    }

    private static func createTables(on db: Connection) throws {
        try db.execute("""
        CREATE TABLE IF NOT EXISTS logs (
            id TEXT PRIMARY KEY,
            success INTEGER NOT NULL,
            took INTEGER NOT NULL,
            started_at REAL NOT NULL,
            ended_at REAL NOT NULL,
            workflow_id TEXT NOT NULL,
            persona_id TEXT,
            agent TEXT NOT NULL,
            created_at REAL NOT NULL,
            message_id INTEGER NOT NULL
        );
        """)

        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_started_at ON logs(started_at);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_workflow_id ON logs(workflow_id);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_persona_id ON logs(persona_id);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_agent ON logs(agent);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_message_id ON logs(message_id);")

        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_persona_workflow_started ON logs(persona_id, workflow_id, started_at DESC);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_null_persona_started ON logs(started_at DESC) WHERE persona_id IS NULL;")

        try db.execute("""
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            log_id TEXT NOT NULL,
            input TEXT NOT NULL,
            output TEXT NOT NULL,
            task_id TEXT
        );
        """)

        try db.run("CREATE INDEX IF NOT EXISTS idx_messages_log_id ON messages(log_id);")

        try db.execute("""
        CREATE TABLE IF NOT EXISTS parents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            message_id INTEGER NOT NULL,
            parent_id TEXT NOT NULL,
            text TEXT NOT NULL
        );
        """)

        try db.run("CREATE INDEX IF NOT EXISTS idx_parents_message_id ON parents(message_id);")

        // One row per top-level workflow run ending; feeds per-instance notifications.
        try db.execute("""
        CREATE TABLE IF NOT EXISTS run_ends (
            session TEXT PRIMARY KEY,
            workflow_id TEXT NOT NULL,
            success INTEGER NOT NULL,
            took INTEGER NOT NULL,
            started_at REAL NOT NULL,
            ended_at REAL NOT NULL
        );
        """)
        try db.run("CREATE INDEX IF NOT EXISTS idx_run_ends_ended_at ON run_ends(ended_at);")

        try db.execute("""
        CREATE TABLE IF NOT EXISTS notification_reads (
            kind TEXT NOT NULL,
            ref_id TEXT NOT NULL,
            read_at REAL NOT NULL,
            PRIMARY KEY (kind, ref_id)
        );
        """)

        try db.execute(notificationKindsDdl)

        try migrateLegacy(on: db)
    }

    /// Persisted kind discriminator written at run-log insert time; absence means "node_run". GraphStore.createRunLogTables creates this table too.
    static let notificationKindsDdl = """
    CREATE TABLE IF NOT EXISTS notification_kinds (
        run_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        session TEXT,
        workflow_id TEXT
    );
    """

    private static func migrateLegacy(on db: Connection) throws {
        _ = try? db.run("ALTER TABLE logs ADD COLUMN session TEXT;") // column exists → no-op
        _ = try? db.run("ALTER TABLE logs ADD COLUMN level INTEGER;") // column exists → no-op
        _ = try? db.run("ALTER TABLE messages ADD COLUMN task_id TEXT;") // column exists → no-op
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_session ON logs(session);")
        try migrateRemoveInstancePath(on: db)
    }

    private static func migrateRemoveInstancePath(on db: Connection) throws {
        let hasColumn = try db.prepare("PRAGMA table_info(logs);").contains { $0[1] as? String == "instance_path" }
        guard hasColumn else {
            return
        }

        try db.transaction {
            try db.execute("""
            CREATE TABLE logs_new (
                id TEXT PRIMARY KEY,
                success INTEGER NOT NULL,
                took INTEGER NOT NULL,
                started_at REAL NOT NULL,
                ended_at REAL NOT NULL,
                workflow_id TEXT NOT NULL,
                persona_id TEXT,
                agent TEXT NOT NULL,
                created_at REAL NOT NULL,
                message_id INTEGER NOT NULL,
                session TEXT,
                level INTEGER
            );
            """)
            try db.run("""
            INSERT INTO logs_new
                SELECT id, success, took, started_at, ended_at, workflow_id,
                       persona_id, agent, created_at, message_id, session, level
                FROM logs;
            """)
            try db.run("DROP TABLE logs;")
            try db.run("ALTER TABLE logs_new RENAME TO logs;")
        }

        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_started_at ON logs(started_at);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_workflow_id ON logs(workflow_id);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_persona_id ON logs(persona_id);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_agent ON logs(agent);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_message_id ON logs(message_id);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_session ON logs(session);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_persona_workflow_started ON logs(persona_id, workflow_id, started_at DESC);")
        try db.run("CREATE INDEX IF NOT EXISTS idx_logs_null_persona_started ON logs(started_at DESC) WHERE persona_id IS NULL;")
    }

    public static func saveLog(
        _ runLog: RunLog, at instancePath: String
    ) throws {
        let db = try getConnection(try logsDbPath(at: instancePath))
        try db.transaction {
            try db.run(
                "INSERT INTO messages (log_id, input, output, task_id) VALUES (?, ?, ?, ?);",
                runLog.workflowId,
                runLog.msg.input,
                runLog.msg.output,
                runLog.msg.taskId
            )
            let messageId = db.lastInsertRowid
            for parent in runLog.msg.parents {
                try db.run(
                    "INSERT INTO parents (message_id, parent_id, text) VALUES (?, ?, ?);",
                    messageId,
                    parent.id,
                    parent.text
                )
            }
            try insertLog(runLog, messageId: messageId, logId: UUID().uuidString, on: db)
        }
    }

    public static func countLogs(
        instancePath: String,
        personaId: String? = nil,
        workflowId: String? = nil
    ) throws -> Int {
        let db = try getConnection(try logsDbPath(at: instancePath))
        var query = "SELECT COUNT(*) as count FROM logs l"
        var binds: [Binding] = []

        if let personaId {
            query += " WHERE l.persona_id = ?"
            binds.append(personaId)
        } else {
            query += " WHERE l.persona_id IS NULL"
        }

        if let workflowId {
            query += " AND l.workflow_id = ?"
            binds.append(workflowId)
        }

        guard let count = try db.scalar(query + ";", binds) as? Int64 else {
            assertionFailure("countLogs: COUNT(*) must return one integer row")
            return 0
        }
        return Int(count)
    }

    public static func fetchLogs(
        instancePath: String,
        personaId: String? = nil,
        workflowId: String? = nil,
        offset: Int = 0,
        limit: Int = 1000
    ) throws -> [RunLog] {
        let db = try getConnection(try logsDbPath(at: instancePath))
        var query = "SELECT \(logRowColumns) FROM logs l JOIN messages m ON l.message_id = m.id"
        var binds: [Binding] = []
        if let personaId {
            query += " WHERE l.persona_id = ?"
            binds.append(personaId)
        } else {
            query += " WHERE l.persona_id IS NULL"
        }
        if let workflowId {
            query += " AND l.workflow_id = ?"
            binds.append(workflowId)
        }
        query += " ORDER BY l.started_at DESC LIMIT ? OFFSET ?;"
        binds.append(limit)
        binds.append(offset)
        let stmt = try db.prepare(query, binds)
        return try assembleRunLogs(logRows: stmt.compactMap(mapLogRow), on: db)
    }

    public static func fetchLogsIfStored(
        instancePath: String, personaId: String? = nil,
        workflowId: String? = nil, limit: Int = 1000
    ) -> [RunLog] {
        if (try? existingDbPath(at: instancePath)) == nil { return [] }
        return (try? fetchLogs(instancePath: instancePath, personaId: personaId,
                               workflowId: workflowId, limit: limit)) ?? []
    }

    public static func fetchLogsBySession(
        instancePath: String,
        session: String
    ) throws -> [RunLog] {
        let db = try getConnection(try logsDbPath(at: instancePath))
        let query = """
        SELECT \(logRowColumns)
        FROM logs l JOIN messages m ON l.message_id = m.id
        WHERE l.session = ?
        ORDER BY l.started_at ASC;
        """
        let stmt = try db.prepare(query, session)
        return try assembleRunLogs(logRows: stmt.compactMap(mapLogRow), on: db)
    }

    /// The newest workflow-level row (persona_id IS NULL) of ONE run, keyed on (session, workflow_id).
    public static func fetchLatestWorkflowRunLog(
        session: String,
        workflowId: String,
        at instancePath: String
    ) throws -> RunLog? {
        let db = try getConnection(try logsDbPath(at: instancePath))
        let query = """
        SELECT \(logRowColumns)
        FROM logs l JOIN messages m ON l.message_id = m.id
        WHERE l.session = ? AND l.persona_id IS NULL AND l.workflow_id = ?
        ORDER BY l.started_at DESC, l.created_at DESC
        LIMIT 1;
        """
        let stmt = try db.prepare(query, session, workflowId)
        return try assembleRunLogs(logRows: stmt.compactMap(mapLogRow), on: db).first
    }

    public static func insertRunEnd(_ end: RunEnd, at instancePath: String) throws {
        let db = try getConnection(try logsDbPath(at: instancePath))
        try db.run(
            """
            INSERT OR REPLACE INTO run_ends (session, workflow_id, success, took, started_at, ended_at)
            VALUES (?, ?, ?, ?, ?, ?);
            """,
            end.session,
            end.workflowId,
            end.success ? 1 : 0,
            end.took,
            end.startedAt,
            end.endedAt
        )
    }

    /// `since` is exclusive: only rows with `ended_at` strictly greater than
    /// it are returned.
    public static func fetchRunEnds(since: Double, at instancePath: String) throws -> [RunEnd] {
        let db = try getConnection(try logsDbPath(at: instancePath))
        let stmt = try db.prepare(
            """
            SELECT session, workflow_id, success, took, started_at, ended_at
            FROM run_ends WHERE ended_at > ? ORDER BY ended_at ASC;
            """,
            since
        )
        return stmt.compactMap { row in
            guard let session = row[0] as? String,
                  let workflowId = row[1] as? String else { return nil }
            return RunEnd(
                session: session,
                workflowId: workflowId,
                success: (row[2] as? Int64 ?? 0) != 0,
                took: Int(row[3] as? Int64 ?? 0),
                startedAt: row[4] as? Double ?? 0,
                endedAt: row[5] as? Double ?? 0
            )
        }
    }

    /// The session's single `run_ends` row (INSERT OR REPLACE keeps one) — the success gate for session follow-ups.
    public static func fetchRunEnd(session: String, at instancePath: String) throws -> RunEnd? {
        let db = try getConnection(try logsDbPath(at: instancePath))
        let rows = try db.prepare(
            """
            SELECT session, workflow_id, success, took, started_at, ended_at
            FROM run_ends WHERE session = ? LIMIT 1;
            """,
            session
        )
        return rows.compactMap { row in
            guard let session = row[0] as? String,
                  let workflowId = row[1] as? String,
                  let success = row[2] as? Int64,
                  let took = row[3] as? Int64,
                  let startedAt = row[4] as? Double,
                  let endedAt = row[5] as? Double else {
                assertionFailure("corrupt run_ends row for session \(session)")
                return nil
            }
            return RunEnd(
                session: session,
                workflowId: workflowId,
                success: success != 0,
                took: Int(took),
                startedAt: startedAt,
                endedAt: endedAt
            )
        }.first
    }

    /// One interrupted run — logs exist but no `run_ends` row: the kill/abort
    /// signature (runner killed, crashed, rebooted mid-run). A run that failed
    /// but finished writes `run_ends` with `success = false`, so it is never
    /// listed here. Read-only — the resume/relaunch decision stays with the caller.
    /// `workflowIds` is the raw recorded set (attribution is the caller's job).
    public struct InterruptedRun: Sendable, Equatable {
        /// The run's session — shared across the whole nested tree.
        public let session: String
        /// Distinct `workflow_id`s recorded across the session's rows, sorted.
        public let workflowIds: [String]
        /// The earliest logged start, reference-date Double — the run's approximate birth.
        public let startedAt: Double

        public init(session: String, workflowIds: [String], startedAt: Double) {
            self.session = session
            self.workflowIds = workflowIds
            self.startedAt = startedAt
        }
    }

    /// Sessions that have logs and no `run_ends` row, with at least one row at
    /// or after `since` (reference-date Double). Sorted by `startedAt` ascending.
    public static func fetchInterruptedRuns(
        at instancePath: String,
        since: Double
    ) throws -> [InterruptedRun] {
        let db = try getConnection(try logsDbPath(at: instancePath))
        let stmt = try db.prepare(
            """
            SELECT session, started_at, workflow_id
            FROM logs
            WHERE started_at >= ?
              AND session NOT IN (SELECT session FROM run_ends)
            ORDER BY started_at ASC;
            """,
            since
        )

        struct Group {
            var startedAt: Double
            var workflowIds: Set<String>
        }
        var bySession: [String: Group] = [:]
        for row in stmt {
            guard let session = row[0] as? String,
                  let startedAt = row[1] as? Double,
                  let workflowId = row[2] as? String else { continue }
            var entry = bySession[session] ?? Group(startedAt: startedAt, workflowIds: [])
            entry.startedAt = min(entry.startedAt, startedAt)
            entry.workflowIds.insert(workflowId)
            bySession[session] = entry
        }

        return bySession.map { session, group in
            InterruptedRun(
                session: session,
                workflowIds: group.workflowIds.sorted(),
                startedAt: group.startedAt
            )
        }
        .sorted { $0.startedAt < $1.startedAt }
    }

    /// Display-ask lookup (workflow notifications + follow-up seed): the
    /// user's plain-text ask is the workflow-level row
    /// (`persona_id IS NULL`), never a per-persona row's assembled prompt.
    /// A resumed run writes its workflow-level row after the original attempt's
    /// persona rows, so an unfiltered earliest-`started_at` lookup returns a
    /// persona prompt instead.
    public static func fetchFirstWorkflowAsk(session: String, at instancePath: String) throws -> String? {
        let db = try getConnection(try logsDbPath(at: instancePath))
        let rows = try db.prepare(
            """
            SELECT m.input FROM logs l
            JOIN messages m ON m.id = l.message_id
            WHERE l.session = ? AND l.persona_id IS NULL
            ORDER BY l.started_at ASC, l.created_at ASC LIMIT 1;
            """,
            session
        )
        return rows.compactMap { $0[0] as? String }.first
    }

    /// Display-ask lookup: the earliest workflow-level row that served a
    /// micro-task (`messages.task_id` set — idea-launched runs only; manual
    /// and nested rows carry nil). The row's `input` is the executor's
    /// synthesized run prompt, not display text, so the caller resolves
    /// `taskId` to the micro-task's own text instead of showing `input`.
    /// Prefers a `task_id` row over a nested workflow's `persona_id IS NULL`
    /// row, which can be written earlier in the same session.
    public static func fetchFirstWorkflowAskAndTaskId(
        session: String, at instancePath: String
    ) throws -> (input: String, taskId: String?)? {
        let db = try getConnection(try logsDbPath(at: instancePath))
        let rows = try db.prepare(
            """
            SELECT m.input, m.task_id FROM logs l
            JOIN messages m ON m.id = l.message_id
            WHERE l.session = ? AND l.persona_id IS NULL AND m.task_id IS NOT NULL
            ORDER BY l.started_at ASC, l.created_at ASC LIMIT 1;
            """,
            session
        )
        for row in rows {
            if let input = row[0] as? String, let taskId = row[1] as? String {
                return (input, taskId)
            }
        }
        return nil
    }

    public static func markNotificationRead(
        kind: String, refId: String, at instancePath: String
    ) throws {
        let db = try getConnection(try logsDbPath(at: instancePath))
        try db.run(
            "INSERT OR REPLACE INTO notification_reads (kind, ref_id, read_at) VALUES (?, ?, ?);",
            kind, refId, Date().timeIntervalSinceReferenceDate
        )
    }

    public static func fetchReadNotificationRefs(
        kind: String, at instancePath: String
    ) throws -> Set<String> {
        let db = try getConnection(try logsDbPath(at: instancePath))
        let rows = try db.prepare(
            "SELECT ref_id FROM notification_reads WHERE kind = ?;", kind
        )
        return Set(rows.compactMap { $0[0] as? String })
    }

    /// Every persisted kind marker keyed by run id; a missing key means "node_run".
    public static func fetchNotificationKinds(
        at instancePath: String
    ) throws -> [String: NotificationKindMarker] {
        let db = try getConnection(try logsDbPath(at: instancePath))
        let rows = try db.prepare(
            "SELECT run_id, kind, session, workflow_id FROM notification_kinds;"
        )
        var markers: [String: NotificationKindMarker] = [:]
        for row in rows {
            guard let runId = row[0] as? String,
                  let kind = row[1] as? String else { continue }
            markers[runId] = NotificationKindMarker(
                runId: runId,
                kind: kind,
                session: row[2] as? String,
                workflowId: row[3] as? String
            )
        }
        return markers
    }

    public static func markAllNotificationsRead(at instancePath: String) throws {
        let db = try getConnection(try logsDbPath(at: instancePath))
        let now = Date().timeIntervalSinceReferenceDate
        try db.run(
            """
            INSERT OR REPLACE INTO notification_reads (kind, ref_id, read_at)
            SELECT 'workflow', session, ? FROM run_ends;
            """,
            now
        )
        // markers make session follow-ups read back 'session_run'; marker-less rows stay 'node_run'
        _ = try? db.run(
            """
            INSERT OR REPLACE INTO notification_reads (kind, ref_id, read_at)
            SELECT COALESCE(k.kind, 'node_run'), g.id, ?
            FROM graph_run_logs g LEFT JOIN notification_kinds k ON k.run_id = g.id
            WHERE g.completed_at IS NOT NULL AND g.status IN ('success', 'failed');
            """,
            now
        )
    }

    public static func logsDbPath(at instancePath: String) throws -> String {
        FilePath(instancePath)
            .appending(Paths.dataFolderName)
            .appending("logs.db")
            .string
    }

    // MARK: - DB size & clean (home-page gauge + "clean old logs")

    public static let cleanThresholdBytes: Int64 = 1_073_741_824 // 1 GiB

    public static func dbFilesSize(at instancePath: String) -> Int64 {
        guard let base = try? logsDbPath(at: instancePath) else {
            assertionFailure("logsDbPath threw for \(instancePath)")
            return 0
        }
        return dbSidecarSuffixes.reduce(Int64(0)) { $0 + sidecarSize(base + $1) }
    }

    public struct CleanOutcome: Sendable, Equatable {
        public let sizeBefore: Int64
        public let sizeAfter: Int64
        public let vacuumed: Bool
        public var bytesReclaimed: Int64 { sizeBefore - sizeAfter }
    }

    public static func cleanOldLogs(at instancePath: String) throws -> CleanOutcome {
        let before = dbFilesSize(at: instancePath)
        guard let path = try existingDbPath(at: instancePath) else {
            return CleanOutcome(sizeBefore: before, sizeAfter: before, vacuumed: true)
        }
        try createTables(at: instancePath) // idempotent
        let vacuumed = try purgeAndCompact(path: path, instancePath: instancePath)
        return CleanOutcome(
            sizeBefore: before,
            sizeAfter: dbFilesSize(at: instancePath),
            vacuumed: vacuumed
        )
    }

    private static func insertLog(
        _ runLog: RunLog, messageId: Int64, logId: String, on db: Connection
    ) throws {
        try db.run(
            """
            INSERT INTO logs (id, success, took, started_at, ended_at, workflow_id, persona_id, agent, created_at, message_id, session, level)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """,
            logId,
            runLog.success ? 1 : 0,
            runLog.took,
            runLog.startedAt,
            runLog.endedAt,
            runLog.workflowId,
            runLog.personaId,
            runLog.agent,
            Date().timeIntervalSince1970,
            messageId,
            runLog.session,
            runLog.level.map { Int64($0) }
        )
    }
}

private let cleanWindowSecs: TimeInterval = 30 * 24 * 3600
private let dbSidecarSuffixes = ["", "-wal", "-shm"]

// Absent -wal/-shm sidecars are normal quiescence — they count as 0.
private func sidecarSize(_ path: String) -> Int64 {
    switch PathIO.fileSize(atPath: path) {
    case .some(let bytes): return bytes
    case nil: return 0
    }
}

// getConnection CREATES a missing db — this path must stay stat-only.
private func existingDbPath(at instancePath: String) throws -> String? {
    let path = try LogManager.logsDbPath(at: instancePath)
    return PathIO.isFileExistent(atPath: path) ? path : nil
}

private func purgeRows(on db: Connection, at instancePath: String) throws {
    let cutoff = cleanCutoff()
    try purgeLogRows(db, cutoff: cutoff)
    try purgeRunEndRows(db, cutoff: cutoff)
    try GraphStore.purgeOldRunLogs(olderThan: cutoff, at: instancePath)
}

// reference-date base — logs.created_at is UNIX epoch, never compare against it.
private func cleanCutoff() -> Double {
    Date().timeIntervalSinceReferenceDate - cleanWindowSecs
}

// messages.log_id holds the WORKFLOW id despite its name — the cascade walks logs.message_id -> messages.id.
private func purgeLogRows(_ db: Connection, cutoff: Double) throws {
    try db.transaction {
        try db.run("""
            DELETE FROM parents WHERE message_id IN
                (SELECT message_id FROM logs WHERE started_at < ?);
            """, cutoff)
        try db.run("""
            DELETE FROM messages WHERE id IN
                (SELECT message_id FROM logs WHERE started_at < ?)
                AND id NOT IN (SELECT message_id FROM logs WHERE started_at >= ?);
            """, cutoff, cutoff)
        try db.run("DELETE FROM logs WHERE started_at < ?;", cutoff)
    }
}

private func purgeRunEndRows(_ db: Connection, cutoff: Double) throws {
    try db.run("""
        DELETE FROM notification_reads WHERE kind = 'workflow' AND ref_id IN
            (SELECT session FROM run_ends WHERE ended_at < ?);
        """, cutoff)
    try db.run("DELETE FROM run_ends WHERE ended_at < ?;", cutoff)
}

// close (not defer) settles the -wal/-shm sidecars before the caller measures.
private func purgeAndCompact(
    path: String, instancePath: String
) throws -> Bool {
    let db = try getConnection(path)
    try purgeRows(on: db, at: instancePath)
    return finishClean(on: db)
}

// WAL parks VACUUM's compacted image in -wal — the post-vacuum TRUNCATE checkpoint is what actually shrinks the file set.
private func finishClean(on db: Connection) -> Bool {
    _ = try? db.run("PRAGMA wal_checkpoint(TRUNCATE);")
    let vacuumed = (try? db.run("VACUUM;")) != nil
    _ = try? db.run("PRAGMA wal_checkpoint(TRUNCATE);")
    return vacuumed
}

#if ISOLATED_RUN_DBSIZE
// Isolated sanity run — toggle the (normally commented) ISOLATED_RUN_DBSIZE define in Package.swift.
public func testDbSizeFeature() throws {
    let dir = try isolatedDbSizeSetup()
    defer { try? FileManager.default.removeItem(atPath: dir) }
    try isolatedDbSizeCheckSize(dir)
    try isolatedDbSizeCheckPurge(dir)
    try isolatedDbSizeCheckThreshold(dir)
    print("OK. ISOLATED_RUN_DBSIZE completed.")
}

private func isolatedDbSizeSetup() throws -> String {
    print("OK. ISOLATED_RUN_DBSIZE started.")
    let dir = NSTemporaryDirectory() + "openloop-isolated-dbsize-\(UUID().uuidString)"
    try FileManager.default.createDirectory(
        atPath: dir + "/.openloop", withIntermediateDirectories: true
    )
    try LogManager.createTables(at: dir)
    print("OK. ISOLATED_RUN_DBSIZE C0: temp instance + tables.")
    return dir
}

private func isolatedDbSizeCheckSize(_ dir: String) throws {
    let base = try LogManager.logsDbPath(at: dir)
    try Data(repeating: 1, count: 4096).write(to: URL(fileURLWithPath: base + "-wal"))
    let size = LogManager.dbFilesSize(at: dir)
    guard let wal = PathIO.fileSize(atPath: base + "-wal"),
          let dbBytes = PathIO.fileSize(atPath: base) else {
        assertionFailure("the files this check just created must stat (\(base))")
        return
    }
    assert(size > 0 && size >= wal + dbBytes)
    print("OK. ISOLATED_RUN_DBSIZE C1: size \(size)B, incl. wal sidecar \(wal)B.")
}

private func isolatedInsertLog(_ dir: String, _ startedAt: Double) throws {
    try LogManager.saveLog(
        RunLog(
            success: true, took: 1, startedAt: startedAt, endedAt: startedAt + 1,
            workflowId: "wf", personaId: nil, agent: "a",
            msg: RunLog.Message(
                input: "i", output: "o",
                parents: [RunLog.Message.Parent(id: "p", text: "t")]
            )
        ),
        at: dir
    )
}

private func isolatedSeedRows(_ dir: String, _ ref: Double) throws {
    let old = ref - cleanWindowSecs - 10 * 24 * 3600
    try isolatedInsertLog(dir, old)
    try isolatedInsertLog(dir, ref)
    try LogManager.insertRunEnd(
        RunEnd(session: "s", workflowId: "wf", success: true, took: 1,
               startedAt: old, endedAt: old),
        at: dir
    )
    try GraphStore.createTables(at: dir)
    try GraphStore.insertRunLog(
        GraphRunLog(id: "r", nodeId: "n", prompt: "p", status: "success",
                    output: "o", took: 1, createdAt: old, completedAt: old),
        at: dir
    )
}

private func isolatedDbSizeCheckPurge(_ dir: String) throws {
    let ref = Date().timeIntervalSinceReferenceDate
    try isolatedSeedRows(dir, ref)
    let before = LogManager.dbFilesSize(at: dir)
    let outcome = try LogManager.cleanOldLogs(at: dir)
    try isolatedAssertPurgeOutcome(dir, outcome: outcome, before: before)
    print("OK. ISOLATED_RUN_DBSIZE C2+C3: 1 fresh log left, reclaimed \(outcome.bytesReclaimed)B.")
}

private func isolatedAssertPurgeOutcome(
    _ dir: String, outcome: LogManager.CleanOutcome, before: Int64
) throws {
    let logs = try LogManager.countLogs(instancePath: dir)
    assert(logs == 1, "fresh log must survive (count \(logs))")
    assert(outcome.vacuumed, "VACUUM must succeed on a quiescent db")
    assert(
        outcome.sizeAfter <= before,
        "sizeAfter \(outcome.sizeAfter)B > before \(before)B"
    )
}

private func isolatedDbSizeCheckThreshold(_ dir: String) throws {
    assert(LogManager.dbFilesSize(at: dir) < LogManager.cleanThresholdBytes)
    let base = try LogManager.logsDbPath(at: dir)
    _ = FileManager.default.createFile(atPath: base + "-wal", contents: nil)
    let fh = try FileHandle(forWritingTo: URL(fileURLWithPath: base + "-wal"))
    try fh.truncate(atOffset: UInt64(LogManager.cleanThresholdBytes + 1024))
    try fh.close()
    assert(LogManager.dbFilesSize(at: dir) >= LogManager.cleanThresholdBytes)
    print("OK. ISOLATED_RUN_DBSIZE C4: threshold verdicts at small / >1 GiB.")
}
#endif
