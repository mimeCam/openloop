import XCTest
import Foundation
import SystemPackage
import shared

private let tmpDirPrefix = "openloop-flag-noop-"
private let matrixSeat = EngineFlagSeat.project
private let flagFileName = "state-ideas.\(json)"
private let garbageFlag = "{ not json5"
private let emptyFlag = ""
private let shieldRule = "*\n"

private enum FlagLayout: Equatable {
    case legacyJSON5(paused: Bool)
    case canonical(paused: Bool)
    case absent, garbage, empty

    static let all: [FlagLayout] = [
        .legacyJSON5(paused: true), .legacyJSON5(paused: false),
        .canonical(paused: true), .canonical(paused: false),
        .absent, .garbage, .empty,
    ]

    var readsPaused: Bool {
        switch self {
        case .legacyJSON5(let paused), .canonical(let paused): paused
        case .absent, .garbage, .empty: false
        }
    }

    func plant(at fp: FilePath, file: StaticString = #filePath, line: UInt = #line) async throws {
        switch self {
        case .legacyJSON5(let paused): try writeRaw(Self.rawFlag(paused), at: fp, file: file, line: line)
        case .canonical(let paused): try await FileLoader.saveIdeaEngineState(IdeaEngineState(paused: paused), at: fp)
        case .garbage: try writeRaw(garbageFlag, at: fp, file: file, line: line)
        case .empty: try writeRaw(emptyFlag, at: fp, file: file, line: line)
        case .absent: break
        }
    }

    private static func rawFlag(_ paused: Bool) -> String { "{paused: \(paused)}" }

    private func writeRaw(_ raw: String, at fp: FilePath, file: StaticString, line: UInt) throws {
        try raw.write(toFile: fp.string, atomically: true, encoding: .utf8)
        XCTAssertEqual(try Data(contentsOf: URL(fileURLWithPath: fp.string)), Data(raw.utf8),
                       "a raw fixture must keep its raw bytes", file: file, line: line)
    }
}

private struct FlagCase {
    let layout: FlagLayout
    let asked: Bool

    var writes: Bool { asked != layout.readsPaused }

    var fileName: String { "\(layout).\(asked).\(json)" }

    var label: String { "\(layout) + lever asks paused=\(asked) → \(writes ? "writes" : "no-op")" }

    static let all = FlagLayout.all.flatMap { layout in
        [true, false].map { asked in FlagCase(layout: layout, asked: asked) }
    }
}

final class IdeaEngineStateNoOpTests: XCTestCase {

    private var tmp: String!

    override func setUpWithError() throws {
        tmp = NSTemporaryDirectory() + tmpDirPrefix + UUID().uuidString
        try FileManager.default.createDirectory(atPath: tmp, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(atPath: tmp)
    }

    func testARepeatChangesNothing() async throws {
        for flag in FlagCase.all where !flag.writes {
            switch flag.layout {
            case .absent: try await assertNoFileAppears(flag)
            case .legacyJSON5, .canonical, .garbage, .empty: try await assertPlantedFlagStaysPut(flag)
            }
        }
    }

    func testARealFlipStillWrites() async throws {
        for flag in FlagCase.all where flag.writes {
            switch flag.layout {
            case .absent: try await assertTheFirstPauseLandsTheFlag(flag)
            case .legacyJSON5, .canonical, .garbage, .empty: try await assertAFlipWrites(flag)
            }
        }
    }

    func testEveryFixtureReadsAsTheMatrixClaims() async throws {
        for layout in FlagLayout.all where layout != .absent {
            let fp = FilePath(tmp).appending("\(layout).\(json)")
            try await layout.plant(at: fp)
            let read = await FileLoader.loadIdeaEngineStateIfReadable(fp)
            XCTAssertEqual(read.effective.paused, layout.readsPaused,
                           "\(layout): the fixture reads as the matrix claims")
        }
    }

    func testARepeatResumeOnAFreshSeatProvisionsNothing() async throws {
        for seat in EngineFlagSeat.allCases {
            let s = freshSeat()
            try await FileLoader.applyEngineState(IdeaEngineState(paused: false), at: s.fp, seat: seat)
            assertNothingAppears(at: s, "\(seat): a resume on a seat that never paused")
        }
    }

    func testAFirstRealPauseOnAFreshSeatProvisionsIt() async throws {
        for seat in EngineFlagSeat.allCases {
            let s = freshSeat()
            try await FileLoader.applyEngineState(IdeaEngineState(paused: true), at: s.fp, seat: seat)
            XCTAssertTrue(PathIO.isDirectoryExistent(atPath: s.dir.string), "\(seat): a real flip lands the folder")
            XCTAssertEqual(try? String(contentsOfFile: s.dir.appending(".gitignore").string, encoding: .utf8),
                           seat.isShielded ? shieldRule : nil, "\(seat): the shield is the seat's property")
        }
    }

    func testReadingAFreshSeatLeavesItUntouched() async {
        for seat in EngineFlagSeat.allCases {
            let s = freshSeat()
            let read = await FileLoader.loadIdeaEngineStateWithRetry(s.fp)
            XCTAssertFalse(read.effective.paused, "\(seat): a missing flag fails open")
            assertNothingAppears(at: s, "\(seat): a read of a seat that never paused")
        }
    }

    // MARK: - Private

    private func freshSeat() -> (dir: FilePath, fp: FilePath) {
        let dir = FilePath(tmp).appending("fresh-\(UUID().uuidString)")
        assert(!PathIO.isDirectoryExistent(atPath: dir.string), "a fresh seat starts absent — a leftover folder hides provisioning")
        return (dir, dir.appending(flagFileName))
    }

    private func assertNothingAppears(at seat: (dir: FilePath, fp: FilePath), _ what: String,
                                      file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertFalse(PathIO.isDirectoryExistent(atPath: seat.dir.string),
                       "\(what): no folder appears", file: file, line: line)
        XCTAssertFalse(PathIO.isFileExistent(atPath: seat.dir.appending(".gitignore").string),
                       "\(what): no shield appears", file: file, line: line)
        XCTAssertFalse(PathIO.isFileExistent(atPath: seat.fp.string),
                       "\(what): no flag appears", file: file, line: line)
    }

    private func assertNoFileAppears(_ flag: FlagCase,
                                     file: StaticString = #filePath, line: UInt = #line) async throws {
        assert(!flag.writes, "\(flag.label): the absent-flag check takes a stated no-op row")
        let fp = FilePath(tmp).appending(flag.fileName)
        try await flag.layout.plant(at: fp, file: file, line: line)
        try await FileLoader.applyEngineState(IdeaEngineState(paused: flag.asked), at: fp, seat: matrixSeat)
        XCTAssertFalse(PathIO.isFileExistent(atPath: fp.string),
                       "\(flag.label): a no-op must leave the flag absent — no file may appear", file: file, line: line)
    }

    private func assertPlantedFlagStaysPut(_ flag: FlagCase,
                                           file: StaticString = #filePath, line: UInt = #line) async throws {
        assert(!flag.writes, "\(flag.label): the stays-put check takes a stated no-op row")
        let fp = FilePath(tmp).appending(flag.fileName)
        try await flag.layout.plant(at: fp, file: file, line: line)
        let before = try backdateAndSnapshot(fp.string, file: file, line: line)
        try await FileLoader.applyEngineState(IdeaEngineState(paused: flag.asked), at: fp, seat: matrixSeat)
        XCTAssertEqual(try fileSnapshot(fp.string, file: file, line: line), before,
                       "\(flag.label): a repeat must preserve bytes and mtime", file: file, line: line)
    }

    private func assertAFlipWrites(_ flag: FlagCase,
                                   file: StaticString = #filePath, line: UInt = #line) async throws {
        assert(flag.writes, "\(flag.label): the flip check takes a stated write row")
        let fp = FilePath(tmp).appending(flag.fileName)
        try await flag.layout.plant(at: fp, file: file, line: line)
        let before = try backdateAndSnapshot(fp.string, file: file, line: line)
        try await FileLoader.applyEngineState(IdeaEngineState(paused: flag.asked), at: fp, seat: matrixSeat)
        let after = try fileSnapshot(fp.string, file: file, line: line)
        XCTAssertNotEqual(after.bytes, before.bytes, "\(flag.label): a real flip must update the bytes", file: file, line: line)
        XCTAssertGreaterThan(after.mtime, before.mtime, "\(flag.label): a real flip must advance mtime", file: file, line: line)
        let landed = await FileLoader.loadIdeaEngineStateIfReadable(fp)
        XCTAssertEqual(landed?.paused, flag.asked, "\(flag.label): the write lands the asked state", file: file, line: line)
    }

    private func assertTheFirstPauseLandsTheFlag(_ flag: FlagCase,
                                                 file: StaticString = #filePath, line: UInt = #line) async throws {
        assert(flag.writes && flag.layout == .absent, "\(flag.label): the first-pause check takes an absent, stated-write row")
        let fp = FilePath(tmp).appending(flag.fileName)
        try await flag.layout.plant(at: fp, file: file, line: line)
        try await FileLoader.applyEngineState(IdeaEngineState(paused: flag.asked), at: fp, seat: matrixSeat)
        XCTAssertTrue(PathIO.isFileExistent(atPath: fp.string),
                      "\(flag.label): a first real pause lands the flag", file: file, line: line)
        let landed = await FileLoader.loadIdeaEngineStateIfReadable(fp)
        XCTAssertEqual(landed?.paused, flag.asked, "\(flag.label): the write lands the asked state", file: file, line: line)
    }
}
