'use strict';
// CP10 Startup Configuration: automatic read-only host discovery.
// Real code: settings-hooks.candidate.js createStartupDiscovery, the REAL CP01 service and the REAL
// taaib-wp08-foundation node. Host files, network, Mongo, Timescale and the calculator are fakes
// (startup-discovery-fixture.js). Proves: what the host proves turns VERIFIED, what needs a person
// stays BLOCKED, nothing passes on stale/foreign/unsigned proof, no secret leaves the server.
//   node --test nodered/cp122/tests/startup-discovery.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeHost, fakeNet, SECRET_ENV } = require('./startup-discovery-fixture');

const NODERED = path.resolve(__dirname, '../..');
const hooks = require(path.join(NODERED, 'cp122/settings-hooks.candidate.js'));
const { createStartupService } = require(path.join(NODERED, 'cp122/palettes/foundation/lib/admin/cp01-startup-service.js'));
const FOUNDATION = path.join(NODERED, 'cp122/palettes/foundation/nodes/foundation.js');

const ADMIN = { tenantId: 'T1', vcppsId: 'V1', userId: 'admin-1', clientId: 'c1', role: 'super_admin', verified: true };
function discovery(hostOpts = {}, netOpts = {}, extra = {}) {
  const host = makeHost(hostOpts);
  const net = fakeNet(netOpts);
  const d = hooks.createStartupDiscovery(Object.assign({ env: Object.assign({}, SECRET_ENV, extra.env || {}), paths: host.paths, cacheMs: 0, settings: { uiPort: 1880 },
    httpGet: net.httpGet, calculator: net.calculator, mongo: net.mongo, timescale: net.timescale, requireRootOwnedFacts: false }, extra.opts || {}));
  return { d, host, net };
}
function memStore() {
  const s = { doc: null, audits: [] };
  return { s, read: async () => s.doc, casCandidate: async (_scope, rev, upd) => { if ((s.doc?.revision || 0) !== rev) return { applied: false }; s.doc = Object.assign({}, upd, { revision: rev + 1 }); return { applied: true, revision: rev + 1 }; },
    audit: async (e) => { s.audits.push(e); return true; } };
}
function service(d, store, actor = ADMIN) {
  return createStartupService({ resolveActor: async () => actor, resolveTarget: async () => 'sock1', store: store || memStore(), probe: d.probe });
}
const byId = (list) => new Map(list.map((x) => [x.id, x]));
const read = async (svc, op = 'read') => (await svc.handle({ payload: { requestId: 'r1', operation: op } })).data;

test('host-proven items turn VERIFIED automatically; person-only items stay BLOCKED; readiness stays BLOCKED', async () => {
  const { d, host } = discovery();
  try {
    const dash = await read(service(d));
    const r = byId(dash.requirements), c = byId(dash.carryforward);
    for (const id of ['CFG-01', 'CFG-05', 'CFG-06', 'CFG-09', 'CFG-10', 'CFG-11', 'CFG-13', 'CFG-16']) assert.equal(r.get(id).status, 'VERIFIED', id + ': ' + r.get(id).observation?.reason);
    assert.equal(c.get('CF-01').status, 'VERIFIED', c.get('CF-01').observation?.reason);
    assert.equal(r.get('CFG-07').status, 'OPTIONAL_DISABLED');
    assert.equal(r.get('CFG-02').status, 'NEEDS_MAPPING', 'flows fingerprint must be approved once');
    assert.match(r.get('CFG-04').observation.reason, /standalone.*ADVANCED_HYBRID = STOP.*CONDITIONAL GO/);
    assert.equal(r.get('CFG-04').status, 'BLOCKED');
    for (const id of ['CFG-03', 'CFG-12', 'CFG-15', 'CFG-17', 'CFG-18', 'CFG-19', 'CFG-20', 'CFG-21', 'CFG-22']) assert.equal(r.get(id).status, 'BLOCKED', id);
    for (const id of ['CF-02', 'CF-03', 'CF-05', 'CF-06', 'CF-07', 'CF-08', 'CF-09', 'CF-10', 'CF-11', 'CF-12']) assert.notEqual(c.get(id).status, 'VERIFIED', id);
    assert.equal(dash.readiness.state, 'BLOCKED');
    assert.equal(dash.readiness.activationEnabled, false);
    assert.ok(dash.discovery.humanOnly.includes('CFG-12'));
  } finally { host.cleanup(); }
});

test('discovered values are filled in automatically and validated (no typing)', async () => {
  const { d, host } = discovery();
  try {
    const dash = await read(service(d));
    const v = dash.discovery.discovered;
    assert.equal(v.expectedFlowSha256.value, host.flowsSha);
    assert.equal(v.pythonCalculatorAlias.value, 'taaib-calculator:8788');
    assert.equal(v.pythonKernelSha256.value, 'ab'.repeat(32));
    assert.equal(v.pythonInteractiveWorkers.value, '2');
    assert.equal(v.pythonBackgroundWorkers.value, '1');
    assert.equal(v.sparkMode.value, 'OFF');
    assert.equal(v.keycloakIssuerAlias.value, SECRET_ENV.KEYCLOAK_ISSUER_URL);
    assert.equal(v.keycloakClientAlias.value, 'taaib-vcpps');
    assert.equal(v.aasServiceAlias.value, 'basyx.example.test');
    assert.equal(v.importerProfile.value, 'addendum2-import:2.1.0');
    assert.equal(v.nodeRedEndpoint.value, 'nodered:1880');
    assert.ok(dash.discovery.facts.some((f) => f.domain === 'data' && /standalone/.test(f.value)));
    assert.equal(Object.keys(dash.candidate).length, 0, 'read never saves anything');
  } finally { host.cleanup(); }
});

test('one admin approval of the discovered values pins the flows baseline: CFG-02 VERIFIED; a later flows change reopens it', async () => {
  const { d, host } = discovery();
  try {
    const store = memStore();
    const svc = service(d, store);
    const dash = await read(svc);
    const patch = Object.fromEntries(Object.entries(dash.discovery.discovered).map(([k, x]) => [k, x.value]));
    const st = await svc.handle({ payload: { requestId: 'r2', operation: 'stageCandidate', expectedRevision: 0, patch } });
    assert.equal(st.data.revision, 1);
    assert.equal(store.s.audits[0].operation, 'CP01_CANDIDATE_STAGED');
    let r = byId((await read(svc)).requirements);
    assert.equal(r.get('CFG-02').status, 'VERIFIED', r.get('CFG-02').observation?.reason);
    fs.writeFileSync(host.paths.flows, fs.readFileSync(host.paths.flows, 'utf8').replace('PLC Logic', 'PLC Logic 2'));
    r = byId((await read(svc)).requirements);
    assert.equal(r.get('CFG-02').status, 'NEEDS_MAPPING');
    assert.match(r.get('CFG-02').observation.reason, /Flows changed since the approved fingerprint/);
  } finally { host.cleanup(); }
});

test('NEGATIVE: drift, failures and tampering are never passed', async () => {
  const cases = [
    [{ paletteDrift: true }, {}, 'CF-01'],
    [{ uiDrift: true }, {}, 'CFG-09'],
    [{ tamperHostFacts: true }, {}, 'CFG-06'],
    [{ noHostFacts: true }, {}, 'CFG-06'],
    [{}, { selftestFail: true }, 'CFG-06'],
    [{}, { calcDown: true }, 'CFG-06'],
    [{}, { issuerMismatch: true }, 'CFG-05'],
    [{ extraFoundation: true }, {}, 'CFG-16'],
  ];
  for (const [h, n, id] of cases) {
    const { d, host } = discovery(h, n);
    try {
      const all = [...(await read(service(d))).requirements, ...(await read(service(d))).carryforward];
      const x = all.find((y) => y.id === id);
      assert.notEqual(x.status, 'VERIFIED', `${id} must not pass with ${JSON.stringify(h)} ${JSON.stringify(n)}: ${x.observation?.reason}`);
    } finally { host.cleanup(); }
  }
});

test('NEGATIVE: host facts that Node-RED itself could have written (not root-owned) do not prove CFG-06', async () => {
  const { d, host } = discovery({}, {}, { opts: { requireRootOwnedFacts: true } });
  try {
    const r = byId((await read(service(d))).requirements);
    assert.notEqual(r.get('CFG-06').status, 'VERIFIED');
    assert.match(r.get('CFG-06').observation.reason, /not root-owned/);
  } finally { host.cleanup(); }
});

test('NEGATIVE: stale, foreign-scope or wrong-hash observations never count (CP01 normalizeObserved)', async () => {
  const { d, host } = discovery();
  try {
    let shift = 0;
    const svc = createStartupService({ resolveActor: async () => ADMIN, resolveTarget: async () => 's', store: memStore(),
      probe: async (ctx) => { const p = await d.probe(ctx); p.observations.forEach((o) => { if (shift === 1) o.observedAt = new Date(Date.now() - 6 * 60 * 1000).toISOString(); if (shift === 2) o.vcppsId = 'OTHER'; if (shift === 3) o.configHash = 'x'; }); return p; } });
    for (shift = 1; shift <= 3; shift++) {
      const dash = await read(svc);
      assert.ok(dash.requirements.every((x) => x.status !== 'VERIFIED'), 'case ' + shift);
    }
  } finally { host.cleanup(); }
});

test('Mongo replica set: CFG-04 is no longer STOP but still needs a person (NEEDS_MAPPING), never VERIFIED', async () => {
  const { d, host } = discovery({}, { replicaSet: true });
  try {
    const r = byId((await read(service(d))).requirements);
    assert.equal(r.get('CFG-04').status, 'NEEDS_MAPPING');
  } finally { host.cleanup(); }
});

test('no secret leaves the server (dashboard, export, CP10 inspect)', async () => {
  const { d, host } = discovery({}, {}, { env: { TAAIB_CP10_PROOF_HMAC_KEY: 'CP10-PROOF-KEY-0123456789abcdef0123456789' } });
  try {
    const svc = service(d);
    const out = JSON.stringify([await read(svc), await read(svc, 'exportSanitized'), await read(svc, 'runChecks'), await d.inspect({ actor: ADMIN })]);
    for (const s of ['MONGO-PASS-x9', 'CALC-HMAC-SECRET', 'TS-PASS-x9', 'CP10-PROOF-KEY', 'mongodb://']) assert.ok(!out.includes(s), 'leaked ' + s);
  } finally { host.cleanup(); }
});

test('the calculator is called HMAC-signed with the admin scope only; every network call is a GET to a known host', async () => {
  const { d, host, net } = discovery();
  try {
    await read(service(d));
    assert.ok(net.calls.includes('cap:T1/V1'));
    assert.ok(net.calls.filter((c) => /^https?:/.test(c)).every((u) => /^(https:\/\/keycloak\.example\.test\/|http:\/\/taaib-calculator:8788\/readyz|https:\/\/basyx\.example\.test\/description)/.test(u)), net.calls.join(' '));
  } finally { host.cleanup(); }
});

test('CP10 inspect: admin only; all eight HOST-10 gates stay BLOCKED with collected facts; signed only with a >=32-byte key', async () => {
  const { d, host } = discovery();
  try {
    await assert.rejects(d.inspect({ actor: Object.assign({}, ADMIN, { role: 'role:simulation_user' }) }), { code: 'FORBIDDEN' });
    await assert.rejects(d.inspect({ actor: Object.assign({}, ADMIN, { verified: false }) }), { code: 'FORBIDDEN' });
    const r = await d.inspect({ actor: ADMIN });
    assert.equal(r.checks.length, 8);
    assert.ok(r.checks.every((c) => c.status === 'BLOCKED' && c.remediation));
    assert.ok(r.checks[0].collected.length >= 2);
    assert.equal(r.proof.signed, false);
    assert.equal(r.hostSourceHash, '0'.repeat(40));
  } finally { host.cleanup(); }
  const s = discovery({}, {}, { env: { TAAIB_CP10_PROOF_HMAC_KEY: 'k'.repeat(32) } });
  try { const r = await s.d.inspect({ actor: ADMIN }); assert.equal(r.proof.signed, true); assert.match(r.proof.signature, /^[a-f0-9]{64}$/); assert.ok(r.checks.every((c) => c.status === 'BLOCKED')); }
  finally { s.host.cleanup(); }
  const short = discovery({}, {}, { env: { TAAIB_CP10_PROOF_HMAC_KEY: 'short' } });
  try { assert.equal((await short.d.inspect({ actor: ADMIN })).proof.signed, false); } finally { short.host.cleanup(); }
});

test('through the REAL foundation node: admin gets dashboard + CP10 reply; a verified non-admin gets FORBIDDEN for both', async () => {
  const { d, host } = discovery();
  try {
    const actors = { s1: ADMIN, s2: Object.assign({}, ADMIN, { clientId: 'c2', role: 'role:simulation_user' }) };
    const settings = { taaibWp08Foundation: { resolveActor: async (m) => actors[m._socketId], resolveTarget: async (m) => m._socketId, store: memStore(), probe: d.probe, cp10ReadOnlyInspect: d.inspect } };
    let Ctor; const RED = { settings, nodes: { createNode(n) { n.handlers = {}; n.on = (e, f) => { n.handlers[e] = f; }; n.status = () => {}; }, registerType(_t, C) { Ctor = C; } } };
    require(FOUNDATION)(RED); const node = {}; Ctor.call(node, { enabled: true });
    const ask = async (sock, topic, operation) => { const out = []; await node.handlers.input({ topic, _socketId: sock, payload: { requestId: 'q', operation } }, (m) => out.push(m), () => {}); return out; };
    const a = await ask('s1', 'taaib.nextgen.startup.request', 'read');
    assert.equal(a[0].payload.ok, true); assert.ok(a[0].payload.result.discovery);
    const b = await ask('s1', 'taaib.cp10.reconcile.request', 'inspect');
    assert.equal(b[0].payload.ok, true); assert.equal(b[0].payload.result.checks.length, 8);
    const c = await ask('s2', 'taaib.nextgen.startup.request', 'read');
    assert.equal(c[0].payload.ok, false); assert.equal(c[0].payload.error.code, 'FORBIDDEN');
    const e = await ask('s2', 'taaib.cp10.reconcile.request', 'inspect');
    assert.equal(e[0].payload.ok, false); assert.equal(e[0].payload.error.code, 'FORBIDDEN'); assert.equal(e[0].payload.result, undefined);
  } finally { host.cleanup(); }
});

test('hooks wiring: discovery is mapped for the admin actor and switchable off', async () => {
  const base = () => ({ taaibAddendumResolveActor: async () => null, taaibAddendumTrustedUiTarget: () => null, taaibNextgenResolveAdminActor: async () => null,
    taaibNextgenStartupStore: { read: async () => null, casCandidate: async () => ({}), audit: async () => true } });
  const quiet = { log: console.log, error: console.error }; console.log = () => {}; console.error = () => {};
  try {
    const prev = process.env.TAAIB_STARTUP_DISCOVERY;
    delete process.env.TAAIB_STARTUP_DISCOVERY;
    const on = base(); hooks(on);
    process.env.TAAIB_STARTUP_DISCOVERY = 'off';
    const off = base(); hooks(off);
    if (prev === undefined) delete process.env.TAAIB_STARTUP_DISCOVERY; else process.env.TAAIB_STARTUP_DISCOVERY = prev;
    assert.equal(on.taaibWp08Foundation.probe.name, 'probe');
    assert.equal(on.taaibWp08Foundation.cp10ReadOnlyInspect.name, 'inspect');
    assert.deepEqual(await off.taaibWp08Foundation.probe(), []);
    await assert.rejects(off.taaibWp08Foundation.cp10ReadOnlyInspect(), { code: 'CP10_READ_ONLY_NOT_INSTALLED' });
  } finally { console.log = quiet.log; console.error = quiet.error; }
});

test('host facts written by apply-host.sh are accepted only when factsSha256 matches (canonical JSON contract)', async () => {
  // Same canonical form the shell builds with printf (sorted keys, no spaces, string values).
  const { sha, stable } = require('./startup-discovery-fixture');
  const facts = { calculator: { backgroundWorkers: '1', health: 'healthy', image: 'taaib-calculator:0.7.2', interactiveQueue: '4', interactiveWorkers: '2', running: 'true', sparkEnabled: 'false', wheelName: 'w.whl', wheelSha256: 'cd'.repeat(32) }, commitSha: 'a'.repeat(40), sparkContainers: ['spark-master', 'spark-api'] };
  const shell = '{"calculator":{"backgroundWorkers":"1","health":"healthy","image":"taaib-calculator:0.7.2","interactiveQueue":"4","interactiveWorkers":"2","running":"true","sparkEnabled":"false","wheelName":"w.whl","wheelSha256":"' + 'cd'.repeat(32) + '"},"commitSha":"' + 'a'.repeat(40) + '","sparkContainers":["spark-master","spark-api"]}';
  assert.equal(stable(facts), shell);
  assert.equal(sha(stable(facts)), sha(shell));
});
