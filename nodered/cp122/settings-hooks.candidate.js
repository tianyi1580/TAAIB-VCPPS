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
// Nothing is opened at startup. Lazily, on request only: the read-only
// simulation evidence reader (Mongo, first operator-panel request) and the
// read-only startup discovery (Mongo hello/listIndexes, Timescale READ ONLY,
// Keycloak/BaSyx public GET, signed calculator GET; only for a verified
// Startup Configuration admin).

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
            startupDiscovery: state.startupDiscovery === true,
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
    const ready = { hooksRegistered: false, operatorGateway: false, evidenceReaderMapped: false, evidenceReader: null, evidenceReaderError: null, startupAdmin: false, startupStore: false, startupDiscovery: false, reason: null };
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

        // Automatic read-only host discovery (createStartupDiscovery below): fills the CP01 checks
        // and candidate values from what the running host proves. Only for the verified admin actor;
        // TAAIB_STARTUP_DISCOVERY=off restores the empty probe (everything UNKNOWN).
        let discovery = null;
        if (adminActor && process.env.TAAIB_STARTUP_DISCOVERY !== 'off') {
            try { discovery = createStartupDiscovery({ settings, warn }); } catch (e) { warn('startup discovery not mapped: ' + String((e && e.message) || e).slice(0, 160)); }
        }
        ready.startupDiscovery = !!discovery;
        log('startup configuration: automatic read-only discovery ' + (discovery ? 'mapped' : 'NOT mapped'));

        settings.taaibWp08Foundation = {
            resolveActor: adminActor || resolveActor,
            resolveTarget: socketTarget,
            store: startupStore || unmappedStore,
            probe: discovery ? discovery.probe : async () => [],
            cp10ReadOnlyInspect: discovery ? discovery.inspect : notMapped('CP10_READ_ONLY_NOT_INSTALLED', 'CP10 host inspect is not mapped'),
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

// ---------------------------------------------------------------------------
// CP10 Startup Configuration: automatic, read-only host discovery.
//
// Docs: CP10_STARTUP_CONFIGURATION_AND_GATE_MATRIX.md, MAREK_CP10_INSTALL_CONFIG_TEST_ROLLBACK.md,
// CP09_STARTUP_DASHBOARD_CONFIGURATION_AND_GATE_MATRIX.md. The CP01 service calls probe() for a
// Keycloak-verified super_admin / tenant_admin only and accepts an item as VERIFIED only when it
// carries source TRUSTED_HOST_PROBE, the current configuration hash, the caller's tenant/vCPPS
// and is at most five minutes old. This probe therefore runs server-side on every dashboard read
// (results cached CACHE_MS) and only reports what the running host itself proves:
//   - Node-RED: version, flows.json SHA-256 / node count / the 8-output PLC subflow (read-only
//     parse, never written), foundation node count, the runtime readiness marker;
//   - palettes: every CP12.2 palette baked into the image (/opt/taaib-cp122-palettes) compared
//     file by file with the installed copy; group2 engine tree hash in the volume;
//   - UI: every /opt/taaib-cp122/ui/<view>/*.mjs compared with the deployed uibuilder copy;
//   - Mongo: hello/buildInfo/listIndexes only (topology: standalone vs replica set);
//   - Timescale: one read-only transaction (version, hypertable count);
//   - Keycloak: public OpenID discovery document + JWKS (issuer match, key count);
//   - Python calculator: /readyz, HMAC-signed /v1/capabilities and /v1/selftest with the
//     existing CALCULATOR_HMAC (never logged or returned);
//   - BaSyx: public GET /description on the host the flows already use;
//   - deploy-time host facts written by apply-host.sh into the root-owned
//     /data/cp122-host/host-facts.json (calculator wheel SHA-256 and worker counts, Spark
//     containers, git commit). Node-RED cannot write that directory.
// Nothing here writes Mongo, Timescale, AAS, flows, PLC or files. Anything that needs a person
// (independent reviewer, approvals, G0-G8, rollback rehearsal, live negative tests, signed
// acceptance) is reported BLOCKED with the reason; nothing is ever passed by assumption.
// Disable with TAAIB_STARTUP_DISCOVERY=off (the panel then shows UNKNOWN as before).
// ---------------------------------------------------------------------------
function createStartupDiscovery(opts) {
    opts = opts || {};
    const fs = opts.fs || require('node:fs');
    const path = require('node:path');
    const crypto = require('node:crypto');
    const env = opts.env || process.env;
    const settings = opts.settings || {};
    const nowMs = typeof opts.now === 'function' ? opts.now : Date.now;
    const warn = typeof opts.warn === 'function' ? opts.warn : () => {};
    const CACHE_MS = Number(opts.cacheMs) >= 0 ? Number(opts.cacheMs) : 30000;
    const STEP_MS = Number(opts.stepTimeoutMs) > 0 ? Number(opts.stepTimeoutMs) : 5000;
    const BUDGET_MS = 12000;
    const P = Object.assign({
        flows: '/data/flows.json',
        settingsJs: '/data/settings.js',
        hooksDir: __dirname,
        marker: path.join(__dirname, '.runtime-ready.json'),
        paletteSrc: '/opt/taaib-cp122-palettes',
        paletteInstalled: '/usr/src/node-red/node_modules',
        volumeModules: '/data/node_modules',
        uiSrc: '/opt/taaib-cp122/ui',
        uiLive: '/data/uibuilder',
        hostFacts: '/data/cp122-host/host-facts.json',
        nodeRedPkg: '/usr/src/node-red/node_modules/node-red/package.json',
    }, opts.paths || {});
    const APPROVERS = new Set(['super_admin', 'role:tenant_admin']);
    const HEX = /^[a-f0-9]{64}$/;
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    const txt = (v, max) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 160);
    const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
    const short = (h) => (typeof h === 'string' ? h.slice(0, 12) : 'n/a');
    function stable(v) {
        if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
        if (isObj(v)) return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
        return JSON.stringify(v === undefined ? null : v);
    }
    const errCode = (e) => txt((e && (e.code || e.message)) || 'ERROR', 60).replace(/[^\w.:\-]/g, '_');
    function withTimeout(promise, ms, code) {
        let t;
        return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error(code), { code })), ms); })])
            .finally(() => clearTimeout(t));
    }
    const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
    const fileSha = (p) => sha(fs.readFileSync(p));

    // ---- file-system facts (bounded) ----
    function listFiles(root, max) {
        const out = [];
        (function walk(rel) {
            if (out.length >= max) return;
            let ents = [];
            try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch (_) { return; }
            ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
            for (const e of ents) {
                if (out.length >= max) return;
                if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
                const r = rel ? rel + '/' + e.name : e.name;
                if (e.isDirectory()) walk(r); else if (e.isFile()) out.push(r);
            }
        })('');
        return out;
    }
    function treeSha(root, max) {
        const files = listFiles(root, max || 3000);
        if (!files.length) return null;
        return { files: files.length, sha256: sha(files.map((f) => f + ':' + fileSha(path.join(root, f))).join('\n')) };
    }
    function nodeRedFacts() {
        const out = { ok: false };
        try { out.version = txt(readJson(P.nodeRedPkg).version, 20); } catch (_) { out.version = null; }
        const buf = fs.readFileSync(P.flows);
        out.flowsSha256 = sha(buf);
        const flows = JSON.parse(buf.toString('utf8'));
        const nodes = Array.isArray(flows) ? flows : (isObj(flows) && Array.isArray(flows.flows) ? flows.flows : []);
        out.nodeCount = nodes.length;
        out.tabs = nodes.filter((n) => n && n.type === 'tab').length;
        const subflows = nodes.filter((n) => n && n.type === 'subflow');
        const eight = subflows.filter((s) => Array.isArray(s.out) && s.out.length === 8);
        out.eightOutputSubflows = eight.map((s) => ({ name: txt(s.name, 80), instances: nodes.filter((n) => n && n.type === 'subflow:' + s.id).length }));
        out.foundationNodes = nodes.filter((n) => n && n.type === 'taaib-wp08-foundation').length;
        out.cp122Nodes = nodes.filter((n) => n && typeof n.type === 'string' && /^taaib-(wp0[3-8]|cp09|cp10)/.test(n.type)).map((n) => n.type).sort();
        out.uibuilderUrls = nodes.filter((n) => n && n.type === 'uibuilder').map((n) => txt(n.url, 40)).filter(Boolean).sort();
        const hosts = new Map();
        for (const n of nodes) {
            if (!n || typeof n !== 'object') continue;
            const s = typeof n.url === 'string' ? n.url : typeof n.func === 'string' ? n.func : '';
            const re = /https?:\/\/([a-z0-9.-]+)(?::\d+)?\/(?:shells|submodels|lookup|description)/gi;
            let m; while ((m = re.exec(s))) hosts.set(m[1].toLowerCase(), (hosts.get(m[1].toLowerCase()) || 0) + 1);
        }
        out.basyxHosts = [...hosts.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]).slice(0, 3);
        try { out.settingsSha256 = fileSha(P.settingsJs); } catch (_) { out.settingsSha256 = null; }
        try { out.hooksSha256 = fileSha(path.join(P.hooksDir, 'settings-hooks.candidate.js')); } catch (_) { out.hooksSha256 = null; }
        try {
            const m = readJson(P.marker);
            out.marker = { ok: m.hooksRegistered === true && m.hooksSha256 === out.hooksSha256 && (!m.settingsSha256 || m.settingsSha256 === out.settingsSha256),
                startupAdmin: m.startupAdmin === true, startupStore: m.startupStore === true, operatorGateway: m.operatorGateway === true,
                evidenceReader: txt(m.evidenceReader, 40) || null, writtenAt: txt(m.writtenAt, 40) };
        } catch (_) { out.marker = { ok: false }; }
        out.ok = true;
        return out;
    }
    function paletteFacts() {
        const out = { checked: [], allMatch: false };
        let dirs = [];
        try { dirs = fs.readdirSync(P.paletteSrc, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch (_) { dirs = []; }
        for (const d of dirs.slice(0, 20)) {
            const src = path.join(P.paletteSrc, d);
            let pkg;
            try { pkg = readJson(path.join(src, 'package.json')); } catch (_) { continue; }
            const name = txt(pkg.name, 80);
            if (!/^node-red-contrib-taaib-[a-z0-9-]+$/.test(name)) continue;
            const inst = path.join(P.paletteInstalled, name);
            if (!fs.existsSync(inst)) continue; // e.g. addendum2-import lives in the volume, group2-promotion is not installed
            const files = listFiles(src, 2000);
            let mismatch = 0;
            for (const f of files) {
                if (f === 'package.json') continue; // npm may normalise package.json on install
                try { if (fileSha(path.join(src, f)) !== fileSha(path.join(inst, f))) mismatch++; } catch (_) { mismatch++; }
            }
            out.checked.push({ name, version: txt(pkg.version, 20), files: files.length, mismatch });
        }
        out.allMatch = out.checked.length > 0 && out.checked.every((x) => x.mismatch === 0);
        out.sourceSha256 = out.checked.length ? sha(stable(out.checked)) : null;
        const g2 = path.join(P.volumeModules, 'node-red-contrib-taaib-group2-engine');
        try { out.group2 = Object.assign({ version: txt(readJson(path.join(g2, 'package.json')).version, 20) }, treeSha(g2, 4000)); } catch (_) { out.group2 = null; }
        try { out.addendum = { version: txt(readJson(path.join(P.volumeModules, 'node-red-contrib-taaib-addendum2-import', 'package.json')).version, 20) }; } catch (_) { out.addendum = null; }
        return out;
    }
    function uiFacts() {
        const out = { pairs: [], allMatch: false };
        for (const view of ['plc-logic', 'dashboard']) {
            let files = [];
            try { files = fs.readdirSync(path.join(P.uiSrc, view)).filter((f) => /\.mjs$/.test(f)).sort(); } catch (_) { files = []; }
            for (const f of files.slice(0, 30)) {
                let match = false;
                try { match = fileSha(path.join(P.uiSrc, view, f)) === fileSha(path.join(P.uiLive, view, 'src', f)); } catch (_) { match = false; }
                out.pairs.push({ view, file: f, match });
            }
        }
        out.allMatch = out.pairs.length > 0 && out.pairs.every((x) => x.match);
        out.workbenchViews = ['plc-logic', 'dashboard'].filter((v) => out.pairs.some((x) => x.view === v && x.file === 'nextgen-operator-workbenches.mjs' && x.match));
        try {
            out.sha256 = sha(out.pairs.map((x) => x.view + '/' + x.file + ':' + fileSha(path.join(P.uiSrc, x.view, x.file))).join('\n'));
        } catch (_) { out.sha256 = null; }
        return out;
    }
    function hostFacts() {
        let st;
        try { st = fs.statSync(P.hostFacts); } catch (_) { return { present: false }; }
        const f = readJson(P.hostFacts);
        if (!isObj(f) || f.schema !== 'taaib.cp122.host-facts.v1' || !isObj(f.facts)) return { present: false, invalid: true };
        const ok = sha(stable(f.facts)) === f.factsSha256;
        const c = isObj(f.facts.calculator) ? f.facts.calculator : {};
        const int = (v) => (/^[0-9]{1,5}$/.test(String(v)) ? Number(v) : null);
        return {
            present: true, intact: ok, rootOwned: st.uid === 0 && (st.mode & 0o022) === 0,
            collectedAt: txt(f.collectedAt, 40), commitSha: /^[a-f0-9]{40}$/.test(String(f.facts.commitSha)) ? f.facts.commitSha : null,
            calculator: {
                running: c.running === 'true', health: txt(c.health, 20), image: txt(c.image, 80),
                wheelSha256: HEX.test(String(c.wheelSha256)) ? c.wheelSha256 : null, wheelName: txt(c.wheelName, 80),
                interactiveWorkers: int(c.interactiveWorkers), backgroundWorkers: int(c.backgroundWorkers), interactiveQueue: int(c.interactiveQueue),
                sparkEnabled: txt(c.sparkEnabled, 10),
            },
            sparkContainers: Array.isArray(f.facts.sparkContainers) ? f.facts.sparkContainers.map((x) => txt(x, 60)).slice(0, 10) : [],
        };
    }

    // ---- network facts (all bounded, read-only) ----
    const httpGet = opts.httpGet || function httpGet(url, ms) {
        return new Promise((resolve, reject) => {
            let u;
            try { u = new URL(url); } catch (_) { return reject(Object.assign(new Error('BAD_URL'), { code: 'BAD_URL' })); }
            const lib = u.protocol === 'https:' ? require('node:https') : require('node:http');
            const req = lib.request(u, { method: 'GET', headers: { accept: 'application/json', 'user-agent': 'taaib-cp10-discovery' } }, (res) => {
                let body = '';
                res.setEncoding('utf8');
                res.on('data', (c) => { body += c; if (body.length > 256 * 1024) req.destroy(Object.assign(new Error('TOO_LARGE'), { code: 'TOO_LARGE' })); });
                res.on('end', () => { let json = null; try { json = JSON.parse(body); } catch (_) { json = null; } resolve({ status: res.statusCode, json }); });
            });
            req.setTimeout(ms || 3000, () => req.destroy(Object.assign(new Error('TIMEOUT'), { code: 'TIMEOUT' })));
            req.on('error', reject);
            req.end();
        });
    };
    async function keycloakFacts() {
        const issuer = (env.KEYCLOAK_ISSUER_URL || 'https://keycloak.tiemac.com/realms/TAAIBRealm').replace(/\/+$/, '');
        const jwksUrl = env.TAAIB_JWKS_URL || issuer + '/protocol/openid-connect/certs';
        const out = { issuer, identityMode: txt(env.TAAIB_IDENTITY_MODE || 'keycloak-prefer', 30), azp: txt(env.TAAIB_JWT_AZP, 120).split(',').map((x) => x.trim()).filter(Boolean),
            superRole: txt(env.TAAIB_SUPER_ROLE || 'platform_super_admin', 60) };
        const d = await httpGet(issuer + '/.well-known/openid-configuration', 3000);
        out.discoveryStatus = d.status;
        out.issuerMatch = !!(d.json && d.json.issuer === issuer);
        const j = await httpGet(jwksUrl, 3000);
        const keys = j.json && Array.isArray(j.json.keys) ? j.json.keys : [];
        out.jwksKeys = keys.filter((k) => k && k.use !== 'enc').length;
        out.algs = [...new Set(keys.map((k) => txt(k && k.alg, 10)).filter(Boolean))].sort();
        out.ok = d.status === 200 && out.issuerMatch && out.jwksKeys > 0;
        return out;
    }
    let calcClient = null;
    function calculator() {
        if (opts.calculator) return opts.calculator;
        if (!calcClient) {
            const { createHostCalculatorClient } = require(path.join(P.hooksDir, 'calculator-client.js'));
            calcClient = createHostCalculatorClient({ timeoutMs: 4000 });
        }
        return calcClient;
    }
    async function calculatorFacts(scope) {
        const out = { ready: false, capabilitiesOk: false, selftestOk: false };
        const base = (env.TAAIB_CALC_URL || 'http://taaib-calculator:8788/').replace(/\/?$/, '/');
        try { out.alias = new URL(base).host; } catch (_) { out.alias = null; }
        try { const r = await httpGet(base + 'readyz', 3000); out.ready = r.status === 200 && r.json && r.json.status === 'READY'; out.readyStatus = r.status; }
        catch (e) { out.readyError = errCode(e); }
        try {
            const c = await calculator().capabilities(scope);
            out.capabilitiesOk = isObj(c);
            out.kernelVersion = txt(c.latestKernelVersion || c.kernelVersion, 20);
            out.executionMode = txt(c.executionMode, 30);
            out.authority = isObj(c.authority) ? { scheduler: txt(c.authority.scheduler, 20), productionWriter: txt(c.authority.productionWriter, 20), physicalIO: txt(c.authority.physicalIO, 20) } : null;
            out.limits = isObj(c.limits) ? { maxInteractiveSeconds: Number(c.limits.maxInteractiveSeconds) || null, backgroundWorkers: Number(c.limits.backgroundWorkers) || null } : null;
            out.spark = isObj(c.spark) ? { status: txt(c.spark.status, 30), required: c.spark.required === true, newSparkContainer: c.spark.newSparkContainer === true } : null;
        } catch (e) { out.capabilitiesError = errCode(e); }
        try {
            const s = await calculator().selftest(scope);
            // taaib_calculator/selftest.py: {status:'SELF_TEST_PASSED', productionWrites:0, kernelVersion, ...}
            out.selftestOk = isObj(s) && s.status === 'SELF_TEST_PASSED' && s.productionWrites === 0;
            out.selftestStatus = txt(isObj(s) ? s.status : '', 30);
        } catch (e) { out.selftestError = errCode(e); }
        return out;
    }
    let mongoP = null;
    function loadMongo() {
        const pref = ['/usr/src/node-red/node_modules/node-red-contrib-mongodb4', '/data/node_modules/node-red-contrib-mongodb4', '/usr/src/node-red', '/data'];
        for (const d of pref) { try { return require(require.resolve('mongodb', { paths: [d] })); } catch (_) { /* next */ } }
        throw Object.assign(new Error('mongodb driver not found'), { code: 'DEPENDENCY_MISSING' });
    }
    function mongoAdmin() {
        if (opts.mongo) return Promise.resolve(opts.mongo);
        const uri = env.TAAIB_CP122_EVIDENCE_MONGO_URI || env.TAAIB_MONGO_URI || '';
        if (!uri) return Promise.reject(Object.assign(new Error('MONGO_NOT_CONFIGURED'), { code: 'MONGO_NOT_CONFIGURED' }));
        if (!mongoP) {
            mongoP = (async () => {
                const { MongoClient } = loadMongo();
                const client = new MongoClient(uri, { maxPoolSize: 1, serverSelectionTimeoutMS: 4000, appName: 'taaib-cp10-discovery-ro' });
                await client.connect();
                const db = client.db(env.TAAIB_MONGO_DB || 'vcpps');
                // The only operations available here: two admin read commands and listIndexes.
                return Object.freeze({
                    hello: () => db.admin().command({ hello: 1 }),
                    buildInfo: () => db.admin().command({ buildInfo: 1 }),
                    listIndexes: (name) => db.collection(name).listIndexes().toArray().catch((e) => (e && (e.code === 26 || e.codeName === 'NamespaceNotFound') ? [] : Promise.reject(e))),
                });
            })();
            mongoP.catch(() => { mongoP = null; });
        }
        return mongoP;
    }
    async function mongoFacts() {
        const m = await mongoAdmin();
        const h = await m.hello();
        const out = { ok: true };
        out.topology = h.msg === 'isdbgrid' ? 'sharded' : h.setName ? 'replicaSet' : 'standalone';
        out.setName = h.setName ? txt(h.setName, 40) : null;
        try { out.version = txt((await m.buildInfo()).version, 20); } catch (_) { out.version = null; }
        const auditCol = env.TAAIB_AUDIT_COLLECTION || 'taaib_audit_log';
        const startupCol = env.TAAIB_STARTUP_CANDIDATES_COLLECTION || 'taaib_startup_candidates';
        const ai = await m.listIndexes(auditCol);
        out.auditIndexed = ai.some((i) => i && isObj(i.key) && i.key.tenantId === 1 && i.key.vcppsId === 1);
        const ttl = ai.find((i) => i && Number.isFinite(i.expireAfterSeconds));
        out.auditRetentionDays = ttl ? Math.round(ttl.expireAfterSeconds / 86400) : null;
        out.startupCollection = startupCol;
        out.vcppsCollection = env.TAAIB_VCPPS_COLLECTION || 'vcpps';
        out.transactions = out.topology !== 'standalone';
        return out;
    }
    let pgPool = null;
    async function timescaleFacts() {
        if (opts.timescale) return opts.timescale();
        if (!env.TIMESCALE_HOST || !env.TIMESCALE_PASSWORD) return { ok: false, configured: false };
        if (!pgPool) {
            let pg = null;
            for (const d of ['/usr/src/node-red/node_modules/node-red-contrib-postgresql', '/usr/src/node-red', '/data']) { try { pg = require(require.resolve('pg', { paths: [d] })); break; } catch (_) { /* next */ } }
            if (!pg) return { ok: false, configured: true, error: 'DEPENDENCY_MISSING' };
            pgPool = new pg.Pool({ host: env.TIMESCALE_HOST, port: Number(env.TIMESCALE_PORT) || 5432, user: env.TIMESCALE_USER, password: env.TIMESCALE_PASSWORD,
                database: env.TIMESCALE_DB, max: 1, idleTimeoutMillis: 10000, connectionTimeoutMillis: 3000, statement_timeout: 3000,
                options: '-c default_transaction_read_only=on', application_name: 'taaib-cp10-discovery-ro' });
            pgPool.on('error', () => {});
        }
        const c = await pgPool.connect();
        try {
            await c.query('BEGIN READ ONLY');
            const v = await c.query("SELECT extversion FROM pg_extension WHERE extname = 'timescaledb'");
            let hyper = null;
            try { hyper = Number((await c.query('SELECT count(*)::int AS n FROM timescaledb_information.hypertables')).rows[0].n); } catch (_) { hyper = null; }
            await c.query('ROLLBACK');
            return { ok: true, configured: true, version: v.rows[0] ? txt(v.rows[0].extversion, 20) : null, hypertables: hyper, readOnly: true };
        } finally { c.release(); }
    }
    async function basyxFacts(hosts) {
        const host = (env.TAAIB_BASYX_HOST || hosts[0] || '').toLowerCase();
        if (!/^[a-z0-9.-]{3,100}$/.test(host)) return { host: null, reachable: false };
        const r = await httpGet('https://' + host + '/description', 3000);
        const profiles = r.json && Array.isArray(r.json.profiles) ? r.json.profiles.map((p) => txt(String(p).split('/').slice(-2).join('/'), 60)).slice(0, 8) : [];
        return { host, reachable: r.status > 0 && r.status < 500, httpStatus: r.status, profiles };
    }

    // ---- collect (cached) ----
    let cache = null, inflight = null;
    async function step(name, fn) {
        const t0 = nowMs();
        try { const v = await withTimeout(Promise.resolve().then(fn), STEP_MS, name.toUpperCase() + '_TIMEOUT'); return Object.assign({ ms: nowMs() - t0 }, v); }
        catch (e) { return { ok: false, error: errCode(e), ms: nowMs() - t0 }; }
    }
    async function collect(scope) {
        if (cache && nowMs() - cache.at < CACHE_MS) return cache.facts;
        if (inflight) return inflight;
        inflight = (async () => {
            const t0 = nowMs();
            const nodeRed = await step('nodered', nodeRedFacts);
            const [palettes, ui, host, keycloak, calc, mongo, timescale, basyx] = await Promise.all([
                step('palettes', paletteFacts), step('ui', uiFacts), step('hostfacts', hostFacts), step('keycloak', keycloakFacts),
                step('calculator', () => calculatorFacts(scope)), step('mongo', mongoFacts), step('timescale', timescaleFacts),
                step('basyx', () => basyxFacts(nodeRed.basyxHosts || [])),
            ]);
            const facts = { observedAt: new Date(nowMs()).toISOString(), durationMs: nowMs() - t0, nodeRed, palettes, ui, host, keycloak, calc, mongo, timescale, basyx };
            cache = { at: nowMs(), facts };
            return facts;
        })().finally(() => { inflight = null; });
        return inflight;
    }

    // ---- evaluation: one entry per CP01 requirement / carry-forward id ----
    const HUMAN = new Set(['CFG-03', 'CFG-12', 'CFG-15', 'CFG-17', 'CFG-19', 'CFG-20', 'CF-02', 'CF-03', 'CF-05', 'CF-06', 'CF-07', 'CF-08', 'CF-09', 'CF-12']);
    function evaluate(f, ctx) {
        const r = [];
        const V = (id, ok, okReason, noReason, notStatus) => r.push({ id, status: ok ? 'VERIFIED' : (notStatus || 'BLOCKED'), reason: ok ? okReason : noReason });
        const B = (id, reason, status) => r.push({ id, status: status || 'BLOCKED', reason });
        const nr = f.nodeRed || {}, pal = f.palettes || {}, ui = f.ui || {}, host = f.host || {}, kc = f.keycloak || {}, calc = f.calc || {}, mg = f.mongo || {}, ts = f.timescale || {}, bx = f.basyx || {};
        const hc = host.calculator || {};
        const cand = isObj(ctx.candidate) ? ctx.candidate : {};
        const eight = (nr.eightOutputSubflows || [])[0];
        const steps = ['nodeRed', 'palettes', 'ui', 'host', 'keycloak', 'calc', 'mongo', 'timescale', 'basyx'];
        const failed = steps.filter((k) => f[k] && f[k].ok === false && f[k].error);
        // 01 Overview
        V('CFG-01', f.durationMs <= BUDGET_MS, `Server-side discovery for a Keycloak-verified ${ctx.actor && ctx.actor.role} in ${f.durationMs} ms (${steps.length} bounded read-only probes${failed.length ? '; unavailable: ' + failed.join(', ') : ''})`,
            `Discovery exceeded its ${BUDGET_MS} ms budget (${f.durationMs} ms)`);
        B('CFG-14', `Probe cost bounded (${f.durationMs} ms, ${STEP_MS} ms per probe, cached ${CACHE_MS / 1000} s); large-plant chunk size and /plc-logic load time are not benchmarked yet (CF-09)`, 'NEEDS_MAPPING');
        const auth = calc.authority || {};
        V('CFG-16', nr.foundationNodes === 1 && auth.scheduler === 'NODE_RED' && auth.productionWriter === 'NONE' && auth.physicalIO === 'NONE' && !(calc.spark && calc.spark.newSparkContainer),
            `One startup gateway node in flows; calculator reports scheduler=NODE_RED, productionWriter=NONE, physicalIO=NONE; no new Spark container`,
            `Could not prove single authority (foundation nodes=${nr.foundationNodes ?? 'n/a'}, calculator authority=${auth.productionWriter || calc.capabilitiesError || 'n/a'})`);
        // 02 Host
        const pinned = HEX.test(String(cand.expectedFlowSha256 || '')) ? cand.expectedFlowSha256 : null;
        if (!eight) B('CFG-02', 'No subflow with the eight original output positions found in the running flows');
        else if (!pinned) B('CFG-02', `Found "${eight.name}" with 8 outputs (${eight.instances} instance(s)); running flows fingerprint ${short(nr.flowsSha256)} discovered — approve it once with "Accept discovered values" to pin the baseline`, 'NEEDS_MAPPING');
        else V('CFG-02', pinned === nr.flowsSha256 && pal.allMatch,
            `"${eight.name}" keeps 8 outputs; running flows = approved fingerprint ${short(pinned)}; ${pal.checked.length} CP12.2 palettes match the image source`,
            pinned !== nr.flowsSha256 ? `Flows changed since the approved fingerprint (${short(pinned)} → ${short(nr.flowsSha256)}): review, then accept the new fingerprint` : 'Installed palettes differ from the image source', pinned !== nr.flowsSha256 ? 'NEEDS_MAPPING' : 'BLOCKED');
        B('CFG-17', 'The single existing production writer / run-owner node must be named and approved by a person (CF-12); not inferable from flows');
        B('CFG-18', 'Group 2 typed multi-input/output and group capacity are not activated or tested on this host (Group 2 stays OFF)');
        V('CF-01', pal.allMatch && nr.marker && nr.marker.ok,
            `Captured: ${pal.checked.map((x) => x.name.replace('node-red-contrib-taaib-', '') + '@' + x.version).join(', ')} identical to image source; hooks ${short(nr.hooksSha256)} / settings ${short(nr.settingsSha256)} loaded by the running process; Node-RED ${nr.version || 'n/a'}${pal.group2 ? '; group2-engine ' + pal.group2.version + ' tree ' + short(pal.group2.sha256) : ''}`,
            `Palette or runtime hash mismatch (palettes match=${!!pal.allMatch}, runtime marker=${!!(nr.marker && nr.marker.ok)})`);
        B('CF-02', 'Function-node exports vs. source parity needs a reviewed source manifest (person)');
        B('CF-12', 'Upstream one-writer node seam must be located and approved by a person');
        // 03 AAS
        B('CFG-03', `BaSyx ${bx.host || 'not found'}${bx.reachable ? ' reachable (HTTP ' + bx.httpStatus + ')' : ' not reachable'}; structural edit + rebind must be run on a non-live fixture (HOST-10-04, person)`);
        B('CF-06', 'Non-live BaSyx structural correction / save-as-new test not run (person)');
        // 04 Data
        const mongoTxt = mg.ok ? `Mongo ${mg.version || ''} ${mg.topology}${mg.setName ? ' (' + mg.setName + ')' : ''}` : `Mongo not reachable (${mg.error || 'n/a'})`;
        const tsTxt = ts.ok ? `Timescale ${ts.version || '?'} read-only OK, ${ts.hypertables ?? '?'} hypertables` : `Timescale ${ts.configured === false ? 'not configured in Node-RED' : 'not reachable (' + (ts.error || 'n/a') + ')'}`;
        if (mg.ok && mg.topology === 'standalone') B('CFG-04', `${mongoTxt}: no transactions → ADVANCED_HYBRID = STOP; staging / Python-only = CONDITIONAL GO. ${tsTxt}`);
        else B('CFG-04', `${mongoTxt}; ${tsTxt}; existing writer/collection authority still needs approval`, 'NEEDS_MAPPING');
        B('CFG-22', mg.ok && mg.topology === 'standalone' ? 'Atomic ledger + outbox impossible on standalone Mongo (needs replica set)' : 'Atomic ledger/outbox transaction proof not run');
        B('CF-10', 'Draft createdAt and causal-journal retention not validated on the live host');
        // 05 Security
        V('CFG-05', kc.ok && nr.marker && nr.marker.startupAdmin && ctx.actor && ctx.actor.verified === true,
            `This request: Keycloak token verified against ${kc.jwksKeys} JWKS key(s) (${(kc.algs || []).join('/')}), issuer ${kc.issuer} matches discovery; role ${ctx.actor && ctx.actor.role}; tenant/vCPPS scope enforced server-side`,
            `Keycloak discovery/JWKS not confirmed (status ${kc.discoveryStatus ?? kc.error ?? 'n/a'}, issuer match ${!!kc.issuerMatch}, keys ${kc.jwksKeys ?? 0})`);
        B('CFG-15', 'Live negative tests (expired token with open tab, cross-tenant, forged identity, JWKS outage, viewer mutation) must be run and recorded (HOST-10-05, person)');
        B('CF-05', 'N9 session-expiry / JWKS-retry / role negatives not yet executed live (person)');
        // 06 Python
        const workersOk = hc.interactiveWorkers && hc.backgroundWorkers && (!calc.limits || !calc.limits.backgroundWorkers || calc.limits.backgroundWorkers === hc.backgroundWorkers);
        const calcMissing = [!calc.ready && 'readyz', !calc.capabilitiesOk && 'signed capabilities (' + (calc.capabilitiesError || '?') + ')', !calc.selftestOk && 'kernel selftest (' + (calc.selftestError || calc.selftestStatus || '?') + ')',
            !(host.present && host.intact && (host.rootOwned || opts.requireRootOwnedFacts === false)) && 'deploy host facts' + (host.present && !host.rootOwned ? ' (not root-owned)' : ''), !hc.wheelSha256 && 'wheel SHA-256', !workersOk && 'worker counts'].filter(Boolean);
        V('CFG-06', calcMissing.length === 0 && auth.productionWriter === 'NONE',
            `${calc.alias}: ready, HMAC-signed capabilities + kernel selftest passed (kernel ${calc.kernelVersion}); wheel ${short(hc.wheelSha256)}; ${hc.interactiveWorkers} interactive / ${hc.backgroundWorkers} background workers; no production writer`,
            'Not proven: ' + calcMissing.join(', '));
        // 07 Spark (optional)
        const sparkOff = calc.spark && calc.spark.status === 'OPTIONAL_DISABLED' && calc.spark.required === false;
        if (sparkOff) B('CFG-07', `Spark optional and OFF (Python-only mode, calculator reports OPTIONAL_DISABLED)${(host.sparkContainers || []).length ? '; existing ' + host.sparkContainers.join(', ') + ' not used' : ''}`, 'OPTIONAL_DISABLED');
        else B('CFG-07', calc.spark ? `Spark status ${calc.spark.status}: requires separate parity qualification` : 'Spark status unknown (calculator capabilities unavailable)', calc.spark ? 'NEEDS_MAPPING' : 'UNKNOWN');
        // 08 Importer / UI
        B('CFG-08', pal.addendum ? `Addendum 2 importer ${pal.addendum.version} installed; full 16-sheet previews are not recorded as host evidence yet and rule promotion is pending (HOST-10-06)` : 'Addendum 2 importer not found in /data/node_modules', pal.addendum ? 'NEEDS_MAPPING' : 'BLOCKED');
        V('CFG-09', ui.allMatch && (ui.workbenchViews || []).length === 2 && nr.marker && nr.marker.operatorGateway,
            `${ui.pairs.length} deployed UI modules identical to the image build (${short(ui.sha256)}) on /plc-logic and /dashboard; operator gateway registered; evidence: ${nr.marker && nr.marker.evidenceReader || 'not mapped'}`,
            `UI or gateway not proven (UI match ${!!ui.allMatch}, gateway ${!!(nr.marker && nr.marker.operatorGateway)})`);
        B('CFG-21', 'No committed production run exists (panels show SIMULATION · UNAPPROVED data); post-commit evidence impossible yet');
        B('CF-03', 'No engineer-approved typed rule mappings yet (rule review)');
        B('CF-04', 'Four-workbook 16-sheet suites not recorded as host evidence', 'NEEDS_MAPPING');
        B('CF-11', 'Post-commit Group 2 workspace not browser-accepted on a committed run');
        // 09 Validation
        V('CFG-10', nr.marker && nr.marker.startupStore && mg.ok && mg.startupCollection !== mg.vcppsCollection,
            `Candidates live only in ${mg.startupCollection} (revision CAS + audit); active configuration is not managed here; activation is disabled in CP01`,
            'Candidate store not mapped or Mongo unreachable');
        V('CFG-11', !!nr.ok, 'This run used only read-only operations (file hashes, Mongo hello/listIndexes, Timescale READ ONLY transaction, HTTP GET, signed calculator GET); every open item lists its remediation', 'Host discovery could not read the running Node-RED configuration');
        B('CFG-12', 'Activation and rollback need an independent reviewer, signed G0–G8 and a verified backup (person)');
        B('CFG-19', '40 edge-case regression on this host not executed (person, CP11)');
        B('CFG-20', 'Mode freeze and rollback rehearsal not executed (person)');
        B('CF-07', 'G0–G8 and eight-consumer live parity not executed (person)');
        B('CF-08', 'Cross-collection CAS/outbox atomicity and restore not established (needs replica set + test)');
        B('CF-09', '/plc-logic p50/p95/p99 and collector overhead not benchmarked (person)');
        // 10 Audit
        V('CFG-13', mg.ok && mg.auditIndexed, `Audit log indexed by tenant/vCPPS/time${mg.auditRetentionDays ? ', TTL ' + mg.auditRetentionDays + ' days' : ''}; sanitized export available (button below)`,
            mg.ok ? 'Audit log index (tenantId, vcppsId, at) not found' : 'Mongo not reachable');
        return r;
    }
    function discoveredValues(f) {
        const d = {};
        const nr = f.nodeRed || {}, pal = f.palettes || {}, ui = f.ui || {}, host = f.host || {}, kc = f.keycloak || {}, calc = f.calc || {}, mg = f.mongo || {}, bx = f.basyx || {};
        const hc = host.calculator || {};
        const set = (k, v, src) => { if (v !== null && v !== undefined && v !== '') d[k] = { value: String(v), source: src }; };
        set('nodeRedEndpoint', 'nodered:' + (Number(settings.uiPort) || 1880), 'Node-RED settings (uiPort)');
        if (HEX.test(String(nr.flowsSha256))) set('expectedFlowSha256', nr.flowsSha256, 'SHA-256 of the running /data/flows.json');
        if (pal.group2 && HEX.test(String(pal.group2.sha256))) set('group2PaletteSha256', pal.group2.sha256, 'tree hash of installed group2-engine ' + pal.group2.version);
        if (bx.host) set('aasServiceAlias', bx.host, 'BaSyx host used by the running flows');
        if (kc.issuer) set('keycloakIssuerAlias', kc.issuer, 'Node-RED identity configuration');
        if (kc.azp && kc.azp[0]) set('keycloakClientAlias', kc.azp[0], 'TAAIB_JWT_AZP');
        if (calc.alias) set('pythonCalculatorAlias', calc.alias, 'calculator client endpoint');
        if (hc.wheelSha256) set('pythonKernelSha256', hc.wheelSha256, 'deploy host facts: ' + (hc.wheelName || 'wheel'));
        if (hc.interactiveWorkers) set('pythonInteractiveWorkers', hc.interactiveWorkers, 'calculator container env (deploy host facts)');
        if (hc.backgroundWorkers) set('pythonBackgroundWorkers', hc.backgroundWorkers, 'calculator container env (deploy host facts)');
        if (calc.spark && calc.spark.status === 'OPTIONAL_DISABLED') set('sparkMode', 'OFF', 'calculator /v1/capabilities');
        if (pal.addendum) set('importerProfile', 'addendum2-import:' + pal.addendum.version, 'installed importer package');
        if (ui.sha256) set('operatorUiEvidenceAlias', 'cp122-ui:' + ui.sha256.slice(0, 16), 'hash of deployed UI modules');
        if (mg.auditRetentionDays) set('auditRetentionDays', mg.auditRetentionDays, 'TTL index on the audit log');
        if (host.commitSha) set('hostSourceInventoryAlias', 'git:' + host.commitSha.slice(0, 12), 'deploy host facts (CI commit)');
        return d;
    }
    function factLines(f) {
        const nr = f.nodeRed || {}, pal = f.palettes || {}, ui = f.ui || {}, host = f.host || {}, kc = f.keycloak || {}, calc = f.calc || {}, mg = f.mongo || {}, ts = f.timescale || {}, bx = f.basyx || {};
        const L = [];
        const add = (domain, label, value, ok) => L.push({ domain, label, value: txt(value, 200), status: ok === true ? 'VERIFIED' : ok === false ? 'BLOCKED' : 'INFO' });
        add('host', 'Node-RED', nr.ok ? `${nr.version || '?'} · ${nr.nodeCount} nodes / ${nr.tabs} tabs · flows ${short(nr.flowsSha256)}` : 'unavailable: ' + nr.error, nr.ok);
        add('host', '8-output PLC subflow', (nr.eightOutputSubflows || []).map((s) => `${s.name} ×${s.instances}`).join(', ') || 'not found', (nr.eightOutputSubflows || []).length > 0);
        add('host', 'CP12.2 palettes', (pal.checked || []).map((x) => `${x.name.replace('node-red-contrib-taaib-', '')}@${x.version}${x.mismatch ? ' (' + x.mismatch + ' differ)' : ''}`).join(', ') || pal.error || 'none', !!pal.allMatch);
        add('host', 'Runtime hooks', nr.marker && nr.marker.ok ? `loaded ${nr.marker.writtenAt} · admin ${nr.marker.startupAdmin ? 'mapped' : 'NOT mapped'} · store ${nr.marker.startupStore ? 'mapped' : 'NOT mapped'}` : 'readiness marker not confirmed', !!(nr.marker && nr.marker.ok));
        add('aas', 'BaSyx', bx.host ? `${bx.host} · HTTP ${bx.httpStatus ?? bx.error}${(bx.profiles || []).length ? ' · ' + bx.profiles.join(', ') : ''}` : 'no BaSyx host found in flows', !!bx.reachable);
        add('data', 'MongoDB', mg.ok ? `${mg.version || ''} · ${mg.topology}${mg.transactions ? '' : ' (no transactions)'}` : 'unavailable: ' + mg.error, mg.ok ? mg.topology !== 'standalone' : false);
        add('data', 'TimescaleDB', ts.ok ? `${ts.version || '?'} · ${ts.hypertables ?? '?'} hypertables · read-only` : ts.configured === false ? 'not configured in Node-RED' : 'unavailable: ' + (ts.error || '?'), !!ts.ok);
        add('security', 'Keycloak', kc.issuer ? `${kc.issuer} · ${kc.jwksKeys ?? 0} signing key(s) · mode ${kc.identityMode} · client ${(kc.azp || []).join(',') || '-'}` : 'unavailable: ' + kc.error, !!kc.ok);
        add('python', 'Calculator', `${calc.alias || '?'} · ready ${!!calc.ready} · signed capabilities ${calc.capabilitiesOk ? 'OK' : calc.capabilitiesError || 'n/a'} · selftest ${calc.selftestOk ? 'PASS' : calc.selftestError || calc.selftestStatus || 'n/a'} · kernel ${calc.kernelVersion || '?'}`, !!(calc.ready && calc.capabilitiesOk && calc.selftestOk));
        add('python', 'Deploy host facts', host.present ? `${host.collectedAt} · commit ${short(host.commitSha)} · ${host.intact ? 'intact' : 'HASH MISMATCH'}${host.rootOwned ? ' · root-owned' : ' · NOT root-owned'}` : 'missing (written by apply-host.sh on the next deploy)', !!(host.present && host.intact));
        add('spark', 'Spark', calc.spark ? `${calc.spark.status}${(host.sparkContainers || []).length ? ' · existing: ' + host.sparkContainers.join(', ') : ''}` : 'unknown', undefined);
        add('importer', 'Deployed UI', `${(ui.pairs || []).filter((x) => x.match).length}/${(ui.pairs || []).length} modules identical to build · ${short(ui.sha256)}`, !!ui.allMatch);
        add('importer', 'Addendum importer', pal.addendum ? pal.addendum.version : 'not installed', !!pal.addendum);
        add('audit', 'Audit log', mg.ok ? `indexed ${!!mg.auditIndexed}${mg.auditRetentionDays ? ' · TTL ' + mg.auditRetentionDays + ' d' : ' · no TTL (kept)'}` : 'unavailable', !!(mg.ok && mg.auditIndexed));
        add('overview', 'Discovery', `${f.observedAt} · ${f.durationMs} ms`, f.durationMs <= BUDGET_MS);
        return L;
    }
    async function probe(ctx) {
        ctx = ctx || {};
        const scope = ctx.scope || {};
        const f = await collect({ tenantId: scope.tenantId, vcppsId: scope.vcppsId });
        const observations = evaluate(f, ctx).map((x) => Object.assign(x, {
            source: 'TRUSTED_HOST_PROBE', configHash: ctx.configurationHash, tenantId: scope.tenantId, vcppsId: scope.vcppsId, observedAt: f.observedAt,
        }));
        return { observations, discovered: discoveredValues(f), facts: factLines(f), humanOnly: [...HUMAN], durationMs: f.durationMs, observedAt: f.observedAt };
    }

    // ---- CP10 host reconciliation (HOST-10-01..08), read-only ----
    // Per CP10 gate matrix a gate passes only with fresh, HMAC-signed, host-bound proof AND an
    // independent reviewer approval. The facts below are collected automatically; the bundle is
    // signed with TAAIB_CP10_PROOF_HMAC_KEY when that backend-only key (>= 32 bytes) exists. No
    // reviewer approval store exists yet, so every gate stays BLOCKED with what is missing.
    async function inspect(x) {
        const actor = x && x.actor;
        if (!actor || actor.verified !== true || !APPROVERS.has(actor.role)) throw Object.assign(new Error('Verified platform/tenant administrator required'), { code: 'FORBIDDEN' });
        const scope = { tenantId: actor.tenantId, vcppsId: actor.vcppsId };
        const f = await collect(scope);
        const nr = f.nodeRed || {}, pal = f.palettes || {}, host = f.host || {}, kc = f.keycloak || {}, mg = f.mongo || {}, ts = f.timescale || {}, ui = f.ui || {}, bx = f.basyx || {};
        const eight = (nr.eightOutputSubflows || [])[0];
        const G = (id, collected, missing) => ({ id, status: 'BLOCKED', collected: collected.filter(Boolean).map((s) => txt(s, 200)), remediation: txt(missing, 300) });
        const checks = [
            G('HOST-10-01', [pal.allMatch && `palettes identical to image source (${(pal.checked || []).length})`, nr.flowsSha256 && `flows ${short(nr.flowsSha256)}, ${nr.nodeCount} nodes`, eight && `${eight.name}: 8 outputs`],
                'Person: approve the source manifest (exact node ids) and sign the host proof'),
            G('HOST-10-02', [mg.ok && `Mongo ${mg.topology}`], mg.topology === 'standalone' ? 'Mongo is standalone: replica set + named single writer + transaction/CAS test required (STOP for ADVANCED_HYBRID)' : 'Name the one writer and run CAS/outbox failure tests'),
            G('HOST-10-03', [eight && `${eight.instances} instance(s) of the 8-output subflow`], 'Person: capture eight consumer payloads before/after on a golden fixture'),
            G('HOST-10-04', [bx.host && `BaSyx ${bx.host} HTTP ${bx.httpStatus}`], 'Person: run structural edit + BaSyx sync + cache invalidation on a non-live fixture'),
            G('HOST-10-05', [kc.ok && `JWKS ${kc.jwksKeys} key(s), issuer match`, 'admin identity: Keycloak-verified only (URL fallback denied)'], 'Person: run and record live negative tests (expired token, cross-tenant, forged, JWKS outage)'),
            G('HOST-10-06', [pal.addendum && `importer ${pal.addendum.version}`], 'Engineer: review typed rule mappings and approve promotion; record four-workbook import evidence'),
            G('HOST-10-07', [ts.ok && `Timescale ${ts.version} read-only, ${ts.hypertables} hypertables`, ui.allMatch && 'U1–U5 UI deployed = build', 'evidence source: SIMULATION · UNAPPROVED'], 'Map committed production collections and Timescale windows (real plant data, not simulation)'),
            G('HOST-10-08', [], 'Person: run CP11 catalog + G0–G8, performance, rollback rehearsal, independent owner approval'),
        ];
        const sourceHash = HEX.test(String(env.TAAIB_CP10_HOST_SOURCE_HASH || '')) ? env.TAAIB_CP10_HOST_SOURCE_HASH : (host.commitSha || null);
        const bundle = { schema: 'taaib.cp10.host-evidence.v1', scope, sourceHash, observedAt: f.observedAt, checks: checks.map((c) => ({ id: c.id, collected: c.collected })) };
        const key = typeof env.TAAIB_CP10_PROOF_HMAC_KEY === 'string' && Buffer.byteLength(env.TAAIB_CP10_PROOF_HMAC_KEY) >= 32 ? env.TAAIB_CP10_PROOF_HMAC_KEY : null;
        const proofSha256 = sha(stable(bundle));
        return {
            asOf: f.observedAt, hostSourceHash: sourceHash, readOnly: true, checks,
            proof: { sha256: proofSha256, signed: !!key, signature: key ? crypto.createHmac('sha256', key).update(stable(bundle)).digest('hex') : null,
                reviewer: null, note: key ? 'Signed host-bound bundle; an independent reviewer approval is still required' : 'TAAIB_CP10_PROOF_HMAC_KEY not configured: evidence unsigned (always BLOCKED)' },
        };
    }
    return Object.freeze({ probe, inspect, collect, _evaluate: evaluate });
}
module.exports.createStartupDiscovery = createStartupDiscovery;
