// runtimer.js — the one run timer: the elapsed-time strip every header carries (countdown.js/agetime.js precedent).
(function() {
    'use strict';

    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools

    const TICK_MS = 1000;
    const IDLE_GLYPH = '–';

    // JSDoc tags are load-bearing: tsc --strict --checkJs (./_check_js.sh) consumes them; countdown.js is the reference.
    /** @typedef {{ ago: (unixMs: number) => string, fmtDur: (seconds: number | null | undefined) => string }} AgeKit */
    const ageKit = /** @type {Window & { OpenLoopAge: AgeKit }} */ (/** @type {unknown} */ (window)).OpenLoopAge;
    if (!ageKit || typeof ageKit.fmtDur !== 'function') throw new Error('runtimer: agetime.js must load before runtimer.js — the wording leg is required wiring, not an optional skin');

    /** @typedef {{ took?: number | null, epochMs?: number | null }} SeatOpts */
    /** @typedef {{ cls: string, text: string, title: string | null, epochMs: number | null }} Pose */
    /** @typedef {{ el: HTMLElement, epochMs: number }} Seat */
    /** @typedef {{ html: typeof html, mount: typeof mount, bind: typeof bind, assertSteady: typeof assertSteady }} OpenLoopRunTimerGlobal */

    /** @type {Seat[]} */ const seats = [];
    let tickerId = 0; // the page-lifetime interval — never cleared (countdown.js convention)

    /** @param {number} epochMs @returns {string} epoch-derived and floored — monotonic, never a drifted counter */
    function liveText(epochMs) {
        console.assert(Number.isFinite(epochMs), 'runtimer: liveText needs a finite epoch — read ' + epochMs);
        return ageKit.fmtDur(Math.max(0, Math.floor((Date.now() - epochMs) / 1000)));
    }

    /** @param {number} epochMs @returns {string} HH:MM — the tooltip's mount-time snapshot */
    function clockOf(epochMs) { return new Date(epochMs).toTimeString().slice(0, 5); }

    /** @param {SeatOpts} [opts] @returns {Pose} */
    function poseOf(opts) {
        console.assert(opts === undefined || (opts !== null && typeof opts === 'object'), 'runtimer: poseOf takes a SeatOpts object or nothing');
        if (opts === undefined) return idlePose();
        if (opts.epochMs != null) return livePose(opts);
        if (opts.took == null) return idlePose();
        return settledPose(opts.took);
    }

    /** @returns {Pose} */
    function idlePose() { return { cls: 'is-idle', text: IDLE_GLYPH, title: 'no active run', epochMs: null }; }

    /** @param {SeatOpts} o @returns {Pose} */
    function livePose(o) {
        if (typeof o.epochMs !== 'number' || !isFinite(o.epochMs)) throw new Error('runtimer: epochMs must be a finite unix epoch ms number');
        if (o.took != null) throw new Error('runtimer: pass took (settled) or epochMs (live) — never both');
        return { cls: 'is-live', text: liveText(o.epochMs), title: 'running since ' + clockOf(o.epochMs), epochMs: o.epochMs };
    }

    /** @param {number} took @returns {Pose} */
    function settledPose(took) {
        if (typeof took !== 'number' || !isFinite(took) || took < 0) throw new Error('runtimer: took must be finite seconds >= 0, or null for the idle dash');
        return { cls: 'is-settled', text: ageKit.fmtDur(took), title: null, epochMs: null };
    }

    /** @param {SeatOpts} [opts] @returns {string} the seat markup — settled/idle strings are complete; live needs bind() after insertion */
    function html(opts) {
        const p = poseOf(opts);
        const attr = p.epochMs != null ? ` data-epoch-ms="${p.epochMs}"` : '';
        const title = p.title != null ? ` title="${p.title}"` : '';
        return `<span class="rt ${p.cls}"${attr}${title}><span class="rt-dot" aria-hidden="true"></span><span class="rt-digits">${p.text}</span></span>`;
    }

    /** @param {Element | null} el @returns {HTMLElement} */
    function need(el) { if (!(el instanceof HTMLElement)) throw new Error('runtimer: .rt-digits missing — markup from html() is required, not an optional skin'); return el; }

    /** @param {HTMLElement} el @returns {HTMLElement} the .rt-digits child */
    function digitsOf(el) { return need(el.querySelector('.rt-digits')); }

    /** @param {HTMLElement} el @returns {number | null} the seat's own data-epoch-ms claim — null when it carries none (a settled or idle seat does, by design) */
    function claimedEpochOf(el) {
        const raw = el.getAttribute('data-epoch-ms');
        if (raw === null) return null;
        if (!raw.trim()) throw new Error('runtimer: an empty data-epoch-ms is a wiring bug — html() is the one seat builder');
        const epochMs = Number(raw);
        if (!isFinite(epochMs)) throw new Error('runtimer: data-epoch-ms="' + raw + '" is not a finite epoch ms — html() is the one seat builder');
        return epochMs;
    }

    /** @param {HTMLElement} el @param {SeatOpts} [opts] @returns {SeatOpts} */
    function seatOpts(el, opts) {
        if (opts != null) return opts;
        const epochMs = claimedEpochOf(el);
        return epochMs === null ? {} : { epochMs: epochMs };
    }

    /** @param {HTMLElement} el — an unreadable token means runtimer.css is unlinked (runningbadge sheetCheck precedent) */
    function sheetCheck(el) {
        const ink = getComputedStyle(el).getPropertyValue('--rt-live-ink').trim();
        if (!ink) throw new Error('runtimer: --rt-live-ink unreadable — link runtimer.css, then this script');
    }

    /** @param {HTMLElement} el */
    function unseat(el) {
        const i = seats.findIndex(s => s.el === el);
        if (i >= 0) seats.splice(i, 1);
    }

    /** @param {HTMLElement} el @param {string} name @param {string | null} value */
    function setOrRemove(el, name, value) {
        if (value != null) el.setAttribute(name, value); else el.removeAttribute(name);
    }

    /** @param {HTMLElement} el @param {Pose} p */
    function paint(el, p) {
        el.className = 'rt ' + p.cls;
        setOrRemove(el, 'data-epoch-ms', p.epochMs != null ? String(p.epochMs) : null);
        setOrRemove(el, 'title', p.title);
        digitsOf(el).textContent = p.text;
    }

    /** @param {HTMLElement} el @param {Pose} p only a live pose registers — a settled or idle seat has nothing to tick */
    function register(el, p) {
        if (p.epochMs == null) return;
        seats.push({ el: el, epochMs: p.epochMs });
        armTicker();
    }

    /** @param {HTMLElement} el the .rt seat @param {SeatOpts} [opts] defaults to the seat's own data-epoch-ms @returns {HTMLElement} */
    function mount(el, opts) {
        if (!(el instanceof HTMLElement)) throw new Error('runtimer: mount needs the .rt element');
        sheetCheck(el);
        unseat(el); // a bad pose must not leave the old seat ticking
        const p = poseOf(seatOpts(el, opts));
        paint(el, p);
        register(el, p);
        return el;
    }

    /** @param {ParentNode} scope mounts every live seat under scope — call once per render pass @returns {number} seats armed */
    function bind(scope) {
        if (!scope || typeof scope.querySelectorAll !== 'function') throw new Error('runtimer: bind needs a scope element');
        const liveSeats = Array.from(scope.querySelectorAll('.rt[data-epoch-ms]'));
        liveSeats.forEach(el => mount(/** @type {HTMLElement} */ (el)));
        return liveSeats.length;
    }

    function armTicker() {
        if (tickerId) return;
        tickerId = window.setInterval(tickAll, TICK_MS);
    }

    function tickAll() {
        for (let i = seats.length - 1; i >= 0; i -= 1) { // backwards: splice(i) never shifts pending indices
            const s = registeredAt(i);
            if (!s.el.isConnected) seats.splice(i, 1);
            else paintTick(s);
        }
    }

    /** @param {number} i @returns {Seat} */
    function registeredAt(i) {
        const s = seats[i];
        if (s === undefined) throw new Error('runtimer: the registry holds no seat at ' + i + ' — the backwards tick splices only behind its own cursor');
        return s;
    }

    /** @param {Seat} s */
    function paintTick(s) {
        const text = liveText(s.epochMs);
        const digits = digitsOf(s.el);
        if (digits.textContent !== text) digits.textContent = text;
    }

    /** @returns {number} live seats currently registered — the suite's registry-hygiene pin */
    function count() { return seats.length; }

    // MARK: the fixed-width rail seat
    /** @typedef {{ pose: string, left: number, width: number, railHeight: number, neighbourLeft: number | null }} SeatBox */
    /** @typedef {[string, () => SeatOpts]} SteadyPose */
    /** @typedef {'width' | 'left' | 'railHeight'} SeatKey */
    const STEADY_TOLERANCE_PX = 0.5;
    const SETTLED_POSE_SECONDS = 150;
    const WIDEST_SECONDS = 59 * 3600 + 59 * 60;
    const WIDEST_DIGITS = '59h 59m';
    /** @type {readonly SteadyPose[]} */
    const STEADY_POSES = Object.freeze([
        ['idle', () => ({})],
        ['settled', () => ({ took: SETTLED_POSE_SECONDS })],
        ['live 5s', () => liveSecondsAgo(5)],
        ['live 1m 30s', () => liveSecondsAgo(90)],
        ['live 59m', () => liveSecondsAgo(59 * 60)],
        ['live 59h 59m', () => liveSecondsAgo(WIDEST_SECONDS)],
    ]);

    /** @param {number} seconds @returns {SeatOpts} */
    function liveSecondsAgo(seconds) { return { epochMs: Date.now() - seconds * 1000 }; }

    /** @param {HTMLElement} el @returns {Pose} */
    function poseOn(el) {
        return { cls: el.className.replace(/^rt\s*/, ''), text: String(digitsOf(el).textContent), title: el.getAttribute('title'), epochMs: claimedEpochOf(el) };
    }

    /** @param {HTMLElement} el @param {Pose} p */
    function seatPose(el, p) {
        unseat(el);
        paint(el, p);
        register(el, p);
    }

    /** @param {HTMLElement} el @returns {HTMLElement} */
    function railOf(el) {
        const rail = el.closest('.hdr');
        if (!(rail instanceof HTMLElement)) throw new Error('runtimer: the seat rides no .hdr rail — the steady walk measures the rail\'s height');
        return rail;
    }

    /** @param {number} n @returns {string} */
    function px(n) { return Number.isInteger(n) ? String(n) : n.toFixed(2); }

    /** @param {number[]} read @returns {number} */
    function spreadOf(read) { return Math.max(...read) - Math.min(...read); }

    /** @param {SeatBox[]} boxes @param {SeatKey} key @returns {string} one named reading per pose — a failing line names the pose that moved */
    function readingsOf(boxes, key) { return boxes.map(box => `${box.pose} ${px(box[key])}`).join(' / '); }

    /** @param {HTMLElement} el @param {string} pose the pose the seat wears in this reading @returns {SeatBox} one forced-layout reading — never a frame: rAF hangs under the gate's virtual clock */
    function boxOf(el, pose) {
        const box = el.getBoundingClientRect(), before = el.previousElementSibling;
        console.assert(box.width >= 0 && box.height >= 0, 'runtimer: a box never measures negative — read ' + box.width + 'x' + box.height);
        return { pose: pose, left: box.left, width: box.width, railHeight: railOf(el).offsetHeight,
            neighbourLeft: before instanceof HTMLElement ? before.getBoundingClientRect().left : null };
    }

    /** @param {HTMLElement} el @returns {SeatBox[]} */
    function walkPoses(el) {
        console.assert(STEADY_POSES.length > 0, 'runtimer: the steady walk carries no pose');
        const found = poseOn(el), wasHidden = el.hidden;
        el.hidden = false; // a door rests its polling seats hidden — a hidden seat measures 0 and proves nothing
        try { return STEADY_POSES.map(([pose, opts]) => { mount(el, opts()); return boxOf(el, pose); }); }
        finally { el.hidden = wasHidden; seatPose(el, found); }
    }

    /** @param {SeatBox[]} boxes @param {SeatKey} key @param {string} what */
    function assertHold(boxes, key, what) {
        console.assert(boxes.length > 0, `steady: ${what} — the walk measured nothing`);
        const spread = spreadOf(boxes.map(box => box[key]));
        ok(spread <= STEADY_TOLERANCE_PX, `steady: ${what} holds across every pose — read ${readingsOf(boxes, key)}px (spread ${px(spread)}px)`);
    }

    /** @param {SeatBox[]} boxes the left neighbour's left edge, read wherever the seat has a neighbour */
    function assertNeighbour(boxes) {
        const read = boxes.flatMap(box => (box.neighbourLeft === null ? [] : [{ pose: box.pose, at: box.neighbourLeft }]));
        if (read.length === 0) return;
        const spread = spreadOf(read.map(one => one.at));
        ok(spread <= STEADY_TOLERANCE_PX, `steady: the left neighbour's left edge holds across every pose — read ${read.map(one => `${one.pose} ${px(one.at)}`).join(' / ')}px (spread ${px(spread)}px)`);
    }

    /** @param {SeatBox[]} boxes */
    function assertLaidOut(boxes) {
        console.assert(boxes.length > 0, 'runtimer: the layout check needs at least one reading — an empty walk proves nothing');
        ok(boxes.every(box => box.width > 1), `steady: every pose measured a laid-out seat — a hidden pane measures 0 and proves nothing; read ${readingsOf(boxes, 'width')}px`);
    }

    /** @param {SeatBox[]} boxes */
    function assertSteadyBoxes(boxes) {
        const held = /** @type {SeatKey[]} */ (['width', 'left', 'railHeight']);
        assertLaidOut(boxes);
        for (const key of held) assertHold(boxes, key, `the seat's ${key}`);
        assertNeighbour(boxes);
    }

    /** @param {HTMLElement} el @returns {SeatBox[]} */
    function assertSteady(el) {
        if (!(el instanceof HTMLElement)) throw new Error('runtimer: assertSteady needs the .rt element');
        const boxes = walkPoses(el);
        assertSteadyBoxes(boxes);
        console.log(`OK: steady rail seat (${boxes.length} poses · ${readingsOf(boxes, 'width')}px · rail ${boxes.map(box => px(box.railHeight)).join('/')}px)`);
        return boxes;
    }

    // plain window global — the double cast types the slot for tsc (lib.dom knows no page globals)
    const w = /** @type {Window & { OpenLoopRunTimer: OpenLoopRunTimerGlobal }} */ (/** @type {unknown} */ (window));
    w.OpenLoopRunTimer = { html: html, mount: mount, bind: bind, assertSteady: assertSteady };

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    /** @param {boolean} cond @param {string} msg */
    function ok(cond, msg) { console.assert(cond, 'runtimer: ' + msg); }

    /** @param {() => void} fn @returns {string} the thrown message — '' when nothing threw */
    function caught(fn) { try { fn(); return ''; } catch (e) { return String(e); } }

    /** @type {{ tick: (n: number) => void, restore: () => void } | null} */
    let sharedTicker = null; // never restored — tickerId keeps the stub id, so no real interval re-arms

    /** @returns {{ tick: (n: number) => void, restore: () => void }} drives the registry's interval by hand — checks never wait wall-clock seconds */
    function captureTicker() {
        if (sharedTicker) return sharedTicker;
        const real = window.setInterval;
        let tickFn = /** @type {() => void} */ (() => {});
        window.setInterval = fn => { tickFn = /** @type {() => void} */ (fn); return 1; };
        sharedTicker = { tick: n => { for (let i = 0; i < n; i += 1) tickFn(); }, restore: () => { window.setInterval = real; } };
        return sharedTicker;
    }

    /** @param {SeatOpts} [opts] @returns {{ host: HTMLElement, seat: HTMLElement, digits: HTMLElement }} a scratch seat on the live page */
    function scratch(opts) {
        const host = document.createElement('div');
        host.innerHTML = html(opts);
        document.body.append(host);
        const seat = need(host.firstElementChild);
        return { host: host, seat: seat, digits: digitsOf(seat) };
    }

    function checkSettledAndIdleLegs() {
        const s = scratch({ took: 150 });
        ok(s.digits.textContent === '3m' && s.seat.classList.contains('is-settled'),
            'settled: took 150 renders fmtDur(150) — the agetime dependency, pinned');
        ok(s.seat.title === '', 'settled: no tooltip — the value speaks');
        const idle = scratch({});
        ok(idle.digits.textContent === '–' && idle.seat.classList.contains('is-idle') && idle.seat.title === 'no active run',
            'idle: a null took reads the honest dash, never a dropped slot');
        s.host.remove(); idle.host.remove();
        console.log('OK: settled+idle legs');
    }

    function checkLiveLeg() {
        const t = captureTicker();
        const s = scratch({ epochMs: Date.now() - 90 * 1000 });
        mount(s.seat);
        ok(s.digits.textContent === '1m 30s', 'live: a 90s epoch arms the live leg');
        ok(s.seat.classList.contains('is-live') && s.seat.title.indexOf('running since ') === 0,
            'live: pose class + the mount-time since-clock tooltip');
        const before = String(s.digits.textContent);
        t.tick(1);
        ok(String(s.digits.textContent) >= before, 'live: ticks are epoch-derived and monotonic — never backwards');
        t.restore(); s.host.remove();
        console.log('OK: live leg');
    }

    function checkFreezeLeg() {
        const t = captureTicker();
        const s = scratch({ took: 90 });
        mount(s.seat, { took: 90 });
        t.tick(3);
        ok(s.digits.textContent === '1m 30s', 'freeze: a took seat never changes across forced ticks');
        t.restore(); s.host.remove();
        console.log('OK: freeze leg');
    }

    function checkIdempotentRemount() {
        const t = captureTicker();
        t.tick(1); // prune earlier checks' detached hosts first
        const s = scratch({ epochMs: Date.now() - 90 * 1000 });
        mount(s.seat); mount(s.seat); mount(s.seat);
        ok(count() === 1, 're-mount: the same element re-binds, never duplicates (the graph-churn pin)');
        ok(s.seat.querySelectorAll('.rt-digits').length === 1, 're-mount: one digits child');
        t.restore(); s.host.remove();
        console.log('OK: idempotent re-mount');
    }

    function checkRegistryHygiene() {
        const t = captureTicker();
        t.tick(1);
        ok(count() === 0, 'hygiene: detached seats prune on the next tick');
        let s = scratch({ epochMs: Date.now() - 30 * 1000 });
        for (let i = 0; i < 25; i += 1) {
            s.host.remove();
            s = scratch({ epochMs: Date.now() - (30 + i) * 1000 });
            mount(s.seat);
            t.tick(1);
        }
        ok(count() === 1, 'hygiene: 25 re-render churns never accumulate registry seats');
        ok(/^\d+s$/.test(String(s.digits.textContent)), 'hygiene: the surviving seat still ticks (the stale one never threw)');
        t.restore(); s.host.remove();
        console.log('OK: registry hygiene');
    }

    function checkCrossPageEpoch() {
        const crossPageEpochMs = 40 * 86400000;
        const epochMs = Date.now() - crossPageEpochMs;
        const a = scratch({ epochMs: epochMs });
        const b = scratch({ epochMs: epochMs });
        ok(a.digits.textContent === b.digits.textContent && a.digits.textContent === '960h',
            'cross-page: one epoch renders one string on every seat — the same running time reads identically');
        a.host.remove(); b.host.remove();
        console.log('OK: cross-page epoch');
    }

    function checkFailLoud() {
        const bare = document.createElement('span');
        bare.className = 'rt';
        document.body.append(bare);
        ok(caught(() => mount(bare, { epochMs: Date.now() })).indexOf('.rt-digits') >= 0,
            'fail-loud: mount without the html() markup throws');
        const unskinned = document.createElement('span');
        unskinned.innerHTML = '<span><span class="rt-dot"></span><span class="rt-digits">0s</span></span>';
        document.body.append(unskinned);
        ok(caught(() => mount(need(unskinned.firstElementChild), { epochMs: Date.now() })).indexOf('--rt-live-ink') >= 0,
            'fail-loud: an unreadable --rt-live-ink token throws (the unlinked-sheet path)');
        const emptyEpoch = document.createElement('span');
        emptyEpoch.className = 'rt';
        emptyEpoch.innerHTML = '<span class="rt-dot" aria-hidden="true"></span><span class="rt-digits">–</span>';
        emptyEpoch.setAttribute('data-epoch-ms', '');
        document.body.append(emptyEpoch);
        ok(caught(() => mount(emptyEpoch)).indexOf('empty data-epoch-ms') >= 0,
            'fail-loud: an empty data-epoch-ms throws — Number("") would read epoch 0, a live seat since 1970');
        const noEl = /** @type {HTMLElement} */ (/** @type {unknown} */ (null));
        ok(caught(() => mount(noEl, { epochMs: Date.now() })).indexOf('.rt element') >= 0,
            'fail-loud: mount throws on a missing element');
        ok(caught(() => html({ took: 5, epochMs: Date.now() })).indexOf('never both') >= 0,
            'fail-loud: took+epochMs is an ambiguous seat');
        const badEpoch = /** @type {SeatOpts} */ (/** @type {unknown} */ ({ epochMs: 'x' }));
        ok(caught(() => html(badEpoch)).indexOf('finite unix epoch ms') >= 0,
            'fail-loud: a non-number epoch is a wiring bug');
        ok(caught(() => html({ took: -1 })).indexOf('finite seconds') >= 0,
            'fail-loud: a negative took is a wiring bug');
        bare.remove(); unskinned.remove(); emptyEpoch.remove();
        console.log('OK: fail-loud');
    }

    // MARK: the narrow rung — a scratch rail seat inside a NESTED document whose own viewport is the width under test (a media query answers the viewport it lives in, never the page that opened it)
    const NARROW_W = 360; // = runtimer.css's @media (max-width: 360px), inclusive
    const WIDE_W = NARROW_W + 1;
    const NESTED_HEIGHT = 40;
    /** @typedef {{ viewport: number, width: number, height: number, display: string, position: string }} Box */

    /** @param {string} rules @param {string} cls @param {string} digits @returns {string} */
    const posedDoc = (rules, cls, digits) => `<!doctype html><html><head><style>${rules}</style></head><body><div class="hdr-right"><span class="rt ${cls}"><span class="rt-dot" aria-hidden="true"></span><span class="rt-digits">${digits}</span></span></div><div class="log-entry"><span class="rt is-settled"><span class="rt-dot" aria-hidden="true"></span><span class="rt-digits">3m</span></span></div></body></html>`;

    /** @returns {string} the linked sheet's CSSOM text — a fetch() of it would need a file:// flag */
    function kitRules() {
        const sheet = [...document.styleSheets].find(one => one.href !== null && one.href.endsWith('runtimer.css'));
        if (!sheet) throw new Error('runtimer.css is not linked — the narrow rung has no sheet to read');
        return [...sheet.cssRules].map(rule => rule.cssText).join('\n');
    }

    /** @param {number} width @param {string} cls @param {string} digits @returns {HTMLIFrameElement} */
    function probeFrame(width, cls, digits) {
        ok(Number.isInteger(width) && width > 0, `the probe needs a positive integer width — read ${width}`);
        const frame = document.createElement('iframe');
        frame.width = String(width);
        frame.height = String(NESTED_HEIGHT);
        frame.style.border = '0'; // the width attribute is the border box — a default 2px inset makes a 361px frame a 357px viewport
        frame.srcdoc = posedDoc(kitRules(), cls, digits);
        return frame;
    }

    /** @param {Box} box @returns {string} */
    function boxLine(box) { return `${box.viewport}px viewport · ${box.width}x${box.height} · ${box.display}/${box.position}`; }

    /** @param {Element} seat @param {Document} doc @returns {Box} */
    function readBox(seat, doc) {
        const view = doc.defaultView;
        if (!view) throw new Error('the nested document carries no window to read a computed style from');
        const box = seat.getBoundingClientRect(), style = view.getComputedStyle(seat);
        return { viewport: view.innerWidth, width: box.width, height: box.height, display: style.display, position: style.position };
    }

    /** @param {number} width @param {string} cls @param {string} digits @returns {Promise<HTMLIFrameElement>} */
    function loadedFrame(width, cls, digits) {
        return new Promise(resolve => {
            const frame = probeFrame(width, cls, digits);
            frame.addEventListener('load', () => resolve(frame));
            document.body.append(frame);
        });
    }

    /** @param {Document} doc @param {string} selector @returns {Element} — the nested realm answers a missing seat null, never a failed instanceof */
    function seatAt(doc, selector) {
        const seat = doc.querySelector(selector);
        if (seat === null) throw new Error(`the nested document wears no ${selector} seat — the probe markup drifted from the kit`);
        return seat;
    }

    /** @param {number} width @returns {Promise<{ rail: Box, log: Box }>} the rail seat and the log-row seat, painted at exactly that viewport width */
    async function seatsAt(width) {
        const frame = await loadedFrame(width, 'is-idle', IDLE_GLYPH);
        const doc = frame.contentDocument;
        if (doc === null) throw new Error('the nested document is unreadable — a srcdoc frame is same-origin, so this is a wiring fault, never an empty reading');
        const rail = readBox(seatAt(doc, '.hdr-right .rt'), doc), log = readBox(seatAt(doc, '.log-entry .rt'), doc);
        frame.remove();
        return { rail, log };
    }

    async function checkNarrowRung() {
        const narrow = await seatsAt(NARROW_W);
        const wide = await seatsAt(WIDE_W);
        ok(narrow.rail.viewport === NARROW_W && wide.rail.viewport === WIDE_W, `the nested viewport is the width under test — a frame border or a scrollbar reads it off; read ${boxLine(narrow.rail)} / ${boxLine(wide.rail)}`);
        ok(narrow.rail.display !== 'none', `the narrow rung never sets display — the reading stays in the accessibility tree where 400% zoom lands; read ${boxLine(narrow.rail)}`);
        ok(narrow.rail.width <= 1 && narrow.rail.height <= 1 && narrow.rail.position === 'absolute', `${NARROW_W}px: the rail seat paints no pixel and leaves the row — read ${boxLine(narrow.rail)}`);
        ok(wide.rail.width > 1 && wide.rail.position === 'static', `${WIDE_W}px: the rail seat is back in its row — read ${boxLine(wide.rail)}`);
        ok(narrow.log.width > 1 && narrow.log.position === 'static', `${NARROW_W}px: the log-row seat survives the rung — read ${boxLine(narrow.log)}`);
        console.log('OK: checkNarrowRung');
    }

    /** @param {number} width @param {string} cls @param {string} digits @returns {Promise<number>} */
    async function railWidthAt(width, cls, digits) {
        const frame = await loadedFrame(width, cls, digits);
        const doc = frame.contentDocument;
        if (doc === null) throw new Error('the nested document is unreadable — a srcdoc frame is same-origin, so this is a wiring fault, never an empty reading');
        const painted = readBox(seatAt(doc, '.hdr-right .rt'), doc).width;
        frame.remove();
        return painted;
    }

    /** @returns {Promise<void>} */
    async function assertWideFloor() {
        const idle = await railWidthAt(WIDE_W, 'is-idle', IDLE_GLYPH), widest = await railWidthAt(WIDE_W, 'is-live', WIDEST_DIGITS);
        ok(idle > 1 && Math.abs(widest - idle) <= STEADY_TOLERANCE_PX,
            `${WIDE_W}px: the rail seat floors the idle dash and the widest pose at one width — read ${idle.toFixed(2)}px vs ${widest.toFixed(2)}px`);
    }

    /** @returns {Promise<void>} */
    async function assertNarrowReset() {
        const idle = await railWidthAt(NARROW_W, 'is-idle', IDLE_GLYPH), widest = await railWidthAt(NARROW_W, 'is-live', WIDEST_DIGITS);
        ok(idle <= 1 && widest <= 1,
            `${NARROW_W}px: the narrow rung resets the seat's floor — read ${idle.toFixed(2)}px vs ${widest.toFixed(2)}px`);
    }

    /** @returns {Promise<void>} */
    async function checkRailSeatFloor() {
        await assertWideFloor();
        await assertNarrowReset();
        console.log('OK: checkRailSeatFloor');
    }

    /** @returns {{ host: HTMLElement, seat: HTMLElement }} */
    function steadyHost() {
        const host = document.createElement('header');
        host.className = 'hdr';
        host.innerHTML = `<div class="hdr-right"><span class="steady-probe">probe</span>${html({})}</div>`;
        document.body.append(host);
        return { host: host, seat: need(host.querySelector('.rt')) };
    }

    function checkSteadyProbe() {
        const { host, seat } = steadyHost();
        const boxes = assertSteady(seat);
        ok(boxes.every(box => box.neighbourLeft !== null),
            'steady: the probe host hands every pose a left neighbour — a missing probe makes the neighbour walk vacuous');
        ok(boxes.length === STEADY_POSES.length && seat.classList.contains('is-idle'),
            'steady: the walk reads every pose and hands the seat back in the one it found');
        host.remove();
        console.log('OK: checkSteadyProbe');
    }

    async function runSanityChecks() {
        checkSettledAndIdleLegs();
        checkLiveLeg();
        checkFreezeLeg();
        checkIdempotentRemount();
        checkRegistryHygiene();
        checkCrossPageEpoch();
        checkFailLoud();
        await checkNarrowRung();
        await checkRailSeatFloor();
        checkSteadyProbe();
        console.log('All runtimer sanity checks passed.');
    }

    if (ISOLATED_RUN) runSanityChecks();
})();
