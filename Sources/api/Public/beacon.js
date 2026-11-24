// beacon.js — the one arrival ring: ping(el) rings a seat and retires it after the one lifetime --beacon-life (lang.js/countdown.js/esc.js precedent).
(function() {
    'use strict';

    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools

    /** @typedef {{ life: () => number, ping: (el: Element) => void }} OpenLoopBeaconGlobal */

    /** @returns {number} milliseconds — the token value, verbatim */
    function life() {
        const ms = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--beacon-life'));
        if (!Number.isFinite(ms) || ms <= 0) throw new Error('beacon: --beacon-life unreadable — link beacon.css, then this script');
        return ms;
    }

    // the timer, never a repaint's class wipe, retires the ring
    /** @param {Element} el */
    function ping(el) {
        el.classList.add('beacon');
        setTimeout(() => el.classList.remove('beacon'), life());
    }

    function runSanityChecks() {
        console.assert(life() === 900, 'beacon: the one lifetime is beacon.css --beacon-life, 900ms — one learned signal');
        const seat = document.createElement('div');
        ping(seat);
        console.assert(seat.classList.contains('beacon'), 'beacon: ping rings the seat now — the timer inside retires it');
        console.log('All beacon sanity checks passed.');
    }

    const w = /** @type {Window & { OpenLoopBeacon: OpenLoopBeaconGlobal }} */ (/** @type {unknown} */ (window));
    w.OpenLoopBeacon = { life: life, ping: ping };

    if (ISOLATED_RUN) runSanityChecks();
})();
