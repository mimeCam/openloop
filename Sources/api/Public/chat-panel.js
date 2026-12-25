(function () {
    'use strict';
    const ISOLATED_RUN = false;
    const PUBLIC_CHAT_PANEL = Object.freeze(['buildRail', 'repaint', 'runSanityChecks']);
    /** @typedef {{ snapshotExpansion: (el: Element) => Map<any, any>, snapshotReading: (el: Element) => unknown, restoreExpansion: (el: Element, expansion: Map<any, any>) => void, gateBubbles: (el: Element) => void, restoreReading: (el: Element, reading: unknown) => void }} BubbleKit */
    /** @typedef {{ build: (thread: any[], body: HTMLElement) => unknown }} RailKit */
    /** @typedef {{ bubble: BubbleKit, rail: RailKit }} ChatPanelDeps */
    /** @typedef {{ el: HTMLElement, thread: any[], rowsHtml: (thread: any[]) => string, syncChrome: (thread: any[]) => void, bind: (el: HTMLElement) => void }} ChatPanelAdapter */
    /** @typedef {{ expansion: Map<any, any>, reading: unknown }} ChatPanelSnapshots */
    /** @typedef {{ body?: HTMLElement, thread?: any[] }} RailSeen */
    /** @returns {BubbleKit} */
    function requireBubble() {
        const kit = /** @type {any} */ (window).OpenLoopBubble;
        console.assert(kit && typeof kit.snapshotExpansion === 'function', 'chat-panel: OpenLoopBubble failed to load');
        if (!kit || typeof kit.snapshotExpansion !== 'function') throw new Error('chat-panel: OpenLoopBubble failed to load');
        return /** @type {BubbleKit} */ (kit);
    }
    /** @returns {RailKit} */
    function requireRail() {
        const kit = /** @type {any} */ (window).OpenLoopJumpRail;
        console.assert(kit && typeof kit.build === 'function', 'chat-panel: OpenLoopJumpRail failed to load');
        if (!kit || typeof kit.build !== 'function') throw new Error('chat-panel: OpenLoopJumpRail failed to load');
        return /** @type {RailKit} */ (kit);
    }
    /** @returns {ChatPanelDeps} */
    function defaultDeps() { return { bubble: requireBubble(), rail: requireRail() }; }
    /** @param {any[]} thread @returns {boolean} */
    function isAscending(thread) {
        for (let i = 0; i < thread.length; i += 1) {
            if (!Number.isFinite(thread[i]?.created_at)) return false;
            if (i > 0 && thread[i].created_at < thread[i - 1].created_at) return false;
        }
        return true;
    }
    /** @param {any[]} thread */
    function assertThread(thread) {
        console.assert(Array.isArray(thread) && isAscending(thread), 'chat-panel: thread must be an ascending Array');
        if (!Array.isArray(thread) || !isAscending(thread)) throw new Error('chat-panel: thread must be an ascending Array');
    }
    /** @param {any} adapter @returns {boolean} */
    function adapterOk(adapter) {
        return Boolean(adapter) && adapter.el instanceof Element && Array.isArray(adapter.thread)
            && typeof adapter.rowsHtml === 'function' && typeof adapter.syncChrome === 'function'
            && typeof adapter.bind === 'function';
    }
    /** @param {any} adapter */
    function assertAdapter(adapter) {
        console.assert(adapterOk(adapter), 'chat-panel: repaint needs { el, thread, rowsHtml, syncChrome, bind }');
        if (!adapterOk(adapter)) throw new Error('chat-panel: repaint needs { el, thread, rowsHtml, syncChrome, bind }');
        assertThread(adapter.thread);
    }
    /** @param {any} snapshots */
    function assertSnapshots(snapshots) {
        console.assert(snapshots && snapshots.expansion instanceof Map && snapshots.reading !== null && snapshots.reading !== undefined,
            'chat-panel: snapshots must carry a Map expansion and a reading');
        if (!snapshots || !(snapshots.expansion instanceof Map) || snapshots.reading === null || snapshots.reading === undefined) {
            throw new Error('chat-panel: snapshots must carry a Map expansion and a reading');
        }
    }
    /** @param {Element} el @returns {HTMLElement} */
    function requireBody(el) {
        console.assert(el instanceof Element && el.parentElement instanceof HTMLElement,
            'chat-panel: thread-messages needs an HTMLElement parent (the scroll body)');
        if (!(el instanceof Element) || !(el.parentElement instanceof HTMLElement)) {
            throw new Error('chat-panel: thread-messages needs an HTMLElement parent (the scroll body)');
        }
        return el.parentElement;
    }
    /** @param {ChatPanelDeps} deps @param {Element} el @returns {ChatPanelSnapshots} */
    function snapshot(deps, el) {
        return { expansion: deps.bubble.snapshotExpansion(el), reading: deps.bubble.snapshotReading(el) };
    }
    /** @param {ChatPanelAdapter} adapter */
    function paintRows(adapter) {
        adapter.el.innerHTML = adapter.rowsHtml(adapter.thread);
        adapter.syncChrome(adapter.thread);
    }
    /** @param {ChatPanelDeps} deps @param {Element} el @param {any} snapshots */
    function settle(deps, el, snapshots) {
        assertSnapshots(snapshots);
        deps.bubble.restoreExpansion(el, snapshots.expansion);
        deps.bubble.gateBubbles(el);
        deps.bubble.restoreReading(el, snapshots.reading);
    }
    /** @param {any[]} thread @param {Element} el @param {ChatPanelDeps} deps */
    function buildRailWith(thread, el, deps) {
        assertThread(thread);
        deps.rail.build(thread, requireBody(el));
    }
    /** @param {any[]} thread @param {Element} el */
    function buildRail(thread, el) { buildRailWith(thread, el, defaultDeps()); }
    /** @param {any} adapter @param {ChatPanelDeps} deps */
    function repaintWith(adapter, deps) {
        assertAdapter(adapter);
        const snapshots = snapshot(deps, adapter.el);
        paintRows(adapter);
        settle(deps, adapter.el, snapshots);
        buildRailWith(adapter.thread, adapter.el, deps);
        adapter.bind(adapter.el);
    }
    /** @param {any} adapter */
    function repaint(adapter) { repaintWith(adapter, defaultDeps()); }
    /** @param {() => void} fn */
    function assertThrows(fn) {
        const realAssert = console.assert;
        console.assert = () => {};
        let threw = false;
        try { fn(); } catch { threw = true; } finally { console.assert = realAssert; }
        console.assert(threw, 'chat-panel: invalid input throws');
    }
    /** @param {string[]} calls @returns {BubbleKit} */
    function bubbleFake(calls) {
        return {
            snapshotExpansion: () => { calls.push('snapshotExpansion'); return new Map(); },
            snapshotReading: () => { calls.push('snapshotReading'); return { stub: true }; },
            restoreExpansion: () => { calls.push('restoreExpansion'); },
            gateBubbles: () => { calls.push('gateBubbles'); },
            restoreReading: () => { calls.push('restoreReading'); },
        };
    }
    /** @param {string[]} calls @param {RailSeen} seen @returns {RailKit} */
    function railFake(calls, seen) {
        return { build: (thread, body) => { calls.push('build'); seen.body = body; seen.thread = thread; } };
    }
    /** @param {string[]} calls @param {RailSeen} seen @returns {ChatPanelDeps} */
    function fakeDeps(calls, seen) { return { bubble: bubbleFake(calls), rail: railFake(calls, seen) }; }
    /** @returns {{ host: HTMLElement, body: HTMLElement, el: HTMLElement }} */
    function sanityHost() {
        const host = document.createElement('div'), body = document.createElement('div'), el = document.createElement('div');
        body.className = 'detail-panel-body';
        body.append(el);
        host.append(body);
        document.body.append(host);
        return { host, body, el };
    }
    /** @param {HTMLElement} el @param {string[]} calls @returns {ChatPanelAdapter} */
    function sanityAdapter(el, calls) {
        return {
            el, thread: [{ id: 'r1', created_at: 1 }, { id: 'r2', created_at: 2 }],
            rowsHtml: () => { calls.push('rowsHtml'); return '<div class="run-log">row</div>'; },
            syncChrome: () => { calls.push('syncChrome'); },
            bind: () => { calls.push('bind'); },
        };
    }
    function checkRepaintOrder() {
        /** @type {string[]} */ const calls = [], /** @type {RailSeen} */ seen = {};
        const { host, body, el } = sanityHost();
        try { repaintWith(sanityAdapter(el, calls), fakeDeps(calls, seen));
            console.assert(calls.join(',') === 'snapshotExpansion,snapshotReading,rowsHtml,syncChrome,restoreExpansion,gateBubbles,restoreReading,build,bind',
                'chat-panel: repaint order is snapshot, paint, chrome, settle, rail, bind');
            console.assert(seen.body === body && seen.body !== el, 'chat-panel: rail builds on the scroll body, not #thread-messages');
        } finally { host.remove(); }
    }
    /** @param {ChatPanelAdapter} good @param {ChatPanelDeps} deps */
    function rejectAdapterCases(good, deps) {
        assertThrows(() => repaintWith({ ...good, thread: 'nope' }, deps));
        assertThrows(() => repaintWith({ ...good, thread: [{ created_at: 2 }, { created_at: 1 }] }, deps));
        assertThrows(() => repaintWith({ ...good, thread: [{ id: 'r1' }, { created_at: 2 }] }, deps));
        assertThrows(() => repaintWith({ ...good, rowsHtml: null }, deps));
        assertThrows(() => repaintWith({ ...good, bind: null }, deps));
        assertThrows(() => repaintWith({ ...good, el: document.createElement('div') }, deps));
    }
    function checkRepaintRejects() {
        /** @type {string[]} */ const calls = [], /** @type {RailSeen} */ seen = {};
        const { host, el } = sanityHost();
        try { rejectAdapterCases(sanityAdapter(el, calls), fakeDeps(calls, seen)); } finally { host.remove(); }
    }
    /** @param {ChatPanelDeps} deps @param {Element} el */
    function rejectBadSnapshots(deps, el) {
        assertThrows(() => settle(deps, el, null));
        assertThrows(() => settle(deps, el, { expansion: {}, reading: null }));
    }
    function checkSnapshotShape() {
        /** @type {string[]} */ const calls = [], /** @type {RailSeen} */ seen = {};
        const { host, el } = sanityHost();
        const deps = fakeDeps(calls, seen);
        try {
            const snap = snapshot(deps, el);
            console.assert(snap.expansion instanceof Map && snap.reading !== null, 'chat-panel: snapshot carries a Map and a reading');
            rejectBadSnapshots(deps, el);
        } finally { host.remove(); }
    }
    function runSanityChecks() {
        checkRepaintOrder();
        checkRepaintRejects();
        checkSnapshotShape();
        console.log('OK: chat panel repaint');
    }
    /** @type {any} */ (window).OpenLoopChatPanel = Object.freeze({ buildRail, repaint, runSanityChecks });
    if (ISOLATED_RUN) runSanityChecks();
})();
