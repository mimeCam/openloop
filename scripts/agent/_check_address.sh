#!/usr/bin/env bash
# _check_address.sh - the front-door gate: the bare address is the whole address of the product.
# Headless Chromium in incognito with a fresh profile (the private window), driven over the DevTools protocol (--remote-debugging-pipe) so it reads the address bar itself - the one witness --dump-dom can never give.
#   1. GET / answers 200 with no Location and Cache-Control: no-cache, and streams the home page;
#   2. the home page renders at the bare address, the address survives the boot, and a plain click on the current Projects seat reloads nothing;
#   3. every road home is the same road: Ideas -> Projects and Notifications -> Projects land at the bare address, never at /index.html;
#   4. private-window grace: with storage throwing on every touch the home page still boots and the switch is mounted.
# Usage: scripts/agent/_check_address.sh   (needs a running service; self-skips, exit 0, when nothing answers or no Chromium exists - BASE= and CHROME= override)
set -o errexit
set -o nounset
set -o pipefail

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
    echo "check-address: $LINT_SKIP_MESSAGE"
fi

readonly PROBE_TIMEOUT_MS=2000
readonly base="${BASE:-http://localhost:54321}"

if ! node -e 'fetch(process.argv[1] + "/", { signal: AbortSignal.timeout(Number(process.argv[2])) }).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))' "$base" "$PROBE_TIMEOUT_MS"; then
    if (( lint_failed )); then
        echo "check-address: $LINT_FINDINGS_LINE" >&2
        exit 1
    fi
    echo "check-address: SKIPPED - nothing answers on $base (start openloop-api to run it)"
    exit 0
fi

chrome="${CHROME:-}"
if [ -z "$chrome" ]; then
    for c in /usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome /opt/google/chrome/chrome; do
        [ -x "$c" ] && { chrome="$c"; break; }
    done
fi
if [ -z "$chrome" ]; then
    if (( lint_failed )); then
        echo "check-address: $LINT_FINDINGS_LINE" >&2
        exit 1
    fi
    echo "check-address: SKIPPED - no Chromium on this machine (set CHROME=/path/to/chrome to run it)"
    exit 0
fi

# the body runs from a file, never as `node -`: a stdin script died silently in a detached background run (six runs of six, root cause not found) while the file form finished green
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
body="$work/address.js"
cat > "$body" <<'JS'

"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("child_process");
const fs = require("fs");

const base = process.argv[2];
const chrome = process.argv[3];
const profileDir = process.argv[4];
const bare = new URL(base).href;
const NAVIGATION_RACE_MS = 1500;
const PAGE_BOOT_MS = 1500;
const LOAD_TIMEOUT_MS = 20000;
const EXIT_GRACE_MS = 3000;
const TARGET_POLLS = 25;
const TARGET_POLL_MS = 200;
const PROFILE_REMOVAL_RETRIES = 10;
const PROFILE_REMOVAL_RETRY_MS = 200;
const WINDOW_SIZE = "1200,800";
const DEVTOOLS_OUT_FD = 3;
const DEVTOOLS_IN_FD = 4;
const MESSAGE_TERMINATOR = "\0";
const ROADS_HOME = ["ideas", "notifications"];
const RENDERED = "document.querySelector('nav.view-switch a[aria-current=\"page\"]').textContent.includes('Projects') && document.querySelector('#content').children.length > 0";
const SWITCH_MOUNTED = "(() => { const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }); document.querySelector('nav.view-switch a[aria-current=\"page\"]').dispatchEvent(e); return e.defaultPrevented; })()";
const STORAGE_REFUSED = "(() => { try { void localStorage; return 'open'; } catch { return 'refused'; } })()";
const REFUSE_STORAGE = "Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });";
const MARKER = "window.__openloopAddressMarker";
/** @typedef {{ call: Function, on: Function, exceptions: string[], child: import("node:child_process").ChildProcess }} Page */

assert(typeof base === "string" && base.length > 0, "check-address: the base address is the first argument");
assert(typeof chrome === "string" && chrome.length > 0, "check-address: the browser is the second argument");
assert(typeof profileDir === "string" && profileDir.length > 0, "check-address: the profile directory is the third argument");
assert(new URL(base).pathname === "/", "check-address: the front door is the root request — point BASE at the bare address");

let failures = 0;
const fail = message => { failures++; console.error("check-address: FAIL - " + message); };
const expect = (ok, message) => { if (!ok) fail(message); };
const say = message => console.log("check-address: " + message);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** @param {number} ms @returns {{ promise: Promise<void>, cancel: () => void }} */
function delay(ms) {
    let id;
    const promise = new Promise(resolve => { id = setTimeout(resolve, ms); });
    return { promise, cancel: () => clearTimeout(id) };
}

/** @param {Promise<unknown>} pending @param {number} ms @returns {Promise<unknown>} */
async function within(pending, ms) {
    const clock = delay(ms);
    try { return await Promise.race([pending, clock.promise]); }
    finally { clock.cancel(); }
}

/** @param {object} box @param {Function} write @returns {Function} */
function caller(box, write) {
    return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
        box.pending.set(++box.nextId, { resolve, reject });
        write({ id: box.nextId, method, params, sessionId });
    });
}

/** @param {object} box @returns {Function} */
function listener(box) {
    return event => {
        /** @type {{ event: string, resolve: Function }} */
        let waiter;
        const promise = new Promise(resolve => { waiter = { event, resolve }; box.waiters.push(waiter); });
        const cancel = () => { const index = box.waiters.indexOf(waiter); if (index !== -1) box.waiters.splice(index, 1); };
        return { promise, cancel };
    };
}

/** @param {import("node:child_process").ChildProcess} child */
function devtools(child) {
    const out = child.stdio[DEVTOOLS_OUT_FD], input = child.stdio[DEVTOOLS_IN_FD];
    assert(out !== null && input !== null, "check-address: the browser is spawned with its DevTools pipes on fd " + DEVTOOLS_OUT_FD + " and " + DEVTOOLS_IN_FD);
    const box = { nextId: 0, pending: new Map(), waiters: [] };
    input.setEncoding("utf8");
    let buffer = "";
    input.on("data", chunk => { buffer = drain(buffer + chunk, message => deliver(box, message)); });
    return { call: caller(box, message => out.write(JSON.stringify(message) + MESSAGE_TERMINATOR)), on: listener(box), child };
}

/** @param {object} box @param {object} message */
function deliver(box, message) {
    if (message.id !== undefined) return answer(box.pending, message);
    const index = box.waiters.findIndex(waiter => waiter.event === message.method);
    if (index !== -1) box.waiters.splice(index, 1)[0].resolve(message.params);
}

/** @param {Map<number, { resolve: Function, reject: Function }>} pending @param {object} message */
function answer(pending, message) {
    const waiter = pending.get(message.id);
    pending.delete(message.id);
    if (waiter) message.error ? waiter.reject(new Error(message.error.message)) : waiter.resolve(message.result);
}

/** @param {string} buffer @param {Function} take @returns {string} */
function drain(buffer, take) {
    for (let cut = buffer.indexOf(MESSAGE_TERMINATOR); cut !== -1; cut = buffer.indexOf(MESSAGE_TERMINATOR)) {
        take(JSON.parse(buffer.slice(0, cut)));
        buffer = buffer.slice(cut + 1);
    }
    return buffer;
}

/** @param {string} chromePath @param {string} profile @returns {import("node:child_process").ChildProcess} */
function spawnBrowser(chromePath, profile) {
    const args = ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-pipe",
        "--user-data-dir=" + profile, "--incognito", "--no-first-run", "--window-size=" + WINDOW_SIZE, "about:blank"];
    return spawn(chromePath, args, { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], detached: true });
}

/** @param {string} chromePath @param {string} profile @param {string} beforeFirstDocument @returns {Promise<Page>} */
async function launch(chromePath, profile, beforeFirstDocument = "") {
    const wire = devtools(spawnBrowser(chromePath, profile));
    for (let tries = 0; tries < TARGET_POLLS; tries++) {
        const { targetInfos } = await wire.call("Target.getTargets");
        const page = targetInfos.find(target => target.type === "page");
        if (page) return attach(wire, wire.child, page.targetId, beforeFirstDocument);
        await sleep(TARGET_POLL_MS);
    }
    throw new Error("the browser opened no page target");
}

/** @param {object} wire @param {import("node:child_process").ChildProcess} child @param {string} targetId @param {string} beforeFirstDocument @returns {Promise<Page>} */
async function attach(wire, child, targetId, beforeFirstDocument) {
    const { sessionId } = await wire.call("Target.attachToTarget", { targetId, flatten: true });
    const call = (method, params = {}) => wire.call(method, params, sessionId);
    await call("Page.enable");
    await call("Runtime.enable");
    if (beforeFirstDocument) await call("Page.addScriptToEvaluateOnNewDocument", { source: beforeFirstDocument });
    const page = { call, on: wire.on, exceptions: [], child };
    void (async () => { for (;;) page.exceptions.push(exceptionText(await wire.on("Runtime.exceptionThrown").promise)); })();
    return page;
}

/** @param {object} event @returns {string} */
function exceptionText(event) {
    const details = event.exceptionDetails;
    if (details.exception === undefined || details.exception.description === undefined) return details.text;
    return details.exception.description;
}

/** @param {Page} page @param {string} expression @returns {Promise<any>} */
async function evaluate(page, expression) {
    const read = await page.call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (read.exceptionDetails) throw new Error("the page threw: " + exceptionText(read));
    assert(read.result !== undefined, "check-address: Runtime.evaluate answered no result");
    return read.result.value;
}

/** @param {Page} page @param {() => Promise<unknown>} action @returns {Promise<string>} */
async function settle(page, action) {
    const navigated = page.on("Page.frameNavigated"), loaded = page.on("Page.loadEventFired");
    await action();
    const moved = await within(navigated.promise.then(() => true), NAVIGATION_RACE_MS);
    navigated.cancel();
    if (moved) await within(loaded.promise, LOAD_TIMEOUT_MS);
    loaded.cancel();
    await sleep(PAGE_BOOT_MS);
    return evaluate(page, "location.href");
}

/** @param {Page} page @param {string} url @returns {Promise<string>} */
function goto(page, url) {
    return settle(page, () => page.call("Page.navigate", { url }));
}

/** @param {Page} page @param {string} view @returns {Promise<string>} */
function clickSeat(page, view) {
    return settle(page, () => evaluate(page, `document.querySelector('nav.view-switch a[data-view="${view}"]').click()`));
}

async function checkFrontDoor() {
    const home = await fetch(bare, { redirect: "manual" });
    const body = await home.text();
    const location = home.headers.get("location"), cache = home.headers.get("cache-control");
    expect(home.status === 200, `GET / answered ${home.status}, not 200`);
    expect(location === null, `GET / answers Location: ${location} — the front door redirects`);
    expect(cache !== null && /no-cache/.test(cache), `GET / does not revalidate — Cache-Control: ${cache}`);
    expect(body.includes('nav class="view-switch"'), "GET / does not stream the home page (no nav.view-switch in the body)");
    say(`front door: GET / -> ${home.status}, Location none, Cache-Control: ${cache}, ${body.length} bytes`);
}

async function checkHomeStaysBare(page) {
    const loaded = await goto(page, base);
    expect(loaded === bare, `the bare address became ${loaded} after the home page loaded`);
    expect(await evaluate(page, RENDERED), "the home page did not render — no marked Projects seat or an empty stage");
    await evaluate(page, `${MARKER} = 1`);
    const clicked = await clickSeat(page, "index");
    const same = await evaluate(page, `${MARKER} === 1`);
    expect(same && clicked === bare, `a plain click on the current Projects seat moved the page — address ${clicked}, reloaded ${!same}`);
    say(`home: typed ${base} -> address bar ${loaded} -> current seat clicked -> ${clicked}, no reload ${same}`);
}

async function checkRoadsHome(page) {
    for (const view of ROADS_HOME) {
        await goto(page, bare);
        const road = await clickSeat(page, view);
        expect(road === `${bare}${view}.html`, `the ${view} seat landed at ${road}`);
        const home = await clickSeat(page, "index");
        expect(home === bare, `the road home from ${view} landed at ${home} — the home page's file name leaked into the address bar`);
        say(`road home: ${road} -> Projects -> ${home}`);
    }
}

function checkConsole(page) {
    expect(page.exceptions.length === 0, "the pages threw:\n  " + page.exceptions.join("\n  "));
    say(`console: ${page.exceptions.length} uncaught exception(s)`);
}

/** @param {Page} page */
async function checkStorageRefused(page) {
    const loaded = await goto(page, bare);
    const refused = await evaluate(page, STORAGE_REFUSED) === "refused";
    const booted = await evaluate(page, RENDERED) && await evaluate(page, SWITCH_MOUNTED);
    expect(refused, "the probe did not make storage throw — the leg proves nothing");
    expect(loaded === bare && booted, `with storage refusing, the home page did not boot — address ${loaded}, rendered and mounted ${booted}`);
    expect(page.exceptions.length === 0, "with storage refusing, the pages threw:\n  " + page.exceptions.join("\n  "));
    say(`storage refused: home rendered and the switch mounted ${booted}, address ${loaded}, ${page.exceptions.length} uncaught exception(s)`);
}

/** @param {Page} page @param {string} profile — the browser exits before its profile is removed: its helpers outlive the launcher and keep writing it */
async function close(page, profile) {
    const exited = new Promise(resolve => page.child.once("exit", resolve));
    killGroup(page.child.pid);
    await within(exited, EXIT_GRACE_MS);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: PROFILE_REMOVAL_RETRIES, retryDelay: PROFILE_REMOVAL_RETRY_MS });
}

/** @param {number | undefined} pid */
function killGroup(pid) {
    try { if (pid !== undefined) process.kill(-pid, "SIGKILL"); }
    catch { return; }
}

/** @param {(page: Page) => Promise<void>} run @param {string} [beforeFirstDocument] */
async function withPage(run, beforeFirstDocument = "") {
    const page = await launch(chrome, profileDir, beforeFirstDocument);
    try { await run(page); } finally { await close(page, profileDir); }
}

(async () => {
    await checkFrontDoor();
    await withPage(async page => {
        await checkHomeStaysBare(page);
        await checkRoadsHome(page);
        checkConsole(page);
    });
    await withPage(checkStorageRefused, REFUSE_STORAGE);
    if (failures) process.exitCode = 1;
    else say(`all green — ${bare} is the whole address: the front door answers 200 without a redirect, the address survives the boot and the current seat, and every road home lands bare`);
})().catch(error => { fail(error instanceof Error && error.stack !== undefined ? error.stack : String(error)); process.exitCode = 1; });
JS
body_out="$(node "$body" "$base" "$chrome" "$work/profile")" || fail=1

if (( fail )); then
    if (( lint_failed )); then echo "check-address: $LINT_FINDINGS_LINE" >&2; fi
    exit 1
fi
if [ -z "$body_out" ]; then
    echo "check-address: internal error - the body printed nothing on a green run" >&2
    exit 1
fi
echo "$body_out${lint_skip}"
