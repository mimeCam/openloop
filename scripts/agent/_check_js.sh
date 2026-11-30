#!/usr/bin/env bash
# _check_js.sh - the web frontend check gate (no build step, no manifest: the Public/ scripts are plain window globals).
# 1. syntax: node --check on every Sources/api/Public/*.js  2. types: tsc --strict --checkJs on the typed seam contracts (typed= below)
# 3. the button wall: button-preview.html's inline <script>, extracted and run through both tiers.
# 4. relative assets: no <script src="/x"> / <link rel="stylesheet" href="/x"> in any page.
# 5. one face per view: ideas.html links ideas.css, notifications.html links notifications.css, and neither carries a <style> — a view's face is one source, never a twin.
# 6. one switch markup: index.html, ideas.html, new.html and notifications.html hand-write the same nav.view-switch — the string pin compares them where no browser looks (the aria-current mark is each page's own seat, so it is stripped before the compare and counted once per wearer), the badge rides exactly one seat on every wearer, runningbadge.js loads before viewswitch.js (the mount reads the count kit), and the notifications seat stays the nav's last (the badge overhangs it).
# 7. one home for the count: no page and no script carries the retired rail bell (#notif-badge / .notif-count) or the retired title pill (#unread-pill / .unread-pill) — the unread count lives on the switch's notifications seat as viewswitch.css's .vs-count, and a well-meaning paste is the only way it comes back. The /api/instances poller inventory is pinned too: a poller feeds the count or is allow-listed, so a new one can never ship a blank badge.
# 8. one home for the poll chip: on the four rail pages every .countdown-chip rides a .hdr-right slot and CLOSES it (nothing to its right, ever), the chip is one markup modulo its per-wearer id, and the ids stay per-wearer — #refreshCountdown is the ideas chip's button, never a second element on another page. graph.html is no wearer: its chip closes a private toolbar (.gt-right), not a .hdr rail.
# 9. one home for the brand row: no page <style> and no sheet but styles.css selects .app-brand — the name-block spacing is one source, so the rail holds one horizon across the view swap.
# 10. one home for the running badge: every .running-badge in every page carries an id and rides a .hdr-right slot — never .hdr-left, never a stray div — alone in its slot and before that slot's .countdown-chip; on a page with several right clusters its id names its pane (BADGE_PANE is the row, the ntf- prefix the notifications pane's). The scan reads markup with no page list — a page that wears no badge is no wearer.
# 11. one home for the run timer: every .rt inside a rail carries an id and rides a .hdr-right slot — never .hdr-left, never a stray — alone in its slot and followed by that slot's .running-badge; on a page with several right clusters its id names its pane (TIMER_PANE is the row, the ntf- prefix the notifications pane's). The scan reads the rail only (the log rows' .rt seats are body content) and no page list — a page that wears no timer is no wearer. Twins of the seat: index.html, new.html's index pane, notifications.html, new.html's notifications pane.
# 12. one home for the badge skin: runningbadge.css carries every whole-selector .running-badge rule and exactly one @media (max-width: 360px) rung, after its base block — the rung is visually hidden (position + clip), never display:none, so role=status keeps announcing the count where 400% zoom lands; no other sheet and no page <style> writes a whole-selector .running-badge rule (a scoped room token — .ntf-room .running-badge — is another rule with another job, and #ntf-running-badge[hidden] is the door's rest: the pin reads selector TEXT, so neither is a wound); and every whole-selector rule in that sheet sits under a scope the pin names — the bare rule, the rung or the reduced-motion stamp — so a rule under a new at-scope wounds instead of passing unseen.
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

# TODO(face): new.html still carries two inline rules (the [data-view-pane][hidden] cascade, the two panes' shared stage rule with its phone override) — move them into a sheet and extend the pin above to new.html in the same change, re-pointing new.js's precedes(sheets, face, HOST_SHEET) and hostRules(); the pane owner's call. (The stage rule grew a second selector for the notifications pane; its home did not move.)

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

node -e '
    const fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    const WEARERS = {
        "index.html": ["refreshBtn"],
        "ideas.html": ["refreshCountdown"],
        "notifications.html": ["ntf-refreshCountdown"],
        "new.html": ["refreshBtn", "refreshCountdown", "ntf-refreshCountdown"],
    };
    const RAIL_PAGE_PROBE = /<div class="hdr-right"/;
    const SLOT_SCAN = new RegExp(RAIL_PAGE_PROBE.source + "[^>]*>", "g");
    const CHIP = /<button\b[^>]*class="countdown-chip"[^>]*>[\s\S]*?<\/button>/g;
    const DIV = /<div\b[^>]*>|<\/div>/g;
    const NOTE = /<!--[\s\S]*?-->/g;
    const WOUND_TAIL_CHARS = 40;
    const MARK_QUOTE_CHARS = 90;

    /** @param {string} html @param {number} from @returns {{ start: number, inner: string, close: number }} */
    function slotOf(html, from) {
        let depth = 1;
        DIV.lastIndex = from;
        for (let m = DIV.exec(html); m; m = DIV.exec(html)) {
            depth += m[0] === "</div>" ? -1 : 1;
            if (depth === 0) return { start: from, inner: html.slice(from, m.index), close: m.index };
        }
        throw new Error("an .hdr-right slot never closes");
    }

    /** @param {string} markup @returns {string} */
    function bareChip(markup) {
        return markup.replace(NOTE, "").replace(/\bid="[^"]*"/g, "").replace(/\s+\/>/g, "/>").replace(/>\s+</g, "><").replace(/\s+/g, " ").trim();
    }

    /** @param {string} file @param {RegExpMatchArray[]} chips @param {string[]} wounds @returns {string[]} */
    function wornIds(file, chips, wounds) {
        /** @type {string[]} */ const ids = [];
        for (const chip of chips) {
            const id = chip[0].slice(0, chip[0].indexOf(">")).match(/\bid="([^"]+)"/);
            if (id === null) { wounds.push(file + ": a .countdown-chip carries no id - every wearer reads its own chip by id"); continue; }
            ids.push(id[1]);
        }
        return ids;
    }

    const wounds = [], marks = new Set();
    for (const [file, ids] of Object.entries(WEARERS)) {
        const html = fs.readFileSync(path.join(dir, file), "utf8");
        const slots = [...html.matchAll(SLOT_SCAN)].map(m => slotOf(html, m.index + m[0].length));
        const chips = [...html.matchAll(CHIP)];
        const worn = wornIds(file, chips, wounds);
        if (worn.slice().sort().join() !== ids.slice().sort().join()) {
            wounds.push(file + " wears the wrong chip ids - read [" + worn.join(", ") + "], want [" + ids.join(", ") + "]");
        }
        chips.forEach(chip => {
            const seat = slots.find(slot => chip.index >= slot.start && chip.index + chip[0].length <= slot.close);
            if (!seat) { wounds.push(file + ": a .countdown-chip sits outside every .hdr-right slot - it opens the left cluster or a stray div"); return; }
            const tail = seat.inner.slice(chip.index + chip[0].length - seat.start).replace(NOTE, "").trim();
            if (tail !== "") wounds.push(file + ": a .countdown-chip does not close its .hdr-right slot - read after it: " + tail.slice(0, WOUND_TAIL_CHARS));
            marks.add(bareChip(chip[0]));
        });
    }
    const railPages = fs.readdirSync(dir).filter(/** @param {string} file */ file => file.endsWith(".html") && RAIL_PAGE_PROBE.test(fs.readFileSync(path.join(dir, file), "utf8")));
    const undeclared = railPages.filter(/** @param {string} file */ file => !(file in WEARERS));
    if (undeclared.length) wounds.push("a page carries a .hdr-right slot but is no declared chip wearer - add its row to WEARERS: " + undeclared.join(", "));
    if (marks.size !== 1) {
        wounds.push("the chip is not one markup across the rail pages:");
        marks.forEach(mark => wounds.push("  " + mark.slice(0, MARK_QUOTE_CHARS)));
    }
    if (wounds.length) { console.error(wounds.join("\n")); process.exit(1); }
' "$public" || { echo "check-js: FAILED - one chip, one home: it closes .hdr-right on every rail page, in one markup (drift above)" >&2; fail=1; }

node -e '
    const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    assert(dir !== undefined, "the pin reads a directory - pass Sources/api/Public as its argument");
    const BADGE = /<span\b[^>]*\bclass="running-badge"[^>]*>/g;
    const CHIP = /<button\b[^>]*\bclass="countdown-chip"[^>]*>/g;
    const SLOT = { left: /<div class="hdr-left"[^>]*>/g, right: /<div class="hdr-right"[^>]*>/g };
    const DIV = /<div\b[^>]*>|<\/div>/g, SPAN = /<span\b[^>]*>|<\/span>/g, NOTE = /<!--[\s\S]*?-->/g;
    /** @type {{ [id: string]: string | undefined }} */
    const BADGE_PANE = { "running-badge": "index", "ntf-running-badge": "notifications" };
    /** @typedef {{ start: number, close: number, side: "left" | "right", pane: string | null }} Slot */
    /** @typedef {{ id: string | null, end: number, seat: Slot | undefined }} Worn */
    /** @typedef {{ id: string, end: number, seat: Slot }} Seated */

    /** @param {string} html @param {number} from @param {RegExp} TAG @returns {number} */
    function closeOf(html, from, TAG) {
        let depth = 1;
        TAG.lastIndex = from;
        for (let m = TAG.exec(html); m; m = TAG.exec(html)) {
            depth += m[0].startsWith("</") ? -1 : 1;
            if (depth === 0) return m.index;
        }
        assert.fail("a markup block never closes - an unclosed seat escapes every pin");
    }

    /** @param {string} html @param {"left" | "right"} side @returns {Slot[]} */
    function slotsOf(html, side) {
        return [...html.matchAll(SLOT[side])].map(m => {
            const start = m.index + m[0].length, pane = m[0].match(/data-view-pane="([^"]+)"/);
            return { start, close: closeOf(html, start, DIV), side, pane: pane === null ? null : pane[1] };
        });
    }

    /** @param {string} html @param {RegExpExecArray} badge @param {Slot[]} slots @returns {Worn} */
    function seatOf(html, badge, slots) {
        const id = badge[0].match(/\bid="([^"]+)"/), end = closeOf(html, badge.index + badge[0].length, SPAN);
        return { id: id === null ? null : id[1], end, seat: slots.find(slot => badge.index >= slot.start && end <= slot.close) };
    }

    /** @param {string} name @param {Seated} badge @returns {string} */
    function sideWound(name, badge) {
        return badge.seat.side === "right" ? "" : name + ": the badge rides .hdr-" + badge.seat.side + " — the count reads from the right-hand controls slot on every wearer";
    }

    /** @param {string} name @param {Seated} badge @param {Worn[]} worn @returns {string} */
    function twinsWound(name, badge, worn) {
        const twins = worn.filter(other => other.seat === badge.seat).length;
        return twins === 1 ? "" : name + ": " + twins + " badges ride one slot — one reading, one home";
    }

    /** @param {string} name @param {Seated} badge @returns {string} */
    function paneWound(name, badge) {
        const pane = badge.seat.pane, want = BADGE_PANE[badge.id];
        if (pane === null || pane === want) return "";
        return want === undefined
            ? name + ": a badge id with no pane row — name its pane in BADGE_PANE (read " + pane + " here)"
            : name + ": the badge sits in the " + pane + " pane — its id names the " + want + " pane";
    }

    /** @param {string} name @param {Seated} badge @param {RegExpExecArray[]} chips @returns {string} */
    function orderWound(name, badge, chips) {
        const followed = chips.some(chip => chip.index >= badge.end && chip.index < badge.seat.close);
        return followed ? "" : name + ": no .countdown-chip follows the badge in its slot — the chip closes the cluster, so the badge goes before it";
    }

    /** @param {string} file @param {Slot[]} slots @returns {string[]} */
    function paneMarkWounds(file, slots) {
        const rights = slots.filter(slot => slot.side === "right"), bare = rights.filter(slot => slot.pane === null).length;
        return rights.length > 1 && bare > 0
            ? [file + ": " + rights.length + " right clusters and " + bare + " carry no data-view-pane — a badge id cannot name its pane"] : [];
    }

    /** @param {string} file @param {Worn} badge @param {Worn[]} worn @param {RegExpExecArray[]} chips @returns {string[]} */
    function badgeWounds(file, badge, worn, chips) {
        if (badge.id === null) return [file + ": a badge carries no id - no pane row can name it, and no wearer can read its count"];
        const name = file + "#" + badge.id;
        if (badge.seat === undefined) return [name + ": the badge sits in no rail slot — a stray div is not a seat"];
        const seated = { id: badge.id, end: badge.end, seat: badge.seat };
        return [sideWound(name, seated), twinsWound(name, seated, worn), paneWound(name, seated), orderWound(name, seated, chips)]
            .filter(wound => wound !== "");
    }

    /** @type {string[]} */
    const wounds = [];
    for (const file of fs.readdirSync(dir).filter(name => name.endsWith(".html"))) {
        const html = fs.readFileSync(path.join(dir, file), "utf8").replace(NOTE, "");
        const badges = [...html.matchAll(BADGE)];
        if (badges.length === 0) continue;
        const slots = [...slotsOf(html, "left"), ...slotsOf(html, "right")];
        const worn = badges.map(badge => seatOf(html, badge, slots)), chips = [...html.matchAll(CHIP)];
        wounds.push(...worn.flatMap(badge => badgeWounds(file, badge, worn, chips)));
        wounds.push(...paneMarkWounds(file, slots));
    }
    if (wounds.length) { console.error(wounds.join("\n")); process.exit(1); }
' "$public" || { echo "check-js: FAILED - one badge, one home: it rides .hdr-right before the chip on every page that wears it (drift above)" >&2; fail=1; }

node -e '
    const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    assert(dir !== undefined, "the pin reads a directory - pass Sources/api/Public as its argument");
    // §10 with the noun changed (closeOf / slotsOf / seatOf are byte-identical there) — two self-contained blocks on purpose: a merged pin means editing a green one to add a seat. A third rail seat pin promotes the three helpers into scripts/agent/_node_tools/ — not before.
    // a class attribute is a token list, never a prefix: "is-idle rt" is the same seat and "page hdr" the same rail, so both patterns take the token anywhere in the list — a pin that reads only the first token is green on a page it cannot see
    const TIMER = /<span\b[^>]*\bclass="(?:[^"]*\s)?rt(?:\s[^"]*)?"[^>]*>/g;
    const BADGE = /<span\b[^>]*\bclass="running-badge"[^>]*>/g;
    const RAIL = /<header\b[^>]*\bclass="(?:[^"]*\s)?hdr(?:\s[^"]*)?"[^>]*>[\s\S]*?<\/header>/;
    const SLOT = { left: /<div class="hdr-left"[^>]*>/g, right: /<div class="hdr-right"[^>]*>/g };
    const DIV = /<div\b[^>]*>|<\/div>/g, SPAN = /<span\b[^>]*>|<\/span>/g, NOTE = /<!--[\s\S]*?-->/g;
    /** @type {{ [id: string]: string | undefined }} */
    const TIMER_PANE = { "running-timer": "index", "ntf-running-timer": "notifications" };
    /** @typedef {{ start: number, close: number, side: "left" | "right", pane: string | null }} Slot */
    /** @typedef {{ id: string | null, end: number, seat: Slot | undefined }} Worn */
    /** @typedef {{ id: string, end: number, seat: Slot }} Seated */

    /** @param {string} html @param {number} from @param {RegExp} TAG @returns {number} */
    function closeOf(html, from, TAG) {
        let depth = 1;
        TAG.lastIndex = from;
        for (let m = TAG.exec(html); m; m = TAG.exec(html)) {
            depth += m[0].startsWith("</") ? -1 : 1;
            if (depth === 0) return m.index;
        }
        assert.fail("a markup block never closes - an unclosed seat escapes every pin");
    }

    /** @param {string} html @param {"left" | "right"} side @returns {Slot[]} */
    function slotsOf(html, side) {
        return [...html.matchAll(SLOT[side])].map(m => {
            const start = m.index + m[0].length, pane = m[0].match(/data-view-pane="([^"]+)"/);
            return { start, close: closeOf(html, start, DIV), side, pane: pane === null ? null : pane[1] };
        });
    }

    /** @param {string} html @param {RegExpExecArray} timer @param {Slot[]} slots @returns {Worn} */
    function seatOf(html, timer, slots) {
        const id = timer[0].match(/\bid="([^"]+)"/), end = closeOf(html, timer.index + timer[0].length, SPAN);
        return { id: id === null ? null : id[1], end, seat: slots.find(slot => timer.index >= slot.start && end <= slot.close) };
    }

    /** @param {string} name @param {Seated} timer @returns {string} */
    function sideWound(name, timer) {
        return timer.seat.side === "right" ? "" : name + ": the run timer rides .hdr-" + timer.seat.side + " — the elapsed time reads from the right-hand controls slot on every wearer";
    }

    /** @param {string} name @param {Seated} timer @param {Worn[]} worn @returns {string} */
    function twinsWound(name, timer, worn) {
        const twins = worn.filter(other => other.seat === timer.seat).length;
        return twins === 1 ? "" : name + ": " + twins + " run timers ride one slot — one elapsed reading, one home";
    }

    /** @param {string} name @param {Seated} timer @returns {string} */
    function paneWound(name, timer) {
        const pane = timer.seat.pane, want = TIMER_PANE[timer.id];
        if (pane === null || pane === want) return "";
        return want === undefined
            ? name + ": a timer id with no pane row — name its pane in TIMER_PANE (read " + pane + " here)"
            : name + ": the run timer sits in the " + pane + " pane — its id names the " + want + " pane";
    }

    /** the one wound §10 has not: the timer leads the badge, as the badge leads the chip */
    /** @param {string} name @param {Seated} timer @param {RegExpExecArray[]} badges @returns {string} */
    function badgeAfterWound(name, timer, badges) {
        const followed = badges.some(badge => badge.index >= timer.end && badge.index < timer.seat.close);
        return followed ? "" : name + ": no .running-badge follows the run timer in its slot — the timer leads the badge, the badge leads the chip";
    }

    /** @param {string} file @param {Slot[]} slots @returns {string[]} */
    function paneMarkWounds(file, slots) {
        const rights = slots.filter(slot => slot.side === "right"), bare = rights.filter(slot => slot.pane === null).length;
        return rights.length > 1 && bare > 0
            ? [file + ": " + rights.length + " right clusters and " + bare + " carry no data-view-pane — a timer id cannot name its pane"] : [];
    }

    /** @param {string} file @param {Worn} timer @param {Worn[]} worn @param {RegExpExecArray[]} badges @returns {string[]} */
    function timerWounds(file, timer, worn, badges) {
        if (timer.id === null) return [file + ": a run timer carries no id - no pane row can name it, and no wearer can mount its feed"];
        const name = file + "#" + timer.id;
        if (timer.seat === undefined) return [name + ": the run timer sits in no rail slot — a stray span is not a seat"];
        const seated = { id: timer.id, end: timer.end, seat: timer.seat };
        return [sideWound(name, seated), twinsWound(name, seated, worn), paneWound(name, seated), badgeAfterWound(name, seated, badges)]
            .filter(wound => wound !== "");
    }

    /** @type {string[]} */
    const wounds = [];
    for (const file of fs.readdirSync(dir).filter(name => name.endsWith(".html"))) {
        const rail = fs.readFileSync(path.join(dir, file), "utf8").replace(NOTE, "").match(RAIL);
        if (rail === null) continue;
        const timers = [...rail[0].matchAll(TIMER)];
        if (timers.length === 0) continue;
        const slots = [...slotsOf(rail[0], "left"), ...slotsOf(rail[0], "right")];
        const worn = timers.map(timer => seatOf(rail[0], timer, slots)), badges = [...rail[0].matchAll(BADGE)];
        wounds.push(...worn.flatMap(timer => timerWounds(file, timer, worn, badges)));
        wounds.push(...paneMarkWounds(file, slots));
    }
    if (wounds.length) { console.error(wounds.join("\n")); process.exit(1); }
' "$public" || { echo "check-js: FAILED - one timer, one home: it rides .hdr-right ahead of the badge on every page that wears it (drift above)" >&2; fail=1; }

node -e '
    const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    assert(dir !== undefined, "the pin reads a directory - pass Sources/api/Public as its argument");
    const HOME_SHEET = "styles.css";
    const BRAND_SELECTOR = /\.app-brand(?![\w-])/g;
    const COMMENT = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g;
    const STYLE = /<style\b[^>]*>([\s\S]*?)<\/style>/g;
    const SCAN = /\.(html|css)$/;
    const QUOTE_CHARS = 90;
    /** @type {string[]} */ const wounds = [];
    /** @param {string} file @returns {boolean} */
    const isPage = file => file.endsWith(".html");

    /** @param {string} file @returns {string} */
    function cssTextOf(file) {
        const text = fs.readFileSync(path.join(dir, file), "utf8").replace(COMMENT, "");
        return isPage(file) ? [...text.matchAll(STYLE)].map(m => m[1]).join("\n") : text;
    }

    /** @param {string} css @param {RegExpExecArray} m @returns {string} */
    function selectorOf(css, m) {
        const before = css.slice(0, m.index);
        const open = Math.max(before.lastIndexOf("{"), before.lastIndexOf("}"), before.lastIndexOf(";"));
        const close = css.indexOf("{", m.index);
        const selector = css.slice(open + 1, close < 0 ? css.length : close).replace(/\s+/g, " ").trim();
        assert(selector.includes(m[0]), "the quoted prelude carries the wound it names - read \"" + selector.slice(0, QUOTE_CHARS) + "\"");
        return selector;
    }

    const nested = fs.readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory())
        .flatMap(entry => fs.readdirSync(path.join(dir, entry.name)).filter(file => SCAN.test(file)).map(file => entry.name + "/" + file));
    assert(nested.length === 0, "this scan reads Public/ flat, so a nested page or sheet is invisible to it: " + nested.join(", "));
    assert(fs.existsSync(path.join(dir, HOME_SHEET)), HOME_SHEET + " carries the brand row - the pin reads it, and it is not there");
    for (const file of fs.readdirSync(dir).filter(file => SCAN.test(file) && file !== HOME_SHEET)) {
        const css = cssTextOf(file);
        for (const m of css.matchAll(BRAND_SELECTOR)) {
            wounds.push(file + ": \"" + selectorOf(css, m).slice(0, QUOTE_CHARS) + "\"" + (isPage(file) ? " in its <style>" : "") + " - the brand row has one home, " + HOME_SHEET);
        }
    }
    if (!cssTextOf(HOME_SHEET).match(BRAND_SELECTOR)) wounds.push(HOME_SHEET + " declares no .app-brand rule - the brand row lost its home; a ban alone passes an empty world green");
    if (wounds.length) { console.error(wounds.join("\n")); process.exit(1); }
' "$public" || { echo "check-js: FAILED - one brand row, one home: the name-block spacing lives in styles.css alone (drift above)" >&2; fail=1; }

node -e '
    const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    assert(dir !== undefined, "the pin reads a directory - pass Sources/api/Public as its argument");
    const HOME_SHEET = "runningbadge.css";
    const SUBJECT = ".running-badge";
    const RUNG = "@media (max-width: 360px)";
    const MOTION = "@media (prefers-reduced-motion: reduce)";
    const COMMENT = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g;
    const STYLE = /<style\b[^>]*>([\s\S]*?)<\/style>/g;
    const SCAN = /\.(html|css)$/;
    const QUOTE_CHARS = 90;
    /** @type {string[]} */ const wounds = [];
    /** @typedef {{ prelude: string, scope: string, body: string, at: number }} Rule */

    /** @param {string} file @returns {string} */
    function cssTextOf(file) {
        const text = fs.readFileSync(path.join(dir, file), "utf8").replace(COMMENT, "");
        return file.endsWith(".html") ? [...text.matchAll(STYLE)].map(m => m[1]).join("\n") : text;
    }

    /** @param {string} css @returns {Rule[]} one pass — a brace counter, never a parser: every rule with the @-prelude it sits under */
    function rulesOf(css) {
        /** @type {Rule[]} */ const rules = [];
        /** @type {string[]} */ const scopes = [];
        let start = 0;
        for (let i = 0; i < css.length; i++) {
            const c = css[i];
            if (c === "{") {
                const prelude = css.slice(start, i).replace(/\s+/g, " ").trim();
                if (prelude.startsWith("@")) { scopes.push(prelude); start = i + 1; continue; }
                const end = css.indexOf("}", i);
                assert(end > i, "a rule never closes - an unclosed body escapes every pin");
                rules.push({ prelude, scope: scopes.length === 0 ? "" : scopes[scopes.length - 1], body: css.slice(i + 1, end), at: start });
                i = end; start = end + 1;
            } else if (c === "}") { scopes.pop(); start = i + 1; }
            else if (c === ";") { start = i + 1; }
        }
        return rules;
    }

    /** @param {Rule} rule @returns {boolean} the WHOLE selector, never a part of one */
    const isSubject = rule => rule.prelude === SUBJECT;

    assert(fs.existsSync(path.join(dir, HOME_SHEET)), HOME_SHEET + " carries the badge skin - the pin reads it, and it is not there");
    const own = rulesOf(cssTextOf(HOME_SHEET)).filter(isSubject);
    const base = own.filter(rule => rule.scope === "");
    assert(base.length > 0, HOME_SHEET + " declares no bare " + SUBJECT + " rule - the badge lost its base skin");
    const rungs = own.filter(rule => rule.scope === RUNG);
    // a badge rule under any other at-scope wounds here, never passes unseen — the exhaustive-switch law
    for (const rule of own.filter(rule => rule.scope !== "" && rule.scope !== RUNG && rule.scope !== MOTION)) {
        wounds.push(HOME_SHEET + ": a " + SUBJECT + " rule sits under [" + rule.scope + "] - the pin reads the bare rule, the " + RUNG + " rung and the " + MOTION + " stamp and nothing else; name a new scope beside RUNG, or the rule is invisible to every check below");
    }
    if (rungs.length !== 1) wounds.push(HOME_SHEET + " carries exactly one " + RUNG + " " + SUBJECT + " rung - read " + rungs.length + " (absence is a property of the width, so the rung is one rule in one sheet)");
    for (const rung of rungs) {
        if (/display\s*:/.test(rung.body)) wounds.push(HOME_SHEET + ": the narrow rung sets display - it goes visually hidden (position + clip) so role=status keeps announcing the count where 400% zoom lands");
        if (!/position\s*:\s*absolute/.test(rung.body) || !/clip-path\s*:\s*inset\(50%\)/.test(rung.body)) wounds.push(HOME_SHEET + ": the narrow rung must take the badge out of the row and clip it to nothing - read \"" + rung.body.replace(/\s+/g, " ").trim().slice(0, QUOTE_CHARS) + "\"");
        if (rung.at < base[0].at) wounds.push(HOME_SHEET + ": the narrow rung precedes the base rule - equal specificity, source order decides, so a rung above it hides nothing");
    }
    for (const file of fs.readdirSync(dir).filter(name => SCAN.test(name) && name !== HOME_SHEET)) {
        for (const rule of rulesOf(cssTextOf(file)).filter(isSubject)) {
            wounds.push(file + ": \"" + rule.prelude + "\" under [" + (rule.scope === "" ? "no media block" : rule.scope) + "] - the badge skin has one home, " + HOME_SHEET + "; a page face decides neither its corner nor its visibility");
        }
    }
    if (wounds.length) { console.error(wounds.join("\n")); process.exit(1); }
' "$public" || { echo "check-js: FAILED - one badge skin, one home: the narrow-screen rule is runningbadge.css alone, after its base block, and no page writes the badge (drift above)" >&2; fail=1; }

if (( fail )); then echo "check-js: FAILED" >&2; exit 1; fi
echo "check-js: all green"
