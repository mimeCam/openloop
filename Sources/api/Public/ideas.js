// /ideas.html — slot order is the server's (queueOrder), never re-sorted: [0] up next · [1] running · [2..n] ran earlier, newest first.
(function() {
    'use strict';

    const highlightInstance = new URLSearchParams(window.location.search).get('instance');
    const pollSeconds = 30; // instancePollSeconds in app.js
    const listEl = document.getElementById('ideasList');
    const tagEl = document.getElementById('queueTag');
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
        if (data.current !== undefined) assertCurrentSeat(data.current);
        data.ideas.forEach(assertIdeaShape);
        data.paused.forEach(assertIdeaShape);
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
        if (idea.steps < subtasksOf(idea).length) throw new Error('Server idea `steps` contradicts its subtask window.');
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

    // MARK: subtask strip — the wire's last element is the newest subtask

    // the wire omits the key when an idea has no subtasks — nil ⟺ empty (IdeaHandler.swift)
    function subtasksOf(idea) {
        const list = idea.mini_subtasks ?? [];
        if (!Array.isArray(list)) throw new Error('Server sent a malformed subtask list.');
        return list;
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

    function latestStripHtml(latest, live) {
        const skin = live ? ' idea-step-strip--executing' : '';
        const role = live ? ' role="status"' : ''; // stale cards must not announce
        return `<div class="idea-step-strip${skin}"${role}>
            <span class="idea-step-strip-label">${live ? 'Latest step' : 'Last step'}</span>
            <span class="idea-step-strip-body">“${esc(latest)}”</span>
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
        const windowTexts = subtasksOf(idea);
        const totalSteps = idea.steps; // row i is the (i+1)-newest step ever — its number counts down from here
        return windowTexts.slice().reverse().map((text, i) =>
            `<div class="idea-trail-row"><span class="idea-trail-idx">#${totalSteps - i}</span><span class="idea-trail-text">${esc(text)}</span></div>`
        ).join('') + trailCaptionHtml(windowTexts.length, totalSteps);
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
        const url = `/api/instances/${encodeURIComponent(btn.dataset.instance)}/ideas/${encodeURIComponent(btn.dataset.id)}/${btn.dataset.action}`;
        const response = await fetch(url, { method: 'POST' });
        if (!response.ok) btn.removeAttribute('disabled'); // the 30s poll repaints either way
        else refresh();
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
        paintSlot(card.querySelector('.idea-strip-slot'), stripHtml(idea, lane));
        paintSlot(card.querySelector('.idea-card-meta-left'), badgeHtml(lane) + wfChipHtml(idea) + projectChipHtml(idea));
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
        const parts = [`${data.ideas.length} queued`];
        if (data.current) parts.push('1 running'); // one idea at a time — any machine's executor claim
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
        const lanes = splitLanes(data);
        updateTag(data);
        cachePayloads(data);
        if (!lanes.head && !lanes.current && !lanes.paused.length) return renderEmptyTotal();
        if (!painted) buildSkeleton();
        paintQueue(lanes);
        paintPaused(lanes);
        painted = true;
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
            <div class="empty-hint">Ideas live in <code>/.openloop/ideas/</code></div>
            <a class="ideas-empty-btn" href="/">← Back to home page</a>
        </div>`;
    }

    function errorStateHtml(message) {
        return `<div class="ideas-error">${esc(message)}
            <div><a class="ideas-back-btn ideas-empty-btn" href="/">← Back to home page</a></div>
        </div>`;
    }

    // MARK: fetch + poll
    async function fetchQueue() {
        const response = await fetch('/api/ideas');
        if (!response.ok) {
            let reason = '';
            try { const body = await response.json(); if (body && body.reason) reason = body.reason; } catch { /* non-JSON body */ }
            throw new Error(reason || `Server responded ${response.status}`);
        }
        return response.json();
    }

    async function refresh() {
        try {
            const data = await fetchQueue();
            assertQueueShape(data);
            paint(data);
        } catch (err) {
            if (!painted) listEl.innerHTML = errorStateHtml(err.message);
            // keep the last good paint — a dead poll must not blank the page
        }
    }

    function startPolling() {
        setInterval(refresh, pollSeconds * 1000);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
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
     * so a key is never present-and-null; `steps` is the FULL subtask count, `mini_subtasks` the last ≤10.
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
     * @property {string[]} [mini_subtasks]
     */

    /** @returns {{ ideas: FixtureIdea[], paused: FixtureIdea[], current?: FixtureIdea }} */
    function sanityFixture() {
        return {
            ideas: [
                { id: 'a', text: '<img src=x onerror=alert(1)>', workflow_id: 'w', created_at: 100, instance_id: '/proj/x', state: 'idle', steps: 0 },
                { id: 'c', text: 'did c', workflow_id: 'w', created_at: 300, last_executed_at: 400, instance_id: '/proj/y', state: 'idle',
                  steps: 12, mini_subtasks: ['one', 'two', 'three'] },
                { id: 'b', text: 'did b', workflow_id: 'w', created_at: 200, last_executed_at: 500, instance_id: '/proj/y', state: 'idle', steps: 0 }
            ],
            paused: [{ id: 'p', text: 'park', workflow_id: 'w', created_at: 50, state: 'paused', instance_id: '/proj/x',
                       steps: 2, mini_subtasks: ['paused one', 'paused two'] }]
        };
    }

    function sanityRunningFixture() {
        const claimedAtMs = 1700000000000;
        const f = sanityFixture();
        f.current = { ...f.ideas[0], state: 'running', last_executed_at: claimedAtMs, steps: 3,
                      mini_subtasks: ['step one', 'step two', 'Wire the toggle'] };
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
        console.log('OK: checkWireGate');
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
        console.assert(!!strip, 'running: the latest-step strip renders');
        console.assert(strip.getAttribute('role') === 'status', 'running: the arriving sentence is announced once');
        console.assert(strip.textContent.includes('“Wire the toggle”'), 'running: the newest mini-task rides verbatim, quoted');
        console.assert(card.querySelector('.idea-card-date').textContent.startsWith('since'), 'running: the live card reads "since" (the claim time)');
        const toggle = card.querySelector('.idea-steps-toggle');
        console.assert(!!toggle && toggle.textContent.includes('2 more'), 'running: the toggle counts the steps the strip does not own');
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
        console.assert(!!toggle, 'trail: a stepped card grows a toggle');
        console.assert(toggle.textContent.includes('11 more'), "trail: the count is the full history minus the strip's one");
        console.assert(card.querySelector('.idea-trail').hidden, 'trail: collapsed until asked');
        expandedIdeas.add('c');
        paintedCard(fixture.ideas[1], 'rot');
        console.assert(!card.querySelector('.idea-trail').hidden, 'trail: unfolds in place');
        const idxs = Array.from(card.querySelectorAll('.idea-trail-idx')).map(e => e.textContent);
        console.assert(idxs.join(',') === '#12,#11,#10', `trail: newest first, numbered from the first ever — got ${idxs.join(',')}`);
        console.assert(!!card.querySelector('.idea-trail-caption'), 'trail: the capped window states its cut');
        console.assert(!paintedCard(fixture.ideas[0], 'next').querySelector('.idea-steps-toggle'), 'trail: zero steps — no dead control');
        expandedIdeas.delete('c');
        host.remove();
        console.log('OK: checkTrail');
    }

    function checkSettledLanes() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const card = paintedCard(sanityFixture().paused[0], 'paused');
        host.append(card);
        const strip = card.querySelector('.idea-step-strip');
        console.assert(!!strip && strip.textContent.includes('Last step') && strip.textContent.includes('“paused two”'),
            'settled: the newest subtask rides the strip, labeled as history');
        console.assert(!strip.hasAttribute('role') && !strip.classList.contains('idea-step-strip--executing'),
            'settled: no live-region role, no executing skin — stale cards must not announce');
        console.assert(!!card.querySelector('.idea-steps-toggle') &&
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
        const one = { ...sanityFixture().ideas[1], id: 'one', steps: 1, mini_subtasks: ['only'] };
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
        const xss = { ...sanityFixture().ideas[1], id: 'xss', steps: 2, mini_subtasks: ['<img src=x onerror=alert(1)>', 'ok'] };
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
        const grew = { ...idea, steps: 4, mini_subtasks: [...idea.mini_subtasks, 'step four'] };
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
        console.assert(!!card.querySelector('.idea-state-btn'), 'toggle: the pause/resume lever survives the trail toggle');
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
        console.log('OK: checkTagCounts');
    }

    function runSanityChecks() {
        checkWireGate();
        checkLaneSplit();
        checkCardPaint();
        checkBeaconOnCurrentEntry();
        checkRunningPaint();
        checkStateButtons();
        checkTrail();
        checkSettledLanes();
        checkSingleStepLedger();
        checkSubtaskEscaping();
        checkStillPoll();
        checkDrawerSurvivesPoll();
        checkToggleRepaint();
        checkTagCounts();
        console.log('All ideas-queue sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();

    refresh();
    startPolling();
})();
