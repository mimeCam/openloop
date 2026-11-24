// runtimer.js — the one run timer: the elapsed-time strip every header carries (countdown.js/agetime.js precedent).
(function() {
    'use strict';

    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools

    const TICK_MS = 1000;
    const IDLE_GLYPH = '–';

    // JSDoc tags are load-bearing: tsc --strict --checkJs (./_check_js.sh) consumes them; countdown.js is the reference.
    /** @typedef {{ ago: (unixMs: number) => string, fmtDur: (seconds: number | null | undefined) => string }} AgeKit */
    const ageKit = /** @type {Window & { OpenLoopAge: AgeKit }} */ (/** @type {unknown} */ (window)).OpenLoopAge;
    if (!ageKit || typeof ageKit.fmtDur !== 'function') throw new Error('runtimer: agetime.js must load before runtimer.js — the wording leg is required wiring, not an optional skin');

    /** @typedef {{ took?: number | null, epochMs?: number | null }} SeatOpts */
    /** @typedef {{ cls: string, text: string, title: string | null, epochMs: number | null }} Pose */
    /** @typedef {{ el: HTMLElement, epochMs: number }} Seat */
    /** @typedef {{ html: typeof html, mount: typeof mount, bind: typeof bind, count: () => number }} OpenLoopRunTimerGlobal */

    /** @type {Seat[]} */ const seats = [];
    let tickerId = 0; // the page-lifetime interval — never cleared (countdown.js convention)

    /** @param {number} epochMs @returns {string} epoch-derived and floored — monotonic, never a drifted counter */
    function liveText(epochMs) {
        return ageKit.fmtDur(Math.max(0, Math.floor((Date.now() - epochMs) / 1000)));
    }

    /** @param {number} epochMs @returns {string} HH:MM — the tooltip's mount-time snapshot */
    function clockOf(epochMs) { return new Date(epochMs).toTimeString().slice(0, 5); }

    /** @param {SeatOpts} [opts] @returns {Pose} */
    function poseOf(opts) {
        const o = opts || {};
        if (o.epochMs != null) return livePose(o);
        if (o.took == null) return { cls: 'is-idle', text: IDLE_GLYPH, title: 'no active run', epochMs: null };
        return settledPose(o.took);
    }

    /** @param {SeatOpts} o @returns {Pose} */
    function livePose(o) {
        if (typeof o.epochMs !== 'number' || !isFinite(o.epochMs)) throw new Error('runtimer: epochMs must be a finite unix epoch ms number');
        if (o.took != null) throw new Error('runtimer: pass took (settled) or epochMs (live) — never both');
        return { cls: 'is-live', text: liveText(o.epochMs), title: 'running since ' + clockOf(o.epochMs), epochMs: o.epochMs };
    }

    /** @param {number} took @returns {Pose} */
    function settledPose(took) {
        if (typeof took !== 'number' || !isFinite(took) || took < 0) throw new Error('runtimer: took must be finite seconds >= 0, or null for the idle dash');
        return { cls: 'is-settled', text: ageKit.fmtDur(took), title: null, epochMs: null };
    }

    /** @param {SeatOpts} [opts] @returns {string} the seat markup — settled/idle strings are complete; live needs bind() after insertion */
    function html(opts) {
        const p = poseOf(opts);
        const attr = p.epochMs != null ? ` data-epoch-ms="${p.epochMs}"` : '';
        const title = p.title != null ? ` title="${p.title}"` : '';
        return `<span class="rt ${p.cls}"${attr}${title}><span class="rt-dot" aria-hidden="true"></span><span class="rt-digits">${p.text}</span></span>`;
    }

    /** @param {Element | null} el @returns {HTMLElement} */
    function need(el) { if (!(el instanceof HTMLElement)) throw new Error('runtimer: .rt-digits missing — markup from html() is required, not an optional skin'); return el; }

    /** @param {HTMLElement} el @returns {HTMLElement} the .rt-digits child */
    function digitsOf(el) { return need(el.querySelector('.rt-digits')); }

    /** @param {HTMLElement} el @returns {SeatOpts} the seat's own data-epoch-ms claim */
    function attrsOf(el) {
        const raw = el.getAttribute('data-epoch-ms');
        if (raw == null) return {}; // settled/idle seats carry no epoch attribute — by design
        if (!raw.trim()) throw new Error('runtimer: an empty data-epoch-ms is a wiring bug — html() is the one seat builder');
        const epochMs = Number(raw);
        if (!isFinite(epochMs)) throw new Error('runtimer: data-epoch-ms="' + raw + '" is not a finite epoch ms — html() is the one seat builder');
        return { epochMs: epochMs };
    }

    /** @param {HTMLElement} el — an unreadable token means runtimer.css is unlinked (runningbadge sheetCheck precedent) */
    function sheetCheck(el) {
        const ink = getComputedStyle(el).getPropertyValue('--rt-live-ink').trim();
        if (!ink) throw new Error('runtimer: --rt-live-ink unreadable — link runtimer.css, then this script');
    }

    /** @param {HTMLElement} el */
    function unseat(el) {
        const i = seats.findIndex(s => s.el === el);
        if (i >= 0) seats.splice(i, 1);
    }

    /** @param {HTMLElement} el @param {string} name @param {string | null} value */
    function setOrRemove(el, name, value) {
        if (value != null) el.setAttribute(name, value); else el.removeAttribute(name);
    }

    /** @param {HTMLElement} el @param {Pose} p */
    function paint(el, p) {
        el.className = 'rt ' + p.cls;
        setOrRemove(el, 'data-epoch-ms', p.epochMs != null ? String(p.epochMs) : null);
        setOrRemove(el, 'title', p.title);
        digitsOf(el).textContent = p.text;
    }

    /** @param {HTMLElement} el the .rt seat @param {SeatOpts} [opts] defaults to the seat's own data-epoch-ms @returns {HTMLElement} */
    function mount(el, opts) {
        if (!(el instanceof HTMLElement)) throw new Error('runtimer: mount needs the .rt element');
        sheetCheck(el);
        unseat(el);
        const p = poseOf(opts != null ? opts : attrsOf(el));
        paint(el, p);
        if (p.epochMs != null) { seats.push({ el: el, epochMs: p.epochMs }); armTicker(); }
        return el;
    }

    /** @param {ParentNode} scope mounts every live seat under scope — call once per render pass @returns {number} seats armed */
    function bind(scope) {
        if (!scope || typeof scope.querySelectorAll !== 'function') throw new Error('runtimer: bind needs a scope element');
        const live = Array.from(scope.querySelectorAll('.rt[data-epoch-ms]'));
        live.forEach(el => mount(/** @type {HTMLElement} */ (el)));
        return live.length;
    }

    function armTicker() {
        if (tickerId) return;
        tickerId = window.setInterval(tickAll, TICK_MS);
    }

    function tickAll() {
        for (let i = seats.length - 1; i >= 0; i -= 1) { // backwards: splice(i) never shifts pending indices
            const s = seats[i]; // noUncheckedIndexedAccess reads Seat | undefined
            if (!s) continue;
            if (!s.el.isConnected) seats.splice(i, 1);
            else paintTick(s);
        }
    }

    /** @param {Seat} s */
    function paintTick(s) {
        const text = liveText(s.epochMs);
        const digits = digitsOf(s.el);
        if (digits.textContent !== text) digits.textContent = text;
    }

    /** @returns {number} live seats currently registered — the suite's registry-hygiene pin */
    function count() { return seats.length; }

    // plain window global — the double cast types the slot for tsc (lib.dom knows no page globals)
    const w = /** @type {Window & { OpenLoopRunTimer: OpenLoopRunTimerGlobal }} */ (/** @type {unknown} */ (window));
    w.OpenLoopRunTimer = { html: html, mount: mount, bind: bind, count: count };

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    /** @param {boolean} cond @param {string} msg */
    function ok(cond, msg) { console.assert(cond, 'runtimer: ' + msg); }

    /** @param {() => void} fn @returns {string} the thrown message — '' when nothing threw */
    function caught(fn) { try { fn(); return ''; } catch (e) { return String(e); } }

    /** @type {{ tick: (n: number) => void, restore: () => void } | null} */
    let sharedTicker = null; // never restored — tickerId keeps the stub id, so no real interval re-arms

    /** @returns {{ tick: (n: number) => void, restore: () => void }} drives the registry's interval by hand — checks never wait wall-clock seconds */
    function captureTicker() {
        if (sharedTicker) return sharedTicker;
        const real = window.setInterval;
        let tickFn = /** @type {() => void} */ (() => {});
        window.setInterval = fn => { tickFn = /** @type {() => void} */ (fn); return 1; };
        sharedTicker = { tick: n => { for (let i = 0; i < n; i += 1) tickFn(); }, restore: () => { window.setInterval = real; } };
        return sharedTicker;
    }

    /** @param {SeatOpts} [opts] @returns {{ host: HTMLElement, seat: HTMLElement, digits: HTMLElement }} a scratch seat on the live page */
    function scratch(opts) {
        const host = document.createElement('div');
        host.innerHTML = html(opts);
        document.body.append(host);
        const seat = need(host.firstElementChild);
        return { host: host, seat: seat, digits: digitsOf(seat) };
    }

    function checkSettledAndIdleLegs() {
        const s = scratch({ took: 150 });
        ok(s.digits.textContent === '3m' && s.seat.classList.contains('is-settled'),
            'settled: took 150 renders fmtDur(150) — the agetime dependency, pinned');
        ok(s.seat.title === '', 'settled: no tooltip — the value speaks');
        const idle = scratch({});
        ok(idle.digits.textContent === '–' && idle.seat.classList.contains('is-idle') && idle.seat.title === 'no active run',
            'idle: a null took reads the honest dash, never a dropped slot');
        s.host.remove(); idle.host.remove();
        console.log('OK: settled+idle legs');
    }

    function checkLiveLeg() {
        const t = captureTicker();
        const s = scratch({ epochMs: Date.now() - 90 * 1000 });
        mount(s.seat);
        ok(s.digits.textContent === '1m 30s', 'live: a 90s epoch arms the live leg');
        ok(s.seat.classList.contains('is-live') && s.seat.title.indexOf('running since ') === 0,
            'live: pose class + the mount-time since-clock tooltip');
        const before = String(s.digits.textContent);
        t.tick(1);
        ok(String(s.digits.textContent) >= before, 'live: ticks are epoch-derived and monotonic — never backwards');
        t.restore(); s.host.remove();
        console.log('OK: live leg');
    }

    function checkFreezeLeg() {
        const t = captureTicker();
        const s = scratch({ took: 90 });
        mount(s.seat, { took: 90 });
        t.tick(3);
        ok(s.digits.textContent === '1m 30s', 'freeze: a took seat never changes across forced ticks');
        t.restore(); s.host.remove();
        console.log('OK: freeze leg');
    }

    function checkIdempotentRemount() {
        const t = captureTicker();
        t.tick(1); // prune earlier checks' detached hosts first
        const s = scratch({ epochMs: Date.now() - 90 * 1000 });
        mount(s.seat); mount(s.seat); mount(s.seat);
        ok(count() === 1, 're-mount: the same element re-binds, never duplicates (the graph-churn pin)');
        ok(s.seat.querySelectorAll('.rt-digits').length === 1, 're-mount: one digits child');
        t.restore(); s.host.remove();
        console.log('OK: idempotent re-mount');
    }

    function checkRegistryHygiene() {
        const t = captureTicker();
        t.tick(1);
        ok(count() === 0, 'hygiene: detached seats prune on the next tick');
        let s = scratch({ epochMs: Date.now() - 30 * 1000 });
        for (let i = 0; i < 25; i += 1) {
            s.host.remove();
            s = scratch({ epochMs: Date.now() - (30 + i) * 1000 });
            mount(s.seat);
            t.tick(1);
        }
        ok(count() === 1, 'hygiene: 25 re-render churns never accumulate registry seats');
        ok(/^\d+s$/.test(String(s.digits.textContent)), 'hygiene: the surviving seat still ticks (the stale one never threw)');
        t.restore(); s.host.remove();
        console.log('OK: registry hygiene');
    }

    function checkCrossPageEpoch() {
        const crossPageEpochMs = 40 * 86400000;
        const epochMs = Date.now() - crossPageEpochMs;
        const a = scratch({ epochMs: epochMs });
        const b = scratch({ epochMs: epochMs });
        ok(a.digits.textContent === b.digits.textContent && a.digits.textContent === '960h',
            'cross-page: one epoch renders one string on every seat — the same running time reads identically');
        a.host.remove(); b.host.remove();
        console.log('OK: cross-page epoch');
    }

    function checkFailLoud() {
        const bare = document.createElement('span');
        bare.className = 'rt';
        document.body.append(bare);
        ok(caught(() => mount(bare, { epochMs: Date.now() })).indexOf('.rt-digits') >= 0,
            'fail-loud: mount without the html() markup throws');
        const unskinned = document.createElement('span');
        unskinned.innerHTML = '<span><span class="rt-dot"></span><span class="rt-digits">0s</span></span>';
        document.body.append(unskinned);
        ok(caught(() => mount(need(unskinned.firstElementChild), { epochMs: Date.now() })).indexOf('--rt-live-ink') >= 0,
            'fail-loud: an unreadable --rt-live-ink token throws (the unlinked-sheet path)');
        const emptyEpoch = document.createElement('span');
        emptyEpoch.className = 'rt';
        emptyEpoch.innerHTML = '<span class="rt-dot" aria-hidden="true"></span><span class="rt-digits">–</span>';
        emptyEpoch.setAttribute('data-epoch-ms', '');
        document.body.append(emptyEpoch);
        ok(caught(() => mount(emptyEpoch)).indexOf('empty data-epoch-ms') >= 0,
            'fail-loud: an empty data-epoch-ms throws — Number("") would read epoch 0, a live seat since 1970');
        const noEl = /** @type {HTMLElement} */ (/** @type {unknown} */ (null));
        ok(caught(() => mount(noEl, { epochMs: Date.now() })).indexOf('.rt element') >= 0,
            'fail-loud: mount throws on a missing element');
        ok(caught(() => html({ took: 5, epochMs: Date.now() })).indexOf('never both') >= 0,
            'fail-loud: took+epochMs is an ambiguous seat');
        const badEpoch = /** @type {SeatOpts} */ (/** @type {unknown} */ ({ epochMs: 'x' }));
        ok(caught(() => html(badEpoch)).indexOf('finite unix epoch ms') >= 0,
            'fail-loud: a non-number epoch is a wiring bug');
        ok(caught(() => html({ took: -1 })).indexOf('finite seconds') >= 0,
            'fail-loud: a negative took is a wiring bug');
        bare.remove(); unskinned.remove(); emptyEpoch.remove();
        console.log('OK: fail-loud');
    }

    function runSanityChecks() {
        checkSettledAndIdleLegs();
        checkLiveLeg();
        checkFreezeLeg();
        checkIdempotentRemount();
        checkRegistryHygiene();
        checkCrossPageEpoch();
        checkFailLoud();
        console.log('All runtimer sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
