// esc.js — the shared HTML-escape helper: one canonical esc()/hl() window global (lang.js/countdown.js precedent).
(function() {
    'use strict';

    /** Escape user-entered text for safe innerHTML/attribute rendering — escape-first, never double-escape; a missing value is a rendering bug, declare optionality at the call site.
     * @param {unknown} s any value; numbers coerce to their string, null/undefined render ''
     * @returns {string} HTML-source-safe text for innerHTML templates and data-* attributes
     */
    function esc(s) {
        console.assert(s != null, 'esc: a missing value is a rendering bug — declare optionality at the call site');
        if (s == null) return ''; // declared lenient branch — the tripwire above flags it in dev
        const d = document.createElement('div');
        d.textContent = String(s);
        // text-node serialization already escapes & < >; '"' must too — it closes data-* attributes (' decodes identically in both attribute quote styles)
        return d.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // earliest hit of any token at/after pos — greedy left-to-right, so overlapping tokens never nest
    /** @param {string} s haystack (hl lowercases it first) @param {number} pos search starts here @param {string[]} tokens lowercased query tokens @returns {{ i: number, t: string } | null} earliest hit, or null */
    function firstHit(s, pos, tokens) {
        let best = null;
        for (const t of tokens) {
            const i = s.indexOf(t, pos);
            if (i !== -1 && (best === null || i < best.i)) best = { i, t };
        }
        return best;
    }

    // escape-first highlighting: split on hits, esc() every chunk — marked text is byte-identical to unmarked, `<mark class="hl">` is the only markup added
    /** @param {string} text user-entered text to render @param {string[]} tokens lowercased query tokens @returns {string} escaped HTML with every hit wrapped in `<mark class="hl">` */
    function hl(text, tokens) {
        console.assert(typeof text === 'string', 'hl: a missing value is a rendering bug — declare optionality at the call site');
        console.assert(tokens.every(t => String(t) === String(t).toLowerCase()), 'hl: tokens must be lowercased at the call site — mixed-case tokens silently miss hits');
        const low = text.toLowerCase();
        let out = '', pos = 0;
        for (;;) {
            const hit = firstHit(low, pos, tokens);
            if (!hit) return out + esc(text.slice(pos));
            out += `${esc(text.slice(pos, hit.i))}<mark class="hl">${esc(text.slice(hit.i, hit.i + hit.t.length))}</mark>`;
            pos = hit.i + hit.t.length;
        }
    }

    // plain window global — the double cast types the slot for tsc (lib.dom knows no page globals)
    const w = /** @type {Window & { esc: typeof esc, hl: typeof hl }} */ (/** @type {unknown} */ (window));
    w.esc = esc;
    w.hl = hl;

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    const ISOLATED_RUN = false;

    /** @param {boolean} cond @param {string} msg */
    function ok(cond, msg) { console.assert(cond, 'esc.js: ' + msg); }

    // parse-round-trip: what the browser shows for esc(source) — the "exactly as before" oracle
    /** @param {string} source HTML produced by esc()/hl() @returns {string} */
    function parsedText(source) {
        const host = document.createElement('div');
        host.innerHTML = source;
        return host.textContent || '';
    }

    /** @returns {boolean} did a hostile onerror payload ever fire? */
    function xssProbe() { return /** @type {any} */ (window).__escProbe === 1; }

    function checkIdentityAndInertness() {
        ok(esc('plain text 123') === 'plain text 123', 'plain text round-trips byte-identical');
        const payload = '<img src=x onerror=window.__escProbe=1>';
        const host = document.createElement('div');
        host.innerHTML = esc(payload);
        ok(!host.querySelector('img') && !xssProbe(), 'img-onerror payload renders inert — no element, no execution');
        ok(parsedText(esc(payload)) === payload, 'hostile markup still reads back as its characters');
        ok(esc('<b>x</b>') === '&lt;b&gt;x&lt;/b&gt;', 'angle brackets never dress up');
        console.log('OK: checkIdentityAndInertness');
    }

    function checkPerCharacterRoundTrip() {
        const host = document.createElement('div');
        for (const ch of ['&', '<', '>', '"', "'"]) {
            host.innerHTML = esc('a' + ch + 'b'); // as a text node
            ok(host.textContent === 'a' + ch + 'b', ch + ' decodes in a text node');
            host.innerHTML = '<i data-v="' + esc('a' + ch + 'b') + '" title=\'' + esc('a' + ch + 'b') + '\'></i>';
            const el = host.firstElementChild;
            ok(el !== null && el.getAttribute('data-v') === 'a' + ch + 'b', ch + ' decodes in a double-quoted attribute');
            ok(el !== null && el.getAttribute('title') === 'a' + ch + 'b', ch + ' decodes in a single-quoted attribute');
        }
        console.log('OK: checkPerCharacterRoundTrip');
    }

    function checkCoercionAndNoDoubleEscape() {
        ok(esc(42) === '42', 'numbers coerce to their string');
        ok(esc(null) === '' && esc(undefined) === '', 'null/undefined render "" (the assert flags them in dev)');
        ok(parsedText(esc('&amp;it&#39;s')) === '&amp;it&#39;s', 'entities already in the text stay visible — never double-escaped');
        console.log('OK: checkCoercionAndNoDoubleEscape');
    }

    function checkHighlight() {
        ok(hl('Fix the deploy', ['fix', 'deploy']) === '<mark class="hl">Fix</mark> the <mark class="hl">deploy</mark>', 'hl marks every hit, keeps source casing');
        ok(hl('abc', []) === esc('abc') && hl('', ['x']) === '', 'empty tokens / empty text are no-ops');
        ok(hl('deploy ploy', ['deploy', 'ploy']) === '<mark class="hl">deploy</mark> <mark class="hl">ploy</mark>', 'overlapping tokens never nest — greedy left-to-right');
        const hostile = hl('<script>x</script> deploy', ['script']);
        ok(!hostile.includes('<script') && hostile.replace(/<\/?mark[^>]*>/g, '') === esc('<script>x</script> deploy'), 'hostile text stays escaped inside and around marks');
        ok(!hl('a<b>c', ['<b>']).includes('<b>'), 'html-shaped query treated as literal text, rendered inert');
        console.log('OK: checkHighlight');
    }

    function runSanityChecks() {
        checkIdentityAndInertness();
        checkPerCharacterRoundTrip();
        checkCoercionAndNoDoubleEscape();
        checkHighlight();
        console.log('All esc.js sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();