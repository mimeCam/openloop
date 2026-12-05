#!/usr/bin/env bash
# _check_live.sh - the live (in-browser) gate: the button wall + every page suite (PAGES below), each in the color rooms its tokens define, at every width in WIDTHS.
# Proves the LOOK computed - a leftover page skin passes every string pin and fails here.
# Usage: scripts/agent/_check_live.sh   (override the browser: CHROME=/path/to/chrome scripts/agent/_check_live.sh)
set -o errexit
set -o nounset
set -o pipefail

here="$(cd "$(dirname "$0")" && pwd)"   # scripts/agent
root="$(cd "$here/../.." && pwd)"       # repo root
[ -f "$root/Package.swift" ] || { echo "check-live: repo root not found at $root (script moved out of scripts/agent/?)" >&2; exit 1; }
public="$root/Sources/api/Public"

# the page suites' one pass line — sanity.js's PASS_VERDICT, the only line that means the suite reached its end
readonly PASS_VERDICT='All sanity checks passed.'
readonly FAIL_LINE='^FAIL '
readonly SKIP_LINE='^SKIP'
readonly OK_LINE='^OK'
readonly CONSOLE_WOUND='CONSOLE.*(CORS policy|Uncaught|SyntaxError)'
readonly BOTH_ROOMS='both rooms'

chrome="${CHROME:-}"
if [ -z "$chrome" ]; then
    for c in /usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome /opt/google/chrome/chrome; do
        [ -x "$c" ] && { chrome="$c"; break; }
    done
fi
if [ -z "$chrome" ]; then
    echo "check-live: SKIPPED - no Chromium on this machine (set CHROME=/path/to/chrome to run it)"
    exit 0
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
fail=0
report() { echo "check-live: FAIL - $1" >&2; fail=1; }

# the #sanity mirror is the assert source - headless console.assert prints BARE messages, so stderr reads green on a red suite
sanity_of() {
    node -e '
        const fs = require("fs");
        const dom = fs.readFileSync(process.argv[1], "utf8");
        const m = dom.match(/<pre id="sanity"[^>]*>([\s\S]*?)<\/pre>/);
        if (!m) process.exit(1);
        process.stdout.write(m[1]);
    ' "$1"
}

# headless Chromium clamps the window to a 500px minimum - the phone leg asserts the MODE, never 375 (a true 375 leg needs CDP device emulation)
readonly DESK_W=1200 DESK_H=800
readonly STACK_W=840
readonly ROW_W=$((STACK_W + 1))
readonly PHONE_W=500 PHONE_H=580
readonly MODE_DESKTOP='desktop' MODE_PHONE='phone'

# --allow-file-access-from-files: a file:// page is an opaque origin — without it every sheet contract SKIPs instead of proving.
dump() {
    local url=$1 w=$2 h=$3
    "$chrome" --headless=new --no-sandbox --disable-gpu --allow-file-access-from-files --window-size="$w,$h" --force-device-scale-factor=1 \
        --hide-scrollbars --enable-logging=stderr --virtual-time-budget=8000 --dump-dom "$url"
}

# page | file under Sources/api/Public | the color rooms its legs prove — the row is the CLAIM, the mirror's `cell rooms` OK line is the PROOF.
# flip a row only in the same change as its suite. Rooms are not widths: each width leg already proves both, so no third loop appears.
PAGES=(
    "wall|button-preview.html|$BOTH_ROOMS"
    "graph|graph.html?instance=x&sanity=1|$BOTH_ROOMS"
    "workflow-log|workflow-log.html?instance=x&session=y&sanity=1|$BOTH_ROOMS"
    "home|index.html?sanity=1|$BOTH_ROOMS"
    "ideas|ideas.html?sanity=1|$BOTH_ROOMS"
    "notifications|notifications.html?sanity=1|$BOTH_ROOMS"
)
# width | height | the mode the mirror must report — the two stack rungs are DESKTOP on purpose: sanityKit.mode() flips at MOBILE_BP (768), below STACK_BP
WIDTHS=(
    "$DESK_W|$DESK_H|$MODE_DESKTOP"
    "$STACK_W|$DESK_H|$MODE_DESKTOP"
    "$ROW_W|$DESK_H|$MODE_DESKTOP"
    "$PHONE_W|$PHONE_H|$MODE_PHONE"
)

assert_widths() {
    (( PHONE_W < STACK_W && STACK_W < ROW_W && ROW_W < DESK_W )) || {
        echo "check-live: invalid width ladder - need $PHONE_W < $STACK_W < $ROW_W < $DESK_W" >&2
        exit 1
    }
}

# a hermetic suite never logs CORS / Uncaught / SyntaxError - such a line is a check escaping its stub
assert_clean_console() {
    if grep -Eq "$CONSOLE_WOUND" "$1"; then
        report "$2: the page logged an error"
        grep -E "$CONSOLE_WOUND" "$1" >&2
    fi
}

# assert_sanity <mirror> <label> <rooms> - a mirror that exists, ran, and carries no FAIL line and no SKIP.
assert_sanity() {
    local body=$1 ok banner
    [ -n "$body" ] || { report "$2: no #sanity mirror rendered - the page or its suite drifted"; return; }
    if grep -q "$FAIL_LINE" <<<"$body"; then
        report "$2: FAIL lines below"
        grep "$FAIL_LINE" <<<"$body" >&2
    fi
    if grep -q "$SKIP_LINE" <<<"$body"; then
        report "$2: SKIP lines below - a scan refused to run, whatever the OK count says"
        grep "$SKIP_LINE" <<<"$body" >&2
    fi
    ok="$(grep -c "$OK_LINE" <<<"$body" || true)"
    echo "check-live: $2 - $ok OK lines · $3"
    [ "$ok" -gt 0 ] || report "$2: no OK line - the suite never ran"
    banner="$(head -1 <<<"$body")"
    echo "check-live: $2 - $banner"
}

# assert_width <mirror> <label> <mode> - no width token means the phone branch never ran
assert_width() {
    local token
    token="$(grep -oE 'viewport [0-9]+px .*' <<<"$1" | head -1 || true)"
    [ -n "$token" ] || { report "$2: no viewport token in the mirror - the width branch never ran"; return; }
    if [[ "$token" == *" $3" ]]; then echo "check-live: $2 - $token"
    else report "$2: the mirror says '$token' but this leg is $3"; fi
}

# the page suites end on an exact verdict: a FAIL verdict means a check above failed; no verdict line at all means a check threw on the way
assert_verdict() {
    grep -qx "$PASS_VERDICT" <<<"$1" && return
    if grep -q "$FAIL_LINE" <<<"$1"; then report "$2: the suite is red - the FAIL lines above are the wound"
    else report "$2: the suite never reached its last line - a check threw"; fi
}

assert_wall_banner() {
    if [[ "$(head -1 <<<"$1")" == "OK   button wall — "* ]]; then return; fi
    report "$2: the banner is not the OK one (expected the 'OK   button wall — N checks' banner)"
}

run_leg() {
    local page file rooms w h mode label artifact mirror
    IFS='|' read -r page file rooms w h mode <<<"$1"
    label="$page @ ${mode} ${w}px"
    artifact="$work/$page-$mode-$w.html"
    dump "file://$public/$file" "$w" "$h" > "$artifact" 2> "$artifact.log"
    assert_clean_console "$artifact.log" "$label"
    # only the extracted mirror is inspected - the pages' own inline scripts contain the literal "FAIL "
    mirror="$(sanity_of "$artifact")" || { report "$label: no #sanity mirror rendered - the page or its suite drifted"; return; }
    assert_sanity "$mirror" "$label" "$rooms"
    assert_width "$mirror" "$label" "$mode"
    if [ "$page" = wall ]; then assert_wall_banner "$mirror" "$label"; else assert_verdict "$mirror" "$label"; fi
}

# the green line is DERIVED from PAGES - a hand-kept copy of the page list here used to lag behind the rows
green_line() {
    local row page file rooms line=""
    for row in "${PAGES[@]}"; do
        IFS='|' read -r page file rooms <<<"$row"
        line="${line:+$line · }$page ($rooms)"
    done
    echo "check-live: all green — $line — ${#WIDTHS[@]} widths"
}

assert_widths
for page in "${PAGES[@]}"; do
    for width in "${WIDTHS[@]}"; do run_leg "$page|$width"; done
done

if (( fail )); then echo "check-live: FAILED — red legs above (each 'FAIL - <page> @ <mode> <width>px' line names its wound)" >&2; exit 1; fi
green_line
