(function () {
    'use strict';

    const RAIL_SELECTOR = '.hdr';
    const RAIL_COUNT_MAX = 1;
    const HDR_VAR = '--hdr-h';
    const STACK_BP = 840;
    const STACK_TRACKS = 1;
    const GRID_TRACK_SEPARATOR = ' ';
    const GRID_COLUMNS_NONE = 'none';
    const GRID_TEMPLATE_COLUMNS_PROP = 'grid-template-columns';
    const STACKED_GRID_COLUMNS = 'minmax(0, 1fr)';
    const ROW_GRID_COLUMNS = 'minmax(0, 1fr) auto minmax(0, 1fr)';
    const ROW_SELECTOR = '.hdr-ext';
    const ROW_OPEN = 'data-open';
    const ROW_EVENT = 'openloop:hdr-ext';
    const ARIA_CONTROLS = 'aria-controls';
    const ARIA_EXPANDED = 'aria-expanded';
    const CLICK_EVENT = 'click';
    const KEYDOWN_EVENT = 'keydown';
    const ESCAPE_KEY = 'Escape';
    const ZERO_EVENTS = 0;
    const PROBE_SEAT_HEIGHT = '60px';
    const PROBE_SEAT_GROWN_HEIGHT = '90px';
    const PROBE_STAGE_PAD = '24px';
    const PROBE_SEAT_DISPLAY = 'inline-flex';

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

    /** @param {HTMLElement} row @returns {HTMLElement} */
    function toggleOf(row) {
        console.assert(row.id !== '', 'header: a row carries an id — its seat answers aria-controls with it');
        const seat = document.querySelector(`[${ARIA_CONTROLS}="${row.id}"]`);
        if (seat instanceof HTMLElement) return seat;
        throw new Error(`header: no toggle answers ${ARIA_CONTROLS}="${row.id}" — the row's id and its seat are required wiring, not an optional skin`);
    }

    /** @param {HTMLElement} row @returns {boolean} */
    function isOpen(row) {
        console.assert(row instanceof HTMLElement, 'header: isOpen answers a row element — never a selector');
        return row.hasAttribute(ROW_OPEN);
    }

    /** @param {HTMLElement} row @param {boolean} open */
    function setOpen(row, open) {
        console.assert(typeof open === 'boolean', 'header: setOpen takes a pose — true or false, never a truthy guest');
        if (open === isOpen(row)) return;
        const seat = toggleOf(row);
        row.toggleAttribute(ROW_OPEN, open);
        seat.setAttribute(ARIA_EXPANDED, String(open));
        row.dispatchEvent(new CustomEvent(ROW_EVENT, { bubbles: true, detail: { open, row } }));
        if (!open) seat.focus();
    }

    /** @param {HTMLElement} row @param {KeyboardEvent} event */
    function onRowKey(row, event) {
        console.assert(row instanceof HTMLElement && event instanceof KeyboardEvent, 'header: onRowKey handles a KeyboardEvent for a row element');
        if (event.key === ESCAPE_KEY && !event.defaultPrevented) setOpen(row, false);
    }

    /** @type {WeakSet<HTMLElement>} */
    const boundRows = new WeakSet();

    /** @param {HTMLElement} row */
    function bindRow(row) {
        console.assert(row instanceof HTMLElement && row.isConnected, 'header: a bound row is a mounted HTMLElement — a detached row never meets its seat');
        if (boundRows.has(row)) return;
        const seat = toggleOf(row);
        boundRows.add(row);
        seat.addEventListener(CLICK_EVENT, () => setOpen(row, !isOpen(row)));
        const onKey = /** @param {KeyboardEvent} event */ event => onRowKey(row, event);
        for (const target of [row, seat]) target.addEventListener(KEYDOWN_EVENT, onKey);
    }

    /** @param {ParentNode} scope */
    function mount(scope) {
        const rails = railsIn(scope);
        console.assert(rails.length <= RAIL_COUNT_MAX, `header: at most ${RAIL_COUNT_MAX} rail per page — a second ${RAIL_SELECTOR} overwrites the first's number`);
        rails.forEach(track);
        rowsIn(scope).forEach(bindRow);
    }

    /** @param {ParentNode} scope @returns {NodeListOf<HTMLElement>} */
    function railsIn(scope) { return /** @type {NodeListOf<HTMLElement>} */ (/** @type {unknown} */ (scope.querySelectorAll(RAIL_SELECTOR))); }

    /** @param {ParentNode} scope @returns {NodeListOf<HTMLElement>} */
    function rowsIn(scope) { return /** @type {NodeListOf<HTMLElement>} */ (/** @type {unknown} */ (scope.querySelectorAll(ROW_SELECTOR))); }

    /** @param {HTMLElement} rail @returns {boolean} */
    function stacked(rail) {
        console.assert(rail instanceof HTMLElement, 'header: stacked answers a rail element — never a selector');
        console.assert(rail.isConnected, 'header: stacked requires a connected rail element');
        const columns = getComputedStyle(rail).gridTemplateColumns.trim();
        console.assert(columns.length > 0 && columns !== GRID_COLUMNS_NONE, `header: stacked requires a grid rail with computed columns — read '${columns}'`);
        return columns.split(GRID_TRACK_SEPARATOR).length === STACK_TRACKS;
    }

    mount(document);

    /** @typedef {{ isOpen: (row: HTMLElement) => boolean, setOpen: (row: HTMLElement, open: boolean) => void, mount: (scope: ParentNode) => void, STACK_BP: number, stacked: (rail: HTMLElement) => boolean }} HeaderKit */
    const host = /** @type {Window & { OpenLoopHeader: HeaderKit }} */ (/** @type {unknown} */ (window));
    host.OpenLoopHeader = { isOpen, setOpen, mount, STACK_BP, stacked };

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    const ISOLATED_RUN = false;

    /** @returns {Promise<void>} */
    function nextPaint() { return new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())); }); }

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

    /** @param {HTMLElement} rail */
    function assertStackPoseForTracks(rail) {
        rail.style.gridTemplateColumns = STACKED_GRID_COLUMNS;
        console.assert(stacked(rail), 'header: one computed track reads as stacked');
        rail.style.gridTemplateColumns = ROW_GRID_COLUMNS;
        console.assert(!stacked(rail), 'header: three computed tracks read as a row');
        rail.style.removeProperty(GRID_TEMPLATE_COLUMNS_PROP);
        console.assert(stacked(rail) === (window.innerWidth <= STACK_BP),
            `header: the bare rail wears the pose its one number says at ${window.innerWidth}px — stacked ${stacked(rail)} (STACK_BP ${STACK_BP})`);
    }

    function checkStackPoseReadsTheTracks() {
        const { host, rail } = probeRail();
        try { assertStackPoseForTracks(rail); } finally { host.remove(); }
        console.log('OK: checkStackPoseReadsTheTracks');
    }

    // MARK: the extension row's own proofs

    /** @typedef {{ host: HTMLElement, rail: HTMLElement, railSeat: HTMLElement, row: HTMLElement, toggle: HTMLElement, field: HTMLElement }} RowProbe */

    /** @param {Element | null} el @param {string} what @returns {HTMLElement} */
    function mustBe(el, what) {
        if (!(el instanceof HTMLElement)) throw new Error(`header sanity: the probe ${what} is malformed`);
        return el;
    }

    /** @returns {RowProbe} */
    function probeRow() {
        const host = document.createElement('div');
        host.style.padding = PROBE_STAGE_PAD;
        host.innerHTML = `<header class="hdr"><div class="hdr-left"><span style="height:${PROBE_SEAT_HEIGHT}">seat</span></div>
            <div class="hdr-right"><button class="btn" type="button" data-size="sm" data-ext-toggle ${ARIA_CONTROLS}="probe-ext" ${ARIA_EXPANDED}="false">row</button></div></header>
            <div class="hdr-ext" id="probe-ext"><input aria-label="probe"></div>`;
        document.body.append(host);
        const q = /** @param {string} selector */ selector => mustBe(host.querySelector(selector), selector);
        return { host, rail: q('header.hdr'), railSeat: q('.hdr-left > span'), row: q('.hdr-ext'), toggle: q('[data-ext-toggle]'), field: q('input') };
    }

    /** @param {HTMLElement} rail @param {HTMLElement} row */
    function assertRowUnderRail(rail, row) {
        const read = getComputedStyle(row).top;
        console.assert(rail.offsetHeight > 0 && read === `${rail.offsetHeight}px`,
            `header: the row sticks at the rail's real height — read ${read}, the rail is ${rail.offsetHeight}px`);
    }

    /** @param {(probe: RowProbe) => void | Promise<void>} run @returns {Promise<void>} */
    async function withRowProbe(run) {
        const saved = document.documentElement.style.getPropertyValue(HDR_VAR);
        const probe = probeRow();
        probe.toggle.style.display = PROBE_SEAT_DISPLAY;
        try { bindRow(probe.row); track(probe.rail); await run(probe); }
        finally { probe.host.remove(); restoreHeight(saved); }
    }

    /** @param {HTMLElement} seat @returns {Promise<void>} */
    async function settleGrown(seat) { seat.style.height = PROBE_SEAT_GROWN_HEIGHT; await nextPaint(); }

    async function checkTheRowSticksUnderTheRail() {
        await withRowProbe(async probe => {
            assertRowUnderRail(probe.rail, probe.row);
            await settleGrown(probe.railSeat);
            assertRowUnderRail(probe.rail, probe.row);
        });
        console.log('OK: the row sticks under the rail');
    }

    async function checkTheRowOpensFromItsToggle() {
        await withRowProbe(probe => {
            mount(probe.host);
            probe.toggle.click();
            assertRowPose(probe, true);
            probe.toggle.click();
            assertRowPose(probe, false);
        });
        console.log('OK: the row opens from its toggle');
    }

    /** @param {RowProbe} probe @param {boolean} open */
    function assertRowPose(probe, open) {
        console.assert(isOpen(probe.row) === open && probe.toggle.getAttribute(ARIA_EXPANDED) === String(open),
            `header: the seat flips its row ${open ? 'open' : 'closed'} and aria-expanded with it`);
    }

    async function checkEscapeClosesAndReturnsFocus() {
        await withRowProbe(probe => {
            setOpen(probe.row, true);
            probe.field.focus();
            pressEscape(probe.field);
            assertUnconsumedEscapeClosed(probe);
            assertTheContentWins(probe);
        });
        console.log('OK: escape closes and returns focus');
    }

    /** @param {HTMLElement} target */
    function pressEscape(target) { target.dispatchEvent(new KeyboardEvent(KEYDOWN_EVENT, { key: ESCAPE_KEY, bubbles: true, cancelable: true })); }

    /** @param {RowProbe} probe */
    function assertUnconsumedEscapeClosed(probe) {
        console.assert(!isOpen(probe.row), 'header: an unconsumed Escape closes the row');
        console.assert(document.activeElement === probe.toggle, 'header: closing returns focus to the seat whenever the row closes');
    }

    /** @param {RowProbe} probe */
    function assertTheContentWins(probe) {
        setOpen(probe.row, true);
        const swallow = /** @param {Event} event */ event => event.preventDefault();
        probe.field.addEventListener(KEYDOWN_EVENT, swallow);
        try { pressEscape(probe.field); } finally { probe.field.removeEventListener(KEYDOWN_EVENT, swallow); }
        console.assert(isOpen(probe.row), 'header: a consumed Escape leaves the row open — the content owns its own keys');
    }

    async function checkEscapeOnToggleClosesRow() {
        await withRowProbe(probe => {
            setOpen(probe.row, true);
            probe.toggle.focus();
            pressEscape(probe.toggle);
            assertRowPose(probe, false);
            assertClosedEscapeIsSilent(probe);
        });
        console.log('OK: escape on toggle closes read-only row');
    }

    /** @param {RowProbe} probe */
    function assertClosedEscapeIsSilent(probe) {
        console.assert(!isOpen(probe.row), 'header: assertClosedEscapeIsSilent starts from a closed row');
        let fired = ZERO_EVENTS;
        const count = () => { fired += 1; };
        probe.row.addEventListener(ROW_EVENT, count);
        try { pressEscape(probe.toggle); } finally { probe.row.removeEventListener(ROW_EVENT, count); }
        console.assert(fired === ZERO_EVENTS, `header: Escape on a closed toggle dispatches no ${ROW_EVENT} — fired ${fired}`);
    }

    function checkRowsMountClean() {
        const before = rowsIn(document).length;
        mount(document);
        console.assert(rowsIn(document).length === before, 'header: mounting again adds no row and throws none');
        console.log(`OK: rows mount clean (${before} on this page)`);
    }

    async function runSanityChecks() {
        await checkHeightFollowsTheRail();
        checkStackPoseReadsTheTracks();
        await checkTheRowSticksUnderTheRail();
        await checkTheRowOpensFromItsToggle();
        await checkEscapeClosesAndReturnsFocus();
        await checkEscapeOnToggleClosesRow();
        checkRowsMountClean();
        console.log('All header sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
