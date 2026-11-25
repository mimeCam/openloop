(function () {
    'use strict';

    const ISOLATED_RUN = false;
    const GRAPH_PREFIX = 'run';
    const THREAD_PREFIX = 'thread';
    const SHARED_FOOTER_ID = 'thread-footer';
    const COMPOSER_ROWS = 3;
    const KIT_ATOM_COUNT = 4;
    const HINT_PREVIEW_CHARS = 24;
    const STATUS = Object.freeze({
        PROGRESS: 'progress',
        SUMMARIZING: 'summarizing',
        FAILED: 'failed',
        SUCCESS: 'success',
        ANSWERED: 'answered',
    });
    /** @type {ReadonlyArray<string>} */
    const RUN_LOG_STATUSES = Object.freeze(Object.values(STATUS));
    /** @type {ReadonlyArray<string>} */
    const READY_STATUSES = Object.freeze([STATUS.SUCCESS, STATUS.ANSWERED]);
    const POSE_KEY = Object.freeze({ SEEDING: 'seeding', EMPTY: 'empty' });
    const FOOTER_STATE_FIELDS = Object.freeze(['tip', 'busy', 'seed', 'seedInFlight']);

    /** @typedef {{ KIT: typeof KIT, COPY: typeof COPY, panelCloseHtml: typeof panelCloseHtml, threadCloseHtml: typeof threadCloseHtml,
     * composerHtml: typeof composerHtml, hintHtml: typeof hintHtml, failedHtml: typeof failedHtml, seedHtml: typeof seedHtml,
     * footerPose: typeof footerPose, summaryEditHtml: typeof summaryEditHtml, summaryUpdateHtml: typeof summaryUpdateHtml,
     * turnDelHtml: typeof turnDelHtml, dockHtml: typeof dockHtml, trashIcon: typeof trashIcon, runSanityChecks: typeof runSanityChecks }} SeatsGlobal */

    const KIT = Object.freeze({
        SM: 'data-size="sm"',
        ACCENT_SM: 'data-tone="accent" data-size="sm"',
        ROUND_26: 'data-size="xs" data-diameter="26"',
        ACCENT_ROUND_36: 'data-tone="accent" data-diameter="36"',
    });

    const COPY = Object.freeze({
        closePanel: 'Close panel',
        closeGlyph: '✕',
        closeLabel: 'close',
        edit: 'Edit',
        add: 'Add',
        update: 'Update',
        retry: 'Retry',
        seed: 'Seed original answer',
        send: 'Send follow-up (⌘↵)',
        sendKeys: 'Meta+Enter Control+Enter',
        hintSeed: 'Seed the original answer to start the follow-up thread.',
        hint: Object.freeze({
            progress: 'Run in progress — the panel refreshes while it works.',
            summarizing: 'Summarizing the answer…',
            failed: 'This run failed — restart it to try again.',
            noSummary: 'Write a summary above to continue this conversation.',
        }),
        turnDel: Object.freeze({
            rest: 'Delete this turn. Follow-ups move up to this run’s parent — nothing else changes.',
            armed: 'Confirm — delete this turn',
            busy: 'This turn is running — deletion unlocks when it finishes.',
        }),
    });

    const PUBLIC_SEATS = Object.freeze(['COPY', 'KIT', 'composerHtml', 'dockHtml', 'failedHtml', 'footerPose', 'hintHtml', 'panelCloseHtml',
        'runSanityChecks', 'seedHtml', 'summaryEditHtml', 'summaryUpdateHtml', 'threadCloseHtml', 'trashIcon', 'turnDelHtml']);

    const SANITY_CHECKS = [checkVocabulary, checkExportSurface, checkCloseSeats, checkComposer, checkTurnDelete,
        checkDockSeats, checkFooterPoses, checkSummarySeats, checkDockHints, checkDockWrapper];

    const w = /** @type {Window & { OpenLoopSeats: SeatsGlobal }} */ (/** @type {unknown} */ (window));

    function ok(/** @type {boolean} */ cond, /** @type {string} */ msg) { console.assert(cond, `seats: ${msg}`); }

    function assertString(/** @type {*} */ value, /** @type {string} */ what) {
        ok(typeof value === 'string', `${what} is a string, read "${value}"`);
    }

    function assertId(/** @type {*} */ value, /** @type {string} */ what) {
        ok(typeof value === 'string' && value !== '', `${what} is a spelled string, read "${value}"`);
    }

    function assertFlag(/** @type {*} */ value, /** @type {string} */ what) {
        ok(typeof value === 'boolean', `${what} is a boolean, read "${value}"`);
    }

    function esc(/** @type {string} */ text) {
        const escape = /** @type {Window & { esc: (text: string) => string } } */ (/** @type {unknown} */ (window)).esc;
        ok(typeof escape === 'function', 'esc: esc.js loads before this file — one canonical speller');
        return escape(text);
    }

    function suggestHint() {
        const hint = /** @type {Window & { OpenLoopSuggest: { HINT: string } }} */ (/** @type {unknown} */ (window)).OpenLoopSuggest.HINT;
        assertString(hint, 'suggest: the hint sentence — suggest.js loads before this file');
        return hint;
    }

    function sendIcon() {
        return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
    }

    function trashIcon() {
        return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
    }

    function panelCloseHtml() {
        return `<button class="btn round detail-panel-close" ${KIT.ROUND_26} title="${COPY.closePanel}" aria-label="${COPY.closePanel}">${COPY.closeGlyph}</button>`;
    }

    function threadCloseHtml() {
        return `<button class="btn detail-panel-close" ${KIT.SM} title="${COPY.closePanel}" aria-label="${COPY.closePanel}">${COPY.closeGlyph}<span class="header-btn-label">${COPY.closeLabel}</span></button>`;
    }

    // the composer capsule: field + send circle in one row — the 40vh cap bounds it
    function composerHtml(/** @type {string} */ prefix) {
        assertId(prefix, 'composer: the page prefix');
        return `<div class="mcp-hint suggest-hint">${esc(suggestHint())}</div>
            <div class="run-composer field-capsule">
            <textarea id="${prefix}-followup-text" rows="${COMPOSER_ROWS}" aria-label="Continue conversation" placeholder="Continue this conversation…" autocomplete="off" spellcheck="false"></textarea>
            <button class="btn round composer-send" ${KIT.ACCENT_ROUND_36} id="${prefix}-followup-send" aria-label="${COPY.send}" title="${COPY.send}" aria-keyshortcuts="${COPY.sendKeys}" disabled>${sendIcon()}</button>
            </div>`;
    }

    function poseHtml(/** @type {string} */ text, /** @type {string} */ action) {
        assertString(text, 'pose: the sentence');
        assertString(action, 'pose: the action — a lost seat must fail loud, never a hint with no door');
        return `<div class="run-followup-hint">${esc(text)}${action}</div>`;
    }

    function hintHtml(/** @type {string} */ text) {
        return poseHtml(text, '');
    }

    function failedHtml(/** @type {string} */ prefix) {
        assertId(prefix, 'failed: the page prefix');
        return poseHtml(COPY.hint.failed, retryHtml(prefix));
    }

    function seedHtml(/** @type {string} */ prefix) {
        assertId(prefix, 'seed: the page prefix');
        return poseHtml(COPY.hintSeed, seedBtnHtml(prefix));
    }

    function retryHtml(/** @type {string} */ prefix) {
        assertId(prefix, 'retry: the page prefix');
        return `<button class="btn regen-submit run-retry" ${KIT.ACCENT_SM} id="${prefix}-retry-btn">${COPY.retry}</button>`;
    }

    function seedBtnHtml(/** @type {string} */ prefix) {
        assertId(prefix, 'seedBtn: the page prefix');
        return `<button class="btn regen-submit run-seed" ${KIT.ACCENT_SM} id="${prefix}-seed-btn">${COPY.seed}</button>`;
    }

    function summaryEditHtml(/** @type {string} */ runId, /** @type {boolean} */ hasSummary) {
        assertId(runId, 'summaryEdit: the run id');
        assertFlag(hasSummary, 'summaryEdit: hasSummary');
        return `<button class="btn summary-edit-btn" ${KIT.SM} data-run-id="${esc(runId)}">${hasSummary ? COPY.edit : COPY.add}</button>`;
    }

    function summaryUpdateHtml(/** @type {string} */ prefix) {
        assertId(prefix, 'summaryUpdate: the page prefix');
        return `<button class="btn regen-submit" ${KIT.ACCENT_SM} id="${prefix}-summary-update" disabled>${COPY.update}</button>`;
    }

    function turnDelHtml(/** @type {string} */ runId, /** @type {string} */ title, /** @type {boolean} */ busy) {
        assertId(runId, 'turnDel: the run id');
        assertString(title, 'turnDel: the sentence');
        assertFlag(busy, 'turnDel: busy');
        return `<button class="btn run-del-btn" data-tone="danger" data-size="xs" data-run-id="${esc(runId)}"${busy ? ' disabled' : ''}
            aria-label="${esc(title)}" title="${esc(title)}">${trashIcon()}</button>`;
    }

    function dockHtml(/** @type {string} */ inner) {
        assertString(inner, 'dock: the inner markup');
        return `<div class="detail-panel-footer" role="region" aria-label="Follow-up composer"><div class="detail-panel-accent"></div><div id="${SHARED_FOOTER_ID}" aria-live="polite">${inner}</div></div>`;
    }

    /** @typedef {{ id: string, status: string, summary?: string | null }} TipRow */
    /** @typedef {{ tip?: TipRow | null, busy?: string | null, seed?: boolean, seedInFlight?: boolean }} FooterState */
    /** @typedef {{ key: string, html: string }} FooterPose */
    /** @typedef {{ when: (s: FooterState) => boolean, key: (s: FooterState) => string, html: (prefix: string, s: FooterState) => string }} PoseRow */

    // footer variants mirror both pages: empty → seed, working → wait, failed → retry, summary-less → hint, ready → composer
    /** @type {ReadonlyArray<PoseRow>} */
    const FOOTER_POSES = Object.freeze([
        { when: s => s.seedInFlight === true, key: () => POSE_KEY.SEEDING, html: () => hintHtml(COPY.hint.summarizing) },
        { when: s => !s.tip && s.seed === true, key: () => POSE_KEY.EMPTY, html: prefix => seedHtml(prefix) },
        { when: s => !s.tip, key: () => POSE_KEY.EMPTY, html: () => '' },
        // the squeeze is blocking and visible: no follow-up while the merge runs
        { when: s => busyIsSpoken(s), key: s => tipKey(s, true), html: (_, s) => hintHtml(/** @type {string} */ (s.busy)) },
        // the fuller sentence answers "should I reload?" where the question occurs — the terse variant spent the user's trust
        { when: s => tipStatusIs(s, STATUS.PROGRESS), key: s => tipKey(s, false), html: () => hintHtml(COPY.hint.progress) },
        { when: s => tipStatusIs(s, STATUS.SUMMARIZING), key: s => tipKey(s, false), html: () => hintHtml(COPY.hint.summarizing) },
        { when: s => tipStatusIs(s, STATUS.FAILED), key: s => tipKey(s, false), html: prefix => failedHtml(prefix) },
        { when: s => tipIsReady(s) && !tipHasSummary(s), key: s => tipKey(s, false), html: () => hintHtml(COPY.hint.noSummary) },
        { when: s => tipIsReady(s), key: s => tipKey(s, false), html: prefix => composerHtml(prefix) },
    ]);

    // the busy bit flips the footer even while the tip row itself never changes
    function tipKey(/** @type {FooterState} */ state, /** @type {boolean} */ busy) {
        const tip = tipOf(state);
        ok(typeof busy === 'boolean', 'tipKey: the busy bit is a boolean — the grammar has exactly two states');
        return `${tip.id}:${tip.status}:${flagBit(Boolean(tip.summary))}:${flagBit(busy)}`;
    }

    function tipOf(/** @type {FooterState} */ state) {
        ok(state.tip != null, 'tipKey: only a tip-matched pose asks for a key');
        return /** @type {TipRow} */ (state.tip);
    }

    function flagBit(/** @type {boolean} */ flag) {
        return flag ? 1 : 0;
    }

    function tipStatusIs(/** @type {FooterState} */ state, /** @type {string} */ status) {
        ok(RUN_LOG_STATUSES.includes(status), `tipStatusIs: "${status}" is a spoken status — a typo would match nothing`);
        return state.tip != null && state.tip.status === status;
    }

    function tipIsReady(/** @type {FooterState} */ state) {
        return state.tip != null && READY_STATUSES.includes(state.tip.status);
    }

    function tipHasSummary(/** @type {FooterState} */ state) {
        return state.tip != null && Boolean(state.tip.summary);
    }

    function busyIsSpoken(/** @type {FooterState} */ state) {
        return typeof state.busy === 'string' && state.busy !== '';
    }

    /** @returns {FooterPose} */
    function footerPose(/** @type {string} */ prefix, /** @type {FooterState} */ state) {
        assertId(prefix, 'footerPose: the page prefix');
        const s = footerState(state);
        const row = poseRowFor(s);
        const pose = { key: row.key(s), html: row.html(prefix, s) };
        assertString(pose.key, 'footerPose: the key is a string — the poll compares it');
        assertString(pose.html, 'footerPose: the html is a string — the page paints it');
        return pose;
    }

    /** @returns {PoseRow} */
    function poseRowFor(/** @type {FooterState} */ s) {
        assertKnownStatus(s.tip);
        const row = FOOTER_POSES.find(pose => pose.when(s));
        const subject = describeState(s);
        ok(row != null, `footerPose: a pose claims ${subject} — the ladder is exhaustive`);
        if (!row) throw new Error(`seats.footerPose: no dock pose for ${subject} — spell it in the ladder`);
        return row;
    }

    function describeState(/** @type {FooterState} */ s) {
        return s.tip ? `status "${s.tip.status}"` : 'a tipless state';
    }

    function footerState(/** @type {*} */ state) {
        ok(state != null && typeof state === 'object', 'footerPose: the state is an object — a page passes its facts, never a bare call');
        const s = /** @type {FooterState} */ (state);
        ok(Object.keys(s).every(field => FOOTER_STATE_FIELDS.includes(field)),
            `footerPose: the state carries only ${FOOTER_STATE_FIELDS.join(', ')} — read "${Object.keys(s).join(', ')}"`);
        ok(s.tip == null || typeof s.tip === 'object', 'footerPose: tip is a run row or null');
        ok(s.tip == null || typeof s.tip.id === 'string', 'footerPose: tip is a run row with an id, or null');
        ok(s.tip == null || typeof s.tip.status === 'string', 'footerPose: tip is a run row with a status, or null');
        ok(s.tip == null || s.tip.summary == null || typeof s.tip.summary === 'string', 'footerPose: tip.summary is a sentence, or null');
        ok(s.busy == null || (typeof s.busy === 'string' && s.busy !== ''),
            'footerPose: busy is a non-empty sentence or nothing — the kit never looks the squeeze copy up itself');
        ok(s.seed === undefined || typeof s.seed === 'boolean',
            'footerPose: seed is a flag or absent — absent is graph\'s empty pose, never a seed CTA');
        ok(s.seedInFlight === undefined || typeof s.seedInFlight === 'boolean',
            'footerPose: seedInFlight is a flag or absent — absent means nothing is airborne');
        return s;
    }

    function assertKnownStatus(/** @type {TipRow | null | undefined} */ tip) {
        if (tip != null && !RUN_LOG_STATUSES.includes(tip.status)) {
            throw new Error(`seats.footerPose: status "${tip.status}" is unspoken — add it to RUN_LOG_STATUSES and give it a ladder row`);
        }
    }

    const SEND_SVG = sendIcon();
    const TRASH_SVG = trashIcon();
    const SEND_SEAT = `<button class="btn round composer-send" data-tone="accent" data-diameter="36" id="run-followup-send" aria-label="Send follow-up (⌘↵)" title="Send follow-up (⌘↵)" aria-keyshortcuts="Meta+Enter Control+Enter" disabled>${SEND_SVG}</button>`;

    const GOLD = {
        panelClose: '<button class="btn round detail-panel-close" data-size="xs" data-diameter="26" title="Close panel" aria-label="Close panel">✕</button>',
        threadClose: '<button class="btn detail-panel-close" data-size="sm" title="Close panel" aria-label="Close panel">✕<span class="header-btn-label">close</span></button>',
        composer: `<div class="mcp-hint suggest-hint">Type @file to attach · #node to reuse a node’s tools</div>
            <div class="run-composer field-capsule">
            <textarea id="run-followup-text" rows="3" aria-label="Continue conversation" placeholder="Continue this conversation…" autocomplete="off" spellcheck="false"></textarea>
            ${SEND_SEAT}
            </div>`,
        turnDel: `<button class="btn run-del-btn" data-tone="danger" data-size="xs" data-run-id="r1"
            aria-label="Delete this turn. Follow-ups move up to this run’s parent — nothing else changes." title="Delete this turn. Follow-ups move up to this run’s parent — nothing else changes.">${TRASH_SVG}</button>`,
        retry: '<button class="btn regen-submit run-retry" data-tone="accent" data-size="sm" id="run-retry-btn">Retry</button>',
        seedBtn: '<button class="btn regen-submit run-seed" data-tone="accent" data-size="sm" id="thread-seed-btn">Seed original answer</button>',
        failed: '<div class="run-followup-hint">This run failed — restart it to try again.<button class="btn regen-submit run-retry" data-tone="accent" data-size="sm" id="run-retry-btn">Retry</button></div>',
        seed: '<div class="run-followup-hint">Seed the original answer to start the follow-up thread.<button class="btn regen-submit run-seed" data-tone="accent" data-size="sm" id="thread-seed-btn">Seed original answer</button></div>',
        summaryEdit: '<button class="btn summary-edit-btn" data-size="sm" data-run-id="r1">Edit</button>',
        summaryAdd: '<button class="btn summary-edit-btn" data-size="sm" data-run-id="r1">Add</button>',
        summaryUpdate: '<button class="btn regen-submit" data-tone="accent" data-size="sm" id="run-summary-update" disabled>Update</button>',
        dock: '<div class="detail-panel-footer" role="region" aria-label="Follow-up composer"><div class="detail-panel-accent"></div><div id="thread-footer" aria-live="polite"></div></div>',
    };

    const POSE_FIXTURE = Object.freeze({ runId: 'r1', summary: 's', busy: 'X', unspokenStatus: 'unheard-of' });
    const poseTip = (/** @type {string} */ status, /** @type {?string} */ summary) =>
        ({ id: POSE_FIXTURE.runId, status: status, summary: summary });
    const FOOTER_POSE_CASES = Object.freeze([
        { name: 'seeding', prefix: THREAD_PREFIX, state: { tip: null, seed: true, seedInFlight: true },
            key: POSE_KEY.SEEDING, html: hintHtml(COPY.hint.summarizing) },
        { name: 'empty + seed', prefix: THREAD_PREFIX, state: { tip: null, seed: true }, key: POSE_KEY.EMPTY, html: GOLD.seed },
        { name: 'empty, no seed', prefix: GRAPH_PREFIX, state: { tip: null }, key: POSE_KEY.EMPTY, html: '' },
        { name: 'busy', prefix: GRAPH_PREFIX, state: { tip: poseTip(STATUS.SUCCESS, POSE_FIXTURE.summary), busy: POSE_FIXTURE.busy },
            key: 'r1:success:1:1', html: hintHtml(POSE_FIXTURE.busy) },
        { name: 'progress', prefix: GRAPH_PREFIX, state: { tip: poseTip(STATUS.PROGRESS, null) },
            key: 'r1:progress:0:0', html: hintHtml(COPY.hint.progress) },
        { name: 'summarizing', prefix: GRAPH_PREFIX, state: { tip: poseTip(STATUS.SUMMARIZING, null) },
            key: 'r1:summarizing:0:0', html: hintHtml(COPY.hint.summarizing) },
        { name: 'failed', prefix: GRAPH_PREFIX, state: { tip: poseTip(STATUS.FAILED, null) }, key: 'r1:failed:0:0', html: GOLD.failed },
        { name: 'no summary', prefix: GRAPH_PREFIX, state: { tip: poseTip(STATUS.SUCCESS, null) },
            key: 'r1:success:0:0', html: hintHtml(COPY.hint.noSummary) },
        { name: 'ready', prefix: GRAPH_PREFIX, state: { tip: poseTip(STATUS.SUCCESS, POSE_FIXTURE.summary) }, key: 'r1:success:1:0', html: GOLD.composer },
        { name: 'answered', prefix: GRAPH_PREFIX, state: { tip: poseTip(STATUS.ANSWERED, POSE_FIXTURE.summary) }, key: 'r1:answered:1:0', html: GOLD.composer },
    ]);

    function checkVocabulary() {
        ok(Object.isFrozen(KIT) && Object.keys(KIT).length === KIT_ATOM_COUNT,
            'KIT is a frozen object of exactly four atoms — a fifth spelling is a new seat, add it here');
        ok(KIT.SM === 'data-size="sm"' && KIT.ACCENT_SM === 'data-tone="accent" data-size="sm"', 'kit: the two pill atoms');
        ok(KIT.ROUND_26 === 'data-size="xs" data-diameter="26"', 'kit: the panel close circle');
        ok(KIT.ACCENT_ROUND_36 === 'data-tone="accent" data-diameter="36"', 'kit: the dock send circle');
        console.log('OK: seat vocabulary (frozen KIT · 4 atoms · one spelling)');
    }

    function checkExportSurface() {
        const names = Object.keys(w.OpenLoopSeats).sort();
        const values = Object.values(w.OpenLoopSeats);
        ok(Object.isFrozen(w.OpenLoopSeats) && JSON.stringify(names) === JSON.stringify(PUBLIC_SEATS),
            'exports: frozen, and exactly the names the pages draw — a new one is spelled here, a dead one goes private');
        ok(values.every(value => typeof value === 'function' || Object.isFrozen(value)),
            'exports: every name is a pure emitter or a frozen vocabulary — the kit holds no page state, no DOM, no fetch');
        console.log(`OK: export surface (frozen · ${names.length} names · private by default)`);
    }

    function checkCloseSeats() {
        ok(panelCloseHtml() === GOLD.panelClose, 'panelClose: the Ø26 circle, byte-identical to both pages');
        ok(threadCloseHtml() === GOLD.threadClose, 'threadClose: the labelled sm pill, byte-identical to both pages');
        console.log('OK: panel close + thread close (both pages draw the same two seats)');
    }

    function checkComposer() {
        ok(composerHtml(GRAPH_PREFIX) === GOLD.composer, 'composer: hint + capsule + textarea + send, byte-identical');
        ok(composerHtml(THREAD_PREFIX) === GOLD.composer.replace(/id="run-/g, `id="${THREAD_PREFIX}-`),
            'composer: the id prefix is the ONLY parameter — nothing else in the seat knows the page');
        console.log('OK: composer + send icon (the prefix is the only parameter)');
    }

    function checkTurnDelete() {
        const busy = turnDelHtml('r1', COPY.turnDel.busy, true);
        ok(turnDelHtml('r1', COPY.turnDel.rest, false) === GOLD.turnDel, 'turnDel: the danger·xs bin at rest, byte-identical');
        ok(busy.includes(' data-run-id="r1" disabled') && busy.includes(`title="${COPY.turnDel.busy}"`),
            'turnDel: a busy turn disables the seat and teaches why');
        ok(COPY.turnDel.armed === 'Confirm — delete this turn', 'turnDel: the armed copy is pinned — the fuse needs its words');
        console.log('OK: turn delete + trash icon (rest · busy · armed copy)');
    }

    function checkDockSeats() {
        ok(retryHtml(GRAPH_PREFIX) === GOLD.retry, 'retry: the failed dock\'s one accent');
        ok(seedBtnHtml(THREAD_PREFIX) === GOLD.seedBtn, 'seed: the empty dock\'s one accent');
        ok(failedHtml(GRAPH_PREFIX) === GOLD.failed, 'failed: the pose is ONE hint line with the retry seat inside it');
        ok(seedHtml(THREAD_PREFIX) === GOLD.seed, 'seed: the pose is ONE hint line with the seed seat inside it');
        console.log('OK: retry + seed (one accent per dock pose)');
    }

    function checkFooterPoses() {
        assertPoseCases();
        assertPoseCoverage();
        assertStatusCoverage();
        assertPoseOrder();
        console.log(`OK: footer poses (${FOOTER_POSES.length} poses · key + html from one call · GOLD-pinned)`);
    }

    function assertPoseCases() {
        for (const row of FOOTER_POSE_CASES) {
            const pose = footerPose(row.prefix, row.state);
            ok(pose.key === row.key && pose.html === row.html,
                `footerPose: ${row.name} → key "${row.key}" + the frozen GOLD html (read key "${pose.key}")`);
        }
    }

    function assertPoseCoverage() {
        const hit = FOOTER_POSE_CASES.map(row => FOOTER_POSES.findIndex(pose => pose.when(row.state)));
        ok(hit.every(index => index >= 0) && new Set(hit).size === FOOTER_POSES.length,
            'footerPose: every pose row is pinned by a case and every case lands on a row — a pose that ships unpinned is a pose nobody proved');
    }

    function assertStatusCoverage() {
        for (const status of RUN_LOG_STATUSES) {
            for (const summary of /** @type {(string | null)[]} */ ([null, POSE_FIXTURE.summary])) {
                ok(FOOTER_POSES.some(row => row.when({ tip: poseTip(status, summary) })),
                    `footerPose: status "${status}" ${summary ? 'with' : 'without'} a summary lands a row — spell it in the ladder, never in a default`);
            }
        }
    }

    function assertPoseOrder() {
        const rank = (/** @type {FooterState} */ state) => FOOTER_POSES.findIndex(row => row.when(state));
        ok(rank({ tip: poseTip(STATUS.PROGRESS, null), busy: POSE_FIXTURE.busy }) < rank({ tip: poseTip(STATUS.PROGRESS, null) }),
            'footerPose: busy outranks the tip pose — a merge blocks the composer while the run works');
        ok(rank({ tip: null, seed: true, seedInFlight: true }) < rank({ tip: null, seed: true }),
            'footerPose: seeding outranks the seed CTA — no pressable door while a POST is airborne');
        ok(rank({ tip: poseTip(POSE_FIXTURE.unspokenStatus, POSE_FIXTURE.summary) }) === -1,
            'footerPose: an unspoken status lands NO row — the ladder has no default to borrow');
        assertUnspokenStatusThrows();
    }

    function assertUnspokenStatusThrows() {
        assertThrowsUnspoken({ tip: poseTip(POSE_FIXTURE.unspokenStatus, POSE_FIXTURE.summary) });
        assertThrowsUnspoken({ tip: poseTip(POSE_FIXTURE.unspokenStatus, POSE_FIXTURE.summary), busy: POSE_FIXTURE.busy });
    }

    function assertThrowsUnspoken(/** @type {FooterState} */ state) {
        let thrown = '';
        try { footerPose(GRAPH_PREFIX, state); }
        catch (e) { thrown = e instanceof Error ? e.message : String(e); }
        ok(thrown.includes(`"${POSE_FIXTURE.unspokenStatus}"`),
            `footerPose: an unspoken status throws ${state.busy ? 'even while busy' : 'at rest'} — read "${thrown}"`);
    }

    function checkSummarySeats() {
        ok(summaryEditHtml('r1', true) === GOLD.summaryEdit, 'summaryEdit: Edit on a summarised turn');
        ok(summaryEditHtml('r1', false) === GOLD.summaryAdd, 'summaryEdit: Add on a turn without one');
        ok(summaryUpdateHtml(GRAPH_PREFIX) === GOLD.summaryUpdate, 'summaryUpdate: Update is born disabled');
        console.log('OK: summary Edit/Add + Update (the 7-row canvas stays in the page)');
    }

    function checkDockHints() {
        [COPY.hint.progress, COPY.hint.summarizing, COPY.hint.failed, COPY.hint.noSummary].forEach(text =>
            ok(hintHtml(text) === `<div class="run-followup-hint">${text}</div>`,
                `hint: "${text.slice(0, HINT_PREVIEW_CHARS)}…" renders its own sentence — esc() is a no-op on copy with no markup`));
        ok(hintHtml('<b>') === '<div class="run-followup-hint">&lt;b&gt;</div>',
            'hint: the seat still escapes — a hostile sentence cannot dress up');
        console.log('OK: dock hints (four sentences · escaped, byte-identical to both pages)');
    }

    function checkDockWrapper() {
        ok(dockHtml('') === GOLD.dock, 'dock: the shelf is one string, spelled once');
        ok(dockHtml('<i>x</i>').includes(`<div id="${SHARED_FOOTER_ID}" aria-live="polite"><i>x</i></div>`),
            'dock: the live region is polite on BOTH pages — the dock rewrites itself under the poll');
        console.log('OK: dock wrapper (aria-live polite · one shared shelf)');
    }

    function runSanityChecks() {
        for (const check of SANITY_CHECKS) check();
        console.log('All seats sanity checks passed.');
    }

    w.OpenLoopSeats = Object.freeze({
        KIT, COPY,
        panelCloseHtml, threadCloseHtml, composerHtml, hintHtml, failedHtml, seedHtml, footerPose,
        summaryEditHtml, summaryUpdateHtml, turnDelHtml, dockHtml, trashIcon, runSanityChecks,
    });

    if (ISOLATED_RUN) runSanityChecks();
})();
