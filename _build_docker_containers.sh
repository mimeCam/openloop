#!/usr/bin/env bash
#

set -o errexit
set -o nounset
set -o pipefail
if [[ "${TRACE-0}" == "1" ]]; then
    set -o xtrace
fi

cd "$(dirname "$0")"

. ./_log.sh
init_install_log "docker containers"
trap 'on_install_exit' EXIT

INSTALL_STEP="docker containers"

. ./_agent_flags.sh
if [ $# -eq 0 ]; then
    WITH_SWIFT=1
fi
if (( WITH_XTOOL )); then
    WITH_SWIFT=1
fi

ilog_detail "Docker variants: base=1 root=1 swift=$WITH_SWIFT swiftbridge=$WITH_SWIFTBRIDGE xtool=$WITH_XTOOL"

# Not an array (bash 3.2 + set -u errors on empty array expansion); unquoted so empty expands to no args
BASE_BUILD_ARGS=""
# No agent flags = no build args = Dockerfile ARG defaults (all agents) apply
if (( WITH_CC + WITH_OC + WITH_MV )); then
    BASE_BUILD_ARGS="--build-arg WITH_CLAUDE_CODE=$WITH_CC --build-arg WITH_OPENCODE=$WITH_OC --build-arg WITH_VIBE=$WITH_MV"
fi

build_image() {
    local dockerfile="$1" tag="$2"
    INSTALL_STEP="docker build $tag"
    ilog_detail "building $tag ($dockerfile)"
    docker build -f "$dockerfile" -t "$tag" $BASE_BUILD_ARGS . 2>&1 | ilog_raw
}

BUILT_IMAGES="yolo_devcontainer"
build_image "Dockerfile.devcontainer" "yolo_devcontainer"

if (( WITH_SWIFT )); then
    build_image "Dockerfile.devcontainer-swift" "yolo_devcontainer:swift"
    BUILT_IMAGES="$BUILT_IMAGES yolo_devcontainer:swift"
else
    ilog_detail "skipping yolo_devcontainer:swift (WITH_SWIFT=0)"
fi

build_image "Dockerfile.devcontainer-root" "yolo_devcontainer:root"
BUILT_IMAGES="$BUILT_IMAGES yolo_devcontainer:root"

if (( WITH_SWIFTBRIDGE )); then
    #
    # Build SwiftBridge variant
    # SwiftBridge - access hosting OS commands (over TCP) from inside docker container
    #
    build_image "Dockerfile.devcontainer-swiftbridge" "yolo_devcontainer:swiftbridge"
    BUILT_IMAGES="$BUILT_IMAGES yolo_devcontainer:swiftbridge"

    # #
    # mkdir -p ~/.local/bin
    # REPO_SERVER="$REPO/swiftbridge-server:release"
    # docker pull "$REPO_SERVER"
    # docker cp $(docker create --rm "$REPO_SERVER"):/usr/local/bin/SwiftBridgeServer ~/.local/bin/swiftbridge-server
else
    ilog_detail "skipping yolo_devcontainer:swiftbridge (WITH_SWIFTBRIDGE=0)"
fi

if (( WITH_XTOOL )); then
    #
    # Build xtool variant only (xtool binary). The one-time interactive
    # `xtool setup` (Apple login / 2FA / xcode.xip / key.p8) is deferred until after
    # install: scripts/yolo/openloop_xtool_setup runs it on the host and
    # docker-commits the darwin SDK into yolo_devcontainer:xtool. Install
    # must not prompt here (non-TTY runs would fail), and install_dev.sh
    # warns at the end when ~/.config/xtool/data/XTLAuthToken is missing.
    #
    build_image "Dockerfile.devcontainer-xtool" "yolo_devcontainer:xtool"
    BUILT_IMAGES="$BUILT_IMAGES yolo_devcontainer:xtool"
else
    ilog_detail "skipping yolo_devcontainer:xtool (WITH_XTOOL=0)"
fi

ilog_detail "SUCCESS: docker images built: $BUILT_IMAGES"
