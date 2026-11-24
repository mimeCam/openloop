// idealever.js — the one ideas pause/play lever: one glyph pair, one held amber, one wording (countdown.js/esc.js/beacon.js/runningbadge.js precedent).
(function() {
    'use strict';

    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools

    // JSDoc tags are load-bearing: tsc --strict --checkJs (./_check_js.sh) consumes them; countdown.js is the reference.
    /** @typedef {'machine'|'project'|'idea'} Scope */
    /** A turn is `live` while the executor holds it; `finishing` = held + that live claim (data, never a fourth wording). @typedef {{ held: boolean, live?: boolean, finishing?: boolean }} LeverState */
    /** @typedef {{ held: boolean, live: boolean, finishing: boolean }} PaintState */
    /** label: '' = glyph-only (the grammar then rides in aria-label + title) — required: a seat states the decision, never omits it. identity: trusted page chrome (a bulb svg), never user data. @typedef {{ scope: Scope, label: string, identity?: string, cls?: string, held?: boolean, live?: boolean, finishing?: boolean, data?: Record<string, string> }} LeverOpts */
    /** @typedef {{ update: (state: LeverState) => void }} LeverHandle */
    /**
     * @typedef {object} OpenLoopIdeaLeverGlobal
     * @property {(opts: LeverOpts) => string} html the markup string — for innerHTML-painted seats
     * @property {(el: HTMLElement, opts: LeverOpts) => LeverHandle} mount the live handle — for static seats; idempotent on html()-painted buttons
     * @property {(action: 'pause'|'resume', scope: Scope, reason: string) => string} alertText the one failure sentence — "Nothing changed." is mandatory
     */

    // MARK: the grammar — finalized once here; pages never string-build lever text again
    /** scope nouns — the shared wording slots (failure alerts + glyph-only accessible names) */
    const SCOPE_NOUN = { machine: 'the ideas engine', project: "this project's ideas", idea: 'this idea' };
    /** state adjectives are scope-locked: paused agrees with the PAUSED lane, held with the HELD chip */
    const SCOPE_STATE = { machine: 'paused', project: 'held', idea: 'paused' };

    /** @type {Record<Scope, { run: string, live?: string, held: string, finishing?: string }>} */
    const TITLES = {
        machine: {
            run: 'Pause the ideas engine — no new turns start on this machine; a turn already running finishes first. Ideas keep collecting. Click to pause.',
            held: 'Ideas engine paused — no new turns start on this machine; ideas keep collecting. Click to resume.',
            finishing: 'Ideas engine paused — the current turn is finishing first (it can take a while); nothing new starts after it. Ideas keep collecting. Click to resume.'
        },
        project: {
            run: "Pause this project's ideas — they stop joining the machine-wide rotation; other projects keep rotating. Ideas keep collecting. Click to pause.",
            held: "This project's ideas are held — no new turns for them until you resume; other projects keep rotating. Click to resume."
        },
        idea: {
            run: 'Pause this idea — it steps out of the rotation until you resume. Click to pause.',
            live: 'Pause this idea — its current turn finishes first; then it steps out of the rotation. Click to pause.',
            held: 'This idea is paused — out of the rotation until you resume. Click to resume.',
            finishing: 'This idea is paused — its last turn is finishing; after it ends the idea stays out of the rotation. Click to resume.'
        }
    };

    /** @param {*} scope @returns {Scope} */
    function assertScope(scope) {
        if (scope !== 'machine' && scope !== 'project' && scope !== 'idea') {
            throw new Error('idealever: scope must be machine | project | idea');
        }
        return scope;
    }

    // MARK: the opts gate — the one place a seat's decisions are enforced and its optional chrome defaults
    /** @typedef {{ scope: Scope, label: string, identity: string, cls: string, data: Record<string, string> }} LeverChrome */

    /** @param {LeverOpts} opts @returns {LeverChrome} */
    function norm(opts) {
        assertScope(opts?.scope);
        if (typeof opts.label !== 'string') {
            throw new Error("idealever: label is required — pass '' for a glyph-only seat; omitting it is an unmade decision");
        }
        return { scope: opts.scope, label: opts.label, identity: opts.identity ?? '', cls: opts.cls ?? '', data: opts.data ?? {} };
    }

    /** @param {LeverState} state @returns {PaintState} */
    function stateOf(state) {
        if (!state || typeof state.held !== 'boolean') {
            throw new Error('idealever: state.held must be a boolean — the lever paints only from payload, never guesses');
        }
        return { held: state.held, live: state.live === true, finishing: state.finishing === true };
    }

    /** @param {LeverOpts} opts @returns {PaintState} html()'s first paint — held is required on the string path */
    function initState(opts) { return stateOf(/** @type {LeverState} */ (opts)); }

    // MARK: the words — every consumer below receives LeverChrome (already gated by norm())
    /** @param {PaintState} state @param {LeverChrome} opts @returns {string} */
    function titleFor(state, opts) {
        const rows = TITLES[opts.scope];
        if (!state.held) return state.live && rows.live ? rows.live : rows.run;
        return state.finishing && rows.finishing ? rows.finishing : rows.held;
    }

    /** @param {PaintState} state @param {LeverChrome} opts @returns {string} the head noun, then " · state" once held */
    function labelFor(state, opts) {
        if (opts.label === '' || !state.held) return opts.label;
        const stateWord = state.finishing ? 'finishing…' : SCOPE_STATE[opts.scope];
        return `${opts.label} · ${stateWord}`;
    }

    /** @param {PaintState} state @param {LeverChrome} opts @returns {string} the glyph-only seat's accessible name ('' when the label is the name) */
    function ariaFor(state, opts) {
        if (opts.label !== '') return '';
        const verb = state.held ? 'Resume' : 'Pause';
        return `${verb} ${SCOPE_NOUN[opts.scope]}`;
    }

    /** @param {string} action @param {Scope} scope @param {string} reason @returns {string} */
    function alertText(action, scope, reason) {
        if (action !== 'pause' && action !== 'resume') throw new Error('idealever: alertText action must be pause | resume');
        return `Couldn't ${action} ${SCOPE_NOUN[assertScope(scope)]} — ${reason}. Nothing changed.`;
    }

    // MARK: the glyphs — one pair, action-meaning (⏸ at rest = click to pause; ▶ when held = click to resume), 24-grid, kit stroke vocabulary
    /** @param {boolean} hidden @returns {string} */
    function pauseGlyph(hidden) {
        return `<svg class="idea-lever-glyph idea-lever-glyph--pause" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"${hidden ? ' hidden' : ''}><path d="M9.5 6v12"/><path d="M14.5 6v12"/></svg>`;
    }

    /** @param {boolean} hidden @returns {string} the filled triangle, round-joined, nudged +0.75px for optical centering */
    function playGlyph(hidden) {
        return `<svg class="idea-lever-glyph idea-lever-glyph--play" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"${hidden ? ' hidden' : ''}><path d="M9.75 6l10 6-10 6z"/></svg>`;
    }

    /** @param {boolean} held @returns {string} */
    function glyphsHtml(held) { return pauseGlyph(held) + playGlyph(!held); }

    /** @param {string} label @returns {string} */
    function labelHtml(label) { return label ? `<span class="idea-lever-label">${esc(label)}</span>` : ''; }

    /** @param {LeverChrome} opts @param {boolean} held @returns {string} [identity?][glyph][label] — one order everywhere; identity is state-dressed never */
    function innerHtml(opts, held) {
        return opts.identity + glyphsHtml(held) + labelHtml(opts.label);
    }

    // MARK: the string seat
    /** @param {LeverChrome} opts @returns {string} */
    function seatClass(opts) { return 'idea-lever' + (opts.cls ? ' ' + opts.cls : ''); }

    /** @param {Record<string, string>} data @returns {string} data-* attrs — user paths ride this road, values are escaped here */
    function dataAttrs(data) {
        let out = '';
        for (const key of Object.keys(data)) out += ` data-${esc(key)}="${esc(data[key])}"`;
        return out;
    }

    /** @param {LeverChrome} opts @param {PaintState} state @returns {string} */
    function buttonAttrs(opts, state) {
        let out = ` aria-pressed="${state.held}" title="${esc(titleFor(state, opts))}"`;
        const name = ariaFor(state, opts);
        if (name) out += ` aria-label="${esc(name)}"`;
        return out + dataAttrs(opts.data);
    }

    /** @param {LeverOpts} opts @returns {string} the whole button — paint-only; the POST routes stay page-side */
    function html(opts) {
        const chrome = norm(opts);
        const state = initState(opts);
        return `<button type="button" class="${esc(seatClass(chrome))}"${buttonAttrs(chrome, state)}>${innerHtml(chrome, state.held)}</button>`;
    }

    // MARK: the live seat
    /** @param {HTMLElement} el */
    function sheetCheck(el) {
        const ink = getComputedStyle(el).getPropertyValue('--lever-held-ink').trim();
        if (!ink) throw new Error('idealever: --lever-held-ink unreadable — link idealever.css before the page styles, then this script');
    }

    /** @param {HTMLElement} el @param {string} mod @returns {SVGSVGElement} */
    function glyphOf(el, mod) {
        const g = el.querySelector('.idea-lever-glyph' + mod);
        if (!(g instanceof SVGSVGElement)) throw new Error('idealever: the glyph pair is required markup, not an optional skin — missing ' + mod);
        return g;
    }

    /** @param {SVGSVGElement} svg @param {boolean} hidden hidden is an attribute, not a property, on SVG — author `display` would out-rank the UA rule */
    function setHidden(svg, hidden) {
        if (hidden) svg.setAttribute('hidden', '');
        else svg.removeAttribute('hidden');
    }

    /** @param {HTMLElement} el @param {boolean} held */
    function swapGlyphs(el, held) {
        setHidden(glyphOf(el, '--pause'), held);
        setHidden(glyphOf(el, '--play'), !held);
    }

    /** @param {HTMLElement} el @param {string} text */
    function setLabel(el, text) {
        const span = el.querySelector('.idea-lever-label');
        if (!span) { if (text) throw new Error('idealever: .idea-lever-label missing for a labeled seat'); return; }
        if (span.textContent !== text) span.textContent = text;
    }

    /** @param {HTMLElement} el @param {string} name */
    function setAriaName(el, name) {
        if (name) el.setAttribute('aria-label', name);
        else el.removeAttribute('aria-label');
    }

    /** @param {HTMLElement} el @param {PaintState} state @param {LeverChrome} opts one carrier: aria-pressed, glyph pair and held class flip as one unit */
    function paint(el, state, opts) {
        el.setAttribute('aria-pressed', String(state.held));
        el.classList.toggle('idea-lever--held', state.held);
        swapGlyphs(el, state.held);
        setLabel(el, labelFor(state, opts));
        el.title = titleFor(state, opts);
        setAriaName(el, ariaFor(state, opts));
    }

    /** @param {HTMLElement} el @param {LeverOpts} opts @returns {LeverHandle} identity chrome stays page-side (static SVG before the mount point) */
    function mount(el, opts) {
        if (!(el instanceof HTMLElement)) throw new Error('idealever: mount needs the button element');
        const chrome = norm(opts);
        el.classList.add('idea-lever');
        sheetCheck(el);
        if (!el.querySelector('.idea-lever-glyph')) {
            el.insertAdjacentHTML('beforeend', glyphsHtml(false) + labelHtml(chrome.label));
        }
        return { update: update };
        /** @param {LeverState} state */
        function update(state) { paint(el, stateOf(state), chrome); }
    }

    // MARK: esc seam — esc.js must load first; every lever string interpolation is escaped here
    const w = /** @type {Window & { esc?: (s: unknown) => string, OpenLoopIdeaLever?: OpenLoopIdeaLeverGlobal }} */ (/** @type {unknown} */ (window));
    /** @param {unknown} s @returns {string} */
    function esc(s) {
        if (typeof w.esc !== 'function') throw new Error('idealever: esc.js must load first — lever strings escape their inputs');
        return w.esc(s);
    }

    w.OpenLoopIdeaLever = { html: html, mount: mount, alertText: alertText };

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    /** @param {boolean} cond @param {string} msg */
    function ok(cond, msg) { console.assert(cond, 'idealever: ' + msg); }

    /** @param {() => void} fn @returns {string} the thrown message — '' when nothing threw */
    function caught(fn) { try { fn(); return ''; } catch (e) { return String(e); } }

    /** @returns {{ host: HTMLElement, btn: HTMLElement, lever: LeverHandle }} a mounted machine lever, off the live DOM */
    function scratch() {
        const host = document.createElement('div');
        document.body.append(host);
        const btn = document.createElement('button');
        btn.type = 'button';
        host.append(btn);
        return { host: host, btn: btn, lever: mount(btn, { scope: 'machine', label: 'Engine' }) };
    }

    /** @param {string} source @returns {HTMLElement} parsed + attached, so sheets and queries behave like the page */
    function parsed(source) {
        const host = document.createElement('div');
        host.innerHTML = source;
        document.body.append(host);
        return host;
    }

    function checkGrammar() {
        const m = norm({ scope: 'machine', label: 'Engine' });
        ok(labelFor({ held: false, live: false, finishing: false }, m) === 'Engine', 'grammar: rotating wears the plain head noun');
        ok(labelFor({ held: true, live: false, finishing: false }, m) === 'Engine · paused', 'grammar: machine held appends · paused');
        ok(labelFor({ held: true, live: true, finishing: true }, m) === 'Engine · finishing…', 'grammar: a live claim on a held machine appends · finishing…');
        ok(labelFor({ held: true, live: false, finishing: false }, norm({ scope: 'project', label: 'Ideas' })) === 'Ideas · held', 'grammar: the project adjective is scope-locked to held');
        ok(labelFor({ held: false, live: false, finishing: false }, norm({ scope: 'idea', label: '' })) === '', 'grammar: glyph-only seats carry no label text');
        console.log('OK: checkGrammar');
    }

    function checkTitles() {
        const m = norm({ scope: 'machine', label: 'Engine' });
        ok(titleFor({ held: false, live: false, finishing: false }, m).startsWith('Pause the ideas engine — '), 'titles: machine rotating leads with the verb');
        ok(titleFor({ held: true, live: false, finishing: false }, m).includes('ideas keep collecting.'), 'titles: machine held keeps the capture reassurance');
        ok(titleFor({ held: true, live: true, finishing: true }, m).includes('finishing first'), 'titles: machine held + live claim says the turn runs out the clock');
        const i = norm({ scope: 'idea', label: '' });
        ok(titleFor({ held: false, live: true, finishing: false }, i).includes('finishes first'), 'titles: a live idea says its turn finishes first');
        ok(titleFor({ held: true, live: true, finishing: true }, i).includes('stays out of the rotation'), 'titles: a paused idea with its last turn running promises it stays out');
        ok(ariaFor({ held: false, live: false, finishing: false }, i) === 'Pause this idea', 'aria: glyph-only seats get the grammar name');
        ok(ariaFor({ held: true, live: false, finishing: false }, i) === 'Resume this idea', 'aria: held swaps the grammar name');
        console.log('OK: checkTitles');
    }

    function checkAlertText() {
        ok(alertText('pause', 'machine', 'network down') === "Couldn't pause the ideas engine — network down. Nothing changed.",
            'alert: the machine sentence is verbatim');
        ok(alertText('resume', 'project', 'busy').endsWith('Nothing changed.'), 'alert: the nothing-changed promise is mandatory');
        ok(alertText('pause', 'idea', 'why not').includes('this idea'), 'alert: the idea scope noun slots in');
        const holdVerb = /** @type {'pause'|'resume'} */ ('hold');
        ok(caught(() => alertText(holdVerb, 'project', 'x')).includes('pause | resume'), 'alert: the retired hold verb cannot come back');
        console.log('OK: checkAlertText');
    }

    function checkGlyphPair() {
        const rest = parsed(html({ scope: 'idea', label: '', held: false }));
        const pause = rest.querySelector('.idea-lever-glyph--pause');
        const play = rest.querySelector('.idea-lever-glyph--play');
        ok(pause instanceof SVGSVGElement && !pause.hasAttribute('hidden'), 'glyphs: at rest the pause action glyph shows');
        ok(play instanceof SVGSVGElement && play.hasAttribute('hidden'), 'glyphs: the play glyph hides at rest — the button shows the next action');
        const held = parsed(html({ scope: 'idea', label: '', held: true }));
        const heldPause = held.querySelector('.idea-lever-glyph--pause');
        const heldPlay = held.querySelector('.idea-lever-glyph--play');
        ok(heldPlay instanceof SVGSVGElement && !heldPlay.hasAttribute('hidden') && heldPause instanceof SVGSVGElement && heldPause.hasAttribute('hidden'),
            'glyphs: held swaps the pair');
        ok(rest.querySelector('.idea-lever[aria-pressed="false"]') instanceof HTMLButtonElement, 'glyphs: aria-pressed rides the string seat too');
        rest.remove(); held.remove();
        console.log('OK: checkGlyphPair');
    }

    function checkFlip() {
        const s = scratch();
        s.lever.update({ held: false });
        ok(s.btn.getAttribute('aria-pressed') === 'false' && !s.btn.classList.contains('idea-lever--held'), 'flip: rest clears the carrier + the held class');
        s.lever.update({ held: true });
        ok(s.btn.getAttribute('aria-pressed') === 'true' && s.btn.classList.contains('idea-lever--held'), 'flip: aria-pressed and the held class flip as one unit');
        ok(s.btn.title.startsWith('Ideas engine paused') && s.btn.textContent === 'Engine · paused', 'flip: title and label follow the grammar');
        s.lever.update({ held: false });
        ok(s.btn.textContent === 'Engine' && !s.btn.classList.contains('idea-lever--held'), 'flip: releasing paints back');
        s.host.remove();
        console.log('OK: checkFlip');
    }

    function checkFinishing() {
        const s = scratch();
        s.lever.update({ held: true, finishing: true });
        ok(s.btn.textContent === 'Engine · finishing…', 'finishing: the label tells it, data not a fourth wording');
        ok(s.btn.title.includes('the current turn is finishing first'), 'finishing: the tooltip tells the running-out-the-clock story');
        s.lever.update({ held: true });
        ok(s.btn.textContent === 'Engine · paused', 'finishing: the claim ending falls back to plain paused');
        s.host.remove();
        console.log('OK: checkFinishing');
    }

    // sheetCheck's own throw needs a scratch page with the sheet deliberately unlinked — asserted there, not here (runningbadge precedent)
    function checkMountThrows() {
        const noEl = /** @type {HTMLElement} */ (/** @type {unknown} */ (null));
        const bare = /** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'idea' }));
        ok(caught(() => mount(noEl, bare)).includes('button element'), 'mount: throws on a missing element');
        const farm = /** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'farm' }));
        ok(caught(() => mount(document.createElement('button'), farm)).includes('machine | project | idea'), 'mount: throws on an unknown scope');
        ok(caught(() => mount(document.createElement('button'), bare)).includes('label is required'), 'mount: throws when a seat omits its label decision');
        const s = scratch();
        const noState = /** @type {LeverState} */ (/** @type {unknown} */ (undefined));
        ok(caught(() => s.lever.update(noState)).includes('never guesses'), 'update: throws without state.held');
        s.host.remove();
        console.log('OK: checkMountThrows');
    }

    function checkEscapes() {
        const evil = '<img src=x onerror=window.__leverXss=1>';
        const host = parsed(html({ scope: 'idea', label: '', held: false, data: { instance: evil, id: evil + '"\\\'' } }));
        const btn = host.querySelector('button');
        ok(btn instanceof HTMLButtonElement && btn.dataset.instance === evil, 'esc: data-* round-trips the raw value');
        ok(!host.querySelector('img'), 'esc: markup in a data value never becomes an element');
        const labeled = parsed(html({ scope: 'project', label: '<b>Ideas</b>', held: false }));
        ok(labeled.querySelector('.idea-lever-label')?.textContent === '<b>Ideas</b>', 'esc: a label with markup stays literal text');
        host.remove(); labeled.remove();
        console.log('OK: checkEscapes');
    }

    function checkIdempotentMount() {
        const host = parsed(html({ scope: 'project', label: 'Ideas', held: false, cls: 'ideas-toggle', data: { 'instance-path': '/p' } }));
        const found = host.querySelector('button');
        if (!(found instanceof HTMLButtonElement)) throw new Error('idealever sanity: missing lever button');
        const lever = mount(found, { scope: 'project', label: 'Ideas' });
        ok(host.querySelectorAll('.idea-lever-glyph').length === 2, 'mount: re-mounting a string seat injects nothing');
        lever.update({ held: true });
        ok(found.textContent === 'Ideas · held', 'mount: the handle drives string-painted seats');
        host.remove();
        console.log('OK: checkIdempotentMount');
    }

    function runSanityChecks() {
        checkGrammar();
        checkTitles();
        checkAlertText();
        checkGlyphPair();
        checkFlip();
        checkFinishing();
        checkMountThrows();
        checkEscapes();
        checkIdempotentMount();
        console.log('All idealever sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
