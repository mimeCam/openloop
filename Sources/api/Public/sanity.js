(function () {
    'use strict';

    /** @typedef {(() => void | Promise<void>)[]} CheckList */
    /** @typedef {() => void | Promise<void>} Suite */
    /** @typedef {{ isMobileWidth: () => boolean, MOBILE_BP: number }} PanelKit */
    /** @typedef {{ selectorText?: string, style?: CSSStyleDeclaration | null }} SheetRule */
    /** @typedef {'phone' | 'desktop'} WidthMode */
    /** @typedef {{ passed: true } | { passed: false, reason: string }} Verdict */
    /** @typedef {'light' | 'dark'} Room */
    /** @typedef {Record<string, string>} Readings */
    /** @typedef {{ canvas: string, nodes: Readings[] }} RoomFace */
    /** @typedef {Record<Room, RoomFace>} RoomFaces */
    /** @typedef {'running' | 'pass' | 'fail'} DoorKey */
    /** @typedef {{ key: DoorKey, pose: DoorPose['pose'], title: string, chipTitle: string }} DoorState */
    /** @typedef {{ pose: 'loading' | 'empty' | 'fail', title: string, hints?: string[], cadence?: string, msg?: string }} DoorPose */
    /** @typedef {{ html: (pose: DoorPose) => string }} DoorKit */
    /** @typedef {{ seat: string, rest: (state: DoorState) => void, stub: () => typeof fetch, checks: CheckList, settle?: () => void | Promise<void> }} DoorSpec */
    /** @typedef {{ sources: string[], rules: number, unreadable: string[] }} Painters */
    /** @typedef {{ run: typeof run, checkViewport: typeof checkViewport, mode: typeof mode, MOBILE_BP: number, door: typeof door, faceProps: typeof faceProps, mustFind: typeof mustFind, roomProbe: typeof roomProbe, assertRoomSplit: typeof assertRoomSplit, assertCardReads: typeof assertCardReads, assertLightPinTwin: typeof assertLightPinTwin, assertOnePainter: typeof assertOnePainter, FACE_KEBABS: string[], FACE_PROPS: string[], ROOMS: Room[] }} SanityGlobal */

    const MIRROR_ID = 'sanity';
    const FAIL_PREFIX = 'FAIL ';
    const PASS_VERDICT = 'All sanity checks passed.';
    const FAIL_VERDICT = 'FAIL sanity: a check above failed — the suite is red';
    const NO_VERDICT = 'No verdict line — a check threw on the way.';
    const PHONE = 'phone';
    const DESKTOP = 'desktop';
    const LIGHT = 'light';
    const DARK = 'dark';
    const DARK_CANVAS = '#0f1117';
    const RADIUS = 'border-radius';
    const PROBE_ID = 'sanity-room-probe';
    const NO_ROOM = '';
    const SEAT_NODE = 0;
    const BARE_KIT = 1;
    /** @type {Room[]} */
    const ROOMS = [LIGHT, DARK];
    const CORNER_RADII = ['border-top-left-radius', 'border-top-right-radius',
        'border-bottom-right-radius', 'border-bottom-left-radius'];
    const FACE_KEBABS = ['height', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
        'border-top-width', 'border-top-style', 'border-top-color', 'border-radius', 'background-color',
        'color', 'font-size', 'font-weight', 'line-height', 'column-gap', 'box-shadow', 'text-decoration-line'];
    // kebab is what a stylesheet declares, camel is what getComputedStyle returns — one list, derived, never two
    const FACE_PROPS = FACE_KEBABS.map(kebab => kebab.replace(/-([a-z])/g, (_, c) => c.toUpperCase()));
    // CSSOM never expands a shorthand for getPropertyValue — a sheet may declare either spelling
    const FACE_SHORTHANDS = ['background', 'border', 'border-top', 'border-color', 'border-width',
        'border-style', 'padding', 'font', 'gap', 'text-decoration'];
    const FACE_SPELLINGS = [...FACE_KEBABS, ...FACE_SHORTHANDS, ...CORNER_RADII];

    /** @type {PanelKit} */
    const panel = /** @type {Window & { OpenLoopPanel: PanelKit }} */ (/** @type {unknown} */ (window)).OpenLoopPanel;
    if (!panel) throw new Error('sanity: panel.js must load before sanity.js — the width verdict is required wiring, not an optional skin');
    if (!Number.isFinite(panel.MOBILE_BP) || panel.MOBILE_BP <= 0) throw new Error(`sanity: MOBILE_BP is a positive breakpoint, read ${panel.MOBILE_BP}`);

    /** @param {string} prop @returns {string} */
    function faceSpelling(prop) { return CORNER_RADII.includes(prop) ? RADIUS : prop; }

    /** @param {SheetRule} rule @returns {string[]} */
    function faceProps(rule) {
        const style = rule.style;
        if (!style) return [];
        const declared = [...style];
        console.assert(declared.every(prop => typeof prop === 'string'), 'faces: CSSOM iteration yields prop names');
        return [...new Set(declared.map(faceSpelling))].filter(prop => FACE_SPELLINGS.includes(prop));
    }

    /** the suite's one lookup: an element that exists, or a NAMED failure — never a TypeError
     * @param {ParentNode} scope @param {string} selector @param {string} check @returns {HTMLElement} */
    function mustFind(scope, selector, check) {
        const el = scope.querySelector(selector);
        if (el instanceof HTMLElement) return el;
        throw new Error(`${check}: ${selector} is missing — the markup drifted from the suite`);
    }

    /** @param {Suite} suite @param {() => typeof fetch} makeStub */
    async function run(suite, makeStub) {
        if (typeof suite !== 'function') throw new Error('sanity: run(suite, makeStub) — the suite is the function that runs the list');
        if (typeof makeStub !== 'function') throw new Error('sanity: run(suite, makeStub) — the hermetic fetch stub is required wiring, not an optional skin');
        const realFetch = window.fetch;
        const stub = makeStub();
        if (stub === realFetch) throw new Error('sanity: the fetch stub is the real fetch — a suite that can reach the network is not a suite');
        window.fetch = stub;
        try { await mirror(suite); } finally { window.fetch = realFetch; }
    }

    /** @param {Suite} suite */
    function mirror(suite) {
        const sink = makeSink();
        return Promise.resolve().then(() => suite()).then(sink.verdict).finally(sink.done);
    }

    function makeSink() {
        /** @type {string[]} */ const lines = [];
        // bound: a detached console.assert prints nothing in Chromium — a silent assert is a suite that fails green
        const log = console.log.bind(console), assert = console.assert.bind(console);
        console.log = (...a) => { lines.push(a.join(' ')); log(...a); };
        console.assert = (ok, ...a) => { if (!ok) lines.push(FAIL_PREFIX + a.join(' ')); assert(ok, ...a); };
        return {
            // the last line is a verdict, never a signature: a FAIL above must not read "all passed"
            verdict: () => console.log(lines.some(line => line.startsWith(FAIL_PREFIX)) ? FAIL_VERDICT : PASS_VERDICT),
            done: () => { console.log = log; console.assert = assert; paint(lines); },
        };
    }

    /** @param {string[]} lines */
    function paint(lines) {
        mustFind(document, `#${MIRROR_ID}`, 'sanity').textContent = lines.join('\n');
    }

    /** @returns {WidthMode} */
    function mode() { return panel.isMobileWidth() ? PHONE : DESKTOP; }

    /** @param {string} mirror @returns {Verdict} */
    function verdictOf(mirror) {
        console.assert(typeof mirror === 'string', `verdictOf: the mirror is text — read ${typeof mirror}`);
        const lines = mirror.split('\n');
        if (lines[lines.length - 1] === PASS_VERDICT) return { passed: true };
        const fail = lines.find(line => line.startsWith(FAIL_PREFIX));
        if (fail !== undefined) return { passed: false, reason: fail };
        return { passed: false, reason: NO_VERDICT };
    }

    function checkViewport() {
        const widthMode = mode();
        console.log(`OK: viewport ${window.innerWidth}px — ${widthMode}`);
        console.assert(window.matchMedia(`(max-width: ${panel.MOBILE_BP}px)`).matches === (widthMode === PHONE),
            `viewport: matchMedia ${panel.MOBILE_BP}px agrees with isMobileWidth() — one breakpoint, never two`);
        assertMirrorHidden();
    }

    function assertMirrorHidden() {
        const el = document.getElementById(MIRROR_ID);
        console.assert(el instanceof HTMLElement && getComputedStyle(el).display === 'none',
            `mirror: #${MIRROR_ID} is present and hidden — a visible transcript would move the layout it measures`);
    }

    // MARK: the room switch — an instrument, never a control
    /** @param {Room} room @returns {string} */
    function roomClass(room) {
        console.assert(ROOMS.includes(room), `roomClass: '${room}' is no room — the class would style nothing and every face would read alike`);
        return `room-${room}`;
    }

    /** @param {Room} room @returns {string} */
    function roomCanvas(room) {
        switch (room) {
            case LIGHT: return getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim();
            case DARK: return DARK_CANVAS;
        }
    }

    /** @param {string[]} props @param {(host: HTMLElement) => Element[]} render @returns {RoomFaces} */
    function roomProbe(props, render) {
        console.assert(props.length > 0, 'roomProbe: an empty reading list proves nothing — every face would read {}');
        const host = probeHost();
        const freeze = freezeMotion(host);
        try { return readRooms(host, render(host), props); } finally { freeze.remove(); host.remove(); }
    }

    /** @returns {HTMLElement} */
    function probeHost() {
        const host = document.createElement('div');
        host.id = PROBE_ID;
        document.body.appendChild(host);
        return host;
    }

    /** @param {HTMLElement} host @returns {HTMLStyleElement} */
    function freezeMotion(host) {
        const style = document.createElement('style');
        style.textContent = `#${host.id}, #${host.id} * { transition: none !important; animation: none !important; }`;
        document.head.appendChild(style);
        return style;
    }

    /** @param {HTMLElement} host @param {Element[]} nodes @param {string[]} props @returns {RoomFaces} */
    function readRooms(host, nodes, props) {
        console.assert(nodes.length > BARE_KIT, `readRooms: the render answered a seat and a bare kit — got ${nodes.length} node(s)`);
        /** @type {Partial<Record<Room, RoomFace>>} */ const faces = {};
        for (const room of ROOMS) faces[room] = readRoom(assignRoom(host, room), nodes, props);
        return /** @type {RoomFaces} */ (faces);
    }

    /** @param {HTMLElement} host @param {Room} room @returns {HTMLElement} */
    function assignRoom(host, room) {
        host.className = roomClass(room);
        host.style.backgroundColor = roomCanvas(room);
        return host;
    }

    /** @param {HTMLElement} host @param {Element[]} nodes @param {string[]} props @returns {RoomFace} */
    function readRoom(host, nodes, props) {
        return { canvas: getComputedStyle(host).backgroundColor, nodes: nodes.map(node => readFace(node, props)) };
    }

    /** @param {Element} node @param {string[]} props @returns {Readings} */
    function readFace(node, props) {
        const cs = getComputedStyle(node);
        /** @type {Readings} */ const face = {};
        for (const prop of props) face[prop] = cs.getPropertyValue(prop);
        return face;
    }

    /** @param {string} hostClass @param {string} kitClass @param {string[]} props @returns {Readings} */
    function kitFaceIn(hostClass, kitClass, props) {
        console.assert(hostClass === NO_ROOM || ROOMS.some(room => roomClass(room) === hostClass),
            `kitFaceIn: '${hostClass}' is neither a room class nor NO_ROOM`);
        const host = document.createElement('div');
        const kit = document.createElement('div');
        host.className = hostClass;
        kit.className = kitClass;
        host.appendChild(kit);
        document.body.appendChild(host);
        try { return readFace(kit, props); } finally { host.remove(); }
    }

    /** @param {RoomFaces} faces @param {string[]} ink @param {string} what */
    function assertRoomSplit(faces, ink, what) {
        const light = faces[LIGHT].nodes, dark = faces[DARK].nodes;
        const answered = light.length > BARE_KIT && dark.length > BARE_KIT;
        console.assert(answered, `${what}: the probe answered a bare kit per room — got ${light.length}/${dark.length} node(s)`);
        if (!answered) return;
        const inLight = light[BARE_KIT], inDark = dark[BARE_KIT];
        const flat = Object.keys(inLight).filter(prop => inLight[prop] === inDark[prop]);
        const moved = Object.keys(inLight).filter(prop => inLight[prop] !== inDark[prop] && !ink.includes(prop));
        console.assert(ink.length > 0, `${what}: the ink list is empty — nothing would be asked to re-ink`);
        console.assert(ink.every(prop => prop in inLight), `${what}: the ink list names a prop the probe never read — ${ink.filter(prop => !(prop in inLight)).join(', ')}`);
        console.assert(ink.every(prop => !flat.includes(prop)), `${what}: the dark room does not re-ink ${ink.filter(prop => flat.includes(prop)).join(', ')} — light ink on a dark ground`);
        console.assert(moved.length === 0, `${what}: geometry moved between rooms — ${moved.join(', ')}`);
    }

    /** @param {RoomFaces} faces @param {string} what */
    function assertCardReads(faces, what) {
        for (const room of ROOMS) assertReadsIn(faces[room], room, what);
    }

    /** @param {RoomFace} face @param {Room} room @param {string} what */
    function assertReadsIn(face, room, what) {
        const answered = face.nodes.length > SEAT_NODE;
        console.assert(answered, `cell rooms: the probe answered the ${what} — got ${face.nodes.length} node(s)`);
        if (!answered) return;
        const seat = face.nodes[SEAT_NODE];
        console.assert(face.canvas !== 'rgba(0, 0, 0, 0)', `cell rooms: the ${room} canvas is unpainted — every read would compare the card against nothing`);
        console.assert(seat['background-color'] !== face.canvas, `cell rooms: the ${what} sinks into the ${room} canvas — ${seat['background-color']} on ${face.canvas}`);
        console.assert(seat['border-top-color'] !== seat['background-color'], `cell rooms: the ${what} wears no hairline in the ${room} room — the edge reads as its own fill`);
        console.assert(seat['box-shadow'] !== 'none', `cell rooms: the ${what} sits flat in the ${room} room — no contact shadow`);
    }

    /** @param {string} kitClass @param {string[]} props @param {string} what */
    function assertLightPinTwin(kitClass, props, what) {
        const pinned = kitFaceIn(roomClass(LIGHT), kitClass, props), page = kitFaceIn(NO_ROOM, kitClass, props);
        const drift = props.filter(prop => pinned[prop].trim() !== page[prop].trim());
        console.assert(drift.length === 0, `${what}: the .room-light pin is the page :root's twin — differs on ${drift.join(', ')}`);
    }

    // MARK: who paints a live element — the file pin's live twin
    const INLINE_SHEET = '(inline)'; // one dialect with app.js sheetOrder()
    const ADOPTED_SHEET = '(adopted)';
    const STYLE_ATTRIBUTE = '(style attribute)';
    const NO_PARENT = '';
    const NO_SOURCES = 'nothing';
    const LINE_GLUE = ' · ';

    /** @param {CSSStyleSheet} sheet @returns {string} */
    function sheetOrigin(sheet) {
        const node = sheet.ownerNode;
        if (node instanceof HTMLLinkElement) return linkName(node.href);
        if (node instanceof HTMLStyleElement) return node.id ? `#${node.id}` : INLINE_SHEET;
        return node === null ? ADOPTED_SHEET : node.nodeName;
    }

    /** @param {string} href @returns {string} */
    function linkName(href) {
        const url = new URL(href), page = new URL(document.baseURI);
        return url.protocol === page.protocol && url.host === page.host ? url.href.slice(url.href.lastIndexOf('/') + 1) : foreignSheet(url.host);
    }

    /** @param {string} host @returns {string} */
    function foreignSheet(host) { return `(foreign: ${host})`; }

    /** every CSSStyleRule's selector under rules, each resolved against its nesting parent — @media and friends are opened, never listed
     * @param {CSSRule[]} rules @param {string} parent @returns {string[]} */
    function resolveSelectors(rules, parent = NO_PARENT) {
        return rules.flatMap(rule => {
            if (rule instanceof CSSStyleRule) {
                const selector = nestedText(rule.selectorText, parent);
                return [selector, ...resolveSelectors([...rule.cssRules], selector)];
            }
            // Chromium 156: a CSSStyleRule nests (above) yet is no CSSGroupingRule — @media, @supports and @layer are this half
            return rule instanceof CSSGroupingRule ? resolveSelectors([...rule.cssRules], parent) : [];
        });
    }

    /** `&` is the nesting parent as an :is() of its whole selector list — matches() reads a raw `&` as false
     * @param {string} text @param {string} parent @returns {string} */
    function nestedText(text, parent) {
        if (parent === NO_PARENT) return text;
        const scope = `:is(${parent})`;
        return text.includes('&') ? text.replaceAll('&', scope) : `${scope} ${text}`;
    }

    /** @param {CSSStyleSheet} sheet @returns {string[] | null} null when the engine refuses cssRules (cross-origin, file:// without the gate's flag) */
    function sheetSelectors(sheet) {
        try { return resolveSelectors([...sheet.cssRules]); }
        catch (error) { if (error instanceof DOMException) return null; throw error; }
    }

    /** top-level commas only — a comma inside `:is()` / `:not()` / `[attr]` is part of one selector, never a seam
     * @param {string} text @returns {string[]} */
    function selectorParts(text) {
        /** @type {string[]} */ const parts = [''];
        let depth = 0;
        for (const ch of text) {
            if (ch === ',' && depth === 0) parts.push('');
            else parts[parts.length - 1] += ch;
            if (ch === '(' || ch === '[') depth++;
            if (ch === ')' || ch === ']') depth--;
        }
        return parts.map(part => part.trim());
    }

    /** a part paints the block when it names the selector AND matches the live element — a `*` reset matches without naming; no `::` part is a matches() selector
     * @param {HTMLElement} block @param {string} selector @param {string} text @returns {boolean} */
    function paintsBlock(block, selector, text) {
        return selectorParts(text).some(part => part.includes(selector) && !part.includes('::') && block.matches(part));
    }

    /** @param {CSSStyleSheet} sheet @param {HTMLElement} block @param {string} selector @param {Painters} found */
    function visitSheet(sheet, block, selector, found) {
        const selectors = sheetSelectors(sheet);
        if (selectors === null) { found.unreadable.push(sheetOrigin(sheet)); return; }
        const hits = selectors.filter(text => paintsBlock(block, selector, text)).length;
        found.rules += hits;
        if (hits > 0) found.sources.push(sheetOrigin(sheet)); // a sheet linked twice is two sources — never de-duplicated
    }

    /** @param {HTMLElement} block @param {string} selector @returns {Painters} */
    function painters(block, selector) {
        /** @type {Painters} */ const found = { sources: [], rules: 0, unreadable: [] };
        for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) visitSheet(sheet, block, selector, found);
        if (block.style.length > 0) found.sources.push(STYLE_ATTRIBUTE);
        return found;
    }

    /** @param {string} what @param {string} selector @param {Painters} found @returns {string} */
    function paintersLine(what, selector, found) {
        const unreadable = found.unreadable.length === 0 ? '' : `${LINE_GLUE}unreadable: ${found.unreadable.join(', ')}`;
        return `OK: ${what} (${selector} painted by ${found.sources.length} source${LINE_GLUE}${found.rules} rule(s)${LINE_GLUE}${found.sources.join(', ')}${unreadable})`;
    }

    /** @param {string} selector @param {string} home @param {string} what */
    function assertOnePainter(selector, home, what) {
        console.assert(home !== '' && !home.includes('/'), `${what}: home is a bare sheet name, never a path — read '${home}'`);
        const block = mustFind(document, selector, what), blocks = document.querySelectorAll(selector).length;
        console.assert(blocks === 1, `${what}: ${selector} is one block per page — read ${blocks}; a twin is markup no file pin reads`);
        const found = painters(block, selector);
        if (found.unreadable.includes(home)) { skipPainters(home, what); return; }
        const read = found.sources.length === 0 ? NO_SOURCES : found.sources.join(', ');
        console.assert(found.sources.length === 1 && found.sources[0] === home,
            `${what}: ${selector} is painted by ${home} alone — read ${read}; delete the second source or move its rule into ${home}`);
        console.log(paintersLine(what, selector, found));
    }

    /** @param {string} home @param {string} what */
    function skipPainters(home, what) {
        console.log(`SKIP: ${what} — this engine refuses ${home}'s cssRules (file:// without --allow-file-access-from-files, or a cross-origin link)`);
    }

    // MARK: the door — one face for every suite: the pose lands in the page's own seat, the verdict is read from the mirror
    const DOOR = 'door';
    const DOOR_CARD = '.placeholder';
    const APP_NAME = 'openloop';
    const DOOR_HINT = 'Hermetic — no network.';
    const DOOR_CHIP_TITLE = 'Self-check — no polling';
    const THREW_PREFIX = 'The suite threw — '; // the settle, the viewport probe or a check — the opening is one suite
    /** @type {DoorState} */
    const RUNNING = Object.freeze({ key: 'running', pose: 'loading', title: 'Self-check', chipTitle: DOOR_CHIP_TITLE });
    // TODO(kit): rest the ring on pass — the stillness is the verdict; placeholder.css needs a resting state for its loading pose.
    /** @type {DoorState} */
    const PASSED = Object.freeze({ key: 'pass', pose: 'loading', title: 'All checks passed', chipTitle: DOOR_CHIP_TITLE });
    /** @type {DoorState} */
    const FAILED = Object.freeze({ key: 'fail', pose: 'fail', title: 'Self-check failed', chipTitle: DOOR_CHIP_TITLE });

    /** @param {DoorSpec} spec @returns {Promise<void>} */
    async function door(spec) {
        requireSlots(spec);
        paintDoor(spec, RUNNING);
        // TODO(ux): force one paint before the checks — measured trap: the gate's virtual clock yields two rAF frames per load, so nextPaint() here hangs every page
        try { await run(() => opening(spec), spec.stub); }
        catch (error) { paintDoor(spec, FAILED, `${THREW_PREFIX}${messageOf(error)}`); throw error; }
        settleDoor(spec);
    }

    /** @param {DoorSpec} spec */
    async function opening(spec) {
        await spec.settle?.();
        checkViewport();
        for (const check of spec.checks) await check();
    }

    /** @param {DoorSpec} spec */
    function requireSlots(spec) {
        if (!spec || typeof spec.seat !== 'string' || !spec.seat) throw new Error('door: seat is a selector string — the pose needs a place to land');
        if (typeof spec.rest !== 'function') throw new Error('door: rest(state) is required wiring — a page settles its own chrome, never the harness');
        if (typeof spec.stub !== 'function') throw new Error('door: stub() is the hermetic fetch factory — a suite that can reach the network is not a suite');
        if (spec.settle !== undefined && typeof spec.settle !== 'function') throw new Error('door: settle() is an optional one-shot mount — a non-function there is a typo, never a settle');
        requireChecks(spec.checks);
    }

    /** @param {CheckList} list */
    function requireChecks(list) {
        if (!Array.isArray(list)) throw new Error(`door: checks is the suite's list — read ${typeof list}`);
        const wound = list.findIndex(check => typeof check !== 'function');
        if (wound !== -1) throw new Error(`door: checks[${wound}] is not a function — a typo in the page's list, never a running suite`);
        if (list.length === 0) throw new Error('door: checks is empty — an empty suite proves nothing, never a green verdict');
    }

    /** @param {DoorSpec} spec @param {DoorState} state @param {string} [reason] */
    function paintDoor(spec, state, reason) {
        spec.rest(state);
        const seat = mustFind(document, spec.seat, DOOR);
        const html = poseOf(state, reason);
        console.assert(typeof html === 'string' && html !== '', 'door: the placeholder kit paints markup, never nothing');
        document.title = `${state.title} · ${APP_NAME}`;
        seat.innerHTML = html;
        mustFind(seat, DOOR_CARD, DOOR);
    }

    /** the state names its own pose; an absent reason paints no message (the kit's rule, not a second one here)
     * @param {DoorState} state @param {string} [reason] @returns {string} */
    function poseOf(state, reason) {
        console.assert(state.key !== 'fail' || typeof reason === 'string', 'door: the fail pose carries a reason');
        const cadence = `sanity · ${window.innerWidth}px · ${mode()}`;
        return kitAtPaint().html({ pose: state.pose, title: state.title, hints: [DOOR_HINT], cadence, msg: reason });
    }

    /** @param {string} what @returns {string} */
    function mirrorText(what) {
        const text = mustFind(document, `#${MIRROR_ID}`, what).textContent;
        if (text === null) throw new Error(`door: #${MIRROR_ID} carries no text — the mirror never wrote, so there is no verdict to read`);
        return text;
    }

    /** @param {DoorSpec} spec */
    function settleDoor(spec) {
        const verdict = verdictOf(mirrorText(DOOR));
        if (verdict.passed) { paintDoor(spec, PASSED); return; }
        paintDoor(spec, FAILED, verdict.reason);
    }

    /** workflow-log.html loads placeholder.js after sanity.js, so the kit is read at paint time, never at load
     * @returns {DoorKit} */
    function kitAtPaint() {
        const found = /** @type {Window & { OpenLoopPlaceholder?: DoorKit }} */ (/** @type {unknown} */ (window)).OpenLoopPlaceholder;
        if (!found) throw new Error('door: placeholder.js must load before the door paints — the pose is required wiring, not an optional skin');
        return found;
    }

    /** @param {unknown} error @returns {string} */
    function messageOf(error) { return error instanceof Error ? error.message : String(error); }

    const w = /** @type {Window & { OpenLoopSanity: SanityGlobal }} */ (/** @type {unknown} */ (window));
    w.OpenLoopSanity = {
        run, checkViewport, mode, MOBILE_BP: panel.MOBILE_BP, door, faceProps, mustFind,
        roomProbe, assertRoomSplit, assertCardReads, assertLightPinTwin,
        assertOnePainter,
        FACE_KEBABS, FACE_PROPS, ROOMS,
    };

    // MARK: sanity checks — flip ISOLATED_RUN_DOOR to true in DevTools, read the OK: lines, flip back; comment out, never delete
    // TODO(gate): run these on a BARE page (esc.js + placeholder.js + panel.js + sanity.js over <pre id="sanity" hidden>) — on a real page the suite writes the same #sanity mirror these probes read, so the two interleave. No gate runs them yet.
    const ISOLATED_RUN_DOOR = false;
    const DOOR_PROBE_ID = 'door-probe';
    const PROBE_PRE_PAINT = 'pre-paint';
    const VIEWPORT_OPENING = 'OK: viewport';
    const DOOR_TITLE_SLOT = '.placeholder-title';
    const DOOR_MSG_SLOT = '.placeholder-msg';
    const DOOR_POSE_PREFIX = 'placeholder--';
    const POSE_EXCERPT = 40;
    const TRAIL_GLUE = ' → ';
    const TRAIL_SETTLE_AT = 'settle@';
    const TRAIL_CHECK_AT = 'check@';
    const TRAIL_STUB = 'stub';
    /** @typedef {{ checks: unknown, wound: string }} BadList */
    /** @type {ReadonlyArray<BadList>} */
    const BAD_LISTS = [
        { checks: 'nope', wound: "checks is the suite's list" },
        { checks: [() => {}, 'nope'], wound: 'checks[1] is not a function' },
        { checks: [], wound: 'checks is empty' },
    ];
    /** @type {string[]} */ const RED_CASES = [];
    /** @typedef {{ states: string[], seen: string[] }} RestLog */
    /** @typedef {(cond: boolean, msg: string) => void} OkFn */

    /** @returns {HTMLElement} */
    function probeSeat() {
        const seat = document.createElement('div');
        seat.id = DOOR_PROBE_ID;
        seat.textContent = PROBE_PRE_PAINT;
        document.body.appendChild(seat);
        return seat;
    }

    /** @returns {RestLog} */
    function emptyLog() { return { states: [], seen: [] }; }

    /** @param {HTMLElement} seat @param {RestLog} log @param {CheckList} checks @param {() => void | Promise<void>} [settle] @returns {DoorSpec} */
    function probeSpec(seat, log, checks, settle) {
        return {
            seat: `#${seat.id}`, checks, settle,
            stub: () => /** @type {typeof fetch} */ (/** @type {unknown} */ (() => Promise.resolve({ ok: true }))),
            rest: state => { log.states.push(state.key); log.seen.push(seat.innerHTML); },
        };
    }

    /** @param {string} name @param {(seat: HTMLElement, ok: OkFn) => void | Promise<void>} body */
    async function probe(name, body) {
        const seat = probeSeat();
        /** @type {string[]} */ const fails = [];
        try {
            await body(seat, assertInto(fails));
            if (fails.length > 0) red(name, `${fails.length} assert(s) above`); else console.log(`OK: door ${name}`);
        } catch (error) { red(name, messageOf(error)); }
        finally { seat.remove(); }
    }

    /** @param {string[]} fails @returns {OkFn} */
    function assertInto(fails) { return (cond, msg) => { if (!cond) fails.push(msg); console.assert(cond, msg); }; }

    /** @param {string} name @param {string} why */
    function red(name, why) { RED_CASES.push(name); console.assert(false, `FAIL door ${name} — ${why}`); }

    /** @param {HTMLElement} seat @returns {Element} */
    function cardOf(seat) { return mustFind(seat, DOOR_CARD, DOOR_PROBE_ID); }

    /** @param {HTMLElement} seat @param {string} slot @returns {string} */
    function textOf(seat, slot) {
        const text = mustFind(seat, slot, DOOR_PROBE_ID).textContent;
        if (text === null) throw new Error(`door: ${slot} carries no text — the pose painted nothing to read`);
        return text;
    }

    /** @param {Element} card @param {DoorPose['pose']} pose @returns {boolean} */
    function wears(card, pose) { return card.classList.contains(`${DOOR_POSE_PREFIX}${pose}`); }

    /** @param {() => void | Promise<void>} body @returns {Promise<string>} */
    async function rejected(body) { try { await body(); return ''; } catch (error) { return messageOf(error); } }

    /** @param {OkFn} ok @param {string} last */
    function assertMirrorEnds(ok, last) {
        const mirror = mustFind(document, `#${MIRROR_ID}`, DOOR_PROBE_ID), text = mirrorText(DOOR_PROBE_ID);
        ok(getComputedStyle(mirror).display === 'none', 'door: the mirror stays hidden — the transcript belongs to the gate, the pose to the human');
        ok(text.endsWith(last), `door: the mirror ends on '${last}' — read '${text}'`);
    }

    /** @param {OkFn} ok */
    function assertMirrorOpensAtViewport(ok) {
        const text = mirrorText(DOOR_PROBE_ID);
        ok(text.startsWith(VIEWPORT_OPENING), `door: the viewport line opens the mirror — the gate reads its first line as the banner (read '${text.split('\n')[0]}')`);
    }

    /** @param {HTMLElement} seat @param {OkFn} ok */
    function assertPassed(seat, ok) {
        ok(wears(cardOf(seat), PASSED.pose) && textOf(seat, DOOR_TITLE_SLOT) === PASSED.title,
            `door pass: the pass pose paints '${PASSED.title}' — read '${textOf(seat, DOOR_TITLE_SLOT)}'`);
        ok(document.title === `${PASSED.title} · ${APP_NAME}`, `door pass: the tab title reads the verdict — got '${document.title}'`);
        assertMirrorOpensAtViewport(ok);
    }

    /** @param {OkFn} ok @param {() => void | Promise<void>} body @param {string} needle @param {string} claim */
    async function assertNamed(ok, body, needle, claim) {
        const thrown = await rejected(body);
        ok(thrown.includes(needle), `${claim} — got '${thrown}'`);
    }

    /** @param {OkFn} ok @param {DoorSpec} spec @param {ReadonlyArray<BadList>} cases */
    async function assertEachNamed(ok, spec, cases) {
        for (const { checks, wound } of cases) await assertNamed(ok, () => door({ ...spec, checks: /** @type {CheckList} */ (checks) }), wound, 'door list: the wound is named');
    }

    /** @param {OkFn} ok @param {HTMLElement} seat @param {string} thrown @param {string} wound */
    function assertThrew(ok, seat, thrown, wound) {
        ok(thrown.includes(wound), `door: the door rethrows the wound verbatim — got '${thrown}'`);
        ok(wears(cardOf(seat), FAILED.pose) && textOf(seat, DOOR_MSG_SLOT) === `${THREW_PREFIX}${wound}`,
            `door: the fail pose carries the thrown message — read '${textOf(seat, DOOR_MSG_SLOT)}'`);
        const verdict = verdictOf(mirrorText(DOOR_PROBE_ID));
        ok(!verdict.passed && verdict.reason === NO_VERDICT, 'door: a throw on the way leaves no verdict line — it reads NO_VERDICT, never a false green');
    }

    async function checkPass() {
        await probe('pass', async (seat, ok) => {
            const log = emptyLog();
            await door(probeSpec(seat, log, [() => {}]));
            assertPassed(seat, ok);
            ok(log.states.join() === `${RUNNING.key},${PASSED.key}`, `door pass: rest settles running then pass — got '${log.states.join()}'`);
            assertMirrorEnds(ok, PASS_VERDICT);
        });
    }

    async function checkFail() {
        await probe('fail', async (seat, ok) => {
            await door(probeSpec(seat, emptyLog(), [() => console.assert(false, 'probe wound')]));
            ok(wears(cardOf(seat), FAILED.pose) && textOf(seat, DOOR_TITLE_SLOT) === FAILED.title,
                `door fail: a red mirror paints '${FAILED.title}' — read '${textOf(seat, DOOR_TITLE_SLOT)}'`);
            ok(textOf(seat, DOOR_MSG_SLOT) === `${FAIL_PREFIX}probe wound`,
                `door fail: the msg is the mirror's own FAIL line, verbatim — read '${textOf(seat, DOOR_MSG_SLOT)}'`);
            assertMirrorEnds(ok, FAIL_VERDICT);
        });
    }

    async function checkThrow() {
        await probe('throw', async (seat, ok) => {
            const thrown = await rejected(() => door(probeSpec(seat, emptyLog(), [() => { throw new Error('probe throw'); }])));
            assertThrew(ok, seat, thrown, 'probe throw');
        });
    }

    async function checkSlots() {
        await probe('slots', async (seat, ok) => {
            const spec = probeSpec(seat, emptyLog(), [() => {}]);
            await assertNamed(ok, () => door(/** @type {any} */ ({})), 'seat is a selector', 'door slots: an empty spec names the missing seat');
            await assertNamed(ok, () => door({ ...spec, seat: '#nope' }), '#nope', 'door slots: a missing seat names its selector');
            await assertNamed(ok, () => door({ ...spec, rest: /** @type {any} */ (undefined) }), 'rest(state)', 'door slots: a missing rest is named');
            await assertNamed(ok, () => door({ ...spec, settle: /** @type {any} */ ('nope') }), 'settle()', 'door slots: a bad settle is named');
            ok(seat.innerHTML === PROBE_PRE_PAINT, 'door slots: nothing is painted before the throw');
        });
    }

    async function checkOrder() {
        await probe('order', async (seat, ok) => {
            const log = emptyLog();
            await door(probeSpec(seat, log, [() => {}]));
            ok(log.seen[0] === PROBE_PRE_PAINT, `door order: the first rest ran before the first pose — read '${log.seen[0]}'`);
            ok(log.states[1] === PASSED.key && !log.seen[1].includes(PASSED.title),
                `door order: the second rest ran before the pass pose landed — read '${log.seen[1].slice(0, POSE_EXCERPT)}'`);
        });
    }

    async function checkList() {
        await probe('list', async (seat, ok) => {
            await assertEachNamed(ok, probeSpec(seat, emptyLog(), [() => {}]), BAD_LISTS);
            ok(seat.innerHTML === PROBE_PRE_PAINT, 'door list: a list that cannot run never earns a running pose — the seat is untouched');
        });
    }

    /** @param {OkFn} ok @param {string[]} trail */
    function assertSettleTrail(ok, trail) {
        const expected = [`${TRAIL_SETTLE_AT}${RUNNING.key}+${RUNNING.title}`, TRAIL_STUB, `${TRAIL_CHECK_AT}${RUNNING.key}`].join(TRAIL_GLUE);
        ok(trail.join(TRAIL_GLUE) === expected,
            `door settle: once, after the running pose, before the first check, under the stub — read '${trail.join(TRAIL_GLUE)}'`);
    }

    async function checkSettle() {
        await probe('settle', async (seat, ok) => {
            const log = emptyLog(), realFetch = window.fetch;
            /** @type {string[]} */ const trail = [];
            const settle = () => { trail.push(`${TRAIL_SETTLE_AT}${log.states.join()}+${textOf(seat, DOOR_TITLE_SLOT)}`, window.fetch === realFetch ? 'live fetch' : TRAIL_STUB); };
            await door(probeSpec(seat, log, [() => { trail.push(`${TRAIL_CHECK_AT}${log.states.join()}`); }], settle));
            assertSettleTrail(ok, trail);
            assertMirrorOpensAtViewport(ok);
        });
    }

    async function checkSettleThrow() {
        await probe('settle-throw', async (seat, ok) => {
            const thrown = await rejected(() => door(probeSpec(seat, emptyLog(), [() => {}], () => { throw new Error('probe settle throw'); })));
            assertThrew(ok, seat, thrown, 'probe settle throw');
        });
    }

    async function checkSettleAssert() {
        await probe('settle-assert', async (seat, ok) => {
            await door(probeSpec(seat, emptyLog(), [() => {}], () => console.assert(false, 'probe settle wound')));
            ok(mirrorText(DOOR_PROBE_ID).split('\n')[0] === `${FAIL_PREFIX}probe settle wound`,
                `door settle-assert: an assert inside settle reaches the sink — read '${mirrorText(DOOR_PROBE_ID).split('\n')[0]}'`);
            ok(textOf(seat, DOOR_MSG_SLOT) === `${FAIL_PREFIX}probe settle wound`,
                `door settle-assert: and the fail pose carries that line, verbatim — read '${textOf(seat, DOOR_MSG_SLOT)}'`);
            assertMirrorEnds(ok, FAIL_VERDICT);
        });
    }

    /** @typedef {{ block: HTMLElement, style: HTMLStyleElement, adopted: CSSStyleSheet }} LivePainters */
    const PROBE_BLOCK = 'painter-probe';
    const PROBE_SELECTOR = `.${PROBE_BLOCK}`;
    const PROBE_SHEET_ID = `${PROBE_BLOCK}-sheet`;
    const PROBE_PAINTER_RULES = 8;
    const PROBE_INLINE_GAP = '4px';

    /** @returns {HTMLStyleElement} */
    function probeSheet() {
        const style = document.createElement('style');
        style.id = PROBE_SHEET_ID;
        style.textContent = `
            ${PROBE_SELECTOR} { column-gap: 1px }
            .zzz, ${PROBE_SELECTOR} { color: blue }
            :is(.zzz, ${PROBE_SELECTOR}) { line-height: 2 }
            @media (min-width: 1px) { ${PROBE_SELECTOR} { gap: 2px } }
            body { & ${PROBE_SELECTOR} { gap: 5px } }
            ${PROBE_SELECTOR} { &${PROBE_SELECTOR} { gap: 6px } & > * { z-index: 1 } }
            ${PROBE_SELECTOR} > * { white-space: nowrap }
            ${PROBE_SELECTOR}::after { content: '' }
            ${PROBE_SELECTOR}:hover { color: red }
            :not(${PROBE_SELECTOR}), div { outline: 0 }
        `;
        document.head.appendChild(style);
        return style;
    }

    /** @returns {LivePainters} */
    function probePainters() {
        const block = document.createElement('div');
        block.className = PROBE_BLOCK;
        const adopted = new CSSStyleSheet();
        adopted.replaceSync(`${PROBE_SELECTOR} { gap: 3px }`);
        document.body.appendChild(block);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, adopted];
        return { block, style: probeSheet(), adopted };
    }

    /** @param {LivePainters} live */
    function retirePainters(live) {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== live.adopted);
        live.style.remove();
        live.block.removeAttribute('style');
        live.block.remove();
    }

    /** @param {LivePainters} live @param {OkFn} ok */
    function assertLivePainters(live, ok) {
        const found = painters(live.block, PROBE_SELECTOR);
        ok(found.sources.join('|') === `#${PROBE_SHEET_ID}|${ADOPTED_SHEET}`, `painters: the page sheet and the constructed sheet are both named — read '${found.sources.join(', ')}'`);
        ok(found.rules === PROBE_PAINTER_RULES, `painters: ${PROBE_PAINTER_RULES} rules paint the probe — the page sheet's seven (bare, a comma part, an :is() part, under @media, nested under body, the wrapper and its nested &) plus the constructed sheet's one; > *, ::after, :hover, the nested > * and a \`div\` part beside a :not() paint nothing — read ${found.rules}`);
        live.block.style.columnGap = PROBE_INLINE_GAP;
        ok(painters(live.block, PROBE_SELECTOR).sources.includes(STYLE_ATTRIBUTE), 'painters: a style="" write on the block is a source of its own');
    }

    async function checkPainters() {
        await probe('painters', async (_seat, ok) => {
            const live = probePainters();
            try { assertLivePainters(live, ok); } finally { retirePainters(live); }
            const left = painters(live.block, PROBE_SELECTOR).sources;
            ok(left.length === 0, `painters: the retired sources are gone — read '${left.join(', ')}'`);
        });
    }

    /** @type {ReadonlyArray<() => Promise<void>>} */
    const DOOR_CHECKS = [checkPass, checkFail, checkThrow, checkSlots, checkOrder, checkList, checkSettle, checkSettleThrow, checkSettleAssert, checkPainters];

    async function runDoorChecks() {
        for (const check of DOOR_CHECKS) await check();
        console.log(RED_CASES.length === 0 ? 'All sanity door checks passed.' : `FAIL door: ${RED_CASES.length} red case(s) — ${RED_CASES.join(', ')}`);
    }

    if (ISOLATED_RUN_DOOR) runDoorChecks();
})();
