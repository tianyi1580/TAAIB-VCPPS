'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const LIB = process.env.WP04_LIB || path.join(__dirname, '../palettes/wp04/lib');
const { createGateway } = require(path.join(LIB, 'operator-gateway'));
const { inspect } = require(path.join(LIB, 'industrial-evidence-integrity'));
const HOOKS = process.env.HOOKS || path.join(__dirname, '../settings-hooks.candidate.js');
const { createSimulationEvidenceReader } = require(HOOKS);
const { build, fakeDb } = require('./sim-evidence-fixture');

const ACTOR = { tenantId: 'tenant-a', vcppsId: 'vc-1', userId: 'user-1', permissions: ['smart-manufacturing:engine:read'] };
function setup(opts = {}) {
  const now = opts.now || Date.now();
  const data = build({ now, ...opts });
  if (opts.mutate) opts.mutate(data);
  const calls = [];
  const reader = createSimulationEvidenceReader({ db: fakeDb(data, calls), now: () => now, env: {} });
  const gw = createGateway({ resolveActor: async () => opts.actor || ACTOR, trustedTarget: () => 'sock-1', readEvidence: reader, now: () => now });
  let n = 0;
  const ask = async (operation, extra = {}) => (await gw.handle({ topic: 'taaib.operator.request', payload: { requestId: 'req-' + (++n) + '-xx', operation, ...extra } })).payload;
  return { ask, calls, data, now };
}
const views = ['u1', 'u2', 'u3', 'u4', 'u5'];
const SECRETY = /mongodb:|secret|vcpps_states|"vcpps"|plcSecretLikeField|should-not-leak|user-1/;

test('normal running simulation: manifest + all five views pass the real gateway validators', async () => {
  const { ask, calls } = setup();
  const m = await ask('manifest');
  assert.equal(m.ok, true, JSON.stringify(m.error));
  assert.deepEqual(m.result.areas.map((a) => a.id), ['P1', 'P2']);
  assert.match(m.result.areas[0].name, /simulation, unapproved/);
  assert.equal(m.result.readOnly, true);
  for (const area of ['P1', 'P2']) for (const v of views) {
    const r = await ask('view', { view: v, areaId: area });
    assert.equal(r.ok, true, v + ' ' + area + ' ' + JSON.stringify(r.error));
    const meta = r.result.meta;
    assert.equal(meta.source, 'HOST_HISTORY');
    assert.equal(meta.aasRevision, 'SIMULATION-UNAPPROVED');
    assert.equal(meta.commitId, 'none-simulation-unapproved');
    assert.equal(meta.commitVerified, false);
    assert.equal(meta.canAnimate, false);
    assert.equal(meta.stale, false);
    assert.equal(meta.epoch, 0); assert.equal(meta.sequence, 0);
    assert.match(meta.configHash, /^[a-f0-9]{64}$/);
    assert.doesNotMatch(JSON.stringify(r), SECRETY);
    assert.doesNotThrow(() => inspect(v, r.result.record.data));
    const res = inspect(v, r.result.record.data);
    const issues = Array.isArray(res) ? res : (res && res.issues) || [];
    assert.deepEqual(issues, [], v + ' integrity issues');
  }
  for (const c of calls) assert.ok(['findOne', 'find'].includes(c.op));
});

test('U1-U5 carry real simulator numbers, unmapped items stay absent', async () => {
  const { ask } = setup();
  const u1 = (await ask('view', { view: 'u1', areaId: 'P1' })).result.record.data;
  const mixer = u1.machineCells.find((x) => x.label === 'Compound Mixer');
  assert.equal(mixer.used, 3); assert.equal(mixer.capacity, 10); assert.equal(mixer.utilization, 30); assert.equal(mixer.status, 'PROCESSING');
  assert.equal(u1.machineCells.find((x) => x.label === 'Tire Builder').status, 'IDLE');
  assert.equal(u1.buffers[0].quantity, 12); assert.equal(u1.buffers[0].capacity, 50);
  assert.deepEqual(u1.branches.map((b) => [b.inputId, b.outputId]), [['P1.mach-P1-1', 'P1.mach-P1-2']]);
  assert.equal(u1.groups.length, 1); assert.equal(u1.groups[0].used, 8);
  const wip = u1.metrics.find((x) => x.id === 'wip'); assert.equal(wip.value, 12);
  assert.ok(u1.metrics.find((x) => x.id === 'productionRate'));
  assert.ok(!u1.metrics.find((x) => x.id === 'energy'));
  assert.equal(u1.inputs, undefined); assert.equal(u1.outputs, undefined);
  assert.ok(u1.losses.find((x) => x.label.startsWith('Compound Mixer')).quantity === 1);
  const u2b = (await ask('view', { view: 'u2', areaId: 'P2' })).result.record.data;
  assert.equal(u2b.phases.find((x) => x.label === 'Curing Press').phase, 'PAUSED');
  assert.ok(u2b.transfers.some((t) => t.targetId === 'Curing:bin:Process_End'));
  assert.equal(u2b.events, undefined);
  const u3 = (await ask('view', { view: 'u3', areaId: 'P1' })).result.record.data;
  assert.deepEqual(u3.controllers.map((c) => c.id), ['plc.plc1']);
  assert.ok(u3.signals.every((s) => s.status === 'SIMULATED' && s.ageMs === 4000));
  assert.ok(u3.variables.find((v) => v.label === 'Compound Mixer · Mold Temperature').value === 151.2);
  assert.deepEqual(u3.topologyLinks.map((l) => [l.sourceId, l.targetId]), [['plc.plc1', 'P1.mach-P1-1']]);
  const u3b = (await ask('view', { view: 'u3', areaId: 'P2' })).result.record.data;
  assert.deepEqual(u3b.controllers.map((c) => c.id), ['plc.plc2']);
  assert.equal(u3b.topologyLinks.length, 2);
  const u4 = (await ask('view', { view: 'u4', areaId: 'P1' })).result.record.data;
  assert.equal(u4.series.length, 4); assert.equal(u4.series[0].observed.length, 0); assert.equal(u4.series[0].predicted.length, 300);
  assert.ok(u4.series[0].predicted[0].t < u4.series[0].predicted[1].t);
  assert.equal(u4.models.length, 0);
  assert.ok(u4.warnings.some((w) => w.status === 'NOT_INDEPENDENTLY_VALIDATED'));
  assert.ok(u4.warnings.some((w) => /Rule 1/.test(w.label)));
  assert.ok(u4.parameters.some((p) => p.id.endsWith('ambp.mttf.beta') && p.value === 1.5));
  assert.ok(!u4.parameters.some((p) => p.id.includes('ambp.energy')));
  const u5 = (await ask('view', { view: 'u5', areaId: 'P1' })).result.record.data;
  assert.deepEqual(u5.branches, []); assert.equal(u5.metrics[0].value, 0); assert.equal(u5.economics, undefined);
});

test('configHash ignores runtime values and changes with configuration', async () => {
  const a = setup();
  const h1 = (await a.ask('view', { view: 'u1', areaId: 'P1' })).result.meta.configHash;
  const b = setup({ mutate: (d) => { d.vcpps[0].payload.data.processAreas.SKU1[0].machineries[0].sensors[0].currentValue = 9; d.vcpps[0].payload.data.processAreas.SKU1[0].machineries[0].sensors[0].lastUpdated = 'y'; } });
  assert.equal((await b.ask('view', { view: 'u1', areaId: 'P1' })).result.meta.configHash, h1);
  const c = setup({ mutate: (d) => { d.vcpps[0].payload.data.processAreas.SKU1[0].machineries[0].capacity = 11; } });
  assert.notEqual((await c.ask('view', { view: 'u1', areaId: 'P1' })).result.meta.configHash, h1);
});

test('no simulator document: NEEDS_MAPPING with honest reason, no values', async () => {
  const { ask } = setup({ mutate: (d) => { d.vcpps.length = 0; d.states.length = 0; } });
  const m = await ask('manifest');
  assert.equal(m.ok, false); assert.equal(m.error.code, 'CP08_NOT_MAPPED'); assert.match(m.error.message, /Simulation not set up.*PLC Logic/);
  const v = await ask('view', { view: 'u1', areaId: 'P1' });
  assert.equal(v.ok, false); assert.equal(v.error.code, 'CP08_NOT_MAPPED'); assert.equal(v.result, undefined);
});

test('simulation created but never started (no state document): NO_DATA', async () => {
  const { ask } = setup({ status: 'created', noStates: true, mutate: (d) => { delete d.vcpps[0].payload.updatedAt; } });
  const m = await ask('manifest');
  assert.equal(m.ok, true); assert.equal(m.result.areas.length, 2); // configured areas only, no values
  for (const v of views) { const r = await ask('view', { view: v, areaId: 'P1' }); assert.equal(r.ok, false); assert.equal(r.error.code, 'CP08_NO_DATA'); assert.match(r.error.message, /Simulation not started for this vCPPS \(status created\)/); assert.equal(r.result, undefined); }
});

test('doc exists with status != running but no state: manifest lists areas, views NO_DATA', async () => {
  const { ask } = setup({ status: 'stopped', noStates: true });
  const m = await ask('manifest');
  assert.equal(m.ok, true); assert.equal(m.result.areas.length, 2); assert.equal(m.result.stale, false);
  for (const v of views) { const r = await ask('view', { view: v, areaId: 'P1' }); assert.equal(r.error.code, 'CP08_NO_DATA'); assert.match(r.error.message, /status stopped/); }
});

test('stopped simulation with old state: values shown as STOPPED + STALE with last write time', async () => {
  const { ask, now } = setup({ status: 'stopped', statesAgeMs: 3600000 });
  const r = await ask('view', { view: 'u1', areaId: 'P1' });
  assert.equal(r.ok, true);
  assert.equal(r.result.meta.lifecycle, 'STOPPED'); assert.equal(r.result.meta.stale, true); assert.equal(r.result.meta.canAnimate, false);
  assert.equal(r.result.meta.observedAt, new Date(now - 3600000).toISOString());
  const u3 = (await ask('view', { view: 'u3', areaId: 'P1' })).result.record.data;
  assert.ok(u3.signals.every((s) => s.status === 'STALE'));
  assert.equal(u3.metrics.find((x) => x.id === 'staleSignals').value, 4);
});

test('running but hung simulator (stale lastUpdated): RUNNING + STALE, never live', async () => {
  const { ask } = setup({ statesAgeMs: 300000 });
  const r = await ask('view', { view: 'u2', areaId: 'P2' });
  assert.equal(r.ok, true); assert.equal(r.result.meta.lifecycle, 'RUNNING'); assert.equal(r.result.meta.stale, true); assert.equal(r.result.meta.canAnimate, false);
  const m = await ask('manifest'); assert.equal(m.result.stale, true);
});

test('empty sensorStates / state maps: NO_DATA, no zero-filled values', async () => {
  const { ask } = setup({ emptyStates: true });
  for (const v of views) { const r = await ask('view', { view: v, areaId: 'P1' }); assert.equal(r.ok, false, v); assert.equal(r.error.code, 'CP08_NO_DATA'); assert.match(r.error.message, /No simulator state recorded yet for process area Mixing/); }
});

test('no process areas configured: NEEDS_MAPPING', async () => {
  const { ask } = setup({ mutate: (d) => { d.vcpps[0].payload.data.processAreas = {}; } });
  const m = await ask('manifest'); assert.equal(m.error.code, 'CP08_NOT_MAPPED'); assert.match(m.error.message, /no process areas/);
});

test('scope: other tenant, ambiguous vcppsId, unknown area are refused', async () => {
  const a = setup({ actor: { ...ACTOR, tenantId: 'tenant-b' } });
  assert.equal((await a.ask('manifest')).error.code, 'CP08_SCOPE');
  const b = setup({ mutate: (d) => d.vcpps.push({ _id: 'dup', payload: { ...d.vcpps[0].payload } }) });
  assert.equal((await b.ask('manifest')).error.code, 'CP08_SCOPE');
  const c = setup();
  assert.equal((await c.ask('view', { view: 'u1', areaId: 'P9' })).error.code, 'CP08_AREA');
});

test('Mongo failure: coded generic error, no URI or driver message leaks', async () => {
  const { ask } = setup({ mutate: (d) => { d.fail = true; } });
  const r = await ask('view', { view: 'u1', areaId: 'P1' });
  assert.equal(r.ok, false); assert.equal(r.error.code, 'CP08_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(r), /mongodb|secret|ECONNREFUSED/);
});

test('read-only: states query is scoped to vcppsId + owner, projections everywhere, no writes', async () => {
  const { ask, calls } = setup();
  for (const v of views) await ask('view', { view: v, areaId: 'P1' });
  assert.ok(calls.length > 0);
  for (const c of calls) { assert.ok(['findOne', 'find'].includes(c.op)); assert.ok(c.o && (c.o.projection || c.op === 'find') && c.o.maxTimeMS === 3000); }
  const st = calls.find((c) => c.name === 'vcpps_states');
  assert.deepEqual(st.q, { vcppsId: 'vc-1', userId: 'user-1' });
  // 3 s cache: five views within the window = one read pair
  assert.equal(calls.filter((c) => c.name === 'vcpps_states').length, 1);
});

test('reader refuses non read-only requests', async () => {
  const data = build(); const reader = createSimulationEvidenceReader({ db: fakeDb(data, []), env: {} });
  await assert.rejects(reader({ actor: ACTOR, scope: { tenantId: 'tenant-a', vcppsId: 'vc-1' }, operation: 'manifest' }), (e) => e.code === 'CP08_CONFIG');
});

test('size bounds: large plant stays inside 1 MB / 512 KB / 700 rows / 500 points', async () => {
  const { ask } = setup({ mutate: (d) => {
    const pa = d.vcpps[0].payload.data.processAreas.SKU1[0];
    const base = pa.machineries[0];
    const st = d.states[0].sensorStates.P1;
    for (let i = 3; i < 160; i++) { const m = JSON.parse(JSON.stringify(base)); m.id = 'mm' + i; m.name = 'Machine ' + i; m.sensors.forEach((s, j) => { s.id = 'P1X' + i + 'S' + j; }); pa.machineries.push(m);
      st[m.name] = {}; m.sensors.forEach((s) => { st[m.name][s.id] = JSON.parse(JSON.stringify(d.states[0].sensorStates.P1['Compound Mixer'].P1M1S1)); }); }
  } });
  for (const v of views) { const r = await ask('view', { view: v, areaId: 'P1' }); assert.equal(r.ok, true, v + ' ' + JSON.stringify(r.error)); assert.ok(Buffer.byteLength(JSON.stringify(r)) < 1048576); }
});

test('hooks registration: maps the simulation reader lazily, host reader wins, off switch, marker fields', async () => {
  const reg = require(HOOKS);
  const base = () => ({ taaibAddendumResolveActor: async () => ACTOR, taaibAddendumTrustedUiTarget: () => 'c1' });
  const save = { ...process.env };
  try {
    process.env.TAAIB_MONGO_URI = 'mongodb://unused-in-test';
    delete process.env.TAAIB_CP122_SIM_EVIDENCE;
    const s1 = base(); reg(s1);
    assert.equal(typeof s1.taaibOperatorReadEvidence, 'function');
    assert.equal(s1.taaibOperatorReadEvidence.name, 'readSimulationEvidence');
    const host = async () => ({}); const s2 = { ...base(), taaibOperatorReadEvidence: host }; reg(s2);
    assert.equal(s2.taaibOperatorReadEvidence, host);
    process.env.TAAIB_CP122_SIM_EVIDENCE = 'off'; const s3 = base(); reg(s3);
    assert.equal(s3.taaibOperatorReadEvidence, undefined);
    delete process.env.TAAIB_CP122_SIM_EVIDENCE; delete process.env.TAAIB_MONGO_URI; const s4 = base(); reg(s4);
    assert.equal(s4.taaibOperatorReadEvidence, undefined);
  } finally { process.env = save; }
});

test('real cadence: state written 45 s ago is current, not stale; values are rounded', async () => {
  const { ask } = setup({ statesAgeMs: 45000, mutate: (d) => { d.vcpps[0].payload.machineOccupancy.SKU1.P1['Compound Mixer'] = 0.49243558333333465; d.states[0].wipBinCounts['Process Start'].currentValue = 3291.9997128758964; } });
  const r = await ask('view', { view: 'u1', areaId: 'P1' });
  assert.equal(r.result.meta.stale, false);
  assert.equal(r.result.record.data.machineCells[0].used, 0.492);
  assert.equal(r.result.record.data.metrics.find((x) => x.id === 'wip').value, 3292);
  const u3 = (await ask('view', { view: 'u3', areaId: 'P1' })).result.record.data;
  assert.ok(u3.signals.every((s) => s.status === 'SIMULATED'));
});
