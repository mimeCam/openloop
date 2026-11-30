import Vapor
import shared

// One path-safe id rule for every ingress — route params, request bodies, disk listings; UUID() output always passes.
let safeIdCharset = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")

func isSafeId(_ id: String) -> Bool {
    id.notEmpty && id.unicodeScalars.allSatisfy { safeIdCharset.contains($0) }
}

// Vapor hands route params over RAW (undecoded).
extension Request {

    func routeParam(_ name: String) throws -> String {
        guard let raw = parameters.get(name) else { throw Abort(.badRequest) }
        guard let decoded = raw.removingPercentEncoding else {
            throw Abort(.badRequest, reason: "Malformed percent-encoding in route param `\(name)`")
        }
        return decoded
    }

    func knownInstancePaths() async throws -> [String] {
        try await machineInstancePaths()
    }

    func validatedInstancePath() async throws -> String {
        let id = try routeParam("id")
        let known = try await knownInstancePaths()
        guard known.contains(id), PathIO.isDirectoryExistent(atPath: id) else { throw Abort(.notFound) }
        return id
    }
}

func machineInstancePaths() async throws -> [String] {
    var seen = Set<String>()
    var known = try await Launcher.listWorkers()
    // The share is a legal instance with no worker registered — as the INSTANCE dir, not its `.openloop`.
    known.append(Paths.globalShareRoot.string)
    // TODO(listing): this one list feeds BOTH the listing (getQueue) and the execution pool (queueHead, the boot sweep), so a
    // project this machine never registered cannot be listed at all — and registering it would make this machine a co-executor.
    // If "list without running" is ever wanted, it needs a read-only source for getQueue alone; never a widening of this list.
    return known.filter { seen.insert($0).inserted }
}
