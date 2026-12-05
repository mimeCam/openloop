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
    /** @typedef {{ mode: () => 'phone' | 'desktop', MOBILE_BP: number, door: (spec: { seat: string, rest: (state: DoorState) => void, stub: () => typeof fetch, checks: CheckList, settle?: () => void | Promise<void> }) => Promise<void>, mustFind: (scope: ParentNode, selector: string, check: string) => HTMLElement, roomProbe: (props: string[], render: (host: HTMLElement) => Element[]) => RoomFaces, assertRoomSplit: (faces: RoomFaces, ink: string[], what: string) => void, assertCardReads: (faces: RoomFaces, what: string) => void, assertLightPinTwin: (kitClass: string, props: string[], what: string) => void, FACE_KEBABS: string[], FACE_PROPS: string[], ROOMS: Room[] }} SanityKit */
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
    /** @typedef {{ isOpen: (row: HTMLElement) => boolean, setOpen: (row: HTMLElement, open: boolean) => void, mount: (scope: ParentNode) => void, STACK_BP: number, stacked: (rail: HTMLElement) => boolean }} HeaderKit */
    const headerKit = /** @type {Window & { OpenLoopHeader: HeaderKit }} */ (/** @type {unknown} */ (window)).OpenLoopHeader;
    if (!headerKit) throw new Error('notifications: header.js failed to load — the extension row is required wiring, not an optional skin');
    console.assert(typeof headerKit.stacked === 'function' && Number.isFinite(headerKit.STACK_BP) && headerKit.STACK_BP > 0,
        'notifications: OpenLoopHeader must expose stacked() and positive STACK_BP');
    const chipTitle = `Refresh now · auto-refreshes every ${POLL_SECONDS}s`;
    const chipFailTitle = `Couldn't refresh — retrying every ${POLL_SECONDS}s`;
    /** @type {ChipClock} */ let countdownChip;

    // ── list filter — multi-word AND over title / instance_path / ask ──
    // TODO: server-side search — the client only ever sees FETCH_LIMIT newest per instance
    const FETCH_LIMIT = 100;
    const ANNOUNCE_DELAY_MS = 400;
    let query = '';
    let fetchCapReached = false;
    let announceTimer = 0;

    // ── ?q= URL state — replaceState only: typing must not stack history entries ──
    const readFilterState = url => ({ q: new URLSearchParams(url.search).get('q') || '' });

    function writeFilterState(q) {
        const url = new URL(location.href);
        const scope = url.searchParams.get('instance');
        if (q) url.searchParams.set('q', q); else url.searchParams.delete('q');
        console.assert(url.searchParams.get('instance') === scope,
            'writeFilterState: ?instance= (page scope) is never touched');
        history.replaceState(null, '', url);
    }

    // ── prompt disclosure (grammar cloned from graph.js renderBubble) ──
    const PROMPT_THRESHOLD = 300; // ≈3 wrapped lines at 12px — same figure as graph.js renderBubble default
    // expandKeys the user opened, kept outside the DOM so rows survive the 30s poll and every markRead/markAll re-render
    const expanded = new Set();
    // composite identity — loadAll() flattens every instance into one list, so n.id alone collides across instances; markRead() keys rows the same way
    const expandKey = n => `${n.instance_path}/${n.id}`;

    const $ = id => document.getElementById(id);

    // ── filter helpers ──
    // TODO: filter — scoped mode (?instance=) drops the path chip, so a path-only match shows no highlight
    const queryTokens = q => q.trim().toLowerCase().split(/\s+/).filter(Boolean);

    const notifText = n => `${n.title} ${n.instance_path} ${n.prompt || ''}`.toLowerCase();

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
    const clampHead = p => p.split('\n').slice(0, 3).join('\n').slice(0, PROMPT_THRESHOLD);

    function promptHitState(p, tokens) {
        if (!tokens.length) return 'none';
        const low = p.toLowerCase();
        if (!tokens.some(t => low.includes(t))) return 'none';
        const head = clampHead(p).toLowerCase();
        return tokens.some(t => head.includes(t)) ? 'visible' : 'below-fold';
    }

    const instBase = inst => `/api/instances/${encodeURIComponent(inst)}/notifications`;

    async function fetchJson(url, opts) {
        const res = await fetch(url, opts);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text(); // read/mark endpoints return an empty 200
        return text ? JSON.parse(text) : null;
    }

    async function load() {
        void refreshRunning();
        try {
            items = instanceParam ? await loadOne(instanceParam) : await loadAll();
        } catch (e) {
            showError(e.message);
            countdownChip.fail();
            return;
        }
        render();
        countdownChip.reset();
    }

    // the quiet moments ride the shared kit (placeholder.js) — msg passes raw, the kit escapes it once
    function showError(msg) {
        console.assert(msg, 'showError: carries the caught error text — load() passes e.message');
        $('list').innerHTML = placeholderModule.html({
            pose: 'fail',
            title: 'Failed to load notifications',
            msg: msg,
            cadence: `Retrying every ${POLL_SECONDS} s.`,
            action: { label: 'Retry' }
        });
        $('list').querySelector('.placeholder-action').addEventListener('click', load);
    }

    function paintLoading() {
        $('list').innerHTML = placeholderModule.html({ pose: 'loading', title: 'Loading…' });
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
        const chip = $('ntf-refreshCountdown');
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

    async function loadAll() {
        const data = await fetchJson('/api/instances');
        console.assert(Array.isArray(data.instances), 'loadAll: .instances is contract-guaranteed (InstanceListResponse)');
        const lists = await Promise.all(
            data.instances.map(i => loadOne(i.path).catch(() => []))
        );
        return lists.flat().sort((a, b) => b.ended_at - a.ended_at);
    }

    // ── running-tasks badge — the shared OpenLoopRunningBadge (runningbadge.js); this page's copy is retired ──
    // Same /api/instances counters as the home page badge; ?instance= scopes the badge to the page's scope, not the fleet's.
    /** @type {RunningBadgeHandle} */ let runningBadge;

    function makeRunningBadge() {
        if (!badgeModule) throw new Error('notifications: runningbadge.js failed to load — the running badge is required wiring, not an optional skin');
        const badge = $('ntf-running-badge');
        if (!(badge instanceof HTMLElement)) throw new Error('notifications: #ntf-running-badge missing — the running badge is required markup');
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
        const el = $('ntf-running-timer');
        if (!(el instanceof HTMLElement)) throw new Error('notifications: #ntf-running-timer missing — the run timer seat is required markup');
        return el;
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
        const visible = tokens.length ? items.filter(n => matches(n, tokens)) : items;
        renderFilterChrome(visible, tokens);
        $('list').innerHTML = listHtml(visible, tokens);
        bindRows();
    }

    function listHtml(visible, tokens) {
        if (!items.length) return emptyHtml();
        if (!visible.length) return noMatchHtml(tokens);
        return visible.map(rowHtml).join('');
    }

    function renderFilterChrome(visible, tokens) {
        $('filter-input').disabled = !items.length && !tokens.length;
        $('filter-status').hidden = !tokens.length || !visible.length; // no-match card owns recovery
        $('filter-status').innerHTML = statusHtml(visible);
        announceFilter(visible, tokens);
    }

    function announceFilter(visible, tokens) {
        clearTimeout(announceTimer);
        announceTimer = setTimeout(announce, ANNOUNCE_DELAY_MS, visible, tokens);
    }

    function announce(visible, tokens) {
        const q = tokens.join(' ');
        $('filter-live').textContent = !tokens.length ? '' :
            visible.length ? `${visible.length} results for “${q}”` : `No results for “${q}”`;
    }

    function emptyHtml() {
        return placeholderModule.html({
            pose: 'empty',
            icon: bellIcon(),
            title: 'All caught up',
            hints: ['Finished workflows, follow-ups and node runs land here.'],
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

    // the query rides the title raw — the kit escapes it once (escape-once contract)
    function noMatchHtml(tokens) {
        console.assert(tokens.length, 'noMatchHtml: the no-match card only exists for an active filter');
        return placeholderModule.html({
            pose: 'empty',
            icon: searchXIcon(),
            title: `No matches for “${tokens.join(' ')}”`,
            hints: noMatchHints(),
            action: { label: 'Clear filter', cls: 'filter-clear' }
        });
    }

    function noMatchHints() {
        const hints = ['Every word must appear in the workflow or node name, the project path, or your ask.'];
        if (fetchCapReached) hints.push(`Only the newest ${FETCH_LIMIT} items per instance are loaded — older items aren't searched.`);
        const unread = items.filter(n => !n.read).length;
        if (unread) hints.push(`${unread} unread hidden by this filter.`);
        return hints;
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
        $('mark-all').classList.toggle('visible', unread > 0);
    }

    function rowHtml(n) {
        // .cell answers the chrome (fill · hairline · corner · shadow) — a row keeps geometry and state ink only; still, never lifting
        return `<div class="notif cell cell--still${n.read ? '' : ' unread'}" data-id="${esc(n.id)}">
            <span class="notif-icon ${n.success ? 'ok' : 'fail'}">${kindIcon(n)}</span>
            <div class="notif-body">${headHtml(n)}${metaHtml(n)}${promptHtml(n)}</div>
            ${actionsHtml(n)}
        </div>`;
    }

    function headHtml(n, scoped = !!instanceParam) {
        const tokens = queryTokens(query);
        const full = !scoped && tokens.length && chipHidesHit(n, tokens);
        const label = full ? n.instance_path : shortPath(n.instance_path);
        const chip = scoped ? '' : `<span class="notif-path" title="${esc(n.instance_path)}">${hl(label, tokens)}</span>
            <span class="notif-sep" aria-hidden="true">·</span>`;
        return `<div class="notif-head">${chip}
            <span class="notif-title"><a class="notif-title-link" href="${deepLink(n)}" target="_blank" rel="noopener" ${openPayload(n)}>${hl(n.title, tokens)}</a></span>
        </div>`;
    }

    function metaHtml(n) {
        return `<div class="notif-meta">
            <span class="notif-kind">${kindLabel(n)}</span>
            <span class="notif-status ${n.success ? 'ok' : 'fail'}">${n.success ? '✓ ' + okWord(n) : '✗ failed'}</span>
            ${runTimerKit.html({ took: n.took })}
            <span>${ageKit.ago(n.ended_at)}</span>
        </div>`;
    }

    // A run succeeded; an idea FINISHED — the status word belongs to the kind, never to a global ternary.
    function okWord(n) {
        return kindOf(n).okWord ?? 'succeeded';
    }

    // kind/ref/inst — the mark payload every consuming gesture carries: "open ↗", the title deep link, "show more" and the mark button all speak it.
    const openPayload = n =>
        `data-kind="${esc(n.kind)}" data-ref="${esc(n.id)}" data-inst="${esc(n.instance_path)}"`;

    function actionsHtml(n) {
        const mark = n.read ? '' : `
            <button class="mark-read-btn" ${openPayload(n)}>mark read</button>`;
        return `<a class="notif-open" href="${deepLink(n)}" target="_blank" rel="noopener" ${openPayload(n)}>open ↗</a>${mark}`;
    }

    // The clamp bites when chars fill ~3 wrapped lines OR extra newlines overflow 3 rendered lines — both need the "show more" out.
    function isLongPrompt(p) {
        return p.length > PROMPT_THRESHOLD || p.split('\n').length > 3;
    }

    // The clamp is CSS-only — the full text always ships in the markup; clamp math stays on the raw string (highlighted HTML is longer than the text it wraps).
    function promptHtml(n) {
        if (!n.prompt) return '';
        const tokens = queryTokens(query);
        if (expanded.has(expandKey(n))) return `<div class="notif-prompt expanded">${hl(n.prompt, tokens)}</div>`;
        if (!isLongPrompt(n.prompt)) return `<div class="notif-prompt">${hl(n.prompt, tokens)}</div>`;
        if (promptHitState(n.prompt, tokens) === 'below-fold')
            return `<div class="notif-prompt expanded">${hl(n.prompt, tokens)}</div>`;
        return `<div class="notif-prompt truncated" title="${esc(n.prompt)}">${hl(n.prompt, tokens)}</div>
            <button class="notif-more" data-key="${esc(expandKey(n))}" ${openPayload(n)}>show more</button>`;
    }

    // the wire's closed kind set — one table feeds label, icon, status word and deep link; an unknown kind renders as a node run.
    // workflow → workflow-log.html?session=<uuid> · session_run → +&run=<run id> (the follow-up thread) · node_run → graph.html?node=<id>&run=<run id> — n.id IS the run id (NotificationHandler refId = graph_run_log id).
    // idea_done → /ideas.html?instance=<path> (n.id = the idea id; the finished shelf on the queue page)
    const KINDS = {
        workflow: {
            label: 'workflow',
            icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
            link: n => {
                const inst = encodeURIComponent(n.instance_path);
                return `/workflow-log.html?instance=${inst}&session=${encodeURIComponent(n.session || n.id)}`;
            }
        },
        session_run: {
            label: 'follow-up',
            icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 11.5a8.38 8.38 0 0 1-9 8.4 8.5 8.5 0 0 1-3.4-.7L3 21l1.8-5.6a8.38 8.38 0 0 1-.8-3.9 8.5 8.5 0 0 1 8.5-8.5 8.38 8.38 0 0 1 8.5 8.5z"/></svg>',
            link: n => {
                const inst = encodeURIComponent(n.instance_path);
                return `/workflow-log.html?instance=${inst}` +
                    `&session=${encodeURIComponent(n.session || n.node_id || '')}` +
                    `&run=${encodeURIComponent(n.id)}`;
            }
        },
        node_run: {
            label: 'node run',
            icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="5"/></svg>',
            link: n => {
                const inst = encodeURIComponent(n.instance_path);
                return `/graph.html?instance=${inst}&node=${encodeURIComponent(n.node_id || '')}` +
                    `&run=${encodeURIComponent(n.id)}`;
            }
        },
        idea_done: {
            label: 'idea',
            okWord: 'finished',
            // TODO(frontend): n.id is "<idea id>@<done_at unix ms>" (one receipt per RETIREMENT, so a re-done idea
            // re-dings). When this link grows the planned &idea=<id> deep link, split on '@' and take [0] — the
            // bare idea id. Today the row links by instance only, so nothing here depends on the id's shape.
            icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z"/></svg>',
            link: n => `/ideas.html?instance=${encodeURIComponent(n.instance_path)}`
        }
    };
    const kindOf = n => Object.hasOwn(KINDS, n.kind) ? KINDS[n.kind] : KINDS.node_run;
    const kindLabel = n => kindOf(n).label;
    const kindIcon = n => kindOf(n).icon;
    const deepLink = n => kindOf(n).link(n);

    function shortPath(p) {
        return '…/' + String(p).split('/').filter(Boolean).pop();
    }

    const scopeLabel = p => (p ? ` — ${shortPath(p)}` : '');

    function renderScope() {
        const el = $('ntf-scope');
        el.textContent = scopeLabel(instanceParam);
        el.title = instanceParam || '';
    }

    function bindRows() {
        const root = $('list');
        root.querySelectorAll('.mark-read-btn').forEach(btn =>
            btn.addEventListener('click', () => markRead(btn.dataset)));
        root.querySelectorAll('.notif-open, .notif-title-link').forEach(bindOpenMarksRead);
        root.querySelectorAll('.notif-more').forEach(btn =>
            btn.addEventListener('click', () => {
                expandPrompt(btn); // first — markRead's render() rebuilds the row this button lives in
                markIfUnread(btn.dataset); // a shown ask is a seen ask
            }));
        root.querySelectorAll('.filter-clear').forEach(btn =>
            btn.addEventListener('click', clearFilter));
        $('mark-all').onclick = markAllRead;
    }

    // Every consuming gesture doubles as the read receipt. One tap: open + seen.
    // BIND, never fire — bindRows runs on every render (load, poll, filter); a bare markRead would mark the whole list read on page load.
    function bindOpenMarksRead(a) {
        a.addEventListener('click', () => markIfUnread(a.dataset));
    }

    // Shared guard for the implicit receipts (open chip, title link, "show more"): locate the row, fire the POST only while it is still unread.
    function markIfUnread(ds) {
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

    // Optimistic flip + sendBeacon — the tap that opens a deep link backgrounds this page, and a suspended page kills an in-flight fetch (fetch fallback reverts + alerts; the 30s poll reconciles a dead beacon).
    // the seat is never decremented by hand: a confirmed ack re-reads the fleet, the beacon cannot confirm, so there the count settles on the next poll
    // let, not a function declaration: the ISOLATED_RUN suite stubs and restores this binding.
    let markRead = function markRead(ds) {
        const url = `${instBase(ds.inst)}/${encodeURIComponent(ds.kind)}/${encodeURIComponent(ds.ref)}/read`;
        const n = items.find(x => x.id === ds.ref && x.instance_path === ds.inst);
        if (n) n.read = true;
        render();
        if (navigator.sendBeacon && navigator.sendBeacon(url)) return;
        fetchJson(url, { method: 'POST' })
            .then(refreshRunning)
            .catch(e => {
                if (n) n.read = false;
                render();
                alert(`Failed to mark read: ${e.message}`);
            });
    };

    async function markAllRead() {
        const targets = [...new Set(items.filter(n => !n.read).map(n => n.instance_path))];
        try {
            await Promise.all(
                targets.map(inst => fetchJson(`${instBase(inst)}/read-all`, { method: 'POST' }))
            );
            items.forEach(n => { n.read = true; });
            render();
            void refreshRunning();
        } catch (e) {
            alert(`Failed to mark all read: ${e.message}`);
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

    // TODO(deck): the open side of this handoff focuses a sheet that is still visibility:hidden for its first 180ms — defer to the next frame and prove it in checkSheetFocusReturn
    /** @param {Event} event */
    function onExtToggle(event) {
        const open = /** @type {CustomEvent} */ (event).detail.open;
        console.assert(typeof open === 'boolean', 'row: the kit answers one boolean pose');
        if (open) $('filter-input').focus();
        else clearQuery();
    }

    function openRow() { headerKit.setOpen(extRow(), true); }
    function closeRow() { headerKit.setOpen(extRow(), false); }

    extRow().addEventListener(EXT_EVENT, onExtToggle);

    function bindFilter() {
        const input = $('filter-input');
        // FETCH_LIMIT owns the cap — the tooltip must never hardcode it
        input.title = `Searches loaded notifications — newest ${FETCH_LIMIT} per instance.
Multiple words: every word must match somewhere.
Press / to focus · Esc to clear`;
        input.addEventListener('input', () => { applyQuery(input.value); trimFilter(input); });
        input.addEventListener('keydown', onFilterKey);
        $('filter-x').addEventListener('click', clearFilter);
        $('filter-status').addEventListener('click', onStatusClick);
        document.addEventListener('keydown', onGlobalKey);
        window.addEventListener('popstate', syncFilterFromUrl);
    }

    const onStatusClick = e => {
        if (e.target.closest('.filter-clear')) clearFilter();
    };

    function applyQuery(q) {
        console.assert(typeof q === 'string', 'applyQuery: raw input string — "" is filter off');
        if (q === query) return;
        const was = queryTokens(query).length > 0, now = queryTokens(q).length > 0;
        query = q;
        writeFilterState(q);
        if (!was && now) scrollTop();
        $('list').classList.toggle('fade-in', was && !now);
        render();
    }

    function trimFilter(input) {
        input.closest('.filter-wrap').classList.toggle('armed', input.value !== '');
    }

    function onFilterKey(e) {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        if (e.target.value) { e.target.value = ''; applyQuery(''); trimFilter(e.target); }
        else if (headerKit.isOpen(extRow())) closeRow();
        else e.target.blur();
    }

    const clearQuery = () => {
        const input = $('filter-input');
        input.value = '';
        applyQuery('');
        trimFilter(input);
    };

    function clearFilter() {
        clearQuery();
        $('filter-input').focus();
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
        openRow();
        input.focus();
        input.select();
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
        const input = $('filter-input');
        input.value = q;
        trimFilter(input);
        if (q) openRow();
    }

    function seedFilterFromUrl() {
        adoptQuery(readFilterState(location).q);
    }

    function syncFilterFromUrl() {
        const q = readFilterState(location).q;
        if (q === query) return;
        adoptQuery(q);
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
        console.assert(deepLink({ ...su, session: null }) ===
            `/workflow-log.html?instance=${inst}&session=sess%2F9&run=r%209`,
            'deepLink: session_run falls back to node_id when session missing');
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
        console.assert(scopeLabel('/a/b') === ' — …/b' &&
            scopeLabel('') === '' && scopeLabel(null) === '',
            'scopeLabel: scoped rail suffix, empty for fleet');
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
    const PHONE = 'phone';
    const DESKTOP = 'desktop';
    const DOCKED_CLAIM = 'docked under the rail, its seat hidden';
    const SUMMONED_CLAIM = 'summoned and closed at rest';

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
    const MIDLINE_CLAIM = 'the switch sits on the page midline';
    const LADDER_CLAIM = 'left · centre · right one row-gap apart';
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

    /** the never arm every exhaustive mode switch falls to — a third width is a compiler-visible hole, not a silent pose @param {never} mode */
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
        console.assert(getComputedStyle(centre).display !== 'none'
            && Math.abs(c.top - l.bottom - gap) <= RAIL_TOLERANCE_PX
            && Math.abs(r.top - c.bottom - gap) <= RAIL_TOLERANCE_PX,
            `rail: the stacked rail reads ${LADDER_CLAIM} (${gap}px) — the switch takes the middle row`);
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
        const html = $('list').innerHTML;
        console.assert(!html.includes('filter-wrap') && !html.includes('filter-status'),
            'deck: render leaves no search chrome inside #list (the wipe zone)');
        console.assert(!$('filter-status').hidden && $('filter-status').innerHTML.includes('Showing 1 of 2'),
            'deck: status strip renders into its persistent node, not the first list row');
        console.assert($('filter-status').innerHTML.includes('1 unread hidden'),
            'deck: unread-hidden math survives the relocation');
        query = '';
        render();
        console.assert($('filter-status').hidden,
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
        const chip = $('ntf-refreshCountdown');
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
    const FILTER_CLEAR = '.filter-clear';
    const LIST_FADE_CLASS = 'fade-in';
    const SHEET_TRANSITION_SUSPENDED = 'none';
    const FILTER_FIXTURE = {
        kind: 'node_run', node_id: 'n1', success: true, took: 1, ended_at: 1, read: false,
        id: 'r1', instance_path: '/x/deep/project', title: 'deploy-migration', prompt: null,
    };
    const FILTER_FIXTURE_QUERY = 'deploy';

    // the door's clock advances timers, never a css transition — the probe reads the sheet's settled pose
    /** @param {HTMLElement} row @param {() => void} probe */
    function withSheetTransitionSuspended(row, probe) {
        const live = row.style.transition;
        row.style.transition = SHEET_TRANSITION_SUSPENDED;
        try { probe(); } finally { row.style.transition = live; }
    }

    /** @param {HTMLElement} row @returns {HTMLElement} */
    function clearSeatOf(row) { return sanityKit.mustFind(row, FILTER_CLEAR, DECK_CHECK); }

    /** @param {HTMLElement} target */
    function pressEscapeOn(target) { target.dispatchEvent(new KeyboardEvent(KEYDOWN_EVENT, { key: ESCAPE_KEY, bubbles: true, cancelable: true })); }

    function paintFilterFixture() {
        console.assert(FILTER_FIXTURE.title.includes(FILTER_FIXTURE_QUERY),
            'deck: the fixture answers its own query — the sheet paints no .filter-clear for an unmatched filter');
        items = [{ ...FILTER_FIXTURE }];
        query = FILTER_FIXTURE_QUERY;
        render();
    }

    function checkSheetFocusReturn() {
        const row = extRow(), seat = extSeat();
        console.assert(!headerKit.isOpen(row),
            'deck: the focus probe starts from a closed sheet — an open one turns setOpen(true) into a no-op and the claim vacuous');
        const saved = { items, query };
        withSheetTransitionSuspended(row, () => {
            try { assertFocusPerPose(row, seat); } finally { restoreDeck(saved); }
        });
        console.log('OK: checkSheetFocusReturn');
    }

    /** @param {{ items: object[], query: string }} saved */
    function restoreDeck(saved) {
        items = saved.items; query = saved.query;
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
        const clear = clearSeatOf(row);
        clear.focus();
        console.assert(document.activeElement === clear,
            'deck: .filter-clear holds focus in the open sheet — the probe is focusable, so the claim below proves something');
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

    const SANITY_CHECKS = [
        checkCountdownChip, checkDeepLink, checkPromptClamp, checkOpenMarksRead, checkScopedInstances,
        checkBadgeWiring, checkFleetSeatWiring, checkHeroLayout, checkTimeWiring, checkFilterMatch,
        checkFilterHighlight, checkFilterRender, checkRailMount, checkDeckFollowsRail, checkTheRowPose, checkRailSheetOrder,
        checkRailLadder, checkRailRooms, checkSwitchRooms,
        checkSeatIds, checkRoomScope, checkKitsFollowTheRoom, checkColumnMeasure, checkRailSeatSize,
        checkRightClusterOrder, checkTimerSeatSteady, checkSearchChromeOutsideList, checkSearchToggleState, checkSheetFocusReturn,
        checkSlashShortcut, checkUrlState, checkCountFeed, checkViewSwitch,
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

    function restDeck() {
        const input = sanityKit.mustFind(document, '#filter-input', SEAT_LABEL);
        if (!(input instanceof HTMLInputElement)) throw new Error('sanity: #filter-input is an <input> — the door clears its value');
        input.value = '';
        input.disabled = false;
        trimFilter(input);
        sanityKit.mustFind(document, '#filter-status', SEAT_LABEL).hidden = true;
        sanityKit.mustFind(document, '#list', SEAT_LABEL).classList.remove('fade-in');
        closeRow();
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

    if (sanityDoorOpen) sanityKit.door(DOOR_SPEC); else boot();
})();
