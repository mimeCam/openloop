# Ideas

## What is an idea?

A raw note about something you want built — typed into any project's cell on the home page, in your own words, and then forgotten.

An idea is not a task and not a ticket. It is a direction. OpenLoop takes it from 0 to 100 on its own: it decides the next small piece of implementation work, does it, writes down what happened, and repeats — one micro-task at a time, across all your projects, round-robin — until the idea is actually finished. Then it stops, marks the idea **DONE**, and tells you.

You fire and forget. No babysitting, no ticket triage, no "what should I ask for next?".

## The life of an idea

1. **You write it.** Raw text, one field. Pick which of the project's workflows should tend it — that is the last decision you make. Drag the field's corner down when you want the whole thought on screen at once.
2. **It joins the queue.** Every idea on the machine rotates: one at a time, the least-recently-touched first, so nothing starves.
3. **Each turn is three small agent passes:**
   - **Ask** — the workflow's own agent reads the idea and the last few steps (once there are more, the whole trail waits in a read-only file it may open before deciding), and names the next *micro-task*: one small, self-contained body of implementation work — a real piece of build work that changes the project's code, never a bare run, verification or commit.
   - **Do** — that micro-task runs as a real workflow run (logs, history, notifications — all the usual), with your original idea stated first and the run explicitly scoped to that one micro-task — not the whole idea — so a task phrased without context still carries it into execution.
   - **Minimize** — the run's output is distilled into a short status note: a verdict line and, when the run hands work off, one sentence naming who owns the next piece and why it matters — so the next turn reads a trail instead of a novel.
4. **Then the done check** — one more pass, one question: *is the idea itself fully implemented, end-to-end, in this project?* The agent answers with a single letter: `Y` or `N`.
   - `N` → the idea stays in the rotation and gets another micro-task next turn.
   - `Y` → the idea is retired: **DONE**, out of the rotation for good, nothing more is ever scheduled for it.
5. **You hear about it.** A finished idea shows up on the notifications screen — "Idea finished", with your own words as the body — and on a green **DONE** card at the bottom of the idea queue.

The receipt behaves like every other notification: unread until you open it or mark it read, and **mark all read** clears the finished shelf too. Each retirement is its own event — resume a DONE idea and let it finish again, and it dings again.

## Why a separate done check?

Because "did this step work?" and "is the feature done?" are different questions — and only the second one lets you stop paying attention.

The check is deliberately biased towards **N**. A wrongly kept idea costs one extra micro-task; a wrongly retired one would sit there unfinished until you noticed. So anything ambiguous — a chatty reply, a timeout, a doubt — reads as "not done yet" and the idea keeps rotating.

The check looks at the project, not at the notes: the notes record what a run *attempted*, never what the code *is*. The agent has the repository at hand and is told to use it.

Chores are not implementation pieces: a run, a check, a commit, a push, a report or a plan update never keeps an idea open. If every implementation piece the idea asks for is in place, the answer is `Y`.

## The states

| state | meaning |
|---|---|
| `idle` | in the rotation, waiting for its turn |
| `running` | a turn is in flight (claimed by an executor) |
| `paused` | you parked it — it stays out of the rotation until you resume. A step already in flight finishes first; until it does the card reads **paused · finishing its current step on ⟨machine⟩** and names the machine still on it, and a resume is refused |
| `done` | the done check retired it — terminal, never scheduled again |

Everything lives in the idea's own file under `.openloop/ideas/` — the file is the state, so several machines sharing one projects folder see the same facts, and nothing is lost on a restart.

**Working on another computer.** An idea whose turn another machine holds is listed on its own shelf — **elsewhere · running on another machine** — with a `RUNNING ELSEWHERE` badge, a `machine · <id>` chip naming the owner and the time its claim started. It cannot be paused from here (pause it on the machine holding the turn), it never takes this machine's seat, and it rejoins this machine's rotation as soon as the other machine releases it. A claim older than 16 hours is not a lock: this machine takes the idea over on its next tick.

**Paused while a step is still running.** A pause never interrupts a step that already started — on this machine or on another. The idea moves to the paused shelf at once, but its card keeps an amber edge and a chip naming the machine still finishing the step (`this machine`, or `machine · <id>`), with the time that step began. While that chip is lit, a resume is refused and tells you why, and the whole project stays locked to other computers (with its queued ideas pushed behind free projects in their queue) so two computers never work in the same project at once — while unrelated projects keep running in parallel. When the step ends, the chip clears on its own, the card is plain **PAUSED** again, and the project reopens cleanly for other computers. A machine that died mid-step leaves a stale chip behind at most until its claim is 16 hours old — once expired, it paints plain, resumes normally, and reopens the project for sibling ideas.

Ideas living in the machine-wide share (`~/.local/share/openloop`) are a library, never a run target: they are edited and borrowed from, but they never join the rotation and never appear in the queue.

## The levers you keep

- **Pause / resume one idea** — the lever on its card in the queue. A resume while a machine is still finishing the step is refused with the reason, never silently ignored.
- **Hold a whole project's ideas** — the Ideas toggle on the home page cell; other projects keep rotating.
- **Pause the engine** — the machine-wide lever in the queue's header rail: no new turns start, a turn in flight finishes first.
- **Resume a DONE idea** — if the done check was wrong, `POST /api/instances/:id/ideas/:iid/resume` puts it straight back into the rotation.

That is the whole point: the default is that you do nothing, and the escape hatches are still there when you disagree.
