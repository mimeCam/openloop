import Vapor
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import shared
import Subprocess

// Actor to manage state for manually launched workflows
actor ManualWorkflowRegistry {
    static let shared = ManualWorkflowRegistry()

    private var activeWorkflows: [String: ManualWorkflowInfo] = [:]

    func add(_ workflow: ManualWorkflowInfo) {
        activeWorkflows[workflow.id] = workflow
    }

    func remove(id: String) {
        activeWorkflows.removeValue(forKey: id)
    }

    func getAll() -> [ManualWorkflowInfo] {
        Array(activeWorkflows.values)
    }

    func get(id: String) -> ManualWorkflowInfo? {
        activeWorkflows[id]
    }

    func updateStatus(id: String, status: String, output: String?) {
        if var workflow = activeWorkflows[id] {
            workflow.status = status
            if let output = output {
                workflow.output = output
            }
            activeWorkflows[id] = workflow
        }
    }

    /// Remove completed/failed workflows older than the given interval.
    /// Prevents stale "done" counts from accumulating indefinitely (RAM-only state).
    func sweepCompletedOlderThan(_ interval: TimeInterval = 3600) {
        let cutoff = Date().addingTimeInterval(-interval)
        activeWorkflows = activeWorkflows.filter { _, info in
            info.status == "running" || info.startedAt > cutoff
        }
    }
}

struct ManualWorkflowInfo: Sendable, Content {
    var id: String
    var instancePath: String
    var workflowId: String
    var ask: String
    var startedAt: Date
    var status: String  // "running", "completed", "failed"
    var output: String?
}

struct ManualWorkflowHandler: Sendable {

    func validate(req: Request) async throws -> Response {
        let instancePath = try req.routeParam("id")
        try throwIfGlobalShare(instancePath, what: "validation")
        let body = try req.content.decode(ManualWorkflowLaunchRequest.self)

        let roots = Paths.dirsToHome(from: FilePath(instancePath))
        let errors = await WorkflowValidator.validate(
            workflowId: body.workflowId,
            ask: body.ask,
            roots: roots
        )

        let result = ManualWorkflowValidationResponse(
            valid: errors.isEmpty,
            errors: errors.map(\.description)
        )
        let response = Response(status: errors.isEmpty ? .ok : .unprocessableEntity)
        try response.content.encode(result)
        return response
    }

    func launch(req: Request) async throws -> ManualWorkflowResponse {
        let instancePath = try req.routeParam("id")
        try throwIfGlobalShare(instancePath, what: "launch")
        let launchRequest = try req.content.decode(ManualWorkflowLaunchRequest.self)

        // Validate workflow exists
        let workflowId = launchRequest.workflowId
        let filePath = resolveWorkflowFile(
            id: workflowId, instancePath: instancePath
        )

        guard let filePath,
              let workflow = try? await FileLoader.loadWorkflowAtPath(filePath) else {
            throw Abort(.notFound, reason: "Workflow not found: \(workflowId)")
        }

        // Generate unique run ID
        let runId = UUID().uuidString

        // Create workflow info
        let workflowInfo = ManualWorkflowInfo(
            id: runId,
            instancePath: instancePath,
            workflowId: workflowId,
            ask: launchRequest.ask ?? workflow.ask,
            startedAt: Date(),
            status: "running",
            output: nil
        )

        // Register the workflow
        await ManualWorkflowRegistry.shared.add(workflowInfo)

        // Launch in detached task
        Task.detached {
            do {
                let output = try await AgentBridge.runWorkflowViaRunner(
                    instancePath: instancePath,
                    workflowId: workflowId,
                    ask: launchRequest.ask ?? workflow.ask
                )

                await ManualWorkflowRegistry.shared.updateStatus(
                    id: runId,
                    status: "completed",
                    output: output
                )
            } catch {
                await ManualWorkflowRegistry.shared.updateStatus(
                    id: runId,
                    status: "failed",
                    output: "Error: \(error.descriptiveMessage)"
                )
            }
        }

        return ManualWorkflowResponse(
            id: runId,
            workflowId: workflowId,
            ask: workflowInfo.ask,
            startedAt: workflowInfo.startedAt,
            status: "running",
            output: nil
        )
    }

    func getAll(req: Request) async throws -> ManualWorkflowListResponse {
        let instancePath = try req.routeParam("id")

        let allWorkflows = await ManualWorkflowRegistry.shared.getAll()
        let workflows = allWorkflows.filter { $0.instancePath == instancePath }

        return ManualWorkflowListResponse(
            workflows: workflows.map { info in
                ManualWorkflowResponse(
                    id: info.id,
                    workflowId: info.workflowId,
                    ask: info.ask,
                    startedAt: info.startedAt,
                    status: info.status,
                    output: info.output
                )
            }
        )
    }

    func getOne(req: Request) async throws -> ManualWorkflowResponse {
        let instancePath = try req.routeParam("id")
        let runId = try req.routeParam("runid")

        guard let info = await ManualWorkflowRegistry.shared.get(id: runId),
              info.instancePath == instancePath else {
            throw Abort(.notFound)
        }

        return ManualWorkflowResponse(
            id: info.id,
            workflowId: info.workflowId,
            ask: info.ask,
            startedAt: info.startedAt,
            status: info.status,
            output: info.output
        )
    }

    func delete(req: Request) async throws -> HTTPStatus {
        let instancePath = try req.routeParam("id")
        let runId = try req.routeParam("runid")

        guard let info = await ManualWorkflowRegistry.shared.get(id: runId),
              info.instancePath == instancePath else {
            throw Abort(.notFound)
        }

        await ManualWorkflowRegistry.shared.remove(id: runId)
        return .noContent
    }
}

private extension Error {
    // `localizedDescription` on bridged errors is useless text like "(ArgumentParser.ValidationError error 1.)" — prefer the error's own description.
    var descriptiveMessage: String {
        (self as CustomStringConvertible).description
    }
}

private let log = PrintLog(module: "api")

private func throwIfGlobalShare(_ instancePath: String, what: String) throws {
    assert(instancePath.notEmpty)
    guard FilePath(instancePath) != Paths.globalShareRoot else {
        // ErrorMiddleware answers the client; PrintLog makes the refusal visible in api-stdout.log too
        log.warn("Manual workflow \(what) refused: the global share is a shared library, not a run target (\(instancePath)) — launch the workflow from a project instance so it runs and logs in that project")
        throw Abort(
            .conflict,
            reason: "Global share is a shared library, not a run target — launch the workflow from a project instance so it runs and logs in that project"
        )
    }
}

// Same ladder as WorkflowValidator/loadWorkflowById: project-local `.openloop` folders nearest-first, then the user-global root.
private func resolveWorkflowFile(id: String, instancePath: String) -> FilePath? {
    assert(id.notEmpty)
    assert(instancePath.notEmpty)
    let fileName = "\(id).\(json)"
    for root in Paths.dirsToHome(from: FilePath(instancePath)) {
        let fp = root
            .appending(Paths.dataFolderName)
            .appending("workflows")
            .appending(fileName)
        if PathIO.isFileExistent(atPath: fp.string) {
            return fp
        }
    }
    let gfp = Paths.globalOpenloop.appending("workflows").appending(fileName)
    return PathIO.isFileExistent(atPath: gfp.string) ? gfp : nil
}

extension ManualWorkflowHandler {
    struct ManualWorkflowResponse: Content, Sendable {
        var id: String
        var workflowId: String
        var ask: String
        var startedAt: Date
        var status: String
        var output: String?

        enum CodingKeys: String, CodingKey {
            case id, ask, status, output
            case workflowId = "workflow_id"
            case startedAt = "started_at"
        }
    }

    struct ManualWorkflowListResponse: Content, Sendable {
        var workflows: [ManualWorkflowResponse]
    }

    struct ManualWorkflowLaunchRequest: Content, Sendable {
        var workflowId: String
        var ask: String?

        enum CodingKeys: String, CodingKey {
            case ask
            case workflowId = "workflow_id"
        }
    }

    struct ManualWorkflowValidationResponse: Content, Sendable {
        var valid: Bool
        var errors: [String]
    }
}
