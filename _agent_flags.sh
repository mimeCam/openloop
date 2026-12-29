#!/usr/bin/env bash
# Single source of truth for the available --with-* options (one line per option,
# flag first). Used by failure messages that need to tell the user what they can pick.
agent_flag_options() {
    printf '%s\n' \
        '  --with-claude-code   claude-code agent (default when no flags are given)' \
        '  --with-opencode      opencode agent (opt-in)' \
        '  --with-mistral-vibe  mistral-vibe agent (opt-in)' \
        '  --with-swift         swift docker variant (default: ON)' \
        '  --with-swiftbridge   swiftbridge docker variant (opt-in)' \
        '  --with-xtool         xtool docker variant (opt-in, implies --with-swift; one-time openloop_xtool_setup after install)'
}

# Adding an agent: extend the switch + Dockerfile ARG/install steps + install_dev.sh prune globs
# Adding a docker variant: extend the switch + _build_docker_containers.sh + install_dev.sh keepalives + prune globs

WITH_CC=0
WITH_OC=0
WITH_MV=0
WITH_SWIFT=0
WITH_SWIFTBRIDGE=0
WITH_XTOOL=0
for arg in "$@"; do
    case "$arg" in
        --with-claude-code)  WITH_CC=1 ;;
        --with-opencode)     WITH_OC=1 ;;
        --with-mistral-vibe) WITH_MV=1 ;;
        --with-swift)        WITH_SWIFT=1 ;;
        --with-swiftbridge)  WITH_SWIFTBRIDGE=1 ;;
        --with-xtool)        WITH_XTOOL=1 ;;
        *)
            echo "Unknown flag: $arg" >&2
            echo "Usage: $0 [--with-claude-code] [--with-opencode] [--with-mistral-vibe] [--with-swift] [--with-swiftbridge] [--with-xtool]" >&2
            exit 1
            ;;
    esac
done

case "$WITH_CC$WITH_OC$WITH_MV$WITH_SWIFT$WITH_SWIFTBRIDGE$WITH_XTOOL" in
    [01][01][01][01][01][01]) ;;
    *)
        echo "ASSERT: WITH_CC/WITH_OC/WITH_MV/WITH_SWIFT/WITH_SWIFTBRIDGE/WITH_XTOOL must each be 0 or 1, got $WITH_CC/$WITH_OC/$WITH_MV/$WITH_SWIFT/$WITH_SWIFTBRIDGE/$WITH_XTOOL" >&2
        exit 1
        ;;
esac
