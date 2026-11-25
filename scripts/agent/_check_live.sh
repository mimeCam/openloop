#!/usr/bin/env bash
# _check_live.sh - the live (in-browser) gate: the button wall + both page suites, both color rooms, both widths.
# Proves the LOOK computed - a leftover page skin passes every string pin and fails here.
# Usage: scripts/agent/_check_live.sh   (override the browser: CHROME=/path/to/chrome scripts/agent/_check_live.sh)
set -o errexit
set -o nounset
set -o pipefail

here="$(cd "$(dirname "$0")" && pwd)"   # scripts/agent
root="$(cd "$here/../.." && pwd)"       # repo root
[ -f "$root/Package.swift" ] || { echo "check-live: repo root not found at $root (script moved out of scripts/agent/?)" >&2; exit 1; }
public="$root/Sources/api/Public"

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
        process.stdout.write(m ? m[1] : "");
    ' "$1"
}

# headless Chromium clamps the window to a 500px minimum - the phone leg asserts the MODE, never 375 (a true 375 leg needs CDP device emulation)
DESK_W=1200; DESK_H=800
PHONE_W=500; PHONE_H=580

dump() {
    local url=$1 w=$2 h=$3
    "$chrome" --headless=new --no-sandbox --disable-gpu --window-size="$w,$h" --force-device-scale-factor=1 \
        --hide-scrollbars --enable-logging=stderr --virtual-time-budget=8000 --dump-dom "$url"
}

# page | file under Sources/api/Public — every page runs at BOTH widths, so the width is a loop, never a second hand-written row
PAGES=(
    "wall|button-preview.html"
    "graph|graph.html?instance=x&sanity=1"
    "workflow-log|workflow-log.html?instance=x&session=y&sanity=1"
)
# width | height | the mode the mirror must report
WIDTHS=(
    "$DESK_W|$DESK_H|desktop"
    "$PHONE_W|$PHONE_H|phone"
)

# a hermetic suite never logs CORS / Uncaught / SyntaxError - such a line is a check escaping its stub
assert_clean_console() {
    if grep -Eq "CONSOLE.*(CORS policy|Uncaught|SyntaxError)" "$1"; then
        report "$2: the page logged an error"
        grep -E "CONSOLE.*(CORS policy|Uncaught|SyntaxError)" "$1" >&2
    fi
}

# assert_sanity <mirror> <label> - a mirror that exists, ran, and carries no FAIL line.
assert_sanity() {
    local body=$1 ok banner
    [ -n "$body" ] || { report "$2: no #sanity mirror rendered - the page or its suite drifted"; return; }
    if grep -q "^FAIL " <<<"$body"; then
        report "$2: FAIL lines below"
        grep "^FAIL " <<<"$body" >&2
    fi
    ok="$(grep -c "^OK" <<<"$body" || true)"
    echo "check-live: $2 - $ok OK lines"
    [ "$ok" -gt 0 ] || report "$2: no OK line - the suite never ran"
    banner="$(head -1 <<<"$body")"
    echo "check-live: $2 - $banner"
}

# assert_width <mirror> <label> <mode> - no width token means the phone branch never ran
assert_width() {
    local token
    token="$(grep -oE 'viewport [0-9]+px .*' <<<"$1" | head -1 || true)"
    [ -n "$token" ] || { report "$2: no viewport token in the mirror - the width branch never ran"; return; }
    case "$token" in
        *" $3") echo "check-live: $2 - $token";;
        *) report "$2: the mirror says '$token' but this leg is $3";;
    esac
}

# the page suites end on an exact verdict: anything else means a check threw on the way
assert_verdict() {
    grep -qx "All sanity checks passed." <<<"$1" || report "$2: the suite never reached its last line - a check threw"
}

assert_wall_banner() {
    case "$(head -1 <<<"$1")" in
        "OK   button wall — "*) ;;
        *) report "$2: the banner is not the OK one (expected the 'OK   button wall — N checks' banner)";;
    esac
}

run_leg() {
    local page file w h mode label artifact mirror
    IFS='|' read -r page file w h mode <<<"$1"
    label="$page @ $mode"
    artifact="$work/$page-$mode.html"
    dump "file://$public/$file" "$w" "$h" > "$artifact" 2> "$artifact.log"
    assert_clean_console "$artifact.log" "$label"
    # only the extracted mirror is inspected - the pages' own inline scripts contain the literal "FAIL "
    mirror="$(sanity_of "$artifact")"
    assert_sanity "$mirror" "$label"
    assert_width "$mirror" "$label" "$mode"
    if [ "$page" = wall ]; then assert_wall_banner "$mirror" "$label"; else assert_verdict "$mirror" "$label"; fi
}

for page in "${PAGES[@]}"; do
    for width in "${WIDTHS[@]}"; do run_leg "$page|$width"; done
done

if (( fail )); then echo "check-live: FAILED" >&2; exit 1; fi
echo "check-live: all green (wall + graph + workflow-log, both rooms, both widths)"
