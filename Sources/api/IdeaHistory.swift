import Foundation
import shared

// MARK: - Honest history (each past micro-task beside its recorded outcome)

struct Step { let text: String; let outcome: StepOutcome }

enum StepOutcome: Equatable {
    case unknown
    case done(String)
    case failed(String)
    /// The note saved on the micro-task by the post-run minimization — the preferred history text.
    case minimized(String)

    /// The row's own success flag is the verdict; the text is just the text.
    init(recorded run: RecordedRun?) {
        guard let run else { self = .unknown; return }
        self = run.success ? .done(run.output) : .failed(run.output)
    }

    var promptLines: String {
        switch self {
        case .unknown:
            "NO RECORDED OUTCOME — this run may be incomplete."
        case .done(let text):
            """
            OUTCOME:
               \(clipped(text))
            """
        case .failed(let text):
            """
            RUN FAILED:
               \(clipped(text))
            """
        case .minimized(let text):
            """
            OUTCOME (minimized):
               \(text)
            """
        }
    }
}

typealias OutcomesReader = @Sendable (IdeaInfo) -> RunOutcomes

/// One workflow-level run row as the history reads it: the pairing id (nil = a manual run), the ask, the honest verdict, the output.
struct RecordedRun: Sendable, Equatable {
    let taskId: String?
    let input: String
    let success: Bool
    let output: String
}

/// Id-first pairing: a micro-task's own row (`messages.task_id`), else the newest row asked with its exact text (a manual run pairs on purpose) — anything else never pairs.
struct RunOutcomes: Sendable, Equatable {
    static let empty = RunOutcomes(byId: [:], byInput: [:])

    private let byId: [String: RecordedRun]
    private let byInput: [String: RecordedRun]

    init(byId: [String: RecordedRun], byInput: [String: RecordedRun]) {
        self.byId = byId
        self.byInput = byInput
    }

    subscript(entry: MiniSubtask) -> RecordedRun? {
        byId[entry.id] ?? byInput[entry.task]
    }
}

/// A saved note is non-empty text — nil and "" both mean "not written yet".
extension MiniSubtask {
    var note: String? { output.flatMap { $0.notEmpty ? $0 : nil } }
    var needsNote: Bool { note == nil }
}

// The wire's `mini_subtasks` shape — nil ⟺ empty, else the windowed tail (llms.txt).
extension Array where Element == MiniSubtask {
    var wireWindow: [MiniSubtask]? { isEmpty ? nil : windowed(miniSubtaskWindow) }
}

// The raw-outcome budget for the next ask's history, in words — the minimized note has its own `minimizedCap`.
let outcomeCapWords = 500

// A minimized note is a status line, not a report — the cap rides the next ask's history.
let minimizedCap = 512

// The prompt's history window — the API mirrors it in `mini_subtasks` (llms.txt).
let miniSubtaskWindow = 3

// Manual runs share the workflow's log and eat LIMIT slots — scan wide, pair exactly.
private let outcomeScan = miniSubtaskWindow * 10

func recentSteps(_ idea: IdeaInfo, read: OutcomesReader) -> [Step] {
    let window = (idea.miniSubtasks ?? []).windowed(miniSubtaskWindow)
    // A saved note IS the history; only a window that still lacks one needs the raw run rows.
    let recorded = window.contains { $0.needsNote } ? read(idea) : RunOutcomes.empty
    return window.map { entry in
        Step(
            text: entry.task,
            outcome: entry.note.map(StepOutcome.minimized)
                ?? StepOutcome(recorded: recorded[entry])
        )
    }
}

func outcomes(_ idea: IdeaInfo) -> RunOutcomes {
    let logs = LogManager.fetchLogsIfStored(
        instancePath: idea.instanceId, workflowId: idea.workflowId, limit: outcomeScan)
    assert(zip(logs, logs.dropFirst()).allSatisfy { $0.0.startedAt >= $0.1.startedAt },
           "fetchLogs returns newest-first — the newest-wins pairing below relies on it")
    var byId: [String: RecordedRun] = [:]
    var byInput: [String: RecordedRun] = [:]
    for log in logs {
        let run = RecordedRun(taskId: log.msg.taskId, input: log.msg.input,
                              success: log.success, output: log.msg.output)
        if let id = run.taskId { byId[id] = byId[id] ?? run }
        byInput[run.input] = byInput[run.input] ?? run
    }
    return RunOutcomes(byId: byId, byInput: byInput)
}

private func historyBlock(_ steps: [Step]) -> String {
    if steps.isEmpty { return "(none yet — this is the first step)" }
    return steps.enumerated()
        .map { historyLine($0.offset + 1, $0.element) }
        .joined(separator: "\n")
}

private func historyLine(_ n: Int, _ step: Step) -> String {
    """
    \(n). \(step.text)
       \(step.outcome.promptLines)
    """
}

// A report's conclusion sits at the END — keep the tail, mark the cut.
private func clipped(_ text: String) -> String {
    let words = text.split(whereSeparator: \.isWhitespace)
    guard words.count > outcomeCapWords else { return text }
    return "..." + words.suffix(outcomeCapWords).joined(separator: " ")
}

func subtaskPrompt(text: String, steps: [Step]) -> String {
    return """
    You tend ONE raw idea, piece by piece. Decide the next very small piece of work for it — the useful incremental iteration (micro-task) that drives towards the idea.

    THE IDEA (verbatim, from the user):
    `
    \(text)
    `

    RECENT MICRO-TASKS AND THEIR OUTCOMES (oldest first, at most the last \(miniSubtaskWindow)):
    \(historyBlock(steps))

    Kinds of micro-task to consider: identifying or standardizing components for later reuse; extending existing functionality; adding a UI element that may be needed in the future; improving  UX or creating shared UI components; implementing a reusable algorithm that is used from multiple hot paths; maintaining hot / critical code speed & resilience; hooking a dummy UI element to real business logic. Build on what the recorded outcomes show — never repeat work an outcome confirms as finished; continuing work an outcome leaves unfinished or failed is a valid next micro-task.

    Think of user's IDEA as final goal, achievable by hundreds of micro-tasks.

    Dont just plug something in randomly - find the next logical unit of work:
     - how does it fit with existing system?
     - dont just build smth new, dance from existing system:
        - by improving it
        - extending it
        - and most of all - simplifying it
     - maintenance work is crucial

    Frame the micro-task in high-level context: do not get into specifics or implementation details, anybody shall understand your clear output. Steer clear from developer's talk, source code or implementation references.

    Reply with the next micro-task text ONLY: 1-3 short sentences. Your output will be used for direct task creation, hence output micro-task plain text, no preamble, no quotes - micro-task body only.
    """
}

// The raw output rides a context file (a long report cannot ride argv) — the RUN-item summary technique.
func minimizePrompt(task: String) -> String {
    let c = GraphStore.containerCtxDir
    return """
    Context files (absolute paths at filesystem root, outside the working directory, read-only): @\(c)/output.md

    You are minimizing the OUTPUT of ONE finished workflow run into a tiny status note for this idea's history.

    THE MICRO-TASK (what the run was asked to do):
    `
    \(task)
    `

    THE WORKFLOW'S OUTPUT — the full text, possibly very long: @\(c)/output.md

    Write the minimized note: plain text, no preamble, no quotes, at most \(minimizedCap) characters.
    - If the micro-task is fully done, say so in one short line.
    - Otherwise list ONLY the most important things the output leaves undone or broken — what the next micro-task must pick up.
    Never retell the output and never describe how the work was done; names and facts stay exact, the wording stays plain.
    """
}
