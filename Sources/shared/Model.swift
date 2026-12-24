//

import Foundation
#if canImport(System)
@preconcurrency import System
#else
@preconcurrency import SystemPackage
#endif

public struct InstanceState: Codable {

    public let lastLoopAt: Double
    public let activeRunningWorkflows: Int
    public let inactiveWorkflows: Int
    public let pid: Int

    public init(
        lastLoopAt: Double,
        activeRunningWorkflows: Int,
        inactiveWorkflows: Int,
        pid: Int
    ) {
        self.lastLoopAt = lastLoopAt
        self.activeRunningWorkflows = activeRunningWorkflows
        self.inactiveWorkflows = inactiveWorkflows
        self.pid = pid
    }

}

public struct Workflow: Codable {

    public let name: String
    public let desc: String
    public let everySecs: Int
    public let agent: String
    public let ask: String
    public let levels: [[String]]

    public init(name: String, desc: String, everySecs: Int, agent: String, ask: String, levels: [[String]]) {
        self.name = name
        self.desc = desc
        self.everySecs = everySecs
        self.agent = agent
        self.ask = ask
        self.levels = levels
    }
}

public struct WorkflowResult: Codable {
}

// MARK: -

public struct Persona: Codable {
    public let name: String
    public let role: String
    public let about: String
    public let task: String
    public let avatar: String?
    public let agent: String?

    public init(
        name: String, role: String, about: String, task: String,
        avatar: String?, agent: String?
    ) {
        self.name = name
        self.role = role
        self.about = about
        self.task = task
        self.avatar = avatar
        self.agent = agent
    }
}

// MARK: -

/// The state vocabulary — extend here; exhaustive switches downstream refuse to compile until a new state earns its verdict.
public enum IdeaState: String, Codable, Sendable {
    case idle
    case running
    case paused
    case done
    case blocked
}

/// The pre-`idle` vocabulary value for a rotating idea — still read, never written again.
private let legacyActiveState = "active"

public extension IdeaState {
    /// Disk read: a missing key (or the legacy "active") is idle; any other unknown value throws.
    static func fromDisk(_ raw: String?) throws -> IdeaState {
        assert(IdeaState(rawValue: legacyActiveState) == nil, "the legacy value stays outside the enum — a case would shadow the migration")
        guard let raw else { return .idle }
        if raw == legacyActiveState { return .idle }
        guard let state = IdeaState(rawValue: raw) else {
            throw DecodingError.dataCorrupted(.init(
                codingPath: [], debugDescription: "Unknown idea state `\(raw)`"
            ))
        }
        return state
    }

    func holdsStep(hasOwner: Bool) -> Bool {
        switch self {
        case .running: return true
        case .paused: return hasOwner
        case .idle, .done, .blocked: return false
        }
    }
}

/// One micro-task's verdict — the turn's own outcome, never the idea's; an unknown disk VALUE throws, exactly like IdeaState.
public enum MiniSubtaskResult: String, Codable, Sendable {
    case ok
    case failed
    case blocked
}

public extension MiniSubtaskResult {
    /// Disk read: a missing key = that turn has not landed yet; any unknown value throws.
    static func fromDisk(_ raw: String?) throws -> MiniSubtaskResult? {
        guard let raw else { return nil }
        guard let result = MiniSubtaskResult(rawValue: raw) else {
            throw DecodingError.dataCorrupted(.init(
                codingPath: [], debugDescription: "Unknown micro-task result `\(raw)`"
            ))
        }
        return result
    }
}

/// One recorded micro-task: its stable id, its agent-decided text, its OWN turn's verdict (nil until landed), and the run's minimized note — `ok` with no `output` is the resumable "note not written" state.
public struct MiniSubtask: Codable, Equatable, Sendable {
    /// The pairing key with the run row (`messages.task_id`) — a UUID minted at append time, never the task text.
    public let id: String
    public let task: String
    public var result: MiniSubtaskResult?
    public var output: String?
    public var feedback: String?

    public init(id: String, task: String, result: MiniSubtaskResult? = nil, output: String? = nil, feedback: String? = nil) {
        self.id = id
        self.task = task
        self.result = result
        self.output = output
        self.feedback = feedback
    }

    private enum CodingKeys: String, CodingKey { case id, task, result, output, feedback }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        task = try c.decode(String.self, forKey: .task)
        result = try MiniSubtaskResult.fromDisk(try c.decodeIfPresent(String.self, forKey: .result))
        output = try c.decodeIfPresent(String.self, forKey: .output)
        feedback = try c.decodeIfPresent(String.self, forKey: .feedback)
        assert(feedback == nil || result == .blocked, "feedback is an answer to a .blocked step only")
    }
}

/// `createdAt`/`lastExecutedAt`/`doneAt` are reference-date Doubles (unix ms only at the API edge); the `var`s are the load-modify-save writers' seats.
public struct Idea: Codable, Equatable, Sendable {
    public let text: String
    public let workflowId: String
    public let createdAt: Double
    public var state: IdeaState
    public var lastExecutedAt: Double?
    /// When the executor's done check retired the idea — the moment the idea turned `done` (nil on every other state).
    public var doneAt: Double?
    /// The micro-tasks already worked on, oldest first — each entry its id, its text, its turn's own verdict, and the run's minimized note; the file itself is the full history.
    public var miniSubtasks: [MiniSubtask]
    /// The machine holding the turn (`MachineIdentity.id`); nil = nobody. A `running` idea always names one; a `paused` idea names one only while
    /// that machine is still finishing the step the pause could not stop (`isFinishing`); `idle` and `done` never do (`ownerIsLegal`).
    public var claimedBy: String?

    public init(text: String, workflowId: String, createdAt: Double,
                state: IdeaState = .idle, lastExecutedAt: Double? = nil,
                doneAt: Double? = nil, miniSubtasks: [MiniSubtask] = [],
                claimedBy: String? = nil) {
        self.text = text
        self.workflowId = workflowId
        self.createdAt = createdAt
        self.state = state
        self.lastExecutedAt = lastExecutedAt
        self.doneAt = doneAt
        self.miniSubtasks = miniSubtasks
        self.claimedBy = claimedBy
    }

    private enum CodingKeys: String, CodingKey {
        case text, workflowId, createdAt, state, lastExecutedAt, doneAt, miniSubtasks, claimedBy
    }

    /// Legacy migration: missing `state` key (or the old value "active") decodes idle; missing `mini_subtasks` decodes `[]`; a missing, null, or empty `claimed_by` decodes nil (nobody); an entry missing its `id`, an unknown state/result VALUE, or a stamp that is not a real date throws. The retired idea-level `last_result`/`last_error` keys are simply ignored — the decoder never reads them.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        text = try c.decode(String.self, forKey: .text)
        workflowId = try c.decode(String.self, forKey: .workflowId)
        createdAt = try c.decodeStamp(forKey: .createdAt)
        state = try IdeaState.fromDisk(try c.decodeIfPresent(String.self, forKey: .state))
        lastExecutedAt = try c.decodeStampIfPresent(forKey: .lastExecutedAt)
        doneAt = try c.decodeStampIfPresent(forKey: .doneAt)
        miniSubtasks = try c.decodeIfPresent([MiniSubtask].self, forKey: .miniSubtasks) ?? []
        claimedBy = try c.decodeIfPresent(String.self, forKey: .claimedBy).flatMap { $0.isEmpty ? nil : $0 }
        assert(ownerIsLegal, "Idea.ownerIsLegal is false — `state` and `claimed_by` disagree (see the predicate; the rule is not restated here)")
        assert(blockedInvariantHolds, "Idea.blockedInvariantHolds is false — `blocked` must sit exactly on an unanswered `.blocked` last step, with no earlier unanswered `.blocked` step")
    }
}

// MARK: - Ownership facts (one home each — the decode assert, the wire, the lever and the release all ask these, nobody inlines them)

public extension Idea {

    /// Whether a machine is named on this idea. `IdeaExecutor.isMine(nil)` reads true, so a guard that means "an owner exists" asks THIS — never `isMine`.
    var carriesOwner: Bool { claimedBy != nil }

    var isFinishing: Bool { state == .paused && carriesOwner }

    var holdsStep: Bool {
        if let owner = claimedBy { assert(owner.notEmpty, "claimedBy must be nil, never empty") }
        return state.holdsStep(hasOwner: carriesOwner)
    }

    /// Exhaustive on purpose: a new IdeaState cannot inherit the owner rule silently. Running REQUIRES a holder, paused leaves it optional, idle/done/blocked forbid one.
    var ownerIsLegal: Bool {
        switch state {
        case .running: return carriesOwner
        case .paused: return true
        case .idle, .done, .blocked: return !carriesOwner
        }
    }

    var blockedInvariantHolds: Bool {
        guard let last = miniSubtasks.last else { return state != .blocked }
        let lastUnansweredBlocked = last.result == .blocked && last.feedback == nil
        guard (state == .blocked) == lastUnansweredBlocked else { return false }
        return !miniSubtasks.dropLast().contains { $0.result == .blocked && $0.feedback == nil }
    }
}

// MARK: - The lever's pure half (one home for the value compare that protects a legacy idea file)

public extension Idea {

    func applying(_ state: IdeaState) -> Idea {
        var next = self
        next.state = state
        next.doneAt = nil
        next.claimedBy = leverOwner(for: state, on: self)
        assert(next.ownerIsLegal, "the lever writes a legal owner shape")
        return next
    }
}

/// Exhaustive on purpose — never collapse into a ternary: a new IdeaState must decide its lever owner here.
private func leverOwner(for state: IdeaState, on idea: Idea) -> String? {
    switch state {
    case .paused: return idea.claimedBy
    case .idle: return nil
    case .running, .done, .blocked:
        assertionFailure("the lever writes only paused or idle — running, done and blocked are the executor's alone")
        return nil
    }
}

/// The widest instant Foundation calls a date — a stamp outside it is not "old", it is not a date at all.
private let realDateRange = Date.distantPast.timeIntervalSinceReferenceDate...Date.distantFuture.timeIntervalSinceReferenceDate

private extension KeyedDecodingContainer {
    /// The file dialect is JSON5, so NaN/Infinity/1e300 all decode — a stamp that is not a real date throws HERE.
    func decodeStamp(forKey key: Key) throws -> Double {
        try checkedStamp(decode(Double.self, forKey: key), forKey: key)
    }

    func decodeStampIfPresent(forKey key: Key) throws -> Double? {
        try decodeIfPresent(Double.self, forKey: key).map { try checkedStamp($0, forKey: key) }
    }

    private func checkedStamp(_ stamp: Double, forKey key: Key) throws -> Double {
        guard realDateRange.contains(stamp) else {
            throw DecodingError.dataCorrupted(.init(codingPath: [key], debugDescription: "Not a real date: \(stamp)"))
        }
        return stamp
    }
}

// MARK: - Ideas time + window helpers (one conversion each, one cut — api and executor share them)

/// Reference-date Double (the on-disk unit) → unix ms — unix ms lives at the API edge only (house rule, above).
public extension Double {
    var refToUnixMs: Int64 {
        Int64(Date(timeIntervalSinceReferenceDate: self).timeIntervalSince1970 * 1000)
    }
}

/// Unix ms (the API edge) → reference-date Double — the inverse of `Double.refToUnixMs`.
public extension Int64 {
    var unixMsToRefDate: Double {
        Date(timeIntervalSince1970: Double(self) / 1000).timeIntervalSinceReferenceDate
    }
}

/// The newest `n` entries, oldest first — the executor's prompt-window cut (llms.txt; the wire carries ALL micro-tasks).
public extension Array where Element == MiniSubtask {
    func windowed(_ n: Int) -> [MiniSubtask] {
        Array(suffix(n))
    }
}

// MARK: -

/// `id` alone decides ownership — `name` (the hostname) is a label two machines may share, so it never does.
public struct MachineIdentity: Codable, Sendable, Equatable {

    public let id: String
    public let name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

// MARK: -

/// The ideas-pause flag's SHAPE — two seats, one name (`state-ideas.json5`): the machine engine flag (`~/.local/state/openloop/`) and the per-project hold (`<project>/.openloop/`, deliberately NOT gitignored — travels with the project).
public struct IdeaEngineState: Codable, Sendable, Equatable {
    public static let notPaused = IdeaEngineState(paused: false)

    public let paused: Bool

    public init(paused: Bool) {
        self.paused = paused
    }
}

public extension Optional where Wrapped == IdeaEngineState {
    var effective: IdeaEngineState {
        switch self {
        case .some(let state): state
        case .none: .notPaused
        }
    }
}

// MARK: -

/// The env var carrying a micro-task's `MiniSubtask.id` from the api's executor into `runner` (it never touches the prompt); one symbol, two processes, llms.txt mirrors the name.
public let microtaskIdEnv = "OPENLOOP_MICROTASK_ID"

/// `success` is the run's honest verdict — `runner` writes it from its own success/failure path, never from "did the run produce text".
public struct RunLog: Codable {
    public let success: Bool
    public let took: Int
    public let startedAt: Double
    public let endedAt: Double

    public let workflowId: String
    public let personaId: String?

    public let agent: String
    public let msg: Message
    public let session: String?
    public let level: Int?

    public struct Message: Codable {
        public let input: String
        public let output: String
        public let parents: [Parent]
        /// The micro-task this run served (`messages.task_id`) — nil on manual runs and persona steps.
        public let taskId: String?

        public init(
            input: String, output: String,
            parents: [Parent],
            taskId: String? = nil
        ) {
            self.input = input
            self.output = output
            self.parents = parents
            self.taskId = taskId
        }

        public struct Parent: Codable {
            public let id: String // Persona-ID (of the parent persona) when `runner` executes a Persona. Workflow-ID when `openloop` executes a workflow.
            public let text: String

            public init(id: String, text: String) {
                self.id = id
                self.text = text
            }
        }
    }

    public init(
        success: Bool,
        took: Int, startedAt: Double, endedAt: Double,
        workflowId: String, personaId: String?,
        agent: String, msg: Message,
        session: String? = nil,
        level: Int? = nil
    ) {
        self.success = success
        self.took = took
        self.startedAt = startedAt
        self.endedAt = endedAt

        self.workflowId = workflowId
        self.personaId = personaId

        self.agent = agent
        self.msg = msg
        self.session = session
        self.level = level
    }

}

/// NOTE: -  The only difference between PersonaRunLog and WorkflowRunLog is ID what goes into `parents.[idx].id`.
public typealias PersonaRunLog = RunLog
public typealias WorkflowRunLog = RunLog

/// One row per TOP-LEVEL workflow run ending (nested levels reuse the session
/// and never write here). Feeds per-instance notifications.
/// Time contract: `startedAt`/`endedAt` are reference-date Doubles (like
/// `logs.started_at`); convert to unix ms only at the API edge.
public struct RunEnd: Sendable {

    public let session: String
    public let workflowId: String
    public let success: Bool
    public let took: Int
    public let startedAt: Double
    public let endedAt: Double

    public init(
        session: String,
        workflowId: String,
        success: Bool,
        took: Int,
        startedAt: Double,
        endedAt: Double
    ) {
        self.session = session
        self.workflowId = workflowId
        self.success = success
        self.took = took
        self.startedAt = startedAt
        self.endedAt = endedAt
    }
}
