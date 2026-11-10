/* ===== CP07 single-file build (generated from CP06-UPDATED-EXISTING-UIBUILDER) =====
 * Contains, in order: addendum2-wizard.js, styles.mjs + bridge.mjs + group2-engine-workspace.mjs
 * (wrapped in a lazy loader, executed only when the Execution Engine tab is first opened), then index.js.
 * Only change to index.js: the dynamic import('./group2-engine-workspace.mjs') -> window.TaaibGroup2EngineLoader().
 */
/* ---------- addendum2-wizard.js ---------- */
/* CP05: Additive, independently testable import UI state. Never modifies existing editor data. */
(function (root) {
    'use strict';
    function createWizard({ ref, send, onReload } = {}) {
        if (typeof ref !== 'function' || typeof send !== 'function') throw new Error('Vue ref and UIBUILDER transport required');
        const state = ref({
            open: false, stageToken: '', fingerprint: '', availableSheets: [], selectedSheets: [], mergeMode: 'merge',
            isBusy: false, step: 'upload', error: '', info: '', requestId: '', uploadProgress: 0, preview: null, issues: [], changes: [], issuesOffset: 0, changesOffset: 0,
            issuesTotal: 0, changesTotal: 0, reviewAcknowledged: false, filename: '', fileBytes: 0, selectedAll: false
        });
        let sequence = 0;
        let pendingUpload = null;
        let pendingTimer = null;
        const CHUNK_SIZE = 160000; // ~120 KiB per UI Builder message; below typical socket buffer limits
        function request(action, body = {}) {
            const st = state.value;
            if (st.isBusy) throw new Error('An import request is already in progress');
            const requestId = `add2-${Date.now()}-${++sequence}`;
            st.requestId = requestId; st.isBusy = true; st.error = ''; st.info = '';
            send({ topic: 'taaib-addendum2-request', payload: { action, requestId, ...body } });
            if (typeof clearTimeout === 'function' && pendingTimer) clearTimeout(pendingTimer);
            if (typeof setTimeout === 'function') pendingTimer = setTimeout(() => {
                if (state.value.requestId === requestId && state.value.isBusy) { state.value.isBusy = false; state.value.error = 'Import gateway did not respond. Verify Node-RED routing and authenticated host hooks.'; }
            }, 30000);
            return requestId;
        }
        const toggle = () => { state.value.open = !state.value.open; };
        const format = file => /\.json$/i.test(file.name) ? 'json' : /\.xlsx$/i.test(file.name) ? 'xlsx' : null;
        function fileBase64(file) {
            return new Promise((resolve, reject) => {
                if (typeof FileReader === 'undefined') return reject(new Error('Browser FileReader unavailable'));
                const r = new FileReader(); r.onerror = () => reject(new Error('Unable to read file'));
                r.onload = () => resolve(String(r.result || '').split(',')[1] || ''); r.readAsDataURL(file);
            });
        }
        async function upload(event) {
            const file = event?.target?.files?.[0]; if (!file) return;
            try {
                const type = format(file); if (!type) throw new Error('Choose an .xlsx or .json Addendum 2 workbook');
                if (file.size > 8 * 1024 * 1024) throw new Error('File larger than the 8 MB bounded upload limit');
                const encoded = await fileBase64(file);
                state.value.stageToken = ''; state.value.fingerprint = ''; state.value.preview = null; state.value.reviewAcknowledged = false;
                state.value.filename = file.name; state.value.fileBytes = file.size; state.value.uploadProgress = 0;
                pendingUpload = { base64: encoded, format: type, size: file.size, chunkCount: Math.ceil(encoded.length / CHUNK_SIZE), index: 0, uploadToken: '' };
                request('discoverBegin', { format: type, byteLength: file.size, chunkCount: pendingUpload.chunkCount });
            } catch (e) { state.value.error = e.message || String(e); state.value.isBusy = false; }
            finally { if (event?.target) event.target.value = ''; }
        }
        function selectAll(checked) { state.value.selectedSheets = checked ? [...state.value.availableSheets] : []; }
        function toggleSheet(sheet, checked) {
            const set = new Set(state.value.selectedSheets);
            if (checked) set.add(sheet); else set.delete(sheet);
            state.value.selectedSheets = [...set];
        }
        function preview() {
            if (!state.value.selectedSheets.length) throw new Error('Select one or more worksheets');
            state.value.reviewAcknowledged = false;
            return request('preview', { stageToken: state.value.stageToken, selectedSheets: state.value.selectedSheets, mergeMode: state.value.mergeMode });
        }
        function page(which, offset, limit = 30) {
            const action = which === 'issues' ? 'issuesPage' : 'diffPage'; return request(action, { stageToken: state.value.stageToken, fingerprint: state.value.fingerprint, offset, limit });
        }
        function approveDeletions() { return request('approveDeletions', { stageToken: state.value.stageToken, fingerprint: state.value.fingerprint }); }
        function acknowledge() { return request('acknowledge', { stageToken: state.value.stageToken, fingerprint: state.value.fingerprint }); }
        function commit() {
            if (!state.value.reviewAcknowledged) throw new Error('Review must first be acknowledged');
            if (!state.value.preview?.gate?.commitPossible) throw new Error('Cannot commit unresolved semantic or binding issues');
            return request('commit', { stageToken: state.value.stageToken, fingerprint: state.value.fingerprint });
        }
        function cancel() {
            if (!state.value.stageToken) { state.value.open = false; return; }
            return request('cancel', { stageToken: state.value.stageToken });
        }
        function uploadNext() {
            if (!pendingUpload) return;
            if (pendingUpload.index < pendingUpload.chunkCount) {
                const i = pendingUpload.index;
                request('discoverChunk', { uploadToken: pendingUpload.uploadToken, index: i, chunk: pendingUpload.base64.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE) });
            } else request('discoverFinalize', { uploadToken: pendingUpload.uploadToken });
        }
        function handle(msg) {
            if (msg?.topic !== 'taaib-addendum2-response') return false;
            const p = msg.payload || {}, s = state.value;
            // Ignore unrelated browser sessions and obsolete replies.
            if (p.requestId !== s.requestId) return true;
            if (typeof clearTimeout === 'function' && pendingTimer) clearTimeout(pendingTimer); pendingTimer = null;
            s.isBusy = false;
            if (p.ok !== true) { s.error = p.error?.message || 'Import gateway rejected the request'; pendingUpload = null; return true; }
            if (p.action === 'discoverBegin') {
                if (!pendingUpload) return true; pendingUpload.uploadToken = p.uploadToken; uploadNext();
            } else if (p.action === 'discoverChunk') {
                if (!pendingUpload || p.uploadToken !== pendingUpload.uploadToken) return true;
                pendingUpload.index = p.nextIndex; s.uploadProgress = Math.floor(100 * pendingUpload.index / pendingUpload.chunkCount); uploadNext();
            } else if (p.action === 'discoverFinalize' || p.action === 'discover') {
                pendingUpload = null; s.uploadProgress = 100;
                s.stageToken = p.stageToken; s.availableSheets = [...(p.availableSheets || [])]; s.selectedSheets = [...s.availableSheets]; s.step = 'select'; s.info = 'Worksheet inventory loaded. Select sheets to preview.';
            } else if (p.action === 'preview') {
                s.fingerprint = p.fingerprint; s.preview = p; s.issues = p.diagnostics?.items || []; s.changes = p.changes?.items || [];
                s.issuesTotal = p.diagnostics?.total || 0; s.changesTotal = p.changes?.total || 0; s.issuesOffset = 0; s.changesOffset = 0; s.reviewAcknowledged = false; s.step = 'review';
                s.info = p.gate?.commitPossible ? 'Configuration is eligible for authorized review.' : 'Preview requires resolution of blocked bindings, rules or conflicts.';
            } else if (p.action === 'issuesPage') {
                s.issues = p.diagnostics?.items || []; s.issuesOffset = p.diagnostics?.offset || 0;
            } else if (p.action === 'diffPage') {
                s.changes = p.changes?.items || []; s.changesOffset = p.changes?.offset || 0;
            } else if (p.action === 'approveDeletions') {
                s.reviewAcknowledged = false; if (s.preview && p.gate) s.preview.gate = p.gate;
                s.info = `${p.approvedCount} proposed deletion(s) authorized by the server. Review and acknowledge to commit.`;
            } else if (p.action === 'acknowledge') {
                s.reviewAcknowledged = !!p.acknowledged; s.info = 'Review acknowledgement verified server-side.';
            } else if (p.action === 'commit') {
                s.step = 'complete'; s.info = `Committed version ${p.newVersion} (audit ${p.auditId}). Reloading the authoritative configuration.`;
                s.stageToken = ''; s.reviewAcknowledged = false;
                if (typeof onReload === 'function') onReload(p);
            } else if (p.action === 'cancel') {
                s.stageToken = ''; s.fingerprint = ''; s.preview = null; s.reviewAcknowledged = false; s.availableSheets = []; s.selectedSheets = []; s.step = 'upload'; s.open = false;
            }
            return true;
        }
        function safe(action, ...args) { try { return action(...args); } catch (e) { state.value.error = e.message || String(e); } }
        return { state, toggle, upload, selectAll, toggleSheet, preview: () => safe(preview), page: (...a) => safe(page, ...a), approveDeletions: () => safe(approveDeletions), acknowledge: () => safe(acknowledge), commit: () => safe(commit), cancel: () => safe(cancel), handle };
    }
    root.TaaibAddendumWizard = { createWizard };
})(typeof window !== 'undefined' ? window : globalThis);

/* ---------- group2 engine workspace (styles.mjs, bridge.mjs, group2-engine-workspace.mjs) ---------- */
(function (root) {
    'use strict';
    let cached = null;
    root.TaaibGroup2EngineLoader = function () {
        if (cached) return cached;
        /* styles.mjs */
        const styles = `
:host{--bg:#081424;--panel:#111f33;--panel2:#14253b;--border:#243951;--accent:#39a5f6;--teal:#2bd3c7;--text:#f1f6fd;--muted:#94a9c0;--warn:#f8b84b;--bad:#f37779;--good:#5ae2ad;color:var(--text);font-family:Inter,Segoe UI,Roboto,Arial,sans-serif;display:block;min-height:720px;background:var(--bg);border:1px solid var(--border);border-radius:12px;box-sizing:border-box}
*{box-sizing:border-box}button,input,select{font:inherit}button{cursor:pointer}button:disabled{opacity:.38;cursor:not-allowed}.page{padding:22px;max-width:1800px;margin:auto}.head{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}.title{font-weight:750;font-size:26px;letter-spacing:-.4px}.subtitle{color:var(--muted);font-size:12px;margin-top:5px}.headright{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.chip{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid #285076;border-radius:999px;font-size:11px;background:#0e2946;color:#b7dcfa}.chip.good{color:var(--good);border-color:#216956;background:#102c2c}.chip.bad{color:var(--bad);border-color:#653844;background:#301923}.chip.warn{color:var(--warn);border-color:#61481f;background:#2d2319}.tabs{display:flex;gap:5px;overflow-x:auto;scrollbar-width:thin;margin:18px 0 20px;border-bottom:1px solid var(--border)}.tabs button{flex-shrink:0;padding:12px 16px;border:0;background:transparent;color:#a2b5c9;font-weight:650;font-size:12px;border-bottom:3px solid transparent}.tabs button.active{color:#65bdff;border-bottom-color:var(--accent);background:#14243a}.tabs button:hover{color:white}.metrics{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;margin-bottom:14px}.metric{background:var(--panel);border:1px solid var(--border);border-radius:10px;padding:13px;min-width:0}.metric .label{color:var(--muted);font-size:10px;line-height:1.35}.metric .value{font-size:20px;font-weight:750;letter-spacing:-.5px;margin:10px 0 3px;overflow-wrap:anywhere}.metric .detail{color:#8dabc5;font-size:10px;min-height:14px}.grid{display:grid;gap:14px;margin-bottom:14px}.grid.cols2{grid-template-columns:1.2fr .8fr}.grid.cols3{grid-template-columns:1fr 1fr 1fr}.grid.left{grid-template-columns:2fr 1fr}.card{min-width:0;border:1px solid var(--border);background:var(--panel);border-radius:11px;padding:15px}.card h3{font-size:13px;font-weight:750;margin:0 0 13px;display:flex;align-items:center;justify-content:space-between;gap:12px}.card h4{font-size:12px;margin:12px 0 7px}.dim{color:var(--muted)}.small{font-size:11px}.tiny{font-size:10px}.row{display:flex;gap:9px;align-items:center;flex-wrap:wrap}.between{justify-content:space-between}.btn{border:1px solid #385671;background:#20354b;color:#dcecff;padding:8px 12px;border-radius:7px;font-size:11px;font-weight:650}.btn:hover:not(:disabled){background:#2d5273}.btn.primary{background:#1178c9;color:#fff;border-color:#308fd4}.btn.danger{background:#49232e;color:#ffb3bd;border-color:#814552}.btn.positive{background:#125248;border-color:#208c78;color:#b9ffe6}.btn.light{background:#102742}.form{background:#0c1b2c;border:1px solid #29405b;border-radius:7px;color:#e3effc;padding:8px 10px;font-size:11px;min-width:135px;max-width:100%}.form:focus,.btn:focus-visible,.tabs button:focus-visible{outline:2px solid var(--accent)}.kv{display:flex;justify-content:space-between;gap:14px;padding:7px 0;border-bottom:1px solid #22344a;font-size:11px}.kv span:last-child{font-weight:650;text-align:right;overflow-wrap:anywhere}.kv span:first-child{color:var(--muted)}.flow{display:flex;gap:8px;align-items:center;overflow-x:auto;padding:12px 0}.flow .step{flex:1;min-width:115px;background:#112c48;border:1px solid #2c557d;border-radius:9px;padding:13px 10px;min-height:89px}.flow .step strong{display:block;font-size:11px}.flow .step span{display:block;font-size:10px;color:#90bedf;margin-top:6px}.arrow{color:#5fc2fc;font-size:19px}.tablewrap{width:100%;max-height:360px;overflow:auto;border:1px solid #263a50;border-radius:7px}table{border-collapse:collapse;font-size:11px;min-width:100%;width:100%}th{text-align:left;background:#1b3048;color:#a7c1d8;font-size:10px;position:sticky;top:0;z-index:1}th,td{padding:10px;border-bottom:1px solid #263a50;vertical-align:top}td{overflow-wrap:anywhere;max-width:320px}tbody tr:hover{background:#172d43}tbody tr.selectable{cursor:pointer}.pill{display:inline-flex;border:1px solid #315773;padding:3px 7px;border-radius:5px;color:#94c5ef;font-size:10px;font-weight:700}.pill.RUNNING,.pill.RUNNING,.pill.PASS,.pill.READY{color:var(--good);border-color:#24674f}.pill.DERATED,.pill.WARN,.pill.PAUSED{color:var(--warn);border-color:#795a2d}.pill.UNAVAILABLE,.pill.ERROR,.pill.TRIPPED,.pill.STOPPED{color:var(--bad);border-color:#764354}.notice{border-left:3px solid #45aef5;background:#112940;padding:11px 14px;border-radius:4px;font-size:11px;line-height:1.5;color:#cbe5fa}.notice.warn{border-left-color:#ffba49;background:#302619;color:#ffe2ad}.notice.bad{border-left-color:#f27883;background:#35202b;color:#ffe0e0}.empty{padding:24px;color:#98b5cc;text-align:center;font-size:12px;border:1px dashed #3a5571;border-radius:8px}.cards-mini{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.mini{border:1px solid #28445f;border-radius:7px;padding:10px;background:#132b43}.mini strong{font-size:12px;display:block}.mini span{font-size:10px;color:#92aec8;display:block;margin-top:6px}.progress{height:6px;border-radius:8px;background:#294257;overflow:hidden}.progress>i{display:block;height:100%;background:#26c7b0}.states{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.state{padding:12px;border:1px solid #2c4258;border-radius:7px;background:#13293f}.state strong{font-size:11px}.state .rate{font-size:16px;font-weight:750;margin:6px 0}.statusdot{display:inline-block;width:7px;height:7px;background:#77d6ae;border-radius:50%;margin-right:5px}.state.derated{border-color:#786239}.state.unavailable,.state.tripped{border-color:#7a3b48}.subline{font-size:10px;color:#92a9bf;line-height:1.5}.event{display:grid;grid-template-columns:100px 120px 1fr;gap:10px;border-bottom:1px solid #243950;padding:9px 0;font-size:11px}.event strong{color:#d9eafd}.timeline{display:flex;overflow-x:auto;align-items:stretch;gap:9px;padding:10px 0}.timeline .box{min-width:150px;flex:1;max-width:240px;padding:11px;border:1px solid #35516b;background:#143047;border-radius:8px;font-size:10px}.timeline .box strong{display:block;color:#91cfff;margin-bottom:8px}.chart{height:118px;position:relative;background:linear-gradient(0deg,transparent 24%,#263b50 25%,transparent 26%,transparent 49%,#263b50 50%,transparent 51%,transparent 74%,#263b50 75%,transparent 76%),#102237;border:1px solid #24405c;border-radius:8px;overflow:hidden}.chart svg{display:block;width:100%;height:100%}.tabnote{margin-top:8px;font-size:11px;color:#9db6ca}.footer{padding:6px 0 8px;color:#718da7;font-size:10px}.muted-link{color:#61bdff;border:none;background:transparent;padding:0;text-decoration:underline;font-size:11px;cursor:pointer}.toolbar{display:flex;gap:9px;align-items:center;flex-wrap:wrap;margin:0 0 12px}.errorline{margin:10px 0;color:#ffc4c9;font-size:11px;min-height:14px}.loading{opacity:.7;pointer-events:none}@media(max-width:1200px){.metrics{grid-template-columns:repeat(3,1fr)}.grid.cols3{grid-template-columns:repeat(2,1fr)}.grid.left{grid-template-columns:1fr 1fr}.flow .step{min-width:135px}}@media(max-width:850px){.page{padding:12px}.metrics{grid-template-columns:repeat(2,1fr)}.grid.cols2,.grid.cols3,.grid.left{grid-template-columns:1fr}.states{grid-template-columns:repeat(2,1fr)}.cards-mini{grid-template-columns:repeat(2,1fr)}.title{font-size:22px}.tabs button{padding:10px}}@media(max-width:500px){.states,.cards-mini{grid-template-columns:1fr}.event{grid-template-columns:1fr 1fr}.event>div:last-child{grid-column:span 2}}
`;

        /* bridge.mjs */
        /** Client message transport. A trusted host must authorize and route every request. */
        function createUibuilderTransport(client, { timeoutMs = 15000 } = {}) {
            if (!client || typeof client.send !== 'function' || typeof client.onChange !== 'function') throw Error('A running existing UIBUILDER client is required');
            const pending = new Map(); let seq = 0, closed = false;
            const callback = (msg) => {
                if (!msg || msg.topic !== 'taaib.engine.reply' || typeof msg.correlationId !== 'string') return;
                const entry = pending.get(msg.correlationId); if (!entry) return;
                clearTimeout(entry.timer); pending.delete(msg.correlationId);
                if (!msg.payload?.ok) { const e = new Error(msg.payload?.error?.message || 'Engine request rejected'); e.code = msg.payload?.error?.code || 'ENGINE_ERROR'; entry.reject(e); }
                else entry.resolve(msg.payload.result);
            };
            const unsubscribe = client.onChange('msg', callback);
            return {
                request(payload) {
                    if (closed) return Promise.reject(Error('Transport closed'));
                    if (!payload || typeof payload.operation !== 'string') return Promise.reject(Error('Missing operation'));
                    const id = `eng-ui-${Date.now().toString(36)}-${++seq}`;
                    return new Promise((resolve, reject) => {
                        const timer = setTimeout(() => { pending.delete(id); const error = new Error('Engine response timed out'); error.code = 'ENGINE_TIMEOUT'; reject(error) }, timeoutMs);
                        pending.set(id, { resolve, reject, timer });
                        try { client.send({ topic: 'taaib.engine.ui.request', correlationId: id, payload }); }
                        catch (e) { clearTimeout(timer); pending.delete(id); reject(e) }
                    });
                },
                close() {
                    closed = true; for (const p of pending.values()) { clearTimeout(p.timer); p.reject(Error('Transport closed')) } pending.clear();
                    if (typeof client.cancelChange === 'function') try { client.cancelChange('msg', unsubscribe) } catch (_) { }
                    else if (unsubscribe && typeof unsubscribe.cancel === 'function') unsubscribe.cancel()
                }
            };
        }

        /* group2-engine-workspace.mjs */


        const VIEWS = ['Overview', 'Semantic Validation', 'Live Execution', 'Trace & Diagnostics', 'Replay & Performance'];
        const QS = ['overview', 'validation', 'live', 'trace', 'replay'];
        const esc = x => String(x ?? '—').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const fmt = x => typeof x === 'number' && Number.isFinite(x) ? x.toLocaleString('en-US', { maximumFractionDigits: 3 }) : esc(x);
        const pill = x => `<span class="pill ${esc(x)}">${esc(x || 'UNKNOWN')}</span>`;
        const metric = (label, value, detail = '') => `<div class="metric"><div class="label">${esc(label)}</div><div class="value">${esc(value)}</div><div class="detail">${esc(detail)}</div></div>`;
        const card = (title, body) => `<section class="card"><h3>${esc(title)}</h3>${body}</section>`;
        const kv = (a, b) => `<div class="kv"><span>${esc(a)}</span><span>${esc(b)}</span></div>`;
        const empty = (msg = 'No committed execution data yet') => `<div class="empty">${esc(msg)}</div>`;
        const table = (cols, rows, emptyText = 'No records to display') => rows.length ? `<div class="tablewrap"><table><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(cells => `<tr>${cells.map(v => `<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : empty(emptyText);
        const button = (id, name, cls = '', disabled = false) => `<button class="btn ${cls}" data-command="${esc(id)}" ${disabled ? 'disabled' : ''}>${esc(name)}</button>`;
        const status = x => x?.status || 'NOT STARTED';
        const rate = m => m.capacityFactor === null ? 'Capacity unavailable' : `${fmt(m.capacityFactor * 100)}% capacity`;
        const EVENT_TYPE_LABEL = { 'actuator-command': 'Actuator command', 'bp-sample': 'BP input', 'machine-state': 'Machine state', 'ambp-failure': 'AMBP failure', 'ambp-failed': 'AMBP failure', 'ambp-repaired': 'AMBP repair', 'machine-capacity-resolved': 'Machine capacity', 'bp-operating-limit': 'BP operating limit', 'ambp-recovery': 'AMBP recovery', 'sku-quantity': 'SKU production', 'sku-derived': 'Derived SKU', 'plc-timer': 'PLC timer', 'plc-latch': 'PLC latch', 'sensor-override': 'Sensor override' };
        const labelType = x => EVENT_TYPE_LABEL[x] || String(x || 'Event').replaceAll('-', ' ');
        const niceText = x => typeof x === 'object' ? JSON.stringify(x) : String(x ?? '—');
        function chart(points, field, stroke = '#46b9ff') {
            if (!points?.length) return empty('Trends appear after committed scans');
            const values = points.map(p => Number(p[field] || 0)), lo = Math.min(0, ...values), hi = Math.max(1, ...values), range = hi - lo || 1;
            const poly = values.map((v, i) => `${i * 100 / Math.max(1, values.length - 1)},${95 - (v - lo) * 86 / range}`).join(' ');
            return `<div class="chart"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="${esc(field)} trend"><polyline points="${poly}" fill="none" stroke="${stroke}" stroke-width="1.8" vector-effect="non-scaling-stroke"/></svg></div>`;
        }
        class TaaibEngineWorkspace extends HTMLElement {
            constructor() { super(); this.attachShadow({ mode: 'open' }); this.view = 0; this.transport = null; this.scope = null; this.data = {}; this.runId = ''; this.compareRunId = ''; this.busy = false; this.error = ''; this.filter = ''; this.selectedEvent = null; this._timer = null; this._closed = false; }
            configure({ transport, scope, runId = '', openExistingTab = () => { }, autoRefreshMs = 3500 } = {}) {
                if (!transport || typeof transport.request !== 'function') throw Error('Engine workspace requires an authorized host transport');
                if (!scope || !scope.tenantId || !scope.vcppsId) throw Error('Engine workspace requires a trusted initial tenant and vCPPS context');
                this.transport = transport; this.scope = { tenantId: scope.tenantId, vcppsId: scope.vcppsId }; this.runId = runId; this.openExistingTab = openExistingTab;
                this.autoRefreshMs = Math.max(2000, Math.min(30000, autoRefreshMs)); this.draw();
                this.refresh().catch(() => { });
                if (this._timer) clearInterval(this._timer);
                this._timer = setInterval(() => { if (this.isConnected && this.view !== 1 && !this.busy) this.refresh(true).catch(() => { }); }, this.autoRefreshMs);
            }
            disconnectedCallback() { if (this._timer) { clearInterval(this._timer); this._timer = null; } }
            connectedCallback() { if (!this.shadowRoot.querySelector('.page')) this.draw(); }
            destroy() { this._closed = true; if (this._timer) clearInterval(this._timer); this._timer = null; }
            async request(operation, fields = {}) { return this.transport.request({ operation, ...(this.runId ? { runId: this.runId } : {}), ...fields }); }
            async refresh(silent = false) {
                if (!this.transport || this._closed || this.busy) return;
                try {
                    const output = await this.request('uiQuery', { query: QS[this.view], ...([1, 3].includes(this.view) ? (this.view === 3 ? { eventType: this.filter } : { filter: this.filter }) : {}), ...(this.view === 4 && this.compareRunId ? { compareRunId: this.compareRunId } : {}) });
                    if (this._closed) return; this.data[QS[this.view]] = output; if (output?.scope) this.scope = output.scope; this.error = ''; this.draw();
                } catch (e) { if (!silent) { this.error = `${e.code ? e.code + ': ' : ''}${e.message}`; this.draw(); } }
            }
            async action(name) {
                if (this.busy || !this.transport) return;
                const run = this.data[QS[this.view]]?.run; const statusNow = run?.status; const caps = this.data[QS[this.view]]?.capabilities || {};
                let operation = name, extra = {};
                if (name === 'validate-current') operation = 'uiValidateCurrent';
                else if (name === 'activate') {
                    const cfg = this.data.validation?.configHash; if (!cfg) { this.error = 'Validate and load the latest configuration first.'; this.draw(); return; }
                    operation = 'activate'; extra.expectedConfigHash = cfg;
                } else if (name === 'create-run') {
                    operation = 'createRun'; if (!this.runId) { this.error = 'Enter a run ID before creating the run.'; this.draw(); return; }
                } else if (name === 'step') extra.count = 1;
                else if (name === 'verify-replay') {
                    operation = 'replay'; extra.toScan = run?.journalLength ?? 0;
                } else if (name === 'checkpoint') {
                    operation = 'checkpoint';
                } else if (name === 'export') {
                    this.exportCurrent(); return;
                } else if (name === 'open-existing') {
                    this.openExistingTab(this.dataset.source || 'Rules'); return;
                }
                if (['create-run', 'start', 'pause', 'resume', 'stop', 'step', 'activate', 'checkpoint'].includes(name) && !caps.control) { this.error = 'Run controls require a trusted host scheduler callback and permission.'; this.draw(); return; }
                if (name === 'verify-replay' && !caps.replay) { this.error = 'Deterministic replay requires a verified host event journal and replay callback.'; this.draw(); return; }
                this.busy = true; this.error = ''; this.draw(); let failure = '';
                try {
                    const result = await this.request(operation, extra);
                    if (operation === 'replay') { this.replayResult = result; }
                    if (operation === 'uiValidateCurrent') { this.validationResult = result; }
                    if (operation === 'checkpoint') { this.checkpointResult = result; }
                    if (operation === 'activate') { this.view = 0; }
                    this.data = {};
                } catch (e) { failure = `${e.code ? e.code + ': ' : ''}${e.message}`; }
                finally { this.busy = false; await this.refresh().catch(() => { this.draw(); }); if (failure) { this.error = failure; this.draw(); } }
            }
            exportCurrent() {
                const payload = { exportedAt: new Date().toISOString(), source: 'TAAIB Group 2 CP06 Host UI Builder', scope: this.scope, view: VIEWS[this.view], data: this.data[QS[this.view]] || null };
                const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `taaib-engine-${QS[this.view]}-${Date.now()}.json`; a.click(); URL.revokeObjectURL(url);
            }
            renderOverview() {
                const d = this.data.overview || {}, r = d.run || {}, counts = d.counts || {}, m = d.machines || [], sk = d.sku || [], ctrl = d.capabilities?.control === true;
                const total = m.reduce((sum, x) => sum + ((x.achievableRate ?? x.capacityFactor ?? 0)), 0);
                const k = [['Engine version', d.capabilityVersion || '—', d.stage || 'No configuration'], ['Configuration', d.modelVersion || '—', d.configHash?.slice(0, 12) || 'Not loaded'], ['Run status', status(r), r.runId || 'No run selected'], ['Simulation clock', `${fmt(r.simulationTimeMs || 0)} ms`, `${fmt(r.scanId || 0)} scans`], ['Machine states', fmt(m.length), m.length ? 'Live statuses and capacity available below' : 'Awaiting a scan'], ['Alerts', fmt((d.latestEvents || []).filter(e => /failure|trip/.test(e.type)).length), 'Most recent observed events']];
                return `<div class="metrics">${k.map(x => metric(...x)).join('')}</div>
   <div class="grid left">${card('Execution pipeline & architecture', `<div class="flow">${[['Configured rules', 'Existing master tabs'], ['Rule compiler', 'Semantic validation'], ['PLC / BP / AMBP', 'Deterministic scan'], ['Machine state', 'Capacity resolution'], ['SKU accounting', 'Same-scan KPI'], ['Telemetry', 'Evidence & Intelligence']].map((x, i) => `${i ? '<span class="arrow">›</span>' : ''}<div class="step"><strong>${x[0]}</strong><span>${x[1]}</span></div>`).join('')}</div>`)}
   ${card('Run controls', `<div class="row">${button('create-run', 'Create Run', 'primary', !ctrl || !!r.runId)}${button('start', 'Start', 'positive', !ctrl || !['READY', 'STOPPED'].includes(status(r)))}${button('pause', 'Pause', '', !ctrl || status(r) !== 'RUNNING')}${button('resume', 'Resume', '', !ctrl || status(r) !== 'PAUSED')}${button('stop', 'Stop', 'danger', !ctrl || !['RUNNING', 'PAUSED', 'READY'].includes(status(r)))}</div><div class="row" style="margin-top:10px">${button('validate-current', 'Validate Configuration')}${button('activate', 'Activate Version', '', !ctrl || !this.data.validation?.validation?.draftReady)}${button('export', 'Export View')}</div><div class="tabnote">Commands remain simulation-only. A configured host authorization hook governs every action.</div>`)}
   </div><div class="grid cols3">${card('Plant configuration summary', `<div class="cards-mini">${[['PLCs', counts.plcs], ['Areas', counts.processAreas], ['Machines', counts.machines], ['Sensors', counts.sensors], ['Actuators', counts.actuators], ['BP / AMBP', `${counts.bps || 0} / ${counts.ambps || 0}`], ['Productive SKUs', counts.productiveSkus], ['Derived SKUs', counts.derivedSkus]].map(([a, b]) => `<div class="mini"><strong>${esc(b ?? '—')}</strong><span>${esc(a)}</span></div>`).join('')}</div>`)}
   ${card('Recent execution events', (d.latestEvents || []).length ? d.latestEvents.map(e => `<div class="event"><div>${esc(e.scanId)}</div><strong>${esc(labelType(e.type))}</strong><div>${esc(e.machineId || e.ruleId || e.skuId || e.sensorId || 'Plant')} · ${esc(e.status || e.value || '')}</div></div>`).join('') : empty('No events recorded in this runtime session'))}
   ${card('Existing tabs & governance', `<div class="row">${['Rules', 'Behavior Profile', 'AMBP Analytics', 'SKU', 'Process Areas'].map(t => `<button class="btn light" data-master-tab="${esc(t)}">${esc(t)} ↗</button>`).join('')}</div><div class="notice" style="margin-top:13px">Existing tabs remain authoritative. Tenant-scoped, versioned, simulated execution only. No physical PLC writeback.</div>`)}
   </div>`;
            }
            renderValidation() {
                const d = this.data.validation || {}, v = d.validation || {}, b = d.bindings || { items: [], total: 0 };
                const issues = [...(v.issues || []), ...(this.validationResult?.validation?.issues || [])];
                return `<div class="metrics">${[
                    ['Validation status', v.latestValidationPassed === true ? 'PASS' : v.latestValidationPassed === false ? 'BLOCKED' : 'NOT RUN', 'Current staged configuration'],
                    ['Rule coverage', fmt(v.semanticSummary?.ruleCount || d.counts?.rules || 0), 'Parsed and compiled'],
                    ['Bindings', fmt(b.total || 0), 'Reference graph'],
                    ['Issues', fmt(issues.length), 'From latest submitted config'],
                    ['Cross-PLC / Cross-area', fmt((b.items || []).filter(x => x.crossPlc || x.crossArea).length), 'Visible current page'],
                    ['Activation', v.draftReady && v.latestValidationPassed ? 'ELIGIBLE' : 'NOT ELIGIBLE', 'Fail closed on errors']].map(x => metric(...x)).join('')}</div>
   ${card('Semantic validation workspace', `<div class="toolbar">${button('validate-current', 'Validate & Compile', 'primary')}${button('activate', 'Activate Validated Version', 'positive', !d.capabilities?.control || !v.draftReady || v.latestValidationPassed !== true)}${button('export', 'Export Report')}<input class="form" data-filter-input aria-label="Filter binding graph" placeholder="Search rules / assets" value="${esc(this.filter)}"/><button class="btn" data-refresh="1">Search Bindings</button></div><div class="cards-mini">${['Rule semantics', 'Cross-PLC dependencies', 'Cross-area references', 'Symbol thresholds', 'ELSE branching', 'BP / AMBP bindings'].map(t => `<div class="mini"><strong>${esc(t)}</strong><span>Compiler-governed validation</span></div>`).join('')}</div>`)}
   <div class="grid left" style="margin-top:14px">${card(`Reference binding graph (${fmt(b.total)})`, table(['Rule ID', 'PLC', 'Reads', 'Writes'], (b.items || []).map(x => [esc(x.ruleId), esc(x.plcId), esc((x.reads || []).map(r => r.id).join(', ')), esc((x.writes || []).map(r => r.id || r.targetId).join(', '))]), 'No configuration compiled yet'))}
   ${card('Validation issues & drill-down', issues.length ? table(['Code', 'Location', 'Explanation'], issues.slice(0, 100).map(e => [esc(e.code), esc(e.path), esc(e.message)])) : empty('No reported issues. A host configuration must still be validated before activation'))}
   </div><div class="notice">Validation and compilation resolve configuration from the existing trusted Smart Manufacturing master-data source. Browser-supplied definitions are never treated as authoritative.</div>`;
            }
            renderLive() {
                const d = this.data.live || {}, r = d.run || {}, m = d.machines || [], points = d.points || [], ctrl = d.capabilities?.control === true;
                const unavailable = m.filter(x => ['UNAVAILABLE', 'TRIPPED'].includes(x.status)).length;
                return `<div class="metrics">${[['Run status', status(r), r.runId || 'No selected run'], ['Simulation clock', `${fmt(r.simulationTimeMs || 0)} ms`, `${fmt(r.scanId || 0)} scans`], ['Machine states', fmt(m.length), `${unavailable} unavailable/tripped`], ['PLC evaluations', fmt(d.ruleEvaluations?.length || 0), 'Latest committed scan'], ['SKU outputs', fmt(d.sku?.length || 0), 'Productive + derived'], ['Outbox pending', fmt(r.telemetry?.pending || 0), 'Bounded, requires host ACK']].map(x => metric(...x)).join('')}</div>
  <div class="grid left">${card('Plant live state', m.length ? `<div class="states">${m.map(x => `<div class="state ${esc((x.status || '').toLowerCase())}"><strong>● ${esc(x.machineId)}</strong><div class="rate">${rate(x)}</div>${pill(x.status)}<div class="subline">${esc((x.causes || []).map(c => c.kind).join(', ') || 'No active constraints')}</div></div>`).join('')}</div>` : empty('Create and start a run, then commit at least one scan'))}
  ${card('Run & scan controls', `<div class="row">${button('create-run', 'Create', '', !ctrl || !!r.runId)}${button('start', 'Start', 'positive', !ctrl || !['READY', 'STOPPED'].includes(status(r)))}${button('pause', 'Pause', '', !ctrl || status(r) !== 'RUNNING')}${button('resume', 'Resume', '', !ctrl || status(r) !== 'PAUSED')}${button('stop', 'Stop', 'danger', !ctrl || !['RUNNING', 'PAUSED', 'READY'].includes(status(r)))}${button('step', 'Step Cycle', 'primary', !ctrl || status(r) !== 'RUNNING')}</div><div class="notice" style="margin-top:16px">Only the existing host scheduler may advance plant state. Controls require a trusted host callback; browser polling never advances scans.</div>${kv('Tenant', d.scope?.tenantId)}${kv('vCPPS', d.scope?.vcppsId)}${kv('Run ID', r.runId)}${kv('Scan period', r.periodMs ? `${r.periodMs} ms` : '—')}`)}
  </div><div class="grid cols2">${card('Live PLC rule evaluations', table(['Rule', 'PLC', 'Branch', 'Matched'], (d.ruleEvaluations || []).map(x => [esc(x.ruleId), esc(x.plcId), esc(x.branch), pill(x.matched ? 'TRUE' : 'FALSE')]), 'Awaiting a scan'))}
  ${card('Current SKU ledger', table(['SKU', 'Kind', 'Value', 'Unit'], (d.sku || []).map(x => [esc(x.id), esc(x.kind), fmt(x.kind === 'productive' ? x.cumulative : x.value), esc(x.unit)]), 'No SKU state yet'))}</div>
  <div class="grid cols3">${card('Recent throughput trend', chart(points, 'throughput'))}${card('Execution request latency', chart(points, 'latencyMs', '#a6b7ff'))}${card('Scan event volume', chart(points, 'eventCount', '#4dd9b1'))}</div>`;
            }
            renderTrace() {
                const d = this.data.trace || {}, records = d.events?.items || [];
                const selection = this.selectedEvent && records.find(x => x.id === this.selectedEvent) || records[0];
                const summary = e => e ? [kv('Event ID', e.id), kv('Type', labelType(e.type)), kv('Scan', e.scanId), kv('Simulation timestamp', `${e.simTimeMs} ms`), kv('Asset', e.machineId || e.actuatorId || e.sensorId || e.skuId || e.ruleId || '—')].join('') : empty('Select a trace event');
                return `<div class="metrics">${[['Trace events', fmt(d.events?.total || 0), 'Bounded session retention'], ['Current scan', fmt(d.run?.scanId || 0), 'Selected run'], ['Event classes', fmt(d.eventTypes?.length || 0), 'Observed during execution'], ['AMBP events', fmt(records.filter(e => e.type?.startsWith('ambp')).length), 'Visible current page'], ['Machine transitions', fmt(records.filter(e => e.type === 'machine-state').length), 'Visible current page'], ['Evidence status', 'SIMULATED', 'Deterministic, governed']].map(x => metric(...x)).join('')}</div>
    <div class="grid left">${card('Execution trace timeline', records.length ? `<div class="timeline">${records.slice(0, 8).reverse().map(e => `<div class="box"><strong>Scan ${esc(e.scanId)} · ${esc(labelType(e.type))}</strong>${esc(e.machineId || e.ruleId || e.skuId || e.sensorId || e.actuatorId || 'Plant')}<div class="subline">${esc(e.status || e.value || e.achievableRate || '')}</div></div>`).join('')}</div>` : empty('No runtime trace yet; step an active run to generate events'))}
    ${card('Root-cause explorer', `<div class="toolbar"><select class="form" data-event-type aria-label="Event type"><option value="">All event types</option>${(d.eventTypes || []).map(x => `<option value="${esc(x)}" ${this.filter === x ? 'selected' : ''}>${esc(labelType(x))}</option>`).join('')}</select><button class="btn" data-refresh="1">Refresh</button>${button('export', 'Export Evidence')}</div><div class="notice">Sensor/BP → PLC command → machine or AMBP consequence → SKU impact. Events are observed engine records, not AI-generated explanations.</div>`)}
    </div><div class="grid left">${card('Diagnostic events', table(['Scan', 'Type', 'Source', 'Effect'], records.map(e => [esc(e.scanId), `<button class="muted-link" data-event-id="${esc(e.id)}">${esc(labelType(e.type))}</button>`, esc(e.ruleId || e.bpProfileId || e.ambpProfileId || e.machineId || 'Engine'), esc(e.status || e.value || e.achievableRate || e.quantity || e.rate || '—')]), 'No trace events'))}
    ${card('Selected event & linked evidence', `${summary(selection)}<h4>Structured source evidence</h4><pre class="subline" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(selection ? JSON.stringify(selection, null, 2) : 'No event selected')}</pre><div class="notice">Full historical trace retrieval and retention require the existing durable telemetry pipeline (CP06 integration).</div>`)}
    </div>`;
            }
            renderReplay() {
                const d = this.data.replay || {}, run = d.run || {}, a = d.runA, b = d.runB, caps = d.capabilities || {};
                const as = new Map((a?.sku || []).map(x => [x.id, x])); const bs = new Map((b?.sku || []).map(x => [x.id, x]));
                const rows = [...new Set([...as.keys(), ...bs.keys()])].map(id => { const x = as.get(id), y = bs.get(id); const v = t => t?.kind === 'derived' ? t.value : t?.cumulative; return [esc(id), esc(x?.unit || y?.unit), fmt(v(x)), fmt(v(y)), typeof v(x) === 'number' && typeof v(y) === 'number' ? fmt(v(y) - v(x)) : '—']; });
                return `<div class="metrics">${[['Replay run', run.runId || '—', status(run)], ['Configuration', d.modelVersion || '—', d.configHash?.slice(0, 12) || '—'], ['Journal length', fmt(run.journalLength || 0), 'Committed input records'], ['Verification', this.replayResult?.match === true ? 'MATCH' : 'NOT AVAILABLE', `${fmt(this.replayResult?.verifiedScans || 0)} scans checked`], ['Avg latency', fmt((d.points || []).length ? d.points.reduce((a, p) => a + p.latencyMs, 0) / d.points.length : 0) + ' ms', 'Host scan latency when available'], ['Telemetry pending', fmt(run.telemetry?.pending || 0), 'Requires trusted durable ACK']].map(x => metric(...x)).join('')}</div>
  <div class="grid left">${card('Scenario replay & comparison', `<div class="toolbar">${button('verify-replay', 'Verify deterministic replay', 'primary', !caps.replay)}${button('checkpoint', 'Save checkpoint', '', !caps.control)}${button('export', 'Export Run Report')}</div>${this.replayResult ? `<div class="notice">Replay result: ${esc(this.replayResult.match ? 'MATCH' : 'MISMATCH')} over ${fmt(this.replayResult.verifiedScans)} scans; original run unchanged.</div>` : empty('Deterministic replay requires an authorized, durable host journal and callback')}<h4>Compare run</h4><div class="toolbar"><input class="form" data-compare-run placeholder="Other run ID (same tenant/vCPPS)" value="${esc(this.compareRunId)}"/><button class="btn" data-refresh="1">Compare</button></div>${table(['SKU', 'Unit', 'Run A', 'Run B', 'Delta B-A'], rows, 'No matching SKU output')}</div>`)}
  ${card('Version & recovery context', `${kv('Engine capability', d.capabilityVersion)}${kv('Configuration hash', d.configHash?.slice(0, 24) || '—')}${kv('Run ID', run.runId)}${kv('Scan ID', run.scanId)}${kv('Replay verified', this.replayResult?.match === true ? 'Yes' : 'No')}${kv('Checkpoint', this.checkpointResult?.scanId ?? 'Not requested')}<div class="notice warn" style="margin-top:15px">A saved checkpoint is available only if Marek configures the trusted server-side recovery store. In-memory history is bounded.</div>`)}
  </div><div class="grid cols3">${card('Scan duration', chart(d.points, 'latencyMs', '#91b4ff'))}${card('Throughput history', chart(d.points, 'throughput', '#2ed7c3'))}${card('Event volume', chart(d.points, 'eventCount', '#ffba61'))}</div>
  ${card('Input journal & hash evidence', table(['Scan ID', 'State hash', 'Sensor overrides'], (d.journal?.items || []).map(x => [esc(x.scanId), esc(x.stateHash?.slice(0, 30)), esc(x.sensorUpdateCount)]), 'No durable host journal configured'))}`;
            }
            draw() {
                const runId = this.runId;
                const body = [() => this.renderOverview(), () => this.renderValidation(), () => this.renderLive(), () => this.renderTrace(), () => this.renderReplay()][this.view]();
                this.shadowRoot.innerHTML = `<style>${styles}</style><section class="page ${this.busy ? 'loading' : ''}" aria-label="Execution Engine workspace"><div class="head"><div><div class="title">⚙ Execution Engine</div><div class="subtitle">Generalized PLC / BP / AMBP execution · Smart Manufacturing / Node-RED UI Builder</div></div><div class="headright"><span class="chip">SIMULATION ONLY</span><span class="chip ${this.error ? 'bad' : 'good'}">${this.error ? 'Action requires attention' : this.transport ? 'Host transport connected' : 'Not connected'}</span><span class="chip">Host scheduler</span><button class="btn" data-refresh="1">↻ Refresh</button></div></div>
    <div class="subtitle">Tenant: <strong>${esc(this.scope?.tenantId || 'Not assigned')}</strong> · vCPPS: <strong>${esc(this.scope?.vcppsId || 'Not assigned')}</strong> · No physical PLC writeback · Existing tabs remain authoritative</div>
    <nav class="tabs" aria-label="Execution Engine workspace views">${VIEWS.map((name, i) => `<button data-view="${i}" class="${this.view === i ? 'active' : ''}" ${this.view === i ? 'aria-current="page"' : ''}>${esc(name)}</button>`).join('')}</nav>
    <div class="errorline" role="alert">${esc(this.error)}</div>${body}<div class="footer">TAAIB–vCPPS • Group 2 CP06 host evidence workspace • All displayed values are verified host snapshots • Host deployment acceptance pending</div></section>`;
                this.shadowRoot.querySelectorAll('[data-view]').forEach(el => el.addEventListener('click', () => { this.view = Number(el.dataset.view); this.error = ''; this.draw(); this.refresh().catch(() => { }) }));
                this.shadowRoot.querySelectorAll('[data-command]').forEach(el => el.addEventListener('click', () => this.action(el.dataset.command)));
                this.shadowRoot.querySelectorAll('[data-refresh]').forEach(el => el.addEventListener('click', () => this.refresh().catch(() => { })));
                this.shadowRoot.querySelector('[data-run-input]')?.addEventListener('change', e => { this.runId = e.target.value.trim(); this.data = {}; this.refresh().catch(() => { }) });
                this.shadowRoot.querySelector('[data-filter-input]')?.addEventListener('change', e => { this.filter = e.target.value; this.refresh().catch(() => { }) });
                this.shadowRoot.querySelector('[data-event-type]')?.addEventListener('change', e => { this.filter = e.target.value; this.refresh().catch(() => { }) });
                this.shadowRoot.querySelector('[data-compare-run]')?.addEventListener('change', e => { this.compareRunId = e.target.value.trim(); this.refresh().catch(() => { }) });
                this.shadowRoot.querySelectorAll('[data-event-id]').forEach(el => el.addEventListener('click', () => { this.selectedEvent = el.dataset.eventId; this.draw(); }));
                this.shadowRoot.querySelectorAll('[data-master-tab]').forEach(el => el.addEventListener('click', () => this.openExistingTab(el.dataset.masterTab)));
            }
        }
        if (!customElements.get('taaib-engine-workspace')) customElements.define('taaib-engine-workspace', TaaibEngineWorkspace);
        function mountEngineWorkspace(container, { uibuilder, transport, scope, runId = '', onOpenExistingTab = () => { }, autoRefreshMs = 3500 } = {}) {
            if (!container || typeof container.appendChild !== 'function') throw Error('Pass an existing Smart Manufacturing tab content container');
            const ownsTransport = !transport; const connection = transport || createUibuilderTransport(uibuilder);
            const widget = document.createElement('taaib-engine-workspace'); container.appendChild(widget);
            widget.configure({ transport: connection, scope, runId, openExistingTab: onOpenExistingTab, autoRefreshMs });
            return { element: widget, destroy() { widget.destroy(); widget.remove(); if (ownsTransport) connection.close() } };
        }

        cached = { mountEngineWorkspace, TaaibEngineWorkspace, createUibuilderTransport, styles };
        return cached;
    };
})(typeof window !== 'undefined' ? window : globalThis);
/* ---------- index.js ---------- */
// TAAIB - vCPPS Platform Smart Manufacturing Module Version 1
// Frontend logic for no-code PLC logic configuration using Vue.js and UIBuilder
// Handles advanced rule creation, state tracking, SKU switching, and integration with Node-RED, MongoDB, InfluxDB, and BaSyx

const { createApp, ref, reactive, computed, onMounted, watch, nextTick, onBeforeUnmount } = Vue;

const app = createApp({
    setup() {
        // User and session data
        const userId = ref('N/A');
        const companyId = ref('N/A');
        const simulationSMID = ref('N/A');
        const processAreaSMID = ref('N/A');
        const vcppsId = ref('N/A');
        const sessionTime = ref(0);
        const logo = ref(null);
        const userFriendlyName = ref(''); // Add this line
        // vCPPS configuration data
        const vcppsData = ref({
            vcppsDetails: { productionTime: 0, simulationSpeedMultiplier: 1, totalProductionTarget: 0 },
            skuAreas: {}, // SKU-keyed process areas
            communicationProtocol: '',
            plcs: [],
            skuSwitchingMode: 'total',
            otherInformation: { createdAt: '', updatedAt: '', mode: 'operations', additionalInfo: {} }
        });

        // fix/v5: load helpers for plant-level runtime fields stored in data.* of the vCPPS document
        const smPackLoadNum = (top, inData, fallback) => {
            for (const v of [top, inData]) {
                if (v === undefined || v === null || String(v).trim() === '') continue;
                const n = Number(v);
                if (Number.isFinite(n)) return n;
            }
            return fallback;
        };
        const smPackLoadCycleTime = (vcpps) => {
            const out = {};
            const cts = Number(vcpps?.data?.cycleTimeSeconds ?? vcpps?.cycleTimeSeconds);
            if (Number.isFinite(cts) && cts > 0) out.cycleTimeSeconds = cts;
            const src = vcpps?.data?.cycleTimeSource ?? vcpps?.cycleTimeSource;
            if (src !== undefined && src !== null && String(src).trim() !== '') out.cycleTimeSource = String(src).trim();
            return out;
        };

        // TAAIB stores sensor.machine / actuator.machine as machine id (e.g. P1M1), not display name.
        const componentBelongsToMachine = (componentRef, machine) => {
            if (componentRef == null || componentRef === '') return true;
            const ref = String(componentRef).trim().toLowerCase();
            const keys = [machine?.id, machine?.name].filter(Boolean).map(v => String(v).trim().toLowerCase());
            return keys.includes(ref);
        };

        const normalizeSensorFields = (sensor) => {
            if (!sensor || typeof sensor !== 'object') return sensor;
            const range = Array.isArray(sensor.range) ? sensor.range : null;
            const from = Number(sensor.from ?? sensor.minRange ?? range?.[0] ?? 0);
            const to = Number(sensor.to ?? sensor.maxRange ?? range?.[1] ?? 100);
            return {
                ...sensor,
                from: Number.isFinite(from) ? from : 0,
                to: Number.isFinite(to) ? to : 100
            };
        };

        const normalizeActuatorFields = (actuator) => {
            if (!actuator || typeof actuator !== 'object') return actuator;
            const motionParams = { ...(actuator.motionParams || {}) };
            const range = Array.isArray(actuator.range) ? actuator.range : null;
            const from = Number(
                actuator.from ?? actuator.minRange ?? actuator.start ?? range?.[0] ?? motionParams.min ?? motionParams.start ?? 0
            );
            const to = Number(
                actuator.to ?? actuator.maxRange ?? actuator.end ?? range?.[1] ?? motionParams.max ?? motionParams.end ?? 100
            );
            const out = {
                ...actuator,
                motionParams,
                from: Number.isFinite(from) ? from : 0,
                to: Number.isFinite(to) ? to : 100
            };
            if (motionParams.min == null) motionParams.min = out.from;
            if (motionParams.max == null) motionParams.max = out.to;
            return out;
        };

        const mapAreaSensorsForMachine = (area, machine) => (area.sensors || [])
            .filter(s => componentBelongsToMachine(s.machine, machine))
            .map(s => normalizeSensorFields({
                id: s.id || '',
                name: s.name,
                from: s.minRange ?? s.from ?? 0,
                to: s.maxRange ?? s.to ?? 100,
                unit: s.unit || s.customUnit || '',
                randomness: s.randomness || 0,
                errorRate: s.errorRate || 0,
                minRange: s.minRange,
                maxRange: s.maxRange
            }));

        const mapAreaActuatorsForMachine = (area, machine) => (area.actuators || [])
            .filter(a => componentBelongsToMachine(a.machine, machine))
            .map(a => normalizeActuatorFields({
                id: a.id || '',
                name: a.name,
                unit: a.unit || a.customUnit || '',
                minRange: a.minRange,
                maxRange: a.maxRange,
                from: a.from,
                to: a.to,
                motionType: a.motionType,
                motionParams: a.motionParams
            }));

        const sensorsForMachineRecord = (area, machine) => {
            const list = Array.isArray(machine.sensors) && machine.sensors.length > 0
                ? machine.sensors
                : mapAreaSensorsForMachine(area, machine);
            return list.map(normalizeSensorFields);
        };

        const actuatorsForMachineRecord = (area, machine) => {
            const list = Array.isArray(machine.actuators) && machine.actuators.length > 0
                ? machine.actuators
                : mapAreaActuatorsForMachine(area, machine);
            return list.map(normalizeActuatorFields);
        };

        // Convert SKU-keyed processAreas to UI format
        const convertSkuKeyedData = (vcpps, msgTopic = null) => {
            const skuAreas = vcpps.data.processAreas; // { SKU1: [...], SKU2: [...] }

            console.log("Raw SKU Areas data:");
            console.log(skuAreas);
            console.log("Message topic:", msgTopic);
            console.log("PLC Logic in vcpps:", vcpps.plcLogic);

            // Keep the SKU-keyed structure - no merging needed!
            // Process each SKU's areas and convert to UI format
            const processedSkuAreas = {};

            Object.entries(skuAreas).forEach(([skuName, areas]) => {
                processedSkuAreas[skuName] = areas.map(area => ({
                    id: area.id,
                    name: area.name,
                    skuName: skuName,
                    skuDisplayName: vcpps.skuProduction?.[skuName]?.name || skuName,
                    isContinuous: !!area.isContinuous,
                    wipBinCapacity: area.wipBinCapacity || 100,
                    outputType: area.outputType || 'discrete',
                    machineries: (area.machineries || area.machinaries || []).map(machine => {
                        const normalizedMachineName = machine.name || machine.id || '';
                        const machineSensors = sensorsForMachineRecord(area, machine);
                        const machineActuators = actuatorsForMachineRecord(area, machine);

                        return {
                            ...machine,
                            id: machine.id || machine.name,
                            name: normalizedMachineName,
                            capacity: Number(machine.capacity) || 0,
                            sensors: machineSensors,
                            actuators: machineActuators,
                            inputSources: machine.inputSources || [],
                            outputDestinations: machine.outputDestinations || [],
                            // Preserve behavior/analytics configs for round-trip
                            mbpConfig: machine.mbpConfig || { type: '', actuators: {}, sensors: {} },
                            ambp: machine.ambp
                        };
                    }),
                    skuData: area.skuData || {}
                }));
            });

            console.log("Processed SKU Areas:");
            console.log(processedSkuAreas);

            return {
                vcppsDetails: {
                    companyId: vcpps.companyId || 'N/A',
                    userId: vcpps.userId,
                    simulationId: vcpps.simulationSMID || 'N/A',
                    vcppsId: vcpps.vcppsId,
                    productionTime: vcpps.productionTime || 1,
                    simulationSpeedMultiplier: vcpps.simulationSpeedMultiplier || 1,
                    // fix/v5: the saved document keeps the target in data.totalProductionTarget; 0 = no plant target.
                    // Before, the UI always showed 1000 here and wrote 1000 back on the next save.
                    totalProductionTarget: smPackLoadNum(vcpps.totalProductionTarget, vcpps.data?.totalProductionTarget, 1000),
                    ...smPackLoadCycleTime(vcpps)
                },
                skuSwitchingMode: vcpps.skuSwitchingMode || 'total',
                skuAreas: processedSkuAreas, // New SKU-keyed structure
                communicationProtocol: vcpps.communicationProtocol || 'MQTT',
                plcs: vcpps.data?.plcs || [],
                otherInformation: {
                    plcLogic: vcpps.plcLogic || [],
                    createdAt: vcpps.createdAt,
                    updatedAt: vcpps.updatedAt,
                    mode: vcpps.mode || 'operations',
                    userFriendlyName: vcpps.userFriendlyName || ''
                },
                status: vcpps.status || 'created',
                activeSku: vcpps.activeSku || 'SKU1',
                actualTime: vcpps.actualTime || 0,
                skuProduction: vcpps.skuProduction || {},
                plcLogic: vcpps.plcLogic || [],
                // Preserve BaSyx / simulation history blob and AI control (not edited in PLC UI but must round-trip to Mongo)
                ...(vcpps.simulationHistoryMetadata != null
                    ? { simulationHistoryMetadata: vcpps.simulationHistoryMetadata }
                    : {}),
                aiControl: vcpps.aiControl != null && vcpps.aiControl !== '' ? vcpps.aiControl : 'no',
                tenantId: vcpps.tenantId || null,
                influxDatabase: vcpps.influxDatabase || null,
            };
        };

        // Normalize process area/machine shape after load (handles legacy fields and thin updates)
        const normalizeSkuAreasStructure = (skuAreas = {}) => {
            const normalized = {};
            Object.entries(skuAreas || {}).forEach(([skuName, areas]) => {
                normalized[skuName] = (Array.isArray(areas) ? areas : []).map(area => {
                    const machines = (area.machineries || area.machinaries || []).map(machine => {
                        return {
                            ...machine,
                            id: machine.id || machine.name || '',
                            name: machine.name || machine.id || '',
                            sensors: sensorsForMachineRecord(area, machine),
                            actuators: actuatorsForMachineRecord(area, machine),
                            inputSources: Array.isArray(machine.inputSources) ? machine.inputSources : [],
                            outputDestinations: Array.isArray(machine.outputDestinations) ? machine.outputDestinations : []
                        };
                    });

                    return {
                        ...area,
                        skuName: area.skuName || skuName,
                        machineries: machines
                    };
                });
            });
            return normalized;
        };

        // PLC logic rules
        const plcLogic = ref([]);
        const executionLogs = ref([]);
        const machineCapacities = ref({});

        // UI state
        const currentTab = ref('skus');
        // CP05 additive Addendum 2 wizard (legacy and manual edit paths are unchanged).
        // reactive() so the template can read addendumWizard.state.* (nested ref is not auto-unwrapped otherwise)
        const addendumWizard = reactive(window.TaaibAddendumWizard.createWizard({
            ref,
            send: (message) => uibuilder.send(message),
            onReload: () => uibuilder.send({ topic: 'get-vcpps', payload: { userId: userId.value, vcppsId: vcppsId.value } })
        }));

        // CP06: lazy additive engine tab. No second scheduler or plant state writer.
        let group2Workspace = null;
        let group2MountToken = 0;
        watch(currentTab, async (tab) => {
            const token = ++group2MountToken;
            if (group2Workspace) { group2Workspace.destroy(); group2Workspace = null; }
            if (tab !== 'executionEngine') return;
            await nextTick();
            const container = document.getElementById('taaib-group2-engine-container');
            if (!container) return;
            try {
                const { mountEngineWorkspace } = window.TaaibGroup2EngineLoader();
                if (token !== group2MountToken || currentTab.value !== 'executionEngine') return;
                group2Workspace = mountEngineWorkspace(container, {
                    uibuilder,
                    // Presentation context only. The browser never authorizes tenant/vCPPS.
                    scope: { tenantId: 'server-verified', vcppsId: String(vcppsId.value || 'host-selection') },
                    runId: '',
                    onOpenExistingTab: name => {
                        const byName = {
                            'Rules': 'rules', 'Behavior Profile': 'behaviorProfile',
                            'AMBP Analytics': 'ambp', 'SKU': 'skus', 'Process Areas': 'processAreas'
                        };
                        if (byName[name]) currentTab.value = byName[name];
                    }, autoRefreshMs: 5000
                });
            } catch (e) {
                if (token === group2MountToken) container.textContent = `Execution Engine UI unavailable: ${e.message}`;
            }
        });
        onBeforeUnmount(() => { group2MountToken++; if (group2Workspace) group2Workspace.destroy(); });

        const selectedSku = ref('SKU1'); // For left panel viewing only
        const leftPanelViewSku = ref('SKU1'); // Independent left panel view
        const leftPanelCollapsed = ref(false); // Left panel collapse state
        const skusConfigured = ref(false);
        const processAreasConfigured = ref(false);
        const behaviorProfileConfigured = ref(false);
        const ambpConfigured = ref(false);
        const rulesConfigured = ref(false);
        const protocolConfigured = ref(false);

        // SKU configuration state
        const currentSkuIndex = ref(0);
        const skuConfigHistory = ref([]);
        const isDraftSaving = ref(false);
        const draftStatusMessage = ref('');
        let draftSaveTimeoutId = null;
        const initialFetchStarted = ref(false);
        const quickEditSku = ref('');

        // Per-SKU configuration tracking
        const skuConfigurationStates = ref({}); // Track configuration state per SKU

        // New rule structure supporting advanced features
        const newRule = ref({
            id: null,
            groupLogic: 'AND',
            conditions: [{
                processArea: '',
                machine: '',
                sensor: '',
                comparison: 'gt',
                value: 0,
                evaluationMode: 'real-time',
                duration: 0,
                hysteresis: 0,
                fuzzyThreshold: 0.1,
                spcRule: 'none'
            }],
            actions: [{
                processArea: '',
                machine: '',
                actuator: '',
                command: 'true',
                pulseDuration: 0,
                safetyInterlock: 'none'
            }],
            sku: '',
            plc: '',
            priority: 1,
            comment: '',
            isContinuous: false,
            wipBinCapacity: 100
        });

        // Session timer
        const formattedSessionTime = computed(() => {
            const minutes = Math.floor(sessionTime.value / 60);
            const seconds = sessionTime.value % 60;
            return `${minutes}:${seconds.toString().padStart(2, '0')}`;
        });

        // Computed properties for dropdowns - now based on current workflow SKU
        const currentSkuAreas = computed(() => {
            const workflowSku = getCurrentSku()?.name;
            if (!vcppsData.value?.skuAreas || !workflowSku) {
                return [];
            }
            return vcppsData.value.skuAreas[workflowSku] || [];
        });

        // Computed property for left panel view - independent of workflow
        const leftPanelAreas = computed(() => {
            if (!vcppsData.value?.skuAreas || !leftPanelViewSku.value) {
                return [];
            }
            return vcppsData.value.skuAreas[leftPanelViewSku.value] || [];
        });

        const machinesForProcessArea = (processAreaId) => {
            if (!processAreaId) return [];
            const processArea = currentSkuAreas.value.find(pa => pa.id === processAreaId);
            return processArea?.machineries || [];
        };

        const sensorsForMachine = (processAreaId, machineName) => {
            if (!processAreaId || !machineName) return [];
            const processArea = currentSkuAreas.value.find(pa => pa.id === processAreaId);
            const machine = processArea?.machineries.find(m => m.name === machineName);
            return machine?.sensors || [];
        };

        const actuatorsForMachine = (processAreaId, machineName) => {
            if (!processAreaId || !machineName) return [];
            const processArea = currentSkuAreas.value.find(pa => pa.id === processAreaId);
            const machine = processArea?.machineries.find(m => m.name === machineName);
            return machine?.actuators || [];
        };

        // Helper function to get process area display name (ID - Name) from process area ID
        const getProcessAreaDisplayName = (processAreaId) => {
            if (!processAreaId) return '';
            const processArea = currentSkuAreas.value.find(pa => pa.id === processAreaId);
            return processArea ? `${processArea.id} - ${processArea.name}` : processAreaId;
        };

        /** Strip parent prefix: P1M1 under P1 → M1, P1M1S1 under P1M1 → S1 (display only). */
        const stripParentPrefix = (childId, parentId) => {
            if (childId == null || childId === '') return '';
            const child = String(childId).trim();
            if (!parentId) return child;
            const parent = String(parentId).trim();
            if (parent && child.toUpperCase().startsWith(parent.toUpperCase())) {
                const rest = child.slice(parent.length);
                return rest || child;
            }
            return child;
        };

        const formatShortId = (component, parentId) => {
            if (!component) return '';
            const id = component.id != null ? String(component.id) : '';
            return stripParentPrefix(id, parentId) || id;
        };

        /** Display label: short id + name; stored values (machine.name, sensor.name) unchanged. */
        const formatComponentDisplayName = (component, parentId) => {
            if (!component) return '';
            const name = component.name != null ? String(component.name) : '';
            const shortId = formatShortId(component, parentId);
            if (shortId && name) return `${shortId} — ${name}`;
            return shortId || name;
        };

        const formatMachineDisplayName = (machine, processAreaId = '') => {
            if (!machine) return '';
            const name = machine.name != null ? String(machine.name) : '';
            const shortId = stripParentPrefix(machine.id, processAreaId);
            if (shortId && name && shortId !== name) return `${shortId} — ${name}`;
            return shortId || name || (machine.id != null ? String(machine.id) : '');
        };

        const formatMachineInArea = (processAreaId, machineName) => {
            if (!processAreaId || !machineName) return machineName || '';
            const pa = currentSkuAreas.value.find(p => p.id === processAreaId);
            const m = pa?.machineries?.find(x => x.name === machineName);
            return m ? formatMachineDisplayName(m, processAreaId) : String(machineName);
        };

        const findSensorInContext = (processAreaId, machineName, sensorRef) => {
            if (!processAreaId || !machineName || sensorRef == null) return null;
            const pa = currentSkuAreas.value.find(p => p.id === processAreaId);
            const m = pa?.machineries?.find(x => x.name === machineName);
            const ref = String(sensorRef);
            return m?.sensors?.find(s => s.name === ref || String(s.id) === ref) || null;
        };

        const findActuatorInContext = (processAreaId, machineName, actuatorRef) => {
            if (!processAreaId || !machineName || actuatorRef == null) return null;
            const pa = currentSkuAreas.value.find(p => p.id === processAreaId);
            const m = pa?.machineries?.find(x => x.name === machineName);
            const ref = String(actuatorRef);
            return m?.actuators?.find(a => a.name === ref || String(a.id) === ref) || null;
        };

        const formatSensorDisplayName = (processAreaId, machineName, sensorRef) => {
            const sensor = typeof sensorRef === 'object' ? sensorRef : findSensorInContext(processAreaId, machineName, sensorRef);
            if (sensor) {
                const m = currentSkuAreas.value.find(p => p.id === processAreaId)
                    ?.machineries?.find(x => x.name === machineName);
                return formatComponentDisplayName(sensor, m?.id);
            }
            return sensorRef != null ? String(sensorRef) : '';
        };

        const formatActuatorDisplayName = (processAreaId, machineName, actuatorRef) => {
            const actuator = typeof actuatorRef === 'object' ? actuatorRef : findActuatorInContext(processAreaId, machineName, actuatorRef);
            if (actuator) {
                const m = currentSkuAreas.value.find(p => p.id === processAreaId)
                    ?.machineries?.find(x => x.name === machineName);
                return formatComponentDisplayName(actuator, m?.id);
            }
            return actuatorRef != null ? String(actuatorRef) : '';
        };

        const isValidSkuVolume = (value) => {
            const n = Number(value);
            return Number.isFinite(n) && n >= 0;
        };

        // SKU data management
        const allUniqueSkus = ref([]);

        // Initialize SKUs from the data structure
        const initializeSkus = () => {
            if (!vcppsData.value?.skuAreas) {
                allUniqueSkus.value = [];
                return;
            }

            // Get SKUs from the SKU-keyed structure and merge with production data
            allUniqueSkus.value = Object.keys(vcppsData.value.skuAreas).map(skuName => {
                const productionData = vcppsData.value.skuProduction?.[skuName] || {};
                console.log(`Processing SKU ${skuName}:`, productionData);

                return {
                    name: skuName,
                    displayName: productionData.name || skuName,
                    minSimulationVolume: Number(productionData.volume ?? productionData.minimumSimulationVolume ?? 0) || 0,
                    dailyMinSimulationVolume: Number(productionData.dailyVolume ?? productionData.dailyMinimumVolume ?? 0) || 0
                };
            });

            console.log("Initialized SKUs:", allUniqueSkus.value);
        };

        // Watch for changes in vcppsData and reinitialize SKUs
        watch(() => vcppsData.value, (newData) => {
            if (newData?.skuAreas) {
                initializeSkus();
            }
        }, { deep: true });

        const getAllUniqueSkus = () => {
            return allUniqueSkus.value;
        };

        // SKU Configuration Functions
        const getCurrentSku = () => {
            if (!allUniqueSkus.value || allUniqueSkus.value.length === 0) return null;
            return allUniqueSkus.value[currentSkuIndex.value];
        };

        // Save current configuration state for the current SKU
        const saveCurrentSkuConfigState = () => {
            const currentSku = getCurrentSku();
            if (!currentSku) return;

            skuConfigurationStates.value[currentSku.name] = {
                skusConfigured: skusConfigured.value,
                processAreasConfigured: processAreasConfigured.value,
                behaviorProfileConfigured: behaviorProfileConfigured.value,
                ambpConfigured: ambpConfigured.value,
                rulesConfigured: rulesConfigured.value,
                protocolConfigured: protocolConfigured.value
            };
        };

        // Restore configuration state for the current SKU
        const restoreCurrentSkuConfigState = () => {
            const currentSku = getCurrentSku();
            if (!currentSku) return;

            const savedState = skuConfigurationStates.value[currentSku.name];
            if (savedState) {
                skusConfigured.value = savedState.skusConfigured;
                processAreasConfigured.value = savedState.processAreasConfigured;
                behaviorProfileConfigured.value = savedState.behaviorProfileConfigured;
                ambpConfigured.value = savedState.ambpConfigured;
                rulesConfigured.value = savedState.rulesConfigured;
                protocolConfigured.value = savedState.protocolConfigured;
            } else {
                // Reset to defaults if no saved state
                skusConfigured.value = false;
                processAreasConfigured.value = false;
                behaviorProfileConfigured.value = false;
                ambpConfigured.value = false;
                rulesConfigured.value = false;
                protocolConfigured.value = false;
            }
        };

        const initializeSkuConfigurationStatesFromLoadedData = () => {
            if (!allUniqueSkus.value || allUniqueSkus.value.length === 0) return;
            const hasAnyRules = Array.isArray(plcLogic.value) && plcLogic.value.length > 0;
            const hasProtocol = !!vcppsData.value?.communicationProtocol;
            const loadedStatus = String(vcppsData.value?.status || '').trim().toLowerCase();
            const hasPersistedSession = loadedStatus !== '' && loadedStatus !== 'created';

            const states = {};
            allUniqueSkus.value.forEach(sku => {
                const skuAreas = vcppsData.value?.skuAreas?.[sku.name] || [];
                const hasAreas = Array.isArray(skuAreas) && skuAreas.length > 0;
                const hasMachines = hasAreas && skuAreas.some(pa => Array.isArray(pa.machineries) && pa.machineries.length > 0);
                const unlocked = hasPersistedSession || hasMachines;

                states[sku.name] = {
                    skusConfigured: unlocked,
                    processAreasConfigured: unlocked,
                    behaviorProfileConfigured: unlocked && hasAnyRules,
                    ambpConfigured: unlocked && hasAnyRules,
                    rulesConfigured: unlocked && hasAnyRules,
                    protocolConfigured: unlocked && hasProtocol
                };
            });
            skuConfigurationStates.value = states;
        };

        const jumpToSkuForEditing = (skuName) => {
            if (!skuName || !Array.isArray(allUniqueSkus.value)) return;
            const targetIndex = allUniqueSkus.value.findIndex(s => s.name === skuName);
            if (targetIndex < 0) return;
            saveCurrentSkuConfigState();
            currentSkuIndex.value = targetIndex;
            leftPanelViewSku.value = skuName;
            restoreCurrentSkuConfigState();
        };

        const compareSkuStructures = (sourceSku, targetSku) => {
            // Get process areas for each SKU from the new structure
            const sourceAreas = vcppsData.value.skuAreas?.[sourceSku.name] || [];
            const targetAreas = vcppsData.value.skuAreas?.[targetSku.name] || [];

            // Compare structures
            if (sourceAreas.length !== targetAreas.length) {
                return { match: false, reason: 'Different number of process areas' };
            }

            for (let i = 0; i < sourceAreas.length; i++) {
                const source = sourceAreas[i];
                const target = targetAreas.find(t => t.id === source.id);

                if (!target) {
                    return { match: false, reason: `Process area ${source.name} not found in target SKU` };
                }

                if (source.machineries.length !== target.machineries.length) {
                    return { match: false, reason: `Different number of machines in ${source.name}` };
                }

                for (let j = 0; j < source.machineries.length; j++) {
                    const sourceMachine = source.machineries[j];
                    const targetMachine = target.machineries.find(m => m.name === sourceMachine.name);

                    if (!targetMachine) {
                        return { match: false, reason: `Machine ${sourceMachine.name} not found in ${source.name}` };
                    }

                    // Compare sensors
                    const sourceSensorNames = sourceMachine.sensors.map(s => s.name).sort();
                    const targetSensorNames = targetMachine.sensors.map(s => s.name).sort();
                    if (JSON.stringify(sourceSensorNames) !== JSON.stringify(targetSensorNames)) {
                        return { match: false, reason: `Different sensors in ${sourceMachine.name}` };
                    }

                    // Compare actuators
                    const sourceActuatorNames = sourceMachine.actuators.map(a => a.name).sort();
                    const targetActuatorNames = targetMachine.actuators.map(a => a.name).sort();
                    if (JSON.stringify(sourceActuatorNames) !== JSON.stringify(targetActuatorNames)) {
                        return { match: false, reason: `Different actuators in ${sourceMachine.name}` };
                    }
                }
            }

            return { match: true, reason: 'Structures match perfectly' };
        };

        const copySkuSettings = (fromSku, toSku) => {
            // Copy settings from SKU production data
            const fromSkuProduction = vcppsData.value.skuProduction?.[fromSku.name];
            const toSkuProduction = vcppsData.value.skuProduction?.[toSku.name];

            if (fromSkuProduction && toSkuProduction) {
                // Copy relevant production settings using both old and new field names
                toSkuProduction.volume = fromSkuProduction.volume;
                toSkuProduction.dailyVolume = fromSkuProduction.dailyVolume;
                toSkuProduction.minimumSimulationVolume = fromSkuProduction.volume;
                toSkuProduction.dailyMinimumVolume = fromSkuProduction.dailyVolume;
                toSkuProduction.defaultPercentage = fromSkuProduction.defaultPercentage;
                toSkuProduction.maximumSimulationVolume = fromSkuProduction.maximumSimulationVolume;
            }

            // Copy machine-level settings between SKU areas
            const fromAreas = vcppsData.value.skuAreas?.[fromSku.name] || [];
            const toAreas = vcppsData.value.skuAreas?.[toSku.name] || [];

            fromAreas.forEach(fromArea => {
                const toArea = toAreas.find(ta => ta.id === fromArea.id);
                if (toArea) {
                    // Copy process area settings
                    toArea.wipBinCapacity = fromArea.wipBinCapacity;
                    toArea.outputType = fromArea.outputType;

                    // Copy machine settings
                    fromArea.machineries.forEach(fromMachine => {
                        const toMachine = toArea.machineries.find(tm => tm.name === fromMachine.name);
                        if (toMachine) {
                            toMachine.capacity = fromMachine.capacity;
                            toMachine.inputSources = JSON.parse(JSON.stringify(fromMachine.inputSources || []));
                            toMachine.outputDestinations = JSON.parse(JSON.stringify(fromMachine.outputDestinations || []));
                            // Copy behavior profile configs as well
                            toMachine.mbpConfig = JSON.parse(JSON.stringify(
                                fromMachine.mbpConfig || { type: '', actuators: {}, sensors: {} }
                            ));
                            toMachine.ambp = JSON.parse(JSON.stringify(fromMachine.ambp || {}));
                        }
                    });
                }
            });
        };

        const nextSku = () => {
            // Validate current SKU before moving to next
            const currentSku = getCurrentSku();
            if (!currentSku) return;

            // Validate SKU data directly from the form
            const isValid = currentSku &&
                isValidSkuVolume(currentSku.minSimulationVolume) &&
                isValidSkuVolume(currentSku.dailyMinSimulationVolume);

            if (!isValid) {
                alert('Please ensure all settings for the current SKU are valid before proceeding.');
                return;
            }

            // Save current configuration state before moving
            saveCurrentSkuConfigState();

            // Update the skuProduction data with the form values
            if (!vcppsData.value.skuProduction) {
                vcppsData.value.skuProduction = {};
            }
            if (!vcppsData.value.skuProduction[currentSku.name]) {
                vcppsData.value.skuProduction[currentSku.name] = {};
            }

            // Sync form data back to skuProduction using the correct field names
            vcppsData.value.skuProduction[currentSku.name].volume = currentSku.minSimulationVolume;
            vcppsData.value.skuProduction[currentSku.name].dailyVolume = currentSku.dailyMinSimulationVolume;

            // Also update the legacy field names for backward compatibility
            vcppsData.value.skuProduction[currentSku.name].minimumSimulationVolume = currentSku.minSimulationVolume;
            vcppsData.value.skuProduction[currentSku.name].dailyMinimumVolume = currentSku.dailyMinSimulationVolume;

            // Record configuration
            skuConfigHistory.value.push({
                skuName: currentSku.name,
                timestamp: new Date().toISOString(),
                configured: true
            });

            // Move to process areas tab to continue the workflow for this SKU
            skusConfigured.value = true;
            currentTab.value = 'processAreas';
            // Scroll to top
            window.scrollTo({ top: 0, behavior: 'smooth' });
        };

        const prevSku = () => {
            if (currentSkuIndex.value > 0) {
                // Save current state before moving
                saveCurrentSkuConfigState();

                // Move to previous SKU
                currentSkuIndex.value--;
                quickEditSku.value = getCurrentSku()?.name || quickEditSku.value;

                // Restore configuration state for the previous SKU
                restoreCurrentSkuConfigState();

                // Remove from history
                skuConfigHistory.value.pop();

                // If going back to a configured SKU, stay on current tab or go to SKUs tab
                if (!skusConfigured.value) {
                    currentTab.value = 'skus';
                }
            }
        };

        const isFirstSku = computed(() => currentSkuIndex.value === 0);
        const isLastSku = computed(() => currentSkuIndex.value === allUniqueSkus.value.length - 1);
        const currentSkuNumber = computed(() => currentSkuIndex.value + 1);
        const totalSkuCount = computed(() => allUniqueSkus.value.length);

        const promptCopyFromFirstSku = () => {
            if (isFirstSku.value) return false;

            const firstSku = allUniqueSkus.value[0];
            const currentSku = getCurrentSku();

            const userChoice = confirm(`Do you want to copy the settings from ${firstSku.name} (${firstSku.displayName})?`);

            if (userChoice) {
                const comparison = compareSkuStructures(firstSku, currentSku);

                if (comparison.match) {
                    copySkuSettings(firstSku, currentSku);
                    alert(`Settings successfully copied from ${firstSku.name} to ${currentSku.name}!`);
                    return true;
                } else {
                    alert(`Cannot copy settings automatically. Reason: ${comparison.reason}\n\nPlease configure this SKU manually.`);
                    return false;
                }
            }

            return false;
        };

        const conditionDisplay = (comparison) => {
            return {
                'gt': '>',
                'lt': '<',
                'eq': '==',
                'ne': '!=',
                'gte': '>=',
                'lte': '<='
            }[comparison] || comparison;
        };

        // Machine grouping
        const getOtherMachines = (paIndex, mIndex) => {
            const processArea = currentSkuAreas.value[paIndex];
            return processArea?.machineries.filter((_, index) => index !== mIndex) || [];
        };

        // Machine capacity and flow configuration
        const configureMachineCapacity = (paIndex, mIndex) => {
            const processArea = currentSkuAreas.value[paIndex];
            if (!processArea) return;

            const machine = processArea.machineries[mIndex];
            if (!machineCapacities.value[processArea.name]) {
                machineCapacities.value[processArea.name] = {};
            }
            machineCapacities.value[processArea.name][machine.name] = {
                capacity: machine.capacity || 0,
                inputSources: machine.inputSources || [],
                outputDestinations: machine.outputDestinations || []
            };
        };

        // Get available machines from any process area
        const getAvailableMachines = () => {
            const machines = [];
            currentSkuAreas.value.forEach(pa => {
                pa.machineries.forEach(m => {
                    const idPrefix = m.id && String(m.id) !== String(m.name) ? `${m.id} — ` : '';
                    machines.push({
                        processArea: pa.name,
                        name: m.name,
                        displayName: `${idPrefix}${pa.name} - ${m.name}`
                    });
                });
            });
            return machines;
        };

        // Build deterministic default material flow for current SKU (source-buffer style):
        // - first machine input from Process Start
        // - each next machine input from previous machine
        // - each machine output to itself (source buffer)
        // - last machine additionally outputs to Process End
        const wireSequentialFlow = (areas) => {
            const list = Array.isArray(areas) ? areas : [];
            const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
            const orderedProcessAreas = [...list].sort((a, b) =>
                collator.compare(String(a.id || a.name || ''), String(b.id || b.name || ''))
            );
            const orderedMachineRefs = [];
            orderedProcessAreas.forEach((pa) => {
                const machines = [...(pa.machineries || [])].sort((a, b) =>
                    collator.compare(String(a.id || a.name || ''), String(b.id || b.name || ''))
                );
                machines.forEach((machine) => {
                    orderedMachineRefs.push({ processAreaName: pa.name, machine });
                });
            });
            orderedMachineRefs.forEach((currentRef, index) => {
                const prevRef = orderedMachineRefs[index - 1];
                const isLastMachine = index === orderedMachineRefs.length - 1;
                currentRef.machine.inputSources = prevRef
                    ? [{ type: 'machine', name: prevRef.machine.name, processArea: prevRef.processAreaName }]
                    : [{ type: 'wipBin', name: 'Process Start', processArea: 'System' }];
                currentRef.machine.outputDestinations = isLastMachine
                    ? [{ type: 'wipBin', name: 'Process End', processArea: 'System' }]
                    : [{ type: 'machine', name: currentRef.machine.name, processArea: currentRef.processAreaName }];
            });
        };

        const applyDefaultSequentialFlow = () => {
            if (!Array.isArray(currentSkuAreas.value) || currentSkuAreas.value.length === 0) {
                alert('No process areas available for this SKU.');
                return;
            }

            const confirmed = confirm(
                'Apply default sequential flow for this SKU?\n' +
                'This will replace current input/output mappings for all machines.'
            );
            if (!confirmed) return;
            const hasMachines = (currentSkuAreas.value || []).some((pa) => (pa.machineries || []).length);
            if (!hasMachines) {
                alert('No machines available to build default flow.');
                return;
            }
            wireSequentialFlow(currentSkuAreas.value);
        };

        const GATEWAY_TEST_DEFAULT_RULE_TEMPLATES = [
            {
                pa: 'P1',
                machine: 'Compound Mixer',
                sensor: 'Batch Temperature',
                comparison: 'gte',
                value: 80,
                actuator: 'Compound Feed Valve',
                command: 'true',
                comment: 'Mixer feed when batch is in range',
            },
            {
                pa: 'P1',
                machine: 'Tire Builder',
                sensor: 'Ply Tension',
                comparison: 'gte',
                value: 80,
                actuator: 'Bead Clamp',
                command: 'true',
                comment: 'Bead clamp when ply tension is in range',
            },
            {
                pa: 'P2',
                machine: 'Curing Press',
                sensor: 'Mold Temperature',
                comparison: 'gte',
                value: 160,
                actuator: 'Heat Zone',
                command: 'true',
                comment: 'Heat zone when mold is at cure temperature',
            },
            {
                pa: 'P2',
                machine: 'Inspection Station',
                sensor: 'Uniformity Index',
                comparison: 'gte',
                value: 90,
                actuator: 'Reject Gate',
                command: 'true',
                comment: 'Allow flow when uniformity is acceptable',
            },
        ];

        const isIndustryStarterSource = ref(false);
        const INDUSTRY_STARTER_SOURCE_URL =
            '/api/subscription/public/industry-templates/source';

        const refreshIndustryStarterSource = async (smid) => {
            const id = String(smid || '').trim();
            if (!id || id === 'N/A') {
                isIndustryStarterSource.value = false;
                return;
            }
            try {
                const res = await fetch(
                    `${INDUSTRY_STARTER_SOURCE_URL}?simulationSMID=${encodeURIComponent(id)}`
                );
                const raw = await res.text();
                let body = {};
                try {
                    body = JSON.parse(raw);
                } catch (_parseErr) {
                    throw new Error(
                        `Catalog lookup returned ${res.status} ${res.statusText || ''} (not JSON). ` +
                        'nginxapp must proxy this path to client.tiemac.com.'
                    );
                }
                const ok = res.ok && body.isIndustryStarterSource === true;
                isIndustryStarterSource.value = ok;
                console.log('[plc-logic] industry starter source', {
                    simulationSMID: id,
                    httpStatus: res.status,
                    isIndustryStarterSource: ok,
                });
            } catch (err) {
                isIndustryStarterSource.value = false;
                console.warn('[plc-logic] industry starter source lookup failed', err);
            }
        };

        const showGatewayTestRuleDefaults = computed(() => isIndustryStarterSource.value);
        const canPrefillTireStarter = computed(() => isIndustryStarterSource.value);

        const starterPrefillApplied = ref(false);

        const unlockStarterPrefillUi = () => {
            const unlocked = {
                skusConfigured: true,
                processAreasConfigured: true,
                behaviorProfileConfigured: true,
                ambpConfigured: true,
                rulesConfigured: true,
                protocolConfigured: true,
            };
            skusConfigured.value = true;
            processAreasConfigured.value = true;
            behaviorProfileConfigured.value = true;
            ambpConfigured.value = true;
            rulesConfigured.value = true;
            protocolConfigured.value = true;
            (allUniqueSkus.value || []).forEach((sku) => {
                skuConfigurationStates.value[sku.name] = { ...unlocked };
            });
            if (allUniqueSkus.value.length > 0) {
                currentSkuIndex.value = allUniqueSkus.value.length - 1;
                quickEditSku.value = getCurrentSku()?.name || quickEditSku.value;
            }
            starterPrefillApplied.value = true;
            currentTab.value = 'review';
        };

        const buildGatewayTestDefaultRule = (template, skuName, priority) => ({
            id: Date.now() + priority,
            groupLogic: 'AND',
            conditions: [{
                processArea: template.pa,
                machine: template.machine,
                sensor: template.sensor,
                comparison: template.comparison,
                value: template.value,
                evaluationMode: 'real-time',
                duration: 0,
                hysteresis: 0,
                fuzzyThreshold: 0.1,
                spcRule: 'none',
            }],
            actions: [{
                processArea: template.pa,
                machine: template.machine,
                actuator: template.actuator,
                command: template.command,
                pulseDuration: 0,
                safetyInterlock: 'none',
            }],
            sku: skuName,
            plc: '',
            priority,
            comment: template.comment,
            isContinuous: false,
            wipBinCapacity: 100,
        });

        const applyDefaultGatewayTestRules = () => {
            if (!showGatewayTestRuleDefaults.value) {
                alert('Default production rules are only available on a marked Industry Starter source plant.');
                return;
            }

            const skuName = getCurrentSku()?.name;
            if (!skuName) {
                alert('No SKU selected for rule defaults.');
                return;
            }

            const confirmed = confirm(
                `Apply default production rules for ${skuName}?\n` +
                'This replaces existing PLC rules for this SKU only.',
            );
            if (!confirmed) return;

            const areas = currentSkuAreas.value || [];
            const built = [];
            let priority = 1;

            GATEWAY_TEST_DEFAULT_RULE_TEMPLATES.forEach((template) => {
                const pa = areas.find((a) => a.id === template.pa);
                const machine = pa?.machineries?.find((m) => m.name === template.machine);
                const hasSensor = (machine?.sensors || []).some((s) => s.name === template.sensor);
                const hasActuator = (machine?.actuators || []).some((a) => a.name === template.actuator);
                if (!pa || !machine || !hasSensor || !hasActuator) return;
                built.push(buildGatewayTestDefaultRule(template, skuName, priority));
                priority += 1;
            });

            if (built.length === 0) {
                alert('Could not build default rules — plant structure does not match the tire production line.');
                return;
            }

            plcLogic.value = plcLogic.value.filter((rule) => rule.sku !== skuName);
            plcLogic.value.push(...built);
            rulesConfigured.value = true;
            executionLogs.value.push({
                id: Date.now(),
                timestamp: new Date().toISOString(),
                message: `Applied ${built.length} default rule(s) for ${skuName}`,
            });
        };

        const smPackNum = (v, fallback = 0) => {
            const n = parseFloat(v);
            return Number.isFinite(n) ? n : fallback;
        };

        // fix/v5 optional pack columns (xlsx) / optional pack fields (json).
        // A missing column or an empty cell means "not set": the field is not written at all, so
        // files without the new columns import exactly as before. Types are normalized so that
        // xlsx and json packs produce the same config (numbers as numbers, booleans as booleans).
        const smPackHas = (v) => v !== undefined && v !== null && String(v).trim() !== '';
        const smPackOptNum = (v) => {
            if (!smPackHas(v)) return undefined;
            const n = typeof v === 'number' ? v : parseFloat(String(v).trim());
            return Number.isFinite(n) ? n : undefined;
        };
        const smPackOptBool = (v) => {
            if (!smPackHas(v)) return undefined;
            if (typeof v === 'boolean') return v;
            const t = String(v).trim().toLowerCase();
            if (['true', '1', 'yes', 'y'].includes(t)) return true;
            if (['false', '0', 'no', 'n'].includes(t)) return false;
            return undefined;
        };
        const smPackOptStr = (v) => (smPackHas(v) ? String(v).trim() : undefined);
        const smPackOptJson = (v) => {
            if (!smPackHas(v)) return undefined;
            if (typeof v === 'object') return v;
            try { return JSON.parse(String(v)); } catch (_e) { return undefined; }
        };
        const smPackAssignDefined = (target, fields) => {
            Object.entries(fields).forEach(([k, v]) => { if (v !== undefined) target[k] = v; });
            return target;
        };
        // Per-SKU runtime fields (generic, any simulation): totalTarget (per-SKU total target,
        // fallback = legacy maximumSimulationVolume), additive (default true), productionUnit
        // (default 'units' at runtime). Only defined values are carried.
        const SM_PACK_SKU_FIELDS = ['totalTarget', 'additive', 'productionUnit'];
        const smPackSkuFields = (src) => smPackAssignDefined({}, {
            totalTarget: smPackOptNum(src?.totalTarget),
            additive: smPackOptBool(src?.additive),
            productionUnit: smPackOptStr(src?.productionUnit)
        });
        // fix/v6: find the live item (process area / machine / sensor / actuator) a pack item belongs to.
        // An exact id match wins; only when no item has that id the old rule applies (id OR name, first
        // match). Names are not unique: Grain 2 has two process areas named "Sifting" (P6, P8) and machines
        // with several sensors of the same name, so "first name match" overwrote P6 with P8's settings and
        // P8 never got its flows. When ids and names are unique (every other template) the result is
        // identical to the old rule.
        const smPackFindLive = (list, id, name) => {
            const arr = Array.isArray(list) ? list : [];
            if (id !== undefined && id !== null && id !== '') {
                const byId = arr.find((x) => x && x.id === id);
                if (byId) return byId;
            }
            return arr.find((x) => x && (x.id === id || x.name === name));
        };
        // Plant-level runtime fields: totalProductionTarget, cycleTimeSeconds, cycleTimeSource
        const smPackPlantFields = (src) => smPackAssignDefined({}, {
            totalProductionTarget: smPackOptNum(src?.totalProductionTarget),
            cycleTimeSeconds: smPackOptNum(src?.cycleTimeSeconds),
            cycleTimeSource: smPackOptStr(src?.cycleTimeSource)
        });
        const smPackRowValues = (obj, keys) => keys.map((k) => (obj[k] === undefined ? '' : obj[k]));
        const smPackJsonCell = (v) => {
            if (v === undefined || v === null) return '';
            if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) return '';
            return JSON.stringify(v);
        };
        // grouping fields that the xlsx Flow sheet has no own column for (written only when non-default)
        const smPackMachineExtra = (m) => smPackAssignDefined({}, {
            isGrouped: m?.isGrouped ? true : undefined,
            groupWith: m?.groupWith ? String(m.groupWith) : undefined,
            batchSize: (m?.batchSize != null && Number(m.batchSize) !== 1) ? Number(m.batchSize) : undefined
        });

        const rebuildMachineMbpConfig = (machine) => {
            const sensors = {};
            (machine.sensors || []).forEach((s, idx) => {
                const key = s.id || s.name || `sensor_${idx}`;
                sensors[key] = {
                    name: s.name || '',
                    behaviorType: s.behaviorType || 'random',
                    linkParams: s.linkParams || { multiplier: 1, offset: 0 },
                    timeParams: s.timeParams || {},
                    faultParams: s.faultParams || {},
                    enableFaults: !!s.enableFaults,
                    faultProbability: s.faultProbability ?? 5,
                    faultType: s.faultType || 'drift',
                    constantValue: s.constantValue ?? null,
                    from: s.from ?? 0,
                    to: s.to ?? 100
                };
            });
            const actuators = {};
            (machine.actuators || []).forEach((a, idx) => {
                const key = a.id || a.name || `actuator_${idx}`;
                actuators[key] = {
                    name: a.name || '',
                    motionType: a.motionType || 'random',
                    motionParams: a.motionParams || {},
                    from: a.from ?? null,
                    to: a.to ?? null
                };
            });
            machine.mbpConfig = { type: '', sensors, actuators };
        };

        const applySmPackToLoadedPlant = (pack) => {
            if (!pack || typeof pack !== 'object') {
                throw new Error('Invalid Smart Manufacturing pack');
            }
            vcppsData.value.skuSwitchingMode = pack.skuSwitchingMode || 'total';
            vcppsData.value.communicationProtocol = pack.communicationProtocol || 'MQTT';
            if (!vcppsData.value.data) vcppsData.value.data = {};
            vcppsData.value.data.communicationProtocol = pack.communicationProtocol || 'MQTT';
            // fix/v5: optional plant-level fields (only when the pack sets them)
            const plantFields = smPackPlantFields(pack);
            if (Object.keys(plantFields).length) {
                if (!vcppsData.value.vcppsDetails) vcppsData.value.vcppsDetails = {};
                Object.assign(vcppsData.value.vcppsDetails, plantFields);
            }

            const skuProd = pack.skuProduction || {};
            (allUniqueSkus.value || []).forEach((sku) => {
                const row = skuProd[sku.name];
                if (!row) return;
                sku.minSimulationVolume = smPackNum(row.volume ?? row.minimumSimulationVolume, sku.minSimulationVolume);
                sku.dailyMinSimulationVolume = smPackNum(row.dailyVolume ?? row.dailyMinimumVolume, sku.dailyMinSimulationVolume);
            });

            const liveAreas = vcppsData.value.skuAreas || {};
            Object.entries(pack.processAreas || {}).forEach(([sku, packPas]) => {
                const livePas = liveAreas[sku];
                if (!Array.isArray(livePas) || !Array.isArray(packPas)) return;
                packPas.forEach((ppa) => {
                    const lpa = smPackFindLive(livePas, ppa.id, ppa.name);
                    if (!lpa) return;
                    lpa.outputType = ppa.outputType || lpa.outputType || 'discrete';
                    lpa.isContinuous = !!ppa.isContinuous;
                    lpa.wipBinCapacity = smPackNum(ppa.wipBinCapacity, lpa.wipBinCapacity || 100);
                    lpa.skuName = ppa.skuName || sku;
                    if (ppa.skuDisplayName) lpa.skuDisplayName = ppa.skuDisplayName;
                    if (Array.isArray(ppa.wipBins)) lpa.wipBins = JSON.parse(JSON.stringify(ppa.wipBins));
                    if (ppa.skuData) lpa.skuData = { ...(lpa.skuData || {}), ...ppa.skuData };
                    (ppa.machineries || []).forEach((pm) => {
                        const lm = smPackFindLive(lpa.machineries, pm.id, pm.name);
                        if (!lm) return;
                        if (pm.capacity != null) lm.capacity = smPackNum(pm.capacity, lm.capacity);
                        lm.isGrouped = !!pm.isGrouped;
                        lm.groupWith = pm.groupWith || '';
                        lm.batchSize = smPackNum(pm.batchSize, 1);
                        if (Array.isArray(pm.inputSources)) lm.inputSources = JSON.parse(JSON.stringify(pm.inputSources));
                        if (Array.isArray(pm.outputDestinations)) lm.outputDestinations = JSON.parse(JSON.stringify(pm.outputDestinations));
                        if (pm.ambp) lm.ambp = JSON.parse(JSON.stringify(pm.ambp));
                        (pm.sensors || []).forEach((ps) => {
                            const ls = smPackFindLive(lm.sensors, ps.id, ps.name);
                            if (!ls) return;
                            const linked = ps.linkedActuator
                                ? smPackFindLive(lm.actuators, ps.linkedActuator, ps.linkedActuator)
                                : null;
                            Object.assign(ls, {
                                behaviorType: ps.behaviorType || ls.behaviorType || 'random',
                                linkedActuator: linked ? (linked.id || linked.name) : (ps.linkedActuator || ''),
                                linkFunction: ps.linkFunction || 'direct',
                                linkParams: ps.linkParams || { multiplier: 1, offset: 0 },
                                timePattern: ps.timePattern || 'linear',
                                timeParams: ps.timeParams || { rate: 1, min: smPackNum(ls.from), max: smPackNum(ls.to, 100) },
                                constantValue: ps.constantValue ?? null,
                                randomness: ps.randomness ?? ls.randomness ?? 5,
                                errorRate: ps.errorRate ?? ls.errorRate ?? 0,
                                enableFaults: false,
                                faultProbability: 5,
                                faultType: ps.faultType || 'drift',
                                faultParams: ps.faultParams || { driftAmount: 5, stuckValue: 0, noiseLevel: 2 }
                            });
                        });
                        (pm.actuators || []).forEach((pa) => {
                            const la = smPackFindLive(lm.actuators, pa.id, pa.name);
                            if (!la) return;
                            la.motionType = pa.motionType || 'random';
                            la.motionParams = pa.motionParams || {};
                        });
                        rebuildMachineMbpConfig(lm);
                    });
                });
            });

            // fix/v5: optional per-SKU fields (skuProduction[sku].totalTarget / additive / productionUnit)
            // go to skuData of every process area of that SKU (the runtime reads skuData of the SKU's
            // first area). Packs without them leave skuData untouched.
            Object.entries(skuProd).forEach(([sku, row]) => {
                const fields = smPackSkuFields(row);
                if (!Object.keys(fields).length) return;
                (liveAreas[sku] || []).forEach((lpa) => {
                    lpa.skuData = { ...(lpa.skuData || {}), ...fields };
                });
            });

            if (Array.isArray(pack.plcLogic)) {
                plcLogic.value = JSON.parse(JSON.stringify(pack.plcLogic));
            }
            unlockStarterPrefillUi();
        };

        const parseSmPackWorkbook = (wb) => {
            if (typeof XLSX === 'undefined') {
                throw new Error('XLSX parser is not loaded');
            }
            const sheetRows = (name) => XLSX.utils.sheet_to_json(wb.Sheets[name] || {}, { defval: '' });
            const skuRows = sheetRows('SKUs');
            const first = skuRows[0] || {};
            const pack = {
                skuSwitchingMode: first.skuSwitchingMode || 'total',
                communicationProtocol: first.communicationProtocol || 'MQTT',
                skuProduction: {},
                plcLogic: [],
                processAreas: {},
                dropped: sheetRows('Dropped').map((r) => r.dropped).filter(Boolean)
            };
            skuRows.forEach((r) => {
                if (!r.skuId) return;
                pack.skuProduction[r.skuId] = {
                    volume: smPackNum(r.volume),
                    dailyVolume: smPackNum(r.dailyVolume),
                    minimumSimulationVolume: smPackNum(r.minimumSimulationVolume || r.volume),
                    dailyMinimumVolume: smPackNum(r.dailyMinimumVolume || r.dailyVolume),
                    dailyTarget: smPackNum(r.dailyTarget || r.dailyVolume),
                    maximumSimulationVolume: smPackNum(r.maximumSimulationVolume || r.volume),
                    defaultPercentage: 50,
                    // fix/v5 optional columns: totalTarget, additive, productionUnit
                    ...smPackSkuFields(r)
                };
            });
            // fix/v5 optional plant-level columns (SKUs sheet, first row that has a value):
            // totalProductionTarget, cycleTimeSeconds, cycleTimeSource
            ['totalProductionTarget', 'cycleTimeSeconds', 'cycleTimeSource'].forEach((k) => {
                const row = skuRows.find((r) => smPackHas(r[k]));
                if (row) Object.assign(pack, smPackPlantFields({ [k]: row[k] }));
            });
            const paMap = {};
            sheetRows('ProcessAreas').forEach((r) => {
                if (!r.skuId || !r.paId) return;
                const key = `${r.skuId}::${r.paId}`;
                if (!paMap[key]) {
                    paMap[key] = {
                        skuId: r.skuId,
                        id: r.paId,
                        name: r.paName,
                        skuName: r.skuId,
                        skuDisplayName: r.skuDisplayName,
                        outputType: r.outputType || 'discrete',
                        isContinuous: String(r.isContinuous).toLowerCase() === 'true',
                        wipBinCapacity: smPackNum(r.wipBinCapacity, 100),
                        wipBins: [],
                        machineries: []
                    };
                }
                // fix/v5 optional column skuDataJson: the process area's skuData object (JSON text)
                const skuDataOpt = smPackOptJson(r.skuDataJson);
                if (skuDataOpt && typeof skuDataOpt === 'object' && !paMap[key].skuData) paMap[key].skuData = skuDataOpt;
                if (r.wipBinName) {
                    paMap[key].wipBins.push({
                        name: r.wipBinName,
                        type: r.wipBinType || 'intermediate',
                        capacity: smPackNum(r.wipBinCap || r.wipBinCapacity, 100)
                    });
                }
            });
            const machineMap = {};
            const ensureMachine = (r) => {
                const key = `${r.skuId}::${r.paId}::${r.machineName}`;
                if (!machineMap[key]) {
                    machineMap[key] = {
                        skuId: r.skuId,
                        paId: r.paId,
                        id: r.machineId || r.machineName,
                        name: r.machineName,
                        capacity: smPackNum(r.capacity, 0),
                        isGrouped: false,
                        groupWith: '',
                        batchSize: 1,
                        inputSources: [],
                        outputDestinations: [],
                        sensors: [],
                        actuators: [],
                        mbpConfig: { type: '', sensors: {}, actuators: {} },
                        ambp: {
                            mttf: { enabled: false, distribution: 'weibull', beta: 1.5, eta: 50000, lambda: 0.00002 },
                            liquidFlow: { enabled: false, distribution: 'normal', mean: 100, stdDev: 5, shape: 2, scale: 50 },
                            energy: { enabled: false, distribution: 'normal', mean: 500, stdDev: 20, shape: 3, scale: 100, lambda: 0.00001 },
                            quality: { enabled: false, distribution: 'binomial', trials: 100, probability: 0.02, lambda: 0.005 },
                            supplyChain: { enabled: false, distribution: 'exponential', lambda: 0.0001, mean: 100, stdDev: 10 }
                        }
                    };
                }
                return machineMap[key];
            };
            sheetRows('Flow').forEach((r) => {
                if (!r.machineName) return;
                const machine = ensureMachine(r);
                const hop = { type: r.type, name: r.name, processArea: r.processArea };
                // fix/v5 optional column share: relative output share of this destination (default: equal split)
                const share = smPackOptNum(r.share);
                if (share !== undefined && r.direction === 'output') hop.share = share;
                if (r.direction === 'input') machine.inputSources.push(hop);
                if (r.direction === 'output') machine.outputDestinations.push(hop);
                if (r.capacity !== '') machine.capacity = smPackNum(r.capacity, machine.capacity);
                if (r.machineId) machine.id = r.machineId;
                // fix/v5 optional column machineJson: extra machine fields (e.g. productionMode, inputMode,
                // outputMode, conversionRatio, productionUnit, outputUnit, isGrouped, groupWith, batchSize,
                // qualityControl). Applied once per machine.
                const extra = smPackOptJson(r.machineJson);
                if (extra && typeof extra === 'object' && !machine._extraApplied) {
                    Object.assign(machine, extra);
                    machine._extraApplied = true;
                }
            });
            sheetRows('Sensors').forEach((r) => {
                if (!r.machineName || !r.sensorName) return;
                const machine = ensureMachine(r);
                const from = smPackNum(r.from, 0);
                const to = smPackNum(r.to, 100);
                machine.sensors.push({
                    id: r.sensorId || r.sensorName,
                    name: r.sensorName,
                    from,
                    to,
                    unit: r.unit || '',
                    randomness: smPackNum(r.randomness, 5),
                    errorRate: 0,
                    behaviorType: r.behaviorType || 'random',
                    linkedActuator: r.linkedActuator || '',
                    linkFunction: r.linkFunction || 'direct',
                    linkParams: { multiplier: 1, offset: 0 },
                    timePattern: r.timePattern || 'linear',
                    timeParams: { rate: 1, min: from, max: to },
                    constantValue: null,
                    enableFaults: false,
                    faultProbability: 5,
                    faultType: 'drift',
                    faultParams: { driftAmount: 5, stuckValue: 0, noiseLevel: 2 }
                });
                // fix/v5 optional sensor columns: timeParamsJson, linkParamsJson, constantValue, errorRate
                const sensor = machine.sensors[machine.sensors.length - 1];
                const tp = smPackOptJson(r.timeParamsJson);
                if (tp && typeof tp === 'object') sensor.timeParams = tp;
                const lp = smPackOptJson(r.linkParamsJson);
                if (lp && typeof lp === 'object') sensor.linkParams = lp;
                const cv = smPackOptNum(r.constantValue);
                if (cv !== undefined) sensor.constantValue = cv;
                const er = smPackOptNum(r.errorRate);
                if (er !== undefined) sensor.errorRate = er;
            });
            sheetRows('Actuators').forEach((r) => {
                if (!r.machineName || !r.actuatorName) return;
                const machine = ensureMachine(r);
                let motionParams = {};
                if (r.motionParamsJson) {
                    try { motionParams = JSON.parse(r.motionParamsJson); } catch (_e) { motionParams = {}; }
                }
                machine.actuators.push({
                    id: r.actuatorId || r.actuatorName,
                    name: r.actuatorName,
                    from: smPackNum(r.from, 0),
                    to: smPackNum(r.to, 1),
                    unit: r.unit || '',
                    motionType: r.motionType || 'random',
                    motionParams
                });
            });
            sheetRows('AMBP').forEach((r) => {
                if (!r.machineName || !r.family) return;
                const machine = ensureMachine(r);
                if (!machine.ambp[r.family]) return;
                machine.ambp[r.family].enabled = String(r.enabled).toLowerCase() === 'true';
                if (r.distribution) machine.ambp[r.family].distribution = r.distribution;
                // fix/v5 optional column paramsJson: full AMBP family parameters
                const params = smPackOptJson(r.paramsJson);
                if (params && typeof params === 'object') {
                    machine.ambp[r.family] = { ...machine.ambp[r.family], ...params, enabled: machine.ambp[r.family].enabled };
                }
            });
            Object.values(machineMap).forEach((machine) => {
                delete machine._extraApplied;
                const paKey = `${machine.skuId}::${machine.paId}`;
                if (!paMap[paKey]) return;
                rebuildMachineMbpConfig(machine);
                paMap[paKey].machineries.push(machine);
            });
            Object.values(paMap).forEach((pa) => {
                if (!pack.processAreas[pa.skuId]) pack.processAreas[pa.skuId] = [];
                pack.processAreas[pa.skuId].push(pa);
            });
            let ruleId = Date.now();
            sheetRows('Rules').forEach((r) => {
                if (!r.machineName || !r.sensorName || !r.actuatorName) return;
                pack.plcLogic.push({
                    id: ruleId++,
                    groupLogic: r.groupLogic || 'AND',
                    conditions: [{
                        processArea: r.paId,
                        machine: r.machineName,
                        sensor: r.sensorName,
                        comparison: r.comparison || 'gt',
                        value: smPackNum(r.value),
                        evaluationMode: 'real-time',
                        duration: 0,
                        hysteresis: 0,
                        fuzzyThreshold: 0.1,
                        spcRule: 'none'
                    }],
                    actions: [{
                        processArea: r.paId,
                        machine: r.machineName,
                        actuator: r.actuatorName,
                        command: String(r.command),
                        pulseDuration: 0,
                        safetyInterlock: 'none'
                    }],
                    sku: r.skuId,
                    plc: '',
                    priority: 1,
                    comment: r.comment || '',
                    isContinuous: false,
                    wipBinCapacity: 100
                });
            });
            return pack;
        };

        const applyGatewayTestSmPack = () => {
            if (!canPrefillTireStarter.value) {
                alert('Prefill is only available on a marked Industry Starter source plant.');
                return;
            }
            try {
                const skuKeys = Object.keys(vcppsData.value.skuAreas || {});
                skuKeys.forEach((skuName) => {
                    const areas = vcppsData.value.skuAreas[skuName] || [];
                    wireSequentialFlow(areas);
                    const sku = (allUniqueSkus.value || []).find((s) => s.name === skuName);
                    const volume = smPackNum(sku?.minSimulationVolume || sku?.volume, 1440);
                    areas.forEach((pa, paIdx) => {
                        pa.outputType = pa.outputType || 'discrete';
                        pa.isContinuous = false;
                        pa.wipBinCapacity = smPackNum(pa.wipBinCapacity, 100);
                        pa.skuName = skuName;
                        if (sku?.displayName) pa.skuDisplayName = sku.displayName;
                        if (paIdx === 0) pa.wipBins = [{ name: 'Process Start', capacity: volume, type: 'input' }];
                        else if (paIdx === areas.length - 1) pa.wipBins = [{ name: 'Process End', capacity: volume, type: 'finished' }];
                        else pa.wipBins = [];
                        (pa.machineries || []).forEach((machine) => {
                            const firstAct = (machine.actuators || [])[0];
                            const firstActId = firstAct?.id || firstAct?.name || '';
                            (machine.sensors || []).forEach((s) => {
                                const name = String(s.name || '');
                                const from = smPackNum(s.from ?? s.minRange, 0);
                                const to = smPackNum(s.to ?? s.maxRange, 100);
                                s.from = s.from ?? from;
                                s.to = s.to ?? to;
                                s.linkFunction = 'direct';
                                s.linkParams = s.linkParams || { multiplier: 1, offset: 0 };
                                s.timeParams = { rate: 1, min: from, max: to };
                                s.enableFaults = false;
                                s.faultType = s.faultType || 'drift';
                                s.faultParams = s.faultParams || { driftAmount: 5, stuckValue: 0, noiseLevel: 2 };
                                if (/temperature|pressure|speed/i.test(name)) {
                                    s.behaviorType = 'time-based';
                                    s.timePattern = 'sinusoidal';
                                    s.linkedActuator = '';
                                } else if (/position|tension/i.test(name) && firstActId) {
                                    s.behaviorType = 'linked';
                                    s.linkedActuator = firstActId;
                                    s.timePattern = 'linear';
                                } else {
                                    s.behaviorType = 'random';
                                    s.linkedActuator = '';
                                    s.timePattern = 'linear';
                                }
                            });
                            (machine.actuators || []).forEach((a) => {
                                const from = smPackNum(a.from ?? a.start, 0);
                                const to = smPackNum(a.to ?? a.end, 1);
                                if (/gate/i.test(a.name || '')) {
                                    a.motionType = 'stepped';
                                    a.motionParams = { stepSize: 1, stepsPerCycle: 4, min: from, max: to };
                                } else {
                                    a.motionType = 'linear';
                                    a.motionParams = { start: from, end: to, step: Math.max(0.1, (to - from) / 10) };
                                }
                            });
                            if (!machine.ambp) machine.ambp = {};
                            ['mttf', 'liquidFlow', 'energy', 'quality', 'supplyChain'].forEach((family) => {
                                if (!machine.ambp[family]) machine.ambp[family] = { enabled: false };
                            });
                            const mName = String(machine.name || '');
                            machine.ambp.mttf.enabled = /mixer/i.test(mName);
                            machine.ambp.energy.enabled = /curing|press/i.test(mName);
                            machine.ambp.quality.enabled = /builder|inspection/i.test(mName);
                            rebuildMachineMbpConfig(machine);
                        });
                    });
                });

                const inRange = (sensor, fallback) => {
                    const from = smPackNum(sensor?.from ?? sensor?.minRange, fallback);
                    const to = smPackNum(sensor?.to ?? sensor?.maxRange, fallback);
                    if (fallback >= from && fallback <= to) return fallback;
                    return Math.round((from + to) / 2);
                };
                const built = [];
                let priority = 1;
                skuKeys.forEach((skuName) => {
                    const areas = vcppsData.value.skuAreas[skuName] || [];
                    GATEWAY_TEST_DEFAULT_RULE_TEMPLATES.forEach((template) => {
                        const pa = areas.find((a) => a.id === template.pa);
                        const machine = pa?.machineries?.find((m) => m.name === template.machine);
                        const sensor = (machine?.sensors || []).find((s) => s.name === template.sensor);
                        const hasActuator = (machine?.actuators || []).some((a) => a.name === template.actuator);
                        if (!pa || !machine || !sensor || !hasActuator) return;
                        const value = inRange(sensor, template.value);
                        ['gte', 'lt'].forEach((comparison) => {
                            built.push(buildGatewayTestDefaultRule({
                                ...template,
                                comparison,
                                value,
                                command: comparison === 'gte' ? 'true' : 'false',
                                comment: `${template.comment} (${comparison === 'gte' ? 'on' : 'off'})`
                            }, skuName, priority));
                            priority += 1;
                        });
                    });
                });
                if (built.length === 0) {
                    alert('Could not build SM pack — plant names do not match the tire production line.');
                    return;
                }
                plcLogic.value = built;
                vcppsData.value.communicationProtocol = 'MQTT';
                if (!vcppsData.value.data) vcppsData.value.data = {};
                vcppsData.value.data.communicationProtocol = 'MQTT';
                vcppsData.value.skuSwitchingMode = vcppsData.value.skuSwitchingMode || 'total';
                unlockStarterPrefillUi();
                executionLogs.value.push({
                    id: Date.now(),
                    timestamp: new Date().toISOString(),
                    message: `Prefill Smart Manufacturing (${built.length} rules, MQTT, sequential flow, WIP bins, BP/AMBP)`
                });
                alert('Prefill complete. Review the last SKU, then click Save Final Configuration.');
            } catch (err) {
                console.error(err);
                alert(`Failed to load SM pack: ${err.message || err}`);
            }
        };

        const importSmPackFile = async (event) => {
            const file = event?.target?.files?.[0];
            if (!file) return;
            try {
                let pack;
                if (/\.json$/i.test(file.name) || file.type === 'application/json') {
                    pack = JSON.parse(await file.text());
                } else {
                    const buf = await file.arrayBuffer();
                    const wb = XLSX.read(buf, { type: 'array' });
                    pack = parseSmPackWorkbook(wb);
                }
                if (pack?.schemaVersion === 'taaib.smart-manufacturing-seed/1.0') {
                    throw new Error(
                        'This file is an Addendum 2 seed DTO, not a PLC Logic pack. Import Smart_Manufacturing_* xlsx/json for now.'
                    );
                }
                applySmPackToLoadedPlant(pack);
                executionLogs.value.push({
                    id: Date.now(),
                    timestamp: new Date().toISOString(),
                    message: `Imported SM pack from ${file.name} (${(pack.plcLogic || []).length} rules)`
                });
                alert(`Imported ${file.name}. Review, then click Save Final Configuration.`);
            } catch (err) {
                console.error(err);
                alert(`Could not import pack: ${err.message || err}`);
            } finally {
                event.target.value = '';
            }
        };

        const sanitizeSmPackFilePart = (value) => {
            const cleaned = String(value || 'plant')
                .trim()
                .replace(/[^a-zA-Z0-9_-]+/g, '_')
                .replace(/^_+|_+$/g, '')
                .slice(0, 60);
            return cleaned || 'plant';
        };

        const defaultEmptyAmbp = () => ({
            mttf: { enabled: false, distribution: 'weibull', beta: 1.5, eta: 50000, lambda: 0.00002 },
            liquidFlow: { enabled: false, distribution: 'normal', mean: 100, stdDev: 5, shape: 2, scale: 50 },
            energy: { enabled: false, distribution: 'normal', mean: 500, stdDev: 20, shape: 3, scale: 100, lambda: 0.00001 },
            quality: { enabled: false, distribution: 'binomial', trials: 100, probability: 0.02, lambda: 0.005 },
            supplyChain: { enabled: false, distribution: 'exponential', lambda: 0.0001, mean: 100, stdDev: 10 },
        });

        // Build pack from the loaded plant. emptyForAi keeps topology/catalog, clears rules + BP/AMBP for AI fill.
        const buildSmPackFromLoadedPlant = ({ emptyForAi = false } = {}) => {
            const skuProduction = {};
            const processAreas = {};
            (allUniqueSkus.value || []).forEach((sku) => {
                const skuId = sku.name;
                const saved = vcppsData.value.skuProduction?.[skuId] || {};
                const volume = smPackNum(
                    saved.volume ?? saved.minimumSimulationVolume ?? sku.minSimulationVolume,
                    0
                );
                const dailyVolume = smPackNum(
                    saved.dailyVolume ?? saved.dailyMinimumVolume ?? sku.dailyMinSimulationVolume,
                    0
                );
                skuProduction[skuId] = {
                    volume,
                    dailyVolume,
                    minimumSimulationVolume: smPackNum(saved.minimumSimulationVolume ?? volume, volume),
                    dailyMinimumVolume: smPackNum(saved.dailyMinimumVolume ?? dailyVolume, dailyVolume),
                    dailyTarget: smPackNum(saved.dailyTarget ?? dailyVolume, dailyVolume),
                    maximumSimulationVolume: smPackNum(saved.maximumSimulationVolume ?? volume, volume),
                    defaultPercentage: smPackNum(saved.defaultPercentage, 50),
                };
                const livePas = vcppsData.value.skuAreas?.[skuId] || [];
                // fix/v5: optional per-SKU fields from the first area's skuData (or saved skuProduction)
                if (!emptyForAi) {
                    Object.assign(skuProduction[skuId], smPackSkuFields({ ...saved, ...(livePas[0]?.skuData || {}) }));
                }
                processAreas[skuId] = livePas.map((pa) => {
                    const cloned = JSON.parse(JSON.stringify(pa));
                    cloned.skuName = cloned.skuName || skuId;
                    cloned.skuDisplayName = cloned.skuDisplayName || sku.displayName || skuId;
                    (cloned.machineries || []).forEach((machine) => {
                        if (emptyForAi) {
                            // Catalog only: keep machines/sensors/actuators + ranges. Clear flow, BP, AMBP for AI.
                            machine.inputSources = [];
                            machine.outputDestinations = [];
                            machine.ambp = {};
                            machine.mbpConfig = { type: '', sensors: {}, actuators: {} };
                            (machine.sensors || []).forEach((s) => {
                                const from = smPackNum(s.from ?? s.minRange, 0);
                                const to = smPackNum(s.to ?? s.maxRange, 100);
                                s.from = from;
                                s.to = to;
                                s.behaviorType = '';
                                s.linkedActuator = '';
                                s.linkFunction = '';
                                s.linkParams = {};
                                s.timePattern = '';
                                s.timeParams = {};
                                s.constantValue = null;
                                s.randomness = '';
                                s.errorRate = '';
                                s.enableFaults = false;
                                s.faultProbability = '';
                                s.faultType = '';
                                s.faultParams = {};
                            });
                            (machine.actuators || []).forEach((a) => {
                                a.motionType = '';
                                a.motionParams = {};
                            });
                        }
                    });
                    return cloned;
                });
            });

            return {
                skuSwitchingMode: vcppsData.value.skuSwitchingMode || 'total',
                communicationProtocol: vcppsData.value.communicationProtocol
                    || vcppsData.value.data?.communicationProtocol
                    || 'MQTT',
                // fix/v5: optional plant-level fields (only when set on the plant)
                ...(emptyForAi ? {} : smPackPlantFields(vcppsData.value.vcppsDetails || {})),
                skuProduction,
                processAreas,
                plcLogic: emptyForAi ? [] : JSON.parse(JSON.stringify(plcLogic.value || [])),
                dropped: emptyForAi
                    ? [
                        'EMPTY pack for AI: catalog only (SKUs, PAs, machines, sensor/actuator ids+ranges). Flow, Rules, BP and AMBP are blank — fill using Smart_Manufacturing_NodeRED_Config_Contract_for_AI.md. Do not rename machines/sensors.',
                    ]
                    : [],
            };
        };

        const smPackToWorkbook = (pack, { emptyForAi = false } = {}) => {
            if (typeof XLSX === 'undefined') {
                throw new Error('XLSX library is not loaded');
            }
            const simLabel = userFriendlyName.value
                || vcppsData.value?.otherInformation?.userFriendlyName
                || 'Industry_Starter';
            const readme = [
                ['Smart Manufacturing pack for PLC Logic Import/Export'],
                ['Simulation', simLabel],
                ['Mode', emptyForAi ? 'EMPTY_FOR_AI (catalog only — Flow/Rules/BP/AMBP blank)' : 'CURRENT (full export)'],
                ['Contract', 'industry-templates/Smart_Manufacturing_NodeRED_Config_Contract_for_AI.md'],
                ['Import', 'PLC Logic → Import Excel/JSON on the marked Industry Starter source plant'],
                [''],
                ['Identity'],
                ['Rules processArea', 'PA id (P1)'],
                ['Rules machine / sensor / actuator', 'exact names from this workbook'],
                ['Flow processArea', 'PA name, or System'],
                ['command', 'strings true / false only'],
                ['Do not emit', 'currentValue, OPEN/TRIP, BoundedNormal, MQTT topics, AAS paths'],
            ];
            const skus = [[
                'skuId', 'displayName', 'volume', 'dailyVolume', 'minimumSimulationVolume',
                'dailyMinimumVolume', 'dailyTarget', 'maximumSimulationVolume',
                'skuSwitchingMode', 'communicationProtocol',
                // fix/v5 optional columns (empty = not set)
                'totalTarget', 'additive', 'productionUnit',
                'totalProductionTarget', 'cycleTimeSeconds', 'cycleTimeSource',
            ]];
            Object.entries(pack.skuProduction || {}).forEach(([skuId, prod]) => {
                const displayName = (pack.processAreas?.[skuId] || [])
                    .map((pa) => pa.skuDisplayName)
                    .find(Boolean) || skuId;
                skus.push([
                    skuId,
                    displayName,
                    prod.volume,
                    prod.dailyVolume,
                    prod.minimumSimulationVolume,
                    prod.dailyMinimumVolume,
                    prod.dailyTarget,
                    prod.maximumSimulationVolume,
                    pack.skuSwitchingMode,
                    pack.communicationProtocol,
                    ...smPackRowValues(smPackSkuFields(prod), SM_PACK_SKU_FIELDS),
                    ...smPackRowValues(smPackPlantFields(pack), ['totalProductionTarget', 'cycleTimeSeconds', 'cycleTimeSource']),
                ]);
            });
            const pas = [[
                'skuId', 'paId', 'paName', 'skuDisplayName', 'outputType', 'isContinuous',
                'wipBinCapacity', 'wipBinName', 'wipBinType', 'wipBinCap',
                'skuDataJson', // fix/v5 optional
            ]];
            const flow = [[
                'skuId', 'paId', 'paName', 'machineId', 'machineName', 'capacity',
                'direction', 'type', 'name', 'processArea',
                'share', 'machineJson', // fix/v5 optional
            ]];
            const sensors = [[
                'skuId', 'paId', 'machineName', 'sensorId', 'sensorName', 'from', 'to', 'unit',
                'behaviorType', 'linkedActuator', 'linkFunction', 'timePattern', 'randomness',
                'timeParamsJson', 'linkParamsJson', 'constantValue', 'errorRate', // fix/v5 optional
            ]];
            const actuators = [[
                'skuId', 'paId', 'machineName', 'actuatorId', 'actuatorName', 'from', 'to', 'unit',
                'motionType', 'motionParamsJson',
            ]];
            const ambp = [['skuId', 'paId', 'machineName', 'family', 'enabled', 'distribution', 'paramsJson']]; // paramsJson: fix/v5 optional
            const rules = [[
                'skuId', 'paId', 'machineName', 'sensorName', 'comparison', 'value',
                'actuatorName', 'command', 'groupLogic', 'comment',
            ]];

            Object.entries(pack.processAreas || {}).forEach(([skuId, areas]) => {
                (areas || []).forEach((pa) => {
                    if (Array.isArray(pa.wipBins) && pa.wipBins.length) {
                        pa.wipBins.forEach((wb) => {
                            pas.push([
                                skuId, pa.id, pa.name, pa.skuDisplayName, pa.outputType || 'discrete',
                                !!pa.isContinuous, smPackNum(pa.wipBinCapacity, 100),
                                wb.name, wb.type || 'intermediate', smPackNum(wb.capacity, 100),
                                smPackJsonCell(emptyForAi ? undefined : pa.skuData),
                            ]);
                        });
                    } else {
                        pas.push([
                            skuId, pa.id, pa.name, pa.skuDisplayName, pa.outputType || 'discrete',
                            !!pa.isContinuous, smPackNum(pa.wipBinCapacity, 100), '', '', '',
                            smPackJsonCell(emptyForAi ? undefined : pa.skuData),
                        ]);
                    }
                    (pa.machineries || []).forEach((m) => {
                        if (!emptyForAi) {
                            (m.inputSources || []).forEach((src) => {
                                flow.push([
                                    skuId, pa.id, pa.name, m.id, m.name, smPackNum(m.capacity, 0),
                                    'input', src.type, src.name, src.processArea,
                                    '', smPackJsonCell(smPackMachineExtra(m)),
                                ]);
                            });
                            (m.outputDestinations || []).forEach((dest) => {
                                flow.push([
                                    skuId, pa.id, pa.name, m.id, m.name, smPackNum(m.capacity, 0),
                                    'output', dest.type, dest.name, dest.processArea,
                                    smPackOptNum(dest.share) ?? '', smPackJsonCell(smPackMachineExtra(m)),
                                ]);
                            });
                        }
                        (m.sensors || []).forEach((s) => {
                            sensors.push([
                                skuId, pa.id, m.name, s.id || s.name, s.name,
                                smPackNum(s.from ?? s.minRange, 0), smPackNum(s.to ?? s.maxRange, 100),
                                s.unit || '',
                                emptyForAi ? '' : (s.behaviorType || 'random'),
                                emptyForAi ? '' : (s.linkedActuator || ''),
                                emptyForAi ? '' : (s.linkFunction || 'direct'),
                                emptyForAi ? '' : (s.timePattern || 'linear'),
                                emptyForAi ? '' : smPackNum(s.randomness, 5),
                                emptyForAi ? '' : smPackJsonCell(s.timeParams),
                                emptyForAi ? '' : smPackJsonCell(s.linkParams),
                                emptyForAi ? '' : (smPackOptNum(s.constantValue) ?? ''),
                                emptyForAi ? '' : (smPackOptNum(s.errorRate) ?? ''),
                            ]);
                        });
                        (m.actuators || []).forEach((a) => {
                            actuators.push([
                                skuId, pa.id, m.name, a.id || a.name, a.name,
                                smPackNum(a.from, 0), smPackNum(a.to, 1), a.unit || '',
                                emptyForAi ? '' : (a.motionType || 'linear'),
                                emptyForAi ? '' : JSON.stringify(a.motionParams || {}),
                            ]);
                        });
                        if (!emptyForAi) {
                            const ambpCfg = m.ambp || defaultEmptyAmbp();
                            Object.entries(ambpCfg).forEach(([family, cfg]) => {
                                ambp.push([
                                    skuId, pa.id, m.name, family,
                                    !!(cfg && cfg.enabled), (cfg && cfg.distribution) || '',
                                    smPackJsonCell(cfg),
                                ]);
                            });
                        }
                    });
                });
            });

            (pack.plcLogic || []).forEach((rule) => {
                const c = rule.conditions?.[0];
                const a = rule.actions?.[0];
                if (!c || !a) return;
                rules.push([
                    rule.sku, c.processArea, c.machine, c.sensor, c.comparison, c.value,
                    a.actuator, a.command, rule.groupLogic || 'AND', rule.comment || '',
                ]);
            });

            const dropped = [['dropped'], ...((pack.dropped || []).map((d) => [d]))];
            const wb = XLSX.utils.book_new();
            const addSheet = (name, rows) => {
                const ws = XLSX.utils.aoa_to_sheet(rows);
                XLSX.utils.book_append_sheet(wb, ws, name);
            };
            addSheet('README', readme);
            addSheet('SKUs', skus);
            addSheet('ProcessAreas', pas);
            addSheet('Flow', flow);
            addSheet('Rules', rules);
            addSheet('Sensors', sensors);
            addSheet('Actuators', actuators);
            addSheet('AMBP', ambp);
            addSheet('Dropped', dropped);
            return wb;
        };

        const downloadSmPackExport = ({ emptyForAi = false } = {}) => {
            if (!canPrefillTireStarter.value) {
                alert('Export is only available on a marked Industry Starter source plant.');
                return;
            }
            try {
                const pack = buildSmPackFromLoadedPlant({ emptyForAi });
                const simLabel = sanitizeSmPackFilePart(
                    userFriendlyName.value
                    || vcppsData.value?.otherInformation?.userFriendlyName
                    || 'Industry_Starter'
                );
                const baseName = emptyForAi
                    ? `Smart_Manufacturing_${simLabel}_EMPTY`
                    : `Smart_Manufacturing_${simLabel}`;
                const wb = smPackToWorkbook(pack, { emptyForAi });
                XLSX.writeFile(wb, `${baseName}.xlsx`);

                // Delay second download — browsers often block simultaneous multi-file saves.
                setTimeout(() => {
                    const jsonBlob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
                    const jsonUrl = URL.createObjectURL(jsonBlob);
                    const a = document.createElement('a');
                    a.href = jsonUrl;
                    a.download = `${baseName}.json`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    URL.revokeObjectURL(jsonUrl);
                }, 400);

                executionLogs.value.push({
                    id: Date.now(),
                    timestamp: new Date().toISOString(),
                    message: `Exported SM pack ${baseName} (${(pack.plcLogic || []).length} rules, emptyForAi=${emptyForAi})`,
                });
                alert(
                    emptyForAi
                        ? `Downloaded ${baseName}.xlsx (JSON follows). EMPTY = catalog only; Flow/Rules/BP/AMBP blank for AI. Allow multiple downloads if the browser asks.`
                        : `Downloaded ${baseName}.xlsx (JSON follows) with the current configuration. Allow multiple downloads if asked.`
                );
            } catch (err) {
                console.error(err);
                alert(`Could not export pack: ${err.message || err}`);
            }
        };

        const exportSmPackEmptyForAi = () => downloadSmPackExport({ emptyForAi: true });
        const exportSmPackCurrent = () => downloadSmPackExport({ emptyForAi: false });

        // Get available WIP BINs from any process area, including special process points
        const getAvailableWipBins = (currentProcessArea, currentMachine) => {
            const wipBins = currentSkuAreas.value.map(pa => ({
                processArea: pa.name,
                name: `${pa.name} WIP BIN`,
                isOwn: pa.name === currentProcessArea
            }));

            // Add Process Start - available for all machines
            wipBins.unshift({
                processArea: 'System',
                name: 'Process Start',
                isSpecial: true
            });

            // Add Process End for output destinations
            wipBins.push({
                processArea: 'System',
                name: 'Process End',
                isSpecial: true
            });

            return wipBins;
        };

        // Input source management
        const addInputSource = (paIndex, mIndex) => {
            const processArea = currentSkuAreas.value[paIndex];
            if (!processArea) return;

            const machine = processArea.machineries[mIndex];
            if (!machine.inputSources) {
                machine.inputSources = [];
            }
            // Initialize with empty but structured source with defaults
            machine.inputSources.push({
                type: 'wipBin',
                name: '',
                processArea: processArea.name
            });
        };

        const removeInputSource = (paIndex, mIndex, sourceIndex) => {
            const machine = currentSkuAreas.value[paIndex]?.machineries[mIndex];
            if (machine?.inputSources) {
                machine.inputSources.splice(sourceIndex, 1);
            }
        };

        // Output destination management
        const addOutputDest = (paIndex, mIndex) => {
            const processArea = currentSkuAreas.value[paIndex];
            if (!processArea) return;

            const machine = processArea.machineries[mIndex];
            if (!machine.outputDestinations) {
                machine.outputDestinations = [];
            }
            // Initialize with empty but structured destination with defaults
            machine.outputDestinations.push({
                type: 'wipBin',
                name: '',
                processArea: processArea.name
            });
        };

        const removeOutputDest = (paIndex, mIndex, destIndex) => {
            const machine = currentSkuAreas.value[paIndex]?.machineries[mIndex];
            if (machine?.outputDestinations) {
                machine.outputDestinations.splice(destIndex, 1);
            }
        };

        // Update process area when machine is selected in input sources
        const updateSourceProcessArea = (event, paIndex, mIndex, sourceIndex) => {
            const selectedOption = event.target.options[event.target.selectedIndex];
            const processArea = selectedOption.getAttribute('data-process-area');
            if (processArea && currentSkuAreas.value[paIndex]?.machineries[mIndex]?.inputSources) {
                currentSkuAreas.value[paIndex].machineries[mIndex].inputSources[sourceIndex].processArea = processArea;
            }
        };

        // Update process area when machine is selected in output destinations
        const updateDestProcessArea = (event, paIndex, mIndex, destIndex) => {
            const selectedOption = event.target.options[event.target.selectedIndex];
            const processArea = selectedOption.getAttribute('data-process-area');
            if (processArea && currentSkuAreas.value[paIndex]?.machineries[mIndex]?.outputDestinations) {
                currentSkuAreas.value[paIndex].machineries[mIndex].outputDestinations[destIndex].processArea = processArea;
            }
        };

        // Update machine group settings
        const updateMachineGroup = (paIndex, mIndex) => {
            const machine = currentSkuAreas.value[paIndex]?.machineries[mIndex];
            if (!machine) return;

            if (!machine.isGrouped) {
                machine.groupWith = '';
                machine.batchSize = 1;
                machine.capacity = machine.capacity || 0;
            } else {
                machine.batchSize = 1;
                // When grouping machines, synchronize their capacities
                const groupPartner = currentSkuAreas.value[paIndex].machineries
                    .find(m => m.name === machine.groupWith);
                if (groupPartner) {
                    machine.capacity = Math.max(machine.capacity || 0, groupPartner.capacity || 0);
                    groupPartner.capacity = machine.capacity;
                }
            }
            configureMachineCapacity(paIndex, mIndex);
        };

        // WIP bin updates
        const updateWipBin = (paIndex) => {
            const processArea = currentSkuAreas.value[paIndex];
            if (!processArea) return;

            if (!processArea.wipBinCapacity) {
                processArea.wipBinCapacity = processArea.outputType === 'continuous' ? 1000 : 100;
            }
            // Set the WIP BIN units based on the output type
            const units = processArea.outputType === 'continuous' ? 'volume_units' : 'quantity';
            processArea.wipBinUnits = units;
        };

        // Toggle continuous/discrete
        const toggleContinuous = (event, value) => {
            newRule.value.isContinuous = value;
        };

        // MBP Configuration Functions
        const updateMBPConfig = (paIndex, mIndex) => {
            const machine = currentSkuAreas.value[paIndex].machineries[mIndex];

            // Initialize MBP config if it doesn't exist
            if (!machine.mbpConfig) {
                machine.mbpConfig = {
                    type: '',
                    actuators: {},
                    sensors: {}
                };
            }

            // Set default configurations based on profile type
            if (machine.mbpConfig.type === 'liquid_filler') {
                machine.mbpConfig.actuators = {
                    servo: {
                        motionType: 'linear',
                        start: 0,
                        step: 25,
                        end: 500
                    }
                };
                machine.mbpConfig.sensors = {
                    level: {
                        linkedTo: 'servo'
                    }
                };
            } else if (machine.mbpConfig.type === 'conveyor') {
                machine.mbpConfig.actuators = {
                    belt: {
                        motionType: 'stepped',
                        stepSize: 50,
                        stepsPerCycle: 2
                    }
                };
                machine.mbpConfig.sensors = {
                    proximity: {
                        detectionPoints: [100, 200, 300],
                        detectionPointsStr: '100,200,300'
                    }
                };
            } else {
                // Clear config for no profile
                machine.mbpConfig.actuators = {};
                machine.mbpConfig.sensors = {};
            }
        };

        const updateDetectionPoints = (paIndex, mIndex) => {
            const machine = currentSkuAreas.value[paIndex].machineries[mIndex];
            if (machine.mbpConfig?.sensors?.proximity?.detectionPointsStr) {
                const points = machine.mbpConfig.sensors.proximity.detectionPointsStr
                    .split(',')
                    .map(p => parseInt(p.trim()))
                    .filter(p => !isNaN(p));
                machine.mbpConfig.sensors.proximity.detectionPoints = points;
            }
        };

        const getMBPDescription = (profileType) => {
            const descriptions = {
                liquid_filler: 'Simulates servo-controlled filling with realistic liquid level response. Perfect for bottling, chemical dispensing.',
                conveyor: 'Simulates discrete belt movement with proximity detection. Ideal for assembly lines, material handling.',
                robotic_arm: 'Simulates multi-joint robotic arm with sequenced motion. Great for pick-and-place, welding operations.',
                pump_system: 'Simulates continuous pump flow with pressure monitoring. Suitable for chemical processing, water treatment.',
                mixing_tank: 'Simulates agitator-based mixing with viscosity tracking. Perfect for food processing, pharmaceuticals.',
                pneumatic_press: 'Simulates linear press motion with force feedback. Ideal for stamping, forming operations.',
                rotary_table: 'Simulates indexed rotary positioning. Great for assembly stations, machining centers.',
                extruder: 'Simulates continuous material forming with temperature control. Perfect for plastic, metal extrusion.',
                packaging_machine: 'Simulates sealing/packaging with quality checks. Ideal for food packaging, consumer goods.'
            };
            return descriptions[profileType] || 'No description available.';
        };

        // Initialize MBP and AMBP configs for existing machines
        const initializeMBPConfigs = () => {
            if (vcppsData.value.skuAreas) {
                Object.values(vcppsData.value.skuAreas).forEach(areas => {
                    areas.forEach(pa => {
                        pa.machineries.forEach(m => {
                            // Initialize MBP configuration
                            if (!m.mbpConfig) {
                                m.mbpConfig = {
                                    type: '',
                                    actuators: {},
                                    sensors: {}
                                };
                            }

                            // Initialize AMBP configuration
                            if (!m.ambp) {
                                m.ambp = {
                                    mttf: {
                                        enabled: false,
                                        distribution: 'weibull',
                                        beta: 1.5,
                                        eta: 50000,
                                        lambda: 0.00002
                                    },
                                    liquidFlow: {
                                        enabled: false,
                                        distribution: 'normal',
                                        mean: 100,
                                        stdDev: 5,
                                        shape: 2,
                                        scale: 50
                                    },
                                    energy: {
                                        enabled: false,
                                        distribution: 'normal',
                                        mean: 500,
                                        stdDev: 20,
                                        shape: 3,
                                        scale: 100,
                                        lambda: 0.00001
                                    },
                                    quality: {
                                        enabled: false,
                                        distribution: 'binomial',
                                        trials: 100,
                                        probability: 0.02,
                                        lambda: 0.005
                                    },
                                    supplyChain: {
                                        enabled: false,
                                        distribution: 'exponential',
                                        lambda: 0.0001,
                                        mean: 100,
                                        stdDev: 10
                                    }
                                };
                            }
                        });
                    });
                });
            }
        };

        // Rule conditions and actions
        const addCondition = () => {
            newRule.value.conditions.push({
                processArea: '',
                machine: '',
                sensor: '',
                comparison: 'gt',
                value: 0,
                evaluationMode: 'real-time',
                duration: 0,
                hysteresis: 0,
                fuzzyThreshold: 0.1,
                spcRule: 'none'
            });
        };

        const removeCondition = (index) => {
            if (newRule.value.conditions.length > 1) {
                newRule.value.conditions.splice(index, 1);
            } else {
                alert('At least one condition is required.');
            }
        };

        const clearConditionFields = (index, level = 'processArea') => {
            const condition = newRule.value.conditions[index];
            if (level === 'processArea') {
                condition.machine = '';
                condition.sensor = '';
            } else if (level === 'machine') {
                condition.sensor = '';
            }
        };

        const addAction = () => {
            newRule.value.actions.push({
                processArea: '',
                machine: '',
                actuator: '',
                command: 'true',
                pulseDuration: 0,
                safetyInterlock: 'none'
            });
        };

        const removeAction = (index) => {
            if (newRule.value.actions.length > 1) {
                newRule.value.actions.splice(index, 1);
            } else {
                alert('At least one action is required.');
            }
        };

        const clearActionFields = (index, level = 'processArea') => {
            const action = newRule.value.actions[index];
            if (level === 'processArea') {
                action.machine = '';
                action.actuator = '';
            } else if (level === 'machine') {
                action.actuator = '';
            }
        };

        // Rule templates
        const applyRuleTemplate = () => {
            const template = newRule.value.template;
            if (template === 'threshold') {
                newRule.value.conditions = [{
                    processArea: '',
                    machine: '',
                    sensor: '',
                    comparison: 'gt',
                    value: 0,
                    evaluationMode: 'real-time',
                    duration: 0,
                    hysteresis: 0,
                    fuzzyThreshold: 0.1,
                    spcRule: 'none'
                }];
                newRule.value.actions = [{
                    processArea: '',
                    machine: '',
                    actuator: '',
                    command: 'true',
                    pulseDuration: 0,
                    safetyInterlock: 'none'
                }];
            } else if (template === 'sequence') {
                newRule.value.conditions = [{
                    processArea: '',
                    machine: '',
                    sensor: '',
                    comparison: 'eq',
                    value: 1,
                    evaluationMode: 'sequential',
                    duration: 0,
                    hysteresis: 0,
                    fuzzyThreshold: 0.1,
                    spcRule: 'none'
                }];
                newRule.value.actions = [
                    { processArea: '', machine: '', actuator: '', command: 'true', pulseDuration: 0, safetyInterlock: 'none' },
                    { processArea: '', machine: '', actuator: '', command: 'true', pulseDuration: 0, safetyInterlock: 'none' }
                ];
            } else if (template === 'safety') {
                newRule.value.conditions = [{
                    processArea: '',
                    machine: '',
                    sensor: '',
                    comparison: 'gt',
                    value: 0,
                    evaluationMode: 'real-time',
                    duration: 0,
                    hysteresis: 0,
                    fuzzyThreshold: 0.1,
                    spcRule: 'none'
                }];
                newRule.value.actions = [{
                    processArea: '',
                    machine: '',
                    actuator: '',
                    command: 'false',
                    pulseDuration: 0,
                    safetyInterlock: 'fail-safe'
                }];
            }
        };

        // Helper function to change left panel view SKU (independent of workflow)
        const setLeftPanelViewSku = (skuName) => {
            leftPanelViewSku.value = skuName;
        };

        // Toggle left panel collapse state
        const toggleLeftPanel = () => {
            leftPanelCollapsed.value = !leftPanelCollapsed.value;
        };

        // Helper function to change selected SKU for rule creation (uses workflow SKU)
        const setSelectedSku = (skuName) => {
            // For rules tab, this should actually use the current workflow SKU
            // This function is kept for compatibility but rules should use getCurrentSku()
            console.warn('setSelectedSku called - rules should use current workflow SKU instead');
        };

        // Tab navigation with validation
        const nextTab = (tab) => {
            // Save current state before changing tabs
            saveCurrentSkuConfigState();

            // Scroll to top of page
            window.scrollTo({ top: 0, behavior: 'smooth' });

            if (tab === 'skus') {
                // SKU tab now handles its own navigation via nextSku()
                // This should not be called directly anymore for SKU tab
                console.warn('nextTab called for skus - should use nextSku() instead');
                return;
            } else if (tab === 'processAreas') {
                // Validate WIP BIN capacities, machine capacities and flow configuration
                if (currentSkuAreas.value.every(pa => {
                    return (pa.wipBinCapacity > 0 &&
                        pa.machineries.every(m => {
                            return m.randomness >= 0 &&
                                m.errorRate >= 0 &&
                                (m.capacity === undefined || m.capacity >= 0);
                        }));
                })) {
                    processAreasConfigured.value = true;
                    currentTab.value = 'rules';
                } else {
                    alert('Please ensure all process area settings including WIP BIN capacities and machine capacities are valid.');
                }
            } else if (tab === 'rules') {
                if (plcLogic.value.length > 0) {
                    rulesConfigured.value = true;
                    currentTab.value = 'behaviorProfile';
                } else {
                    alert('Please add at least one rule.');
                }
            } else if (tab === 'behaviorProfile') {
                // Set configured flag first, then change tab
                behaviorProfileConfigured.value = true;
                currentTab.value = 'ambp';
            } else if (tab === 'ambp') {
                // Set configured flag first, then change tab  
                ambpConfigured.value = true;
                currentTab.value = 'protocol';
            } else if (tab === 'protocol') {
                if (vcppsData.value.communicationProtocol) {
                    protocolConfigured.value = true;
                    currentTab.value = 'review';
                } else {
                    alert('Please select a communication protocol.');
                }
            }

            // Save state after tab change
            saveCurrentSkuConfigState();
        };

        const prevTab = (tab) => {
            // Scroll to top of page
            window.scrollTo({ top: 0, behavior: 'smooth' });

            if (tab === 'processAreas') {
                currentTab.value = 'skus';
            } else if (tab === 'rules') {
                currentTab.value = 'processAreas';
            } else if (tab === 'behaviorProfile') {
                currentTab.value = 'rules';
            } else if (tab === 'ambp') {
                currentTab.value = 'behaviorProfile';
            } else if (tab === 'protocol') {
                currentTab.value = 'ambp';
            } else if (tab === 'review') {
                currentTab.value = 'protocol';
            }
        };

        const buildSubmitSkuAreas = (opts = {}) => {
            const expandMbpProfiles = opts.expandMbpProfiles !== false;
            const compactMode = opts.compactMode === true;
            const sourceSkuAreas = vcppsData.value.skuAreas || {};

            // Full-fidelity mode for Commit and Save:
            // preserve all existing process-area/machine fields and only normalize MBP maps.
            if (!compactMode) {
                const submitSkuAreas = JSON.parse(JSON.stringify(sourceSkuAreas));
                Object.values(submitSkuAreas).forEach(areas => {
                    (areas || []).forEach(pa => {
                        (pa.machineries || pa.machinaries || []).forEach(machine => {
                            if (!machine.mbpConfig || typeof machine.mbpConfig !== 'object') {
                                machine.mbpConfig = { type: '', actuators: {}, sensors: {} };
                            }
                            if (!expandMbpProfiles) return;

                            const actuators = {};
                            (machine.actuators || []).forEach((a, idx) => {
                                const key = a.id || a.name || `actuator_${idx}`;
                                actuators[key] = {
                                    name: a.name || '',
                                    motionType: a.motionType || 'random',
                                    motionParams: a.motionParams || {},
                                    from: a.from ?? null,
                                    to: a.to ?? null
                                };
                            });

                            const sensors = {};
                            (machine.sensors || []).forEach((s, idx) => {
                                const key = s.id || s.name || `sensor_${idx}`;
                                sensors[key] = {
                                    name: s.name || '',
                                    behaviorType: s.behaviorType || 'random',
                                    linkParams: s.linkParams || {},
                                    timeParams: s.timeParams || {},
                                    faultParams: s.faultParams || {},
                                    enableFaults: !!s.enableFaults,
                                    faultProbability: s.faultProbability ?? 5,
                                    faultType: s.faultType || 'drift',
                                    constantValue: s.constantValue ?? null,
                                    from: s.from ?? 0,
                                    to: s.to ?? 100
                                };
                            });
                            machine.mbpConfig.actuators = actuators;
                            machine.mbpConfig.sensors = sensors;
                        });
                    });
                });
                return submitSkuAreas;
            }

            const submitSkuAreas = {};

            Object.entries(sourceSkuAreas).forEach(([skuName, areas]) => {
                submitSkuAreas[skuName] = (Array.isArray(areas) ? areas : []).map((pa) => {
                    const sourceMachines = pa?.machineries || pa?.machinaries || [];
                    const mappedMachines = (Array.isArray(sourceMachines) ? sourceMachines : []).map((machine) => {
                        const compactSensorList = (machine?.sensors || []).map((s) => ({
                            id: s.id || '',
                            name: s.name || '',
                            from: s.from ?? s.minRange ?? 0,
                            to: s.to ?? s.maxRange ?? 100,
                            unit: s.unit || s.customUnit || '',
                            randomness: s.randomness || 0,
                            errorRate: s.errorRate || 0,
                            behaviorType: s.behaviorType || 'random',
                            linkParams: s.linkParams || {},
                            timeParams: s.timeParams || {},
                            faultParams: s.faultParams || {},
                            enableFaults: !!s.enableFaults,
                            faultProbability: s.faultProbability ?? 5,
                            faultType: s.faultType || 'drift',
                            constantValue: s.constantValue ?? null
                        }));

                        const compactActuatorList = (machine?.actuators || []).map((a) => ({
                            id: a.id || '',
                            name: a.name || '',
                            unit: a.unit || a.customUnit || '',
                            motionType: a.motionType || 'random',
                            motionParams: a.motionParams || {},
                            from: a.from ?? null,
                            to: a.to ?? null
                        }));

                        const sourceActuators = machine?.actuators || [];
                        const sourceSensors = machine?.sensors || [];

                        const actuators = {};
                        sourceActuators.forEach((a, idx) => {
                            const key = a.id || a.name || `actuator_${idx}`;
                            actuators[key] = {
                                name: a.name || '',
                                motionType: a.motionType || 'random',
                                motionParams: a.motionParams || {},
                                from: a.from ?? null,
                                to: a.to ?? null
                            };
                        });

                        const sensors = {};
                        sourceSensors.forEach((s, idx) => {
                            const key = s.id || s.name || `sensor_${idx}`;
                            sensors[key] = {
                                name: s.name || '',
                                behaviorType: s.behaviorType || 'random',
                                linkParams: s.linkParams || {},
                                timeParams: s.timeParams || {},
                                faultParams: s.faultParams || {},
                                enableFaults: !!s.enableFaults,
                                faultProbability: s.faultProbability ?? 5,
                                faultType: s.faultType || 'drift',
                                constantValue: s.constantValue ?? null,
                                from: s.from ?? 0,
                                to: s.to ?? 100
                            };
                        });

                        const baseMbp = (machine?.mbpConfig && typeof machine.mbpConfig === 'object')
                            ? machine.mbpConfig
                            : { type: '' };

                        return {
                            id: machine?.id || machine?.name || '',
                            name: machine?.name || machine?.id || '',
                            capacity: Number(machine?.capacity) || 0,
                            sensors: compactSensorList,
                            actuators: compactActuatorList,
                            inputSources: Array.isArray(machine?.inputSources) ? machine.inputSources : [],
                            outputDestinations: Array.isArray(machine?.outputDestinations) ? machine.outputDestinations : [],
                            isGrouped: !!machine?.isGrouped,
                            groupWith: machine?.groupWith || '',
                            batchSize: Number(machine?.batchSize) || 1,
                            mbpConfig: {
                                ...baseMbp,
                                actuators,
                                sensors
                            },
                            ambp: machine?.ambp || {}
                        };
                    });

                    return {
                        id: pa?.id || '',
                        name: pa?.name || '',
                        skuName: pa?.skuName || skuName,
                        skuDisplayName: pa?.skuDisplayName || skuName,
                        isContinuous: !!pa?.isContinuous,
                        wipBinCapacity: Number(pa?.wipBinCapacity) || 100,
                        outputType: pa?.outputType || 'discrete',
                        machineries: mappedMachines
                    };
                });
            });

            return submitSkuAreas;
        };

        const buildMappedSkuProduction = () => {
            return allUniqueSkus.value.reduce((acc, sku) => {
                acc[sku.name] = {
                    total: 0,
                    dailyTotal: 0,
                    defects: 0,
                    defaultPercentage: 50,
                    volume: sku.minSimulationVolume || 0,
                    dailyVolume: sku.dailyMinSimulationVolume || 0,
                    minimumSimulationVolume: sku.minSimulationVolume || 0,
                    dailyMinimumVolume: sku.dailyMinSimulationVolume || 0,
                    maximumSimulationVolume: sku.minSimulationVolume || 0
                };
                return acc;
            }, {});
        };

        const buildPayloadForSave = (opts = {}) => {
            const nowIso = new Date().toISOString();
            const includeSimulationHistoryMetadata = opts.includeSimulationHistoryMetadata !== false;
            return {
                userId: userId.value,
                companyId: companyId.value,
                tenantId: vcppsData.value.tenantId || null,
                influxDatabase: vcppsData.value.influxDatabase || null,
                vcppsId: vcppsId.value,
                userFriendlyName: opts.userFriendlyName || userFriendlyName.value || vcppsData.value.otherInformation?.userFriendlyName || '',
                simulationSMID: simulationSMID.value,
                sensorSMID: vcppsData.value.sensorSMID || null,
                actuatorSMID: vcppsData.value.actuatorSMID || null,
                processAreaSMID: vcppsData.value.processAreaSMID || processAreaSMID.value || null,
                machinarySMID: vcppsData.value.machinarySMID || null,
                companySMID: vcppsData.value.companySMID || null,
                status: opts.status || vcppsData.value.status || 'created',
                activeSku: vcppsData.value.activeSku || Object.keys(vcppsData.value.skuAreas || {})[0] || 'SKU1',
                actualTime: vcppsData.value.actualTime || 0,
                skuSwitchingMode: vcppsData.value.skuSwitchingMode || 'total',
                skuProduction: buildMappedSkuProduction(),
                data: {
                    processAreas: buildSubmitSkuAreas({
                        expandMbpProfiles: opts.expandMbpProfiles !== false,
                        compactMode: opts.compactMode === true
                    }),
                    productionTime: vcppsData.value.vcppsDetails.productionTime,
                    simulationSpeedMultiplier: vcppsData.value.vcppsDetails.simulationSpeedMultiplier,
                    totalProductionTarget: vcppsData.value.vcppsDetails.totalProductionTarget,
                    // fix/v5: optional runtime cycle time (written only when set; runtime default otherwise)
                    ...(vcppsData.value.vcppsDetails.cycleTimeSeconds != null && vcppsData.value.vcppsDetails.cycleTimeSeconds !== ''
                        ? { cycleTimeSeconds: Number(vcppsData.value.vcppsDetails.cycleTimeSeconds) } : {}),
                    ...(vcppsData.value.vcppsDetails.cycleTimeSource
                        ? { cycleTimeSource: String(vcppsData.value.vcppsDetails.cycleTimeSource) } : {}),
                    communicationProtocol: vcppsData.value.communicationProtocol,
                    plcs: vcppsData.value.plcs || []
                },
                plcLogic: plcLogic.value,
                createdAt: vcppsData.value.createdAt || nowIso,
                updatedAt: nowIso,
                mode: vcppsData.value.otherInformation.mode || 'operations',
                ...(includeSimulationHistoryMetadata && vcppsData.value.simulationHistoryMetadata != null
                    ? { simulationHistoryMetadata: vcppsData.value.simulationHistoryMetadata }
                    : {}),
                aiControl: vcppsData.value.aiControl != null && vcppsData.value.aiControl !== ''
                    ? vcppsData.value.aiControl
                    : 'no'
            };
        };

        const saveDraft = () => {
            if (!vcppsId.value || vcppsId.value === 'N/A') {
                alert('vCPPS ID is missing. Load a vCPPS before saving draft.');
                return;
            }
            const currentStatus = String(vcppsData.value.status || '').trim().toLowerCase();
            if (currentStatus === 'running') {
                const confirmed = confirm(
                    'This vCPPS is currently running. Saving draft will set status to creation_in_progress and stop cyclic runtime updates. Continue?'
                );
                if (!confirmed) return;
            }
            isDraftSaving.value = true;
            draftStatusMessage.value = 'Saving draft...';
            if (draftSaveTimeoutId) {
                clearTimeout(draftSaveTimeoutId);
                draftSaveTimeoutId = null;
            }
            draftSaveTimeoutId = setTimeout(() => {
                if (!isDraftSaving.value) return;
                isDraftSaving.value = false;
                draftStatusMessage.value = 'Draft save timed out. Check Node-RED debug for save-draft path.';
                alert(draftStatusMessage.value);
                draftSaveTimeoutId = null;
            }, 45000);
            // Draft save should stay lightweight for very large simulations.
            // Keep all SKUs but in a compact configuration-only shape.
            const buildStartedAt = performance.now();
            const payload = buildPayloadForSave({
                status: 'creation_in_progress',
                includeSimulationHistoryMetadata: false,
                expandMbpProfiles: false,
                compactMode: true
            });
            const buildDurationMs = Math.round(performance.now() - buildStartedAt);
            console.log(`[saveDraft] payload build took ${buildDurationMs}ms`);
            try {
                const serialized = JSON.stringify(payload);
                console.log(`[saveDraft] payload bytes ${new Blob([serialized]).size}`);
            } catch (e) {
                console.warn('[saveDraft] payload serialization failed', e);
            }
            uibuilder.send({
                topic: 'save-draft-logic',
                payload: {
                    payload
                }
            });
        };

        // Add a new rule
        const addRule = () => {
            // Validate conditions
            for (const condition of newRule.value.conditions) {
                if (!condition.processArea || !condition.machine || !condition.sensor || condition.value == null) {
                    alert('Please fill in all required condition fields (Process Area, Machine, Sensor, Value).');
                    return;
                }
            }
            // Validate actions
            for (const action of newRule.value.actions) {
                if (!action.processArea || !action.machine || !action.actuator) {
                    alert('Please fill in all required action fields (Process Area, Machine, Actuator).');
                    return;
                }
            }
            // Assign unique ID and current SKU to the rule
            newRule.value.id = Date.now();
            newRule.value.sku = getCurrentSku()?.name || null;
            plcLogic.value.push({ ...newRule.value });
            // Reset form
            newRule.value = {
                id: null,
                groupLogic: 'AND',
                conditions: [{
                    processArea: '',
                    machine: '',
                    sensor: '',
                    comparison: 'gt',
                    value: 0,
                    evaluationMode: 'real-time',
                    duration: 0,
                    hysteresis: 0,
                    fuzzyThreshold: 0.1,
                    spcRule: 'none'
                }],
                actions: [{
                    processArea: '',
                    machine: '',
                    actuator: '',
                    command: 'true',
                    pulseDuration: 0,
                    safetyInterlock: 'none'
                }],
                sku: '',
                plc: '',
                priority: 1,
                comment: '',
                isContinuous: false,
                wipBinCapacity: 100
            };
            // Log rule addition
            executionLogs.value.push({
                id: Date.now(),
                timestamp: new Date().toISOString(),
                message: `Added rule with priority ${newRule.value.priority}`
            });
        };

        // Remove a rule
        const removeRule = (index) => {
            const rule = plcLogic.value[index];
            plcLogic.value.splice(index, 1);
            executionLogs.value.push({
                id: Date.now(),
                timestamp: new Date().toISOString(),
                message: `Removed rule with priority ${rule.priority}`
            });
        };        // Commit and save vCPPS
        const commitAndSave = () => {
            // Check if we have more SKUs to configure
            if (currentSkuIndex.value < allUniqueSkus.value.length - 1) {
                // Save current configuration state before moving to next SKU
                saveCurrentSkuConfigState();

                // Move to next SKU and restart the workflow
                currentSkuIndex.value++;
                quickEditSku.value = getCurrentSku()?.name || quickEditSku.value;

                // Restore configuration state for the new SKU (or set defaults)
                restoreCurrentSkuConfigState();

                // Reset to SKUs tab
                currentTab.value = 'skus';

                // Auto-prompt for copying if not the first SKU
                setTimeout(() => {
                    if (!isFirstSku.value) {
                        promptCopyFromFirstSku();
                    }
                }, 300);

                // Scroll to top
                window.scrollTo({ top: 0, behavior: 'smooth' });
                return;
            }

            // All SKUs configured - proceed with final save
            const userFriendlyNameInput = prompt('Enter a user-friendly name for this vCPPS (max 50 characters):', userFriendlyName.value);
            if (!userFriendlyNameInput || userFriendlyNameInput.length > 50) {
                alert('Please enter a valid name (1-50 characters).');
                return;
            }

            const payload = buildPayloadForSave({
                status: vcppsData.value.status || 'created',
                userFriendlyName: userFriendlyNameInput
            });
            uibuilder.send({
                topic: 'submit-logic',
                payload: {
                    payload: payload  // Double nest the payload to match what the handler expects
                }
            });
        };

        // Fetch data on mount
        onMounted(() => {
            // Start session timer
            setInterval(() => {
                sessionTime.value++;
            }, 1000);

            // Parse URL parameters
            const urlParams = new URLSearchParams(window.location.search);
            userId.value = urlParams.get('userId') || urlParams.get('userid') || 'N/A';
            companyId.value =
                urlParams.get('companyId') ||
                urlParams.get('companyid') ||
                urlParams.get('companyID') ||
                'N/A';
            simulationSMID.value =
                urlParams.get('simulationSMID') ||
                urlParams.get('simulationsmid') ||
                urlParams.get('simulationId') ||
                'N/A';
            processAreaSMID.value =
                urlParams.get('processAreaSMID') ||
                urlParams.get('processareasmid') ||
                'N/A';
            vcppsId.value = urlParams.get('vcppsId') || urlParams.get('vcppsid') || `${simulationSMID.value}-${userId.value}-${Date.now()}`;
            refreshIndustryStarterSource(simulationSMID.value);

            const requestInitialData = () => {
                if (initialFetchStarted.value) return;
                initialFetchStarted.value = true;
                uibuilder.send({ topic: 'get-logo', payload: { userId: userId.value } });
                uibuilder.send({
                    topic: 'get-vcpps',
                    payload: { userId: userId.value, vcppsId: vcppsId.value }
                });
            };

            // Avoid _client.id undefined race: send only after socket connects.
            try { uibuilder.start(); } catch (e) { console.warn('uibuilder.start failed or already started', e); }
            uibuilder.onChange('ioConnected', (connected) => {
                if (connected) requestInitialData();
            });
            // Fallback in case ioConnected event was missed.
            setTimeout(() => requestInitialData(), 1200);
        });

        // Handle incoming messages from Node-RED
        uibuilder.onChange('msg', (msg) => {
            try {
                if (addendumWizard.handle(msg)) return;
                if (msg?.topic === 'taaib.engine.reply') return; // CP06 workspace has its own correlated receiver
                if (msg.topic === 'logo-data') {
                    logo.value = msg.payload.logo ? `data:image/png;base64,${msg.payload.logo}` : null;

                } else if (msg.topic === 'hierarchy') {
                    console.log('Hierarchy data received:', msg.payload);

                    let processedData;

                    // Handle different input formats directly
                    if (Array.isArray(msg.payload) && msg.payload[0]?.payload) {
                        // Wrapped format: [{ topic: "create-vcpps", payload: { vCPPS data } }]
                        const vcpps = msg.payload[0].payload;

                        // Check if this is update-plclogic-vcpps with already processed data
                        if (msg.payload[0].topic === 'update-plclogic-vcpps') {
                            // Data is already processed, use as-is but ensure proper structure
                            console.log('Processing update-plclogic-vcpps - data already formatted');
                            processedData = vcpps;
                            // Ensure skuAreas is properly formatted
                            if (!processedData.skuAreas && vcpps?.data?.processAreas) {
                                processedData.skuAreas = vcpps.data.processAreas;
                            }
                            // Ensure vcppsDetails is properly structured for the UI
                            if (!processedData.vcppsDetails) {
                                processedData.vcppsDetails = {
                                    companyId: vcpps.companyId || 'N/A',
                                    userId: vcpps.userId || 'N/A',
                                    simulationId: vcpps.simulationSMID || 'N/A',
                                    vcppsId: vcpps.vcppsId || 'N/A',
                                    productionTime: vcpps.productionTime || vcpps.data?.productionTime || 1,
                                    simulationSpeedMultiplier: vcpps.simulationSpeedMultiplier || vcpps.data?.simulationSpeedMultiplier || 1,
                                    totalProductionTarget: smPackLoadNum(vcpps.totalProductionTarget, vcpps.data?.totalProductionTarget, 1000),
                                    ...smPackLoadCycleTime(vcpps)
                                };
                            }
                            // Ensure otherInformation is properly structured
                            if (!processedData.otherInformation) {
                                processedData.otherInformation = {
                                    createdAt: vcpps.createdAt,
                                    updatedAt: vcpps.updatedAt,
                                    mode: vcpps.mode || 'operations',
                                    userFriendlyName: vcpps.userFriendlyName || ''
                                };
                            }
                        } else if (vcpps?.data?.processAreas && typeof vcpps.data.processAreas === 'object' && !Array.isArray(vcpps.data.processAreas)) {
                            // SKU-keyed structure - convert directly
                            console.log('Processing SKU-keyed structure directly');
                            processedData = convertSkuKeyedData(vcpps, msg.payload[0].topic);
                        } else {
                            // Already formatted or different structure
                            processedData = vcpps;
                        }
                        console.log("Processed data:");
                        console.log(processedData);

                    }

                    vcppsData.value = processedData;
                    if (vcppsData.value?.skuAreas) {
                        vcppsData.value.skuAreas = normalizeSkuAreasStructure(vcppsData.value.skuAreas);
                    }

                    // Re-attach root payload fields that the UI model may omit (convertSkuKeyedData / thin updates)
                    const src = Array.isArray(msg.payload) && msg.payload[0]?.payload ? msg.payload[0].payload : null;
                    if (src) {
                        if (src.simulationHistoryMetadata !== undefined) {
                            vcppsData.value.simulationHistoryMetadata = src.simulationHistoryMetadata;
                        }
                        if (src.sensorSMID !== undefined) {
                            vcppsData.value.sensorSMID = src.sensorSMID;
                        }
                        if (src.actuatorSMID !== undefined) {
                            vcppsData.value.actuatorSMID = src.actuatorSMID;
                        }
                        if (src.processAreaSMID !== undefined) {
                            vcppsData.value.processAreaSMID = src.processAreaSMID;
                        }
                        if (src.machinarySMID !== undefined) {
                            vcppsData.value.machinarySMID = src.machinarySMID;
                        } else if (src.machinerySMID !== undefined) {
                            vcppsData.value.machinarySMID = src.machinerySMID;
                        }
                        if (src.companySMID !== undefined) {
                            vcppsData.value.companySMID = src.companySMID;
                        }
                        if (src.aiControl !== undefined && src.aiControl !== null && src.aiControl !== '') {
                            vcppsData.value.aiControl = src.aiControl;
                        } else if (vcppsData.value.aiControl === undefined) {
                            vcppsData.value.aiControl = 'no';
                        }
                    }

                    // Initialize left panel view with the first available SKU or activeSku
                    const firstSku = Object.keys(processedData.skuAreas || {})[0];
                    if (firstSku) {
                        leftPanelViewSku.value = processedData.activeSku || firstSku;
                    }

                    // Initialize plcLogic from hierarchy data if available
                    console.log('Loading PLC Logic from processedData:', processedData.plcLogic);
                    plcLogic.value = processedData.plcLogic || [];
                    console.log('Loaded PLC Logic rules count:', plcLogic.value.length);

                    // Initialize SKUs data for the form
                    initializeSkus();
                    quickEditSku.value = getCurrentSku()?.name || '';
                    initializeSkuConfigurationStatesFromLoadedData();
                    restoreCurrentSkuConfigState();

                    // Initialize additional fields for SKU areas
                    if (vcppsData.value.skuAreas) {
                        Object.values(vcppsData.value.skuAreas).forEach(areas => {
                            areas.forEach(pa => {
                                if (!pa.outputType) pa.outputType = 'discrete';
                                if (!pa.wipBinCapacity) pa.wipBinCapacity = 100;
                                pa.machineries.forEach(m => {
                                    if (!m.randomness) m.randomness = pa.randomness || 0;
                                    if (!m.errorRate) m.errorRate = pa.errorRate || 0;
                                    if (!m.isGrouped) m.isGrouped = false;
                                    if (!m.groupWith) m.groupWith = '';
                                    if (!m.batchSize) m.batchSize = 1;
                                    // Ensure capacity is a number
                                    m.capacity = typeof m.capacity === 'string' ? parseFloat(m.capacity) : (m.capacity || 0);

                                    // Initialize collapse state (expanded by default)
                                    if (m.isCollapsed === undefined) {
                                        m.isCollapsed = false;
                                    }

                                    // Set default behavior for actuators and sensors
                                    if (m.actuators) {
                                        m.actuators.forEach(actuator => {
                                            normalizeActuatorFields(actuator);
                                            if (!actuator.motionType) actuator.motionType = 'random';
                                            if (!actuator.motionParams) actuator.motionParams = {};
                                        });
                                    }

                                    if (m.sensors) {
                                        m.sensors.forEach(sensor => {
                                            normalizeSensorFields(sensor);
                                            if (!sensor.behaviorType) sensor.behaviorType = 'random';
                                            if (!sensor.linkParams) sensor.linkParams = { multiplier: 1, offset: 0 };
                                            if (!sensor.timeParams) sensor.timeParams = { rate: 1, min: 0, max: 100 };
                                            if (!sensor.faultParams) sensor.faultParams = { driftAmount: 5, stuckValue: 0, noiseLevel: 2 };
                                            if (sensor.enableFaults === undefined) sensor.enableFaults = false;
                                            if (!sensor.faultProbability) sensor.faultProbability = 5;
                                            if (!sensor.faultType) sensor.faultType = 'drift';
                                        });
                                    }
                                });
                            });
                        });
                    }

                    // Initialize MBP and AMBP configurations
                    initializeMBPConfigs();

                    // Populate SKU values from saved skuProduction data
                    if (vcppsData.value.skuProduction && vcppsData.value.skuAreas) {
                        Object.entries(vcppsData.value.skuAreas).forEach(([skuName, areas]) => {
                            const savedSkuData = vcppsData.value.skuProduction[skuName];
                            if (savedSkuData) {
                                // Map saved values back to SKU object - these will be used by the UI
                                areas.forEach(area => {
                                    if (!area.skuData) area.skuData = {};
                                    area.skuData.minSimulationVolume = savedSkuData.minimumSimulationVolume || savedSkuData.volume || 0;
                                    area.skuData.dailyMinSimulationVolume = savedSkuData.dailyMinimumVolume || 0;
                                    area.skuData.defaultPercentage = savedSkuData.defaultPercentage || 50;
                                    if (savedSkuData.maximumSimulationVolume) {
                                        area.skuData.maximumSimulationVolume = savedSkuData.maximumSimulationVolume;
                                    }
                                });
                            }
                        });
                    }

                    // Update the IDs from vcppsDetails (with safety checks)
                    userId.value = processedData.vcppsDetails?.userId || userId.value;
                    companyId.value = processedData.vcppsDetails?.companyId || companyId.value;
                    userFriendlyName.value = processedData.otherInformation?.userFriendlyName || '';
                    simulationSMID.value = processedData.vcppsDetails?.simulationId || simulationSMID.value;
                    quickEditSku.value = getCurrentSku()?.name || quickEditSku.value;
                    refreshIndustryStarterSource(
                        processedData.vcppsDetails?.simulationId || src?.simulationSMID || simulationSMID.value
                    );

                }
                else if (msg.topic === 'redirect-plc-logic') {
                    window.location.href = msg.payload.url;

                } else if (msg.topic === 'draft-saved') {
                    if (draftSaveTimeoutId) {
                        clearTimeout(draftSaveTimeoutId);
                        draftSaveTimeoutId = null;
                    }
                    isDraftSaving.value = false;
                    draftStatusMessage.value = msg.payload?.message || 'Draft saved.';
                    vcppsData.value.status = 'creation_in_progress';
                    if (msg.payload?.updatedAt) {
                        vcppsData.value.updatedAt = msg.payload.updatedAt;
                    }
                } else if (msg.topic === 'draft-save-failed') {
                    if (draftSaveTimeoutId) {
                        clearTimeout(draftSaveTimeoutId);
                        draftSaveTimeoutId = null;
                    }
                    isDraftSaving.value = false;
                    draftStatusMessage.value = msg.payload?.message || 'Draft save failed.';
                    alert(draftStatusMessage.value);
                } else {
                    console.warn('Unhandled message topic:', msg.topic);
                }

            } catch (error) {
                console.error('Error processing message:', error);
                alert('An error occurred while processing data. Please try again.');
            }
        });

        // Behavior Profile Methods
        const updateMotionParams = (paIndex, mIndex, aIndex, type) => {
            const item = type === 'actuator' ?
                currentSkuAreas.value[paIndex].machineries[mIndex].actuators[aIndex] :
                currentSkuAreas.value[paIndex].machineries[mIndex].sensors[aIndex];

            // Initialize motionParams if it doesn't exist
            if (!item.motionParams) {
                item.motionParams = {};
            }

            // Set default values based on motion type
            const motionType = item.motionType || 'random';
            switch (motionType) {
                case 'linear':
                    if (!item.motionParams.start) item.motionParams.start = 0;
                    if (!item.motionParams.end) item.motionParams.end = 100;
                    if (!item.motionParams.step) item.motionParams.step = 1;
                    break;
                case 'sinusoidal':
                    if (!item.motionParams.amplitude) item.motionParams.amplitude = 50;
                    if (!item.motionParams.period) item.motionParams.period = 10;
                    if (!item.motionParams.offset) item.motionParams.offset = 50;
                    break;
                case 'stepped':
                    if (!item.motionParams.stepSize) item.motionParams.stepSize = 10;
                    if (!item.motionParams.stepsPerCycle) item.motionParams.stepsPerCycle = 1;
                    if (!item.motionParams.min) item.motionParams.min = 0;
                    if (!item.motionParams.max) item.motionParams.max = 100;
                    break;
                case 'constant':
                    if (!item.motionParams.value) item.motionParams.value = 50;
                    break;
                case 'random':
                    normalizeActuatorFields(item);
                    break;
            }
        };

        const updateSensorBehavior = (paIndex, mIndex, sIndex) => {
            const sensor = currentSkuAreas.value[paIndex].machineries[mIndex].sensors[sIndex];

            // Initialize behavior params if they don't exist
            if (!sensor.linkParams) {
                sensor.linkParams = { multiplier: 1, offset: 0 };
            }
            if (!sensor.timeParams) {
                sensor.timeParams = { rate: 1, min: 0, max: 100 };
            }
            if (!sensor.faultParams) {
                sensor.faultParams = { driftAmount: 5, stuckValue: 0, noiseLevel: 2 };
            }

            // Set defaults based on behavior type
            const behaviorType = sensor.behaviorType || 'random';
            switch (behaviorType) {
                case 'linked':
                    if (!sensor.linkedActuator) sensor.linkedActuator = '';
                    if (!sensor.linkFunction) sensor.linkFunction = 'direct';
                    break;
                case 'time-based':
                    if (!sensor.timePattern) sensor.timePattern = 'linear';
                    break;
                case 'constant':
                    if (!sensor.constantValue) sensor.constantValue = 50;
                    break;
                case 'random':
                    normalizeSensorFields(sensor);
                    break;
            }
        };

        const toggleMachineCollapse = (paIndex, mIndex) => {
            const machine = currentSkuAreas.value[paIndex].machineries[mIndex];
            machine.isCollapsed = !machine.isCollapsed;
        };

        // Validate and clamp sensor start value within min/max limits
        const validateSensorStartValue = (sensor, event) => {
            const min = sensor.from || 0;
            const max = sensor.to || 100;
            const input = event?.target;
            let wasOutOfRange = false;

            if (sensor.currentValue < min) {
                sensor.currentValue = min;
                wasOutOfRange = true;
            } else if (sensor.currentValue > max) {
                sensor.currentValue = max;
                wasOutOfRange = true;
            }

            // Add visual feedback if value was out of range
            if (wasOutOfRange && input) {
                input.classList.add('sensor-start-value-error');
                setTimeout(() => {
                    input.classList.remove('sensor-start-value-error');
                }, 500); // Remove after 0.5 seconds
            }
        };

        return {
            userId,
            companyId,
            simulationSMID,
            processAreaSMID,
            vcppsId,
            sessionTime,
            formattedSessionTime,
            logo,
            userFriendlyName,
            vcppsData,
            plcLogic,
            executionLogs,
            currentTab,
            skusConfigured,
            processAreasConfigured,
            behaviorProfileConfigured,
            ambpConfigured,
            rulesConfigured,
            protocolConfigured,
            newRule,
            allUniqueSkus,
            machinesForProcessArea,
            sensorsForMachine,
            actuatorsForMachine,
            conditionDisplay,
            getOtherMachines,
            updateMachineGroup,
            updateWipBin,
            toggleContinuous,
            addCondition,
            removeCondition,
            clearConditionFields,
            addAction,
            removeAction,
            clearActionFields,
            applyRuleTemplate,
            nextTab,
            prevTab,
            addRule,
            removeRule,
            commitAndSave,
            saveDraft,
            isDraftSaving,
            draftStatusMessage,
            addInputSource,
            removeInputSource,
            addOutputDest,
            removeOutputDest,
            updateSourceProcessArea,
            updateDestProcessArea,
            getAvailableMachines,
            getAvailableWipBins,
            applyDefaultSequentialFlow,
            applyDefaultGatewayTestRules,
            addendumWizard,
            importSmPackFile,
            exportSmPackEmptyForAi,
            exportSmPackCurrent,
            canPrefillTireStarter,
            showGatewayTestRuleDefaults,
            isIndustryStarterSource,
            updateMBPConfig,
            updateDetectionPoints,
            getMBPDescription,
            initializeMBPConfigs,
            updateMotionParams,
            updateSensorBehavior,
            toggleMachineCollapse,
            validateSensorStartValue,
            getAllUniqueSkus,
            getProcessAreaDisplayName,
            formatMachineDisplayName,
            formatMachineInArea,
            formatShortId,
            formatComponentDisplayName,
            formatSensorDisplayName,
            formatActuatorDisplayName,
            // SKU configuration
            allUniqueSkus,
            initializeSkus,
            currentSkuIndex,
            skuConfigHistory,
            skuConfigurationStates,
            getCurrentSku,
            saveCurrentSkuConfigState,
            restoreCurrentSkuConfigState,
            compareSkuStructures,
            copySkuSettings,
            nextSku,
            prevSku,
            isFirstSku,
            isLastSku,
            currentSkuNumber,
            totalSkuCount,
            promptCopyFromFirstSku,
            quickEditSku,
            jumpToSkuForEditing,
            // New SKU-aware functionality
            selectedSku,
            currentSkuAreas,
            setSelectedSku,
            // Left panel independent view
            leftPanelViewSku,
            leftPanelAreas,
            setLeftPanelViewSku,
            leftPanelCollapsed,
            toggleLeftPanel
        };
    }
});
app.mount('#app');

(function loadTaaibCp122Ui() {
    Promise.all([
        import('./startup-config-dashboard.mjs'),
        import('./nextgen-operator-workbenches.mjs')
    ]).then(function () {
        console.info('[taaib-cp122] ui modules loaded');
    }).catch(function (err) {
        console.error('[taaib-cp122] ui modules failed to load', err);
    });
})();
