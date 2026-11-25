// panel.js — shared right-side detail panel (graph.html + workflow-log.html)
//
// One panel, two poses: desktop = resizable sidebar, <=768px = full-width sheet
// (the sheet rules live in panel.css; this file is the shared physics).
//
// Width memory is SHARED across both pages via localStorage['openloop-panel-w']:
// tune the sidebar on one page and the other greets you with your width — but
// only on desktop; a desktop-saved width must never reach a phone (see the
// guard in initPanelResize).

(function () {
    'use strict';

    // Keep PANEL_DEFAULT_W in sync with --panel-w in panel.css,
    // and MOBILE_BP in sync with the @media (max-width: 768px) breakpoint
    // there (and with the project-wide breakpoint convention in styles.css).
    const PANEL_DEFAULT_W = 420;
    const PANEL_MIN_W     = 320;
    const PANEL_MAX_FRAC  = 0.75;
    const MOBILE_BP       = 768;
    const PANEL_W_KEY     = 'openloop-panel-w';

    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools

    function isMobileWidth() { return window.innerWidth <= MOBILE_BP; }

    function clampPanelWidth(w, vw) {
        const floor = Math.min(PANEL_MIN_W, vw); // the floor must never exceed the viewport itself
        return Math.max(floor, Math.min(w, vw * PANEL_MAX_FRAC));
    }

    function shouldRestoreSavedWidth(saved) {
        return !!saved && !isMobileWidth();
    }

    function applyPanelWidth(w) {
        document.documentElement.style.setProperty('--panel-w',
            Math.round(clampPanelWidth(w, window.innerWidth)) + 'px');
    }

    function currentPanelWidth() {
        return parseInt(document.documentElement.style.getPropertyValue('--panel-w')) || PANEL_DEFAULT_W;
    }

    function persistPanelWidth(w) {
        localStorage.setItem(PANEL_W_KEY, String(w));
    }

    function resetPanelWidth() {
        applyPanelWidth(PANEL_DEFAULT_W);
        persistPanelWidth(PANEL_DEFAULT_W);
        announcePanelResized();
    }

    function initPanelResize() {
        const saved = parseInt(localStorage.getItem(PANEL_W_KEY));
        if (shouldRestoreSavedWidth(saved)) applyPanelWidth(saved); // desktop-saved width must not reach a phone
        const handle = document.querySelector('.panel-resize');
        handle.addEventListener('pointerdown', startPanelDrag);
        handle.addEventListener('dblclick', resetPanelWidth);
    }

    function startPanelDrag(e) {
        e.preventDefault();
        document.body.classList.add('panel-resizing');
        e.target.setPointerCapture(e.pointerId);
        e.target.classList.add('dragging');
        const move = ev => applyPanelWidth(window.innerWidth - ev.clientX);
        e.target.addEventListener('pointermove', move);
        e.target.addEventListener('pointerup', () => endPanelDrag(e.target, move), { once: true });
    }

    function endPanelDrag(target, move) {
        target.removeEventListener('pointermove', move);
        target.classList.remove('dragging');
        document.body.classList.remove('panel-resizing');
        persistPanelWidth(currentPanelWidth());
        announcePanelResized();
    }

    // Width settled (drag end or dblclick reset) — never mid-drag, where
    // live re-clamping would feel like the text fighting the cursor.
    // Surfaces that measure painted lines (bubble.js's gate) listen and
    // re-gate: a wider panel can free a folded text, a narrower one folds
    // a free one. OPEN stays OPEN — the door never relocks.
    function announcePanelResized() {
        document.dispatchEvent(new CustomEvent('openloop:panel-resized'));
    }

    // ── Reveal-into-view (shared by graph.js + workflow-log.js) ──────────────
    // When text turns into an editing field, glide the whole editing island
    // (label + field + commit button) fully into view — but only if needed:
    // block:'nearest' is a no-op when already visible. The panel body is the
    // only scroll container on both pages, so nothing else ever moves.
    function reducedMotion() {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    function revealOpts(reduced) {
        return { behavior: reduced ? 'auto' : 'smooth', block: 'nearest' };
    }

    function reveal(el) {
        if (el) el.scrollIntoView(revealOpts(reducedMotion()));
    }

    // One conversion = one sequence, identical on both pages: focus first
    // (the OS keyboard is up and the browser has done its own caret scroll),
    // caret to the end of the text (dominant intent: read through, tweak the
    // tail), then correct the geometry so label + field + button share one
    // glance. reveal() then only moves what focus left hidden.
    function focusEditor(input, section) {
        if (!input) return;
        input.focus();
        const end = input.value.length;
        input.setSelectionRange(end, end);
        reveal(section || input);
    }

    // ── Beacon-into-view (shared by graph.js + workflow-log.js deep links) ──
    // the ring always; the centering only for a row the view doesn't already show — reduced motion → jump, never glide
    /** @param {HTMLElement} row @param {HTMLElement} scroller @returns {boolean} */
    function rowInView(row, scroller) {
        const r = row.getBoundingClientRect();
        const s = scroller.getBoundingClientRect();
        return r.top >= s.top && r.bottom <= s.bottom;
    }

    /** @typedef {{ life: () => number, ping: (el: Element) => void }} OpenLoopBeaconGlobal */
    const beacon = /** @type {Window & { OpenLoopBeacon: OpenLoopBeaconGlobal }} */ (/** @type {unknown} */ (window)).OpenLoopBeacon;

    /** @param {HTMLElement} row — callers guarantee it rendered (guards live at the call sites)
        @param {HTMLElement} scroller — the one view that must show it */
    function beaconIntoView(row, scroller) {
        console.assert(row instanceof HTMLElement && scroller instanceof HTMLElement,
            'beaconIntoView: callers guarantee a rendered row + its scroller');
        beacon.ping(row);
        if (rowInView(row, scroller)) return;
        row.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
    }

    // ── armed-confirm: click arms, click again inside the fuse commits; timeout/blur/re-render disarm (always the safe direction)
    // The fuse is the kit's token (button.css --btn-fuse), read at arm time — one
    // constant, two call sites (this + graph.js's armDelete), zero drift. A missing
    // button.css link breaks visibly, never drifts (the beacon.life() precedent).
    /** @returns {number} milliseconds — the token value, verbatim */
    function btnFuseMs() {
        const ms = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--btn-fuse'));
        if (!Number.isFinite(ms) || ms <= 0) throw new Error('panel: --btn-fuse unreadable — link button.css, then this script');
        return ms;
    }

    function armedButton(btn, restLabel, armedLabel, onCommit) {
        console.assert(btn instanceof HTMLButtonElement, 'armedButton: needs a real <button> — the grammar swaps aria-label/title and reads .disabled');
        let timer = null;
        const disarm = () => {
            clearTimeout(timer);
            btn.classList.remove('armed');
            btn.setAttribute('aria-label', restLabel);
            btn.title = restLabel;
        };
        const arm = () => {
            btn.classList.add('armed');
            btn.setAttribute('aria-label', armedLabel);
            btn.title = armedLabel;
            timer = setTimeout(disarm, btnFuseMs());
        };
        btn.addEventListener('blur', disarm);
        btn.addEventListener('click', () => {
            if (btn.disabled) return;
            if (btn.classList.contains('armed')) { disarm(); onCommit(btn); return; }
            arm();
        });
    }

    // ── ⌘↵/Ctrl+↵ = submit — ONE grammar for every composer on both pages.
    // Two pages once hand-wrote this keydown and drifted apart (graph.js
    // lost the pieces), so the gesture now lives here, once. WHY blur
    // BEFORE onSubmit: both pages' refresh paths treat a FOCUSED field as
    // a draft in progress (see fieldHasTyping in graph.js) — after a
    // submit the field is neither a draft nor being edited, so the caret
    // must leave it or the refresh silently stalls behind the typing
    // guard (the "⌘↵ sends but the view never updates" bug). The blur is
    // the fix, not a nicety — do not "simplify" it away; graph.js's
    // sanity check pins it.
    function bindCmdEnterSubmit(field, onSubmit) {
        field.addEventListener('keydown', e => {
            if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return;
            e.preventDefault(); // the shortcut must never type a newline
            field.blur();
            onSubmit();
        });
    }

    // ── Sanity checks (flip ISOLATED_RUN=true to run in DevTools) ────────────
    function runPanelSanityChecks() {
        checkClampPanelWidth();
        checkRestoreGuard();
        checkRevealOpts();
        checkArmedButton();
        checkBindCmdEnterSubmit();
        checkBeaconIntoView();
    }

    function checkBindCmdEnterSubmit() {
        const field = document.createElement('textarea');
        document.body.appendChild(field);
        let submits = 0;
        bindCmdEnterSubmit(field, () => submits++);
        field.focus();
        const cmdEnter = new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, cancelable: true });
        field.dispatchEvent(cmdEnter);
        console.assert(cmdEnter.defaultPrevented, 'cmdEnter: default prevented — no newline rides the shortcut');
        console.assert(submits === 1, 'cmdEnter: ⌘↵ submits exactly once');
        console.assert(document.activeElement !== field, 'cmdEnter: focus leaves the field — the typing guard must not stall the refresh');
        field.focus();
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
        console.assert(submits === 1, 'cmdEnter: plain Enter does not submit');
        field.remove();
        console.log('OK: bindCmdEnterSubmit');
    }

    function checkArmedButton() {
        console.assert(btnFuseMs() === 3000, 'armedButton: the disarm window reads button.css --btn-fuse, 3000ms — the kit and the timer share one constant');
        const btn = document.createElement('button');
        let commits = 0;
        armedButton(btn, 'Delete this turn', 'Confirm — delete this turn', () => commits++);
        btn.click();
        console.assert(btn.classList.contains('armed'), 'armedButton: first click arms');
        console.assert(btn.getAttribute('aria-label') === 'Confirm — delete this turn', 'armedButton: aria swaps on arm');
        btn.dispatchEvent(new Event('blur'));
        console.assert(!btn.classList.contains('armed'), 'armedButton: blur disarms');
        console.assert(btn.title === 'Delete this turn', 'armedButton: title restores on disarm');
        btn.click();
        btn.click();
        console.assert(commits === 1, 'armedButton: second click inside the window commits');
        btn.click();
        console.assert(commits === 1, 'armedButton: unarmed click after commit does not fire');
        console.log('OK: armedButton');
    }

    function checkClampPanelWidth() {
        console.assert(clampPanelWidth(9999, 375)  <= 375,  'clamp: 375px phone must never overflow');
        console.assert(clampPanelWidth(960,  375)  <= 375,  'clamp: desktop-saved width fits a phone');
        console.assert(clampPanelWidth(9999, 1280) === 960, 'clamp: desktop 75% cap');
        console.assert(clampPanelWidth(200,  300)  === 300, 'clamp: floor never exceeds a tiny viewport');
        console.assert(clampPanelWidth(400,  1280) === 400, 'clamp: in-range width passes through');
        console.log('OK: clampPanelWidth');
    }

    function checkRestoreGuard() {
        console.assert(shouldRestoreSavedWidth(0)    === false, 'guard: nothing saved -> nothing restored');
        console.assert(shouldRestoreSavedWidth(null) === false, 'guard: null key -> nothing restored');
        console.assert(shouldRestoreSavedWidth(400) === !isMobileWidth(),
            'guard: a saved width restores on a desktop and never on a phone — ' + window.innerWidth + 'px reads ' + (isMobileWidth() ? 'phone' : 'desktop'));
        console.log('OK: restore guard (phone gate is isMobileWidth(), breakpoint ' + MOBILE_BP + 'px)');
    }

    function checkRevealOpts() {
        console.assert(revealOpts(true).behavior  === 'auto',    'reveal: reduced motion → jump, no glide');
        console.assert(revealOpts(false).behavior === 'smooth',  'reveal: default → smooth glide');
        console.assert(revealOpts(false).block    === 'nearest', 'reveal: scroll only if needed');
        console.log('OK: revealOpts');
    }

    // pins the one rule — ring always, center only when out of view; the fold half needs a layout engine (jsdom skips, doesn't fake)
    function checkBeaconIntoView() {
        console.assert(beacon.life() === 900, 'beacon: the removal clock reads beacon.css (--beacon-life, 900ms — one lifetime everywhere)');
        const scroller = document.createElement('div');
        const row = document.createElement('div');
        scroller.appendChild(row);
        document.body.appendChild(scroller);
        let centered = 0;
        row.scrollIntoView = () => { centered++; };
        beaconIntoView(row, scroller);
        console.assert(row.classList.contains('beacon'), 'beacon: the row always rings');
        console.assert(centered === 0, 'beacon: a row inside the scroller\'s span never scrolls');
        if (!panelLayoutWorks()) {
            console.log('beacon: fold check skipped — no layout engine (jsdom)');
        } else {
            const filler = document.createElement('div');
            filler.style.height = '400px';
            scroller.style.cssText = 'height:100px;overflow:auto';
            scroller.insertBefore(filler, row); // the row sinks below the fold
            beaconIntoView(row, scroller);
            console.assert(centered === 1, 'beacon: a row out of view centers itself — once');
        }
        scroller.remove();
        console.log('OK: beaconIntoView');
    }

    // jsdom lays out nothing — every rect is zero. A probe with real height
    // tells the two engines apart (bubble.js's layoutWorks, rect edition).
    function panelLayoutWorks() {
        const probe = document.createElement('div');
        probe.style.height = '40px';
        document.body.appendChild(probe);
        const works = probe.getBoundingClientRect().height > 0;
        probe.remove();
        return works;
    }

    window.OpenLoopPanel = {
        PANEL_DEFAULT_W: PANEL_DEFAULT_W,
        MOBILE_BP: MOBILE_BP,
        isMobileWidth: isMobileWidth,
        clampPanelWidth: clampPanelWidth,
        applyPanelWidth: applyPanelWidth,
        currentPanelWidth: currentPanelWidth,
        persistPanelWidth: persistPanelWidth,
        resetPanelWidth: resetPanelWidth,
        initPanelResize: initPanelResize,
        reducedMotion: reducedMotion,
        revealOpts: revealOpts,
        reveal: reveal,
        beaconIntoView: beaconIntoView,
        focusEditor: focusEditor,
        btnFuseMs: btnFuseMs,
        armedButton: armedButton,
        bindCmdEnterSubmit: bindCmdEnterSubmit,
        runPanelSanityChecks: runPanelSanityChecks
    };

    if (ISOLATED_RUN) runPanelSanityChecks();
})();
