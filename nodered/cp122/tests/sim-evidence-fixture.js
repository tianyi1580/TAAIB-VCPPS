'use strict';
// Run: node --test nodered/cp122/tests/*.test.js   (Node >= 18; no dependencies, no network, no Mongo)
// Realistic simulator documents built from the read-only shape probes on .82
// (diag jobs 18103463075 / 18103510987). Values are invented test numbers.
function hist(n, now, stepMs, f) { const a = []; for (let i = 0; i < n; i++) a.push({ value: f(i), timestamp: new Date(now - i * stepMs).toISOString() }); return a; }
function machine(pa, i, name, extra) {
  const id = 'M' + i;
  return Object.assign({
    id: 'mach-' + pa + '-' + i, name, capacity: 10, process: 'proc',
    sensors: [
      { id: pa + id + 'S1', name: 'Mold Temperature', type: 'temperature', unit: '°C', range: [0, 200], frequency: 1, value: 150, minRange: 0, maxRange: 200, randomness: 1, errorRate: 0, currentValue: 151.2, lastUpdated: 'x', linkedActuator: pa + id + 'A1' },
      { id: pa + id + 'S2', name: 'Speed', type: 'speed', unit: 'rpm', range: [0, 100], currentValue: 40, lastUpdated: 'x' },
    ],
    actuators: [{ id: pa + id + 'A1', name: 'Valve', type: 'valve', unit: '', currentValue: 1, lastUpdated: 'x' }],
    inputSources: [], outputDestinations: [],
    mbpConfig: {}, ambp: { mttf: { enabled: true, distribution: 'weibull', beta: 1.5, eta: 1000, lambda: 0 }, energy: { enabled: false, distribution: 'normal', mean: 5, stdDev: 1 } },
    randomness: 0.1, errorRate: 0.02, isGrouped: false, groupWith: '', batchSize: 1,
  }, extra || {});
}
function build({ now = Date.now(), status = 'running', statesAgeMs = 4000, emptyStates = false, noStates = false, tenantId = 'tenant-a', vcppsId = 'vc-1', userId = 'user-1' } = {}) {
  const P1 = { id: 'P1', name: 'Mixing', skuName: 'SKU1', skuDisplayName: 'Tire A', isContinuous: false, wipBinCapacity: 50, outputType: 'discrete',
    machineries: [
      machine('P1', 1, 'Compound Mixer', { inputSources: [{ type: 'wipBin', name: 'Process Start', processArea: 'Mixing' }], outputDestinations: [{ type: 'machine', name: 'Tire Builder', processArea: 'Mixing' }] }),
      machine('P1', 2, 'Tire Builder', { inputSources: [{ type: 'machine', name: 'Compound Mixer', processArea: 'Mixing' }], outputDestinations: [{ type: 'machine', name: 'Curing Press', processArea: 'Curing' }], isGrouped: true, groupWith: 'G1' }),
    ], skuData: {}, wipBins: [{ name: 'Process Start', type: 'input', capacity: 50 }] };
  const P2 = { id: 'P2', name: 'Curing', skuName: 'SKU1', skuDisplayName: 'Tire A', isContinuous: false, wipBinCapacity: 50, outputType: 'discrete',
    machineries: [
      machine('P2', 1, 'Curing Press', { outputDestinations: [{ type: 'machine', name: 'Inspection Station', processArea: 'Curing' }] }),
      machine('P2', 2, 'Inspection Station', { outputDestinations: [{ type: 'wipBin', name: 'Process End', processArea: 'Curing' }] }),
    ], skuData: {}, wipBins: [{ name: 'Process End', type: 'input', capacity: 500 }] };
  const payload = {
    userId, companyId: 'N/A', tenantId, vcppsId, userFriendlyName: 'Plant', status, activeSku: 'SKU1', updatedAt: new Date(now - 60000).toISOString(),
    skuProduction: { SKU1: { total: 120, dailyTotal: 30, defects: 4, dailyTarget: 100 } },
    data: { processAreas: { SKU1: [P1, P2], SKU2: [P1, P2] }, plcs: [{ id: 'plc1', type: 'Siemens', name: 'PLC 1', productionAreas: ['P1'], skus: ['SKU1'], protocol: 'Profinet' }, { id: 'plc2', type: 'Siemens', name: 'PLC 2', productionAreas: ['Curing'], skus: ['SKU1'], protocol: 'Profinet' }] },
    plcLogic: [{ id: 1, conditions: [{ processArea: 'Mixing', machine: 'Compound Mixer', sensor: 'P1M1S1', comparison: '>', value: 100 }], actions: [{ processArea: 'Mixing', machine: 'Compound Mixer', actuator: 'P1M1A1', command: 'ON', safetyInterlock: '' }], sku: 'SKU1', plc: 'plc1' },
      { id: 2, conditions: [{ processArea: 'Curing', machine: 'Curing Press', sensor: 'P2M1S1', comparison: '<', value: 50 }], actions: [{ processArea: 'Curing', machine: 'Inspection Station', actuator: 'P2M2A1', command: 'OFF' }], sku: 'SKU1', plc: 'PLC 2' }],
    wipBinCounts: { 'Process Start': 12, 'Process End': 80 },
    defectStatus: { SKU1: { P1: { 'Compound Mixer': { count: 1, lastSku: 'SKU1' }, 'Tire Builder': { count: 0 } }, P2: { 'Curing Press': { count: 2 }, 'Inspection Station': { count: 1 } } } },
    machineOccupancy: { SKU1: { P1: { 'Compound Mixer': 3, 'Tire Builder': 8 }, P2: { 'Curing Press': 5, 'Inspection Station': 0 } } },
    workProgress: { SKU1: { P1: { 'Compound Mixer': 0.5, 'Tire Builder': 0 }, P2: { 'Curing Press': 0.2, 'Inspection Station': 0 } } },
    productionCounts: { SKU1: { P1: { 'Compound Mixer': { count: 40, unit: 'units', mode: 'discrete' }, 'Tire Builder': 38 }, P2: { 'Curing Press': 30, 'Inspection Station': 29 } } },
    pausedMachines: ['Curing.Curing Press'],
    ruleWarnings: { selfLoopCount: 1, selfLoops: [{ ruleId: 1, sku: 'SKU1', processArea: 'Mixing', machine: 'Compound Mixer', sensor: 'P1M1S1', actuator: 'P1M1A1' }] },
    simulationTime: 12345,
    // fields the reader must not need/return
    plcSecretLikeField: 'should-not-leak',
  };
  const last = now - statesAgeMs;
  const s = (cv, unit, n) => ({ currentValue: cv, unit, history: hist(n || 300, last, 5000, (i) => cv - i * 0.01) });
  const c = (cv) => ({ currentValue: cv, history: hist(200, last, 5000, (i) => Math.max(0, cv - Math.floor(i / 10))) });
  const states = noStates ? null : emptyStates ? { userId, vcppsId, createdAt: 'x', lastUpdated: new Date(last).toISOString(), sensorStates: {}, actuatorStates: {}, productionCounts: {}, defectStatus: {}, wipBinCounts: {} } : {
    userId, vcppsId, createdAt: 'x', lastUpdated: new Date(last).toISOString(),
    sensorStates: { P1: { 'Compound Mixer': { P1M1S1: s(151.2, '°C'), P1M1S2: s(40, 'rpm') }, 'Tire Builder': { P1M2S1: s(12, 'mm'), P1M2S2: s(300, 'N') } },
      P2: { 'Curing Press': { P2M1S1: s(170, '°C'), P2M1S2: s(15, 'bar') }, 'Inspection Station': { P2M2S1: s(1, 'mm'), P2M2S2: s(99, '%') } } },
    actuatorStates: { P1: { 'Compound Mixer': { P1M1A1: { currentValue: 1, unit: '', history: [] } }, 'Tire Builder': { P1M2A1: { currentValue: 0, unit: '', history: [] } } },
      P2: { 'Curing Press': { P2M1A1: { currentValue: 1, unit: '', history: [] } }, 'Inspection Station': { P2M2A1: { currentValue: 0, unit: '', history: [] } } } },
    productionCounts: { SKU1: { P1: { 'Compound Mixer': c(40), 'Tire Builder': c(38) }, P2: { 'Curing Press': c(30), 'Inspection Station': c(29) } } },
    defectStatus: { SKU1: { P1: { 'Compound Mixer': { currentValue: 1, history: [], lastSku: 'SKU1' }, 'Tire Builder': { currentValue: 0, history: [] } }, P2: { 'Curing Press': { currentValue: 2, history: [] }, 'Inspection Station': { currentValue: 1, history: [] } } } },
    wipBinCounts: { 'Process Start': c(12), 'Process End': c(80) },
  };
  return { vcpps: [{ _id: 'oid-' + vcppsId, payload }], states: states ? [states] : [] };
}
// Minimal read-only Mongo double. Records every call; any write method throws.
function fakeDb(data, calls) {
  const get = (o, path) => path.split('.').reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o);
  const match = (doc, q) => Object.entries(q).every(([k, v]) => get(doc, k) === v);
  const project = (doc, p) => {
    if (!p) return doc;
    const incl = Object.entries(p).filter(([, v]) => v === 1).map(([k]) => k);
    if (!incl.length) { const o = { ...doc }; for (const [k, v] of Object.entries(p)) if (v === 0) delete o[k]; return o; }
    const out = {}; if (p._id !== 0 && doc._id !== undefined) out._id = doc._id;
    for (const k of incl) { const v = get(doc, k); if (v === undefined) continue; const parts = k.split('.'); let o = out; for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]] = o[parts[i]] || {}; o[parts[parts.length - 1]] = JSON.parse(JSON.stringify(v)); }
    return out;
  };
  const col = (name) => {
    const rows = name === 'vcpps' ? data.vcpps : name === 'vcpps_states' ? data.states : null;
    if (!rows) throw new Error('unexpected collection ' + name);
    const deny = (m) => () => { throw new Error('WRITE ATTEMPT ' + m); };
    return {
      findOne: async (q, o) => { calls.push({ name, op: 'findOne', q, o }); if (data.fail) throw Object.assign(new Error('connect ECONNREFUSED mongodb://user:secret@host'), { name: 'MongoServerSelectionError' }); const d = rows.find((r) => match(r, q)); return d ? project(d, o && o.projection) : null; },
      find: (q, o) => { calls.push({ name, op: 'find', q, o }); let lim = 0; const cur = { limit: (n) => { lim = n; return cur; }, toArray: async () => { if (data.fail) throw Object.assign(new Error('connect ECONNREFUSED mongodb://user:secret@host'), { name: 'MongoServerSelectionError' }); return rows.filter((r) => match(r, q)).slice(0, lim || undefined).map((d) => project(d, o && o.projection)); } }; return cur; },
      insertOne: deny('insertOne'), updateOne: deny('updateOne'), updateMany: deny('updateMany'), deleteOne: deny('deleteOne'), deleteMany: deny('deleteMany'), replaceOne: deny('replaceOne'), createIndex: deny('createIndex'), bulkWrite: deny('bulkWrite'), findOneAndUpdate: deny('findOneAndUpdate'), aggregate: deny('aggregate'),
    };
  };
  return { collection: col };
}
module.exports = { build, fakeDb };
