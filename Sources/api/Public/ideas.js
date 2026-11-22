// /ideas.html — slot order is the server's (queueOrder), never re-sorted: [0] up next · [1] running · [2..n] ran earlier, newest first.
(function() {
    'use strict';

    const highlightInstance = new URLSearchParams(window.location.search).get('instance');
    const pollSeconds = 30; // instancePollSeconds in app.js
    const chipTitle = `Refresh now · auto-refreshes every ${pollSeconds}s`;
    const chipFailTitle = `Couldn't refresh — retrying every ${pollSeconds}s`;
    const listEl = document.getElementById('ideasList');
    const tagEl = document.getElementById('queueTag');
    const engineBtn = document.getElementById('engineBtn');
    /** @typedef {{ start: () => void, reset: () => void, fail: () => void }} ChipClock */
    /** @typedef {(el: HTMLElement, seconds: number, opts?: object) => ChipClock} ChipFactory */
    // countdown.js exposes its factory as a window global — typed once here at the seam.
    const chipFactory = /** @type {Window & { OpenLoopCountdown: ChipFactory }} */ (/** @type {unknown} */ (window)).OpenLoopCountdown;
    const chipFound = document.getElementById('refreshCountdown');
    if (!(chipFound instanceof HTMLButtonElement)) throw new Error('ideas: #refreshCountdown button missing — the countdown chip is required markup');
    const chipBtn = chipFound; // the rebinding carries the guard-narrowed type into closures (tsc resets instanceof narrowing in functions)
    /** @type {ChipClock} */ let countdown;
    const cards = {};
    const expandedIdeas = new Set();
    const payloadById = new Map();
    let painted = false;
    let queueSec, seatLine, hingeLine, pausedSec, pausedCaption, pausedCards;

    function esc(text) {
        if (typeof text !== 'string') throw new Error(`esc: expected a string, got ${typeof text}`);
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML.replace(/"/g, '&quot;');
    }

    function shortPath(path) {
        return path.split('/').pop();
    }

    function fmtDate(unixMs) {
        return new Date(unixMs).toLocaleString();
    }

    function fmtClock(unixMs) {
        return new Date(unixMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    // MARK: shape gate — the JS stand-in for assert(): violations throw into refresh()'s error state
    function assertQueueShape(data) {
        if (!Array.isArray(data.ideas) || !Array.isArray(data.paused)) {
            throw new Error('Server sent a malformed idea queue.');
        }
        if (typeof data.engine_paused !== 'boolean') {
            throw new Error('Server sent a malformed engine flag.');
        }
        assertProjectPausesShape(data.project_pauses);
        if (data.current !== undefined) assertCurrentSeat(data.current);
        data.ideas.forEach(assertIdeaShape);
        data.paused.forEach(assertIdeaShape);
    }

    // project_pauses = { [instancePath]: true } for every HELD project — absent = rotating; the map mirrors the on-disk flag.
    function assertProjectPausesShape(map) {
        if (typeof map !== 'object' || map === null || Array.isArray(map)) {
            throw new Error('Server sent a malformed project-pauses map.');
        }
        for (const v of Object.values(map)) {
            if (typeof v !== 'boolean') throw new Error('Server sent a malformed project-pauses map.');
        }
    }

    // current is optional on the wire — the encoder omits the key when idle, it never sends null
    function assertCurrentSeat(seat) {
        if (typeof seat !== 'object' || seat === null) {
            throw new Error('Server sent a malformed current seat.');
        }
        assertIdeaShape(seat);
        if (seat.state !== 'running') {
            throw new Error('Server sent a current idea that is not running.');
        }
    }

    const REQUIRED_IDEA_FIELDS = [
        ['id', 'string'], ['text', 'string'], ['workflow_id', 'string'], ['instance_id', 'string'],
        ['state', 'string'], ['created_at', 'number'], ['steps', 'number']
    ];

    /** @param {*} idea */
    function assertIdeaShape(idea) {
        if (typeof idea !== 'object' || idea === null) throw new Error('Server sent a malformed idea.');
        for (const [key, kind] of REQUIRED_IDEA_FIELDS) {
            if (typeof idea[key] !== kind) throw new Error(`Server idea field \`${key}\` is missing or not a ${kind}.`);
        }
        assertState(idea.state);
        assertSubtasksShape(idea);
        if (idea.steps < subtasksOf(idea).length) throw new Error('Server idea `steps` contradicts its subtask window.');
    }

    // each window entry = { id, task, result?, output? } — id is the micro-task's stable pairing key, result its own verdict (absent until its turn lands), output its minimized note.
    function assertSubtasksShape(idea) {
        for (const step of subtasksOf(idea)) {
            if (typeof step !== 'object' || step === null || typeof step.id !== 'string' || typeof step.task !== 'string') {
                throw new Error('Server sent a malformed micro-task.');
            }
            if (step.result !== undefined && step.result !== 'ok' && step.result !== 'failed') {
                throw new Error(`Unknown micro-task result: ${step.result}`);
            }
            if (step.output !== undefined && typeof step.output !== 'string') {
                throw new Error('Server sent a malformed micro-task output.');
            }
        }
    }

    function splitLanes(data) {
        return {
            head: data.ideas[0],
            current: data.current,
            tail: data.ideas.slice(1).reverse(),
            paused: data.paused
        };
    }

    // MARK: card paint — every lane maps explicitly; Record<Lane,…> flags a gap at check time, assertLane at run time
    /** @typedef {'next'|'current'|'paused'|'rot'} Lane */

    /** @type {Record<Lane, string>} */
    const LANE_CLASSES = {
        next: 'idea-card idea-card--next',
        current: 'idea-card idea-card--current',
        paused: 'idea-card idea-card--paused',
        rot: 'idea-card'
    };
    /** @type {Record<Lane, string>} */
    const LANE_BADGES = {
        next: '<span class="idea-slot-badge idea-slot-badge--next">UP NEXT</span>',
        current: '<span class="idea-slot-badge idea-slot-badge--running"><span class="status-dot online"></span>RUNNING</span>',
        paused: '<span class="idea-slot-badge idea-slot-badge--paused">⏸ PAUSED</span>',
        rot: ''
    };

    /** @param {string} lane */
    function assertLane(lane) {
        if (!Object.hasOwn(LANE_CLASSES, lane) || !Object.hasOwn(LANE_BADGES, lane)) {
            throw new Error(`Unknown or unmapped idea lane: ${lane}`);
        }
    }

    /** @param {Lane} lane */
    function laneClass(lane) {
        assertLane(lane);
        return LANE_CLASSES[lane];
    }

    /** @param {Lane} lane */
    function badgeHtml(lane) {
        assertLane(lane);
        return LANE_BADGES[lane];
    }

    // workflow_name is optional on the wire — the id is its sanctioned display fallback
    function wfChipHtml(idea) {
        const wf = idea.workflow_name || idea.workflow_id;
        return `<span class="idea-card-wf" title="workflow: ${esc(idea.workflow_id)}">${esc(wf)}</span>`;
    }

    // MARK: project hold — the per-project lever's client read (dim + chip; the idea STAYS in the server's rotation order)
    function heldChipHtml(idea) {
        if (idea.held !== true) return '';
        return `<span class="idea-slot-badge idea-slot-badge--held" title="This project's ideas are held — no new turns for them until resumed on the home page; other projects keep rotating.">⏸ HELD</span>`;
    }

    function projectChipHtml(idea) {
        return `<span class="idea-card-project" title="${esc(idea.instance_id)}">${esc(shortPath(idea.instance_id))}</span>`;
    }

    function dateChipHtml(idea, lane) {
        if (lane === 'current' && idea.last_executed_at) {
            return `<span class="idea-card-date" title="the executor's claim time">since ${esc(fmtClock(idea.last_executed_at))}</span>`;
        }
        const ran = idea.last_executed_at;
        const when = ran ? `ran ${fmtDate(ran)}` : `added ${fmtDate(idea.created_at)}`;
        const title = ran ? ` title="added ${esc(fmtDate(idea.created_at))}"` : '';
        return `<span class="idea-card-date"${title}>${esc(when)}</span>`;
    }

    // the date slot's three residents always repaint as one unit (the lever must survive the trail toggle)
    function dateSlotHtml(idea, lane) {
        return dateChipHtml(idea, lane) + trailToggleHtml(idea) + stateBtnHtml(idea);
    }

    // MARK: subtask strip — the wire's last element is the newest micro-task

    // the wire omits the key when an idea has no subtasks — nil ⟺ empty (IdeaHandler.swift)
    function subtasksOf(idea) {
        const list = idea.mini_subtasks ?? [];
        if (!Array.isArray(list)) throw new Error('Server sent a malformed subtask list.');
        return list;
    }

    function taskOf(step) {
        return step.task;
    }

    // the micro-task is the unit of work — its own result is the only failure verdict
    function failedStep(step) {
        return step.result === 'failed';
    }

    function stripHtml(idea, lane) {
        const steps = subtasksOf(idea);
        if (!steps.length) return lane === 'current' ? decidingStripHtml() : '';
        return latestStripHtml(steps[steps.length - 1], lane === 'current');
    }

    function decidingStripHtml() {
        return `<div class="idea-step-strip idea-step-strip--deciding">
            <span class="idea-step-strip-label">First step</span>
            <span class="idea-step-strip-body">asking the agent for the smallest first move…</span>
        </div>`;
    }

    // the run's minimized note — what the workflow left done or undone, written after the run
    function outcomeHtml(step, cls) {
        return step.output ? `<span class="${cls}">${esc(step.output)}</span>` : '';
    }

    function latestStripHtml(latest, live) {
        const failed = failedStep(latest);
        const skin = live ? ' idea-step-strip--executing' : (failed ? ' idea-step-strip--failed' : '');
        const role = live ? ' role="status"' : ''; // stale cards must not announce
        return `<div class="idea-step-strip${skin}"${role}>
            <span class="idea-step-strip-label">${live ? 'Latest step' : 'Last step'}${failed ? ' ✗' : ''}</span>
            <span class="idea-step-strip-body">“${esc(taskOf(latest))}”</span>
            ${outcomeHtml(latest, 'idea-step-outcome')}
        </div>`;
    }

    // MARK: trail — newest first, numbered from the first ever; the toggle counts the FULL history (idea.steps), never the wire's window
    function hiddenSteps(idea) {
        return idea.steps - 1;
    }

    function hasSubtasks(idea) {
        return subtasksOf(idea).length > 0;
    }

    function trailRowsHtml(idea) {
        const windowSteps = subtasksOf(idea);
        const totalSteps = idea.steps; // row i is the (i+1)-newest step ever — its number counts down from here
        return windowSteps.slice().reverse().map((step, i) => {
            const failed = failedStep(step);
            const cls = failed ? ' idea-trail-row--failed' : '';
            const mark = failed ? '<span class="idea-trail-failed-mark" title="this micro-task failed">✗</span>' : '';
            const outcome = outcomeHtml(step, 'idea-trail-outcome');
            return `<div class="idea-trail-row${cls}"><span class="idea-trail-idx">#${totalSteps - i}</span><span class="idea-trail-text">${mark}${esc(taskOf(step))}${outcome}</span></div>`;
        }).join('') + trailCaptionHtml(windowSteps.length, totalSteps);
    }

    function trailCaptionHtml(shown, total) {
        return shown < total ? `<div class="idea-trail-caption">showing latest ${shown} of ${total}</div>` : '';
    }

    function trailToggleHtml(idea) {
        if (!hasSubtasks(idea)) return '';
        const n = hiddenSteps(idea);
        const open = expandedIdeas.has(idea.id);
        return `<button type="button" class="idea-steps-toggle" aria-expanded="${open}" aria-controls="trail-${esc(idea.id)}">
            <span>${n} more ▾</span><svg class="chev" width="8" height="5" viewBox="0 0 8 5" fill="none" aria-hidden="true"><path d="M1 1l3 3 3-3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
        </button>`;
    }

    function trailHtml(idea) {
        if (!hasSubtasks(idea)) return '';
        const open = expandedIdeas.has(idea.id);
        return `<div class="idea-trail" id="trail-${esc(idea.id)}" role="region" aria-label="Subtask history" ${open ? '' : 'hidden'}>${trailRowsHtml(idea)}</div>`;
    }

    function cardFor(idea) {
        if (!cards[idea.id]) {
            const node = document.createElement('div');
            node.dataset.ideaId = idea.id;
            if (highlightInstance && idea.instance_id === highlightInstance) node.dataset.highlight = '1';
            node.innerHTML = `<div class="idea-card-text">${esc(idea.text)}</div>
                <div class="idea-strip-slot"></div>
                <div class="idea-card-meta"><span class="idea-card-meta-left"></span><span class="idea-card-date-slot"></span></div>
                <div class="idea-trail-slot"></div>`;
            cards[idea.id] = node;
        }
        return cards[idea.id];
    }

    // MARK: pause / resume
    /** Mirrors shared.Model's IdeaState — a new case must be entered in BOTH records before it earns a lever. @typedef {'idle'|'running'|'paused'} IdeaStateWire */

    /** @type {Record<IdeaStateWire, 'pause'|'resume'>} */
    const STATE_ACTIONS = { idle: 'pause', running: 'pause', paused: 'resume' };

    /** @type {Record<IdeaStateWire, string>} */
    const STATE_PAUSE_NOTES = { idle: 'out of the rotation', running: 'the current turn finishes first', paused: '' };

    function assertState(state) {
        if (!Object.hasOwn(STATE_ACTIONS, state) || !Object.hasOwn(STATE_PAUSE_NOTES, state)) {
            throw new Error(`Unknown idea state: ${state}`);
        }
    }

    function stateBtnHtml(idea) {
        assertState(idea.state);
        const attrs = `class="idea-state-btn" data-instance="${esc(idea.instance_id)}" data-id="${esc(idea.id)}"`;
        if (STATE_ACTIONS[idea.state] === 'resume') {
            return `<button type="button" ${attrs} data-action="resume" title="Back into the rotation">▶</button>`;
        }
        return `<button type="button" ${attrs} data-action="pause" title="Pause — ${STATE_PAUSE_NOTES[idea.state]}">⏸</button>`;
    }

    /** @param {HTMLButtonElement} btn */
    async function toggleIdeaState(btn) {
        btn.disabled = true;
        chipBusy(true);
        const url = `/api/instances/${encodeURIComponent(btn.dataset.instance)}/ideas/${encodeURIComponent(btn.dataset.id)}/${btn.dataset.action}`;
        await postAndRepaint(url, `${btn.dataset.action} this idea`, refresh);
        btn.disabled = false;
        chipBusy(false);
    }

    /** @param {boolean} busy */
    function chipBusy(busy) { chipBtn.disabled = busy; }

    /** POST + repaint + alert — a rejected fetch must never wedge a control disabled; the caller re-enables only AFTER the repaint lands. */
    async function postAndRepaint(url, verb, repaint) {
        try {
            const response = await fetch(url, { method: 'POST' });
            if (!response.ok) throw new Error(await serverReason(response));
            await repaint(); // a fast second click must not read a stale aria-pressed
        } catch (e) {
            alert(`Couldn't ${verb} — ${e.message}. Nothing changed.`);
        }
    }

    // statusText is empty over HTTP/2 — carry the server's own "reason" when it sends one
    async function serverReason(response) {
        try { const body = await response.json(); if (body && body.reason) return body.reason; } catch { /* non-JSON body */ }
        return `Server responded ${response.status}`;
    }

    // MARK: engine pause — the machine-level lever, distinct from each idea's own
    // TODO: one chip anatomy + vocabulary on both surfaces (SVG glyphs, data-engine-state, paused banner + HELD lane) — Tanya's UX spec, _reports/from-tanya-donska-uix-designer-38.md.
    function paintEngine(data) {
        if (!engineBtn) return;
        engineBtn.hidden = false;
        engineBtn.setAttribute('aria-pressed', String(data.engine_paused));
        // paused with a live claim = "finishing": the turn in flight runs to its end (can be hours)
        engineBtn.textContent = data.engine_paused
            ? (data.current ? '▶ resume · finishing current turn…' : '▶ resume · paused')
            : '⏸ pause engine';
        engineBtn.title = data.engine_paused
            ? 'Engine paused on this machine — no new turns start. Click to resume.'
            : 'Pause the engine on this machine — no new turns start; a turn already running finishes first.';
    }

    async function toggleEngine() {
        if (engineBtn.disabled) return;
        engineBtn.disabled = true;
        chipBusy(true);
        const action = engineBtn.getAttribute('aria-pressed') === 'true' ? 'resume' : 'pause';
        await postAndRepaint(`/api/ideas/engine/${action}`, `${action} the engine`, refresh);
        engineBtn.disabled = false;
        chipBusy(false);
    }

    // MARK: stillness — an unchanged string never re-injects (a re-injected strip re-runs strip-in)
    const paintedHtml = new WeakMap();
    function paintSlot(slot, html) {
        if (paintedHtml.get(slot) === html) return;
        slot.innerHTML = html;
        paintedHtml.set(slot, html);
    }

    function paintedCard(idea, lane) {
        const card = cardFor(idea);
        card.className = laneClass(lane);
        card.classList.toggle('idea-card--held', idea.held === true);
        paintSlot(card.querySelector('.idea-strip-slot'), stripHtml(idea, lane));
        paintSlot(card.querySelector('.idea-card-meta-left'), badgeHtml(lane) + heldChipHtml(idea) + wfChipHtml(idea) + projectChipHtml(idea));
        paintSlot(card.querySelector('.idea-card-date-slot'), dateSlotHtml(idea, lane));
        paintSlot(card.querySelector('.idea-trail-slot'), trailHtml(idea));
        const prevLane = card.dataset.lane;
        if (lane === 'current' && prevLane && prevLane !== lane) card.classList.add('beacon');
        card.dataset.lane = lane;
        return card;
    }

    /** @param {HTMLButtonElement} btn */
    function toggleTrail(btn) {
        const card = btn.closest('.idea-card');
        if (!(card instanceof HTMLElement)) return;
        const id = card.dataset.ideaId;
        if (expandedIdeas.has(id)) expandedIdeas.delete(id);
        else expandedIdeas.add(id);
        repaintTrail(card, id);
    }

    /** @param {HTMLElement} card @returns {Lane} */
    function laneOf(card) {
        const lane = card.dataset.lane;
        if (lane === undefined) throw new Error('A painted card must carry its lane.');
        assertLane(lane);
        return /** @type {Lane} */ (lane);
    }

    /** @param {HTMLElement} card @param {string} id */
    function repaintTrail(card, id) {
        const idea = payloadById.get(id);
        if (idea === undefined) throw new Error(`No cached payload for idea \`${id}\` — the trail cannot repaint.`);
        paintSlot(card.querySelector('.idea-card-date-slot'), dateSlotHtml(idea, laneOf(card)));
        paintSlot(card.querySelector('.idea-trail-slot'), trailHtml(idea));
    }

    // MARK: column skeleton
    function el(tag, cls = '', text) {
        const node = document.createElement(tag);
        node.className = cls;
        if (text) node.textContent = text;
        return node;
    }

    function buildSkeleton() {
        listEl.replaceChildren();
        queueSec = el('div');
        seatLine = el('div', 'idea-seat-idle', '⏳ Between ideas — the next tick (~60 s) claims the least-recently-touched.');
        seatLine.setAttribute('role', 'status');
        hingeLine = el('div', 'idea-lane-caption', '── ran earlier · newest first ──');
        buildPausedSection();
        listEl.append(queueSec, pausedSec, el('p', 'ideas-stage2', 'One idea at a time · round-robin · least-recently-touched first — the runner works while you don’t.'));
    }

    function buildPausedSection() {
        pausedSec = el('div', 'idea-paused-divider');
        pausedSec.hidden = true;
        pausedCaption = el('div', 'idea-lane-caption');
        pausedCards = el('div', 'idea-paused-cards');
        pausedSec.append(pausedCaption, pausedCards);
    }

    function paintQueue(lanes) {
        queueSec.replaceChildren();
        if (!lanes.head && !lanes.current) queueSec.append(el('div', 'idea-none-queued', `Nothing queued — ${lanes.paused.length} paused below.`));
        if (lanes.head) queueSec.append(paintedCard(lanes.head, 'next'));
        if (lanes.head || lanes.current) queueSec.append(lanes.current ? paintedCard(lanes.current, 'current') : seatLine);
        if (lanes.tail.length) queueSec.append(hingeLine);
        lanes.tail.forEach(i => queueSec.append(paintedCard(i, 'rot')));
    }

    function paintPaused(lanes) {
        pausedSec.hidden = !lanes.paused.length;
        if (pausedSec.hidden) return;
        pausedCaption.textContent = `── paused · out of the rotation (${lanes.paused.length}) ──`;
        pausedCards.replaceChildren();
        lanes.paused.forEach(i => pausedCards.append(paintedCard(i, 'paused')));
    }

    function updateTag(data) {
        tagEl.title = 'Failures counted in the visible window (each idea’s latest 3 steps).';
        const parts = [`${data.ideas.length} queued`];
        if (data.current) parts.push('1 running'); // one idea at a time — any machine's executor claim
        // the wire carries only each idea's last ≤3 micro-tasks — this counts the failures in view
        const failed = [...data.ideas, ...data.paused, ...(data.current ? [data.current] : [])]
            .reduce((sum, idea) => sum + subtasksOf(idea).filter(failedStep).length, 0);
        if (failed) parts.push(`${failed} failed step${failed === 1 ? '' : 's'}`);
        if (data.paused.length) parts.push(`${data.paused.length} paused`);
        tagEl.textContent = parts.join(' · ');
    }

    function cachePayloads(data) {
        payloadById.clear();
        for (const idea of data.ideas) payloadById.set(idea.id, idea);
        for (const idea of data.paused) payloadById.set(idea.id, idea);
        if (data.current) payloadById.set(data.current.id, data.current);
    }

    function paint(data) {
        markHeld(data);
        const lanes = splitLanes(data);
        updateTag(data);
        paintEngine(data);
        cachePayloads(data);
        if (!lanes.head && !lanes.current && !lanes.paused.length) return renderEmptyTotal();
        if (!painted) buildSkeleton();
        paintQueue(lanes);
        paintPaused(lanes);
        painted = true;
    }

    // project_pauses rides the poll; paintedCard reads idea.held — one stamp per paint, every lane included
    function markHeld(data) {
        const held = data.project_pauses;
        for (const idea of data.ideas) idea.held = held[idea.instance_id] === true;
        for (const idea of data.paused) idea.held = held[idea.instance_id] === true;
        if (data.current) data.current.held = held[data.current.instance_id] === true;
    }

    function renderEmptyTotal() {
        listEl.innerHTML = emptyStateHtml();
        painted = false;
    }

    // MARK: states
    function emptyStateHtml() {
        return `<div class="ideas-empty">
            <div class="ideas-empty-icon">💡</div>
            <div class="ideas-empty-title">No ideas in the queue</div>
            <div class="ideas-empty-body">Type a raw idea in any project's cell on the home page — it joins this machine-wide queue, and the runner tends it one small step at a time, round-robin. The runner sleeps when the queue is empty — it never idles anxiously.</div>
            <div class="ideas-empty-cadence">Auto-refreshes every ${pollSeconds} seconds — no need to reload.</div>
            <div class="empty-hint">Ideas live in <code>/.openloop/ideas/</code></div>
            <a class="ideas-empty-btn" href="/">← Back to home page</a>
        </div>`;
    }

    function errorStateHtml(message) {
        return `<div class="ideas-error">${esc(message)}
            <div class="ideas-error-retry">Retrying every ${pollSeconds} seconds.</div>
            <div><a class="ideas-back-btn ideas-empty-btn" href="/">← Back to home page</a></div>
        </div>`;
    }

    // MARK: fetch + poll
    async function fetchQueue() {
        const fetchTimeoutMs = 5000; // a hung request must reach the chip's failure state, not hold it at "0s" forever
        const response = await fetch('/api/ideas', { signal: AbortSignal.timeout(fetchTimeoutMs) });
        if (!response.ok) throw new Error(await serverReason(response));
        return response.json();
    }

    async function refresh() {
        try {
            const data = await fetchQueue();
            assertQueueShape(data);
            paint(data);
            countdown.reset();
        } catch (err) {
            countdown.fail();
            paintError(err);
        }
    }

    // a dead poll keeps the last good paint — only a never-painted page shows the error state; the instanceof guard keeps a non-Error throw from crashing catch
    /** @param {unknown} err */
    function paintError(err) {
        if (painted || !listEl) return;
        listEl.innerHTML = errorStateHtml(err instanceof Error ? err.message : String(err));
    }

    /** @param {HTMLButtonElement} chip @returns {HTMLElement} */
    function chipDigits(chip) {
        const el = chip.querySelector('.countdown-chip-digits');
        if (!(el instanceof HTMLElement)) throw new Error('ideas: .countdown-chip-digits missing — the countdown chip is required markup');
        return el;
    }

    /** @param {HTMLButtonElement} chip */
    function makeCountdown(chip) {
        const cd = chipFactory(chip, pollSeconds, {
            digits: chipDigits(chip), onZero: refresh, title: chipTitle, failTitle: chipFailTitle
        });
        cd.start();
        chip.addEventListener('click', manualRefresh);
        return cd;
    }

    async function manualRefresh() {
        chipBtn.disabled = true;
        await refresh();
        chipBtn.disabled = false;
    }

    function startPolling() {
        countdown = makeCountdown(chipBtn);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
        if (engineBtn) engineBtn.addEventListener('click', toggleEngine);
        if (!listEl) return; // a page without the list has nothing left to wire
        listEl.addEventListener('click', e => {
            const hit = e.target instanceof Element ? e.target : null;
            const stateBtn = hit?.closest('.idea-state-btn');
            if (stateBtn instanceof HTMLButtonElement) { toggleIdeaState(stateBtn); return; }
            const btn = hit?.closest('.idea-steps-toggle');
            if (btn instanceof HTMLButtonElement) toggleTrail(btn);
        });
    }

    // MARK: sanity checks — flip ISOLATED_RUN to true to run in DevTools (app.js convention)
    const ISOLATED_RUN = false;

    /**
     * The client-side mirror of IdeaHandler.swift's IdeaInfo — the encoder omits nil optionals,
     * so a key is never present-and-null; `steps` is the FULL subtask count, `mini_subtasks` the last ≤3.
     * @typedef {object} FixtureIdea
     * @property {string} id
     * @property {string} text
     * @property {string} workflow_id
     * @property {string} [workflow_name]
     * @property {number} created_at
     * @property {string} instance_id
     * @property {IdeaStateWire} state
     * @property {number} [last_executed_at]
     * @property {number} steps
     * @property {{ id: string, task: string, result?: 'ok'|'failed', output?: string }[]} [mini_subtasks] — the window's micro-tasks, oldest first; `id` is the pairing key, `result` is absent until that micro-task's turn lands, `output` is its minimized note (absent until the post-run pass lands)
     */

    /** @returns {{ ideas: FixtureIdea[], paused: FixtureIdea[], current?: FixtureIdea, engine_paused: boolean, project_pauses: Record<string, boolean> }} */
    function sanityFixture() {
        return {
            ideas: [
                { id: 'a', text: '<img src=x onerror=alert(1)>', workflow_id: 'w', created_at: 100, instance_id: '/proj/x', state: 'idle', steps: 0 },
                { id: 'c', text: 'did c', workflow_id: 'w', created_at: 300, last_executed_at: 400, instance_id: '/proj/y', state: 'idle',
                  steps: 12, mini_subtasks: [{ id: 'm1', task: 'one', result: 'ok' }, { id: 'm2', task: 'two' }, { id: 'm3', task: 'three', result: 'failed' }] },
                { id: 'b', text: 'did b', workflow_id: 'w', created_at: 200, last_executed_at: 500, instance_id: '/proj/y', state: 'idle', steps: 0 }
            ],
            paused: [{ id: 'p', text: 'park', workflow_id: 'w', created_at: 50, state: 'paused', instance_id: '/proj/x',
                       steps: 2, mini_subtasks: [{ id: 'p1', task: 'paused one' }, { id: 'p2', task: 'paused two' }] }],
            engine_paused: false,
            project_pauses: {}
        };
    }

    // /proj/x held — ideas 'a' and 'p' dim; /proj/y keeps rotating
    function sanityHeldFixture() {
        const f = sanityFixture();
        f.project_pauses = { '/proj/x': true };
        return f;
    }

    function sanityRunningFixture() {
        const claimedAtMs = 1700000000000;
        const f = sanityFixture();
        f.current = { ...f.ideas[0], state: 'running', last_executed_at: claimedAtMs, steps: 3,
                      mini_subtasks: [{ id: 'r1', task: 'step one' }, { id: 'r2', task: 'step two', result: 'ok' }, { id: 'r3', task: 'Wire the toggle' }] };
        return f;
    }

    function mustThrow(label, fn) {
        try { fn(); } catch { return; }
        console.assert(false, `gate: ${label}`);
    }

    function checkWireGate() {
        assertQueueShape(sanityFixture());
        assertQueueShape(sanityRunningFixture());
        const ideas = sanityFixture().ideas;
        mustThrow('a null current seat — the wire omits the key, never null', () => assertQueueShape({ ...sanityFixture(), current: null }));
        mustThrow('an unknown state — no silent parking', () => assertQueueShape({ ...sanityFixture(), ideas: ideas.map(i => ({ ...i, state: 'archived' })) }));
        mustThrow('a steps count smaller than its window', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[1], steps: 1 }] }));
        mustThrow('a missing required key', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[0], steps: undefined }] }));
        mustThrow('a missing engine flag', () => { const f = sanityFixture(); delete f.engine_paused; assertQueueShape(f); });
        mustThrow('a non-boolean engine flag', () => assertQueueShape({ ...sanityFixture(), engine_paused: 'yes' }));
        mustThrow('a missing project-pauses map', () => { const f = sanityFixture(); delete f.project_pauses; assertQueueShape(f); });
        mustThrow('a null project-pauses map', () => assertQueueShape({ ...sanityFixture(), project_pauses: null }));
        mustThrow('an array-shaped project-pauses map', () => assertQueueShape({ ...sanityFixture(), project_pauses: [] }));
        mustThrow('a non-boolean value in the project-pauses map', () => assertQueueShape({ ...sanityFixture(), project_pauses: { '/p': 'yes' } }));
        mustThrow('an unknown micro-task result', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[0], steps: 1, mini_subtasks: [{ id: 'x', task: 'a', result: 'meh' }] }] }));
        mustThrow('a bare-string micro-task (the pre-id shape)', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[0], steps: 1, mini_subtasks: ['bare'] }] }));
        mustThrow('a micro-task without its id', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[0], steps: 1, mini_subtasks: [{ task: 'a' }] }] }));
        mustThrow('a micro-task without its task text', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[0], steps: 1, mini_subtasks: [{ id: 'x', result: 'ok' }] }] }));
        assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[0], steps: 2, mini_subtasks: [{ id: 'x', task: 'in flight' }, { id: 'y', task: 'done', result: 'ok' }] }] });
        assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[0], steps: 1, mini_subtasks: [{ id: 'x', task: 'a', result: 'ok', output: 'all done' }] }] });
        mustThrow('a non-string micro-task output', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[0], steps: 1, mini_subtasks: [{ id: 'x', task: 'a', result: 'ok', output: 42 }] }] }));
        console.log('OK: checkWireGate');
    }

    // A failed micro-task paints red on ITS strip and ITS trail row — the idea itself never does.
    function checkFailedStepPaint() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const base = { ...sanityFixture().ideas[1], id: 'doomed', steps: 2,
                       mini_subtasks: [{ id: 'f1', task: 'did fine', result: 'ok' }, { id: 'f2', task: 'the step that died', result: 'failed' }] };
        const card = paintedCard(base, 'rot');
        host.append(card);
        const strip = card.querySelector('.idea-step-strip');
        console.assert(strip.classList.contains('idea-step-strip--failed'), 'verdict: the failed newest micro-task paints its strip red');
        console.assert(strip.textContent.includes('✗') && strip.textContent.includes('the step that died'),
            'verdict: the strip marks and names the failed micro-task');
        expandedIdeas.add('doomed');
        paintedCard(base, 'rot');
        const rows = Array.from(card.querySelectorAll('.idea-trail-row'));
        console.assert(rows.length === 2 && rows[0].classList.contains('idea-trail-row--failed') && rows[0].textContent.includes('✗'),
            'verdict: the failed micro-task paints its OWN trail row red');
        console.assert(rows.length === 2 && !rows[1].classList.contains('idea-trail-row--failed'),
            'verdict: a healthy micro-task in the same window stays neutral');
        expandedIdeas.delete('doomed');
        const xss = { ...base, id: 'xss-step', mini_subtasks: [{ id: 'x1', task: '<img src=x onerror=alert(1)>', result: 'failed' }] };
        const xssCard = paintedCard(xss, 'rot');
        host.append(xssCard);
        console.assert(!xssCard.querySelector('.idea-step-strip img'), 'verdict: raw micro-task text never reaches the DOM');
        const healthy = paintedCard({ ...sanityFixture().ideas[0], id: 'healthy-step', mini_subtasks: [{ id: 'h1', task: 'fine', result: 'ok' }] }, 'next');
        host.append(healthy);
        console.assert(!healthy.querySelector('.idea-step-strip--failed'), 'verdict: an ok micro-task paints nothing red');
        const inFlight = paintedCard({ ...sanityFixture().ideas[0], id: 'in-flight-step', mini_subtasks: [{ id: 'i1', task: 'running now' }] }, 'next');
        host.append(inFlight);
        console.assert(!inFlight.querySelector('.idea-step-strip--failed'), 'verdict: an in-flight micro-task paints nothing red');
        console.assert(!card.querySelector('.idea-error') && !xssCard.querySelector('.idea-error'),
            'verdict: no idea-level error block exists any more');
        host.remove();
        console.log('OK: checkFailedStepPaint');
    }

    // The minimized note paints on the strip and its own trail row; an entry without one paints nothing extra.
    function checkOutcomePaint() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const noted = { ...sanityFixture().ideas[1], id: 'noted', steps: 2,
                        mini_subtasks: [{ id: 'n1', task: 'did one', result: 'ok' },
                                        { id: 'n2', task: 'did two', result: 'ok', output: 'all done — two is wired' }] };
        const card = paintedCard(noted, 'rot');
        host.append(card);
        const strip = card.querySelector('.idea-step-outcome');
        console.assert(Boolean(strip) && strip.textContent.includes('all done'),
            'outcome: the newest step\'s note paints on the strip');
        expandedIdeas.add('noted');
        paintedCard(noted, 'rot');
        const outcomes = Array.from(card.querySelectorAll('.idea-trail-outcome'));
        console.assert(outcomes.length === 1 && outcomes[0].textContent.includes('all done'),
            'outcome: a note paints under its own trail row — and only where one exists');
        expandedIdeas.delete('noted');
        const plain = paintedCard({ ...sanityFixture().ideas[0], id: 'plain', mini_subtasks: [{ id: 'pl1', task: 'bare' }] }, 'next');
        host.append(plain);
        console.assert(!plain.querySelector('.idea-step-outcome') && !plain.querySelector('.idea-trail-outcome'),
            'outcome: an entry without a note renders no outcome line');
        host.remove();
        console.log('OK: checkOutcomePaint');
    }

    function checkLaneSplit() {
        const lanes = splitLanes(sanityFixture());
        console.assert(lanes.head.id === 'a', 'queue: [0] is the least-recently-touched (server order)');
        console.assert(lanes.tail.map(i => i.id).join(',') === 'b,c', 'queue: [2..n] newest-ran first');
        console.assert(lanes.paused.length === 1 && lanes.paused[0].id === 'p', 'queue: paused never mix into the rotation');
        const after = sanityFixture();
        after.ideas = [after.ideas[1], after.ideas[2], { ...after.ideas[0], last_executed_at: 999 }];
        console.assert(splitLanes(after).tail[0].id === 'a', 'queue: the just-finished idea lands at slot [2]');
        console.log('OK: checkLaneSplit');
    }

    function checkCardPaint() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const fixture = sanityFixture();
        const card = paintedCard(fixture.ideas[0], 'next');
        host.append(card);
        console.assert(card.className.includes('idea-card--next'), 'queue: head wears the next lane');
        console.assert(!card.querySelector('.idea-card-text img'), 'queue: raw idea text must be escaped');
        console.assert(card.querySelector('.idea-card-project').textContent === 'x', 'queue: project chip = last path component');
        console.assert(card.querySelector('.idea-card-date').textContent.startsWith('added'), 'queue: never-ran reads "added"');
        console.assert(!card.querySelector('.idea-step-strip'), 'queue: zero steps on a settled lane — no strip (no dead control)');
        const ranCard = paintedCard(fixture.ideas[1], 'rot');
        console.assert(ranCard.querySelector('.idea-card-date').textContent.startsWith('ran'), 'queue: has-run reads "ran"');
        host.remove();
        console.log('OK: checkCardPaint');
    }

    function checkBeaconOnCurrentEntry() {
        const idea = sanityFixture().ideas[0];
        const card = paintedCard(idea, 'next');
        const again = paintedCard(idea, 'current');
        console.assert(again === card, 'queue: one card element per idea id (keyed paint)');
        console.assert(card.classList.contains('beacon'), 'queue: entering slot [1] fires the one-shot beacon');
        console.log('OK: checkBeaconOnCurrentEntry');
    }

    function checkRunningPaint() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const card = paintedCard(sanityRunningFixture().current, 'current');
        host.append(card);
        const strip = card.querySelector('.idea-step-strip--executing');
        console.assert(Boolean(strip), 'running: the latest-step strip renders');
        console.assert(strip.getAttribute('role') === 'status', 'running: the arriving sentence is announced once');
        console.assert(strip.textContent.includes('“Wire the toggle”'), 'running: the newest micro-task rides verbatim, quoted');
        console.assert(card.querySelector('.idea-card-date').textContent.startsWith('since'), 'running: the live card reads "since" (the claim time)');
        const toggle = card.querySelector('.idea-steps-toggle');
        console.assert(Boolean(toggle) && toggle.textContent.includes('2 more'), 'running: the toggle counts the steps the strip does not own');
        expandedIdeas.add('a');
        paintedCard(sanityRunningFixture().current, 'current');
        const rows = Array.from(card.querySelectorAll('.idea-trail-row')).map(r => r.textContent);
        console.assert(rows.length === 3 && rows[0].includes('#3') && rows[0].includes('Wire the toggle'),
            'running: the ledger is the whole window — its head row reconciles with the strip');
        expandedIdeas.delete('a');
        const firstStep = { ...sanityRunningFixture().current, steps: 0, mini_subtasks: undefined };
        const firstCard = paintedCard(firstStep, 'current');
        console.assert(firstCard.querySelector('.idea-step-strip--deciding'), 'running: no sediment yet — the first-step ask renders');
        console.assert(firstCard.querySelector('.idea-trail') === null, 'running: no sediment — no dead trail');
        console.assert(firstCard.querySelector('.idea-steps-toggle') === null, 'running: no sediment — no dead toggle');
        host.remove();
        console.log('OK: checkRunningPaint');
    }

    function checkStateButtons() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const queued = paintedCard(sanityFixture().ideas[0], 'next');
        const pauseBtn = queued.querySelector('.idea-state-btn');
        console.assert(pauseBtn?.dataset.action === 'pause', 'btn: a queued idea offers pause');
        console.assert(pauseBtn.title.includes('out of the rotation'), 'btn: the pause title says what it does');
        const running = paintedCard(sanityRunningFixture().current, 'current');
        console.assert(running.querySelector('.idea-state-btn').title.includes('finishes first'), 'btn: pausing a running idea says the turn finishes first');
        const paused = paintedCard(sanityFixture().paused[0], 'paused');
        const resumeBtn = paused.querySelector('.idea-state-btn');
        console.assert(resumeBtn?.dataset.action === 'resume', 'btn: a paused idea offers resume');
        console.assert(resumeBtn.dataset.instance && resumeBtn.dataset.id, 'btn: the POST target rides as data');
        host.remove();
        console.log('OK: checkStateButtons');
    }

    function checkTrail() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const fixture = sanityFixture();
        const card = paintedCard(fixture.ideas[1], 'rot');
        host.append(card);
        const toggle = card.querySelector('.idea-steps-toggle');
        console.assert(Boolean(toggle), 'trail: a stepped card grows a toggle');
        console.assert(toggle.textContent.includes('11 more'), "trail: the count is the full history minus the strip's one");
        console.assert(card.querySelector('.idea-trail').hidden, 'trail: collapsed until asked');
        expandedIdeas.add('c');
        paintedCard(fixture.ideas[1], 'rot');
        console.assert(!card.querySelector('.idea-trail').hidden, 'trail: unfolds in place');
        const idxs = Array.from(card.querySelectorAll('.idea-trail-idx')).map(e => e.textContent);
        console.assert(idxs.join(',') === '#12,#11,#10', `trail: newest first, numbered from the first ever — got ${idxs.join(',')}`);
        console.assert(Boolean(card.querySelector('.idea-trail-caption')), 'trail: the capped window states its cut');
        console.assert(!paintedCard(fixture.ideas[0], 'next').querySelector('.idea-steps-toggle'), 'trail: zero steps — no dead control');
        expandedIdeas.delete('c');
        host.remove();
        console.log('OK: checkTrail');
    }

    // The project hold: matching instance_id dims + chips the card; a non-held idea never wears the chip; the paint survives a same-position poll.
    function checkHeldPaint() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const fixture = sanityHeldFixture();
        markHeld(fixture);
        const heldCard = paintedCard(fixture.ideas[0], 'next');
        host.append(heldCard);
        console.assert(heldCard.classList.contains('idea-card--held'), 'held: the card dims');
        console.assert(heldCard.querySelector('.idea-slot-badge--held')?.textContent.includes('HELD'), 'held: the chip names the state');
        console.assert(heldCard.classList.contains('idea-card--next'), 'held: the lane class survives alongside');
        const rotaCard = paintedCard(fixture.ideas[1], 'rot');
        console.assert(!rotaCard.classList.contains('idea-card--held') && !rotaCard.querySelector('.idea-slot-badge--held'),
            'held: a rotating project\'s idea never wears the hold');
        heldCard.querySelector('.idea-slot-badge--held').dataset.sentinel = 'alive';
        const again = sanityHeldFixture();
        markHeld(again);
        paintedCard(again.ideas[0], 'next');
        console.assert(heldCard.querySelector('.idea-slot-badge--held').dataset.sentinel === 'alive',
            'held: an unchanged poll keeps the chip element');
        const released = sanityFixture();
        markHeld(released);
        paintedCard(released.ideas[0], 'next');
        console.assert(!heldCard.classList.contains('idea-card--held') && !heldCard.querySelector('.idea-slot-badge--held'),
            'held: releasing the project unpaints chip and dim');
        host.remove();
        console.log('OK: checkHeldPaint');
    }

    function checkSettledLanes() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const card = paintedCard(sanityFixture().paused[0], 'paused');
        host.append(card);
        const strip = card.querySelector('.idea-step-strip');
        console.assert(Boolean(strip) && strip.textContent.includes('Last step') && strip.textContent.includes('“paused two”'),
            'settled: the newest subtask rides the strip, labeled as history');
        console.assert(!strip.hasAttribute('role') && !strip.classList.contains('idea-step-strip--executing'),
            'settled: no live-region role, no executing skin — stale cards must not announce');
        console.assert(Boolean(card.querySelector('.idea-steps-toggle')) &&
            card.querySelector('.idea-steps-toggle').textContent.includes('1 more'),
            'settled: the toggle counts the sediment the strip does not own');
        expandedIdeas.add('p');
        paintedCard(sanityFixture().paused[0], 'paused');
        const idxs = Array.from(card.querySelectorAll('.idea-trail-idx')).map(e => e.textContent);
        console.assert(idxs.join(',') === '#2,#1', `settled: the ledger is the whole window, newest first — got ${idxs.join(',')}`);
        expandedIdeas.delete('p');
        host.remove();
        console.log('OK: checkSettledLanes');
    }

    function checkSingleStepLedger() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const one = { ...sanityFixture().ideas[1], id: 'one', steps: 1, mini_subtasks: [{ id: 'o1', task: 'only' }] };
        const card = paintedCard(one, 'rot');
        host.append(card);
        console.assert(card.querySelector('.idea-steps-toggle').textContent.includes('0 more'),
            'ledger: one step ever — "0 more", the explicit zero that says complete');
        expandedIdeas.add('one');
        paintedCard(one, 'rot');
        console.assert(!card.querySelector('.idea-trail').hidden && card.querySelectorAll('.idea-trail-row').length === 1,
            'ledger: "0 more" still opens the one-row story');
        expandedIdeas.delete('one');
        host.remove();
        console.log('OK: checkSingleStepLedger');
    }

    function checkSubtaskEscaping() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const xss = { ...sanityFixture().ideas[1], id: 'xss', steps: 2, mini_subtasks: [{ id: 'e1', task: '<img src=x onerror=alert(1)>' }, { id: 'e2', task: 'ok', result: 'ok' }] };
        const card = paintedCard(xss, 'rot');
        host.append(card);
        console.assert(!card.querySelector('.idea-step-strip img'), 'esc: strip subtask text never reaches the DOM raw');
        expandedIdeas.add('xss');
        paintedCard(xss, 'rot');
        console.assert(!card.querySelector('.idea-trail img'), 'esc: trail subtask text never reaches the DOM raw');
        expandedIdeas.delete('xss');
        host.remove();
        console.log('OK: checkSubtaskEscaping');
    }

    function checkStillPoll() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const idea = sanityRunningFixture().current;
        const card = paintedCard(idea, 'current');
        host.append(card);
        card.querySelector('.idea-step-strip').dataset.sentinel = 'alive';
        card.querySelector('.idea-steps-toggle').dataset.sentinel = 'alive';
        paintedCard(idea, 'current');
        console.assert(card.querySelector('.idea-step-strip').dataset.sentinel === 'alive' &&
            card.querySelector('.idea-steps-toggle').dataset.sentinel === 'alive',
            'still: an unchanged poll never re-injects strip or toggle');
        host.remove();
        console.log('OK: checkStillPoll');
    }

    function checkDrawerSurvivesPoll() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const idea = sanityRunningFixture().current;
        const card = paintedCard(idea, 'current');
        host.append(card);
        expandedIdeas.add('a');
        const grew = { ...idea, steps: 4, mini_subtasks: [...idea.mini_subtasks, { id: 'r4', task: 'step four' }] };
        paintedCard(grew, 'current');
        console.assert(!card.querySelector('.idea-trail').hidden && card.querySelectorAll('.idea-trail-row').length === 4,
            'poll: an open drawer stays open through a changing poll');
        console.assert(card.querySelector('.idea-step-strip').textContent.includes('step four'),
            'poll: a changed newest subtask does repaint the strip');
        expandedIdeas.delete('a');
        host.remove();
        console.log('OK: checkDrawerSurvivesPoll');
    }

    function checkToggleRepaint() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const fixture = sanityFixture();
        cachePayloads(fixture);
        const card = paintedCard(fixture.paused[0], 'paused');
        host.append(card);
        toggleTrail(card.querySelector('.idea-steps-toggle'));
        console.assert(Boolean(card.querySelector('.idea-state-btn')), 'toggle: the pause/resume lever survives the trail toggle');
        console.assert(card.querySelector('.idea-steps-toggle').getAttribute('aria-expanded') === 'true',
            'toggle: the flip lands on aria-expanded');
        expandedIdeas.delete('p');
        host.remove();
        console.log('OK: checkToggleRepaint');
    }

    function checkTagCounts() {
        updateTag(sanityRunningFixture());
        console.assert(tagEl.textContent.includes('1 running'), `tag: the live claim counts as running — got ${tagEl.textContent}`);
        updateTag(sanityFixture());
        console.assert(!tagEl.textContent.includes('running'), `tag: idle — no running count — got ${tagEl.textContent}`);
        console.assert(tagEl.textContent.includes('1 failed step'), `tag: a failed micro-task counts as a failed step — got ${tagEl.textContent}`);
        console.log('OK: checkTagCounts');
    }

    function checkEnginePaint() {
        if (!engineBtn) { console.log('OK: checkEnginePaint (no button on this page)'); return; }
        paintEngine(sanityFixture());
        console.assert(!engineBtn.hidden, 'engine: the button paints visible');
        console.assert(engineBtn.textContent === '⏸ pause engine', `engine: running offers pause — got ${engineBtn.textContent}`);
        console.assert(engineBtn.getAttribute('aria-pressed') === 'false', 'engine: aria-pressed tracks the flag');
        const finishing = sanityRunningFixture();
        finishing.engine_paused = true;
        paintEngine(finishing);
        console.assert(engineBtn.textContent.includes('finishing current turn'), `engine: paused with a live claim says finishing — got ${engineBtn.textContent}`);
        console.assert(engineBtn.getAttribute('aria-pressed') === 'true', 'engine: paused sets aria-pressed');
        const parked = sanityFixture();
        parked.engine_paused = true;
        paintEngine(parked);
        console.assert(engineBtn.textContent.includes('paused') && !engineBtn.textContent.includes('finishing'),
            `engine: paused with no claim says paused — got ${engineBtn.textContent}`);
        console.log('OK: checkEnginePaint');
    }

    // drives a countdown's interval by hand — the check never waits wall-clock seconds
    /** @returns {{ tick: (n: number) => void, restore: () => void }} */
    function captureTicker() {
        const real = window.setInterval;
        let tickFn = /** @type {() => void} */ (() => {});
        window.setInterval = fn => { tickFn = /** @type {() => void} */ (fn); return 0; };
        return { tick: n => { for (let i = 0; i < n; i += 1) tickFn(); }, restore: () => { window.setInterval = real; } };
    }

    /** @param {Element | null} candidate @param {string} what @returns {HTMLElement} */
    function need(candidate, what) { if (!(candidate instanceof HTMLElement)) throw new Error('ideas sanity: missing ' + what); return candidate; }

    async function checkCountdownWiring() {
        const realFetch = window.fetch, liveCountdown = countdown;
        let calls = 0;
        window.fetch = /** @type {typeof fetch} */ (/** @type {unknown} */ (() => {
            calls += 1;
            return Promise.resolve({ ok: true, json: () => Promise.resolve(sanityFixture()) });
        }));
        const host = document.createElement('div');
        host.innerHTML = chipBtn.outerHTML; // the real chip anatomy, off the live DOM
        document.body.append(host);
        const chip = need(host.firstElementChild, 'chip'), digits = need(chip.querySelector('.countdown-chip-digits'), 'digits');
        const timer = captureTicker();
        try {
            countdown = chipFactory(chip, pollSeconds, { digits, onZero: refresh });
            countdown.start();
            timer.tick(pollSeconds);
            console.assert(calls === 1, `wiring: one period fires exactly one fetch — got ${calls}`);
            await new Promise(resolve => setTimeout(resolve, 0)); // let refresh()'s microtasks land
            console.assert(digits.textContent === `${pollSeconds}s` && !chip.classList.contains('is-failed'),
                `wiring: a good poll repaints the full period — got ${digits.textContent}`);
        } finally {
            countdown = liveCountdown;
            timer.restore();
            window.fetch = realFetch;
            host.remove();
        }
        console.log('OK: checkCountdownWiring');
    }

    // A rejected fetch must never leave a lever disabled — stub fetch+alert, click, check.
    async function checkToggleResets() {
        const realFetch = window.fetch, realAlert = window.alert;
        let alerts = 0;
        window.fetch = () => Promise.reject(new Error('network down'));
        window.alert = () => { alerts += 1; };
        try {
            const ideaBtn = document.createElement('button');
            ideaBtn.dataset.instance = '/proj/x';
            ideaBtn.dataset.id = 'a';
            ideaBtn.dataset.action = 'pause';
            await toggleIdeaState(ideaBtn);
            console.assert(!ideaBtn.disabled, 'toggle: a rejected per-idea POST re-enables the lever');
            if (engineBtn) {
                engineBtn.disabled = false;
                await toggleEngine();
                console.assert(!engineBtn.disabled, 'engine: a rejected engine POST re-enables the lever');
            }
            console.assert(alerts === (engineBtn ? 2 : 1), `toggle: each failure asks for attention — got ${alerts}`);
        } finally {
            window.fetch = realFetch;
            window.alert = realAlert;
        }
        console.log('OK: checkToggleResets');
    }

    async function runSanityChecks() {
        checkWireGate();
        checkFailedStepPaint();
        checkOutcomePaint();
        checkLaneSplit();
        checkCardPaint();
        checkBeaconOnCurrentEntry();
        checkRunningPaint();
        checkStateButtons();
        checkHeldPaint();
        checkTrail();
        checkSettledLanes();
        checkSingleStepLedger();
        checkSubtaskEscaping();
        checkStillPoll();
        checkDrawerSurvivesPoll();
        checkToggleRepaint();
        checkTagCounts();
        checkEnginePaint();
        await checkCountdownWiring();
        await checkToggleResets();
        console.log('All ideas-queue sanity checks passed.');
    }

    startPolling(); // wire the clock before the first poll — countdown must never be read null
    refresh();
    if (ISOLATED_RUN) runSanityChecks(); // after wiring — the suite must see the live clock
})();
