'use strict';
// Candidate only. Nothing loads this file until settings.js calls:
//   require('./cp122/settings-hooks.candidate.js')(module.exports);
// Rollback: remove that one line and `docker restart nodered`.
//
// Socket-id rule (our host): taaibAddendumTrustedUiTarget returns the
// Keycloak/uibuilder clientId. Replies must use the verified msg._socketId.
// resolveTarget / trustedTarget therefore return that socket id after the
// existing session hook succeeds. WP08 trustedTarget returns { socketId }.
//
// Missing stores, evidence readers, probes and analysis adapters fail closed.
// This file does not open Keycloak, AAS or Timescale connections. The only
// Mongo access is the lazy, read-only simulation evidence reader below
// (opened on the first operator-panel request, never at startup).

// Runtime readiness marker. Written by THIS Node-RED process when settings.js
// loads, so apply-host.sh can prove the hooks are live in the running runtime
// (pid + kernel process start time + hooks file hash), independent of logs,
// healthcheck runs,
// log rotation, editor flow deploys, or restarts. Contains no secrets.
const READY_MARKER = '.runtime-ready.json';

// Only the Node-RED runtime itself may write the marker. Other processes also
// load settings.js (the image HEALTHCHECK runs `node /healthcheck.js`, which
// requires /data/settings.js every 30 s); they must not overwrite it.
function isNodeRedRuntime() {
    if (process.title === 'node-red') return true; // e.g. a hot reload after start
    const candidates = [require.main && require.main.filename, process.argv && process.argv[1]];
    return candidates.some((p) => typeof p === 'string' && /[\\/]node-red[\\/]red\.js$/.test(p));
}

function writeReadyMarker(state) {
    if (!isNodeRedRuntime()) return;
    try {
        const fs = require('node:fs');
        const path = require('node:path');
        const crypto = require('node:crypto');
        let procStart = null;
        try {
            const stat = fs.readFileSync('/proc/self/stat', 'utf8');
            procStart = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] || null;
        } catch (_) { /* non-Linux: verification will fail closed */ }
        const hooksSha256 = crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex');
        // settings.js this process loaded (bind-mounted /data/settings.js). Lets apply-host.sh see
        // a settings-only change that the running process has not loaded yet.
        let settingsSha256 = null;
        try { settingsSha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'settings.js'))).digest('hex'); } catch (_) { /* not present */ }
        const marker = {
            schema: 'taaib.cp122.runtime-ready.v1',
            pid: process.pid,
            procStart,
            writtenAt: new Date().toISOString(),
            hooksSha256,
            settingsSha256,
            hooksRegistered: state.hooksRegistered === true,
            operatorGateway: state.operatorGateway === true,
            evidenceReaderMapped: state.evidenceReaderMapped === true,
            evidenceReader: state.evidenceReader || null,
            evidenceReaderError: state.evidenceReaderError ? String(state.evidenceReaderError).slice(0, 200) : null,
            startupAdmin: state.startupAdmin === true,
            startupStore: state.startupStore === true,
            reason: state.reason ? String(state.reason).slice(0, 200) : null,
        };
        const dst = path.join(__dirname, READY_MARKER);
        const tmp = dst + '.' + process.pid + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(marker) + '\n', { mode: 0o644 });
        fs.renameSync(tmp, dst);
    } catch (e) {
        console.error('[taaib-cp122] readiness marker not written: ' + String((e && e.message) || e).slice(0, 200));
    }
}

module.exports = function registerTaaibCp122HostHooks(settings) {
    const log = (m) => console.log('[taaib-cp122] ' + m);
    const warn = (m) => console.error('[taaib-cp122] ' + m);
    const ready = { hooksRegistered: false, operatorGateway: false, evidenceReaderMapped: false, evidenceReader: null, evidenceReaderError: null, startupAdmin: false, startupStore: false, reason: null };
    try {
        if (!settings || typeof settings !== 'object') throw new Error('settings object required');
        const resolveActor = settings.taaibAddendumResolveActor;
        const uiTarget = settings.taaibAddendumTrustedUiTarget;
        if (typeof resolveActor !== 'function' || typeof uiTarget !== 'function') {
            throw new Error('Existing TAAIB P0 host hooks (resolveActor / trustedUiTarget) are not registered');
        }

        function fail(code, message) {
            const e = new Error(message || code);
            e.code = code;
            throw e;
        }

        function resolveSocketId(msg, actor) {
            const clientId = uiTarget(msg);
            if (!clientId) return null;
            if (actor && actor.clientId && clientId !== actor.clientId) return null;
            if (!msg || typeof msg._socketId !== 'string' || !msg._socketId || msg._socketId.length > 128) return null;
            return msg._socketId;
        }

        function notMapped(code, message) {
            return async function unmapped() { fail(code, message); };
        }

        const unmappedStore = {
            read: notMapped('CP122_STORE_NOT_MAPPED', 'Inactive candidate store is not mapped on this host'),
            casCandidate: notMapped('CP122_STORE_NOT_MAPPED', 'Inactive candidate store is not mapped on this host'),
            audit: notMapped('CP122_STORE_NOT_MAPPED', 'Inactive candidate store is not mapped on this host'),
            atomicStage: notMapped('CP122_STORE_NOT_MAPPED', 'Inactive candidate store is not mapped on this host'),
            get: notMapped('CP122_STORE_NOT_MAPPED', 'Inactive candidate store is not mapped on this host'),
            compareAndSwap: notMapped('CP122_STORE_NOT_MAPPED', 'Inactive candidate store is not mapped on this host'),
        };

        const socketTarget = (msg, actor) => resolveSocketId(msg, actor);

        // Startup Configuration (CP01/CP10, taaib-wp08-foundation node). The foundation node only
        // answers an actor with verified===true, and the CP01 service only accepts role
        // 'super_admin' or 'role:tenant_admin'. The P0 resolveActor above has neither field, so
        // every request was dropped without a reply (browser: "Startup gateway timed out").
        // settings.js now provides the documented taaibNextgenResolveAdminActor (Keycloak token
        // only, never the URL fallback) and a candidate-only store. Missing -> fail closed as before.
        const adminActor = typeof settings.taaibNextgenResolveAdminActor === 'function' ? settings.taaibNextgenResolveAdminActor : null;
        const hostStore = settings.taaibNextgenStartupStore;
        const startupStore = hostStore && typeof hostStore.read === 'function' && typeof hostStore.casCandidate === 'function' && typeof hostStore.audit === 'function'
            ? Object.freeze(Object.assign({}, unmappedStore, { read: hostStore.read, casCandidate: hostStore.casCandidate, audit: hostStore.audit }))
            : null;
        ready.startupAdmin = !!adminActor;
        ready.startupStore = !!startupStore;
        if (!adminActor) warn('startup configuration: taaibNextgenResolveAdminActor missing in settings.js; panel stays fail-closed');
        log('startup configuration: admin identity ' + (adminActor ? 'mapped (Keycloak-verified super_admin / tenant_admin)' : 'NOT mapped') +
            ', candidate store ' + (startupStore ? 'mapped' : 'NOT mapped'));

        settings.taaibWp08Foundation = {
            resolveActor: adminActor || resolveActor,
            resolveTarget: socketTarget,
            store: startupStore || unmappedStore,
            probe: async () => [],
            cp10ReadOnlyInspect: notMapped('CP10_READ_ONLY_NOT_INSTALLED', 'CP10 host inspect is not mapped'),
        };

        settings.taaibWp04ResolveActor = resolveActor;
        settings.taaibWp04TrustedUiTarget = socketTarget;
        settings.taaibWp04Runtime = {
            resolveActor,
            resolveTarget: socketTarget,
            store: unmappedStore,
            profiles: {},
            readVerifiedEvidence: notMapped('CP08_NOT_MAPPED', 'Approved evidence reader not mapped in Startup Configuration'),
        };

        settings.taaibWp05ResolveActor = resolveActor;
        settings.taaibWp05TrustedUiTarget = socketTarget;
        settings.taaibWp05Runtime = {
            resolveActor,
            resolveTarget: socketTarget,
            store: unmappedStore,
            profiles: { calculator: {}, spark: {} },
            createClient: notMapped('WP05_CLIENT_NOT_MAPPED', 'Calculator client is not mapped (nodered needs CALCULATOR_HMAC later)'),
        };

        settings.taaibWp06ResolveActor = resolveActor;
        settings.taaibWp06TrustedUiTarget = socketTarget;
        settings.taaibWp06Runtime = {
            resolveActor,
            resolveTarget: socketTarget,
            store: unmappedStore,
            profiles: {},
            sourceHash: null,
            readMongoTopology: notMapped('WP06_TOPOLOGY_NOT_MAPPED', 'Mongo topology probe is not mapped'),
            runTrustedProbe: notMapped('WP06_PROBE_NOT_MAPPED', 'WP06 trusted probe is not mapped'),
        };

        settings.taaibWp07ResolveActor = resolveActor;
        settings.taaibWp07TrustedUiTarget = socketTarget;
        settings.taaibWp07Runtime = {
            resolveActor,
            resolveTarget: socketTarget,
            store: unmappedStore,
            profiles: {},
            sourceHash: null,
            runTrustedProbe: notMapped('WP07_PROBE_NOT_MAPPED', 'WP07 trusted probe is not mapped'),
            runAutomaticProbe: notMapped('WP07_PROBE_NOT_MAPPED', 'WP07 automatic probe is not mapped'),
            verifyHostProof: notMapped('WP07_PROOF_NOT_MAPPED', 'WP07 host proof verifier is not mapped'),
        };

        settings.taaibWp08Host = {
            resolveActor,
            trustedTarget: async (msg, actor) => {
                const socketId = resolveSocketId(msg, actor);
                return socketId ? { socketId } : null;
            },
            lookupEvidence: notMapped('WP08_EVIDENCE_NOT_MAPPED', 'WP08 evidence lookup is not mapped'),
            verifyHostProof: notMapped('WP08_PROOF_NOT_MAPPED', 'WP08 host proof verifier is not mapped'),
            store: unmappedStore,
        };

        // Read-only simulation evidence reader (labelled SIMULATION-UNAPPROVED).
        // A host-provided approved reader always wins; TAAIB_CP122_SIM_EVIDENCE=off disables it.
        if (typeof settings.taaibOperatorReadEvidence === 'function') {
            ready.evidenceReader = 'host';
        } else if (process.env.TAAIB_CP122_SIM_EVIDENCE === 'off') {
            log('simulation evidence reader disabled (TAAIB_CP122_SIM_EVIDENCE=off)');
        } else if (!(process.env.TAAIB_CP122_EVIDENCE_MONGO_URI || process.env.TAAIB_MONGO_URI)) {
            log('simulation evidence reader not mapped: no Mongo URI configured');
        } else {
            try {
                settings.taaibOperatorReadEvidence = createSimulationEvidenceReader({ warn });
                ready.evidenceReader = SIM_READER_KIND;
                log('simulation evidence reader mapped (read-only, SIMULATION-UNAPPROVED)');
            } catch (e) {
                ready.evidenceReaderError = 'simulation evidence reader not mapped: ' + String((e && e.message) || e);
                warn(ready.evidenceReaderError);
            }
        }

        try {
            const path = require('node:path');
            const candidates = [
                path.join(__dirname, 'palettes/wp04/lib/operator-gateway'),
                path.join(__dirname, '../node_modules/node-red-contrib-taaib-wp04-readiness/lib/operator-gateway'),
                '/usr/src/node-red/node_modules/node-red-contrib-taaib-wp04-readiness/lib/operator-gateway',
                '/data/node_modules/node-red-contrib-taaib-wp04-readiness/lib/operator-gateway',
            ];
            let createGateway;
            for (const c of candidates) {
                try { ({ createGateway } = require(c)); break; } catch (_) { /* try next */ }
            }
            if (typeof createGateway !== 'function') throw new Error('wp04 operator-gateway module not found on disk');
            settings.functionGlobalContext = settings.functionGlobalContext || {};
            settings.functionGlobalContext.taaibOperatorGateway = createGateway({
                resolveActor,
                trustedTarget: (msg) => resolveSocketId(msg),
                readEvidence: async (x) => {
                    const fn = settings.taaibOperatorReadEvidence;
                    if (typeof fn !== 'function') fail('CP08_NOT_MAPPED', 'Approved evidence reader not mapped in Startup Configuration');
                    return fn(x);
                },
                runAnalysis: async (x) => {
                    const fn = settings.taaibOperatorRunAnalysis;
                    if (typeof fn !== 'function') fail('CP08_ANALYSIS_DISABLED', 'Analysis connector unavailable');
                    return fn(x);
                },
                authorizeAnalysis: async (x) => typeof settings.taaibOperatorAuthorizeAnalysis === 'function' && settings.taaibOperatorAuthorizeAnalysis(x),
            });
            ready.operatorGateway = true;
            ready.evidenceReaderMapped = typeof settings.taaibOperatorReadEvidence === 'function';
            log('operator gateway registered (read-only; evidence reader ' + (ready.evidenceReaderMapped ? 'mapped' : 'NOT mapped') + ')');
        } catch (e) {
            ready.reason = 'operator gateway not registered: ' + String((e && e.message) || e);
            warn(ready.reason);
        }

        ready.hooksRegistered = true;
        log('host hooks registered (fail-closed stubs for unmapped stores/probes)');
    } catch (e) {
        ready.reason = 'Host hooks blocked: ' + String((e && e.message) || 'INTEGRATION_UNAVAILABLE');
        console.error('[taaib-cp122] ' + ready.reason);
    }
    writeReadyMarker(ready);
};

// ---------------------------------------------------------------------------
// CP12.2 operator evidence reader: SIMULATION, UNAPPROVED (read-only).
//
// Maps the state the existing vCPPS simulator (PLC Logic "Handle PLC Logic"
// flow) already writes to Mongo into the taaib.operator.v1 manifest and U1-U5
// view records validated by the wp04 operator gateway
// (operator-projections-cp12.js / -v2.js). Follows
// MAREK_CP08_STAGING_AND_SOURCE_CONFIGURATION.md sections B-D:
//   - server-side, read-only, allowlisted: only findOne/find(limit 2) with a
//     projection and maxTimeMS on two fixed collections; never a write,
//     index, aggregation, client-chosen collection, database or query;
//   - Mongo URI and collection names never reach the browser (sourceRef
//     values are opaque "sim-unapproved:<field>" labels, errors are coded);
//   - NOT NONLIVE_TEST (forbidden as host data) and NOT HOST_COMMITTED (there
//     is no commit): source is HOST_HISTORY = host-recorded simulator state.
//     The gateway therefore never allows motion (canAnimate=false);
//   - provenance the simulator does not have is marked, never invented:
//     aasRevision SIMULATION-UNAPPROVED, commitId none-simulation-unapproved,
//     epoch/sequence 0, commitVerified false. configHash is the real SHA-256
//     of the simulator configuration (runtime values stripped).
// Assumes the simulation brick for the vCPPS was started on PLC Logic. If it
// was not (no state yet), views answer CP08_NO_DATA with that reason; stopped
// or hung simulations are returned with their last write time and the
// gateway marks them STALE. Disable with TAAIB_CP122_SIM_EVIDENCE=off.
// ---------------------------------------------------------------------------
const SIM_READER_KIND = 'simulation-unapproved';
const SIM_AAS_REVISION = 'SIMULATION-UNAPPROVED';
const SIM_COMMIT_ID = 'none-simulation-unapproved';
const SIM_KERNEL = 'vcpps-node-red-simulator';

function createSimulationEvidenceReader(opts) {
    opts = opts || {};
    const crypto = require('node:crypto');
    const env = opts.env || process.env;
    const now = typeof opts.now === 'function' ? opts.now : Date.now;
    const warn = typeof opts.warn === 'function' ? opts.warn : () => {};
    const DB_NAME = env.TAAIB_MONGO_DB || 'vcpps';
    const COL_VCPPS = env.TAAIB_VCPPS_COLLECTION || 'vcpps';
    const COL_STATES = 'vcpps_states';
    const QUERY_MS = 3000;
    const CACHE_MS = 3000;
    // Measured on .82: each running vCPPS state is rewritten about every 45 s
    // (42-110 s; the 5 s 'Handle PLC Logic' tick serves all running vCPPS).
    // 120 s (the gateway maximum) without a write = STALE.
    const MAX_AGE_MS = 120000;
    const STALE_SIGNAL_MS = 120000;
    const FILTER = /^[a-zA-Z0-9_.:|-]{1,128}$/;
    const KEY = /^[^.$\u0000]{1,128}$/; // safe Mongo projection path segment
    const RUNTIME_FIELDS = new Set(['currentValue', 'lastUpdated', 'directionState', 'lastValue', 'updatedAt']);

    function fail(code, message) { const e = new Error(message); e.code = code; throw e; }
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    const clean = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    const count = (v) => num(v) !== undefined ? v : isObj(v) ? (num(v.currentValue) !== undefined ? v.currentValue : num(v.count)) : undefined;
    const nonNeg = (v) => (num(v) !== undefined && v >= 0 ? Math.round(v * 1000) / 1000 : undefined);
    const txt = (v, max) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 120);
    const sid = (v) => (String(v === undefined || v === null ? '' : v).replace(/[^\w.\-:]/g, '_').replace(/_+/g, '_').slice(0, 100) || 'x');
    const unitOf = (u) => txt(u, 32);
    const round = (v, d) => { const f = Math.pow(10, d === undefined ? 3 : d); return Math.round(v * f) / f; };
    const get = (o, ...ks) => { let x = o; for (const k of ks) { if (!isObj(x)) return undefined; x = x[k]; } return x; };
    function stable(v) {
        if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
        if (isObj(v)) return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
        return JSON.stringify(v === undefined ? null : v);
    }
    function stripRuntime(v) {
        if (Array.isArray(v)) return v.map(stripRuntime);
        if (!isObj(v)) return v;
        const o = {};
        for (const k of Object.keys(v)) if (!RUNTIME_FIELDS.has(k)) o[k] = stripRuntime(v[k]);
        return o;
    }
    // Same tenant derivation as the existing TAAIB host hooks (settings.js tenantOf).
    function tenantOf(p) {
        const t = clean(p.tenantId);
        if (FILTER.test(t)) return t;
        const c = clean(p.companyId);
        if (FILTER.test(c) && c.toUpperCase() !== 'N/A') return c;
        const u = clean(p.userId);
        return FILTER.test('owner:' + u) && u ? 'owner:' + u : '';
    }
    function isoOf(v) {
        if (v instanceof Date && Number.isFinite(v.getTime())) return v.toISOString();
        if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v))) return new Date(Date.parse(v)).toISOString();
        if (typeof v === 'number' && Number.isFinite(v) && v > 1e12) return new Date(v).toISOString();
        return null;
    }
    // history arrays are newest first: [{ value, timestamp ISO }]
    function points(history, max) {
        if (!Array.isArray(history)) return [];
        const out = [];
        for (const h of history) {
            if (!isObj(h)) continue;
            const t = Date.parse(h.timestamp);
            const v = num(h.value);
            if (Number.isFinite(t) && v !== undefined) out.push({ t, v });
        }
        out.sort((a, b) => a.t - b.t);
        const seen = new Set();
        return out.filter((p) => (seen.has(p.t) ? false : (seen.add(p.t), true))).slice(-(max || 200));
    }
    function ratePerMin(pts) {
        if (pts.length < 2) return undefined;
        const a = pts[0], b = pts[pts.length - 1];
        const dt = (b.t - a.t) / 60000;
        if (!(dt > 0) || b.v < a.v) return undefined; // counter reset (e.g. SKU switch): no rate
        return round((b.v - a.v) / dt, 3);
    }
    function uniq(rows) {
        const seen = new Map();
        for (const r of rows) {
            let id = r.id, n = 1;
            while (seen.has(id)) id = (r.id.slice(0, 118) + '_' + (++n));
            r.id = id;
            seen.set(id, true);
        }
        return rows;
    }

    /* ---- read-only Mongo access (lazy; never at startup or in the healthcheck) ---- */
    let dbPromise = null;
    function loadMongo() {
        const path = require('node:path');
        const fs = require('node:fs');
        const pref = ['/usr/src/node-red/node_modules/node-red-contrib-mongodb4', '/data/node_modules/node-red-contrib-mongodb4', '/usr/src/node-red', '/data'];
        let p = null;
        for (const d of pref) { try { p = require.resolve('mongodb', { paths: [d] }); break; } catch (_) { /* next */ } }
        if (!p) fail('CP08_UNAVAILABLE', 'Simulator read model unavailable');
        let dir = path.dirname(p), major = 0;
        try {
            for (let i = 0; i < 4 && !fs.existsSync(path.join(dir, 'package.json')); i++) dir = path.dirname(dir);
            major = Number(String(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || '0').split('.')[0]);
        } catch (_) { major = 0; }
        if (!(major >= 4)) fail('CP08_UNAVAILABLE', 'Simulator read model unavailable');
        return require(p);
    }
    function database() {
        if (opts.db) return Promise.resolve(opts.db);
        const uri = env.TAAIB_CP122_EVIDENCE_MONGO_URI || env.TAAIB_MONGO_URI || '';
        if (!uri) return Promise.reject(Object.assign(new Error('Simulator read model unavailable'), { code: 'CP08_UNAVAILABLE' }));
        if (!dbPromise) {
            dbPromise = (async () => {
                const { MongoClient } = loadMongo();
                const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 4000, appName: 'taaib-cp122-sim-evidence-ro' });
                await client.connect();
                return client.db(DB_NAME);
            })();
            dbPromise.catch(() => { dbPromise = null; });
        }
        return dbPromise;
    }
    // The only operations this reader can perform. No write method exists here.
    async function readOnly(name) {
        if (name !== COL_VCPPS && name !== COL_STATES) fail('CP08_CONFIG', 'Unrecognized read model');
        const c = (await database()).collection(name);
        return Object.freeze({
            findOne: (q, projection) => c.findOne(q, { projection, maxTimeMS: QUERY_MS }),
            ids: (q) => c.find(q, { projection: { _id: 1 }, maxTimeMS: QUERY_MS }).limit(2).toArray(),
        });
    }

    const cache = new Map();
    const inflight = new Map();
    const VCPPS_FIELDS = ['userId', 'tenantId', 'companyId', 'vcppsId', 'status', 'activeSku', 'createdAt', 'updatedAt', 'skuProduction',
        'data.processAreas', 'data.plcs', 'plcLogic', 'wipBinCounts', 'defectStatus', 'machineOccupancy', 'workProgress',
        'productionCounts', 'pausedMachines', 'ruleWarnings', 'simulationTime'];
    async function load(vcppsId) {
        const hit = cache.get(vcppsId);
        if (hit && now() - hit.at < CACHE_MS) return hit.value;
        if (inflight.has(vcppsId)) return inflight.get(vcppsId);
        const p = (async () => {
            try {
                const vc = await readOnly(COL_VCPPS);
                const found = await vc.ids({ 'payload.vcppsId': vcppsId });
                if (!found.length) return { missing: true };
                if (found.length > 1) fail('CP08_SCOPE', 'More than one simulator document has this vCPPS id; refusing');
                const projection = {};
                for (const f of VCPPS_FIELDS) projection['payload.' + f] = 1;
                const doc = await vc.findOne({ _id: found[0]._id }, projection);
                const payload = isObj(doc && doc.payload) ? doc.payload : null;
                if (!payload) return { missing: true };
                let states = null;
                if (payload.userId !== undefined && payload.userId !== null) {
                    const st = await readOnly(COL_STATES);
                    states = await st.findOne({ vcppsId, userId: payload.userId }, {
                        _id: 0, lastUpdated: 1, sensorStates: 1, actuatorStates: 1, productionCounts: 1, defectStatus: 1, wipBinCounts: 1,
                    });
                }
                const value = { payload, states: isObj(states) ? states : null };
                cache.set(vcppsId, { at: now(), value });
                while (cache.size > 256) cache.delete(cache.keys().next().value);
                return value;
            } catch (e) {
                if (e && typeof e.code === 'string' && /^CP08_/.test(e.code)) throw e;
                warn('simulation evidence read failed (' + String((e && e.name) || 'Error').slice(0, 40) + ')');
                fail('CP08_UNAVAILABLE', 'Simulator read model unavailable');
            } finally { inflight.delete(vcppsId); }
        })();
        inflight.set(vcppsId, p);
        return p;
    }

    function lifecycleOf(status) {
        const s = String(status || '').toLowerCase();
        if (s === 'running') return 'RUNNING';
        if (s === 'paused') return 'PAUSED';
        if (s === 'stopped') return 'STOPPED';
        if (s === 'error' || s === 'fault' || s === 'failed') return 'FAULT';
        return 'IDLE';
    }
    function skuOf(p) {
        const areas = get(p, 'data', 'processAreas');
        if (!isObj(areas)) return null;
        const a = clean(p.activeSku);
        if (a && KEY.test(a) && Array.isArray(areas[a])) return a;
        const first = Object.keys(areas).find((k) => KEY.test(k) && Array.isArray(areas[k]));
        return first || null;
    }
    function areaList(p, sku) {
        const list = sku ? get(p, 'data', 'processAreas', sku) : null;
        return Array.isArray(list) ? list.filter(isObj) : [];
    }
    const aidMap = new WeakMap();
    const aidOf = (pa) => aidMap.get(pa) || 'area';
    function areaIdOf(pa, i) { return FILTER.test(clean(pa.id)) && /^[\w.\-:]+$/.test(clean(pa.id)) ? clean(pa.id) : 'area' + (i + 1); }
    function configHash(p) {
        const d = p.data || {};
        return crypto.createHash('sha256').update(stable(stripRuntime({ processAreas: d.processAreas || null, plcs: d.plcs || null, plcLogic: p.plcLogic || null }))).digest('hex');
    }
    function observedOf(v) {
        return isoOf(v.states && v.states.lastUpdated) || isoOf(v.payload.updatedAt) || null;
    }
    function statusText(p) { return txt(p.status || 'unknown', 40); }

    function areaState(v, pa, sku) {
        const p = v.payload, st = v.states || {};
        const paId = clean(pa.id);
        const paused = new Set(Array.isArray(p.pausedMachines) ? p.pausedMachines.map(String) : []);
        const machines = (Array.isArray(pa.machineries) ? pa.machineries : []).filter(isObj).slice(0, 200).map((m, i) => {
            const name = txt(m.name, 120) || 'Machine ' + (i + 1);
            const id = sid(aidOf(pa) + '.' + (clean(m.id) || name));
            const occ = nonNeg(get(p, 'machineOccupancy', sku, paId, m.name));
            const progress = nonNeg(get(p, 'workProgress', sku, paId, m.name));
            const cap = nonNeg(m.capacity);
            const actStates = get(st, 'actuatorStates', paId, m.name);
            const actuators = (Array.isArray(m.actuators) ? m.actuators : []).filter(isObj).map((a) => {
                const s = isObj(actStates) ? actStates[a.id] || actStates[a.name] : undefined;
                const val = num(get(s, 'currentValue')) !== undefined ? s.currentValue : num(a.currentValue);
                return { a, value: val, unit: unitOf((s && s.unit) || a.unit || a.customUnit) };
            });
            const sensStates = get(st, 'sensorStates', paId, m.name);
            const sensors = (Array.isArray(m.sensors) ? m.sensors : []).filter(isObj).map((s) => {
                const ss = isObj(sensStates) ? sensStates[s.id] || sensStates[s.name] : undefined;
                const hist = points(ss && ss.history, 300);
                const value = num(get(ss, 'currentValue'));
                const last = hist.length ? hist[hist.length - 1].t : undefined;
                return { s, value, unit: unitOf((ss && ss.unit) || s.unit || s.customUnit), hist, last };
            });
            const prodState = get(st, 'productionCounts', sku, paId, m.name);
            const produced = nonNeg(count(prodState)) !== undefined ? nonNeg(count(prodState)) : nonNeg(count(get(p, 'productionCounts', sku, paId, m.name)));
            const defState = get(st, 'defectStatus', sku, paId, m.name);
            const defects = nonNeg(count(defState)) !== undefined ? nonNeg(count(defState)) : nonNeg(count(get(p, 'defectStatus', sku, paId, m.name)));
            const anyActive = actuators.some((x) => (typeof x.value === 'number' ? x.value > 0 : !!x.value));
            // Same rule as the existing Dashboard machine status.
            const status = paused.has(txt(pa.name, 200) + '.' + m.name) ? 'PAUSED' : anyActive && ((occ || 0) > 0 || (progress || 0) > 0) ? 'PROCESSING' : 'IDLE';
            return { m, name, id, occ, cap, progress, actuators, sensors, produced, defects, status,
                prodHist: points(prodState && prodState.history, 200), group: m.isGrouped === true && clean(m.groupWith) ? clean(m.groupWith) : null };
        });
        const binsState = isObj(st.wipBinCounts) ? st.wipBinCounts : {};
        const bins = (Array.isArray(pa.wipBins) ? pa.wipBins : []).filter((b) => isObj(b) && clean(b.name)).slice(0, 50).map((b) => {
            const name = clean(b.name);
            const s = binsState[name];
            const quantity = nonNeg(count(s)) !== undefined ? nonNeg(count(s)) : nonNeg(count(get(p, 'wipBinCounts', name)));
            const capacity = nonNeg(b.capacity) !== undefined ? b.capacity : nonNeg(pa.wipBinCapacity);
            return { name, type: txt(b.type || 'wip', 20), id: sid(aidOf(pa) + '.bin.' + name), quantity, capacity, hist: points(s && s.history, 200) };
        });
        const hasState = machines.some((x) => x.sensors.some((s) => s.value !== undefined || s.hist.length > 0) || x.prodHist.length > 0)
            || (isObj(get(st, 'actuatorStates', paId)) && Object.keys(st.actuatorStates[paId]).length > 0)
            || bins.some((b) => b.hist.length > 0);
        return { machines, bins, hasState };
    }

    const REF = (f) => 'sim-unapproved:' + f;
    const SIM = 'SIMULATED';

    function metric(id, label, value, unit, field, description, window) {
        return { id, label, value, unit, sourceRef: REF(field), status: SIM, quality: 'UNAPPROVED', window: window || 'current', description };
    }
    function machineLinks(pa, a) {
        const byName = new Map(a.machines.map((x) => [x.m.name, x]));
        const inArea = (dest) => !dest.processArea || dest.processArea === pa.name || dest.processArea === pa.id;
        const links = [];
        for (const x of a.machines) {
            for (const d of (Array.isArray(x.m.outputDestinations) ? x.m.outputDestinations : []).filter(isObj)) {
                if (d.type === 'machine' && inArea(d) && byName.has(d.name)) links.push({ from: x, to: byName.get(d.name) });
            }
        }
        return links;
    }
    function terminalRate(pa, a) {
        // Explicit configuration: machines whose outputDestinations leave this area's machines.
        const byName = new Set(a.machines.map((x) => x.m.name));
        const term = a.machines.filter((x) => {
            const outs = (Array.isArray(x.m.outputDestinations) ? x.m.outputDestinations : []).filter(isObj);
            return outs.length > 0 && outs.every((d) => d.type !== 'machine' || !byName.has(d.name) || (d.processArea && d.processArea !== pa.name && d.processArea !== pa.id));
        });
        const rates = term.map((x) => ratePerMin(x.prodHist)).filter((r) => r !== undefined);
        return rates.length && rates.length === term.length ? round(rates.reduce((s, r) => s + r, 0), 3) : undefined;
    }

    function buildU1(pa, a, sku, p) {
        const groups = new Map();
        for (const x of a.machines) {
            if (!x.group) continue;
            const g = groups.get(x.group) || { id: sid(aidOf(pa) + '.group.' + x.group), label: 'Group ' + txt(x.group, 80), used: 0, capacity: 0, unit: 'units', status: SIM };
            g.used = round(g.used + (x.occ || 0), 3); g.capacity = round(g.capacity + (x.cap || 0), 3); groups.set(x.group, g);
        }
        const groupRows = [...groups.values()].map((g) => ({ ...g, utilization: g.capacity > 0 ? round(100 * g.used / g.capacity, 1) : undefined }));
        const wip = a.bins.reduce((s, b) => s + (b.quantity || 0), 0);
        const avail = a.machines.filter((x) => x.cap !== undefined).reduce((s, x) => s + Math.max(0, x.cap - (x.occ || 0)), 0);
        const prod = get(p, 'skuProduction', sku);
        const rate = terminalRate(pa, a);
        const metrics = [];
        if (rate !== undefined) metrics.push(metric('productionRate', 'Production rate (area exit machines)', rate, 'units/min', 'productionCounts.history', 'Increase of the simulated production counters of this area\'s exit machines over the recorded history window', 'recorded history'));
        if (a.bins.some((b) => b.quantity !== undefined)) metrics.push(metric('wip', 'Work in process (WIP bins)', round(wip, 3), 'units', 'wipBinCounts', 'Sum of this area\'s WIP bin counts'));
        if (a.machines.some((x) => x.cap !== undefined)) metrics.push(metric('capacity', 'Available capacity', round(avail, 3), 'units', 'machineOccupancy', 'Configured machine capacity minus current occupancy, summed over this area'));
        if (isObj(prod) && nonNeg(prod.total) !== undefined && nonNeg(prod.defects) !== undefined) {
            metrics.push(metric('scrapRate', 'Defects (' + txt(sku, 40) + ', whole vCPPS)', prod.defects, 'units', 'skuProduction.defects', 'Simulator quality-check failures for the active SKU across the whole vCPPS (not only this area)', 'since simulation start'));
        }
        return {
            groups: groupRows,
            machineCells: a.machines.map((x, i) => ({ id: x.id, label: x.name, groupId: x.group ? sid(aidOf(pa) + '.group.' + x.group) : undefined, status: x.status,
                used: x.occ, capacity: x.cap, utilization: x.cap > 0 && x.occ !== undefined ? round(100 * x.occ / x.cap, 1) : undefined, unit: 'units', assetId: sid(x.m.id || x.name), order: i })),
            buffers: a.bins.map((b) => ({ id: b.id, label: b.name + ' (' + b.type + ' WIP bin)', quantity: b.quantity, capacity: b.capacity, unit: 'units', status: SIM, sourceRef: REF('wipBinCounts') })),
            branches: uniq(machineLinks(pa, a).map((l) => ({ id: sid(l.from.id + '-to-' + l.to.id), label: l.from.name + ' → ' + l.to.name, inputId: l.from.id, outputId: l.to.id,
                status: 'CONFIGURED', sourceRef: REF('outputDestinations') }))),
            losses: a.machines.filter((x) => x.defects !== undefined).map((x) => ({ id: sid(x.id + '.defects'), label: x.name + ' — quality-check defects', quantity: x.defects, unit: 'units', kind: 'DEFECT', sourceRef: REF('defectStatus') })),
            metrics,
            trendSeries: [
                ...a.machines.filter((x) => x.prodHist.length >= 2).slice(0, 8).map((x) => ({ id: sid(x.id + '.produced'), label: x.name + ' — produced (simulated counter)', unit: 'units', points: x.prodHist, status: SIM })),
                ...a.bins.filter((b) => b.hist.length >= 2).slice(0, 4).map((b) => ({ id: sid(b.id + '.trend'), label: b.name + ' — WIP (simulated)', unit: 'units', points: b.hist, status: SIM })),
            ],
        };
    }
    function transfers(pa, a) {
        const node = (kind, area, name) => sid((area || aidOf(pa)) + (kind === 'wipBin' ? ':bin:' : ':') + name);
        const rows = [];
        for (const x of a.machines) {
            for (const s of (Array.isArray(x.m.inputSources) ? x.m.inputSources : []).filter((d) => isObj(d) && clean(d.name))) {
                rows.push({ id: sid('in.' + x.id + '.' + s.name), label: clean(s.name) + ' → ' + x.name, sourceId: node(s.type, s.processArea, clean(s.name)), targetId: node('machine', null, x.name), status: 'CONFIGURED', sourceRef: REF('inputSources') });
            }
            for (const d of (Array.isArray(x.m.outputDestinations) ? x.m.outputDestinations : []).filter((o) => isObj(o) && clean(o.name))) {
                rows.push({ id: sid('out.' + x.id + '.' + d.name), label: x.name + ' → ' + clean(d.name), sourceId: node('machine', null, x.name), targetId: node(d.type, d.processArea, clean(d.name)), status: 'CONFIGURED', sourceRef: REF('outputDestinations') });
            }
        }
        return uniq(rows).slice(0, 700);
    }
    function buildU2(pa, a) {
        const withCap = a.machines.filter((x) => x.cap > 0 && x.occ !== undefined);
        const rate = terminalRate(pa, a);
        const metrics = [];
        if (a.bins.some((b) => b.quantity !== undefined)) metrics.push(metric('queueDepth', 'Queue depth (WIP bins)', round(a.bins.reduce((s, b) => s + (b.quantity || 0), 0), 3), 'units', 'wipBinCounts', 'Sum of this area\'s WIP bin counts'));
        if (rate !== undefined) metrics.push(metric('throughput', 'Throughput (area exit machines)', rate, 'units/min', 'productionCounts.history', 'Increase of the exit machines\' simulated production counters over the recorded history window', 'recorded history'));
        if (withCap.length) metrics.push(metric('utilization', 'Machine utilization', round(withCap.reduce((s, x) => s + 100 * x.occ / x.cap, 0) / withCap.length, 1), '%', 'machineOccupancy', 'Mean of current occupancy / configured capacity over this area\'s machines'));
        return {
            phases: a.machines.map((x) => ({ id: x.id, label: x.name, phase: x.status, status: x.status })),
            queues: a.bins.map((b) => ({ id: b.id, label: b.name + ' (' + b.type + ' WIP bin)', quantity: b.quantity, capacity: b.capacity, unit: 'units', status: SIM })),
            transfers: transfers(pa, a),
            metrics,
            trendSeries: a.bins.filter((b) => b.hist.length >= 2).slice(0, 8).map((b) => ({ id: sid(b.id + '.trend'), label: b.name + ' — WIP (simulated)', unit: 'units', points: b.hist, status: SIM })),
        };
    }
    function buildU3(pa, a, p, nowMs) {
        const plcs = (Array.isArray(get(p, 'data', 'plcs')) ? p.data.plcs : []).filter(isObj).filter((c) =>
            Array.isArray(c.productionAreas) && c.productionAreas.some((x) => x === pa.id || x === pa.name));
        const rules = (Array.isArray(p.plcLogic) ? p.plcLogic : []).filter(isObj);
        const plcId = (c) => sid('plc.' + (clean(c.id) || clean(c.name)));
        const machineByName = new Map(a.machines.map((x) => [x.m.name, x]));
        const links = new Map();
        const plcOfMachine = new Map();
        for (const c of plcs) {
            for (const r of rules) {
                if (!(r.plc === c.id || r.plc === c.name || (clean(r.plc) && clean(r.plc) === clean(c.id)))) continue;
                for (const part of [...(Array.isArray(r.conditions) ? r.conditions : []), ...(Array.isArray(r.actions) ? r.actions : [])].filter(isObj)) {
                    if (part.processArea && part.processArea !== pa.name && part.processArea !== pa.id) continue;
                    const x = machineByName.get(part.machine);
                    if (!x) continue;
                    links.set(plcId(c) + '>' + x.id, { id: sid(plcId(c) + '-to-' + x.id), label: txt(c.name, 60) + ' → ' + x.name, sourceId: plcId(c), targetId: x.id, status: 'CONFIGURED', sourceRef: REF('plcLogic') });
                    if (!plcOfMachine.has(x.id)) plcOfMachine.set(x.id, txt(c.name || c.id, 60));
                }
            }
        }
        const signals = [], variables = [];
        let stale = 0;
        for (const x of a.machines) {
            for (const s of x.sensors) {
                const age = s.last !== undefined ? Math.max(0, nowMs - s.last) : undefined;
                const isStale = age === undefined || age > STALE_SIGNAL_MS;
                if (isStale) stale++;
                signals.push({ id: sid(aidOf(pa) + '.' + (clean(s.s.id) || s.s.name)), label: x.name + ' · ' + txt(s.s.name || s.s.id, 60), producer: x.name + ' (simulated sensor)', ageMs: age, status: isStale ? 'STALE' : SIM });
                if (s.value !== undefined) variables.push({ id: sid('sensor.' + aidOf(pa) + '.' + (clean(s.s.id) || s.s.name)), label: x.name + ' · ' + txt(s.s.name || s.s.id, 60), controllerId: plcOfMachine.get(x.id) || '—', value: round(s.value, 4), unit: s.unit || undefined, status: SIM, sourceRef: REF('sensorStates') });
            }
            for (const ac of x.actuators) {
                if (ac.value === undefined) continue;
                variables.push({ id: sid('actuator.' + aidOf(pa) + '.' + (clean(ac.a.id) || ac.a.name)), label: x.name + ' · ' + txt(ac.a.name || ac.a.id, 60) + (ac.a.type ? ' (' + txt(ac.a.type, 20) + ')' : ''), controllerId: plcOfMachine.get(x.id) || '—', value: round(ac.value, 4), unit: ac.unit || undefined, status: SIM, sourceRef: REF('actuatorStates') });
            }
        }
        return {
            controllers: uniq(plcs.map((c) => ({ id: plcId(c), label: txt(c.name || c.id, 60) + ' (virtual ' + txt(c.type || 'PLC', 20) + (c.protocol ? ', ' + txt(c.protocol, 20) : '') + ')', status: SIM }))),
            signals: uniq(signals).slice(0, 700),
            topologyNodes: uniq([...plcs.map((c) => ({ id: plcId(c), label: txt(c.name || c.id, 60), kind: 'VIRTUAL_PLC', status: SIM })),
                ...a.machines.map((x) => ({ id: x.id, label: x.name, kind: 'MACHINE', status: x.status }))]),
            topologyLinks: uniq([...links.values()]),
            variables: uniq(variables).slice(0, 700),
            metrics: signals.length ? [metric('staleSignals', 'Stale signals', stale, 'signals', 'sensorStates.history', 'Simulated sensors in this area without a reading in the last 120 s')] : [],
        };
    }
    function buildU4(pa, a, p) {
        const series = [];
        for (const x of a.machines) for (const s of x.sensors) {
            if (series.length >= 24 || s.hist.length < 2) continue;
            series.push({ id: sid(aidOf(pa) + '.' + (clean(s.s.id) || s.s.name)), label: x.name + ' · ' + txt(s.s.name || s.s.id, 60) + ' — simulator output (no field observation)', unit: s.unit || '(none)', observed: [], predicted: s.hist });
        }
        const params = [];
        const add = (x, key, label, value, modelId) => { if (num(value) !== undefined && params.length < 700) params.push({ id: sid(x.id + '.' + key), label: x.name + ' · ' + label, modelId: sid(modelId), value, status: 'CONFIGURED_UNCALIBRATED', sourceRef: REF('machineries.' + key.split('.')[0]) }); };
        for (const x of a.machines) {
            add(x, 'randomness', 'randomness', x.m.randomness, x.id + '.mbp');
            add(x, 'errorRate', 'error rate', x.m.errorRate, x.id + '.mbp');
            const ambp = isObj(x.m.ambp) ? x.m.ambp : {};
            for (const comp of Object.keys(ambp).slice(0, 10)) {
                const c = ambp[comp];
                if (!isObj(c) || c.enabled !== true) continue;
                for (const k of Object.keys(c)) if (k !== 'enabled') add(x, 'ambp.' + comp + '.' + k, comp + ' ' + txt(c.distribution || '', 20) + ' ' + k, c[k], x.id + '.ambp.' + comp);
            }
        }
        const loops = (Array.isArray(get(p, 'ruleWarnings', 'selfLoops')) ? p.ruleWarnings.selfLoops : []).filter((w) => isObj(w) && (!w.processArea || w.processArea === pa.name || w.processArea === pa.id));
        const warnings = [{ id: 'sim.not-validated', label: 'Simulation model, not calibrated', severity: 'INFO', reason: 'No field observations, holdout window or approved model card exist for this simulator; curves are simulator output only', status: 'NOT_INDEPENDENTLY_VALIDATED', sourceRef: REF('none') }];
        loops.slice(0, 100).forEach((w, i) => warnings.push({ id: sid('rule.' + clean(w.ruleId) + '.selfloop.' + i), label: 'Rule ' + txt(w.ruleId, 20) + ': ' + txt(w.machine, 60) + ' ' + txt(w.sensor, 40) + ' ↔ ' + txt(w.actuator, 40), severity: 'WARN', reason: 'Rule condition reads a sensor driven by the actuator it commands (simulator self-loop warning)', status: 'OPEN', sourceRef: REF('ruleWarnings') }));
        return { models: [], series, parameters: params, warnings };
    }
    function buildU5() {
        return { branches: [], jobs: [], metrics: [metric('scenarioCount', 'Scenarios', 0, 'branches', 'none', 'The simulator has no scenario store; no scenario branches exist for this vCPPS')] };
    }

    return async function readSimulationEvidence(x) {
        x = x || {};
        const actor = x.actor || {};
        const scope = x.scope || {};
        if (x.readOnly !== true || x.noProductionWrites !== true) fail('CP08_CONFIG', 'Read-only request required');
        const vcppsId = clean(scope.vcppsId);
        if (!FILTER.test(vcppsId) || scope.tenantId !== actor.tenantId || scope.vcppsId !== actor.vcppsId) fail('CP08_SCOPE', 'Evidence is outside verified tenant/vCPPS scope');
        const v = await load(vcppsId);
        if (v.missing) fail('CP08_NOT_MAPPED', 'Simulation not set up for this vCPPS: no simulator document (start the simulation brick on PLC Logic)');
        const p = v.payload;
        if (tenantOf(p) !== scope.tenantId || clean(p.vcppsId) !== vcppsId) fail('CP08_SCOPE', 'Evidence is outside verified tenant/vCPPS scope');
        const sku = skuOf(p);
        const areas = areaList(p, sku);
        if (!areas.length) fail('CP08_NOT_MAPPED', 'Simulation not set up for this vCPPS: no process areas configured (status ' + statusText(p) + ')');
        const observedAt = observedOf(v);
        const skuLabel = txt((areas[0] && (areas[0].skuDisplayName || areas[0].skuName)) || sku, 60);
        if (x.operation === 'manifest') {
            // The manifest only lists configured process areas. Without any simulator
            // write time it is stamped with the configuration timestamps, else the read time.
            const manifestAt = observedAt || isoOf(p.createdAt) || new Date(now()).toISOString();
            const used = new Set();
            return {
                scope: { tenantId: scope.tenantId, vcppsId },
                areas: areas.slice(0, 200).map((pa, i) => {
                    let id = areaIdOf(pa, i);
                    while (used.has(id)) id = (id + '_' + i).slice(0, 128);
                    used.add(id);
                    return { id, name: txt(txt(pa.name, 120) + ' · ' + skuLabel + ' · simulation, unapproved', 240) };
                }),
                observedAt: manifestAt,
                capabilities: { analysisU4: false, analysisU5: false },
            };
        }
        const view = x.view;
        if (!['u1', 'u2', 'u3', 'u4', 'u5'].includes(view)) fail('CP08_VIEW', 'Valid workbench required');
        const idx = areas.findIndex((pa, i) => areaIdOf(pa, i) === x.areaId);
        if (x.areaId !== undefined && idx < 0) fail('CP08_AREA', 'Process area is not part of this simulation');
        const pa = areas[idx < 0 ? 0 : idx];
        aidMap.set(pa, areaIdOf(pa, idx < 0 ? 0 : idx));
        if (!v.states || !observedAt) fail('CP08_NO_DATA', 'Simulation not started for this vCPPS (status ' + statusText(p) + '); no simulator state recorded yet');
        const a = areaState(v, pa, sku);
        if (!a.hasState) fail('CP08_NO_DATA', 'No simulator state recorded yet for process area ' + txt(pa.name, 80) + ' (status ' + statusText(p) + ')');
        const nowMs = now();
        const data = view === 'u1' ? buildU1(pa, a, sku, p) : view === 'u2' ? buildU2(pa, a) : view === 'u3' ? buildU3(pa, a, p, nowMs) : view === 'u4' ? buildU4(pa, a, p) : buildU5();
        return {
            scope: { tenantId: scope.tenantId, vcppsId },
            view,
            meta: {
                source: 'HOST_HISTORY',
                lifecycle: lifecycleOf(p.status),
                aasRevision: SIM_AAS_REVISION,
                configHash: configHash(p),
                commitId: SIM_COMMIT_ID,
                kernelVersion: SIM_KERNEL,
                epoch: 0,
                sequence: 0,
                observedAt,
                maxAgeMs: MAX_AGE_MS,
                commitVerified: false,
            },
            data: JSON.parse(JSON.stringify(data)), // drops undefined fields
            paging: null,
        };
    };
}

module.exports.createSimulationEvidenceReader = createSimulationEvidenceReader;
