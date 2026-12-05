
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import Dispatch
import shared
import ArgumentParser

private let log = PrintLog(module: "openloop")

private let loopIntervalSecs = 60.0

private let duplicateInstanceGraceSecs = 10.0

/// How fresh `lastLoopAt` must be for another instance to count as alive — one loop beat plus grace.
private let duplicateInstanceWindowSecs = loopIntervalSecs + duplicateInstanceGraceSecs

@main
struct openloop: ParsableCommand {

    func run() throws {
#if ISOLATED_RUN_DBSIZE
        try testDbSizeFeature()
#endif
#if ISOLATED_RUN_NOTIF
        testNotificationCollapseFeatureSync()
#endif
#if ISOLATED_RUN_IDEAS
        testIdeasFeature()
#endif
#if ISOLATED_RUN
        Foundation.exit(0) // sanity check done — never start the launcher
#else
        Task.detached {
            do {
                try await prepare()

                if try await detectDuplicateInstance() { return }

                func openControlFlightWeb() async {
                    let success = try? await exec(
                        "/usr/bin/open",
                        args: ["http://localhost:54321"]
                    )
                    if success == nil {
                        _ = try? await exec(
                            "/usr/bin/xdg-open",
                            args: ["http://localhost:54321"]
                        )

                        log.info("Open control-plane in the browser: http://localhost:54321")
                    }
                }
//                await openControlFlightWeb() // Disabled ffs

                while true {
                    try await loop()

                    try await Task.sleep(for: .seconds(loopIntervalSecs))
                }
            } catch {
                openloop.exit(withError: error)
            }
        }

        dispatchMain()
#endif
    }
}

private func prepare() async throws {
    // Home is a trust boundary and this is where a project is born: refuse a
    // folder outside it before `.openloop/` is created or a service unit is
    // written — later consumers (`w2`, docker wrappers) cannot run it anyway.
    Paths.exitIfOutsideHome()

    Paths.exitIfLegacyDataFolderExists()

    prepareFolders()

    try await Launcher.registerWorker(
        workingDirectory: Paths.curDir,
        binaryPath: Paths.bin.appending("openloop")
    )
}

// NOTE: the `ideas/` FOLDER travels with the repo (a fresh clone must still
// have it), but its files are per-machine queue seats and never commit:
// `ideas/*` blanks the contents, `!ideas/.gitkeep` keeps the one seat file
// that makes the empty folder visible to git.
private let dotGitignoreContent = """
*.log
logs*
state*.json5
*.tmp
secrets.json5

# ideas/ is a shared queue, not source: keep the folder, never its contents
ideas/*
!ideas/.gitkeep
"""

private func prepareFolders() {
    let created0 = PathIO.createDirectoryIfNotExists(
        atPath: Paths.bin.string
    )
    assert(created0)

    prepareInstanceFolders(at: Paths.curDir)

    // Provision the user-global (system-wide) input folders only when the
    // share folder already exists — `openloop` running in a normal project
    // must never manufacture a global library for a user who never had one
    // (the api log folder and a hand-created share both count as "had one").
    // Running AT the share needs no second pass: the branch above prepared
    // the very same folders.
    let shareRoot = Paths.globalShareRoot
    if shareRoot != Paths.curDir,
       PathIO.isDirectoryExistent(atPath: shareRoot.string) {
        prepareInstanceFolders(at: shareRoot)
    }
}

/// `<root>/.openloop` skeleton shared by every instance — projects and the
/// global share alike (same wrapper, same layout): content folders, `bin`
/// and the state-shielding `.gitignore` (logs, state, secrets never commit;
/// `ideas/` keeps only its `.gitkeep` seat — the idea files are per-machine).
private func prepareInstanceFolders(at root: FilePath) {
    let openloop = root.appending(Paths.dataFolderName)
    let createdRoot = PathIO.createDirectoryIfNotExists(
        atPath: openloop.string
    )
    assert(createdRoot)

    let gitignorePath = openloop.appending(".gitignore")
    if !PathIO.isFileExistent(atPath: gitignorePath.string) {
        let createdGitignore = FileManager.default.createFile(
            atPath: gitignorePath.string,
            contents: Data(dotGitignoreContent.utf8)
        )
        assert(createdGitignore)
    } else {
        // Older instances: patch in `*.tmp` (node-store atomic-write debris),
        // `secrets.json5` (per-machine MCP auth keys — must never be
        // committed) and the ideas shield (keep the folder, ignore its
        // files) without touching user-added lines.
        ensureGitignoreLine("*.tmp", at: gitignorePath)
        ensureGitignoreLine("secrets.json5", at: gitignorePath)
        ensureGitignoreLine("ideas/*", at: gitignorePath)
        ensureGitignoreLine("!ideas/.gitkeep", at: gitignorePath)
    }

    for name in ["workflows", "personas", "knowledge", "bin", "nodes", "ideas"] {
        let created = PathIO.createDirectoryIfNotExists(
            atPath: openloop.appending(name).string
        )
        assert(created)
    }

    // Git cannot track an empty folder: `.gitkeep` is the seat that keeps the
    // ideas folder in a fresh clone, and `!ideas/.gitkeep` above is what
    // keeps that one file committable while `ideas/*` hides everything else.
    let gitkeep = openloop.appending("ideas").appending(".gitkeep")
    if !PathIO.isFileExistent(atPath: gitkeep.string) {
        let createdGitkeep = FileManager.default.createFile(
            atPath: gitkeep.string,
            contents: Data()
        )
        assert(createdGitkeep)
    }
}

/// Append `line` to an existing `.openloop/.gitignore` if it is not there
/// yet. Read-check-append — never rewrites content the user added.
private func ensureGitignoreLine(_ line: String, at path: FilePath) {
    guard let text = try? String(contentsOfFile: path.string, encoding: .utf8) else { return }
    let lines = text.split(separator: "\n").map(String.init)
    if lines.contains(line) { return }
    let patched = text.hasSuffix("\n") ? text + line + "\n" : text + "\n" + line + "\n"
    try? patched.write(toFile: path.string, atomically: true, encoding: .utf8)
}

private func detectDuplicateInstance() async throws -> Bool {
    guard let existing = try await FileLoader.loadInstanceState(at: Paths.curDir.string) else {
        return false
    }

    let elapsed = Date().timeIntervalSinceReferenceDate - existing.lastLoopAt
    guard elapsed < duplicateInstanceWindowSecs else {
        return false
    }

    let tsBefore = existing.lastLoopAt

    try await Task.sleep(for: .seconds(duplicateInstanceWindowSecs))

    guard let recheck = try await FileLoader.loadInstanceState(at: Paths.curDir.string) else {
        return false
    }

    if recheck.lastLoopAt != tsBefore {
        log.warn("Another openloop instance is active (pid \(recheck.pid)). Exiting.")
        return true
    }

    return false
}

private func checkDuplicateInLoop() async throws -> Bool {
    guard let existing = try await FileLoader.loadInstanceState(at: Paths.curDir.string) else {
        return false
    }

    let myPid = ProcessInfo.processInfo.processIdentifier
    let elapsed = Date().timeIntervalSinceReferenceDate - existing.lastLoopAt

    if existing.pid != Int(myPid) && elapsed < duplicateInstanceWindowSecs {
        log.warn("Another openloop instance is active (pid \(existing.pid)). Exiting.")
        return true
    }

    return false
}

private func isRunOnceWorkflow(_ w: Workflow) -> Bool {
    w.everySecs == -1
}

private func loop() async throws {
    if try await checkDuplicateInLoop() { Foundation.exit(0) }

    let all = try await readWorkflows()

    if all.isEmpty {
        log.info("Open http://localhost:54321 to create or edit workflows. Currently have 0.")
    }

    var skipped = 0
    for (id, w) in all {
        if isRunOnceWorkflow(w) {
            if await state.launchedOnce(id) {
                continue
            }
        } else {
            guard w.everySecs > 0 else {
                skipped += 1
                continue
            }

            if await state.isRunning(id) {
                continue
            }
            let last = await state.lastLaunch(id)
            guard Int(Date().timeIntervalSince(last)) > w.everySecs else {
                continue
            }
        }

        await state.markLaunched(id)
        if isRunOnceWorkflow(w) {
            await state.markLaunchedOnce(id)
        }
        // fire-and-forget: the defer inside still runs — the discard just says so out loud
        _ = Task.detached {
            defer {
                Task {
                    await state.markCompleted(id)
                }
            }

            _ = try await runWorkflow(id, w)
        }
    }

    if skipped > 0 {
        log.info("Skipped \(skipped) manual workflows (everySecs = 0)")
    }

    try await FileLoader.saveInstaneState(
        InstanceState(
            lastLoopAt: Date().timeIntervalSinceReferenceDate,
            activeRunningWorkflows: await state.countRunnint(),
            inactiveWorkflows: skipped,
            pid: Int(ProcessInfo.processInfo.processIdentifier)
        )
    )
}

private func runWorkflow(
    _ id: String, _ w: Workflow
) async throws -> WorkflowResult? {
    log.info("Start workflow: \(id)")

    let res = try await subprocess(
        FilePath(NSHomeDirectory())
            .appending(".local")
            .appending("bin")
            .appending("openloop-runner"),
        args: [id, w.ask],
        chroot: .init(Paths.curDir)
    )

    guard let res, res.notEmpty else {
        assertionFailure("Workflow returned empty or no response: \(id)")
        return nil
    }

    log.info("Workflow \(id): \(res)")

    return nil
}

private let state = State()

private final actor State {

    func isRunning(_ id: String) -> Bool {
        running.contains(id)
    }

    func lastLaunch(_ id: String) -> Date {
        ts[id] ?? Date.distantPast
    }

    func markLaunched(_ id: String) {
        running.insert(id)
        ts[id] = Date()
    }

    func markCompleted(_ id: String) {
        running.remove(id)
    }

    func countRunnint() -> Int {
        running.count
    }

    func launchedOnce(_ id: String) -> Bool {
        launchedOnceSet.contains(id)
    }

    func markLaunchedOnce(_ id: String) {
        launchedOnceSet.insert(id)
    }

    private var running: Set<String> = []
    private var ts: [String : Date] = [:]
    private var launchedOnceSet: Set<String> = []

}

private func readWorkflows() async throws -> [String: Workflow] {
    let root = Paths.curDir.appending(Paths.dataFolderName).appending("workflows")

    struct IdAndPath {
        let id: String
        let path: FilePath
    }

    var idAndPaths: [IdAndPath] = []
    let files = try PathIO.contentsOfDirectory(atPath: root.string)
    for file in files {
        let parts = file.components(separatedBy: ".")
        guard parts.count == 2, parts.last == shared.json, let id = parts.first else {
            continue
        }
        let path = root.appending(file)
        guard PathIO.isFileExistent(atPath: path.string) else {
            continue
        }
        idAndPaths.append(IdAndPath(id: id, path: path))
    }

    var result: [String: Workflow] = [:]
    for idAndPath in idAndPaths {
        let w: Workflow
        do {
            w = try await FileLoader.loadWorkflowAtPath(idAndPath.path)
        } catch {
            throw ValidationError("Workflow '\(idAndPath.id)' at: \(idAndPath.path) has invalid JSON. Error: \(error.localizedDescription)")
        }

        result[idAndPath.id] = w
    }

    return result
}

#if ISOLATED_RUN_NOTIF
// The notification suite is async (the idea-file read is an awaited flock'd read) — same sync bridge as the ideas one.
private func testNotificationCollapseFeatureSync() {
    let done = DispatchSemaphore(value: 0)
    Task.detached {
        do { try await testNotificationCollapseFeature() }
        catch { assertionFailure("ISOLATED_RUN_NOTIF failed: \(error)") }
        done.signal()
    }
    done.wait()
}
#endif

#if ISOLATED_RUN_IDEAS
// Isolated sanity run — enable via the ISOLATED_RUN_IDEAS + ISOLATED_RUN defines in Package.swift.
private func testIdeasFeature() {
    let done = DispatchSemaphore(value: 0)
    Task.detached {
        do { try await testIdeasFeatureSteps() }
        catch { assertionFailure("ISOLATED_RUN_IDEAS failed: \(error)") }
        done.signal()
    }
    done.wait() // run() is sync — bridge the async steps before dispatchMain
}

private func testIdeasFeatureSteps() async throws {
    print("OK. ISOLATED_RUN_IDEAS started.")
    let root = FilePath(NSTemporaryDirectory() + "openloop-isolated-ideas-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(atPath: root.string) }
    prepareInstanceFolders(at: root)
    let dir = root.appending(Paths.dataFolderName).appending("ideas")
    assert(PathIO.isDirectoryExistent(atPath: dir.string), "ideas folder must be provisioned like personas")
    print("OK. ISOLATED_RUN_IDEAS C1: ideas folder provisioned.")
    let gitignorePath = root.appending(Paths.dataFolderName).appending(".gitignore")
    let rules = (try? String(contentsOfFile: gitignorePath.string, encoding: .utf8)) ?? ""
    assert(rules.contains("ideas/*") && rules.contains("!ideas/.gitkeep"),
           "the ideas folder is gitignored as a folder-with-a-seat: contents off, .gitkeep on")
    assert(PathIO.isFileExistent(atPath: dir.appending(".gitkeep").string),
           "the ideas folder must carry a .gitkeep seat so an empty clone still has it")
    print("OK. ISOLATED_RUN_IDEAS C2: ideas folder carries a .gitkeep seat and a contents-only gitignore.")
    try await testIdeaRoundTrip(through: dir)
    print("OK. ISOLATED_RUN_IDEAS completed.")
}

private func testIdeaRoundTrip(through dir: FilePath) async throws {
    let fp = dir.appending("idea.\(json)")
    try await FileLoader.saveIdea(Idea(text: "sanity", workflowId: "wf", createdAt: 1), at: fp)
    let back = try await FileLoader.loadIdeaAtPath(fp)
    assert(back.text == "sanity" && back.workflowId == "wf", "idea round-trip through the ideas folder")
}
#endif
