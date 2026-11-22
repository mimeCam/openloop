import Vapor
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import shared

enum AgentBridge {

    static let agentBinaryPrefix = "openloop_"
    static let bottomPersonaArg = "_bottom_"

    static func resolveAgentScript(for agent: String) throws -> FilePath {
        let script = Paths.bin.appending("\(agentBinaryPrefix)\(agent)")
        guard PathIO.isFileExistent(atPath: script.string) else {
            throw Abort(.badRequest, reason: "Unknown agent: \(agent)")
        }
        return script
    }

    static func agentRunArgs(_ prompt: String, _ instancePath: String) -> [String] {
        [topInstanceDir(instancePath), bottomPersonaArg, prompt]
    }

    private static func topInstanceDir(_ instancePath: String) -> String {
        let owner = Paths.dirsToHome(from: FilePath(instancePath))
            .last { dir in
                PathIO.isDirectoryExistent(atPath: dir.appending(Paths.dataFolderName).string)
            }
        assert(owner != nil, "`\(instancePath)` owns no `.openloop` up to home — not an instance path")
        return (owner ?? FilePath(instancePath)).string
    }

    /// Tolerant by design (built-in retries, partial-exit stdout); nil = no usable reply.
    static func askAgent(_ agent: String, prompt: String, instancePath: String) async -> String? {
        guard let script = try? resolveAgentScript(for: agent) else { return nil }
        return try? await subprocess(
            script, args: agentRunArgs(prompt, instancePath), chroot: FilePath(instancePath)
        )
    }

    static func runWorkflowViaRunner(
        instancePath: String, workflowId: String, ask: String
    ) async throws -> String {
        assert(instancePath.notEmpty)
        assert(workflowId.notEmpty)
        let runnerPath = Paths.bin.appending("openloop-runner")
        guard PathIO.isFileExistent(atPath: runnerPath.string) else {
            throw Abort(.internalServerError, reason: "Runner not found at \(runnerPath.string)")
        }
        // A dead runner must read as failed, not completed — `exec` returns stdout even on non-zero exit.
        let res = try await execDetailed(runnerPath.string, args: [workflowId, ask], chroot: instancePath)
        guard res.success else {
            throw AgentBridgeError(
                message: "Runner exited with code \(res.exitCode)" + runDetail(res.combinedOutput)
            )
        }
        guard let output = res.stdout, output.notEmpty else {
            throw AgentBridgeError(message: "Runner finished without output.")
        }
        return output
    }

    private static func runDetail(_ combined: String) -> String {
        combined.notEmpty ? ":\n\(combined)" : "."
    }
}

struct AgentBridgeError: Error, CustomStringConvertible {
    let message: String
    var description: String { message }
}
