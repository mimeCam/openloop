(function () {
    'use strict';

    // MARK: typedefs
    /** @typedef {{ key: 'running' | 'pass' | 'fail', pose: 'loading' | 'empty' | 'fail', title: string, chipTitle: string }} DoorState */
    /** @typedef {{ seat: string, rest: (state: DoorState) => void, stub: () => typeof fetch, checks: (() => void | Promise<void>)[], settle?: () => void | Promise<void> }} DoorSpec */
    /** @typedef {{ door: (spec: DoorSpec) => Promise<void>, mode: () => 'phone' | 'desktop', mustFind: (scope: ParentNode, selector: string, check: string) => HTMLElement, assertOnePainter: (selector: string, home: string, what: string) => void }} SanityKit */
    /** @typedef {{ view: string, scope: string, selector: string, script: string }} Guest */
    /** @typedef {{ match: string, payload: () => object }} Route */
    /** @typedef {{ onChange?: (view: string) => void }} SwitchOptions */
    /** @typedef {{ mount: (options?: SwitchOptions) => () => void, mountIn: (scope: ParentNode, options?: SwitchOptions) => () => void, mark: (scope: ParentNode, view: string) => void, countUnread: (scope: ParentNode, data: { instances: object[] }) => void }} SwitchKit */
    /** @typedef {Pick<Storage, 'getItem' | 'setItem'>} Store */
    /** @typedef {Record<string, unknown>} State */
    /** @typedef {{ read: () => State, patch: (partial: State) => void, stub: () => Store }} StateKit */
    /** @typedef {{ restore: (stored: unknown) => void }} IdeasPort */

    const PANE_KEY = 'data-view-pane';
    const PANE = `[${PANE_KEY}]`;
    const VIEW_ATTR = 'data-view';
    const SEAT_SELECTOR = `a[${VIEW_ATTR}]`;
    const RAIL = '.hdr';
    const RAIL_COUNT = 1;
    const RAIL_LEFT = '.hdr-left';
    const RAIL_RIGHT = '.hdr-right';
    const RAIL_RIGHT_ALIGN = 'flex-end'; // the chip rides the cluster's flex-end to the corner — its left edge is one x on every pane
    const CHIP_CLASS = '.countdown-chip';
    const CHIP_PAGE_MARGIN = '0px'; // the cluster's 8px gap is the whole spacing; a margin nudges the chip off the corner
    const BADGE_CLASS = '.running-badge';
    const TIMER_CLASS = '.rt';
    /** the classes the right cluster reads — everything else it holds is chrome, not a reading */
    const READING_SEATS = `${TIMER_CLASS}, ${BADGE_CLASS}`;
    const BRAND_SELECTOR = '.app-brand';
    const CENTRE = '.hdr-center';
    const RAIL_POSITION = 'sticky';
    const RAIL_TOP = '0px';
    const RAIL_LAYER = '100';
    const LAYOUT_TOLERANCE_PX = 1;
    const DARK_ROOM = 'room-dark';
    const HDR_VAR = '--hdr-h';
    const RAIL_RULE = /\.hdr\b|\.view-switch\b/;
    const CURRENT_MARK = 'aria-current="page"';
    const DOOR_SEAT = '#viewDoor';
    const COUNT_CLASS = 'vs-count';
    const LIST_SEAT = '#ideasList';
    const CONTENT_SEAT = '#content';
    const TAG_SEAT = '#queueTag';
    const CHIP_SEAT = '#refreshCountdown';
    const ENGINE_SEAT = '#engineBtn';
    const IDEAS_CARD = '.idea-card.cell';
    const INSTANCE_CARD = '.instance-row.cell';
    const TRAIL_TOGGLE = '.idea-steps-toggle';
    const TRAIL_REGION = '.idea-trail';
    const OPEN = 'open';
    const HOST_ID = 'host-1';
    const GHOST_ID = 'host-ghost';
    const NTF_STAGE = '.ntf-stage';
    const NTF_LIST = '#list';
    const NTF_DECK = '#filter-bar';
    const NTF_FILTER_INPUT = '#filter-input';
    const CARD_FILL = 'rgb(22, 24, 31)'; // .ntf-room --bg-card = .room-dark --cell-surface
    const CANVAS_DARK = 'rgb(15, 17, 23)'; // .ntf-room --bg-canvas
    const INK_LIGHT = 'rgb(26, 26, 46)'; // styles.css --text-primary
    const INK_DARK = 'rgb(240, 240, 245)'; // .ntf-room --text-primary
    const MUTED_INK = '#8e8ea0'; // .ntf-room --text-muted
    const PROJECTS_CARD_FILL = 'rgb(255, 255, 255)'; // the projects pane's cell on the light host
    const PAGE_PAPER = 'linear-gradient'; // styles.css paints the body
    const HOUSE_CORNER_PX = '10px'; // the house ladder's deck and row corner
    const SHEET_TOP_RADIUS = '0px';
    const SHEET_FREE_END_RADIUS = '16px';
    const ROOM_TYPE_PX = '14px'; // .ntf-room font-size
    const HOST_TYPE_PX = '16px'; // the host body's type scale
    const SEARCH_OPEN_CLASS = 'search-open';
    const SLASH_KEY = '/';
    const ESCAPE_KEY = 'Escape';
    const NOTIF_ROAD_LIMIT = 100; // notifications.js FETCH_LIMIT
    const CHIP_ACCENT_PROP = '--chip-accent';
    const TRANSPARENT_FILL = 'rgba(0, 0, 0, 0)';
    const WHITE_INK = 'rgb(255, 255, 255)';
    const NTF_CHIP_SEAT = '#ntf-refreshCountdown';
    const PHONE = 'phone';
    const DESKTOP = 'desktop';
    const IDEAS_VIEW = 'ideas';
    const INDEX_VIEW = 'index';
    const NOTIFICATIONS_VIEW = 'notifications';
    const UNKNOWN_VIEW = 'x';
    const BUTTON_SHEET = 'button.css';
    const TOKENS_SHEET = 'styles.css';
    const KIT_SHEETS = ['runningbadge.css', 'runtimer.css', 'cell.css', 'header.css', 'viewswitch.css', 'field.css'];
    /** @type {string[]} */
    const VIEW_SHEETS = ['ideas.css', 'notifications.css'];
    const HOST_SHEET = '(inline)';
    const RAIL_SCRIPT = 'header.js';
    const SWITCH_SCRIPT = 'viewswitch.js';
    const PAGE_SCRIPT = 'new.js';
    const SANITY_PARAM = 'sanity';
    const ENGINE_ENDPOINT = '/engine';
    const NOTIFICATIONS_ENDPOINT = '/notifications';
    const INSTANCES_ENDPOINT = '/api/instances';
    const IDEAS_ENDPOINT = '/api/ideas';
    const CHIP_TITLE = 'Self-check — hermetic poll';
    const HERMETIC_INSTANCE_PATH = '/proj/x';
    const SETTLE_MS = 2000;
    const TEXT_CAP = 120;
    const HTTP_OK = 200;
    const HTTP_FAIL = 500;
    const PRIMARY_BUTTON = 0;
    const DISPLAY_NONE = 'none';
    // 'instant' overrides whatever scroll-behavior a sheet may declare — a view opens at its top on the click's own frame
    const PAGE_OPEN_SCROLL = /** @type {ScrollToOptions} */ ({ top: 0, behavior: 'instant' });

    // MARK: the tables
    const EMBEDDED_VIEWS = [IDEAS_VIEW, INDEX_VIEW, NOTIFICATIONS_VIEW];
    /** what each pane's right cluster reads, in order — the timer leads the badge, and the ideas pane wears neither */
    /** @type {{ [view: string]: string[] | undefined }} */
    const CLUSTER_SEATS = {
        [IDEAS_VIEW]: [],
        [INDEX_VIEW]: ['running-timer', 'running-badge'],
        [NOTIFICATIONS_VIEW]: ['ntf-running-timer', 'ntf-running-badge'],
    };
    /** @type {Record<string, string>} */
    const VIEW_TITLES = {
        [IDEAS_VIEW]: 'openloop — idea queue',
        [INDEX_VIEW]: 'openloop — projects',
        [NOTIFICATIONS_VIEW]: 'openloop — notifications',
    };
    /** @type {Guest[]} */
    const GUESTS = [
        { view: IDEAS_VIEW, scope: LIST_SEAT, selector: IDEAS_CARD, script: 'ideas.js' },
        { view: INDEX_VIEW, scope: CONTENT_SEAT, selector: INSTANCE_CARD, script: 'app.js' },
        { view: NOTIFICATIONS_VIEW, scope: NTF_LIST, selector: '.notif.cell', script: 'notifications.js' },
    ];
    // the first stem a URL contains wins — /notifications precedes /api/instances, whose stem its scoped road also contains
    /** @type {Route[]} */
    const ROUTES = [
        { match: ENGINE_ENDPOINT, payload: () => ({ paused: false }) },
        { match: NOTIFICATIONS_ENDPOINT, payload: notifFixture },
        { match: INSTANCES_ENDPOINT, payload: () => ({ instances: [] }) },
        { match: IDEAS_ENDPOINT, payload: queueFixture },
    ];
    /** @type {[string, string][]} */
    const ORDER_PINS = [['lang.js', 'app.js'], ['agetime.js', 'runtimer.js'], ['state.js', 'new.js']];
    const GUEST_SCRIPTS = GUESTS.map(guest => guest.script);

    const sanityKit = /** @type {Window & { OpenLoopSanity: SanityKit }} */ (/** @type {unknown} */ (window)).OpenLoopSanity;
    const switchKit = /** @type {Window & { OpenLoopViewSwitch: SwitchKit }} */ (/** @type {unknown} */ (window)).OpenLoopViewSwitch;
    const stateKit = /** @type {Window & { OpenLoopState: StateKit }} */ (/** @type {unknown} */ (window)).OpenLoopState;
    if (!sanityKit) throw new Error('new: sanity.js failed to load — the mirror is required wiring, not an optional skin');
    if (!switchKit) throw new Error('new: viewswitch.js failed to load — the switch is required wiring, not an optional skin');
    if (!stateKit) throw new Error('new: state.js failed to load — the memory is required wiring, not an optional skin');

    const doorSeat = mustFind(DOOR_SEAT);
    const tagEl = mustFind(TAG_SEAT);
    const chipEl = mustFind(CHIP_SEAT);
    const engineEl = mustFind(ENGINE_SEAT);
    GUESTS.forEach(guest => mustFind(guest.scope));

    // MARK: the swap
    /** @param {string} view @returns {string} */
    function paneSelector(view) { return `[${PANE_KEY}="${view}"]`; }

    /** @param {string} view @returns {boolean} */
    function isEmbedded(view) { return hasIn(document, paneSelector(view)); }

    /** @returns {HTMLElement[]} */
    function panes() { return /** @type {HTMLElement[]} */ ([...document.querySelectorAll(PANE)]); }

    /** @param {string} view @returns {HTMLElement[]} */
    function regionsOf(view) { return /** @type {HTMLElement[]} */ ([...document.querySelectorAll(paneSelector(view))]); }

    /** @param {string} lit @returns {string[]} */
    function unlitViews(lit) { return EMBEDDED_VIEWS.filter(view => view !== lit); }

    /** @param {string} selector @returns {HTMLElement} */
    function mustFind(selector) { return sanityKit.mustFind(document, selector, 'new'); }

    /** @param {string} view */
    function show(view) {
        assertEmbedded(view);
        panes().forEach(pane => { pane.hidden = pane.dataset.viewPane !== view; });
        document.title = titleOf(view);
        window.scrollTo(PAGE_OPEN_SCROLL);
    }

    /** @param {string} view */
    function assertEmbedded(view) {
        if (isEmbedded(view)) return;
        throw new Error(`swap: the named view owns a pane — read '${view}', or every pane hides`);
    }

    /** @param {string} view @returns {string} */
    function titleOf(view) {
        const title = VIEW_TITLES[view];
        if (title !== undefined) return title;
        throw new Error(`swap: ${view} carries no tab name — add its row to VIEW_TITLES`);
    }

    /** @param {never} value */
    function unhandled(value) { throw new Error(`new: no effect for this case — ${JSON.stringify(value)}`); }

    // MARK: the memory
    /** @returns {string} */
    function restoreView() {
        const view = stateKit.read().view;
        const remembered = typeof view === 'string' && EMBEDDED_VIEWS.includes(view) ? view : IDEAS_VIEW;
        console.assert(EMBEDDED_VIEWS.includes(remembered), `memory: the restore names an embedded view — read '${remembered}'`);
        return remembered;
    }

    /** @param {string} view */
    function land(view) {
        assertEmbedded(view);
        stateKit.patch({ view });
        console.assert(stateKit.read().view === view, `memory: land() wrote ${view} to the model — read '${String(stateKit.read().view)}'`);
        show(view);
    }

    /** @param {string} view */
    function markThenLand(view) {
        switchKit.mark(document, view);
        land(view);
    }

    // TODO(scroll policy): `history.scrollRestoration` reads 'auto' on this page — Chrome's own offset is a second memory beside `state.js`'s, and it may re-apply itself after a landing (a frame reload measured no fight: the landing held rail + 16 for 600ms after it). 'manual' at boot is the consistent end state — one line here plus a door pin, the host owner's call.
    function bootLanding() { markThenLand(restoreView()); }

    // MARK: the hermetic road
    const FIXTURE_IDEA = {
        id: HOST_ID,
        text: 'One hermetic idea: the host hands the guest a queue it can paint.',
        workflow_id: 'w',
        created_at: 100,
        instance_id: HERMETIC_INSTANCE_PATH,
        state: 'idle',
    };
    // two micro-tasks: ideas.js cuts the newest onto the strip, so only the second one grows the card's trail door
    const FIXTURE_STEPS = [
        { id: `${HOST_ID}-a`, task: 'Wire the hermetic door' },
        { id: `${HOST_ID}-b`, task: 'Prove the memory' },
    ];

    function queueFixture() {
        return {
            ideas: [{ ...FIXTURE_IDEA, steps: FIXTURE_STEPS.length, mini_subtasks: FIXTURE_STEPS }],
            paused: [],
            done: [],
            running: [],
            engine_paused: false,
            project_pauses: {},
        };
    }

    function notifFixture() {
        return {
            items: [{
                id: 'host-ntf-1',
                kind: 'node_run',
                instance_path: HERMETIC_INSTANCE_PATH,
                node_id: 'n1',
                title: 'One hermetic notification: the host hands the guest a row it can paint.',
                prompt: null,
                success: true,
                took: 12,
                ended_at: 1735689600,
                read: true,
            }],
        };
    }

    /** @param {RequestInfo | URL} url @returns {object} */
    function routeFor(url) {
        const hit = ROUTES.find(route => String(url).includes(route.match));
        if (hit === undefined) throw new Error(`stub: no route for ${url} — a guest asked the network for something the door never pinned`);
        return hit.payload();
    }

    /** @returns {typeof fetch} */
    function hermeticFetch() {
        // a fresh function every call — sanity.js refuses a stub that === window.fetch; notifications.js reads the body as text
        return /** @type {typeof fetch} */ (/** @type {unknown} */ ((/** @type {RequestInfo | URL} */ url) => Promise.resolve({
            ok: true, status: HTTP_OK, json: async () => routeFor(url), text: async () => JSON.stringify(routeFor(url))
        })));
    }

    function stripSanityBeforeTheGuestParses() {
        const url = new URL(window.location.href);
        url.searchParams.delete(SANITY_PARAM);
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
        console.assert(!window.location.search.includes(SANITY_PARAM),
            `door: ?${SANITY_PARAM} left the address bar before a guest parsed (read '${window.location.search}')`);
    }

    /** @returns {Promise<void>} */
    async function settleGuests() {
        await Promise.all(GUESTS.map(settleGuest));
    }

    /** @param {Guest} guest @returns {Promise<void>} */
    function settleGuest(guest) { return settleWhen(mustFind(guest.scope), guest.selector); }

    /** @param {HTMLElement} scope @param {string} selector @returns {Promise<void>} */
    function settleWhen(scope, selector) {
        if (hasIn(scope, selector)) return Promise.resolve();
        // never a rAF here — the gate's virtual clock yields two frames per load
        return new Promise(/** @param {() => void} resolve */ resolve => {
            const observer = new MutationObserver(() => { if (hasIn(scope, selector)) { observer.disconnect(); resolve(); } });
            window.setTimeout(() => { observer.disconnect(); resolve(); }, SETTLE_MS);
            observer.observe(scope, { childList: true, subtree: true });
        });
    }

    /** @param {ParentNode} scope @param {string} selector @returns {boolean} */
    function hasIn(scope, selector) { return scope.querySelector(selector) !== null; }

    /** @param {DoorState} state */
    function restChrome(state) {
        console.assert(typeof state.chipTitle === 'string', 'door: a rest state carries a chip title — the chip would print undefined');
        chipEl.title = CHIP_TITLE;
        engineEl.hidden = true;
        tagEl.textContent = restTitle(state);
    }

    /** @param {DoorState} state @returns {string} */
    function restTitle(state) {
        if (typeof state.title === 'string') return state.title;
        throw new Error('door: a rest state carries a title — the tag would print undefined');
    }

    // MARK: the door's checks
    function checkRailMount() {
        const rail = needRail(), cs = getComputedStyle(rail);
        console.assert(document.body.firstElementChild === rail, 'rail: the rail is body\'s first element child — the pane swaps under a steady horizon');
        console.assert(cs.position === RAIL_POSITION && cs.top === RAIL_TOP && cs.zIndex === RAIL_LAYER,
            `rail: sticky at the top, layer ${RAIL_LAYER} — read ${cs.position} ${cs.top} ${cs.zIndex}`);
        console.assert(!rail.classList.contains(DARK_ROOM), 'rail: the all-in-one page wears the light room');
        assertHorizonWhereTheDesignPromisesIt();
        assertRailInkHolds();
        console.log('OK: checkRailMount');
    }

    function assertRailInkHolds() {
        const inks = perView(() => getComputedStyle(needRail()).backgroundColor);
        console.assert(inks.every(ink => ink === inks[0]), `rail: the rail never changes room — read ${inks.join(' vs ')}`);
    }

    function assertHorizonWhereTheDesignPromisesIt() {
        const mode = sanityKit.mode();
        switch (mode) {
            case DESKTOP: assertHorizonHolds(); return;
            case PHONE: return; // the phone ladder's rows are content-height — equalising them is a .hdr-left rule in the kit, not a proof here
        }
        unhandled(mode);
    }

    function assertHorizonHolds() {
        const heights = perView(railHeightUnder);
        console.assert(heights.every(height => height === heights[0]), `rail: one horizon for every view — read ${heights.join('px vs ')}px`);
    }

    /** @returns {number} */
    function railHeightUnder() { return needRail().offsetHeight; }

    /** @returns {HTMLElement} */
    function needRail() {
        const rails = document.querySelectorAll(RAIL).length;
        console.assert(rails === RAIL_COUNT, `rail: exactly one ${RAIL} — read ${rails}`);
        return sanityKit.mustFind(document, RAIL, 'rail');
    }

    function checkPanes() {
        const lit = currentViews(document).join();
        EMBEDDED_VIEWS.forEach(assertViewOwnsItsRegions);
        console.assert(panes().every(namesAnEmbeddedView), 'panes: every marked region names an embedded view — a stray name swaps nothing');
        console.assert(EMBEDDED_VIEWS.every(isEmbedded), 'panes: every embedded view owns a region — a name with no markup is a lie');
        console.assert(panes().every(pane => pane.closest(CENTRE) === null), 'panes: the centre is chrome — no view region lives inside it');
        assertLitViewShows(lit);
        assertOneStage();
        console.log('OK: checkPanes');
    }

    /** @param {HTMLElement} pane @returns {boolean} */
    function namesAnEmbeddedView(pane) {
        const view = pane.dataset.viewPane;
        return view !== undefined && EMBEDDED_VIEWS.includes(view);
    }

    /** @param {string} view */
    function assertViewOwnsItsRegions(view) {
        const regions = regionsOf(view);
        console.assert(regions.some(region => region.matches(RAIL_LEFT)) && regions.some(region => region.matches(RAIL_RIGHT)),
            `panes: ${view} owns a ${RAIL_LEFT} and a ${RAIL_RIGHT} seat — read ${regions.map(region => region.className).join(', ')}`);
        console.assert(regions.some(region => region.closest(RAIL) === null), `panes: ${view} owns a body region outside the rail`);
    }

    /** @param {string} lit */
    function assertLitViewShows(lit) {
        console.assert(EMBEDDED_VIEWS.includes(lit), `panes: the lit seat names an embedded view — read '${lit}'`);
        console.assert(onlyViewShows(lit), `panes: ${lit}'s regions are visible and every unlit view's are hidden`);
    }

    /** @param {string} lit @returns {boolean} */
    function onlyViewShows(lit) {
        return regionsOf(lit).every(pane => !pane.hidden)
            && unlitViews(lit).every(view => regionsOf(view).every(pane => pane.hidden));
    }

    function assertOneStage() {
        const widths = perView(view => stageOf(view).getBoundingClientRect().width);
        const insets = perView(view => insetOf(stageOf(view)));
        const sameStage = widths.every(width => Math.abs(width - widths[0]) <= LAYOUT_TOLERANCE_PX) && insets.every(inset => inset === insets[0]);
        console.assert(sameStage, `panes: one stage, one inset — read ${EMBEDDED_VIEWS.map((view, i) => `${view} ${widths[i]}px ${insets[i]}`).join(' vs ')}`);
    }

    /** @param {string} view @returns {HTMLElement} */
    function stageOf(view) {
        const stage = regionsOf(view).find(region => region.closest(RAIL) === null);
        if (!stage) throw new Error(`panes: ${view} owns a body region — the stage has nothing to measure`);
        return stage;
    }

    /** @param {HTMLElement} stage @returns {string} */
    function insetOf(stage) {
        const cs = getComputedStyle(stage);
        return `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`;
    }

    /** @template T @param {(view: string) => T} read @returns {T[]} */
    function perView(read) {
        const landing = landingView();
        const readings = EMBEDDED_VIEWS.map(view => { show(view); return read(view); });
        show(landing);
        console.assert(readings.length === EMBEDDED_VIEWS.length, 'panes: one reading per view — a skipped view reads as a pass');
        return readings;
    }

    /** @returns {string} */
    function landingView() {
        const lit = currentViews(document);
        console.assert(lit.length === 1, `panes: the nav marks exactly one landing view — read '${lit.join("', '")}'`);
        const [landing] = lit;
        if (landing !== undefined) return landing;
        throw new Error('panes: the nav marks one landing view — the door has nothing to hand back');
    }

    function checkSheetOrder() {
        const sheets = sheetOrder();
        console.assert(precedes(sheets, BUTTON_SHEET, TOKENS_SHEET),
            `sheets: ${BUTTON_SHEET} precedes ${TOKENS_SHEET} — the light :root tokens win (got ${sheets.join(' → ')})`);
        VIEW_SHEETS.forEach(face => assertKitBeforeFace(sheets, face));
        VIEW_SHEETS.forEach(face => console.assert(precedes(sheets, face, HOST_SHEET),
            `sheets: ${face} precedes the host's rule (got ${sheets.join(' → ')})`));
        assertNoRailRules(hostRules(), 'host sheet');
        VIEW_SHEETS.forEach(assertViewSheetCarriesNoRailRules);
        console.log('OK: checkSheetOrder');
    }

    /** @param {string[]} sheets @param {string} face */
    function assertKitBeforeFace(sheets, face) {
        const late = KIT_SHEETS.filter(sheet => !precedes(sheets, sheet, face));
        console.assert(late.length === 0, `sheets: the kit precedes ${face} — late: ${late.join(', ')} (got ${sheets.join(' → ')})`);
    }

    function checkScriptOrder() {
        const scripts = scriptOrder();
        assertKitsLoadBeforeThePage(scripts);
        assertGuestsLoadAfterThePage(scripts);
        assertTheDoorLeftTheAddressBar();
        console.log('OK: checkScriptOrder');
    }

    /** @param {string[]} scripts */
    function assertKitsLoadBeforeThePage(scripts) {
        console.assert(precedes(scripts, RAIL_SCRIPT, PAGE_SCRIPT) && precedes(scripts, SWITCH_SCRIPT, PAGE_SCRIPT),
            `scripts: the rail and the switch load before ${PAGE_SCRIPT} (got ${scripts.join(' → ')})`);
    }

    /** @param {string[]} scripts */
    function assertGuestsLoadAfterThePage(scripts) {
        console.assert(GUEST_SCRIPTS.every(guest => precedes(scripts, PAGE_SCRIPT, guest)),
            `scripts: ${PAGE_SCRIPT} precedes every guest (${GUEST_SCRIPTS.join(', ')}) — the strip runs before a guest parses (got ${scripts.join(' → ')})`);
        console.assert(ORDER_PINS.every(([before, after]) => precedes(scripts, before, after)),
            `scripts: the boot-hard orderings hold — ${ORDER_PINS.map(pair => pair.join(' before ')).join('; ')} (got ${scripts.join(' → ')})`);
    }

    function assertTheDoorLeftTheAddressBar() {
        console.assert(!window.location.search.includes(SANITY_PARAM),
            `door: ?${SANITY_PARAM} is gone from the address bar — the guest read no door of its own (read '${window.location.search}')`);
    }

    function checkCentre() {
        const rail = needRail(), centre = sanityKit.mustFind(rail, CENTRE, 'rail slot');
        assertCentre(rail, centre);
        console.log('OK: checkCentre');
    }

    /** @param {HTMLElement} rail @param {HTMLElement} centre */
    function assertCentre(rail, centre) {
        const widthMode = sanityKit.mode();
        switch (widthMode) {
            case PHONE: assertLadder(rail, centre, currentViews(document).join()); return;
            case DESKTOP: assertMidline(centre); return;
        }
        unhandled(widthMode);
    }

    /** @param {HTMLElement} centre */
    function assertMidline(centre) {
        const rect = centre.getBoundingClientRect(), mid = window.innerWidth / 2;
        console.assert(centre.childElementCount === 1 && Math.abs((rect.left + rect.right) / 2 - mid) <= LAYOUT_TOLERANCE_PX,
            `centre: the switch sits on the page midline (${mid}) — the same x on every page (read ${rect.left}–${rect.right})`);
    }

    /** @param {HTMLElement} rail @param {HTMLElement} centre @param {string} lit */
    function assertLadder(rail, centre, lit) {
        const gap = rowGapOf(rail);
        const l = litSlot(rail, RAIL_LEFT, lit).getBoundingClientRect();
        const r = litSlot(rail, RAIL_RIGHT, lit).getBoundingClientRect();
        const c = centre.getBoundingClientRect();
        console.assert(Math.abs(c.top - l.bottom - gap) <= LAYOUT_TOLERANCE_PX && Math.abs(r.top - c.bottom - gap) <= LAYOUT_TOLERANCE_PX,
            `centre: phone reads left · centre · right one row-gap apart (${gap}px) — the switch takes the middle row`);
    }

    /** @param {HTMLElement} rail @param {string} slot @param {string} lit @returns {HTMLElement} */
    function litSlot(rail, slot, lit) { return sanityKit.mustFind(rail, `${slot}${paneSelector(lit)}`, 'rail slot'); }

    /** @param {HTMLElement} rail @returns {number} */
    function rowGapOf(rail) {
        const declared = getComputedStyle(rail).rowGap, gap = parseFloat(declared);
        if (Number.isNaN(gap)) throw new Error(`rail: the phone rail declares no numeric row-gap — read '${declared}'`);
        return gap;
    }

    // one corner for every pane: the chip closes the right cluster, so a swap rotates the clusters behind a still chip
    function checkChipSeats() {
        const clusters = document.querySelectorAll(`${RAIL} ${RAIL_RIGHT}${PANE}`);
        console.assert(clusters.length === EMBEDDED_VIEWS.length,
            `chip: every right cluster belongs to a declared pane — read ${clusters.length}, want ${EMBEDDED_VIEWS.length}`);
        EMBEDDED_VIEWS.forEach(assertChipClosesItsPane);
        console.log(`OK: checkChipSeats (${EMBEDDED_VIEWS.length} panes)`);
    }

    /** @param {string} view */
    function assertChipClosesItsPane(view) {
        const seat = `${RAIL} ${RAIL_RIGHT}${paneSelector(view)}`, slot = mustFind(seat);
        // scoped to this pane's own cluster: a chip that drifted is markup drift, so the lookup names it — a wider search would seat the stray and read green
        const chip = sanityKit.mustFind(slot, CHIP_CLASS, `${view}'s right cluster`);
        const align = getComputedStyle(slot).justifyContent, margin = getComputedStyle(chip).marginLeft, closes = slot.lastElementChild === chip;
        const chips = slot.querySelectorAll(CHIP_CLASS);
        console.assert(chips.length === 1, `chip: one poll chip per pane — read ${chips.length} in ${seat}`);
        console.assert(closes && align === RAIL_RIGHT_ALIGN && margin === CHIP_PAGE_MARGIN,
            `chip: ${view}'s poll chip closes the right cluster, carried by its ${RAIL_RIGHT_ALIGN} alignment — read last child ${closes} in ${seat}, ${align}, margin ${margin}`);
    }

    function checkClusterSeats() {
        EMBEDDED_VIEWS.forEach(assertClusterSeats);
        console.log(`OK: checkClusterSeats (${EMBEDDED_VIEWS.length} panes)`);
    }

    /** @param {string} view */
    function assertClusterSeats(view) {
        const want = CLUSTER_SEATS[view];
        if (want === undefined) throw new Error(`rail: ${view} has no row in CLUSTER_SEATS — a new view decides what its right cluster reads, by name`);
        const worn = [...mustFind(`${RAIL} ${RAIL_RIGHT}${paneSelector(view)}`).querySelectorAll(READING_SEATS)].map(seat => seat.id);
        console.assert(worn.join(' · ') === want.join(' · '),
            `rail: ${view}'s right cluster reads ${want.join(' · ') || 'no reading seat'} — read ${worn.join(' · ') || 'none'}`);
    }

    /** matches() reads selectors, never visibility — the hidden projects pane needs no swap */
    function checkBrandSources() {
        sanityKit.assertOnePainter(BRAND_SELECTOR, TOKENS_SHEET, 'brand sources');
    }

    function checkSwapDecision() {
        assertEverySeatIsEmbedded();
        assertEveryPaneHasASeat();
        console.log(`OK: checkSwapDecision (${seatViews().length} seats, ${EMBEDDED_VIEWS.length} panes)`);
    }

    /** @returns {string[]} */
    function seatViews() {
        const seats = /** @type {NodeListOf<HTMLElement>} */ (/** @type {unknown} */ (document.querySelectorAll(`${RAIL} ${SEAT_SELECTOR}`)));
        return [...seats].map(viewOf);
    }

    function assertEverySeatIsEmbedded() {
        const stray = seatViews().filter(view => !EMBEDDED_VIEWS.includes(view));
        console.assert(stray.length === 0,
            `swap: every nav seat names an embedded view (${EMBEDDED_VIEWS.join(', ')}) — no click reaches a show() that throws (read ${stray.join(', ')})`);
    }

    function assertEveryPaneHasASeat() {
    const unreachable = EMBEDDED_VIEWS.filter(view => !seatViews().includes(view));
    console.assert(unreachable.length === 0, `swap: every embedded view owns a nav seat — no pane is unreachable (read ${unreachable.join(', ')})`);
    }

    function checkSwapShowOnADetachedHost() {
        hidePanes();
        assertPanesComputeHidden();
        const legs = directedPairs(EMBEDDED_VIEWS);
        legs.forEach(([from, to]) => assertSwapLeg(from, to));
        assertLandingViewRestored();
        console.log(`OK: checkSwapShowOnADetachedHost (${legs.length} legs)`);
    }

    /** @param {string[]} views @returns {[string, string][]} */
    function directedPairs(views) {
        const pairs = views.flatMap(from => views.filter(to => to !== from).map(to => /** @type {[string, string]} */ ([from, to])));
        console.assert(pairs.every(([from, to]) => from !== to), 'swap: every leg crosses two views — a self-leg proves nothing');
        return pairs;
    }

    /** @param {string} from @param {string} to */
    function assertSwapLeg(from, to) {
        const host = mountedProbe(from);
        clickSeat(host, to);
        console.assert(regionsOf(to).length > 0 && regionsOf(from).length > 0,
            `swap: both ends of the ${from} → ${to} leg own regions — an empty every() reads as a pass`);
        assertViewLit(host, to, 'swap');
    }

    function assertLandingViewRestored() {
        const landing = landingView();
        show(landing);
        console.assert(onlyViewShows(landing), `swap: the proof restored the landing view — ${landing} lit, every other pane hidden again`);
        console.assert(currentViews(document).join() === landing, 'swap: the real nav keeps its own mark — no live seat was clicked under the door');
    }

    // MARK: the count's proof
    const PROBE_COUNT = 3;

    /** @param {Element | null} el @returns {string} */
    function classOf(el) { return el?.getAttribute('class') ?? 'no class'; }

    /** @returns {HTMLElement} */
    function countSeat() { return mustFind(`${RAIL} .${COUNT_CLASS}`); }

    function checkTheCountSurvivesTheSwap() {
        const landing = landingView(), saved = stateKit.read();
        assertTheGuestsLeftTheSeatAtRest();
        assertTheSwapKeepsTheCount(countSeat());
        switchKit.countUnread(document, { instances: [] });
        restoreLanding(landing, saved);
        console.log('OK: checkTheCountSurvivesTheSwap');
    }

    /** @param {HTMLElement} count */
    function assertTheSwapKeepsTheCount(count) {
        switchKit.countUnread(document, { instances: [{ unreadNotifications: PROBE_COUNT }] });
        show(NOTIFICATIONS_VIEW);
        console.assert(countSeat() === count && !count.hidden && count.textContent === String(PROBE_COUNT),
            `count: the swap kept the badge and its digits — read '${countSeat().textContent}' on ${classOf(countSeat())}`);
    }

    function assertTheGuestsLeftTheSeatAtRest() {
        const count = countSeat();
        console.assert(count.hidden && count.textContent === '',
            `count: every guest left the seat at rest after its own poll — read '${count.textContent}'`);
    }

    /** @param {string} landing @param {State} saved */
    function restoreLanding(landing, saved) {
        stateKit.patch(saved);
        bootLanding();
        console.assert(currentViews(document).join() === landing, `count: the leg hands the landing back — read '${currentViews(document).join()}'`);
        console.assert(canonicalOf(stateKit.read()) === canonicalOf(saved), `count: the leg leaves the model as it found it — read '${canonicalOf(stateKit.read())}'`);
    }

    // MARK: the memory's proof
    /** @type {[string, string][]} */
    const LANDING_LEGS = [
        [NOTIFICATIONS_VIEW, NOTIFICATIONS_VIEW],
        [UNKNOWN_VIEW, IDEAS_VIEW],
    ];

    function checkLandingMemory() {
        const landing = landingView();
        const saved = stateKit.read();
        assertTheSwitchKeepsTheMemory(landing);
        LANDING_LEGS.forEach(([stored, landsOn]) => assertTheBootLandsOn(stored, landsOn));
        stateKit.patch(saved);
        bootLanding();
        console.assert(canonicalOf(stateKit.read()) === canonicalOf(saved), `memory: the check leaves the model as it found it — read '${canonicalOf(stateKit.read())}'`);
        console.log('OK: checkLandingMemory');
    }

    /** @param {State} model @returns {string} */
    function canonicalOf(model) { return JSON.stringify(Object.keys(model).sort().map(key => [key, model[key]])); }

    /** @param {string} landing */
    function assertTheSwitchKeepsTheMemory(landing) {
        const host = mountedProbe(landing, land);
        clickSeat(host, NOTIFICATIONS_VIEW);
        console.assert(stateKit.read().view === NOTIFICATIONS_VIEW, `memory: a seat click writes the model — read '${String(stateKit.read().view)}'`);
        console.assert(currentViews(host).join() === NOTIFICATIONS_VIEW, `memory: exactly one mark in the probe, on the clicked seat — read ${currentViews(host).join()}`);
        show(landing);
        console.assert(stateKit.read().view === NOTIFICATIONS_VIEW, `memory: show() writes nothing — only land() does (read '${String(stateKit.read().view)}')`);
    }

    /** @param {string} stored @param {string} landsOn */
    function assertTheBootLandsOn(stored, landsOn) {
        stateKit.patch({ view: stored });
        bootLanding();
        assertViewLit(document, landsOn, 'memory');
        console.assert(stateKit.read().view === landsOn, `memory: a boot on '${stored}' lands on ${landsOn} and heals the model — read '${String(stateKit.read().view)}'`);
    }

    /** @param {ParentNode} scope @param {string} view @param {string} what */
    function assertViewLit(scope, view, what) {
        console.assert(onlyViewShows(view), `${what}: ${view}'s regions are visible and every other view's are hidden`);
        console.assert(currentViews(scope).join() === view, `${what}: exactly one mark, on ${view} — read ${currentViews(scope).join()}`);
        console.assert(document.title === titleOf(view), `${what}: the tab names ${view} — read '${document.title}'`);
    }

    // MARK: the open cards' proof — the twin of the landing's: the model is saved, the legs run, the landing comes back
    /** @type {[unknown, string[]][]} */
    const OPEN_LEGS = [
        [[HOST_ID], [HOST_ID]],
        [[], []],
        [[HOST_ID, HOST_ID], [HOST_ID]],
    ];
    /** @type {unknown[]} */
    const OPEN_GARBAGE = ['x', { a: 1 }, [1]];
    // left open on purpose — the fixture card is the feature's face in the gate's screenshots
    const LEFT_OPEN = [HOST_ID];
    /** @type {string} */
    let clickedFace = '';

    async function checkOpenCardsMemory() {
        const port = ideasPortOf();
        const landing = landingView(), saved = stateKit.read();
        show(IDEAS_VIEW);
        assertTheToggleWrites();
        assertTheRestoreLegs(port);
        await assertAPollKeepsAndPrunes(port);
        await assertTheRevealLegs(port);
        restoreTheLanding(port, landing, saved);
        console.log('OK: checkOpenCardsMemory');
    }

    /** @returns {IdeasPort} */
    function ideasPortOf() {
        const port = /** @type {Window & { OpenLoopIdeas?: IdeasPort }} */ (/** @type {unknown} */ (window)).OpenLoopIdeas;
        if (port) return port;
        throw new Error('memory: ideas.js published no restore port — the guest failed to parse');
    }

    function assertTheToggleWrites() {
        clickOn(freshTrailToggle());
        clickedFace = cardOf().innerHTML;
        console.assert(openModel() === JSON.stringify([HOST_ID]), `memory: a click opens the card and writes the model — read '${openModel()}'`);
        assertTheCardReads(true);
        clickOn(freshTrailToggle());
        console.assert(openModel() === '[]', `memory: a second click closes the card and empties the model — read '${openModel()}'`);
        assertTheCardReads(false);
    }

    /** @param {IdeasPort} port */
    function assertTheRestoreLegs(port) {
        OPEN_LEGS.forEach(([stored, open]) => assertTheRestoreLandsOn(port, stored, open));
        OPEN_GARBAGE.forEach(stored => assertGarbageHealsClosed(port, stored));
    }

    /** @param {IdeasPort} port @param {unknown} stored @param {string[]} open */
    function assertTheRestoreLandsOn(port, stored, open) {
        stateKit.patch({ [OPEN]: stored });
        port.restore(stored);
        assertTheCardReads(open.length > 0);
        console.assert(openModel() === JSON.stringify(open), `memory: a restore of '${JSON.stringify(stored)}' lands on '${JSON.stringify(open)}' and heals the model — read '${openModel()}'`);
        if (open.length > 0) console.assert(cardOf().innerHTML === clickedFace, 'memory: a restored card is the clicked card, markup for markup — two origins, one face');
    }

    /** @param {IdeasPort} port @param {unknown} stored */
    function assertGarbageHealsClosed(port, stored) {
        stateKit.patch({ [OPEN]: stored });
        const { wounds } = woundsDuring(() => port.restore(stored));
        assertTheCardReads(false);
        console.assert(wounds === 1 && openModel() === '[]', `memory: a corrupt record '${JSON.stringify(stored)}' heals closed under one named wound — read '${openModel()}', ${wounds} wound(s)`);
    }

    // the door's sink would read a deliberate wound as a red suite — count it instead
    /** @template T @param {() => T} body @returns {{ answer: T, wounds: number }} */
    function woundsDuring(body) {
        const real = console.assert; let wounds = 0;
        console.assert = ok => { if (!ok) wounds += 1; };
        try { return { answer: body(), wounds }; } finally { console.assert = real; }
    }

    /** @param {IdeasPort} port @returns {Promise<void>} */
    async function assertAPollKeepsAndPrunes(port) {
        port.restore([HOST_ID, GHOST_ID]);
        const toggle = freshTrailToggle();
        toggle.dataset.sentinel = 'alive';
        await pollTheGuest();
        assertTheCardReads(true);
        console.assert(toggle.dataset.sentinel === 'alive' && openModel() === JSON.stringify([HOST_ID]),
            `memory: a poll keeps the live card open, re-injects nothing and prunes the vanished id — read '${openModel()}'`);
    }

    /** one guest poll — never a rAF: the gate's virtual clock yields two frames per load @returns {Promise<void>} */
    async function pollTheGuest() {
        document.dispatchEvent(new Event('visibilitychange'));
        await nextMacrotask();
    }

    /** @returns {Promise<void>} */
    function nextMacrotask() { return new Promise(resolve => { window.setTimeout(resolve, 0); }); }

    // MARK: the landing reveal's proof — the memory's other half: a restored card is brought into view under the rail, once, and never by a still poll
    /** @type {[unknown, boolean][]} — [stored, landsOnCard] */
    const REVEAL_LEGS = [
        [[HOST_ID], true],
        [[HOST_ID, GHOST_ID], true], // a ghost beside a live id never cancels the landing
        [[GHOST_ID], false],
        [[], false],
    ];

    /** @param {IdeasPort} port @returns {Promise<void>} */
    async function assertTheRevealLegs(port) {
        await withTheCardBelowTheFold(async () => {
            for (const [stored, landsOnCard] of REVEAL_LEGS) await assertTheRevealLeg(port, stored, landsOnCard);
            await assertAGarbageRecordMovesNoPage(port);
            await assertAFailedPaintSpendsTheAttempt(port);
        });
    }

    /** @param {() => Promise<void>} body @returns {Promise<void>} */
    async function withTheCardBelowTheFold(body) {
        const list = mustFind(LIST_SEAT), block = list.style.marginBlock;
        list.style.marginBlock = `${window.innerHeight}px`; // both margins: a top margin alone clamps the landing short of the arithmetic
        try { await body(); } finally { list.style.marginBlock = block; window.scrollTo(PAGE_OPEN_SCROLL); }
    }

    /** @param {IdeasPort} port @param {unknown} stored @param {boolean} landsOnCard @returns {Promise<void>} */
    async function assertTheRevealLeg(port, stored, landsOnCard) {
        window.scrollTo(PAGE_OPEN_SCROLL);
        assertTheCardStartsBelowTheFold();
        port.restore(stored);
        await pollTheGuest();
        assertThePageLanded(landsOnCard);
        if (landsOnCard) await assertAStillPollKeepsThePage();
    }

    function assertTheCardStartsBelowTheFold() {
        const top = cardOf().getBoundingClientRect().top;
        console.assert(top >= window.innerHeight,
            `reveal: the card starts below the fold — read top ${top} in a ${window.innerHeight}px viewport (an in-view card would pass with no feature)`);
    }

    /** @param {boolean} landsOnCard */
    function assertThePageLanded(landsOnCard) {
        if (landsOnCard) assertTheCardIsUnderTheRail();
        else assertNothingMovedThePage();
    }

    function assertTheCardIsUnderTheRail() {
        const top = cardOf().getBoundingClientRect().top, rail = needRail().offsetHeight;
        console.assert(top >= rail && top < window.innerHeight,
            `reveal: a restore lands the card under the rail, its top on screen — read card top ${top}, rail ${rail}px, viewport ${window.innerHeight}px`);
    }

    function assertNothingMovedThePage() {
        console.assert(window.scrollY === 0, `reveal: a restore that opens no card moves no page — read scrollY ${window.scrollY}`);
    }

    /** @returns {Promise<void>} */
    async function assertAStillPollKeepsThePage() {
        window.scrollTo(PAGE_OPEN_SCROLL);
        await pollTheGuest();
        console.assert(window.scrollY === 0, `reveal: a still poll leaves the page where the reader put it — read scrollY ${window.scrollY}`);
    }

    /** @param {IdeasPort} port @returns {Promise<void>} */
    async function assertAGarbageRecordMovesNoPage(port) {
        const { wounds } = woundsDuring(() => port.restore(OPEN_GARBAGE[0]));
        await pollTheGuest();
        console.assert(wounds === 1 && window.scrollY === 0, `reveal: a corrupt record moves no page — read scrollY ${window.scrollY}, ${wounds} wound(s)`);
    }

    /** @param {IdeasPort} port @returns {Promise<void>} */
    async function assertAFailedPaintSpendsTheAttempt(port) {
        port.restore([]);
        await withTheIdeasRouteAnswered(emptyQueueAnswer, pollTheGuest);
        port.restore([HOST_ID]);
        await withTheIdeasRouteAnswered(failedQueueAnswer, pollTheGuest);
        await pollTheGuest();
        console.assert(window.scrollY === 0, `reveal: a paint that carries no card spends the attempt, so the queue's return moves no page — read scrollY ${window.scrollY}`);
    }

    /** @param {() => object} answer @param {() => Promise<void>} body @returns {Promise<void>} */
    async function withTheIdeasRouteAnswered(answer, body) {
        const road = window.fetch;
        window.fetch = /** @type {typeof fetch} */ (/** @type {unknown} */ (
            (/** @type {RequestInfo | URL} */ url) => String(url).includes(IDEAS_ENDPOINT) ? Promise.resolve(answer()) : road(url)));
        try { await body(); } finally { window.fetch = road; }
    }

    function emptyQueueAnswer() {
        return { ok: true, status: HTTP_OK, json: async () => ({ ...queueFixture(), ideas: [] }) };
    }

    function failedQueueAnswer() {
        return { ok: false, status: HTTP_FAIL, json: async () => ({}) };
    }

    /** @param {IdeasPort} port @param {string} landing @param {State} saved */
    function restoreTheLanding(port, landing, saved) {
        stateKit.patch(saved);
        port.restore(LEFT_OPEN);
        bootLanding();
        console.assert(currentViews(document).join() === landing, `memory: the check hands the landing back — read '${currentViews(document).join()}'`);
        console.assert(canonicalButOpen(stateKit.read()) === canonicalButOpen(saved), `memory: the check leaves every field but open as it found it — read '${canonicalOf(stateKit.read())}'`);
    }

    /** @param {State} model @returns {string} */
    function canonicalButOpen(model) { const { [OPEN]: _open, ...rest } = model; return canonicalOf(rest); }

    /** @returns {HTMLElement} */
    function cardOf() { return mustFind(`${LIST_SEAT} ${IDEAS_CARD}`); }

    // a flip re-injects the date slot — a held toggle is a detached node
    /** @returns {HTMLElement} */
    function freshTrailToggle() { return sanityKit.mustFind(cardOf(), TRAIL_TOGGLE, 'the fixture card\'s toggle'); }

    /** @returns {string} */
    function openModel() { return JSON.stringify(stateKit.read()[OPEN]); }

    /** @param {boolean} open */
    function assertTheCardReads(open) {
        const toggle = freshTrailToggle();
        const trail = sanityKit.mustFind(cardOf(), TRAIL_REGION, 'the fixture card\'s trail');
        console.assert(toggle.getAttribute('aria-expanded') === String(open) && trail.hidden === !open,
            `memory: the card reads ${open ? 'open' : 'closed'} — aria-expanded '${toggle.getAttribute('aria-expanded')}', trail hidden ${trail.hidden}`);
    }

    /** @param {string} markedOn @param {(view: string) => void} [onChange] @returns {HTMLElement} */
    function mountedProbe(markedOn, onChange = show) {
        const host = probeNavMarkedOn(markedOn);
        switchKit.mountIn(host, { onChange });
        disarmSeats(host);
        return host;
    }

    /** @param {string} markedOn @returns {HTMLElement} */
    function probeNavMarkedOn(markedOn) {
        const nav = sanityKit.mustFind(needRail(), CENTRE, 'rail slot').innerHTML;
        const host = document.createElement('div');
        const seat = `${VIEW_ATTR}="${markedOn}"`;
        host.innerHTML = nav.replace(CURRENT_MARK, '').replace(seat, `${seat} ${CURRENT_MARK}`);
        console.assert(currentViews(host).join() === markedOn, `swap: the probe nav is marked on ${markedOn} — the click has somewhere to go`);
        return host;
    }

    /** @param {ParentNode} scope */
    function disarmSeats(scope) { scope.querySelectorAll(SEAT_SELECTOR).forEach(seat => seat.removeAttribute('href')); }

    /** @param {ParentNode} scope @param {string} view @returns {HTMLAnchorElement} */
    function seatOf(scope, view) {
        const seat = scope.querySelector(`${SEAT_SELECTOR}[${VIEW_ATTR}="${view}"]`);
        if (seat instanceof HTMLAnchorElement) return seat;
        throw new Error(`swap: the probe nav carries a ${view} nav seat`);
    }

    /** @param {Element} seat @param {MouseEventInit} [init] @returns {MouseEvent} */
    function clickOn(seat, init) {
        const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: PRIMARY_BUTTON, ...init });
        seat.dispatchEvent(event);
        return event;
    }

    /** @param {ParentNode} scope @param {string} view */
    function clickSeat(scope, view) { clickOn(seatOf(scope, view)); }

    /** @param {ParentNode} scope @returns {string[]} */
    function currentViews(scope) {
        const seats = /** @type {NodeListOf<HTMLElement>} */ (/** @type {unknown} */ (scope.querySelectorAll(`${SEAT_SELECTOR}[${CURRENT_MARK}]`)));
        return [...seats].map(viewOf);
    }

    /** @param {HTMLElement} seat @returns {string} */
    function viewOf(seat) {
        const view = seat.dataset.view;
        if (view !== undefined) return view;
        throw new Error('new: a marked seat needs data-view — the mark names a view');
    }

    function hidePanes() { panes().forEach(pane => { pane.hidden = true; }); }

    function assertPanesComputeHidden() {
        const shown = panes().filter(pane => getComputedStyle(pane).display !== DISPLAY_NONE);
        console.assert(shown.length === 0, `hidden: every view region computes display none — read ${shown.map(pane => pane.className).join(', ')}`);
    }

    function checkGuestPainted() {
        GUESTS.forEach(assertGuestPainted);
        const hosts = [...GUESTS.map(guest => mustFind(guest.scope)), needRail()];
        console.assert(hosts.every(host => !host.contains(doorSeat)),
            'guest: the door seat sits outside every view\'s list and outside the rail — the verdict wipes no card and stretches no horizon');
        console.log('OK: checkGuestPainted');
    }

    /** @param {Guest} guest */
    function assertGuestPainted(guest) {
        const scope = mustFind(guest.scope);
        const cards = scope.querySelectorAll(guest.selector);
        console.assert(cards.length > 0, `guest: ${guest.view} painted at least one card — read ${cards.length} (${textOf(scope)})`);
    }

    /** @param {HTMLElement} el @returns {string} */
    function textOf(el) {
        const text = el.textContent;
        if (text !== null) return text.slice(0, TEXT_CAP);
        throw new Error('new: the list carries no text — the seat painted nothing to read');
    }

    // MARK: the room
    function checkPaneRooms() {
        assertTheSheetIsBounded();
        assertTheRowIsTheHousesCard();
        assertTheRoomsInkIsItsOwn();
        assertKitsFlipInTheRoom();
        assertNeighboursKeepTheirLight();
        assertTheCornerLadderHolds();
        assertTheRailSeatsAnswerInTheLight();
        assertTheCanvasKeepsItsRoom();
        console.log('OK: checkPaneRooms');
    }

    function assertTheSheetIsBounded() {
        const cs = getComputedStyle(mustFind(NTF_STAGE));
        console.assert(cs.backgroundColor === CANVAS_DARK, `room: the dark is the pane's own sheet — read ${cs.backgroundColor}`);
        console.assert(cs.borderTopLeftRadius === SHEET_TOP_RADIUS && cs.borderBottomLeftRadius === SHEET_FREE_END_RADIUS,
            `room: the sheet hangs from the rail, square at the top and rounded at its free end — read ${cs.borderTopLeftRadius} / ${cs.borderBottomLeftRadius}`);
    }

    function assertTheRowIsTheHousesCard() {
        const row = mustFind(`${NTF_LIST} .notif`), cs = getComputedStyle(row);
        console.assert(row.classList.contains('cell') && cs.backgroundColor === CARD_FILL,
            `room: the row is the house's card, filled with the room's own — read ${cs.backgroundColor}`);
        console.assert(cs.borderTopColor !== CARD_FILL && cs.boxShadow !== 'none',
            `room: the row wears a hairline and a contact shadow — read ${cs.borderTopColor} / ${cs.boxShadow}`);
    }

    function assertTheRoomsInkIsItsOwn() {
        const title = getComputedStyle(mustFind(`${NTF_LIST} .notif-title a`));
        console.assert(title.color === INK_DARK, `room: the row's ink is the room's — read ${title.color}`);
        console.assert(getComputedStyle(mustFind(`${NTF_LIST} .notif`)).fontSize === ROOM_TYPE_PX,
            `room: the pane reads the room's ${ROOM_TYPE_PX} type scale, not the host body's ${HOST_TYPE_PX}`);
    }

    /** @param {string} html @param {string} prop @returns {string} */
    function readIn(html, prop) {
        const holder = document.createElement('div');
        holder.innerHTML = html;
        const probe = holder.firstElementChild;
        if (!(probe instanceof HTMLElement)) throw new Error(`room: the probe markup paints one element — read ${html}`);
        mustFind(NTF_STAGE).append(probe);
        try { return getComputedStyle(probe).getPropertyValue(prop); } finally { probe.remove(); }
    }

    // the kits derive their inks at :root, so the room re-declares them
    function assertKitsFlipInTheRoom() {
        console.assert(readIn('<span class="placeholder-title"></span>', 'color') === INK_DARK,
            'room: the quiet moments re-derive their title ink inside the room — the empty state is the product');
        console.assert(readIn('<input class="field">', 'color') === INK_DARK,
            'room: the typing surface re-derives its ink inside the room — never light ink on a dark field');
        console.assert(readIn('<span class="rt"></span>', '--rt-ink') === MUTED_INK
            && readIn('<span class="running-badge"></span>', '--rb-count-ink') === MUTED_INK,
            'room: the instrument kits read the room\'s muted ink');
    }

    function assertNeighboursKeepTheirLight() {
        assertCardKeepsItsLight(IDEAS_VIEW, IDEAS_CARD);
        assertCardKeepsItsLight(INDEX_VIEW, INSTANCE_CARD);
        console.assert(getComputedStyle(mustFind(`${paneSelector(INDEX_VIEW)} .instance-row.cell`)).backgroundColor === PROJECTS_CARD_FILL,
            'room: the projects pane\'s cell keeps its white fill — the dark leaks nowhere');
    }

    // the house ladder: 16 the sheet · 10 the deck and the rows · 8 the controls · 6 the chips · 3 the highlight
    function assertTheCornerLadderHolds() {
        const radii = [NTF_DECK, `${NTF_LIST} .notif`].map(selector => getComputedStyle(mustFind(selector)).borderBottomLeftRadius);
        console.assert(radii.every(radius => radius === HOUSE_CORNER_PX),
            `room: the deck and the rows share the house's ${HOUSE_CORNER_PX} corner — read ${radii.join(' vs ')}`);
    }

    function assertTheRailSeatsAnswerInTheLight() {
        const count = getComputedStyle(countSeat()), title = getComputedStyle(mustFind(`${RAIL} .ntf-title`));
        console.assert(count.backgroundColor !== TRANSPARENT_FILL && count.backgroundColor !== WHITE_INK && count.color === WHITE_INK,
            `room: the unread count answers in the light rail — read ${count.backgroundColor} on ${count.color} (a transparent fill under white digits is the trap)`);
        console.assert(title.color === INK_LIGHT, `room: the notifications title reads the light rail's ink — read ${title.color}`);
        console.assert(getComputedStyle(mustFind(NTF_CHIP_SEAT)).getPropertyValue(CHIP_ACCENT_PROP).trim() === '',
            'room: the dark chip re-ink stayed inside the room — the light rail wears the kit\'s own face');
    }

    /** @param {string} view @param {string} selector */
    function assertCardKeepsItsLight(view, selector) {
        const cs = getComputedStyle(mustFind(`${paneSelector(view)} ${selector}`));
        console.assert(cs.color === INK_LIGHT, `room: ${view}'s card keeps its light ink — read ${cs.color}`);
        console.assert(cs.backgroundColor !== CARD_FILL, `room: ${view}'s card wears no dark fill — read ${cs.backgroundColor}`);
    }

    function assertTheCanvasKeepsItsRoom() {
        const papers = perView(() => getComputedStyle(document.body).backgroundImage);
        console.assert(papers.every(paper => paper === papers[0]) && /** @type {string} */ (papers[0]).startsWith(PAGE_PAPER),
            `room: the page's paper never changes room — read ${papers.map(paper => String(paper).slice(0, 24)).join(' vs ')}`);
    }

    async function checkDeckFollowsTheRail() {
        const landing = landingView();
        show(NOTIFICATIONS_VIEW);
        await nextMacrotask();
        const deck = getComputedStyle(mustFind(NTF_DECK)).top;
        console.assert(deck === `${needRail().offsetHeight}px`, `deck: the deck hangs under the rail — read ${deck}, the rail is ${needRail().offsetHeight}px`);
        show(landing);
        console.log(`OK: deck follows rail (${deck})`);
    }

    function checkNoDuplicateIds() {
        const ids = [...document.querySelectorAll('[id]')].map(el => /** @type {HTMLElement} */ (el).id);
        const repeats = ids.filter((id, at) => ids.indexOf(id) !== at);
        console.assert(repeats.length === 0,
            `ids: no id repeats on the page — the third view's twins renamed theirs (read ${[...new Set(repeats)].join(', ')})`);
        console.log(`OK: no duplicate ids (${ids.length})`);
    }

    function checkGuestKeysStayInTheirPane() {
        const landing = landingView();
        show(IDEAS_VIEW);
        pressSlash();
        console.assert(!document.body.classList.contains(SEARCH_OPEN_CLASS),
            'guest: a hidden pane is deaf — / focuses no filter while another view is lit');
        show(NOTIFICATIONS_VIEW);
        pressSlash();
        console.assert(document.body.classList.contains(SEARCH_OPEN_CLASS), 'guest: the lit pane answers / — its deck opens');
        dismissDeck();
        show(landing);
        console.log('OK: guest keys stay in their pane');
    }

    function pressSlash() { document.dispatchEvent(new KeyboardEvent('keydown', { key: SLASH_KEY, bubbles: true })); }

    function dismissDeck() { mustFind(NTF_FILTER_INPUT).dispatchEvent(new KeyboardEvent('keydown', { key: ESCAPE_KEY, bubbles: true })); }

    /** @returns {Promise<void>} */
    async function checkHermeticRoad() {
        const scoped = `${INSTANCES_ENDPOINT}/${encodeURIComponent(HERMETIC_INSTANCE_PATH)}${NOTIFICATIONS_ENDPOINT}?limit=${NOTIF_ROAD_LIMIT}`;
        const res = await hermeticFetch()(scoped);
        console.assert(Array.isArray(payloadOf(scoped).items) && payloadOf(scoped).instances === undefined,
            'stub: a scoped notifications road answers items, never an instance list');
        console.assert(Array.isArray(payloadOf(INSTANCES_ENDPOINT).instances), 'stub: the fleet road still answers the instance list');
        console.assert(await res.text() === JSON.stringify(await res.json()),
            'stub: text() is json() serialized — notifications.js reads the body as text');
        console.log(`OK: hermetic road (${ROUTES.length} routes)`);
    }

    /** @param {RequestInfo | URL} url @returns {Record<string, unknown>} */
    function payloadOf(url) { return /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (routeFor(url))); }

    // MARK: the sheet and script readers
    /** @param {string} url @returns {string} */
    function fileNameOf(url) { return url.slice(url.lastIndexOf('/') + 1); }

    /** @returns {string[]} */
    function sheetOrder() {
        return [...document.styleSheets].map(sheet => {
            const node = sheet.ownerNode;
            console.assert(node instanceof HTMLLinkElement || node instanceof HTMLStyleElement, `sheets: a sheet owns a <link> or a <style> — read ${node}`);
            return node instanceof HTMLLinkElement ? fileNameOf(node.href) : HOST_SHEET;
        });
    }

    /** @returns {string[]} */
    function scriptOrder() {
        return [...document.scripts].map(script => {
            console.assert(script.src !== '', 'scripts: every script is a file — an inline script would read as no name');
            return fileNameOf(script.src);
        });
    }

    /** @param {string[]} order @param {string} before @param {string} after @returns {boolean} */
    function precedes(order, before, after) {
        const a = order.indexOf(before), b = order.indexOf(after);
        console.assert(a !== -1 && b !== -1, `order: both names are present — read ${order.join(' → ')}`);
        return a !== -1 && b !== -1 && a < b;
    }

    /** @returns {CSSStyleRule[]} */
    function hostRules() {
        const sheet = [...document.styleSheets].find(s => s.ownerNode instanceof HTMLStyleElement);
        if (!sheet) throw new Error('host sheet: the page\'s inline <style> was not found — the scan would read nothing and pass green');
        return [...sheet.cssRules].filter(rule => rule instanceof CSSStyleRule);
    }

    /** @param {string} face @returns {CSSStyleRule[] | null} null when this engine refuses a linked sheet's cssRules (file://) */
    function viewRules(face) {
        const sheet = [...document.styleSheets].find(s => s.ownerNode instanceof HTMLLinkElement && s.ownerNode.href.endsWith(face));
        if (!sheet) throw new Error(`view sheet: ${face} is not linked — the view's face is required wiring, not an optional skin`);
        try {
            return [...sheet.cssRules].filter(rule => rule instanceof CSSStyleRule);
        } catch (error) {
            if (error instanceof DOMException) return null;
            throw error;
        }
    }

    /** @param {CSSStyleRule} rule @returns {string[]} */
    function selectorsOf(rule) { return rule.selectorText.split(',').map(selector => selector.trim()); }

    /** @param {CSSStyleRule[]} rules @param {string} what */
    function assertNoRailRules(rules, what) {
        const styled = rules.filter(rule => selectorsOf(rule).some(selector => RAIL_RULE.test(selector)));
        const writers = rules.filter(rule => [...rule.style].includes(HDR_VAR));
        console.assert(styled.length === 0, `${what}: it selects no .hdr or .view-switch rule — the rail is the kit's (${styled.map(rule => rule.selectorText).join(', ')})`);
        console.assert(writers.length === 0, `${what}: it writes no ${HDR_VAR} — the rail's height is the kit's to publish (${writers.map(rule => rule.selectorText).join(', ')})`);
    }

    /** @param {string} face */
    function assertViewSheetCarriesNoRailRules(face) {
        const rules = viewRules(face);
        if (rules === null) { console.log(`SKIP: the ${face} scan — this engine refuses a linked sheet's cssRules (file://)`); return; }
        assertNoRailRules(rules, `view sheet ${face}`);
    }

    // MARK: boot
    const sanityRequested = new URLSearchParams(window.location.search).has(SANITY_PARAM);
    if (sanityRequested) { stripSanityBeforeTheGuestParses(); stubTheRoadBeforeTheGuestsParse(); } // the stubs precede the landing — the boot writes the model
    // TODO(all-in-one): once the projects guest boots on first show (new.html's TODO), the seat's click must trigger that boot — a hand-off, never a second swap
    const mountedSwitch = switchKit.mount({ onChange: land });
    bootLanding();

    /** @returns {void} */
    function switchCheck() { mountedSwitch(); } // mount() answers a bare closure, so the name lives here for the isolated tour's wound line

    const SANITY_CHECKS = [
        checkRailMount, checkPanes, checkSheetOrder, checkScriptOrder, checkCentre, checkChipSeats, checkClusterSeats, checkBrandSources,
        checkNoDuplicateIds, checkHermeticRoad, checkPaneRooms, checkDeckFollowsTheRail,
        checkSwapDecision, checkSwapShowOnADetachedHost, checkTheCountSurvivesTheSwap,
        checkLandingMemory, checkOpenCardsMemory, checkGuestKeysStayInTheirPane, switchCheck, checkGuestPainted,
    ];

    const DOOR_SPEC = { seat: DOOR_SEAT, rest: restChrome, stub: hermeticFetch, checks: SANITY_CHECKS, settle: settleGuests };

    function stubTheRoadBeforeTheGuestsParse() { window.fetch = hermeticFetch(); stateKit.stub(); }

    if (sanityRequested) sanityKit.door(DOOR_SPEC);

    // MARK: sanity checks — flip ISOLATED_RUN to true in DevTools, read the OK: lines, flip back; comment out, never delete
    const ISOLATED_RUN = false;

    // TODO(tour): checkPaneRooms still throws here on a real clock — the notifications guest's rows are not in #list within settleGuests()'s 2s cap, so the tour reads its loading pose; the hermetic door never does, its stub answers at once. A real-clock settle for that guest, or moving the check behind a swap to its view, is the tour owner's call.
    /** @returns {Promise<void>} */
    async function runSanityChecks() {
        await settleGuests();
        let wounds = 0;
        for (const check of SANITY_CHECKS) {
            try { await check(); }
            catch (error) { wounds += 1; console.assert(false, `isolated: ${check.name} threw — ${error instanceof Error ? error.message : String(error)}`); }
        }
        console.log(wounds === 0 ? 'All new-page sanity checks passed.' : `isolated: the tour ran — ${wounds} check(s) threw above`);
    }

    // both guests parse after this file (ideas.js synchronously, app.js on DOMContentLoaded) — a synchronous run would read a document without them
    if (ISOLATED_RUN) window.setTimeout(runSanityChecks, 0);
})();
