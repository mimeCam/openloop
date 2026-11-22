import XCTest
import SystemPackage
import shared

/// The engine-flag tripwire — fail-open is the contract: a missing/garbage state file MUST read as "not paused".
final class IdeaEngineStateTests: XCTestCase {

    private var tmp: String!

    override func setUpWithError() throws {
        tmp = NSTemporaryDirectory() + "openloop-idea-engine-\(UUID().uuidString)"
        try FileManager.default.createDirectory(atPath: tmp, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(atPath: tmp)
    }

    func testRoundTripBothValues() async throws {
        for paused in [true, false] {
            let fp = FilePath(tmp).appending("state-ideas-\(paused).\(json)")
            try await FileLoader.saveIdeaEngineState(IdeaEngineState(paused: paused), at: fp)
            let back = await FileLoader.loadIdeaEngineStateIfReadable(fp)
            XCTAssertEqual(back?.paused, paused, "the flag survives the save/load trip — raw: \(paused)")
        }
    }

    func testGarbageAndEmptyFilesFailOpen() async throws {
        let garbage = FilePath(tmp).appending("garbage.\(json)")
        try "{ not json5".write(toFile: garbage.string, atomically: true, encoding: .utf8)
        let empty = FilePath(tmp).appending("empty.\(json)")
        try "".write(toFile: empty.string, atomically: true, encoding: .utf8)
        let fromGarbage = await FileLoader.loadIdeaEngineStateIfReadable(garbage)
        XCTAssertNil(fromGarbage, "garbage = nil → callers read not-paused")
        let fromEmpty = await FileLoader.loadIdeaEngineStateIfReadable(empty)
        XCTAssertNil(fromEmpty, "empty = nil → not-paused")
    }

    func testMissingFileFailsOpen() async {
        let missing = FilePath(tmp).appending("no-such.\(json)")
        let fromMissing = await FileLoader.loadIdeaEngineStateIfReadable(missing)
        XCTAssertNil(fromMissing, "missing = nil → a fresh machine never starts paused")
    }
}