// agetime.js — the shared time wording kit: one aging ladder, one duration voice (plain window global, countdown.js precedent).
(function() {
    'use strict';

    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools

    const MS_PER_SECOND = 1000;
    const MS_PER_MINUTE = 60 * MS_PER_SECOND;
    const MS_PER_HOUR = 60 * MS_PER_MINUTE;
    const MS_PER_DAY = 24 * MS_PER_HOUR;
    const MS_PER_WEEK = 7 * MS_PER_DAY;
    const MS_PER_MONTH = 30 * MS_PER_DAY;
    const MS_PER_YEAR = 365 * MS_PER_DAY;

    const SECONDS_PER_MINUTE = 60;
    const MINUTES_PER_HOUR = 60;
    const MINUTES_ONLY_AFTER = 2 * SECONDS_PER_MINUTE;
    const CROSS_PAGE_EPOCH_SECONDS = 40 * 86400;

    // aging-ladder rows: [exclusiveUpperMs, stepMs, unit] — the first cap that holds wins; ages floor, never round up
    /** @typedef {[number, number, string]} AgoStep */
    /** @type {AgoStep[]} */
    const AGO_STEPS = [
        [MS_PER_MINUTE, 0, ''],
        [MS_PER_HOUR, MS_PER_MINUTE, 'm'],
        [MS_PER_DAY, MS_PER_HOUR, 'h'],
        [MS_PER_WEEK, MS_PER_DAY, 'd'],
        [MS_PER_MONTH, MS_PER_WEEK, 'w'],
        [MS_PER_YEAR, MS_PER_MONTH, 'mo'],
        [Infinity, MS_PER_YEAR, 'y']
    ];

    /** @param {number} unixMs @returns {string} — throws on a non-number/non-finite input (the ladder never guesses) */
    function ago(unixMs) {
        if (typeof unixMs !== 'number' || !isFinite(unixMs)) throw new Error('agetime: ago() needs a finite unix epoch ms number, got ' + String(unixMs));
        const ageMs = Date.now() - unixMs;
        const step = AGO_STEPS.find(r => ageMs < r[0]);
        if (!step) throw new Error('agetime: ago() — ladder gap at ' + ageMs + ' ms'); // assert-style tripwire: unreachable for finite input, narrows find()'s undefined for tsc
        return step[1] ? Math.floor(ageMs / step[1]) + step[2] + ' ago' : 'just now';
    }

    /** @param {number | null} [seconds] @returns {string} — null/undefined/negative → '' (an interrupted or in-flight row drops its slot) */
    function fmtDur(seconds) {
        if (seconds == null || isNaN(seconds) || seconds < 0) return '';
        if (seconds < SECONDS_PER_MINUTE) return seconds % 1 ? seconds.toFixed(1) + 's' : Math.round(seconds) + 's';
        if (seconds < MINUTES_ONLY_AFTER) {
            const r = Math.round(seconds % SECONDS_PER_MINUTE);
            return r === SECONDS_PER_MINUTE ? MINUTES_ONLY_AFTER / SECONDS_PER_MINUTE + 'm' : (r ? '1m ' + r + 's' : '1m'); // carry — never "1m 60s"
        }
        const m = Math.round(seconds / SECONDS_PER_MINUTE);
        if (m < MINUTES_PER_HOUR) return m + 'm';
        const h = Math.floor(m / MINUTES_PER_HOUR);
        const rest = m % MINUTES_PER_HOUR;
        return rest ? h + 'h ' + rest + 'm' : h + 'h';
    }

    /** @typedef {{ ago: typeof ago, fmtDur: typeof fmtDur }} OpenLoopAgeGlobal */

    // tsc: lib.dom knows no page globals — the double cast types the window slot
    const w = /** @type {Window & { OpenLoopAge: OpenLoopAgeGlobal }} */ (/** @type {unknown} */ (window));
    w.OpenLoopAge = { ago: ago, fmtDur: fmtDur };

    /** @param {boolean} cond @param {string} msg */
    function ok(cond, msg) { console.assert(cond, 'agetime: ' + msg); }

    /** @param {number} seconds @returns {number} — a Date.now()-clock timestamp that many seconds old */
    function secondsAgo(seconds) { return Date.now() - seconds * MS_PER_SECOND; }

    function checkFmtDur() {
        const f = fmtDur;
        ok(f(null) === '' && f(undefined) === '' && f(-1) === '', 'fmtDur: in-flight/invalid guard → empty segment');
        ok(f(3) === '3s' && f(59) === '59s' && f(2.5) === '2.5s', 'fmtDur: measurement regime — seconds, one decimal when fractional');
        ok(f(60) === '1m' && f(90) === '1m 30s' && f(119) === '1m 59s', 'fmtDur: the 1m band keeps its seconds');
        ok(f(119.6) === '2m' && f(119.9) === '2m', 'fmtDur: rounded r=60 carries into the next minute');
        ok(f(120) === '2m' && f(125) === '2m' && f(150) === '3m', 'fmtDur: past 2m — rounded whole minutes, no seconds');
        ok(f(3600) === '1h' && f(3660) === '1h 1m' && f(5400) === '1h 30m', 'fmtDur: hour tier always present');
        console.log('OK: fmtDur');
    }

    /** @type {[number, string][]} */
    const AGO_PINS = [
        [59, 'just now'], [60, '1m ago'],
        [3599, '59m ago'], [3600, '1h ago'],
        [23 * 3600, '23h ago'], [24 * 3600, '1d ago'],
        [6 * 86400, '6d ago'], [7 * 86400, '1w ago'],
        [29 * 86400, '4w ago'], [30 * 86400, '1mo ago'],
        [364 * 86400, '12mo ago'], [365 * 86400, '1y ago'],
        [CROSS_PAGE_EPOCH_SECONDS, '1mo ago'] // weeks cap at 30d, so the 40d cross-page epoch reads 1mo — not 5w
    ];

    function checkAgoBoundaries() {
        for (const [seconds, want] of AGO_PINS) ok(ago(secondsAgo(seconds)) === want, seconds + 's → ' + want);
        ok(ago(Date.now()) === 'just now' && ago(Date.now() + MS_PER_MINUTE) === 'just now', 'ago: now and slightly-future both read just now');
        console.log('OK: ago boundaries');
    }

    function runSanityChecks() {
        checkFmtDur();
        checkAgoBoundaries();
        console.log('All agetime sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
