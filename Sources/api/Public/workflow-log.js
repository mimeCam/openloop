// workflow-log.js — graph-view session log

(function () {
    'use strict';

    // ── State ────────────────────────────────────────────────────────────────
    let minimapObserver  = null;
    let resizeObserver   = null;
    let zoomLevel        = 1.0;
    let minimapCollapsed = false;
    let logMap           = new Map();
    let currentLogs      = null;
    let personaIndex     = new Map();
    const ZOOM_STEPS    = [0.25, 0.50, 0.75, 1.00, 1.25, 1.50];
    const ISOLATED_RUN  = false;
    const sanityRequested = new URLSearchParams(window.location.search).has('sanity');
    const sanityDoorOpen   = ISOLATED_RUN || sanityRequested;
    /** @typedef {{ COPY: { retry: string, turnDel: { rest: string, armed: string, busy: string }, hint: { progress: string, summarizing: string, failed: string, noSummary: string } },
     * panelCloseHtml: () => string, threadCloseHtml: () => string, composerHtml: (prefix: string) => string, hintHtml: (text: string) => string,
     * failedHtml: (prefix: string) => string, seedHtml: (prefix: string) => string,
     * footerPose: (prefix: string, state: { tip?: { id: string, status: string, summary?: string | null } | null, busy?: string | null,
     *     seed?: boolean, seedInFlight?: boolean }) => { key: string, html: string },
     * summaryEditHtml: (runId: string, hasSummary: boolean) => string,
     * summaryUpdateHtml: (prefix: string) => string, turnDelHtml: (runId: string, title: string, busy: boolean) => string,
     * dockHtml: (inner: string) => string, runSanityChecks: () => void }} SeatsKit */
    const SEAT_PREFIX = 'thread';
    const seats = /** @type {Window & { OpenLoopSeats: SeatsKit }} */ (/** @type {unknown} */ (window)).OpenLoopSeats;
    if (!seats) throw new Error('workflow-log: seats.js failed to load — the shared seats are required wiring, not an optional skin');
    // Panel physics (clamp, drag, mobile sheet) live in panel.js,
    // shared with graph.html via window.OpenLoopPanel.
    /** @typedef {{ ago: (unixMs: number) => string, fmtDur: (seconds: number | null | undefined) => string }} OpenLoopAgeKit */
    const ageKit = /** @type {Window & { OpenLoopAge: OpenLoopAgeKit }} */ (/** @type {unknown} */ (window)).OpenLoopAge;
    if (!ageKit) throw new Error('workflow-log: agetime.js failed to load — the age stamp is required wiring, not an optional skin');
    /** @typedef {{ html: (o: object) => string }} PlaceholderModule */
    const placeholderModule = /** @type {Window & { OpenLoopPlaceholder: PlaceholderModule }} */ (/** @type {unknown} */ (window)).OpenLoopPlaceholder;
    if (!placeholderModule) throw new Error('workflow-log: placeholder.js failed to load — the quiet moments are required wiring, not an optional skin');
    /** @typedef {{ html: (o?: { took?: number | null, epochMs?: number | null }) => string, bind: (scope: ParentNode) => number }} RunTimerKit */
    const runTimerKit = /** @type {Window & { OpenLoopRunTimer: RunTimerKit }} */ (/** @type {unknown} */ (window)).OpenLoopRunTimer;
    if (!runTimerKit) throw new Error('workflow-log: runtimer.js failed to load — the run timer is required wiring, not an optional skin');
    /** @typedef {{ key: 'running' | 'pass' | 'fail', title: string, chipTitle: string }} DoorState */
    /** @typedef {(() => void | Promise<void>)[]} CheckList */
    /** @typedef {{ mode: Function, faceProps: Function, mustFind: Function,
     *     door: (spec: { seat: string, rest: (state: DoorState) => void, stub: () => typeof fetch, checks: CheckList, settle?: () => void | Promise<void> }) => Promise<void>,
     *     FACE_PROPS: string[] }} SanityKit */
    const sanityKit = /** @type {Window & { OpenLoopSanity: SanityKit }} */ (/** @type {unknown} */ (window)).OpenLoopSanity;
    if (!sanityKit) throw new Error('workflow-log: sanity.js failed to load — the mirror is required wiring, not an optional skin');
    /** @typedef {{ build: (thread: any[], body: HTMLElement) => Element | null, wire: (page: { rebuild: () => void }) => void, runSanityChecks: () => void, geometry: (body: HTMLElement) => { top: number, height: number, offsets: number[] }, host: (body: HTMLElement) => HTMLElement | null, TOP_AIR: number, laneBodyClass: () => string, laneClears: (paddingRight: number) => boolean, laneEdge: () => number, laneFloor: () => number, laneHit: () => number }} JumpRailKit */
    const jumpRailKit = /** @type {Window & { OpenLoopJumpRail: JumpRailKit }} */ (/** @type {unknown} */ (window)).OpenLoopJumpRail;
    if (!jumpRailKit) throw new Error('workflow-log: jump-rail.js failed to load — the shared jump rail is required wiring, not an optional skin');
    /** @typedef {{ repaint: (adapter: { el: Element, thread: any[], rowsHtml: (thread: any[]) => string, syncChrome: (thread: any[]) => void, bind: (el: Element) => void }) => void, buildRail: (thread: any[], el: Element) => void, runSanityChecks: () => void }} ChatPanelKit */
    const chatPanel = /** @type {Window & { OpenLoopChatPanel: ChatPanelKit }} */ (/** @type {unknown} */ (window)).OpenLoopChatPanel;
    if (!chatPanel) throw new Error('workflow-log: chat-panel.js failed to load — the shared chat panel is required wiring, not an optional skin');
    jumpRailKit.wire({ rebuild: rebuildJumpRail });

    // ── Follow-up thread state (the panel's second, exclusive mode) ─────────
    let instanceParam     = null;   // set in init, threads POST against it
    let sessionParam      = null;
    let sessionSuccess    = false;  // every session log row succeeded
    let threadMode        = false;  // panel shows the follow-up thread
    let threadAutoOpened  = false;  // auto-open fires once per page load
    let threadAutoSeeded  = false;  // auto-seed fires once per page load (page open is the only trigger)
    let seedInFlight      = false;  // a seed POST is airborne — the dock waits, never a CTA
    const SEED_RACE_STATUS = 409;   // another tab seeded first — benign on the auto path
    const PAGE_SEEDS_EMPTY_THREAD = true;
    let threadRows        = [];     // graph run logs anchored on the session
    let threadJson        = '';     // change guard for polling re-renders
    let threadFooterKey   = null;   // footer re-render guard (draft preserve)
    let threadPoll        = null;
    let threadSummaryEditing = false;
    let pendingThreadFocus = null;  // ?run=<id> — beacon after first render

    // ── Entry ────────────────────────────────────────────────────────────────
    function init() {
        const params   = new URLSearchParams(window.location.search);
        const instance = params.get('instance');
        const session  = params.get('session');
        document.getElementById('wl-close-btn').addEventListener('click', () => window.close());
        document.getElementById('wl-zoom-in') .addEventListener('click', () => stepZoom(1));
        document.getElementById('wl-zoom-out').addEventListener('click', () => stepZoom(-1));
        document.getElementById('wl-zoom-label').addEventListener('click', () => applyZoom(1.0));
        document.getElementById('followup-open-btn').addEventListener('click', () => openFollowUpPanel());
        // Shared width memory: localStorage['openloop-panel-w'] is a contract
        // with graph.html — both pages run the identical clamp in panel.js.
        OpenLoopPanel.initPanelResize();
        // One door listener for both panel modes (persona view + follow-up
        // thread), bound once — the old per-open handlers stacked.
        OpenLoopBubble.bindExpand(null, rebuildJumpRail);
        // One copy listener, same contract — with the execCommand fallback
        // for insecure origins and the error surface this page never had.
        OpenLoopBubble.bindCopy(null, showError);
        OpenLoopBlocks.init({
            post: id => threadFetchJson(`/api/instances/${encodeURIComponent(instanceParam)}/blocks/${encodeURIComponent(id)}/run`, { method: 'POST' }),
            refresh: async () => { threadJson = ''; await loadThread(false); },
            slopProse: true,
        });
        // Width and webfont arrival change how many lines a text paints —
        // re-gate the panel once geometry settles (never mid-drag).
        document.addEventListener('openloop:panel-resized', regatePanelBubbles);
        if (document.fonts?.ready) document.fonts.ready.then(regatePanelBubbles);
        let resizeTimer = null; // rotation: the panel is 100vw on mobile
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(regatePanelBubbles, 150);
        });
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                // the squeeze pose leaves first — a selection must not vanish behind the panel close
                if (threadMode && OpenLoopSqueeze.isMode()) { OpenLoopSqueeze.exit(); return; }
                closeDetailPanel();
                return;
            }
            if (!(e.metaKey || e.ctrlKey)) return;
            if (e.key === '=' || e.key === '+') { e.preventDefault(); stepZoom(1); }
            else if (e.key === '-')             { e.preventDefault(); stepZoom(-1); }
            else if (e.key === '0')             { e.preventDefault(); applyZoom(1.0); }
        });
        if (sanityDoorOpen) {
            console.assert(typeof sanityKit.door === 'function', 'workflow-log: sanity.js carries the door — the page cannot fall back to its own loop');
            sanityKit.door(DOOR_SPEC);
            return;
        }
        if (!instance || !session) { showError('Missing instance or session parameter in URL.'); return; }
        instanceParam = instance;
        sessionParam  = session;
        pendingThreadFocus = params.get('run'); // session_run deep links
        document.getElementById('wl-session-id').textContent = session;
        loadAndRender(instance, session);
    }

    async function loadAndRender(instance, session) {
        try {
            await loadPersonas(instance);
            const url = `/api/instances/${encodeURIComponent(instance)}/logs/sessions/${encodeURIComponent(session)}`;
            render(await fetchJson(url));
        } catch (err) {
            showError(err.message, 'Failed to load logs'); // the kit escapes msg once
        }
    }

    async function fetchJson(url) {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    }

    async function loadPersonas(instance) {
        try {
            const data = await fetchJson('/api/instances');
            await Promise.all(personaSources(data.instances, instance).map(fetchPersonasAt));
        } catch { /* persona enrichment is best-effort — a failed source adds nothing */ }
    }

    function personaSources(instances, self) {
        const chain = parentChainOf(instances, self);
        const globals = instances.filter(i => i.isGlobalShare && !chain.includes(i.path)).map(i => i.path);
        return [self, ...chain.slice(0, -1), ...globals].filter(Boolean);
    }

    async function fetchPersonasAt(path) {
        try {
            const data = await fetchJson(`/api/instances/${encodeURIComponent(path)}/personas`);
            (data.personas || []).forEach(p => personaIndex.set(p.id, p));
        } catch { /* best-effort enrichment — the log still renders without this source */ }
    }

    function parentChainOf(instances, self) {
        const parentOf = Object.fromEntries(instances.map(i => [i.path, i.parentPath]));
        return chainToRoot(self, parentOf).reverse();
    }

    function chainToRoot(path, parentOf) {
        const out = [];
        for (let cur = path; cur && !out.includes(cur); cur = parentOf[cur]) out.push(cur);
        return out;
    }

    function render(data) {
        if (!data.logs || !data.logs.length) { showEmpty(); return; }
        const logs = data.logs.filter(l => l.personaId != null);
        if (!logs.length) { showEmpty(); return; }
        // Follow-ups gate on the whole session having succeeded — the
        // backend enforces the same via the run_ends row.
        sessionSuccess = data.logs.every(l => l.success);
        syncFollowupButton();
        if (sessionSuccess && !threadAutoOpened) {
            threadAutoOpened = true; // auto-open once, then the button reopens
            openFollowUpPanel();
        }
        renderToolbar(data);
        const { tiers, avg } = computeSpeedTiers(logs);
        document.getElementById('wl-avg-duration').textContent = `avg: ${ageKit.fmtDur(avg)}`;
        placeNodes(data.levels, logs, tiers);
        const nodeMap = buildNodeMap();
        currentLogs = logs;
        requestAnimationFrame(() => {
            drawEdges(logs, nodeMap);
            buildMinimap(data.levels, logs, tiers);
            watchCanvasResize(() => drawEdges(logs, nodeMap));
        });
    }

    // ── Toolbar ───────────────────────────────────────────────────────────────
    function renderToolbar(data) {
        document.getElementById('wl-workflow-name').textContent = data.logs[0]?.workflowId || '';
        applyStatusDot(data.logs);
        applyTimeRange(data.logs);
    }

    function applyStatusDot(logs) {
        if (!logs.every(l => l.success)) {
            document.getElementById('wl-status-dot').classList.add('error');
        }
    }

    function applyTimeRange(logs) {
        const starts = logs.map(l => l.started_at).sort((a, b) => a - b);
        const ends   = logs.map(l => l.ended_at).sort((a, b) => a - b);
        const fmt    = ms => new Date(ms).toTimeString().slice(0, 8);
        document.getElementById('wl-time-range').textContent =
            `${fmt(starts[0])} \u2192 ${fmt(ends[ends.length - 1])}`;
    }

    // ── Graph layout ──────────────────────────────────────────────────────────
    function placeNodes(levels, logs, tiers) {
        const grid     = document.getElementById('graph-grid');
        const lvs      = levels.length ? levels : deriveLevels(logs);
        const byLevel  = groupLogsByLevel(logs);
        const colsHtml = lvs.map(lv => levelColumn(lv, byLevel.get(lv.levelIndex) || [], tiers)).join('');
        grid.innerHTML = `<svg id="edge-layer"></svg>${colsHtml}`;
        buildLogMap(logs);
        bindCards(grid);
    }

    function bindCards(grid) {
        bindCardHover(grid);
        bindCardClick(grid);
        bindAvatarFallbacks(grid);
    }

    function deriveLevels(logs) {
        const seen = new Set();
        return logs
            .map(l => l.level ?? 0)
            .filter(lv => !seen.has(lv) && seen.add(lv))
            .sort((a, b) => a - b)
            .map(lv => ({ levelIndex: lv, label: `L${lv + 1}` }));
    }

    function groupLogsByLevel(logs) {
        const map = new Map();
        for (const log of logs) {
            const key = log.level ?? 0;
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(log);
        }
        return map;
    }

    function levelColumn(lv, logs, tiers) {
        const header = `<div class="col-header">${esc(lv.label)}</div>`;
        const cards  = logs.map(log => renderNodeCard(log, tiers)).join('');
        return `<div class="level-col" data-level="${lv.levelIndex}">${header}${cards}</div>`;
    }

    function renderNodeCard(log, tiers) {
        const name       = log.personaId || 'unknown';
        const speedAttr  = tiers ? ` data-speed="${tiers.get(name) || 'blue'}"` : '';
        const body       = nodeCardBody();
        const bodyHtml   = body ? `<div class="node-card-body">${body}</div>` : '';
        return `<div class="node-card is-persona" data-persona-id="${esc(name)}"${speedAttr}>${nodeCardHeader(log, name)}${bodyHtml}</div>`;
    }

    // TODO: live leg — seat html({ epochMs: log.started_at }) here + bind(grid) in bindCards once the payload grows in-flight rows.
    function nodeCardHeader(log, name) {
        const seat = runTimerKit.html({ took: log.took });
        return `<div class="node-card-header">${personaAvatar(name)}<span class="node-card-name">${esc(name)}</span><div class="node-card-meta">${seat}</div></div>`;
    }

    function nodeCardBody() {
        return '';
    }

    // Copy buttons: markup AND behavior live in bubble.js (bindCopy, bound
    // once at init) — this file's per-render twin called
    // navigator.clipboard.writeText bare, which throws on insecure origins
    // (http on a LAN IP/hostname) and left every copy button dead.

    function bindCardHover(container) {
        container.querySelectorAll('.node-card').forEach(card => {
            card.addEventListener('mouseenter', () => highlightEdges(card.dataset.personaId, true));
            card.addEventListener('mouseleave', () => highlightEdges(null, false));
        });
    }

    // ── Log map ───────────────────────────────────────────────────────────────
    function buildLogMap(logs) {
        logMap = new Map();
        for (const log of logs) logMap.set(log.personaId, log);
    }

    // ── Detail panel ──────────────────────────────────────────────────────────
    function bindCardClick(container) {
        container.querySelectorAll('.node-card.is-persona').forEach(card => {
            card.addEventListener('click', () => {
                const log = logMap.get(card.dataset.personaId);
                if (!log) return;
                document.querySelectorAll('.node-card.selected').forEach(c => c.classList.remove('selected'));
                card.classList.add('selected');
                openDetailPanel(log);
            });
        });
        document.getElementById('graph-canvas').addEventListener('click', e => {
            if (!e.target.closest('.node-card')) closeDetailPanel();
        });
    }

    function openDetailPanel(log) {
        exitThreadMode(); // the panel's two modes are mutually exclusive
        const panel = document.getElementById('detail-panel');
        const inner = document.getElementById('detail-panel-inner');
        inner.innerHTML = renderDetailContent(log);
        OpenLoopBubble.gateBubbles(inner); // same script turn: no flash of unfolded text
        panel.classList.add('open');
        document.getElementById('graph-canvas').classList.add('panel-open');
        panel.querySelector('.detail-panel-close').addEventListener('click', closeDetailPanel);
        bindAvatarFallbacks(panel);
    }

    function closeDetailPanel() {
        exitThreadMode();
        document.getElementById('detail-panel').classList.remove('open');
        document.getElementById('graph-canvas').classList.remove('panel-open');
        document.querySelectorAll('.node-card.selected').forEach(c => c.classList.remove('selected'));
    }

    // A wider panel can free a folded text, a narrower one folds a free
    // one (the panel is the only text surface here — cells render no body).
    // OPEN stays OPEN: the gate never re-folds an expanded text.
    function regatePanelBubbles() {
        OpenLoopBubble.gateBubbles(document.getElementById('detail-panel-inner'));
    }

    function renderDetailContent(log) {
        return renderDetailHeader(log) + `<div class="detail-panel-body">${renderDetailBubbles(log)}</div>`;
    }

    function renderDetailHeader(log) {
        console.assert(log.took == null || typeof log.took === 'number',
            'renderDetailHeader: took is wire seconds or absent — fmtDur owns the wording');
        const name = esc(log.personaId || 'unknown');
        return `<div class="detail-panel-header">` +
               `<div class="detail-panel-accent"></div>` +
               personaAvatar(log.personaId) +
               `<div class="detail-panel-title">` +
               `<div class="detail-panel-name">${name}</div>` +
               `<div class="detail-panel-meta">took ${ageKit.fmtDur(log.took)}</div>` +
               `</div>` +
               seats.panelCloseHtml() +
               `</div>`;
    }

    function renderDetailContexts(parents) {
        return (parents || []).map(p =>
            `<div class="detail-section context-section"><div class="detail-section-label">CONTEXT · ${esc(p.id)}</div>${OpenLoopBubble.bubbleHtml('context', p.text)}</div>`
        ).join('');
    }

    function renderDetailBubbles(log) {
        const contexts = renderDetailContexts(log.msg.parents);
        const input    = log.msg.input
            ? `<div class="detail-section input-section"><div class="detail-section-label">INPUT</div>${OpenLoopBubble.bubbleHtml('input', log.msg.input)}</div>`
            : '';
        const outCls   = log.success ? 'output' : 'output error';
        const outSect  = log.success ? 'output-section' : 'error-section';
        const result   = `<div class="detail-section ${outSect}"><div class="detail-section-label">${log.success ? 'RESULT' : 'ERROR'}</div>${OpenLoopBubble.bubbleHtml(outCls, log.msg.output || '(empty)')}</div>`;
        return contexts + input + result;
    }

    // ── Edge drawing ──────────────────────────────────────────────────────────
    function buildNodeMap() {
        const map = new Map();
        document.querySelectorAll('.node-card').forEach(card => map.set(card.dataset.personaId, card));
        return map;
    }

    function drawEdges(logs, nodeMap) {
        const svg  = document.getElementById('edge-layer');
        const grid = document.getElementById('graph-grid');
        if (!svg || !grid) return;
        svg.setAttribute('width', grid.scrollWidth);
        svg.setAttribute('height', grid.scrollHeight);
        svg.innerHTML = '';
        logs.forEach(log => drawLogEdges(log, nodeMap, svg));
    }

    function drawLogEdges(log, nodeMap, svg) {
        const toId = log.personaId;
        const toEl = nodeMap.get(toId);
        if (!toEl) return;
        (log.msg.parents || []).forEach(p => {
            const fromEl = nodeMap.get(p.id);
            if (fromEl) svg.appendChild(edgePath(fromEl, toEl, p.id, toId));
        });
    }

    function elPosInGrid(el) {
        const grid   = document.getElementById('graph-grid');
        const er = el.getBoundingClientRect();
        const gr = grid.getBoundingClientRect();
        return {
            x: (er.left - gr.left) / zoomLevel,
            y: (er.top  - gr.top)  / zoomLevel,
            w: er.width  / zoomLevel,
            h: er.height / zoomLevel
        };
    }

    function edgeGeometry(fromEl, toEl) {
        const f = elPosInGrid(fromEl);
        const t = elPosInGrid(toEl);
        const x1 = f.x + f.w / 2, y1 = f.y + f.h;   // bottom-center
        const x2 = t.x + t.w / 2, y2 = t.y;           // top-center
        return { x1, y1, x2, y2, cy: (y1 + y2) / 2 };
    }

    function svgEl(tag, attrs) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
        Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
        return el;
    }

    function edgePath(fromEl, toEl, fromId, toId) {
        const { x1, y1, x2, y2, cy } = edgeGeometry(fromEl, toEl);
        const g = svgEl('g', {});
        g.dataset.from = fromId; g.dataset.to = toId;
        g.appendChild(svgEl('path', {
            d: `M${x1},${y1} C${x1},${cy} ${x2},${cy} ${x2},${y2}`,
            stroke: 'var(--edge-color)', 'stroke-width': '1.5',
            fill: 'none', 'stroke-linecap': 'round'
        }));
        g.appendChild(svgEl('circle', { cx: x2, cy: y2, r: '3.5', fill: '#34c759', opacity: '0.6' }));
        return g;
    }

    function watchCanvasResize(fn) {
        if (resizeObserver) resizeObserver.disconnect();
        resizeObserver = new ResizeObserver(fn);
        resizeObserver.observe(document.getElementById('graph-grid'));
    }

    function highlightEdges(personaId, active) {
        const svg = document.getElementById('edge-layer');
        if (!svg) return;
        svg.querySelectorAll('g').forEach(g => {
            const hit = active && (g.dataset.from === personaId || g.dataset.to === personaId);
            g.style.opacity = active ? (hit ? '1' : '0.15') : '';
            const path = g.querySelector('path');
            if (!path) return;
            path.setAttribute('stroke', hit ? 'var(--edge-color-hover)' : 'var(--edge-color)');
            path.setAttribute('stroke-width', hit ? '2' : '1.5');
        });
    }

    // ── Zoom ──────────────────────────────────────────────────────────────────
    function applyZoom(level) {
        zoomLevel = Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], Math.max(ZOOM_STEPS[0], level));
        document.getElementById('graph-grid').style.zoom = zoomLevel;
        document.getElementById('graph-grid').style.setProperty('--node-col-width', `calc(100vw / ${zoomLevel})`);
        document.getElementById('wl-zoom-label').textContent = Math.round(zoomLevel * 100) + '%';
        document.getElementById('wl-zoom-out').disabled = zoomLevel <= ZOOM_STEPS[0];
        document.getElementById('wl-zoom-in') .disabled = zoomLevel >= ZOOM_STEPS[ZOOM_STEPS.length - 1];
        if (currentLogs) {
            const nodeMap = buildNodeMap();
            requestAnimationFrame(() => drawEdges(currentLogs, nodeMap));
        }
    }

    function stepZoom(dir) {
        const cur  = ZOOM_STEPS.findIndex(s => Math.abs(s - zoomLevel) < 0.01);
        const next = ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, (cur === -1 ? 3 : cur) + dir))];
        applyZoom(next);
    }

    // ── Mini-map ───────────────────────────────────────────────────────────────
    function buildMinimap(levels, logs, tiers) {
        const map        = document.getElementById('minimap');
        const workflowId = logs[0]?.workflowId || 'Workflow';
        const lvs        = levels.length ? levels : deriveLevels(logs);
        const groups     = groupPersonasByLevel(lvs, logs);
        const groupsHtml = lvs.map(lv => minimapLevelGroup(lv, groups.get(lv.levelIndex) || [], tiers)).join('');
        map.innerHTML    = minimapHtml(workflowId, groupsHtml);
        wireMinimapDots(map);
        wireMinimapToggle(map);
        setupMinimapObserver();
    }

    function minimapHtml(workflowId, groupsHtml) {
        const toggle = `<button class="btn wl-icon-btn mm-toggle-btn" data-size="xs" title="Collapse" aria-label="Collapse" aria-expanded="true">&#x2303;</button>`;
        const label  = `<div class="mm-workflow-label">${esc(workflowId)}</div>`;
        const levels = `<div class="mm-levels">${groupsHtml}</div>`;
        return toggle + label + levels;
    }

    function wireMinimapDots(map) {
        map.querySelectorAll('.mm-persona-dot').forEach(dot =>
            dot.addEventListener('click', () => onMinimapTap(dot.dataset.personaId))
        );
    }

    function wireMinimapToggle(map) {
        map.querySelector('.mm-toggle-btn').addEventListener('click', toggleMinimap);
        if (shouldCollapseMinimap()) toggleMinimap();
    }

    // Phones start collapsed: the map is a pill, not a wall (UX spec §4.3)
    function shouldCollapseMinimap() {
        return OpenLoopPanel.isMobileWidth() && !minimapCollapsed;
    }

    function toggleMinimap() {
        minimapCollapsed = !minimapCollapsed;
        const map = document.getElementById('minimap');
        const label  = map.querySelector('.mm-workflow-label');
        const levels = map.querySelector('.mm-levels');
        const btn    = map.querySelector('.mm-toggle-btn');
        if (minimapCollapsed) {
            label.style.display  = 'none';
            levels.style.display = 'none';
            map.classList.add('collapsed');
        } else {
            map.classList.remove('collapsed');
            label.style.display  = '';
            levels.style.display = '';
        }
        btn.title = minimapCollapsed ? 'Expand' : 'Collapse';
        btn.setAttribute('aria-label', minimapCollapsed ? 'Expand' : 'Collapse');
        btn.setAttribute('aria-expanded', minimapCollapsed ? 'false' : 'true');
        btn.innerHTML = minimapCollapsed ? '&#x2304;' : '&#x2303;';
    }

    function minimapLevelGroup(lv, entries, tiers) {
        const dots = entries.map(e => {
            const tier = tiers ? tiers.get(e.id) : null;
            const spdAttr = tier ? ` data-speed="${tier}"` : '';
            return `<button class="mm-persona-dot" data-persona-id="${esc(e.id)}"${spdAttr}>${esc(e.id.slice(0, 6))}</button>`;
        }).join('');
        return `<div class="mm-level-group"><div class="mm-level-label">${esc(lv.label)}</div>${dots}</div>`;
    }

    function groupPersonasByLevel(levels, logs) {
        const result = new Map();
        for (const lv of levels) result.set(lv.levelIndex, []);
        for (const log of logs) {
            const key = log.level ?? 0;
            if (!result.has(key)) result.set(key, []);
            result.get(key).push({ id: log.personaId || 'unknown' });
        }
        return result;
    }

    function flashDot(personaId) {
        const dot = document.querySelector(`.mm-persona-dot[data-persona-id="${CSS.escape(personaId)}"]`);
        if (!dot) return;
        dot.style.filter = 'brightness(1.5)';
        setTimeout(() => { dot.style.filter = ''; }, 150);
    }

    function glowCard(card) {
        const tier = card.dataset.speed || 'green';
        const colors = { green: [52,199,89], blue: [10,132,255], red: [255,69,58] };
        const [r,g,b] = colors[tier];
        card.style.transition = 'box-shadow 600ms ease';
        card.style.boxShadow  = `0 4px 32px rgba(${r},${g},${b},0.28), 0 0 0 2px rgba(${r},${g},${b},0.35)`;
        setTimeout(() => { card.style.boxShadow = ''; }, 1200);
    }

    function onMinimapTap(personaId) {
        const card = document.querySelector(`.node-card[data-persona-id="${CSS.escape(personaId)}"]`);
        if (!card) return;
        flashDot(personaId);
        const reduced = OpenLoopPanel.reducedMotion();
        card.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start', inline: 'start' });
        requestAnimationFrame(() => glowCard(card));
    }

    function setupMinimapObserver() {
        if (minimapObserver) minimapObserver.disconnect();
        minimapObserver = new IntersectionObserver(
            entries => entries.forEach(highlightActiveDot),
            { root: document.getElementById('graph-canvas'), threshold: 0.5 }
        );
        document.querySelectorAll('.node-card').forEach(card => minimapObserver.observe(card));
    }

    function highlightActiveDot(entry) {
        const pid = entry.target.dataset.personaId;
        const dot = document.querySelector(`.mm-persona-dot[data-persona-id="${CSS.escape(pid)}"]`);
        if (dot) dot.classList.toggle('active', entry.isIntersecting);
    }

    // ── Follow-up thread (session RUN conversation) ───────────────────────────
    // graph_run_logs rows anchored on the session UUID — run 0 is the seeded
    // original answer, the rest are follow-up turns. The panel's second,
    // exclusive mode: same shell as persona logs, different body + footer.

    const threadUrl = suffix =>
        `/api/instances/${encodeURIComponent(instanceParam)}/graph/sessions/${encodeURIComponent(sessionParam)}${suffix || ''}`;

    async function threadFetchJson(url, opts) {
        const res = await fetch(url, opts);
        if (!res.ok) {
            const body = (await res.text()).slice(0, 200);
            const err = new Error(body ? `HTTP ${res.status}: ${body}` : `HTTP ${res.status}`);
            err.status = res.status; // callers gate on codes, never on message prose
            throw err;
        }
        return res.json();
    }

    function syncFollowupButton() {
        document.getElementById('followup-open-btn')
            .classList.toggle('visible', sessionSuccess);
    }

    function openFollowUpPanel() {
        threadMode = true;
        document.querySelectorAll('.node-card.selected').forEach(c => c.classList.remove('selected'));
        const panel = document.getElementById('detail-panel');
        document.getElementById('detail-panel-inner').innerHTML = threadShellHtml();
        panel.classList.add('open');
        document.getElementById('graph-canvas').classList.add('panel-open');
        panel.querySelector('.detail-panel-close').addEventListener('click', closeDetailPanel);
        const squeezeBtn = panel.querySelector('.squeeze-btn');
        if (squeezeBtn) squeezeBtn.addEventListener('click', toggleSqueezeMode);
        threadJson = '';
        threadFooterKey = null;
        startThreadPoll();
        loadThread(true);
    }

    // Header → scroll body (messages only) → dock (the pinned footer).
    // The composer lives in the dock, outside the scroll body: reading a
    // long thread and writing the next turn are one glance, not a scroll
    // round trip. #thread-footer inside it is the state machine's slot —
    // renderThreadFooter rewrites only that inner div, never the dock.
    function threadShellHtml() {
        return `<div class="detail-panel-header">` +
            `<div class="detail-panel-accent"></div>` +
            `<div class="detail-panel-title">` +
            `<div class="detail-panel-name">Follow-up conversation</div>` +
            `<div class="detail-panel-meta" id="thread-meta">loading…</div>` +
            `</div>` +
            OpenLoopSqueeze.btnHtml([]) + // hidden until the rows say otherwise — this header renders once
            seats.threadCloseHtml() +
            `</div>` +
            `<div class="${jumpRailKit.laneBodyClass()}">` +
            `<div id="thread-messages"><div class="summary-missing">loading…</div></div>` +
            `</div>` +
            seats.dockHtml('');
    }

    function startThreadPoll() {
        stopThreadPoll();
        threadPoll = setInterval(() => loadThread(false), 5000);
    }

    function stopThreadPoll() {
        if (threadPoll) { clearInterval(threadPoll); threadPoll = null; }
    }

    function exitThreadMode() {
        stopThreadPoll();
        threadMode = false;
        threadSummaryEditing = false;
        threadFooterKey = null;
        OpenLoopSqueeze.reset();
    }

    function refreshThread(scrollEnd) {
        // an explicit action (send/seed/retry/summary save) supersedes any
        // open summary edit — fresh state must re-render immediately
        threadSummaryEditing = false;
        threadJson = '';
        threadFooterKey = null;
        OpenLoopSqueeze.setOps({});
        loadThread(scrollEnd);
    }

    async function loadThread(scrollEnd) {
        if (!threadMode) return;
        try {
            const data = await threadFetchJson(threadUrl('/logs'));
            if (!threadMode) return; // closed while fetching
            maybeAutoSeedThread(data.logs);
            // the ops map rides the memo: a released operation must flip stale chips even when no row changed
            OpenLoopSqueeze.setOps(data.squeeze_ops);
            const json = JSON.stringify({ logs: data.logs, ops: data.squeeze_ops });
            if (json !== threadJson && !threadSummaryEditing) {
                threadRows = data.logs || [];
                threadJson = json;
                renderThreadMessages();
                renderThreadFooter();
            }
            // the open lands at the tip first; a ?run= deep link then retakes its own seat
            if (scrollEnd) scrollToThreadEnd();
            focusPendingThreadRun();
        } catch (e) {
            showError(`Failed to load follow-up thread: ${e.message}`);
        }
    }

    // once per page load — the first loadThread observation decides, fire or not
    function maybeAutoSeedThread(logs) {
        if (threadAutoSeeded) return;
        threadAutoSeeded = true;
        if (sessionSuccess && !logs.length) submitThreadSeed(true);
    }

    function threadTip() {
        // logs arrive created_at DESC, but compute explicitly (mirrors
        // graph.js's threadOf(...).pop()): the newest row is the tip
        if (!threadRows.length) return null;
        return threadRows.reduce((tip, l) => l.created_at > tip.created_at ? l : tip, threadRows[0]);
    }

    const THREAD_MESSAGES_ID = 'thread-messages';
    const THREAD_META_ID = 'thread-meta';
    const SQUEEZE_TAIL_SEL = '.squeeze-tail';
    const SUMMARY_EDIT_BTN_SEL = '.summary-edit-btn';
    const RUN_ID_ATTR = 'data-run-id';
    const EMPTY_THREAD_HTML = '<div class="summary-missing">No follow-up turns yet.</div>';

    function renderThreadMessages() {
        const el = document.getElementById(THREAD_MESSAGES_ID);
        if (!el) return;
        chatPanel.repaint({ el, thread: sortedRows(), rowsHtml, syncChrome: syncThreadChrome, bind: bindThreadRows });
    }

    function sortedRows() {
        const rows = [...threadRows].sort((a, b) => a.created_at - b.created_at);
        OpenLoopSqueeze.syncOrder(rows);
        return rows;
    }

    function rowsHtml(rows) {
        console.assert(Array.isArray(rows), 'rowsHtml: rows must be an Array');
        const body = rows.length ? rows.map(l => threadEntryHtml(l, rows)).join('') : EMPTY_THREAD_HTML;
        return `${body}${OpenLoopSqueeze.tailHtml(rows)}`;
    }

    function rebuildJumpRail() {
        console.assert(typeof threadMode === 'boolean', 'rebuildJumpRail: threadMode must be a boolean');
        if (!threadMode) return;
        const el = document.getElementById(THREAD_MESSAGES_ID);
        console.assert(el instanceof Element, 'rebuildJumpRail: thread messages element must be present in thread mode');
        if (el instanceof Element) chatPanel.buildRail(sortedRows(), el);
    }

    function bindThreadRows(el) {
        console.assert(el instanceof Element, 'bindThreadRows: el must be an Element');
        OpenLoopSqueeze.bindDots(el);
        el.querySelector(SQUEEZE_TAIL_SEL)?.addEventListener('click', toggleSqueezeMode);
        bindThreadSummaryEdit(el);
        bindThreadDelete(el);
        bindReplyDoors(el);
        OpenLoopBlocks.bind(el);
    }

    function bindThreadSummaryEdit(el) {
        console.assert(el instanceof Element, 'bindThreadSummaryEdit: el must be an Element');
        el.querySelectorAll(SUMMARY_EDIT_BTN_SEL).forEach(btn => {
            const runId = btn.getAttribute(RUN_ID_ATTR);
            console.assert(runId !== null && runId.length > 0, 'bindThreadSummaryEdit: summary-edit-btn must carry data-run-id');
            if (runId) btn.addEventListener('click', () => startThreadSummaryEdit(runId));
        });
    }

    function syncThreadChrome(rows) {
        console.assert(Array.isArray(rows), 'syncThreadChrome: rows must be an Array');
        const meta = document.getElementById(THREAD_META_ID);
        if (meta) meta.textContent = threadHeaderMeta(rows);
        OpenLoopSqueeze.syncBtn(rows);
    }

    function threadHeaderMeta(rows) {
        console.assert(Array.isArray(rows), 'threadHeaderMeta: rows must be an Array');
        const tip = threadTip();
        const turns = `${rows.length} turn${rows.length === 1 ? '' : 's'}`;
        return tip ? `${turns} · ${threadRunMeta(tip)}` : turns;
    }

    // The thread reads as a chat, not a report: no RESULT/SUMMARY headings, the bubbles speak (state labels stay).
    // The summary is the main answer (5 free lines), the raw result a 2-line reference — depths ride bubble.js's data-free-lines.
    // When parsed blocks carry the answer, the summary drops to 1 line (expandable, still editable): blocks lead, the summary is backup.
    // A turn with blocks shows them alone — free to 20, folded to 5 (blocks.js's BLOCK_DEPTHS, the same pair in every pose); its three drafts wait behind the centered Expand door, at 2 and 5 once shown, and the BLOCKS heading returns with them.
    const THREAD_RESULT_LINES = 2;
    const THREAD_SUMMARY_LINES = 5;
    const THREAD_SUMMARY_WITH_BLOCKS_LINES = 1;

    function hasScriptBlocks(l) { return Array.isArray(l.script_blocks) && l.script_blocks.length > 0; }

    function threadEntryHtml(l, thread) {
        if (OpenLoopSqueeze.isMode()) return OpenLoopSqueeze.entryHtml(l, thread);
        return `<div class="run-log" data-run-id="${esc(l.id)}">` +
            `<div class="run-log-meta"><span>${esc(l.id.slice(0, 8))} · ${esc(threadRunMeta(l))}</span>${threadDelBtn(l, thread)}</div>` +
            `<div class="detail-section prompt-section"><div class="detail-section-label prompt">PROMPT</div>` +
            OpenLoopBubble.bubbleHtml('input', l.prompt) +
            `</div>` +
            replyDoorHtml(l) +
            replySectionsHtml(l, thread) +
            OpenLoopBlocks.blocksSection(l, !isBlocksOnlyReply(l)) +
            `</div>`;
    }

    // A blocks-only turn folds its three drafts away at render time — the data stays on the wire, the pose is a predicate.
    function replySectionsHtml(l, thread) {
        return isBlocksOnlyReply(l) ? '' : threadResultSection(l) + threadSummarySection(l, thread) + auditSection(l);
    }

    function threadRunMeta(l) {
        const took = l.took != null ? ` · took ${ageKit.fmtDur(l.took)}` : '';
        return `${l.status}${took} · ${ageKit.ago(l.created_at)}`;
    }

    // The thread's direct answer: no RESULT heading, the bubble is the message (state labels stay); fold depth 2 — a reference copy under the summary.
    function threadResultSection(l) {
        if (l.status === 'progress') {
            return `<div><div class="detail-section-label running">RUNNING</div>` +
                OpenLoopBubble.bubbleHtml('output', 'in progress…', null, THREAD_RESULT_LINES) + `</div>`;
        }
        const failed = l.status === 'failed';
        const label = failed ? `<div class="detail-section-label result error">ERROR</div>` : '';
        return `<div>${label}${OpenLoopBubble.bubbleHtml(failed ? 'output error' : 'output', l.output || '(empty)', null, THREAD_RESULT_LINES)}</div>`;
    }

    // ── Follow-up squeeze: this page owns only its seats — the UIX lives in squeeze.js ──

    // Entering drops the summary editor first — a held one would freeze the poll's re-render mid-mode.
    function toggleSqueezeMode() {
        if (!OpenLoopSqueeze.isMode()) threadSummaryEditing = false;
        OpenLoopSqueeze.toggle();
    }

    function rerenderThread() {
        renderThreadMessages();
        renderThreadFooter();
    }

    function postSqueeze(runIds, note) {
        return threadFetchJson(threadUrl('/runs/squeeze'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ run_ids: runIds, note: note || undefined }),
        });
    }

    async function failSqueeze(e) {
        showError(`${OpenLoopSqueeze.COPY.fail} (${e.message})`);
        await refreshThreadNow(false);
    }

    // wire() runs at IIFE evaluation — every seam is a hoisted declaration
    OpenLoopSqueeze.wire({
        metaOf: l => `${esc(l.id.slice(0, 8))} · ${esc(threadRunMeta(l))}`,
        draft: footerComposerDraft,
        restore: restoreFooterDraft,
        rerender: rerenderThread,
        post: postSqueeze,
        landed: () => refreshThreadNow(true),
        failed: failSqueeze,
    });

    function threadSummarySection(l, thread) {
        if (l.status === 'progress' || l.status === 'summarizing') return '';
        return `<div class="run-summary-section" data-run-id="${esc(l.id)}">${threadSummaryInner(l, thread)}</div>`;
    }

    // The summarized answer is the thread's main message: no SUMMARY heading, the bubble speaks — fold depth 5 vs the result's 2.
    // With parsed blocks present the depth drops to 1: the blocks are the answer, the summary stays as a one-line, expandable, editable backup.
    // The audit title word takes the old SUMMARY heading's seat in the head row — band and coloring come from the verdict alone.
    function threadSummaryInner(l, thread) {
        const summaryLines = hasScriptBlocks(l) ? THREAD_SUMMARY_WITH_BLOCKS_LINES : THREAD_SUMMARY_LINES;
        const body = l.summary
            ? OpenLoopBubble.bubbleHtml('summary', l.summary, 'slop-prose', summaryLines)
            : '<div class="summary-missing">No summary yet — write one to allow follow-ups.</div>';
        const editing = OpenLoopSqueeze.held(l, thread); // the merge rewrites this summary — hands off
        const actions = editing ? '' :
            `<span class="summary-actions">${seats.summaryEditHtml(l.id, Boolean(l.summary))}</span>`;
        return `<div class="summary-head">` +
            auditTitleHtml(l) + OpenLoopSqueeze.titleHtml(l, thread) + OpenLoopSqueeze.staleHtml(l, thread) +
            `${actions}</div>${body}`;
    }

    // The advisory scope audit's render grammar — character-identical twins in graph.js, pinned by both sanity suites.
    // nil → nothing; 'analyzing' → ANALYZING…; < AUDIT_WARN_CHARS → ANALYZED: OK; ≤ AUDIT_BAD_CHARS → ANALYSIS: ISSUE FOUND + the ANALYSIS bubble; past it → the same title in red + bubble.
    const AUDIT_WARN_CHARS = 100;
    const AUDIT_BAD_CHARS = 200;

    function auditBand(l) {
        const text = (l.audit || '').trim();
        if (text) return text.length < AUDIT_WARN_CHARS ? 'ok' : (text.length <= AUDIT_BAD_CHARS ? 'warn' : 'bad');
        return l.audit_status === 'analyzing' ? 'busy' : null;
    }

    function auditTitleHtml(l) {
        const band = auditBand(l);
        if (band === 'busy') return '<div class="detail-section-label audit busy" title="Analyzing the recorded turn against the ask…">ANALYZING…</div>';
        if (band === 'ok') return '<div class="detail-section-label audit ok" title="All clear">ANALYZED: OK</div>';
        if (band === 'warn' || band === 'bad') return `<div class="detail-section-label audit ${band}" title="Scope analysis found findings — read the ANALYSIS note below">ANALYSIS: ISSUE FOUND</div>`;
        return '';
    }

    function auditSection(l) {
        const band = auditBand(l);
        if (band !== 'warn' && band !== 'bad') return '';
        return `<div class="audit-section"><div class="detail-section-label audit ${band}">ANALYSIS</div>${OpenLoopBubble.bubbleHtml(band === 'bad' ? 'output error' : 'output', l.audit, 'slop-prose')}</div>`;
    }

    // ── The blocks-only turn: one turn, one answer ──
    const openedReplies = new Set();

    // Blocks alone are the answer for EVERY settled turn that holds a saved batch — the audit is advice about the answer behind the door, never a reason to unfold it; only an opened row goes back to the full pose.
    function isBlocksOnlyReply(l) {
        return hasScriptBlocks(l) && l.status === 'success' && !openedReplies.has(l.id);
    }
    function hasRevealedSections(l) {
        return Boolean(l.output || l.summary);
    }
    function replyDoorHtml(l) {
        if (!isBlocksOnlyReply(l) || !hasRevealedSections(l)) return '';
        console.assert(typeof l.id === 'string' && l.id.length > 0, 'replyDoorHtml: the door keys its row by the run id');
        return `<button class="reply-door" type="button" data-run-id="${esc(l.id)}" aria-expanded="false">Expand</button>`;
    }
    function bindReplyDoors(scope) {
        scope.querySelectorAll('.reply-door').forEach(btn => btn.addEventListener('click', () => openReply(btn.dataset.runId)));
    }
    // One-way, like the house fold door: the open state is page memory (a Set), so the 5s poll never re-folds an opened row.
    function openReply(runId) {
        openedReplies.add(runId);
        rerenderThread();
        revealReply(runId);
    }
    function revealReply(runId) {
        const row = document.querySelector(`#thread-messages .run-log[data-run-id="${CSS.escape(runId)}"]`);
        const first = row?.querySelector('.wl-bubble.output .wl-bubble-text, .wl-bubble.summary .wl-bubble-text');
        if (!(first instanceof HTMLElement)) return;
        first.tabIndex = -1;
        first.focus({ preventScroll: true });
        scrollToRevealedRow(row);
    }
    function scrollToRevealedRow(row) {
        const body = row.closest('.detail-panel-body');
        if (!body) return;
        const top = body.scrollTop + row.getBoundingClientRect().top - body.getBoundingClientRect().top;
        body.scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }

    // Mirrors graph.js's runSummaryEditHtml — same 7-line canvas, same
    // self-describing label — extracted from startThreadSummaryEdit so the
    // markup is assertable and the two pages stay symmetric.
    function threadSummaryEditHtml(l) {
        return `<div class="summary-head">` +
            `<div class="detail-section-label summary">SUMMARY</div></div>` +
            `<textarea id="thread-summary-input" class="field" rows="7" aria-label="Edit summary" placeholder="Write a summary to allow follow-ups…" spellcheck="false" autocomplete="off">${esc(l.summary || '')}</textarea>` +
            seats.summaryUpdateHtml(SEAT_PREFIX);
    }

    function startThreadSummaryEdit(runId) {
        const l = threadRows.find(x => x.id === runId);
        const section = document.querySelector(`.run-summary-section[data-run-id="${CSS.escape(runId)}"]`);
        if (!l || !section) return;
        threadSummaryEditing = true;
        section.innerHTML = threadSummaryEditHtml(l);
        bindThreadSummaryUpdate(l);
        OpenLoopPanel.focusEditor(document.getElementById('thread-summary-input'), section);
    }

    function bindThreadSummaryUpdate(l) {
        const input = document.getElementById('thread-summary-input');
        const update = document.getElementById('thread-summary-update');
        const dirty = () => {
            const v = input.value.trim();
            update.disabled = !(v && v !== (l.summary || ''));
        };
        input.addEventListener('input', dirty);
        update.addEventListener('click', () => submitThreadSummary(l.id));
        dirty();
    }

    async function submitThreadSummary(runId) {
        const summary = document.getElementById('thread-summary-input').value.trim();
        if (!summary) return;
        threadSummaryEditing = false;
        try {
            await threadFetchJson(
                `/api/instances/${encodeURIComponent(instanceParam)}/graph/${encodeURIComponent(sessionParam)}/runs/${encodeURIComponent(runId)}`,
                {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ summary })
                }
            );
            refreshThread(false);
        } catch (e) {
            showError(`Failed to save summary: ${e.message}`);
            refreshThread(false);
        }
    }

    function threadFooterPose(tip) {
        if (OpenLoopSqueeze.isMode()) return { key: OpenLoopSqueeze.dockKey(), html: OpenLoopSqueeze.dockHtml() };
        console.assert(Array.isArray(threadRows), 'threadFooterPose: threadRows is an array — the tip is its newest row');
        console.assert(typeof seedInFlight === 'boolean', 'threadFooterPose: seedInFlight is a flag — an absent value is false, never truthy');
        // rows exist ⇒ tip exists (threadTip) — the ladder's empty pose owns the empty case
        console.assert(tip || !threadRows.length, 'threadFooter: a non-empty thread always names its tip');
        return seats.footerPose(SEAT_PREFIX, {
            tip: tip,
            busy: mergeBusySentence(threadRows),
            seed: PAGE_SEEDS_EMPTY_THREAD,
            seedInFlight: seedInFlight,
        });
    }

    function mergeBusySentence(/** @type {any[]} */ thread) {
        return OpenLoopSqueeze.threadSqueezing(thread) ? OpenLoopSqueeze.COPY.busy : null;
    }

    function renderThreadFooter() {
        const footer = document.getElementById('thread-footer');
        if (!footer) return;
        const pose = threadFooterPose(threadTip());
        if (pose.key === threadFooterKey) return; // preserve the composer draft
        console.assert(typeof pose.html === 'string', 'renderThreadFooter: the pose paints one html string');
        const draft = footerComposerDraft();
        threadFooterKey = pose.key;
        footer.innerHTML = pose.html;
        bindThreadFooter();
        restoreFooterDraft(draft);
        // the dock is pinned — every state change is already in view; the
        // old reveal() call died with the scrolling composer
    }

    function threadFooterKeyOf(tip) {
        return threadFooterPose(tip).key;
    }

    function threadFooterHtml(tip) {
        return threadFooterPose(tip).html;
    }

    // Both seats hold text the user typed: the follow-up composer and the squeeze steer note.
    function footerComposerDraft() {
        const text = document.getElementById('thread-followup-text');
        const note = document.getElementById('squeeze-note');
        return {
            text: text && text.value.trim() ? text.value : '',
            note: note && note.value.trim() ? note.value : '',
        };
    }

    function restoreFooterDraft(draft) {
        if (!draft) return;
        const text = document.getElementById('thread-followup-text');
        if (text && draft.text) {
            text.value = draft.text;
            const send = document.getElementById('thread-followup-send');
            if (send) send.disabled = !draft.text.trim();
        }
        const note = document.getElementById('squeeze-note');
        if (note && draft.note) note.value = draft.note;
    }

    function bindThreadFooter() {
        const seed = document.getElementById('thread-seed-btn');
        // arrow-wrapped: a bare handler would pass the click Event in as a truthy `auto`
        if (seed) seed.addEventListener('click', () => submitThreadSeed(false));
        const retry = document.getElementById('thread-retry-btn');
        if (retry) retry.addEventListener('click', submitThreadRetry);
        const send = document.getElementById('thread-followup-send');
        const text = document.getElementById('thread-followup-text');
        console.assert(Boolean(send) === Boolean(text),
            `bindThreadFooter: the kit spells #${SEAT_PREFIX}-followup-send and its field as a pair — one without the other is a drifted prefix`);
        if (send && text) {
            console.assert(send.disabled, 'bindThreadFooter: the send seat is born disabled — an empty field has nothing to send');
            const sync = () => { send.disabled = !text.value.trim(); };
            text.addEventListener('input', sync);
            // One grammar with graph.html (panel.js) — the drift between the
            // two hand-written keydowns is what caused graph's ⌘↵ bug. The
            // blur is belt-and-braces here (loadThread has no focus gate),
            // and matches the button path: focus leaves a sent field.
            OpenLoopPanel.bindCmdEnterSubmit(text, submitFollowupTurn);
            // per-render bind: 'above' — the dock is bottom-pinned, the list unfolds upward
            OpenLoopSuggest.bindField(text, { instance: instanceParam, place: 'above' });
            send.addEventListener('click', submitFollowupTurn);
        }
        OpenLoopSqueeze.bindDock();
    }

    async function submitThreadSeed(auto) {
        if (seedInFlight) return; // one seed airborne at a time — double-taps die at the source
        seedInFlight = true;
        renderThreadFooter(); // the dock swaps to the waiting pose — the CTA leaves the DOM
        try {
            await threadFetchJson(threadUrl('/seed'), { method: 'POST' });
            seedInFlight = false;
            refreshThread(true);
        } catch (e) { landSeedFailure(e, auto); }
    }

    // the auto-path race loss resyncs silently; every other failure speaks and restores the CTA
    function landSeedFailure(e, auto) {
        seedInFlight = false;
        if (auto === true && e.status === SEED_RACE_STATUS) { refreshThread(false); return; }
        showError(`Failed to seed the original answer: ${e.message}`);
        renderThreadFooter();
    }

    async function submitThreadRetry() {
        const tip = threadTip();
        if (!tip) return;
        try {
            await threadFetchJson(threadUrl(`/runs/${encodeURIComponent(tip.id)}/retry`), { method: 'POST' });
            refreshThread(true); // a retry acts on the tip — land there (graph.js's retry does)
        } catch (e) {
            showError(`Failed to restart the run: ${e.message}`);
        }
    }

    // per-turn delete (the shared RUN contract, session-anchored)
    function threadDelBtn(l, thread) {
        const squeezing = OpenLoopSqueeze.held(l, thread);
        const busy = l.status === 'progress' || l.status === 'summarizing' || squeezing;
        const title = squeezing ? OpenLoopSqueeze.COPY.lock : (busy ? seats.COPY.turnDel.busy : seats.COPY.turnDel.rest);
        return seats.turnDelHtml(l.id, title, busy);
    }

    function bindThreadDelete(scope) {
        scope.querySelectorAll('.run-del-btn:not(:disabled)').forEach(btn =>
            OpenLoopPanel.armedButton(btn, seats.COPY.turnDel.rest, seats.COPY.turnDel.armed, commitThreadDelete));
    }

    function commitThreadDelete(btn) {
        const runId = btn.dataset.runId;
        console.assert(runId, 'commitThreadDelete: the armed bin always carries its run id');
        btn.disabled = true;      // the kit contract: .busy always rides disabled
        btn.classList.add('busy');
        document.querySelectorAll('.run-del-btn').forEach(b => { b.disabled = true; });
        delThreadRun(runId, threadFocusIndex(runId));
    }

    async function delThreadRun(runId, focusIndex) {
        const beat = threadSpliceBeat(runId);
        try {
            const res = await fetch(threadUrl(`/runs/${encodeURIComponent(runId)}`), { method: 'DELETE' });
            if (res.status !== 404 && !res.ok) throw await threadDeleteError(res);
            await beat;
            await refreshThreadNow(false);
            focusThreadRowAt(focusIndex);
        } catch (e) {
            showError(e.message);
            await refreshThreadNow(false);
            focusThreadRowAt(focusIndex);
        }
    }

    async function threadDeleteError(res) {
        if (res.status === 409) return new Error('Still running — let the run finish, then delete.');
        return new Error(`Failed to delete the turn: ${res.status} ${(await res.text()).slice(0, 140)}`);
    }

    // refreshThread's reset, awaitable — the focus handoff must land AFTER
    // the re-render, not race it.
    async function refreshThreadNow(scrollEnd) {
        threadSummaryEditing = false;
        threadJson = '';
        threadFooterKey = null;
        await loadThread(scrollEnd);
    }

    function threadSpliceBeat(runId) {
        const row = document.querySelector(`.run-log[data-run-id="${CSS.escape(runId)}"]`);
        if (!row || OpenLoopPanel.reducedMotion()) return Promise.resolve();
        row.classList.add('run-del-dying');
        return new Promise(done => setTimeout(done, 150));
    }

    // Keyboard handoff: focus sat ON the deleted button, so the refresh must
    // not strand it at document top — land on the surviving row at the same
    // index; an emptied thread lands on the dock's seed CTA instead.
    function threadFocusIndex(runId) {
        if (!document.activeElement || !document.activeElement.closest('.run-del-btn')) return -1;
        const rows = [...document.querySelectorAll('#thread-messages .run-log')];
        return Math.max(rows.findIndex(r => r.dataset.runId === runId), 0);
    }

    function focusThreadRowAt(index) {
        if (index < 0) return;
        const rows = document.querySelectorAll('#thread-messages .run-log');
        if (!rows.length) return focusSeedButton();
        const row = rows[Math.min(index, rows.length - 1)];
        row.tabIndex = -1;
        row.focus();
    }

    function focusSeedButton() {
        const seed = document.getElementById('thread-seed-btn');
        if (seed) seed.focus();
    }

    async function submitFollowupTurn() {
        const text = document.getElementById('thread-followup-text');
        const tip = threadTip();
        if (!text || !text.value.trim() || !tip) return;
        const prompt = text.value.trim();
        const refIds = OpenLoopSuggest.nodeIds(text);
        const body = { prompt, parent_run_id: tip.id };
        if (refIds.length) body.node_ids = refIds;
        OpenLoopSqueeze.hold();
        try {
            await threadFetchJson(threadUrl('/run'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            OpenLoopSuggest.reset(text);
            refreshThread(true);
        } catch (e) {
            renderThreadMessages();
            showError(`Failed to continue the conversation: ${e.message}`);
        }
    }

    // Open and send are the sanctioned scrolls: arriving at a thread glides
    // the body to the newest turn, and so does sending one (instant under
    // reduced motion). While merely reading + typing, nothing ever scrolls —
    // that is the dock's contract.
    function scrollToThreadEnd() {
        const body = document.querySelector('#detail-panel-inner .detail-panel-body');
        if (!body) return;
        const end = body.scrollHeight;
        // Element.scrollTo is universal in browsers; the offline harness's
        // jsdom may not ship it — scrollTop reaches the same end, instantly.
        if (typeof body.scrollTo === 'function') body.scrollTo({ top: end, behavior: OpenLoopPanel.reducedMotion() ? 'auto' : 'smooth' });
        else body.scrollTop = end;
    }

    // ?run= deep link: ring + center on first sight — an unknown row (drift) keeps the flag for the next poll
    function focusPendingThreadRun() {
        if (!pendingThreadFocus) return;
        const id = pendingThreadFocus;
        const row = document.querySelector(`.run-log[data-run-id="${CSS.escape(id)}"]`);
        if (!row) return; // row not in the thread (drift) — leave the thread alone
        pendingThreadFocus = null;
        OpenLoopPanel.beaconIntoView(row, document.querySelector('#detail-panel-inner .detail-panel-body'));
    }

    // ── Empty / Error states — the cards are the kit's (placeholder.js); the display toggles stay ──
    // innerHTML is safe here — the kit escapes msg exactly once (pinned by its sanity suite)
    /** the share-graph glyph, joining the kit's stroke-1.5 family @returns {string} */
    function shareGraphIcon() {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="19" cy="19" r="2"/><path d="M7 12h6"/><path d="m13 7 4-2"/><path d="m13 17 4 2"/></svg>';
    }

    function showEmpty() {
        const el = document.getElementById('empty-state');
        el.innerHTML = placeholderModule.html({
            pose: 'empty',
            icon: shareGraphIcon(),
            title: 'No execution data yet',
            hints: ['Logs appear here once the workflow runs.'],
            cadence: "This view doesn't auto-refresh.",
            action: { label: 'Reload' }
        });
        el.style.display = 'block'; // the fixed wrapper spans the canvas; the card centers itself
        el.querySelector('.placeholder-action').addEventListener('click', () => location.reload());
    }

    /** @param {string} msg @param {string} [title] the act that failed — defaults to the generic grammar */
    function showError(msg, title = 'Something went wrong') {
        console.assert(msg, 'showError: a fail pose states its verbatim reason — the kit throws on an empty msg');
        const el = document.getElementById('error-state');
        el.innerHTML = placeholderModule.html({
            pose: 'fail',
            title: title,
            msg: msg,
            action: { label: 'Reload' }
        });
        el.style.display = 'block';
        el.querySelector('.placeholder-action').addEventListener('click', () => location.reload());
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    function computeSpeedTiers(logs) {
        if (!logs.length) return { tiers: new Map(), avg: 0 };
        const avg = logs.reduce((s, l) => s + l.took, 0) / logs.length;
        const tiers = new Map();
        for (const log of logs) {
            const key = log.personaId;
            if (log.took < avg * 0.5)      tiers.set(key, 'green');
            else if (log.took <= avg * 1.5) tiers.set(key, 'blue');
            else                            tiers.set(key, 'red');
        }
        return { tiers, avg };
    }

    // The bubble grammar (markup, the line gate, the door, expansion memory)
    // lives in bubble.js, shared with graph.html — the char-gated
    // renderBubble this file used to carry is gone, and with it the two
    // per-open expand handlers that stacked a listener on #detail-panel
    // every time the panel opened.

    function personaAvatar(personaId) {
        const p = personaIndex.get(personaId);
        const name = (p && p.name) || personaId || '?';
        if (p && p.avatar) {
            return `<img class="node-card-avatar is-persona" src="${esc(p.avatar)}" alt="${esc(name)}">`;
        }
        return `<div class="node-card-avatar is-persona">${esc(initialOf(name))}</div>`;
    }

    function initialOf(name) {
        return (name || '?').trim().charAt(0).toUpperCase() || '?';
    }

    function bindAvatarFallbacks(root) {
        root.querySelectorAll('img.node-card-avatar').forEach(img => {
            img.addEventListener('error', () => {
                const div = document.createElement('div');
                div.className = img.className;
                div.textContent = initialOf(img.alt);
                img.replaceWith(div);
            }, { once: true });
        });
    }

    // ── Sanity checks (flip ISOLATED_RUN=true in DevTools, or open ?sanity=1 — the live gate's door) ────────────
    // TODO: the human report surface (chip + drawer + Copy report, UX spec §3) — the transcript lives only in the mirror.

    // MARK: the door — sanity.js paints the face and runs the opening; this page settles its own chrome, names the seat and hands over its list
    const SEAT_LABEL = 'sanity';
    const HERMETIC_SESSION_LABEL = 'hermetic';
    const INSTRUMENTS_WITHOUT_A_GRAPH = ['#minimap-stack', '#zoom-cluster', '.wl-meta-sep'];
    const DOOR_SEAT = '#graph-canvas'; // the door owns the seat's innerHTML — a check that needs #graph-grid uses settle, never a page-side paint

    const SANITY_CHECKS = [
        checkNodeCardBodyEmpty, checkBuildLogMap, checkRunTimerSeat, checkFmtDur,
        checkRenderDetailHeader, checkRenderDetailBubbles, checkInnerPersonaFilter,
        checkThreadTip, checkThreadFooterStates, checkThreadAutoSeed,
        checkThreadEditFields, checkThreadDelete, checkKitSeatMarkup,
        checkKitSeatFaces, checkNoPageFaces, checkKitFloor, checkPageDiet, checkPageChrome,
        checkMinimapCollapse, checkSqueezeRenderSupport, checkSqueezeStarter, checkAuditBand, checkBlocksOnlyRowPose,
        checkThreadFoldDepths, checkThreadSlopProse, checkDeepLinkBeacon, checkDockStructure, checkSuggestWiring,
        checkJumpRailSuite, checkJumpRailBuild, checkJumpRailSingle, checkJumpRailAfterGate,
        checkJumpRailGeometry, checkJumpRailTap, checkJumpRailActive, checkJumpRailVisibility, checkJumpRailRebuild, checkJumpRailSqueeze,
        checkJumpRailAbsent, checkJumpRailAfterUnfold,
        checkJumpRailLane, checkJumpRailControls, checkJumpRailBinTap,
        checkSeatsSuite, checkPanelSuite, checkBubbleSuite,
    ];

    const DOOR_SPEC = { seat: DOOR_SEAT, rest: restSanityChrome, stub: hermeticFetch, checks: SANITY_CHECKS };

    /** @param {DoorState} state */
    function restSanityChrome(state) {
        restToolbar(state);
        sanityKit.mustFind(document, '#wl-status-dot', SEAT_LABEL).classList.toggle('error', state.key === 'fail');
        restInstruments();
    }

    /** @param {DoorState} state */
    function restToolbar(state) {
        console.assert(typeof state.title === 'string' && state.title !== '', 'door: the state carries a title — the toolbar paints it verbatim');
        sanityKit.mustFind(document, '#wl-workflow-name', SEAT_LABEL).textContent = state.title;
        sanityKit.mustFind(document, '#wl-session-id', SEAT_LABEL).textContent = HERMETIC_SESSION_LABEL;
    }

    function restInstruments() {
        for (const sel of INSTRUMENTS_WITHOUT_A_GRAPH) sanityKit.mustFind(document, sel, SEAT_LABEL).hidden = true;
    }

    /** @returns {typeof fetch} */
    function hermeticFetch() {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ (() => Promise.resolve({
            ok: true, status: 200, json: async () => ({ logs: [] })
        })));
    }

    function checkSeatsSuite() {
        console.assert(typeof seats.runSanityChecks === 'function', 'door: seats.js carries its suite — the shared seats ride the list');
        seats.runSanityChecks();
    }

    function checkPanelSuite() { OpenLoopPanel.runPanelSanityChecks(); }

    function checkBubbleSuite() {
        console.assert(typeof OpenLoopBubble?.runBubbleSanityChecks === 'function', 'door: bubble.js carries its suite');
        OpenLoopBubble.runBubbleSanityChecks();
        chatPanel.runSanityChecks();
        OpenLoopBlocks.runBlocksSanityChecks();
    }

    // the session dock carries the shared hint line — the dropdown itself is pinned by suggest.js's suite
    function checkSuggestWiring() {
        const mk = (status, summary) => {
            const saved = threadRows;
            threadRows = [{ id: 'r1', created_at: 1, status, summary, output: 'x' }];
            const html = threadFooterHtml(threadTip());
            threadRows = saved;
            return html;
        };
        const composer = mk('success', 's');
        console.assert(composer.includes('mcp-hint suggest-hint'), 'suggest: the session dock carries the mention hint line');
        console.assert(composer.includes('@file') && composer.includes('#node'), 'suggest: the dock hint names both triggers');
        console.log('OK: suggest wiring (session dock hint line)');
    }

    function checkNodeCardBodyEmpty() {
        const html = nodeCardBody();
        console.assert(html === '', 'nodeCardBody: must return empty string');
        console.log('OK: nodeCardBody returns ""');
    }

    function checkBuildLogMap() {
        buildLogMap([{ personaId: 'Alice' }, { personaId: 'Bob' }]);
        console.assert(logMap.get('Alice')?.personaId === 'Alice', 'logMap: Alice missing');
        console.assert(logMap.get('Bob')?.personaId   === 'Bob',   'logMap: Bob missing');
        console.log('OK: buildLogMap');
    }

    // the persona card header seats the shared run timer — the 10px straggler is retired
    function checkRunTimerSeat() {
        const html = nodeCardHeader({ personaId: 'Alice', took: 150 }, 'Alice');
        console.assert(html.includes('rt is-settled') && html.includes('>3m<'),
            'run timer: a 150s persona renders the kit string 3m — the one duration voice');
        console.assert(nodeCardHeader({ personaId: 'Bea', took: null }, 'Bea').includes('is-idle'),
            'run timer: a null took reads the honest dash, never a dropped slot');
        console.log('OK: run timer seat');
    }

    function checkRenderDetailHeader() {
        const log  = { personaId: 'Bob', took: 2.5 };
        const html = renderDetailHeader(log);
        console.assert(html.includes('Bob'),  'renderDetailHeader: name missing');
        console.assert(html.includes('2.5s'), 'renderDetailHeader: duration missing');
        console.assert(!html.includes(':'),   'renderDetailHeader: should not contain timestamp');
        console.log('OK: renderDetailHeader');
    }

    function checkFmtDur() {
        const crossPageEpochMs = 40 * 86400000;
        console.assert(ageKit.fmtDur(2.5) === '2.5s',
            'fmtDur wiring: shared helper reachable, decimals keep one place');
        const fresh = threadRunMeta({ status: 'success', took: 150, created_at: Date.now() });
        console.assert(fresh.includes('took 3m') && fresh.includes('just now'),
            'fmtDur wiring: a >2m turn renders "took 3m", a fresh one reads just now');
        console.assert(threadRunMeta({ status: 'success', took: 150, created_at: Date.now() - crossPageEpochMs }).includes('1mo ago'),
            'fmtDur wiring: the 40-day cross-page epoch reads 1mo ago here — the same token graph and notifications render');
        console.log('OK: fmtDur wiring');
    }

    function checkRenderDetailBubbles() {
        const log = { msg: { parents: [{ id: 'P1', text: 'ctx' }], input: 'hi', output: 'bye' }, success: true };
        const html = renderDetailBubbles(log);
        console.assert(html.includes('INPUT'),   'renderDetailBubbles: INPUT missing');
        console.assert(html.includes('RESULT'),  'renderDetailBubbles: RESULT missing');
        console.assert(html.includes('CONTEXT'), 'renderDetailBubbles: CONTEXT missing');
        console.log('OK: renderDetailBubbles');
    }

    function checkInnerPersonaFilter() {
        const logs = [
            { workflowId: 'MainWF', personaId: null },
            { workflowId: 'MainWF', personaId: 'Alice' },
            { workflowId: 'Inner', personaId: null },
            { workflowId: 'Inner', personaId: 'Charlie' },
        ];
        const filtered = logs.filter(l => l.personaId != null);
        console.assert(filtered.length === 2, 'filter: expected 2');
        console.assert(filtered[0].personaId === 'Alice', 'filter: Alice');
        console.assert(filtered[1].personaId === 'Charlie', 'filter: Charlie');
        console.log('OK: innerPersonaFilter');
    }

    function checkThreadTip() {
        const saved = threadRows;
        threadRows = [
            { id: 'r2', created_at: 30, status: 'success', summary: null },  // newest first (API order)
            { id: 'r0', created_at: 10, status: 'success', summary: 's' },
            { id: 'r1', created_at: 20, status: 'failed', summary: null },
        ];
        console.assert(threadTip()?.id === 'r2', 'threadTip: newest row wins regardless of order');
        console.assert(threadFooterKeyOf(threadTip()) === 'r2:success:0:0', 'footerKey: id:status:summary:squeezing shape');
        threadRows = [];
        console.assert(threadTip() === null, 'threadTip: empty thread → null');
        console.assert(threadFooterKeyOf(threadTip()) === 'empty', 'footerKey: empty thread key');
        threadRows = saved;
        console.log('OK: threadTip');
    }

    function checkThreadFooterStates() {
        const mk = (status, summary) => {
            const saved = threadRows;
            threadRows = [{ id: 'r1', created_at: 1, status, summary, output: 'x' }];
            const html = threadFooterHtml(threadTip());
            threadRows = saved;
            return html;
        };
        console.assert(mk('progress').includes('Run in progress'), 'footer: progress waits');
        console.assert(mk('summarizing').includes('Summarizing'), 'footer: summarizing waits');
        const failed = mk('failed');
        console.assert(failed.includes(seats.COPY.retry) && failed.includes('failed'), 'footer: failed retries');
        console.assert(mk('success').includes('Write a summary'), 'footer: success w/o summary hints');
        console.assert(mk('success', 'sum').includes('thread-followup-text'), 'footer: success + summary composes');
        const savedRows = threadRows, savedKey = threadFooterKey;
        threadRows = [];
        console.assert(threadFooterHtml(null).includes('Seed original answer'), 'footer: empty thread seeds');
        threadRows = savedRows;
        threadFooterKey = savedKey;
        console.log('OK: threadFooterStates');
    }

    // hermetic (stubbed fetch, zero network): the decision, the seeding pose, the failure paths
    async function checkThreadAutoSeed() {
        const inner = document.getElementById('detail-panel-inner');
        inner.innerHTML = threadShellHtml();
        await checkAutoSeedDecision();
        checkSeedInFlightPose();
        await checkSeedFailurePaths();
        closeDetailPanel();
        console.log('OK: thread auto-seed');
    }

    async function checkAutoSeedDecision() {
        const saved = autoSeedStateSave();
        const calls = stubSeedFetch(200);
        assertSeedNeverFires(calls, false, []);            // a failed session never fires
        assertSeedNeverFires(calls, true, [{ id: 'r1' }]); // rows exist — something already ran
        resetSeedCaseState();
        maybeAutoSeedThread([]); // the page-open state: successful session, empty thread
        console.assert(threadAutoSeeded && seedInFlight, 'autoSeed: flags flip before the POST resolves');
        maybeAutoSeedThread([]); // the 5s poll re-entering loadThread
        console.assert(calls.seed === 1, 'autoSeed: exactly one POST across every observation');
        await settleSeedCase(); // the success continuation lands before the restore
        autoSeedStateRestore(saved);
    }

    function assertSeedNeverFires(calls, success, logs) {
        resetSeedCaseState();
        sessionSuccess = success;
        maybeAutoSeedThread(logs);
        console.assert(calls.seed === 0 && threadAutoSeeded,
            'autoSeed: a failed session or existing rows never fire — the page-open decision is spent');
    }

    // 'seeding' must differ from 'empty' or the footer swap never re-renders
    function checkSeedInFlightPose() {
        const savedRows = threadRows, savedSeed = seedInFlight;
        threadRows = [];
        assertSeedingPose(true);
        assertSeedingPose(false);
        threadRows = savedRows; seedInFlight = savedSeed;
    }

    function assertSeedingPose(inFlight) {
        seedInFlight = inFlight;
        const pose = threadFooterHtml(null);
        const key = threadFooterKeyOf(null);
        console.assert(key === (inFlight ? 'seeding' : 'empty'),
            `seedPose: footer key distinguishes ${inFlight ? 'seeding' : 'empty'}`);
        console.assert(pose.includes(inFlight ? 'Summarizing the answer…' : 'Seed original answer') &&
            !pose.includes(inFlight ? 'thread-seed-btn' : 'Summarizing the answer…'),
            `seedPose: ${inFlight ? 'an airborne seed renders the waiting pose, never the CTA'
                                   : 'the CTA returns once nothing is airborne'}`);
    }

    // the race loss is silent on the auto path (resync follows); a manual tap speaks — a human acted
    async function checkSeedFailurePaths() {
        const saved = autoSeedStateSave();
        await runSeedCase(SEED_RACE_STATUS, true, false); // auto + race → silent, then resync
        await runSeedCase(500, true, true);               // auto + server error → speaks
        await runSeedCase(SEED_RACE_STATUS, false, true); // manual + race → speaks — a human acted
        autoSeedStateRestore(saved);
    }

    async function runSeedCase(status, auto, expectError) {
        const calls = stubSeedFetch(status);
        resetSeedCaseState();
        threadMode = true; // the race case's resync (refreshThread → loadThread) must be live
        renderThreadFooter(); // the manual path taps the real, really-bound CTA
        if (auto) maybeAutoSeedThread([]);
        else document.getElementById('thread-seed-btn').click();
        assertDockSwappedToWaiting();
        await settleSeedCase();
        assertSeedCase(calls, status, auto, expectError);
    }

    function settleSeedCase() {
        // one macrotask: the POST outcome and the resync's fetch land before the timer fires
        return new Promise(done => setTimeout(done, 0));
    }

    function assertDockSwappedToWaiting() {
        const dock = document.getElementById('thread-footer').innerHTML;
        console.assert(dock.includes('Summarizing the answer…') && !dock.includes('thread-seed-btn'),
            'seedFail: the dock swaps to the waiting pose synchronously — the CTA leaves the DOM');
    }

    function assertSeedCase(calls, status, auto, expectError) {
        const errored = document.getElementById('error-state').style.display === 'block';
        console.assert(errored === expectError,
            `seedFail ${status} ${auto ? 'auto' : 'manual'}: error banner ${expectError ? 'expected' : 'must not appear'}`);
        console.assert(calls.seed === 1, `seedFail ${status}: exactly one seed POST — never a double-fire`);
        console.assert(calls.logs === (auto && status === SEED_RACE_STATUS ? 1 : 0),
            `seedFail ${status}: the race case resyncs, every other failure does not`);
    }

    // hermetic stub: /seed answers `status`, /logs answers empty; the counters record the hits
    function stubSeedFetch(status) {
        const calls = { seed: 0, logs: 0 };
        window.fetch = async (url) => {
            const isSeed = String(url).endsWith('/seed');
            calls[isSeed ? 'seed' : 'logs']++;
            return isSeed
                ? { ok: status < 400, status, text: async () => 'reason phrase', json: async () => ({}) }
                : { ok: true, status: 200, json: async () => ({ logs: [] }) };
        };
        return calls;
    }

    function resetSeedCaseState() {
        threadRows = [];
        threadJson = '';
        threadFooterKey = null;
        seedInFlight = false;
        sessionSuccess = true; // the CTA and the auto-seed only exist for a successful session
        threadAutoSeeded = false;
        document.getElementById('error-state').style.display = 'none';
    }

    function autoSeedStateSave() {
        return {
            fetch: window.fetch, sessionSuccess, threadAutoSeeded, seedInFlight,
            rows: threadRows, json: threadJson, key: threadFooterKey, mode: threadMode,
        };
    }

    function autoSeedStateRestore(s) {
        window.fetch = s.fetch;
        sessionSuccess = s.sessionSuccess;
        threadAutoSeeded = s.threadAutoSeeded;
        seedInFlight = s.seedInFlight;
        threadRows = s.rows;
        threadJson = s.json;
        threadFooterKey = s.key;
        threadMode = s.mode;
        document.getElementById('error-state').style.display = 'none';
    }

    // Text→field conversions open a 7-line canvas — one grammar with
    // graph.html (see its checkEditFieldGrammar). The dock composer is NOT
    // one of them: it is a compact rows=3 capsule pinned at the panel bottom
    // (a 7-row canvas would eat the dock it lives in). The composer branch
    // needs a non-empty threadRows or threadFooterHtml takes the seed branch.
    function checkThreadEditFields() {
        const edit = threadSummaryEditHtml({ id: 'r1', summary: null });
        console.assert(edit.includes('rows="7"'), 'editFields: thread summary 7 rows');
        console.assert(edit.includes('aria-label="Edit summary"'), 'editFields: thread summary self-describes');
        console.assert(edit.includes('Write a summary to allow follow-ups'), 'editFields: empty Add teaches');
        const saved = threadRows;
        threadRows = [{ id: 'r1', created_at: 1, status: 'success', summary: 's' }];
        const composer = threadFooterHtml(threadTip());
        threadRows = saved;
        console.assert(composer.includes('rows="3"'), 'editFields: dock composer stays compact rows=3');
        console.assert(composer.includes('aria-label="Continue conversation"'), 'editFields: composer self-describes');
        console.assert(composer.includes('class="btn round composer-send"'), 'editFields: composer sends via the kit\'s accent circle');
        console.log('OK: thread edit fields (7-row editors, 3-row dock composer)');
    }

    // Per-turn delete: a quiet icon in every thread row's meta, disabled
    // while the turn is in flight; the copy is seats.js's COPY.turnDel — the
    // cross-page single source both page suites read. Deleting the last row
    // falls to the seed footer (already pinned by checkThreadFooterStates).
    function checkThreadDelete() {
        const ok = { id: 'sr1', root_run_id: 'sr1', status: 'success', took: 1, created_at: 1, prompt: 'p', output: 'o' };
        const html = threadEntryHtml(ok, []);
        console.assert(html.includes('btn run-del-btn" data-tone="danger" data-size="xs" data-run-id="sr1"'),
            'threadDel: every turn row carries the kit delete button (danger·xs)');
        console.assert(html.includes(`title="${esc(seats.COPY.turnDel.rest)}"`), 'threadDel: rest title teaches the splice');
        console.assert(html.indexOf('<span>') < html.indexOf('run-del-btn'), 'threadDel: caption leads, button follows it inline');
        for (const status of ['progress', 'summarizing']) {
            const busy = threadEntryHtml({ ...ok, id: 'sr9', status }, []);
            console.assert(busy.includes('disabled') && busy.includes(`title="${esc(seats.COPY.turnDel.busy)}"`),
                `threadDel: ${status} renders disabled with the busy title`);
        }
        console.assert(seats.COPY.turnDel.armed === 'Confirm — delete this turn', 'threadDel: armed copy pinned');
        console.assert(seats.COPY.turnDel.rest.includes('Follow-ups move up to this run’s parent — nothing else changes'),
            'threadDel: teaching hint pinned');
        console.log('OK: per-turn delete markup');
    }

    // ── Sanity: the button-kit seat flip is paint-only — tone/size ride the kit (app.js precedent) ──
    const SEAT_ROW = { id: 'r1', root_run_id: 'r1', status: 'success', took: 1, created_at: 1, prompt: 'p', output: 'o', summary: 's' };
    const ELIGIBLE_SEAT_ROWS = [SEAT_ROW, { ...SEAT_ROW, id: 'r2', created_at: 2 }];

    function checkKitSeatMarkup() {
        const [close, zoomOut, zoomIn, followUp] = ['#wl-close-btn', '#wl-zoom-out', '#wl-zoom-in', '#followup-open-btn']
            .map(sel => sanityKit.mustFind(document, sel, 'kitSeats'));
        console.assert([close, zoomOut, zoomIn, followUp].every(el => el.classList.contains('btn')),
            'kit seats: close/zoom±/follow-up all wear .btn');
        console.assert(close.dataset.size === 'sm' && zoomOut.dataset.size === 'xs' && zoomIn.dataset.size === 'xs',
            'kit seats: close is calm sm, both zoom seats are calm xs');
        console.assert(followUp.dataset.tone === 'accent' && followUp.dataset.size === 'sm',
            'kit seats: follow-up is accent sm — the reading room\'s one raised door');
        console.assert(minimapHtml('w', '').includes('class="btn wl-icon-btn mm-toggle-btn" data-size="xs"'),
            'kit seats: the minimap caret rides the kit (calm xs)');
        checkKitSeatEmitters();
        console.log('OK: kit seat markup');
    }

    function checkKitSeatEmitters() {
        withSeatState(() => {
            console.assert(threadSummaryInner(SEAT_ROW, []).includes('class="btn summary-edit-btn" data-size="sm"') &&
                threadSummaryEditHtml(SEAT_ROW).includes('class="btn regen-submit" data-tone="accent" data-size="sm"'),
                'kit seats: Edit/Add is calm sm; summary Update wears the accent');
            threadRows = [];
            const seed = threadFooterHtml(threadTip());
            threadRows = [{ ...SEAT_ROW, status: 'failed' }];
            const retry = threadFooterHtml(threadRows[0]);
            console.assert(seed.includes('btn regen-submit run-seed" data-tone="accent"') && retry.includes('btn regen-submit run-retry" data-tone="accent"'),
                'kit seats: Seed/Retry wear the room\'s one raised accent');
        });
    }

    // ── Sanity: the kit seats' computed faces, the page sheet, and the width diet ──
    const KIT_SEATS = [
        { name: 'panel close', sel: '.detail-panel-close', html: () => renderDetailHeader({ personaId: 'Alice', took: 1 }) },
        { name: 'thread close', sel: '.detail-panel-close', html: () => threadShellHtml() },
        { name: 'squeeze toggle', sel: '.squeeze-btn', html: () => threadShellHtml() },
        { name: 'squeeze tail', sel: '.squeeze-tail', html: () => OpenLoopSqueeze.tailHtml(ELIGIBLE_SEAT_ROWS) },
        { name: 'composer send', sel: '.composer-send', html: () => withSeatState(() => threadFooterHtml(SEAT_ROW)) },
        pageSeat('wl close', '#wl-close-btn'),
        pageSeat('zoom out', '#wl-zoom-out'),
        pageSeat('zoom in', '#wl-zoom-in'),
        pageSeat('follow-up open', '#followup-open-btn'),
        { name: 'minimap caret', sel: '.mm-toggle-btn', html: () => minimapHtml('w', '') },
        { name: 'summary edit', sel: '.summary-edit-btn', html: () => threadSummaryInner(SEAT_ROW, []) },
        { name: 'summary update', sel: '#thread-summary-update', html: () => threadSummaryEditHtml(SEAT_ROW) },
        { name: 'turn delete', sel: '.run-del-btn', html: () => threadEntryHtml(SEAT_ROW, []) },
    ];

    // a seat lifted verbatim from the page's own static markup
    function pageSeat(name, sel) {
        return { name, sel, html: () => sanityKit.mustFind(document, sel, 'kitSeats').outerHTML };
    }

    const PAGE_GEOMETRY = [
        { sel: '#wl-close-btn', keep: 'id', props: ['width', 'height'], want: { width: 32, height: 32 } },
        { sel: '.btn.wl-icon-btn', keep: 'class', props: ['width', 'height'],
          want: { width: { desktop: 28, phone: 32 }, height: { desktop: 28, phone: 32 } } },
    ];
    const STATE_SKINS = [
        { sel: '#minimap.collapsed .mm-toggle-btn', props: ['width', 'height', 'border-radius', 'color'] },
    ];
    const KIT_FLOOR = { md: { desktop: 36, phone: 44 }, xs: { desktop: 24, phone: 32 }, sm: { desktop: 28, phone: 32 } };
    const KIT_SIZES = Object.keys(KIT_FLOOR);
    const HIT_INSET_FLOOR = 44;
    const PROBE_STYLE_IDS = ['seat-faces-style', 'pseudo-probe-style'];

    const FACE_PROPS = sanityKit.FACE_PROPS;

    function floorWant(size) {
        const mode = sanityKit.mode();
        const want = KIT_FLOOR[size][mode];
        console.assert(Number.isFinite(want), `kitFloor: ${size} declares a ${mode} floor — read ${want}`);
        return want;
    }

    function declaredWant(entry, prop) {
        const mode = sanityKit.mode();
        const want = entry.want[prop];
        const declared = typeof want === 'number' ? want : want[mode];
        console.assert(Number.isFinite(declared), `pageDiet: ${entry.sel} declares ${prop} for ${mode} — read ${declared}`);
        return declared;
    }

    // ── the seat face probe ──
    function checkKitSeatFaces() {
        if (!pseudoStylesWork()) { console.log('SKIP: kit seat faces — no pseudo styles (jsdom): skip, never fake'); return; }
        const host = seatFaceHost();
        const dark = roomFaces(host, 'dark');
        host.classList.add('room-light');
        assertRoomReInk(dark, roomFaces(host, 'light'));
        dropFaceHost(host);
        console.log(`OK: kit seat faces (${KIT_SEATS.length} seats · both rooms — every seat is the bare kit)`);
    }

    function assertRoomReInk(dark, light) {
        console.assert(dark.length === light.length && light.length === KIT_SEATS.length,
            `faces: both rooms measured ${KIT_SEATS.length} seats — dark ${dark.length}, light ${light.length}`);
        console.assert(dark.every((hue, i) => hue !== light[i]),
            'faces: the light room re-inks every seat — same seat, a different hue');
    }

    // every kit probe renders into the page's own panel: the page's CSS context, so the sheet under test styles it
    function panelInner(check) {
        const inner = sanityKit.mustFind(document, '#detail-panel-inner', check);
        inner.innerHTML = '';
        return inner;
    }

    function seatFaceHost() {
        const inner = panelInner('seat faces');
        document.head.appendChild(seatFaceStyle());
        const host = document.createElement('div');
        host.id = 'seat-faces';
        host.innerHTML = KIT_SEATS.map(seat => `<div data-seat="${seat.name}">${seat.html()}</div>`).join('');
        inner.appendChild(host);
        return host;
    }

    function seatFaceStyle() {
        const style = document.createElement('style');
        style.id = 'seat-faces-style';
        style.textContent = '#seat-faces .btn { transition: none !important; animation: none !important; }';
        return style;
    }

    function dropFaceHost(host) {
        host.remove();
        sanityKit.mustFind(document, '#seat-faces-style', 'seat faces').remove();
    }

    function roomFaces(host, room) {
        return KIT_SEATS.map(seat => assertSeatFace(host, seat, room));
    }

    // the reference lands in the seat's OWN parent, never the host: a container-sized seat must not read its container's geometry as a face
    function assertSeatFace(host, seat, room) {
        const mine = sanityKit.mustFind(host, `[data-seat="${seat.name}"] ${seat.sel}`, `faces(${room})`);
        const ref = bareKitClone(mine);
        mine.after(ref);
        console.assert(ref.parentElement === mine.parentElement,
            `faces(${room}): ${seat.name}'s reference shares its parent — a clone in another container reads that container's face`);
        const mineCs = getComputedStyle(mine), refCs = getComputedStyle(ref);
        const diff = FACE_PROPS.filter(prop => mineCs[prop] !== refCs[prop]);
        console.assert(diff.length === 0, `faces(${room}): ${seat.name} is the bare kit — differs on: ${diff.join(', ')}`);
        ref.remove();
        return mineCs.backgroundColor;
    }

    const CLONE_KEEP = {
        'id':    { id: true,  cls: false },
        'class': { id: false, cls: true  },
    };
    const BARE_KEEP = { id: false, cls: false };

    function bareKitClone(node) {
        if (!node.classList.contains('btn')) {
            throw new Error(`faces: ${node.className || '(no class)'} is not a .btn seat — the emitter dropped the kit class`);
        }
        const keep = cloneKeep(node);
        const clone = node.cloneNode(true);
        clone.className = keep.cls ? node.className : bareKitClass(node);
        if (!keep.id) clone.removeAttribute('id');
        clone.removeAttribute('style');
        return clone;
    }

    // .round is button.css's own shape, not a seat skin — stripping it would read the shape as a face difference
    function bareKitClass(node) { return node.classList.contains('round') ? 'btn round' : 'btn'; }

    function cloneKeep(node) {
        const geo = geometryOf(node);
        const keep = geo ? CLONE_KEEP[geo.keep] : BARE_KEEP;
        if (!keep) throw new Error(`faces: PAGE_GEOMETRY declares keep="${geo.keep}" — add its row to CLONE_KEEP`);
        return keep;
    }

    function geometryOf(node) {
        const matches = PAGE_GEOMETRY.filter(entry => node.matches(entry.sel));
        console.assert(matches.length <= 1, `faces: at most one PAGE_GEOMETRY row claims a seat — read ${matches.length}`);
        return matches[0];
    }

    // the pose every seat probe renders in: one successful turn of a successful session, nothing in flight
    const SEAT_POSE = {
        threadRows: [SEAT_ROW], threadFooterKey: null, threadSummaryEditing: false, threadMode: false,
        seedInFlight: false, threadAutoSeeded: false, sessionSuccess: true,
    };

    // the bracket: a probe renders in SEAT_POSE and hands the module back exactly what it borrowed
    function withSeatState(fn) {
        const saved = readSeatState();
        writeSeatState(SEAT_POSE);
        try { return fn(); } finally {
            writeSeatState(saved);
            const now = readSeatState();
            console.assert(Object.keys(saved).every(key => now[key] === saved[key]),
                'seatProbes: the bracket restored the module state it borrowed');
        }
    }

    function readSeatState() {
        return { threadRows, threadFooterKey, threadSummaryEditing, threadMode, seedInFlight, threadAutoSeeded, sessionSuccess };
    }

    function writeSeatState(s) {
        threadRows = s.threadRows; threadFooterKey = s.threadFooterKey; threadSummaryEditing = s.threadSummaryEditing;
        threadMode = s.threadMode; seedInFlight = s.seedInFlight; threadAutoSeeded = s.threadAutoSeeded; sessionSuccess = s.sessionSuccess;
    }

    // ── no page face: the page's own inline sheet, read computed ──
    function checkNoPageFaces() {
        const rules = pageStyleRules();
        const host = seatFaceHost();
        assertNoSeatFace(rules, host);
        noteExemptions(rules);
        checkStateSkins(rules);
        assertNoHoverTransform(rules);
        dropFaceHost(host);
        console.log('OK: no page face (the page sheet is geometry only, nothing lifts on hover)');
    }

    function assertNoSeatFace(rules, host) {
        const strays = rules.flatMap(rule => {
            const props = strayFaceProps(rule, host);
            return props.length ? [`${rule.selectorText} { ${props.join(', ')} }`] : [];
        });
        console.assert(strays.length === 0, `noPageFaces: the page sheet paints no face on a .btn seat — ${strays.join(', ')}`);
    }

    function strayFaceProps(rule, host) {
        if (!rule.selectorText) return [];
        if (rule.selectorText.includes('::')) return []; // a pseudo paints nothing an element can read
        if (!matchesASeat(rule.selectorText, host)) return [];
        return sanityKit.faceProps(rule).filter(prop => !isExempt(rule.selectorText, prop));
    }

    function isExempt(selector, prop) {
        return PAGE_GEOMETRY.some(entry => entry.sel === selector && entry.props.includes(prop));
    }

    function noteExemptions(rules) {
        PAGE_GEOMETRY.forEach(entry => {
            const live = rules.filter(rule => rule.selectorText === entry.sel && exemptProps(rule, entry).length);
            console.assert(live.length > 0,
                `noPageFaces: the ${entry.sel} exemption still matches a rule painting ${entry.props.join(', ')} — a stale exemption is a hole`);
            live.forEach(rule => console.log(`NOTE: page geometry exempt — ${entry.sel} { ${exemptProps(rule, entry).join(', ')} }`));
        });
    }

    function exemptProps(rule, entry) {
        return sanityKit.faceProps(rule).filter(prop => entry.props.includes(prop));
    }

    function checkStateSkins(rules) {
        STATE_SKINS.forEach(entry => {
            const rule = rules.find(r => r.selectorText === entry.sel);
            console.assert(Boolean(rule), `stateSkin: ${entry.sel} still exists — a retired exemption is a hole`);
            if (!rule) return;
            const stray = sanityKit.faceProps(rule).filter(prop => !entry.props.includes(prop));
            console.assert(stray.length === 0,
                `stateSkin: ${entry.sel} paints only ${entry.props.join(', ')} — ${stray.join(', ')}`);
            console.log(`NOTE: state skin exempt — ${entry.sel} { ${sanityKit.faceProps(rule).join(', ')} }`);
        });
    }

    function assertNoHoverTransform(rules) {
        const lifts = rules.filter(rule => rule.selectorText && rule.selectorText.includes(':hover')
            && rule.style && [...rule.style].includes('transform'));
        console.assert(lifts.length === 0,
            `noPageFaces: no transform inside a :hover rule — ${lifts.map(r => r.selectorText).join(', ')}`);
    }

    // file:// refuses cssRules for every LINKED sheet — only the page's own inline <style> is readable
    function pageStyleRules() {
        const sheet = [...document.styleSheets].find(s => s.ownerNode instanceof HTMLElement
            && s.ownerNode.tagName === 'STYLE' && !PROBE_STYLE_IDS.includes(s.ownerNode.id));
        if (!sheet) throw new Error('noPageFaces: workflow-log.html\'s inline <style> was not found — the scan would read nothing and pass green');
        return flatRules(sheet.cssRules);
    }

    // a nesting-capable engine exposes an empty cssRules on every style rule — length, not presence, names a group
    function flatRules(rules) {
        return [...rules].flatMap(rule => (rule.cssRules && rule.cssRules.length ? [rule, ...flatRules(rule.cssRules)] : [rule]));
    }

    function matchesASeat(selector, host) {
        return [...host.querySelectorAll(selector)].some(el => el.classList.contains('btn'));
    }

    // ── the width diet ──
    function checkKitFloor() {
        if (!pseudoStylesWork()) { console.log('SKIP: kit floor — no pseudo styles (jsdom): skip, never fake'); return; }
        const host = floorHost();
        KIT_SIZES.forEach(size => assertFloorHeight(host, size));
        assertHitInset(host);
        host.remove();
        const floors = KIT_SIZES.map(size => `${size} ${floorWant(size)}px`).join(' · ');
        console.log(`OK: kit floor (${sanityKit.mode()}: ${floors} · the ${HIT_INSET_FLOOR}px hit inset)`);
    }

    function floorHost() {
        const host = document.createElement('div');
        host.innerHTML = KIT_SIZES.map(size =>
            `<button class="btn"${size === 'md' ? '' : ` data-size="${size}"`} data-floor="${size}">probe</button>`).join('');
        panelInner('kit floor').appendChild(host);
        return host;
    }

    function assertFloorHeight(host, size) {
        const read = parseFloat(getComputedStyle(floorProbe(host, size)).height);
        console.assert(read === floorWant(size),
            `kitFloor: ${size} reads ${read}px at ${window.innerWidth}px — the kit's ${sanityKit.mode()} floor is ${floorWant(size)}px`);
    }

    function assertHitInset(host) {
        const inset = getComputedStyle(floorProbe(host, 'xs'), '::after').content !== 'none';
        console.assert(inset === (sanityKit.mode() === 'phone'),
            `kitFloor: the xs ::after hit inset is a phone-only reservation — read ${inset} at ${window.innerWidth}px`);
    }

    function floorProbe(host, size) {
        return sanityKit.mustFind(host, `[data-floor="${size}"]`, 'kitFloor');
    }

    function checkPageDiet() {
        PAGE_GEOMETRY.forEach(assertDeclaredGeometry);
        assertKitSizedSeat('#followup-open-btn', 'sm');
        console.log(`OK: page diet (${sanityKit.mode()} — the declared geometry is exact, the rest wears the kit height)`);
    }

    function assertDeclaredGeometry(entry) {
        entry.props.forEach(prop => {
            const read = parseFloat(computed(entry.sel)[prop]);
            console.assert(read === declaredWant(entry, prop),
                `pageDiet: ${entry.sel} ${prop} reads ${read}px — the declaration is ${declaredWant(entry, prop)}px`);
        });
    }

    function assertKitSizedSeat(sel, size) {
        const read = parseFloat(computed(sel).height);
        console.assert(read === floorWant(size), `pageDiet: ${sel} wears the kit's ${size} height — read ${read}px, want ${floorWant(size)}px`);
    }

    function checkPageChrome() {
        const phone = sanityKit.mode() === 'phone';
        assertChromeDisplay('#wl-time-range', phone);
        assertChromeDisplay('.panel-resize', phone);
        assertPanelWidth(phone);
        console.log(`OK: page chrome (${sanityKit.mode()} — the toolbar diet, the resize handle, the panel width)`);
    }

    function assertChromeDisplay(sel, hidden) {
        const gone = computed(sel).display === 'none';
        console.assert(gone === hidden,
            `chrome: ${sel} is ${gone ? 'hidden' : 'shown'} at ${window.innerWidth}px — the ${sanityKit.mode()} diet ${hidden ? 'hides' : 'shows'} it`);
    }

    function assertPanelWidth(phone) {
        const width = parseFloat(computed('#detail-panel').width);
        console.assert(Number.isFinite(width), `chrome: #detail-panel paints a width — read ${width}px at ${window.innerWidth}px`);
        console.assert(phone ? width === window.innerWidth : width < window.innerWidth,
            `chrome: the panel is ${phone ? 'a 100vw sheet' : 'a sidebar'} — read ${width}px at ${window.innerWidth}px`);
    }

    function computed(sel) {
        return getComputedStyle(sanityKit.mustFind(document, sel, 'pageDiet'));
    }

    function checkMinimapCollapse() {
        const saved = minimapCollapsed;
        console.assert(shouldCollapseMinimap() === (sanityKit.mode() === 'phone'),
            'minimap: a phone starts collapsed and a desktop starts expanded — one verdict, read off panel.js');
        minimapCollapsed = true;
        console.assert(!shouldCollapseMinimap(), 'minimap: an already-collapsed map is never collapsed twice');
        minimapCollapsed = saved;
        console.log('OK: minimap collapse (a phone starts as the 88px pill)');
    }

    // jsdom answers a pseudo probe with the ELEMENT's style — skip, never fake
    function pseudoStylesWork() {
        const probe = pseudoProbe();
        const works = getComputedStyle(probe.el, '::after').display === 'table';
        probe.el.remove();
        probe.style.remove();
        return works;
    }

    function pseudoProbe() {
        const el = document.createElement('div');
        const style = document.createElement('style');
        el.id = 'pseudo-probe';
        style.id = 'pseudo-probe-style';
        style.textContent = '#pseudo-probe::after { display: table; }';
        document.head.appendChild(style);
        document.body.appendChild(el);
        return { el, style };
    }

    // The squeeze renders + blocks through the shared module — pinned here for this page's seats (copy is pinned in squeeze.js's own suite).
    function checkSqueezeRenderSupport() {
        const ok = { id: 'sr1', root_run_id: 'sr1', status: 'success', took: 1, created_at: 1, prompt: 'p', output: 'o', summary: 's' };
        const rows = [ok, { ...ok, id: 'sr2', squeeze_operation_id: 5 }];
        const saveRows = threadRows;
        OpenLoopSqueeze.setOps({ sr1: 5 }); // the registry says operation 5 owns this thread
        const busy = threadEntryHtml(rows[1], rows);
        console.assert(busy.includes('SQUEEZING…') && busy.includes('disabled'),
            'squeeze: a merging row wears the live label and locks deletion');
        console.assert(OpenLoopSqueeze.threadSqueezing(rows), 'squeeze: the helper reads the live marker off any row');
        threadRows = rows;
        console.assert(threadFooterHtml(rows[1]).includes(OpenLoopSqueeze.COPY.busy) && !threadFooterHtml(rows[1]).includes('thread-followup-text'),
            'squeeze: a merging thread swaps the composer for the busy hint');
        console.assert(threadFooterKeyOf(rows[1]).endsWith(':1'),
            'squeeze: the footer key carries the busy bit');
        const stale = { ...ok, id: 'sr3', squeeze_operation_id: 4 }; // operation 4 is nobody's — the marker outlived its merge
        console.assert(threadEntryHtml(stale, [stale]).includes('SQUEEZE OUTDATED') && !threadEntryHtml(stale, [stale]).includes('SQUEEZING…'),
            'squeeze: a stale marker wears the outdated chip and locks nothing');
        threadRows = [stale];
        console.assert(!OpenLoopSqueeze.threadSqueezing(threadRows) && threadFooterHtml(stale).includes('thread-followup-text') &&
            threadEntryHtml(stale, [stale]).includes('run-del-btn'),
            'squeeze: a stale thread blocks neither composer nor delete');
        OpenLoopSqueeze.setOps({});
        threadRows = saveRows;
        console.log('OK: squeeze render support');
    }

    // The starter wiring this page adds on top of the shared module — shell seat, availability, the mode's render path.
    function checkSqueezeStarter() {
        const inner = document.getElementById('detail-panel-inner');
        const savedMode = threadMode;
        threadMode = true;
        inner.innerHTML = threadShellHtml();
        console.assert(inner.innerHTML.indexOf('squeeze-btn') > -1 && inner.innerHTML.indexOf('squeeze-btn') < inner.innerHTML.indexOf('detail-panel-close'),
            'squeeze: the toggle sits in the shell header before the close ✕');
        console.assert(inner.innerHTML.includes('>close</span>'), 'squeeze: the close pair carries its label');
        console.assert(inner.querySelector('.squeeze-btn').hidden, 'squeeze: the shell seat starts hidden — the rows decide');
        threadRows = [
            { id: 'sr1', root_run_id: 'sr1', status: 'success', took: 1, created_at: 1, prompt: 'p', output: 'o', summary: 's' },
            { id: 'sr2', root_run_id: 'sr1', status: 'success', took: 1, created_at: 2, prompt: 'p', output: 'o', summary: 's' },
        ];
        renderThreadMessages();
        console.assert(!inner.querySelector('.squeeze-btn').hidden, 'squeeze: two summarised turns reveal the toggle');
        console.assert(inner.querySelectorAll('#thread-messages .squeeze-tail').length === 1,
            'squeeze: an eligible thread seats the pill after the last turn');
        threadRows[1].status = 'progress';
        renderThreadMessages();
        console.assert(inner.querySelector('.squeeze-btn').hidden, 'squeeze: a running tip hides it again');
        console.assert(!inner.querySelector('.squeeze-tail'), 'squeeze: the pill hides with it');
        threadRows[1].status = 'success';
        renderThreadMessages();
        threadRows.push({ id: 'sr3', root_run_id: 'sr1', status: 'progress', took: 1, created_at: 3, prompt: 'p', output: '' });
        renderThreadMessages();
        console.assert(!inner.querySelector('.squeeze-btn').hidden && inner.querySelector('.squeeze-btn').disabled &&
            inner.querySelector('.squeeze-btn').classList.contains('busy'),
            'squeeze: a working tip beyond two settled turns holds the toggle on the kit\'s busy face');
        console.assert(!inner.querySelector('.squeeze-tail'), 'squeeze: the tail renders nothing while the thread works');
        threadRows.pop();
        toggleSqueezeMode();
        console.assert(OpenLoopSqueeze.isMode() && !threadSummaryEditing,
            'squeeze: entering the mode clears the summary editor gate');
        console.assert(inner.querySelectorAll('.run-log.squeezed').length === 2, 'squeeze: every turn wears the pose row');
        console.assert(!inner.querySelector('.squeeze-tail'), 'squeeze: the mode hides the pill — the dock owns the picking');
        console.assert(threadFooterKeyOf(threadTip()) === OpenLoopSqueeze.dockKey() &&
            document.getElementById('squeeze-go'), 'squeeze: the dock takes the footer under its own key');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        console.assert(!OpenLoopSqueeze.isMode() && !inner.querySelector('.run-log.squeezed'),
            'squeeze: Escape leaves the mode before the panel closes');
        console.assert(inner.querySelectorAll('.squeeze-tail').length === 1,
            'squeeze: the pill returns the moment the mode exits');
        OpenLoopSqueeze.reset();
        threadRows = [];
        exitThreadMode();
        closeDetailPanel();
        threadMode = savedMode;
        console.log('OK: squeeze starter (seat · availability · mode · escape)');
    }

    const RAIL_TEST_OFFSET_TOLERANCE_PX = 2;
    const RAIL_TEST_RECT_TOLERANCE_PX = 1;
    const RAIL_TEST_TALL_REPLY_LINES = 40;
    const RAIL_TEST_BOUND_VALUE = '1';
    const RAIL_TEST_ROOT_RUN_ID = 'r1';
    const RAIL_TEST_SECOND_RUN_ID = 'r2';
    const RAIL_TEST_THIRD_RUN_ID = 'r3';
    const RAIL_TEST_FOURTH_RUN_ID = 'r4';
    const RAIL_TEST_TAKEN_UNITS = 1;
    const RAIL_TEST_DOT_COUNT = 3;
    const RAIL_TEST_FOURTH_DOT_COUNT = 4;
    const RAIL_TEST_ACTIVE_DOT_INDEX = 0;
    const RAIL_TEST_REST_DOT_INDEX = 1;
    const RAIL_TEST_DOT_WIDTH_PX = '12px';
    const RAIL_TEST_TRACK_WIDTH_PX = '3px';
    const RAIL_TEST_BORDER_WIDTH_PX = '2px';
    const RAIL_TEST_PANEL_FLEX = '0 0 360px';
    const RAIL_TEST_UNFOLD_DOT_COUNT = 3;
    const RAIL_TEST_TRACK_RGB = 'rgb(74, 107, 148)';
    const RAIL_TEST_WELL_RGB = 'rgb(29, 63, 102)';
    const RAIL_TEST_RING_RGB = 'rgb(230, 232, 238)';
    const RAIL_TEST_ACCENT_RGB = 'rgb(10, 132, 255)';
    const RAIL_TEST_SEAT_RGB = 'rgb(27, 30, 39)';
    const RAIL_TEST_TIP_BORDER_RGB = 'rgb(118, 125, 144)';
    const RAIL_TEST_RAIL_SELECTOR = '.jump-rail';
    const RAIL_TEST_DOT_SELECTOR = '.jump-rail-dot';
    const RAIL_TEST_ACTIVE_DOT_SELECTOR = '.jump-rail-dot.is-active';
    const RAIL_TEST_TRACK_SELECTOR = '.jump-rail-track';
    const RAIL_TEST_TIP_SELECTOR = '.jump-rail-tip';
    const RAIL_TEST_RUN_ROW_SELECTOR = '.run-log';
    const RAIL_TEST_ACTIVE_DOT_CLASS = 'is-active';
    const RAIL_TEST_PANEL_BODY_CLASS = 'detail-panel-body';
    const RAIL_TEST_PANEL_RESIZED_EVENT = 'openloop:panel-resized';

    /** @param {string} id @param {number} at @param {string} prompt @returns {any} */
    function wlRailRow(id, at, prompt) {
        console.assert(typeof id === 'string' && id.length > 0 && Number.isFinite(at) && typeof prompt === 'string', 'wlRailRow: id, at and prompt must match their JSDoc');
        if (typeof id !== 'string' || !id.length || !Number.isFinite(at) || typeof prompt !== 'string') throw new Error('wlRailRow: id, at and prompt must match their JSDoc');
        return { id, root_run_id: RAIL_TEST_ROOT_RUN_ID, status: 'success', took: RAIL_TEST_TAKEN_UNITS, created_at: at, completed_at: at + RAIL_TEST_TAKEN_UNITS, prompt, output: 'reply', summary: 'summary' };
    }

    /** @returns {any[]} */
    function wlRailRowsDesc() {
        return [wlRailRow(RAIL_TEST_THIRD_RUN_ID, 3, 'Third question'), wlRailRow(RAIL_TEST_SECOND_RUN_ID, 2, 'Second question'), wlRailRow(RAIL_TEST_ROOT_RUN_ID, 1, 'First question')];
    }

    /** @returns {HTMLElement} */
    function wlRailBody() {
        const inner = document.getElementById('detail-panel-inner');
        console.assert(inner instanceof HTMLElement, 'rail test: #detail-panel-inner missing');
        if (!(inner instanceof HTMLElement)) throw new Error('rail test: #detail-panel-inner missing');
        const body = inner.querySelector('.detail-panel-body');
        console.assert(body instanceof HTMLElement, 'rail test: .detail-panel-body missing');
        if (!(body instanceof HTMLElement)) throw new Error('rail test: .detail-panel-body missing');
        return body;
    }

    /** @param {HTMLElement} body @returns {HTMLElement} */
    function wlRequireRail(body) {
        console.assert(body instanceof Element, 'rail test: body must be an Element');
        const parent = jumpRailKit.host(body);
        console.assert(parent !== null, 'rail test: scroll body has no panel host');
        if (!parent) throw new Error('rail test: scroll body has no panel host');
        const rail = parent.querySelector(RAIL_TEST_RAIL_SELECTOR);
        console.assert(rail instanceof HTMLElement, 'rail test: no .jump-rail');
        if (!(rail instanceof HTMLElement)) throw new Error('rail test: no .jump-rail');
        return rail;
    }

    /** @param {HTMLElement} rail @returns {HTMLElement[]} */
    function wlRailDots(rail) {
        console.assert(rail instanceof Element, 'wlRailDots: rail must be an Element');
        if (!(rail instanceof Element)) throw new Error('wlRailDots: rail must be an Element');
        return /** @type {HTMLElement[]} */ ([...rail.querySelectorAll(RAIL_TEST_DOT_SELECTOR)]);
    }

    /** @param {any[]} rows @param {(body: HTMLElement) => void} fn */
    function withWlRail(rows, fn) {
        console.assert(Array.isArray(rows) && typeof fn === 'function', 'withWlRail: rows must be an Array and fn a function');
        if (!Array.isArray(rows) || typeof fn !== 'function') throw new Error('withWlRail: rows must be an Array and fn a function');
        const inner = document.getElementById('detail-panel-inner');
        console.assert(inner instanceof HTMLElement, 'rail test: #detail-panel-inner missing');
        if (!(inner instanceof HTMLElement)) throw new Error('rail test: #detail-panel-inner missing');
        const savedRows = threadRows, savedMode = threadMode;
        threadMode = true; inner.innerHTML = threadShellHtml(); threadRows = rows;
        try { renderThreadMessages(); fn(wlRailBody()); }
        finally { OpenLoopSqueeze.reset(); threadRows = savedRows; closeDetailPanel(); threadMode = savedMode; }
    }

    function checkJumpRailSuite() { jumpRailKit.runSanityChecks(); }

    function checkJumpRailBuild() {
        withWlRail(wlRailRowsDesc(), body => {
            const dots = wlRailDots(wlRequireRail(body));
            console.assert(dots.length === RAIL_TEST_DOT_COUNT, 'rail build: one dot per question');
            console.assert(dots.map(d => d.dataset.runId).join() === [RAIL_TEST_ROOT_RUN_ID, RAIL_TEST_SECOND_RUN_ID, RAIL_TEST_THIRD_RUN_ID].join(), 'rail build: dots follow ascending order, not wire order');
            console.assert(dots[RAIL_TEST_ACTIVE_DOT_INDEX].getAttribute('aria-label') === 'Question 1 of 3: First question', 'rail build: aria names position + prompt');
        });
        console.log('OK: jump rail build');
    }

    function checkJumpRailSingle() {
        withWlRail([wlRailRow(RAIL_TEST_ROOT_RUN_ID, 1, 'Only question')], () => console.assert(!document.querySelector(RAIL_TEST_RAIL_SELECTOR), 'rail build: one question has no rail'));
        console.log('OK: jump rail single');
    }

    /** @returns {any[]} */
    function wlRailGateRows() {
        const tall = Array.from({ length: RAIL_TEST_TALL_REPLY_LINES }, (_, i) => `line ${i + 1}`).join('\n');
        return [wlRailRow(RAIL_TEST_THIRD_RUN_ID, 3, 'Tail question'), wlRailRow(RAIL_TEST_SECOND_RUN_ID, 2, 'Short question'), { ...wlRailRow(RAIL_TEST_ROOT_RUN_ID, 1, 'Tall question'), summary: tall }];
    }

    function checkJumpRailAfterGate() {
        if (!OpenLoopBubble.layoutWorks()) { console.log('OK: jump rail after gate (skipped — no layout engine)'); return; }
        withWlRail(wlRailGateRows(), body => {
            const got = wlRailDots(wlRequireRail(body)).map(d => parseFloat(d.style.top));
            const want = jumpRailKit.geometry(body).offsets;
            console.assert(got.length === want.length && got.every((v, i) => Math.abs(v - want[i]) <= RAIL_TEST_OFFSET_TOLERANCE_PX), 'rail after gate: dots follow folded reply heights');
        });
        console.log('OK: jump rail measures folded replies');
    }

    /** @returns {any[]} */
    function wlRailRowsFourDesc() {
        return [
            wlRailRow(RAIL_TEST_FOURTH_RUN_ID, 4, 'Fourth question'),
            wlRailRow(RAIL_TEST_THIRD_RUN_ID, 3, 'Third question'),
            wlRailRow(RAIL_TEST_SECOND_RUN_ID, 2, 'Second question'),
            wlRailRow(RAIL_TEST_ROOT_RUN_ID, 1, 'First question'),
        ];
    }

    /** @param {DOMRect} rect @returns {{ x: number, y: number }} */
    function wlRailCentre(rect) {
        const finite = [rect.left, rect.top, rect.width, rect.height].every(Number.isFinite);
        console.assert(finite, 'wlRailCentre: rect must be finite');
        if (!finite) throw new Error('wlRailCentre: rect must be finite');
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }

    /** @param {number} got @param {number} want @param {string} what */
    function wlAssertRailClose(got, want, what) {
        const close = Number.isFinite(got) && Number.isFinite(want) && Math.abs(got - want) <= RAIL_TEST_RECT_TOLERANCE_PX;
        console.assert(close, `rail geometry: ${what} within ${RAIL_TEST_RECT_TOLERANCE_PX}px`);
        if (!close) throw new Error(`rail geometry: ${what}`);
    }

    /** @param {HTMLElement[]} dots @param {DOMRect} trackRect */
    function wlAssertRailDotCentres(dots, trackRect) {
        console.assert(dots.length >= RAIL_TEST_FOURTH_DOT_COUNT, 'rail geometry: centres need at least four dots');
        if (dots.length < RAIL_TEST_FOURTH_DOT_COUNT) throw new Error('rail geometry: centres need at least four dots');
        const trackCentre = wlRailCentre(trackRect);
        dots.forEach(dot => wlAssertRailClose(wlRailCentre(dot.getBoundingClientRect()).x, trackCentre.x, 'dot centre-x == track centre-x'));
        wlAssertRailClose(wlRailCentre(dots[0].getBoundingClientRect()).y, trackRect.top, 'first dot centre-y == track top');
        wlAssertRailClose(wlRailCentre(dots[dots.length - 1].getBoundingClientRect()).y, trackRect.bottom, 'last dot centre-y == track bottom');
    }

    /** @param {HTMLElement} rail @param {number[]} offsets */
    function wlAssertRailPaintedOffsets(rail, offsets) {
        console.assert(rail instanceof Element && offsets.length >= RAIL_TEST_FOURTH_DOT_COUNT, 'rail geometry: painted offsets need at least four dots');
        if (!(rail instanceof Element) || offsets.length < RAIL_TEST_FOURTH_DOT_COUNT) throw new Error('rail geometry: painted offsets need at least four dots');
        const top = rail.getBoundingClientRect().top;
        wlRailDots(rail).forEach((dot, i) => wlAssertRailClose(wlRailCentre(dot.getBoundingClientRect()).y, top + offsets[i], `dot ${i} centre-y == rail top + offset`));
    }

    /** @param {HTMLElement} rail @returns {HTMLElement} */
    function wlRailTrack(rail) {
        const track = rail.querySelector(RAIL_TEST_TRACK_SELECTOR);
        console.assert(track instanceof HTMLElement, 'rail geometry: no track');
        if (!(track instanceof HTMLElement)) throw new Error('rail geometry: no track');
        return track;
    }

    /** @param {HTMLElement[]} dots @param {number[]} offsets */
    function wlAssertRailGeometryShape(dots, offsets) {
        console.assert(dots.length >= RAIL_TEST_FOURTH_DOT_COUNT && offsets.length === dots.length, 'rail geometry: at least four dots, one offset each');
        if (!(dots.length >= RAIL_TEST_FOURTH_DOT_COUNT && offsets.length === dots.length)) throw new Error('rail geometry: at least four dots, one offset each');
        console.assert(offsets.every((v, i) => i === 0 || v > offsets[i - 1]), 'rail geometry: offsets strictly increasing');
        if (!offsets.every((v, i) => i === 0 || v > offsets[i - 1])) throw new Error('rail geometry: offsets strictly increasing');
    }

    /** @param {HTMLElement} body */
    function wlAssertRailGeometry(body) {
        console.assert(body instanceof Element, 'rail geometry: body must be an Element');
        if (!(body instanceof Element)) throw new Error('rail geometry: body must be an Element');
        const rail = wlRequireRail(body);
        const dots = wlRailDots(rail);
        const offsets = jumpRailKit.geometry(body).offsets;
        wlAssertRailGeometryShape(dots, offsets);
        wlAssertRailDotCentres(dots, wlRailTrack(rail).getBoundingClientRect());
        wlAssertRailPaintedOffsets(rail, offsets);
    }

    function checkJumpRailGeometry() {
        if (!OpenLoopBubble.layoutWorks()) { console.log('OK: jump rail geometry (skipped — no layout engine)'); return; }
        withWlRail(wlRailRowsFourDesc(), wlAssertRailGeometry);
        console.log('OK: jump rail geometry — track through dot centres');
    }

    /** @param {HTMLElement} body @param {{ top: number, behavior: string } | null} seen */
    function assertWlRailTapTarget(body, seen) {
        console.assert(body instanceof Element, 'rail tap: body must be an Element');
        if (!OpenLoopBubble.layoutWorks()) return;
        if (!seen) throw new Error('rail tap: dot scrolls the body');
        const row = body.querySelector(`${RAIL_TEST_RUN_ROW_SELECTOR}[data-run-id="${RAIL_TEST_SECOND_RUN_ID}"]`);
        console.assert(row instanceof Element, 'rail tap: no row for r2');
        if (!(row instanceof Element)) throw new Error('rail tap: no row for r2');
        const want = Math.max(0, body.scrollTop + row.getBoundingClientRect().top - body.getBoundingClientRect().top - jumpRailKit.TOP_AIR);
        console.assert(Math.abs(seen.top - want) <= RAIL_TEST_OFFSET_TOLERANCE_PX, 'rail tap: question lands at the top air');
    }

    function checkJumpRailTap() {
        withWlRail(wlRailRowsDesc(), wlAssertRailTap);
        console.log('OK: jump rail tap');
    }

    /** @param {HTMLElement} body @returns {{ top: number, behavior: string } | null} */
    function captureRailTap(body) {
        console.assert(body instanceof Element, 'captureRailTap: body must be an Element');
        const proto = /** @type {any} */ (Element.prototype), real = proto.scrollTo;
        /** @type {{ top: number, behavior: string } | null} */ let seen = null;
        proto.scrollTo = function (/** @type {any} */ opts) { if (this instanceof HTMLElement && this.classList.contains(RAIL_TEST_PANEL_BODY_CLASS)) seen = opts; };
        const dot = wlRequireRail(body).querySelector(`${RAIL_TEST_DOT_SELECTOR}[data-run-id="${RAIL_TEST_SECOND_RUN_ID}"]`);
        console.assert(dot instanceof HTMLElement, 'rail tap: no dot for r2');
        if (!(dot instanceof HTMLElement)) throw new Error('rail tap: no dot for r2');
        try { dot.click(); } finally { if (real) proto.scrollTo = real; else delete proto.scrollTo; }
        return seen;
    }

    /** @param {HTMLElement} body */
    function wlAssertRailTap(body) {
        const seen = captureRailTap(body);
        console.assert(seen !== null, 'rail tap: dot scrolls the body');
        console.assert(seen !== null && seen.behavior === (OpenLoopPanel.reducedMotion() ? 'auto' : 'smooth'), 'rail tap: motion follows reduced-motion');
        assertWlRailTapTarget(body, seen);
    }

    /** @param {HTMLElement} body @param {number} top */
    function wlScrollTo(body, top) {
        console.assert(body instanceof HTMLElement && Number.isFinite(top) && top >= 0, 'wlScrollTo: body must be an HTMLElement and top a finite non-negative number');
        if (!(body instanceof HTMLElement) || !Number.isFinite(top) || top < 0) throw new Error('wlScrollTo: body must be an HTMLElement and top a finite non-negative number');
        body.scrollTop = top;
        body.dispatchEvent(new Event('scroll'));
    }

    /** @param {HTMLElement} body @param {string} runId */
    function wlAssertRailActive(body, runId) {
        console.assert(body instanceof Element && typeof runId === 'string' && runId.length > 0, 'wlAssertRailActive: body must be an Element and runId a non-empty string');
        const rail = wlRequireRail(body);
        const active = rail.querySelector(RAIL_TEST_ACTIVE_DOT_SELECTOR);
        console.assert(active instanceof HTMLElement, 'rail active: no active dot');
        if (!(active instanceof HTMLElement)) throw new Error('rail active: no active dot');
        console.assert(active.dataset.runId === runId, `rail active: ${runId} is marked`);
        console.assert(wlRailDots(rail).filter(d => d.classList.contains(RAIL_TEST_ACTIVE_DOT_CLASS)).length === 1, 'rail active: exactly one dot marked');
        console.assert(wlRailDots(rail).filter(d => d.getAttribute('aria-current') === 'true').length === 1, 'rail active: exactly one aria-current');
        console.assert(active.getAttribute('aria-current') === 'true', 'rail active: aria-current on the marked dot');
    }

    /** @param {HTMLElement} body @param {string} runId @returns {number} */
    function wlRailLandingTop(body, runId) {
        console.assert(body instanceof Element && typeof runId === 'string' && runId.length > 0, 'wlRailLandingTop: body must be an Element and runId a non-empty string');
        const row = body.querySelector(`${RAIL_TEST_RUN_ROW_SELECTOR}[data-run-id="${runId}"]`);
        console.assert(row instanceof Element, `rail active: no row for ${runId}`);
        if (!(row instanceof Element)) throw new Error(`rail active: no row for ${runId}`);
        return Math.max(0, Math.ceil(body.scrollTop + row.getBoundingClientRect().top - body.getBoundingClientRect().top - jumpRailKit.TOP_AIR));
    }

    /** @param {HTMLElement} body @param {string} runId */
    function wlLandOn(body, runId) {
        wlScrollTo(body, wlRailLandingTop(body, runId));
        wlAssertRailActive(body, runId);
    }

    /** @param {HTMLElement} body */
    function wlLandThrough(body) {
        wlLandOn(body, RAIL_TEST_SECOND_RUN_ID);
        wlLandOn(body, RAIL_TEST_THIRD_RUN_ID);
        wlLandOn(body, RAIL_TEST_SECOND_RUN_ID);
        wlLandOn(body, RAIL_TEST_ROOT_RUN_ID);
    }

    /** @param {HTMLElement} body */
    function wlActiveAfterRepaint(body) {
        renderThreadMessages();
        wlLandOn(body, RAIL_TEST_SECOND_RUN_ID);
        wlLandOn(body, RAIL_TEST_ROOT_RUN_ID);
    }

    /** @param {HTMLElement} body */
    function wlAssertJumpRailActive(body) {
        body.style.flex = RAIL_TEST_PANEL_FLEX;
        wlLandThrough(body);
        wlScrollTo(body, 0); wlAssertRailActive(body, RAIL_TEST_ROOT_RUN_ID);
        wlScrollTo(body, body.scrollHeight); wlAssertRailActive(body, RAIL_TEST_THIRD_RUN_ID);
        wlActiveAfterRepaint(body);
    }

    function checkJumpRailActive() {
        if (!OpenLoopBubble.layoutWorks()) { console.log('OK: jump rail active (skipped — no layout engine)'); return; }
        withWlRail(wlRailRowsDesc(), wlAssertJumpRailActive);
        console.log('OK: jump rail active follows scroll');
    }

    /** @param {Element} el @param {string} want @param {string} what */
    function wlAssertRailComputed(el, want, what) {
        console.assert(el instanceof Element && typeof want === 'string' && typeof what === 'string', 'wlAssertRailComputed: el must be an Element and want and what strings');
        const got = getComputedStyle(el).backgroundColor;
        console.assert(got === want, `rail visibility: ${what} background is opaque ${want}, got ${got}`);
    }

    /** @param {Element} el @param {string} want @param {string} what */
    function wlAssertRailBorder(el, want, what) {
        console.assert(el instanceof Element && typeof want === 'string' && typeof what === 'string', 'wlAssertRailBorder: el must be an Element and want and what strings');
        const style = getComputedStyle(el);
        console.assert(style.borderTopWidth === RAIL_TEST_BORDER_WIDTH_PX && style.borderTopStyle === 'solid', `rail visibility: ${what} border is ${RAIL_TEST_BORDER_WIDTH_PX} solid`);
        console.assert(style.borderTopColor === want, `rail visibility: ${what} border is ${want}, got ${style.borderTopColor}`);
    }

    /** @param {HTMLElement} rail */
    function wlAssertRailDotFaces(rail) {
        console.assert(rail instanceof Element, 'wlAssertRailDotFaces: rail must be an Element');
        const dots = wlRailDots(rail);
        console.assert(dots.length > RAIL_TEST_REST_DOT_INDEX, 'rail visibility: faces need an active and a rest dot');
        wlAssertRailComputed(dots[RAIL_TEST_ACTIVE_DOT_INDEX], RAIL_TEST_ACCENT_RGB, 'active dot');
        wlAssertRailBorder(dots[RAIL_TEST_ACTIVE_DOT_INDEX], RAIL_TEST_RING_RGB, 'active dot');
        wlAssertRailComputed(dots[RAIL_TEST_REST_DOT_INDEX], RAIL_TEST_WELL_RGB, 'rest dot');
        wlAssertRailBorder(dots[RAIL_TEST_REST_DOT_INDEX], RAIL_TEST_RING_RGB, 'rest dot');
        console.assert(dots.every(d => getComputedStyle(d).width === RAIL_TEST_DOT_WIDTH_PX), `rail visibility: dots are ${RAIL_TEST_DOT_WIDTH_PX}`);
    }

    /** @param {HTMLElement} rail */
    function wlAssertRailChrome(rail) {
        console.assert(rail instanceof Element && wlRailDots(rail).length > RAIL_TEST_REST_DOT_INDEX, 'wlAssertRailChrome: rail must be an Element with a rest dot');
        const track = rail.querySelector(RAIL_TEST_TRACK_SELECTOR);
        const tip = wlRailDots(rail)[RAIL_TEST_REST_DOT_INDEX].querySelector(RAIL_TEST_TIP_SELECTOR);
        console.assert(track instanceof Element && tip instanceof Element, 'rail visibility: track or tip missing');
        if (!(track instanceof Element) || !(tip instanceof Element)) throw new Error('rail visibility: track or tip missing');
        wlAssertRailComputed(track, RAIL_TEST_TRACK_RGB, 'track');
        console.assert(getComputedStyle(track).width === RAIL_TEST_TRACK_WIDTH_PX, `rail visibility: track is ${RAIL_TEST_TRACK_WIDTH_PX}`);
        wlAssertRailComputed(tip, RAIL_TEST_SEAT_RGB, 'tip');
        console.assert(getComputedStyle(tip).borderTopColor === RAIL_TEST_TIP_BORDER_RGB, 'rail visibility: tip border is opaque');
    }

    function checkJumpRailVisibility() {
        if (!OpenLoopBubble.layoutWorks()) { console.log('OK: jump rail visibility (skipped — no layout engine)'); return; }
        withWlRail(wlRailRowsDesc(), body => { wlAssertRailDotFaces(wlRequireRail(body)); wlAssertRailChrome(wlRequireRail(body)); });
        console.log('OK: jump rail dots and track are opaque');
    }

    function checkJumpRailRebuild() {
        const rows = wlRailRowsDesc();
        withWlRail(rows, body => assertRailRebuilt(rows, body));
        console.log('OK: jump rail rebuild');
    }

    /** @param {any[]} rows @param {HTMLElement} body */
    function assertRailRebuilt(rows, body) {
        console.assert(Array.isArray(rows) && body instanceof Element, 'assertRailRebuilt: rows must be an Array and body an Element');
        renderThreadMessages();
        const parent = jumpRailKit.host(body);
        console.assert(parent instanceof HTMLElement, 'rail rebuild: scroll body has no panel host');
        if (!(parent instanceof HTMLElement)) throw new Error('rail rebuild: scroll body has no panel host');
        console.assert(parent.querySelectorAll(RAIL_TEST_RAIL_SELECTOR).length === 1, 'rail rebuild: one rail after repaint');
        console.assert(body.dataset.jumpRailBound === RAIL_TEST_BOUND_VALUE, 'rail rebuild: one scroll listener per body');
        assertRailRebuiltFourth(rows, body, parent);
    }

    /** @param {any[]} rows @param {HTMLElement} body @param {HTMLElement} parent */
    function assertRailRebuiltFourth(rows, body, parent) {
        console.assert(Array.isArray(rows) && body instanceof Element && parent instanceof Element, 'assertRailRebuiltFourth: rows, body and parent must match their JSDoc');
        rows.push(wlRailRow(RAIL_TEST_FOURTH_RUN_ID, 4, 'Fourth question'));
        renderThreadMessages();
        console.assert(wlRailDots(wlRequireRail(body)).length === RAIL_TEST_FOURTH_DOT_COUNT, 'rail rebuild: dot count follows the thread');
        document.dispatchEvent(new CustomEvent(RAIL_TEST_PANEL_RESIZED_EVENT));
        console.assert(parent.querySelectorAll(RAIL_TEST_RAIL_SELECTOR).length === 1, 'rail rebuild: panel-resized rebuilds once');
    }

    function checkJumpRailSqueeze() {
        const inner = document.getElementById('detail-panel-inner');
        console.assert(inner instanceof HTMLElement, 'rail test: #detail-panel-inner missing');
        if (!(inner instanceof HTMLElement)) throw new Error('rail test: #detail-panel-inner missing');
        const savedRows = threadRows, savedMode = threadMode;
        try { wlAssertRailSqueeze(inner); } finally { OpenLoopSqueeze.reset(); threadRows = savedRows; closeDetailPanel(); threadMode = savedMode; }
        console.log('OK: jump rail squeeze');
    }

    /** @param {HTMLElement} inner */
    function wlAssertRailSqueeze(inner) {
        console.assert(inner instanceof HTMLElement, 'wlAssertRailSqueeze: inner must be an HTMLElement');
        threadMode = true; threadRows = []; inner.innerHTML = threadShellHtml();
        toggleSqueezeMode();
        console.assert(OpenLoopSqueeze.isMode(), 'rail squeeze: mode entered');
        threadRows = wlRailRowsDesc(); renderThreadMessages();
        console.assert(!document.querySelector(RAIL_TEST_RAIL_SELECTOR), 'rail squeeze: squeeze mode paints no rail');
    }

    function checkJumpRailAbsent() {
        withWlRail(wlRailRowsDesc(), () => {
            const inner = document.getElementById('detail-panel-inner');
            console.assert(inner instanceof HTMLElement, 'rail test: #detail-panel-inner missing');
            if (!(inner instanceof HTMLElement)) throw new Error('rail test: #detail-panel-inner missing');
            inner.innerHTML = '';
            console.assert(!document.querySelector(RAIL_TEST_RAIL_SELECTOR), 'rail absent: leaving the thread wipes the rail');
        });
        console.log('OK: jump rail absent outside a thread');
    }

    /** @param {HTMLElement} body @param {string} firstId @param {string} secondId @returns {number} */
    function wlRailSegment(body, firstId, secondId) {
        console.assert(body instanceof HTMLElement && typeof firstId === 'string' && typeof secondId === 'string', 'wlRailSegment: body must be an HTMLElement and ids strings');
        if (!(body instanceof HTMLElement) || typeof firstId !== 'string' || typeof secondId !== 'string') throw new Error('wlRailSegment: body must be an HTMLElement and ids strings');
        const rail = wlRequireRail(body);
        const dot = /** @param {string} id @returns {Element | null} */ id => rail.querySelector(`${RAIL_TEST_DOT_SELECTOR}[data-run-id="${id}"]`);
        const first = dot(firstId), second = dot(secondId);
        console.assert(first instanceof HTMLElement && second instanceof HTMLElement, `wlRailSegment: no dot for ${firstId} or ${secondId}`);
        if (!(first instanceof HTMLElement) || !(second instanceof HTMLElement)) throw new Error(`wlRailSegment: no dot for ${firstId} or ${secondId}`);
        return parseFloat(second.style.top) - parseFloat(first.style.top);
    }

    /** @param {HTMLElement} body @returns {number} */
    function wlRailSegmentBefore(body) {
        wlAssertRailOffsets(body);
        return wlRailSegment(body, RAIL_TEST_ROOT_RUN_ID, RAIL_TEST_SECOND_RUN_ID);
    }

    /** @param {HTMLElement} row @returns {HTMLElement} */
    function wlFirstVisibleDoor(row) {
        console.assert(row instanceof Element, 'wlFirstVisibleDoor: row must be an Element');
        if (!(row instanceof Element)) throw new Error('wlFirstVisibleDoor: row must be an Element');
        const btn = /** @type {HTMLElement[]} */ ([...row.querySelectorAll('.wl-expand-btn')]).find(b => !b.hidden);
        console.assert(btn instanceof HTMLElement, 'rail after unfold: no visible expand door in row');
        if (!(btn instanceof HTMLElement)) throw new Error('rail after unfold: no visible expand door in row');
        return btn;
    }

    /** @param {Element} row @param {Element} btn @param {Element} text */
    function wlAssertDoorConsumed(row, btn, text) {
        console.assert(row instanceof Element && btn instanceof Element && text instanceof Element, 'wlAssertDoorConsumed: row, door and text must be Elements');
        if (!(row instanceof Element) || !(btn instanceof Element) || !(text instanceof Element)) throw new Error('wlAssertDoorConsumed: row, door and text must be Elements');
        console.assert(!row.contains(btn), 'rail after unfold: door is consumed');
        console.assert(text.classList.contains('expanded') && !text.classList.contains('truncated'), 'rail after unfold: text is expanded');
    }

    /** @param {HTMLElement} body @param {string} runId */
    function wlUnfoldRailDoor(body, runId) {
        console.assert(body instanceof HTMLElement && typeof runId === 'string' && runId.length > 0, 'wlUnfoldRailDoor: body must be an HTMLElement and runId a non-empty string');
        if (!(body instanceof HTMLElement) || typeof runId !== 'string' || !runId.length) throw new Error('wlUnfoldRailDoor: body must be an HTMLElement and runId a non-empty string');
        const row = body.querySelector(`${RAIL_TEST_RUN_ROW_SELECTOR}[data-run-id="${runId}"]`);
        console.assert(row instanceof HTMLElement, `rail after unfold: no row for ${runId}`);
        if (!(row instanceof HTMLElement)) throw new Error(`rail after unfold: no row for ${runId}`);
        const btn = wlFirstVisibleDoor(row);
        const text = btn.parentElement?.querySelector('.wl-bubble-text');
        console.assert(text instanceof Element, 'rail after unfold: no bubble text for door');
        if (!(text instanceof Element)) throw new Error('rail after unfold: no bubble text for door');
        btn.click();
        wlAssertDoorConsumed(row, btn, text);
    }

    /** @param {HTMLElement} body */
    function wlAssertRailOffsets(body) {
        console.assert(body instanceof Element, 'wlAssertRailOffsets: body must be an Element');
        const got = wlRailDots(wlRequireRail(body)).map(d => parseFloat(d.style.top));
        const want = jumpRailKit.geometry(body).offsets;
        console.assert(got.length === want.length && got.every((v, i) => Math.abs(v - want[i]) <= RAIL_TEST_OFFSET_TOLERANCE_PX), 'rail after unfold: dots follow reply heights on screen');
    }

    /** @param {HTMLElement} body @param {number} before */
    function wlAssertUnfoldedRail(body, before) {
        console.assert(body instanceof HTMLElement && Number.isFinite(before), 'wlAssertUnfoldedRail: body must be an HTMLElement and before a finite number');
        if (!(body instanceof HTMLElement) || !Number.isFinite(before)) throw new Error('wlAssertUnfoldedRail: body must be an HTMLElement and before a finite number');
        const rail = wlRequireRail(body);
        console.assert(document.querySelectorAll(RAIL_TEST_RAIL_SELECTOR).length === 1, 'rail after unfold: exactly one rail');
        console.assert(wlRailDots(rail).length === RAIL_TEST_UNFOLD_DOT_COUNT, 'rail after unfold: still 3 dots');
        console.assert(wlRailSegment(body, RAIL_TEST_ROOT_RUN_ID, RAIL_TEST_SECOND_RUN_ID) > before, 'rail after unfold: segment lengthens');
        wlAssertRailOffsets(body);
    }

    function checkJumpRailAfterUnfold() {
        if (!OpenLoopBubble.layoutWorks()) { console.log('OK: jump rail after unfold (skipped — no layout engine)'); return; }
        withWlRail(wlRailGateRows(), body => {
            const before = wlRailSegmentBefore(body);
            wlUnfoldRailDoor(body, RAIL_TEST_ROOT_RUN_ID);
            wlAssertUnfoldedRail(body, before);
        });
        console.log('OK: jump rail after unfold — segment follows the unfolded reply');
    }

    const WL_LANE_CLASS = 'has-rail-lane';
    const WL_PLAIN_PAD_PX = 20;
    const WL_LANE_EXPAND_SELECTOR = '.wl-expand-btn';
    const WL_LANE_COPY_SELECTOR = '.wl-bubble-copy';
    const WL_LANE_CONTROLS = ['.run-del-btn', '.summary-actions .btn', '.script-block-run'];
    const WL_FIRST_ROW_BIN_SELECTOR = `.run-log[data-run-id="${RAIL_TEST_ROOT_RUN_ID}"] .run-del-btn`;

    /** @returns {any[]} — three turns, the first tall, one carrying a saved batch so the Run door exists */
    function wlLaneRows() {
        const tall = Array.from({ length: RAIL_TEST_TALL_REPLY_LINES }, (_, i) => `line ${i + 1}`).join('\n');
        const block = { type: 'shell-script', id: 'b1', contents: 'echo hi', syntax_ok: true, total_runs: 0, exit0_runs: 0, non_zero_runs: 0 };
        return [
            { ...wlRailRow(RAIL_TEST_ROOT_RUN_ID, 1, 'Tall question'), summary: tall },
            wlRailRow(RAIL_TEST_SECOND_RUN_ID, 2, 'Short question'),
            { ...wlRailRow(RAIL_TEST_THIRD_RUN_ID, 3, 'Block question'), script_blocks: [block] },
        ];
    }

    /** the suite runs in one task, so every entry animation is mid-flight: cancel them, or the boxes measure a moving thread */
    function wlStillLanePose() { document.getAnimations().forEach(animation => animation.cancel()); }

    /** @param {HTMLElement} body @returns {number} the body's computed right padding */
    function wlLanePadRight(body) {
        const pad = parseFloat(getComputedStyle(body).paddingRight);
        console.assert(Number.isFinite(pad) && pad >= 0, 'rail lane: padding-right reads as a non-negative px count');
        return pad;
    }

    /** @param {HTMLElement} body */
    function wlAssertLaneWorn(body) {
        const pad = wlLanePadRight(body);
        console.assert(body.classList.contains(WL_LANE_CLASS), 'rail lane: the thread body wears the lane class');
        console.assert(jumpRailKit.laneClears(pad), `rail lane: padding-right ${pad}px clears the dots' band plus the air (${jumpRailKit.laneFloor()}px)`);
    }

    /** @param {HTMLElement} body @returns {HTMLElement} the panel host — the band hangs off its right edge */
    function wlLanePanelHost(body) {
        const parent = jumpRailKit.host(body);
        console.assert(parent instanceof HTMLElement, 'rail lane: the scroll body has a panel host');
        if (!(parent instanceof HTMLElement)) throw new Error('rail lane: the scroll body has a panel host');
        return parent;
    }

    /** @param {HTMLElement} body @returns {number} the painted dot hit band's outer edge, in px from the panel's right edge */
    function wlPaintedLaneEdge(body) {
        const dot = wlRailDots(wlRequireRail(body))[RAIL_TEST_ACTIVE_DOT_INDEX];
        console.assert(dot instanceof HTMLElement, 'rail lane: the rail paints the active dot the band is measured from');
        if (!(dot instanceof HTMLElement)) throw new Error('rail lane: the rail paints the active dot the band is measured from');
        const hit = parseFloat(getComputedStyle(dot).getPropertyValue('--jump-rail-hit-size'));
        console.assert(hit === jumpRailKit.laneHit(), `rail lane: the kit's hit token is jump-rail.css's (read ${hit})`);
        return wlLanePanelHost(body).getBoundingClientRect().right - wlRailCentre(dot.getBoundingClientRect()).x + hit / 2;
    }

    /** @param {HTMLElement} seat @returns {number} how far the seat's own ::after hit box reaches past its edge — button.css's phone diet, 0 without one */
    function wlLaneOverhang(seat) {
        const inset = parseFloat(getComputedStyle(seat, '::after').top);
        return Number.isFinite(inset) && inset < 0 ? -inset : 0;
    }

    /** @param {DOMRect} rect @param {number} grow @returns {{ left: number, right: number, top: number, bottom: number }} */
    function wlGrownBox(rect, grow) {
        return { left: rect.left - grow, right: rect.right + grow, top: rect.top - grow, bottom: rect.bottom + grow };
    }

    /** @param {HTMLElement} body @param {HTMLElement} seat @param {string} what — the seat's hit box is real and ends left of the dots' band */
    function wlLaneSeatBox(body, seat, what) {
        const rect = seat.getBoundingClientRect();
        console.assert(rect.width > 0 && rect.height > 0, `rail lane: ${what} has a real box — a hidden seat proves nothing`);
        const box = wlGrownBox(rect, wlLaneOverhang(seat));
        const clears = wlLanePanelHost(body).getBoundingClientRect().right - box.right;
        console.assert(clears >= jumpRailKit.laneEdge(), `rail lane: ${what} clears the dots' band by ${clears}px (needs ${jumpRailKit.laneEdge()}px)`);
    }

    /** @param {{ left: number, right: number, top: number, bottom: number }} a @param {{ left: number, right: number, top: number, bottom: number }} b @returns {boolean} */
    function wlBoxesOverlap(a, b) {
        return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    }

    /** @param {HTMLElement} dot @returns {{ left: number, right: number, top: number, bottom: number }} the dot's invisible hit square */
    function wlDotHitBox(dot) {
        const centre = wlRailCentre(dot.getBoundingClientRect()), half = jumpRailKit.laneHit() / 2;
        return { left: centre.x - half, right: centre.x + half, top: centre.y - half, bottom: centre.y + half };
    }

    /** @param {HTMLElement} seat @returns {boolean} the copy seat rests display:none — a real focus on its bubble's door shows it (a short bubble has no door, so nothing shows) */
    function wlRevealCopySeat(seat) {
        const bubble = seat.parentElement;
        console.assert(bubble instanceof HTMLElement, 'rail lane: a copy seat sits inside its bubble');
        if (!(bubble instanceof HTMLElement)) throw new Error('rail lane: a copy seat sits inside its bubble');
        const door = bubble.querySelector(WL_LANE_EXPAND_SELECTOR);
        if (!(door instanceof HTMLElement) || door.hidden) return false;
        door.focus({ preventScroll: true });
        return true;
    }

    /** @param {HTMLElement} body @param {string} selector @returns {HTMLElement[]} the selector's seats, proven present in the fixture */
    function wlLaneSeats(body, selector) {
        const seats = /** @type {HTMLElement[]} */ ([...body.querySelectorAll(selector)]);
        console.assert(seats.length > 0, `rail lane: ${selector} renders in the fixture — an empty inventory proves nothing`);
        return seats;
    }

    /** @param {HTMLElement} body — every right-edge seat, proven present in the fixture and clear of the dots' band */
    function wlAssertLaneSeats(body) {
        WL_LANE_CONTROLS.forEach(selector => wlLaneSeats(body, selector).forEach(seat => wlLaneSeatBox(body, seat, selector)));
        wlAssertLaneCopySeats(body);
    }

    /** @param {HTMLElement} body — the copy seats rest display:none: focus-reveal each and prove the same clearance while it shows */
    function wlAssertLaneCopySeats(body) {
        let shown = 0;
        wlLaneSeats(body, WL_LANE_COPY_SELECTOR).forEach(seat => {
            if (!wlRevealCopySeat(seat) || getComputedStyle(seat).display === 'none') return;
            shown += 1;
            wlLaneSeatBox(body, seat, WL_LANE_COPY_SELECTOR);
        });
        console.assert(shown > 0, 'rail lane: a copy seat shows under focus — a seat nobody can reach proves nothing');
    }

    /** @param {HTMLElement} body @returns {{ left: number, right: number, top: number, bottom: number }[]} the painted seats' hit boxes (a hidden seat has none) */
    function wlLaneSeatBoxes(body) {
        const seats = /** @type {HTMLElement[]} */ ([...body.querySelectorAll(WL_LANE_CONTROLS.join(','))]);
        return seats.filter(seat => seat.getBoundingClientRect().width > 0).map(seat => wlGrownBox(seat.getBoundingClientRect(), wlLaneOverhang(seat)));
    }

    /** @param {HTMLElement} body — the reverse test: no dot's hit square reaches a seat, so no dot's centre falls inside one */
    function wlAssertLaneDotsClear(body) {
        const boxes = wlLaneSeatBoxes(body), dots = wlRailDots(wlRequireRail(body)).map(wlDotHitBox);
        console.assert(boxes.length > 0 && dots.length > 0, 'rail lane: the seats and the dots are both painted');
        boxes.forEach(box => console.assert(!dots.some(dot => wlBoxesOverlap(dot, box)), 'rail lane: no dot\'s hit square reaches a seat'));
    }

    function checkJumpRailLane() {
        if (!OpenLoopBubble.layoutWorks()) { console.log('OK: jump rail lane (skipped — no layout engine)'); return; }
        withWlRail(wlLaneRows(), body => wlAssertLane(body));
        console.log('OK: jump rail lane — the thread body clears the dots');
    }

    /** @param {HTMLElement} body */
    function wlAssertLane(body) {
        wlStillLanePose();
        wlAssertLaneWorn(body);
        console.assert(Math.abs(wlPaintedLaneEdge(body) - jumpRailKit.laneEdge()) <= RAIL_TEST_RECT_TOLERANCE_PX, 'rail lane: the dots\' hit band ends where the kit says it does');
        wlAssertLaneDroppedInSqueeze(body);
        withWlRail([wlRailRow(RAIL_TEST_ROOT_RUN_ID, 1, 'Only question')], one => wlAssertLaneWorn(one));
    }

    /** @param {HTMLElement} body — the pose flip: the shell keeps its class and the sheet drops the lane in the same repaint that renders the squeezed rows */
    function wlAssertLaneDroppedInSqueeze(body) {
        toggleSqueezeMode();
        try {
            console.assert(body.classList.contains(WL_LANE_CLASS), 'rail lane: squeeze keeps the shell class — the sheet owns the collapse');
            console.assert(wlLanePadRight(body) === WL_PLAIN_PAD_PX, 'rail lane: squeeze gives the dense pose its width back');
        } finally { OpenLoopSqueeze.exit(); }
        wlAssertLaneWorn(body);
    }

    function checkJumpRailControls() {
        if (!OpenLoopBubble.layoutWorks()) { console.log('OK: jump rail controls (skipped — no layout engine)'); return; }
        withWlRail(wlLaneRows(), body => { wlStillLanePose(); wlAssertLaneSeats(body); wlAssertLaneDotsClear(body); });
        console.log('OK: jump rail controls — every right-edge seat clears the dots');
    }

    /** @param {HTMLElement} bin — one click: the destructive gesture arms, it never jumps; then blur so the next check starts clean */
    function wlAssertBinArms(bin) {
        bin.click();
        console.assert(bin.classList.contains('armed') && bin.getAttribute('aria-label') === seats.COPY.turnDel.armed, 'rail bin tap: the tap arms the two-step confirm');
        bin.focus({ preventScroll: true });
        bin.blur();
        console.assert(!bin.classList.contains('armed') && bin.getAttribute('aria-label') === seats.COPY.turnDel.rest, 'rail bin tap: blur disarms — the next check starts clean');
    }

    /** @param {HTMLElement} body */
    function wlAssertBinTapsOnce(body) {
        wlStillLanePose();
        wlLaneSeats(body, WL_FIRST_ROW_BIN_SELECTOR).forEach(bin => {
            wlLaneSeatBox(body, bin, 'the first row\'s bin');
            wlAssertBinArms(bin);
        });
    }

    function checkJumpRailBinTap() {
        if (!OpenLoopBubble.layoutWorks()) { console.log('OK: jump rail bin tap (skipped — no layout engine)'); return; }
        withWlRail(wlLaneRows(), wlAssertBinTapsOnce);
        console.log('OK: jump rail bin tap — the bin arms and the thread does not jump');
    }

    // The audit band grammar, pinned on both pages (the audit trio renders character-identical) — an empty audit string is neutral: "not audited" is not "audited clean".
    function checkAuditBand() {
        const clean = { audit: null, audit_status: null };
        console.assert(auditBand(clean) === null, 'auditBand: no audit → nothing renders');
        console.assert(auditTitleHtml(clean) === '' && auditSection(clean) === '',
            'auditBand: neutral renders neither title word nor bubble');
        console.assert(auditBand({ audit: '   ' }) === null, 'auditBand: whitespace-only audit is neutral');
        const busy = { audit: null, audit_status: 'analyzing' };
        console.assert(auditBand(busy) === 'busy', 'auditBand: the marker reads busy');
        console.assert(auditTitleHtml(busy).includes('audit busy') && auditTitleHtml(busy).includes('ANALYZING…') && auditSection(busy) === '',
            'auditBand: busy renders the ANALYZING title word only — no bubble');
        const ok = { audit: 'All clear' };
        console.assert(ok.audit.length < 100 && auditBand(ok) === 'ok',
            'auditBand: the mandated clean line stays under 100 chars');
        console.assert(auditTitleHtml(ok).includes('audit ok') && auditTitleHtml(ok).includes('ANALYZED: OK'),
            'auditBand: clean → the ANALYZED: OK title word, the verdict text never shown as content');
        console.assert(auditSection(ok) === '', 'auditBand: clean renders no analysis bubble');
        const warn = { audit: 'beyond scope: '.repeat(8) }; // 13 × 8 = 104 chars
        console.assert(auditBand(warn) === 'warn', 'auditBand: 100–200 chars → warn');
        console.assert(auditTitleHtml(warn).includes('audit warn') && auditTitleHtml(warn).includes('ISSUE FOUND') && auditSection(warn).includes('ANALYSIS'),
            'auditBand: warn → the issue title word plus the analysis bubble');
        const bad = { audit: 'x'.repeat(201) };
        console.assert(auditBand(bad) === 'bad', 'auditBand: over 200 chars → bad');
        console.assert(auditTitleHtml(bad).includes('audit bad') && auditSection(bad).includes('ANALYSIS'),
            'auditBand: bad → the red issue title word plus the bubble');
        const row = threadEntryHtml({ id: 'r1', root_run_id: 'r1', status: 'success', took: 1, created_at: 1, prompt: 'p', output: 'o', summary: 's', ...warn }, []);
        console.assert(row.indexOf('wl-bubble summary') < row.indexOf('audit-section'),
            'auditBand: the analysis bubble rides after the summary (the ISSUE FOUND title moved into the head row)');
        console.log('OK: audit band grammar');
    }

    function blocksReplyFixture(over) {
        return { id: 'r1', root_run_id: 'r1', status: 'success', took: 1, created_at: 1, prompt: 'p', output: 'raw reply', summary: 'the summary', audit: 'All clear', script_blocks: [{ type: 'text', contents: 'x' }], ...over };
    }

    function checkBlocksOnlyRowPose() {
        const blocksOnly = threadEntryHtml(blocksReplyFixture({}), []);
        console.assert(!blocksOnly.includes('run-summary-section') && !blocksOnly.includes('audit-section') && !blocksOnly.includes('wl-bubble summary') && !blocksOnly.includes('wl-bubble output'),
            'blocksOnlyRow: a turn with blocks folds its raw reply, summary and analysis away');
        console.assert(blocksOnly.includes('<button class="reply-door" type="button" data-run-id="r1" aria-expanded="false">Expand</button>'), 'blocksOnlyRow: the door is the one-way grammar');
        console.assert(blocksOnly.indexOf('wl-bubble input') < blocksOnly.indexOf('reply-door') && blocksOnly.indexOf('reply-door') < blocksOnly.indexOf('blocks-section'),
            'blocksOnlyRow: prompt, then the door, then the blocks — the door sits where the drafts will appear');
        console.assert(!blocksOnly.includes('>BLOCKS<'), 'blocksOnlyRow: no heading over the blocks — the door is the only thing between the prompt and them');
        console.assert(!blocksOnly.includes('detail-section-label check'), 'blocksOnlyRow: the meta line carries no verdict chip — nothing checked this row');
        console.assert(blocksOnly.includes('data-free-lines="20"') && blocksOnly.includes('data-clamp-lines="5"') && !blocksOnly.includes('data-free-lines="10"'),
            'blocksOnlyRow: the blocks are the whole answer — free to 20 painted lines, folded to 5, never the ordinary 10');
        checkBlocksOnlyStaysFull();
        console.assert(!threadEntryHtml(blocksReplyFixture({ output: null, summary: null }), []).includes('reply-door'), 'blocksOnlyRow: nothing to reveal → no door onto an empty room');
        console.assert(!threadEntryHtml(blocksReplyFixture({ output: null, summary: null }), []).includes('>BLOCKS<'),
            'blocksOnlyRow: no door, no heading — the blocks-only pose never names the section');
        const squeezed = OpenLoopSqueeze.entryHtml(blocksReplyFixture({}), [blocksReplyFixture({})]);
        console.assert(!squeezed.includes('reply-door'), 'blocksOnlyRow: squeeze mode shows no door');
        withWlRail([blocksReplyFixture({ id: RAIL_TEST_ROOT_RUN_ID, root_run_id: RAIL_TEST_ROOT_RUN_ID })], checkBlocksOnlyRowOpen);
        console.log('OK: blocks-only row pose (blocks alone + Expand, whatever the audit says · no blocks / a failed or running row stay full · the door opens once)');
    }

    function checkBlocksOnlyStaysFull() {
        const full = [{ script_blocks: [] }, { script_blocks: undefined }, { script_blocks: null }, { script_blocks: 'not a list' }];
        for (const over of full) {
            const html = threadEntryHtml(blocksReplyFixture(over), []);
            console.assert(html.includes('run-summary-section') && html.includes('wl-bubble output') && !html.includes('reply-door'),
                `blocksOnlyRow: ${JSON.stringify(over)} keeps the full pose — no door`);
            console.assert(!html.includes('data-free-lines="10"'), `blocksOnlyRow: ${JSON.stringify(over)} — no cell of a full-pose row folds at the drafts\u2019 ordinary 10`);
        }
        console.assert(threadEntryHtml(blocksReplyFixture({ status: 'failed' }), []).includes('data-free-lines="20"'),
            'blocksOnlyRow: a full-pose row still reads its blocks at 20/5 — the pair belongs to the block, not to the pose');
        for (const status of ['failed', 'progress']) {
            const html = threadEntryHtml(blocksReplyFixture({ status }), []);
            console.assert(html.includes('wl-bubble output') && !html.includes('reply-door'), `blocksOnlyRow: a ${status} row never folds — no door`);
        }
        console.assert(threadEntryHtml(blocksReplyFixture({ status: 'failed' }), []).includes('>ERROR<'), 'blocksOnlyRow: a failed row keeps its ERROR label');
        console.assert(threadEntryHtml(blocksReplyFixture({ status: 'failed' }), []).includes('>BLOCKS<'),
            'blocksOnlyRow: a full-pose row names its section — BLOCKS rides above the blocks');
        checkBlocksOnlyIgnoresAudit();
    }
    // The predicate never reads the audit: every settled turn with a batch folds, whatever the audit says.
    function checkBlocksOnlyIgnoresAudit() {
        for (const over of [{ audit: 'All clear' }, { audit: 'x'.repeat(150) }, { audit: 'x'.repeat(201) }, { audit: null, audit_status: 'analyzing' }, { audit: null }]) {
            console.assert(isBlocksOnlyReply(blocksReplyFixture(over)), `isBlocksOnlyReply: ${JSON.stringify(over)} — a settled turn with a batch folds`);
        }
        console.assert(!isBlocksOnlyReply(blocksReplyFixture({ status: 'failed' })) && !isBlocksOnlyReply(blocksReplyFixture({ status: 'progress' })) && !isBlocksOnlyReply(blocksReplyFixture({ script_blocks: [] })),
            'isBlocksOnlyReply: no answer to fold — a failed or running row, or a row without blocks, stays full');
        const finding = threadEntryHtml(blocksReplyFixture({ audit: 'x'.repeat(150) }), []);
        console.assert(finding.includes('reply-door') && !finding.includes('audit-section') && !finding.includes('ANALYSIS: ISSUE FOUND'),
            'blocksOnlyRow: an audit finding folds with the rest — the audit is advice about the answer, never a reason to unfold it');
        openedReplies.add('r1');
        console.assert(threadEntryHtml(blocksReplyFixture({ audit: 'x'.repeat(150) }), []).includes('ANALYSIS: ISSUE FOUND'),
            'blocksOnlyRow: the analysis cell rides behind the door and shows on Expand');
        openedReplies.delete('r1');
    }

    /** @param {HTMLElement} body */
    function checkBlocksOnlyRowOpen(body) {
        body.querySelector('.reply-door').click();
        const open = body.querySelector('.run-log').innerHTML;
        console.assert(openedReplies.has(RAIL_TEST_ROOT_RUN_ID) && open.includes('wl-bubble output') && open.includes('wl-bubble summary') && !open.includes('reply-door'),
            'blocksOnlyRow: opening restores the drafts, consumes the door and lives in page memory');
        console.assert(open.indexOf('wl-bubble input') < open.indexOf('wl-bubble output') && open.indexOf('wl-bubble output') < open.indexOf('run-summary-section') && open.indexOf('run-summary-section') < open.indexOf('blocks-section'),
            'blocksOnlyRow: the open pose is the full pose — raw reply → summary → analysis, between the prompt and the blocks');
        console.assert(open.includes('>BLOCKS<') && open.indexOf('run-summary-section') < open.indexOf('>BLOCKS<') && open.indexOf('>BLOCKS<') < open.indexOf('wl-bubble text'),
            'blocksOnlyRow: the expanded pose names the section — BLOCKS rides above the blocks, under the drafts');
        console.assert(open.includes('data-free-lines="20"') && open.includes('data-clamp-lines="5"') && !open.includes('data-free-lines="10"'),
            'blocksOnlyRow: the open pose is the full pose — its blocks stay at 20/5, the one block pair');
        console.assert(document.activeElement === body.querySelector('.wl-bubble.output .wl-bubble-text'), 'blocksOnlyRow: focus rides into the first revealed bubble, never to <body>');
        renderThreadMessages();
        console.assert(body.querySelector('.run-log').innerHTML.includes('wl-bubble summary') && !body.querySelector('.reply-door'), 'blocksOnlyRow: an opened row survives a repaint — the door never relocks');
        openedReplies.delete(RAIL_TEST_ROOT_RUN_ID);
    }

    // The thread's fold hierarchy, pinned on both pages — result 2, summary 5 (or 1 with blocks, once expanded), no RESULT/SUMMARY headings.
    function checkThreadFoldDepths() {
        const html = threadEntryHtml({ id: 'r1', root_run_id: 'r1', status: 'success', took: 1, created_at: 1, prompt: 'p', output: 'o', summary: 's' }, []);
        console.assert(html.includes('data-free-lines="2"'), 'foldDepths: the raw result folds at two lines');
        console.assert(html.includes('data-free-lines="5"'), 'foldDepths: the summary folds at five lines');
        console.assert(!html.includes('>RESULT<') && !html.includes('>SUMMARY<'),
            'foldDepths: the chat cells carry no answer headings');
        const emptyBlocks = threadEntryHtml({ id: 'r1', root_run_id: 'r1', status: 'success', took: 1, created_at: 1, prompt: 'p', output: 'o', summary: 's', script_blocks: [] }, []);
        console.assert(emptyBlocks.includes('data-free-lines="5"'), 'foldDepths: an empty block list keeps the summary at five lines');
        const withBlocks = { id: 'r1', root_run_id: 'r1', status: 'success', took: 1, created_at: 1, prompt: 'p', output: 'o', summary: 's', script_blocks: [{ type: 'text', contents: 'x' }] };
        const collapsed = threadEntryHtml(withBlocks, []);
        console.assert(!collapsed.includes('wl-bubble summary') && collapsed.includes('reply-door'), 'foldDepths: a turn with blocks shows them alone — its summary waits behind the door');
        openedReplies.add('r1');
        const expanded = threadEntryHtml(withBlocks, []);
        openedReplies.delete('r1');
        console.assert(expanded.includes('data-free-lines="1"') && !expanded.includes('data-free-lines="5"'),
            'foldDepths: once expanded, parsed blocks minimise the summary to one line');
        console.assert(expanded.includes('summary-edit-btn'), 'foldDepths: blocks minimise the summary, never its Edit');
        console.log('OK: thread fold depths (result 2 · summary 5, or 1 with blocks · no headings)');
    }

    function checkThreadSlopProse() {
        const SLOP_PROSE_SEATS_PER_TURN = 2;
        const audit = 'beyond scope: '.repeat(8);
        console.assert(audit.length > AUDIT_WARN_CHARS && audit.length <= AUDIT_BAD_CHARS, 'slopProse: fixture audit must land in the warn band');
        const html = threadEntryHtml({ id: 'r1', root_run_id: 'r1', status: 'success', took: 1, created_at: 1, prompt: 'p', output: 'o', summary: 's', audit }, []);
        console.assert(html.split('slop-prose').length - 1 === SLOP_PROSE_SEATS_PER_TURN,
            'slopProse: exactly the summary and the analysis wear it (prompt + result stay Inter)');
        const log = renderDetailBubbles({ success: true, msg: { parents: [], input: 'in', output: 'out' } });
        console.assert(!log.includes('slop-prose'), 'slopProse: the raw-log detail view stays Inter');
        const row = { id: 'r1', root_run_id: 'r1', status: 'success', took: 1, created_at: 1, prompt: 'p', output: 'o', summary: 's' };
        console.assert(!OpenLoopSqueeze.entryHtml(row, [row]).includes('slop-prose'), 'slopProse: the squeeze pose stays Inter');
        console.log('OK: thread Slop Sans (summary + analysis only)');
    }

    // pins the consumption + handoff — the fold half needs a layout engine (jsdom skips, doesn't fake)
    function checkDeepLinkBeacon() {
        const inner = document.getElementById('detail-panel-inner');
        const savedRows = threadRows;
        inner.innerHTML = threadShellHtml();
        threadRows = [{ id: 'r1', created_at: 1, status: 'success', took: 1, prompt: 'p', output: 'o', summary: 's' }];
        renderThreadMessages();
        pendingThreadFocus = 'r1';
        const row = inner.querySelector('.run-log[data-run-id="r1"]');
        let centered = 0;
        row.scrollIntoView = () => { centered++; };
        focusPendingThreadRun();
        console.assert(pendingThreadFocus === null, 'deepLink: consumed on first sight');
        console.assert(row.classList.contains('beacon'), 'deepLink: the arriving row rings');
        if (!OpenLoopBubble.layoutWorks()) {
            console.log('deepLink: center check skipped — no layout engine (jsdom)');
        } else {
            const spacer = document.createElement('div');
            spacer.style.height = '4000px';
            row.parentElement.insertBefore(spacer, row); // the row sinks below the fold (rows nest in #thread-messages)
            pendingThreadFocus = 'r1';
            focusPendingThreadRun();
            console.assert(centered === 1, 'deepLink: an off-view row centers itself — once');
            spacer.remove();
        }
        threadRows = savedRows;
        closeDetailPanel();
        console.log('OK: deep-link beacon');
    }

    // ── The dock (pinned panel footer) — mirrors graph.js's footer checks ───
    // Same triad contract: header → scroll body (the only scroller) → dock.
    // Renders the shell hermetically (no network), then proves structure,
    // immovability under body scroll, fade suppression and the composer cap.
    // The footer needs a non-empty threadRows or threadFooterHtml takes the
    // seed branch instead of the composer (same setup as checkThreadEditFields).
    function checkDockStructure() {
        const inner = document.getElementById('detail-panel-inner');
        inner.innerHTML = threadShellHtml();
        const savedRows = threadRows;
        threadRows = [{ id: 'r1', created_at: 1, status: 'success', summary: 's' }];
        document.getElementById('thread-footer').innerHTML = threadFooterHtml(threadTip());
        threadRows = savedRows;
        const footer = inner.querySelector('.detail-panel-footer');
        const body = inner.querySelector('.detail-panel-body');
        console.assert(footer, 'dock: the shell renders the footer');
        console.assert(footer.parentElement === inner, 'dock: direct child of #detail-panel-inner');
        console.assert(footer.previousElementSibling === body, 'dock: flex sibling AFTER the scroll body');
        const text = document.getElementById('thread-followup-text');
        console.assert(text && text.closest('.detail-panel-footer') === footer, 'dock: the composer lives in the dock');
        const spacer = document.createElement('div');
        spacer.style.flex = '0 0 4000px'; // flex-shrink would collapse a bare height — the body must actually overflow
        body.appendChild(spacer); // guarantee the body CAN scroll — else immovability is vacuous
        const top = footer.getBoundingClientRect().top;
        body.scrollTop = 60;
        console.assert(body.scrollTop === 60, 'dock: precondition — the body actually scrolled');
        console.assert(Math.abs(footer.getBoundingClientRect().top - top) < 0.5, 'dock: footer top invariant under body scroll');
        body.scrollTop = 0;
        spacer.remove();
        // Strict in every browser; engines without pseudo-element computed
        // styles (jsdom in the offline harness) return the ELEMENT's style —
        // probe with a sentinel and skip the fade assert rather than fake it.
        console.assert(!pseudoStylesWork() || getComputedStyle(body, '::after').display === 'none',
            'dock: bottom fade suppressed while the dock exists');
        const cap = parseFloat(getComputedStyle(text).maxHeight);
        console.assert(cap > 0 && cap <= window.innerHeight * 0.45, 'dock: composer max-height ≤ 45% of the viewport');
        closeDetailPanel();
        console.log('OK: dock structure, immovable, fade suppressed, composer capped');
    }

    // ── Boot ──────────────────────────────────────────────────────────────────
    document.addEventListener('DOMContentLoaded', init);
})();
