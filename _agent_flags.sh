#!/usr/bin/env bash
# Adding an agent: extend the switch + Dockerfile ARG/install steps + install_dev.sh prune globs
# Adding a docker variant: extend the switch + _build_docker_containers.sh + install_dev.sh keepalives + prune globs

WITH_CC=0
WITH_OC=0
WITH_MV=0
WITH_SWIFT=0
WITH_SWIFTBRIDGE=0
for arg in "$@"; do
    case "$arg" in
        --with-claude-code)  WITH_CC=1 ;;
        --with-opencode)     WITH_OC=1 ;;
        --with-mistral-vibe) WITH_MV=1 ;;
        --with-swift)        WITH_SWIFT=1 ;;
        --with-swiftbridge)  WITH_SWIFTBRIDGE=1 ;;
        *)
            echo "Unknown flag: $arg" >&2
            echo "Usage: $0 [--with-claude-code] [--with-opencode] [--with-mistral-vibe] [--with-swift] [--with-swiftbridge]" >&2
            exit 1
            ;;
    esac
done

case "$WITH_CC$WITH_OC$WITH_MV$WITH_SWIFT$WITH_SWIFTBRIDGE" in
    [01][01][01][01][01]) ;;
    *)
        echo "ASSERT: WITH_CC/WITH_OC/WITH_MV/WITH_SWIFT/WITH_SWIFTBRIDGE must each be 0 or 1, got $WITH_CC/$WITH_OC/$WITH_MV/$WITH_SWIFT/$WITH_SWIFTBRIDGE" >&2
        exit 1
        ;;
esac
