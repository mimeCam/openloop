
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
import Foundation
import Dispatch
import ArgumentParser
import shared
import LLMGraph

private let log = PrintLog(module: "runner")

private let agentBinaryPrefix = Naming.agentBinaryPrefix
private let headItemId = "_head_"
private let readChunkSize = 10 * 1024
private let uniqueSuffixRange = 1...100

/// `ValidationError.localizedDescription` bridges to a useless NSError message — the reason lives in `.message`.
private func errorMessage(_ error: Error) -> String {
    if let validationError = error as? ValidationError {
        return validationError.message
    }
    return error.localizedDescription
}

@main
struct runner: ParsableCommand {
//    @Argument(help: "The agent to use")
//    var agent: String
    @Argument(help: "Worflow ID")
    var workflow: String

    @Argument(help: "Ask (override) in case user overrides an ask during manual run")
    var ask: String?

    @Option(name: .long, help: "Resume a died run: reuse this session and skip the persona steps that already finished")
    var resumeFrom: String?

    func run() throws {
        Paths.exitIfOutsideHome()
        Paths.exitIfLegacyDataFolderExists()

        guard workflow.notEmpty else {
            throw ValidationError("workflow cannot be empty")
        }

        Task {
            do {
                try LogManager.createTables(at: Paths.curDir.string)

                // One runner invocation = one session; resume reuses the died run's.
                let session = resumeFrom ?? UUID().uuidString

                var runAsk = ask
                if let resumeFrom, (runAsk ?? "").isEmpty {
                    runAsk = (try? LogManager.fetchLatestWorkflowRunLog(
                        session: resumeFrom, workflowId: workflow, at: Paths.curDir.string
                    ))?.msg.input
                }

                let resumeSkip = await buildResumeSkip(
                    workflowId: workflow, session: session, resuming: resumeFrom != nil
                )

                _ = try await start(
                    workflow, ask: runAsk,
                    context: try readPipedStdin(),
                    contextParents: [],
                    session: session,
                    isTop: true,
                    resumeSkip: resumeSkip
                )
            } catch {
                let msg = errorMessage(error)
                assertionFailure(msg)
                log.err(msg)
                runner.exit(withError: error)
            }

            runner.exit()
        }

        dispatchMain()
    }

}

private func readPipedStdin() throws -> String? {
    let isPiped = isatty(FileDescriptor.standardInput.rawValue) == 0

    guard isPiped else {
        return nil
    }

    var data = [UInt8]()
    var buffer = [UInt8](repeating: 0, count: readChunkSize)

    while true {
        let bytesRead = try buffer.withUnsafeMutableBytes { ptr in
            try FileDescriptor.standardInput.read(into: ptr)
        }
        if bytesRead == 0 { break }
        data.append(contentsOf: buffer[0..<bytesRead])
    }

    guard let text = String(bytes: data, encoding: .utf8) else {
        throw ValidationError("Piped stdin is not valid UTF-8")
    }
    return text
}

private func start(
    _ workflow: String, ask: String?,
    context: String?, contextParents: [RunLog.Message.Parent],
    session: String,
    levelOffset: Int = 0,
    isTop: Bool = false,
    resumeSkip: ResumeSkip? = nil
) async throws -> String {
    let w = try await FileLoader.loadWorkflowById(workflow)
    guard let w else {
        throw ValidationError("Workflow not found: \(workflow)")
    }

    let validAsk: String
    if let ask, ask.notEmpty {
        validAsk = ask
    } else if w.ask.notEmpty {
        validAsk = w.ask
    } else {
        throw ValidationError("Ask cannot be empty")
    }

    let tb = TimedBenchmark()

    let taskId = isTop ? ProcessInfo.processInfo.environment[microtaskIdEnv] : nil

    func saveLog(
        _ m: WorkflowRunLog.Message,
        success: Bool
    ) async throws {
        let elapsed = tb.intervalSinceInitialized

        // Kill-window guard: a resumed session may already carry this run's row — never write a second copy.
        if isTop, (try? LogManager.fetchLatestWorkflowRunLog(
            session: session, workflowId: workflow, at: Paths.curDir.string
        )) != nil {
            return
        }

        let log = WorkflowRunLog(
            success: success,
            took: Int(elapsed),
            startedAt: tb.startTime, endedAt: tb.now,

            workflowId: workflow,
            personaId: nil,

            agent: w.agent,
            msg: m,
            session: session,
            level: nil
        )
        try await FileLoader.saveRunLog(
            log,
            at: Paths.curDir.string
        )
    }

    let res: String
    do {
        res = try await runWorkflow(
            workflow,
            ask: validAsk,
            context: context,
            session: session,
            levelOffset: levelOffset,
            resumeSkip: resumeSkip
        )

        print(res)

        try await saveLog(
            WorkflowRunLog.Message(
                input: validAsk,
                output: res,
                parents: contextParents,
                taskId: taskId
            ),
            success: true
        )

        if isTop {
            try? LogManager.insertRunEnd(
                runEnd(session: session, workflow: workflow, success: res.notEmpty, tb: tb),
                at: Paths.curDir.string
            )
        }

    } catch {
        let msg = errorMessage(error)

        log.err(msg)
        try? await saveLog(
            WorkflowRunLog.Message(
                input: validAsk,
                output: msg,
                parents: contextParents,
                taskId: taskId
            ),
            success: false
        )

        // Must run BEFORE runner.exit — the process dies inside exit(withError:).
        if isTop {
            try? LogManager.insertRunEnd(
                runEnd(session: session, workflow: workflow, success: false, tb: tb),
                at: Paths.curDir.string
            )
        }

        runner.exit(withError: error)
    }

    return res
}

private func runEnd(
    session: String, workflow: String, success: Bool, tb: TimedBenchmark
) -> RunEnd {
    RunEnd(
        session: session,
        workflowId: workflow,
        success: success,
        took: Int(tb.intervalSinceInitialized),
        startedAt: tb.startTime,
        endedAt: tb.now
    )
}

// MARK: - Resume (`--resume-from <session>`)

private func buildResumeSkip(
    workflowId: String, session: String, resuming: Bool
) async -> ResumeSkip? {
    guard resuming else { return nil }

    do {
        guard let w = try await FileLoader.loadWorkflowById(workflowId) else {
            return ResumeSkip.none
        }
        let logs = try LogManager.fetchLogsBySession(
            instancePath: Paths.curDir.string, session: session
        )
        return try await Resume.buildSkip(levels: w.levels, rootId: workflowId, logs: logs)
    } catch {
        // A resume that cannot read its own history still runs — honestly, without skips.
        log.warn("Resume: could not read session \(session) — running without skips: \(error)")
        return ResumeSkip.none
    }
}

// MARK: -

private func runWorkflow(
    _ workflowId: String, ask: String,
    context: String?, session: String,
    levelOffset: Int = 0,
    resumeSkip: ResumeSkip? = nil
) async throws -> String {
    let validationErrors = await WorkflowValidator.validate(
        workflowId: workflowId,
        ask: ask,
        roots: Paths.dirsToHome()
    )
    if validationErrors.notEmpty {
        throw ValidationError(
            """
            Workflow tree validation failed:
            \(validationErrors.map(\.description).joined(separator: "\n"))
            """
        )
    }

    let w = try await fetchWorkflow(by: workflowId)
    guard let w else {
        throw ValidationError("Could not load workflow: \(workflowId)")
    }

    guard w.agent.notEmpty else {
        throw ValidationError("Workflow has empty `agent` value. Set it to `oc_docker`, `cc_docker` or other custom agent.")
    }
    let agent = agentBinaryPrefix + w.agent
//    let localAgentExists = PathIO.isFileExistent(
//        atPath: Paths.curDir
//            .appending("openloop").appending("bin")
//            .appending(agent).string
//    )
    let agentExists = PathIO.isFileExistent(
        atPath: Paths.bin.appending(agent).string
    )
    guard agentExists else {
        throw ValidationError("Requested agent not found: \(agent)")
    }

    let levels = try await fetchLevels(w.levels)

    let preparedPersonas = try preparePersonas(levels)
//    defer {
//        cleanUpTempFolders(for: preparedPersonas)
//    }

    // Mirrors the resume pre-pass's rule, so runtime and walk agree.
    assert(preparedPersonas.allSatisfy { $0.notEmpty }, "fetchLevels drops empty levels — none may reach here")
    var runPersonas = preparedPersonas
    let addSingleBottomCompletion = needsSyntheticBottom(levels: runPersonas)
    if addSingleBottomCompletion {
        let bottom = PreparedRunItem(
            id: UUID().uuidString, realId: bottomItemId,
            name: bottomItemId,
            persona: PreparedPersona(
                role: "",
                about: "",
                task: "",
                agent: nil,
                knowledgePath: ""
            ),
            workflow: nil,
            forceRW: true
        )
        runPersonas.append([bottom])
    }

    let res = try await runGraph(
        workflowId: workflowId,
        workflowAgent: agent,
        ask: ask,
        levels: runPersonas,
        outerContext: context,
        session: session,
        levelOffset: levelOffset,
        resumeSkip: resumeSkip
    )
    guard res.notEmpty else {
        throw ValidationError("Empty response from the llm-graph. LLM agent failed.")
    }

    return res
}

private func fetchWorkflow(by id: String) async throws -> Workflow? {
    let w = try await FileLoader.loadWorkflowById(id)
    if let w {
        return w
    }

    // TODO: - fetch workflow from web & save to state/*

    return nil
}

private struct LevelRunItemAndId {
    let id: String
    let p: Persona?
    let w: Workflow?
    let isRW: Bool
}

private func fetchLevels(_ ids: [[String]]) async throws -> [[LevelRunItemAndId]] {
    func fetchPerson(_ id: String) async throws -> Persona? {
        guard let fp = FileLoader.resolvePersonaFile(id: id, from: Paths.curDir) else {
            return nil
        }
        return try await FileLoader.loadPersonaAtPath(fp)
    }

    var res: [[LevelRunItemAndId]] = []
    for level in ids {
        if level.isEmpty {
            continue
        }

        var levelRes: [LevelRunItemAndId] = []

        for id in level {
            if id.hasPrefix(":") {
                let w = try await FileLoader.loadWorkflowById(
                    String(id.trimmingPrefix(":"))
                )
                guard let w else {
                    throw ValidationError("Inner Workflow not found: \(id)")
                }

                levelRes.append(
                    .init(id: id, p: nil, w: w, isRW: false)
                )
            } else {
                let ref = parsePersonaRef(id)
                let p = try await fetchPerson(ref.id)
                guard let p else {
                    throw ValidationError("Persona does not exist: \(ref.id)")
                }

                levelRes.append(
                    .init(id: ref.id, p: p, w: nil, isRW: ref.isRW)
                )
            }
        }

        res.append(levelRes)
    }

    return res
}

// MARK: -


//private func cleanUpTempFolders(for levels: [[PreparedPersona]]) {
//    levels.forEach { personas in
//        personas.forEach { p in
//            let deleted = PathIO.deleteDirectoryAndItsContents(
//                atPath: p.folder
//            )
//            assert(deleted)
//        }
//    }
//}

private func resolveKnowledgePath(for id: String) -> String? {
    FileLoader.resolveKnowledgeDir(id: id, from: Paths.curDir)?.string
}

private func preparePersonaFolder(id: String) throws -> String {
    if let path = resolveKnowledgePath(for: id) {
        return path
    }

    let share = Paths.globalOpenloop
        .appending("knowledge")
        .appending(id).string

    // TODO: - fetch from remote

    throw ValidationError("No persona found and no folder exists. For local-only knowledge create folder: \(Paths.dataFolderName)/knowledge/\(id) (or system-wide: \(share))")
}

private func preparePersonas(
    _ levels: [[LevelRunItemAndId]]
) throws -> [[PreparedRunItem]] {
    var knowledgePaths: [String: String] = [:]

    for runItems in levels {
        for ri in runItems {
            guard let p = ri.p else { continue }

            let usesProjectBinAgent: Bool
            switch resolveAgent(p.agent, workflowAgent: "") {
            case .projectBin: usesProjectBinAgent = true
            case .userLocalBin, .workflowFallback: usesProjectBinAgent = false
            }

            if usesProjectBinAgent {
                knowledgePaths[ri.id] = ""
            } else {
                knowledgePaths[ri.id] = try preparePersonaFolder(id: ri.id)
            }
        }
    }

    return try levels.map { personasAndIds in
        let soloOnLevel = personasAndIds.count == 1
        return try personasAndIds.map { personaAndId in
            if let p = personaAndId.p {
                guard let knowledgePath = knowledgePaths[personaAndId.id] else {
                    assertionFailure("Knowledge path not prepared for `\(personaAndId.id)`")
                    throw ValidationError("Knowledge path not prepared for `\(personaAndId.id)`")
                }

                let effectiveRW = personaAndId.isRW && soloOnLevel
                return PreparedRunItem(
                    id: UUID().uuidString, realId: personaAndId.id,
                    name: p.name,
                    persona: PreparedPersona(
                        role: p.role,
                        about: p.about,
                        task: p.task,
                        agent: p.agent.map { agentBinaryPrefix + $0 },
                        knowledgePath: knowledgePath
                    ),
                    workflow: nil,
                    forceRW: effectiveRW
                )
            } else if let w = personaAndId.w {
                return PreparedRunItem(
                    id: UUID().uuidString, realId: personaAndId.id,
                    name: w.name,
                    persona: nil,
                    workflow: PreparedWorkflow(
                        agent: w.agent,
                        desc: w.desc
                    ),
                    forceRW: false
                )
            } else {
                assertionFailure("Level item is neither persona nor workflow: `\(personaAndId.id)`")
                throw ValidationError("Level item is neither persona nor workflow: `\(personaAndId.id)`")
            }
        }
    }
}

private enum AgentSource {
    case projectBin(name: String, path: FilePath)
    case userLocalBin(name: String, path: FilePath)
    case workflowFallback(name: String, path: FilePath)
}

private struct PersonaRunContext {
    let prefix: String
    let mcpPath: String?
}

private func personaRunContext(personaId: String, runId: String, runDir: FilePath) throws -> PersonaRunContext {
    guard isRealPersona(personaId) else { return PersonaRunContext(prefix: "", mcpPath: nil) }
    let (files, mcps) = try collectContext(personaId: personaId, runDir: runDir)
    assert(files.allSatisfy { $0.string.hasPrefix(runDir.string) })
    // `lastComponent` is Optional — unwrap or the prompt gets `/context/Optional("…")`; `@` = agent-side file mention.
    let refs = files.compactMap(\.lastComponent).map { "@\(GraphStore.containerCtxDir)/\($0.string)" }
    let prefix = refs.isEmpty ? "" : """
        Context files (absolute paths at filesystem root, outside the working directory, read-only): \(refs.joined(separator: " "))


        """
    return PersonaRunContext(prefix: prefix, mcpPath: GraphStore.writeMcpConfig(mcps, runId: runId))
}

private func isRealPersona(_ id: String) -> Bool {
    id != bottomItemId && id != headItemId && !id.hasPrefix(":")
}

private func collectContext(personaId: String, runDir: FilePath) throws -> ([FilePath], Set<GraphMcpEndpoint>) {
    // one shared ladder walk, the user-global share LAST: global nodes' summaries and MCPs reach every run of every project persona — auth per folder, MCP conflicts nearest-wins
    let ctx = try GraphStore.personaContextAcrossLadder(personaId: personaId, from: Paths.curDir)
    let files = try ctx.texts.map { try writeContextFile($0, runDir: runDir) }
    return (files, ctx.mcps)
}

private func writeContextFile(_ text: String, runDir: FilePath) throws -> FilePath {
    let file = try GraphStore.writeContextFile(text, in: runDir)
    assert(PathIO.isFileExistent(atPath: file.string))
    return file
}

private func runEnv(runDir: FilePath, mcpPath: String?) -> [String: String] {
    var env = ["GRAPH_RUN_DIR": runDir.string]
    if let mcpPath { env["MCP_CONFIG_PATH"] = mcpPath }
    return env
}

private func deleteMcpConfig(_ path: String) {
    guard PathIO.isFileExistent(atPath: path) else { return }
    assert(PathIO.deleteDirectoryAndItsContents(atPath: path))
}

private func resolveAgent(
    _ agentName: String?, workflowAgent: String
) -> AgentSource {
    guard let pa = agentName, pa.notEmpty else {
        return .workflowFallback(
            name: workflowAgent,
            path: Paths.bin.appending(workflowAgent)
        )
    }
    let shortName = String(pa.trimmingPrefix(agentBinaryPrefix))
    if let hit = Paths.dirsToHome().first(where: { dir in
        PathIO.isFileExistent(atPath: dir.appending(Paths.dataFolderName).appending("bin").appending(shortName).string)
    }) {
        return .projectBin(
            name: shortName,
            path: hit.appending(Paths.dataFolderName).appending("bin").appending(shortName)
        )
    }
    let userLocalBin = Paths.bin.appending(pa)
    if PathIO.isFileExistent(atPath: userLocalBin.string) {
        return .userLocalBin(name: pa, path: userLocalBin)
    }
    return .workflowFallback(
        name: workflowAgent,
        path: Paths.bin.appending(workflowAgent)
    )
}

private struct PreparedRunItem: Hashable, Identifiable {
    let id: String
    let realId: String
    let name: String

    let persona: PreparedPersona?
    let workflow: PreparedWorkflow?
    let forceRW: Bool
}

private struct PreparedPersona: Hashable {
    let role: String
    let about: String
    let task: String
//    let folder: String
    let agent: String?
    let knowledgePath: String
}

private struct PreparedWorkflow: Hashable {
    let agent: String
    let desc: String
}

// Other personas and inner workflows in this workflow — the roster the
// executor gets as context. Deduplicated by real id, minus the executor itself
// and the not-a-persona scaffolds (synthetic bottom / head — inner workflows
// ARE listed: they carry no role of their own, so their workflow name + desc
// stand in as the representative info for what the team does).
private func personaRoster(levels: [[PreparedRunItem]], excluding: String) -> [(name: String, role: String)] {
    var seen = Set<String>()
    var roster: [(name: String, role: String)] = []
    for level in levels {
        for item in level {
            guard item.realId != excluding,
                  item.realId != bottomItemId,
                  item.realId != headItemId else { continue }
            guard seen.insert(item.realId).inserted else { continue }
            if let p = item.persona {
                roster.append((item.name.notEmpty ? item.name : item.realId, p.role))
            } else if let w = item.workflow {
                let displayName = item.name.notEmpty ? item.name : String(item.realId.trimmingPrefix(":"))
                roster.append((displayName, w.desc))
            }
        }
    }
    return roster
}

private func runGraph(
    workflowId: String,
    workflowAgent: String,
    ask: String,
    levels: [[PreparedRunItem]],
    outerContext: String?,
    session: String,
    levelOffset: Int = 0,
    resumeSkip: ResumeSkip? = nil
) async throws -> String {
    assert(levels.notEmpty)
    for level in levels { assert(level.notEmpty) }

    let foundRoot = Paths.topInstanceDir(from: Paths.curDir)
    assert(foundRoot != nil, "Valid runs always execute inside an openloop instance, so the top instance dir must exist")
    let rootDir = foundRoot!
    assert(rootDir.string.utf8.count <= Paths.curDir.string.utf8.count)
    assert(rootDir.string.utf8.count > NSHomeDirectory().utf8.count)

    let tops: Set<PreparedRunItem>
    if levels.count > 1 {
        assert(levels[0].notEmpty)
        tops = Set(levels.first!)
    } else {
        tops = []
    }

    let bottoms: Set<PreparedRunItem> = Set(levels.last!)
    assert(bottoms.count == 1)

    let runId = UUID().uuidString
    let ctxRunDir = GraphStore.contextRunDir(runId)
    guard PathIO.createDirectoryIfNotExists(atPath: ctxRunDir.string) else {
        throw ValidationError("Could not create tmp graph-runs folder: \(ctxRunDir.string)")
    }
    defer {
        assert(PathIO.deleteDirectoryAndItsContents(atPath: ctxRunDir.string))
        assert(!PathIO.isDirectoryExistent(atPath: ctxRunDir.string))
        deleteMcpConfig(GraphStore.mcpConfigPath(runId).string)
    }

    typealias P = LLMGraph.Person

    let ps: [String: PreparedRunItem] = levels.reduce(into: [:]) { res, level in
        for p in level { res[p.id] = p }
    }

    let levelByPersonaId: [String: Int] = levels.enumerated().reduce(into: [:]) { res, pair in
        for p in pair.element { res[p.id] = pair.offset + levelOffset }
    }
    @Sendable func runItemById(_ id: String) -> PreparedRunItem {
        guard let p = ps[id] else { preconditionFailure("unknown item \(id)") }
        return p
    }

    // Same ordinal table the pre-pass walks — runtime and walk agree by construction.
    let occurrenceByItemId: [String: Int] = {
        guard resumeSkip != nil else { return [:] }
        var cursor = ResumeOrdinalCursor()
        var res: [String: Int] = [:]
        for (levelIndex, level) in levels.enumerated() {
            let absoluteLevel = levelIndex + levelOffset
            for item in level {
                res[item.id] = cursor.assign(level: absoluteLevel, realId: item.realId)
            }
        }
        return res
    }()

    let g = Graph<String>.withLevels(
        "openloop",
        levels.map { ps in
            ps.map { p in
                P(id: p.id, name: p.name)
            }
        },
        .short
    ) { talk in
        if talk.to != nil {
            fatalError("Not implemented. Should not be called in Graph.short mode. For now use `.short` mode only.")
        }
        let from = runItemById(talk.from.id)

        if let resumeSkip,
           let level = levelByPersonaId[from.id] {
            guard let ordinal = occurrenceByItemId[from.id] else {
                throw ValidationError(
                    "Resume: occurrence table missing item \(from.id) — nothing to skip honestly"
                )
            }
            if let cached = resumeSkip.cachedOutput(
                level: level, realId: from.realId, ordinal: ordinal
            ) {
                return cached
            }
        }

        let parents: [PreparedRunItem: String] = talk.responsesFromParent.reduce(
            into: [:]
        ) { res, pair in
            res[runItemById(pair.key.id)] = pair.value
        }

        let reportsDir = FilePath(NSTemporaryDirectory())
            .appending(UUID().uuidString)
        guard PathIO.createDirectoryIfNotExists(atPath: reportsDir.string) else {
            throw ValidationError("Could not create tmp _reports folder: \(reportsDir.string)")
        }
        defer {
            _ = PathIO.deleteDirectoryAndItsContents(atPath: reportsDir.string)
        }
        let context: String?

        if tops.contains(from) {
            context = outerContext
        } else {
            context = try await contextFromParents(parents, reportsDir: reportsDir)
        }
        let hasContext = context?.notEmpty == true

        let res: String
        let tb = TimedBenchmark()

        if from.realId.hasPrefix(":") {
            assert(from.workflow != nil)
            let innerWorkflowId = String(from.realId.trimmingPrefix(":"))
            assert(levelByPersonaId[from.id] != nil)
            res = try await start(
                innerWorkflowId, ask: ask,
                context: context,
                contextParents: parents.map { p, msg in
                    WorkflowRunLog.Message.Parent(
                        id: p.realId, text: msg
                    )
                },
                session: session,
                levelOffset: levelByPersonaId[from.id]!,
                isTop: false, // nested endings are part of the top-level run, not their own
                resumeSkip: resumeSkip // same session, same map — inner items re-check it
            )
            let success = res.notEmpty

            guard success else {
                throw ValidationError("Inner workflow (\(talk.from.id)) step failed")
            }
        } else {
            assert(from.persona != nil)
            let persona = from.persona!

            let rw = bottoms.contains(from) || from.forceRW

            let coreTask: String
            if persona.task.notEmpty {
                coreTask = """
\(persona.task)

# Project Vision \(rw ? "" : "(read-only context — do not act on this)")
\(ask)
"""
            } else {
                coreTask = ask
            }

            let fakeBottom = from.realId == bottomItemId

            // The team roster — shown only when there is actually a team (2+ members).
            let teammates = personaRoster(levels: levels, excluding: from.realId)
            let teammatesSection: String = {
                guard teammates.count >= 2 else { return "" }
                let lines = teammates.map { teammate in
                    teammate.role.notEmpty
                        ? "- \(teammate.name) — \(teammate.role)"
                        : "- \(teammate.name)"
                }
                return """

# Teammates & Teams
\(lines.joined(separator: "\n"))

You are one member of this team, not the whole of it. Stay in your lane: do not go into the territory of another teammate's scope — do not waste time doing somebody else's job, even if you spot it is needed or trivial.

"""
            }()

            let runCtx = try personaRunContext(personaId: from.realId, runId: runId, runDir: ctxRunDir)
            let prompt = """
\(runCtx.prefix)
# Task (your scope)
\(coreTask)

\(teammatesSection)

# Instructions
- This step is yours alone: do only the work in `# Task (your scope)`. Everything else belongs to teammates — never do it yourself; if you see it's needed, recommend it in your report for the teammate who owns it (your report is their only input).
\(runCtx.prefix.isEmpty ? "" : "- Context files are read-only.")
\(hasContext
    ? (fakeBottom
        ? "- Read directions provided by your teammates in `_reports` folder — inputs only, never something your own report may point back at"
        : "- Read directions provided by your teammates in `../_reports` folder — inputs only, never something your own report may point back at")
    : ""
)
\(fakeBottom
    ? "- Begin working on the task"
    : "- `cd ..` to the project root folder to begin the task, applying knowledge from guides in this folder"
)
- When done, save your findings to `_my/report.md` in the project root folder.
\(hasContext
    ? "- Your report travels alone: the `_reports` folder you read is temporary and is gone before the next level runs. Never reference a teammate's report as a place to go look — no 'see _reports/...md', no 'as Mike's report says', no '§6 of the architect's report'. Synthesize the full answer instead: carry relevant fact(s), figure(s), decision(s) or requirement(s) and open question from your teammates' reports that the next reader needs — restate it, quote it, or name the value inline. Credit a teammate by name where credit is due, but a credit is not a citation: nothing in your report may require the reader to open a file you read. The test: someone who has never seen your `_reports` folder must be able to act on your report alone."
    : ""
)
"""

            let mode: String? = bottoms.contains(from) || from.forceRW ? nil : "plan"

            let systemPrompt = persona.about

            let resolved = resolveAgent(
                persona.agent, workflowAgent: workflowAgent
            )

            let (agent, agentPath): (String, FilePath) = switch resolved {
            case let .projectBin(name, path),
                 let .userLocalBin(name, path),
                 let .workflowFallback(name, path):
                (name, path)
            }

            let knowledgePath: String
            if from.realId == bottomItemId || from.realId == headItemId {
                knowledgePath = from.realId
            } else {
                knowledgePath = persona.knowledgePath
            }

            var args = [rootDir.string, knowledgePath, prompt, systemPrompt]
            if let mode {
                args.append(mode)
            }

            // Born locked into the topmost parent project (see `topmostParentChroot`); the wrapper
            // cd's into the active project before the script runs — the folder rule the yolo launchers mount.
            guard let output = try await spawnLocked(
                agentPath,
                args: args,
                chroot: topmostParentChroot(for: Paths.curDir.string),
                cwd: Paths.curDir.string,
                env: runEnv(runDir: ctxRunDir, mcpPath: runCtx.mcpPath),
                stdin: context
            ) else {
                throw ValidationError("No output from agent `\(agent)` (\(from.name))")
            }
            res = output

            let success = res.notEmpty

            let log = PersonaRunLog(
                success: success,
                took: Int(tb.intervalSinceInitialized),
                startedAt: tb.startTime, endedAt: tb.now,

                workflowId: workflowId,
                personaId: from.realId,

                agent: agent,
                msg: .init(
                    input: prompt, output: res,
                    parents: parents.map { p, msg in
                        PersonaRunLog.Message.Parent(
                            id: p.realId, text: msg
                        )
                    }
                ),
                session: session,
                level: levelByPersonaId[from.id]
            )
            try await FileLoader.saveRunLog(
                log,
                at: Paths.curDir.string
            )

            guard success else {
                throw ValidationError("Person (\(from.name)) step failed")
            }
        }

        return res
    }

    return try await g.run(ask)

}

private func slugify(_ s: String) -> String {
    s.lowercased()
        .components(separatedBy: CharacterSet.alphanumerics.inverted)
        .filter { $0.notEmpty }
        .joined(separator: "-")
}

private func contextFromParents(
    _ all: [PreparedRunItem: String],
    reportsDir: FilePath
) async throws -> String? {
    guard all.notEmpty else { return nil }

    for pair in all {
        let item = pair.key
        let suffix = Int.random(in: uniqueSuffixRange)
        let fileName: String

        if let p = item.persona {
            if item.name.notEmpty, p.role.notEmpty {
                fileName = "from-\(slugify(item.name))-\(slugify(p.role))-\(suffix).md"
            } else {
                fileName = "by-\(slugify(p.role))-\(suffix).md"
            }
        } else if item.workflow != nil {
            fileName = "\(slugify(item.name))-\(suffix).md"
        } else {
            assertionFailure("Neither persona nor workflow: \(item.id)")
            throw ValidationError("Neither persona nor workflow: \(item.id)")
        }

        let filePath = reportsDir.appending(fileName)
        let f = File(filePath.string)
        guard await f.write(Data(pair.value.utf8)) else {
            throw ValidationError("Could not write report file: \(filePath.string)")
        }
    }

    return reportsDir.string
}
