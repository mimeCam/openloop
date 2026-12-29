#!/usr/bin/env bash
# Installs openloop by building from source; every step is mirrored into ~/.local/state/openloop/install.log.
# Args: --with-claude-code, --with-opencode, --with-mistral-vibe, --with-swift, --with-swiftbridge, --with-xtool.
# Env: (xtool only) the Xcode .xip is a fixed host file, $HOME/.config/xtool/xcode.xip
# (no version in the name, no env var for it); the App Store Connect .p8 key is
# likewise a fixed host file, $HOME/.config/xtool/key.p8 (API Key login only).
# openloop_xtool_setup warns if either is missing.
# Env: OPENLOOP_SKIP_DOCKER=1 (skip docker image builds), OPENLOOP_SKIP_SYSTEM_CHECK=1 (skip distro check).

set -o errexit
set -o nounset
set -o pipefail
if [[ "${TRACE-0}" == "1" ]]; then
    set -o xtrace
fi

cd "$(dirname "${BASH_SOURCE[0]:-$0}")"

. ./_log.sh
init_install_log

# Any temp dir a phase created is removed no matter how the process exits.
SWIFTLY_TMPDIR=""
install_exit_cleanup() {
    if [[ -n "$SWIFTLY_TMPDIR" ]]; then
        rm -rf "$SWIFTLY_TMPDIR" 2>/dev/null
        SWIFTLY_TMPDIR=""
    fi
    on_install_exit
}
trap 'install_exit_cleanup' EXIT

# When this run began, in epoch ms — the service step proves the api started after this moment.
INSTALL_START_UNIX_MS=$(( $(date +%s) * 1000 ))
export INSTALL_START_UNIX_MS
# Wall-clock start for phase/total elapsed reporting (bash seconds, no floats).
INSTALL_START_SECONDS=$SECONDS

if [ $# -eq 0 ]; then
    set -- --with-claude-code --with-swift
fi
. ./_agent_flags.sh
if (( WITH_XTOOL )); then
    WITH_SWIFT=1
    mkdir -p "$HOME/.config/xtool"
fi
if (( WITH_CC + WITH_OC + WITH_MV == 0 )); then
    ifail "args" "FAIL: at least one --with-* agent must be selected for install

Available options:
$(agent_flag_options)

Only docker variant flag(s) were given — add one of the agent flags above, e.g. --with-claude-code."
fi

ilog_detail "Agents for this install: claude-code=$WITH_CC opencode=$WITH_OC mistral-vibe=$WITH_MV"
ilog_detail "Docker variants for this install: base=1 root=1 swift=$WITH_SWIFT swiftbridge=$WITH_SWIFTBRIDGE xtool=$WITH_XTOOL"

# Run a phase as a timed step (logged to install.log; silent on console unless something fails).
run_phase() {
    local name="$1"
    shift
    local t0=$SECONDS
    INSTALL_STEP="$name"
    ilog_step "$name"
    "$@"
    ilog_detail "phase done: ${name} ($(fmt_elapsed "$((SECONDS - t0))"))"
}

# Child scripts that source _log.sh already emit their own concise FAIL line(s) + log path on exit.
run_phase_script() {
    local name="$1"
    shift
    local t0=$SECONDS rc=0
    INSTALL_STEP="$name"
    ilog_step "$name"
    "$@" || rc=$?
    if (( rc != 0 )); then
        INSTALL_FAILURE_HANDLED=1
        exit "$rc"
    fi
    ilog_detail "phase done: ${name} ($(fmt_elapsed "$((SECONDS - t0))"))"
}

if [[ "${OPENLOOP_SKIP_SYSTEM_CHECK:-0}" == "1" ]]; then
    ilog_detail "skipped: system checks (OPENLOOP_SKIP_SYSTEM_CHECK=1)"
else
    run_phase_script "system checks" ./_verify_system.sh
fi

verify_available() {
    local cmd="$1"
    if ! command -v "$cmd" &> /dev/null; then
        ifail "$cmd" "FAIL: $cmd is not installed or not in PATH"
    fi
}

verify_and_install_swift() {
    if command -v swift &> /dev/null; then
        ilog_detail "swift already on PATH: $(command -v swift)"
        return 0
    fi

    # Downloads live in a temp dir — never in the repo. Removed on every exit path.
    local tmpdir
    tmpdir="$(mktemp -d 2>/dev/null)" || ifail "swift toolchain" "FAIL: swift — mktemp failed"
    SWIFTLY_TMPDIR="$tmpdir"

    ilog_detail "swift is not installed — installing via swiftly..."
    if [[ "$OSTYPE" == "darwin"* ]]; then
        ilog_detail "downloading swiftly (macOS pkg)..."
        curl --fail -o "$tmpdir/swiftly.pkg" https://download.swift.org/swiftly/darwin/swiftly.pkg
        ilog_detail "running swiftly pkg installer (current-user home)..."
        installer -pkg "$tmpdir/swiftly.pkg" -target CurrentUserHomeDirectory
        ilog_detail "initializing swiftly..."
        ~/.swiftly/bin/swiftly init --quiet-shell-followup --assume-yes
        . "${SWIFTLY_HOME_DIR:-$HOME/.swiftly}/env.sh"
        hash -r
    elif [[ "$OSTYPE" == "linux-gnu"* ]]; then
        ilog_detail "downloading swiftly (linux tarball, $(uname -m))..."
        curl --fail -o "$tmpdir/swiftly.tar.gz" "https://download.swift.org/swiftly/linux/swiftly-$(uname -m).tar.gz"
        tar zxf "$tmpdir/swiftly.tar.gz" -C "$tmpdir"
        ilog_detail "initializing swiftly..."
        "$tmpdir/swiftly" init --quiet-shell-followup --assume-yes
        . "${SWIFTLY_HOME_DIR:-$HOME/.local/share/swiftly}/env.sh"
        hash -r
    elif [[ "$OSTYPE" == "msys" || "$OSTYPE" == "cygwin" || "$OSTYPE" == "win32" ]]; then
        ilog_detail "installing Visual Studio + Swift.Toolchain via winget (Windows)..."
        winget install --id Microsoft.VisualStudio.2022.Community --exact --force --custom "--add Microsoft.VisualStudio.Component.Windows11SDK.22621 --add Microsoft.VisualStudio.Component.VC.Tools.x86.x64 --add Microsoft.VisualStudio.Component.VC.Tools.ARM64" --source winget
        winget install --id Swift.Toolchain -e --source winget
    else
        ifail "swift toolchain" "FAIL: swift — unsupported OS: $OSTYPE"
    fi
    rm -rf "$tmpdir"
    SWIFTLY_TMPDIR=""
    if ! command -v swift &> /dev/null; then
        ifail "swift toolchain" "FAIL: swift — still not on PATH after swiftly install"
    fi
    ilog_detail "swift toolchain ready: $(command -v swift)"
}

start_keepalive() {
    local img="$1" name="$2" out
    docker rm -f "$name" &> /dev/null || true
    if out="$(docker run -d --restart=unless-stopped --name="$name" "$img" tail -f /dev/null 2>&1)"; then
        ilog_detail "keepalive started: $name ($img)"
    else
        ilog_detail "WARNING: could not start keepalive $name ($img) — docker-based agent wrappers may fail: $out"
        printf 'WARN: keepalive %s (%s) failed — see %s\n' "$name" "$img" "$OPENLOOP_INSTALL_LOG" >&2
    fi
}

# A variant disabled for this install must not leave its old keepalive container running.
stop_keepalive() {
    local name="$1"
    if docker rm -f "$name" &> /dev/null; then
        ilog_detail "keepalive removed: $name (variant disabled for this install)"
    fi
}

docker_phase() {
    local rc=0
    ./_build_docker_containers.sh "$@" || rc=$?
    if (( rc != 0 )); then
        INSTALL_FAILURE_HANDLED=1
        exit "$rc"
    fi
    start_keepalive yolo_devcontainer keepalive-yolo
    if (( WITH_SWIFT || WITH_XTOOL )); then
        start_keepalive yolo_devcontainer:swift keepalive-yolo-swift
    else
        stop_keepalive keepalive-yolo-swift
    fi
    start_keepalive yolo_devcontainer:root keepalive-yolo-root
    if (( WITH_SWIFTBRIDGE )); then
        start_keepalive yolo_devcontainer:swiftbridge keepalive-yolo-swiftbridge
    else
        stop_keepalive keepalive-yolo-swiftbridge
    fi
    if (( WITH_XTOOL )); then
        start_keepalive yolo_devcontainer:xtool keepalive-yolo-xtool
    else
        stop_keepalive keepalive-yolo-xtool
    fi
}

if [[ "${OPENLOOP_SKIP_DOCKER:-0}" == "1" ]]; then
    ilog_detail "skipped: docker containers (OPENLOOP_SKIP_DOCKER=1)"
else
    verify_available docker
    run_phase "docker containers" docker_phase "$@"
fi

run_phase "swift toolchain" verify_and_install_swift

run_phase_script "build and install binaries" ./_build_and_install_local.sh

# _build_and_install_local.sh re-copies ALL wrappers; prune the openloop_* families of excluded agents and docker variants
(( WITH_CC ))          || rm -f "$HOME"/.local/bin/openloop_cc_*
(( WITH_OC ))          || rm -f "$HOME"/.local/bin/openloop_oc_*
(( WITH_MV ))          || rm -f "$HOME"/.local/bin/openloop_mv_*
(( WITH_SWIFT ))       || rm -f "$HOME"/.local/bin/openloop_*_docker-swift "$HOME"/.local/bin/openloop_*_docker-swift-*
(( WITH_SWIFTBRIDGE )) || rm -f "$HOME"/.local/bin/openloop_*_docker-swiftbridge "$HOME"/.local/bin/openloop_*_docker-swiftbridge-*
(( WITH_XTOOL ))       || rm -f "$HOME"/.local/bin/openloop_*_docker-xtool "$HOME"/.local/bin/openloop_*_docker-xtool-* "$HOME"/.local/bin/openloop_xtool_setup "$HOME"/.local/bin/ya-xtool "$HOME"/.local/bin/yz-xtool "$HOME"/.local/bin/ywa-xtool "$HOME"/.local/bin/ywz-xtool

if [[ "$OSTYPE" == "linux-gnu"* ]]; then
    # The new binaries are in ~/.local/bin — prove the bounce onto them. No killall, no detached process, no reboot.
    run_phase_script "services (linux)" ./_services_linux.sh install
else
    # macOS: launchd owns the processes; same proof, different manager.
    run_phase_script "services (macos)" ./_services_macos.sh install
fi

ilog_detail "services verified — the api and every enabled worker run the installed build; disabled workers are stopped"

PATH_ADDED=()
for f in ~/.bashrc ~/.zshrc; do
  if [[ -f "$f" ]] && ! grep -q '\.local/bin' "$f"; then
    echo '[[ -d "$HOME/.local/bin" && ! ":$PATH:" == *":$HOME/.local/bin:"* ]] && export PATH="$HOME/.local/bin:$PATH"' >> "$f"
    PATH_ADDED+=("$(basename "$f")")
  fi
done
PATH_EXPORTED=0
if [[ -d "$HOME/.local/bin" && ! ":$PATH:" == *":$HOME/.local/bin:"* ]]; then
  export PATH="$HOME/.local/bin:$PATH"
  PATH_EXPORTED=1
fi
if ((${#PATH_ADDED[@]} > 0)); then
  PATH_REPORT="PATH export added to: ${PATH_ADDED[*]}"
elif [[ "$PATH_EXPORTED" == "1" ]]; then
  PATH_REPORT="$HOME/.local/bin exported into this session (add it to your shell rc to make it permanent)"
else
  PATH_REPORT="$HOME/.local/bin already in PATH"
fi

if [[ "$OSTYPE" == "linux-gnu"* ]]; then
    API_URL="$(./_services_linux.sh url 2>/dev/null || true)"
else
    API_URL="$(./_services_macos.sh url 2>/dev/null || true)"
fi
API_URL="${API_URL:-http://localhost:54321/}"

BROWSER_OPENED=0
open_control_plane() {
    case "$OSTYPE" in
        darwin*)    open "$API_URL" >/dev/null 2>&1 ;;
        linux-gnu*) command -v xdg-open >/dev/null 2>&1 && xdg-open "$API_URL" >/dev/null 2>&1 ;;
        *)          return 1 ;;
    esac
}
if open_control_plane; then
    BROWSER_OPENED=1
fi

VERIFIED_SHORT=""
if [[ -r "$OPENLOOP_INSTALL_LOG" ]]; then
    # A missing VERIFIED line (or an unreadable log) must never fail the install — the
    # verification itself already happened in the services phase.
    VERIFIED_SHORT="$(grep -h 'VERIFIED:' "$OPENLOOP_INSTALL_LOG" 2>/dev/null | tail -n 1 | sed -nE 's/.*build \(([0-9a-f]{12})\).*/\1/p' || true)"
fi
VERIFIED_SERVICES="api + every enabled worker running the installed build"
if [[ -n "$VERIFIED_SHORT" ]]; then
    VERIFIED_SERVICES="api serving the installed build (sha ${VERIFIED_SHORT})"
fi

ilog_detail "SUCCESS: openloop installed — build: openloop · openloop-runner · openloop-api · w2; services: ${VERIFIED_SERVICES}; PATH: $PATH_REPORT; open: $API_URL (browser=$BROWSER_OPENED); total: $(fmt_elapsed "$((SECONDS - INSTALL_START_SECONDS))")"

# Best-effort smoke check — time-bounded, never blocks the install on a wedged agent.
SMOKE_CHECK_TIMEOUT_SECS=120
report_smoke_check() {
    local secs="$1" rc="$2" line
    case "$rc" in
        0)        line="smoke check: ok" ;;
        124|137)  line="smoke check: timed out after ${secs}s — footnote only, the install succeeded" ;;
        *)        line="smoke check: failed (exit $rc) — footnote only, the install succeeded" ;;
    esac
    ilog_detail "$line"
    if (( rc != 0 )); then
        printf 'WARN: %s\n' "$line" >&2
    fi
}

smoke_check_run() {
    local secs="$1"
    shift
    local rc=0
    if command -v timeout >/dev/null 2>&1; then
        timeout --kill-after=5s "$secs" "$@" || rc=$?
    else
        ilog_detail "smoke check: timeout(1) not found — running unbounded"
        "$@" || rc=$?
    fi
    report_smoke_check "$secs" "$rc"
}

# xtool one-time setup is deferred: install builds the image only. Like the
# cc_docker smoke check above, this is best-effort and never fails the
# install - it only detects the missing piece and prints the steps.
xtool_darwin_sdk_present() {
    command -v docker >/dev/null 2>&1 || return 1
    docker image inspect yolo_devcontainer:xtool >/dev/null 2>&1 || return 1
    docker run --rm yolo_devcontainer:xtool bash -c 'swift sdk list | grep -q darwin' >/dev/null 2>&1
}

xtool_setup_steps() {
    echo "One-time xtool setup (interactive - Apple login, then xcode.xip / key.p8 paths):"
    echo "  1. Download Xcode 27.1 from https://developer.apple.com/download/all/?q=Xcode"
    echo "  2. Place it at exactly $HOME/.config/xtool/xcode.xip - rename it to xcode.xip if needed (all lowercase, no version in the name)."
    echo "  3. For API Key login only: place your App Store Connect .p8 key at exactly $HOME/.config/xtool/key.p8 - rename it to key.p8 if needed (all lowercase)."
    echo "  4. Run: openloop_xtool_setup"
    echo "     Answer /home/node/.config/xtool/xcode.xip at the Path prompt."
    echo "     Answer /home/node/.config/xtool/key.p8 at the Key path prompt (API Key login only)."
}

xtool_warn_setup() {
    ilog_detail "xtool check: $1 - one-time setup needed"
    echo ""
    echo "WARN: xtool not set up yet - $1"
    xtool_setup_steps
}

report_xtool_setup() {
    if (( ! WITH_XTOOL )); then
        ilog_detail "xtool check: skipped (xtool not included in this install)"
        return 0
    fi
    if [[ "${OPENLOOP_SKIP_DOCKER:-0}" == "1" ]]; then
        ilog_detail "xtool check: skipped (OPENLOOP_SKIP_DOCKER=1 - image not built)"
        return 0
    fi
    if [[ ! -f "$HOME/.config/xtool/xcode.xip" ]]; then
        xtool_warn_setup "$HOME/.config/xtool/xcode.xip missing"
        return 0
    fi
    if [[ ! -f "$HOME/.config/xtool/data/XTLAuthToken" ]]; then
        xtool_warn_setup "$HOME/.config/xtool/data/XTLAuthToken missing"
        return 0
    fi
    if ! xtool_darwin_sdk_present; then
        xtool_warn_setup "darwin SDK not in yolo_devcontainer:xtool"
        return 0
    fi
    ilog_detail "xtool check: ok (XTLAuthToken present, darwin SDK in yolo_devcontainer:xtool)"
}

if [[ "${OPENLOOP_SKIP_DOCKER:-0}" == "1" ]]; then
    ilog_detail "cc_docker check: skipped (OPENLOOP_SKIP_DOCKER=1)"
elif (( ! WITH_CC )); then
    ilog_detail "cc_docker check: skipped (claude-code not included in this install)"
elif [ -d "$HOME/.claude" ]; then
    ilog_detail "cc_docker check: running (subscription)"
    echo ""
    echo "Smoke check (subscription):"
    smoke_check_run "$SMOKE_CHECK_TIMEOUT_SECS" openloop_cc_docker "$PWD" "$PWD/.openloop/knowledge/pirate" "how many files, not counting folders, in cur dir?" "speak like true Jack Sparrow ey" plan
else
    ilog_detail "cc_docker check: skipped (~/.claude not found)"
fi

report_xtool_setup

#
# vibe disabled - it does not have a convinient way to specify system_prompt + grant permissions to use all installed mcp tools.
#
# if [ -f "$HOME/.vibe/.env" ] || [ -f "./.vibe/.env" ]; then
#     echo "Checking mv_docker (subscription):"
#     openloop_mv_docker "$PWD" "$PWD/.openloop/knowledge/pirate" "ahoy there" "speak like true Jack Sparrow ey" "plan" || true
# fi

echo ""
if (( WITH_CC )); then
    echo "Run 'ya hi' to verify that claude-code is authenticated (subscription). Run 'ywa' to authenticate within interactive session."
fi
echo "You may need to setup auth for AI agents (opencode, claude-code). See https://openloop.mimecam.com/docs"

echo ""
echo "Cha-ching! 🪽 Installation complete 🪽. See $API_URL"
