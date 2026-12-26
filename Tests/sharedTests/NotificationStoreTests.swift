import XCTest
import SystemPackage
import shared

final class NotificationStoreTests: XCTestCase {

    var instanceDir: String!

    override func setUpWithError() throws {
        instanceDir = NSTemporaryDirectory() + "openloop-notif-\(UUID().uuidString)/proj"
        try FileManager.default.createDirectory(
            atPath: instanceDir + "/.openloop", withIntermediateDirectories: true
        )
        try LogManager.createTables(at: instanceDir)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(
            atPath: (instanceDir as NSString).deletingLastPathComponent
        )
    }

    private func runEnd(_ session: String, endedAt: Double) throws {
        try LogManager.insertRunEnd(
            RunEnd(
                session: session, workflowId: "wf", success: true, took: 3,
                startedAt: endedAt - 3, endedAt: endedAt
            ),
            at: instanceDir
        )
    }

    func testEmptyInstanceHasNoNotifications() async throws {
        let items = try await Notifications.list(at: instanceDir)
        let unread = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(items, [])
        XCTAssertEqual(unread, 0)
    }

    func testMissingDbIsEmpty() async throws {
        let ghost = instanceDir + "/ghost"
        let items = try await Notifications.list(at: ghost)
        let unread = await Notifications.unreadCount(at: ghost)
        XCTAssertEqual(items, [])
        XCTAssertEqual(unread, 0)
    }

    func testRunEndsAppearAsUnreadWorkflowNotifications() async throws {
        try runEnd("s1", endedAt: 100)
        try runEnd("s2", endedAt: 200)
        let items = try await Notifications.list(at: instanceDir)
        let unread = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(items.map(\.refId), ["s2", "s1"])
        XCTAssertTrue(items.allSatisfy { !$0.read && $0.kind == "workflow" })
        XCTAssertEqual(unread, 2)
    }

    func testWorkflowItemCarriesOriginalAsk() async throws {
        try seedMessage(session: "s1", input: "fix the bug", startedAt: 90)
        try seedMessage(session: "s1", input: "follow-up ask", startedAt: 95)
        try runEnd("s1", endedAt: 100)
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.first?.prompt, "fix the bug")
    }

    func testWorkflowItemWithoutSavedAskHasNilPrompt() async throws {
        try runEnd("s1", endedAt: 100)
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.first?.prompt, nil)
    }

    // Resumed run: the workflow-level row is written at resume time, after the
    // original attempt's persona rows — the notification must still show the
    // user's ask, not the first persona's assembled prompt.
    func testResumedWorkflowItemShowsUserAskNotPersonaPrompt() async throws {
        try seedMessage(session: "s1", input: "# Task (your scope)\n# Teammates & Teams\n# Instructions",
                        startedAt: 90, personaId: "p1")
        try seedMessage(session: "s1", input: "fix the bug", startedAt: 110)
        try runEnd("s1", endedAt: 120)
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.first?.prompt, "fix the bug")
    }

    func testWorkflowItemWithOnlyPersonaRowsHasNilPrompt() async throws {
        try seedMessage(session: "s1", input: "# Task (your scope)", startedAt: 90, personaId: "p1")
        try runEnd("s1", endedAt: 100)
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.first?.prompt, nil)
    }

    // Idea-launched run: the workflow-level row's input is the executor's
    // synthesized run prompt, not the micro-task. The notification must
    // show the micro-task's own text, resolved via messages.task_id.
    func testIdeaWorkflowItemShowsMicrotaskNotRunPrompt() async throws {
        try seedMessage(session: "s1", input: "# Task (your scope)\n# Teammates & Teams\n# Instructions",
                        startedAt: 90, personaId: "p1")
        try seedMessage(session: "s1", input: microtaskRunPromptText(idea: "nightly dark-mode", task: "wire the toggle"),
                        startedAt: 110, taskId: "step-1")
        try await seedIdeaWithMicrotask("dark-mode", taskId: "step-1", task: "wire the toggle")
        try runEnd("s1", endedAt: 120)
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.first?.prompt, "wire the toggle")
    }

    // Same, with the idea file gone: the micro-task is lifted from the
    // stored run prompt, never the whole prompt.
    func testIdeaWorkflowItemWithoutIdeaFileShowsMicrotaskNotRunPrompt() async throws {
        try seedMessage(session: "s1", input: microtaskRunPromptText(idea: "nightly dark-mode", task: "wire the toggle"),
                        startedAt: 110, taskId: "step-1")
        try runEnd("s1", endedAt: 120)
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.first?.prompt, "wire the toggle")
    }

    // No `task_id` either (interrupted-run relaunch resumes without the
    // env var): the micro-task is still lifted from the stored run prompt.
    func testIdeaWorkflowItemWithoutTaskIdShowsMicrotaskNotRunPrompt() async throws {
        try seedMessage(session: "s1", input: microtaskRunPromptText(idea: "nightly dark-mode", task: "wire the toggle"),
                        startedAt: 110)
        try runEnd("s1", endedAt: 120)
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.first?.prompt, "wire the toggle")
    }

    // Follow-up seed (GraphHandler.seedSessionRun) stores originalAsk as
    // run-0's prompt — the PROMPT cell in workflow-log and the session_run
    // notification both read that stored row verbatim, so the shared
    // resolution must match the workflow notification's.
    func testOriginalAskForResumedRunShowsUserAskNotPersonaPrompt() async throws {
        try seedMessage(session: "s1", input: "# Task (your scope)\n# Teammates & Teams\n# Instructions",
                        startedAt: 90, personaId: "p1")
        try seedMessage(session: "s1", input: "fix the bug", startedAt: 110)
        let ask = await Notifications.originalAsk(forSession: "s1", at: instanceDir)
        XCTAssertEqual(ask, "fix the bug")
    }

    func testOriginalAskForIdeaRunShowsMicrotaskNotRunPrompt() async throws {
        try seedMessage(session: "s1", input: microtaskRunPromptText(idea: "nightly dark-mode", task: "wire the toggle"),
                        startedAt: 110, taskId: "step-1")
        try await seedIdeaWithMicrotask("dark-mode", taskId: "step-1", task: "wire the toggle")
        let ask = await Notifications.originalAsk(forSession: "s1", at: instanceDir)
        XCTAssertEqual(ask, "wire the toggle")
    }

    func testOriginalAskForIdeaRunWithoutIdeaFileExtractsMicrotask() async throws {
        try seedMessage(session: "s1", input: microtaskRunPromptText(idea: "nightly dark-mode", task: "wire the toggle"),
                        startedAt: 110, taskId: "step-1")
        let ask = await Notifications.originalAsk(forSession: "s1", at: instanceDir)
        XCTAssertEqual(ask, "wire the toggle")
    }

    func testOriginalAskWithOnlyPersonaRowsIsNil() async throws {
        try seedMessage(session: "s1", input: "# Task (your scope)", startedAt: 90, personaId: "p1")
        let ask = await Notifications.originalAsk(forSession: "s1", at: instanceDir)
        XCTAssertNil(ask)
    }

    private func microtaskRunPromptText(idea: String, task: String) -> String {
        // Mirrors IdeaExecutor's microtaskRunPrompt — the stored run input.
        """
        THE IDEA (verbatim, only for context):
        `
        \(idea)
        `

        You are working on ONE micro-task scoped to that idea — do only this micro-task, not the whole idea. The idea above is context only: use it to understand what the micro-task means, but do not implement the rest of the idea.

        THE MICRO-TASK (current scope):
        `
        \(task)
        `
        """
    }

    private func seedIdeaWithMicrotask(_ id: String, taskId: String, task: String) async throws {
        let dir = FilePath(instanceDir).appending(".openloop/ideas")
        try FileManager.default.createDirectory(atPath: dir.string, withIntermediateDirectories: true)
        try await FileLoader.saveIdea(
            Idea(text: "nightly dark-mode", workflowId: "wf", createdAt: 1, state: .idle,
                 miniSubtasks: [MiniSubtask(id: taskId, task: task)]),
            at: dir.appending("\(id).\(json)"))
    }

    private func seedMessage(session: String, input: String, startedAt: Double, personaId: String? = nil, taskId: String? = nil) throws {
        try LogManager.saveLog(
            RunLog(
                success: true, took: 1, startedAt: startedAt, endedAt: startedAt + 1,
                workflowId: "wf", personaId: personaId, agent: "a",
                msg: .init(input: input, output: "ok", parents: [], taskId: taskId),
                session: session, level: nil
            ),
            at: instanceDir
        )
    }

    func testMarkReadHidesFromUnreadButKeepsInList() async throws {
        try runEnd("s1", endedAt: 100)
        try Notifications.markRead(kind: "workflow", refId: "s1", at: instanceDir)
        let items = try await Notifications.list(at: instanceDir)
        let unread = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(items.count, 1)
        XCTAssertTrue(items[0].read)
        XCTAssertEqual(unread, 0)
    }

    func testMarkAllReadCoversWorkflowAndNodeRuns() async throws {
        try runEnd("s1", endedAt: 100)
        try completedNodeRun(id: "rl1")
        let before = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(before, 2)
        try await Notifications.markAllRead(at: instanceDir)
        let after = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(after, 0)
        let kept = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(kept.count, 2)
    }

    func testNodeRunItemShape() async throws {
        try completedNodeRun(id: "rl1", status: "failed")
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.count, 1)
        XCTAssertEqual(items[0].kind, "node_run")
        XCTAssertEqual(items[0].nodeId, "n1")
        XCTAssertFalse(items[0].success)
        XCTAssertEqual(items[0].prompt, "p")
    }

    private func completedNodeRun(id: String, root: String? = nil, status: String = "success") throws {
        try GraphStore.createTables(at: instanceDir)
        try GraphStore.insertRunLog(
            GraphRunLog(
                id: id, nodeId: "n1", prompt: "p", status: "progress",
                output: nil, took: nil, createdAt: 50, completedAt: nil,
                rootRunId: root
            ),
            at: instanceDir
        )
        try GraphStore.updateRunLog(
            id: id, status: status, output: "ok", took: 2, at: instanceDir
        )
    }

    // ── Session follow-up notifications (kind "session_run") ───────────────
    // graph_run_logs.node_id is overloaded: session-anchored rows (workflow
    // follow-up turns) carry a notification_kinds marker; kind comes from
    // the marker, never from the id.

    private func completedSessionRun(id: String, session: String, status: String = "success") throws {
        try GraphStore.createTables(at: instanceDir)
        try GraphStore.insertSessionRunLog(
            GraphRunLog(
                id: id, nodeId: session, prompt: "p", status: "progress",
                output: nil, took: nil, createdAt: 50, completedAt: nil
            ),
            session: session, workflowId: "wf", at: instanceDir
        )
        try GraphStore.updateRunLog(
            id: id, status: status, output: "ok", took: 2, at: instanceDir
        )
    }

    func testSessionRunMarkerChangesKindAndCarriesWorkflow() async throws {
        try runEnd("s1", endedAt: 100)
        try completedNodeRun(id: "rl1")
        try completedSessionRun(id: "sr1", session: "s1")
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.count, 3)
        let sessionItem = items.first { $0.refId == "sr1" }
        XCTAssertEqual(sessionItem?.kind, "session_run")
        XCTAssertEqual(sessionItem?.workflowId, "wf")
        XCTAssertEqual(sessionItem?.nodeId, "s1") // the session UUID anchor
        XCTAssertTrue(sessionItem?.success ?? false)
        // the plain node run stays a node run
        XCTAssertEqual(items.first { $0.refId == "rl1" }?.kind, "node_run")
    }

    func testSeededRunStaysInvisibleWhileSummarizing() async throws {
        // Run 0 is born with completed_at set but status "summarizing" —
        // the status filter keeps it out of notifications until terminal.
        try GraphStore.createTables(at: instanceDir)
        try GraphStore.insertSessionRunLog(
            GraphRunLog(
                id: "sr0", nodeId: "s1", prompt: "p", status: "summarizing",
                output: "o", took: 1, createdAt: 50, completedAt: 51
            ),
            session: "s1", workflowId: "wf", at: instanceDir
        )
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.count, 0)
    }

    func testMarkAllReadCoversSessionRuns() async throws {
        try runEnd("s1", endedAt: 100)
        try completedSessionRun(id: "sr1", session: "s1")
        let before = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(before, 2)
        try await Notifications.markAllRead(at: instanceDir)
        let after = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(after, 0)
        // read back under its OWN kind — the COALESCE join must not fold
        // session rows into node_run markers
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.count, 2)
        XCTAssertTrue(items.allSatisfy { $0.read })
    }

    func testMarkReadAcceptsSessionRunKind() async throws {
        try completedSessionRun(id: "sr1", session: "s1")
        try Notifications.markRead(kind: "session_run", refId: "sr1", at: instanceDir)
        let items = try await Notifications.list(at: instanceDir)
        let unread = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(items.count, 1)
        XCTAssertTrue(items[0].read)
        XCTAssertEqual(unread, 0)
    }

    // MARK: "Latest wins" collapse — one card per conversation / per Run
    // Seeds carry explicit completedAt — updateRunLog would stamp the wall clock.

    private func sessionTurn(
        _ id: String, session: String, createdAt: Double, completedAt: Double
    ) throws {
        try GraphStore.createTables(at: instanceDir)
        try GraphStore.insertSessionRunLog(
            GraphRunLog(
                id: id, nodeId: session, prompt: "p-\(id)", status: "success",
                output: "ok", took: 1, createdAt: createdAt, completedAt: completedAt
            ),
            session: session, workflowId: "wf", at: instanceDir
        )
    }

    func testSessionTurnsCollapseToOneLatestWins() async throws {
        try sessionTurn("t1", session: "s1", createdAt: 10, completedAt: 11)
        try sessionTurn("t2", session: "s1", createdAt: 20, completedAt: 21)
        try sessionTurn("t3", session: "s1", createdAt: 30, completedAt: 31)
        let items = try await Notifications.list(at: instanceDir)
        let unread = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(items.map(\.refId), ["t3"])
        XCTAssertEqual(unread, 1)
    }

    func testCollapseWinnerIsMaxEndedAtNotLastRow() async throws {
        // out-of-order completion: t2 inserted last, t1 ended later — t1 wins
        try sessionTurn("t1", session: "s1", createdAt: 100, completedAt: 500)
        try sessionTurn("t2", session: "s1", createdAt: 200, completedAt: 300)
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.map(\.refId), ["t1"])
    }

    // Node-run seeds use the production seam — insertRunLog does not persist completed_at.

    func testDistinctRunsOfOneNodeStaySeparate() async throws {
        try completedNodeRun(id: "r1", root: "r1")
        try completedNodeRun(id: "r2", root: "r2")
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.map(\.refId), ["r2", "r1"])
    }

    func testTurnsWithinOneRunCollapseToOnePerRun() async throws {
        try completedNodeRun(id: "r1", root: "r1")
        try completedNodeRun(id: "r1a", root: "r1")
        try completedNodeRun(id: "r1b", root: "r1")
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.map(\.refId), ["r1b"])
    }

    func testLegacyNullRootRunsDoNotMerge() async throws {
        // pre-root-era rows: NULL root keys alone — never an accidental merge
        try completedNodeRun(id: "r1")
        try completedNodeRun(id: "r2")
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.map(\.refId), ["r2", "r1"])
    }

    func testLimitAppliesAfterCollapse() async throws {
        for s in 1...3 {
            for t in 1...4 {
                try sessionTurn(
                    "s\(s)t\(t)", session: "s\(s)",
                    createdAt: Double(s * 10 + t), completedAt: Double(s * 10 + t)
                )
            }
        }
        let items = try await Notifications.list(limit: 2, at: instanceDir)
        XCTAssertEqual(items.count, 2)
        XCTAssertEqual(Set(items.map(\.nodeId)).count, 2) // 2 conversations, not 2 turns
    }

    func testSeededRunZeroFoldsIntoConversation() async throws {
        try GraphStore.createTables(at: instanceDir)
        try GraphStore.insertSessionRunLog( // run-0: born completed, still summarizing
            GraphRunLog(
                id: "sr0", nodeId: "s1", prompt: "p", status: "summarizing",
                output: "o", took: 1, createdAt: 5, completedAt: 6
            ),
            session: "s1", workflowId: "wf", at: instanceDir
        )
        try sessionTurn("t1", session: "s1", createdAt: 10, completedAt: 11)
        try sessionTurn("t2", session: "s1", createdAt: 20, completedAt: 21)
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(items.map(\.refId), ["t2"])
    }

    func testNewTurnReDingsAndMarkAllHolds() async throws {
        try sessionTurn("t1", session: "s1", createdAt: 10, completedAt: 11)
        try Notifications.markRead(kind: "session_run", refId: "t1", at: instanceDir)
        let read = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(read, 0)
        try sessionTurn("t2", session: "s1", createdAt: 20, completedAt: 21)
        let reDinged = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(reDinged, 1) // re-ding
        try await Notifications.markAllRead(at: instanceDir)
        let cleared = await Notifications.unreadCount(at: instanceDir)
        let items = try await Notifications.list(at: instanceDir)
        XCTAssertEqual(cleared, 0)
        XCTAssertEqual(items.map(\.refId), ["t2"])
    }

    // MARK: - the finished shelf (kind "idea_done") — the DONE feature's receipt

    private func seedIdea(_ id: String, state: IdeaState, doneAt: Double?) async throws {
        let dir = FilePath(instanceDir).appending(".openloop/ideas")
        try FileManager.default.createDirectory(atPath: dir.string, withIntermediateDirectories: true)
        try await FileLoader.saveIdea(
            Idea(text: "nightly dark-mode", workflowId: "wf", createdAt: 1, state: state, doneAt: doneAt),
            at: dir.appending("\(id).\(json)"))
    }

    /// A `done` idea IS the event: unread, keyed on its retirement moment, marked read through the same POST.
    func testFinishedIdeaIsANotificationKeyedOnItsMoment() async throws {
        try await seedIdea("retired", state: .done, doneAt: 100)
        try await seedIdea("live", state: .idle, doneAt: nil)
        let items = try await Notifications.list(at: instanceDir).filter { $0.kind == "idea_done" }
        XCTAssertEqual(items.map(\.refId), [ideaMarkerKey(id: "retired", endedAt: 100)])
        XCTAssertEqual(items.first?.prompt, "nightly dark-mode")
        let unread = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(unread, 1, "only the DONE idea dings")
        try Notifications.markRead(kind: "idea_done", refId: items[0].refId, at: instanceDir)
        let read = try await Notifications.list(at: instanceDir).filter { $0.kind == "idea_done" }
        XCTAssertTrue(read[0].read, "the marker lands on the composite key")
    }

    /// "Mark all read" must clear the shelf too — the button says ALL.
    func testMarkAllReadClearsFinishedIdeas() async throws {
        try await seedIdea("retired", state: .done, doneAt: 100)
        try await Notifications.markAllRead(at: instanceDir)
        let unread = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(unread, 0, "an idea_done row the bulk statement never sees")
        try await seedIdea("later", state: .done, doneAt: 200)
        let reDinged = await Notifications.unreadCount(at: instanceDir)
        XCTAssertEqual(reDinged, 1, "a retirement after mark-all is still news")
    }

    /// `resume` clears `done_at`; a second retirement must ding again (a marker keyed on the id alone would
    /// swallow it for good).
    func testRedoneIdeaDingsAgain() async throws {
        try await seedIdea("retired", state: .done, doneAt: 100)
        try await Notifications.markAllRead(at: instanceDir)
        try await seedIdea("retired", state: .idle, doneAt: nil) // what POST .../resume writes
        try await seedIdea("retired", state: .done, doneAt: 300) // retired a second time
        let unread = try await Notifications.list(at: instanceDir).filter { $0.kind == "idea_done" && !$0.read }
        XCTAssertEqual(unread.map(\.refId), [ideaMarkerKey(id: "retired", endedAt: 300)])
    }

    func testBlockedIdeaIsANotificationKeyedOnLastStepAndAlwaysUnread() async throws {
        let dir = FilePath(instanceDir).appending(".openloop/ideas")
        try FileManager.default.createDirectory(atPath: dir.string, withIntermediateDirectories: true)
        try await FileLoader.saveIdea(
            Idea(text: "pick a colour", workflowId: "wf", createdAt: 1, state: .blocked, lastExecutedAt: 100,
                 miniSubtasks: [MiniSubtask(id: "step-9", task: "choose", result: .blocked, output: "which one?")]),
            at: dir.appending("blocked.\(json)"))
        try await FileLoader.saveIdea(
            Idea(text: "idle one", workflowId: "wf", createdAt: 1, state: .idle),
            at: dir.appending("idle.\(json)"))
        let items = try await Notifications.list(at: instanceDir).filter { $0.kind == "idea_blocked" }
        XCTAssertEqual(items.count, 1)
        XCTAssertEqual(items.first?.refId, "step-9", "refId is the last micro-task id — a re-block is a new notification")
        XCTAssertEqual(items.first?.prompt, "pick a colour")
        XCTAssertEqual(items.first?.endedAt ?? 0, 100, accuracy: 0.001)
        XCTAssertFalse(items.first?.read ?? true)
        try await Notifications.markAllRead(at: instanceDir)
        let after = try await Notifications.list(at: instanceDir).filter { $0.kind == "idea_blocked" }
        XCTAssertEqual(after.count, 1)
        XCTAssertFalse(after.first?.read ?? true, "mark-all never marks a blocked idea read")
    }

    /// A project can hold a finished idea and no logs.db at all — the ack provisions the markers' home
    /// instead of silently no-opping (a pill that never clears).
    func testAckWithoutDbProvisionsIt() async throws {
        let dir = NSTemporaryDirectory() + "openloop-notif-nodb-\(UUID().uuidString)/proj"
        try FileManager.default.createDirectory(
            atPath: dir + "/.openloop/ideas", withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(atPath: (dir as NSString).deletingLastPathComponent) }
        try await FileLoader.saveIdea(
            Idea(text: "no runs here", workflowId: "wf", createdAt: 1, state: .done, doneAt: 100),
            at: FilePath(dir).appending(".openloop/ideas/lonely.\(json)"))
        let before = await Notifications.unreadCount(at: dir)
        XCTAssertEqual(before, 1)
        try await Notifications.markAllRead(at: dir)
        XCTAssertTrue(PathIO.isFileExistent(atPath: try LogManager.logsDbPath(at: dir)), "the ack provisioned the db")
        let after = await Notifications.unreadCount(at: dir)
        XCTAssertEqual(after, 0)
    }
}
