//

#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import Foundation
import ArgumentParser

public struct FileLoader { }

public extension FileLoader {

    static func saveInstaneState(_ state: InstanceState) async throws {
        let data = try enc.encode(state)

        let fp = Paths.curDir
            .appending(Paths.dataFolderName)
            .appending("state.\(json)")

        guard await File(fp.string).write(data) else {
            throw ValidationError("Failed to write state to file: \(fp.string)")
        }
    }

    static func loadInstanceState(at instancePath: String) async throws -> InstanceState? {
        let fp = FilePath(instancePath)
            .appending(Paths.dataFolderName)
            .appending("state.\(json)")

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

    static func saveIdeaEngineState(_ state: IdeaEngineState, at fp: FilePath) async throws {
        let data = try enc.encode(state)

        guard await File(fp.string).write(data) else {
            throw ValidationError("Failed to write idea engine state to file: \(fp.string)")
        }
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
    enc.outputFormatting = [.prettyPrinted, .withoutEscapingSlashes]
    return enc
}()

public let json = "json5"
