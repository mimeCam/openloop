#!/usr/bin/env bash
# _check_css.sh - stylelint gate for the shared sheets (kit= below) — the kits plus the two view faces two pages wear (ideas.css, notifications.css); page-private sheets are phase 2 per the seat-flip ladder.
# Full stylelint-config-standard minus the house-dialect axes (the nulls in sl.house.json, calibrated against the pre-existing kit).
# Self-hosted tooling: stylelint 17 resolves the config's "extends" from the process cwd — the run must start inside this folder's _node_tools/stylelint (a bare npx cache copy or a global install breaks the extend silently).
set -o errexit
set -o nounset
set -o pipefail

here="$(cd "$(dirname "$0")" && pwd)"   # scripts/agent
root="$(cd "$here/../.." && pwd)"       # repo root
[ -f "$root/Package.swift" ] || { echo "check-css: repo root not found at $root (script moved out of scripts/agent/?)" >&2; exit 1; }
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

kit=(button.css field.css beacon.css countdown.css placeholder.css idealever.css runningbadge.css runtimer.css panel.css cell.css header.css viewswitch.css ideas.css notifications.css)
fail=0
cd "$tools"
for css in "${kit[@]}"; do
    ./node_modules/.bin/stylelint --config "$cfg" "$public/$css" || fail=1
done

if (( fail )); then echo "check-css: FAILED" >&2; exit 1; fi
echo "check-css: all green (${#kit[@]} kit sheets)"
