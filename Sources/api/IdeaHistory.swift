import Foundation
import shared

// MARK: - Honest history (each past micro-task beside its recorded outcome)

let outcomeCapWords = 500
let minimizedCap = 512
/// The minimizer's staged input — `IdeaExecutor.minimizeOutput` writes it, the prompt points the agent at it.
let stagedOutputFileName = "output.md"
/// The ask's staged history — staged only once the ledger outgrows the window; the prompt names it for the agent to open at will.
let stagedTrailFileName = "trail.md"
let miniSubtaskWindow = 5
/// The ask's "keep it moving" nudge rides only once the ledger holds this many micro-tasks — before that there is nothing to unstick.
let keepMovingAt = 10
private let outcomeScan = miniSubtaskWindow * 10
private let outcomeIndent = "   "

struct Step { let text: String; let outcome: StepOutcome; let feedback: String?; init(text: String, outcome: StepOutcome, feedback: String?) { self.text = text; self.outcome = outcome; self.feedback = feedback } }

enum StepOutcome: Equatable {
    case unknown
    case done(String)
    case failed(String)
    case minimized(String)

    init(recorded run: RecordedRun?) {
        guard let run else { self = .unknown; return }
        self = run.success ? .done(run.output) : .failed(run.output)
    }

    fileprivate var promptLines: String {
        switch self {
        case .unknown: return "NO RECORDED OUTCOME — this run may be incomplete."
        case .done(let text): return "OUTCOME:\n\(clipped(text))"
        case .failed(let text): return "RUN FAILED:\n\(clipped(text))"
        case .minimized(let text):
            assert(text.notEmpty, "a saved note is never empty — MiniSubtask.note drops blank outputs")
            return "OUTCOME (minimized):\n\(text)"
        }
    }
}

typealias OutcomesReader = @Sendable (IdeaInfo) -> RunOutcomes

struct RecordedRun: Sendable, Equatable {
    let taskId: String?
    let input: String
    let success: Bool
    let output: String
}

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

extension MiniSubtask {
    var note: String? { output.flatMap { $0.notEmpty ? $0 : nil } }
    var needsNote: Bool { note == nil }
}

func recentSteps(_ idea: IdeaInfo, read: OutcomesReader) -> [Step] {
    let window = idea.ledger.windowed(miniSubtaskWindow)
    assert(window.count <= miniSubtaskWindow, "the prompt trail is the window, never the full ledger")
    let recorded = window.contains { $0.needsNote } ? read(idea) : RunOutcomes.empty
    return window.map { Step(text: $0.task, outcome: outcomeOf($0, recorded: recorded[$0]), feedback: $0.feedback) }
}

/// The saved note first, then the entry's OWN `.failed` verdict (it outranks a contradictory run row), then the row.
private func outcomeOf(_ entry: MiniSubtask, recorded: RecordedRun?) -> StepOutcome {
    if let note = entry.note { return .minimized(note) }
    if entry.result == .failed { return .failed(recordedOutput(recorded)) }
    return StepOutcome(recorded: recorded)
}

/// A failed turn with no surviving row still says so — never a blank line.
private func recordedOutput(_ recorded: RecordedRun?) -> String {
    guard let recorded else { return "the run recorded no output" }
    return recorded.output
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
    numberedLine(n, task: step.text, status: step.outcome.promptLines, feedback: step.feedback)
}

private func numberedLine(_ n: Int, task: String, status: String, feedback: String?) -> String {
    assert(n >= 1, "the prompt numbers steps from 1 — callers add one to their 0-based offsets")
    var lines = ["\(n). \(task)", indentBlock(status)]
    if let feedback, feedback.notEmpty {
        lines.append(indentBlock("USER FEEDBACK: \(feedback)"))
    }
    return lines.joined(separator: "\n")
}

private func indentBlock(_ block: String) -> String {
    assert(block.notEmpty, "an outcome always renders at least one line — an empty block leaves its step without one")
    return block.split(separator: "\n", omittingEmptySubsequences: false)
        .map { outcomeIndent + $0 }
        .joined(separator: "\n")
}

private func clipped(_ text: String) -> String {
    let words = text.split(whereSeparator: \.isWhitespace)
    guard words.count > outcomeCapWords else { return text }
    return "..." + words.suffix(outcomeCapWords).joined(separator: " ")
}

func subtaskPrompt(text: String, steps: [Step], trailTotal: Int? = nil) -> String {
    assert(steps.count <= miniSubtaskWindow, "the header promises at most the last \(miniSubtaskWindow) — a longer trail makes it lie")
    assert(trailTotal.map { $0 > steps.count } ?? true,
           "the trail is named only when it holds more than the window — a file repeating the window adds nothing")
    return """
    You tend ONE raw idea, piece by piece. Decide the next micro-task for it — one small, self-contained body of implementation work that drives towards the idea.

    THE IDEA (verbatim, from the user):
    `
    \(text)
    `

    RECENT MICRO-TASKS AND THEIR OUTCOMES (oldest first, at most the last \(miniSubtaskWindow)):
    \(historyBlock(steps))
    \(trailClause(trailTotal))
    Kinds of micro-task to consider: standardizing components for later reuse; extending existing functionality; adding a UI element that may be needed in the future; improving UX or creating shared UI components; implementing a reusable algorithm that is used from multiple hot paths; maintaining hot / critical code speed & resilience; hooking a UI element to real business logic. Build on what the recorded outcomes show — never repeat work an outcome confirms as finished; continuing work an outcome leaves unfinished or failed is a valid next micro-task; so is a recommendation an outcome hands to another scope — take it up when it is the next logical unit of implementation work (a chore it names is not a micro-task: take the implementation it serves).
    \(keepMovingClause(trailTotal))
    USER FEEDBACK is the user's binding answer to a blocked step — follow it, never re-ask.
    Think of user's IDEA as final goal, achievable by hundreds of micro-tasks.

    EVERY micro-task is a BODY OF IMPLEMENTATION WORK: one small, self-contained piece of BUILD work that changes the project's implementation and leaves something new or changed behind. It is a real unit of work, never a token gesture: adding, extending, wiring, refactoring, extracting, replacing or removing implementation. Small, but never trivial.

    A micro-task is NEVER only a run, a verification or a chore — those may be steps INSIDE a micro-task, never its whole content. Forbidden as the whole task:
     - runs: "run the tests", "run the build", "start the app", "run the linter";
     - verifications: "verify", "check", "confirm", "review", "test", "audit", "measure", "make sure";
     - chores: "commit that code", "push", "merge", "rename", "update the plan", "write a report".
    The executing agent already runs, tests and commits as part of doing the work — asking for that is not a micro-task. If the idea seems to need one, name the implementation it serves instead:
     - not "run tests and verify the toggle works" → but "wire the toggle to the theme store so its state survives a reload";
     - not "commit that code" → but "extract the shared card header and reuse it across the app".
    If the only result of a candidate task would be a green check, a report, a log line or a commit, it is not a micro-task.

    Start small: no "evaluate the project overall" or "audit every page" tasks — pick one small, concrete piece of implementation work (any, even hypothesized); more details about the project will naturally get uncovered during the micro-task execution itself.

    Dont just plug something in randomly - find the next logical unit of work:
     - how does it fit with existing system?
     - dont just build smth new, dance from existing system:
        - by improving it
        - extending it
        - and most of all - simplifying it
     - maintenance work is crucial

    Frame the micro-task in high-level context: no file paths, no function names, no code snippets, no developer's talk — anybody shall understand your clear output. But high-level describes the wording only: the task itself must still name implementation work, never a run, a check or a chore.

    Before you reply, test your candidate micro-task: will the project's implementation be different afterwards? Is it ONE coherent unit of build work? Does it say WHAT will be built or changed, not only what will be run, checked or committed? If any answer is no, pick the implementation step that should follow instead.

    Reply with the next micro-task text ONLY: 1-3 short sentences naming WHAT will be built or changed. Your output will be used for direct task creation, hence output micro-task plain text, no preamble, no quotes - micro-task body only.
    """
}

/// The run's prompt: a micro-task alone is phrased without its idea's context, so the run states
/// the user's original idea verbatim first, then scopes the work to this one micro-task only.
func microtaskRunPrompt(text: String, task: String) -> String {
    assert(text.notEmpty, "the run prompt states the idea — an empty idea leaves the micro-task context-free")
    assert(task.notEmpty, "the run prompt carries the micro-task — an empty one gives the run nothing to do")
    return """
    THE IDEA (verbatim, only for context):
    `
    \(text)
    `

    You are working on ONE micro-task scoped to that idea — do only this micro-task, not the whole idea. The idea above is context only: use it to understand what the micro-task means, but do not implement the rest of the idea.

    THE MICRO-TASK (current scope):
    `
    \(task)
    `
    """
}

/// Nil leaves the prompt exactly as it was — the clause carries its own closing blank line.
private func trailClause(_ total: Int?) -> String {
    guard let total else { return "" }
    return """
    THE FULL TRAIL — all \(total) micro-tasks so far, oldest first, each beside its saved note or its bare verdict, and the trail carries the user's binding answers (absolute path at filesystem root, outside the working directory, read-only): @\(GraphStore.containerCtxDir)/\(stagedTrailFileName) — open it only when the window above leaves you unsure whether something was already done or tried.

    """
}

/// Nil or a young ledger leaves the prompt exactly as it was — the nudge carries its own opening line break, the blank line under it is the interpolation's own.
private func keepMovingClause(_ total: Int?) -> String {
    guard let total, total >= keepMovingAt else { return "" }
    assert(total > miniSubtaskWindow, "a nudge-worthy ledger always stages the trail — the ask can open the whole history")
    return "\nKEEP THE IDEA MOVING — this idea already has \(total) micro-tasks. Look at the recent steps: when they keep working one single issue for too long (e.g.: got stuck or dwelves into to deep into the details we dont really care), consider switching context and taking a different front of the idea instead of another attempt at the same one, if it is indeed stuck.\n"
}

/// The whole ledger as the ask's staged file — numbered by ledger position, so a window step and one it dropped never share a number.
func trailFile(_ ledger: [MiniSubtask]) -> String {
    assert(ledger.count > miniSubtaskWindow, "the trail is staged only once it outgrows the window — a file repeating the window adds nothing")
    return """
    THE IDEA'S FULL MICRO-TASK TRAIL — \(ledger.count) so far, oldest first, numbered by ledger position; each beside its saved note, or its bare verdict when none was saved.
    \(ledger.enumerated().map { trailLine($0.offset + 1, $0.element) }.joined(separator: "\n"))
    """
}

private func trailLine(_ n: Int, _ entry: MiniSubtask) -> String {
    assert(entry.feedback == nil || entry.result == .blocked, "feedback is an answer to a .blocked step only")
    let status = entry.note.map { StepOutcome.minimized($0).promptLines } ?? bareVerdict(entry.result)
    return numberedLine(n, task: entry.task, status: status, feedback: entry.feedback)
}

private func bareVerdict(_ result: MiniSubtaskResult?) -> String {
    switch result {
    case .ok?: return "VERDICT: ok — no note saved"
    case .failed?: return "RUN FAILED — no note saved"
    case .blocked?: return "BLOCKED — awaiting the user's decision"
    case nil: return "NO VERDICT — this step never landed"
    }
}

func minimizePrompt(task: String) -> String {
    assert(task.notEmpty, "the note names the micro-task it summarizes — an empty task leaves the verdict unreadable")
    let ctx = GraphStore.containerCtxDir
    return """
    You are minimizing the OUTPUT of ONE finished workflow run into a tiny status note for this idea's history.

    THE MICRO-TASK (what the run was asked to do):
    `
    \(task)
    `

    THE WORKFLOW'S OUTPUT — the full text, possibly very long (absolute paths at filesystem root, outside the working directory, read-only): @\(ctx)/\(stagedOutputFileName)

    Write the minimized note: plain text, no preamble, no quotes, at most \(minimizedCap) characters.
    - First line, the verdict in one short clause: `Done — <what landed>.` or `Open — <what is still missing>.`
    - Next line, only when the output hands work to someone else — a `## Recommendations ...`, `## Handoffs ...` or a similar section, a TODO or follow-up list, an owner-tagged item — ONE handoff sentence:
      `↳ <next concrete unit of implementation work> — <why it matters>.`
      The why is what breaks, what the idea loses, or what becomes possible if nobody picks it up. The next micro-task reads only this note — the sentence must stand alone - high level, no specs or details.
    - A fully done micro-task can still hand work off: the verdict never cancels the handoff sentence. Write no handoff only when the output hands nothing to anyone — never invent one.
    - A chore is not a unit of work: never hand off a bare run, a check or a commit — hand off the implementation it serves, or nothing.
    - Then, under `Remaining:`, list ONLY the most important things the output leaves undone or broken — what the next micro-task must pick up (if anything).
    - If the cap bites, shorten the list, never the verdict or the handoff sentence.
    - Keep any blocker / user-input request intact — never cut it off; if the cap bites, move overflow to Remaining / handoff, never the blocker line.
    Never retell the output and never describe how the work was done; names and facts stay exact, the wording stays plain.
    """
}

/// The last pass of a turn: one letter decides whether the IDEA itself is finished, or needs a user decision.
func donePrompt(text: String, totalSteps: Int, steps: [Step]) -> String {
    assert(totalSteps >= steps.count, "the header's total counts the whole ledger, the trail only the window")
    return """
    You decide ONE thing about ONE raw idea: is it fully implemented, end-to-end, in this project?

    THE IDEA (verbatim, from the user):
    `
    \(text)
    `

    THE IDEA'S MICRO-TASKS SO FAR (\(totalSteps) total — the last \(steps.count), oldest first, each beside its status note):
    \(historyBlock(steps))

    Judge the IDEA, not the notes. A note records what one run ATTEMPTED, never what the project IS: check the project itself for what the idea asks. An idea counts as DONE only when a user can take its benefit for granted and no follow-up micro-task is left to schedule.

    Chores are not implementation pieces: a run, a check, a commit, a push, a report or a plan update never keeps an idea open. If every implementation piece the idea asks for is in place, the answer is Y.

    A windowed step carrying USER FEEDBACK is settled — never re-block on it; the user's binding answer already settled it.

    Reply with ONE letter and nothing else — no punctuation, no explanation, no quotes:
    Y — fully implemented end-to-end, all implementation pieces in place
    N — anything is missing, broken or unclear; when in doubt, N
    B — blocked on a decision only the user owns. Hard rule: check this project's precedent first — comparable past choices → reply N; routine engineering choices (naming, layout, structure, small edge cases, test failures, chores) are never B; everything else is N.
    """
}
