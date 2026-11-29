#!/usr/bin/env bash
# _check_js.sh - the web frontend check gate (no build step, no manifest: the Public/ scripts are plain window globals).
# 1. syntax: node --check on every Sources/api/Public/*.js  2. types: tsc --strict --checkJs on the typed seam contracts (typed= below)
# 3. the button wall: button-preview.html's inline <script>, extracted and run through both tiers.
# 4. relative assets: no <script src="/x"> / <link rel="stylesheet" href="/x"> in any page.
# 5. one face per view: ideas.html links ideas.css, notifications.html links notifications.css, and neither carries a <style> — a view's face is one source, never a twin.
# 6. one switch markup: index.html, ideas.html, new.html and notifications.html hand-write the same nav.view-switch — the string pin compares them where no browser looks (the aria-current mark is each page's own seat, so it is stripped before the compare and counted once per wearer), the badge rides exactly one seat on every wearer, runningbadge.js loads before viewswitch.js (the mount reads the count kit), and the notifications seat stays the nav's last (the badge overhangs it).
# 7. one home for the count: no page and no script carries the retired rail bell (#notif-badge / .notif-count) or the retired title pill (#unread-pill / .unread-pill) — the unread count lives on the switch's notifications seat as viewswitch.css's .vs-count, and a well-meaning paste is the only way it comes back. The /api/instances poller inventory is pinned too: a poller feeds the count or is allow-listed, so a new one can never ship a blank badge.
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

typed=(countdown.js esc.js beacon.js runningbadge.js idealever.js agetime.js placeholder.js runtimer.js sanity.js header.js viewswitch.js new.js)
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

node -e '
    const fs = require("fs"), path = require("path");
    const faces = [["ideas.html", "ideas.css"], ["notifications.html", "notifications.css"]];
    for (const [page, sheet] of faces) {
        const html = fs.readFileSync(path.join(process.argv[1], page), "utf8");
        const links = [...html.matchAll(/<link\b[^>]*>/g)].map(m => m[0]);
        if (!links.some(tag => /rel="stylesheet"/.test(tag) && tag.includes("href=\"" + sheet + "\""))) {
            console.error(page + " does not link " + sheet + " - the view lost its face");
            process.exit(1);
        }
        if (/<style[\s>]/.test(html)) {
            console.error(page + " carries a <style> block - the view grew a second face; " + sheet + " is the only source");
            process.exit(1);
        }
    }
' "$public" || { echo "check-js: FAILED - a view face is not one source (link its sheet, carry no <style>)" >&2; fail=1; }

# TODO(face): new.html still carries three inline rules (the [data-view-pane][hidden] cascade, the two panes' shared stage rule, the .app-brand row rule) — move them into a sheet and extend the pin above to new.html in the same change, re-pointing new.js's precedes(sheets, face, HOST_SHEET) and hostRules(); the pane owner's call. (The stage rule grew a second selector for the notifications pane; its home did not move.)

node -e '
    const fs = require("fs"), path = require("path");
    const wearers = ["index.html", "ideas.html", "new.html", "notifications.html"];
    const mark = / aria-current="page"/g;
    const navOf = file => {
        const html = fs.readFileSync(path.join(process.argv[1], file), "utf8");
        const m = html.match(/<nav class="view-switch"[^>]*>[\s\S]*?<\/nav>/);
        if (!m) { console.error(file + " carries no nav.view-switch - the rail lost its switch"); process.exit(1); }
        return m[0].replace(/\s+/g, " ").trim();
    };
    const navs = wearers.map(navOf);
    // the mark is each page\x27s own seat, never drift: compare the navs with it stripped, then count one mark per wearer
    const bare = navs.map(nav => nav.replace(mark, ""));
    if (new Set(bare).size !== 1) {
        console.error("the view switch is not one markup across " + wearers.join(", ") + ":");
        wearers.forEach((file, i) => console.error("  " + file + " -> " + bare[i]));
        process.exit(1);
    }
    const unmarked = wearers.filter((file, i) => [...navs[i].matchAll(mark)].length !== 1);
    if (unmarked.length) {
        console.error("the switch marks exactly one seat per page - read none or two on: " + unmarked.join(", "));
        process.exit(1);
    }
    const badge = /<span class="vs-count" hidden aria-hidden="true"><\/span>/g;
    const worn = navs.map(nav => [...nav.matchAll(badge)].length);
    if (worn.some(count => count !== 1)) {
        console.error("the unread count rides exactly one seat on every wearer - read " + worn.join(", ") + " across " + wearers.join(", "));
        process.exit(1);
    }
    // the badge rests on two rails nothing else pins: the count kit must be loaded before the switch mounts, and the seat it overhangs must stay the nav\x27s last
    const scriptsOf = file => [...fs.readFileSync(path.join(process.argv[1], file), "utf8").matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
    const lateKit = wearers.filter(file => {
        const order = scriptsOf(file);
        return order.indexOf("runningbadge.js") === -1 || order.indexOf("viewswitch.js") === -1
            || order.indexOf("runningbadge.js") > order.indexOf("viewswitch.js");
    });
    if (lateKit.length) {
        console.error("runningbadge.js loads before viewswitch.js on every wearer - the mount reads the one fleet sum, or throws: " + lateKit.join(", "));
        process.exit(1);
    }
    const seatsOf = navs.map(nav => [...nav.matchAll(/data-view="([^"]+)"/g)].map(m => m[1]));
    const notLast = wearers.filter((file, i) => seatsOf[i][seatsOf[i].length - 1] !== "notifications");
    if (notLast.length) {
        console.error("the notifications seat is the nav\x27s last on every wearer - .vs-count overhangs that seat by 8px: " + notLast.join(", "));
        process.exit(1);
    }
' "$public" || { echo "check-js: FAILED - four pages wear the switch, so its markup is one source (drift above)" >&2; fail=1; }

node -e '
    const fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    const retired = /notif-badge|notif-count|unread-pill|unread_pill|unreadPill/;
    const blockComment = /\/\*[\s\S]*?\*\//g;
    const pages = ["index.html", "ideas.html", "new.html", "notifications.html"];
    const files = fs.readdirSync(dir).filter(file => /\.(html|css|js)$/.test(file));
    const rulesOf = file => fs.readFileSync(path.join(dir, file), "utf8").replace(blockComment, "");
    const risen = files.filter(file => retired.test(rulesOf(file)));
    if (risen.length) { console.error("the retired counters are back in: " + risen.join(", ") + " - the unread count has one home, the switch seat"); process.exit(1); }
    const sheet = fs.readFileSync(path.join(dir, "viewswitch.css"), "utf8");
    if (!/\.vs-count\[hidden\]\s*\{\s*display:\s*none;?\s*\}/.test(sheet)) {
        console.error("viewswitch.css must declare .vs-count[hidden] { display: none; } itself - the UA rule is 0,1,0 and loses to any kit display");
        process.exit(1);
    }
    const face = sheet.match(/\.vs-count\s*\{[^}]*\}/);
    if (face === null) { console.error("viewswitch.css declares no .vs-count rule - the badge has no face to read"); process.exit(1); }
    if (!/background:\s*var\(--btn-danger-deep\)/.test(face[0]) || !/box-shadow:[^;]*var\(--hdr-surface\)/.test(face[0])) {
        console.error(".vs-count reads var(--btn-danger-deep) for its fill and var(--hdr-surface) for its notch - the one red in both rooms, the rail'"'"'s own surface, never --accent-red (the failure ink)");
        process.exit(1);
    }
    const skinned = files.filter(file => file.endsWith(".css") && file !== "viewswitch.css" && /vs-count/.test(rulesOf(file)));
    if (skinned.length) { console.error("no page sheet mentions .vs-count - the count has one painter: " + skinned.join(", ")); process.exit(1); }
    const FEEDERS = ["app.js", "ideas.js", "notifications.js"];
    const unfed = FEEDERS.filter(file => !/countUnread\(/.test(fs.readFileSync(path.join(dir, file), "utf8")));
    if (unfed.length) { console.error("every page that polls /api/instances feeds the count - missing in: " + unfed.join(", ")); process.exit(1); }
    // the poller inventory is a pin, not a list: a poller that neither feeds the count nor is allow-listed below is a blank badge with no red line anywhere
    const SWITCHLESS = { "graph.js": "graph.html", "workflow-log.js": "workflow-log.html" }; // their pages carry no nav.view-switch
    const pollers = files.filter(file => file.endsWith(".js") && /[\x27"\x60]\/api\/instances[\x27"\x60]/.test(rulesOf(file)));
    const unlisted = pollers.filter(file => !FEEDERS.includes(file) && !(file in SWITCHLESS) && file !== "new.js"); // new.js stubs the fleet road for its door; the host\x27s guests feed the count
    if (unlisted.length) { console.error("a poller joined the fleet road without joining the count - feed it countUnread or allow-list it here: " + unlisted.join(", ")); process.exit(1); }
    const grew = Object.entries(SWITCHLESS).filter(([, page]) => /nav class="view-switch"/.test(fs.readFileSync(path.join(dir, page), "utf8")));
    if (grew.length) { console.error("a switch-less poller mounted the switch - it joins the wearers AND the feeders in one change: " + grew.map(([file]) => file).join(", ")); process.exit(1); }
    const unbadged = pages.filter(page => !/vs-count/.test(fs.readFileSync(path.join(dir, page), "utf8")));
    if (unbadged.length) {
        console.error("every switch wearer carries the badge markup - read none on: " + unbadged.join(", "));
        process.exit(1);
    }
' "$public" || { echo "check-js: FAILED - one count, one home: the retired bell and pill stay gone and the seat keeps its painter (drift above)" >&2; fail=1; }

if (( fail )); then echo "check-js: FAILED" >&2; exit 1; fi
echo "check-js: all green"
