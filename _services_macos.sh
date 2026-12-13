#!/usr/bin/env bash
# macOS service glue for the installer — launchd owns every process; restart and prove the new build is serving.

set -Eeuo pipefail

HEALTH_WAIT_TIMEOUT_SECS=30
HEALTH_REQUEST_TIMEOUT_SECS=5
LEGACY_STOP_POLL_COUNT=20
LEGACY_STOP_POLL_SECS=0.5
LEGACY_STOP_FINAL_GRACE_SECS=1
API_STDERR_TAIL_LINES=60
API_STDOUT_TAIL_LINES=20

API_PORT="${OPENLOOP_API_PORT:-54321}"
API_BIN="$HOME/.local/bin/openloop-api"
WORKER_BIN="$HOME/.local/bin/openloop"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
API_LABEL="openloop.api"
API_PLIST="$LAUNCH_AGENTS_DIR/$API_LABEL.plist"
LAUNCHCTL="/bin/launchctl"
DOMAIN="gui/$(id -u)"
CONFIG_DRIFT_DIFF_LINES=60
RESTART_WAIT_POLL_COUNT=24
RESTART_WAIT_POLL_SECS=0.25

. "$(dirname "${BASH_SOURCE[0]}")/_log.sh"

INSTALL_STEP="startup"
LAST_HEALTH_BODY=""
WORKER_RESTART_FAILED=()
WORKER_VERIFY_FAILED=()

trap 'on_install_exit' EXIT

# Capture launchctl's output in the install log, preserve its exit code, pass stdout through.
launchctl_run() {
    local out rc
    out="$("$LAUNCHCTL" "$@" 2>&1)" && rc=0 || rc=$?
    if [[ -n "$out" ]]; then
        ilog_file "$(ilog_timestamp) \$ launchctl $*"
        ilog_file "$out"
    fi
    [[ -n "$out" ]] && printf '%s\n' "$out"
    return "$rc"
}

launchctl_pid() {
    local label="$1"
    "$LAUNCHCTL" print "$DOMAIN/$label" 2>/dev/null \
        | sed -n 's/^[[:space:]]*pid = \([0-9]*\).*/\1/p' \
        | head -n 1
}

launchctl_loaded() {
    local label="$1"
    "$LAUNCHCTL" print "$DOMAIN/$label" >/dev/null 2>&1
}

# Fallback XML parsing without PlistBuddy: one tag per line (`tr '>' '\n'`) so
# single-line and multi-line plists parse identically.
plist_xml_tags() {
    tr '>' '\n' < "$1" 2>/dev/null || true
}

plist_bool() {
    local plist="$1" key="$2"
    [[ -f "$plist" ]] || { echo false; return 0; }
    if [[ -x /usr/libexec/PlistBuddy ]]; then
        /usr/libexec/PlistBuddy -c "Print :$key" "$plist" 2>/dev/null || echo false
    else
        plist_xml_tags "$plist" | awk -v k="$key" '
            { sub(/^[[:space:]]+/, "") }
            $0 == "<key" { getline; sub(/^[[:space:]]+/, ""); want = ($0 ~("^" k "</key")); next }
            want && /^<true\// { print "true"; found=1; exit }
            END { if (!found) print "false" }
        '
    fi
}

plist_string() {
    local plist="$1" key="$2"
    [[ -f "$plist" ]] || return 0
    if [[ -x /usr/libexec/PlistBuddy ]]; then
        /usr/libexec/PlistBuddy -c "Print :$key" "$plist" 2>/dev/null || true
    else
        plist_xml_tags "$plist" | awk -v k="$key" '
            { sub(/^[[:space:]]+/, "") }
            $0 == "<key" { getline; sub(/^[[:space:]]+/, ""); want = ($0 ~("^" k "</key")); next }
            want && $0 == "<string" { getline; sub(/^[[:space:]]+/, ""); sub(/<\/string.*$/, ""); print; exit }
        '
    fi
}

# ProgramArguments, one item per line.
plist_program_arguments() {
    local plist="$1"
    [[ -f "$plist" ]] || return 0
    if [[ -x /usr/libexec/PlistBuddy ]]; then
        /usr/libexec/PlistBuddy -c "Print :ProgramArguments" "$plist" 2>/dev/null \
            | awk '/^Array \{/ { on=1; next } on && /^\}/ { exit } on { sub(/^[[:space:]]*/, ""); print }' || true
    else
        plist_xml_tags "$plist" | awk '
            { sub(/^[[:space:]]+/, "") }
            $0 == "<key" { getline; sub(/^[[:space:]]+/, ""); on = ($0 ~ "^ProgramArguments</key"); next }
            on && $0 == "<string" { getline; sub(/^[[:space:]]+/, ""); sub(/<\/string.*$/, ""); print; next }
            on && /^<\/array/ { exit }
        '
    fi
}

# The value for a flag in ProgramArguments — supports `--flag value`,
# `--flag=value`, and optional short form (`-H` / `-p` / `-b`).
plist_argument_value() {
    local plist="$1" long_flag="$2" short_flag="${3:-}"
    plist_program_arguments "$plist" | awk -v lf="$long_flag" -v sf="$short_flag" '
        $0 == lf || (sf != "" && $0 == sf) {
            if (getline > 0) { print; exit }
        }
        index($0, lf "=") == 1 {
            print substr($0, length(lf) + 2); exit
        }
        sf != "" && index($0, sf "=") == 1 {
            print substr($0, length(sf) + 2); exit
        }
    '
}

# Split Vapor's `--bind` (`host:port`, `[ipv6]:port`, or `:port`) into host / port.
split_bind_host() {
    local bind="$1"
    if [[ "$bind" == \[*\]:* ]]; then
        local inner="${bind#\[}"
        printf '%s' "${inner%%\]:*}"
    elif [[ "$bind" == *:* ]]; then
        printf '%s' "${bind%:*}"
    else
        printf '%s' "$bind"
    fi
}

split_bind_port() {
    local bind="$1"
    if [[ "$bind" == \[*\]:* ]]; then
        printf '%s' "${bind##*\]:}"
    elif [[ "$bind" == *:* ]]; then
        printf '%s' "${bind##*:}"
    fi
}

# The api's own plist is the source of truth for where it listens and where it
# logs: openloop never rewrites an existing plist, so a custom --hostname (e.g.
# a tailscale IP) or custom log paths are NOT defaults and must not be checked
# at the default address. 0.0.0.0 / :: / missing mean "every address" — probe
# the loopback one.
api_config_port() {
    local port bind
    port="$(plist_argument_value "$API_PLIST" --port -p || true)"
    if [[ -z "$port" ]]; then
        bind="$(plist_argument_value "$API_PLIST" --bind -b || true)"
        [[ -n "$bind" ]] && port="$(split_bind_port "$bind")"
    fi
    printf '%s' "${port:-$API_PORT}"
}

api_config_host() {
    local host bind
    host="$(plist_argument_value "$API_PLIST" --hostname -H || true)"
    if [[ -z "$host" ]]; then
        bind="$(plist_argument_value "$API_PLIST" --bind -b || true)"
        [[ -n "$bind" ]] && host="$(split_bind_host "$bind")"
    fi
    case "$host" in
        ""|"0.0.0.0"|"::") echo "127.0.0.1" ;;
        *) echo "$host" ;;
    esac
}

api_config_stdout_log() {
    local path
    path="$(plist_string "$API_PLIST" StandardOutPath)"
    printf '%s' "${path:-$HOME/.local/state/openloop/api-stdout.log}"
}

api_config_stderr_log() {
    local path
    path="$(plist_string "$API_PLIST" StandardErrorPath)"
    printf '%s' "${path:-$HOME/.local/state/openloop/api-stderr.log}"
}

worker_enabled() {
    local plist="$1"
    [[ -f "$plist" ]] || return 1
    [[ "$(plist_bool "$plist" RunAtLoad)" == "true" \
        && "$(plist_bool "$plist" KeepAlive)" == "true" ]]
}

# Can we trust this plist at all? A plist that cannot be parsed is NOT provably
# disabled — never act on it (e.g. stop a worker); the caller must decide loudly.
plist_readable() {
    local plist="$1"
    if [[ -x /usr/libexec/PlistBuddy ]]; then
        /usr/libexec/PlistBuddy -c "Print :Label" "$plist" >/dev/null 2>&1
    else
        grep -q '<plist' "$plist" 2>/dev/null && grep -q '</plist>' "$plist" 2>/dev/null
    fi
}

require_launchd() {
    INSTALL_STEP="launchd"
    [[ -x "$LAUNCHCTL" ]] \
        || ifail "launchd" "FAIL: launchd — launchctl not found at $LAUNCHCTL"
    if ! launchctl_run print "$DOMAIN" >/dev/null 2>&1; then
        ifail "launchd" "FAIL: launchd — cannot talk to domain $DOMAIN"
    fi
}

worker_working_dir() {
    plist_string "$1" WorkingDirectory
}

# launchd opens StandardOutPath/StandardErrorPath BEFORE the worker binary runs; a missing
# .openloop folder makes the log files unwritable — and launchd silently drops the output
# (unlike systemd's status=209 failure). Create it up front for every enabled worker.
ensure_worker_folders() {
    INSTALL_STEP="ensure .openloop folders"
    ilog_detail "=== ensuring .openloop folders for enabled workers ==="
    local plist label working_dir
    shopt -s nullglob
    for plist in "$LAUNCH_AGENTS_DIR"/openloop.worker.*.plist; do
        label="$(basename "$plist" .plist)"
        if ! worker_enabled "$plist"; then
            if ! plist_readable "$plist"; then
                ilog_detail "WARNING: $label plist is unreadable — skipping folder check"
            else
                ilog_detail "$label: disabled — skipping folder check"
            fi
            continue
        fi
        working_dir="$(worker_working_dir "$plist")"
        if [[ -z "$working_dir" || ! -d "$working_dir" ]]; then
            ilog_detail "WARNING: $label points at '${working_dir:-<unknown>}' — no project folder there; skipping"
            continue
        fi
        if [[ ! -d "$working_dir/.openloop" ]]; then
            ilog_detail "creating $label's .openloop folder at $working_dir/.openloop"
            mkdir -p "$working_dir/.openloop" 2>/dev/null \
                || ilog_detail "WARNING: could not create $working_dir/.openloop"
        elif [[ ! -w "$working_dir/.openloop" ]]; then
            ilog_detail "ERROR: $label's .openloop folder at $working_dir/.openloop is not writable"
        else
            ilog_detail "$label: .openloop folder present and writable"
        fi
    done
    shopt -u nullglob
}

# openloop NEVER rewrites an existing service file — it is the user's config.
# Compare an on-disk plist against what openloop would write for a fresh file;
# record a warning + diff in the log when they differ, never override. Canonicalizes via
# `plutil` when raw XML differs so key-reordering from PropertyListSerialization
# (e.g. after toggling Disable/Start) does not trigger false-positive warnings.
warn_if_plist_drifts() {
    local plist="$1" expected="$2" kind="$3"
    local actual cmp_expected cmp_actual
    actual="$(cat "$plist" 2>/dev/null || true)"
    if [[ "$actual" == "$expected" ]]; then
        return 0
    fi
    cmp_expected="$expected"
    cmp_actual="$actual"
    if [[ -x /usr/bin/plutil ]]; then
        local tmp canon_expected canon_actual
        tmp="$(mktemp 2>/dev/null || true)"
        if [[ -n "$tmp" ]]; then
            printf '%s\n' "$expected" > "$tmp"
            canon_expected="$(/usr/bin/plutil -convert xml1 -o - "$tmp" 2>/dev/null || true)"
            rm -f "$tmp"
            canon_actual="$(/usr/bin/plutil -convert xml1 -o - "$plist" 2>/dev/null || true)"
            if [[ -n "$canon_expected" && -n "$canon_actual" ]]; then
                if [[ "$canon_actual" == "$canon_expected" ]]; then
                    return 0
                fi
                cmp_expected="$canon_expected"
                cmp_actual="$canon_actual"
            fi
        fi
    fi
    ilog_detail "WARNING: $plist differs from what openloop writes for a fresh $kind."
    ilog_detail "         Keeping YOUR file — openloop does not override existing service configs."
    if command -v diff >/dev/null 2>&1; then
        ilog_detail "         Diff (- fresh default, + your file):"
        diff -u -L "fresh default" -L "$plist" <(printf '%s\n' "$cmp_expected") <(printf '%s\n' "$cmp_actual") 2>&1 \
            | head -n "$CONFIG_DRIFT_DIFF_LINES" | ILOG_FILE_ONLY=1 ilog_raw || true
    fi
}

report_api_plist_drift() {
    [[ -f "$API_PLIST" ]] || return 0
    local expected
    expected="$("$API_BIN" register --print-service 2>/dev/null || true)"
    if [[ -z "$expected" ]]; then
        ilog_detail "WARNING: could not print the default api plist ($API_BIN register --print-service) — skipping the drift check"
        return 0
    fi
    warn_if_plist_drifts "$API_PLIST" "$expected" "api install"
}

report_worker_plists_drift() {
    INSTALL_STEP="check worker plists"
    [[ -x "$WORKER_BIN" ]] || return 0
    local plist label working_dir expected
    shopt -s nullglob
    for plist in "$LAUNCH_AGENTS_DIR"/openloop.worker.*.plist; do
        label="$(basename "$plist" .plist)"
        if ! plist_readable "$plist"; then
            ilog_detail "WARNING: $plist is unreadable — cannot compare against default worker config (not overriding)"
            continue
        fi
        working_dir="$(worker_working_dir "$plist")"
        if [[ -z "$working_dir" ]]; then
            ilog_detail "WARNING: $plist has no WorkingDirectory — cannot compare against default worker config (not overriding)"
            continue
        fi
        if [[ ! -d "$working_dir" ]]; then
            ilog_detail "WARNING: $plist points at '$working_dir' — directory does not exist; skipping drift check"
            continue
        fi
        if [[ "$(plist_bool "$plist" RunAtLoad)" == "false" \
            && "$(plist_bool "$plist" KeepAlive)" == "false" ]]; then
            expected="$(CDPATH= cd -- "$working_dir" 2>/dev/null && "$WORKER_BIN" --print-service --disabled 2>/dev/null || true)"
        else
            expected="$(CDPATH= cd -- "$working_dir" 2>/dev/null && "$WORKER_BIN" --print-service 2>/dev/null || true)"
        fi
        if [[ -z "$expected" ]]; then
            ilog_detail "WARNING: could not print default config for $label — skipping drift check"
            continue
        fi
        warn_if_plist_drifts "$plist" "$expected" "worker"
    done
    shopt -u nullglob
}

register_api() {
    INSTALL_STEP="register api plist"
    [[ -x "$API_BIN" ]] || ifail "$API_LABEL" "FAIL: $API_LABEL — binary not found at $API_BIN"

    report_api_plist_drift

    ilog_detail "registering $API_LABEL -> $API_BIN (creates the plist only when missing)"
    local out rc
    out="$("$API_BIN" register 2>&1)" && rc=0 || rc=$?
    [[ -z "$out" ]] || ILOG_FILE_ONLY=1 ilog_raw "$out"
    if ((rc != 0)); then
        ifail "$API_LABEL" "FAIL: $API_LABEL — register failed (exit $rc)"
    fi

    [[ -f "$API_PLIST" ]] \
        || ifail "$API_LABEL" "FAIL: $API_LABEL — plist not written ($API_PLIST)"

    # On macOS the plist itself is the enable record — RunAtLoad && KeepAlive must both be true.
    if [[ "$(plist_bool "$API_PLIST" RunAtLoad)" != "true" \
        || "$(plist_bool "$API_PLIST" KeepAlive)" != "true" ]]; then
        ifail "$API_LABEL" "FAIL: $API_LABEL — not enabled at boot (RunAtLoad/KeepAlive)"
    fi

    ilog_detail "api plist present and enabled: $API_LABEL"
}

# Old installer's kill-and-spawn could leave an api no manager owns — clear the deck before registering.
stop_legacy_api() {
    INSTALL_STEP="stop unmanaged api"
    command -v pgrep >/dev/null 2>&1 || return 0
    command -v kill >/dev/null 2>&1 || return 0

    local managed_pid pids p
    managed_pid="$(launchctl_pid "$API_LABEL" || true)"
    pids=""
    while read -r p; do
        [[ -n "$p" ]] || continue
        [[ "$p" == "$managed_pid" ]] && continue
        pids+="$p "
    done < <(pgrep -u "$(id -u)" -x openloop-api 2>/dev/null || true)
    if [[ -z "$pids" ]]; then
        ilog_detail "no unmanaged api processes found (managed copy is the only one)"
        return 0
    fi

    ilog_detail "stopping unmanaged api process(es) left by a previous install: $pids"
    kill $pids 2>/dev/null || true

    local i
    for i in $(seq 1 "$LEGACY_STOP_POLL_COUNT"); do
        pgrep -u "$(id -u)" -x openloop-api >/dev/null 2>&1 || return 0
        sleep "$LEGACY_STOP_POLL_SECS"
    done

    pids="$(pgrep -u "$(id -u)" -x openloop-api 2>/dev/null | tr '\n' ' ' || true)"
    if [[ -n "$pids" ]]; then
        ilog_detail "SIGTERM was ignored — sending SIGKILL to $pids"
        kill -9 $pids 2>/dev/null || true
        sleep "$LEGACY_STOP_FINAL_GRACE_SECS"
    fi
    pids="$(pgrep -u "$(id -u)" -x openloop-api 2>/dev/null | tr '\n' ' ' || true)"
    if [[ -n "$pids" ]]; then
        ifail "$API_LABEL" "FAIL: $API_LABEL — unmanaged api process still running (pids: ${pids% })"
    fi
}

# launchd does NOT re-read a plist on `kickstart -k`: the job keeps the config it
# had when it was first loaded, and on Apple Silicon a binary swapped under a
# loaded job leaves a stale managed-LWCR/cdhash that gets the next spawn killed
# (OS_REASON_CODESIGNING, exit -9). bootout + bootstrap reloads the on-disk
# plist — the user's file, untouched — and refreshes launchd's job record.
restart_api() {
    INSTALL_STEP="restart api"
    ilog_detail "restarting $API_LABEL (bootout + bootstrap — reloads $API_PLIST as-is)"
    if ! restart_launchd_job "$API_LABEL" "$API_PLIST"; then
        launchctl_run print "$DOMAIN/$API_LABEL" >/dev/null 2>&1 || true
        ifail "$API_LABEL" "FAIL: $API_LABEL — failed to restart"
    fi
}

# One bounce: bootout ("not loaded" is fine — first install), wait until launchd
# fully drops the job, ensure enabled in launchd's overrides DB, bootstrap the
# plist fresh, wait for the new pid. Returns non-zero when the job did not come back.
restart_launchd_job() {
    local label="$1" plist="$2" pid i
    launchctl_run bootout "$DOMAIN/$label" >/dev/null 2>&1 || true
    for i in $(seq 1 "$RESTART_WAIT_POLL_COUNT"); do
        launchctl_loaded "$label" || break
        sleep "$RESTART_WAIT_POLL_SECS"
    done
    if launchctl_loaded "$label"; then
        ilog_detail "ERROR: $label did not unload after bootout"
        return 1
    fi
    launchctl_run enable "$DOMAIN/$label" >/dev/null 2>&1 || true
    if ! launchctl_run bootstrap "$DOMAIN" "$plist" >/dev/null 2>&1; then
        return 1
    fi
    for i in $(seq 1 "$RESTART_WAIT_POLL_COUNT"); do
        pid="$(launchctl_pid "$label" || true)"
        [[ -n "$pid" && "$pid" != "0" ]] && return 0
        sleep "$RESTART_WAIT_POLL_SECS"
    done
    ilog_detail "ERROR: $label did not come back after bootstrap"
    return 1
}

# Disabled workers are NOT kept on the old binary. After an install, every worker
# either runs the new build (enabled) or is stopped (disabled). A disabled worker
# that is still running would serve a stale binary forever, so it is bootouted
# and never bootstrapped — the user re-enables it when they want it back.
restart_workers() {
    INSTALL_STEP="restart workers"
    local plist label old_pid new_pid
    shopt -s nullglob
    for plist in "$LAUNCH_AGENTS_DIR"/openloop.worker.*.plist; do
        label="$(basename "$plist" .plist)"
        if ! worker_enabled "$plist"; then
            # Never stop a worker whose plist cannot be read — it is not
            # provably disabled; record the failure and leave it running.
            if ! plist_readable "$plist"; then
                ilog_detail "ERROR: $label plist is unreadable — left running, not stopping it"
                WORKER_RESTART_FAILED+=("$label|unreadable plist")
                continue
            fi
            if [[ -z "$(launchctl_pid "$label" || true)" ]]; then
                ilog_detail "disabled $label is already stopped"
                continue
            fi
            ilog_detail "stopping disabled worker $label (disabled — not resumed)"
            if ! launchctl_run bootout "$DOMAIN/$label" >/dev/null 2>&1; then
                ilog_detail "ERROR: could not stop $label"
                launchctl_run print "$DOMAIN/$label" >/dev/null 2>&1 || true
                WORKER_RESTART_FAILED+=("$label|could not stop")
                continue
            fi
            # Give the shutdown a moment to land so verify does not race it.
            local i
            for i in $(seq 1 20); do
                [[ -z "$(launchctl_pid "$label" || true)" ]] && break
                sleep 0.25
            done
            continue
        fi
        ilog_detail "restarting $label (bootout + bootstrap — reloads its plist as-is)"
        old_pid="$(launchctl_pid "$label" || true)"
        if ! restart_launchd_job "$label" "$plist"; then
            ilog_detail "ERROR: could not restart $label"
            launchctl_run print "$DOMAIN/$label" >/dev/null 2>&1 || true
            WORKER_RESTART_FAILED+=("$label|could not restart")
            continue
        fi
        new_pid="$(launchctl_pid "$label" || true)"
        # `ps` on macOS keeps showing the pre-swap binary path after an atomic
        # replace, so a CHANGED pid is the only honest proof the worker bounced.
        if [[ -n "$old_pid" && "$new_pid" == "$old_pid" ]]; then
            ilog_detail "ERROR: $label kept pid $old_pid — the old process is still serving"
            WORKER_RESTART_FAILED+=("$label|not restarted (kept pid $old_pid)")
            continue
        fi
        ilog_detail "$label: pid ${old_pid:-none} -> ${new_pid:-none} (new build)"
    done
    shopt -u nullglob
}

format_host_for_url() {
    local host="$1"
    if [[ "$host" == *:* && "$host" != \[*\] ]]; then
        printf '[%s]' "$host"
    else
        printf '%s' "$host"
    fi
}

health_get() {
    local host="$1" port="$2"
    local url="http://$(format_host_for_url "$host"):${port}/api/health"
    if command -v curl >/dev/null 2>&1; then
        curl -fsS --noproxy '*' --max-time "$HEALTH_REQUEST_TIMEOUT_SECS" "$url" 2>/dev/null
        return $?
    fi
    if command -v python3 >/dev/null 2>&1; then
        python3 - "$url" "$HEALTH_REQUEST_TIMEOUT_SECS" <<'PY'
import sys, urllib.request
try:
    with urllib.request.urlopen(sys.argv[1], timeout=float(sys.argv[2])) as r:
        sys.stdout.write(r.read().decode())
except Exception:
    sys.exit(1)
PY
        return $?
    fi
    return 1
}

sha256_of() {
    if command -v shasum >/dev/null 2>&1; then
        shasum -a 256 "$1" | awk '{print $1}'
    elif command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | awk '{print $1}'
    else
        return 1
    fi
}

verify_api() {
    INSTALL_STEP="verify api"
    sha256_of "$API_BIN" >/dev/null 2>&1 \
        || ifail "$API_LABEL" "FAIL: $API_LABEL — cannot hash $API_BIN (shasum missing)"

    if [[ "$(plist_bool "$API_PLIST" RunAtLoad)" != "true" \
        || "$(plist_bool "$API_PLIST" KeepAlive)" != "true" ]]; then
        ifail "$API_LABEL" "FAIL: $API_LABEL — not enabled at boot (RunAtLoad/KeepAlive)"
    fi

    # Verify against the api's OWN plist: a custom --hostname/--port is a user
    # config openloop never overrides, so the default address may not even be
    # the one serving.
    local host port
    host="$(api_config_host)"
    port="$(api_config_port)"

    local deadline=$((SECONDS + HEALTH_WAIT_TIMEOUT_SECS)) body
    while :; do
        body="$(health_get "$host" "$port" || true)"
        [[ -n "$body" ]] && break
        if (( SECONDS >= deadline )); then
            LAST_HEALTH_BODY="(no response within ${HEALTH_WAIT_TIMEOUT_SECS}s)"
            launchctl_run print "$DOMAIN/$API_LABEL" >/dev/null 2>&1 || true
            ifail "$API_LABEL" "FAIL: $API_LABEL — /api/health timed out on $host:$port (${HEALTH_WAIT_TIMEOUT_SECS}s)"
        fi
        sleep 1
    done
    LAST_HEALTH_BODY="$body"
    ilog_detail "health response: $body"

    local want have pid started built mainpid
    want="$(sha256_of "$API_BIN")"
    have="$(printf '%s' "$body" | sed -n 's/.*"sha256"[[:space:]]*:[[:space:]]*"\([0-9a-f]*\)".*/\1/p')"
    pid="$(printf '%s' "$body" | sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\([0-9]*\).*/\1/p')"
    started="$(printf '%s' "$body" | sed -n 's/.*"startedAtUnixMs"[[:space:]]*:[[:space:]]*\([0-9]*\).*/\1/p')"
    built="$(printf '%s' "$body" | sed -n 's/.*"builtAtUnixMs"[[:space:]]*:[[:space:]]*\([0-9]*\).*/\1/p')"
    mainpid="$(launchctl_pid "$API_LABEL" || true)"

    [[ -n "$have" ]] || ifail "$API_LABEL" "FAIL: $API_LABEL — /api/health returned no build hash"

    [[ "$have" == "$want" ]] || ifail "$API_LABEL" "FAIL: $API_LABEL — wrong binary running (have ${have:0:12}, want ${want:0:12})"

    [[ -n "$pid" && "$pid" == "$mainpid" ]] \
        || ifail "$API_LABEL" "FAIL: $API_LABEL — pid mismatch (health='$pid', launchd='$mainpid')"

    if [[ -z "$started" ]]; then
        ilog_detail "clock-skew check unavailable — the api reported no startedAtUnixMs (unavailable on macOS)"
    elif [[ -n "${INSTALL_START_UNIX_MS:-}" ]]; then
        if (( started < INSTALL_START_UNIX_MS )); then
            ilog_detail "WARNING: api reports start ${started} ms, before this install began (${INSTALL_START_UNIX_MS} ms) — clock skew?"
        fi
    fi

    local when="?"
    if [[ -n "$built" ]]; then
        when="$(date -u -r $((built / 1000)) '+%Y-%m-%d %H:%M:%S UTC' 2>/dev/null || echo '?')"
    fi
    ilog_detail "VERIFIED: pid $mainpid serves the installed build (${want:0:12}), built $when"
}

# A worker has no HTTP endpoint. pid plus the command line is the equivalent proof.
verify_workers() {
    INSTALL_STEP="verify workers"
    local plist label pid cmd
    shopt -s nullglob
    for plist in "$LAUNCH_AGENTS_DIR"/openloop.worker.*.plist; do
        label="$(basename "$plist" .plist)"
        if ! worker_enabled "$plist"; then
            # An unreadable plist can prove nothing — record the failure instead
            # of claiming the worker matches. The installer must not vouch for a
            # worker it cannot read.
            if ! plist_readable "$plist"; then
                ilog_detail "ERROR: $label plist is unreadable — cannot prove disabled/stopped"
                WORKER_VERIFY_FAILED+=("$label|unreadable plist")
                continue
            fi
            if [[ -n "$(launchctl_pid "$label" || true)" ]]; then
                ilog_detail "ERROR: $label is disabled but still running — it is on the stale binary"
                launchctl_run print "$DOMAIN/$label" >/dev/null 2>&1 || true
                WORKER_VERIFY_FAILED+=("$label|disabled but running")
            else
                ilog_detail "$label: disabled, stopped (as expected)"
            fi
            continue
        fi
        pid="$(launchctl_pid "$label" || true)"
        if [[ -z "$pid" || "$pid" == "0" ]]; then
            ilog_detail "ERROR: $label is not running after the install"
            launchctl_run print "$DOMAIN/$label" >/dev/null 2>&1 || true
            WORKER_VERIFY_FAILED+=("$label|not running")
            continue
        fi
        cmd="$(ps -p "$pid" -o command= 2>/dev/null || true)"
        if [[ -z "$cmd" ]]; then
            ilog_detail "ERROR: $label pid $pid vanished before verification"
            WORKER_VERIFY_FAILED+=("$label|pid vanished")
            continue
        fi
        if [[ "$cmd" != *"$WORKER_BIN"* ]]; then
            ilog_detail "ERROR: $label (pid $pid) runs '$cmd', expected '$WORKER_BIN'"
            WORKER_VERIFY_FAILED+=("$label|wrong binary")
            continue
        fi
        ilog_detail "verified $label: pid $pid runs $WORKER_BIN"
    done
    shopt -u nullglob
}

report_worker_failures() {
    INSTALL_STEP="report worker failures"
    if (( ${#WORKER_RESTART_FAILED[@]} == 0 && ${#WORKER_VERIFY_FAILED[@]} == 0 )); then
        return 0
    fi
    local entry label reason wd lines="" seen="|"
    for entry in ${WORKER_RESTART_FAILED[@]+"${WORKER_RESTART_FAILED[@]}"} ${WORKER_VERIFY_FAILED[@]+"${WORKER_VERIFY_FAILED[@]}"}; do
        label="${entry%%|*}"
        reason="${entry#*|}"
        [[ "$reason" == "$label" ]] && reason="failed"
        if [[ "$seen" == *"|${label}|"* ]]; then
            continue
        fi
        seen+="${label}|"
        wd="$(worker_working_dir "$LAUNCH_AGENTS_DIR/$label.plist" 2>/dev/null || true)"
        if [[ -n "$wd" ]]; then
            lines+="FAIL: ${label} (${wd}) — ${reason}"$'\n'
        else
            lines+="FAIL: ${label} — ${reason}"$'\n'
        fi
    done
    lines="${lines%$'\n'}"
    ifail "worker verification failed" "$lines"
}

# Bounded diagnostics: every diagnostics command must finish in seconds, so the
# failure path always exits loudly instead of hanging. Falls back to the unbounded
# command on boxes without `timeout` (e.g. macOS without coreutils).
diag_bounded() {
    local secs="$1"
    shift
    if command -v timeout >/dev/null 2>&1; then
        timeout --kill-after=5s "$secs" "$@"
    else
        "$@"
    fi
}

# Print the tail of one log stream (stderr/stdout) for every worker plist,
# reading the path from the plist itself (fallback to default location).
dump_worker_logs() {
    local suffix="$1" lines="$2"
    local plist_key="StandardOutPath"
    [[ "$suffix" == "stderr" ]] && plist_key="StandardErrorPath"
    ilog "--- worker $suffix logs (last $lines lines each) ---"
    local plist label working_dir log_path
    shopt -s nullglob
    for plist in "$LAUNCH_AGENTS_DIR"/openloop.worker.*.plist; do
        label="$(basename "$plist" .plist)"
        log_path="$(plist_string "$plist" "$plist_key")"
        if [[ -z "$log_path" ]]; then
            working_dir="$(worker_working_dir "$plist")"
            [[ -n "$working_dir" ]] && log_path="$working_dir/.openloop/openloop-$suffix.log"
        fi
        if [[ -n "$log_path" && -f "$log_path" ]]; then
            ilog "--- $label $suffix tail ($log_path) ---"
            diag_bounded 5 tail -n "$lines" "$log_path" 2>&1 | ilog_raw || true
        fi
    done
    shopt -u nullglob
}

install_diagnostics() {
    local port stderr_log stdout_log
    port="$(api_config_port)"
    stderr_log="$(api_config_stderr_log)"
    stdout_log="$(api_config_stdout_log)"
    ilog "--- launchd: $API_LABEL ---"
    diag_bounded 10 "$LAUNCHCTL" print "$DOMAIN/$API_LABEL" 2>&1 | ilog_raw || true
    ilog "--- launchd openloop services ---"
    diag_bounded 10 "$LAUNCHCTL" list 2>&1 | grep openloop | ilog_raw || ilog "(no openloop LaunchAgents loaded)"
    ilog "--- who owns port $port ---"
    diag_bounded 5 lsof -nP -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | ilog_raw \
        || ilog "(nothing listening on $port)"
    ilog "--- openloop processes ---"
    diag_bounded 5 ps aux 2>/dev/null | grep -E 'openloop(-api)?' | grep -v grep | ilog_raw \
        || ilog "(no openloop processes)"
    # Log paths come from the plist itself — a user's custom plist may log anywhere.
    ilog "--- api stderr tail ($stderr_log) ---"
    if [[ -f "$stderr_log" ]]; then
        diag_bounded 5 tail -n "$API_STDERR_TAIL_LINES" "$stderr_log" 2>&1 | ilog_raw || true
    else
        ilog "(no $stderr_log)"
    fi
    ilog "--- api stdout tail ($stdout_log) ---"
    if [[ -f "$stdout_log" ]]; then
        diag_bounded 5 tail -n "$API_STDOUT_TAIL_LINES" "$stdout_log" 2>&1 | ilog_raw || true
    else
        ilog "(no $stdout_log)"
    fi
    dump_worker_logs stderr 30
    dump_worker_logs stdout 20
    ilog "--- binaries ---"
    diag_bounded 5 ls -l "$API_BIN" "$WORKER_BIN" 2>&1 | ilog_raw || true
    ilog "--- LaunchAgents ---"
    diag_bounded 5 ls -l "$LAUNCH_AGENTS_DIR"/openloop.*.plist 2>&1 | ilog_raw || true
    if [[ -n "${LAST_HEALTH_BODY:-}" ]]; then
        ilog "--- last /api/health response ---"
        ilog "$LAST_HEALTH_BODY"
    fi
}

api_display_url() {
    local host port
    host="$(api_config_host)"
    port="$(api_config_port)"
    [[ "$host" == "127.0.0.1" ]] && host="localhost"
    printf 'http://%s:%s/\n' "$(format_host_for_url "$host")" "$port"
}

mode="${1:-install}"
if [[ "$mode" == "url" ]]; then
    trap - EXIT
    api_display_url
    exit 0
fi

init_install_log "services (macos)"

if [[ "$mode" != "install" && "$mode" != "verify" ]]; then
    ifail "usage" "FAIL: usage: $0 [install|verify|url]"
fi

case "$mode" in
    install)
        require_launchd
        stop_legacy_api
        register_api
        restart_api
        verify_api
        report_worker_plists_drift
        ensure_worker_folders
        restart_workers
        verify_workers
        report_worker_failures
        ilog_detail "SUCCESS: api and every enabled worker are running the installed build; disabled workers are stopped."
        ;;
    verify)
        require_launchd
        verify_api
        verify_workers
        report_worker_failures
        ilog_detail "SUCCESS: verification passed."
        ;;
esac
