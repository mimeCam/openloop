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
    /** @param {{ rebuild: () => void }} page */
    function wire(page) {
        console.assert(page && typeof page.rebuild === 'function', 'jump-rail: wire() needs a rebuild closure');
        if (!page || typeof page.rebuild !== 'function') throw new Error('jump-rail: wire() needs a rebuild closure');
        rebuild = page.rebuild;
    }
    function reducedMotion() {
        console.assert(typeof window.matchMedia === 'function', 'jump-rail: matchMedia is required');
        if (typeof window.matchMedia !== 'function') throw new Error('jump-rail: matchMedia is required');
        return window.matchMedia(REDUCED_MOTION_QUERY).matches;
    }
    function squeezeMode() {
        const squeeze = /** @type {any} */ (window).OpenLoopSqueeze;
        console.assert(!!squeeze && typeof squeeze.isMode === 'function', 'jump-rail: OpenLoopSqueeze failed to load — squeeze mode is required wiring, not an optional skin');
        if (!squeeze || typeof squeeze.isMode !== 'function') throw new Error('jump-rail: OpenLoopSqueeze failed to load — squeeze mode is required wiring, not an optional skin');
        return squeeze.isMode();
    }
    /** @param {HTMLElement} inner @param {string} selector @returns {HTMLElement} */
    function requireInside(inner, selector) {
        console.assert(inner instanceof HTMLElement, 'jump-rail: requireInside needs an HTMLElement');
        if (!(inner instanceof HTMLElement)) throw new Error('jump-rail: requireInside needs an HTMLElement');
        const el = inner.querySelector(selector);
        if (!(el instanceof HTMLElement)) throw new Error(`jump-rail: ${selector} missing inside panel`);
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
        console.assert(ok, 'segmentLengths: heights, trackHeight and minPx must be finite, non-negative');
        if (!ok) throw new Error('segmentLengths: invalid input');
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
        console.assert(heightsOk && Number.isFinite(surplus) && Number.isFinite(floor), 'distributeSegments: heights must be non-empty and finite, non-negative, and surplus and floor finite');
        if (!heightsOk || !Number.isFinite(surplus) || !Number.isFinite(floor)) throw new Error('distributeSegments: heights must be non-empty and finite, non-negative, and surplus and floor finite');
        const total = heights.reduce((sum, h) => sum + h, 0);
        return heights.map(h => floor + surplus * (total > 0 ? h / total : 1 / heights.length));
    }
    /** @param {number[]} lengths @param {number} trackHeight @param {number} floor */
    function assertSegmentResult(lengths, trackHeight, floor) {
        const floorsOk = lengths.every(v => v >= floor - FLOOR_TOLERANCE);
        const sumOk = Math.abs(lengths.reduce((sum, v) => sum + v, 0) - trackHeight) < SUM_TOLERANCE;
        console.assert(floorsOk && sumOk, 'segmentLengths: every segment honours the floor and segments sum to trackHeight');
        if (!floorsOk || !sumOk) throw new Error('segmentLengths: segments violate floor or trackHeight');
    }
    /** @returns {number} */
    function minSegment() {
        console.assert(Number.isFinite(window.innerWidth) && window.innerWidth >= 0, 'minSegment: window.innerWidth must be finite and non-negative');
        if (!Number.isFinite(window.innerWidth) || window.innerWidth < 0) throw new Error('minSegment: window.innerWidth must be finite and non-negative');
        return window.innerWidth <= PHONE_BP ? MIN_PHONE : MIN_DESKTOP;
    }
    /** @param {HTMLElement} body @returns {HTMLElement | null} */
    function host(body) {
        console.assert(body instanceof Element, 'host: body must be an Element');
        if (!(body instanceof Element)) throw new Error('host: body must be an Element');
        return body.parentElement instanceof HTMLElement ? body.parentElement : null;
    }
    /** @param {HTMLElement} body @returns {Element[]} */
    function railRows(body) {
        console.assert(body instanceof Element, 'railRows: body must be an Element');
        if (!(body instanceof Element)) throw new Error('railRows: body must be an Element');
        return [...body.querySelectorAll(RUN_ROW_SELECTOR)];
    }
    /** @param {Element[]} rows @returns {number[]} */
    function railReplyHeights(rows) {
        console.assert(rows.length > 0, 'railReplyHeights: rows must be non-empty — the last row has no reply below it');
        if (rows.length === 0) throw new Error('railReplyHeights: rows must be non-empty — the last row has no reply below it');
        return rows.slice(0, -1).map(railReplyHeight);
    }
    /** @param {Element} row @returns {Element | null} */
    function inputBubble(row) {
        console.assert(row instanceof Element, 'inputBubble: row must be an Element');
        if (!(row instanceof Element)) throw new Error('inputBubble: row must be an Element');
        return row.querySelector(INPUT_BUBBLE_SELECTOR);
    }
    /** @param {Element} row @returns {number} */
    function railReplyHeight(row) {
        console.assert(row instanceof Element, 'railReplyHeight: row must be an Element');
        const input = inputBubble(row);
        if (!input) {
            console.assert(false, 'railReplyHeight: run row has no input bubble');
            throw new Error('railReplyHeight: run row has no input bubble');
        }
        return Math.max(0, row.getBoundingClientRect().bottom - input.getBoundingClientRect().bottom);
    }
    /** @param {number[]} lengths @returns {number[]} */
    function railDotOffsets(lengths) {
        console.assert(lengths.length > 0 && lengths.every(len => Number.isFinite(len) && len >= 0), 'railDotOffsets: lengths must be non-empty, finite and non-negative');
        if (!lengths.length || !lengths.every(len => Number.isFinite(len) && len >= 0)) throw new Error('railDotOffsets: lengths must be non-empty, finite and non-negative');
        return lengths.reduce((offsets, len) => [...offsets, offsets[offsets.length - 1] + len], [AIR]);
    }
    /** @param {HTMLElement} body @returns {number} */
    function railHeight(body) {
        console.assert(body instanceof Element, 'railHeight: body must be an Element');
        if (!(body instanceof Element)) throw new Error('railHeight: body must be an Element');
        return Math.max(body.getBoundingClientRect().height - 2 * AIR, 0);
    }
    /** @param {HTMLElement} body @returns {DOMRect} */
    function bodyRect(body) {
        console.assert(body instanceof Element, 'bodyRect: body must be an Element');
        if (!(body instanceof Element)) throw new Error('bodyRect: body must be an Element');
        const rect = body.getBoundingClientRect();
        console.assert(Number.isFinite(rect.top) && Number.isFinite(rect.height), 'bodyRect: body rect must be finite');
        if (!Number.isFinite(rect.top) || !Number.isFinite(rect.height)) throw new Error('bodyRect: body rect must be finite');
        return rect;
    }
    /** @param {HTMLElement} body @returns {{ top: number, height: number, offsets: number[] }} */
    function geometry(body) {
        const rect = bodyRect(body);
        const parent = host(body);
        console.assert(parent !== null, 'geometry: scroll body has a panel host');
        if (!parent) throw new Error('geometry: scroll body has a panel host');
        const offsets = railDotOffsets(segmentLengths(railReplyHeights(railRows(body)), railHeight(body), minSegment()));
        return { top: rect.top - parent.getBoundingClientRect().top, height: rect.height, offsets };
    }
    /** @param {number} index @returns {number} */
    function oneBased(index) {
        console.assert(Number.isInteger(index) && index >= 0, 'oneBased: index must be a non-negative integer');
        if (!Number.isInteger(index) || index < 0) throw new Error('oneBased: index must be a non-negative integer');
        return index + 1;
    }
    /** @param {any} entry @param {number} index @returns {string} */
    function promptLine(entry, index) {
        console.assert(entry && typeof entry.prompt === 'string' && Number.isInteger(index) && index >= 0, 'promptLine: entry.prompt must be a string and index a non-negative integer');
        if (!entry || typeof entry.prompt !== 'string' || !Number.isInteger(index) || index < 0) throw new Error('promptLine: entry.prompt must be a string and index a non-negative integer');
        const first = entry.prompt.split('\n', 1)[0].trim();
        if (first.length) return first;
        return `${QUESTION_LABEL} ${oneBased(index)}`;
    }
    /** @param {any} entry @param {number} index @param {number} total @returns {string} */
    function railLabel(entry, index, total) {
        console.assert(total > 0 && index >= 0 && index < total, 'railLabel: index must name a question within total');
        if (!(total > 0 && index >= 0 && index < total)) throw new Error('railLabel: index must name a question within total');
        return `${QUESTION_LABEL} ${oneBased(index)} of ${total}: ${promptLine(entry, index)}${RUNNING_STATUSES.includes(entry.status) ? ' (running)' : ''}`;
    }
    /** @param {any[]} thread @param {HTMLElement} body @returns {Element | null} */
    function paintOrRemove(thread, body) {
        console.assert(Array.isArray(thread) && body instanceof Element, 'paintOrRemove: thread must be an Array and body an Element');
        if (!Array.isArray(thread) || !(body instanceof Element)) throw new Error('paintOrRemove: thread must be an Array and body an Element');
        if (thread.length < MIN_RAIL_DOTS || squeezeMode()) return removeRail(body);
        return paintRail(thread, body);
    }
    /** @param {any[]} thread @param {HTMLElement} body @returns {Element | null} */
    function build(thread, body) {
        console.assert(Array.isArray(thread), 'build: thread must be an Array');
        console.assert(body instanceof Element, 'build: body must be an Element');
        if (!Array.isArray(thread)) throw new Error('build: thread must be an Array');
        if (!(body instanceof Element)) throw new Error('build: body must be an Element');
        if (!host(body)) return null;
        return paintOrRemove(thread, body);
    }
    /** @param {HTMLElement} old @returns {boolean} */
    function removeOldRail(old) {
        console.assert(old instanceof HTMLElement, 'removeOldRail: old rail must be an HTMLElement');
        if (!(old instanceof HTMLElement)) throw new Error('removeOldRail: old rail must be an HTMLElement');
        hideRailTips(old);
        clearLeavingTimer();
        old.remove();
        return true;
    }
    /** @param {HTMLElement} hostEl @returns {boolean} */
    function dropOldRail(hostEl) {
        console.assert(hostEl instanceof Element, 'dropOldRail: host must be an Element');
        if (!(hostEl instanceof Element)) throw new Error('dropOldRail: host must be an Element');
        const old = hostEl.querySelector(RAIL_SELECTOR);
        if (!(old instanceof HTMLElement)) return false;
        return removeOldRail(old);
    }
    /** @param {HTMLElement} body */
    function wireRail(body) {
        console.assert(body instanceof Element, 'wireRail: body must be an Element');
        if (!(body instanceof Element)) throw new Error('wireRail: body must be an Element');
        bindRailScroll(body);
        bindRailResize();
    }
    /** @param {HTMLElement} parent @param {HTMLElement} body @param {HTMLElement} rail @returns {HTMLElement} */
    function mountRail(parent, body, rail) {
        console.assert(parent instanceof HTMLElement && body instanceof Element && rail instanceof HTMLElement, 'mountRail: parent, body and rail must be Elements');
        if (!(parent instanceof HTMLElement) || !(body instanceof Element) || !(rail instanceof HTMLElement)) throw new Error('mountRail: parent, body and rail must be Elements');
        parent.insertBefore(rail, body);
        wireRail(body);
        return rail;
    }
    /** @param {any[]} thread @param {HTMLElement} body @returns {Element | null} */
    function paintRail(thread, body) {
        console.assert(Array.isArray(thread) && body instanceof Element, 'paintRail: thread must be an Array and body an Element');
        if (!Array.isArray(thread) || !(body instanceof Element)) throw new Error('paintRail: thread must be an Array and body an Element');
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
        console.assert(Array.isArray(thread) && body instanceof Element && typeof hadRail === 'boolean', 'railElement: thread, body and hadRail must match their JSDoc');
        if (!Array.isArray(thread) || !(body instanceof Element) || typeof hadRail !== 'boolean') throw new Error('railElement: thread, body and hadRail must match their JSDoc');
    }
    /** @param {{ offsets: number[] }} geo @param {any[]} thread */
    function assertRailCount(geo, thread) {
        console.assert(geo && Array.isArray(geo.offsets) && Array.isArray(thread) && geo.offsets.length === thread.length, 'railElement: one dot per thread entry — rows and thread disagree');
        if (!(geo && Array.isArray(geo.offsets) && Array.isArray(thread) && geo.offsets.length === thread.length)) throw new Error('railElement: one dot per thread entry — rows and thread disagree');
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
        console.assert(rail instanceof HTMLElement && Number.isFinite(geo.top) && Number.isFinite(geo.height), 'styleRail: rail and geometry must be finite');
        if (!(rail instanceof HTMLElement) || !Number.isFinite(geo.top) || !Number.isFinite(geo.height)) throw new Error('styleRail: rail and geometry must be finite');
        rail.style.top = `${geo.top}px`;
        rail.style.height = `${geo.height}px`;
    }
    /** @param {HTMLElement} rail @param {{ top: number, height: number, offsets: number[] }} geo @param {boolean} hadRail */
    function placeRail(rail, geo, hadRail) {
        console.assert(rail instanceof Element && Number.isFinite(geo.top) && Number.isFinite(geo.height) && geo.offsets.length > 0, 'placeRail: rail and geometry must be finite and non-empty');
        if (!(rail instanceof Element) || !Number.isFinite(geo.top) || !Number.isFinite(geo.height) || geo.offsets.length === 0) throw new Error('placeRail: rail and geometry must be finite and non-empty');
        rail.classList.add(RAIL_CLASS);
        if (!hadRail) rail.classList.add(RAIL_ENTER_CLASS);
        rail.setAttribute('aria-label', RAIL_NAV_LABEL);
        styleRail(rail, geo);
    }
    /** @param {HTMLElement} rail */
    function scheduleRailLeave(rail) {
        console.assert(rail instanceof Element, 'scheduleRailLeave: rail must be an Element');
        if (!(rail instanceof Element)) throw new Error('scheduleRailLeave: rail must be an Element');
        rail.classList.add(RAIL_LEAVING_CLASS);
        clearLeavingTimer();
        leavingTimer = setTimeout(() => { leavingTimer = null; rail.remove(); }, reducedMotion() ? 0 : LEAVING_MS);
    }
    /** @param {HTMLElement} parent @returns {HTMLElement | null} */
    function railToLeave(parent) {
        console.assert(parent instanceof Element, 'railToLeave: parent must be an Element');
        if (!(parent instanceof Element)) throw new Error('railToLeave: parent must be an Element');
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
        console.assert(offsets.length >= MIN_RAIL_DOTS && offsets.every(v => Number.isFinite(v) && v >= 0), 'trackSpan: offsets need a finite, non-negative first and a last dot');
        if (offsets.length < MIN_RAIL_DOTS || !offsets.every(v => Number.isFinite(v) && v >= 0)) throw new Error('trackSpan: offsets need a first and a last dot');
        const last = offsets[offsets.length - 1];
        return { top: offsets[0], height: last - offsets[0] };
    }
    /** @param {HTMLElement} track @param {{ top: number, height: number }} span */
    function paintTrack(track, span) {
        console.assert(track instanceof HTMLElement && Number.isFinite(span.top) && Number.isFinite(span.height), 'paintTrack: track and span must be finite');
        if (!(track instanceof HTMLElement) || !Number.isFinite(span.top) || !Number.isFinite(span.height)) throw new Error('paintTrack: track and span must be finite');
        track.style.top = `${span.top}px`;
        track.style.height = `${span.height}px`;
    }
    /** @param {number[]} offsets @returns {HTMLElement} */
    function railTrack(offsets) {
        console.assert(offsets.length >= MIN_RAIL_DOTS, 'railTrack: offsets need a first and a last dot');
        if (offsets.length < MIN_RAIL_DOTS) throw new Error('railTrack: offsets need a first and a last dot');
        const track = document.createElement('span');
        track.className = RAIL_TRACK_CLASS;
        paintTrack(track, trackSpan(offsets));
        return track;
    }
    /** @param {any} entry @returns {string} */
    function railRunId(entry) {
        console.assert(typeof entry.id === 'string' && entry.id.length > 0, 'railDot: entry.id must be a non-empty string');
        if (typeof entry.id !== 'string' || entry.id.length === 0) throw new Error('railDot: entry.id must be a non-empty string');
        return entry.id;
    }
    /** @param {any[]} thread @param {number} index @param {number} top */
    function assertRailDotIndex(thread, index, top) {
        console.assert(index >= 0 && index < thread.length && Number.isFinite(top), 'railDot: index must name a thread entry and top must be finite');
        if (index < 0 || index >= thread.length || !Number.isFinite(top)) throw new Error('railDot: index must name a thread entry and top must be finite');
    }
    /** @param {HTMLButtonElement} dot @param {number} top */
    function assertSeatRailDot(dot, top) {
        console.assert(dot instanceof HTMLButtonElement && Number.isFinite(top), 'seatRailDot: dot must be an HTMLButtonElement and top finite');
        if (!(dot instanceof HTMLButtonElement) || !Number.isFinite(top)) throw new Error('seatRailDot: dot must be an HTMLButtonElement and top finite');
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
        console.assert(entry && typeof entry.prompt === 'string' && Number.isInteger(index) && index >= 0, 'railTip: entry.prompt must be a string and index a non-negative integer');
        if (!entry || typeof entry.prompt !== 'string' || !Number.isInteger(index) || index < 0) throw new Error('railTip: entry.prompt must be a string and index a non-negative integer');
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
        console.assert(dot instanceof HTMLElement, 'bindRailDotTip: dot must be an HTMLElement');
        if (!(dot instanceof HTMLElement)) throw new Error('bindRailDotTip: dot must be an HTMLElement');
        dot.addEventListener('mouseenter', () => showRailTip(dot));
        dot.addEventListener('mouseleave', () => hideRailTip(dot));
        dot.addEventListener('focus', () => railTipOf(dot).classList.add(TIP_SHOW_CLASS));
        dot.addEventListener('blur', () => hideRailTip(dot));
    }
    /** @param {HTMLButtonElement} dot @param {HTMLElement} body */
    function bindRailDot(dot, body) {
        console.assert(dot instanceof HTMLElement && body instanceof Element, 'bindRailDot: dot must be an HTMLElement and body an Element');
        if (!(dot instanceof HTMLElement) || !(body instanceof Element)) throw new Error('bindRailDot: dot must be an HTMLElement and body an Element');
        dot.addEventListener('click', () => jumpTo(body, dot.dataset.runId));
        bindRailDotTip(dot);
    }
    /** @param {HTMLElement} dot */
    function showRailTip(dot) {
        console.assert(dot instanceof HTMLElement, 'showRailTip: dot must be an HTMLElement');
        if (!(dot instanceof HTMLElement)) throw new Error('showRailTip: dot must be an HTMLElement');
        clearTimeout(tipTimers.get(dot));
        tipTimers.set(dot, setTimeout(() => railTipOf(dot).classList.add(TIP_SHOW_CLASS), TIP_MS));
    }
    /** @param {HTMLElement} dot */
    function hideRailTip(dot) {
        console.assert(dot instanceof HTMLElement, 'hideRailTip: dot must be an HTMLElement');
        if (!(dot instanceof HTMLElement)) throw new Error('hideRailTip: dot must be an HTMLElement');
        clearTimeout(tipTimers.get(dot));
        tipTimers.delete(dot);
        railTipOf(dot).classList.remove(TIP_SHOW_CLASS);
    }
    /** @param {HTMLElement} rail */
    function hideRailTips(rail) {
        console.assert(rail instanceof Element, 'hideRailTips: rail must be an Element');
        if (!(rail instanceof Element)) throw new Error('hideRailTips: rail must be an Element');
        rail.querySelectorAll(RAIL_DOT_SELECTOR).forEach(dot => { if (dot instanceof HTMLElement) hideRailTip(dot); });
    }
    /** @param {HTMLElement} body */
    function bindRailScroll(body) {
        console.assert(body instanceof Element, 'bindRailScroll: body must be an Element');
        if (!(body instanceof Element)) throw new Error('bindRailScroll: body must be an Element');
        if (body.dataset.jumpRailBound) return;
        body.dataset.jumpRailBound = JUMP_RAIL_BOUND;
        body.addEventListener('scroll', () => railScroll(body), { passive: true });
    }
    /** @param {HTMLElement} parent @returns {HTMLElement | null} */
    function visibleRail(parent) {
        console.assert(parent instanceof Element, 'visibleRail: parent must be an Element');
        if (!(parent instanceof Element)) throw new Error('visibleRail: parent must be an Element');
        const rail = parent.querySelector(RAIL_SELECTOR);
        return rail instanceof HTMLElement ? rail : null;
    }
    /** @param {HTMLElement} body @returns {HTMLElement | null} */
    function scrollRail(body) {
        console.assert(body instanceof Element, 'scrollRail: body must be an Element');
        if (!(body instanceof Element)) throw new Error('scrollRail: body must be an Element');
        if (!body.isConnected) return null;
        const parent = host(body);
        return parent ? visibleRail(parent) : null;
    }
    /** @param {HTMLElement} body */
    function railScroll(body) {
        console.assert(body instanceof Element, 'railScroll: body must be an Element');
        if (!(body instanceof Element)) throw new Error('railScroll: body must be an Element');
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
        console.assert(rebuild === null || typeof rebuild === 'function', 'rebuildIfWired: rebuild is a closure or unwired');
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
        console.assert(body instanceof Element && rail instanceof Element, 'markActive: body and rail must be Elements');
        if (!(body instanceof Element) || !(rail instanceof Element)) throw new Error('markActive: body and rail must be Elements');
        const index = railActiveIndex(body);
        if (Number(rail.dataset.activeIndex) === index) return;
        rail.dataset.activeIndex = String(index);
        markRailDots(rail, index);
    }
    /** @param {Element[]} rows @param {number} top @returns {number} */
    function lastVisibleRowIndex(rows, top) {
        console.assert(rows.length > 0 && Number.isFinite(top), 'lastVisibleRowIndex: rows must be non-empty and top finite');
        if (!rows.length || !Number.isFinite(top)) throw new Error('lastVisibleRowIndex: rows must be non-empty and top finite');
        return rows.reduce((active, row, i) => row.getBoundingClientRect().top <= top ? i : active, FIRST_ROW_INDEX);
    }
    /** @param {Element[]} rows @param {HTMLElement} body @returns {number} */
    function bottomPinned(rows, body) {
        console.assert(rows.length > 0 && body instanceof Element, 'bottomPinned: rows must be non-empty and body an Element');
        if (!rows.length || !(body instanceof Element)) throw new Error('bottomPinned: rows must be non-empty and body an Element');
        if (body.scrollTop + body.clientHeight >= body.scrollHeight - BOTTOM_TOLERANCE) return rows.length - 1;
        return lastVisibleRowIndex(rows, body.getBoundingClientRect().top + TOP_AIR + ACTIVATION_SLACK_PX);
    }
    /** @param {HTMLElement} body @returns {number} */
    function railActiveIndex(body) {
        console.assert(body instanceof Element, 'railActiveIndex: body must be an Element');
        if (!(body instanceof Element)) throw new Error('railActiveIndex: body must be an Element');
        const rows = railRows(body);
        console.assert(rows.length > 0, 'railActiveIndex: a painted rail has rows to activate');
        if (!rows.length) throw new Error('railActiveIndex: a painted rail has rows to activate');
        return bottomPinned(rows, body);
    }
    /** @param {HTMLElement} rail @param {number} index */
    function markRailDots(rail, index) {
        console.assert(rail instanceof Element && Number.isInteger(index) && index >= 0, 'markRailDots: rail must be an Element and index a non-negative integer');
        if (!(rail instanceof Element) || !Number.isInteger(index) || index < 0) throw new Error('markRailDots: rail must be an Element and index a non-negative integer');
        rail.querySelectorAll(RAIL_DOT_SELECTOR).forEach((dot, i) => {
            dot.classList.toggle(ACTIVE_DOT_CLASS, i === index);
            if (i === index) dot.setAttribute('aria-current', 'true'); else dot.removeAttribute('aria-current');
        });
    }
    /** @param {HTMLElement} body @param {string} runId @returns {Element} */
    function railRowFor(body, runId) {
        console.assert(body instanceof Element && typeof runId === 'string' && runId.length > 0, 'railRowFor: body must be an Element and runId a non-empty string');
        if (!(body instanceof Element) || typeof runId !== 'string' || !runId) throw new Error('railRowFor: body must be an Element and runId a non-empty string');
        const row = body.querySelector(`${RUN_ROW_SELECTOR}[data-run-id="${CSS.escape(runId)}"]`);
        console.assert(row instanceof Element, 'railRowFor: the dot names a row in the body — rail and rows disagree');
        if (!(row instanceof Element)) throw new Error('railRowFor: the dot names a row in the body');
        return row;
    }
    /** @param {HTMLElement} body @param {string | undefined} runId */
    function jumpTo(body, runId) {
        console.assert(body instanceof Element && (typeof runId === 'string' || runId === undefined), 'jumpTo: body must be an Element and runId a string or undefined');
        if (!(body instanceof Element) || !(typeof runId === 'string' || runId === undefined)) throw new Error('jumpTo: body must be an Element and runId a string or undefined');
        console.assert(typeof runId === 'string' && runId.length > 0, 'jumpTo: a dot carries a non-empty runId — railRunId checked it at build');
        if (typeof runId !== 'string' || !runId) throw new Error('jumpTo: a dot carries a non-empty runId');
        scrollBodyTo(body, Math.max(0, Math.ceil(body.scrollTop + railRowFor(body, runId).getBoundingClientRect().top - body.getBoundingClientRect().top - TOP_AIR)));
    }
    /** @param {HTMLElement} body @param {number} top */
    function scrollBodyTo(body, top) {
        console.assert(body instanceof Element && Number.isFinite(top) && top >= 0, 'scrollBodyTo: body must be an Element and top a finite non-negative number');
        if (!(body instanceof Element) || !Number.isFinite(top) || top < 0) throw new Error('scrollBodyTo: body must be an Element and top a finite non-negative number');
        console.assert(typeof body.scrollTo === 'function', 'scrollBodyTo: Element.scrollTo is required');
        if (typeof body.scrollTo !== 'function') throw new Error('scrollBodyTo: Element.scrollTo is required');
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
    function runSanityChecks() {
        checkRailSegmentCases();
        assertRailInvalidInputs();
        checkRailMinSegment();
        console.log('OK: jump rail segments');
    }
    /** @type {any} */ (window).OpenLoopJumpRail = Object.freeze({ build, wire, runSanityChecks, geometry, host, TOP_AIR });
    if (ISOLATED_RUN) runSanityChecks();
})();
