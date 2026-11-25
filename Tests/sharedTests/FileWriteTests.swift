import XCTest
import SystemPackage
import shared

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
}
