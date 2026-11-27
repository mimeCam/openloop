(function() {
    'use strict';

    const highlightInstance = new URLSearchParams(window.location.search).get('instance');
    const pollSeconds = 30; // instancePollSeconds in app.js
    const IDEAS_LABEL = 'Ideas';
    const KIT_PILL_HEIGHT = '32px';
    const KIT_PILL_RADIUS = '999px';
    const KIT_PILL_PHONE_FLOOR = 44; // idealever.css's ≤768px hit-area floor
    const chipTitle = `Refresh now · auto-refreshes every ${pollSeconds}s`;
    const chipFailTitle = `Couldn't refresh — retrying every ${pollSeconds}s`;
    const listEl = document.getElementById('ideasList');
    if (!(listEl instanceof HTMLElement)) throw new Error('ideas: #ideasList missing — the queue list is required markup');
    const tagEl = document.getElementById('queueTag');
    if (!(tagEl instanceof HTMLElement)) throw new Error('ideas: #queueTag missing — the queue tag is required markup');
    /** @typedef {{ start: () => void, reset: () => void, fail: () => void }} ChipClock */
    /** @typedef {(el: HTMLElement, seconds: number, opts?: object) => ChipClock} ChipFactory */
    const chipFactory = /** @type {Window & { OpenLoopCountdown: ChipFactory }} */ (/** @type {unknown} */ (window)).OpenLoopCountdown;
    /** @typedef {{ life: () => number, ping: (el: Element) => void }} OpenLoopBeaconGlobal */
    const beacon = /** @type {Window & { OpenLoopBeacon: OpenLoopBeaconGlobal }} */ (/** @type {unknown} */ (window)).OpenLoopBeacon;
    /** @typedef {{ html: (o: object) => string, mount: (el: HTMLElement, o: object) => { update: (s: object) => void, button: HTMLButtonElement }, nextAction: (btn: HTMLButtonElement) => string, alertText: (action: string, scope: string, reason: string) => string }} IdeaLeverGlobal */
    const ideaLever = /** @type {Window & { OpenLoopIdeaLever: IdeaLeverGlobal }} */ (/** @type {unknown} */ (window)).OpenLoopIdeaLever;
    if (!ideaLever) throw new Error('ideas: idealever.js failed to load — the levers are required wiring, not an optional skin');
    /** @typedef {{ html: (o: object) => string }} PlaceholderModule */
    const placeholderModule = /** @type {Window & { OpenLoopPlaceholder: PlaceholderModule }} */ (/** @type {unknown} */ (window)).OpenLoopPlaceholder;
    if (!placeholderModule) throw new Error('ideas: placeholder.js failed to load — the quiet moments are required wiring, not an optional skin');
    const esc = /** @type {Window & { esc: (s: unknown) => string }} */ (/** @type {unknown} */ (window)).esc;
    if (!esc) throw new Error('ideas: esc.js failed to load — the escape helper is required wiring, not an optional skin');
    const engineBtn = document.getElementById('engineBtn');
    if (!(engineBtn instanceof HTMLElement)) throw new Error('ideas: #engineBtn missing — the machine ideas seat is required markup');
    const engineLever = ideaLever.mount(engineBtn, { scope: 'machine', label: IDEAS_LABEL });
    const engineToggle = engineLever.button;
    const chipBtn = document.getElementById('refreshCountdown');
    if (!(chipBtn instanceof HTMLButtonElement)) throw new Error('ideas: #refreshCountdown button missing — the countdown chip is required markup');
    /** @type {ChipClock} */ let countdown;
    const cards = {};
    const expandedIdeas = new Set();
    const payloadById = new Map();
    let painted = false;
    let queueSec, seatLine, hingeLine, nextHinge, waitingHinge, pausedSec, pausedCaption, pausedCards;
    let doneSec, doneCaption, doneCards;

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
        if (!Array.isArray(data.done)) {
            throw new Error('Server sent a malformed finished list.');
        }
        data.ideas.forEach(assertIdeaShape);
        data.paused.forEach(assertIdeaShape);
        for (const idea of data.done) {
            assertIdeaShape(idea);
            if (idea.state !== 'done') {
                throw new Error('Server sent a non-done idea in the finished lane.');
            }
        }
    }

    function assertProjectPausesShape(map) {
        if (typeof map !== 'object' || map === null || Array.isArray(map)) {
            throw new Error('Server sent a malformed project-pauses map.');
        }
        for (const v of Object.values(map)) {
            if (typeof v !== 'boolean') throw new Error('Server sent a malformed project-pauses map.');
        }
    }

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
        if (idea.steps !== subtasksOf(idea).length) throw new Error('Server idea `steps` contradicts its micro-task ledger.');
    }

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
        const rest = data.ideas.slice(1).reverse();
        return {
            next: data.ideas[0],
            current: data.current,
            ranEarlier: rest.filter(i => i.last_executed_at !== undefined),
            waiting: rest.filter(i => i.last_executed_at === undefined),
            done: data.done,
            paused: data.paused
        };
    }

    // MARK: card paint — every lane maps explicitly; Record<Lane,…> flags a gap at check time, assertLane at run time
    /** @typedef {'next'|'current'|'paused'|'done'|'rot'} Lane */
    /** @typedef {{ classes: string, badge: string, ink: string[] }} LaneSpec */

    /** @type {Record<Lane, LaneSpec>} */
    const LANES = {
        next: {
            classes: 'cell idea-card idea-card--next',
            badge: '<span class="idea-slot-badge idea-slot-badge--next">UP NEXT</span>',
            ink: ['background-color', 'border-left-color', 'border-left-width']
        },
        current: {
            classes: 'cell idea-card idea-card--current',
            badge: '<span class="idea-slot-badge idea-slot-badge--running"><span class="status-dot online"></span>RUNNING</span>',
            ink: ['background-color', 'border-top-color', 'border-left-color', 'border-left-width', 'box-shadow']
        },
        paused: {
            classes: 'cell cell--flat idea-card idea-card--paused',
            badge: '<span class="idea-slot-badge idea-slot-badge--paused">⏸ PAUSED</span>',
            ink: ['background-color']
        },
        done: {
            classes: 'cell cell--flat idea-card idea-card--done',
            badge: '<span class="idea-slot-badge idea-slot-badge--done">✓ DONE</span>',
            ink: ['background-color', 'border-top-color', 'border-left-color', 'border-left-width']
        },
        rot: { classes: 'cell idea-card', badge: '', ink: [] }
    };

    /** @param {string} lane */
    function assertLane(lane) {
        if (Object.hasOwn(LANES, lane)) return;
        throw new Error(`Unknown or unmapped idea lane: ${lane}`);
    }

    /** @param {string} lane @returns {LaneSpec} */
    function laneSpec(lane) {
        assertLane(lane);
        return LANES[/** @type {Lane} */ (lane)];
    }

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
        // TODO: phase-2 runtimer seam — the "since HH:MM" claim clock is a different tense; kit pose only if a second tense-consumer appears.
        if (lane === 'current' && idea.last_executed_at) {
            return `<span class="idea-card-date" title="the executor's claim time">since ${esc(fmtClock(idea.last_executed_at))}</span>`;
        }
        if (lane === 'done') {
            // done_at is the verdict's stamp; a done idea that predates the field falls back to its last claim (the server's own fallback)
            const when = `finished ${fmtDate(idea.done_at ?? idea.last_executed_at ?? idea.created_at)}`;
            return `<span class="idea-card-date" title="the moment the verifier retired this idea">${esc(when)}</span>`;
        }
        const ran = idea.last_executed_at;
        const when = ran ? `ran ${fmtDate(ran)}` : `added ${fmtDate(idea.created_at)}`;
        const title = ran ? ` title="added ${esc(fmtDate(idea.created_at))}"` : '';
        return `<span class="idea-card-date"${title}>${esc(when)}</span>`;
    }

    function dateSlotHtml(idea, lane) {
        return dateChipHtml(idea, lane) + trailToggleHtml(idea) + stateBtnHtml(idea);
    }

    // MARK: subtask strip — the wire's last element is the newest micro-task
    const STEPS_ON_THE_STRIP = 1;

    function subtasksOf(idea) {
        const list = idea.mini_subtasks ?? [];
        if (!Array.isArray(list)) throw new Error('Server sent a malformed subtask list.');
        return list;
    }

    function taskOf(step) {
        return step.task;
    }

    function failedStep(step) {
        return step.result === 'failed';
    }

    /** @param {FixtureIdea} idea */
    function ledgerCut(idea) {
        const ledger = subtasksOf(idea);
        const trail = ledger.slice(0, -STEPS_ON_THE_STRIP);
        const newest = ledger.at(-STEPS_ON_THE_STRIP);
        assertIdeas(trail.every(step => step !== newest), 'trail: the strip owns the newest micro-task — no trail row carries it');
        return { trail, newest };
    }

    function stripHtml(idea, lane) {
        const newest = ledgerCut(idea).newest;
        if (newest === undefined) return lane === 'current' ? decidingStripHtml() : '';
        return latestStripHtml(newest, lane);
    }

    function decidingStripHtml() {
        return `<div class="idea-step-strip idea-step-strip--deciding">
            <span class="idea-step-strip-label">First step</span>
            <span class="idea-step-strip-body">asking the agent for the smallest first move…</span>
        </div>`;
    }

    function outcomeHtml(step, cls) {
        return step.output ? `<span class="${cls}">${esc(step.output)}</span>` : '';
    }

    function latestStripHtml(latest, lane) {
        const live = lane === 'current';
        const failed = failedStep(latest);
        const skin = live ? ' idea-step-strip--executing' : (failed ? ' idea-step-strip--failed' : '');
        const role = live ? ' role="status"' : '';
        const label = live ? 'Latest step' : (lane === 'done' ? 'Final step' : 'Last step');
        return `<div class="idea-step-strip${skin}"${role}>
            <span class="idea-step-strip-label">${label}${failed ? ' ✗' : ''}</span>
            <span class="idea-step-strip-body">“${esc(taskOf(latest))}”</span>
            ${outcomeHtml(latest, 'idea-step-outcome')}
        </div>`;
    }

    // MARK: trail — the ledger minus the strip's newest step; the count and the rows read ONE cut
    // TODO: window the trail behind an explicit "show all" past ~30 steps — never a silent truncation, never a "N of M" caption
    const TRAIL_FIRST_NUMBER = 1;
    const TRAIL_FAILED_MARK = '<span class="idea-trail-failed-mark" title="this micro-task failed">✗</span>';

    /** @param {FixtureIdea} idea */
    function trailRegionId(idea) { return `trail-${idea.id}`; }

    /** @param {{ task: string, result?: 'ok'|'failed', output?: string }} step @param {number} number */
    function trailRowHtml(step, number) {
        assertIdeas(Number.isInteger(number) && number >= TRAIL_FIRST_NUMBER,
            `trail: a row is numbered off its own ledger position — got ${number}`);
        const failed = failedStep(step);
        const cls = failed ? ' idea-trail-row--failed' : '';
        const outcome = outcomeHtml(step, 'idea-trail-outcome');
        return `<div class="idea-trail-row${cls}"><span class="idea-trail-idx">#${number}</span><span class="idea-trail-text">${failed ? TRAIL_FAILED_MARK : ''}${esc(taskOf(step))}${outcome}</span></div>`;
    }

    /** @param {FixtureIdea} idea */
    function trailRowsHtml(idea) {
        const numbered = ledgerCut(idea).trail.map((step, idx) => trailRowHtml(step, idx + TRAIL_FIRST_NUMBER));
        return numbered.reverse().join('');
    }

    /** @param {FixtureIdea} idea */
    function trailToggleHtml(idea) {
        const hiddenSteps = ledgerCut(idea).trail.length;
        if (!hiddenSteps) return '';
        const open = expandedIdeas.has(idea.id);
        return `<button type="button" class="idea-steps-toggle" aria-expanded="${open}" aria-controls="${esc(trailRegionId(idea))}">
            <span>${hiddenSteps} more ▾</span><svg class="chev" width="8" height="5" viewBox="0 0 8 5" fill="none" aria-hidden="true"><path d="M1 1l3 3 3-3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
        </button>`;
    }

    /** @param {FixtureIdea} idea */
    function trailHtml(idea) {
        const rows = trailRowsHtml(idea);
        if (!rows) return '';
        const open = expandedIdeas.has(idea.id);
        return `<div class="idea-trail" id="${esc(trailRegionId(idea))}" role="region" aria-label="Micro-task history" ${open ? '' : 'hidden'}>${rows}</div>`;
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
    /** @typedef {'idle'|'running'|'paused'|'done'} IdeaStateWire */

    /** @type {Record<IdeaStateWire, true>} */
    const KNOWN_STATES = { idle: true, running: true, paused: true, done: true };

    function assertIdeas(condition, message) {
        if (!condition) throw new Error(message);
    }

    function enginePath(action) {
        return action === undefined ? '/api/ideas/engine' : `/api/ideas/engine/${action}`;
    }

    function ideaPath(instance, id, action) {
        return `/api/instances/${encodeURIComponent(instance)}/ideas/${encodeURIComponent(id)}/${action}`;
    }

    function assertState(state) {
        assertIdeas(Object.hasOwn(KNOWN_STATES, state), `Unknown idea state: ${state}`);
    }

    function stateBtnHtml(idea) {
        assertState(idea.state);
        if (idea.state === 'done') return '';
        return ideaLever.html({
            scope: 'idea', label: '',
            held: idea.state === 'paused', live: idea.state === 'running',
            data: { instance: idea.instance_id, id: idea.id }
        });
    }

    /** @param {HTMLButtonElement} btn */
    async function toggleIdeaState(btn) {
        const instance = btn.dataset.instance;
        const id = btn.dataset.id;
        assertIdeas(instance !== undefined && id !== undefined,
            'toggleIdeaState: the POST target rides as data-instance + data-id — stateBtnHtml paints it');
        btn.disabled = true;
        chipBusy(true);
        const action = ideaLever.nextAction(btn);
        await postAndRepaint(ideaPath(instance, id, action), reason => ideaLever.alertText(action, 'idea', reason), refresh);
        btn.disabled = false;
        chipBusy(false);
    }

    /** @param {boolean} busy */
    function chipBusy(busy) { chipBtn.disabled = busy; }

    async function postAndRepaint(url, alertFor, repaint) {
        assertIdeas(url.startsWith('/api/'), `postAndRepaint: ${url} is not an API path`);
        assertIdeas(typeof alertFor === 'function' && typeof repaint === 'function', 'postAndRepaint: needs an alert formatter and a repaint');
        try {
            const response = await fetch(url, { method: 'POST' });
            if (!response.ok) throw new Error(await serverReason(response));
            await repaint();
        } catch (e) {
            alert(alertFor(e instanceof Error ? e.message : String(e)));
        }
    }

    async function serverReason(response) {
        const fallback = `Server responded ${response.status}`;
        try {
            const body = await response.json();
            return body && body.reason ? body.reason : fallback;
        } catch {
            return fallback;
        }
    }

    // MARK: engine pause
    function paintEngine(data) {
        assertIdeas(typeof data.engine_paused === 'boolean', 'paintEngine: engine_paused must be a boolean');
        engineBtn.hidden = false;
        engineLever.update({ held: data.engine_paused, finishing: data.engine_paused && Boolean(data.current) });
    }

    async function toggleEngine() {
        if (engineToggle.disabled) return;
        engineToggle.disabled = true;
        chipBusy(true);
        const action = ideaLever.nextAction(engineToggle);
        await postAndRepaint(enginePath(action), reason => ideaLever.alertText(action, 'machine', reason), refresh);
        engineToggle.disabled = false;
        chipBusy(false);
    }

    // MARK: stillness — an unchanged string never re-injects (a re-injected strip re-runs strip-in)
    const paintedHtml = new WeakMap();
    function paintSlot(slot, html) {
        if (!(slot instanceof HTMLElement)) throw new Error('ideas: paintSlot needs a card slot from cardFor()');
        if (paintedHtml.get(slot) === html) return;
        slot.innerHTML = html;
        paintedHtml.set(slot, html);
    }

    function paintedCard(idea, lane) {
        const card = cardFor(idea);
        const spec = laneSpec(lane);
        card.className = spec.classes;
        card.classList.toggle('idea-card--held', idea.held === true);
        paintSlot(card.querySelector('.idea-strip-slot'), stripHtml(idea, lane));
        paintSlot(card.querySelector('.idea-card-meta-left'), spec.badge + heldChipHtml(idea) + wfChipHtml(idea) + projectChipHtml(idea));
        paintSlot(card.querySelector('.idea-card-date-slot'), dateSlotHtml(idea, lane));
        paintSlot(card.querySelector('.idea-trail-slot'), trailHtml(idea));
        assertTrailPair(card);
        const prevLane = card.dataset.lane;
        if (lane === 'current' && prevLane && prevLane !== lane) beacon.ping(card);
        card.dataset.lane = lane;
        return card;
    }

    /** @param {HTMLButtonElement} btn */
    function toggleTrail(btn) {
        const card = btn.closest('.idea-card');
        if (!(card instanceof HTMLElement)) throw new Error('trail: the toggle rode outside a card — the paint keys the door by its card');
        const id = card.dataset.ideaId;
        if (id === undefined) throw new Error('trail: a toggled card lost its idea id — the paint is keyed by it');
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

    /** @param {HTMLElement} card */
    function assertTrailPair(card) {
        assertIdeas(Boolean(card.querySelector('.idea-steps-toggle')) === Boolean(card.querySelector('.idea-trail')),
            'trail: the door and its region are painted together — an aria-controls may never dangle');
    }

    /** @param {HTMLElement} card @param {string} id */
    function repaintTrail(card, id) {
        const idea = payloadById.get(id);
        if (idea === undefined) throw new Error(`No cached payload for idea \`${id}\` — the trail cannot repaint.`);
        paintSlot(card.querySelector('.idea-card-date-slot'), dateSlotHtml(idea, laneOf(card)));
        paintSlot(card.querySelector('.idea-trail-slot'), trailHtml(idea));
        assertTrailPair(card);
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
        nextHinge = el('div', 'idea-lane-caption', '── up next ──');
        waitingHinge = el('div', 'idea-lane-caption', '── waiting · never ran ──');
        buildDoneSection();
        buildPausedSection();
        listEl.append(queueSec, doneSec, pausedSec, el('p', 'ideas-stage2', 'One idea at a time · round-robin · least-recently-touched first — the runner works while you don’t.'));
    }

    function buildDoneSection() {
        doneSec = el('div', 'idea-done-divider');
        doneSec.hidden = true;
        doneCaption = el('div', 'idea-lane-caption');
        doneCards = el('div', 'idea-done-cards');
        doneSec.append(doneCaption, doneCards);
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
        if (!lanes.next && !lanes.current) {
            const below = [lanes.done.length && `${lanes.done.length} finished`, lanes.paused.length && `${lanes.paused.length} paused`]
                .filter(Boolean).join(', ');
            queueSec.append(el('div', 'idea-none-queued', `Nothing queued${below ? ` — ${below} below.` : '.'}`));
        }
        queueSec.append(lanes.current ? paintedCard(lanes.current, 'current') : seatLine);
        const roadHasPast = lanes.ranEarlier.length > 0;
        if (roadHasPast) {
            queueSec.append(hingeLine);
            lanes.ranEarlier.forEach(i => queueSec.append(paintedCard(i, 'rot')));
        }
        if (lanes.next) {
            if (roadHasPast) queueSec.append(nextHinge);
            queueSec.append(paintedCard(lanes.next, 'next'));
        }
        if (lanes.waiting.length) {
            if (roadHasPast) queueSec.append(waitingHinge);
            lanes.waiting.forEach(i => queueSec.append(paintedCard(i, 'rot')));
        }
    }

    // MARK: the finished shelf — DONE ideas, newest-finished first; the executor never schedules them again
    function paintDone(lanes) {
        doneSec.hidden = !lanes.done.length;
        if (doneSec.hidden) return;
        doneCaption.textContent = `── done · out of the rotation (${lanes.done.length}) ──`;
        doneCards.replaceChildren();
        lanes.done.forEach(i => doneCards.append(paintedCard(i, 'done')));
    }

    function paintPaused(lanes) {
        pausedSec.hidden = !lanes.paused.length;
        if (pausedSec.hidden) return;
        pausedCaption.textContent = `── paused · out of the rotation (${lanes.paused.length}) ──`;
        pausedCards.replaceChildren();
        lanes.paused.forEach(i => pausedCards.append(paintedCard(i, 'paused')));
    }

    function updateTag(data) {
        tagEl.title = 'Failures counted across every idea’s full micro-task history.';
        const parts = [`${data.ideas.length} queued`];
        if (data.current) parts.push('1 running');
        const failed = [...data.ideas, ...data.paused, ...(data.current ? [data.current] : [])]
            .reduce((sum, idea) => sum + subtasksOf(idea).filter(failedStep).length, 0);
        if (failed) parts.push(`${failed} failed step${failed === 1 ? '' : 's'}`);
        if (data.done.length) parts.push(`${data.done.length} done`);
        if (data.paused.length) parts.push(`${data.paused.length} paused`);
        tagEl.textContent = parts.join(' · ');
    }

    function cachePayloads(data) {
        payloadById.clear();
        for (const idea of data.ideas) payloadById.set(idea.id, idea);
        for (const idea of data.paused) payloadById.set(idea.id, idea);
        for (const idea of data.done) payloadById.set(idea.id, idea);
        if (data.current) payloadById.set(data.current.id, data.current);
    }

    function paint(data) {
        markHeld(data);
        const lanes = splitLanes(data);
        updateTag(data);
        paintEngine(data);
        cachePayloads(data);
        if (!lanes.next && !lanes.current && !lanes.paused.length && !lanes.done.length) return renderEmptyTotal();
        if (!painted) buildSkeleton();
        paintQueue(lanes);
        paintDone(lanes);
        paintPaused(lanes);
        painted = true;
    }

    function markHeld(data) {
        const held = data.project_pauses;
        for (const idea of data.ideas) idea.held = held[idea.instance_id] === true;
        for (const idea of data.paused) idea.held = held[idea.instance_id] === true;
        if (data.current) data.current.held = held[data.current.instance_id] === true;
        // DONE ideas wear no HELD chip — the hold is a rotation lever, and their rotation is over
    }

    function renderEmptyTotal() {
        listEl.innerHTML = emptyStateHtml();
        painted = false;
    }

    // MARK: states — the quiet moments ride the shared kit (placeholder.js)
    /** @returns {string} */
    function bulbIcon() {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z"/></svg>';
    }

    function emptyStateHtml() {
        return placeholderModule.html({
            pose: 'empty',
            icon: bulbIcon(),
            title: 'No ideas in the queue',
            hints: [
                "Type a raw idea in any project's cell on the home page — the runner tends this queue round-robin.",
                'Ideas live in <code>/.openloop/ideas/</code>'
            ],
            cadence: `Auto-refreshes every ${pollSeconds} seconds — no need to reload.`,
            action: { label: '← Back to home', href: '/' }
        });
    }

    // message passes raw — the kit escapes it once (escape-once contract)
    function errorStateHtml(message) {
        return placeholderModule.html({
            pose: 'fail',
            title: 'Failed to load the queue',
            msg: message,
            cadence: `Retrying every ${pollSeconds} seconds.`,
            action: { label: '← Back to home', href: '/' }
        });
    }

    function paintLoading() {
        listEl.innerHTML = placeholderModule.html({ pose: 'loading', title: 'Loading…' });
    }

    // MARK: fetch + poll
    async function fetchQueue() {
        const fetchTimeoutMs = 5000;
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

    /** @param {unknown} err */
    function paintError(err) {
        if (painted) return;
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
        if (!chipFactory) throw new Error('ideas: countdown.js failed to load — the poll chip is required wiring, not an optional skin');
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
        engineToggle.addEventListener('click', toggleEngine);
        listEl.addEventListener('click', e => {
            if (!(e.target instanceof Element)) return;
            const stateBtn = e.target.closest('.idea-lever-btn');
            if (stateBtn instanceof HTMLButtonElement) { toggleIdeaState(stateBtn); return; }
            const btn = e.target.closest('.idea-steps-toggle');
            if (btn instanceof HTMLButtonElement) toggleTrail(btn);
        });
    }

    // MARK: sanity checks — flip ISOLATED_RUN to true to run in DevTools, or open ?sanity=1 — the live gate's door (app.js convention)
    const ISOLATED_RUN = false;
    const sanityRequested = new URLSearchParams(window.location.search).has('sanity');
    const sanityDoorOpen = ISOLATED_RUN || sanityRequested;
    /** @typedef {{ run: (checks: () => void | Promise<void>, makeStub: () => typeof fetch) => Promise<void>, verdictOf: (mirror: string) => { passed: true } | { passed: false, reason: string }, checkViewport: () => void, mode: () => 'phone' | 'desktop', mustFind: (scope: ParentNode, selector: string, check: string) => HTMLElement, roomProbe: (props: string[], render: (host: HTMLElement) => Element[]) => RoomFaces, assertRoomSplit: (faces: RoomFaces, ink: string[]) => void, assertCardReads: (faces: RoomFaces, what: string) => void, assertLightPinTwin: (kitClass: string, props: string[]) => void, ROOMS: Room[] }} SanityKit */
    /** @typedef {'light' | 'dark'} Room */
    const sanityKit = /** @type {Window & { OpenLoopSanity: SanityKit }} */ (/** @type {unknown} */ (window)).OpenLoopSanity;
    if (!sanityKit) throw new Error('ideas: sanity.js failed to load — the mirror is required wiring, not an optional skin');

    /**
     * @typedef {object} FixtureIdea
     * @property {string} id
     * @property {string} text
     * @property {string} workflow_id
     * @property {string} [workflow_name]
     * @property {number} created_at
     * @property {string} instance_id
     * @property {IdeaStateWire} state
     * @property {number} [last_executed_at]
     * @property {number} [done_at]
     * @property {number} steps
     * @property {{ id: string, task: string, result?: 'ok'|'failed', output?: string }[]} [mini_subtasks]
     */

    /** @returns {{ ideas: FixtureIdea[], paused: FixtureIdea[], done: FixtureIdea[], current?: FixtureIdea, engine_paused: boolean, project_pauses: Record<string, boolean> }} */
    function sanityFixture() {
        /** @type {{ id: string, task: string, result?: 'ok'|'failed' }[]} */
        const dozen = Array.from({ length: 12 }, (_, i) => ({
            id: `m${i + 1}`, task: `story ${i + 1}`,
            result: i === 11 ? 'failed' : i % 2 === 0 ? 'ok' : undefined
        }));
        return {
            ideas: [
                { id: 'a', text: '<img src=x onerror=alert(1)>', workflow_id: 'w', created_at: 100, instance_id: '/proj/x', state: 'idle', steps: 0 },
                { id: 'c', text: 'did c', workflow_id: 'w', created_at: 300, last_executed_at: 400, instance_id: '/proj/y', state: 'idle',
                  steps: 12, mini_subtasks: dozen },
                { id: 'b', text: 'did b', workflow_id: 'w', created_at: 200, last_executed_at: 500, instance_id: '/proj/y', state: 'idle', steps: 0 }
            ],
            paused: [{ id: 'p', text: 'park', workflow_id: 'w', created_at: 50, state: 'paused', instance_id: '/proj/x',
                       steps: 2, mini_subtasks: [{ id: 'p1', task: 'paused one' }, { id: 'p2', task: 'paused two' }] }],
            done: [],
            engine_paused: false,
            project_pauses: {}
        };
    }

    function sanityDoneFixture() {
        const f = sanityFixture();
        f.done = [
            { id: 'd2', text: 'finished second', workflow_id: 'w', created_at: 10, done_at: 2000, instance_id: '/proj/x',
              state: 'done', steps: 1, mini_subtasks: [{ id: 'd21', task: 'wired it', result: 'ok', output: 'all done' }] },
            { id: 'd1', text: 'finished first', workflow_id: 'w', created_at: 20, done_at: 1000, instance_id: '/proj/x',
              state: 'done', steps: 2, mini_subtasks: [{ id: 'd11', task: 'one' }, { id: 'd12', task: 'two', result: 'ok' }] }
        ];
        return f;
    }

    function sanityHeldFixture() {
        const f = sanityFixture();
        f.project_pauses = { '/proj/x': true };
        return f;
    }

    function sanityRunningFixture() {
        const claimedAtMs = 1700000000000;
        const f = sanityFixture();
        const [claimed] = f.ideas.splice(0, 1);
        f.current = { ...claimed, state: 'running', last_executed_at: claimedAtMs, steps: 3,
                      mini_subtasks: [{ id: 'r1', task: 'step one' }, { id: 'r2', task: 'step two', result: 'ok' }, { id: 'r3', task: 'Wire the toggle' }] };
        return f;
    }

    function mustThrow(label, fn) {
        try { fn(); } catch { return; }
        console.assert(false, `gate: ${label}`);
    }

    /** a scratch card host — appended so computed faces read, removed so no check leaks markup into the page
     * @param {(host: HTMLElement) => void} body */
    function withHost(body) {
        const host = document.createElement('div');
        document.body.appendChild(host);
        try { body(host); } finally { host.remove(); }
    }

    function deepIdea() { return sanityFixture().ideas[1]; }

    const VERDICT_STEP = { older: 0, newest: 1 };

    /** @param {string} id @param {number} failedAt */
    function twoStepVerdict(id, failedAt) {
        /** @type {{ id: string, task: string, result?: 'ok'|'failed', output?: string }[]} */
        const steps = [{ id: `${id}1`, task: 'step one' }, { id: `${id}2`, task: 'step two' }];
        steps[failedAt].result = 'failed';
        return { ...deepIdea(), id, steps: steps.length, mini_subtasks: steps };
    }

    function oneStepIdea() {
        const mini_subtasks = [{ id: 'o1', task: 'only' }];
        return { ...deepIdea(), id: 'one', steps: mini_subtasks.length, mini_subtasks };
    }

    function xssLedgerIdea() {
        const mini_subtasks = [{ id: 'e1', task: '<img src=x onerror=alert(1)>' }, { id: 'e2', task: 'ok', result: 'ok' }];
        return { ...deepIdea(), id: 'xss', steps: mini_subtasks.length, mini_subtasks };
    }

    function runningIdea() {
        const idea = sanityRunningFixture().current;
        if (idea === undefined) throw new Error('fixture: the running fixture carries no current claim');
        return idea;
    }

    function checkWireGate() {
        assertQueueShape(sanityFixture());
        assertQueueShape(sanityRunningFixture());
        assertQueueShape(sanityDoneFixture());
        const ideas = sanityFixture().ideas;
        mustThrow('a null current seat — the wire omits the key, never null', () => assertQueueShape({ ...sanityFixture(), current: null }));
        mustThrow('an unknown state — no silent parking', () => assertQueueShape({ ...sanityFixture(), ideas: ideas.map(i => ({ ...i, state: 'archived' })) }));
        mustThrow('a missing finished list', () => { const { done: _, ...bare } = sanityFixture(); assertQueueShape(bare); });
        mustThrow('a non-array finished list', () => assertQueueShape({ ...sanityFixture(), done: null }));
        mustThrow('a rotating idea in the finished lane', () => assertQueueShape({ ...sanityFixture(), done: [ideas[0]] }));
        mustThrow('a steps count that contradicts its micro-task ledger', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[1], steps: 1 }] }));
        mustThrow('a missing required key', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[0], steps: undefined }] }));
        mustThrow('a missing engine flag', () => { const { engine_paused: _, ...bare } = sanityFixture(); assertQueueShape(bare); });
        mustThrow('a non-boolean engine flag', () => assertQueueShape({ ...sanityFixture(), engine_paused: 'yes' }));
        mustThrow('a missing project-pauses map', () => { const { project_pauses: _, ...bare } = sanityFixture(); assertQueueShape(bare); });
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

    function checkFailedStepPaint() {
        withHost(host => {
            const newest = twoStepVerdict('doomed', VERDICT_STEP.newest);
            const card = host.appendChild(paintedCard(newest, 'rot'));
            assertFailedStrip(card);
            assertFailureStaysOnStrip(card, newest);
            assertOlderFailurePaintsRow(host, twoStepVerdict('sick', VERDICT_STEP.older));
            assertOtherVerdicts(host);
        });
        console.log('OK: checkFailedStepPaint');
    }

    /** @param {HTMLElement} card */
    function assertFailedStrip(card) {
        const strip = need(card.querySelector('.idea-step-strip'), 'the failed strip');
        console.assert(strip.classList.contains('idea-step-strip--failed'), 'verdict: the failed newest micro-task paints its strip red');
        console.assert(strip.textContent.includes('✗') && strip.textContent.includes('step two'),
            'verdict: the strip marks and names the failed micro-task');
    }

    /** @param {HTMLElement} card @param {FixtureIdea} idea */
    function assertFailureStaysOnStrip(card, idea) {
        expandedIdeas.add(idea.id);
        paintedCard(idea, 'rot');
        const rows = Array.from(card.querySelectorAll('.idea-trail-row'));
        console.assert(rows.length === idea.steps - STEPS_ON_THE_STRIP && !rows[0].classList.contains('idea-trail-row--failed'),
            'verdict: a failed newest step rings the alarm once — the trail holds the one healthy step, neutral');
        expandedIdeas.delete(idea.id);
    }

    /** @param {HTMLElement} host @param {FixtureIdea} idea */
    function assertOlderFailurePaintsRow(host, idea) {
        const card = host.appendChild(paintedCard(idea, 'rot'));
        expandedIdeas.add(idea.id);
        paintedCard(idea, 'rot');
        const row = need(card.querySelector('.idea-trail-row'), 'the older failed step\'s trail row');
        console.assert(!card.querySelector('.idea-step-strip--failed'), 'verdict: an older failure leaves the strip neutral');
        console.assert(row.classList.contains('idea-trail-row--failed') && row.textContent.includes('✗') && row.textContent.includes('#1'),
            'verdict: the older failed micro-task paints its OWN trail row red, numbered #1');
        expandedIdeas.delete(idea.id);
    }

    /** @param {HTMLElement} host */
    function assertOtherVerdicts(host) {
        const xssCard = host.appendChild(paintedCard(xssLedgerIdea(), 'rot'));
        console.assert(!xssCard.querySelector('img') && needText(xssCard, 'the escaping ledger card').includes('<img src=x'),
            'verdict: raw micro-task text never reaches the DOM raw — it rides as text');
        const ok = host.appendChild(paintedCard({ ...sanityFixture().ideas[0], id: 'healthy-step', mini_subtasks: [{ id: 'h1', task: 'fine', result: 'ok' }] }, 'next'));
        console.assert(!ok.querySelector('.idea-step-strip--failed'), 'verdict: an ok micro-task paints nothing red');
        const live = host.appendChild(paintedCard({ ...sanityFixture().ideas[0], id: 'in-flight-step', mini_subtasks: [{ id: 'i1', task: 'running now' }] }, 'next'));
        console.assert(!live.querySelector('.idea-step-strip--failed'), 'verdict: an in-flight micro-task paints nothing red');
        assertNoErrorBlock(xssCard, ok, live);
    }

    /** @param {...HTMLElement} cards */
    function assertNoErrorBlock(...cards) {
        console.assert(cards.every(card => !card.querySelector('.idea-error')), 'verdict: no idea-level error block exists any more');
    }

    function checkOutcomePaint() {
        withHost(host => {
            /** @type {{ id: string, task: string, result?: 'ok'|'failed', output?: string }[]} */
            const ledger = [{ id: 'n1', task: 'did one', result: 'ok', output: 'first note' },
                            { id: 'n2', task: 'did two', result: 'ok', output: 'all done — two is wired' }];
            /** @type {FixtureIdea} */
            const noted = { ...deepIdea(), id: 'noted', steps: ledger.length, mini_subtasks: ledger };
            const card = host.appendChild(paintedCard(noted, 'rot'));
            assertStripOutcome(card);
            assertTrailOutcome(card, noted);
            assertNoOutcome(host);
        });
        console.log('OK: checkOutcomePaint');
    }

    /** @param {HTMLElement} card */
    function assertStripOutcome(card) {
        const strip = need(card.querySelector('.idea-step-outcome'), 'the strip outcome');
        console.assert(strip.textContent.includes('all done'), 'outcome: the newest step\'s note paints on the strip');
    }

    /** @param {HTMLElement} card @param {FixtureIdea} idea */
    function assertTrailOutcome(card, idea) {
        expandedIdeas.add(idea.id);
        paintedCard(idea, 'rot');
        const outcomes = Array.from(card.querySelectorAll('.idea-trail-outcome'));
        console.assert(outcomes.length === idea.steps - STEPS_ON_THE_STRIP && outcomes[0].textContent.includes('first note'),
            'outcome: a note paints under its own older trail row — and only where one exists');
        console.assert(!outcomes.some(outcome => outcome.textContent.includes('all done')),
            'outcome: the newest step\'s note stays on the strip, out of the trail');
        expandedIdeas.delete(idea.id);
    }

    /** @param {HTMLElement} host */
    function assertNoOutcome(host) {
        const plain = host.appendChild(paintedCard({ ...sanityFixture().ideas[0], id: 'plain', mini_subtasks: [{ id: 'pl1', task: 'bare' }] }, 'next'));
        console.assert(!plain.querySelector('.idea-step-outcome') && !plain.querySelector('.idea-trail-outcome'),
            'outcome: an entry without a note renders no outcome line');
    }

    function checkLaneSplit() {
        const lanes = splitLanes(sanityFixture());
        console.assert(lanes.next.id === 'a', 'queue: [0] stays the least-recently-touched — the server array is the contract');
        console.assert(lanes.ranEarlier.map(i => i.id).join(',') === 'b,c', 'queue: ran-earlier paints newest-ran first');
        console.assert(lanes.waiting.length === 0, 'queue: ideas that ran never land in the waiting zone');
        console.assert(lanes.paused.length === 1 && lanes.paused[0].id === 'p', 'queue: paused never mix into the rotation');
        console.assert(lanes.done.length === 0, 'queue: a fixture with no finished ideas paints no shelf');
        const shelf = splitLanes(sanityDoneFixture());
        console.assert(shelf.done.map(i => i.id).join(',') === 'd2,d1', 'queue: the finished lane keeps the server\'s newest-finished order');
        const after = sanityFixture();
        after.ideas = [after.ideas[1], after.ideas[2], { ...after.ideas[0], last_executed_at: 999 }];
        const reran = splitLanes(after);
        console.assert(reran.next.id === 'c', 'queue: the next claim is the new head');
        console.assert(reran.ranEarlier.map(i => i.id).join(',') === 'a,b', 'queue: the just-finished idea tops the ran-earlier lane, the one before it follows');
        const fresh = sanityFixture();
        fresh.ideas = [
            { ...fresh.ideas[0], id: 'n1', created_at: 10 },
            { ...fresh.ideas[0], id: 'n2', created_at: 20 },
            { ...fresh.ideas[0], id: 'n3', created_at: 30 }
        ];
        console.assert(splitLanes(fresh).waiting.map(i => i.id).join(',') === 'n3,n2', 'queue: never-ran recruits wait newest-added first');
        console.log('OK: checkLaneSplit');
    }

    function checkZonePaint() {
        const saved = { queueSec, seatLine, hingeLine, nextHinge, waitingHinge };
        const host = document.createElement('div');
        document.body.appendChild(host);
        queueSec = host;
        seatLine = el('div', 'idea-seat-idle');
        hingeLine = el('div', 'idea-lane-caption', 'ran earlier');
        nextHinge = el('div', 'idea-lane-caption', 'up next');
        waitingHinge = el('div', 'idea-lane-caption', 'waiting');
        try {
            paintQueue(splitLanes(sanityFixture()));
            console.assert(host.firstChild === seatLine, 'lanes: the idle seat holds the top slot');
            console.assert(host.textContent.includes('ran earlier') && host.contains(nextHinge) && !host.contains(waitingHinge),
                'lanes: signposts for ran-earlier + up next, none for an empty waiting zone');
            paintQueue(splitLanes(sanityRunningFixture()));
            console.assert(host.firstElementChild instanceof HTMLElement &&
                host.firstElementChild.classList.contains('idea-card--current'), 'lanes: the RUNNING card opens the page');
            console.assert(!host.contains(seatLine), 'lanes: a live claim swaps the seat line out');
            const road = sanityFixture();
            road.ideas = [
                { ...road.ideas[0], id: 'n1', created_at: 10 },
                { ...road.ideas[0], id: 'n2', created_at: 20 },
                { ...road.ideas[0], id: 'n3', created_at: 30 }
            ];
            paintQueue(splitLanes(road));
            console.assert(host.firstChild === seatLine && host.children.length === 4,
                'lanes: the short road — seat + UP NEXT + waiting cards, cards paint even without signposts');
            console.assert(host.children[1].classList.contains('idea-card--next'), 'lanes: the head card wears the next lane');
            console.assert(host.children[2].className === LANES.rot.classes && host.children[3].className === LANES.rot.classes,
                'lanes: the waiting recruits paint as plain rot cards below the head');
            console.assert(!host.contains(hingeLine) && !host.contains(nextHinge) && !host.contains(waitingHinge),
                'lanes: the short road shows no signposts');
        } finally {
            host.remove();
            queueSec = saved.queueSec;
            seatLine = saved.seatLine;
            hingeLine = saved.hingeLine;
            nextHinge = saved.nextHinge;
            waitingHinge = saved.waitingHinge;
        }
        console.log('OK: checkZonePaint');
    }

    function checkQueuePaint() {
        const list = need(listEl, '#ideasList');
        const savedHtml = list.innerHTML;
        const savedPainted = painted;
        paint(sanityFixture());
        console.assert(Boolean(list.querySelector('.idea-seat-idle')) && Boolean(list.querySelector('.idea-card--next')),
            'paint: a queued-but-idle queue paints the seat + UP NEXT, not the empty pose');
        paint({ ideas: [], paused: [], done: [], engine_paused: false, project_pauses: {} });
        console.assert((list.textContent ?? '').includes('No ideas in the queue'),
            'paint: a truly empty queue paints the empty pose');
        paint({ ...sanityDoneFixture(), ideas: [], paused: [] });
        console.assert((list.textContent ?? '').includes('2 finished') && Boolean(list.querySelector('.idea-done-cards')),
            'paint: a queue holding nothing but finished ideas paints the shelf, never the empty pose');
        list.innerHTML = savedHtml;
        painted = savedPainted;
        console.log('OK: checkQueuePaint');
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
        console.assert(card.classList.contains('beacon'), 'queue: entering the running lane fires the one-shot beacon');
        console.log('OK: checkBeaconOnCurrentEntry');
    }

    function checkRunningPaint() {
        withHost(host => {
            const card = host.appendChild(paintedCard(sanityRunningFixture().current, 'current'));
            assertRunningStrip(card);
            assertRunningTrail(card);
            assertNoSediment(host);
        });
        console.log('OK: checkRunningPaint');
    }

    /** @param {HTMLElement} card */
    function assertRunningStrip(card) {
        const strip = need(card.querySelector('.idea-step-strip--executing'), 'the executing strip');
        console.assert(strip.getAttribute('role') === 'status', 'running: the arriving sentence is announced once');
        console.assert(strip.textContent.includes('“Wire the toggle”'), 'running: the newest micro-task rides verbatim, quoted');
        console.assert(need(card.querySelector('.idea-card-date'), 'the running card\'s date').textContent.startsWith('since'),
            'running: the live card reads "since" (the claim time)');
        const hiddenSteps = runningIdea().steps - STEPS_ON_THE_STRIP;
        console.assert(need(card.querySelector('.idea-steps-toggle'), 'the running card\'s toggle').textContent.includes(`${hiddenSteps} more`),
            'running: the toggle counts the steps the strip does not own');
    }

    /** @param {HTMLElement} card */
    function assertRunningTrail(card) {
        const idea = runningIdea();
        const hiddenSteps = idea.steps - STEPS_ON_THE_STRIP;
        expandedIdeas.add(idea.id);
        paintedCard(idea, 'current');
        const rows = Array.from(card.querySelectorAll('.idea-trail-row')).map(r => r.textContent);
        console.assert(rows.length === hiddenSteps && rows[0].includes(`#${hiddenSteps}`) && rows[0].includes('step two'),
            `running: the trail opens on the step before the strip's — got ${rows.length} rows`);
        console.assert(!rows.some(row => row.includes('Wire the toggle')), 'running: the strip\'s own step is in no trail row');
        expandedIdeas.delete(idea.id);
    }

    /** @param {HTMLElement} host */
    function assertNoSediment(host) {
        const firstStep = { ...sanityRunningFixture().current, steps: 0, mini_subtasks: undefined };
        const card = host.appendChild(paintedCard(firstStep, 'current'));
        console.assert(card.querySelector('.idea-step-strip--deciding'), 'running: no sediment yet — the first-step ask renders');
        console.assert(card.querySelector('.idea-trail') === null && card.querySelector('.idea-steps-toggle') === null,
            'running: no sediment — no dead trail, no dead toggle');
    }

    function checkStateButtons() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const queued = paintedCard(sanityFixture().ideas[0], 'next');
        const pauseBtn = need(queued.querySelector('.idea-lever-btn'), 'the queued idea lever');
        console.assert(pauseBtn.classList.contains('idea-lever-btn'), 'btn: the card lever is the shared component\'s toggle half');
        console.assert(queued.querySelector('.idea-lever .idea-lever-bulb') !== null, 'btn: the compact seat carries the identity bulb');
        console.assert(!queued.querySelector('.idea-lever-label'), 'btn: the compact seat wears no label — the card is the noun');
        console.assert(!queued.querySelector('.idea-lever-arrow'), 'btn: the compact seat wears no door');
        console.assert(pauseBtn.getAttribute('aria-label') === 'Pause this idea' && pauseBtn.getAttribute('aria-pressed') === 'false',
            'btn: a queued idea offers pause, named by the grammar');
        console.assert(pauseBtn.title.includes('out of the rotation'), 'btn: the pause title says what it does');
        const running = paintedCard(sanityRunningFixture().current, 'current');
        console.assert(need(running.querySelector('.idea-lever-btn'), 'the running idea lever').title.includes('finishes first'),
            'btn: pausing a running idea says the turn finishes first');
        const paused = paintedCard(sanityFixture().paused[0], 'paused');
        const resumeBtn = need(paused.querySelector('.idea-lever-btn'), 'the paused idea lever');
        console.assert(resumeBtn.getAttribute('aria-pressed') === 'true' && resumeBtn.getAttribute('aria-label') === 'Resume this idea',
            'btn: a paused idea offers resume, named by the grammar');
        console.assert(resumeBtn.title.includes('Click to resume'), 'btn: the resume title leads back into the rotation');
        console.assert(resumeBtn.dataset.instance && resumeBtn.dataset.id, 'btn: the POST target rides as data');
        host.remove();
        console.log('OK: checkStateButtons');
    }

    function checkTrail() {
        withHost(host => {
            const card = host.appendChild(paintedCard(deepIdea(), 'rot'));
            const toggle = need(card.querySelector('.idea-steps-toggle'), 'the trail toggle');
            const hiddenSteps = deepIdea().steps - STEPS_ON_THE_STRIP;
            console.assert(toggle.textContent.includes(`${hiddenSteps} more`), "trail: the count is the ledger minus the strip's own step");
            console.assert(card.querySelector('.idea-trail').hidden, 'trail: collapsed until asked');
            assertUnfoldsInPlace(card);
            console.assert(!paintedCard(sanityFixture().ideas[0], 'next').querySelector('.idea-steps-toggle'), 'trail: zero steps — no dead control');
        });
        console.log('OK: checkTrail');
    }

    /** @param {HTMLElement} card */
    function assertUnfoldsInPlace(card) {
        const idea = deepIdea();
        expandedIdeas.add(idea.id);
        paintedCard(idea, 'rot');
        console.assert(!need(card.querySelector('.idea-trail'), 'the unfolded trail').hidden, 'trail: unfolds in place');
        console.assert(!card.querySelector('.idea-trail-caption'), 'trail: nothing is withheld — no "N of M" caption');
        expandedIdeas.delete(idea.id);
    }

    function checkTrailCut() {
        withHost(host => {
            const idea = deepIdea();
            const card = host.appendChild(paintedCard(idea, 'rot'));
            expandedIdeas.add(idea.id);
            paintedCard(idea, 'rot');
            assertCutShape(card, idea);
            assertNoRepeat(card, idea);
            expandedIdeas.delete(idea.id);
        });
        console.log('OK: checkTrailCut');
    }

    /** @param {HTMLElement} card @param {FixtureIdea} idea */
    function assertCutShape(card, idea) {
        const cut = idea.steps - STEPS_ON_THE_STRIP;
        const rows = card.querySelectorAll('.idea-trail-row');
        const idxs = Array.from(card.querySelectorAll('.idea-trail-idx')).map(e => e.textContent);
        const toggle = need(card.querySelector('.idea-steps-toggle'), 'the trail toggle').textContent;
        console.assert(rows.length === cut, `cut: the trail holds the ledger minus the strip's step — got ${rows.length} of ${idea.steps}`);
        console.assert(toggle.includes(`${rows.length} more`), 'cut: the door promises exactly the rows behind it');
        console.assert(idxs[0] === `#${cut}` && idxs.at(-1) === '#1',
            `cut: the rows run #${cut} down to #1 — got ${idxs.join(',')}`);
    }

    /** @param {HTMLElement} card @param {FixtureIdea} idea */
    function assertNoRepeat(card, idea) {
        const ledger = subtasksOf(idea);
        const newest = taskOf(ledger.at(-STEPS_ON_THE_STRIP));
        const texts = Array.from(card.querySelectorAll('.idea-trail-text')).map(e => needText(e, 'a trail row\'s text'));
        const strip = needText(card.querySelector('.idea-step-strip-body'), 'the strip body');
        console.assert(strip.includes(newest), `cut: the newest step rides the strip — got ${strip}`);
        console.assert(!texts.some(text => text.includes(newest)), 'cut: the newest step is in no trail row — one step, one place');
    }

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
        withHost(host => {
            const card = host.appendChild(paintedCard(sanityFixture().paused[0], 'paused'));
            assertSettledStrip(card);
            assertSmallestTrail(card);
        });
        console.log('OK: checkSettledLanes');
    }

    /** @param {HTMLElement} card */
    function assertSettledStrip(card) {
        const strip = need(card.querySelector('.idea-step-strip'), 'the settled strip');
        console.assert(strip.textContent.includes('Last step') && strip.textContent.includes('“paused two”'),
            'settled: the newest subtask rides the strip, labeled as history');
        console.assert(!strip.hasAttribute('role') && !strip.classList.contains('idea-step-strip--executing'),
            'settled: no live-region role, no executing skin — stale cards must not announce');
        const hiddenSteps = sanityFixture().paused[0].steps - STEPS_ON_THE_STRIP;
        console.assert(need(card.querySelector('.idea-steps-toggle'), 'the settled toggle').textContent.includes(`${hiddenSteps} more`),
            'settled: the toggle counts the sediment the strip does not own');
    }

    /** @param {HTMLElement} card */
    function assertSmallestTrail(card) {
        const settled = sanityFixture().paused[0];
        expandedIdeas.add(settled.id);
        paintedCard(settled, 'paused');
        const idxs = Array.from(card.querySelectorAll('.idea-trail-idx')).map(e => e.textContent);
        console.assert(idxs.join(',') === '#1', `settled: the smallest real trail — one row, #1 — got ${idxs.join(',')}`);
        expandedIdeas.delete(settled.id);
    }

    // MARK: the finished shelf — DONE cards wear the state, offer no lever, and stay out of every other lane
    function checkDonePaint() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const fixture = sanityDoneFixture();
        const card = paintedCard(fixture.done[0], 'done');
        host.append(card);
        console.assert(card.classList.contains('idea-card--done'), 'done: the card wears the finished lane');
        console.assert(card.querySelector('.idea-slot-badge--done')?.textContent.includes('DONE'), 'done: the chip names the verdict');
        console.assert(!card.querySelector('.idea-lever-btn'), 'done: a finished idea offers no pause lever — there is nothing left to stop');
        console.assert(!card.querySelector('.idea-slot-badge--held'), 'done: no HELD chip — the hold is a rotation lever');
        console.assert(card.querySelector('.idea-card-date').textContent.startsWith('finished'), 'done: the date reads "finished"');
        const strip = card.querySelector('.idea-step-strip');
        console.assert(Boolean(strip) && strip.textContent.includes('Final step'), 'done: the strip is labeled as the last one');
        console.assert(!strip.classList.contains('idea-step-strip--executing') && !strip.hasAttribute('role'),
            'done: a finished card announces nothing — it is history');
        const legacy = paintedCard({ ...fixture.done[1], done_at: undefined }, 'done');
        host.append(legacy);
        console.assert(legacy.querySelector('.idea-card-date').textContent.startsWith('finished'),
            'done: a done idea without its stamp still reads "finished"');
        updateTag(fixture);
        console.assert(tagEl.textContent.includes('2 done'), `done: the header tag counts the shelf — got ${tagEl.textContent}`);
        const held = { ...sanityDoneFixture(), project_pauses: { '/proj/x': true } };
        markHeld(held);
        console.assert(held.done[0].held === undefined, 'done: a held project leaves its finished ideas unmarked');
        host.remove();
        console.log('OK: checkDonePaint');
    }

    function checkSingleStepLedger() {
        withHost(host => {
            const idea = oneStepIdea();
            const card = host.appendChild(paintedCard(idea, 'rot'));
            expandedIdeas.add(idea.id);
            paintedCard(idea, 'rot');
            assertNoDoorForOneStep(card);
            expandedIdeas.delete(idea.id);
        });
        console.log('OK: checkSingleStepLedger');
    }

    /** @param {HTMLElement} card */
    function assertNoDoorForOneStep(card) {
        console.assert(card.querySelector('.idea-steps-toggle') === null, 'ledger: one step ever — no door that opens nothing');
        console.assert(card.querySelector('.idea-trail') === null, 'ledger: no region either, so no aria-controls dangles');
        console.assert(need(card.querySelector('.idea-step-strip-body'), 'the only step').textContent.includes('only'),
            'ledger: the single headline stays on the strip');
    }

    function checkTrailBorn() {
        withHost(host => {
            const card = host.appendChild(paintedCard(oneStepIdea(), 'rot'));
            assertSecondStepGrowsDoor(card);
        });
        console.log('OK: checkTrailBorn');
    }

    /** @param {HTMLElement} card */
    function assertSecondStepGrowsDoor(card) {
        const mini_subtasks = [{ id: 'o1', task: 'only' }, { id: 'o2', task: 'and another' }];
        const two = { ...oneStepIdea(), steps: mini_subtasks.length, mini_subtasks };
        const hiddenSteps = mini_subtasks.length - STEPS_ON_THE_STRIP;
        paintedCard(two, 'rot');
        console.assert(need(card.querySelector('.idea-steps-toggle'), 'the newborn door').textContent.includes(`${hiddenSteps} more`),
            'born: the second step grows the door');
        expandedIdeas.add(two.id);
        paintedCard(two, 'rot');
        console.assert(need(card.querySelector('.idea-trail-idx'), 'the newborn trail\'s first row').textContent === '#1',
            'born: the step that was the headline becomes #1 — nothing renumbers under the eye');
        expandedIdeas.delete(two.id);
    }

    function checkSubtaskEscaping() {
        withHost(host => {
            const idea = xssLedgerIdea();
            const card = host.appendChild(paintedCard(idea, 'rot'));
            console.assert(!card.querySelector('.idea-step-strip img'), 'esc: strip subtask text never reaches the DOM raw');
            expandedIdeas.add(idea.id);
            paintedCard(idea, 'rot');
            assertEscapedTrail(card);
            expandedIdeas.delete(idea.id);
        });
        console.log('OK: checkSubtaskEscaping');
    }

    /** @param {HTMLElement} card */
    function assertEscapedTrail(card) {
        const text = needText(card.querySelector('.idea-trail-text'), 'the older step\'s trail text');
        console.assert(!card.querySelector('.idea-trail img'), 'esc: trail subtask text never reaches the DOM raw');
        console.assert(text.includes('<img src=x'), 'esc: the payload is present as text — the check passes on presence, not absence');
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
        const running = runningIdea();
        withHost(host => {
            const card = host.appendChild(paintedCard(running, 'current'));
            expandedIdeas.add(running.id);
            assertGrownLedger(card);
            expandedIdeas.delete(running.id);
        });
        console.log('OK: checkDrawerSurvivesPoll');
    }

    /** @param {HTMLElement} card */
    function assertGrownLedger(card) {
        const running = runningIdea();
        const mini_subtasks = [...subtasksOf(running), { id: 'r4', task: 'step four' }];
        const grew = { ...running, steps: mini_subtasks.length, mini_subtasks };
        const hiddenSteps = mini_subtasks.length - STEPS_ON_THE_STRIP;
        paintedCard(grew, 'current');
        const rows = Array.from(card.querySelectorAll('.idea-trail-row')).map(r => r.textContent);
        console.assert(!need(card.querySelector('.idea-trail'), 'the open trail').hidden && rows.length === hiddenSteps,
            `poll: an open drawer stays open through a changing poll — got ${rows.length} rows`);
        assertRotatedTopRow(card, rows);
    }

    /** @param {HTMLElement} card @param {string[]} rows */
    function assertRotatedTopRow(card, rows) {
        console.assert(rows[0].includes(`#${rows.length}`) && rows[0].includes('Wire the toggle'),
            'poll: the previous newest rotates into the trail as its new top row');
        console.assert(need(card.querySelector('.idea-step-strip'), 'the repainted strip').textContent.includes('step four'),
            'poll: a changed newest subtask does repaint the strip');
        console.assert(need(card.querySelector('.idea-steps-toggle'), 'the toggle').textContent.includes(`${rows.length} more`),
            'poll: the door re-counts with the ledger');
    }

    function checkToggleRepaint() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const fixture = sanityFixture();
        cachePayloads(fixture);
        const card = paintedCard(fixture.paused[0], 'paused');
        host.append(card);
        toggleTrail(card.querySelector('.idea-steps-toggle'));
        console.assert(Boolean(card.querySelector('.idea-lever-btn')), 'toggle: the pause/resume lever survives the trail toggle');
        console.assert(card.querySelector('.idea-steps-toggle').getAttribute('aria-expanded') === 'true',
            'toggle: the flip lands on aria-expanded');
        expandedIdeas.delete(fixture.paused[0].id);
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

    /** @param {CSSStyleDeclaration} face */
    function pillHeightOk(face) {
        console.assert(face.height.endsWith('px'), `pillHeightOk: computed height is a px reading — read '${face.height}'`);
        switch (sanityKit.mode()) {
            case 'phone': return parseFloat(face.height) >= KIT_PILL_PHONE_FLOOR;
            case 'desktop': return face.height === KIT_PILL_HEIGHT;
        }
    }

    function checkEnginePaint() {
        paintEngine(sanityFixture());
        console.assert(!engineBtn.hidden, 'engine: the seat paints visible');
        console.assert(engineBtn.classList.contains('idea-lever') && engineBtn.querySelectorAll('.idea-lever-bulb').length === 1,
            'engine: the seat is the one control, bulb included');
        console.assert(!engineBtn.querySelector('.idea-lever-arrow'), 'engine: no door in the queue — you are already here');
        console.assert(engineToggle.textContent === 'Ideas' && engineToggle.getAttribute('aria-pressed') === 'false',
            `engine: running offers pause — got ${engineToggle.textContent}`);
        const pauseGlyph = engineBtn.querySelector('.idea-lever-glyph--pause');
        const playGlyph = engineBtn.querySelector('.idea-lever-glyph--play');
        console.assert(pauseGlyph instanceof Element && !pauseGlyph.hasAttribute('hidden') && playGlyph instanceof Element && playGlyph.hasAttribute('hidden'),
            'engine: the glyph pair rides the one component');
        const pillFace = getComputedStyle(need(engineBtn, 'engine seat'));
        console.assert(pillHeightOk(pillFace) && pillFace.borderRadius === KIT_PILL_RADIUS,
            'engine: the computed pill face is the kit\'s (32px, or the phone hit-area floor) — no page skin survives');
        const finishing = sanityRunningFixture();
        finishing.engine_paused = true;
        paintEngine(finishing);
        console.assert(engineToggle.textContent === 'Ideas · finishing…', `engine: paused with a live claim says finishing — got ${engineToggle.textContent}`);
        console.assert(engineToggle.getAttribute('aria-pressed') === 'true' && engineToggle.title.includes('finishing first')
            && engineBtn.classList.contains('idea-lever--held'),
            'engine: paused sets aria + the carrier + the grammar title');
        const parked = sanityFixture();
        parked.engine_paused = true;
        paintEngine(parked);
        console.assert(engineToggle.textContent === 'Ideas · paused', `engine: paused with no claim says paused — got ${engineToggle.textContent}`);
        console.log('OK: checkEnginePaint');
    }

    // MARK: the card chrome — cell.css's .cell; a lane paints INK only (the .btn contract, for cards)
    const CELL_CLASS = 'cell';
    const STILL_POSE_CLASS = `${CELL_CLASS}--still`;
    const FLAT_POSE_CLASS = `${CELL_CLASS}--flat`;
    const STILL_POSES = [`.${STILL_POSE_CLASS}:hover`, `.${FLAT_POSE_CLASS}:hover`];
    const CELL_FACE = ['background-color', 'border-top-color', 'border-top-width', 'border-top-style',
        'border-left-color', 'border-left-width', 'border-radius', 'box-shadow', 'transform'];
    /** the kit's room tokens, read with the face so a hover-only token still has to re-ink */
    const CELL_TOKENS = ['--cell-surface', '--cell-border', '--cell-shadow-rest', '--cell-shadow-lift'];
    /** what a light may answer — a lane's own wash is page ink, declared in LANES[lane].ink */
    const CELL_INK = ['background-color', 'border-top-color', 'border-left-color', 'box-shadow', ...CELL_TOKENS];
    const CELL_PROPS = [...CELL_FACE, ...CELL_TOKENS];
    const BARE_LANE = 'rot';
    /** @typedef {Record<string, string>} Readings */
    /** @typedef {{ canvas: string, nodes: Readings[] }} RoomFace */
    /** @typedef {{ light: RoomFace, dark: RoomFace }} RoomFaces */
    const KIT_SHEET = 'cell.css';
    const INLINE_SHEET = '(inline)';
    const CURRENT_LANE_RULE = '.idea-card--current';
    const BEACON_REST = '--beacon-rest';
    const BEACON_INK = '--beacon-ink';
    const COLOUR_LITERAL = /#[0-9a-f]{3,8}|rgba?\(/i;
    /** @type {Record<Lane, () => HTMLElement>} */
    const LANE_SEATS = {
        next: () => paintedCard({ ...sanityFixture().ideas[0], id: 'face-next' }, 'next'),
        current: () => paintedCard({ ...sanityRunningFixture().current, id: 'face-current' }, 'current'),
        paused: () => paintedCard({ ...sanityFixture().paused[0], id: 'face-paused' }, 'paused'),
        done: () => paintedCard({ ...sanityDoneFixture().done[0], id: 'face-done' }, 'done'),
        rot: () => paintedCard({ ...sanityFixture().ideas[1], id: 'face-rot' }, 'rot')
    };

    /** @param {LaneSpec} spec @returns {string} */
    function kitClassesOf(spec) { return spec.classes.split(' ').filter(name => name === CELL_CLASS || name.startsWith(`${CELL_CLASS}--`)).join(' '); }

    /** @param {Element} seat @param {string} classes @returns {HTMLElement} */
    function bareKitBeside(seat, classes) {
        const kit = document.createElement('div');
        kit.className = classes;
        seat.after(kit);
        return kit;
    }

    /** @param {HTMLElement} host @param {HTMLElement} seat @param {Lane} lane @returns {HTMLElement[]} */
    function seatAndKit(host, seat, lane) {
        host.append(seat);
        const kit = bareKitBeside(seat, kitClassesOf(laneSpec(lane)));
        console.assert(seat.isConnected && kit.isConnected, 'cell faces: a detached seat reads empty strings — the drift would pass green');
        return [seat, kit];
    }

    /** @param {HTMLElement} host @param {HTMLElement} seat @param {Lane} lane @returns {string[]} */
    function cellDrift(host, seat, lane) {
        const [node, kit] = seatAndKit(host, seat, lane);
        const mine = getComputedStyle(node), want = getComputedStyle(kit);
        const drift = CELL_FACE.filter(prop => mine.getPropertyValue(prop) !== want.getPropertyValue(prop));
        kit.remove();
        return drift.filter(prop => !LANES[lane].ink.includes(prop));
    }

    /** @param {HTMLElement} host @param {Lane} lane */
    function assertLaneFace(host, lane) {
        assertLane(lane);
        const drift = cellDrift(host, LANE_SEATS[lane](), lane);
        console.assert(drift.length === 0, `cell faces: the ${lane} lane drifts from the bare kit on ${drift.join(', ')}`);
    }

    function checkCellFaces() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        for (const lane of Object.keys(LANES)) assertLaneFace(host, /** @type {Lane} */ (lane));
        host.remove();
        console.log('OK: checkCellFaces');
    }

    // MARK: the card's rooms — one card, two lights; a lane's own ink is excluded per room, never asked to re-ink
    function checkCellRooms() {
        const faces = roomFacesByLane();
        for (const [lane, face] of Object.entries(faces)) assertLaneRooms(face, /** @type {Lane} */ (lane));
        const bare = faces[BARE_LANE];
        console.assert(bare !== undefined, `cell rooms: ${BARE_LANE} is a declared lane — the room's answer is read off it`);
        if (bare === undefined) return;
        sanityKit.assertRoomSplit(bare, CELL_INK);
        sanityKit.assertCardReads(bare, `${BARE_LANE} lane`);
        sanityKit.assertLightPinTwin(CELL_CLASS, CELL_PROPS);
        console.log(`OK: cell rooms (${sanityKit.ROOMS.join(' · ')} — ${Object.keys(LANES).length} lanes · ${sanityKit.ROOMS.length} rooms)`);
    }

    /** @returns {Record<Lane, RoomFaces>} */
    function roomFacesByLane() {
        /** @type {Partial<Record<Lane, RoomFaces>>} */ const faces = {};
        const lanes = /** @type {Lane[]} */ (Object.keys(LANES));
        for (const lane of lanes) faces[lane] = probeOfLane(lane);
        return /** @type {Record<Lane, RoomFaces>} */ (faces);
    }

    /** @param {Lane} lane @returns {RoomFaces} */
    function probeOfLane(lane) {
        return sanityKit.roomProbe(CELL_PROPS, host => seatAndKit(host, LANE_SEATS[lane](), lane));
    }

    /** @param {RoomFaces} face @param {Lane} lane */
    function assertLaneRooms(face, lane) {
        const ink = LANES[lane].ink;
        for (const room of sanityKit.ROOMS) {
            const [seat, kit] = face[room].nodes;
            const answered = seat !== undefined && kit !== undefined;
            console.assert(answered, `cell rooms: the ${lane} lane answered itself and the bare kit in the ${room} room`);
            if (!answered) continue;
            const drift = CELL_PROPS.filter(prop => !ink.includes(prop) && seat[prop] !== kit[prop]);
            console.assert(drift.length === 0, `cell rooms: the ${lane} lane is the bare kit in the ${room} room — differs on ${drift.join(', ')}`);
        }
    }

    function assertLaneClassesLeadWithKit() {
        console.assert(Object.values(LANES).every(spec => spec.classes.startsWith(`${CELL_CLASS} `)),
            'cell: every lane class leads with the kit class — paintedCard writes className wholesale');
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture @param {(list: HTMLElement) => void} check */
    function withPaintedQueue(fixture, check) {
        const list = need(listEl, '#ideasList');
        const savedHtml = list.innerHTML, savedPainted = painted;
        paint(fixture);
        try { check(list); } finally { list.innerHTML = savedHtml; painted = savedPainted; }
    }

    function assertPaintedCardsWearCell() {
        withPaintedQueue(sanityFixture(), list => {
            const cards = list.querySelectorAll('.idea-card');
            console.assert(cards.length > 0 && [...cards].every(card => card.classList.contains(CELL_CLASS)),
                `cell: a painted queue keeps the kit class on all ${cards.length} cards — the repaint never wipes it`);
        });
    }

    function assertSettledCardsWearFlatPose() {
        withPaintedQueue(sanityDoneFixture(), list => {
            const settled = list.querySelectorAll('.idea-card--paused, .idea-card--done');
            console.assert(settled.length > 0 && [...settled].every(card => card.classList.contains(FLAT_POSE_CLASS)),
                `cell: every parked or finished card wears the kit's flat pose — the repaint never wipes it (${settled.length} settled)`);
        });
    }

    /** @returns {string[]} */
    function sheetOrder() {
        return [...document.styleSheets].map(sheet => {
            const node = sheet.ownerNode;
            return node instanceof HTMLLinkElement ? node.href.slice(node.href.lastIndexOf('/') + 1) : INLINE_SHEET;
        });
    }

    function assertKitSheetLoadsFirst() {
        const order = sheetOrder();
        const kit = order.indexOf(KIT_SHEET);
        console.assert(kit !== -1 && kit < order.indexOf(INLINE_SHEET),
            `cell: ${KIT_SHEET} loads before the page's own <style> — the page's ink wins by source order (got ${order.join(' → ')})`);
    }

    /** @returns {CSSStyleRule[]} */
    function inlineRules() {
        const sheet = [...document.styleSheets].find(s => s.ownerNode instanceof HTMLStyleElement);
        if (!sheet) throw new Error('cell: the page\'s inline <style> was not found — the scan would read nothing and pass green');
        return [...sheet.cssRules].map(rule => /** @type {CSSStyleRule} */ (rule)).filter(rule => Boolean(rule.selectorText));
    }

    /** @param {string} file @returns {CSSStyleRule[] | null} */
    function linkedRules(file) {
        const sheet = [...document.styleSheets].find(s => s.ownerNode instanceof HTMLLinkElement && s.ownerNode.href.endsWith(file));
        if (!sheet) throw new Error(`cell: ${file} is not linked — the page lost a kit sheet`);
        try {
            return [...sheet.cssRules].map(rule => /** @type {CSSStyleRule} */ (rule)).filter(rule => Boolean(rule.selectorText));
        } catch (error) {
            if (error instanceof DOMException) return null;
            throw error;
        }
    }

    /** @param {CSSStyleRule} rule @returns {string[]} */
    function selectorsOf(rule) { return rule.selectorText.split(',').map(s => s.trim()); }

    /** @param {CSSStyleRule[]} sheet @returns {CSSStyleRule[]} */
    function hoverInkRules(sheet) {
        return sheet.filter(rule => selectorsOf(rule).some(s => s.includes(':hover'))
            && [...rule.style].some(prop => prop === 'transform' || prop === 'box-shadow'));
    }

    /** @param {CSSStyleRule[]} sheet @returns {CSSStyleRule[]} */
    function stillRules(sheet) {
        return sheet.filter(rule => selectorsOf(rule).some(s => s.includes(':hover')) && rule.style.transform === 'none');
    }

    /** @param {CSSStyleRule[]} kit */
    function assertKitDeclaresStillPoses(kit) {
        const poses = stillRules(kit).map(selectorsOf);
        console.assert(STILL_POSES.every(pose => poses.some(parts => parts.includes(pose))),
            `cell: the kit declares both still poses — got ${poses.flat().join(' | ') || 'no :hover rule declaring transform: none'}`);
    }

    function assertStillPoses() {
        console.assert(hoverInkRules(inlineRules()).length === 0,
            'cell: the page sheet declares no transform or box-shadow inside a :hover rule — the lift is the kit\'s, never the page\'s');
        const kit = linkedRules(KIT_SHEET);
        if (kit === null) { console.log('SKIP: the still poses — this engine refuses a linked sheet\'s cssRules (file://)'); return; }
        assertKitDeclaresStillPoses(kit);
    }

    function assertBeaconMirror() {
        const lane = inlineRules().find(rule => rule.selectorText === CURRENT_LANE_RULE);
        if (lane === undefined) throw new Error(`cell: the ${CURRENT_LANE_RULE} lane rule is missing — the beacon mirror scan would read nothing`);
        const declared = lane.style.getPropertyValue(BEACON_REST);
        const shadow = lane.style.getPropertyValue('box-shadow');
        const ownInk = lane.style.cssText;
        const restShadow = `var(${BEACON_REST})`;
        console.assert(declared.includes(BEACON_INK) && shadow === restShadow && !COLOUR_LITERAL.test(ownInk),
            `cell: the RUNNING card wears the beacon's ink and no colour of its own — its rest shadow rides ${BEACON_REST}, the pulse swaps no layer`);
    }

    function checkCellContract() {
        assertLaneClassesLeadWithKit();
        assertPaintedCardsWearCell();
        assertSettledCardsWearFlatPose();
        assertKitSheetLoadsFirst();
        assertStillPoses();
        assertBeaconMirror();
        console.log('OK: checkCellContract');
    }

    /** @returns {{ tick: (n: number) => void, restore: () => void }} */
    function captureTicker() {
        const real = window.setInterval;
        let tickFn = /** @type {() => void} */ (() => {});
        window.setInterval = fn => { tickFn = /** @type {() => void} */ (fn); return 0; };
        return { tick: n => { for (let i = 0; i < n; i += 1) tickFn(); }, restore: () => { window.setInterval = real; } };
    }

    /** @param {Element | null} candidate @param {string} what @returns {HTMLElement} */
    function need(candidate, what) { if (!(candidate instanceof HTMLElement)) throw new Error('ideas sanity: missing ' + what); return candidate; }

    /** @param {Element | null} candidate @param {string} what @returns {string} */
    function needText(candidate, what) {
        const text = need(candidate, what).textContent;
        if (text === null) throw new Error(`ideas sanity: ${what} carries no text`);
        return text;
    }

    async function checkCountdownWiring() {
        const realFetch = window.fetch, liveCountdown = countdown;
        let calls = 0;
        window.fetch = /** @type {typeof fetch} */ (/** @type {unknown} */ (() => {
            calls += 1;
            return Promise.resolve({ ok: true, json: () => Promise.resolve(sanityFixture()) });
        }));
        const host = document.createElement('div');
        host.innerHTML = chipBtn.outerHTML;
        document.body.append(host);
        const chip = need(host.firstElementChild, 'chip'), digits = need(chip.querySelector('.countdown-chip-digits'), 'digits');
        const timer = captureTicker();
        let poll = Promise.resolve();
        try {
            countdown = chipFactory(chip, pollSeconds, { digits, onZero: () => { poll = refresh(); } });
            countdown.start();
            timer.tick(pollSeconds);
            console.assert(calls === 1, `wiring: one period fires exactly one fetch — got ${calls}`);
            await poll;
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

    async function checkToggleResets() {
        const realFetch = window.fetch, realAlert = window.alert;
        let alerts = 0;
        window.fetch = () => Promise.reject(new Error('network down'));
        window.alert = () => { alerts += 1; };
        try {
            const ideaBtn = document.createElement('button');
            ideaBtn.dataset.instance = '/proj/x';
            ideaBtn.dataset.id = 'a';
            ideaBtn.setAttribute('aria-pressed', 'false');
            await toggleIdeaState(ideaBtn);
            console.assert(!ideaBtn.disabled, 'toggle: a rejected per-idea POST re-enables the lever');
            engineToggle.disabled = false;
            await toggleEngine();
            console.assert(!engineToggle.disabled, 'engine: a rejected engine POST re-enables the lever');
            console.assert(alerts === 2, `toggle: each failure asks for attention — got ${alerts}`);
        } finally {
            window.fetch = realFetch;
            window.alert = realAlert;
        }
        console.log('OK: checkToggleResets');
    }

    const SANITY_CHECKS = [
        checkWireGate, checkFailedStepPaint, checkOutcomePaint, checkLaneSplit, checkZonePaint, checkQueuePaint,
        checkCardPaint, checkBeaconOnCurrentEntry, checkRunningPaint, checkStateButtons, checkHeldPaint, checkDonePaint,
        checkTrail, checkTrailCut, checkTrailBorn, checkSettledLanes, checkSingleStepLedger, checkSubtaskEscaping,
        checkStillPoll, checkDrawerSurvivesPoll, checkToggleRepaint, checkTagCounts, checkEnginePaint, checkCellFaces,
        checkCellRooms, checkCellContract, checkCountdownWiring, checkToggleResets,
    ];

    async function sanityCheckList() {
        console.assert(SANITY_CHECKS.every(check => typeof check === 'function'), 'sanity: SANITY_CHECKS carries runnable checks only');
        sanityKit.checkViewport();
        for (const check of SANITY_CHECKS) await check();
    }

    // MARK: the door's face — the mirror is the only source of truth
    const SANITY_TITLE = 'Self-check';
    const SANITY_HINT = 'Hermetic — no network.';
    const SANITY_CHIP_TITLE = 'Self-check — no polling';
    const SANITY_PASS_TITLE = 'All checks passed';
    const SANITY_FAIL_TITLE = 'Self-check failed';
    const APP_NAME = 'openloop';

    /** @returns {string} */
    function sanityCadence() { return `sanity · ${window.innerWidth}px · ${sanityKit.mode()}`; }

    /** @param {string} state */
    function restSanityChrome(state) {
        need(chipBtn, 'chip').title = SANITY_CHIP_TITLE;
        need(engineBtn, 'engine seat').hidden = true;
        need(tagEl, 'queue tag').textContent = state;
        document.title = `${state} · ${APP_NAME}`;
    }

    /** @param {string} title @param {string} [reason] */
    function paintSanityPose(title, reason) {
        const chrome = { title, hints: [SANITY_HINT], cadence: sanityCadence() };
        const html = placeholderModule.html(reason === undefined
            ? { pose: 'loading', ...chrome }
            : { pose: 'fail', ...chrome, msg: reason });
        console.assert(typeof html === 'string' && html !== '', 'sanity: the placeholder kit paints markup, never nothing');
        need(listEl, 'queue list').innerHTML = html;
    }

    function paintSanityVerdict() {
        const mirror = sanityKit.mustFind(document, '#sanity', 'sanity').textContent;
        if (mirror === null) throw new Error('sanity: #sanity carries no text — the mirror never wrote, so there is no verdict to read');
        const verdict = sanityKit.verdictOf(mirror);
        console.assert(verdict.passed || typeof verdict.reason === 'string', 'sanity: a failed verdict names its wound');
        if (verdict.passed) { paintSanityPose(SANITY_PASS_TITLE); restSanityChrome(SANITY_PASS_TITLE); return; }
        paintSanityFailure(verdict.reason);
    }

    /** @param {string} reason */
    function paintSanityFailure(reason) {
        paintSanityPose(SANITY_FAIL_TITLE, reason);
        restSanityChrome(SANITY_FAIL_TITLE);
    }

    /** @returns {typeof fetch} */
    function hermeticFetch() {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ ((/** @type {RequestInfo | URL} */ url) => Promise.resolve({
            ok: true, status: 200, json: async () => (String(url).includes('/engine') ? { paused: false } : sanityFixture())
        })));
    }

    async function runSanityChecks() {
        restSanityChrome(SANITY_TITLE);
        paintSanityPose(SANITY_TITLE);
        try { await sanityKit.run(sanityCheckList, hermeticFetch); }
        catch (error) {
            paintSanityFailure(`A check threw — ${error instanceof Error ? error.message : String(error)}`);
            throw error;
        }
        paintSanityVerdict();
    }

    if (sanityDoorOpen) { runSanityChecks(); return; }
    startPolling();
    paintLoading();
    refresh();
})();
