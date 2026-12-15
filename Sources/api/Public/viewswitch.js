(function () {
    'use strict';

    /** @typedef {() => void | Promise<void>} ViewSwitchCheck */
    /** @typedef {{ instances: object[] }} InstanceList */
    /** @typedef {{ unread: (instances: object[]) => number, label: (total: number) => string }} CountKit */
    /** @typedef {'ideas' | 'index' | 'notifications'} View */
    /** @typedef {'light' | 'dark'} Room */
    /** @typedef {{ canvas: string, nodes: Record<string, string>[] }} RoomFace */
    /** @typedef {Record<Room, RoomFace>} RoomFaces */
    /** @typedef {{ roomProbe: (props: string[], render: (host: HTMLElement) => Element[]) => RoomFaces, assertRoomSplit: (faces: RoomFaces, ink: string[], what: string) => void, assertLightPinTwin: (kitClass: string, props: string[], what: string) => void, ROOMS: Room[] }} SanityKit */
    /** @typedef {{ mount: typeof mount, countUnread: typeof countUnread, settled: typeof settled }} OpenLoopViewSwitchGlobal */
    /** @typedef {Window & { OpenLoopSanity?: Partial<SanityKit>, OpenLoopRunningBadge?: Partial<CountKit>, OpenLoopViewSwitch?: OpenLoopViewSwitchGlobal }} OpenLoopWindow */

    const appWindow = /** @type {OpenLoopWindow} */ (/** @type {unknown} */ (window));

    const NAV_CLASS = 'view-switch';
    const SEAT_BTN_CLASS = 'btn';
    const NAV_SELECTOR = `nav.${NAV_CLASS}`;
    const SEAT_SELECTOR = `${NAV_SELECTOR} a.${SEAT_BTN_CLASS}[data-view]`;
    const SEAT_COUNT = 3;
    const EXPECTED_CURRENT_SEAT_COUNT = 1;
    const NO_COUNT_BADGES = 0;
    const NOTIFICATIONS_BADGE_COUNT = 1;
    const CURRENT = 'aria-current';
    const PAGE = 'page';
    const HREF_ATTR = 'href';
    const PAGE_EXTENSION = '.html';
    const HOME_HREF = '.';
    const CLICK_EVENT = 'click';
    const ANIMATION_END_EVENT = 'animationend';
    const PRIMARY_BUTTON = 0;
    const INDEX_VIEW = 'index';
    const IDEAS_VIEW = 'ideas';
    const NOTIFICATIONS_VIEW = 'notifications';
    const COUNT_CLASS = 'vs-count';
    const NOTIFICATIONS_LABEL = 'Notifications';
    const COUNT_HTML = `<span class="${COUNT_CLASS}" hidden aria-hidden="true"></span>`;
    const NO_COUNT = '';
    const COUNT_IN = 'vs-count-in';
    const COUNT_OUT = 'vs-count-out';
    const EXIT_MS = 120;
    const EXIT_SETTLE_MARGIN_MS = 120;
    const EXIT_SETTLE_MS = EXIT_MS + EXIT_SETTLE_MARGIN_MS;
    const ARIA_LABEL = 'aria-label';
    const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
    const PROBE_COUNT = 3;
    const DISPLAY_NONE = 'none';
    const FLEX_DISPLAY = 'flex';
    const OVERFLOW_VISIBLE = 'visible';
    const PROBE_HOST_TAG = 'div';
    const TRANSPARENT_FILL = 'rgba(0, 0, 0, 0)';
    const WHITE_INK = 'rgb(255, 255, 255)';
    const HAIRLINE = '1px';
    const RADIUS = '8px';
    const SEAT_PAD = '14px';
    const FLUSH = '0px';
    const SOLID = 'solid';
    const NO_GAP = '0px';
    const NO_DECORATION = 'none';
    const FRAME_SIDES = 2;
    const FRAME_TOKEN = '--vs-frame';
    const BG_COLOR_PROP = 'background-color';
    const BORDER_TOP_WIDTH_PROP = 'border-top-width';
    const BORDER_RADIUS_PROP = 'border-radius';
    const TEXT_DECORATION_LINE_PROP = 'text-decoration-line';
    const ANY_LINK = ':any-link';
    const FOCUS_VISIBLE = ':focus-visible';
    const ROOM_LIGHT = 'light';
    const ROOM_DARK = 'dark';
    const ROOM_LIGHT_CLASS = 'room-light';
    const ROOM_DARK_CLASS = 'room-dark';
    const ROOM_SPLIT_LABEL = 'switch body rooms';
    /** @type {ReadonlyArray<Room>} */
    const PROBE_ROOMS = Object.freeze([ROOM_LIGHT, ROOM_DARK]);
    /** @type {Readonly<Record<string, string>>} */
    const FLUSH_SEAT_FACE = Object.freeze({
        [BORDER_TOP_WIDTH_PROP]: FLUSH,
        [BORDER_RADIUS_PROP]: FLUSH,
        [TEXT_DECORATION_LINE_PROP]: NO_DECORATION,
    });
    const BODY_INK = [BG_COLOR_PROP, 'border-top-color', '--vs-surface', '--vs-hairline', '--vs-accent'];
    const BODY_PROPS = [...BODY_INK, ...Object.keys(FLUSH_SEAT_FACE), 'padding-top', FRAME_TOKEN];
    const TWIN_PROPS = [BG_COLOR_PROP, 'border-top-color', BORDER_TOP_WIDTH_PROP, BORDER_RADIUS_PROP, 'padding-top', '--vs-surface', '--vs-hairline', '--vs-accent'];
    const SANITY_BARE_KIT_INDEX = 1;
    const PROBE_WEARER = 0;
    const PROBE_BODY = 1;
    const PROBE_KIT = 2;
    const PROBE_SEATS = 3;
    const CORNER_ARC_AT_45_DEG = 1 - Math.SQRT1_2;
    const MEASURE_TOLERANCE_PX = 0.5;
    const NO_LABEL_WIDTH_PX = 0;
    const RAIL_SELECTOR = '.hdr';
    const BOX_DECIMAL_PLACES = 2;

    /** @returns {ViewSwitchCheck} */
    function mount() { return mountIn(document); }

    /** @param {ParentNode} scope @returns {ViewSwitchCheck} */
    function mountIn(scope) {
        // TODO(navigate mode): carry ?instance= onto the two non-current hrefs at mount — whitelist instance, never sanity (a leaked ?sanity=1 runs the suite on the next page).
        console.assert(typeof scope.querySelectorAll === 'function', 'viewswitch: mountIn requires a ParentNode scope');
        const seats = seatsIn(scope);
        requireCountKit();
        assertSeatContract(seats);
        bindCurrentOnly(seats);
        return checkOf(scope);
    }

    /** @param {ParentNode} scope @returns {ViewSwitchCheck} */
    function checkOf(scope) { return () => checkIn(scope); }

    /** @param {ParentNode} scope @returns {Element | null} */
    function navIn(scope) { return scope.querySelector(NAV_SELECTOR); }

    /** @param {ParentNode} scope */
    async function checkIn(scope) {
        const seats = seatsIn(scope);
        assertSeatContract(seats);
        assertCurrentInk(seats);
        console.log('OK: checkViewSwitch');
        checkBody(scope, seats);
        await checkCountFace(scope);
        checkBoxes(scope);
    }

    /** @param {ParentNode} scope @returns {NodeListOf<HTMLAnchorElement>} */
    function seatsIn(scope) {
        console.assert(typeof scope.querySelectorAll === 'function', 'viewswitch: seatsIn requires a ParentNode scope');
        const seats = scope.querySelectorAll(SEAT_SELECTOR);
        console.assert([...seats].every(seat => seat instanceof HTMLAnchorElement), 'viewswitch: SEAT_SELECTOR must match only HTMLAnchorElement seats');
        return /** @type {NodeListOf<HTMLAnchorElement>} */ (/** @type {unknown} */ (seats));
    }

    /** @param {NodeListOf<HTMLAnchorElement>} seats */
    function assertSeatContract(seats) { contractFailures(seats).forEach(failure => console.assert(false, `viewswitch: ${failure}`)); }

    /** @param {NodeListOf<HTMLAnchorElement>} seats @returns {string[]} */
    function contractFailures(seats) {
        const failures = seatFailures(seats);
        const marks = [...seats].filter(isCurrent).length;
        if (marks !== EXPECTED_CURRENT_SEAT_COUNT) failures.push(`exactly one ${CURRENT}="${PAGE}" — found ${marks}`);
        return failures;
    }

    /** @param {never} value @returns {never} */
    function assertNever(value) {
        console.assert(false, `viewswitch: unhandled case ${JSON.stringify(value)}`);
        throw new Error(`viewswitch: unhandled case ${JSON.stringify(value)}`);
    }

    /** @type {ReadonlySet<string>} */
    const VALID_VIEWS = new Set([IDEAS_VIEW, INDEX_VIEW, NOTIFICATIONS_VIEW]);

    /** @param {string} value @returns {value is View} */
    function isView(value) { return VALID_VIEWS.has(value); }

    /** @param {View} view @returns {number} */
    function wantedCount(view) {
        switch (view) {
            case IDEAS_VIEW: return NO_COUNT_BADGES;
            case INDEX_VIEW: return NO_COUNT_BADGES;
            case NOTIFICATIONS_VIEW: return NOTIFICATIONS_BADGE_COUNT;
        }
        return assertNever(view);
    }

    /** @param {NodeListOf<HTMLAnchorElement>} seats @returns {string[]} */
    function seatFailures(seats) {
        if (seats.length !== SEAT_COUNT) return [`exactly ${SEAT_COUNT} seats — found ${seats.length}`];
        /** @type {Set<string>} */ const views = new Set();
        return [...seats].flatMap(seat => singleSeatFailures(seat, views));
    }

    /** @param {HTMLAnchorElement} seat @param {Set<string>} views @returns {string[]} */
    function singleSeatFailures(seat, views) {
        const view = viewOf(seat);
        /** @type {string[]} */ const failures = [];
        if (views.has(view)) failures.push(`duplicate data-view ${view}`);
        views.add(view);
        if (!isView(view)) return [...failures, `unknown data-view ${view}`];
        if (!hrefAgrees(seat, view)) failures.push(`${view}: href is ${seat.getAttribute(HREF_ATTR)}, expected ${hrefOf(view)}`);
        return [...failures, ...countFailures(seat, view)];
    }

    /** @param {HTMLAnchorElement} seat @param {View} view @returns {string[]} */
    function countFailures(seat, view) {
        const wanted = wantedCount(view);
        const worn = seat.querySelectorAll(`.${COUNT_CLASS}`).length;
        return worn === wanted ? [] : [`${view} seat wears ${worn} .${COUNT_CLASS} — expected ${wanted}`];
    }

    /** @param {HTMLAnchorElement} seat @returns {string} */
    function viewOf(seat) {
        console.assert(seat instanceof HTMLAnchorElement, 'viewswitch: viewOf requires an HTMLAnchorElement');
        const view = seat.dataset.view;
        if (!view) throw new Error('viewswitch: every seat needs non-empty data-view');
        return view;
    }

    /** @param {string} view @returns {string} */
    function hrefOf(view) {
        console.assert(view.length > 0, 'viewswitch: hrefOf requires a non-empty view name');
        console.assert(HOME_HREF.length > 0 && !HOME_HREF.endsWith(PAGE_EXTENSION), `viewswitch: the home view wears the directory — never a ${PAGE_EXTENSION} page`);
        return view === INDEX_VIEW ? HOME_HREF : `${view}${PAGE_EXTENSION}`;
    }

    /** @param {Element} seat @returns {boolean} */
    function isCurrent(seat) { return seat.getAttribute(CURRENT) === PAGE; }

    /** @param {Element | undefined} seat @returns {seat is HTMLAnchorElement} */
    function laidOut(seat) { return seat instanceof HTMLAnchorElement && seat.isConnected; }

    /** @param {HTMLAnchorElement} seat @param {string} view @returns {boolean} */
    function hrefAgrees(seat, view) { return seat.getAttribute(HREF_ATTR) === hrefOf(view); }

    /** @param {NodeListOf<HTMLAnchorElement>} seats */
    function bindCurrentOnly(seats) {
        const current = [...seats].filter(isCurrent);
        console.assert(current.length === EXPECTED_CURRENT_SEAT_COUNT, `viewswitch: navigate mode wires exactly one current seat — read ${current.length}`);
        current.forEach(seat => seat.addEventListener(CLICK_EVENT, onCurrentClick));
    }

    /** @param {MouseEvent} event */
    function onCurrentClick(event) {
        console.assert(event instanceof MouseEvent, 'viewswitch: onCurrentClick expects a MouseEvent');
        if (isModifiedClick(event)) return;
        event.preventDefault();
    }

    /** @param {MouseEvent} event @returns {boolean} */
    function isModifiedClick(event) {
        return event.button !== PRIMARY_BUTTON || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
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

    // MARK: the body

    /** @param {ParentNode} scope @param {NodeListOf<HTMLAnchorElement>} seats */
    function checkBody(scope, seats) {
        const nav = laidOutNavIn(scope);
        assertBodyGeometry(nav, seats);
        console.log('OK: switch body');
        checkBodyRooms(scope);
    }

    /** @param {HTMLElement} nav @param {NodeListOf<HTMLAnchorElement>} seats */
    function assertBodyGeometry(nav, seats) {
        console.assert(nav.isConnected && seats.length === SEAT_COUNT && laidOut(seats[0]),
            'viewswitch: assertBodyGeometry requires a connected nav and laid-out seats');
        assertOneBody(nav, seats[0]);
        assertFlushSeats(seats);
        assertSeatsFit(seats);
        assertFocusInside(nav, seats);
    }

    /** @param {NodeListOf<HTMLAnchorElement>} seats */
    function assertSeatsFit(seats) {
        console.assert(seats.length === SEAT_COUNT, `viewswitch: assertSeatsFit requires ${SEAT_COUNT} seats — read ${seats.length}`);
        const reads = [...seats].map(seatLabelRead);
        console.assert(reads.every(read => read.fits),
            `viewswitch: every seat keeps its label inside its box at this width — read ${reads.map(read => read.read).join(' · ')}`);
    }

    /** @param {HTMLAnchorElement} seat @returns {{ fits: boolean, read: string }} */
    function seatLabelRead(seat) {
        console.assert(seat instanceof HTMLAnchorElement && seat.isConnected, 'viewswitch: seatLabelRead requires a connected anchor seat');
        const cs = getComputedStyle(seat);
        const contentBox = seat.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
        const label = labelWidth(seat);
        console.assert(Number.isFinite(label),
            `viewswitch: the label measure reads a finite width — read ${label}`);
        const fits = label > NO_LABEL_WIDTH_PX && label <= contentBox + MEASURE_TOLERANCE_PX;
        return { fits, read: `${viewOf(seat)} ${Math.round(label)}px label in ${Math.round(contentBox)}px` };
    }

    /** @param {ChildNode} node @returns {node is Text} */
    function isLabelText(node) { return node instanceof Text && node.textContent.trim() !== ''; }

    /** @param {Text} text @returns {{ lead: number, length: number }} */
    function visibleSpan(text) {
        console.assert(text instanceof Text && typeof text.textContent === 'string',
            'viewswitch: visibleSpan requires a Text node');
        const raw = text.textContent;
        return { lead: raw.length - raw.trimStart().length, length: raw.trim().length };
    }

    /** @param {HTMLAnchorElement} seat @returns {number} */
    function labelWidth(seat) {
        const text = [...seat.childNodes].find(isLabelText);
        if (!text) throw new Error('viewswitch: the label measure reads the seat\'s label text node — a seat with no label text is a contract break');
        const { lead, length } = visibleSpan(text);
        const range = document.createRange();
        range.setStart(text, lead);
        range.setEnd(text, lead + length);
        const width = range.getBoundingClientRect().width;
        console.assert(Number.isFinite(width), `viewswitch: the label measure reads a finite width — read ${width}`);
        return width;
    }

    /** @param {HTMLElement} nav @param {HTMLAnchorElement} seat */
    function assertOneBody(nav, seat) {
        const cs = getComputedStyle(nav);
        const framePx = px(cs.getPropertyValue(FRAME_TOKEN));
        const borderPx = px(cs.borderTopWidth);
        console.assert(framePx > 0 && borderPx > 0, `viewswitch: body frame and hairline must be positive — read ${framePx}px / ${borderPx}px`);
        assertBodyFace(cs);
        assertFrameMaths(nav, seat, FRAME_SIDES * (framePx + borderPx));
    }

    /** @param {CSSStyleDeclaration} cs */
    function assertBodyFace(cs) {
        console.assert(cs.borderTopWidth === HAIRLINE && cs.borderTopStyle === SOLID && cs.borderTopColor !== cs.backgroundColor,
            `viewswitch: the body wears one hairline of its own ink — read ${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor} on ${cs.backgroundColor}`);
        console.assert(allCornersMatchRadius(cs) && cs.columnGap === NO_GAP && cs.overflow === OVERFLOW_VISIBLE && cs.backgroundColor !== TRANSPARENT_FILL,
            `viewswitch: one corner on all four, no gap, nothing clipped, a painted plate — read ${cs.borderTopLeftRadius} · gap ${cs.columnGap} · overflow ${cs.overflow} · ${cs.backgroundColor}`);
    }

    /** @param {CSSStyleDeclaration} cs @returns {boolean} */
    function allCornersMatchRadius(cs) {
        const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
        return radii.every(radius => radius === RADIUS);
    }

    /** @param {HTMLElement} nav @param {HTMLAnchorElement} seat @param {number} expectedFrameSpan */
    function assertFrameMaths(nav, seat, expectedFrameSpan) {
        const navBox = nav.getBoundingClientRect();
        const seatBox = seat.getBoundingClientRect();
        console.assert(expectedFrameSpan > 0 && navBox.width > 0 && seatBox.height > 0, 'viewswitch: assertFrameMaths requires laid-out non-zero boxes');
        const tall = navBox.height - seatBox.height;
        const wide = navBox.width - subpixelSeatsWidth(nav);
        const holds = Math.abs(tall - expectedFrameSpan) <= MEASURE_TOLERANCE_PX && Math.abs(wide - expectedFrameSpan) <= MEASURE_TOLERANCE_PX;
        console.assert(holds,
            `viewswitch: the frame is geometry, not decoration — ${FRAME_SIDES}×(frame + hairline) around the seats on both axes — read ${tall}px tall, ${wide}px wide, want ${expectedFrameSpan}px`);
    }

    /** @param {HTMLElement} nav @returns {number} */
    function subpixelSeatsWidth(nav) { return [...seatsIn(nav)].reduce((sum, seat) => sum + seat.getBoundingClientRect().width, 0); }

    /** @param {NodeListOf<HTMLAnchorElement>} seats */
    function assertFlushSeats(seats) {
        const faces = [...seats].map(seatFace);
        console.assert(faces.every(face => face.flush),
            `viewswitch: every seat wears no border, corner, fill or underline of its own, and keeps its ${SEAT_PAD} of breathing room — read ${faces.map(face => face.read).join(' | ')}`);
        assertSeatsTouch(seats);
        assertOneAccentInkedSeat(seats);
    }

    /** @param {HTMLAnchorElement} seat @returns {{ flush: boolean, read: string }} */
    function seatFace(seat) {
        console.assert(seat instanceof HTMLAnchorElement && seat.isConnected, 'viewswitch: seatFace requires a connected anchor seat');
        const cs = getComputedStyle(seat);
        const flushProps = Object.entries(FLUSH_SEAT_FACE).every(([prop, want]) => cs.getPropertyValue(prop) === want);
        const chrome = flushProps && cs.paddingTop === FLUSH && cs.paddingLeft === SEAT_PAD;
        const rest = isCurrent(seat) || cs.backgroundColor === TRANSPARENT_FILL;
        const read = `${viewOf(seat)} ${[cs.borderTopWidth, cs.borderRadius, cs.paddingLeft, cs.textDecorationLine, cs.backgroundColor].join('/')}`;
        return { flush: chrome && rest, read };
    }

    /** @param {NodeListOf<HTMLAnchorElement>} seats */
    function assertSeatsTouch(seats) {
        const all = [...seats];
        console.assert(all.length === SEAT_COUNT, `viewswitch: assertSeatsTouch requires ${SEAT_COUNT} seats — read ${all.length}`);
        const gaps = all.slice(1).map((seat, i) => seat.getBoundingClientRect().left - all[i].getBoundingClientRect().right);
        console.assert(gaps.every(gap => Math.abs(gap) <= MEASURE_TOLERANCE_PX),
            `viewswitch: adjacent seats touch — no gutter, no divider — read ${gaps.map(gap => `${gap}px`).join(' · ')}`);
    }

    /** @param {NodeListOf<HTMLAnchorElement>} seats */
    function assertOneAccentInkedSeat(seats) {
        const current = [...seats].find(isCurrent);
        if (!current) throw new Error('viewswitch: the selection check reads one marked seat — the contract names a missing mark');
        const accent = getComputedStyle(current).color;
        const inked = [...seats].filter(seat => getComputedStyle(seat).color === accent);
        console.assert(inked.length === EXPECTED_CURRENT_SEAT_COUNT && inked[0] === current,
            `viewswitch: exactly one seat wears the accent ink, and it is the marked one — read ${inked.length} seat(s) in ${accent}`);
    }

    /** @param {HTMLElement} nav @param {NodeListOf<HTMLAnchorElement>} seats */
    function assertFocusInside(nav, seats) {
        console.assert(seats.length === SEAT_COUNT, `viewswitch: assertFocusInside requires ${SEAT_COUNT} seats — read ${seats.length}`);
        const read = [...seats].map(seat => ringInside(nav, seat));
        console.assert(read.every(Boolean), `viewswitch: every seat's focus ring stays inside the body, corners included — read ${read.join(' · ')}`);
    }

    /** @param {HTMLElement} nav @param {HTMLAnchorElement} seat @returns {boolean} */
    function ringInside(nav, seat) {
        seat.focus();
        const inside = ringClears(nav, seat);
        seat.blur();
        return inside;
    }

    /** @param {HTMLElement} nav @param {HTMLAnchorElement} seat @returns {boolean} */
    function ringClears(nav, seat) {
        console.assert(nav.isConnected && seat.isConnected, 'viewswitch: ringClears requires a connected nav and seat');
        const cs = getComputedStyle(seat);
        const body = getComputedStyle(nav);
        const reach = px(cs.outlineWidth) + px(cs.outlineOffset);
        const inset = px(body.paddingTop) + px(body.borderTopWidth);
        return seat.matches(FOCUS_VISIBLE) && reach > 0 && reach <= inset && inset - reach >= px(body.borderTopLeftRadius) * CORNER_ARC_AT_45_DEG;
    }

    /** @param {string} read @returns {number} */
    function px(read) {
        console.assert(typeof read === 'string', 'viewswitch: px requires a CSS length string');
        const value = parseFloat(read);
        if (!Number.isFinite(value)) throw new Error(`viewswitch: '${read.trim()}' is a px length — the frame and the ring read numbers, never guesses`);
        return value;
    }

    // MARK: the body's rooms

    /** @param {ParentNode} scope */
    function checkBodyRooms(scope) {
        const kit = requireSanityKit();
        const faces = kit.roomProbe(BODY_PROPS, host => bodyProbe(host, scope));
        kit.assertRoomSplit(faces, BODY_INK, ROOM_SPLIT_LABEL);
        assertWearerIsTheBareBody(faces, kit.ROOMS);
        assertSeatsFlushInBothRooms(faces, kit.ROOMS);
        assertScopeLeaksNothing(faces, kit.ROOMS);
        kit.assertLightPinTwin(NAV_CLASS, TWIN_PROPS, ROOM_SPLIT_LABEL);
        console.log(`OK: ${ROOM_SPLIT_LABEL} (${kit.ROOMS.join(' · ')} — the bare body in both, the wearer beside it)`);
    }

    /** @param {HTMLElement} host */
    function applyShrinkWrapFlex(host) {
        console.assert(host instanceof HTMLElement, 'viewswitch: applyShrinkWrapFlex requires an HTMLElement host');
        host.style.display = FLEX_DISPLAY;
    }

    /** @param {HTMLElement} host @param {ParentNode} scope @returns {Element[]} */
    function bodyProbe(host, scope) {
        console.assert(PROBE_BODY === SANITY_BARE_KIT_INDEX, 'viewswitch: sanity.js assertRoomSplit reads the bare kit at nodes[1]');
        applyShrinkWrapFlex(host);
        host.innerHTML = laidOutNavIn(scope).outerHTML;
        const nav = host.firstElementChild;
        if (!(nav instanceof HTMLElement)) throw new Error('viewswitch: the body probe answers the wearer nav — a detached scope computes no face');
        const nodes = [nav, bareKitIn(host, NAV_CLASS), bareKitIn(host, SEAT_BTN_CLASS), ...host.querySelectorAll(SEAT_SELECTOR)];
        console.assert(nodes.length === PROBE_SEATS + SEAT_COUNT, `viewswitch: bodyProbe expects ${PROBE_SEATS + SEAT_COUNT} nodes — read ${nodes.length}`);
        return nodes;
    }

    /** @param {HTMLElement} host @param {string} className @returns {HTMLElement} */
    function bareKitIn(host, className) {
        const kit = document.createElement(PROBE_HOST_TAG);
        kit.className = className;
        host.append(kit);
        return kit;
    }

    /** @param {RoomFaces} faces @param {Room} room @param {number} index @param {string} what @returns {Record<string, string>} */
    function probeNode(faces, room, index, what) {
        console.assert(index >= 0 && room in faces, `viewswitch: probeNode requires valid room and index — read ${room}[${index}]`);
        const node = faces[room].nodes[index];
        if (node === undefined) throw new Error(`viewswitch: the body probe missed ${what} in the ${room} room`);
        return node;
    }

    /** @param {RoomFaces} faces @param {Room[]} rooms */
    function assertWearerIsTheBareBody(faces, rooms) {
        console.assert(rooms.length === PROBE_ROOMS.length, `viewswitch: expected ${PROBE_ROOMS.length} rooms, got ${rooms.length}`);
        for (const room of rooms) {
            const wearer = probeNode(faces, room, PROBE_WEARER, 'the wearer nav');
            const bare = probeNode(faces, room, PROBE_BODY, 'the bare body');
            const drift = TWIN_PROPS.filter(prop => wearer[prop] !== bare[prop]);
            console.assert(drift.length === 0, `viewswitch: the wearer's nav is the bare body beside it in the ${room} room — differs on ${drift.join(', ')}`);
        }
    }

    /** @param {Record<string, string>} seat @returns {boolean} */
    function isSeatFlush(seat) {
        const expected = Object.entries(FLUSH_SEAT_FACE);
        console.assert(expected.every(([prop]) => prop in seat), 'viewswitch: seat face missing flush probe property');
        return expected.every(([prop, want]) => seat[prop] === want);
    }

    /** @param {RoomFaces} faces @param {Room[]} rooms */
    function assertSeatsFlushInBothRooms(faces, rooms) {
        console.assert(rooms.length === PROBE_ROOMS.length, `viewswitch: expected ${PROBE_ROOMS.length} rooms, got ${rooms.length}`);
        for (const room of rooms) {
            const seats = faces[room].nodes.slice(PROBE_SEATS);
            const flush = seats.length === SEAT_COUNT && seats.every(isSeatFlush);
            const painted = seats.filter(seat => seat[BG_COLOR_PROP] !== TRANSPARENT_FILL).length;
            console.assert(flush && painted === EXPECTED_CURRENT_SEAT_COUNT,
                `viewswitch: the seats stay flush and underline-free in the ${room} room — no border, no corner, no underline, one painted seat — read ${seats.length} seat(s), ${painted} painted, flush ${flush}`);
        }
    }

    /** @param {RoomFaces} faces @param {Room[]} rooms */
    function assertScopeLeaksNothing(faces, rooms) {
        console.assert(rooms.length === PROBE_ROOMS.length, `viewswitch: expected ${PROBE_ROOMS.length} rooms, got ${rooms.length}`);
        const kits = rooms.map(room => ({ room, btn: probeNode(faces, room, PROBE_KIT, 'the bare .btn') }));
        const read = kits.map(({ room, btn }) => `${room} ${btn[BORDER_TOP_WIDTH_PROP]} ${btn[BORDER_RADIUS_PROP]}`);
        const keeps = kits.every(({ btn }) => btn[BORDER_TOP_WIDTH_PROP] === HAIRLINE && btn[BORDER_RADIUS_PROP] === RADIUS);
        console.assert(keeps, `viewswitch: the seat scope leaks nothing — a bare .btn beside the nav keeps the kit's chrome in both rooms — read ${read.join(' · ')}`);
    }

    /** @returns {SanityKit} */
    function requireSanityKit() {
        const kit = appWindow.OpenLoopSanity;
        if (!kit) throw new Error('viewswitch: sanity.js failed to load — the body\'s rooms read roomProbe, never a second copy');
        return /** @type {SanityKit} */ (kit);
    }

    // MARK: the count

    /** @returns {CountKit} */
    function requireCountKit() {
        const kit = appWindow.OpenLoopRunningBadge;
        if (!kit) throw new Error('viewswitch: runningbadge.js failed to load — the count reads the one fleet sum, never a second one');
        const answers = typeof kit.unread === 'function' && typeof kit.label === 'function';
        console.assert(answers, 'viewswitch: the count kit answers unread() and label() — the mount reads both, never a guessed sum');
        if (!answers) throw new Error('viewswitch: the count kit answers unread() and label()');
        return /** @type {CountKit} */ (kit);
    }

    /** @param {ParentNode} scope @param {InstanceList} data */
    function countUnread(scope, data) {
        const seat = unreadSeat(scope);
        const count = countOf(seat);
        const kit = requireCountKit();
        const total = kit.unread(instancesOf(data));
        assertCountTotal(total);
        paintCount(count, total > 0 ? kit.label(total) : NO_COUNT);
        paintName(seat, total);
    }

    /** @param {number} total */
    function assertCountTotal(total) {
        console.assert(Number.isInteger(total) && total >= 0, `viewswitch: the fleet's count is a non-negative integer — read ${total}`);
    }

    /** @param {InstanceList} data @returns {object[]} */
    function instancesOf(data) {
        if (!data || !Array.isArray(data.instances)) throw new Error('viewswitch: countUnread needs the /api/instances payload — .instances is contract-guaranteed, never a scoped slice');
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

    /** @param {number} fleetTotal @returns {string} */
    function spokenName(fleetTotal) { return `${NOTIFICATIONS_LABEL} — ${fleetTotal} unread`; }

    /** @param {Element} seat @param {number} fleetTotal */
    function paintName(seat, fleetTotal) {
        assertCountTotal(fleetTotal);
        if (fleetTotal === 0) seat.removeAttribute(ARIA_LABEL);
        else seat.setAttribute(ARIA_LABEL, spokenName(fleetTotal));
    }

    /** @param {HTMLElement} count @param {string} digits */
    function paintCount(count, digits) {
        console.assert(count instanceof HTMLElement && typeof digits === 'string', 'viewswitch: paintCount requires a badge element and digit string');
        if (ridesTheExit(count, digits)) return withdraw(count);
        const arriving = count.hidden && digits !== NO_COUNT;
        count.classList.remove(COUNT_OUT);
        count.textContent = digits;
        count.hidden = digits === NO_COUNT;
        if (arriving) popIn(count);
    }

    /** @param {HTMLElement} count @param {string} digits @returns {boolean} */
    function ridesTheExit(count, digits) { return digits === NO_COUNT && !count.hidden && !reducedMotion(); }

    /** @param {HTMLElement} count */
    function popIn(count) {
        console.assert(count instanceof HTMLElement && !count.hidden, 'viewswitch: popIn animates a visible count badge');
        if (reducedMotion()) return;
        count.classList.remove(COUNT_IN);
        reflowRestart(count);
        count.classList.add(COUNT_IN);
        count.addEventListener(ANIMATION_END_EVENT, () => count.classList.remove(COUNT_IN), { once: true });
    }

    /** @param {HTMLElement} el */
    function reflowRestart(el) { void el.offsetWidth; }

    /** @param {HTMLElement} count */
    function withdraw(count) {
        console.assert(count instanceof HTMLElement && !count.hidden, 'viewswitch: withdraw animates a visible count badge');
        if (count.classList.contains(COUNT_OUT)) return;
        count.classList.remove(COUNT_IN);
        reflowRestart(count);
        count.classList.add(COUNT_OUT);
        count.addEventListener(ANIMATION_END_EVENT, () => settleCount(count), { once: true });
        setTimeout(() => settleCount(count), EXIT_MS);
    }

    /** @param {HTMLElement} count */
    function settleCount(count) {
        console.assert(count instanceof HTMLElement, 'viewswitch: settleCount requires a badge element');
        if (!count.classList.contains(COUNT_OUT)) return;
        count.classList.remove(COUNT_OUT);
        count.textContent = NO_COUNT;
        count.hidden = true;
    }

    /** @returns {Promise<void>} */
    function settled() { return new Promise(resolve => setTimeout(resolve, EXIT_SETTLE_MS)); }

    /** @returns {boolean} */
    function reducedMotion() { return window.matchMedia(REDUCED_MOTION_QUERY).matches; }

    // MARK: the count's face

    /** @param {ParentNode} scope */
    async function checkCountFace(scope) {
        const nav = laidOutNavIn(scope), seat = unreadSeat(scope), parked = parkedFace(nav, seat);
        countUnread(scope, PROBE_FLEET);
        assertCountFace(countOf(seat));
        assertBadgeOnTheCorner(nav, seat);
        assertThePaintMovesNoBox(nav, seat, parked);
        console.log('OK: count face');
        await assertCountRestored(scope);
    }

    /** @param {HTMLElement} nav @param {HTMLAnchorElement} seat */
    function assertBadgeOnTheCorner(nav, seat) {
        const overhang = badgeOverhang(nav, seat, countOf(seat));
        console.assert(overhang.right > 0 && overhang.top < 0 && overhang.neighbour > 0,
            `viewswitch: the painted count overhangs the body's top-right corner and never crosses into the neighbour — read right ${overhang.right}px, top ${overhang.top}px, ${overhang.neighbour}px clear of ${overhang.view}`);
    }

    /** @param {HTMLElement} seat @param {HTMLElement} count @returns {{ left: number, top: number, right: number }} */
    function untransformedBadgeBox(seat, count) {
        console.assert(count.isConnected && !count.hidden && count.offsetWidth > 0, 'viewswitch: untransformedBadgeBox requires a visible painted badge');
        const seatBox = seat.getBoundingClientRect();
        const left = seatBox.left + count.offsetLeft;
        const top = seatBox.top + count.offsetTop;
        return { left, top, right: left + count.offsetWidth };
    }

    /** @param {HTMLElement} nav @param {HTMLElement} seat @param {HTMLElement} count @returns {{ right: number, top: number, neighbour: number, view: string }} */
    function badgeOverhang(nav, seat, count) {
        const body = nav.getBoundingClientRect();
        const badge = untransformedBadgeBox(seat, count);
        const before = neighbourOf(seat);
        return { right: badge.right - body.right, top: badge.top - body.top, neighbour: badge.left - before.right, view: before.view };
    }

    /** @param {HTMLElement} seat @returns {{ right: number, view: string }} */
    function neighbourOf(seat) {
        const before = seat.previousElementSibling;
        if (!(before instanceof HTMLAnchorElement)) throw new Error('viewswitch: the notifications seat needs a preceding anchor neighbour');
        return { right: before.getBoundingClientRect().right, view: viewOf(before) };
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
        console.assert(count.isConnected && !count.hidden, 'viewswitch: assertCountFace requires a visible connected badge');
        const cs = getComputedStyle(count);
        console.assert(cs.display !== DISPLAY_NONE && cs.backgroundColor !== TRANSPARENT_FILL && cs.backgroundColor !== WHITE_INK,
            `viewswitch: a painted count wears its own fill — read ${cs.display} on ${cs.backgroundColor}`);
        console.assert(cs.color === WHITE_INK, `viewswitch: the count's digits are white on the red — read ${cs.color}`);
    }

    /** @param {ParentNode} scope */
    async function assertCountRestored(scope) {
        const seat = unreadSeat(scope);
        const count = countOf(seat);
        countUnread(scope, EMPTY_FLEET);
        await settled();
        console.assert(count.hidden && count.textContent === NO_COUNT && !seat.hasAttribute(ARIA_LABEL),
            `viewswitch: the probe count is gone — hidden, empty and unnamed, so the seat reads plain ${NOTIFICATIONS_LABEL} (read ${countState(scope)})`);
        console.log('OK: count restore');
    }

    /** @param {ParentNode} host @returns {string} */
    function countState(host) {
        const seat = unreadSeat(host);
        const count = countOf(seat);
        return JSON.stringify([count.hidden, count.textContent, seat.getAttribute(ARIA_LABEL)]);
    }

    // MARK: the box

    /** @param {number} value @returns {number} */
    function roundToBoxDecimals(value) {
        console.assert(Number.isFinite(value), 'viewswitch: roundToBoxDecimals requires a finite value');
        const place = 10 ** BOX_DECIMAL_PLACES;
        return Math.round(value * place) / place;
    }

    /** @param {DOMRect} box @returns {string} */
    function serializeBox(box) {
        console.assert(Number.isFinite(box.left) && Number.isFinite(box.top) && Number.isFinite(box.width) && Number.isFinite(box.height),
            'viewswitch: serializeBox requires a finite box');
        return JSON.stringify({ left: roundToBoxDecimals(box.left), top: roundToBoxDecimals(box.top), width: roundToBoxDecimals(box.width), height: roundToBoxDecimals(box.height) });
    }

    /** @param {HTMLAnchorElement} seat @returns {boolean} */
    function isIdeasSeat(seat) { return viewOf(seat) === IDEAS_VIEW; }

    /** @param {NodeListOf<HTMLAnchorElement>} seats @returns {HTMLAnchorElement} */
    function ideasSeatIn(seats) {
        console.assert([...seats].every(seat => seat instanceof HTMLAnchorElement), 'viewswitch: ideasSeatIn requires HTMLAnchorElement seats');
        const seat = [...seats].find(isIdeasSeat);
        if (!seat || !seat.isConnected) throw new Error('viewswitch: the box check reads the Ideas seat — a missing, detached seat is a contract break');
        return seat;
    }

    /** @param {HTMLElement} nav @returns {HTMLElement} */
    function switchRail(nav) {
        console.assert(nav instanceof HTMLElement && nav.isConnected, 'viewswitch: switchRail requires a connected nav');
        const rail = nav.closest(RAIL_SELECTOR);
        if (!(rail instanceof HTMLElement) || !rail.isConnected) throw new Error('viewswitch: the box check reads the rail that carries the switch — the switch wears the rail');
        return rail;
    }

    /** @param {HTMLElement} rail @param {Room} room */
    function setRoomClass(rail, room) {
        console.assert(rail instanceof HTMLElement && rail.isConnected, 'viewswitch: setRoomClass requires a connected rail');
        console.assert(PROBE_ROOMS.includes(room), `viewswitch: setRoomClass requires a room in PROBE_ROOMS — read ${room}`);
        rail.classList.remove(ROOM_LIGHT_CLASS, ROOM_DARK_CLASS);
        rail.classList.add(roomClass(room));
    }

    /** @param {HTMLElement} nav @param {HTMLAnchorElement} seat @param {Room} room */
    function printBoxes(nav, seat, room) {
        console.assert(nav instanceof HTMLElement && nav.isConnected, 'viewswitch: printBoxes requires a connected nav');
        console.assert(seat instanceof HTMLAnchorElement && seat.isConnected, 'viewswitch: printBoxes requires a connected seat');
        console.assert(PROBE_ROOMS.includes(room), `viewswitch: printBoxes prints a room in PROBE_ROOMS — read ${room}`);
        console.log(`OK: switch box ${room} ${serializeBox(nav.getBoundingClientRect())}`);
        console.log(`OK: ideas seat box ${room} ${serializeBox(seat.getBoundingClientRect())}`);
    }

    /** @param {HTMLElement} rail @param {HTMLElement} nav @param {HTMLAnchorElement} seat @param {Room} room */
    function measureBoxInRoom(rail, nav, seat, room) {
        console.assert(rail instanceof HTMLElement && rail.isConnected, 'viewswitch: measureBoxInRoom requires a connected rail');
        const saved = rail.className;
        try {
            setRoomClass(rail, room);
            printBoxes(nav, seat, room);
        } finally { rail.className = saved; }
    }

    /** @param {ParentNode} scope */
    function checkBoxes(scope) {
        console.assert(PROBE_ROOMS.length > 0, 'viewswitch: PROBE_ROOMS must list at least one room');
        const nav = laidOutNavIn(scope);
        const seat = ideasSeatIn(seatsIn(scope));
        const rail = switchRail(nav);
        for (const room of PROBE_ROOMS) measureBoxInRoom(rail, nav, seat, room);
    }

    appWindow.OpenLoopViewSwitch = { mount, countUnread, settled };

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    const ISOLATED_RUN = false;
    const BROKEN_VIEW = 'x';
    const NO_CURRENT_VIEW = 'none';
    const TRUNCATED_SEAT_COUNT = SEAT_COUNT - 1;
    const PROBE_CAPPED_COUNT = 143;
    const CAPPED_DIGITS = '99+';
    const AT_REST = JSON.stringify([true, NO_COUNT, null]);
    const PROBE_FLEET = { instances: [{ unreadNotifications: PROBE_COUNT }] };
    const EMPTY_FLEET = { instances: [] };
    const NOT_LINK_READ = 'not-link';

    /** @typedef {View | 'none'} ProbeCurrent */
    /** @typedef {{ view: View, label: string, count?: string }} ProbeSeat */
    /** @type {ProbeSeat[]} */
    const SEATS = [
        { view: IDEAS_VIEW, label: 'Ideas' },
        { view: INDEX_VIEW, label: 'Projects' },
        { view: NOTIFICATIONS_VIEW, label: NOTIFICATIONS_LABEL, count: COUNT_HTML },
    ];

    /** @param {string} html @returns {HTMLElement} */
    function detachedHost(html) {
        const host = document.createElement(PROBE_HOST_TAG);
        host.innerHTML = html;
        return host;
    }

    /** @param {ProbeSeat} seat @param {ProbeCurrent} current @returns {string} */
    function probeSeat({ view, label, count = NO_COUNT }, current) {
        const markAttr = view === current ? ` ${CURRENT}="${PAGE}"` : '';
        return `<a class="${SEAT_BTN_CLASS}" data-view="${view}" ${HREF_ATTR}="${hrefOf(view)}"${markAttr}>${label}${count}</a>`;
    }

    /** @param {ProbeCurrent} current @param {ProbeSeat[]} [seats] @returns {string} */
    function probeNav(current, seats = SEATS) {
        return `<nav class="${NAV_CLASS}" aria-label="Views">${seats.map(seat => probeSeat(seat, current)).join('')}</nav>`;
    }

    /** @param {View} current @returns {HTMLElement} */
    function probeHost(current) {
        const host = detachedHost(probeNav(current));
        const failures = contractFailures(seatsIn(host));
        console.assert(failures.length === 0, `viewswitch: a sound nav answers no failure — read ${failures.join(' · ')}`);
        return host;
    }

    /** @returns {string} */
    function twoSeatNav() { return probeNav(INDEX_VIEW, SEATS.slice(0, TRUNCATED_SEAT_COUNT)); }

    /** @returns {string} */
    function duplicateNav() { return probeNav(INDEX_VIEW, [SEATS[0], SEATS[1], SEATS[1]]); }

    /** @returns {string} */
    function badHrefNav() { return probeNav(INDEX_VIEW).replace(`${HREF_ATTR}="${hrefOf(IDEAS_VIEW)}"`, `${HREF_ATTR}="${hrefOf(BROKEN_VIEW)}"`); }

    /** @returns {string} */
    function unknownViewNav() { return probeNav(INDEX_VIEW).replace(`data-view="${IDEAS_VIEW}"`, `data-view="${BROKEN_VIEW}"`); }

    /** @returns {string} */
    function wrongSeatNav() {
        return probeNav(INDEX_VIEW, [SEATS[0], { ...SEATS[1], count: COUNT_HTML }, { ...SEATS[2], count: NO_COUNT }]);
    }

    /** @returns {string} */
    function twiceWornNav() {
        return probeNav(INDEX_VIEW, [SEATS[0], SEATS[1], { ...SEATS[2], count: COUNT_HTML.repeat(2) }]);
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
        assertFailure(detachedHost(probeNav(NO_CURRENT_VIEW)), 'exactly one aria-current');
        assertFailure(detachedHost(duplicateNav()), 'duplicate data-view');
        assertFailure(detachedHost(badHrefNav()), 'href is');
        assertFailure(detachedHost(unknownViewNav()), 'unknown data-view');
        console.log('OK: checkContract');
    }

    function checkCountContract() {
        assertFailure(detachedHost(bareNav()), `wears 0 .${COUNT_CLASS}`);
        assertFailure(detachedHost(wrongSeatNav()), `wears 1 .${COUNT_CLASS}`);
        assertFailure(detachedHost(twiceWornNav()), `wears 2 .${COUNT_CLASS}`);
        console.log('OK: count contract');
    }

    /** @param {ParentNode} host @param {object[]} instances @param {string} want @param {string} claim */
    async function paintAndCheck(host, instances, want, claim) {
        countUnread(host, { instances });
        await settled();
        console.assert(countState(host) === want, `viewswitch: ${claim} — read ${countState(host)}`);
    }

    async function checkCountPaint() {
        const host = probeHost(INDEX_VIEW);
        const painted = JSON.stringify([false, String(PROBE_COUNT), spokenName(PROBE_COUNT)]);
        await paintAndCheck(host, [], AT_REST, 'an empty fleet paints nothing');
        await paintAndCheck(host, [{ unreadNotifications: PROBE_COUNT }, { unreadNotifications: 0 }], painted, `${PROBE_COUNT} unread paints the digit and names the seat`);
        await paintAndCheck(host, [], AT_REST, `back to empty — hidden, emptied and unnamed again, so the seat reads plain ${NOTIFICATIONS_LABEL}`);
        console.log('OK: count paint');
    }

    async function checkCountCap() {
        const host = probeHost(INDEX_VIEW);
        const capped = JSON.stringify([false, CAPPED_DIGITS, spokenName(PROBE_CAPPED_COUNT)]);
        await paintAndCheck(host, [{ unreadNotifications: PROBE_CAPPED_COUNT }], capped, 'the cap is the digits\' and the name stays exact');
        console.log('OK: count cap');
    }

    function checkCountExit() {
        const host = probeHost(INDEX_VIEW);
        countUnread(host, PROBE_FLEET);
        countUnread(host, EMPTY_FLEET);
        assertMidExit(host);
        assertTheReturnMidExitWins(host);
        console.log('OK: count exit');
    }

    /** @param {HTMLElement} host */
    function assertMidExit(host) {
        if (reducedMotion()) {
            console.assert(countState(host) === AT_REST, `viewswitch: reduced motion snaps the exit — read ${countState(host)}`);
            return;
        }
        const count = countOf(unreadSeat(host));
        const kept = !count.hidden && count.textContent === String(PROBE_COUNT) && count.classList.contains(COUNT_OUT);
        console.assert(kept, `viewswitch: the n → 0 crossing keeps the digits on the seat for the gesture — read ${countState(host)}`);
    }

    /** @param {HTMLElement} host */
    function assertTheReturnMidExitWins(host) {
        const count = countOf(unreadSeat(host));
        countUnread(host, PROBE_FLEET);
        countUnread(host, EMPTY_FLEET);
        countUnread(host, PROBE_FLEET);
        console.assert(!count.classList.contains(COUNT_OUT) && !count.classList.contains(COUNT_IN) && !count.hidden,
            `viewswitch: a count that returns mid-exit cancels the exit and stacks no pop — read ${countState(host)}`);
    }

    /** @param {() => void} fn @param {string} needle @param {string} claim */
    function assertThrows(fn, needle, claim) {
        console.assert(caught(fn).includes(needle), `viewswitch: ${claim}`);
    }

    /** @param {unknown} payload @returns {InstanceList} */
    function uncheckedPayload(payload) { return /** @type {InstanceList} */ (payload); }

    function checkCountInput() {
        const host = probeHost(INDEX_VIEW);
        assertThrows(() => countUnread(host, uncheckedPayload({})), 'instances', 'a payload without .instances throws naming it');
        assertThrows(() => countUnread(host, uncheckedPayload({ instances: null })), 'instances', 'a non-array fleet throws naming it — the seat never reads a guess');
        assertThrows(() => countUnread(detachedHost(bareNav()), { instances: [] }), COUNT_CLASS, `the count markup is required — a bare nav throws naming .${COUNT_CLASS}`);
        assertThrows(() => countUnread(host, { instances: [{ path: '/b' }] }), 'unreadNotifications', 'an instance without unreadNotifications throws naming the field — the seat never reads a defaulted 0');
        console.log('OK: count input');
    }

    /** @param {() => void} fn @returns {string} */
    function caught(fn) { try { fn(); return ''; } catch (e) { return String(e); } }

    /** @param {Element} seat @param {MouseEventInit} [init] @returns {MouseEvent} */
    function clickOn(seat, init) {
        const event = new MouseEvent(CLICK_EVENT, { bubbles: true, cancelable: true, button: PRIMARY_BUTTON, ...init });
        seat.dispatchEvent(event);
        return event;
    }

    /** @param {HTMLAnchorElement} seat @returns {boolean} */
    function clickIsPrevented(seat) { return clickOn(seat).defaultPrevented; }

    /** @param {ParentNode} scope */
    function disarmSeats(scope) { seatsIn(scope).forEach(seat => seat.removeAttribute(HREF_ATTR)); }

    /** @param {ParentNode} host @returns {{ current: HTMLAnchorElement, sibling: HTMLAnchorElement }} */
    function markedAndNeighbour(host) {
        const seats = [...seatsIn(host)];
        const current = seats.find(isCurrent);
        const sibling = seats.find(seat => !isCurrent(seat));
        if (!current || !sibling) {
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

    function checkModifiedClick() {
        const host = probeHost(INDEX_VIEW);
        mountIn(host);
        disarmSeats(host);
        const { current } = markedAndNeighbour(host);
        console.assert(!clickOn(current, { ctrlKey: true }).defaultPrevented, 'viewswitch: a modified click on the current seat keeps the browser road');
        console.assert(clickIsPrevented(current), 'viewswitch: the primary click on the current seat prevents self-reload');
        console.log('OK: checkModifiedClick');
    }

    function checkBodyGeometry() {
        const host = mountFlexProbeHost();
        try { measureTheBody(host); } finally { host.remove(); }
        console.log('OK: switch body geometry (one hairline · one corner · the frame · flush seats · no underline · ring inside · badge on the corner)');
    }

    /** @param {Room} room @returns {string} */
    function roomClass(room) {
        switch (room) {
            case ROOM_LIGHT: return ROOM_LIGHT_CLASS;
            case ROOM_DARK: return ROOM_DARK_CLASS;
        }
        return assertNever(room);
    }

    /** @param {HTMLAnchorElement} seat @returns {{ clean: boolean, read: string }} */
    function seatUnderline(seat) {
        console.assert(seat instanceof HTMLAnchorElement && seat.isConnected, 'viewswitch: seatUnderline requires a connected anchor seat');
        const view = viewOf(seat);
        if (!seat.matches(ANY_LINK)) return { clean: false, read: `${view}:${NOT_LINK_READ}` };
        const decoration = getComputedStyle(seat).textDecorationLine;
        return { clean: decoration === NO_DECORATION, read: `${view}:${decoration}` };
    }

    /** @param {HTMLElement} host @param {Room} room */
    function assertSeatsCleanIn(host, room) {
        console.assert(host.isConnected, 'viewswitch: assertSeatsCleanIn requires a connected host');
        const cls = roomClass(room);
        host.className = cls;
        const reads = [...seatsIn(host)].map(seatUnderline);
        const clean = reads.length === SEAT_COUNT && reads.every(seat => seat.clean);
        console.assert(clean, `viewswitch: every seat in ${cls} matches ${ANY_LINK} and wears no underline — read ${reads.map(seat => seat.read).join(' · ')}`);
    }

    function checkSeatUnderlinesInRooms() {
        console.assert(PROBE_ROOMS.length > 0, 'viewswitch: PROBE_ROOMS must list at least one room');
        const host = mountFlexProbeHost();
        host.innerHTML = probeNav(INDEX_VIEW);
        try { for (const room of PROBE_ROOMS) assertSeatsCleanIn(host, room); }
        finally { host.remove(); }
        console.log(`OK: switch seat underlines (${PROBE_ROOMS.map(roomClass).join(' · ')})`);
    }

    /** @returns {HTMLElement} */
    function mountFlexProbeHost() {
        const host = document.createElement(PROBE_HOST_TAG);
        applyShrinkWrapFlex(host);
        document.body.appendChild(host);
        return host;
    }

    /** @param {HTMLElement} host */
    function measureTheBody(host) {
        host.innerHTML = probeNav(INDEX_VIEW);
        countUnread(host, { instances: [{ unreadNotifications: PROBE_COUNT }] });
        const nav = laidOutNavIn(host);
        assertBodyGeometry(nav, seatsIn(host));
        assertBadgeOnTheCorner(nav, unreadSeat(host));
    }

    /** @type {ReadonlyArray<ViewSwitchCheck>} */
    const SANITY_CHECKS = Object.freeze([
        checkContract, checkCountContract, checkCountPaint, checkCountCap, checkCountExit, checkCountInput,
        checkNavigateDefault, checkModifiedClick,
        checkBodyGeometry, checkSeatUnderlinesInRooms,
    ]);

    async function runSanityChecks() {
        console.assert(SANITY_CHECKS.length > 0, 'viewswitch: SANITY_CHECKS must not be empty');
        for (const check of SANITY_CHECKS) await check();
        console.log('All viewswitch sanity checks passed.');
    }

    if (ISOLATED_RUN) void runSanityChecks();
})();
