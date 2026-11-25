// notifications.js — /notifications.html page logic.
// ?instance=<path> → that instance's notifications; no param → all instances.
// Read state changes via the explicit button or ANY consuming gesture — the "open ↗" chip, the title deep link and "show more" alike (seen content is read content; opening never costs a 2nd tap).
(function () {
    'use strict';

    const instanceParam = new URLSearchParams(location.search).get('instance');
    const POLL_SECONDS = 30; // list + running badge both ride this cadence
    let items = [];
    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools

    /** @typedef {{ start: () => void, reset: () => void, fail: () => void }} ChipClock */
    /** @typedef {(el: HTMLElement, seconds: number, opts?: object) => ChipClock} ChipFactory */
    const chipFactory = /** @type {Window & { OpenLoopCountdown: ChipFactory }} */ (/** @type {unknown} */ (window)).OpenLoopCountdown;
    /** @typedef {{ update: (instances: object[]) => void }} RunningBadgeHandle */
    /** @typedef {{ mount: (el: HTMLElement, opts: { scopePath?: string | null, pollSeconds: number }) => RunningBadgeHandle, label: (total: number) => string }} RunningBadgeModule */
    const badgeModule = /** @type {Window & { OpenLoopRunningBadge: RunningBadgeModule }} */ (/** @type {unknown} */ (window)).OpenLoopRunningBadge;
    /** @typedef {{ html: (o: object) => string }} PlaceholderModule */
    const placeholderModule = /** @type {Window & { OpenLoopPlaceholder: PlaceholderModule }} */ (/** @type {unknown} */ (window)).OpenLoopPlaceholder;
    if (!placeholderModule) throw new Error('notifications: placeholder.js failed to load — the quiet moments are required wiring, not an optional skin');
    /** @typedef {{ ago: (unixMs: number) => string, fmtDur: (seconds: number | null | undefined) => string }} OpenLoopAgeKit */
    const ageKit = /** @type {Window & { OpenLoopAge: OpenLoopAgeKit }} */ (/** @type {unknown} */ (window)).OpenLoopAge;
    if (!ageKit) throw new Error('notifications: agetime.js failed to load — the age stamp is required wiring, not an optional skin');
    /** @typedef {{ html: (o?: { took?: number | null, epochMs?: number | null }) => string, bind: (scope: ParentNode) => number, mount: (el: HTMLElement, opts?: { took?: number | null, epochMs?: number | null }) => HTMLElement }} RunTimerKit */
    const runTimerKit = /** @type {Window & { OpenLoopRunTimer: RunTimerKit }} */ (/** @type {unknown} */ (window)).OpenLoopRunTimer;
    if (!runTimerKit) throw new Error('notifications: runtimer.js failed to load — the run timer is required wiring, not an optional skin');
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
    let searchOpen = false;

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
        refreshRunning();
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
        const chip = $('refreshCountdown');
        if (!(chip instanceof HTMLButtonElement)) {
            throw new Error('notifications: #refreshCountdown chip missing — the countdown chip is required markup');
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
        const badge = $('running-badge');
        if (!(badge instanceof HTMLElement)) throw new Error('notifications: #running-badge missing — the running badge is required markup');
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
        const el = $('running-timer');
        if (!(el instanceof HTMLElement)) throw new Error('notifications: #running-timer missing — the run timer seat is required markup');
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
    function refreshRunning() {
        fetchJson('/api/instances')
            .then(data => feedRunningInstruments(scopedInstances(data, instanceParam)))
            .catch(() => {});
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
        const pill = $('unread-pill');
        pill.textContent = badgeModule.label(unread); // the pill reuses the badge's cap grammar — one 99+ rule
        pill.classList.toggle('zero', unread === 0);
        $('mark-all').classList.toggle('visible', unread > 0);
    }

    function rowHtml(n) {
        return `<div class="notif${n.read ? '' : ' unread'}" data-id="${esc(n.id)}">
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
        const el = $('toolbar-scope');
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
    // let, not a function declaration: the ISOLATED_RUN suite stubs and restores this binding.
    let markRead = function markRead(ds) {
        const url = `${instBase(ds.inst)}/${encodeURIComponent(ds.kind)}/${encodeURIComponent(ds.ref)}/read`;
        const n = items.find(x => x.id === ds.ref && x.instance_path === ds.inst);
        if (n) n.read = true;
        render();
        if (navigator.sendBeacon && navigator.sendBeacon(url)) return;
        fetchJson(url, { method: 'POST' })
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
        } catch (e) {
            alert(`Failed to mark all read: ${e.message}`);
        }
    }

    // ── filter wiring ──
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
        $('search-toggle').addEventListener('click', toggleSearch);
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
        else if (searchOpen) toggleSearch();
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

    function onGlobalKey(e) {
        if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
        const tag = document.activeElement?.tagName;
        if (tag && /INPUT|TEXTAREA|SELECT/.test(tag)) return;
        e.preventDefault();
        const input = $('filter-input');
        if (input.disabled) return;
        if (!searchOpen) setSearchOpen(true);
        input.focus();
        input.select();
    }

    // ── mobile deck summon — ≤768px CSS owns visibility, JS owns state ──
    function setSearchOpen(open) {
        searchOpen = open;
        document.body.classList.toggle('search-open', open);
        $('search-toggle').setAttribute('aria-expanded', String(open));
    }

    function toggleSearch() {
        setSearchOpen(!searchOpen);
        if (searchOpen) { $('filter-input').focus(); return; }
        $('search-toggle').focus();
        // a hidden filter is a trap — closing the deck drops the query with it
        if (query) clearQuery();
    }

    // ── ?q= lifecycle: seed before first load, sync on back/forward ──
    // a query arriving from the URL summons the deck — a hidden active filter is a trap
    function adoptQuery(q) {
        query = q;
        const input = $('filter-input');
        input.value = q;
        trimFilter(input);
        if (q) setSearchOpen(true);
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

    // ── Sanity checks (flip ISOLATED_RUN=true to run in DevTools) ────────────
    async function runSanityChecks() {
        runningBadge = makeRunningBadge(); // the suite skips the else-branch init, yet checkCountdownChip's mocked polls drive refreshRunning → update
        fleetSeatEl = makeFleetSeat(); // same: the mocked polls drive feedRunningInstruments → mount
        await checkCountdownChip();
        checkDeepLink();
        checkPromptClamp();
        checkOpenMarksRead();
        checkScopedInstances();
        checkBadgeWiring();
        await checkFleetSeatWiring();
        checkHeroLayout();
        checkTimeWiring();
        checkFilterMatch();
        checkFilterHighlight();
        checkFilterRender();
        checkSearchChromeOutsideList();
        checkSearchToggleState();
        checkUrlState();
        console.log('All sanity checks passed.');
    }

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
        console.assert(badgeModule && typeof badgeModule.label === 'function',
            'running badge: the shared module is wired (runningbadge.js loads before notifications.js)');
        console.assert(badgeModule.label(0) === '0' && badgeModule.label(100) === '99+',
            'running badge: the unread pill reuses the module cap — 0 stays, 100+ reads 99+');
        console.log('OK: badge wiring');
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
            refreshRunning();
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
            'scopeLabel: scoped toolbar suffix, empty for fleet');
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
        setSearchOpen(true);
        render();
        console.assert(searchOpen && document.body.classList.contains('search-open'),
            'deck: open state survives a render (module-level, not DOM-resident)');
        console.assert($('search-toggle').getAttribute('aria-expanded') === 'true',
            'deck: aria-expanded syncs on open');
        const saved = query;
        query = 'trap';
        toggleSearch(); // focus-return is a browser concern — not assertable against this DOM stub
        console.assert(!searchOpen && !document.body.classList.contains('search-open') &&
            $('search-toggle').getAttribute('aria-expanded') === 'false',
            'deck: close flips state, body class and aria');
        console.assert(query === '',
            'deck: closing drops the query — a hidden filter is a trap');
        query = saved;
        console.log('OK: search toggle state');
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
        const chip = $('refreshCountdown');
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

    if (ISOLATED_RUN) runSanityChecks();
    else {
        paintLoading();
        renderScope(); seedFilterFromUrl(); bindFilter();
        countdownChip = bindCountdownChip();
        runningBadge = makeRunningBadge(); // before load() — refreshRunning already feeds it
        fleetSeatEl = makeFleetSeat(); // same order, same reason — the seat rides the badge's poll
        load();
    }
})();
