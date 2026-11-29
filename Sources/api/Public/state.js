(function () {
    'use strict';

    /** @typedef {Pick<Storage, 'getItem' | 'setItem'>} Store */
    /** @typedef {Record<string, unknown>} State */
    /** @typedef {{ read: () => State, patch: (partial: State) => void, stub: () => Store }} StateKit */

    const KEY = 'openloop-state';
    /** @type {State} */
    const DEFAULTS = {};
    /** @type {Store | undefined} */
    let stubbed;

    /** @returns {Store} */
    function backend() { return stubbed ?? window.localStorage; }

    /** @returns {State} */
    function read() { return { ...DEFAULTS, ...recordOf(storedText()) }; }

    /** @returns {string | null} */
    function storedText() {
        try { return backend().getItem(KEY); }
        catch { warn('no store answers'); return null; }
    }

    /** @param {State} partial */
    function patch(partial) {
        console.assert(isRecord(partial), 'state: patch() takes a record — a stray value would spread into the model');
        const text = JSON.stringify({ ...read(), ...partial });
        try { backend().setItem(KEY, text); }
        catch { warn('the store refused the write'); }
    }

    /** @returns {Store} */
    function stub() {
        /** @type {Map<string, string>} */ const data = new Map();
        stubbed = { getItem: key => textOf(data, key), setItem: (key, value) => data.set(key, value) };
        return stubbed;
    }

    /** @param {Map<string, string>} data @param {string} key @returns {string | null} */
    function textOf(data, key) {
        const text = data.get(key);
        console.assert(text === undefined || typeof text === 'string', 'state: the stub answers text, like Storage — a stray value would reach the parse');
        return text ?? null;
    }

    /** @param {string | null} text @returns {State} */
    function recordOf(text) {
        if (text === null) return {};
        const parsed = parsedOf(text);
        if (isRecord(parsed)) return parsed;
        warn(parsed === undefined ? 'the stored record is not JSON' : 'the stored record is not a record');
        return {};
    }

    /** @param {string} text @returns {unknown} */
    function parsedOf(text) {
        try { return JSON.parse(text); }
        catch { return undefined; }
    }

    /** @param {unknown} value @returns {value is State} */
    function isRecord(value) { return typeof value === 'object' && value !== null && !Array.isArray(value); }

    /** @param {string} cause */
    function warn(cause) { console.warn(`state: ${cause}`); }

    const w = /** @type {Window & { OpenLoopState: StateKit }} */ (/** @type {unknown} */ (window));
    w.OpenLoopState = { read, patch, stub };

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    const ISOLATED_RUN = false;

    const VIEW = 'view';
    const LANE = 'lane';
    const HERMETIC = 'x';
    const RESTORED_VIEW = 'ideas';
    const STORED_MODEL = `{"${VIEW}":"${RESTORED_VIEW}","${LANE}":{"a":1}}`;
    /** @type {string[]} */
    const GARBAGE_TEXTS = ['{not json', '"text"', '3', 'null', '[]'];

    /** @template T @param {() => T} body @returns {{ answer: T, warns: number }} */
    function warnsDuring(body) {
        const real = console.warn; let warns = 0;
        console.warn = () => { warns += 1; };
        try { return { answer: body(), warns }; } finally { console.warn = real; }
    }

    function checkTheStubIsHermetic() {
        const before = window.localStorage.getItem(KEY);
        const store = stub();
        patch({ view: HERMETIC });
        console.assert(window.localStorage.getItem(KEY) === before, 'state: a stubbed kit never touches the page store');
        console.assert(read().view === HERMETIC, `state: the stub answers what was patched — read '${String(read().view)}'`);
        console.assert(store.getItem(KEY) === `{"view":"${HERMETIC}"}`, `state: the stub hands back raw text to seed through — read '${String(store.getItem(KEY))}'`);
        console.log('OK: checkTheStubIsHermetic');
    }

    function checkPatchKeepsWhatItDidNotWrite() {
        stub();
        patch({ view: HERMETIC });
        patch({ [LANE]: 3 });
        const model = read();
        console.assert(model.view === HERMETIC && model.lane === 3, `state: a patch merges, never replaces — read '${JSON.stringify(model)}'`);
        console.log('OK: checkPatchKeepsWhatItDidNotWrite');
    }

    function checkGarbageAnswersTheDefaults() {
        const store = stub();
        GARBAGE_TEXTS.forEach(text => assertGarbageAnswers(store, text));
        console.log('OK: checkGarbageAnswersTheDefaults');
    }

    /** @param {Store} store @param {string} text */
    function assertGarbageAnswers(store, text) {
        store.setItem(KEY, text);
        const { answer, warns } = warnsDuring(() => read());
        console.assert(JSON.stringify(answer) === JSON.stringify(DEFAULTS) && warns === 1,
            `state: '${text}' answers the defaults under one warn — read '${JSON.stringify(answer)}', ${warns} warn(s)`);
    }

    function checkABlockedStoreAnswersTheDefaults() {
        const store = stub();
        store.getItem = () => { throw new Error('blocked'); };
        const { answer, warns } = warnsDuring(() => read());
        console.assert(JSON.stringify(answer) === JSON.stringify(DEFAULTS) && warns === 1,
            `state: a store that refuses reads answers the defaults — read '${JSON.stringify(answer)}', ${warns} warn(s)`);
        console.log('OK: checkABlockedStoreAnswersTheDefaults');
    }

    function checkARefusedWriteNeverThrows() {
        const store = stub();
        store.setItem = () => { throw new Error('quota'); };
        const { warns } = warnsDuring(() => patch({ view: HERMETIC }));
        console.assert(warns === 1, `state: a refused write returns under one warn — read ${warns} warn(s)`);
        console.log('OK: checkARefusedWriteNeverThrows');
    }

    function checkReadHandsBackACopy() {
        const store = stub();
        store.setItem(KEY, STORED_MODEL);
        const first = read();
        first.view = HERMETIC;
        /** @type {{ a: number }} */ (first.lane).a = 2;
        const again = read();
        console.assert(again.view === RESTORED_VIEW && /** @type {{ a: number }} */ (again.lane).a === 1,
            `state: read() hands back a copy — read '${JSON.stringify(again)}'`);
        console.log('OK: checkReadHandsBackACopy');
    }

    function runSanityChecks() {
        checkTheStubIsHermetic();
        checkPatchKeepsWhatItDidNotWrite();
        checkGarbageAnswersTheDefaults();
        checkABlockedStoreAnswersTheDefaults();
        checkARefusedWriteNeverThrows();
        checkReadHandsBackACopy();
        console.log('All state sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
