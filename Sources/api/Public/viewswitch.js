(function () {
    'use strict';

    /** @typedef {(view: string) => void} ViewChange */
    /** @typedef {{ onChange?: ViewChange }} ViewSwitchOptions */
    /** @typedef {() => void} ViewSwitchCheck */
    /** @typedef {{ instances: object[] }} InstanceList */
    /** @typedef {{ unread: (instances: object[]) => number, label: (total: number) => string }} CountKit */
    /** @typedef {{ mount: typeof mount, mountIn: typeof mountIn, mark: typeof mark, countUnread: typeof countUnread }} OpenLoopViewSwitchGlobal */

    const NAV_SELECTOR = 'nav.view-switch';
    const SEAT_SELECTOR = 'nav.view-switch a.btn[data-view]';
    const SEAT_COUNT = 3;
    const CURRENT = 'aria-current';
    const PAGE = 'page';
    const PRIMARY_BUTTON = 0;
    const INDEX_VIEW = 'index';
    const IDEAS_VIEW = 'ideas';
    const NOTIFICATIONS_VIEW = 'notifications';
    const BROKEN_VIEW = 'x';
    const COUNT_CLASS = 'vs-count';
    const NOTIFICATIONS_LABEL = 'Notifications';
    const COUNT_HTML = `<span class="${COUNT_CLASS}" hidden aria-hidden="true"></span>`;
    const NO_COUNT = '';
    const COUNT_IN = 'vs-count-in';
    const ARIA_LABEL = 'aria-label';
    const PROBE_COUNT = 3;
    const DISPLAY_NONE = 'none';
    const TRANSPARENT_FILL = 'rgba(0, 0, 0, 0)';
    const WHITE_INK = 'rgb(255, 255, 255)';
    /** @type {WeakSet<HTMLElement>} */
    const mountedNavs = new WeakSet();

    /** @param {ViewSwitchOptions} [options] @returns {ViewSwitchCheck} */
    function mount(options) { return mountIn(document, options); }

    /** @param {ParentNode} scope @param {ViewSwitchOptions} [options] @returns {ViewSwitchCheck} */
    function mountIn(scope, options) {
        // TODO(navigate mode): carry ?instance= onto the two non-current hrefs at mount — whitelist instance, never sanity (a leaked ?sanity=1 runs the suite on the next page).
        const seats = seatsIn(scope);
        if (navAlreadyWired(scope)) return checkOf(scope);
        requireCountKit();
        assertSeatContract(seats);
        bind(seats, options);
        return checkOf(scope);
    }

    /** @param {ParentNode} scope @returns {boolean} */
    function navAlreadyWired(scope) {
        const nav = navIn(scope);
        if (!(nav instanceof HTMLElement)) return false;
        const wired = mountedNavs.has(nav);
        mountedNavs.add(nav);
        return wired;
    }

    /** @param {NodeListOf<HTMLAnchorElement>} seats @param {ViewSwitchOptions} [options] */
    function bind(seats, options) {
        const onChange = options?.onChange;
        if (onChange === undefined) bindCurrentOnly(seats);
        else bindSwap(seats, onChange);
    }

    /** @param {ParentNode} scope @returns {ViewSwitchCheck} */
    function checkOf(scope) { return () => checkIn(scope); }

    /** @param {ParentNode} scope @returns {Element | null} */
    function navIn(scope) { return scope.querySelector(NAV_SELECTOR); }

    /** @param {ParentNode} scope */
    function checkIn(scope) {
        const seats = seatsIn(scope);
        assertSeatContract(seats);
        assertCurrentInk(seats);
        console.log('OK: checkViewSwitch');
        checkCountFace(scope);
    }

    /** @param {ParentNode} scope @returns {NodeListOf<HTMLAnchorElement>} */
    function seatsIn(scope) { return /** @type {NodeListOf<HTMLAnchorElement>} */ (/** @type {unknown} */ (scope.querySelectorAll(SEAT_SELECTOR))); }

    /** @param {NodeListOf<HTMLAnchorElement>} seats */
    function assertSeatContract(seats) { contractFailures(seats).forEach(failure => console.assert(false, `viewswitch: ${failure}`)); }

    /** @param {NodeListOf<HTMLAnchorElement>} seats @returns {string[]} */
    function contractFailures(seats) {
        const failures = seatFailures(seats);
        const marks = [...seats].filter(isCurrent).length;
        if (marks !== 1) failures.push(`exactly one ${CURRENT}="${PAGE}" — found ${marks}`);
        return failures;
    }

    /** @param {NodeListOf<HTMLAnchorElement>} seats @returns {string[]} */
    function seatFailures(seats) {
        if (seats.length !== SEAT_COUNT) return [`exactly ${SEAT_COUNT} seats — found ${seats.length}`];
        const views = new Set();
        /** @type {string[]} */ const failures = [];
        seats.forEach(seat => {
            const view = viewOf(seat);
            if (views.has(view)) failures.push(`duplicate data-view ${view}`);
            views.add(view);
            if (!hrefAgrees(seat, view)) failures.push(`${view}: href is ${seat.getAttribute('href')}, expected ${hrefOf(view)}`);
            failures.push(...countFailures(seat, view));
        });
        return failures;
    }

    /** @param {HTMLAnchorElement} seat @param {string} view @returns {string[]} */
    function countFailures(seat, view) {
        const wanted = view === NOTIFICATIONS_VIEW ? 1 : 0;
        const worn = seat.querySelectorAll(`.${COUNT_CLASS}`).length;
        return worn === wanted ? [] : [`${view} seat wears ${worn} .${COUNT_CLASS} — expected ${wanted}`];
    }

    /** @param {HTMLAnchorElement} seat @returns {string} */
    function viewOf(seat) {
        const view = seat.dataset.view;
        if (view === undefined) throw new Error('viewswitch: every seat needs data-view');
        return view;
    }

    /** @param {string} view @returns {string} */
    function hrefOf(view) { return `${view}.html`; }

    /** @param {Element} seat @returns {boolean} */
    function isCurrent(seat) { return seat.getAttribute(CURRENT) === PAGE; }

    /** @param {Element | undefined} seat @returns {seat is HTMLAnchorElement} */
    function laidOut(seat) { return seat instanceof HTMLAnchorElement && seat.isConnected; }

    /** @param {HTMLAnchorElement} seat @param {string} view @returns {boolean} */
    function hrefAgrees(seat, view) { return seat.getAttribute('href') === hrefOf(view); }

    /** @param {NodeListOf<HTMLAnchorElement>} seats */
    function bindCurrentOnly(seats) {
        const current = [...seats].filter(isCurrent);
        console.assert(current.length === 1, `viewswitch: navigate mode wires exactly one current seat — read ${current.length}`);
        current.forEach(seat => seat.addEventListener('click', onCurrentClick));
    }

    /** @param {NodeListOf<HTMLAnchorElement>} seats @param {ViewChange} onChange */
    function bindSwap(seats, onChange) {
        console.assert(typeof onChange === 'function', `viewswitch: onChange is a function — read ${typeof onChange}`);
        seats.forEach(seat => seat.addEventListener('click', event => onSeatClick(event, seat, onChange)));
    }

    /** @param {MouseEvent} event */
    function onCurrentClick(event) {
        if (isModifiedClick(event)) return;
        event.preventDefault();
    }

    /** @param {MouseEvent} event @param {HTMLAnchorElement} seat @param {ViewChange} onChange */
    function onSeatClick(event, seat, onChange) {
        if (isModifiedClick(event)) return;
        event.preventDefault();
        if (isCurrent(seat)) return;
        moveMark(seat);
        onChange(viewOf(seat));
    }

    /** @param {MouseEvent} event @returns {boolean} */
    function isModifiedClick(event) {
        return event.button !== PRIMARY_BUTTON || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    }

    /** @param {HTMLAnchorElement} seat */
    function moveMark(seat) {
        const nav = seat.closest(NAV_SELECTOR);
        if (!(nav instanceof HTMLElement)) throw new Error('viewswitch: a seat rides the nav');
        nav.querySelectorAll(SEAT_SELECTOR).forEach(other => other.removeAttribute(CURRENT));
        seat.setAttribute(CURRENT, PAGE);
    }

    /** @param {ParentNode} scope @param {string} view */
    function mark(scope, view) {
        const seat = scope.querySelector(`${SEAT_SELECTOR}[data-view="${view}"]`);
        if (!(seat instanceof HTMLAnchorElement)) throw new Error(`viewswitch: a ${view} seat rides the nav — the mark has nowhere to land`);
        moveMark(seat);
        const marked = currentViews(scope).join();
        console.assert(marked === view, `viewswitch: mark() leaves exactly one mark, on ${view} — read '${marked}'`);
    }

    /** @param {NodeListOf<HTMLAnchorElement>} seats */
    function assertCurrentInk(seats) {
        const current = [...seats].find(isCurrent);
        const sibling = [...seats].find(seat => seat !== current);
        if (!laidOut(current) || !laidOut(sibling)) {
            throw new Error('viewswitch: the ink check reads two laid-out seats — the contract names a missing mark, a detached scope computes no face');
        }
        const a = getComputedStyle(current), b = getComputedStyle(sibling);
        console.assert(a.color !== b.color && a.backgroundColor !== b.backgroundColor,
            `viewswitch: the current seat is re-inked — color ${a.color} vs ${b.color}, fill ${a.backgroundColor} vs ${b.backgroundColor}`);
    }

    // MARK: the count

    /** @returns {CountKit} */
    function requireCountKit() {
        const kit = /** @type {Window & { OpenLoopRunningBadge?: Partial<CountKit> }} */ (/** @type {unknown} */ (window)).OpenLoopRunningBadge;
        if (!kit) throw new Error('viewswitch: runningbadge.js failed to load — the count reads the one fleet sum, never a second one');
        const answers = typeof kit.unread === 'function' && typeof kit.label === 'function';
        console.assert(answers, 'viewswitch: the count kit answers unread() and label() — the mount reads both, never a guessed sum');
        if (!answers) throw new Error('viewswitch: the count kit answers unread() and label()');
        return /** @type {CountKit} */ (kit);
    }

    /** @param {ParentNode} scope @param {InstanceList} data */
    function countUnread(scope, data) {
        const seat = unreadSeat(scope), count = countOf(seat), kit = requireCountKit();
        const total = kit.unread(instancesOf(data));
        const digits = total > 0 ? kit.label(total) : NO_COUNT;
        assertCountTotal(total);
        paintCount(count, digits);
        paintName(seat, total);
    }

    /** @param {number} total */
    function assertCountTotal(total) {
        console.assert(Number.isInteger(total) && total >= 0, `viewswitch: the fleet's count is a non-negative integer — read ${total}`);
    }

    /** @param {InstanceList} data @returns {object[]} */
    function instancesOf(data) {
        if (!Array.isArray(data?.instances)) throw new Error('viewswitch: countUnread needs the /api/instances payload — .instances is contract-guaranteed, never a scoped slice');
        return data.instances;
    }

    /** @param {ParentNode} scope @returns {HTMLAnchorElement} */
    function unreadSeat(scope) {
        const seat = scope.querySelector(`${SEAT_SELECTOR}[data-view="${NOTIFICATIONS_VIEW}"]`);
        if (!(seat instanceof HTMLAnchorElement)) throw new Error(`viewswitch: a ${NOTIFICATIONS_VIEW} seat rides the nav — the count has nowhere to live`);
        return seat;
    }

    /** @param {HTMLAnchorElement} seat @returns {HTMLElement} */
    function countOf(seat) {
        const count = seat.querySelector(`.${COUNT_CLASS}`);
        if (!(count instanceof HTMLElement)) throw new Error(`viewswitch: .${COUNT_CLASS} missing — required markup, not an optional skin`);
        return count;
    }

    /** @param {number} total @returns {string} */
    function spokenName(total) { return `${NOTIFICATIONS_LABEL} — ${total} unread`; }

    /** @param {Element} seat @param {number} total */
    function paintName(seat, total) {
        if (total === 0) seat.removeAttribute(ARIA_LABEL);
        else seat.setAttribute(ARIA_LABEL, spokenName(total));
    }

    /** @param {HTMLElement} count @param {string} digits */
    function paintCount(count, digits) {
        const arriving = count.hidden && digits !== NO_COUNT;
        count.textContent = digits;
        count.hidden = digits === NO_COUNT;
        if (arriving) popIn(count);
    }

    /** @param {HTMLElement} count */
    function popIn(count) {
        if (reducedMotion()) return;
        count.classList.remove(COUNT_IN);
        reflowRestart(count);
        count.classList.add(COUNT_IN);
        count.addEventListener('animationend', () => count.classList.remove(COUNT_IN), { once: true });
    }

    /** @param {HTMLElement} el */
    function reflowRestart(el) { void el.offsetWidth; }

    /** @returns {boolean} */
    function reducedMotion() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }

    // MARK: the count's face

    /** @param {ParentNode} scope */
    function checkCountFace(scope) {
        const nav = laidOutNavIn(scope), seat = unreadSeat(scope), parked = parkedFace(nav, seat);
        countUnread(scope, { instances: [{ unreadNotifications: PROBE_COUNT }] });
        assertCountFace(countOf(seat));
        assertThePaintMovesNoBox(nav, seat, parked);
        console.log('OK: count face');
        assertCountRestored(scope);
    }

    /** @param {ParentNode} scope @returns {HTMLElement} */
    function laidOutNavIn(scope) {
        const nav = navIn(scope);
        if (!(nav instanceof HTMLElement)) throw new Error('viewswitch: the count face reads a laid-out nav — a detached scope computes no box');
        return nav;
    }

    /** @param {HTMLElement} nav @param {HTMLElement} seat @param {string} parked */
    function assertThePaintMovesNoBox(nav, seat, parked) {
        console.assert(parkedFace(nav, seat) === parked,
            `viewswitch: a painted count moves no box and re-inks no seat — read ${parkedFace(nav, seat)}, was ${parked}`);
    }

    /** @param {HTMLElement} nav @param {HTMLElement} seat @returns {string} */
    function parkedFace(nav, seat) { return [boxOf(nav), boxOf(seat), ...inkOf(seat)].join(); }

    /** @param {HTMLElement} el @returns {string} */
    function boxOf(el) { return JSON.stringify(el.getBoundingClientRect()); }

    /** @param {HTMLElement} el @returns {string[]} */
    function inkOf(el) { const cs = getComputedStyle(el); return [cs.color, cs.backgroundColor]; }

    /** @param {HTMLElement} count */
    function assertCountFace(count) {
        const cs = getComputedStyle(count);
        console.assert(cs.display !== DISPLAY_NONE && cs.backgroundColor !== TRANSPARENT_FILL && cs.backgroundColor !== WHITE_INK,
            `viewswitch: a painted count wears its own fill — read ${cs.display} on ${cs.backgroundColor}`);
        console.assert(cs.color === WHITE_INK, `viewswitch: the count's digits are white on the red — read ${cs.color}`);
    }

    /** @param {ParentNode} scope */
    function assertCountRestored(scope) {
        const seat = unreadSeat(scope), count = countOf(seat);
        countUnread(scope, { instances: [] });
        console.assert(count.hidden && count.textContent === '' && !seat.hasAttribute(ARIA_LABEL),
            `viewswitch: the probe count is gone — hidden, empty and unnamed, so the seat reads plain ${NOTIFICATIONS_LABEL} (read ${countState(scope)})`);
        console.log('OK: count restore');
    }

    /** @param {ParentNode} host @returns {string} */
    function countState(host) {
        const seat = unreadSeat(host), count = countOf(seat);
        return JSON.stringify([count.hidden, count.textContent, seat.getAttribute(ARIA_LABEL)]);
    }

    const w = /** @type {Window & { OpenLoopViewSwitch: OpenLoopViewSwitchGlobal }} */ (/** @type {unknown} */ (window));
    w.OpenLoopViewSwitch = { mount, mountIn, mark, countUnread };

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    const ISOLATED_RUN = false;
    const PROBE_CAPPED_COUNT = 143;
    const CAPPED_DIGITS = '99+';
    const AT_REST = JSON.stringify([true, '', null]);

    /** @typedef {{ view: string, label: string, count?: string }} ProbeSeat */
    /** @type {ProbeSeat[]} */
    const SEATS = [
        { view: IDEAS_VIEW, label: 'Ideas' },
        { view: INDEX_VIEW, label: 'Projects' },
        { view: NOTIFICATIONS_VIEW, label: NOTIFICATIONS_LABEL, count: COUNT_HTML },
    ];

    /** @param {string} html @returns {HTMLElement} */
    function detachedHost(html) {
        const host = document.createElement('div');
        host.innerHTML = html;
        return host;
    }

    /** @param {ProbeSeat} seat @param {string} current @returns {string} */
    function probeSeat({ view, label, count = NO_COUNT }, current) {
        const markAttr = view === current ? ` ${CURRENT}="${PAGE}"` : '';
        return `<a class="btn" data-view="${view}" href="${hrefOf(view)}"${markAttr}>${label}${count}</a>`;
    }

    /** @param {string} current @param {ProbeSeat[]} [seats] @returns {string} */
    function probeNav(current, seats = SEATS) {
        return `<nav class="view-switch" aria-label="Views">${seats.map(seat => probeSeat(seat, current)).join('')}</nav>`;
    }

    /** @param {string} current @returns {HTMLElement} */
    function probeHost(current) {
        const host = detachedHost(probeNav(current));
        const failures = contractFailures(seatsIn(host));
        console.assert(failures.length === 0, `viewswitch: a sound nav answers no failure — read ${failures.join(' · ')}`);
        return host;
    }

    /** @returns {string} */
    function twoSeatNav() { return probeNav(INDEX_VIEW, SEATS.slice(0, 2)); }

    /** @returns {string} */
    function duplicateNav() { return probeNav(INDEX_VIEW, [SEATS[0], SEATS[1], SEATS[1]]); }

    /** @returns {string} */
    function badHrefNav() { return probeNav(INDEX_VIEW).replace(`href="${hrefOf(IDEAS_VIEW)}"`, `href="${hrefOf(BROKEN_VIEW)}"`); }

    /** @returns {string} */
    function wrongSeatNav() {
        return probeNav(INDEX_VIEW, [SEATS[0], { ...SEATS[1], count: COUNT_HTML }, { ...SEATS[2], count: NO_COUNT }]);
    }

    /** @returns {string} */
    function twiceWornNav() {
        return probeNav(INDEX_VIEW, [SEATS[0], SEATS[1], { ...SEATS[2], count: COUNT_HTML + COUNT_HTML }]);
    }

    /** @returns {string} */
    function bareNav() { return probeNav(INDEX_VIEW, [SEATS[0], SEATS[1], { ...SEATS[2], count: NO_COUNT }]); }

    /** @param {HTMLElement} host @param {string} needle */
    function assertFailure(host, needle) {
        const failures = contractFailures(seatsIn(host));
        console.assert(failures.some(failure => failure.includes(needle)),
            `viewswitch: the broken nav names "${needle}" — read ${failures.join(' · ')}`);
    }

    function checkContract() {
        console.assert(SEATS.length === SEAT_COUNT, `viewswitch: the probe table wears ${SEAT_COUNT} seats, the wearers' count — read ${SEATS.length}`);
        probeHost(INDEX_VIEW);
        assertFailure(detachedHost(twoSeatNav()), `exactly ${SEAT_COUNT} seats`);
        assertFailure(detachedHost(probeNav('none')), 'exactly one aria-current');
        assertFailure(detachedHost(duplicateNav()), 'duplicate data-view');
        assertFailure(detachedHost(badHrefNav()), 'href is');
        console.log('OK: checkContract');
    }

    function checkCountContract() {
        assertFailure(detachedHost(bareNav()), `wears 0 .${COUNT_CLASS}`);
        assertFailure(detachedHost(wrongSeatNav()), `wears 1 .${COUNT_CLASS}`);
        assertFailure(detachedHost(twiceWornNav()), `wears 2 .${COUNT_CLASS}`);
        console.log('OK: count contract');
    }

    function checkCountPaint() {
        const host = probeHost(INDEX_VIEW);
        const painted = JSON.stringify([false, String(PROBE_COUNT), `${NOTIFICATIONS_LABEL} — ${PROBE_COUNT} unread`]);
        countUnread(host, { instances: [] });
        console.assert(countState(host) === AT_REST, `viewswitch: an empty fleet paints nothing — read ${countState(host)}`);
        countUnread(host, { instances: [{ unreadNotifications: PROBE_COUNT }, { unreadNotifications: 0 }] });
        console.assert(countState(host) === painted,
            `viewswitch: ${PROBE_COUNT} unread paints the digit and names the seat — read ${countState(host)}`);
        countUnread(host, { instances: [] });
        console.assert(countState(host) === AT_REST,
            `viewswitch: back to empty — hidden, emptied and unnamed again, so the seat reads plain ${NOTIFICATIONS_LABEL} (read ${countState(host)})`);
        console.log('OK: count paint');
    }

    function checkCountCap() {
        const host = probeHost(INDEX_VIEW);
        const capped = JSON.stringify([false, CAPPED_DIGITS, `${NOTIFICATIONS_LABEL} — ${PROBE_CAPPED_COUNT} unread`]);
        countUnread(host, { instances: [{ unreadNotifications: PROBE_CAPPED_COUNT }] });
        console.assert(countState(host) === capped, `viewswitch: the cap is the digits' and the name stays exact — read ${countState(host)}`);
        console.log('OK: count cap');
    }

    function checkCountInput() {
        const host = probeHost(INDEX_VIEW);
        console.assert(caught(() => countUnread(host, /** @type {InstanceList} */ (/** @type {unknown} */ ({})))).includes('instances'),
            'viewswitch: a payload without .instances throws naming it');
        console.assert(caught(() => countUnread(host, /** @type {InstanceList} */ (/** @type {unknown} */ ({ instances: null })))).includes('instances'),
            'viewswitch: a non-array fleet throws naming it — the seat never reads a guess');
        console.assert(caught(() => countUnread(detachedHost(bareNav()), { instances: [] })).includes(COUNT_CLASS),
            `viewswitch: the count markup is required — a bare nav throws naming .${COUNT_CLASS}`);
        console.assert(caught(() => countUnread(host, { instances: [{ path: '/b' }] })).includes('unreadNotifications'),
            'viewswitch: an instance without unreadNotifications throws naming the field — the seat never reads a defaulted 0');
        console.log('OK: count input');
    }

    /** @param {() => void} fn @returns {string} */
    function caught(fn) { try { fn(); return ''; } catch (e) { return String(e); } }

    /** @param {Element} seat @param {MouseEventInit} [init] @returns {MouseEvent} */
    function clickOn(seat, init) {
        const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: PRIMARY_BUTTON, ...init });
        seat.dispatchEvent(event);
        return event;
    }

    /** @param {HTMLAnchorElement} seat @returns {boolean} */
    function clickIsPrevented(seat) { return clickOn(seat).defaultPrevented; }

    /** @param {ParentNode} scope */
    function disarmSeats(scope) { seatsIn(scope).forEach(seat => seat.removeAttribute('href')); }

    /** @param {ParentNode} scope @returns {string[]} */
    function currentViews(scope) {
        return [...seatsIn(scope)].filter(isCurrent).map(viewOf);
    }

    /** @param {ParentNode} host @returns {{ current: HTMLAnchorElement, sibling: HTMLAnchorElement }} */
    function markedAndNeighbour(host) {
        const seats = [...seatsIn(host)];
        const current = seats.find(isCurrent), sibling = seats.find(seat => !isCurrent(seat));
        if (!(current instanceof HTMLAnchorElement) || !(sibling instanceof HTMLAnchorElement)) {
            throw new Error('viewswitch: the probe needs one marked seat and one unmarked — read the nav it built');
        }
        return { current, sibling };
    }

    function checkNavigateDefault() {
        const host = probeHost(INDEX_VIEW);
        mountIn(host);
        disarmSeats(host);
        const { current, sibling } = markedAndNeighbour(host);
        console.assert(!clickIsPrevented(sibling), 'viewswitch: navigate mode — a non-current seat lets the browser navigate');
        console.assert(clickIsPrevented(current), 'viewswitch: navigate mode — the current seat never reloads its own page');
        console.log('OK: checkNavigateDefault');
    }

    function checkSwapSeam() {
        const host = probeHost(INDEX_VIEW);
        /** @type {string[]} */ const seen = [];
        mountIn(host, { onChange: view => seen.push(view) });
        disarmSeats(host);
        const { sibling } = markedAndNeighbour(host);
        console.assert(clickIsPrevented(sibling) && seen.join() === IDEAS_VIEW,
            'viewswitch: swap mode — the click is taken and the callback gets the stem');
        console.assert(currentViews(host).join() === IDEAS_VIEW, 'viewswitch: swap mode — exactly one mark, on the clicked seat');
        console.log('OK: checkSwapSeam');
    }

    function checkDoubleMount() {
        const host = probeHost(INDEX_VIEW);
        /** @type {string[]} */ const seen = [];
        mountIn(host, { onChange: view => seen.push(view) });
        mountIn(host, { onChange: view => seen.push(`${view}:twice`) });
        disarmSeats(host);
        const { sibling } = markedAndNeighbour(host);
        clickOn(sibling);
        console.assert(seen.length === 1 && seen[0] === IDEAS_VIEW,
            `viewswitch: a second mount binds nothing — the click fired once (read ${seen.join(' · ')})`);
        console.assert(currentViews(host).join() === IDEAS_VIEW, 'viewswitch: one mark moved — the second mount stole no seat');
        console.log('OK: checkDoubleMount');
    }

    function checkModifiedClick() {
        const host = probeHost(INDEX_VIEW);
        /** @type {string[]} */ const seen = [];
        mountIn(host, { onChange: view => seen.push(view) });
        disarmSeats(host);
        const { sibling } = markedAndNeighbour(host);
        const modified = clickOn(sibling, { ctrlKey: true });
        console.assert(!modified.defaultPrevented && seen.length === 0,
            'viewswitch: a modified click is neither taken nor announced — ctrl / meta / shift / alt and middle keep the browser road');
        console.assert(clickIsPrevented(sibling) && seen.join() === IDEAS_VIEW,
            'viewswitch: the primary click is taken and announced — the kit\'s one modifier predicate reads the same keys on both roads');
        console.log('OK: checkModifiedClick');
    }

    function checkMark() {
        const host = probeHost(INDEX_VIEW);
        mark(host, IDEAS_VIEW);
        console.assert(currentViews(host).join() === IDEAS_VIEW,
            `viewswitch: mark() leaves exactly one mark, on the named seat — read '${currentViews(host).join()}'`);
        mark(host, NOTIFICATIONS_VIEW);
        console.assert(currentViews(host).join() === NOTIFICATIONS_VIEW,
            `viewswitch: mark() moves it again with no mount bound — the boot lands without a click (read '${currentViews(host).join()}')`);
        console.log('OK: checkMark');
    }

    function runSanityChecks() {
        checkContract();
        checkCountContract();
        checkCountPaint();
        checkCountCap();
        checkCountInput();
        checkNavigateDefault();
        checkSwapSeam();
        checkDoubleMount();
        checkMark();
        checkModifiedClick();
        console.log('All viewswitch sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
