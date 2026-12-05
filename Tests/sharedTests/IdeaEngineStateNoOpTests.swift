import XCTest
import Foundation
import SystemPackage
import shared

private let tmpDirPrefix = "openloop-flag-noop-"

/// What sits on disk before the lever is pulled — seeded as raw bytes where a canonical save would re-encode it.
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
        case .legacyJSON5(let paused): try writeRaw("{paused: \(paused)}", at: fp, file: file, line: line)
        case .canonical(let paused): try await FileLoader.saveIdeaEngineState(IdeaEngineState(paused: paused), at: fp)
        case .garbage: try writeRaw("{ not json5", at: fp, file: file, line: line)
        case .empty: try writeRaw("", at: fp, file: file, line: line)
        case .absent: break
        }
    }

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
            if flag.layout == .absent {
                try await assertNoFileAppears(flag)
            } else {
                try await assertPlantedFlagStaysPut(flag)
            }
        }
    }

    func testARealFlipStillWrites() async throws {
        for flag in FlagCase.all where flag.writes {
            if flag.layout == .absent {
                try await assertTheFirstPauseLandsTheFlag(flag)
            } else {
                try await assertAFlipWrites(flag)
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

    // MARK: - Private

    private func assertNoFileAppears(_ flag: FlagCase,
                                     file: StaticString = #filePath, line: UInt = #line) async throws {
        assert(!flag.writes, "\(flag.label): the absent-flag check takes a stated no-op row")
        let fp = FilePath(tmp).appending(flag.fileName)
        try await flag.layout.plant(at: fp, file: file, line: line)
        try await FileLoader.applyEngineState(IdeaEngineState(paused: flag.asked), at: fp)
        XCTAssertFalse(PathIO.isFileExistent(atPath: fp.string),
                       "\(flag.label): a no-op must leave the flag absent — no file may appear", file: file, line: line)
    }

    private func assertPlantedFlagStaysPut(_ flag: FlagCase,
                                           file: StaticString = #filePath, line: UInt = #line) async throws {
        assert(!flag.writes, "\(flag.label): the stays-put check takes a stated no-op row")
        let fp = FilePath(tmp).appending(flag.fileName)
        try await flag.layout.plant(at: fp, file: file, line: line)
        let before = try backdateAndSnapshot(fp.string, file: file, line: line)
        try await FileLoader.applyEngineState(IdeaEngineState(paused: flag.asked), at: fp)
        XCTAssertEqual(try fileSnapshot(fp.string, file: file, line: line), before,
                       "\(flag.label): a repeat must preserve bytes and mtime", file: file, line: line)
    }

    private func assertAFlipWrites(_ flag: FlagCase,
                                   file: StaticString = #filePath, line: UInt = #line) async throws {
        assert(flag.writes, "\(flag.label): the flip check takes a stated write row")
        let fp = FilePath(tmp).appending(flag.fileName)
        try await flag.layout.plant(at: fp, file: file, line: line)
        let before = try backdateAndSnapshot(fp.string, file: file, line: line)
        try await FileLoader.applyEngineState(IdeaEngineState(paused: flag.asked), at: fp)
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
        try await FileLoader.applyEngineState(IdeaEngineState(paused: flag.asked), at: fp)
        XCTAssertTrue(PathIO.isFileExistent(atPath: fp.string),
                      "\(flag.label): a first real pause lands the flag", file: file, line: line)
        let landed = await FileLoader.loadIdeaEngineStateIfReadable(fp)
        XCTAssertEqual(landed?.paused, flag.asked, "\(flag.label): the write lands the asked state", file: file, line: line)
    }
}
