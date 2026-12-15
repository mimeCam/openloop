#!/usr/bin/env bash
# _check_staged.sh - the landing gate: the tree you are about to commit is the tree the other gates just proved.
# It reads the INDEX, never the worktree, so it is the one check that catches a half-staged landing: a commit that carries the
# switch but drops its count is green on its own tree (_check_js.sh pins whichever form it is handed) and red only here.
#   1. the index wears the unread count on all three wearers, on the nav's last seat;
#   2. the index carries none of the retired counters (the rail bell, the title pill);
#   3. no path in the landing set is half-staged or edited-but-unstaged, so a green gate above is a proof of the commit;
#   4. no file in the landing set is untracked, because git add -u stages tracked paths only and would drop it.
# Usage: scripts/agent/_check_staged.sh   (before the landing commit, and again on the clean tree after it)
set -o errexit
set -o nounset
set -o pipefail

here="$(cd "$(dirname "$0")" && pwd)"   # scripts/agent
root="$(cd "$here/../.." && pwd)"       # repo root
[ -f "$root/Package.swift" ] || { echo "check-staged: repo root not found at $root (script moved out of scripts/agent/?)" >&2; exit 1; }
git -C "$root" rev-parse --git-dir > /dev/null || { echo "check-staged: FAILED - $root is not a git work tree; this gate reads the index" >&2; exit 1; }

readonly LINT_SKIP_SUFFIX=" (shellcheck lint SKIPPED - shellcheck not on this machine)"
readonly LINT_SKIP_MESSAGE="shellcheck lint SKIPPED - shellcheck not on this machine (install shellcheck to run it)"
readonly LINT_FINDINGS_LINE="FAILED - shellcheck findings above"

# lint leg
fail=0
lint_failed=0
lint_skip=""
if command -v shellcheck >/dev/null 2>&1; then
    if ! shellcheck "$0" >&2; then fail=1; lint_failed=1; fi
else
    lint_skip="$LINT_SKIP_SUFFIX"
    echo "check-staged: $LINT_SKIP_MESSAGE"
fi

body_out="$(node -e '
    const { execFileSync } = require("child_process");
    const root = process.argv[1];
    const git = args => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    const wearers = ["index.html", "ideas.html", "notifications.html"];
    const LANDING = ["Sources/api/Public", "scripts/agent", "web-frontend.md"];
    const RETIRED = "notif-badge|notif-count|unread-pill|unread_pill|unreadPill";
    const badge = /<span class="vs-count" hidden aria-hidden="true"><\/span>/g;
    const fail = message => { console.error(message); process.exitCode = 1; };

    /** git grep answers 1 on "no match" — the green answer, never a wound @param {string} pattern @param {string} where @returns {string} the matching paths, one per line */
    function staged(pattern, where) {
        try { return git(["grep", "--cached", "-l", "-E", pattern, "--", where]).trim(); }
        catch (error) { if (error.status === 1) return ""; throw error; }
    }

    /** @param {string} path @returns {string} the path exactly as it is staged */
    function blob(path) { return git(["show", ":" + path]); }

    // 1. the count travels with the switch: read each wearer as it is STAGED, not as it sits on disk
    for (const file of wearers) {
        const path = "Sources/api/Public/" + file;
        let html;
        try { html = blob(path); }
        catch { fail("check-staged: " + path + " is not in the index - the landing set must land whole"); continue; }
        const nav = html.match(/<nav class="view-switch"[^>]*>[\s\S]*?<\/nav>/);
        if (!nav) { fail(file + ": the staged page carries no nav.view-switch - the rail lost its switch"); continue; }
        const worn = [...nav[0].matchAll(badge)].length;
        if (worn !== 1) fail(file + ": the index wears " + worn + " unread count(s) on the switch - " + (worn === 0 ? "the switch is about to ship without its count" : "the seat is about to wear it twice"));
        const seat = nav[0].match(/<a class="btn" data-view="notifications"[\s\S]*?<\/a>/);
        if (!seat || [...seat[0].matchAll(badge)].length !== 1) fail(file + ": the staged badge does not ride the notifications seat - that seat is the count\x27s one home");
        const seats = [...nav[0].matchAll(/data-view="([^"]+)"/g)].map(m => m[1]);
        if (seats[seats.length - 1] !== "notifications") fail(file + ": the notifications seat is not the nav\x27s last in the index - the badge overhangs that seat");
    }

    // 2. the retired counters stay gone where it counts: in the tree that ships (block comments stripped, the way _check_js.sh reads them)
    const risen = staged(RETIRED, "Sources/api/Public").split("\n").filter(Boolean)
        .filter(file => new RegExp(RETIRED).test(blob(file).replace(/\/\*[\s\S]*?\*\//g, "")));
    if (risen.length) fail("the retired counters are staged in: " + risen.join(", ") + " - the unread count has one home, the switch seat");

    // 3. index == worktree for the landing set, or the gates above proved a tree nobody will commit
    const dirty = git(["status", "--porcelain", "--", ...LANDING]).split("\n")
        .filter(line => line.length > 3 && !line.startsWith("??") && line[1] !== " ");
    if (dirty.length) {
        fail("the landing set is not fully staged - a hunk is still in the worktree, so the gate run proved a tree that will not ship:");
        dirty.forEach(line => console.error("  " + line));
        console.error("  stage by tracked path (git add -u Sources scripts web-frontend.md) and re-run the gates on the staged tree - never git add -A");
    }

    // 4. a NEW landing file never rides git add -u (it stages tracked paths only), so it is named here — node_modules is the self-hosted stylelint tree, not a landing file
    const strays = git(["ls-files", "--others", "--exclude-standard", "--", ...LANDING]).split("\n")
        .filter(file => file !== "" && !file.includes("node_modules"));
    if (strays.length) fail("untracked files in the landing set - git add -u will skip them, so stage them by name: " + strays.join(", "));
    if (process.exitCode) console.error("check-staged: FAILED - the index does not carry the switch WITH its count (wounds above)");
    else console.log("check-staged: all green - the count travels with the switch (" + wearers.length + " wearers · index == worktree)");
' "$root")" || fail=1

if (( fail )); then
    if (( lint_failed )); then echo "check-staged: $LINT_FINDINGS_LINE" >&2; fi
    exit 1
fi
if [ -z "$body_out" ]; then
    echo "check-staged: internal error - the body printed nothing on a green run" >&2
    exit 1
fi
echo "$body_out${lint_skip}"
