(function() {
    'use strict';

    const highlightInstance = new URLSearchParams(window.location.search).get('instance');
    const pollSeconds = 30; // instancePollSeconds in app.js
    const LABEL_MACHINE = 'Ideas';
    const KIT_PILL_HEIGHT = '32px';
    const KIT_PILL_RADIUS = '999px';
    const KIT_PILL_PHONE_FLOOR = 44; // idealever.css's ≤768px hit-area floor
    const chipTitle = `Refresh now · auto-refreshes every ${pollSeconds}s`;
    const chipFailTitle = `Couldn't refresh — retrying every ${pollSeconds}s`;
    const RAIL = 'header.hdr';
    /** @typedef {'preserve' | 'centerSeat'} TrackScrollMode */
    /** @type {{ readonly preserve: 'preserve', readonly centerSeat: 'centerSeat' }} */
    const TRACK_SCROLL = Object.freeze({ preserve: 'preserve', centerSeat: 'centerSeat' });
    /** @type {{ readonly auto: ScrollBehavior, readonly smooth: ScrollBehavior }} */
    const SCROLL_BEHAVIOR = Object.freeze({ auto: 'auto', smooth: 'smooth' });
    const RESIZE_REVEAL_DEBOUNCE_MS = 150;
    const NO_RESIZE_TIMER = 0;
    const TRACK_CLASS = 'idea-track';
    const CURRENT_SEAT_SELECTOR = '.idea-card--current';
    const IDLE_SEAT_SELECTOR = '.idea-seat-idle';
    const SEAT_SELECTOR = `${CURRENT_SEAT_SELECTOR}, ${IDLE_SEAT_SELECTOR}`;
    /** the ink the track retired — the LAST TURN badge and the shelves' captions (alive below the track, never aboard it) */
    const RETIRED_TRACK_INK = ['.idea-slot-badge--before', '.idea-lane-caption'];
    const SINGLE_ACTIVE_SEAT = 1;
    const SEAT_INDEX = 0;
    const ANCHOR_TOLERANCE_PX = 1;
    const NO_DRIFT_PX = 0;
    const BEACON_CLASS = 'beacon';
    const SCROLL_ORIGIN_PX = 0;
    const RUNNING_BADGE_ID = 'running-badge';
    const RUNNING_BADGE_SEAT = `#${RUNNING_BADGE_ID}`;
    const RUNNING_COUNT_SELECTOR = '.running-count';
    const RUNNING_BADGE_LIVE_CLASS = 'is-running';
    const RUNNING_BADGE_LABEL = 'running badge';
    const FLEET_WIDE_BADGE_SCOPE = null;
    const listEl = /** @type {HTMLElement} */ (document.getElementById('ideasList'));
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
    /** @typedef {(onChange?: (lang: string) => void) => string} InitLangSwitcher */
    const initLangSwitcher = /** @type {Window & { initLangSwitcher?: InitLangSwitcher }} */ (/** @type {unknown} */ (window)).initLangSwitcher;
    if (!initLangSwitcher) throw new Error('ideas: lang.js failed to load — the switcher is required wiring, not an optional skin');
    /** @typedef {{ update: (instances: object[]) => void }} RunningBadgeHandle */
    /** @typedef {{ mount: (el: HTMLElement, opts: { scopePath?: string | null, pollSeconds: number }) => RunningBadgeHandle, label: (total: number) => string, unread: (instances: object[]) => number }} RunningBadgeModule */
    const badgeModule = /** @type {Window & { OpenLoopRunningBadge: RunningBadgeModule }} */ (/** @type {unknown} */ (window)).OpenLoopRunningBadge;
    const badgeEl = needBadgeSeat();
    const engineBtn = document.getElementById('engineBtn');
    if (!(engineBtn instanceof HTMLElement)) throw new Error('ideas: #engineBtn missing — the machine ideas seat is required markup');
    const engineLever = ideaLever.mount(engineBtn, { scope: 'machine', label: LABEL_MACHINE });
    const engineToggle = engineLever.button;
    const runningBadge = makeRunningBadge();
    const chipBtn = document.getElementById('refreshCountdown');
    if (!(chipBtn instanceof HTMLButtonElement)) throw new Error('ideas: #refreshCountdown button missing — the countdown chip is required markup');
    /** @type {ChipClock} */ let countdown;
    /** @type {Record<string, HTMLElement>} */
    const cards = {};
    const expandedIdeas = new Set();
    const payloadById = new Map();
    let painted = false;
    /** @typedef {{ open: (o: object) => Promise<boolean> }} PromptKit */
    const promptKit = /** @type {Window & { OpenLoopPrompt: PromptKit }} */ (/** @type {unknown} */ (window)).OpenLoopPrompt;
    if (!promptKit || typeof promptKit.open !== 'function') throw new Error('ideas: prompt.js failed to load — the decision popup is required wiring');
    /** @typedef {'loading' | 'empty' | 'fail'} Pose */
    /** @type {Record<Pose, Pose>} */
    const POSE = Object.freeze({ loading: 'loading', empty: 'empty', fail: 'fail' });
    /** @typedef {{ name: Pose | null, html: string }} PaintedPose */
    /** @type {PaintedPose} */
    let listPose = { name: null, html: '' };
    /** @type {HTMLElement} */ let queueSec;
    /** @type {HTMLElement} */ let trackLane;
    /** @type {HTMLElement} */ let pausedSec;
    /** @type {HTMLElement} */ let pausedCaption;
    /** @type {HTMLElement} */ let pausedCards;
    /** @type {HTMLElement} */ let queueNote;
    /** @type {HTMLElement} */ let track;
    /** @type {HTMLElement} */ let seatLine;
    /** @type {HTMLElement} */ let doneSec;
    /** @type {HTMLElement} */ let doneCaption;
    /** @type {HTMLElement} */ let doneCards;
    /** @type {HTMLElement} */ let elsewhereSec;
    /** @type {HTMLElement} */ let elsewhereCaption;
    /** @type {HTMLElement} */ let elsewhereCards;
    /** @type {HTMLElement} */ let heldSec;
    /** @type {HTMLElement} */ let heldCaption;
    /** @type {HTMLElement} */ let heldCards;
    /** @type {HTMLElement} */ let blockedSec;
    /** @type {HTMLElement} */ let blockedCaption;
    /** @type {HTMLElement} */ let blockedCards;
    /** @typedef {{ reducedMotion: () => boolean }} PanelKit */
    const panel = /** @type {Window & { OpenLoopPanel: PanelKit }} */ (/** @type {unknown} */ (window)).OpenLoopPanel;
    if (!panel) throw new Error('ideas: panel.js failed to load — the reveal\'s motion policy is required wiring, not an optional skin');
    /** @typedef {{ isOpen: (row: HTMLElement) => boolean, setOpen: (row: HTMLElement, open: boolean) => void, mount: (scope: ParentNode) => void, STACK_BP: number, stacked: (rail: HTMLElement) => boolean }} HeaderKit */
    const headerKit = /** @type {Window & { OpenLoopHeader: HeaderKit }} */ (/** @type {unknown} */ (window)).OpenLoopHeader;
    if (!headerKit) throw new Error('ideas: header.js failed to load — the extension row is required wiring, not an optional skin');
    console.assert(typeof headerKit.isOpen === 'function' && typeof headerKit.setOpen === 'function'
        && typeof headerKit.stacked === 'function' && Number.isFinite(headerKit.STACK_BP) && headerKit.STACK_BP > 0,
        'ideas: OpenLoopHeader must expose isOpen, setOpen, stacked and positive STACK_BP');
    /** @typedef {{ mount: () => () => void | Promise<void>, countUnread: (scope: ParentNode, data: { instances: object[] }) => void, settled: () => Promise<void> }} ViewSwitchKit */
    const switchKit = /** @type {Window & { OpenLoopViewSwitch: ViewSwitchKit }} */ (/** @type {unknown} */ (window)).OpenLoopViewSwitch;
    if (!switchKit) throw new Error('ideas: viewswitch.js failed to load — the switch is required wiring, not an optional skin');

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
        assertMachineShape(data.machine);
        if (data.current !== undefined) assertCurrentSeat(data.current);
        if (!Array.isArray(data.done)) {
            throw new Error('Server sent a malformed finished list.');
        }
        if (!Array.isArray(data.blocked)) {
            throw new Error('Server sent a malformed blocked list.');
        }
        assertRunningLane(data);
        data.ideas.forEach(assertIdeaShape);
        data.paused.forEach(assertIdeaShape);
        data.blocked.forEach(assertIdeaShape);
        for (const idea of data.done) {
            assertIdeaShape(idea);
            if (idea.state !== 'done') {
                throw new Error('Server sent a non-done idea in the finished lane.');
            }
        }
        for (const idea of data.blocked) {
            if (idea.state !== 'blocked') {
                throw new Error('Server sent a non-blocked idea in the blocked lane.');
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

    /** the wire's `machine.id` is what `this machine` is judged against — a missing one would name every holder a stranger
     * @param {*} machine */
    function assertMachineShape(machine) {
        if (typeof machine !== 'object' || machine === null || typeof machine.id !== 'string' || machine.id === '') {
            throw new Error('Server sent a malformed machine identity.');
        }
    }

    /** a named holder rides with the server's verdict on it — the page paints "finishing" from `live`, never from a guess
     * @param {*} idea */
    function assertOwnerShape(idea) {
        const claimed = idea.claimed_by !== undefined;
        if (claimed && (typeof idea.claimed_by !== 'string' || idea.claimed_by === '' || typeof idea.live !== 'boolean')) {
            throw new Error('Server sent an idea owner without a string id and a boolean liveness.');
        }
        if (!claimed && idea.live === true) throw new Error('Server sent a live verdict on an idea that names no holder.');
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
        assertOwnerShape(idea);
        if (idea.steps !== subtasksOf(idea).length) throw new Error('Server idea `steps` contradicts its micro-task ledger.');
    }

    function assertSubtasksShape(idea) {
        for (const step of subtasksOf(idea)) {
            if (typeof step !== 'object' || step === null || typeof step.id !== 'string' || typeof step.task !== 'string') {
                throw new Error('Server sent a malformed micro-task.');
            }
            if (step.result !== undefined && step.result !== 'ok' && step.result !== 'failed' && step.result !== 'blocked') {
                throw new Error(`Unknown micro-task result: ${step.result}`);
            }
            if (step.output !== undefined && typeof step.output !== 'string') {
                throw new Error('Server sent a malformed micro-task output.');
            }
            if (step.feedback !== undefined && typeof step.feedback !== 'string') {
                throw new Error('Server sent a malformed micro-task feedback.');
            }
        }
    }

    // MARK: the track cut — one lane, left → right: the seat · [0] as UP NEXT · the rest in wire order (held ideas leave the track for the held shelf)
    /** @typedef {{ current?: FixtureIdea, upcoming: FixtureIdea[], held: FixtureIdea[] }} TrackCut */
    const NEVER_RAN = -Infinity;

    /** @param {FixtureIdea} idea */
    function ranAt(idea) {
        if (idea.last_executed_at === undefined) return NEVER_RAN;
        return idea.last_executed_at;
    }

    /** the wire's project-pauses map — the gate guarantees it, so an absent one is a bug the cut names, never a silent "nothing held"
     * @param {{ project_pauses: Record<string, boolean> }} data @returns {Record<string, boolean>} */
    function projectPausesOf(data) {
        assertIdeas(data.project_pauses !== undefined, "projectPausesOf: the gate read the wire's project-pauses map");
        return data.project_pauses;
    }

    /** @param {Record<string, boolean>} pauses @param {FixtureIdea} idea @returns {boolean} */
    function isHeldBy(pauses, idea) {
        return pauses[idea.instance_id] === true;
    }

    /** @param {FixtureIdea[]} source @param {FixtureIdea[]} first @param {FixtureIdea[]} second @returns {boolean} */
    function isOrderPreservingPartition(source, first, second) {
        if (first.length + second.length !== source.length) return false;
        let i = 0, j = 0;
        for (const item of source) {
            if (i < first.length && first[i] === item) i += 1;
            else if (j < second.length && second[j] === item) j += 1;
            else return false;
        }
        return i === first.length && j === second.length;
    }

    /** @param {{ ideas: FixtureIdea[], current?: FixtureIdea, project_pauses: Record<string, boolean> }} data @returns {TrackCut} */
    function trackOf(data) {
        assertIdeas(Array.isArray(data.ideas), "trackOf: the cut reads the wire's ideas array");
        console.assert(data.ideas.every(idea => idea.id !== data.current?.id),
            'trackOf: the seat is never queued — one idea, one slot on the track');
        const pauses = projectPausesOf(data);
        const upcoming = data.ideas.filter(idea => !isHeldBy(pauses, idea));
        const held = data.ideas.filter(idea => isHeldBy(pauses, idea));
        return { current: data.current, upcoming, held };
    }

    // MARK: card paint — every lane maps explicitly; Record<Lane,…> flags a gap at check time, assertLane at run time
    /** @typedef {'next'|'current'|'elsewhere'|'paused'|'done'|'held'|'rot'|'blocked'} Lane */
    /** @typedef {{ classes: string, badge: string, ink: string[] }} LaneSpec */
    const HELD_CARD_CLASS = 'idea-card--held';
    const HELD_BADGE_CLASS = 'idea-slot-badge--held';
    const HELD_BADGE_LABEL = '⏸ HELD';
    const HELD_BADGE_TITLE = "This project's ideas are held — no new turns until resumed on the Projects page; other projects keep rotating.";
    const HELD_CHIP_HTML = `<span class="idea-slot-badge ${HELD_BADGE_CLASS}" title="${HELD_BADGE_TITLE}">${HELD_BADGE_LABEL}</span>`;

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
        // the held shelf: project's ideas paused — flat shelf pose; single HELD chip painted by heldChipHtml
        held: {
            classes: `cell cell--flat idea-card ${HELD_CARD_CLASS}`,
            badge: '',
            ink: ['background-color', 'border-left-color', 'border-left-width']
        },
        rot: { classes: 'cell idea-card', badge: '', ink: [] },
        blocked: {
            classes: 'cell idea-card idea-card--blocked',
            badge: '<span class="idea-slot-badge idea-slot-badge--blocked">? DECISION NEEDED</span>',
            ink: ['background-color', 'border-top-color', 'border-left-color', 'border-left-width']
        },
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

    // MARK: project hold — the per-project lever's client read (held queued ideas sit on the held shelf; live/paused cards keep their lane + chip)
    /** @param {FixtureIdea} idea @param {Lane} lane @returns {boolean} */
    function isHeldCard(idea, lane) {
        return lane === 'held' || idea.held === true;
    }

    /** @param {FixtureIdea} idea @param {Lane} lane @returns {string} */
    function heldChipHtml(idea, lane) {
        return isHeldCard(idea, lane) ? HELD_CHIP_HTML : '';
    }

    function projectChipHtml(idea) {
        return `<span class="idea-card-project" title="${esc(idea.instance_id)}">${esc(shortPath(idea.instance_id))}</span>`;
    }

    // the JS twin of IdeaHandler.swift's machineLabelPrefix / machineLabelIdLength — ONE spelling of a holder, two languages
    const MACHINE_LABEL_PREFIX = 'machine · ';
    const MACHINE_LABEL_ID_LENGTH = 4;
    /** the only name a user has for their own box — no other surface ever shows them their own machine id */
    const THIS_MACHINE = 'this machine';
    const CLOCK_GLYPH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5l3 1.8"/></svg>';
    /** the wire's `machine.id` — THIS machine, the one every claimed_by is judged against (set on every paint) */
    let machineId = '';

    /** @param {string} claimedBy */
    function holderLabel(claimedBy) {
        return `${MACHINE_LABEL_PREFIX}${claimedBy.slice(0, MACHINE_LABEL_ID_LENGTH)}`;
    }

    /** `this machine` for one's own box, the fixed spelling for anyone else — the server's 409 says the same (IdeaHandler.finishingRefusal)
     * @param {string} holder */
    function machineNameOf(holder) {
        return holder === machineId ? THIS_MACHINE : holderLabel(holder);
    }

    /** a seat in the running lane — assertRunningIdea guarantees its owner @typedef {FixtureIdea & { claimed_by: string }} ClaimedIdea */

    /** the server's `live` verdict on a parked idea's owner, never a client clock — a stale marker is a dead machine's footprint and paints plain parked
     * @param {FixtureIdea} idea @returns {string} the holder's id, '' when the idea is merely parked */
    function finishingHolderOf(idea) {
        const claimed = typeof idea.claimed_by === 'string' && idea.claimed_by !== '';
        return idea.state === 'paused' && claimed && idea.live === true ? /** @type {string} */ (idea.claimed_by) : '';
    }

    /** which lanes name a holder — the elsewhere shelf always, a parked card only while a machine is still on its step, every other lane names none
     * @param {Lane} lane @param {FixtureIdea} idea @returns {string} */
    function holderNamedBy(lane, idea) {
        switch (lane) {
            case 'paused': return finishingHolderOf(idea);
            case 'elsewhere': return elsewhereHolderOf(idea);
            case 'next': case 'current': case 'done': case 'held': case 'rot': case 'blocked': return '';
        }
    }

    /** the elsewhere shelf's holder — assertRunningIdea guarantees one on every running idea
     * @param {FixtureIdea} idea @returns {string} */
    function elsewhereHolderOf(idea) {
        assertIdeas(typeof idea.claimed_by === 'string' && idea.claimed_by !== '',
            'the elsewhere lane names its holder — every running idea carries one');
        return /** @type {string} */ (idea.claimed_by);
    }

    /** the owner chip — the elsewhere shelf names a stranger; a finishing parked card names the machine still on its step, with a clock.
     * This machine's own running seat is the page's, not a stranger's, and wears none.
     * @param {FixtureIdea} idea @param {Lane} lane */
    function machineChipHtml(idea, lane) {
        const holder = holderNamedBy(lane, idea);
        if (holder === '') return '';
        return lane === 'paused' ? finishingChipHtml(holder) : `<span class="idea-card-machine" title="${esc(holder)}">${esc(holderLabel(holder))}</span>`;
    }

    /** the SAME chip class the elsewhere card wears — one skin, one room-tested rule; the card's finishing modifier re-inks it
     * @param {string} holder */
    function finishingChipHtml(holder) {
        const title = `The pause holds while ${machineNameOf(holder)} is still finishing the idea's current step — this chip clears on its own when the step ends.`;
        return `<span class="idea-card-machine" title="${esc(title)}">${CLOCK_GLYPH}${esc(machineNameOf(holder))}</span>`;
    }

    function dateChipHtml(idea, lane) {
        // TODO(runtimer kit): `since` now has three consumers (mine + elsewhere + a finishing park) — promote it to a kit pose if a fourth appears; until then one helper, one tense
        const finishing = lane === 'paused' && finishingHolderOf(idea) !== '';
        if (lane === 'current' || lane === 'elsewhere' || finishing) return sinceChipHtml(idea, finishing);
        if (lane === 'done') return doneChipHtml(idea);
        const ran = idea.last_executed_at;
        const when = ran ? `ran ${fmtDate(ran)}` : `added ${fmtDate(idea.created_at)}`;
        const title = ran ? ` title="added ${esc(fmtDate(idea.created_at))}"` : '';
        return `<span class="idea-card-date"${title}>${esc(when)}</span>`;
    }

    function doneChipHtml(idea) {
        // done_at is the verdict's stamp; a done idea that predates the field falls back to its last claim (the server's own fallback)
        const when = `finished ${fmtDate(idea.done_at ?? idea.last_executed_at ?? idea.created_at)}`;
        return `<span class="idea-card-date" title="the moment the verifier retired this idea">${esc(when)}</span>`;
    }

    function dateSlotHtml(idea, lane) {
        return dateChipHtml(idea, lane) + trailToggleHtml(idea) + stateBtnHtml(idea, lane);
    }

    /** the claim time on whichever machine holds the turn — this machine's seat and the elsewhere shelf read it; a finishing park reads it as
     * the step's start, dated so the wait is a queue and not an anxiety
     * @param {FixtureIdea} idea @param {boolean} finishing */
    function sinceChipHtml(idea, finishing = false) {
        if (!idea.last_executed_at) return '';
        const clock = esc(fmtClock(idea.last_executed_at));
        const title = finishing ? `the step began at ${clock} — it clears on its own when it ends` : 'the claim time on the machine holding the turn';
        return `<span class="idea-card-date" title="${title}">since ${clock}</span>`;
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

    /** @param {{ task: string, result?: 'ok'|'failed'|'blocked', output?: string, feedback?: string }} step @param {number} number */
    function trailRowHtml(step, number) {
        assertIdeas(Number.isInteger(number) && number >= TRAIL_FIRST_NUMBER,
            `trail: a row is numbered off its own ledger position — got ${number}`);
        const failed = failedStep(step);
        const cls = failed ? ' idea-trail-row--failed' : '';
        const outcome = outcomeHtml(step, 'idea-trail-outcome');
        const feedback = step.feedback ? `<span class="idea-trail-feedback">USER FEEDBACK: ${esc(step.feedback)}</span>` : '';
        return `<div class="idea-trail-row${cls}"><span class="idea-trail-idx">#${number}</span><span class="idea-trail-text">${failed ? TRAIL_FAILED_MARK : ''}${esc(taskOf(step))}${outcome}${feedback}</span></div>`;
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
    /** @typedef {'idle'|'running'|'paused'|'done'|'blocked'} IdeaStateWire */

    /** @type {Record<IdeaStateWire, true>} */
    const KNOWN_STATES = { idle: true, running: true, paused: true, done: true, blocked: true };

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
        if (idea.state === 'blocked') {
            return `<button type="button" class="btn idea-decide-btn" data-tone="accent" data-instance="${esc(idea.instance_id)}" data-id="${esc(idea.id)}">Decide</button>`;
        }
        // nothing on the elsewhere card is actionable here — no lever to deaden (the server's 409 is the second line)
        if (idea.state === 'done' || lane === 'elsewhere') return '';
        // `live` and `finishingBy` are the SERVER's verdicts, never a `state === 'running'` guess — a stale seat must not promise a turn
        const holder = finishingHolderOf(idea);
        return ideaLever.html({
            scope: 'idea', label: '',
            held: idea.state === 'paused', live: idea.live === true, finishingBy: holder === '' ? '' : machineNameOf(holder),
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
        await postAndRepaint(ideaPath(instance, id, action), reason => ideaLever.alertText(action, 'idea', reason), () => refresh(TRACK_SCROLL.preserve));
        btn.disabled = false;
        chipBusy(false);
    }

    /** @param {boolean} busy */
    function chipBusy(busy) { chipBtn.disabled = busy; }

    /** @param {string} url @param {(reason: string) => string} alertFor @param {() => Promise<void>} repaint */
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
        // the ENGINE's finishing turn is always this machine's own and resumes legally — the scope keeps its play glyph and names no machine
        engineLever.update({ held: data.engine_paused, finishingBy: data.engine_paused && data.current ? THIS_MACHINE : '' });
    }

    async function toggleEngine() {
        if (engineToggle.disabled) return;
        engineToggle.disabled = true;
        chipBusy(true);
        const action = ideaLever.nextAction(engineToggle);
        await postAndRepaint(enginePath(action), reason => ideaLever.alertText(action, 'machine', reason), () => refresh(TRACK_SCROLL.preserve));
        engineToggle.disabled = false;
        chipBusy(false);
    }

    // MARK: stillness — an unchanged string never re-injects (a re-injected strip re-runs strip-in)
    const paintedHtml = new WeakMap();
    /** @param {HTMLElement | null} slot @param {string} html @returns {boolean} */
    function paintSlot(slot, html) {
        if (!(slot instanceof HTMLElement)) throw new Error('ideas: paintSlot needs a card slot from cardFor()');
        if (paintedHtml.get(slot) === html) return false;
        slot.innerHTML = html;
        paintedHtml.set(slot, html);
        return true;
    }

    /** @param {HTMLElement} card @param {FixtureIdea} idea @param {Lane} lane @param {LaneSpec} spec */
    function paintCardSlots(card, idea, lane, spec) {
        const stripChanged = paintSlot(card.querySelector('.idea-strip-slot'), stripHtml(idea, lane));
        if (stripChanged) delete card.dataset.moved;
        paintSlot(card.querySelector('.idea-card-meta-left'), spec.badge + machineChipHtml(idea, lane) + heldChipHtml(idea, lane) + wfChipHtml(idea) + projectChipHtml(idea));
        paintSlot(card.querySelector('.idea-card-date-slot'), dateSlotHtml(idea, lane));
        paintSlot(card.querySelector('.idea-trail-slot'), trailHtml(idea));
        assertTrailPair(card);
    }

    function paintedCard(idea, lane) {
        const card = cardFor(idea), spec = laneSpec(lane);
        card.className = spec.classes;
        card.classList.toggle(HELD_CARD_CLASS, isHeldCard(idea, lane));
        card.classList.toggle('idea-card--finishing', finishingHolderOf(idea) !== ''); // the parked pose plus ink and one edge — geometry never moves
        paintCardSlots(card, idea, lane, spec);
        if (lane === 'current' && card.dataset.lane && card.dataset.lane !== lane) beacon.ping(card);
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
        withCardFocusKept(() => repaintTrail(card, id));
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

    // /api/ideas answers the whole queue in one response — the prune reads an id absent from the payload as gone; a paged road would close cards silently
    function pruneOpen() {
        console.assert(expandedIdeas instanceof Set && payloadById instanceof Map, 'prune: state containers must be initialized');
        for (const id of expandedIdeas) if (!payloadById.has(id)) expandedIdeas.delete(id);
    }

    // MARK: card focus
    const LEVER_SELECTOR = '.idea-lever-btn';
    const TRAIL_TOGGLE_SELECTOR = '.idea-steps-toggle';
    const CARD_CONTROLS = [LEVER_SELECTOR, TRAIL_TOGGLE_SELECTOR];

    /** @typedef {{ id: string, control: string }} CardFocusAddress */

    /** @returns {CardFocusAddress | undefined} */
    function cardFocusAddress() {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement)) return undefined;
        const card = active.closest('.idea-card');
        if (card === null) return undefined;
        if (!(card instanceof HTMLElement)) throw new Error('focus: a card is an HTML element — the address reads its dataset');
        const id = card.dataset.ideaId;
        if (id === undefined) throw new Error('focus: a focused card lost its idea id — the address is keyed by it');
        const control = CARD_CONTROLS.find(selector => active.matches(selector));
        if (control === undefined) throw new Error(`focus: a reader holds only ${CARD_CONTROLS.join(' or ')} inside card ${id} — got ${active.tagName.toLowerCase()}`);
        return { id, control };
    }

    /** @param {string} id @returns {HTMLElement | undefined} */
    function cachedCard(id) {
        return Object.hasOwn(cards, id) ? cards[id] : undefined;
    }

    /** @param {CardFocusAddress} address */
    function restoreCardFocus(address) {
        const card = cachedCard(address.id);
        if (card === undefined) throw new Error(`focus: the card cache forgot ${address.id} — an address always resolves`);
        assertIdeas(CARD_CONTROLS.includes(address.control), `focus: an address names a card control — got ${address.control}`);
        const control = card.querySelector(address.control);
        if (control instanceof HTMLButtonElement && control.isConnected && !control.disabled) control.focus({ preventScroll: true });
    }

    /** @param {() => void} body */
    function withCardFocusKept(body) {
        assertIdeas(typeof body === 'function', 'withCardFocusKept: body must be a function');
        const was = cardFocusAddress();
        body();
        if (was !== undefined) restoreCardFocus(was);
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
        buildBlockedSection();
        buildTrack();
        buildElsewhereSection();
        buildDoneSection();
        buildPausedSection();
        buildHeldSection();
        listEl.append(blockedSec, queueSec, elsewhereSec, doneSec, pausedSec, heldSec, el('p', 'ideas-stage2', 'One idea at a time · round-robin · least-recently-touched first — the runner works while you don’t.'));
    }

    function buildBlockedSection() {
        blockedSec = el('div', 'idea-blocked-divider');
        blockedSec.hidden = true;
        blockedCaption = el('div', 'idea-lane-caption');
        blockedCards = el('div', 'idea-decision-track');
        blockedSec.append(blockedCaption, blockedCards);
    }

    // MARK: the rotation track — the scroller and its lane are built once (buildTrack); a poll only re-orders the lane in place (settle)
    const TRACK_LABEL = 'Idea rotation track';
    const SEAT_IDLE_ACTIVE_COPY = '⏳ Between ideas — the next tick (~60 s) claims the least-recently-touched.';
    const SEAT_IDLE_EMPTY_COPY = 'Seat idle — nothing runnable in the rotation right now.';

    function buildTrack() {
        track = el('div', TRACK_CLASS);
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
        const seat = el('div', 'idea-seat-idle', SEAT_IDLE_ACTIVE_COPY);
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

    const HELD_CAPTION_TITLE = "These ideas rejoin the rotation when the project's ideas are resumed on the Projects page.";
    const PROJECTS_HREF = '.';
    const HELD_HINT_HTML = `Resume a project’s ideas on <a href="${PROJECTS_HREF}">Projects</a> to return them to the lane.`;

    function buildHeldSection() {
        heldSec = el('div', 'idea-held-divider');
        heldSec.hidden = true;
        heldCaption = el('div', 'idea-lane-caption');
        heldCaption.title = HELD_CAPTION_TITLE;
        const hint = el('p', 'idea-held-hint');
        hint.innerHTML = HELD_HINT_HTML;
        heldCards = el('div', 'idea-held-cards');
        heldSec.append(heldCaption, hint, heldCards);
    }

    /** @param {TrackCut} cut @returns {{ nodes: HTMLElement[], seat: HTMLElement }} */
    function trackNodes(cut) {
        const seat = cut.current === undefined ? seatLine : paintedCard(cut.current, 'current');
        const nodes = [seat, ...cut.upcoming.map((idea, index) => paintedCard(idea, index === 0 ? 'next' : 'rot'))];
        console.assert(nodes[SEAT_INDEX] === seat && nodes.length === cut.upcoming.length + SINGLE_ACTIVE_SEAT,
            'trackNodes: the lane is the seat then one card per queued idea — nothing rides left of the seat');
        return { nodes, seat };
    }

    /** @param {TrackScrollMode} scrollMode */
    function assertTrackScrollMode(scrollMode) {
        assertIdeas(typeof scrollMode === 'string' && Object.hasOwn(TRACK_SCROLL, scrollMode),
            `Unknown track scroll mode: ${String(scrollMode)}`);
    }

    /** @param {HTMLElement} seat @param {TrackScrollMode} scrollMode */
    function applyTrackScroll(seat, scrollMode) {
        assertIdeas(seat instanceof HTMLElement && track.contains(seat), 'applyTrackScroll: seat must belong to track');
        assertTrackScrollMode(scrollMode);
        switch (scrollMode) {
            case TRACK_SCROLL.centerSeat: revealInTrack(seat); return;
            case TRACK_SCROLL.preserve: return;
        }
        throw new Error(`Unknown track scroll mode: ${String(scrollMode)}`);
    }

    /** @param {TrackScrollMode} scrollMode @returns {ReaderAnchor | undefined} */
    function anchorFor(scrollMode) {
        assertTrackScrollMode(scrollMode);
        switch (scrollMode) {
            case TRACK_SCROLL.preserve: return readerAnchor();
            case TRACK_SCROLL.centerSeat: return undefined;
        }
        throw new Error(`Unknown track scroll mode: ${String(scrollMode)}`);
    }

    /** @param {TrackCut} cut @param {{ ideas: FixtureIdea[], running: FixtureIdea[], current?: FixtureIdea, done: FixtureIdea[], paused: FixtureIdea[] }} data @param {TrackScrollMode} [scrollMode] */
    function paintQueue(cut, data, scrollMode = TRACK_SCROLL.preserve) {
        assertTrackScrollMode(scrollMode);
        assertIdeas(isOrderPreservingPartition(data.ideas, cut.upcoming, cut.held),
            `paintQueue: cut must partition wire ideas in order — got ${cut.upcoming.length}+${cut.held.length} of ${data.ideas.length}`);
        paintQueueNote(cut, data);
        const { nodes, seat } = trackNodes(cut);
        keepAnchorAcross(anchorFor(scrollMode), () => settle(trackLane, nodes));
        console.assert(track.contains(seat), 'paintQueue: settled lane must contain the active seat');
        applyTrackScroll(seat, scrollMode);
    }

    /** @param {[number, string][]} entries @returns {string[]} */
    function countClauses(entries) {
        return entries.flatMap(([count, label]) => count > 0 ? [`${count} ${label}`] : []);
    }

    /** @param {TrackCut} cut */
    function paintIdleSeat(cut) {
        const copy = cut.upcoming.length > 0 ? SEAT_IDLE_ACTIVE_COPY : SEAT_IDLE_EMPTY_COPY;
        if (seatLine.textContent !== copy) seatLine.textContent = copy;
    }

    /** @param {TrackCut} cut @param {{ running: FixtureIdea[], current?: FixtureIdea, done: FixtureIdea[], paused: FixtureIdea[] }} data */
    function paintQueueNote(cut, data) {
        const below = countClauses([
            [elsewhereOf(data).length, 'running elsewhere'], [data.done.length, 'finished'],
            [data.paused.length, 'paused'], [cut.held.length, 'held']
        ]).join(', ');
        paintIdleSeat(cut);
        queueNote.hidden = cut.upcoming.length > 0 || cut.current !== undefined;
        queueNote.textContent = below ? `Nothing queued — ${below} below.` : 'Nothing queued.';
    }

    // MARK: reconcile
    const MOVED_MARK = '1';
    const mountedBefore = new Set();

    function snapshotMountedCards() {
        mountedBefore.clear();
        for (const card of Object.values(cards)) if (card.isConnected) mountedBefore.add(card);
    }

    /** @param {HTMLElement} host @param {HTMLElement[]} nodes */
    function settle(host, nodes) {
        assertIdeas(host instanceof HTMLElement, 'settle: needs a mounted host');
        assertIdeas(nodes.every(node => node instanceof HTMLElement), 'settle: the compare is by identity — every node is an element');
        assertIdeas(new Set(nodes).size === nodes.length, 'settle: one node, one slot — a host never holds a node twice');
        nodes.forEach((node, i) => settleAt(host, node, i));
        [...host.children].slice(nodes.length).forEach(gone => gone.remove());
    }

    /** @param {HTMLElement} host @param {HTMLElement} node @param {number} i */
    function settleAt(host, node, i) {
        const at = host.children[i];
        if (at === node) return;
        host.insertBefore(node, at ?? null);
        if (mountedBefore.has(node)) node.dataset.moved = MOVED_MARK;
    }

    // MARK: Reader anchor
    /** @param {Element} node @returns {number} */
    function viewportLeftOf(node) {
        assertIdeas(node instanceof Element && node.isConnected, 'viewportLeftOf: requires a connected Element');
        const left = node.getBoundingClientRect().left;
        assertIdeas(Number.isFinite(left), `viewportLeftOf: left must be finite — got ${left}`);
        return left;
    }

    /** @returns {Element | undefined} */
    function anchorCard() {
        const lane = [...trackLane.children];
        if (lane.length === 0) return undefined;
        const edge = viewportLeftOf(track) - ANCHOR_TOLERANCE_PX;
        const whole = lane.find(node => viewportLeftOf(node) >= edge);
        return whole !== undefined ? whole : lane[SEAT_INDEX];
    }

    /** @typedef {{ node: Element, index: number, left: number }} ReaderAnchor */

    /** @returns {ReaderAnchor | undefined} */
    function readerAnchor() {
        if (track.scrollWidth <= track.clientWidth) return undefined;
        const node = anchorCard();
        if (node === undefined) return undefined;
        const index = [...trackLane.children].indexOf(node);
        assertIdeas(index >= 0, 'readerAnchor: anchor card must belong to trackLane');
        return { node, index, left: viewportLeftOf(node) };
    }

    /** @param {number} index @returns {Element | undefined} */
    function anchorHeir(index) {
        assertIdeas(Number.isInteger(index) && index >= 0, `anchorHeir: index must be a non-negative integer — got ${index}`);
        return index < trackLane.children.length ? trackLane.children[index] : undefined;
    }

    /** @param {ReaderAnchor} was */
    function assertReaderAnchor(was) {
        assertIdeas(was.node instanceof Element, 'readerAnchor: node must be an Element');
        assertIdeas(Number.isInteger(was.index) && was.index >= 0, `readerAnchor: invalid index ${was.index}`);
        assertIdeas(Number.isFinite(was.left), `readerAnchor: left must be finite — got ${was.left}`);
    }

    /** @param {ReaderAnchor} was */
    function restoreAnchorDrift(was) {
        const held = trackLane.contains(was.node) ? was.node : anchorHeir(was.index);
        if (held === undefined) return;
        const drift = viewportLeftOf(held) - was.left;
        assertIdeas(Number.isFinite(drift), `restoreAnchorDrift: drift must be finite — got ${drift}`);
        if (drift !== NO_DRIFT_PX) track.scrollLeft += drift;
    }

    /** @param {ReaderAnchor | undefined} was @param {() => void} body */
    function keepAnchorAcross(was, body) {
        assertIdeas(typeof body === 'function', 'keepAnchorAcross: body must be a function');
        if (was !== undefined) assertReaderAnchor(was);
        body();
        if (was === undefined || was.index === SEAT_INDEX) return;
        restoreAnchorDrift(was);
    }

    // MARK: the elsewhere shelf — running MINUS this machine's own seat: alive, listed, never claimable from here
    /** @param {{ running: FixtureIdea[], current?: FixtureIdea }} data @returns {FixtureIdea[]} */
    function elsewhereOf(data) {
        assertIdeas(Array.isArray(data.running), 'elsewhereOf: the shelf reads the wire\'s running array');
        return data.running.filter(idea => idea.id !== data.current?.id);
    }

    /** @param {HTMLElement} sec @param {HTMLElement} caption @param {HTMLElement} host @param {HTMLElement[]} nodes @param {string} text */
    function paintShelf(sec, caption, host, nodes, text) {
        assertIdeas(sec instanceof HTMLElement && caption instanceof HTMLElement, 'paintShelf: the skeleton mounts the shelf and its caption');
        if (caption.textContent !== text) caption.textContent = text;
        sec.hidden = nodes.length === 0;
        settle(host, nodes);
    }

    /** @param {FixtureIdea[]} seats */
    function paintElsewhere(seats) {
        paintShelf(elsewhereSec, elsewhereCaption, elsewhereCards, seats.map(idea => paintedCard(idea, 'elsewhere')),
            `── elsewhere · running on another machine (${seats.length}) ──`);
    }

    // MARK: the finished shelf — DONE ideas, newest-finished first; the executor never schedules them again
    /** @param {{ done: FixtureIdea[] }} data */
    function paintDone(data) {
        paintShelf(doneSec, doneCaption, doneCards, data.done.map(idea => paintedCard(idea, 'done')),
            `── done · out of the rotation (${data.done.length}) ──`);
    }

    /** @param {{ paused: FixtureIdea[] }} data */
    function finishingCount(data) {
        return data.paused.filter(idea => finishingHolderOf(idea) !== '').length;
    }

    /** @param {{ paused: FixtureIdea[] }} data */
    function paintPaused(data) {
        const finishing = finishingCount(data);
        paintShelf(pausedSec, pausedCaption, pausedCards, data.paused.map(idea => paintedCard(idea, 'paused')),
            `── paused · out of the rotation (${data.paused.length}${finishing ? ` · ${finishing} still finishing` : ''}) ──`);
    }

    // MARK: the held shelf — project-paused ideas, out of the execution lane until the project's ideas are resumed
    /** @param {FixtureIdea[]} seats */
    function paintHeld(seats) {
        paintShelf(heldSec, heldCaption, heldCards, seats.map(idea => paintedCard(idea, 'held')),
            `── held · project's ideas paused (${seats.length}) ──`);
    }

    /** @param {{ blocked: FixtureIdea[] }} data */
    function paintBlocked(data) {
        const seats = [...data.blocked].sort((a, b) =>
            ((b.last_executed_at ?? b.created_at) - (a.last_executed_at ?? a.created_at)) || a.id.localeCompare(b.id));
        paintShelf(blockedSec, blockedCaption, blockedCards, seats.map(idea => paintedCard(idea, 'blocked')),
            `── needs your decision (${seats.length}) ──`);
    }

    // MARK: the reveal — the ONE move the track owns: the track opens at the seat (and re-opens there on width resize), never on background refreshes
    /** @param {HTMLElement} card @returns {string} */
    function cardId(card) {
        const id = card.dataset.ideaId;
        if (id === undefined) throw new Error('cardId: a painted card carries no idea id — cardFor() sets it once and nothing clears it');
        return id;
    }

    /** @returns {ScrollBehavior} */
    function revealScrollBehavior() {
        return panel.reducedMotion() ? SCROLL_BEHAVIOR.auto : SCROLL_BEHAVIOR.smooth;
    }

    /** @param {HTMLElement} seat */
    function revealInTrack(seat) {
        assertIdeas(track.isConnected, "revealInTrack: a detached scroller reads zero rects — the reveal needs the page's own track");
        assertIdeas(seat instanceof HTMLElement && track.contains(seat), 'revealInTrack: seat must belong to the live track');
        const seatRect = seat.getBoundingClientRect();
        const trackRect = track.getBoundingClientRect();
        const seatCentre = seatRect.left + seatRect.width / 2;
        const trackCentre = trackRect.left + track.clientWidth / 2;
        const targetLeft = track.scrollLeft + seatCentre - trackCentre;
        console.assert(Number.isFinite(targetLeft), `revealInTrack: target scrollLeft must be finite — got ${targetLeft}`);
        track.scrollTo({ left: targetLeft, behavior: revealScrollBehavior() });
    }

    /** @returns {boolean} */
    function isTrackMounted() {
        return track !== undefined && track.isConnected;
    }

    function revealSeatOnResize() {
        if (!isTrackMounted()) return;
        const seats = track.querySelectorAll(SEAT_SELECTOR);
        console.assert(seats.length === SINGLE_ACTIVE_SEAT, `revealSeatOnResize: live track must contain one active seat — found ${seats.length}`);
        const seat = seats[0];
        if (!(seat instanceof HTMLElement)) throw new Error('revealSeatOnResize: the lane carries neither a seated claim nor the idle chair — every paint leaves one');
        revealInTrack(seat);
    }

    /** @param {{ ideas: FixtureIdea[], running: FixtureIdea[], current?: FixtureIdea, done: FixtureIdea[], paused: FixtureIdea[], blocked: FixtureIdea[], project_pauses: Record<string, boolean> }} data @param {TrackCut} [cut] */
    function updateTag(data, cut = trackOf(data)) {
        const failed = failedStepsOf(data);
        const active = countClauses([
            [data.current === undefined ? 0 : 1, 'running'],
            [elsewhereOf(data).length, 'running elsewhere'],
            [failed, `failed step${failed === 1 ? '' : 's'}`]
        ]);
        tagEl.title = 'Failures counted across every idea’s full micro-task history.';
        writeTagIfMoved([`${cut.upcoming.length} queued`, ...active, ...shelfCounts(data, cut)].join(' · '));
    }

    /** the shelves' clauses, in the page's own order — a zero count says nothing. `paused` keeps counting EVERY paused idea;
     * `still finishing` is its sub-count — the word "still" is what makes the subset legible at a glance
     * @param {{ done: FixtureIdea[], paused: FixtureIdea[], blocked: FixtureIdea[] }} data @param {TrackCut} cut @returns {string[]} */
    function shelfCounts(data, cut) {
        return countClauses([
            [data.done.length, 'done'], [data.paused.length, 'paused'],
            [finishingCount(data), 'still finishing'], [cut.held.length, 'held'],
            [data.blocked.length, 'needs decision']
        ]);
    }

    /** current rides running, so its steps are counted once — never twice
     * @param {{ ideas: FixtureIdea[], paused: FixtureIdea[], running: FixtureIdea[], blocked: FixtureIdea[] }} data @returns {number} */
    function failedStepsOf(data) {
        return [...data.ideas, ...data.paused, ...data.running, ...data.blocked]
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
        for (const idea of data.blocked) payloadById.set(idea.id, idea);
        for (const idea of data.running) payloadById.set(idea.id, idea); // the elsewhere card's trail repaints from here
        if (data.current) payloadById.set(data.current.id, data.current);
    }

    /** @param {ReturnType<typeof sanityFixture>} data @param {TrackScrollMode} [scrollMode] */
    function paint(data, scrollMode = TRACK_SCROLL.preserve) {
        assertTrackScrollMode(scrollMode);
        machineId = data.machine.id; // judged on every paint — the gate read its shape first
        markHeld(data);
        const cut = trackOf(data);
        updateTag(data, cut);
        paintEngine(data);
        cachePayloads(data);
        pruneOpen();
        if (isEmptyQueue(cut, data)) renderEmptyTotal();
        else paintLanes(cut, data, scrollMode);
    }

    /** @param {TrackCut} cut @param {{ running: FixtureIdea[], current?: FixtureIdea, done: FixtureIdea[], paused: FixtureIdea[], blocked: FixtureIdea[] }} data */
    function isEmptyQueue(cut, data) {
        // a foreign live seat or held idea counts: a queue with work off the track is never empty
        const lanes = [cut.upcoming, cut.held, data.paused, data.done, data.blocked, elsewhereOf(data)];
        return cut.current === undefined && lanes.every(lane => lane.length === 0);
    }

    function ensureSkeleton() {
        if (painted) return;
        buildSkeleton();
        listPose = { name: null, html: '' };
        clearMovedMarks();
        console.assert(isTrackMounted(), 'paintLanes: buildSkeleton must mount the track');
    }

    function clearMovedMarks() {
        for (const card of Object.values(cards)) delete card.dataset.moved;
    }

    /** @param {TrackCut} cut @param {{ ideas: FixtureIdea[], running: FixtureIdea[], current?: FixtureIdea, done: FixtureIdea[], paused: FixtureIdea[], blocked: FixtureIdea[] }} data @param {TrackScrollMode} scrollMode */
    function paintHosts(cut, data, scrollMode) {
        paintBlocked(data);
        paintQueue(cut, data, scrollMode);
        paintElsewhere(elsewhereOf(data));
        paintDone(data);
        paintPaused(data);
        paintHeld(cut.held);
    }

    /** @param {TrackCut} cut @param {{ ideas: FixtureIdea[], running: FixtureIdea[], current?: FixtureIdea, done: FixtureIdea[], paused: FixtureIdea[], blocked: FixtureIdea[] }} data @param {TrackScrollMode} scrollMode */
    function paintLanes(cut, data, scrollMode) {
        assertTrackScrollMode(scrollMode);
        ensureSkeleton();
        snapshotMountedCards();
        withCardFocusKept(() => paintHosts(cut, data, scrollMode));
        painted = true;
    }

    /** @param {{ ideas: FixtureIdea[], paused: FixtureIdea[], running: FixtureIdea[], current?: FixtureIdea, project_pauses: Record<string, boolean> }} data */
    function markHeld(data) {
        const pauses = projectPausesOf(data);
        const holdableLanes = [data.ideas, data.paused, data.running];
        assertIdeas(holdableLanes.every(Array.isArray), 'markHeld: the gate read every lane a chip can touch');
        for (const idea of holdableLanes.flat()) idea.held = isHeldBy(pauses, idea);
        if (data.current) data.current.held = isHeldBy(pauses, data.current);
        // DONE ideas wear no HELD chip — the hold is a rotation lever, and their rotation is over
    }

    function renderEmptyTotal() {
        console.assert(expandedIdeas.size === 0, `open: the empty pose leaves nothing open — pruneOpen() runs before it — read ${[...expandedIdeas].join(',')}`);
        paintPose(POSE.empty, emptyStateHtml());
        painted = false;
    }

    // MARK: states — the quiet moments ride the shared kit (placeholder.js)
    /** @param {Pose} pose @param {string} html */
    function paintPose(pose, html) {
        assertIdeas(Object.hasOwn(POSE, pose) && typeof html === 'string',
            `paintPose: a named pose and its html — got pose '${String(pose)}'`);
        if (listPose.name === pose && listPose.html === html) return;
        listPose = { name: pose, html };
        listEl.innerHTML = html;
    }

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
        paintPose(POSE.loading, placeholderModule.html({ pose: 'loading', title: 'Loading…' }));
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

    // MARK: running-tasks badge
    /** @returns {HTMLElement} */
    function needBadgeSeat() {
        console.assert(RUNNING_BADGE_ID.length > 0, 'needBadgeSeat: RUNNING_BADGE_ID must be non-empty');
        const badge = document.getElementById(RUNNING_BADGE_ID);
        if (!(badge instanceof HTMLElement)) throw new Error(`ideas: ${RUNNING_BADGE_SEAT} missing — the fleet's running-tasks badge is required markup`);
        console.assert(badge.isConnected, `needBadgeSeat: ${RUNNING_BADGE_SEAT} must be connected`);
        return badge;
    }

    /** @returns {RunningBadgeHandle} */
    function makeRunningBadge() {
        if (!badgeModule) throw new Error('ideas: runningbadge.js failed to load — the running badge is required wiring, not an optional skin');
        console.assert(typeof badgeModule.mount === 'function', 'makeRunningBadge: OpenLoopRunningBadge.mount must be a function');
        console.assert(Number.isFinite(pollSeconds) && pollSeconds > 0, `makeRunningBadge: pollSeconds must be positive — read ${pollSeconds}`);
        const handle = badgeModule.mount(badgeEl, { scopePath: FLEET_WIDE_BADGE_SCOPE, pollSeconds });
        console.assert(typeof handle.update === 'function', 'makeRunningBadge: mounted handle must expose update()');
        return handle;
    }

    // Status, not content: the second .then argument swallows the fetch's own rejection alone — a count-contract throw stays unhandled and surfaces.
    /** @returns {Promise<void>} */
    function refreshFleet() {
        return fetchJson(fleetEndpoint).then(data => {
            switchKit.countUnread(document, data);
            runningBadge.update(data.instances);
        }, () => {});
    }

    /** @param {TrackScrollMode} scrollMode */
    async function fetchAndPaintQueue(scrollMode) {
        const data = await fetchJson(queueEndpoint);
        assertQueueShape(data);
        paint(data, scrollMode);
        countdown.reset();
    }

    /** @param {TrackScrollMode} scrollMode */
    async function refresh(scrollMode) {
        assertTrackScrollMode(scrollMode);
        assertIdeas(countdown !== undefined, 'refresh: countdown must be initialized before refreshing');
        refreshFleet();
        try {
            await fetchAndPaintQueue(scrollMode);
        } catch (err) {
            countdown.fail();
            paintError(err);
        }
    }

    /** @param {unknown} err */
    function paintError(err) {
        if (painted) return;
        paintPose(POSE.fail, errorStateHtml(err instanceof Error ? err.message : String(err)));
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
        console.assert(chip instanceof HTMLButtonElement, 'makeCountdown: countdown chip must be a button element');
        const cd = chipFactory(chip, pollSeconds, {
            digits: chipDigits(chip), onZero: () => { refresh(TRACK_SCROLL.preserve); }, title: chipTitle, failTitle: chipFailTitle
        });
        cd.start();
        chip.addEventListener('click', manualRefresh);
        return cd;
    }

    async function manualRefresh() {
        chipBusy(true);
        try { await refresh(TRACK_SCROLL.preserve); }
        finally { chipBusy(false); }
    }

    let widthRevealBound = false;

    function bindWidthResizeReveal() {
        assertIdeas(!widthRevealBound, 'bindWidthResizeReveal: the window owns one width listener — a second bind glides the lane twice per turn');
        widthRevealBound = true;
        const initialWidth = window.innerWidth;
        console.assert(initialWidth > 0 && RESIZE_REVEAL_DEBOUNCE_MS > 0, 'bindWidthResizeReveal: viewport width and debounce delay must be positive');
        window.addEventListener('resize', widthChangeListener(initialWidth));
    }

    /** @param {number} initialWidth @returns {() => void} */
    function widthChangeListener(initialWidth) {
        let lastWidth = initialWidth;
        let resizeTimer = NO_RESIZE_TIMER;
        return () => {
            const width = window.innerWidth;
            if (width === lastWidth) return;
            lastWidth = width;
            resizeTimer = rearmResizeReveal(resizeTimer);
        };
    }

    /** @param {number} previous @returns {number} */
    function rearmResizeReveal(previous) {
        window.clearTimeout(previous);
        return window.setTimeout(revealSeatOnResize, RESIZE_REVEAL_DEBOUNCE_MS);
    }

    /** @param {FixtureIdea | undefined} idea */
    function openDecision(idea) {
        if (!idea) return;
        promptKit.open({ instance: idea.instance_id, idea: idea, onDecided: () => refresh(TRACK_SCROLL.preserve) });
    }

    /** @param {Element} target @returns {boolean} */
    function decisionClick(target) {
        return decideButtonClick(target) || blockedCardClick(target);
    }

    /** @param {Element} target @returns {boolean} */
    function decideButtonClick(target) {
        const decideBtn = target.closest('.idea-decide-btn');
        if (!(decideBtn instanceof HTMLButtonElement)) return false;
        if (decideBtn.dataset.id === undefined) throw new Error('ideas: Decide button carries no data-id — stateBtnHtml sets it once');
        const idea = payloadById.get(decideBtn.dataset.id);
        if (idea) openDecision(idea); else openById(decideBtn);
        return true;
    }

    /** @param {Element} target @returns {boolean} */
    function blockedCardClick(target) {
        const card = target.closest('.idea-card');
        if (!(card instanceof HTMLElement) || card.dataset.lane !== 'blocked' || !card.dataset.ideaId) return false;
        if (target.closest('button, a, input, textarea, select')) return false;
        const idea = payloadById.get(card.dataset.ideaId);
        if (!idea) return false;
        openDecision(idea);
        return true;
    }

    /** @param {HTMLButtonElement} btn */
    function openById(btn) {
        if (btn.dataset.instance === undefined || btn.dataset.id === undefined) {
            throw new Error('ideas: Decide button carries no data-instance / data-id — stateBtnHtml sets both');
        }
        promptKit.open({ instance: btn.dataset.instance, ideaId: btn.dataset.id });
    }

    /** @param {MouseEvent} e */
    function handleListClick(e) {
        if (!(e.target instanceof Element)) return;
        if (decisionClick(e.target)) return;
        const stateBtn = e.target.closest(LEVER_SELECTOR);
        if (stateBtn instanceof HTMLButtonElement) { toggleIdeaState(stateBtn); return; }
        const btn = e.target.closest(TRAIL_TOGGLE_SELECTOR);
        if (btn instanceof HTMLButtonElement) toggleTrail(btn);
    }

    function startPolling() {
        countdown = makeCountdown(chipBtn);
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(TRACK_SCROLL.preserve); });
        engineToggle.addEventListener('click', toggleEngine);
        listEl.addEventListener('click', handleListClick);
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
     * @property {{ id: string, task: string, result?: 'ok'|'failed'|'blocked', output?: string, feedback?: string }[]} [mini_subtasks]
     * @property {string} [claimed_by]
     * @property {boolean} [live]
     * @property {boolean} [held]
     */

    /** the wire's own invariant, in fixtures too: `current` always rides `running` */
    const MY_CLAIM = 'this-machine';
    const CLAIMED_AT_MS = 1700000000000;

    /** @returns {{ ideas: FixtureIdea[], paused: FixtureIdea[], done: FixtureIdea[], blocked: FixtureIdea[], running: FixtureIdea[], current?: FixtureIdea, machine: { id: string, name: string }, engine_paused: boolean, project_pauses: Record<string, boolean> }} */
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
            blocked: [],
            running: [],
            machine: { id: MY_CLAIM, name: 'box' },
            engine_paused: false,
            project_pauses: {}
        };
    }

    function sanityBlockedFixture() {
        const f = sanityFixture();
        f.blocked = [{ id: 'bl', text: 'needs a call', workflow_id: 'w', created_at: 40, last_executed_at: 600, instance_id: '/proj/x', state: 'blocked', steps: 2,
            mini_subtasks: [{ id: 'bl0', task: 'earlier pick', result: 'blocked', output: 'old note', feedback: 'blue' },
                            { id: 'bl1', task: 'pick one', result: 'blocked', output: 'which one?' }] }];
        return f;
    }

    function sanityFinishingFixture() {
        const f = sanityFixture();
        const [parked] = f.paused;
        f.paused = [{ ...parked, claimed_by: MY_CLAIM, live: true, last_executed_at: CLAIMED_AT_MS }, { ...parked, id: 'parked-plain' }];
        return f;
    }

    function sanityFinishingElsewhereFixture() {
        const f = sanityFinishingFixture();
        f.paused = [{ ...f.paused[0], claimed_by: 'other-machine-42' }, f.paused[1]];
        return f;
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
        return { ...sanityFixture(), project_pauses: { '/proj/x': true } };
    }

    function sanityHeldOnlyFixture() {
        return { ...sanityHeldFixture(), ideas: [sanityFixture().ideas[0]], paused: [], done: [] };
    }

    function sanityMidRunHeldFixture() {
        const running = sanityRunningFixture();
        const sibling = { ...sanityFixture().ideas[0], id: 'a2' };
        return { ...running, ideas: [...running.ideas, sibling], project_pauses: { '/proj/x': true } };
    }

    function sanityMidQueueHeldFixture() {
        const base = sanityFixture();
        const [first, second] = base.ideas;
        return { ...base, ideas: [first, second, { ...first, id: 'd' }], project_pauses: { '/proj/y': true } };
    }

    function sanityRunningFixture() {
        const f = sanityFixture();
        const [claimed] = f.ideas.splice(0, 1);
        f.current = { ...claimed, state: 'running', last_executed_at: CLAIMED_AT_MS, claimed_by: MY_CLAIM, live: true, steps: 3,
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
        return { ...sanityElsewhereFixture(), project_pauses: { '/proj/z': true } };
    }

    function sanityFullHouseFixture() {
        const f = sanityElsewhereFixture();
        const away = { ...f.ideas[0], id: 'away', text: 'held away', instance_id: '/proj/w' };
        return { ...f, ideas: [...f.ideas, away], done: sanityDoneFixture().done, project_pauses: { '/proj/w': true } };
    }

    function sanitySeatGoneFixture() {
        const f = sanityFullHouseFixture();
        const seat = f.current;
        if (seat === undefined) throw new Error('sanitySeatGoneFixture: the full house seats this machine — only the FOREIGN seat leaves');
        return { ...f, running: f.running.filter(idea => idea.id === seat.id) };
    }

    function sanityEmptyFixture() {
        return { ...sanityFixture(), ideas: [], paused: [] };
    }

    function sanityReorderedFixture() {
        const f = sanityFixture();
        return { ...f, ideas: [f.ideas[1], f.ideas[0], f.ideas[2]] };
    }

    function sanityReorderedAgainFixture() {
        const f = sanityFixture();
        return { ...f, ideas: [f.ideas[0], f.ideas[2], f.ideas[1]] };
    }

    function sanityGrownStripFixture() {
        const f = sanityFixture();
        const [first, deep, last] = f.ideas;
        const ledger = deep.mini_subtasks;
        if (ledger === undefined) throw new Error('sanityGrownStripFixture: the deep idea carries its ledger — the strip grows from it');
        const mini_subtasks = [...ledger, { id: 'm13', task: 'story 13' }];
        return { ...f, ideas: [first, { ...deep, steps: mini_subtasks.length, mini_subtasks }, last] };
    }

    function sanityNewcomerFixture() {
        const f = sanityFixture();
        const newcomer = { ...f.ideas[1], id: 'newcomer', text: 'a brand new idea' };
        return { ...f, ideas: [f.ideas[0], f.ideas[1], newcomer, f.ideas[2]] };
    }

    function sanityStripHeldFixture() {
        return { ...sanityGrownStripFixture(), project_pauses: { '/proj/y': true } };
    }

    function sanityStripSeatedFixture() {
        const f = sanityFixture();
        /** @type {FixtureIdea} */
        const seated = { ...f.ideas[1], state: 'running', last_executed_at: CLAIMED_AT_MS, claimed_by: MY_CLAIM, live: true };
        return { ...f, ideas: [f.ideas[0], f.ideas[2]], current: seated, running: [seated] };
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
        assertQueueShape(sanityFinishingFixture());
        assertQueueShape(sanityFinishingElsewhereFixture());
        assertRunningLaneRules();
        const ideas = sanityFixture().ideas;
        const finishing = sanityFinishingFixture().paused[0];
        mustThrow('a missing machine identity — every holder would read a stranger', () => { const { machine: _, ...bare } = sanityFixture(); assertQueueShape(/** @type {*} */ (bare)); });
        mustThrow('a parked idea naming a holder with no liveness verdict', () => assertQueueShape({ ...sanityFinishingFixture(), paused: [{ ...finishing, live: undefined }, sanityFixture().paused[0]] }));
        mustThrow('a parked idea naming an empty-string holder', () => assertQueueShape({ ...sanityFinishingFixture(), paused: [{ ...finishing, claimed_by: '' }, sanityFixture().paused[0]] }));
        mustThrow('a liveness verdict on an idea that names nobody', () => assertQueueShape({ ...sanityFixture(), paused: [{ ...sanityFixture().paused[0], live: true }] }));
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
    const CUT_EMPTY = '-';
    const OVERFLOW_RECRUITS = 6;
    const SCROLL_PARKED = 120;
    const PARK_ON_CARD = 3;
    const ANCHOR_SUITE_TICKS = 2;
    const RETIRED_IDEA_STATE = 'done';
    const RETIRED_DONE_AT_MS = 1;
    const CURRENT_LANE = 'current';
    const IDLE_SEAT_LABEL = 'the idle chair:seat';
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
        const seat = cut.current?.id ?? CUT_EMPTY;
        const queue = cut.upcoming.map(idea => idea.id).join(',') || CUT_EMPTY;
        const held = cut.held.map(idea => idea.id).join(',') || CUT_EMPTY;
        return `${seat} · ${queue} · ${held}`;
    }

    /** @typedef {[claim: string, wire: () => ({ ideas: FixtureIdea[], current?: FixtureIdea, project_pauses: Record<string, boolean> }), want: string]} CutCase */
    /** @type {CutCase[]} */
    const CUT_CASES = [
        ['the idle wire, verbatim', () => sanityFixture(), '- · a,c,b · -'],
        ['a live claim takes the seat and leaves the queue', () => sanityRunningFixture(), 'a · c,b · -'],
        ['no live claim — the seat stays empty, the queue verbatim', () => ({ ...sanityRunningFixture(), current: undefined }), '- · c,b · -'],
        ['nothing ever ran', () => ({ ideas: [stamped('n1'), stamped('n2'), stamped('n3')], project_pauses: {} }), '- · n1,n2,n3 · -'],
        ['a solo idea that ran last is still the queue — it is next again', () => ({ ideas: [stamped('solo', 900)], project_pauses: {} }), '- · solo · -'],
        ['a head wearing the newest stamp is never re-sorted', () => ({ ideas: [stamped('A', 999), stamped('B', 100), stamped('C')], project_pauses: {} }), '- · A,B,C · -'],
        ['the newest stamp parked mid-queue is never pulled forward', () => ({ ideas: [stamped('B'), stamped('A', 100), stamped('C', 10)], project_pauses: {} }), '- · B,A,C · -'],
        ['equal stamps keep the server order', () => ({ ideas: [stamped('t0'), stamped('t1', 50), stamped('t2', 50)], project_pauses: {} }), '- · t0,t1,t2 · -'],
        ['nothing queued, nothing seated', () => ({ ideas: [], project_pauses: {} }), '- · - · -'],
        ['a lone claim with nothing behind it', () => ({ ideas: [], current: runningIdea(), project_pauses: {} }), 'a · - · -'],
        ['held at index 0 leaves the track for the held shelf', () => sanityHeldFixture(), '- · c,b · a'],
        ['held mid-queue preserves wire order in both arrays', sanityMidQueueHeldFixture, '- · a,d · c'],
        ['all queued ideas held leaves upcoming empty', () => ({ ...sanityFixture(), project_pauses: { '/proj/x': true, '/proj/y': true } }), '- · - · a,c,b'],
        ['mid-run hold keeps current on seat while siblings move to held', () => sanityMidRunHeldFixture(), 'a · c,b · a2'],
        ['explicit false pause stays unheld', () => ({ ...sanityFixture(), project_pauses: { '/proj/x': false } }), '- · a,c,b · -'],
        ['an empty project_pauses map stays unheld', () => ({ ideas: [stamped('u1')], project_pauses: {} }), '- · u1 · -']
    ];

    function checkTrackCut() {
        for (const [claim, wire, want] of CUT_CASES) assertCut(claim, wire(), want);
        mustThrow('a wire with no project-pauses map — the gate refuses it before any cut', () => trackOf(/** @type {*} */ ({ ideas: [] })));
        assertShelvesStayOut();
        console.log('OK: checkTrackCut');
    }

    /** @param {string} claim @param {{ ideas: FixtureIdea[], current?: FixtureIdea, project_pauses: Record<string, boolean> }} data @param {string} want */
    function assertCut(claim, data, want) {
        const got = cutSignature(trackOf(data));
        console.assert(got === want, `track: ${claim} — want ${want}, got ${got}`);
    }

    function assertHeldPartitionOut() {
        const fixture = sanityHeldFixture(), cut = trackOf(fixture);
        const heldIds = new Set(cut.held.map(idea => idea.id));
        console.assert(trackIdeas(cut).every(idea => !heldIds.has(idea.id)), 'track: held ideas never intersect the track');
        console.assert(isOrderPreservingPartition(fixture.ideas, cut.upcoming, cut.held), 'track: upcoming and held partition wire ideas in order');
    }

    function assertShelvesStayOut() {
        const fixture = sanityDoneFixture();
        console.assert(fixture.done.map(idea => idea.id).join(',') === 'd2,d1', 'track: the finished shelf keeps the server\'s newest-finished order');
        console.assert(fixture.paused.length === 1 && fixture.paused[0].id === 'p', 'track: the parked shelf keeps its one idea');
        const shelf = new Set([...fixture.done, ...fixture.paused, ...elsewhereOf(sanityElsewhereFixture())].map(idea => idea.id));
        const aboard = trackIdeas(trackOf(fixture)).filter(idea => shelf.has(idea.id));
        console.assert(aboard.length === 0, `track: no shelf idea ever boards the track — got ${aboard.map(idea => idea.id).join(',')}`);
        assertHeldPartitionOut();
    }

    /** @param {TrackCut} cut @returns {FixtureIdea[]} */
    function trackIdeas(cut) {
        return [...cut.upcoming, cut.current].filter(idea => idea !== undefined);
    }

    /** @param {() => void | Promise<void>} body */
    async function withOwnTrack(body) {
        const saved = trackLets();
        const stage = document.body.appendChild(el('div', 'ideas-stage'));
        const host = stage.appendChild(el('div', 'ideas-column'));
        try { buildTrack(); host.append(queueSec); await body(); }
        finally { stage.remove(); restoreTrackLets(saved); }
    }

    /** @typedef {{ queueSec: HTMLElement, queueNote: HTMLElement, track: HTMLElement, trackLane: HTMLElement, seatLine: HTMLElement }} TrackLets */

    /** @returns {TrackLets} */
    function trackLets() { return { queueSec, queueNote, track, trackLane, seatLine }; }

    /** @param {TrackLets} saved */
    function restoreTrackLets(saved) { ({ queueSec, queueNote, track, trackLane, seatLine } = saved); }

    /** @returns {string} */
    function laneSignature() {
        return /** @type {HTMLElement[]} */ ([...trackLane.children]).map(node => node === seatLine ? 'seat' : `${cardId(node)}:${node.dataset.lane}`).join(' ');
    }

    /** @typedef {[claim: string, wire: () => ReturnType<typeof sanityFixture>, want: string]} LaneCase */
    /** @type {LaneCase[]} */
    const LANE_CASES = [
        ['idle: the empty seat · UP NEXT · the rest', () => sanityFixture(), 'seat a:next c:rot b:rot'],
        ['running: RUNNING · UP NEXT · the rest', () => sanityRunningFixture(), 'a:current c:next b:rot'],
        ['held: held idea leaves the track, next runnable becomes UP NEXT', () => sanityHeldFixture(), 'seat c:next b:rot'],
    ];

    async function checkTrackOrder() {
        await withOwnTrack(() => {
            for (const [claim, wire, want] of LANE_CASES) assertLanePose(wire(), claim, want);
            assertEmptyAndLoneSeat();
            mustThrow('a painted card without an idea id — never a quiet seat key', () => cardId(el('div', 'idea-card')));
        });
        console.log('OK: checkTrackOrder');
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture @param {string} claim @param {string} want */
    function assertLanePose(fixture, claim, want) {
        paintQueue(trackOf(fixture), fixture);
        console.assert(laneSignature() === want, `track: ${claim}, nothing rides left of the seat — got ${laneSignature()}`);
        assertOneSlotPerIdea();
        assertStillLane(fixture);
        assertRetiredSlotGone();
    }

    function assertRetiredSlotGone() {
        const aboard = RETIRED_TRACK_INK.filter(selector => track.querySelector(selector) !== null);
        console.assert(aboard.length === 0,
            `track: the LAST TURN slot and the lane captions stayed retired — still painting ${aboard.join(', ')}`);
    }

    function assertOneSlotPerIdea() {
        const ids = /** @type {HTMLElement[]} */ ([...trackLane.querySelectorAll('.idea-card')]).map(card => card.dataset.ideaId);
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

    function assertAllHeldTrack() {
        const allHeld = { ...sanityFixture(), project_pauses: { '/proj/x': true, '/proj/y': true } };
        paintQueue(trackOf(allHeld), allHeld);
        console.assert(laneSignature() === 'seat' && !queueNote.hidden && queueNote.textContent.includes('Nothing queued') && queueNote.textContent.includes('3 held'),
            `track: all queued held shows empty chair + held note — got '${queueNote.textContent}'`);
        console.assert(seatLine.textContent === SEAT_IDLE_EMPTY_COPY, 'track: empty idle seat never promises a ~60 s claim');
    }

    function assertEmptyAndLoneSeat() {
        const bare = { ...sanityFixture(), ideas: [] };
        paintQueue(trackOf(bare), bare);
        console.assert(laneSignature() === 'seat' && !queueNote.hidden && queueNote.textContent.includes('Nothing queued'),
            'track: nothing queued — the note shows above the empty chair');
        assertAllHeldTrack();
        const lone = { ...bare, current: runningIdea() };
        paintQueue(trackOf(lone), lone);
        console.assert(laneSignature() === 'a:current' && queueNote.hidden === true, 'track: a live claim with nothing behind it opens the track at the left edge');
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
        console.assert(face.overflowX === 'auto' && face.overflowY === 'hidden' && face.touchAction === 'auto' && face.overscrollBehavior === 'auto',
            'track: the scroller moves horizontally while leaving vertical touch and pinch-zoom free');
        assertVerticalTouchFree();
        console.assert(track.scrollWidth > track.clientWidth, 'track: the fixture overflows the scrollport');
        assertCardWidths(/** @type {HTMLElement[]} */ ([...trackLane.children]).map(node => node.offsetWidth));
        console.assert(getComputedStyle(trackLane).alignItems === 'flex-start', 'track: a taller card never stretches its neighbours');
    }

    const VERTICAL_TOUCH_OK = new Set(['auto', 'manipulation', 'pan-y']);

    /** @param {string} action */
    function allowsVerticalTouch(action) {
        return action.split(/\s+/).some(token => VERTICAL_TOUCH_OK.has(token));
    }

    function assertVerticalTouchFree() {
        for (const node of [track, trackLane, ...trackLane.children]) {
            const action = getComputedStyle(node).touchAction;
            console.assert(allowsVerticalTouch(action), `track: vertical touch must stay free on ${node.className || node.tagName} — got ${action}`);
        }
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
        const neighbours = () => /** @type {HTMLElement[]} */ ([...trackLane.children]).filter(node => node !== card).map(node => `${node.offsetTop}:${node.offsetHeight}`).join();
        const was = card.offsetHeight;
        const others = neighbours();
        expandedIdeas.add(deep.id);
        try {
            paintQueue(trackOf(fixture), fixture);
            console.assert(card.offsetHeight > was && neighbours() === others, 'trail: an unfolded trail grows its own card down — the neighbours\' tops and heights stay');
        } finally { expandedIdeas.delete(deep.id); }
    }

    /** @param {unknown[]} args @returns {ScrollToOptions} */
    function scrollCall(args) {
        const [first] = args;
        assertIdeas(typeof first === 'object' && first !== null,
            'scrollCall: the track scrolls with a ScrollToOptions object — a bare number is a convention this page never adopted');
        return /** @type {ScrollToOptions} */ (first);
    }

    /** @param {ScrollToOptions[]} calls @returns {() => void} */
    function stubTrackScroll(calls) {
        track.scrollTo = /** @type {typeof track.scrollTo} */ ((/** @type {unknown[]} */ ...args) => { calls.push(scrollCall(args)); });
        return () => { Reflect.deleteProperty(track, 'scrollTo'); };
    }

    /** @param {() => boolean} isReduced @param {typeof window.matchMedia} real @returns {typeof window.matchMedia} */
    function reducedMotionMatcher(isReduced, real) {
        return query => /reduced-motion/.test(query)
            ? /** @type {MediaQueryList} */ (/** @type {unknown} */ ({ matches: isReduced() }))
            : real.call(window, query);
    }

    /** @returns {{ calls: ScrollToOptions[], reduce: (on: boolean) => void, unstubScroll: () => void, restore: () => void }} */
    function revealSpy() {
        /** @type {ScrollToOptions[]} */ const calls = [];
        const real = window.matchMedia;
        let reduced = false;
        const unstubScroll = stubTrackScroll(calls);
        window.matchMedia = reducedMotionMatcher(() => reduced, real);
        return { calls, reduce: on => { reduced = on; }, unstubScroll, restore: () => { window.matchMedia = real; } };
    }

    async function checkTrackReveal() {
        assertResizeIgnoresADeadTrack();
        await withOwnTrack(() => runRevealSuite(window.scrollY));
        console.log('OK: checkTrackReveal');
    }

    /** @param {number} pageY */
    function runRevealSuite(pageY) {
        const spy = revealSpy();
        try {
            const [first, second, third, fourth] = ticks(withRecruits(sanityRunningFixture(), OVERFLOW_RECRUITS), REVEAL_TICKS);
            assertInvalidScrollModeRejected();
            assertRevealMoments(spy, first, second, third);
            assertBackgroundSwapsStayStill(spy, fourth);
            assertUnstubbedScrollStability(spy, pageY, first, second, fourth);
        } finally { spy.unstubScroll(); spy.restore(); }
    }

    function assertInvalidScrollModeRejected() {
        const fixture = sanityFixture();
        mustThrow('boolean scroll mode rejected', () => paintQueue(trackOf(fixture), fixture, /** @type {*} */ (true)));
        mustThrow('unknown scroll mode rejected', () => paint(fixture, /** @type {*} */ ('jump')));
        mustThrow('undefined scroll mode rejected', () => assertTrackScrollMode(/** @type {*} */ (undefined)));
    }

    /** @param {ReturnType<typeof revealSpy>} spy @param {ReturnType<typeof sanityFixture>} first @param {ReturnType<typeof sanityFixture>} second @param {ReturnType<typeof sanityFixture>} third */
    function assertRevealMoments(spy, first, second, third) {
        mustThrow('a next tick with no head to claim — never a running card without an id', () => advance({ ...sanityRunningFixture(), ideas: [] }));
        paintQueue(trackOf(first), first, TRACK_SCROLL.centerSeat);
        console.assert(spy.calls.length === 1 && spy.calls[0].behavior === SCROLL_BEHAVIOR.smooth, 'reveal: initial open centres the seat once — a smooth glide');
        paintQueue(trackOf(first), first, TRACK_SCROLL.preserve);
        console.assert(spy.calls.length === 1, 'reveal: a still background poll reveals nothing');
        paintQueue(trackOf(second), second, TRACK_SCROLL.preserve);
        console.assert(spy.calls.length === 1, 'reveal: a background seat change never scrolls — even when the seat peeks in view');
        spy.reduce(true);
        paintQueue(trackOf(third), third, TRACK_SCROLL.centerSeat);
        console.assert(spy.calls.length === 2 && spy.calls[1].behavior === SCROLL_BEHAVIOR.auto, 'reveal: reduced motion initial open jumps, never glides');
    }

    /** @param {ReturnType<typeof revealSpy>} spy @param {ReturnType<typeof sanityFixture>} fourth */
    function assertBackgroundSwapsStayStill(spy, fourth) {
        assertRevealSkipsWhenAway(spy, fourth);
        assertResizeReveals(spy);
        assertIdleOpenReveals(spy);
        assertRunningIdleSwapsStayStill(spy);
    }

    /** @param {ReturnType<typeof revealSpy>} spy */
    function assertIdleOpenReveals(spy) {
        spy.calls.length = 0;
        const idle = sanityFixture();
        paintQueue(trackOf(idle), idle, TRACK_SCROLL.centerSeat);
        console.assert(spy.calls.length === 1, 'reveal: initial open on an idle queue centres the idle seat once');
    }

    /** @param {ReturnType<typeof revealSpy>} spy */
    function assertRunningIdleSwapsStayStill(spy) {
        spy.calls.length = 0;
        const idle = sanityFixture(), running = sanityRunningFixture();
        paintQueue(trackOf(idle), idle, TRACK_SCROLL.preserve);
        paintQueue(trackOf(running), running, TRACK_SCROLL.preserve);
        const seated = need(track.querySelector(CURRENT_SEAT_SELECTOR), 'the seated card');
        console.assert(seated.classList.contains(BEACON_CLASS), 'reveal: arrival beacon still fires on background entry without scrolling');
        paintQueue(trackOf(idle), idle, TRACK_SCROLL.preserve);
        console.assert(spy.calls.length === 0, 'reveal: background idle ↔ running swaps never scroll');
    }

    /** @param {ReturnType<typeof revealSpy>} spy @param {number} pageY @param {ReturnType<typeof sanityFixture>} first @param {ReturnType<typeof sanityFixture>} second @param {ReturnType<typeof sanityFixture>} fourth */
    function assertUnstubbedScrollStability(spy, pageY, first, second, fourth) {
        spy.reduce(true);
        spy.unstubScroll();
        assertAReorderKeepsTheCard(first, second);
        assertSeatLandsInside(pageY, advance(fourth));
    }

    /** @param {ReturnType<typeof sanityFixture>} first @param {ReturnType<typeof sanityFixture>} second */
    function assertAReorderKeepsTheCard(first, second) {
        paintQueue(trackOf(first), first, TRACK_SCROLL.preserve);
        parkOnCard(PARK_ON_CARD);
        const was = parkedAnchor();
        paintQueue(trackOf(second), second, TRACK_SCROLL.preserve);
        assertAnchorHeld(was, 'an unstubbed tick re-order');
    }

    /** @param {ReturnType<typeof revealSpy>} spy */
    function assertResizeReveals(spy) {
        spy.calls.length = 0;
        revealSeatOnResize();
        console.assert(spy.calls.length === 1 && spy.calls[0].behavior === SCROLL_BEHAVIOR.auto, 'reveal: a resize centres the seat exactly once, honouring reduced motion');
    }

    /** @param {ScrollToOptions[]} calls */
    function probeDetachedTrackResize(calls) {
        buildTrack();
        console.assert(!isTrackMounted(), 'reveal: detached test track must report unmounted');
        stubTrackScroll(calls);
        revealSeatOnResize();
    }

    function assertResizeIgnoresADeadTrack() {
        console.assert(track === undefined, "reveal: the checks before this one restored their tracks — the never-painted state is the page's own here");
        revealSeatOnResize();
        const saved = trackLets();
        /** @type {ScrollToOptions[]} */ const calls = [];
        try { probeDetachedTrackResize(calls); }
        finally { restoreTrackLets(saved); }
        console.assert(calls.length === 0, 'reveal: a resize with no live track centres nothing — never painted, or detached by the empty pose');
    }

    // MARK: the width reveal — the ONE event allowed to move the lane after it opens: a changed width, debounced once, nothing else
    const WIDTH_CHANGE_PX = 1;
    const UNCHANGED_WIDTH_OFFSET_PX = 0;

    async function checkResizeReveal() {
        await withOwnTrack(runResizeRevealSuite);
        console.log('OK: checkResizeReveal');
    }

    function runResizeRevealSuite() {
        assertIdeas(isTrackMounted(), "runResizeRevealSuite: the suite reads the track withOwnTrack just built — a spy on the page's own track reads nothing");
        paintOverflowLane(); // the paint's own beacon timer arms before the capture — a captured timer never fires
        const spy = revealSpy();
        try { withCapturedTimers(timers => walkTheWidthReveal(spy, timers)); }
        finally { spy.unstubScroll(); spy.restore(); }
    }

    function paintOverflowLane() {
        const fixture = withRecruits(sanityRunningFixture(), OVERFLOW_RECRUITS);
        paintQueue(trackOf(fixture), fixture);
    }

    /** @param {ReturnType<typeof revealSpy>} spy @param {ResizeTimers} timers */
    function walkTheWidthReveal(spy, timers) {
        assertResizeArmsOnce(timers);
        assertResizeIgnoresSameWidth(timers);
        assertResizeDebounces(timers);
        assertResizeReArms(timers);
        assertResizeLandsOnSeat(spy, timers);
        assertResizeIsQuietUnmounted(spy, timers);
        assertTheGateNeverLatches(timers);
        assertResizeRefusesASecondBindAndEndsTheWalk();
    }

    /** @param {ResizeTimers} timers */
    function assertResizeArmsOnce(timers) {
        withWidthOffset(WIDTH_CHANGE_PX, dispatchResize);
        console.assert(timers.armed.length === 1,
            `reveal: the boot's one width listener answers one change with one timer — read ${timers.armed.length} timer(s)`);
    }

    /** @param {ResizeTimers} timers */
    function assertResizeIgnoresSameWidth(timers) {
        withWidthOffset(WIDTH_CHANGE_PX, dispatchResize);
        console.assert(timers.armed.length === 1,
            `reveal: a resize at the same width arms no timer — the URL bar must never move the lane under a thumb — read ${timers.armed.length}`);
    }

    /** @param {ResizeTimers} timers */
    function assertResizeDebounces(timers) {
        withWidthOffset(2 * WIDTH_CHANGE_PX, dispatchResize);
        const { delay } = lastArmed(timers);
        console.assert(timers.armed.length === 2 && delay === RESIZE_REVEAL_DEBOUNCE_MS && delay > 0,
            `reveal: a changed width arms exactly one ${RESIZE_REVEAL_DEBOUNCE_MS}ms timer — read ${timers.armed.length} × ${delay}ms`);
    }

    /** @param {ResizeTimers} timers */
    function assertResizeReArms(timers) {
        const { id: previous } = lastArmed(timers);
        withWidthOffset(3 * WIDTH_CHANGE_PX, dispatchResize);
        const live = liveResizeTimers(timers);
        console.assert(timers.cleared.has(previous) && live === 1,
            `reveal: a second change inside the window re-arms one timer, never two — read ${live} live`);
    }

    /** @param {ReturnType<typeof revealSpy>} spy @param {ResizeTimers} timers */
    function assertResizeLandsOnSeat(spy, timers) {
        const pageY = window.scrollY;
        timers.fire(lastArmed(timers).id);
        const call = theScroll(spy);
        console.assert(spy.calls.length === 1 && call.behavior === SCROLL_BEHAVIOR.smooth && window.scrollY === pageY,
            `reveal: the debounced callback centres the seat in one scroll — read ${spy.calls.length} scroll(s), left ${call.left}px, ${call.behavior}`);
        track.scrollLeft = call.left;
        assertSeatCentredInTrack("reveal: the seat lands on the scrollport's centre line after a width change");
    }

    /** @param {ReturnType<typeof revealSpy>} spy @returns {ScrollToOptions & { left: number }} */
    function theScroll(spy) {
        const [call] = spy.calls;
        if (call === undefined) throw new Error('ideas sanity: the debounced callback made no scroll — the listener never answered');
        const { left } = call;
        if (typeof left !== 'number' || !Number.isFinite(left)) throw new Error('ideas sanity: the debounced callback computed no finite scrollLeft — nothing to land on the seat');
        return { ...call, left };
    }

    /** @param {ReturnType<typeof revealSpy>} spy @param {ResizeTimers} timers */
    function assertResizeIsQuietUnmounted(spy, timers) {
        track.remove();
        spy.calls.length = 0;
        timers.fire(lastArmed(timers).id);
        console.assert(!isTrackMounted() && spy.calls.length === 0,
            `reveal: a track unmounted before the callback scrolls nothing, throws nothing — read ${spy.calls.length} scroll(s)`);
    }

    /** @param {ResizeTimers} timers */
    function assertTheGateNeverLatches(timers) {
        const heard = timers.armed.length;
        withWidthOffset(UNCHANGED_WIDTH_OFFSET_PX, dispatchResize);
        console.assert(timers.armed.length === heard + 1,
            `reveal: the gate compares and never latches — a change back to the page's own width arms one more timer — read ${timers.armed.length - heard}`);
    }

    // TODO(kit): the SECOND page that needs a once-only bind promotes this claim into sanity.js as assertOnceBound(label, fn) — the kit's JSDoc face is hand-copied into three pages, so it waits for that wearer.
    function assertResizeRefusesASecondBindAndEndsTheWalk() {
        assertIdeas(widthRevealBound, 'the boot bound the width listener once — a second bind is the one read the guard must refuse');
        mustThrow('a second width bind — the window owns one listener', bindWidthResizeReveal);
    }

    /** @param {ResizeTimers} timers @returns {ArmedTimer} */
    function lastArmed(timers) {
        const last = timers.armed.at(-1);
        if (last === undefined) throw new Error('ideas sanity: the resize capture holds no armed timer — the listener never answered');
        return last;
    }

    /** @param {ResizeTimers} timers @returns {number} */
    function liveResizeTimers(timers) {
        return timers.armed.filter(timer => !timers.cleared.has(timer.id)).length;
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
        paintQueue(trackOf(seated), seated, TRACK_SCROLL.preserve);
        console.assert(track.scrollLeft > SCROLL_ORIGIN_PX && spy.calls.length === 0, 'reveal: scrolled away down the queue — a lane change leaves the track where the user put it');
    }

    /** @param {string} label */
    function assertSeatCentredInTrack(label) {
        const seat = need(track.querySelector(CURRENT_SEAT_SELECTOR), 'the seated card').getBoundingClientRect();
        const scroller = track.getBoundingClientRect();
        const offCentre = (seat.left + seat.right) / 2 - (scroller.left + track.clientWidth / 2);
        const parkedAtTrackOrigin = track.scrollLeft === SCROLL_ORIGIN_PX;
        console.assert(Math.abs(offCentre) <= CENTRE_TOLERANCE_PX || parkedAtTrackOrigin, `${label} — got ${offCentre}px off at scrollLeft ${track.scrollLeft}`);
    }

    /** @param {number} pageY @param {ReturnType<typeof sanityFixture>} seated */
    function assertSeatLandsInside(pageY, seated) {
        track.scrollLeft = SCROLL_ORIGIN_PX;
        paintQueue(trackOf(seated), seated, TRACK_SCROLL.centerSeat);
        const r = need(track.querySelector(CURRENT_SEAT_SELECTOR), 'the seated card').getBoundingClientRect();
        const s = track.getBoundingClientRect();
        console.assert(r.left >= s.left - EDGE_TOLERANCE_PX && r.right <= s.right + EDGE_TOLERANCE_PX, `reveal: the seat ends fully inside the scroller — got ${r.left - s.left}..${r.right - s.left} of ${s.width}`);
        assertSeatCentredInTrack("reveal: the seat ends centred, or rests at the track's left edge (a wide stage cannot scroll before its start)");
        console.assert(window.scrollY === pageY, 'reveal: the page never moves — the reveal is horizontal only');
    }

    // MARK: Reader anchor checks
    /** @param {number} index */
    function parkOnCard(index) {
        assertIdeas(Number.isInteger(index) && index >= 0, `parkOnCard: index must be a non-negative integer — got ${index}`);
        assertIdeas(track.isConnected, 'parkOnCard: track must be connected');
        const card = need(trackLane.children[index], `lane child ${index}`);
        track.scrollLeft += viewportLeftOf(card) - viewportLeftOf(track);
    }

    /** @returns {ReaderAnchor} */
    function parkedAnchor() {
        const was = readerAnchor();
        if (was === undefined) throw new Error('anchor: the lane holds no card to read — the park left nothing under the thumb');
        return was;
    }

    /** @param {Element} node @returns {string} */
    function anchorLabel(node) {
        assertIdeas(node instanceof Element, 'anchorLabel: requires an Element');
        if (node === seatLine) return IDLE_SEAT_LABEL;
        const card = need(node, 'anchor card');
        return `${cardId(card)}:${laneOf(card)}`;
    }

    /** @param {ReaderAnchor} was */
    function assertAnchorIsAQueuedCard(was) {
        assertReaderAnchor(was);
        console.assert(was.node !== seatLine && laneOf(need(was.node, 'anchor card')) !== CURRENT_LANE,
            `anchor: the reader parks on a queued card, never the seat — read ${anchorLabel(was.node)}`);
    }

    /** @param {ReaderAnchor} was @param {string} label */
    function assertAnchorHeld(was, label) {
        assertReaderAnchor(was);
        assertIdeas(typeof label === 'string' && label.length > 0, 'assertAnchorHeld: label must be non-empty');
        const drift = viewportLeftOf(was.node) - was.left;
        assertIdeas(Number.isFinite(drift), `assertAnchorHeld: drift must be finite — got ${drift}`);
        console.assert(Math.abs(drift) <= ANCHOR_TOLERANCE_PX,
            `anchor: ${label} keeps the card under the thumb — read ${drift}px (one pixel is rounding; two is a slide)`);
    }

    async function checkReaderAnchor() {
        await withOwnTrack(runAnchorSuite);
        console.log('OK: checkReaderAnchor');
    }

    function runAnchorSuite() {
        const [first, second] = ticks(withRecruits(sanityRunningFixture(), OVERFLOW_RECRUITS), ANCHOR_SUITE_TICKS);
        paintQueue(trackOf(first), first, TRACK_SCROLL.preserve);
        parkOnCard(PARK_ON_CARD);
        assertAnchorIsAQueuedCard(parkedAnchor());
        assertAStillPaintHoldsTheCard(first);
        assertATickHoldsTheCard(second);
        assertAHeldAnchorIsReplaced(assertARetiredAnchorIsReplaced(second));
        assertTheSeatIsASlot();
    }

    /** @param {ReturnType<typeof sanityFixture>} same */
    function assertAStillPaintHoldsTheCard(same) {
        const was = parkedAnchor();
        paintQueue(trackOf(same), same, TRACK_SCROLL.preserve);
        assertAnchorHeld(was, 'a still poll');
    }

    /** @param {ReturnType<typeof sanityFixture>} next */
    function assertATickHoldsTheCard(next) {
        const was = parkedAnchor();
        paintQueue(trackOf(next), next, TRACK_SCROLL.preserve);
        assertAnchorHeld(was, 'a tick re-order');
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture */
    function assertARetiredAnchorIsReplaced(fixture) {
        const was = parkedAnchor(), id = cardId(need(was.node, 'parked anchor card'));
        const found = fixture.ideas.find(idea => idea.id === id);
        if (found === undefined) throw new Error(`anchor: parked idea '${id}' missing from fixture.ideas`);
        /** @type {FixtureIdea} */ const retired = { ...found, state: RETIRED_IDEA_STATE, done_at: RETIRED_DONE_AT_MS };
        const next = { ...fixture, ideas: fixture.ideas.filter(idea => idea.id !== id), done: [...fixture.done, retired] };
        paintQueue(trackOf(next), next, TRACK_SCROLL.preserve);
        assertAnchorHeld({ ...was, node: need(anchorHeir(was.index), 'heir of retired anchor') }, 'the heir of a retired anchor');
        return next;
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture */
    function assertAHeldAnchorIsReplaced(fixture) {
        const was = parkedAnchor(), id = cardId(need(was.node, 'parked anchor card'));
        const heldProject = '/proj/held-anchor';
        const ideas = fixture.ideas.map(idea => idea.id === id ? { ...idea, instance_id: heldProject } : idea);
        const next = { ...fixture, ideas, project_pauses: { ...fixture.project_pauses, [heldProject]: true } };
        paintQueue(trackOf(next), next, TRACK_SCROLL.preserve);
        assertAnchorHeld({ ...was, node: need(anchorHeir(was.index), 'heir of held anchor') }, 'the heir of a held anchor');
    }

    function assertTheSeatIsASlot() {
        const idle = withRecruits(sanityFixture(), OVERFLOW_RECRUITS);
        const running = withRecruits(sanityRunningFixture(), OVERFLOW_RECRUITS);
        paintQueue(trackOf(idle), idle, TRACK_SCROLL.preserve);
        track.scrollLeft = SCROLL_ORIGIN_PX;
        console.assert(parkedAnchor().node === seatLine, 'anchor: at the lane\'s start the card under the thumb is the seat');
        assertASeatSwapNeverScrolls(running);
        assertASeatSwapNeverScrolls(idle);
    }

    /** @param {ReturnType<typeof sanityFixture>} next */
    function assertASeatSwapNeverScrolls(next) {
        const was = parkedAnchor();
        assertIdeas(was.index === SEAT_INDEX, `anchor: seat swap expects index ${SEAT_INDEX} — got ${was.index}`);
        paintQueue(trackOf(next), next, TRACK_SCROLL.preserve);
        console.assert(track.scrollLeft === SCROLL_ORIGIN_PX, `anchor: a seat swap never scrolls — read scrollLeft ${track.scrollLeft}`);
        assertAnchorHeld({ ...was, node: need(anchorHeir(was.index), "seat's next occupant") }, "the seat's next occupant");
    }

    /** @param {HTMLElement} list */
    function assertHeldOnlyQueuePaint(list) {
        paint(sanityHeldOnlyFixture());
        console.assert(!needText(list, '#ideasList').includes('No ideas in the queue') && list.querySelector('.idea-held-cards [data-idea-id="a"]') !== null,
            'paint: a queue holding only held ideas paints the held shelf, never the empty pose');
        console.assert(needText(list.querySelector('.idea-none-queued'), 'queue note') === 'Nothing queued — 1 held below.',
            'paint: a held-only queue explains the held shelf below');
        console.assert(needText(list.querySelector('.idea-seat-idle'), 'idle seat') === SEAT_IDLE_EMPTY_COPY,
            'paint: a held-only queue paints the honest idle seat copy');
    }

    function checkQueuePaint() {
        const list = need(listEl, '#ideasList');
        const saved = saveListState();
        paint(sanityFixture());
        console.assert(Boolean(list.querySelector('.idea-seat-idle')) && Boolean(list.querySelector('.idea-card--next')),
            'paint: a queued-but-idle queue paints the seat + UP NEXT, not the empty pose');
        paint({ ...sanityFixture(), ideas: [], paused: [], done: [] });
        console.assert(needText(list, '#ideasList').includes('No ideas in the queue'),
            'paint: a truly empty queue paints the empty pose');
        paint(sanityElsewhereOnlyFixture());
        console.assert(!needText(list, '#ideasList').includes('No ideas in the queue') && Boolean(list.querySelector('.idea-elsewhere-cards')),
            'paint: a queue whose only idea runs elsewhere paints the shelf — never the empty pose');
        paint({ ...sanityDoneFixture(), ideas: [], paused: [] });
        console.assert(needText(list, '#ideasList').includes('2 finished') && Boolean(list.querySelector('.idea-done-cards')),
            'paint: a queue holding nothing but finished ideas paints the shelf, never the empty pose');
        assertHeldOnlyQueuePaint(list);
        restoreListState(saved);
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
        console.assert(need(card.querySelector('.idea-card-project'), 'the project chip').textContent === 'x', 'queue: project chip = last path component');
        console.assert(need(card.querySelector('.idea-card-date'), 'the never-ran date').textContent.startsWith('added'), 'queue: never-ran reads "added"');
        console.assert(!card.querySelector('.idea-step-strip'), 'queue: zero steps on a settled lane — no strip (no dead control)');
        const ranCard = paintedCard(fixture.ideas[1], 'rot');
        console.assert(need(ranCard.querySelector('.idea-card-date'), 'the has-run date').textContent.startsWith('ran'), 'queue: has-run reads "ran"');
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
        console.assert(Boolean(card.querySelector('.idea-step-strip--deciding')), 'running: no sediment yet — the first-step ask renders');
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

    function checkBlockedPaint() {
        withPaintedQueue(sanityBlockedFixture(), list => {
            assertBlockedShelf(list);
            assertBlockedCard(list);
            assertBlockedTrailToggle(list);
        });
        console.log('OK: checkBlockedPaint');
    }

    /** @param {HTMLElement} list */
    function assertBlockedShelf(list) {
        const shelf = need(list.querySelector('.idea-blocked-divider'), 'blocked shelf');
        const track = need(list.querySelector('.idea-track'), 'track');
        console.assert(list.firstElementChild === shelf && !shelf.hidden, 'blocked: shelf opens the stage, before the track');
        console.assert(Boolean(track.compareDocumentPosition(shelf) & Node.DOCUMENT_POSITION_PRECEDING), 'blocked: shelf precedes the track');
        console.assert(need(shelf.querySelector('.idea-lane-caption'), 'blocked caption').textContent === '── needs your decision (1) ──',
            'blocked: caption names the count');
    }

    /** @param {HTMLElement} list */
    function assertBlockedCard(list) {
        const card = need(list.querySelector('.idea-decision-track .idea-card--blocked'), 'blocked card');
        console.assert(need(card.querySelector('.idea-slot-badge--blocked'), 'blocked badge').textContent.includes('? DECISION NEEDED'),
            'blocked: card wears the decision badge');
        console.assert(needText(card.querySelector('.idea-step-outcome'), 'blocked strip outcome').includes('which one?'),
            'blocked: strip shows the last step output');
        const decide = need(card.querySelector('.idea-decide-btn'), 'blocked Decide');
        console.assert(decide.getAttribute('data-tone') === 'accent' && !decide.hasAttribute('data-size'),
            'blocked: Decide is the primary (accent, md) action');
        console.assert(!card.querySelector('.idea-lever-btn'), 'blocked: no pause/resume lever');
    }

    /** @param {HTMLElement} list */
    function assertBlockedTrailToggle(list) {
        const card = need(list.querySelector('.idea-decision-track [data-idea-id="bl"]'), 'blocked card for trail');
        const toggle = needButton(card.querySelector('.idea-steps-toggle'), 'blocked trail toggle');
        toggleTrail(toggle);
        console.assert(!need(card.querySelector('.idea-trail'), 'blocked trail').hidden, 'blocked: trail toggle opens history, not the popup');
        console.assert(needText(card.querySelector('.idea-trail'), 'blocked trail').includes('USER FEEDBACK: blue'),
            'blocked: trail renders the earlier answer');
        expandedIdeas.delete('bl');
    }

    // MARK: the finishing pose — a pause issued mid-step: the parked card names the machine still on its step and promises the refusal
    /** --finishing-ink as the browser computes it: amber-800 on paper, amber-500 in the dark room (ideas.css) */
    const FINISHING_INK = 'rgb(146, 64, 14)';
    const FINISHING_INK_DARK = 'rgb(245, 158, 11)';

    function checkFinishingPaint() {
        // the queue is painted first: `this machine` is judged against the machine the PAINTED wire named, never against a leftover
        withPaintedQueue(sanityFinishingFixture(), () => {
            withHost(host => {
                const card = host.appendChild(paintedCard(sanityFinishingFixture().paused[0], 'paused'));
                assertFinishingSkin(card, THIS_MACHINE);
                assertFinishingLever(card, THIS_MACHINE);
                assertFinishingCardIsStill(card);
                assertTheStepsEndClearsTheFinishingSkin(host, card);
                assertAStaleFinishingMarkerPaintsParked(host);
                const elsewhere = host.appendChild(paintedCard(sanityFinishingElsewhereFixture().paused[0], 'paused'));
                assertFinishingSkin(elsewhere, 'machine · othe');
            });
            assertFinishingDarkRoom();
        });
        assertFinishingCounts();
        console.log('OK: checkFinishingPaint');
    }

    /** @param {HTMLElement} card @param {string} machine */
    function assertFinishingSkin(card, machine) {
        console.assert(card.classList.contains('idea-card--finishing') && card.classList.contains('idea-card--paused') && card.classList.contains(FLAT_POSE_CLASS),
            'finishing: the finishing pose IS the parked pose plus one modifier — same lane, still flat');
        console.assert(getComputedStyle(card).borderLeftWidth === '2px' && getComputedStyle(card).borderLeftColor === FINISHING_INK,
            `finishing: one amber left edge — read ${getComputedStyle(card).borderLeftWidth} ${getComputedStyle(card).borderLeftColor}`);
        console.assert(getComputedStyle(need(card.querySelector('.idea-slot-badge--paused'), 'the paused badge')).color === FINISHING_INK,
            'finishing: the PAUSED badge re-inks amber — the string itself does not change');
        const chip = need(card.querySelector('.idea-card-machine'), 'the finishing chip');
        console.assert(chip.textContent === machine && chip.title.includes('still finishing') && chip.querySelector('svg[aria-hidden="true"]') !== null,
            `finishing: the chip names the machine with a clock — got '${chip.textContent}'`);
        console.assert(need(card.querySelector('.idea-card-date'), 'the date').textContent.startsWith('since '),
            'finishing: the date reads "since", never "ran"');
    }

    /** @param {HTMLElement} card @param {string} machine */
    function assertFinishingLever(card, machine) {
        const lever = need(card.querySelector('.idea-lever-btn'), 'the lever');
        const wait = card.querySelector('.idea-lever-glyph--wait'), play = card.querySelector('.idea-lever-glyph--play');
        console.assert(wait instanceof Element && !wait.hasAttribute('hidden') && play instanceof Element && play.hasAttribute('hidden'),
            'finishing: the lever wears the clock — a play triangle would invite the refused click');
        console.assert(lever.getAttribute('aria-pressed') === 'true', 'finishing: the pause is engaged');
        console.assert(lever.title.includes(`still finishing on ${machine}`) && lever.title.includes('Resume is refused until that step ends'),
            `finishing: the title names the machine and the refusal — got ${lever.title}`);
        const name = lever.getAttribute('aria-label');
        console.assert(name === `Resume this idea — wait for ${machine} to finish its current step`,
            `finishing: the accessible name says wait, and for whom — got '${name}'`);
    }

    /** @param {HTMLElement} card */
    function assertFinishingCardIsStill(card) {
        const face = getComputedStyle(card);
        console.assert(face.boxShadow === 'none' && face.transform === 'none' && card.querySelector('[role="status"]') === null,
            'finishing: the card is perfectly still and silent — no shadow, no motion, no live region');
        console.assert(card.querySelector('.idea-step-strip-label')?.textContent === 'Last step' && !card.querySelector('.idea-step-strip--executing'),
            'finishing: the strip stays settled — a step in flight is not a live announcement here');
    }

    /** @param {HTMLElement} host @param {HTMLElement} card */
    function assertTheStepsEndClearsTheFinishingSkin(host, card) {
        const settled = { ...sanityFinishingFixture().paused[0], claimed_by: undefined, live: false };
        paintedCard(settled, 'paused');
        const plain = host.appendChild(paintedCard({ ...settled, id: 'plain-parked' }, 'paused'));
        console.assert(!card.classList.contains('idea-card--finishing') && !card.querySelector('.idea-card-machine') && !card.classList.contains('beacon'),
            'finishing: the step\'s end drains the amber — no modifier, no chip, no beacon');
        const sameChrome = need(card.querySelector('.idea-card-meta-left'), 'the settled card\'s meta row').innerHTML
            === need(plain.querySelector('.idea-card-meta-left'), 'the plain card\'s meta row').innerHTML;
        console.assert(card.className === plain.className && sameChrome
                && need(card.querySelector('.idea-lever-btn'), 'the settled lever').title === need(plain.querySelector('.idea-lever-btn'), 'the plain lever').title,
            'finishing: the settled card IS the plain parked card — same classes, same chrome, the same plain resume');
    }

    /** @param {HTMLElement} host */
    function assertAStaleFinishingMarkerPaintsParked(host) {
        const stale = host.appendChild(paintedCard({ ...sanityFinishingFixture().paused[0], id: 'dead-marker', live: false }, 'paused'));
        const lever = need(stale.querySelector('.idea-lever-btn'), 'the parked lever');
        const wait = stale.querySelector('.idea-lever-glyph--wait');
        console.assert(!stale.classList.contains('idea-card--finishing') && !stale.querySelector('.idea-card-machine') && wait instanceof Element && wait.hasAttribute('hidden'),
            'stale marker: no edge, no chip, the play glyph — painted from the server\'s live, never from a client clock');
        console.assert(need(stale.querySelector('.idea-card-date'), 'the date').textContent.startsWith('ran ') && lever.getAttribute('aria-label') === 'Resume this idea',
            'stale marker: the plain date and a plain resume — an expired holder refuses nothing');
    }

    function assertFinishingCounts() {
        const tag = need(tagEl, 'the queue tag');
        updateTag(sanityFinishingFixture());
        console.assert(tag.textContent.endsWith('2 paused · 1 still finishing'), `finishing: the tag names the subset — got '${tag.textContent}'`);
        withPaintedQueue(sanityFinishingFixture(), list => {
            const caption = needText(list.querySelector('.idea-paused-divider .idea-lane-caption'), 'the paused lane caption');
            console.assert(caption === '── paused · out of the rotation (2 · 1 still finishing) ──', `finishing: the caption counts the subset — got '${caption}'`);
        });
        updateTag(sanityFixture());
        console.assert(!tag.textContent.includes('finishing'), `finishing: zero finishing says nothing — got '${tag.textContent}'`);
        withPaintedQueue(sanityFixture(), list => {
            const caption = needText(list.querySelector('.idea-paused-divider .idea-lane-caption'), 'the plain paused lane caption');
            console.assert(caption === '── paused · out of the rotation (1) ──', `finishing: the plain caption is unchanged — got '${caption}'`);
        });
    }

    function assertFinishingDarkRoom() {
        const faces = sanityKit.roomProbe(['color'], host => finishingChrome(host));
        const badge = faces.light.nodes[0]?.color, darkBadge = faces.dark.nodes[0]?.color, darkChip = faces.dark.nodes[1]?.color;
        console.assert(badge === FINISHING_INK && darkBadge === FINISHING_INK_DARK && darkChip === FINISHING_INK_DARK,
            `finishing: the badge and chip re-ink for the dark room — read '${badge}' / '${darkBadge}' / '${darkChip}'`);
    }

    /** @param {HTMLElement} host @returns {Element[]} */
    function finishingChrome(host) {
        const card = host.appendChild(paintedCard(sanityFinishingFixture().paused[0], 'paused'));
        return [need(card.querySelector('.idea-slot-badge--paused'), 'the paused badge'), need(card.querySelector('.idea-card-machine'), 'the finishing chip')];
    }

    async function checkFinishingResumeRefusal() {
        const realFetch = window.fetch, realAlert = window.alert;
        /** @type {string[]} */
        const alerts = [];
        const reason = 'machine · a1b2 is still finishing this idea\'s current step — resume it once that step ends.';
        window.fetch = /** @type {typeof fetch} */ (/** @type {unknown} */ (() => Promise.resolve({ ok: false, status: 409, json: async () => ({ reason }) })));
        window.alert = text => { alerts.push(text); };
        try {
            await assertTheRefusedResumeAlerts(reason, alerts);
        } finally {
            window.fetch = realFetch;
            window.alert = realAlert;
        }
        console.log('OK: checkFinishingResumeRefusal');
    }

    /** @param {string} reason @param {string[]} alerts */
    async function assertTheRefusedResumeAlerts(reason, alerts) {
        const idea = { ...sanityFinishingElsewhereFixture().paused[0], id: 'refused', instance_id: '/proj/x' };
        const card = paintedCard(idea, 'paused');
        const btn = /** @type {HTMLButtonElement} */ (need(card.querySelector('.idea-lever-btn'), 'the finishing lever'));
        const before = card.innerHTML;
        await toggleIdeaState(btn);
        console.assert(!btn.disabled, 'refusal: the lever re-enables — an explained refusal, never a dead control');
        console.assert(alerts.length === 1 && alerts[0] === `Couldn't resume this idea — ${reason.slice(0, -1)}. Nothing changed.`,
            `refusal: the alert is the server's sentence verbatim, with ONE full stop — got '${alerts.join(' | ')}'`);
        console.assert(card.innerHTML === before, 'refusal: nothing changed means nothing — the card does not flicker');
    }

    function checkTrail() {
        withHost(host => {
            const card = host.appendChild(paintedCard(deepIdea(), 'rot'));
            const toggle = need(card.querySelector('.idea-steps-toggle'), 'the trail toggle');
            const hiddenSteps = deepIdea().steps - STEPS_ON_THE_STRIP;
            console.assert(toggle.textContent.includes(`${hiddenSteps} more`), "trail: the count is the ledger minus the strip's own step");
            console.assert(Boolean(need(card.querySelector('.idea-trail'), 'the trail').hidden), 'trail: collapsed until asked');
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

    // MARK: the held shelf's checks — the shelf, the chip, the stillness and both rooms
    const HELD_BADGE_INK = 'rgb(146, 64, 14)';
    const HELD_BADGE_INK_DARK = 'rgb(251, 191, 36)';
    const HELD_HINT_LINK_INK = 'rgb(106, 77, 232)';
    const HELD_HINT_LINK_INK_DARK = 'rgb(167, 139, 250)';

    function checkHeldPaint() {
        withPaintedQueue(sanityHeldFixture(), list => {
            assertHeldShelf(list);
            assertHeldCard(need(list.querySelector('.idea-held-cards .idea-card--held'), 'held shelf card'));
            assertHeldStillnessAndRelease(list);
        });
        assertHeldExtras();
        console.log('OK: checkHeldPaint');
    }

    function assertHeldExtras() {
        assertHeldTrail();
        assertDirectHeldCard();
        assertNoBeaconOnHeld();
        assertMidRunAndOtherLaneHolds();
        assertHeldDarkRoom();
    }

    /** @returns {string} */
    function projectsSeatHref() {
        const seat = document.querySelector('nav.view-switch a[data-view="index"]');
        if (!(seat instanceof HTMLAnchorElement)) throw new Error('ideas sanity: the page wears no Projects seat to read the road home from');
        const href = seat.getAttribute('href');
        if (href === null) throw new Error('ideas sanity: the Projects seat wears no href — the road home lost its spelling');
        return href;
    }

    /** @param {HTMLElement} list */
    function assertHeldShelf(list) {
        const shelf = need(list.querySelector('.idea-held-divider'), 'held shelf');
        const paused = need(list.querySelector('.idea-paused-divider'), 'paused shelf');
        const cap = need(shelf.querySelector('.idea-lane-caption'), 'held caption');
        console.assert(!shelf.hidden && !need(list.querySelector('.idea-track'), 'track').contains(shelf), 'held: shelf is visible outside the track');
        console.assert((paused.compareDocumentPosition(shelf) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, 'held: shelf follows paused');
        console.assert(cap.textContent === "── held · project's ideas paused (1) ──" && cap.title.length > 0, 'held: caption names count and resume path');
        console.assert(need(shelf.querySelector('.idea-held-hint a'), 'the held hint link').getAttribute('href') === projectsSeatHref(),
            'held: hint links where the switch’s Projects seat links — the bare address, one spelling');
        assertHeldLeftTrack(list);
    }

    /** @param {HTMLElement} list */
    function assertHeldLeftTrack(list) {
        const heldOnTrack = list.querySelector('.idea-track-lane [data-idea-id="a"]');
        const nextOnTrack = list.querySelector('.idea-track-lane [data-idea-id="c"].idea-card--next');
        console.assert(heldOnTrack === null && nextOnTrack !== null,
            'held: held card leaves the track and the next runnable becomes UP NEXT');
    }

    /** @param {HTMLElement} card */
    function assertHeldCard(card) {
        console.assert(card.classList.contains(CELL_CLASS) && card.classList.contains(FLAT_POSE_CLASS) && card.dataset.lane === 'held',
            'held: shelf card wears kit flat pose and held lane');
        console.assert(card.querySelectorAll('.idea-slot-badge--held').length === 1, 'held: card wears exactly one HELD badge');
        const lever = need(card.querySelector('.idea-lever-btn'), 'held card lever');
        console.assert(lever.getAttribute('aria-pressed') === 'false' && card.querySelector('[role="status"]') === null,
            'held: pause lever stays active and shelf stays silent');
    }

    function assertHeldTrail() {
        withPaintedQueue({ ...sanityFixture(), project_pauses: { '/proj/y': true } }, list => {
            const card = need(list.querySelector('.idea-held-cards [data-idea-id="c"]'), 'multi-step held card');
            console.assert(needText(card.querySelector('.idea-step-strip-label'), 'held strip label').startsWith('Last step') && card.querySelector('[role="status"]') === null,
                'held: multi-step held card wears settled strip');
            toggleTrail(needButton(card.querySelector('.idea-steps-toggle'), 'held trail toggle'));
            console.assert(!need(card.querySelector('.idea-trail'), 'held trail').hidden, 'held: trail opens from cached payload');
            expandedIdeas.delete('c');
        });
    }

    /** @param {HTMLElement} list */
    function assertHeldStillnessAndRelease(list) {
        need(list.querySelector('.idea-held-cards .idea-slot-badge--held'), 'held badge').dataset.sentinel = 'alive';
        paint(sanityHeldFixture());
        console.assert(need(list.querySelector('.idea-held-cards .idea-slot-badge--held'), 'held badge').dataset.sentinel === 'alive', 'held: unchanged poll keeps chip');
        paint(sanityFixture());
        console.assert(need(list.querySelector('.idea-held-divider'), 'held shelf').hidden === true, 'held: releasing hides shelf');
        const back = need(list.querySelector('.idea-track-lane [data-idea-id="a"]'), 'released card');
        console.assert(back.classList.contains('idea-card--next') && !back.classList.contains('idea-card--held') && !back.querySelector('.idea-slot-badge--held') && !back.classList.contains('beacon'),
            'held: releasing returns card to track without chip or beacon');
    }

    function assertDirectHeldCard() {
        withHost(host => {
            const card = host.appendChild(paintedCard({ ...sanityFixture().ideas[0], id: 'direct-held' }, 'held'));
            console.assert(card.classList.contains('idea-card--held') && card.classList.contains(FLAT_POSE_CLASS),
                'held: direct paintedCard(idea, held) preserves held class without prior markHeld');
            console.assert(card.querySelectorAll('.idea-slot-badge--held').length === 1, 'held: direct paint renders one HELD badge');
        });
    }

    function assertNoBeaconOnHeld() {
        const idea = { ...sanityFixture().ideas[0], id: 'held-no-beacon' };
        const card = paintedCard(idea, 'next');
        paintedCard(idea, 'held');
        console.assert(!card.classList.contains('beacon'), 'held: moving onto held shelf fires no beacon');
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture @returns {string} */
    function currentTextColour(fixture) {
        let colour = '';
        withPaintedQueue(fixture, list => {
            colour = getComputedStyle(need(list.querySelector('.idea-card--current .idea-card-text'), 'current text')).color;
        });
        return colour;
    }

    function assertMidRunLiveLegibility() {
        const free = currentTextColour(sanityRunningFixture()), held = currentTextColour(sanityMidRunHeldFixture());
        console.assert(free !== '' && free === held, `held: mid-run hold never dims live current card — read '${free}' vs '${held}'`);
    }

    function assertMidRunAndOtherLaneHolds() {
        assertMidRunLiveLegibility();
        withPaintedQueue(sanityMidRunHeldFixture(), list => {
            const live = need(list.querySelector('.idea-track-lane [data-idea-id="a"].idea-card--current'), 'live held card');
            console.assert(live.classList.contains('idea-card--held') && live.querySelectorAll('.idea-slot-badge--held').length === 1, 'held: mid-run held current stays on seat with HELD chip');
            console.assert(list.querySelector('.idea-held-cards [data-idea-id="a2"]') !== null && list.querySelector('.idea-held-cards [data-idea-id="p"]') === null, 'held: project sibling moves to held shelf while paused stays paused');
            console.assert(list.querySelector('.idea-paused-cards [data-idea-id="p"].idea-card--held') !== null, 'held: paused sibling keeps HELD chip');
        });
    }

    /** @param {HTMLElement} host @returns {Element[]} */
    function heldBadgeChrome(host) {
        const card = host.appendChild(paintedCard({ ...sanityFixture().ideas[0], id: 'room-held' }, 'held'));
        const hint = host.appendChild(el('p', 'idea-held-hint'));
        hint.innerHTML = HELD_HINT_HTML;
        return [need(card.querySelector('.idea-slot-badge--held'), 'held badge'), need(hint.querySelector('a'), 'held hint link')];
    }

    function assertHeldDarkRoom() {
        const faces = sanityKit.roomProbe(['color'], heldBadgeChrome);
        const [badgeL, linkL] = faces.light.nodes.map(n => n.color);
        const [badgeD, linkD] = faces.dark.nodes.map(n => n.color);
        console.assert(badgeL === HELD_BADGE_INK && badgeD === HELD_BADGE_INK_DARK,
            `held: badge re-inks for both rooms — read '${badgeL}' / '${badgeD}'`);
        console.assert(linkL === HELD_HINT_LINK_INK && linkD === HELD_HINT_LINK_INK_DARK,
            `held: hint link re-inks for both rooms — read '${linkL}' / '${linkD}'`);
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
        console.assert(need(card.querySelector('.idea-card-date'), 'the done date').textContent.startsWith('finished'), 'done: the date reads "finished"');
        const strip = need(card.querySelector('.idea-step-strip'), 'the done strip');
        console.assert(Boolean(strip) && strip.textContent.includes('Final step'), 'done: the strip is labeled as the last one');
        console.assert(!strip.classList.contains('idea-step-strip--executing') && !strip.hasAttribute('role'),
            'done: a finished card announces nothing — it is history');
        const legacy = paintedCard({ ...fixture.done[1], done_at: undefined }, 'done');
        host.append(legacy);
        console.assert(need(legacy.querySelector('.idea-card-date'), 'the unstamped done date').textContent.startsWith('finished'),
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
        need(card.querySelector('.idea-step-strip'), 'the strip').dataset.sentinel = 'alive';
        need(card.querySelector('.idea-steps-toggle'), 'the toggle').dataset.sentinel = 'alive';
        paintedCard(idea, 'current');
        console.assert(need(card.querySelector('.idea-step-strip'), 'the strip').dataset.sentinel === 'alive' &&
            need(card.querySelector('.idea-steps-toggle'), 'the toggle').dataset.sentinel === 'alive',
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

    const OPEN_TRAIL_SELECTOR = '.idea-trail:not([hidden])';

    /** @param {HTMLElement} list @param {ReturnType<typeof sanityFixture>} fixture @param {string} id */
    function assertEvictedFromOpen(list, fixture, id) {
        expandedIdeas.add(id);
        try {
            console.assert(expandedIdeas.has(id), 'prune: target id must be tracked as open before repaint');
            paint({ ...fixture, paused: [] });
            console.assert(!expandedIdeas.has(id), 'prune: an idea absent from the next payload is evicted from expandedIdeas');
            console.assert(list.querySelector(OPEN_TRAIL_SELECTOR) === null, 'prune: no vanished trail lingers open');
        } finally { expandedIdeas.delete(id); }
    }

    function checkPruneOpen() {
        const fixture = sanityFixture();
        console.assert(fixture.paused.length > 0, 'prune: sanityFixture must carry at least one paused idea');
        const id = fixture.paused[0].id;
        console.assert(typeof id === 'string' && id.length > 0, 'prune: paused idea must carry a non-empty id');
        withPaintedQueue(fixture, list => assertEvictedFromOpen(list, fixture, id));
        console.log('OK: checkPruneOpen');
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
        toggleTrail(needButton(card.querySelector('.idea-steps-toggle'), 'the toggle'));
        console.assert(Boolean(card.querySelector('.idea-lever-btn')), 'toggle: the pause/resume lever survives the trail toggle');
        console.assert(need(card.querySelector('.idea-steps-toggle'), 'the flipped toggle').getAttribute('aria-expanded') === 'true',
            'toggle: the flip lands on aria-expanded');
        expandedIdeas.delete(fixture.paused[0].id);
        host.remove();
        console.log('OK: checkToggleRepaint');
    }

    // MARK: reconcile checks
    const STILL_POLL_COUNT = 2;

    /** @returns {HTMLElement[]} */
    function cardHosts() {
        return [trackLane, elsewhereCards, doneCards, pausedCards, heldCards].map(host => need(host, 'a card host'));
    }

    /** @param {Element[][]} before @param {Element[][]} after @returns {boolean} */
    function sameChildren(before, after) {
        return before.length === after.length && before.every((nodes, i) =>
            nodes.length === after[i].length && nodes.every((node, j) => node === after[i][j]));
    }

    /** @param {HTMLElement[]} hosts */
    function assertHostsStill(hosts) {
        const before = hosts.map(host => [...host.children]);
        const observer = new MutationObserver(() => {});
        hosts.forEach(host => observer.observe(host, { childList: true }));
        for (let poll = 0; poll < STILL_POLL_COUNT; poll++) paint(sanityFullHouseFixture());
        const mutations = observer.takeRecords();
        observer.disconnect();
        console.assert(mutations.length === 0 && sameChildren(before, hosts.map(host => [...host.children])),
            `still: ${STILL_POLL_COUNT} unchanged polls mutate no shelf — the ${hosts.length} hosts saw ${mutations.length} childList record(s)`);
    }

    function checkStillShelves() {
        withPaintedQueue(sanityFullHouseFixture(), () => {
            const hosts = cardHosts();
            console.assert(hosts.every(host => host.children.length > 0), 'still: the fixture fills every host — an empty host proves nothing');
            assertHostsStill(hosts);
        });
        console.log('OK: checkStillShelves');
    }

    /** @param {HTMLElement} list @param {number} want @param {string} claim */
    function assertShelfHolds(list, want, claim) {
        const shelf = need(list.querySelector('.idea-elsewhere-divider'), 'the elsewhere shelf');
        const aboard = need(list.querySelector('.idea-elsewhere-cards'), 'the elsewhere cards');
        const ghosts = list.querySelectorAll('.idea-card--elsewhere').length - aboard.children.length;
        console.assert(aboard.children.length === want && ghosts === 0 && shelf.hidden === (want === 0),
            `shelf: ${claim} — ${aboard.children.length} card(s) aboard, ${ghosts} elsewhere, hidden ${shelf.hidden}`);
    }

    function checkShelfExit() {
        withPaintedQueue(sanityFullHouseFixture(), list => {
            assertShelfHolds(list, 1, 'the fixture seats one card on the shelf');
            paint(sanitySeatGoneFixture());
            assertShelfHolds(list, 0, 'the last card leaves and the shelf hides');
        });
        console.log('OK: checkShelfExit');
    }

    /** @param {string} id @param {string} hostSelector */
    function assertOneHostPerIdea(id, hostSelector) {
        const found = document.querySelectorAll(`[data-idea-id="${id}"]`);
        console.assert(found.length === 1 && found[0] === cachedCard(id) && found[0].closest(hostSelector) !== null,
            `settle: one idea, one host — read ${found.length} node(s) for ${id}, wanted the cached node alone aboard ${hostSelector}`);
    }

    function checkOneCardPerIdea() {
        const [held] = sanityFixture().ideas;
        withPaintedQueue(sanityHeldFixture(), () => {
            assertOneHostPerIdea(held.id, '.idea-held-cards');
            paint(sanityFixture());
            assertOneHostPerIdea(held.id, '.idea-track-lane');
        });
        console.log('OK: checkOneCardPerIdea');
    }

    /** @param {HTMLElement} card @returns {number} */
    function stripAnimations(card) {
        return need(card.querySelector('.idea-step-strip'), 'the strip').getAnimations({ subtree: true }).length;
    }

    /** @param {HTMLElement} card @param {string} claim */
    function assertStripRuns(card, claim) {
        console.assert(card.dataset.moved === undefined && stripAnimations(card) === 1,
            `animation: ${claim} — read ${stripAnimations(card)} animation(s) under mark '${card.dataset.moved}'`);
    }

    /** @param {HTMLElement} card @param {string} claim */
    function assertStripIsStill(card, claim) {
        console.assert(card.dataset.moved === MOVED_MARK && stripAnimations(card) === 0,
            `animation: ${claim} — read ${stripAnimations(card)} animation(s) under mark '${card.dataset.moved}'`);
    }

    function checkSettleAnimation() {
        withPaintedQueue(sanityFixture(), () => {
            paint(sanityNewcomerFixture());
            assertStripRuns(need(cachedCard('newcomer'), 'the newcomer card'), 'a born card\'s strip fades in');
            assertAChangedStripAnimatesInPlace();
            assertAMovedStripArrivesStill();
        });
        console.log('OK: checkSettleAnimation');
    }

    function assertAMovedStripArrivesStill() {
        paint(sanityFixture());
        paint(sanityReorderedFixture());
        assertStripIsStill(need(cachedCard(deepIdea().id), 'the moved card'), 'a slot move starts no entry animation');
        paint(sanityReorderedFixture());
        assertStripIsStill(need(cachedCard(deepIdea().id), 'the moved card'), 'a still poll after a move starts no entry animation');
        paint(sanityReorderedAgainFixture());
        assertStripIsStill(need(cachedCard(deepIdea().id), 'the moved card'), 'a second move stays still — the mark outlived a poll');
    }

    function assertAChangedStripAnimatesInPlace() {
        const card = need(cachedCard(deepIdea().id), 'the strip card');
        paint(sanityGrownStripFixture());
        assertStripRuns(card, 'a stationary card whose strip genuinely changed fades in');
        paint(sanityStripHeldFixture());
        assertStripIsStill(card, 'a host move (track → shelf) starts no entry animation');
        paint(sanityStripSeatedFixture());
        assertStripIsStill(card, 'a lane change that re-inks the strip starts no entry animation');
    }

    /** @param {HTMLElement} list */
    function assertEmptyPoseWritesOnce(list) {
        paint(sanityEmptyFixture());
        const link = need(list.querySelector('a'), 'the empty pose\'s link');
        paint(sanityEmptyFixture());
        console.assert(list.querySelector('a') === link && link.isConnected,
            'empty: an already-empty poll writes nothing — a reader resting on the pose\'s link stays there');
    }

    /** @param {HTMLElement} list */
    function assertFailPoseFollowsItsReason(list) {
        paintError(new Error('first reason'));
        paintError(new Error('first reason'));
        const held = needText(list, '#ideasList');
        console.assert(held.includes('first reason'), 'fail: the pose carries its reason');
        paintError(new Error('second reason'));
        console.assert(needText(list, '#ideasList').includes('second reason'), 'fail: a new reason is a new picture — the pose must not hold the old one');
    }

    function checkPoseOnce() {
        withPaintedQueue(sanityFixture(), list => {
            assertEmptyPoseWritesOnce(list);
            assertFailPoseFollowsItsReason(list);
        });
        console.log('OK: checkPoseOnce');
    }

    // MARK: focus checks
    /** @param {HTMLElement} card @param {string} selector @returns {HTMLButtonElement} */
    function holdControl(card, selector) {
        const control = card.querySelector(selector);
        if (!(control instanceof HTMLButtonElement)) throw new Error(`focus sanity: ${selector} is no button a reader can hold`);
        control.focus({ preventScroll: true });
        return control;
    }

    /** @param {string} id @param {string} selector @param {string} claim */
    function assertFocusKept(id, selector, claim) {
        const control = need(cachedCard(id), 'the cached card').querySelector(selector);
        console.assert(control instanceof HTMLButtonElement && control.isConnected && document.activeElement === control,
            `focus: ${claim} — the ${selector} the reader held is the one still focused`);
    }

    /** @param {number} was @param {string} claim */
    function assertTrackUnmoved(was, claim) {
        console.assert(track.scrollLeft === was, `focus: ${claim} never scrolls the track — read ${track.scrollLeft}, was ${was}`);
    }

    function assertFocusSurvivesSlotMove() {
        paint(withRecruits(sanityFixture(), OVERFLOW_RECRUITS));
        parkOnCard(PARK_ON_CARD);
        const was = parkedAnchor();
        holdControl(need(cachedCard(deepIdea().id), 'the strip card'), LEVER_SELECTOR);
        paint(withRecruits(sanityReorderedFixture(), OVERFLOW_RECRUITS));
        assertFocusKept(deepIdea().id, LEVER_SELECTOR, 'a slot move keeps the lever under the reader\'s thumb');
        assertAnchorHeld(was, 'a slot move (the focus carry adds no second scroll)');
    }

    function assertFocusSurvivesNewInk() {
        const [parked] = sanityFixture().paused;
        paint(sanityFixture());
        holdControl(need(cachedCard(parked.id), 'the parked card'), LEVER_SELECTOR);
        const was = track.scrollLeft;
        paint(sanityFinishingFixture());
        assertFocusKept(parked.id, LEVER_SELECTOR, 'a stationary card whose ink changed keeps the lever');
        assertTrackUnmoved(was, 'a stationary repaint');
    }

    function assertFocusSurvivesHostMove() {
        paint(sanityHeldFixture());
        const id = sanityFixture().ideas[0].id;
        holdControl(need(cachedCard(id), 'the held card'), LEVER_SELECTOR);
        paint(sanityFixture());
        assertFocusKept(id, LEVER_SELECTOR, 'a host move (shelf → track) keeps the lever');
        paint(sanityHeldFixture());
        assertFocusKept(id, LEVER_SELECTOR, 'a host move (track → shelf) keeps the lever');
    }

    /** @param {HTMLElement} card @param {string} id */
    function clickTrailToggle(card, id) {
        toggleTrail(holdControl(card, TRAIL_TOGGLE_SELECTOR));
        assertFocusKept(id, TRAIL_TOGGLE_SELECTOR, 'the trail toggle survives its own click');
        expandedIdeas.delete(id);
    }

    function assertFocusSurvivesTrailToggle() {
        const fixture = sanityFixture();
        const [parked] = fixture.paused;
        cachePayloads(fixture);
        withHost(host => clickTrailToggle(host.appendChild(paintedCard(parked, 'paused')), parked.id));
    }

    function checkFocusKept() {
        withPaintedQueue(sanityFixture(), () => {
            assertFocusSurvivesSlotMove();
            assertFocusSurvivesNewInk();
            assertFocusSurvivesHostMove();
        });
        assertFocusSurvivesTrailToggle();
        console.log('OK: checkFocusKept');
    }

    function assertHeldTagCounts() {
        const tag = () => needText(tagEl, 'queue tag');
        updateTag(sanityHeldFixture());
        console.assert(tag() === '2 queued · 1 failed step · 1 paused · 1 held', `tag: held ideas leave queued count and show as held — got '${tag()}'`);
        updateTag(sanityHeldOnlyFixture());
        console.assert(tag() === '0 queued · 1 held', `tag: held-only queue reads 0 queued · 1 held — got '${tag()}'`);
        updateTag(sanityFixture());
        console.assert(!tag().includes('held'), `tag: unheld queue omits held clause — got '${tag()}'`);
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
        assertHeldTagCounts();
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
        next: () => paintedCard({ ...sanityFixture().ideas[0], id: 'face-next' }, 'next'),
        current: () => paintedCard({ ...sanityRunningFixture().current, id: 'face-current' }, 'current'),
        elsewhere: () => paintedCard({ ...sanityElsewhereFixture().running[1], id: 'face-elsewhere' }, 'elsewhere'),
        paused: () => paintedCard({ ...sanityFixture().paused[0], id: 'face-paused' }, 'paused'),
        done: () => paintedCard({ ...sanityDoneFixture().done[0], id: 'face-done' }, 'done'),
        held: () => paintedCard({ ...sanityFixture().ideas[0], id: 'face-held' }, 'held'),
        rot: () => paintedCard({ ...sanityFixture().ideas[1], id: 'face-rot' }, 'rot'),
        blocked: () => paintedCard({ ...sanityBlockedFixture().blocked[0], id: 'face-blocked' }, 'blocked')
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

    // TODO(gate): ideas.js is outside _check_js.sh's `typed` list, so no tsc sees a Record<Lane,…> gap — once it is in, this check becomes redundant
    function assertLaneRecordsTwin() {
        const lanes = Object.keys(LANES).sort().join(), seats = Object.keys(LANE_SEATS).sort().join();
        console.assert(lanes === seats, `lanes: LANES and LANE_SEATS are one list — got ${lanes} vs ${seats}`);
    }

    function checkCellFaces() {
        assertLaneRecordsTwin();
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

    /** @typedef {{ html: string, painted: boolean, pose: PaintedPose }} SavedListState */
    /** @returns {SavedListState} */
    function saveListState() {
        return { html: listEl.innerHTML, painted, pose: listPose };
    }

    /** @param {SavedListState} saved */
    function restoreListState(saved) {
        listEl.innerHTML = saved.html;
        painted = saved.painted;
        listPose = saved.pose;
    }

    /** @param {ReturnType<typeof sanityFixture>} fixture @param {(list: HTMLElement) => void} check */
    function withPaintedQueue(fixture, check) {
        const list = need(listEl, '#ideasList');
        const saved = saveListState();
        paint(fixture);
        try { check(list); } finally { restoreListState(saved); }
    }

    function assertPaintedCardsWearCell() {
        withPaintedQueue(sanityFixture(), list => {
            const cards = list.querySelectorAll('.idea-card');
            console.assert(cards.length > 0 && [...cards].every(card => card.classList.contains(CELL_CLASS)),
                `cell: a painted queue keeps the kit class on all ${cards.length} cards — the repaint never wipes it`);
        });
    }

    function assertSettledCardsWearFlatPose() {
        withPaintedQueue({ ...sanityDoneFixture(), project_pauses: { '/proj/x': true } }, list => {
            const paused = list.querySelectorAll('.idea-card--paused'), done = list.querySelectorAll('.idea-card--done');
            const held = list.querySelectorAll('.idea-held-cards .idea-card--held');
            const settled = [...paused, ...done, ...held];
            console.assert(paused.length > 0 && done.length > 0 && held.length > 0, 'cell: fixture populates paused, done, and held shelves');
            console.assert(settled.every(card => card.classList.contains(FLAT_POSE_CLASS)), `cell: settled shelves wear flat pose (${settled.length})`);
            console.assert([...done].every(card => !card.classList.contains('idea-card--held')), 'cell: done cards stay unmarked by project hold');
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

    /** @typedef {{ id: number, delay: number, fn: () => void }} ArmedTimer */
    /** @typedef {{ armed: ArmedTimer[], cleared: Set<number>, fire: (id: number) => void, restore: () => void }} ResizeTimers */

    /** @param {ArmedTimer[]} armed @returns {typeof window.setTimeout} */
    function setTimeoutStub(armed) {
        return /** @type {typeof window.setTimeout} */ (/** @type {unknown} */ ((/** @type {() => void} */ fn, /** @type {number} */ delay) => {
            const id = armed.length + 1;
            armed.push({ id, delay, fn });
            return id;
        }));
    }

    /** @param {Set<number>} cleared @returns {typeof window.clearTimeout} */
    function clearTimeoutStub(cleared) {
        return /** @type {typeof window.clearTimeout} */ (/** @type {unknown} */ ((/** @type {number} */ id) => { cleared.add(id); }));
    }

    /** @returns {ResizeTimers} */
    function captureResizeTimers() {
        const realSet = window.setTimeout, realClear = window.clearTimeout;
        /** @type {ArmedTimer[]} */ const armed = [];
        /** @type {Set<number>} */ const cleared = new Set();
        window.setTimeout = setTimeoutStub(armed);
        window.clearTimeout = clearTimeoutStub(cleared);
        return {
            armed, cleared,
            fire: id => fireArmedTimer(armed, id),
            restore: () => { window.setTimeout = realSet; window.clearTimeout = realClear; },
        };
    }

    /** @param {ArmedTimer[]} armed @param {number} id */
    function fireArmedTimer(armed, id) {
        const timer = armed.find(candidate => candidate.id === id);
        if (timer === undefined) throw new Error(`ideas sanity: the resize capture holds no timer #${id} — fire() was handed an id it never armed`);
        timer.fn();
    }

    /** @param {(timers: ResizeTimers) => void} body */
    function withCapturedTimers(body) {
        assertIdeas(typeof window.setTimeout === 'function' && typeof window.clearTimeout === 'function',
            "withCapturedTimers: the page's own timers must be functions — the restore hands back what the capture took");
        const timers = captureResizeTimers();
        try { body(timers); } finally { timers.restore(); }
    }

    function dispatchResize() {
        window.dispatchEvent(new Event('resize'));
    }

    /** @param {number} offset @param {() => void} body */
    function withWidthOffset(offset, body) {
        assertIdeas(Number.isFinite(offset), `withWidthOffset: the offset must be a finite number of px — read ${offset}`);
        assertIdeas(typeof body === 'function', 'withWidthOffset: the probe body must be a function');
        assertIdeas(Number.isFinite(window.innerWidth), `withWidthOffset: the page's own innerWidth must be finite — read ${window.innerWidth}`);
        const own = Object.getOwnPropertyDescriptor(window, 'innerWidth');
        const px = window.innerWidth + offset;
        Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => px });
        try { body(); } finally { restoreViewportWidth(own); }
    }

    /** @param {PropertyDescriptor} [own] */
    function restoreViewportWidth(own) {
        if (own) Object.defineProperty(window, 'innerWidth', own);
        else Reflect.deleteProperty(window, 'innerWidth');
    }

    /** @param {Element | null | undefined} candidate @param {string} what @returns {HTMLElement} */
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
            countdown = chipFactory(chip, pollSeconds, { digits, onZero: () => { poll = refresh(TRACK_SCROLL.preserve); } });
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

    /** @param {Node | null} candidate @param {string} what @returns {HTMLButtonElement} */
    function needButton(candidate, what) {
        if (!(candidate instanceof HTMLButtonElement)) throw new Error(`ideas sanity: missing ${what}`);
        return candidate;
    }

    /** @param {(calls: ScrollToOptions[]) => Promise<void> | void} body */
    async function withTrackScrollSpy(body) {
        assertIdeas(typeof body === 'function', 'withTrackScrollSpy: callback must be a function');
        /** @type {ScrollToOptions[]} */ const calls = [];
        const real = Element.prototype.scrollTo;
        Element.prototype.scrollTo = /** @type {typeof Element.prototype.scrollTo} */ (/** @this {Element} @param {unknown[]} args */ function(...args) {
            if (this instanceof HTMLElement && this.classList.contains(TRACK_CLASS)) calls.push(scrollCall(args));
            Reflect.apply(real, this, args);
        });
        try { await body(calls); } finally { Element.prototype.scrollTo = real; }
    }

    /** @param {() => Promise<void> | void} body */
    async function withSavedQueueState(body) {
        assertIdeas(typeof body === 'function', 'withSavedQueueState: callback must be a function');
        const list = need(listEl, '#ideasList'), engine = need(engineBtn, 'engine seat');
        const saved = { nodes: [...list.childNodes], painted, pose: listPose, tracks: trackLets(), fetch: window.fetch, engineHidden: engine.hidden };
        try { await body(); }
        finally {
            list.replaceChildren(...saved.nodes);
            painted = saved.painted; listPose = saved.pose; restoreTrackLets(saved.tracks);
            window.fetch = saved.fetch; engine.hidden = saved.engineHidden;
        }
    }

    /** @param {() => Promise<void> | void} body */
    async function withReducedMotion(body) {
        assertIdeas(typeof body === 'function', 'withReducedMotion: callback must be a function');
        const real = window.matchMedia;
        window.matchMedia = reducedMotionMatcher(() => true, real);
        try { await body(); } finally { window.matchMedia = real; }
    }

    async function assertRefreshRejectsBadScrollMode() {
        const rejected = await refresh(/** @type {*} */ (undefined)).then(
            () => false,
            err => err instanceof Error && err.message.includes('Unknown track scroll mode')
        );
        console.assert(rejected, 'reveal: refresh() must reject a missing or non-enum scroll mode');
    }

    async function assertEmptyRecoveryNoScroll() {
        await withSavedQueueState(() => withTrackScrollSpy(calls => {
            paint({ ...sanityFixture(), ideas: [], paused: [], done: [] }, TRACK_SCROLL.preserve);
            console.assert(!painted && !isTrackMounted(), 'reveal: empty pose must detach the track before recovery');
            paint(sanityRunningFixture(), TRACK_SCROLL.preserve);
            console.assert(calls.length === 0 && track.scrollLeft === SCROLL_ORIGIN_PX,
                `reveal: empty-to-populated background recovery never scrolls — got ${calls.length} call(s), scrollLeft ${track.scrollLeft}`);
        }));
    }

    /** @param {() => ReturnType<typeof sanityFixture>} nextPayload @returns {typeof fetch} */
    function queueStubFetch(nextPayload) {
        assertIdeas(typeof nextPayload === 'function', 'queueStubFetch: nextPayload provider must be a function');
        return /** @type {typeof fetch} */ (/** @type {unknown} */ (async (/** @type {RequestInfo | URL} */ url) => ({
            ok: true, json: async () => (String(url).includes(fleetEndpoint) ? { instances: [] } : nextPayload())
        })));
    }

    /** @param {(runZero: () => Promise<void>) => Promise<void>} body */
    async function withTempCountdown(body) {
        const prev = countdown;
        const chip = needButton(need(chipBtn, 'chip').cloneNode(true), 'chip button');
        const timer = captureTicker();
        let poll = Promise.resolve();
        try {
            document.body.append(chip);
            countdown = chipFactory(chip, pollSeconds, { digits: chipDigits(chip), onZero: () => { poll = refresh(TRACK_SCROLL.preserve); } });
            countdown.start();
            await body(() => { timer.tick(pollSeconds); return poll; });
        } finally { countdown = prev; timer.restore(); chip.remove(); }
    }

    /** @param {ScrollToOptions[]} calls @param {ReaderAnchor} was @param {ReturnType<typeof sanityFixture>} expected @param {string} label */
    function assertBackgroundRefreshSettled(calls, was, expected, label) {
        if (expected.current === undefined) throw new Error(`reveal: ${label} fixture must define a current seat`);
        const seated = need(track.querySelector(CURRENT_SEAT_SELECTOR), 'the seated card');
        console.assert(calls.length === 0, `reveal: ${label} never calls scrollTo — got ${calls.length}`);
        assertAnchorHeld(was, label);
        console.assert(cardId(seated) === expected.current.id && seated.classList.contains(BEACON_CLASS),
            `reveal: ${label} seats ${expected.current.id} and fires beacon in place`);
    }

    /** @param {() => Promise<void>} runZero @param {ReturnType<typeof sanityFixture>[]} states */
    function backgroundTriggers(runZero, states) {
        assertIdeas(states.length >= REVEAL_TICKS, `reveal: expected at least ${REVEAL_TICKS} tick states — got ${states.length}`);
        const [, second, third, fourth] = states;
        return [
            { next: second, act: runZero, label: `${pollSeconds}s poll` },
            { next: third, act: manualRefresh, label: 'manual refresh' },
            { next: fourth, act: toggleEngine, label: 'lever repaint' },
        ];
    }

    /** @param {ScrollToOptions[]} calls */
    async function seedAndParkTrack(calls) {
        painted = false;
        await refresh(TRACK_SCROLL.centerSeat);
        console.assert(calls.length === 1, `reveal: initial refresh(${TRACK_SCROLL.centerSeat}) scrolls once — got ${calls.length}`);
        parkOnCard(PARK_ON_CARD);
        calls.length = 0;
        assertAnchorIsAQueuedCard(parkedAnchor());
    }

    /** @param {ScrollToOptions[]} calls @param {() => Promise<void>} runZero @param {ReturnType<typeof sanityFixture>[]} states */
    async function assertPollingTriggersHoldScroll(calls, runZero, states) {
        let payload = states[0];
        window.fetch = queueStubFetch(() => payload);
        await seedAndParkTrack(calls);
        engineToggle.disabled = false; // every trigger starts from an armed lever — toggleEngine re-arms itself on its own way out
        for (const trigger of backgroundTriggers(runZero, states)) {
            payload = trigger.next;
            await assertOneTriggerHoldsTheCard(calls, trigger);
        }
    }

    /** @param {ScrollToOptions[]} calls @param {{ next: ReturnType<typeof sanityFixture>, act: () => Promise<void>, label: string }} trigger */
    async function assertOneTriggerHoldsTheCard(calls, trigger) {
        const was = parkedAnchor();
        await trigger.act();
        assertBackgroundRefreshSettled(calls, was, trigger.next, trigger.label);
    }

    async function checkBackgroundRefreshScroll() {
        await assertRefreshRejectsBadScrollMode();
        await assertEmptyRecoveryNoScroll();
        const states = ticks(withRecruits(sanityRunningFixture(), OVERFLOW_RECRUITS), REVEAL_TICKS);
        await withSavedQueueState(() => withReducedMotion(() => withTrackScrollSpy(calls =>
            withTempCountdown(runZero => assertPollingTriggersHoldScroll(calls, runZero, states)))));
        console.log('OK: checkBackgroundRefreshScroll');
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
    const LADDER_CLAIM = 'centre · left · right one row-gap apart';
    const BADGE_RUNG_PX = 360;
    const NO_CLIENT_RECTS = 0;
    const HIDDEN_BADGE_BOX_PX = 1;
    const ROW_PROBE_TAG = 'div';
    const ROW_PROBE_SIZE_PX = 1;
    const UNKNOWN_CSS_POSITION = 'floating';
    const CSS_POSITION = Object.freeze({
        static: 'static',
        relative: 'relative',
        sticky: 'sticky',
        absolute: 'absolute',
        fixed: 'fixed',
    });
    const ROW_PROBE_CASES = Object.freeze([
        Object.freeze({ position: CSS_POSITION.static, want: true, claim: 'rail: inRow keeps a laid-out static seat — the row walk still spaces it' }),
        Object.freeze({ position: CSS_POSITION.absolute, want: false, claim: 'rail: inRow filters an out-of-row seat — a 1×1 absolute box still has a client rect, so a box-only read counts the ≤360px badge as a row seat' }),
        Object.freeze({ position: CSS_POSITION.fixed, want: false, claim: 'rail: inRow filters a fixed seat — a fixed box still has a client rect and leaves the flex row' }),
        Object.freeze({ position: CSS_POSITION.static, display: DISPLAY_NONE, want: false, claim: 'rail: inRow filters a display:none seat — a hidden pane measures 0 and proves nothing' }),
    ]);
    const SWITCHER_SEAT = '.lang-switcher';
    const SWITCHER_SEAT_TEXT = 'the language switcher';
    const SWITCHER_LANGS = Object.freeze(['en', 'fr']);
    const SWITCHER_SEAT_SELECTOR = '.lang-btn';
    const LEFT_SLOT_COUNT = 1;
    const LEFT_SLOT_FORBIDDEN_LINK = 'a';
    const RETIRED_RAIL_BANS = Object.freeze([/\binstances\b/i, /←/]);
    const TAG_MONO = 'JetBrains Mono';
    /** @type {Readings} */
    const TAG_FACE = { 'background-color': 'rgba(124, 92, 255, 0.12)', color: 'rgb(106, 77, 232)',
        'padding-top': '2px', 'padding-right': '8px', 'border-top-left-radius': '6px', 'font-size': '11px', 'font-weight': '500' };
    const EXT_ROW = '#ideas-ext';
    const EXT_SEAT = '#status-toggle';
    const ENGINE_SEAT = '#engineBtn';
    const BADGE_SEAT = RUNNING_BADGE_SEAT;
    const LEVER_CLASS = '.idea-lever';
    const CHIP_SEAT = '#refreshCountdown';
    const EXPECTED_LEVER_COUNT = 1;
    const EMPTY_SEAT_LABEL = 'none';
    const SEAT_LIST_SEPARATOR = ' · ';
    const CLASS_ATTRIBUTE = 'class';
    const RAIL_RIGHT_DISPLAY = 'flex';
    const RAIL_RIGHT_ALIGN_ITEMS = 'center';
    const RAIL_RIGHT_GAP_PX = 8;
    const RIGHT_CLUSTER_ORDER = Object.freeze([ENGINE_SEAT, BADGE_SEAT, EXT_SEAT, CHIP_SEAT]);
    const STAGE_SELECTOR = '.ideas-stage';
    const DESKTOP = 'desktop';
    const PHONE = 'phone';
    const EXT_ATTR = Object.freeze({
        role: 'role', region: 'region', label: 'aria-label',
        toggle: 'data-ext-toggle', controls: 'aria-controls', expanded: 'aria-expanded',
    });
    const EXT_POSE = Object.freeze({
        [DESKTOP]: Object.freeze({ position: 'sticky', visibility: 'visible', seatDisplay: 'none', minSeatPx: 0 }),
        [PHONE]: Object.freeze({ position: 'fixed', visibility: 'hidden', seatDisplay: 'flex', minSeatPx: 32 }),
    });
    const KEYDOWN_EVENT = 'keydown';
    const ESCAPE_KEY = 'Escape';
    const MAXIMAL_TAG_CLAUSES = Object.freeze(['running elsewhere', 'still finishing', 'done', 'held']);
    const ZERO_PX = '0px';

    /** @returns {HTMLElement} */
    function extRow() { return sanityKit.mustFind(document, EXT_ROW, 'ext row'); }

    /** @returns {HTMLElement} */
    function extSeat() { return sanityKit.mustFind(document, EXT_SEAT, 'ext toggle'); }

    /** @returns {HTMLElement} */
    function stageOf() { return sanityKit.mustFind(document, STAGE_SELECTOR, 'stage'); }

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
        const rail = railOf(), left = slotOf(rail, RAIL_LEFT), right = slotOf(rail, RAIL_RIGHT);
        assertRailPoseFollowsItsNumber(rail);
        assertLeftSlot(left);
        assertNoRetiredBackLink(rail, left);
        assertRightCluster(rail, left, right);
        console.log('OK: checkRailSeats');
    }

    function checkInRowPredicate() {
        const right = slotOf(railOf(), RAIL_RIGHT);
        assertInRowReadsThePose(right);
        console.log('OK: checkInRowPredicate');
    }

    /** @param {HTMLElement} rail */
    function assertRailPoseFollowsItsNumber(rail) {
        console.assert(window.innerWidth > 0, `rail: viewport width must be positive — read ${window.innerWidth}`);
        const stackedNow = headerKit.stacked(rail);
        console.assert(stackedNow === (window.innerWidth <= headerKit.STACK_BP),
            `rail: the rail's pose follows its one number — stacked ${stackedNow} at ${window.innerWidth}px (STACK_BP ${headerKit.STACK_BP})`);
    }

    /** @param {HTMLElement} rail @param {HTMLElement} left @param {HTMLElement} right */
    function assertRightCluster(rail, left, right) {
        assertEngineOpensRightCluster(rail, left, right);
        assertExtSeatAndTag(rail, right);
        assertChipClosesTheRightCluster(right, need(chipBtn, 'poll chip'));
        assertRightClusterOrder(right);
        withEngineLeverVisible(() => withBadgeVisible(() => assertRightClusterGeometry(right)));
    }

    /** @param {HTMLElement} rail @param {HTMLElement} left @param {HTMLElement} right */
    function assertEngineOpensRightCluster(rail, left, right) {
        console.assert(rail.contains(left) && rail.contains(right), 'rail: assertEngineOpensRightCluster requires connected rail slots');
        const lever = need(engineBtn, 'engine seat');
        const worn = rail.querySelectorAll(LEVER_CLASS).length;
        console.assert(left.querySelector(LEVER_CLASS) === null, `rail: ${RAIL_LEFT} carries no ${LEVER_CLASS} — the machine's pause switch is never the room's`);
        console.assert(right.firstElementChild === lever, `rail: ${ENGINE_SEAT} opens ${RAIL_RIGHT} — read first child ${seatNameOf(right.firstElementChild)}`);
        console.assert(worn === EXPECTED_LEVER_COUNT && rail.contains(lever), `rail: one engine lever rides the rail — read ${worn}`);
    }

    /** @param {Element | null} seat @returns {string} */
    function seatNameOf(seat) {
        if (seat === null) return EMPTY_SEAT_LABEL;
        if (seat.id) return `#${seat.id}`;
        return seat.getAttribute(CLASS_ATTRIBUTE) || seat.tagName.toLowerCase();
    }

    /** @param {HTMLElement} right */
    function assertRightClusterOrder(right) {
        console.assert(RIGHT_CLUSTER_ORDER.length > 0, 'rail: RIGHT_CLUSTER_ORDER must be non-empty');
        const seats = [...right.children];
        const exact = seats.length === RIGHT_CLUSTER_ORDER.length && seats.every((seat, i) => seat.matches(RIGHT_CLUSTER_ORDER[i]));
        const observed = seats.map(seatNameOf).join(SEAT_LIST_SEPARATOR) || EMPTY_SEAT_LABEL;
        console.assert(exact, `rail: ${RAIL_RIGHT} holds exactly ${RIGHT_CLUSTER_ORDER.join(SEAT_LIST_SEPARATOR)} — read ${observed}`);
    }

    /** @param {() => void} read */
    function withEngineLeverVisible(read) {
        console.assert(typeof read === 'function', 'rail: withEngineLeverVisible requires a callback');
        const lever = need(engineBtn, 'engine seat');
        const was = lever.hidden;
        console.assert(lever.isConnected, 'rail: #engineBtn must be connected before visibility probe');
        lever.hidden = false;
        try { read(); } finally { lever.hidden = was; }
    }

    /** @param {() => void} read */
    function withBadgeVisible(read) {
        console.assert(typeof read === 'function', 'rail: withBadgeVisible requires a callback');
        const badge = need(badgeEl, RUNNING_BADGE_LABEL);
        const was = badge.hidden;
        console.assert(badge.isConnected, `rail: ${RUNNING_BADGE_SEAT} must be connected before visibility probe`);
        badge.hidden = false;
        try {
            assertBadgeFollowsTheRung(badge);
            read();
        } finally { badge.hidden = was; }
    }

    /** @param {HTMLElement} badge */
    function assertBadgeFollowsTheRung(badge) {
        assertIdeas(badge instanceof HTMLElement && badge.isConnected, 'assertBadgeFollowsTheRung: requires a connected badge');
        assertIdeas(window.innerWidth > 0, `assertBadgeFollowsTheRung: viewport width must be positive — read ${window.innerWidth}`);
        console.assert(badge.getClientRects().length > NO_CLIENT_RECTS, `rail: the running badge keeps a box on ${sanityKit.mode()} — the corner is blind without it`);
        const atRung = window.innerWidth <= BADGE_RUNG_PX;
        console.assert(inRow(badge) !== atRung,
            `rail: the running badge leaves the row exactly at the ${BADGE_RUNG_PX}px rung — in the row ${inRow(badge)} at ${window.innerWidth}px`);
        console.assert(!atRung || badge.getBoundingClientRect().width <= HIDDEN_BADGE_BOX_PX,
            `rail: the badge the rung hides keeps a 1px box — display:none would silence role=status — read ${badge.getBoundingClientRect().width}px`);
    }

    /** @param {HTMLElement} right */
    function assertRightClusterGeometry(right) {
        const { display, alignItems, justifyContent, columnGap } = getComputedStyle(right);
        const gap = parseFloat(columnGap);
        console.assert(display === RAIL_RIGHT_DISPLAY && alignItems === RAIL_RIGHT_ALIGN_ITEMS && justifyContent === RAIL_RIGHT_ALIGN && Number.isFinite(gap) && gap === RAIL_RIGHT_GAP_PX,
            `rail: ${RAIL_RIGHT} is a ${RAIL_RIGHT_DISPLAY} row — seats centered ${RAIL_RIGHT_GAP_PX}px apart, hugging ${RAIL_RIGHT_ALIGN} (read ${display} ${alignItems} ${justifyContent} ${columnGap})`);
        const boxes = paintedSeats(right).map(seat => seat.getBoundingClientRect());
        const host = right.getBoundingClientRect();
        assertSeatsOnMidline(boxes, host);
        assertSeatGaps(boxes, gap);
    }

    /** @param {Element} right @returns {Element[]} */
    function paintedSeats(right) {
        const seats = [...right.children].filter(inRow);
        const painted = seats.includes(need(engineBtn, 'engine seat')) && seats.includes(need(chipBtn, 'poll chip'));
        console.assert(painted, `rail: the engine lever and the poll chip sit in the row on ${sanityKit.mode()} — read ${seats.map(seatNameOf).join(SEAT_LIST_SEPARATOR)}`);
        return seats;
    }

    /** @param {string} position @returns {boolean} */
    function isFlowPosition(position) {
        assertIdeas(typeof position === 'string' && position.length > 0, `isFlowPosition: requires a CSS position string — got ${String(position)}`);
        switch (position) {
            case CSS_POSITION.static: case CSS_POSITION.relative: case CSS_POSITION.sticky: return true;
            case CSS_POSITION.absolute: case CSS_POSITION.fixed: return false;
        }
        throw new Error(`inRow: unexpected CSS position '${position}'`);
    }

    /** @param {Element} seat @returns {boolean} */
    function inRow(seat) {
        assertIdeas(seat instanceof Element && seat.isConnected, 'inRow: requires a connected Element — a detached node reads zero rects and lies');
        if (seat.getClientRects().length === NO_CLIENT_RECTS) return false;
        return isFlowPosition(getComputedStyle(seat).position);
    }

    /** @param {HTMLElement} right */
    function assertInRowReadsThePose(right) {
        assertIdeas(right instanceof HTMLElement && right.isConnected, 'assertInRowReadsThePose: requires a connected host element');
        assertIdeas(ROW_PROBE_CASES.length > 0, 'rail: ROW_PROBE_CASES must be non-empty');
        for (const probe of ROW_PROBE_CASES) {
            withRowProbe(right, probe, seat => console.assert(inRow(seat) === probe.want, probe.claim));
        }
        mustThrow('inRow rejects a detached element — never a silent false on an unmounted node', () => inRow(document.createElement(ROW_PROBE_TAG)));
        mustThrow('isFlowPosition rejects an unknown CSS position — no silent fallback', () => isFlowPosition(UNKNOWN_CSS_POSITION));
    }

    /** @param {{ readonly position: string, readonly display?: string }} probe @returns {HTMLDivElement} */
    function makeRowProbe({ position, display }) {
        const seat = document.createElement(ROW_PROBE_TAG);
        const size = `${ROW_PROBE_SIZE_PX}px`;
        Object.assign(seat.style, { position, width: size, height: size });
        if (display !== undefined) seat.style.display = display;
        return seat;
    }

    /** @param {HTMLElement} right @param {{ readonly position: string, readonly display?: string }} probe @param {(seat: HTMLElement) => void} read */
    function withRowProbe(right, probe, read) {
        assertIdeas(right instanceof HTMLElement && right.isConnected, 'withRowProbe: requires a connected host element');
        assertIdeas(typeof read === 'function', 'withRowProbe: requires a read callback');
        const seat = right.appendChild(makeRowProbe(probe));
        try {
            assertIdeas(getComputedStyle(seat).position === probe.position, `withRowProbe: browser rejected position '${probe.position}'`);
            if (probe.display !== undefined) assertIdeas(getComputedStyle(seat).display === probe.display, `withRowProbe: browser rejected display '${probe.display}'`);
            read(seat);
        } finally { seat.remove(); }
    }

    /** @param {DOMRect} box @returns {number} */
    const midlineOf = box => (box.top + box.bottom) / 2;

    /** @param {DOMRect[]} boxes @param {DOMRect} host */
    function assertSeatsOnMidline(boxes, host) {
        console.assert(host.height > 0, `rail: midline check requires positive host height — read ${host.height}px`);
        const mid = midlineOf(host);
        /** @param {DOMRect} box */
        const inside = ({ width, height, left, right }) => width > 0 && height > 0 && left >= 0 && right <= window.innerWidth + RAIL_TOLERANCE_PX;
        /** @param {DOMRect} box */
        const onMidline = box => Math.abs(midlineOf(box) - mid) <= RAIL_TOLERANCE_PX;
        console.assert(boxes.length > 0 && boxes.every(inside), `rail: every painted right-cluster seat holds a box inside the page width on ${sanityKit.mode()} — read ${boxes.map(({ width, height }) => `${width.toFixed(0)}×${height.toFixed(0)}`).join(SEAT_LIST_SEPARATOR)}`);
        console.assert(boxes.every(onMidline), `rail: every painted right-cluster seat sits on the rail midline on ${sanityKit.mode()} — read ${boxes.map(box => `${(midlineOf(box) - mid).toFixed(1)}px off`).join(SEAT_LIST_SEPARATOR)}`);
    }

    /** @param {DOMRect[]} boxes @param {number} gap */
    function assertSeatGaps(boxes, gap) {
        console.assert(Number.isFinite(gap) && gap >= 0, `rail: seat gap must be non-negative — read ${gap}`);
        const gaps = boxes.slice(1).map((box, i) => box.left - boxes[i].right);
        console.assert(gaps.length > 0 && gaps.every(px => Math.abs(px - gap) <= RAIL_TOLERANCE_PX),
            `rail: the painted right-cluster seats sit ${gap}px apart on ${sanityKit.mode()} — read [${gaps.map(px => px.toFixed(1)).join(', ')}]px`);
    }

    /** @param {Element} switcher @returns {{ seats: Element[], langs: (string | null)[] }} */
    function switcherSeatRead(switcher) {
        console.assert(switcher instanceof Element && switcher.isConnected,
            'ideas: switcherSeatRead requires a connected Element');
        const seats = [...switcher.querySelectorAll(SWITCHER_SEAT_SELECTOR)];
        const langs = seats.map(seat => seat instanceof HTMLElement ? seat.getAttribute('data-lang') : null);
        return { seats, langs };
    }

    /** @param {HTMLElement} left @param {Element} switcher */
    function assertSwitcherSeats(left, switcher) {
        const { seats, langs } = switcherSeatRead(switcher);
        const have = new Set(langs);
        console.assert(left.childElementCount === LEFT_SLOT_COUNT &&
                seats.length === SWITCHER_LANGS.length &&
                SWITCHER_LANGS.every(lang => have.has(lang)),
            `rail: ${RAIL_LEFT} holds one ${SWITCHER_SEAT} with ${SWITCHER_LANGS.join('+')} seats — read ${left.childElementCount} child(ren), ${seats.length} seat(s) [${langs.join(', ')}]`);
    }

    /** @param {HTMLElement} left */
    function assertLeftSlot(left) {
        console.assert(left instanceof HTMLElement && left.isConnected,
            'rail: assertLeftSlot requires a connected .hdr-left slot');
        const switcher = need(left.firstElementChild, SWITCHER_SEAT_TEXT);
        console.assert(switcher.matches(SWITCHER_SEAT),
            `rail: ${RAIL_LEFT} holds only ${SWITCHER_SEAT} — read <${switcher.tagName.toLowerCase()}> with class=${switcher.getAttribute('class')}`);
        assertSwitcherSeats(left, switcher);
    }

    /** @param {HTMLElement} rail @param {HTMLElement} left */
    function assertNoRetiredBackLink(rail, left) {
        console.assert(rail instanceof HTMLElement && left instanceof HTMLElement && rail.isConnected && rail.contains(left),
            'rail: assertNoRetiredBackLink requires the connected rail and its .hdr-left slot');
        const railText = needText(rail, 'rail').trim();
        console.assert(railText.length > 0 && RETIRED_RAIL_BANS.length > 0, 'rail: <header> carries visible text and bans are non-empty');
        const link = left.querySelector(LEFT_SLOT_FORBIDDEN_LINK);
        const retiredMatch = RETIRED_RAIL_BANS.map(pattern => railText.match(pattern)?.[0]).find(Boolean);
        console.assert(link === null && retiredMatch === undefined,
            `rail: no back link, arrow, or outdated Instances label rides <header> — link=${link}, match=${retiredMatch}`);
    }

    /** @param {HTMLElement} rail @param {HTMLElement} right */
    function assertExtSeatAndTag(rail, right) {
        console.assert(rail instanceof HTMLElement && right instanceof HTMLElement && rail.contains(right), 'rail: assertExtSeatAndTag requires the rail and its .hdr-right slot');
        const row = extRow(), seat = extSeat(), tag = need(tagEl, 'queue tag');
        console.assert(!rail.contains(tag) && row.contains(tag), 'rail: #queueTag moved out of <header> and into #ideas-ext');
        console.assert(row.getAttribute(EXT_ATTR.role) === EXT_ATTR.region && Boolean(row.getAttribute(EXT_ATTR.label)), 'rail: #ideas-ext is a named region');
        console.assert(right.contains(seat) && seat.hasAttribute(EXT_ATTR.toggle) && seat.getAttribute(EXT_ATTR.controls) === row.id, 'rail: #status-toggle rides .hdr-right and controls #ideas-ext');
        console.assert(Boolean(seat.getAttribute(EXT_ATTR.label)), 'rail: #status-toggle carries an accessible label');
        assertExtState(row, seat, false, '#status-toggle rests collapsed');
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
        withEngineLeverVisible(() => assertCentreBreath(rail, centre));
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
        return headerKit.stacked(rail) ? assertStackedLadder(rail, centre) : assertMidlineCentre(rail, centre);
    }

    /** @param {HTMLElement} rail @param {HTMLElement} centre */
    function assertMidlineCentre(rail, centre) {
        const rect = centre.getBoundingClientRect(), mid = window.innerWidth / 2;
        console.assert(centre.childElementCount === 1 && Math.abs((rect.left + rect.right) / 2 - mid) <= RAIL_TOLERANCE_PX,
            `rail: the centre switch sits on the page midline (${mid}) — the same x on every page (read ${rect.left}–${rect.right})`);
        assertSwitchClearsPaintedCluster(rail, rect);
    }

    /** @param {HTMLElement} rail @param {DOMRect} switchBox */
    function assertSwitchClearsPaintedCluster(rail, switchBox) {
        console.assert(switchBox.width > 0 && switchBox.right > 0, `rail: centre switch box must be painted — read width ${switchBox.width}px`);
        const right = slotOf(rail, RAIL_RIGHT);
        const slotLeft = right.getBoundingClientRect().left;
        const clusterLeft = Math.min(...paintedSeats(right).map(seat => seat.getBoundingClientRect().left));
        console.assert(Number.isFinite(clusterLeft), `rail: painted cluster left edge must be finite — read ${clusterLeft}`);
        console.assert(switchBox.right <= slotLeft + RAIL_TOLERANCE_PX, `rail: the centre switch clears the right cluster's slot — read switch right ${switchBox.right} vs slot left ${slotLeft}`);
        console.assert(switchBox.right <= clusterLeft + RAIL_TOLERANCE_PX, `rail: the centre switch clears the right cluster's PAINTED edge — read switch right ${switchBox.right} vs the lever's left ${clusterLeft.toFixed(1)}`);
    }

    /** @param {HTMLElement} rail @returns {number} */
    function rowGapOf(rail) {
        const declared = getComputedStyle(rail).rowGap;
        const gap = parseFloat(declared);
        if (Number.isNaN(gap)) throw new Error(`rail: the stacked rail declares no numeric row-gap — read '${declared}'`);
        console.assert(gap > 0, `rail: stacked rail row-gap must be positive — read ${gap}`);
        return gap;
    }

    /** @param {HTMLElement} rail @param {HTMLElement} centre */
    function assertStackedLadder(rail, centre) {
        const left = slotOf(rail, RAIL_LEFT), right = slotOf(rail, RAIL_RIGHT), gap = rowGapOf(rail);
        const l = left.getBoundingClientRect(), c = centre.getBoundingClientRect(), r = right.getBoundingClientRect();
        console.assert([centre, left, right].every(slot => getComputedStyle(slot).display !== DISPLAY_NONE),
            'rail: centre, left and right must all paint in the stack — a hidden slot would read a 0-top row');
        console.assert(Math.abs(l.top - c.bottom - gap) <= RAIL_TOLERANCE_PX
            && Math.abs(r.top - l.bottom - gap) <= RAIL_TOLERANCE_PX,
            `rail: the stacked rail reads ${LADDER_CLAIM} (${gap}px) — the switch leads the stack`);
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

    /** @returns {Promise<void>} */
    function awaitRailHeightPublish() {
        return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }

    // MARK: the extension strip — #ideas-ext docks under the rail on desktop and collapses behind #status-toggle on phone
    async function checkExtFollowsRail() {
        await awaitRailHeightPublish();
        const row = extRow();
        assertExtHangsAtRail(row);
        assertExtBandWidth(row);
        assertColumnHasNoHorizontalInset();
        console.log('OK: checkExtFollowsRail');
    }

    /** @param {HTMLElement} row */
    function assertExtHangsAtRail(row) {
        console.assert(row instanceof HTMLElement && row.isConnected, 'ext: extension strip must be connected');
        const height = railOf().offsetHeight, top = getComputedStyle(row).top;
        console.assert(height > 0 && top === `${height}px`,
            `ext: the strip hangs at the rail's real height — read ${top}, rail is ${height}px`);
    }

    /** @param {HTMLElement} row */
    function assertExtBandWidth(row) {
        const band = row.getBoundingClientRect().width, want = extBandTargetWidth();
        console.assert(want > 0, `ext: target band width must be positive — read ${want}px`);
        console.assert(Math.abs(band - want) <= RAIL_TOLERANCE_PX,
            `ext: the band spans its ${sanityKit.mode()} measure — read ${band}px vs ${want}px`);
    }

    /** @returns {number} */
    function extBandTargetWidth() {
        switch (sanityKit.mode()) {
            case DESKTOP: return stageOf().getBoundingClientRect().width;
            case PHONE: return document.documentElement.clientWidth;
        }
    }

    function assertColumnHasNoHorizontalInset() {
        const cs = getComputedStyle(need(listEl, '#ideasList'));
        console.assert(cs.paddingLeft === ZERO_PX && cs.paddingRight === ZERO_PX,
            `ext: .ideas-column keeps no horizontal padding — read ${cs.paddingLeft} / ${cs.paddingRight}`);
    }

    /** @returns {typeof EXT_POSE[keyof typeof EXT_POSE]} */
    function extPoseSpec() {
        switch (sanityKit.mode()) {
            case DESKTOP: return EXT_POSE[DESKTOP];
            case PHONE: return EXT_POSE[PHONE];
        }
    }

    function checkExtPose() {
        const row = extRow(), seat = extSeat(), want = extPoseSpec();
        const box = getComputedStyle(row), seatBox = getComputedStyle(seat);
        console.assert(box.position === want.position && box.visibility === want.visibility && !headerKit.isOpen(row),
            `ext: ${sanityKit.mode()} pose at rest — read ${box.position} ${box.visibility} open=${headerKit.isOpen(row)}, want ${want.position} ${want.visibility} closed`);
        console.assert(seatBox.display === want.seatDisplay && seat.offsetHeight >= want.minSeatPx,
            `ext: ${sanityKit.mode()} toggle seat — read ${seatBox.display} ${seat.offsetHeight}px, want ${want.seatDisplay} ≥ ${want.minSeatPx}px`);
        console.log('OK: checkExtPose');
    }

    /** @param {HTMLElement} row @param {HTMLElement} seat @param {boolean} open @param {string} claim */
    function assertExtState(row, seat, open, claim) {
        console.assert(headerKit.isOpen(row) === open && seat.getAttribute(EXT_ATTR.expanded) === String(open),
            `ext: ${claim} — open=${headerKit.isOpen(row)}, ${EXT_ATTR.expanded}=${seat.getAttribute(EXT_ATTR.expanded)}`);
    }

    function checkExtToggle() {
        const row = extRow(), seat = extSeat();
        try {
            assertExtSurvivesWipe(row, seat);
            assertExtSeatEscapeCloses(row, seat);
            assertExtSeatClickRoundTrip(row, seat);
        } finally { headerKit.setOpen(row, false); }
        console.log('OK: checkExtToggle');
    }

    /** @param {HTMLElement} row @param {HTMLElement} seat */
    function assertExtSurvivesWipe(row, seat) {
        console.assert(!headerKit.isOpen(row), 'ext: assertExtSurvivesWipe starts from a collapsed strip');
        headerKit.setOpen(row, true);
        assertExtState(row, seat, true, 'opening sets data-open and aria-expanded="true"');
        const emptyFixture = { ...sanityFixture(), ideas: [], paused: [], done: [] };
        for (const fixture of [sanityFixture(), emptyFixture]) {
            withPaintedQueue(fixture, list => assertExtUntouchedByWipe(list, row, seat));
        }
    }

    /** @param {HTMLElement} list @param {HTMLElement} row @param {HTMLElement} seat */
    function assertExtUntouchedByWipe(list, row, seat) {
        const tag = need(tagEl, 'queue tag');
        console.assert(!list.contains(row) && row.isConnected && row.contains(tag),
            'ext: strip and #queueTag stay connected outside the #ideasList wipe zone');
        assertExtState(row, seat, true, 'repainting or emptying #ideasList keeps the open pose intact');
    }

    /** @param {HTMLElement} row @param {HTMLElement} seat */
    function assertExtSeatEscapeCloses(row, seat) {
        console.assert(headerKit.isOpen(row), 'ext: assertExtSeatEscapeCloses requires an open strip');
        seat.focus();
        seat.dispatchEvent(new KeyboardEvent(KEYDOWN_EVENT, { key: ESCAPE_KEY, bubbles: true, cancelable: true }));
        assertExtState(row, seat, false, 'pressing Escape on #status-toggle closes the read-only extension strip');
        assertSeatKeepsTheFocus(seat);
    }

    /** @param {HTMLElement} seat */
    function assertSeatKeepsTheFocus(seat) {
        const mode = sanityKit.mode();
        switch (mode) {
            case PHONE: console.assert(document.activeElement === seat, 'ext: closing the strip leaves focus on the seat on the phone pose — the seat is the only Escape path this read-only strip has'); return;
            case DESKTOP: console.assert(getComputedStyle(seat).display === EXT_POSE[DESKTOP].seatDisplay, 'ext: the docked pose hides the seat, so it can hold no focus'); return;
        }
        unhandledMode(mode);
    }

    /** @param {never} mode */
    function unhandledMode(mode) { throw new Error(`ext: no branch for this width — ${JSON.stringify(mode)}`); }

    /** @param {HTMLElement} row @param {HTMLElement} seat */
    function assertExtSeatClickRoundTrip(row, seat) {
        console.assert(!headerKit.isOpen(row), 'ext: assertExtSeatClickRoundTrip starts from a collapsed strip');
        seat.click();
        assertExtState(row, seat, true, 'clicking toggle opens the strip');
        seat.click();
        assertExtState(row, seat, false, 'clicking toggle again closes the strip');
    }

    /** @returns {ReturnType<typeof sanityFixture>} */
    function sanityMaximalTagFixture() {
        const base = sanityElsewhereFixture();
        const heldIdea = { ...sanityFixture().ideas[0], id: 'h-max', instance_id: '/proj/h' };
        const fixture = { ...base, ideas: [...base.ideas, heldIdea], done: sanityDoneFixture().done,
            paused: sanityFinishingFixture().paused, project_pauses: { '/proj/h': true } };
        console.assert(fixture.done.length > 0 && fixture.paused.length > 0, 'ext: maximal tag fixture must populate done and paused lanes');
        return fixture;
    }

    function checkExtLongSummary() {
        const row = extRow(), tag = need(tagEl, 'queue tag'), saved = tag.textContent;
        try {
            headerKit.setOpen(row, true);
            assertLongSummaryWrapsWithoutStretchingRail(row);
        } finally { tag.textContent = saved; headerKit.setOpen(row, false); }
        console.log('OK: checkExtLongSummary');
    }

    /** @param {HTMLElement} row */
    function assertLongSummaryWrapsWithoutStretchingRail(row) {
        const rail = railOf(), before = rail.offsetHeight;
        console.assert(before > 0, `ext: rail height must be positive before summary update — read ${before}px`);
        updateTag(sanityMaximalTagFixture());
        assertMaximalTagClauses(needText(tagEl, 'queue tag'));
        console.assert(rail.offsetHeight === before, `ext: long queue summary never stretches <header> — was ${before}px, now ${rail.offsetHeight}px`);
        console.assert(row.scrollWidth <= row.clientWidth + RAIL_TOLERANCE_PX,
            `ext: long queue summary wraps inside the strip without horizontal overflow — scrollWidth ${row.scrollWidth}px vs clientWidth ${row.clientWidth}px`);
    }

    /** @param {string} text */
    function assertMaximalTagClauses(text) {
        console.assert(typeof text === 'string' && text.length > 0, 'ext: maximal tag text must be non-empty');
        const missing = MAXIMAL_TAG_CLAUSES.filter(clause => !text.includes(clause));
        console.assert(missing.length === 0, `ext: maximal fixture exercises all summary clauses — missing [${missing.join(', ')}] in '${text}'`);
    }

    const checkViewSwitch = switchKit.mount();
    console.assert(typeof checkViewSwitch === 'function', 'ideas: switchKit.mount() must return the sanity check function');

    // MARK: the count's feed — this page's own poll is the one arrow no string pin can see
    const PROBE_UNREAD = 7;
    const COUNT_SEAT = 'nav.view-switch a[data-view="notifications"]';
    const SPOKEN_COUNT = `Notifications — ${PROBE_UNREAD} unread`;
    const PROBE_STATE = [false, String(PROBE_UNREAD), SPOKEN_COUNT];
    const REST_STATE = [true, '', null];
    const PROBE_RUNNING_WORKFLOWS = 2;
    const PROBE_MANUAL_ACTIVE = 1;
    const PROBE_RUNNING_TOTAL = PROBE_RUNNING_WORKFLOWS + PROBE_MANUAL_ACTIVE;
    const DORMANT_BADGE_DIGITS = '0';
    /** @typedef {{ readonly digits: string, readonly live: boolean }} BadgeState */
    /** @type {BadgeState} */
    const PROBE_BADGE_LIVE = Object.freeze({ digits: String(PROBE_RUNNING_TOTAL), live: true });
    /** @type {BadgeState} */
    const PROBE_BADGE_DORMANT = Object.freeze({ digits: DORMANT_BADGE_DIGITS, live: false });
    const PROBE_FLEET = {
        instances: [{
            path: '/a',
            unreadNotifications: PROBE_UNREAD,
            manualActive: PROBE_MANUAL_ACTIVE,
            state: { activeRunningWorkflows: PROBE_RUNNING_WORKFLOWS },
        }],
    };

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

    /** @param {HTMLElement} badge @returns {HTMLElement} */
    function needBadgeCount(badge) {
        console.assert(badge instanceof HTMLElement && badge.isConnected, `needBadgeCount: ${RUNNING_BADGE_SEAT} must be a connected HTMLElement`);
        const count = badge.querySelector(RUNNING_COUNT_SELECTOR);
        if (!(count instanceof HTMLElement)) throw new Error(`ideas: ${RUNNING_COUNT_SELECTOR} missing — the badge's digits are required markup, not an optional skin`);
        return count;
    }

    /** @param {BadgeState} expected @param {string} claim */
    function assertBadgeState(expected, claim) {
        console.assert(typeof expected.digits === 'string' && expected.digits.length > 0, 'count feed: expected badge digits must be non-empty');
        console.assert(typeof expected.live === 'boolean', 'count feed: expected badge liveness must be boolean');
        console.assert(typeof claim === 'string' && claim.length > 0, 'count feed: assertBadgeState requires a non-empty claim');
        const read = needBadgeCount(badgeEl).textContent;
        const running = badgeEl.classList.contains(RUNNING_BADGE_LIVE_CLASS);
        console.assert(read === expected.digits && running === expected.live,
            `count feed: ${claim} — read ${read}, ${RUNNING_BADGE_LIVE_CLASS} ${running}`);
    }

    async function checkCountFeed() {
        const seat = need(document.querySelector(COUNT_SEAT), 'notifications seat');
        await assertThePollReachesTheSeat(seat);
        await assertABrokenContractHoldsTheReading(seat);
        await assertTheProbeLeavesNoCount(seat);
        console.log('OK: checkCountFeed');
    }

    /** @param {HTMLElement} seat */
    async function assertThePollReachesTheSeat(seat) {
        console.assert(PROBE_RUNNING_TOTAL > 0, `count feed: probe fleet must carry active tasks — read ${PROBE_RUNNING_TOTAL}`);
        await withFleetRoad(PROBE_FLEET, async () => {
            await refreshFleet();
            assertCountState(seat, PROBE_STATE, 'the page\'s own poll reaches the seat');
            assertBadgeState(PROBE_BADGE_LIVE, 'the same poll reaches the running badge');
        });
    }

    /** @param {HTMLElement} seat */
    async function assertABrokenContractHoldsTheReading(seat) {
        await withFleetRoad({}, async () => {
            const wound = await refreshFleet().then(() => '', /** @param {unknown} err */ err => String(err));
            console.assert(wound.includes('instances'), `count feed: a broken contract rejects the poll instead of blanking the seat — read '${wound}'`);
            assertCountState(seat, PROBE_STATE, 'the last honest reading holds until the next good payload');
            assertBadgeState(PROBE_BADGE_LIVE, 'the badge holds that last honest reading too');
        });
    }

    /** @param {HTMLElement} seat */
    async function assertTheProbeLeavesNoCount(seat) {
        switchKit.countUnread(document, { instances: [] });
        await switchKit.settled();
        assertCountState(seat, REST_STATE, 'the probe count is gone — the seat reads plain Notifications again');
        runningBadge.update([]);
        assertBadgeState(PROBE_BADGE_DORMANT, 'the probe task count is gone — the badge reads dormant again');
    }

    const SANITY_CHECKS = [
        checkWireGate, checkFailedStepPaint, checkOutcomePaint, checkTrackCut, checkTrackOrder, checkTrackGeometry, checkReaderAnchor,
        checkTrackReveal, checkResizeReveal,
        checkQueuePaint, checkCardPaint, checkBeaconOnCurrentEntry, checkRunningPaint, checkElsewherePaint, checkStateButtons,
        checkFinishingPaint, checkFinishingResumeRefusal,
        checkHeldPaint, checkBlockedPaint, checkDonePaint,
        checkTrail, checkTrailCut, checkTrailBorn, checkSettledLanes, checkSingleStepLedger, checkSubtaskEscaping,
        checkStillPoll, checkDrawerSurvivesPoll, checkPruneOpen, checkToggleRepaint,
        checkStillShelves, checkShelfExit, checkOneCardPerIdea, checkSettleAnimation, checkPoseOnce, checkFocusKept,
        checkTagCounts, checkTagWritesOnChange, checkEnginePaint, checkCellFaces,
        checkCellRooms, checkCellContract, checkCountdownWiring, checkBackgroundRefreshScroll, checkToggleResets,
        checkRailMount, checkRailSeats, checkInRowPredicate, checkRailTagFace, checkRailSheetOrder, checkRailHeightAtBoot, checkRailLadder, checkRailFace,
        checkExtFollowsRail, checkExtPose, checkExtToggle, checkExtLongSummary,
        checkCountFeed, checkViewSwitch,
    ];

    // MARK: the door — sanity.js paints the face and runs the opening; this page settles its own chrome, names the seat and hands over its list
    /** @param {DoorState} state */
    function restSanityChrome(state) {
        need(chipBtn, 'chip').title = state.chipTitle;
        need(engineBtn, 'engine seat').hidden = true;
        need(badgeEl, RUNNING_BADGE_LABEL).hidden = true;
        need(tagEl, 'queue tag').textContent = state.title;
        headerKit.setOpen(extRow(), false);
    }

    /** @returns {typeof fetch} */
    function hermeticFetch() {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ ((/** @type {RequestInfo | URL} */ url) => Promise.resolve({
            ok: true, status: 200, json: async () => (String(url).includes(ENGINE_ENDPOINT) ? { paused: false }
                : String(url).includes(fleetEndpoint) ? { instances: [] } : sanityFixture())
        })));
    }

    const DOOR_SPEC = { seat: DOOR_SEAT, rest: restSanityChrome, stub: hermeticFetch, checks: SANITY_CHECKS };

    bindWidthResizeReveal();

    const currentLang = initLangSwitcher();
    console.assert(typeof currentLang === 'string' && currentLang.length > 0, 'ideas: initLangSwitcher answers the language the page speaks');

    if (sanityDoorOpen) {
        readRailAtBoot();
        sanityKit.door(DOOR_SPEC);
        return;
    }
    startPolling();
    paintLoading();
    refresh(TRACK_SCROLL.centerSeat);
})();
