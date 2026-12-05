import XCTest
import Foundation
import shared

private let backdateOffsetSeconds: TimeInterval = 60

struct FileSnapshot: Equatable {
    let bytes: Data
    let mtime: Date
}

func fileSnapshot(_ path: String, file: StaticString = #filePath, line: UInt = #line) throws -> FileSnapshot {
    assert(path.notEmpty && PathIO.isFileExistent(atPath: path), "snapshot target must exist: \(path)")
    return FileSnapshot(
        bytes: try Data(contentsOf: URL(fileURLWithPath: path)),
        mtime: try fileMtime(path, file: file, line: line)
    )
}

func fileMtime(_ path: String, file: StaticString = #filePath, line: UInt = #line) throws -> Date {
    assert(path.notEmpty && PathIO.isFileExistent(atPath: path), "mtime target must exist: \(path)")
    return try XCTUnwrap(PathIO.modificationDate(atPath: path), "Missing modificationDate for \(path)", file: file, line: line)
}

func backdateMtime(_ path: String, file: StaticString = #filePath, line: UInt = #line) throws -> Date {
    assert(path.notEmpty && backdateOffsetSeconds > 0 && PathIO.isFileExistent(atPath: path), "backdate target must exist: \(path)")
    let past = Date(timeIntervalSince1970: Date.now.timeIntervalSince1970.rounded(.down) - backdateOffsetSeconds)
    try FileManager.default.setAttributes([.modificationDate: past], ofItemAtPath: path)
    let backdated = try fileMtime(path, file: file, line: line)
    assert(backdated < Date.now, "backdated mtime must precede now: \(backdated)")
    return backdated
}

func backdateAndSnapshot(_ path: String, file: StaticString = #filePath, line: UInt = #line) throws -> FileSnapshot {
    _ = try backdateMtime(path, file: file, line: line)
    return try fileSnapshot(path, file: file, line: line)
}
