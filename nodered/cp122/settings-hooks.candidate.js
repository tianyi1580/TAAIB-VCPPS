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
// This file does not open Mongo, Keycloak, AAS or Timescale connections.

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
        const marker = {
            schema: 'taaib.cp122.runtime-ready.v1',
            pid: process.pid,
            procStart,
            writtenAt: new Date().toISOString(),
            hooksSha256,
            hooksRegistered: state.hooksRegistered === true,
            operatorGateway: state.operatorGateway === true,
            evidenceReaderMapped: state.evidenceReaderMapped === true,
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
    const ready = { hooksRegistered: false, operatorGateway: false, evidenceReaderMapped: false, reason: null };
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

        settings.taaibWp08Foundation = {
            resolveActor,
            resolveTarget: socketTarget,
            store: unmappedStore,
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
