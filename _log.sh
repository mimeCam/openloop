#!/usr/bin/env bash
# Shared installer logging — sourced, never executed; full detail goes to install.log, console stays quiet except 1 line per failure.

OPENLOOP_LOG_DIR="${OPENLOOP_LOG_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/openloop}"
OPENLOOP_INSTALL_LOG="${OPENLOOP_INSTALL_LOG:-$OPENLOOP_LOG_DIR/install.log}"
INSTALL_FAILURE_HANDLED="${INSTALL_FAILURE_HANDLED:-0}"
INSTALL_STEP="${INSTALL_STEP:-startup}"

# Child scripts are separate processes (`./_services_linux.sh install`) — they must
# see the same log path, not silently fall back to the default.
# (Values are looked up dynamically at fork, so re-assignment later still propagates.)
export OPENLOOP_LOG_DIR OPENLOOP_INSTALL_LOG

ilog_timestamp() { date '+%Y-%m-%d %H:%M:%S%z'; }

# init_install_log [label]
# With a label, appends one declarative section banner (child scripts); without a
# label, truncates the log for a fresh run and prints the whole-install banner.
init_install_log() {
    local label="${1:-}"
    local fallback="/tmp/openloop-install-$(id -u)"
    if ! mkdir -p "$OPENLOOP_LOG_DIR" 2>/dev/null; then
        OPENLOOP_LOG_DIR="$fallback"
        OPENLOOP_INSTALL_LOG="$fallback/install.log"
        mkdir -p "$OPENLOOP_LOG_DIR" 2>/dev/null || true
    fi
    if [[ -z "$label" ]]; then
        { : >| "$OPENLOOP_INSTALL_LOG"; } 2>/dev/null || true
    else
        touch "$OPENLOOP_INSTALL_LOG" 2>/dev/null || true
    fi
    chmod 600 "$OPENLOOP_INSTALL_LOG" 2>/dev/null || true
    if [[ -n "$label" ]]; then
        ilog_detail "===== openloop install — ${label} — started at $(ilog_timestamp) ====="
        return 0
    fi
    ilog_detail "===== openloop install started at $(ilog_timestamp) ====="
    ilog_detail "install log: $OPENLOOP_INSTALL_LOG"
    ilog_detail "host: $(hostname 2>/dev/null || echo unknown)  user: $(id -un 2>/dev/null || echo unknown)  uid: $(id -u 2>/dev/null || echo '?')"
    ilog_detail "pid 1: $(ps -p 1 -o comm= 2>/dev/null || echo unknown)"
}

# Declare a step boundary in the log file (silent on console).
ilog_step() {
    ilog_detail "=== step: $* ==="
}

# Format a seconds count as "Xm Ys" (or "Xs" under a minute).
fmt_elapsed() {
    local secs="${1:-0}"
    if (( secs < 60 )); then
        printf '%ds' "$secs"
    else
        printf '%dm %02ds' "$((secs / 60))" "$((secs % 60))"
    fi
}

ilog() {
    local line
    line="$(ilog_timestamp) $*"
    if [[ "${ILOG_FILE_ONLY:-0}" != "1" ]]; then
        printf '%s\n' "$line" >&2
    fi
    ilog_file "$line"
}

# Log only to the install log file (silent on console).
ilog_detail() {
    ilog_file "$(ilog_timestamp) $*"
}

ilog_file() {
    [[ -n "${OPENLOOP_INSTALL_LOG:-}" ]] || return 0
    printf '%s\n' "$*" >> "$OPENLOOP_INSTALL_LOG" 2>/dev/null || true
}

# Stream lines live to stderr (unless ILOG_FILE_ONLY=1) and (cleaned of ANSI / \r redraws) to the log file in one pass.
_ilog_emit_lines() {
    local log="${OPENLOOP_INSTALL_LOG:-}"
    local file_only="${ILOG_FILE_ONLY:-0}"
    if [[ -n "$log" ]] && ! { : >> "$log"; } 2>/dev/null; then
        if [[ "$file_only" != "1" ]]; then
            printf '%s WARNING: cannot write to install log %s (streaming to stderr only)\n' \
                "$(ilog_timestamp)" "$log" >&2
        fi
        log=""
    fi
    LC_ALL=C _ILOG_DEST="$log" _ILOG_FILE_ONLY="$file_only" awk '
        BEGIN {
            logf = ENVIRON["_ILOG_DEST"]
            fonly = ENVIRON["_ILOG_FILE_ONLY"]
        }
        {
            if (fonly != "1") {
                print $0
                fflush()
            }
            if (logf != "") {
                clean = $0
                gsub(/\033\[[0-9:;<=>?]*[ -\057]*[@-~]/, "", clean)
                gsub(/\033\][^\007\033]*(\007|\033\\)/, "", clean)
                sub(/\r+$/, "", clean)
                sub(/^.*\r/, "", clean)
                print clean >> logf
                fflush(logf)
            }
        }
    ' >&2
}

ilog_raw() {
    # Argument form: print the argument's lines (raw) instead of reading stdin.
    # No args: read the piped content from stdin — the ilog_raw|pipe pattern.
    if [[ $# -gt 0 ]]; then
        printf '%s\n' "$*" | _ilog_emit_lines
    else
        _ilog_emit_lines
    fi
}

# Unhandled exits land here instead of a silent stop.
on_install_exit() {
    local rc=$?
    if [[ "${INSTALL_FAILURE_HANDLED:-0}" == "1" ]]; then
        return 0
    fi
    if ((rc == 0)); then
        return 0
    fi
    INSTALL_FAILURE_HANDLED=1
    if declare -F install_diagnostics >/dev/null 2>&1; then
        (
            export ILOG_FILE_ONLY=1
            ilog "--- diagnostics ---"
            install_diagnostics || true
        )
    fi
    printf 'FAIL: %s (exit %d) — see %s\n' "${INSTALL_STEP:-install}" "$rc" "${OPENLOOP_INSTALL_LOG:-?}" >&2
    ilog_detail "FAIL: ${INSTALL_STEP:-install} (exit $rc)"
    return 0
}

# Deliberate failure path: 1 concise line (or 1 line per failed entity), full diagnostics to log file only.
ifail() {
    local title="$1"
    shift || true
    INSTALL_FAILURE_HANDLED=1
    if declare -F install_diagnostics >/dev/null 2>&1; then
        (
            export ILOG_FILE_ONLY=1
            ilog "--- diagnostics ---"
            install_diagnostics || true
        )
    fi
    if [[ $# -gt 0 && -n "$*" ]]; then
        printf '%s\n' "$*" >&2
        ilog_detail "FAIL: $title"
        ILOG_FILE_ONLY=1 ilog_raw "$*"
    else
        printf 'FAIL: %s\n' "$title" >&2
        ilog_detail "FAIL: $title"
    fi
    printf 'Full log: %s\n' "${OPENLOOP_INSTALL_LOG:-?}" >&2
    exit 1
}
