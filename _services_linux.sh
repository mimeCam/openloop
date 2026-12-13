#!/usr/bin/env bash
# systemd service glue for the installer: restart and prove the new build is serving.

set -Eeuo pipefail

API_PORT="${OPENLOOP_API_PORT:-54321}"
API_BIN="$HOME/.local/bin/openloop-api"
WORKER_BIN="$HOME/.local/bin/openloop"
SYSTEMD_USER_DIR="$HOME/.config/systemd/user"
API_UNIT="openloop-api.service"
API_UNIT_PATH="$SYSTEMD_USER_DIR/$API_UNIT"
CONFIG_DRIFT_DIFF_LINES=60

HEALTH_WAIT_TIMEOUT_SECS=30
HEALTH_REQUEST_TIMEOUT_SECS=5
HEALTH_STATUS_LINE_COUNT=30
HEALTH_JOURNAL_LINES=80
WORKER_STATUS_LINE_COUNT=20
WORKER_JOURNAL_LINES=40
API_STDERR_TAIL_LINES=40
API_STDOUT_TAIL_LINES=20
SESSION_WAIT_SECS=10
LEGACY_STOP_POLL_COUNT=20
LEGACY_STOP_POLL_SECS=0.5
LEGACY_STOP_FINAL_GRACE_SECS=1

. "$(dirname "${BASH_SOURCE[0]}")/_log.sh"

INSTALL_STEP="startup"
LAST_HEALTH_BODY=""
WORKER_RESTART_FAILED=()
WORKER_VERIFY_FAILED=()

trap 'on_install_exit' EXIT

# `systemctl --user` needs the bus normalized; capture output into the log and preserve the exit code.
systemctl_user() {
    local uid out rc
    uid="$(id -u)"
    export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$uid}"
    export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path:$XDG_RUNTIME_DIR/bus}"

    out="$(systemctl --user "$@" 2>&1)" && rc=0 || rc=$?
    if [[ -n "$out" ]]; then
        ilog_file "$(ilog_timestamp) \$ systemctl --user $*"
        ilog_file "$out"
    fi
    [[ -n "$out" ]] && printf '%s\n' "$out"
    return "$rc"
}

require_systemd_user() {
    INSTALL_STEP="systemd user session"
    command -v systemctl >/dev/null 2>&1 \
        || ifail "systemd" "FAIL: systemd — systemctl not found"

    local uid runtime_dir
    uid="$(id -u)"
    export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$uid}"
    export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path:$XDG_RUNTIME_DIR/bus}"
    runtime_dir="$XDG_RUNTIME_DIR"

    if [[ ! -d "$runtime_dir" ]]; then
        ilog_detail "no $runtime_dir yet — waiting up to ${SESSION_WAIT_SECS}s for the systemd user session"
        local i
        for i in $(seq 1 "$SESSION_WAIT_SECS"); do
            [[ -d "$runtime_dir" ]] && break
            sleep 1
        done
    fi

    if [[ ! -d "$runtime_dir" ]]; then
        ifail "systemd" "FAIL: systemd — no user session at $runtime_dir (pid 1: $(ps -p 1 -o comm= 2>/dev/null || echo unknown))"
    fi

    # The dir can exist while the bus is missing — ask the manager one question and fail with its words.
    if ! systemctl_user show --property=Version --value >/dev/null 2>&1; then
        ifail "systemd" "FAIL: systemd — cannot talk to user manager"
    fi
}

ensure_user_session() {
    # Captured before require_systemd_user fills it in — shell-rc persistence must only run when the caller did not have it.
    local had_runtime_dir="${XDG_RUNTIME_DIR:-}"
    require_systemd_user

    # Linger keeps the user manager (and every unit) alive with no login session.
    if command -v loginctl >/dev/null 2>&1; then
        loginctl enable-linger "$(id -un)" 2>/dev/null \
            || ilog_detail "could not enable linger (already enabled? no polkit?)"
    fi

    # Persist for later terminals (idempotent — never appends twice).
    if [[ -z "$had_runtime_dir" ]]; then
        export XDG_RUNTIME_DIR="/run/user/$(id -u)"
        export DBUS_SESSION_BUS_ADDRESS="unix:path=${XDG_RUNTIME_DIR}/bus"
        local f line
        line='[[ -z "$XDG_RUNTIME_DIR" ]] && export XDG_RUNTIME_DIR=/run/user/'"$(id -u)"' && export DBUS_SESSION_BUS_ADDRESS="unix:path=${XDG_RUNTIME_DIR}/bus"'
        for f in "$HOME/.bashrc" "$HOME/.zshrc"; do
            if [[ -f "$f" ]] && ! grep -q 'XDG_RUNTIME_DIR' "$f"; then
                printf '%s\n' "$line" >> "$f"
            fi
        done
    fi

    mkdir -p "$SYSTEMD_USER_DIR"
}

# openloop NEVER rewrites an existing service file — it is the user's config.
# Compare an on-disk unit against what openloop would write for a fresh file;
# record a warning + diff in the log when they differ, never override.
warn_if_unit_drifts() {
    local unit="$1" expected="$2" kind="$3"
    local actual
    actual="$(cat "$unit" 2>/dev/null || true)"
    if [[ "$actual" == "$expected" ]]; then
        return 0
    fi
    ilog_detail "WARNING: $unit differs from what openloop writes for a fresh $kind."
    ilog_detail "         Keeping YOUR file — openloop does not override existing service configs."
    if command -v diff >/dev/null 2>&1; then
        ilog_detail "         Diff (- fresh default, + your file):"
        diff -u -L "fresh default" -L "$unit" <(printf '%s\n' "$expected") <(printf '%s\n' "$actual") 2>&1 \
            | head -n "$CONFIG_DRIFT_DIFF_LINES" | ILOG_FILE_ONLY=1 ilog_raw || true
    fi
}

report_api_unit_drift() {
    [[ -f "$API_UNIT_PATH" ]] || return 0
    local expected
    expected="$("$API_BIN" register --print-service 2>/dev/null || true)"
    if [[ -z "$expected" ]]; then
        ilog_detail "WARNING: could not print the default api unit ($API_BIN register --print-service) — skipping the drift check"
        return 0
    fi
    warn_if_unit_drifts "$API_UNIT_PATH" "$expected" "api install"
}

report_worker_units_drift() {
    INSTALL_STEP="check worker units"
    [[ -x "$WORKER_BIN" ]] || return 0
    local unit name working_dir expected
    shopt -s nullglob
    for unit in "$SYSTEMD_USER_DIR"/openloop-worker-*.service; do
        name="$(basename "$unit")"
        working_dir="$(worker_working_dir "$unit")"
        if [[ -z "$working_dir" ]]; then
            ilog_detail "WARNING: $unit has no WorkingDirectory — cannot compare against default worker config (not overriding)"
            continue
        fi
        if [[ ! -d "$working_dir" ]]; then
            ilog_detail "WARNING: $unit points at '$working_dir' — directory does not exist; skipping drift check"
            continue
        fi
        if grep -q '^Restart=no' "$unit"; then
            expected="$(CDPATH= cd -- "$working_dir" 2>/dev/null && "$WORKER_BIN" --print-service --disabled 2>/dev/null || true)"
        else
            expected="$(CDPATH= cd -- "$working_dir" 2>/dev/null && "$WORKER_BIN" --print-service 2>/dev/null || true)"
        fi
        if [[ -z "$expected" ]]; then
            ilog_detail "WARNING: could not print default config for $name — skipping drift check"
            continue
        fi
        warn_if_unit_drifts "$unit" "$expected" "worker"
    done
    shopt -u nullglob
}

register_api() {
    INSTALL_STEP="register api unit"
    [[ -x "$API_BIN" ]] || ifail "$API_UNIT" "FAIL: $API_UNIT — binary not found at $API_BIN"

    report_api_unit_drift

    ilog_detail "registering $API_UNIT -> $API_BIN (creates the unit only when missing)"
    local out rc
    out="$("$API_BIN" register 2>&1)" && rc=0 || rc=$?
    [[ -z "$out" ]] || ILOG_FILE_ONLY=1 ilog_raw "$out"
    if ((rc != 0)); then
        ifail "$API_UNIT" "FAIL: $API_UNIT — register failed (exit $rc)"
    fi

    [[ -f "$API_UNIT_PATH" ]] \
        || ifail "$API_UNIT" "FAIL: $API_UNIT — unit file not written ($API_UNIT_PATH)"

    # Not a file write: daemon-reload makes systemd re-read whatever is on disk —
    # including a user's custom unit it has never seen.
    INSTALL_STEP="daemon-reload"
    systemctl_user daemon-reload >/dev/null 2>&1 \
        || ifail "$API_UNIT" "FAIL: $API_UNIT — daemon-reload failed"

    INSTALL_STEP="enable api unit"
    systemctl_user is-enabled --quiet "$API_UNIT" >/dev/null 2>&1 \
        || ifail "$API_UNIT" "FAIL: $API_UNIT — not enabled at boot"

    ilog_detail "api unit present and enabled: $API_UNIT"
}

# Old installer's kill-and-spawn could leave an api no manager owns — clear the deck before registering.
stop_legacy_api() {
    INSTALL_STEP="stop unmanaged api"
    command -v pgrep >/dev/null 2>&1 || return 0
    command -v kill >/dev/null 2>&1 || return 0

    local managed_pid pids p
    managed_pid="$(systemctl_user show -p MainPID --value "$API_UNIT" 2>/dev/null || true)"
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
        ifail "$API_UNIT" "FAIL: $API_UNIT — unmanaged api process still running (pids: ${pids% })"
    fi
}

restart_api() {
    INSTALL_STEP="restart api"
    ilog_detail "restarting $API_UNIT"
    if ! systemctl_user restart "$API_UNIT" >/dev/null 2>&1; then
        systemctl_user status "$API_UNIT" --no-pager --lines="$HEALTH_STATUS_LINE_COUNT" >/dev/null 2>&1 || true
        ifail "$API_UNIT" "FAIL: $API_UNIT — failed to restart"
    fi
}

# Disabled workers are NOT kept on the old binary. After an install, every worker
# either runs the new build (enabled) or is stopped (disabled). A disabled worker
# that is still running would serve a stale binary forever, so it is stopped and
# never resumed — the user re-enables it when they want it back.
restart_workers() {
    INSTALL_STEP="restart workers"
    local unit name
    shopt -s nullglob
    for unit in "$SYSTEMD_USER_DIR"/openloop-worker-*.service; do
        name="$(basename "$unit")"
        if grep -q '^Restart=no' "$unit"; then
            if ! systemctl_user is-active --quiet "$name" >/dev/null 2>&1; then
                ilog_detail "disabled $name is already stopped"
                continue
            fi
            ilog_detail "stopping disabled worker $name (disabled — not resumed)"
            if ! systemctl_user stop "$name" >/dev/null 2>&1; then
                ilog_detail "ERROR: could not stop $name"
                systemctl_user status "$name" --no-pager --lines="$WORKER_STATUS_LINE_COUNT" >/dev/null 2>&1 || true
                WORKER_RESTART_FAILED+=("$name|could not stop")
                continue
            fi
            # Give the shutdown a moment to land so verify does not race it.
            local i
            for i in $(seq 1 20); do
                systemctl_user is-active --quiet "$name" >/dev/null 2>&1 || break
                sleep 0.25
            done
            continue
        fi
        if systemctl_user is-active --quiet "$name" >/dev/null 2>&1 \
            || systemctl_user is-enabled --quiet "$name" >/dev/null 2>&1; then
            ilog_detail "restarting $name"
            if ! systemctl_user restart "$name" >/dev/null 2>&1; then
                ilog_detail "ERROR: could not restart $name"
                systemctl_user status "$name" --no-pager --lines="$WORKER_STATUS_LINE_COUNT" >/dev/null 2>&1 || true
                WORKER_RESTART_FAILED+=("$name|could not restart")
            fi
        else
            ilog_detail "skipping $name (stopped)"
        fi
    done
    shopt -u nullglob
}

# A unit directive's value (e.g. ExecStart, StandardOutput), empty when absent.
# Takes the last non-empty assignment so systemd's empty-reset idiom works too.
unit_file_value() {
    local key="$1" unit="${2:-$API_UNIT_PATH}"
    [[ -f "$unit" ]] || return 0
    sed -nE "s/^[[:space:]]*${key}[[:space:]]*=[[:space:]]*//p" "$unit" 2>/dev/null \
        | awk '{ sub(/[[:space:]\r]+$/, ""); if (length) v = $0 } END { if (length(v)) print v }' || true
}

# The api's own unit is the source of truth for where it listens and where it
# logs: openloop never rewrites an existing unit, so a custom --hostname or
# custom log paths are NOT defaults and must not be checked at the defaults.
unit_exec_start() {
    unit_file_value ExecStart "$API_UNIT_PATH"
}

# The value for a flag inside ExecStart — supports `--flag value`,
# `--flag=value`, optional short form (`-H` / `-p` / `-b`), and multiple spaces.
exec_start_argument_value() {
    local long_flag="$1" short_flag="${2:-}"
    printf '%s\n' "$(unit_exec_start)" | awk -v lf="$long_flag" -v sf="$short_flag" '
        function unquote(s) {
            if ((substr(s, 1, 1) == "\"" && substr(s, length(s), 1) == "\"") ||
                (substr(s, 1, 1) == "\047" && substr(s, length(s), 1) == "\047")) {
                return substr(s, 2, length(s) - 2)
            }
            return s
        }
        {
            for (i = 1; i <= NF; i++) {
                tok = unquote($i)
                if ((tok == lf || (sf != "" && tok == sf)) && i < NF) {
                    print unquote($(i + 1)); exit
                }
                if (index(tok, lf "=") == 1) {
                    print unquote(substr(tok, length(lf) + 2)); exit
                }
                if (sf != "" && index(tok, sf "=") == 1) {
                    print unquote(substr(tok, length(sf) + 2)); exit
                }
            }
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

api_config_port() {
    local port bind
    port="$(exec_start_argument_value --port -p || true)"
    if [[ -z "$port" ]]; then
        bind="$(exec_start_argument_value --bind -b || true)"
        [[ -n "$bind" ]] && port="$(split_bind_port "$bind")"
    fi
    printf '%s' "${port:-$API_PORT}"
}

# 0.0.0.0 / :: / missing mean "every address" — probe the loopback one.
api_config_host() {
    local host bind
    host="$(exec_start_argument_value --hostname -H || true)"
    if [[ -z "$host" ]]; then
        bind="$(exec_start_argument_value --bind -b || true)"
        [[ -n "$bind" ]] && host="$(split_bind_host "$bind")"
    fi
    case "$host" in
        ""|"0.0.0.0"|"::") echo "127.0.0.1" ;;
        *) echo "$host" ;;
    esac
}

# Resolve systemd `file:` / `append:` / `truncate:` log path; empty for journal/null/inherit.
systemd_log_file_path() {
    local val="$1"
    case "$val" in
        file:/*)     printf '%s' "${val#file:}" ;;
        append:/*)   printf '%s' "${val#append:}" ;;
        truncate:/*) printf '%s' "${val#truncate:}" ;;
        /*)          printf '%s' "$val" ;;
        *)           printf '' ;;
    esac
}

api_config_stdout_log() {
    local raw path
    raw="$(unit_file_value StandardOutput "$API_UNIT_PATH")"
    if [[ -z "$raw" ]]; then
        printf '%s' "$HOME/.local/state/openloop/api-stdout.log"
        return 0
    fi
    path="$(systemd_log_file_path "$raw")"
    printf '%s' "$path"
}

api_config_stderr_log() {
    local raw path
    raw="$(unit_file_value StandardError "$API_UNIT_PATH")"
    if [[ -z "$raw" ]]; then
        printf '%s' "$HOME/.local/state/openloop/api-stderr.log"
        return 0
    fi
    path="$(systemd_log_file_path "$raw")"
    printf '%s' "$path"
}

format_host_for_url() {
    local host="$1"
    if [[ "$host" == *:* && "$host" != \[*\] ]]; then
        printf '[%s]' "$host"
    else
        printf '%s' "$host"
    fi
}

# GET /api/health with whatever client exists — curl/wget/python3, else /dev/tcp.
health_get() {
    local host="$1" port="$2"
    local url="http://$(format_host_for_url "$host"):${port}/api/health"
    if command -v curl >/dev/null 2>&1; then
        curl -fsS --noproxy '*' --max-time "$HEALTH_REQUEST_TIMEOUT_SECS" "$url" 2>/dev/null
        return $?
    fi
    if command -v wget >/dev/null 2>&1; then
        wget -qO- -T "$HEALTH_REQUEST_TIMEOUT_SECS" "$url" 2>/dev/null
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

    local response
    exec 3<>"/dev/tcp/$host/$port" || return 1
    printf 'GET /api/health HTTP/1.0\r\nHost: %s\r\nConnection: close\r\n\r\n' "$host" >&3
    response="$(cat <&3 || true)"
    exec 3<&- 3>&- || true
    printf '%s\n' "$response" | sed '1,/^\r$/d'
}

sha256_of() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | awk '{print $1}'
    elif command -v shasum >/dev/null 2>&1; then
        shasum -a 256 "$1" | awk '{print $1}'
    else
        return 1
    fi
}

# sha256 is the primary check (timestamps can lie); MainPID is the belt-and-braces cross-check.
verify_api() {
    INSTALL_STEP="verify api"
    if ! command -v curl >/dev/null 2>&1 \
        && ! command -v wget >/dev/null 2>&1 \
        && ! command -v python3 >/dev/null 2>&1; then
        ilog_detail "WARNING: no curl/wget/python3 — using bash /dev/tcp for the health check"
    fi
    sha256_of "$API_BIN" >/dev/null 2>&1 \
        || ifail "$API_UNIT" "FAIL: $API_UNIT — cannot hash $API_BIN (sha256sum missing)"

    systemctl_user is-active --quiet "$API_UNIT" >/dev/null 2>&1 \
        || ifail "$API_UNIT" "FAIL: $API_UNIT — not active"
    systemctl_user is-enabled --quiet "$API_UNIT" >/dev/null 2>&1 \
        || ifail "$API_UNIT" "FAIL: $API_UNIT — not enabled at boot"

    # Verify against the api's OWN unit: a custom --hostname/--port is a user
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
            systemctl_user status "$API_UNIT" --no-pager --lines="$HEALTH_STATUS_LINE_COUNT" >/dev/null 2>&1 || true
            ifail "$API_UNIT" "FAIL: $API_UNIT — /api/health timed out on $host:$port (${HEALTH_WAIT_TIMEOUT_SECS}s)"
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
    mainpid="$(systemctl_user show -p MainPID --value "$API_UNIT" 2>/dev/null || true)"

    [[ -n "$have" ]] || ifail "$API_UNIT" "FAIL: $API_UNIT — /api/health returned no build hash"

    [[ "$have" == "$want" ]] || ifail "$API_UNIT" "FAIL: $API_UNIT — wrong binary running (have ${have:0:12}, want ${want:0:12})"

    [[ -n "$pid" && "$pid" == "$mainpid" ]] \
        || ifail "$API_UNIT" "FAIL: $API_UNIT — pid mismatch (health='$pid', systemd='$mainpid')"

    # Hash match + a pre-install start = clock skew — warn, not die. A missing
    # startedAtUnixMs here is unexpected (Linux reads the process start time from
    # /proc) — state it as unavailable, not hidden.
    if [[ -z "$started" ]]; then
        ilog_detail "clock-skew check unavailable — the api reported no startedAtUnixMs (unexpected on Linux; /proc start-time read failed?)"
    elif [[ -n "${INSTALL_START_UNIX_MS:-}" ]]; then
        if (( started < INSTALL_START_UNIX_MS )); then
            ilog_detail "WARNING: api reports start ${started} ms, before this install began (${INSTALL_START_UNIX_MS} ms) — clock skew?"
        fi
    fi

    # A unit can answer health and still be crash-looping between requests.
    local restarts
    restarts="$(systemctl_user show -p NRestarts --value "$API_UNIT" 2>/dev/null || true)"
    if [[ -n "$restarts" && "$restarts" != "0" ]]; then
        ilog_detail "WARNING: $API_UNIT has restarted $restarts time(s) since boot"
    fi

    local when="?"
    if [[ -n "$built" ]]; then
        when="$(date -u -d "@$((built / 1000))" '+%Y-%m-%d %H:%M:%S UTC' 2>/dev/null || echo '?')"
    fi
    ilog_detail "VERIFIED: pid $mainpid serves the installed build (${want:0:12}), built $when"
}

# A worker has no HTTP endpoint; is-active plus the /proc exe link is the equivalent proof.
verify_workers() {
    INSTALL_STEP="verify workers"
    local unit name pid exe want_exe
    want_exe="$(readlink -f "$WORKER_BIN" 2>/dev/null || printf '%s' "$WORKER_BIN")"
    shopt -s nullglob
    for unit in "$SYSTEMD_USER_DIR"/openloop-worker-*.service; do
        name="$(basename "$unit")"
        if grep -q '^Restart=no' "$unit"; then
            if systemctl_user is-active --quiet "$name" >/dev/null 2>&1; then
                ilog_detail "ERROR: $name is disabled but still running — it is on the stale binary"
                systemctl_user status "$name" --no-pager --lines="$WORKER_STATUS_LINE_COUNT" >/dev/null 2>&1 || true
                WORKER_VERIFY_FAILED+=("$name|disabled but running")
            else
                ilog_detail "$name: disabled, stopped (as expected)"
            fi
            continue
        fi
        if ! systemctl_user is-active --quiet "$name" >/dev/null 2>&1; then
            ilog_detail "ERROR: $name is not active after the install"
            systemctl_user status "$name" --no-pager --lines="$WORKER_STATUS_LINE_COUNT" >/dev/null 2>&1 || true
            WORKER_VERIFY_FAILED+=("$name|not active")
            continue
        fi
        pid="$(systemctl_user show -p MainPID --value "$name" 2>/dev/null || true)"
        if [[ -z "$pid" || "$pid" == "0" ]]; then
            ilog_detail "ERROR: $name has no MainPID — cannot prove which build it runs"
            systemctl_user status "$name" --no-pager --lines="$WORKER_STATUS_LINE_COUNT" >/dev/null 2>&1 || true
            WORKER_VERIFY_FAILED+=("$name|no MainPID")
            continue
        fi
        exe="$(readlink "/proc/$pid/exe" 2>/dev/null || true)"
        if [[ -z "$exe" ]]; then
            ilog_detail "ERROR: $name (pid $pid) — could not read /proc/$pid/exe; cannot prove which build it runs"
            systemctl_user status "$name" --no-pager --lines="$WORKER_STATUS_LINE_COUNT" >/dev/null 2>&1 || true
            WORKER_VERIFY_FAILED+=("$name|unprovable binary")
            continue
        fi
        if [[ "$exe" != "$WORKER_BIN" && "$exe" != "$want_exe" ]]; then
            ilog_detail "ERROR: $name (pid $pid) runs '$exe', expected '$WORKER_BIN'"
            WORKER_VERIFY_FAILED+=("$name|wrong binary ($exe)")
            continue
        fi
        ilog_detail "verified $name: pid $pid runs $WORKER_BIN"
    done
    shopt -u nullglob
}

report_worker_failures() {
    INSTALL_STEP="report worker failures"
    if (( ${#WORKER_RESTART_FAILED[@]} == 0 && ${#WORKER_VERIFY_FAILED[@]} == 0 )); then
        return 0
    fi
    local entry unit_name reason wd lines="" seen="|"
    for entry in ${WORKER_RESTART_FAILED[@]+"${WORKER_RESTART_FAILED[@]}"} ${WORKER_VERIFY_FAILED[@]+"${WORKER_VERIFY_FAILED[@]}"}; do
        unit_name="${entry%%|*}"
        reason="${entry#*|}"
        [[ "$reason" == "$unit_name" ]] && reason="failed"
        if [[ "$seen" == *"|${unit_name}|"* ]]; then
            continue
        fi
        seen+="${unit_name}|"
        wd="$(worker_working_dir "$SYSTEMD_USER_DIR/$unit_name" 2>/dev/null || true)"
        if [[ -n "$wd" ]]; then
            lines+="FAIL: ${unit_name} (${wd}) — ${reason}"$'\n'
        else
            lines+="FAIL: ${unit_name} — ${reason}"$'\n'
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
        # SIGTERM alone does not reliably stop a wedged process (observed on
        # aarch64 — a hung systemctl --user ignores it and timeout then waits
        # forever), so always escalate to SIGKILL after a grace period.
        timeout --kill-after=5s "$secs" "$@"
    else
        "$@"
    fi
}

# Extract the WorkingDirectory line from a worker unit file.
worker_working_dir() {
    unit_file_value WorkingDirectory "$1"
}

# Systemd opens the unit's stdout/stderr log files BEFORE the worker binary runs,
# so a missing/unwritable .openloop folder bricks the unit (status=209/STDOUT).
# Create it up front for every enabled worker so the unit can start.
ensure_worker_folders() {
    INSTALL_STEP="ensure .openloop folders"
    ilog_detail "=== ensuring .openloop folders for enabled workers ==="
    local unit name working_dir
    shopt -s nullglob
    for unit in "$SYSTEMD_USER_DIR"/openloop-worker-*.service; do
        name="$(basename "$unit")"
        if grep -q '^Restart=no' "$unit"; then
            ilog_detail "$name: disabled — skipping folder check"
            continue
        fi
        working_dir="$(worker_working_dir "$unit")"
        if [[ -z "$working_dir" || ! -d "$working_dir" ]]; then
            ilog_detail "WARNING: $name points at '${working_dir:-<unknown>}' — no project folder there; skipping"
            continue
        fi
        if [[ ! -d "$working_dir/.openloop" ]]; then
            ilog_detail "creating $name's .openloop folder at $working_dir/.openloop"
            mkdir -p "$working_dir/.openloop" 2>/dev/null \
                || ilog_detail "WARNING: could not create $working_dir/.openloop"
        elif [[ ! -w "$working_dir/.openloop" ]]; then
            ilog_detail "ERROR: $name's .openloop folder at $working_dir/.openloop is not writable"
        else
            ilog_detail "$name: .openloop folder present and writable"
        fi
    done
    shopt -u nullglob
}

# Print the tail of one log stream (stderr/stdout) for every worker unit,
# reading the path from the unit itself (fallback to default location).
dump_worker_logs() {
    local suffix="$1" lines="$2"
    local unit_key="StandardOutput"
    [[ "$suffix" == "stderr" ]] && unit_key="StandardError"
    ilog "--- worker $suffix logs (last $lines lines each) ---"
    local unit name working_dir raw_log log_path
    shopt -s nullglob
    for unit in "$SYSTEMD_USER_DIR"/openloop-worker-*.service; do
        name="$(basename "$unit")"
        raw_log="$(unit_file_value "$unit_key" "$unit")"
        if [[ -n "$raw_log" ]]; then
            log_path="$(systemd_log_file_path "$raw_log")"
        else
            working_dir="$(worker_working_dir "$unit")"
            log_path=""
            [[ -n "$working_dir" ]] && log_path="$working_dir/.openloop/openloop-$suffix.log"
        fi
        if [[ -n "$log_path" && -f "$log_path" ]]; then
            ilog "--- $name $suffix tail ($log_path) ---"
            diag_bounded 5 tail -n "$lines" "$log_path" 2>&1 | ilog_raw || true
        fi
    done
    shopt -u nullglob
}

install_diagnostics() {
    local out port stderr_log stdout_log
    port="$(api_config_port)"
    stderr_log="$(api_config_stderr_log)"
    stdout_log="$(api_config_stdout_log)"
    ilog "--- openloop processes ---"
    if command -v pgrep >/dev/null 2>&1; then
        out="$(diag_bounded 5 pgrep -a -u "$(id -u)" -x openloop-api 2>/dev/null || true)"
        if [[ -n "$out" ]]; then ilog_raw "$out"; else ilog "(no openloop-api process)"; fi
        out="$(diag_bounded 5 pgrep -a -u "$(id -u)" -x openloop 2>/dev/null || true)"
        if [[ -n "$out" ]]; then ilog_raw "$out"; else ilog "(no openloop worker process)"; fi
    fi
    if command -v ss >/dev/null 2>&1; then
        ilog "--- who owns port $port ---"
        out="$(diag_bounded 5 ss -ltnp 2>/dev/null || true)"
        if [[ -n "$out" ]]; then
            out="$(printf '%s\n' "$out" | grep -E "[:.]$port\b" || true)"
        fi
        if [[ -n "$out" ]]; then ilog_raw "$out"; else ilog "(nothing listening on $port)"; fi
    fi
    ilog "--- systemd user units ---"
    diag_bounded 10 systemctl --user list-units 'openloop-*' --all --no-pager 2>&1 | ilog_raw || true
    ilog "--- $API_UNIT status ---"
    diag_bounded 10 systemctl --user status "$API_UNIT" --no-pager --lines="$HEALTH_STATUS_LINE_COUNT" 2>&1 | ilog_raw || true
    if command -v journalctl >/dev/null 2>&1; then
        ilog "--- $API_UNIT journal (last $HEALTH_JOURNAL_LINES lines) ---"
        diag_bounded 15 journalctl --user -u "$API_UNIT" -n "$HEALTH_JOURNAL_LINES" --no-pager 2>&1 | ilog_raw || true
        ilog "--- worker journals (last $WORKER_JOURNAL_LINES lines each) ---"
        diag_bounded 15 journalctl --user -u 'openloop-worker-*' -n "$WORKER_JOURNAL_LINES" --no-pager 2>&1 | ilog_raw || true
    fi
    # Log paths come from the unit itself — a user's custom unit may log anywhere.
    if [[ -n "$stderr_log" ]]; then
        ilog "--- api stderr tail ($stderr_log) ---"
        if [[ -f "$stderr_log" ]]; then
            diag_bounded 5 tail -n "$API_STDERR_TAIL_LINES" "$stderr_log" 2>&1 | ilog_raw || true
        else
            ilog "(no $stderr_log)"
        fi
    else
        ilog "--- api stderr: not file-backed (see journal above) ---"
    fi
    if [[ -n "$stdout_log" ]]; then
        ilog "--- api stdout tail ($stdout_log) ---"
        if [[ -f "$stdout_log" ]]; then
            diag_bounded 5 tail -n "$API_STDOUT_TAIL_LINES" "$stdout_log" 2>&1 | ilog_raw || true
        else
            ilog "(no $stdout_log)"
        fi
    else
        ilog "--- api stdout: not file-backed (see journal above) ---"
    fi
    dump_worker_logs stderr 30
    dump_worker_logs stdout 20
    ilog "--- binaries ---"
    diag_bounded 5 ls -l "$API_BIN" "$WORKER_BIN" 2>&1 | ilog_raw || true
    ilog "--- unit files ---"
    diag_bounded 5 ls -l "$SYSTEMD_USER_DIR"/openloop-*.service 2>&1 | ilog_raw || true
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

init_install_log "services (linux)"

if [[ "$mode" != "install" && "$mode" != "verify" ]]; then
    ifail "usage" "FAIL: usage: $0 [install|verify|url]"
fi

case "$mode" in
    install)
        ensure_user_session
        stop_legacy_api
        register_api
        restart_api
        verify_api
        report_worker_units_drift
        ensure_worker_folders
        restart_workers
        verify_workers
        report_worker_failures
        ilog_detail "SUCCESS: api and every enabled worker are running the installed build; disabled workers are stopped."
        ;;
    verify)
        require_systemd_user
        verify_api
        verify_workers
        report_worker_failures
        ilog_detail "SUCCESS: verification passed."
        ;;
esac
