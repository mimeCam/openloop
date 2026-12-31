(function () {
    'use strict';
    const ISOLATED_RUN = false;
    const AIR = 24;
    const TOP_AIR = 20;
    const MIN_DESKTOP = 36;
    const MIN_PHONE = 40;
    const PHONE_BP = 768;
    const ACTIVATION_SLACK_PX = 1;
    const BOTTOM_TOLERANCE = 1;
    const TIP_MS = 300;
    const LEAVING_MS = 200;
    const RESIZE_DEBOUNCE_MS = 160;
    const FLOOR_TOLERANCE = 1e-9;
    const SUM_TOLERANCE = 1e-6;
    const MIN_RAIL_DOTS = 2;
    const LANE_AIR = 8;
    const LANE_DOT_CENTRE = 26;
    const LANE_HIT_DESKTOP = 40;
    const LANE_HIT_PHONE = 44;
    const LANE_INSET_DESKTOP = 0;
    const LANE_INSET_PHONE = 7;
    const LANE_CLASS = 'has-rail-lane';
    const THREAD_BODY_CLASS = 'detail-panel-body';
    const JUMP_RAIL_BOUND = '1';
    const QUESTION_LABEL = 'Question';
    const RUNNING_STATUSES = ['progress', 'summarizing'];
    const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
    const PANEL_RESIZED_EVENT = 'openloop:panel-resized';
    const RUN_ROW_SELECTOR = '.run-log';
    const INPUT_BUBBLE_SELECTOR = '.wl-bubble.input';
    const RAIL_SELECTOR = '.jump-rail';
    const RAIL_DOT_SELECTOR = '.jump-rail-dot';
    const RAIL_TIP_SELECTOR = '.jump-rail-tip';
    const RAIL_CLASS = 'jump-rail';
    const RAIL_ENTER_CLASS = 'jump-rail-enter';
    const RAIL_LEAVING_CLASS = 'jump-rail-leaving';
    const RAIL_TRACK_CLASS = 'jump-rail-track';
    const RAIL_DOT_CLASS = 'jump-rail-dot';
    const RAIL_TIP_CLASS = 'jump-rail-tip';
    const ACTIVE_DOT_CLASS = 'is-active';
    const TIP_SHOW_CLASS = 'show';
    const RAIL_NAV_LABEL = 'Jump to question';
    const FIRST_ROW_INDEX = 0;
    const SANITY_MIN_PX = 30;
    const SANITY_TRACK_PX = 100;
    const SANITY_WIDE_TRACK_PX = 200;
    const SANITY_NARROW_TRACK_PX = 60;
    /** @type {ReturnType<typeof setTimeout> | null} */ let resizeTimer = null;
    let resizeBound = false;
    /** @type {ReturnType<typeof setTimeout> | null} */ let leavingTimer = null;
    const tipTimers = new Map();
    /** @type {(() => void) | null} */ let rebuild = null;
    /** @param {boolean} ok @param {string} message @returns {asserts ok} — the one fail-loud voice: a named console line, then the same named throw */
    function must(ok, message) {
        console.assert(ok, message);
        if (ok) return;
        throw new Error(message);
    }
    /** @param {{ rebuild: () => void }} page */
    function wire(page) {
        must(page && typeof page.rebuild === 'function', 'jump-rail: wire() needs a rebuild closure');
        rebuild = page.rebuild;
    }
    function reducedMotion() {
        must(typeof window.matchMedia === 'function', 'jump-rail: matchMedia is required');
        return window.matchMedia(REDUCED_MOTION_QUERY).matches;
    }
    function squeezeMode() {
        const squeeze = /** @type {any} */ (window).OpenLoopSqueeze;
        must(!!squeeze && typeof squeeze.isMode === 'function', 'jump-rail: OpenLoopSqueeze failed to load — squeeze mode is required wiring, not an optional skin');
        return squeeze.isMode();
    }
    /** @param {HTMLElement} inner @param {string} selector @returns {HTMLElement} */
    function requireInside(inner, selector) {
        must(inner instanceof HTMLElement, 'jump-rail: requireInside needs an HTMLElement');
        const el = inner.querySelector(selector);
        must(el instanceof HTMLElement, `jump-rail: ${selector} missing inside panel`);
        return el;
    }
    function clearLeavingTimer() {
        if (leavingTimer === null) return;
        clearTimeout(leavingTimer);
        leavingTimer = null;
    }
    function clearResizeTimer() {
        if (resizeTimer === null) return;
        clearTimeout(resizeTimer);
        resizeTimer = null;
    }
    /** @param {number[]} heights @param {number} trackHeight @param {number} minPx */
    function assertSegmentInputs(heights, trackHeight, minPx) {
        const ok = Array.isArray(heights) && heights.every(h => Number.isFinite(h) && h >= 0)
            && Number.isFinite(trackHeight) && trackHeight >= 0 && Number.isFinite(minPx) && minPx >= 0;
        must(ok, 'segmentLengths: heights, trackHeight and minPx must be finite, non-negative');
    }
    /** @param {number[]} heights @param {number} trackHeight @param {number} minPx @returns {number[]} */
    function segmentLengths(heights, trackHeight, minPx) {
        assertSegmentInputs(heights, trackHeight, minPx);
        if (!heights.length) return [];
        const floor = Math.min(minPx, trackHeight / heights.length);
        const lengths = distributeSegments(heights, trackHeight - floor * heights.length, floor);
        assertSegmentResult(lengths, trackHeight, floor);
        return lengths;
    }
    /** @param {number[]} heights @param {number} surplus @param {number} floor @returns {number[]} */
    function distributeSegments(heights, surplus, floor) {
        const heightsOk = heights.length > 0 && heights.every(h => Number.isFinite(h) && h >= 0);
        must(heightsOk && Number.isFinite(surplus) && Number.isFinite(floor), 'distributeSegments: heights must be non-empty and finite, non-negative, and surplus and floor finite');
        const total = heights.reduce((sum, h) => sum + h, 0);
        return heights.map(h => floor + surplus * (total > 0 ? h / total : 1 / heights.length));
    }
    /** @param {number[]} lengths @param {number} trackHeight @param {number} floor */
    function assertSegmentResult(lengths, trackHeight, floor) {
        const floorsOk = lengths.every(v => v >= floor - FLOOR_TOLERANCE);
        const sumOk = Math.abs(lengths.reduce((sum, v) => sum + v, 0) - trackHeight) < SUM_TOLERANCE;
        must(floorsOk && sumOk, 'segmentLengths: every segment honours the floor and segments sum to trackHeight');
    }
    /** @returns {number} */
    function viewportWidth() {
        must(Number.isFinite(window.innerWidth) && window.innerWidth >= 0, 'jump-rail: window.innerWidth must be finite and non-negative');
        return window.innerWidth;
    }
    /** @returns {boolean} — the one reading of the phone rung: the segment floor and the lane agree by construction */
    function phoneRung() { return viewportWidth() <= PHONE_BP; }
    /** @returns {number} */
    function minSegment() { return phoneRung() ? MIN_PHONE : MIN_DESKTOP; }
    /** @returns {number} the dot's hit square on this rung — jump-rail.css's --jump-rail-hit-size, mirrored */
    function laneHit() { return phoneRung() ? LANE_HIT_PHONE : LANE_HIT_DESKTOP; }
    /** @returns {number} how far a right-pinned seat's own hit box reaches past its edge — button.css's phone ::after inset, mirrored */
    function laneInset() { return phoneRung() ? LANE_INSET_PHONE : LANE_INSET_DESKTOP; }
    /** @returns {number} the dot hit band's outer edge, in px from the panel's right edge */
    function laneEdge() { return LANE_DOT_CENTRE + laneHit() / 2; }
    /** @returns {number} the least padding-right that keeps every right-pinned seat's hit box out of the dots' band */
    function laneFloor() { return laneEdge() + LANE_AIR + laneInset(); }
    /** @param {number} paddingRight @returns {boolean} */
    function laneClears(paddingRight) { return Number.isFinite(paddingRight) && paddingRight >= laneFloor(); }
    /** @returns {string} the scroll body's class list for a thread view — the lane rides it unless squeeze owns the pose */
    function laneBodyClass() { return squeezeMode() ? THREAD_BODY_CLASS : `${THREAD_BODY_CLASS} ${LANE_CLASS}`; }
    /** @param {HTMLElement} body @returns {HTMLElement | null} */
    function host(body) {
        must(body instanceof Element, 'host: body must be an Element');
        return body.parentElement instanceof HTMLElement ? body.parentElement : null;
    }
    /** @param {HTMLElement} body @returns {Element[]} */
    function railRows(body) {
        must(body instanceof Element, 'railRows: body must be an Element');
        return [...body.querySelectorAll(RUN_ROW_SELECTOR)];
    }
    /** @param {Element[]} rows @returns {number[]} */
    function railReplyHeights(rows) {
        must(rows.length > 0, 'railReplyHeights: rows must be non-empty — the last row has no reply below it');
        return rows.slice(0, -1).map(railReplyHeight);
    }
    /** @param {Element} row @returns {Element | null} */
    function inputBubble(row) {
        must(row instanceof Element, 'inputBubble: row must be an Element');
        return row.querySelector(INPUT_BUBBLE_SELECTOR);
    }
    /** @param {Element} row @returns {number} */
    function railReplyHeight(row) {
        must(row instanceof Element, 'railReplyHeight: row must be an Element');
        const input = inputBubble(row);
        must(input !== null, 'railReplyHeight: run row has no input bubble');
        return Math.max(0, row.getBoundingClientRect().bottom - input.getBoundingClientRect().bottom);
    }
    /** @param {number[]} lengths @returns {number[]} — one top per dot: the air, then each length added to the dot above */
    function railDotOffsets(lengths) {
        const lengthsOk = lengths.length > 0 && lengths.every(len => Number.isFinite(len) && len >= 0);
        must(lengthsOk, 'railDotOffsets: lengths must be non-empty, finite and non-negative');
        const offsets = [AIR];
        for (const len of lengths) offsets.push(offsets[offsets.length - 1] + len);
        return offsets;
    }
    /** @param {HTMLElement} body @returns {number} */
    function railHeight(body) {
        must(body instanceof Element, 'railHeight: body must be an Element');
        return Math.max(body.getBoundingClientRect().height - 2 * AIR, 0);
    }
    /** @param {HTMLElement} body @returns {DOMRect} */
    function bodyRect(body) {
        must(body instanceof Element, 'bodyRect: body must be an Element');
        const rect = body.getBoundingClientRect();
        must(Number.isFinite(rect.top) && Number.isFinite(rect.height), 'bodyRect: body rect must be finite');
        return rect;
    }
    /** @param {HTMLElement} body @returns {{ top: number, height: number, offsets: number[] }} */
    function geometry(body) {
        const rect = bodyRect(body);
        const parent = host(body);
        must(parent !== null, 'geometry: scroll body has a panel host');
        const offsets = railDotOffsets(segmentLengths(railReplyHeights(railRows(body)), railHeight(body), minSegment()));
        return { top: rect.top - parent.getBoundingClientRect().top, height: rect.height, offsets };
    }
    /** @param {number} index @returns {number} */
    function oneBased(index) {
        must(Number.isInteger(index) && index >= 0, 'oneBased: index must be a non-negative integer');
        return index + 1;
    }
    /** @param {any} entry @param {number} index @returns {string} */
    function promptLine(entry, index) {
        must(entry && typeof entry.prompt === 'string' && Number.isInteger(index) && index >= 0, 'promptLine: entry.prompt must be a string and index a non-negative integer');
        const first = entry.prompt.split('\n', 1)[0].trim();
        if (first.length) return first;
        return `${QUESTION_LABEL} ${oneBased(index)}`;
    }
    /** @param {any} entry @param {number} index @param {number} total @returns {string} */
    function railLabel(entry, index, total) {
        must(total > 0 && index >= 0 && index < total, 'railLabel: index must name a question within total');
        return `${QUESTION_LABEL} ${oneBased(index)} of ${total}: ${promptLine(entry, index)}${RUNNING_STATUSES.includes(entry.status) ? ' (running)' : ''}`;
    }
    /** @param {any[]} thread @param {HTMLElement} body @returns {Element | null} */
    function paintOrRemove(thread, body) {
        must(Array.isArray(thread) && body instanceof Element, 'paintOrRemove: thread must be an Array and body an Element');
        if (thread.length < MIN_RAIL_DOTS || squeezeMode()) return removeRail(body);
        return paintRail(thread, body);
    }
    /** @param {any[]} thread @param {HTMLElement} body @returns {Element | null} */
    function build(thread, body) {
        must(Array.isArray(thread) && body instanceof Element, 'build: thread must be an Array and body an Element');
        if (!host(body)) return null;
        return paintOrRemove(thread, body);
    }
    /** @param {HTMLElement} old @returns {boolean} */
    function removeOldRail(old) {
        must(old instanceof HTMLElement, 'removeOldRail: old rail must be an HTMLElement');
        hideRailTips(old);
        clearLeavingTimer();
        old.remove();
        return true;
    }
    /** @param {HTMLElement} hostEl @returns {boolean} */
    function dropOldRail(hostEl) {
        must(hostEl instanceof Element, 'dropOldRail: host must be an Element');
        const old = hostEl.querySelector(RAIL_SELECTOR);
        if (!(old instanceof HTMLElement)) return false;
        return removeOldRail(old);
    }
    /** @param {HTMLElement} body */
    function wireRail(body) {
        must(body instanceof Element, 'wireRail: body must be an Element');
        bindRailScroll(body);
        bindRailResize();
    }
    /** @param {HTMLElement} parent @param {HTMLElement} body @param {HTMLElement} rail @returns {HTMLElement} */
    function mountRail(parent, body, rail) {
        must(parent instanceof HTMLElement && body instanceof Element && rail instanceof HTMLElement, 'mountRail: parent, body and rail must be Elements');
        parent.insertBefore(rail, body);
        wireRail(body);
        return rail;
    }
    /** @param {any[]} thread @param {HTMLElement} body @returns {Element | null} */
    function paintRail(thread, body) {
        must(Array.isArray(thread) && body instanceof Element, 'paintRail: thread must be an Array and body an Element');
        const parent = host(body);
        if (!parent) return null;
        return mountRail(parent, body, railElement(thread, body, dropOldRail(parent)));
    }
    /** @param {HTMLElement} rail @param {any[]} thread @param {HTMLElement} body @param {{ top: number, height: number, offsets: number[] }} geo */
    function appendRailParts(rail, thread, body, geo) {
        rail.append(railTrack(geo.offsets), ...thread.map((entry, i) => railDot(thread, body, entry, i, geo.offsets[i])));
        markActive(body, rail);
    }
    /** @param {any[]} thread @param {HTMLElement} body @param {boolean} hadRail */
    function assertRailElement(thread, body, hadRail) {
        must(Array.isArray(thread) && body instanceof Element && typeof hadRail === 'boolean', 'railElement: thread, body and hadRail must match their JSDoc');
    }
    /** @param {{ offsets: number[] }} geo @param {any[]} thread */
    function assertRailCount(geo, thread) {
        const countsAgree = geo && Array.isArray(geo.offsets) && Array.isArray(thread) && geo.offsets.length === thread.length;
        must(countsAgree, 'railElement: one dot per thread entry — rows and thread disagree');
    }
    /** @param {any[]} thread @param {HTMLElement} body @param {boolean} hadRail @returns {HTMLElement} */
    function railElement(thread, body, hadRail) {
        assertRailElement(thread, body, hadRail);
        const rail = document.createElement('nav');
        const geo = geometry(body);
        assertRailCount(geo, thread);
        placeRail(rail, geo, hadRail);
        appendRailParts(rail, thread, body, geo);
        return rail;
    }
    /** @param {HTMLElement} rail @param {{ top: number, height: number }} geo */
    function styleRail(rail, geo) {
        must(rail instanceof HTMLElement && Number.isFinite(geo.top) && Number.isFinite(geo.height), 'styleRail: rail and geometry must be finite');
        rail.style.top = `${geo.top}px`;
        rail.style.height = `${geo.height}px`;
    }
    /** @param {HTMLElement} rail @param {{ top: number, height: number, offsets: number[] }} geo @param {boolean} hadRail */
    function placeRail(rail, geo, hadRail) {
        must(rail instanceof Element && Number.isFinite(geo.top) && Number.isFinite(geo.height) && geo.offsets.length > 0, 'placeRail: rail and geometry must be finite and non-empty');
        rail.classList.add(RAIL_CLASS);
        if (!hadRail) rail.classList.add(RAIL_ENTER_CLASS);
        rail.setAttribute('aria-label', RAIL_NAV_LABEL);
        styleRail(rail, geo);
    }
    /** @param {HTMLElement} rail */
    function scheduleRailLeave(rail) {
        must(rail instanceof Element, 'scheduleRailLeave: rail must be an Element');
        rail.classList.add(RAIL_LEAVING_CLASS);
        clearLeavingTimer();
        leavingTimer = setTimeout(() => { leavingTimer = null; rail.remove(); }, reducedMotion() ? 0 : LEAVING_MS);
    }
    /** @param {HTMLElement} parent @returns {HTMLElement | null} */
    function railToLeave(parent) {
        must(parent instanceof Element, 'railToLeave: parent must be an Element');
        const rail = parent.querySelector(RAIL_SELECTOR);
        return rail instanceof HTMLElement ? rail : null;
    }
    /** @param {HTMLElement} body @returns {null} */
    function removeRail(body) {
        const parent = host(body);
        if (!parent) return null;
        const rail = railToLeave(parent);
        if (!rail) return null;
        hideRailTips(rail);
        scheduleRailLeave(rail);
        return null;
    }
    /** @param {number[]} offsets @returns {{ top: number, height: number }} */
    function trackSpan(offsets) {
        must(offsets.length >= MIN_RAIL_DOTS && offsets.every(v => Number.isFinite(v) && v >= 0), 'trackSpan: offsets need a finite, non-negative first and a last dot');
        const last = offsets[offsets.length - 1];
        return { top: offsets[0], height: last - offsets[0] };
    }
    /** @param {HTMLElement} track @param {{ top: number, height: number }} span */
    function paintTrack(track, span) {
        must(track instanceof HTMLElement && Number.isFinite(span.top) && Number.isFinite(span.height), 'paintTrack: track and span must be finite');
        track.style.top = `${span.top}px`;
        track.style.height = `${span.height}px`;
    }
    /** @param {number[]} offsets @returns {HTMLElement} */
    function railTrack(offsets) {
        must(offsets.length >= MIN_RAIL_DOTS, 'railTrack: offsets need a first and a last dot');
        const track = document.createElement('span');
        track.className = RAIL_TRACK_CLASS;
        paintTrack(track, trackSpan(offsets));
        return track;
    }
    /** @param {any} entry @returns {string} */
    function railRunId(entry) {
        must(typeof entry.id === 'string' && entry.id.length > 0, 'railDot: entry.id must be a non-empty string');
        return entry.id;
    }
    /** @param {any[]} thread @param {number} index @param {number} top */
    function assertRailDotIndex(thread, index, top) {
        must(index >= 0 && index < thread.length && Number.isFinite(top), 'railDot: index must name a thread entry and top must be finite');
    }
    /** @param {HTMLButtonElement} dot @param {number} top */
    function assertSeatRailDot(dot, top) {
        must(dot instanceof HTMLButtonElement && Number.isFinite(top), 'seatRailDot: dot must be an HTMLButtonElement and top finite');
    }
    /** @param {HTMLButtonElement} dot @param {any[]} thread @param {any} entry @param {number} index @param {number} top */
    function seatRailDot(dot, thread, entry, index, top) {
        assertSeatRailDot(dot, top);
        dot.type = 'button';
        dot.className = RAIL_DOT_CLASS;
        dot.dataset.runId = railRunId(entry);
        dot.style.top = `${top}px`;
        dot.setAttribute('aria-label', railLabel(entry, index, thread.length));
        dot.append(railTip(entry, index));
    }
    /** @param {any[]} thread @param {HTMLElement} body @param {any} entry @param {number} index @param {number} top @returns {HTMLButtonElement} */
    function railDot(thread, body, entry, index, top) {
        assertRailDotIndex(thread, index, top);
        const dot = document.createElement('button');
        seatRailDot(dot, thread, entry, index, top);
        bindRailDot(dot, body);
        return dot;
    }
    /** @param {any} entry @param {number} index */
    function assertRailTip(entry, index) {
        must(entry && typeof entry.prompt === 'string' && Number.isInteger(index) && index >= 0, 'railTip: entry.prompt must be a string and index a non-negative integer');
    }
    /** @param {any} entry @param {number} index @returns {HTMLElement} */
    function railTip(entry, index) {
        assertRailTip(entry, index);
        const tip = document.createElement('span');
        tip.className = RAIL_TIP_CLASS;
        tip.setAttribute('aria-hidden', 'true');
        tip.textContent = promptLine(entry, index);
        return tip;
    }
    /** @param {HTMLElement} dot @returns {HTMLElement} */
    function railTipOf(dot) { return requireInside(dot, RAIL_TIP_SELECTOR); }
    /** @param {HTMLButtonElement} dot */
    function bindRailDotTip(dot) {
        must(dot instanceof HTMLElement, 'bindRailDotTip: dot must be an HTMLElement');
        dot.addEventListener('mouseenter', () => showRailTip(dot));
        dot.addEventListener('mouseleave', () => hideRailTip(dot));
        dot.addEventListener('focus', () => railTipOf(dot).classList.add(TIP_SHOW_CLASS));
        dot.addEventListener('blur', () => hideRailTip(dot));
    }
    /** @param {HTMLButtonElement} dot @param {HTMLElement} body */
    function bindRailDot(dot, body) {
        must(dot instanceof HTMLElement && body instanceof Element, 'bindRailDot: dot must be an HTMLElement and body an Element');
        dot.addEventListener('click', () => jumpTo(body, dot.dataset.runId));
        bindRailDotTip(dot);
    }
    /** @param {HTMLElement} dot */
    function showRailTip(dot) {
        must(dot instanceof HTMLElement, 'showRailTip: dot must be an HTMLElement');
        clearTimeout(tipTimers.get(dot));
        tipTimers.set(dot, setTimeout(() => railTipOf(dot).classList.add(TIP_SHOW_CLASS), TIP_MS));
    }
    /** @param {HTMLElement} dot */
    function hideRailTip(dot) {
        must(dot instanceof HTMLElement, 'hideRailTip: dot must be an HTMLElement');
        clearTimeout(tipTimers.get(dot));
        tipTimers.delete(dot);
        railTipOf(dot).classList.remove(TIP_SHOW_CLASS);
    }
    /** @param {HTMLElement} rail */
    function hideRailTips(rail) {
        must(rail instanceof Element, 'hideRailTips: rail must be an Element');
        rail.querySelectorAll(RAIL_DOT_SELECTOR).forEach(dot => { if (dot instanceof HTMLElement) hideRailTip(dot); });
    }
    /** @param {HTMLElement} body */
    function bindRailScroll(body) {
        must(body instanceof Element, 'bindRailScroll: body must be an Element');
        if (body.dataset.jumpRailBound) return;
        body.dataset.jumpRailBound = JUMP_RAIL_BOUND;
        body.addEventListener('scroll', () => railScroll(body), { passive: true });
    }
    /** @param {HTMLElement} parent @returns {HTMLElement | null} */
    function visibleRail(parent) {
        must(parent instanceof Element, 'visibleRail: parent must be an Element');
        const rail = parent.querySelector(RAIL_SELECTOR);
        return rail instanceof HTMLElement ? rail : null;
    }
    /** @param {HTMLElement} body @returns {HTMLElement | null} */
    function scrollRail(body) {
        must(body instanceof Element, 'scrollRail: body must be an Element');
        if (!body.isConnected) return null;
        const parent = host(body);
        return parent ? visibleRail(parent) : null;
    }
    /** @param {HTMLElement} body */
    function railScroll(body) {
        must(body instanceof Element, 'railScroll: body must be an Element');
        const rail = scrollRail(body);
        if (!rail) return;
        hideRailTips(rail);
        markActive(body, rail);
    }
    /** @returns {void} */
    function bindRailResize() {
        if (resizeBound) return;
        resizeBound = true;
        document.addEventListener(PANEL_RESIZED_EVENT, onPanelResized);
        window.addEventListener('resize', scheduleRailResize);
    }
    /** @returns {void} */
    function rebuildIfWired() {
        must(rebuild === null || typeof rebuild === 'function', 'rebuildIfWired: rebuild is a closure or unwired');
        if (rebuild) rebuild();
    }
    function onPanelResized() { rebuildIfWired(); }
    /** @returns {void} */
    function scheduleRailResize() {
        clearResizeTimer();
        resizeTimer = setTimeout(() => { resizeTimer = null; rebuildIfWired(); }, RESIZE_DEBOUNCE_MS);
    }
    /** @param {HTMLElement} body @param {HTMLElement} rail */
    function markActive(body, rail) {
        must(body instanceof Element && rail instanceof Element, 'markActive: body and rail must be Elements');
        const index = railActiveIndex(body);
        if (Number(rail.dataset.activeIndex) === index) return;
        rail.dataset.activeIndex = String(index);
        markRailDots(rail, index);
    }
    /** @param {Element[]} rows @param {number} top @returns {number} */
    function lastVisibleRowIndex(rows, top) {
        must(rows.length > 0 && Number.isFinite(top), 'lastVisibleRowIndex: rows must be non-empty and top finite');
        return rows.reduce((active, row, i) => row.getBoundingClientRect().top <= top ? i : active, FIRST_ROW_INDEX);
    }
    /** @param {Element[]} rows @param {HTMLElement} body @returns {number} */
    function bottomPinned(rows, body) {
        must(rows.length > 0 && body instanceof Element, 'bottomPinned: rows must be non-empty and body an Element');
        if (body.scrollTop + body.clientHeight >= body.scrollHeight - BOTTOM_TOLERANCE) return rows.length - 1;
        return lastVisibleRowIndex(rows, body.getBoundingClientRect().top + TOP_AIR + ACTIVATION_SLACK_PX);
    }
    /** @param {HTMLElement} body @returns {number} */
    function railActiveIndex(body) {
        must(body instanceof Element, 'railActiveIndex: body must be an Element');
        const rows = railRows(body);
        must(rows.length > 0, 'railActiveIndex: a painted rail has rows to activate');
        return bottomPinned(rows, body);
    }
    /** @param {HTMLElement} rail @param {number} index */
    function markRailDots(rail, index) {
        must(rail instanceof Element && Number.isInteger(index) && index >= 0, 'markRailDots: rail must be an Element and index a non-negative integer');
        rail.querySelectorAll(RAIL_DOT_SELECTOR).forEach((dot, i) => {
            dot.classList.toggle(ACTIVE_DOT_CLASS, i === index);
            if (i === index) dot.setAttribute('aria-current', 'true'); else dot.removeAttribute('aria-current');
        });
    }
    /** @param {HTMLElement} body @param {string} runId @returns {Element} */
    function railRowFor(body, runId) {
        must(body instanceof Element && typeof runId === 'string' && runId.length > 0, 'railRowFor: body must be an Element and runId a non-empty string');
        const row = body.querySelector(`${RUN_ROW_SELECTOR}[data-run-id="${CSS.escape(runId)}"]`);
        must(row instanceof Element, 'railRowFor: the dot names a row in the body — rail and rows disagree');
        return row;
    }
    /** @param {HTMLElement} body @param {string | undefined} runId */
    function jumpTo(body, runId) {
        must(body instanceof Element && typeof runId === 'string' && runId.length > 0, 'jumpTo: body must be an Element and runId a non-empty string — railRunId checked it at build');
        scrollBodyTo(body, Math.max(0, Math.ceil(body.scrollTop + railRowFor(body, runId).getBoundingClientRect().top - body.getBoundingClientRect().top - TOP_AIR)));
    }
    /** @param {HTMLElement} body @param {number} top */
    function scrollBodyTo(body, top) {
        must(body instanceof Element && Number.isFinite(top) && top >= 0, 'scrollBodyTo: body must be an Element and top a finite non-negative number');
        must(typeof body.scrollTo === 'function', 'scrollBodyTo: Element.scrollTo is required');
        body.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
    /** @param {number[]} heights @param {number} track @param {number} min @param {number[] | null} expected */
    function assertRailSegments(heights, track, min, expected) {
        const got = segmentLengths(heights, track, min);
        console.assert(Math.abs(got.reduce((sum, v) => sum + v, 0) - track) < SUM_TOLERANCE, 'rail segments: sum equals trackHeight');
        console.assert(got.every(v => v >= Math.min(min, track / heights.length) - FLOOR_TOLERANCE), 'rail segments: floor honoured');
        console.assert(!expected || expected.length === got.length, 'rail segments: expected split names every segment');
        if (expected) console.assert(got.every((v, i) => Math.abs(v - expected[i]) < SUM_TOLERANCE), 'rail segments: exact split');
    }
    /** @param {() => void} fn */
    function assertRailThrows(fn) {
        const realAssert = console.assert;
        console.assert = () => {};
        let threw = false;
        try { fn(); } catch { threw = true; } finally { console.assert = realAssert; }
        console.assert(threw, 'rail segments: invalid input throws');
    }
    function assertRailInvalidInputs() {
        assertRailThrows(() => segmentLengths([-1], SANITY_TRACK_PX, SANITY_MIN_PX));
        assertRailThrows(() => segmentLengths([Number.NaN], SANITY_TRACK_PX, SANITY_MIN_PX));
        assertRailThrows(() => segmentLengths([1], -1, SANITY_MIN_PX));
        assertRailThrows(() => segmentLengths([1], SANITY_TRACK_PX, -1));
    }
    function checkRailSegmentCases() {
        console.assert(segmentLengths([], SANITY_TRACK_PX, SANITY_MIN_PX).length === 0, 'rail segments: no heights, no segments');
        assertRailSegments([100], SANITY_WIDE_TRACK_PX, MIN_DESKTOP, [SANITY_WIDE_TRACK_PX]);
        assertRailSegments([0, 0], SANITY_TRACK_PX, SANITY_MIN_PX, [50, 50]);
        const mixed = segmentLengths([10, 100], SANITY_WIDE_TRACK_PX, MIN_DESKTOP);
        console.assert(mixed.length === 2 && mixed[1] > mixed[0], 'rail segments: longer reply earns longer segment');
        assertRailSegments([1, 1, 1], SANITY_NARROW_TRACK_PX, MIN_DESKTOP, [20, 20, 20]);
    }
    function checkRailMinSegment() {
        console.assert(minSegment() === (window.innerWidth <= PHONE_BP ? MIN_PHONE : MIN_DESKTOP), 'rail min segment follows the phone rung');
    }
    function checkRailLane() {
        console.assert(LANE_AIR > 0 && LANE_HIT_PHONE >= LANE_HIT_DESKTOP && LANE_INSET_PHONE >= LANE_INSET_DESKTOP, 'rail lane: the air is real and the phone rung reserves at least the desktop one');
        console.assert(laneEdge() === LANE_DOT_CENTRE + laneHit() / 2, 'rail lane: the band ends half a hit square past the dot centre');
        console.assert(laneFloor() === laneEdge() + LANE_AIR + laneInset(), 'rail lane: the floor adds the air and the seat\'s own overhang');
        console.assert(laneClears(laneFloor()) && laneClears(laneFloor() + 1), 'rail lane: the floor clears, and so does anything wider');
        console.assert(!laneClears(laneFloor() - 1) && !laneClears(0) && !laneClears(Number.NaN), 'rail lane: under the floor, zero, or an unreadable padding fails');
        console.assert((laneHit() === LANE_HIT_PHONE) === (minSegment() === MIN_PHONE), 'rail lane: the lane and the segment floor read one phone rung');
        console.assert(laneBodyClass().includes(LANE_CLASS) !== squeezeMode(), 'rail lane: only squeeze drops the lane');
        console.log('OK: jump rail lane');
    }
    function runSanityChecks() {
        checkRailSegmentCases();
        assertRailInvalidInputs();
        checkRailMinSegment();
        console.log('OK: jump rail segments');
        checkRailLane();
    }
    /** @type {any} */ (window).OpenLoopJumpRail = Object.freeze({ build, wire, runSanityChecks, geometry, host, TOP_AIR, laneBodyClass, laneClears, laneEdge, laneFloor, laneHit });
    if (ISOLATED_RUN) runSanityChecks();
})();
