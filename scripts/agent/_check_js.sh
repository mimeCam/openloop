#!/usr/bin/env bash
# _check_js.sh - the web frontend check gate (no build step, no manifest: the Public/ scripts are plain window globals).
# 1. syntax: node --check on every Sources/api/Public/*.js  2. types: tsc --strict --checkJs on the typed seam contracts (typed= below)
# 3. the button wall: button-preview.html's inline <script>, extracted and run through both tiers.
# 4. relative assets: no <script src="/x"> / <link rel="stylesheet" href="/x"> in any page.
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

typed=(countdown.js esc.js beacon.js runningbadge.js idealever.js agetime.js placeholder.js runtimer.js sanity.js)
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

# file:// resolves an ABSOLUTE asset path to the filesystem root, so it silently never loads.
# concatenation, never a template literal: a dollar-brace inside these single quotes reads as a shell expansion (SC2016).
node -e '
    const fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    const strays = [];
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".html"))) {
        const html = fs.readFileSync(path.join(dir, file), "utf8");
        for (const m of html.matchAll(/<(script|link)\b[^>]*\b(?:src|href)="\/[^"]*"[^>]*>/g)) {
            if (m[1] === "link" && !/rel="stylesheet"/.test(m[0])) continue;
            strays.push(file + ": " + m[0].slice(0, 70));
        }
    }
    if (strays.length) { console.error(strays.join("\n")); process.exit(1); }
' "$public" || { echo "check-js: FAILED - absolute asset path(s) above - the file:// gate cannot load them" >&2; fail=1; }

if (( fail )); then echo "check-js: FAILED" >&2; exit 1; fi
echo "check-js: all green"
