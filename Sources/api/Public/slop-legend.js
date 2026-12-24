(function () {
    'use strict';

    const ISOLATED_RUN = false;
    const COPY_FIRST = 'Squiggles mark stock phrases in agent answers — a cue, not a verdict.';
    const COPY_SECOND = 'Chrome on Mac only; elsewhere the text stays clean.';
    const SLOP_PROSE_CLASS_TOKEN = ' slop-prose"';
    let dismissed = false;

    /** @typedef {{ html: (hasProse: boolean) => string, hasProse: (markup: string) => boolean, bind: (scope: ParentNode) => void, reset: () => void, runSanityChecks: () => void }} OpenLoopSlopLegendGlobal */

    /** @returns {string} */
    function legendHtml() {
        return `<div class="slop-legend" role="note">
            <svg class="slop-legend-glyph" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 17c2.5-4 5-4 7.5 0S15 21 17.5 17 21 13 22 15"/></svg>
            <p class="slop-legend-text">${COPY_FIRST}<br>${COPY_SECOND}</p>
            <button class="btn round slop-legend-dismiss" data-size="xs" data-diameter="26" type="button" aria-label="Dismiss">✕</button>
        </div>`;
    }

    /** @param {string} markup @returns {boolean} */
    function hasProse(markup) {
        console.assert(typeof markup === 'string', 'slop-legend.hasProse: markup must be a string');
        return markup.includes(SLOP_PROSE_CLASS_TOKEN);
    }

    /** @param {boolean} prose @returns {string} */
    function html(prose) {
        console.assert(typeof prose === 'boolean', 'slop-legend.html: prose must be a boolean');
        if (!prose || dismissed) return '';
        return legendHtml();
    }

    /** @returns {void} */
    function dismiss() { dismissed = true; }

    /** @param {ParentNode} scope */
    function bind(scope) {
        console.assert(scope && typeof scope.querySelectorAll === 'function', 'slop-legend.bind: scope must be a ParentNode');
        scope.querySelectorAll('.slop-legend-dismiss').forEach(btn => btn.addEventListener('click', dismiss));
    }

    /** @returns {void} */
    function reset() { dismissed = false; }

    /** @param {ParentNode} host @returns {HTMLButtonElement} */
    function dismissButton(host) {
        const btn = host.querySelector('.slop-legend-dismiss');
        if (!(btn instanceof HTMLButtonElement)) throw new Error('slop-legend: rendered legend carries no dismiss button');
        return btn;
    }

    /** @returns {void} */
    function checkLegendCopy() {
        console.assert(hasProse('<div class="wl-bubble-text slop-prose">s</div>'), 'legend: a slop-prose class token is prose');
        console.assert(!hasProse('<p>slop-prose</p>') && !hasProse(''), 'legend: a bare word is not a class token');
        console.assert(html(false) === '', 'legend: a prose-less thread teaches nothing');
        const htmlOn = html(true);
        console.assert(htmlOn.includes(COPY_FIRST) && htmlOn.includes(COPY_SECOND), 'legend: both final copy lines ride');
        console.assert(!/AI detected|AI-generated|slop detected/i.test(htmlOn), 'legend: no authorship-detection claim');
        console.assert(htmlOn.includes('class="btn round slop-legend-dismiss"'), 'legend: dismiss is the kit round seat');
    }

    /** @returns {void} */
    function checkLegendDismiss() {
        const host = document.createElement('div');
        host.innerHTML = html(true);
        bind(host);
        dismissButton(host).click();
        console.assert(html(true) === '', 'legend: a dismiss survives the next re-render');
        host.remove();
        reset();
        console.assert(html(true).includes('slop-legend'), 'legend: reset re-arms the note for a fresh panel');
    }

    /** @returns {void} */
    function checkLegend() {
        checkLegendCopy();
        checkLegendDismiss();
        console.log('OK: Slop Sans legend (prose-gated, dismiss persists)');
    }

    /** @returns {void} */
    function runSanityChecks() { checkLegend(); console.log('All slop-legend sanity checks passed.'); }

    const w = /** @type {Window & { OpenLoopSlopLegend: OpenLoopSlopLegendGlobal }} */ (/** @type {unknown} */ (window));
    w.OpenLoopSlopLegend = Object.freeze({ html, hasProse, bind, reset, runSanityChecks });
    if (ISOLATED_RUN) runSanityChecks();
})();
