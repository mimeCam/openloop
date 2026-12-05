import XCTest
import SystemPackage
import shared

private let largePayloadFillByte = UInt8(ascii: "A")
private let largePayloadSizeBytes = 32_768
private let largePayload = Data(repeating: largePayloadFillByte, count: largePayloadSizeBytes)
private let sampleLongPayload = Data("longer payload here".utf8)
private let sampleShortPayload = Data("short".utf8)
private let sampleTinyPayload = Data("tiny".utf8)

/// The writer every json5 file goes through — an idea file is the micro-task sediment, so a rewrite that
/// damages the previous contents is data loss, not a glitch.
final class FileWriteTests: XCTestCase {

    private var tmp: String!

    override func setUpWithError() throws {
        tmp = NSTemporaryDirectory() + "openloop-file-write-\(UUID().uuidString)"
        try FileManager.default.createDirectory(atPath: tmp, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(atPath: tmp)
    }

    private var path: String { FilePath(tmp).appending("state.\(json)").string }

    private func write(_ text: String) async -> Bool {
        await File(path).write(Data(text.utf8))
    }

    private func read() async -> String? {
        await File(path).read().flatMap { String(data: $0, encoding: .utf8) }
    }

    func testCreatesTheFileOnFirstWrite() async {
        let written = await write("one")
        let back = await read()
        XCTAssertTrue(written)
        XCTAssertEqual(back, "one")
    }

    /// The truncate happens UNDER the lock now — a shorter rewrite must not leave the old tail behind.
    func testShorterRewriteLeavesNoTail() async {
        _ = await write("{\"note\": \"a much longer first draft of the note\"}")
        let rewritten = await write("{\"note\": \"short\"}")
        let back = await read()
        XCTAssertTrue(rewritten)
        XCTAssertEqual(back, "{\"note\": \"short\"}", "no bytes of the previous contents may survive")
    }

    func testEmptyRewriteEmptiesTheFile() async {
        _ = await write("payload")
        let emptied = await write("")
        let back = await read()
        XCTAssertTrue(emptied)
        XCTAssertEqual(back, "")
    }

    func testIdenticalWritePreservesBytesAndMtime() async throws {
        try await assertIdenticalWritePreservesSnapshot(sampleLongPayload, label: "small payload")
    }

    func testShorterRewriteAdvancesMtimeAndLeavesNoTail() async throws {
        try await assertShorterOverwriteAdvancesMtime(from: sampleLongPayload, to: sampleShortPayload, label: "small payload")
    }

    func testEmptyWriteCreatesZeroByteFileOnDisk() async {
        let emptyPath = FilePath(tmp).appending("empty-new.\(json)").string
        assert(!PathIO.isFileExistent(atPath: emptyPath), "empty-write test requires a non-existent path")
        let target = File(emptyPath)
        await assertWrite(Data(), to: target, "empty write")
        let back = await target.read()
        XCTAssertTrue(PathIO.isFileExistent(atPath: emptyPath), "empty write must create 0-byte file on disk")
        XCTAssertEqual(back, Data())
    }

    func testLargePayloadIdenticalWritePreservesMtime() async throws {
        try await assertIdenticalWritePreservesSnapshot(largePayload, label: "32 KB payload")
    }

    func testLargePayloadShorterOverwriteLeavesNoTail() async throws {
        try await assertShorterOverwriteAdvancesMtime(from: largePayload, to: sampleTinyPayload, label: "32 KB payload")
    }

    private func assertWrite(_ data: Data, to target: File, _ label: String, file: StaticString = #filePath, line: UInt = #line) async {
        let wrote = await target.write(data)
        XCTAssertTrue(wrote, label, file: file, line: line)
    }

    private func assertIdenticalWritePreservesSnapshot(_ payload: Data, label: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        let target = File(path)
        await assertWrite(payload, to: target, "\(label): initial write", file: file, line: line)
        let before = try backdateAndSnapshot(path, file: file, line: line)
        await assertWrite(payload, to: target, "\(label): identical write", file: file, line: line)
        let after = try fileSnapshot(path, file: file, line: line)
        XCTAssertEqual(after.bytes, payload, "\(label): bytes must match payload", file: file, line: line)
        XCTAssertEqual(after, before, "\(label): identical write must preserve bytes and mtime", file: file, line: line)
    }

    private func assertShorterOverwriteAdvancesMtime(from initial: Data, to shorter: Data, label: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        assert(shorter.count < initial.count, "overwrite payload must be shorter than initial payload")
        let target = File(path)
        await assertWrite(initial, to: target, "\(label): initial write", file: file, line: line)
        let past = try backdateMtime(path, file: file, line: line)
        await assertWrite(shorter, to: target, "\(label): shorter write", file: file, line: line)
        let back = await target.read()
        XCTAssertEqual(back, shorter, "\(label): shorter overwrite must leave no tail", file: file, line: line)
        XCTAssertGreaterThan(try fileMtime(path, file: file, line: line), past, "\(label): shorter overwrite must advance mtime", file: file, line: line)
    }
}
