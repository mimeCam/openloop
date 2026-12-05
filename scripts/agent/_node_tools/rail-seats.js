'use strict';

const assert = require('node:assert/strict');

const DIV_TAG = 'div';
const ID_ATTRIBUTE_PATTERN = /\bid="([^"]+)"/;
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;
const HTML_TAG_NAME_PATTERN = /^[a-z][a-z0-9-]*$/i;
const TAG_PAIR_FLAGS = 'gi';
const CLOSING_TAG_PREFIX = '</';
const INITIAL_TAG_DEPTH = 1;
const CLOSED_TAG_DEPTH = 0;
const DEPTH_DECREMENT = -1;
const DEPTH_INCREMENT = 1;
const SLOT_CLASS = Object.freeze({ left: 'hdr-left', right: 'hdr-right' });
const ISOLATED_EXIT_SUCCESS = 0;

/**
 * @typedef {'left' | 'right'} Side
 * @typedef {{ start: number, close: number, side: Side }} Slot
 * @typedef {{ id: string | null, start: number, end: number, seat: Slot | undefined }} Worn
 */

/** @param {string} html @returns {string} */
function stripHtmlComments(html) {
    assert(typeof html === 'string', 'rail-seats: stripHtmlComments reads markup text');
    return html.replace(HTML_COMMENT_PATTERN, '');
}

/** @param {string} tag @returns {RegExp} */
function tagPattern(tag) {
    assert(typeof tag === 'string' && HTML_TAG_NAME_PATTERN.test(tag), `rail-seats: not a tag name — '${tag}'`);
    return new RegExp(`<${tag}\\b[^>]*>|<\\/${tag}>`, TAG_PAIR_FLAGS);
}

/** @param {string} html @param {number} from @param {RegExp} tags */
function assertCloseInputs(html, from, tags) {
    assert(typeof html === 'string', 'rail-seats: closeOf reads markup text');
    assert(Number.isInteger(from) && from >= 0 && from <= html.length, `rail-seats: closeOf offset out of range — ${from}`);
    assert(tags instanceof RegExp && tags.global, 'rail-seats: closeOf requires a global tag RegExp');
}

/** @param {RegExp} pattern @param {number} from @returns {RegExp} */
function patternFrom(pattern, from) {
    const matcher = new RegExp(pattern.source, pattern.flags);
    matcher.lastIndex = from;
    return matcher;
}

/** @param {string} html @param {number} from @param {RegExp} tags @returns {number} */
function closeOf(html, from, tags) {
    assertCloseInputs(html, from, tags);
    let depth = INITIAL_TAG_DEPTH;
    for (const match of html.matchAll(patternFrom(tags, from))) {
        depth += match[0].startsWith(CLOSING_TAG_PREFIX) ? DEPTH_DECREMENT : DEPTH_INCREMENT;
        if (depth === CLOSED_TAG_DEPTH && match.index !== undefined) return match.index;
    }
    return assert.fail('a markup block never closes - an unclosed seat escapes every pin');
}

/** @param {Side} side @returns {string} */
function slotClassOf(side) {
    switch (side) {
        case 'left': return SLOT_CLASS.left;
        case 'right': return SLOT_CLASS.right;
    }
    /** @type {never} */ const unknown = side;
    return assert.fail(`rail-seats: a rail slot is left or right — read '${String(unknown)}'`);
}

/** @param {string} html @param {Side} side @returns {Slot[]} */
function slotsOf(html, side) {
    assert(typeof html === 'string', 'rail-seats: slotsOf reads markup text');
    const open = new RegExp(`<div\\b[^>]*\\bclass="(?:[^"]*\\s)?${slotClassOf(side)}(?:\\s[^"]*)?"[^>]*>`, TAG_PAIR_FLAGS);
    const divTags = tagPattern(DIV_TAG);
    return Array.from(html.matchAll(open), match => {
        assert(match.index !== undefined, 'rail-seats: slot open match carries an index');
        const start = match.index + match[0].length;
        return { start, close: closeOf(html, start, divTags), side };
    });
}

/** @param {string} html @param {RegExpExecArray} match @param {Slot[]} slots @param {RegExp} tags @returns {Worn} */
function seatOf(html, match, slots, tags) {
    assert(typeof html === 'string' && Array.isArray(slots), 'rail-seats: seatOf reads markup text and a slots list');
    assert(match.index !== undefined && match[0].length > 0, 'rail-seats: a seat match carries an index and open tag');
    assert(tags instanceof RegExp && tags.global, 'rail-seats: seatOf requires a global tag RegExp');
    const { 0: openTag, index: start } = match;
    const id = openTag.match(ID_ATTRIBUTE_PATTERN)?.[1] ?? null;
    const end = closeOf(html, start + openTag.length, tags);
    return { id, start, end, seat: slots.find(slot => start >= slot.start && end <= slot.close) };
}

/** @param {string} html @param {Worn} seated @returns {string} */
function leadingInSlot(html, seated) {
    assert(typeof html === 'string', 'rail-seats: leadingInSlot reads markup text');
    const { seat, start, end } = seated;
    if (seat === undefined) return assert.fail('rail-seats: leadingInSlot reads a seated element');
    assert(start >= seat.start && end <= seat.close, 'rail-seats: leadingInSlot reads a seated element');
    return html.slice(seat.start, start).trim();
}

module.exports = Object.freeze({ stripHtmlComments, tagPattern, slotsOf, seatOf, leadingInSlot });

// MARK: isolated sanity checks
const ISOLATED_RUN = false;
const EMPTY_SPAN_OPEN = '<span id="a">';

const PAGE = `<header class="hdr">
  <div class="hdr-left"><!-- a note --><div class="lang-switcher">EN</div></div>
  <div class="hdr-right">
    <!-- the lever opens the cluster -->
    <span id="engine" class="idea-lever"><button class="idea-lever-btn"><span class="idea-lever-label">Ideas</span></button></span>
    <span id="timer" class="rt is-idle"><span class="rt-digits">-</span></span>
    <button class="countdown-chip" id="chip"><span class="countdown-chip-digits">--</span></button>
  </div>
</header>
<div class="page hdr-right stray-slot" data-x="1"><span class="idea-lever"></span></div>`;

const LEVER = /<([a-z][a-z0-9-]*)\b[^>]*\bclass="(?:[^"]*\s)?idea-lever(?:\s[^"]*)?"[^>]*>/gi;

/** @param {string} html @returns {Worn[]} */
function leversOf(html) {
    const slots = [...slotsOf(html, 'left'), ...slotsOf(html, 'right')];
    return Array.from(html.matchAll(LEVER), match => seatOf(html, match, slots, tagPattern(match[1])));
}

function checkStrip() {
    const clean = stripHtmlComments(PAGE);
    assert(!clean.includes('<!--') && clean.includes('<div class="lang-switcher">EN</div>'), 'strip: the notes go, the seats stay');
    assert(PAGE.includes('<!-- a note -->'), 'strip: the fixture carries a note to strip');
    console.log('OK: rail-seats stripHtmlComments');
}

function checkClose() {
    const SPAN = tagPattern('span');
    const nested = `${EMPTY_SPAN_OPEN}<span>x</span></span><span id="b"></span>`;
    assert(closeOf(nested, EMPTY_SPAN_OPEN.length, SPAN) === nested.indexOf('</span></span>') + '</span>'.length, 'close: depth counts nested spans');
    assert(closeOf(`${EMPTY_SPAN_OPEN}</span>`, EMPTY_SPAN_OPEN.length, SPAN) === EMPTY_SPAN_OPEN.length, 'close: an empty seat closes where its content starts');
    assert.throws(() => closeOf(`${EMPTY_SPAN_OPEN}<span>`, EMPTY_SPAN_OPEN.length, SPAN), /never closes/, 'close: an unclosed block throws');
    assert.throws(() => tagPattern('span onclick'), /not a tag name/, 'close: a tag pattern rejects attributes');
    console.log('OK: rail-seats closeOf');
}

function checkSlots() {
    const clean = stripHtmlComments(PAGE);
    const left = slotsOf(clean, 'left');
    const right = slotsOf(clean, 'right');
    assert(left.length === 1 && clean.slice(left[0].start, left[0].close) === '<div class="lang-switcher">EN</div>', 'slots: nested div inside .hdr-left');
    assert(right.length === 2 && right[1].start > right[0].close && clean.slice(right[1].start, right[1].close).includes('idea-lever'), 'slots: multi-class slot read by token');
    assert(slotsOf('<div class="hdr-left-stray"></div>', 'left').length === 0, 'slots: prefixed class is no slot');
    assert.throws(() => slotsOf(clean, /** @type {'left'} */ ('top')), /left or right/, 'slots: no third side');
    console.log('OK: rail-seats slotsOf');
}

function checkDivSeat() {
    const [div] = leversOf('<header class="hdr"><div class="hdr-right"><div id="d" class="idea-lever"><div class="x"></div></div></div></header>');
    assert(div.id === 'd' && div.seat?.side === 'right' && div.end > div.start, 'seat: div-rooted lever counted with its own tag');
}

function checkSeat() {
    const clean = stripHtmlComments(PAGE);
    const worn = leversOf(clean);
    const [engine, anonymous] = worn;
    assert(worn.length === 2 && engine.id === 'engine' && engine.seat?.side === 'right' && clean.slice(engine.start, engine.end).endsWith('</button>'), 'seat: lever id, right slot, and nested extent read');
    assert(anonymous.id === null && anonymous.seat?.side === 'right', 'seat: id-less lever reads null');
    assert(leversOf('<body><span id="x" class="idea-lever"></span></body>')[0].seat === undefined, 'seat: stray lever has no seat');
    checkDivSeat();
    console.log('OK: rail-seats seatOf');
}

function checkLeading() {
    const clean = stripHtmlComments(PAGE);
    const [engine] = leversOf(clean);
    assert(leadingInSlot(clean, engine) === '', 'leading: whitespace and stripped note leave an empty lead');
    const moved = clean.replace('<span id="engine"', '<span id="t2" class="rt"></span><span id="engine"');
    assert(leadingInSlot(moved, leversOf(moved)[0]).startsWith('<span id="t2"'), 'leading: a sibling ahead of the lever is read');
    const [stray] = leversOf('<body><span id="x" class="idea-lever"></span></body>');
    assert.throws(() => leadingInSlot(clean, stray), /seated/, 'leading: a seatless lever throws');
    console.log('OK: rail-seats leadingInSlot');
}

function runSanityChecks() {
    checkStrip();
    checkClose();
    checkSlots();
    checkSeat();
    checkLeading();
    console.log('All rail-seats sanity checks passed.');
}

if (ISOLATED_RUN) {
    assert(require.main === module, 'rail-seats: ISOLATED_RUN must stay false while a pin requires this module');
    runSanityChecks();
    process.exit(ISOLATED_EXIT_SUCCESS);
}
