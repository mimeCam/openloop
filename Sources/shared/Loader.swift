#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import Foundation
import ArgumentParser

public struct FileLoader { }

private let log = PrintLog(module: "loader")

/// The blanket `.gitignore` a machine-state folder carries — everything under it is this machine's own, never a repo's.
private let machineStateGitignoreRule = "*\n"

public enum EngineFlagSeat: Sendable, CaseIterable {
    case machine
    case project

    public var isShielded: Bool {
        switch self {
        case .machine: true
        case .project: false
        }
    }
}

private let unknownMachineName = "unknown-machine"

public extension FileLoader {

    // MARK: - Machine identity (WHO holds a turn — several computers may share one synced project folder)

    /// Read-through and self-healing: a missing, unreadable or non-UUID stored id is replaced by a freshly minted one.
    static func loadMachineIdentity() -> MachineIdentity {
        if let stored = storedMachineIdentity(), UUID(uuidString: stored.id) != nil { return stored }
        return mintMachineIdentity()
    }

    static func ensureGitignoreShield(at dir: FilePath) {
        assert(PathIO.isDirectoryExistent(atPath: dir.string), "the caller provisions the folder before shielding it")
        let fp = dir.appending(".gitignore")
        if PathIO.isFileExistent(atPath: fp.string) { return }
        let created = FileManager.default.createFile(atPath: fp.string, contents: Data(machineStateGitignoreRule.utf8))
        // assert() compiles out in release — without this line a failed shield write is invisible.
        if !created { log.err("machine-state shield write failed at \(fp.string) — state under it may try to commit") }
        assert(created)
    }

    private static func mintMachineIdentity() -> MachineIdentity {
        let minted = MachineIdentity(id: UUID().uuidString, name: machineName())
        do {
            try persistMachineIdentity(minted)
        } catch {
            log.err("machine id: \(error)")
            assertionFailure("an identity that fails to persist is a different machine on the next boot — \(error)")
        }
        return minted
    }

    private static func storedMachineIdentity() -> MachineIdentity? {
        guard let data = FileManager.default.contents(atPath: Paths.machineIdFile.string), data.notEmpty else { return nil }
        return try? dec.decode(MachineIdentity.self, from: data)
    }

    private static func persistMachineIdentity(_ identity: MachineIdentity) throws {
        let dir = Paths.machineIdFile.removingLastComponent()
        guard PathIO.createDirectoryIfNotExists(atPath: dir.string) else {
            throw ValidationError("Failed to create the machine state folder: \(dir.string)")
        }
        ensureGitignoreShield(at: dir)
        let data = try enc.encode(identity)
        guard FileManager.default.createFile(atPath: Paths.machineIdFile.string, contents: data) else {
            throw ValidationError("Failed to write the machine id to file: \(Paths.machineIdFile.string)")
        }
    }

    // TODO: the friendly Computer Name on macOS (UX spec §4.1) — the id decides ownership, so the label may change shape without a migration.
    private static func machineName() -> String {
        let host = ProcessInfo.processInfo.hostName
        return host.notEmpty ? host : unknownMachineName
    }

    static func instanceStatePath(at instancePath: String) -> FilePath {
        FilePath(instancePath)
            .appending(Paths.dataFolderName)
            .appending("state.\(json)")
    }

    static func saveInstaneState(_ state: InstanceState) async throws {
        let data = try enc.encode(state)

        let fp = instanceStatePath(at: Paths.curDir.string)

        guard await File(fp.string).write(data) else {
            throw ValidationError("Failed to write state to file: \(fp.string)")
        }
    }

    static func loadInstanceState(at instancePath: String) async throws -> InstanceState? {
        let fp = instanceStatePath(at: instancePath)

        let exists = PathIO.isFileExistent(atPath: fp.string)

        guard exists else {
            return nil
        }

        do {
            return try await loadAtPath(fp)
        } catch {
            try? FileManager.default.removeItem(atPath: fp.string)
            throw error
        }
    }

    static func saveRunLog(
        _ log: RunLog, at instancePath: String
    ) async throws {
        let maxRetries = 3
        for attempt in 1...maxRetries {
            do {
                try LogManager.saveLog(
                    log, at: instancePath
                )
                return
            } catch {
                if attempt == maxRetries { throw error }
                try await Task.sleep(for: .milliseconds(100 * attempt))
            }
        }
    }

    static func savePersona(_ persona: Persona, at fp: FilePath) async throws {
        let data = try enc.encode(persona)

        guard await File(fp.string).write(data) else {
            throw ValidationError("Failed to write persona to file: \(fp.string)")
        }
    }

    static func saveWorkflow(_ workflow: Workflow, at fp: FilePath) async throws {
        let data = try enc.encode(workflow)

        guard await File(fp.string).write(data) else {
            throw ValidationError("Failed to write workflow to file: \(fp.string)")
        }
    }

    /// The VALUE compare before encoding — a legacy file re-encodes to different bytes, so gate 2 would rewrite it.
    static func applyLever(_ state: IdeaState, to idea: inout Idea, at fp: FilePath) async throws {
        assert(idea.ownerIsLegal, "the lever compares a legal idea — the no-op verdict is only as good as the value it reads")
        let next = idea.applying(state)
        let unchanged = next == idea
        idea = next
        if unchanged { return }
        try await saveIdea(next, at: fp)
    }

    static func saveIdea(_ idea: Idea, at fp: FilePath) async throws {
        let data = try enc.encode(idea)

        guard await File(fp.string).write(data) else {
            throw ValidationError("Failed to write idea to file: \(fp.string)")
        }
    }

    static func loadWorkflowById(_ id: String) async throws -> Workflow? {
        func tryLoad(in root: FilePath) async throws -> Workflow? {
            let fp = root
                .appending(Paths.dataFolderName).appending("workflows")
                .appending("\(id).\(json)")
            guard PathIO.isFileExistent(atPath: fp.string) else {
                return nil
            }

            return try await loadWorkflowAtPath(fp)
        }

        for dir in Paths.dirsToHome() {
            if let w = try await tryLoad(in: dir) {
                return w
            }
        }
        // Last-resort lookup: user-global (system-wide) workflows.
        let gfp = Paths.globalOpenloop.appending("workflows").appending("\(id).\(json)")
        if PathIO.isFileExistent(atPath: gfp.string) {
            return try await loadWorkflowAtPath(gfp)
        }

        return nil
    }

    static func loadPersonById(_ id: String) async throws -> Persona? {
        guard let fp = resolvePersonaFile(id: id, from: Paths.curDir) else {
            return nil
        }
        return try await loadPersonaAtPath(fp)
    }

    static func resolvePersonaFile(
        id: String, from start: FilePath, globalRoot: FilePath = Paths.globalOpenloop
    ) -> FilePath? {
        let fileName = "\(id).\(json)"
        for dir in Paths.dirsToHome(from: start) {
            let fp = dir.appending(Paths.dataFolderName).appending("personas").appending(fileName)
            if PathIO.isFileExistent(atPath: fp.string) { return fp }
        }
        // Last-resort lookup: user-global (system-wide) personas.
        let gfp = globalRoot.appending("personas").appending(fileName)
        return PathIO.isFileExistent(atPath: gfp.string) ? gfp : nil
    }

    static func resolveKnowledgeDir(
        id: String, from start: FilePath, globalRoot: FilePath = Paths.globalOpenloop
    ) -> FilePath? {
        let rel = FilePath(Paths.dataFolderName).appending("knowledge").appending(id).components
        for dir in Paths.dirsToHome(from: start) {
            let fp = dir.appending(rel)
            if PathIO.isDirectoryExistent(atPath: fp.string) { return fp }
        }
        // Last-resort lookup: user-global (system-wide) knowledge.
        let gfp = globalRoot.appending("knowledge").appending(id)
        return PathIO.isDirectoryExistent(atPath: gfp.string) ? gfp : nil
    }

    static func loadPersonaAtPath(_ fp: FilePath) async throws -> Persona {
        try await loadAtPath(fp)
    }

    static func loadWorkflowAtPath(_ fp: FilePath) async throws -> Workflow {
        try await loadAtPath(fp)
    }

    static func loadIdeaAtPath(_ fp: FilePath) async throws -> Idea {
        try await loadAtPath(fp)
    }

    /// Read-tolerant: nil when unreadable — `File.read()` is LOCK_SH|LOCK_NB, a concurrent writer's LOCK_EX window reads as nil.
    static func loadIdeaIfReadable(_ fp: FilePath) async -> Idea? {
        guard let data = await File(fp.string).read(), data.notEmpty else { return nil }
        return try? dec.decode(Idea.self, from: data)
    }

    /// Read-tolerant workflow load — nil reads as "gone" for the executor's own-instance gate.
    static func loadWorkflowIfReadable(_ fp: FilePath) async -> Workflow? {
        guard let data = await File(fp.string).read(), data.notEmpty else { return nil }
        return try? dec.decode(Workflow.self, from: data)
    }

    /// Read-tolerant engine-flag load — nil when missing folder/file or unreadable; callers read nil as "not paused" (fail-open).
    static func loadIdeaEngineStateIfReadable(_ fp: FilePath) async -> IdeaEngineState? {
        guard let data = await File(fp.string).read(), data.notEmpty else { return nil }
        return try? dec.decode(IdeaEngineState.self, from: data)
    }

    /// One retry beats one miss: the first read may hit another writer's flock'd write window
    /// (`File.read()` is LOCK_SH|LOCK_NB) — sleep briefly, read once more, then answer nil.
    static func withReadRetry<T: Sendable>(
        _ delayMs: Int64 = 50, _ read: @Sendable () async -> T?
    ) async -> T? {
        if let first = await read() { return first }
        try? await Task.sleep(for: .milliseconds(delayMs))
        return await read()
    }

    static func loadIdeaEngineStateWithRetry(_ fp: FilePath) async -> IdeaEngineState? {
        await withReadRetry { await loadIdeaEngineStateIfReadable(fp) }
    }

    static func applyEngineState(_ state: IdeaEngineState, at fp: FilePath, seat: EngineFlagSeat) async throws {
        assert(fp.removingLastComponent() != fp, "a flag with no parent folder has nowhere to provision: \(fp)")
        let current = await loadIdeaEngineStateWithRetry(fp).effective
        if current == state { return }
        try provisionSeat(seat, at: fp.removingLastComponent())
        try await saveIdeaEngineState(state, at: fp)
    }

    static func saveIdeaEngineState(_ state: IdeaEngineState, at fp: FilePath) async throws {
        let data = try enc.encode(state)

        guard await File(fp.string).write(data) else {
            throw ValidationError("Failed to write idea engine state to file: \(fp.string)")
        }
    }
}

private func provisionSeat(_ seat: EngineFlagSeat, at dir: FilePath) throws {
    guard PathIO.createDirectoryIfNotExists(atPath: dir.string) else {
        throw ValidationError("Failed to create the ideas state folder: \(dir.string)")
    }
    if seat.isShielded {
        FileLoader.ensureGitignoreShield(at: dir)
        assert(PathIO.isFileExistent(atPath: dir.appending(".gitignore").string),
               "a shielded seat leaves the sync shield behind — \(dir)")
    }
}

private func loadAtPath<T: Decodable>(_ fp: FilePath) async throws -> T {
    guard let data = await File(fp.string).read(), data.notEmpty else {
        assertionFailure("Failed to read json file contents: \(fp.string)")
        throw ValidationError("Failed to read json file contents: \(fp.string)")
    }

    do {
        return try dec.decode(T.self, from: data)
    } catch {
        throw ValidationError("\(error)\nFailed to read parse JSON file at: \(fp.string)")
    }
}

// Internal (module-wide) so NodeStore reuses the exact same codecs as
// workflows/personas/state — one json5 dialect everywhere.
let dec: JSONDecoder = {
    let dec = JSONDecoder()

    dec.keyDecodingStrategy = .convertFromSnakeCase
    dec.allowsJSON5 = true // https://developer.apple.com/documentation/foundation/jsondecoder/allowsjson5

    return dec
}()

let enc: JSONEncoder = {
    let enc = JSONEncoder()
    enc.keyEncodingStrategy = .convertToSnakeCase
    enc.outputFormatting = [.prettyPrinted, .withoutEscapingSlashes, .sortedKeys]
    return enc
}()

public let json = "json5"
