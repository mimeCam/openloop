import XCTest
import SystemPackage
import shared

final class LockedSpawnTests: XCTestCase {

    // MARK: chroot resolution

    func testChrootIsTheTopmostParentProject() throws {
        let root = tempDir()
        defer { try? FileManager.default.removeItem(atPath: root) }
        let top = (root as NSString).appendingPathComponent("top-project")
        let nested = (top as NSString).appendingPathComponent("nested")
        let leaf = (nested as NSString).appendingPathComponent("leaf")
        try makeProject(top)
        try makeProject(nested)
        try FileManager.default.createDirectory(atPath: leaf, withIntermediateDirectories: true)

        let resolved = topmostParentChroot(for: leaf)
        XCTAssertEqual(resolved.string, top)
    }

    func testChrootFallsBackToTheActiveProjectWhenItHasNoParents() throws {
        let root = tempDir()
        defer { try? FileManager.default.removeItem(atPath: root) }
        let leaf = (root as NSString).appendingPathComponent("leaf-project")
        try makeProject(leaf)

        let resolved = topmostParentChroot(for: leaf)
        XCTAssertEqual(resolved.string, leaf)
    }

    // MARK: wrapper args

    func testWrapperArgsPassAllUserArgsThroughAsPositional() {
        let args = lockedSpawnArgs(
            script: FilePath("/tmp/child-script"),
            args: ["PARENT", "persona", "a prompt with spaces"],
            cwd: "/tmp/active-project"
        )
        XCTAssertEqual(args.first, "-c")
        XCTAssertTrue(args.count >= 4)
        XCTAssertTrue(args[1].contains("cd --"))
        XCTAssertEqual(args[2], "/tmp/child-script")
        XCTAssertEqual(args[3], "/tmp/active-project")
        XCTAssertEqual(Array(args.dropFirst(4)), ["PARENT", "persona", "a prompt with spaces"])
    }

    // MARK: spawn

    func testSpawnRunsInTheActiveProjectWithArgsUnmangled() async throws {
        let parent = tempDir()
        defer { try? FileManager.default.removeItem(atPath: parent) }
        let child = (parent as NSString).appendingPathComponent("active-project")
        try FileManager.default.createDirectory(atPath: child, withIntermediateDirectories: true)
        let script = (parent as NSString).appendingPathComponent("spawn-me.sh")
        let body = "#!/bin/bash\npwd -P\nprintf \"ARGS: %s\\n\" \"$*\"\n"
        try body.write(toFile: script, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: script)

        let out = try await spawnLocked(
            FilePath(script),
            args: ["parent-folder", "persona", "prompt with spaces"],
            chroot: FilePath(parent),
            cwd: child
        )
        XCTAssertNotNil(out)
        let realChild = PathIO.realPath(atPath: child) ?? child
        XCTAssertTrue(out?.contains(realChild) ?? false, "the script runs with its working directory at the active project")
        XCTAssertTrue(out?.contains("ARGS: parent-folder persona prompt with spaces") ?? false, "user args ride through verbatim, in order")
    }

    // The inner orchestrator's contract: the parent's report / piped stdin pipes through the wrapper to the script.
    func testSpawnPassesStdinThroughToTheScript() async throws {
        let parent = tempDir()
        defer { try? FileManager.default.removeItem(atPath: parent) }
        let child = (parent as NSString).appendingPathComponent("active-project")
        try FileManager.default.createDirectory(atPath: child, withIntermediateDirectories: true)
        let script = (parent as NSString).appendingPathComponent("stdin-echo.sh")
        try "#!/bin/bash\ncat\n".write(toFile: script, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: script)

        let out = try await spawnLocked(
            FilePath(script),
            args: [],
            chroot: FilePath(parent),
            cwd: child,
            stdin: "the piped parent-report payload"
        )
        XCTAssertTrue(out?.contains("the piped parent-report payload") ?? false, "stdin rides through the wrapper to the script")
    }

    // MARK: helpers

    private func tempDir() -> String {
        let dir = NSTemporaryDirectory() + "openloop-locked-spawn-\(UUID().uuidString)"
        try! FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        return dir
    }

    private func makeProject(_ path: String) throws {
        let dir = (path as NSString).appendingPathComponent(".openloop")
        try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    }
}
