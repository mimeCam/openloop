import Vapor

struct RunHandler: Sendable {

    func getAll(req: Request) async throws -> RunListResponse {
        guard let rawId = req.parameters.get("id"),
              let rawWid = req.parameters.get("wid") else {
            throw Abort(.badRequest)
        }
        let id = rawId.removingPercentEncoding ?? rawId
        let wid = rawWid.removingPercentEncoding ?? rawWid
        return RunListResponse(instanceId: id, workflowId: wid, runs: [])
    }
}

extension RunHandler {
    struct RunListResponse: Content, Sendable {
        var instanceId: String
        var workflowId: String
        var runs: [String]

        enum CodingKeys: String, CodingKey {
            case runs
            case instanceId = "instance_id"
            case workflowId = "workflow_id"
        }
    }
}
