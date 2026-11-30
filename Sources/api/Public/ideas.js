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
    const RAIL = 'header.hdr';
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
    let queueSec, queueNote, track, trackLane, seatLine, pausedSec, pausedCaption, pausedCards;
    let doneSec, doneCaption, doneCards, elsewhereSec, elsewhereCaption, elsewhereCards;
    /** @typedef {{ reducedMotion: () => boolean }} PanelKit */
    const panel = /** @type {Window & { OpenLoopPanel: PanelKit }} */ (/** @type {unknown} */ (window)).OpenLoopPanel;
    if (!panel) throw new Error('ideas: panel.js failed to load — the reveal\'s motion policy is required wiring, not an optional skin');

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
        assertRunningLane(data);
        data.ideas.forEach(assertIdeaShape);
        data.paused.forEach(assertIdeaShape);
        for (const idea of data.done) {
            assertIdeaShape(idea);
            if (idea.state !== 'done') {
                throw new Error('Server sent a non-done idea in the finished lane.');
            }
        }
    }

    // MARK: the running lane — every live seat in the pool, this machine's and the fleet's; the elsewhere shelf reads it
    /** @param {{ running?: FixtureIdea[], current?: FixtureIdea }} data — the lane as the gate expects it; the throws name what it rejects */
    function assertRunningLane(data) {
        if (!Array.isArray(data.running)) {
            throw new Error('Server sent a malformed running lane.');
        }
        data.running.forEach(assertRunningIdea);
        const current = data.current;
        if (current && !data.running.some(idea => idea.id === current.id)) {
            throw new Error('Server sent a current idea outside the running lane.');
        }
    }

    /** @param {FixtureIdea} idea */
    function assertRunningIdea(idea) {
        assertIdeaShape(idea);
        if (idea.state !== 'running') throw new Error('Server sent a non-running idea in the running lane.');
        if (typeof idea.claimed_by !== 'string' || idea.claimed_by === '') {
            throw new Error('Server sent a running idea without its claim owner.');
        }
        if (typeof idea.live !== 'boolean') throw new Error('Server sent a running idea without its liveness.');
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
        if (idea.last_executed_at !== undefined && typeof idea.last_executed_at !== 'number') {
            throw new Error('Server idea field `last_executed_at` is not a number.');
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

    // MARK: the track cut — one lane, left → right: the idea that ran just before · the seat · [0] as UP NEXT · the rest in server order
    /** @typedef {{ before?: FixtureIdea, current?: FixtureIdea, upcoming: FixtureIdea[] }} TrackCut */
    const NEVER_RAN = -Infinity;

    /** @param {FixtureIdea} idea */
    function ranAt(idea) {
        if (idea.last_executed_at === undefined) return NEVER_RAN;
        return idea.last_executed_at;
    }

    /** @param {FixtureIdea[]} ideas @returns {FixtureIdea | undefined} */
    function newestRan(ideas) {
        const [first, ...rest] = ideas.filter(idea => idea.last_executed_at !== undefined);
        if (first === undefined) return undefined;
        return rest.reduce((newest, idea) => ranAt(idea) > ranAt(newest) ? idea : newest, first);
    }

    /** @param {{ ideas: FixtureIdea[], current?: FixtureIdea }} data @returns {TrackCut} */
    function trackOf(data) {
        assertIdeas(Array.isArray(data.ideas), 'trackOf: the cut reads the wire\'s ideas array');
        const [head] = data.ideas;
        const lastRun = newestRan(data.ideas);
        const before = lastRun === head ? undefined : lastRun;
        return { before, current: data.current, upcoming: data.ideas.filter(idea => idea !== before) };
    }

    // MARK: card paint — every lane maps explicitly; Record<Lane,…> flags a gap at check time, assertLane at run time
    /** @typedef {'before'|'next'|'current'|'elsewhere'|'paused'|'done'|'rot'} Lane */
    /** @typedef {{ classes: string, badge: string, ink: string[] }} LaneSpec */

    /** @type {Record<Lane, LaneSpec>} */
    const LANES = {
        before: {
            classes: 'cell idea-card',
            badge: '<span class="idea-slot-badge idea-slot-badge--before">LAST TURN</span>',
            ink: []
        },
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
        rot: { classes: 'cell idea-card', badge: '', ink: [] },
        // the elsewhere shelf: alive, but another machine's turn — no seat, no beacon, no lever, and the kit's own shadow
        elsewhere: {
            classes: 'cell idea-card idea-card--elsewhere',
            badge: '<span class="idea-slot-badge idea-slot-badge--elsewhere" title="Running on another machine — pause it there, or wait for the turn to finish."><span class="idea-ring" aria-hidden="true"></span>RUNNING ELSEWHERE</span>',
            ink: ['background-color', 'border-left-color', 'border-left-width']
        }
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

    // the JS twin of IdeaHandler.swift's machineLabelPrefix / machineLabelIdLength — ONE spelling of a holder, two languages
    const MACHINE_LABEL_PREFIX = 'machine · ';
    const MACHINE_LABEL_ID_LENGTH = 4;

    /** @param {string} claimedBy */
    function holderLabel(claimedBy) {
        return `${MACHINE_LABEL_PREFIX}${claimedBy.slice(0, MACHINE_LABEL_ID_LENGTH)}`;
    }

    /** a seat in the running lane — assertRunningIdea guarantees its owner @typedef {FixtureIdea & { claimed_by: string }} ClaimedIdea */

    /** the owner chip — only the elsewhere lane names a holder: this machine's own seat is the page's, not a stranger's
     * @param {ClaimedIdea} idea @param {Lane} lane */
    function machineChipHtml(idea, lane) {
        if (lane !== 'elsewhere') return '';
        return `<span class="idea-card-machine" title="${esc(idea.claimed_by)}">${esc(holderLabel(idea.claimed_by))}</span>`;
    }

    function dateChipHtml(idea, lane) {
        // TODO(runtimer kit): `since` now has two consumers (mine + elsewhere) — promote it to a kit pose if a third appears; until then one helper, one tense
        if (lane === 'current' || lane === 'elsewhere') return sinceChipHtml(idea);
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
        return dateChipHtml(idea, lane) + trailToggleHtml(idea) + stateBtnHtml(idea, lane);
    }

    /** the claim time on whichever machine holds the turn — this machine's seat and the elsewhere shelf both read it
     * @param {FixtureIdea} idea @returns {string} */
    function sinceChipHtml(idea) {
        if (!idea.last_executed_at) return '';
        return `<span class="idea-card-date" title="the claim time on the machine holding the turn">since ${esc(fmtClock(idea.last_executed_at))}</span>`;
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

    /** @param {FixtureIdea} idea @param {Lane} lane @returns {string} */
    function stateBtnHtml(idea, lane) {
        assertState(idea.state);
        // nothing on the elsewhere card is actionable here — no lever to deaden (the server's 409 is the second line)
        if (idea.state === 'done' || lane === 'elsewhere') return '';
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
        paintSlot(card.querySelector('.idea-card-meta-left'), spec.badge + machineChipHtml(idea, lane) + heldChipHtml(idea) + wfChipHtml(idea) + projectChipHtml(idea));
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
        rememberOpen();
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

    // MARK: the memory — the open cards (the kit is optional: ideas.html loads none)
    /** @typedef {{ read: () => Record<string, unknown>, patch: (partial: Record<string, unknown>) => void }} MemoryKit */
    /** @typedef {{ restore: (stored: unknown) => void }} IdeasMemory */
    const stateKit = /** @type {Window & { OpenLoopState?: MemoryKit }} */ (/** @type {unknown} */ (window)).OpenLoopState;
    const OPEN = 'open';
    (/** @type {Window & { OpenLoopIdeas: IdeasMemory }} */ (/** @type {unknown} */ (window))).OpenLoopIdeas = { restore: restoreOpen };

    /** @param {unknown} stored @returns {string[]} */
    function openIdsOf(stored) {
        if (stored === undefined) return [];
        const whole = Array.isArray(stored) && stored.every(id => typeof id === 'string');
        console.assert(whole, `open: the stored list is not a list of ids — healed to closed — read '${String(JSON.stringify(stored)).slice(0, 60)}'`);
        return whole ? [...new Set(/** @type {string[]} */ (stored))] : [];
    }

    /** @param {unknown} stored */
    function restoreOpen(stored) {
        expandedIdeas.clear();
        for (const id of openIdsOf(stored)) expandedIdeas.add(id);
        for (const [id, card] of Object.entries(cards)) if (payloadById.has(id)) repaintTrail(card, id);
        rememberOpen();
        revealOnPaint = expandedIdeas.size > 0;
    }

    function rememberOpen() {
        if (!stateKit) return;
        const list = [...expandedIdeas];
        if (JSON.stringify(stateKit.read()[OPEN]) === JSON.stringify(list)) return;
        stateKit.patch({ [OPEN]: list });
        console.assert(JSON.stringify(stateKit.read()[OPEN]) === JSON.stringify(list), `open: rememberOpen() wrote the open list to the model — read '${JSON.stringify(stateKit.read()[OPEN])}'`);
    }

    // /api/ideas answers the whole queue in one response — the prune reads an id absent from the payload as gone; a paged road would close cards silently
    function pruneOpen() {
        for (const id of expandedIdeas) if (!payloadById.has(id)) expandedIdeas.delete(id);
        rememberOpen();
    }

    // MARK: the landing reveal — the ONE move the page owns: a restored open card lands under the rail on the paint that restored it, once (the track's revealSeat owns the other axis)
    const OPEN_TRAIL = '.idea-trail:not([hidden])'; // the open state IS the trail's missing `hidden` (trailHtml) — never a second flag
    const REVEAL_GAP_PX = 16; // design's air under the seam: the card's own top inset, two 8-pt units, and a 6px sliver of the card above it
    let revealOnPaint = false; // armed by restoreOpen(), spent by the next paint, whatever its pose — one restore, one attempt

    function revealOpenCard() {
        if (!revealOnPaint) return;
        revealOnPaint = false; // spent whatever happens next — a hidden pane, an empty pose or a failed one never re-arms it
        if (listEl.hidden) return; // a hidden pane reads zero rects — a later swap to ideas opens at its top
        const trail = listEl.querySelector(OPEN_TRAIL);
        if (trail === null) return; // pruneOpen() closed every remembered card, or the remembered one hides no steps — this paint carries no open face to land on
        landUnderRail(cardOfTrail(trail));
    }

    /** @param {Element} trail @returns {HTMLElement} — the paint slots every trail inside its own card (paintedCard); a bare trail is a broken paint */
    function cardOfTrail(trail) {
        const card = trail.closest('.idea-card');
        if (!(card instanceof HTMLElement)) throw new Error('reveal: the open trail rides outside a card — the paint slots every trail inside one');
        return card;
    }

    /** @param {HTMLElement} card */
    function landUnderRail(card) {
        assertIdeas(card.isConnected, 'reveal: the landing reads a laid-out card — a detached one carries no rects to land on');
        const rail = document.querySelector(RAIL);
        if (!(rail instanceof HTMLElement)) throw new Error(`reveal: ${RAIL} is missing — the rail is required wiring, not an optional skin`);
        // a landing is a placement, not a journey: 'instant' like the host's own page open, and the rail's live height on the frame it lands
        window.scrollTo({ top: card.getBoundingClientRect().top + window.scrollY - rail.offsetHeight - REVEAL_GAP_PX, behavior: 'instant' });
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
        buildTrack();
        buildElsewhereSection();
        buildDoneSection();
        buildPausedSection();
        listEl.append(queueSec, elsewhereSec, doneSec, pausedSec, el('p', 'ideas-stage2', 'One idea at a time · round-robin · least-recently-touched first — the runner works while you don’t.'));
    }

    // MARK: the rotation track — the scroller and its lane are built once (buildTrack); a poll only re-orders the lane in place (settleLane)
    const TRACK_LABEL = 'Idea rotation track';
    const IDLE_SEAT = 'idle';
    const SEAT_SELECTOR = '.idea-card--current, .idea-seat-idle';
    const RESIZE_REVEAL_MS = 150;

    function buildTrack() {
        track = el('div', 'idea-track');
        track.tabIndex = 0;
        track.setAttribute('role', 'region');
        track.setAttribute('aria-label', TRACK_LABEL);
        trackLane = track.appendChild(el('div', 'idea-track-lane'));
        seatLine = trackLane.appendChild(buildSeatLine());
        queueSec = el('div');
        queueNote = queueSec.appendChild(el('p', 'idea-none-queued'));
        queueSec.append(track);
    }

    function buildSeatLine() {
        const seat = el('div', 'idea-seat-idle', '⏳ Between ideas — the next tick (~60 s) claims the least-recently-touched.');
        seat.setAttribute('role', 'status');
        return seat;
    }

    function buildElsewhereSection() {
        elsewhereSec = el('div', 'idea-elsewhere-divider');
        elsewhereSec.hidden = true;
        elsewhereCaption = el('div', 'idea-lane-caption');
        elsewhereCaption.title = 'These ideas rejoin this machine\'s rotation when their turns end.';
        elsewhereCards = el('div', 'idea-elsewhere-cards');
        elsewhereSec.append(elsewhereCaption, elsewhereCards);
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

    /** @param {TrackCut} cut @returns {{ nodes: HTMLElement[], seat: HTMLElement }} */
    function trackNodes(cut) {
        const [head, ...rest] = cut.upcoming;
        const before = cut.before ? [paintedCard(cut.before, 'before')] : [];
        const seat = cut.current ? paintedCard(cut.current, 'current') : seatLine;
        const next = head ? [paintedCard(head, 'next')] : [];
        return { nodes: [...before, seat, ...next, ...rest.map(i => paintedCard(i, 'rot'))], seat };
    }

    /** @param {TrackCut} cut @param {{ ideas: FixtureIdea[], done: FixtureIdea[], paused: FixtureIdea[] }} data */
    function paintQueue(cut, data) {
        const leftCards = cut.before === undefined ? 0 : 1;
        assertIdeas(cut.upcoming.length + leftCards === data.ideas.length,
            `paintQueue: the cut deals every queued idea once — ${cut.upcoming.length} right of the seat, ${leftCards} left, ${data.ideas.length} queued`);
        paintQueueNote(cut, data);
        const { nodes, seat } = trackNodes(cut);
        settleLane(nodes);
        revealSeat(seat);
    }

    /** @param {TrackCut} cut @param {{ running: FixtureIdea[], current?: FixtureIdea, done: FixtureIdea[], paused: FixtureIdea[] }} data */
    function paintQueueNote(cut, data) {
        const elsewhere = elsewhereOf(data).length;
        const below = [elsewhere && `${elsewhere} running elsewhere`, data.done.length && `${data.done.length} finished`,
            data.paused.length && `${data.paused.length} paused`].filter(Boolean).join(', ');
        queueNote.hidden = Boolean(cut.upcoming.length || cut.current);
        queueNote.textContent = `Nothing queued${below ? ` — ${below} below.` : '.'}`;
    }

    // TODO: a card a lane change MOVES is still re-inserted (its strip-in re-runs, a lever focused inside it blurs) — preserve focus and animation only if the flicker is reported
    /** @param {HTMLElement[]} nodes */
    function settleLane(nodes) {
        assertIdeas(new Set(nodes).size === nodes.length, 'settleLane: one node, one slot — the lane never holds a card twice');
        nodes.forEach((node, i) => {
            const at = trackLane.children[i];
            if (at === node) return;
            if (at === undefined) trackLane.append(node);
            else trackLane.insertBefore(node, at);
        });
        [...trackLane.children].slice(nodes.length).forEach(gone => gone.remove());
    }

    // MARK: the elsewhere shelf — running MINUS this machine's own seat: alive, listed, never claimable from here
    /** @param {{ running: FixtureIdea[], current?: FixtureIdea }} data @returns {FixtureIdea[]} */
    function elsewhereOf(data) {
        assertIdeas(Array.isArray(data.running), 'elsewhereOf: the shelf reads the wire\'s running array');
        return data.running.filter(idea => idea.id !== data.current?.id);
    }

    /** @param {FixtureIdea[]} seats */
    function paintElsewhere(seats) {
        elsewhereSec.hidden = !seats.length;
        if (elsewhereSec.hidden) return;
        elsewhereCaption.textContent = `── elsewhere · running on another machine (${seats.length}) ──`;
        elsewhereCards.replaceChildren();
        seats.forEach(idea => elsewhereCards.append(paintedCard(idea, 'elsewhere')));
    }

    // MARK: the finished shelf — DONE ideas, newest-finished first; the executor never schedules them again
    function paintDone(data) {
        doneSec.hidden = !data.done.length;
        if (doneSec.hidden) return;
        doneCaption.textContent = `── done · out of the rotation (${data.done.length}) ──`;
        doneCards.replaceChildren();
        data.done.forEach(i => doneCards.append(paintedCard(i, 'done')));
    }

    function paintPaused(data) {
        pausedSec.hidden = !data.paused.length;
        if (pausedSec.hidden) return;
        pausedCaption.textContent = `── paused · out of the rotation (${data.paused.length}) ──`;
        pausedCards.replaceChildren();
        data.paused.forEach(i => pausedCards.append(paintedCard(i, 'paused')));
    }

    // MARK: the reveal — the ONE move the track owns: the seat centred on the first paint and on every lane change, never on a still poll
    /** @param {HTMLElement} seat */
    function revealSeat(seat) {
        const key = seat === seatLine ? IDLE_SEAT : cardId(seat);
        const firstPaint = track.dataset.seat === undefined;
        const seatChanged = track.dataset.seat !== key;
        track.dataset.seat = key;
        if (firstPaint || (seatChanged && inScrollport(seat))) revealInTrack(seat);
    }

    /** @param {HTMLElement} card @returns {string} */
    function cardId(card) {
        const id = card.dataset.ideaId;
        if (id === undefined) throw new Error('cardId: a painted card carries no idea id — cardFor() sets it once and nothing clears it');
        return id;
    }

    /** @param {HTMLElement} seat */
    function inScrollport(seat) {
        const r = seat.getBoundingClientRect();
        const s = track.getBoundingClientRect();
        return r.right > s.left && r.left < s.right;
    }

    /** @param {HTMLElement} seat */
    function revealInTrack(seat) {
        assertIdeas(track.isConnected, 'revealInTrack: a detached scroller reads zero rects — the reveal needs the page\'s own track');
        const r = seat.getBoundingClientRect();
        const s = track.getBoundingClientRect();
        const seatCentre = r.left + r.width / 2;
        const trackCentre = s.left + track.clientWidth / 2;
        track.scrollTo({ left: track.scrollLeft + seatCentre - trackCentre, behavior: panel.reducedMotion() ? 'auto' : 'smooth' });
    }

    function revealSeatOnResize() {
        const trackIsLive = track !== undefined && track.isConnected;
        if (!trackIsLive) return;
        const seat = trackLane.querySelector(SEAT_SELECTOR);
        if (!(seat instanceof HTMLElement)) throw new Error('revealSeatOnResize: the lane carries neither a seated claim nor the idle chair — every paint leaves one');
        revealInTrack(seat);
    }

    function updateTag(data) {
        tagEl.title = 'Failures counted across every idea’s full micro-task history.';
        const parts = [`${data.ideas.length} queued`];
        if (data.current) parts.push('1 running');
        const elsewhere = elsewhereOf(data).length;
        if (elsewhere) parts.push(`${elsewhere} running elsewhere`);
        const failed = failedStepsOf(data);
        if (failed) parts.push(`${failed} failed step${failed === 1 ? '' : 's'}`);
        writeTagIfMoved([...parts, ...shelfCounts(data)].join(' · '));
    }

    /** the shelves' clauses, in the page's own order — a zero count says nothing
     * @param {{ done: FixtureIdea[], paused: FixtureIdea[] }} data */
    function shelfCounts(data) {
        return [data.done.length && `${data.done.length} done`, data.paused.length && `${data.paused.length} paused`]
            .filter(Boolean);
    }

    /** current rides running, so its steps are counted once — never twice
     * @param {{ ideas: FixtureIdea[], paused: FixtureIdea[], running: FixtureIdea[] }} data @returns {number} */
    function failedStepsOf(data) {
        return [...data.ideas, ...data.paused, ...data.running]
            .reduce((sum, idea) => sum + subtasksOf(idea).filter(failedStep).length, 0);
    }

    /** @param {string} text */
    function writeTagIfMoved(text) {
        if (tagEl.textContent !== text) tagEl.textContent = text;
    }

    function cachePayloads(data) {
        payloadById.clear();
        for (const idea of data.ideas) payloadById.set(idea.id, idea);
        for (const idea of data.paused) payloadById.set(idea.id, idea);
        for (const idea of data.done) payloadById.set(idea.id, idea);
        for (const idea of data.running) payloadById.set(idea.id, idea); // the elsewhere card's trail repaints from here
        if (data.current) payloadById.set(data.current.id, data.current);
    }

    function paint(data) {
        markHeld(data);
        const cut = trackOf(data);
        updateTag(data);
        paintEngine(data);
        cachePayloads(data);
        pruneOpen();
        if (isEmptyQueue(cut, data)) renderEmptyTotal();
        else paintLanes(cut, data);
        revealOpenCard(); // whatever the pose — the empty pose has no open trail, so it spends the attempt and moves nothing
    }

    /** @param {TrackCut} cut @param {{ running: FixtureIdea[], current?: FixtureIdea, done: FixtureIdea[], paused: FixtureIdea[] }} data */
    function isEmptyQueue(cut, data) {
        // a foreign live seat counts: a queue whose only idea works one desk away is not empty (the bug in its worst form)
        return !cut.upcoming.length && !cut.current && !data.paused.length && !data.done.length && !elsewhereOf(data).length;
    }

    /** @param {TrackCut} cut @param {{ ideas: FixtureIdea[], running: FixtureIdea[], current?: FixtureIdea, done: FixtureIdea[], paused: FixtureIdea[] }} data */
    function paintLanes(cut, data) {
        if (!painted) buildSkeleton();
        paintQueue(cut, data);
        paintElsewhere(elsewhereOf(data));
        paintDone(data);
        paintPaused(data);
        painted = true;
    }

    function markHeld(data) {
        const held = data.project_pauses;
        for (const idea of data.ideas) idea.held = held[idea.instance_id] === true;
        for (const idea of data.paused) idea.held = held[idea.instance_id] === true;
        for (const idea of data.running) idea.held = held[idea.instance_id] === true;
        if (data.current) data.current.held = held[data.current.instance_id] === true;
        // DONE ideas wear no HELD chip — the hold is a rotation lever, and their rotation is over
    }

    function renderEmptyTotal() {
        console.assert(expandedIdeas.size === 0, `open: the empty pose leaves nothing open — pruneOpen() runs before it — read ${[...expandedIdeas].join(',')}`);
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
    const fetchTimeoutMs = 5000;
    const queueEndpoint = '/api/ideas';
    const fleetEndpoint = '/api/instances';
    /** @param {string} endpoint */
    async function fetchJson(endpoint) {
        const response = await fetch(endpoint, { signal: AbortSignal.timeout(fetchTimeoutMs) });
        if (!response.ok) throw new Error(await serverReason(response));
        return response.json();
    }

    // Status, not content: the second .then argument swallows the fetch's own rejection alone — a count-contract throw stays unhandled and surfaces.
    /** @returns {Promise<void>} */
    function refreshUnreadCount() {
        return fetchJson(fleetEndpoint).then(data => switchKit.countUnread(document, data), () => {});
    }

    async function refresh() {
        refreshUnreadCount();
        try {
            const data = await fetchJson(queueEndpoint);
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
        revealOpenCard(); // the failed pose is a paint too — it spends the attempt, so a queue that arrives 30s later never yanks the page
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
        let resizeTimer = 0;
        window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = window.setTimeout(revealSeatOnResize, RESIZE_REVEAL_MS); });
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
    /** @typedef {{ key: 'running' | 'pass' | 'fail', title: string, chipTitle: string }} DoorState */
    /** @typedef {(() => void | Promise<void>)[]} CheckList */
    /** @typedef {{ mode: () => 'phone' | 'desktop', door: (spec: { seat: string, rest: (state: DoorState) => void, stub: () => typeof fetch, checks: CheckList, settle?: () => void | Promise<void> }) => Promise<void>, mustFind: (scope: ParentNode, selector: string, check: string) => HTMLElement, roomProbe: (props: string[], render: (host: HTMLElement) => Element[]) => RoomFaces, assertRoomSplit: (faces: RoomFaces, ink: string[], what: string) => void, assertCardReads: (faces: RoomFaces, what: string) => void, assertLightPinTwin: (kitClass: string, props: string[], what: string) => void, ROOMS: Room[] }} SanityKit */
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
     * @property {string} [claimed_by]
     * @property {boolean} [live]
     */

    /** the wire's own invariant, in fixtures too: `current` always rides `running` */
    const MY_CLAIM = 'this-machine';

    /** @returns {{ ideas: FixtureIdea[], paused: FixtureIdea[], done: FixtureIdea[], running: FixtureIdea[], current?: FixtureIdea, engine_paused: boolean, project_pauses: Record<string, boolean> }} */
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
            running: [],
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
        f.current = { ...claimed, state: 'running', last_executed_at: claimedAtMs, claimed_by: MY_CLAIM, live: true, steps: 3,
                      mini_subtasks: [{ id: 'r1', task: 'step one' }, { id: 'r2', task: 'step two', result: 'ok' }, { id: 'r3', task: 'Wire the toggle' }] };
        f.running = [f.current];
        return f;
    }

    /** this machine's seat AND a foreign one — the tag's `1 running · 1 running elsewhere` and the shelf, in one queue */
    function sanityElsewhereFixture() {
        const f = sanityRunningFixture();
        const [mine] = f.running; // the fixture's own seat — a foreign claim is the same shape with another owner
        f.running.push({ ...mine, id: 'theirs', text: 'theirs now', instance_id: '/proj/z', claimed_by: 'other-machine-42',
                         steps: 2, mini_subtasks: [{ id: 't1', task: 'Wiring the toggle' }, { id: 't2', task: 'Proving the trail', result: 'ok' }] });
        return f;
    }

    /** a foreign seat with NO local claim at all — the empty pose must never fire while it is lit */
    function sanityElsewhereOnlyFixture() {
        const f = sanityElsewhereFixture();
        f.ideas = [];
        f.paused = [];
        f.current = undefined;
        f.running.shift();
        return f;
    }

    function sanityElsewhereHeldFixture() {
        const f = sanityElsewhereFixture();
        f.project_pauses = { '/proj/z': true };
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
        assertQueueShape(sanityElsewhereFixture());
        assertRunningLaneRules();
        const ideas = sanityFixture().ideas;
        mustThrow('a null current seat — the wire omits the key, never null', () => assertQueueShape({ ...sanityFixture(), current: null }));
        mustThrow('an unknown state — no silent parking', () => assertQueueShape({ ...sanityFixture(), ideas: ideas.map(i => ({ ...i, state: 'archived' })) }));
        mustThrow('a missing finished list', () => { const { done: _, ...bare } = sanityFixture(); assertQueueShape(bare); });
        mustThrow('a non-array finished list', () => assertQueueShape({ ...sanityFixture(), done: null }));
        mustThrow('a rotating idea in the finished lane', () => assertQueueShape({ ...sanityFixture(), done: [ideas[0]] }));
        mustThrow('a steps count that contradicts its micro-task ledger', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[1], steps: 1 }] }));
        mustThrow('a missing required key', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[0], steps: undefined }] }));
        mustThrow('a null claim stamp — the wire omits the key, never null', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[1], last_executed_at: null }] }));
        mustThrow('a non-numeric claim stamp', () => assertQueueShape({ ...sanityFixture(), ideas: [{ ...ideas[1], last_executed_at: 'soon' }] }));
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

    /** the running lane's own promises — one wire lie per line, each failing loud instead of painting a wrong lane */
    function assertRunningLaneRules() {
        const seat = sanityElsewhereFixture();
        const { running: _, ...bare } = seat;
        mustThrow('a missing running lane', () => assertQueueShape(/** @type {*} */ (bare)));
        mustThrow('a null running lane', () => assertQueueShape({ ...seat, running: null }));
        mustThrow('a non-running idea in the running lane', () => assertQueueShape({ ...seat, running: [seat.ideas[0]] }));
        mustThrow('a running idea without its claim owner', () => assertQueueShape({ ...seat, running: [{ ...seat.current, claimed_by: undefined }] }));
        mustThrow('a running idea whose owner is an empty string', () => assertQueueShape({ ...seat, running: [{ ...seat.current, claimed_by: '' }] }));
        mustThrow('a running idea without its liveness', () => assertQueueShape({ ...seat, running: [{ ...seat.current, live: undefined }] }));
        mustThrow('a current idea outside the running lane', () => assertQueueShape({ ...seat, running: [seat.running[1]] }));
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

    // MARK: the track's checks — the cut is pure; the lane, the geometry and the reveal each own their host (a detached scroller reads zeros)
    const OVERFLOW_RECRUITS = 6;
    const SCROLL_PARKED = 120;
    const TRACK_CARD_W_PX = 336;
    const TRACK_CARD_W_PHONE_MIN_PX = 240;
    const PHONE_PEEK_MIN_PX = 40;
    const EDGE_TOLERANCE_PX = 0.5;
    const CENTRE_TOLERANCE_PX = 1;
    const TICK_MS = 1000;
    const RETIRE_AFTER_CLAIM_MS = 1;
    const REVEAL_TICKS = 4;

    /** @param {string} id @param {number} [ranAtMs] */
    function stamped(id, ranAtMs) {
        const idea = { ...sanityFixture().ideas[0], id };
        if (ranAtMs !== undefined) idea.last_executed_at = ranAtMs;
        return idea;
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture @param {number} count */
    function withRecruits(fixture, count) {
        fixture.ideas.push(...Array.from({ length: count }, (_, i) => stamped(`r${i + 1}`)));
        return fixture;
    }

    /** @param {TrackCut} cut @returns {string} */
    function cutSignature(cut) {
        const id = idea => idea === undefined ? '-' : idea.id;
        const queue = cut.upcoming.length === 0 ? '-' : cut.upcoming.map(i => i.id).join(',');
        return `${id(cut.before)} · ${id(cut.current)} · ${queue}`;
    }

    function checkTrackCut() {
        const cut = cutSignature(trackOf(sanityFixture()));
        console.assert(cut === 'b · - · a,c', `track: the newest stamp takes the left slot, [0] leads the right side in server order — got ${cut}`);
        const live = cutSignature(trackOf(sanityRunningFixture()));
        console.assert(live === 'b · a · c', `track: a live claim takes the seat — the lane reads before · current · next — got ${live}`);
        const unseated = cutSignature(trackOf({ ...sanityRunningFixture(), current: undefined }));
        console.assert(unseated === 'b · - · c', `track: no live claim — the seat line takes the center — got ${unseated}`);
        assertHeadEdges();
        assertStampEdges();
        assertShelvesStayOut();
        console.log('OK: checkTrackCut');
    }

    function assertHeadEdges() {
        const never = cutSignature(trackOf({ ideas: [stamped('n1'), stamped('n2'), stamped('n3')] }));
        console.assert(never === '- · - · n1,n2,n3', `track: nothing ever ran — no left card, the queue verbatim — got ${never}`);
        const solo = cutSignature(trackOf({ ideas: [stamped('solo', 900)] }));
        console.assert(solo === '- · - · solo', `track: one idle idea that ran last is the head → UP NEXT wins, no left card — got ${solo}`);
        const led = cutSignature(trackOf({ ideas: [stamped('A', 999), stamped('B', 100), stamped('C')] }));
        console.assert(led === '- · - · A,B,C', `track: a head that ran last keeps its slot — UP NEXT is the stronger claim, no card duplicates — got ${led}`);
    }

    function assertStampEdges() {
        const foreign = cutSignature(trackOf({ ideas: [stamped('B'), stamped('A', 100), stamped('C', 10)] }));
        console.assert(foreign === 'A · - · B,C', `track: the left slot is the newest stamp wherever the server parked it — rotation() parks foreign-claimed projects at the tail whatever their stamp, so a tail scan would name C — got ${foreign}`);
        const tied = cutSignature(trackOf({ ideas: [stamped('t0'), stamped('t1', 50), stamped('t2', 50)] }));
        console.assert(tied === 't1 · - · t0,t2', `track: equal stamps keep the server's first — got ${tied}`);
        const empty = cutSignature(trackOf({ ideas: [] }));
        console.assert(empty === '- · - · -', `track: nothing queued, nothing seated — got ${empty}`);
        const alone = cutSignature(trackOf({ ideas: [], current: runningIdea() }));
        console.assert(alone === '- · a · -', `track: a live claim with nothing behind it opens the track at the left edge — got ${alone}`);
    }

    function assertShelvesStayOut() {
        const fixture = sanityDoneFixture();
        console.assert(fixture.done.map(i => i.id).join(',') === 'd2,d1', 'track: the finished shelf keeps the server\'s newest-finished order');
        console.assert(fixture.paused.length === 1 && fixture.paused[0].id === 'p', 'track: the parked shelf keeps its one idea');
        const shelf = new Set([...fixture.done, ...fixture.paused, ...elsewhereOf(sanityElsewhereFixture())].map(i => i.id));
        const aboard = trackIdeas(trackOf(fixture)).filter(i => shelf.has(i.id));
        console.assert(aboard.length === 0, `track: no shelf idea ever boards the track — got ${aboard.map(i => i.id).join(',')}`);
    }

    /** @param {TrackCut} cut @returns {FixtureIdea[]} */
    function trackIdeas(cut) {
        return [...cut.upcoming, cut.before, cut.current].filter(idea => idea !== undefined);
    }

    /** @param {() => void | Promise<void>} body */
    async function withOwnTrack(body) {
        const saved = trackLets();
        const host = document.body.appendChild(el('div', 'ideas-column'));
        try { buildTrack(); host.append(queueSec); await body(); }
        finally { host.remove(); restoreTrackLets(saved); }
    }

    /** @typedef {{ queueSec: HTMLElement, queueNote: HTMLElement, track: HTMLElement, trackLane: HTMLElement, seatLine: HTMLElement }} TrackLets */

    /** @returns {TrackLets} */
    function trackLets() { return { queueSec, queueNote, track, trackLane, seatLine }; }

    /** @param {TrackLets} saved */
    function restoreTrackLets(saved) { ({ queueSec, queueNote, track, trackLane, seatLine } = saved); }

    /** @returns {string} */
    function laneSignature() {
        return [...trackLane.children].map(node => node === seatLine ? 'seat' : `${cardId(node)}:${node.dataset.lane}`).join(' ');
    }

    async function checkTrackOrder() {
        await withOwnTrack(() => {
            const fixture = sanityFixture();
            paintQueue(trackOf(fixture), fixture);
            console.assert(laneSignature() === 'b:before seat a:next c:rot', `track: idle — LAST TURN · the empty seat · UP NEXT · the rest — got ${laneSignature()}`);
            assertOneSlotPerIdea();
            assertStillLane(fixture);
            paintQueue(trackOf(sanityRunningFixture()), sanityRunningFixture());
            console.assert(laneSignature() === 'b:before a:current c:next', `track: running — LAST TURN · RUNNING · UP NEXT — got ${laneSignature()}`);
            assertOneSlotPerIdea();
            assertEmptyAndLoneSeat();
            console.assert(!trackLane.querySelector('.idea-lane-caption') && !trackLane.querySelector('.idea-card--next .idea-slot-badge--before'),
                'track: the captions retired — the badges name the slots, LAST TURN never rides the next card');
            mustThrow('a painted card without an idea id — never a quiet seat key', () => cardId(el('div', 'idea-card')));
        });
        console.log('OK: checkTrackOrder');
    }

    function assertOneSlotPerIdea() {
        const ids = [...trackLane.querySelectorAll('.idea-card')].map(card => card.dataset.ideaId);
        console.assert(new Set(ids).size === ids.length, `track: one card, one slot — got ${ids.join(',')}`);
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture */
    function assertStillLane(fixture) {
        const before = [...trackLane.children];
        const strip = need(trackLane.querySelector('.idea-step-strip'), 'a painted strip');
        const observer = new MutationObserver(() => {});
        strip.dataset.sentinel = 'alive';
        observer.observe(trackLane, { childList: true });
        paintQueue(trackOf(fixture), fixture);
        const mutations = observer.takeRecords();
        observer.disconnect();
        console.assert(mutations.length === 0 && [...trackLane.children].every((node, i) => node === before[i]),
            `still: an unchanged poll re-orders nothing — the lane saw ${mutations.length} childList mutation(s)`);
        console.assert(strip.dataset.sentinel === 'alive' && strip.isConnected, 'still: an unchanged poll re-injects no strip and detaches no node');
    }

    function assertEmptyAndLoneSeat() {
        const bare = { ...sanityFixture(), ideas: [] };
        paintQueue(trackOf(bare), bare);
        console.assert(laneSignature() === 'seat' && !queueNote.hidden && queueNote.textContent.includes('Nothing queued'),
            'track: nothing queued — the note shows above the empty chair');
        const lone = { ...bare, current: runningIdea() };
        paintQueue(trackOf(lone), lone);
        console.assert(laneSignature() === 'a:current' && queueNote.hidden, 'track: a live claim with nothing behind it opens the track at the left edge');
    }

    async function checkTrackGeometry() {
        await withOwnTrack(() => {
            const fixture = withRecruits(sanityFixture(), OVERFLOW_RECRUITS);
            paintQueue(trackOf(fixture), fixture);
            assertTrackBox();
            assertTrailGrowsDown(fixture);
            track.scrollLeft = SCROLL_PARKED;
            paintQueue(trackOf(fixture), fixture);
            console.assert(track.scrollLeft === SCROLL_PARKED, `still: a still poll leaves the scroll where the user put it — got ${track.scrollLeft}`);
            console.assert(track.tabIndex === 0 && track.getAttribute('role') === 'region' && track.getAttribute('aria-label') === TRACK_LABEL,
                'a11y: the scroller is a named, focusable region');
        });
        console.log('OK: checkTrackGeometry');
    }

    function assertTrackBox() {
        console.assert(track.isConnected, 'track: the geometry check owns a connected host — a detached scroller reads zeros and passes green');
        const face = getComputedStyle(track);
        console.assert(face.overflowX === 'auto' && face.overflowY === 'hidden' && face.touchAction === 'pan-x',
            'track: the scroller moves on one axis, and a horizontal swipe is its own');
        console.assert(track.scrollWidth > track.clientWidth, 'track: the fixture overflows the scrollport');
        assertCardWidths([...trackLane.children].map(node => node.offsetWidth));
        console.assert(getComputedStyle(trackLane).alignItems === 'flex-start', 'track: a taller card never stretches its neighbours');
    }

    /** @param {number[]} widths */
    function assertCardWidths(widths) {
        assertIdeas(widths.length > 0, 'track: the width check reads laid-out lane children — an empty lane measures nothing');
        switch (sanityKit.mode()) {
            case 'desktop': {
                const declared = parseFloat(getComputedStyle(track).getPropertyValue('--track-card-w'));
                console.assert(declared === TRACK_CARD_W_PX && widths.every(w => w === declared), `track: a desktop card is the declared --track-card-w (${TRACK_CARD_W_PX}px) — got ${widths.join(',')}`);
                return;
            }
            case 'phone': {
                const peek = track.clientWidth - widths[0];
                console.assert(widths.every(w => w === widths[0]) && widths[0] >= TRACK_CARD_W_PHONE_MIN_PX && widths[0] <= TRACK_CARD_W_PX, `track: phone cards share the clamped width — got ${widths.join(',')}`);
                console.assert(peek >= PHONE_PEEK_MIN_PX, `track: a phone shows a real peek of the next card — got ${peek}px`);
            }
        }
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture */
    function assertTrailGrowsDown(fixture) {
        const deep = deepIdea();
        const card = need(trackLane.querySelector(`[data-idea-id="${deep.id}"]`), 'the deep-idea card');
        const neighbours = () => [...trackLane.children].filter(node => node !== card).map(node => `${node.offsetTop}:${node.offsetHeight}`).join();
        const was = card.offsetHeight;
        const others = neighbours();
        expandedIdeas.add(deep.id);
        try {
            paintQueue(trackOf(fixture), fixture);
            console.assert(card.offsetHeight > was && neighbours() === others, 'trail: an unfolded trail grows its own card down — the neighbours\' tops and heights stay');
        } finally { expandedIdeas.delete(deep.id); }
    }

    /** @returns {{ calls: ScrollToOptions[], reduce: (on: boolean) => void, unstubScroll: () => void, restore: () => void }} */
    function revealSpy() {
        const calls = [];
        const real = window.matchMedia;
        let reduced = false;
        track.scrollTo = options => { calls.push(options); };
        window.matchMedia = query => ({ matches: /reduced-motion/.test(query) ? reduced : real.call(window, query).matches });
        return {
            calls,
            reduce: on => { reduced = on; },
            unstubScroll: () => { delete track.scrollTo; },
            restore: () => { window.matchMedia = real; },
        };
    }

    async function checkTrackReveal() {
        assertResizeIgnoresADeadTrack();
        await withOwnTrack(() => {
            const pageY = window.scrollY;
            const spy = revealSpy();
            try {
                const next = assertRevealMoments(spy);
                assertRevealSkipsWhenAway(spy, next);
                spy.reduce(true);
                spy.unstubScroll();
                assertSeatLandsInside(pageY, advance(next));
            } finally { spy.unstubScroll(); spy.restore(); }
        });
        console.log('OK: checkTrackReveal');
    }

    /** @param {ReturnType<typeof revealSpy>} spy @returns {ReturnType<typeof sanityFixture>} */
    function assertRevealMoments(spy) {
        mustThrow('a next tick with no head to claim — never a running card without an id', () => advance({ ...sanityRunningFixture(), ideas: [] }));
        const [first, second, third, fourth] = ticks(withRecruits(sanityRunningFixture(), OVERFLOW_RECRUITS), REVEAL_TICKS);
        paintQueue(trackOf(first), first);
        console.assert(spy.calls.length === 1 && spy.calls[0].behavior === 'smooth', 'reveal: the first paint centres the seat once — a smooth glide');
        paintQueue(trackOf(first), first);
        console.assert(spy.calls.length === 1, 'reveal: a still poll reveals nothing');
        paintQueue(trackOf(second), second);
        console.assert(spy.calls.length === 2, 'reveal: a lane change into the seat reveals exactly once — the moment the ring fires');
        spy.reduce(true);
        paintQueue(trackOf(third), third);
        console.assert(spy.calls.length === 3 && spy.calls[2].behavior === 'auto', 'reveal: reduced motion jumps, never glides');
        assertResizeReveals(spy);
        return fourth;
    }

    /** @param {ReturnType<typeof revealSpy>} spy */
    function assertResizeReveals(spy) {
        spy.calls.length = 0;
        revealSeatOnResize();
        console.assert(spy.calls.length === 1 && spy.calls[0].behavior === 'auto', 'reveal: a resize centres the seat exactly once, honouring reduced motion');
    }

    function assertResizeIgnoresADeadTrack() {
        console.assert(track === undefined, 'reveal: the checks before this one restored their tracks — the never-painted state is the page\'s own here');
        revealSeatOnResize();
        const saved = trackLets();
        const calls = [];
        try {
            buildTrack();
            track.scrollTo = options => { calls.push(options); };
            revealSeatOnResize();
        } finally { restoreTrackLets(saved); }
        console.assert(calls.length === 0, 'reveal: a resize with no live track centres nothing — never painted, or detached by the empty pose');
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture @returns {ReturnType<typeof sanityFixture>} */
    function advance(fixture) {
        const seated = fixture.current;
        const [head, ...rest] = fixture.ideas;
        if (seated === undefined || head === undefined) throw new Error('advance: the next tick needs both a seated claim and a head to claim');
        const tick = Math.max(ranAt(seated), ...fixture.ideas.map(ranAt)) + TICK_MS;
        return { ...fixture, ideas: [...rest, retiredSeat(seated, tick)], ...nextSeat(fixture, head, tick) };
    }

    /** @param {FixtureIdea} seated @param {number} tick @returns {FixtureIdea} */
    function retiredSeat(seated, tick) {
        return { ...seated, state: 'idle', last_executed_at: tick + RETIRE_AFTER_CLAIM_MS, claimed_by: undefined, live: false };
    }

    /** the tick's two writes: the seat that holds the next turn, and the `running` lane that carries it
     * @param {ReturnType<typeof sanityFixture>} fixture @param {FixtureIdea} head @param {number} tick
     * @returns {Pick<ReturnType<typeof sanityFixture>, 'current' | 'running'>} */
    function nextSeat(fixture, head, tick) {
        /** @type {FixtureIdea} */
        const claimed = { ...head, state: 'running', last_executed_at: tick, claimed_by: MY_CLAIM, live: true };
        const kept = fixture.running.filter(idea => idea.id !== fixture.current?.id);
        return { current: claimed, running: [...kept, claimed] };
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture @param {number} count @returns {ReturnType<typeof sanityFixture>[]} */
    function ticks(fixture, count) {
        const states = [fixture];
        while (states.length < count) states.push(advance(states[states.length - 1]));
        return states;
    }

    /** @param {ReturnType<typeof revealSpy>} spy @param {ReturnType<typeof sanityFixture>} seated */
    function assertRevealSkipsWhenAway(spy, seated) {
        spy.calls.length = 0;
        track.scrollLeft = track.scrollWidth;
        paintQueue(trackOf(seated), seated);
        console.assert(track.scrollLeft > 0 && spy.calls.length === 0, 'reveal: scrolled away down the queue — a lane change leaves the track where the user put it');
    }

    /** @param {number} pageY @param {ReturnType<typeof sanityFixture>} seated */
    function assertSeatLandsInside(pageY, seated) {
        track.scrollLeft = 0;
        paintQueue(trackOf(seated), seated);
        const r = need(trackLane.querySelector('.idea-card--current'), 'the seated card').getBoundingClientRect();
        const s = track.getBoundingClientRect();
        console.assert(r.left >= s.left - EDGE_TOLERANCE_PX && r.right <= s.right + EDGE_TOLERANCE_PX, `reveal: the seat ends fully inside the scroller — got ${r.left - s.left}..${r.right - s.left} of ${s.width}`);
        const off = (r.left + r.right) / 2 - (s.left + track.clientWidth / 2);
        console.assert(Math.abs(off) <= CENTRE_TOLERANCE_PX || track.scrollLeft === 0, `reveal: the seat ends centred, or rests at the track's left edge (a wide stage cannot scroll before its start) — got ${off}px off at scrollLeft ${track.scrollLeft}`);
        console.assert(window.scrollY === pageY, 'reveal: the page never moves — the reveal is horizontal only');
    }

    function checkQueuePaint() {
        const list = need(listEl, '#ideasList');
        const savedHtml = list.innerHTML;
        const savedPainted = painted;
        paint(sanityFixture());
        console.assert(Boolean(list.querySelector('.idea-seat-idle')) && Boolean(list.querySelector('.idea-card--next')),
            'paint: a queued-but-idle queue paints the seat + UP NEXT, not the empty pose');
        paint({ ideas: [], paused: [], done: [], running: [], engine_paused: false, project_pauses: {} });
        console.assert((list.textContent ?? '').includes('No ideas in the queue'),
            'paint: a truly empty queue paints the empty pose');
        paint(sanityElsewhereOnlyFixture());
        console.assert(!(list.textContent ?? '').includes('No ideas in the queue') && Boolean(list.querySelector('.idea-elsewhere-cards')),
            'paint: a queue whose only idea runs elsewhere paints the shelf — never the empty pose');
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

    // MARK: the elsewhere shelf — another machine's live turn, listed here and claimable nowhere on this page
    function checkElsewherePaint() {
        withPaintedQueue(sanityElsewhereFixture(), list => {
            assertElsewhereShelf(list);
            assertElsewhereCard(need(list.querySelector('.idea-card--elsewhere'), 'the elsewhere card'));
        });
        assertElsewhereHeld();
        assertNoBeaconOnElsewhere();
        assertElsewhereDarkRoom();
        console.log('OK: checkElsewherePaint');
    }

    /** @param {HTMLElement} list */
    function assertElsewhereShelf(list) {
        console.assert(need(list.querySelector('.idea-elsewhere-divider'), 'the elsewhere shelf').hidden === false,
            'elsewhere: the shelf paints for a foreign live seat');
        console.assert((list.querySelector('.idea-elsewhere-divider .idea-lane-caption')?.textContent ?? '').includes('(1)'),
            'elsewhere: the caption counts the fleet\'s seats');
        console.assert(!list.querySelector('.idea-track-lane [data-idea-id="theirs"]'), 'elsewhere: a foreign idea never boards the track');
        console.assert(tagEl.textContent === '2 queued · 1 running · 1 running elsewhere · 1 failed step · 1 paused',
            `elsewhere: the tag counts mine and theirs apart — got '${tagEl.textContent}'`);
    }

    /** @param {HTMLElement} card */
    function assertElsewhereCard(card) {
        console.assert(card.querySelector('.idea-slot-badge--elsewhere')?.textContent.includes('RUNNING ELSEWHERE'),
            'elsewhere: the badge names the state');
        console.assert(card.querySelector('.idea-ring') !== null && card.querySelector('.status-dot') === null,
            'elsewhere: a still ring, never the seat\'s pulsing dot');
        console.assert(!card.querySelector('.idea-lever-btn'), 'elsewhere: no lever — the turn is not this machine\'s to stop');
        console.assert(card.querySelector('[role="status"]') === null, 'elsewhere: no live region — the shelf is silent');
        console.assert(card.querySelector('.idea-card-date')?.textContent.startsWith('since'), 'elsewhere: the claim time reads "since"');
        console.assert(card.querySelector('.idea-card-machine')?.textContent === 'machine · othe', 'elsewhere: the owner chip names the holder');
        assertElsewhereTrail(card);
    }

    /** @param {HTMLElement} card */
    function assertElsewhereTrail(card) {
        console.assert(!card.querySelector('.idea-step-strip--executing') && card.querySelector('.idea-step-strip-label')?.textContent === 'Last step',
            'elsewhere: the strip is settled — another machine\'s step is not this machine\'s turn');
        const toggle = /** @type {HTMLButtonElement|null} */ (card.querySelector('.idea-steps-toggle'));
        console.assert(toggle instanceof HTMLButtonElement, 'elsewhere: the trail door is the card\'s one control');
        if (!(toggle instanceof HTMLButtonElement)) return;
        toggleTrail(toggle);
        console.assert(card.querySelector('.idea-trail') !== null, 'elsewhere: the trail opens — its payload rode cachePayloads');
        expandedIdeas.delete(card.dataset.ideaId);
    }

    /** the hold is a project-level fact: worn on a live card, but it must not dim one */
    function assertElsewhereHeld() {
        const free = elsewhereTextColour(sanityElsewhereFixture());
        const held = elsewhereTextColour(sanityElsewhereHeldFixture());
        console.assert(free !== '' && free === held, `elsewhere: the hold does not dim a live card — read '${free}' vs '${held}'`);
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture @returns {string} */
    function elsewhereTextColour(fixture) {
        let colour = '';
        withPaintedQueue(fixture, list => {
            colour = getComputedStyle(need(list.querySelector('.idea-card--elsewhere .idea-card-text'), 'the elsewhere text')).color;
        });
        return colour;
    }

    function assertNoBeaconOnElsewhere() {
        const idea = { ...sanityElsewhereFixture().running[1] };
        const card = paintedCard(idea, 'next');
        paintedCard(idea, 'elsewhere');
        console.assert(!card.classList.contains('beacon'), 'elsewhere: boarding the shelf fires no beacon — that arrival belongs to the seat');
    }

    /** the light-room green is 2.5:1 on the dark card — the badge, its ring and the chip re-ink with the room */
    function assertElsewhereDarkRoom() {
        const faces = sanityKit.roomProbe(['color'], elsewhereChrome);
        const badge = faces.dark.nodes[0]?.color, ring = faces.dark.nodes[1]?.color;
        console.assert(faces.light.nodes[0]?.color === 'rgb(22, 101, 52)' && badge === 'rgb(52, 199, 89)',
            `elsewhere: the badge re-inks for the dark room — read '${faces.light.nodes[0]?.color}' / '${badge}'`);
        console.assert(ring === 'rgb(52, 199, 89)', `elsewhere: the ring wears the badge's own ink in the dark room — read '${ring}'`);
    }

    /** @param {HTMLElement} host @returns {Element[]} */
    function elsewhereChrome(host) {
        const card = host.appendChild(paintedCard({ ...sanityElsewhereFixture().running[1], id: 'room-elsewhere' }, 'elsewhere'));
        return [need(card.querySelector('.idea-slot-badge--elsewhere'), 'the elsewhere badge'), need(card.querySelector('.idea-ring'), 'the ring')];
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
        updateTag(sanityElsewhereFixture());
        console.assert(tagEl.textContent.includes('1 running · 1 running elsewhere'),
            `tag: mine and theirs are counted apart — got ${tagEl.textContent}`);
        updateTag(sanityElsewhereOnlyFixture());
        console.assert(tagEl.textContent === '0 queued · 1 running elsewhere',
            `tag: a foreign seat with no local claim reads exactly this — got '${tagEl.textContent}'`);
        console.log('OK: checkTagCounts');
    }

    function checkTagWritesOnChange() {
        updateTag(sanityRunningFixture());
        const written = tagEl.firstChild;
        updateTag(sanityRunningFixture());
        console.assert(written !== null && tagEl.firstChild === written,
            'tag: a still poll leaves the live region\'s text node alone — no announcement of an unchanged summary');
        updateTag(sanityFixture());
        console.assert(tagEl.firstChild !== written, 'tag: a moved summary does write — the probe can see a write at all');
        console.log('OK: checkTagWritesOnChange');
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
        const foreignSeat = sanityElsewhereFixture();
        foreignSeat.engine_paused = true;
        foreignSeat.current = undefined;
        paintEngine(foreignSeat);
        console.assert(engineToggle.textContent === 'Ideas · paused',
            `engine: a foreign seat with the engine paused says paused — another machine's turn is not this one's to finish — got ${engineToggle.textContent}`);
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
    const PAGE_SHEET = 'ideas.css';
    const UNLINKED_SHEET = '(inline)';
    const CURRENT_LANE_RULE = '.idea-card--current';
    const BEACON_REST = '--beacon-rest';
    const BEACON_INK = '--beacon-ink';
    const COLOUR_LITERAL = /#[0-9a-f]{3,8}|rgba?\(/i;
    /** @type {Record<Lane, () => HTMLElement>} */
    const LANE_SEATS = {
        before: () => paintedCard({ ...sanityFixture().ideas[2], id: 'face-before' }, 'before'),
        next: () => paintedCard({ ...sanityFixture().ideas[0], id: 'face-next' }, 'next'),
        current: () => paintedCard({ ...sanityRunningFixture().current, id: 'face-current' }, 'current'),
        elsewhere: () => paintedCard({ ...sanityElsewhereFixture().running[1], id: 'face-elsewhere' }, 'elsewhere'),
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
        sanityKit.assertRoomSplit(bare, CELL_INK, 'cell rooms');
        sanityKit.assertCardReads(bare, `${BARE_LANE} lane`);
        sanityKit.assertLightPinTwin(CELL_CLASS, CELL_PROPS, 'cell rooms');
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
            if (node instanceof HTMLLinkElement) return node.href.slice(node.href.lastIndexOf('/') + 1);
            assertIdeas(node instanceof HTMLStyleElement, `sheetOrder: a sheet that owns no <link> owns a <style> — got ${node}`);
            return UNLINKED_SHEET;
        });
    }

    function assertKitSheetLoadsFirst() {
        const order = sheetOrder();
        console.assert(precedes(order, KIT_SHEET, PAGE_SHEET),
            `cell: ${KIT_SHEET} loads before the page's ${PAGE_SHEET} — the page's ink wins by source order (got ${order.join(' → ')})`);
    }

    /** @param {string} file @param {string} wound @returns {CSSStyleSheet} */
    function linkedSheet(file, wound) {
        const linked = [...document.styleSheets].filter(s => s.ownerNode instanceof HTMLLinkElement && s.ownerNode.href.endsWith(file));
        const [sheet, ...twins] = linked;
        if (!sheet) throw new Error(wound);
        assertIdeas(twins.length === 0, `linkedSheet: ${file} is linked once — a twin would paint while this scan reads the first copy (got ${linked.length})`);
        return sheet;
    }

    /** @param {CSSStyleSheet} sheet @returns {CSSRule[] | null} */
    function readableRules(sheet) {
        try { return [...sheet.cssRules]; }
        catch (error) { if (error instanceof DOMException) return null; throw error; }
    }

    /** @returns {CSSStyleSheet} */
    function pageSheet() {
        return linkedSheet(PAGE_SHEET, `sanity: ${PAGE_SHEET} is not linked — the scan would read nothing and pass green`);
    }

    /** @param {CSSStyleSheet} sheet @returns {CSSStyleRule[] | null} */
    function styleRulesOf(sheet) {
        const rules = readableRules(sheet);
        return rules === null ? null : rules.filter(rule => rule instanceof CSSStyleRule);
    }

    /** @param {string} file @returns {CSSStyleRule[] | null} */
    function linkedRules(file) {
        return styleRulesOf(linkedSheet(file, `cell: ${file} is not linked — the page lost a kit sheet`));
    }

    /** @returns {CSSStyleRule[] | null} */
    function pageRules() { return styleRulesOf(pageSheet()); }

    /** @returns {CSSStyleRule[] | null} */
    function flatPageRules() {
        const rules = readableRules(pageSheet());
        if (rules === null) return null;
        const flat = rules.flatMap(rule => rule instanceof CSSMediaRule ? [...rule.cssRules] : [rule]);
        return flat.filter(rule => rule instanceof CSSStyleRule);
    }

    /** @param {CSSStyleRule[] | null} rules @param {string} what @returns {rules is CSSStyleRule[]} */
    function readable(rules, what) {
        if (rules !== null) return true;
        console.log(`SKIP: ${what} — this engine refuses a sheet's cssRules (file://)`);
        return false;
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
        const page = pageRules(), kit = linkedRules(KIT_SHEET);
        if (!readable(page, 'the still poses') || !readable(kit, 'the still poses')) return;
        console.assert(hoverInkRules(page).length === 0,
            'cell: the page sheet declares no transform or box-shadow inside a :hover rule — the lift is the kit\'s, never the page\'s');
        assertKitDeclaresStillPoses(kit);
    }

    function assertBeaconMirror() {
        const rules = pageRules();
        if (!readable(rules, 'the beacon mirror')) return;
        const lane = rules.find(rule => rule.selectorText === CURRENT_LANE_RULE);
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
        let calls = 0, fleetCalls = 0;
        const isFleet = (/** @type {RequestInfo | URL} */ url) => String(url).includes(fleetEndpoint);
        window.fetch = /** @type {typeof fetch} */ (/** @type {unknown} */ ((/** @type {RequestInfo | URL} */ url) => {
            if (isFleet(url)) fleetCalls += 1; else calls += 1;
            return Promise.resolve({ ok: true, json: () => Promise.resolve(isFleet(url) ? { instances: [] } : sanityFixture()) });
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
            console.assert(calls === 1, `wiring: one period fires exactly one queue fetch — got ${calls}`);
            console.assert(fleetCalls === 1, `wiring: the same period feeds the count's own road exactly once — got ${fleetCalls}`);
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

    // MARK: the rail — header.css's <header class="hdr"> is the page's only top chrome; these checks keep it that way
    const RAIL_COUNT = 1;
    const RAIL_LEFT = '.hdr-left';
    const RAIL_CENTRE = '.hdr-center';
    const RAIL_RIGHT = '.hdr-right';
    const RAIL_RIGHT_ALIGN = 'flex-end';
    const CHIP_PAGE_MARGIN = '0px';
    const DARK_ROOM = 'room-dark';
    const RETIRED_BAR = '.ideas-header, .toolbar';
    const BUTTON_SHEET = 'button.css';
    const TOKENS_SHEET = 'styles.css';
    const SWITCH_SHEET = 'viewswitch.css';
    const HDR_SHEET = 'header.css';
    const HDR_SCRIPT = 'header.js';
    const SWITCH_SCRIPT = 'viewswitch.js';
    const PAGE_SCRIPT = 'ideas.js';
    const PAGE_VIEW = 'ideas';
    const CURRENT_SEAT = '.view-switch [aria-current="page"]';
    const DOOR_SEAT = '#ideasList';
    const ENGINE_ENDPOINT = '/engine';
    const HDR_VAR = '--hdr-h';
    const PAGE_RAIL_RULE = /\.(?:hdr|view-switch)\b/;
    const RAIL_POSITION = 'sticky';
    const RAIL_TOP = '0px';
    const RAIL_LAYER = '100';
    const RAIL_PLANE = 'rgb(255, 255, 255)';
    const RAIL_SEAM = 'rgba(0, 0, 0, 0.06)';
    const SEAM_WIDTH = '1px';
    const SEAM_STYLE = 'solid';
    const NO_SHADOW = 'none';
    const SQUARE = '0px';
    const BREATHES = 'visible';
    const DISPLAY_NONE = 'none';
    const TRACK_SELECTOR = '.idea-track';
    const TRACK_LAYER = 'auto';
    const RAIL_TOLERANCE_PX = 1;
    const BACK_LINK = 'a.ideas-back-link';
    const BACK_LINK_FOCUS_RULE = '.ideas-back-link:focus-visible';
    /** CSSOM answers a var()-carrying shorthand's longhands empty — the shorthand is the honest read */
    const BACK_LINK_RING = { outline: '2px solid var(--accent-primary)', 'outline-offset': '2px' };
    const TAG_MONO = 'JetBrains Mono';
    /** @type {Readings} */
    const TAG_FACE = { 'background-color': 'rgba(124, 92, 255, 0.12)', color: 'rgb(106, 77, 232)',
        'padding-top': '2px', 'padding-right': '8px', 'border-top-left-radius': '6px', 'font-size': '11px', 'font-weight': '500' };

    /** @returns {HTMLElement} */
    function railOf() { return sanityKit.mustFind(document, RAIL, 'rail'); }

    /** @param {ParentNode} rail @param {string} slot @returns {HTMLElement} */
    function slotOf(rail, slot) { return sanityKit.mustFind(rail, slot, 'rail slot'); }

    /** @returns {string[]} */
    function scriptOrder() {
        return [...document.scripts].map(script => script.src.slice(script.src.lastIndexOf('/') + 1));
    }

    /** @param {string[]} order @param {string} first @param {string} second */
    function precedes(order, first, second) {
        const a = order.indexOf(first), b = order.indexOf(second);
        console.assert(a !== -1 && b !== -1, `order: both names are present — read ${order.join(' → ')}`);
        return a !== -1 && b !== -1 && a < b;
    }

    /** @returns {string} */
    function rootHeight() { return getComputedStyle(document.documentElement).getPropertyValue(HDR_VAR); }

    /** @param {ParentNode} rail @returns {HTMLElement} */
    function backLinkOf(rail) { return need(rail.querySelector(BACK_LINK), 'back link'); }

    function checkRailMount() {
        const rail = railOf(), cs = getComputedStyle(rail);
        assertOneLightRail(rail);
        console.assert(document.body.firstElementChild === rail, 'rail: the rail is body\'s first element child — the queue scrolls under a steady horizon');
        console.assert(cs.position === RAIL_POSITION && cs.top === RAIL_TOP && cs.zIndex === RAIL_LAYER,
            `rail: sticky at the top, layer ${RAIL_LAYER} — read ${cs.position} ${cs.top} ${cs.zIndex}`);
        console.log('OK: checkRailMount');
    }

    /** @param {HTMLElement} rail */
    function assertOneLightRail(rail) {
        const rails = document.querySelectorAll(RAIL).length;
        console.assert(rails === RAIL_COUNT, `rail: exactly one ${RAIL} — read ${rails}`);
        console.assert(!document.querySelector(RETIRED_BAR), 'rail: no private bar left — the ideas header is the kit\'s');
        console.assert(!rail.classList.contains(DARK_ROOM), 'rail: the ideas page wears the light room');
    }

    /** @param {Readings} face @param {CSSStyleDeclaration} style @returns {string[]} */
    function faceDrift(face, style) {
        return Object.entries(face).filter(([prop, expected]) => style.getPropertyValue(prop) !== expected).map(([prop]) => prop);
    }

    function checkRailSeats() {
        const rail = railOf();
        const left = slotOf(rail, RAIL_LEFT);
        const chip = need(chipBtn, 'poll chip');
        console.assert(left.firstElementChild === backLinkOf(rail), 'rail: the back link leads the left cluster — still the first tab stop');
        console.assert([tagEl, engineBtn, chip].every(seat => rail.contains(need(seat, 'a rail seat'))),
            'rail: the queue tag, the engine lever and the poll chip all ride the rail');
        assertChipClosesTheRightCluster(slotOf(rail, RAIL_RIGHT), chip);
        assertBackLinkRing();
        console.log('OK: checkRailSeats');
    }

    /** @param {HTMLElement} right @param {HTMLElement} chip */
    function assertChipClosesTheRightCluster(right, chip) {
        const align = getComputedStyle(right).justifyContent;
        const last = need(right.lastElementChild, 'the right cluster\'s last child');
        console.assert(align === RAIL_RIGHT_ALIGN && last === chip,
            `rail: the chip closes the right cluster, carried by its ${RAIL_RIGHT_ALIGN} alignment — read ${align}, last child #${last.id}`);
        const margin = getComputedStyle(chip).marginLeft;
        console.assert(margin === CHIP_PAGE_MARGIN, `rail: the chip carries no page margin of its own — read ${margin}`);
    }

    function assertBackLinkRing() {
        const rules = flatPageRules();
        if (!readable(rules, 'the back-link ring')) return;
        const rule = rules.find(candidate => candidate.selectorText === BACK_LINK_FOCUS_RULE);
        console.assert(rule !== undefined, `rail: the page sheet declares ${BACK_LINK_FOCUS_RULE} — the keyboard user's ring is gone with the rule`);
        if (rule === undefined) return;
        const drift = faceDrift(BACK_LINK_RING, rule.style);
        console.assert(drift.length === 0, `rail: the back link wears the house ring on :focus-visible — drifts on ${drift.join(', ')}`);
    }

    function checkRailTagFace() {
        const cs = getComputedStyle(need(tagEl, 'queue tag'));
        const drift = faceDrift(TAG_FACE, cs);
        console.assert(drift.length === 0, `rail: the queue tag keeps its label face — drifts on ${drift.map(prop => `${prop}: '${cs.getPropertyValue(prop)}' ≠ '${TAG_FACE[prop]}'`).join(' · ')}`);
        console.assert(cs.fontFamily.includes(TAG_MONO), `rail: the queue tag reads in ${TAG_MONO} — read ${cs.fontFamily}`);
        console.log('OK: checkRailTagFace');
    }

    function checkRailSheetOrder() {
        const sheets = sheetOrder(), scripts = scriptOrder();
        console.assert(precedes(sheets, HDR_SHEET, PAGE_SHEET),
            `rail: ${HDR_SHEET} precedes the page sheet — equal specificity, the page wins by order (got ${sheets.join(' → ')})`);
        console.assert(precedes(sheets, BUTTON_SHEET, TOKENS_SHEET),
            `rail: ${BUTTON_SHEET} precedes ${TOKENS_SHEET} — the light :root tokens win over the kit's dark defaults (got ${sheets.join(' → ')})`);
        console.assert(precedes(sheets, SWITCH_SHEET, PAGE_SHEET),
            `rail: ${SWITCH_SHEET} precedes the page sheet — the switch's geometry is the kit's (got ${sheets.join(' → ')})`);
        console.assert(precedes(scripts, HDR_SCRIPT, PAGE_SCRIPT),
            `rail: ${HDR_SCRIPT} precedes ${PAGE_SCRIPT} — the real ${HDR_VAR} is published before the page boots (got ${scripts.join(' → ')})`);
        console.assert(precedes(scripts, SWITCH_SCRIPT, PAGE_SCRIPT),
            `rail: ${SWITCH_SCRIPT} precedes ${PAGE_SCRIPT} — the switch is wired before the page boots (got ${scripts.join(' → ')})`);
        assertNoPageRailRules();
        console.log('OK: checkRailSheetOrder');
    }

    function assertNoPageRailRules() {
        const rules = flatPageRules();
        if (!readable(rules, 'the page rail rules')) return;
        console.assert(rules.length > 0, 'rail: the page sheet carries rules — an empty sheet would pass every scan green');
        const styled = rules.filter(rule => selectorsOf(rule).some(s => PAGE_RAIL_RULE.test(s)));
        const readers = rules.filter(rule => rule.style.cssText.includes(HDR_VAR));
        console.assert(styled.length === 0, `rail: the page sheet selects no .hdr or .view-switch rule — the rail is the kit's (${styled.map(rule => rule.selectorText).join(', ')})`);
        console.assert(readers.length === 0, `rail: the page sheet reads no ${HDR_VAR} — the rail's height is the kit's (${readers.map(rule => rule.selectorText).join(', ')})`);
    }

    /** @typedef {{ height: string, published: string }} RailBoot */
    /** @type {RailBoot | undefined} */
    let railBoot;

    function readRailAtBoot() {
        railBoot = { height: `${railOf().offsetHeight}px`, published: rootHeight() };
    }

    function checkRailHeightAtBoot() {
        if (railBoot === undefined) throw new Error('rail: no boot reading — readRailAtBoot() runs at the door\'s threshold, before the first repaint');
        console.assert(parseFloat(railBoot.height) > 0, `rail: the boot reading sees a laid-out rail — read ${railBoot.height}`);
        console.assert(railBoot.published === railBoot.height,
            `rail: ${HDR_VAR} carries the rail's height as the kit published it at boot — read '${railBoot.published}', the rail was ${railBoot.height}`);
        console.log('OK: checkRailHeightAtBoot');
    }

    function checkRailLadder() {
        const rail = railOf(), centre = slotOf(rail, RAIL_CENTRE);
        assertCurrentView(centre, PAGE_VIEW);
        assertCentreBreath(rail, centre);
        console.log('OK: checkRailLadder');
    }

    /** @param {HTMLElement} centre @param {string} view */
    function assertCurrentView(centre, view) {
        const current = centre.querySelector(CURRENT_SEAT);
        console.assert(current instanceof HTMLAnchorElement && current.dataset.view === view,
            `rail: the current seat names this page — ${view}`);
    }

    /** @param {HTMLElement} rail @param {HTMLElement} centre */
    function assertCentreBreath(rail, centre) {
        switch (sanityKit.mode()) {
            case 'phone': return assertPhoneLadder(rail, centre);
            case 'desktop': return assertMidlineCentre(centre);
        }
    }

    /** @param {HTMLElement} centre */
    function assertMidlineCentre(centre) {
        const rect = centre.getBoundingClientRect(), mid = window.innerWidth / 2;
        console.assert(centre.childElementCount === 1 && Math.abs((rect.left + rect.right) / 2 - mid) <= RAIL_TOLERANCE_PX,
            `rail: the centre switch sits on the page midline (${mid}) — the same x on every page (read ${rect.left}–${rect.right})`);
    }

    /** @param {HTMLElement} rail @returns {number} */
    function rowGapOf(rail) {
        const declared = getComputedStyle(rail).rowGap;
        const gap = parseFloat(declared);
        if (Number.isNaN(gap)) throw new Error(`rail: the phone rail declares no numeric row-gap — read '${declared}'`);
        return gap;
    }

    /** @param {HTMLElement} rail @param {HTMLElement} centre */
    function assertPhoneLadder(rail, centre) {
        const left = slotOf(rail, RAIL_LEFT), right = slotOf(rail, RAIL_RIGHT), gap = rowGapOf(rail);
        const l = left.getBoundingClientRect(), c = centre.getBoundingClientRect(), r = right.getBoundingClientRect();
        console.assert(getComputedStyle(centre).display !== DISPLAY_NONE
            && Math.abs(c.top - l.bottom - gap) <= RAIL_TOLERANCE_PX
            && Math.abs(r.top - c.bottom - gap) <= RAIL_TOLERANCE_PX,
            `rail: phone reads left · centre · right one row-gap apart (${gap}px) — the switch takes the middle row`);
    }

    function checkRailFace() {
        const cs = getComputedStyle(railOf());
        console.assert(cs.backgroundColor === RAIL_PLANE && cs.borderBottomWidth === SEAM_WIDTH
            && cs.borderBottomStyle === SEAM_STYLE && cs.borderBottomColor === RAIL_SEAM,
            `rail: a ${RAIL_PLANE} plane over one ${RAIL_SEAM} hairline — read ${cs.backgroundColor} / ${cs.borderBottomWidth} ${cs.borderBottomStyle} ${cs.borderBottomColor}`);
        console.assert(cs.boxShadow === NO_SHADOW && cs.borderTopLeftRadius === SQUARE && cs.overflow === BREATHES,
            `rail: no shadow, square corners, visible overflow — a focus ring breathes past the padding (read ${cs.boxShadow} · ${cs.borderTopLeftRadius} · ${cs.overflow})`);
        assertTrackStaysUnder();
        console.log('OK: checkRailFace');
    }

    function assertTrackStaysUnder() {
        withPaintedQueue(sanityFixture(), list => {
            const trackSeat = need(list.querySelector(TRACK_SELECTOR), 'rotation track');
            console.assert(getComputedStyle(trackSeat).zIndex === TRACK_LAYER,
                `rail: the track carries no z-index — the cards pass under the rail, never over it (read ${getComputedStyle(trackSeat).zIndex})`);
        });
    }

    /** @typedef {{ mount: (options?: { onChange?: (view: string) => void }) => () => void, countUnread: (scope: ParentNode, data: { instances: object[] }) => void }} ViewSwitchKit */
    const switchKit = /** @type {Window & { OpenLoopViewSwitch: ViewSwitchKit }} */ (/** @type {unknown} */ (window)).OpenLoopViewSwitch;
    if (!switchKit) throw new Error('ideas: viewswitch.js failed to load — the switch is required wiring, not an optional skin');
    const checkViewSwitch = switchKit.mount();

    // MARK: the count's feed — this page's own poll is the one arrow no string pin can see
    const PROBE_UNREAD = 7;
    const COUNT_SEAT = 'nav.view-switch a[data-view="notifications"]';
    const SPOKEN_COUNT = `Notifications — ${PROBE_UNREAD} unread`;
    const PROBE_STATE = [false, String(PROBE_UNREAD), SPOKEN_COUNT];
    const REST_STATE = [true, '', null];

    /** @param {{ instances?: object[] }} payload @returns {typeof fetch} */
    function fleetRoad(payload) {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ (() => Promise.resolve({ ok: true, status: 200, json: async () => payload })));
    }

    /** @param {HTMLElement} seat @returns {string} */
    function countStateOf(seat) {
        const count = need(seat.querySelector('.vs-count'), 'unread count');
        return JSON.stringify([count.hidden, count.textContent, seat.getAttribute('aria-label')]);
    }

    /** @param {HTMLElement} seat @param {unknown[]} state @param {string} claim */
    function assertCountState(seat, state, claim) {
        console.assert(countStateOf(seat) === JSON.stringify(state), `count feed: ${claim} — read ${countStateOf(seat)}`);
    }

    /** @param {{ instances?: object[] }} payload @param {() => Promise<void>} body */
    async function withFleetRoad(payload, body) {
        const doorFetch = window.fetch;
        window.fetch = fleetRoad(payload);
        try { await body(); } finally { window.fetch = doorFetch; }
    }

    async function checkCountFeed() {
        const seat = need(document.querySelector(COUNT_SEAT), 'notifications seat');
        await assertThePollReachesTheSeat(seat);
        await assertABrokenContractHoldsTheReading(seat);
        assertTheProbeLeavesNoCount(seat);
        console.log('OK: checkCountFeed');
    }

    /** @param {HTMLElement} seat */
    async function assertThePollReachesTheSeat(seat) {
        await withFleetRoad({ instances: [{ path: '/a', unreadNotifications: PROBE_UNREAD }] }, async () => {
            await refreshUnreadCount();
            assertCountState(seat, PROBE_STATE, 'the page\'s own poll reaches the seat');
        });
    }

    /** @param {HTMLElement} seat */
    async function assertABrokenContractHoldsTheReading(seat) {
        await withFleetRoad({}, async () => {
            const wound = await refreshUnreadCount().then(() => '', /** @param {unknown} err */ err => String(err));
            console.assert(wound.includes('instances'), `count feed: a broken contract rejects the poll instead of blanking the seat — read '${wound}'`);
            assertCountState(seat, PROBE_STATE, 'the last honest reading holds until the next good payload');
        });
    }

    /** @param {HTMLElement} seat */
    function assertTheProbeLeavesNoCount(seat) {
        switchKit.countUnread(document, { instances: [] });
        assertCountState(seat, REST_STATE, 'the probe count is gone — the seat reads plain Notifications again');
    }

    const SANITY_CHECKS = [
        checkWireGate, checkFailedStepPaint, checkOutcomePaint, checkTrackCut, checkTrackOrder, checkTrackGeometry, checkTrackReveal,
        checkQueuePaint, checkCardPaint, checkBeaconOnCurrentEntry, checkRunningPaint, checkElsewherePaint, checkStateButtons,
        checkHeldPaint, checkDonePaint,
        checkTrail, checkTrailCut, checkTrailBorn, checkSettledLanes, checkSingleStepLedger, checkSubtaskEscaping,
        checkStillPoll, checkDrawerSurvivesPoll, checkToggleRepaint, checkTagCounts, checkTagWritesOnChange, checkEnginePaint, checkCellFaces,
        checkCellRooms, checkCellContract, checkCountdownWiring, checkToggleResets,
        checkRailMount, checkRailSeats, checkRailTagFace, checkRailSheetOrder, checkRailHeightAtBoot, checkRailLadder, checkRailFace,
        checkCountFeed, checkViewSwitch,
    ];

    // MARK: the door — sanity.js paints the face and runs the opening; this page settles its own chrome, names the seat and hands over its list
    /** @param {DoorState} state */
    function restSanityChrome(state) {
        need(chipBtn, 'chip').title = state.chipTitle;
        need(engineBtn, 'engine seat').hidden = true;
        need(tagEl, 'queue tag').textContent = state.title;
    }

    /** @returns {typeof fetch} */
    function hermeticFetch() {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ ((/** @type {RequestInfo | URL} */ url) => Promise.resolve({
            ok: true, status: 200, json: async () => (String(url).includes(ENGINE_ENDPOINT) ? { paused: false }
                : String(url).includes(fleetEndpoint) ? { instances: [] } : sanityFixture())
        })));
    }

    const DOOR_SPEC = { seat: DOOR_SEAT, rest: restSanityChrome, stub: hermeticFetch, checks: SANITY_CHECKS };

    if (sanityDoorOpen) {
        readRailAtBoot();
        sanityKit.door(DOOR_SPEC);
        return;
    }
    if (stateKit) restoreOpen(stateKit.read()[OPEN]);
    startPolling();
    paintLoading();
    refresh();
})();
