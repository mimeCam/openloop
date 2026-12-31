(function() {
    var params = new URLSearchParams(window.location.search);
    var instancePath = params.get('instance');
    var personaId = params.get('persona');
    var personaName = params.get('name') || personaId;

    var baseUrl = '/api/instances/' + encodeURIComponent(instancePath) + '/personas/' + encodeURIComponent(personaId) + '/knowledge';

    var SAVE_RESET_MS = 1500;
    var SAVE_FAIL_RESET_MS = 3000;

    var placeholder = window.OpenLoopPlaceholder;
    if (!placeholder) throw new Error('files: placeholder.js failed to load — the quiet moments are required wiring, not an optional skin');

    if (typeof ace === 'undefined') throw new Error('files: vendor/ace/ace.js failed to load — the editor needs the bundled build');

    var editor = null;
    var currentFile = null;
    var loadedContent = '';
    var isDirty = false;
    var isNewFile = false;
    var files = [];

    document.getElementById('personaTag').textContent = personaName;
    var shortInstance = instancePath ? instancePath.split('/').pop() : '';
    document.getElementById('instanceTag').textContent = shortInstance;

    function initEditor() {
        editor = ace.edit('ace-editor');
        editor.setTheme('ace/theme/chrome');
        editor.setOption('fontSize', 14);
        editor.setOption('fontFamily', "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, Monaco, monospace");
        editor.setOption('showPrintMargin', false);
        editor.setOption('wrap', true);
        editor.setOption('highlightActiveLine', true);
        editor.session.setMode('ace/mode/markdown');
        editor.session.setUseWorker(false);

        editor.on('change', function() {
            updateDirtyState();
        });
    }

    function updateDirtyState() {
        if (!editor) return;
        var current = editor.getValue();
        isDirty = (current !== loadedContent);

        var saveBar = document.getElementById('saveBar');

        if (isDirty) {
            saveBar.classList.add('visible');
            document.title = '\u2022 ' + (currentFile || 'untitled') + ' \u2014 Knowledge files';
        } else {
            saveBar.classList.remove('visible');
            if (currentFile) {
                document.title = currentFile + ' \u2014 Knowledge files';
            } else {
                document.title = 'Knowledge files';
            }
        }

        editor.resize();
    }

    function setModeForFile(filename) {
        if (!editor) return;
        var ext = filename.split('.').pop().toLowerCase();
        var modeMap = {
            'md': 'ace/mode/markdown',
            'txt': 'ace/mode/text',
            'json': 'ace/mode/json',
            'yaml': 'ace/mode/yaml',
            'yml': 'ace/mode/yaml',
            'xml': 'ace/mode/xml',
            'html': 'ace/mode/html',
            'css': 'ace/mode/css',
            'js': 'ace/mode/javascript',
            'ts': 'ace/mode/typescript',
            'py': 'ace/mode/python',
            'sh': 'ace/mode/sh'
        };
        editor.session.setMode(modeMap[ext] || 'ace/mode/markdown');
    }

    function updateStates() {
        var noFilesState = document.getElementById('noFilesState');
        var editorEmpty = document.getElementById('editorEmpty');
        var sidebar = document.getElementById('sidebar');
        var aceEl = document.getElementById('ace-editor');
        var saveBar = document.getElementById('saveBar');

        if (files.length === 0 && !currentFile) {
            noFilesState.style.display = '';
            editorEmpty.style.display = 'none';
            sidebar.classList.add('hidden');
            aceEl.style.display = 'none';
            saveBar.classList.remove('visible');
            return;
        }

        noFilesState.style.display = 'none';
        sidebar.classList.remove('hidden');
        aceEl.style.display = '';
        saveBar.style.display = '';

        if (!currentFile) {
            editorEmpty.style.display = '';
            aceEl.style.display = 'none';
            saveBar.classList.remove('visible');
        } else {
            editorEmpty.style.display = 'none';
            aceEl.style.display = '';
            if (editor) editor.resize();
        }
    }

    async function loadFileList() {
        try {
            var response = await fetch(baseUrl);
            if (!response.ok) throw new Error('Failed to load files');
            var data = await response.json();
            // FilesListResponse { files: [...] } (FilesHandler.swift) — a malformed body is a dead fetch, never a silent empty shelf
            if (!Array.isArray(data.files)) throw new Error('Server sent a malformed file list.');
            files = data.files;
        } catch (err) {
            console.error('Failed to load file list:', err);
            showListError(err);
            return;
        }
        paintNoFilesState(); // a fail pose may be showing — repaint the empty pose
        renderFileList();
        updateStates();
    }

    function showListError(err) {
        files = [];
        var host = document.getElementById('noFilesState');
        host.innerHTML = placeholder.html({
            pose: 'fail',
            title: 'Failed to load files',
            msg: err instanceof Error ? err.message : String(err),
            action: { label: 'Retry' }
        });
        // TODO: no loading pose for the list fetch — a fast local fetch never earns a theatre beat (UX spec §1)
        host.querySelector('.placeholder-action').addEventListener('click', loadFileList);
        document.getElementById('editorEmpty').style.display = 'none';
        document.getElementById('sidebar').classList.add('hidden');
        document.getElementById('ace-editor').style.display = 'none';
        document.getElementById('saveBar').classList.remove('visible');
    }

    // the empty poses — painted by JS (the kit is a string factory), then toggled by updateStates()
    function paintNoFilesState() {
        var host = document.getElementById('noFilesState');
        host.innerHTML = placeholder.html({
            pose: 'empty',
            icon: folderIcon(),
            title: 'No knowledge files yet',
            hints: [
                'Add knowledge files that this persona can reference.',
                'Creates <code>AGENTS.md</code> as a starting point for this persona.'
            ],
            action: { label: '✦ Initialize Knowledge', cls: 'btn init-knowledge-btn', attrs: 'id="initKnowledgeBtn" data-tone="accent"' } // the empty page's one go — the kit's raised fill rides the action slot
        });
        host.querySelector('#initKnowledgeBtn').addEventListener('click', function() {
            createNewFile('AGENTS.md');
        });
    }

    function paintEditorEmpty() {
        document.getElementById('editorEmpty').innerHTML = placeholder.html({
            pose: 'empty',
            icon: arrowLeftIcon(),
            title: 'Select a file to edit',
            hints: ['Choose a file from the sidebar, or create a new one.']
        });
    }

    function folderIcon() {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
    }

    function arrowLeftIcon() {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>';
    }

    function renderFileList() {
        var listEl = document.getElementById('fileList');
        listEl.innerHTML = files.map(function(name) {
            const active = name === currentFile ? ' active' : '';
            return `<div class="file-item${active}" data-file="${esc(name)}">` +
                `<span class="file-name">${esc(name)}</span>` +
                `<button class="btn file-delete-btn" data-tone="danger" data-size="xs" data-file="${esc(name)}" title="Delete">\u00D7</button>` +
                `</div>`;
        }).join('');

        listEl.querySelectorAll('.file-item').forEach(function(item) {
            item.addEventListener('click', function(e) {
                if (e.target.classList.contains('file-delete-btn')) return;
                selectFile(item.dataset.file);
            });
        });

        listEl.querySelectorAll('.file-delete-btn').forEach(function(btn) {
            btn.addEventListener('click', function(e) {
                e.stopPropagation();
                confirmDelete(btn.dataset.file, btn.closest('.file-item'));
            });
        });
    }

    async function selectFile(filename) {
        console.assert(editor, 'selectFile: the editor must be alive — a file loads into it');
        if (currentFile === filename && !isNewFile) return;
        currentFile = filename;
        isNewFile = false;

        document.querySelectorAll('.file-item').forEach(function(el) {
            el.classList.toggle('active', el.dataset.file === filename);
        });

        updateStates();

        try {
            var response = await fetch(baseUrl + '/' + encodeURIComponent(filename));
            if (!response.ok) throw new Error('Failed to read file');
            var content = await response.text();
            loadedContent = content;
            editor.setValue(content, -1);
            setModeForFile(filename);
            updateDirtyState();
            document.title = filename + ' \u2014 Knowledge files';
        } catch (err) {
            console.error('Failed to load file:', err);
        }
    }

    async function saveFile() {
        if (!isDirty && !isNewFile) return;

        var saveBtn = document.getElementById('saveBtn');
        var filename = currentFile;

        if (!filename) return;
        console.assert(editor, 'saveFile: saving rides the editor’s content — it must be alive');

        saveBtn.disabled = true;      // the kit contract: .busy always rides disabled
        saveBtn.classList.add('busy');
        saveBtn.textContent = 'Saving...';

        try {
            var content = editor.getValue();
            var response = await fetch(baseUrl + '/' + encodeURIComponent(filename), {
                method: 'PUT',
                headers: { 'Content-Type': 'text/plain' },
                body: content
            });

            if (!response.ok) throw new Error('Failed to save');

            loadedContent = content;
            isDirty = false;
            isNewFile = false;

            saveBtn.disabled = false;
            saveBtn.classList.remove('busy');
            saveBtn.textContent = 'Saved \u2713'; // results are label swaps, never repaints
            document.title = filename + ' \u2014 Knowledge files';

            setTimeout(function() {
                saveBtn.textContent = 'Save';
                document.getElementById('saveBar').classList.remove('visible');
            }, SAVE_RESET_MS);

            await loadFileList();
        } catch (err) {
            console.error('Failed to save:', err);
            saveBtn.disabled = false;
            saveBtn.classList.remove('busy');
            saveBtn.textContent = 'Save failed \u2014 retry';
            setTimeout(function() {
                saveBtn.textContent = 'Save';
                isDirty = true;
                document.getElementById('saveBar').classList.add('visible');
            }, SAVE_FAIL_RESET_MS);
        }
    }

    function showNewFileInline() {
        var container = document.getElementById('newFileInline');
        container.innerHTML =
            `<div class="new-file-inline">` +
            `<input type="text" id="newFileInput" class="field" placeholder="filename.md" />` +
            `<button class="btn confirm-btn" data-tone="accent" data-size="xs" id="newFileConfirm">\u2713</button>` +
            `<button class="btn cancel-btn" data-size="xs" id="newFileCancel">\u00D7</button>` +
            `</div>`;

        var input = document.getElementById('newFileInput');
        var confirmBtn = document.getElementById('newFileConfirm');
        var cancelBtn = document.getElementById('newFileCancel');

        input.focus();

        function doConfirm() {
            var filename = input.value.trim();
            if (!filename) return;
            if (filename.includes('/')) return;
            createNewFile(filename);
            container.innerHTML = '';
        }

        function doCancel() {
            container.innerHTML = '';
        }

        input.addEventListener('keydown', function(e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                doConfirm();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                doCancel();
            }
        });

        confirmBtn.addEventListener('click', doConfirm);
        cancelBtn.addEventListener('click', doCancel);
    }

    function createNewFile(filename) {
        console.assert(editor, 'createNewFile: the editor must be alive to host the new file');
        currentFile = filename;
        isNewFile = true;
        loadedContent = '';
        isDirty = true;

        if (!files.includes(filename)) files.push(filename);

        document.getElementById('noFilesState').style.display = 'none';
        document.getElementById('editorEmpty').style.display = 'none';
        document.getElementById('sidebar').classList.remove('hidden');
        document.getElementById('ace-editor').style.display = '';

        renderFileList();

        editor.setValue('', -1);
        setModeForFile(filename);
        document.title = '\u2022 ' + filename + ' \u2014 Knowledge files';
        updateDirtyState();
        editor.focus();
        editor.resize();
    }

    function confirmDelete(filename, itemEl) {
        console.assert(itemEl, 'confirmDelete: the list ✕ always sits inside its file row');
        var existing = document.querySelector('.file-delete-confirm');
        if (existing) existing.remove();

        var confirmEl = document.createElement('div');
        confirmEl.className = 'file-delete-confirm';
        confirmEl.innerHTML =
            `<span>Delete ${esc(filename)}?</span>` +
            `<button class="btn del-confirm-yes" data-tone="danger" data-size="sm">Delete</button>` +
            `<button class="btn del-confirm-no" data-size="sm">Cancel</button>`;

        itemEl.style.display = 'none';
        itemEl.parentNode.insertBefore(confirmEl, itemEl.nextSibling);

        confirmEl.querySelector('.del-confirm-yes').addEventListener('click', function(e) {
            e.stopPropagation();
            doDelete(filename);
            confirmEl.remove();
            itemEl.remove();
        });

        confirmEl.querySelector('.del-confirm-no').addEventListener('click', function(e) {
            e.stopPropagation();
            confirmEl.remove();
            itemEl.style.display = '';
        });
    }

    async function doDelete(filename) {
        try {
            var response = await fetch(baseUrl + '/' + encodeURIComponent(filename), {
                method: 'DELETE'
            });
            if (!response.ok && response.status !== 404) throw new Error('Failed to delete');

            if (currentFile === filename) {
                currentFile = null;
                loadedContent = '';
                editor.setValue('', -1);
                isNewFile = false;
                isDirty = false;
                document.getElementById('saveBar').classList.remove('visible');
            }
            await loadFileList();
        } catch (err) {
            console.error('Failed to delete file:', err);
        }
    }

    document.getElementById('saveBtn').addEventListener('click', saveFile);

    document.getElementById('newFileBtn').addEventListener('click', showNewFileInline);

    document.addEventListener('keydown', function(e) {
        if ((e.metaKey || e.ctrlKey) && e.key === 's') {
            e.preventDefault();
            saveFile();
        }
    });

    window.addEventListener('beforeunload', function(e) {
        if (isDirty) {
            e.preventDefault();
            e.returnValue = '';
        }
    });

    // ── Sanity: the button-kit seat flip is paint-only — every seat keeps its identity hooks (app.js precedent) ──
    const BUNDLED_FACE_PROBES = ['400 16px Inter', '400 16px "JetBrains Mono"'];
    const ACE_PROBE_HEIGHT = '200px';
    const ACE_MODE_SETTLE_TIMEOUT_MS = 3000;
    const SANITY_CHECKS = [checkNewFileSeats, checkListDeleteSeats, checkInitActionSeat, checkBundledFaces, checkBundledAce];

    async function runFileSanityChecks() {
        for (const check of SANITY_CHECKS) await check();
        console.log('All files sanity checks passed.');
    }

    async function checkBundledFaces() {
        for (const probe of BUNDLED_FACE_PROBES) await document.fonts.load(probe);
        const missing = BUNDLED_FACE_PROBES.filter(probe => !document.fonts.check(probe));
        console.assert(missing.length === 0,
            `offline: bundled faces must resolve — fonts.css or a woff2 is missing: ${missing.join(', ')}`);
        console.log('OK: bundled faces (Inter · JetBrains Mono)');
    }

    async function checkBundledAce() {
        const probe = await markdownProbe();
        assertMarkdownMode(probe);
        probe.destroy();
        probe.container.remove();
        console.log('OK: bundled ace (markdown mode · worker off)');
    }

    async function markdownProbe() {
        const host = document.createElement('div');
        host.style.height = ACE_PROBE_HEIGHT;
        document.body.appendChild(host);
        const probe = ace.edit(host);
        probe.session.setUseWorker(false);
        await modeSettled(probe);
        return probe;
    }

    /** @param {{ session: { on: (e: string, f: () => void) => void, setMode: (m: string) => void } }} probe */
    function modeSettled(probe) {
        return new Promise(function (resolve) {
            probe.session.on('changeMode', resolve);
            probe.session.setMode('ace/mode/markdown');
            setTimeout(resolve, ACE_MODE_SETTLE_TIMEOUT_MS);
        });
    }

    /** @param {{ session: { getMode: () => { $id: string }, getUseWorker: () => boolean } }} probe */
    function assertMarkdownMode(probe) {
        console.assert(probe.session.getMode().$id === 'ace/mode/markdown',
            `offline: vendor/ace must resolve mode-markdown.js — read ${probe.session.getMode().$id}`);
        console.assert(probe.session.getUseWorker() === false,
            'offline: the worker stays off — no worker-*.js is vendored');
    }

    /** @returns {typeof fetch} */
    function hermeticFetch() {
        return /** @type {typeof fetch} */ (/** @type {unknown} */ (function () {
            return Promise.resolve({ ok: false, status: 404 });
        }));
    }

    function restSanityChrome() {
        document.getElementById('saveBar').classList.remove('visible');
    }

    function checkNewFileSeats() {
        showNewFileInline();
        const inline = document.getElementById('newFileInline').innerHTML;
        console.assert(inline.includes('class="btn confirm-btn" data-tone="accent" data-size="xs"') &&
            inline.includes('class="btn cancel-btn" data-size="xs"'),
            'kit seats: the new-file pair is accent xs + calm xs — commit reads, cancel whispers');
        const save = document.getElementById('saveBtn');
        console.assert(save.className === 'btn save-btn' && save.dataset.tone === 'accent',
            'kit seats: Save is the light room\'s one raised accent (purple, by design)');
        console.log('OK: new-file + save kit seats');
    }

    function checkListDeleteSeats() {
        files = ['a.md'];
        renderFileList();
        const del = document.querySelector('.file-delete-btn');
        console.assert(del && del.dataset.tone === 'danger' && del.dataset.size === 'xs',
            'kit seats: the file ✕ is danger xs — red arrives as intent (hover), never decorates the list');
        confirmDelete('a.md', document.querySelector('.file-item'));
        const row = document.querySelector('.file-delete-confirm');
        console.assert(row && row.querySelector('.del-confirm-yes').dataset.tone === 'danger' &&
            !row.querySelector('.del-confirm-no').dataset.tone,
            'kit seats: the confirm pair is danger sm + calm sm — no solid-red blocks in a text list');
        console.log('OK: list-delete kit seats');
    }

    function checkInitActionSeat() {
        paintNoFilesState();
        const btn = document.querySelector('#initKnowledgeBtn');
        console.assert(btn && btn.classList.contains('placeholder-action') && btn.classList.contains('btn') &&
            btn.dataset.tone === 'accent',
            'kit seats: Initialize Knowledge rides the action slot as the kit accent — the empty page\'s one glow');
        console.log('OK: init-knowledge kit seat');
    }

    const ISOLATED_RUN = false; // flip to true to run sanity checks in DevTools
    if (ISOLATED_RUN) { runFileSanityChecks(); return; }

    const sanityKit = window.OpenLoopSanity;
    if (!sanityKit) throw new Error('files: sanity.js failed to load — the door is required wiring, not an optional skin');
    if (new URLSearchParams(window.location.search).has('sanity')) {
        console.assert(typeof sanityKit.door === 'function', 'files: sanity.js carries the door — the page cannot fall back to its own loop');
        sanityKit.door({
            seat: '#sanity-seat',
            rest: restSanityChrome,
            stub: hermeticFetch,
            checks: SANITY_CHECKS,
        });
        return;
    }

    initEditor();
    paintEditorEmpty(); // painted once — updateStates() toggles it thereafter
    loadFileList();
})();
