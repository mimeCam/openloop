(function () {
    'use strict';

    /** @typedef {() => (void | Promise<void>)} CheckList */
    /** @typedef {{ isMobileWidth: () => boolean, MOBILE_BP: number }} PanelKit */
    /** @typedef {{ selectorText?: string, style?: CSSStyleDeclaration | null }} SheetRule */
    /** @typedef {'phone' | 'desktop'} WidthMode */
    /** @typedef {{ passed: true } | { passed: false, reason: string }} Verdict */
    /** @typedef {'light' | 'dark'} Room */
    /** @typedef {Record<string, string>} Readings */
    /** @typedef {{ canvas: string, nodes: Readings[] }} RoomFace */
    /** @typedef {Record<Room, RoomFace>} RoomFaces */
    /** @typedef {{ run: typeof run, verdictOf: typeof verdictOf, checkViewport: typeof checkViewport, mode: typeof mode, faceProps: typeof faceProps, mustFind: typeof mustFind, roomProbe: typeof roomProbe, assertRoomSplit: typeof assertRoomSplit, assertCardReads: typeof assertCardReads, assertLightPinTwin: typeof assertLightPinTwin, FACE_KEBABS: string[], FACE_PROPS: string[], ROOMS: Room[] }} SanityGlobal */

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
        'color', 'font-size', 'font-weight', 'line-height', 'column-gap', 'box-shadow'];
    // kebab is what a stylesheet declares, camel is what getComputedStyle returns — one list, derived, never two
    const FACE_PROPS = FACE_KEBABS.map(kebab => kebab.replace(/-([a-z])/g, (_, c) => c.toUpperCase()));
    // CSSOM never expands a shorthand for getPropertyValue — a sheet may declare either spelling
    const FACE_SHORTHANDS = ['background', 'border', 'border-top', 'border-color', 'border-width',
        'border-style', 'padding', 'font', 'gap'];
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

    /** @param {CheckList} checks @param {() => typeof fetch} makeStub */
    async function run(checks, makeStub) {
        if (typeof makeStub !== 'function') throw new Error('sanity: run(checks, makeStub) — the hermetic fetch stub is required wiring, not an optional skin');
        const realFetch = window.fetch;
        const stub = makeStub();
        if (stub === realFetch) throw new Error('sanity: the fetch stub is the real fetch — a suite that can reach the network is not a suite');
        window.fetch = stub;
        try { await mirror(checks); } finally { window.fetch = realFetch; }
    }

    /** @param {CheckList} checks */
    function mirror(checks) {
        const sink = makeSink();
        return Promise.resolve().then(() => checks()).then(sink.verdict).finally(sink.done);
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

    /** @param {RoomFaces} faces @param {string[]} ink */
    function assertRoomSplit(faces, ink) {
        const light = faces[LIGHT].nodes, dark = faces[DARK].nodes;
        const answered = light.length > BARE_KIT && dark.length > BARE_KIT;
        console.assert(answered, `cell rooms: the probe answered a bare kit per room — got ${light.length}/${dark.length} node(s)`);
        if (!answered) return;
        const inLight = light[BARE_KIT], inDark = dark[BARE_KIT];
        const flat = Object.keys(inLight).filter(prop => inLight[prop] === inDark[prop]);
        const moved = Object.keys(inLight).filter(prop => inLight[prop] !== inDark[prop] && !ink.includes(prop));
        console.assert(ink.length > 0, 'cell rooms: the ink list is empty — nothing would be asked to re-ink');
        console.assert(ink.every(prop => prop in inLight), `cell rooms: the ink list names a prop the probe never read — ${ink.filter(prop => !(prop in inLight)).join(', ')}`);
        console.assert(ink.every(prop => !flat.includes(prop)), `cell rooms: the dark room does not re-ink ${ink.filter(prop => flat.includes(prop)).join(', ')} — light ink on a dark ground`);
        console.assert(moved.length === 0, `cell rooms: geometry moved between rooms — ${moved.join(', ')}`);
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

    /** @param {string} kitClass @param {string[]} props */
    function assertLightPinTwin(kitClass, props) {
        const pinned = kitFaceIn(roomClass(LIGHT), kitClass, props), page = kitFaceIn(NO_ROOM, kitClass, props);
        const drift = props.filter(prop => pinned[prop].trim() !== page[prop].trim());
        console.assert(drift.length === 0, `cell rooms: the .room-light pin is the page :root's twin — differs on ${drift.join(', ')}`);
    }

    const w = /** @type {Window & { OpenLoopSanity: SanityGlobal }} */ (/** @type {unknown} */ (window));
    w.OpenLoopSanity = {
        run, verdictOf, checkViewport, mode, faceProps, mustFind,
        roomProbe, assertRoomSplit, assertCardReads, assertLightPinTwin,
        FACE_KEBABS, FACE_PROPS, ROOMS,
    };
})();
