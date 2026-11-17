'use strict';
// Startup Configuration (CP01/CP10) on /plc-logic: verified-admin identity + candidate store.
// Offline: the REAL nodered/settings.js host hooks (createTaaibHostHooks), the REAL CP12.2
// settings-hooks.candidate.js, the REAL taaib-wp08-foundation node and CP01 service, real jose
// with a local JWKS, and a fake Mongo. No network, Mongo or Node-RED needed.
//   node --test nodered/cp122/tests/startup-admin-identity.test.js
// jose is resolved from TAAIB_TEST_DEPS, this folder, the cwd, or the nodered image.
// Identity only: the automatic host discovery has its own suite (startup-discovery.test.js).
process.env.TAAIB_STARTUP_DISCOVERY = 'off';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const NODERED = path.resolve(__dirname, '../..');
const SETTINGS = process.env.TAAIB_SETTINGS || path.join(NODERED, 'settings.js');
const HOOKS = path.join(NODERED, 'cp122/settings-hooks.candidate.js');
const FOUNDATION = path.join(NODERED, 'cp122/palettes/foundation/nodes/foundation.js');
const josePath = require.resolve('jose', { paths: [process.env.TAAIB_TEST_DEPS || __dirname, __dirname, process.cwd(), '/usr/src/node-red'] });
const jose = require(josePath);
const DEPS = josePath.slice(0, josePath.lastIndexOf('node_modules') - 1);

// createTaaibHostHooks() is a plain function inside settings.js: load exactly that function.
const src = fs.readFileSync(SETTINGS, 'utf8');
const a = src.indexOf('function createTaaibHostHooks(');
const b = src.indexOf('\ntry {', a);
assert.ok(a > 0 && b > a, 'createTaaibHostHooks not found in settings.js');
const createTaaibHostHooks = new Function('require', '__dirname', src.slice(a, b) + '\nreturn createTaaibHostHooks;')(require, path.dirname(SETTINGS));
const registerCp122 = require(HOOKS);

// ---- fake Mongo: find/findOne/insertOne (unique _id)/updateOne ($set, matchedCount)
class Oid { constructor(h) { this.h = String(h).toLowerCase(); } toHexString() { return this.h; } }
const same = (x, y) => (x instanceof Oid || y instanceof Oid) ? (x instanceof Oid && y instanceof Oid && x.h === y.h) : x === y;
const get = (doc, k) => k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), doc);
function match(doc, q) {
  return Object.entries(q).every(([k, v]) => {
    if (k === '$or') return v.some((s) => match(doc, s));
    const d = get(doc, k);
    if (v && typeof v === 'object' && !(v instanceof Oid) && Array.isArray(v.$in)) return v.$in.some((x) => same(d, x));
    return same(d, v);
  });
}
function fakeDb(seed) {
  const data = JSON.parse(JSON.stringify(seed, (k, v) => v)); // plain copy (Oid kept below)
  for (const k of Object.keys(seed)) data[k] = seed[k].map((d) => Object.assign({}, d));
  const writes = [];
  return { data, writes, collection(name) {
    const rows = data[name] || (data[name] = []);
    return {
      find(q) { const r = rows.filter((d) => match(d, q)); let n = r.length; const c = { limit(x) { n = x; return c; }, toArray: async () => r.slice(0, n) }; return c; },
      findOne: async (q) => rows.find((d) => match(d, q)) || null,
      insertOne: async (doc) => {
        if (doc._id !== undefined && rows.some((d) => d._id === doc._id)) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
        rows.push(JSON.parse(JSON.stringify(doc))); writes.push({ name, op: 'insert', doc }); return {};
      },
      updateOne: async (q, u) => {
        const d = rows.find((x) => match(x, q)); writes.push({ name, op: 'update', q, u });
        if (!d) return { matchedCount: 0, modifiedCount: 0 };
        Object.assign(d, JSON.parse(JSON.stringify(u.$set || {}))); return { matchedCount: 1, modifiedCount: 1 };
      },
      createIndex: async () => ({})
    };
  } };
}
const hex = (n) => n.toString(16).padStart(24, '0');
const T1 = hex(0xa1), T2 = hex(0xa2), C1 = hex(0xc1), C2 = hex(0xc2);
const DATA = {
  vcpps: [
    { _id: 'd1', payload: { vcppsId: 'V-OWN', userId: 'u-owner', companyId: C1, data: {} } },
    { _id: 'd2', payload: { vcppsId: 'V-OTHER', userId: 'u-other', companyId: C1, data: {} } },
    { _id: 'd3', payload: { vcppsId: 'V-TADM', userId: 'u-tadmin', companyId: C1, data: {} } },
    { _id: 'd4', payload: { vcppsId: 'V-VIEW', userId: 'u-viewer', companyId: C2, data: {} } }
  ],
  subscription_tenants: [
    { _id: new Oid(T1), companyId: new Oid(C1), lifecycleStatus: 'Active' },
    { _id: new Oid(T2), companyId: new Oid(C2), lifecycleStatus: 'Active' }
  ],
  subscription_tenant_users: [
    { keycloakUserId: 'u-owner', tenantId: new Oid(T1), role: 'simulation_user', status: 'Active' },
    { keycloakUserId: 'u-tadmin', tenantId: new Oid(T1), role: 'tenant_admin', status: 'Active' },
    { keycloakUserId: 'u-viewer', tenantId: new Oid(T2), role: 'dashboard_viewer', status: 'Active' }
  ]
};

const ISS = 'https://keycloak.example/realms/TAAIBRealm';
let key, JWKS, otherKey;
test.before(async () => {
  const kp = await jose.generateKeyPair('RS256'); key = kp.privateKey;
  const jwk = await jose.exportJWK(kp.publicKey); jwk.kid = 'k1'; jwk.alg = 'RS256';
  JWKS = jose.createLocalJWKSet({ keys: [jwk] });
  otherKey = (await jose.generateKeyPair('RS256')).privateKey;
});
async function token(sub, o = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new jose.SignJWT({ azp: 'taaib-vcpps', preferred_username: sub, realm_access: { roles: o.roles || ['default-roles-taaibrealm'] } })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setSubject(sub).setIssuer(ISS)
    .setIssuedAt(o.exp ? o.exp - 300 : now).setExpirationTime(o.exp || now + 300).sign(o.key || key);
}
const SUPER = { roles: ['platform_super_admin'] };

// ---- one "Node-RED": host hooks + CP12.2 hooks + one enabled taaib-wp08-foundation node
function make(envOver = {}, o = {}) {
  const env = Object.assign({ TAAIB_MONGO_URI: 'mongodb://fake', KEYCLOAK_ISSUER_URL: ISS, TAAIB_JWT_AZP: 'taaib-vcpps', TAAIB_DEPS_DIR: DEPS, TAAIB_JWKS_PREFETCH: 'false' }, envOver);
  const db = fakeDb(DATA);
  const logs = [];
  const h = createTaaibHostHooks({ env, db, ObjectId: Oid, jwks: JWKS, logger: { warn: (m) => logs.push(m), log() {}, error: (m) => logs.push(m) } });
  const settings = Object.assign({}, h.settings);
  if (o.withoutAdminHook) { delete settings.taaibNextgenResolveAdminActor; delete settings.taaibNextgenStartupStore; }
  const quiet = { log: console.log, error: console.error };
  console.log = () => {}; console.error = () => {};
  try { registerCp122(settings); } finally { console.log = quiet.log; console.error = quiet.error; }
  let Ctor = null;
  const RED = { settings, nodes: { createNode(n) { n.handlers = {}; n.on = (ev, fn) => { n.handlers[ev] = fn; }; n.status = (s) => { n.lastStatus = s; }; }, registerType(_t, C) { Ctor = C; } } };
  require(FOUNDATION)(RED);
  const node = {}; Ctor.call(node, { enabled: true });
  let n = 0;
  function connect(tok, urlParams) {
    const socket = { id: 'sock' + (++n), request: { headers: tok ? { 'x-forwarded-access-token': tok } : {} },
      handshake: { auth: { clientId: 'client' + n, urlParams: urlParams || {} }, headers: {} }, once() {} };
    const client = {};
    h.uibuilderHooks.clientDetails({ client, socket, node: { url: 'plc-logic' } });
    return { socketId: socket.id, msg: (payload, topic) => ({ topic: topic || 'taaib.nextgen.startup.request', payload, _socketId: socket.id, _client: client._client }) };
  }
  let rid = 0;
  async function ask(conn, operation, extra = {}) {
    const sent = [];
    await node.handlers.input(conn.msg(Object.assign({ requestId: 'ng01.t' + (++rid), operation }, extra)), (m) => sent.push(m), () => {});
    return sent;
  }
  return { h, settings, node, db, logs, connect, ask };
}
const reply = (sent) => { assert.equal(sent.length, 1, 'exactly one unicast reply expected'); return sent[0]; };

test('before the fix (P0 resolveActor only): request is dropped with NO reply = browser timeout', async () => {
  const t = make({}, { withoutAdminHook: true });
  assert.equal(t.node.lastStatus, undefined, 'node is not BLOCKED (hooks present)');
  const c = t.connect(await token('admin-1', SUPER), { vcppsId: 'V-OTHER' });
  assert.deepEqual(await t.ask(c, 'read'), [], 'no reply -> UI "Startup gateway timed out; no authorization or readiness assumed"');
});

test('platform super admin (Keycloak token): read returns the CP01 dashboard to the requesting socket only', async () => {
  const t = make();
  const c = t.connect(await token('admin-1', SUPER), { vcppsId: 'V-OTHER' });
  const r = reply(await t.ask(c, 'read'));
  assert.equal(r.topic, 'taaib.nextgen.startup.reply');
  assert.equal(r._socketId, c.socketId);
  assert.equal(r.payload.ok, true, JSON.stringify(r.payload.error));
  const d = r.payload.result;
  assert.equal(d.schema, 'taaib.nextgen.admin.v1');
  assert.deepEqual(d.scope, { tenantId: C1, vcppsId: 'V-OTHER' });
  assert.equal(d.domains.length, 10);
  assert.equal(d.readiness.activationEnabled, false);
  assert.equal(d.readiness.state, 'BLOCKED');
  assert.equal(d.deployment.productionChangesApplied, false);
  assert.ok(d.requirements.every((x) => x.status !== 'VERIFIED'), 'no probe -> nothing is marked VERIFIED');
  assert.equal(t.db.writes.length, 0, 'read writes nothing');
});

test('tenant_admin of the owning tenant (Keycloak token): allowed', async () => {
  const t = make();
  const r = reply(await t.ask(t.connect(await token('u-tadmin'), { vcppsId: 'V-TADM' }), 'read'));
  assert.equal(r.payload.ok, true, JSON.stringify(r.payload.error));
  assert.equal(r.payload.result.scope.vcppsId, 'V-TADM');
});

test('NEGATIVE: verified non-admins get an explicit FORBIDDEN reply, no data', async () => {
  const t = make();
  for (const [sub, v] of [['u-owner', 'V-OWN'], ['u-viewer', 'V-VIEW']]) {
    const r = reply(await t.ask(t.connect(await token(sub), { vcppsId: v }), 'read'));
    assert.equal(r.payload.ok, false);
    assert.equal(r.payload.error.code, 'FORBIDDEN');
    assert.equal(r.payload.result, undefined);
  }
  // a simulation_user cannot stage either, and nothing is written
  const r = reply(await t.ask(t.connect(await token('u-owner'), { vcppsId: 'V-OWN' }), 'stageCandidate', { expectedRevision: 0, patch: { sparkMode: 'OFF' } }));
  assert.equal(r.payload.error.code, 'FORBIDDEN');
  assert.equal(t.db.writes.length, 0);
  assert.ok(t.logs.some((l) => /startup-config: refused perm=role:simulation_user/.test(l)));
});

test('NEGATIVE: no token / expired token (URL fallback) / bad signature / other tenant: no admin, no reply, no data', async () => {
  const t = make();
  const exp = Math.floor(Date.now() / 1000) - 600;
  const cases = [
    t.connect(null, { vcppsId: 'V-OWN', userId: 'u-owner' }),                                   // URL trust only
    t.connect(await token('admin-1', Object.assign({ exp }, SUPER)), { vcppsId: 'V-OWN', userId: 'u-owner' }), // expired super admin -> URL fallback
    t.connect(await token('admin-1', Object.assign({ key: otherKey }, SUPER)), { vcppsId: 'V-OWN' }), // forged
    t.connect(await token('u-tadmin'), { vcppsId: 'V-OTHER' })                                  // tenant admin, not this vCPPS
  ];
  for (const c of cases) assert.deepEqual(await t.ask(c, 'read'), []);
  assert.ok(t.logs.some((l) => /startup-config: not a verified Keycloak session \(source=vcpps-url\)/.test(l)));
  assert.equal(t.db.writes.length, 0);
});

test('regression: the Excel import actor (taaibAddendumResolveActor) is unchanged, URL fallback still imports', async () => {
  const t = make();
  const c = t.connect(null, { vcppsId: 'V-OWN', userId: 'u-owner' });
  const actor = await t.settings.taaibAddendumResolveActor(c.msg({}, 'taaib-addendum2-request'));
  assert.deepEqual(Object.keys(actor).sort(), ['clientId', 'permissions', 'tenantId', 'userId', 'username', 'vcppsId']);
  assert.ok(actor.permissions.includes('smart-manufacturing:import:commit'));
  assert.equal(actor.verified, undefined);
  assert.equal(actor.role, undefined);
  // and the operator gateway / evidence path still uses the P0 actor
  assert.equal(t.settings.taaibWp04Runtime.resolveActor, t.settings.taaibAddendumResolveActor);
});

test('stageCandidate: durable compare-and-swap + audit, stale revision refused, secrets refused, no activation', async () => {
  const t = make();
  const c = t.connect(await token('admin-1', SUPER), { vcppsId: 'V-OTHER' });
  let r = reply(await t.ask(c, 'stageCandidate', { expectedRevision: 0, patch: { sparkMode: 'OFF', pythonInteractiveWorkers: '4' } }));
  assert.equal(r.payload.ok, true, JSON.stringify(r.payload.error));
  assert.equal(r.payload.result.revision, 1);
  assert.equal(r.payload.result.productionActivated, false);
  const row = t.db.data.taaib_startup_candidates[0];
  assert.equal(row.revision, 1); assert.equal(row.status, 'CANDIDATE_ONLY'); assert.equal(row.updatedBy, 'admin-1');
  assert.deepEqual(row.candidate, { sparkMode: 'OFF', pythonInteractiveWorkers: '4' });
  assert.ok(t.db.data.taaib_audit_log.some((x) => x.kind === 'STARTUP_CONFIG' && x.details.operation === 'CP01_CANDIDATE_STAGED' && x.vcppsId === 'V-OTHER'));
  r = reply(await t.ask(c, 'read'));
  assert.equal(r.payload.result.revision, 1);
  assert.deepEqual(r.payload.result.candidate, { sparkMode: 'OFF', pythonInteractiveWorkers: '4' });
  // second writer with the old revision loses
  r = reply(await t.ask(c, 'stageCandidate', { expectedRevision: 0, patch: { sparkMode: 'ON' } }));
  assert.equal(r.payload.error.code, 'CONCURRENT_CHANGE');
  r = reply(await t.ask(c, 'stageCandidate', { expectedRevision: 1, patch: { sparkMode: 'AUTO' } }));
  assert.equal(r.payload.ok, true); assert.equal(r.payload.result.revision, 2);
  r = reply(await t.ask(c, 'stageCandidate', { expectedRevision: 2, patch: { keycloakIssuerAlias: 'password=hunter2' } }));
  assert.equal(r.payload.error.code, 'SECRET_FORBIDDEN');
  for (const op of ['activate', 'approve', 'rollback']) {
    r = reply(await t.ask(c, op));
    assert.equal(r.payload.error.code, 'CP01_ACTION_DISABLED');
  }
  // vcpps documents are never written by the startup store
  assert.ok(t.db.writes.every((w) => w.name !== 'vcpps'));
  // runChecks writes one audit row only
  const before = t.db.writes.length;
  r = reply(await t.ask(c, 'runChecks'));
  assert.equal(r.payload.ok, true);
  assert.deepEqual(t.db.writes.slice(before).map((w) => w.name), ['taaib_audit_log']);
});

test('TAAIB_STARTUP_STORE=off: admin gets an explicit CP122_STORE_NOT_MAPPED reply (no timeout, no write)', async () => {
  const t = make({ TAAIB_STARTUP_STORE: 'off' });
  const r = reply(await t.ask(t.connect(await token('admin-1', SUPER), { vcppsId: 'V-OTHER' }), 'read'));
  assert.equal(r.payload.ok, false);
  assert.equal(r.payload.error.code, 'CP122_STORE_NOT_MAPPED');
  assert.equal(t.db.writes.length, 0);
});

test('CP10 inspect with discovery off stays fail-closed (not mapped) and is answered, not dropped', async () => {
  const t = make();
  const c = t.connect(await token('admin-1', SUPER), { vcppsId: 'V-OTHER' });
  const sent = [];
  await t.node.handlers.input(c.msg({ requestId: 'ng10.x1', operation: 'inspect' }, 'taaib.cp10.reconcile.request'), (m) => sent.push(m), () => {});
  const r = reply(sent);
  assert.equal(r.topic, 'taaib.cp10.reconcile.reply');
  assert.equal(r.payload.ok, false);
  assert.equal(r.payload.error.code, 'CP10_READ_ONLY_NOT_INSTALLED');
});
