// runningbadge.js — the one running-tasks badge (one counting rule, one tooltip, one ignition pop) and the fleet's one unread-summation site (countdown.js/esc.js/beacon.js precedent).
(function() {
    'use strict';

    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools

    // JSDoc tags are load-bearing: tsc --strict --checkJs (./_check_js.sh) consumes them; countdown.js is the reference.
    /**
     * @typedef {object} Instance
     * @property {string} path
     * @property {{ activeRunningWorkflows?: number } | null} [state] a stopped instance carries null state
     * @property {number} [manualActive]
     * @property {number} [runningGraphRuns]
     * @property {number} [runningSessionRuns]
     */
    /**
     * @typedef {object} UnreadInstance
     * @property {string} path
     * @property {number} unreadNotifications
     */
    /** @typedef {{ workflows: number, manual: number, runs: number }} Breakdown */
    /** @typedef {{ scopePath?: string | null, pollSeconds: number }} MountOpts */
    /** @typedef {{ update: (instances: Instance[]) => void }} RunningBadge */
    /**
     * @typedef {object} OpenLoopRunningBadgeGlobal
     * @property {(total: number) => string} label
     * @property {(el: HTMLElement, opts: MountOpts) => RunningBadge} mount
     * @property {(instances: UnreadInstance[]) => number} unread
     */

    const labelCap = 99;

    /** @param {Instance[]} instances the fleet, or the ?instance=-scoped slice the page feeds it @returns {Breakdown} */
    function breakdown(instances) {
        if (!Array.isArray(instances)) throw new Error('runningbadge: breakdown needs the instances array — a missing fleet is a wiring bug, never zero tasks');
        return instances.reduce((acc, d) => ({
            workflows: acc.workflows + (d.state?.activeRunningWorkflows || 0),
            manual: acc.manual + (d.manualActive || 0),
            runs: acc.runs + (d.runningGraphRuns || 0) + (d.runningSessionRuns || 0)
        }), { workflows: 0, manual: 0, runs: 0 });
    }

    /** @param {number} total @returns {string} the digit, capped at 99+ */
    function label(total) {
        console.assert(Number.isFinite(total), 'runningbadge: label needs a finite total — a missing count is a wiring bug, never 0');
        return total > labelCap ? labelCap + '+' : String(total);
    }

    /** @param {UnreadInstance[]} instances @returns {number} */
    function unread(instances) {
        if (!Array.isArray(instances)) throw new Error('runningbadge: unread needs the instances array — a missing fleet is a wiring bug, never zero notifications');
        return instances.reduce((sum, d) => sum + unreadOf(d), 0);
    }

    /** @param {UnreadInstance} instance @returns {number} */
    function unreadOf(instance) {
        const total = instance.unreadNotifications;
        if (typeof total !== 'number') {
            throw new Error(`runningbadge: unread needs unreadNotifications on ${instance.path} — read '${typeof total}'; the server declares the field non-optional, and a defaulted 0 reads as nothing unread`);
        }
        console.assert(Number.isInteger(total) && total >= 0, `runningbadge: unreadNotifications is a non-negative integer on ${instance.path} — read ${total}`);
        return total;
    }

    /** @param {string} p @returns {string} …/last-segment — the tooltip's scope suffix */
    function shortPath(p) {
        return '…/' + String(p).split('/').filter(Boolean).pop();
    }

    /** @param {Breakdown} b @param {number} total @param {string | null | undefined} scopePath @param {number} pollSeconds @returns {string} */
    function tooltip(b, total, scopePath, pollSeconds) {
        const scope = scopePath ? ` — ${shortPath(scopePath)}` : '';
        return `Running tasks${scope}: ${total}
${b.workflows} workflows · ${b.manual} manual · ${b.runs} graph & convo runs
updates every ${pollSeconds} s`;
    }

    /** @param {HTMLElement} el */
    function popOnce(el) {
        el.classList.remove('badge-pop');
        void el.offsetWidth; // reflow-restart, so a later ignition replays the gesture
        el.classList.add('badge-pop');
    }

    /** @param {HTMLElement} el @returns {HTMLElement} the .running-count child — required markup, not an optional skin */
    function countOf(el) {
        const count = el.querySelector('.running-count');
        if (!(count instanceof HTMLElement)) throw new Error('runningbadge: .running-count missing — required markup, not an optional skin');
        return count;
    }

    /** @param {HTMLElement} el */
    function sheetCheck(el) {
        const ink = getComputedStyle(el).getPropertyValue('--rb-live-ink').trim();
        if (!ink) throw new Error('runningbadge: --rb-live-ink unreadable — link runningbadge.css, then this script');
    }

    /** @param {HTMLElement} el @param {MountOpts} opts @returns {RunningBadge} */
    function mount(el, opts) {
        if (!(el instanceof HTMLElement)) throw new Error('runningbadge: mount needs the .running-badge element');
        const count = countOf(el);
        sheetCheck(el);
        if (!opts || typeof opts.pollSeconds !== 'number') throw new Error('runningbadge: pollSeconds required — the tooltip states the real cadence, never a guessed default');
        let lastTotal = 0;
        return { update: update };

        /** @param {Instance[]} instances */
        function update(instances) {
            const b = breakdown(instances);
            const total = b.workflows + b.manual + b.runs;
            el.title = tooltip(b, total, opts.scopePath, opts.pollSeconds);
            const lab = label(total);
            if (count.textContent !== lab) count.textContent = lab;
            el.classList.toggle('is-running', total > 0);
            if (total > 0 && lastTotal === 0) popOnce(el);
            lastTotal = total;
        }
    }

    // plain window global — the double cast types the slot for tsc (lib.dom knows no page globals)
    const w = /** @type {Window & { OpenLoopRunningBadge: OpenLoopRunningBadgeGlobal }} */ (/** @type {unknown} */ (window));
    w.OpenLoopRunningBadge = { label, mount, unread };

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    const PROBE_UNREAD = 2;
    const PROBE_WIDE_EACH = 40;
    const PROBE_WIDE_FLEET = 3;
    const PROBE_WIDE_TOTAL = PROBE_WIDE_EACH * PROBE_WIDE_FLEET;
    /** @param {boolean} cond @param {string} msg */
    function ok(cond, msg) { console.assert(cond, 'runningbadge: ' + msg); }

    /** @param {Element | null} el @param {string} what @returns {HTMLElement} */
    function need(el, what) { if (!(el instanceof HTMLElement)) throw new Error('runningbadge sanity: missing ' + what); return el; }

    /** @param {() => void} fn @returns {string} the thrown message — '' when nothing threw */
    function caught(fn) { try { fn(); return ''; } catch (e) { return String(e); } }

    // a scratch badge on the live page — runningbadge.css must be linked for mount's fail-loud sheet check
    /** @returns {{ host: HTMLElement, badge: HTMLElement, count: HTMLElement }} */
    function scratch() {
        const host = document.createElement('div');
        host.innerHTML = '<span class="running-badge" role="status"><svg aria-hidden="true"></svg><span class="running-count">0</span></span>';
        document.body.append(host);
        const badge = need(host.firstElementChild, 'badge');
        return { host: host, badge: badge, count: need(badge.querySelector('.running-count'), 'count') };
    }

    function checkBreakdownAndLabel() {
        const fleet = [
            { path: '/a', state: { activeRunningWorkflows: 2 }, manualActive: 1, runningGraphRuns: 3, runningSessionRuns: 4 },
            { path: '/b', state: null, manualActive: 0 } // stopped: missing counters must read as 0
        ];
        const b = breakdown(fleet);
        ok(b.workflows === 2 && b.manual === 1 && b.runs === 7, 'breakdown sums the three counters, tolerates null state');
        ok(label(0) === '0' && label(99) === '99' && label(100) === '99+', 'label caps at 99, plus sign beyond');
        console.log('OK: checkBreakdownAndLabel');
    }

    function checkUnread() {
        const fleet = [{ path: '/a', unreadNotifications: PROBE_UNREAD }, { path: '/c', unreadNotifications: 0 }];
        ok(unread(fleet) === PROBE_UNREAD, 'unread sums the fleet — an instance that read everything contributes its own 0');
        const wide = Array.from({ length: PROBE_WIDE_FLEET }, () => ({ path: '/x', unreadNotifications: PROBE_WIDE_EACH }));
        ok(unread(wide) === PROBE_WIDE_TOTAL && label(unread(wide)) === '99+', 'unread is the fleet sum and the badge borrows this module\'s cap — one 99+ rule, never a second');
        ok(caught(() => unread(/** @type {UnreadInstance[]} */ (/** @type {unknown} */ (undefined)))).includes('instances'),
            'unread throws naming the fleet — a missing fleet is a wiring bug, never zero notifications');
        ok(caught(() => unread(/** @type {UnreadInstance[]} */ (/** @type {unknown} */ ({})))).includes('instances'),
            'unread throws on a non-array fleet');
        ok(caught(() => unread(/** @type {UnreadInstance[]} */ (/** @type {unknown} */ ([{ path: '/b' }])))).includes('unreadNotifications'),
            'unread throws naming the field on an instance that lost it — a defaulted 0 would read as nothing unread');
        console.log('OK: checkUnread');
    }

    function checkTooltip() {
        const b = { workflows: 3, manual: 2, runs: 7 };
        ok(tooltip(b, 12, null, 30).startsWith('Running tasks: 12\n'), 'fleet title carries no scope');
        ok(tooltip(b, 4, '/x/y/demo', 30).startsWith('Running tasks — …/demo: 4\n'), 'scoped title leads with the short path + total');
        ok(tooltip(b, 12, null, 15).endsWith('updates every 15 s'), 'the last line says the passed pollSeconds — the sentence can never lie');
        console.log('OK: checkTooltip');
    }

    function checkPaint() {
        const s = scratch();
        const rb = mount(s.badge, { pollSeconds: 30 });
        rb.update([{ path: '/a', state: { activeRunningWorkflows: 2 } }]);
        ok(s.count.textContent === '2' && s.badge.classList.contains('is-running'), 'update paints the digits + the live pose');
        rb.update([]);
        ok(s.count.textContent === '0' && !s.badge.classList.contains('is-running'), 'busy→idle repaints the dormant pose');
        s.host.remove();
        console.log('OK: checkPaint');
    }

    function checkPopGesture() {
        const s = scratch();
        const rb = mount(s.badge, { pollSeconds: 30 });
        rb.update([{ path: '/a', state: { activeRunningWorkflows: 3 } }]);
        ok(s.badge.classList.contains('badge-pop'), 'idle→busy pops');
        s.badge.classList.remove('badge-pop'); // arm the observer — only popOnce re-adds the class
        rb.update([{ path: '/a', state: { activeRunningWorkflows: 5 } }]);
        ok(!s.badge.classList.contains('badge-pop'), 'a rising count never pops');
        s.host.remove(); console.log('OK: checkPopGesture');
    }

    function checkMountThrows() {
        const noEl = /** @type {HTMLElement} */ (/** @type {unknown} */ (null));
        ok(caught(() => mount(document.createElement('div'), { pollSeconds: 30 })).includes('.running-count'),
            'mount throws on missing markup — required, not optional');
        ok(caught(() => mount(noEl, { pollSeconds: 30 })).includes('.running-badge element'),
            'mount throws on a missing element');
        console.log('OK: checkMountThrows');
    }

    function checkMountNeedsCadence() {
        const s = scratch();
        const noCadence = /** @type {MountOpts} */ (/** @type {unknown} */ (undefined));
        ok(caught(() => mount(s.badge, noCadence)).includes('pollSeconds'),
            'mount throws without pollSeconds — the tooltip never guesses a cadence');
        s.host.remove();
        console.log('OK: checkMountNeedsCadence');
    }

    // MARK: the narrow rung — a scratch badge inside a NESTED document whose own viewport is the width under test (a media query answers the viewport it lives in, never the page that opened it)
    const NARROW_W = 360; // = runningbadge.css's @media (max-width: 360px), inclusive — the live gate's phone leg is 500px, so this probe is the rung's only proof
    const WIDE_W = NARROW_W + 1;
    const NESTED_HEIGHT = 40;
    /** @typedef {{ viewport: number, width: number, height: number, display: string, position: string }} Box */

    /** @param {string} rules the kit sheet as THIS page loaded it @returns {string} a document wearing it and one badge */
    const nestedDoc = rules => `<!doctype html><html><head><style>${rules}</style></head><body><span class="running-badge" role="status"><svg aria-hidden="true"></svg><span class="running-count">0</span></span></body></html>`;

    /** @returns {string} the kit sheet as THIS page loaded it — no subresource, so the probe needs no file:// flag and no network */
    function kitRules() {
        const sheet = [...document.styleSheets].find(one => one.href !== null && one.href.endsWith('runningbadge.css'));
        if (!sheet) throw new Error('runningbadge.css is not linked — the narrow rung has no sheet to read');
        return [...sheet.cssRules].map(rule => rule.cssText).join('\n');
    }

    /** @param {number} width @returns {HTMLIFrameElement} a frame whose viewport is exactly that width, wearing the kit and one badge */
    function probeFrame(width) {
        ok(Number.isInteger(width) && width > 0, `the probe needs a positive integer width — read ${width}`);
        const frame = document.createElement('iframe');
        frame.width = String(width);
        frame.height = String(NESTED_HEIGHT);
        frame.style.border = '0'; // the width attribute is the border box — a default 2px inset makes a 361px frame a 357px viewport
        frame.srcdoc = nestedDoc(kitRules());
        return frame;
    }

    /** @param {Box} box @returns {string} */
    function boxLine(box) { return `${box.viewport}px viewport · ${box.width}x${box.height} · ${box.display}/${box.position}`; }

    /** @param {Element} badge @param {Document} doc @returns {Box} */
    function readBox(badge, doc) {
        const view = doc.defaultView;
        if (!view) throw new Error('the nested document carries no window to read a computed style from');
        const box = badge.getBoundingClientRect(), style = view.getComputedStyle(badge);
        return { viewport: view.innerWidth, width: box.width, height: box.height, display: style.display, position: style.position };
    }

    /** @param {number} width @returns {Promise<HTMLIFrameElement>} the probe frame, settled once its nested document has loaded */
    function loadedFrame(width) {
        return new Promise(resolve => {
            const frame = probeFrame(width);
            frame.addEventListener('load', () => resolve(frame));
            document.body.append(frame);
        });
    }

    /** @param {number} width @returns {Promise<Box>} the badge's painted box at exactly that viewport width — the nested document is another realm, so a missing seat reads null, never a failed instanceof */
    async function badgeBoxAt(width) {
        const frame = await loadedFrame(width);
        const doc = frame.contentDocument;
        if (doc === null) throw new Error('the nested document is unreadable — a srcdoc frame is same-origin, so this is a wiring fault, never an empty reading');
        const badge = doc.querySelector('.running-badge');
        if (badge === null) throw new Error('the nested document wears no .running-badge — the probe markup drifted from the kit');
        const box = readBox(badge, doc);
        frame.remove();
        return box;
    }

    async function checkNarrowRung() {
        const narrow = await badgeBoxAt(NARROW_W);
        const wide = await badgeBoxAt(WIDE_W);
        ok(narrow.viewport === NARROW_W && wide.viewport === WIDE_W, `the nested viewport is the width under test — a frame border or a scrollbar reads it off; read ${boxLine(narrow)} / ${boxLine(wide)}`);
        ok(narrow.display !== 'none', `the narrow rung never sets display — role=status keeps announcing the count where 400% zoom lands; read ${boxLine(narrow)}`);
        ok(narrow.width <= 1 && narrow.height <= 1 && narrow.position === 'absolute', `${NARROW_W}px: the badge paints no pixel and leaves the row — read ${boxLine(narrow)}`);
        ok(wide.width > 1 && wide.position === 'static', `${WIDE_W}px: the badge is back in its seat — read ${boxLine(wide)}`);
        console.log('OK: checkNarrowRung');
    }

    async function runSanityChecks() {
        checkBreakdownAndLabel();
        checkUnread();
        checkTooltip();
        checkPaint();
        checkPopGesture();
        checkMountThrows();
        checkMountNeedsCadence();
        await checkNarrowRung();
        console.log('All runningbadge sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
