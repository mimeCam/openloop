import Foundation
#if canImport(Glibc)
import Glibc
#else
import Darwin
#endif
import Crypto

public enum BuildInfo {

    public struct Snapshot: Sendable {
        public let pid: Int32
        /// Process start time; nil when unreadable.
        public let startedAtUnixMs: Int64?
        public let binaryPath: String?
        /// mtime of the RUNNING executable, not of the currently-filed path.
        public let builtAtUnixMs: Int64?
        /// sha256 of the RUNNING executable; nil when unreadable.
        public let sha256: String?
    }

    /// Computed once, eagerly at process startup (before the server serves or the
    /// register hook runs) — see `make()` and the note in `runningExecutablePath()`.
    public static let current: Snapshot = make()
}

private func make() -> BuildInfo.Snapshot {
    let exe = runningExecutablePath()
    return BuildInfo.Snapshot(
        pid: ProcessInfo.processInfo.processIdentifier,
        startedAtUnixMs: processStartedAtUnixMs(),
        binaryPath: exe,
        builtAtUnixMs: exe.flatMap(modificationUnixMs(atPath:)),
        sha256: exe.flatMap(sha256Hex(atPath:))
    )
}

// MARK: - internals

/// The path this process was exec'd from — computed eagerly at startup and never
/// re-read.
///
/// An install rewrites the binary atomically (`.new` + `rename` over the target).
/// After that swap, the exec-time PATH points at the new file, so hashing a path
/// re-resolved at health-request time would report the NEW build's hash and let a
/// stale process pass the installer's hash check. Therefore:
///  - the snapshot is taken once, eagerly, at process start (see `BuildInfo.current`
///    and the force in the api's `main`), when the path still is the running file;
///  - macOS uses the exec-time path VERBATIM — realpath would re-resolve it to the
///    (possibly new) file and silently lie. Linux reads `/proc/self/exe`, the
///    kernel's link to the running inode, which is sound even if re-read.
private func runningExecutablePath() -> String? {
    #if os(Linux)
    return "/proc/self/exe"
    #else
    var size: UInt32 = 0
    _NSGetExecutablePath(nil, &size)
    guard size > 0 else { return nil }
    var buffer = [CChar](repeating: 0, count: Int(size))
    guard _NSGetExecutablePath(&buffer, &size) == 0 else { return nil }
    return String(cString: buffer)
    #endif
}

private func modificationUnixMs(atPath path: String) -> Int64? {
    var s = stat()
    guard stat(path, &s) == 0 else { return nil }
    #if os(Linux)
    let sec = s.st_mtim.tv_sec
    let nsec = s.st_mtim.tv_nsec
    #else
    let sec = s.st_mtimespec.tv_sec
    let nsec = s.st_mtimespec.tv_nsec
    #endif
    return Int64(sec) * 1000 + Int64(nsec) / 1_000_000
}

private let hashChunkBytes = 1 << 20

private func sha256Hex(atPath path: String) -> String? {
    guard let handle = FileHandle(forReadingAtPath: path) else { return nil }
    defer { try? handle.close() }
    var hasher = SHA256()
    while true {
        guard let chunk = try? handle.read(upToCount: hashChunkBytes),
              !chunk.isEmpty else { break }
        hasher.update(data: chunk)
    }
    return hasher.finalize().map { String(format: "%02x", Int($0)) }.joined()
}

private let clockTicksPerSecond: Double = {
    #if os(Linux)
    Double(sysconf(Int32(_SC_CLK_TCK)))
    #else
    0
    #endif
}()

/// Field 22 of /proc/self/stat is start time in clock ticks; minus uptime gives wall clock.
private func processStartedAtUnixMs() -> Int64? {
    #if os(Linux)
    guard let statData = FileManager.default.contents(atPath: "/proc/self/stat"),
          let statText = String(data: statData, encoding: .utf8),
          let close = statText.lastIndex(of: ")") else { return nil }

    // comm (field 2) may contain spaces/parens — fields[0] is field 3, so field 22 is index 19.
    let fields = statText[statText.index(after: close)...]
        .split(separator: " ")
        .map { String($0) }
    guard fields.count > 19, let ticks = Double(fields[19]),
          clockTicksPerSecond > 0 else { return nil }

    guard let uptimeData = FileManager.default.contents(atPath: "/proc/uptime"),
          let uptimeText = String(data: uptimeData, encoding: .utf8),
          let first = uptimeText.split(separator: " ").first,
          let uptimeSec = Double(String(first)) else { return nil }

    let started = Date().timeIntervalSince1970 - uptimeSec + ticks / clockTicksPerSecond
    return Int64(started * 1000)
    #else
    return nil // macOS: part 2
    #endif
}
