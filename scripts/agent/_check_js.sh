#!/usr/bin/env bash
# _check_js.sh - the web frontend check gate (no build step, no manifest: the Public/ scripts are plain window globals).
# 1. syntax: node --check on every Sources/api/Public/*.js  2. types: tsc --strict --checkJs on the typed seam contracts (typed= below)
# 3. the button wall: button-preview.html's inline <script>, extracted and run through both tiers.
# Legacy bodies stay guarded at runtime (instanceof fail-loud), not typed - do not bulk-migrate here.
set -o errexit
set -o nounset
set -o pipefail

here="$(cd "$(dirname "$0")" && pwd)"   # scripts/agent
root="$(cd "$here/../.." && pwd)"       # repo root
[ -f "$root/Package.swift" ] || { echo "check-js: repo root not found at $root (script moved out of scripts/agent/?)" >&2; exit 1; }
public="$root/Sources/api/Public"

fail=0
for js in "$public"/*.js; do
    node --check "$js" || fail=1
done

typed=(countdown.js esc.js beacon.js runningbadge.js idealever.js agetime.js placeholder.js runtimer.js)
for js in "${typed[@]}"; do
    tsc --allowJs --checkJs --noEmit --strict --target es2022 --lib es2022,dom "$public/$js" || fail=1
done

wall_js="$(mktemp -d)/button-preview.wall.js"
node -e '
    const fs = require("fs");
    const html = fs.readFileSync(process.argv[1], "utf8");
    const m = html.match(/<script>([\s\S]*)<\/script>/);
    if (!m) process.exit(1);
    fs.writeFileSync(process.argv[2], m[1]);
' "$public/button-preview.html" "$wall_js" || fail=1
node --check "$wall_js" || fail=1
tsc --allowJs --checkJs --noEmit --strict --target es2022 --lib es2022,dom "$wall_js" || fail=1

if (( fail )); then echo "check-js: FAILED" >&2; exit 1; fi
echo "check-js: all green"
