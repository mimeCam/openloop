import XCTest
import Foundation
import SystemPackage
import shared

private let tmpDirPrefix = "openloop-lever-noop-"
private let leverText = "repeat pause must not rewrite me"
private let leverWorkflowId = "nightly-guard"
private let leverMachineId = "mbp-1"
private let leverCreatedRefDate: Double = 700_000_000
private let leverLastExecutedRefDate: Double = 700_000_100
private let leverSubtaskId = "s1"
private let leverSubtaskTask = "do"
private let leverSubtaskOutput = "done"

/// A legacy fixture is seeded as raw bytes — `saveIdea` would re-encode it canonical.
private enum LeverLayout {
    case legacyJSON5(raw: String)
    case canonical
}

private enum LeverFixture: CaseIterable {
    case legacyPaused, legacyIdle, canonicalPaused, canonicalIdle

    var label: String {
        switch self {
        case .legacyPaused: "legacy JSON5, repeat pause"
        case .legacyIdle: "legacy JSON5, repeat resume"
        case .canonicalPaused: "canonical file, repeat pause"
        case .canonicalIdle: "canonical file, repeat resume"
        }
    }

    var fileName: String {
        switch self {
        case .legacyPaused: "legacy-paused.\(json)"
        case .legacyIdle: "legacy-idle.\(json)"
        case .canonicalPaused: "canonical-paused.\(json)"
        case .canonicalIdle: "canonical-idle.\(json)"
        }
    }

    var repeatState: IdeaState {
        switch self {
        case .legacyPaused, .canonicalPaused: .paused
        case .legacyIdle, .canonicalIdle: .idle
        }
    }

    var flippedState: IdeaState {
        switch self {
        case .legacyPaused, .canonicalPaused: .idle
        case .legacyIdle, .canonicalIdle: .paused
        }
    }

    var layout: LeverLayout {
        switch self {
        case .legacyPaused:
            .legacyJSON5(raw: #"{ text: "legacy", workflow_id: "\#(leverWorkflowId)", created_at: \#(leverCreatedRefDate), state: "paused" }"#)
        case .legacyIdle:
            .legacyJSON5(raw: #"{ text: "legacy", workflow_id: "\#(leverWorkflowId)", created_at: \#(leverCreatedRefDate) }"#)
        case .canonicalPaused, .canonicalIdle:
            .canonical
        }
    }

    /// Every field populated — synthesized `Equatable` protects only the fields a fixture fills.
    private var canonicalIdea: Idea {
        Idea(text: leverText, workflowId: leverWorkflowId, createdAt: leverCreatedRefDate,
             state: repeatState, lastExecutedAt: leverLastExecutedRefDate,
             miniSubtasks: [MiniSubtask(id: leverSubtaskId, task: leverSubtaskTask, result: .ok, output: leverSubtaskOutput)],
             claimedBy: fixtureOwner(for: repeatState))
    }

    func seed(at fp: FilePath, file: StaticString = #filePath, line: UInt = #line) async throws -> Idea {
        switch layout {
        case .legacyJSON5(let raw):
            try raw.write(toFile: fp.string, atomically: true, encoding: .utf8)
            try assertPlantedBytes(raw, at: fp, label: label, file: file, line: line)
        case .canonical:
            try await FileLoader.saveIdea(canonicalIdea, at: fp)
        }
        return try await FileLoader.loadIdeaAtPath(fp)
    }
}

/// Exhaustive on purpose — a new `IdeaState` must decide its fixture owner here, never inherit nil.
private func fixtureOwner(for state: IdeaState) -> String? {
    switch state {
    case .paused: return leverMachineId
    case .idle: return nil
    case .running, .done, .blocked:
        assertionFailure("the lever's matrix holds only paused and idle — running, done and blocked are the executor's alone")
        return nil
    }
}

private func assertPlantedBytes(_ raw: String, at fp: FilePath, label: String,
                                file: StaticString = #filePath, line: UInt = #line) throws {
    let planted = try Data(contentsOf: URL(fileURLWithPath: fp.string))
    XCTAssertEqual(planted, Data(raw.utf8), "\(label): a legacy fixture must keep its raw bytes", file: file, line: line)
}

final class IdeaLeverNoOpTests: XCTestCase {

    private var tmp: String!

    override func setUpWithError() throws {
        tmp = NSTemporaryDirectory() + tmpDirPrefix + UUID().uuidString
        try FileManager.default.createDirectory(atPath: tmp, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(atPath: tmp)
    }

    func testRepeatLeverLeavesBytesAndMtimeUntouched() async throws {
        for fixture in LeverFixture.allCases {
            try await assertRepeatLeverIsANoOp(fixture)
        }
    }

    func testAChangedLeverStillWrites() async throws {
        for fixture in LeverFixture.allCases {
            try await assertLeverWrites(fixture)
        }
    }

    func testApplyingTheSameStateTwiceChangesNothing() {
        for state in [IdeaState.paused, .idle] {
            let idea = Idea(text: leverText, workflowId: leverWorkflowId, createdAt: leverCreatedRefDate,
                            state: state, lastExecutedAt: leverLastExecutedRefDate,
                            miniSubtasks: [MiniSubtask(id: leverSubtaskId, task: leverSubtaskTask)],
                            claimedBy: fixtureOwner(for: state))
            XCTAssertEqual(idea.applying(state), idea, "a repeat of the current state must return an equal value")
            XCTAssertEqual(idea.applying(state).applying(state), idea, "and so must a repeat of the repeat")
        }
    }

    // MARK: - Private

    private func seedAndBackdate(_ fixture: LeverFixture,
                                 file: StaticString = #filePath, line: UInt = #line) async throws -> (fp: FilePath, idea: Idea, before: FileSnapshot) {
        let fp = FilePath(tmp).appending(fixture.fileName)
        let idea = try await fixture.seed(at: fp, file: file, line: line)
        XCTAssertEqual(idea.state, fixture.repeatState, "\(fixture.label): the fixture must start where the lever repeats", file: file, line: line)
        return (fp, idea, try backdateAndSnapshot(fp.string, file: file, line: line))
    }

    private func assertRepeatLeverIsANoOp(_ fixture: LeverFixture,
                                          file: StaticString = #filePath, line: UInt = #line) async throws {
        let (fp, seeded, before) = try await seedAndBackdate(fixture, file: file, line: line)
        var idea = seeded
        try await FileLoader.applyLever(fixture.repeatState, to: &idea, at: fp)
        XCTAssertEqual(idea, seeded, "\(fixture.label): a repeat lever must leave the caller's copy untouched", file: file, line: line)
        let after = try fileSnapshot(fp.string, file: file, line: line)
        XCTAssertEqual(after, before, "\(fixture.label): a repeat lever must preserve bytes and mtime", file: file, line: line)
    }

    private func assertLeverWrites(_ fixture: LeverFixture,
                                   file: StaticString = #filePath, line: UInt = #line) async throws {
        let (fp, seeded, before) = try await seedAndBackdate(fixture, file: file, line: line)
        var idea = seeded
        try await FileLoader.applyLever(fixture.flippedState, to: &idea, at: fp)
        let after = try fileSnapshot(fp.string, file: file, line: line)
        XCTAssertNotEqual(after.bytes, before.bytes, "\(fixture.label): a changed lever must update the bytes", file: file, line: line)
        XCTAssertGreaterThan(after.mtime, before.mtime, "\(fixture.label): a changed lever must advance mtime", file: file, line: line)
        XCTAssertEqual(idea.state, fixture.flippedState, "\(fixture.label): the caller's copy moves too", file: file, line: line)
    }
}
