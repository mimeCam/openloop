(function () {
    'use strict';

    /** @typedef {() => (void | Promise<void>)} CheckList */
    /** @typedef {{ isMobileWidth: () => boolean, MOBILE_BP: number }} PanelKit */
    /** @typedef {{ selectorText?: string, style?: CSSStyleDeclaration | null }} SheetRule */
    /** @typedef {{ run: typeof run, checkViewport: typeof checkViewport, mode: typeof mode, faceProps: typeof faceProps, mustFind: typeof mustFind, FACE_KEBABS: string[], FACE_PROPS: string[] }} SanityGlobal */

    const MIRROR_ID = 'sanity';
    const FAIL_PREFIX = 'FAIL ';
    const PASS_VERDICT = 'All sanity checks passed.';
    const FAIL_VERDICT = 'FAIL sanity: a check above failed — the suite is red';
    const PHONE = 'phone';
    const DESKTOP = 'desktop';
    const RADIUS = 'border-radius';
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

    /** @returns {string} */
    function mode() { return panel.isMobileWidth() ? PHONE : DESKTOP; }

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

    const w = /** @type {Window & { OpenLoopSanity: SanityGlobal }} */ (/** @type {unknown} */ (window));
    w.OpenLoopSanity = { run, checkViewport, mode, faceProps, mustFind, FACE_KEBABS, FACE_PROPS };
})();
