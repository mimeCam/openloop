import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif

private let log = PrintLog(module: "script-blocks")

private let blocksQuestionFileName = "question.md"
private let blocksSummaryFileName = "summary.md"
private let jsonFence = "```json"
private let markdownFence = "```"
private let bashPath = "/bin/bash"
private let bashSyntaxCheckFlag = "-n"
private let blockCheckFilePrefix = "block-"
private let blockCheckFileSuffix = ".sh"

public struct ScriptBlock: Sendable, Equatable {
    public enum Kind: String, Sendable, CaseIterable {
        case text
        case shellScript = "shell-script"
    }

    fileprivate static let safetyTiers: Set<String> = ["green", "orange", "red"]
    public static let estimateMaxChars = 64

    public let id: String
    public let contents: String
    public let type: Kind
    public let safety: String?
    public let estimate: String?
    public var syntaxOk: Bool

    public init(
        id: String,
        contents: String,
        type: Kind = .shellScript,
        safety: String? = nil,
        estimate: String? = nil,
        syntaxOk: Bool = false
    ) {
        Self.assertBlock(id: id, contents: contents, type: type, safety: safety, estimate: estimate)
        self.id = id
        self.contents = contents
        self.type = type
        self.safety = safety
        self.estimate = estimate
        self.syntaxOk = syntaxOk
    }

    private static func assertBlock(id: String, contents: String, type: Kind, safety: String?, estimate: String?) {
        assert(id.notEmpty, "a block carries its minted id")
        assert(contents.trimmingCharacters(in: .whitespacesAndNewlines).notEmpty, "a block carries verbatim contents")
        assert(type != .text || (safety == nil && estimate == nil), "a text block carries no safety or estimate")
    }
}

public enum ScriptBlocks {

    public enum Error: Swift.Error, Equatable {
        case couldNotCreateJobDir
    }

    private struct RawBlock: Decodable {
        let contents: String?
        let type: String?
        let safety: String?
        let estimate: String?
    }

    public static func parse(_ reply: String) -> [ScriptBlock]? {
        if let blocks = decode(reply) { return blocks }
        guard let span = fencedJsonSpan(reply), let blocks = decode(span) else { return nil }
        return blocks
    }

    private static func decode(_ text: String) -> [ScriptBlock]? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let raw = try? JSONDecoder().decode([RawBlock].self, from: Data(trimmed.utf8)) else { return nil }
        return survivingBlocks(raw)
    }

    private static func survivingBlocks(_ raw: [RawBlock]) -> [ScriptBlock] {
        raw.compactMap(survivingBlock)
    }

    private static func survivingBlock(_ raw: RawBlock) -> ScriptBlock? {
        guard let contents = raw.contents, contents.trimmingCharacters(in: .whitespacesAndNewlines).notEmpty,
              let kind = raw.type.flatMap(ScriptBlock.Kind.init(rawValue:)) else { return nil }
        switch kind {
        case .text: return textBlock(contents)
        case .shellScript: return shellScriptBlock(raw, contents: contents)
        }
    }

    private static func textBlock(_ contents: String) -> ScriptBlock {
        assert(contents.trimmingCharacters(in: .whitespacesAndNewlines).notEmpty, "a text block carries verbatim contents")
        return ScriptBlock(id: UUID().uuidString, contents: contents, type: .text)
    }

    private static func shellScriptBlock(_ raw: RawBlock, contents: String) -> ScriptBlock {
        assert(contents.trimmingCharacters(in: .whitespacesAndNewlines).notEmpty, "a shell-script block carries verbatim contents")
        return ScriptBlock(
            id: UUID().uuidString,
            contents: contents,
            type: .shellScript,
            safety: exactSafety(raw.safety),
            estimate: exactEstimate(raw.estimate)
        )
    }

    private static func exactSafety(_ raw: String?) -> String? {
        guard let tier = raw, ScriptBlock.safetyTiers.contains(tier) else { return nil }
        return tier
    }

    private static func exactEstimate(_ raw: String?) -> String? {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), trimmed.notEmpty else { return nil }
        return trimmed.count > ScriptBlock.estimateMaxChars ? nil : trimmed
    }

    private static func fencedJsonSpan(_ reply: String) -> String? {
        guard let open = reply.range(of: jsonFence) else { return nil }
        let rest = reply[open.upperBound...]
        guard let close = rest.range(of: markdownFence) else { return nil }
        return String(rest[..<close.lowerBound])
    }

    public static func withSyntaxChecks(_ blocks: [ScriptBlock], in dir: String) async -> [ScriptBlock] {
        assert(dir.notEmpty, "syntax checks stage into a job dir")
        return await checkedBlocks(blocks, in: dir)
    }

    private static func checkedBlocks(_ blocks: [ScriptBlock], in dir: String) async -> [ScriptBlock] {
        var checked: [ScriptBlock] = []
        for block in blocks { checked.append(await checkedBlock(block, in: dir)) }
        return checked
    }

    private static func checkedBlock(_ block: ScriptBlock, in dir: String) async -> ScriptBlock {
        switch block.type {
        case .text: return block
        case .shellScript:
            var block = block
            block.syntaxOk = await checkSyntax(block, in: dir)
            return block
        }
    }

    private static func checkSyntax(_ block: ScriptBlock, in dir: String) async -> Bool {
        assert(block.type == .shellScript, "only shell-script blocks are syntax-checked")
        assert(block.id.notEmpty, "a syntax check stages by block id")
        assert(dir.notEmpty, "syntax checks stage into a job dir")
        let file = blockCheckFile(block, in: dir)
        guard stageBlockForCheck(block, file: file) else { return false }
        return await bashSyntaxCheck(block, file: file)
    }

    private static func blockCheckFile(_ block: ScriptBlock, in dir: String) -> String {
        (dir as NSString).appendingPathComponent("\(blockCheckFilePrefix)\(block.id)\(blockCheckFileSuffix)")
    }

    private static func stageBlockForCheck(_ block: ScriptBlock, file: String) -> Bool {
        do { try block.contents.write(toFile: file, atomically: true, encoding: .utf8); return true }
        catch { log.warn("script block \(block.id): could not stage for check: \(error)"); return false }
    }

    private static func bashSyntaxCheck(_ block: ScriptBlock, file: String) async -> Bool {
        do { return try await execDetailed(bashPath, args: [bashSyntaxCheckFlag, file]).success }
        catch { log.warn("script block \(block.id): bash -n failed to spawn or exited oddly: \(error)"); return false }
    }

    public static func qaBlocksPrompt(question: String, summary: String, jobId: String) throws -> String {
        assert(jobId.notEmpty, "blocks stage under a job dir, never inline")
        assert(question.notEmpty, "blocks stage the question verbatim")
        assert(summary.notEmpty, "blocks stage the summary verbatim")
        try stageBlocksContext(question: question, summary: summary, jobId: jobId)
        return blocksPromptText()
    }

    fileprivate static let promptInstruction = """
    You are breaking the SUMMARY into ordered blocks, preserving the order it was written in. Actively analyse the SUMMARY for shell commands — look for and parse them wherever they appear, fenced or plain — and decide each one's block by what it is, not how it is set apart.
    The SUMMARY interleaves clearer text with shell scripts, and your job is to break it into exactly that — one object per block, in order:
    - "text" blocks carry the clearer text — the prose and explanations between and around the scripts, kept exactly as written. A text block has no safety or estimate.
    - "shell-script" blocks carry shell/executable commands or instructions — nothing else, and only when the contents exactly as written would pass a 'bash -n' check; anything that would not stays a "text" block. Their contents will be checked with 'bash -n'.
    The SUMMARY is the source of truth. Never invent a block from the question or from your own guess, and never extract a command the SUMMARY does not state.
    Contents must appear VERBATIM in the SUMMARY — never re-worded, re-wrapped, split, or wrapped into a script. They are the one thing that must survive unchanged.
    A shell-script block's "safety" is advisory only — green: nothing to flag, orange: look before running, red: do not run blind. Its "estimate" is a rough expect-this-long guess, e.g. "~30s" or "~2 min" — never a measurement and never a promise.
    If the SUMMARY states no blocks, reply with exactly: []
    Otherwise reply with ONLY a JSON array — no prose, no headings, no markdown fences, no narration — of one object per block, in order:

    ```json
    [
      {
        "contents": "Run the tests first:",
        "type": "text"
      },
      {
        "contents": "npm test",
        "type": "shell-script",
        "safety": "green",
        "estimate": "~30s"
      },
      {
        "contents": "Then check the diff:",
        "type": "text"
      },
      {
        "contents": "git diff --stat\\nsecond line",
        "type": "shell-script",
        "safety": "orange",
        "estimate": "~5s"
      }
    ]
    ```

    A text block has exactly: contents and type. A shell-script block has exactly: contents, type, safety and estimate. No other keys — nothing dropped, nothing added.
    """
    public static func runHost(contents: String, chroot: String, cwd: String) async throws -> ExecOutcome {
        assert(contents.trimmingCharacters(in: .whitespacesAndNewlines).notEmpty, "runHost runs verbatim contents on stdin, never an empty script")
        assert(chroot.notEmpty, "runHost is born locked into chroot")
        assert(cwd.notEmpty, "runHost runs with its working directory at cwd")
        let args = ["-c", "cd -- \"$1\" && exec \(bashPath) -s", "bash", cwd]
        return try await execDetailed(bashPath, args: args, chroot: chroot, stdin: contents)
    }
}

private func stageBlocksContext(question: String, summary: String, jobId: String) throws {
    assert(jobId.notEmpty, "blocks stage under a job dir, never inline")
    assert(question.notEmpty && summary.notEmpty, "blocks stage question + summary verbatim")
    let dir = GraphStore.contextRunDir(jobId)
    do {
        guard PathIO.createDirectoryIfNotExists(atPath: dir.string) else { throw ScriptBlocks.Error.couldNotCreateJobDir }
        try writeBlocksPair(question: question, summary: summary, in: dir)
    } catch { GraphStore.deleteContextRunDir(jobId); throw error }
}

private func writeBlocksPair(question: String, summary: String, in dir: FilePath) throws {
    _ = try GraphStore.writeContextFile(question, in: dir, fileName: blocksQuestionFileName)
    _ = try GraphStore.writeContextFile(summary, in: dir, fileName: blocksSummaryFileName)
}

private func blocksPromptText() -> String {
    let c = GraphStore.containerCtxDir
    return """
    Context files (absolute paths at filesystem root, outside the working directory, read-only): @\(c)/\(blocksQuestionFileName) and @\(c)/\(blocksSummaryFileName)
    \(ScriptBlocks.promptInstruction)

    QUESTION: @\(c)/\(blocksQuestionFileName)

    SUMMARY: @\(c)/\(blocksSummaryFileName)
    """
}
