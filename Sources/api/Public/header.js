(function () {
    'use strict';

    const RAIL_SELECTOR = '.hdr';
    const RAIL_COUNT_MAX = 1;
    const HDR_VAR = '--hdr-h';
    const PROBE_SEAT_HEIGHT = '60px';
    const PROBE_SEAT_GROWN_HEIGHT = '90px';

    /** @param {HTMLElement} hdr */
    function publishHeight(hdr) {
        console.assert(hdr instanceof HTMLElement && hdr.isConnected && hdr.offsetHeight > 0,
            'header: a published rail is a connected HTMLElement taller than 0');
        document.documentElement.style.setProperty(HDR_VAR, `${hdr.offsetHeight}px`);
    }

    /** @param {ResizeObserverEntry} entry */
    function followRail(entry) {
        const rail = entry.target, isRail = rail instanceof HTMLElement;
        console.assert(isRail, 'header: the observer tracks .hdr elements — an SVG .hdr cannot publish a height');
        if (!isRail) return;
        if (rail.isConnected) publishHeight(rail); else observer.unobserve(rail);
    }

    const observer = new ResizeObserver(entries => entries.forEach(followRail));

    /** @param {HTMLElement} hdr */
    function track(hdr) {
        publishHeight(hdr);
        observer.observe(hdr);
    }

    /** @param {ParentNode} scope */
    function mount(scope) {
        const rails = railsIn(scope);
        console.assert(rails.length <= RAIL_COUNT_MAX, `header: at most ${RAIL_COUNT_MAX} rail per page — a second ${RAIL_SELECTOR} overwrites the first's number`);
        rails.forEach(track);
    }

    /** @param {ParentNode} scope @returns {NodeListOf<HTMLElement>} */
    function railsIn(scope) { return /** @type {NodeListOf<HTMLElement>} */ (/** @type {unknown} */ (scope.querySelectorAll(RAIL_SELECTOR))); }

    mount(document);

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    const ISOLATED_RUN = false;

    /** @returns {Promise<void>} */
    function nextPaint() { return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); }

    /** @returns {string} */
    function rootHeight() { return getComputedStyle(document.documentElement).getPropertyValue(HDR_VAR); }

    /** @param {HTMLElement} hdr */
    function assertPublishes(hdr) {
        console.assert(rootHeight() === `${hdr.offsetHeight}px`,
            `header: --hdr-h reads the rail's real height — got ${rootHeight()}, the rail is ${hdr.offsetHeight}px`);
    }

    /** @returns {{ host: HTMLElement, rail: HTMLElement, seat: HTMLElement }} */
    function probeRail() {
        const host = document.createElement('div');
        document.body.append(host);
        host.innerHTML = `<header class="hdr"><div class="hdr-left"><span style="height:${PROBE_SEAT_HEIGHT}">seat</span></div></header>`;
        const rail = host.querySelector('header.hdr'), seat = host.querySelector('.hdr-left > span');
        if (!(rail instanceof HTMLElement) || !(seat instanceof HTMLElement)) throw new Error('header sanity: the probe rail is malformed');
        return { host, rail, seat };
    }

    /** @param {string} saved */
    function restoreHeight(saved) {
        if (saved === '') document.documentElement.style.removeProperty(HDR_VAR);
        else mount(document);
    }

    async function checkHeightFollowsTheRail() {
        const saved = document.documentElement.style.getPropertyValue(HDR_VAR);
        const { host, rail, seat } = probeRail();
        try { await grownSeatIsFollowed(rail, seat); } finally { host.remove(); restoreHeight(saved); }
        console.log('OK: checkHeightFollowsTheRail');
    }

    /** @param {HTMLElement} rail @param {HTMLElement} seat */
    async function grownSeatIsFollowed(rail, seat) {
        track(rail);
        assertPublishes(rail);
        seat.style.height = PROBE_SEAT_GROWN_HEIGHT;
        await nextPaint();
        assertPublishes(rail);
        const once = rootHeight();
        await nextPaint();
        console.assert(rootHeight() === once, 'header: --hdr-h holds across a frame — no ResizeObserver loop');
    }

    async function runSanityChecks() {
        await checkHeightFollowsTheRail();
        console.log('All header sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
