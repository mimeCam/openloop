import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif

public enum RunnerBridge {

    /// `resumeFrom` reuses a died run's session (steps that landed return cached outputs); `microtaskId` rides as `OPENLOOP_MICROTASK_ID`, never the prompt.
    public static func runWorkflowViaRunner(
        instancePath: String,
        workflowId: String,
        ask: String,
        microtaskId: String? = nil,
        resumeFrom: String? = nil
    ) async throws -> String {
        assert(instancePath.notEmpty)
        assert(workflowId.notEmpty)
        let runnerPath = Paths.bin.appending("openloop-runner")
        guard PathIO.isFileExistent(atPath: runnerPath.string) else {
            throw RunnerBridgeError(message: "Runner not found at \(runnerPath.string)")
        }

        var args = [workflowId, ask]
        if let resumeFrom {
            args += ["--resume-from", resumeFrom]
        }

        // Born locked into the topmost parent project (see `topmostParentChroot`); the wrapper cd's into
        // the active project before the runner runs. The runner's contract is the active project —
        // it reads and writes there — and the wrapper is invisible to it.
        let lock = topmostParentChroot(for: instancePath)
        let wrapperArgs = lockedSpawnArgs(script: runnerPath, args: args, cwd: instancePath)

        // A dead runner must read as failed, not completed — `exec` returns stdout even on non-zero exit.
        let res = try await execDetailed(
            "/bin/bash",
            args: wrapperArgs,
            chroot: lock.string,
            env: microtaskId.map { [microtaskIdEnv: $0] }
        )
        guard res.success else {
            throw RunnerBridgeError(
                message: "Runner exited with code \(res.exitCode)\(runDetail(res.combinedOutput))"
            )
        }
        guard let output = res.stdout, output.notEmpty else {
            throw RunnerBridgeError(message: "Runner finished without output.")
        }
        return output
    }
}

private func runDetail(_ combined: String) -> String {
    combined.notEmpty ? "\n---\n\(combined)" : ""
}

public struct RunnerBridgeError: Error, CustomStringConvertible {
    public let message: String
    public var description: String { message }

    public init(message: String) {
        self.message = message
    }
}
