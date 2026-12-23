import Vapor
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import shared

enum AgentBridge {

    static func resolveAgentScript(for agent: String) throws -> FilePath {
        let script = Paths.bin.appending("\(Naming.agentBinaryPrefix)\(agent)")
        guard PathIO.isFileExistent(atPath: script.string) else {
            throw Abort(.badRequest, reason: "Unknown agent: \(agent)")
        }
        return script
    }

    static func agentRunArgs(_ prompt: String, _ instancePath: String) -> [String] {
        [topInstanceDir(instancePath), bottomItemId, prompt]
    }

    private static func topInstanceDir(_ instancePath: String) -> String {
        guard let owner = Paths.topInstanceDir(from: FilePath(instancePath)) else {
            preconditionFailure("`\(instancePath)` owns no `.openloop` up to home — not an instance path")
        }
        return owner.string
    }

    /// nil = no usable reply; `env` rides the run (IdeaExecutor's staged files mount GRAPH_RUN_DIR at /context).
    /// The script is born locked into the topmost parent project (see `topmostParentChroot`) and cd's into
    /// the active project before it runs — the same folder rule the yolo launchers mount.
    static func askAgent(
        _ agent: String, prompt: String, instancePath: String,
        env: [String: String]? = nil
    ) async throws -> String? {
        let script = try resolveAgentScript(for: agent)
        return try await spawnLocked(
            script,
            args: agentRunArgs(prompt, instancePath),
            chroot: topmostParentChroot(for: instancePath),
            cwd: instancePath,
            env: env
        )
    }

    /// `resumeFrom` forwards `--resume-from <session>` — only the resume paths pass it; every ordinary launch leaves it nil.
    static func runWorkflowViaRunner(
        instancePath: String, workflowId: String, ask: String,
        microtaskId: String? = nil, resumeFrom: String? = nil
    ) async throws -> String {
        try await RunnerBridge.runWorkflowViaRunner(
            instancePath: instancePath, workflowId: workflowId, ask: ask,
            microtaskId: microtaskId, resumeFrom: resumeFrom
        )
    }
}
