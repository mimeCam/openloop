
import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif
#if canImport(Glibc)
import Glibc
#else
import Darwin
#endif

/// A service-manager call that failed. Thrown, never swallowed.
public struct ServiceManagerError: Error, CustomStringConvertible, Sendable {
    /// `"systemctl --user"` on Linux, `"launchctl"` on macOS.
    public let command: String
    public let args: [String]
    public let exitCode: Int32
    public let output: String

    public var description: String {
        let out = output.trimmingCharacters(in: .whitespacesAndNewlines)
        return "\(command) \(args.joined(separator: " ")) failed (exit \(exitCode))"
            + (out.isEmpty ? "" : "\n\(out)")
    }
}

/// A unit/plist that could not be written.
public struct LauncherError: Error, CustomStringConvertible, Sendable {
    public let message: String
    public var description: String { message }

    public init(message: String) {
        self.message = message
    }
}

public struct Launcher { }

public extension Launcher {

    static func registerWorker(
        workingDirectory: FilePath,
        binaryPath: FilePath
    ) async throws {
        let serviceName = Naming.workerServiceName(for: workingDirectory.string)
        let stdout = workerStdoutPath(workingDirectory: workingDirectory)
        let stderr = workerStderrPath(workingDirectory: workingDirectory)

        // Create-only: the first `openloop` run in a project CREATES the service
        // file; every later run finds it there and leaves it untouched. The
        // installer (or the Start button) owns starting the worker — this code
        // runs inside the worker process itself.
        #if os(macOS)
        try await registerLaunchAgent(
            serviceName: serviceName,
            programArguments: [binaryPath.string],
            workingDirectory: workingDirectory.string,
            stdout: stdout.string,
            stderr: stderr.string
        )
        #elseif os(Linux)
        try await registerSystemdUserService(
            serviceName: serviceName,
            execStart: binaryPath.string,
            workingDirectory: workingDirectory.string,
            stdout: stdout.string,
            stderr: stderr.string
        )
        #endif
    }

    /// The exact service file `registerWorker` writes for a FRESH worker — pure,
    /// no side effects. The installer chdirs into the worker's directory, runs
    /// `openloop --print-service` (reading `Paths.curDir`), and diffs the output
    /// against the on-disk file to warn about drift without ever overwriting a
    /// user's custom config. Pass `enabled: false` when comparing a worker the
    /// user disabled via the UI so expected disabled flags do not trigger
    /// spurious drift warnings.
    static func workerServiceFileContents(
        workingDirectory: FilePath,
        binaryPath: FilePath,
        enabled: Bool = true
    ) -> String {
        let serviceName = Naming.workerServiceName(for: workingDirectory.string)
        let stdout = workerStdoutPath(workingDirectory: workingDirectory)
        let stderr = workerStderrPath(workingDirectory: workingDirectory)
        #if os(macOS)
        return launchAgentPlistContents(
            serviceName: serviceName,
            programArguments: [binaryPath.string],
            workingDirectory: workingDirectory.string,
            stdout: stdout.string,
            stderr: stderr.string,
            enabled: enabled
        )
        #elseif os(Linux)
        return systemdUnitContents(
            serviceName: serviceName,
            execStart: binaryPath.string,
            workingDirectory: workingDirectory.string,
            stdout: stdout.string,
            stderr: stderr.string,
            enabled: enabled
        )
        #else
        return ""
        #endif
    }

    static func registerAPI(
        binaryPath: FilePath,
        port: Int
    ) async throws {
        // launchd silently drops output if the state folder is missing; systemd fails the service.
        _ = PathIO.createDirectoryIfNotExists(
            atPath: Paths.machineStateRoot.string
        )

        // Create-only, same rule as registerWorker: an existing plist/unit is
        // the user's config (custom --hostname, log paths, extra keys) and a
        // reinstall must never wipe it. Paths.bin, not Paths.curDir: the unit
        // must survive the installer's shell (and repo) moving.
        #if os(macOS)
        try await registerLaunchAgent(
            serviceName: Naming.apiServiceName,
            programArguments: apiProgramArguments(binaryPath: binaryPath, port: port),
            workingDirectory: Paths.bin.string,
            stdout: apiStdoutPath().string,
            stderr: apiStderrPath().string
        )
        #elseif os(Linux)
        try await registerSystemdUserService(
            serviceName: Naming.apiServiceName,
            execStart: apiProgramArguments(binaryPath: binaryPath, port: port)
                .joined(separator: " "),
            workingDirectory: Paths.bin.string,
            stdout: apiStdoutPath().string,
            stderr: apiStderrPath().string
        )
        #endif
    }

    /// The exact service file `registerAPI` writes for a FRESH install — pure,
    /// no side effects. The installer prints it (`openloop-api register
    /// --print-service`), diffs it against the on-disk file and warns about
    /// drift: an existing file is the user's config and is never rewritten.
    static func apiServiceFileContents(
        binaryPath: FilePath,
        port: Int
    ) -> String {
        #if os(macOS)
        return launchAgentPlistContents(
            serviceName: Naming.apiServiceName,
            programArguments: apiProgramArguments(binaryPath: binaryPath, port: port),
            workingDirectory: Paths.bin.string,
            stdout: apiStdoutPath().string,
            stderr: apiStderrPath().string
        )
        #elseif os(Linux)
        return systemdUnitContents(
            serviceName: Naming.apiServiceName,
            execStart: apiProgramArguments(binaryPath: binaryPath, port: port)
                .joined(separator: " "),
            workingDirectory: Paths.bin.string,
            stdout: apiStdoutPath().string,
            stderr: apiStderrPath().string
        )
        #else
        return ""
        #endif
    }

    static func listWorkers() async throws -> [String] {
        #if os(macOS)
        return try await listWorkersMacOS()
        #elseif os(Linux)
        return try await listWorkersLinux()
        #endif
    }

    static func launchWorker(workingDirectory: String) async throws {
        let serviceName = Naming.workerServiceName(for: workingDirectory)

        #if os(macOS)
        let plistPath = launchAgentsDir()
            .appending(serviceName + ".plist")

        // "Start" restores auto-restart ONLY when disabled — never re-serialize
        // an already-enabled plist (keeps user formatting/comments intact).
        if var dict = readPlist(at: plistPath.string),
           (dict["RunAtLoad"] as? Bool) != true || (dict["KeepAlive"] as? Bool) != true {
            dict["RunAtLoad"] = true
            dict["KeepAlive"] = true
            guard await writePlist(dict, to: plistPath.string) else {
                throw LauncherError(message: "could not re-enable LaunchAgent at \(plistPath.string)")
            }
        }
        let domain = "gui/\(getuid())"
        try? await launchctl(["enable", "\(domain)/\(serviceName)"])
        // bootout + wait so launchd drops the old in-memory config completely before bootstrap.
        await bootoutAndWait(domain: domain, serviceName: serviceName)
        try await launchctl(["bootstrap", domain, plistPath.string])
        #elseif os(Linux)
        // "Start" restores auto-restart: enable + restart, never a bare kill.
        let path = servicePath(for: workingDirectory)
        if let contents = readServiceFile(at: path.string),
           let updated = replacingRestartLine(in: contents, with: "on-failure", onlyWhen: "no") {
            guard await writeServiceFile(updated, to: path.string) else {
                throw LauncherError(message: "could not write systemd unit at \(path.string)")
            }
            try await systemctl(["daemon-reload"])
        }
        try await systemctl(["enable", serviceName + ".service"])
        try await systemctl(["restart", serviceName + ".service"])
        #endif
    }

    static func stopWorker(workingDirectory: String) async throws {
        let serviceName = Naming.workerServiceName(for: workingDirectory)

        #if os(macOS)
        // bootout stops the job and unloads it; the plist stays for the next "Start".
        // Idempotent — a job that is not loaded is already stopped — but a bootout
        // that FAILED on a loaded job must not look like success (that is the
        // "tapping Stop changes nothing" bug): wait for teardown, then prove it is gone.
        let domain = "gui/\(getuid())"
        await bootoutAndWait(domain: domain, serviceName: serviceName)
        if let pid = await loadedPid(of: serviceName), pid != 0 {
            throw LauncherError(message: "worker \(serviceName) is still loaded (pid \(pid)) after bootout — stop it by hand: launchctl bootout \(domain)/\(serviceName)")
        }
        #elseif os(Linux)
        // Idempotent: a worker whose unit is already gone is "stopped".
        guard PathIO.isFileExistent(atPath: servicePath(for: workingDirectory).string) else {
            return
        }
        try await systemctl(["stop", serviceName + ".service"])
        #endif
    }

    static func isWorkerEnabled(workingDirectory: String) -> Bool {
        #if os(macOS)
        return isWorkerEnabledMacOS(workingDirectory: workingDirectory)
        #elseif os(Linux)
        return isWorkerEnabledLinux(workingDirectory: workingDirectory)
        #endif
    }

    static func disableWorker(workingDirectory: String) async throws {
        #if os(macOS)
        try await disableWorkerMacOS(workingDirectory: workingDirectory)
        #elseif os(Linux)
        try await disableWorkerLinux(workingDirectory: workingDirectory)
        #endif
    }

    static func deleteWorker(workingDirectory: String) async throws {
        #if os(macOS)
        try await deleteWorkerMacOS(workingDirectory: workingDirectory)
        #elseif os(Linux)
        try await deleteWorkerLinux(workingDirectory: workingDirectory)
        #endif
    }
}

/// Canonical service shapes — one source for `register*` (which writes a fresh
/// file) and `*ServiceFileContents` (which prints it for the installer's drift
/// check). Change it here, both follow.
private extension Launcher {

    static func apiProgramArguments(binaryPath: FilePath, port: Int) -> [String] {
        [
            binaryPath.string, "serve",
            "--port", "\(port)",
            "--hostname", "0.0.0.0",
        ]
    }

    static func apiStdoutPath() -> FilePath {
        Paths.machineStateRoot.appending("api-stdout.log")
    }

    static func apiStderrPath() -> FilePath {
        Paths.machineStateRoot.appending("api-stderr.log")
    }

    static func workerStdoutPath(workingDirectory: FilePath) -> FilePath {
        workingDirectory
            .appending(Paths.dataFolderName)
            .appending("openloop-stdout.log")
    }

    static func workerStderrPath(workingDirectory: FilePath) -> FilePath {
        workingDirectory
            .appending(Paths.dataFolderName)
            .appending("openloop-stderr.log")
    }
}

// MARK: - macOS

#if os(macOS)

private let bootoutWaitAttempts = 24
private let bootoutWaitStepMs = 250

private func launchAgentsDir() -> FilePath {
    FilePath(NSHomeDirectory())
        .appending("Library")
        .appending("LaunchAgents")
}

private func registerLaunchAgent(
    serviceName: String,
    programArguments: [String],
    workingDirectory: String,
    stdout: String,
    stderr: String
) async throws {
    let dir = launchAgentsDir()
    let dest = dir
        .appending(serviceName + ".plist")

    // CREATE-ONLY: the service file is the user's once it exists. A reinstall
    // must never wipe custom settings (--hostname, log paths, KeepAlive shape,
    // extra launchd keys...) — the installer diffs against `--print-service`
    // and WARNS about drift instead.
    guard !PathIO.isFileExistent(atPath: dest.string) else { return }

    guard PathIO.createDirectoryIfNotExists(atPath: dir.string) else {
        throw LauncherError(message: "could not create LaunchAgents directory at \(dir.string)")
    }

    let contents = launchAgentPlistContents(
        serviceName: serviceName,
        programArguments: programArguments,
        workingDirectory: workingDirectory,
        stdout: stdout,
        stderr: stderr
    )

    guard let data = contents.data(using: .utf8) else {
        throw LauncherError(message: "could not encode LaunchAgent plist for \(serviceName)")
    }
    guard await File(dest.string).write(data) else {
        throw LauncherError(message: "could not write LaunchAgent plist at \(dest.string)")
    }
}

private func xmlEscape(_ value: String) -> String {
    value
        .replacingOccurrences(of: "&", with: "&amp;")
        .replacingOccurrences(of: "<", with: "&lt;")
        .replacingOccurrences(of: ">", with: "&gt;")
}

/// The plist exactly as a FRESH register writes it. `enabled` defaults to true
/// because register only ever CREATES the file — the enabled/disabled state of
/// an existing plist is the user's and is flipped only by the Start/Stop buttons
/// (`launchWorker` / `disableWorker`), key by key.
private func launchAgentPlistContents(
    serviceName: String,
    programArguments: [String],
    workingDirectory: String,
    stdout: String,
    stderr: String,
    enabled: Bool = true
) -> String {
    let argsXml = programArguments.map { "<string>\(xmlEscape($0))</string>" }.joined(separator: "\n        ")
    let flag = enabled ? "true" : "false"
    return """
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0">
    <dict>
        <key>Label</key>
        <string>\(xmlEscape(serviceName))</string>

        <key>ProgramArguments</key>
        <array>
    \(argsXml)
        </array>

        <key>WorkingDirectory</key>
        <string>\(xmlEscape(workingDirectory))</string>

        <key>RunAtLoad</key>
        <\(flag)/>
        <key>KeepAlive</key>
        <\(flag)/>

        <key>StandardOutPath</key>
        <string>\(xmlEscape(stdout))</string>
        <key>StandardErrorPath</key>
        <string>\(xmlEscape(stderr))</string>
    </dict>
    </plist>
    """
}

/// Thrown, never swallowed — a silent launchctl failure is a stop/restart that did nothing.
private func launchctl(_ args: [String]) async throws {
    let res = try await execDetailed("/bin/launchctl", args: args)
    guard res.success else {
        throw ServiceManagerError(
            command: "launchctl",
            args: args,
            exitCode: res.exitCode,
            output: res.combinedOutput
        )
    }
}

private func listWorkersMacOS() async throws -> [String] {
    let dir = launchAgentsDir()

    guard PathIO.isDirectoryExistent(atPath: dir.string) else {
        return []
    }

    let files = try PathIO.contentsOfDirectory(atPath: dir.string)
    let plistFiles = files.filter {
        $0.hasPrefix(Naming.workerPrefix) && $0.hasSuffix(".plist")
    }

    var results: [String] = []
    for plistFile in plistFiles {
        let plistPath = dir.appending(plistFile)
        if let path = parseWorkingDirectory(from: plistPath.string) {
            results.append(path)
        }
    }

    return results
}

private func parseWorkingDirectory(from plistPath: String) -> String? {
    guard let dict = readPlist(at: plistPath) else { return nil }
    return dict["WorkingDirectory"] as? String
}

private func plistPath(for workingDirectory: String) -> FilePath {
    let serviceName = Naming.workerServiceName(for: workingDirectory)
    return launchAgentsDir().appending(serviceName + ".plist")
}

private func readPlist(at path: String) -> [String: Any]? {
    guard let data = FileManager.default.contents(atPath: path) else { return nil }
    return try? PropertyListSerialization.propertyList(
        from: data, options: .mutableContainersAndLeaves, format: nil
    ) as? [String: Any]
}

private func writePlist(_ dict: [String: Any], to path: String) async -> Bool {
    guard let data = try? PropertyListSerialization.data(
        fromPropertyList: dict, format: .xml, options: 0
    ) else { return false }
    return await File(path).write(data)
}

private func isWorkerEnabledMacOS(workingDirectory: String) -> Bool {
    let path = plistPath(for: workingDirectory)
    guard let dict = readPlist(at: path.string),
          let runAtLoad = dict["RunAtLoad"] as? Bool,
          let keepAlive = dict["KeepAlive"] as? Bool
    else { return false }
    return runAtLoad && keepAlive
}

private func disableWorkerMacOS(workingDirectory: String) async throws {
    let path = plistPath(for: workingDirectory)
    guard var dict = readPlist(at: path.string) else { return }
    if (dict["RunAtLoad"] as? Bool) != false || (dict["KeepAlive"] as? Bool) != false {
        dict["RunAtLoad"] = false
        dict["KeepAlive"] = false
        guard await writePlist(dict, to: path.string) else {
            throw LauncherError(message: "could not write LaunchAgent at \(path.string)")
        }
    }
    // Disable without bootout: the worker keeps running, but stops auto-starting.
    let domain = "gui/\(getuid())"
    try await launchctl(["disable", "\(domain)/\(Naming.workerServiceName(for: workingDirectory))"])
}

private func deleteWorkerMacOS(workingDirectory: String) async throws {
    let serviceName = Naming.workerServiceName(for: workingDirectory)
    let domain = "gui/\(getuid())"
    // Idempotent: a job that is not loaded is already gone. Wait for async bootout teardown.
    await bootoutAndWait(domain: domain, serviceName: serviceName)
    try? await launchctl(["disable", "\(domain)/\(serviceName)"])
    // Remove the plist only once the job is provably gone — a running job whose
    // plist vanished would keep serving until logout with nothing to stop it.
    if let pid = await loadedPid(of: serviceName), pid != 0 {
        throw LauncherError(message: "worker \(serviceName) is still loaded (pid \(pid)) — not deleting its plist; stop it by hand: launchctl bootout \(domain)/\(serviceName)")
    }
    let path = plistPath(for: workingDirectory)
    if PathIO.isFileExistent(atPath: path.string) {
        try FileManager.default.removeItem(atPath: path.string)
    }
}

/// Bootout initiates async teardown on macOS — poll until launchd drops the job
/// so a subsequent `bootstrap` does not fail with EIO (5) and `stop`/`delete`
/// do not falsely report an exiting process as still loaded.
private func bootoutAndWait(domain: String, serviceName: String) async {
    try? await launchctl(["bootout", "\(domain)/\(serviceName)"])
    for _ in 0..<bootoutWaitAttempts {
        if !(await isLoadedInLaunchd(domain: domain, label: serviceName)) {
            return
        }
        try? await Task.sleep(for: .milliseconds(bootoutWaitStepMs))
    }
}

private func isLoadedInLaunchd(domain: String, label: String) async -> Bool {
    let res = try? await execDetailed("/bin/launchctl", args: ["print", "\(domain)/\(label)"])
    return res?.success == true
}

/// The pid launchd currently reports for a loaded job; nil when the job is not
/// loaded (launchctl print fails) or prints no pid.
private func loadedPid(of label: String) async -> Int32? {
    let res = try? await execDetailed("/bin/launchctl", args: ["print", "gui/\(getuid())/\(label)"])
    guard let res, res.success else { return nil }
    for line in res.combinedOutput.split(separator: "\n") {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        if trimmed.hasPrefix("pid = "),
           let pid = Int32(trimmed.dropFirst("pid = ".count)) {
            return pid
        }
    }
    return nil
}
#endif

// MARK: - Linux

#if os(Linux)

private func systemdUserDir() -> FilePath {
    FilePath(NSHomeDirectory())
        .appending(".config")
        .appending("systemd")
        .appending("user")
}

private func registerSystemdUserService(
    serviceName: String,
    execStart: String,
    workingDirectory: String,
    stdout: String,
    stderr: String
) async throws {
    let dir = systemdUserDir()
    let dest = dir
        .appending(serviceName + ".service")

    // CREATE-ONLY: the unit file is the user's once it exists (same rule as
    // registerLaunchAgent). The installer warns about drift; it never rewrites.
    guard !PathIO.isFileExistent(atPath: dest.string) else { return }

    guard PathIO.createDirectoryIfNotExists(atPath: dir.string) else {
        throw LauncherError(message: "could not create systemd user directory at \(dir.string)")
    }

    let contents = systemdUnitContents(
        serviceName: serviceName,
        execStart: execStart,
        workingDirectory: workingDirectory,
        stdout: stdout,
        stderr: stderr
    )

    guard let data = contents.data(using: .utf8) else {
        throw LauncherError(message: "could not encode systemd unit for \(serviceName)")
    }
    guard await File(dest.string).write(data) else {
        throw LauncherError(message: "could not write systemd unit at \(dest.string)")
    }

    // Only a FRESH unit is enabled: an existing unit the user disabled stays
    // disabled — registration is not a license to flip that choice. Starting
    // is never register's job (the installer owns the bounce), so `--now` is
    // deliberately absent.
    try await systemctl(["daemon-reload"])
    try await systemctl(["enable", serviceName + ".service"])
}

/// The unit exactly as a FRESH register writes it. `enabled` defaults to true
/// because register only ever CREATES the file — the enabled/disabled state of
/// an existing unit is flipped only by the Start/Stop buttons.
private func systemdUnitContents(
    serviceName: String,
    execStart: String,
    workingDirectory: String,
    stdout: String,
    stderr: String,
    enabled: Bool = true
) -> String {
    let restart = enabled ? "on-failure" : "no"
    return """
    [Unit]
    Description=\(serviceName)

    [Service]
    Type=simple
    ExecStart=\(execStart)
    WorkingDirectory=\(workingDirectory)
    Restart=\(restart)
    RestartSec=5
    StandardOutput=file:\(stdout)
    StandardError=file:\(stderr)

    [Install]
    WantedBy=default.target
    """
}

private let systemctlCandidates = [
    "/usr/bin/systemctl",
    "/bin/systemctl",
    "/usr/local/bin/systemctl",
]

private func systemctlBinary() throws -> String {
    for candidate in systemctlCandidates
    where PathIO.isFileExistent(atPath: candidate) {
        return candidate
    }
    throw LauncherError(
        message: "systemctl not found (checked: \(systemctlCandidates.joined(separator: ", ")))"
    )
}

/// Fill XDG_RUNTIME_DIR/DBUS_SESSION_BUS_ADDRESS when absent, then throw on any failure.
private func systemctl(_ args: [String]) async throws {
    let uid = getuid()
    var env: [String: String] = [:]
    if ProcessInfo.processInfo.environment["XDG_RUNTIME_DIR"] == nil {
        env["XDG_RUNTIME_DIR"] = "/run/user/\(uid)"
    }
    if ProcessInfo.processInfo.environment["DBUS_SESSION_BUS_ADDRESS"] == nil {
        env["DBUS_SESSION_BUS_ADDRESS"] = "unix:path=/run/user/\(uid)/bus"
    }

    let res = try await execDetailed(
        try systemctlBinary(),
        args: ["--user"] + args,
        env: env
    )
    guard res.success else {
        throw ServiceManagerError(
            command: "systemctl --user",
            args: args,
            exitCode: res.exitCode,
            output: res.combinedOutput
        )
    }
}

private func listWorkersLinux() async throws -> [String] {
    let dir = systemdUserDir()

    guard PathIO.isDirectoryExistent(atPath: dir.string) else {
        return []
    }

    let files = try PathIO.contentsOfDirectory(atPath: dir.string)
    let prefix = Naming.workerPrefix + "-"
    let serviceFiles = files.filter {
        $0.hasPrefix(prefix) && $0.hasSuffix(".service")
    }

    var results: [String] = []
    for serviceFile in serviceFiles {
        let servicePath = dir.appending(serviceFile)
        if let path = parseWorkingDirectoryFromService(from: servicePath.string) {
            results.append(path)
        }
    }

    return results
}

private func parseWorkingDirectoryFromService(from servicePath: String) -> String? {
    guard let contents = readServiceFile(at: servicePath) else { return nil }
    for line in contents.components(separatedBy: "\n") {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        if trimmed.hasPrefix("WorkingDirectory="),
           let idx = trimmed.firstIndex(of: "=") {
            return String(trimmed[trimmed.index(after: idx)...])
        }
    }
    return nil
}

private func servicePath(for workingDirectory: String) -> FilePath {
    let serviceName = Naming.workerServiceName(for: workingDirectory)
    return systemdUserDir().appending(serviceName + ".service")
}

private func readServiceFile(at path: String) -> String? {
    guard let data = FileManager.default.contents(atPath: path) else { return nil }
    return String(data: data, encoding: .utf8)
}

private func writeServiceFile(_ contents: String, to path: String) async -> Bool {
    guard let data = contents.data(using: .utf8) else { return false }
    return await File(path).write(data)
}

private func isWorkerEnabledLinux(workingDirectory: String) -> Bool {
    let path = servicePath(for: workingDirectory)
    guard let contents = readServiceFile(at: path.string) else { return false }
    for line in contents.components(separatedBy: "\n") {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        if trimmed.hasPrefix("Restart=") {
            return trimmed != "Restart=no"
        }
    }
    return false
}

/// Rewrites the `Restart=` line in place without touching any other lines.
/// Returns `nil` when no line changed (so callers skip disk I/O + daemon-reload).
private func replacingRestartLine(
    in contents: String,
    with newValue: String,
    onlyWhen requiredOldValue: String? = nil
) -> String? {
    var changed = false
    let updatedLines = contents.components(separatedBy: "\n").map { line -> String in
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard trimmed.hasPrefix("Restart=") else { return line }
        let current = String(trimmed.dropFirst("Restart=".count))
        if let requiredOldValue, current != requiredOldValue { return line }
        guard current != newValue else { return line }
        changed = true
        return "Restart=\(newValue)"
    }
    return changed ? updatedLines.joined(separator: "\n") : nil
}

private func disableWorkerLinux(workingDirectory: String) async throws {
    let path = servicePath(for: workingDirectory)
    guard let contents = readServiceFile(at: path.string) else { return }
    if let updated = replacingRestartLine(in: contents, with: "no") {
        guard await writeServiceFile(updated, to: path.string) else {
            throw LauncherError(message: "could not write systemd unit at \(path.string)")
        }
        try await systemctl(["daemon-reload"])
    }
    // No `--now`: the worker keeps running until stopped — only the auto-start goes.
    try await systemctl(["disable", Naming.workerServiceName(for: workingDirectory) + ".service"])
}

private func deleteWorkerLinux(workingDirectory: String) async throws {
    let serviceName = Naming.workerServiceName(for: workingDirectory)
    let path = servicePath(for: workingDirectory)
    guard PathIO.isFileExistent(atPath: path.string) else { return }

    try await systemctl(["disable", "--now", serviceName + ".service"])
    try FileManager.default.removeItem(atPath: path.string)
    try await systemctl(["daemon-reload"])
}
#endif
