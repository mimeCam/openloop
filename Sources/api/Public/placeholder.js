// placeholder.js — the one page placeholder: one quiet moment, three poses (loading/empty/fail) for any seat (esc.js/beacon.js/idealever.js precedent).
// Load AFTER esc.js (a missing window.esc throws on first use) and link placeholder.css before the page's own <style> — equal specificity, the page wins.
// Trust boundary: title/msg/action.label may carry user data — escaped exactly once here, seats DROP their page-side esc(); icon/hints/cadence/action.href|cls|attrs are trusted page chrome, verbatim.
(function() {
    'use strict';

    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools

    // JSDoc tags are load-bearing: tsc --strict --checkJs (./_check_js.sh) consumes them; countdown.js is the reference.
    /** @typedef {'loading'|'empty'|'fail'} Pose */
    /** label is user-data-safe (escaped here); href/cls/attrs are trusted chrome riding the action slot. @typedef {{ label: string, href?: string, cls?: string, attrs?: string }} ActionOpts */
    /** icon/hints/cadence: trusted page chrome, verbatim; title: escaped once here; msg: the fail pose's REQUIRED reason (escaped), forbidden elsewhere. @typedef {{ pose: Pose, title: string, icon?: string, hints?: string[], cadence?: string, msg?: string, action?: ActionOpts }} PlaceholderOpts */
    /** @typedef {{ html: (opts: PlaceholderOpts) => string }} OpenLoopPlaceholderGlobal */

    // MARK: default glyphs — kit-owned; page-supplied icons ride the same 24-viewBox stroke-1.5 family
    /** @type {Record<Pose, string>} */
    const GLYPHS = {
        loading: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/></svg>',
        empty: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
        fail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 20h16a2 2 0 0 0 1.73-2z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>'
    };

    /** role contract — loading announces, fail asserts, empty is the steady state (no role at all) @type {Record<Pose, string>} */
    const ROLE = { loading: ' role="status" aria-live="polite"', fail: ' role="alert"', empty: '' };

    // MARK: the gate — pose, title and msg decisions enforced in one place (idealever norm() precedent)
    /** @param {*} opts @returns {Pose} */
    function poseOf(opts) {
        const pose = opts?.pose;
        if (pose !== 'loading' && pose !== 'empty' && pose !== 'fail') {
            throw new Error('placeholder: pose must be loading | empty | fail');
        }
        return pose;
    }

    /** @param {*} opts @returns {string} */
    function titleOf(opts) {
        if (typeof opts.title !== 'string' || !opts.title) {
            throw new Error('placeholder: title is required — a seat states its message, never omits it');
        }
        return opts.title;
    }

    /** an optional string slot: omitted ⇒ its documented default; a present non-string throws — never a silent recovery @param {string | undefined} value @param {string} fallback @param {string} name @returns {string} */
    function stringSlot(value, fallback, name) {
        if (value === undefined) return fallback;
        if (typeof value !== 'string') throw new Error('placeholder: ' + name + ' must be a string — omit it to take the default');
        return value;
    }

    /** hints: omitted ⇒ none; a present non-array throws — one line per hint is the contract @param {PlaceholderOpts} opts @returns {string[]} */
    function hintsOf(opts) {
        if (opts.hints === undefined) return [];
        if (!Array.isArray(opts.hints)) throw new Error('placeholder: hints must be an array of lines — omit it for none');
        return opts.hints;
    }

    /** msg rides the fail pose only — and the fail pose never ships without one @param {PlaceholderOpts} opts @param {Pose} pose @returns {string} */
    function msgOf(opts, pose) {
        if (pose !== 'fail') {
            if (opts.msg !== undefined) throw new Error("placeholder: msg is the fail pose's reason line — loading/empty carry no verbatim reason");
            return '';
        }
        if (typeof opts.msg !== 'string' || !opts.msg) throw new Error('placeholder: the fail pose requires msg — a failure states its verbatim reason');
        return opts.msg;
    }

    /** the one optional composite: omitted ⇒ no handle; present ⇒ { label } minimum @param {PlaceholderOpts} opts @returns {ActionOpts | null} */
    function actionOf(opts) {
        const a = opts.action;
        if (a === undefined) return null;
        if (typeof a !== 'object' || a === null || typeof a.label !== 'string' || !a.label) {
            throw new Error('placeholder: action must be { label, href?, cls?, attrs? } — a handle states its label');
        }
        return a;
    }

    /** @typedef {{ pose: Pose, title: string, icon: string, hints: string[], cadence: string, msg: string, action: ActionOpts | null }} Seat */

    /** @param {PlaceholderOpts} opts @param {Pose} pose @returns {Seat} the gated seat — every optional slot decided, none silently recovered */
    function seatOf(opts, pose) {
        return {
            pose,
            title: titleOf(opts),
            icon: stringSlot(opts.icon, GLYPHS[pose], 'icon'),
            hints: hintsOf(opts),
            cadence: stringSlot(opts.cadence, '', 'cadence'),
            msg: msgOf(opts, pose),
            action: actionOf(opts)
        };
    }

    // MARK: the builders — one small function per slot
    /** @param {Seat} s @returns {string} the wrapper is aria-hidden: any page glyph inside it stays decoration */
    function iconHtml(s) { return `<div class="placeholder-icon" aria-hidden="true">${s.icon}</div>`; }

    /** @param {string[]} hints @returns {string} 0..n lines, trusted chrome — <code> chips ride verbatim */
    function hintsHtml(hints) { return hints.map(h => `<div class="placeholder-hint">${h}</div>`).join(''); }

    /** @param {string} msg @returns {string} the verbatim reason, escaped once — the machine's voice */
    function msgHtml(msg) { return msg ? `<div class="placeholder-msg">${esc(msg)}</div>` : ''; }

    /** @param {string} cadence @returns {string} the machine's promise — mono, trusted chrome */
    function cadenceHtml(cadence) { return cadence ? `<div class="placeholder-cadence">${cadence}</div>` : ''; }

    /** @param {ActionOpts | null} action @returns {string} the one quiet handle — pages bind .placeholder-action after innerHTML */
    function actionHtml(action) {
        if (!action) return '';
        const href = stringSlot(action.href, '', 'action.href');
        const tag = href ? 'a' : 'button';
        const target = href ? ` href="${esc(href)}"` : ' type="button"';
        const cls = stringSlot(action.cls, '', 'action.cls');
        const attrs = stringSlot(action.attrs, '', 'action.attrs');
        return `<${tag} class="placeholder-action${cls ? ' ' + cls : ''}"${target}${attrs}>${esc(action.label)}</${tag}>`;
    }

    /** @param {Seat} s @returns {string} doctrine order: state → reason → path → handle */
    function bodyHtml(s) {
        return iconHtml(s) + `<div class="placeholder-title">${esc(s.title)}</div>` +
            hintsHtml(s.hints) + msgHtml(s.msg) + cadenceHtml(s.cadence) + actionHtml(s.action);
    }

    /** @param {PlaceholderOpts} opts @returns {string} the whole quiet moment — paint-only; retry/reload wiring stays page-side */
    function html(opts) {
        const pose = poseOf(opts);
        const seat = seatOf(opts, pose);
        return `<div class="placeholder placeholder--${pose}"${ROLE[pose]}>${bodyHtml(seat)}</div>`;
    }

    // MARK: esc seam — esc.js must load first; every user-data interpolation escapes here (idealever precedent)
    const w = /** @type {Window & { esc?: (s: unknown) => string, OpenLoopPlaceholder?: OpenLoopPlaceholderGlobal }} */ (/** @type {unknown} */ (window));
    /** @param {unknown} s @returns {string} */
    function esc(s) {
        if (typeof w.esc !== 'function') throw new Error('placeholder: esc.js must load first — title/msg/label escape their inputs');
        return w.esc(s);
    }

    w.OpenLoopPlaceholder = { html: html };

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    /** @param {boolean} cond @param {string} msg */
    function ok(cond, msg) { console.assert(cond, 'placeholder: ' + msg); }

    /** @param {() => void} fn @returns {string} the thrown message — '' when nothing threw */
    function caught(fn) { try { fn(); return ''; } catch (e) { return String(e); } }

    /** @param {string} source @returns {HTMLElement} parsed + attached, so queries behave like the page */
    function parsed(source) {
        const host = document.createElement('div');
        host.innerHTML = source;
        document.body.append(host);
        return host;
    }

    function checkPoseShape() {
        for (const pose of /** @type {Pose[]} */ (['loading', 'empty', 'fail'])) {
            const opts = pose === 'fail' ? { pose, title: 'T', msg: 'm' } : { pose, title: 'T' };
            const host = parsed(html(opts));
            const card = host.firstElementChild;
            if (!(card instanceof Element)) throw new Error('placeholder sanity: missing card for pose ' + pose);
            ok(card.classList.contains('placeholder') && card.classList.contains('placeholder--' + pose),
                pose + ' pose wears both the base and the modifier class');
            const kids = Array.from(card.children).map(el => el.className.split(' ')[0]);
            ok(kids[0] === 'placeholder-icon', pose + ': the icon slot leads the card');
            ok(kids.includes('placeholder-title'), pose + ': the title slot follows');
            host.remove();
        }
        const evil = /** @type {any} */ ({ title: 'T', pose: 'sleeping' });
        ok(caught(() => html(evil)).includes('loading | empty | fail'), 'an unknown pose throws — no silent fourth pose');
        console.log('OK: checkPoseShape');
    }

    function checkRoles() {
        const loading = parsed(html({ pose: 'loading', title: 'Loading…' }));
        const fail = parsed(html({ pose: 'fail', title: 'Failed to load x', msg: 'why' }));
        const empty = parsed(html({ pose: 'empty', title: 'Nothing here' }));
        ok(loading.querySelector('.placeholder')?.getAttribute('role') === 'status' &&
            loading.querySelector('.placeholder')?.getAttribute('aria-live') === 'polite',
            'loading announces politely (role=status, aria-live=polite)');
        ok(fail.querySelector('.placeholder')?.getAttribute('role') === 'alert', 'fail asserts (role=alert)');
        ok(!empty.querySelector('.placeholder')?.hasAttribute('role'), 'empty carries no role — it is the steady state, not an event');
        ok(loading.querySelector('.placeholder-icon')?.getAttribute('aria-hidden') === 'true', 'icons are aria-hidden decoration');
        loading.remove(); fail.remove(); empty.remove();
        console.log('OK: checkRoles');
    }

    function checkEscapes() {
        const payload = '<img src=x onerror=window.__phProbe=1>';
        const host = parsed(html({ pose: 'fail', title: payload, msg: payload, action: { label: payload } }));
        ok(!host.querySelector('img') && !(/** @type {any} */ (window).__phProbe === 1),
            'hostile title/msg/label markup renders inert — no element, no execution');
        ok(host.querySelector('.placeholder-title')?.textContent === payload, 'a hostile title still reads back as its characters');
        ok(host.querySelector('.placeholder-msg')?.textContent === payload, 'a hostile msg still reads back as its characters');
        ok(host.querySelector('.placeholder-action')?.textContent === payload, 'a hostile label still reads back as its characters');
        host.remove();
        const pre = parsed(html({ pose: 'fail', title: '&amp;it&#39;s', msg: '&lt;already&amp;' }));
        ok(pre.querySelector('.placeholder-title')?.textContent === '&amp;it&#39;s' && pre.querySelector('.placeholder-msg')?.textContent === '&lt;already&amp;',
            'entities already in the text stay visible — never double-escaped');
        pre.remove();
        const chips = parsed(html({ pose: 'empty', title: 'T', hints: ['Run <code>openloop</code> here'], cadence: 'Updates every 30 s.' }));
        ok(chips.querySelector('.placeholder-hint code')?.textContent === 'openloop', 'hints are trusted chrome — <code> chips survive verbatim');
        ok(chips.querySelector('.placeholder-cadence')?.textContent === 'Updates every 30 s.', 'cadence is trusted chrome — verbatim');
        chips.remove();
        console.log('OK: checkEscapes');
    }

    function checkOptionals() {
        const bare = parsed(html({ pose: 'empty', title: 'Bare' }));
        ok(bare.querySelectorAll('.placeholder-hint, .placeholder-msg, .placeholder-cadence, .placeholder-action').length === 0,
            'zero hints, no msg, no cadence, no action — all slots optional');
        ok(bare.querySelector('.placeholder-icon svg') instanceof SVGSVGElement, 'the default empty glyph (tray) applies when icon is omitted');
        bare.remove();
        const own = parsed(html({ pose: 'empty', title: 'Own glyph', icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>' }));
        ok(own.querySelectorAll('.placeholder-icon svg').length === 1, 'a page-supplied icon replaces the default glyph, verbatim');
        own.remove();
        const loading = parsed(html({ pose: 'loading', title: 'Loading…' }));
        ok(loading.querySelector('.placeholder-title')?.textContent === 'Loading…', 'the loading title is exactly "Loading…" when the seat says so');
        loading.remove();
        console.log('OK: checkOptionals');
    }

    function checkFailLoud() {
        const noTitle = /** @type {any} */ ({ pose: 'empty' });
        ok(caught(() => html(noTitle)).includes('title is required'), 'a missing title throws — a seat states its message');
        const msgOnEmpty = /** @type {any} */ ({ pose: 'empty', title: 'T', msg: 'why' });
        ok(caught(() => html(msgOnEmpty)).includes('fail pose'), 'msg outside the fail pose throws — emptiness never editorializes');
        const saved = w.esc;
        delete w.esc;
        ok(caught(() => html({ pose: 'fail', title: 'T', msg: 'm' })).includes('esc.js must load first'),
            'a missing window.esc throws on first use — nothing drifts quietly');
        w.esc = saved;
        console.log('OK: checkFailLoud');
    }

    // the slot gates — a present-but-wrong-type slot throws; omitting stays the only way to take a default
    function checkSlotGates() {
        ok(caught(() => html(/** @type {any} */ ({ pose: 'empty', title: 'T', icon: 42 }))).includes('icon'),
            'a non-string icon throws — the default glyph never silently covers a bug');
        ok(caught(() => html(/** @type {any} */ ({ pose: 'empty', title: 'T', hints: 'one line' }))).includes('hints'),
            'a non-array hints throws — one line per hint is the contract');
        ok(caught(() => html(/** @type {any} */ ({ pose: 'empty', title: 'T', cadence: 30 }))).includes('cadence'),
            'a non-string cadence throws — no silent "[object Object]" line');
        ok(caught(() => html({ pose: 'fail', title: 'T' })).includes('requires msg'),
            'a reason-less fail throws — the fail pose states its verbatim reason');
        ok(caught(() => html(/** @type {any} */ ({ pose: 'empty', title: 'T', action: 'Retry' }))).includes('label'),
            'a malformed action throws — a handle states its label');
        console.log('OK: checkSlotGates');
    }

    function checkAction() {
        const btn = parsed(html({ pose: 'fail', title: 'T', msg: 'm', action: { label: 'Retry', cls: 'filter-clear', attrs: 'id="the-retry"' } }));
        const el = btn.querySelector('.placeholder-action');
        ok(el instanceof HTMLButtonElement && el.type === 'button' &&
            el.classList.contains('placeholder-action') && el.classList.contains('filter-clear') && el.id === 'the-retry',
            'no href ⇒ a button (type=button); cls and attrs ride the one stable .placeholder-action class pages bind to');
        btn.remove();
        const link = parsed(html({ pose: 'empty', title: 'T', action: { label: '← Back to home', href: '/?q=<x>' } }));
        const a = link.querySelector('.placeholder-action');
        ok(a instanceof HTMLAnchorElement && a.getAttribute('href') === '/?q=<x>', 'href ⇒ an anchor, escaped but decoding to the authored target');
        link.remove();
        console.log('OK: checkAction');
    }

    function runSanityChecks() {
        checkPoseShape();
        checkRoles();
        checkEscapes();
        checkOptionals();
        checkFailLoud();
        checkSlotGates();
        checkAction();
        console.log('All placeholder sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
