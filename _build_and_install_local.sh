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
init_install_log "build and install binaries"
trap 'on_install_exit' EXIT

INSTALL_STEP="build and install binaries"

# Copy beside the target, then rename — atomic, no missing/half-written window.
install_product() {
    local name="$1"
    local built="$2"
    local dest="$HOME/.local/bin/$name"
    local tmp="$HOME/.local/bin/.$name.new"

    cp "$built" "$tmp"
    chmod +x "$tmp"
    mv -f "$tmp" "$dest"
    ilog_detail "installed $name -> $dest"
}

rebuild() {
    local EXECUTABLE_NAME="$1"
    local NEW_NAME="${2:-}"
    local WORKING_NAME="$EXECUTABLE_NAME"

    local BUILD_DIR=".build/release"

    INSTALL_STEP="swift build --product $EXECUTABLE_NAME"
    ilog_detail "building $EXECUTABLE_NAME (release)"
    swift build \
        -Xswiftc -strict-concurrency=minimal \
        -c release --product "$EXECUTABLE_NAME" 2>&1 | ilog_raw

    if [[ -n "$NEW_NAME" ]]; then
        mv "$BUILD_DIR/$EXECUTABLE_NAME" "$BUILD_DIR/$NEW_NAME"
        WORKING_NAME="$NEW_NAME"
    fi

    INSTALL_STEP="install $WORKING_NAME"
    install_product "$WORKING_NAME" "$BUILD_DIR/$WORKING_NAME"
}

main() {
    if [ $# -lt 1 ] || [ $# -gt 2 ]; then
        echo "Usage: $0 <target> [new_name]"
        exit 1
    fi
    rebuild "$1" "${2:-}"
}

if [ "${1:-}" == "clean" ]; then
    # Apple's swift builder often uses stale build artefacts
    # and fails to recognize changes to src code
    rm -rf .build/release
    rm -rf .build/arm64-apple-macosx/release
    # rm -rf .build/index-build
fi

mkdir -p "$HOME/.local/bin"

INSTALL_STEP="copy agent wrappers + Public assets"
ilog_detail "copying agent wrappers to $HOME/.local/bin"
cp scripts/yolo/* "$HOME/.local/bin/"
# rm -rf $HOME/.local/bin/Public
ilog_detail "copying Public assets to $HOME/.local/bin/Public"
cp -r Sources/api/Public "$HOME/.local/bin/"

INSTALL_STEP="rewrite DOCKER in agent wrappers"
ilog_detail "rewriting \$DOCKER in agent wrappers"
# Rewriting `docker` to full path to docker binary. openloop-api/runner are launched by LaunchAgent on mac that sets minimal PATH. `whereis` also fails when running with minimal PATH.
DOCKER=""
for candidate in /usr/bin/docker /usr/local/bin/docker /opt/homebrew/bin/docker; do
    if [ -x "$candidate" ]; then
        DOCKER="$candidate"
        break
    fi
done
if [ -z "$DOCKER" ]; then
    DOCKER=$(command -v docker 2>/dev/null || true)
fi
if [ -n "$DOCKER" ]; then
    for f in "$HOME/.local/bin/"*-base; do
        if [ -f "$f" ]; then
            if [[ "$OSTYPE" == "darwin"* ]]; then
                sed -i '' "s|\$DOCKER|$DOCKER|g" "$f"
            else
                sed -i "s|\$DOCKER|$DOCKER|g" "$f"
            fi
        fi
    done
    ilog_detail "DOCKER rewritten to $DOCKER"
else
    ilog_detail "WARNING: no docker binary found — agent wrappers keep \$DOCKER unrewritten (docker-based agents will fail)"
fi

INSTALL_STEP="build + install openloop"
main "openloop"
INSTALL_STEP="build + install runner"
main "runner" "openloop-runner"
INSTALL_STEP="build + install api"
main "api" "openloop-api"
INSTALL_STEP="build + install w2"
main "w2"

case "$OSTYPE" in
    linux-gnu*) SERVICE_CMD="Linux: ./_services_linux.sh install" ;;
    darwin*)    SERVICE_CMD="macOS: ./_services_macos.sh install" ;;
    *)          SERVICE_CMD="(this platform: see README)" ;;
esac

ilog_detail "SUCCESS: binaries are in ~/.local/bin. Services are restarted separately ($SERVICE_CMD) — never kill them by hand."
