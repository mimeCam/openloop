#!/usr/bin/env bash
# _check_js.sh - the web frontend check gate (no build step, no manifest: the Public/ scripts are plain window globals).
# 1. syntax: node --check on every Sources/api/Public/*.js and on scripts/agent/_node_tools/rail-seats.js  2. types: tsc --strict --checkJs on the typed seam contracts (typed= below)
# 3. the button wall: button-preview.html's inline <script>, extracted and run through both tiers.
# 4. relative assets: no <script src="/x"> / <link rel="stylesheet" href="/x"> in any page.
# 5. one face per view: ideas.html links ideas.css, notifications.html links notifications.css, and neither carries a <style> — a view's face is one source, never a twin.
# 6. one switch markup: index.html, ideas.html and notifications.html hand-write the same nav.view-switch — the string pin compares them where no browser looks (the aria-current mark is each page's own seat, so it is stripped before the compare and counted once per wearer), the badge rides exactly one seat on every wearer, runningbadge.js loads before viewswitch.js (the mount reads the count kit), and the notifications seat stays the nav's last (the badge overhangs it).
# 7. one home for the count: no page and no script carries the retired rail bell (#notif-badge / .notif-count) or the retired title pill (#unread-pill / .unread-pill) — the unread count lives on the switch's notifications seat as viewswitch.css's .vs-count, and a well-meaning paste is the only way it comes back. The /api/instances poller inventory is pinned too: a poller feeds the count or is allow-listed, so a new one can never ship a blank badge.
# 8. one home for the poll chip: on the three rail pages every .countdown-chip rides a .hdr-right slot and CLOSES it (nothing to its right, ever), the chip is one markup modulo its per-wearer id, and the ids stay per-wearer — #refreshCountdown is the ideas chip's button, never a second element on another page. graph.html is no wearer: its chip closes a private toolbar (.gt-right), not a .hdr rail.
# 9. retired brand guard: .app-brand / .app-title / .app-subtitle / .app-version, .gt-title-group / .gt-subtitle / .gt-version, and "so dreamers can dream" stay gone from every Sources/api/Public/*.{html,css,js} file; index.html and graph.html <header> blocks carry none of "openloop", "so dreamers can dream", or "version 1.0" (scoped to <header> so <title> tags and JS identifiers stay untouched); graph.html's <header> keeps .gt-title reading "Graph", and graph.js's SANITY_CHECKS names checkToolbarHeader.
# 10. one home for the running badge: every .running-badge in every page carries an id and rides the RAIL's .hdr-right slot — never .hdr-left, never a stray div outside the rail, never a body seat — alone in its slot and before that slot's .countdown-chip. The scan reads markup with no page list — a page that wears no badge is no wearer; a badge outside the rail is a wound, never a silent pass.
# 11. one home for the run timer: every .rt inside a rail carries an id and rides a .hdr-right slot — never .hdr-left, never a stray — alone in its slot and followed by that slot's .running-badge. The scan reads the rail only (the log rows' .rt seats are body content) and no page list — a page that wears no timer is no wearer. Wearers of the seat: index.html, notifications.html. The narrow-screen rung rides with the sheet (§13) — the seat stays rail-only, never a hiding rule.
# 12. one home for the badge skin: runningbadge.css carries every whole-selector .running-badge rule and exactly one @media (max-width: 360px) rung, after its base block — the rung is visually hidden (position + clip), never display:none, so role=status keeps announcing the count where 400% zoom lands; no other sheet and no page <style> writes a whole-selector .running-badge rule (a scoped room token — .ntf-room .running-badge — is another rule with another job, and #ntf-running-badge[hidden] is the door's rest: the pin reads selector TEXT, so neither is a wound); and every whole-selector rule in that sheet sits under a scope the pin names — the bare rule, the rung or the reduced-motion stamp — so a rule under a new at-scope wounds instead of passing unseen.
# 13. one home for the timer skin: runtimer.css carries the strip's whole-selector .rt base skin and the rail-scoped narrow rung (.hdr-right .rt — one @media (max-width: 360px), after the base block, visually hidden, never display:none, never a parked whole-selector rung), and no page face or other sheet writes a whole-selector .rt rule — styles.css keeps exactly one bare token-only .rt rule (the carve-out) and its scoped .rt rules stay legal as geometry only (never a token); every whole-selector .rt rule in the sheet sits under a known scope (the bare base or the reduced-motion stamp). The sheet also carries exactly ONE fixed-width rail seat — the same .hdr-right .rt selector, unscoped, between the base and the rung, flooring in ch, anchored flex-end, refusing to shrink, and carrying nothing else (no width, no overflow, no padding/border/background/display, no --rt-* token: the seat is invisible geometry, so the right cluster never shifts on a pose change); the rung resets that floor (min-width: 0), and no other sheet or page <style> scopes .rt to the rail (a `.hdr… .rt` selector), so the seat is one rule in one sheet.
# 14. one home for the wheel rule: field.css carries the only rule that ties a typing surface's overflow to :not(:focus) — no second sheet and no page <style> twin (an unfocused field is not a scroll container; a focused one claims the wheel); index.html links field.css before styles.css (equal specificity, so source order decides whether the light room's --field-* re-ink or the kit's dark defaults win); and app.js's SANITY_CHECKS names checkIdeaWheelRule, because a dropped check leaves the door green while proving nothing. Behaviour (computed overflow, a real page scroll) is the door's job, never this pin's.
# 15. one home for the saved face: field.css alone declares the saved state of a typing surface (.field.saved / .field-capsule.saved — the LAST rung of the state ladder, after :hover / :focus-within, and never over a focus ring), derives border, wash and the label from the ONE --field-saved-ink token in that sheet's :root, and carries the 1.2s reduced-motion colour fade itself (a colour fade is not motion). No other sheet and no page <style> paints a .saved typing surface — an ALLOW-LIST, not a pattern: a ban keyed on .field|textarea|input never matches a seat-class prefix like ".idea-capture.saved .idea-text", so the leftover would survive its own ban. The light rooms re-ink the token page-side; the mixes never change per room. app.js's SANITY_CHECKS names checkIdeaSavedFace, because a dropped check leaves the door green while proving nothing. Behaviour (the computed face, in both rooms) is the door's job, never this pin's.
# 16. one home for the reader's stillness: chat-panel.js wears bubble.js's snapshotReading/restoreReading at the ONE shared thread repaint — exactly one call each there and ZERO in either thread page (graph.js, workflow-log.js), because a second copy of that engine is the drift this kit has already paid for once. No other Public script carries the engine's own names (the row anchor, the endpoint address, the hit-test probe: elementFromPoint), the export surface is one frozen object spelled against one PUBLIC_BUBBLE name list, bubbleHtml's text element stays ONE childless text node (a character offset is only meaningful while it does — an inline chip inside it shifts every anchor), and each door names what proves it: graph.js's SANITY_CHECKS names checkThreadReadingStill and its list calls bubble.js's suite, workflow-log.js's names checkBubbleSuite. Behaviour (a real Range and a real scroll anchor surviving a repaint) is the doors' job, never this pin's.
# 17. retired back-link guard: .ideas-back-link stays gone from every Sources/api/Public/*.{html,css,js} file, ideas.html, notifications.html and index.html's <header> carry no "Instances" or left arrow and their .hdr-left holds no <a> and wears the .lang-switcher (scoped strictly to those three pages' <header> blocks so body placeholders and <title> tags stay untouched), and each page's door names the checks that prove it — ideas.js names checkRailSeats, checkInRowPredicate and checkReaderAnchor, notifications.js names checkLeftSlot, app.js names checkLeftSlot.
# 18. one home for the ideas-engine lever: every .idea-lever carries an id, rests hidden, opens .hdr-right alone, is worn on index.html and ideas.html, and is named in both doors (uses _node_tools/rail-seats.js).
# 19. one home for the composer's line count: app.js's SANITY_CHECKS names checkIdeaFiveLineComposer, because a dropped check leaves the door green while proving nothing. Behaviour (the open composer at five lines from rows under height:auto, a hand drag beating that default across a rebuild and Escape clearing it, the closed strip at one line — at every width, in both rooms) is the door's job, never this pin's; the row count itself is app.js's IDEA_COMPOSER_ROWS, pinned nowhere.
# 20. one home for the sheet's focus return: header.js's setOpen is the only place a closed .hdr-ext hands focus back (the seat, never the page) — never a wearer's close handler — and notifications.js's SANITY_CHECKS names checkSheetFocusReturn, because a dropped check leaves the door green while proving nothing. Behaviour (a real Escape inside the open sheet, at 500px and on the docked pose) is the door's job, never this pin's.
# 21. one home for the width reveal: ideas.js calls bindWidthResizeReveal() exactly ONCE and ABOVE the `if (sanityDoorOpen)` split — a second call below the split ships green and kills the live page, because the door returns before the live wiring runs — owns exactly ONE resize listener (a raw twin beside the guarded one arms two timers per turn), keeps the guard sentence that refuses a second bind, and names checkResizeReveal in SANITY_CHECKS. Behaviour (the guard's throw, one timer per width change) is the door's job, never this pin's.
# 22. the bare address is the front door: the home page's file name is never an address (no page and no script under Sources/api/Public wears index.html as an attribute value or a quoted literal — the only reason to write it is to navigate to it), the home page writes no URL (none of the scripts index.html loads — the list is read from the page, never hand-copied — assigns location / location.href / location.pathname or calls location.replace/assign or history.pushState/replaceState: graph.js and notifications.js legitimately do, index.html loads neither, and a blanket pin is born red and gets weakened instead of obeyed), and the road home is ONE spelling — viewswitch.js's HOME_HREF is the href the Projects seat wears on all three wearers (the seat contract compares hrefs to hrefOf at runtime, where no gate reads a console.assert). The address bar itself — the HTTP front door, the click, the round trip — is scripts/agent/_check_address.sh's job, never this pin's.
# 23. notifications type bar: notifications.js calls bindTypeBar() exactly once above the `if (sanityDoorOpen)` split, keeps its re-bind guard, names all 10 type-filter checks in SANITY_CHECKS, and notifications.css carries zero .ntf-type-btn / .ntf-types button skin rules and zero data-unread glyph rules — button.css owns the glyph's unread rule, notifications.css owns the unread count's rule (one face per home).
# 24. one blocks kit, two pages: blocks.js + blocks.css are the one home for the script-block grammar (render, pre-flight, run door, sanity suite); both HTML pages include them, neither page defines a twin, no .script-block CSS stays page-private, and both sanity doors run OpenLoopBlocks.runBlocksSanityChecks(). Pages keep only the post/refresh adapters passed to OpenLoopBlocks.init().
# 25. one prompt kit, two pages: prompt.js + prompt.css are the one decision popup; both wearers include them, and both sanity doors name their blocked check (checkBlockedPaint / checkBlockedRow).
# 26. Slop Sans, chat threads only: graph.html and workflow-log.html link slopsans.css (relative), the sheet declares the hash-pinned woff2 @font-face + the .slop-prose calt grammar (ss01–ss03 off, weight 400, no line-height, no mono reassert — shell blocks stay mono), both pages mark only the thread summary and analysis and opt blocks in, blocks.js gates text-block contents only (never shell or execution output), the squeeze pose stays Inter, no explanatory legend / banner rides above the chat (the font works silently), and api.swift answers /SlopSans.woff2 font/woff2 before FileMiddleware.
# 27. one home for attention order: notifications.js sorts exactly once, in sortNotificationsByAttention, called exactly once from load() — never in render, visibleItems, listHtml, rowHtml, markRead or markAllRead (a second sort re-sorts on every optimistic mark), and SANITY_CHECKS names the five attention-order checks.
# 28. one jump-rail kit, two thread pages, once each: jump-rail.js + jump-rail.css are the one home for the question jump rail; exactly graph.html and workflow-log.html mount it — one jump-rail.css link (before the page <style>) and one jump-rail.js script (after squeeze.js / panel.js / bubble.js and before chat-panel.js and the page JS) each, and no other Public page or script mentions the rail (the exactly-two negative scan: chat-panel.js and jump-rail.js alone may name it besides the two wearers) — neither page defines a rail twin, graph calls jumpRailKit.build exactly once inside enterThread (its first paint) and never from refreshThreadMessages, workflow-log calls it zero times, each page wires exactly once — repaints and rebuildJumpRail go through chat-panel.js (see §29) — and both doors name their jump-rail checks (including checkJumpRailAfterUnfold, checkJumpRailVisibility, which proves the opaque computed faces at every width, checkJumpRailGeometry, which proves painted dot/track rects share one centre and the track ends on the first/last dot centres, and the lane trio checkJumpRailLane / checkJumpRailControls / checkJumpRailBinTap, which prove the thread body's right padding clears the dots' hit band and that every right-edge seat — the turn's bin first of all — still owns its own centre) and run the kit's pure suite, with every jump-rail.js function at most 10 lines, with each page passing rebuildJumpRail to bindExpand exactly once so the rail rebuilds on unfold. Pages hold the typed local jumpRailKit (seats pattern) with fail-loud guards at load; jump-rail.js itself stays out of typed=. The rail face is pinned opaque: no backdrop-filter / transparent dot fill, 3px track, 12px dots, 40px desktop / 44px phone hit areas (phone floor stays 40px — the 48px-hit fallback), and jump-rail.js ISOLATED_RUN stays false.
# 29. one chat-panel kit, two thread pages: chat-panel.js is the one home for the shared thread repaint (snapshot, paint, chrome, settle, rail after gate, bind); both HTML pages load it after jump-rail.js and before their page JS, neither page defines settleThreadRows or a snapshotReading/restoreReading twin (see §16), each page calls chatPanel.repaint exactly once and chatPanel.buildRail exactly once (its rebuildJumpRail), with fail-loud chat-panel guards at load, and both doors run chatPanel.runSanityChecks(). The export surface is one frozen object spelled against one PUBLIC_CHAT_PANEL list, with no dead exports and every function at most 10 lines; chat-panel.js is in typed= (tsc --strict --checkJs).
# 30. one blocks-only pose, two thread pages: EVERY settled success turn that holds a saved batch shows its blocks alone, whatever its audit says — the predicate reads script_blocks, status and the open set, never auditBand (an audit finding is advice about the answer behind the door, not a reason to unfold it) — graph.js and workflow-log.js carry character-identical twins of that pose grammar (isBlocksOnlyReply, hasRevealedSections, replyDoorHtml, revealReply, scrollToRevealedRow), its three drafts fold away at render time behind a one-way .reply-door reading "Expand" that sits between the prompt and the blocks, both pages bind the door in their thread bind, name checkBlocksOnlyRowPose in SANITY_CHECKS, call blocksSection(l, !isBlocksOnlyReply(l)) so the BLOCKS heading rides the full pose alone (no heading while the door is there; it returns with the drafts on Expand), and seat the door page-side centred over the blocks it opens (.run-log > .reply-door { align-self: center }) with no verdict chip; blocks.js is the ONE home for the block fold depths (BLOCK_DEPTHS 20/5 — the same pair in the blocks-only pose and the full pose, so no second pair and no fold-depth flag exist); neither page names a blocks_check wire key — the pose reads script_blocks alone; panel.css's door skin covers .reply-door beside .wl-expand-btn (a sibling class — bubble.js's delegated tap consumes any .wl-expand-btn it hears).
# Legacy bodies stay guarded at runtime (instanceof fail-loud), not typed - do not bulk-migrate here.
set -o errexit
set -o nounset
set -o pipefail

here="$(cd "$(dirname "$0")" && pwd)"   # scripts/agent
root="$(cd "$here/../.." && pwd)"       # repo root
[ -f "$root/Package.swift" ] || { echo "check-js: repo root not found at $root (script moved out of scripts/agent/?)" >&2; exit 1; }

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
    echo "check-js: $LINT_SKIP_MESSAGE"
fi

public="$root/Sources/api/Public"

for js in "$public"/*.js; do
    node --check "$js" || fail=1
done
node --check "$here/_node_tools/rail-seats.js" || fail=1

typed=(countdown.js esc.js beacon.js runningbadge.js idealever.js agetime.js placeholder.js runtimer.js sanity.js header.js filter.js viewswitch.js prompt.js chat-panel.js)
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

node -e '
    const fs = require("fs"), path = require("path");
    const wearers = ["index.html", "ideas.html", "notifications.html"];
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
' "$public" || { echo "check-js: FAILED - three pages wear the switch, so its markup is one source (drift above)" >&2; fail=1; }

node -e '
    const fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    const retired = /notif-badge|notif-count|unread-pill|unread_pill|unreadPill/;
    const blockComment = /\/\*[\s\S]*?\*\//g;
    const pages = ["index.html", "ideas.html", "notifications.html"];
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
    // the count belongs to the FLEET on every wearer: the ?instance= page scopes its own badge and its own timer, never the switch.
    // No runtime door can catch a scoped argument (instanceParam is a module-level const read at load), so the pin reads the call itself.
    const ntfSource = fs.readFileSync(path.join(dir, "notifications.js"), "utf8");
    const narrowed = !/countUnread\(document,\s*data\)/.test(ntfSource) || /countUnread\([^)]*scopedInstances/.test(ntfSource);
    if (narrowed) {
        console.error("the switch reads the fleet, never the ?instance= slice - scope the badge and the timer, never the count (notifications.js feeds countUnread(document, data), the raw payload)");
        process.exit(1);
    }
    // the poller inventory is a pin, not a list: a poller that neither feeds the count nor is allow-listed below is a blank badge with no red line anywhere
    const SWITCHLESS = { "graph.js": "graph.html", "workflow-log.js": "workflow-log.html" }; // their pages carry no nav.view-switch
    const pollers = files.filter(file => file.endsWith(".js") && /[\x27"\x60]\/api\/instances[\x27"\x60]/.test(rulesOf(file)));
    const unlisted = pollers.filter(file => !FEEDERS.includes(file) && !(file in SWITCHLESS));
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
    const [, dir, parserPath] = process.argv;
    assert(dir !== undefined, "the pin reads a directory - pass Sources/api/Public as its argument");
    assert(typeof parserPath === "string" && parserPath.length > 0 && fs.existsSync(parserPath), "the pin reads rail-seats.js - pass its path as the second argument");
    const { stripHtmlComments, slotsOf, seatOf } = require(parserPath);
    assert([stripHtmlComments, slotsOf, seatOf].every(helper => typeof helper === "function"), "rail-seats.js exports stripHtmlComments, slotsOf, seatOf");
    const HTML_FILE_EXTENSION = ".html";
    const BADGE = /<span\b[^>]*\bclass="(?:[^"]*\s)?running-badge(?:\s[^"]*)?"[^>]*>/g;
    const CHIP = /<button\b[^>]*\bclass="countdown-chip"[^>]*>/g;
    const SPAN = /<span\b[^>]*>|<\/span>/g;
    const RAIL = /<header\b[^>]*\bclass="(?:[^"]*\s)?hdr(?:\s[^"]*)?"[^>]*>[\s\S]*?<\/header>/;
    /** @typedef {{ id: string | null, end: number, seat: { start: number, close: number, side: "left" | "right" } | undefined }} Worn */
    /** @typedef {{ id: string, end: number, seat: { start: number, close: number, side: "left" | "right" } }} Seated */

    /** @param {string} name @param {Seated} badge @returns {string} */
    function sideWound(name, badge) {
        assert(badge.seat !== undefined, "sideWound reads a seated badge");
        switch (badge.seat.side) {
            case "right": return "";
            case "left": return name + ": the badge rides .hdr-left — the count reads from the right-hand controls slot on every wearer";
        }
        return assert.fail("unexpected rail slot side: " + String(badge.seat.side));
    }

    /** @param {string} name @param {Seated} badge @param {Worn[]} worn @returns {string} */
    function twinsWound(name, badge, worn) {
        assert(badge.seat !== undefined, "twinsWound reads a seated badge");
        assert(Array.isArray(worn) && worn.length > 0, "twinsWound reads a non-empty worn list");
        const twins = worn.filter(other => other.seat === badge.seat).length;
        return twins === 1 ? "" : name + ": " + twins + " badges ride one slot — one reading, one home";
    }

    /** @param {string} name @param {Seated} badge @param {RegExpExecArray[]} chips @returns {string} */
    function orderWound(name, badge, chips) {
        assert(badge.seat !== undefined, "orderWound reads a seated badge");
        assert(Array.isArray(chips), "orderWound reads a chip matches list");
        const followed = chips.some(chip => chip.index >= badge.end && chip.index < badge.seat.close);
        return followed ? "" : name + ": no .countdown-chip follows the badge in its slot — the chip closes the cluster, so the badge goes before it";
    }

    /** @param {string} file @param {Worn} badge @param {Worn[]} worn @param {RegExpExecArray[]} chips @returns {string[]} */
    function badgeWounds(file, badge, worn, chips) {
        assert(typeof file === "string" && file.length > 0, "badgeWounds reads a filename");
        assert(Array.isArray(worn) && worn.length > 0, "badgeWounds reads a non-empty worn list");
        assert(Array.isArray(chips), "badgeWounds reads a chip matches list");
        if (badge.id === null) return [file + ": a badge carries no id - no wearer can read its count"];
        const name = file + "#" + badge.id;
        if (badge.seat === undefined) return [name + ": the badge sits in no rail slot — a stray div is not a seat"];
        const seated = { id: badge.id, end: badge.end, seat: badge.seat };
        return [sideWound(name, seated), twinsWound(name, seated, worn), orderWound(name, seated, chips)]
            .filter(wound => wound !== "");
    }

    /** @param {string} file @returns {string} */
    const noRailWound = file => file + ": a .running-badge sits outside the rail — a page that wears the badge must wear its <header class=\"hdr\">, never a stray div";

    /** @param {string} file @returns {string} */
    const outsideRailWound = file => file + ": a .running-badge sits outside the rail — the rail is its one seat, never a stray div";

    /** @param {string} file @param {string} railHtml @param {RegExpExecArray[]} badges @returns {string[]} */
    function railWounds(file, railHtml, badges) {
        const slots = [...slotsOf(railHtml, "left"), ...slotsOf(railHtml, "right")];
        const worn = badges.map(badge => seatOf(railHtml, badge, slots, SPAN));
        const chips = [...railHtml.matchAll(CHIP)];
        return worn.flatMap(badge => badgeWounds(file, badge, worn, chips));
    }

    /** @param {string} file @param {string} html @returns {string[]} */
    function pageWounds(file, html) {
        const pageBadges = [...html.matchAll(BADGE)];
        if (pageBadges.length === 0) return [];
        const rail = html.match(RAIL);
        if (rail === null) return [noRailWound(file)];
        const badgesInRail = [...rail[0].matchAll(BADGE)];
        const badgesOutsideRail = pageBadges.length - badgesInRail.length;
        assert(badgesOutsideRail >= 0, "the rail is a slice of the page - its badge read can never outnumber the page read");
        const outsideWounds = badgesOutsideRail > 0 ? [outsideRailWound(file)] : [];
        return [...outsideWounds, ...railWounds(file, rail[0], badgesInRail)];
    }

    /** @type {string[]} */
    const wounds = [];
    for (const file of fs.readdirSync(dir).filter(/** @param {string} name */ name => name.endsWith(HTML_FILE_EXTENSION))) {
        wounds.push(...pageWounds(file, stripHtmlComments(fs.readFileSync(path.join(dir, file), "utf8"))));
    }
    if (wounds.length) { console.error(wounds.join("\n")); process.exit(1); }
' "$public" "$here/_node_tools/rail-seats.js" || { echo "check-js: FAILED - one badge, one home: it rides the rail's .hdr-right before the chip on every page that wears it (drift above)" >&2; fail=1; }

node -e '
    const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
    const [, dir, parserPath] = process.argv;
    assert(dir !== undefined, "the pin reads a directory - pass Sources/api/Public as its argument");
    assert(typeof parserPath === "string" && parserPath.length > 0 && fs.existsSync(parserPath), "the pin reads rail-seats.js - pass its path as the second argument");
    // §10 with the noun changed — two self-contained blocks on purpose: a merged pin means editing a green one to add a seat.
    // a class attribute is a token list, never a prefix: "is-idle rt" is the same timer, "page hdr" the same rail and "is-running running-badge" the same badge — the timer, the badge and the rail all take the token anywhere in the list, and a pin that reads only the first token is green on a page it cannot see
    const { stripHtmlComments, slotsOf, seatOf } = require(parserPath);
    assert([stripHtmlComments, slotsOf, seatOf].every(helper => typeof helper === "function"), "rail-seats.js exports stripHtmlComments, slotsOf, seatOf");
    const HTML_FILE_EXTENSION = ".html";
    const TIMER = /<span\b[^>]*\bclass="(?:[^"]*\s)?rt(?:\s[^"]*)?"[^>]*>/g;
    const BADGE = /<span\b[^>]*\bclass="(?:[^"]*\s)?running-badge(?:\s[^"]*)?"[^>]*>/g;
    const RAIL = /<header\b[^>]*\bclass="(?:[^"]*\s)?hdr(?:\s[^"]*)?"[^>]*>[\s\S]*?<\/header>/;
    const SPAN = /<span\b[^>]*>|<\/span>/g;
    /** @typedef {{ id: string | null, end: number, seat: { start: number, close: number, side: "left" | "right" } | undefined }} Worn */
    /** @typedef {{ id: string, end: number, seat: { start: number, close: number, side: "left" | "right" } }} Seated */

    /** @param {string} name @param {Seated} timer @returns {string} */
    function sideWound(name, timer) {
        assert(timer.seat !== undefined, "sideWound reads a seated run timer");
        switch (timer.seat.side) {
            case "right": return "";
            case "left": return name + ": the run timer rides .hdr-left — the elapsed time reads from the right-hand controls slot on every wearer";
        }
        return assert.fail("unexpected rail slot side: " + String(timer.seat.side));
    }

    /** @param {string} name @param {Seated} timer @param {Worn[]} worn @returns {string} */
    function twinsWound(name, timer, worn) {
        assert(timer.seat !== undefined, "twinsWound reads a seated run timer");
        assert(Array.isArray(worn) && worn.length > 0, "twinsWound reads a non-empty worn list");
        const twins = worn.filter(other => other.seat === timer.seat).length;
        return twins === 1 ? "" : name + ": " + twins + " run timers ride one slot — one elapsed reading, one home";
    }

    /** the one wound §10 has not: the timer leads the badge, as the badge leads the chip */
    /** @param {string} name @param {Seated} timer @param {RegExpExecArray[]} badges @returns {string} */
    function badgeAfterWound(name, timer, badges) {
        assert(timer.seat !== undefined, "badgeAfterWound reads a seated run timer");
        assert(Array.isArray(badges), "badgeAfterWound reads a badge matches list");
        const followed = badges.some(badge => badge.index >= timer.end && badge.index < timer.seat.close);
        return followed ? "" : name + ": no .running-badge follows the run timer in its slot — the timer leads the badge, the badge leads the chip";
    }

    /** @param {string} file @param {Worn} timer @param {Worn[]} worn @param {RegExpExecArray[]} badges @returns {string[]} */
    function timerWounds(file, timer, worn, badges) {
        assert(typeof file === "string" && file.length > 0, "timerWounds reads a filename");
        assert(Array.isArray(worn) && worn.length > 0, "timerWounds reads a non-empty worn list");
        assert(Array.isArray(badges), "timerWounds reads a badge matches list");
        if (timer.id === null) return [file + ": a run timer carries no id - no wearer can mount its feed"];
        const name = file + "#" + timer.id;
        if (timer.seat === undefined) return [name + ": the run timer sits in no rail slot — a stray span is not a seat"];
        const seated = { id: timer.id, end: timer.end, seat: timer.seat };
        return [sideWound(name, seated), twinsWound(name, seated, worn), badgeAfterWound(name, seated, badges)]
            .filter(wound => wound !== "");
    }

    /** @type {string[]} */
    const wounds = [];
    for (const file of fs.readdirSync(dir).filter(/** @param {string} name */ name => name.endsWith(HTML_FILE_EXTENSION))) {
        const rail = stripHtmlComments(fs.readFileSync(path.join(dir, file), "utf8")).match(RAIL);
        if (rail === null) continue;
        const timers = [...rail[0].matchAll(TIMER)];
        if (timers.length === 0) continue;
        const slots = [...slotsOf(rail[0], "left"), ...slotsOf(rail[0], "right")];
        const worn = timers.map(timer => seatOf(rail[0], timer, slots, SPAN)), badges = [...rail[0].matchAll(BADGE)];
        wounds.push(...worn.flatMap(timer => timerWounds(file, timer, worn, badges)));
    }
    if (wounds.length) { console.error(wounds.join("\n")); process.exit(1); }
' "$public" "$here/_node_tools/rail-seats.js" || { echo "check-js: FAILED - one timer, one home: it rides .hdr-right ahead of the badge on every page that wears it (drift above)" >&2; fail=1; }

node - "$public" <<'JS' || { echo "check-js: FAILED - retired brand guard: .app-*/.gt-* branding stays retired, index.html & graph.html headers stay brand-free with Graph title, and checkToolbarHeader stays pinned (drift above)" >&2; fail=1; }
    const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
    const PUBLIC_DIR_ARG_INDEX = 2;
    const rawDir = process.argv[PUBLIC_DIR_ARG_INDEX];
    assert(typeof rawDir === "string" && rawDir.length > 0 && fs.existsSync(rawDir), "the pin reads an existing directory - pass Sources/api/Public as its argument");
    const dir = rawDir;
    const INDEX_PAGE = "index.html";
    const GRAPH_PAGE = "graph.html";
    const GRAPH_SCRIPT = "graph.js";
    const GUARDED_PAGES = Object.freeze([INDEX_PAGE, GRAPH_PAGE]);
    const TEXT_ENCODING = "utf8";
    const EXPECTED_HEADER_COUNT = 1;
    const COMMENT = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g;
    const LINE_COMMENT = /\/\/[^\n]*/g;
    const SCAN = /\.(html|css|js)$/;
    const RETIRED_CLASS = /(?<![\w-])(?:app-(?:brand|title|subtitle|version)|gt-(?:title-group|subtitle|version))(?![\w-])/;
    const RETIRED_SLOGAN = /so dreamers can dream/i;
    const RETIRED_TOKEN_PATTERNS = Object.freeze([RETIRED_CLASS, RETIRED_SLOGAN]);
    const HEADER_BLOCK = /<header\b[^>]*>[\s\S]*?<\/header>/gi;
    const HEADER_BANS = Object.freeze([/\bopenloop\b/i, RETIRED_SLOGAN, /\bversion\s+1\.0\b/i]);
    const GRAPH_TITLE_PATTERN = /<span\b[^>]*\bclass="(?:[^"]*\s)?gt-title(?:\s[^"]*)?"[^>]*>\s*Graph\s*<\/span>/;
    const SANITY_LIST_PATTERN = /const SANITY_CHECKS = \[([\s\S]*?)\];/;
    const GRAPH_HEADER_CHECK_NAME = "checkToolbarHeader";
    const GRAPH_HEADER_CHECK_PATTERN = /\bcheckToolbarHeader\b/;

    /** @param {string} file @returns {boolean} */
    const isScannable = file => SCAN.test(file);

    /** @param {string} text @param {readonly RegExp[]} patterns @returns {string[]} */
    function matchedTokens(text, patterns) {
        assert(typeof text === "string" && patterns.length > 0, "matchedTokens requires text and non-empty patterns");
        return patterns.flatMap(rx => {
            const m = text.match(rx);
            return m ? [m[0]] : [];
        });
    }

    /** @param {string} file @returns {string} */
    function readClean(file) {
        assert(typeof file === "string" && file.length > 0, "readClean requires a non-empty filename");
        const full = path.join(dir, file);
        assert(fs.existsSync(full), `${file} is missing - a ban alone passes an empty world green`);
        return fs.readFileSync(full, TEXT_ENCODING).replace(COMMENT, "");
    }

    /** @param {string} parent @returns {string[]} */
    function nestedScannable(parent) {
        assert(typeof parent === "string" && fs.existsSync(parent), "nestedScannable requires an existing directory");
        return fs.readdirSync(parent, { withFileTypes: true }).flatMap(entry => {
            const full = path.join(parent, entry.name);
            if (entry.isDirectory()) return nestedScannable(full);
            return isScannable(entry.name) ? [path.relative(dir, full)] : [];
        });
    }

    /** @returns {string[]} */
    function scannableFiles() {
        const subdirs = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory());
        const nested = subdirs.flatMap(e => nestedScannable(path.join(dir, e.name)));
        assert(nested.length === 0, `this scan reads Public/ flat, so a nested file is invisible to it: ${nested.join(", ")}`);
        const files = fs.readdirSync(dir).filter(isScannable);
        assert(files.length > 0, "Public/ carries no scannable files - a ban alone passes an empty world green");
        for (const req of [...GUARDED_PAGES, GRAPH_SCRIPT]) assert(files.includes(req), `${req} is missing from Public/`);
        return files;
    }

    /** @param {string} file @returns {string[]} */
    function retiredTokenWounds(file) {
        return matchedTokens(readClean(file), RETIRED_TOKEN_PATTERNS)
            .map(token => `${file}: retired brand token "${token}" - header branding was retired from Public/`);
    }

    /** @param {string} page @returns {string} */
    function soleHeaderOf(page) {
        assert(GUARDED_PAGES.includes(page), `soleHeaderOf expects a guarded page, got: ${page}`);
        const headers = [...readClean(page).matchAll(HEADER_BLOCK)];
        assert(headers.length === EXPECTED_HEADER_COUNT && headers[0][0].trim() !== "", `${page} must declare exactly one non-empty <header> (found ${headers.length})`);
        return headers[0][0];
    }

    /** @param {string} page @param {string} header @returns {string[]} */
    function headerBanWounds(page, header) {
        assert(header.trim() !== "", `${page}: headerBanWounds requires a non-empty header`);
        return matchedTokens(header, HEADER_BANS)
            .map(token => `${page} <header>: forbidden brand text "${token}" - keep the header brand-free`);
    }

    /** @param {string} header @returns {string[]} */
    function graphTitleWounds(header) {
        assert(header.trim() !== "", `${GRAPH_PAGE}: graphTitleWounds requires a non-empty header`);
        return GRAPH_TITLE_PATTERN.test(header)
            ? []
            : [`${GRAPH_PAGE} <header>: missing single-line <span class="gt-title">Graph</span>`];
    }

    /** @param {string} page @returns {string[]} */
    function pageHeaderWounds(page) {
        assert(GUARDED_PAGES.includes(page), `pageHeaderWounds expects a guarded page, got: ${page}`);
        const header = soleHeaderOf(page);
        switch (page) {
            case INDEX_PAGE: return headerBanWounds(page, header);
            case GRAPH_PAGE: return [...headerBanWounds(page, header), ...graphTitleWounds(header)];
        }
        return assert.fail(`unhandled guarded page: ${page}`);
    }

    /** @returns {string[]} */
    function graphDoorWounds() {
        const match = readClean(GRAPH_SCRIPT).match(SANITY_LIST_PATTERN);
        assert(match !== null && match[1].trim() !== "", `${GRAPH_SCRIPT} declares no SANITY_CHECKS array`);
        const body = match[1].replace(LINE_COMMENT, "");
        return GRAPH_HEADER_CHECK_PATTERN.test(body)
            ? []
            : [`${GRAPH_SCRIPT}: SANITY_CHECKS must list ${GRAPH_HEADER_CHECK_NAME}`];
    }

    const files = scannableFiles();
    const wounds = [...files.flatMap(retiredTokenWounds), ...GUARDED_PAGES.flatMap(pageHeaderWounds), ...graphDoorWounds()];
    if (wounds.length) { console.error(wounds.join("\n")); process.exit(1); }
JS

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

node -e '
    const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    assert(dir !== undefined, "the pin reads a directory - pass Sources/api/Public as its argument");
    // cssTextOf / rulesOf twin §12 on purpose — a node -e pin is its own process, and a shared prelude would edit a green pin to add a skin
    const HOME_SHEET = "runtimer.css";
    const SUBJECT = ".rt";
    const RUNG = "@media (max-width: 360px)";
    const MOTION = "@media (prefers-reduced-motion: reduce)";
    const RUNG_SCOPE = ".hdr-right .rt";
    const SEAT = RUNG_SCOPE; // the fixed-width rail seat — the rung sibling, one home in this sheet
    const SEAT_FACE_BAN = ["width", "text-overflow", "overflow", "padding", "border", "background", "display"];
    const CARVE_OUT = "styles.css";
    const INK_TOKENS = ["--rt-ink", "--rt-live-ink", "--rt-idle-ink"];
    const INK_DECLARATION = /^(--rt-[\w-]+)\s*:/;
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

    /** @param {string} body @returns {string[]} the declared property names — a declaration, never a var() inside one */
    function propsOf(body) {
        return body.split(";").map(line => line.trim()).filter(line => line !== "")
            .map(line => line.slice(0, line.indexOf(":")).trim().toLowerCase());
    }

    /** @param {Rule} seat @returns {string[]} the seat grammar: a ch floor, a flex-end anchor, no shrinking */
    function seatGrammarWounds(seat) {
        const props = propsOf(seat.body);
        /** @type {string[]} */ const out = [];
        if (!props.includes("min-width") || !/min-width\s*:\s*[^;]*[\d.]+ch/.test(seat.body)) out.push(HOME_SHEET + ": the seat floors in ch - read \"" + seat.body.replace(/\s+/g, " ").trim().slice(0, QUOTE_CHARS) + "\"");
        if (!props.includes("justify-content") || !/justify-content\s*:\s*flex-end/.test(seat.body)) out.push(HOME_SHEET + ": the seat anchors its readout at flex-end - the digits hug the badge edge in every pose");
        if (!props.includes("flex-shrink") || !/flex-shrink\s*:\s*0/.test(seat.body)) out.push(HOME_SHEET + ": the seat refuses to shrink - the rail\x27s flex never squeezes the readout");
        return out;
    }

    /** @param {Rule} seat @returns {string[]} the seat is invisible geometry: a fill or an edge would make it a third chip in the corner */
    function seatFaceWounds(seat) {
        const worn = propsOf(seat.body).filter(prop => SEAT_FACE_BAN.includes(prop) || prop.startsWith("--rt-"));
        return worn.length ? [HOME_SHEET + ": the seat is invisible geometry - read " + worn.join(", ") + " (no width, no overflow, no padding/border/background/display, no --rt-* token)"] : [];
    }

    /** @param {Rule} seat @param {Rule} base @param {Rule} rung @returns {string[]} */
    function seatOrderWounds(seat, base, rung) {
        if (seat.at > base.at && seat.at < rung.at) return [];
        return [HOME_SHEET + ": the seat sits between the base and the narrow rung - the rung shares its selector and must win at " + RUNG + " (read seat at " + seat.at + ", base " + base.at + ", rung " + rung.at + ")"];
    }

    /** @param {Rule} rung @returns {string[]} */
    function rungResetWounds(rung) {
        if (/min-width\s*:\s*0\b/.test(rung.body)) return [];
        return [HOME_SHEET + ": the narrow rung resets the seat\x27s floor - a 1px width does not beat a min-width, so the hidden seat paints ~56px; add min-width: 0"];
    }

    /** @param {string} file @param {Rule[]} rules @returns {string[]} any sheet or page <style> that scopes the strip to the rail */
    function railStrayWounds(file, rules) {
        return rules.filter(rule => /\.hdr[\w-]*/.test(rule.prelude) && /\.rt(?![\w-])/.test(rule.prelude))
            .map(rule => file + ": \"" + rule.prelude + "\" under [" + (rule.scope === "" ? "no media block" : rule.scope) + "] - the fixed rail seat has one home, " + HOME_SHEET + "; a page or a sheet that scopes .rt to the rail shifts the right cluster");
    }

    assert(fs.existsSync(path.join(dir, HOME_SHEET)), HOME_SHEET + " carries the timer skin - the pin reads it, and it is not there");
    const own = rulesOf(cssTextOf(HOME_SHEET));
    const subjects = own.filter(isSubject);
    const base = subjects.filter(rule => rule.scope === "");
    assert(base.length > 0, HOME_SHEET + " declares no bare " + SUBJECT + " rule - the timer lost its base skin");
    for (const rule of subjects.filter(rule => rule.scope !== "" && rule.scope !== MOTION)) {
        wounds.push(HOME_SHEET + ": a " + SUBJECT + " rule sits under [" + rule.scope + "] - the rung (" + RUNG + ") is rail-scoped (" + RUNG_SCOPE + "), and the only other known scope is the " + MOTION + " stamp; a whole-selector copy under the rung hides the log-row seats");
    }
    const rungs = own.filter(rule => rule.scope === RUNG);
    for (const rule of rungs.filter(rule => rule.prelude !== RUNG_SCOPE)) {
        wounds.push(HOME_SHEET + ": a rung sits under [" + RUNG + "] with selector [" + rule.prelude + "] - the rung is rail-scoped (" + RUNG_SCOPE + "); a rung under any other scope is the same wound");
    }
    const seated = rungs.filter(rule => rule.prelude === RUNG_SCOPE);
    if (seated.length !== 1) wounds.push(HOME_SHEET + " carries exactly one " + RUNG + " " + RUNG_SCOPE + " rung - read " + seated.length + " (absence is a property of the width, so the rung is one rule in one sheet)");
    for (const rung of seated) {
        if (/display\s*:/.test(rung.body)) wounds.push(HOME_SHEET + ": the narrow rung sets display - it goes visually hidden (position + clip), never display:none");
        if (!/position\s*:\s*absolute/.test(rung.body) || !/clip-path\s*:\s*inset\(50%\)/.test(rung.body)) wounds.push(HOME_SHEET + ": the narrow rung must take the strip out of the row and clip it to nothing - read \"" + rung.body.replace(/\s+/g, " ").trim().slice(0, QUOTE_CHARS) + "\"");
        if (rung.at < base[0].at) wounds.push(HOME_SHEET + ": the narrow rung precedes the base rule - it must ride after it");
    }
    const seats = own.filter(rule => rule.prelude === SEAT && rule.scope === "");
    if (seats.length !== 1) wounds.push(HOME_SHEET + " carries exactly one bare " + SEAT + " seat - read " + seats.length + " (the rung is its sibling, so the seat is one rule in one sheet)");
    for (const seat of seats) wounds.push(...seatGrammarWounds(seat), ...seatFaceWounds(seat));
    for (const seat of seats) for (const rung of seated) wounds.push(...seatOrderWounds(seat, base[0], rung));
    for (const rung of seated) wounds.push(...rungResetWounds(rung));
    for (const file of fs.readdirSync(dir).filter(name => SCAN.test(name) && name !== HOME_SHEET)) {
        wounds.push(...railStrayWounds(file, rulesOf(cssTextOf(file))));
    }
    const hasCarveOut = fs.existsSync(path.join(dir, CARVE_OUT));
    const carveSheet = hasCarveOut ? rulesOf(cssTextOf(CARVE_OUT)) : [];
    if (!hasCarveOut) wounds.push(CARVE_OUT + " is missing - the carve-out has no sheet to wound from, and the light room loses its one ink rule");
    const carveOut = carveSheet.filter(isSubject);
    if (carveOut.length !== 1) wounds.push(CARVE_OUT + " carries exactly one whole-selector " + SUBJECT + " rule (the carve-out) - read " + carveOut.length);
    for (const carve of carveOut) {
        if (carve.scope !== "") {
            wounds.push(CARVE_OUT + ": the carve-out " + SUBJECT + " rule sits under [" + carve.scope + "] - the carve-out is the bare re-ink, never a parked rung");
            continue;
        }
        const declarations = carve.body.split(";").map(line => line.trim()).filter(line => line !== "");
        const inkTokens = declarations.map(line => INK_DECLARATION.exec(line)).filter(m => m !== null).map(m => m[1]);
        const other = declarations.filter(line => !INK_DECLARATION.test(line));
        const isInkOnly = other.length === 0 && inkTokens.length === INK_TOKENS.length && INK_TOKENS.every(token => inkTokens.includes(token));
        if (!isInkOnly) wounds.push(CARVE_OUT + ": the carve-out " + SUBJECT + " rule carries the three ink tokens only - read [" + inkTokens.join(", ") + "]" + (other.length ? " + other declarations [" + other[0].slice(0, QUOTE_CHARS) + "]" : ""));
    }
    for (const rule of carveSheet.filter(rule => !isSubject(rule) && /--rt-[\w-]+\s*:/.test(rule.body))) {
        wounds.push(CARVE_OUT + ": \"" + rule.prelude + "\" carries a token — the carve-out ink lives in the bare " + SUBJECT + " rule above; a scoped " + SUBJECT + " rule is geometry only, never an ink re-ink");
    }
    for (const file of fs.readdirSync(dir).filter(name => SCAN.test(name) && name !== HOME_SHEET && name !== CARVE_OUT)) {
        for (const rule of rulesOf(cssTextOf(file)).filter(isSubject)) {
            wounds.push(file + ": \"" + rule.prelude + "\" under [" + (rule.scope === "" ? "no media block" : rule.scope) + "] - the timer skin has one home, " + HOME_SHEET + "; a page face decides neither its corner nor its visibility");
        }
    }
    if (wounds.length) { console.error(wounds.join("\n")); process.exit(1); }
' "$public" || { echo "check-js: FAILED - one timer skin, one home: the narrow-screen rule is runtimer.css alone, after its base block, no page writes the timer, and the fixed-width rail seat is one unscoped .hdr-right .rt rule between the base and the rung (ch floor, flex-end, flex-shrink 0, nothing else), reset by the rung and scoped to the rail in no other sheet (drift above)" >&2; fail=1; }

node -e '
    const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
    const dir = process.argv[1];
    assert(dir !== undefined, "the pin reads a directory - pass Sources/api/Public as its argument");
    // cssTextOf / rulesOf twin §12 on purpose — a node -e pin is its own process, and a shared prelude would edit a green pin to add a skin
    const HOME_SHEET = "field.css";
    const PROOF_PAGE = "index.html";
    const PROOF_SHEET = "styles.css";
    const CHECK = "checkIdeaWheelRule";
    const NOT_FOCUS = /:not\(\s*:focus\s*\)/;
    const TYPING_SURFACE = /(?:\.field(?:-capsule)?|textarea|input)(?![\w-])/;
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

    /** @param {string} css @returns {Rule[]} */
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

    /** @param {string} body @returns {string[]} */
    function propsOf(body) {
        return body.split(";").map(line => line.trim()).filter(line => line !== "")
            .map(line => line.slice(0, line.indexOf(":")).trim().toLowerCase());
    }

    /** @param {Rule} rule @returns {boolean} */
    const isWheelRule = rule => NOT_FOCUS.test(rule.prelude) && TYPING_SURFACE.test(rule.prelude)
        && propsOf(rule.body).some(prop => prop === "overflow" || prop.startsWith("overflow-"));

    /** @param {string} file @returns {string[]} */
    function linksOf(file) {
        return [...fs.readFileSync(path.join(dir, file), "utf8").matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)]
            .map(m => {
                const href = m[0].match(/\bhref="([^"]+)"/);
                assert(href !== null, file + ": a stylesheet link carries no readable href - read \"" + m[0].replace(/\s+/g, " ").trim().slice(0, QUOTE_CHARS) + "\" (the pin compares link order, so it may not drop a link)");
                return href[1];
            });
    }

    assert(fs.existsSync(path.join(dir, HOME_SHEET)), HOME_SHEET + " carries the wheel rule - the pin reads it, and it is not there");
    const home = rulesOf(cssTextOf(HOME_SHEET)).filter(isWheelRule);
    assert(home.length > 0, HOME_SHEET + " declares no :not(:focus) overflow rule - the wheel rule lost its home, and a ban alone passes an empty world green");
    for (const file of fs.readdirSync(dir).filter(name => SCAN.test(name) && name !== HOME_SHEET)) {
        for (const rule of rulesOf(cssTextOf(file)).filter(isWheelRule)) {
            wounds.push(file + ": \"" + rule.prelude.slice(0, QUOTE_CHARS) + "\" writes overflow under :not(:focus)" + (file.endsWith(".html") ? " in its <style>" : "")
                + " - the wheel rule has one home, " + HOME_SHEET + "; a twin here is a second rule to keep in sync");
        }
    }
    const links = linksOf(PROOF_PAGE), kitAt = links.indexOf(HOME_SHEET), pageAt = links.indexOf(PROOF_SHEET);
    if (kitAt === -1) wounds.push(PROOF_PAGE + " does not link " + HOME_SHEET + " - the idea field cannot wear the kit, so the wheel rule cannot reach it");
    else if (pageAt !== -1 && kitAt > pageAt) {
        wounds.push(PROOF_PAGE + " links " + HOME_SHEET + " after " + PROOF_SHEET + " - equal specificity resolves by source order, so the light room re-ink would lose to the kit dark defaults (read " + links.join(" → ") + ")");
    }
    const list = fs.readFileSync(path.join(dir, "app.js"), "utf8").match(/const SANITY_CHECKS = \[([\s\S]*?)\];/);
    if (list === null) wounds.push("app.js declares no SANITY_CHECKS list - the home door has no suite to name the wheel rule in");
    else if (!new RegExp("\\b" + CHECK + "\\b").test(list[1])) {
        wounds.push("SANITY_CHECKS does not name " + CHECK + " - a dropped check leaves the door green while proving nothing");
    }
    if (wounds.length) { console.error(wounds.join("\n")); process.exit(1); }
' "$public" || { echo "check-js: FAILED - one wheel rule, one home: field.css alone ties a typing surface overflow to :not(:focus), index.html links it before styles.css, and SANITY_CHECKS names checkIdeaWheelRule (drift above)" >&2; fail=1; }

node -e '
    const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
    const rawDir = process.argv[1];
    assert(rawDir !== undefined, "the pin reads a directory - pass Sources/api/Public as its argument");
    const dir = rawDir;
    const HOME_SHEET = "field.css";
    const CHECK = "checkIdeaSavedFace";
    const TOKEN = "--field-saved-ink";
    const TOKEN_DECL = new RegExp(TOKEN + "\\s*:");
    const FIELD_SAVED = ".field.saved:not(:focus)";
    const CAPSULE_SAVED = ".field-capsule.saved:not(:focus-within)";
    const MOTION = "@media (prefers-reduced-motion: reduce)";
    const ALLOWED_OUTSIDE = [".btn.saved", ".idea-capture.saved", ".idea-capture.saved .idea-saved-note", ".save-indicator.saved", ".wf-save-indicator.saved"];
    const COMMENT = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g;
    const STYLE = /<style\b[^>]*>([\s\S]*?)<\/style>/g;
    const SCAN = /\.(html|css)$/;
    const SAVED = /\.saved(?![\w-])/;
    const QUOTE_CHARS = 90;
    /** @typedef {{ prelude: string, scope: string, body: string, at: number }} Rule */

    /** @param {string} body @returns {string} */
    const quote = body => body.replace(/\s+/g, " ").trim().slice(0, QUOTE_CHARS);

    /** @param {string} file @returns {string} */
    function cssTextOf(file) {
        const text = fs.readFileSync(path.join(dir, file), "utf8").replace(COMMENT, "");
        switch (path.extname(file)) {
            case ".html": return [...text.matchAll(STYLE)].map(m => m[1]).join("\n");
            case ".css": return text;
        }
        throw new Error("cssTextOf: unexpected asset extension on " + file);
    }

    /** @param {string} css @param {number} at @param {number} start @param {string[]} scopes @returns {{ rule?: Rule, next: number }} */
    function openRule(css, at, start, scopes) {
        const prelude = css.slice(start, at).replace(/\s+/g, " ").trim();
        if (prelude.startsWith("@")) { scopes.push(prelude); return { next: at }; }
        const end = css.indexOf("}", at);
        assert(end > at, "a rule never closes - an unclosed body escapes every pin");
        const scope = scopes.length === 0 ? "" : scopes[scopes.length - 1];
        return { rule: { prelude, scope, body: css.slice(at + 1, end), at: start }, next: end };
    }

    /** @param {string[]} scopes */
    function popScope(scopes) {
        assert(scopes.length > 0, "unmatched closing brace - malformed CSS escapes every pin");
        scopes.pop();
    }

    /** @param {string} css @returns {Rule[]} */
    function rulesOf(css) {
        /** @type {{ rules: Rule[], scopes: string[] }} */ const state = { rules: [], scopes: [] };
        for (let i = 0, start = 0; i < css.length; i++) {
            if (css[i] === "{") { const step = openRule(css, i, start, state.scopes); if (step.rule !== undefined) state.rules.push(step.rule); i = step.next; start = step.next + 1; }
            else if (css[i] === "}") { popScope(state.scopes); start = i + 1; }
            else if (css[i] === ";") start = i + 1;
        }
        assert(state.scopes.length === 0, "unclosed at-rule block - malformed CSS escapes every pin");
        return state.rules;
    }

    const OPENER = "([", CLOSER = ")]";
    /** @param {string} ch @returns {number} */
    const depthDelta = ch => OPENER.includes(ch) ? 1 : CLOSER.includes(ch) ? -1 : 0;

    /** @param {string} text @returns {string[]} */
    function partsOf(text) {
        /** @type {string[]} */ const parts = [""];
        let depth = 0;
        for (const ch of text) {
            if (ch === "," && depth === 0) parts.push(""); else parts[parts.length - 1] += ch;
            depth += depthDelta(ch);
            assert(depth >= 0, "unmatched closing delimiter in selector: " + text);
        }
        assert(depth === 0, "unclosed delimiter in selector: " + text);
        return parts.map(part => part.trim());
    }

    /** @param {Rule[]} rules @param {string} selector @returns {{ rule: Rule | undefined, wounds: string[] }} */
    function soleOf(rules, selector) {
        const found = rules.filter(rule => partsOf(rule.prelude).includes(selector));
        const wounds = found.length === 1 ? [] : [HOME_SHEET + " declares exactly one [" + selector + "] rule - read " + found.length + " (a state is one rule in one sheet, and absence passes an empty world green)"];
        return { rule: found[0], wounds };
    }

    /** @param {Rule | undefined} saved @param {Rule | undefined} beat @param {string} beatName @returns {string[]} */
    function orderWounds(saved, beat, beatName) {
        if (saved === undefined || beat === undefined || saved.at >= beat.at) return [];
        return [HOME_SHEET + ": the saved rule precedes " + beatName + " (read " + saved.at + " vs " + beat.at + ") - equal specificity, so source order decides, and a receipt a hover erases is not a receipt"];
    }

    /** @param {Rule | undefined} saved @param {string} selector @returns {string[]} */
    function grammarWounds(saved, selector) {
        if (saved === undefined) return [];
        /** @type {string[]} */ const out = [];
        if (!/border-color\s*:[^;]*var\(--field-saved-ink\)/.test(saved.body) || !/background\s*:[^;]*var\(--field-saved-ink\)/.test(saved.body)) {
            out.push(HOME_SHEET + ": " + selector + " derives its border-color AND its background from var(--field-saved-ink) - read \"" + quote(saved.body) + "\"");
        }
        if (/var\(--field-surface\)/.test(saved.body)) out.push(HOME_SHEET + ": " + selector + " routes the wash through --field-surface - a seat re-inks that token at (0,3,0), and a state that loses to a seat token is not a state");
        return out;
    }

    /** @param {Rule[]} bare @param {string} selector @returns {string[]} */
    function baseTransitionWounds(bare, selector) {
        const base = soleOf(bare, selector);
        const fade = base.rule !== undefined && !/transition\s*:[^;]*background-color/.test(base.rule.body)
            ? [HOME_SHEET + ": " + selector + " fades background-color - read \"" + quote(base.rule.body) + "\""] : [];
        return [...base.wounds, ...fade];
    }

    /** @param {Rule[]} bare @returns {string[]} */
    function baseFadeWounds(bare) {
        const token = bare.some(rule => rule.prelude === ":root" && TOKEN_DECL.test(rule.body))
            ? [] : [HOME_SHEET + " :root declares " + TOKEN + " - the receipt has no ink to derive from"];
        return [...token, ...[".field", ".field-capsule"].flatMap(selector => baseTransitionWounds(bare, selector))];
    }

    /** @param {Rule[]} own @returns {string[]} */
    function motionWounds(own) {
        const twins = own.filter(rule => rule.scope === MOTION && partsOf(rule.prelude).some(part => SAVED.test(part)));
        const out = twins.length === 1 ? [] : [HOME_SHEET + " carries exactly one saved rule under its " + MOTION + " stamp - read " + twins.length + " (a second twin is a second curve to keep in sync)"];
        for (const twin of twins) {
            if (!/transition\s*:[^;]*1\.2s/.test(twin.body)) out.push(HOME_SHEET + ": the reduced-motion saved rule fades over 1.2s, both properties - read \"" + quote(twin.body) + "\"");
        }
        return out;
    }

    /** @param {string} file @param {Rule} rule @returns {string[]} */
    function ruleStrayWounds(file, rule) {
        const saved = partsOf(rule.prelude).filter(part => SAVED.test(part));
        if (saved.length === 0) return [];
        const out = saved.filter(part => !ALLOWED_OUTSIDE.includes(part))
            .map(part => file + ": \"" + part + "\" paints .saved outside " + HOME_SHEET + " - the saved face has one home, the kit; the seats it does not own are exactly " + ALLOWED_OUTSIDE.join(" | "));
        if (/transition\s*:/.test(rule.body)) {
            out.push(file + ": \"" + rule.prelude.slice(0, QUOTE_CHARS) + "\" still fades a .saved surface - the 1.2s reduced-motion twin rides in " + HOME_SHEET);
        }
        return out;
    }

    /** @returns {string[]} */
    function outsideWounds() {
        const files = fs.readdirSync(dir).filter(name => SCAN.test(name) && name !== HOME_SHEET);
        return files.flatMap(file => rulesOf(cssTextOf(file)).flatMap(rule => ruleStrayWounds(file, rule)));
    }

    /** @returns {string[]} */
    function doorWounds() {
        const list = fs.readFileSync(path.join(dir, "app.js"), "utf8").match(/const SANITY_CHECKS = \[([\s\S]*?)\];/);
        if (list === null) return ["app.js declares no SANITY_CHECKS list - the home door has no suite to name the saved face in"];
        return new RegExp("\\b" + CHECK + "\\b").test(list[1])
            ? [] : ["SANITY_CHECKS does not name " + CHECK + " - a dropped check leaves the door green while proving nothing"];
    }

    /** @param {Rule[]} own @returns {string[]} */
    function homeWounds(own) {
        const bare = own.filter(rule => rule.scope === "");
        const fieldSaved = soleOf(bare, FIELD_SAVED), hover = soleOf(bare, ".field:hover");
        const capsuleSaved = soleOf(bare, CAPSULE_SAVED), focusWithin = soleOf(bare, ".field-capsule:focus-within");
        return [...fieldSaved.wounds, ...hover.wounds, ...capsuleSaved.wounds, ...focusWithin.wounds,
            ...orderWounds(fieldSaved.rule, hover.rule, ":hover"), ...orderWounds(capsuleSaved.rule, focusWithin.rule, ":focus-within"),
            ...grammarWounds(fieldSaved.rule, FIELD_SAVED), ...grammarWounds(capsuleSaved.rule, CAPSULE_SAVED),
            ...baseFadeWounds(bare), ...motionWounds(own)];
    }

    assert(fs.existsSync(path.join(dir, HOME_SHEET)), HOME_SHEET + " carries the saved state - the pin reads it, and it is not there");
    const wounds = [...homeWounds(rulesOf(cssTextOf(HOME_SHEET))), ...outsideWounds(), ...doorWounds()];
    if (wounds.length) { console.error(wounds.join("\n")); process.exit(1); }
' "$public" || { echo "check-js: FAILED - one saved face, one home: field.css alone styles a saved typing surface (last rung, focus guarded, one --field-saved-ink token, the reduced-motion fade in the kit), no other sheet or page <style> paints one, and SANITY_CHECKS names checkIdeaSavedFace (drift above)" >&2; fail=1; }

node - "$public" <<'JS' || { echo "check-js: FAILED - one home for the reader's stillness: bubble.js owns it, both thread pages wear it once, the export surface is the pinned name list, and both doors name what proves it (drift above)" >&2; fail=1; }
    const assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
    const dir = process.argv[2];
    assert(dir !== undefined, 'the pin reads a directory - pass Sources/api/Public as its argument');
    const HOME = 'bubble.js';
    const GRAPH_PAGE = 'graph.js';
    const LOG_PAGE = 'workflow-log.js';
    const PAGES = [GRAPH_PAGE, LOG_PAGE];
    const CHAT_PANEL = 'chat-panel.js';
    const JS_EXT = '.js';
    const EXPECTED_WEAR_COUNT = 1;
    const WEAR_CALLS = ['snapshotReading(', 'restoreReading('];
    const ENGINE = ['anchorBubbleOf', 'topBubbleOf', 'correctScroll', 'rangeFromAnchor', 'readingEnd', 'bubbleOfAnchor', 'spanOf', 'elementFromPoint'];
    const EXPORT_GLOBAL = 'OpenLoopBubble';
    const IDENT_PATTERN = /[A-Za-z_][A-Za-z0-9_]*/g;
    const PUBLIC_LIST_PATTERN = /PUBLIC_BUBBLE = Object\.freeze\((\[[^\]]*\])/;
    const EXPORT_LITERAL_PATTERN = /window\.OpenLoopBubble = Object\.freeze\(\{([\s\S]*?)\}\);/;
    const CHILDLESS_TEXT_PATTERN = /<div class="\$\{textCls\}"\$\{free\}\$\{clamp\}>\$\{esc\(text\)\}<\/div>/;
    const SANITY_LIST_PATTERN = /const SANITY_CHECKS = \[([\s\S]*?)\];/;
    const SUITE_CALL_PATTERN = /OpenLoopBubble\.runBubbleSanityChecks\(\)/;
    const GRAPH_CHECK = 'checkThreadReadingStill';
    const LOG_CHECK = 'checkBubbleSuite';

    /** @param {string} file @returns {string} */
    function read(file) {
        const full = path.join(dir, file);
        assert(fs.existsSync(full), `${file} must exist in ${dir}`);
        return fs.readFileSync(full, 'utf8');
    }

    /** @returns {string[]} */
    function otherScripts() {
        return fs.readdirSync(dir).filter(name => name.endsWith(JS_EXT) && name !== HOME);
    }

    /** @param {string} text @returns {string[]} */
    function namesOf(text) {
        const names = text.match(IDENT_PATTERN);
        if (!names) throw new Error(`${HOME}: the export list spells no names - an empty surface is drift, never a green compare`);
        return names.sort();
    }

    /** @param {string[]} scripts @returns {string[]} */
    function engineCopyWounds(scripts) {
        assert(ENGINE.length > 0, 'ENGINE name inventory must be non-empty');
        return scripts.flatMap(file => {
            const text = read(file);
            return ENGINE.filter(name => new RegExp(`\\b${name}\\b`).test(text))
                .map(name => `${file}: carries ${name} — the reader's stillness has one home, ${HOME}, and a private copy drifts`);
        });
    }

    /** @returns {string[]} */
    function wearSiteWounds() {
        assert(PAGES.length > 0 && WEAR_CALLS.length > 0, 'PAGES and WEAR_CALLS must be non-empty');
        const expected = [[CHAT_PANEL, EXPECTED_WEAR_COUNT], ...PAGES.map(page => [page, 0])];
        return expected.flatMap(([page, want]) => {
            const text = read(page);
            return WEAR_CALLS.flatMap(call => {
                const count = text.split(call).length - 1;
                return count === want ? [] : [`${page}: wears ${call} ${count} times — expected ${want}: the shared repaint in ${CHAT_PANEL} only, never a page twin`];
            });
        });
    }

    /** @param {string} bubble @param {string} callers @returns {string[]} */
    function exportSurfaceWounds(bubble, callers) {
        const list = bubble.match(PUBLIC_LIST_PATTERN), literal = bubble.match(EXPORT_LITERAL_PATTERN);
        if (!list || !literal) return [`${HOME}: the export surface is one frozen object spelled against one PUBLIC_BUBBLE list`];
        const listed = namesOf(list[1]), exported = namesOf(literal[1]), out = [];
        if (listed.length !== exported.length || listed.some((name, i) => name !== exported[i])) {
            out.push(`${HOME}: PUBLIC_BUBBLE and the frozen export object name different sets — a new name is spelled in both, a dead one goes private`);
        }
        const dead = listed.filter(name => !new RegExp(`\\b(?:${EXPORT_GLOBAL}|bubble)\\.${name}\\b`).test(callers));
        return dead.length ? [...out, `${HOME}: dead export(s) in PUBLIC_BUBBLE (${dead.join(', ')}) — private by default; remove unused names from the export surface`] : out;
    }

    /** @param {string} bubble @returns {string[]} */
    function textNodeWounds(bubble) {
        return CHILDLESS_TEXT_PATTERN.test(bubble) ? []
            : [`${HOME}: bubbleHtml's text element is one childless text node — an inline chip inside it shifts every character offset the reader's anchor depends on`];
    }

    /** @param {string} file @param {string} checkName @returns {string[]} */
    function sanityCheckWounds(file, checkName) {
        const list = read(file).match(SANITY_LIST_PATTERN);
        return list && new RegExp(`\\b${checkName}\\b`).test(list[1]) ? []
            : [`${file}: SANITY_CHECKS does not name ${checkName} — a dropped check leaves the door green while proving nothing`];
    }

    /** @returns {string[]} */
    function doorWounds() {
        const suite = SUITE_CALL_PATTERN.test(read(GRAPH_PAGE)) ? []
            : [`${GRAPH_PAGE}: the door never calls ${HOME}'s suite — the checks it names are the ones that never run`];
        return [...sanityCheckWounds(GRAPH_PAGE, GRAPH_CHECK), ...suite, ...sanityCheckWounds(LOG_PAGE, LOG_CHECK)];
    }

    const scripts = otherScripts();
    const bubble = read(HOME);
    const callers = scripts.map(read).join('\n');
    const wounds = [...engineCopyWounds(scripts), ...wearSiteWounds(), ...exportSurfaceWounds(bubble, callers), ...textNodeWounds(bubble), ...doorWounds()];
    if (wounds.length) { console.error(wounds.join('\n')); process.exit(1); }
JS

node - "$public" <<'JS' || { echo "check-js: FAILED - retired back-link guard: ideas-back-link stays retired across Public/, ideas.html, notifications.html and index.html's <header> carry no back link, arrow, or Instances label, .hdr-left wears the .lang-switcher (no <a>), and each door names the checks that prove it (drift above)" >&2; fail=1; }
(() => {
    'use strict';
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const path = require('node:path');
    const FILE_ENCODING = 'utf8';
    const FAILURE_EXIT_CODE = 1;
    const EXPECTED_HEADER_COUNT = 1;
    const EXPECTED_LEFT_SLOT_COUNT = 1;
    const INITIAL_DIV_DEPTH = 1;
    const CLOSED_DIV_DEPTH = 0;
    const DIV_DEPTH_DELTA = Object.freeze({ open: 1, close: -1 });
    const DIV_CLOSE_PREFIX = '</';
    const ASSET_EXT = Object.freeze({ html: '.html', css: '.css', js: '.js' });
    const SCANNABLE_EXTS = new Set(Object.values(ASSET_EXT));
    const PINNED_PAGES = Object.freeze([
        Object.freeze({ page: 'ideas.html', script: 'ideas.js', checks: Object.freeze(['checkRailSeats', 'checkInRowPredicate', 'checkReaderAnchor']) }),
        Object.freeze({ page: 'notifications.html', script: 'notifications.js', checks: Object.freeze(['checkLeftSlot']) }),
        Object.freeze({ page: 'index.html', script: 'app.js', checks: Object.freeze(['checkLeftSlot']) }),
    ]);
    const HTML_COMMENT = /<!--[\s\S]*?-->/g;
    const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
    const LINE_COMMENT = /\/\/[^\n]*/g;
    const DIV_TAG_PATTERN = /<div\b[^>]*>|<\/div>/gi;
    const RETIRED_CLASS = /(?<![\w-])ideas-back-link(?![\w-])/;
    const HEADER_BLOCK = /<header\b[^>]*>[\s\S]*?<\/header>/gi;
    const HEADER_BANS = Object.freeze([/\binstances\b/i, /←|&larr;|&#0*8592;|&#x0*2190;/i]);
    const LEFT_SLOT_OPEN = /<div\b[^>]*\bclass="(?:[^"]*\s)?hdr-left(?:\s[^"]*)?"[^>]*>/gi;
    const ANCHOR_TAG = /<a\b/i;
    const SWITCHER_CLASS = /\bclass="(?:[^"]*\s)?lang-switcher(?:\s[^"]*)?"/i;
    const LEFT_SLOT_RULES = Object.freeze([
        Object.freeze({ pattern: ANCHOR_TAG, mustMatch: false, wound: page => `${page} .hdr-left: forbidden <a> link — view-switch owns navigation` }),
        Object.freeze({ pattern: SWITCHER_CLASS, mustMatch: true, wound: page => `${page} .hdr-left: missing .lang-switcher — every page wears the same switcher in the left slot` }),
    ]);
    const SANITY_LIST_PATTERN = /const SANITY_CHECKS = \[([\s\S]*?)\];/;
    const [, , dir] = process.argv;
    assert(typeof dir === 'string' && dir.length > 0, 'the pin reads a directory - pass Sources/api/Public as its argument');
    assert(fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory(), `pin directory must exist and be a directory: ${dir}`);
    /** @param {object} pinned @returns {boolean} */
    function isPinnedPage(pinned) {
        const { page, script, checks } = pinned;
        return typeof page === 'string' && page.length > 0
            && typeof script === 'string' && script.length > 0
            && Array.isArray(checks)
            && checks.length > 0
            && checks.every(check => typeof check === 'string' && check.length > 0);
    }

    assert(HEADER_BANS.length > 0 && LEFT_SLOT_RULES.length > 0 && PINNED_PAGES.length > 0, 'ban, rule, and pinned page inventories must be non-empty');
    assert(PINNED_PAGES.every(isPinnedPage), 'each pinned page must carry a page, a script and a non-empty checks inventory');
    assert(LEFT_SLOT_RULES.every(({ pattern, mustMatch, wound }) => pattern instanceof RegExp && typeof mustMatch === 'boolean' && typeof wound === 'function'),
        'each left-slot rule must carry a RegExp pattern, a boolean mustMatch and a wound(page) function');

    /** @param {string} file @returns {boolean} */
    const isScannable = file => SCANNABLE_EXTS.has(path.extname(file));

    /** @param {string} file @param {string} raw @returns {string} */
    function stripComments(file, raw) {
        assert(typeof file === 'string' && file.length > 0 && typeof raw === 'string', 'stripComments requires a filename and source text');
        switch (path.extname(file)) {
            case ASSET_EXT.html: return raw.replace(HTML_COMMENT, '').replace(BLOCK_COMMENT, '');
            case ASSET_EXT.css:
            case ASSET_EXT.js: return raw.replace(BLOCK_COMMENT, '');
        }
        assert.fail(`stripComments: unexpected asset extension on ${file}`);
    }

    /** @param {string} file @returns {string} */
    function readClean(file) {
        assert(typeof file === 'string' && file.length > 0, 'readClean requires a non-empty filename');
        const full = path.join(dir, file);
        assert(fs.statSync(full, { throwIfNoEntry: false })?.isFile(), `${file} must exist in ${dir}`);
        return stripComments(file, fs.readFileSync(full, FILE_ENCODING));
    }

    /** @param {string} afterOpen @param {string} page @returns {string} */
    function insideDiv(afterOpen, page) {
        assert(typeof afterOpen === 'string' && typeof page === 'string' && page.length > 0, 'insideDiv requires html text after opening <div> and the page it belongs to');
        let depth = INITIAL_DIV_DEPTH;
        for (const match of afterOpen.matchAll(DIV_TAG_PATTERN)) {
            assert(match.index !== undefined, 'insideDiv: match carries no index');
            depth += match[0].startsWith(DIV_CLOSE_PREFIX) ? DIV_DEPTH_DELTA.close : DIV_DEPTH_DELTA.open;
            if (depth === CLOSED_DIV_DEPTH) return afterOpen.slice(0, match.index);
        }
        assert.fail(`${page}: .hdr-left never closes — an unclosed slot escapes every pin`);
    }

    /** @param {string} header @param {string} page @returns {string} */
    function leftSlotOf(header, page) {
        assert(typeof header === 'string' && header.length > 0 && typeof page === 'string' && page.length > 0, `${page}: leftSlotOf requires non-empty <header> markup`);
        const opens = [...header.matchAll(LEFT_SLOT_OPEN)];
        assert(opens.length === EXPECTED_LEFT_SLOT_COUNT, `${page} <header>: expected ${EXPECTED_LEFT_SLOT_COUNT} .hdr-left slot — read ${opens.length}`);
        const [open] = opens;
        assert(open.index !== undefined, `${page} <header>: .hdr-left match carries no index`);
        return insideDiv(header.slice(open.index + open[0].length), page);
    }

    /** @param {fs.Dirent[]} entries @returns {string[]} */
    function nestedScannable(entries) {
        assert(Array.isArray(entries), 'nestedScannable requires Dirent array');
        return entries
            .filter(entry => entry.isDirectory())
            .flatMap(entry => fs.readdirSync(path.join(dir, entry.name), { recursive: true, encoding: FILE_ENCODING })
                .filter(isScannable)
                .map(file => path.join(entry.name, file)));
    }

    /** @returns {string[]} */
    function scannableFiles() {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        const nested = nestedScannable(entries);
        assert(nested.length === 0, `this scan reads Public/ flat, so a nested file is invisible to it: ${nested.join(', ')}`);
        const files = entries.filter(entry => !entry.isDirectory() && isScannable(entry.name)).map(entry => entry.name);
        const absent = PINNED_PAGES.flatMap(({ page, script }) => [page, script].filter(file => !files.includes(file)));
        assert(absent.length === 0, `Public/ scan must include every pinned page - missing: ${absent.join(', ')}`);
        return files;
    }

    /** @param {string} file @returns {string[]} */
    function retiredClassWounds(file) {
        assert(isScannable(file), `retiredClassWounds: unexpected non-scannable file ${file}`);
        const hit = readClean(file).match(RETIRED_CLASS)?.[0];
        return hit === undefined ? [] : [`${file}: retired back-link token "${hit}" — the Ideas header back link stays retired`];
    }

    /** @param {string} header @param {string} page @returns {string[]} */
    function headerBanWounds(header, page) {
        assert(typeof header === 'string' && header.length > 0 && typeof page === 'string' && page.length > 0, `${page}: headerBanWounds requires non-empty <header> markup`);
        return HEADER_BANS
            .map(pattern => header.match(pattern)?.[0])
            .filter(hit => hit !== undefined)
            .map(hit => `${page} <header>: forbidden back-link text "${hit}" — keep the header aligned with peers`);
    }

    /** @param {string} header @param {string} page @returns {string[]} */
    function leftSlotWounds(header, page) {
        const slot = leftSlotOf(header, page);
        assert(slot.trim().length > 0, `${page} .hdr-left: slot cannot be empty — phone stacking and desktop centering require a non-empty left seat`);
        return LEFT_SLOT_RULES
            .filter(({ pattern, mustMatch }) => pattern.test(slot) !== mustMatch)
            .map(({ wound }) => wound(page));
    }

    /** @param {string} page @returns {string[]} */
    function pageHeaderWounds(page) {
        const headers = [...readClean(page).matchAll(HEADER_BLOCK)];
        assert(headers.length === EXPECTED_HEADER_COUNT, `${page}: expected ${EXPECTED_HEADER_COUNT} <header> — read ${headers.length}`);
        const [[header]] = headers;
        assert(header.trim().length > 0, `${page}: <header> is empty`);
        return [...headerBanWounds(header, page), ...leftSlotWounds(header, page)];
    }

    /** @param {string} script @param {string[]} requiredChecks @returns {string[]} */
    function doorWounds(script, requiredChecks) {
        assert(Array.isArray(requiredChecks) && requiredChecks.length > 0 && requiredChecks.every(check => typeof check === 'string' && check.length > 0),
            `doorWounds requires a non-empty checks inventory: ${script}`);
        const match = readClean(script).match(SANITY_LIST_PATTERN);
        if (match === null) return [`${script}: declares no SANITY_CHECKS list — the door has no suite to name ${requiredChecks.join(', ')} in`];
        const [, rawBody] = match;
        const body = rawBody.replace(LINE_COMMENT, '').trim();
        assert(body.length > 0, `${script}: SANITY_CHECKS list is empty`);
        const dropped = requiredChecks.filter(check => !new RegExp(`\\b${check}\\b`).test(body));
        return dropped.length === 0 ? [] : [`${script}: SANITY_CHECKS does not name ${dropped.join(', ')} — a dropped check leaves the door green while proving nothing`];
    }

    const pageWounds = PINNED_PAGES.flatMap(({ page, script, checks }) => [...pageHeaderWounds(page), ...doorWounds(script, checks)]);
    const wounds = [...scannableFiles().flatMap(retiredClassWounds), ...pageWounds];
    if (wounds.length > 0) { console.error(wounds.join('\n')); process.exit(FAILURE_EXIT_CODE); }
})();
JS

node - "$public" "$here/_node_tools/rail-seats.js" <<'JS' || { echo "check-js: FAILED - one engine lever, one home: every .idea-lever in every page carries an id, rests hidden and OPENS a .hdr-right slot (never .hdr-left, never a stray, never a second one in a slot), index.html and ideas.html each wear one, and both doors name the check that measures the seat (drift above)" >&2; fail=1; }
(() => {
    'use strict';
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const path = require('node:path');
    const FAILURE_EXIT_CODE = 1;
    const QUOTE_CHARS = 40;
    const REQUIRED_SEAT_COUNT = 1;
    const HTML_EXT = '.html';
    const FILE_ENCODING = 'utf8';
    const SIDE_LEFT = 'left';
    const SIDE_RIGHT = 'right';
    const LEVER_OPEN_TAG_PATTERN = /<([a-z][a-z0-9-]*)\b[^>]*\bclass="(?:[^"]*\s)?idea-lever(?:\s[^"]*)?"[^>]*>/gi;
    const SELF_CLOSING_TAG_PATTERN = /\/\s*>$/;
    const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
    const HIDDEN_ATTRIBUTE_PATTERN = /\shidden(?:\s|\/?>)/;
    const REQUIRED_WEARERS = Object.freeze(['index.html', 'ideas.html']);
    const REQUIRED_DOOR_CHECKS = Object.freeze([
        Object.freeze({ script: 'app.js', check: 'checkHeaderContract' }),
        Object.freeze({ script: 'ideas.js', check: 'checkRailSeats' }),
    ]);
    const SANITY_LIST_PATTERN = /const SANITY_CHECKS = \[([\s\S]*?)\];/;
    const LINE_COMMENT_PATTERN = /\/\/[^\n]*/g;
    /** @typedef {'left' | 'right'} Side */
    /** @typedef {{ id: string | null, start: number, end: number, seat: { start: number, close: number, side: Side } | undefined }} Worn */
    /** @typedef {{ id: string, start: number, end: number, seat: { start: number, close: number, side: Side } }} Seated */
    /** @typedef {{ file: string, levers: Worn[], wounds: string[] }} Page */
    const [, , dir, parserPath] = process.argv;
    assert(typeof dir === 'string' && dir.length > 0, 'the pin reads a directory - pass Sources/api/Public as its argument');
    assert(typeof parserPath === 'string' && parserPath.length > 0, 'the pin reads rail-seats.js - pass its path as the second argument');
    assert(fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory(), `pin directory must exist and be a directory: ${dir}`);
    assert(fs.existsSync(parserPath), `rail-seats.js is missing at ${parserPath}`);
    const { stripHtmlComments, tagPattern, slotsOf, seatOf, leadingInSlot } = require(parserPath);
    assert([stripHtmlComments, tagPattern, slotsOf, seatOf, leadingInSlot].every(helper => typeof helper === 'function'),
        'rail-seats.js exports stripHtmlComments · tagPattern · slotsOf · seatOf · leadingInSlot - the pin reads them, and they are not there');

    /** @param {string | null} wound @returns {wound is string} */
    const isWound = wound => wound !== null;

    /** @param {string} file @returns {string} */
    function pageOf(file) {
        assert(file.endsWith(HTML_EXT), `pageOf expects an ${HTML_EXT} file — got ${file}`);
        return stripHtmlComments(fs.readFileSync(path.join(dir, file), FILE_ENCODING));
    }

    /** @param {string} html @param {string} name @param {Seated} lever @returns {string | null} */
    function rightLeadWound(html, name, lever) {
        const leading = leadingInSlot(html, lever);
        return leading ? `${name}: the engine lever does not open .hdr-right — read "${leading.slice(0, QUOTE_CHARS)}" ahead of it` : null;
    }

    /** @param {string} html @param {string} name @param {Seated} lever @returns {string | null} */
    function placementWound(html, name, lever) {
        switch (lever.seat.side) {
            case SIDE_LEFT: return `${name}: the engine lever rides .hdr-left — the machine's pause switch reads from the right-hand controls slot on every wearer`;
            case SIDE_RIGHT: return rightLeadWound(html, name, lever);
        }
        /** @type {never} */ const unknown = lever.seat.side;
        return assert.fail(`unexpected rail slot side: ${String(unknown)}`);
    }

    /** @param {string} name @param {Seated} lever @param {Worn[]} worn @returns {string | null} */
    function twinsWound(name, lever, worn) {
        assert(Array.isArray(worn) && worn.length > 0, `twinsWound expects non-empty lever list for ${name}`);
        const twins = worn.filter(other => other.seat === lever.seat).length;
        return twins === REQUIRED_SEAT_COUNT ? null : `${name}: ${twins} engine levers ride one slot — one machine lever, one home`;
    }

    /** @param {string} html @param {string} file @param {Worn} lever @param {Worn[]} worn @returns {string[]} */
    function leverWounds(html, file, lever, worn) {
        const { id, seat } = lever;
        if (id === null) return [`${file}: an engine lever carries no id - no wearer can mount its feed`];
        const name = `${file}#${id}`;
        if (seat === undefined) return [`${name}: the engine lever sits in no rail slot — a stray element is not a seat`];
        const seated = { ...lever, id, seat };
        return [placementWound(html, name, seated), twinsWound(name, seated, worn)].filter(isWound);
    }

    /** @param {string} file @param {RegExpExecArray} match @returns {string | null} */
    function arrivalWound(file, [openTag]) {
        assert(openTag.length > 0, `arrivalWound expects matched open tag in ${file}`);
        return HIDDEN_ATTRIBUTE_PATTERN.test(openTag) ? null : `${file}: the engine lever root does not rest hidden — no skeleton, no ghost gap before the first engine read`;
    }

    /** @param {string} file @param {RegExpExecArray} match @returns {string | null} */
    function uncountableWound(file, [openTag, rawTag]) {
        assert(typeof rawTag === 'string' && rawTag.length > 0, `uncountableWound expects captured tag name in ${file}`);
        const tag = rawTag.toLowerCase();
        return VOID_TAGS.has(tag) || SELF_CLOSING_TAG_PATTERN.test(openTag)
            ? `${file}: the engine lever root is a <${tag}> the pin cannot close — the seat is the kit's paired root` : null;
    }

    /** @param {string} html @param {string} file @param {RegExpExecArray[]} matches @returns {Page} */
    function readSeatedPage(html, file, matches) {
        const slots = [...slotsOf(html, SIDE_LEFT), ...slotsOf(html, SIDE_RIGHT)];
        const levers = matches.map(match => seatOf(html, match, slots, tagPattern(match[1])));
        const arrivals = matches.map(match => arrivalWound(file, match)).filter(isWound);
        return { file, levers, wounds: [...arrivals, ...levers.flatMap(lever => leverWounds(html, file, lever, levers))] };
    }

    /** @param {string} file @returns {Page} */
    function readPage(file) {
        const html = pageOf(file);
        const matches = [...html.matchAll(LEVER_OPEN_TAG_PATTERN)];
        if (matches.length === 0) return { file, levers: [], wounds: [] };
        const unclosable = matches.map(match => uncountableWound(file, match)).filter(isWound);
        return unclosable.length > 0 ? { file, levers: [], wounds: unclosable } : readSeatedPage(html, file, matches);
    }

    /** @param {string} file @param {number} worn @returns {string | null} */
    function wearerWound(file, worn) {
        assert(Number.isInteger(worn) && worn >= 0, `wearerWound expects non-negative seat count for ${file}`);
        return worn === REQUIRED_SEAT_COUNT ? null : `${file}: wears ${worn} engine lever(s) — the machine lever is required markup on this wearer, and a ban alone passes an empty world green`;
    }

    /** @param {{ script: string, check: string }} door @returns {string | null} */
    function doorWound({ script, check }) {
        assert(script.length > 0 && check.length > 0, 'doorWound expects non-empty script and check names');
        const scriptPath = path.join(dir, script);
        assert(fs.existsSync(scriptPath), `${script} is missing — the door that proves the lever seat is gone`);
        const list = fs.readFileSync(scriptPath, FILE_ENCODING).match(SANITY_LIST_PATTERN);
        if (list === null) return `${script}: declares no SANITY_CHECKS list — the door has no suite to name ${check} in`;
        const checksBody = list[1].replace(LINE_COMMENT_PATTERN, '').trim();
        assert(checksBody.length > 0, `${script}: SANITY_CHECKS list is empty`);
        return new RegExp(`\\b${check}\\b`).test(checksBody) ? null : `${script}: SANITY_CHECKS does not name ${check} — a dropped check leaves the door green while proving nothing`;
    }

    const pages = fs.readdirSync(dir).filter(file => file.endsWith(HTML_EXT));
    assert(pages.length > 0, 'Public/ carries no page - a seat pin alone passes an empty world green');
    const read = pages.map(readPage);
    const byFile = new Map(read.map(page => [page.file, page]));
    /** @param {string} file @returns {number} */
    function wornOn(file) {
        const page = byFile.get(file);
        assert(page !== undefined, `${file} is missing — the required engine-lever wearer is gone`);
        return page.levers.length;
    }
    const wounds = [
        ...read.flatMap(page => page.wounds),
        ...REQUIRED_WEARERS.map(file => wearerWound(file, wornOn(file))).filter(isWound),
        ...REQUIRED_DOOR_CHECKS.map(doorWound).filter(isWound),
    ];
    if (wounds.length > 0) { console.error(wounds.join('\n')); process.exit(FAILURE_EXIT_CODE); }
})();
JS

# shellcheck disable=SC2016
node -e '
    const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
    const HOME_SCRIPT = "app.js", CHECK = "checkIdeaFiveLineComposer", SANITY_LIST_PATTERN = /const SANITY_CHECKS = \[([\s\S]*?)\];/;
    const dir = process.argv[1];
    assert(typeof dir === "string" && dir.length > 0, "the pin reads a directory - pass Sources/api/Public as its argument");
    assert(fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory(), `pin directory must exist and be a directory: ${dir}`);
    assert(fs.statSync(path.join(dir, HOME_SCRIPT), { throwIfNoEntry: false })?.isFile(), `${HOME_SCRIPT} is missing — the home door that proves the composer is gone`);
    const list = fs.readFileSync(path.join(dir, HOME_SCRIPT), "utf8").match(SANITY_LIST_PATTERN);
    assert(list !== null, `${HOME_SCRIPT} declares no SANITY_CHECKS list - the home door has no suite to name the composer in`);
    assert(new RegExp(`\\b${CHECK}\\b`).test(list[1]), `SANITY_CHECKS does not name ${CHECK} - a dropped check leaves the door green while proving nothing`);
' "$public" || { echo "check-js: FAILED - one composer line count, one home: SANITY_CHECKS names checkIdeaFiveLineComposer (drift above)" >&2; fail=1; }

# shellcheck disable=SC2016
node -e '
    const assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
    const SCRIPT = "notifications.js", CHECK = "checkSheetFocusReturn", SANITY_LIST_PATTERN = /const SANITY_CHECKS = \[([\s\S]*?)\];/;
    const KIT = "header.js", RETURN_LINE = "if (!open) seat.focus();";
    const dir = process.argv[1];
    assert(typeof dir === "string" && dir.length > 0, "the pin reads a directory - pass Sources/api/Public as its argument");
    const list = fs.readFileSync(path.join(dir, SCRIPT), "utf8").match(SANITY_LIST_PATTERN);
    assert(list !== null, `${SCRIPT} declares no SANITY_CHECKS list - the door has no suite to name the focus return in`);
    assert(new RegExp(`\\b${CHECK}\\b`).test(list[1]), `SANITY_CHECKS does not name ${CHECK} - a dropped check leaves the door green while proving nothing`);
    assert(fs.readFileSync(path.join(dir, KIT), "utf8").includes(RETURN_LINE), `${KIT}: every close hands focus to the seat — ${RETURN_LINE} is the one home, never a wearer close handler`);
' "$public" || { echo "check-js: FAILED - one focus return, one home: header.js closes the sheet onto the seat and notifications.js names checkSheetFocusReturn (drift above)" >&2; fail=1; }

# TODO(gate): §16 (the reader's-stillness call sites) and §21 are two pins of ONE shape — lift a shared callSiteCount(text, statement) helper beside these scripts when a THIRD lands, never into a page.
node - "$public" <<'JS' || { echo "check-js: FAILED - one width reveal, one home: ideas.js calls bindWidthResizeReveal() once above the sanity split, owns one resize listener, keeps its guard, and names checkResizeReveal in SANITY_CHECKS (drift above)" >&2; fail=1; }
(() => {
    'use strict';
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const path = require('node:path');
    const FILE_ENCODING = 'utf8';
    const FAILURE_EXIT_CODE = 1;
    const ONE = 1;
    const IDEAS_SCRIPT = 'ideas.js';
    const DOOR_CHECK = 'checkResizeReveal';
    const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
    const LINE_COMMENT = /\/\/[^\n]*/g;
    const BIND_STATEMENT = /^[ \t]*bindWidthResizeReveal\(\);[ \t]*$/gm;
    const SPLIT_ANCHOR = 'if (sanityDoorOpen)';
    const RESIZE_LISTENER = /addEventListener\(\s*['"]resize['"]/g;
    const GUARD_SENTENCE = "assertIdeas(!widthRevealBound, 'bindWidthResizeReveal: the window owns one width listener — a second bind glides the lane twice per turn');";
    const SANITY_LIST_PATTERN = /const SANITY_CHECKS = \[([\s\S]*?)\];/;
    const DOOR_CHECK_PATTERN = new RegExp(`\\b${DOOR_CHECK}\\b`);
    const [, , dir] = process.argv;
    assert(typeof dir === 'string' && dir.length > 0, 'the pin reads a directory - pass Sources/api/Public as its argument');
    const dirStat = fs.statSync(dir, { throwIfNoEntry: false });
    assert(dirStat !== undefined && dirStat.isDirectory(), `pin directory must exist and be a directory: ${dir}`);
    assert(BIND_STATEMENT.global && RESIZE_LISTENER.global, 'the census patterns are global — matchAll throws on a non-global one');

    /** @param {string | null} wound @returns {wound is string} */
    const isWound = wound => wound !== null;

    /** @returns {string} */
    function readClean() {
        const full = path.join(dir, IDEAS_SCRIPT);
        const fileStat = fs.statSync(full, { throwIfNoEntry: false });
        assert(fileStat !== undefined && fileStat.isFile(), `${IDEAS_SCRIPT} is missing or not a file — the width reveal has no home to read`);
        const text = fs.readFileSync(full, FILE_ENCODING);
        assert(text.length > 0, `${IDEAS_SCRIPT} is empty — the width reveal has no code to read`);
        return text.replace(BLOCK_COMMENT, '').replace(LINE_COMMENT, '');
    }

    /** @param {string} clean @returns {string | null} */
    function callSiteWound(clean) {
        const sites = [...clean.matchAll(BIND_STATEMENT)].length;
        return sites === ONE ? null : `${IDEAS_SCRIPT}: bindWidthResizeReveal() is called ${sites} times — one boot site, never a twin`;
    }

    /** @param {string} clean @returns {string | null} */
    function bindBelowSplitWound(clean) {
        const split = clean.indexOf(SPLIT_ANCHOR);
        const bind = clean.search(BIND_STATEMENT);
        assert(split >= 0, `${IDEAS_SCRIPT}: carries no ${SPLIT_ANCHOR} split — the door's own anchor is gone, so the pin has no line to hold the bind above`);
        if (bind < 0) {
            assert(callSiteWound(clean) !== null, `a missing bind is the count reader's wound — this reader never passes it silently`);
            return null;
        }
        return bind < split ? null : `${IDEAS_SCRIPT}: the width bind sits below the sanity split — the door would prove the door's wiring, not the page's`;
    }

    /** @param {string} clean @returns {string | null} */
    function listenerWound(clean) {
        const listeners = [...clean.matchAll(RESIZE_LISTENER)].length;
        return listeners === ONE ? null : `${IDEAS_SCRIPT}: the window owns ${listeners} resize listener(s) — a raw twin beside the guarded one ships green`;
    }

    /** @param {string} clean @returns {string | null} */
    function guardWound(clean) {
        return clean.includes(GUARD_SENTENCE) ? null : `${IDEAS_SCRIPT}: the bind guard is gone — a second registration would glide the lane twice per turn`;
    }

    /** @param {string} clean @returns {string | null} */
    function doorWound(clean) {
        const list = clean.match(SANITY_LIST_PATTERN);
        if (list === null) return `${IDEAS_SCRIPT}: declares no SANITY_CHECKS list — the door has no suite to name ${DOOR_CHECK} in`;
        return DOOR_CHECK_PATTERN.test(list[1]) ? null : `${IDEAS_SCRIPT}: SANITY_CHECKS does not name ${DOOR_CHECK} — a dropped check leaves the door green while proving nothing`;
    }

    const clean = readClean();
    const wounds = [callSiteWound, bindBelowSplitWound, listenerWound, guardWound, doorWound].map(read => read(clean)).filter(isWound);
    if (wounds.length > 0) { console.error(wounds.join('\n')); process.exit(FAILURE_EXIT_CODE); }
})();
JS

node - "$public" <<'JS' || { echo "check-js: FAILED - the bare address is the front door: no index.html address, no URL write in a script the home page loads, and viewswitch.js HOME_HREF on every wearer's Projects seat (drift above)" >&2; fail=1; }
(() => {
    'use strict';
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const path = require('node:path');
    const dir = process.argv[2];
    const WEARERS = ['index.html', 'ideas.html', 'notifications.html'];
    const FILE_ADDRESS_PATTERN = /(?:=\s*["'`]?|["'`])index\.html\b/;
    const URL_WRITE_PATTERN = /\blocation\s*=[^=]|\blocation\s*\.\s*(href|pathname)\s*=[^=]|\blocation\s*\.\s*(replace|assign)\s*\(|\bhistory\s*\.\s*(pushState|replaceState)\s*\(/;
    const HOME_HREF_PATTERN = /const HOME_HREF = '([^']+)';/;
    const PROJECTS_SEAT_PATTERN = /<a class="btn" data-view="index" href="([^"]*)"/;
    assert(typeof dir === 'string' && dir.length > 0, 'the pin reads a directory - pass Sources/api/Public as its argument');

    /** @param {string} text @returns {string} */
    function uncommented(text) {
        return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
    }

    /** @param {string} file @returns {string} */
    function read(file) {
        return uncommented(fs.readFileSync(path.join(dir, file), 'utf8'));
    }

    /** @returns {string[]} */
    function homeScripts() {
        const sources = [...read('index.html').matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(match => match[1]);
        assert(sources.length > 0, 'index.html loads no scripts — the pin lost its list');
        return sources.filter(src => !/^[a-z]+:/i.test(src));
    }

    /** @returns {string[]} */
    function fileAddressWounds() {
        const files = fs.readdirSync(dir).filter(file => /\.(html|js)$/.test(file));
        return files.filter(file => FILE_ADDRESS_PATTERN.test(read(file)))
            .map(file => `${file}: wears index.html as an address — the home page is the directory (href="."), never its file name`);
    }

    /** @returns {string[]} */
    function urlWriteWounds() {
        return homeScripts().filter(file => URL_WRITE_PATTERN.test(read(file)))
            .map(file => `${file}: writes the address — the home page's address bar is the product's name and stays bare`);
    }

    /** @returns {string[]} */
    function roadHomeWounds() {
        const home = read('viewswitch.js').match(HOME_HREF_PATTERN);
        assert(home !== null, 'viewswitch.js declares no const HOME_HREF — the road home lost its one owner');
        const off = WEARERS.filter(file => {
            const seat = read(file).match(PROJECTS_SEAT_PATTERN);
            return seat === null || seat[1] !== home[1];
        });
        return off.map(file => `${file}: its Projects seat does not wear viewswitch.js HOME_HREF ('${home[1]}') — one road home, one spelling, three wearers`);
    }

    const wounds = [...fileAddressWounds(), ...urlWriteWounds(), ...roadHomeWounds()];
    if (wounds.length > 0) { console.error(wounds.join('\n')); process.exit(1); }
})();
JS

node - "$public" <<'JS' || { echo "check-js: FAILED - notifications type bar pin: bindTypeBar() once above sanity split, all 10 type checks in SANITY_CHECKS, zero page-local button skin in notifications.css, the unread rule split one face per home (glyph kit-owned, count page-owned) (drift above)" >&2; fail=1; }
(() => {
    'use strict';
    const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
    const FILE_ENCODING = 'utf8';
    const FAILURE_EXIT_CODE = 1;
    const EXPECTED_BIND_SITES = 1;
    const SCRIPT = 'notifications.js', SHEET = 'notifications.css', BUTTON_SHEET = 'button.css';
    const COMMENTS = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
    const IDENT_TOKEN = /\w+/g;
    const SPLIT = 'if (sanityDoorOpen)';
    const BIND_CALL = /^[ \t]*bindTypeBar\(\);[ \t]*$/gm;
    const GUARD_LINE = "if (typeBarBound) throw new Error('bindTypeBar: must bind exactly once');";
    const SANITY_LIST = /const SANITY_CHECKS = \[([\s\S]*?)\];/;
    const TYPE_BTN_RULE = /\.ntf-type-btn\b|\.ntf-types\s+button\b/;
    const COUNT_RULE = /\.btn\[data-unread\]\s*\.ntf-type-count/;
    const GLYPH_RULE_SELECTOR = /\.btn\[data-unread\][^{\n]*/g;
    const GLYPH_RULE_PATTERN = />\s*svg/;
    const CHECKS = Object.freeze([
        'checkTypePredicates', 'checkTypeBarContract', 'checkTypeSelectionFlow',
        'checkTypeZeroMatchActions', 'checkTypeFilterStatus', 'checkTypeZeroMatchAndAnnounce',
        'checkTypeUrlState', 'checkTypeBarFaceParity', 'checkTypeBarGeometry', 'checkTypeBarUnreadPose',
    ]);
    const [, , dir] = process.argv;
    assert(typeof dir === 'string' && dir.length > 0, 'the pin reads a directory - pass Sources/api/Public');
    const dirStat = fs.statSync(dir, { throwIfNoEntry: false });
    assert(dirStat !== undefined && dirStat.isDirectory(), `pin directory must exist and be a directory: ${dir}`);
    assert(BIND_CALL.global && CHECKS.length > 0, 'the pin requires a global BIND_CALL pattern and non-empty CHECKS');

    /** @param {string} file @returns {string} */
    function readClean(file) {
        assert(file.length > 0, 'readClean: expects non-empty file name');
        const full = path.join(dir, file);
        const fileStat = fs.statSync(full, { throwIfNoEntry: false });
        assert(fileStat !== undefined && fileStat.isFile(), `${file} is missing or not a file`);
        const text = fs.readFileSync(full, FILE_ENCODING);
        assert(text.length > 0, `${file} is empty — the type-bar pin has no source to read`);
        return text.replace(COMMENTS, '');
    }

    /** @param {string} js @returns {string[]} */
    function bindWounds(js) {
        assert(js.length > 0, `${SCRIPT}: cleaned source must be non-empty`);
        const matches = [...js.matchAll(BIND_CALL)], split = js.indexOf(SPLIT);
        assert(split >= 0, `${SCRIPT}: missing ${SPLIT}`);
        const out = [];
        if (matches.length !== EXPECTED_BIND_SITES) out.push(`${SCRIPT}: bindTypeBar() is called ${matches.length} times — expected ${EXPECTED_BIND_SITES}`);
        if (matches.some(m => m.index !== undefined && m.index >= split)) out.push(`${SCRIPT}: bindTypeBar() must sit above ${SPLIT}`);
        if (!js.includes(GUARD_LINE)) out.push(`${SCRIPT}: bindTypeBar() lost its re-bind guard`);
        return out;
    }

    /** @param {string} js @returns {string[]} */
    function doorWounds(js) {
        assert(js.length > 0, `${SCRIPT}: cleaned source must be non-empty`);
        const list = js.match(SANITY_LIST);
        if (list === null) return [`${SCRIPT}: declares no SANITY_CHECKS list`];
        const rawNames = list[1].match(IDENT_TOKEN);
        const names = new Set(rawNames === null ? [] : rawNames);
        const missing = CHECKS.filter(name => !names.has(name));
        return missing.length > 0 ? [`${SCRIPT}: SANITY_CHECKS missing ${missing.join(', ')}`] : [];
    }

    /** @param {string} css @returns {string[]} */
    function cssWounds(css) {
        assert(css.length > 0, `${SHEET}: cleaned source must be non-empty`);
        return TYPE_BTN_RULE.test(css)
            ? [`${SHEET}: declares a .ntf-type-btn or .ntf-types button rule — button.css owns every face property`]
            : [];
    }

    /** @param {string} css @param {string} kitCss @returns {string[]} */
    function unreadRuleWounds(css, kitCss) {
        assert(css.length > 0 && kitCss.length > 0, `${SHEET} and ${BUTTON_SHEET}: cleaned source must be non-empty`);
        const out = [];
        const kitSvgRules = [...kitCss.matchAll(GLYPH_RULE_SELECTOR)].map(m => m[0].trim()).filter(sel => GLYPH_RULE_PATTERN.test(sel));
        if (kitSvgRules.length === 0) out.push(`${BUTTON_SHEET}: missing the unread glyph rule (.btn[data-unread] > svg) — button.css owns the glyph`);
        if (COUNT_RULE.test(kitCss)) out.push(`${BUTTON_SHEET}: declares a .ntf-type-count rule — the count's ink is page-owned (${SHEET})`);
        if (!COUNT_RULE.test(css)) out.push(`${SHEET}: missing the unread count rule (.btn[data-unread] .ntf-type-count) — the count's ink is page-owned`);
        const pageGlyphRules = [...css.matchAll(GLYPH_RULE_SELECTOR)].map(m => m[0].trim()).filter(sel => GLYPH_RULE_PATTERN.test(sel));
        if (pageGlyphRules.length > 0) out.push(`${SHEET}: declares a data-unread glyph rule — button.css owns the glyph`);
        return out;
    }

    const js = readClean(SCRIPT), css = readClean(SHEET), kitCss = readClean(BUTTON_SHEET);
    const wounds = [...bindWounds(js), ...doorWounds(js), ...cssWounds(css), ...unreadRuleWounds(css, kitCss)];
    if (wounds.length > 0) { console.error(wounds.join('\n')); process.exit(FAILURE_EXIT_CODE); }
})();
JS

node - "$public" <<'JS' || { echo "check-js: FAILED - blocks kit pin: blocks.js/blocks.css are the one home for the script-block grammar, both pages include them and define no twin, and both doors run its sanity suite (drift above)" >&2; fail=1; }
(() => {
    'use strict';
    const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
    const PAGES = Object.freeze([Object.freeze({ js: 'graph.js', html: 'graph.html' }), Object.freeze({ js: 'workflow-log.js', html: 'workflow-log.html' })]);
    const KIT_FUNCS = Object.freeze(['blockRunKey', 'blockCardHtml', 'blockDoorHtml', 'blocksSection', 'blockHtml', 'runBlocksSanityChecks']);
    const [, , dir] = process.argv;
    assert(typeof dir === 'string' && dir.length > 0, 'the pin reads a directory - pass Sources/api/Public');
    const read = file => { const t = fs.readFileSync(path.join(dir, file), 'utf8'); assert(t.length > 0, file + ' is empty'); return t; };
    const wounds = [];
    const kit = read('blocks.js'), kitCss = read('blocks.css');
    for (const name of KIT_FUNCS) if (!kit.includes('function ' + name)) wounds.push('blocks.js: ' + name + ' missing');
    if (!kitCss.includes('.script-block')) wounds.push('blocks.css: no .script-block rules');
    for (const page of PAGES) {
        const js = read(page.js), html = read(page.html);
        if (!html.includes('<script src="blocks.js"></script>')) wounds.push(page.html + ': does not include blocks.js');
        if (!html.includes('<link rel="stylesheet" href="blocks.css">')) wounds.push(page.html + ': does not include blocks.css');
        if (!js.includes('OpenLoopBlocks.runBlocksSanityChecks()')) wounds.push(page.js + ': door does not run the blocks suite');
        for (const name of KIT_FUNCS) if (js.includes('function ' + name + '(')) wounds.push(page.js + ': twin definition of ' + name);
        if (html.includes('.script-block')) wounds.push(page.html + ': page-private .script-block CSS');
    }
    if (wounds.length > 0) { console.error(wounds.join('\n')); process.exit(1); }
})();
JS
# 25. one prompt kit, two pages: prompt.js + prompt.css are the one decision popup; both wearers include them, neither defines a twin, and both doors name their blocked check.
node - "$public" <<'JS' || { echo "check-js: FAILED - one prompt kit, two pages: ideas.html and notifications.html both load prompt.js + prompt.css, and both SANITY_CHECKS name their blocked check (drift above)" >&2; fail=1; }
(() => {
    const fs = require('node:fs'), path = require('node:path');
    const dir = process.argv[2];
    const read = file => fs.readFileSync(path.join(dir, file), 'utf8');
    const wounds = [];
    for (const page of ['ideas.html', 'notifications.html']) {
        const html = read(page);
        if (!html.includes('<script src="prompt.js"></script>')) wounds.push(page + ': does not include prompt.js');
        if (!html.includes('<link rel="stylesheet" href="prompt.css">')) wounds.push(page + ': does not include prompt.css');
    }
    const door = (js, check) => { const list = read(js).match(/const SANITY_CHECKS = \[([\s\S]*?)\];/); if (!list || !new RegExp('\\b' + check + '\\b').test(list[1])) wounds.push(js + ': SANITY_CHECKS does not name ' + check); };
    door('ideas.js', 'checkBlockedPaint'); door('notifications.js', 'checkBlockedRow');
    if (wounds.length) { console.error(wounds.join('\n')); process.exit(1); }
})();
JS
# 26. Slop Sans, chat threads only — see the header.
node - "$public" <<'JS' || { echo "check-js: FAILED - Slop Sans, chat threads only: graph.html and workflow-log.html wear slopsans.css, the hash-pinned sheet carries the calt grammar, only thread summary + analysis + text-block contents are marked, the squeeze pose stays Inter, and api.swift answers the font font/woff2 before FileMiddleware (drift above)" >&2; fail=1; }
(() => {
    const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
    const FONT_SHA256 = 'fd4862a9f773024fcf4cb84196ff55a4dc04e2e06a59d3b6cccf131ece1ed2ed';
    const dir = process.argv[2];
    const read = file => fs.readFileSync(path.join(dir, file), 'utf8');
    const wounds = [];
    const between = (text, start, end) => { const i = text.indexOf(start), j = text.indexOf(end, i); return i >= 0 && j > i ? text.slice(i, j) : ''; };
    for (const asset of ['SlopSans.woff2', 'OFL.txt', 'EcoGPT-LICENSE.txt']) {
        const full = path.join(dir, asset);
        if (!fs.existsSync(full) || fs.statSync(full).size === 0) wounds.push(asset + ': the bundled font / its licenses are missing or empty');
    }
    const fontHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'SlopSans.woff2'))).digest('hex');
    if (fontHash !== FONT_SHA256) wounds.push('SlopSans.woff2: sha256 ' + fontHash + ' is not the pinned ' + FONT_SHA256);
    const wearers = new Set(['graph.html', 'workflow-log.html']);
    for (const page of fs.readdirSync(dir).filter(f => f.endsWith('.html'))) {
        const worn = read(page).includes('<link rel="stylesheet" href="slopsans.css">');
        if (wearers.has(page) ? !worn : worn) wounds.push(page + ': slopsans.css is worn by the two chat-thread pages only');
    }
    const sheet = read('slopsans.css');
    const face = sheet.match(/@font-face\s*\{([^}]*)\}/);
    if (!face || !/SlopSans\.woff2/.test(face[1]) || !/format\("woff2"\)/.test(face[1]) || !/font-display:\s*swap/.test(face[1]) || !/font-weight:\s*400/.test(face[1]))
        wounds.push('slopsans.css: the @font-face must declare the bundled woff2, swap, weight 400');
    const prose = sheet.match(/\.slop-prose\s*\{([^}]*)\}/);
    if (!prose || !/"calt"\s*1/.test(prose[1]) || !/"ss01"\s*0/.test(prose[1]) || !/"ss02"\s*0/.test(prose[1]) || !/"ss03"\s*0/.test(prose[1]) || !/font-weight:\s*400/.test(prose[1]) || !/letter-spacing:\s*normal/.test(prose[1]))
        wounds.push('slopsans.css: .slop-prose must enable calt only (ss01–ss03 off), weight 400, normal letter-spacing');
    if (/\.slop-prose\s*\{[^}]*"ss0[123]"\s*1/.test(sheet)) wounds.push('slopsans.css: a stylistic width set is on in visible text — the passage scorer stays off');
    if (!sheet.includes('--slop-sans-font-sha256: "' + FONT_SHA256 + '"') || !sheet.includes('--slop-sans-upstream-commit: "5773ac559bea48bc2d12abc88c2ef1474c092f9d"')) wounds.push('slopsans.css: :root does not pin the font sha256 and upstream commit');
    if (prose && /line-height/.test(prose[1])) wounds.push('slopsans.css: .slop-prose sets no line-height — seats own leading');
    if (sheet.includes('.wl-bubble.mono .wl-bubble-text.slop-prose')) wounds.push('slopsans.css: the mono reassert is back — shell blocks must stay mono');
    if (fs.existsSync(path.join(dir, 'slop-legend.js'))) wounds.push('slop-legend.js: the explanatory banner is back — the font works silently, no legend above the chat');
    const graph = read('graph.js');
    if (!graph.includes("bubbleHtml('summary', l.summary, 'slop-prose', summaryLines)")) wounds.push('graph.js: the thread summary does not wear slop-prose');
    if (!graph.includes("bubbleHtml(band === 'bad' ? 'output error' : 'output', l.audit, 'slop-prose')")) wounds.push('graph.js: the analysis bubble does not wear slop-prose');
    if (!graph.includes('slopProse: true')) wounds.push('graph.js: blocks init does not opt into Slop Sans');
    const list = graph.match(/const SANITY_CHECKS = \[([\s\S]*?)\];/);
    if (!list || !/\bcheckThreadSlopProse\b/.test(list[1])) wounds.push('graph.js: SANITY_CHECKS does not name checkThreadSlopProse');
    if (between(graph, 'function summarySection(n)', 'function editSummaryButton').includes('slop-prose')) wounds.push('graph.js: the node-view summary is out of scope — chat threads only');
    if (between(graph, 'function runResultSection(l)', '// — delete actions —').includes('slop-prose')) wounds.push('graph.js: the raw result is out of scope — summaries, analysis, text blocks only');
    if (graph.includes('slop-legend') || graph.includes('OpenLoopSlopLegend')) wounds.push('graph.js: the explanatory Slop Sans banner is back — threads render rows only');
    const log = read('workflow-log.js');
    if (!log.includes("bubbleHtml('summary', l.summary, 'slop-prose', summaryLines)")) wounds.push('workflow-log.js: the follow-up summary does not wear slop-prose');
    if (!log.includes("bubbleHtml(band === 'bad' ? 'output error' : 'output', l.audit, 'slop-prose')")) wounds.push('workflow-log.js: the analysis bubble does not wear slop-prose');
    if (!log.includes('slopProse: true')) wounds.push('workflow-log.js: blocks init does not opt into Slop Sans');
    const logList = log.match(/const SANITY_CHECKS = \[([\s\S]*?)\];/);
    if (!logList || !/\bcheckThreadSlopProse\b/.test(logList[1])) wounds.push('workflow-log.js: SANITY_CHECKS does not name checkThreadSlopProse');
    if (between(log, 'function renderDetailBubbles', '// ── Edge drawing').includes('slop-prose')) wounds.push('workflow-log.js: the raw-log detail view is out of scope — chat threads only');
    if (log.includes('slop-legend') || log.includes('OpenLoopSlopLegend')) wounds.push('workflow-log.js: the explanatory Slop Sans banner is back — threads render rows only');
    const squeeze = read('squeeze.js');
    if (between(squeeze, 'function lineHtml', 'function dotHtml').includes('slop-prose')) wounds.push('squeeze.js: the one-liner must stay Inter on both branches');
    if (!squeeze.includes('pose: the squeeze one-liner stays Inter')) wounds.push('squeeze.js: the Inter pin is not asserted in checkPoseMarkup');
    const blocks = read('blocks.js');
    if (!blocks.includes('slopProseEnabled = next.slopProse === true')) wounds.push('blocks.js: the opt-in is not read from init');
    if (!blocks.includes('proseExtra(null)')) wounds.push('blocks.js: text-block contents do not go through proseExtra');
    if (between(blocks, 'function blockCardHtml', 'function waitingSeconds').includes('proseExtra')) wounds.push('blocks.js: shell contents must stay mono — never through proseExtra');
    if (between(blocks, 'function blockOutputHtml', 'function blockTruncatedHtml').includes('proseExtra')) wounds.push('blocks.js: execution output must never wear slop-prose');
    if (!blocks.includes('checkSlopProse()') || !blocks.includes('shell contents stay mono') || !blocks.includes('text contents wear slop-prose')) wounds.push('blocks.js: the sanity suite does not pin text-only Slop Sans');
    for (const page of ['graph.html', 'workflow-log.html']) {
        if (read(page).includes('slop-legend') || read(page).includes('OpenLoopSlopLegend')) wounds.push(page + ': the explanatory Slop Sans banner is back — threads render rows only');
    }
    if (sheet.includes('slop-legend')) wounds.push('slopsans.css: the explanatory legend skin is back — no banner above the chat');
    const swift = fs.readFileSync(path.join(dir, '..', 'api.swift'), 'utf8');
    if (swift.indexOf('app.middleware.use(FontAssetMiddleware(publicPath: publicPath))') < 0
        || swift.indexOf('app.middleware.use(FontAssetMiddleware(publicPath: publicPath))') > swift.indexOf('app.middleware.use(assetMiddleware(for: publicPath))'))
        wounds.push('api.swift: FontAssetMiddleware must be registered before assetMiddleware');
    if (!swift.includes('private let slopSansPath = "/\\(slopSansFileName)"') || !swift.includes('private let slopSansContentType = HTTPMediaType(type: "font", subType: "woff2")') || !swift.includes('request.url.path == slopSansPath') || !swift.includes('response.headers.contentType = slopSansContentType'))
        wounds.push('api.swift: the font middleware must answer only the font path with font/woff2');
    if (!swift.includes('assertSlopSansResponse')) wounds.push('api.swift: the ISOLATED_RUN_HOME door does not prove the font Content-Type');
    if (wounds.length) { console.error(wounds.join('\n')); process.exit(1); }
})();
JS
node - "$public" <<'JS' || { echo "check-js: FAILED - one home for attention order: sortNotificationsByAttention is the only .sort(, defined once and called once from load(), and the door names the five attention checks (drift above)" >&2; fail=1; }
(() => {
    const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
    const dir = process.argv[2];
    assert(typeof dir === 'string' && fs.existsSync(path.join(dir, 'notifications.js')), 'pin reads notifications.js from Sources/api/Public');
    const src = fs.readFileSync(path.join(dir, 'notifications.js'), 'utf8');
    const EXPECTED_PRODUCTION_SORT_CALLS = 1;
    const EXPECTED_HELPER_DEFINITIONS = 1;
    const EXPECTED_HELPER_CALLS = 1;
    const NO_SORT_HOMES = ['function render()', 'function visibleItems(', 'function listHtml(', 'function rowHtml(', 'function markRead(', 'async function markAllRead()'];
    const EXPECTED_ATTENTION_CHECKS = ['checkAttentionOrderOnLoad', 'checkMarkReadKeepsOrder', 'checkMarkAllReadKeepsOrder', 'checkMarkReadFailedRestoresInPlace', 'checkFilterPreservesAttentionOrder'];
    function bodyOf(marker) {
        assert(typeof marker === 'string' && marker.length > 0, 'bodyOf: expects a non-empty marker');
        const at = src.indexOf(marker);
        assert(at >= 0, `notifications.js carries no ${marker} — the pin lost its anchor`);
        const open = src.indexOf('{', at);
        assert(open >= 0, `notifications.js carries no body after ${marker} — the pin lost its anchor`);
        let depth = 0;
        for (let i = open; i < src.length; i += 1) {
            if (src[i] === '{') depth += 1;
            if (src[i] === '}') { depth -= 1; if (depth === 0) return src.slice(open, i + 1); }
        }
        return assert.fail(`unclosed body after ${marker}`);
    }
    function woundsFor(name, body) {
        assert(typeof name === 'string' && name.length > 0 && typeof body === 'string', 'woundsFor: expects a non-empty name and a body string');
        return /\.sort\s*\(/.test(body) ? [`notifications.js: ${name} carries a .sort( — attention order has one home, sortNotificationsByAttention in load()`] : [];
    }
    const wounds = [];
    const sanityAt = src.indexOf('function checkCountdownChip');
    assert(sanityAt >= 0, 'notifications.js: the sanity suite anchor is gone — the pin cannot tell production from door');
    const productionSource = src.slice(0, sanityAt);
    const helper = bodyOf('function sortNotificationsByAttention(');
    if (!/\.sort\s*\(/.test(helper)) wounds.push('notifications.js: sortNotificationsByAttention carries no .sort( — the seam lost its sort');
    const allSorts = [...productionSource.matchAll(/\.sort\s*\(/g)];
    if (allSorts.length !== EXPECTED_PRODUCTION_SORT_CALLS) wounds.push(`notifications.js: ${allSorts.length} production .sort( calls — exactly one, inside sortNotificationsByAttention`);
    if ([...productionSource.matchAll(/function sortNotificationsByAttention\s*\(/g)].length !== EXPECTED_HELPER_DEFINITIONS) wounds.push('notifications.js: sortNotificationsByAttention is not defined exactly once');
    const mentions = [...productionSource.matchAll(/sortNotificationsByAttention\s*\(/g)].length;
    const calls = mentions - EXPECTED_HELPER_DEFINITIONS;
    if (calls !== EXPECTED_HELPER_CALLS || !bodyOf('async function load()').includes('sortNotificationsByAttention(')) wounds.push('notifications.js: sortNotificationsByAttention must be called exactly once, from load()');
    for (const name of NO_SORT_HOMES) {
        wounds.push(...woundsFor(name, bodyOf(name)));
    }
    const list = src.match(/const SANITY_CHECKS = \[([\s\S]*?)\];/);
    assert(list !== null, 'notifications.js declares no SANITY_CHECKS list');
    for (const check of EXPECTED_ATTENTION_CHECKS) {
        if (!new RegExp(`\\b${check}\\b`).test(list[1])) wounds.push(`notifications.js: SANITY_CHECKS does not name ${check} — a dropped check leaves the door green while proving nothing`);
    }
    if (wounds.length) { console.error(wounds.join('\n')); process.exit(1); }
})();
JS
# 28. one jump-rail kit, two thread pages — see the header.
node - "$public" <<'JS' || { echo "check-js: FAILED - jump-rail kit pin: exactly graph.html and workflow-log.html mount the rail once each, in order, with no third wearer, no twin, graph calls build once inside enterThread only, rebuilds go through chat-panel, and both doors name their checks and run the kit suite (drift above)" >&2; fail=1; }
(() => {
    const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
    const PAGES = Object.freeze([
        Object.freeze({ js: 'graph.js', html: 'graph.html', builds: 1, checks: ['checkJumpRailSuite', 'checkJumpRailBuild', 'checkJumpRailSingle', 'checkJumpRailAfterGate', 'checkJumpRailGeometry', 'checkJumpRailTap', 'checkJumpRailActive', 'checkJumpRailVisibility', 'checkJumpRailRebuild', 'checkJumpRailAbsent', 'checkJumpRailSqueeze', 'checkJumpRailAfterUnfold', 'checkJumpRailLane', 'checkJumpRailControls', 'checkJumpRailBinTap'] }),
        Object.freeze({ js: 'workflow-log.js', html: 'workflow-log.html', builds: 0, checks: ['checkJumpRailSuite', 'checkJumpRailBuild', 'checkJumpRailSingle', 'checkJumpRailAfterGate', 'checkJumpRailGeometry', 'checkJumpRailTap', 'checkJumpRailActive', 'checkJumpRailVisibility', 'checkJumpRailRebuild', 'checkJumpRailAbsent', 'checkJumpRailSqueeze', 'checkJumpRailAfterUnfold', 'checkJumpRailLane', 'checkJumpRailControls', 'checkJumpRailBinTap'] }),
    ]);
    const KIT_FUNCS = Object.freeze(['wire', 'segmentLengths', 'distributeSegments', 'assertSegmentInputs', 'assertSegmentResult', 'viewportWidth', 'phoneRung', 'minSegment', 'laneHit', 'laneInset', 'laneEdge', 'laneFloor', 'laneClears', 'laneBodyClass', 'host', 'railRows', 'railReplyHeights', 'inputBubble', 'railReplyHeight', 'railDotOffsets', 'railHeight', 'geometry', 'promptLine', 'railLabel', 'paintOrRemove', 'build', 'removeOldRail', 'dropOldRail', 'mountRail', 'paintRail', 'assertRailCount', 'railElement', 'styleRail', 'placeRail', 'railToLeave', 'removeRail', 'trackSpan', 'paintTrack', 'railTrack', 'railRunId', 'seatRailDot', 'railDot', 'assertRailTip', 'railTip', 'railTipOf', 'bindRailDotTip', 'bindRailDot', 'showRailTip', 'hideRailTip', 'hideRailTips', 'bindRailScroll', 'scrollRail', 'railScroll', 'bindRailResize', 'onPanelResized', 'scheduleRailResize', 'markActive', 'bottomPinned', 'railActiveIndex', 'markRailDots', 'railRowFor', 'jumpTo', 'scrollBodyTo', 'checkRailMinSegment', 'checkRailLane', 'runSanityChecks']);
    const DOOR_RUNNER_FUNC = 'runSanityChecks';
    const RUNNING_STATUSES_LINE = "const RUNNING_STATUSES = ['progress', 'summarizing'];";
    const EXPECTED_WEARER_COUNT = 2;
    const MAX_KIT_FUNCTION_LINES = 10;
    const EXPECTED_ONCE = 1;
    const EXPECTED_NEVER = 0;
    const GRAPH_JS = 'graph.js';
    const SQUEEZE_JS = 'squeeze.js';
    const CHAT_PANEL_JS = 'chat-panel.js';
    const JUMP_RAIL_JS = 'jump-rail.js';
    const JUMP_RAIL_CSS = 'jump-rail.css';
    const JUMP_RAIL_CSS_LINK = '<link rel="stylesheet" href="jump-rail.css">';
    const JUMP_RAIL_SCRIPT_TAG = '<script src="jump-rail.js"></script>';
    const NEXT_FUNCTION_MARKER = '\n    function ';
    const RAIL_LOAD_AFTER = Object.freeze(['panel.js', 'bubble.js']);
    const FIRST_PAINT_FUNCTION = 'enterThread';
    const REFRESH_FUNCTION = 'refreshThreadMessages';
    const JUMP_RAIL_GUARD = 'jump-rail.js failed to load';
    const CHAT_PANEL_GUARD = 'chat-panel.js failed to load';
    const JUMP_RAIL_CLASS = '.jump-rail';
    const DETAIL_PANEL_CSS = '#detail-panel-inner { position: relative; }';
    const JUMP_RAIL_EXPORT = '.OpenLoopJumpRail = Object.freeze({';
    const BUILD_CALL = 'jumpRailKit.build(';
    const WIRE_CALL = 'jumpRailKit.wire(';
    const LANE_CALL = 'jumpRailKit.laneBodyClass(';
    const LANE_CLASS_SELECTOR = '.has-rail-lane';
    const LANE_RULE = '.detail-panel-body.has-rail-lane { padding-right: calc(';
    const LANE_RUNGS = 2;
    const LANE_PINS = Object.freeze(['--lane-air: 8px;', '#detail-panel-inner:has(.run-log.squeezed) .detail-panel-body.has-rail-lane { padding-right: var(--panel-pad-x); }']);
    const PANEL_CSS = 'panel.css';
    const DOCUMENT_ROOT_BIND_EXPAND_CALL = 'OpenLoopBubble.bindExpand(null, rebuildJumpRail)';
    const BARE_BIND_EXPAND_CALL = 'OpenLoopBubble.bindExpand()';
    const KIT_SANITY_CALL = 'jumpRailKit.runSanityChecks()';
    const CHAT_PANEL_SANITY_CALL = 'chatPanel.runSanityChecks()';
    const RAIL_KIT_NAMES = Object.freeze(['jumpRailKit', 'OpenLoopJumpRail']);
    const RAIL_HTML_NAMES = Object.freeze([JUMP_RAIL_JS, JUMP_RAIL_CSS, ...RAIL_KIT_NAMES, JUMP_RAIL_CLASS]);
    const [, , dir] = process.argv;
    assert(typeof dir === 'string' && dir.length > 0, 'the pin reads a directory - pass Sources/api/Public');
    assert(PAGES.length === EXPECTED_WEARER_COUNT, 'the pin covers exactly the two thread pages, graph.js and workflow-log.js');
    const read = file => {
        assert(typeof file === 'string' && file.length > 0, 'read: expects a non-empty file name');
        const t = fs.readFileSync(path.join(dir, file), 'utf8');
        assert(t.length > 0, file + ' is empty');
        return t;
    };
    const count = (text, needle) => {
        assert(typeof text === 'string' && typeof needle === 'string' && needle.length > 0, 'count: expects a text and a non-empty needle');
        return text.split(needle).length - 1;
    };
    const scriptTag = file => `<script src="${file}"></script>`;
    const functionDecl = name => 'function ' + name + '(';
    const functionSpan = (text, name) => {
        assert(typeof text === 'string' && typeof name === 'string' && name.length > 0, 'functionSpan: expects a text and a non-empty function name');
        const start = text.indexOf(functionDecl(name));
        if (start < 0) return null;
        const end = text.indexOf(NEXT_FUNCTION_MARKER, start);
        return end < 0 ? text.slice(start) : text.slice(start, end);
    };
    const firstPaintCounts = ([enter, refresh]) => {
        assert(typeof enter === 'string' && typeof refresh === 'string', 'firstPaintCounts: expects both function spans, null is a wound upstream');
        const want = [[FIRST_PAINT_FUNCTION, enter, EXPECTED_ONCE], [REFRESH_FUNCTION, refresh, EXPECTED_NEVER]];
        return want.flatMap(([name, span, expected]) => {
            const found = count(span, BUILD_CALL);
            return found === expected ? [] : [GRAPH_JS + ': jumpRailKit.build called ' + found + ' times in ' + name + ', expected ' + expected];
        });
    };
    const firstPaintWounds = () => {
        const spans = [FIRST_PAINT_FUNCTION, REFRESH_FUNCTION].map(name => functionSpan(read(GRAPH_JS), name));
        if (spans.some(span => span === null)) return [GRAPH_JS + ': enterThread / refreshThreadMessages span missing — cannot pin first-paint build location'];
        return firstPaintCounts(spans);
    };
    const otherHtmlFiles = () => fs.readdirSync(dir).filter(name => name.endsWith('.html') && !PAGES.some(page => page.html === name));
    const htmlWearerWounds = () => otherHtmlFiles().flatMap(name => RAIL_HTML_NAMES.flatMap(needle => {
        const found = count(read(name), needle);
        return found === EXPECTED_NEVER ? [] : [name + ': non-wearer mentions ' + needle + ' ' + found + ' times — exactly graph.html and workflow-log.html mount the jump rail'];
    }));
    const otherJsFiles = () => {
        const exempt = new Set([...PAGES.map(page => page.js), CHAT_PANEL_JS, JUMP_RAIL_JS]);
        return fs.readdirSync(dir).filter(name => name.endsWith('.js') && !exempt.has(name));
    };
    const jsWearerWounds = () => otherJsFiles().flatMap(name => RAIL_KIT_NAMES.flatMap(needle => {
        const found = count(read(name), needle);
        return found === EXPECTED_NEVER ? [] : [name + ': non-wearer mentions ' + needle + ' ' + found + ' times — only graph.js, workflow-log.js, chat-panel.js and jump-rail.js may name the rail kit'];
    }));
    const wounds = [];
    const kit = read(JUMP_RAIL_JS), kitCss = read(JUMP_RAIL_CSS);
    const laneWounds = () => {
        const css = read(PANEL_CSS);
        const rungs = count(css, LANE_RULE);
        const found = rungs === LANE_RUNGS ? [] : [PANEL_CSS + ': ' + LANE_RULE + ' appears ' + rungs + ' times, expected ' + LANE_RUNGS + ' (the base rung and the phone rung — the lever is the air token, never a third breakpoint)'];
        return found.concat(LANE_PINS.filter(pin => !css.includes(pin)).map(pin => PANEL_CSS + ': lane pin missing: ' + pin));
    };
    if (!read(GRAPH_JS).includes(RUNNING_STATUSES_LINE)) wounds.push(GRAPH_JS + ': RUNNING_STATUSES drifted from ' + JUMP_RAIL_JS);
    if (!kit.includes(JUMP_RAIL_EXPORT)) wounds.push(JUMP_RAIL_JS + ': does not export window.OpenLoopJumpRail');
    for (const name of KIT_FUNCS) if (!kit.includes(functionDecl(name))) wounds.push(JUMP_RAIL_JS + ': ' + name + ' missing');
    if (!kitCss.includes(JUMP_RAIL_CLASS)) wounds.push(JUMP_RAIL_CSS + ': no ' + JUMP_RAIL_CLASS + ' rules');
    if (!kitCss.includes(DETAIL_PANEL_CSS)) wounds.push(JUMP_RAIL_CSS + ': no #detail-panel-inner relative rule');
    if (!kit.includes('const ISOLATED_RUN = false;')) wounds.push(JUMP_RAIL_JS + ': ISOLATED_RUN must stay false in the landed tree');
    const RAIL_FACE_PINS = Object.freeze(['--jump-rail-accent: #0a84ff', '--jump-rail-track: #4a6b94', '--jump-rail-well: #1d3f66', '--jump-rail-ring: #e6e8ee', '--jump-rail-hover: #2b6fc2', '--jump-rail-seat: #1b1e27', '--jump-rail-tip-border: #767d90', 'width: 3px', '--jump-rail-dot-size: 12px', '--jump-rail-hit-size: 40px', '--jump-rail-hit-size: 44px', 'inset: calc((var(--jump-rail-hit-size) - var(--jump-rail-dot-size)) / -2);', 'position: absolute; left: 50%; box-sizing: border-box;']);
    for (const pin of RAIL_FACE_PINS) if (!kitCss.includes(pin)) wounds.push(JUMP_RAIL_CSS + ': face pin missing: ' + pin);
    if (kitCss.includes('backdrop-filter') || kitCss.includes('background: transparent')) wounds.push(JUMP_RAIL_CSS + ': rail face must stay opaque — no backdrop-filter, no transparent dot fill');
    const kitBlocks = kit.split(/^    function /m).slice(1);
    for (const block of kitBlocks) {
        const lines = block.replace(/\n$/, '').split('\n');
        if (lines.length > MAX_KIT_FUNCTION_LINES) wounds.push(JUMP_RAIL_JS + ': function ' + lines[0].split('(')[0] + ' is ' + lines.length + ' lines, over the ' + MAX_KIT_FUNCTION_LINES + '-line cap');
    }
    for (const page of PAGES) {
        const js = read(page.js), html = read(page.html);
        const order = [SQUEEZE_JS, JUMP_RAIL_JS, page.js].map(f => html.indexOf(scriptTag(f)));
        if (order.some(i => i < 0) || !(order[0] < order[1] && order[1] < order[2])) wounds.push(page.html + ': ' + JUMP_RAIL_JS + ' must load after ' + SQUEEZE_JS + ' and before ' + page.js);
        for (const dep of RAIL_LOAD_AFTER) {
            const at = html.indexOf(scriptTag(dep));
            if (at < 0 || at > order[1]) wounds.push(page.html + ': ' + JUMP_RAIL_JS + ' must load after ' + dep);
        }
        const cssCount = count(html, JUMP_RAIL_CSS_LINK);
        if (cssCount !== EXPECTED_ONCE) wounds.push(page.html + ': ' + JUMP_RAIL_CSS + ' link appears ' + cssCount + ' times, expected ' + EXPECTED_ONCE);
        const railScriptCount = count(html, JUMP_RAIL_SCRIPT_TAG);
        if (railScriptCount !== EXPECTED_ONCE) wounds.push(page.html + ': ' + JUMP_RAIL_JS + ' script appears ' + railScriptCount + ' times, expected ' + EXPECTED_ONCE);
        if (html.indexOf(JUMP_RAIL_CSS_LINK) > html.indexOf('<style>')) wounds.push(page.html + ': ' + JUMP_RAIL_CSS + ' must link before the page <style>');
        if (html.includes(JUMP_RAIL_CLASS) || html.includes(DETAIL_PANEL_CSS)) wounds.push(page.html + ': page-private jump-rail CSS — jump-rail.css is the one home');
        for (const name of KIT_FUNCS.filter(n => n !== DOOR_RUNNER_FUNC)) if (js.includes(functionDecl(name))) wounds.push(page.js + ': twin definition of ' + name);
        const buildCount = count(js, BUILD_CALL);
        if (buildCount !== page.builds) wounds.push(page.js + ': jumpRailKit.build called ' + buildCount + ' times, expected ' + page.builds + ' (graph: enterThread first paint only; workflow-log: 0 — repaints go through chatPanel.repaint)');
        const wireCount = count(js, WIRE_CALL);
        if (wireCount !== EXPECTED_ONCE) wounds.push(page.js + ': jumpRailKit.wire called ' + wireCount + ' times, expected ' + EXPECTED_ONCE);
        const laneCallCount = count(js, LANE_CALL);
        if (laneCallCount !== EXPECTED_ONCE) wounds.push(page.js + ': ' + LANE_CALL + ' appears ' + laneCallCount + ' times, expected ' + EXPECTED_ONCE + ' (the thread shell takes its class list from the kit, once — the lane and the rail share one pose rule)');
        if (html.includes(LANE_CLASS_SELECTOR)) wounds.push(page.html + ': page-private lane CSS — the lane is panel.css\'s, never a page sheet');
        if (!js.includes(JUMP_RAIL_GUARD)) wounds.push(page.js + ': no fail-loud jump-rail guard at load');
        if (!js.includes(KIT_SANITY_CALL)) wounds.push(page.js + ': door does not run the jump-rail kit suite');
        const chatOrder = [JUMP_RAIL_JS, CHAT_PANEL_JS, page.js].map(f => html.indexOf(scriptTag(f)));
        if (chatOrder.some(i => i < 0) || !(chatOrder[0] < chatOrder[1] && chatOrder[1] < chatOrder[2])) wounds.push(page.html + ': ' + CHAT_PANEL_JS + ' must load after ' + JUMP_RAIL_JS + ' and before ' + page.js);
        if (!js.includes(CHAT_PANEL_GUARD)) wounds.push(page.js + ': no fail-loud chat-panel guard at load');
        if (js.includes(functionDecl('settleThreadRows'))) wounds.push(page.js + ': settleThreadRows twin — the shared repaint lives in ' + CHAT_PANEL_JS);
        const repaintCount = count(js, 'chatPanel.repaint(');
        if (repaintCount !== EXPECTED_ONCE) wounds.push(page.js + ': chatPanel.repaint called ' + repaintCount + ' times, expected ' + EXPECTED_ONCE);
        const buildRailCount = count(js, 'chatPanel.buildRail(');
        if (buildRailCount !== EXPECTED_ONCE) wounds.push(page.js + ': chatPanel.buildRail called ' + buildRailCount + ' times, expected ' + EXPECTED_ONCE + ' (rebuildJumpRail)');
        const bindExpandCount = count(js, DOCUMENT_ROOT_BIND_EXPAND_CALL);
        if (bindExpandCount !== EXPECTED_ONCE) wounds.push(page.js + ': ' + DOCUMENT_ROOT_BIND_EXPAND_CALL + ' appears ' + bindExpandCount + ' times, expected ' + EXPECTED_ONCE + ' (unfold rebuilds the rail)');
        const bareBindExpandCount = count(js, BARE_BIND_EXPAND_CALL);
        if (bareBindExpandCount !== EXPECTED_NEVER) wounds.push(page.js + ': bare ' + BARE_BIND_EXPAND_CALL + ' appears ' + bareBindExpandCount + ' times, expected ' + EXPECTED_NEVER);
        if (!js.includes(CHAT_PANEL_SANITY_CALL)) wounds.push(page.js + ': door does not run the chat-panel kit suite');
        const list = js.match(/const SANITY_CHECKS = \[([\s\S]*?)\];/);
        if (!list) { wounds.push(page.js + ': no SANITY_CHECKS list'); continue; }
        for (const check of page.checks) if (!new RegExp('\\b' + check + '\\b').test(list[1])) wounds.push(page.js + ': SANITY_CHECKS does not name ' + check);
    }
    wounds.push(...laneWounds(), ...htmlWearerWounds(), ...jsWearerWounds(), ...firstPaintWounds());
    if (wounds.length) { console.error(wounds.join('\n')); process.exit(1); }
})();
JS
# 29. one chat-panel kit, two thread pages — see the header.
node - "$public" <<'JS' || { echo "check-js: FAILED - chat-panel kit pin: chat-panel.js is the one shared repaint home, its frozen export is spelled against PUBLIC_CHAT_PANEL with no dead exports, ISOLATED_RUN stays false, and every function is at most 10 lines (drift above)" >&2; fail=1; }
(() => {
    const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
    const [, , dir] = process.argv;
    assert(typeof dir === 'string' && dir.length > 0, 'the pin reads a directory - pass Sources/api/Public');
    const read = file => { const t = fs.readFileSync(path.join(dir, file), 'utf8'); assert(t.length > 0, file + ' is empty'); return t; };
    const wounds = [];
    const kit = read('chat-panel.js');
    const list = kit.match(/PUBLIC_CHAT_PANEL = Object\.freeze\((\[[^\]]*\])\)/);
    const literal = kit.match(/\.OpenLoopChatPanel = Object\.freeze\(\{([\s\S]*?)\}\);/);
    if (!list || !literal) wounds.push('chat-panel.js: the export surface is one frozen object spelled against one PUBLIC_CHAT_PANEL list');
    else {
        const namesOf = text => (text.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []).sort();
        const listed = namesOf(list[1]), exported = namesOf(literal[1]);
        if (listed.length !== exported.length || listed.some((name, i) => name !== exported[i])) wounds.push('chat-panel.js: PUBLIC_CHAT_PANEL and the frozen export object name different sets');
        const callers = ['graph.js', 'workflow-log.js'].map(read).join('\n');
        for (const name of listed) if (!new RegExp(`\\bchatPanel\\.${name}\\b`).test(callers)) wounds.push('chat-panel.js: dead export ' + name + ' — no page calls chatPanel.' + name);
        for (const name of listed) if (!kit.includes('function ' + name + '(')) wounds.push('chat-panel.js: ' + name + ' missing');
    }
    if (!kit.includes('const ISOLATED_RUN = false;')) wounds.push('chat-panel.js: ISOLATED_RUN must stay false in the landed tree');
    const blocks = kit.split(/^    function /m).slice(1);
    for (const block of blocks) {
        const lines = block.replace(/\n$/, '').split('\n');
        if (lines.length > 10) wounds.push('chat-panel.js: function ' + lines[0].split('(')[0] + ' is ' + lines.length + ' lines, over the 10-line cap');
    }
    if (wounds.length) { console.error(wounds.join('\n')); process.exit(1); }
})();
JS
# 30. one blocks-only pose, two thread pages — see the header.
node - "$public" <<'JS' || { echo "check-js: FAILED - blocks-only pose pin: the two thread pages carry identical pose twins (EVERY settled turn with blocks shows them alone behind a one-way Expand door, whatever its audit says — the predicate never reads auditBand), bind the door, name checkBlocksOnlyRowPose, hand blocksSection the pose so the BLOCKS heading rides the full pose alone, seat the door page-side centred with no verdict chip, blocks.js owns the block fold depths (20/5, one pair for every pose), and panel.css's door skin covers .reply-door (drift above)" >&2; fail=1; }
(() => {
    'use strict';
    const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
    const PAGES = Object.freeze(['graph.js', 'workflow-log.js']), SHEETS = Object.freeze(['graph.html', 'workflow-log.html']);
    const TWINS = Object.freeze(['isBlocksOnlyReply', 'hasRevealedSections', 'replyDoorHtml', 'revealReply', 'scrollToRevealedRow']);
    const [, , dir] = process.argv;
    assert(typeof dir === 'string' && dir.length > 0, 'the pin reads a directory - pass Sources/api/Public');
    const read = file => { const t = fs.readFileSync(path.join(dir, file), 'utf8'); assert(t.length > 0, file + ' is empty'); return t; };
    // a top-level (4-space indented) function declaration through its closing brace
    const body = (text, name) => {
        const start = text.indexOf(`\n    function ${name}(`);
        if (start < 0) return null;
        const end = text.indexOf('\n    }\n', start);
        return end > start ? text.slice(start, end + '\n    }'.length) : null;
    };
    const wounds = [];
    const kit = read('blocks.js');
    for (const literal of ['const BLOCK_FREE_LINES = 20;', 'const BLOCK_CLAMP_LINES = 5;']) {
        if (!kit.includes(literal)) wounds.push('blocks.js: the block fold depths live in the named constants, one home — missing ' + literal);
    }
    if (kit.includes('BLOCK_DEPTHS_BLOCKS_ONLY')) wounds.push('blocks.js: one block pair for every pose — no blocks-only depths constant, no pose flag');
    const pages = PAGES.map(read);
    pages.forEach((js, i) => {
        // the pose reads script_blocks alone — no verdict wire key may ride it back in
        if (/\bblocks_check(?:_reply)?\b/.test(js)) wounds.push(PAGES[i] + ': names a blocks_check wire key — the blocks-only pose reads script_blocks alone');
        if (!js.includes('bindReplyDoors(el);')) wounds.push(PAGES[i] + ': the thread bind does not bind the reply doors');
        const list = js.match(/const SANITY_CHECKS = \[([\s\S]*?)\];/);
        if (!list || !/\bcheckBlocksOnlyRowPose\b/.test(list[1])) wounds.push(PAGES[i] + ': SANITY_CHECKS does not name checkBlocksOnlyRowPose');
        const open = body(js, 'openReply');
        if (!open || !/openedReplies\.add\(runId\);/.test(open) || !/revealReply\(runId\);/.test(open)) wounds.push(PAGES[i] + ': openReply must remember the open, repaint, then reveal');
        if (!js.includes('OpenLoopBlocks.blocksSection(l, !isBlocksOnlyReply(l))')) wounds.push(PAGES[i] + ': the blocks section takes the run log and the pose — the BLOCKS heading rides the full pose alone, the fold pair is the block\u2019s');
        if (/blocksSection\(l\)/.test(js)) wounds.push(PAGES[i] + ': a bare blocksSection(l) — without the pose the heading cannot tell a folded turn from an expanded one');
    });
    for (const name of TWINS) {
        const [a, b] = pages.map(js => body(js, name));
        if (!a || !b) wounds.push('blocks-only pose: ' + name + ' missing on a page');
        else if (a !== b) wounds.push('blocks-only pose: ' + name + ' drifted between the twins');
    }
    // the fold is unconditional for a settled turn with a batch — an audit guard here is what once folded nothing
    pages.forEach((js, i) => {
        const predicate = body(js, 'isBlocksOnlyReply');
        if (predicate && /audit/i.test(predicate)) wounds.push(PAGES[i] + ': isBlocksOnlyReply reads the audit — every settled turn with blocks folds, whatever the audit says');
    });
    const doorMarkup = '<button class="reply-door" type="button" data-run-id="${esc(l.id)}" aria-expanded="false">Expand</button>';
    pages.forEach((js, i) => { if (!js.includes(doorMarkup)) wounds.push(PAGES[i] + ': the door markup drifted from the pinned one-way grammar'); });
    SHEETS.forEach(sheet => {
        const css = read(sheet);
        if (!css.includes('.run-log > .reply-door { align-self: center; }')) wounds.push(sheet + ': missing .run-log > .reply-door { align-self: center; } — the door centres over the blocks it opens');
        if (css.includes('.run-log > .reply-door { align-self: flex-start; }')) wounds.push(sheet + ': the Expand door is left-aligned again — it centres over the blocks');
        if (css.includes('.detail-section-label.check')) wounds.push(sheet + ': a verdict chip skin is back — no check verdict exists; the pose is blocks alone + the door');
    });
    const panel = read('panel.css');
    if (!/^\.wl-expand-btn,\n\.reply-door \{/m.test(panel) || !/^\.wl-expand-btn:hover,\n\.reply-door:hover \{/m.test(panel)) wounds.push('panel.css: the house door skin must cover .reply-door beside .wl-expand-btn');
    if (wounds.length) { console.error(wounds.join('\n')); process.exit(1); }
})();
JS
if (( fail )); then
    if (( lint_failed )); then echo "check-js: $LINT_FINDINGS_LINE" >&2; fi
    echo "check-js: FAILED" >&2
    exit 1
fi
echo "check-js: all green${lint_skip}"
