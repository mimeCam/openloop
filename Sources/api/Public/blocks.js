(function () {
    'use strict';

    const BLOCK_SAFETY_TINTS = Object.freeze(['green', 'orange', 'red']);
    // A block is the answer, not a snippet — it reads deeper than the drafts around it (2 and 5, on the thread pages), in every pose.
    const BLOCK_FREE_LINES = 20; // painted lines or fewer → shown in full, no "show more"
    const BLOCK_CLAMP_LINES = 5;  // more than BLOCK_FREE_LINES → folded pose shows this many lines
    const BLOCK_DEPTHS = Object.freeze({ free: BLOCK_FREE_LINES, clamp: BLOCK_CLAMP_LINES });
    const BLOCK_FIRST_LINE_MAX_LENGTH = 48;
    const BLOCK_TYPE_TEXT = 'text';
    const BLOCK_TYPE_SHELL_SCRIPT = 'shell-script';
    const BLOCK_REFUSAL_SYNTAX_STATUS = 400;
    const BLOCK_REFUSAL_NOT_FOUND_STATUS = 404;
    const BLOCK_REFUSAL_ALREADY_RUNNING_STATUS = 409;
    const BLOCK_REFUSAL_STATUSES = Object.freeze([BLOCK_REFUSAL_SYNTAX_STATUS, BLOCK_REFUSAL_NOT_FOUND_STATUS, BLOCK_REFUSAL_ALREADY_RUNNING_STATUS]);
    const BLOCK_TRUNCATED_MARKER = '\n…[truncated]';
    const BLOCK_OUTPUT_MAX_KIB = 8;
    const MILLISECONDS_PER_SECOND = 1000;
    const TICK_MS = 1000;
    const ISOLATED_RUN = false;

    let deps = null;
    let slopProseEnabled = false;
    const runningBlocks = new Set();
    const blockRefusals = new Map();
    const preflightBlocks = new Set();
    const startedAt = new Map();
    const pendingAnnouncements = new Map();
    let tickId = null;

    function esc(s) { return window.esc(s); }
    function age() { return window.OpenLoopAge; }
    function bubble(cls, text, extra, freeLines, clampLines) { return window.OpenLoopBubble.bubbleHtml(cls, text, extra, freeLines, clampLines); }
    function proseExtra(extra) {
        console.assert(extra === null || typeof extra === 'string', 'proseExtra: extra is a class string or null');
        if (!slopProseEnabled) return extra;
        return extra ? `${extra} slop-prose` : 'slop-prose';
    }

    function init(next) {
        console.assert(next && typeof next.post === 'function' && typeof next.refresh === 'function', 'blocks.init: post + refresh adapters are required');
        console.assert(next.slopProse === undefined || typeof next.slopProse === 'boolean', 'blocks.init: slopProse is a boolean flag, never a string');
        console.assert(deps === null, 'blocks.init: pages init once');
        slopProseEnabled = next.slopProse === true;
        deps = next;
        document.addEventListener('keydown', onEscapeKey);
    }

    function blockRunKey(block) {
        console.assert(block && typeof block.type === 'string' && typeof block.contents === 'string', 'blockRunKey: key needs type + contents');
        return `${block.type}\n${block.contents}`;
    }
    function isBlockRunning(block) { return runningBlocks.has(blockRunKey(block)); }
    function isPreflight(block) { return preflightBlocks.has(blockRunKey(block)); }
    function isServerRefusal(e) { return Boolean(e) && BLOCK_REFUSAL_STATUSES.includes(e.status); }
    function blockTier(block) { return BLOCK_SAFETY_TINTS.includes(block.safety) ? block.safety : null; }
    function blockRefusalMessage(status) {
        const messages = {
            [BLOCK_REFUSAL_SYNTAX_STATUS]: 'Syntax error — bash -n failed, can\u2019t run.',
            [BLOCK_REFUSAL_NOT_FOUND_STATUS]: 'This block no longer exists. Reload the thread.',
            [BLOCK_REFUSAL_ALREADY_RUNNING_STATUS]: 'Couldn\u2019t run — it\u2019s already running or disabled for this project.',
        };
        const message = messages[status];
        console.assert(message !== undefined, `blockRefusalMessage: only 400/404/409 reach here, got ${status}`);
        if (message === undefined) throw new Error(`blockRefusalMessage: unknown refusal status ${status}`);
        return message;
    }

    function blockFirstLine(block) {
        console.assert(typeof block.contents === 'string', 'blockFirstLine: contents is a required wire field, never absent');
        const first = block.contents.split('\n')[0].trim();
        return first.length > BLOCK_FIRST_LINE_MAX_LENGTH ? first.slice(0, BLOCK_FIRST_LINE_MAX_LENGTH) + '…' : first;
    }
    function blockLabel(block) {
        const first = blockFirstLine(block);
        return first ? first : 'block';
    }
    function blockAriaLabel(block) {
        const tier = blockTier(block);
        return `Run block: ${blockLabel(block)}${tier ? ` — ${tier}` : ', not rated'}`;
    }
    const BLOCK_CHIPS = Object.freeze({
        green: '<span class="script-block-chip safety-green" title="Advisory — never a gate">✓ Safe</span>',
        orange: '<span class="script-block-chip safety-orange" title="Advisory — never a gate">⚠ Look first</span>',
        red: '<span class="script-block-chip safety-red" title="Advisory — never a gate">⛔ Risky</span>',
        unrated: '<span class="script-block-chip safety-unrated" title="No safety rating — treated as Look first">? Safety not rated</span>',
    });
    function blockChipHtml(block) { return BLOCK_CHIPS[blockTier(block) || 'unrated']; }
    function blockEstimateHtml(block) {
        console.assert(block.estimate == null || typeof block.estimate === 'string', 'blockEstimateHtml: estimate is absent or a string');
        return block.estimate ? `<span class="script-block-estimate" title="A rough guess — never a measurement">${esc(block.estimate)} guess</span>` : '';
    }
    function blockActualHtml(block) {
        console.assert(block.last_duration_ms == null || (typeof block.last_duration_ms === 'number' && block.last_duration_ms >= 0), 'blockActualHtml: last_duration_ms is absent or a non-negative number');
        return block.last_duration_ms != null ? `<span class="script-block-actual" title="The actual wall-clock duration of the last run">actual ${esc(age().fmtDur(block.last_duration_ms / MILLISECONDS_PER_SECOND))}</span>` : '';
    }
    function blockLastTimeHtml(block) {
        console.assert(block.last_run_at == null || typeof block.last_run_at === 'number', 'blockLastTimeHtml: last_run_at is absent or a number');
        return block.last_run_at != null ? `<span class="script-block-last" title="Last run at ${esc(new Date(block.last_run_at).toISOString())}">${esc(age().ago(block.last_run_at))}</span>` : '';
    }
    function blockHeadHtml(block) {
        return `<div class="script-block-head">${blockChipHtml(block)}<span>bash</span>${blockEstimateHtml(block)}${blockActualHtml(block)}${blockLastTimeHtml(block)}</div>`;
    }

    function blockDoorHtml(block, running) {
        console.assert(typeof block.syntax_ok === 'boolean' && typeof running === 'boolean', 'blockDoorHtml: syntax_ok and running are booleans');
        if (block.syntax_ok !== true) return '<span class="script-block-note" title="bash -n failed — not executable">✕ Syntax error — bash -n failed, can\u2019t run</span>';
        if (running) return `<button class="btn script-block-run busy" data-size="sm" type="button" disabled aria-label="${esc(blockAriaLabel(block))}">Executing…</button>`;
        if (isPreflight(block)) return blockPreflightDoorHtml(block);
        return `<button class="btn script-block-run" data-size="sm" type="button" aria-label="${esc(blockAriaLabel(block))}">▶ Run</button>`;
    }
    function blockPreflightDoorHtml(block) {
        const armed = blockTier(block) === 'red';
        const tone = armed ? 'danger' : 'warn';
        const door = `<button class="btn script-block-run${armed ? ' armed' : ''}" data-size="sm" data-tone="${tone}" type="button" aria-label="${esc(blockAriaLabel(block))}">▶ Run anyway</button>`;
        const cancel = `<button class="btn script-block-cancel" data-size="sm" type="button" aria-label="Cancel run: ${esc(blockLabel(block))}">✕ Cancel</button>`;
        return `${cancel}${door}`;
    }
    function blockHistoryHtml(block) {
        console.assert(Number.isInteger(block.total_runs) && block.total_runs >= 0, 'blockHistoryHtml: total_runs is a non-negative integer');
        console.assert(Number.isInteger(block.exit0_runs) && Number.isInteger(block.non_zero_runs) && block.exit0_runs + block.non_zero_runs === block.total_runs, 'blockHistoryHtml: exit counters partition total_runs');
        if (block.total_runs === 0) return '<span class="script-block-runs">Not run yet</span>';
        return `<span class="script-block-runs">${block.total_runs} run${block.total_runs === 1 ? '' : 's'} · ${block.exit0_runs} passed, ${block.non_zero_runs} failed</span>`;
    }
    function blockFootHtml(block, running) { return `<div class="script-block-foot">${blockHistoryHtml(block)}${blockDoorHtml(block, running)}</div>`; }

    function blockPreflightHtml(block) {
        if (!isPreflight(block)) return '';
        const guess = block.estimate ? ` · ~${esc(block.estimate)} is a guess, not a promise.` : '';
        return `<div class="script-block-preflight"><div>▾ Before you run</div><ul><li>Runs on this host, as you, in the project folder. Not a sandbox — the script can go anywhere.</li><li>Safety is the agent\u2019s guess. bash -n only proves the syntax is valid.</li><li>No cancel once started.${guess}</li></ul></div>`;
    }
    // One pair per card: its script text and its execution output fold alike — BLOCK_DEPTHS, the block's own, whatever pose the row is in.
    function blockCardHtml(block) {
        console.assert(block.type === BLOCK_TYPE_SHELL_SCRIPT && typeof block.id === 'string' && block.id && typeof block.contents === 'string', 'blockCardHtml: a shell-script block with id + contents');
        const tier = blockTier(block);
        const running = isBlockRunning(block);
        const cls = `script-block${tier ? ` safety-${tier}` : ''}${running ? ' running' : ''}${isPreflight(block) ? ' preflight' : ''}`;
        return `<div class="${cls}" data-block-id="${esc(block.id)}" data-block-key="${esc(blockRunKey(block))}" data-safety="${tier ? tier : ''}">${blockHeadHtml(block)}${bubble('mono', block.contents, 'script-block-text', BLOCK_DEPTHS.free, BLOCK_DEPTHS.clamp)}${blockPreflightHtml(block)}${blockFootHtml(block, running)}${blockRunInfoHtml(block)}${blockRefusalHtml(block)}${blockLiveHtml(block)}</div>`;
    }

    function waitingSeconds(key) {
        const started = startedAt.get(key);
        console.assert(started !== undefined, 'waitingSeconds: a ticked block carries its start');
        if (started === undefined) return 0;
        return Math.max(0, Math.floor((Date.now() - started) / MILLISECONDS_PER_SECOND));
    }
    function blockRunningBandHtml(key) {
        return `<div class="script-block-run-info"><div class="script-block-running-band"><span class="script-block-exit running" data-waiting="${esc(key)}">Executing… waiting ${waitingSeconds(key)}s — no cancel, runs to the end on the host.</span></div></div>`;
    }
    function blockDurationSuffix(block) {
        return block.last_duration_ms != null ? ` · actual ${esc(age().fmtDur(block.last_duration_ms / MILLISECONDS_PER_SECOND))}` : '';
    }
    function blockExitBadgeHtml(block) {
        console.assert(Number.isInteger(block.last_exit_code), 'blockExitBadgeHtml: last_exit_code is an integer on a completed run');
        return block.last_exit_code === 0
            ? `<span class="script-block-exit ok" title="The block finished — exit code 0">✓ exit 0${blockDurationSuffix(block)}</span>`
            : `<span class="script-block-exit bad" title="The block finished — non-zero exit code">✕ exit ${esc(block.last_exit_code)}${blockDurationSuffix(block)}</span>`;
    }
    function blockOutputHtml(block) {
        console.assert(block.last_output == null || typeof block.last_output === 'string', 'blockOutputHtml: last_output is absent or a string');
        if (block.last_output == null || !block.last_output.trim()) return block.last_exit_code === 0 ? '<span class="script-block-no-output">No output</span>' : '';
        return bubble(block.last_exit_code === 0 ? 'output' : 'output error', block.last_output, null, BLOCK_DEPTHS.free, BLOCK_DEPTHS.clamp);
    }
    function blockTruncatedHtml(block) {
        return typeof block.last_output === 'string' && block.last_output.endsWith(BLOCK_TRUNCATED_MARKER)
            ? `<span class="script-block-truncated">Output cut at ${BLOCK_OUTPUT_MAX_KIB} KiB — this is the stored copy only.</span>` : '';
    }
    function blockRunInfoHtml(block) {
        if (isBlockRunning(block)) return blockRunningBandHtml(blockRunKey(block));
        if (block.last_exit_code == null) return '';
        return `<div class="script-block-run-info">${blockExitBadgeHtml(block)}${blockOutputHtml(block)}${blockTruncatedHtml(block)}</div>`;
    }
    function blockRefusalHtml(block) {
        const message = blockRefusals.get(blockRunKey(block));
        return message ? `<div class="script-block-run-info"><span class="script-block-refusal" role="alert">${esc(message)}</span></div>` : '';
    }
    function blockLiveHtml(block) {
        const key = blockRunKey(block);
        const text = pendingAnnouncements.get(key);
        if (text === undefined) return '';
        pendingAnnouncements.delete(key);
        return `<div class="script-block-live" aria-live="polite">${esc(text)}</div>`;
    }
    function textBlockHtml(block) {
        console.assert(block.type === BLOCK_TYPE_TEXT && typeof block.contents === 'string', 'textBlockHtml: a text block with contents');
        return bubble(BLOCK_TYPE_TEXT, block.contents, proseExtra(null), BLOCK_DEPTHS.free, BLOCK_DEPTHS.clamp);
    }
    function blockHtml(block) {
        const renderers = { [BLOCK_TYPE_TEXT]: textBlockHtml, [BLOCK_TYPE_SHELL_SCRIPT]: blockCardHtml };
        const render = renderers[block.type];
        console.assert(render !== undefined, `blockHtml: unknown block type ${block.type}`);
        if (render === undefined) throw new Error(`blockHtml: unknown block type ${block.type}`);
        return render(block);
    }
    // The BLOCKS heading names a section among others — it rides the full pose only. A blocks-only turn shows blocks alone under its door, so there is nothing to separate and nothing to name.
    function blocksSection(l, titled) {
        console.assert(l && typeof l === 'object', 'blocksSection: a run log carries script_blocks');
        console.assert(typeof titled === 'boolean', 'blocksSection: titled is a boolean — the heading follows the pose, never a line count');
        const blocks = l.script_blocks;
        if (!Array.isArray(blocks) || !blocks.length) return '';
        const heading = titled ? '<div class="detail-section-label blocks">BLOCKS</div>' : '';
        return `<div class="blocks-section">${heading}${blocks.map(b => blockHtml(b)).join('')}</div>`;
    }

    function tickWaiting() {
        document.querySelectorAll('[data-waiting]').forEach(el => { el.textContent = `Executing… waiting ${waitingSeconds(el.dataset.waiting)}s — no cancel, runs to the end on the host.`; });
    }
    function syncWaitingTimer() {
        if (runningBlocks.size && tickId === null) tickId = setInterval(tickWaiting, TICK_MS);
        if (!runningBlocks.size && tickId !== null) { clearInterval(tickId); tickId = null; }
    }
    function unfoldPreflight(scope) {
        scope.querySelectorAll('.script-block.preflight .wl-bubble-text').forEach(t => {
            t.classList.remove('truncated'); t.classList.add('expanded');
            t.parentElement.querySelector('.wl-expand-btn')?.remove();
        });
    }
    function bind(scope) {
        if (!scope) return;
        scope.querySelectorAll('.script-block-run:not([disabled])').forEach(btn => btn.addEventListener('click', () => onRunClick(btn)));
        scope.querySelectorAll('.script-block-cancel').forEach(btn => btn.addEventListener('click', () => setPreflight(btn.closest('.script-block'), false)));
        unfoldPreflight(scope);
        syncWaitingTimer();
    }
    function cardOf(el) { return el.closest('.script-block'); }
    function keyOf(card) { return card?.dataset.blockKey || null; }
    function focusDoor(key) {
        if (!key) return;
        document.querySelector(`.script-block[data-block-key="${CSS.escape(key)}"] .script-block-run`)?.focus({ preventScroll: true });
    }
    async function setPreflight(card, open) {
        const key = keyOf(card);
        console.assert(key, 'setPreflight: card carries a block key');
        if (!key) return;
        if (open) preflightBlocks.add(key); else preflightBlocks.delete(key);
        await deps.refresh();
        focusDoor(key);
    }
    function onEscapeKey(e) {
        if (e.key !== 'Escape' || !preflightBlocks.size || !deps) return;
        preflightBlocks.clear();
        deps.refresh();
    }
    function onRunClick(btn) {
        const card = cardOf(btn);
        const key = keyOf(card);
        if (!key || runningBlocks.has(key)) return;
        if (!card.classList.contains('preflight') && card.dataset.safety !== 'green') return setPreflight(card, true);
        runScriptBlock(card);
    }
    function disableDoorsForKey(key) {
        document.querySelectorAll(`.script-block[data-block-key="${CSS.escape(key)}"] .script-block-run`).forEach(btn => { btn.disabled = true; btn.classList.add('busy'); btn.textContent = 'Executing…'; });
    }
    async function runScriptBlock(card) {
        const key = keyOf(card);
        const id = card.dataset.blockId;
        console.assert(id && key, 'runScriptBlock: card carries id + key');
        if (!id || !key) return;
        beginRun(key); disableDoorsForKey(key);
        try { await executeBlock(id, key); }
        finally { endRun(key); await refreshAfterRun(key); }
    }
    function beginRun(key) { runningBlocks.add(key); startedAt.set(key, Date.now()); syncWaitingTimer(); }
    function endRun(key) { runningBlocks.delete(key); startedAt.delete(key); syncWaitingTimer(); }
    async function executeBlock(id, key) {
        try {
            const result = await deps.post(id);
            blockRefusals.delete(key);
            rememberResult(key, result);
        } catch (e) { handlePostError(key, e); }
    }
    function rememberResult(key, result) {
        console.assert(result && Number.isInteger(result.last_exit_code), 'rememberResult: a run result carries last_exit_code');
        if (!result || !Number.isInteger(result.last_exit_code)) return;
        const dur = result.last_duration_ms != null ? ` in ${age().fmtDur(result.last_duration_ms / MILLISECONDS_PER_SECOND)}` : '';
        pendingAnnouncements.set(key, `Finished — exit ${result.last_exit_code}${dur}`);
    }
    function handlePostError(key, e) {
        blockRefusals.set(key, isServerRefusal(e) ? blockRefusalMessage(e.status) : 'Could not start — nothing was recorded. Try again.');
    }
    async function refreshAfterRun(key) {
        try { await deps.refresh(); scrollResult(key); }
        catch { blockRefusals.set(key, 'Ran, but the result didn\u2019t load. Pull to refresh.'); await deps.refresh().catch(() => {}); }
    }
    function scrollResult(key) {
        const band = document.querySelector(`.script-block[data-block-key="${CSS.escape(key)}"] .script-block-run-info`);
        if (!band) return;
        const rect = band.getBoundingClientRect();
        if (rect.top >= 0 && rect.bottom <= window.innerHeight) return;
        band.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }

    // MARK: sanity checks
    function fixture(over) {
        return { id: 'b1', contents: 'ls -la', type: 'shell-script', safety: 'green', estimate: '~30s', syntax_ok: true, total_runs: 0, exit0_runs: 0, non_zero_runs: 0, ...over };
    }
    function checkTiers() {
        console.assert(blockChipHtml(fixture({ safety: 'green' })).includes('✓ Safe'), 'blocks: green chip reads Safe');
        console.assert(blockChipHtml(fixture({ safety: 'orange' })).includes('⚠ Look first'), 'blocks: orange chip reads Look first');
        console.assert(blockChipHtml(fixture({ safety: 'red' })).includes('⛔ Risky'), 'blocks: red chip reads Risky');
        console.assert(blockChipHtml(fixture({ safety: null })).includes('Safety not rated'), 'blocks: unrated chip is explicit, never green');
        console.log('OK: block tiers');
    }
    function checkPreflight() {
        const orange = blockCardHtml(fixture({ safety: 'orange' }));
        console.assert(!orange.includes('preflight'), 'blocks: orange rests without pre-flight');
        preflightBlocks.add(blockRunKey(fixture({ safety: 'orange' })));
        const open = blockCardHtml(fixture({ safety: 'orange' }));
        console.assert(open.includes('Before you run') && open.includes('Run anyway') && open.includes('Cancel'), 'blocks: pre-flight opens with Run anyway + Cancel');
        console.assert(open.includes('Not a sandbox'), 'blocks: pre-flight says not a sandbox');
        preflightBlocks.delete(blockRunKey(fixture({ safety: 'orange' })));
        console.log('OK: block pre-flight');
    }
    function checkRedArmed() {
        preflightBlocks.add(blockRunKey(fixture({ safety: 'red' })));
        const card = blockCardHtml(fixture({ safety: 'red' }));
        console.assert(card.includes('armed') && card.includes('data-tone="danger"'), 'blocks: red pre-flight door is armed');
        preflightBlocks.delete(blockRunKey(fixture({ safety: 'red' })));
        console.log('OK: red armed');
    }
    function checkRunningAndResult() {
        const key = blockRunKey(fixture({}));
        runningBlocks.add(key); startedAt.set(key, Date.now()); // beginRun's pair — waitingSeconds asserts the start
        const running = blockCardHtml(fixture({}));
        console.assert(running.includes('waiting') && running.includes('no cancel'), 'blocks: running band says waiting, no cancel');
        runningBlocks.delete(key); startedAt.delete(key);
        const ran = blockCardHtml(fixture({ last_exit_code: 0, last_run_at: Date.now(), last_duration_ms: 4200, last_output: '', total_runs: 1, exit0_runs: 1, non_zero_runs: 0 }));
        console.assert(ran.includes('No output') && ran.includes('1 run · 1 passed, 0 failed'), 'blocks: empty output + history partition');
        console.log('OK: running + result');
    }
    function checkRefusalsAndTruncation() {
        console.assert(blockRefusalMessage(409).includes('already running or disabled'), 'blocks: 409 copy is neutral, never asserts already running');
        const card = blockCardHtml(fixture({ last_exit_code: 0, last_duration_ms: 1000, last_output: 'out' + BLOCK_TRUNCATED_MARKER, total_runs: 1, exit0_runs: 1, non_zero_runs: 0 }));
        console.assert(card.includes(`Output cut at ${BLOCK_OUTPUT_MAX_KIB} KiB`), 'blocks: truncation marker is visible');
        console.log('OK: refusals + truncation');
    }
    function checkBasics() {
        console.assert(blocksSection({}, true) === '' && blocksSection({ script_blocks: [] }, false) === '', 'blocks: no ledger renders nothing, whatever the pose asks of the heading');
        const card = blockCardHtml(fixture({}));
        console.assert(card.includes('~30s guess') && card.includes('Not run yet'), 'blocks: estimate is a guess, never-run foot');
        console.assert(!card.includes('safety-green">'), 'blocks: no whole-card safety wash on green');
        console.log('OK: block basics');
    }
    function checkTextVsShell() {
        const text = textBlockHtml({ type: BLOCK_TYPE_TEXT, contents: 'hello' });
        console.assert(text.includes('class="wl-bubble text"'), 'blocks: text blocks render as plain text bubbles');
        console.assert(!text.includes('script-block') && !text.includes('mono'), 'blocks: text blocks carry no shell chrome — static prose, not a script');
        const shell = blockCardHtml(fixture({}));
        console.assert(shell.includes('class="wl-bubble mono"') && shell.includes('script-block-text'), 'blocks: shell blocks render as mono inside a script-block card');
        console.log('OK: text vs shell');
    }
    function checkSlopProse() {
        const was = slopProseEnabled;
        try {
            slopProseEnabled = false;
            console.assert(!textBlockHtml({ type: BLOCK_TYPE_TEXT, contents: 'hello' }).includes('slop-prose'),
                'blocks: Slop Sans off when not opted in');
            slopProseEnabled = true;
            console.assert(textBlockHtml({ type: BLOCK_TYPE_TEXT, contents: 'hello' }).includes('class="wl-bubble-text slop-prose"'),
                'blocks: text contents wear slop-prose when opted in');
            console.assert(!blockCardHtml(fixture({})).includes('slop-prose'),
                'blocks: shell contents stay mono — code is not prose, even when opted in');
            const ran = blockCardHtml(fixture({ last_exit_code: 0, last_output: 'host stdout', total_runs: 1, exit0_runs: 1, non_zero_runs: 0 }));
            console.assert(ran.includes('host stdout') && !ran.includes('wl-bubble-text slop-prose">host stdout'),
                'blocks: execution output never wears slop-prose — it is host stdout, not an LLM reply');
        } finally { slopProseEnabled = was; }
        console.log('OK: block Slop Sans opt-in (text contents only)');
    }
    // The heading follows the pose: the full pose names the section, the blocks-only pose shows blocks alone.
    function checkBlocksHeading() {
        const row = { script_blocks: [{ type: BLOCK_TYPE_TEXT, contents: 'x' }] };
        const bare = blocksSection(row, false);
        console.assert(bare.includes('blocks-section') && !bare.includes('BLOCKS'),
            'blocksSection: untitled — the blocks-only pose shows blocks alone, nothing to name');
        const titled = blocksSection(row, true);
        console.assert(titled.includes('<div class="detail-section-label blocks">BLOCKS</div>') && titled.indexOf('BLOCKS') < titled.indexOf('wl-bubble'),
            'blocksSection: titled — the full pose opens with the BLOCKS heading above the first block');
        console.log('OK: blocks heading (the full pose names the section · the blocks-only pose does not)');
    }
    function checkBlockFoldDepths() {
        const text = textBlockHtml({ type: BLOCK_TYPE_TEXT, contents: 'hello' });
        console.assert(text.includes('data-free-lines="20"') && text.includes('data-clamp-lines="5"'),
            'blocks: text blocks read free to 20 painted lines, then fold to 5');
        const shell = blockCardHtml(fixture({}));
        console.assert(shell.includes('data-free-lines="20"') && shell.includes('data-clamp-lines="5"'),
            'blocks: shell blocks read free to 20 painted lines, then fold to 5');
        const ran = { last_exit_code: 0, last_output: 'host stdout', total_runs: 1, exit0_runs: 1, non_zero_runs: 0 };
        const ranCard = blockCardHtml(fixture(ran));
        console.assert((ranCard.match(/data-clamp-lines="5"/g) || []).length === 2,
            'blocks: a run card carries one pair — its script text and its execution output fold alike');
        console.assert(!text.includes('data-free-lines="10"') && !shell.includes('data-clamp-lines="3"') && !ranCard.includes('data-clamp-lines="3"'),
            'blocks: the drafts\u2019 ordinary 10/3 never reaches a block cell — 20/5 is the block pair, whatever the pose');
        console.assert(blocksSection({ script_blocks: [{ type: BLOCK_TYPE_TEXT, contents: 'x' }] }, true).includes('data-free-lines="20"'),
            'blocksSection: the section reads that one pair — the pose picks the heading, never a fold depth');
        console.log('OK: block fold depths (free 20 · clamp 5 · one pair per card, every pose)');
    }
    function checkBlocksGrammar() { checkBasics(); checkTiers(); checkPreflight(); checkRedArmed(); checkRunningAndResult(); checkRefusalsAndTruncation(); checkTextVsShell(); checkSlopProse(); checkBlockFoldDepths(); checkBlocksHeading(); }
    function runBlocksSanityChecks() { checkBlocksGrammar(); console.log('All blocks.js sanity checks passed.'); }

    window.OpenLoopBlocks = Object.freeze({ init, bind, blocksSection, blockHtml, blockCardHtml, runBlocksSanityChecks });
    if (ISOLATED_RUN) runBlocksSanityChecks();
})();
