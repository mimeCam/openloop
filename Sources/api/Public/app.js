document.addEventListener('DOMContentLoaded', function() {
    const content = /** @type {HTMLElement} */ (document.getElementById('content'));
    if (!(content instanceof HTMLElement)) throw new Error('app: #content is required wiring, not an optional skin');
    const refreshBtn = document.getElementById('refreshBtn');
    const tileRail = /** @type {HTMLElement} */ (document.getElementById('project-tiles'));
    if (!(tileRail instanceof HTMLElement)) throw new Error('app: #project-tiles is required wiring, not an optional skin');

    // ── the quiet moments — OpenLoopPlaceholder (placeholder.js) ──
    /** @typedef {{ html: (o: object) => string }} PlaceholderModule */
    const placeholderModule = /** @type {Window & { OpenLoopPlaceholder: PlaceholderModule }} */ (/** @type {unknown} */ (window)).OpenLoopPlaceholder;
    if (!placeholderModule) throw new Error('app: placeholder.js failed to load — the quiet moments are required wiring, not an optional skin');
    // ── the help panel's renderer — marked (vendor/marked.umd.js) ──
    /** @typedef {{ parse: (md: string) => string }} MarkedKit */
    const markedKit = /** @type {Window & { marked: MarkedKit }} */ (/** @type {unknown} */ (window)).marked;
    if (!markedKit) throw new Error('app: vendor/marked.umd.js failed to load — the help panel needs the bundled renderer');
    // ── the run timer — OpenLoopRunTimer (runtimer.js); agetime.js must load first ──
    /** @typedef {{ html: (o?: { took?: number | null, epochMs?: number | null }) => string, bind: (scope: ParentNode) => number, mount: (el: HTMLElement, opts?: { took?: number | null, epochMs?: number | null }) => HTMLElement, assertSteady: (el: HTMLElement) => unknown[] }} RunTimerKit */
    const runTimerKit = /** @type {Window & { OpenLoopRunTimer: RunTimerKit }} */ (/** @type {unknown} */ (window)).OpenLoopRunTimer;
    if (!runTimerKit) throw new Error('app: runtimer.js failed to load — the run timer is required wiring, not an optional skin');
    // ── the view switch — OpenLoopViewSwitch (viewswitch.js) ──
    /** @typedef {{ mount: () => () => void | Promise<void>, countUnread: (scope: ParentNode, data: { instances: object[] }) => void, settled: () => Promise<void> }} ViewSwitchKit */
    const viewSwitchKit = /** @type {Window & { OpenLoopViewSwitch: ViewSwitchKit }} */ (/** @type {unknown} */ (window)).OpenLoopViewSwitch;
    if (!viewSwitchKit) throw new Error('app: viewswitch.js failed to load — the switch is required wiring, not an optional skin');
    const checkViewSwitch = viewSwitchKit.mount();
    console.assert(typeof checkViewSwitch === 'function', 'app: viewSwitchKit.mount() must return the sanity check function');
    /** @typedef {{ isOpen: (row: HTMLElement) => boolean, setOpen: (row: HTMLElement, open: boolean) => void, mount: (scope: ParentNode) => void, STACK_BP: number, stacked: (rail: HTMLElement) => boolean }} HeaderKit */
    const headerKit = /** @type {Window & { OpenLoopHeader: HeaderKit }} */ (/** @type {unknown} */ (window)).OpenLoopHeader;
    if (!headerKit) throw new Error('app: header.js failed to load — the rail is required wiring, not an optional skin');
    console.assert(typeof headerKit.stacked === 'function' && Number.isFinite(headerKit.STACK_BP) && headerKit.STACK_BP > 0,
        'app: OpenLoopHeader must expose stacked() and positive STACK_BP');
    /** @typedef {{ tokens: (q: string) => string[], matches: (hay: string, words: string[]) => boolean, arm: (input: HTMLInputElement) => void, isSettledPose: (pose: { visibility: string, opacity: number }) => boolean, mount: (deck: { input: HTMLInputElement, row: HTMLElement, onQuery: (q: string) => void, parks?: boolean }) => { arm: () => void, focusOpen: () => void, clear: () => void }, runSanityChecks: () => void }} FilterKit */
    const filterKit = /** @type {Window & { OpenLoopFilter: FilterKit }} */ (/** @type {unknown} */ (window)).OpenLoopFilter;
    if (!filterKit || typeof filterKit.mount !== 'function' || typeof filterKit.matches !== 'function') {
        throw new Error('app: filter.js failed to load — the project search deck is required wiring, not an optional skin');
    }
    const launchHint = 'To launch an instance, run <code>openloop</code> from your project folder in the terminal';

    const instancePollSeconds = 30;
    let personaCache = {};
    let workflowCache = {};
    let instanceStateCache = {};
    let currentInlineEditor = null;
    let savedInlineEditor = null;
    let expandedInstances = new Set();
    let instancePersonas = {};
    let instanceWorkflows = {};
    let instancePersonaStats = {};
    let instancePersonaLogs = {};
    let instanceManualWorkflows = {};
    let globalDragState = { active: false, personaId: null, personaName: null };
    let currentHelpDoc = null;
    /** @type {Record<string, string | null>} */
    let instanceParentMap = {};
    let parentInstanceData = {};
    let globalSharePaths = new Set();

    function toSlug(value) {
        return value
            .replace(/([a-z])([A-Z])/g, '$1-$2')
            .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
            .toLowerCase()
            .replace(/[^a-z0-9-]/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '');
    }

    function updateSlugPreview(editor) {
        const idInput = editor.querySelector('[data-field="id"]');
        const nameInput = editor.querySelector('[data-field="name"]');
        const preview = editor.querySelector('.slug-preview');
        if (!preview) return;

        const idVal = idInput ? idInput.value.trim() : '';
        const nameVal = nameInput ? nameInput.value.trim() : '';
        const source = idVal || nameVal;
        const slug = toSlug(source);

        if (slug) {
            preview.querySelector('.slug-value').textContent = slug;
            preview.classList.add('visible');
        } else {
            preview.classList.remove('visible');
        }
    }

    function setEditingState(personaList, editingNode) {
        personaList?.classList.add('editing');
        editingNode?.classList.add('is-editing');
    }

    function clearEditingState() {
        document.querySelector('.persona-list.editing')?.classList.remove('editing');
        document.querySelector('.persona-node.is-editing')?.classList.remove('is-editing');
    }

    function getInstanceColor(path, rootPath, depth) {
        const hueSource = rootPath || path;
        let hash = 0;
        for (let i = 0; i < hueSource.length; i++) {
            hash = hueSource.charCodeAt(i) + ((hash << 5) - hash);
        }
        const hue = Math.abs(hash % 360);
        const d = depth || 0;
        const saturation = Math.max(22, 40 - d * 8);
        const lightness = Math.min(97, 90 + d * 3);
        return `hsl(${hue}, ${saturation}%, ${lightness}%)`;
    }

    function getInstanceHue(path, rootPath) {
        const hueSource = rootPath || path;
        let hash = 0;
        for (let i = 0; i < hueSource.length; i++) {
            hash = hueSource.charCodeAt(i) + ((hash << 5) - hash);
        }
        return Math.abs(hash % 360);
    }

    // ─── Parent Instance Sections ───

    function getParentChain(path) {
        const chain = [];
        let current = path;
        const visited = new Set();
        while (instanceParentMap[current] !== undefined && !visited.has(current)) {
            visited.add(current);
            const parent = instanceParentMap[current];
            if (!parent || !Object.hasOwn(instanceParentMap, parent)) break;
            chain.push(parent);
            current = parent;
        }
        globalSharePaths.forEach(gp => {
            if (gp !== path && !chain.includes(gp)) chain.push(gp);
        });
        return chain;
    }

    function renderParentSectionsHtml(parentPaths, mode, currentInstancePath) {
        if (!parentPaths || parentPaths.length === 0) return '';
        let sections = '';
        parentPaths.forEach(pp => {
            const isGlobal = globalSharePaths.has(pp);
            const parts = pp.split('/').filter(c => c.length > 0);
            const name = parts[parts.length - 1] || pp;
            const dotStyle = isGlobal
                ? 'background:hsl(38, 55%, 58%)'
                : `background:hsl(${getInstanceHue(pp, pp)}, 45%, 58%)`;
            const label = isGlobal
                ? 'Global (system-wide)'
                : `Parent: ${esc(name)}`;
            sections += `
            <div class="parent-section" data-parent-path="${esc(pp)}" data-current-instance-path="${esc(currentInstancePath || '')}"${isGlobal ? ' data-global-share="true"' : ''}>
                <div class="parent-section-header" role="button" aria-expanded="false" tabindex="0" data-mode="${mode}">
                    <span class="parent-section-dot" style="${dotStyle}"></span>
                    <svg class="parent-section-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
                    <span class="parent-section-label">${label}</span>
                    <span class="parent-section-count">\u2014</span>
                </div>
                <div class="parent-section-body"></div>
            </div>`;
        });
        return `<div class="parent-sections-divider"></div>${sections}`;
    }

    async function fetchParentPersonas(parentPath) {
        if (!parentInstanceData[parentPath]) parentInstanceData[parentPath] = {};
        if (parentInstanceData[parentPath].personas) return parentInstanceData[parentPath].personas;
        const personas = await fetchPersonas(parentPath);
        parentInstanceData[parentPath].personas = personas;
        return personas;
    }

    async function fetchParentWorkflows(parentPath) {
        if (!parentInstanceData[parentPath]) parentInstanceData[parentPath] = {};
        if (parentInstanceData[parentPath].workflows) return parentInstanceData[parentPath].workflows;
        const workflows = await fetchWorkflows(parentPath);
        parentInstanceData[parentPath].workflows = workflows;
        return workflows;
    }

    async function toggleParentSectionExpand(header) {
        const section = header.closest('.parent-section');
        const body = section.querySelector('.parent-section-body');
        const parentPath = section.dataset.parentPath;
        const mode = header.dataset.mode;
        const isExpanded = header.getAttribute('aria-expanded') === 'true';
        const isGlobal = section.dataset.globalShare === 'true';

        if (isExpanded) {
            header.setAttribute('aria-expanded', 'false');
            body.classList.remove('open');
            return;
        }

        header.setAttribute('aria-expanded', 'true');

        if (!body.innerHTML.trim()) {
            body.innerHTML = '<div class="parent-section-empty">Loading\u2026</div>';
            body.classList.add('open');
            try {
                if (mode === 'personas') {
                    const personas = await fetchParentPersonas(parentPath);
                    const countBadge = header.querySelector('.parent-section-count');
                    if (countBadge) countBadge.textContent = personas.length + ' persona' + (personas.length !== 1 ? 's' : '');
                    const emptyMsg = isGlobal
                        ? 'No system-wide personas. Add persona files under <code>~/.local/share/openloop/personas/</code>.'
                        : 'No personas in this instance.';
                    body.innerHTML = personas.length === 0
                        ? `<div class="parent-section-empty">${emptyMsg}</div>`
                        : '<div class="persona-list">' + renderPersonasHtml(personas, parentPath) + '</div>';
                } else if (mode === 'workflows') {
                    const workflows = await fetchParentWorkflows(parentPath);
                    const countBadge = header.querySelector('.parent-section-count');
                    if (countBadge) countBadge.textContent = workflows.length + ' workflow' + (workflows.length !== 1 ? 's' : '');
                    const emptyMsg = isGlobal
                        ? 'No system-wide workflows. Add workflow files under <code>~/.local/share/openloop/workflows/</code>.'
                        : 'No workflows in this instance.';
                    body.innerHTML = workflows.length === 0
                        ? `<div class="parent-section-empty">${emptyMsg}</div>`
                        : '<div class="workflow-list">' + renderWorkflowsHtml(workflows, parentPath, section.dataset.currentInstancePath) + '</div>';
                }
            } catch (err) {
                console.error('Failed to load parent instance data:', err);
                body.innerHTML = '<div class="parent-section-error">Failed to load. <button class="parent-section-retry">Retry</button></div>';
            }
        } else {
            body.classList.add('open');
        }

        // Re-apply active search filter to include newly rendered items
        const subview = section.closest('.subview');
        if (subview) {
            const searchInput = subview.querySelector('.subview-search');
            if (searchInput && searchInput.value) applySubviewFilter(searchInput);
        }
    }

    async function togglePickerParentSection(header, selector, instancePath, workflowId) {
        const section = header.closest('.parent-section');
        const body = section.querySelector('.parent-section-body');
        const parentPath = section.dataset.parentPath;
        const mode = header.dataset.mode;
        const isExpanded = header.getAttribute('aria-expanded') === 'true';
        const isGlobal = section.dataset.globalShare === 'true';

        if (isExpanded) {
            header.setAttribute('aria-expanded', 'false');
            body.classList.remove('open');
            return;
        }

        header.setAttribute('aria-expanded', 'true');

        if (!body.innerHTML.trim()) {
            body.innerHTML = '<div class="parent-section-empty">Loading\u2026</div>';
            body.classList.add('open');
            try {
                if (mode === 'personas') {
                    const pp = await fetchParentPersonas(parentPath);
                    const countBadge = header.querySelector('.parent-section-count');
                    if (countBadge) countBadge.textContent = pp.length + ' item' + (pp.length !== 1 ? 's' : '');
                    const emptyMsg = isGlobal ? 'No system-wide personas. Add persona files under <code>~/.local/share/openloop/personas/</code>.' : 'No personas in this instance.';
                    body.innerHTML = pp.length === 0
                        ? `<div class="parent-section-empty">${emptyMsg}</div>`
                        : pp.map(p => `<div class="persona-selector-item" data-persona-id="${esc(p.id)}">${getAvatarHtml(p.avatar)}<div class="persona-selector-info"><div class="persona-selector-name-row"><span class="persona-selector-name">${esc(p.name)}</span>${p.role ? `<span class="persona-selector-role">${esc(p.role)}</span>` : ''}</div>${p.about ? `<span class="persona-selector-about">${esc(p.about)}</span>` : ''}</div></div>`).join('');
                } else if (mode === 'workflows') {
                    const ww = await fetchParentWorkflows(parentPath);
                    const filtered = ww.filter(w => w.id !== workflowId);
                    const countBadge = header.querySelector('.parent-section-count');
                    if (countBadge) countBadge.textContent = filtered.length + ' item' + (filtered.length !== 1 ? 's' : '');
                    const emptyMsg = isGlobal ? 'No system-wide workflows. Add workflow files under <code>~/.local/share/openloop/workflows/</code>.' : 'No workflows in this instance.';
                    body.innerHTML = filtered.length === 0
                        ? `<div class="parent-section-empty">${emptyMsg}</div>`
                        : filtered.map(w => `<div class="persona-selector-item workflow-selector-item" data-workflow-id="${esc(w.id)}"><span class="workflow-selector-icon">\u25CB</span><div class="persona-selector-info"><div class="persona-selector-name-row"><span class="wf-id-chip">[${esc(w.id)}]</span><span class="persona-selector-name">${esc(w.name)}</span></div>${w.desc ? `<span class="persona-selector-about">${esc(w.desc)}</span>` : ''}</div></div>`).join('');
                }
            } catch (err) {
                console.error('Failed to load parent instance data:', err);
                body.innerHTML = '<div class="parent-section-error">Failed to load. <button class="parent-section-retry">Retry</button></div>';
            }
        } else {
            body.classList.add('open');
        }

        // Re-apply active search filter to include newly rendered items
        applySelectorFilter(selector);
    }

    // ── Search integrity across collapsed parent/Global sections ──
    // Invariant: the no-results message may never show while a match can hide in a collapsed/unloaded section — auto-expand on search, never auto-collapse back.

    function expandCollapsedParentSections(scope) {
        // Route through the header's real click path so lazy fetch/render/re-filter run exactly as on a user tap.
        scope.querySelectorAll('.parent-section-header[aria-expanded="false"]')
            .forEach(header => header.click());
    }

    function hasUnloadedParentSections(scope) {
        // Unloaded = count badge still shows the lazy em-dash; a failed load (visible error UI) must never gate the message forever.
        return Array.from(scope.querySelectorAll('.parent-section')).some(section =>
            section.querySelector('.parent-section-count')?.textContent === '—' &&
            !section.querySelector('.parent-section-error'));
    }

    async function fetchInstances(isAutoRefresh = false) {
        refreshIdeasEngine();
        // TODO(poll guard): an open editor or an expanded instance freezes the rail's counts too — the poll resumes only once the guard lifts
        if (isAutoRefresh && (currentInlineEditor || expandedInstances.size > 0)) {
            countdownChip.reset();
            return;
        }

        try {
            if (!isAutoRefresh) {
                content.innerHTML = placeholderModule.html({ pose: 'loading', title: 'Loading…', hints: [launchHint] });
            }

            const response = await fetch('/api/instances');
            const data = await response.json();

            assertContract(Array.isArray(data.instances), 'fetchInstances: .instances is contract-guaranteed (InstanceListResponse)');
            viewSwitchKit.countUnread(document, data);
            runningBadge.update(data.instances);
            mountFleetSeat(fleetSeat, seatEpochMs(data.instances)); // same payload, same poll — the seat is the badge's how-long twin

            // Always render through the tree — it owns the empty state AND
            // the create-global cell, so the share is offerable even when no
            // instance exists at all.
            const tree = buildTreeFromPaths(data.instances);
            await Promise.all(tree.instances.map(instance => fetchPersonaCount(instance.fullPath)));
            await Promise.all(tree.instances.map(instance => fetchWorkflowCount(instance.fullPath)));
            renderTree(tree);
            countdownChip.reset();
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            console.error('Failed to fetch instances:', reason);
            countdownChip.fail();
            if (!isAutoRefresh) {
                // msg passes raw — the kit escapes it once; a non-Error throw still states its reason
                content.innerHTML = placeholderModule.html({ pose: 'fail', title: 'Failed to load instances', msg: reason, action: { label: 'Retry' } });
                content.querySelector('.placeholder-action').addEventListener('click', () => fetchInstances(false));
            }
        }
    }

    const confirmMessages = {
        disable: 'Disable auto-start for this instance? It will keep running until stopped.',
        stop: 'Stop this instance? The process will be terminated.',
        delete: 'Delete this instance\'s service registration? This cannot be undone.'
    };

    const postActionMessages = {
        stop: 'Stop requested — the worker was stopped through the service manager and will not restart on its own. The list refreshes with the new status.'
    };

    const lifecycleRequest = (action, encodedPath) => fetch(
        action === 'delete' ? `/api/instances/${encodedPath}/delete` : `/api/instances/${encodedPath}/${action}`,
        { method: action === 'delete' ? 'DELETE' : 'POST' }
    );

    async function performLifecycle(action, encodedPath) {
        const res = await lifecycleRequest(action, encodedPath);
        if (!res.ok) {
            const body = await res.json().catch(() => null);
            throw new Error(body?.reason || `Server responded ${res.status}`);
        }
        expandedInstances.clear();
        if (postActionMessages[action]) alert(postActionMessages[action]);
        fetchInstances();
    }

    // let, not a function declaration: the ISOLATED_RUN suite stubs and restores this binding.
    let lifecycleAction = async function(action, encodedPath) {
        if (!confirm(confirmMessages[action])) return;
        try { await performLifecycle(action, encodedPath); }
        catch (e) { alert(`Could not ${action} instance — ${e.message}. Refreshing...`); fetchInstances(); }
    };

    // Window-level by contract: the tile's inline onclick is behavior-frozen (delegating it is a ledger item).
    window.createGlobalShare = async function(btn) {
        if (!(btn instanceof HTMLButtonElement)) {
            throw new Error('createGlobalShare: the Create button element is required — the busy state rides it');
        }
        if (btn.disabled) return;
        const originalLabel = btn.textContent;
        btn.disabled = true; btn.classList.add('busy'); btn.textContent = 'Creating…';
        try {
            const res = await fetch('/api/instances/global/create', { method: 'POST' });
            if (!res.ok) {
                const body = await res.json().catch(() => null); // non-JSON body — keep the status line
                throw new Error(body?.reason || `server responded ${res.status}`);
            }
            fetchInstances(); // auto-refresh — the new instance lands last
        } catch (e) {
            alert(`Could not create the global project — ${e.message}.`);
            btn.disabled = false; btn.classList.remove('busy'); btn.textContent = originalLabel;
        }
    };

    // ── DB size gauge + Clean old logs ──
    const dbFilesHint = 'logs.db + logs.db-wal + logs.db-shm';
    const dbWatchBytes = 500 * 1024 * 1024; // amber heads-up at half the 1 GB clean threshold
    let cleaningPaths = new Set();

    const cleanConfirmMessage = (sizeLabel) =>
        `Clean old logs? All records and logs older than 1 month will be permanently deleted from this database (${sizeLabel}). This cannot be undone.`;

    function cleanResultMessage(data) {
        if (data.vacuumed === false) {
            return 'Old logs were deleted, but the database file couldn’t be compacted while the instance was writing. Its size will settle on the next clean.';
        }
        if (typeof data.bytesReclaimed === 'number' && data.bytesReclaimed > 0) {
            return `Old logs cleaned — reclaimed ${formatBytes(data.bytesReclaimed)}.`;
        }
        return 'Old logs cleaned.';
    }

    // let, not a function declaration: the ISOLATED_RUN suite stubs and restores this binding.
    let cleanOldLogs = async function(encodedPath, bytes) {
        if (cleaningPaths.has(encodedPath)) return;
        if (!confirm(cleanConfirmMessage(formatBytes(bytes)))) return;
        cleaningPaths.add(encodedPath);
        try {
            const res = await fetch(`/api/instances/${encodedPath}/clean`, { method: 'POST' });
            if (!res.ok) throw new Error(`Server responded ${res.status}`);
            alert(cleanResultMessage(await res.json()));
        } catch (e) {
            alert(`Could not clean instance — ${e.message}. Refreshing...`);
        } finally {
            cleaningPaths.delete(encodedPath);
            fetchInstances();
        }
    };

    /** @param {boolean | null | undefined} value @returns {boolean | null} */
    function optionalFlag(value) { return value === undefined ? null : value; }

    function buildTreeFromPaths(instancesData) {
        // Build a map of path -> parentPath from API data
        const parentMap = {};
        globalSharePaths = new Set();
        instancesData.forEach(d => {
            parentMap[d.path] = d.parentPath || null;
            if (d.isGlobalShare) globalSharePaths.add(d.path);
        });
        instanceParentMap = parentMap;

        // Compute depth and rootPath for each instance
        function computeDepthAndRoot(path) {
            let depth = 0;
            let current = path;
            const visited = new Set();
            while (parentMap[current] && !visited.has(current)) {
                visited.add(current);
                const parent = parentMap[current];
                // Only count if parent actually exists in our instance list
                if (!Object.hasOwn(parentMap, parent)) break;
                depth++;
                current = parent;
            }
            return { depth, rootPath: current };
        }

        const instances = instancesData.map(instanceData => {
            const path = instanceData.path;
            const parts = path.split('/').filter(c => c.length > 0);
            const name = parts[parts.length - 1] || path;
            const isExpanded = expandedInstances.has(path);
            const state = instanceData.state || instanceStateCache[path];
            const stateAvailable = state && state.lastLoopAtUnixMs !== null;
            if (stateAvailable) {
                instanceStateCache[path] = state;
            }
            const { depth, rootPath } = computeDepthAndRoot(path);
            return {
                name: name,
                fullPath: path,
                expanded: isExpanded,
                personasLoaded: isExpanded && instancePersonas[path] !== undefined,
                personas: instancePersonas[path] || [],
                workflowsLoaded: isExpanded && instanceWorkflows[path] !== undefined,
                workflows: instanceWorkflows[path] || [],
                state: state,
                manualActive: instanceData.manualActive || 0,
                manualCompleted: instanceData.manualCompleted || 0,
                unreadNotifications: instanceData.unreadNotifications || 0,
                graphMcpAuthMissing: instanceData.graphMcpAuthMissing || 0,
                dbSizeBytes: instanceData.dbSizeBytes || 0,
                needsClean: instanceData.needsClean === true,
                ideasPaused: instanceData.ideasPaused === true,
                depth: depth,
                rootPath: rootPath,
                parentPath: parentMap[path] || null,
                configEnabled: optionalFlag(instanceData.configEnabled),
                processRunning: optionalFlag(instanceData.processRunning)
            };
        });

        // Compute child counts for each instance
        const childCounts = {};
        instances.forEach(inst => {
            if (inst.parentPath) {
                childCounts[inst.parentPath] = (childCounts[inst.parentPath] || 0) + 1;
            }
        });
        instances.forEach(inst => {
            inst.childCount = childCounts[inst.fullPath] || 0;
        });

        // Sort: depth-first traversal grouped by root, siblings alphabetical
        const byRoot = {};
        instances.forEach(inst => {
            const r = inst.rootPath;
            if (!byRoot[r]) byRoot[r] = [];
            byRoot[r].push(inst);
        });
        Object.values(byRoot).forEach(group => {
            group.sort((a, b) => {
                if (a.depth !== b.depth) return a.depth - b.depth;
                return a.name.localeCompare(b.name);
            });
        });
        // Roots in alphabetical order
        const rootOrder = Object.keys(byRoot).sort((a, b) => {
            const nameA = a.split('/').filter(c => c.length > 0).pop() || a;
            const nameB = b.split('/').filter(c => c.length > 0).pop() || b;
            return nameA.localeCompare(nameB);
        });
        // Flatten into depth-first order
        const sorted = [];
        function addChildren(rootPath, parentPath, depth) {
            const children = byRoot[rootPath].filter(i => {
                if (depth === 0) return i.depth === 0 && i.fullPath === rootPath;
                return i.depth === depth && parentMap[i.fullPath] === parentPath;
            });
            children.forEach(child => {
                sorted.push(child);
                addChildren(rootPath, child.fullPath, depth + 1);
            });
        }
        rootOrder.forEach(root => {
            addChildren(root, null, 0);
        });

        // The global share instance is pinned LAST — it is the machine-wide
        // library every other project reads from, not a sibling project, so
        // it never interleaves with the project families above.
        const ordered = sorted.filter(i => !globalSharePaths.has(i.fullPath))
            .concat(sorted.filter(i => globalSharePaths.has(i.fullPath)));

        return {
            instances: ordered,
            globalShareMissing: globalSharePaths.size === 0
        };
    }

    // MARK: the tree's one write
    /** @typedef {{ path: string, start: number, end: number, pickerOpen: boolean }} IdeaSeat */
    /** @typedef {{ fullPath: string, name: string, rootPath: string, depth: number, expanded?: boolean }} TreeNode */
    /** @typedef {{ instances: readonly TreeNode[], globalShareMissing: boolean }} InstanceTree */

    /** @param {ParentNode} scope @returns {IdeaSeat | null} */
    function captureIdeaSeat(scope) {
        const active = document.activeElement;
        if (!(active instanceof HTMLTextAreaElement) || !active.classList.contains('idea-text')) return null;
        const cap = active.closest('.idea-capture');
        assertContract(cap instanceof HTMLElement, 'captureIdeaSeat: an .idea-text always sits inside an .idea-capture');
        if (!scope.contains(cap)) return null;
        return { path: ideaPathOf(cap), start: active.selectionStart, end: active.selectionEnd, pickerOpen: cap.querySelector('.idea-picker.open') !== null };
    }

    /** @param {IdeaSeat} seat @param {ParentNode} scope */
    function restoreIdeaSeat(seat, scope) {
        const cap = scope.querySelector(`.idea-capture[data-instance-path="${CSS.escape(seat.path)}"]`);
        if (!(cap instanceof HTMLElement)) return;
        const text = cap.querySelector('.idea-text');
        if (!(text instanceof HTMLTextAreaElement)) return;
        text.focus({ preventScroll: true });
        text.setSelectionRange(seat.start, seat.end);
        if (seat.pickerOpen) reopenIdeaPicker(cap);
    }

    /** @param {ParentNode} scope */
    function reopenIdeaPicker(scope) {
        const picker = scope.querySelector('.idea-picker');
        if (picker === null) return;
        openIdeaPicker(picker);
    }

    /** @param {ParentNode} scope */
    function markRestoredComposers(scope) {
        scope.querySelectorAll('.idea-capture.open').forEach(cap => {
            cap.classList.add('restored');
            observeIdeaSize(cap); // the write replaced the node — the drag's listener rides the new one
        });
    }

    /** @param {string} html @param {HTMLElement} [scope] */
    function replaceTree(html, scope) {
        assertContract(typeof html === 'string', 'replaceTree: the tree write takes markup');
        const tree = scope === undefined ? content : scope;
        assertContract(tree instanceof HTMLElement, 'replaceTree: the tree needs a scope — #content or the suite\'s host');
        const seat = captureIdeaSeat(tree);
        tree.innerHTML = html;
        markRestoredComposers(tree);
        if (seat) restoreIdeaSeat(seat, tree);
    }

    /** @param {TreeNode[]} family */
    function familyHtml(family) {
        assertContract(family.length > 0, 'familyHtml: a family is never empty — familiesHtml pushes one root per family');
        const hue = getInstanceHue(family[0].fullPath, family[0].rootPath);
        return `<div class="instance-family" style="--hue:${hue}">${family.map(renderInstanceNode).join('')}</div>`;
    }

    // Group instances into family wrappers for the carpet background
    /** @param {readonly TreeNode[]} instances */
    function familiesHtml(instances) {
        assertContract(Array.isArray(instances), 'familiesHtml: the tree hands a list of instances');
        /** @type {TreeNode[][]} */ const families = [];
        instances.forEach(instance => {
            const last = families[families.length - 1];
            if (!last || last[0].rootPath !== instance.rootPath) families.push([instance]);
            else last.push(instance);
        });
        return families.map(familyHtml).join('');
    }

    // LAST cell: no worker at the share — offer to create it; the created instance takes that slot
    /** @param {InstanceTree} tree */
    function renderTreeHtml(tree) {
        assertContract(Array.isArray(tree.instances), 'renderTreeHtml: the tree carries its instance list');
        const cells = tree.instances.length === 0
            ? placeholderModule.html({ pose: 'empty', title: 'No instances found', hints: [launchHint] })
            : familiesHtml(tree.instances);
        const tail = tree.globalShareMissing ? renderCreateGlobalCell() : '';
        return `<div class="tree-container" role="tree" aria-label="Instance tree">
            <div class="instances-list">${cells}${tail}</div>
        </div>`;
    }

    /** @param {InstanceTree} tree */
    function reloadExpanded(tree) {
        assertContract(Array.isArray(tree.instances), 'reloadExpanded: the tree carries its instance list');
        tree.instances.filter(i => i.expanded).forEach(instance => {
            const node = document.querySelector(`.instance-node[data-path="${CSS.escape(instance.fullPath)}"]`);
            if (node) loadManualWorkflowsForInstance(instance.fullPath, node);
        });
    }

    /** @param {InstanceTree} tree */
    function renderTree(tree) {
        replaceTree(renderTreeHtml(tree));
        paintTiles(tree);
        reloadExpanded(tree);
        applyProjectFilter(); // the poll's tree write re-hides what the query hid
    }

    // MARK: the project tiles
    const TILE_CLASS = 'tile';
    const TILE_SELECTOR = `.${TILE_CLASS}`;
    const TILE_SHEET = 'tiles.css';
    const TILE_TARGET_SELECTOR = '.instance-node';
    const TILE_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
    const TILE_FLEET_FLOOR = 2;
    const tileMarkupByRail = new WeakMap();

    /** @param {TreeNode} instance @returns {string} */
    function tileHtml(instance) {
        assertContract(typeof instance.fullPath === 'string' && instance.fullPath !== '' && typeof instance.name === 'string',
            'tileHtml: an instance carries its fullPath and its name');
        assertContract(typeof instance.rootPath === 'string' && instance.rootPath !== '' && Number.isInteger(instance.depth) && instance.depth >= 0,
            'tileHtml: an instance carries its rootPath and a non-negative integer depth — the tree sets both, a chip never guesses');
        const hue = getInstanceHue(instance.fullPath, instance.rootPath);
        assertContract(Number.isFinite(hue), 'tileHtml: the family hue is a finite degree count — --hue is painted, never parsed');
        return `<button type="button" class="${CELL_CLASS} ${TILE_CLASS}" data-path="${esc(instance.fullPath)}" title="${esc(instance.fullPath)}"
            style="--hue:${hue};--depth:${instance.depth};background-color:${getInstanceColor(instance.fullPath, instance.rootPath, instance.depth)}"><span class="tile-swatch" aria-hidden="true"></span><span class="tile-label">${esc(instance.name)}</span></button>`;
    }

    /** @param {InstanceTree} tree @param {HTMLElement} [rail=tileRail] */
    function paintTiles(tree, rail = tileRail) {
        assertContract(rail instanceof HTMLElement, 'paintTiles: the rail is #project-tiles or the suite\'s host');
        assertContract(Array.isArray(tree.instances), 'paintTiles: the tree carries its instance list');
        const html = tree.instances.map(tileHtml).join('');
        rail.hidden = tree.instances.length < TILE_FLEET_FLOOR;
        if (tileMarkupByRail.get(rail) === html) return;
        rewriteTiles(rail, html);
    }

    /** @param {HTMLElement} rail @param {string} html */
    function rewriteTiles(rail, html) {
        assertContract(rail instanceof HTMLElement, 'rewriteTiles: the rail is an element — the suite may hand its own host');
        const seat = tileFocusOf(rail);
        rail.innerHTML = html;
        tileMarkupByRail.set(rail, html);
        if (seat !== null) focusTile(rail, seat);
    }

    /** @param {HTMLElement} rail @returns {string | null} */
    function tileFocusOf(rail) {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement) || !rail.contains(active)) return null;
        return pathOf(active);
    }

    /** @param {HTMLElement} seat @returns {string} */
    function pathOf(seat) {
        const path = seat.dataset.path;
        assertContract(typeof path === 'string' && path !== '', 'pathOf: a painted cell or chip carries its data-path — markup drift');
        return path;
    }

    /** @param {HTMLElement} rail @param {string} path */
    function focusTile(rail, path) {
        const tile = rail.querySelector(`${TILE_SELECTOR}[data-path="${CSS.escape(path)}"]`);
        if (tile instanceof HTMLElement) tile.focus({ preventScroll: true });
    }

    /** @param {string} path */
    function scrollToInstance(path) {
        paintLandingStack(); // the offset is the sticky stack's real height at this tap — never a constant
        const node = document.querySelector(`${TILE_TARGET_SELECTOR}[data-path="${CSS.escape(path)}"]`);
        assertContract(node instanceof HTMLElement, 'scrollToInstance: every chip answers a rendered node — one tree painted both');
        node.scrollIntoView({ behavior: window.matchMedia(TILE_MOTION_QUERY).matches ? 'auto' : 'smooth', block: 'start' });
    }

    let tileRailBound = false;

    function bindTileRail() {
        assertContract(tileRail instanceof HTMLElement, 'bindTileRail: #project-tiles is required wiring, not an optional skin');
        assertContract(!tileRailBound, 'bindTileRail: the rail takes one listener — a second bind scrolls twice per tap');
        tileRailBound = true;
        tileRail.addEventListener('click', event => {
            const tile = event.target instanceof Element ? event.target.closest(TILE_SELECTOR) : null;
            if (!(tile instanceof HTMLElement)) return;
            const path = pathOf(tile);
            if (search.kind === SEARCH.IDLE) scrollToInstance(path);
            else landOn(path);
        });
    }

    // MARK: the project search — the page owns the effect alone: IDLE → SEARCHING (a query prunes, keeping the hits and their lineage) → ARRIVED (a chip tap parks the query and names the place)
    const FILTER_ROW = '#proj-ext';
    const FILTER_TOGGLE = '#search-toggle';
    const FILTER_INPUT_SELECTOR = '#filter-input';
    const FILTER_STATUS_SELECTOR = '#filter-status';
    const FILTER_LIVE_SELECTOR = '#filter-live';
    const FILTER_EMPTY_SELECTOR = '#filter-empty';
    const FILTER_SHEET = 'filter.css';
    const FILTER_FIELD_SHEET = 'field.css';
    const FILTER_CLEAR_CLASS = 'filter-clear';
    const FILTER_BACK_CLASS = 'filter-back';
    const FILTER_LABEL = 'project search';
    const NAME_LABEL_SELECTOR = '.instance-name';
    const TILE_LABEL_SELECTOR = '.tile-label';
    const FAMILY_SELECTOR = '.instance-family';
    const OFFER_SELECTOR = '.instance-node:not([data-path])';
    const HEADER_SELECTOR = '.instance-header';
    const CONTEXT_CLASS = 'is-context';
    const CONTEXT_TAG_CLASS = 'instance-context-tag';
    const LANDED_CLASS = 'is-landed';
    const ARRIVAL_CLASS = 'is-arrived';
    const FOLDED_CLASS = 'is-folded';
    const MISSED_CLASS = 'is-missed';
    const LANDING_CLEARANCE_PX = 12; // = tiles.css --tile-landing-clearance, the pre-measurement fallback
    const LANDING_OFFSET_VAR = '--landing-offset';
    const LANDING_DECK_VAR = '--landing-deck-h';
    const CLEAR_KEY = 'Escape';
    const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
    const PICKER_SELECTOR = '.persona-selector-wrapper, .idea-picker'; // each owns its own Escape
    /** @type {readonly string[]} */
    const NO_WORDS = Object.freeze([]);
    const FILTER_TOOLTIP = 'Filters the projects below by name or path.\nMultiple words: every word must match.\nA tap on a chip takes you to that project and keeps the filter.\nPress / to focus · Esc to clear';
    const ANNOUNCE_DELAY_MS = 400;
    const NO_TIMER = 0;
    const PROJECT_NOUN = 'project';
    const SEARCH = Object.freeze({ IDLE: 'idle', SEARCHING: 'searching', ARRIVED: 'arrived' });
    /** @typedef {{ kind: typeof SEARCH.IDLE } | { kind: typeof SEARCH.SEARCHING, query: string } | { kind: typeof SEARCH.ARRIVED, query: string, path: string }} SearchState */
    /** @typedef {{ arm: () => void, focusOpen: () => void, clear: () => void }} DeckHandle */
    /** @type {SearchState} */
    let search = { kind: SEARCH.IDLE };
    let announceTimer = NO_TIMER;
    /** @type {DeckHandle | null} */
    let projectDeck = null;

    /** @param {SearchState} state @returns {string} the words in the box — none in IDLE */
    function queryOf(state) { return state.kind === SEARCH.IDLE ? '' : state.query; }

    /** an aria flag is present as "true" or absent, never "false" @param {Element} seat @param {string} name @param {boolean} on */
    function markAria(seat, name, on) {
        if (on) seat.setAttribute(name, 'true');
        else seat.removeAttribute(name);
    }

    /** @returns {HTMLElement} */
    function filterRow() { return sanityKit.mustFind(document, FILTER_ROW, FILTER_LABEL); }

    /** @returns {HTMLInputElement} */
    function filterInput() {
        const input = sanityKit.mustFind(document, FILTER_INPUT_SELECTOR, FILTER_LABEL);
        if (!(input instanceof HTMLInputElement)) throw new Error(`search: ${FILTER_INPUT_SELECTOR} is an <input> — the deck summons it`);
        return input;
    }

    /** @returns {HTMLElement} */
    function filterStatus() { return sanityKit.mustFind(document, FILTER_STATUS_SELECTOR, 'filter status'); }
    /** @returns {HTMLElement} */
    function filterEmpty() { return sanityKit.mustFind(document, FILTER_EMPTY_SELECTOR, 'no-match card seat'); }
    /** @returns {HTMLElement} */
    function filterLive() { return sanityKit.mustFind(document, FILTER_LIVE_SELECTOR, 'live announcer'); }
    /** @returns {HTMLElement} */
    function headerRail() { return sanityKit.mustFind(document, 'header.hdr', 'the header rail'); }

    /** @param {ParentNode} scope @returns {HTMLElement[]} */
    function projectNodesIn(scope) {
        return [...scope.querySelectorAll(`${TILE_TARGET_SELECTOR}[data-path]`)].filter(node => node instanceof HTMLElement);
    }

    /** @param {HTMLElement} seat @param {string} labelSelector @returns {string} */
    function projectHay(seat, labelSelector) {
        const label = seat.querySelector(labelSelector);
        assertContract(label instanceof HTMLElement, `projectHay: ${labelSelector} is required wiring — a seat with no name cannot be found`);
        return `${textOf(label)} ${pathOf(seat)}`;
    }

    /** @param {HTMLElement} node @returns {string} */
    function textOf(node) {
        const text = node.textContent;
        assertContract(typeof text === 'string', 'textOf: an element carries text — null is a document, not markup');
        return text;
    }

    /** @param {HTMLElement} seat @param {string} labelSelector @param {string[]} words @returns {boolean} */
    function projectMatches(seat, labelSelector, words) {
        return words.length > 0 && filterKit.matches(projectHay(seat, labelSelector), words);
    }

    /** @param {Element | null} label @param {readonly string[]} words */
    function paintHits(label, words) {
        if (!(label instanceof HTMLElement)) return;
        const text = textOf(label);
        if (words.length === 0) label.replaceChildren(text);
        else label.innerHTML = hl(text, words); // escape-first — the query is user-typed and lands in innerHTML
    }

    /** @param {string} path @returns {string[]} */
    function rawAncestorsOf(path) {
        assertContract(typeof path === 'string' && path !== '', 'rawAncestorsOf: a path is a non-empty string — the parent map is keyed by full paths');
        /** @type {string[]} */ const chain = [];
        for (let p = instanceParentMap[path]; typeof p === 'string' && p !== '' && !chain.includes(p); p = instanceParentMap[p]) chain.unshift(p);
        return chain;
    }

    /** @param {string} path @returns {string[]} */
    function ancestorsOf(path) { return rawAncestorsOf(path).filter(ancestor => Object.hasOwn(instanceParentMap, ancestor)); }

    /** @param {string} path @returns {string} */
    function nameOfPath(path) {
        assertContract(typeof path === 'string' && path !== '', 'nameOfPath: a path is a non-empty string — its last segment is the name');
        const segments = path.split('/').filter(Boolean);
        return segments.length === 0 ? path : segments[segments.length - 1];
    }

    /** @param {HTMLElement[]} nodes @param {string[]} words @returns {Set<string>} */
    function hitPaths(nodes, words) {
        return new Set(nodes.filter(node => projectMatches(node, NAME_LABEL_SELECTOR, words)).map(node => pathOf(node)));
    }

    /** @param {Set<string>} hits @param {ParentNode} scope @returns {{ stage: Set<string>, parents: Set<string> }} */
    function queryStage(hits, scope) {
        assertContract(hits instanceof Set, 'queryStage: the plan hands its hits as a set');
        /** @type {Set<string>} */ const stage = new Set(hits), parents = new Set();
        hits.forEach(hit => rawAncestorsOf(hit).forEach(ancestor => { stage.add(ancestor); parents.add(ancestor); }));
        projectPathsIn(scope).forEach(path => { if (rawAncestorsOf(path).some(ancestor => hits.has(ancestor))) stage.add(path); });
        return { stage, parents };
    }

    /** @param {ParentNode} scope @returns {string[]} */
    function projectPathsIn(scope) { return projectNodesIn(scope).map(node => pathOf(node)); }

    /** @param {ParentNode} [scope=content] @param {HTMLElement} [rail=tileRail] */
    function applyProjectFilter(scope = content, rail = tileRail) {
        const words = filterKit.tokens(queryOf(search));
        const nodes = projectNodesIn(scope);
        dropVanishedLanding(nodes);
        const plan = queryPlan(nodes, scope, words);
        nodes.forEach(node => pruneCell(node, plan, words));
        pruneFamilies(scope, words);
        pruneChips(rail, words);
        paintReads(plan.hits.size, nodes.length, words.length > 0);
    }

    /** @param {HTMLElement[]} nodes @param {ParentNode} scope @param {string[]} words @returns {{ hits: Set<string>, stage: Set<string>, parents: Set<string> }} */
    function queryPlan(nodes, scope, words) {
        const hits = hitPaths(nodes, words);
        const { stage, parents } = queryStage(hits, scope);
        return { hits, stage, parents };
    }

    /** @param {HTMLElement[]} nodes */
    function dropVanishedLanding(nodes) {
        if (search.kind !== SEARCH.ARRIVED) return;
        const { path, query } = search;
        if (nodes.some(node => node.dataset.path === path)) return;
        search = { kind: SEARCH.SEARCHING, query };
    }

    /** @param {HTMLElement} node @param {{ hits: Set<string>, stage: Set<string>, parents: Set<string> }} plan @param {string[]} words */
    function pruneCell(node, plan, words) {
        const path = pathOf(node);
        const hit = plan.hits.has(path); // the plan already read the haystack — one pass decides every cell
        const context = words.length > 0 && !hit && plan.stage.has(path);
        node.hidden = words.length > 0 && !hit && !context;
        node.classList.toggle(CONTEXT_CLASS, context);
        paintCellInk(node, hit ? words : NO_WORDS, context ? relationshipOf(path, plan.parents) : null);
        paintLanded(node, path);
    }

    /** @typedef {'parent' | 'child'} Relationship */
    /** @param {string} path @param {Set<string>} parents @returns {Relationship} */
    function relationshipOf(path, parents) { return parents.has(path) ? 'parent' : 'child'; }
    // TODO(ux): siblings are deliberately NOT context — a parent with fifteen children would turn a focused view back into the full list; the way in is a 'sibling' tag grammar.

    /** @param {HTMLElement} node @param {readonly string[]} words @param {Relationship | null} tag */
    function paintCellInk(node, words, tag) {
        paintHits(node.querySelector(NAME_LABEL_SELECTOR), words);
        paintContextTag(node, tag);
    }

    /** re-applied by every filter pass — the poll's tree write cannot erase the landing @param {HTMLElement} node @param {string} path */
    function paintLanded(node, path) {
        const landed = search.kind === SEARCH.ARRIVED && search.path === path;
        node.classList.toggle(LANDED_CLASS, landed);
        markAria(node, 'aria-current', landed);
    }

    /** @param {HTMLElement} node @param {Relationship | null} tag */
    function paintContextTag(node, tag) {
        const header = node.querySelector(HEADER_SELECTOR);
        if (!(header instanceof HTMLElement)) return;
        const held = header.querySelector(`.${CONTEXT_TAG_CLASS}`);
        if (tag === null) { if (held instanceof HTMLElement) held.remove(); return; }
        const seat = held instanceof HTMLElement ? held : contextTagIn(header);
        seat.textContent = tag;
    }

    /** @param {HTMLElement} header @returns {HTMLElement} */
    function contextTagIn(header) {
        const tag = document.createElement('span');
        tag.className = CONTEXT_TAG_CLASS;
        header.append(tag); // last flex item — it takes the hidden action strip's seat
        return tag;
    }

    /** @param {ParentNode} scope @param {string[]} words */
    function pruneFamilies(scope, words) {
        scope.querySelectorAll(OFFER_SELECTOR).forEach(offer => { if (offer instanceof HTMLElement) offer.hidden = words.length > 0; });
        scope.querySelectorAll(FAMILY_SELECTOR).forEach(family => {
            if (!(family instanceof HTMLElement)) return;
            const children = [...family.children].filter(child => child instanceof HTMLElement);
            family.hidden = children.length > 0 && children.every(child => child.hidden);
        });
    }

    /** @param {HTMLElement} rail @param {string[]} words */
    function pruneChips(rail, words) {
        const chips = [...tilesIn(rail)];
        chips.forEach(chip => pruneChip(chip, words));
        const lit = chips.filter(chip => !chip.classList.contains(FOLDED_CLASS)).length;
        rail.classList.toggle(MISSED_CLASS, words.length > 0 && lit === 0);
        rail.hidden = chips.length === 0 || (words.length === 0 && chips.length < TILE_FLEET_FLOOR); // the two-chip floor is a rule about the IDLE fleet
    }

    /** @param {HTMLElement} chip @param {string[]} words */
    function pruneChip(chip, words) {
        const hit = projectMatches(chip, TILE_LABEL_SELECTOR, words);
        chip.classList.toggle(FOLDED_CLASS, words.length > 0 && !hit);
        paintLandedChip(chip, words.length > 0 && !hit, hit ? words : NO_WORDS);
    }

    /** @param {HTMLElement} chip @param {boolean} folded @param {readonly string[]} words */
    function paintLandedChip(chip, folded, words) {
        const landed = search.kind === SEARCH.ARRIVED && search.path === chip.dataset.path;
        chip.classList.toggle(LANDED_CLASS, landed);
        chip.tabIndex = folded ? -1 : 0;
        markAria(chip, 'aria-hidden', folded);
        markAria(chip, 'aria-current', landed);
        paintHits(chip.querySelector(TILE_LABEL_SELECTOR), words);
    }

    /** @param {number} hits @param {number} total @param {boolean} active */
    function paintReads(hits, total, active) {
        assertContract(Number.isInteger(hits) && hits >= 0 && Number.isInteger(total) && hits <= total,
            'paintReads: the counts are non-negative integers and the hits never outnumber the fleet');
        paintStatusLine(hits, total, active);
        paintNoMatchCard(hits, total, active);
        filterInput().disabled = total === 0 && !active; // an empty fleet offers nothing to find — the deck stays reachable to clear
        announceFilter(active ? announceText(hits, total) : '');
    }

    /** @param {number} hits @param {number} total @param {boolean} active */
    function paintStatusLine(hits, total, active) {
        const place = active && search.kind === SEARCH.ARRIVED ? search.path : null;
        const status = filterStatus();
        const missed = active && place === null && hits === 0;
        status.hidden = !active || missed;
        status.classList.toggle(ARRIVAL_CLASS, place !== null);
        if (place !== null) status.innerHTML = placeStripHtml(place, total);
        else if (active && !missed) status.innerHTML = statusHtml(hits);
    }

    /** @param {number} hits @param {number} total @param {boolean} active */
    function paintNoMatchCard(hits, total, active) {
        const empty = filterEmpty();
        empty.hidden = !(active && hits === 0);
        if (!empty.hidden) bindNoMatchCard(empty, total);
    }

    /** @param {number} hits @returns {string} */
    function matchesRead(hits) {
        console.assert(Number.isInteger(hits) && hits >= 0, 'search: the count is a non-negative integer — the context rows around the hits are not matches');
        return `${hits} ${hits === 1 ? 'match' : 'matches'}`;
    }

    /** @param {number} hits @returns {string} */
    function statusHtml(hits) {
        return `${matchesRead(hits)} · <button class="${FILTER_CLEAR_CLASS}" type="button">clear</button>`;
    }

    /** @param {string} path @param {number} total @returns {string} */
    function placeStripHtml(path, total) {
        const chain = ancestorsOf(path).map(ancestor => `<span class="filter-chain-link">${esc(nameOfPath(ancestor))}</span>`);
        chain.push(`<span class="filter-chain-here">${esc(nameOfPath(path))}</span>`);
        return `<span class="filter-chain">${chain.join('<span class="filter-chain-sep">/</span>')}</span>
            <button class="${FILTER_BACK_CLASS}" type="button">↩ back to all ${total} ${pluralProjects(total)}</button>`;
    }

    /** @param {number} total @returns {string} */
    function pluralProjects(total) { return total === 1 ? PROJECT_NOUN : `${PROJECT_NOUN}s`; }

    /** @param {number} hits @param {number} total @returns {string} */
    function announceText(hits, total) {
        if (search.kind === SEARCH.ARRIVED) return `${nameOfPath(search.path)}, ${fleetOrdinalOf(search.path)} of ${total} ${pluralProjects(total)}`;
        return hits > 0 ? `${matchesRead(hits)} in ${total} ${pluralProjects(total)}` : `No ${PROJECT_NOUN}s match`;
    }

    /** @param {string} path @returns {number} */
    function fleetOrdinalOf(path) {
        const ordinal = projectPathsIn(content).indexOf(path) + 1;
        assertContract(ordinal > 0, 'fleetOrdinalOf: the landed path is in the fleet — dropVanishedLanding retires a vanished landing first');
        return ordinal;
    }

    /** the query rides the title raw — the kit escapes it once @param {number} total @returns {string} */
    function noMatchHtml(total) {
        return placeholderModule.html({
            pose: 'empty', icon: searchXIcon(), title: `No ${PROJECT_NOUN}s match “${queryOf(search).trim()}”`,
            hints: [`Every word must appear in the ${PROJECT_NOUN}'s name or path.`],
            action: { label: `Show all ${total} ${pluralProjects(total)}` },
        });
    }

    // viewBox-only, like every kit glyph — .placeholder-icon svg pins the one icon size (placeholder.css)
    function searchXIcon() {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m13.5 8.5-5 5"/><path d="m8.5 8.5 5 5"/><path d="m21 21-4.3-4.3"/></svg>';
    }

    /** @param {HTMLElement} empty @param {number} total */
    function bindNoMatchCard(empty, total) {
        empty.innerHTML = noMatchHtml(total);
        const clear = empty.querySelector('.placeholder-action');
        if (!(clear instanceof HTMLElement)) throw new Error('search: the card\'s clear handle is missing — the placeholder kit owns the markup');
        clear.addEventListener('click', clearProjectFilter);
    }

    function clearProjectFilter() {
        assertContract(projectDeck !== null, 'search: the deck mounts before a seat can ask it to clear');
        projectDeck.clear();
    }

    /** @param {string} text */
    function announceFilter(text) {
        clearTimeout(announceTimer);
        if (!text) {
            announceTimer = NO_TIMER;
            filterLive().textContent = '';
            return;
        }
        announceTimer = setTimeout(() => { filterLive().textContent = text; }, ANNOUNCE_DELAY_MS);
    }

    /** @param {string} q */
    function setProjectQuery(q) {
        console.assert(typeof q === 'string', 'search: setProjectQuery takes the raw input string');
        if (q === queryOf(search)) return;
        search = q === '' ? { kind: SEARCH.IDLE } : { kind: SEARCH.SEARCHING, query: q };
        applyProjectFilter();
    }

    /** @param {string} path */
    function landOn(path) {
        assertContract(search.kind !== SEARCH.IDLE, 'search: a landing needs a query — a chip is the door into a filtered room');
        assertContract(typeof path === 'string' && path !== '', 'landOn: a landing names a path — the chip is the door');
        search = { kind: SEARCH.ARRIVED, query: queryOf(search), path };
        if (deckIsSheet()) headerKit.setOpen(filterRow(), false); // the phone's sheet closes and PARKS — the deck's own verb keeps the query
        applyProjectFilter(); // the strip, the ink and the band paint first — the scroll measures the stack off the painted page
        scrollToInstance(path);
        // TODO(ux): ARRIVED does not freeze the 30s poll — every filter pass re-applies the ink, so the counts stay honest; freezing would also rewrite assertOneJump's poll-guard claim.
    }

    /** @returns {boolean} */
    function deckIsSheet() { return getComputedStyle(filterRow()).position === 'fixed'; }
    // TODO(ux): the phone's parked dot — the search seat wears a 6px --arrival-ink dot and a "Filter active — tap to edit" title while a query is parked and the sheet is closed (design §4.6).

    /** @returns {{ offset: number, deck: number }} */
    function stickyStack() {
        const deck = headerKit.isOpen(filterRow()) ? filterRow().getBoundingClientRect().height : 0;
        return { offset: headerRail().offsetHeight + deck + filterStatus().getBoundingClientRect().height + LANDING_CLEARANCE_PX, deck };
    }

    /** @param {{ offset: number, deck: number }} [stack] */
    function paintLandingStack(stack = stickyStack()) {
        assertContract(Number.isFinite(stack.offset) && stack.offset >= 0 && Number.isFinite(stack.deck) && stack.deck >= 0,
            'paintLandingStack: the stack is measured in finite pixels — never a constant');
        const root = document.documentElement;
        root.style.setProperty(LANDING_OFFSET_VAR, `${stack.offset}px`);
        root.style.setProperty(LANDING_DECK_VAR, `${stack.deck}px`);
    }

    /** @param {KeyboardEvent} event */
    function onLandedKey(event) {
        if (event.key !== CLEAR_KEY) return;
        if (search.kind !== SEARCH.ARRIVED) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target === null || TYPING_TAGS.has(target.tagName) || target.closest(PICKER_SELECTOR) !== null) return;
        event.preventDefault();
        clearProjectFilter();
    }

    function bindProjectFilter() {
        const input = filterInput();
        input.title = FILTER_TOOLTIP;
        projectDeck = filterKit.mount({ input, row: filterRow(), onQuery: setProjectQuery, parks: true });
        filterStatus().addEventListener('click', event => {
            const seat = event.target instanceof Element ? event.target.closest(`.${FILTER_CLEAR_CLASS}, .${FILTER_BACK_CLASS}`) : null;
            if (seat !== null) clearProjectFilter();
        });
        [tileRail, content, filterStatus()].forEach(scope => scope.addEventListener('keydown', onLandedKey)); // never document: a dialog's Escape is its own
        window.addEventListener('resize', () => { if (search.kind === SEARCH.ARRIVED) paintLandingStack(); });
    }

    function formatPath(path, parentPath) {
        if (!path) return '/';
        if (!parentPath || parentPath === path) return esc(path);
        const suffix = path.slice(parentPath.length + 1); // skip the '/' separator
        const sharedPrefix = parentPath.length > 35
            ? '…/'
            : esc(parentPath) + '/';
        return `<span class="path-shared">${sharedPrefix}</span><span class="path-unique">${esc(suffix)}</span>`;
    }

    function renderActionStrip(configEnabled, processRunning, instancePath) {
        const [btnLabel, btnTone, btnAction] = configEnabled
            ? ['Disable', 'calm', 'disable']
            : processRunning ? ['Stop', 'warn', 'stop'] : ['Delete', 'danger', 'delete'];
        const dotClass = processRunning ? 'online' : 'offline';
        return `<div class="instance-action-strip">
            <span class="status-dot ${dotClass}"></span>
            <button class="btn instance-action-btn" data-tone="${btnTone}" data-size="sm" data-action="${btnAction}" data-instance-path="${esc(instancePath)}">${btnLabel}</button>
        </div>`;
    }

    function renderStatusLabels(configEnabled, processRunning) {
        const procText = processRunning ? 'running' : 'stopped';
        const cfgText = configEnabled ? 'enabled' : 'disabled';
        return `<div class="instance-status-labels">
            <!-- <span class="status-text">Status: ${procText}</span> -->
            <!-- <span class="status-sep">&middot;</span> -->
            <span class="status-text">Auto-load: ${cfgText}</span>
        </div>`;
    }

    function renderInstanceNode(instance) {
        const pathHtml = formatPath(instance.fullPath, instance.parentPath);
        const depth = instance.depth || 0;
        const rootPath = instance.rootPath || instance.fullPath;
        const bgColor = getInstanceColor(instance.fullPath, rootPath, depth);
        const hue = getInstanceHue(instance.fullPath, rootPath);

        let headerRightHtml;
        let cellFooterHtml = '';
        let expandedContentHtml = '';

        const stateAvailable = instance.state && instance.state.lastLoopAtUnixMs !== null;
        const cfgEnabled = instance.configEnabled;
        const procRunning = instance.processRunning;

        if (cfgEnabled !== undefined && cfgEnabled !== null) {
            headerRightHtml = renderActionStrip(cfgEnabled, procRunning, instance.fullPath);
            cellFooterHtml = renderStatusLabels(cfgEnabled, procRunning);
        } else if (stateAvailable) {
            const now = Date.now();
            const lastLoopDate = new Date(instance.state.lastLoopAtUnixMs);
            const secondsSinceLastLoop = (now - lastLoopDate.getTime()) / 1000;
            const isRunning = secondsSinceLastLoop < 120;
            headerRightHtml = `<span class="instance-status ${isRunning ? 'running' : 'stopped'}" title="${isRunning ? 'Running' : 'Stopped'}">${isRunning ? '' : '∞'}</span>`;
        } else {
            headerRightHtml = `<span class="instance-status stopped" title="Offline">∞</span>`;
        }

        const personaCountHtml = getPersonaCountHtml(instance.fullPath, instance.state);
        const workflowCountHtml = getWorkflowCountHtml(instance.fullPath, instance.state);
        const manualBadgesHtml = getManualWorkflowBadgesHtml(instance.manualActive, instance.manualCompleted);

        // Graph cells whose MCP was configured with a key this computer
        // doesn't hold (keys live per machine in git-ignored secrets.json5 —
        // a fresh clone always starts without them). Surfaces HERE so the
        // user opens the graph already knowing a key is due; the link is
        // the fix's front door.
        const mcpMissing = instance.graphMcpAuthMissing || 0;
        const mcpWarnHtml = mcpMissing
            ? `<a class="graph-link mcp-warn" href="/graph.html?instance=${encodeURIComponent(instance.fullPath)}"
                   target="_blank" rel="noopener noreferrer"
                   title="Graph cells use an MCP that needs its authorization key set on this computer — open the graph to set it">mcp key${mcpMissing === 1 ? '' : 's'} × ${mcpMissing}</a>`
            : '';

        let childCountHtml = '';
        if (instance.childCount > 0) {
            const label = instance.childCount === 1 ? '1 child' : `${instance.childCount} children`;
            childCountHtml = `<span class="parent-child-count">${label}</span>`;
        }

        const dbSizeHtml = getDbSizeHtml(instance);

        if (instance.expanded) {
            const personasHtml = renderPersonasHtml(instance.personas, instance.fullPath);
            const workflowsHtml = renderWorkflowsHtml(instance.workflows, instance.fullPath);
            expandedContentHtml = renderExpandedContentHtml(instance.fullPath, personasHtml, workflowsHtml);
        }

        const badgesRowHtml = (personaCountHtml || workflowCountHtml || manualBadgesHtml || childCountHtml || mcpWarnHtml || dbSizeHtml)
            ? `<div class="instance-badges">${getGraphLinkHtml(instance.fullPath)}${getIdeasControlHtml(instance)}${mcpWarnHtml}${getNotificationsBadgeHtml(instance.fullPath, instance.unreadNotifications)}${personaCountHtml}${workflowCountHtml}${manualBadgesHtml}${childCountHtml}${dbSizeHtml}</div>`
            : '';

        const iconSaturation = Math.max(25, 50 - depth * 8);
        const iconLightness = Math.min(72, 55 + depth * 6);
        const iconColor = `hsl(${hue}, ${iconSaturation}%, ${iconLightness}%)`;

        return `
            <div class="instance-node ${instance.expanded ? 'expanded' : ''}"
                 role="treeitem"
                 aria-expanded="${instance.expanded}"
                 data-path="${esc(instance.fullPath)}"
                 data-depth="${depth}"
                 style="--indent:${depth};--hue:${hue};--depth:${depth}">
                <div class="cell instance-row" style="background-color: ${bgColor}">
                    <div class="instance-header">
                        <span class="instance-toggle">${instance.expanded ? '▾' : '▸'}</span>
                        <span class="instance-icon" style="color:${iconColor};-webkit-text-fill-color:${iconColor}">●</span>
                        <div class="instance-name-group">
                            <span class="instance-name">${esc(instance.name)}</span><span class="info-icon" data-doc="instance" title="What is an instance?">ⓘ</span>
                        </div>
                        ${headerRightHtml}
                    </div>
                    <div class="instance-path-row">
                        <span class="instance-path" title="${esc(instance.fullPath)}">${pathHtml}</span>
                    </div>
                    ${badgesRowHtml}
                    ${cellFooterHtml}
                    ${ideaCaptureRowHtml(instance.fullPath)}
                </div>
                ${expandedContentHtml}
            </div>
        `;
    }

    function renderCreateGlobalCell() {
        return `
            <div class="instance-family" style="--hue:38">
                <div class="instance-node create-global-node" data-depth="0" style="--indent:0;--hue:38;--depth:0">
                    <div class="cell cell--still instance-row create-global-row">
                        <div class="instance-header">
                            <span class="instance-icon create-global-icon" title="Not created yet">○</span>
                            <div class="instance-name-group">
                                <span class="instance-name">Global (system-wide)</span>
                            </div>
                            <div class="instance-action-strip">
                                <button class="btn instance-action-btn" data-tone="accent" data-size="sm"
                                    onclick="event.stopPropagation(); createGlobalShare(this)">Create</button>
                            </div>
                        </div>
                        <div class="instance-path-row">
                            <span class="instance-path" title="~/.local/share/openloop">~/.local/share/openloop</span>
                        </div>
                        <div class="instance-badges">
                            <span class="create-global-hint">Not created yet — the machine-wide library of personas, knowledge and workflows every project can read. Creates and starts the worker at the share.</span>
                        </div>
                    </div>
                </div>
            </div>`;
    }

    async function fetchPersonaCount(path) {
        if (personaCache[path] !== undefined) return personaCache[path];
        
        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(path)}/personas`);
            const data = await response.json();
            personaCache[path] = data.personas ? data.personas.length : 0;
            return personaCache[path];
        } catch (error) {
            console.error('Failed to fetch persona count:', error);
            return 0;
        }
    }

    async function fetchPersonas(path) {
        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(path)}/personas`);
            const data = await response.json();
            return data.personas || [];
        } catch (error) {
            console.error('Failed to fetch personas:', error);
            return [];
        }
    }

    async function fetchWorkflowCount(path) {
        if (workflowCache[path] !== undefined) return workflowCache[path];
        
        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(path)}/workflows`);
            const data = await response.json();
            workflowCache[path] = data.workflows ? data.workflows.length : 0;
            return workflowCache[path];
        } catch (error) {
            console.error('Failed to fetch workflow count:', error);
            return 0;
        }
    }

    async function fetchWorkflows(path) {
        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(path)}/workflows`);
            const data = await response.json();
            return data.workflows || [];
        } catch (error) {
            console.error('Failed to fetch workflows:', error);
            return [];
        }
    }

    async function fetchManualWorkflows(path) {
        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(path)}/manual-workflows`);
            const data = await response.json();
            return data.workflows || [];
        } catch (error) {
            console.error('Failed to fetch manual workflows:', error);
            return [];
        }
    }

    async function launchManualWorkflow(path, workflowId, ask) {
        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(path)}/manual-workflows`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    workflow_id: workflowId,
                    ask: ask
                })
            });
            if (!response.ok) {
                // statusText is empty over HTTP/2 — carry the server's own "reason"
                let reason = '';
                try {
                    const body = await response.json();
                    if (body && body.reason) reason = body.reason;
                } catch { /* non-JSON body */ }
                throw new Error(reason || `Server responded ${response.status}`);
            }
            const data = await response.json();
            return data;
        } catch (error) {
            console.error('Failed to launch manual workflow:', error);
            throw error;
        }
    }

    async function validateManualWorkflow(path, workflowId, ask) {
        const response = await fetch(`/api/instances/${encodeURIComponent(path)}/manual-workflows/validate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ workflow_id: workflowId, ask: ask })
        });
        if (response.status === 422) {
            const data = await response.json();
            return { valid: false, errors: data.errors || [] };
        }
        if (!response.ok) {
            // refusals (409 global share, etc.) carry a human-readable "reason" — surface it
            let reason = null;
            try {
                const body = await response.json();
                if (body && body.reason) reason = body.reason;
            } catch { /* non-JSON body */ }
            return {
                valid: false,
                refused: true,
                errors: [reason || `The server refused the launch (HTTP ${response.status}). Please try again.`],
                hint: response.status === 409
                    ? 'Open a project on the home page, expand it, and launch this workflow from its "Global (system-wide)" section — the run and its logs will land in that project.'
                    : null
            };
        }
        return { valid: true, errors: [] };
    }

    function showValidationErrors(launcher, errors) {
        const existing = launcher.querySelector('.launcher-validation-errors');
        if (existing) existing.remove();

        const errorsHtml = errors.length > 0
            ? errors.map(e => `<li>${esc(e)}</li>`).join('')
            : '<li>Workflow verification failed. Check workflow configuration.</li>';

        const panel = document.createElement('div');
        panel.className = 'launcher-validation-errors';
        panel.setAttribute('role', 'alert');
        panel.innerHTML = `
            <div class="error-title" aria-live="assertive">
                <span class="error-icon">\u2717</span>
                Workflow verification failed
                <span class="info-icon" data-doc="workflow-levels" title="How levels work">ⓘ</span>
            </div>
            <ul>${errorsHtml}</ul>
        `;

        const actionsDiv = launcher.querySelector('.launcher-actions');
        actionsDiv.parentNode.insertBefore(panel, actionsDiv);
    }

    // never a browser alert — Safari silently stops showing repeated alerts
    function showLaunchRefusal(launcher, message, hint) {
        const existing = launcher.querySelector('.launcher-validation-errors');
        if (existing) existing.remove();

        const panel = document.createElement('div');
        panel.className = 'launcher-validation-errors';
        panel.setAttribute('role', 'alert');
        panel.innerHTML = `
            <div class="error-title" aria-live="assertive">
                <span class="error-icon">✗</span>
                Launch refused
            </div>
            <ul><li>${esc(message)}</li></ul>
            ${hint ? `<div class="error-hint">${esc(hint)}</div>` : ''}
        `;

        const actionsDiv = launcher.querySelector('.launcher-actions');
        actionsDiv.parentNode.insertBefore(panel, actionsDiv);
    }

    async function deleteManualWorkflow(path, runId, btn) {
        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(path)}/manual-workflows/${encodeURIComponent(runId)}`, {
                method: 'DELETE'
            });
            if (!response.ok) {
                throw new Error(`Failed to delete workflow: ${response.statusText}`);
            }
            const node = btn.closest('.manual-workflow-node');
            if (node) {
                node.remove();
            }
        } catch (error) {
            console.error('Failed to delete manual workflow:', error);
            alert(`Failed to remove: ${error.message}`);
        }
    }

    async function loadManualWorkflowsForInstance(path, node) {
        try {
            const manualWorkflows = await fetchManualWorkflows(path);
            instanceManualWorkflows[path] = manualWorkflows;

            const container = node.querySelector('.manual-workflows-list[data-instance-path="' + CSS.escape(path) + '"]');
            if (container) {
                container.innerHTML = renderManualWorkflowsHtml(manualWorkflows, path);
            }
        } catch (error) {
            console.error('Failed to load manual workflows:', error);
            const container = node.querySelector('.manual-workflows-list[data-instance-path="' + CSS.escape(path) + '"]');
            if (container) {
                container.innerHTML = '<div class="subview-empty">Failed to load manual workflows</div>';
            }
        }
    }

    function renderManualWorkflowsHtml(workflows, path) {
        if (workflows.length === 0) {
            return '<div class="subview-empty">No manual workflows running</div>';
        }

        return workflows.sort((a, b) => new Date(b.started_at) - new Date(a.started_at)).map(w => {
            const statusClass = w.status === 'running' ? 'running' : (w.status === 'completed' ? 'completed' : 'failed');
            const statusIcon = w.status === 'running' ? '⟳' : (w.status === 'completed' ? '✓' : '✗');
            const startDate = new Date(w.started_at);
            const timeStr = startDate.toLocaleTimeString() + ' ' + startDate.toLocaleDateString();

            return `
                <div class="manual-workflow-node" data-run-id="${esc(w.id)}" data-instance-path="${esc(path)}">
                    <div class="manual-workflow-header">
                        <span class="manual-workflow-status ${statusClass}" title="${w.status}">${statusIcon}</span>
                        <span class="manual-workflow-workflow-id">${esc(w.workflow_id)}</span>
                        <span class="manual-workflow-time">${esc(timeStr)}</span>
                        <button class="manual-workflow-delete" data-run-id="${esc(w.id)}" data-instance-path="${esc(path)}" title="Remove">×</button>
                    </div>
                    <div class="manual-workflow-ask">${esc(w.ask)}</div>
                    ${w.output ? `<div class="manual-workflow-output">${renderLogContent(w.output)}</div>` : ''}
                </div>
            `;
        }).join('');
    }

    function openManualWorkflowLauncher(instancePath, workflowId, workflowName, workflowAsk, triggerBtn) {
        closeManualWorkflowLauncher();

        const launcherHtml = `
            <div class="manual-workflow-launcher" data-instance-path="${esc(instancePath)}" data-workflow-id="${esc(workflowId)}">
                <div class="launcher-header">
                    <h3>Launch Workflow: ${esc(workflowName)}</h3>
                    <button class="launcher-close-btn">&times;</button>
                </div>
                <div class="launcher-body">
                    <div class="form-group">
                        <label for="workflow-ask-input">Ask (task description):</label>
                        <textarea id="workflow-ask-input" class="workflow-ask-input" rows="6" placeholder="Enter the task for this workflow...">${esc(workflowAsk)}</textarea>
                    </div>
                    <div class="launcher-actions">
                        <button class="launcher-cancel-btn">Cancel</button>
                        <button class="launcher-launch-btn">Launch</button>
                    </div>
                </div>
            </div>
        `;

        const launcher = document.createElement('div');
        launcher.className = 'inline-editor manual-workflow-launcher-wrapper';
        launcher.innerHTML = launcherHtml;

        if (triggerBtn && triggerBtn.closest('.workflow-node')) {
            triggerBtn.closest('.workflow-node').parentNode.insertBefore(launcher, triggerBtn.closest('.workflow-node').nextSibling);
        } else {
            content.appendChild(launcher);
        }

        currentInlineEditor = launcher;

        const closeBtn = launcher.querySelector('.launcher-close-btn');
        const cancelBtn = launcher.querySelector('.launcher-cancel-btn');
        const launchBtn = launcher.querySelector('.launcher-launch-btn');
        const askInput = launcher.querySelector('#workflow-ask-input');

        closeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            closeManualWorkflowLauncher();
        });

        cancelBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            closeManualWorkflowLauncher();
        });

        launchBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const ask = askInput.value.trim();

            if (!ask) {
                alert('Please enter a task description');
                return;
            }

            const existingErrors = launcher.querySelector('.launcher-validation-errors');
            if (existingErrors) existingErrors.remove();

            launchBtn.disabled = true;
            launchBtn.innerHTML = '<span class="launcher-btn-spinner"></span> Verifying workflow\u2026';

            try {
                const validation = await validateManualWorkflow(instancePath, workflowId, ask);

                if (!validation.valid) {
                    if (validation.refused) {
                        showLaunchRefusal(launcher, validation.errors[0] || 'The server refused this launch.', validation.hint);
                    } else {
                        showValidationErrors(launcher, validation.errors);
                    }
                    launchBtn.disabled = false;
                    launchBtn.textContent = 'Launch';
                    return;
                }

                launchBtn.innerHTML = '<span class="launcher-btn-spinner"></span> Launching\u2026';
                await launchManualWorkflow(instancePath, workflowId, ask);
                closeManualWorkflowLauncher();

                const instanceNode = document.querySelector('.instance-node[data-path="' + CSS.escape(instancePath) + '"]');
                if (instanceNode) {
                    await loadManualWorkflowsForInstance(instancePath, instanceNode);
                }
            } catch (error) {
                alert(`Failed to launch workflow: ${error.message}`);
                launchBtn.disabled = false;
                launchBtn.textContent = 'Launch';
            }
        });

        askInput.addEventListener('input', () => {
            const errorPanel = launcher.querySelector('.launcher-validation-errors');
            if (errorPanel) errorPanel.remove();
        });

        askInput.focus();

        launcher.addEventListener('click', (e) => e.stopPropagation());
    }

    function closeManualWorkflowLauncher() {
        if (currentInlineEditor && currentInlineEditor.classList.contains('manual-workflow-launcher-wrapper')) {
            currentInlineEditor.remove();
            currentInlineEditor = null;
        }
    }

    function openPersonaSelector(levelIndex, slotIndex, personas, editor, instancePath, workflowId, allWorkflows) {
        closePersonaSelector();

        const filteredWorkflows = (allWorkflows || []).filter(w => w.id !== workflowId);
        const parentChain = getParentChain(instancePath);
        const pickerParentPersonasHtml = renderParentSectionsHtml(parentChain, 'personas');
        const pickerParentWorkflowsHtml = renderParentSectionsHtml(parentChain, 'workflows');

        const personasHtml = personas.map(p => `
            <div class="persona-selector-item" data-persona-id="${esc(p.id)}">
                ${getAvatarHtml(p.avatar)}
                <div class="persona-selector-info">
                    <div class="persona-selector-name-row">
                        <span class="persona-selector-name">${esc(p.name)}</span>
                        ${p.role ? `<span class="persona-selector-role">${esc(p.role)}</span>` : ''}
                    </div>
                    ${p.about ? `<span class="persona-selector-about">${esc(p.about)}</span>` : ''}
                </div>
            </div>
        `).join('');

        const workflowsHtml = filteredWorkflows.map(w => `
            <div class="persona-selector-item workflow-selector-item" data-workflow-id="${esc(w.id)}">
                <span class="workflow-selector-icon">○</span>
                <div class="persona-selector-info">
                    <div class="persona-selector-name-row">
                        <span class="wf-id-chip">[${esc(w.id)}]</span>
                        <span class="persona-selector-name">${esc(w.name)}</span>
                    </div>
                    ${w.desc ? `<span class="persona-selector-about">${esc(w.desc)}</span>` : ''}
                </div>
            </div>
        `).join('');

        const selectorHtml = `
            <div class="persona-selector" data-level="${levelIndex}" data-slot="${slotIndex}">
                <div class="persona-selector-header">
                    <div class="persona-selector-title-group">
                        <h3>Add to Level</h3>
                        <span class="persona-selector-hint">Select a persona or workflow to add to this level</span>
                    </div>
                    <button class="persona-selector-close-btn">&times;</button>
                </div>
                <div class="picker-tabs">
                    <button class="picker-tab active" data-tab="personas">Personas</button>
                    <button class="picker-tab" data-tab="workflows">Workflows</button>
                </div>
                <div class="selector-search-wrapper">
                    <svg class="selector-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>
                    <input class="selector-search" type="text" placeholder="Search personas…" aria-label="Search personas" autocomplete="off" spellcheck="false">
                </div>
                <div class="persona-selector-body">
                    <div class="picker-panel picker-personas-panel">
                        ${personas.length > 0 ? personasHtml : ''}
                        ${pickerParentPersonasHtml}
                        ${personas.length === 0 && parentChain.length === 0 ? '<div class="persona-selector-empty">No personas available.<br>Create a persona first to add it to this workflow.</div>' : ''}
                    </div>
                    <div class="picker-panel picker-workflows-panel" style="display:none">
                        ${filteredWorkflows.length > 0 ? workflowsHtml : ''}
                        ${pickerParentWorkflowsHtml}
                        ${filteredWorkflows.length === 0 && parentChain.length === 0 ? '<div class="persona-selector-empty">No other workflows available.<br>Create another workflow to use it as an inner step here.</div>' : ''}
                    </div>
                </div>
            </div>
        `;

        const selector = document.createElement('div');
        selector.className = 'inline-editor persona-selector-wrapper';
        selector.innerHTML = selectorHtml;
        content.appendChild(selector);

        savedInlineEditor = currentInlineEditor;
        currentInlineEditor = selector;

        const closeBtn = selector.querySelector('.persona-selector-close-btn');
        closeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            closePersonaSelector();
        });

        selector.addEventListener('click', (e) => {
            const parentHeader = e.target.closest('.parent-section-header');
            if (parentHeader) {
                e.stopPropagation();
                togglePickerParentSection(parentHeader, selector, instancePath, workflowId);
                return;
            }
            const parentItem = e.target.closest('.parent-section-body .persona-selector-item');
            if (parentItem) {
                e.stopPropagation();
                const parentPath = parentItem.closest('.parent-section').dataset.parentPath;
                const parentP = (parentInstanceData[parentPath] || {}).personas || [];
                const merged = personas.concat(parentP);
                if (parentItem.classList.contains('workflow-selector-item')) {
                    addPersonaToLevel(editor, instancePath, workflowId, levelIndex, slotIndex, ':' + parentItem.dataset.workflowId, merged);
                } else {
                    addPersonaToLevel(editor, instancePath, workflowId, levelIndex, slotIndex, parentItem.dataset.personaId, merged);
                }
                closePersonaSelector();
                return;
            }
            const retryBtn = e.target.closest('.parent-section-retry');
            if (retryBtn) {
                e.stopPropagation();
                const section = retryBtn.closest('.parent-section');
                const hdr = section.querySelector('.parent-section-header');
                section.querySelector('.parent-section-body').innerHTML = '';
                hdr.setAttribute('aria-expanded', 'false');
                togglePickerParentSection(hdr, selector, instancePath, workflowId);
                return;
            }
            e.stopPropagation();
        });

        const searchInput = selector.querySelector('.selector-search');

        selector.querySelectorAll('.picker-tab').forEach(tab => {
            tab.addEventListener('click', (e) => {
                e.stopPropagation();
                selector.querySelectorAll('.picker-tab').forEach(t => t.classList.remove('active'));
                tab.classList.add('active');
                const targetPanel = tab.dataset.tab;
                selector.querySelector('.picker-personas-panel').style.display = targetPanel === 'personas' ? '' : 'none';
                selector.querySelector('.picker-workflows-panel').style.display = targetPanel === 'workflows' ? '' : 'none';
                searchInput.value = '';
                const label = targetPanel === 'personas' ? 'personas' : 'workflows';
                searchInput.placeholder = 'Search ' + label + '…';
                searchInput.setAttribute('aria-label', 'Search ' + label);
                clearSelectorSearch(selector);
            });
        });

        searchInput.addEventListener('input', () => applySelectorFilter(selector));

        const personaItems = selector.querySelectorAll('.persona-selector-item:not(.workflow-selector-item)');
        personaItems.forEach(item => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                const personaId = item.dataset.personaId;
                addPersonaToLevel(editor, instancePath, workflowId, levelIndex, slotIndex, personaId, personas);
                closePersonaSelector();
            });
        });

        const workflowItems = selector.querySelectorAll('.workflow-selector-item');
        workflowItems.forEach(item => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                const wfId = item.dataset.workflowId;
                addPersonaToLevel(editor, instancePath, workflowId, levelIndex, slotIndex, ':' + wfId, personas);
                closePersonaSelector();
            });
        });

        const handleEscape = (e) => {
            if (e.key === 'Escape') {
                if (searchInput.value) {
                    searchInput.value = '';
                    clearSelectorSearch(selector);
                } else {
                    closePersonaSelector();
                    document.removeEventListener('keydown', handleEscape);
                }
            }
        };
        document.addEventListener('keydown', handleEscape);

        const handleClickOutside = (e) => {
            if (!selector.contains(e.target)) {
                closePersonaSelector();
                document.removeEventListener('click', handleClickOutside);
            }
        };
        setTimeout(() => document.addEventListener('click', handleClickOutside), 0);
    }

    function closePersonaSelector() {
        if (currentInlineEditor && currentInlineEditor.classList.contains('persona-selector-wrapper')) {
            currentInlineEditor.remove();
            currentInlineEditor = savedInlineEditor;
            savedInlineEditor = null;
        }
    }

    function formatTimestamp(unixMs) {
        const d = new Date(unixMs);
        return d.toLocaleTimeString() + ' ' + d.toLocaleDateString();
    }

    function renderLogContent(text, truncateThreshold = 300) {
        const copyBtn = '<button class="log-copy-btn" title="Copy text"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>';
        if (text.length > truncateThreshold) {
            return `${copyBtn}<div class="log-bubble-content truncated">${esc(text)}</div><span class="log-expand-btn">show more</span>`;
        }
        return `${copyBtn}<div class="log-bubble-content">${esc(text)}</div>`;
    }

    function renderPersonaLogsHtml(logs, personaId) {
        const filtered = logs.filter(l => {
            return l.personaId === personaId;
        });

        if (filtered.length === 0) {
            return '<div class="logs-empty">No logs for this persona</div>';
        }

        return filtered.map(log => {
            const inputBubbles = [];
            
            log.msg.parents.forEach(p => {
                inputBubbles.push(`
                    <div class="log-bubble context">
                        <span class="log-bubble-subtitle">Context from ${esc(p.id)}</span>
                        ${renderLogContent(p.text)}
                    </div>
                `);
            });
            
            if (log.msg.input) {
                inputBubbles.push(`
                    <div class="log-bubble input">
                        <span class="log-bubble-subtitle">INPUT MESSAGE${log.workflowId ? ` (${esc(log.workflowId)})` : ''}</span>
                        ${renderLogContent(log.msg.input)}
                    </div>
                `);
            }
            
            return `
            <div class="log-entry">
                <div class="log-date">${formatTimestamp(log.started_at)}</div>
                ${inputBubbles.join('')}
                <div class="log-bubble output ${log.success ? '' : 'error'}">
                    <span class="log-bubble-subtitle">output</span>
                    ${renderLogContent(log.msg.output || '(empty)')}
                </div>
                ${runTimerKit.html({ took: log.took })}
            </div>
        `;
        }).join('');
    }

    function renderExpandLink(log, instancePath) {
        if (!log.session) return '';
        const url = `/workflow-log.html?instance=${encodeURIComponent(instancePath)}&session=${encodeURIComponent(log.session)}`;
        return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="log-expand-link">expand ↗</a>`;
    }

    function renderWorkflowLogsHtml(logs, instancePath) {
        if (logs.length === 0) {
            return '<div class="logs-empty">No logs for this workflow</div>';
        }

        return logs.map(log => {
            const inputBubbles = [];

            log.msg.parents.forEach(p => {
                inputBubbles.push(`
                    <div class="log-bubble context">
                        <span class="log-bubble-subtitle">Context from ${esc(p.id)}</span>
                        ${renderLogContent(p.text)}
                    </div>
                `);
            });

            if (log.msg.input) {
                inputBubbles.push(`
                    <div class="log-bubble input">
                        <span class="log-bubble-subtitle">INPUT MESSAGE${log.workflowId ? ` (${esc(log.workflowId)})` : ''}</span>
                        ${renderLogContent(log.msg.input)}
                    </div>
                `);
            }

            return `
            <div class="log-entry">
                <div class="log-date">${formatTimestamp(log.started_at)}</div>
                ${inputBubbles.join('')}
                ${renderExpandLink(log, instancePath)}
                <div class="log-bubble output ${log.success ? '' : 'error'}">
                    <span class="log-bubble-subtitle">output</span>
                    ${renderLogContent(log.msg.output || '(empty)')}
                </div>
                ${runTimerKit.html({ took: log.took })}
            </div>
        `;
        }).join('');
    }

    async function toggleInstance(event) {
        const node = event.currentTarget;
        const path = node.dataset.path;
        
        if (!path) return;

        if (!personaCache[path]) {
            await fetchPersonaCount(path);
        }
        if (!workflowCache[path]) {
            await fetchWorkflowCount(path);
        }
        
        node.classList.toggle('expanded');
        const expanded = node.classList.contains('expanded');
        
        if (expanded) {
            expandedInstances.add(path);
        } else {
            expandedInstances.delete(path);
        }

        const toggleIcon = node.querySelector('.instance-toggle');
        if (toggleIcon) {
            toggleIcon.textContent = expanded ? '▾' : '▸';
        }
        node.setAttribute('aria-expanded', expanded);

        const instanceRow = node.querySelector('.instance-row');
        const depth = parseInt(node.dataset.depth) || 0;
        const bgColor = getInstanceColor(path, depth === 0 ? path : path, depth);
        if (instanceRow) {
            instanceRow.style.backgroundColor = bgColor;
            const state = instanceStateCache[path];

            const badgesRow = instanceRow.querySelector('.instance-badges');
            if (badgesRow) {
                const existingPersonaCount = badgesRow.querySelector('.persona-count');
                if (existingPersonaCount) existingPersonaCount.remove();
                const existingWorkflowCount = badgesRow.querySelector('.workflow-count');
                if (existingWorkflowCount) existingWorkflowCount.remove();
                const existingManualActive = badgesRow.querySelector('.manual-count-active');
                if (existingManualActive) existingManualActive.remove();
                const existingManualDone = badgesRow.querySelector('.manual-count-done');
                if (existingManualDone) existingManualDone.remove();
                badgesRow.insertAdjacentHTML('beforeend', getPersonaCountHtml(path, state));
                badgesRow.insertAdjacentHTML('beforeend', getWorkflowCountHtml(path, state));
            }
        }

        const existingExpandedContent = node.querySelector('.expanded-content');
        if (existingExpandedContent) {
            existingExpandedContent.remove();
        }

        if (expanded) {
            const [personas, workflows] = await Promise.all([
                fetchPersonas(path),
                fetchWorkflows(path)
            ]);
            instancePersonas[path] = personas;
            instanceWorkflows[path] = workflows;

            const personasHtml = renderPersonasHtml(personas, path);
            const workflowsHtml = renderWorkflowsHtml(workflows, path);
            const expandedContentHtml = renderExpandedContentHtml(path, personasHtml, workflowsHtml);
            node.insertAdjacentHTML('beforeend', expandedContentHtml);

            loadManualWorkflowsForInstance(path, node);
        }
    }

    function parsePersonaRef(input) {
        if (input.startsWith(':')) {
            return { id: input, isRW: false };
        }
        if (input.endsWith(':rw') && input.length > 3) {
            return { id: input.slice(0, -3), isRW: true };
        }
        return { id: input, isRW: false };
    }

    function formatEverySecsHint(secs) {
        if (secs === -1) return 'startup — runs once when service starts or resumes (after reboot, reinstall, or update)';
        if (secs === 0) return 'manual — never repeats';
        if (secs === 1) return 'continuous loop';
        if (secs < 60) return `every ${secs} seconds`;
        if (secs < 3600) {
            const mins = Math.floor(secs / 60);
            return mins === 1 ? 'every minute' : `every ${mins} minutes`;
        }
        const hours = Math.floor(secs / 3600);
        return hours === 1 ? 'every hour' : `every ${hours} hours`;
    }

    function getAvatarHtml(avatar) {
        if (!avatar) {
            return '<span class="persona-icon">○</span>';
        }
        return `<img class="persona-avatar" src="${esc(avatar)}" alt="" onerror="this.outerHTML='<span class=\\'persona-icon\\'>○</span>'">`;
    }

    function getPersonaStats(path, personaId) {
        const key = `${path}:${personaId}`;
        return instancePersonaStats[key] || { errors: 0, success: 0, total: 0 };
    }

    function renderPersonasHtml(personas, path) {
        if (personas.length === 0) return '<div class="subview-empty">No personas</div>';
        return personas.map(p => {
            const stat = getPersonaStats(path, p.id);
            return `
            <div class="persona-node"
                 role="treeitem"
                 draggable="true"
                 data-instance-path="${esc(path)}"
                 data-persona-id="${esc(p.id)}"
                 data-persona-name="${esc(p.name)}">
                <span class="persona-grip" title="Drag to workflow">⋮⋮</span>
                ${getAvatarHtml(p.avatar)}
                <span class="persona-label">${esc(p.name)}</span>
                <span class="persona-role">${esc(p.role || '')}</span>
                <div class="persona-stats" data-persona-id="${esc(p.id)}">
                    <span class="stat-errors" title="Errors">${stat.errors}</span>
                    <span class="stat-success" title="Success">${stat.success}</span>
                    <span class="stat-total">/ ${stat.total}</span>
                </div>
                <button class="persona-knowledge-btn" data-persona-id="${esc(p.id)}" data-persona-name="${esc(p.name)}" data-instance-path="${esc(path)}" title="Knowledge files"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg></button>
                <button class="persona-logs-btn" data-persona-id="${esc(p.id)}" data-persona-name="${esc(p.name)}" title="View logs">→</button>
            </div>
        `}).join('');
    }

    function renderWorkflowsHtml(workflows, path, launchContextPath) {
        if (workflows.length === 0) return '<div class="subview-empty">No workflows</div>';
        // Parent/Global sections launch in the current instance — the runner resolves shared objects via its lookup ladder.
        const launchPath = launchContextPath || path;
        return workflows.map(w => `
            <div class="workflow-node"
                 data-instance-path="${esc(path)}"
                 data-workflow-id="${esc(w.id)}">
                <span class="workflow-icon">○</span>
                <div class="workflow-content">
                    <div class="workflow-id-row">
                        <span class="workflow-id">${esc(w.id)}</span><span class="info-icon" data-doc="workflow" title="What is a workflow?">ⓘ</span>
                    </div>
                    <span class="workflow-label">${esc(w.name)}</span>
                    <span class="workflow-desc">${esc(w.desc || '')}</span>
                    <button class="workflow-launch-btn" data-instance-path="${esc(launchPath)}" data-workflow-id="${esc(w.id)}" data-workflow-name="${esc(w.name)}" data-workflow-ask="${esc(w.ask || '')}" title="Launch workflow manually">▶ Launch</button>
                </div>
            </div>
        `).join('');
    }

    function renderExpandedContentHtml(path, personasHtml, workflowsHtml) {
        return `
            <div class="expanded-content">
                <div class="subview personas-column">
                    <div class="subview-header">
                        <span>Personas</span>
                        <div class="subview-search-wrapper">
                            <svg class="subview-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>
                            <input class="subview-search" type="text" placeholder="Filter…" data-filter="personas" data-instance-path="${esc(path)}" aria-label="Filter personas" autocomplete="off" spellcheck="false">
                        </div>
                    </div>
                    <button class="add-item-btn" data-action="create-persona" data-instance-path="${esc(path)}">+ Add Persona</button>
                    <div class="persona-list">${personasHtml}</div>
                    ${renderParentSectionsHtml(getParentChain(path), 'personas', path)}
                </div>
                <div class="subview workflows-column">
                    <div class="subview-header">
                        <span>Workflows</span>
                        <div class="subview-search-wrapper">
                            <svg class="subview-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>
                            <input class="subview-search" type="text" placeholder="Filter…" data-filter="workflows" data-instance-path="${esc(path)}" aria-label="Filter workflows" autocomplete="off" spellcheck="false">
                        </div>
                    </div>
                    <button class="add-item-btn" data-action="create-workflow" data-instance-path="${esc(path)}">+ Add Workflow</button>
                    <div class="workflow-list">${workflowsHtml}</div>
                    ${renderParentSectionsHtml(getParentChain(path), 'workflows', path)}
                    <div class="manual-workflows-section">
                        <div class="subview-header">Manual Workflows <button class="text-btn manual-workflows-refresh" data-instance-path="${esc(path)}">Refresh</button></div>
                        <div class="manual-workflows-list" data-instance-path="${esc(path)}">
                            <div class="loading-manual-workflows">Loading...</div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }

    function getGraphLinkHtml(path) {
        return `<a class="graph-link" href="/graph.html?instance=${encodeURIComponent(path)}" target="_blank" rel="noopener noreferrer">Graph ↗</a>`;
    }

    function getNotificationsBadgeHtml(path, count) {
        const cls = count > 0 ? 'notif-link has-unread' : 'notif-link';
        return `<a class="${cls}" href="/notifications.html?instance=${encodeURIComponent(path)}" target="_blank" rel="noopener noreferrer">Notifications: ${count}</a>`;
    }

    // ── Ideas capture (stage 1 — "the napkin") ─────────────────────────────
    const ideaBulbSvg = `<svg class="idea-bulb" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z"/></svg>`;
    const ideaSavedPulseMs = 2400;
    /** @typedef {{ text: string, workflowId: string }} IdeaDraft */
    /** @typedef {{ id: string, name: string, desc?: string }} IdeaWorkflow */
    /** @type {Map<string, IdeaDraft>} */
    const ideaDrafts = new Map();
    /** @type {Map<string, IdeaWorkflow[]>} */
    const ideaWorkflows = new Map();
    /** the height the user dragged the composer to (px) — keyed by instance path, replayed by every rebuild */
    /** @type {Map<string, number>} */
    const ideaSizes = new Map();
    const IDEA_COMPOSER_ROWS = 5;
    const NO_IDEA_DRAFT = Object.freeze({ text: '', workflowId: '' });
    const NO_WORKFLOW_ID = '';

    /** @param {string} path @returns {'none' | 'editing'} */
    function ideaStateOf(path) {
        assertContract(typeof path === 'string' && path !== '', 'ideaStateOf: the map is keyed by a non-empty instance path');
        return ideaDrafts.has(path) ? 'editing' : 'none';
    }

    /** @param {string} path @returns {IdeaDraft} */
    function ideaDraftOf(path) {
        const draft = ideaDrafts.get(path);
        assertContract(draft !== undefined, `ideaDraftOf: '${path}' is editing but carries no draft — presence is the state`);
        return draft;
    }

    /** @returns {IdeaDraft} */
    function emptyIdeaDraft() { return { text: '', workflowId: '' }; }

    // MARK: ideas lever
    /** @typedef {{ html: (o: object) => string, mount: (el: HTMLElement, o: object) => { update: (s: { held: boolean }) => void, button: HTMLButtonElement }, nextAction: (btn: HTMLButtonElement) => string, alertText: (action: string, scope: string, reason: string) => string }} IdeaLeverGlobal */
    const ideaLever = /** @type {Window & { OpenLoopIdeaLever: IdeaLeverGlobal }} */ (/** @type {unknown} */ (window)).OpenLoopIdeaLever;
    if (!ideaLever) throw new Error('app: idealever.js failed to load — the ideas levers are required wiring, not an optional skin');
    const IDEAS_LABEL = 'Ideas';
    const KIT_PILL_HEIGHT = '32px';
    const KIT_PILL_RADIUS = '999px';
    const KIT_PILL_BORDER = '1px';
    const KIT_PILL_PHONE_FLOOR = 44;
    const KIT_BULB_WIDTH = '14px';
    const projectLeverOpts = { scope: 'project', label: IDEAS_LABEL };

    /** @param {unknown} condition @param {string} message @returns {asserts condition} */
    function assertContract(condition, message) {
        if (!condition) throw new Error(message);
    }

    function machineIdeasPath(action) {
        return action === undefined ? '/api/ideas/engine' : `/api/ideas/engine/${action}`;
    }

    function projectIdeasPath(instancePath, action) {
        const base = `/api/instances/${encodeURIComponent(instancePath)}/ideas/engine`;
        return action === undefined ? base : `${base}/${action}`;
    }

    // statusText is empty over HTTP/2 — carry the server's own "reason"
    async function responseReason(response) {
        const fallback = `Server responded ${response.status}`;
        try {
            const body = await response.json();
            return body && body.reason ? body.reason : fallback;
        } catch { // non-JSON body
            return fallback;
        }
    }

    function getIdeasControlHtml(instance) {
        assertContract(typeof instance.fullPath === 'string' && instance.fullPath !== '',
            'getIdeasControlHtml: instance.fullPath is required — the lever POSTs and deep-links ride it (InstanceListResponse)');
        return ideaLever.html({
            ...projectLeverOpts, queue: instance.fullPath, held: instance.ideasPaused === true,
            data: { 'instance-path': instance.fullPath }
        });
    }

    async function refreshProjectIdeas(btn) {
        const instancePath = btn.dataset.instancePath;
        assertContract(instancePath !== undefined, 'refreshProjectIdeas: data-instance-path is missing — getIdeasControlHtml paints it');
        const seat = btn.closest('.idea-lever');
        assertContract(seat instanceof HTMLElement, 'app: the ideas lever must sit inside its own control root');
        try {
            const response = await fetch(projectIdeasPath(instancePath));
            assertContract(response.ok, `project engine state unavailable (${response.status})`);
            const data = await response.json();
            assertContract(typeof data.paused === 'boolean', 'malformed project engine state');
            ideaLever.mount(seat, { ...projectLeverOpts, queue: instancePath }).update({ held: data.paused });
        } catch (e) {
            console.warn('app: project ideas state refresh failed — keeping the last paint; the 30s cycle retries', e);
        }
    }

    async function toggleProjectIdeas(btn) {
        const instancePath = btn.dataset.instancePath;
        assertContract(instancePath !== undefined, 'toggleProjectIdeas: data-instance-path is missing — getIdeasControlHtml paints it');
        if (btn.disabled) return;
        btn.disabled = true;
        const action = ideaLever.nextAction(btn);
        try {
            const response = await fetch(projectIdeasPath(instancePath, action), { method: 'POST' });
            if (!response.ok) throw new Error(await responseReason(response));
            await refreshProjectIdeas(btn);
        } catch (e) {
            alert(ideaLever.alertText(action, 'project', e instanceof Error ? e.message : String(e)));
        } finally {
            btn.disabled = false;
        }
    }

    function ideaCaptureRowHtml(path) {
        const state = ideaStateOf(path);
        switch (state) {
            case 'none': return ideaRowHtml(path, NO_IDEA_DRAFT, false);
            case 'editing': return ideaRowHtml(path, ideaDraftOf(path), true);
        }
        throw new Error(`ideaCaptureRowHtml: unhandled idea state '${state}'`);
    }

    /** @param {string} path @param {IdeaDraft} draft @param {boolean} open */
    function ideaRowHtml(path, draft, open) {
        assertContract(typeof draft.text === 'string' && typeof draft.workflowId === 'string', 'ideaRowHtml: a draft carries text + workflowId strings');
        return `<div class="idea-capture${open ? ' open' : ''}" data-instance-path="${esc(path)}">
            ${ideaBulbSvg}<textarea class="idea-text field" rows="${IDEA_COMPOSER_ROWS}"${ideaTextHeightAttr(path, open)} placeholder="Type a raw idea…" aria-label="Raw idea for ${esc(path)}">${esc(draft.text)}</textarea>
            <div class="idea-actions">${ideaWorkflowPickerHtml(path, draft.workflowId)}${ideaSubmitBtnHtml(path)}</div>
            <span class="idea-saved-note" aria-live="polite">✓ Queued</span>
            <div class="idea-error" hidden></div>
        </div>`;
    }

    /** the drag's echo: a stored height rides ONLY an open row — a closed napkin is the 36px strip again
     * @param {string} path @param {boolean} open */
    function ideaTextHeightAttr(path, open) {
        const px = open ? ideaSizes.get(path) : undefined;
        return px === undefined ? '' : ` style="height:${px}px"`;
    }

    /** @param {HTMLElement} cap */
    function paintIdeaSize(cap) {
        const px = ideaSizes.get(ideaPathOf(cap));
        if (px !== undefined) ideaTextArea(cap).style.height = `${px}px`;
    }

    /** the napkin's height dies with its text — the next idea starts at the composer's own size
     * @param {HTMLElement} cap */
    function forgetIdeaSize(cap) {
        ideaSizes.delete(ideaPathOf(cap));
        ideaTextArea(cap).style.height = '';
    }

    // the drag's one recorder: the browser writes the inline height while the corner moves, this writes the map —
    // every rebuild reads the map back, so the field the user stretched stays stretched across the 30s re-render
    /** @type {ResizeObserver | undefined} */
    let ideaSizeObserver;

    /** @param {HTMLTextAreaElement} text */
    function rememberIdeaHeight(text) {
        const px = Number.parseFloat(text.style.height);
        if (!Number.isFinite(px)) return; // the un-dragged composer carries no inline height
        const cap = ideaCapOf(text);
        if (cap.classList.contains('open')) ideaSizes.set(ideaPathOf(cap), Math.round(px));
    }

    /** @param {HTMLElement} cap */
    function observeIdeaSize(cap) {
        if (typeof ResizeObserver === 'undefined') return; // the drag still works; only its replay is lost
        if (ideaSizeObserver === undefined) {
            const observer = new ResizeObserver(entries => {
                for (const entry of entries) {
                    const el = entry.target;
                    if (!(el instanceof HTMLTextAreaElement)) continue;
                    if (!el.isConnected) { observer.unobserve(el); continue; } // the rebuild replaced it — let it go
                    rememberIdeaHeight(el);
                }
            });
            ideaSizeObserver = observer;
        }
        const text = cap.querySelector('.idea-text');
        if (text instanceof HTMLTextAreaElement) ideaSizeObserver.observe(text);
    }

    function ideaPickerLabelHtml(selected) {
        if (!selected) return '<span class="idea-picker-placeholder">Workflow…</span>';
        assertContract(typeof selected.id === 'string' && typeof selected.name === 'string', 'ideaPickerLabelHtml: a selected workflow carries id + name strings');
        return `<span class="wf-id-chip">[${esc(selected.id)}]</span> ${esc(selected.name)}`;
    }

    function ideaWorkflowItemHtml(w, selectedId) {
        assertContract(typeof w.id === 'string' && typeof w.name === 'string', 'ideaWorkflowItemHtml: a workflow carries id + name strings');
        const on = w.id === selectedId;
        return `<div class="idea-picker-item${on ? ' selected' : ''}" role="option" aria-selected="${on}"
            data-workflow-id="${esc(w.id)}" tabindex="-1">
            <span class="idea-picker-name"><span class="wf-id-chip">[${esc(w.id)}]</span> ${esc(w.name)}</span>
            ${w.desc ? `<span class="idea-picker-desc">${esc(w.desc)}</span>` : ''}
        </div>`;
    }

    function ideaWorkflowPickerHtml(path, selectedId) {
        const known = ideaWorkflows.get(path);
        if (known === undefined) return ideaPickerHtml(selectedId, []);
        if (known.length === 0) return noWorkflowsHtml();
        return ideaPickerHtml(selectedId, known);
    }

    function noWorkflowsHtml() {
        return '<span class="idea-no-workflows">No workflows yet — expand this project and add one first.</span>';
    }

    function ideaPickerHtml(selectedId, list) {
        assertContract(Array.isArray(list), 'ideaPickerHtml: the list is an array');
        const selected = list.find(w => w.id === selectedId);
        const value = selected === undefined ? NO_WORKFLOW_ID : selected.id;
        return `<div class="idea-picker" data-value="${esc(value)}">${ideaPickerTriggerHtml(selected)}
            <div class="idea-picker-menu" role="listbox" aria-label="This project's workflows">${list.map(w => ideaWorkflowItemHtml(w, selectedId)).join('')}</div>
        </div>`;
    }

    function ideaPickerTriggerHtml(selected) {
        return `<button type="button" class="idea-picker-trigger" aria-haspopup="listbox" aria-expanded="false" aria-label="Workflow to run for this idea">
            <span class="idea-picker-label">${ideaPickerLabelHtml(selected)}</span>
            <svg class="idea-picker-chevron" width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true"><path d="M1 1l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>`;
    }

    function ideaPickerValue(cap) {
        const picker = cap.querySelector('.idea-picker');
        if (picker === null) return NO_WORKFLOW_ID;
        const value = picker.dataset.value;
        assertContract(typeof value === 'string', 'ideaPickerValue: a painted picker always carries data-value');
        return value;
    }

    /** @param {HTMLElement} picker @returns {HTMLElement} */
    function ideaPickerTriggerOf(picker) {
        const trigger = picker.querySelector('.idea-picker-trigger');
        assertContract(trigger instanceof HTMLElement, 'ideaPickerTriggerOf: the picker markup always carries its trigger');
        return trigger;
    }

    /** @param {HTMLElement} picker @returns {HTMLElement} */
    function ideaPickerLabelOf(picker) {
        const label = picker.querySelector('.idea-picker-label');
        assertContract(label instanceof HTMLElement, 'ideaPickerLabelOf: the picker markup always carries its label');
        return label;
    }

    function openIdeaPicker(picker) {
        assertContract(picker instanceof HTMLElement, 'openIdeaPicker: the row carries a picker — a no-workflows row cannot open one');
        picker.classList.add('open');
        ideaPickerTriggerOf(picker).setAttribute('aria-expanded', 'true');
    }

    function toggleIdeaPicker(picker) {
        const open = !picker.classList.contains('open');
        if (open) openIdeaPicker(picker); else closeIdeaPicker(picker);
        if (open) scrollIdeaMenuIntoView(picker);
    }

    function scrollIdeaMenuIntoView(picker) {
        const menu = picker.querySelector('.idea-picker-menu');
        if (menu && menu.scrollIntoView) menu.scrollIntoView({ block: 'nearest' }); // jsdom has no scrollIntoView
    }

    function closeIdeaPicker(picker) {
        picker.classList.remove('open');
        ideaPickerTriggerOf(picker).setAttribute('aria-expanded', 'false');
    }

    function markIdeaPickerChoice(picker) {
        const value = picker.dataset.value;
        assertContract(typeof value === 'string', 'markIdeaPickerChoice: a painted picker always carries data-value');
        picker.querySelectorAll('.idea-picker-item').forEach(i => {
            const on = i.dataset.workflowId === value;
            i.classList.toggle('selected', on);
            i.setAttribute('aria-selected', String(on));
        });
    }

    function pickIdeaWorkflow(item) {
        const cap = ideaCapOf(item);
        const picker = ideaPickerOf(item);
        paintIdeaChoice(picker, chosenWorkflow(cap, item));
        commitIdeaDraft(item);
        ideaPickerTriggerOf(picker).focus();
    }

    /** @param {HTMLElement} cap @param {HTMLElement} item */
    function chosenWorkflow(cap, item) {
        const list = ideaWorkflows.get(ideaPathOf(cap));
        assertContract(list !== undefined, 'pickIdeaWorkflow: a menu item implies the list was fetched — the cache missed');
        const wf = list.find(w => w.id === item.dataset.workflowId);
        assertContract(wf !== undefined, 'pickIdeaWorkflow: the clicked item is in the list it was painted from');
        return wf;
    }

    function paintIdeaChoice(picker, wf) {
        assertContract(typeof wf.id === 'string' && wf.id !== '', 'paintIdeaChoice: a chosen workflow carries a non-empty id');
        picker.dataset.value = wf.id;
        ideaPickerLabelOf(picker).innerHTML = ideaPickerLabelHtml(wf);
        markIdeaPickerChoice(picker);
        closeIdeaPicker(picker);
    }

    function resetIdeaPicker(cap) {
        const picker = cap.querySelector('.idea-picker');
        if (picker === null) return;
        picker.outerHTML = ideaWorkflowPickerHtml(ideaPathOf(cap), NO_WORKFLOW_ID);
    }

    function focusIdeaPickerItem(menu, dir) {
        const items = Array.from(menu.querySelectorAll('.idea-picker-item'));
        const at = items.indexOf(document.activeElement);
        const next = at === -1
            ? items[dir > 0 ? 0 : items.length - 1]
            : items[(at + dir + items.length) % items.length];
        if (next) next.focus();
    }

    function ideaGateOpen(text, workflowId) {
        assertContract(typeof text === 'string' && typeof workflowId === 'string', 'ideaGateOpen: the gate reads two strings');
        return text.trim() !== '' && workflowId !== '';
    }

    function ideaSubmitBtnHtml(path) {
        return `<button class="idea-submit-btn"${ideaGateFor(path) ? '' : ' disabled'} aria-label="Save idea" title="Save idea">➤</button>`;
    }

    /** @param {string} path */
    function ideaGateFor(path) {
        const state = ideaStateOf(path);
        switch (state) {
            case 'none': return false;
            case 'editing': { const draft = ideaDraftOf(path); return ideaGateOpen(draft.text, draft.workflowId); }
        }
        throw new Error(`ideaGateFor: unhandled idea state '${state}'`);
    }

    function openIdeaComposer(cap) {
        if (!cap.classList.contains('open')) {
            cap.classList.remove('restored');
            cap.classList.add('open');
        }
        const path = ideaPathOf(cap);
        if (ideaStateOf(path) === 'none') ideaDrafts.set(path, emptyIdeaDraft());
        paintIdeaSize(cap);
        observeIdeaSize(cap);
        fillIdeaWorkflows(cap);
    }

    /** @param {HTMLElement} cap @param {string} path */
    function paintIdeaActions(cap, path) {
        const actions = cap.querySelector('.idea-actions');
        if (!actions || !actions.isConnected) return;
        actions.innerHTML = `${ideaWorkflowPickerHtml(path, selectedIdeaWorkflow(path))}${ideaSubmitBtnHtml(path)}`;
        const openPicker = actions.querySelector('.idea-picker.open');
        if (openPicker instanceof HTMLElement) openIdeaPicker(openPicker);
    }

    async function fillIdeaWorkflows(cap) {
        const path = ideaPathOf(cap);
        if (ideaWorkflows.has(path)) return;
        const list = await fetchWorkflows(path);
        assertContract(Array.isArray(list), 'fillIdeaWorkflows: fetchWorkflows resolves to a list');
        ideaWorkflows.set(path, list);
        paintIdeaActions(cap, path);
    }

    /** @param {string} path */
    function selectedIdeaWorkflow(path) {
        return ideaStateOf(path) === 'editing' ? ideaDraftOf(path).workflowId : NO_WORKFLOW_ID;
    }

    function writeIdeaDraft(cap, text, workflowId) {
        assertContract(typeof text === 'string' && typeof workflowId === 'string', 'writeIdeaDraft: a commit carries two strings');
        const path = ideaPathOf(cap);
        if (text.trim() === '' && workflowId === '') { ideaDrafts.delete(path); return; }
        ideaDrafts.set(path, { text: text, workflowId: workflowId });
        cap.classList.add('open');
    }

    function commitIdeaDraft(source) {
        const cap = ideaCapOf(source);
        writeIdeaDraft(cap, ideaTextArea(cap).value, ideaPickerValue(cap));
        hideIdeaError(cap);
        updateIdeaGate(cap);
    }

    function discardIdeaDraft(text) {
        assertContract(text instanceof HTMLTextAreaElement, 'discardIdeaDraft: Escape arrives from the textarea');
        const cap = ideaCapOf(text);
        ideaDrafts.delete(ideaPathOf(cap));
        forgetIdeaSize(cap);
        text.value = '';
        resetIdeaPicker(cap);
        hideIdeaError(cap);
        cap.classList.remove('open');
        text.blur();
    }

    function discardEmptyIdeaDraft(cap) {
        if (ideaTextArea(cap).value.trim() || ideaPickerValue(cap)) return;
        ideaDrafts.delete(ideaPathOf(cap));
        forgetIdeaSize(cap);
        cap.classList.remove('open');
    }

    function updateIdeaGate(cap) {
        const ready = ideaGateOpen(ideaTextArea(cap).value, ideaPickerValue(cap));
        ideaSubmitBtnOf(cap).disabled = !ready;
    }

    async function submitIdea(btn) {
        const cap = ideaCapOf(btn);
        const text = ideaTextArea(cap).value.trim();
        const workflowId = ideaPickerValue(cap);
        btn.disabled = true;
        try {
            await postIdea(ideaPathOf(cap), text, workflowId);
            ideaSavedPulse(cap);
        } catch (err) { ideaSubmitFailed(cap, btn, err); }
    }

    function ideaSubmitFailed(cap, btn, err) {
        btn.disabled = false;
        showIdeaError(cap, err instanceof Error ? err.message : String(err));
    }

    async function postIdea(path, text, workflowId) {
        assertContract(typeof path === 'string' && path !== '', 'postIdea: the instance path is required');
        assertContract(typeof text === 'string' && typeof workflowId === 'string', 'postIdea: text and workflow id are strings');
        const response = await fetch(`/api/instances/${encodeURIComponent(path)}/ideas`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: text, workflow_id: workflowId })
        });
        if (!response.ok) throw new Error(await responseReason(response));
        return response.json();
    }

    // TODO: a rebuild inside the saved window drops the "✓ Queued" receipt — give it a savedUntil seat if that reads as a bug.
    /** the two seats that wear the kit's saved state: the cap (the note and the pop hang off it) and the field itself
     * @param {HTMLElement} cap */
    function ideaSavedSeats(cap) { return [cap, ideaTextArea(cap)]; }

    /** @param {HTMLElement} cap */
    function ideaSavedPulse(cap) {
        ideaDrafts.delete(ideaPathOf(cap));
        ideaTextArea(cap).value = '';
        forgetIdeaSize(cap);
        resetIdeaPicker(cap);
        cap.classList.remove('open');
        ideaSavedSeats(cap).forEach(seat => seat.classList.add('saved'));
        setTimeout(() => liftIdeaSaved(cap), ideaSavedPulseMs);
    }

    /** @param {HTMLElement} cap */
    function liftIdeaSaved(cap) {
        if (cap.isConnected) ideaSavedSeats(cap).forEach(seat => seat.classList.remove('saved'));
    }

    function showIdeaError(cap, message) {
        const err = cap.querySelector('.idea-error');
        assertContract(err instanceof HTMLElement, 'showIdeaError: the row always carries its error line');
        err.textContent = message;
        err.hidden = false;
    }

    function hideIdeaError(cap) {
        const err = cap.querySelector('.idea-error');
        assertContract(err instanceof HTMLElement, 'hideIdeaError: the row always carries its error line');
        err.hidden = true;
    }

    /** @param {Element} el @returns {HTMLElement} */
    function ideaCapOf(el) {
        const cap = el.closest('.idea-capture');
        assertContract(cap instanceof HTMLElement, 'ideaCapOf: an idea control always sits inside its cap');
        return cap;
    }

    /** @param {HTMLElement} cap @returns {string} */
    function ideaPathOf(cap) {
        const path = cap.dataset.instancePath;
        assertContract(typeof path === 'string' && path !== '', 'ideaPathOf: the row always carries a non-empty data-instance-path — the map is keyed by it');
        return path;
    }

    /** @param {Element} el @returns {HTMLElement} */
    function ideaPickerOf(el) {
        const picker = el.closest('.idea-picker');
        assertContract(picker instanceof HTMLElement, 'ideaPickerOf: a picker child always sits inside its picker');
        return picker;
    }

    /** @param {HTMLElement} cap @returns {HTMLTextAreaElement} */
    function ideaTextArea(cap) {
        const text = cap.querySelector('.idea-text');
        assertContract(text instanceof HTMLTextAreaElement, 'ideaTextArea: the row always carries its textarea');
        return text;
    }

    /** @param {HTMLElement} cap @returns {HTMLButtonElement} */
    function ideaSubmitBtnOf(cap) {
        const btn = cap.querySelector('.idea-submit-btn');
        assertContract(btn instanceof HTMLButtonElement, 'ideaSubmitBtnOf: the row always carries its submit button');
        return btn;
    }

    // MARK: ideas engine
    const ideasEngineSeat = document.getElementById('ideas-engine-btn');
    if (!(ideasEngineSeat instanceof HTMLElement)) throw new Error('app: #ideas-engine-btn missing — the engine seat is required markup');
    let ideasEngineKnown = false;
    const engineLever = ideaLever.mount(ideasEngineSeat, { scope: 'machine', label: IDEAS_LABEL, queue: true });
    const ideasEngineBtn = engineLever.button;

    // TODO: dedicated 30 s engine-flag timer + visibilitychange refresh + BroadcastChannel('openloop-engine') cross-tab convergence — Tanya's UX spec §8.5; mount()'s update() is the subscribable entry.
    async function refreshIdeasEngine() {
        try {
            const data = await engineFlag();
            ideasEngineKnown = true;
            ideasEngineSeat.hidden = false;
            engineLever.update({ held: data.paused });
        } catch (e) {
            console.warn('app: ideas-engine flag refresh failed — keeping the last paint; the 30s cycle retries', e);
        }
    }

    async function engineFlag() {
        const response = await fetch(machineIdeasPath());
        assertContract(response.ok, 'engine flag unavailable');
        const data = await response.json();
        assertContract(typeof data.paused === 'boolean', 'malformed engine flag');
        return data;
    }

    async function toggleIdeasEngine() {
        if (!ideasEngineKnown || ideasEngineBtn.disabled) return;
        ideasEngineBtn.disabled = true;
        const action = ideaLever.nextAction(ideasEngineBtn);
        try {
            const response = await fetch(machineIdeasPath(action), { method: 'POST' });
            if (!response.ok) throw new Error(await responseReason(response));
            await refreshIdeasEngine();
        } catch (e) {
            alert(ideaLever.alertText(action, 'machine', e instanceof Error ? e.message : String(e)));
        } finally {
            ideasEngineBtn.disabled = false;
        }
    }

    ideasEngineBtn.addEventListener('click', toggleIdeasEngine);

    function getPersonaCountHtml(path, state, totalFromFetch) {
        const total = totalFromFetch !== undefined ? totalFromFetch : (personaCache[path] !== undefined ? personaCache[path] : 0);
        return `<span class="persona-count">Personas: ${total}</span>`;
    }

    function getWorkflowCountHtml(path, state, totalFromFetch) {
        const stateAvailable = state && state.lastLoopAtUnixMs !== null;
        let activeCount = 0;
        let total;

        if (stateAvailable) {
            activeCount = state.activeRunningWorkflows || 0;
            total = (state.activeRunningWorkflows || 0) + (state.inactiveWorkflows || 0);
        } else {
            if (totalFromFetch !== undefined) {
                total = totalFromFetch;
            } else {
                total = workflowCache[path] !== undefined ? workflowCache[path] : 0;
            }
        }

        return `<span class="workflow-count">Workflows: ${activeCount}/${total}</span>`;
    }

    function getManualWorkflowBadgesHtml(active, completed) {
        let html = '';
        if (active > 0)
            html += '<span class="manual-count-active has-active">Manual: ' + active + ' active</span>';
        if (completed > 0)
            html += '<span class="manual-count-done">Manual: ' + completed + ' done</span>';
        return html;
    }

    // 1024-based units — matches the server's 1 GiB threshold
    function formatBytes(bytes) {
        if (!bytes) return '';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        let i = 0, n = bytes;
        while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
        const decimals = i === 0 || n >= 10 ? 0 : 1;
        return n.toFixed(decimals) + ' ' + units[i];
    }

    function dbSizeTooltip(bytes, needsClean) {
        if (needsClean) return `${dbFilesHint} — over 1 GB; Clean removes logs older than 1 month`;
        if (bytes >= dbWatchBytes) return `${dbFilesHint} — over half the 1 GB clean threshold`;
        return dbFilesHint;
    }

    function getDbSizeHtml(instance) {
        const bytes = instance.dbSizeBytes;
        if (!bytes) return '';
        const state = instance.needsClean ? 'over' : (bytes >= dbWatchBytes ? 'watch' : '');
        const label = formatBytes(bytes);
        const pill = `<span class="db-size ${state}" title="${esc(dbSizeTooltip(bytes, instance.needsClean))}"
            aria-label="Database size ${label}"><span class="db-size-label">DB:</span><span class="db-size-value">${label}</span></span>`;
        return `<span class="db-size-cluster">${pill}${getCleanBtnHtml(instance, bytes)}</span>`;
    }

    function getCleanBtnHtml(instance, bytes) {
        if (!instance.needsClean) return '';
        const enc = encodeURIComponent(instance.fullPath);
        const inFlight = cleaningPaths.has(enc);
        return `<button class="btn instance-action-btn clean-btn${inFlight ? ' busy' : ''}" data-tone="danger" data-size="sm" data-instance-path="${esc(instance.fullPath)}" data-bytes="${esc(bytes)}"${inFlight ? ' disabled' : ''}
            aria-label="Clean logs older than 1 month">${inFlight ? 'Cleaning…' : 'Clean'}</button>`;
    }

    async function fetchPersonaLogs(path, personaId = null, offset = 0, count = 5) {
        try {
            let url = `/api/instances/${encodeURIComponent(path)}/logs/personas`;
            const params = [];
            if (personaId) {
                params.push(`personaId=${encodeURIComponent(personaId)}`);
            }
            params.push(`offset=${offset}`);
            params.push(`count=${count}`);
            if (params.length > 0) {
                url += `?${params.join('&')}`;
            }
            const response = await fetch(url);
            const data = await response.json();
            const stats = data.stats || {};
            Object.keys(stats).forEach(key => {
                instancePersonaStats[`${path}:${key}`] = stats[key];
            });
            return data;
        } catch (error) {
            console.error('Failed to fetch persona logs:', error);
            return { logs: [], stats: {}, offset: 0, count: 5, total: 0 };
        }
    }

    async function fetchWorkflowLogs(path, workflowId, offset = 0, count = 5) {
        try {
            let url = `/api/instances/${encodeURIComponent(path)}/logs/workflows/${encodeURIComponent(workflowId)}`;
            const params = [];
            params.push(`offset=${offset}`);
            params.push(`count=${count}`);
            if (params.length > 0) {
                url += `?${params.join('&')}`;
            }
            const response = await fetch(url);
            const data = await response.json();
            return data;
        } catch (error) {
            console.error('Failed to fetch workflow logs:', error);
            return { logs: [], offset: 0, count: 5, total: 0 };
        }
    }

    async function refreshInstanceContent(path) {
        const node = document.querySelector(`.instance-node[data-path="${CSS.escape(path)}"]`);
        if (!node || !node.classList.contains('expanded')) return;

        const [personas, workflows] = await Promise.all([
            fetchPersonas(path),
            fetchWorkflows(path)
        ]);
        instancePersonas[path] = personas;
        instanceWorkflows[path] = workflows;
        personaCache[path] = personas.length;
        workflowCache[path] = workflows.length;

        const existingContent = node.querySelector('.expanded-content');
        const prevFilters = {};
        if (existingContent) {
            existingContent.querySelectorAll('.subview-search').forEach(inp => {
                if (inp.value) prevFilters[inp.dataset.filter] = inp.value;
            });
            existingContent.remove();
        }

        const personasHtml = renderPersonasHtml(personas, path);
        const workflowsHtml = renderWorkflowsHtml(workflows, path);
        const expandedContentHtml = renderExpandedContentHtml(path, personasHtml, workflowsHtml);
        node.insertAdjacentHTML('beforeend', expandedContentHtml);

        Object.entries(prevFilters).forEach(([key, val]) => {
            const inp = node.querySelector(`.subview-search[data-filter="${key}"]`);
            if (inp) { inp.value = val; applySubviewFilter(inp); }
        });

        loadManualWorkflowsForInstance(path, node);

        const instanceRow = node.querySelector('.instance-row');
        if (instanceRow) {
            const badgesRow = instanceRow.querySelector('.instance-badges');
            if (badgesRow) {
                const existingPersonaCount = badgesRow.querySelector('.persona-count');
                if (existingPersonaCount) existingPersonaCount.remove();
                const existingWorkflowCount = badgesRow.querySelector('.workflow-count');
                if (existingWorkflowCount) existingWorkflowCount.remove();
                const existingManualActive = badgesRow.querySelector('.manual-count-active');
                if (existingManualActive) existingManualActive.remove();
                const existingManualDone = badgesRow.querySelector('.manual-count-done');
                if (existingManualDone) existingManualDone.remove();

                const state = instanceStateCache[path];
                badgesRow.insertAdjacentHTML('beforeend', getPersonaCountHtml(path, state, personas.length));
                badgesRow.insertAdjacentHTML('beforeend', getWorkflowCountHtml(path, state, workflows.length));
            }
        }
    }

    /** @typedef {{ start: () => void, reset: () => void, fail: () => void }} ChipClock */
    /** @typedef {(el: HTMLElement, seconds: number, opts?: object) => ChipClock} ChipFactory */
    /** @type {ChipClock} */ let countdownChip;

    if (!(refreshBtn instanceof HTMLButtonElement)) throw new Error('app: #refreshBtn chip missing — the countdown chip is required markup');
    const chipBtn = refreshBtn;

    const chipTitle = `Refresh now · auto-refreshes every ${instancePollSeconds}s`;
    const chipFailTitle = `Couldn't refresh — retrying every ${instancePollSeconds}s`;

    /** @param {HTMLElement} digits @param {boolean} held */
    function countdownChipOptions(digits, held) {
        return {
            digits,
            onZero: () => fetchInstances(true),
            isPaused: () => held || currentInlineEditor !== null,
            title: chipTitle,
            failTitle: chipFailTitle
        };
    }

    /** @param {HTMLElement | null} chip @param {HTMLElement | null} digits @param {{ held: boolean }} options @returns {ChipClock} */
    function makeCountdownChip(chip, digits, { held }) {
        const factory = /** @type {Window & { OpenLoopCountdown: ChipFactory }} */ (/** @type {unknown} */ (window)).OpenLoopCountdown;
        if (!factory) throw new Error('app: countdown.js failed to load — the poll chip is required wiring, not an optional skin');
        if (!(chip instanceof HTMLButtonElement) || !(digits instanceof HTMLElement)) throw new Error('app: countdown-chip markup missing — button and .countdown-chip-digits are required');
        const cd = factory(chip, instancePollSeconds, countdownChipOptions(digits, held));
        cd.start();
        if (!held) chip.addEventListener('click', manualRefresh);
        return cd;
    }

    /** @param {HTMLElement} chip @returns {HTMLElement | null} */
    function chipDigitsIn(chip) { return chip.querySelector('.countdown-chip-digits'); }

    function wireHeaderSeats() {
        countdownChip = makeCountdownChip(chipBtn, chipDigitsIn(chipBtn), { held: sanityDoorOpen });
        runningBadge = makeRunningBadge(); // before the first fetch — fetchInstances already feeds it
        fleetSeat = makeFleetSeat(); // same order, same reason — the seat rides the badge's feed
    }

    // ── running-tasks badge — the shared OpenLoopRunningBadge (runningbadge.js); this page's copy is retired ──
    /** @typedef {{ update: (instances: object[]) => void }} RunningBadgeHandle */
    /** @typedef {{ mount: (el: HTMLElement, opts: { pollSeconds: number }) => RunningBadgeHandle }} RunningBadgeFactory */
    /** @type {RunningBadgeHandle} */ let runningBadge;

    function makeRunningBadge() {
        const factory = /** @type {Window & { OpenLoopRunningBadge: RunningBadgeFactory }} */ (/** @type {unknown} */ (window)).OpenLoopRunningBadge;
        if (!factory) throw new Error('app: runningbadge.js failed to load — the running badge is required wiring, not an optional skin');
        const badge = document.getElementById('running-badge');
        if (!(badge instanceof HTMLElement)) throw new Error('app: #running-badge missing — the running badge is required markup');
        return factory.mount(badge, { pollSeconds: instancePollSeconds }); // fleet view — no scope on the home page
    }

    // ── fleet run-timer seat — the header's how-long twin of the badge; rides fetchInstances' own poll ──
    /** @type {HTMLElement} */ let fleetSeat;

    function makeFleetSeat() {
        const el = document.getElementById('running-timer');
        if (!(el instanceof HTMLElement)) throw new Error('app: #running-timer missing — the run timer seat is required markup');
        return el;
    }

    // the seat's epoch: the earliest runningSinceUnixMs across the fleet — nil-propagating, never epoch 0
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

    async function manualRefresh() {
        chipBtn.disabled = true;
        personaCache = {};
        workflowCache = {};
        instanceStateCache = {};
        expandedInstances.clear();
        instancePersonas = {};
        instanceWorkflows = {};
        parentInstanceData = {};
        closeInlinePersonaEditor();
        await fetchInstances();
        chipBtn.disabled = false;
    }
    
    content.addEventListener('click', (e) => {
        if (currentInlineEditor && currentInlineEditor.contains(e.target)) {
            return;
        }

        document.querySelectorAll('.idea-picker.open').forEach(p => { if (!p.contains(e.target)) closeIdeaPicker(p); });

        const lifecycleBtn = e.target.closest('.instance-action-btn[data-action]');
        if (lifecycleBtn) {
            e.stopPropagation();
            const { action, instancePath } = lifecycleBtn.dataset;
            if (!instancePath || !(action in confirmMessages)) {
                throw new Error('instance action button broke its data-action/data-instance-path contract — markup drift');
            }
            lifecycleAction(action, encodeURIComponent(instancePath));
            return;
        }

        const cleanBtn = e.target.closest('.clean-btn');
        if (cleanBtn) {
            e.stopPropagation();
            const bytes = Number(cleanBtn.dataset.bytes);
            if (!cleanBtn.dataset.instancePath || !Number.isInteger(bytes) || bytes <= 0) {
                throw new Error('clean button broke its data-instance-path/data-bytes contract — markup drift');
            }
            cleanOldLogs(encodeURIComponent(cleanBtn.dataset.instancePath), bytes);
            return;
        }

        const parentSectionHeader = e.target.closest('.parent-section-header');
        if (parentSectionHeader && parentSectionHeader.closest('.expanded-content')) {
            e.stopPropagation();
            toggleParentSectionExpand(parentSectionHeader);
            return;
        }

        const parentRetryBtn = e.target.closest('.parent-section-retry');
        if (parentRetryBtn && parentRetryBtn.closest('.expanded-content')) {
            e.stopPropagation();
            const section = parentRetryBtn.closest('.parent-section');
            const hdr = section.querySelector('.parent-section-header');
            section.querySelector('.parent-section-body').innerHTML = '';
            hdr.setAttribute('aria-expanded', 'false');
            toggleParentSectionExpand(hdr);
            return;
        }

        if (e.target.classList.contains('info-icon')) {
            e.stopPropagation();
            openHelpPanel(e.target.dataset.doc);
            return;
        }

        const refreshBtn = e.target.closest('.logs-refresh-btn');
        if (refreshBtn) {
            e.stopPropagation();
            return;
        }

        const manualRefreshBtn = e.target.closest('.manual-workflows-refresh');
        if (manualRefreshBtn) {
            e.stopPropagation();
            const instancePath = manualRefreshBtn.dataset.instancePath;
            const node = document.querySelector(`.instance-node[data-path="${CSS.escape(instancePath)}"]`);
            if (node) {
                const container = node.querySelector('.manual-workflows-list');
                if (container) {
                    container.innerHTML = '<div class="loading-manual-workflows">Loading...</div>';
                }
                loadManualWorkflowsForInstance(instancePath, node);
            }
            return;
        }

        const deleteBtn = e.target.closest('.manual-workflow-delete');
        if (deleteBtn) {
            e.stopPropagation();
            const runId = deleteBtn.dataset.runId;
            const instancePath = deleteBtn.dataset.instancePath;
            if (runId && instancePath) {
                deleteManualWorkflow(instancePath, runId, deleteBtn);
            }
            return;
        }

        if (e.target.classList.contains('log-expand-btn')) {
            e.stopPropagation();
            const content = e.target.previousElementSibling;
            if (content && content.classList.contains('log-bubble-content')) {
                content.classList.remove('truncated');
                content.classList.add('expanded');
                e.target.remove();
            }
            return;
        }

        const copyBtn = e.target.closest('.log-copy-btn');
        if (copyBtn) {
            e.stopPropagation();
            const bubble = copyBtn.closest('.log-bubble');
            const bubbleContent = bubble.querySelector('.log-bubble-content');
            if (bubbleContent) {
                const text = bubbleContent.textContent;
                // Shared clipboard dialect: the API when the context has it,
                // execCommand fallback otherwise — on insecure origins (LAN IP
                // over http) navigator.clipboard is undefined and a bare call
                // throws before .catch() can run, killing the button silently.
                OpenLoopBubble.copyText(text).then(() => {
                    copyBtn.classList.add('copied');
                    setTimeout(() => copyBtn.classList.remove('copied'), 1500);
                }).catch(err => {
                    console.error('Failed to copy:', err);
                });
            }
            return;
        }

        const addBtn = e.target.closest('.add-item-btn');
        if (addBtn) {
            e.stopPropagation();
            const action = addBtn.dataset.action;
            const instancePath = addBtn.dataset.instancePath;
            if (action === 'create-persona') {
                openInlinePersonaCreator(instancePath, addBtn);
            } else if (action === 'create-workflow') {
                openInlineWorkflowCreator(instancePath, addBtn);
            }
            return;
        }

        const launchBtn = e.target.closest('.workflow-launch-btn');
        if (launchBtn) {
            e.stopPropagation();
            const instancePath = launchBtn.dataset.instancePath;
            const workflowId = launchBtn.dataset.workflowId;
            const workflowName = launchBtn.dataset.workflowName;
            const workflowAsk = launchBtn.dataset.workflowAsk || '';
            openManualWorkflowLauncher(instancePath, workflowId, workflowName, workflowAsk, launchBtn);
            return;
        }

        const knowledgeBtn = e.target.closest('.persona-knowledge-btn');
        if (knowledgeBtn) {
            e.stopPropagation();
            const instPath = knowledgeBtn.dataset.instancePath;
            const pid = knowledgeBtn.dataset.personaId;
            const pname = knowledgeBtn.dataset.personaName || pid;
            window.open('files.html?instance=' + encodeURIComponent(instPath) + '&persona=' + encodeURIComponent(pid) + '&name=' + encodeURIComponent(pname), '_blank');
            return;
        }

        const personaNode = e.target.closest('.persona-node');
        if (personaNode) {
            if (currentInlineEditor && currentInlineEditor.dataset.personaId === personaNode.dataset.personaId && currentInlineEditor.dataset.instancePath === personaNode.dataset.instancePath) {
                closeInlinePersonaEditor();
                return;
            }
            openInlinePersonaEditor(personaNode, personaNode.dataset.instancePath, personaNode.dataset.personaId);
            return;
        }

        const workflowNode = e.target.closest('.workflow-node');
        if (workflowNode) {
            if (currentInlineEditor && currentInlineEditor.dataset.instancePath === workflowNode.dataset.instancePath && currentInlineEditor.dataset.workflowId === workflowNode.dataset.workflowId) {
                closeInlineWorkflowEditor();
                return;
            }
            openInlineWorkflowEditor(workflowNode, workflowNode.dataset.instancePath, workflowNode.dataset.workflowId);
            return;
        }

        const ideaPickerTrigger = e.target.closest('.idea-picker-trigger');
        if (ideaPickerTrigger) {
            e.stopPropagation();
            toggleIdeaPicker(ideaPickerOf(ideaPickerTrigger));
            return;
        }

        const ideasToggleBtn = e.target.closest('.idea-lever-btn');
        if (ideasToggleBtn) {
            e.stopPropagation();
            toggleProjectIdeas(ideasToggleBtn);
            return;
        }

        if (e.target.closest('.idea-lever-arrow')) {
            e.stopPropagation();
            return;
        }

        const ideaPickerItem = e.target.closest('.idea-picker-item');
        if (ideaPickerItem) {
            e.stopPropagation();
            pickIdeaWorkflow(ideaPickerItem);
            return;
        }

        const ideaSubmitBtn = e.target.closest('.idea-submit-btn');
        if (ideaSubmitBtn) {
            e.stopPropagation();
            submitIdea(ideaSubmitBtn);
            return;
        }

        // The composer is a typing island — clicks inside never toggle the cell
        if (e.target.closest('.idea-capture')) {
            e.stopPropagation();
            return;
        }

        const instanceRow = e.target.closest('.instance-row');
        if (instanceRow) {
            const instanceNode = instanceRow.closest('.instance-node');
            closeInlinePersonaEditor();
            closeInlineWorkflowEditor();
            toggleInstance({ currentTarget: instanceNode });
        }
    });

    content.addEventListener('dragstart', (e) => {
        const personaNode = e.target.closest('.persona-node');
        if (personaNode) {
            e.dataTransfer.setData('text/plain', personaNode.dataset.personaId);
            e.dataTransfer.effectAllowed = 'copy';
            personaNode.classList.add('dragging');
            globalDragState.active = true;
            globalDragState.personaId = personaNode.dataset.personaId;
            
            if (currentInlineEditor) {
                currentInlineEditor.classList.add('dragging-active');
            }
        }
    });

    content.addEventListener('dragend', (e) => {
        const personaNode = e.target.closest('.persona-node');
        if (personaNode) {
            personaNode.classList.remove('dragging');
            globalDragState.active = false;
            globalDragState.personaId = null;
            
            if (currentInlineEditor) {
                currentInlineEditor.classList.remove('dragging-active');
            }
        }
    });

    let currentLang = initLangSwitcher((lang) => {
        currentLang = lang;
        if (currentHelpDoc) {
            openHelpPanel(currentHelpDoc);
        }
    });
    console.assert(typeof currentLang === 'string' && currentLang.length > 0, 'app: initLangSwitcher answers the language the help panel speaks');

    async function fetchMarkdown(filename) {
        const langResponse = await fetch(`/docs/${filename}.${currentLang}.md`);
        if (langResponse.ok) {
            return await langResponse.text();
        }
        
        if (currentLang !== 'en') {
            const enResponse = await fetch(`/docs/${filename}.en.md`);
            if (enResponse.ok) {
                return await enResponse.text();
            }
        }
        
        throw new Error('Content not found');
    }

    async function openHelpPanel(fileName, scrollToHeading) {
        currentHelpDoc = fileName;
        try {
            const mdContent = await fetchMarkdown(fileName);
            const panelContent = document.getElementById('help-panel-content');
            panelContent.innerHTML = markedKit.parse(mdContent);

            if (scrollToHeading) {
                requestAnimationFrame(() => {
                    const headings = panelContent.querySelectorAll('h1, h2, h3');
                    for (const h of headings) {
                        if (h.textContent.trim() === scrollToHeading) {
                            h.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            h.style.transition = 'background 0.8s ease';
                            h.style.background = 'rgba(52, 199, 89, 0.08)';
                            h.style.borderRadius = '6px';
                            h.style.padding = '4px 8px';
                            setTimeout(() => { h.style.background = 'transparent'; }, 1500);
                            break;
                        }
                    }
                });
            } else {
                panelContent.scrollTop = 0;
            }
            document.getElementById('help-panel-content').onclick = (e) => {
                const link = e.target.closest('a');
                if (!link) return;
                
                const href = link.getAttribute('href');
                if (!href) return;
                
                const docName = href.replace(/\.md$/, '');
                const knownDocs = ['persona', 'workflow', 'workflow-levels', 'instance'];
                
                if (knownDocs.includes(docName)) {
                    e.preventDefault();
                    openHelpPanel(docName);
                }
            };
            document.getElementById('help-panel').classList.add('open');
            document.getElementById('help-backdrop').classList.add('open');
        } catch {
            document.getElementById('help-panel-content').innerHTML = '<p>Help content not found</p>';
            document.getElementById('help-panel').classList.add('open');
            document.getElementById('help-backdrop').classList.add('open');
        }
    }

    function closeHelpPanel() {
        currentHelpDoc = null;
        document.getElementById('help-panel').classList.remove('open');
        document.getElementById('help-backdrop').classList.remove('open');
    }

    document.getElementById('help-panel-close').addEventListener('click', closeHelpPanel);
    document.getElementById('help-backdrop').addEventListener('click', closeHelpPanel);
    
    document.getElementById('help-panel-open-tab').addEventListener('click', () => {
        const docParam = currentHelpDoc ? `?doc=${encodeURIComponent(currentHelpDoc)}` : '';
        window.open(`/docs.html${docParam}`, '_blank');
    });

    function closeInlinePersonaEditor() {
        const ctx = currentInlineEditor?.closest('.expanded-content');
        if (currentInlineEditor) {
            currentInlineEditor.remove();
            currentInlineEditor = null;
        }
        const root = ctx || document;
        const logsPanel = root.querySelector('.logs-panel');
        if (logsPanel) {
            logsPanel.remove();
        }
        root.querySelectorAll('.workflow-logs-panel').forEach(panel => {
            panel.remove();
        });
        const workflowsColumn = root.querySelector('.workflows-column');
        if (workflowsColumn) {
            workflowsColumn.style.display = '';
        }
        clearEditingState();
    }

    function closeInlineWorkflowEditor() {
        if (currentInlineEditor) {
            const logsPanel = currentInlineEditor.nextElementSibling;
            if (logsPanel && logsPanel.classList.contains('workflow-logs-panel')) {
                logsPanel.remove();
            }
            currentInlineEditor.remove();
            currentInlineEditor = null;
        }
        clearEditingState();
    }

    function resolveLogInstancePath(personaNode, defaultPath) {
        const parentSection = personaNode.closest('.parent-section');
        if (parentSection && parentSection.dataset.currentInstancePath) {
            return parentSection.dataset.currentInstancePath;
        }
        return defaultPath;
    }

    async function openInlinePersonaEditor(personaNode, instancePath, personaId) {
        closeInlinePersonaEditor();

        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(instancePath)}/personas/${encodeURIComponent(personaId)}`);
            if (!response.ok) throw new Error('Failed to load persona');
            const persona = await response.json();

            const logInstancePath = resolveLogInstancePath(personaNode, instancePath);

            let logsOffset = 0;
            const logsCount = 5;
            let logsTotal = 0;
            let currentLogs = [];

            const refreshLogs = async (offset) => {
                const logsData = await fetchPersonaLogs(logInstancePath, personaId, offset, logsCount);
                logsOffset = logsData.offset || 0;
                logsTotal = logsData.total || 0;
                currentLogs = logsData.logs || [];
                updateLogsPanel();
            };

            const updateLogsPanel = () => {
                const logsPanel = document.querySelector('.logs-panel-content');
                if (logsPanel) {
                    const logsHtml = renderPersonaLogsHtml(currentLogs, personaId);
                    logsPanel.innerHTML = logsHtml;
                    logsPanel.scrollTop = 0;

                    const paginationPanels = document.querySelectorAll('.logs-pagination');
                    const start = logsOffset + 1;
                    const end = Math.min(logsOffset + logsCount, logsTotal);
                    const paginationText = logsTotal > 0 ? `${start} - ${end} (of ${logsTotal})` : 'No logs';

                    paginationPanels.forEach(panel => {
                        const textEl = panel.querySelector('.logs-pagination-text');
                        if (textEl) {
                            textEl.textContent = paginationText;
                        }

                        const prevBtn = panel.querySelector('.logs-prev-btn');
                        const nextBtn = panel.querySelector('.logs-next-btn');

                        if (prevBtn) {
                            prevBtn.disabled = logsOffset <= 0;
                        }
                        if (nextBtn) {
                            nextBtn.disabled = logsOffset + logsCount >= logsTotal;
                        }
                    });

                    const paginationTop = document.querySelector('.logs-pagination-top');
                    if (paginationTop) {
                        const rect = paginationTop.getBoundingClientRect();
                        if (rect.top < 0) {
                            paginationTop.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                    }
                }
            };

            const avatarPreviewHtml = persona.avatar
                ? `<img class="avatar-preview-img" src="${esc(persona.avatar)}" alt="" onerror="this.outerHTML='<span class=\\'avatar-preview-placeholder\\'>○</span>'">`
                : '<span class="avatar-preview-placeholder">○</span>';

            const editorHtml = `
                <div class="persona-editor-inline">
                    <button class="persona-editor-close" title="Close">&times;</button>
                    <div class="persona-field">
                        <label>Name</label>
                        <input type="text" class="persona-input" data-field="name" value="${esc(persona.name || '')}">
                    </div>
                    <div class="persona-field avatar-field">
                        <label>Avatar</label>
                        <div class="avatar-input-row">
                            <div class="avatar-preview">${avatarPreviewHtml}</div>
                            <div class="avatar-inputs">
                                <input type="text" class="persona-input avatar-url-input" data-field="avatar" placeholder="https://example.com/avatar.png" value="${esc(persona.avatar || '')}">
                            </div>
                        </div>
                    </div>
                    <div class="persona-field">
                        <label>Role</label>
                        <input type="text" class="persona-input" data-field="role" value="${esc(persona.role || '')}" placeholder="2-3 words position title, like: UIX Designer, Frontend engineer">
                    </div>
                    <div class="persona-field">
                        <label>Agent</label>
                        <input type="text" class="persona-input" data-field="agent" placeholder="Can be empty" value="${esc(persona.agent || '')}">
                        <div class="persona-agent-presets">
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="cc_docker">cc_docker</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="cc_docker-swift">cc_docker-swift</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="oc_docker">oc_docker</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="oc_docker-swift">oc_docker-swift</button>
                        </div>
                    </div>
                    <div class="persona-field">
                        <label>About</label>
                        <textarea class="persona-input persona-textarea" data-field="about" rows="4" placeholder="This is system_prompt (will be used as system prompt for LLMs)">${esc(persona.about || '')}</textarea>
                    </div>
                    <div class="persona-field">
                        <label>Task</label>
                        <textarea class="persona-input persona-textarea" data-field="task" rows="5">${esc(persona.task || '')}</textarea>
                    </div>
                    <button class="delete-btn" data-action="delete-persona">Delete</button>
                </div>
            `;
            personaNode.insertAdjacentHTML('afterend', editorHtml);
            currentInlineEditor = personaNode.nextElementSibling;
            currentInlineEditor.dataset.instancePath = instancePath;

            const personaList = personaNode.closest('.persona-list');
            setEditingState(personaList, personaNode);
            currentInlineEditor.dataset.personaId = personaId;

            const expandedContent = personaNode.closest('.expanded-content');
            if (expandedContent) {
                const workflowsColumn = expandedContent.querySelector('.workflows-column');
                if (workflowsColumn) {
                    workflowsColumn.style.display = 'none';
                }

                const logsPanelHtml = `
                    <div class="logs-panel">
                        <div class="logs-panel-header">
                            <button class="logs-back-btn" title="Back to personas">&larr;</button>
                            <span class="logs-panel-title">Logs: ${esc(persona.name)}</span>
                        </div>
                        <div class="logs-pagination logs-pagination-top">
                            <button class="logs-prev-btn" title="Previous logs">&larr;</button>
                            <span class="logs-pagination-text"></span>
                            <button class="logs-next-btn" title="Next logs">&rarr;</button>
                            <button class="logs-refresh-btn" title="Refresh logs">↻</button>
                        </div>
                        <div class="logs-panel-content"></div>
                        <div class="logs-pagination logs-pagination-bottom">
                            <button class="logs-prev-btn" title="Previous logs">&larr;</button>
                            <span class="logs-pagination-text"></span>
                            <button class="logs-next-btn" title="Next logs">&rarr;</button>
                            <button class="logs-refresh-btn" title="Refresh logs">↻</button>
                        </div>
                    </div>
                `;
                
                const existingLogsPanel = expandedContent.querySelector('.logs-panel');
                if (existingLogsPanel) existingLogsPanel.remove();
                
                expandedContent.insertAdjacentHTML('beforeend', logsPanelHtml);

                const paginationPanels = expandedContent.querySelectorAll('.logs-pagination');
                paginationPanels.forEach(paginationPanel => {
                    const prevBtn = paginationPanel.querySelector('.logs-prev-btn');
                    const nextBtn = paginationPanel.querySelector('.logs-next-btn');
                    const refreshBtn = paginationPanel.querySelector('.logs-refresh-btn');

                    prevBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (logsOffset > 0) {
                            refreshLogs(Math.max(0, logsOffset - logsCount));
                        }
                    });

                    nextBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (logsOffset + logsCount < logsTotal) {
                            refreshLogs(logsOffset + logsCount);
                        }
                    });

                    if (refreshBtn) {
                        refreshBtn.addEventListener('click', async (e) => {
                            e.stopPropagation();
                            refreshBtn.classList.add('loading');
                            const originalText = refreshBtn.textContent;
                            try {
                                await refreshLogs(logsOffset);
                                refreshBtn.classList.remove('loading');
                                refreshBtn.classList.add('success');
                                refreshBtn.textContent = '✓';
                                setTimeout(() => {
                                    refreshBtn.classList.remove('success');
                                    refreshBtn.textContent = originalText;
                                }, 1500);
                            } catch {
                                refreshBtn.classList.remove('loading');
                                refreshBtn.classList.add('error');
                                refreshBtn.textContent = '✗';
                                setTimeout(() => {
                                    refreshBtn.classList.remove('error');
                                    refreshBtn.textContent = originalText;
                                }, 1500);
                            }
                        });
                    }
                });

                await refreshLogs(0);
                instancePersonaLogs[instancePath] = currentLogs;
            }

            currentInlineEditor.addEventListener('click', (e) => {
                e.stopPropagation();
            });

            currentInlineEditor.addEventListener('focusin', (e) => {
                e.stopPropagation();
            });

            currentInlineEditor.querySelectorAll('.persona-input').forEach(input => {
                input.addEventListener('blur', (e) => {
                    if (e.target.value !== e.target.defaultValue) {
                        saveInlinePersonaField(currentInlineEditor, e.target.dataset.field, e.target.value);
                        e.target.defaultValue = e.target.value;
                    }
                });
            });

            currentInlineEditor.querySelectorAll('.agent-preset-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const agent = btn.dataset.agent;
                    const input = currentInlineEditor.querySelector('[data-field="agent"]');
                    if (input) {
                        input.value = agent;
                        if (agent !== input.defaultValue) {
                            saveInlinePersonaField(currentInlineEditor, 'agent', agent);
                            input.defaultValue = agent;
                        }
                    }
                });
            });

            const avatarUrlInput = currentInlineEditor.querySelector('.avatar-url-input');
            if (avatarUrlInput) {
                let avatarDebounce;
                avatarUrlInput.addEventListener('input', (e) => {
                    clearTimeout(avatarDebounce);
                    avatarDebounce = setTimeout(() => {
                        const url = e.target.value.trim();
                        updateAvatarPreview(currentInlineEditor, url);
                        saveInlinePersonaField(currentInlineEditor, 'avatar', url);
                        e.target.defaultValue = url;
                    }, 500);
                });
            }

            const deleteBtn = currentInlineEditor.querySelector('[data-action="delete-persona"]');
            if (deleteBtn) {
                deleteBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const personaName = currentInlineEditor.querySelector('[data-field="name"]')?.value || personaId;
                    if (confirm(`Delete persona "${personaName}"?`)) {
                        deletePersona(instancePath, personaId, currentInlineEditor);
                    }
                });
            }

            const closeBtn = currentInlineEditor.querySelector('.persona-editor-close');
            if (closeBtn) {
                closeBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    closeInlinePersonaEditor();
                });
            }

            const backBtn = document.querySelector('.logs-back-btn');
            if (backBtn) {
                backBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    closeInlinePersonaEditor();
                });
            }

        } catch (err) {
            console.error('Failed to load persona:', err);
        }
    }

    function updateAvatarPreview(editor, avatar) {
        const preview = editor.querySelector('.avatar-preview');
        if (!preview) return;

        if (avatar) {
            preview.innerHTML = `<img class="avatar-preview-img" src="${esc(avatar)}" alt="" onerror="this.outerHTML='<span class=\\'avatar-preview-placeholder\\'>○</span>'">`;
        } else {
            preview.innerHTML = '<span class="avatar-preview-placeholder">○</span>';
        }
    }

   

    async function saveInlinePersonaField(editor, field, value) {
        const instancePath = editor.dataset.instancePath;
        const personaId = editor.dataset.personaId;
        
        const fieldContainer = editor.querySelector(`[data-field="${field}"]`).parentElement;
        const existingIndicator = fieldContainer.querySelector('.save-indicator');
        if (existingIndicator) existingIndicator.remove();
        
        const savingIndicator = document.createElement('span');
        savingIndicator.className = 'save-indicator saving';
        savingIndicator.textContent = '⏳';
        fieldContainer.appendChild(savingIndicator);

        try {
            const updateData = {};
            updateData[field] = value;
            
            const response = await fetch(`/api/instances/${encodeURIComponent(instancePath)}/personas/${encodeURIComponent(personaId)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(updateData)
            });
            
            if (!response.ok) throw new Error('Failed to save');
            
            savingIndicator.className = 'save-indicator saved';
            savingIndicator.textContent = '✓';
            
            setTimeout(() => {
                savingIndicator.classList.add('fade-out');
                setTimeout(() => savingIndicator.remove(), 300);
            }, 1500);
        } catch (err) {
            console.error('Failed to save:', err);
            savingIndicator.className = 'save-indicator error';
            savingIndicator.textContent = '⚠';
            
            setTimeout(() => savingIndicator.remove(), 3000);
        }
    }

    async function openInlineWorkflowEditor(workflowNode, instancePath, workflowId) {
        closeInlinePersonaEditor();
        
        document.querySelectorAll('.workflow-logs-panel').forEach(panel => {
            panel.remove();
        });
        
        if (currentInlineEditor) {
            closeInlineWorkflowEditor();
        }

        try {
            const [workflowResponse, personasResponse, workflowsListResponse] = await Promise.all([
                fetch(`/api/instances/${encodeURIComponent(instancePath)}/workflows/${encodeURIComponent(workflowId)}`),
                fetch(`/api/instances/${encodeURIComponent(instancePath)}/personas`),
                fetch(`/api/instances/${encodeURIComponent(instancePath)}/workflows`)
            ]);

            if (!workflowResponse.ok) throw new Error('Failed to load workflow');

            const workflow = await workflowResponse.json();
            const personasData = await personasResponse.json();
            const personas = personasData.personas || [];
            const workflowsData = await workflowsListResponse.json();
            const allWorkflows = workflowsData.workflows || [];
            const levels = workflow.levels || [];

            const levelsHtml = renderLevels(levels, personas, allWorkflows);

            const scheduleHint = formatEverySecsHint(workflow.every_secs || 0);

            let workflowLogsOffset = 0;
            const workflowLogsCount = 5;
            let workflowLogsTotal = 0;
            let currentWorkflowLogs = [];

            const refreshWorkflowLogs = async (offset) => {
                const logsData = await fetchWorkflowLogs(instancePath, workflowId, offset, workflowLogsCount);
                workflowLogsOffset = logsData.offset || 0;
                workflowLogsTotal = logsData.total || 0;
                currentWorkflowLogs = logsData.logs || [];
                updateWorkflowLogsPanel();
            };

            const updateWorkflowLogsPanel = () => {
                const logsPanel = document.querySelector('.workflow-logs-panel-content');
                if (logsPanel) {
                    const logsHtml = renderWorkflowLogsHtml(currentWorkflowLogs, instancePath);
                    logsPanel.innerHTML = logsHtml;
                    logsPanel.scrollTop = 0;

                    const paginationPanels = document.querySelectorAll('.workflow-logs-pagination');
                    const start = workflowLogsOffset +1;
                    const end = Math.min(workflowLogsOffset + workflowLogsCount, workflowLogsTotal);
                    const paginationText = workflowLogsTotal > 0 ? `${start} - ${end} (of ${workflowLogsTotal})` : 'No logs';

                    paginationPanels.forEach(panel => {
                        const textEl = panel.querySelector('.workflow-logs-pagination-text');
                        if (textEl) {
                            textEl.textContent = paginationText;
                        }

                        const prevBtn = panel.querySelector('.workflow-logs-prev-btn');
                        const nextBtn = panel.querySelector('.workflow-logs-next-btn');

                        if (prevBtn) {
                            prevBtn.disabled = workflowLogsOffset <= 0;
                        }
                        if (nextBtn) {
                            nextBtn.disabled = workflowLogsOffset + workflowLogsCount >= workflowLogsTotal;
                        }
                    });

                    const paginationTop = document.querySelector('.workflow-logs-pagination-top');
                    if (paginationTop) {
                        const rect = paginationTop.getBoundingClientRect();
                        if (rect.top < 0) {
                            paginationTop.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                    }
                }
            };

            const editorHtml = `
                <div class="workflow-editor-inline">
                    <div class="wf-header">
                        <div class="wf-title-row">
                            <input type="text" class="wf-name-input" data-field="name" value="${esc(workflow.name || workflowId)}" placeholder="Workflow name">
                            <div class="wf-header-actions">
                                <span class="wf-save-indicator"></span>
                                <button class="delete-btn" data-action="delete-workflow">Delete</button>
                            </div>
                        </div>
                        <input type="text" class="wf-desc-input" data-field="desc" value="${esc(workflow.desc || '')}" placeholder="Description (optional)">
                        <div class="wf-agent-field">
                            <label>Agent</label>
                            <input type="text" class="wf-agent-input" data-field="agent" value="${esc(workflow.agent || 'oc_docker')}" placeholder="oc_docker">
                        </div>
                        <div class="wf-agent-presets">
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="cc_docker">cc_docker</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="cc_docker-swift">cc_docker-swift</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="oc_docker">oc_docker</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="oc_docker-swift">oc_docker-swift</button>
                        </div>
                        <div class="wf-ask-field">
                            <label>Ask</label>
                            <textarea class="wf-ask-input" data-field="ask" rows="3" placeholder="Default task prompt for this workflow...">${esc(workflow.ask || '')}</textarea>
                        </div>
                        <span class="wf-subtitle">Workflow Levels <span class="wf-hint">(drag personas from the left or click +)</span></span>
                    </div>
                    <div class="wf-body">
                        <div class="wf-schedule-field">
                            <label>Repeat every</label>
                            <input type="text" class="wf-schedule-input" data-field="every_secs" pattern="[0-9-]*" inputmode="numeric" maxlength="7" value="${workflow.every_secs || 0}">
                            <span class="wf-schedule-unit">seconds</span>
                            <span class="info-icon" data-doc="workflow-schedule" title="Learn about scheduling">ⓘ</span>
                            <span class="wf-schedule-hint">(${scheduleHint})</span>
                        </div>
                        <div class="wf-schedule-presets">
                            <button type="button" class="preset-btn" data-secs="-1">startup</button>
                            <button type="button" class="preset-btn" data-secs="0">manual</button>
                            <button type="button" class="preset-btn" data-secs="600">10m</button>
                            <button type="button" class="preset-btn" data-secs="3600">1h</button>
                            <button type="button" class="preset-btn" data-secs="86400">24h</button>
                        </div>
                        <div class="wf-canvas">
                            <div class="wf-levels-container" data-instance-path="${esc(instancePath)}" data-workflow-id="${esc(workflowId)}">${levelsHtml}</div>
                            <button class="wf-add-level-btn">+ Add Level</button>
                        </div>
                    </div>
                </div>
                <div class="workflow-logs-panel">
                    <div class="logs-panel-header">
                        <span class="logs-panel-title">Workflow Logs</span>
                    </div>
                    <div class="workflow-logs-pagination workflow-logs-pagination-top">
                        <button class="workflow-logs-prev-btn" title="Previous logs">&larr;</button>
                        <span class="workflow-logs-pagination-text"></span>
                        <button class="workflow-logs-next-btn" title="Next logs">&rarr;</button>
                        <button class="logs-refresh-btn" title="Refresh logs">↻</button>
                    </div>
                    <div class="workflow-logs-panel-content"></div>
                    <div class="workflow-logs-pagination workflow-logs-pagination-bottom">
                        <button class="workflow-logs-prev-btn" title="Previous logs">&larr;</button>
                        <span class="workflow-logs-pagination-text"></span>
                        <button class="workflow-logs-next-btn" title="Next logs">&rarr;</button>
                        <button class="logs-refresh-btn" title="Refresh logs">↻</button>
                    </div>
                </div>
            `;
            workflowNode.insertAdjacentHTML('afterend', editorHtml);
            currentInlineEditor = workflowNode.nextElementSibling;
            currentInlineEditor.dataset.instancePath = instancePath;
            currentInlineEditor.dataset.workflowId = workflowId;
            currentInlineEditor._allWorkflows = allWorkflows;

            currentInlineEditor.addEventListener('click', (e) => e.stopPropagation());
            currentInlineEditor.addEventListener('focusin', (e) => e.stopPropagation());

            currentInlineEditor.querySelectorAll('.info-icon').forEach(icon => {
                icon.addEventListener('click', (e) => {
                    e.stopPropagation();
                    openHelpPanel(icon.dataset.doc);
                });
            });

            const nameInput = currentInlineEditor.querySelector('[data-field="name"]');
            if (nameInput) {
                nameInput.addEventListener('blur', (e) => {
                    const value = e.target.value.trim();
                    if (value !== e.target.defaultValue) {
                        saveWorkflowField(currentInlineEditor, instancePath, workflowId, 'name', value);
                        e.target.defaultValue = value;
                    }
                });
            }

            const descInput = currentInlineEditor.querySelector('[data-field="desc"]');
            if (descInput) {
                descInput.addEventListener('blur', (e) => {
                    const value = e.target.value.trim();
                    if (value !== e.target.defaultValue) {
                        saveWorkflowField(currentInlineEditor, instancePath, workflowId, 'desc', value);
                        e.target.defaultValue = value;
                    }
                });
            }

            const agentInput = currentInlineEditor.querySelector('[data-field="agent"]');
            if (agentInput) {
                agentInput.addEventListener('blur', (e) => {
                    const value = e.target.value.trim();
                    if (value !== e.target.defaultValue) {
                        saveWorkflowField(currentInlineEditor, instancePath, workflowId, 'agent', value);
                        e.target.defaultValue = value;
                    }
                });
            }

            const askInput = currentInlineEditor.querySelector('.wf-ask-input');
            if (askInput) {
                askInput.defaultValue = askInput.value;
                askInput.addEventListener('blur', (e) => {
                    const value = e.target.value.trim();
                    if (value !== e.target.defaultValue) {
                        saveWorkflowField(currentInlineEditor, instancePath, workflowId, 'ask', value);
                        e.target.defaultValue = value;
                    }
                });
            }

            currentInlineEditor.querySelectorAll('.agent-preset-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const agent = btn.dataset.agent;
                    const input = currentInlineEditor.querySelector('[data-field="agent"]');
                    if (input) {
                        input.value = agent;
                        if (agent !== input.defaultValue) {
                            saveWorkflowField(currentInlineEditor, instancePath, workflowId, 'agent', agent);
                            input.defaultValue = agent;
                        }
                    }
                });
            });

            const everySecsInput = currentInlineEditor.querySelector('[data-field="every_secs"]');
            if (everySecsInput) {
                everySecsInput.addEventListener('input', (e) => {
                    const hint = currentInlineEditor.querySelector('.wf-schedule-hint');
                    if (hint) {
                        hint.textContent = `(${formatEverySecsHint(parseInt(e.target.value) || 0)})`;
                    }
                });
                everySecsInput.addEventListener('blur', (e) => {
                    const value = parseInt(e.target.value) || 0;
                    if (value !== parseInt(e.target.defaultValue)) {
                        saveWorkflowEverySecs(currentInlineEditor, instancePath, workflowId, value);
                        e.target.defaultValue = value;
                    }
                });
            }

            currentInlineEditor.querySelectorAll('.preset-btn[data-secs]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const secs = btn.dataset.secs;
                    const input = currentInlineEditor.querySelector('[data-field="every_secs"]');
                    if (input) {
                        input.value = secs;
                        input.dispatchEvent(new Event('input'));
                        const value = parseInt(secs) || 0;
                        if (value !== parseInt(input.defaultValue)) {
                            saveWorkflowEverySecs(currentInlineEditor, instancePath, workflowId, value);
                            input.defaultValue = value;
                        }
                    }
                });
            });

            setupWorkflowDragDrop(currentInlineEditor, instancePath, workflowId, personas, allWorkflows);

            const workflowDeleteBtn = currentInlineEditor.querySelector('[data-action="delete-workflow"]');
            if (workflowDeleteBtn) {
                bindArmedDelete(workflowDeleteBtn,
                    () => deleteWorkflow(instancePath, workflowId, currentInlineEditor));
            }

            currentInlineEditor.querySelector('.wf-add-level-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                addLevel(currentInlineEditor, instancePath, workflowId, personas);
            });

            const paginationPanels = currentInlineEditor.parentElement.querySelectorAll('.workflow-logs-pagination');
            paginationPanels.forEach(paginationPanel => {
                const prevBtn = paginationPanel.querySelector('.workflow-logs-prev-btn');
                const nextBtn = paginationPanel.querySelector('.workflow-logs-next-btn');

                prevBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (workflowLogsOffset > 0) {
                        refreshWorkflowLogs(Math.max(0, workflowLogsOffset - workflowLogsCount));
                    }
                });

                nextBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (workflowLogsOffset + workflowLogsCount < workflowLogsTotal) {
                        refreshWorkflowLogs(workflowLogsOffset + workflowLogsCount);
                    }
                });

                const refreshBtn = paginationPanel.querySelector('.logs-refresh-btn');
                if (refreshBtn) {
                    refreshBtn.addEventListener('click', async (e) => {
                        e.stopPropagation();
                        refreshBtn.classList.add('loading');
                        const originalText = refreshBtn.textContent;
                        try {
                            await refreshWorkflowLogs(workflowLogsOffset);
                            refreshBtn.classList.remove('loading');
                            refreshBtn.classList.add('success');
                            refreshBtn.textContent = '✓';
                            setTimeout(() => {
                                refreshBtn.classList.remove('success');
                                refreshBtn.textContent = originalText;
                            }, 1500);
                        } catch {
                            refreshBtn.classList.remove('loading');
                            refreshBtn.classList.add('error');
                            refreshBtn.textContent = '✗';
                            setTimeout(() => {
                                refreshBtn.classList.remove('error');
                                refreshBtn.textContent = originalText;
                            }, 1500);
                        }
                    });
                }
            });

            await refreshWorkflowLogs(0);
        } catch (err) {
            console.error('Failed to load workflow:', err);
        }
    }

    function renderLevels(levels, personas, workflows) {
        if (levels.length === 0) {
            levels = [[]];
        }

        const showReorder = levels.length >= 3;
        const isBottomLevel = (idx) => idx === levels.length - 1;

        return levels.map((level, levelIndex) => {
            const slotsHtml = level.map((entryId, slotIndex) => {
                const ref = parsePersonaRef(entryId);
                const persona = personas.find(p => p.id === ref.id);
                let displayName = persona ? persona.name : ref.id;
                let slotClass = 'wf-slot filled';

                let isWorkflowRef = false;
                if (!persona && ref.id.startsWith(':')) {
                    const wfId = ref.id.substring(1);
                    const wf = (workflows || []).find(w => w.id === wfId);
                    displayName = wf ? wf.name : ref.id;
                    slotClass += ' wf-workflow-ref';
                    isWorkflowRef = true;
                }

                const isSolo = level.length === 1;
                const isBottom = isBottomLevel(levelIndex);
                const showToggle = !isWorkflowRef && isSolo && !isBottom;

                let toggleHtml = '';
                if (showToggle) {
                    const rwActive = ref.isRW;
                    toggleHtml = `
                        <div class="wf-mode-toggle" role="radiogroup" aria-label="Execution mode for ${esc(ref.id)}">
                            <button class="wf-mode-opt${!rwActive ? ' active' : ''}" data-mode="ro" role="radio" aria-checked="${!rwActive}" tabindex="0">ro</button>
                            <button class="wf-mode-opt${rwActive ? ' active active-rw' : ''}" data-mode="rw" role="radio" aria-checked="${rwActive}" tabindex="0">rw</button>
                        </div>
                    `;
                }

                return `
                    <div class="${slotClass}" data-level="${levelIndex}" data-slot="${slotIndex}" data-persona-id="${esc(entryId)}">
                        <span class="wf-slot-name">${esc(displayName)}</span>
                        ${toggleHtml}
                        <button class="wf-slot-remove" title="Remove">×</button>
                    </div>
                `;
            }).join('');

            const reorderBtns = showReorder ? `
                <div class="wf-level-reorder-btns">
                    ${levelIndex > 0 ? '<button class="wf-level-move-up" title="Move level up" aria-label="Move level up">▲</button>' : ''}
                    ${levelIndex < levels.length - 1 ? '<button class="wf-level-move-down" title="Move level down" aria-label="Move level down">▼</button>' : ''}
                </div>
            ` : '';

            const dragHandle = showReorder ? '<span class="wf-level-drag-handle" title="Drag to reorder">⠿</span>' : '';

            const readonlyFooter = level.length >= 2 ? `
                    <div class="wf-level-readonly-footer" role="status">
                        <span class="wf-level-readonly-text">All read-only</span>
                        <span class="info-icon wf-level-readonly-info" data-doc="workflow" data-section="Multi-Persona Levels Run in Read-Only Mode" title="Learn why this level runs in read-only mode" tabindex="0" aria-label="Learn why this level runs in read-only mode">ⓘ</span>
                    </div>
                ` : '';

            return `
                <div class="wf-level${showReorder ? ' wf-level-reorderable' : ''}" data-level="${levelIndex}" draggable="${showReorder ? 'true' : 'false'}">
                    <div class="wf-level-header">
                        ${dragHandle}
                        <span class="wf-level-label">Level ${levelIndex}</span>
                        ${levelIndex > 0 ? '<button class="wf-level-remove" title="Remove level">×</button>' : ''}
                    </div>
                    <div class="wf-level-slots">
                        ${slotsHtml}
                        <div class="wf-slot placeholder" data-level="${levelIndex}" data-slot="${level.length}">
                            <span class="wf-slot-plus">+</span>
                        </div>
                    </div>
                    ${reorderBtns}
                    ${readonlyFooter}
                </div>
            `;
        }).join('');
    }

    function setupWorkflowDragDrop(editor, instancePath, workflowId, personas, allWorkflows) {
        const levelsContainer = editor.querySelector('.wf-levels-container');
        
        levelsContainer.addEventListener('dragover', (e) => {
            const slot = e.target.closest('.wf-slot');
            if (slot && slot.classList.contains('placeholder')) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                slot.classList.add('drag-over');
            } else if (slot && slot.classList.contains('filled')) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'none';
            }
        });

        levelsContainer.addEventListener('dragleave', (e) => {
            const slot = e.target.closest('.wf-slot');
            if (slot) {
                slot.classList.remove('drag-over');
            }
        });

        levelsContainer.addEventListener('drop', (e) => {
            e.preventDefault();
            const slot = e.target.closest('.wf-slot');
            if (!slot) return;
            
            slot.classList.remove('drag-over');
            
            if (!slot.classList.contains('placeholder')) {
                slot.classList.add('drop-rejected');
                setTimeout(() => slot.classList.remove('drop-rejected'), 300);
                return;
            }
            
            const personaId = e.dataTransfer.getData('text/plain');
            if (!personaId) return;

            const levelIndex = parseInt(slot.dataset.level);
            const slotIndex = parseInt(slot.dataset.slot);

            addPersonaToLevel(editor, instancePath, workflowId, levelIndex, slotIndex, personaId, personas);
        });

        levelsContainer.addEventListener('click', (e) => {
            const readonlyInfo = e.target.closest('.wf-level-readonly-info');
            if (readonlyInfo) {
                e.stopPropagation();
                openHelpPanel(readonlyInfo.dataset.doc, readonlyInfo.dataset.section);
                return;
            }

            const modeBtn = e.target.closest('.wf-mode-opt');
            if (modeBtn) {
                e.stopPropagation();
                const slot = modeBtn.closest('.wf-slot');
                const levelIndex = parseInt(slot.dataset.level);
                const slotIndex = parseInt(slot.dataset.slot);
                const currentId = slot.dataset.personaId;
                const ref = parsePersonaRef(currentId);
                const newMode = modeBtn.dataset.mode;

                const levels = getLevelsFromEditor(editor);
                if (newMode === 'rw') {
                    levels[levelIndex][slotIndex] = ref.id + ':rw';
                } else {
                    levels[levelIndex][slotIndex] = ref.id;
                }
                refreshLevelsUI(editor, levels, personas);
                saveWorkflowLevels(editor, instancePath, workflowId, levels);
                return;
            }

            if (e.target.classList.contains('wf-slot-remove')) {
                const slot = e.target.closest('.wf-slot');
                const levelIndex = parseInt(slot.dataset.level);
                const slotIndex = parseInt(slot.dataset.slot);
                removePersonaFromLevel(editor, instancePath, workflowId, levelIndex, slotIndex, personas);
            }
            
            if (e.target.classList.contains('wf-level-remove')) {
                const level = e.target.closest('.wf-level');
                const levelIndex = parseInt(level.dataset.level);
                removeLevel(editor, instancePath, workflowId, levelIndex, personas);
            }

            if (e.target.classList.contains('wf-level-move-up')) {
                const level = e.target.closest('.wf-level');
                const levelIndex = parseInt(level.dataset.level);
                moveLevel(editor, instancePath, workflowId, levelIndex, -1, personas);
                return;
            }

            if (e.target.classList.contains('wf-level-move-down')) {
                const level = e.target.closest('.wf-level');
                const levelIndex = parseInt(level.dataset.level);
                moveLevel(editor, instancePath, workflowId, levelIndex, 1, personas);
                return;
            }
            
            const placeholderSlot = e.target.closest('.wf-slot.placeholder');
            if (placeholderSlot && !e.target.classList.contains('wf-slot-remove')) {
                const levelIndex = parseInt(placeholderSlot.dataset.level);
                const slotIndex = parseInt(placeholderSlot.dataset.slot);
                openPersonaSelector(levelIndex, slotIndex, personas, editor, instancePath, workflowId, allWorkflows);
            }
        });

        setupLevelDragReorder(levelsContainer, editor, instancePath, workflowId, personas);
    }

    function setupLevelDragReorder(levelsContainer, editor, instancePath, workflowId, personas) {
        let draggedLevel = null;

        levelsContainer.addEventListener('dragstart', (e) => {
            const level = e.target.closest('.wf-level.wf-level-reorderable');
            if (!level) return;
            if (e.target.closest('.wf-slot') || e.target.closest('.wf-level-reorder-btns')) return;
            draggedLevel = level;
            level.classList.add('wf-level-dragging');
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/x-wf-level', level.dataset.level);
            requestAnimationFrame(() => {
                level.classList.add('wf-level-dragging-opacity');
            });
        });

        levelsContainer.addEventListener('dragend', (e) => {
            const level = e.target.closest('.wf-level');
            if (!level) return;
            level.classList.remove('wf-level-dragging', 'wf-level-dragging-opacity');
            draggedLevel = null;
            levelsContainer.querySelectorAll('.wf-level-drag-over-top, .wf-level-drag-over-bottom').forEach(el => {
                el.classList.remove('wf-level-drag-over-top', 'wf-level-drag-over-bottom');
            });
        });

        levelsContainer.addEventListener('dragover', (e) => {
            if (!draggedLevel) return;
            if (e.target.closest('.wf-slot')) return;
            const targetLevel = e.target.closest('.wf-level');
            if (!targetLevel || targetLevel === draggedLevel) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';

            levelsContainer.querySelectorAll('.wf-level-drag-over-top, .wf-level-drag-over-bottom').forEach(el => {
                el.classList.remove('wf-level-drag-over-top', 'wf-level-drag-over-bottom');
            });

            const rect = targetLevel.getBoundingClientRect();
            const midY = rect.top + rect.height / 2;
            const isTop = e.clientY < midY;
            const fromIdx = parseInt(draggedLevel.dataset.level);
            const toIdx = parseInt(targetLevel.dataset.level);

            if ((fromIdx < toIdx && isTop) || (fromIdx > toIdx && !isTop)) return;

            targetLevel.classList.add(isTop ? 'wf-level-drag-over-top' : 'wf-level-drag-over-bottom');
        });

        levelsContainer.addEventListener('dragleave', (e) => {
            const targetLevel = e.target.closest('.wf-level');
            if (targetLevel) {
                targetLevel.classList.remove('wf-level-drag-over-top', 'wf-level-drag-over-bottom');
            }
        });

        levelsContainer.addEventListener('drop', (e) => {
            if (!draggedLevel) return;
            if (e.target.closest('.wf-slot')) return;
            e.preventDefault();
            const targetLevel = e.target.closest('.wf-level');
            if (!targetLevel || targetLevel === draggedLevel) return;

            const fromIndex = parseInt(draggedLevel.dataset.level);
            const toIndex = parseInt(targetLevel.dataset.level);

            levelsContainer.querySelectorAll('.wf-level-drag-over-top, .wf-level-drag-over-bottom').forEach(el => {
                el.classList.remove('wf-level-drag-over-top', 'wf-level-drag-over-bottom');
            });

            const levels = getLevelsFromEditor(editor);
            const rect = targetLevel.getBoundingClientRect();
            const midY = rect.top + rect.height / 2;
            let insertIndex = e.clientY < midY ? toIndex : toIndex + 1;
            if (fromIndex < insertIndex) insertIndex--;

            if (fromIndex === insertIndex) return;

            const moved = levels.splice(fromIndex, 1)[0];
            levels.splice(insertIndex, 0, moved);
            refreshLevelsUI(editor, levels, personas);
            saveWorkflowLevels(editor, instancePath, workflowId, levels);

            const movedLevel = levelsContainer.querySelectorAll('.wf-level')[insertIndex];
            if (movedLevel) {
                movedLevel.classList.add('wf-level-moved');
                setTimeout(() => movedLevel.classList.remove('wf-level-moved'), 400);
            }

            draggedLevel = null;
        });
    }

    async function addPersonaToLevel(editor, instancePath, workflowId, levelIndex, slotIndex, personaId, personas) {
        const levels = getLevelsFromEditor(editor);
        
        while (levels.length <= levelIndex) {
            levels.push([]);
        }

        if (slotIndex >= levels[levelIndex].length) {
            levels[levelIndex].push(personaId);
        } else {
            levels[levelIndex][slotIndex] = personaId;
        }

        if (levels[levelIndex].length > 1) {
            levels[levelIndex] = levels[levelIndex].map(entry => {
                const ref = parsePersonaRef(entry);
                return ref.id;
            });
        }

        await saveWorkflowLevels(editor, instancePath, workflowId, levels);
        refreshLevelsUI(editor, levels, personas);
    }

    async function removePersonaFromLevel(editor, instancePath, workflowId, levelIndex, slotIndex, personas) {
        const levels = getLevelsFromEditor(editor);
        
        if (levels[levelIndex] && slotIndex < levels[levelIndex].length) {
            levels[levelIndex].splice(slotIndex, 1);
        }

        await saveWorkflowLevels(editor, instancePath, workflowId, levels);
        refreshLevelsUI(editor, levels, personas);
    }

    function addLevel(editor, instancePath, workflowId, personas) {
        const levels = getLevelsFromEditor(editor);
        levels.push([]);
        refreshLevelsUI(editor, levels, personas);
        saveWorkflowLevels(editor, instancePath, workflowId, levels);
    }

    async function removeLevel(editor, instancePath, workflowId, levelIndex, personas) {
        const levels = getLevelsFromEditor(editor);
        if (levels.length > 1 && levelIndex > 0) {
            levels.splice(levelIndex, 1);
            await saveWorkflowLevels(editor, instancePath, workflowId, levels);
            refreshLevelsUI(editor, levels, personas);
        }
    }

    async function moveLevel(editor, instancePath, workflowId, levelIndex, direction, personas) {
        const levels = getLevelsFromEditor(editor);
        const newIndex = levelIndex + direction;
        if (newIndex < 0 || newIndex >= levels.length) return;
        const temp = levels[levelIndex];
        levels[levelIndex] = levels[newIndex];
        levels[newIndex] = temp;
        refreshLevelsUI(editor, levels, personas);
        await saveWorkflowLevels(editor, instancePath, workflowId, levels);
        const container = editor.querySelector('.wf-levels-container');
        const movedLevel = container.querySelectorAll('.wf-level')[newIndex];
        if (movedLevel) {
            movedLevel.classList.add('wf-level-moved');
            setTimeout(() => movedLevel.classList.remove('wf-level-moved'), 400);
        }
    }

    function getLevelsFromEditor(editor) {
        const levelNodes = editor.querySelectorAll('.wf-level');
        const levels = [];
        levelNodes.forEach(levelNode => {
            const slots = [];
            levelNode.querySelectorAll('.wf-slot.filled').forEach(slot => {
                slots.push(slot.dataset.personaId);
            });
            levels.push(slots);
        });
        return levels;
    }

    function refreshLevelsUI(editor, levels, personas) {
        const container = editor.querySelector('.wf-levels-container');
        container.innerHTML = renderLevels(levels, personas, editor._allWorkflows || []);
    }

    async function saveWorkflowLevels(editor, instancePath, workflowId, levels) {
        const indicator = editor.querySelector('.wf-save-indicator');
        indicator.textContent = '⏳';
        indicator.className = 'wf-save-indicator saving';

        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(instancePath)}/workflows/${encodeURIComponent(workflowId)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ levels })
            });
            
            if (!response.ok) throw new Error('Failed to save');
            
            indicator.textContent = '✓';
            indicator.className = 'wf-save-indicator saved';
            
            setTimeout(() => {
                indicator.textContent = '';
            }, 2000);
        } catch (err) {
            console.error('Failed to save workflow:', err);
            indicator.textContent = '⚠';
            indicator.className = 'wf-save-indicator error';
        }
    }

    async function saveWorkflowEverySecs(editor, instancePath, workflowId, everySecs) {
        const indicator = editor.querySelector('.wf-save-indicator');
        indicator.textContent = '⏳';
        indicator.className = 'wf-save-indicator saving';

        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(instancePath)}/workflows/${encodeURIComponent(workflowId)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ every_secs: everySecs })
            });
            
            if (!response.ok) throw new Error('Failed to save');
            
            indicator.textContent = '✓';
            indicator.className = 'wf-save-indicator saved';
            
            setTimeout(() => {
                indicator.textContent = '';
            }, 2000);
        } catch (err) {
            console.error('Failed to save workflow schedule:', err);
            indicator.textContent = '⚠';
            indicator.className = 'wf-save-indicator error';
        }
    }

    async function saveWorkflowField(editor, instancePath, workflowId, field, value) {
        const indicator = editor.querySelector('.wf-save-indicator');
        indicator.textContent = '⏳';
        indicator.className = 'wf-save-indicator saving';

        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(instancePath)}/workflows/${encodeURIComponent(workflowId)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ [field]: value })
            });
            
            if (!response.ok) throw new Error('Failed to save');
            
            indicator.textContent = '✓';
            indicator.className = 'wf-save-indicator saved';
            
            setTimeout(() => {
                indicator.textContent = '';
            }, 2000);
        } catch (err) {
            console.error('Failed to save workflow field:', err);
            indicator.textContent = '⚠';
            indicator.className = 'wf-save-indicator error';
        }
    }

    function openInlinePersonaCreator(instancePath, insertAfterBtn) {
        if (currentInlineEditor) {
            currentInlineEditor.remove();
            currentInlineEditor = null;
            clearEditingState();
        }

        const creatorHtml = `
            <div class="persona-creator-inline">
                <div class="creator-header">
                    <span class="creator-title">New Persona</span>
                </div>
                <div class="creator-body">
                    <div class="persona-field">
                        <label>Name</label>
                        <input type="text" class="persona-input creator-field" data-field="name" placeholder="Enter persona name">
                    </div>
                    <div class="persona-field">
                        <label>ID</label>
                        <input type="text" class="persona-input creator-field" data-field="id" placeholder="auto-generated from name">
                        <span class="slug-preview"><span class="slug-arrow">→</span><span class="slug-value"></span></span>
                    </div>
                    <div class="persona-field">
                        <label>Avatar URL</label>
                        <input type="text" class="persona-input creator-field" data-field="avatar" placeholder="https://example.com/avatar.png">
                    </div>
                    <div class="persona-field">
                        <label>Role</label>
                        <input type="text" class="persona-input creator-field" data-field="role" placeholder="2-3 words position title, like: UIX Designer, Frontend engineer">
                    </div>
                    <div class="persona-field">
                        <label>Agent</label>
                        <input type="text" class="persona-input creator-field" data-field="agent" placeholder="Can be empty">
                        <div class="persona-agent-presets">
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="cc_docker">cc_docker</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="cc_docker-swift">cc_docker-swift</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="oc_docker">oc_docker</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="oc_docker-swift">oc_docker-swift</button>
                        </div>
                    </div>
                    <div class="persona-field">
                        <label>About</label>
                        <textarea class="persona-input persona-textarea creator-field" data-field="about" rows="3" placeholder="This is system_prompt (will be used as system prompt for LLMs)"></textarea>
                    </div>
                    <div class="persona-field">
                        <label>Task</label>
                        <textarea class="persona-input persona-textarea creator-field" data-field="task" rows="5" placeholder="Task description for this persona. 3 sentences max. Begin with a VERB. Example: 'Suggest an improvement or a small feature to develop during the next sprint. You call the shots and decide what gets built first. Over-scoping kills projects. Your reply should be exactly 1 sentence.'"></textarea>
                    </div>
                    <div class="creator-actions">
                        <button class="creator-cancel-btn">Cancel</button>
                        <button class="creator-create-btn">Create</button>
                    </div>
                </div>
            </div>
        `;
        insertAfterBtn.insertAdjacentHTML('afterend', creatorHtml);
        currentInlineEditor = insertAfterBtn.nextElementSibling;
        currentInlineEditor.dataset.instancePath = instancePath;

        currentInlineEditor.addEventListener('click', (e) => e.stopPropagation());
        currentInlineEditor.addEventListener('focusin', (e) => e.stopPropagation());

        const idInput = currentInlineEditor.querySelector('[data-field="id"]');
        const nameInput = currentInlineEditor.querySelector('[data-field="name"]');
        if (nameInput) {
            nameInput.focus();
        }

        [idInput, nameInput].forEach(input => {
            if (input) input.addEventListener('input', () => updateSlugPreview(currentInlineEditor));
        });
        updateSlugPreview(currentInlineEditor);

        currentInlineEditor.querySelectorAll('.agent-preset-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const agent = btn.dataset.agent;
                const input = currentInlineEditor.querySelector('[data-field="agent"]');
                if (input) {
                    input.value = agent;
                }
            });
        });

        currentInlineEditor.querySelector('.creator-cancel-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            currentInlineEditor.remove();
            currentInlineEditor = null;
            clearEditingState();
        });

        currentInlineEditor.querySelector('.creator-create-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            createPersona(instancePath, currentInlineEditor);
        });
    }

    function openInlineWorkflowCreator(instancePath, insertAfterBtn) {
        if (currentInlineEditor) {
            currentInlineEditor.remove();
            currentInlineEditor = null;
            clearEditingState();
        }

        const creatorHtml = `
            <div class="workflow-creator-inline">
                <div class="creator-header">
                    <span class="creator-title">New Workflow</span>
                </div>
                <div class="creator-body">
                    <div class="persona-field">
                        <label>Name</label>
                        <input type="text" class="persona-input creator-field" data-field="name" placeholder="Enter workflow name">
                    </div>
                    <div class="persona-field">
                        <label>ID</label>
                        <input type="text" class="persona-input creator-field" data-field="id" placeholder="auto-generated from name">
                        <span class="slug-preview"><span class="slug-arrow">→</span><span class="slug-value"></span></span>
                    </div>
                    <div class="persona-field">
                        <label>Description</label>
                        <textarea class="persona-input persona-textarea creator-field" data-field="desc" rows="2" placeholder="Optional"></textarea>
                    </div>
                    <div class="persona-field">
                        <label>Agent</label>
                        <input type="text" class="persona-input creator-field" data-field="agent" value="oc_docker" placeholder="oc_docker">
                        <div class="persona-agent-presets">
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="cc_docker">cc_docker</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="cc_docker-swift">cc_docker-swift</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="oc_docker">oc_docker</button>
                            <button type="button" class="preset-btn agent-preset-btn" data-agent="oc_docker-swift">oc_docker-swift</button>
                        </div>
                    </div>
                    <div class="wf-schedule-field">
                        <label>Repeat every</label>
                        <input type="text" class="wf-schedule-input creator-field" data-field="every_secs" pattern="[0-9-]*" inputmode="numeric" maxlength="7" value="0">
                        <span class="wf-schedule-unit">seconds</span>
                        <span class="info-icon" data-doc="workflow-schedule" title="Learn about scheduling">ⓘ</span>
                        <span class="wf-schedule-hint">(manual — never repeats)</span>
                    </div>
                    <div class="wf-schedule-presets">
                        <button type="button" class="preset-btn" data-secs="-1">startup</button>
                        <button type="button" class="preset-btn" data-secs="0">manual</button>
                        <button type="button" class="preset-btn" data-secs="600">10m</button>
                        <button type="button" class="preset-btn" data-secs="3600">1h</button>
                        <button type="button" class="preset-btn" data-secs="86400">24h</button>
                    </div>
                    <div class="creator-actions">
                        <button class="creator-cancel-btn">Cancel</button>
                        <button class="creator-create-btn">Create</button>
                    </div>
                </div>
            </div>
        `;
        insertAfterBtn.insertAdjacentHTML('afterend', creatorHtml);
        currentInlineEditor = insertAfterBtn.nextElementSibling;
        currentInlineEditor.dataset.instancePath = instancePath;

        currentInlineEditor.addEventListener('click', (e) => e.stopPropagation());
        currentInlineEditor.addEventListener('focusin', (e) => e.stopPropagation());

        currentInlineEditor.querySelectorAll('.info-icon').forEach(icon => {
            icon.addEventListener('click', (e) => {
                e.stopPropagation();
                openHelpPanel(icon.dataset.doc);
            });
        });

        const everySecsInput = currentInlineEditor.querySelector('[data-field="every_secs"]');
        if (everySecsInput) {
            everySecsInput.addEventListener('input', (e) => {
                const hint = currentInlineEditor.querySelector('.wf-schedule-hint');
                if (hint) {
                    hint.textContent = `(${formatEverySecsHint(parseInt(e.target.value) || 0)})`;
                }
            });
        }

        currentInlineEditor.querySelectorAll('.preset-btn[data-secs]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const secs = btn.dataset.secs;
                const input = currentInlineEditor.querySelector('[data-field="every_secs"]');
                if (input) {
                    input.value = secs;
                    input.dispatchEvent(new Event('input'));
                }
            });
        });

        currentInlineEditor.querySelectorAll('.agent-preset-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const agent = btn.dataset.agent;
                const input = currentInlineEditor.querySelector('[data-field="agent"]');
                if (input) {
                    input.value = agent;
                }
            });
        });

        const idInput = currentInlineEditor.querySelector('[data-field="id"]');
        const nameInput = currentInlineEditor.querySelector('[data-field="name"]');
        if (nameInput) {
            nameInput.focus();
        }

        [idInput, nameInput].forEach(input => {
            if (input) input.addEventListener('input', () => updateSlugPreview(currentInlineEditor));
        });
        updateSlugPreview(currentInlineEditor);

        currentInlineEditor.querySelector('.creator-cancel-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            currentInlineEditor.remove();
            currentInlineEditor = null;
            clearEditingState();
        });

        currentInlineEditor.querySelector('.creator-create-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            createWorkflow(instancePath, currentInlineEditor);
        });
    }

    async function createPersona(instancePath, editor) {
        const createBtn = editor.querySelector('.creator-create-btn');
        const fields = editor.querySelectorAll('.creator-field');
        
        const data = {};
        fields.forEach(field => {
            const value = field.value.trim();
            data[field.dataset.field] = value;
        });

        if (!data.name) {
            alert('Name is required');
            return;
        }

        data.id = toSlug(data.id || data.name) || null;

        createBtn.textContent = 'Creating...';
        createBtn.disabled = true;

        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(instancePath)}/personas`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: data.id,
                    name: data.name,
                    avatar: data.avatar || null,
                    role: data.role || '',
                    agent: data.agent || null,
                    about: data.about || '',
                    task: data.task || ''
                })
            });

            if (!response.ok) throw new Error('Failed to create persona');

            editor.remove();
            currentInlineEditor = null;
            clearEditingState();
            
            refreshInstanceContent(instancePath);
        } catch (err) {
            console.error('Failed to create persona:', err);
            createBtn.textContent = 'Create';
            createBtn.disabled = false;
            alert('Failed to create persona');
        }
    }

    async function createWorkflow(instancePath, editor) {
        const createBtn = editor.querySelector('.creator-create-btn');
        const fields = editor.querySelectorAll('.creator-field');
        
        const data = {};
        fields.forEach(field => {
            const value = field.value.trim();
            data[field.dataset.field] = value;
        });

        if (!data.name) {
            alert('Name is required');
            return;
        }

        data.id = toSlug(data.id || data.name) || `workflow-${Date.now()}`;

        createBtn.textContent = 'Creating...';
        createBtn.disabled = true;

        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(instancePath)}/workflows`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: data.id,
                    name: data.name,
                    desc: data.desc || '',
                    agent: data.agent || '',
                    every_secs: parseInt(data.every_secs) ?? 0
                })
            });

            if (!response.ok) throw new Error('Failed to create workflow');

            editor.remove();
            currentInlineEditor = null;
            clearEditingState();
            
            refreshInstanceContent(instancePath);
        } catch (err) {
            console.error('Failed to create workflow:', err);
            createBtn.textContent = 'Create';
            createBtn.disabled = false;
            alert('Failed to create workflow');
        }
    }

    async function deletePersona(instancePath, personaId, editor) {
        const deleteBtn = editor.querySelector('[data-action="delete-persona"]');
        if (deleteBtn) {
            deleteBtn.textContent = 'Deleting...';
            deleteBtn.disabled = true;
        }

        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(instancePath)}/personas/${encodeURIComponent(personaId)}`, {
                method: 'DELETE'
            });

            if (!response.ok) {
                if (response.status === 404) {
                    alert('This persona no longer exists');
                } else {
                    throw new Error('Failed to delete');
                }
                if (deleteBtn) {
                    deleteBtn.textContent = 'Delete';
                    deleteBtn.disabled = false;
                }
                return;
            }

            closeInlinePersonaEditor();
            delete personaCache[instancePath];
            refreshInstanceContent(instancePath);
        } catch (err) {
            console.error('Failed to delete persona:', err);
            if (deleteBtn) {
                deleteBtn.textContent = 'Delete';
                deleteBtn.disabled = false;
            }
            alert('Failed to delete persona');
        }
    }

    // Armed double-confirm — panel.js armedButton owns the state; this wrapper only mirrors .armed onto the visible label.
    // The busy/rest label writes stay owned by deleteWorkflow ("Deleting..."/"Delete" — rest label must stay exactly 'Delete').
    function bindArmedDelete(btn, onCommit) {
        const syncLabel = () => {
            if (!btn.disabled) {
                btn.textContent = btn.classList.contains('armed') ? 'Confirm delete' : 'Delete';
            }
        };
        new MutationObserver(syncLabel).observe(btn, { attributes: true, attributeFilter: ['class'] });
        OpenLoopPanel.armedButton(btn, 'Delete workflow', 'Confirm — delete workflow', onCommit);
    }

    async function deleteWorkflow(instancePath, workflowId, editor) {
        const deleteBtn = editor.querySelector('[data-action="delete-workflow"]');
        if (deleteBtn) {
            deleteBtn.textContent = 'Deleting...';
            deleteBtn.disabled = true;
        }

        try {
            const response = await fetch(`/api/instances/${encodeURIComponent(instancePath)}/workflows/${encodeURIComponent(workflowId)}`, {
                method: 'DELETE'
            });

            if (!response.ok) {
                if (response.status === 404) {
                    alert('This workflow no longer exists');
                } else {
                    throw new Error('Failed to delete');
                }
                if (deleteBtn) {
                    deleteBtn.textContent = 'Delete';
                    deleteBtn.disabled = false;
                }
                return;
            }

            const logsPanel = editor.nextElementSibling;
            if (logsPanel && logsPanel.classList.contains('workflow-logs-panel')) {
                logsPanel.remove();
            }
            editor.remove();
            currentInlineEditor = null;
            clearEditingState();
            delete workflowCache[instancePath];
            refreshInstanceContent(instancePath);
        } catch (err) {
            console.error('Failed to delete workflow:', err);
            if (deleteBtn) {
                deleteBtn.textContent = 'Delete';
                deleteBtn.disabled = false;
            }
            alert('Failed to delete workflow');
        }
    }

    function filterPersonas(subview, query) {
        subview.querySelectorAll('.persona-node').forEach(n => {
            const name = (n.dataset.personaName || '').toLowerCase();
            const id   = (n.dataset.personaId || '').toLowerCase();
            const visible = name.includes(query) || id.includes(query);
            n.style.display = visible ? '' : 'none';
            const label = n.querySelector('.persona-label');
            if (label) {
                if (query && visible) {
                    label.innerHTML = highlightMatch(label.textContent, query);
                } else {
                    label.replaceChildren(label.textContent); // strip any <mark> — reset to plain
                }
            }
        });
    }

    function filterWorkflows(subview, query) {
        subview.querySelectorAll('.workflow-node').forEach(n => {
            const labelEl = n.querySelector('.workflow-label');
            const idEl    = n.querySelector('.workflow-id');
            const labelText = (labelEl?.textContent || '').toLowerCase();
            const idText    = (idEl?.textContent || '').toLowerCase();
            const visible = labelText.includes(query) || idText.includes(query);
            n.style.display = visible ? '' : 'none';
            if (query && visible) {
                if (labelEl) labelEl.innerHTML = highlightMatch(labelEl.textContent, query);
                if (idEl) idEl.innerHTML = highlightMatch(idEl.textContent, query);
            } else {
                if (labelEl) labelEl.replaceChildren(labelEl.textContent); // strip any <mark> — reset to plain
                if (idEl) idEl.replaceChildren(idEl.textContent);
            }
        });
    }

    // TODO: hl — page-local single-hit variant of esc.js's window global (hl marks *every* hit; retiring needs that behavior delta signed off, not a blind swap)
    function highlightMatch(text, query) {
        console.assert(typeof text === 'string' && typeof query === 'string', 'highlightMatch: a missing value is a rendering bug — declare optionality at the call site');
        console.assert(String(query) === String(query).toLowerCase(), 'highlightMatch: query must be lowercased at the seam (applySubviewFilter) — mixed-case queries never match');
        if (!query) return esc(text);
        const idx = text.toLowerCase().indexOf(query);
        if (idx === -1) return esc(text);
        return `${esc(text.slice(0, idx))}<mark>${esc(text.slice(idx, idx + query.length))}</mark>${esc(text.slice(idx + query.length))}`;
    }

    function shouldShowNoResults(query, anyVisible, unloadedRemaining) {
        // Honest-message rule: only a fully searched, fully visible miss may be called a miss.
        return !!query && !anyVisible && !unloadedRemaining;
    }

    function filterSelectorItems(panel, query) {
        let anyVisible = false;
        panel.querySelectorAll('.persona-selector-item').forEach(item => {
            const name = (item.querySelector('.persona-selector-name')?.textContent || '').toLowerCase();
            const role = (item.querySelector('.persona-selector-role')?.textContent || '').toLowerCase();
            const id = (item.dataset.personaId || item.dataset.workflowId || '').toLowerCase();
            const visible = !query || name.includes(query) || role.includes(query) || id.includes(query);
            item.style.display = visible ? '' : 'none';
            if (visible) anyVisible = true;
            const label = item.querySelector('.persona-selector-name');
            if (label) label.innerHTML = highlightMatch(label.textContent, query);
        });
        toggleNoResults(panel, query, shouldShowNoResults(query, anyVisible, hasUnloadedParentSections(panel)));
    }

    function applySelectorFilter(selector) {
        const query = selector.querySelector('.selector-search').value.toLowerCase();
        const activeTab = selector.querySelector('.picker-tab.active').dataset.tab;
        const panel = activeTab === 'personas'
            ? selector.querySelector('.picker-personas-panel')
            : selector.querySelector('.picker-workflows-panel');
        if (query) expandCollapsedParentSections(panel);
        filterSelectorItems(panel, query);
    }

    function clearSelectorSearch(selector) {
        const searchInput = selector.querySelector('.selector-search');
        if (searchInput) searchInput.value = '';
        selector.querySelectorAll('.persona-selector-item').forEach(item => {
            item.style.display = '';
            const label = item.querySelector('.persona-selector-name');
            if (label) label.replaceChildren(label.textContent); // strip any <mark> — reset to plain
        });
        selector.querySelectorAll('.picker-panel').forEach(p => {
            const noResults = p.querySelector('.selector-no-results');
            if (noResults) noResults.remove();
        });
    }

    function toggleNoResults(panel, query, show) {
        let el = panel.querySelector('.selector-no-results');
        if (!show) { if (el) el.remove(); return; }
        if (!el) {
            el = document.createElement('div');
            el.className = 'selector-no-results';
            panel.appendChild(el);
        }
        const type = panel.classList.contains('picker-personas-panel') ? 'personas' : 'workflows';
        el.innerHTML = query ? 'No matching ' + type + '.<br>Try a different search term.' : '';
    }

    function applySubviewFilter(input) {
        const query = input.value.toLowerCase();
        const subview = input.closest('.subview');
        // The columns have no no-results message; here the fix is purely visibility.
        if (query) expandCollapsedParentSections(subview);
        if (input.dataset.filter === 'personas') filterPersonas(subview, query);
        else filterWorkflows(subview, query);
    }

    document.addEventListener('input', e => {
        if (e.target.classList.contains('subview-search')) applySubviewFilter(e.target);
        if (e.target.classList.contains('idea-text')) commitIdeaDraft(e.target);
    });

    document.addEventListener('focusin', e => {
        const cap = e.target instanceof Element ? e.target.closest('.idea-capture') : null;
        if (cap) openIdeaComposer(cap);
    });

    // a focusout of the COMPOSER ROOT, not of the textarea: focus moving to the picker trigger stays inside the cap
    document.addEventListener('focusout', e => {
        const cap = e.target instanceof Element ? e.target.closest('.idea-capture') : null;
        if (cap && !cap.contains(e.relatedTarget)) discardEmptyIdeaDraft(ideaCapOf(cap));
    });

    // clicks outside content (the island's stopPropagation never lets them reach here otherwise)
    document.addEventListener('click', e => {
        document.querySelectorAll('.idea-picker.open').forEach(p => { if (!p.contains(e.target)) closeIdeaPicker(p); });
    });

    document.addEventListener('keydown', (e) => {
        const ideaMenu = document.querySelector('.idea-picker.open .idea-picker-menu');
        if (ideaMenu) {
            if (e.key === 'Escape') { closeIdeaPicker(ideaPickerOf(ideaMenu)); return; }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                focusIdeaPickerItem(ideaMenu, e.key === 'ArrowDown' ? 1 : -1);
                return;
            }
            const active = document.activeElement;
            if (e.key === 'Enter' && active instanceof HTMLElement && active.classList.contains('idea-picker-item')) {
                e.preventDefault();
                active.click();
                return;
            }
        }

        if (e.key === 'Escape') {
            if (e.target.classList.contains('subview-search') && e.target.value) {
                e.target.value = '';
                applySubviewFilter(e.target);
                return;
            }
            if (e.target.classList.contains('idea-text')) {
                discardIdeaDraft(e.target);
                return;
            }
            closeHelpPanel();
            closeInlinePersonaEditor();
            closeInlineWorkflowEditor();
        }

        if (e.key === 'Enter' && e.target.classList.contains('idea-text') && !e.shiftKey) {
            e.preventDefault();
            const btn = ideaSubmitBtnOf(ideaCapOf(e.target));
            if (!btn.disabled) submitIdea(btn);
            return;
        }

        if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('parent-section-header')) {
            e.preventDefault();
            e.target.click();
        }
    });

    // ── Sanity checks (flip ISOLATED_RUN=true to run in DevTools, or open ?sanity=1 — the live gate's door) — panel.js convention.
    const ISOLATED_RUN = false;
    const sanityRequested = new URLSearchParams(window.location.search).has('sanity');
    const sanityDoorOpen = ISOLATED_RUN || sanityRequested;
    /** @typedef {{ key: 'running' | 'pass' | 'fail', title: string, chipTitle: string }} DoorState */
    /** @typedef {(() => void | Promise<void>)[]} CheckList */
    /** @typedef {{ mode: () => 'phone' | 'desktop', MOBILE_BP: number, door: (spec: { seat: string, rest: (state: DoorState) => void, stub: () => typeof fetch, checks: CheckList, settle?: () => void | Promise<void> }) => Promise<void>, mustFind: (scope: ParentNode, selector: string, check: string) => HTMLElement, roomProbe: (props: string[], render: (host: HTMLElement) => Element[]) => RoomFaces, assertRoomSplit: (faces: RoomFaces, ink: string[], what: string) => void, assertCardReads: (faces: RoomFaces, what: string) => void, assertLightPinTwin: (kitClass: string, props: string[], what: string) => void, assertOnePainter: (selector: string, home: string, what: string) => void, ROOMS: Room[] }} SanityKit */
    const sanityKit = /** @type {Window & { OpenLoopSanity: SanityKit }} */ (/** @type {unknown} */ (window)).OpenLoopSanity;
    if (!sanityKit) throw new Error('app: sanity.js failed to load — the mirror is required wiring, not an optional skin');

    async function checkBindArmedDelete() {
        const btn = document.createElement('button');
        document.body.appendChild(btn);
        btn.textContent = 'Delete';
        let commits = 0;
        // deleteWorkflow's busy pose, synchronous up to its await:
        bindArmedDelete(btn, () => {
            btn.disabled = true;
            btn.textContent = 'Deleting...';
            commits++;
        });
        const tick = () => new Promise(r => setTimeout(r, 0)); // let the MutationObserver deliver
        btn.click();
        await tick();
        console.assert(btn.classList.contains('armed'), 'armedDelete: first click arms');
        console.assert(btn.getAttribute('aria-label') === 'Confirm — delete workflow', 'armedDelete: aria swaps on arm');
        console.assert(btn.textContent === 'Confirm delete', 'armedDelete: visible label swaps on arm');
        btn.dispatchEvent(new Event('blur'));
        await tick();
        console.assert(!btn.classList.contains('armed'), 'armedDelete: blur disarms');
        console.assert(btn.title === 'Delete workflow', 'armedDelete: title restores on disarm');
        console.assert(btn.textContent === 'Delete', 'armedDelete: visible label restores on disarm');
        btn.click();
        btn.click();
        await tick();
        console.assert(commits === 1, 'armedDelete: second click inside the window commits exactly once');
        console.assert(btn.textContent === 'Deleting...', 'armedDelete: busy label survives the commit blur');
        btn.disabled = false;             // deleteWorkflow's failure-path restore
        btn.textContent = 'Delete';
        btn.click();                      // a failed delete must re-arm cleanly
        await tick();
        console.assert(btn.classList.contains('armed') && btn.textContent === 'Confirm delete', 'armedDelete: re-arms after a failed delete');
        btn.remove();
        console.log('OK: bindArmedDelete');
    }

    // MARK: sanity — the composer
    const IDEA_PATH = '/sanity/idea-proj';
    const IDEA_PATH2 = IDEA_PATH + '-2';
    const IDEA_WORKFLOWS = [{ id: 'wf-1', name: 'Nightly guard' }];

    function checkIdeaRowMarkup() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        ideaWorkflows.set(IDEA_PATH, [
            { id: 'wf-1', name: 'Nightly <guard>', desc: 'Scans "logs" at 02:00' },
            { id: 'wf-2', name: 'Plain' },
            { id: 'we"ird', name: 'Quote id' }
        ]);
        ideaDrafts.set(IDEA_PATH, { text: '<img src=x onerror=alert(1)>', workflowId: 'wf-1' });
        host.innerHTML = ideaCaptureRowHtml(IDEA_PATH);
        const cap = host.querySelector('.idea-capture');
        const item = id => host.querySelector(`.idea-picker-item[data-workflow-id="${id}"]`);
        console.assert(cap.classList.contains('open'), 'ideaRow: draft seeds the open state');
        console.assert(!host.querySelector('.idea-text img'), 'ideaRow: raw text must be escaped');
        console.assert(host.querySelector('.idea-text').value.includes('<img'), 'ideaRow: escaped draft still readable');
        console.assert(host.querySelector('.idea-picker').dataset.value === 'wf-1', 'ideaRow: draft seeds the picker value');
        console.assert(!host.querySelector('.idea-submit-btn').disabled, 'ideaRow: draft with text + choice renders an open gate');
        console.assert(item('wf-1').querySelector('.idea-picker-name').textContent === '[wf-1] Nightly <guard>', 'ideaRow: row one reads [id] then name');
        console.assert(item('wf-1').getAttribute('aria-selected') === 'true', 'ideaRow: draft seeds aria-selected');
        console.assert(item('wf-1').querySelector('.idea-picker-desc').textContent === 'Scans "logs" at 02:00', 'ideaRow: desc rides the second row, escaped');
        console.assert(!item('wf-2').querySelector('.idea-picker-desc'), 'ideaRow: no desc — no second row');
        console.assert(host.querySelector('[data-workflow-id="we\\"ird"]'), 'ideaRow: quote in an id stays one attribute');
        console.assert(host.querySelector('.idea-picker-menu')?.closest('.idea-picker') === host.querySelector('.idea-picker'), 'ideaRow: the list lives inside the picker — the Esc/outside-close selectors depend on it');
        toggleIdeaPicker(host.querySelector('.idea-picker'));
        console.assert(host.querySelector('.idea-picker').classList.contains('open'), 'ideaRow: trigger opens the menu');
        pickIdeaWorkflow(item('wf-1'));
        console.assert(!host.querySelector('.idea-picker').classList.contains('open'), 'ideaRow: pick closes the menu');
        console.assert(host.querySelector('.idea-picker-label').textContent === '[wf-1] Nightly <guard>', 'ideaRow: trigger carries [id] name');
        ideaDrafts.delete(IDEA_PATH);
        host.innerHTML = ideaCaptureRowHtml(IDEA_PATH);
        console.assert(host.querySelector('.idea-submit-btn').disabled, 'ideaRow: no draft renders a closed gate');
        host.querySelector('.idea-text').value = 'dark mode?';
        commitIdeaDraft(host.querySelector('.idea-text'));
        console.assert(ideaDrafts.get(IDEA_PATH)?.text === 'dark mode?', 'ideaRow: text alone IS a draft — the napkin is the state, the gate is not');
        console.assert(host.querySelector('.idea-submit-btn').disabled, 'ideaRow: live gate stays closed without a choice');
        host.innerHTML = ideaCaptureRowHtml(IDEA_PATH);
        console.assert(host.querySelector('.idea-text').value === 'dark mode?', 'ideaRow: un-chosen text survives a re-render');
        console.assert(host.querySelector('.idea-submit-btn').disabled, 'ideaRow: text without a choice keeps the gate closed after a re-render');
        host.querySelector('.idea-text').value = 'dark mode?';
        pickIdeaWorkflow(item('wf-1'));
        console.assert(!host.querySelector('.idea-submit-btn').disabled, 'ideaRow: text + workflow open the gate');
        console.assert(ideaDrafts.get(IDEA_PATH)?.text === 'dark mode?' && ideaDrafts.get(IDEA_PATH)?.workflowId === 'wf-1', 'ideaRow: pick persists text + choice into the draft');
        ideaWorkflows.set(IDEA_PATH, []);
        host.innerHTML = ideaCaptureRowHtml(IDEA_PATH);
        console.assert(host.querySelector('.idea-no-workflows'), 'ideaRow: no-workflows state is a note, not a dead picker');
        host.remove();
        ideaDrafts.delete(IDEA_PATH);
        ideaWorkflows.delete(IDEA_PATH);
        console.log('OK: checkIdeaRowMarkup');
    }

    /** @param {(host: HTMLElement) => void | Promise<void>} fn */
    async function withIdeaHost(fn) {
        const host = document.createElement('div');
        document.body.appendChild(host);
        try { await fn(host); } finally {
            host.remove();
            ideaDrafts.delete(IDEA_PATH);
            ideaDrafts.delete(IDEA_PATH2);
            ideaWorkflows.delete(IDEA_PATH);
            ideaSizes.delete(IDEA_PATH);
            ideaSizes.delete(IDEA_PATH2);
        }
    }

    /** @param {[string, IdeaDraft][]} entries @param {HTMLElement} host */
    function renderIdeaRows(entries, host) {
        entries.forEach(([path, draft]) => { ideaDrafts.set(path, draft); });
        replaceTree(entries.map(([path]) => ideaCaptureRowHtml(path)).join(''), host);
    }

    /** @param {{ ok: boolean, json: () => Promise<object> }} response */
    function stubFetch(response) {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ (() => Promise.resolve(response)));
    }

    /** @param {Error} error */
    function stubFetchReject(error) {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ (() => Promise.reject(error)));
    }

    async function checkIdeaSubmitTransitions() {
        const realFetch = window.fetch;
        try {
            await withIdeaHost(async host => {
                ideaWorkflows.set(IDEA_PATH, IDEA_WORKFLOWS);
                window.fetch = stubFetch({ ok: true, json: () => Promise.resolve({}) });
                renderIdeaRows([[IDEA_PATH, { text: 'ship it', workflowId: 'wf-1' }]], host);
                await submitIdea(host.querySelector('.idea-submit-btn'));
                console.assert(ideaStateOf(IDEA_PATH) === 'none' && host.querySelector('.idea-text').value === '',
                    'ideaClear: a queued idea closes the composer — back to none');
                window.fetch = stubFetchReject(new Error('network down'));
                renderIdeaRows([[IDEA_PATH, { text: 'keep me', workflowId: 'wf-1' }]], host);
                await submitIdea(host.querySelector('.idea-submit-btn'));
                console.assert(ideaStateOf(IDEA_PATH) === 'editing' && host.querySelector('.idea-text').value === 'keep me',
                    'ideaClear: a failed POST keeps the draft and the text');
                console.assert(!host.querySelector('.idea-error').hidden, 'ideaClear: a failed POST shows its reason');
            });
        } finally {
            window.fetch = realFetch;
        }
        console.log('OK: checkIdeaSubmitTransitions');
    }

    // MARK: sanity — saved face
    const SAVED_FACE = ['background-color', 'border-top-color'];
    const SAVED_NOTE_MIN_CONTRAST_AA = 4.5;
    const SAVED_PROBE_ID = 'saved-face-probe';
    const SAVED_ROOM_NODE_COUNT = 4;
    const SRGB_LINEAR_THRESHOLD = 0.03928;
    const SRGB_LINEAR_DIVISOR = 12.92;
    const SRGB_GAMMA_OFFSET = 0.055;
    const SRGB_GAMMA_DIVISOR = 1.055;
    const SRGB_GAMMA_EXPONENT = 2.4;
    const LUMINANCE_WEIGHTS = [0.2126, 0.7152, 0.0722];
    const RGB_CHANNEL_MAX = 255;
    const WCAG_CONTRAST_OFFSET = 0.05;
    const OPAQUE_RGB_PATTERN = /^rgb\(\s*(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)\s*\)$/;

    /** @param {Element} node @param {string[]} props @returns {Readings} */
    function faceOf(node, props) {
        const cs = getComputedStyle(node);
        return Object.fromEntries(props.map(prop => [prop, cs.getPropertyValue(prop)]));
    }

    /** @template T @param {HTMLElement} host @param {() => T} read @returns {T} */
    function withFrozenFace(host, read) {
        const ownId = host.id;
        host.id = SAVED_PROBE_ID;
        const style = document.createElement('style');
        style.textContent = `#${SAVED_PROBE_ID}, #${SAVED_PROBE_ID} * { transition: none !important; animation: none !important; }`;
        document.head.appendChild(style);
        try { return read(); } finally { style.remove(); host.id = ownId; }
    }
    // TODO(harness): freezeMotion is already sanity.js's own instrument — a second page needing a frozen read promotes this helper into the kit (typed sheet, so that is a SanityGlobal + SanityKit typedef edit in one commit).

    /** @param {HTMLElement} cap @param {HTMLTextAreaElement} text @param {HTMLElement} note */
    function assertSavedWorn(cap, text, note) {
        console.assert(cap.classList.contains('saved'), 'saved face: the cap wears saved — the note and the pop hang off it');
        console.assert(text.classList.contains('saved'), 'saved face: the FIELD wears saved — the receipt is the kit state, never a page skin');
        console.assert(getComputedStyle(note).display !== 'none', 'saved face: ✓ Queued is on the field inside the window');
    }

    /** @param {HTMLElement} host @param {HTMLTextAreaElement} text @returns {{ worn: Readings, focused: Readings }} */
    function facesAcrossFocus(host, text) {
        return withFrozenFace(host, () => {
            const worn = faceOf(text, SAVED_FACE);
            text.focus({ preventScroll: true });
            assertContract(document.activeElement === text, 'saved face: focus proof requires a focused field');
            const focused = faceOf(text, [...SAVED_FACE, 'box-shadow']);
            text.blur();
            return { worn, focused };
        });
    }

    /** @param {HTMLElement} host @param {HTMLTextAreaElement} text */
    function assertFocusWins(host, text) {
        const { worn, focused } = facesAcrossFocus(host, text);
        console.assert(focused['box-shadow'] !== 'none', `saved face: a focused saved field keeps its 3px halo — the receipt never eats the focus ring — read '${focused['box-shadow']}'`);
        console.assert(focused['background-color'] !== worn['background-color'], `saved face: focus yields the wash — read '${focused['background-color']}', the receipt wore '${worn['background-color']}'`);
    }

    /** @param {HTMLElement} cap @param {HTMLTextAreaElement} text */
    function assertSeatIsTheKit(cap, text) {
        const faces = sanityKit.roomProbe(SAVED_FACE, host => {
            host.append(cap);
            return [text, bareKitIn(host, 'field saved'), bareKitIn(host, 'field'), bareKitIn(host, 'field-capsule saved')];
        });
        for (const room of sanityKit.ROOMS) assertSavedRoom(faces[room], room);
    }

    /** @param {Readings} a @param {Readings} b @returns {boolean} */
    function sameSavedFace(a, b) { return SAVED_FACE.every(prop => a[prop] === b[prop]); }

    /** @param {RoomFace} face @param {Room} room */
    function assertSavedRoom(face, room) {
        assertContract(face.nodes.length === SAVED_ROOM_NODE_COUNT, `saved face rooms: expected ${SAVED_ROOM_NODE_COUNT} probed nodes in the ${room} room — read ${face.nodes.length}`);
        const [seat, saved, rest, capsule] = face.nodes;
        console.assert(sameSavedFace(seat, saved),
            `saved face rooms: the seat is the kit's own saved face in the ${room} room — read ${seat['background-color']} / ${seat['border-top-color']} against ${saved['background-color']} / ${saved['border-top-color']}`);
        console.assert(SAVED_FACE.every(prop => saved[prop] !== rest[prop]),
            `saved face rooms: the saved state is a real state in the ${room} room — it differs from rest on the wash AND the hairline`);
        console.assert(sameSavedFace(capsule, saved),
            `saved face rooms: the capsule wears the field's saved face in the ${room} room — one grammar, two surfaces`);
    }

    /** @param {number} channel @returns {number} */
    function channelLuminance(channel) {
        assertContract(channel >= 0 && channel <= 1, `saved face: normalized channel out of [0, 1] — read ${channel}`);
        return channel <= SRGB_LINEAR_THRESHOLD ? channel / SRGB_LINEAR_DIVISOR : ((channel + SRGB_GAMMA_OFFSET) / SRGB_GAMMA_DIVISOR) ** SRGB_GAMMA_EXPONENT;
    }

    /** @param {string} color @returns {number} */
    function luminanceOf(color) {
        const m = OPAQUE_RGB_PATTERN.exec(color);
        assertContract(m !== null, `saved face: '${color}' is no opaque rgb() reading — AA contrast needs opaque channels`);
        return LUMINANCE_WEIGHTS.reduce((sum, weight, i) => sum + weight * channelLuminance(Number(m[i + 1]) / RGB_CHANNEL_MAX), 0);
    }

    /** @param {string} ink @param {string} ground @returns {number} */
    function contrastOf(ink, ground) {
        const [hi, lo] = [luminanceOf(ink), luminanceOf(ground)].sort((a, b) => b - a);
        return (hi + WCAG_CONTRAST_OFFSET) / (lo + WCAG_CONTRAST_OFFSET);
    }

    /** @param {HTMLElement} note @param {HTMLElement} ground */
    function assertSavedNoteInk(note, ground) {
        const ratio = contrastOf(getComputedStyle(note).color, getComputedStyle(ground).backgroundColor);
        console.assert(ratio >= SAVED_NOTE_MIN_CONTRAST_AA, `saved face: ✓ Queued clears AA ${SAVED_NOTE_MIN_CONTRAST_AA}:1 at 11px in the page's room — read ${ratio.toFixed(2)}:1`);
    }

    /** @param {HTMLElement} host @returns {Promise<{ cap: HTMLElement, text: HTMLTextAreaElement, note: HTMLElement }>} */
    async function submitSavedReceipt(host) {
        ideaWorkflows.set(IDEA_PATH, IDEA_WORKFLOWS);
        renderIdeaRows([[IDEA_PATH, { text: 'ship it', workflowId: 'wf-1' }]], host);
        const cap = sanityKit.mustFind(host, '.idea-capture', 'saved face');
        await submitIdea(ideaSubmitBtnOf(cap));
        return { cap, text: ideaTextArea(cap), note: sanityKit.mustFind(cap, '.idea-saved-note', 'saved face') };
    }

    /** @param {HTMLElement} host */
    async function proveSavedFaceIn(host) {
        const { cap, text, note } = await submitSavedReceipt(host);
        assertSavedWorn(cap, text, note);
        host.classList.add(CELL_CLASS);
        assertSavedNoteInk(note, host);
        assertFocusWins(host, text);
        assertSeatIsTheKit(cap, text);
    }

    async function checkIdeaSavedFace() {
        const realFetch = window.fetch;
        try {
            window.fetch = stubFetch({ ok: true, json: () => Promise.resolve({}) });
            await withIdeaHost(proveSavedFaceIn);
        } finally { window.fetch = realFetch; }
        console.log(`OK: saved face rooms (${sanityKit.ROOMS.join(' · ')} — the kit's saved face in both, the capsule beside it)`);
        console.log('OK: checkIdeaSavedFace');
    }

    async function checkIdeaDiscardTransitions() {
        await withIdeaHost(host => {
            ideaWorkflows.set(IDEA_PATH, IDEA_WORKFLOWS);
            renderIdeaRows([[IDEA_PATH, { text: 'throw it away', workflowId: 'wf-1' }]], host);
            host.querySelector('.idea-text').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            console.assert(ideaStateOf(IDEA_PATH) === 'none' && host.querySelector('.idea-text').value === '',
                'ideaClear: Escape throws the napkin away — back to none');
            console.assert(host.querySelector('.idea-picker').dataset.value === '' && !host.querySelector('.idea-capture.open'),
                'ideaClear: Escape resets the picker and closes the face');
            renderIdeaRows([[IDEA_PATH, { text: '', workflowId: '' }]], host);
            host.querySelector('.idea-text').focus();
            host.querySelector('.idea-text').blur();
            console.assert(ideaStateOf(IDEA_PATH) === 'none' && !host.querySelector('.idea-capture.open'),
                'ideaClear: blur while still empty closes the composer — nothing to lose');
        });
        console.log('OK: checkIdeaDiscardTransitions');
    }

    /** @param {string[]} expanded @param {(host: HTMLElement) => void | Promise<void>} fn */
    async function withTreeState(expanded, fn) {
        const host = document.body.appendChild(document.createElement('div'));
        /** @type {[object, Set<string>, Set<string>]} */
        const saved = [instanceParentMap, globalSharePaths, expandedInstances];
        [instanceParentMap, globalSharePaths, expandedInstances] = [{}, new Set(), new Set(expanded)];
        try { await fn(host); } finally {
            [instanceParentMap, globalSharePaths, expandedInstances] = saved;
            host.remove();
        }
    }

    // MARK: sanity — expanded cells
    async function checkExpandedCellsSurviveRender() {
        await withTreeState(['/open/p'], host => {
            const tree = buildTreeFromPaths([{ path: '/open/p' }, { path: '/shut/p' }]);
            console.assert(tree.instances[0].expanded === true && tree.instances[1].expanded === false,
                'expandedCells: buildTreeFromPaths reads the in-memory Set');
            replaceTree(renderTreeHtml(tree), host);
            const open = host.querySelector('.instance-node[data-path="/open/p"]');
            const shut = host.querySelector('.instance-node[data-path="/shut/p"]');
            console.assert(open.classList.contains('expanded') && open.getAttribute('aria-expanded') === 'true',
                'expandedCells: an open cell re-renders open — class and aria both');
            console.assert(!shut.classList.contains('expanded') && shut.getAttribute('aria-expanded') === 'false',
                'expandedCells: a closed cell stays closed');
        });
        console.log('OK: checkExpandedCellsSurviveRender');
    }

    async function checkIdeaDraftPersistence() {
        await withIdeaHost(host => {
            ideaWorkflows.set(IDEA_PATH, IDEA_WORKFLOWS);
            renderIdeaRows([[IDEA_PATH, { text: 'dark mode?', workflowId: '' }]], host);
            console.assert(host.querySelector('.idea-capture.open') && host.querySelector('.idea-text').value === 'dark mode?',
                'ideaDraft: a text-only draft survives the rebuild — open face and all');
            console.assert(host.querySelector('.idea-submit-btn').disabled, 'ideaDraft: text without a choice keeps the gate closed');
            renderIdeaRows([[IDEA_PATH, { text: 'dark mode?', workflowId: 'wf-1' }]], host);
            console.assert(host.querySelector('.idea-picker').dataset.value === 'wf-1' && !host.querySelector('.idea-submit-btn').disabled,
                'ideaDraft: the choice reseeds and re-arms the gate');
            renderIdeaRows([[IDEA_PATH, { text: 'a', workflowId: '' }], [IDEA_PATH2, { text: 'b', workflowId: '' }]], host);
            console.assert(host.querySelectorAll('.idea-capture.open').length === 2, 'ideaDraft: two cells edit at once — the map is keyed by path');
            console.assert(ideaStateOf(IDEA_PATH) === 'editing' && ideaStateOf('/nope') === 'none',
                'ideaDraft: presence is the whole state — none | editing');
        });
        console.log('OK: checkIdeaDraftPersistence');
    }

    async function checkIdeaSeatRestore() {
        await withIdeaHost(host => {
            ideaWorkflows.set(IDEA_PATH, IDEA_WORKFLOWS);
            renderIdeaRows([[IDEA_PATH, { text: 'caret stays', workflowId: '' }]], host);
            host.querySelector('.idea-text').focus();
            host.querySelector('.idea-text').setSelectionRange(2, 5);
            toggleIdeaPicker(host.querySelector('.idea-picker'));
            replaceTree(ideaCaptureRowHtml(IDEA_PATH), host);
            const after = host.querySelector('.idea-text');
            console.assert(document.activeElement === after, 'ideaSeat: the rebuild hands focus back to the same composer');
            console.assert(after.selectionStart === 2 && after.selectionEnd === 5, 'ideaSeat: the caret lands where it was');
            console.assert(host.querySelector('.idea-picker.open'), 'ideaSeat: an open picker survives the rebuild');
            console.assert(host.querySelector('.idea-capture.restored'), 'ideaSeat: a restored open paints with no replay');
            after.blur();
            replaceTree(ideaCaptureRowHtml(IDEA_PATH), host);
            console.assert(document.activeElement !== host.querySelector('.idea-text'), 'ideaSeat: nothing focused in the cell — no focus is stolen');
        });
        console.log('OK: checkIdeaSeatRestore');
    }

    // MARK: sanity — the drag
    async function checkIdeaDragHeight() {
        await withIdeaHost(host => {
            ideaWorkflows.set(IDEA_PATH, IDEA_WORKFLOWS);
            renderIdeaRows([[IDEA_PATH, { text: 'a long idea', workflowId: '' }]], host);
            const text = host.querySelector('.idea-text');
            console.assert(getComputedStyle(text).resize === 'vertical',
                'ideaDrag: the open composer wears graph.html\'s resize policy — the corner is draggable');
            text.style.height = '180px';
            rememberIdeaHeight(text);
            replaceTree(ideaCaptureRowHtml(IDEA_PATH), host);
            console.assert(host.querySelector('.idea-text').style.height === '180px',
                'ideaDrag: a dragged height survives the rebuild — the field the user stretched stays stretched');
            host.querySelector('.idea-text').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            console.assert(host.querySelector('.idea-text').style.height === '',
                'ideaDrag: Escape throws the height away with the napkin — the next idea starts at the composer\'s size');
            replaceTree(ideaCaptureRowHtml(IDEA_PATH), host);
            const closed = host.querySelector('.idea-text');
            console.assert(closed.style.height === '' && getComputedStyle(closed).resize === 'none',
                'ideaDrag: the closed napkin keeps its 36px strip and grows no corner grip');
        });
        console.log('OK: checkIdeaDragHeight');
    }

    // MARK: sanity — the wheel rule (field.css: an unfocused field is not a scroll container)
    const WHEEL_DRAFT_LINES = 12;
    const WHEEL_PAGE_OVERFLOW_PX = 2000;
    const WHEEL_PAGE_STEP_PX = 240;
    const WHEEL_FIELD_STEP_PX = 60;
    const WHEEL_DRAFT = Array.from({ length: WHEEL_DRAFT_LINES }, (_, i) => `line ${i + 1} of a long raw idea`).join('\n');

    /** @typedef {{ pose: 'the closed napkin', open: false } | { pose: 'the open composer', open: true }} WheelPose */

    /** @type {WheelPose[]} */
    const WHEEL_POSES = [
        { pose: 'the closed napkin', open: false },
        { pose: 'the open composer', open: true },
    ];

    /** @param {string} suite */
    function assertSuiteJudgesBothPoses(suite) {
        assertContract(WHEEL_POSES.some(seat => seat.open) && WHEEL_POSES.some(seat => !seat.open),
            `${suite}: the suite judges both poses — a one-pose proof proves nothing`);
    }

    /** @param {() => void | Promise<void>} fn */
    async function withScrollablePage(fn) {
        const spacer = document.createElement('div');
        spacer.style.height = `${WHEEL_PAGE_OVERFLOW_PX}px`;
        document.body.appendChild(spacer);
        assertContract(document.documentElement.scrollHeight > window.innerHeight,
            'idea wheel: the spacer must overflow the page — a one-viewport page proves nothing about the wheel');
        window.scrollTo(0, 0);
        try { await fn(); } finally { spacer.remove(); window.scrollTo(0, 0); }
    }

    /** @param {HTMLTextAreaElement} text @param {string} pose */
    function assertUnfocusedFieldIsNotAContainer(text, pose) {
        assertContract(document.activeElement !== text,
            `idea wheel: the page leg judges an unfocused field (${pose}) — focus is the only door`);
        console.assert(text.scrollHeight > text.clientHeight,
            `idea wheel: the unfocused field carries a draft that overflows (${pose}) — read ${text.scrollHeight} vs ${text.clientHeight}`);
        console.assert(getComputedStyle(text).overflow === 'hidden',
            `idea wheel: an unfocused field is not a scroll container — the wheel belongs to the page (${pose}) — read '${getComputedStyle(text).overflow}'`);
    }

    /** @param {HTMLTextAreaElement} text @param {string} pose */
    function assertPageScrollsUnderUnfocusedField(text, pose) {
        window.scrollTo(0, 0);
        window.scrollBy(0, WHEEL_PAGE_STEP_PX);
        console.assert(window.scrollY === WHEEL_PAGE_STEP_PX,
            `idea wheel: the page really moved under the unfocused field (${pose}) — read ${window.scrollY}`);
        console.assert(text.scrollTop === 0,
            `idea wheel: the unfocused field did not move with the page (${pose}) — read ${text.scrollTop}`);
    }

    /** @param {HTMLTextAreaElement} text @param {string} pose */
    function assertFocusedFieldClaims(text, pose) {
        const face = getComputedStyle(text);
        console.assert(face.overflow !== 'hidden',
            `idea wheel: a focused field with its own overflow claims the wheel (${pose}) — read '${face.overflow}'`);
        console.assert(text.scrollHeight > text.clientHeight,
            `idea wheel: the focused leg needs a draft that overflows (${pose}) — read ${text.scrollHeight} vs ${text.clientHeight}`);
        console.assert(face.overscrollBehavior === 'auto',
            `idea wheel: at its scroll end the wheel returns to the page — never overscroll-behavior: contain (${pose}) — read '${face.overscrollBehavior}'`);
    }

    /** @param {HTMLTextAreaElement} text @param {string} pose @param {number} pageY */
    function assertFieldScrollsWhilePageHolds(text, pose, pageY) {
        text.scrollTop = WHEEL_FIELD_STEP_PX;
        console.assert(text.scrollTop === WHEEL_FIELD_STEP_PX,
            `idea wheel: the focused field scrolled (${pose}) — read ${text.scrollTop}`);
        console.assert(window.scrollY === pageY,
            `idea wheel: the page held still while the field scrolled (${pose}) — read ${window.scrollY}`);
    }

    /** @param {HTMLTextAreaElement} text @param {string} pose */
    function assertWheelStaysInField(text, pose) {
        const pageY = window.scrollY;
        text.focus({ preventScroll: true });
        assertContract(document.activeElement === text,
            `idea wheel: the field leg judges a focused field (${pose}) — focus is the only door`);
        assertFocusedFieldClaims(text, pose);
        assertFieldScrollsWhilePageHolds(text, pose, pageY);
        text.blur();
    }

    /** @param {HTMLElement} host @param {WheelPose} seat @param {string} draft */
    function renderThePose(host, seat, draft) {
        if (seat.open) renderIdeaRows([[IDEA_PATH, { text: draft, workflowId: NO_WORKFLOW_ID }]], host);
        else {
            ideaDrafts.delete(IDEA_PATH);
            replaceTree(ideaCaptureRowHtml(IDEA_PATH), host);
        }
    }

    /** @param {HTMLElement} host @param {WheelPose} seat @returns {HTMLTextAreaElement} */
    function renderIdeaWheelPose(host, seat) {
        renderThePose(host, seat, WHEEL_DRAFT);
        const text = host.querySelector('.idea-text');
        assertContract(text instanceof HTMLTextAreaElement,
            'idea wheel: the rendered row always carries its textarea — a pose with no surface proves nothing');
        if (!seat.open) text.value = WHEEL_DRAFT;
        assertContract(Boolean(host.querySelector('.idea-capture.open')) === seat.open,
            `idea wheel: the pose rendered as asked (${seat.pose}) — a closed render under an open name lies`);
        return text;
    }

    /** @param {HTMLElement} host */
    function walkThePoses(host) {
        for (const seat of WHEEL_POSES) {
            const text = renderIdeaWheelPose(host, seat);
            assertUnfocusedFieldIsNotAContainer(text, seat.pose);
            assertPageScrollsUnderUnfocusedField(text, seat.pose);
            assertWheelStaysInField(text, seat.pose);
        }
    }

    async function checkIdeaWheelRule() {
        assertSuiteJudgesBothPoses('idea wheel');
        await withIdeaHost(host => {
            ideaWorkflows.set(IDEA_PATH, IDEA_WORKFLOWS);
            return withScrollablePage(() => walkThePoses(host));
        });
        console.assert(window.scrollY === 0, 'idea wheel: no residue — the spacer is gone and the page is back at rest');
        console.log('OK: checkIdeaWheelRule');
    }

    // MARK: sanity — the five-line composer (rows under height:auto; a hand drag beats it; the strip stays one line)
    const COMPOSER_SIX_LINE_DRAFT = Array.from({ length: 6 }, (_, i) => `line ${i + 1} of a six-line idea`).join('\n');
    const COMPOSER_SHORT_DRAG_PX = 80;
    const COMPOSER_UNDER_STRIP_DRAG_PX = 10;
    const COMPOSER_ROUNDING_TOLERANCE_PX = 1;

    // TODO(harness): a second page needing a line ruler promotes the three readers below into sanity.js (a typed sheet — a SanityGlobal typedef edit in one commit)
    /** @param {HTMLTextAreaElement} text @returns {number} */
    function lineHeightOf(text) { return Number.parseFloat(getComputedStyle(text).lineHeight); }

    /** @param {HTMLTextAreaElement} text @returns {number} */
    function stripFloorOf(text) { return Number.parseFloat(getComputedStyle(text).minHeight); }

    /** @param {HTMLTextAreaElement} text @returns {number} */
    function contentHeightOf(text) {
        const cs = getComputedStyle(text);
        return text.clientHeight - Number.parseFloat(cs.paddingTop) - Number.parseFloat(cs.paddingBottom);
    }

    /** @param {HTMLTextAreaElement} text @returns {number} */
    function linesOf(text) {
        const ruler = lineHeightOf(text);
        assertContract(ruler > 0, `five lines: the ruler is a computed line-height in px — read '${getComputedStyle(text).lineHeight}'`);
        return contentHeightOf(text) / ruler;
    }

    /** @param {HTMLElement} host @returns {HTMLTextAreaElement} */
    function composerTextOf(host) {
        const text = host.querySelector('.idea-text');
        assertContract(text instanceof HTMLTextAreaElement, 'five lines: the row carries its textarea — a pose with no surface proves nothing');
        return text;
    }

    /** @param {HTMLTextAreaElement} text @param {string} claim */
    function assertFiveLines(text, claim) {
        const height = contentHeightOf(text), ruler = lineHeightOf(text);
        const gap = Math.abs(height - IDEA_COMPOSER_ROWS * ruler);
        console.assert(gap <= COMPOSER_ROUNDING_TOLERANCE_PX, `five lines: ${claim} — read ${height}px against ${IDEA_COMPOSER_ROWS} × ${ruler}px`);
        console.assert(text.style.height === '', `five lines: ${claim} with no inline height — the default is CSS (rows + height:auto), never a style the drag observer records`);
    }

    /** @param {HTMLTextAreaElement} text */
    function assertStripIsOneLine(text) {
        const lines = linesOf(text);
        console.assert(lines >= 1 && lines < 2, `five lines: the closed napkin is one line — ${text.rows} rows are inert under the fixed height; read ${lines.toFixed(2)} lines`);
        assertContract(text.scrollHeight > text.clientHeight, 'five lines: the closed pose carries a draft that overflows — a short draft proves nothing about clipping');
        console.assert(getComputedStyle(text).resize === 'none' && text.style.height === '', 'five lines: the closed napkin grows no corner grip and inherits no drag');
    }

    /** @param {HTMLTextAreaElement} text */
    function assertDragFloorsAtOneLine(text) {
        assertContract(COMPOSER_UNDER_STRIP_DRAG_PX < stripFloorOf(text), `five lines: the under-drag sits under the strip's floor — read a ${stripFloorOf(text)}px floor`);
        text.style.height = `${COMPOSER_UNDER_STRIP_DRAG_PX}px`;
        const lines = linesOf(text);
        console.assert(lines >= 1 && lines < 2, `five lines: the corner cannot drag the sheet under one line — read ${lines.toFixed(2)} lines`);
        text.style.height = '';
    }

    /** @param {HTMLElement} host @param {HTMLTextAreaElement} text */
    function assertDragBeatsDefault(host, text) {
        assertContract(COMPOSER_SHORT_DRAG_PX > stripFloorOf(text), `five lines: the short drag sits above the strip's floor — a floored drag is the floor, not the drag; read a ${stripFloorOf(text)}px floor`);
        text.style.height = `${COMPOSER_SHORT_DRAG_PX}px`;
        rememberIdeaHeight(text);
        replaceTree(ideaCaptureRowHtml(IDEA_PATH), host);
        const after = composerTextOf(host), lines = linesOf(after);
        console.assert(lines >= 1 && lines < IDEA_COMPOSER_ROWS && after.style.height === `${COMPOSER_SHORT_DRAG_PX}px`,
            `five lines: a hand-dragged height beats the default across the rebuild — read ${lines.toFixed(2)} lines, inline '${after.style.height}'`);
    }

    /** @param {HTMLTextAreaElement} text */
    function assertEscapeBeatsDrag(text) {
        text.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        console.assert(text.style.height === '' && !ideaSizes.has(IDEA_PATH), 'five lines: Escape throws the drag away with the napkin');
        text.focus();
        assertFiveLines(text, 'the re-opened composer is back at the default');
        text.blur();
    }

    /** @param {HTMLElement} host @param {HTMLTextAreaElement} text */
    function assertOpenComposer(host, text) {
        assertContract(text.value === '', 'five lines: the open pose is judged on the EMPTY sheet — the claim is the default, not a draft');
        assertContract(getComputedStyle(text).resize === 'vertical', "five lines: the open pose rendered open — the corner grip is the pose's mark");
        assertFiveLines(text, 'the empty sheet is five lines');
        assertDragFloorsAtOneLine(text);
        text.value = COMPOSER_SIX_LINE_DRAFT;
        console.assert(text.scrollHeight > text.clientHeight, 'five lines: five lines is the cap, not "at least" — a six-line draft scrolls inside the box');
        assertDragBeatsDefault(host, text);
        assertEscapeBeatsDrag(composerTextOf(host));
    }

    /** @param {HTMLElement} host @param {WheelPose} seat */
    function walkComposerPose(host, seat) {
        renderThePose(host, seat, '');
        const text = composerTextOf(host);
        if (seat.open) { assertOpenComposer(host, text); return; }
        text.value = WHEEL_DRAFT;
        assertStripIsOneLine(text);
    }

    async function checkIdeaFiveLineComposer() {
        assertSuiteJudgesBothPoses('five lines');
        await withIdeaHost(host => {
            ideaWorkflows.set(IDEA_PATH, IDEA_WORKFLOWS);
            WHEEL_POSES.forEach(seat => walkComposerPose(host, seat));
        });
        console.log('OK: checkIdeaFiveLineComposer');
    }

    async function checkEngineToolbar() {
        const realFetch = window.fetch, realAlert = window.alert;
        let alerts = 0;
        window.alert = () => { alerts += 1; };
        try {
            window.fetch = () => Promise.reject(new Error('network down'));
            ideasEngineKnown = false;
            ideasEngineSeat.hidden = true;
            ideasEngineBtn.disabled = false;
            await toggleIdeasEngine();
            console.assert(ideasEngineSeat.hidden && !ideasEngineKnown, 'engine: unknown no-ops — invisible, never POSTs');
            window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ paused: false }) });
            await refreshIdeasEngine();
            console.assert(!ideasEngineSeat.hidden && ideasEngineBtn.textContent === 'Ideas'
                && ideasEngineBtn.getAttribute('aria-pressed') === 'false', 'engine: running paints visible + labelled');
            console.assert(engineSeatWearsKit(), 'engine: the kit pill (32px, or the phone hit-area floor), one 14px bulb, one glyph set (pause · play · wait), one door — no page skin');
            window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ paused: true }) });
            await refreshIdeasEngine();
            console.assert(ideasEngineBtn.textContent === 'Ideas · paused'
                && ideasEngineBtn.getAttribute('aria-pressed') === 'true' && ideasEngineBtn.title.includes('Click to resume')
                && ideasEngineSeat.classList.contains('idea-lever--held'),
            'engine: paused swaps label + aria + the carrier through the one grammar');
            window.fetch = () => Promise.reject(new Error('network down'));
            await toggleIdeasEngine();
            console.assert(!ideasEngineBtn.disabled && alerts === 1, 'engine: a rejected POST re-enables + alerts');
        } finally {
            window.fetch = realFetch;
            window.alert = realAlert;
        }
        console.log('OK: checkEngineToolbar');
    }

    /** @param {CSSStyleDeclaration} face */
    function pillHeightOk(face) {
        console.assert(face.height.endsWith('px'), `pillHeightOk: computed height is a px reading — read '${face.height}'`);
        switch (sanityKit.mode()) {
            case 'phone': return parseFloat(face.height) >= KIT_PILL_PHONE_FLOOR;
            case 'desktop': return face.height === KIT_PILL_HEIGHT;
        }
    }

    /** @returns {boolean} */
    function engineSeatWearsKit() {
        const face = getComputedStyle(ideasEngineSeat);
        const bulb = ideasEngineSeat.querySelector('.idea-lever-bulb');
        return pillHeightOk(face) && face.borderTopWidth === KIT_PILL_BORDER && face.borderRadius === KIT_PILL_RADIUS
            && ideasEngineSeat.querySelectorAll('.idea-lever-bulb').length === 1
            && ideasEngineSeat.querySelectorAll('.idea-lever-glyph').length === 3 // the kit's set: pause · play · wait (a finishing idea's clock)
            && ideasEngineSeat.querySelectorAll('.idea-lever-arrow').length === 1
            && bulb instanceof SVGSVGElement && getComputedStyle(bulb).width === KIT_BULB_WIDTH;
    }

    async function checkIdeasCellToggle() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const path = '/proj/x';
        host.innerHTML = getIdeasControlHtml({ fullPath: path, ideasPaused: false });
        const seat = host.querySelector('.idea-lever');
        const btn = host.querySelector('.idea-lever-btn');
        const door = host.querySelector('.idea-lever-arrow');
        console.assert(!!seat && !!btn && !!door, 'cell: the seat is ONE control — root, toggle half, door');
        console.assert(!host.querySelector('.ideas-control') && !host.querySelector('.ideas-toggle') && !host.querySelector('.ideas-queue-link'),
            'cell: no page wrapper, no page class — the fold left nothing behind');
        console.assert(seat.dataset.scope === 'project' && btn.dataset.instancePath === path
            && btn.getAttribute('aria-pressed') === 'false',
            'cell: the POST target rides as data, the state as aria-pressed');
        console.assert(door.getAttribute('href') === `/ideas.html?instance=${encodeURIComponent(path)}`,
            'cell: the door deep-links this project in the queue');
        console.assert(btn.textContent === 'Ideas' && !seat.classList.contains('idea-lever--held'), 'cell: rotating paints the plain label');
        const realFetch = window.fetch, realAlert = window.alert;
        let alerts = 0, posted = '';
        window.alert = () => { alerts += 1; };
        try {
            window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ paused: true }) });
            await refreshProjectIdeas(btn);
            console.assert(seat.classList.contains('idea-lever--held') && btn.getAttribute('aria-pressed') === 'true'
                && btn.textContent === 'Ideas · held' && btn.title.includes('held'),
                'cell: held paints the carrier + label + aria + title');
            window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ paused: false }) });
            await refreshProjectIdeas(btn);
            console.assert(!seat.classList.contains('idea-lever--held') && btn.textContent === 'Ideas', 'cell: resume paints back');
            window.fetch = (url) => { posted = url; return Promise.reject(new Error('network down')); };
            btn.disabled = false;
            await toggleProjectIdeas(btn);
            console.assert(posted.includes(`/api/instances/${encodeURIComponent(path)}/ideas/engine/pause`),
                `cell: an unheld project POSTs pause — got ${posted}`);
            console.assert(!btn.disabled && alerts === 1, 'cell: a rejected POST re-enables + alerts');
            btn.setAttribute('aria-pressed', 'true');
            await toggleProjectIdeas(btn);
            console.assert(posted.includes('/ideas/engine/resume'), 'cell: a held project POSTs resume');
        } finally {
            window.fetch = realFetch;
            window.alert = realAlert;
        }
        host.remove();
        console.log('OK: checkIdeasCellToggle');
    }

    function checkArrowIsolation() {
        const realFetch = window.fetch;
        const path = '/arrow/p';
        const before = expandedInstances.size;
        let posts = 0;
        personaCache[path] = 1;
        workflowCache[path] = 1;
        window.fetch = () => { posts += 1; return Promise.resolve({ ok: true, json: () => Promise.resolve({}) }); };
        const host = document.createElement('div');
        content.appendChild(host);
        const swallowClick = e => e.preventDefault();
        try {
            host.innerHTML = `<div class="instance-node" data-path="${path}"><div class="cell instance-row">${getIdeasControlHtml({ fullPath: path, ideasPaused: false })}</div></div>`;
            const door = host.querySelector('.idea-lever-arrow');
            const node = host.querySelector('.instance-node');
            if (!(door instanceof HTMLAnchorElement) || !(node instanceof HTMLElement)) throw new Error('checkArrowIsolation: the door or its row is missing');
            door.addEventListener('click', swallowClick);
            door.click();
            console.assert(!node.classList.contains('expanded') && expandedInstances.size === before, 'arrow: the door never expands the row it sits in');
            console.assert(posts === 0, 'arrow: the door never POSTs');
        } finally {
            delete personaCache[path];
            delete workflowCache[path];
            window.fetch = realFetch;
            host.remove();
        }
        console.log('OK: checkArrowIsolation');
    }

    // ── Sanity: search highlighting is escape-first — the text is user-typed and lands in innerHTML.
    function checkHighlightMatchEscapes() {
        const marked = highlightMatch('<b>pwned</b>', 'pwned');
        console.assert(marked === '&lt;b&gt;<mark>pwned</mark>&lt;/b&gt;',
            `highlightMatch: only the match may be markup, the surrounding text stays escaped — got ${marked}`);
        console.assert(highlightMatch('a & b < c', '') === 'a &amp; b &lt; c',
            'highlightMatch: no query returns the text escaped, never raw');
        console.assert(highlightMatch('no match here', 'zzz') === 'no match here',
            'highlightMatch: a miss returns the text unchanged (and escaped)');
        const host = document.createElement('div');
        document.body.appendChild(host);
        host.innerHTML = highlightMatch('<img src=x onerror=alert(1)>', 'alert');
        console.assert(!host.querySelector('img'), 'highlightMatch: an injected tag never becomes an element');
        const marks = host.querySelectorAll('mark');
        console.assert(marks.length === 1 && marks[0].textContent === 'alert',
            'highlightMatch: the matched run is the only element in the result');
        host.remove();
        console.log('OK: checkHighlightMatchEscapes');
    }

    // ── Sanity: data-path round-trips through esc in the attribute and CSS.escape in the
    // selector — HTML escaping is not CSS escaping, so a path with & or " must use both dialects.
    function checkPathSelectorEscapes() {
        const path = '/proj/we"ird&path';
        const host = document.createElement('div');
        content.appendChild(host);
        try {
            host.innerHTML = renderInstanceNode({
                fullPath: path, name: 'we"ird&path', depth: 0, rootPath: path, parentPath: null,
                expanded: false, state: null, configEnabled: null, processRunning: null,
                manualActive: 0, manualCompleted: 0, unreadNotifications: 0,
                graphMcpAuthMissing: 0, dbSizeBytes: 0, needsClean: false, ideasPaused: false,
                childCount: 0, personas: [], workflows: []
            });
            const node = host.querySelector('.instance-node');
            console.assert(node && node.dataset.path === path,
                'path: renderInstanceNode keeps a quote in the path inside data-path');
            const found = host.querySelector(`.instance-node[data-path="${CSS.escape(path)}"]`);
            console.assert(found === node,
                'path: the CSS.escape selector finds the node the escaped attribute produced');
        } finally {
            host.remove();
        }
        console.log('OK: checkPathSelectorEscapes');
    }

    // ── Sanity: lifecycle/clean buttons carry their target as data-* and are resolved by the
    // delegated content listener — no inline onclick means no JS-string breakout.
    async function checkDelegatedInstanceActions() {
        const path = "/proj/we\"ird'o";
        const realLifecycle = lifecycleAction, realClean = cleanOldLogs;
        let lifecycleArgs = null, cleanArgs = null;
        lifecycleAction = (action, enc) => { lifecycleArgs = [action, enc]; };
        cleanOldLogs = (enc, bytes) => { cleanArgs = [enc, bytes]; };
        const host = document.createElement('div');
        content.appendChild(host);
        try {
            host.innerHTML = renderActionStrip(true, false, path) + getCleanBtnHtml({ fullPath: path, needsClean: true }, 1234);
            console.assert(!host.innerHTML.includes('onclick'), 'actions: no inline handler carries a path');
            const btn = host.querySelector('.instance-action-btn[data-action]');
            console.assert(btn && btn.dataset.instancePath === path,
                'actions: the action and the raw path ride as data');
            if (btn) btn.click();
            console.assert(lifecycleArgs && lifecycleArgs[0] === 'disable' && lifecycleArgs[1] === encodeURIComponent(path),
                'actions: a tap reaches lifecycleAction with the action + encoded path');
            const clean = host.querySelector('.clean-btn');
            console.assert(clean && clean.dataset.instancePath === path && clean.dataset.bytes === '1234',
                'actions: the clean button carries the path + byte count as data');
            if (clean) clean.click();
            console.assert(cleanArgs && cleanArgs[0] === encodeURIComponent(path) && cleanArgs[1] === 1234,
                'actions: a tap reaches cleanOldLogs with the encoded path + bytes');
        } finally {
            lifecycleAction = realLifecycle;
            cleanOldLogs = realClean;
            host.remove();
        }
        console.log('OK: checkDelegatedInstanceActions');
    }

    // ── Sanity: round 1 of the button-kit seat flip is paint-only — every seat keeps its
    // identity hooks and gains the kit attributes; the legacy tone classes must vanish.
    function checkKitSeatMarkup() {
        const toneOf = html => {
            const m = html.match(/data-tone="([a-z]+)"/);
            if (!m) throw new Error(`checkKitSeatMarkup: a seat rendered without data-tone — ${html}`);
            return m[1];
        };
        const tones = [renderActionStrip(true, false, '/a'), renderActionStrip(false, true, '/a'), renderActionStrip(false, false, '/a')];
        console.assert(tones.every(h => h.includes('class="btn instance-action-btn"') && h.includes('data-size="sm"')) &&
            JSON.stringify(tones.map(toneOf)) === '["calm","warn","danger"]',
            'kit seats: Disable=calm, Stop=warn, Delete=danger — the reversibility ladder, sm density');
        const create = renderCreateGlobalCell();
        console.assert(create.includes('class="btn instance-action-btn" data-tone="accent" data-size="sm"') &&
            create.includes('createGlobalShare(this)'),
            'kit seats: the Create tile is the page\'s one raised accent; the inline onclick is behavior-frozen');
        cleaningPaths.add(encodeURIComponent('/b'));
        const busy = getCleanBtnHtml({ fullPath: '/b', needsClean: true }, 1234);
        console.assert(busy.includes('btn instance-action-btn clean-btn busy" data-tone="danger"') && busy.includes(' disabled') &&
            busy.includes('>Cleaning…<'),
            'kit seats: in-flight Clean renders disabled + .busy together (the kit contract: JS sets both)');
        cleaningPaths.delete(encodeURIComponent('/b'));
        const rest = [tones.join(''), create, getCleanBtnHtml({ fullPath: '/c', needsClean: true }, 5)].join('');
        console.assert(!/(instance-action-btn|btn) (warn|caution|danger)[" ]/.test(rest),
            'kit seats: the legacy tone classes are gone from every emitted markup path');
        console.log('OK: checkKitSeatMarkup');
    }

    // ── Sanity: the card chrome — both home seats wear .cell; geometry and state ink stay page-side.
    const CELL_CLASS = 'cell';
    const CELL_FACE = ['background-color', 'border-top-color', 'border-top-width', 'border-top-style', 'border-radius', 'box-shadow', 'transform'];
    /** the kit's room tokens, read with the face so a hover-only token still has to re-ink */
    const CELL_TOKENS = ['--cell-surface', '--cell-border', '--cell-shadow-rest', '--cell-shadow-lift'];
    /** what a light may answer — page ink is declared per seat, never demanded */
    const CELL_INK = ['background-color', 'border-top-color', 'box-shadow', ...CELL_TOKENS];
    const CELL_PROPS = [...CELL_FACE, ...CELL_TOKENS];
    const KIT_SHEET = 'cell.css';
    const PAGE_SHEET = 'styles.css';
    const INLINE_SHEET = '(inline)';
    const LIFT_SELECTOR = '.cell:hover';
    const STILL_POSE = '.cell--still:hover';
    const FLAT_POSE = '.cell--flat:hover';
    const STILL_POSES = [STILL_POSE, FLAT_POSE];
    /** @typedef {{ sel: string, html: () => string, ink: string[] }} CardSeat */
    /** @typedef {Record<string, string>} Readings */
    /** @typedef {{ canvas: string, nodes: Readings[] }} RoomFace */
    /** @typedef {{ light: RoomFace, dark: RoomFace }} RoomFaces */
    /** @typedef {'light' | 'dark'} Room */
    const CARD_SEATS = [
        { sel: '.instance-row', html: homeRowHtml, ink: [] },
        { sel: '.create-global-row', html: renderCreateGlobalCell, ink: ['background-color', 'border-top-style', 'border-top-color'] },
        { sel: TILE_SELECTOR, html: homeTileHtml, ink: ['background-color', 'box-shadow', '--cell-shadow-rest', '--cell-shadow-lift'] },
    ];
    const BARE_SEAT = CARD_SEATS[0];

    /** @returns {string} */
    function homeRowHtml() { return renderInstanceNode({ fullPath: '/cell/p', name: 'p' }); }

    /** @returns {string} */
    function homeTileHtml() { return tileHtml({ fullPath: '/cell/p', name: 'p', depth: 0, rootPath: '/cell/p' }); }

    /** @param {HTMLElement} node @returns {HTMLElement} */
    function stripDepthTint(node) { node.style.removeProperty('background-color'); return node; }

    /** @param {Element} seat @param {Element} kit @param {string[]} props @returns {string[]} */
    function faceDrift(seat, kit, props) {
        const mine = getComputedStyle(seat), want = getComputedStyle(kit);
        return props.filter(prop => mine.getPropertyValue(prop) !== want.getPropertyValue(prop));
    }

    /** @param {string} name @param {Element} seat @param {Element} kit */
    function assertCellFace(name, seat, kit) {
        console.assert(seat.isConnected && kit.isConnected, `cell: ${name} and its kit reference must be in the document — a detached node reads empty strings`);
        const drift = faceDrift(seat, kit, CELL_FACE);
        console.assert(drift.length === 0, `cell: ${name} is the bare kit — differs on ${drift.join(', ')}`);
    }

    /** @param {string} kitClass @returns {HTMLElement} */
    function bareKit(kitClass) {
        const kit = document.createElement('div');
        kit.className = kitClass;
        return kit;
    }

    /** @param {Element} seat @param {string} kitClass @returns {HTMLElement} */
    function bareKitBeside(seat, kitClass) {
        const kit = bareKit(kitClass);
        seat.after(kit);
        return kit;
    }

    /** @param {HTMLElement} host @param {string} kitClass @returns {HTMLElement} */
    function bareKitIn(host, kitClass) {
        const kit = bareKit(kitClass);
        host.append(kit);
        return kit;
    }

    /** @param {string} html @param {string} selector @param {string} what @returns {{ host: HTMLElement, node: HTMLElement }} */
    function renderedNode(html, selector, what) {
        const host = document.createElement('div');
        document.body.appendChild(host);
        host.innerHTML = html;
        const node = host.querySelector(selector);
        if (!(node instanceof HTMLElement)) throw new Error(`cell: no ${selector} in the rendered ${what} — the emitter drifted`);
        return { host, node };
    }

    function checkCellSeat() {
        const { host, node: row } = renderedNode(homeRowHtml(), '.instance-row', 'home node');
        stripDepthTint(row);
        console.assert(row.className === 'cell instance-row', 'cell: the home row wears the kit class first — geometry is the seat\'s');
        assertCellFace('the home row', row, bareKitBeside(row, CELL_CLASS));
        host.remove();
        assertOfferInk();
        console.log('OK: checkCellSeat');
    }

    function assertOfferInk() {
        const { host, node: offer } = renderedNode(renderCreateGlobalCell(), '.create-global-row', 'create-global offer');
        console.assert(offer.className === 'cell cell--still instance-row create-global-row', 'cell: the offer wears the kit class, then its pose, then geometry');
        const cs = getComputedStyle(offer), kit = getComputedStyle(bareKitBeside(offer, CELL_CLASS));
        console.assert(cs.borderTopStyle === 'dashed' && cs.backgroundColor !== kit.backgroundColor,
            'cell: the offer keeps its dashed hairline + amber wash — state ink stays page-side');
        console.assert(cs.transform === 'none' && cs.boxShadow === kit.boxShadow,
            'cell: the offer rests on the bare kit\'s shadow and rises on no hover — its pose is the kit\'s');
        host.remove();
    }

    // MARK: the card's rooms — one card, two lights; both seats prove the bare kit per room, minus the page ink they declare
    function checkCellRooms() {
        const faces = new Map(CARD_SEATS.map(seat => [seat, probeOf(seat)]));
        for (const [seat, face] of faces) assertSeatRooms(face, seat);
        assertRoomsAnswer(faces.get(BARE_SEAT));
        sanityKit.assertLightPinTwin(CELL_CLASS, CELL_PROPS, 'cell rooms');
        console.log(`OK: cell rooms (${sanityKit.ROOMS.join(' · ')} — ${CARD_SEATS.length} home seats · the bare kit in both)`);
    }

    /** @param {CardSeat} seat @returns {RoomFaces} */
    function probeOf(seat) {
        return sanityKit.roomProbe(CELL_PROPS, host => seatAndKit(host, seat));
    }

    /** @param {HTMLElement} host @param {CardSeat} seat @returns {Element[]} */
    function seatAndKit(host, seat) {
        host.innerHTML = seat.html();
        const node = sanityKit.mustFind(host, seat.sel, 'cell rooms');
        stripDepthTint(node);
        return [node, bareKitBeside(node, CELL_CLASS)];
    }

    /** @param {RoomFaces} face @param {CardSeat} seat */
    function assertSeatRooms(face, seat) {
        for (const room of sanityKit.ROOMS) {
            const [node, kit] = face[room].nodes;
            const answered = node !== undefined && kit !== undefined;
            console.assert(answered, `cell rooms: ${seat.sel} answered itself and the bare kit in the ${room} room`);
            if (!answered) continue;
            const drift = CELL_PROPS.filter(prop => !seat.ink.includes(prop) && node[prop] !== kit[prop]);
            console.assert(drift.length === 0, `cell rooms: ${seat.sel} is the bare kit in the ${room} room — differs on ${drift.join(', ')}`);
        }
    }

    /** @param {RoomFaces | undefined} face */
    function assertRoomsAnswer(face) {
        console.assert(face !== undefined, `cell rooms: the home row is a declared seat — ${BARE_SEAT.sel}`);
        if (face === undefined) return;
        sanityKit.assertRoomSplit(face, CELL_INK, 'cell rooms');
        sanityKit.assertCardReads(face, 'home row');
    }

    /** @returns {string[]} */
    function sheetOrder() {
        return [...document.styleSheets].map(sheet => {
            const node = sheet.ownerNode;
            return node instanceof HTMLLinkElement ? node.href.slice(node.href.lastIndexOf('/') + 1) : INLINE_SHEET;
        });
    }

    /** @param {string} file @param {string} what @returns {CSSRule[] | null} */
    function sheetRules(file, what) {
        const sheet = [...document.styleSheets].find(s => s.ownerNode instanceof HTMLLinkElement && s.ownerNode.href.endsWith(file));
        if (!sheet) throw new Error(`${what}: ${file} is not linked — the page lost a kit sheet`);
        try {
            return [...sheet.cssRules];
        } catch (error) {
            if (error instanceof DOMException) return null;
            throw error;
        }
    }

    /** @param {CSSRule[]} rules @returns {CSSRule[]} */
    function flatRules(rules) { return rules.flatMap(rule => rule instanceof CSSMediaRule ? [...rule.cssRules] : [rule]); }

    /** @param {string} file @param {string} what @returns {CSSStyleRule[] | null} */
    function linkedRules(file, what) {
        const rules = sheetRules(file, what);
        return rules === null ? null : flatRules(rules).filter(rule => rule instanceof CSSStyleRule);
    }

    /** @param {CSSStyleRule} rule @returns {string[]} */
    function selectorsOf(rule) { return rule.selectorText.split(',').map(s => s.trim()); }

    /** @param {CSSStyleRule[]} kit @param {string} selector */
    function assertKitPose(kit, selector) {
        const pose = kit.find(rule => selectorsOf(rule).includes(selector));
        console.assert(pose !== undefined && pose.style.transform === 'none',
            `cell: ${selector} cancels the lift — a kit pose, never a page :hover`);
    }

    /** the compound that carries :hover — `.a .b:hover` → `.b` @param {string} selector */
    function hoverSubject(selector) { return selector.slice(0, selector.indexOf(':hover')).split(' ').pop(); }

    /** @param {CSSStyleRule[]} kit @param {CSSStyleRule[]} page */
    function assertNoPageHover(kit, page) {
        assertKitPose(kit, STILL_POSE);
        const hovers = page.filter(rule => selectorsOf(rule).some(s => s.includes(':hover') && CARD_SEATS.some(seat => seat.sel === hoverSubject(s))));
        console.assert(hovers.length === 0,
            `cell: the home sheet declares no card :hover — the pose is the kit's, never the page's (${hovers.map(r => r.selectorText).join(', ')})`);
    }

    /** @param {CSSStyleRule[]} kit */
    function assertKitPoseOrder(kit) {
        const lift = kit.findIndex(rule => selectorsOf(rule).includes(LIFT_SELECTOR));
        console.assert(lift !== -1 && STILL_POSES.every(pose => kit.findIndex(rule => selectorsOf(rule).includes(pose)) > lift),
            `cell: the still poses follow ${LIFT_SELECTOR} in ${KIT_SHEET} — equal specificity resolves by sheet order`);
    }

    /** @returns {{ kit: CSSStyleRule[], page: CSSStyleRule[] } | null} */
    function readableSheets() {
        const kit = linkedRules(KIT_SHEET, 'cell'), page = linkedRules(PAGE_SHEET, 'cell');
        if (kit !== null && page !== null) return { kit, page };
        console.log('SKIP: the pose contract — this engine refuses a linked sheet\'s cssRules (file://)');
        return null;
    }

    /** @param {string} kitSheet @param {string} what */
    function assertKitLoadsFirst(kitSheet, what) {
        const order = sheetOrder();
        const kit = order.indexOf(kitSheet), page = order.indexOf(PAGE_SHEET);
        console.assert(kit !== -1 && page !== -1 && kit < page,
            `${what}: ${kitSheet} loads before ${PAGE_SHEET} — the page's ink wins by source order (got ${order.join(' → ')})`);
    }

    function checkCellSheet() {
        assertKitLoadsFirst(KIT_SHEET, 'cell');
        const sheets = readableSheets();
        if (sheets === null) return;
        assertNoPageHover(sheets.kit, sheets.page);
        assertKitPoseOrder(sheets.kit);
        console.log('OK: checkCellSheet');
    }

    // MARK: sanity — the project tiles
    const TILE_WEIRD_PATH = "/proj/we\"ird'o";
    const TILE_WEIRD_NAME = 'we"ird\'o';
    const TILE_FAMILY = Object.freeze([
        { path: TILE_WEIRD_PATH },
        { path: `${TILE_WEIRD_PATH}/sub`, parentPath: TILE_WEIRD_PATH },
        { path: '/proj/zebra' },
        { path: '/global/lib', isGlobalShare: true },
    ]);
    const TILE_ORDER = TILE_FAMILY.map(member => member.path);
    /** DEEP_TOOLS is a data-driven child — its path is not under its parent's, the only way a descendant misses the query */
    const DEEP_ROOT = '/deep/root', DEEP_MID = '/deep/root/mid', DEEP_LEAF = '/deep/root/mid/leaf', DEEP_TOOLS = '/deep/z-tools';
    const DEEP_CHAIN = [DEEP_ROOT, DEEP_MID, DEEP_LEAF, DEEP_TOOLS];
    const DEEP_FAMILY = Object.freeze([
        { path: DEEP_ROOT },
        { path: DEEP_MID, parentPath: DEEP_ROOT },
        { path: DEEP_LEAF, parentPath: DEEP_MID },
        { path: DEEP_TOOLS, parentPath: DEEP_MID },
        { path: '/deep/other' },
    ]);
    const TILE_WRAP_COUNT = 24;
    const TILE_STILLNESS_FLEET = 4;
    const TILE_REGROWN_FLEET = 8;
    /** @type {readonly TreeNode[]} */
    const TILE_WRAPPED = Object.freeze(Array.from({ length: TILE_WRAP_COUNT }, (_, i) => ({
        fullPath: `/wrap/p${i}`, name: `p${i}`, depth: 0, rootPath: `/wrap/p${i}`,
    })));
    /** @typedef {Parameters<Element['scrollIntoView']>[number]} ScrollAsk */

    /** @param {ParentNode} scope @returns {NodeListOf<HTMLElement>} */
    function tilesIn(scope) { return /** @type {NodeListOf<HTMLElement>} */ (scope.querySelectorAll(TILE_SELECTOR)); }

    function assertTileSheetOrder() {
        const order = sheetOrder(), kit = order.indexOf(KIT_SHEET), tile = order.indexOf(TILE_SHEET), page = order.indexOf(PAGE_SHEET);
        console.assert(kit !== -1 && tile !== -1 && page !== -1 && kit < tile && tile < page,
            `tiles: ${TILE_SHEET} sits after ${KIT_SHEET} and before ${PAGE_SHEET} — equal specificity resolves by sheet order (got ${order.join(' → ')})`);
    }

    async function checkProjectTiles() {
        console.assert(tileRail.hidden === true,
            'tiles: the door\'s rest pose hides the rail — no grid above the verdict (a check that repaints the fleet must sit after this one)');
        assertTileSheetOrder();
        assertTileMarkup();
        await assertTilePaint();
        await assertChipShades();
        await assertTileJump();
        await assertTileStillness();
        await assertTileWrap();
        console.log('OK: checkProjectTiles');
    }

    function assertTileMarkup() {
        const host = document.createElement('div');
        document.body.appendChild(host);
        try {
            host.innerHTML = tileHtml({ fullPath: TILE_WEIRD_PATH, name: TILE_WEIRD_NAME, depth: 0, rootPath: TILE_WEIRD_PATH });
            assertOneChip(sanityKit.mustFind(host, TILE_SELECTOR, 'tiles'));
        } finally { host.remove(); }
    }

    /** @param {HTMLElement} tile */
    function assertOneChip(tile) {
        console.assert(tile instanceof HTMLElement && tile.className === `${CELL_CLASS} ${TILE_CLASS}` && tile.getAttribute('type') === 'button',
            'tiles: a chip is a <button type="button" class="cell tile"> — the kit class first, geometry its own');
        console.assert(tile.dataset.path === TILE_WEIRD_PATH && tile.title === TILE_WEIRD_PATH,
            'tiles: the raw path rides data-path and the native tooltip — both halves escaped');
        const ink = tile.style;
        console.assert(ink.getPropertyValue('--hue') !== '' && ink.getPropertyValue('--depth') === '0' && ink.getPropertyValue('background-color') !== '',
            'tiles: --hue, --depth and the wash come from the instance — the chip carries no literal colour');
        console.assert(tile.childElementCount === 2 && tile.textContent === TILE_WEIRD_NAME,
            'tiles: the chip is the swatch and the name — no verb, no count, no state');
    }

    async function assertTilePaint() {
        await withTreeState([], host => {
            const tree = buildTreeFromPaths(TILE_FAMILY);
            paintTiles(tree, host);
            console.assert([...tilesIn(host)].map(tile => tile.dataset.path).join() === TILE_ORDER.join(),
                'tiles: one chip per instance, in the tree\'s own order — the global share pinned last');
            assertTileFloor(host, tree);
        });
    }

    /** @param {HTMLElement} host @param {InstanceTree} tree */
    function assertTileFloor(host, tree) {
        console.assert(host.hidden === false, 'tiles: a fleet of two or more shows the rail');
        paintTiles({ instances: [tree.instances[0]], globalShareMissing: true }, host);
        console.assert(host.hidden === true, 'tiles: a fleet of one hides the rail — an index of one is not an index');
        paintTiles({ instances: [], globalShareMissing: true }, host);
        console.assert(host.hidden === true && getComputedStyle(host).display === 'none' && host.childElementCount === 0,
            'tiles: an empty fleet hides the rail — never an empty grid box');
    }

    async function assertChipShades() {
        await withTreeState([], host => withTileRail(() => {
            const tree = buildTreeFromPaths(TILE_FAMILY);
            replaceTree(renderTreeHtml(tree), host);
            paintTiles(tree, tileRail);
            [...tilesIn(tileRail)].forEach(tile => assertChipShade(tile, host));
        }));
    }

    /** @param {HTMLElement} tile @param {HTMLElement} host */
    function assertChipShade(tile, host) {
        const path = pathOf(tile);
        const node = host.querySelector(`${TILE_TARGET_SELECTOR}[data-path="${CSS.escape(path)}"]`);
        const family = node?.closest('.instance-family');
        console.assert(node instanceof HTMLElement && family instanceof HTMLElement,
            `tiles: ${path} answers a rendered node — one tree painted both`);
        if (!(node instanceof HTMLElement) || !(family instanceof HTMLElement)) return;
        console.assert(tile.style.getPropertyValue('--hue') === family.style.getPropertyValue('--hue'),
            `tiles: ${path} wears its family's hue — one hue per family`);
        console.assert(tile.style.getPropertyValue('--depth') === node.dataset.depth,
            `tiles: ${path} wears its cell's depth`);
    }

    async function assertTileJump() {
        const before = location.href;
        await withTreeState([], host => withTileRail(() => {
            const tree = buildTreeFromPaths(TILE_FAMILY);
            replaceTree(renderTreeHtml(tree), host);
            paintTiles(tree, tileRail);
            const calls = spyScrollOn(sanityKit.mustFind(host, TILE_TARGET_SELECTOR, 'tiles'));
            sanityKit.mustFind(tileRail, TILE_SELECTOR, 'tiles').click();
            assertOneJump(calls, before);
        }));
    }

    /** @param {HTMLElement} node @returns {ScrollAsk[]} */
    function spyScrollOn(node) {
        /** @type {ScrollAsk[]} */ const calls = [];
        node.scrollIntoView = opts => { calls.push(opts); };
        return calls;
    }

    /** @param {ScrollAsk[]} calls @param {string} before */
    function assertOneJump(calls, before) {
        const want = window.matchMedia(TILE_MOTION_QUERY).matches ? 'auto' : 'smooth';
        const call = calls[0];
        console.assert(calls.length === 1 && typeof call === 'object' && call.block === 'start' && call.behavior === want,
            `tiles: one tap, one scroll, block: start, behavior: ${want} — on the first chip's own node`);
        console.assert(location.href === before && expandedInstances.size === 0,
            'tiles: the tap writes no address and toggles no cell — the poll guard stays intact');
    }

    async function assertTileWrap() {
        await withTileRail(() => {
            paintTiles({ instances: TILE_WRAPPED, globalShareMissing: false }, tileRail);
            const tops = [...tilesIn(tileRail)].map(tile => tile.getBoundingClientRect().top);
            console.assert(tileRail.scrollWidth <= tileRail.clientWidth, 'tiles: the rail never scrolls sideways — it wraps');
            assertTileRows(tops);
        });
    }

    async function assertTileStillness() {
        await withTileRail(() => {
            const tree = { instances: TILE_WRAPPED.slice(0, TILE_STILLNESS_FLEET), globalShareMissing: false };
            paintTiles(tree, tileRail);
            const held = sanityKit.mustFind(tileRail, TILE_SELECTOR, 'tiles');
            held.focus({ preventScroll: true });
            paintTiles(tree, tileRail);
            console.assert(sanityKit.mustFind(tileRail, TILE_SELECTOR, 'tiles') === held,
                'tiles: an unchanged poll writes nothing — a chip must not un-lift under a hovering cursor');
            assertTileFocusSurvivesRewrite(held);
        });
    }

    /** @param {HTMLElement} held */
    function assertTileFocusSurvivesRewrite(held) {
        paintTiles({ instances: TILE_WRAPPED.slice(0, TILE_REGROWN_FLEET), globalShareMissing: false }, tileRail);
        console.assert(document.activeElement instanceof HTMLElement && document.activeElement.dataset.path === held.dataset.path,
            'tiles: focus returns to the same chip across a rewrite — a poll that eats a keyboard place is a broken control');
    }

    /** @param {number[]} tops */
    function assertTileRows(tops) {
        const rows = new Set(tops);
        console.assert(rows.size > 1, `tiles: a ${TILE_WRAP_COUNT}-chip fleet wraps — read ${rows.size} row(s)`);
        console.assert(tops.length === TILE_WRAP_COUNT && tops.every((top, i) => i === 0 || top >= tops[i - 1]),
            'tiles: DOM order is visual order — a row never interleaves with the next');
    }

    /** @param {() => void | Promise<void>} fn */
    async function withTileRail(fn) {
        assertContract(tileRail instanceof HTMLElement, 'withTileRail: the suite borrows the live rail — #project-tiles is required wiring');
        const html = tileRail.innerHTML, hidden = tileRail.hidden;
        try { await fn(); } finally {
            tileRail.innerHTML = html;
            tileRail.hidden = hidden;
            tileMarkupByRail.delete(tileRail);
        }
    }

    // MARK: sanity — the project search
    const FILTER_DECK_CLASS = 'filter-bar';
    const FILTER_FACE = ['display', 'flex-direction', 'column-gap', 'max-width', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-top'];
    const FILTER_TOKENS = ['--filter-accent', '--filter-kbd-border', '--filter-muted-ink', '--filter-primary-ink', '--filter-hl-wash', '--filter-hl-text'];
    const FILTER_PROPS = [...FILTER_FACE, ...FILTER_TOKENS];
    const FILTER_HOSTILE_QUERY = '<img src=x onerror=window.__pfProbe=1>';
    const FILTER_PROBE_FLAG = '__pfProbe';
    const FILTER_MIN_PHONE_SEAT_PX = 32; /* = button.css --btn-touch-step — the sm seat's phone box; its ::after grows the hit to 44 */
    const FILTER_PHONE_SEAT_DISPLAY = 'flex'; /* blockified inside the .hdr-right flex row (header.css declares inline-flex) */
    const ARRIVAL_TOKENS = ['--arrival-ink', '--arrival-text', '--arrival-glow'];
    const ARRIVAL_PROPS = ['box-shadow', 'border-left-color', ...ARRIVAL_TOKENS];
    const ARRIVAL_INK = [...ARRIVAL_TOKENS, 'border-left-color']; // the three tokens and the context card's hairline

    function checkArrivalRooms() {
        const faces = sanityKit.roomProbe(ARRIVAL_PROPS, arrivalSeatsIn);
        sanityKit.assertRoomSplit(faces, ARRIVAL_INK, 'arrival rooms');
        assertArrivalInk(faces);
        console.log(`OK: arrival rooms (${sanityKit.ROOMS.join(' · ')})`);
    }

    /** @param {HTMLElement} host @returns {Element[]} the landed card, a context card, and the context row that wears the thread */
    function arrivalSeatsIn(host) {
        host.innerHTML = `<div class="instance-node ${LANDED_CLASS}" data-depth="0"><div class="cell instance-row"></div></div>
            <div class="instance-node ${CONTEXT_CLASS}" data-depth="1"><div class="cell instance-row"></div></div>`;
        const [landed, context] = [...host.querySelectorAll(TILE_TARGET_SELECTOR)];
        /** @param {Element} node */
        const cardOf = node => sanityKit.mustFind(/** @type {ParentNode} */ (node), `.${CELL_CLASS}`, 'arrival rooms');
        return [cardOf(landed), cardOf(context), /** @type {Element} */ (context)];
    }

    /** @param {{ [room: string]: { nodes: Array<Record<string, string>> } }} faces */
    function assertArrivalInk(faces) {
        const [light, dark] = sanityKit.ROOMS.map(room => faces[room].nodes);
        console.assert(light[0]['box-shadow'] !== 'none' && light[0]['box-shadow'] !== dark[0]['box-shadow'],
            'arrival rooms: the landed card wears its ring in both rooms and the ring re-inks — green means "you are here" once');
        console.assert(light[1]['box-shadow'] === 'none' && dark[1]['box-shadow'] === 'none',
            'arrival rooms: a context card casts no shadow in either room — depth does the pointing');
        console.assert(light[2]['border-left-color'] !== dark[2]['border-left-color'],
            'arrival rooms: the context row\'s family-tree thread re-inks with the room');
    }

    const FILTER_REGION_ROLE = 'region';
    const FILTER_ANNOUNCE_SLACK_MS = 50;
    /** @typedef {{ search: SearchState, value: string, disabled: boolean, status: string, statusClass: string, empty: string, live: string, html: string, timer: number, railHtml: string, railHidden: boolean | 'until-found', railClass: string, rootStyle: string | null }} FilterState */
    const INPUT_EVENT = 'input';
    const KEYDOWN_EVENT = 'keydown';
    const ESCAPE_KEY = 'Escape';
    const SLASH_KEY = '/';
    const X_SELECTOR = '.filter-x';
    function checkFilterRooms() {
        const faces = sanityKit.roomProbe(FILTER_PROPS, host => [bareKitIn(host, FILTER_DECK_CLASS), bareKitIn(host, FILTER_DECK_CLASS)]);
        sanityKit.assertRoomSplit(faces, FILTER_TOKENS, 'filter deck rooms');
        console.log(`OK: filter deck rooms (${sanityKit.ROOMS.join(' · ')} — the bare deck in both)`);
    }

    function checkFilterWiring() {
        const row = filterRow(), seat = sanityKit.mustFind(document, FILTER_TOGGLE, FILTER_LABEL), input = filterInput();
        console.assert(seat.getAttribute('aria-controls') === row.id && row.getAttribute('role') === FILTER_REGION_ROLE && Boolean(row.getAttribute('aria-label')),
            'search: #search-toggle controls #proj-ext, a named region');
        console.assert(seat.hasAttribute('data-ext-toggle') && Boolean(seat.getAttribute('aria-label')) && seat.getAttribute('aria-expanded') === 'false',
            'search: the seat is the header kit\'s toggle, labelled and collapsed at rest');
        console.assert(input.classList.contains('field') && input.classList.contains('filter-input') && input.type === 'search' && input.getAttribute('type') === 'search',
            'search: the input wears field.css\'s .field and the deck\'s .filter-input as a search field');
        console.assert(row.contains(input) && !content.contains(row) && !content.contains(filterStatus()) && !content.contains(filterEmpty()) && !content.contains(filterLive()),
            'search: the row, its readings and the no-match seat sit outside #content — the tree write wipes it every poll');
        console.assert(row.parentElement?.firstElementChild === row, 'search: the row opens the container — the deck reads above the tiles');
        const order = sheetOrder(), field = order.indexOf(FILTER_FIELD_SHEET), deck = order.indexOf(FILTER_SHEET), page = order.indexOf(PAGE_SHEET);
        console.assert(field !== -1 && deck !== -1 && page !== -1 && field < deck && deck < page,
            `search: ${FILTER_SHEET} sits after ${FILTER_FIELD_SHEET} and before ${PAGE_SHEET} — the deck's pockets outrank the field's padding by order (got ${order.join(' → ')})`);
        console.log('OK: checkFilterWiring');
    }

    function checkFilterPose() {
        const row = filterRow(), seat = sanityKit.mustFind(document, FILTER_TOGGLE, FILTER_LABEL);
        const box = getComputedStyle(row), seatBox = getComputedStyle(seat);
        const rail = sanityKit.mustFind(document, 'header.hdr', 'header');
        const phone = sanityKit.mode() === 'phone';
        console.assert(!headerKit.isOpen(row), 'search: the row rests closed');
        console.assert(box.position === (phone ? 'fixed' : 'sticky') && (phone ? box.visibility === 'hidden' : box.top === `${rail.offsetHeight}px`),
            `search: the row ${phone ? 'is the summoned sheet, hidden at rest' : `docks at the rail's ${rail.offsetHeight}px`} — read ${box.position} ${box.top} ${box.visibility}`);
        console.assert(phone ? seatBox.display === FILTER_PHONE_SEAT_DISPLAY && seat.offsetHeight >= FILTER_MIN_PHONE_SEAT_PX : seatBox.display === 'none',
            `search: the seat ${phone ? `summons the sheet on the phone (≥${FILTER_MIN_PHONE_SEAT_PX}px box)` : 'hides on the docked pose'} — read ${seatBox.display} ${seat.offsetHeight}px`);
        console.log(`OK: checkFilterPose (${sanityKit.mode()})`);
    }

    /** @param {() => void | Promise<void>} fn */
    async function withProjectFilter(fn) {
        const saved = captureFilterState();
        try { await fn(); } finally { restoreFilterState(saved); }
    }

    /** @returns {FilterState} */
    function captureFilterState() {
        const input = filterInput(), status = filterStatus(), empty = filterEmpty(), live = filterLive();
        return {
            search, value: input.value, disabled: input.disabled,
            status: status.innerHTML, statusClass: status.className, empty: empty.innerHTML, live: live.textContent,
            html: content.innerHTML, timer: announceTimer, railHtml: tileRail.innerHTML,
            railHidden: tileRail.hidden, railClass: tileRail.className, rootStyle: document.documentElement.getAttribute('style'),
        };
    }

    /** @param {FilterState} saved */
    function restoreFilterState(saved) {
        clearTimeout(announceTimer);
        announceTimer = saved.timer;
        search = saved.search;
        const input = filterInput(), status = filterStatus();
        input.value = saved.value; input.disabled = saved.disabled;
        if (projectDeck !== null) projectDeck.arm();
        status.innerHTML = saved.status; status.className = saved.statusClass;
        filterEmpty().innerHTML = saved.empty; filterLive().textContent = saved.live;
        content.innerHTML = saved.html;
        restoreRailState(saved);
        restoreRootStyle(saved.rootStyle);
        headerKit.setOpen(filterRow(), false);
    }

    /** @param {FilterState} saved */
    function restoreRailState(saved) {
        tileRail.innerHTML = saved.railHtml;
        tileRail.hidden = saved.railHidden; tileRail.className = saved.railClass;
        tileMarkupByRail.delete(tileRail); // the rail's markup cache is dropped with the restore — a stale entry would skip the next paint
    }

    /** @param {string | null} style */
    function restoreRootStyle(style) {
        if (style === null) document.documentElement.removeAttribute('style');
        else document.documentElement.setAttribute('style', style);
    }

    /** @param {ParentNode} scope @param {string} selector */
    function clickIn(scope, selector) {
        const seat = scope.querySelector(selector);
        if (!(seat instanceof HTMLElement)) throw new Error(`search: ${selector} is missing — the deck's markup drifted`);
        seat.click();
    }

    /** @param {string} q */
    function typeQuery(q) {
        const input = filterInput();
        input.value = q;
        input.dispatchEvent(new Event(INPUT_EVENT, { bubbles: true }));
    }

    /** @param {EventTarget} target @param {string} key */
    function pressKeyOn(target, key) { target.dispatchEvent(new KeyboardEvent(KEYDOWN_EVENT, { key, bubbles: true, cancelable: true })); }

    /** @returns {string[]} */
    function shownPaths() { return projectNodesIn(content).filter(node => !node.hidden).map(node => pathOf(node)); }

    /** @param {string[]} paths @param {string} what */
    function assertShown(paths, what) {
        const shown = shownPaths();
        console.assert(shown.join() === paths.join(), `search: ${what} shows its hits and their lineage in tree order — read [${shown.join(', ')}]`);
        const hidden = projectNodesIn(content).filter(node => node.hidden);
        console.assert(hidden.every(node => getComputedStyle(node).display === 'none'), `search: ${what} — a hidden cell paints nothing (read ${hidden.length} hidden)`);
        const families = [...content.querySelectorAll(FAMILY_SELECTOR)].filter(family => family instanceof HTMLElement);
        console.assert(families.every(family => family.hidden === [...family.children].every(child => child instanceof HTMLElement && child.hidden)),
            `search: ${what} — a family hides exactly when every cell in it hides`);
    }

    /** @param {number} hits */
    function assertReads(hits) {
        const status = filterStatus(), empty = filterEmpty();
        const noun = hits === 1 ? 'match' : 'matches';
        console.assert(status.hidden === false && status.textContent.startsWith(`${hits} ${noun}`) && status.querySelector(`.${FILTER_CLEAR_CLASS}`) !== null,
            `search: the status line reads "${hits} ${noun}" with a clear seat — read "${status.textContent}"`);
        console.assert(empty.hidden === hits > 0, `search: the no-match card ${hits > 0 ? 'stays hidden' : 'shows'} at ${hits} match(es)`);
        console.assert(filterInput().disabled === false, 'search: an active query keeps the deck enabled');
    }

    /** @param {string} path @returns {HTMLElement} */
    function projectNodeOf(path) { return sanityKit.mustFind(content, `${TILE_TARGET_SELECTOR}[data-path="${CSS.escape(path)}"]`, 'project cell'); }

    /** @param {string} path @returns {HTMLElement} */
    function projectChipOf(path) { return sanityKit.mustFind(tileRail, `${TILE_SELECTOR}[data-path="${CSS.escape(path)}"]`, 'project chip'); }

    /** @param {string} path @param {'parent' | 'child'} tag */
    function assertContextRow(path, tag) {
        const node = projectNodeOf(path), tagSeat = node.querySelector(`.${CONTEXT_TAG_CLASS}`);
        const strip = node.querySelector('.instance-action-strip'), card = node.querySelector('.cell');
        console.assert(node.classList.contains(CONTEXT_CLASS) && node.hidden === false && getComputedStyle(node).display !== 'none',
            `search: ${path} stays on stage as a context row — the place is readable around the hit`);
        console.assert(node.querySelector('mark') === null, 'search: a context row carries no hit ink — the mark is the hit\'s alone');
        console.assert(tagSeat?.textContent === tag, `search: a context row names its relationship in words — read "${String(tagSeat?.textContent)}"`);
        console.assert(getComputedStyle(node).boxShadow === 'none' && card instanceof Element && getComputedStyle(card).boxShadow === 'none',
            'search: a context row is the shadowless card — the hit pops by contrast, so colour never has to shout');
        console.assert(!(strip instanceof HTMLElement) || getComputedStyle(strip).display === 'none',
            'search: a context row hides its action strip when it has one — a muted row with a live Delete is an accidental-action trap');
    }

    /** the claim needs a row that owns a strip — configEnabled paints one */
    function assertContextRowRetiresTheVerb() {
        const { host, node } = renderedNode(renderInstanceNode({ fullPath: '/cell/armed', name: 'armed', configEnabled: true }), TILE_TARGET_SELECTOR, 'armed row');
        node.classList.add(CONTEXT_CLASS);
        const strip = node.querySelector('.instance-action-strip');
        console.assert(strip instanceof HTMLElement && getComputedStyle(strip).display === 'none',
            'search: a context row retires the action strip — a muted row with a live Delete is an accidental-action trap');
        console.assert(node.querySelector('.instance-toggle') instanceof HTMLElement && getComputedStyle(/** @type {Element} */ (node.querySelector('.instance-toggle'))).display !== 'none',
            'search: a context row keeps its toggle — a muted row is still a real project, and a dead control is a dead end');
        host.remove();
    }

    /** @param {number} hits */
    function assertBand(hits) {
        const chips = [...tilesIn(tileRail)];
        const folded = chips.filter(chip => chip.classList.contains(FOLDED_CLASS));
        console.assert(tileRail.hidden === false && chips.length === TILE_FAMILY.length,
            'search: under a query the rail keeps every chip — the fleet band is the map, it never vanishes');
        console.assert(chips.length - folded.length === hits && folded.every(chip => chip.getAttribute('aria-hidden') === 'true' && chip.tabIndex === -1),
            `search: ${hits} lit chip(s), the rest fold to swatches — decorative, untabbable, out of the accessibility tree`);
    }

    function assertMissCard() {
        const card = filterEmpty(), handle = card.querySelector('.placeholder-action');
        console.assert(filterStatus().hidden === true, 'search: a miss hides the status line — the card carries the moment');
        console.assert(card.hidden === false && card.querySelector('.placeholder--empty') !== null, 'search: a miss shows the no-match card');
        console.assert(handle?.textContent === `Show all ${TILE_FAMILY.length} projects`,
            `search: the card's handle names the destination, never the mechanism — read "${String(handle?.textContent)}"`);
        assertBand(0);
    }

    function assertMarks() {
        const weird = content.querySelector(`${TILE_TARGET_SELECTOR}[data-path="${CSS.escape(TILE_WEIRD_PATH)}"] ${NAME_LABEL_SELECTOR}`);
        const sub = content.querySelector(`${TILE_TARGET_SELECTOR}[data-path="${CSS.escape(`${TILE_WEIRD_PATH}/sub`)}"] ${NAME_LABEL_SELECTOR}`);
        const chip = tileRail.querySelector(`${TILE_SELECTOR}[data-path="${CSS.escape(TILE_WEIRD_PATH)}"] ${TILE_LABEL_SELECTOR}`);
        console.assert(weird instanceof HTMLElement && sub instanceof HTMLElement && chip instanceof HTMLElement, 'search: the fixture answers its cells and chips');
        if (!(weird instanceof HTMLElement) || !(sub instanceof HTMLElement) || !(chip instanceof HTMLElement)) return;
        const mark = weird.querySelector('mark.hl'), chipMark = chip.querySelector('mark.hl');
        console.assert(mark?.textContent === 'we' && weird.childNodes.length === 2 && weird.firstChild === mark && weird.textContent === TILE_WEIRD_NAME
            && chipMark?.textContent === 'we' && chip.textContent === TILE_WEIRD_NAME,
            'search: a name hit is marked in the cell and the chip — one <mark class="hl"> over the hit, the text unchanged');
        console.assert(sub.querySelector('mark') === null && sub.textContent === 'sub', 'search: a path-only hit shows its cell unmarked — the name carries no hit');
        console.assert(content.querySelector('img') === null && tileRail.querySelector('img') === null, 'search: the quoted fixture name renders no element');
    }

    /** @param {string} text */
    async function assertAnnounce(text) {
        await new Promise(resolve => setTimeout(resolve, ANNOUNCE_DELAY_MS + FILTER_ANNOUNCE_SLACK_MS));
        console.assert(filterLive().textContent === text, `search: the live region announces "${text}" once typing settles — read "${filterLive().textContent}"`);
    }

    function assertHostileCardInert() {
        const empty = filterEmpty(), title = empty.querySelector('.placeholder-title');
        console.assert(empty.hidden === false && title?.textContent === `No ${PROJECT_NOUN}s match “${FILTER_HOSTILE_QUERY}”`,
            'search: the hostile query rides the card title as its characters — the kit escapes it once');
        console.assert(empty.querySelector('img') === null && /** @type {any} */ (window)[FILTER_PROBE_FLAG] !== 1,
            'search: hostile markup in the query renders inert — no element, no execution');
    }

    async function checkProjectSearch() {
        filterKit.runSanityChecks();
        headerKit.setOpen(filterRow(), false);
        checkFilterWiring();
        checkFilterPose();
        checkFilterRooms();
        await withTreeState([], () => withProjectFilter(async () => {
            const tree = buildTreeFromPaths(TILE_FAMILY);
            renderTree(tree);
            assertShown(TILE_ORDER, 'the bare tree');
            console.assert(tileRail.hidden === false && [...tilesIn(tileRail)].every(tile => !tile.classList.contains(FOLDED_CLASS)),
                'search: no query — the rail shows the whole fleet unfolded; the filter pass never rests an unfiltered rail');
            console.assert(filterStatus().hidden === true && filterEmpty().hidden === true, 'search: no query, no readings');
            typeQuery('zebra');
            assertShown(['/proj/zebra'], 'a name word');
            assertReads(1);
            assertBand(1);
            typeQuery('sub');
            assertShown([TILE_WEIRD_PATH, `${TILE_WEIRD_PATH}/sub`], 'a leaf word');
            assertContextRow(TILE_WEIRD_PATH, 'parent');
            assertContextRowRetiresTheVerb();
            assertReads(1);
            await assertAnnounce(`1 match in ${TILE_FAMILY.length} projects`);
            typeQuery('WE');
            assertShown([TILE_WEIRD_PATH, `${TILE_WEIRD_PATH}/sub`], 'a name word over parent and child, case-insensitively');
            assertMarks();
            assertReads(2);
            assertBand(2);
            await assertAnnounce(`2 matches in ${TILE_FAMILY.length} projects`);
            typeQuery('/global');
            assertShown(['/global/lib'], 'a path word');
            typeQuery('zzz');
            assertShown([], 'a miss');
            assertMissCard();
            typeQuery(FILTER_HOSTILE_QUERY);
            assertHostileCardInert();
            typeQuery('');
            assertShown(TILE_ORDER, 'the cleared query');
            console.assert(filterStatus().hidden && filterEmpty().hidden && filterLive().textContent === '', 'search: clearing hides the readings and empties the live region');
            typeQuery('zebra');
            clickIn(filterStatus(), `.${FILTER_CLEAR_CLASS}`);
            assertShown(TILE_ORDER, 'the status clear seat');
            console.assert(filterInput().value === '' && (sanityKit.mode() === 'phone' || document.activeElement === filterInput()),
                'search: the clear seat empties the input and, with the sheet in view, returns focus to it');
            typeQuery('zebra');
            pressKeyOn(filterInput(), ESCAPE_KEY);
            assertShown(TILE_ORDER, 'Escape on a typed input');
            typeQuery('zebra');
            clickIn(filterRow(), X_SELECTOR);
            assertShown(TILE_ORDER, 'the ✕ seat');
            headerKit.setOpen(filterRow(), true);
            pressKeyOn(filterInput(), ESCAPE_KEY);
            console.assert(!headerKit.isOpen(filterRow()) && (sanityKit.mode() === 'desktop' || document.activeElement?.id === 'search-toggle'),
                'search: Escape on an empty input closes the row — on the phone the header kit hands focus to the seat');
            filterInput().blur(); // a focused typing surface keeps its own / — the shortcut belongs to the page
            pressKeyOn(document, SLASH_KEY);
            console.assert(headerKit.isOpen(filterRow()) && (sanityKit.mode() === 'phone' || document.activeElement === filterInput()),
                'search: / outside a typing surface opens the row and, docked, lands focus in the input');
            typeQuery('zzz');
            renderTree({ instances: [], globalShareMissing: true });
            const hiddenOffer = content.querySelector(OFFER_SELECTOR);
            console.assert(filterInput().disabled === false && hiddenOffer instanceof HTMLElement && hiddenOffer.hidden === true,
                'search: an active query keeps the deck enabled and hides the create-global offer — it is not a project');
            typeQuery('');
            renderTree({ instances: [], globalShareMissing: true });
            const shownOffer = content.querySelector(OFFER_SELECTOR);
            console.assert(filterInput().disabled === true && shownOffer instanceof HTMLElement && shownOffer.hidden === false,
                'search: an empty fleet disables the deck and shows the offer again');
        }));
        console.log('OK: checkProjectSearch');
    }

    async function checkProjectArrival() {
        checkArrivalRooms();
        await withTreeState([], () => withProjectFilter(async () => {
            const tree = buildTreeFromPaths(TILE_FAMILY);
            renderTree(tree);
            typeQuery('sub');
            projectChipOf(`${TILE_WEIRD_PATH}/sub`).click();
            assertArrival(`${TILE_WEIRD_PATH}/sub`);
            assertLandingOffset();
            assertBand(1);
            await assertAnnounce(`sub, 2 of ${TILE_FAMILY.length} projects`);
            assertParkSurvivesTheSheet();
            typeQuery('sub ');
            console.assert(search.kind === SEARCH.SEARCHING && projectNodeOf(`${TILE_WEIRD_PATH}/sub`).classList.contains(LANDED_CLASS) === false && filterStatus().classList.contains(ARRIVAL_CLASS) === false,
                'search: an edited query returns to SEARCHING — the landed mark dies with the edit, the words stay');
            projectChipOf(`${TILE_WEIRD_PATH}/sub`).click();
            pressKeyOn(projectChipOf(`${TILE_WEIRD_PATH}/sub`), ESCAPE_KEY);
            assertBackToTheFleet('Escape from the rail');
            projectChipOf(`${TILE_WEIRD_PATH}/sub`).click();
            clickIn(filterStatus(), `.${FILTER_BACK_CLASS}`);
            assertBackToTheFleet('the strip\'s way back');
        }));
        await withTreeState([], () => withProjectFilter(assertDeepLineage));
        console.log('OK: checkProjectArrival');
    }

    function assertDeepLineage() {
        renderTree(buildTreeFromPaths(DEEP_FAMILY));
        typeQuery('leaf');
        assertShown([DEEP_ROOT, DEEP_MID, DEEP_LEAF], 'a leaf three levels down');
        assertContextRow(DEEP_ROOT, 'parent');
        assertContextRow(DEEP_MID, 'parent');
        console.assert(projectNodeOf(DEEP_TOOLS).hidden === true && projectNodeOf('/deep/other').hidden === true,
            'search: a sibling subtree stays dark — siblings are not context, or a focused view becomes the full list again');
        typeQuery('mid');
        assertShown(DEEP_CHAIN, 'a mid-tree hit');
        assertContextRow(DEEP_ROOT, 'parent');
        assertContextRow(DEEP_TOOLS, 'child');
        projectChipOf(DEEP_MID).click();
        const strip = filterStatus();
        console.assert(strip.querySelector('.filter-chain-link')?.textContent === 'root' && strip.querySelector('.filter-chain-here')?.textContent === 'mid',
            `search: the place strip names the chain in real names — read "${strip.textContent}"`);
        console.assert(projectNodeOf(DEEP_TOOLS).hidden === false && projectNodeOf('/deep/other').hidden === true,
            'search: the landed project\'s own subtree stays, and an unrelated family stays dark — the beam has a penumbra, not a floodlight');
    }

    /** @param {string} path */
    function assertArrival(path) {
        const node = projectNodeOf(path), chip = projectChipOf(path), status = filterStatus();
        console.assert(node.classList.contains(LANDED_CLASS) && node.getAttribute('aria-current') === 'true' && chip.getAttribute('aria-current') === 'true',
            'search: the landed cell and its chip wear the arrival ink and aria-current — one place, two seats');
        console.assert(status.classList.contains(ARRIVAL_CLASS) && status.textContent.includes(`back to all ${TILE_FAMILY.length} projects`),
            `search: the status line is the place strip with the way back — read "${status.textContent}"`);
        console.assert(filterInput().value === 'sub' && search.kind === SEARCH.ARRIVED && search.query === 'sub', 'search: the query is parked — the input keeps its words');
        console.assert(expandedInstances.size === 0 && node.classList.contains('expanded') === false,
            'search: a landing opens nothing — the tap stays a pure scroll, so the poll guard stays intact');
    }

    function assertLandingOffset() {
        const stack = stickyStack();
        const painted = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(LANDING_OFFSET_VAR));
        console.assert(Number.isFinite(painted) && Math.abs(painted - stack.offset) < 1,
            `search: the landing offset is the measured stack (${stack.offset}px) — read ${painted}px`);
        console.assert(stack.offset > headerRail().offsetHeight,
            'search: the stack is taller than the rail alone — the deck and the strip ride above the tree');
        console.assert(filterStatus().getBoundingClientRect().height > 0 && getComputedStyle(filterStatus()).position === 'sticky',
            'search: the place strip stays over the tree while the reader is landed — the way back never scrolls away');
    }

    function assertParkSurvivesTheSheet() {
        headerKit.setOpen(filterRow(), true);
        headerKit.setOpen(filterRow(), false);
        console.assert(filterInput().value === 'sub' && search.kind === SEARCH.ARRIVED && search.query === 'sub',
            'search: a closed sheet parks the query and keeps the place — the trap is gone');
        assertArrival(`${TILE_WEIRD_PATH}/sub`);
    }

    /** @param {string} what */
    function assertBackToTheFleet(what) {
        assertShown(TILE_ORDER, what);
        console.assert(filterInput().value === '' && search.kind === SEARCH.IDLE && filterStatus().hidden === true && filterEmpty().hidden === true,
            `search: ${what} returns to IDLE — no readings, no parked place, the whole fleet on stage`);
        console.assert(tileRail.hidden === false && [...tilesIn(tileRail)].every(tile => !tile.classList.contains(FOLDED_CLASS) && tile.getAttribute('aria-current') === null),
            `search: ${what} unfolds the band — every chip a door again, no arrival ink left behind`);
    }

    // MARK: sanity — the header rail
    const HDR_CLASS = 'hdr';
    const HDR_SHEET = 'header.css';
    const HDR_FACE = ['padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'border-bottom-width', 'border-bottom-style', 'border-bottom-color',
        'background-color', 'position', 'top', 'z-index', 'border-radius', 'box-shadow', 'overflow'];
    const HDR_TOKENS = ['--hdr-surface', '--hdr-seam', '--hdr-blur'];
    const HDR_INK = ['background-color', 'border-bottom-color', 'backdrop-filter', ...HDR_TOKENS];
    const HDR_PROPS = [...HDR_FACE, 'backdrop-filter', ...HDR_TOKENS];
    const HDR_EXT_CLASS = 'hdr-ext';
    const HDR_EXT_FACE = ['position', 'top', 'z-index', 'min-height', 'border-bottom-width', 'border-bottom-style', 'border-bottom-color',
        'background-color', 'border-radius', 'box-shadow', 'backdrop-filter'];
    const HDR_EXT_OWN_TOKENS = ['--hdr-ext-shadow', '--hdr-ext-sheet-shadow'];
    const HDR_EXT_TOKENS = [...HDR_TOKENS, ...HDR_EXT_OWN_TOKENS];
    const HDR_EXT_INK = [...HDR_INK, 'box-shadow', ...HDR_EXT_OWN_TOKENS];
    const HDR_EXT_PROPS = [...HDR_EXT_FACE, ...HDR_EXT_TOKENS];
    const HDR_EXT_ROOMS_LABEL = 'header ext rooms';
    const HDR_BASE = Object.freeze({
        desktop: Object.freeze({ padY: '12px', padX: '24px' }),
        phone: Object.freeze({ padY: '10px', padX: '16px' }),
    });
    const HDR_PLANE = 'rgb(255, 255, 255)', HDR_SEAM = 'rgba(0, 0, 0, 0.06)', HDR_LAYER = '100';
    const HDR_SEAM_WIDTH = '1px', HDR_SEAM_STYLE = 'solid', HDR_POSITION = 'sticky', HDR_TOP = '0px';
    const HDR_TOLERANCE_PX = 1;
    const LADDER_CLAIM = 'centre · left · right one row-gap apart';
    const NEXT_PAINT_TASK_MS = 80;
    const HDR_SLOT_SELECTOR = /^\.hdr(?:-(?:left|center|right|ext))?(?::empty)?$|^\[data-ext-toggle\]$/;
    const HDR_REDUCED_MOTION_QUERY = 'prefers-reduced-motion';
    const HDR_MAX_MOTION_STAMPS = 1;
    const HDR_DISPLAY_NONE = 'none';
    /** the poll chip's one home: the right cluster, closing it — the corner is the one x content to its left cannot push around */
    const HDR_RIGHT_SLOT = '.hdr-right';
    const HDR_LEFT_SLOT = '.hdr-left';
    const HDR_RIGHT_DISPLAY = 'flex';
    const HDR_RIGHT_ALIGN_ITEMS = 'center';
    const HDR_RIGHT_ALIGN = 'flex-end';
    const HDR_RIGHT_GAP_PX = 8;
    const CHIP_CLASS = '.countdown-chip';
    const CHIP_PAGE_MARGIN = '0px';
    const ENGINE_SEAT = '#ideas-engine-btn';
    const LEVER_CLASS = '.idea-lever';
    const BADGE_SEAT = '#running-badge';
    const TIMER_SEAT = '#running-timer';
    const EXPECTED_LEVER_COUNT = 1;
    const EXPECTED_CHIP_COUNT = 1;
    const EMPTY_SEAT_LABEL = 'none';
    const SEAT_LIST_SEPARATOR = ' · ';
    const CLASS_ATTRIBUTE = 'class';
    const SEARCH_SEAT = '#search-toggle';
    const RIGHT_CLUSTER_ORDER = Object.freeze([ENGINE_SEAT, TIMER_SEAT, BADGE_SEAT, SEARCH_SEAT, CHIP_CLASS]);

    /** @returns {{ readonly padY: string, readonly padX: string }} */
    function hdrBaseline() { return HDR_BASE[sanityKit.mode()]; }

    /** @returns {Promise<boolean>} */
    function nextPaint() {
        return new Promise(resolve => {
            const timer = window.setTimeout(() => resolve(false), NEXT_PAINT_TASK_MS);
            requestAnimationFrame(() => requestAnimationFrame(() => { window.clearTimeout(timer); resolve(true); }));
        });
    }

    /** @returns {string} */
    function railHeight() { return getComputedStyle(document.documentElement).getPropertyValue('--hdr-h'); }

    function checkHeaderSeat() {
        const seat = sanityKit.mustFind(document, 'header.hdr', 'header');
        const bare = bareKitBeside(seat, HDR_CLASS);
        const drift = faceDrift(seat, bare, HDR_FACE);
        console.assert(drift.length === 0, `header: home's <header> is the bare kit beside it — differs on ${drift.join(', ')}`);
        bare.remove();
        assertHeaderPad(seat);
        assertHeaderPlane(seat);
        console.log('OK: checkHeaderSeat');
    }

    /** @param {HTMLElement} seat */
    function assertHeaderPad(seat) {
        const cs = getComputedStyle(seat), want = hdrBaseline();
        console.assert(cs.paddingTop === want.padY && cs.paddingBottom === want.padY && cs.paddingLeft === want.padX && cs.paddingRight === want.padX,
            `header: padding is ${want.padY} ${want.padX} on ${sanityKit.mode()} — read ${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`);
    }

    /** @param {HTMLElement} seat */
    function assertHeaderPlane(seat) {
        const cs = getComputedStyle(seat);
        console.assert(cs.backgroundColor === HDR_PLANE && cs.borderBottomWidth === HDR_SEAM_WIDTH && cs.borderBottomStyle === HDR_SEAM_STYLE && cs.borderBottomColor === HDR_SEAM,
            `header: a ${HDR_PLANE} plane over one ${HDR_SEAM} hairline — read ${cs.backgroundColor} / ${cs.borderBottomWidth} ${cs.borderBottomStyle} ${cs.borderBottomColor}`);
        console.assert(cs.position === HDR_POSITION && cs.top === HDR_TOP && cs.zIndex === HDR_LAYER,
            `header: sticky at the top, layer ${HDR_LAYER} — read ${cs.position} ${cs.top} ${cs.zIndex}`);
    }

    // MARK: the rail's rooms
    function checkHeaderRooms() {
        const faces = sanityKit.roomProbe(HDR_PROPS, host => [bareKitIn(host, HDR_CLASS), bareKitIn(host, HDR_CLASS)]);
        sanityKit.assertRoomSplit(faces, HDR_INK, 'header rooms');
        sanityKit.assertLightPinTwin(HDR_CLASS, HDR_PROPS, 'header rooms');
        console.log(`OK: header rooms (${sanityKit.ROOMS.join(' · ')} — the bare rail in both)`);
    }

    function checkHeaderExtRooms() {
        const faces = sanityKit.roomProbe(HDR_EXT_PROPS, host => [bareKitIn(host, HDR_EXT_CLASS), bareKitIn(host, HDR_EXT_CLASS)]);
        sanityKit.assertRoomSplit(faces, HDR_EXT_INK, HDR_EXT_ROOMS_LABEL);
        sanityKit.assertLightPinTwin(HDR_EXT_CLASS, HDR_EXT_PROPS, HDR_EXT_ROOMS_LABEL);
        console.log(`OK: ${HDR_EXT_ROOMS_LABEL} (${sanityKit.ROOMS.join(' · ')})`);
    }

    function assertHeaderKitOrder() {
        assertKitLoadsFirst('button.css', 'button');
        assertKitLoadsFirst(HDR_SHEET, 'header');
        assertKitLoadsFirst('viewswitch.css', 'view switch');
    }

    function checkHeaderSheet() {
        assertHeaderKitOrder();
        const kit = sheetRules(HDR_SHEET, 'header'), page = sheetRules(PAGE_SHEET, 'header');
        console.assert(kit !== null && page !== null, `header: ${HDR_SHEET} and ${PAGE_SHEET} cssRules read — an engine that refuses them proves no sheet contract`);
        if (kit === null || page === null) return;
        assertNoPageHeaderRules(flatRules(page).filter(rule => rule instanceof CSSStyleRule));
        assertHeaderBreakpoint(kit);
        assertHeaderDisplayRules(kit);
        console.log('OK: checkHeaderSheet');
    }

    /** @param {CSSStyleRule[]} page */
    function assertNoPageHeaderRules(page) {
        const wrong = page.filter(rule => selectorsOf(rule).some(s => /\.hdr\b/.test(s) || /\.view-switch\b/.test(s) || /\.toolbar\b/.test(s)));
        console.assert(wrong.length === 0,
            `header: ${PAGE_SHEET} selects no .hdr or .view-switch rule and keeps no .toolbar rule — the rail is the kit's (${wrong.map(rule => rule.selectorText).join(', ')})`);
    }

    /** @param {CSSRule[]} kit */
    function assertHeaderBreakpoint(kit) {
        console.assert(headerKit.STACK_BP > sanityKit.MOBILE_BP, `header: STACK_BP (${headerKit.STACK_BP}) must sit above MOBILE_BP (${sanityKit.MOBILE_BP})`);
        const media = kit.filter(rule => rule instanceof CSSMediaRule).map(rule => rule.conditionText);
        const stamps = media.filter(condition => condition.includes(HDR_REDUCED_MOTION_QUERY));
        const rungs = media.filter(condition => !stamps.includes(condition));
        const want = [`(max-width: ${headerKit.STACK_BP}px)`, `(max-width: ${sanityKit.MOBILE_BP}px)`];
        const got = media.length === 0 ? EMPTY_SEAT_LABEL : media.join(SEAT_LIST_SEPARATOR);
        console.assert(rungs.length === want.length && rungs.every((rung, i) => rung === want[i]) && stamps.length <= HDR_MAX_MOTION_STAMPS,
            `header: ${HDR_SHEET} carries two width @media rungs, the stack first — ${want.join(' then ')} — and at most one motion stamp (CSS cannot read the constants, this pin reads for them; got ${got})`);
    }

    /** @param {CSSRule[]} kit */
    function assertHeaderDisplayRules(kit) {
        const styled = flatRules(kit).filter(rule => rule instanceof CSSStyleRule);
        const wrong = styled.filter(rule => rule.style.display !== '' && !selectorsOf(rule).every(s => HDR_SLOT_SELECTOR.test(s)));
        console.assert(wrong.length === 0,
            `header: ${HDR_SHEET} sets display on the bar, a slot, the extension row or its seat only — a seat's visibility is the seat's (${wrong.map(rule => rule.selectorText).join(', ')})`);
    }

    /** @param {HTMLElement} hdr @param {HTMLElement} center */
    function assertHeaderChrome(hdr, center) {
        console.assert(center.querySelector('nav.view-switch') !== null, 'header: the centre slot carries the view switch');
        assertCurrentView(center, 'index');
        assertCentreBreath(hdr, center);
    }

    /** @param {HTMLElement} hdr */
    async function assertRailHeightHolds(hdr) {
        assertRailHeight(hdr);
        const once = railHeight();
        console.assert(once !== '', 'header: --hdr-h is published — read an empty token');
        const painted = await nextPaint();
        if (painted) console.assert(railHeight() === once, 'header: --hdr-h holds across a frame — the observer never sizes its own rail (no ResizeObserver loop)');
    }

    async function checkHeaderContract() {
        const hdr = sanityKit.mustFind(document, 'header.hdr', 'header'), center = sanityKit.mustFind(hdr, '.hdr-center', 'header');
        assertRailPoseFollowsItsNumber(hdr);
        withEngineLeverVisible(() => assertRightClusterMeasured(hdr, center));
        await assertRailHeightHolds(hdr);
        console.log('OK: checkHeaderContract');
    }

    /** @param {HTMLElement} hdr */
    function assertRailPoseFollowsItsNumber(hdr) {
        console.assert(window.innerWidth > 0, `header: viewport width must be positive — read ${window.innerWidth}`);
        const stackedNow = headerKit.stacked(hdr);
        console.assert(stackedNow === (window.innerWidth <= headerKit.STACK_BP),
            `header: the rail's pose follows its one number — stacked ${stackedNow} at ${window.innerWidth}px (STACK_BP ${headerKit.STACK_BP})`);
    }

    /** @param {HTMLElement} hdr @param {HTMLElement} center */
    function assertRightClusterMeasured(hdr, center) {
        assertHeaderChrome(hdr, center);
        assertEngineLeverSeat(hdr);
        assertChipClosesTheRightCluster(hdr);
        assertRightClusterOrder(hdr);
        assertRightClusterGeometry(hdr);
        assertTimerSeatSteady(hdr);
    }

    /** @param {() => void} read */
    function withEngineLeverVisible(read) {
        console.assert(typeof read === 'function', 'header: withEngineLeverVisible requires a callback');
        const lever = sanityKit.mustFind(document, ENGINE_SEAT, 'engine seat');
        const was = lever.hidden;
        lever.hidden = false;
        try { read(); } finally { lever.hidden = was; }
    }

    /** @param {HTMLElement} hdr */
    function assertEngineLeverSeat(hdr) {
        const lever = sanityKit.mustFind(document, ENGINE_SEAT, 'engine seat');
        console.assert(hdr instanceof HTMLElement && hdr.isConnected && !lever.hidden, 'header: assertEngineLeverSeat requires a connected header and visible lever');
        const left = sanityKit.mustFind(hdr, HDR_LEFT_SLOT, 'header');
        const right = sanityKit.mustFind(hdr, HDR_RIGHT_SLOT, 'header');
        const leverCount = hdr.querySelectorAll(LEVER_CLASS).length;
        console.assert(left.querySelector(LEVER_CLASS) === null, `header: ${HDR_LEFT_SLOT} carries no engine lever — the machine's pause switch is never the room's`);
        console.assert(right.firstElementChild === lever, `header: ${ENGINE_SEAT} opens the right cluster — read first child ${seatNameOf(right.firstElementChild)}`);
        console.assert(leverCount === EXPECTED_LEVER_COUNT, `header: one engine lever rides the rail — read ${leverCount}`);
    }

    /** @param {Element | null} seat @returns {string} */
    function seatNameOf(seat) {
        if (seat === null) return EMPTY_SEAT_LABEL;
        if (seat.id) return `#${seat.id}`;
        return seat.getAttribute(CLASS_ATTRIBUTE) || seat.tagName.toLowerCase();
    }

    /** @param {HTMLElement} hdr */
    function assertChipClosesTheRightCluster(hdr) {
        const right = sanityKit.mustFind(hdr, HDR_RIGHT_SLOT, 'header');
        const align = getComputedStyle(right).justifyContent, margin = getComputedStyle(chipBtn).marginLeft;
        const last = right.lastElementChild === chipBtn, chips = hdr.querySelectorAll(CHIP_CLASS);
        console.assert(chips.length === EXPECTED_CHIP_COUNT, `header: one poll chip rides the rail — read ${chips.length}`);
        console.assert(last && align === HDR_RIGHT_ALIGN && margin === CHIP_PAGE_MARGIN,
            `header: the chip closes the right cluster, carried by its ${HDR_RIGHT_ALIGN} alignment — read last child ${last}, ${align}, margin ${margin}`);
    }

    /** @param {HTMLElement} hdr */
    function assertRightClusterOrder(hdr) {
        console.assert(RIGHT_CLUSTER_ORDER.length > 0, 'header: RIGHT_CLUSTER_ORDER must be non-empty');
        const right = sanityKit.mustFind(hdr, HDR_RIGHT_SLOT, 'header');
        const seats = [...right.children];
        const wearsExactOrder = seats.length === RIGHT_CLUSTER_ORDER.length && seats.every((seat, i) => seat.matches(RIGHT_CLUSTER_ORDER[i]));
        const observed = seats.map(seatNameOf).join(SEAT_LIST_SEPARATOR) || EMPTY_SEAT_LABEL;
        console.assert(wearsExactOrder, `header: the right cluster holds exactly ${RIGHT_CLUSTER_ORDER.join(SEAT_LIST_SEPARATOR)} — read ${observed}`);
    }

    /** @param {HTMLElement} hdr */
    function assertRightClusterGeometry(hdr) {
        const right = sanityKit.mustFind(hdr, HDR_RIGHT_SLOT, 'header');
        const { display, alignItems, justifyContent, columnGap } = getComputedStyle(right);
        const gap = parseFloat(columnGap);
        console.assert(display === HDR_RIGHT_DISPLAY, `header: the right cluster is a ${HDR_RIGHT_DISPLAY} row — read ${display}`);
        console.assert(alignItems === HDR_RIGHT_ALIGN_ITEMS, `header: the right cluster centers its seats — read ${alignItems}`);
        console.assert(justifyContent === HDR_RIGHT_ALIGN, `header: the right cluster hugs the ${HDR_RIGHT_ALIGN} edge — read ${justifyContent}`);
        console.assert(Number.isFinite(gap) && gap === HDR_RIGHT_GAP_PX, `header: the right cluster seats sit ${HDR_RIGHT_GAP_PX}px apart — read ${columnGap}`);
        assertSeatSpacing(right, gap);
    }

    /** @param {DOMRect} box @returns {number} */
    const midlineOf = box => (box.top + box.bottom) / 2;

    /** @param {HTMLElement} right @param {number} gap */
    function assertSeatSpacing(right, gap) {
        console.assert(Number.isFinite(gap) && gap >= 0, `header: seat gap must be non-negative — read ${gap}`);
        const host = right.getBoundingClientRect();
        // painted seats only — the search seat is display:none on the docked pose (header.css), a 0×0 box no midline reads
        const seats = Array.from(right.children).filter(seat => seat.getClientRects().length > 0).map(seat => seat.getBoundingClientRect());
        console.assert(seats.length > 0, `header: the right cluster paints seats to space on ${sanityKit.mode()} — read ${seats.length}`);
        assertSeatsOnMidline(seats, host);
        assertSeatGaps(seats, gap);
        assertSearchSeatPose(right, seats.length);
    }

    /** @param {HTMLElement} right @param {number} painted */
    function assertSearchSeatPose(right, painted) {
        const seat = sanityKit.mustFind(right, SEARCH_SEAT, 'search seat');
        const phone = sanityKit.mode() === 'phone';
        console.assert((seat.getClientRects().length > 0) === phone && painted === right.children.length - (phone ? 0 : 1),
            `header: #search-toggle ${phone ? 'paints on the phone' : 'hides on the docked pose'} — read ${painted} painted of ${right.children.length} on ${sanityKit.mode()}`);
    }

    /** @param {DOMRect[]} seats @param {DOMRect} host */
    function assertSeatsOnMidline(seats, host) {
        console.assert(seats.length > 0 && host.height > 0, `header: midline check requires painted seats and host height — read ${seats.length} / ${host.height}px`);
        const railMidY = midlineOf(host);
        /** @param {DOMRect} box */
        const holdsABox = ({ width, height, left, right }) => width > 0 && height > 0 && left >= 0 && right <= window.innerWidth + HDR_TOLERANCE_PX;
        /** @param {DOMRect} box */
        const onMidline = box => Math.abs(midlineOf(box) - railMidY) <= HDR_TOLERANCE_PX;
        console.assert(seats.every(holdsABox), `header: every right cluster seat paints a box inside the page width on ${sanityKit.mode()} — read ${seats.map(({ width, height, left }) => `${width.toFixed(0)}×${height.toFixed(0)} at ${left.toFixed(0)}`).join(SEAT_LIST_SEPARATOR)}`);
        console.assert(seats.every(onMidline), `header: every right cluster seat sits on the rail midline on ${sanityKit.mode()} — read ${seats.map(box => `${(midlineOf(box) - railMidY).toFixed(1)}px off`).join(SEAT_LIST_SEPARATOR)}`);
    }

    /** @param {DOMRect[]} seats @param {number} gap */
    function assertSeatGaps(seats, gap) {
        const gaps = seats.slice(1).map((r, i) => r.left - seats[i].right);
        console.assert(gaps.length > 0 && gaps.every(px => Math.abs(px - gap) <= HDR_TOLERANCE_PX),
            `header: the right cluster seats sit ${gap}px apart on ${sanityKit.mode()} — read [${gaps.map(px => px.toFixed(1)).join(', ')}]px`);
    }

    /** @param {HTMLElement} hdr */
    function assertTimerSeatSteady(hdr) {
        runTimerKit.assertSteady(sanityKit.mustFind(hdr, `${HDR_RIGHT_SLOT} .rt`, 'header'));
    }

    /** @param {HTMLElement} center @param {string} view */
    function assertCurrentView(center, view) {
        const current = center.querySelector('.view-switch [aria-current="page"]');
        console.assert(current instanceof HTMLAnchorElement && current.dataset.view === view,
            `header: the current seat names this page — ${view}`);
    }

    /** @param {HTMLElement} hdr @param {HTMLElement} center */
    function assertCentreBreath(hdr, center) {
        return headerKit.stacked(hdr) ? assertStackedLadder(hdr, center) : assertMidlineCentre(hdr, center);
    }

    /** @param {HTMLElement} hdr @param {HTMLElement} center */
    function assertMidlineCentre(hdr, center) {
        const rect = center.getBoundingClientRect();
        const mid = window.innerWidth / 2;
        const { display } = getComputedStyle(center);
        console.assert(display !== HDR_DISPLAY_NONE, `header: the centre switch paints on the rail — read display ${display}`);
        console.assert(Math.abs((rect.left + rect.right) / 2 - mid) <= HDR_TOLERANCE_PX, `header: the centre switch sits on the page midline (${mid}) — the same x on every page (read ${rect.left}–${rect.right})`);
        assertPaintedClusterClearsSwitch(sanityKit.mustFind(hdr, HDR_RIGHT_SLOT, 'header'), rect);
    }

    /** @param {HTMLElement} right @param {DOMRect} switchBox */
    function assertPaintedClusterClearsSwitch(right, switchBox) {
        console.assert(right instanceof HTMLElement && right.isConnected, 'header: assertPaintedClusterClearsSwitch requires a connected right slot');
        console.assert(switchBox.width > 0 && switchBox.right > 0, `header: centre switch box must be painted — read width ${switchBox.width}px`);
        const slotLeft = right.getBoundingClientRect().left;
        const lefts = [...right.children].filter(seat => seat.getClientRects().length > 0).map(seat => seat.getBoundingClientRect().left);
        console.assert(switchBox.right <= slotLeft + HDR_TOLERANCE_PX, `header: the centre switch clears the right cluster's slot — read center right ${switchBox.right} vs slot left ${slotLeft}`);
        console.assert(lefts.length > 0, `header: the right cluster paints a seat on ${sanityKit.mode()} — read ${lefts.length}`);
        const clusterLeft = Math.min(...lefts);
        console.assert(clusterLeft >= switchBox.right - HDR_TOLERANCE_PX, `header: the right cluster's painted edge clears the centre switch — read cluster left ${clusterLeft.toFixed(1)} vs switch right ${switchBox.right.toFixed(1)}`);
    }

    /** @param {HTMLElement} hdr @param {HTMLElement} center */
    function assertStackedLadder(hdr, center) {
        const left = sanityKit.mustFind(hdr, HDR_LEFT_SLOT, 'header'), right = sanityKit.mustFind(hdr, HDR_RIGHT_SLOT, 'header');
        const gap = parseFloat(getComputedStyle(hdr).rowGap), l = left.getBoundingClientRect(), c = center.getBoundingClientRect(), r = right.getBoundingClientRect();
        console.assert(Number.isFinite(gap) && gap > 0, `header: stacked rail must declare a positive numeric row-gap — read ${gap}`);
        console.assert([center, left, right].every(slot => getComputedStyle(slot).display !== HDR_DISPLAY_NONE),
            'header: centre, left and right must all paint in the stack — a hidden slot would read a 0-top row');
        console.assert(Math.abs(l.top - c.bottom - gap) <= HDR_TOLERANCE_PX && Math.abs(r.top - l.bottom - gap) <= HDR_TOLERANCE_PX,
            `header: the stacked rail reads ${LADDER_CLAIM} (${gap}px) — the switch leads the stack`);
    }

    /** @param {HTMLElement} hdr */
    function assertRailHeight(hdr) {
        console.assert(railHeight() === `${hdr.offsetHeight}px`,
            `header: --hdr-h is the rail's real height on ${sanityKit.mode()} — read ${railHeight()}, the rail is ${hdr.offsetHeight}px`);
    }

    // MARK: the rail's left slot — one switcher (en + fr seats, no link), the three-page contract
    const SWITCHER_SELECTOR = '.lang-switcher';
    const SWITCHER_LANGS = Object.freeze(['en', 'fr']);
    const SWITCHER_SEAT_SELECTOR = '.lang-btn';
    const LEFT_SLOT_COUNT = 1;
    const LEFT_SLOT_FORBIDDEN_LINK = 'a';
    const RETIRED_RAIL_BANS = Object.freeze([/\binstances\b/i, /←/]);

    /** @param {HTMLElement} left @returns {HTMLElement} */
    function leftSlotSwitcher(left) {
        console.assert(left instanceof HTMLElement && left.isConnected, 'left slot: leftSlotSwitcher requires a connected .hdr-left slot');
        const first = left.firstElementChild;
        if (!(first instanceof HTMLElement)) {
            const tag = first === null ? 'none' : first.tagName.toLowerCase();
            throw new Error(`left slot: the slot's first child is not the language switcher — read <${tag}>`);
        }
        console.assert(first.matches(SWITCHER_SELECTOR), `left slot: ${HDR_LEFT_SLOT} holds only ${SWITCHER_SELECTOR} — read <${first.tagName.toLowerCase()}> with class=${first.getAttribute('class')}`);
        return first;
    }

    /** @param {Element} switcher @returns {{ seats: Element[], langs: (string | null)[] }} */
    function switcherLangs(switcher) {
        console.assert(switcher instanceof Element && switcher.isConnected, 'left slot: switcherLangs requires a connected Element');
        const seats = [...switcher.querySelectorAll(SWITCHER_SEAT_SELECTOR)];
        return { seats, langs: seats.map(seat => seat.getAttribute('data-lang')) };
    }

    /** @param {HTMLElement} left @param {Element} switcher */
    function assertSwitcherSeats(left, switcher) {
        console.assert(left instanceof HTMLElement && left.isConnected, 'left slot: assertSwitcherSeats requires a connected .hdr-left slot');
        const { seats, langs } = switcherLangs(switcher);
        const have = new Set(langs);
        const oneChild = left.childElementCount === LEFT_SLOT_COUNT;
        const oneSeatPerLang = seats.length === SWITCHER_LANGS.length && SWITCHER_LANGS.every(lang => have.has(lang));
        console.assert(SWITCHER_LANGS.length > 0 && oneChild && oneSeatPerLang,
            `left slot: ${HDR_LEFT_SLOT} holds one ${SWITCHER_SELECTOR} with ${SWITCHER_LANGS.join('+')} seats — read ${left.childElementCount} child(ren), ${seats.length} seat(s) [${langs.join(', ')}]`);
    }

    /** @param {HTMLElement} rail @param {HTMLElement} left */
    function assertNoRetiredBackLink(rail, left) {
        console.assert(rail instanceof HTMLElement && left instanceof HTMLElement && rail.isConnected && rail.contains(left), 'left slot: assertNoRetiredBackLink requires the connected rail and its .hdr-left slot');
        const railText = (rail.textContent ?? '').trim();
        console.assert(railText.length > 0, 'left slot: the <header> carries visible text');
        console.assert(RETIRED_RAIL_BANS.length > 0 && LEFT_SLOT_FORBIDDEN_LINK.length > 0, 'left slot: the bans are non-empty');
        const link = left.querySelector(LEFT_SLOT_FORBIDDEN_LINK);
        const retiredMatch = RETIRED_RAIL_BANS.map(pattern => railText.match(pattern)?.[0]).find(Boolean);
        console.assert(!link && !retiredMatch, `left slot: no back link, arrow, or outdated Instances label rides <header> — link=${link}, match=${retiredMatch}`);
    }

    function checkLeftSlot() {
        const rail = sanityKit.mustFind(document, 'header.hdr', 'header');
        const left = sanityKit.mustFind(rail, HDR_LEFT_SLOT, 'header');
        const switcher = leftSlotSwitcher(left);
        assertSwitcherSeats(left, switcher);
        assertNoRetiredBackLink(rail, left);
        console.log('OK: checkLeftSlot');
    }

    // ── Sanity: the log copy button goes through the shared clipboard dialect (API with an
    // execCommand fallback), so it survives insecure origins instead of throwing on a missing API.
    async function checkLogCopyButton() {
        const host = document.createElement('div');
        content.appendChild(host);
        let wrote = null;
        try {
            host.innerHTML = '<div class="log-bubble"><div class="log-bubble-content">copy me</div>' +
                '<button class="log-copy-btn">copy</button></div>';
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: { writeText: t => { wrote = t; return Promise.resolve(); } }
            });
            const btn = host.querySelector('.log-copy-btn');
            btn.click();
            await new Promise(r => setTimeout(r, 0));
            console.assert(wrote === 'copy me', 'copy: the tap writes the log text through OpenLoopBubble.copyText');
            console.assert(btn.classList.contains('copied'), 'copy: a successful write flashes the copied state');
        } finally {
            delete navigator.clipboard;
            host.remove();
        }
        console.log('OK: checkLogCopyButton');
    }

    async function checkCountdownChip() {
        const realFetch = window.fetch;
        const savedChip = countdownChip;
        let calls = 0, deadPoll = false;
        window.fetch = /** @type {typeof fetch} */ (/** @type {unknown} */ ((/** @type {RequestInfo | URL} */ url) => {
            if (String(url).includes('/api/instances')) calls += 1;
            return deadPoll
                ? Promise.reject(new Error('network down'))
                : Promise.resolve({ ok: true, json: () => Promise.resolve({ instances: [] }) });
        }));
        const host = document.createElement('div');
        host.innerHTML = '<button type="button" class="countdown-chip" aria-label="Refresh now"><svg></svg><span class="countdown-chip-digits">--</span></button>';
        document.body.append(host);
        const chipEl = host.firstElementChild;
        const digitsEl = chipEl ? chipEl.querySelector('.countdown-chip-digits') : null;
        if (!(chipEl instanceof HTMLButtonElement) || !(digitsEl instanceof HTMLElement)) throw new Error('app sanity: chip fixture malformed');
        const realSetInterval = window.setInterval;
        let tickFn = /** @type {() => void} */ (() => {});
        window.setInterval = fn => { tickFn = /** @type {() => void} */ (fn); return 0; };
        countdownChip = makeCountdownChip(chipEl, digitsEl, { held: false });
        try {
            console.assert(digitsEl.textContent === instancePollSeconds + 's', 'chip: start paints the full period');
            for (let i = 0; i < instancePollSeconds; i += 1) tickFn();
            console.assert(calls === 1, 'chip: one period fires exactly one poll — got ' + calls);
            await new Promise(r => setTimeout(r, 0));
            console.assert(digitsEl.textContent === instancePollSeconds + 's' && !chipEl.classList.contains('is-failed'),
                'chip: a good poll repaints the full period');
            deadPoll = true;
            for (let i = 0; i < instancePollSeconds; i += 1) tickFn();
            await new Promise(r => setTimeout(r, 0));
            console.assert(chipEl.classList.contains('is-failed') && digitsEl.textContent === '--',
                'chip: a dead poll wears the failed pose (danger ink, digits --)');
            countdownChip.reset();
            console.assert(!chipEl.classList.contains('is-failed') && digitsEl.textContent === instancePollSeconds + 's',
                'chip: reset repaints and clears the failure');
        } finally {
            window.setInterval = realSetInterval;
            window.fetch = realFetch;
            countdownChip = savedChip;
            countdownChip.reset();
            host.remove();
        }
        console.log('OK: checkCountdownChip');
    }

    // one wiring check — the counting grammar lives once, in runningbadge.js's own ISOLATED_RUN suite
    function checkRunningBadge() {
        const badge = document.getElementById('running-badge'), count = document.getElementById('running-count');
        if (!(badge instanceof HTMLElement) || !(count instanceof HTMLElement)) throw new Error('app sanity: #running-badge fixture malformed');
        runningBadge.update([{ path: '/a', state: { activeRunningWorkflows: 1 }, manualActive: 1, runningGraphRuns: 1 }]);
        console.assert(count.textContent === '3' && badge.classList.contains('is-running'),
            'running badge: pushed instances paint #running-count + the live pose');
        runningBadge.update([]);
        console.assert(count.textContent === '0' && !badge.classList.contains('is-running'),
            'running badge: an empty fleet repaints the dormant pose');
        console.log('OK: checkRunningBadge');
    }

    // one wiring check — the poses/tick live once, in runtimer.js's own ISOLATED_RUN suite
    function checkRunTimer() {
        const row = `<div class="log-entry">${runTimerKit.html({ took: 150 })}</div>`;
        console.assert(row.includes('rt is-settled') && row.includes('>3m<'),
            'run timer: log rows read the kit wording — the raw-seconds straggler (took 150s) is dead');
        console.assert(runTimerKit.html({ took: null }).includes('is-idle'),
            'run timer: a null took reads the honest dash');
        console.log('OK: checkRunTimer');
    }

    // one wiring check — the header seat's feed derivation + the open-editor hold; poses live in runtimer.js's own suite
    function checkFleetSeatWiring() {
        const seat = document.getElementById('running-timer');
        if (!(seat instanceof HTMLElement)) throw new Error('app sanity: #running-timer fixture malformed');
        console.assert(seatEpochMs([{ runningSinceUnixMs: 3000 }, { runningSinceUnixMs: 2000 }]) === 2000,
            'fleet seat: the home header reads the fleet min — the engine\'s streak, not the newest run');
        console.assert(seatEpochMs([{}, { runningSinceUnixMs: null }]) === null,
            'fleet seat: nothing running → null epoch — absent and null fields both read the dash, never 0');
        mountFleetSeat(seat, 2000);
        console.assert(seat.getAttribute('data-epoch-ms') === '2000' && seat.classList.contains('is-live'),
            'fleet seat: the header seat arms the kit live pose');
        checkEditorHoldKeepsReading(seat);
        mountFleetSeat(seat, null);
        console.assert(seat.classList.contains('is-idle') && seat.getAttribute('data-epoch-ms') === null,
            'fleet seat: an emptied fleet settles to the honest dash (no stale-epoch resurrection)');
        console.log('OK: checkFleetSeatWiring');
    }

    // the open-editor early return skips the whole feed — the seat holds its last reading (status, not content)
    /** @param {HTMLElement} seat */
    function checkEditorHoldKeepsReading(seat) {
        const realFetch = window.fetch;
        const savedEditor = currentInlineEditor;
        let calls = 0;
        window.fetch = /** @type {typeof fetch} */ (/** @type {unknown} */ ((/** @type {RequestInfo | URL} */ url) => {
            if (String(url).includes('/api/instances')) calls += 1; // the seat's feed only — refreshIdeasEngine rides even the early return, by design
            return Promise.resolve({ ok: true, json: () => Promise.resolve({ instances: [] }) });
        }));
        currentInlineEditor = /** @type {HTMLElement} */ (/** @type {unknown} */ (true)); // truthy — the guard asks exactly one question
        try {
            fetchInstances(true); // auto-refresh path
            console.assert(calls === 0 && seat.getAttribute('data-epoch-ms') === '2000',
                'fleet seat: an open editor skips the feed — the seat keeps its last reading, never panics to the dash');
        } finally {
            currentInlineEditor = savedEditor;
            window.fetch = realFetch;
        }
    }

    // MARK: the count's feed — this page's own poll is the one arrow no string pin can see
    const PROBE_UNREAD = 7;
    const COUNT_SEAT = 'nav.view-switch a[data-view="notifications"]';
    const SPOKEN_COUNT = `Notifications — ${PROBE_UNREAD} unread`;
    const PROBE_STATE = [false, String(PROBE_UNREAD), SPOKEN_COUNT];
    const REST_STATE = [true, '', null];
    const ENGINE_FLAG = { paused: false };
    const ENGINE_FLAG_ROAD = '/api/ideas/engine';
    const PROBE_FLEET = { instances: [{ path: '/probe', unreadNotifications: PROBE_UNREAD }] };
    const FLEET_WITHOUT_UNREAD = { instances: [{ path: '/probe' }] };
    const CHIP_FAILED_CLASS = 'is-failed';
    const HTTP_OK = 200;

    /** @param {object} payload @returns {typeof fetch} */
    function fleetRoad(payload) {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ ((/** @type {RequestInfo | URL} */ url) => {
            const body = String(url).includes(ENGINE_FLAG_ROAD) ? ENGINE_FLAG : payload;
            return Promise.resolve({ ok: true, status: HTTP_OK, json: async () => body });
        }));
    }

    /** @param {object} payload @param {() => Promise<void>} body */
    async function withFleetRoad(payload, body) {
        const doorFetch = window.fetch;
        window.fetch = fleetRoad(payload);
        try { await body(); } finally { window.fetch = doorFetch; }
    }

    /** @param {() => Promise<void>} body */
    async function withContentKept(body) {
        if (!(content instanceof HTMLElement)) throw new Error('app sanity: #content missing — the door paints its poses there');
        const pose = content.innerHTML;
        try { await body(); } finally { content.innerHTML = pose; }
    }

    /** @returns {HTMLElement} */
    function countSeat() {
        const seat = document.querySelector(COUNT_SEAT);
        if (!(seat instanceof HTMLElement)) throw new Error(`app sanity: ${COUNT_SEAT} missing — the count has nowhere to live`);
        return seat;
    }

    /** @returns {string} */
    function countState() {
        const seat = countSeat();
        const count = seat.querySelector('.vs-count');
        if (!(count instanceof HTMLElement)) throw new Error('app sanity: .vs-count missing — the count markup is required, not an optional skin');
        return JSON.stringify([count.hidden, count.textContent, seat.getAttribute('aria-label')]);
    }

    /** @param {unknown[]} state @param {string} claim */
    function assertCountState(state, claim) {
        const read = countState();
        console.assert(read === JSON.stringify(state), `count feed: ${claim} — read ${read}`);
    }

    async function checkCountFeed() {
        await assertThePollReachesTheSeat();
        await assertABrokenContractHoldsTheReading();
        await assertTheProbeLeavesNoCount();
        console.log('OK: checkCountFeed');
    }

    async function assertThePollReachesTheSeat() {
        console.assert(!currentInlineEditor && expandedInstances.size === 0,
            'count feed: the poll guard is clear — an open editor or an expanded cell would hold the whole feed, and the probe would prove nothing');
        await withContentKept(() => withFleetRoad(PROBE_FLEET, async () => {
            await fetchInstances(true);
            assertCountState(PROBE_STATE, 'the page\'s own poll reaches the seat with the fleet\'s count');
        }));
    }

    async function assertABrokenContractHoldsTheReading() {
        await withContentKept(() => withFleetRoad(FLEET_WITHOUT_UNREAD, async () => {
            try {
                await fetchInstances(true);
                console.assert(chipBtn.classList.contains(CHIP_FAILED_CLASS),
                    'count feed: a broken count contract lands on the chip\'s failed pose — never a silent blank');
                assertCountState(PROBE_STATE, 'the last honest reading holds until the next good payload');
            } finally { countdownChip.reset(); }
        }));
    }

    async function assertTheProbeLeavesNoCount() {
        viewSwitchKit.countUnread(document, { instances: [] });
        await viewSwitchKit.settled();
        assertCountState(REST_STATE, 'the probe count is gone — the seat reads plain Notifications again');
        runningBadge.update([]);
        mountFleetSeat(fleetSeat, null);
    }

    // in run order — awaited one by one
    const SANITY_CHECKS = [
        checkCountdownChip, checkRunningBadge, checkRunTimer, checkFleetSeatWiring, checkBindArmedDelete,
        checkIdeaRowMarkup, checkIdeaDraftPersistence, checkIdeaSeatRestore, checkIdeaDragHeight,
        checkIdeaWheelRule, checkIdeaFiveLineComposer,
        checkIdeaSubmitTransitions, checkIdeaSavedFace, checkIdeaDiscardTransitions, checkExpandedCellsSurviveRender,
        checkHighlightMatchEscapes, checkPathSelectorEscapes, checkDelegatedInstanceActions,
        checkKitSeatMarkup, checkCellSeat, checkCellRooms, checkCellSheet, checkProjectTiles, checkProjectSearch, checkProjectArrival, checkHeaderSeat, checkHeaderRooms, checkHeaderExtRooms, checkHeaderSheet, checkHeaderContract, checkLeftSlot,
        checkCountFeed, checkViewSwitch,
        checkLogCopyButton, checkEngineToolbar,
        checkIdeasCellToggle, checkArrowIsolation,
    ];

    // TODO(harness): workflow-log.js and graph.js still call sanityKit.run() with their own non-twin lists (bookended awaits + seats.runSanityChecks()); migrating them to the door is a separate change.
    // MARK: the door — sanity.js paints the face and runs the opening; this page settles its own chrome, names the seat and hands over its list
    /** @param {DoorState} state */
    function restSanityChrome(state) {
        chipBtn.title = state.chipTitle;
        ideasEngineSeat.hidden = true;
        tileRail.hidden = true;
        headerKit.setOpen(filterRow(), false);
        filterStatus().hidden = true;
        filterEmpty().hidden = true;
    }

    /** @returns {typeof fetch} */
    function hermeticFetch() {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ (() => Promise.resolve({
            ok: true, status: 200, json: async () => ({ instances: [] })
        })));
    }

    const DOOR_SPEC = { seat: '#content', rest: restSanityChrome, stub: hermeticFetch, checks: SANITY_CHECKS };

    wireHeaderSeats();
    bindTileRail();
    bindProjectFilter();
    if (sanityDoorOpen) sanityKit.door(DOOR_SPEC); else fetchInstances();

    // ── Sanity: search must not lie about collapsed parent/Global sections — run with #sanity-search.
    // Builds a synthetic picker (parentInstanceData pre-seeded, no network); asserts throw → the run stops there.
    async function runSearchSanity() {
        const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
        const GLOBAL = '/global-share';
        parentInstanceData[GLOBAL] = {
            workflows: [
                { id: 'deploy-checklist', name: 'Deploy checklist', desc: '' },
                { id: 'code-review', name: 'Code review', desc: '' }
            ]
        };
        const host = document.createElement('div');
        host.style.display = 'none';
        host.innerHTML = `
            <div class="persona-selector-wrapper">
                <input class="selector-search" value="">
                <div class="picker-tab active" data-tab="workflows">Workflows</div>
                <div class="picker-panel picker-workflows-panel">
                    <div class="persona-selector-item workflow-selector-item" data-workflow-id="local-alpha"><div class="persona-selector-info"><div class="persona-selector-name-row"><span class="persona-selector-name">Alpha local</span></div></div></div>
                    <div class="persona-selector-item workflow-selector-item" data-workflow-id="local-beta"><div class="persona-selector-info"><div class="persona-selector-name-row"><span class="persona-selector-name">Beta local</span></div></div></div>
                    ${renderParentSectionsHtml([GLOBAL], 'workflows', '/proj')}
                </div>
            </div>`;
        document.body.appendChild(host);
        // Mirror the picker's real click delegation (openPersonaSelector).
        const wrapper = host.firstElementChild;
        host.addEventListener('click', e => {
            const header = e.target.closest('.parent-section-header');
            if (header) {
                e.stopPropagation();
                togglePickerParentSection(header, wrapper, '/proj', 'self-workflow');
            }
        });
        const search = wrapper.querySelector('.selector-search');
        const header = () => wrapper.querySelector('.parent-section-header');
        const item = id => Array.from(wrapper.querySelectorAll('.persona-selector-item'))
            .find(i => i.dataset.workflowId === id);
        try {
            // 1. Query matches only the global item; section was collapsed+unloaded.
            search.value = 'deploy';
            applySelectorFilter(wrapper);
            assert(!wrapper.querySelector('.selector-no-results'), 'message must be suppressed while global section is unloaded');
            assert(header().getAttribute('aria-expanded') === 'true', 'collapsed section must auto-expand on search');
            console.log('OK. SANITY search checkpoint 1 — message suppressed while Global section unloaded');
            // 2. Cache-hit fetch resolves in a microtask; the toggle re-filters itself.
            await new Promise(r => setTimeout(r, 0));
            const hit = item('deploy-checklist');
            assert(hit && hit.style.display !== 'none', 'global match must be visible after auto-expand');
            assert(hit && hit.querySelector('mark'), 'global match must be highlighted');
            assert(!wrapper.querySelector('.selector-no-results'), 'no false message with a visible match');
            console.log('OK. SANITY search checkpoint 2 — auto-expand made match visible + highlighted');
            // 3. Everything loaded, nothing matches anywhere → verdict is truthful.
            search.value = 'zzz';
            applySelectorFilter(wrapper);
            const verdict = wrapper.querySelector('.selector-no-results');
            assert(verdict && verdict.textContent.indexOf('No matching') !== -1, 'truthful message when nothing matches anywhere');
            console.log('OK. SANITY search checkpoint 3 — truthful message when nothing matches anywhere');
            // 4. Clearing keeps sections expanded — never auto-collapse.
            search.value = '';
            applySelectorFilter(wrapper);
            assert(!wrapper.querySelector('.selector-no-results'), 'message removed on clear');
            assert(header().getAttribute('aria-expanded') === 'true', 'section must stay expanded after clear');
            assert(Array.from(wrapper.querySelectorAll('.persona-selector-item')).every(i => i.style.display !== 'none'), 'all items visible after clear');
            console.log('OK. SANITY search checkpoint 4 — cleared query keeps section expanded, all items visible');
            console.log('OK: runSearchSanity');
        } catch (err) {
            console.error('FAIL: runSearchSanity — ' + err.message);
        } finally {
            host.remove();
            delete parentInstanceData[GLOBAL];
        }
    }

    if (location.hash === '#sanity-search') runSearchSanity();
});
