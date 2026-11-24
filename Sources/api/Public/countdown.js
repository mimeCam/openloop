// countdown.js — the shared auto-refresh chip driver (page-local-until-a-third-consumer rule; plain window global, lang.js precedent).
(function() {
    'use strict';

    const tickIntervalMs = 1000;

    // JSDoc tags are load-bearing: tsc --strict --checkJs (./_check_js.sh) consumes them; this file is the strict-clean reference.
    /**
     * @typedef {object} Opts
     * @property {HTMLElement} [digits] element that shows "30s" (defaults to el itself).
     * @property {number} [warnAt] opt-in ".warning" at <= N s left (legacy parity).
     * @property {() => boolean} [isPaused] true holds the countdown at "--" + .paused.
     * @property {() => void} [onZero] fired once per period, AT 0, never at page load.
     * @property {string} [title] el.title after a good poll (reset).
     * @property {string} [failTitle] el.title after a dead poll (fail).
     */
    /** @typedef {{ start: () => void, reset: () => void, fail: () => void }} Countdown */
    /** @typedef {(el: HTMLElement, seconds: number, opts?: Opts) => Countdown} OpenLoopCountdownFn */

    /**
     * @param {HTMLElement} el the chip — state classes (.paused/.warning/.is-refreshing/.is-failed) and the --t hairline var (0..1) land here.
     * @param {number} seconds one poll period; onZero fires when the counter reaches 0.
     * @param {Opts} [opts] all optional — per-property contract in the Opts typedef above.
     * @returns {Countdown}
     */
    function OpenLoopCountdown(el, seconds, opts) {
        if (!el || !Number.isFinite(seconds) || seconds < 1) throw new Error('countdown: needs an element and seconds >= 1');
        const o = opts || {};
        if (o.digits !== undefined && !(o.digits instanceof HTMLElement)) throw new Error('countdown: digits must be an HTMLElement');
        if (o.warnAt !== undefined && (!Number.isFinite(o.warnAt) || o.warnAt < 0)) throw new Error('countdown: warnAt must be a finite seconds >= 0');
        let remaining = seconds;
        let fetchInFlight = false; // holds "0s" until reset()/fail() lands
        let started = false;
        const digits = o.digits || el;
        const warnAt = o.warnAt || 0;
        return { start: start, reset: reset, fail: fail };

        function start() {
            if (started) throw new Error('countdown: start() called twice — one ticker per chip');
            started = true;
            paint();
            setInterval(tick, tickIntervalMs); // page-lifetime by convention (app.js) — never cleared
        }

        function tick() {
            if (o.isPaused && o.isPaused()) return paintHeld();
            if (fetchInFlight) return;
            remaining -= 1;
            if (remaining > 0) return paint();
            fetchInFlight = true;
            paint();
            el.classList.add('is-refreshing');
            if (o.onZero) o.onZero();
        }

        function paint() {
            el.classList.remove('paused');
            digits.textContent = remaining + 's';
            el.classList.toggle('warning', warnAt > 0 && remaining > 0 && remaining <= warnAt);
            el.style.setProperty('--t', String(remaining / seconds));
        }

        function paintHeld() {
            el.classList.remove('warning');
            el.classList.add('paused');
            digits.textContent = '--';
            el.style.setProperty('--t', '0');
        }

        function reset() {
            fetchInFlight = false;
            remaining = seconds;
            el.classList.remove('is-failed', 'is-refreshing');
            if (o.title) el.title = o.title;
            paint();
        }

        function fail() {
            fetchInFlight = false;
            remaining = seconds;
            el.classList.add('is-failed');
            el.classList.remove('warning', 'paused', 'is-refreshing');
            if (o.failTitle) el.title = o.failTitle;
            digits.textContent = '--';
            el.style.setProperty('--t', '0');
        }
    }

    // plain window global — the double cast types the slot for tsc (lib.dom knows no page globals)
    const w = /** @type {Window & { OpenLoopCountdown: OpenLoopCountdownFn }} */ (/** @type {unknown} */ (window));
    w.OpenLoopCountdown = OpenLoopCountdown;

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    const ISOLATED_RUN = false;

    /** @param {boolean} cond @param {string} msg */
    function ok(cond, msg) { console.assert(cond, 'countdown: ' + msg); }

    // drives the factory's interval by hand — the checks never wait wall-clock seconds
    /** @returns {{ tick: (n: number) => void, restore: () => void }} */
    function captureTicker() {
        const real = window.setInterval;
        let tickFn = /** @type {() => void} */ (() => {});
        window.setInterval = fn => { tickFn = /** @type {() => void} */ (fn); return 0; };
        return { tick: n => { for (let i = 0; i < n; i += 1) tickFn(); }, restore: () => { window.setInterval = real; } };
    }

    /** @param {Element | null} el @param {string} what @returns {HTMLElement} */
    function need(el, what) { if (!(el instanceof HTMLElement)) throw new Error('countdown sanity: missing ' + what); return el; }

    /**
     * @param {number} seconds @param {Opts} [opts]
     * @returns {{ chip: HTMLElement, digits: HTMLElement, cd: Countdown, tick: (n: number) => void, done: (label: string) => void }}
     */
    function scenario(seconds, opts) {
        const host = document.createElement('div');
        host.innerHTML = '<button type="button"><span>--</span></button>';
        document.body.append(host);
        const chip = need(host.firstElementChild, 'chip'), digits = need(chip.firstElementChild, 'digits');
        const timer = captureTicker();
        return { chip, digits, cd: OpenLoopCountdown(chip, seconds, { digits, ...opts }),
            tick: timer.tick, done: label => { timer.restore(); host.remove(); console.log('OK: ' + label); } };
    }

    function checkPaintCycle() {
        const s = scenario(3, { warnAt: 2 });
        s.cd.start();
        ok(s.digits.textContent === '3s' && s.chip.style.getPropertyValue('--t') === '1', 'start paints the full period');
        s.tick(1);
        ok(s.digits.textContent === '2s' && s.chip.classList.contains('warning'), 'warnAt toggles .warning on');
        s.tick(2);
        ok(s.digits.textContent === '0s' && !s.chip.classList.contains('warning'), 'zero drops .warning — it is the fetch tick');
        s.done('checkPaintCycle');
    }

    function checkHeldAndFail() {
        let held = false;
        const s = scenario(3, { isPaused: () => held });
        s.cd.start();
        held = true; s.tick(2);
        ok(s.digits.textContent === '--' && s.chip.classList.contains('paused') && !s.chip.classList.contains('warning'), 'isPaused holds at --');
        s.cd.fail();
        ok(s.digits.textContent === '--' && s.chip.classList.contains('is-failed'), 'fail paints -- + .is-failed');
        s.cd.reset();
        ok(s.digits.textContent === '3s' && !s.chip.classList.contains('is-failed') && !s.chip.classList.contains('paused'), 'reset repaints and clears failure');
        s.done('checkHeldAndFail');
    }

    function checkFiresOnZeroOnce() {
        let fired = 0;
        const s = scenario(3, { onZero: () => { fired += 1; } });
        s.cd.start(); s.tick(2); ok(fired === 0, 'no fetch before zero');
        s.tick(1);
        ok(fired === 1 && s.digits.textContent === '0s' && s.chip.classList.contains('is-refreshing'), 'zero fires onZero once, paints 0s');
        s.tick(5);
        ok(fired === 1 && s.digits.textContent === '0s', 'a fetch in flight never stacks a second');
        s.cd.reset(); s.tick(3);
        ok(fired === 2, 'reset rewraps the period and the next zero fires');
        s.done('checkFiresOnZeroOnce');
    }

    function runSanityChecks() {
        checkPaintCycle();
        checkHeldAndFail();
        checkFiresOnZeroOnce();
        console.log('All countdown sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
