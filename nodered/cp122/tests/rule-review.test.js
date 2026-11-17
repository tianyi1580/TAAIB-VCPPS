'use strict';
// CP12.2 Rule review for Addendum 2 PLC rules (wizard gap + engineer review), offline.
// Uses the REAL nodered/settings.js host hooks, the REAL addendum2-import gateway node (node-red.js,
// service.js, rule-review.js, cp02-*), the REAL engine compiler reference, jose with a local JWKS
// and a fake Mongo. No network, Mongo or Node-RED needed. A small synthetic workbook (JSON) is used.
//   TAAIB_ADDENDUM_REFS=<palette>/references TAAIB_TEST_DEPS=<dir with node_modules/jose> \
//     node --test nodered/cp122/tests/rule-review.test.js
// The palette's references/ (engine compiler) is not in this repo; it exists in the Node-RED volume
// (/data/node_modules/node-red-contrib-taaib-addendum2-import/references). Without it the test skips.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const NODERED = path.resolve(__dirname, '../..');
const SETTINGS = process.env.TAAIB_SETTINGS || path.join(NODERED, 'settings.js');
const PALETTE = path.join(NODERED, 'cp122/palettes/node-red-contrib-taaib-addendum2-import');
const REFS = [process.env.TAAIB_ADDENDUM_REFS, '/data/node_modules/node-red-contrib-taaib-addendum2-import/references', path.join(PALETTE, 'references')]
  .find((p) => p && fs.existsSync(path.join(p, 'group2-seed/src/compiler.js')));
const josePath = (() => { try { return require.resolve('jose', { paths: [process.env.TAAIB_TEST_DEPS || __dirname, __dirname, process.cwd(), '/usr/src/node-red'] }); } catch { return null; } })();
const SKIP = !REFS ? 'engine compiler references not found (set TAAIB_ADDENDUM_REFS)' : !josePath ? 'jose not found (set TAAIB_TEST_DEPS)' : false;

// Sandbox: palette copy + references in a temp node_modules (the repo copy is never modified).
let SANDBOX = null, MOD = null, jose = null;
if (!SKIP) {
  SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'taaib-rr-'));
  MOD = path.join(SANDBOX, 'node_modules/node-red-contrib-taaib-addendum2-import');
  fs.cpSync(PALETTE, MOD, { recursive: true });
  fs.cpSync(REFS, path.join(MOD, 'references'), { recursive: true });
  const joseDir = josePath.slice(0, josePath.lastIndexOf(path.join('node_modules', 'jose')) + 'node_modules/jose'.length);
  fs.symlinkSync(joseDir, path.join(SANDBOX, 'node_modules/jose'));
  jose = require(josePath);
  process.on('exit', () => { try { fs.rmSync(SANDBOX, { recursive: true, force: true }); } catch { /* ignore */ } });
}
const ADD = () => path.join(MOD, 'code/integrations/group2/addendum');

const src = fs.readFileSync(SETTINGS, 'utf8');
const a = src.indexOf('function createTaaibHostHooks('), b = src.indexOf('\ntry {', a);
const createTaaibHostHooks = new Function('require', '__dirname', src.slice(a, b) + '\nreturn createTaaibHostHooks;')(require, path.dirname(SETTINGS));

// ---- fake Mongo (same contract as startup-admin-identity.test.js, plus $ne)
class Oid { constructor(h) { this.h = String(h).toLowerCase(); } toHexString() { return this.h; } }
const same = (x, y) => (x instanceof Oid || y instanceof Oid) ? (x instanceof Oid && y instanceof Oid && x.h === y.h) : x === y;
const get = (doc, k) => k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), doc);
function match(doc, q) {
  return Object.entries(q).every(([k, v]) => {
    if (k === '$or') return v.some((s) => match(doc, s));
    const d = get(doc, k);
    if (v && typeof v === 'object' && !(v instanceof Oid) && Array.isArray(v.$in)) return v.$in.some((x) => same(d, x));
    if (v && typeof v === 'object' && !(v instanceof Oid) && Object.hasOwn(v, '$ne')) return !same(d, v.$ne);
    return same(d, v);
  });
}
function fakeDb(seed) {
  const data = {};
  for (const k of Object.keys(seed)) data[k] = seed[k].map((d) => Object.assign({}, d));
  const writes = [];
  return { data, writes, collection(name) {
    const rows = data[name] || (data[name] = []);
    return {
      find(q) { const r = rows.filter((d) => match(d, q)); let n = r.length; const c = { limit(x) { n = x; return c; }, sort() { return c; }, project() { return c; }, toArray: async () => JSON.parse(JSON.stringify(r.slice(0, n))) }; return c; },
      findOne: async (q) => { const d = rows.find((x) => match(x, q)); return d ? JSON.parse(JSON.stringify(d)) : null; },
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
const T1 = hex(0xa1), C1 = hex(0xc1);
const PLANT = { processAreas: [{ id: 'P1', machineries: [{ id: 'M1', sensors: [{ id: 'S1' }, { id: 'S2' }], actuators: [{ id: 'A1' }, { id: 'A2' }] }] }], plcs: [{ id: 'PLC01' }] };
const DATA = () => ({
  vcpps: [
    { _id: 'd1', payload: { vcppsId: 'V-OWN', userId: 'u-owner', companyId: C1, data: PLANT } },
    { _id: 'd3', payload: { vcppsId: 'V-TADM', userId: 'u-tadmin', companyId: C1, data: PLANT } }
  ],
  subscription_tenants: [{ _id: new Oid(T1), companyId: new Oid(C1), lifecycleStatus: 'Active' }],
  subscription_tenant_users: [
    { keycloakUserId: 'u-owner', tenantId: new Oid(T1), role: 'simulation_user', status: 'Active' },
    { keycloakUserId: 'u-tadmin', tenantId: new Oid(T1), role: 'tenant_admin', status: 'Active' }
  ]
});
// Synthetic workbook (no customer data). R1/R3 are literal numeric rules on an actuator that has no
// approved typing yet; R2 is narrative with a numeric priority label the docs do not define.
function workbook(over = {}) {
  const rule = (id, cond, then, els, prio, alert) => Object.assign({ Rule_ID: id, PLC_ID: 'PLC01', Rule_Group: 'Safety', Rule_Priority: prio, Controlled_Process_Areas: 'P1',
    Trigger_Sensor_Tags: 'P1.M1.S1', Trigger_Condition: cond, THEN_Actuator_Commands: then, ELSE_Hold_Stop_Logic: els, Operator_Alert_Text: alert || 'Check line' }, over[id] || {});
  return JSON.stringify({ worksheets: {
    Support_Structure: [{ Machine_ID: 'P1.M1', SKU_ID: 'SKU1', Process_Area_ID: 'P1' }],
    Sensor_BP_Bindings: [{ Full_Sensor_Tag: 'P1.M1.S1', Machine_ID: 'P1.M1' }, { Full_Sensor_Tag: 'P1.M1.S2', Machine_ID: 'P1.M1' }],
    Actuator_BP_Bindings: [{ Full_Actuator_Tag: 'P1.M1.A1', Machine_ID: 'P1.M1', Actuator_Type_Group: 'Valve', Command_UOM: 'bool' },
      { Full_Actuator_Tag: 'P1.M1.A2', Machine_ID: 'P1.M1', Actuator_Type_Group: 'Damper', Command_UOM: '%', Start_Value: '0', End_Value: '100' }],
    PLC_NoCode_Logic: [
      rule('R1', 'IF P1.M1.S1 > 80', 'THEN SET P1.M1.A1 = TRUE', '', 'High'),
      rule('R2', 'IF line temperature is abnormal for too long', 'THEN close the inlet and alert operator', 'ELSE HOLD', '3'),
      rule('R3', 'IF P1.M1.S1 < 10', 'THEN SET P1.M1.A1 = FALSE', '', 'High')
    ]
  } });
}
const SHEETS = ['PLC_NoCode_Logic', 'Sensor_BP_Bindings', 'Actuator_BP_Bindings', 'Support_Structure'];

const ISS = 'https://keycloak.example/realms/TAAIBRealm';
let key;
const jwks = {};
test.before(async () => {
  if (SKIP) return;
  const kp = await jose.generateKeyPair('RS256'); key = kp.privateKey;
  const jwk = await jose.exportJWK(kp.publicKey); jwk.kid = 'k1'; jwk.alg = 'RS256';
  jwks.set = jose.createLocalJWKSet({ keys: [jwk] });
});
async function token(sub, roles) {
  const now = Math.floor(Date.now() / 1000);
  return new jose.SignJWT({ azp: 'taaib-vcpps', preferred_username: sub, realm_access: { roles: roles || ['default-roles-taaibrealm'] } })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setSubject(sub).setIssuer(ISS).setIssuedAt(now).setExpirationTime(now + 600).sign(key);
}
const SUPER = ['platform_super_admin'];

// One "Node-RED": host hooks + one enabled taaib-addendum2-import-gateway node.
function make(envOver = {}, db) {
  for (const k of Object.keys(require.cache)) if (k.startsWith(SANDBOX)) delete require.cache[k];
  const env = Object.assign({ TAAIB_MONGO_URI: 'mongodb://fake', KEYCLOAK_ISSUER_URL: ISS, TAAIB_JWT_AZP: 'taaib-vcpps', TAAIB_DEPS_DIR: SANDBOX, TAAIB_JWKS_PREFETCH: 'false' }, envOver);
  db = db || fakeDb(DATA());
  const logs = [];
  const h = createTaaibHostHooks({ env, db, ObjectId: Oid, jwks: jwks.set, logger: { warn: (m) => logs.push(m), log() {}, error: (m) => logs.push(m) } });
  const settings = Object.assign({}, h.settings);
  let Ctor = null;
  const RED = { settings, nodes: { createNode(n) { n.handlers = {}; n.on = (ev, fn) => { n.handlers[ev] = fn; }; n.status = (s) => { n.lastStatus = s; }; n.warn = (m) => logs.push(m); }, registerType(_t, C) { Ctor = C; } } };
  require(path.join(ADD(), 'cp05-gateway/node-red.js'))(RED);
  const node = {}; Ctor.call(node, { enabled: true });
  let n = 0, rid = 0;
  function connect(tok, urlParams) {
    const socket = { id: 'sock' + (++n), request: { headers: tok ? { 'x-forwarded-access-token': tok } : {} },
      handshake: { auth: { clientId: 'client' + n, urlParams: urlParams || {} }, headers: {} }, once() {} };
    const client = {};
    h.uibuilderHooks.clientDetails({ client, socket, node: { url: 'plc-logic' } });
    const conn = { socketId: socket.id, clientId: 'client' + n, state: {} };
    conn.ask = async (action, extra = {}) => {
      const sent = [];
      const payload = Object.assign({ requestId: 'rr-t' + (++rid), action }, conn.state, extra);
      await node.handlers.input({ topic: 'taaib-addendum2-request', payload, _socketId: socket.id, _client: client._client }, (m) => sent.push(m), () => {});
      const replies = sent.filter((m) => m[0]); // output 2 is the host-only audit-error port
      assert.equal(replies.length, 1, 'exactly one reply to the browser');
      const r = replies[0][0];
      assert.equal(r._uib.clientId, conn.clientId, 'unicast to the requesting browser only');
      return r.payload;
    };
    conn.stage = async (text) => {
      const d = await conn.ask('discover', { upload: { format: 'json', text: text || workbook() } });
      assert.equal(d.ok, true, JSON.stringify(d.error));
      conn.state = { stageToken: d.stageToken };
      const p = await conn.ask('preview', { selectedSheets: SHEETS, mergeMode: 'merge' });
      assert.equal(p.ok, true, JSON.stringify(p.error));
      conn.state.fingerprint = p.fingerprint;
      return p;
    };
    return conn;
  }
  return { h, settings, node, db, logs, connect };
}
const codesFor = (p, id) => p.diagnostics.items.filter((d) => d.ruleId === id).map((d) => d.code).sort();
const AST1 = { when: { op: 'gt', left: { kind: 'sensor', id: 'P1.M1.S1' }, right: { kind: 'number', value: 80 } }, then: [{ type: 'binary', actuatorId: 'P1.M1.A1', value: true }], else: [] };

test('unit: compileRules with an engine context validates literal rules; unknown PLC is rejected', { skip: SKIP }, () => {
  const { compileRules } = require(path.join(ADD(), 'cp02-semantic.js'));
  const { parseJson } = require(path.join(ADD(), 'canonical-intake.js'));
  const draft = parseJson(workbook(), { selectedSheets: SHEETS });
  const engineConfig = { schemaVersion: 'taaib.engine.config/1', plantId: 'V', modelVersion: 'r1', processAreas: [{ id: 'P1' }],
    machines: [{ id: 'P1.M1', processAreaId: 'P1', ratedCapacity: 0 }], sensors: [{ id: 'P1.M1.S1', machineId: 'P1.M1', value: 0 }],
    actuators: [{ id: 'P1.M1.A1', machineId: 'P1.M1', type: 'binary' }], plcs: [{ id: 'PLC01' }], rules: [] };
  const opts = { engineConfig, sensorTags: ['P1.M1.S1'], actuatorTypes: { 'P1.M1.A1': 'binary' } };
  const s = compileRules(draft, opts);
  const by = Object.fromEntries(s.rules.map((r) => [r.id, r.status]));
  assert.deepEqual(by, { R1: 'validated-ast', R2: 'requires-semantic-translation', R3: 'validated-ast' });
  const noPlc = compileRules(draft, Object.assign({}, opts, { engineConfig: Object.assign({}, engineConfig, { plcs: [] }) }));
  assert.ok(noPlc.diagnostics.some((d) => d.ruleId === 'R1' && d.code === 'ENGINE_AST_REJECTED' && d.severity === 'error'));
  // without engineConfig: unchanged previous behaviour
  assert.ok(compileRules(draft, { actuatorTypes: { 'P1.M1.A1': 'binary' } }).diagnostics.some((d) => d.ruleId === 'R1' && d.code === 'COMPILER_CONTEXT_REQUIRED'));
});

test('wizard gap fixed: preview builds the engine context from the trusted scaffold (counts only in the reply)', { skip: SKIP }, async () => {
  const t = make();
  const c = t.connect(await token('u-tadmin'), { vcppsId: 'V-TADM' });
  const p = await c.stage();
  assert.equal(p.compilerContext.reason, null);
  assert.deepEqual(p.compilerContext.summary, { processAreas: 1, machines: 1, sensors: 2, typedActuators: 0, untypedActuators: 2, typingConflicts: 0, plcs: 1 });
  assert.equal(p.compilerContext.engineConfig, undefined, 'the engine config stays on the server');
  // no approved typing yet: nothing is inferred from the workbook (Actuator_Type_Group/Command_UOM are not used)
  assert.deepEqual(codesFor(p, 'R1'), ['RULE_REVIEW_REQUIRED', 'RULE_SEMANTIC_REVIEW']);
  assert.deepEqual(codesFor(p, 'R3'), ['RULE_REVIEW_REQUIRED', 'RULE_SEMANTIC_REVIEW']);
  assert.ok(p.gate.commitPossible === false);
});

test('review list: blocked rules with narrative, source row, server hash, catalog and undefined priority label', { skip: SKIP }, async () => {
  const t = make();
  const c = t.connect(await token('u-tadmin'), { vcppsId: 'V-TADM' });
  await c.stage();
  const l = await c.ask('ruleReviewList', {});
  assert.equal(l.ok, true, JSON.stringify(l.error));
  assert.equal(l.reviewer.role, 'role:tenant_admin');
  assert.deepEqual(l.rules.items.map((x) => x.ruleId), ['R1', 'R2', 'R3']);
  const r2 = l.rules.items[1];
  assert.equal(r2.narrative.Trigger_Condition, 'IF line temperature is abnormal for too long');
  assert.equal(r2.source.worksheet, 'PLC_NoCode_Logic');
  assert.equal(r2.source.row, 3);
  assert.match(r2.sourceHash, /^[0-9a-f]{64}$/);
  assert.equal(r2.proposal, null, 'no proposal is invented for narrative text');
  assert.deepEqual(l.priorityItems.map((x) => [x.label, x.rules]), [['3', 1]]);
  assert.match(l.priorityItems[0].reason, /^PRIORITY_LABEL_UNDEFINED/);
  const a1 = l.catalog.actuators.find((x) => x.id === 'P1.M1.A1');
  assert.equal(a1.typing, null);
  assert.equal(a1.workbookHint.group, 'Valve', 'workbook columns are shown as hints only');
  assert.deepEqual(l.catalog.sensors.sort(), ['P1.M1.S1', 'P1.M1.S2']);
  assert.equal(t.db.writes.filter((w) => w.name === 'taaib_rule_mappings').length, 0, 'listing writes nothing');
});

test('NEGATIVE: non-admin and unverified (URL fallback) sessions get FORBIDDEN, nothing written', { skip: SKIP }, async () => {
  const t = make();
  const user = t.connect(await token('u-owner'), { vcppsId: 'V-OWN' });
  await user.stage(); // simulation_user may still preview (unchanged import contract)
  for (const [action, extra] of [['ruleReviewList', {}], ['ruleReviewPropose', { kind: 'rule', ruleId: 'R1', ast: AST1, assetTypes: { 'P1.M1.A1': { type: 'binary' } } }], ['ruleReviewDecide', { kind: 'rule', ruleId: 'R1', decision: 'approve', expectedRevision: 1 }]]) {
    const r = await user.ask(action, extra);
    assert.equal(r.ok, false); assert.equal(r.error.code, 'FORBIDDEN');
  }
  const url = t.connect(null, { vcppsId: 'V-TADM', userId: 'u-tadmin' });
  await url.stage();
  const r = await url.ask('ruleReviewList', {});
  assert.equal(r.error.code, 'FORBIDDEN');
  assert.match(r.error.message, /Keycloak-verified/);
  assert.equal(t.db.writes.filter((w) => w.name !== 'taaib_audit_log' || true).filter((w) => w.name === 'taaib_rule_mappings').length, 0);
  assert.ok(t.logs.some((l) => /rule-review: refused perm=role:simulation_user/.test(l)));
});

test('propose -> independent approve (CAS + audit) -> next preview passes; author cannot approve', { skip: SKIP }, async () => {
  const t = make();
  const author = t.connect(await token('u-tadmin'), { vcppsId: 'V-TADM' });
  await author.stage();
  // validation failures write nothing
  let r = await author.ask('ruleReviewPropose', { kind: 'rule', ruleId: 'R1', ast: { ...AST1, when: { ...AST1.when, left: { kind: 'sensor', id: 'P9.X' } } }, assetTypes: { 'P1.M1.A1': { type: 'binary' } } });
  assert.equal(r.error.code, 'UNKNOWN_SENSOR');
  r = await author.ask('ruleReviewPropose', { kind: 'rule', ruleId: 'R1', ast: AST1 });
  assert.equal(r.error.code, 'TYPING_REQUIRED', 'an untyped actuator needs an explicit typing');
  r = await author.ask('ruleReviewPropose', { kind: 'rule', ruleId: 'R1', ast: { ...AST1, then: [{ type: 'percentage', actuatorId: 'P1.M1.A1', value: 150 }] }, assetTypes: { 'P1.M1.A1': { type: 'percentage', min: 0, max: 100, unit: '%' } } });
  assert.equal(r.error.code, 'AST_REJECTED', 'the engine compiler refuses an out-of-range command');
  r = await author.ask('ruleReviewPropose', { kind: 'rule', ruleId: 'R1', ast: { when: 'P1.M1.S1 > 80', then: [] } });
  assert.equal(r.error.code, 'AST_INVALID');
  assert.equal(t.db.writes.filter((w) => w.name === 'taaib_rule_mappings').length, 0);

  r = await author.ask('ruleReviewPropose', { kind: 'rule', ruleId: 'R1', ast: AST1, assetTypes: { 'P1.M1.A1': { type: 'binary' } }, note: 'per P&ID' });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(r.revision, 1);
  const rows = t.db.data.taaib_rule_mappings;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'PROPOSED'); assert.equal(rows[0].approved, false); assert.equal(rows[0].proposedBy, 'u-tadmin');
  assert.match(rows[0].sourceHash, /^[0-9a-f]{64}$/);
  // a second proposal at revision 0 loses the race
  r = await author.ask('ruleReviewPropose', { kind: 'rule', ruleId: 'R1', ast: AST1, assetTypes: { 'P1.M1.A1': { type: 'binary' } }, expectedRevision: 0 });
  assert.equal(r.error.code, 'CONCURRENT_CHANGE');
  // independent review: the author cannot approve
  r = await author.ask('ruleReviewDecide', { kind: 'rule', ruleId: 'R1', decision: 'approve', expectedRevision: 1 });
  assert.equal(r.error.code, 'INDEPENDENT_REVIEW_REQUIRED');
  assert.equal(rows[0].approved, false);

  const reviewer = t.connect(await token('admin-1', SUPER), { vcppsId: 'V-TADM' });
  await reviewer.stage();
  const l = await reviewer.ask('ruleReviewList', {});
  const item = l.rules.items.find((x) => x.ruleId === 'R1');
  assert.equal(item.mapping.canDecide, true); assert.equal(item.mapping.stale, false);
  assert.equal(item.proposal.origin, 'stored-proposal');
  r = await reviewer.ask('ruleReviewDecide', { kind: 'rule', ruleId: 'R1', decision: 'approve', expectedRevision: 1, note: 'checked' });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  assert.equal(r.status, 'APPROVED'); assert.equal(r.revision, 2);
  assert.equal(rows[0].approved, true); assert.equal(rows[0].approvedBy, 'admin-1'); assert.equal(rows[0].revision, 2);
  r = await reviewer.ask('ruleReviewDecide', { kind: 'rule', ruleId: 'R1', decision: 'approve', expectedRevision: 1 });
  assert.equal(r.error.code, 'CONCURRENT_CHANGE');
  const audits = t.db.data.taaib_audit_log.filter((x) => x.kind === 'RULE_MAPPING');
  assert.deepEqual(audits.map((x) => [x.details.op, x.status, x.userId]), [['propose', 'committed', 'u-tadmin'], ['propose', 'rejected', 'u-tadmin'], ['approve', 'committed', 'admin-1']], 'the lost CAS race is audited as rejected');
  assert.ok(!JSON.stringify(audits).includes('abnormal'), 'no narrative text in the audit log');

  // the NEXT preview passes: R1 from the approved mapping, R3 by the strict compiler (A1 now typed)
  const p = await author.stage();
  assert.deepEqual(codesFor(p, 'R1'), []);
  assert.deepEqual(codesFor(p, 'R3'), []);
  assert.deepEqual(codesFor(p, 'R2'), ['RULE_REVIEW_REQUIRED', 'RULE_SEMANTIC_REVIEW']);
  assert.equal(p.compilerContext.summary.typedActuators, 1);
  // nothing activated: no vcpps / draft / approvals writes by review
  assert.deepEqual([...new Set(t.db.writes.map((w) => w.name))].sort(), ['taaib_audit_log', 'taaib_rule_mappings']);
});

test('hash mismatch: an edited workbook row invalidates the approval and a stale proposal cannot be approved', { skip: SKIP }, async () => {
  const t = make();
  const author = t.connect(await token('u-tadmin'), { vcppsId: 'V-TADM' });
  const reviewer = t.connect(await token('admin-1', SUPER), { vcppsId: 'V-TADM' });
  await author.stage();
  assert.equal((await author.ask('ruleReviewPropose', { kind: 'rule', ruleId: 'R1', ast: AST1, assetTypes: { 'P1.M1.A1': { type: 'binary' } } })).ok, true);
  await reviewer.stage();
  assert.equal((await reviewer.ask('ruleReviewDecide', { kind: 'rule', ruleId: 'R1', decision: 'approve', expectedRevision: 1 })).ok, true);
  const edited = workbook({ R1: { Operator_Alert_Text: 'changed text' }, R3: { Operator_Alert_Text: 'changed text' } });
  const p = await author.stage(edited);
  assert.ok(codesFor(p, 'R1').includes('MAPPING_APPROVAL_INVALID'), 'approved AST no longer applies to a changed row');
  // proposal made on the old row, approval attempted on the new row -> STALE_SOURCE
  await author.stage();
  const v3 = (await author.ask('ruleReviewPropose', { kind: 'rule', ruleId: 'R3', ast: { ...AST1, when: { ...AST1.when, op: 'lt', right: { kind: 'number', value: 10 } }, then: [{ type: 'binary', actuatorId: 'P1.M1.A1', value: false }] } })).revision;
  assert.equal(v3, 1);
  await reviewer.stage(edited);
  const l = await reviewer.ask('ruleReviewList', {});
  assert.equal(l.rules.items.find((x) => x.ruleId === 'R3').mapping.stale, true);
  const r = await reviewer.ask('ruleReviewDecide', { kind: 'rule', ruleId: 'R3', decision: 'approve', expectedRevision: 1 });
  assert.equal(r.error.code, 'STALE_SOURCE');
  assert.equal(t.db.data.taaib_rule_mappings.find((x) => x.ruleId === 'R3').approved, false);
});

test('priority labels: not defined by the docs -> explicit review item; approved value makes the label usable', { skip: SKIP }, async () => {
  const t = make();
  const author = t.connect(await token('u-tadmin'), { vcppsId: 'V-TADM' });
  const reviewer = t.connect(await token('admin-1', SUPER), { vcppsId: 'V-TADM' });
  await author.stage();
  let r = await author.ask('ruleReviewPropose', { kind: 'priority', label: 'High', value: 1 });
  assert.equal(r.error.code, 'INVALID_LABEL', 'code-defined labels cannot be changed');
  r = await author.ask('ruleReviewPropose', { kind: 'priority', label: '7', value: 1 });
  assert.equal(r.error.code, 'INVALID_LABEL', 'only labels used by this preview');
  r = await author.ask('ruleReviewPropose', { kind: 'priority', label: '3', value: 1.5 });
  assert.equal(r.error.code, 'INVALID_PRIORITY');
  r = await author.ask('ruleReviewPropose', { kind: 'priority', label: '3', value: 300 });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  await reviewer.stage();
  r = await reviewer.ask('ruleReviewDecide', { kind: 'priority', label: '3', decision: 'approve', expectedRevision: 1 });
  assert.equal(r.status, 'APPROVED');
  // the priority-label record is never read as a rule mapping
  assert.deepEqual(Object.keys(await t.settings.taaibAddendumApprovedRuleMappings({ tenantId: C1, vcppsId: 'V-TADM' })), []);
  assert.deepEqual((await t.settings.taaibAddendumCompilerTyping({ tenantId: C1, vcppsId: 'V-TADM' })).priorities, { 3: 300 });
  const l = await (async () => { await author.stage(); return author.ask('ruleReviewList', {}); })();
  assert.deepEqual(l.priorityItems, [], 'label 3 is mapped now');
  assert.deepEqual(l.rules.items.map((x) => x.ruleId), ['R1', 'R2', 'R3'], 'R2 still needs a typed rule');
  // reject path
  r = await author.ask('ruleReviewPropose', { kind: 'rule', ruleId: 'R1', ast: AST1, assetTypes: { 'P1.M1.A1': { type: 'binary' } } });
  r = await reviewer.ask('ruleReviewDecide', { kind: 'rule', ruleId: 'R1', decision: 'reject', expectedRevision: 1, note: 'wrong threshold' });
  assert.equal(r.status, 'REJECTED');
  assert.equal(t.db.data.taaib_rule_mappings.find((x) => x.ruleId === 'R1').approved, false);
});

test('regression: TAAIB_RULE_REVIEW=off restores the previous wizard behaviour exactly', { skip: SKIP }, async () => {
  const t = make({ TAAIB_RULE_REVIEW: 'off' });
  assert.equal(t.settings.taaibAddendumRuleReview, undefined);
  assert.equal(t.settings.taaibAddendumCompilerTyping, undefined);
  assert.equal(t.node.lastStatus.text, 'host hooks configured');
  const c = t.connect(await token('u-tadmin'), { vcppsId: 'V-TADM' });
  const p = await c.stage();
  assert.equal(p.compilerContext, undefined);
  assert.deepEqual(codesFor(p, 'R1'), ['RULE_REVIEW_REQUIRED', 'RULE_SEMANTIC_REVIEW']);
  const r = await c.ask('ruleReviewList', {});
  assert.equal(r.error.code, 'RULE_REVIEW_NOT_MAPPED');
});

test('regression: a failing typing read never breaks the import preview (falls back to the previous behaviour)', { skip: SKIP }, async () => {
  const t = make();
  t.settings.taaibAddendumCompilerTyping = async () => { throw new Error('mongo down'); };
  // rebuild the gateway node with the failing hook
  const RED = { settings: t.settings, nodes: { createNode(n) { n.on = (ev, fn) => { n.handlers = { [ev]: fn }; }; n.status = () => {}; n.warn = () => {}; }, registerType(_t, C) { RED.C = C; } } };
  require(path.join(ADD(), 'cp05-gateway/node-red.js'))(RED);
  const node = {}; RED.C.call(node, { enabled: true });
  t.node.handlers = node.handlers;
  const c = t.connect(await token('u-tadmin'), { vcppsId: 'V-TADM' });
  const p = await c.stage();
  assert.equal(p.compilerContext, undefined);
  assert.deepEqual(codesFor(p, 'R1'), ['RULE_REVIEW_REQUIRED', 'RULE_SEMANTIC_REVIEW']);
});
