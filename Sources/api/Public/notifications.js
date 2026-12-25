// notifications.js — /notifications.html page logic.
// ?instance=<path> → that instance's notifications; no param → all instances.
// Read state changes via the explicit button or ANY consuming gesture — the "open ↗" chip, the title deep link and "show more" alike (seen content is read content; opening never costs a 2nd tap).
(function () {
    'use strict';

    const instanceParam = new URLSearchParams(location.search).get('instance');
    const POLL_SECONDS = 30; // list + running badge both ride this cadence
    /** @type {any[]} */ let items = []; // declared, never evolved — a read of the wire list (the deck's saved copy included) is not an implicit any
    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools
    const sanityDoorOpen = ISOLATED_RUN || new URLSearchParams(location.search).has('sanity');
    /** @typedef {{ key: 'running' | 'pass' | 'fail', title: string, chipTitle: string }} DoorState */
    /** @typedef {(() => void | Promise<void>)[]} CheckList */
    /** @typedef {{ mode: () => 'phone' | 'desktop', MOBILE_BP: number, door: (spec: { seat: string, rest: (state: DoorState) => void, stub: () => typeof fetch, checks: CheckList, settle?: () => void | Promise<void> }) => Promise<void>, faceProps: (rule: CSSStyleRule) => string[], mustFind: (scope: ParentNode, selector: string, check: string) => HTMLElement, roomProbe: (props: string[], render: (host: HTMLElement) => Element[]) => RoomFaces, assertRoomSplit: (faces: RoomFaces, ink: string[], what: string) => void, assertCardReads: (faces: RoomFaces, what: string) => void, assertLightPinTwin: (kitClass: string, props: string[], what: string) => void, FACE_KEBABS: string[], FACE_PROPS: string[], ROOMS: Room[] }} SanityKit */
    /** @typedef {'light' | 'dark'} Room */
    /** @typedef {Record<string, string>} Readings */
    /** @typedef {{ canvas: string, nodes: Readings[] }} RoomFace */
    /** @typedef {Record<Room, RoomFace>} RoomFaces */
    const sanityKit = /** @type {Window & { OpenLoopSanity: SanityKit }} */ (/** @type {unknown} */ (window)).OpenLoopSanity;
    if (!sanityKit) throw new Error('notifications: sanity.js failed to load — the mirror is required wiring, not an optional skin');

    /** @typedef {{ start: () => void, reset: () => void, fail: () => void }} ChipClock */
    /** @typedef {(el: HTMLElement, seconds: number, opts?: object) => ChipClock} ChipFactory */
    const chipFactory = /** @type {Window & { OpenLoopCountdown: ChipFactory }} */ (/** @type {unknown} */ (window)).OpenLoopCountdown;
    /** @typedef {{ update: (instances: object[]) => void }} RunningBadgeHandle */
    /** @typedef {{ mount: (el: HTMLElement, opts: { scopePath?: string | null, pollSeconds: number }) => RunningBadgeHandle, label: (total: number) => string, unread: (instances: object[]) => number }} RunningBadgeModule */
    const badgeModule = /** @type {Window & { OpenLoopRunningBadge: RunningBadgeModule }} */ (/** @type {unknown} */ (window)).OpenLoopRunningBadge;
    /** @typedef {{ html: (o: object) => string }} PlaceholderModule */
    const placeholderModule = /** @type {Window & { OpenLoopPlaceholder: PlaceholderModule }} */ (/** @type {unknown} */ (window)).OpenLoopPlaceholder;
    if (!placeholderModule) throw new Error('notifications: placeholder.js failed to load — the quiet moments are required wiring, not an optional skin');
    /** @typedef {{ ago: (unixMs: number) => string, fmtDur: (seconds: number | null | undefined) => string }} OpenLoopAgeKit */
    const ageKit = /** @type {Window & { OpenLoopAge: OpenLoopAgeKit }} */ (/** @type {unknown} */ (window)).OpenLoopAge;
    if (!ageKit) throw new Error('notifications: agetime.js failed to load — the age stamp is required wiring, not an optional skin');
    /** @typedef {{ html: (o?: { took?: number | null, epochMs?: number | null }) => string, bind: (scope: ParentNode) => number, mount: (el: HTMLElement, opts?: { took?: number | null, epochMs?: number | null }) => HTMLElement, assertSteady: (el: HTMLElement) => unknown[] }} RunTimerKit */
    const runTimerKit = /** @type {Window & { OpenLoopRunTimer: RunTimerKit }} */ (/** @type {unknown} */ (window)).OpenLoopRunTimer;
    if (!runTimerKit) throw new Error('notifications: runtimer.js failed to load — the run timer is required wiring, not an optional skin');
    /** @typedef {{ mount: () => () => void | Promise<void>, countUnread: (scope: ParentNode, data: { instances: object[] }) => void, settled: () => Promise<void> }} ViewSwitchKit */
    const viewSwitchKit = /** @type {Window & { OpenLoopViewSwitch: ViewSwitchKit }} */ (/** @type {unknown} */ (window)).OpenLoopViewSwitch;
    if (!viewSwitchKit) throw new Error('notifications: viewswitch.js failed to load — the switch is required wiring, not an optional skin');
    /** @typedef {{ open: (o: object) => Promise<boolean> }} PromptKit */
    const promptKit = /** @type {Window & { OpenLoopPrompt: PromptKit }} */ (/** @type {unknown} */ (window)).OpenLoopPrompt;
    if (!promptKit || typeof promptKit.open !== 'function') throw new Error('notifications: prompt.js failed to load — the decision popup is required wiring');
    /** @typedef {{ isOpen: (row: HTMLElement) => boolean, setOpen: (row: HTMLElement, open: boolean) => void, mount: (scope: ParentNode) => void, STACK_BP: number, stacked: (rail: HTMLElement) => boolean }} HeaderKit */
    const headerKit = /** @type {Window & { OpenLoopHeader: HeaderKit }} */ (/** @type {unknown} */ (window)).OpenLoopHeader;
    if (!headerKit) throw new Error('notifications: header.js failed to load — the extension row is required wiring, not an optional skin');
    console.assert(typeof headerKit.stacked === 'function' && Number.isFinite(headerKit.STACK_BP) && headerKit.STACK_BP > 0,
        'notifications: OpenLoopHeader must expose stacked() and positive STACK_BP');
    // MARK: esc seam
    /** @typedef {{ esc: (s: unknown) => string, hl: (text: string, tokens: string[]) => string }} EscKit */
    const escKit = /** @type {Window & Partial<EscKit>} */ (/** @type {unknown} */ (window));
    if (typeof escKit.esc !== 'function' || typeof escKit.hl !== 'function') {
        throw new Error('notifications: esc.js must load first — escaping and highlighting ride esc() / hl()');
    }
    const { esc, hl } = /** @type {EscKit} */ (escKit);
    /** @typedef {(onChange?: (lang: string) => void) => string} InitLangSwitcher */
    const initLangSwitcher = /** @type {Window & { initLangSwitcher?: InitLangSwitcher }} */ (/** @type {unknown} */ (window)).initLangSwitcher;
    if (!initLangSwitcher) throw new Error('notifications: lang.js failed to load — the switcher is required wiring, not an optional skin');
    const chipTitle = `Refresh now · auto-refreshes every ${POLL_SECONDS}s`;
    const chipFailTitle = `Couldn't refresh — retrying every ${POLL_SECONDS}s`;
    /** @type {ChipClock} */ let countdownChip;

    // ── list filter — multi-word AND over title / instance_path / ask ──
    // TODO: server-side search — the client only ever sees FETCH_LIMIT newest per instance
    const FETCH_LIMIT = 100;
    const ANNOUNCE_DELAY_MS = 400;
    const NO_TIMER = 0;
    const PHONE = 'phone';
    const DESKTOP = 'desktop';
    const ALL_TYPES = '';
    const URL_PARAM = Object.freeze({ QUERY: 'q', TYPE: 'type', INSTANCE: 'instance' });
    const SCOPE = Object.freeze({ NONE: 'none', TYPE: 'type', QUERY: 'query', BOTH: 'both' });
    const NO_MATCH = Object.freeze({ TYPE_ONLY: 'type-only', QUERY_ONLY: 'query-only', ELSEWHERE: 'elsewhere', NOWHERE: 'nowhere' });
    const TRANSITION = Object.freeze({ FADE_ON_CLEAR: 'fade-on-clear', INSTANT: 'instant' });
    const ICON_PAINT = Object.freeze({ STROKED: 'stroked', FILLED: 'filled' });
    const OK_WORD = Object.freeze({ SUCCEEDED: 'succeeded', FINISHED: 'finished' });
    const FILTER_STATUS_SELECTOR = '#filter-status';
    const FILTER_STATUS_LABEL = 'filter status';
    const FILTER_LIVE_SELECTOR = '#filter-live';
    const FILTER_LIVE_LABEL = 'live announcer';
    const FILTER_X_SELECTOR = '#filter-x';
    const FILTER_X_LABEL = 'filter clear seat';
    const MARK_ALL_SELECTOR = '#mark-all';
    const MARK_ALL_LABEL = 'mark all read';
    const RUNNING_BADGE_SELECTOR = '#ntf-running-badge';
    const RUNNING_BADGE_LABEL = 'the running badge';
    const RUNNING_TIMER_SELECTOR = '#ntf-running-timer';
    const RUNNING_TIMER_LABEL = 'the fleet run timer seat';
    const SCOPE_SELECTOR = '#ntf-scope';
    const SCOPE_LABEL = 'the scope strip';
    const SCOPE_TEXT_SELECTOR = '.ntf-scope-text';
    const SCOPE_TEXT_LABEL = 'the scope path';
    const CHIP_SELECTOR = '#ntf-refreshCountdown';
    const CHIP_LABEL = 'the countdown chip';
    const MARK_READ_BTN_SELECTOR = '.mark-read-btn';
    const OPEN_LINK_SELECTOR = '.notif-open, .notif-title-link';
    const NOTIF_MORE_SELECTOR = '.notif-more';
    const EMPTY_POSE = 'empty';
    const LIST_FADE_CLASS = 'fade-in';
    const FILTER_CLEAR_CLASS = 'filter-clear';
    const FILTER_SHOW_ALL_CLASS = 'filter-show-all';
    const ACTION_SHOW_ALL = 'Show all';
    const ACTION_SHOW_IN_ALL = 'Show in All';
    const ACTION_CLEAR_FILTER = 'Clear filter';
    const QUERY_HINT_LEAD = 'Every word must appear in the workflow or node name, the project path, or your ask.';
    const CAP_HINT_TYPE_ONLY = `Only the newest ${FETCH_LIMIT} items per instance are loaded.`;
    const CAP_HINT_SEARCH = `Only the newest ${FETCH_LIMIT} items per instance are loaded — older items aren't searched.`;
    const ICON_VIEWBOX = '0 0 24 24';
    const ROW_ICON_PX = 15;
    const ROW_STROKE_W = 2;
    const PLACEHOLDER_STROKE_W = 1.5;
    /** @typedef {typeof ALL_TYPES} AllTypes */
    /** @typedef {Kind | AllTypes} TypeFilter */
    /** @typedef {typeof TRANSITION.FADE_ON_CLEAR | typeof TRANSITION.INSTANT} ListTransition */
    /** @typedef {typeof ICON_PAINT.STROKED | typeof ICON_PAINT.FILLED} IconPaint */
    let query = '';
    /** @type {TypeFilter} */ let selectedType = ALL_TYPES;
    let fetchCapReached = false;
    let announceTimer = NO_TIMER;

    // ── ?q= & ?type= URL state — replaceState only: filtering must not stack history entries ──
    /** @param {URLSearchParams} params @returns {string} */
    function readQueryParam(params) {
        console.assert(params instanceof URLSearchParams, 'readQueryParam: expects URLSearchParams');
        const q = params.get(URL_PARAM.QUERY);
        if (q === null) return ''; // an absent ?q= canonicalizes to the empty query
        return q;
    }

    /** @param {{ search: string }} url @returns {{ q: string, type: TypeFilter }} */
    function readFilterState(url) {
        console.assert(url !== null && typeof url === 'object' && typeof url.search === 'string',
            'readFilterState: expects URL-like object with string search');
        const params = new URLSearchParams(url.search);
        const type = normalizeType(params.get(URL_PARAM.TYPE));
        console.assert(isTypeFilter(type), 'readFilterState: normalized type must be ALL_TYPES or a closed Kind');
        return { q: readQueryParam(params), type };
    }

    /** @param {URLSearchParams} params @param {string} key @param {string | null} value */
    function setOrDeleteParam(params, key, value) {
        console.assert(params instanceof URLSearchParams && key.length > 0, 'setOrDeleteParam: expects URLSearchParams and non-empty key');
        console.assert(value === null || typeof value === 'string', 'setOrDeleteParam: value must be string or null');
        if (value === null || value.length === 0) params.delete(key);
        else params.set(key, value);
    }

    /** @param {string} q @param {TypeFilter} [type=selectedType] */
    function writeFilterState(q, type = selectedType) {
        console.assert(typeof q === 'string', 'writeFilterState: q must be a string');
        const expectedType = typeUrlParam(type), expectedQuery = q.length > 0 ? q : null;
        const url = new URL(location.href);
        const scope = url.searchParams.get(URL_PARAM.INSTANCE);
        setOrDeleteParam(url.searchParams, URL_PARAM.QUERY, expectedQuery);
        setOrDeleteParam(url.searchParams, URL_PARAM.TYPE, expectedType);
        console.assert(url.searchParams.get(URL_PARAM.INSTANCE) === scope && url.searchParams.get(URL_PARAM.QUERY) === expectedQuery && url.searchParams.get(URL_PARAM.TYPE) === expectedType, 'writeFilterState: preserves ?instance= and writes ?q= / ?type=');
        history.replaceState(null, '', url);
    }

    // ── prompt disclosure (grammar cloned from graph.js renderBubble) ──
    const PROMPT_THRESHOLD = 300; // ≈3 wrapped lines at 12px — same figure as graph.js renderBubble default
    const PROMPT_CLAMP_LINES = 3;
    // expandKeys the user opened, kept outside the DOM so rows survive the 30s poll and every markRead/markAll re-render
    const expanded = new Set();
    // composite identity — loadAll() flattens every instance into one list, so n.id alone collides across instances; markRead() keys rows the same way
    const expandKey = n => `${n.instance_path}/${n.id}`;

    // ── filter helpers ──
    // TODO: filter — scoped mode (?instance=) drops the path chip, so a path-only match shows no highlight
    const queryTokens = q => q.trim().toLowerCase().split(/\s+/).filter(Boolean);

    // an absent or non-string prompt is not a crash — the wire allows it and notifText tolerates it
    /** @param {{ prompt?: unknown }} n @returns {string} */
    const promptText = n => typeof n.prompt === 'string' ? n.prompt : '';

    const notifText = n => `${n.title} ${n.instance_path} ${promptText(n)}`.toLowerCase();

    const matches = (n, tokens) => {
        if (!tokens.length) return true;
        const hay = notifText(n);
        return tokens.every(t => hay.includes(t));
    };

    const chipHidesHit = (n, tokens) => {
        const short = shortPath(n.instance_path).toLowerCase();
        return tokens.some(t => n.instance_path.toLowerCase().includes(t) && !short.includes(t));
    };

    // mirrors isLongPrompt's clamp clauses
    const clampHead = p => p.split('\n').slice(0, PROMPT_CLAMP_LINES).join('\n').slice(0, PROMPT_THRESHOLD);

    const hitBelowFold = (p, tokens) => {
        console.assert(typeof p === 'string' && Array.isArray(tokens) && tokens.every(t => typeof t === 'string' && t.length > 0),
            'hitBelowFold: expects a prompt string and non-empty token strings');
        const low = p.toLowerCase();
        if (!tokens.some(t => low.includes(t))) return false;
        const head = clampHead(p).toLowerCase();
        return !tokens.some(t => head.includes(t));
    };

    const instBase = inst => `/api/instances/${encodeURIComponent(inst)}/notifications`;

    /** @param {unknown} e @returns {string} */
    const messageOf = e => e instanceof Error ? e.message : String(e);

    async function fetchJson(url, opts) {
        const res = await fetch(url, opts);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text(); // read/mark endpoints return an empty 200
        return text ? JSON.parse(text) : null;
    }

    const ATTENTION_RANK = Object.freeze({ BLOCKED: 0, UNREAD: 1, READ: 2 });

    function attentionRank(n) {
        console.assert(n !== null && typeof n === 'object' && (n.read === undefined || typeof n.read === 'boolean'), 'attentionRank: expects a row with optional boolean read');
        const kind = kindKey(n);
        switch (kind) {
            case KIND.IDEA_BLOCKED: return ATTENTION_RANK.BLOCKED;
            case KIND.WORKFLOW: case KIND.SESSION_RUN: case KIND.NODE_RUN: case KIND.IDEA_DONE: return n.read ? ATTENTION_RANK.READ : ATTENTION_RANK.UNREAD;
        }
        return unhandledKind(kind);
    }

    function sortNotificationsByAttention(list) {
        console.assert(Array.isArray(list) && list.every(n => n !== null && typeof n === 'object' && typeof n.ended_at === 'number' && Number.isFinite(n.ended_at)), 'sortNotificationsByAttention: expects rows with finite numeric ended_at');
        return [...list].sort((a, b) => {
            const rankDiff = attentionRank(a) - attentionRank(b);
            return rankDiff !== 0 ? rankDiff : b.ended_at - a.ended_at;
        });
    }

    async function load() {
        void refreshRunning();
        try {
            items = sortNotificationsByAttention(instanceParam ? await loadOne(instanceParam) : await loadAll());
        } catch (e) {
            showError(messageOf(e));
            countdownChip.fail();
            return;
        }
        render();
        countdownChip.reset();
    }

    // the quiet moments ride the shared kit (placeholder.js) — msg passes raw, the kit escapes it once
    function showError(msg) {
        console.assert(msg, 'showError: carries the caught error text — load() passes e.message');
        const list = listSeat();
        list.innerHTML = placeholderModule.html({
            pose: 'fail',
            title: 'Failed to load notifications',
            msg: msg,
            cadence: `Retrying every ${POLL_SECONDS} s.`,
            action: { label: 'Retry' }
        });
        const retry = list.querySelector('.placeholder-action');
        if (!(retry instanceof HTMLElement)) throw new Error('showError: the retry seat is missing — the placeholder kit owns the markup');
        retry.addEventListener('click', load);
    }

    function paintLoading() {
        listSeat().innerHTML = placeholderModule.html({ pose: 'loading', title: 'Loading…' });
    }

    /** @param {HTMLButtonElement} chip @returns {HTMLElement} */
    function chipDigits(chip) {
        const el = chip.querySelector('.countdown-chip-digits');
        if (!(el instanceof HTMLElement)) throw new Error('notifications: .countdown-chip-digits missing — the countdown chip is required markup');
        return el;
    }

    function bindCountdownChip() {
        if (!chipFactory) {
            throw new Error('notifications: countdown.js failed to load — the poll chip is required wiring, not an optional skin');
        }
        const chip = sanityKit.mustFind(document, CHIP_SELECTOR, CHIP_LABEL);
        if (!(chip instanceof HTMLButtonElement)) {
            throw new Error('notifications: #ntf-refreshCountdown chip missing — the countdown chip is required markup');
        }
        const cd = chipFactory(chip, POLL_SECONDS, {
            digits: chipDigits(chip),
            onZero: load,
            title: chipTitle,
            failTitle: chipFailTitle
        });
        cd.start();
        chip.addEventListener('click', () => manualRefresh(chip));
        return cd;
    }

    /** @param {HTMLButtonElement} chip */
    async function manualRefresh(chip) {
        chip.disabled = true;
        await load();
        chip.disabled = false;
    }

    async function loadOne(inst) {
        const list = (await fetchJson(`${instBase(inst)}?limit=${FETCH_LIMIT}`)).items;
        console.assert(Array.isArray(list), 'loadOne: .items is contract-guaranteed (NotificationsResponse)');
        if (list.length >= FETCH_LIMIT) fetchCapReached = true;
        return list;
    }

    /** @param {{ path: string }} i */
    async function loadInstance(i) {
        console.assert(i !== null && typeof i === 'object' && typeof i.path === 'string' && i.path.length > 0,
            'loadInstance: expects a { path: string } instance');
        try { return await loadOne(i.path); }
        catch (e) { throw new Error(`notifications: ${i.path} failed to load — ${messageOf(e)}`); }
    }

    async function loadAll() {
        const data = await fetchJson('/api/instances');
        console.assert(Array.isArray(data.instances), 'loadAll: .instances is contract-guaranteed (InstanceListResponse)');
        const lists = await Promise.all(data.instances.map(loadInstance));
        return lists.flat();
    }

    // ── running-tasks badge — the shared OpenLoopRunningBadge (runningbadge.js); this page's copy is retired ──
    // Same /api/instances counters as the home page badge; ?instance= scopes the badge to the page's scope, not the fleet's.
    /** @type {RunningBadgeHandle} */ let runningBadge;

    function makeRunningBadge() {
        if (!badgeModule) throw new Error('notifications: runningbadge.js failed to load — the running badge is required wiring, not an optional skin');
        const badge = sanityKit.mustFind(document, RUNNING_BADGE_SELECTOR, RUNNING_BADGE_LABEL);
        return badgeModule.mount(badge, { scopePath: instanceParam, pollSeconds: POLL_SECONDS });
    }

    function scopedInstances(data, param) {
        console.assert(Array.isArray(data.instances), 'scopedInstances: .instances is contract-guaranteed (InstanceListResponse)');
        const all = data.instances;
        return param ? all.filter(i => i.path === param) : all;
    }

    // ── fleet run-timer seat — the how-long twin of the badge; rides the badge's own poll, no new fetch ──
    /** @type {HTMLElement} */ let fleetSeatEl;

    function makeFleetSeat() {
        return sanityKit.mustFind(document, RUNNING_TIMER_SELECTOR, RUNNING_TIMER_LABEL);
    }

    // the seat's epoch: the earliest runningSinceUnixMs across the scoped instances — nil-propagating, never epoch 0
    // TODO: third consumer of this scope-min → promote beside the kit (two page seats today)
    /** @param {{runningSinceUnixMs?: number|null}[]} instances @returns {number|null} */
    const seatEpochMs = instances => {
        const epochs = instances.map(i => i.runningSinceUnixMs).filter(e => typeof e === 'number' && isFinite(e));
        console.assert(epochs.every(e => e > 0),
            'seatEpochMs: the wire carries real epoch ms — 0 would mount a live "running since 1970" seat, the lie the kit guards catch');
        return epochs.length ? Math.min(.../** @type {number[]} */ (epochs)) : null; // the filter's typeof guard owns the narrowing; checkJs needs it said once
    };

    // Explicit opts always — a bare mount would resurrect the seat's own stale data-epoch-ms on live→idle.
    /** @param {HTMLElement} el @param {number|null} epochMs */
    function mountFleetSeat(el, epochMs) {
        runTimerKit.mount(el, epochMs != null ? { epochMs } : {});
    }

    // Status, not content: a failed fetch keeps the last known reading — the list owns this page's only error surface.
    // The swallow is the second .then argument, so it catches the fetch alone — a count-contract throw stays unhandled and surfaces.
    /** @returns {Promise<void>} */
    function refreshRunning() {
        return fetchJson('/api/instances')
            .then(data => {
                feedRunningInstruments(scopedInstances(data, instanceParam));
                viewSwitchKit.countUnread(document, data);
            }, () => {});
    }

    /** @param {{path: string, runningSinceUnixMs?: number|null}[]} scoped the badge's Instance[] rows, epoch field included */
    function feedRunningInstruments(scoped) {
        runningBadge.update(scoped);
        mountFleetSeat(fleetSeatEl, seatEpochMs(scoped));
    }

    function render() {
        renderHeader();
        const tokens = queryTokens(query);
        const visible = visibleItems(items, tokens, selectedType);
        renderFilterChrome(visible, tokens);
        listSeat().innerHTML = listHtml(visible, tokens);
        bindRows();
    }

    /** @param {any[]} visible @param {string[]} tokens */
    function listHtml(visible, tokens) {
        console.assert(Array.isArray(visible) && Array.isArray(tokens), 'listHtml: expects visible and token arrays');
        console.assert(visible.length <= items.length, 'listHtml: visible cannot exceed items');
        if (items.length === 0) return emptyHtml();
        if (visible.length === 0) return noMatchHtml(tokens, selectedType);
        return visible.map(rowHtml).join('');
    }

    /** @param {any[]} visible @param {string[]} tokens */
    function renderFilterChrome(visible, tokens) {
        console.assert(Array.isArray(visible) && Array.isArray(tokens), 'renderFilterChrome: expects visible and token arrays');
        const status = sanityKit.mustFind(document, FILTER_STATUS_SELECTOR, FILTER_STATUS_LABEL);
        filterInput().disabled = items.length === 0 && tokens.length === 0;
        syncTypeBar();
        const showStatus = isFilterActive(tokens, selectedType) && visible.length > 0;
        status.hidden = !showStatus; // no-match card owns recovery
        status.innerHTML = statusHtml(visible);
        announceFilter(visible, tokens);
    }

    function clearPendingAnnounce() {
        clearTimeout(announceTimer);
        announceTimer = NO_TIMER;
    }

    /** @param {any[]} visible @param {string[]} tokens */
    function announceFilter(visible, tokens) {
        console.assert(Array.isArray(visible) && Array.isArray(tokens), 'announceFilter: expects visible and token arrays');
        clearPendingAnnounce();
        announceTimer = setTimeout(announce, ANNOUNCE_DELAY_MS, visible, tokens, selectedType);
    }

    /** @param {number} n @param {string} one @param {string} many @returns {string} */
    function plural(n, one, many) {
        console.assert(Number.isInteger(n) && n >= 0, `plural: count must be non-negative integer, got ${n}`);
        console.assert(one.length > 0 && many.length > 0, 'plural: singular and plural forms must be non-empty');
        return n === 1 ? one : many;
    }

    /** @param {number} count @param {Kind} type @returns {string} */
    function announceTypeText(count, type) {
        console.assert(Number.isInteger(count) && count >= 0, `announceTypeText: count must be non-negative integer, got ${count}`);
        const noun = typeNoun(type);
        return count > 0
            ? `Showing ${count} ${noun} ${plural(count, 'notification', 'notifications')}`
            : `No ${noun} notifications`;
    }

    /** @param {number} count @param {Kind} type @param {string} q @returns {string} */
    function announceCombinedText(count, type, q) {
        console.assert(Number.isInteger(count) && count >= 0 && q.length > 0, 'announceCombinedText: expects non-negative count and non-empty query');
        const noun = typeNoun(type);
        return count > 0
            ? `${count} ${noun} ${plural(count, 'result', 'results')} for “${q}”`
            : `No ${noun} results for “${q}”`;
    }

    /** @param {number} count @param {FilterScope} scope @returns {string} */
    function announceScopeText(count, scope) {
        console.assert(Number.isInteger(count) && count >= 0, `announceScopeText: count must be non-negative integer, got ${count}`);
        switch (scope.kind) {
            case SCOPE.NONE: return '';
            case SCOPE.TYPE: return announceTypeText(count, scope.type);
            case SCOPE.QUERY: return count > 0 ? `${count} results for “${scope.q}”` : `No results for “${scope.q}”`;
            case SCOPE.BOTH: return announceCombinedText(count, scope.type, scope.q);
        }
        return unhandledFilter(scope);
    }

    /** @param {number} count @param {string[]} tokens @param {TypeFilter} type @returns {string} */
    function announceText(count, tokens, type) {
        console.assert(Number.isInteger(count) && count >= 0, `announceText: count must be non-negative integer, got ${count}`);
        console.assert(Array.isArray(tokens), 'announceText: tokens must be an array');
        return announceScopeText(count, filterScope(tokens, type));
    }

    /** @param {any[]} visible @param {string[]} tokens @param {TypeFilter} type */
    function announce(visible, tokens, type) {
        console.assert(Array.isArray(visible) && Array.isArray(tokens), 'announce: expects visible and token arrays');
        sanityKit.mustFind(document, FILTER_LIVE_SELECTOR, FILTER_LIVE_LABEL).textContent = announceText(visible.length, tokens, type);
    }

    function emptyHtml() {
        return placeholderModule.html({
            pose: 'empty',
            icon: bellIcon(),
            title: 'All caught up',
            hints: ['Finished ideas, workflows, follow-ups, graphs and decisions that need you land here.'],
            cadence: `Updates every ${POLL_SECONDS} s.`
        });
    }

    function statusHtml(visible) {
        console.assert(visible.length <= items.length,
            'statusHtml: visible is a subset of items — "Showing X of Y" must never exceed Y');
        const set = new Set(visible);
        const hiddenUnread = items.filter(n => !n.read && !set.has(n)).length;
        const hiddenNote = hiddenUnread ? ` · ${hiddenUnread} unread hidden` : '';
        return `Showing ${visible.length} of ${items.length}${hiddenNote} · <button class="filter-clear" type="button">clear</button>`;
    }

    /** @param {never} state @returns {never} */
    function unhandledNoMatch(state) { throw new Error(`noMatch: unhandled no-match state — ${JSON.stringify(state)}`); }

    /** @param {string[]} tokens @returns {number} */
    function otherTypeMatchCount(tokens) {
        console.assert(tokens.length > 0 && tokens.every(t => t.length > 0), 'otherTypeMatchCount: requires non-empty query tokens');
        return items.filter(n => matches(n, tokens)).length;
    }

    /** @param {Kind} type @param {string} q @param {string[]} tokens @returns {NoMatchState} */
    function resolveCombinedNoMatch(type, q, tokens) {
        const otherCount = otherTypeMatchCount(tokens);
        return otherCount > 0
            ? { kind: NO_MATCH.ELSEWHERE, type, q, otherCount }
            : { kind: NO_MATCH.NOWHERE, type, q };
    }

    /** @param {ActiveFilterScope} scope @returns {NoMatchState} */
    function resolveNoMatch(scope) {
        switch (scope.kind) {
            case SCOPE.TYPE: return { kind: NO_MATCH.TYPE_ONLY, type: scope.type };
            case SCOPE.QUERY: return { kind: NO_MATCH.QUERY_ONLY, q: scope.q };
            case SCOPE.BOTH: return resolveCombinedNoMatch(scope.type, scope.q, scope.tokens);
        }
        return unhandledFilter(scope);
    }

    /** @param {NoMatchState} state @returns {string} */
    function noMatchTitle(state) {
        switch (state.kind) {
            case NO_MATCH.TYPE_ONLY: return `No ${typeNoun(state.type)} notifications`;
            case NO_MATCH.QUERY_ONLY: return `No matches for “${state.q}”`;
            case NO_MATCH.ELSEWHERE: case NO_MATCH.NOWHERE: return `No ${typeNoun(state.type)} matches for “${state.q}”`;
        }
        return unhandledNoMatch(state);
    }

    /** @param {NoMatchState} state @returns {string} */
    function noMatchLeadHint(state) {
        switch (state.kind) {
            case NO_MATCH.TYPE_ONLY: return `${items.length} ${plural(items.length, 'notification', 'notifications')} in other types.`;
            case NO_MATCH.QUERY_ONLY: return QUERY_HINT_LEAD;
            case NO_MATCH.ELSEWHERE: return `${state.otherCount} ${plural(state.otherCount, 'match', 'matches')} in other types.`;
            case NO_MATCH.NOWHERE: return `Nothing matches “${esc(state.q)}” in any type.`;
        }
        return unhandledNoMatch(state);
    }

    /** @param {NoMatchState} state @returns {string} */
    function capHint(state) {
        switch (state.kind) {
            case NO_MATCH.TYPE_ONLY: return CAP_HINT_TYPE_ONLY;
            case NO_MATCH.QUERY_ONLY: case NO_MATCH.ELSEWHERE: case NO_MATCH.NOWHERE: return CAP_HINT_SEARCH;
        }
        return unhandledNoMatch(state);
    }

    /** @param {NoMatchState} state @returns {string[]} */
    function noMatchHints(state) {
        console.assert(items.length > 0, 'noMatchHints: requires non-empty dataset');
        const hints = [noMatchLeadHint(state)];
        const unread = items.filter(n => !n.read).length;
        if (unread > 0) hints.push(`${unread} unread hidden by this filter.`);
        if (fetchCapReached) hints.push(capHint(state));
        console.assert(hints.length > 0, 'noMatchHints: always yields at least one hint');
        return hints;
    }

    /** @param {NoMatchState} state @returns {string} */
    function noMatchIcon(state) {
        switch (state.kind) {
            case NO_MATCH.TYPE_ONLY: return kindEntry(state.type).emptyIcon;
            case NO_MATCH.QUERY_ONLY: case NO_MATCH.ELSEWHERE: case NO_MATCH.NOWHERE: return searchXIcon();
        }
        return unhandledNoMatch(state);
    }

    /** @param {NoMatchState} state @returns {{ label: string, cls: string }} */
    function noMatchAction(state) {
        switch (state.kind) {
            case NO_MATCH.TYPE_ONLY: return { label: ACTION_SHOW_ALL, cls: FILTER_CLEAR_CLASS };
            case NO_MATCH.ELSEWHERE: return { label: ACTION_SHOW_IN_ALL, cls: FILTER_SHOW_ALL_CLASS };
            case NO_MATCH.QUERY_ONLY: case NO_MATCH.NOWHERE: return { label: ACTION_CLEAR_FILTER, cls: FILTER_CLEAR_CLASS };
        }
        return unhandledNoMatch(state);
    }

    /** @param {NoMatchState} state @returns {string} */
    function noMatchCard(state) {
        return placeholderModule.html({
            pose: EMPTY_POSE, icon: noMatchIcon(state), title: noMatchTitle(state),
            hints: noMatchHints(state), action: noMatchAction(state),
        });
    }

    // the query rides the title raw — the kit escapes it once (escape-once contract)
    /** @param {string[]} tokens @param {TypeFilter} [type=selectedType] */
    function noMatchHtml(tokens, type = selectedType) {
        console.assert(Array.isArray(tokens), 'noMatchHtml: expects token array');
        const scope = filterScope(tokens, type);
        if (scope.kind === SCOPE.NONE) throw new Error('noMatchHtml: the no-match card only exists for an active filter');
        console.assert(items.length > 0, 'noMatchHtml: empty dataset renders emptyHtml, not noMatchHtml');
        return noMatchCard(resolveNoMatch(scope));
    }

    // viewBox-only, like every kit glyph — .placeholder-icon svg pins the one icon size (placeholder.css)
    function searchXIcon() {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m13.5 8.5-5 5"/><path d="m8.5 8.5 5 5"/><path d="m21 21-4.3-4.3"/></svg>';
    }

    function bellIcon() {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>';
    }

    function renderHeader() {
        const unread = items.filter(n => !n.read).length;
        markAllBtn().classList.toggle('visible', unread > 0);
    }

    /** @param {{ kind: string }} n @returns {boolean} */
    function isBlocked(n) { return n.kind === KIND.IDEA_BLOCKED; }

    function rowHtml(n) {
        // .cell answers the chrome (fill · hairline · corner · shadow) — a row keeps geometry and state ink only; still, never lifting
        return `<div class="notif cell cell--still${n.read ? '' : ' unread'}${isBlocked(n) ? ' notif--decision' : ''}" data-id="${esc(n.id)}">
            <span class="notif-icon ${isBlocked(n) ? 'decision' : (n.success ? 'ok' : 'fail')}">${kindIcon(n)}</span>
            <div class="notif-body">${headHtml(n)}${metaHtml(n)}${promptHtml(n)}</div>
            ${actionsHtml(n)}
        </div>`;
    }

    function headHtml(n, scoped = !!instanceParam) {
        const tokens = queryTokens(query);
        const full = !scoped && tokens.length > 0 && chipHidesHit(n, tokens);
        const label = full ? n.instance_path : shortPath(n.instance_path);
        const chip = scoped ? '' : `<span class="notif-path" title="${esc(n.instance_path)}">${hl(label, tokens)}</span>
            <span class="notif-sep" aria-hidden="true">·</span>`;
        return `<div class="notif-head">${chip}
            <span class="notif-title"><a class="notif-title-link" href="${deepLink(n)}" target="_blank" rel="noopener" ${openPayload(n)}>${hl(n.title, tokens)}</a></span>
        </div>`;
    }

    function metaHtml(n) {
        if (isBlocked(n)) {
            return `<div class="notif-meta">
                <span class="notif-kind">${kindLabel(n)}</span>
                <span class="notif-status notif-status--decision">? needs decision</span>
                <span>${ageKit.ago(n.ended_at)}</span>
            </div>`;
        }
        return `<div class="notif-meta">
            <span class="notif-kind">${kindLabel(n)}</span>
            <span class="notif-status ${n.success ? 'ok' : 'fail'}">${n.success ? `✓ ${okWord(n)}` : '✗ failed'}</span>
            ${runTimerKit.html({ took: n.took })}
            <span>${ageKit.ago(n.ended_at)}</span>
        </div>`;
    }

    // A run succeeded; an idea FINISHED — the status word belongs to the kind, never to a global ternary.
    /** @param {KindedRow} n @returns {string} */
    function okWord(n) {
        return kindOf(n).okWord;
    }

    // kind/ref/inst — the mark payload every consuming gesture carries: "open ↗", the title deep link, "show more" and the mark button all speak it.
    const openPayload = n =>
        `data-kind="${esc(n.kind)}" data-ref="${esc(n.id)}" data-inst="${esc(n.instance_path)}"`;

    function actionsHtml(n) {
        if (isBlocked(n)) {
            return `<button type="button" class="btn decide-btn" data-tone="accent" data-instance="${esc(n.instance_path)}" data-subtask="${esc(n.id)}">Decide</button><a class="notif-open" href="${deepLink(n)}" target="_blank" rel="noopener" ${openPayload(n)}>open ↗</a>`;
        }
        const mark = n.read ? '' : `
            <button class="mark-read-btn" ${openPayload(n)}>mark read</button>`;
        return `<a class="notif-open" href="${deepLink(n)}" target="_blank" rel="noopener" ${openPayload(n)}>open ↗</a>${mark}`;
    }

    // The clamp bites when chars fill ~3 wrapped lines OR extra newlines overflow 3 rendered lines — both need the "show more" out.
    function isLongPrompt(p) {
        return p.length > PROMPT_THRESHOLD || p.split('\n').length > PROMPT_CLAMP_LINES;
    }

    // The clamp is CSS-only — the full text always ships in the markup; clamp math stays on the raw string (highlighted HTML is longer than the text it wraps).
    function promptHtml(n) {
        if (!n.prompt) return '';
        const tokens = queryTokens(query);
        if (expanded.has(expandKey(n))) return `<div class="notif-prompt expanded">${hl(n.prompt, tokens)}</div>`;
        if (!isLongPrompt(n.prompt)) return `<div class="notif-prompt">${hl(n.prompt, tokens)}</div>`;
        if (hitBelowFold(n.prompt, tokens))
            return `<div class="notif-prompt expanded">${hl(n.prompt, tokens)}</div>`;
        return `<div class="notif-prompt truncated" title="${esc(n.prompt)}">${hl(n.prompt, tokens)}</div>
            <button class="notif-more" data-key="${esc(expandKey(n))}" ${openPayload(n)}>show more</button>`;
    }

    /** @param {never} paint @returns {never} */
    function unhandledIconPaint(paint) { throw new Error(`icon: unhandled icon paint — ${JSON.stringify(paint)}`); }

    /** @param {IconPaint} paint @param {number} strokeWidth @returns {string} */
    function iconPaintAttrs(paint, strokeWidth) {
        console.assert(Number.isFinite(strokeWidth) && strokeWidth > 0, `iconPaintAttrs: strokeWidth must be positive, got ${strokeWidth}`);
        switch (paint) {
            case ICON_PAINT.FILLED: return ' fill="currentColor"';
            case ICON_PAINT.STROKED: return ` fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`;
        }
        return unhandledIconPaint(paint);
    }

    /** @param {string} body @param {IconPaint} paint @param {number | null} size @param {number} strokeWidth @returns {string} */
    function iconSvg(body, paint, size, strokeWidth) {
        console.assert(typeof body === 'string' && body.length > 0, 'iconSvg: expects non-empty SVG body');
        console.assert(size === null || (Number.isFinite(size) && size > 0), `iconSvg: size must be null or positive, got ${size}`);
        const dims = size === null ? '' : ` width="${size}" height="${size}"`;
        return `<svg viewBox="${ICON_VIEWBOX}"${dims}${iconPaintAttrs(paint, strokeWidth)} aria-hidden="true">${body}</svg>`;
    }

    /** @param {string} body @param {IconPaint} [paint=ICON_PAINT.STROKED] */
    function kindIcons(body, paint = ICON_PAINT.STROKED) {
        return {
            icon: iconSvg(body, paint, ROW_ICON_PX, ROW_STROKE_W),
            emptyIcon: iconSvg(body, paint, null, PLACEHOLDER_STROKE_W),
        };
    }

    /** @param {object} n @param {string} field @returns {string} — the wire contract guarantees this field per row; anything else is a contract break */
    function requiredField(n, field) {
        console.assert(n !== null && typeof n === 'object', 'requiredField: expects a row object');
        const value = /** @type {Record<string, unknown>} */ (n)[field];
        if (typeof value !== 'string' || value.length === 0) {
            throw new Error(`deepLink: the row is missing ${field} — the wire contract guarantees it for this kind`);
        }
        return value;
    }

    /** @param {Record<string, string>} parts @returns {string} — one writer for every deep link's query: the kinds differ only in which keys they carry */
    const linkQuery = parts => {
        console.assert(parts !== null && typeof parts === 'object' && Object.values(parts).every(v => typeof v === 'string' && v.length > 0),
            'linkQuery: expects a non-empty-string parts object');
        return Object.entries(parts).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
    };

    // the wire's closed kind set — one table feeds label, icon, status word and deep link; an unknown kind renders as a node run.
    // workflow → workflow-log.html?session=<uuid> · session_run → +&run=<run id> (the follow-up thread) · node_run → graph.html?node=<id>&run=<run id> — n.id IS the run id (NotificationHandler refId = graph_run_log id).
    // idea_done → /ideas.html?instance=<path> (n.id = the idea id; the finished shelf on the queue page)
    const KINDS = Object.freeze({
        workflow: {
            label: 'workflow',
            filterLabel: 'Workflows',
            noun: 'workflow',
            okWord: OK_WORD.SUCCEEDED,
            ...kindIcons('<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>', ICON_PAINT.STROKED),
            link: n => `/workflow-log.html?${linkQuery({ instance: requiredField(n, 'instance_path'), session: requiredField(n, 'session') })}`
        },
        session_run: {
            label: 'follow-up',
            filterLabel: 'Workflows: follow-ups',
            noun: 'follow-up',
            okWord: OK_WORD.SUCCEEDED,
            ...kindIcons('<path d="M21 11.5a8.38 8.38 0 0 1-9 8.4 8.5 8.5 0 0 1-3.4-.7L3 21l1.8-5.6a8.38 8.38 0 0 1-.8-3.9 8.5 8.5 0 0 1 8.5-8.5 8.38 8.38 0 0 1 8.5 8.5z"/>', ICON_PAINT.STROKED),
            link: n => `/workflow-log.html?${linkQuery({ instance: requiredField(n, 'instance_path'), session: requiredField(n, 'session'), run: requiredField(n, 'id') })}`
        },
        node_run: {
            label: 'node run',
            filterLabel: 'Graphs',
            noun: 'graph',
            okWord: OK_WORD.SUCCEEDED,
            ...kindIcons('<circle cx="12" cy="12" r="5"/>', ICON_PAINT.FILLED),
            link: n => `/graph.html?${linkQuery({ instance: requiredField(n, 'instance_path'), node: requiredField(n, 'node_id'), run: requiredField(n, 'id') })}`
        },
        idea_done: {
            label: 'idea',
            filterLabel: 'Ideas',
            noun: 'idea',
            okWord: OK_WORD.FINISHED,
            // TODO(frontend): n.id is "<idea id>@<done_at unix ms>" (one receipt per RETIREMENT, so a re-done idea
            // re-dings). When this link grows the planned &idea=<id> deep link, split on '@' and take [0] — the
            // bare idea id. Today the row links by instance only, so nothing here depends on the id's shape.
            ...kindIcons('<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z"/>', ICON_PAINT.STROKED),
            link: n => `/ideas.html?${linkQuery({ instance: requiredField(n, 'instance_path') })}`
        },
        idea_blocked: {
            label: 'decision',
            filterLabel: 'Needs decision',
            noun: 'decision',
            okWord: 'needs decision',
            ...kindIcons('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 1.5-2.5 1.8-2.5 3.5"/><line x1="12" y1="17" x2="12" y2="17.01"/>', ICON_PAINT.STROKED),
            link: n => `/ideas.html?${linkQuery({ instance: requiredField(n, 'instance_path') })}`
        }
    });
    /** @typedef {keyof typeof KINDS} Kind */
    /** @typedef {{ label: string, filterLabel: string, noun: string, okWord: string, icon: string, emptyIcon: string, link: (n: any) => string }} KindMeta */
    /** @typedef {{ kind: string }} KindedRow */
    /** @typedef {{ kind: typeof SCOPE.NONE } | { kind: typeof SCOPE.TYPE, type: Kind } | { kind: typeof SCOPE.QUERY, q: string, tokens: string[] } | { kind: typeof SCOPE.BOTH, type: Kind, q: string, tokens: string[] }} FilterScope */
    /** @typedef {Exclude<FilterScope, { kind: typeof SCOPE.NONE }>} ActiveFilterScope */
    /** @typedef {{ kind: typeof NO_MATCH.TYPE_ONLY, type: Kind } | { kind: typeof NO_MATCH.QUERY_ONLY, q: string } | { kind: typeof NO_MATCH.ELSEWHERE, type: Kind, q: string, otherCount: number } | { kind: typeof NO_MATCH.NOWHERE, type: Kind, q: string }} NoMatchState */
    const KIND = Object.freeze({
        WORKFLOW: 'workflow',
        SESSION_RUN: 'session_run',
        NODE_RUN: 'node_run',
        IDEA_DONE: 'idea_done',
        IDEA_BLOCKED: 'idea_blocked',
    });
    const DEFAULT_KIND = KIND.NODE_RUN;
    /** @param {unknown} raw @returns {raw is Kind} */
    function isKind(raw) { return typeof raw === 'string' && Object.hasOwn(KINDS, raw); }
    /** @param {unknown} raw @returns {raw is TypeFilter} */
    function isTypeFilter(raw) { return raw === ALL_TYPES || isKind(raw); }
    /** @returns {Kind[]} */
    function allKinds() {
        const kinds = /** @type {Kind[]} */ (Object.keys(KINDS));
        console.assert(kinds.length > 0, 'allKinds: KINDS table must be non-empty');
        return kinds;
    }
    console.assert(Object.values(KIND).length === allKinds().length && Object.values(KIND).every(isKind),
        'KIND: enum values must match KINDS table 1-to-1');
    console.assert(allKinds().every(k => KINDS[k].label.length > 0 && KINDS[k].filterLabel.length > 0 && KINDS[k].noun.length > 0 && KINDS[k].okWord.length > 0 && KINDS[k].icon.length > 0 && KINDS[k].emptyIcon.length > 0),
        'KINDS: every kind must declare non-empty label, filterLabel, noun, okWord, icon, and emptyIcon');
    /** @param {never} kind @returns {never} */
    function unhandledKind(kind) { throw new Error(`kind: unhandled notification kind — ${JSON.stringify(kind)}`); }
    /** @param {never} type @returns {never} */
    function unhandledTypeFilter(type) { throw new Error(`type: unhandled type filter — ${JSON.stringify(type)}`); }
    /** @param {never} scope @returns {never} */
    function unhandledFilter(scope) { throw new Error(`filter: unhandled filter scope — ${JSON.stringify(scope)}`); }
    /** @param {never} transition @returns {never} */
    function unhandledTransition(transition) { throw new Error(`filter: unhandled list transition — ${JSON.stringify(transition)}`); }
    /** @param {unknown} raw @returns {TypeFilter} */
    function normalizeType(raw) { return isKind(raw) ? raw : ALL_TYPES; }
    /** @param {TypeFilter} type @param {string} caller */
    function assertTypeValue(type, caller) {
        console.assert(typeof caller === 'string' && caller.length > 0, 'assertTypeValue: expects non-empty caller label');
        if (!isTypeFilter(type)) throw new Error(`${caller}: expected a closed Kind or "", read ${JSON.stringify(type)}`);
    }
    /** @param {TypeFilter} type @returns {Kind | null} */
    function typeUrlParam(type) {
        switch (type) {
            case ALL_TYPES: return null;
            case KIND.WORKFLOW: case KIND.SESSION_RUN: case KIND.NODE_RUN: case KIND.IDEA_DONE: case KIND.IDEA_BLOCKED: return type;
        }
        return unhandledTypeFilter(type);
    }
    /** @param {KindedRow} n @returns {Kind} */
    function kindKey(n) {
        console.assert(n !== null && typeof n === 'object', 'kindKey: expects a notification row object');
        const key = isKind(n.kind) ? n.kind : DEFAULT_KIND;
        console.assert(isKind(key), 'kindKey: resolved key must belong to closed KINDS');
        return key;
    }
    /** @param {Kind} kind @returns {KindMeta} */
    function kindEntry(kind) {
        switch (kind) {
            case KIND.WORKFLOW: return KINDS.workflow;
            case KIND.SESSION_RUN: return KINDS.session_run;
            case KIND.NODE_RUN: return KINDS.node_run;
            case KIND.IDEA_DONE: return KINDS.idea_done;
            case KIND.IDEA_BLOCKED: return KINDS.idea_blocked;
        }
        return unhandledKind(kind);
    }
    /** @param {Kind} kind @returns {string} */
    function typeLabel(kind) { return kindEntry(kind).filterLabel; }
    /** @param {Kind} kind @returns {string} */
    function typeNoun(kind) { return kindEntry(kind).noun; }
    /** @param {string[]} tokens @param {TypeFilter} type @returns {FilterScope} */
    function filterScope(tokens, type) {
        console.assert(Array.isArray(tokens) && tokens.every(t => typeof t === 'string' && t.length > 0), 'filterScope: expects array of non-empty tokens');
        const kind = typeUrlParam(type);
        const q = tokens.join(' ');
        if (q.length > 0 && kind !== null) return { kind: SCOPE.BOTH, type: kind, q, tokens };
        if (kind !== null) return { kind: SCOPE.TYPE, type: kind };
        if (q.length > 0) return { kind: SCOPE.QUERY, q, tokens };
        return { kind: SCOPE.NONE };
    }
    /** @param {KindedRow} n @param {TypeFilter} type @returns {boolean} */
    function matchesType(n, type) {
        console.assert(n !== null && typeof n === 'object', 'matchesType: expects a notification row object');
        switch (type) {
            case ALL_TYPES: return true;
            case KIND.WORKFLOW: case KIND.SESSION_RUN: case KIND.NODE_RUN: case KIND.IDEA_DONE: case KIND.IDEA_BLOCKED: return kindKey(n) === type;
        }
        return unhandledTypeFilter(type);
    }
    /** @param {string[]} tokens @param {TypeFilter} type @returns {boolean} */
    function isFilterActive(tokens, type) {
        const scope = filterScope(tokens, type);
        switch (scope.kind) {
            case SCOPE.NONE: return false;
            case SCOPE.TYPE: case SCOPE.QUERY: case SCOPE.BOTH: return true;
        }
        return unhandledFilter(scope);
    }
    /** @param {KindedRow[]} list @param {FilterScope} scope @returns {KindedRow[]} */
    function filterByScope(list, scope) {
        switch (scope.kind) {
            case SCOPE.NONE: return list;
            case SCOPE.TYPE: return list.filter(n => matchesType(n, scope.type));
            case SCOPE.QUERY: return list.filter(n => matches(n, scope.tokens));
            case SCOPE.BOTH: return list.filter(n => matchesType(n, scope.type) && matches(n, scope.tokens));
        }
        return unhandledFilter(scope);
    }
    /** @param {KindedRow[]} list @param {string[]} tokens @param {TypeFilter} type @returns {KindedRow[]} */
    function visibleItems(list, tokens, type) {
        console.assert(Array.isArray(list) && Array.isArray(tokens), 'visibleItems: expects list and token arrays');
        const out = filterByScope(list, filterScope(tokens, type));
        console.assert(out.length <= list.length, 'visibleItems: filtered subset cannot exceed source list');
        return out;
    }
    /** @param {KindedRow} n @returns {KindMeta} */
    const kindOf = n => kindEntry(kindKey(n));
    const kindLabel = n => kindOf(n).label;
    const kindIcon = n => kindOf(n).icon;
    const deepLink = n => kindOf(n).link(n);

    function shortPath(p) {
        if (typeof p !== 'string' || p.trim().length === 0) {
            throw new Error(`shortPath: expects a non-empty instance path, read ${JSON.stringify(p)}`);
        }
        const base = p.split('/').filter(Boolean).pop();
        if (base === undefined) {
            throw new Error(`shortPath: the path names no directory — read ${JSON.stringify(p)}`);
        }
        return `…/${base}`;
    }

    const scopeLabel = p => {
        console.assert(p === null || typeof p === 'string', 'scopeLabel: expects the instance param — a string or null');
        if (p === null || p === '') return '';
        return shortPath(p);
    };

    function renderScope() {
        const strip = sanityKit.mustFind(document, SCOPE_SELECTOR, SCOPE_LABEL);
        const text = sanityKit.mustFind(strip, SCOPE_TEXT_SELECTOR, SCOPE_TEXT_LABEL);
        const label = scopeLabel(instanceParam);
        text.textContent = label;
        if (instanceParam === null || instanceParam === '') strip.removeAttribute('title');
        else strip.title = instanceParam;
        strip.hidden = !label;
    }

    /** @param {ParentNode} root @param {string} selector @returns {HTMLElement[]} */
    function htmlMatches(root, selector) {
        console.assert(root !== null && typeof selector === 'string' && selector.length > 0, 'htmlMatches: expects root and non-empty selector');
        return [...root.querySelectorAll(selector)].map(el => {
            if (el instanceof HTMLElement) return el;
            throw new Error(`notifications: expected HTMLElement for ${selector}, read <${el.tagName}>`);
        });
    }

    /** @param {HTMLElement} root */
    function bindPlaceholderActions(root) {
        console.assert(root instanceof HTMLElement, 'bindPlaceholderActions: expects root HTMLElement');
        root.querySelectorAll(`.${FILTER_CLEAR_CLASS}`).forEach(btn => btn.addEventListener('click', clearFilter));
        root.querySelectorAll(`.${FILTER_SHOW_ALL_CLASS}`).forEach(btn => btn.addEventListener('click', showInAll));
    }

    /** @param {HTMLElement} btn */
    function onShowMoreClick(btn) {
        console.assert(btn instanceof HTMLElement, 'onShowMoreClick: expects an HTMLElement');
        expandPrompt(btn); // first — markRead's render() rebuilds the row this button lives in
        markIfUnread(btn.dataset); // a shown ask is a seen ask
    }

    /** @returns {HTMLElement} */
    function markAllBtn() { return sanityKit.mustFind(document, MARK_ALL_SELECTOR, MARK_ALL_LABEL); }

    function bindRows() {
        const root = listSeat();
        htmlMatches(root, MARK_READ_BTN_SELECTOR).forEach(btn => btn.addEventListener('click', () => markRead(btn.dataset)));
        htmlMatches(root, OPEN_LINK_SELECTOR).forEach(a => { if (a.dataset.kind !== KIND.IDEA_BLOCKED) bindOpenMarksRead(a); });
        htmlMatches(root, NOTIF_MORE_SELECTOR).forEach(btn => btn.addEventListener('click', () => onShowMoreClick(btn)));
        htmlMatches(root, '.decide-btn').forEach(btn => btn.addEventListener('click', () => {
            if (btn.dataset.instance === undefined || btn.dataset.subtask === undefined) {
                throw new Error('notifications: Decide button carries no data-instance / data-subtask — actionsHtml sets both');
            }
            promptKit.open({ instance: btn.dataset.instance, subtaskId: btn.dataset.subtask, onDecided: load });
        }));
        bindPlaceholderActions(root);
        markAllBtn().onclick = markAllRead;
    }

    // Every consuming gesture doubles as the read receipt. One tap: open + seen.
    // BIND, never fire — bindRows runs on every render (load, poll, filter); a bare markRead would mark the whole list read on page load.
    function bindOpenMarksRead(a) {
        a.addEventListener('click', () => markIfUnread(a.dataset));
    }

    // Shared guard for the implicit receipts (open chip, title link, "show more"): locate the row, fire the POST only while it is still unread.
    function markIfUnread(ds) {
        if (ds.kind === KIND.IDEA_BLOCKED) return;
        const n = items.find(x => x.id === ds.ref && x.instance_path === ds.inst);
        if (n && !n.read) markRead(ds);
    }

    // One-way reveal: remember the key (so the next poll re-render keeps it open), un-clamp, drop the button — no collapse; "open ↗" owns full fidelity.
    function expandPrompt(btn) {
        const promptEl = btn.previousElementSibling;
        if (!(promptEl instanceof HTMLElement)) throw new Error('expandPrompt: .notif-more must directly follow .notif-prompt');
        expanded.add(btn.dataset.key);
        promptEl.classList.remove('truncated');
        promptEl.classList.add('expanded');
        btn.remove();
    }

    /** @param {{ kind: string, ref: string, inst: string }} ds @returns {string} */
    const readUrl = ds => {
        console.assert(ds !== null && typeof ds === 'object' && typeof ds.kind === 'string' && ds.kind.length > 0 && typeof ds.ref === 'string' && ds.ref.length > 0 && typeof ds.inst === 'string' && ds.inst.length > 0,
            'readUrl: expects non-empty kind, ref and inst');
        return `${instBase(ds.inst)}/${encodeURIComponent(ds.kind)}/${encodeURIComponent(ds.ref)}/read`;
    };

    /** @param {{ read?: boolean } | undefined} n @returns {(e: unknown) => void} */
    const markReadFailed = n => e => {
        if (n) n.read = false;
        render();
        alert(`Failed to mark read: ${messageOf(e)}`);
    };

    // Optimistic flip + sendBeacon — the tap that opens a deep link backgrounds this page, and a suspended page kills an in-flight fetch (fetch fallback reverts + alerts; the 30s poll reconciles a dead beacon).
    // the seat is never decremented by hand: a confirmed ack re-reads the fleet, the beacon cannot confirm, so there the count settles on the next poll
    // let, not a function declaration: the ISOLATED_RUN suite stubs and restores this binding.
    let markRead = function markRead(ds) {
        if (ds.kind === KIND.IDEA_BLOCKED) return;
        const n = items.find(x => x.id === ds.ref && x.instance_path === ds.inst);
        if (n) n.read = true;
        render();
        if (navigator.sendBeacon && navigator.sendBeacon(readUrl(ds))) return;
        fetchJson(readUrl(ds), { method: 'POST' })
            .then(refreshRunning)
            .catch(markReadFailed(n));
    };

    async function markAllRead() {
        const targets = [...new Set(items.filter(n => !n.read).map(n => n.instance_path))];
        try {
            await Promise.all(
                targets.map(inst => fetchJson(`${instBase(inst)}/read-all`, { method: 'POST' }))
            );
            items.forEach(n => { if (n.kind !== KIND.IDEA_BLOCKED) n.read = true; });
            render();
            void refreshRunning();
        } catch (e) {
            alert(`Failed to mark all read: ${messageOf(e)}`);
        }
    }

    // ── filter wiring ──
    const EXT_ROW = '#ntf-ext';
    const EXT_TOGGLE = '#search-toggle';
    const EXT_EVENT = 'openloop:hdr-ext';

    /** @returns {HTMLElement} */
    function extRow() { return sanityKit.mustFind(document, EXT_ROW, 'extension row'); }

    /** @returns {HTMLElement} */
    function extSeat() { return sanityKit.mustFind(document, EXT_TOGGLE, 'extension toggle'); }

    /** @param {Event} event */
    function onExtToggle(event) {
        const open = /** @type {{ open?: unknown }} */ (/** @type {CustomEvent} */ (event).detail)?.open;
        if (typeof open !== 'boolean') {
            throw new Error('row: the kit must answer one boolean pose — the extension row contract');
        }
        if (open) scheduleOpenSideFocus();
        else clearQuery();
    }

    /** @returns {void} */
    function scheduleOpenSideFocus() {
        const mode = sanityKit.mode();
        switch (mode) {
            case DESKTOP: return filterInput().focus();
            case PHONE: return deferPhoneOpenFocus(extRow());
        }
        return unhandledMode(mode);
    }

    const VISIBILITY_VISIBLE = 'visible';
    const SETTLED_OPACITY = 1;
    const SETTLE_WATCH_MAX_FRAMES = 120;

    /** @param {{ visibility: string, opacity: number }} pose @returns {boolean} */
    function isSettledPose({ visibility, opacity }) {
        console.assert(visibility !== null && typeof visibility === 'string' && Number.isFinite(opacity),
            'isSettledPose: expects { visibility: string, opacity: number }');
        return visibility === VISIBILITY_VISIBLE && opacity === SETTLED_OPACITY;
    }

    /** @param {HTMLElement} row @returns {boolean} */
    function sheetSettled(row) {
        console.assert(row instanceof HTMLElement, 'sheetSettled: expects an HTMLElement row');
        const pose = getComputedStyle(row);
        return isSettledPose({ visibility: pose.visibility, opacity: parseFloat(pose.opacity) });
    }

    /** @param {HTMLElement} row @param {number} [framesElapsed=0] */
    function deferPhoneOpenFocus(row, framesElapsed = 0) {
        console.assert(row instanceof HTMLElement && Number.isInteger(framesElapsed) && framesElapsed >= 0,
            'deferPhoneOpenFocus: expects an HTMLElement row and a non-negative integer frame count');
        if (!row.isConnected || !headerKit.isOpen(row)) return;
        if (!sheetSettled(row)) {
            if (framesElapsed >= SETTLE_WATCH_MAX_FRAMES) {
                console.assert(false, `sheet: the sheet never settled within ${SETTLE_WATCH_MAX_FRAMES} frames — the phone handoff must not spin rAF forever`);
                return;
            }
            requestAnimationFrame(() => deferPhoneOpenFocus(row, framesElapsed + 1));
            return;
        }
        requestAnimationFrame(() => focusPhoneInput(row));
    }

    /** @param {HTMLElement} row */
    function focusPhoneInput(row) {
        if (!headerKit.isOpen(row)) return; // closed inside the frame — no focus, no select, no re-assertion
        const mode = sanityKit.mode();
        switch (mode) {
            case DESKTOP: return; // the docked pose kept its immediate sync focus — this callback is the phone's alone
            case PHONE: return focusGuardedInput();
        }
        return unhandledMode(mode);
    }

    /** @returns {void} */
    function focusGuardedInput() {
        const input = filterInput();
        if (input.disabled) return; // an empty deck disables the field — focusing it would be a silent no-op
        input.focus();
        input.select(); // the reader's first keystroke replaces a stale query, not a caret over it
    }

    function openRow() { headerKit.setOpen(extRow(), true); }
    function closeRow() { headerKit.setOpen(extRow(), false); }

    extRow().addEventListener(EXT_EVENT, onExtToggle);

    // MARK: type bar
    const LIST_SELECTOR = '#list';
    const LIST_CHECK = 'the list';
    const TYPE_BAR = Object.freeze({
        SELECTOR: '#type-bar',
        CHECK: 'type bar',
        BTN_SELECTOR: '.ntf-type-btn',
        BTN_CHECK: 'type btn',
        DATA_ATTR: 'data-type',
        ARIA_PRESSED: 'aria-pressed',
        ARIA_TRUE: 'true',
        EXPECTED_PRESSED: 1,
    });
    let typeBarBound = false;

    /** @returns {HTMLElement} */
    function listSeat() {
        const seat = sanityKit.mustFind(document, LIST_SELECTOR, LIST_CHECK);
        console.assert(seat.isConnected, `listSeat: ${LIST_SELECTOR} must be connected to the document`);
        return seat;
    }

    /** @returns {HTMLElement} */
    function typeBar() {
        const bar = sanityKit.mustFind(document, TYPE_BAR.SELECTOR, TYPE_BAR.CHECK);
        console.assert(bar.isConnected, `typeBar: ${TYPE_BAR.SELECTOR} must be connected to the document`);
        return bar;
    }

    /** @param {Element} el @param {string} what @returns {HTMLButtonElement} — every type-bar seat is a <button>; anything else is a markup break, not a skin */
    function seatButton(el, what) {
        if (el instanceof HTMLButtonElement) return el;
        throw new Error(`${what}: expected <button>, read <${el.tagName}>`);
    }

    /** @returns {HTMLButtonElement[]} */
    function typeButtons() {
        const nodes = [...typeBar().querySelectorAll(TYPE_BAR.BTN_SELECTOR)];
        if (nodes.length === 0) throw new Error(`type bar: no ${TYPE_BAR.BTN_SELECTOR} seats found`);
        return nodes.map(el => seatButton(el, 'type bar'));
    }

    /** @param {HTMLElement} btn @returns {boolean} */
    function isSeatPressed(btn) { return btn.getAttribute(TYPE_BAR.ARIA_PRESSED) === TYPE_BAR.ARIA_TRUE; }

    /** @param {HTMLButtonElement} btn @returns {TypeFilter} */
    function seatType(btn) {
        console.assert(btn instanceof HTMLButtonElement, 'seatType: expects an HTMLButtonElement');
        const raw = btn.dataset.type;
        if (raw === undefined) throw new Error(`type bar: seat is missing ${TYPE_BAR.DATA_ATTR} — every ${TYPE_BAR.BTN_SELECTOR} names its kind or ""`);
        if (isTypeFilter(raw)) return raw;
        throw new Error(`type bar: unknown ${TYPE_BAR.DATA_ATTR} "${raw}" — must be a closed Kind or ""`);
    }

    /** @param {TypeFilter} type @returns {HTMLButtonElement} */
    function typeBtn(type) {
        assertTypeValue(type, 'typeBtn');
        const btn = seatButton(sanityKit.mustFind(typeBar(), `${TYPE_BAR.BTN_SELECTOR}[${TYPE_BAR.DATA_ATTR}="${type}"]`, TYPE_BAR.BTN_CHECK), 'type btn');
        console.assert(btn.isConnected, 'typeBtn: button must be connected to the document');
        return btn;
    }

    // MARK: per-seat count
    const TYPE_COUNT_CLASS = 'ntf-type-count';
    const COUNT_IN_CLASS = 'ntf-type-count-in';
    const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
    const UNREAD_ATTR = 'data-unread';

    /** @param {number} count @returns {string} */
    function countText(count) {
        console.assert(Number.isInteger(count) && count > 0, `countText: expects a positive integer count, got ${count}`);
        return ` (${count})`;
    }

    /** @param {HTMLButtonElement} btn @returns {HTMLElement | null} */
    function countSpan(btn) {
        console.assert(btn instanceof HTMLButtonElement, 'countSpan: expects an HTMLButtonElement');
        return btn.querySelector(`.${TYPE_COUNT_CLASS}`);
    }

    /** @param {TypeFilter} type @returns {number} */
    function unreadCountFor(type) {
        console.assert(isTypeFilter(type), 'unreadCountFor: expects a TypeFilter');
        return items.filter(n => !n.read && matchesType(n, type)).length;
    }

    /** @param {TypeFilter} type @param {number} count @returns {string} */
    function seatTooltip(type, count) {
        console.assert(isTypeFilter(type) && Number.isInteger(count) && count > 0,
            'seatTooltip: expects a TypeFilter and a positive count');
        const noun = type === ALL_TYPES ? 'notification' : kindEntry(type).noun;
        return `${count} unread ${plural(count, noun, `${noun}s`)}`;
    }

    /** @param {HTMLElement} span */
    function popTypeCount(span) {
        console.assert(span instanceof HTMLElement, 'popTypeCount: expects an HTMLElement');
        if (window.matchMedia(REDUCED_MOTION_QUERY).matches) return;
        span.classList.remove(COUNT_IN_CLASS);
        void span.offsetWidth;
        span.classList.add(COUNT_IN_CLASS);
        span.addEventListener('animationend', () => span.classList.remove(COUNT_IN_CLASS), { once: true });
    }

    /** @param {HTMLButtonElement} btn @param {Element | null} stray */
    function clearMountedCount(btn, stray) {
        console.assert(btn instanceof HTMLButtonElement, 'clearMountedCount: expects an HTMLButtonElement');
        console.assert(stray === null || stray instanceof Element, 'clearMountedCount: expects an Element or null');
        if (stray) stray.remove();
        btn.removeAttribute('title');
    }

    /** @param {HTMLButtonElement} btn @param {number} count */
    function mountCountSpan(btn, count) {
        console.assert(btn instanceof HTMLButtonElement && Number.isInteger(count) && count > 0,
            'mountCountSpan: expects an HTMLButtonElement and a positive count');
        const span = document.createElement('span');
        span.className = TYPE_COUNT_CLASS;
        span.textContent = countText(count);
        btn.appendChild(span);
        popTypeCount(span);
    }

    /** @param {HTMLButtonElement} btn @param {TypeFilter} type @param {number} count */
    function setSeatTitle(btn, type, count) {
        console.assert(btn instanceof HTMLButtonElement && isTypeFilter(type) && Number.isInteger(count) && count > 0,
            'setSeatTitle: expects button, TypeFilter and positive count');
        const want = seatTooltip(type, count);
        if (btn.getAttribute('title') !== want) btn.setAttribute('title', want);
    }

    /** @param {HTMLButtonElement} btn @param {number} count */
    function syncCountSpan(btn, count) {
        console.assert(btn instanceof HTMLButtonElement && Number.isInteger(count) && count > 0,
            'syncCountSpan: expects button and positive count');
        const text = countText(count);
        const existing = countSpan(btn);
        if (existing === null) return mountCountSpan(btn, count);
        if (existing.textContent === text) return;
        existing.textContent = text;
        popTypeCount(existing);
    }

    /** @param {HTMLButtonElement} btn @param {boolean} unread */
    function syncUnreadAttr(btn, unread) {
        console.assert(btn instanceof HTMLButtonElement && typeof unread === 'boolean',
            'syncUnreadAttr: expects button and boolean unread');
        btn.toggleAttribute(UNREAD_ATTR, unread);
    }

    /** @param {HTMLButtonElement} btn @param {TypeFilter} type */
    function syncTypeCount(btn, type) {
        console.assert(btn instanceof HTMLButtonElement && isTypeFilter(type), 'syncTypeCount: expects button and TypeFilter');
        const count = unreadCountFor(type);
        syncUnreadAttr(btn, count > 0);
        if (count === 0) return clearMountedCount(btn, countSpan(btn));
        setSeatTitle(btn, type, count);
        syncCountSpan(btn, count);
    }

    /** @param {HTMLButtonElement} btn @param {boolean} disabled @param {TypeFilter} type */
    function syncTypeSeat(btn, disabled, type) {
        console.assert(btn instanceof HTMLButtonElement && typeof disabled === 'boolean' && isTypeFilter(type),
            'syncTypeSeat: expects button, boolean disabled and TypeFilter');
        btn.setAttribute(TYPE_BAR.ARIA_PRESSED, String(type === selectedType));
        btn.disabled = disabled;
    }

    /** @param {HTMLButtonElement} btn @param {boolean} disabled */
    function syncSeat(btn, disabled) {
        console.assert(btn instanceof HTMLButtonElement && typeof disabled === 'boolean', 'syncSeat: expects button and boolean disabled');
        const type = seatType(btn);
        syncTypeSeat(btn, disabled, type);
        syncTypeCount(btn, type);
    }

    /** @param {HTMLButtonElement[]} btns */
    function assertOneSeatPressed(btns) {
        console.assert(Array.isArray(btns) && btns.length > 0 && btns.every(b => b instanceof HTMLButtonElement),
            'assertOneSeatPressed: expects non-empty buttons array');
        const pressed = btns.filter(isSeatPressed).length;
        console.assert(pressed === TYPE_BAR.EXPECTED_PRESSED,
            `syncTypeBar: expected ${TYPE_BAR.EXPECTED_PRESSED} pressed seat, got ${pressed}`);
    }

    function syncTypeBar() {
        assertTypeValue(selectedType, 'syncTypeBar');
        const btns = typeButtons();
        const disabled = items.length === 0 && selectedType === ALL_TYPES;
        for (const btn of btns) syncSeat(btn, disabled);
        assertOneSeatPressed(btns);
    }

    /** @param {MouseEvent} e */
    function onTypeBarClick(e) {
        console.assert(e instanceof Event, 'onTypeBarClick: expects a DOM Event');
        const hit = e.target instanceof Element ? e.target.closest(TYPE_BAR.BTN_SELECTOR) : null;
        if (hit === null) return;
        const btn = seatButton(hit, 'type bar');
        if (btn.disabled) return;
        applyType(seatType(btn));
    }

    function bindTypeBar() {
        if (typeBarBound) throw new Error('bindTypeBar: must bind exactly once');
        typeBarBound = true;
        typeBar().addEventListener('click', onTypeBarClick);
        syncTypeBar();
    }

    bindTypeBar();

    // FETCH_LIMIT owns the cap — the tooltip must never hardcode it
    const FILTER_TOOLTIP = `Searches loaded notifications — newest ${FETCH_LIMIT} per instance.
Multiple words: every word must match somewhere.
Press / to focus · Esc to clear`;

    function bindFilter() {
        const input = filterInput();
        input.title = FILTER_TOOLTIP;
        input.addEventListener('input', () => { applyQuery(input.value); trimFilter(input); });
        input.addEventListener('keydown', onFilterKey);
        filterXBtn().addEventListener('click', onFilterXClick);
        sanityKit.mustFind(document, FILTER_STATUS_SELECTOR, FILTER_STATUS_LABEL).addEventListener('click', onStatusClick);
        document.addEventListener('keydown', onGlobalKey);
        window.addEventListener('popstate', syncFilterFromUrl);
    }

    /** @param {MouseEvent} e */
    function onStatusClick(e) {
        console.assert(e instanceof Event, 'onStatusClick: expects a DOM Event');
        if (e.target instanceof Element && e.target.closest(`.${FILTER_CLEAR_CLASS}`) !== null) clearFilter();
    }

    /** @param {boolean} wasActive @param {boolean} isActive @param {ListTransition} transition @returns {boolean} */
    function shouldFadeOnClear(wasActive, isActive, transition) {
        console.assert(typeof wasActive === 'boolean' && typeof isActive === 'boolean', 'shouldFadeOnClear: expects boolean activity flags');
        switch (transition) {
            case TRANSITION.FADE_ON_CLEAR: return wasActive && !isActive;
            case TRANSITION.INSTANT: return false;
        }
        return unhandledTransition(transition);
    }

    /** @param {{ wasActive: boolean, isActive: boolean, transition: ListTransition }} change */
    function commitFilterTransition({ wasActive, isActive, transition }) {
        console.assert(typeof wasActive === 'boolean' && typeof isActive === 'boolean', 'commitFilterTransition: expects boolean activity flags');
        writeFilterState(query, selectedType);
        if (!wasActive && isActive) scrollTop();
        listSeat().classList.toggle(LIST_FADE_CLASS, shouldFadeOnClear(wasActive, isActive, transition));
        render();
    }

    /** @param {string} q */
    function applyQuery(q) {
        console.assert(typeof q === 'string', 'applyQuery: raw input string — "" is filter off');
        if (q === query) return;
        const wasActive = isFilterActive(queryTokens(query), selectedType);
        query = q;
        commitFilterTransition({ wasActive, isActive: isFilterActive(queryTokens(q), selectedType), transition: TRANSITION.FADE_ON_CLEAR });
    }

    /** @param {TypeFilter} next */
    function applyType(next) {
        assertTypeValue(next, 'applyType');
        if (next === selectedType) return;
        const tokens = queryTokens(query);
        const wasActive = isFilterActive(tokens, selectedType);
        adoptType(next);
        commitFilterTransition({ wasActive, isActive: isFilterActive(tokens, next), transition: TRANSITION.INSTANT });
    }

    function trimFilter(input) {
        const wrap = input.closest('.filter-wrap');
        if (!(wrap instanceof HTMLElement)) {
            throw new Error('filter: the input is detached from .filter-wrap — the deck owns the wrap');
        }
        wrap.classList.toggle('armed', input.value !== '');
    }

    /** @returns {HTMLElement} */
    function filterXBtn() { return sanityKit.mustFind(extRow(), FILTER_X_SELECTOR, FILTER_X_LABEL); }

    function resetFilterInput() {
        const input = filterInput();
        const x = filterXBtn();
        input.value = '';
        trimFilter(input);
        if (document.activeElement === x) x.blur();
        console.assert(input.value === '', 'resetFilterInput: input must be empty after reset');
    }

    /** @returns {boolean} */
    function canFocusFilterInput() {
        const mode = sanityKit.mode();
        switch (mode) {
            case DESKTOP: return true;
            case PHONE: return headerKit.isOpen(extRow());
        }
        return unhandledMode(mode);
    }

    function onFilterKey(e) {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        if (e.target.value) { e.target.value = ''; applyQuery(''); trimFilter(e.target); }
        else if (headerKit.isOpen(extRow())) closeRow();
        else e.target.blur();
    }

    const clearQuery = () => {
        resetFilterInput();
        applyQuery('');
    };

    function onFilterXClick() {
        clearQuery();
        console.assert(query === '', 'onFilterXClick: query must be cleared');
        filterInput().focus();
    }

    /** @param {boolean} hadQuery */
    function focusAfterClear(hadQuery) {
        console.assert(typeof hadQuery === 'boolean', 'focusAfterClear: expects boolean hadQuery');
        if (hadQuery && canFocusFilterInput()) filterInput().focus();
        else typeBtn(ALL_TYPES).focus();
    }

    function showInAll() {
        applyType(ALL_TYPES);
        console.assert(selectedType === ALL_TYPES, 'showInAll: selectedType must be ALL_TYPES');
        typeBtn(ALL_TYPES).focus();
    }

    function clearFilter() {
        const tokens = queryTokens(query);
        const hadQuery = tokens.length > 0;
        const wasActive = isFilterActive(tokens, selectedType);
        query = '';
        resetFilterInput();
        adoptType(ALL_TYPES);
        commitFilterTransition({ wasActive, isActive: false, transition: TRANSITION.FADE_ON_CLEAR });
        focusAfterClear(hadQuery);
    }

    // MARK: filter keyboard shortcut
    const FILTER_INPUT_SELECTOR = '#filter-input';
    const FILTER_CHECK = 'filter';
    const KEYDOWN_EVENT = 'keydown';
    const SLASH_KEY = '/';
    const TYPING_SURFACE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

    /** @param {KeyboardEvent} e @returns {boolean} */
    function asksForFilter(e) {
        console.assert(e instanceof KeyboardEvent, 'filter: asksForFilter expects a KeyboardEvent');
        const hasModifier = e.metaKey || e.ctrlKey || e.altKey;
        return e.key === SLASH_KEY && !hasModifier && !typingSurfaceHasFocus();
    }

    /** @returns {boolean} */
    function typingSurfaceHasFocus() {
        const active = document.activeElement;
        return active !== null && TYPING_SURFACE_TAGS.has(active.tagName);
    }

    /** @returns {HTMLInputElement} */
    function filterInput() {
        const input = sanityKit.mustFind(document, FILTER_INPUT_SELECTOR, FILTER_CHECK);
        if (!(input instanceof HTMLInputElement)) throw new Error(`filter: ${FILTER_INPUT_SELECTOR} is an <input> — the deck summons it`);
        console.assert(input.isConnected, `filter: ${FILTER_INPUT_SELECTOR} must be connected to the document`);
        return input;
    }

    /** @param {HTMLInputElement} input */
    function summonFilter(input) {
        console.assert(input.isConnected && !input.disabled, 'filter: summonFilter expects a connected enabled input');
        openRow(); // the deferred open-side focus owns focus and select — a sync focus here re-creates the defect
    }

    /** @param {KeyboardEvent} e */
    function onGlobalKey(e) {
        console.assert(e instanceof KeyboardEvent, 'filter: onGlobalKey expects a KeyboardEvent');
        if (!asksForFilter(e)) return;
        e.preventDefault();
        const input = filterInput();
        if (input.disabled) return;
        summonFilter(input);
    }

    // ── ?q= lifecycle: seed before first load, sync on back/forward ──
    function adoptQuery(q) {
        query = q;
        const input = filterInput();
        input.value = q;
        trimFilter(input);
        if (q) openRow();
    }

    /** @param {TypeFilter} type */
    function adoptType(type) {
        assertTypeValue(type, 'adoptType');
        selectedType = type;
        syncTypeBar();
        console.assert(selectedType === type, 'adoptType: selectedType must match adopted value');
    }

    function seedFilterFromUrl() {
        const { q, type } = readFilterState(location);
        adoptQuery(q);
        adoptType(type);
    }

    function syncFilterFromUrl() {
        const { q, type } = readFilterState(location);
        if (q === query && type === selectedType) return;
        adoptQuery(q);
        adoptType(type);
        render();
    }

    function scrollTop() {
        const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    }

    // MARK: sanity checks (flip ISOLATED_RUN=true to run in DevTools, or open ?sanity=1 — the live gate's door)

    function checkDeepLink() {
        const inst = encodeURIComponent('/tmp/demo');
        const nodeRun = { kind: 'node_run', id: 'r/1 x', instance_path: '/tmp/demo', node_id: 'n1' };
        console.assert(deepLink(nodeRun) ===
            `/graph.html?instance=${inst}&node=n1&run=${encodeURIComponent('r/1 x')}`,
            'deepLink: node_run carries &run=<run id> (encoded), node kept');
        const wf = { kind: 'workflow', id: 'sess/1', instance_path: '/tmp/demo', session: 'sess/1' };
        console.assert(deepLink(wf) === `/workflow-log.html?instance=${inst}&session=sess%2F1`,
            'deepLink: workflow link byte-identical to today');
        console.assert(!deepLink({ ...nodeRun, kind: 'workflow', session: 's' }).includes('&run='),
            'deepLink: &run= never leaks into workflow links');
        const su = { kind: 'session_run', id: 'r 9', instance_path: '/tmp/demo', session: 'sess/9', node_id: 'sess/9' };
        console.assert(deepLink(su) ===
            `/workflow-log.html?instance=${inst}&session=sess%2F9&run=${encodeURIComponent('r 9')}`,
            'deepLink: session_run goes to workflow-log with session + run');
        console.assert(threw(() => deepLink({ ...su, session: null })),
            'deepLink: a session_run row without session throws loudly — the wire guarantees it');
        console.assert(kindLabel(su) === 'follow-up' && kindLabel(nodeRun) === 'node run' &&
            kindLabel(wf) === 'workflow', 'kindLabel: all three kinds labeled');
        const idea = { kind: 'idea_done', id: 'idea-uuid', instance_path: '/tmp/demo', prompt: 'nightly dark-mode' };
        console.assert(deepLink(idea) === `/ideas.html?instance=${inst}`,
            'deepLink: a finished idea opens its project\'s queue page — the finished shelf lives there');
        console.assert(kindLabel(idea) === 'idea' && okWord(idea) === 'finished',
            'idea: the kind is labeled and its status word is finished, not succeeded');
        console.assert(okWord(wf) === 'succeeded' && okWord(nodeRun) === 'succeeded',
            'idea: the run kinds keep their own status word');
        console.assert(metaHtml({ ...idea, success: true, ended_at: Date.now() }).includes('✓ finished'),
            'idea: the row reads "✓ finished"');
        console.assert(!metaHtml({ ...idea, success: true, ended_at: Date.now() }).includes('succeeded'),
            'idea: an idea row never claims a run verdict');
        console.log('OK: deepLink');
    }

    function checkPromptClamp() {
        // kind included — openPayload esc()s it for the show-more button; a fixture without it
        // trips esc.js's missing-value tripwire (declare optionality at the call site, not the fixture)
        const mk = (prompt, path) => ({ kind: 'node_run', id: 'r1', instance_path: path, prompt });
        console.assert(promptHtml(mk('ok', '/a')) === '<div class="notif-prompt">ok</div>',
            'promptHtml: short ask renders plain, no button');
        const long = promptHtml(mk('x'.repeat(301), '/a'));
        console.assert(long.includes('notif-prompt truncated') &&
            long.includes('data-key="/a/r1"') && long.includes('>show more</button>'),
            'promptHtml: >300 chars clamp + carry key + offer show more');
        console.assert(promptHtml(mk('a\nb\nc\nd', '/a')).includes('notif-more'),
            'promptHtml: 4 short lines still get the escape hatch (newline clause)');
        expanded.add('/b/r1');
        const open = promptHtml(mk('y'.repeat(301), '/b'));
        console.assert(open.startsWith('<div class="notif-prompt expanded">') && !open.includes('notif-more'),
            'promptHtml: remembered key renders expanded, button gone');
        expanded.clear();
        const hostile = promptHtml(mk('<script>x</script>' + 'a'.repeat(400), '/c'));
        console.assert(!hostile.includes('<script>') && hostile.includes('notif-more'),
            'promptHtml: user text escaped on every render path');
        const quoted = promptHtml({ kind: 'node_run', id: 'r"1', instance_path: '/d', prompt: 'z'.repeat(301) });
        console.assert(quoted.includes('data-key="/d/r&quot;1"'),
            'promptHtml: data-key attribute escaped');
        console.assert(expandKey(mk('p', '/x')) === '/x/r1' && expandKey(mk('p', '/y')) === '/y/r1',
            'expandKey: composite (instance_path, id) — same id, two instances, two keys');
        console.log('OK: prompt clamp');
    }

    function checkOpenMarksRead() {
        const base = { kind: 'node_run', instance_path: '/tmp/demo', node_id: 'n1',
            success: true, took: 4, ended_at: Date.now(), title: 't' };
        const html = rowHtml({ ...base, id: 'r 1', read: false });
        // anchor the regex on the open <a> — the mark-read button carries identical attributes
        console.assert(/<a class="notif-open"[^>]*\bdata-kind="node_run"[^>]*\bdata-ref="r 1"[^>]*\bdata-inst="\/tmp\/demo"/.test(html),
            'rowHtml: open anchor carries kind/ref/inst for the implicit mark');
        const quoted = rowHtml({ ...base, id: 'r"1', read: false });
        console.assert(/<a class="notif-open"[^>]*\bdata-ref="r&quot;1"/.test(quoted),
            'rowHtml: open payload attributes escaped');
        // the title deep link is an opener too — same payload, same read receipt
        console.assert(/<a class="notif-title-link"[^>]*\bdata-kind="node_run"[^>]*\bdata-ref="r 1"[^>]*\bdata-inst="\/tmp\/demo"/.test(html),
            'rowHtml: title link carries the mark payload — every opener is a read receipt');
        // "show more" is a consuming gesture too — same payload, same receipt
        const long = rowHtml({ ...base, id: 'r 1', read: false, prompt: 'x'.repeat(301) });
        console.assert(/<button class="notif-more"[^>]*\bdata-kind="node_run"[^>]*\bdata-ref="r 1"[^>]*\bdata-inst="\/tmp\/demo"/.test(long),
            'rowHtml: show-more carries kind/ref/inst — a shown ask is a seen ask');
        // Regression pin (mark-all-on-reload bug): a render/poll is not a user action — binding attaches, never fires.
        const savedItems = items, realMarkRead = markRead;
        items = [{ ...base, id: 'r 1', instance_path: '/tmp/demo', read: false }];
        let posted = 0;
        markRead = () => { posted++; };
        const bound = [];
        bindOpenMarksRead({
            dataset: { kind: 'node_run', ref: 'r 1', inst: '/tmp/demo' },
            addEventListener: (type, fn) => bound.push([type, fn])
        });
        console.assert(bound.length === 1 && bound[0][0] === 'click' && posted === 0,
            'bindOpenMarksRead: binds one click listener, marks nothing during render');
        bound[0][1](); // the user's click — only now may the POST fire
        items[0].read = true; // the receipt landed — a second gesture must not re-POST
        markIfUnread({ kind: 'node_run', ref: 'r 1', inst: '/tmp/demo' });
        markRead = realMarkRead;
        items = savedItems;
        console.assert(posted === 1,
            'bindOpenMarksRead: the listener fires the mark exactly once per click');
        console.assert(posted === 1,
            'markIfUnread: an already-read row never re-fires the mark');
        console.log('OK: open marks read');
    }

    // the grammar assertions live once, in runningbadge.js's own ISOLATED_RUN suite; this page keeps its scope triple + the wiring check
    function checkScopedInstances() {
        const data = { instances: [
            { path: '/a', state: { activeRunningWorkflows: 2 }, manualActive: 1, runningGraphRuns: 3, runningSessionRuns: 4 },
            { path: '/b', state: null, manualActive: 0 }] }; // stopped: missing counters must read as 0
        console.assert(scopedInstances(data, null).length === 2, 'scopedInstances: no param → whole fleet');
        console.assert(scopedInstances(data, '/a').length === 1 && scopedInstances(data, '/a')[0].path === '/a',
            'scopedInstances: param → only that instance');
        console.assert(scopedInstances(data, '/gone').length === 0, 'scopedInstances: unknown → empty, never the fleet');
        console.log('OK: scopedInstances');
    }

    function checkBadgeWiring() {
        console.assert(badgeModule && typeof badgeModule.label === 'function' && typeof badgeModule.unread === 'function',
            'running badge: the shared module is wired (runningbadge.js loads before notifications.js)');
        console.assert(badgeModule.label(0) === '0' && badgeModule.label(100) === '99+' && badgeModule.unread([{ path: '/a', unreadNotifications: 7 }]) === 7,
            'running badge: the count reuses the module cap and the module sum — one 99+ rule, one summation site');
        console.log('OK: badge wiring');
    }

    // MARK: the count's feed — this page's own poll is the one arrow no string pin can see
    const PROBE_UNREAD = 7;
    const COUNT_SEAT = 'nav.view-switch a[data-view="notifications"]';
    const SPOKEN_COUNT = `Notifications — ${PROBE_UNREAD} unread`;
    const PROBE_STATE = [false, String(PROBE_UNREAD), SPOKEN_COUNT];
    const REST_STATE = [true, '', null];
    const PROBE_WORKFLOWS = 2;
    const PROBE_MANUAL = 1;
    const PROBE_RUNNING_TOTAL = PROBE_WORKFLOWS + PROBE_MANUAL;
    const PROBE_BADGE_LIVE = 'is-running';
    const PROBE_COUNT_SELECTOR = '.running-count';
    const PROBE_FLEET = { instances: [{
        path: '/probe', unreadNotifications: PROBE_UNREAD,
        manualActive: PROBE_MANUAL, state: { activeRunningWorkflows: PROBE_WORKFLOWS },
    }] };
    const FLEET_WITHOUT_UNREAD = { instances: [{ path: '/probe', manualActive: PROBE_MANUAL, state: { activeRunningWorkflows: PROBE_WORKFLOWS } }] };
    const LIVE_BADGE_STATE = [badgeModule.label(PROBE_RUNNING_TOTAL), true];
    const REST_BADGE_STATE = [badgeModule.label(0), false];

    /** @param {object} payload @returns {typeof fetch} */
    function fleetRoad(payload) {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ (() => Promise.resolve({
            ok: true, status: HTTP_OK, text: async () => JSON.stringify(payload),
        })));
    }

    /** @param {object} payload @param {() => Promise<void>} body */
    async function withFleetRoad(payload, body) {
        const doorFetch = window.fetch;
        window.fetch = fleetRoad(payload);
        try { await body(); } finally { window.fetch = doorFetch; }
    }

    /** @returns {HTMLElement} */
    function countSeat() {
        const seat = document.querySelector(COUNT_SEAT);
        if (!(seat instanceof HTMLElement)) throw new Error(`count feed: ${COUNT_SEAT} missing — the count has nowhere to live`);
        return seat;
    }

    /** @returns {string} */
    function countState() {
        const seat = countSeat();
        const count = seat.querySelector('.vs-count');
        if (!(count instanceof HTMLElement)) throw new Error('count feed: .vs-count missing — the count markup is required, not an optional skin');
        return JSON.stringify([count.hidden, count.textContent, seat.getAttribute('aria-label')]);
    }

    /** @param {unknown[]} state @param {string} claim */
    function assertCountState(state, claim) {
        const read = countState();
        console.assert(read === JSON.stringify(state), `count feed: ${claim} — read ${read}`);
    }

    /** @returns {string} */
    function badgeState() {
        const badge = document.querySelector(BADGE_SEAT);
        if (!(badge instanceof HTMLElement)) throw new Error(`count feed: ${BADGE_SEAT} is required markup, not an optional skin`);
        const count = badge.querySelector(PROBE_COUNT_SELECTOR);
        if (!(count instanceof HTMLElement)) throw new Error(`count feed: ${BADGE_SEAT} wears no ${PROBE_COUNT_SELECTOR} — required markup, not an optional skin`);
        return JSON.stringify([count.textContent, badge.classList.contains(PROBE_BADGE_LIVE)]);
    }

    /** @param {unknown[]} state @param {string} claim */
    function assertBadgeState(state, claim) {
        const read = badgeState();
        console.assert(read === JSON.stringify(state), `count feed: ${claim} — read ${read}`);
    }

    async function checkCountFeed() {
        await assertThePollReachesBothInstruments();
        await assertABrokenContractHoldsTheReading();
        await assertTheProbeLeavesNoCount();
        console.log('OK: checkCountFeed');
    }

    async function assertThePollReachesBothInstruments() {
        await withFleetRoad(PROBE_FLEET, async () => {
            await refreshRunning();
            assertCountState(PROBE_STATE, 'the page\'s own poll reaches the seat with the fleet\'s count');
            assertBadgeState(LIVE_BADGE_STATE, 'the same poll reaches the running badge');
        });
    }

    async function assertABrokenContractHoldsTheReading() {
        await withFleetRoad(FLEET_WITHOUT_UNREAD, async () => {
            const wound = await refreshRunning().then(() => '', /** @param {unknown} err */ err => String(err));
            console.assert(wound.includes('unreadNotifications'),
                `count feed: an instance without unreadNotifications rejects the poll naming the field — the seat never reads a defaulted 0 (read '${wound}')`);
            assertCountState(PROBE_STATE, 'the last honest reading holds until the next good payload');
            assertBadgeState(LIVE_BADGE_STATE, 'the badge still reads that payload\'s own counters — only the count contract broke');
        });
    }

    async function assertTheProbeLeavesNoCount() {
        viewSwitchKit.countUnread(document, { instances: [] });
        await viewSwitchKit.settled();
        assertCountState(REST_STATE, 'the probe count is gone — the seat reads plain Notifications again');
        runningBadge.update([]);
        assertBadgeState(REST_BADGE_STATE, 'the probe task count is gone — the badge reads dormant again');
    }

    // the seat's feed derivation + the one-poll pin; poses/tick live once, in runtimer.js's own ISOLATED_RUN suite
    async function checkFleetSeatWiring() {
        const data = { instances: [
            { path: '/a', runningSinceUnixMs: 3000 },
            { path: '/b', runningSinceUnixMs: 2000 },
            { path: '/c' }] }; // stopped: field absent, never epoch 0
        console.assert(seatEpochMs(scopedInstances(data, null)) === 2000,
            'fleet seat: fleet view reads the earliest running start — the streak, not the newest run');
        console.assert(seatEpochMs(scopedInstances(data, '/b')) === 2000,
            'fleet seat: ?instance= view reads that instance\'s own streak');
        console.assert(seatEpochMs(scopedInstances(data, '/c')) === null,
            'fleet seat: an instance with nothing running reads the dash');
        console.assert(seatEpochMs(scopedInstances({ instances: [] }, null)) === null,
            'fleet seat: an empty fleet reads the dash, never a fake epoch');
        const el = fleetSeatEl;
        mountFleetSeat(el, 12345);
        console.assert(el.getAttribute('data-epoch-ms') === '12345' && el.classList.contains('is-live') &&
            el.title.indexOf('running since ') === 0,
            'fleet seat: a live epoch arms the kit live pose + the since-clock tooltip');
        mountFleetSeat(el, null);
        const digits = el.querySelector('.rt-digits'); // instanceof fail-loud, the kit's need() grammar
        console.assert(digits instanceof HTMLElement && el.getAttribute('data-epoch-ms') === null && el.classList.contains('is-idle') &&
            digits.textContent === '–',
            'fleet seat: an emptied fleet settles to the honest dash — a bare remount must not resurrect the dead run');
        await checkSeatRidesBadgePoll(el);
        console.log('OK: fleet seat wiring');
    }

    // one /api/instances poll feeds badge AND seat — the two instruments never disagree about the engine being on
    /** @param {HTMLElement} el */
    async function checkSeatRidesBadgePoll(el) {
        const realFetch = window.fetch;
        let calls = 0;
        window.fetch = /** @type {typeof fetch} */ (/** @type {unknown} */ (() => {
            calls += 1;
            return Promise.resolve({ ok: true, text: () => Promise.resolve(JSON.stringify({ instances: [] })) });
        }));
        try {
            void refreshRunning();
            await new Promise(r => setTimeout(r, 0));
            console.assert(calls === 1 && el.classList.contains('is-idle'),
                'fleet seat: one poll feeds both instruments — the seat adds no fetch of its own');
        } finally {
            window.fetch = realFetch;
        }
    }

    // TODO: checkHeroLayout/checkFilterRender pin fleet grammar — 2 assertions read headHtml's URL-scoped default and fail under ?instance= (scoped rows drop the path chip by design); pin them to explicit scoped=false when the suite next gains a scoped mode
    function checkHeroLayout() {
        const base = { kind: 'node_run', id: 'r1', instance_path: '/x/y/openloop',
            node_id: 'n1', success: false, took: 1628, ended_at: Date.now(),
            title: 'nightly-agents-digest', prompt: null, read: false };
        const html = rowHtml(base);
        const head = html.slice(html.indexOf('notif-head'), html.indexOf('notif-meta'));
        console.assert(head.indexOf('notif-path') < head.indexOf('notif-title') &&
            head.includes(`title="${esc(base.instance_path)}"`) &&
            head.includes(`>${esc(shortPath(base.instance_path))}<`),
            'hero: escaped shortPath chip leads the head, full-path tooltip kept');
        console.assert(!head.includes('notif-status') &&
            html.indexOf('notif-status') > html.indexOf('notif-meta') &&
            /notif-status fail[^<]*>✗ failed</.test(html),
            'status: demoted below the hero, glyph + word survive the demotion');
        console.assert(html.indexOf('notif-meta') < html.indexOf('notif-kind') &&
            html.indexOf('notif-kind') < html.indexOf('notif-status'),
            'meta: kind opens the sentence, status follows');
        const hostile = rowHtml({ ...base, instance_path: '/x/"y"<z>/openloop' });
        console.assert(!hostile.includes('<z>') && hostile.includes('&lt;z&gt;') &&
            hostile.includes('&quot;y&quot;'),
            'hero: hostile path (quotes + angle brackets) escaped in the loudest pixel');
        console.assert(headHtml(base, true).includes('notif-title') &&
            !headHtml(base, true).includes('notif-path') &&
            headHtml(base, false).includes('notif-path'),
            'hero: scoped mode drops the chip, fleet keeps it — one renderer');
        console.assert(headHtml(base, false).includes(`href="${deepLink(base)}"`),
            'hero: title deep link unchanged (deepLink regression pin)');
        const long = rowHtml({ ...base, prompt: 'x'.repeat(301) });
        console.assert(/<\/div>\s*<button class="notif-more" data-key="\/x\/y\/openloop\/r1" data-kind="node_run" data-ref="r1" data-inst="\/x\/y\/openloop">/.test(long),
            'adjacency: .notif-more still the immediate sibling after .notif-prompt (now carrying the mark payload)');
        console.assert(scopeLabel('/a/b') === '…/b' &&
            scopeLabel('') === '' && scopeLabel(null) === '',
            'scopeLabel: bare short path, empty for fleet');
        const noTook = metaHtml({ ...base, took: null });
        console.assert(noTook.includes('rt is-idle') && noTook.includes('>–</span>') &&
            noTook.indexOf('notif-kind') < noTook.indexOf('notif-status') &&
            noTook.indexOf('is-idle') < noTook.indexOf('just now'),
            'meta: took-less rows keep the seat and read the honest dash — kind, status, dash, ago; a dropped slot is a lying empty state');
        console.log('OK: hero layout');
    }

    function checkTimeWiring() {
        const now = Date.now();
        const crossPageEpochMs = 40 * 86400000;
        const meta = (took, at) => metaHtml({ kind: 'node_run', success: true, took, ended_at: at });
        const pin = (msg, took, at, want) => console.assert(meta(took, at).includes(want), 'timeWiring: ' + msg);
        pin('125s took reads the rounded 2m — not the old "2m 5s" invented precision', 125, now, '>2m<');
        pin('3599s took reads 1h — the carry, never "59m 59s"', 3599, now, '>1h<');
        pin('the took span rides the shared kit seat — same voice as graph/workflow-log/home', 150, now, 'rt is-settled');
        pin('a null took renders the idle dash — never a dropped slot', null, now, 'is-idle');
        pin('a fresh row reads just now', null, now, 'just now');
        pin('a 40-day-old ended_at reads 1mo ago — the same token graph and workflow-log render', null, now - crossPageEpochMs, '1mo ago');
        console.log('OK: time wording wiring');
    }

    // ── filter sanity (the 5 checks above must stay green UNMODIFIED) ──
    function checkFilterMatch() {
        const n = { title: 'Deploy Migration', instance_path: '/x/y/Demo', prompt: 'fix the C++ build' };
        const t = q => queryTokens(q);
        console.assert(JSON.stringify(t('  Fix  DIGEST ')) === '["fix","digest"]',
            'queryTokens: split on whitespace, lowercase, drop empties');
        console.assert(matches(n, t('fix build')) && matches(n, t('DEMO MIGRATION')),
            'matches: multi-word AND across fields, case-insensitive both directions');
        console.assert(!matches(n, t('digest')) && !matches(n, t('(deploy)?')),
            'matches: absent word (or regex-shaped literal) filters the row out');
        console.assert(matches(n, t('C++')),
            'matches: literal text, never a RegExp — C++ finds C++');
        console.assert(matches(n, []),
            'matches: [] ⇒ filter off — old render path byte-identical');
        console.assert(notifText({ title: 'A', instance_path: 'B', prompt: null }) === 'a b ',
            'notifText: null prompt tolerated');
        console.log('OK: filter match');
    }

    function checkFilterHighlight() {
        const mark = s => `<mark class="hl">${esc(s)}</mark>`;
        const t = q => queryTokens(q);
        console.assert(hl('Fix the deploy', t('fix DEPLOY')) === `${mark('Fix')} the ${mark('deploy')}`,
            'hl: hits marked, source casing kept, query case ignored');
        console.assert(hl('abc', []) === esc('abc') && hl('', t('x')) === '',
            'hl: identity hl(s,[])===esc(s) — the regression pin; empty text safe');
        const both = hl('deploy ploy', t('deploy ploy'));
        console.assert(both === `${mark('deploy')} ${mark('ploy')}`,
            'hl: overlapping tokens never nest — greedy left-to-right');
        const hostile = hl('<script>x</script> deploy', t('script'));
        const stripped = hostile.replace(/<\/?mark[^>]*>/g, '');
        console.assert(!hostile.includes('<script') && stripped === esc('<script>x</script> deploy'),
            'hl: hostile item text stays escaped inside and around marks');
        const hostileQuery = hl('a<b>c', t('<b>'));
        console.assert(!hostileQuery.includes('<b>'),
            'hl: html-shaped query treated as literal text, rendered inert');
        console.log('OK: filter highlight');
    }

    function checkFilterRender() {
        const savedItems = items, savedQuery = query;
        const base = { kind: 'node_run', node_id: 'n1', success: true, took: 1, ended_at: 1, read: false };
        items = [
            { ...base, id: 'r1', instance_path: '/x/deep/project', title: 'deploy-migration', prompt: 'x'.repeat(301) },
            { ...base, id: 'r2', instance_path: '/x/y/other', title: 'unrelated', read: true, prompt: 'a'.repeat(301) + ' deploy' }
        ];
        query = 'deep';
        const tokens = queryTokens(query);
        console.assert(chipHidesHit(items[0], tokens) && !chipHidesHit(items[1], tokens),
            'render: path hit hidden by the short chip detected');
        const row = rowHtml(items[0]);
        console.assert(!row.includes('>…/project<') && row.includes('<mark class="hl">deep</mark>'),
            'render: hidden path hit reveals full path, glowing');
        console.assert(row.includes('notif-prompt truncated') && row.includes('data-key="/x/deep/project/r1"'),
            'render: clamp math untouched — hitless prompt keeps show-more + same key');
        query = 'deploy';
        const row2 = rowHtml(items[1]);
        console.assert(row2.includes('<mark class="hl">deploy</mark>') &&
            row2.includes('notif-prompt expanded') && !row2.includes('notif-more') &&
            !expanded.has('/x/y/other/r2'),
            'render: hit below the fold auto-expands (derived; expanded Set untouched)');
        query = 'zzz';
        const no = noMatchHtml(queryTokens(query));
        console.assert(no.includes('No matches for “zzz”') && no.includes('Clear filter'),
            'render: no-match state echoes the query and offers the escape hatch');
        query = savedQuery;
        items = savedItems;
        console.log('OK: filter render');
    }

    // MARK: rail sanity
    const RAIL = 'header.hdr';
    const RAIL_LEFT = '.hdr-left';
    const RAIL_CENTRE = '.hdr-center';
    const RAIL_RIGHT = '.hdr-right';
    const ROW_OPEN = 'data-open';
    const ROW_DOCKED_POSITION = 'sticky';
    const ROW_SUMMONED_POSITION = 'fixed';
    const SEAT_DOCKED_DISPLAY = 'none';
    const ROW_CLOSED_VISIBILITY = 'hidden';
    const DECK = '#filter-bar';
    const STAGE_SELECTOR = '.ntf-stage';
    const HDR_CLASS = 'hdr';
    const SWITCH_CLASS = 'view-switch';
    const SEAT_KIT = 'btn';
    const VIEW_SWITCH = `nav.${SWITCH_CLASS}`;
    const SEAT_SELECTOR = `${VIEW_SWITCH} a.${SEAT_KIT}`;
    const PAGE_VIEW = 'notifications';
    const PAGE_MARK = 'page';
    const CURRENT = 'aria-current';
    const RAIL_SKIN_PATTERN = /\.(?:hdr|view-switch)\b/;
    const PAGE_SHEET = 'notifications.css';
    const INLINE_SHEET = '(inline)';
    const PAGE_SCRIPT = 'notifications.js';
    const RAIL_CHECK = 'rail';
    const RAIL_SLOT_CHECK = 'rail slot';
    const DECK_CHECK = 'deck';
    const COLUMN_CHECK = 'column';
    const RAIL_POSITION = 'sticky';
    const RAIL_TOP = '0px';
    const RAIL_LAYER = '100';
    const RAIL_SHEET = 'header.css';
    const BUTTON_SHEET = 'button.css';
    const SWITCH_SHEET = 'viewswitch.css';
    const FIELD_SHEET = 'field.css';
    const PLACEHOLDER_SHEET = 'placeholder.css';
    const RAIL_SCRIPT = 'header.js';
    const SWITCH_SCRIPT = 'viewswitch.js';
    const DOCKED_CLAIM = 'docked under the rail, its seat hidden';
    const SUMMONED_CLAIM = 'summoned and closed at rest';
    const SWITCHER_SEAT = '.lang-switcher';
    const SWITCHER_LANGS = Object.freeze(['en', 'fr']);
    const SWITCHER_SEAT_SELECTOR = '.lang-btn';
    const LEFT_SLOT_COUNT = 1;
    const LEFT_SLOT_FORBIDDEN_LINK = 'a';
    const RETIRED_RAIL_BANS = Object.freeze([/\binstances\b/i, /←/]);

    function checkRailMount() {
        assertRailIsTheOne();
        assertCentreSlot();
        assertRailIsPinned();
        console.log('OK: rail mount');
    }

    function assertRailIsTheOne() {
        const rails = document.querySelectorAll(RAIL).length, retired = document.querySelector('.toolbar');
        console.assert(rails === 1 && retired === null,
            'rail: exactly one header.hdr, no .toolbar left — the private toolbar is retired');
    }

    function assertCentreSlot() {
        const centre = sanityKit.mustFind(document, RAIL_CENTRE, RAIL_SLOT_CHECK);
        const current = centre.querySelector(`${VIEW_SWITCH} [${CURRENT}="${PAGE_MARK}"]`);
        console.assert(centre.querySelector(VIEW_SWITCH) !== null, 'rail: the centre slot carries the view switch');
        console.assert(current instanceof HTMLAnchorElement && current.dataset.view === PAGE_VIEW,
            `rail: the current seat names this page — ${PAGE_VIEW}`);
    }

    function assertRailIsPinned() {
        const cs = getComputedStyle(sanityKit.mustFind(document, RAIL, RAIL_CHECK));
        console.assert(cs.position === RAIL_POSITION && cs.top === RAIL_TOP && cs.zIndex === RAIL_LAYER,
            `rail: sticky at the top, layer ${RAIL_LAYER} — read ${cs.position} ${cs.top} ${cs.zIndex}`);
    }

    /** @param {HTMLElement} left */
    function assertLeftSlot(left) {
        console.assert(left instanceof HTMLElement && left.isConnected,
            'left slot: assertLeftSlot requires a connected .hdr-left slot');
        const first = left.firstElementChild;
        if (!(first instanceof HTMLElement)) {
            const tag = first === null ? 'none' : first.tagName.toLowerCase();
            throw new Error(`left slot: the slot's first child is not the language switcher — read <${tag}>`);
        }
        console.assert(first.matches(SWITCHER_SEAT),
            `left slot: ${RAIL_LEFT} holds only ${SWITCHER_SEAT} — read <${first.tagName.toLowerCase()}> with class=${first.getAttribute('class')}`);
        assertSwitcherSeats(left, first);
    }

    /** @param {HTMLElement} left @param {Element} switcher */
    function assertSwitcherSeats(left, switcher) {
        const { seats, langs } = switcherSeatRead(switcher);
        const have = new Set(langs);
        console.assert(SWITCHER_LANGS.length > 0 && left.childElementCount === LEFT_SLOT_COUNT &&
                seats.length === SWITCHER_LANGS.length &&
                SWITCHER_LANGS.every(lang => have.has(lang)),
            `left slot: ${RAIL_LEFT} holds one ${SWITCHER_SEAT} with ${SWITCHER_LANGS.join('+')} seats — read ${left.childElementCount} child(ren), ${seats.length} seat(s) [${langs.join(', ')}]`);
    }

    /** @param {Element} switcher @returns {{ seats: Element[], langs: (string | null)[] }} */
    function switcherSeatRead(switcher) {
        console.assert(switcher instanceof Element && switcher.isConnected,
            'left slot: switcherSeatRead requires a connected Element');
        const seats = [...switcher.querySelectorAll(SWITCHER_SEAT_SELECTOR)];
        const langs = seats.map(seat => seat.getAttribute('data-lang'));
        return { seats, langs };
    }

    /** @param {HTMLElement} rail @param {HTMLElement} left */
    function assertNoRetiredBackLink(rail, left) {
        console.assert(rail instanceof HTMLElement && left instanceof HTMLElement && rail.isConnected && rail.contains(left),
            'left slot: assertNoRetiredBackLink requires the connected rail and its .hdr-left slot');
        const text = rail.textContent;
        if (text === null) throw new Error('left slot: the rail carries no text');
        const railText = text.trim();
        console.assert(railText.length > 0 && RETIRED_RAIL_BANS.length > 0, 'left slot: <header> carries visible text and bans are non-empty');
        const link = left.querySelector(LEFT_SLOT_FORBIDDEN_LINK);
        const retiredMatch = RETIRED_RAIL_BANS.map(pattern => railText.match(pattern)?.[0]).find(Boolean);
        console.assert(link === null && retiredMatch === undefined,
            `left slot: no back link, arrow, or outdated Instances label rides <header> — link=${link}, match=${retiredMatch}`);
    }

    function checkLeftSlot() {
        const rail = sanityKit.mustFind(document, RAIL, RAIL_CHECK);
        const left = sanityKit.mustFind(rail, RAIL_LEFT, RAIL_SLOT_CHECK);
        assertLeftSlot(left);
        assertNoRetiredBackLink(rail, left);
        console.log('OK: checkLeftSlot');
    }

    function checkDeckFollowsRail() {
        const row = extRow();
        assertRowHangsAtTheRail(row);
        const band = row.getBoundingClientRect().width;
        assertTheBandSpansTheStage(band);
        console.log(`OK: deck follows rail (${band}px band)`);
    }

    /** @param {HTMLElement} row */
    function assertRowHangsAtTheRail(row) {
        const height = sanityKit.mustFind(document, RAIL, RAIL_CHECK).offsetHeight, read = getComputedStyle(row).top;
        console.assert(height > 0 && read === `${height}px`,
            `deck: the row hangs at the real rail height — read ${read}, the rail is ${height}px`);
    }

    /** @param {number} band */
    function assertTheBandSpansTheStage(band) {
        const box = sanityKit.mustFind(document, STAGE_SELECTOR, STAGE_CHECK).getBoundingClientRect().width;
        console.assert(Math.abs(band - box) <= MEASURE_TOLERANCE_PX,
            `deck: the band spans the stage — read ${band}px vs the stage's ${box}px`);
    }

    function checkTheRowPose() {
        const row = extRow(), box = getComputedStyle(row), seat = getComputedStyle(extSeat());
        const claim = poseOf(row, box, seat);
        console.log(`OK: row pose (${sanityKit.mode()} — ${claim})`);
    }

    /** @param {HTMLElement} row @param {CSSStyleDeclaration} box @param {CSSStyleDeclaration} seat @returns {string} */
    function poseOf(row, box, seat) {
        const mode = sanityKit.mode();
        switch (mode) {
            case DESKTOP: return assertDockedPose(box, seat);
            case PHONE: return assertSummonedPose(row, box, seat);
        }
        unhandledMode(mode);
    }

    /** @param {CSSStyleDeclaration} box @param {CSSStyleDeclaration} seat @returns {string} */
    function assertDockedPose(box, seat) {
        console.assert(box.position === ROW_DOCKED_POSITION && seat.display === SEAT_DOCKED_DISPLAY,
            `row: ${DOCKED_CLAIM} — read ${box.position} / seat ${seat.display}`);
        return DOCKED_CLAIM;
    }

    /** @param {HTMLElement} row @param {CSSStyleDeclaration} box @param {CSSStyleDeclaration} seat @returns {string} */
    function assertSummonedPose(row, box, seat) {
        console.assert(box.position === ROW_SUMMONED_POSITION && box.visibility === ROW_CLOSED_VISIBILITY && !row.hasAttribute(ROW_OPEN),
            `row: ${SUMMONED_CLAIM} — read ${box.position} ${box.visibility} / seat ${seat.display}`);
        return SUMMONED_CLAIM;
    }

    /** @returns {string[]} */
    function sheetOrder() {
        return [...document.styleSheets].map(sheet => {
            const node = sheet.ownerNode;
            return node instanceof HTMLLinkElement ? node.href.slice(node.href.lastIndexOf('/') + 1) : INLINE_SHEET;
        });
    }

    /** @returns {string[]} */
    function scriptOrder() {
        return [...document.scripts].map(script => script.src.slice(script.src.lastIndexOf('/') + 1));
    }

    /** @returns {CSSStyleSheet} */
    function pageSheet() {
        const sheet = [...document.styleSheets].find(s => s.ownerNode instanceof HTMLLinkElement && s.ownerNode.href.endsWith(PAGE_SHEET));
        if (!sheet) throw new Error(`rail: ${PAGE_SHEET} is not linked — the view's face is required wiring, not an optional skin`);
        return sheet;
    }

    /** the linked face's rules — null when this engine refuses them (file://), so the scan SKIPs instead of reading nothing and passing @returns {CSSStyleRule[] | null} */
    function pageStyleRules() {
        try { return styleRulesOf(pageSheet()); }
        catch (error) { if (error instanceof DOMException) return null; throw error; }
    }

    /** @param {CSSStyleSheet} sheet @returns {CSSStyleRule[]} */
    function styleRulesOf(sheet) {
        const rules = [...sheet.cssRules];
        console.assert(rules.length > 0, 'rail: the page sheet carries rules — the rail-skin pin would read nothing and pass');
        return rules
            .flatMap(rule => rule instanceof CSSMediaRule ? [...rule.cssRules] : [rule])
            .filter(rule => rule instanceof CSSStyleRule);
    }

    /** @param {string[]} order @param {string} first @param {string} second */
    function precedes(order, first, second) {
        const a = order.indexOf(first), b = order.indexOf(second);
        return a !== -1 && b !== -1 && a < b;
    }

    /** @typedef {{ order: 'sheets' | 'scripts', first: string, second: string, why: string }} OrderClaim */
    /** @type {OrderClaim[]} */
    const ORDER_CLAIMS = [
        { order: 'sheets', first: RAIL_SHEET, second: PAGE_SHEET, why: 'equal specificity, the page wins by order' },
        { order: 'sheets', first: BUTTON_SHEET, second: PAGE_SHEET, why: "the kit's face loads before the page's ink" },
        { order: 'sheets', first: SWITCH_SHEET, second: PAGE_SHEET, why: "the switch's geometry is the kit's" },
        { order: 'sheets', first: FIELD_SHEET, second: PAGE_SHEET, why: 'the typing surface is the kit\'s — the room re-inks its tokens only' },
        { order: 'sheets', first: PLACEHOLDER_SHEET, second: PAGE_SHEET, why: 'the quiet moments are the kit\'s — the room re-derives their inks' },
        { order: 'scripts', first: RAIL_SCRIPT, second: PAGE_SCRIPT, why: 'the real --hdr-h is published before the page boots' },
        { order: 'scripts', first: SWITCH_SCRIPT, second: PAGE_SCRIPT, why: 'the switch is wired before the page boots' },
    ];

    function checkRailSheetOrder() {
        const order = { sheets: sheetOrder(), scripts: scriptOrder() };
        console.assert(order.sheets.length > 0 && order.scripts.length > 0,
            'rail: the page carries sheets and scripts — the order pins would read nothing and pass');
        ORDER_CLAIMS.forEach(claim => assertOrderClaim(claim, order[claim.order]));
        assertNoRailSkinInThePageSheet();
        console.log('OK: rail sheet order');
    }

    /** @param {OrderClaim} claim @param {string[]} order */
    function assertOrderClaim(claim, order) {
        console.assert(precedes(order, claim.first, claim.second),
            `rail: ${claim.first} precedes ${claim.second} — ${claim.why} (got ${order.join(' → ')})`);
    }

    function assertNoRailSkinInThePageSheet() {
        const rules = pageStyleRules();
        if (rules === null) { console.log('SKIP: the page sheet scan — this engine refuses a linked sheet\'s cssRules (file://)'); return; }
        const bad = rules.filter(rule => RAIL_SKIN_PATTERN.test(rule.selectorText));
        console.assert(bad.length === 0, `rail: ${PAGE_SHEET} selects no .${HDR_CLASS} or .${SWITCH_CLASS} rule — the rail is the kit's (${bad.map(rule => rule.selectorText).join(', ')})`);
    }

    // MARK: the two widths and the two rooms
    const RAIL_TOLERANCE_PX = 1;
    const DISPLAY_NONE = 'none';
    const MIDLINE_CLAIM = 'the switch sits on the page midline';
    const LADDER_CLAIM = 'centre · left · right one row-gap apart';
    const POSE_STACKED_LABEL = 'stacked';
    const POSE_ROW_LABEL = 'row';
    const DARK_ROOM = 'room-dark';
    const SEAT_COUNT = 3;
    /** @type {string[]} */
    const HDR_FACE = ['padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'border-bottom-width', 'border-bottom-style', 'border-bottom-color',
        'background-color', 'position', 'top', 'z-index', 'border-radius', 'box-shadow', 'overflow'];
    /** @type {string[]} */
    const HDR_TOKENS = ['--hdr-surface', '--hdr-seam', '--hdr-blur'];
    const HDR_INK = ['background-color', 'border-bottom-color', 'backdrop-filter', ...HDR_TOKENS];
    const HDR_PROPS = [...HDR_FACE, 'backdrop-filter', ...HDR_TOKENS];
    /** @type {string[]} */
    const SEAT_INK = ['color', 'background-color', 'border-top-color'];

    /** @param {Element} seat @param {string} kitClass @param {string[]} props @returns {string[]} */
    function driftBeside(seat, kitClass, props) {
        const kit = document.createElement('div');
        kit.className = kitClass;
        seat.after(kit);
        try {
            const mine = getComputedStyle(seat), want = getComputedStyle(kit);
            return props.filter(prop => mine.getPropertyValue(prop) !== want.getPropertyValue(prop));
        } finally { kit.remove(); }
    }

    /** @param {HTMLElement} host @param {string} kitClass @returns {HTMLElement} */
    function bareKitIn(host, kitClass) {
        const kit = document.createElement('div');
        kit.className = kitClass;
        host.append(kit);
        return kit;
    }

    // MARK: the room's own proofs
    const ROOM = 'ntf-room';
    const STAGE_CHECK = 'stage';
    const CANVAS_RGB = 'rgb(15, 17, 23)'; // = .ntf-room --bg-canvas
    const TITLE_RGB = 'rgb(240, 240, 245)'; // = .ntf-room --text-primary
    const MUTED_HEX = '#8e8ea0'; // = .ntf-room --text-muted
    const TEXT_PRIMARY_TOKEN = '--text-primary';
    const ROW_PROBE_CLASS = 'notif cell cell--still';
    /** the four ntf-prefixed rail seats pinned across notifications.html and _check_js.sh */
    const RETIRED_SEATS = ['running-badge', 'running-timer', 'running-count', 'refreshCountdown'];
    const RENAMED_SEATS = RETIRED_SEATS.map(id => `ntf-${id}`);
    const COLUMN_PX = 688; // --column-max minus the stage's own 16px inset, at desktop
    const MEASURE_TOLERANCE_PX = 1;
    const DESKTOP_COLUMN_CLAIM = `${COLUMN_PX}px at desktop`;
    const PHONE_COLUMN_CLAIM = 'the viewport, full-bleed';
    const RAIL_SEAT_SCAN = '.hdr-right .btn[data-size="sm"]';
    const BADGE_SEAT = '#ntf-running-badge';
    const TIMER_SEAT = '#ntf-running-timer';
    const CHIP_SEAT = '.countdown-chip';
    /** the right cluster's reading order, left to right: the timer leads the badge, the badge leads the chip */
    const RIGHT_CLUSTER_ORDER = [TIMER_SEAT, BADGE_SEAT, CHIP_SEAT];
    const DESKTOP_SEAT_PX = 36; // the switch seat's height — the rail's horizon
    const PHONE_SEAT_PX = 32; // the kit's touch step, what data-size="sm" wears on a phone
    const HTTP_OK = 200;

    function checkRoomScope() {
        const canvas = getComputedStyle(document.body).backgroundColor;
        console.assert(document.body.classList.contains(ROOM), `room: <body> wears .${ROOM} — the room is the page's own canvas`);
        console.assert(getComputedStyle(document.documentElement).getPropertyValue(TEXT_PRIMARY_TOKEN).trim() === '',
            `room: :root declares no ${TEXT_PRIMARY_TOKEN} — dark tokens stay scoped to .${ROOM}`);
        console.assert(canvas === CANVAS_RGB, `room: the canvas is the room's — read ${canvas}`);
        console.log('OK: room scope');
    }

    /** @param {string} html @param {string} prop @returns {string} */
    function roomRead(html, prop) {
        const holder = document.createElement('div');
        holder.innerHTML = html;
        const probe = holder.firstElementChild;
        if (!(probe instanceof HTMLElement)) throw new Error(`room: the probe markup paints one element — read ${html}`);
        sanityKit.mustFind(document, STAGE_SELECTOR, STAGE_CHECK).append(probe);
        try { return getComputedStyle(probe).getPropertyValue(prop); } finally { probe.remove(); }
    }

    /** @param {[string, string, string][]} rows @param {string} what */
    function assertRoomReads(rows, what) {
        rows.forEach(([html, prop, want]) => {
            const read = roomRead(html, prop);
            console.assert(read === want, `${what}: ${prop} reads ${want} inside .${ROOM} — read ${read}`);
        });
    }

    // the kits derive these at :root, so a subtree token never reaches them — the room re-declares them
    function checkKitsFollowTheRoom() {
        assertRoomReads([
            ['<span class="placeholder-title"></span>', 'color', TITLE_RGB],
            ['<input class="field">', 'color', TITLE_RGB],
            ['<span class="rt"></span>', '--rt-ink', MUTED_HEX],
            ['<span class="running-badge"></span>', '--rb-count-ink', MUTED_HEX],
        ], 'kits follow the room');
        console.log(`OK: kits follow the room (title ${TITLE_RGB} · field ${TITLE_RGB})`);
    }

    function checkSeatIds() {
        RENAMED_SEATS.forEach(id => console.assert(document.getElementById(id) instanceof HTMLElement,
            `seats: #${id} resolves — the rename landed in the markup`));
        RETIRED_SEATS.forEach(id => console.assert(document.getElementById(id) === null,
            `seats: #${id} is gone — this page wears the ntf-prefixed rail seats`));
        console.log(`OK: seat ids (${RENAMED_SEATS.length} renamed)`);
    }

    /** the deck and the rows share one column on desktop @returns {number} the column's px */
    function measureColumn() {
        const row = bareKitIn(sanityKit.mustFind(document, '#list', COLUMN_CHECK), ROW_PROBE_CLASS);
        try {
            const deck = sanityKit.mustFind(document, DECK, DECK_CHECK).getBoundingClientRect().width;
            const list = row.getBoundingClientRect().width, want = deckWants(list);
            console.assert(Math.abs(deck - want) <= MEASURE_TOLERANCE_PX,
                `column: the deck measures ${want}px beside the rows' ${list}px — one column, or a full-bleed summoned sheet`);
            return list;
        } finally { row.remove(); }
    }

    /** @param {number} list @returns {number} */
    function deckWants(list) {
        const mode = sanityKit.mode();
        switch (mode) {
            case DESKTOP: return list;
            case PHONE: return document.documentElement.clientWidth;
        }
        unhandledMode(mode);
    }

    function checkColumnMeasure() {
        const column = measureColumn();
        const claim = assertColumnMeasure(column);
        console.log(`OK: column measure (${column}px — ${claim})`);
    }

    /** the reading column is the desktop's to pin — a phone's column is the viewport's own width @param {number} column @returns {string} */
    function assertColumnMeasure(column) {
        const mode = sanityKit.mode();
        switch (mode) {
            case DESKTOP: return assertTheDesktopColumn(column);
            case PHONE: return PHONE_COLUMN_CLAIM;
        }
        unhandledMode(mode);
    }

    /** @param {number} column @returns {string} */
    function assertTheDesktopColumn(column) {
        console.assert(column === COLUMN_PX,
            `column: the reading column is ${COLUMN_PX}px at desktop — read ${column}px (656 = a double inset, 720 = a lost one)`);
        return DESKTOP_COLUMN_CLAIM;
    }

    /** a scan, never a hand-kept list — a seat the list forgot would ship unpinned; only the laid-out seats answer (a display:none box measures 0) */
    function checkRailSeatSize() {
        const seats = [...document.querySelectorAll(RAIL_SEAT_SCAN)];
        const heights = seats.map(seat => /** @type {HTMLElement} */ (seat).offsetHeight).filter(height => height > 0);
        const cap = seatCap();
        console.assert(heights.length > 0 && heights.every(height => height <= cap),
            `rail seats: the icon squares sit under the switch seat's height (${cap}px) — read ${heights.join('px vs ') || 'no laid-out seat'}px`);
        console.log(`OK: rail seat size (${heights[0]}px)`);
    }

    /** @returns {number} */
    function seatCap() {
        const mode = sanityKit.mode();
        switch (mode) {
            case PHONE: return PHONE_SEAT_PX;
            case DESKTOP: return DESKTOP_SEAT_PX;
        }
        unhandledMode(mode);
    }

    /** one order for the whole rail: the timer, the badge, then the room's own seats, and the chip closes */
    function checkRightClusterOrder() {
        const right = sanityKit.mustFind(document, RAIL_RIGHT, RAIL_SLOT_CHECK);
        const worn = [...right.children].map(seat => RIGHT_CLUSTER_ORDER.find(sel => seat.matches(sel)));
        const read = worn.filter(sel => sel !== undefined);
        console.assert(read.join(' · ') === RIGHT_CLUSTER_ORDER.join(' · '),
            `rail: the right cluster reads ${RIGHT_CLUSTER_ORDER.join(' · ')} — read ${read.join(' · ') || 'no reading seat'}`);
        console.log('OK: checkRightClusterOrder');
    }

    function checkTimerSeatSteady() {
        runTimerKit.assertSteady(sanityKit.mustFind(document, RAIL_RIGHT + ' .rt', RAIL_SLOT_CHECK));
    }

    function checkRailLadder() {
        const rail = sanityKit.mustFind(document, RAIL, RAIL_CHECK);
        const isStacked = headerKit.stacked(rail);
        assertRailPoseFollowsItsNumber(isStacked);
        const claim = assertCentreBreath(rail, sanityKit.mustFind(rail, RAIL_CENTRE, RAIL_SLOT_CHECK), isStacked);
        console.log(`OK: rail ladder (${sanityKit.mode()} · ${isStacked ? POSE_STACKED_LABEL : POSE_ROW_LABEL} — ${claim})`);
    }

    /** @param {boolean} isStacked */
    function assertRailPoseFollowsItsNumber(isStacked) {
        console.assert(typeof isStacked === 'boolean', 'rail: assertRailPoseFollowsItsNumber requires a boolean pose');
        console.assert(window.innerWidth > 0, `rail: viewport width must be positive — read ${window.innerWidth}`);
        console.assert(isStacked === (window.innerWidth <= headerKit.STACK_BP),
            `rail: the rail's pose follows its one number — stacked ${isStacked} at ${window.innerWidth}px (STACK_BP ${headerKit.STACK_BP})`);
    }

    /** the never arm every exhaustive mode switch falls to — a third width is a compiler-visible hole, not a silent pose @param {never} mode @returns {never} */
    function unhandledMode(mode) { throw new Error(`rail: no branch for this width — ${JSON.stringify(mode)}`); }

    /** @param {HTMLElement} rail @param {HTMLElement} centre @param {boolean} isStacked @returns {string} */
    function assertCentreBreath(rail, centre, isStacked) {
        console.assert(typeof isStacked === 'boolean', 'rail: assertCentreBreath requires a boolean pose');
        return isStacked ? assertStackedLadder(rail, centre) : assertMidlineCentre(centre);
    }

    /** @param {HTMLElement} centre @returns {string} */
    function assertMidlineCentre(centre) {
        const rect = centre.getBoundingClientRect(), mid = window.innerWidth / 2;
        console.assert(centre.childElementCount === 1 && Math.abs((rect.left + rect.right) / 2 - mid) <= RAIL_TOLERANCE_PX,
            `rail: the centre switch sits on the page midline (${mid}) — the same x on every page (read ${rect.left}–${rect.right})`);
        return MIDLINE_CLAIM;
    }

    /** @param {HTMLElement} rail @returns {number} */
    function rowGapOf(rail) {
        const declared = getComputedStyle(rail).rowGap;
        const gap = parseFloat(declared);
        if (Number.isNaN(gap)) throw new Error(`rail: the stacked rail declares no numeric row-gap — read '${declared}'`);
        console.assert(gap > 0, `rail: stacked rail row-gap must be positive — read ${gap}`);
        return gap;
    }

    /** @param {HTMLElement} rail @param {HTMLElement} centre @returns {string} */
    function assertStackedLadder(rail, centre) {
        const left = sanityKit.mustFind(rail, RAIL_LEFT, RAIL_SLOT_CHECK), right = sanityKit.mustFind(rail, RAIL_RIGHT, RAIL_SLOT_CHECK);
        const gap = rowGapOf(rail);
        const l = left.getBoundingClientRect(), c = centre.getBoundingClientRect(), r = right.getBoundingClientRect();
        console.assert([centre, left, right].every(slot => getComputedStyle(slot).display !== DISPLAY_NONE),
            'rail: centre, left and right must all paint in the stack — a hidden slot would read a 0-top row');
        console.assert(Math.abs(l.top - c.bottom - gap) <= RAIL_TOLERANCE_PX
            && Math.abs(r.top - l.bottom - gap) <= RAIL_TOLERANCE_PX,
            `rail: the stacked rail reads ${LADDER_CLAIM} (${gap}px) — the switch leads the stack`);
        return LADDER_CLAIM;
    }

    // this page IS the dark room: the dark pin is the twin, the light pin is not — never assertLightPinTwin here
    function checkRailRooms() {
        assertRailIsTheDarkKit();
        const faces = sanityKit.roomProbe(HDR_PROPS, host => [bareKitIn(host, HDR_CLASS), bareKitIn(host, HDR_CLASS)]);
        sanityKit.assertRoomSplit(faces, HDR_INK, 'rail rooms');
        console.log(`OK: rail rooms (${sanityKit.ROOMS.join(' · ')} — the bare rail in both)`);
    }

    function assertRailIsTheDarkKit() {
        const rail = sanityKit.mustFind(document, RAIL, RAIL_CHECK);
        const drift = driftBeside(rail, `${HDR_CLASS} ${DARK_ROOM}`, HDR_FACE);
        console.assert(drift.length === 0, `rail rooms: the page's <header> is the bare ${DARK_ROOM} kit beside it — differs on ${drift.join(', ')}`);
    }

    function checkSwitchRooms() {
        const seats = document.querySelectorAll(SEAT_SELECTOR);
        console.assert(seats.length === SEAT_COUNT, `switch rooms: ${SEAT_COUNT} seats ride the nav — read ${seats.length}`);
        seats.forEach(assertSeatTwin);
        const faces = sanityKit.roomProbe(sanityKit.FACE_KEBABS, host => [bareKitIn(host, SEAT_KIT), bareKitIn(host, SEAT_KIT)]);
        sanityKit.assertRoomSplit(faces, SEAT_INK, 'switch rooms');
        console.log(`OK: switch rooms (${sanityKit.ROOMS.join(' · ')} — the bare seats in both)`);
    }

    /** @param {Element} seat */
    function assertSeatTwin(seat) {
        const drift = driftBeside(seat, SEAT_KIT, sanityKit.FACE_KEBABS);
        const ink = seat.hasAttribute(CURRENT) ? SEAT_INK : []; // only the current seat may wear its own ink
        console.assert(drift.every(prop => ink.includes(prop)),
            `switch rooms: ${seatView(seat)} is the bare kit beside it — differs on ${drift.join(', ')}`);
    }

    /** @param {Element} seat @returns {string} */
    function seatView(seat) {
        const view = seat.getAttribute('data-view');
        if (view === null) throw new Error('switch rooms: a seat carries no data-view — the nav names every destination');
        return view;
    }

    // ── deck sanity: chrome outside the wipe zone; toggle state; URL round-trip ──
    function checkSearchChromeOutsideList() {
        const savedItems = items, savedQuery = query;
        const base = { kind: 'node_run', node_id: 'n1', success: true, took: 1, ended_at: 1, read: false };
        items = [
            { ...base, id: 'r1', instance_path: '/x/deep/project', title: 'deploy-migration', prompt: null },
            { ...base, id: 'r2', instance_path: '/x/y/other', title: 'unrelated', success: false }
        ];
        query = 'deploy';
        render();
        const html = listSeat().innerHTML;
        console.assert(!html.includes('filter-wrap') && !html.includes('filter-status'),
            'deck: render leaves no search chrome inside #list (the wipe zone)');
        const status = sanityKit.mustFind(document, FILTER_STATUS_SELECTOR, FILTER_STATUS_LABEL);
        console.assert(!status.hidden && status.innerHTML.includes('Showing 1 of 2'),
            'deck: status strip renders into its persistent node, not the first list row');
        console.assert(status.innerHTML.includes('1 unread hidden'),
            'deck: unread-hidden math survives the relocation');
        query = '';
        render();
        console.assert(sanityKit.mustFind(document, FILTER_STATUS_SELECTOR, FILTER_STATUS_LABEL).hidden,
            'deck: filter off → status strip hidden (no dead chrome)');
        query = savedQuery;
        items = savedItems;
        console.log('OK: search chrome outside list');
    }

    function checkSearchToggleState() {
        const row = extRow(), seat = extSeat();
        headerKit.setOpen(row, true);
        render();
        assertTheOpenPoseSurvivesARender(row, seat);
        assertTheSeatClosesAndDropsTheQuery(row, seat);
        console.log('OK: search toggle state');
    }

    /** @param {HTMLElement} row @param {HTMLElement} seat */
    function assertTheOpenPoseSurvivesARender(row, seat) {
        console.assert(headerKit.isOpen(row) && seat.getAttribute('aria-expanded') === 'true',
            'row: open state survives a render and syncs aria-expanded (data-open on the row, not a body class)');
    }

    /** @param {HTMLElement} row @param {HTMLElement} seat */
    function assertTheSeatClosesAndDropsTheQuery(row, seat) {
        const saved = query;
        query = 'trap';
        seat.click();
        console.assert(!headerKit.isOpen(row) && seat.getAttribute('aria-expanded') === 'false',
            'row: the toggle closes it and flips aria back');
        console.assert(query === '',
            'row: closing drops the query — a hidden filter is a trap');
        query = saved;
    }

    function checkUrlState() {
        const mk = s => new URL(`http://x/notifications.html${s}`);
        console.assert(readFilterState(mk('?q=hello')).q === 'hello' &&
            readFilterState(mk('?instance=/a/b')).q === '',
            'readFilterState: reads ?q=, missing ?q= canonicalizes to empty');
        const saved = location.href;
        history.replaceState(null, '', '?instance=/tmp/demo&q=Fix+Build');
        writeFilterState('fix build');
        const url = new URL(location.href);
        console.assert(url.searchParams.get('q') === 'fix build' &&
            url.searchParams.get('instance') === '/tmp/demo',
            'writeFilterState: rewrites ?q=, preserves params it does not own');
        writeFilterState('');
        const cleared = new URL(location.href);
        console.assert(!cleared.searchParams.has('q') &&
            cleared.searchParams.get('instance') === '/tmp/demo',
            'writeFilterState: empty query leaves no ?q= residue');
        history.replaceState(null, '', saved);
        console.log('OK: url state');
    }

    async function checkCountdownChip() {
        const realFetch = window.fetch;
        const realSetInterval = window.setInterval;
        let loads = 0, deadPoll = false;
        window.fetch = /** @type {typeof fetch} */ (/** @type {unknown} */ (() => {
            loads += 1;
            return deadPoll
                ? Promise.reject(new Error('network down'))
                : Promise.resolve({ ok: true, text: () => Promise.resolve(JSON.stringify({ instances: [], items: [] })) });
        }));
        const chip = sanityKit.mustFind(document, CHIP_SELECTOR, CHIP_LABEL);
        const digits = chip instanceof HTMLButtonElement ? chip.querySelector('.countdown-chip-digits') : null;
        if (!(chip instanceof HTMLButtonElement) || !(digits instanceof HTMLElement)) throw new Error('notifications sanity: chip markup missing');
        let tickFn = /** @type {() => void} */ (() => {});
        window.setInterval = fn => { tickFn = /** @type {() => void} */ (fn); return 0; };
        const savedChip = countdownChip;
        countdownChip = bindCountdownChip();
        try {
            console.assert(digits.textContent === POLL_SECONDS + 's' && chip.firstElementChild instanceof SVGElement,
                'chip: start paints the full period and the icon survives (digits wired, not the button)');
            for (let i = 0; i < POLL_SECONDS; i += 1) tickFn();
            await new Promise(r => setTimeout(r, 0));
            console.assert(loads >= 1 && digits.textContent === POLL_SECONDS + 's' && !chip.classList.contains('is-failed'),
                'chip: a good poll repaints the full period');
            deadPoll = true;
            for (let i = 0; i < POLL_SECONDS; i += 1) tickFn();
            await new Promise(r => setTimeout(r, 0));
            console.assert(chip.classList.contains('is-failed') && digits.textContent === '--',
                'chip: a dead poll wears the failed pose (danger ink, digits --)');
            countdownChip.reset();
            console.assert(!chip.classList.contains('is-failed') && digits.textContent === POLL_SECONDS + 's',
                'chip: reset repaints and clears the failure');
        } finally {
            window.setInterval = realSetInterval;
            window.fetch = realFetch;
            countdownChip = savedChip;
        }
        console.log('OK: checkCountdownChip');
    }

    const PROBE_INPUT_TAG = 'input';

    /** @returns {KeyboardEvent} */
    function pressSlash() {
        console.assert(SLASH_KEY.length === 1, 'filter: SLASH_KEY must be a single character');
        const event = new KeyboardEvent(KEYDOWN_EVENT, { key: SLASH_KEY, cancelable: true });
        onGlobalKey(event);
        return event;
    }

    /** @param {HTMLInputElement} input */
    function assertDesktopInputIgnoresSlash(input) {
        console.assert(document.activeElement === input && !pressSlash().defaultPrevented,
            `filter: / focuses ${FILTER_INPUT_SELECTOR} and does not hijack typing`);
    }

    function assertPhoneInputIgnoresSlash() {
        const probe = document.createElement(PROBE_INPUT_TAG);
        document.body.append(probe);
        try {
            probe.focus();
            console.assert(document.activeElement === probe, 'filter: probe input must accept focus');
            console.assert(!pressSlash().defaultPrevented, 'filter: / inside an input is not hijacked');
        } finally { probe.remove(); }
    }

    /** @param {HTMLInputElement} input */
    function assertSlashInInput(input) {
        console.assert(input.isConnected && !input.disabled, 'filter: assertSlashInInput expects a connected enabled input');
        const mode = sanityKit.mode();
        switch (mode) {
            case DESKTOP: assertDesktopInputIgnoresSlash(input); return;
            case PHONE: assertPhoneInputIgnoresSlash(); return;
        }
        unhandledMode(mode);
    }

    /** @param {HTMLInputElement} input */
    function assertSlashOpensDeck(input) {
        console.assert(!headerKit.isOpen(extRow()) && document.activeElement !== input, 'filter: shortcut check starts with deck closed and input blurred');
        console.assert(pressSlash().defaultPrevented && headerKit.isOpen(extRow()), 'filter: / outside an input opens the deck');
        assertSlashInInput(input);
    }

    /** @param {HTMLInputElement} input @param {boolean} wasDisabled */
    function restoreFilterInput(input, wasDisabled) {
        input.blur();
        input.disabled = wasDisabled;
        closeRow();
    }

    function checkSlashShortcut() {
        const input = filterInput();
        const wasDisabled = input.disabled;
        input.disabled = false;
        input.blur();
        try { assertSlashOpensDeck(input); }
        finally { restoreFilterInput(input, wasDisabled); }
        console.log('OK: checkSlashShortcut');
    }

    const checkViewSwitch = viewSwitchKit.mount();
    console.assert(typeof checkViewSwitch === 'function', 'notifications: viewSwitchKit.mount() must return the sanity check function');

    // MARK: the sheet's focus return — a close lands focus on the seat, never on the page
    const ESCAPE_KEY = 'Escape';
    const FILTER_CLEAR = `.${FILTER_CLEAR_CLASS}`;
    const SHEET_TRANSITION_SUSPENDED = 'none';
    // the 180ms open transition does not advance through the gate's rAF yields — the virtual clock jumps on a timer
    const FOCUS_LAND_TIMEOUT_MS = 5000;
    const FILTER_FIXTURE = {
        kind: 'node_run', node_id: 'n1', success: true, took: 1, ended_at: 1, read: false,
        id: 'r1', instance_path: '/x/deep/project', title: 'deploy-migration', prompt: null,
    };
    const FILTER_FIXTURE_QUERY = 'deploy';

    // the door's clock advances timers, never a css transition — the probe reads the sheet's settled pose
    /** @param {HTMLElement} row @param {() => void} probe */
    function withSheetTransitionSuspended(row, probe) {
        console.assert(row instanceof HTMLElement && typeof probe === 'function', 'withSheetTransitionSuspended: expects row element and probe callback');
        const clear = filterXBtn();
        const liveRow = row.style.transition, liveClear = clear.style.transition;
        row.style.transition = SHEET_TRANSITION_SUSPENDED;
        clear.style.transition = SHEET_TRANSITION_SUSPENDED;
        try { probe(); } finally { row.style.transition = liveRow; clear.style.transition = liveClear; }
    }

    /** @param {string} val */
    function syncInputValue(val) {
        console.assert(typeof val === 'string', 'syncInputValue: expects a string value');
        const input = filterInput();
        input.value = val;
        trimFilter(input);
        console.assert(input.value === val, 'syncInputValue: input value must match synced string');
    }

    /** @param {HTMLElement} target */
    function pressEscapeOn(target) { target.dispatchEvent(new KeyboardEvent(KEYDOWN_EVENT, { key: ESCAPE_KEY, bubbles: true, cancelable: true })); }

    function paintFilterFixture() {
        console.assert(FILTER_FIXTURE.title.includes(FILTER_FIXTURE_QUERY),
            'deck: the fixture answers its own query — the sheet paints an armed #filter-x');
        items = [{ ...FILTER_FIXTURE }];
        query = FILTER_FIXTURE_QUERY;
        syncInputValue(FILTER_FIXTURE_QUERY);
        render();
    }

    /** @returns {Promise<void>} */
    async function checkSheetFocusReturn() {
        const row = extRow(), seat = extSeat();
        console.assert(!headerKit.isOpen(row),
            'deck: the focus probe starts from a closed sheet — an open one turns setOpen(true) into a no-op and the claim vacuous');
        const saved = { items, query, selectedType };
        try {
            withSheetTransitionSuspended(row, () => assertFocusPerPose(row, seat));
            await assertOpenHandoff(row, seat);
        } finally {
            restoreSheetFocus(seat, saved);
        }
        console.log('OK: checkSheetFocusReturn');
    }

    /** @param {HTMLElement} seat @param {{ items: object[], query: string, selectedType: TypeFilter }} saved */
    function restoreSheetFocus(seat, saved) {
        seat.focus(); // a deferred focus that leaked across a check boundary lands on the seat, never on the page
        restoreDeck(saved);
    }

    /** @param {HTMLElement} row @param {HTMLElement} seat @returns {Promise<void>} */
    async function assertOpenHandoff(row, seat) {
        const mode = sanityKit.mode();
        switch (mode) {
            case PHONE: return assertPhoneOpenHandoff(row, seat);
            case DESKTOP: return; // the docked pose keeps the immediate sync focus — the open handoff is the phone's alone
        }
        return unhandledMode(mode);
    }

    /** @param {HTMLElement} row @param {HTMLElement} seat @returns {Promise<void>} */
    async function assertPhoneOpenHandoff(row, seat) {
        console.assert(row instanceof HTMLElement && seat instanceof HTMLElement, 'assertPhoneOpenHandoff: expects row and seat elements');
        paintFilterFixture();
        const input = filterInput();
        /** @type {(pose: { visibility: string, opacity: number }) => void} */
        let resolveLand;
        const landed = new Promise(resolve => { resolveLand = resolve; });
        const onFocusIn = () => {
            const pose = getComputedStyle(row);
            resolveLand({ visibility: pose.visibility, opacity: parseFloat(pose.opacity) });
        };
        input.addEventListener('focusin', onFocusIn, { once: true });
        try {
            headerKit.setOpen(row, true);
            console.assert(document.activeElement !== input,
                'deck: the deferred open-side focus has not landed the same frame the sheet opens — the claim below would be vacuous');
            const pose = await Promise.race([landed, waitGrace().then(() => null)]);
            if (pose === null) {
                console.assert(false, 'deck: the deferred open-side focus never landed — the phone handoff must defer focus to the frame after the sheet settles visible');
            } else {
                console.assert(isSettledPose(pose),
                    `deck: the focus landed on a settled sheet — the pose at focus time was visibility=${pose.visibility} opacity=${pose.opacity}`);
            }
            closeThroughRealPath(row, seat);
        } finally {
            input.removeEventListener('focusin', onFocusIn);
        }
    }

    /** @returns {Promise<void>} */
    function waitGrace() {
        return new Promise(resolve => setTimeout(resolve, FOCUS_LAND_TIMEOUT_MS));
    }

    /** @param {HTMLElement} row @param {HTMLElement} seat */
    function closeThroughRealPath(row, seat) {
        pressEscapeOn(filterXBtn());
        console.assert(!headerKit.isOpen(row) && document.activeElement === seat,
            'deck: Escape on the clear seat inside the open sheet closes it and lands focus on the seat, never on the page');
    }

    /** @param {{ items: object[], query: string, selectedType: TypeFilter }} saved */
    function restoreDeck(saved) {
        assertTypeValue(saved.selectedType, 'restoreDeck');
        clearPendingAnnounce();
        ({ items, query, selectedType } = saved);
        syncInputValue(saved.query);
        syncTypeBar();
        render();
        clearListFade();
        closeRow();
    }

    function clearListFade() {
        sanityKit.mustFind(document, '#list', SEAT_LABEL).classList.remove(LIST_FADE_CLASS);
    }

    /** @param {HTMLElement} row @param {HTMLElement} seat */
    function assertFocusPerPose(row, seat) {
        const mode = sanityKit.mode();
        switch (mode) {
            case PHONE: return assertPhoneFocusReturns(row, seat);
            case DESKTOP: return assertDockedSheetSeals(row, seat);
        }
        unhandledMode(mode);
    }

    /** @param {HTMLElement} row */
    function escapeFromClearSeat(row) {
        paintFilterFixture();
        headerKit.setOpen(row, true);
        const clear = filterXBtn();
        clear.focus();
        console.assert(document.activeElement === clear,
            'deck: #filter-x holds focus in the open sheet — the probe is focusable, so the claim below proves something');
        pressEscapeOn(clear);
    }

    /** @param {HTMLElement} row @param {HTMLElement} seat */
    function assertPhoneFocusReturns(row, seat) {
        escapeFromClearSeat(row);
        console.assert(!headerKit.isOpen(row) && document.activeElement === seat,
            'deck: Escape inside the sheet closes it and lands focus on the seat, never on the page');
    }

    /** @param {HTMLElement} row @param {HTMLElement} seat */
    function assertDockedSheetSeals(row, seat) {
        escapeFromClearSeat(row);
        console.assert(getComputedStyle(seat).display === SEAT_DOCKED_DISPLAY && !row.contains(document.activeElement),
            'deck: the docked pose hides the seat and leaves no focus inside the closed sheet');
    }

    // MARK: type filter sanity
    const TYPE_FIXTURE_INSTANCE = '/tmp/demo';
    const FIXTURE_IDS = Object.freeze({ IDEA: 't1', WORKFLOW: 't2', FOLLOW_UP: 't3', GRAPH: 't4', UNKNOWN: 't5' });
    const UNREAD_FIXTURE_IDS = Object.freeze({ GRAPH_1: 'u1', GRAPH_2: 'u2', IDEA: 'u3', WORKFLOW: 'u4', FOLLOW_UP: 'u5' });
    const EXPECTED_ALL_UNREAD_COUNT = 3;
    const EXPECTED_GRAPH_UNREAD_COUNT = 2;
    const EXPECTED_IDEA_UNREAD_COUNT = 1;
    const UNKNOWN_WIRE_KIND = 'future_kind';
    const INVALID_TYPE_BOGUS = 'bogus';
    const INVALID_TYPE_PROTO = '__proto__';
    const TYPE_BAR_ROLE = 'group';
    const ROLE_ATTR = 'role';
    const ARIA_LABEL_ATTR = 'aria-label';
    const ARIA_HIDDEN_ATTR = 'aria-hidden';
    const SVG_WIDTH_ATTR = 'width';
    const SVG_HEIGHT_ATTR = 'height';
    const TYPE_BTN_SIZE = 'sm';
    const ALL_TYPES_LABEL = 'All';
    const ARIA_SELECTED = 'aria-selected';
    const NOTIF_ROW_SELECTOR = '.notif';
    const TEMPLATE_TAG = 'template';
    const SVG_TAG = 'svg';
    const BTN_TAG = 'button';
    const BTN_TYPE = 'button';
    const BTN_CLASS = 'btn';
    const VISIBLE_CLASS = 'visible';
    const FULL_OPACITY = '1';
    const FLEX_WRAP_VALUE = 'wrap';
    const AFTER_PSEUDO = '::after';
    const BOTH_SIDES_FACTOR = 2;
    const DESKTOP_SM_BTN_PX = 28;
    const PHONE_TYPE_GAP_PX = 12;
    const SINGLE_MATCH_COUNT = 1;
    const DUAL_MATCH_COUNT = 2;
    const ZERO_COUNT = 0;
    const TYPE_QUERY_DEPLOY = 'deploy';
    const TYPE_QUERY_FIX = 'fix';
    const TYPE_QUERY_MISS = 'z';
    const TYPE_QUERY_BUILD = 'build';
    const TYPE_QUERY_BLANK = '   ';
    const HOSTILE_QUERY = '<img/onerror=1>';
    const ESCAPED_HOSTILE_QUERY = '&lt;img/onerror=1&gt;';
    const DOUBLE_ESCAPED_FRAGMENT = '&amp;lt;';
    const RAW_HOSTILE_FRAGMENT = '<img/onerror';
    const EXPECTED_STATUS_SUMMARY = 'Showing 1 of 4';
    const EXPECTED_STATUS_UNREAD = '1 unread hidden';
    const EXPECTED_UNREAD_HINT = '1 unread hidden by this filter.';
    const EXPECTED_ONE_IDEA_ANNOUNCE = 'Showing 1 idea notification';
    const TEST_URL_ORIGIN = 'http://x/';
    const PHONE_HIT_FLOOR_PX = 44;
    const HIT_BLEED_TOLERANCE_PX = 0.5;
    const SVG_GEO_ATTRS = ['d', 'points', 'cx', 'cy', 'r'];
    const TYPE_BTN_FACE_RULE = /\.ntf-type-btn\b|\.ntf-types\s+button\b/;
    const ACCENT_TOKEN = '--btn-accent-fill';
    const GLYPH_INK_TOKEN = '--btn-glyph-ink';
    /** @type {Set<Kind>} */ const WORKFLOW_ONLY_KINDS = new Set([KIND.WORKFLOW, KIND.SESSION_RUN]);

    function makeTypeFixture() {
        const base = { instance_path: TYPE_FIXTURE_INSTANCE, success: true, ended_at: Date.now() };
        return [
            { ...base, id: FIXTURE_IDS.IDEA, kind: KIND.IDEA_DONE, title: 'ship idea', read: false },
            { ...base, id: FIXTURE_IDS.WORKFLOW, kind: KIND.WORKFLOW, session: FIXTURE_IDS.WORKFLOW, title: 'deploy release', read: false },
            { ...base, id: FIXTURE_IDS.FOLLOW_UP, kind: KIND.SESSION_RUN, session: FIXTURE_IDS.FOLLOW_UP, node_id: FIXTURE_IDS.FOLLOW_UP, title: 'deploy follow-up', read: true },
            { ...base, id: FIXTURE_IDS.GRAPH, kind: KIND.NODE_RUN, node_id: FIXTURE_IDS.GRAPH, title: 'build graph', read: true },
        ];
    }

    function makeUnknownKindRow() {
        return { id: FIXTURE_IDS.UNKNOWN, kind: UNKNOWN_WIRE_KIND, title: 'x', instance_path: TYPE_FIXTURE_INSTANCE, success: true, ended_at: Date.now(), read: true };
    }

    function unreadFixture() {
        const base = { instance_path: TYPE_FIXTURE_INSTANCE, success: true, ended_at: Date.now() };
        return [
            { ...base, id: UNREAD_FIXTURE_IDS.GRAPH_1, kind: KIND.NODE_RUN, node_id: UNREAD_FIXTURE_IDS.GRAPH_1, title: 'build graph 1', read: false },
            { ...base, id: UNREAD_FIXTURE_IDS.GRAPH_2, kind: KIND.NODE_RUN, node_id: UNREAD_FIXTURE_IDS.GRAPH_2, title: 'build graph 2', read: false },
            { ...base, id: UNREAD_FIXTURE_IDS.IDEA, kind: KIND.IDEA_DONE, title: 'ship idea', read: false },
            { ...base, id: UNREAD_FIXTURE_IDS.WORKFLOW, kind: KIND.WORKFLOW, session: UNREAD_FIXTURE_IDS.WORKFLOW, title: 'deploy release', read: true },
            { ...base, id: UNREAD_FIXTURE_IDS.FOLLOW_UP, kind: KIND.SESSION_RUN, session: UNREAD_FIXTURE_IDS.FOLLOW_UP, node_id: UNREAD_FIXTURE_IDS.FOLLOW_UP, title: 'deploy follow-up', read: true },
        ];
    }

    /** @returns {number} */
    function rowCount() { return listSeat().querySelectorAll(NOTIF_ROW_SELECTOR).length; }

    /** @param {() => void} fn @returns {boolean} */
    function threw(fn) {
        console.assert(typeof fn === 'function', 'threw: expects a callback function');
        try {
            fn();
            return false;
        } catch {
            return true;
        }
    }

    /** @param {HTMLElement} el @returns {string} */
    function seatText(el) {
        console.assert(el instanceof HTMLElement, 'seatText: expects an HTMLElement');
        if (el.textContent === null) throw new Error('type bar: seat textContent is null');
        return el.textContent.replace(/\s+/g, ' ').trim();
    }

    /** @param {{ items: object[], query: string, selectedType: TypeFilter, href: string }} saved */
    function restoreSavedDeck(saved) {
        history.replaceState(null, '', saved.href);
        restoreDeck(saved);
    }

    /** @template T @param {() => T} body @returns {T} */
    function withSavedDeck(body) {
        console.assert(typeof body === 'function', 'withSavedDeck: expects callback function');
        const saved = { items, query, selectedType, href: location.href };
        try { return body(); } finally { restoreSavedDeck(saved); }
    }

    function checkTypePredicates() {
        assertTypeValidation();
        assertTypeFailLoud();
        assertFilterScopeTruthTable();
        assertWhitespaceQueryCanonical();
        assertKindBucketsPartition();
        assertTypeAndQueryCompose();
        console.log('OK: type predicates');
    }

    function assertFilterScopeTruthTable() {
        console.assert(filterScope([], ALL_TYPES).kind === SCOPE.NONE && filterScope([], KIND.WORKFLOW).kind === SCOPE.TYPE,
            'type predicates: filterScope resolves none and type arms');
        console.assert(filterScope([TYPE_QUERY_FIX], ALL_TYPES).kind === SCOPE.QUERY && filterScope([TYPE_QUERY_FIX], KIND.WORKFLOW).kind === SCOPE.BOTH,
            'type predicates: filterScope resolves query and both arms');
    }

    function assertWhitespaceQueryCanonical() {
        const blank = queryTokens(TYPE_QUERY_BLANK);
        console.assert(blank.length === ZERO_COUNT && filterScope(blank, KIND.IDEA_DONE).kind === SCOPE.TYPE,
            'type predicates: whitespace query canonicalizes to empty tokens and SCOPE.TYPE');
        console.assert(visibleItems(makeTypeFixture(), blank, KIND.IDEA_DONE).length === SINGLE_MATCH_COUNT,
            'type predicates: visibleItems ignores blank query tokens');
    }

    function assertTypeValidation() {
        console.assert(normalizeType(KIND.IDEA_DONE) === KIND.IDEA_DONE && normalizeType(INVALID_TYPE_PROTO) === ALL_TYPES && normalizeType(INVALID_TYPE_BOGUS) === ALL_TYPES,
            'type predicates: normalizeType accepts closed KINDS only');
        console.assert(kindKey({ kind: UNKNOWN_WIRE_KIND }) === DEFAULT_KIND && typeLabel(KIND.SESSION_RUN) === KINDS.session_run.filterLabel,
            'type predicates: unknown kind falls back to node_run and typeLabel reads KINDS');
    }

    function assertTypeFailLoud() {
        const bad = /** @type {any} */ (INVALID_TYPE_BOGUS);
        const empty = /** @type {any} */ (ALL_TYPES);
        console.assert(threw(() => applyType(bad)) && threw(() => adoptType(bad)),
            'type fail-loud: internal setters throw on non-Kind values instead of silently recovering');
        console.assert(threw(() => typeNoun(empty)) && threw(() => typeLabel(bad)) && threw(() => typeUrlParam(bad)) && threw(() => matchesType(makeUnknownKindRow(), bad)),
            'type fail-loud: exhaustive Kind and TypeFilter switches throw on invalid values');
        console.assert(threw(() => noMatchHtml([], ALL_TYPES)) && threw(() => resolveNoMatch(bad)) && threw(() => noMatchAction(bad)) && threw(() => shouldFadeOnClear(true, false, bad)) && threw(() => kindIcons('<circle/>', bad)),
            'type fail-loud: noMatch, transition, and icon paint switches throw on invalid inputs');
    }

    function assertKindBucketsPartition() {
        const list = [...makeTypeFixture(), makeUnknownKindRow()];
        const counts = allKinds().map(kind => list.filter(n => matchesType(n, kind)).length);
        console.assert(counts.reduce((a, b) => a + b, ZERO_COUNT) === list.length,
            'type predicates: 4 kind buckets partition the full list without orphans');
    }

    function assertTypeAndQueryCompose() {
        const list = makeTypeFixture();
        console.assert(visibleItems(list, [TYPE_QUERY_DEPLOY], KIND.WORKFLOW).length === SINGLE_MATCH_COUNT
            && visibleItems(list, [TYPE_QUERY_DEPLOY], ALL_TYPES).length === DUAL_MATCH_COUNT,
            'type predicates: visibleItems composes type AND query orthogonally');
    }

    function checkTypeBarContract() {
        assertTypeBarMount(typeBar());
        assertTypeBarSeats(typeButtons());
        assertTypeBarIconParity();
        assertSingleBindGuard();
        console.log('OK: type bar contract');
    }

    /** @param {string} markup @returns {SVGElement} */
    function parseSvgMarkup(markup) {
        console.assert(typeof markup === 'string' && markup.length > 0, 'parseSvgMarkup: expects non-empty SVG markup');
        const tpl = document.createElement(TEMPLATE_TAG);
        tpl.innerHTML = markup;
        const svg = tpl.content.querySelector(SVG_TAG);
        if (!(svg instanceof SVGElement)) throw new Error('type bar: expected <svg> in KINDS icon markup');
        return svg;
    }

    /** @param {Element} el @returns {string} */
    function svgShapeKey(el) {
        console.assert(el instanceof Element, 'svgShapeKey: expects a DOM Element');
        const attrs = SVG_GEO_ATTRS.filter(a => el.hasAttribute(a)).map(a => `${a}=${el.getAttribute(a)}`);
        return `${el.tagName.toLowerCase()}:${attrs.join(',')}`;
    }

    /** @param {SVGElement} svg @returns {string} */
    function svgGeoSignature(svg) {
        console.assert(svg instanceof SVGElement && svg.children.length > 0, 'svgGeoSignature: expects non-empty <svg>');
        return [...svg.children].map(svgShapeKey).join('|');
    }

    /** @param {Kind} kind */
    function assertKindIconParity(kind) {
        const btnSvg = typeBtn(kind).querySelector(SVG_TAG);
        const meta = kindEntry(kind);
        const rowSvg = parseSvgMarkup(meta.icon), emptySvg = parseSvgMarkup(meta.emptyIcon);
        console.assert(btnSvg instanceof SVGElement && btnSvg.getAttribute(ARIA_HIDDEN_ATTR) === TYPE_BAR.ARIA_TRUE && rowSvg.getAttribute(ARIA_HIDDEN_ATTR) === TYPE_BAR.ARIA_TRUE,
            `type bar: ${kind} button and row icons carry aria-hidden="true"`);
        console.assert(btnSvg instanceof SVGElement && svgGeoSignature(btnSvg) === svgGeoSignature(rowSvg) && svgGeoSignature(rowSvg) === svgGeoSignature(emptySvg),
            `type bar: ${kind} SVG geometry matches across button, row, and empty state`);
        console.assert(!emptySvg.hasAttribute(SVG_WIDTH_ATTR) && !emptySvg.hasAttribute(SVG_HEIGHT_ATTR), `type bar: ${kind} emptyIcon omits fixed dimensions`);
    }

    function assertTypeBarIconParity() {
        allKinds().forEach(assertKindIconParity);
    }

    function assertSingleBindGuard() {
        console.assert(typeBarBound && threw(bindTypeBar), 'type bar: bindTypeBar runs once and throws on re-bind');
    }

    /** @param {HTMLElement} bar */
    function assertTypeBarMount(bar) {
        console.assert(bar instanceof HTMLElement, 'assertTypeBarMount: expects bar HTMLElement');
        console.assert(!extRow().contains(bar) && !listSeat().contains(bar),
            'type bar: mounted outside #ntf-ext and #list');
        const label = bar.getAttribute(ARIA_LABEL_ATTR);
        console.assert(bar.getAttribute(ROLE_ATTR) === TYPE_BAR_ROLE && label !== null && label.length > 0,
            'type bar: wears role="group" and aria-label');
    }

    /** @param {HTMLButtonElement} btn @returns {string} */
    function seatExpectedText(btn) {
        console.assert(btn instanceof HTMLButtonElement, 'seatExpectedText: expects an HTMLButtonElement');
        const type = seatType(btn);
        const count = unreadCountFor(type);
        const label = type === ALL_TYPES ? ALL_TYPES_LABEL : typeLabel(type);
        return count > 0 ? `${label}${countText(count)}` : label;
    }

    /** @param {HTMLButtonElement[]} btns */
    function assertTypeBarSeats(btns) {
        console.assert(Array.isArray(btns) && btns.length > 0, 'assertTypeBarSeats: expects non-empty buttons array');
        const typed = btns.map(seatType).filter(isKind);
        console.assert(typed.length === allKinds().length && new Set(typed).size === typed.length,
            'type bar: non-empty data-type seats match KINDS 1-to-1');
        console.assert(btns.every(b => b.dataset.size === TYPE_BTN_SIZE && b.hasAttribute(TYPE_BAR.ARIA_PRESSED) && !b.hasAttribute(ARIA_SELECTED)),
            'type bar: every seat is .btn[data-size="sm"] with aria-pressed');
        console.assert(seatType(btns[0]) === ALL_TYPES && seatText(btns[0]) === seatExpectedText(btns[0]), 'type bar: first seat is All');
        console.assert(typed.map(k => typeBtn(k)).every(btn => seatText(btn) === seatExpectedText(btn)), 'type bar: seat labels match KINDS, counts included');
    }

    function assertTypeSwitchClicks() {
        assertTypeClickFilters(KIND.IDEA_DONE, 'type flow: clicking Ideas filters to 1 idea row');
        assertTypeClickFilters(KIND.WORKFLOW, 'type flow: clicking Workflows isolates workflow from session_run');
        assertTypeClickFilters(KIND.NODE_RUN, 'type flow: clicking Graphs filters to 1 node_run row');
        assertTypeClickFilters(KIND.SESSION_RUN, 'type flow: clicking Workflows: follow-ups isolates session_run');
        typeBtn(KIND.SESSION_RUN).click();
        console.assert(selectedType === KIND.SESSION_RUN, 'type flow: tapping active seat is idempotent');
    }

    /** @param {Kind} kind @param {string} what */
    function assertTypeClickFilters(kind, what) {
        typeBtn(kind).click();
        console.assert(selectedType === kind && isSeatPressed(typeBtn(kind)) && rowCount() === SINGLE_MATCH_COUNT, what);
    }

    function assertFilterXKeepsType() {
        applyType(KIND.WORKFLOW);
        applyQuery(TYPE_QUERY_DEPLOY);
        onFilterXClick();
        console.assert(query === '' && selectedType === KIND.WORKFLOW && isSeatPressed(typeBtn(KIND.WORKFLOW)),
            'type flow: #filter-x clears query while preserving selectedType');
    }

    function assertSheetCloseKeepsType() {
        applyQuery(TYPE_QUERY_DEPLOY);
        headerKit.setOpen(extRow(), true);
        extSeat().click();
        console.assert(query === '' && selectedType === KIND.WORKFLOW,
            'type flow: closing phone sheet clears query while preserving selectedType');
    }

    function assertTypeClearBoundaries() {
        assertFilterXKeepsType();
        assertSheetCloseKeepsType();
        clearFilter();
        console.assert(query === '' && selectedType === ALL_TYPES && !extRow().contains(document.activeElement),
            'type flow: clearFilter resets both and never traps focus in closed sheet');
    }

    function assertTypePollPreservesSelection() {
        items = [...items];
        render();
        console.assert(selectedType === KIND.SESSION_RUN && rowCount() === SINGLE_MATCH_COUNT,
            'type flow: 30s poll re-render preserves selectedType');
    }

    function assertEmptyDatasetTypeBar() {
        items = [];
        adoptType(ALL_TYPES);
        render();
        console.assert(typeButtons().every(b => b.disabled), 'type flow: empty dataset disables all 5 seats');
        typeBtn(KIND.WORKFLOW).click();
        console.assert(selectedType === ALL_TYPES && getComputedStyle(typeBtn(ALL_TYPES)).opacity === FULL_OPACITY
            && getComputedStyle(typeBtn(KIND.IDEA_DONE)).opacity !== FULL_OPACITY, 'type flow: pressed All stays opaque, disabled seats ignore clicks');
        assertEmptyDatasetEscapeHatch();
    }

    function assertEmptyDatasetEscapeHatch() {
        adoptType(KIND.IDEA_DONE);
        render();
        console.assert(typeButtons().every(b => !b.disabled), 'type flow: empty dataset with active type keeps seats enabled');
        typeBtn(ALL_TYPES).click();
        console.assert(selectedType === ALL_TYPES && typeButtons().every(b => b.disabled),
            'type flow: escaping empty active type to All disables all seats');
    }

    function assertEscapeKeepsType() {
        const input = filterInput();
        applyType(KIND.WORKFLOW);
        syncInputValue(TYPE_QUERY_DEPLOY);
        applyQuery(TYPE_QUERY_DEPLOY);
        onFilterKey({ key: ESCAPE_KEY, target: input, preventDefault() {} });
        console.assert(query === '' && selectedType === KIND.WORKFLOW, 'type flow: Escape clears query only');
        assertEmptyEscapeClosesSheet(input);
    }

    /** @param {HTMLInputElement} input */
    function assertEmptyEscapeClosesSheet(input) {
        headerKit.setOpen(extRow(), true);
        onFilterKey({ key: ESCAPE_KEY, target: input, preventDefault() {} });
        console.assert(!headerKit.isOpen(extRow()) && selectedType === KIND.WORKFLOW, 'type flow: Escape on empty closes sheet, keeps type');
    }

    function assertMarkReadKeepsType() {
        const realBeacon = navigator.sendBeacon;
        navigator.sendBeacon = () => true;
        try {
            applyType(KIND.WORKFLOW);
            markRead({ kind: KIND.WORKFLOW, ref: FIXTURE_IDS.WORKFLOW, inst: TYPE_FIXTURE_INSTANCE });
            console.assert(selectedType === KIND.WORKFLOW && rowCount() === SINGLE_MATCH_COUNT && markAllBtn().classList.contains(VISIBLE_CLASS),
                'type flow: markRead preserves selectedType and #mark-all reflects unread in hidden types');
        } finally { navigator.sendBeacon = realBeacon; }
    }

    function runTypeSelectionSteps() {
        items = makeTypeFixture();
        render();
        assertTypeSwitchClicks();
        assertTypePollPreservesSelection();
        assertTypeClearBoundaries();
        assertEscapeKeepsType();
        assertMarkReadKeepsType();
        assertEmptyDatasetTypeBar();
    }

    function checkTypeSelectionFlow() {
        withSavedDeck(runTypeSelectionSteps);
        console.log('OK: type selection flow');
    }

    function assertTypeOnlyShowAllClick() {
        applyType(KIND.IDEA_DONE);
        sanityKit.mustFind(listSeat(), FILTER_CLEAR, TYPE_BAR.CHECK).click();
        console.assert(selectedType === ALL_TYPES && query === '' && document.activeElement === typeBtn(ALL_TYPES),
            'type actions: clicking Show all clears type and focuses All');
    }

    function assertCombinedShowInAllClick() {
        applyType(KIND.IDEA_DONE);
        applyQuery(TYPE_QUERY_DEPLOY);
        const btn = sanityKit.mustFind(listSeat(), `.${FILTER_SHOW_ALL_CLASS}`, TYPE_BAR.CHECK);
        console.assert(seatText(btn) === ACTION_SHOW_IN_ALL, 'type actions: combined empty with other matches offers Show in All');
        btn.click();
        console.assert(selectedType === ALL_TYPES && query === TYPE_QUERY_DEPLOY && rowCount() === DUAL_MATCH_COUNT
            && document.activeElement === typeBtn(ALL_TYPES), 'type actions: Show in All preserves query, surfaces matches, focuses All');
    }

    function assertCombinedClearFocusMatrix() {
        applyType(KIND.IDEA_DONE);
        applyQuery(TYPE_QUERY_MISS);
        closeRow();
        sanityKit.mustFind(listSeat(), FILTER_CLEAR, TYPE_BAR.CHECK).click();
        const wantFocus = canFocusFilterInput() ? filterInput() : typeBtn(ALL_TYPES);
        console.assert(selectedType === ALL_TYPES && query === '' && document.activeElement === wantFocus,
            'type actions: Clear filter focuses input when reachable, else falls back to All');
    }

    function assertWhitespaceClearFocus() {
        query = TYPE_QUERY_BLANK;
        adoptType(KIND.IDEA_DONE);
        clearFilter();
        console.assert(document.activeElement === typeBtn(ALL_TYPES),
            'type actions: whitespace-only query clear agrees with SCOPE.TYPE and focuses All');
    }

    function runTypeZeroMatchActions() {
        items = makeTypeFixture().filter(n => WORKFLOW_ONLY_KINDS.has(n.kind));
        render();
        assertTypeOnlyShowAllClick();
        assertCombinedShowInAllClick();
        assertCombinedClearFocusMatrix();
        assertWhitespaceClearFocus();
    }

    function checkTypeZeroMatchActions() {
        withSavedDeck(runTypeZeroMatchActions);
        console.log('OK: type zero-match actions');
    }

    function assertStatusPlacementAndStability() {
        const status = sanityKit.mustFind(document, FILTER_STATUS_SELECTOR, TYPE_BAR.CHECK);
        console.assert(!extRow().contains(status) && !listSeat().contains(status)
            && (typeBar().compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
            'type status: #filter-status sits outside #ntf-ext/#list and directly after #type-bar');
        const y0 = typeBar().getBoundingClientRect().top;
        typeBtn(KIND.WORKFLOW).click();
        console.assert(Math.abs(typeBar().getBoundingClientRect().top - y0) <= MEASURE_TOLERANCE_PX,
            'type status: toggling type causes zero vertical jump on #type-bar');
    }

    /** @param {HTMLElement} status */
    function assertPhoneClearHeight(status) {
        console.assert(sanityKit.mustFind(status, FILTER_CLEAR, TYPE_BAR.CHECK).offsetHeight >= PHONE_HIT_FLOOR_PX,
            'type status: phone clear button clears 44px touch target');
    }

    /** @param {HTMLElement} status */
    function assertStatusClearTarget(status) {
        const mode = sanityKit.mode();
        switch (mode) {
            case DESKTOP: return;
            case PHONE: return assertPhoneClearHeight(status);
        }
        unhandledMode(mode);
    }

    function assertStatusContentAndTouchTarget() {
        const status = sanityKit.mustFind(document, FILTER_STATUS_SELECTOR, TYPE_BAR.CHECK);
        console.assert(!status.hidden && getComputedStyle(status).visibility === VISIBILITY_VISIBLE
            && status.innerHTML.includes(EXPECTED_STATUS_SUMMARY) && status.innerHTML.includes(EXPECTED_STATUS_UNREAD),
            'type status: visible with Showing 1 of 4 and 1 unread hidden even when #ntf-ext is closed');
        assertStatusClearTarget(status);
        applyQuery(TYPE_QUERY_MISS);
        console.assert(status.hidden === true, 'type status: hides when zero-match card owns recovery');
    }

    function checkTypeFilterStatus() {
        withSavedDeck(() => {
            items = makeTypeFixture();
            closeRow();
            render();
            assertStatusPlacementAndStability();
            assertStatusContentAndTouchTarget();
        });
        console.log('OK: type filter status');
    }

    function runTypeZeroMatchAndAnnounce() {
        items = makeTypeFixture().filter(n => WORKFLOW_ONLY_KINDS.has(n.kind));
        assertTypeOnlyEmptyCopy();
        assertCrossTypeHints();
        assertHostileQueryEscapes();
        assertUnreadAndCapHints();
        assertAnnounceWording();
        assertLiveAnnounceDom();
    }

    function checkTypeZeroMatchAndAnnounce() {
        withSavedDeck(runTypeZeroMatchAndAnnounce);
        console.log('OK: type zero-match and announce');
    }

    function assertTypeOnlyEmptyCopy() {
        const html = noMatchHtml([], KIND.IDEA_DONE);
        console.assert(html.includes('No idea notifications') && html.includes(ACTION_SHOW_ALL) && !html.includes(QUERY_HINT_LEAD),
            'type empty: type-only zero match uses calm copy and Show all');
    }

    function assertCrossTypeHints() {
        const two = noMatchHtml([TYPE_QUERY_DEPLOY], KIND.IDEA_DONE);
        console.assert(two.includes('2 matches in other types.') && two.includes(ACTION_SHOW_IN_ALL), 'type empty: plural cross-type hint offers Show in All');
        const saved = items;
        console.assert(saved.length >= DUAL_MATCH_COUNT, 'assertCrossTypeHints: expects at least 2 workflow fixtures');
        items = [saved[0]];
        const one = noMatchHtml([TYPE_QUERY_DEPLOY], KIND.IDEA_DONE);
        items = saved;
        console.assert(one.includes('1 match in other types.') && one.includes(ACTION_SHOW_IN_ALL), 'type empty: singular cross-type hint offers Show in All');
    }

    function assertHostileQueryEscapes() {
        const xss = noMatchHtml([HOSTILE_QUERY], KIND.WORKFLOW);
        console.assert(xss.includes(ESCAPED_HOSTILE_QUERY) && !xss.includes(RAW_HOSTILE_FRAGMENT) && !xss.includes(DOUBLE_ESCAPED_FRAGMENT),
            'type empty: hostile query is escaped once without double-escaping');
    }

    function assertCapHints() {
        const typeOnly = noMatchHtml([], KIND.IDEA_DONE);
        const both = noMatchHtml([TYPE_QUERY_MISS], KIND.IDEA_DONE);
        console.assert(typeOnly.includes(CAP_HINT_TYPE_ONLY) && !typeOnly.includes(CAP_HINT_SEARCH),
            'type empty: type-only cap hint omits search wording');
        console.assert(both.includes(CAP_HINT_SEARCH),
            'type empty: combined cap hint includes search wording');
    }

    function assertUnreadAndCapHints() {
        console.assert(noMatchHtml([], KIND.IDEA_DONE).includes(EXPECTED_UNREAD_HINT),
            'type empty: includes hidden unread hint');
        const savedCap = fetchCapReached;
        fetchCapReached = true;
        try { assertCapHints(); } finally { fetchCapReached = savedCap; }
    }

    function assertAnnounceWording() {
        console.assert(announceText(ZERO_COUNT, [], ALL_TYPES) === ''
            && announceText(SINGLE_MATCH_COUNT, [], KIND.IDEA_DONE) === EXPECTED_ONE_IDEA_ANNOUNCE
            && announceText(ZERO_COUNT, [TYPE_QUERY_MISS], KIND.WORKFLOW) === `No workflow results for “${TYPE_QUERY_MISS}”`,
            'type announce: covers idle, type-only, and combined states');
    }

    function assertLiveAnnounceDom() {
        announce([makeTypeFixture()[0]], [], KIND.IDEA_DONE);
        console.assert(sanityKit.mustFind(document, FILTER_LIVE_SELECTOR, TYPE_BAR.CHECK).textContent === EXPECTED_ONE_IDEA_ANNOUNCE, 'type announce: writes #filter-live');
        announceFilter([], []);
        const first = announceTimer;
        announceFilter([], []);
        console.assert(first !== NO_TIMER && announceTimer !== first, 'type announce: debounces by replacing prior timer');
        clearPendingAnnounce();
        console.assert(announceTimer === NO_TIMER, 'type announce: clearPendingAnnounce resets timer');
    }

    function runTypeUrlStateChecks() {
        assertReadFilterStateValidates();
        assertWriteFilterStateRoundTrip();
        assertWriteFilterStateDeletesAll();
        assertHistoryNotPolluted();
        assertTypeSeedOpensNoSheet();
        assertPopstateRoundTrip();
    }

    function checkTypeUrlState() {
        withSavedDeck(runTypeUrlStateChecks);
        console.log('OK: type url state');
    }

    /** @param {Record<string, string>} entries @returns {string} */
    function queryString(entries) { return `?${new URLSearchParams(entries)}`; }

    function assertReadFilterStateValidates() {
        const validUrl = new URL(queryString({ [URL_PARAM.TYPE]: KIND.SESSION_RUN }), TEST_URL_ORIGIN);
        const bogusUrl = new URL(queryString({ [URL_PARAM.TYPE]: INVALID_TYPE_BOGUS }), TEST_URL_ORIGIN);
        console.assert(
            readFilterState(validUrl).type === KIND.SESSION_RUN
            && readFilterState(bogusUrl).type === ALL_TYPES,
            'type url: readFilterState validates against KINDS');
    }

    function assertWriteFilterStateRoundTrip() {
        history.replaceState(null, '', queryString({ [URL_PARAM.INSTANCE]: TYPE_FIXTURE_INSTANCE }));
        writeFilterState(TYPE_QUERY_FIX, KIND.WORKFLOW);
        const params = new URLSearchParams(location.search);
        console.assert(
            params.get(URL_PARAM.INSTANCE) === TYPE_FIXTURE_INSTANCE
            && params.get(URL_PARAM.TYPE) === KIND.WORKFLOW
            && params.get(URL_PARAM.QUERY) === TYPE_QUERY_FIX,
            'type url: writeFilterState preserves ?instance= and writes both params');
    }

    function assertWriteFilterStateDeletesAll() {
        writeFilterState('', ALL_TYPES);
        const params = new URLSearchParams(location.search);
        console.assert(!params.has(URL_PARAM.TYPE) && !params.has(URL_PARAM.QUERY)
            && params.get(URL_PARAM.INSTANCE) === TYPE_FIXTURE_INSTANCE,
            'type url: All deletes ?type= cleanly while preserving ?instance=');
    }

    function assertHistoryNotPolluted() {
        items = makeTypeFixture();
        render();
        const before = history.length;
        typeBtn(KIND.WORKFLOW).click();
        typeBtn(ALL_TYPES).click();
        console.assert(history.length === before, 'type url: clicking type chips never pushes history entries');
    }

    function assertTypeSeedOpensNoSheet() {
        history.replaceState(null, '', queryString({ [URL_PARAM.INSTANCE]: TYPE_FIXTURE_INSTANCE, [URL_PARAM.TYPE]: KIND.IDEA_DONE }));
        closeRow();
        seedFilterFromUrl();
        console.assert(selectedType === KIND.IDEA_DONE && !headerKit.isOpen(extRow()),
            'type url: seeding ?type= never auto-opens phone search sheet');
    }

    function assertPopstateRoundTrip() {
        history.replaceState(null, '', queryString({ [URL_PARAM.INSTANCE]: TYPE_FIXTURE_INSTANCE, [URL_PARAM.TYPE]: KIND.NODE_RUN, [URL_PARAM.QUERY]: TYPE_QUERY_BUILD }));
        syncFilterFromUrl();
        console.assert(selectedType === KIND.NODE_RUN && query === TYPE_QUERY_BUILD
            && isSeatPressed(typeBtn(KIND.NODE_RUN)),
            'type url: popstate sync adopts both type and query');
        assertPopstateClearsQuery();
    }

    function assertPopstateClearsQuery() {
        closeRow();
        history.replaceState(null, '', queryString({ [URL_PARAM.INSTANCE]: TYPE_FIXTURE_INSTANCE, [URL_PARAM.TYPE]: KIND.IDEA_DONE }));
        syncFilterFromUrl();
        console.assert(selectedType === KIND.IDEA_DONE && query === '' && !headerKit.isOpen(extRow()),
            'type url: popstate sync clears query and keeps sheet closed for type-only URL');
    }

    /** @param {HTMLElement} kit @param {HTMLElement} seat */
    function mirrorTwinTokens(kit, seat) {
        console.assert(kit instanceof HTMLElement && seat instanceof HTMLElement, 'mirrorTwinTokens: expects kit and seat elements');
        const accentFill = seat.style.getPropertyValue(ACCENT_TOKEN).trim();
        if (accentFill === '') throw new Error('type face: the seat carries no --btn-accent-fill — every type seat wears its own accent inline');
        kit.style.setProperty(ACCENT_TOKEN, accentFill);
    }

    /** @param {HTMLElement} seat @returns {HTMLButtonElement} */
    function makeBareTypeBtn(seat) {
        console.assert(seat instanceof HTMLElement, 'makeBareTypeBtn: expects seat HTMLElement');
        const kit = Object.assign(document.createElement(BTN_TAG), { type: BTN_TYPE, className: BTN_CLASS });
        kit.dataset.size = TYPE_BTN_SIZE;
        mirrorTwinTokens(kit, seat);
        if (isSeatPressed(seat)) kit.setAttribute(TYPE_BAR.ARIA_PRESSED, TYPE_BAR.ARIA_TRUE);
        return kit;
    }

    /** @param {HTMLElement} seat @param {string[]} props @returns {string[]} */
    function driftBesideTypeBtn(seat, props) {
        console.assert(seat.isConnected && props.length > 0, 'driftBesideTypeBtn: expects connected seat and non-empty props');
        const kit = makeBareTypeBtn(seat);
        seat.after(kit);
        try {
            const a = getComputedStyle(seat);
            const b = getComputedStyle(kit);
            return props.filter(p => a.getPropertyValue(p) !== b.getPropertyValue(p));
        } finally { kit.remove(); }
    }

    function assertNoTypeBarCssFaceRules() {
        const rules = pageStyleRules();
        if (rules === null) { console.log('SKIP: type bar CSSOM scan — engine refuses cssRules (file://)'); return; }
        const offenders = rules
            .filter(r => TYPE_BTN_FACE_RULE.test(r.selectorText))
            .filter(r => sanityKit.faceProps(r).length > 0);
        console.assert(offenders.length === 0,
            `type face: ${PAGE_SHEET} must declare zero face properties on .ntf-type-btn (${offenders.map(r => r.selectorText).join(', ')})`);
    }

    function assertTypeFaceParity() {
        items = makeTypeFixture();
        adoptType(ALL_TYPES);
        const rest = typeBtn(KIND.IDEA_DONE);
        const pressed = typeBtn(ALL_TYPES);
        console.assert(driftBesideTypeBtn(rest, sanityKit.FACE_KEBABS).length === 0, 'type face: unpressed .ntf-type-btn matches bare .btn[data-size="sm"]');
        console.assert(driftBesideTypeBtn(pressed, sanityKit.FACE_KEBABS).length === 0, 'type face: pressed .ntf-type-btn matches bare .btn[data-size="sm"][aria-pressed="true"]');
        console.assert(getComputedStyle(pressed).color !== getComputedStyle(rest).color, 'type face: pressed seat is visually distinct from rest seat');
    }

    function checkTypeBarFaceParity() {
        assertNoTypeBarCssFaceRules();
        withSavedDeck(assertTypeFaceParity);
        console.log('OK: type bar face parity');
    }

    /** @param {HTMLButtonElement} btn @returns {SVGElement | null} */
    function svgOf(btn) {
        console.assert(btn instanceof HTMLButtonElement, 'svgOf: expects an HTMLButtonElement');
        const svgs = btn.querySelectorAll(SVG_TAG);
        if (svgs.length === 0) return null;
        const svg = svgs[0];
        if (svgs.length !== 1 || !(svg instanceof SVGElement)) throw new Error('type bar unread pose: a seat must carry exactly one <svg>');
        return svg;
    }

    /** @param {HTMLButtonElement} btn @returns {SVGElement} */
    function requireSvg(btn) {
        const svg = svgOf(btn);
        if (svg === null) throw new Error('type bar unread pose: a kind seat must carry its glyph — the markup drifted');
        return svg;
    }

    /** @param {string} token @returns {number[]} */
    function rgbOf(token) {
        console.assert(typeof token === 'string' && token.length > 0, 'rgbOf: expects a non-empty token string');
        const hex = /^#([0-9a-f]{6})$/i.exec(token);
        if (hex) return [parseInt(hex[1].slice(0, 2), 16), parseInt(hex[1].slice(2, 4), 16), parseInt(hex[1].slice(4, 6), 16)];
        const rgb = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(token);
        if (!rgb) throw new Error(`type bar unread pose: an accent token must parse as hex or rgb() — read "${token}"`);
        return [+rgb[1], +rgb[2], +rgb[3]];
    }

    /** @param {HTMLButtonElement} btn @param {string} prop @returns {string} */
    function tokenColorOf(btn, prop) {
        console.assert(btn instanceof HTMLButtonElement, 'tokenColorOf: expects an HTMLButtonElement');
        console.assert(typeof prop === 'string' && prop.length > 0, 'tokenColorOf: expects a non-empty prop name');
        const raw = getComputedStyle(btn).getPropertyValue(prop).trim();
        if (raw === '') throw new Error(`type bar unread pose: a seat must carry a ${prop} token`);
        return `rgb(${rgbOf(raw).join(', ')})`;
    }

    /** @param {HTMLButtonElement} btn @returns {string} */
    function accentColorOf(btn) { return tokenColorOf(btn, ACCENT_TOKEN); }

    /** @param {HTMLButtonElement} btn @returns {string} */
    function glyphInkColorOf(btn) { return tokenColorOf(btn, GLYPH_INK_TOKEN); }

    /** @param {HTMLButtonElement} btn @param {string} claim */
    function assertUnmountedKind(btn, claim) {
        console.assert(btn instanceof HTMLButtonElement, 'assertUnmountedKind: expects an HTMLButtonElement');
        console.assert(typeof claim === 'string' && claim.length > 0, 'assertUnmountedKind: expects a non-empty claim');
        console.assert(!btn.hasAttribute(UNREAD_ATTR), `type bar unread pose: ${claim} — data-unread must be absent`);
        console.assert(countSpan(btn) === null, `type bar unread pose: ${claim} — no count span may mount`);
        console.assert(btn.getAttribute('title') === null, `type bar unread pose: ${claim} — no title at count 0`);
        const svg = svgOf(btn);
        if (svg) console.assert(getComputedStyle(svg).getPropertyValue('color') === glyphInkColorOf(btn),
            `type bar unread pose: ${claim} — glyph de-colors to the kit's muted ink`);
    }

    /** @param {HTMLButtonElement} btn @param {number} count @param {string} claim */
    function assertMountedSeat(btn, count, claim) {
        console.assert(btn instanceof HTMLButtonElement, 'assertMountedSeat: expects an HTMLButtonElement');
        console.assert(Number.isInteger(count) && count > 0, 'assertMountedSeat: expects a positive integer count');
        console.assert(typeof claim === 'string' && claim.length > 0, 'assertMountedSeat: expects a non-empty claim');
        console.assert(btn.hasAttribute(UNREAD_ATTR), `type bar unread pose: ${claim} — data-unread must be set`);
        const span = countSpan(btn);
        console.assert(span !== null && span.textContent === countText(count), `type bar unread pose: ${claim} — the span reads "${countText(count)}"`);
        console.assert(span !== null && getComputedStyle(span).getPropertyValue('color') === accentColorOf(btn),
            `type bar unread pose: ${claim} — the count takes the seat's own accent`);
        console.assert(btn.getAttribute('title') === seatTooltip(seatType(btn), count),
            `type bar unread pose: ${claim} — the tooltip reads "${seatTooltip(seatType(btn), count)}"`);
    }

    /** @param {HTMLButtonElement} btn @param {number} count @param {string} claim */
    function assertMountedKind(btn, count, claim) {
        assertMountedSeat(btn, count, claim);
        const svg = requireSvg(btn);
        console.assert(getComputedStyle(svg).getPropertyValue('color') === accentColorOf(btn),
            `type bar unread pose: ${claim} — glyph takes the seat's own accent`);
    }

    /** @param {HTMLButtonElement} btn @param {number} count @param {string} claim */
    function assertMountedAll(btn, count, claim) {
        assertMountedSeat(btn, count, claim);
        console.assert(svgOf(btn) === null, `type bar unread pose: ${claim} — the All seat carries no glyph — the markup drifted`);
    }

    /** @param {object[]} fixture */
    function withFixture(fixture) {
        console.assert(Array.isArray(fixture), 'withFixture: expects a fixture array');
        items = fixture;
        render();
    }

    function runTypeBarUnreadPose() {
        withFixture(unreadFixture());
        assertMountedAll(typeBtn(ALL_TYPES), EXPECTED_ALL_UNREAD_COUNT, 'All mounts its three unread');
        assertMountedKind(typeBtn(KIND.NODE_RUN), EXPECTED_GRAPH_UNREAD_COUNT, 'Graphs mounts its two unread');
        assertMountedKind(typeBtn(KIND.IDEA_DONE), EXPECTED_IDEA_UNREAD_COUNT, 'Ideas mounts its one unread');
        assertUnmountedKind(typeBtn(KIND.WORKFLOW), 'Workflows stays quiet');
        assertUnmountedKind(typeBtn(KIND.SESSION_RUN), 'follow-ups stays quiet');
        withFixture([]);
        assertUnmountedKind(typeBtn(ALL_TYPES), 'All clears when the last unread is read');
        assertUnmountedKind(typeBtn(KIND.NODE_RUN), 'Graphs clears when the last unread is read');
        assertUnmountedKind(typeBtn(KIND.IDEA_DONE), 'Ideas clears when the last unread is read');
    }

    function checkTypeBarUnreadPose() {
        withSavedDeck(runTypeBarUnreadPose);
        console.log('OK: type bar unread pose');
    }

    /** @param {DOMRect} a @param {DOMRect} b @returns {boolean} */
    function rectsOverlap(a, b) {
        console.assert(a !== null && b !== null, 'rectsOverlap: expects two DOMRect objects');
        return a.left < b.right - MEASURE_TOLERANCE_PX && b.left < a.right - MEASURE_TOLERANCE_PX
            && a.top < b.bottom - MEASURE_TOLERANCE_PX && b.top < a.bottom - MEASURE_TOLERANCE_PX;
    }

    /** @param {HTMLElement} bar */
    function assertTypeSeatsContained(bar) {
        const br = bar.getBoundingClientRect();
        const rects = typeButtons().map(b => b.getBoundingClientRect());
        console.assert(rects.every(r => r.width > 0 && r.height > 0 && r.left >= br.left - MEASURE_TOLERANCE_PX && r.right <= br.right + MEASURE_TOLERANCE_PX),
            'type geometry: all 5 seats are visible and contained inside #type-bar');
        const overlap = rects.some((a, i) => rects.slice(i + 1).some(b => rectsOverlap(a, b)));
        console.assert(!overlap, 'type geometry: no two type seats overlap');
    }

    function checkTypeBarGeometry() {
        const claim = withSavedDeck(() => {
            withFixture(unreadFixture());
            return assertTypeGeometry();
        });
        console.log(`OK: type bar geometry (${sanityKit.mode()} · ${innerWidth}px — ${claim})`);
    }

    /** @returns {string} */
    function assertTypeGeometry() {
        const bar = typeBar();
        const cs = getComputedStyle(bar);
        console.assert(bar.scrollWidth <= bar.clientWidth + MEASURE_TOLERANCE_PX && cs.flexWrap === FLEX_WRAP_VALUE,
            'type geometry: wraps cleanly with zero horizontal overflow');
        assertTypeSeatsContained(bar);
        return typeGeometryClaim(bar, cs);
    }

    /** @param {HTMLElement} bar @param {CSSStyleDeclaration} cs @returns {string} */
    function typeGeometryClaim(bar, cs) {
        const mode = sanityKit.mode();
        switch (mode) {
            case DESKTOP: return assertDesktopTypeGeometry(bar);
            case PHONE: return assertPhoneTypeGeometry(cs);
        }
        return unhandledMode(mode);
    }

    /** @param {HTMLElement} bar @returns {string} */
    function assertDesktopTypeGeometry(bar) {
        console.assert(bar instanceof HTMLElement, 'assertDesktopTypeGeometry: expects bar HTMLElement');
        const { width } = bar.getBoundingClientRect();
        const height = typeBtn(ALL_TYPES).offsetHeight;
        console.assert(width > 0 && height > 0, 'type geometry: desktop bar and seat must be laid out');
        console.assert(Math.abs(width - COLUMN_PX) <= MEASURE_TOLERANCE_PX && height === DESKTOP_SM_BTN_PX,
            `type geometry: desktop aligns to ${COLUMN_PX}px column with ${DESKTOP_SM_BTN_PX}px sm buttons`);
        return `${COLUMN_PX}px column · ${DESKTOP_SM_BTN_PX}px seats`;
    }

    /** @param {number} colGap @param {number} rowGap */
    function assertPhoneTypeHitFloor(colGap, rowGap) {
        const btn = typeBtn(ALL_TYPES), after = getComputedStyle(btn, AFTER_PSEUDO);
        const borderTop = parseFloat(getComputedStyle(btn).borderTopWidth);
        const hitH = btn.clientHeight - parseFloat(after.top) - parseFloat(after.bottom);
        const bleed = -parseFloat(after.top) - borderTop;
        console.assert(Number.isFinite(colGap) && Number.isFinite(rowGap) && Number.isFinite(borderTop) && Number.isFinite(hitH) && Number.isFinite(bleed),
            'type geometry: phone ::after hit measurements must be finite numbers');
        console.assert(hitH >= PHONE_HIT_FLOOR_PX && bleed * BOTH_SIDES_FACTOR <= colGap + HIT_BLEED_TOLERANCE_PX && bleed * BOTH_SIDES_FACTOR <= rowGap + HIT_BLEED_TOLERANCE_PX,
            `type geometry: phone ::after clears ${PHONE_HIT_FLOOR_PX}px hit floor with zero inter-chip bleed`);
    }

    /** @param {CSSStyleDeclaration} cs @returns {string} */
    function assertPhoneTypeGeometry(cs) {
        console.assert(cs instanceof CSSStyleDeclaration, 'assertPhoneTypeGeometry: expects CSSStyleDeclaration');
        const gap = parseFloat(cs.columnGap), rowGap = parseFloat(cs.rowGap);
        console.assert(Number.isFinite(gap) && Number.isFinite(rowGap), 'type geometry: phone gaps must be numeric');
        console.assert(gap >= PHONE_TYPE_GAP_PX && rowGap >= PHONE_TYPE_GAP_PX && typeBtn(ALL_TYPES).offsetHeight === PHONE_SEAT_PX,
            `type geometry: phone enforces ${PHONE_TYPE_GAP_PX}px hit-bleed gap and ${PHONE_SEAT_PX}px sm buttons`);
        assertPhoneTypeHitFloor(gap, rowGap);
        return `${gap}×${rowGap}px gaps · ${PHONE_SEAT_PX}px seats`;
    }

    function checkBlockedRow() {
        const n = { kind: 'idea_blocked', id: 'step-1', instance_path: '/tmp/demo', title: 'Decision needed', prompt: 'needs a call', ended_at: Date.now(), read: false };
        const html = rowHtml(n);
        console.assert(html.includes('notif--decision') && html.includes('unread'), 'blocked row: decision skin, always unread');
        console.assert(html.includes('? needs decision') && !html.includes('mark-read-btn'), 'blocked row: decision status, no mark-read');
        const decide = html.match(/<button[^>]*class="btn decide-btn"[^>]*>/);
        console.assert(Boolean(decide && decide[0].includes('data-tone="accent"') && !decide[0].includes('data-size') && decide[0].includes('data-subtask="step-1"')),
            'blocked row: Decide is primary and carries the last-step id');
        console.assert(/<a class="notif-open"[^>]*href="\/ideas\.html\?instance=%2Ftmp%2Fdemo"/.test(html) && !html.includes('&idea='),
            'blocked row: open links by instance only');
        assertBlockedRowNeverMarksRead(n);
        console.log('OK: blocked row');
    }

    /** @param {{ kind: string, id: string, instance_path: string, read: boolean }} n */
    function assertBlockedRowNeverMarksRead(n) {
        const savedItems = items, realMarkRead = markRead;
        items = [{ ...n }]; let posted = 0; markRead = () => { posted++; };
        markIfUnread({ kind: 'idea_blocked', ref: n.id, inst: n.instance_path });
        const stillUnread = items[0].read === false;
        markRead = realMarkRead; items = savedItems;
        console.assert(posted === 0 && stillUnread, 'blocked row: open gestures never mark it read');
    }

    function assertOrThrow(condition, message) {
        console.assert(condition, message);
        if (!condition) throw new Error(message);
    }

    const FIXTURE_ID = Object.freeze({
        READ_NEWEST: 'r-new',
        UNREAD_OLDEST: 'u-old',
        READ_MIDDLE: 'r-mid',
        UNREAD_MIDDLE: 'u-mid',
        UNREAD_LOW: 'u-low',
        BLOCKED_OLDEST: 'b-old',
    });
    const TIE_ENDED_AT = 10;
    const ATTENTION_SPECS = [
        { id: FIXTURE_ID.READ_NEWEST, kind: KIND.NODE_RUN, read: true, ended_at: 500, title: 'read newest' },
        { id: FIXTURE_ID.UNREAD_OLDEST, kind: KIND.NODE_RUN, read: false, ended_at: 100, title: 'unread oldest' },
        { id: FIXTURE_ID.READ_MIDDLE, kind: KIND.NODE_RUN, read: true, ended_at: 400, title: 'read middle' },
        { id: FIXTURE_ID.UNREAD_MIDDLE, kind: KIND.NODE_RUN, read: false, ended_at: 300, title: 'unread middle' },
        { id: FIXTURE_ID.UNREAD_LOW, kind: KIND.NODE_RUN, read: false, ended_at: 200, title: 'unread low' },
        { id: FIXTURE_ID.BLOCKED_OLDEST, kind: KIND.IDEA_BLOCKED, read: true, ended_at: 50, title: 'blocked oldest' },
    ];
    const EXPECTED_ATTENTION_IDS = [FIXTURE_ID.BLOCKED_OLDEST, FIXTURE_ID.UNREAD_MIDDLE, FIXTURE_ID.UNREAD_LOW, FIXTURE_ID.UNREAD_OLDEST, FIXTURE_ID.READ_NEWEST, FIXTURE_ID.READ_MIDDLE];
    const EXPECTED_UNREAD_IDS = [FIXTURE_ID.UNREAD_MIDDLE, FIXTURE_ID.UNREAD_LOW, FIXTURE_ID.UNREAD_OLDEST];
    const EXPECTED_AFTER_MARK_READ_IDS = [FIXTURE_ID.BLOCKED_OLDEST, FIXTURE_ID.UNREAD_LOW, FIXTURE_ID.UNREAD_OLDEST, FIXTURE_ID.READ_NEWEST, FIXTURE_ID.READ_MIDDLE, FIXTURE_ID.UNREAD_MIDDLE];
    assertOrThrow(ATTENTION_SPECS.every(s => typeof s.id === 'string' && s.id.length > 0 && typeof s.title === 'string' && typeof s.read === 'boolean' && typeof s.ended_at === 'number' && Number.isFinite(s.ended_at) && isKind(s.kind)), 'attention fixture: every spec carries id, title, boolean read, finite ended_at and a closed kind');
    assertOrThrow(new Set(ATTENTION_SPECS.map(s => s.id)).size === ATTENTION_SPECS.length, 'attention fixture: spec ids are unique');
    assertOrThrow(new Set(ATTENTION_SPECS.map(s => s.ended_at)).size === ATTENTION_SPECS.length, 'attention fixture: spec ended_at values are distinct, so tier order is decided by ended_at alone');
    assertOrThrow(EXPECTED_ATTENTION_IDS.length === ATTENTION_SPECS.length && EXPECTED_ATTENTION_IDS.every(id => ATTENTION_SPECS.some(s => s.id === id)), 'attention fixture: expected ids are a permutation of spec ids');

    function orderRow(spec) {
        assertOrThrow(spec !== null && typeof spec === 'object' && typeof spec.id === 'string' && spec.id.length > 0 && isKind(spec.kind) && typeof spec.read === 'boolean' && typeof spec.ended_at === 'number' && Number.isFinite(spec.ended_at) && typeof spec.title === 'string', 'orderRow: expects a spec with id, closed kind, boolean read, finite ended_at and title');
        return { id: spec.id, kind: spec.kind, instance_path: TYPE_FIXTURE_INSTANCE, node_id: spec.id, title: spec.title, success: true, ended_at: spec.ended_at, read: spec.read };
    }

    function wireOrderFixture() { return ATTENTION_SPECS.map(orderRow); }

    function requireFound(value, claim) {
        assertOrThrow(value !== undefined, `attention order: ${claim}`);
        return value;
    }

    function sortedOrderFixture() {
        return EXPECTED_ATTENTION_IDS.map(id =>
            orderRow(requireFound(ATTENTION_SPECS.find(s => s.id === id), 'attention fixture: expected id missing from specs')));
    }

    function rowIds() {
        const ids = [...listSeat().querySelectorAll(NOTIF_ROW_SELECTOR)].map(el => el.getAttribute('data-id'));
        assertOrThrow(ids.every(id => id !== null), 'attention order: every rendered row carries data-id');
        return ids;
    }

    function assertIds(actual, expected, claim) {
        assertOrThrow(Array.isArray(actual) && Array.isArray(expected) && typeof claim === 'string' && claim.length > 0, 'assertIds: expects actual and expected id arrays and a non-empty claim');
        const actualJson = JSON.stringify(actual), expectedJson = JSON.stringify(expected);
        assertOrThrow(actualJson === expectedJson, `attention order: ${claim} — read ${actualJson}, want ${expectedJson}`);
    }

    function jsonResponse(payload) { return { ok: true, status: HTTP_OK, text: async () => JSON.stringify(payload) }; }

    function wireFetch(wire) {
        assertOrThrow(Array.isArray(wire), 'wireFetch: expects a wire row array');
        return async url => url === '/api/instances'
            ? jsonResponse({ instances: [{ path: TYPE_FIXTURE_INSTANCE, unreadNotifications: 0, manualActive: 0, state: { activeRunningWorkflows: 0 } }] })
            : jsonResponse({ items: wire });
    }

    async function withFetchStub(stub, body) {
        assertOrThrow(typeof stub === 'function' && typeof body === 'function', 'withFetchStub: expects a fetch stub and a body');
        const real = window.fetch;
        window.fetch = stub;
        try { await body(); } finally { window.fetch = real; }
    }

    async function withBoundChip(body) {
        assertOrThrow(typeof body === 'function', 'withBoundChip: expects a body');
        const saved = countdownChip;
        countdownChip = bindCountdownChip();
        try { await body(); } finally { countdownChip = saved; }
    }

    async function withSavedDeckAsync(body) {
        assertOrThrow(typeof body === 'function', 'withSavedDeckAsync: expects a body');
        const saved = { items, query, selectedType, href: location.href };
        try { return await body(); } finally { restoreSavedDeck(saved); }
    }

    function assertAttentionHelperPure() {
        const wire = wireOrderFixture();
        assertIds(sortNotificationsByAttention(wire).map(n => n.id), EXPECTED_ATTENTION_IDS, 'blocked, unread, read — newest first in each tier');
        assertIds(wire.map(n => n.id), ATTENTION_SPECS.map(s => s.id), 'helper does not mutate its input');
        const tied = sortNotificationsByAttention([
            { id: 'first', kind: KIND.NODE_RUN, read: false, ended_at: TIE_ENDED_AT },
            { id: 'second', kind: KIND.NODE_RUN, read: false, ended_at: TIE_ENDED_AT }]);
        assertIds(tied.map(n => n.id), ['first', 'second'], 'helper keeps stable input order on ties');
    }

    async function assertLoadOrdersAttention() {
        await withFetchStub(wireFetch(wireOrderFixture()), async () => {
            assertIds((await loadOne(TYPE_FIXTURE_INSTANCE)).map(n => n.id), ATTENTION_SPECS.map(s => s.id), 'loadOne returns wire order');
            assertIds((await loadAll()).map(n => n.id), ATTENTION_SPECS.map(s => s.id), 'loadAll returns wire order');
            await load();
            assertIds(items.map(n => n.id), EXPECTED_ATTENTION_IDS, 'load() sorts the wire');
            assertIds(rowIds(), EXPECTED_ATTENTION_IDS, 'DOM after load()');
        });
    }

    async function checkAttentionOrderOnLoad() {
        assertAttentionHelperPure();
        await withSavedDeckAsync(async () => { await withBoundChip(assertLoadOrdersAttention); });
        console.log('OK: attention order on load');
    }

    function flipUnreadInPlace(id) {
        assertOrThrow(typeof id === 'string' && id.length > 0, 'flipUnreadInPlace: expects a non-empty row id');
        const n = requireFound(items.find(x => x.id === id && !x.read), `flipUnreadInPlace expects unread ${id}`);
        n.read = true;
        render();
    }

    function assertMarkReadKeepsOrder() {
        withFixture(sortedOrderFixture());
        const before = rowIds();
        flipUnreadInPlace(FIXTURE_ID.UNREAD_MIDDLE);
        assertIds(rowIds(), before, 'marking read keeps DOM order');
        assertIds(items.map(n => n.id), before, 'marking read keeps items order');
        const row = listSeat().querySelector(`.notif[data-id="${FIXTURE_ID.UNREAD_MIDDLE}"]`);
        assertOrThrow(row !== null && row.classList.contains('unread') === false, 'attention order: marked row loses unread skin in place');
    }

    async function assertReloadBubblesJustRead() {
        const wire = wireOrderFixture().map(n => n.id === FIXTURE_ID.UNREAD_MIDDLE ? { ...n, read: true } : n);
        await withFetchStub(wireFetch(wire), async () => { await load(); });
        assertIds(rowIds(), EXPECTED_AFTER_MARK_READ_IDS, 'next load bubbles just-read row down by date');
    }

    async function checkMarkReadKeepsOrder() {
        await withSavedDeckAsync(async () => {
            await withBoundChip(async () => { assertMarkReadKeepsOrder(); await assertReloadBubblesJustRead(); });
        });
        console.log('OK: mark read keeps order');
    }

    function readAllFetch() {
        return async (_url, opts) => opts !== undefined && opts.method === 'POST'
            ? { ok: true, status: HTTP_OK, text: async () => '' }
            : jsonResponse({ instances: [] });
    }

    async function assertMarkAllReadKeepsOrder() {
        const fixture = sortedOrderFixture();
        const blocked = requireFound(fixture.find(n => n.kind === KIND.IDEA_BLOCKED), 'fixture carries a blocked row');
        blocked.read = false;
        withFixture(fixture);
        const before = rowIds();
        await markAllRead();
        assertIds(rowIds(), before, 'mark-all keeps DOM order');
        assertOrThrow(fixture.every(n => n.kind === KIND.IDEA_BLOCKED ? n.read === false : n.read === true), 'attention order: mark-all flips non-blocked only');
    }

    async function checkMarkAllReadKeepsOrder() {
        await withSavedDeckAsync(async () => { await withFetchStub(readAllFetch(), assertMarkAllReadKeepsOrder); });
        console.log('OK: mark all read keeps order');
    }

    function checkMarkReadFailedRestoresInPlace() {
        withSavedDeck(() => {
            const fixture = sortedOrderFixture();
            const target = requireFound(fixture.find(n => n.id === FIXTURE_ID.UNREAD_MIDDLE), 'fixture carries u-mid');
            target.read = true;
            withFixture(fixture);
            const before = rowIds();
            const realAlert = window.alert;
            window.alert = () => {};
            try { markReadFailed(target)(new Error('boom')); } finally { window.alert = realAlert; }
            assertIds(rowIds(), before, 'failed mark restores in place');
            assertOrThrow(target.read === false, 'attention order: failed mark reverts read');
        });
        console.log('OK: mark read failed restores in place');
    }

    function checkFilterPreservesAttentionOrder() {
        withSavedDeck(() => {
            withFixture(sortedOrderFixture());
            const nodeIds = EXPECTED_ATTENTION_IDS.filter(id => id !== FIXTURE_ID.BLOCKED_OLDEST);
            assertIds(visibleItems(items, [], KIND.NODE_RUN).map(n => n.id), nodeIds, 'type filter preserves load order');
            assertIds(visibleItems(items, ['unread'], ALL_TYPES).map(n => n.id), EXPECTED_UNREAD_IDS, 'query filter preserves load order');
            selectedType = KIND.NODE_RUN;
            render();
            assertIds(rowIds(), nodeIds, 'filtered render preserves load order');
        });
        console.log('OK: filter preserves attention order');
    }

    const SANITY_CHECKS = [
        checkCountdownChip, checkDeepLink, checkPromptClamp, checkOpenMarksRead, checkBlockedRow, checkScopedInstances,
        checkBadgeWiring, checkFleetSeatWiring, checkHeroLayout, checkTimeWiring, checkFilterMatch,
        checkFilterHighlight, checkFilterRender, checkRailMount, checkLeftSlot, checkDeckFollowsRail, checkTheRowPose, checkRailSheetOrder,
        checkRailLadder, checkRailRooms, checkSwitchRooms,
        checkSeatIds, checkRoomScope, checkKitsFollowTheRoom, checkColumnMeasure, checkRailSeatSize,
        checkRightClusterOrder, checkTimerSeatSteady, checkSearchChromeOutsideList, checkSearchToggleState, checkSheetFocusReturn,
        checkSlashShortcut, checkUrlState, checkCountFeed, checkViewSwitch,
        checkTypePredicates, checkTypeBarContract, checkTypeSelectionFlow, checkTypeZeroMatchActions, checkTypeFilterStatus,
        checkTypeZeroMatchAndAnnounce, checkTypeUrlState, checkTypeBarFaceParity, checkTypeBarUnreadPose, checkTypeBarGeometry,
        checkAttentionOrderOnLoad, checkMarkReadKeepsOrder, checkMarkAllReadKeepsOrder, checkMarkReadFailedRestoresInPlace, checkFilterPreservesAttentionOrder,
    ];

    // MARK: the door
    const SEAT_LABEL = 'sanity';
    const CHIP_REST_CLASSES = ['is-failed', 'is-refreshing', 'warning', 'paused'];
    const CHIP_TICK_PROP = '--t';
    const CHIP_IDLE_DIGITS = '--';
    const CHIP_IDLE_TICK = '0';

    /** @param {DoorState} state */
    function restSanityChrome(state) {
        console.assert(typeof state.chipTitle === 'string', 'sanity: a rest state carries the chip title — the chip would print undefined');
        restChip(state);
        restPollingSeats();
        restListChrome();
    }

    /** @param {DoorState} state */
    function restChip(state) {
        const chip = sanityKit.mustFind(document, '#ntf-refreshCountdown', SEAT_LABEL);
        if (!(chip instanceof HTMLButtonElement)) throw new Error('sanity: #ntf-refreshCountdown is a <button> — the chip kit binds its title and aria there');
        chip.title = state.chipTitle;
        chip.setAttribute('aria-label', state.chipTitle);
        chip.classList.remove(...CHIP_REST_CLASSES);
        chip.style.setProperty(CHIP_TICK_PROP, CHIP_IDLE_TICK);
        chipDigits(chip).textContent = CHIP_IDLE_DIGITS;
    }

    function restPollingSeats() {
        sanityKit.mustFind(document, '#ntf-running-badge', SEAT_LABEL).hidden = true;
        sanityKit.mustFind(document, '#ntf-running-timer', SEAT_LABEL).hidden = true;
    }

    function restListChrome() {
        items = [];
        renderHeader();
        renderScope();
        restDeck();
    }

    function clearLiveNotice() {
        clearPendingAnnounce();
        sanityKit.mustFind(document, FILTER_LIVE_SELECTOR, SEAT_LABEL).textContent = '';
    }

    function restDeck() {
        clearLiveNotice();
        query = '';
        filterInput().disabled = false;
        resetFilterInput();
        adoptType(ALL_TYPES);
        sanityKit.mustFind(document, FILTER_STATUS_SELECTOR, SEAT_LABEL).hidden = true;
        clearListFade(); closeRow();
    }

    // the suite skips boot(), yet its mocked polls drive refreshRunning → update and feedRunningInstruments → mount — the seats must exist first
    function mountPollingSeats() {
        runningBadge = makeRunningBadge();
        fleetSeatEl = makeFleetSeat();
    }

    /** @returns {typeof fetch} */
    function hermeticFetch() {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ (() => Promise.resolve({
            ok: true, status: HTTP_OK, text: async () => JSON.stringify({ instances: [], items: [] })
        })));
    }

    function boot() {
        paintLoading();
        renderScope(); seedFilterFromUrl(); bindFilter();
        countdownChip = bindCountdownChip();
        mountPollingSeats(); // before load() — refreshRunning already feeds the badge; the seat rides its poll
        load();
    }

    const DOOR_SPEC = { seat: '#list', rest: restSanityChrome, stub: hermeticFetch, checks: SANITY_CHECKS, settle: mountPollingSeats };

    const currentLang = initLangSwitcher();
    console.assert(typeof currentLang === 'string' && currentLang.length > 0, 'notifications: initLangSwitcher answers the language the page speaks');

    if (sanityDoorOpen) sanityKit.door(DOOR_SPEC); else boot();
})();
