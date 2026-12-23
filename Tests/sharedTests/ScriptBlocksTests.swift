import XCTest
import shared

final class ScriptBlocksTests: XCTestCase {

    // MARK: parse

    func testPlainJsonReplyParses() {
        let blocks = ScriptBlocks.parse(reply([["contents": "echo hi", "type": "shell-script", "safety": "green", "estimate": "~5s"]]))
        XCTAssertEqual(blocks?.count, 1)
        XCTAssertEqual(blocks?.first?.contents, "echo hi")
        XCTAssertEqual(blocks?.first?.type, .shellScript)
        XCTAssertEqual(blocks?.first?.safety, "green")
        XCTAssertEqual(blocks?.first?.estimate, "~5s")
        XCTAssertFalse(try XCTUnwrap(blocks?.first).syntaxOk, "a freshly parsed block carries no verdict yet")
    }

    func testFencedJsonSpanParsesWithProseAroundIt() {
        let reply = "Sure — here is the pull-out:\n```json\n[{\"contents\": \"echo hi\", \"type\": \"shell-script\", \"safety\": \"orange\", \"estimate\": \"~10s\"}]\n```\nHope that helps."
        let blocks = ScriptBlocks.parse(reply)
        XCTAssertEqual(blocks?.count, 1)
        XCTAssertEqual(blocks?.first?.contents, "echo hi")
        XCTAssertEqual(blocks?.first?.safety, "orange")
    }

    func testUnparseableReplyReturnsNothing() {
        XCTAssertNil(ScriptBlocks.parse("no json at all, just prose"))
    }

    func testUnparseableFenceReturnsNothing() {
        let reply = "prose\n```json\n[{\"contents\": broken\n```"
        XCTAssertNil(ScriptBlocks.parse(reply))
    }

    func testEmptyArrayIsEmptyListNotNil() {
        XCTAssertEqual(ScriptBlocks.parse("[]")?.count, 0)
    }

    func testWhitespaceOnlyContentsDrops() {
        let blocks = ScriptBlocks.parse(reply([["contents": "   \n\t", "type": "shell-script"]]))
        XCTAssertEqual(blocks?.count, 0)
    }

    func testMissingContentsDrops() {
        let blocks = ScriptBlocks.parse(reply([["type": "shell-script"]]))
        XCTAssertEqual(blocks?.count, 0)
    }

    // MARK: text blocks

    func testTextBlocksSurviveWithContentsAndType() {
        let blocks = ScriptBlocks.parse(reply([
            ["contents": "Run the tests first:", "type": "text"],
            ["contents": "npm test", "type": "shell-script", "safety": "green", "estimate": "~30s"],
            ["contents": "Then check the diff:", "type": "text"],
        ]))
        XCTAssertEqual(blocks?.count, 3)
        XCTAssertEqual(blocks?[0].type, .text)
        XCTAssertEqual(blocks?[0].contents, "Run the tests first:")
        XCTAssertEqual(blocks?[1].type, .shellScript)
        XCTAssertEqual(blocks?[2].type, .text)
        XCTAssertEqual(blocks?[2].contents, "Then check the diff:")
    }

    func testTextBlocksCarryNoSafetyNoEstimateNoVerdict() {
        let blocks = ScriptBlocks.parse(reply([
            ["contents": "just prose", "type": "text", "safety": "green", "estimate": "~5s"],
        ]))
        XCTAssertEqual(blocks?.count, 1)
        XCTAssertNil(blocks?.first?.safety, "a text block carries no safety tier")
        XCTAssertNil(blocks?.first?.estimate, "a text block carries no estimate")
        XCTAssertFalse(try XCTUnwrap(blocks?.first).syntaxOk, "a text block has no syntax verdict")
    }

    func testTextBlockContentsStayVerbatim() {
        let contents = "First line\nsecond line\ntrailing newline\n\nblank line"
        let blocks = ScriptBlocks.parse(reply([["contents": contents, "type": "text"]]))
        XCTAssertEqual(blocks?.first?.contents, contents)
    }

    func testTextBlockWithWhitespaceOnlyContentsDrops() {
        let blocks = ScriptBlocks.parse(reply([["contents": "   \n\t", "type": "text"]]))
        XCTAssertEqual(blocks?.count, 0)
    }

    func testMixedBlocksKeepModelOrder() {
        let blocks = ScriptBlocks.parse(reply([
            ["contents": "prose one", "type": "text"],
            ["contents": "echo 1", "type": "shell-script"],
            ["contents": "prose two", "type": "text"],
            ["contents": "echo 2", "type": "shell-script"],
        ]))
        XCTAssertEqual(blocks?.map(\.type), [.text, .shellScript, .text, .shellScript])
        XCTAssertEqual(blocks?.map(\.contents), ["prose one", "echo 1", "prose two", "echo 2"])
    }

    func testUnknownTypeStillDrops() {
        let blocks = ScriptBlocks.parse(reply([["contents": "echo hi", "type": "python"]]))
        XCTAssertEqual(blocks?.count, 0)
    }

    func testWithSyntaxChecksSkipsTextBlocks() async {
        let dir = tempDir()
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let text = ScriptBlock(id: "t1", contents: "not a script", type: .text)
        let script = ScriptBlock(id: "s1", contents: "echo ok", type: .shellScript)
        let checked = await ScriptBlocks.withSyntaxChecks([text, script], in: dir)
        XCTAssertEqual(checked.count, 2)
        XCTAssertFalse(checked[0].syntaxOk, "a text block is never checked — no bash -n, no verdict")
        XCTAssertTrue(checked[1].syntaxOk, "a shell-script block still gets its verdict")
    }

    func testUnrecognizedSafetyRendersBlankAndBlockSurvives() {
        let blocks = ScriptBlocks.parse(reply([["contents": "echo hi", "type": "shell-script", "safety": "purple"]]))
        XCTAssertEqual(blocks?.count, 1)
        XCTAssertNil(blocks?.first?.safety, "an unrecognized tier must render blank, never a gate")
    }

    func testEstimateTrimmedAndOverCapBlank() {
        let trimmed = ScriptBlocks.parse(reply([["contents": "echo hi", "type": "shell-script", "estimate": "  ~30s  "]]))
        XCTAssertEqual(trimmed?.first?.estimate, "~30s")
        let big = String(repeating: "a", count: ScriptBlock.estimateMaxChars + 1)
        let oversized = ScriptBlocks.parse(reply([["contents": "echo hi", "type": "shell-script", "estimate": big]]))
        XCTAssertNil(oversized?.first?.estimate, "over-cap estimates render blank, never truncated")
    }

    func testVerbatimContentsStayExactlyAsTheSummaryStatesThem() {
        let contents = "echo  hello\nsecond line\ntrailing newline"
        let blocks = ScriptBlocks.parse(reply([["contents": contents, "type": "shell-script"]]))
        XCTAssertEqual(blocks?.first?.contents, contents)
    }

    func testIdsAreAppMintedNotModelMinted() {
        let a = ScriptBlocks.parse(reply([["contents": "echo a", "type": "shell-script"]]))
        let b = ScriptBlocks.parse(reply([["contents": "echo a", "type": "shell-script"]]))
        XCTAssertNotEqual(a?.first?.id, b?.first?.id, "both replies get their own app-minted id")
    }

    func testExtraFieldsAreIgnored() {
        let blocks = ScriptBlocks.parse(reply([["contents": "echo hi", "type": "shell-script", "note": "noise"]]))
        XCTAssertEqual(blocks?.count, 1)
    }

    func testMultipleBlocksKeepOrder() {
        let blocks = ScriptBlocks.parse(reply([
            ["contents": "echo 1", "type": "shell-script"],
            ["contents": "echo 2", "type": "shell-script"],
        ]))
        XCTAssertEqual(blocks?.map(\.contents), ["echo 1", "echo 2"])
    }

    // MARK: withSyntaxChecks

    func testValidScriptIsExecutable() async {
        let dir = tempDir()
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let blocks = await ScriptBlocks.withSyntaxChecks(
            [ScriptBlock(id: "b1", contents: "echo hi\n")], in: dir
        )
        XCTAssertEqual(blocks.count, 1)
        XCTAssertTrue(blocks[0].syntaxOk)
        XCTAssertTrue(PathIO.isFileExistent(atPath: (dir as NSString).appendingPathComponent("block-b1.sh")),
                      "the block is written into the job's own folder for the check")
    }

    func testInvalidScriptIsNotExecutable() async {
        let dir = tempDir()
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let blocks = await ScriptBlocks.withSyntaxChecks(
            [ScriptBlock(id: "b1", contents: "if [ then\n")], in: dir
        )
        XCTAssertEqual(blocks.count, 1)
        XCTAssertFalse(blocks[0].syntaxOk)
    }

    // MARK: qaBlocksPrompt

    func testQaBlocksPromptWritesTwoFilesAndReferencesThem() throws {
        let jobId = "blocks-test-\(UUID().uuidString)"
        defer { GraphStore.deleteContextRunDir(jobId) }
        let prompt = try ScriptBlocks.qaBlocksPrompt(
            question: "the ask?", summary: "the summary", jobId: jobId
        )
        let dir = GraphStore.contextRunDir(jobId)
        XCTAssertEqual(try? String(contentsOfFile: dir.appending("question.md").string, encoding: .utf8), "the ask?")
        XCTAssertEqual(try? String(contentsOfFile: dir.appending("summary.md").string, encoding: .utf8), "the summary")
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appending("answer.md").string),
                       "the extraction pulls from the summary — no answer file is staged")
        XCTAssertTrue(prompt.contains("@\(GraphStore.containerCtxDir)/question.md"))
        XCTAssertTrue(prompt.contains("@\(GraphStore.containerCtxDir)/summary.md"))
        XCTAssertFalse(prompt.contains("answer.md"))
        XCTAssertTrue(prompt.contains("QUESTION:"))
        XCTAssertTrue(prompt.contains("SUMMARY:"))
        XCTAssertFalse(prompt.contains("ANSWER:"))
    }

    func testPromptGivesAFullJsonExampleAndNoLifecycleJargon() throws {
        let jobId = "blocks-test-\(UUID().uuidString)"
        defer { GraphStore.deleteContextRunDir(jobId) }
        let prompt = try ScriptBlocks.qaBlocksPrompt(
            question: "the ask?", summary: "the summary", jobId: jobId
        )
        XCTAssertTrue(prompt.contains("\"contents\": \"npm test\""),
                      "the instruction must show a full JSON example so the model does not guess fields")
        XCTAssertTrue(prompt.contains("\"type\": \"shell-script\""))
        XCTAssertTrue(prompt.contains("\"type\": \"text\""))
        XCTAssertTrue(prompt.contains("\"safety\"") && prompt.contains("\"estimate\""))
        XCTAssertTrue(prompt.contains("break"),
                      "the instruction must tell the model to break the SUMMARY into blocks")
        XCTAssertFalse(prompt.contains("answer"),
                       "the extraction parses the summary — the word \"answer\" is nowhere in the instruction")
        XCTAssertFalse(prompt.contains("host-ready"),
                       "lifecycle jargon is internal knowledge, not prompt")
        XCTAssertFalse(prompt.contains("container"))
        XCTAssertFalse(prompt.contains("auto-execute"))
    }

    func testPromptStatesShellScriptsAreCheckedWithBashN() throws {
        let jobId = blocksTestJobId()
        defer { GraphStore.deleteContextRunDir(jobId) }
        let prompt = try ScriptBlocks.qaBlocksPrompt(question: "q", summary: "s", jobId: jobId)
        XCTAssertTrue(prompt.contains("'bash -n'"), "the instruction must state that shell-script contents will be checked with 'bash -n'")
    }

    func testPromptAsksAgentToAnalyseAndOnlyPromoteBashCheckableContents() throws {
        let jobId = blocksTestJobId()
        defer { GraphStore.deleteContextRunDir(jobId) }
        let prompt = try ScriptBlocks.qaBlocksPrompt(question: "q", summary: "s", jobId: jobId)
        XCTAssertTrue(prompt.contains("Actively analyse the SUMMARY for shell commands"), "the instruction must make the agent actively look for shell commands, not wait for them to be set apart")
        XCTAssertTrue(prompt.contains("look for and parse them wherever they appear, fenced or plain"), "shell commands must be parsed wherever they appear, not only when fenced")
        XCTAssertTrue(prompt.contains("would pass a 'bash -n' check"), "only bash -n-checkable contents may become shell-script blocks")
        XCTAssertTrue(prompt.contains("anything that would not stays a \"text\" block"), "non-checkable contents and explanations stay text blocks")
    }

    func testStagingFailureOnSecondWriteRemovesJobDir() throws {
        let jobId = blocksTestJobId()
        let dir = GraphStore.contextRunDir(jobId)
        try FileManager.default.createDirectory(atPath: dir.string, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(atPath: dir.appending("summary.md").string, withIntermediateDirectories: false)
        XCTAssertThrowsError(try ScriptBlocks.qaBlocksPrompt(question: "q", summary: "s", jobId: jobId))
        XCTAssertFalse(PathIO.isDirectoryExistent(atPath: dir.string), "a failed second write must not orphan a half-staged job dir")
    }

    func testStagingFailureOnFirstWriteRemovesJobDir() throws {
        let jobId = blocksTestJobId()
        let dir = GraphStore.contextRunDir(jobId)
        try FileManager.default.createDirectory(atPath: dir.string, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(atPath: dir.appending("question.md").string, withIntermediateDirectories: false)
        XCTAssertThrowsError(try ScriptBlocks.qaBlocksPrompt(question: "q", summary: "s", jobId: jobId))
        XCTAssertFalse(PathIO.isDirectoryExistent(atPath: dir.string), "a failed first write must not leave a job dir behind")
    }

    func testPromptIsByteIdenticalForFixedInputsAcrossJobIds() throws {
        let first = blocksTestJobId()
        let second = blocksTestJobId()
        defer { GraphStore.deleteContextRunDir(first); GraphStore.deleteContextRunDir(second) }
        let a = try ScriptBlocks.qaBlocksPrompt(question: "q", summary: "s", jobId: first)
        let b = try ScriptBlocks.qaBlocksPrompt(question: "q", summary: "s", jobId: second)
        XCTAssertEqual(a, b, "the prompt embeds no jobId — fixed inputs render byte-identically")
        XCTAssertTrue(a.hasPrefix("Context files (absolute paths at filesystem root, outside the working directory, read-only): @\(GraphStore.containerCtxDir)/question.md and @\(GraphStore.containerCtxDir)/summary.md\n"))
        XCTAssertTrue(a.hasSuffix("\n\nQUESTION: @\(GraphStore.containerCtxDir)/question.md\n\nSUMMARY: @\(GraphStore.containerCtxDir)/summary.md"))
    }

    func testStagedDirectoryHoldsExactlyTheTwoFiles() throws {
        let jobId = blocksTestJobId()
        defer { GraphStore.deleteContextRunDir(jobId) }
        _ = try ScriptBlocks.qaBlocksPrompt(question: "q", summary: "s", jobId: jobId)
        XCTAssertEqual(try PathIO.contentsOfDirectory(atPath: GraphStore.contextRunDir(jobId).string).sorted(), ["question.md", "summary.md"])
    }

    // MARK: execution

    func testRunHostExecutesContentsOnTheHost() async throws {
        let dir = tempDir()
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let outcome = try await ScriptBlocks.runHost(contents: "echo hi-from-stdin", chroot: dir, cwd: dir)
        XCTAssertTrue(outcome.success)
        XCTAssertEqual(outcome.exitCode, 0)
        XCTAssertTrue(try XCTUnwrap(outcome.stdout).contains("hi-from-stdin"))
    }

    func testRunHostReportsNonZeroExitCode() async throws {
        let dir = tempDir()
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let outcome = try await ScriptBlocks.runHost(contents: "exit 3", chroot: dir, cwd: dir)
        XCTAssertFalse(outcome.success)
        XCTAssertEqual(outcome.exitCode, 3)
    }

    func testRunHostRunsInTheGivenFolder() async throws {
        let dir = tempDir()
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let outcome = try await ScriptBlocks.runHost(contents: "pwd -P", chroot: dir, cwd: dir)
        XCTAssertTrue(outcome.success)
        let realDir = try XCTUnwrap(PathIO.realPath(atPath: dir))
        XCTAssertEqual(outcome.stdout?.trimmingCharacters(in: .whitespacesAndNewlines), realDir)
    }

    func testRunHostRunsInTheActiveProjectWhileBornInTheChroot() async throws {
        let parent = tempDir()
        defer { try? FileManager.default.removeItem(atPath: parent) }
        let child = (parent as NSString).appendingPathComponent("active-project")
        try FileManager.default.createDirectory(atPath: child, withIntermediateDirectories: true)
        let outcome = try await ScriptBlocks.runHost(contents: "pwd -P", chroot: parent, cwd: child)
        XCTAssertTrue(outcome.success)
        let realChild = try XCTUnwrap(PathIO.realPath(atPath: child))
        XCTAssertEqual(outcome.stdout?.trimmingCharacters(in: .whitespacesAndNewlines), realChild)
    }

    func testRunHostSpawnFailsWhenTheChrootFolderIsMissing() async throws {
        let dir = tempDir()
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let missing = (dir as NSString).appendingPathComponent("no-such-chroot-folder")
        do {
            _ = try await ScriptBlocks.runHost(contents: "echo hi", chroot: missing, cwd: dir)
            XCTFail("a missing chroot folder must fail the spawn honestly")
        } catch {}
    }

    func testRunHostCapturesStderrAndCombinedOutput() async throws {
        let dir = tempDir()
        defer { try? FileManager.default.removeItem(atPath: dir) }
        let outcome = try await ScriptBlocks.runHost(contents: "echo out; echo err >&2; exit 1", chroot: dir, cwd: dir)
        XCTAssertFalse(outcome.success)
        XCTAssertEqual(outcome.exitCode, 1)
        XCTAssertTrue(try XCTUnwrap(outcome.stdout).contains("out"))
        XCTAssertTrue(outcome.stderr.contains("err"))
        XCTAssertTrue(outcome.combinedOutput.contains("out") && outcome.combinedOutput.contains("err"))
    }

    // MARK: helpers

    private func blocksTestJobId() -> String {
        "blocks-test-\(UUID().uuidString)"
    }

    private func reply(_ objects: [[String: Any]]) -> String {
        let data = try! JSONSerialization.data(withJSONObject: objects)
        return String(data: data, encoding: .utf8)!
    }

    private func tempDir() -> String {
        let dir = NSTemporaryDirectory() + "openloop-blocks-\(UUID().uuidString)"
        try! FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        return dir
    }
}
