
import Foundation

#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#endif

@available(macOS 10.15, iOS 13.0, *)
public final actor File {
    public init(_ filePath: String) {
        self.filePath = filePath
    }

    public func write(_ data: Data) -> Bool {
        // "a+" creates without truncating so identical writes compare under LOCK_EX and skip disk I/O (preserving mtime).
        guard let file = fopen(filePath, "a+") else {
            assertionFailure()
            return false
        }
        defer { fclose(file) }
        guard _lockExclusive(file) else { return false }
        if _readAll(file) == data { return true }
        return _replaceContents(file, with: data)
    }

    public func read() -> Data? {
        guard let file = fopen(filePath, "r") else { return nil }
        defer { fclose(file) }
        // A concurrent writer's LOCK_EX window is an expected miss — the read-tolerant loaders retry; no trap: debug must behave like release.
        guard _lockShared(file) else { return nil }
        return _readAll(file)
    }

    // TODO: atomic replace + compare-and-swap (B4). Two things this class still cannot do:
    //  1. a crash BETWEEN `_truncate` and the last `fwrite` leaves a partial file — the readers reject it
    //     (`loadIdeaIfReadable` → nil) instead of seeing the previous contents. Write to `<path>.<uuid>.tmp`
    //     and `rename()` over the target: the suffix must sit AFTER `.json5` or the loaders list it as an idea.
    //  2. every idea writer is its own unlocked load → inspect → save, so two of them lose one write.
    //     A `File.update { inout Data? }` that holds ONE exclusive lock across read → apply → swap is the fix.
    //     Trap to avoid: the lock must NOT live on the target inode once `rename` is in play — a writer that
    //     opened the old inode waits on it, then swaps ITS temp over the new contents. Take the lock on a
    //     stable `<path>.lock` sidecar instead, so the lock survives the rename.

    private let filePath: String
}

private let byteSize = MemoryLayout<Int8>.size

private func _readAll(_ file: UnsafeMutablePointer<FILE>) -> Data? {
    guard let totalSize = _seekToEndAndGetSize(file) else { return nil }
    if totalSize == 0 { return Data() }
    rewind(file)
    var data = Data(count: totalSize)
    let read = data.withUnsafeMutableBytes { p in
        fread(p.baseAddress, byteSize, totalSize, file)
    }
    return read == totalSize ? data : nil
}

// ISO C requires a repositioning call (rewind) between fread and fwrite on an "a+" update stream.
private func _replaceContents(_ file: UnsafeMutablePointer<FILE>, with data: Data) -> Bool {
    rewind(file)
    guard _truncate(file) else { return false }
    if data.isEmpty { return true }
    let written = data.withUnsafeBytes { p in
        fwrite(p.baseAddress, byteSize, data.count, file)
    }
    return written == data.count && fflush(file) == 0
}

/// Returns 0 for an empty file (e.g. after a crash mid-write); only a negative `ftell()` is a failure.
private func _seekToEndAndGetSize(_ file: UnsafeMutablePointer<FILE>) -> Int? {
    guard fseek(file, 0, SEEK_END) == 0 else {
        perror("Error seeking to end of file")
        return nil
    }
    let size = ftell(file)
    guard size >= 0 else {
        assertionFailure("ftell() failed")
        return nil
    }
    return size
}

// MARK: - File Locking

@inline(__always)
private func _lockShared(_ file: UnsafeMutablePointer<FILE>) -> Bool {
    flock(fileno(file), LOCK_SH | LOCK_NB) == 0
}

@inline(__always)
private func _lockExclusive(_ file: UnsafeMutablePointer<FILE>) -> Bool {
    flock(fileno(file), LOCK_EX) == 0
}

// Under the exclusive lock only: a short rewrite must leave no tail of the previous contents.
// (O_APPEND keeps every write at EOF, so the truncated file is written from offset 0.)
@inline(__always)
private func _truncate(_ file: UnsafeMutablePointer<FILE>) -> Bool {
    ftruncate(fileno(file), 0) == 0
}
