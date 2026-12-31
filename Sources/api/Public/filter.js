(function () {
    'use strict';

    const ISOLATED_RUN = false;

    // JSDoc tags are load-bearing: tsc --strict --checkJs (./_check_js.sh) consumes them; countdown.js is the reference.
    /** @typedef {{ isOpen: (row: HTMLElement) => boolean, setOpen: (row: HTMLElement, open: boolean) => void, mount: (scope: ParentNode) => void }} HeaderKit */
    /** @typedef {{ isMobileWidth: () => boolean }} PanelKit */
    /** @typedef {{ input: HTMLInputElement, row: HTMLElement, onQuery: (q: string) => void, scope?: EventTarget, parks?: boolean }} Deck */
    /** @typedef {{ arm: () => void, focusOpen: () => void, clear: () => void }} DeckHandle */
    /** @typedef {{ tokens: typeof tokens, matches: typeof matches, arm: typeof arm, isSettledPose: typeof isSettledPose, mount: typeof mount, runSanityChecks: typeof runSanityChecks }} FilterGlobal */

    const WRAP_SELECTOR = '.filter-wrap';
    const X_SELECTOR = '.filter-x';
    const ARMED_CLASS = 'armed';
    const ROW_EVENT = 'openloop:hdr-ext';
    const KEYDOWN_EVENT = 'keydown';
    const INPUT_EVENT = 'input';
    const CLICK_EVENT = 'click';
    const ESCAPE_KEY = 'Escape';
    const SLASH_KEY = '/';
    const TYPING_SURFACE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
    const VISIBILITY_VISIBLE = 'visible';
    const SETTLED_OPACITY = 1;
    const SETTLE_WATCH_MAX_FRAMES = 120;
    const WHITESPACE = /\s+/;

    const w = /** @type {Window & { OpenLoopHeader?: HeaderKit, OpenLoopPanel?: PanelKit, OpenLoopFilter?: FilterGlobal }} */ (/** @type {unknown} */ (window));
    const headerKit = /** @type {HeaderKit} */ (w.OpenLoopHeader);
    if (!headerKit || typeof headerKit.isOpen !== 'function' || typeof headerKit.setOpen !== 'function' || typeof headerKit.mount !== 'function') {
        throw new Error('filter: header.js must load first — the extension row\'s open pose is required wiring, not an optional skin');
    }
    const panelKit = /** @type {PanelKit} */ (w.OpenLoopPanel);
    if (!panelKit || typeof panelKit.isMobileWidth !== 'function') {
        throw new Error('filter: panel.js must load first — the width mode is required wiring, not an optional skin');
    }

    // MARK: the query grammar — multi-word AND over a lowercased haystack
    /** @param {string} q @returns {string[]} */
    function tokens(q) {
        console.assert(typeof q === 'string', 'filter: tokens takes the raw input string');
        return q.trim().toLowerCase().split(WHITESPACE).filter(Boolean);
    }

    /** @param {string} hay @param {string[]} words @returns {boolean} */
    function matches(hay, words) {
        console.assert(typeof hay === 'string' && Array.isArray(words), 'filter: matches takes a haystack string and a token array');
        if (words.length === 0) return true;
        const low = hay.toLowerCase();
        return words.every(word => low.includes(word));
    }

    // MARK: the armed pose — the ✕ shows, the / hint hides
    /** @param {HTMLInputElement} input */
    function arm(input) {
        console.assert(input instanceof HTMLInputElement, 'filter: arm takes the deck\'s <input>');
        const wrap = input.closest(WRAP_SELECTOR);
        if (!(wrap instanceof HTMLElement)) throw new Error('filter: the input is detached from .filter-wrap — the deck owns the wrap');
        wrap.classList.toggle(ARMED_CLASS, input.value !== '');
    }

    /** @param {HTMLInputElement} input @returns {HTMLElement} */
    function xSeatOf(input) {
        const wrap = input.closest(WRAP_SELECTOR);
        const x = wrap instanceof HTMLElement ? wrap.querySelector(X_SELECTOR) : null;
        if (!(x instanceof HTMLElement)) throw new Error(`filter: ${X_SELECTOR} is missing beside the input — the deck's clear seat is required wiring`);
        return x;
    }

    // MARK: the wiring — one mount per deck
    /** @type {WeakSet<HTMLInputElement>} */
    const mounted = new WeakSet();

    /** @param {Deck} deck @returns {DeckHandle} */
    function mount(deck) {
        const { input, row, scope = document } = deck;
        if (!(input instanceof HTMLInputElement) || !input.isConnected) throw new Error('filter: mount() takes a connected <input> — the deck is markup before it is behaviour');
        if (!(row instanceof HTMLElement) || !row.isConnected) throw new Error('filter: mount() takes the connected .hdr-ext row — the deck\'s sheet is required wiring');
        if (typeof deck.onQuery !== 'function') throw new Error('filter: mount() takes onQuery — the page owns the query\'s effect');
        if (!(scope instanceof EventTarget)) throw new Error('filter: mount() takes the / shortcut\'s ear as an EventTarget — the deck names its scope');
        if (mounted.has(input)) throw new Error('filter: mount() binds a deck once — a second mount answers each keystroke twice');
        mounted.add(input);
        const x = xSeatOf(input);
        input.addEventListener(INPUT_EVENT, () => { deck.onQuery(input.value); arm(input); });
        input.addEventListener(KEYDOWN_EVENT, event => onDeckKey(deck, event, x));
        x.addEventListener(CLICK_EVENT, () => clearDeck(deck, x));
        scope.addEventListener(KEYDOWN_EVENT, event => onGlobalKey(deck, /** @type {KeyboardEvent} */ (event)));
        row.addEventListener(ROW_EVENT, event => onRowPose(deck, event, x));
        arm(input);
        return Object.freeze({ arm: () => arm(input), focusOpen: () => focusOpen(row, input), clear: () => clearDeck(deck, x) });
    }

    /** @param {Deck} deck @param {KeyboardEvent} event @param {HTMLElement} x */
    function onDeckKey(deck, event, x) {
        if (event.key !== ESCAPE_KEY) return;
        event.preventDefault();
        if (deck.input.value) clearQuery(deck, x);
        else if (headerKit.isOpen(deck.row)) headerKit.setOpen(deck.row, false);
        else deck.input.blur();
    }

    /** the words leave the deck and the page hears it — focus is the caller's @param {Deck} deck @param {HTMLElement} x */
    function clearQuery(deck, x) {
        deck.input.value = '';
        arm(deck.input);
        if (document.activeElement === x) x.blur();
        deck.onQuery('');
    }

    /** @param {Deck} deck @param {HTMLElement} x */
    function clearDeck(deck, x) {
        clearQuery(deck, x);
        deck.input.focus();
    }

    /** @param {Event} event @returns {boolean} */
    function poseOf(event) {
        const open = /** @type {{ open?: unknown }} */ (event instanceof CustomEvent ? event.detail : undefined)?.open;
        if (typeof open !== 'boolean') throw new Error('filter: the header kit must answer one boolean pose — the extension row contract');
        return open;
    }

    /** @param {Deck} deck @param {Event} event @param {HTMLElement} x */
    function onRowPose(deck, event, x) {
        if (poseOf(event)) focusOpen(deck.row, deck.input);
        else if (deck.parks === true) parkThroughRow(deck, x);
        else clearQuery(deck, x);
    }

    /** @param {Deck} deck @param {HTMLElement} x */
    function parkThroughRow(deck, x) {
        if (document.activeElement === x) x.blur();
        deck.input.blur(); // a hidden field must not keep the keyboard
    }

    // MARK: the / shortcut — outside a typing surface, never with a modifier
    /** @param {KeyboardEvent} event @returns {boolean} */
    function asksForFilter(event) {
        const modified = event.metaKey || event.ctrlKey || event.altKey;
        return event.key === SLASH_KEY && !modified && !typingSurfaceHasFocus();
    }

    /** @returns {boolean} */
    function typingSurfaceHasFocus() {
        const active = document.activeElement;
        return active !== null && TYPING_SURFACE_TAGS.has(active.tagName);
    }

    /** @param {Deck} deck @param {KeyboardEvent} event */
    function onGlobalKey(deck, event) {
        if (!asksForFilter(event)) return;
        if (!deck.input.isConnected || deck.input.disabled) return;
        event.preventDefault();
        headerKit.setOpen(deck.row, true); // the open-side focus owns focus and select — a sync focus here re-creates the defect
    }

    // MARK: the open-side focus — the docked pose focuses now, the phone sheet the frame after it settles visible
    /** @param {HTMLElement} row @param {HTMLInputElement} input */
    function focusOpen(row, input) {
        console.assert(row instanceof HTMLElement && input instanceof HTMLInputElement, 'filter: focusOpen takes the row element and the input');
        if (panelKit.isMobileWidth()) focusWhenSettled(row, input);
        else input.focus();
    }

    /** @param {HTMLElement} row @param {HTMLInputElement} input @param {number} [framesElapsed=0] */
    function focusWhenSettled(row, input, framesElapsed = 0) {
        console.assert(row instanceof HTMLElement && Number.isInteger(framesElapsed) && framesElapsed >= 0,
            'filter: focusWhenSettled takes a row element and a non-negative frame count');
        if (!row.isConnected || !headerKit.isOpen(row)) return;
        if (!settled(row)) {
            if (framesElapsed >= SETTLE_WATCH_MAX_FRAMES) {
                console.assert(false, `filter: the sheet never settled within ${SETTLE_WATCH_MAX_FRAMES} frames — the phone handoff must not spin rAF forever`);
                return;
            }
            requestAnimationFrame(() => focusWhenSettled(row, input, framesElapsed + 1));
            return;
        }
        requestAnimationFrame(() => focusGuarded(row, input));
    }

    /** @param {{ visibility: string, opacity: number }} pose @returns {boolean} */
    function isSettledPose({ visibility, opacity }) {
        console.assert(typeof visibility === 'string' && Number.isFinite(opacity), 'filter: isSettledPose reads { visibility, opacity }');
        return visibility === VISIBILITY_VISIBLE && opacity === SETTLED_OPACITY;
    }

    /** @param {HTMLElement} row @returns {boolean} */
    function settled(row) {
        const pose = getComputedStyle(row);
        return isSettledPose({ visibility: pose.visibility, opacity: parseFloat(pose.opacity) });
    }

    /** @param {HTMLElement} row @param {HTMLInputElement} input */
    function focusGuarded(row, input) {
        if (!headerKit.isOpen(row)) return;
        if (input.disabled) return;
        input.focus();
        input.select(); // the reader's first keystroke replaces a stale query, not a caret over it
    }

    w.OpenLoopFilter = Object.freeze({ tokens, matches, arm, isSettledPose, mount, runSanityChecks });

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    const PROBE_ROW_ID = 'filter-probe-row';
    const DECK_HTML = `<button data-ext-toggle aria-controls="${PROBE_ROW_ID}" aria-expanded="false">row</button>
        <div class="hdr-ext" id="${PROBE_ROW_ID}"><div class="filter-bar"><div class="filter-wrap">
        <input class="field filter-input" type="search"><span class="filter-kbd">/</span><button class="filter-x" type="button">✕</button>
        </div></div></div>`;

    /** @param {boolean} cond @param {string} msg */
    function ok(cond, msg) { console.assert(cond, `filter: ${msg}`); }

    /** @param {() => void} fn @returns {string} */
    function caught(fn) { try { fn(); return ''; } catch (e) { return e instanceof Error ? e.message : String(e); } }

    /** @returns {{ host: HTMLElement, row: HTMLElement, seat: HTMLButtonElement, input: HTMLInputElement, x: HTMLButtonElement }} */
    function probeDeck() {
        const host = document.createElement('div');
        host.innerHTML = DECK_HTML;
        document.body.append(host);
        const row = host.querySelector('.hdr-ext'), seat = host.querySelector('[data-ext-toggle]'), input = host.querySelector('input'), x = host.querySelector('.filter-x');
        if (!(row instanceof HTMLElement) || !(seat instanceof HTMLButtonElement) || !(input instanceof HTMLInputElement) || !(x instanceof HTMLButtonElement)) {
            throw new Error('filter sanity: the probe deck is malformed');
        }
        row.style.transition = 'none'; // the door's clock never advances a css transition
        headerKit.mount(host);
        return { host, row, seat, input, x };
    }

    /** @param {EventTarget} target @param {string} key @param {boolean} [bubbles=true] @returns {boolean} */
    function pressKey(target, key, bubbles = true) {
        const event = new KeyboardEvent(KEYDOWN_EVENT, { key, bubbles, cancelable: true });
        target.dispatchEvent(event);
        return event.defaultPrevented;
    }

    /** @param {HTMLElement} wrap */
    function armed(wrap) { return wrap.classList.contains(ARMED_CLASS); }

    function checkGrammar() {
        ok(tokens('  Fix  the   deploy ').join() === 'fix,the,deploy', 'tokens: split on whitespace, lowercase, drop empties');
        ok(tokens('').length === 0, 'tokens: the empty query is no tokens');
        ok(matches('/Proj/Deploy', ['deploy']) && matches('Deploy', ['dep', 'loy']) && matches('anything', []), 'matches: every word must appear, case-insensitively; no words is a match');
        ok(!matches('/proj/deploy', ['deploy', 'zzz']) && !matches('deployment', [' deploy']), 'matches: one missing word misses; a padded word is not a word');
        console.log('OK: checkFilterGrammar');
    }

    function checkArm() {
        const { host, input } = probeDeck();
        const wrap = input.closest(WRAP_SELECTOR);
        try {
            ok(wrap instanceof HTMLElement, 'arm: the probe input sits inside .filter-wrap');
            if (!(wrap instanceof HTMLElement)) return;
            input.value = '';
            arm(input);
            ok(!armed(wrap), 'arm: an empty input rests unarmed');
            input.value = 'x';
            arm(input);
            ok(armed(wrap), 'arm: a typed input arms the wrap');
            ok(caught(() => arm(document.createElement('input'))).includes(WRAP_SELECTOR), 'arm: a detached input throws — the deck owns the wrap');
        } finally { host.remove(); }
        console.log('OK: checkFilterArm');
    }

    function checkMount() {
        const { host, row, seat, input, x } = probeDeck();
        /** @type {string[]} */ const queries = [];
        const wrap = input.closest(WRAP_SELECTOR);
        const docked = !panelKit.isMobileWidth();
        // scoped and un-bubbled — the page's own deck never hears the probe
        const slash = () => pressKey(host, SLASH_KEY, false);
        try {
            const handle = mount({ input, row, onQuery: q => queries.push(q), scope: host });
            ok(caught(() => mount({ input, row, onQuery: () => {} })).includes('binds a deck once'), 'mount: a second mount on one input throws');
            input.value = 'dep';
            input.dispatchEvent(new Event(INPUT_EVENT, { bubbles: true }));
            ok(queries.join() === 'dep' && wrap instanceof HTMLElement && armed(wrap), 'mount: the input event hands the page its value and arms the wrap');
            x.click();
            // the phone's probe sheet takes no focus — the refocus claim is the docked pose's
            ok(queries.join() === 'dep,' && input.value === '' && wrap instanceof HTMLElement && !armed(wrap) && (!docked || document.activeElement === input),
                'mount: ✕ clears, disarms, hands the page "" and returns focus to the input');
            input.value = 'dep';
            pressKey(input, ESCAPE_KEY);
            ok(input.value === '' && queries.join() === 'dep,,', 'mount: Escape on a typed input clears the query and tells the page');
            input.focus();
            pressKey(input, ESCAPE_KEY);
            ok(!headerKit.isOpen(row) && document.activeElement !== input, 'mount: Escape on an empty input over a closed row blurs the deck');
            ok(slash() && headerKit.isOpen(row), 'mount: / outside a typing surface opens the row');
            ok(!docked || document.activeElement === input, 'mount: the docked pose lands focus in the input the same keystroke');
            input.value = 'dep';
            pressKey(input, ESCAPE_KEY);
            ok(input.value === '' && headerKit.isOpen(row), 'mount: Escape on a typed input clears first and leaves the open row open');
            pressKey(input, ESCAPE_KEY);
            ok(!headerKit.isOpen(row), `mount: Escape on an empty input closes the row — open=${headerKit.isOpen(row)}`);
            ok(document.activeElement === (docked ? input : seat), `mount: the header kit hands focus to the seat when it paints (the docked seat is display:none, so focus stays in the input) — read ${document.activeElement?.tagName}`);
            ok(queries.join() === 'dep,,,,', `mount: the closed sheet clears the deck — read [${queries.join('|')}]`);
            input.disabled = true;
            ok(!slash() && !headerKit.isOpen(row), 'mount: a disabled deck never swallows /');
            input.disabled = false;
            const area = document.createElement('textarea');
            host.append(area);
            area.focus();
            ok(!slash() && !headerKit.isOpen(row), 'mount: / inside a typing surface is not hijacked');
            area.remove();
            ok(caught(() => mount({ input: document.createElement('input'), row, onQuery: () => {} })).includes('connected')
                && caught(() => mount({ input, row: document.createElement('div'), onQuery: () => {} })).includes('.hdr-ext')
                && caught(() => mount({ input, row, onQuery: /** @type {any} */ (null) })).includes('onQuery'),
                'mount: a detached input, a detached row and a missing onQuery throw');
            ok(typeof handle.arm === 'function' && typeof handle.focusOpen === 'function' && typeof handle.clear === 'function', 'mount: answers arm(), focusOpen() and clear()');
            input.value = 'dep';
            input.dispatchEvent(new Event(INPUT_EVENT, { bubbles: true }));
            handle.clear();
            ok(input.value === '' && (!docked || document.activeElement === input) && queries[queries.length - 1] === '', 'mount: the handle\'s clear() is the ✕\'s own path — clears, disarms, hands the page "" and refocuses');
        } finally { host.remove(); }
        console.log('OK: checkFilterMount');
    }

    function checkPose() {
        ok(isSettledPose({ visibility: VISIBILITY_VISIBLE, opacity: SETTLED_OPACITY })
            && !isSettledPose({ visibility: 'hidden', opacity: SETTLED_OPACITY })
            && !isSettledPose({ visibility: VISIBILITY_VISIBLE, opacity: 0 }),
            'isSettledPose: visible and fully opaque is the only settled pose');
        console.log('OK: checkFilterPose');
    }

    function checkPark() {
        const { host, row, input, x } = probeDeck();
        /** @type {string[]} */ const queries = [];
        const wrap = input.closest(WRAP_SELECTOR);
        try {
            mount({ input, row, onQuery: q => queries.push(q), parks: true, scope: host });
            input.value = 'dep';
            input.dispatchEvent(new Event(INPUT_EVENT, { bubbles: true }));
            headerKit.setOpen(row, true);
            headerKit.setOpen(row, false);
            ok(input.value === 'dep' && wrap instanceof HTMLElement && armed(wrap) && queries.join() === 'dep',
                `park: a closed row keeps the query and the armed deck, and tells the page nothing — read [${queries.join('|')}]`);
            x.click();
            ok(input.value === '' && wrap instanceof HTMLElement && !armed(wrap) && queries.join() === 'dep,',
                'park: the ✕ is still the explicit clear — it alone forgets the query');
            input.value = 'dep';
            input.dispatchEvent(new Event(INPUT_EVENT, { bubbles: true }));
            pressKey(input, ESCAPE_KEY);
            ok(input.value === '' && queries[queries.length - 1] === '', 'park: Escape on a typed input clears first, as on any deck');
        } finally { host.remove(); }
        console.log('OK: checkFilterPark');
    }

    /** @type {ReadonlyArray<() => void>} */
    const CHECKS = [checkGrammar, checkArm, checkMount, checkPose, checkPark];

    function runSanityChecks() {
        for (const check of CHECKS) check();
        console.log('All filter sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
