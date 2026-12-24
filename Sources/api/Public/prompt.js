(function() {
    'use strict';
    const HTTP_NOT_FOUND = 404;
    const HTTP_CONFLICT = 409;
    const BLOCKED_STATE = 'blocked';
    const SAVED_DISMISS_MS = 1200;
    /** @typedef {{ id?: string, task?: string, output?: string }} StepWire */
    /** @typedef {{ id: string, state?: string, text?: string, mini_subtasks?: StepWire[] }} IdeaWire */
    /** @typedef {{ instance: string, idea?: IdeaWire, ideaId?: string, subtaskId?: string, onDecided?: () => void }} PromptOpts */
    /** @typedef {Error & { status?: number }} HttpError */
    /** @typedef {{ opts: PromptOpts, overlay: HTMLDivElement, previous: Element | null, closed: boolean, ideaId: string, resolve: (decided: boolean) => void, text: HTMLTextAreaElement | null, decide: HTMLButtonElement | null, error: HTMLElement | null, locked: boolean, keyHandler?: (e: KeyboardEvent) => void }} PromptCtx */

    /** @param {unknown} s @returns {string} */
    function esc(s) {
        const host = /** @type {Window & { esc?: (v: unknown) => string }} */ (/** @type {unknown} */ (window));
        if (typeof host.esc === 'function') return host.esc(s);
        const map = /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
        return (s == null ? '' : String(s)).replace(/[&<>"']/g, c => map[c]);
    }
    /** @param {string} p @returns {string} */
    function shortPath(p) {
        return p.split('/').filter(Boolean).at(-1) ?? '';
    }
    /** @param {IdeaWire} idea @returns {StepWire | undefined} */
    function lastStep(idea) {
        return (Array.isArray(idea.mini_subtasks) ? idea.mini_subtasks : []).at(-1);
    }
    /** @param {string} url @param {RequestInit} [opts] @returns {Promise<unknown>} */
    async function fetchJson(url, opts) {
        const res = await fetch(url, { cache: 'no-store', ...opts });
        if (!res.ok) throw httpError(res.status);
        const text = await res.text();
        return text ? JSON.parse(text) : null;
    }
    /** @param {PromptOpts} opts @returns {Promise<IdeaWire>} */
    async function resolveIdea(opts) {
        if (opts.idea) return opts.idea;
        if (opts.ideaId) return resolveById(opts);
        if (opts.subtaskId) return resolveBySubtask(opts);
        throw new Error('prompt: open() needs idea, ideaId or subtaskId');
    }
    /** @param {PromptOpts} opts @returns {string} */
    function ideasBase(opts) {
        if (!opts.instance) throw new Error('prompt: ideasBase needs instance');
        return `/api/instances/${encodeURIComponent(opts.instance)}/ideas`;
    }
    /** @param {PromptOpts} opts @returns {Promise<IdeaWire>} */
    async function resolveById(opts) {
        if (!opts.ideaId) throw new Error('prompt: resolveById needs ideaId');
        return /** @type {Promise<IdeaWire>} */ (fetchJson(`${ideasBase(opts)}/${encodeURIComponent(opts.ideaId)}`));
    }
    /** @param {PromptOpts} opts @returns {Promise<IdeaWire>} */
    async function resolveBySubtask(opts) {
        if (!opts.subtaskId) throw new Error('prompt: resolveBySubtask needs subtaskId');
        const subtaskId = opts.subtaskId;
        const list = await fetchJson(ideasBase(opts));
        const found = ideaList(list).find(i => isBlockedStepOf(i, subtaskId));
        if (!found) throw httpError(HTTP_NOT_FOUND);
        return found;
    }
    /** @param {unknown} list @returns {IdeaWire[]} */
    function ideaList(list) {
        if (Array.isArray(list)) return /** @type {IdeaWire[]} */ (list);
        const ideas = typeof list === 'object' && list !== null
            ? /** @type {{ ideas?: unknown }} */ (list).ideas : undefined;
        return Array.isArray(ideas) ? /** @type {IdeaWire[]} */ (ideas) : [];
    }
    /** @param {IdeaWire} idea @param {string} subtaskId @returns {boolean} */
    function isBlockedStepOf(idea, subtaskId) {
        return idea.state === BLOCKED_STATE && lastStep(idea)?.id === subtaskId;
    }
    /** @param {number} status @returns {HttpError} */
    function httpError(status) { const err = /** @type {HttpError} */ (new Error(`HTTP ${status}`)); err.status = status; return err; }
    /** @type {Map<string, string>} */
    const drafts = new Map();
    /** @param {PromptOpts} opts @returns {Promise<boolean>} */
    function open(opts) { return new Promise(resolve => startSession(opts, resolve)); }
    /** @param {PromptOpts} opts @param {(decided: boolean) => void} resolve */
    function startSession(opts, resolve) {
        const ctx = newSession(opts, resolve);
        ctx.keyHandler = e => onKeyDown(ctx, e);
        document.addEventListener('keydown', ctx.keyHandler, true);
        ctx.overlay.addEventListener('mousedown', e => { if (e.target === ctx.overlay) close(ctx, false); });
        if (opts.idea) { ctx.ideaId = opts.idea.id; renderLoaded(ctx, opts.idea); } else load(ctx);
    }
    /** @param {PromptOpts} opts @param {(decided: boolean) => void} resolve @returns {PromptCtx} */
    function newSession(opts, resolve) {
        const overlay = document.createElement('div');
        overlay.className = 'prompt-overlay';
        overlay.dataset.room = isDarkHost() ? 'dark' : 'light';
        document.body.appendChild(overlay);
        return { opts, overlay, previous: document.activeElement, closed: false, ideaId: opts.ideaId || '', resolve, text: null, decide: null, error: null, locked: false };
    }
    /** @returns {boolean} */
    function isDarkHost() { return document.body.classList.contains('ntf-room') || document.body.classList.contains('room-dark'); }
    /** @param {PromptCtx} ctx @param {boolean} decided */
    function close(ctx, decided) {
        if (ctx.closed) return;
        ctx.closed = true;
        saveDraft(ctx, decided);
        if (ctx.keyHandler) document.removeEventListener('keydown', ctx.keyHandler, true);
        ctx.overlay.remove();
        if (ctx.previous instanceof HTMLElement) ctx.previous.focus({ preventScroll: true });
        if (decided && typeof ctx.opts.onDecided === 'function') ctx.opts.onDecided();
        ctx.resolve(decided);
    }
    /** @param {PromptCtx} ctx @param {boolean} decided */
    function saveDraft(ctx, decided) {
        if (!ctx.text || !ctx.ideaId) return;
        const value = ctx.text.value;
        if (!decided && value.trim()) drafts.set(draftKey(ctx), value);
        else drafts.delete(draftKey(ctx));
    }
    /** @param {PromptCtx} ctx @returns {string} */
    function draftKey(ctx) { return `${ctx.opts.instance}|${ctx.ideaId}`; }
    /** @param {PromptCtx} ctx @param {KeyboardEvent} e */
    function onKeyDown(ctx, e) {
        if (e.key === 'Escape') { e.preventDefault(); close(ctx, false); }
        else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') submitKey(ctx, e);
        else if (e.key === 'Tab') trapTab(ctx, e);
    }
    /** @param {PromptCtx} ctx @param {KeyboardEvent} e */
    function submitKey(ctx, e) { if (ctx.decide && !ctx.decide.disabled) { e.preventDefault(); ctx.decide.click(); } }
    /** @param {PromptCtx} ctx @param {KeyboardEvent} e */
    function trapTab(ctx, e) {
        const items = focusables(ctx);
        const first = items[0], last = items.at(-1);
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    /** @param {PromptCtx} ctx @returns {HTMLElement[]} */
    function focusables(ctx) {
        const els = [...ctx.overlay.querySelectorAll('button, textarea, [href]')].filter(el => el instanceof HTMLElement && !('disabled' in el && el.disabled) && el.offsetParent !== null);
        return /** @type {HTMLElement[]} */ (els);
    }
    /** @param {PromptCtx} ctx */
    function renderLoading(ctx) {
        ctx.overlay.innerHTML = '<div class="prompt-loading"><div class="prompt-spinner" role="status" aria-label="Loading"></div><p class="prompt-loading-caption">Loading…</p></div>';
    }
    /** @param {PromptCtx} ctx */
    async function load(ctx) {
        renderLoading(ctx);
        try { const idea = await resolveIdea(ctx.opts); ctx.ideaId = idea.id; renderLoaded(ctx, idea); }
        catch (e) { renderFail(ctx, statusOf(e) === HTTP_NOT_FOUND ? 'This idea no longer needs a decision.' : 'Could not load this idea — retry.'); }
    }
    /** @param {unknown} e @returns {number | undefined} */
    function statusOf(e) { return typeof e === 'object' && e !== null && 'status' in e ? /** @type {HttpError} */ (e).status : undefined; }
    /** @template {Element} T @param {PromptCtx} ctx @param {string} selector @param {new (...args: any[]) => T} type @returns {T} */
    function mustFind(ctx, selector, type) {
        const el = ctx.overlay.querySelector(selector);
        if (!(el instanceof type)) throw new Error(`prompt: expected ${type.name} for ${selector}`);
        return el;
    }
    /** @param {PromptCtx} ctx @param {string} message */
    function renderFail(ctx, message) {
        ctx.overlay.innerHTML = `<div class="prompt-card" role="dialog" aria-modal="true" aria-label="Decision needed">
            <div class="prompt-head"><h2 class="prompt-title">Decision needed</h2>
            <button type="button" class="btn round prompt-close" data-prompt-close aria-label="Close">✕</button></div>
            <p class="prompt-error">${esc(message)}</p>
            <div class="prompt-actions"><button type="button" class="btn" data-prompt-retry>Retry</button></div>
        </div>`;
        mustFind(ctx, '[data-prompt-close]', HTMLButtonElement).addEventListener('click', () => close(ctx, false));
        const retry = mustFind(ctx, '[data-prompt-retry]', HTMLButtonElement);
        retry.addEventListener('click', () => load(ctx));
        retry.focus();
    }
    /** @param {PromptCtx} ctx @param {IdeaWire} idea */
    function renderLoaded(ctx, idea) {
        ctx.overlay.innerHTML = loadedHtml(ctx, idea);
        bindLoaded(ctx);
        restoreDraft(ctx);
        if (!ctx.text) throw new Error('prompt: loaded pose has no answer field');
        ctx.text.focus();
    }
    /** @param {PromptCtx} ctx @param {IdeaWire} idea @returns {string} */
    function loadedHtml(ctx, idea) {
        return `<div class="prompt-card" role="dialog" aria-modal="true" aria-label="Decision needed">
            <div class="prompt-head"><h2 class="prompt-title">Decision needed</h2>
            <button type="button" class="btn round prompt-close" data-prompt-close aria-label="Close">✕</button></div>
            <span class="prompt-project">${esc(shortPath(ctx.opts.instance))}</span>
            ${contextHtml(idea)}
            <label class="prompt-answer-label" for="prompt-answer">Your answer</label>
            <p class="prompt-helper">Write the choice plainly. The agent follows this exactly and won’t ask again.</p>
            <textarea id="prompt-answer" class="field prompt-textarea" data-prompt-text aria-label="Your answer" placeholder="Your answer…"></textarea>
            <p class="prompt-error" data-prompt-error hidden></p>
            ${actionsHtml()}
        </div>`;
    }
    /** @param {IdeaWire} idea @returns {string} */
    function contextHtml(idea) {
        const step = lastStep(idea);
        return [
            idea.text && `<p class="prompt-idea">${esc(idea.text)}</p>`,
            step?.task && `<span class="prompt-label">Last step</span><p class="prompt-task">“${esc(step.task)}”</p>`,
            step?.output && `<span class="prompt-label">Agent’s note</span><div class="prompt-output">${esc(step.output)}</div>`
        ].filter(Boolean).join('');
    }
    /** @returns {string} */
    function actionsHtml() {
        return `<div class="prompt-actions"><span class="prompt-hint">${hintKey()} to decide</span>
            <button type="button" class="btn" data-prompt-cancel>Cancel</button>
            <button type="button" class="btn" data-tone="accent" data-prompt-decide disabled>Decide</button>
        </div>`;
    }
    /** @returns {string} */
    function hintKey() { return /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘⏎' : 'Ctrl+⏎'; }
    /** @param {PromptCtx} ctx */
    function bindLoaded(ctx) {
        ctx.text = mustFind(ctx, '[data-prompt-text]', HTMLTextAreaElement);
        ctx.decide = mustFind(ctx, '[data-prompt-decide]', HTMLButtonElement);
        ctx.error = mustFind(ctx, '[data-prompt-error]', HTMLElement);
        ctx.text.addEventListener('input', () => syncDecide(ctx));
        mustFind(ctx, '[data-prompt-close]', HTMLButtonElement).addEventListener('click', () => close(ctx, false));
        mustFind(ctx, '[data-prompt-cancel]', HTMLButtonElement).addEventListener('click', () => close(ctx, false));
        ctx.decide.addEventListener('click', () => submit(ctx));
    }
    /** @param {PromptCtx} ctx */
    function restoreDraft(ctx) { const saved = drafts.get(draftKey(ctx)); if (saved && ctx.text) ctx.text.value = saved; syncDecide(ctx); }
    /** @param {PromptCtx} ctx */
    function syncDecide(ctx) { if (ctx.decide && ctx.text) ctx.decide.disabled = ctx.locked || !ctx.text.value.trim(); }
    /** @param {PromptCtx} ctx */
    async function submit(ctx) {
        if (!ctx.text || !ctx.decide) return;
        const feedback = ctx.text.value.trim();
        if (!feedback || ctx.decide.disabled) return;
        setSending(ctx);
        try { await postFeedback(ctx, feedback); renderSaved(ctx); setTimeout(() => close(ctx, true), SAVED_DISMISS_MS); }
        catch (e) { handleSendError(ctx, e); }
    }
    /** @param {PromptCtx} ctx */
    function setSending(ctx) {
        if (!ctx.decide || !ctx.text || !ctx.error) return;
        ctx.decide.disabled = true; ctx.decide.textContent = 'Sending…'; ctx.decide.setAttribute('aria-busy', 'true');
        ctx.text.disabled = true; ctx.error.hidden = true;
    }
    /** @param {PromptCtx} ctx @param {unknown} e */
    function handleSendError(ctx, e) {
        if (!ctx.decide || !ctx.text || !ctx.error) return;
        ctx.text.disabled = false; ctx.decide.textContent = 'Decide'; ctx.decide.removeAttribute('aria-busy');
        ctx.error.hidden = false;
        if (statusOf(e) === HTTP_CONFLICT) lockAnswered(ctx); else { ctx.error.textContent = 'Could not send — your text is kept, try again.'; ctx.text.focus(); }
    }
    /** @param {PromptCtx} ctx */
    function lockAnswered(ctx) {
        if (!ctx.text || !ctx.decide || !ctx.error) return;
        ctx.locked = true; ctx.text.readOnly = true; ctx.decide.disabled = true;
        ctx.error.textContent = 'Already answered — in another tab or on another computer. Close this and refresh the page.';
    }
    /** @param {PromptCtx} ctx */
    function renderSaved(ctx) {
        ctx.overlay.innerHTML = `<div class="prompt-card" role="dialog" aria-modal="true" aria-label="Decision saved">
            <div class="prompt-saved"><div class="prompt-check" aria-label="Saved">✓</div>
            <p class="prompt-saved-line">Saved — the agent picks this up on its next turn.</p></div>
        </div>`;
    }
    /** @param {PromptCtx} ctx @param {string} feedback */
    async function postFeedback(ctx, feedback) {
        if (!ctx.ideaId) throw new Error('prompt: postFeedback needs ideaId');
        await fetchJson(`${ideasBase(ctx.opts)}/${encodeURIComponent(ctx.ideaId)}/feedback`,
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ feedback }) });
    }
    /** @type {Window & { OpenLoopPrompt: { open: (o: PromptOpts) => Promise<boolean> } }} */ (/** @type {unknown} */ (window)).OpenLoopPrompt = { open };
})();
