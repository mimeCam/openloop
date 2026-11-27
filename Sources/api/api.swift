import Vapor
import shared
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif

private let apiPort = 54321
private let maxRequestBodySize: ByteCount = "2mb"

@main
struct api {
    static func main() async throws {
#if ISOLATED_RUN_SWEEPS
        await testSweepsSanity()
#endif
#if ISOLATED_RUN_IDEAS
        try await IdeaHandler.runIsolatedSanity()
        try await IdeaExecutor.runIsolatedSanity()
#endif
#if ISOLATED_RUN_RUNNING_SINCE
        try await InstanceHandler.runIsolatedRunningSinceSanity()
#endif
#if ISOLATED_RUN
        Foundation.exit(0) // sanity check done — never start the server
#else
        try await Launcher.registerAPI(
            binaryPath: Paths.bin.appending("openloop-api"),
            port: apiPort
        )

        var env = try Environment.detect()
        try LoggingSystem.bootstrap(from: &env)

        let app = try await Application.make(env)

        do {
            try await configure(app)
            try await app.execute()
        } catch {
            app.logger.report(error: error)
            try? await app.asyncShutdown()
            throw error
        }

        try await app.asyncShutdown()
#endif
    }
}

private func configure(_ app: Application) async throws {
    app.routes.defaultMaxBodySize = maxRequestBodySize

    let publicPath: String
#if DEBUG
    // Serve Public/ live from the repo — #filePath survives any checkout location.
    // The trailing separator is load-bearing: the "/" route concatenates "index.html" onto this string
    // (and the release branch below ends in "/" too), so without it a debug build 500s on the home page.
    let local = FilePath(#filePath).removingLastComponent().appending("Public").string + "/"
    if isDirectoryExistent(atPath: local) {
        publicPath = local
    } else {
        fatalError("Could not find Public directory at \(local)")
    }
#else
    publicPath = NSHomeDirectory() + "/.local/bin/Public/"
#endif

    app.logger.info("app.directory.publicDirectory: \(app.directory.publicDirectory)")
    app.logger.info("publicPath: \(publicPath)")

    // noCache: browsers must revalidate every asset (ETag turns unchanged files
    // into cheap 304s). browserDefault heuristic caching once let a client
    // run a stale notifications.js after the fix had shipped — the page
    // kept reporting itself "broken" until the cache happened to expire.
    app.middleware.use(FileMiddleware(publicDirectory: publicPath, cachePolicy: .noCache))

    app.get { req async throws in //req async -> Response in
        let response = try await req.fileio.asyncStreamFile(at: publicPath + "index.html")
        response.headers.cacheControl = .init(noCache: true) // revalidate, same as FileMiddleware
        return response
    }

    let api = app.grouped("api")
    let instances = api.grouped("instances")

    // Instances endpoints
    instances.get { req async throws in
        try await InstanceHandler().getAll(req: req)
    }
    instances.post(":id", "launch") { req async throws in
        try await InstanceHandler().launch(req: req)
    }
    instances.delete(":id") { req async throws in
        try await InstanceHandler().unload(req: req)
    }
    instances.post(":id", "disable") { req async throws in
        try await InstanceHandler().disable(req: req)
    }
    instances.post(":id", "stop") { req async throws in
        try await InstanceHandler().stop(req: req)
    }
    instances.delete(":id", "delete") { req async throws in
        try await InstanceHandler().delete(req: req)
    }
    // Old-log purge + VACUUM — the db-size gauge's remedy
    instances.post(":id", "clean") { req async throws in
        try await InstanceHandler().clean(req: req)
    }
    // Global-share provisioning — the home page's create cell POSTs here
    // when no worker is registered at the share (the handler re-checks and
    // 409s otherwise, so the route is safe to call blind).
    instances.post("global", "create") { req async throws in
        try await InstanceHandler().createGlobalShare(req: req)
    }

    // Workflows endpoints
    instances.grouped(":id", "workflows").get { req async throws in
        try await WorkflowHandler().getAll(req: req)
    }
    instances.grouped(":id", "workflows").post { req async throws in
        try await WorkflowHandler().create(req: req)
    }
    instances.grouped(":id", "workflows", ":wid").get { req async throws in
        try await WorkflowHandler().getOne(req: req)
    }
    instances.grouped(":id", "workflows", ":wid").put { req async throws in
        try await WorkflowHandler().update(req: req)
    }

    // Runs endpoints
    instances.grouped(":id", "workflows", ":wid", "runs").get { req async throws in
        try await RunHandler().getAll(req: req)
    }

    // Personas endpoints
    instances.grouped(":id", "personas").get { req async throws in
        try await PersonaHandler().getAll(req: req)
    }
    instances.grouped(":id", "personas").post { req async throws in
        try await PersonaHandler().create(req: req)
    }
    instances.grouped(":id", "personas", ":pid").get { req async throws in
        try await PersonaHandler().getOne(req: req)
    }
    instances.grouped(":id", "personas", ":pid").put { req async throws in
        try await PersonaHandler().update(req: req)
    }
    instances.grouped(":id", "personas", ":pid").delete { req async throws in
        try await PersonaHandler().delete(req: req)
    }

    // TODO: - stage 3: idea DELETE, "run it now" (pause/resume + the file-state executor have landed)
    instances.grouped(":id", "ideas").get { req async throws in
        try await IdeaHandler().getAll(req: req)
    }
    instances.grouped(":id", "ideas").post { req async throws in
        try await IdeaHandler().create(req: req)
    }
    // The project-level ideas lever — "engine" is a fixed word under :iid: routing-kit resolves constants before parameters, and idea ids are UUIDs.
    instances.grouped(":id", "ideas", "engine").get { req async throws in
        try await IdeaHandler().projectEngineState(req: req)
    }
    instances.grouped(":id", "ideas", "engine").post("pause") { req async throws in
        try await IdeaHandler().projectEnginePause(req: req)
    }
    instances.grouped(":id", "ideas", "engine").post("resume") { req async throws in
        try await IdeaHandler().projectEngineResume(req: req)
    }
    instances.grouped(":id", "ideas", ":iid").post("pause") { req async throws in
        try await IdeaHandler().pause(req: req)
    }
    instances.grouped(":id", "ideas", ":iid").post("resume") { req async throws in
        try await IdeaHandler().resume(req: req)
    }

    // Persona logs endpoint
    instances.grouped(":id", "logs", "personas").get { req async throws in
        try await LogHandler().getPersonaLogs(req: req)
    }

    // Workflow logs endpoint
    instances.grouped(":id", "logs", "workflows", ":workflowId").get { req async throws in
        try await LogHandler().getWorkflowLogs(req: req)
    }

    // Session logs endpoint
    instances.grouped(":id", "logs", "sessions", ":session").get { req async throws in
        try await LogHandler().getSessionLogs(req: req)
    }

    // Workflow delete endpoint
    instances.grouped(":id", "workflows", ":wid").delete { req async throws in
        try await WorkflowHandler().delete(req: req)
    }

    // Instance files endpoint
    instances.get(":id", "files") { req async throws in
        try await FilesHandler().listFiles(req: req)
    }

    // Knowledge file endpoints
    let knowledgeBase = instances.grouped(":id", "personas", ":pid", "knowledge")
    knowledgeBase.get { req async throws in
        try await KnowledgeHandler().listFiles(req: req)
    }
    knowledgeBase.get("**") { req async throws in
        try await KnowledgeHandler().readFile(req: req)
    }
    knowledgeBase.put("**") { req async throws in
        try await KnowledgeHandler().writeFile(req: req)
    }
    knowledgeBase.delete("**") { req async throws in
        try await KnowledgeHandler().deleteFile(req: req)
    }

    // Graph endpoints
    api.get("ideas") { req async throws in
        try await IdeaHandler().getQueue(req: req)
    }
    // The machine-level ideas-engine lever: pause = "no new turns"; a turn in flight runs to its end.
    api.get("ideas", "engine") { req async throws in
        try await IdeaHandler().engineState(req: req)
    }
    api.post("ideas", "engine", "pause") { req async throws in
        try await IdeaHandler().enginePause(req: req)
    }
    api.post("ideas", "engine", "resume") { req async throws in
        try await IdeaHandler().engineResume(req: req)
    }
    api.get("agents") { req async throws in
        try await GraphHandler().agents(req: req)
    }
    let graph = instances.grouped(":id", "graph")
    graph.get { req async throws in
        try await GraphHandler().list(req: req)
    }
    graph.get("nodes") { req async throws in
        try await GraphHandler().ladderNodes(req: req)
    }
    graph.post { req async throws in
        try await GraphHandler().create(req: req)
    }
    instances.grouped(":id", "graph", ":nid").put { req async throws in
        try await GraphHandler().update(req: req)
    }
    instances.grouped(":id", "graph", ":nid").post("summary") { req async throws in
        try await GraphHandler().regenSummary(req: req)
    }
    instances.grouped(":id", "graph", ":nid").post("run") { req async throws in
        try await GraphHandler().run(req: req)
    }
    instances.grouped(":id", "graph", ":nid").put("runs", ":rid") { req async throws in
        try await GraphHandler().updateRun(req: req)
    }
    instances.grouped(":id", "graph", ":nid").post("runs", ":rid", "retry") { req async throws in
        try await GraphHandler().retryRun(req: req)
    }
    instances.grouped(":id", "graph", ":nid").delete("runs", ":rid") { req async throws in
        try await GraphHandler().deleteRun(req: req)
    }
    instances.grouped(":id", "graph", ":nid").post("runs", ":rid", "split") { req async throws in
        try await GraphHandler().splitRun(req: req)
    }
    instances.grouped(":id", "graph", ":nid").post("runs", "squeeze") { req async throws in
        try await GraphHandler().squeezeRun(req: req)
    }
    instances.grouped(":id", "graph", ":nid").get("logs") { req async throws in
        try await GraphHandler().logs(req: req)
    }
    instances.grouped(":id", "graph", ":nid").delete { req async throws in
        try await GraphHandler().delete(req: req)
    }

    // Workflow session follow-up endpoints — rows anchor on the session UUID in graph_run_logs (":nid" routes 404 on it)
    instances.grouped(":id", "graph", "sessions", ":sid").get("logs") { req async throws in
        try await GraphHandler().sessionLogs(req: req)
    }
    instances.grouped(":id", "graph", "sessions", ":sid").post("run") { req async throws in
        try await GraphHandler().sessionRun(req: req)
    }
    instances.grouped(":id", "graph", "sessions", ":sid").post("seed") { req async throws in
        try await GraphHandler().sessionSeed(req: req)
    }
    instances.grouped(":id", "graph", "sessions", ":sid").post("runs", ":rid", "retry") { req async throws in
        try await GraphHandler().sessionRetryRun(req: req)
    }
    instances.grouped(":id", "graph", "sessions", ":sid").delete("runs", ":rid") { req async throws in
        try await GraphHandler().sessionDeleteRun(req: req)
    }
    instances.grouped(":id", "graph", "sessions", ":sid").post("runs", "squeeze") { req async throws in
        try await GraphHandler().sessionSqueezeRun(req: req)
    }

    // Manual workflows endpoints
    instances.grouped(":id", "manual-workflows", "validate").post { req async throws in
        try await ManualWorkflowHandler().validate(req: req)
    }
    instances.grouped(":id", "manual-workflows").get { req async throws in
        try await ManualWorkflowHandler().getAll(req: req)
    }
    instances.grouped(":id", "manual-workflows").post { req async throws in
        try await ManualWorkflowHandler().launch(req: req)
    }
    instances.grouped(":id", "manual-workflows", ":runid").get { req async throws in
        try await ManualWorkflowHandler().getOne(req: req)
    }
    instances.grouped(":id", "manual-workflows", ":runid").delete { req async throws in
        try await ManualWorkflowHandler().delete(req: req)
    }

    // Notifications endpoints (per instance — derived from its logs.db;
    // powers /notifications.html + the home header badge)
    instances.grouped(":id", "notifications").get { req async throws in
        try await NotificationHandler().list(req: req)
    }
    instances.grouped(":id", "notifications", "read-all").post { req async throws in
        try await NotificationHandler().markAllRead(req: req)
    }
    instances.grouped(":id", "notifications", ":kind", ":ref", "read").post { req async throws in
        try await NotificationHandler().markRead(req: req)
    }

    bootSweepInterruptedRuns(logger: app.logger)
    bootIdeaExecutor(logger: app.logger)
}

// MARK: - Idea executor boot (the 24/7 round-robin)

private func bootIdeaExecutor(logger: Logger) {
    Task.detached {
        // Sweep BEFORE the first tick: a tick that sees one of OUR stale claims bails for the whole machine.
        await IdeaExecutor.sweepStaleClaimsAtBoot(logger: logger)
        await IdeaExecutor.loop(logger: logger)
    }
}

// MARK: - Boot sweep (interrupted-run reconciliation)

/// At boot the in-RAM liveness registry died with the process — every running-looking row is stale; flip before first paint, detached + logged.
private func bootSweepInterruptedRuns(logger: Logger) {
    Task.detached {
        do {
            for instancePath in try await Launcher.listWorkers() {
                await sweepInterruptedRunsAtBoot(instancePath, logger: logger)
            }
        } catch {
            logger.error("boot sweep: worker enumeration failed: \(error)")
        }
    }
}

private func sweepInterruptedRunsAtBoot(_ instancePath: String, logger: Logger) async {
    guard PathIO.isFileExistent(atPath: GraphStore.dbPath(at: instancePath)) else { return }
    do {
        let flips = try await GraphStore.sweepInterruptedRuns(at: instancePath) { _ in false }
        logger.info("boot sweep: \(flips) interrupted row(s) flipped at \(instancePath)")
    } catch {
        logger.error("boot sweep failed at \(instancePath): \(error)")
    }
}

#if ISOLATED_RUN_SWEEPS
/// Isolated-run sanity (convention: `.openloop/inplace-sanity-testing-howto.md`, define in Package.swift) — each pass seeds a FRESH instance dir (same run ids twice would violate the pk).
private func testSweepsSanity() async {
    print("OK. ISOLATED_RUN_SWEEPS started.")
    let dead = try! await sweepSeededTempDir(isLive: { _ in false }, assertTerminal: true)
    assert(dead == 5, "all five stale shapes flip under a dead oracle, got \(dead)")
    print("OK. ISOLATED_RUN_SWEEPS checkpoint 1 (dead oracle flips all).")
    let live = try! await sweepSeededTempDir(isLive: { _ in true }, assertTerminal: false)
    assert(live == 0, "a live oracle flips nothing, got \(live)")
    print("OK. ISOLATED_RUN_SWEEPS completed (live oracle spares all).")
}

private func sweepSeededTempDir(
    isLive: (String) async -> Bool, assertTerminal: Bool
) async throws -> Int {
    let dir = NSTemporaryDirectory() + "openloop-sweeps-\(UUID().uuidString)"
    try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(atPath: dir) }
    try GraphStore.createTables(at: dir)
    seedStaleRuns(dir)
    let flips = try await GraphStore.sweepInterruptedRuns(at: dir, isLive: isLive)
    if assertTerminal { assertSweptTerminal(dir) }
    return flips
}

private func seedStaleRuns(_ dir: String) {
    try! GraphStore.insertNode(GraphNode(
        id: "n1", parentId: nil, prompt: "p", agent: "a", status: "progress",
        output: nil, took: nil, mcp: nil, createdAt: 1, completedAt: nil
    ), at: dir)
    try! GraphStore.insertNode(GraphNode(
        id: "n2", parentId: nil, prompt: "p", agent: "a", status: "summarizing",
        output: "answer", took: 1, mcp: nil, createdAt: 1, completedAt: nil
    ), at: dir)
    try! GraphStore.insertRunLog(GraphRunLog(
        id: "r1", nodeId: "n1", prompt: "p", status: "progress",
        output: nil, took: nil, createdAt: 1, completedAt: nil
    ), at: dir)
    try! GraphStore.insertRunLog(GraphRunLog(
        id: "r2", nodeId: "n2", prompt: "p", status: "summarizing",
        output: "answer", took: 1, createdAt: 1, completedAt: nil
    ), at: dir)
    try! GraphStore.insertSessionRunLog(GraphRunLog(
        id: "s1", nodeId: "sess-1", prompt: "p", status: "summarizing",
        output: "answer", took: 1, createdAt: 1, completedAt: nil
    ), session: "sess-1", workflowId: "wf", at: dir)
}

private func assertSweptTerminal(_ dir: String) {
    let nodes = try! GraphStore.fetchNodes(at: dir).reduce(into: [:]) { $0[$1.id] = $1 }
    assert(nodes["n1"]?.status == "failed" && nodes["n1"]?.output == GraphStore.interruptedOutputToken)
    assert(nodes["n2"]?.status == "answered")
    assert(try! GraphStore.runLog(id: "r1", at: dir)?.status == "failed")
    assert(try! GraphStore.runLog(id: "r1", at: dir)?.completedAt != nil, "completed_at gates notifications")
    assert(try! GraphStore.runLog(id: "r2", at: dir)?.status == "answered")
    assert(try! GraphStore.runLog(id: "s1", at: dir)?.status == "failed", "session summarizing never answers")
}
#endif

private func isDirectoryExistent(atPath path: String) -> Bool {
    var isDirectory = ObjCBool(false)
    let exists = FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory)
    return exists && isDirectory.boolValue
}
