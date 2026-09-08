/**
 * After industry-starter Create Simulation (start-simulation), copy Smart
 * Manufacturing extras from the golden vCPPS onto the customer vCPPS.
 * Same outcome as Prefill + Save Final in PLC Logic, without the UI.
 * Save Final also sets payload.status = running so Node-RED's cyclic
 * inject (Filter Status Running) starts ticking without another click.
 *
 * Golden must already have submit-logic saved (non-empty plcLogic).
 */
const Vcpps = require('../../models/Vcpps');
const SimulationHistory = require('../../models/SimulationHistory');

const SENSOR_SM_FIELDS = [
  'behaviorType',
  'linkedActuator',
  'linkFunction',
  'linkParams',
  'timePattern',
  'timeParams',
  'constantValue',
  'randomness',
  'errorRate',
  'enableFaults',
  'faultProbability',
  'faultType',
  'faultParams',
  'from',
  'to',
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function smartManufacturingStatusFromPayload(payload) {
  const ruleCount = Array.isArray(payload?.plcLogic) ? payload.plcLogic.length : 0;
  const configured = ruleCount > 0;
  return {
    nodeRedConfigured: configured,
    nodeRedRuleCount: ruleCount,
    nodeRedStatus: configured ? 'ready' : 'missing',
  };
}

async function getSmartManufacturingStatus(simulationSMID) {
  if (!String(simulationSMID || '').trim()) {
    return smartManufacturingStatusFromPayload(null);
  }
  const doc = await findLatestVcppsBySimulationSMID(simulationSMID);
  return smartManufacturingStatusFromPayload(unwrapVcppsPayload(doc));
}

async function attachSmartManufacturingStatus(templates = []) {
  return Promise.all(
    (templates || []).map(async (template) => ({
      ...template,
      ...(await getSmartManufacturingStatus(template.sourceSimulationSMID)),
    }))
  );
}

function unwrapVcppsPayload(doc) {
  if (!doc) return null;
  const p = doc.payload;
  if (!p || typeof p !== 'object') return null;
  if (p.payload && typeof p.payload === 'object' && (p.payload.vcppsId || p.payload.data || p.payload.plcLogic)) {
    return p.payload;
  }
  return p;
}

function simulationSmidQuery(smid) {
  const id = String(smid || '').trim();
  if (!id) return null;
  return {
    $or: [
      { 'payload.simulationSMID': id },
      { 'payload.payload.simulationSMID': id },
    ],
  };
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function overlaySensors(liveSensors = [], goldenSensors = []) {
  goldenSensors.forEach((gs) => {
    const ls = liveSensors.find((s) => s.name === gs.name || (s.id && gs.id && s.id === gs.id));
    if (!ls) return;
    SENSOR_SM_FIELDS.forEach((field) => {
      if (gs[field] !== undefined) ls[field] = cloneJson(gs[field]);
    });
  });
}

function overlayActuators(liveActuators = [], goldenActuators = []) {
  goldenActuators.forEach((ga) => {
    const la = liveActuators.find((a) => a.name === ga.name || (a.id && ga.id && a.id === ga.id));
    if (!la) return;
    if (ga.motionType != null) la.motionType = ga.motionType;
    if (ga.motionParams != null) la.motionParams = cloneJson(ga.motionParams);
    if (ga.from !== undefined) la.from = ga.from;
    if (ga.to !== undefined) la.to = ga.to;
  });
}

function overlayMachines(liveMachines = [], goldenMachines = []) {
  goldenMachines.forEach((gm) => {
    const lm = liveMachines.find((m) => m.name === gm.name || (m.id && gm.id && m.id === gm.id));
    if (!lm) return;
    if (gm.capacity != null) lm.capacity = gm.capacity;
    if (gm.isGrouped != null) lm.isGrouped = gm.isGrouped;
    if (gm.groupWith != null) lm.groupWith = gm.groupWith;
    if (gm.batchSize != null) lm.batchSize = gm.batchSize;
    if (Array.isArray(gm.inputSources)) lm.inputSources = cloneJson(gm.inputSources);
    if (Array.isArray(gm.outputDestinations)) lm.outputDestinations = cloneJson(gm.outputDestinations);
    if (gm.ambp) lm.ambp = cloneJson(gm.ambp);
    if (gm.mbpConfig) lm.mbpConfig = cloneJson(gm.mbpConfig);
    overlaySensors(lm.sensors || [], gm.sensors || []);
    overlayActuators(lm.actuators || [], gm.actuators || []);
  });
}

function overlayProcessAreas(customerAreas = {}, goldenAreas = {}) {
  const out = customerAreas && typeof customerAreas === 'object' ? customerAreas : {};
  Object.entries(goldenAreas || {}).forEach(([sku, goldenPas]) => {
    const livePas = out[sku];
    if (!Array.isArray(livePas) || !Array.isArray(goldenPas)) return;
    goldenPas.forEach((gpa) => {
      const lpa = livePas.find((a) => a.id === gpa.id || a.name === gpa.name);
      if (!lpa) return;
      if (gpa.outputType) lpa.outputType = gpa.outputType;
      if (gpa.isContinuous != null) lpa.isContinuous = gpa.isContinuous;
      if (gpa.wipBinCapacity != null) lpa.wipBinCapacity = gpa.wipBinCapacity;
      if (gpa.skuName) lpa.skuName = gpa.skuName;
      if (gpa.skuDisplayName) lpa.skuDisplayName = gpa.skuDisplayName;
      if (gpa.skuData) lpa.skuData = { ...(lpa.skuData || {}), ...cloneJson(gpa.skuData) };
      if (Array.isArray(gpa.wipBins)) lpa.wipBins = cloneJson(gpa.wipBins);
      overlayMachines(lpa.machineries || lpa.machinaries || [], gpa.machineries || gpa.machinaries || []);
    });
  });
  return out;
}

function overlaySkuProduction(customerProd = {}, goldenProd = {}) {
  const out = { ...(customerProd || {}) };
  Object.entries(goldenProd || {}).forEach(([sku, row]) => {
    if (!row || typeof row !== 'object') return;
    const live = out[sku] || {};
    out[sku] = {
      ...live,
      volume: row.volume ?? row.minimumSimulationVolume ?? live.volume,
      dailyVolume: row.dailyVolume ?? row.dailyMinimumVolume ?? live.dailyVolume,
      minimumSimulationVolume: row.minimumSimulationVolume ?? row.volume ?? live.minimumSimulationVolume,
      dailyMinimumVolume: row.dailyMinimumVolume ?? row.dailyVolume ?? live.dailyMinimumVolume,
      maximumSimulationVolume: row.maximumSimulationVolume ?? row.volume ?? live.maximumSimulationVolume,
      defaultPercentage: row.defaultPercentage ?? live.defaultPercentage,
    };
  });
  return out;
}

function assertGoldenHasSmartManufacturing(goldenPayload) {
  const rules = goldenPayload?.plcLogic;
  if (!Array.isArray(rules) || rules.length === 0) {
    const err = new Error(
      'Golden starter has no Smart Manufacturing config. Open PLC Logic, Prefill all tabs, then Save Final Configuration before marking it active.'
    );
    err.code = 'GOLDEN_SM_MISSING';
    throw err;
  }
}

function overlaySmartManufacturing(customerPayload, goldenPayload) {
  assertGoldenHasSmartManufacturing(goldenPayload);
  const customer = customerPayload && typeof customerPayload === 'object' ? customerPayload : {};
  const golden = goldenPayload;
  if (!customer.data) customer.data = {};
  customer.plcLogic = cloneJson(golden.plcLogic);
  customer.skuSwitchingMode = golden.skuSwitchingMode || customer.skuSwitchingMode || 'total';
  if (golden.data?.communicationProtocol) {
    customer.data.communicationProtocol = golden.data.communicationProtocol;
    customer.communicationProtocol = golden.data.communicationProtocol;
  } else if (golden.communicationProtocol) {
    customer.data.communicationProtocol = golden.communicationProtocol;
    customer.communicationProtocol = golden.communicationProtocol;
  }
  customer.data.processAreas = overlayProcessAreas(
    customer.data.processAreas || {},
    golden.data?.processAreas || {}
  );
  if (golden.data?.plcs && (!Array.isArray(customer.data.plcs) || customer.data.plcs.length === 0)) {
    customer.data.plcs = cloneJson(golden.data.plcs);
  }
  customer.skuProduction = overlaySkuProduction(customer.skuProduction, golden.skuProduction);
  if (golden.userFriendlyName && !customer.userFriendlyName) {
    customer.userFriendlyName = golden.userFriendlyName;
  }
  customer.updatedAt = new Date();
  return customer;
}

async function findLatestVcppsBySimulationSMID(simulationSMID) {
  const query = simulationSmidQuery(simulationSMID);
  if (!query) return null;
  return Vcpps.findOne(query).sort({ _id: -1 });
}

async function waitForVcppsBySimulationSMID(simulationSMID, { timeoutMs, intervalMs } = {}) {
  const maxMs = Number(timeoutMs || process.env.INDUSTRY_STARTER_SM_TIMEOUT_MS || 120000);
  const step = Number(intervalMs || 2000);
  const started = Date.now();
  while (Date.now() - started <= maxMs) {
    const doc = await findLatestVcppsBySimulationSMID(simulationSMID);
    if (doc && unwrapVcppsPayload(doc)) return doc;
    await sleep(step);
  }
  const err = new Error(`Customer vCPPS not found for simulationSMID ${simulationSMID} after start-simulation`);
  err.code = 'CUSTOMER_VCPPS_MISSING';
  throw err;
}

function writePayload(doc, nextPayload) {
  const p = doc.payload;
  if (p?.payload && typeof p.payload === 'object' && (p.payload.vcppsId || p.payload.data)) {
    p.payload = nextPayload;
  } else {
    doc.payload = nextPayload;
  }
  doc.markModified('payload');
}

/**
 * Handle Commit vCPPS sets status running and resets the clock.
 * Already-running plants keep actualTime so a second Run click is idempotent.
 */
function markPayloadRunning(payload) {
  if (!payload || typeof payload !== 'object') {
    const err = new Error('Customer vCPPS payload missing');
    err.code = 'CUSTOMER_VCPPS_MISSING';
    throw err;
  }
  const current = String(payload.status || '').trim().toLowerCase();
  const alreadyRunning = current === 'running';
  if (!alreadyRunning) {
    payload.status = 'running';
    payload.actualTime = 0;
    payload.updatedAt = new Date();
  }
  return { alreadyRunning, status: payload.status };
}

async function syncSimulationHistoryRunning(simulationSMID, companyId) {
  const id = String(simulationSMID || '').trim();
  if (!id) return { matched: 0 };
  const filter = { simulationSMID: id };
  if (companyId) filter.companyID = String(companyId);
  const result = await SimulationHistory.updateMany(filter, { $set: { status: 'running' } });
  return { matched: result.matchedCount || result.n || 0 };
}

/**
 * Flip the starter vCPPS to running so the Node-RED 45s inject picks it up.
 * Also mirrors status onto SimulationHistory (SPA dashboard list).
 */
async function startStarterVcppsRuntime({
  simulationSMID,
  companyId,
  customerDoc,
} = {}) {
  const doc = customerDoc || await findLatestVcppsBySimulationSMID(simulationSMID);
  const payload = unwrapVcppsPayload(doc);
  if (!payload) {
    const err = new Error(`Customer vCPPS not found for simulationSMID ${simulationSMID}`);
    err.code = 'CUSTOMER_VCPPS_MISSING';
    err.statusCode = 404;
    throw err;
  }
  assertGoldenHasSmartManufacturing(payload);
  const { alreadyRunning } = markPayloadRunning(payload);
  if (!alreadyRunning) {
    writePayload(doc, payload);
    await doc.save();
  }
  const company = companyId || payload.companyId || payload.companyID || null;
  await syncSimulationHistoryRunning(payload.simulationSMID || simulationSMID, company);
  return {
    started: !alreadyRunning,
    alreadyRunning,
    status: 'running',
    vcppsId: payload.vcppsId || null,
    simulationSMID: payload.simulationSMID || simulationSMID || null,
    userId: payload.userId || payload.userID || null,
    companyId: company,
    processAreaSMID: payload.processAreaSMID || null,
  };
}

async function applyStarterSmartManufacturing({
  sourceSimulationSMID,
  customerSimulationSMID,
} = {}) {
  const goldenDoc = await findLatestVcppsBySimulationSMID(sourceSimulationSMID);
  const goldenPayload = unwrapVcppsPayload(goldenDoc);
  if (!goldenPayload) {
    const err = new Error(
      'Golden starter vCPPS was not found. Save Final Configuration on the source plant first.'
    );
    err.code = 'GOLDEN_VCPPS_MISSING';
    throw err;
  }
  assertGoldenHasSmartManufacturing(goldenPayload);

  const customerDoc = await waitForVcppsBySimulationSMID(customerSimulationSMID);
  const customerPayload = unwrapVcppsPayload(customerDoc);
  overlaySmartManufacturing(customerPayload, goldenPayload);
  writePayload(customerDoc, customerPayload);
  await customerDoc.save();

  const runtime = await startStarterVcppsRuntime({
    simulationSMID: customerSimulationSMID,
    companyId: customerPayload.companyId || customerPayload.companyID,
    customerDoc,
  });

  return {
    applied: true,
    ruleCount: Array.isArray(customerPayload.plcLogic) ? customerPayload.plcLogic.length : 0,
    goldenVcppsId: goldenPayload.vcppsId || null,
    customerVcppsId: customerPayload.vcppsId || null,
    runtime,
  };
}

module.exports = {
  unwrapVcppsPayload,
  overlayProcessAreas,
  overlaySkuProduction,
  overlaySmartManufacturing,
  assertGoldenHasSmartManufacturing,
  applyStarterSmartManufacturing,
  markPayloadRunning,
  startStarterVcppsRuntime,
  smartManufacturingStatusFromPayload,
  getSmartManufacturingStatus,
  attachSmartManufacturingStatus,
  findLatestVcppsBySimulationSMID,
  waitForVcppsBySimulationSMID,
};
