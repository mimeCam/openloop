import Vapor
import Foundation
import shared
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
#if canImport(Glibc)
import Glibc
#endif

struct InstanceHandler: Sendable {

    func getAll(req: Request) async throws -> InstanceListResponse {
        let workerPaths = try await Launcher.listWorkers()

        // Fetch all manual workflows once (RAM-only, cheap)
        let allManual = await ManualWorkflowRegistry.shared.getAll()

        var instances: [InstanceInfo] = []
        for path in workerPaths {
            let state = try? await FileLoader.loadInstanceState(at: path)
            var stateInfo: InstanceStateInfo? = nil

            if let s = state {
                let unixMs = s.lastLoopAt.refToUnixMs
                stateInfo = InstanceStateInfo(
                    lastLoopAtUnixMs: unixMs,
                    activeRunningWorkflows: s.activeRunningWorkflows,
                    inactiveWorkflows: s.inactiveWorkflows
                )
            }

            let instanceManual = allManual.filter { $0.instancePath == path }
            let manualActive = instanceManual.filter { $0.status == "running" }.count
            let manualCompleted = instanceManual.filter { $0.status == "completed" || $0.status == "failed" }.count

            let svcStatus = computeServiceStatus(
                workingDirectory: path, state: state
            )
            let runningRuns = GraphStore.countRunningRunLogs(at: path)
            let runningSince = runningSinceUnixMs(
                graphOldestRefDate: GraphStore.oldestRunningRunLogCreatedAt(at: path),
                manual: instanceManual
            )
            let dbSize = LogManager.dbFilesSize(at: path)

            let isGlobalShare = FilePath(path) == Paths.globalShareRoot

            instances.append(InstanceInfo(
                path: path,
                parentPath: nil,
                state: stateInfo,
                manualActive: manualActive,
                manualCompleted: manualCompleted,
                unreadNotifications: await Notifications.unreadCount(at: path),
                isGlobalShare: isGlobalShare,
                configEnabled: svcStatus.configEnabled,
                processRunning: svcStatus.processRunning,
                graphMcpAuthMissing: GraphStore.mcpAuthMissingCount(at: path),
                runningGraphRuns: runningRuns.node,
                runningSessionRuns: runningRuns.session,
                runningSinceUnixMs: runningSince,
                dbSizeBytes: dbSize,
                needsClean: dbSize >= LogManager.cleanThresholdBytes,
                ideasPaused: await IdeaExecutor.projectIdeasPaused(at: path)
            ))
        }

        let parentPaths = computeParentPaths(
            instances.map { $0.path }
        )
        assert(parentPaths.count == instances.count, "computeParentPaths returns one parent per instance")
        for i in instances.indices {
            instances[i].parentPath = parentPaths[i]
        }

        return InstanceListResponse(instances: instances)
    }

    func launch(req: Request) async throws -> Response {
        let id = try extractValidatedId(req: req)
        try await serviceCall { try await Launcher.launchWorker(workingDirectory: id) }
        return Response(status: .ok)
    }

    /// Home page's create cell — makes the machine-wide share a real project.
    func createGlobalShare(req: Request) async throws -> Response {
        let workers = try await Launcher.listWorkers()
        let alreadyRegistered = workers.contains { FilePath($0) == Paths.globalShareRoot }
        guard !alreadyRegistered else {
            throw Abort(.conflict, reason: "Global share worker is already registered")
        }

        let legacy = Paths.globalShareRoot.appending(Paths.legacyDataFolderName)
        let modern = Paths.globalShareRoot.appending(Paths.dataFolderName)
        if PathIO.isDirectoryExistent(atPath: legacy.string),
           !PathIO.isDirectoryExistent(atPath: modern.string) {
            throw Abort(.conflict, reason: "Legacy \(legacy.string) exists — rename it to \(modern.string) first, then create again")
        }

        let binary = Paths.bin.appending("openloop")
        guard PathIO.isFileExistent(atPath: binary.string) else {
            throw Abort(.internalServerError, reason: "openloop binary not found at \(binary.string)")
        }

        guard PathIO.createDirectoryIfNotExists(atPath: Paths.globalShareRoot.string) else {
            throw Abort(.internalServerError, reason: "Could not create \(Paths.globalShareRoot.string)")
        }

        try await serviceCall {
            try await Launcher.registerWorker(
                workingDirectory: Paths.globalShareRoot,
                binaryPath: binary
            )
            try await Launcher.launchWorker(workingDirectory: Paths.globalShareRoot.string)
        }
        return Response(status: .ok)
    }

    func unload(req: Request) async throws -> Response {
        let id = try extractValidatedId(req: req)
        try await serviceCall { try await Launcher.stopWorker(workingDirectory: id) }
        return Response(status: .ok)
    }

    func disable(req: Request) async throws -> Response {
        let id = try extractValidatedId(req: req)
        try await serviceCall { try await Launcher.disableWorker(workingDirectory: id) }
        return Response(status: .ok)
    }

    func stop(req: Request) async throws -> Response {
        let id = try extractValidatedId(req: req)
        let state = try await FileLoader.loadInstanceState(at: id)
        try await serviceCall { try await Launcher.stopWorker(workingDirectory: id) }
        if let state {
            if state.pid > 0, let pid = Int32(exactly: state.pid) {
                // `bootout`/`stop` returns before the process is gone — a worker that
                // IS exiting must not be reported as unmanaged. `pid > 0`: a corrupt 0
                // would signal the whole process group.
                for _ in 0..<stopWaitAttempts {
                    if kill(pid, 0) != 0 { break }
                    try await Task.sleep(for: .milliseconds(stopWaitStepMs))
                }
                if kill(pid, 0) == 0 {
                    throw Abort(.conflict, reason: "worker pid \(state.pid) is still running and has no service unit — stop it by hand")
                }
            }
            try? FileManager.default.removeItem(
                atPath: FileLoader.instanceStatePath(at: id).string
            )
        }
        return Response(status: .ok)
    }

    func delete(req: Request) async throws -> Response {
        let id = try extractValidatedId(req: req)
        try await serviceCall { try await Launcher.deleteWorker(workingDirectory: id) }
        // Drop the heartbeat too, so re-registering later does not sit out the grace window.
        try? FileManager.default.removeItem(
            atPath: FileLoader.instanceStatePath(at: id).string
        )
        return Response(status: .ok)
    }

    func clean(req: Request) async throws -> CleanResponse {
        let id = try extractValidatedId(req: req)
        let outcome = try LogManager.cleanOldLogs(at: id)
        return CleanResponse(
            dbSizeBytes: outcome.sizeAfter,
            vacuumed: outcome.vacuumed,
            bytesReclaimed: outcome.bytesReclaimed
        )
    }

    private func extractValidatedId(req: Request) throws -> String {
        let id = try req.routeParam("id")
        guard PathIO.isDirectoryExistent(atPath: id) else {
            throw Abort(.notFound, headers: [:])
        }
        guard id.md5 != nil else {
            throw Abort(.badRequest, headers: [:])
        }
        return id
    }

    private func serviceCall(_ op: () async throws -> Void) async throws {
        do {
            try await op()
        } catch let error as ServiceManagerError {
            throw Abort(.internalServerError, reason: error.description)
        } catch let error as LauncherError {
            throw Abort(.internalServerError, reason: error.description)
        }
    }
}

// MARK: - instance-list derivations (file-local)

// TODO: loop lane — the worker's oldest-running stamp is RAM-only in the openloop process (State.ts) and InstanceState carries counts alone; when it grows one (decodeIfPresent migration, Model.swift's Idea precedent), fold it into this min
private func runningSinceUnixMs(graphOldestRefDate: Double?, manual: [ManualWorkflowInfo]) -> Int64? {
    minUnixMs(graphOldestRefDate?.refToUnixMs, manualOldestUnixMs(manual))
}

private func manualOldestUnixMs(_ manual: [ManualWorkflowInfo]) -> Int64? {
    manual
        .filter { $0.status == "running" }
        .map { Int64($0.startedAt.timeIntervalSince1970 * 1000) }
        .min()
}

/// No `default` on purpose — a future lane must earn its seat in this table, at compile time (IdeaHandler.inRotation precedent).
private func minUnixMs(_ a: Int64?, _ b: Int64?) -> Int64? {
    assert([a, b].compactMap { $0 }.allSatisfy { $0 > 0 },
           "a lane's epoch ms is a real unix timestamp — an idle fleet reads nil, never epoch 0 ('running since 1970' is the lie the kit's guards catch)")
    switch (a, b) {
    case let (x?, y?): return Swift.min(x, y)
    case let (x?, nil): return x
    case let (nil, y?): return y
    case (nil, nil): return nil
    }
}

private struct ServiceStatus: Sendable {
    var configEnabled: Bool
    var processRunning: Bool
}

private let workerHeartbeatStaleSeconds = 120.0

/// Stop waits this long (attempts × step) for a managed worker's exit before
/// reporting it as still running.
private let stopWaitAttempts = 20
private let stopWaitStepMs = 250

private func computeServiceStatus(
    workingDirectory: String,
    state: InstanceState?
) -> ServiceStatus {
    let enabled = Launcher.isWorkerEnabled(workingDirectory: workingDirectory)
    let running: Bool
    if let s = state {
        let age = Date().timeIntervalSinceReferenceDate - s.lastLoopAt
        running = age < workerHeartbeatStaleSeconds
    } else {
        running = false
    }
    return ServiceStatus(configEnabled: enabled, processRunning: running)
}

// O(n²) on instance count — fine for typical n < 20
private func computeParentPaths(_ paths: [String]) -> [String?] {
    let sorted = paths.sorted { $0.count < $1.count }
    return paths.map { path in findParent(for: path, among: sorted) }
}

private func findParent(for path: String, among candidates: [String]) -> String? {
    candidates
        .filter { isStrictParentPath($0, of: path) }
        .max(by: { $0.count < $1.count })
}

private func isStrictParentPath(_ candidate: String, of path: String) -> Bool {
    guard path.hasPrefix(candidate), candidate != path else { return false }
    let idx = candidate.endIndex
    return candidate.last == "/" || path[idx] == "/"
}

extension InstanceHandler {
    struct InstanceInfo: Content, Sendable {
        var path: String
        var parentPath: String?
        var state: InstanceStateInfo?
        var manualActive: Int
        var manualCompleted: Int
        var unreadNotifications: Int = 0
        var isGlobalShare: Bool = false
        var configEnabled: Bool?
        var processRunning: Bool?
        /// Graph nodes whose MCP was configured with a key this machine's
        /// secrets store doesn't hold — the home page badges the cell so the
        /// user opens the graph knowing a key is due (0 = nothing to say).
        var graphMcpAuthMissing: Int = 0
        var runningGraphRuns: Int = 0
        var runningSessionRuns: Int = 0
        var runningSinceUnixMs: Int64? = nil
        var dbSizeBytes: Int64 = 0
        var needsClean: Bool = false
        /// This project's ideas are held out of the rotation (the home cell's
        /// Ideas toggle — the /api/instances/:id/ideas/engine lever). Missing
        /// flag file = false (fail-open, same rule as the engine's).
        var ideasPaused: Bool = false
    }

    struct CleanResponse: Content, Sendable {
        var dbSizeBytes: Int64
        var vacuumed: Bool
        var bytesReclaimed: Int64
    }

    struct InstanceListResponse: Content, Sendable {
        var instances: [InstanceInfo]
    }

    struct InstanceStateInfo: Content, Sendable {
        var lastLoopAtUnixMs: Int64
        var activeRunningWorkflows: Int
        var inactiveWorkflows: Int
    }
}

#if ISOLATED_RUN_RUNNING_SINCE
// Isolated sanity run — enable via the ISOLATED_RUN_RUNNING_SINCE + ISOLATED_RUN defines in Package.swift.
extension InstanceHandler {

    static func runIsolatedRunningSinceSanity() async throws {
        print("OK. ISOLATED_RUN_RUNNING_SINCE started.")
        try checkGraphOnlyMin()
        try await checkManualOnlyMin()
        try await checkCrossLaneMin()
        checkIdleNil()
        print("OK. ISOLATED_RUN_RUNNING_SINCE completed.")
    }
}

private func checkGraphOnlyMin() throws {
    let dir = try seededRunningFixture()
    defer { try? FileManager.default.removeItem(atPath: dir) }
    assert(GraphStore.oldestRunningRunLogCreatedAt(at: dir) == 1,
           "graph lane: the oldest in-flight row (a session at ref 1) wins over the node at 50 and the terminal at 10")
    assert(runningSinceUnixMs(graphOldestRefDate: 1, manual: []) == Double(1).refToUnixMs,
           "graph lane: derivation converts once, at the edge, via the house helper")
    print("OK. ISOLATED_RUN_RUNNING_SINCE checkpoint 1 (graph-only min).")
}

private func checkManualOnlyMin() async throws {
    let dir = try freshDir()
    defer { try? FileManager.default.removeItem(atPath: dir) }
    let started = Date().addingTimeInterval(-90)
    let running = manualInfo(id: "m1", at: dir, startedAt: started, status: "running")
    let done = manualInfo(id: "m2", at: dir, startedAt: started.addingTimeInterval(-60), status: "completed")
    await ManualWorkflowRegistry.shared.add(running)
    await ManualWorkflowRegistry.shared.add(done)
    let got = runningSinceUnixMs(graphOldestRefDate: GraphStore.oldestRunningRunLogCreatedAt(at: dir), manual: [running, done])
    await ManualWorkflowRegistry.shared.remove(id: "m1")
    await ManualWorkflowRegistry.shared.remove(id: "m2")
    assert(got == Int64(started.timeIntervalSince1970 * 1000),
           "manual lane: only status running counts — the older completed run must not extend the streak")
    print("OK. ISOLATED_RUN_RUNNING_SINCE checkpoint 2 (manual-only min).")
}

private func checkCrossLaneMin() async throws {
    let dir = try freshDir()
    defer { try? FileManager.default.removeItem(atPath: dir) }
    let now = Date()
    let manualOlder = manualInfo(id: "m3", at: dir, startedAt: now.addingTimeInterval(-30), status: "running")
    await ManualWorkflowRegistry.shared.add(manualOlder)
    let manualWins = runningSinceUnixMs(
        graphOldestRefDate: now.addingTimeInterval(-10).timeIntervalSinceReferenceDate, manual: [manualOlder]
    )
    let graphWins = runningSinceUnixMs(
        graphOldestRefDate: now.addingTimeInterval(-60).timeIntervalSinceReferenceDate, manual: [manualOlder]
    )
    await ManualWorkflowRegistry.shared.remove(id: "m3")
    assert(manualWins == Int64(manualOlder.startedAt.timeIntervalSince1970 * 1000), "cross-lane: the older manual start wins")
    assert(graphWins == (now.addingTimeInterval(-60).timeIntervalSinceReferenceDate).refToUnixMs, "cross-lane: the older graph start wins")
    print("OK. ISOLATED_RUN_RUNNING_SINCE checkpoint 3 (cross-lane min).")
}

private func checkIdleNil() {
    assert(runningSinceUnixMs(graphOldestRefDate: nil, manual: []) == nil, "idle: nil-propagating min — absent, never 0")
    print("OK. ISOLATED_RUN_RUNNING_SINCE checkpoint 4 (idle → nil).")
}

private func freshDir() throws -> String {
    let dir = NSTemporaryDirectory() + "openloop-running-since-\(UUID().uuidString)"
    try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    return dir
}

private func seededRunningFixture() throws -> String {
    let dir = try freshDir()
    try GraphStore.createTables(at: dir)
    try GraphStore.insertNode(GraphNode(
        id: "a", parentId: nil, prompt: "p", agent: "a", status: "progress",
        output: nil, took: nil, mcp: nil, createdAt: 1, completedAt: nil
    ), at: dir)
    try GraphStore.insertRunLog(GraphRunLog(
        id: "n1", nodeId: "a", prompt: "p", status: "progress",
        output: nil, took: nil, createdAt: 50, completedAt: nil
    ), at: dir)
    try GraphStore.insertRunLog(GraphRunLog(
        id: "n2", nodeId: "a", prompt: "p", status: "success",
        output: nil, took: nil, createdAt: 10, completedAt: nil
    ), at: dir)
    try GraphStore.insertSessionRunLog(GraphRunLog(
        id: "s1", nodeId: "sess-1", prompt: "p", status: "progress",
        output: nil, took: nil, createdAt: 1, completedAt: nil
    ), session: "sess-1", workflowId: "wf", at: dir)
    return dir
}

private func manualInfo(id: String, at dir: String, startedAt: Date, status: String) -> ManualWorkflowInfo {
    ManualWorkflowInfo(id: id, instancePath: dir, workflowId: "wf", ask: "a", startedAt: startedAt, status: status, output: nil)
}
#endif
