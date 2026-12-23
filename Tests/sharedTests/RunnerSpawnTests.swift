import XCTest
import SystemPackage
import shared

/// Pins the composition the runner's own spawn uses — `openloop-runner` is born locked into the
/// topmost parent project, runs with its working directory at the active project, and its CLI args
/// ride verbatim — the same folder rule the yolo launchers mount, and the same composition
/// RunnerBridge (the api / openloop CLI) and w2 (the team builder) share.
final class RunnerSpawnTests: XCTestCase {

    // The runner's CLI contract rides through the wrapper verbatim: workflowId, ask, and the
    // optional --resume-from are positional args after the script path and the cwd — the runner
    // never sees the wrapper.
    func testRunnerSpawnArgsRidePositionalAfterTheCwd() {
        let args = lockedSpawnArgs(
            script: FilePath("/tmp/bin/openloop-runner"),
            args: ["wf-id", "the ask with spaces", "--resume-from", "session-123"],
            cwd: "/tmp/active-project"
        )
        XCTAssertEqual(args.first, "-c")
        XCTAssertEqual(args[2], "/tmp/bin/openloop-runner")
        XCTAssertEqual(args[3], "/tmp/active-project")
        XCTAssertEqual(Array(args.dropFirst(4)), ["wf-id", "the ask with spaces", "--resume-from", "session-123"])
    }

    // The full composition: born locked into the topmost parent, running with its working
    // directory at the active project, env riding through the wrapper to the runner.
    func testRunnerSpawnBornInTopmostParentRunsInTheActiveProject() async throws {
        let root = tempDir()
        defer { try? FileManager.default.removeItem(atPath: root) }
        let top = (root as NSString).appendingPathComponent("top-project")
        let leaf = (top as NSString).appendingPathComponent("active-project")
        try makeProject(top)
        try makeProject(leaf)
        let runner = (top as NSString).appendingPathComponent("openloop-runner")
        let body = "#!/bin/bash\npwd -P\nprintf \"ARGS: %s\\n\" \"$*\"\nprintf \"MICROTASK: %s\\n\" \"$OPENLOOP_MICROTASK_ID\"\n"
        try body.write(toFile: runner, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: runner)

        let lock = topmostParentChroot(for: leaf)
        XCTAssertEqual(lock.string, top, "the runner is born locked into the topmost parent project, not the leaf")

        let args = lockedSpawnArgs(
            script: FilePath(runner),
            args: ["wf-id", "the ask with spaces", "--resume-from", "session-123"],
            cwd: leaf
        )
        let res = try await execDetailed(
            "/bin/bash",
            args: args,
            chroot: lock.string,
            env: [microtaskIdEnv: "microtask-xyz"]
        )
        XCTAssertTrue(res.success, "a runner that exits 0 reads as success")
        let realLeaf = PathIO.realPath(atPath: leaf) ?? leaf
        XCTAssertTrue(res.stdout?.contains(realLeaf) ?? false, "the runner runs with its working directory at the active project, not the chroot")
        XCTAssertTrue(res.stdout?.contains("ARGS: wf-id the ask with spaces --resume-from session-123") ?? false, "the runner CLI args ride through verbatim, in order")
        XCTAssertTrue(res.stdout?.contains("MICROTASK: microtask-xyz") ?? false, "OPENLOOP_MICROTASK_ID rides through the wrapper to the runner")
    }

    // A dead runner (non-zero exit) must read as failed — the RunnerBridge caller contract — not a completed run.
    func testDeadRunnerReadsAsFailed() async throws {
        let root = tempDir()
        defer { try? FileManager.default.removeItem(atPath: root) }
        let top = (root as NSString).appendingPathComponent("top-project")
        let leaf = (top as NSString).appendingPathComponent("active-project")
        try makeProject(top)
        try makeProject(leaf)
        let runner = (top as NSString).appendingPathComponent("openloop-runner")
        try "#!/bin/bash\nprintf \"some output\\n\"\nexit 3\n".write(toFile: runner, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: runner)

        let lock = topmostParentChroot(for: leaf)
        let args = lockedSpawnArgs(script: FilePath(runner), args: ["wf-id", "the ask"], cwd: leaf)
        let res = try await execDetailed("/bin/bash", args: args, chroot: lock.string)
        XCTAssertFalse(res.success, "a dead runner must read as failed, not as a completed run")
        XCTAssertEqual(res.exitCode, 3)
    }

    // MARK: helpers

    private func tempDir() -> String {
        let dir = NSTemporaryDirectory() + "openloop-runner-spawn-\(UUID().uuidString)"
        try! FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        return dir
    }

    private func makeProject(_ path: String) throws {
        let dir = (path as NSString).appendingPathComponent(".openloop")
        try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    }
}
