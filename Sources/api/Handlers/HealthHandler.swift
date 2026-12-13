import Vapor
import shared

struct HealthHandler: Sendable {

    func get(req: Request) -> HealthResponse {
        let build = BuildInfo.current
        return HealthResponse(
            status: "ok",
            pid: Int(build.pid),
            startedAtUnixMs: build.startedAtUnixMs,
            builtAtUnixMs: build.builtAtUnixMs,
            binaryPath: build.binaryPath,
            sha256: build.sha256
        )
    }
}

struct HealthResponse: Content, Sendable {
    var status: String
    var pid: Int
    var startedAtUnixMs: Int64?
    var builtAtUnixMs: Int64?
    var binaryPath: String?
    var sha256: String?
}
