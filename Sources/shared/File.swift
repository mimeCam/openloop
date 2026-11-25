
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
        // "a" CREATES but never truncates: the old "w" emptied the file BEFORE the lock was taken, so a
        // contended or failed write left a 0-byte file behind (an idea file that size is skipped by every
        // loader — the micro-task sediment is gone). Now the old bytes survive until this write owns them.
        guard let file = fopen(filePath, "a") else {
            assertionFailure()
            return false
        }
        defer { fclose(file) }
        // Contended LOCK_EX (two toggles from two tabs) surfaces as a thrown save error — never a debug-only trap.
        guard _lockExclusive(file) else { return false }
        guard _truncate(file) else { return false }

        return data.withUnsafeBytes { p in
            fwrite(p.baseAddress, byteSize, data.count, file)
        } == data.count
    }

    public func read() -> Data? {
        let file = fopen(filePath, "r")
        guard let file else {
            return nil
        }
        defer { fclose(file) }
        // A concurrent writer's LOCK_EX window is an expected miss — the read-tolerant loaders retry; no trap: debug must behave like release.
        guard _lockShared(file) else { return nil }

        let totalSize = _seekToEndAndGetSize(file)
        rewind(file)

        var data = Data(count: totalSize)
        let read = data.withUnsafeMutableBytes { p in
            fread(p.baseAddress, byteSize, totalSize, file)
        }

        return read == totalSize ? data : nil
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

private func _seekToEndAndGetSize(
    _ file: UnsafeMutablePointer<FILE>!
) -> Int {
    guard fseek(file, 0, SEEK_END) == 0 else {
        perror("Error seeking to end of file")
        return 0
    }

    let size = ftell(file)
    // size 0 is a legitimate empty file (a crash mid-write truncates first) — only -1 is an ftell() failure.
    guard size >= 0 else {
        assertionFailure("ftell() failed")
        return 0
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
