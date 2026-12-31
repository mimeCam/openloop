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
#if ISOLATED_RUN_HOME
        try await testHomePageSanity()
#endif
#if ISOLATED_RUN_BLOCKS
        await runIsolatedBlocksSanity()
#endif
#if ISOLATED_RUN
        Foundation.exit(0) // sanity check done — never start the server
#else
        // BuildInfo.current is a lazy static — this line is what forces it to compute, eagerly,
        // before any serving/registering, so the reported hash/mtime come from THIS process's
        // running file — not from a path re-resolved after an install's atomic binary swap
        // (see BuildInfo).
        let buildInfo = BuildInfo.current

        let cliArguments = CommandLine.arguments.dropFirst()
        if cliArguments.first == "register" {
            let registerArguments = cliArguments.dropFirst()
            if let unknown = registerArguments.first(where: { $0 != "--print-service" }) {
                FileHandle.standardError.write(Data((
                    "openloop-api register: unknown argument '\(unknown)'\n"
                    + "Usage: openloop-api register [--print-service]\n"
                ).utf8))
                Foundation.exit(64)
            }
            if registerArguments.contains("--print-service") {
                printRegisterServiceCommand()
            } else {
                await runRegisterCommand()
            }
            return
        }

        // Create-only (see Launcher.registerAPI): a missing unit is written, an
        // existing one is the user's config and stays untouched. Never starts a
        // second copy of itself — bouncing a running api is the installer's job.
        do {
            try await Launcher.registerAPI(
                binaryPath: apiBinaryPath(),
                port: apiPort
            )
        } catch {
            print("openloop-api: service registration failed (continuing serve): \(error)")
        }

        var env = try Environment.detect()
        try LoggingSystem.bootstrap(from: &env)

        let app = try await Application.make(env)

        do {
            try await configure(app)
            app.logger.info(identityLogLine(buildInfo))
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

    let publicPath = publicDirectory()
    assertHomeExists(at: publicPath)
    app.logger.info("public directory: \(publicPath.string)")

    serveFrontend(on: app, from: publicPath)

    let api = app.grouped("api")
    let instances = api.grouped("instances")

    api.get("health") { req async throws in
        HealthHandler().get(req: req)
    }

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
    instances.grouped(":id", "ideas", ":iid").get { req async throws in
        try await IdeaHandler().getOne(req: req)
    }
    instances.grouped(":id", "ideas", ":iid", "feedback").post { req async throws in
        try await IdeaHandler().feedback(req: req)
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

    // Script block execution — the ledger's run-by-stored-id door: POST one block, run it on the host once more
    instances.grouped(":id", "blocks", ":bid").post("run") { req async throws in
        try await GraphHandler().runBlock(req: req)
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

// MARK: - Register subcommand (installer's hook — create the unit if missing, then exit)

private func apiBinaryPath() -> FilePath {
    Paths.bin.appending("openloop-api")
}

/// `register --print-service`: the exact service file a FRESH install would
/// write, on stdout, with no side effects. Same flag as `openloop
/// --print-service`. The installer diffs it against the on-disk file and warns
/// about drift — an existing file is the user's config and is never rewritten
/// (see `Launcher.registerAPI`).
private func printRegisterServiceCommand() {
    print(Launcher.apiServiceFileContents(binaryPath: apiBinaryPath(), port: apiPort))
}

/// Throws nothing: a failure writes the message to stderr and exits 1, handled by the installer.
private func runRegisterCommand() async {
    do {
        try await Launcher.registerAPI(
            binaryPath: apiBinaryPath(),
            port: apiPort
        )
    } catch {
        #if os(macOS)
        let hint = "launchctl print gui/\(getuid())/openloop.api"
        #else
        let hint = """
        systemctl --user status openloop-api.service --no-pager -l
        journalctl --user -u openloop-api.service -n 80 --no-pager
        """
        #endif
        let message = """
        openloop-api register failed: \(error)
        The api could not write its service unit (or enable a freshly created one).
        An EXISTING unit is never rewritten — if yours is fine, this failure is about the service manager:
          \(hint)
        Then re-run ./install.sh.
        """
        FileHandle.standardError.write(Data((message + "\n").utf8))
        Foundation.exit(1)
    }
}

// MARK: - Identity line

#if !ISOLATED_RUN
// The serving identity line. The installer verifies the serving build from the
// health endpoint, so the fields it keys on are validated here — never silently
// defaulted. startedAtUnixMs is legitimately absent on macOS (BuildInfo reports nil)
// and renders as unavailable, not as a fabricated number.
private func identityLogLine(_ buildInfo: BuildInfo.Snapshot) -> Logger.Message {
    guard let sha256 = buildInfo.sha256,
          let builtAtUnixMs = buildInfo.builtAtUnixMs else {
        fatalError("openloop-api: build identity unavailable — refusing to serve an unverifiable build (pid \(buildInfo.pid))")
    }
    let started = buildInfo.startedAtUnixMs.map { "\($0)ms" } ?? "unavailable (this platform reports none)"
    return "openloop-api serving on port \(apiPort) — pid \(buildInfo.pid), build \(String(sha256.prefix(12))), started \(started), built \(builtAtUnixMs)ms"
}
#endif

// MARK: - Home page (the bare address is the front door)

private let publicDirectoryName = "Public"
private let homePageFileName = "index.html"
private let woff2ContentType = HTTPMediaType(type: "font", subType: "woff2")
private let assetCachePolicy = FileMiddleware.CachePolicy.noCache
private let noCacheControl = HTTPHeaders.CacheControl(noCache: true)

private enum BundledFont: String, CaseIterable {
    case slopSans = "SlopSans.woff2"
    case inter = "InterVariable.woff2"
    case interItalic = "InterVariable-Italic.woff2"
    case jetBrainsMono = "JetBrainsMono.woff2"

    fileprivate var path: String { "/" + rawValue }

    fileprivate init?(path: String) {
        guard path.hasPrefix("/") else { return nil }
        self.init(rawValue: String(path.dropFirst()))
    }
}

private func serveFrontend(on app: Application, from publicPath: FilePath) {
    assertBundledFontsExist(at: publicPath)
    app.middleware.use(FontAssetMiddleware(publicPath: publicPath))
    app.middleware.use(assetMiddleware(for: publicPath))
    app.get { req async throws in
        let home = publicPath.appending(homePageFileName).string
        let response = try await req.fileio.asyncStreamFile(at: home)
        response.headers.cacheControl = noCacheControl
        return response
    }
}

private func assetMiddleware(for publicPath: FilePath) -> FileMiddleware {
    FileMiddleware(publicDirectory: publicPath.string, defaultFile: nil, cachePolicy: assetCachePolicy)
}

private func bundledFontFile(_ font: BundledFont, at publicPath: FilePath) -> FilePath {
    let file = publicPath.appending(font.rawValue)
    assert(file.string.hasPrefix(publicPath.string), "a bundled font must stay inside the public directory")
    return file
}

private struct FontAssetMiddleware: AsyncMiddleware {
    fileprivate let publicPath: FilePath

    fileprivate func respond(to request: Request, chainingTo next: any AsyncResponder) async throws -> Response {
        guard let font = BundledFont(path: request.url.path) else {
            return try await next.respond(to: request)
        }
        let file = bundledFontFile(font, at: publicPath)
        assert(PathIO.isFileExistent(atPath: file.string),
               "assertBundledFontsExist proved every registered font at boot — a vanished file is a broken install, never a quiet 404")
        let response = try await request.fileio.asyncStreamFile(at: file.string)
        response.headers.contentType = woff2ContentType
        response.headers.cacheControl = noCacheControl
        return response
    }
}

private func assertBundledFontsExist(at publicPath: FilePath) {
    for font in BundledFont.allCases {
        let file = bundledFontFile(font, at: publicPath)
        guard PathIO.isFileExistent(atPath: file.string) else {
            fatalError("openloop-api: no bundled font at \(file.string) — re-run ./_build_and_install_local.sh (it copies Sources/api/Public there)")
        }
    }
}

private func publicDirectory() -> FilePath {
#if DEBUG
    return repoPublicDirectory()
#else
    return installedPublicDirectory()
#endif
}

private func repoPublicDirectory() -> FilePath {
    let directory = FilePath(#filePath).removingLastComponent().appending(publicDirectoryName)
    guard PathIO.isDirectoryExistent(atPath: directory.string) else {
        fatalError("Could not find \(publicDirectoryName) directory at \(directory.string)")
    }
    return directory
}

private func installedPublicDirectory() -> FilePath {
    Paths.bin.appending(publicDirectoryName)
}

private func assertHomeExists(at publicPath: FilePath) {
    let home = publicPath.appending(homePageFileName).string
    guard PathIO.isFileExistent(atPath: home) else { fatalError(missingHomeMessage(home)) }
}

private func missingHomeMessage(_ home: String) -> String {
    """
    openloop-api: no home page at \(home).
    A release build serves the copy the installer makes at ~/.local/bin/Public/ — re-run \
    ./_build_and_install_local.sh (it copies Sources/api/Public there), then restart openloop-api.
    """
}

#if ISOLATED_RUN_HOME
private let revalidationProbeAsset = "/styles.css"
private let unknownFontProbePath = "/Nope.woff2"
private let cssContentType = HTTPMediaType(type: "text", subType: "css")

private func testHomePageSanity() async throws {
    print("OK. ISOLATED_RUN_HOME started.")
    let publicPath = publicDirectory()
    assertHomeExists(at: publicPath)
    assertBundledFontsExist(at: publicPath)
    let app = try await Application.make(.testing)
    serveFrontend(on: app, from: publicPath)
    try await assertHomePageResponse(on: app)
    try await assertMiddlewareDoesNotOwnRoot(publicPath: publicPath)
    try await assertBundledFontResponses(on: app)
    try await app.asyncShutdown()
    print("OK. ISOLATED_RUN_HOME completed.")
}

private func assertHomePageResponse(on app: Application) async throws {
    let home = try await get("/", on: app)
    let asset = try await get(revalidationProbeAsset, on: app)
    assert(home.status == .ok, "GET / must answer 200, got \(home.status)")
    assert(home.body.count > 0, "a streamed body is never empty")
    assertBothRevalidate(asset: asset, home: home)
    print("OK. ISOLATED_RUN_HOME checkpoint 1 (bare address answers 200, no-cache, non-empty).")
}

private func assertBothRevalidate(asset: Response, home: Response) {
    assert(asset.headers.cacheControl?.noCache == true, "every asset revalidates, got \(cacheControlHeader(asset))")
    assert(home.headers.cacheControl?.noCache == true, "the home page revalidates like its assets, got \(cacheControlHeader(home))")
}

private func cacheControlHeader(_ response: Response) -> String {
    String(describing: response.headers.first(name: .cacheControl))
}

private func assertBundledFontResponses(on app: Application) async throws {
    for font in BundledFont.allCases {
        let response = try await get(font.path, on: app)
        assert(response.status == .ok, "GET \(font.path) must answer 200, got \(response.status)")
        assert(response.body.count > 0, "the \(font.rawValue) body is never empty")
        assert(response.headers.contentType == woff2ContentType,
               "\(font.rawValue) must answer \(woff2ContentType), got \(String(describing: response.headers.contentType))")
        assert(response.headers.cacheControl?.noCache == true, "\(font.rawValue) revalidates like every asset, got \(cacheControlHeader(response))")
        print("OK. ISOLATED_RUN_HOME font \(font.rawValue) (200 · \(woff2ContentType) · no-cache).")
    }
    try await assertFontPassThrough(on: app)
    print("OK. ISOLATED_RUN_HOME checkpoint 3 (every bundled font answers font/woff2, pass-through keeps its own mapping).")
}

private func assertFontPassThrough(on app: Application) async throws {
    assert(BundledFont(path: unknownFontProbePath) == nil,
           "the pass-through probe must never name a registered font — the door would contradict the registry")
    let css = try await get(revalidationProbeAsset, on: app)
    assert(css.status == .ok, "GET \(revalidationProbeAsset) must answer 200, got \(css.status)")
    assert(css.headers.contentType == cssContentType,
           "pass-through assets keep FileMiddleware's mapping, got \(String(describing: css.headers.contentType))")
    let missing = try await get(unknownFontProbePath, on: app)
    assert(missing.status == .notFound, "an unknown .woff2 must fall through to 404, got \(missing.status)")
}

private func assertMiddlewareDoesNotOwnRoot(publicPath: FilePath) async throws {
    let bare = try await Application.make(.testing)
    bare.middleware.use(assetMiddleware(for: publicPath))
    let res = try await get("/", on: bare)
    assert(res.status == .notFound, "the middleware must not own / — that is the route's job")
    try await bare.asyncShutdown()
    print("OK. ISOLATED_RUN_HOME checkpoint 2 (one owner: the middleware falls through).")
}

private func get(_ path: String, on app: Application) async throws -> Response {
    let request = Request(application: app, url: URI(path: path), on: app.eventLoopGroup.next())
    return try await app.responder.respond(to: request).get()
}
#endif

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
