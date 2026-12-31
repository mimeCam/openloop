// bubble.js — shared text-reveal grammar (graph.html + workflow-log.html): the bubble markup plus its two delegated taps, door (bindExpand) and copy (bindCopy — clipboard API with an execCommand fallback, so copy works on insecure origins too).
// Pages bind both once at init; every re-render is covered.
//
// The rule is visual, not typographic: ≤ FREE_LINES (10) painted lines where the text lives → shown in full, no chrome; more → folds to CLAMP_LINES (3) + one quiet one-way door, "show more".
// The line count belongs to the surface, not the string — the same text may be free in the wide panel and folded on a 240px card, and both readings are correct.
// A surface may claim its own threshold: bubbleHtml's freeLines rides as data-free-lines, and the gate + panel.css's matching clamp rule fold past THAT count.
// The visible depth when folded is separate: bubbleHtml's clampLines rides as data-clamp-lines and overrides the free-lines-implied clamp, for surfaces whose free threshold and folded depth differ (parsed blocks: free to 20, folded to 5).
//
// Render contract (one script turn — no frame of unfolded long text ever paints): build FREE markup with bubbleHtml(), inject it, call gateBubbles() synchronously; the scrollHeight read forces layout BEFORE paint.
// Both pages' panels are only ever translated off-screen, never display:none — a hidden box measures 0 lines.
//
// Measurement: line height from getComputedStyle px — the unitless 1.65 in panel.css resolves to px in Chrome/Firefox/current Safari, older WebKit reports the raw ratio (detected, backed out of font-size).
// The compare is a threshold, never an exact count, so sub-pixel drift over 10+ wrapped lines cannot mis-gate; it always measures the FREE pose (unfold-measure-refold) because a clamped -webkit-box can report scrollHeight === clientHeight in some engines.
//
// Cross-browser contract (Safari · Firefox · Chrome): keep the -webkit-box / -webkit-line-clamp / overflow:hidden trio — the only clamp dialect all three speak (Firefox aliases the prefix); mask dual-prefixed; no `lh` units anywhere (Safari 16.4+ only).
//
// Cross-render memory (three, all in this file — one home, no page twins): (1) fold expansion — snapshotExpansion/restoreExpansion; (2) copy — the tap and its insecure-origin fallback; (3) the reader's place — snapshotReading/restoreReading, a row anchor plus the text Range and the focus that a wholesale repaint would otherwise destroy.

(function () {
    'use strict';

    // Keep FREE_LINES / CLAMP_LINES in sync with the .wl-bubble-text.truncated clamp in panel.css, and LINE_HEIGHT_FALLBACK with its line-height.
    const FREE_LINES           = 10;   // ≤ 10 painted lines → shown in full
    const CLAMP_LINES          = 3;    // > 10 → folded pose (the CSS clamp)
    const LINE_HEIGHT_FALLBACK = 1.65; // only if computed line-height comes back unitless (old WebKit)
    const LINE_BOX_FLOOR       = 4;    // px — a used line-height is never this small
    const HALF_LINE_EPSILON    = 0.5;  // threshold slack for sub-pixel drift

    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools

    const PUBLIC_BUBBLE = Object.freeze(['bindCopy', 'bindExpand', 'bubbleHtml', 'copyText', 'gateBubbles',
        'layoutWorks', 'restoreExpansion', 'restoreReading', 'runBubbleSanityChecks', 'snapshotExpansion', 'snapshotReading']);

    const SCROLL_BODY_SEL = '.detail-panel-body';
    const BUBBLE_SEL = '.wl-bubble';
    const BUBBLE_TEXT_SEL = '.wl-bubble-text';
    const RUN_LOG_SEL = '.run-log';
    const EXPAND_BTN_CLASS = 'wl-expand-btn';
    const EXPAND_BTN_SEL = `.${EXPAND_BTN_CLASS}`;
    const ANCHOR_STEP_PX = 8;
    const ANCHOR_REACH_PX = 240;
    const ANCHOR_HORIZONTAL_CENTER_RATIO = 0.5;
    const UNIQUE_FOCUS_MATCH_COUNT = 1;
    const PRESERVE_SCROLL_FOCUS_OPTIONS = Object.freeze({ preventScroll: true });

    function esc(s) {
        return String(s ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function copyIcon() {
        return `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">` +
            `<rect x="9" y="9" width="13" height="13" rx="2"/>` +
            `<path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>` +
            `</svg>`;
    }

    function checkIcon() {
        return `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">` +
            `<path d="M20 6L9 17l-5-5"/>` +
            `</svg>`;
    }

    // Markup only, always FREE: no truncated class, the door hidden; `extra` rides the text element for page typography ('result-snippet', 'summary-text') — never a second truncation voice.
    // `freeLines` claims the surface's threshold (data-free-lines) instead of the shared FREE_LINES — lines are a property of the reading; only gateBubbles() may fold, after layout, per surface.
    // `clampLines` claims only the folded pose's visible depth (data-clamp-lines), leaving the threshold alone — omitted, the folded depth follows freeLines (or CLAMP_LINES when neither is claimed).
    function bubbleHtml(cls, text, extra, freeLines, clampLines) {
        const textCls = extra ? `wl-bubble-text ${extra}` : 'wl-bubble-text';
        const free = freeLines ? ` data-free-lines="${freeLines}"` : '';
        const clamp = clampLines ? ` data-clamp-lines="${clampLines}"` : '';
        return `<div class="wl-bubble ${cls}">
            <div class="${textCls}"${free}${clamp}>${esc(text)}</div>
            <button class="wl-expand-btn" hidden aria-expanded="false">show more</button>
            <button class="wl-bubble-copy" type="button" aria-label="Copy block">${copyIcon()}</button>
        </div>`;
    }

    // One line box, px — the unitless 1.65 in panel.css resolves to used px in Chrome/Firefox/current Safari; older WebKit reports the raw ratio ("1.65"), so anything under LINE_BOX_FLOOR falls back to font-size × 1.65.
    function lineHeightOf(el) {
        const lh = parseFloat(getComputedStyle(el).lineHeight);
        return (lh && lh >= LINE_BOX_FLOOR)
            ? lh
            : parseFloat(getComputedStyle(el).fontSize) * LINE_HEIGHT_FALLBACK;
    }

    function linesOf(el) {
        return el.scrollHeight / lineHeightOf(el);
    }

    // The surface's threshold: data-free-lines when claimed, FREE_LINES otherwise — an override, never a requirement.
    function freeLinesOf(el) {
        const n = parseFloat(el.dataset.freeLines);
        return n > 0 ? n : FREE_LINES;
    }

    // Threshold compare (never an exact count), always on the FREE pose — unfold-measure-refold, because a clamped -webkit-box can report scrollHeight === clientHeight in some engines.
    // The refold is a no-op for texts that were not folded.
    function isOverLimit(el) {
        const free = freeLinesOf(el);
        const folded = el.classList.contains('truncated');
        if (!folded) return linesOf(el) > free + HALF_LINE_EPSILON;
        el.classList.remove('truncated');
        const over = linesOf(el) > free + HALF_LINE_EPSILON;
        el.classList.add('truncated');
        return over;
    }

    function doorOf(text) {
        return text.parentElement.querySelector('.wl-expand-btn');
    }

    // Post-inject pass, same script turn as the innerHTML write: over the pass → fold + unhide the door; within it → free, door stays hidden.
    // OPEN (.expanded) texts are never re-folded — the door never relocks.
    function gateBubbles(container) {
        container.querySelectorAll('.wl-bubble-text').forEach(t => {
            if (t.classList.contains('expanded')) return;
            const over = isOverLimit(t);
            t.classList.toggle('truncated', over);
            const btn = doorOf(t);
            if (btn) btn.hidden = !over;
        });
    }

    // Once per page, at init — delegated on document in the CAPTURE phase, so a door inside a click-target card is heard BEFORE the card's own bubble-phase listener; stopPropagation keeps the tap a fold-opening, not a fold-and-open-panel.
    // One binding survives every innerHTML rewrite (5s polls, sub-section swaps) with zero listener stacking.
    /** @param {Element | Document | null | undefined} root @param {(() => void) | undefined} [onExpand] */
    function bindExpand(root, onExpand) {
        console.assert(root === null || root === undefined || root instanceof Element || root instanceof Document, 'bindExpand: root must be an Element, Document, null or undefined');
        const host = root ?? document;
        host.addEventListener('click', e => onDoorTap(/** @type {MouseEvent} */ (e), onExpand), true);
    }

    // ── Copy ──────────────────────────────────────────────────────────────────
    // bubbleHtml() renders the copy button, so bubble.js owns its tap too — one delegated binding per page, same contract as bindExpand (capture phase, survives every innerHTML rewrite, covers every surface that ever emits a bubble).
    // Both pages once carried private twins here and they drifted: workflow-log.js called navigator.clipboard.writeText bare, which THROWS on any insecure origin (http on a LAN IP/hostname — navigator.clipboard is undefined there) and every copy button on the page dies silently.

    function bindCopy(root, onError) {
        (root || document).addEventListener('click', e => onCopyTap(e, onError), true);
    }

    function onCopyTap(e, onError) {
        const btn = e.target.closest ? e.target.closest('.wl-bubble-copy') : null;
        if (!btn) return;
        e.stopPropagation(); // a copy tap copies — it must never also select the card/open the panel behind it
        const text = btn.closest('.wl-bubble')?.querySelector('.wl-bubble-text')?.textContent;
        if (text == null) return;
        flashCopyState(btn, copyText(text), onError);
    }

    function flashCopyState(btn, write, onError) {
        btn.innerHTML = checkIcon();
        clearTimeout(btn.copyTimer);
        write.then(
            () => { btn.copyTimer = setTimeout(() => { btn.innerHTML = copyIcon(); }, 2000); },
            () => {
                btn.innerHTML = copyIcon();
                if (onError) onError('Copy failed — clipboard unavailable');
            }
        );
    }

    // Clipboard API when the context has it (https / localhost), execCommand textarea fallback when it doesn't — the API object does not exist on insecure origins, and the fallback is the only copy dialect that works there.
    function copyText(text) {
        if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
        return legacyCopy(text);
    }

    function legacyCopy(text) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok ? Promise.resolve() : Promise.reject(new Error('execCommand copy failed'));
    }

    /** @param {MouseEvent} e @param {(() => void) | undefined} [onExpand] */
    function onDoorTap(e, onExpand) {
        const target = e.target instanceof Element ? e.target : null;
        const btn = target?.closest(EXPAND_BTN_SEL);
        if (!(btn instanceof HTMLElement) || btn.hidden) return;
        e.stopPropagation();
        openDoor(btn, onExpand);
    }

    // The reveal: the fold dissolves (the mask transition in panel.css) and the door is consumed — there is no "show less", the grammar is one-way.
    // Focus rides into the text when the door held it (keyboard), so it never falls to <body>; a pointer click keeps focus where it was.
    /** @param {HTMLElement} btn @param {(() => void) | undefined} [onExpand] */
    function openDoor(btn, onExpand) {
        const text = btn.parentElement?.querySelector('.wl-bubble-text');
        console.assert(text instanceof Element, 'openDoor: expand door has no bubble text');
        if (!(text instanceof Element)) throw new Error('openDoor: expand door has no bubble text');
        const heldFocus = document.activeElement === btn;
        text.classList.remove('truncated');
        text.classList.add('expanded');
        btn.remove();
        if (heldFocus) focusText(text);
        console.assert(text.classList.contains('expanded') && !text.classList.contains('truncated') && !btn.isConnected, 'openDoor: DOM must be unfolded and door consumed before onExpand');
        if (onExpand) onExpand();
    }

    function focusText(text) {
        text.tabIndex = -1;
        text.focus({ preventScroll: true });
    }

    // Expansion memory across the 5s poll re-renders — only OPEN doors are recorded: a FREE text that later grows re-enters in its correct (folded) pose, an OPEN one never relocks (open wins when text grows under an open fold).
    // Key = first 200 chars, so appended growth (streaming) keeps the key.
    // The kind (parent + text classes) rides with it: a parsed text block
    // re-states the summary's opening verbatim, so prefix alone names two
    // bubbles in one row. Occurrence separates true twins of one kind.
    function snapshotExpansion(container) {
        const open = new Map();
        container.querySelectorAll('.wl-bubble-text.expanded')
            .forEach(t => open.set(indexedKey(container, t), true));
        return open;
    }

    function restoreExpansion(container, snap) {
        container.querySelectorAll('.wl-bubble-text').forEach(t => {
            if (!snap.get(indexedKey(container, t))) return;
            t.classList.remove('truncated');
            t.classList.add('expanded');
            const btn = doorOf(t);
            if (btn) btn.remove();
        });
    }

    function bubbleIdentity(t) {
        const parent = t.parentElement;
        // Fold state (expanded / truncated) is pose, not identity: the
        // snapshot reads an open bubble, the restore reads its folded twin.
        const kind = t.className.split(/\s+/).filter(c => c !== 'expanded' && c !== 'truncated').join(' ');
        return `${parent ? parent.className : ''}\n${kind}\n${t.textContent.slice(0, 200)}`;
    }

    function occurrenceOf(scope, t) {
        const identity = bubbleIdentity(t);
        let occurrence = 0;
        for (const candidate of scope.querySelectorAll(BUBBLE_TEXT_SEL)) {
            if (candidate === t) return occurrence;
            if (bubbleIdentity(candidate) === identity) occurrence += 1;
        }
        return occurrence;
    }

    function indexedKey(scope, t) {
        return `${bubbleIdentity(t)}\n#${occurrenceOf(scope, t)}`;
    }

    function bubbleAt(scope, identity, occurrence) {
        const matches = [...scope.querySelectorAll(BUBBLE_TEXT_SEL)].filter(t => bubbleIdentity(t) === identity);
        return matches[occurrence] ?? null;
    }

    // MARK: Reading stillness
    /** @typedef {{ runId: string, key: string, occurrence: number, delta: number, rowDelta: number }} ReadingAnchor */
    /** @typedef {{ runId: string, key: string, occurrence: number, offset: number }} ReadingEnd */
    /** @typedef {{ start: ReadingEnd | null, end: ReadingEnd | null }} ReadingRange */
    /** @typedef {{ runId: string | null, selector: string, key: string | null, occurrence: number }} ReadingFocus */
    /** @typedef {{ body: Element, anchor: ReadingAnchor | null, range: ReadingRange | null, focus: ReadingFocus | null }} ReadingSnap */

    /** @param {Element} el @returns {Element} */
    function scrollBodyOf(el) {
        console.assert(el instanceof Element, 'scrollBodyOf: el must be an Element');
        const body = el.closest(SCROLL_BODY_SEL);
        if (!body) throw new Error('bubble: snapshotReading requires a .detail-panel-body ancestor');
        return body;
    }

    /** @param {Node | null} node @returns {Element | null} */
    function bubbleOfNode(node) {
        console.assert(node === null || node instanceof Node, 'bubbleOfNode: node must be a Node or null');
        const host = node instanceof Text ? node.parentElement : node;
        return host instanceof Element ? host.closest(BUBBLE_TEXT_SEL) : null;
    }

    /** @param {Element | null} el @returns {string | null} */
    function rowKeyOf(el) {
        console.assert(el === null || el instanceof Element, 'rowKeyOf: el must be an Element or null');
        const row = el?.closest(RUN_LOG_SEL);
        return row instanceof HTMLElement ? (row.dataset.runId || null) : null;
    }

    /** @param {ParentNode} scope @param {string} runId @returns {Element | null} */
    function rowById(scope, runId) {
        console.assert(scope !== null && typeof scope.querySelector === 'function', 'rowById: scope must be a ParentNode');
        console.assert(typeof runId === 'string' && runId.length > 0, 'rowById: runId must be a non-empty string');
        return scope.querySelector(`${RUN_LOG_SEL}[data-run-id="${CSS.escape(runId)}"]`);
    }

    /** @param {Element} body @param {Selection | null} sel @returns {Element | null} */
    function anchorBubbleOf(body, sel) {
        console.assert(body instanceof Element, 'anchorBubbleOf: body must be an Element');
        const held = bubbleOfNode(sel?.anchorNode ?? null);
        return held && body.contains(held) ? held : topBubbleOf(body);
    }

    /** @param {Element} body @returns {Element | null} */
    function topBubbleOf(body) {
        console.assert(body instanceof Element, 'topBubbleOf: body must be an Element');
        const { left, top, width, height } = body.getBoundingClientRect();
        const x = left + width * ANCHOR_HORIZONTAL_CENTER_RATIO, reach = Math.min(height, ANCHOR_REACH_PX);
        for (let dy = ANCHOR_STEP_PX; dy < reach; dy += ANCHOR_STEP_PX) {
            const bubble = bubbleOfNode(document.elementFromPoint(x, top + dy));
            if (bubble && body.contains(bubble)) return bubble;
        }
        return null;
    }

    /** @param {Element} el @returns {ReadingSnap} */
    function snapshotReading(el) {
        console.assert(el instanceof Element, 'snapshotReading: el must be an Element');
        const body = scrollBodyOf(el);
        const bubble = anchorBubbleOf(body, document.getSelection());
        return {
            body, anchor: bubble ? anchorOf(body, bubble) : null,
            range: rangeAddressOf(el), focus: focusAddressOf(el)
        };
    }

    /** @param {Element} body @param {Element} bubble @returns {ReadingAnchor | null} */
    function anchorOf(body, bubble) {
        console.assert(body instanceof Element && bubble instanceof Element && body.contains(bubble),
            'anchorOf: bubble must be an Element inside body');
        const row = bubble.closest(RUN_LOG_SEL);
        if (!(row instanceof HTMLElement) || !row.dataset.runId) return null;
        const { top } = body.getBoundingClientRect();
        return { runId: row.dataset.runId, key: bubbleIdentity(bubble), occurrence: occurrenceOf(row, bubble),
            delta: bubble.getBoundingClientRect().top - top, rowDelta: row.getBoundingClientRect().top - top };
    }

    /** @param {Element} el @param {ReadingSnap} snap */
    function restoreReading(el, snap) {
        console.assert(el instanceof Element, 'restoreReading: el must be an Element');
        console.assert(snap !== null && typeof snap === 'object' && snap.body instanceof Element,
            'restoreReading: snap must come from snapshotReading');
        if (snap.anchor) correctScroll(snap.body, snap.anchor, bubbleOfAnchor(el, snap.anchor));
        restoreRange(el, snap.range);
        restoreFocus(el, snap.focus);
    }

    /** @param {Element} body @param {ReadingAnchor} anchor @param {Element | null} bubble */
    function correctScroll(body, anchor, bubble) {
        console.assert(body instanceof Element, 'correctScroll: body must be an Element');
        console.assert(Number.isFinite(anchor.delta) && Number.isFinite(anchor.rowDelta), 'correctScroll: anchor deltas must be finite');
        const row = rowById(body, anchor.runId);
        if (!row) return;
        const target = bubble ?? row;
        const baseline = bubble ? anchor.delta : anchor.rowDelta;
        body.scrollTop += Math.round((target.getBoundingClientRect().top - body.getBoundingClientRect().top) - baseline);
    }

    /** @param {ParentNode} row @param {string} key @param {number} [occurrence] @returns {Element | null} */
    function bubbleOf(row, key, occurrence = 0) {
        console.assert(row !== null && typeof row.querySelectorAll === 'function', 'bubbleOf: row must be a ParentNode');
        console.assert(typeof key === 'string', 'bubbleOf: key must be a string');
        console.assert(Number.isInteger(occurrence) && occurrence >= 0, 'bubbleOf: occurrence must be a non-negative integer');
        return bubbleAt(row, key, occurrence);
    }

    /** @param {ParentNode} el @param {ReadingAnchor} anchor @returns {Element | null} */
    function bubbleOfAnchor(el, anchor) {
        console.assert(el !== null && anchor !== null && typeof anchor.runId === 'string', 'bubbleOfAnchor: el and anchor required');
        const row = rowById(el, anchor.runId);
        return row ? bubbleOf(row, anchor.key, anchor.occurrence) : null;
    }

    /** @param {Element} el @returns {ReadingRange | null} */
    function rangeAddressOf(el) {
        console.assert(el instanceof Element, 'rangeAddressOf: el must be an Element');
        const sel = document.getSelection();
        if (!sel || sel.isCollapsed || !el.contains(sel.anchorNode)) return null;
        return { start: readingEnd(sel.anchorNode, sel.anchorOffset), end: readingEnd(sel.focusNode, sel.focusOffset) };
    }

    /** @param {Node | null} node @param {number} offset @returns {ReadingEnd | null} */
    function readingEnd(node, offset) {
        console.assert(Number.isInteger(offset) && offset >= 0, 'readingEnd: offset must be a non-negative integer');
        const bubble = bubbleOfNode(node);
        const text = bubble?.firstChild;
        const runId = rowKeyOf(bubble);
        if (!bubble || !runId || !(text instanceof Text)) return null;
        console.assert(node !== text || offset <= text.length, 'readingEnd: offset exceeds text length');
        const edge = offset > 0 ? text.length : 0;
        const row = bubble.closest(RUN_LOG_SEL);
        return { runId, key: bubbleIdentity(bubble), occurrence: row ? occurrenceOf(row, bubble) : 0, offset: node === text ? offset : edge };
    }

    /** @param {ParentNode} el @param {ReadingEnd | null} end @returns {Range | null} */
    function rangeFromAnchor(el, end) {
        if (!end) return null;
        console.assert(Number.isInteger(end.offset) && end.offset >= 0, 'rangeFromAnchor: offset must be a non-negative integer');
        const row = rowById(el, end.runId);
        const text = row ? bubbleOf(row, end.key, end.occurrence)?.firstChild : null;
        if (!(text instanceof Text) || text.length < end.offset) return null;
        return collapsedRange(text, end.offset);
    }

    /** @param {Text} text @param {number} offset @returns {Range} */
    function collapsedRange(text, offset) {
        console.assert(text instanceof Text, 'collapsedRange: text must be a Text node');
        console.assert(Number.isInteger(offset) && offset >= 0 && offset <= text.length, 'collapsedRange: offset out of bounds');
        const range = document.createRange();
        range.setStart(text, offset);
        range.setEnd(text, offset);
        return range;
    }

    /** @returns {Selection} */
    function requireSelection() {
        const sel = document.getSelection();
        if (!sel) throw new Error('bubble: document.getSelection() unavailable');
        return sel;
    }

    /** @param {Range} range @returns {string} */
    function applySelection(range) {
        console.assert(range instanceof Range, 'applySelection: range must be a Range');
        const sel = requireSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return sel.toString();
    }

    /** @param {ParentNode} el @param {ReadingRange | null} saved */
    function restoreRange(el, saved) {
        console.assert(el !== null && typeof el.querySelector === 'function', 'restoreRange: el must be a ParentNode');
        if (!saved) return;
        const a = rangeFromAnchor(el, saved.start);
        const b = rangeFromAnchor(el, saved.end);
        const range = a && b ? spanOf(a, b) : (a ?? b);
        if (range) applySelection(range);
    }

    /** @param {Range} a @param {Range} b @returns {boolean} */
    function isOrderedBefore(a, b) {
        console.assert(a instanceof Range && b instanceof Range, 'isOrderedBefore: both endpoints must be Ranges');
        if (a.startContainer === b.startContainer) return a.startOffset <= b.startOffset;
        return Boolean(a.startContainer.compareDocumentPosition(b.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING);
    }

    /** @param {Range} a @param {Range} b @returns {Range} */
    function spanOf(a, b) {
        console.assert(a instanceof Range && b instanceof Range, 'spanOf: both endpoints must be Ranges');
        const [first, second] = isOrderedBefore(a, b) ? [a, b] : [b, a];
        const range = document.createRange();
        range.setStart(first.startContainer, first.startOffset);
        range.setEnd(second.startContainer, second.startOffset);
        return range;
    }

    /** @param {Element} el @returns {ReadingFocus | null} */
    function focusAddressOf(el) {
        console.assert(el instanceof Element, 'focusAddressOf: el must be an Element');
        const active = document.activeElement;
        if (!active || !el.contains(active) || active.classList.length === 0) return null;
        const selector = [...active.classList].map(c => `.${CSS.escape(c)}`).join('');
        const text = active.closest(BUBBLE_SEL)?.querySelector(BUBBLE_TEXT_SEL);
        const row = text?.closest(RUN_LOG_SEL);
        return { runId: rowKeyOf(active), selector, key: bubbleKeyOf(active),
            occurrence: text && row ? occurrenceOf(row, text) : 0 };
    }

    /** @param {Element} el @returns {string | null} */
    function bubbleKeyOf(el) {
        console.assert(el instanceof Element, 'bubbleKeyOf: el must be an Element');
        const text = el.closest(BUBBLE_SEL)?.querySelector(BUBBLE_TEXT_SEL);
        return text ? bubbleIdentity(text) : null;
    }

    /** @param {ParentNode} el @param {ReadingFocus} saved @returns {HTMLElement | null} */
    function focusTargetOf(el, saved) {
        console.assert(saved !== null && saved.selector.length > 0, 'focusTargetOf: saved focus must carry a non-empty selector');
        const row = saved.runId ? rowById(el, saved.runId) : el;
        if (!row) return null;
        const hits = [...row.querySelectorAll(saved.selector)].filter(b => bubbleKeyOf(b) === saved.key);
        if (saved.key === null) {
            const [only] = hits;
            return hits.length === UNIQUE_FOCUS_MATCH_COUNT && only instanceof HTMLElement ? only : null;
        }
        const target = hits[saved.occurrence ?? 0];
        return target instanceof HTMLElement ? target : null;
    }

    /** @param {ParentNode} el @param {ReadingFocus | null} saved */
    function restoreFocus(el, saved) {
        if (!saved) return;
        focusTargetOf(el, saved)?.focus(PRESERVE_SCROLL_FOCUS_OPTIONS);
    }

    // ── Sanity checks (flip ISOLATED_RUN=true to run in DevTools) ────────────
    const LAYOUT_BUBBLE_CHECKS = Object.freeze([checkLineGate, checkDoorOpens, checkCopyTap, checkSnapshotMemory, checkReadingMemory, checkSelectionInk]);

    function runBubbleSanityChecks() {
        checkBubbleHtmlShape();
        checkExportSurface();
        if (!layoutWorks()) {
            console.log('Bubble checks: markup verified; gate/door/memory checks skipped — no layout engine (jsdom).');
            return;
        }
        for (const check of LAYOUT_BUBBLE_CHECKS) check();
        console.log('All bubble sanity checks passed.');
    }

    function checkExportSurface() {
        const api = /** @type {Window & { OpenLoopBubble?: Record<string, unknown> }} */ (/** @type {unknown} */ (window)).OpenLoopBubble;
        if (!api) throw new Error('exports: window.OpenLoopBubble is missing');
        const names = Object.keys(api).sort();
        const sameNames = names.length === PUBLIC_BUBBLE.length && names.every((name, i) => name === PUBLIC_BUBBLE[i]);
        console.assert(Object.isFrozen(api) && sameNames,
            'exports: frozen, and exactly the names both pages draw — a new one is spelled here, a dead one goes private');
        console.log(`OK: export surface (frozen · ${names.length} names · private by default)`);
    }

    // scrollHeight is 0 for everything without a layout engine (jsdom) — the gate/door/memory checks are meaningless there; skip, don't fake (same convention as graph.js's fadeDisplay probe).
    function layoutWorks() {
        const probe = document.createElement('div');
        probe.style.whiteSpace = 'pre';
        probe.textContent = 'a\nb';
        document.body.appendChild(probe);
        const works = probe.scrollHeight > 0;
        probe.remove();
        return works;
    }

    // Focus must work inside the probe, so no visibility:hidden — fixed at the viewport corner instead (checks are a DevTools-only flash), and above whatever the page has open: a check never depends on the door's leftovers.
    function probeHost() {
        const host = document.createElement('div');
        host.style.cssText = 'width:360px;position:fixed;top:0;left:0;z-index:9999';
        document.body.appendChild(host);
        return host;
    }

    // Explicit \n breaks make the painted line count deterministic at any probe width (white-space:pre-wrap honors them) — no font guessing.
    function linesText(n) {
        return Array.from({ length: n }, (_, i) => 'line ' + (i + 1)).join('\n');
    }

    function checkBubbleHtmlShape() {
        const html = bubbleHtml('output error', 'hi "there" <&>', 'result-snippet');
        console.assert(html.includes('class="wl-bubble output error"'), 'bubbleHtml: variant classes ride the bubble');
        console.assert(html.includes('class="wl-bubble-text result-snippet"'), 'bubbleHtml: extra class rides the text');
        console.assert(html.includes('&quot;') && html.includes('&lt;&amp;&gt;'), 'bubbleHtml: text is escaped');
        console.assert(html.includes('<button class="wl-expand-btn" hidden aria-expanded="false">'), 'bubbleHtml: door ships hidden');
        console.assert(!html.includes('truncated'), "bubbleHtml: markup is FREE — folding is gateBubbles' job, never a char guess");
        console.assert(!html.includes('wl-bubble-label'), 'bubbleHtml: the dead label param stays dead');
        console.assert(!html.includes('data-free-lines'), 'bubbleHtml: no override claimed → no data attribute');
        console.assert(!html.includes('data-clamp-lines'), 'bubbleHtml: no clamp claim → no data attribute');
        const sized = bubbleHtml('output', 'hi', null, 5);
        console.assert(sized.includes('data-free-lines="5"'), 'bubbleHtml: a surface free-lines claim rides as data');
        console.assert(!sized.includes('data-clamp-lines'), 'bubbleHtml: a free-lines claim alone leaves the folded depth implied');
        const decoupled = bubbleHtml('output', 'hi', null, 10, 3);
        console.assert(decoupled.includes('data-free-lines="10"') && decoupled.includes('data-clamp-lines="3"'),
            'bubbleHtml: a clamp claim rides beside its free-lines threshold');
        console.log('OK: bubbleHtml shape (free markup, hidden door, escaped)');
    }

    function checkLineGate() {
        const host = probeHost();
        [[2, false], [10, false], [11, true], [40, true]].forEach(([n, fold]) => {
            host.innerHTML = bubbleHtml('output', linesText(n));
            gateBubbles(host);
            const text = host.querySelector('.wl-bubble-text');
            const door = host.querySelector('.wl-expand-btn');
            console.assert(text.classList.contains('truncated') === fold,
                'gate: ' + n + ' lines → ' + (fold ? 'folded' : 'free'));
            console.assert(door && door.hidden === !fold,
                'gate: ' + n + ' lines → door ' + (fold ? 'offered' : 'hidden'));
            assertClampPose(text, fold);
        });
        // A surface's own claim: the gate folds past THAT count, not the shared 10.
        [[2, false, 2], [3, true, 2], [5, false, 5], [6, true, 5], [11, true, 5]].forEach(([n, fold, free]) => {
            host.innerHTML = bubbleHtml('output', linesText(n), null, free);
            gateBubbles(host);
            const text = host.querySelector('.wl-bubble-text');
            const door = host.querySelector('.wl-expand-btn');
            console.assert(text.classList.contains('truncated') === fold,
                `gate: ${n} lines at free=${free} → ${fold ? 'folded' : 'free'}`);
            console.assert(door && door.hidden === !fold,
                `gate: ${n} lines at free=${free} → door ${fold ? 'offered' : 'hidden'}`);
            assertClampPose(text, fold, free);
        });
        // A decoupled surface: free threshold and folded depth are different numbers (parsed blocks).
        [[10, false], [11, true], [40, true]].forEach(([n, fold]) => {
            host.innerHTML = bubbleHtml('output', linesText(n), null, 10, 3);
            gateBubbles(host);
            const text = host.querySelector('.wl-bubble-text');
            const door = host.querySelector('.wl-expand-btn');
            console.assert(text.classList.contains('truncated') === fold,
                `gate: ${n} lines at free=10 clamp=3 → ${fold ? 'folded' : 'free'}`);
            console.assert(door && door.hidden === !fold,
                `gate: ${n} lines at free=10 clamp=3 → door ${fold ? 'offered' : 'hidden'}`);
            assertClampPose(text, fold, 3);
        });
        host.remove();
        console.log('OK: line gate (≤10 free · ≥11 folds at 3 · a claimed free-lines folds at its own depth · free=10/clamp=3 decouples)');
    }

    // Computed clamp styles are engine-dependent in jsdom — skip, don't fake (same convention as graph.js's fadeDisplay probe).
    function assertClampPose(text, fold, clampLines) {
        const clamp = getComputedStyle(text).webkitLineClamp;
        if (clamp === undefined || clamp === '') return;
        const want = clampLines || CLAMP_LINES;
        console.assert((clamp === String(want)) === fold, 'gate: clamp pose matches the fold');
    }

    function checkDoorOpens() {
        const host = probeHost();
        bindExpand(host);
        let cardTaps = 0;
        const card = document.createElement('div');
        card.addEventListener('click', () => cardTaps++); // the cell's selectNode stand-in
        card.innerHTML = bubbleHtml('output', linesText(40));
        host.appendChild(card);
        gateBubbles(host);
        const door = card.querySelector('.wl-expand-btn');
        door.focus();
        door.click();
        const text = card.querySelector('.wl-bubble-text');
        console.assert(text.classList.contains('expanded') && !text.classList.contains('truncated'), 'door: opens the fold, one-way');
        console.assert(!card.querySelector('.wl-expand-btn'), 'door: consumed on use — no show less');
        console.assert(cardTaps === 0, 'door: the tap never reaches the card (no fold-and-open-panel)');
        console.assert(document.activeElement === text, 'door: focus hands off into the whole text');
        host.remove();
        console.log('OK: door opens in place, is consumed, hands focus off');
    }

    // The copy tap: delegated + capture-phase, so it writes the bubble's text and never reaches a click-target card behind it.
    // writeText is stubbed for determinism (DevTools); the promise rejection path is exercised by hand on an insecure origin.
    function checkCopyTap() {
        const host = probeHost();
        const errors = [];
        bindCopy(host, msg => errors.push(msg));
        let cardTaps = 0;
        const card = document.createElement('div');
        card.addEventListener('click', () => cardTaps++); // the cell's selectNode stand-in
        card.innerHTML = bubbleHtml('output', 'copy me');
        host.appendChild(card);
        const btn = card.querySelector('.wl-bubble-copy');
        let wrote = null;
        try {
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: { writeText: t => { wrote = t; return Promise.resolve(); } }
            });
            btn.click();
        } finally {
            delete navigator.clipboard; // own property gone → prototype getter (or absence) restored
        }
        console.assert(wrote === 'copy me', 'copy: the tap writes the bubble text');
        console.assert(cardTaps === 0, 'copy: the tap never reaches the card');
        console.assert(errors.length === 0, 'copy: a successful write reports no error');
        host.remove();
        console.log('OK: copy tap (delegated, silent to the card, writes the text)');
    }

    function checkSnapshotMemory() {
        const host = probeHost();
        bindExpand(host);
        host.innerHTML = bubbleHtml('output', linesText(40)) + bubbleHtml('output', linesText(2));
        gateBubbles(host);
        console.assert(snapshotExpansion(host).size === 0, 'snapshot: only OPEN doors recorded — folded and free are not');
        host.querySelector('.wl-expand-btn').click();
        const snap = snapshotExpansion(host);
        host.innerHTML = bubbleHtml('output', linesText(40)) + bubbleHtml('output', linesText(2));
        restoreExpansion(host, snap);
        gateBubbles(host);
        const first = host.querySelectorAll('.wl-bubble-text')[0];
        const doors = [...host.querySelectorAll('.wl-expand-btn')];
        console.assert(first.classList.contains('expanded'), 'snapshot/restore: an open door survives the re-render');
        console.assert(doors.length === 1 && doors[0].hidden, 'snapshot/restore: the free text keeps its hidden door');
        host.remove();
        console.log('OK: expansion memory across re-renders');
    }

    // MARK: Reading stillness checks
    const READING_THREAD_ID = 'thread-messages';
    const READING_THREAD_SEL = `#${READING_THREAD_ID}`;
    const READING_HOST_HEIGHT_PX = 96;
    const READING_ANCHOR_TOLERANCE_PX = 1;
    const READING_PROBE_ROW_LEAD = 'r0';
    const READING_PROBE_ROW_FIRST = 'r1';
    const READING_PROBE_ROW_TARGET = 'r2';
    const READING_PROBE_LEAD_LINES = 9;
    const READING_PROBE_FIRST_LINES = 4;
    const READING_PROBE_FOLDED_LINES = 20;
    const READING_PROBE_TARGET_TEXT = 'the reader is here';
    const READING_PROBE_EDITED_TEXT = 'the text was edited';
    const READING_PROBE_SELECT_START = 0;
    const READING_PROBE_SELECT_END = 9;
    const READING_PROBE_SCROLL_SELECTED_PX = 40;
    const READING_PROBE_SCROLL_TOPMOST_PX = 30;
    const SELECTION_WASH_COLOR = 'rgba(52, 199, 89, 0.28)';
    const SELECTION_PROBE_TEXT = 'ink';
    const SELECTION_PSEUDO = '::selection';
    const DUPLICATE_PREFIX_ROW_ID = 'rdup';
    const DUPLICATE_PREFIX_LINES = 30;
    const DUPLICATE_PREFIX_SUMMARY_TAIL = 'SUMMARY-TAIL';
    const DUPLICATE_PREFIX_TEXT_TAIL = 'TEXT-TAIL';
    const DUPLICATE_PREFIX_SCROLL_PX = 40;
    const READING_PROBES = Object.freeze([
        assertReadingHolds, assertReadingAnchorsTopmost, assertEditedDrops, assertSplicedDrops, assertReadingFocus, assertDuplicatePrefixAnchor
    ]);

    /** @param {ParentNode} root @param {string} sel @returns {HTMLElement} */
    function probeEl(root, sel) {
        console.assert(typeof sel === 'string' && sel.length > 0, 'probeEl: sel must be non-empty');
        const hit = root.querySelector(sel);
        if (!(hit instanceof HTMLElement)) throw new Error(`bubble probe missing ${sel}`);
        return hit;
    }

    /** @param {string} id @param {string} text @returns {string} */
    function readingRow(id, text) {
        console.assert(id.length > 0, 'readingRow: id must be non-empty');
        return `<div class="run-log" data-run-id="${id}">${bubbleHtml('output', text)}</div>`;
    }

    /** @param {string} [targetText] @returns {string} */
    function readingRows(targetText = READING_PROBE_TARGET_TEXT) {
        return [
            readingRow(READING_PROBE_ROW_FIRST, linesText(READING_PROBE_FIRST_LINES)),
            readingRow(READING_PROBE_ROW_TARGET, targetText),
        ].join('');
    }

    /** @returns {string} */
    function readingRowsGrown() {
        return [
            readingRow(READING_PROBE_ROW_LEAD, linesText(READING_PROBE_LEAD_LINES)),
            readingRows(),
        ].join('');
    }

    /** @returns {string} */
    function readingHost() {
        return `
            <div class="detail-panel-body" style="height:${READING_HOST_HEIGHT_PX}px;overflow:auto">
                <div id="${READING_THREAD_ID}">${readingRows()}</div>
            </div>`;
    }

    /** @param {Element} el @param {string} html @param {ReadingSnap} snap */
    function repaint(el, html, snap) {
        console.assert(el instanceof Element && typeof html === 'string', 'repaint: el and html required');
        el.innerHTML = html;
        gateBubbles(el);
        restoreReading(el, snap);
    }

    /** @param {ParentNode} el @param {string} runId @param {number} from @param {number} to @returns {string} */
    function selectWithin(el, runId, from, to) {
        const text = readingTextNode(el, runId);
        console.assert(from >= 0 && to >= from && to <= text.length, 'selectWithin: range bounds invalid');
        const range = document.createRange();
        range.setStart(text, from);
        range.setEnd(text, to);
        return applySelection(range);
    }

    /** @param {ParentNode} el @param {string} runId @returns {Text} */
    function readingTextNode(el, runId) {
        const text = rowById(el, runId)?.querySelector(BUBBLE_TEXT_SEL)?.firstChild;
        if (!(text instanceof Text)) throw new Error(`bubble probe: row ${runId} carries no childless text node`);
        return text;
    }

    /** @param {ReadingSnap} snap @param {ParentNode} el @returns {number | null} */
    function anchorDelta(snap, el) {
        const bubble = snap.anchor ? bubbleOfAnchor(el, snap.anchor) : null;
        return bubble ? bubble.getBoundingClientRect().top - snap.body.getBoundingClientRect().top : null;
    }

    function checkReadingMemory() {
        const host = probeHost();
        host.innerHTML = readingHost();
        for (const probe of READING_PROBES) probe(host);
        releaseReadingProbe(host);
        console.log("OK: the reader's place across a rewrite (Range · row anchor · focus)");
    }

    /** @param {Element} host */
    function releaseReadingProbe(host) {
        requireSelection().removeAllRanges();
        host.remove();
    }

    /** @param {Element} host */
    function assertReadingHolds(host) {
        const el = probeEl(host, READING_THREAD_SEL);
        const words = selectWithin(el, READING_PROBE_ROW_TARGET, READING_PROBE_SELECT_START, READING_PROBE_SELECT_END);
        probeEl(host, SCROLL_BODY_SEL).scrollTop = READING_PROBE_SCROLL_SELECTED_PX;
        const snap = snapshotReading(el);
        const was = anchorDelta(snap, el);
        repaint(el, readingRowsGrown(), snap);
        assertSelectionIs(words);
        assertAnchorHeld(snap, el, was, 'the same words stay under the eye');
    }

    /** @param {string} words */
    function assertSelectionIs(words) {
        console.assert(words.length > 0, 'assertSelectionIs: expected words must be non-empty');
        console.assert(requireSelection().toString() === words,
            'reading: the highlight survives the rewrite, word for word');
    }

    /** @param {ReadingSnap} snap @param {ParentNode} el @param {number | null} was @param {string} what */
    function assertAnchorHeld(snap, el, was, what) {
        const now = anchorDelta(snap, el);
        console.assert(now !== null && was !== null && Math.abs(now - was) < READING_ANCHOR_TOLERANCE_PX,
            `reading: the anchor keeps its distance from the body's top edge — ${what}`);
    }

    /** @param {Element} host */
    function assertReadingAnchorsTopmost(host) {
        const el = topmostReadingProbe(host);
        const snap = snapshotReading(el);
        console.assert(snap.anchor?.runId === READING_PROBE_ROW_FIRST,
            'reading: with nothing selected, the topmost bubble under the eye is the anchor');
        const was = anchorDelta(snap, el);
        repaint(el, readingRowsGrown(), snap);
        assertAnchorHeld(snap, el, was, 'an unselected reading keeps its place');
    }

    /** @param {Element} host @returns {HTMLElement} */
    function topmostReadingProbe(host) {
        const el = probeEl(host, READING_THREAD_SEL);
        el.innerHTML = readingRows();
        requireSelection().removeAllRanges();
        probeEl(host, SCROLL_BODY_SEL).scrollTop = READING_PROBE_SCROLL_TOPMOST_PX;
        return el;
    }

    /** @param {Element} host */
    function assertEditedDrops(host) {
        const el = probeEl(host, READING_THREAD_SEL);
        el.innerHTML = readingRows();
        selectWithin(el, READING_PROBE_ROW_TARGET, READING_PROBE_SELECT_START, READING_PROBE_SELECT_END);
        const snap = snapshotReading(el);
        el.innerHTML = readingRows(READING_PROBE_EDITED_TEXT);
        restoreReading(el, snap);
        console.assert(requireSelection().toString() === '', 'reading: an edited bubble drops the highlight — never a misplaced one');
    }

    /** @param {Element} host */
    function assertSplicedDrops(host) {
        const el = probeEl(host, READING_THREAD_SEL);
        el.innerHTML = readingRows();
        selectWithin(el, READING_PROBE_ROW_TARGET, READING_PROBE_SELECT_START, READING_PROBE_SELECT_END);
        const snap = snapshotReading(el);
        el.innerHTML = readingRow(READING_PROBE_ROW_FIRST, linesText(READING_PROBE_FIRST_LINES));
        restoreReading(el, snap);
        console.assert(requireSelection().toString() === '',
            'reading: a deleted row drops the highlight — nothing to restore to');
    }

    /** @param {Element} host */
    function assertReadingFocus(host) {
        const el = foldedReadingProbe(host);
        const door = probeEl(el, EXPAND_BTN_SEL);
        door.focus();
        const snap = snapshotReading(el);
        repaint(el, readingRow(READING_PROBE_ROW_FIRST, linesText(READING_PROBE_FOLDED_LINES)), snap);
        const active = document.activeElement;
        console.assert(active !== door && Boolean(active?.classList.contains(EXPAND_BTN_CLASS)),
            'reading: focus returns to the same seat in the same bubble — the same injury, another sense');
    }

    // A parsed text block re-states the summary's opening verbatim, so the
    // summary bubble and the text bubble share their first 200 chars while
    // differing after it. The anchor must stay on the text block — never
    // fall back to the earlier summary bubble on repaint.
    /** @param {Element} host */
    function assertDuplicatePrefixAnchor(host) {
        const el = probeEl(host, READING_THREAD_SEL);
        const html = duplicatePrefixRow();
        el.innerHTML = html;
        gateBubbles(el);
        const textBubble = probeEl(el, '.wl-bubble.text .wl-bubble-text');
        const text = textBubble.firstChild;
        if (!(text instanceof Text)) throw new Error('duplicate-prefix: text block carries no text node');
        const start = text.data.indexOf(DUPLICATE_PREFIX_TEXT_TAIL);
        console.assert(start > 200, 'duplicate-prefix: the distinguishing tail sits past the 200-char prefix');
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, start + DUPLICATE_PREFIX_TEXT_TAIL.length);
        applySelection(range);
        probeEl(host, SCROLL_BODY_SEL).scrollTop = DUPLICATE_PREFIX_SCROLL_PX;
        const snap = snapshotReading(el);
        const was = anchorDelta(snap, el);
        repaint(el, html, snap);
        console.assert(requireSelection().toString() === DUPLICATE_PREFIX_TEXT_TAIL,
            'reading: a duplicate-prefix selection stays in the text block, never the summary twin');
        assertAnchorHeld(snap, el, was, 'a duplicate-prefix anchor keeps its bubble across a repaint');
    }

    /** @returns {string} */
    function duplicatePrefixRow() {
        const shared = linesText(DUPLICATE_PREFIX_LINES);
        return `<div class="run-log" data-run-id="${DUPLICATE_PREFIX_ROW_ID}">` +
            bubbleHtml('summary', `${shared}\n${DUPLICATE_PREFIX_SUMMARY_TAIL}`) +
            bubbleHtml('text', `${shared}\n${DUPLICATE_PREFIX_TEXT_TAIL}`) +
            `</div>`;
    }

    /** @param {Element} host @returns {HTMLElement} */
    function foldedReadingProbe(host) {
        const el = probeEl(host, READING_THREAD_SEL);
        el.innerHTML = readingRow(READING_PROBE_ROW_FIRST, linesText(READING_PROBE_FOLDED_LINES));
        gateBubbles(el);
        return el;
    }

    function checkSelectionInk() {
        const host = probeHost();
        host.innerHTML = bubbleHtml('output', SELECTION_PROBE_TEXT);
        const ink = getComputedStyle(host, SELECTION_PSEUDO);
        const wordInk = getComputedStyle(probeEl(host, BUBBLE_TEXT_SEL)).color;
        assertSelectionInk(ink, wordInk);
        host.remove();
        console.log('OK: selection ink (brand green behind unchanged words)');
    }

    /** @param {CSSStyleDeclaration} ink @param {string} wordInk */
    function assertSelectionInk(ink, wordInk) {
        console.assert(ink.backgroundColor === SELECTION_WASH_COLOR,
            'selection: the wash is the brand green at 0.28 — one rule, in panel.css');
        console.assert(ink.color === wordInk, 'selection: the words keep their own ink — a pale wash with dark ink changes the words');
    }

    window.OpenLoopBubble = Object.freeze({
        bubbleHtml,
        gateBubbles,
        bindExpand,
        bindCopy,
        copyText,
        snapshotExpansion,
        restoreExpansion,
        layoutWorks,
        runBubbleSanityChecks,
        snapshotReading,
        restoreReading
    });

    if (ISOLATED_RUN) runBubbleSanityChecks();
})();
