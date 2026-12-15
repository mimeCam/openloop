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

readonly LINT_SKIP_SUFFIX=" (shellcheck lint SKIPPED - shellcheck not on this machine)"
readonly LINT_SKIP_MESSAGE="shellcheck lint SKIPPED - shellcheck not on this machine (install shellcheck to run it)"
readonly LINT_FINDINGS_LINE="FAILED - shellcheck findings above"

fail=0
lint_failed=0
lint_skip=""
if command -v shellcheck >/dev/null 2>&1; then
    if ! shellcheck "$0" >&2; then fail=1; lint_failed=1; fi
else
    lint_skip="$LINT_SKIP_SUFFIX"
    echo "check-live: $LINT_SKIP_MESSAGE"
fi

public="$root/Sources/api/Public"

# the page suites' one pass line — sanity.js's PASS_VERDICT, the only line that means the suite reached its end
readonly PASS_VERDICT='All sanity checks passed.'
readonly FAIL_LINE='^FAIL '
readonly SKIP_LINE='^SKIP'
readonly OK_LINE='^OK'
readonly CONSOLE_WOUND='CONSOLE.*(CORS policy|Uncaught|SyntaxError)'
readonly BOTH_ROOMS='both rooms'
readonly VIEWPORT_TOKEN='viewport [0-9]+px .*'
readonly WALL_PAGE='wall'
readonly CHROME_CANDIDATES=(/usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome /opt/google/chrome/chrome)

selftest="${CHECK_LIVE_SELFTEST:-0}"
if [[ ! "$selftest" =~ ^[01]$ ]]; then
    echo "check-live: CHECK_LIVE_SELFTEST must be 0 or 1, got '$selftest'" >&2
    exit 1
fi

chrome="${CHROME:-}"
if [ -z "$chrome" ]; then
    for c in "${CHROME_CANDIDATES[@]}"; do
        [ -x "$c" ] && { chrome="$c"; break; }
    done
fi
if [ -z "$chrome" ] && [ "$selftest" != "1" ]; then
    if (( lint_failed )); then
        echo "check-live: $LINT_FINDINGS_LINE" >&2
        exit 1
    fi
    echo "check-live: SKIPPED - no Chromium on this machine (set CHROME=/path/to/chrome to run it)"
    exit 0
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
report() {
    [ $# -eq 1 ] || die "report: expected 1 arg, got $#"
    echo "check-live: FAIL - $1" >&2
    fail=1
}
die() {
    [ $# -eq 1 ] || { echo "check-live: internal error - die: expected 1 arg, got $#" >&2; exit 1; }
    echo "check-live: internal error - $1" >&2
    exit 1
}

# the #sanity mirror is the assert source - headless console.assert prints BARE messages, so stderr reads green on a red suite
sanity_of() {
    [ $# -eq 1 ] || die "sanity_of: expected 1 arg, got $#"
    node -e '
        const fs = require("fs");
        const dom = fs.readFileSync(process.argv[1], "utf8");
        const m = dom.match(/<pre id="sanity"[^>]*>([\s\S]*?)<\/pre>/);
        if (!m) process.exit(1);
        process.stdout.write(m[1]);
    ' "$1"
}

declare -A SW_MIRRORS=()
declare -A SW_MODES=()
declare -A SW_GREEN=()
CV_W=""
CV_MODE=""
CV_PAGES=()
SELFTEST_BODY=""
SELFTEST_GREEN=0
SELFTEST_RED=0
LINT_CASE_OUT=""
LINT_CASE_RC=0

# headless Chromium clamps the window to a 500px minimum - the phone leg asserts the MODE, never 375 (a true 375 leg needs CDP device emulation)
readonly DESK_W=1200 DESK_H=800
readonly STACK_W=840
readonly ROW_W=$((STACK_W + 1))
readonly PHONE_W=500 PHONE_H=580
readonly MODE_DESKTOP='desktop' MODE_PHONE='phone'
readonly VIRTUAL_TIME_BUDGET_MS=8000

# --allow-file-access-from-files: a file:// page is an opaque origin — without it every sheet contract SKIPs instead of proving.
dump() {
    [ $# -eq 3 ] || die "dump: expected 3 args, got $#"
    local url=$1 w=$2 h=$3
    "$chrome" --headless=new --no-sandbox --disable-gpu --allow-file-access-from-files --window-size="$w,$h" --force-device-scale-factor=1 \
        --hide-scrollbars --enable-logging=stderr --virtual-time-budget="$VIRTUAL_TIME_BUDGET_MS" --dump-dom "$url"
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

readonly SWITCH_WEARERS=(home ideas notifications)
readonly SW_ROOMS=(light dark)
readonly FAMILIES=("switch box" "ideas seat box")
readonly FIXTURES=(green drift missing double)
readonly SELFTEST_CASES=(
    "green|0"
    "drift|4|switch box light drifted"
    "missing|4|ideas seat box absent (light)"
    "double|0"
)
readonly CANNED_VIEWPORT="OK: viewport ${DESK_W}px — ${MODE_DESKTOP}"
readonly CANNED_SWITCH_BOX_WIDTH=250
readonly CANNED_SWITCH_BOX="{\"left\":10,\"top\":12,\"width\":${CANNED_SWITCH_BOX_WIDTH},\"height\":48}"
readonly DRIFT_DELTA=1
readonly DRIFTED_SWITCH_BOX_WIDTH=$((CANNED_SWITCH_BOX_WIDTH + DRIFT_DELTA))
readonly CANNED_SEAT_BOX='{"left":16,"top":18,"width":60,"height":36}'
readonly DRIFT_FIXTURE_ROOM='light'
readonly MISSING_FIXTURE_ROOM='light'
readonly DRIFT_FIXTURE_PAGE='notifications'
readonly MISSING_FIXTURE_PAGE='ideas'
readonly DOUBLE_FIXTURE_PAGE='ideas'
readonly LINT_CASE_COUNT=1

set_mirror() {
    [ $# -eq 4 ] || die "set_mirror: expected 4 args, got $#"
    [ -n "$1" ] || die "set_mirror: page must be non-empty"
    [ -n "$2" ] || die "set_mirror: width must be non-empty"
    [ -n "$3" ] || die "set_mirror: mode must be non-empty"
    [ -n "$4" ] || die "set_mirror: mirror must be non-empty"
    local key="$1|$2"
    SW_MIRRORS["$key"]="$4"
    SW_MODES["$key"]="$3"
}

mirror_for() {
    [ $# -eq 2 ] || die "mirror_for: expected 2 args, got $#"
    local page=$1 w=$2 key="$page|$w"
    [ -n "${SW_MIRRORS[$key]+x}" ] || die "mirror_for: no mirror stored for '$key'"
    printf '%s' "${SW_MIRRORS[$key]}"
}

green_leg() {
    [ $# -eq 2 ] || die "green_leg: expected 2 args, got $#"
    local page=$1 w=$2 key="$page|$w"
    [ -n "${SW_GREEN[$key]+x}" ] || return 1
    [ -n "${SW_MIRRORS[$key]+x}" ] || die "green_leg: SW_GREEN for '$key' is set without a mirror"
    return 0
}

in_wearers() {
    [ $# -eq 1 ] || die "in_wearers: expected 1 arg, got $#"
    local page=$1 p
    for p in "${SWITCH_WEARERS[@]+"${SWITCH_WEARERS[@]}"}"; do
        [ "$p" = "$page" ] && return 0
    done
    return 1
}

lines_of() {
    [ $# -eq 2 ] || die "lines_of: expected 2 args, got $#"
    printf '%s\n' "$1" | grep -F "OK: $2 " || true
}

box_line() {
    [ $# -eq 3 ] || die "box_line: expected 3 args, got $#"
    printf '%s\n' "$1" | grep -F "OK: $2 $3 " || true
}

last_mirror_line() {
    [ $# -eq 1 ] || die "last_mirror_line: expected 1 arg, got $#"
    printf '%s\n' "$1" | tail -n 1
}

has_box_lines() {
    [ $# -eq 1 ] || die "has_box_lines: expected 1 arg, got $#"
    local mirror=$1 family lines
    for family in "${FAMILIES[@]+"${FAMILIES[@]}"}"; do
        lines="$(lines_of "$mirror" "$family")"
        if [ -n "$lines" ]; then return 0; fi
    done
    return 1
}

assert_widths() {
    (( PHONE_W > 0 && PHONE_W < STACK_W && STACK_W < ROW_W && ROW_W < DESK_W )) || {
        echo "check-live: invalid width ladder - need 0 < $PHONE_W < $STACK_W < $ROW_W < $DESK_W" >&2
        exit 1
    }
}

# a hermetic suite never logs CORS / Uncaught / SyntaxError - such a line is a check escaping its stub
assert_clean_console() {
    [ $# -eq 2 ] || die "assert_clean_console: expected 2 args, got $#"
    if grep -Eq "$CONSOLE_WOUND" "$1"; then
        report "$2: the page logged an error"
        grep -E "$CONSOLE_WOUND" "$1" >&2
    fi
}

# assert_sanity <mirror> <label> <rooms> - a mirror that exists, ran, and carries no FAIL line and no SKIP.
assert_sanity() {
    [ $# -eq 3 ] || die "assert_sanity: expected 3 args, got $#"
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
    [ $# -eq 3 ] || die "assert_width: expected 3 args, got $#"
    local token
    token="$(grep -oE "$VIEWPORT_TOKEN" <<<"$1" | head -1 || true)"
    [ -n "$token" ] || { report "$2: no viewport token in the mirror - the width branch never ran"; return; }
    if [[ "$token" == *" $3" ]]; then echo "check-live: $2 - $token"
    else report "$2: the mirror says '$token' but this leg is $3"; fi
}

# the page suites end on an exact verdict: a FAIL verdict means a check above failed; no verdict line at all means a check threw on the way
assert_verdict() {
    [ $# -eq 2 ] || die "assert_verdict: expected 2 args, got $#"
    grep -qx "$PASS_VERDICT" <<<"$1" && return
    if grep -q "$FAIL_LINE" <<<"$1"; then report "$2: the suite is red - the FAIL lines above are the wound"
    else report "$2: the suite never reached its last line - a check threw"; fi
}

assert_wall_banner() {
    [ $# -eq 2 ] || die "assert_wall_banner: expected 2 args, got $#"
    if [[ "$(head -1 <<<"$1")" == "OK   button wall — "* ]]; then return; fi
    report "$2: the banner is not the OK one (expected the 'OK   button wall — N checks' banner)"
}

run_leg() {
    [ $# -eq 1 ] || die "run_leg: expected 1 arg, got $#"
    local page file rooms w h mode label artifact mirror before
    IFS='|' read -r page file rooms w h mode <<<"$1"
    if [ -z "$page" ] || [ -z "$file" ] || [ -z "$rooms" ] || [ -z "$w" ] || [ -z "$h" ] || [ -z "$mode" ]; then
        die "run_leg: malformed page|width row '$1'"
    fi
    label="$page @ ${mode} ${w}px"
    artifact="$work/$page-$mode-$w.html"
    before=$fail
    dump "file://$public/$file" "$w" "$h" > "$artifact" 2> "$artifact.log"
    assert_clean_console "$artifact.log" "$label"
    # only the extracted mirror is inspected - the pages' own inline scripts contain the literal "FAIL "
    mirror="$(sanity_of "$artifact")" || { report "$label: no #sanity mirror rendered - the page or its suite drifted"; return; }
    set_mirror "$page" "$w" "$mode" "$mirror"
    assert_sanity "$mirror" "$label" "$rooms"
    assert_width "$mirror" "$label" "$mode"
    if [ "$page" = "$WALL_PAGE" ]; then assert_wall_banner "$mirror" "$label"; else assert_verdict "$mirror" "$label"; fi
    if (( fail == before )); then SW_GREEN["$page|$w"]=1; fi
}

# the green line is DERIVED from PAGES - a hand-kept copy of the page list here used to lag behind the rows
green_line() {
    local row page rooms line=""
    for row in "${PAGES[@]}"; do
        IFS='|' read -r page _ rooms <<<"$row"
        line="${line:+$line · }$page ($rooms)"
    done
    echo "check-live: all green — $line — ${#WIDTHS[@]} widths${lint_skip}"
}

validate_switch_wearers() {
    local page row p
    declare -A known=()
    for row in "${PAGES[@]+"${PAGES[@]}"}"; do
        IFS='|' read -r p _ _ <<<"$row"
        known["$p"]=1
    done
    for page in "${SWITCH_WEARERS[@]+"${SWITCH_WEARERS[@]}"}"; do
        [ -n "${known[$page]+x}" ] || report "SWITCH_WEARERS: '$page' is not a PAGES row — the wearer list must match the page rows exactly"
    done
}

guard_new_wearers() {
    local key page w mode mirror
    for key in "${!SW_MIRRORS[@]}"; do
        IFS='|' read -r page w <<<"$key"
        green_leg "$page" "$w" || continue
        mirror="${SW_MIRRORS[$key]}"
        [ -n "${SW_MODES[$key]+x}" ] || die "guard_new_wearers: SW_MODES entry missing for '$key'"
        mode="${SW_MODES[$key]}"
        if has_box_lines "$mirror" && ! in_wearers "$page"; then
            report "$page @ $mode ${w}px: new switch wearer appeared — add it to SWITCH_WEARERS in this same change"
        fi
    done
}

wearers_joined() {
    local out="" page
    for page in "${CV_PAGES[@]+"${CV_PAGES[@]}"}"; do out="${out:+$out · }$page"; done
    printf '%s' "$out"
}

green_wearers_at() {
    [ $# -eq 1 ] || die "green_wearers_at: expected 1 arg, got $#"
    local w=$1 page
    CV_PAGES=()
    for page in "${SWITCH_WEARERS[@]+"${SWITCH_WEARERS[@]}"}"; do
        if green_leg "$page" "$w"; then CV_PAGES+=("$page"); fi
    done
}

cell_missing() {
    [ $# -eq 4 ] || die "cell_missing: expected 4 args, got $#"
    local family=$1 rooms=$2 page=$3 mirror=$4
    report "$page @ $CV_MODE ${CV_W}px: $family absent ($rooms) — the suite's tail rewrote itself (last mirror line: '$(last_mirror_line "$mirror")')"
}

all_equal() {
    [ $# -ge 1 ] || die "all_equal: expected at least 1 line, got 0"
    local first=$1 line
    for line in "${@:2}"; do
        if [ "$line" != "$first" ]; then return 1; fi
    done
    return 0
}

cell_drift() {
    local family=$1 room=$2
    shift 2
    [ $# -ge 1 ] || die "cell_drift: expected at least one line, got 0"
    local -a lines=("$@")
    [ "${#lines[@]}" -eq "${#CV_PAGES[@]}" ] || die "cell_drift: expected ${#CV_PAGES[@]} line(s) to match the wearers, got ${#lines[@]}"
    local pairs=""
    for i in "${!lines[@]}"; do pairs="${pairs:+$pairs · }${CV_PAGES[$i]}: ${lines[$i]}"; done
    report "$(wearers_joined) @ $CV_MODE ${CV_W}px: $family $room drifted across wearers — $pairs"
}

missing_rooms_for() {
    [ $# -eq 2 ] || die "missing_rooms_for: expected 2 args, got $#"
    local family=$1 mirror=$2 room line miss=""
    for room in "${SW_ROOMS[@]+"${SW_ROOMS[@]}"}"; do
        line="$(box_line "$mirror" "$family" "$room")"
        if [ -z "$line" ]; then miss="${miss:+$miss $room}$room"; fi
    done
    printf '%s' "$miss"
}

compare_family() {
    [ $# -eq 1 ] || die "compare_family: expected 1 arg, got $#"
    local family=$1 room
    for room in "${SW_ROOMS[@]+"${SW_ROOMS[@]}"}"; do
        local -a lines=()
        for page in "${CV_PAGES[@]+"${CV_PAGES[@]}"}"; do
            lines+=("$(box_line "$(mirror_for "$page" "$CV_W")" "$family" "$room")")
        done
        if ! all_equal "${lines[@]+"${lines[@]}"}"; then cell_drift "$family" "$room" "${lines[@]+"${lines[@]}"}"; fi
    done
}

check_family() {
    [ $# -eq 1 ] || die "check_family: expected 1 arg, got $#"
    local family=$1 page miss any=0 mirror
    for page in "${CV_PAGES[@]+"${CV_PAGES[@]}"}"; do
        mirror="$(mirror_for "$page" "$CV_W")"
        miss="$(missing_rooms_for "$family" "$mirror")"
        if [ -n "$miss" ]; then any=1; cell_missing "$family" "$miss" "$page" "$mirror"; fi
    done
    if [ "$any" -eq 0 ]; then compare_family "$family"; fi
}

compare_width() {
    [ $# -eq 2 ] || die "compare_width: expected 2 args, got $#"
    [[ "$1" =~ ^[0-9]+$ ]] || die "compare_width: width '$1' is not numeric"
    [ "$2" = "$MODE_DESKTOP" ] || [ "$2" = "$MODE_PHONE" ] || die "compare_width: mode '$2' is neither '$MODE_DESKTOP' nor '$MODE_PHONE'"
    CV_W="$1"
    CV_MODE="$2"
    green_wearers_at "$1"
    if [ "${#CV_PAGES[@]}" -ne "${#SWITCH_WEARERS[@]}" ]; then return 0; fi
    for family in "${FAMILIES[@]+"${FAMILIES[@]}"}"; do check_family "$family"; done
}

post_pass() {
    [ "${#SWITCH_WEARERS[@]}" -gt 0 ] || die "SWITCH_WEARERS is empty - the wearer list must name at least one wearer"
    [ "${#SW_ROOMS[@]}" -gt 0 ] || die "SW_ROOMS is empty - the room comparison cannot pass vacuously"
    [ "${#FAMILIES[@]}" -gt 0 ] || die "FAMILIES is empty - the cell check cannot pass vacuously"
    validate_switch_wearers
    guard_new_wearers
    local row w mode
    for row in "${WIDTHS[@]+"${WIDTHS[@]}"}"; do
        IFS='|' read -r w _ mode <<<"$row"
        compare_width "$w" "$mode"
    done
    return 0
}

post_green_line() {
    local line="" page
    for page in "${SWITCH_WEARERS[@]+"${SWITCH_WEARERS[@]}"}"; do line="${line:+$line ≡ }$page"; done
    echo "check-live: switch box lines: $line — ${#WIDTHS[@]} widths × ${#SW_ROOMS[@]} rooms, byte-identical"
}

canned_green() {
    cat <<CANNED_GREEN
$CANNED_VIEWPORT
OK: switch box light $CANNED_SWITCH_BOX
OK: ideas seat box light $CANNED_SEAT_BOX
OK: switch box dark $CANNED_SWITCH_BOX
OK: ideas seat box dark $CANNED_SEAT_BOX
$PASS_VERDICT
CANNED_GREEN
}

fixture_drift()   { canned_green | sed "/OK: switch box ${DRIFT_FIXTURE_ROOM}/ s/width\":${CANNED_SWITCH_BOX_WIDTH}/width\":${DRIFTED_SWITCH_BOX_WIDTH}/"; }
fixture_missing() { canned_green | grep -vF "OK: ideas seat box ${MISSING_FIXTURE_ROOM} "; }
fixture_double()  { canned_green | grep -vE "OK: ($(families_pattern)) "; }

families_pattern() {
    [ "${#FAMILIES[@]}" -gt 0 ] || die "families_pattern: FAMILIES is empty - the pattern cannot be built"
    local pattern="" f
    for f in "${FAMILIES[@]+"${FAMILIES[@]}"}"; do pattern="${pattern:+$pattern|}$f"; done
    printf '%s' "$pattern"
}

fixture_leg() {
    [ $# -eq 2 ] || die "fixture_leg: expected 2 args, got $#"
    local fixture=$1 page=$2 body=
    in_wearers "$page" || die "fixture_leg: '$page' is not a SWITCH_WEARERS entry"
    SELFTEST_GREEN=1
    body="$(canned_green)"
    case "$fixture" in
        green) ;;
        drift)
            if [ "$page" = "$DRIFT_FIXTURE_PAGE" ]; then body="$(fixture_drift)"; fi
            ;;
        missing)
            if [ "$page" = "$MISSING_FIXTURE_PAGE" ]; then body="$(fixture_missing)"; fi
            ;;
        double)
            if [ "$page" = "$DOUBLE_FIXTURE_PAGE" ]; then body="$(fixture_double)"; SELFTEST_GREEN=0; fi
            ;;
        *) die "fixture_leg: unknown fixture '$fixture' (expected ${FIXTURES[*]})" ;;
    esac
    SELFTEST_BODY="$body"
}

setup_fixture() {
    [ $# -eq 1 ] || die "setup_fixture: expected 1 arg, got $#"
    [ "${#SWITCH_WEARERS[@]}" -gt 0 ] || die "setup_fixture: SWITCH_WEARERS is empty - the fixture cannot be staged"
    local fixture=$1 row w mode page
    SW_MIRRORS=(); SW_MODES=(); SW_GREEN=()
    for row in "${WIDTHS[@]+"${WIDTHS[@]}"}"; do
        IFS='|' read -r w _ mode <<<"$row"
        if [ -z "$w" ] || [ -z "$mode" ]; then die "setup_fixture: malformed WIDTHS row '$row'"; fi
        for page in "${SWITCH_WEARERS[@]+"${SWITCH_WEARERS[@]}"}"; do
            fixture_leg "$fixture" "$page"
            set_mirror "$page" "$w" "$mode" "$SELFTEST_BODY"
            if [ "$SELFTEST_GREEN" = 1 ]; then SW_GREEN["$page|$w"]=1; fi
        done
    done
}

substring_ok() {
    [ $# -eq 2 ] || die "substring_ok: expected 2 args, got $#"
    local substring=$1 wounds=$2
    if [ -z "$substring" ]; then return 0; fi
    grep -qF -- "$substring" <<<"$wounds"
}

check_case_fail() {
    [ $# -eq 3 ] || die "check_case_fail: expected 3 args, got $#"
    echo "check-live: self-test red - $1: $2" >&2
    printf '%s\n' "$3" | sed 's/^/    /' >&2
}

check_case() {
    [ $# -eq 4 ] || die "check_case: expected 4 args, got $#"
    local name=$1 expected=$2 substring=$3 wounds=$4
    [[ "$expected" =~ ^[0-9]+$ ]] || die "check_case: expected wound count must be numeric, got '$expected'"
    local count
    count="$(printf '%s\n' "$wounds" | grep -c . || true)"
    if [ "$count" -ne "$expected" ]; then check_case_fail "$name" "expected $expected wound(s), got $count" "$wounds"; return 1; fi
    if ! substring_ok "$substring" "$wounds"; then check_case_fail "$name" "missing expected wound text '$substring'" "$wounds"; return 1; fi
    echo "check-live: self-test - $name: $count wound(s) (expected $expected)"
    return 0
}

selftest_expect() {
    [ $# -eq 1 ] || die "selftest_expect: expected 1 arg, got $#"
    [[ "$1" =~ ^[a-z]+\|[0-9]+(\|[^|]*)?$ ]] || die "selftest_expect: spec must be <fixture>|<expected>[|<substring>], got '$1'"
    local fixture expected substring
    IFS='|' read -r fixture expected substring <<<"$1"
    setup_fixture "$fixture"
    check_case "$fixture" "$expected" "$substring" "$(post_pass 2>&1 >/dev/null)"
}

selftest_names() {
    local name out=""
    for spec in "${SELFTEST_CASES[@]+"${SELFTEST_CASES[@]}"}"; do
        name="${spec%%|*}"
        out="${out:+$out / }$name"
    done
    printf '%s' "${out:+$out / }lint"
}

selftest_case_count() {
    echo "$(( ${#SELFTEST_CASES[@]} + LINT_CASE_COUNT ))"
}

selftest_verdict() {
    [ $# -eq 1 ] || die "selftest_verdict: expected 1 arg (real | simulated), got $#"
    [[ "$SELFTEST_RED" =~ ^[01]$ ]] || die "selftest_verdict: SELFTEST_RED must be 0 or 1, got '$SELFTEST_RED'"
    local mode=$1
    if (( lint_failed )); then echo "check-live: $LINT_FINDINGS_LINE" >&2; return 1; fi
    case "$mode" in
        real)
            if [ "$SELFTEST_RED" = "1" ]; then return 1; fi
            ;;
        simulated) ;;
        *) die "selftest_verdict: unknown mode '$mode' (expected real | simulated)" ;;
    esac
    echo "check-live: self-test green — $(selftest_case_count) cases ($(selftest_names))${lint_skip}"
    return 0
}

lint_case_subshell() {
    setup_fixture green
    post_pass
    lint_failed=1
    lint_skip=""
    SELFTEST_RED=0
    selftest_verdict "simulated"
}

lint_case_capture() {
    local out rc=0
    out="$(lint_case_subshell 2>&1)" || rc=$?
    LINT_CASE_OUT="$out"
    LINT_CASE_RC="$rc"
}

selftest_lint_case() {
    lint_case_capture
    if ! grep -qF -- "$LINT_FINDINGS_LINE" <<<"$LINT_CASE_OUT"; then
        echo "check-live: self-test red - lint: no findings line in captured output" >&2
        return 1
    fi
    if grep -qF "self-test green" <<<"$LINT_CASE_OUT"; then
        echo "check-live: self-test red - lint: green line leaked in captured output" >&2
        return 1
    fi
    if [ "$LINT_CASE_RC" -eq 0 ]; then
        echo "check-live: self-test red - lint: expected nonzero exit, got 0" >&2
        return 1
    fi
    echo "check-live: self-test - lint: lint wound path proven (findings line · no green line · nonzero exit)"
    return 0
}

selftest_run() {
    [ "${#SELFTEST_CASES[@]}" -gt 0 ] || die "selftest_run: SELFTEST_CASES is empty - the self-test cannot pass vacuously"
    local failures=0 lint_failures=0 spec
    for spec in "${SELFTEST_CASES[@]+"${SELFTEST_CASES[@]}"}"; do
        selftest_expect "$spec" || failures=$((failures + 1))
    done
    selftest_lint_case || lint_failures=$((lint_failures + 1))
    if [ "$failures" -gt 0 ]; then echo "check-live: self-test red — see above" >&2; fi
    if [ "$failures" -gt 0 ] || [ "$lint_failures" -gt 0 ]; then SELFTEST_RED=1; fi
    selftest_verdict "real"
}

assert_widths
if [ "$selftest" = "1" ]; then
    selftest_rc=0
    selftest_run || selftest_rc=$?
    exit "$selftest_rc"
fi
for page in "${PAGES[@]}"; do
    for width in "${WIDTHS[@]}"; do run_leg "$page|$width"; done
done
post_pass

if (( fail )); then
    if (( lint_failed )); then echo "check-live: $LINT_FINDINGS_LINE" >&2; fi
    echo "check-live: FAILED — red legs above (each 'FAIL - <page> @ <mode> <width>px' line names its wound)" >&2
    exit 1
fi
green_line
post_green_line
