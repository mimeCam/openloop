#!/usr/bin/env bash
# _check_css.sh - stylelint gate for the shared sheets (kit= below) — the kits plus the two view faces (ideas.css, notifications.css); page-private sheets are phase 2 per the seat-flip ladder.
# Full stylelint-config-standard minus the house-dialect axes (the nulls in sl.house.json, calibrated against the pre-existing kit).
# Self-hosted tooling: stylelint 17 resolves the config's "extends" from the process cwd — the run must start inside this folder's _node_tools/stylelint (a bare npx cache copy or a global install breaks the extend silently).
set -o errexit
set -o nounset
set -o pipefail

here="$(cd "$(dirname "$0")" && pwd)"   # scripts/agent
root="$(cd "$here/../.." && pwd)"       # repo root
[ -f "$root/Package.swift" ] || { echo "check-css: repo root not found at $root (script moved out of scripts/agent/?)" >&2; exit 1; }

readonly LINT_SKIP_SUFFIX=" (shellcheck lint SKIPPED - shellcheck not on this machine)"
readonly LINT_SKIP_MESSAGE="shellcheck lint SKIPPED - shellcheck not on this machine (install shellcheck to run it)"
readonly LINT_FINDINGS_LINE="FAILED - shellcheck findings above"

# lint leg
fail=0
lint_failed=0
lint_skip=""
if command -v shellcheck >/dev/null 2>&1; then
    if ! shellcheck "$0" >&2; then fail=1; lint_failed=1; fi
else
    lint_skip="$LINT_SKIP_SUFFIX"
    echo "check-css: $LINT_SKIP_MESSAGE"
fi

public="$root/Sources/api/Public"
tools="$here/_node_tools/stylelint"

if [ ! -x "$tools/node_modules/.bin/stylelint" ]; then
    echo "check-css: bootstrapping stylelint into $tools (once)…"
    npm i --prefix "$tools" --silent stylelint stylelint-config-standard
fi

cfg="$tools/sl.house.json"                # .json suffix: cosmiconfig picks its loader by extension
cat > "$cfg" <<'JSON'
{
  "extends": "stylelint-config-standard",
  "rules": {
    "comment-empty-line-before": null,
    "rule-empty-line-before": null,
    "at-rule-empty-line-before": null,
    "declaration-empty-line-before": null,
    "custom-property-empty-line-before": null,
    "declaration-block-single-line-max-declarations": null,
    "color-function-notation": null,
    "alpha-value-notation": null,
    "color-function-alias-notation": null,
    "selector-not-notation": null,
    "media-feature-range-notation": null,
    "property-no-vendor-prefix": null,
    "no-descending-specificity": null,
    "selector-class-pattern": "^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:--[a-z0-9]+)*$"
  }
}
JSON

kit=(button.css field.css beacon.css countdown.css placeholder.css idealever.css runningbadge.css runtimer.css panel.css cell.css tiles.css filter.css header.css viewswitch.css ideas.css notifications.css blocks.css prompt.css slopsans.css jump-rail.css)
cd "$tools"
for css in "${kit[@]}"; do
    ./node_modules/.bin/stylelint --config "$cfg" "$public/$css" || fail=1
done

if (( fail )); then
    if (( lint_failed )); then echo "check-css: $LINT_FINDINGS_LINE" >&2; fi
    echo "check-css: FAILED" >&2
    exit 1
fi
echo "check-css: all green (${#kit[@]} kit sheets)${lint_skip}"
