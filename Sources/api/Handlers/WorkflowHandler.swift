import Vapor
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import shared

struct WorkflowHandler: Sendable {

    func getAll(req: Request) async throws -> WorkflowListResponse {
        guard let rawInstancePath = req.parameters.get("id") else {
            throw Abort(.badRequest)
        }

        let instancePath = rawInstancePath.removingPercentEncoding ?? rawInstancePath

        let workflowsPath = Paths.objectsRoot(forInstance: instancePath)
            .appending("workflows")

        guard PathIO.isDirectoryExistent(atPath: workflowsPath.string) else {
            return WorkflowListResponse(instanceId: instancePath, workflows: [])
        }

        var workflows: [WorkflowInfo] = []

        let files = try PathIO.contentsOfDirectory(atPath: workflowsPath.string)
        let json5Files = files.filter { $0.hasSuffix(".\(json)") }

        for fileName in json5Files {
            let workflowId = String(fileName.dropLast(".\(json)".count))
            let filePath = workflowsPath.appending(fileName)

            if let workflow = try? await FileLoader.loadWorkflowAtPath(filePath) {
                workflows.append(WorkflowInfo(
                    id: workflowId,
                    name: workflow.name,
                    desc: workflow.desc,
                    ask: workflow.ask
                ))
            }
        }

        return WorkflowListResponse(instanceId: instancePath, workflows: workflows)
    }

    func getOne(req: Request) async throws -> WorkflowResponse {
        guard let rawInstancePath = req.parameters.get("id"),
              let rawWorkflowId = req.parameters.get("wid") else {
            throw Abort(.badRequest)
        }

        let instancePath = rawInstancePath.removingPercentEncoding ?? rawInstancePath
        let workflowId = rawWorkflowId.removingPercentEncoding ?? rawWorkflowId

        let filePath = Paths.objectsRoot(forInstance: instancePath)
            .appending("workflows")
            .appending("\(workflowId).\(json)")

        guard PathIO.isFileExistent(atPath: filePath.string),
              let workflow = try? await FileLoader.loadWorkflowAtPath(filePath) else {
            throw Abort(.notFound)
        }

        return WorkflowResponse(
            instanceId: instancePath,
            workflowId: workflowId,
            name: workflow.name,
            desc: workflow.desc,
            everySecs: workflow.everySecs,
            agent: workflow.agent,
            ask: workflow.ask,
            levels: workflow.levels
        )
    }

    func update(req: Request) async throws -> WorkflowResponse {
        guard let rawInstancePath = req.parameters.get("id"),
              let rawWorkflowId = req.parameters.get("wid") else {
            throw Abort(.badRequest)
        }

        let instancePath = rawInstancePath.removingPercentEncoding ?? rawInstancePath
        let workflowId = rawWorkflowId.removingPercentEncoding ?? rawWorkflowId

        let updateRequest = try req.content.decode(WorkflowUpdateRequest.self)

        let filePath = Paths.objectsRoot(forInstance: instancePath)
            .appending("workflows")
            .appending("\(workflowId).\(json)")

        guard PathIO.isFileExistent(atPath: filePath.string),
              let existingWorkflow = try? await FileLoader.loadWorkflowAtPath(filePath) else {
            throw Abort(.notFound)
        }

        let updatedWorkflow = Workflow(
            name: updateRequest.name ?? existingWorkflow.name,
            desc: updateRequest.desc ?? existingWorkflow.desc,
            everySecs: updateRequest.everySecs ?? existingWorkflow.everySecs,
            agent: updateRequest.agent ?? existingWorkflow.agent,
            ask: updateRequest.ask ?? existingWorkflow.ask,
            levels: updateRequest.levels ?? existingWorkflow.levels
        )

        try await FileLoader.saveWorkflow(updatedWorkflow, at: filePath)

        return WorkflowResponse(
            instanceId: instancePath,
            workflowId: workflowId,
            name: updatedWorkflow.name,
            desc: updatedWorkflow.desc,
            everySecs: updatedWorkflow.everySecs,
            agent: updatedWorkflow.agent,
            ask: updatedWorkflow.ask,
            levels: updatedWorkflow.levels
        )
    }

    func create(req: Request) async throws -> WorkflowResponse {
        guard let rawInstancePath = req.parameters.get("id") else {
            throw Abort(.badRequest)
        }

        let instancePath = rawInstancePath.removingPercentEncoding ?? rawInstancePath

        let createRequest = try req.content.decode(WorkflowCreateRequest.self)
        
        if let id = createRequest.id {
            guard isSafeId(id) else {
                throw Abort(.badRequest, reason: "ID can only contain letters, digits, underscores and hyphens")
            }
        }
        
        let workflowId = createRequest.id ?? UUID().uuidString

        let filePath = Paths.objectsRoot(forInstance: instancePath)
            .appending("workflows")
            .appending("\(workflowId).\(json)")

        let workflowsDir = filePath.removingLastComponent()
        _ = PathIO.createDirectoryIfNotExists(atPath: workflowsDir.string)

        let workflow = Workflow(
            name: createRequest.name ?? "New Workflow",
            desc: createRequest.desc ?? "",
            everySecs: createRequest.everySecs ?? 0,
            agent: createRequest.agent ?? "",
            ask: createRequest.ask ?? "",
            levels: createRequest.levels ?? [[]]
        )

        try await FileLoader.saveWorkflow(workflow, at: filePath)

        return WorkflowResponse(
            instanceId: instancePath,
            workflowId: workflowId,
            name: workflow.name,
            desc: workflow.desc,
            everySecs: workflow.everySecs,
            agent: workflow.agent,
            ask: workflow.ask,
            levels: workflow.levels
        )
    }

    func delete(req: Request) async throws -> HTTPStatus {
        guard let rawInstancePath = req.parameters.get("id"),
              let rawWorkflowId = req.parameters.get("wid") else {
            throw Abort(.badRequest)
        }

        let instancePath = rawInstancePath.removingPercentEncoding ?? rawInstancePath
        let workflowId = rawWorkflowId.removingPercentEncoding ?? rawWorkflowId

        let filePath = Paths.objectsRoot(forInstance: instancePath)
            .appending("workflows")
            .appending("\(workflowId).\(json)")

        guard PathIO.isFileExistent(atPath: filePath.string) else {
            throw Abort(.notFound)
        }

        try FileManager.default.removeItem(atPath: filePath.string)
        return .noContent
    }
}

extension WorkflowHandler {
    struct WorkflowInfo: Content, Sendable {
        var id: String
        var name: String
        var desc: String
        var ask: String
    }

    struct WorkflowListResponse: Content, Sendable {
        var instanceId: String
        var workflows: [WorkflowInfo]

        enum CodingKeys: String, CodingKey {
            case workflows
            case instanceId = "instance_id"
        }
    }

    struct WorkflowResponse: Content, Sendable {
        var instanceId: String
        var workflowId: String
        var name: String
        var desc: String
        var everySecs: Int
        var agent: String
        var ask: String
        var levels: [[String]]

        enum CodingKeys: String, CodingKey {
            case name, desc, agent, ask, levels
            case instanceId = "instance_id"
            case workflowId = "workflow_id"
            case everySecs = "every_secs"
        }
    }

    struct WorkflowUpdateRequest: Content, Sendable {
        var name: String?
        var desc: String?
        var levels: [[String]]?
        var everySecs: Int?
        var agent: String?
        var ask: String?

        enum CodingKeys: String, CodingKey {
            case name, desc, levels, agent, ask
            case everySecs = "every_secs"
        }
    }

    struct WorkflowCreateRequest: Content, Sendable {
        var id: String?
        var name: String?
        var desc: String?
        var everySecs: Int?
        var agent: String?
        var ask: String?
        var levels: [[String]]?

        enum CodingKeys: String, CodingKey {
            case id, name, desc, agent, ask, levels
            case everySecs = "every_secs"
        }
    }
}
