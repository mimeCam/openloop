(function() {
    'use strict';

    const ISOLATED_RUN = false;

    const QUEUE_PAGE = '/ideas.html';
    const GLYPH_GRID = 24;
    const GLYPH_VIEWBOX = `viewBox="0 0 ${GLYPH_GRID} ${GLYPH_GRID}"`;
    const DOOR_TARGET = '_blank';
    const DOOR_REL = 'noopener noreferrer';
    const HELD_INK = 'rgb(180, 83, 9)';
    const SETTLE = '0.15s';
    const REDUCED_SETTLE = '0s';
    const BULB_PX = '14px';

    /** @typedef {'machine'|'project'|'idea'} Scope */
    /** @typedef {'pause'|'resume'} Action */
    /** @typedef {'rotating'|'held'|'finishing'} Phase */
    /** @typedef {'pause'|'play'|'wait'} GlyphName */
    /** `finishingBy` — the machine still finishing a paused idea's step, SPELLED by the seat (`this machine` / `machine · a1b2`); '' = not finishing
     * @typedef {{ held: boolean, live?: boolean, finishingBy?: string }} LeverState */
    /** @typedef {{ phase: Phase, live: boolean, finishingBy: string }} PaintState */
    /** @typedef {{ scope: Scope, label: string, queue?: string|true, held?: boolean, live?: boolean, finishingBy?: string, data?: Record<string, string> }} LeverOpts */
    /** @typedef {{ scope: Scope, label: string, queue: string, data: Record<string, string> | undefined }} LeverChrome */
    /** @typedef {{ update: (state: LeverState) => void, button: HTMLButtonElement }} LeverHandle */
    /** @typedef {object} OpenLoopIdeaLeverGlobal
     * @property {(opts: LeverOpts) => string} html
     * @property {(el: HTMLElement, opts: LeverOpts) => LeverHandle} mount
     * @property {(btn: HTMLButtonElement) => Action} nextAction
     * @property {(action: Action, scope: Scope, reason: string) => string} alertText */

    const SCOPES = new Set(['machine', 'project', 'idea']);
    const ACTION_PAUSE = 'pause';
    const ACTION_RESUME = 'resume';
    const ACTIONS = new Set([ACTION_PAUSE, ACTION_RESUME]);
    /** @type {Record<Scope, string>} */
    const SCOPE_NOUN = { machine: 'the ideas engine', project: "this project's ideas", idea: 'this idea' };
    /** @type {Record<Scope, string>} */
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
            finishing: 'This idea is paused — its current step is still finishing on <machine>. Resume is refused until that step ends.'
        }
    };
    const MACHINE_SLOT = '<machine>';
    const ARROW_TITLES = {
        machine: 'Open the ideas queue (opens in a new tab)',
        project: "Open this project's ideas in the machine-wide queue (opens in a new tab)",
        idea: 'Open the ideas queue (opens in a new tab)'
    };
    const OPTS = new Set(['scope', 'label', 'queue', 'held', 'live', 'finishingBy', 'data']);
    /** @type {PaintState} */
    const AT_REST = Object.freeze({ phase: 'rotating', live: false, finishingBy: '' });
    /** the phases that wear the held skin */
    const PHASE_HELD = { rotating: false, held: true, finishing: true };
    /** the glyph a phase shows is the action it offers — for the ENGINE scope; a finishing IDEA overrides it in glyphFor()
     * @type {Record<Phase, GlyphName>} */
    const PHASE_GLYPH = { rotating: 'pause', held: 'play', finishing: 'play' };
    /** @type {Record<GlyphName, { attrs: string, body: string }>} */
    const GLYPHS = {
        pause: {
            attrs: 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"',
            body: '<path d="M9.5 6v12"/><path d="M14.5 6v12"/>'
        },
        play: {
            attrs: 'fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"',
            body: '<path d="M9.75 6l10 6-10 6z"/>'
        },
        wait: {
            attrs: 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"',
            body: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5l3 1.8"/>'
        }
    };
    const GLYPH_NAMES = /** @type {GlyphName[]} */ (['pause', 'play', 'wait']);
    const PAGE_CLASSES = ['ideas-control', 'ideas-toggle', 'ideas-queue-link', 'icon-btn', 'idea-engine-btn', 'idea-state-btn'];

    const w = /** @type {Window & { esc?: (s: unknown) => string, OpenLoopIdeaLever?: OpenLoopIdeaLeverGlobal }} */ (/** @type {unknown} */ (window));

    /** @param {unknown} condition @param {string} message @returns {asserts condition} */
    function assert(condition, message) {
        if (!condition) throw new Error(`idealever: ${message}`);
    }

    /** @param {unknown} s @returns {string} */
    function esc(s) {
        const escFn = /** @type {(s: unknown) => string} */ (w.esc);
        assert(typeof escFn === 'function', 'esc.js must load first — lever strings escape their inputs');
        return escFn(s);
    }

    /** @param {*} scope @returns {Scope} */
    function assertScope(scope) {
        assert(SCOPES.has(scope), 'scope must be machine | project | idea');
        return scope;
    }

    /** @param {*} opts @returns {LeverOpts} */
    function assertOpts(opts) {
        assert(typeof opts === 'object' && opts !== null && !Array.isArray(opts),
            'mount()/html() need an options object — scope and label are required');
        return /** @type {LeverOpts} */ (opts);
    }

    /** @param {LeverOpts} opts */
    function assertKnownKeys(opts) {
        for (const key of Object.keys(opts)) {
            assert(OPTS.has(key), `unknown opt "${key}" — a seat passes data only; identity and cls retired with the fold`);
        }
    }

    /** @param {string} queue */
    function assertQueuePath(queue) {
        assert(queue !== '' && queue.startsWith('/') && !queue.startsWith('//'),
            'queue is a project path ("/project"), never a URL — pass true for the machine queue');
    }

    /** @param {string | true | undefined} queue @returns {string} */
    function queueHref(queue) {
        if (queue === undefined) return '';
        if (queue === true) return QUEUE_PAGE;
        assert(typeof queue === 'string', 'queue is a project path ("/project") or true for the machine queue — never a number, false, or null');
        assertQueuePath(queue);
        return `${QUEUE_PAGE}?instance=${encodeURIComponent(queue)}`;
    }

    /** @param {LeverOpts} opts @returns {LeverChrome} */
    function norm(opts) {
        const o = assertOpts(opts);
        assertScope(o.scope);
        assertKnownKeys(o);
        assert(typeof o.label === 'string', "label is required — pass '' for a glyph-only seat; omitting it is an unmade decision");
        return { scope: o.scope, label: o.label, queue: queueHref(o.queue), data: o.data };
    }

    /** @param {LeverState} state @returns {PaintState} */
    function stateOf(state) {
        assert(state && typeof state.held === 'boolean', 'state.held must be a boolean — the lever paints only from payload, never guesses');
        const finishingBy = typeof state.finishingBy === 'string' ? state.finishingBy : '';
        assert(finishingBy === '' || state.held, 'a finishing idea is paused — state.held must be true beside a finishingBy');
        const phase = finishingBy ? 'finishing' : (state.held ? 'held' : 'rotating');
        return { phase, live: state.live === true, finishingBy };
    }

    /** @param {LeverOpts} opts @returns {PaintState} */
    function initState(opts) { return stateOf(/** @type {LeverState} */ (opts)); }

    /** @param {string} title @param {string} machine @returns {string} */
    function withMachine(title, machine) { return title.replace(MACHINE_SLOT, machine); }

    /** @param {PaintState} state @param {LeverChrome} opts @returns {string} */
    function titleFor(state, opts) {
        const rows = TITLES[opts.scope];
        if (state.phase === 'rotating') {
            return state.live && rows.live !== undefined ? rows.live : rows.run;
        }
        if (state.phase === 'finishing' && rows.finishing !== undefined) return withMachine(rows.finishing, state.finishingBy);
        return rows.held;
    }

    /** @param {PaintState} state @param {LeverChrome} opts @returns {string} */
    function stateWordFor(state, opts) {
        if (state.phase === 'rotating') return '';
        if (state.phase === 'finishing') {
            // only the IDEA scope names the machine: only there can the holder be another computer, and only there is the resume refused
            return opts.scope === 'idea' ? `paused · finishing its current step on ${state.finishingBy}` : 'finishing…';
        }
        return SCOPE_STATE[opts.scope];
    }

    /** @param {string} word @returns {string} */
    function stateSuffix(word) { return word ? ` · ${word}` : ''; }

    /** @param {PaintState} state @param {LeverChrome} opts @returns {string} */
    function labelFor(state, opts) { return opts.label + stateSuffix(stateWordFor(state, opts)); }

    /** @param {PaintState} state @param {LeverChrome} opts @returns {string} */
    function ariaFor(state, opts) {
        if (opts.label !== '') return '';
        if (state.phase === 'finishing' && opts.scope === 'idea') return `Resume this idea — wait for ${state.finishingBy} to finish its current step`;
        const verb = PHASE_HELD[state.phase] ? 'Resume' : 'Pause';
        return `${verb} ${SCOPE_NOUN[opts.scope]}`;
    }

    /** @param {Scope} scope @returns {string} */
    function arrowTitleFor(scope) {
        return ARROW_TITLES[assertScope(scope)];
    }

    /** the reason is a CLAUSE of the kit's sentence: the kit ends the sentence, so a server reason that arrives as a full sentence
     * (every 409 in IdeaHandler ends in a period) never lands as ".. Nothing changed."
     * @param {string} reason @returns {string} */
    function clauseOf(reason) { return reason.replace(/\.$/, ''); }

    /** @param {Action} action @param {Scope} scope @param {string} reason @returns {string} */
    function alertText(action, scope, reason) {
        assert(ACTIONS.has(action), 'alertText action must be pause | resume');
        assert(typeof reason === 'string', 'alertText reason must be a string');
        return `Couldn't ${action} ${SCOPE_NOUN[assertScope(scope)]} — ${clauseOf(reason)}. Nothing changed.`;
    }

    /** the seat asks the control what its next POST is — the control owns aria-pressed, so it owns the answer
     * @param {HTMLButtonElement} btn
     * @returns {Action} */
    function nextAction(btn) {
        return btn.getAttribute('aria-pressed') === 'true' ? ACTION_RESUME : ACTION_PAUSE;
    }

    /** @returns {string} */
    function bulbHtml() {
        return `<svg class="idea-lever-bulb" ${GLYPH_VIEWBOX} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z"/></svg>`;
    }

    /** @param {GlyphName} name @param {boolean} shown @returns {string} */
    function glyphHtml(name, shown) {
        const glyph = GLYPHS[name];
        const hidden = shown ? '' : ' hidden';
        return `<svg class="idea-lever-glyph idea-lever-glyph--${name}" ${GLYPH_VIEWBOX} ${glyph.attrs} aria-hidden="true"${hidden}>${glyph.body}</svg>`;
    }

    /** a finishing IDEA offers the clock, never the play triangle that would invite its refused resume; the ENGINE scope keeps the play
     * @param {Phase} phase @param {Scope} scope @returns {GlyphName} */
    function glyphFor(phase, scope) {
        return phase === 'finishing' && scope === 'idea' ? 'wait' : PHASE_GLYPH[phase];
    }

    /** @param {Phase} phase @param {Scope} scope @returns {string} */
    function glyphsHtml(phase, scope) {
        const shown = glyphFor(phase, scope);
        return GLYPH_NAMES.map(name => glyphHtml(name, shown === name)).join('');
    }

    /** @returns {string} */
    function arrowGlyph() {
        return `<svg ${GLYPH_VIEWBOX} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M8 7h9v9"/></svg>`;
    }

    /** @param {PaintState} state @param {LeverChrome} opts @returns {string} */
    function labelHtml(state, opts) {
        if (opts.label === '') return '';
        const noun = esc(opts.label);
        const suffix = esc(stateSuffix(stateWordFor(state, opts)));
        return `<span class="idea-lever-label"><span class="idea-lever-noun">${noun}</span><span class="idea-lever-state">${suffix}</span></span>`;
    }

    /** @param {PaintState} state @param {LeverChrome} opts @returns {string} */
    function innerHtml(state, opts) {
        return bulbHtml() + glyphsHtml(state.phase, opts.scope) + labelHtml(state, opts);
    }

    /** @param {Record<string, string> | undefined} data @returns {string} */
    function dataAttrs(data) {
        if (data === undefined) return '';
        return Object.entries(data).map(([key, value]) => {
            assert(typeof value === 'string', `data.${key} must be a string`);
            return ` data-${esc(key)}="${esc(value)}"`;
        }).join('');
    }

    /** @param {PaintState} state @param {LeverChrome} opts @returns {string} */
    function buttonAttrs(state, opts) {
        const name = ariaFor(state, opts);
        const ariaLabel = name ? ` aria-label="${esc(name)}"` : '';
        return ` aria-pressed="${PHASE_HELD[state.phase]}" title="${esc(titleFor(state, opts))}"${ariaLabel}${dataAttrs(opts.data)}`;
    }

    /** @param {PaintState} state @param {LeverChrome} opts @returns {string} */
    function buttonHtml(state, opts) {
        return `<button type="button" class="idea-lever-btn"${buttonAttrs(state, opts)}>${innerHtml(state, opts)}</button>`;
    }

    /** @param {LeverChrome} opts @returns {string} */
    function arrowHtml(opts) {
        if (!opts.queue) return '';
        const name = esc(arrowTitleFor(opts.scope));
        return `<a class="idea-lever-arrow" href="${esc(opts.queue)}" target="${DOOR_TARGET}" rel="${DOOR_REL}" title="${name}" aria-label="${name}">${arrowGlyph()}</a>`;
    }

    /** @param {PaintState} state @returns {string} */
    function rootClass(state) { return PHASE_HELD[state.phase] ? 'idea-lever idea-lever--held' : 'idea-lever'; }

    /** @param {LeverOpts} opts @returns {string} */
    function html(opts) {
        const chrome = norm(opts);
        const state = initState(opts);
        return `<span class="${rootClass(state)}" data-scope="${chrome.scope}">${buttonHtml(state, chrome)}${arrowHtml(chrome)}</span>`;
    }

    /** @param {HTMLElement} el */
    function sheetCheck(el) {
        const ink = getComputedStyle(el).getPropertyValue('--lever-held-ink').trim();
        assert(ink, '--lever-held-ink unreadable — link idealever.css before the page styles, then this script');
    }

    /** @param {HTMLElement} el @returns {HTMLElement} */
    function adopt(el) {
        assert(el instanceof HTMLElement, 'mount needs the lever root or its button');
        if (!(el instanceof HTMLButtonElement)) return el;
        const root = document.createElement('span');
        if (el.parentElement) el.before(root);
        if (el.hidden) { el.hidden = false; root.hidden = true; }
        el.classList.remove('idea-lever');
        el.classList.add('idea-lever-btn');
        root.append(el);
        return root;
    }

    /** @param {HTMLElement} root @param {{ scope: Scope }} opts */
    function claim(root, opts) {
        root.classList.add('idea-lever');
        root.dataset.scope = opts.scope;
        sheetCheck(root);
    }

    /** @param {HTMLElement} root @returns {HTMLButtonElement} */
    function seatButton(root) {
        const btn = root.querySelector('.idea-lever-btn');
        assert(btn instanceof HTMLButtonElement, '.idea-lever-btn missing — mount() builds it; a hand-written seat must wear the control');
        return btn;
    }

    /** the toggle half a bare seat (a page's own <span class="idea-lever">) is missing
     * @param {HTMLElement} root @returns {HTMLButtonElement} */
    function bareButton(root) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'idea-lever-btn';
        root.append(btn);
        return btn;
    }

    /** @param {HTMLElement} root @param {LeverChrome} opts */
    function fillSeat(root, opts) {
        const found = root.querySelector('.idea-lever-btn');
        const btn = found instanceof HTMLButtonElement ? found : bareButton(root);
        if (btn.querySelector('.idea-lever-bulb')) return;
        btn.insertAdjacentHTML('beforeend', bulbHtml() + glyphsHtml('rotating', opts.scope) + labelHtml(AT_REST, opts));
    }

    /** @param {HTMLElement} root @param {LeverChrome} opts */
    function seatArrow(root, opts) {
        if (!opts.queue || root.querySelector('.idea-lever-arrow')) return;
        root.insertAdjacentHTML('beforeend', arrowHtml(opts));
    }

    /** the door opens a tab — it must never also toggle the row it sits in
     * @param {HTMLElement} root */
    function guardArrow(root) {
        root.querySelector('.idea-lever-arrow')?.addEventListener('click', e => e.stopPropagation());
    }

    /** @param {HTMLElement} el @param {GlyphName} name @returns {SVGSVGElement} */
    function glyphOf(el, name) {
        const g = el.querySelector(`.idea-lever-glyph--${name}`);
        assert(g instanceof SVGSVGElement, `the ${name} glyph is required markup, not an optional skin`);
        return g;
    }

    /** @param {SVGSVGElement} svg @param {boolean} hidden */
    function setHidden(svg, hidden) {
        if (hidden) svg.setAttribute('hidden', '');
        else svg.removeAttribute('hidden');
    }

    /** @param {HTMLElement} el @param {Phase} phase @param {Scope} scope */
    function swapGlyphs(el, phase, scope) {
        const shown = glyphFor(phase, scope);
        for (const name of GLYPH_NAMES) setHidden(glyphOf(el, name), shown !== name);
    }

    /** @param {Element} el @param {string} text */
    function write(el, text) { if (el.textContent !== text) el.textContent = text; }

    /** @param {HTMLElement} el @param {string} noun @param {string} word */
    function setLabel(el, noun, word) {
        const nounEl = el.querySelector('.idea-lever-noun');
        const stateEl = el.querySelector('.idea-lever-state');
        assert(nounEl instanceof HTMLElement && stateEl instanceof HTMLElement,
            "the label pair is required markup for a labeled seat — mount() builds it; a glyph-only seat passes label ''");
        write(nounEl, noun);
        write(stateEl, stateSuffix(word));
    }

    /** @param {HTMLElement} el @param {string} name */
    function setAriaName(el, name) {
        if (name) el.setAttribute('aria-label', name);
        else el.removeAttribute('aria-label');
    }

    /** @param {HTMLElement} root @param {PaintState} state @param {LeverChrome} opts */
    function paint(root, state, opts) {
        const held = PHASE_HELD[state.phase];
        root.classList.toggle('idea-lever--held', held);
        const btn = seatButton(root);
        btn.setAttribute('aria-pressed', String(held));
        swapGlyphs(btn, state.phase, opts.scope);
        if (opts.label !== '') setLabel(btn, opts.label, stateWordFor(state, opts));
        btn.title = titleFor(state, opts);
        setAriaName(btn, ariaFor(state, opts));
    }

    /** @param {HTMLElement} el @param {LeverOpts} opts @returns {LeverHandle} */
    function mount(el, opts) {
        const chrome = norm(opts);
        const root = adopt(el);
        claim(root, chrome);
        fillSeat(root, chrome);
        seatArrow(root, chrome);
        guardArrow(root);
        return { update: update, button: seatButton(root) };
        /** @param {LeverState} state */
        function update(state) { paint(root, stateOf(state), chrome); }
    }

    w.OpenLoopIdeaLever = { html: html, mount: mount, nextAction: nextAction, alertText: alertText };

    /** @param {boolean} cond @param {string} msg */
    function ok(cond, msg) { console.assert(cond, `idealever: ${msg}`); }

    /** @param {() => void} fn @returns {string} */
    function caught(fn) { try { fn(); return ''; } catch (e) { return String(e); } }

    /** @param {Element | null} el @param {string} what @returns {HTMLElement} */
    function need(el, what) {
        assert(el instanceof HTMLElement, `sanity: missing ${what}`);
        return el;
    }

    /** the seats of the state machine, by name
     * @type {PaintState} */
    const ROTATING = { phase: 'rotating', live: false, finishingBy: '' };
    /** @type {PaintState} */
    const MID_TURN = { phase: 'rotating', live: true, finishingBy: '' };
    /** @type {PaintState} */
    const HELD = { phase: 'held', live: false, finishingBy: '' };
    /** @type {PaintState} */
    const FINISHING = { phase: 'finishing', live: false, finishingBy: '' };
    const FOREIGN_MACHINE = 'machine · a1b2';
    /** @type {PaintState} */
    const IDEA_FINISHING = { phase: 'finishing', live: false, finishingBy: FOREIGN_MACHINE };

    /** @typedef {{ host: HTMLElement, root: HTMLElement, btn: HTMLButtonElement, arrow: Element | null, lever: LeverHandle }} Scratch */

    /** @param {LeverOpts} opts @returns {Scratch} */
    function scratch(opts) {
        const host = parsed(html({ held: false, ...opts }));
        const root = need(host.querySelector('.idea-lever'), 'the lever root');
        return { host: host, root: root, btn: seatButton(root), arrow: root.querySelector('.idea-lever-arrow'), lever: mount(root, opts) };
    }

    /** @param {string} source @returns {HTMLElement} */
    function parsed(source) {
        const host = document.createElement('div');
        host.innerHTML = source;
        document.body.append(host);
        return host;
    }

    function checkGrammar() {
        const m = norm({ scope: 'machine', label: 'Ideas' });
        ok(labelFor(ROTATING, m) === 'Ideas', 'grammar: rotating wears the plain head noun');
        ok(labelFor(HELD, m) === 'Ideas · paused', 'grammar: machine held appends · paused');
        ok(labelFor(FINISHING, m) === 'Ideas · finishing…', 'grammar: a live claim on a held machine appends · finishing…');
        ok(labelFor(HELD, norm({ scope: 'project', label: 'Ideas' })) === 'Ideas · held', 'grammar: the project adjective is scope-locked to held');
        ok(labelFor(ROTATING, norm({ scope: 'idea', label: '' })) === '', 'grammar: glyph-only seats carry no label text');
        const i = norm({ scope: 'idea', label: 'Ideas' });
        ok(labelFor(HELD, i) === 'Ideas · paused' && labelFor(IDEA_FINISHING, i) === `Ideas · paused · finishing its current step on ${FOREIGN_MACHINE}`,
            'grammar: a finishing idea appends the machine to its paused adjective — the vision\'s wording, never a fourth one');
        console.log('OK: checkGrammar');
    }

    function checkTitles() {
        const m = norm({ scope: 'machine', label: 'Ideas' });
        ok(titleFor(ROTATING, m).startsWith('Pause the ideas engine — '), 'titles: machine rotating leads with the verb');
        ok(titleFor(HELD, m).includes('ideas keep collecting.'), 'titles: machine held keeps the capture reassurance');
        ok(titleFor(FINISHING, m).includes('finishing first') && !titleFor(FINISHING, m).includes(MACHINE_SLOT),
            'titles: machine held + live claim says the turn runs out the clock — and carries no idea-scope slot');
        const i = norm({ scope: 'idea', label: '' });
        ok(titleFor(MID_TURN, i).includes('finishes first'), 'titles: a live idea says its turn finishes first');
        ok(titleFor(IDEA_FINISHING, i) === `This idea is paused — its current step is still finishing on ${FOREIGN_MACHINE}. Resume is refused until that step ends.`,
            `titles: a finishing idea names the machine and promises the refusal — got ${titleFor(IDEA_FINISHING, i)}`);
        ok(ariaFor(ROTATING, i) === 'Pause this idea', 'aria: glyph-only seats get the grammar name');
        ok(ariaFor(HELD, i) === 'Resume this idea', 'aria: held swaps the grammar name');
        ok(ariaFor(IDEA_FINISHING, i) === `Resume this idea — wait for ${FOREIGN_MACHINE} to finish its current step`,
            'aria: a finishing idea\'s name tells the screen-reader user to wait, and for whom');
        console.log('OK: checkTitles');
    }

    function checkAlertText() {
        ok(alertText('pause', 'machine', 'network down') === "Couldn't pause the ideas engine — network down. Nothing changed.",
            'alert: the machine sentence is verbatim');
        ok(alertText('resume', 'project', 'busy').endsWith('Nothing changed.'), 'alert: the nothing-changed promise is mandatory');
        ok(alertText('pause', 'idea', 'why not').includes('this idea'), 'alert: the idea scope noun slots in');
        const refused = 'machine · a1b2 is still finishing this idea\'s current step — resume it once that step ends.';
        ok(alertText('resume', 'idea', refused) === `Couldn't resume this idea — ${clauseOf(refused)}. Nothing changed.`,
            'alert: a server reason that is a full sentence lands with ONE full stop — never ".. Nothing changed."');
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
        ok(rest.querySelector('.idea-lever-btn[aria-pressed="false"]') instanceof HTMLButtonElement, 'glyphs: aria-pressed rides the toggle half of the string seat too');
        rest.remove(); held.remove();
        console.log('OK: checkGlyphPair');
    }

    function checkFlip() {
        const s = scratch({ scope: 'machine', label: 'Ideas' });
        s.lever.update({ held: false });
        ok(s.btn.getAttribute('aria-pressed') === 'false' && !s.root.classList.contains('idea-lever--held'), 'flip: rest clears the carrier + the held class');
        s.lever.update({ held: true });
        ok(s.btn.getAttribute('aria-pressed') === 'true' && s.root.classList.contains('idea-lever--held'), 'flip: aria-pressed and the held class flip as one unit');
        ok(s.btn.title.startsWith('Ideas engine paused') && s.btn.textContent === 'Ideas · paused', 'flip: title and label follow the grammar');
        s.lever.update({ held: false });
        ok(s.btn.textContent === 'Ideas' && !s.root.classList.contains('idea-lever--held'), 'flip: releasing paints back');
        s.host.remove();
        console.log('OK: checkFlip');
    }

    function checkFinishing() {
        const s = scratch({ scope: 'machine', label: 'Ideas' });
        s.lever.update({ held: true, finishingBy: 'this machine' });
        ok(s.btn.textContent === 'Ideas · finishing…', 'finishing: the label tells it, data not a fourth wording');
        ok(s.btn.title.includes('the current turn is finishing first'), 'finishing: the tooltip tells the running-out-the-clock story');
        ok(shownGlyph(s.btn) === 'play', 'finishing: the ENGINE scope keeps the play — its turn is this machine\'s own and resumes legally');
        s.lever.update({ held: true });
        ok(s.btn.textContent === 'Ideas · paused', 'finishing: the claim ending falls back to plain paused');
        s.host.remove();
        console.log('OK: checkFinishing');
    }

    function checkFinishingIdea() {
        const s = scratch({ scope: 'idea', label: '' });
        s.lever.update({ held: true, finishingBy: FOREIGN_MACHINE });
        ok(s.btn.getAttribute('aria-pressed') === 'true' && s.root.classList.contains('idea-lever--held'),
            'finishing idea: the pause IS engaged — the toggle semantics do not move');
        ok(shownGlyph(s.btn) === 'wait', 'finishing idea: the glyph is the clock, and it is the only one showing');
        ok(s.btn.title.includes(`still finishing on ${FOREIGN_MACHINE}`) && s.btn.title.includes('Resume is refused until that step ends'),
            `finishing idea: the title names the machine and the refusal — got ${s.btn.title}`);
        ok(s.btn.getAttribute('aria-label') === `Resume this idea — wait for ${FOREIGN_MACHINE} to finish its current step`,
            'finishing idea: the accessible name says wait, and for whom');
        s.lever.update({ held: true });
        ok(shownGlyph(s.btn) === 'play' && s.btn.getAttribute('aria-label') === 'Resume this idea',
            'finishing idea: the step\'s end falls back to the plain resume — play glyph, plain name');
        s.host.remove();
        console.log('OK: checkFinishingIdea');
    }

    /** @param {HTMLElement} btn @returns {GlyphName} the one glyph a seat shows */
    function shownGlyph(btn) {
        const shown = GLYPH_NAMES.filter(name => !glyphOf(btn, name).hasAttribute('hidden'));
        ok(shown.length === 1, `glyphs: exactly one glyph shows — got ${shown.join(',') || 'none'}`);
        return /** @type {GlyphName} */ (shown[0]);
    }

    function checkMountThrows() {
        const noEl = /** @type {HTMLElement} */ (/** @type {unknown} */ (null));
        const bare = /** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'idea' }));
        ok(caught(() => mount(noEl, { scope: 'idea', label: '' })).includes('root or its button'), 'mount: throws on a missing element');
        const farm = /** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'farm' }));
        ok(caught(() => mount(document.createElement('button'), farm)).includes('machine | project | idea'), 'mount: throws on an unknown scope');
        ok(caught(() => mount(document.createElement('button'), bare)).includes('label is required'), 'mount: throws when a seat omits its label decision');
        const s = scratch({ scope: 'machine', label: 'Ideas' });
        const noState = /** @type {LeverState} */ (/** @type {unknown} */ (undefined));
        ok(caught(() => s.lever.update(noState)).includes('never guesses'), 'update: throws without state.held');
        const unpaused = /** @type {LeverState} */ (/** @type {unknown} */ ({ held: false, finishingBy: FOREIGN_MACHINE }));
        ok(caught(() => s.lever.update(unpaused)).includes('a finishing idea is paused'), 'update: a finishing state that is not held throws — the two facts cannot disagree');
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
        const label = labeled.querySelector('.idea-lever-label');
        ok(label instanceof HTMLElement && label.textContent === '<b>Ideas</b>', 'esc: a label with markup stays literal text');
        host.remove(); labeled.remove();
        console.log('OK: checkEscapes');
    }

    function checkIdempotentMount() {
        const host = parsed(html({ scope: 'project', label: 'Ideas', queue: '/p', held: false, data: { 'instance-path': '/p' } }));
        const lever = mount(need(host.querySelector('.idea-lever'), 'the lever root'), { scope: 'project', label: 'Ideas', queue: '/p' });
        ok(host.querySelectorAll('.idea-lever-glyph').length === GLYPH_NAMES.length && host.querySelectorAll('.idea-lever-arrow').length === 1,
            `mount: re-mounting a string seat injects no second glyph set (${GLYPH_NAMES.length} glyphs) and no second door`);
        ok(lever.button === host.querySelector('.idea-lever-btn'), 'mount: the handle carries the toggle half — a page never re-queries the DOM for it');
        lever.update({ held: true });
        ok(host.textContent === 'Ideas · held', 'mount: the handle drives string-painted seats');
        host.remove();
        console.log('OK: checkIdempotentMount');
    }

    function checkAnatomy() {
        const plain = parsed(html({ scope: 'machine', label: 'Ideas', held: false }));
        const root = need(plain.querySelector('.idea-lever'), 'the lever root');
        ok(root.tagName === 'SPAN' && root.querySelectorAll('.idea-lever-bulb').length === 1, 'anatomy: the root is the pill and it carries exactly one bulb');
        ok(plain.querySelectorAll('.idea-lever-glyph--pause, .idea-lever-glyph--play').length === 2, 'anatomy: one glyph pair');
        ok(plain.querySelectorAll('.idea-lever-label').length === 1 && plain.querySelectorAll('.idea-lever-arrow').length === 0, 'anatomy: one label, no door unless asked');
        const doored = parsed(html({ scope: 'project', label: 'Ideas', queue: '/p', held: false }));
        ok(doored.querySelectorAll('.idea-lever-arrow').length === 1, 'anatomy: the queue opt earns exactly one door');
        ok(!PAGE_CLASSES.some(cls => (plain.innerHTML + doored.innerHTML).includes(cls)), 'anatomy: no page-owned class rides the control');
        plain.remove(); doored.remove();
        console.log('OK: checkAnatomy');
    }

    function checkArrow() {
        const s = scratch({ scope: 'project', label: 'Ideas', queue: '/p "<x>' });
        const arrow = need(s.arrow, 'the door');
        const name = arrow.getAttribute('aria-label');
        ok(arrow.getAttribute('href') === `${QUEUE_PAGE}?instance=${encodeURIComponent('/p "<x>')}`, 'arrow: one href template, the path encoded');
        ok(arrow.getAttribute('target') === DOOR_TARGET && String(arrow.getAttribute('rel')).includes('noopener')
            && name !== null && name.startsWith('Open this project'), 'arrow: a door opens a tab and carries its own name');
        ok(arrow.querySelector('svg[aria-hidden="true"]') !== null, 'arrow: the glyph is decorative — its name is never "Ideas"');
        ok(caught(() => html(/** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'project', label: 'Ideas', queue: 'https://evil.test' })))).includes('never a URL'), 'arrow: a URL is refused — the control is no open-redirect helper');
        ok(caught(() => html(/** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'project', label: 'Ideas', queue: '//' })))).includes('never a URL'), 'arrow: a protocol-relative URL is refused');
        ok(caught(() => html(/** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'project', label: 'Ideas', queue: '' })))).includes('never a URL'), 'arrow: an empty queue is an unmade decision');
        ok(caught(() => html(/** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'project', label: 'Ideas', queue: false })))).includes('never a number'), 'arrow: false is refused — an unmade decision, never a missing door');
        ok(caught(() => html(/** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'project', label: 'Ideas', queue: 42 })))).includes('never a number'), 'arrow: a number is refused — the queue is a path or true');
        const machine = scratch({ scope: 'machine', label: 'Ideas', queue: true });
        ok(need(machine.arrow, 'the machine door').getAttribute('href') === QUEUE_PAGE, 'arrow: true is the machine queue');
        machine.host.remove();
        s.host.remove();
        console.log('OK: checkArrow');
    }

    function checkStrictOpts() {
        const retired = /** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'machine', label: 'Ideas', identity: '<svg/>' }));
        ok(caught(() => html(retired)).includes('unknown opt "identity"'), 'opts: the retired identity opt throws, naming itself');
        const cls = /** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'machine', label: 'Ideas', cls: 'ideas-toggle' }));
        ok(caught(() => html(cls)).includes('unknown opt "cls"'), 'opts: the retired cls opt throws — the control owns every class');
        const typo = /** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'machine', label: 'Ideas', queued: '/p' }));
        ok(caught(() => html(typo)).includes('unknown opt "queued"'), 'opts: a typo throws instead of silently painting no door');
        ok(caught(() => html(/** @type {LeverOpts} */ (/** @type {unknown} */ (null)))).includes('options object'),
            'opts: a null opts is a broken seat, never a scope error');
        ok(norm({ scope: 'machine', label: 'Ideas', queue: true, held: false, live: false, finishingBy: '', data: {} }).queue === QUEUE_PAGE,
            'opts: the allowed set passes the gate');
        const booleanFinishing = /** @type {LeverOpts} */ (/** @type {unknown} */ ({ scope: 'idea', label: '', held: true, finishing: true }));
        ok(caught(() => html(booleanFinishing)).includes('unknown opt "finishing"'),
            'opts: the retired boolean finishing opt throws — one field names who, a boolean names nobody');
        console.log('OK: checkStrictOpts');
    }

    function checkHeldCarrier() {
        const live = scratch({ scope: 'project', label: 'Ideas', queue: '/p' });
        live.lever.update({ held: true });
        ok(live.root.classList.contains('idea-lever--held') && live.btn.getAttribute('aria-pressed') === 'true',
            'carrier: one class carries the flip — no page wrapper is toggled any more');
        live.lever.update({ held: false });
        ok(!live.root.classList.contains('idea-lever--held') && live.btn.getAttribute('aria-pressed') === 'false', 'carrier: releasing flips both back');
        live.host.remove();
        const held = scratch({ scope: 'project', label: 'Ideas', queue: '/p', held: true });
        /** @param {Element} el @returns {string} */
        const ink = el => getComputedStyle(el).color;
        ok(ink(held.root) === HELD_INK && ink(held.btn) === ink(held.root) && ink(need(held.arrow, 'the door')) === ink(held.root),
            'carrier: held tints the root and BOTH halves from one class — a wrapper toggle could not');
        held.host.remove();
        console.log('OK: checkHeldCarrier');
    }

    function checkBulbSlot() {
        const s = scratch({ scope: 'project', label: 'Ideas' });
        const bulb = s.root.querySelector('.idea-lever-bulb');
        assert(bulb instanceof SVGSVGElement, 'sanity: missing the bulb');
        const box = bulb.getBoundingClientRect();
        const pill = s.root.getBoundingClientRect();
        ok(getComputedStyle(bulb).position === 'static', 'bulb: the control owns its box — the composer\'s absolute .idea-bulb never enters it');
        ok(getComputedStyle(bulb).width === BULB_PX && getComputedStyle(bulb).height === BULB_PX, 'bulb: one size token, 14px, at every seat');
        ok(box.left >= pill.left && box.right <= pill.right, 'bulb: the identity sits INSIDE the pill, never floating over the cell');
        mount(s.root, { scope: 'project', label: 'Ideas' });
        ok(s.root.querySelectorAll('.idea-lever-bulb').length === 1, 'bulb: a second mount injects nothing');
        s.host.remove();
        console.log('OK: checkBulbSlot');
    }

    function checkReducedMotion() {
        const s = scratch({ scope: 'project', label: 'Ideas', queue: '/p' });
        const want = matchMedia('(prefers-reduced-motion: reduce)').matches ? REDUCED_SETTLE : SETTLE;
        /** @param {Element} el @returns {boolean} */
        const settles = el => getComputedStyle(el).transitionDuration.split(',').every(d => d.trim() === want);
        ok(settles(s.root) && settles(s.btn) && settles(need(s.arrow, 'the door')), `motion: the root and both halves settle at ${want} — never a fourth duration`);
        s.host.remove();
        console.log('OK: checkReducedMotion');
    }

    function checkHeadNoun() {
        const m = norm({ scope: 'machine', label: 'Ideas' });
        ok(labelFor(ROTATING, m) === 'Ideas', 'noun: one head noun — Ideas');
        ok(labelFor(HELD, m) === 'Ideas · paused', 'noun: the suffix is grammar, not a second wording');
        ok(!JSON.stringify([SCOPE_NOUN, SCOPE_STATE, TITLES]).includes('Engine'), 'noun: Engine appears nowhere in the grammar — it retired with the fold');
        ok(arrowTitleFor('machine').startsWith('Open the ideas queue'), 'noun: the door leads with its own verb');
        console.log('OK: checkHeadNoun');
    }

    function runSanityChecks() {
        checkGrammar();
        checkTitles();
        checkAlertText();
        checkGlyphPair();
        checkFlip();
        checkFinishing();
        checkFinishingIdea();
        checkMountThrows();
        checkEscapes();
        checkIdempotentMount();
        checkAnatomy();
        checkArrow();
        checkStrictOpts();
        checkHeldCarrier();
        checkBulbSlot();
        checkReducedMotion();
        checkHeadNoun();
        console.log('All idealever sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
