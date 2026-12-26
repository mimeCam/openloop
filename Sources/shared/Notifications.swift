import Foundation
import SQLite
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif

/// Anything above this is a unix-ms figure, not the on-disk reference-date stamp.
private let referenceDateStampCeiling = 10_000_000_000.0

/// One notification derived from an instance's own state: `kind` + `refId`.
/// "workflow" → the run session, "node_run"/"session_run" → the graph_run_logs row id, "idea_done" → the idea id.
public struct NotificationItem: Sendable, Equatable {

    public let kind: String
    public let refId: String
    public let workflowId: String?
    public let nodeId: String?
    public let prompt: String?
    public let success: Bool
    public let took: Int?
    public let endedAt: Double
    public let read: Bool

    public init(
        kind: String, refId: String, workflowId: String?, nodeId: String?,
        prompt: String?, success: Bool, took: Int?, endedAt: Double, read: Bool
    ) {
        self.kind = kind
        self.refId = refId
        self.workflowId = workflowId
        self.nodeId = nodeId
        self.prompt = prompt
        self.success = success
        self.took = took
        self.endedAt = endedAt
        self.read = read
    }
}

/// The persisted kind of a graph run-log row; absence of a marker means "node_run".
public struct NotificationKindMarker: Sendable, Equatable {
    public let runId: String
    public let kind: String
    public let session: String?
    public let workflowId: String?

    public init(runId: String, kind: String, session: String?, workflowId: String?) {
        self.runId = runId
        self.kind = kind
        self.session = session
        self.workflowId = workflowId
    }
}

/// Reads notifications straight out of the per-instance state — no ledger, no poller.
public enum Notifications {

    public static let listLimit = 100

    public static func list(limit: Int = listLimit, at instancePath: String) async throws -> [NotificationItem] {
        let hasDb = PathIO.isFileExistent(atPath: try LogManager.logsDbPath(at: instancePath))
        var items: [NotificationItem] = []
        if hasDb {
            try LogManager.createTables(at: instancePath)
            items += try await rawItems(at: instancePath)
        }
        items += await ideaItems(at: instancePath)
        let blocked = items.filter { $0.kind == "idea_blocked" }.sorted { $0.endedAt > $1.endedAt }
        let rest = items.filter { $0.kind != "idea_blocked" }.sorted { $0.endedAt > $1.endedAt }
        items = blocked + rest
        // No db = nothing was ever marked read here (the markers live in it) — everything reads unread.
        let readSets = hasDb ? try readSets(at: instancePath) : [:]
        for i in items.indices {
            items[i] = marked(items[i], readSets: readSets)
        }
        return Array(items.prefix(limit))
    }

    public static func unreadCount(at instancePath: String) async -> Int {
        var count = 0
        for item in (try? await list(at: instancePath)) ?? [] where !item.read { count += 1 }
        return count
    }

    public static func markRead(
        kind: String, refId: String, at instancePath: String
    ) throws {
        guard try provisionMarkers(at: instancePath) else { return }
        try LogManager.markNotificationRead(kind: kind, refId: refId, at: instancePath)
    }

    /// "All" means all: the run rows AND the finished shelf, whose markers live nowhere else.
    public static func markAllRead(at instancePath: String) async throws {
        let retired = await ideaItems(at: instancePath).filter { $0.kind == "idea_done" }
        guard try provisionMarkers(at: instancePath) else { return }
        try LogManager.markAllNotificationsRead(at: instancePath)
        for item in retired {
            try LogManager.markNotificationRead(kind: item.kind, refId: item.refId, at: instancePath)
        }
    }

    /// An ack provisions the markers' home instead of silently no-opping; false = a ghost instance, never a 500.
    private static func provisionMarkers(at instancePath: String) throws -> Bool {
        guard PathIO.isDirectoryExistent(atPath: Paths.objectsRoot(forInstance: instancePath).string) else {
            return false
        }
        try LogManager.createTables(at: instancePath)
        return true
    }

    private static func rawItems(at instancePath: String) async throws -> [NotificationItem] {
        try await workflowItems(at: instancePath) + nodeRunItems(at: instancePath)
    }

    /// The ideas' finished shelf, derived from the idea files — the executor's `done` state IS the event.
    private static func ideaItems(at instancePath: String) async -> [NotificationItem] {
        let dir = Paths.objectsRoot(forInstance: instancePath).appending("ideas")
        guard PathIO.isDirectoryExistent(atPath: dir.string),
              let files = try? PathIO.contentsOfDirectory(atPath: dir.string) else { return [] }
        var items: [NotificationItem] = []
        for file in files where file.hasSuffix(".\(json)") {
            if let item = await ideaItem(file: file, in: dir) { items.append(item) }
        }
        return items
    }

    private static func ideaItem(file: String, in dir: FilePath) async -> NotificationItem? {
        guard let idea = await FileLoader.loadIdeaIfReadable(dir.appending(file)) else { return nil }
        switch idea.state {
        case .done:
            let moment = retirementMoment(of: idea)
            return ideaNotification(kind: "idea_done", refId: ideaMarkerKey(id: String(file.dropLast(".\(json)".count)), endedAt: moment),
                                    idea: idea, moment: moment, success: true)
        case .blocked:
            guard let last = idea.miniSubtasks.last, last.result == .blocked, last.feedback == nil else { return nil }
            return ideaNotification(kind: "idea_blocked", refId: last.id, idea: idea,
                                    moment: idea.lastExecutedAt ?? idea.createdAt, success: false)
        case .idle, .running, .paused:
            return nil
        }
    }

    /// The moment a retirement dings: `done_at`, else the last claim, else creation — the ideas page paints this chain.
    private static func retirementMoment(of idea: Idea) -> Double {
        if let doneAt = idea.doneAt { return doneAt }
        if let lastClaim = idea.lastExecutedAt { return lastClaim }
        return idea.createdAt
    }

    private static func readSets(at instancePath: String) throws -> [String: Set<String>] {
        [
            "workflow": try LogManager.fetchReadNotificationRefs(kind: "workflow", at: instancePath),
            "node_run": try LogManager.fetchReadNotificationRefs(kind: "node_run", at: instancePath),
            "session_run": try LogManager.fetchReadNotificationRefs(kind: "session_run", at: instancePath),
            "idea_done": try LogManager.fetchReadNotificationRefs(kind: "idea_done", at: instancePath)
        ]
    }

    private static func marked(
        _ item: NotificationItem, readSets: [String: Set<String>]
    ) -> NotificationItem {
        // A blocked idea is answered with feedback, never marked read; a kind readSets does not carry is unknown — unread.
        let read = item.kind == "idea_blocked" ? false : readSets[item.kind]?.contains(item.refId) ?? false
        return NotificationItem(
            kind: item.kind, refId: item.refId, workflowId: item.workflowId,
            nodeId: item.nodeId, prompt: item.prompt, success: item.success,
            took: item.took, endedAt: item.endedAt, read: read
        )
    }

    private static func workflowItems(at instancePath: String) async throws -> [NotificationItem] {
        let microtasks = await microtaskTexts(at: instancePath)
        return try LogManager.fetchRunEnds(since: 0, at: instancePath).map { end in
            NotificationItem(
                kind: "workflow", refId: end.session, workflowId: end.workflowId,
                nodeId: nil, prompt: ask(forSession: end.session, at: instancePath, microtasks: microtasks),
                success: end.success, took: end.took, endedAt: end.endedAt, read: false
            )
        }
    }

    /// Display text for a session's original ask, for callers that store it
    /// once (follow-up seeding, as run-0's prompt) rather than re-derive it
    /// on every list. Same resolution as the workflow notification's `ask`:
    /// the workflow-level row only, micro-task text for idea runs.
    public static func originalAsk(
        forSession session: String, at instancePath: String
    ) async -> String? {
        ask(forSession: session, at: instancePath, microtasks: await microtaskTexts(at: instancePath))
    }

    /// Manual runs show the user's own ask; idea-launched runs show the
    /// micro-task they served. The idea run's stored `input` is the
    /// executor's synthesized run prompt ("THE IDEA … THE MICRO-TASK …"),
    /// an execution prompt like a persona's — never display text. Its
    /// `messages.task_id` pairs it with the micro-task in the idea file;
    /// if that file is unreadable, the micro-task section is lifted from
    /// the stored prompt rather than showing the prompt itself.
    private static func ask(
        forSession session: String, at instancePath: String, microtasks: [String: String]
    ) -> String? {
        if let hit = try? LogManager.fetchFirstWorkflowAskAndTaskId(session: session, at: instancePath),
           let taskId = hit.taskId {
            if let task = microtasks[taskId] { return task }
            return microtaskText(fromRunPrompt: hit.input)
        }
        // No `task_id` (manual run, or an interrupted-run relaunch that
        // resumes without the env var): a stored run prompt still yields
        // its micro-task, a plain ask is shown as-is.
        let ask = (try? LogManager.fetchFirstWorkflowAsk(session: session, at: instancePath)).flatMap { $0 }
        return ask.flatMap { microtaskText(fromRunPrompt: $0) ?? $0 }
    }

    /// Micro-task id → text, from every readable idea file in the instance.
    /// Loaded once per `list`, never per workflow item.
    private static func microtaskTexts(at instancePath: String) async -> [String: String] {
        let dir = Paths.objectsRoot(forInstance: instancePath).appending("ideas")
        guard PathIO.isDirectoryExistent(atPath: dir.string),
              let files = try? PathIO.contentsOfDirectory(atPath: dir.string) else { return [:] }
        var texts: [String: String] = [:]
        for file in files where file.hasSuffix(".\(json)") {
            let idea = await FileLoader.withReadRetry {
                await FileLoader.loadIdeaIfReadable(dir.appending(file))
            }
            guard let idea else { continue }
            for entry in idea.miniSubtasks { texts[entry.id] = entry.task }
        }
        return texts
    }

    /// Fallback for a run prompt whose idea file is gone/unreadable: the
    /// micro-task rides between the header and the closing backtick in
    /// `microtaskRunPrompt` (IdeaHistory). Nil when the shape is absent —
    /// a wrong prompt is worse than no prompt.
    private static func microtaskText(fromRunPrompt input: String) -> String? {
        guard let header = input.range(of: "THE MICRO-TASK (current scope):\n`\n"),
              let end = input[header.upperBound...].range(of: "\n`") else { return nil }
        let task = String(input[header.upperBound..<end.lowerBound])
        return task.notEmpty ? task : nil
    }

    private static func nodeRunItems(at instancePath: String) throws -> [NotificationItem] {
        guard let logs = try? GraphStore.fetchTerminalRunLogs(since: 0, at: instancePath) else { return [] }
        guard logs.notEmpty else { return [] }
        guard let markers = try? LogManager.fetchNotificationKinds(at: instancePath) else {
            assertionFailure("notification_kinds must exist — list() created it via LogManager.createTables")
            return []
        }
        // "Latest wins": collapse BEFORE sort/limit — a busy thread can't eat the budget.
        return latestPerCollapseKey(logs, markers: markers)
            .map { item(for: $0, marker: markers[$0.id]) }
    }
}

private func ideaNotification(kind: String, refId: String, idea: Idea, moment: Double, success: Bool) -> NotificationItem {
    NotificationItem(kind: kind, refId: refId, workflowId: idea.workflowId, nodeId: nil,
                     prompt: idea.text, success: success, took: nil, endedAt: moment, read: false)
}

/// One id + one retirement moment = one receipt: a re-done idea is a NEW event and must ding again.
/// TODO: expose the bare idea id as its own field once the ideas page grows the `?idea=<id>` deep link.
/// `endedAt` is the ON-DISK reference-date stamp, so the suffix is that figure in ms — never unix ms.
public func ideaMarkerKey(id: String, endedAt: Double) -> String {
    assert(endedAt < referenceDateStampCeiling, "the key takes the reference-date stamp, never unix ms")
    return "\(id)@\(Int64(endedAt * 1000))"
}

// MARK: "Latest wins" collapse pipeline
// Kind lives with the notification, not the run log: session-anchored rows carry a marker, marker-less rows are node runs.
private func item(
    for log: GraphRunLog, marker: NotificationKindMarker?
) -> NotificationItem {
    NotificationItem(
        kind: markerKind(marker), refId: log.id,
        workflowId: marker?.workflowId,
        nodeId: log.nodeId, prompt: log.prompt,
        success: log.status == "success", took: log.took,
        endedAt: endedAt(log), read: false
    )
}

// Absence of a marker means "node_run" (NotificationKindMarker doc).
private func markerKind(_ marker: NotificationKindMarker?) -> String {
    switch marker?.kind {
    case .some(let kind): return kind
    case nil: return "node_run"
    }
}

// One card per parent item — latest wins; adding a kind → extend the switch, pin with a test.
private func collapseKey(
    _ log: GraphRunLog, marker: NotificationKindMarker?
) -> String {
    switch marker?.kind {
    case .some("session_run"):
        return "session_run:" + sessionAnchor(log, marker)
    case nil, .some("node_run"):
        return "node_run:" + nodeRunKey(log)
    case .some(let kind):
        return "\(kind):\(log.id)" // unknown kind — never collapse
    }
}

// NULL root = a legacy row — it keys alone, never merges.
private func nodeRunKey(_ log: GraphRunLog) -> String {
    switch log.rootRunId {
    case .some(let root): return root
    case nil: return log.id
    }
}

// insertSessionRunLog writes the session UUID into the marker in the SAME transaction — nil = contract break.
private func sessionAnchor(
    _ log: GraphRunLog, _ marker: NotificationKindMarker?
) -> String {
    guard let session = marker?.session else {
        assertionFailure("session_run marker on run \(log.id) lacks its session UUID")
        return log.nodeId // release path: the node_id anchor holds the same UUID
    }
    return session
}

private func latestPerCollapseKey(
    _ logs: [GraphRunLog], markers: [String: NotificationKindMarker]
) -> [GraphRunLog] {
    Dictionary(grouping: logs, by: { collapseKey($0, marker: markers[$0.id]) })
        .compactMap { $0.value.max { endedAt($0) < endedAt($1) } }
}

private func endedAt(_ log: GraphRunLog) -> Double {
    guard let completedAt = log.completedAt else {
        assertionFailure("fetchTerminalRunLogs guarantees completed_at (IS NOT NULL) — contract broke for \(log.id)")
        return log.createdAt
    }
    return completedAt
}

#if ISOLATED_RUN_NOTIF
// Isolated sanity run — toggle the (normally commented) ISOLATED_RUN_NOTIF + ISOLATED_RUN defines in Package.swift.
#if !DEBUG
#error("assert() compiles out under -O: this suite would print `completed` while checking nothing. Build debug (or drop the define for release).")
#endif
public func testNotificationCollapseFeature() async throws {
    let dir = try isolatedNotifSetup()
    defer { try? FileManager.default.removeItem(atPath: dir) }
    try await isolatedNotifOneConversationOneDing(dir)
    try await isolatedNotifRunsStaySeparate(dir)
    try await isolatedNotifReDing(dir)
    try await isolatedNotifMarkAll(dir)
    try await isolatedNotifIdeaDone(dir)
    try await isolatedNotifMarkAllClearsTheShelf(dir)
    try await isolatedNotifReDoneReDings(dir)
    try await isolatedNotifAckWithoutDb()
    print("OK. ISOLATED_RUN_NOTIF completed. C8.")
}

private func isolatedNotifSetup() throws -> String {
    print("OK. ISOLATED_RUN_NOTIF started.")
    let dir = NSTemporaryDirectory() + "openloop-isolated-notif-\(UUID().uuidString)"
    try FileManager.default.createDirectory(
        atPath: dir + "/.openloop", withIntermediateDirectories: true
    )
    try LogManager.createTables(at: dir)
    print("OK. ISOLATED_RUN_NOTIF C0: temp instance + tables.")
    return dir
}

// updateRunLog stamps the wall clock — seed sessions above it via now + offsets, or the sort hides them.
private let isolatedNotifT0 = Date().timeIntervalSinceReferenceDate

private func isolatedNotifOneConversationOneDing(_ dir: String) async throws {
    for (i, at) in [10.0, 20.0, 30.0].enumerated() {
        try isolatedNotifSessionTurn("t\(i)", session: "s1", at: isolatedNotifT0 + at, dir: dir)
    }
    let items = try await Notifications.list(at: dir)
    assert(items.count == 1 && items[0].refId == "t2")
    let unread = await Notifications.unreadCount(at: dir)
    assert(unread == 1)
    print("OK. ISOLATED_RUN_NOTIF C1: 3 turns on one session → 1 item (t2), unread=1.")
}

private func isolatedNotifRunsStaySeparate(_ dir: String) async throws {
    for i in 0...1 {
        try isolatedNotifNodeTurn("r\(i)", root: "r\(i)", dir: dir)
        try isolatedNotifNodeTurn("r\(i)a", root: "r\(i)", dir: dir)
    }
    let runs = try await Notifications.list(at: dir).filter { $0.kind == "node_run" }
    assert(
        runs.count == 2 && runs.allSatisfy { $0.refId.hasSuffix("a") },
        "got \(runs.map { "\($0.refId)@\($0.endedAt)" })"
    )
    print("OK. ISOLATED_RUN_NOTIF C2: 2 Runs of one node → 2 items, one per Run.")
}

private func isolatedNotifReDing(_ dir: String) async throws {
    try await Notifications.markAllRead(at: dir)
    let cleared = await Notifications.unreadCount(at: dir)
    assert(cleared == 0)
    try isolatedNotifSessionTurn("t3", session: "s1", at: isolatedNotifT0 + 60, dir: dir)
    let top = try await Notifications.list(at: dir).first
    assert(top?.refId == "t3" && top?.read == false, "top = \(String(describing: top?.refId))")
    let reDinged = await Notifications.unreadCount(at: dir)
    assert(reDinged == 1)
    print("OK. ISOLATED_RUN_NOTIF C3: all read → new turn re-dings the ONE card (t3).")
}

private func isolatedNotifMarkAll(_ dir: String) async throws {
    try await Notifications.markAllRead(at: dir)
    let clearedAgain = await Notifications.unreadCount(at: dir)
    assert(clearedAgain == 0)
    try isolatedNotifSessionTurn("u1", session: "s2", at: isolatedNotifT0 + 70, dir: dir)
    let unread = try await Notifications.list(at: dir).filter { !$0.read }
    assert(unread.count == 1 && unread[0].refId == "u1")
    print("OK. ISOLATED_RUN_NOTIF C4: markAllRead holds; 2nd conversation → 1 new unread.")
}

/// A retired idea is its own notification, keyed on its retirement moment — see `ideaMarkerKey`.
private func isolatedNotifIdeaDone(_ dir: String) async throws {
    try await Notifications.markAllRead(at: dir) // C4 leaves one ding — clear the board so the count below is this check's
    try FileManager.default.createDirectory(
        atPath: dir + "/.openloop/ideas", withIntermediateDirectories: true
    )
    let ideas = FilePath(dir).appending(".openloop/ideas")
    let doneAt = isolatedNotifT0 + 80
    try await FileLoader.saveIdea(
        Idea(text: "nightly dark-mode", workflowId: "wf", createdAt: 1, state: .done, doneAt: doneAt),
        at: ideas.appending("retired.\(json)")
    )
    try await FileLoader.saveIdea(
        Idea(text: "still rotating", workflowId: "wf", createdAt: 1, state: .idle),
        at: ideas.appending("live.\(json)")
    )
    let items = try await Notifications.list(at: dir).filter { $0.kind == "idea_done" }
    let key = ideaMarkerKey(id: "retired", endedAt: doneAt)
    assert(items.count == 1 && items[0].refId == key && items[0].prompt == "nightly dark-mode"
           && items[0].success && abs(items[0].endedAt - doneAt) < 0.001,
           "only the DONE idea dings, keyed on its retirement moment — got \(items)")
    let dings = await Notifications.unreadCount(at: dir)
    assert(dings == 1, "a finished idea counts as one unread ding")
    try Notifications.markRead(kind: "idea_done", refId: key, at: dir)
    let read = try await Notifications.list(at: dir).filter { $0.kind == "idea_done" }
    assert(read.count == 1 && read[0].read, "the read marker lands on the composite key")
    print("OK. ISOLATED_RUN_NOTIF C5: a DONE idea is a notification (unread → read, keyed on its moment).")
}

/// "Mark all read" clears the finished shelf too — the button says ALL.
private func isolatedNotifMarkAllClearsTheShelf(_ dir: String) async throws {
    let ideas = FilePath(dir).appending(".openloop/ideas")
    try await FileLoader.saveIdea(
        Idea(text: "second retirement", workflowId: "wf", createdAt: 1, state: .done, doneAt: isolatedNotifT0 + 90),
        at: ideas.appending("second.\(json)")
    )
    let before = await Notifications.unreadCount(at: dir)
    assert(before == 1, "one fresh retirement = one unread ding, got \(before)")
    try await Notifications.markAllRead(at: dir)
    let after = await Notifications.unreadCount(at: dir)
    assert(after == 0, "mark-all clears the idea_done row as well — got \(after) unread")
    try await FileLoader.saveIdea(
        Idea(text: "third retirement", workflowId: "wf", createdAt: 1, state: .done, doneAt: isolatedNotifT0 + 95),
        at: ideas.appending("third.\(json)")
    )
    let later = await Notifications.unreadCount(at: dir)
    assert(later == 1, "a retirement AFTER mark-all still dings — the bulk marker never pre-marks the future")
    print("OK. ISOLATED_RUN_NOTIF C5b: mark-all clears the shelf; a later retirement still dings.")
}

/// `resume` clears `done_at` and the next `Y` stamps a new one — the second retirement must re-ding.
private func isolatedNotifReDoneReDings(_ dir: String) async throws {
    try await Notifications.markAllRead(at: dir) // C5b leaves one ding
    let fp = FilePath(dir).appending(".openloop/ideas/retired.\(json)")
    try await FileLoader.saveIdea( // what POST .../resume writes: back in the rotation, no stamp
        Idea(text: "nightly dark-mode", workflowId: "wf", createdAt: 1, state: .idle), at: fp)
    let again = isolatedNotifT0 + 99
    try await FileLoader.saveIdea( // ...and retired a second time, with a NEW stamp
        Idea(text: "nightly dark-mode", workflowId: "wf", createdAt: 1, state: .done, doneAt: again), at: fp)
    let dings = try await Notifications.list(at: dir).filter { $0.kind == "idea_done" && !$0.read }
    assert(dings.count == 1 && dings[0].refId == ideaMarkerKey(id: "retired", endedAt: again),
           "a re-done idea re-dings — got \(dings.map(\.refId))")
    print("OK. ISOLATED_RUN_NOTIF C5c: a re-done idea re-dings (no marker outlives its retirement).")
}

/// A project can hold a finished idea and no logs.db at all — its ack must provision the markers' home.
private func isolatedNotifAckWithoutDb() async throws {
    let dir = NSTemporaryDirectory() + "openloop-isolated-notif-nodb-\(UUID().uuidString)"
    defer { try? FileManager.default.removeItem(atPath: dir) }
    let ideas = FilePath(dir).appending(".openloop/ideas")
    try FileManager.default.createDirectory(atPath: ideas.string, withIntermediateDirectories: true)
    try await FileLoader.saveIdea(
        Idea(text: "no runs here", workflowId: "wf", createdAt: 1, state: .done, doneAt: isolatedNotifT0 + 100),
        at: ideas.appending("lonely.\(json)")
    )
    let db = FilePath(try LogManager.logsDbPath(at: dir))
    assert(!PathIO.isFileExistent(atPath: db.string), "fixture: no db, ever")
    let unread = await Notifications.unreadCount(at: dir)
    assert(unread == 1, "the retirement dings even with no db")
    try await Notifications.markAllRead(at: dir)
    assert(PathIO.isFileExistent(atPath: db.string), "the ack provisioned the db")
    let cleared = await Notifications.unreadCount(at: dir)
    assert(cleared == 0, "the shelf cleared — got \(cleared) unread")
    print("OK. ISOLATED_RUN_NOTIF C5d: a db-less project can still ack its finished ideas.")
}

private func isolatedNotifSessionTurn(
    _ id: String, session: String, at: Double, dir: String
) throws {
    try GraphStore.createTables(at: dir)
    try GraphStore.insertSessionRunLog(
        GraphRunLog(
            id: id, nodeId: session, prompt: "p", status: "success",
            output: "o", took: 1, createdAt: at, completedAt: at
        ),
        session: session, workflowId: "wf", at: dir
    )
}

// insertRunLog drops completed_at — the terminal stamp comes from updateRunLog (wall clock).
private func isolatedNotifNodeTurn(_ id: String, root: String, dir: String) throws {
    try GraphStore.insertRunLog(
        GraphRunLog(
            id: id, nodeId: "n1", prompt: "p", status: "progress",
            output: nil, took: nil, createdAt: isolatedNotifT0, completedAt: nil,
            rootRunId: root
        ),
        at: dir
    )
    try GraphStore.updateRunLog(id: id, status: "success", output: "o", took: 1, at: dir)
}
#endif
