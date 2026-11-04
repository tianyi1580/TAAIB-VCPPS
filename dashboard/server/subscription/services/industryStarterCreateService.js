/**
 * Industry Explorer auto-provision — same outcome as:
 *   Create Simulation (gateway + start-simulation + savesimulation)
 *   → preprocessing "create-vcpps" (Mongo vCPPS + Grafana outbox)
 *   → PLC Logic Prefill + Save Final (status running, cyclic runtime)
 *
 * /start-simulation only caches BaSyx ids and returns HTTP 200. Node-RED
 * Create vCPPS runs later from the preprocessing UI. Provision inserts that
 * vCPPS here so Grafana's first-vCPPS outbox can fire without a UI click,
 * then marks it running so the plant ticks without Save Final.
 */
const axios = require('axios');
const SimulationHistory = require('../../models/SimulationHistory');
const { remapDeep } = require('./industryStarterCopyService');
const {
  offloadHeavyFieldsIfNeeded,
  loadPayloadFromGridFS,
} = require('../../lib/simulationPayloadStore');
const { enforceSimulationCreate, recordSimulationCreated } = require('../enforcement/simulationLimits');

const SMID_FIELD_MAP = {
  simulationSMID: 'simulation',
  sensorSMID: 'sensors',
  actuatorSMID: 'actuators',
  companySMID: 'companyProfile',
  plcSMID: 'plc',
  processAreaSMID: 'processAreas',
  machinarySMID: 'machinery',
  vcppsPASMID: 'vcppsPa',
  vcppsMachinarySMID: 'vcppsM',
};

function sanitizeString(str) {
  return String(str || '').replace(/[^a-zA-Z0-9]/g, '');
}

/** Same encoding as CreateSimulation.vue base64UrlEncode (always encode). */
function toUrlSafeB64Always(id) {
  return Buffer.from(String(id || ''), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function buildSimulationIdUrls(companyId, simulationName, userId) {
  const c = String(companyId || 'unknown');
  const n = sanitizeString(simulationName) || 'default';
  const u = String(userId || 'unknown');
  return {
    processAreas: `https://tiemaccorporation.com/ids/Submodel/PA_${c}_${n}`,
    sensors: `https://tiemaccorporation.com/ids/Submodel/Sensors_${c}_${n}`,
    actuators: `https://tiemaccorporation.com/ids/Submodel/Actuators_${c}_${n}`,
    machinery: `https://tiemaccorporation.com/ids/Submodel/Machinery_${c}_${n}`,
    simConfig: `https://tiemaccorporation.com/ids/Submodel/SimConfig_${c}_${n}`,
    plc: `https://tiemaccorporation.com/ids/Submodel/PLC_${c}_${n}`,
    companyProfile: `https://tiemaccorporation.com/ids/Submodel/CompanyProfile_${c}`,
    users: `https://tiemaccorporation.com/ids/Submodel/Users_${u}`,
    plantHierarchy: `https://tiemaccorporation.com/ids/Submodel/PlantHierarchy_${c}`,
    nameplate: `https://tiemaccorporation.com/ids/Submodel/Nameplate_${c}_${n}`,
    technicalData: `https://tiemaccorporation.com/ids/Submodel/TechnicalData_${c}_${n}`,
    contactInfo: `https://tiemaccorporation.com/ids/Submodel/ContactInformation_${c}_${n}`,
    handoverDocs: `https://tiemaccorporation.com/ids/Submodel/HandoverDocumentation_${c}_${n}`,
    handoverDocsPa: `https://tiemaccorporation.com/ids/Submodel/HandoverDocumentationPA_${c}_${n}`,
    maintenance: `https://tiemaccorporation.com/ids/Submodel/Maintenance_${c}_${n}`,
    skus: `https://tiemaccorporation.com/ids/Submodel/SKUs_${c}_${n}`,
    vcppsPa: `https://tiemaccorporation.com/ids/Submodel/vCPPS_PA_${c}_${n}`,
    vcppsM: `https://tiemaccorporation.com/ids/Submodel/vCPPS_M_${c}_${n}`,
    simulation: `https://tiemaccorporation.com/ids/SimulationAAS/${c}_${n}`,
    processAas: `https://tiemaccorporation.com/ids/ProcessAreaAAS/${c}_${n}`,
    machineryAas: `https://tiemaccorporation.com/ids/MachineryAAS/${c}_${n}`,
    companyAas: `https://tiemaccorporation.com/ids/CompanyAAS/${c}`,
    usersAas: `https://tiemaccorporation.com/ids/UsersAAS/${u}`,
    assetSim: `https://tiemaccorporation.com/ids/Asset/SimulationProcess/${c}_${n}`,
    assetPa: `https://tiemaccorporation.com/ids/Asset/ProcessArea/${c}_${n}`,
    assetMachinery: `https://tiemaccorporation.com/ids/Asset/Machinery/${c}_${n}`,
    assetCompany: `https://tiemaccorporation.com/ids/Asset/Company/${c}`,
    assetUsers: `https://tiemaccorporation.com/ids/Asset/Users/${u}`,
    cdPercentage: `https://tiemaccorporation.com/ids/ConceptDescription/Percentage_${c}_${n}`,
    cdText: `https://tiemaccorporation.com/ids/ConceptDescription/TextValue_${c}_${n}`,
  };
}

function buildIdReplacements(source, { targetCompanyId, targetUserId }) {
  const srcUrls = buildSimulationIdUrls(source.companyID, source.simulationName, source.userID);
  const dstUrls = buildSimulationIdUrls(targetCompanyId, source.simulationName, targetUserId);
  const pairs = [];
  for (const key of Object.keys(srcUrls)) {
    if (srcUrls[key] && dstUrls[key] && srcUrls[key] !== dstUrls[key]) {
      pairs.push([srcUrls[key], dstUrls[key]]);
      pairs.push([toUrlSafeB64Always(srcUrls[key]), toUrlSafeB64Always(dstUrls[key])]);
    }
  }
  const srcCompany = String(source.companyID || '');
  const dstCompany = String(targetCompanyId || '');
  if (srcCompany && dstCompany && srcCompany !== dstCompany) {
    pairs.push([srcCompany, dstCompany]);
  }
  const srcUser = String(source.userID || '');
  const dstUser = String(targetUserId || '');
  if (srcUser && dstUser && srcUser !== dstUser) {
    pairs.push([srcUser, dstUser]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  return { pairs, dstUrls };
}

/**
 * Rebuild Create Simulation `content` from an already-submitted golden plant.
 * Encoded SMIDs are rebuilt (company id is not a substring of base64), then the
 * AAS package is remapped so BaSyx ids match the customer tenant.
 */
function buildCreateSimulationContent(source, { targetCompanyId, targetUserId, templateId }) {
  if (!source || source.isDraft) {
    throw new Error('Golden starter simulation is missing or is a draft');
  }
  if (!source.metadata || typeof source.metadata !== 'object' || Array.isArray(source.metadata)) {
    throw new Error('Golden starter has no AAS metadata; mark a submitted simulation as the template');
  }

  const { pairs, dstUrls } = buildIdReplacements(source, { targetCompanyId, targetUserId });
  const remapped = remapDeep({
    metadata: source.metadata,
    simulationData: source.simulationData || [],
    plcs: source.plcs || [],
  }, pairs);

  const encoded = {};
  for (const [field, urlKey] of Object.entries(SMID_FIELD_MAP)) {
    encoded[field] = toUrlSafeB64Always(dstUrls[urlKey]);
  }

  return {
    userID: String(targetUserId || ''),
    companyID: String(targetCompanyId),
    ...encoded,
    multiplier: source.multiplier,
    productionTime: source.productionTime,
    target: source.target,
    productionTarget: source.productionTarget,
    simulationName: source.simulationName,
    simulationDescription: source.simulationDescription || '',
    metadata: {
      ...remapped.metadata,
      industryExplorer: {
        clonedFromTemplateId: templateId,
        clonedFromSimulationId: String(source._id || ''),
        clonedAt: new Date().toISOString(),
        createdVia: 'create-simulation-api',
      },
    },
    simulationData: remapped.simulationData || [],
    plcs: remapped.plcs || [],
    isDraft: false,
    draftName: '',
    status: 'created',
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function gatewayPollIntervalMs(elapsedMs) {
  if (elapsedMs < 30_000) return 2_000;
  if (elapsedMs < 120_000) return 5_000;
  return 10_000;
}

async function projectAndWait(content, userId) {
  const { projectSimulationInternal, getGatewayJobInternal } = require('../../users/gatewayProxy');
  const post = await projectSimulationInternal(content, userId);
  if (post.status === 409) {
    const err = new Error(post.data?.message || 'Gateway save lock active');
    err.code = 'SAVE_LOCK_ACTIVE';
    err.activeJobId = post.data?.activeJobId;
    throw err;
  }
  if (post.status !== 202 || !post.data?.jobId) {
    throw new Error(post.data?.message || `Gateway rejected request (HTTP ${post.status})`);
  }

  const jobId = post.data.jobId;
  const started = Date.now();
  const maxMs = Number(process.env.GATEWAY_PROVISION_TIMEOUT_MS || 8 * 60 * 1000);
  while (true) {
    if (Date.now() - started > maxMs) {
      throw new Error(`Gateway job ${jobId} timed out after ${maxMs}ms`);
    }
    const jobRes = await getGatewayJobInternal(jobId);
    if (jobRes.status === 404) {
      throw new Error(`Gateway job ${jobId} was not found`);
    }
    const job = jobRes.data || {};
    const terminal = new Set(['COMPLETED', 'FAILED_TERMINAL', 'FAILED_RETRYABLE', 'CANCELLED']);
    if (!job.basyxProjectionEnabled) terminal.add('TASKS_CREATED');
    if (terminal.has(job.status)) {
      if (job.status === 'FAILED_TERMINAL' || job.status === 'FAILED_RETRYABLE' || job.status === 'CANCELLED') {
        throw new Error(job.currentStage || job.errors?.[0]?.message || `Gateway job ${job.status}`);
      }
      if (job.status === 'TASKS_CREATED') {
        throw new Error('Gateway did not project to BaSyx (basyxProjectionEnabled=false)');
      }
      return job;
    }
    await sleep(gatewayPollIntervalMs(Date.now() - started));
  }
}

/**
 * Same POST as Create Simulation B3. Not a Node-RED flow-template load (step 2).
 * Set NODERED_START_SIMULATION_URL=off to skip (dev without Node-RED).
 */
async function startNodeRed(content) {
  const raw = process.env.NODERED_START_SIMULATION_URL;
  if (raw === 'off' || raw === 'false') {
    return { skipped: true, reason: 'disabled' };
  }
  const url = String(raw || 'https://nodered.tiemac.com/start-simulation').trim();
  const res = await axios.post(url, content, {
    timeout: Number(process.env.NODERED_START_TIMEOUT_MS || 120000),
    validateStatus: () => true,
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    headers: { 'Content-Type': 'application/json' },
  });
  if (res.status < 200 || res.status >= 300) {
    const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || {});
    throw new Error(`Node-RED start-simulation failed (HTTP ${res.status}) ${body}`);
  }
  return { skipped: false, ok: true, status: res.status };
}

async function persistSimulationHistory(content) {
  const payload = { ...content, payloadFileId: null };
  const explorerMeta = payload.metadata?.industryExplorer;
  await offloadHeavyFieldsIfNeeded(payload, `explorer_${payload.companyID}_${Date.now()}`);
  if (explorerMeta) {
    payload.metadata = { ...(payload.metadata || {}), industryExplorer: explorerMeta };
  }
  return SimulationHistory.create(payload);
}

function historyToStartPayload(saved) {
  const raw = saved && typeof saved.toObject === 'function' ? saved.toObject() : { ...(saved || {}) };
  delete raw._id;
  delete raw.__v;
  delete raw.createdAt;
  delete raw.updatedAt;
  delete raw.payloadFileId;
  return raw;
}

function componentBelongsToMachine(componentRef, machine) {
  if (componentRef == null || componentRef === '') return true;
  const ref = String(componentRef).trim().toLowerCase();
  const keys = [machine?.id, machine?.name].filter(Boolean).map((v) => String(v).trim().toLowerCase());
  return keys.includes(ref);
}

function attachComponentsToMachines(area) {
  const machines = area.machineries || area.machinaries || [];
  const areaSensors = area.sensors || [];
  const areaActuators = area.actuators || [];
  return machines.map((machine) => {
    const hasEmbeddedSensors = Array.isArray(machine.sensors) && machine.sensors.length > 0;
    const hasEmbeddedActuators = Array.isArray(machine.actuators) && machine.actuators.length > 0;
    return {
      ...machine,
      sensors: hasEmbeddedSensors
        ? machine.sensors
        : areaSensors.filter((s) => componentBelongsToMachine(s.machine, machine)),
      actuators: hasEmbeddedActuators
        ? machine.actuators
        : areaActuators.filter((a) => componentBelongsToMachine(a.machine, machine)),
    };
  });
}

function resolveSimulationSpeedMultiplier(raw) {
  const n = parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0) return 1;
  if (n < 1) return 1 / n;
  return n;
}

/**
 * Same document Node-RED "Create vCPPS" inserts. Grafana outbox keys off this row.
 */
function buildCustomerVcppsPayload(simulationData) {
  if (!simulationData || typeof simulationData !== 'object') {
    throw new Error('Cannot build customer vCPPS: simulation payload missing');
  }
  const skuProduction = {};
  const processAreas = {};
  const rows = Array.isArray(simulationData.simulationData) ? simulationData.simulationData : [];
  rows.forEach((sku) => {
    skuProduction[sku.id] = {
      total: 0,
      dailyTotal: 0,
      lastDayChecked: 0,
      name: sku.name,
      volume: sku.volume || 0,
      dailyVolume: sku.dailyVolume || Math.floor((sku.volume || 0) / (sku.time || 1)) || 0,
      time: sku.time,
      defaultPercentage: sku.defaultPercentage || 100,
      maximumSimulationVolume: sku.maximumSimulationVolume || sku.volume || 0,
    };
    const areas = (sku.productionAreas || []).map((area) => {
      const normalizedArea = { ...area };
      if (normalizedArea.machinaries && !normalizedArea.machineries) {
        normalizedArea.machineries = normalizedArea.machinaries;
        delete normalizedArea.machinaries;
      }
      normalizedArea.machineries = attachComponentsToMachines(normalizedArea);
      return normalizedArea;
    });
    processAreas[sku.id] = areas;
  });

  const speedMultiplier = resolveSimulationSpeedMultiplier(simulationData.multiplier || 1);
  const productionTimeDays = parseInt(simulationData.productionTime, 10) || 1;
  const totalTarget = parseInt(simulationData.productionTarget, 10) || 1000;
  const userId = simulationData.userID || simulationData.userId || 'industry-explorer';
  const firstSku = rows[0]?.id || 'SKU1';

  return {
    vcppsId: `VCPPS-${userId}-${Date.now()}`,
    userId,
    companyId: simulationData.companyID || simulationData.companyId,
    ...(simulationData.metadata ? { simulationHistoryMetadata: simulationData.metadata } : {}),
    simulationSMID: simulationData.simulationSMID,
    sensorSMID: simulationData.sensorSMID || simulationData.sensorsSMID || null,
    actuatorSMID: simulationData.actuatorSMID || simulationData.actuatorsSMID || null,
    processAreaSMID: simulationData.processAreaSMID,
    machinarySMID: simulationData.machinarySMID || simulationData.machinerySMID || null,
    companySMID: simulationData.companySMID,
    userFriendlyName: simulationData.simulationName,
    simulationSpeedMultiplier: speedMultiplier,
    productionTime: productionTimeDays,
    totalProductionTarget: totalTarget,
    communicationProtocol: simulationData.plcs?.[0]?.protocol || 'MQTT',
    status: 'created',
    aiControl: 'no',
    activeSku: firstSku,
    skuSwitchingMode: 'total',
    actualTime: 0,
    skuProduction,
    data: {
      processAreas,
      plcs: simulationData.plcs || [],
      cycleTimeSeconds: 5,
      simulationSpeedMultiplier: speedMultiplier,
      productionTime: productionTimeDays,
      totalProductionTarget: totalTarget,
    },
    plcLogic: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    skuHistory: {
      currentSku: firstSku,
      timestamp: new Date().toISOString(),
      dailyStats: { lastReset: 0, skuSwitches: {} },
    },
    verificationData: {
      timestamp: new Date().toISOString(),
      rulesProcessed: 0,
      successfulRules: 0,
      failedRules: 0,
      performance: { executionTime: 0, lastChecked: new Date().toISOString() },
    },
    executionHistory: [],
  };
}

async function notifyGrafanaForVcpps(vcppsData, actorEmail) {
  const { onVcppsCreated } = require('./grafanaOutboxService');
  return onVcppsCreated({
    companyId: vcppsData.companyId || vcppsData.companyID,
    vcppsId: vcppsData.vcppsId,
    createdByUserId: vcppsData.userId || vcppsData.userID,
    actorEmail,
  });
}

async function ensureCustomerVcpps(content) {
  const Vcpps = require('../../models/Vcpps');
  const { findLatestVcppsBySimulationSMID, unwrapVcppsPayload } = require('./industryStarterSmService');
  const existing = await findLatestVcppsBySimulationSMID(content.simulationSMID);
  if (existing && unwrapVcppsPayload(existing)) {
    return { doc: existing, payload: unwrapVcppsPayload(existing), created: false };
  }
  const vcppsData = buildCustomerVcppsPayload(content);
  const doc = await Vcpps.create({
    topic: 'vcpps',
    payload: vcppsData,
  });
  return { doc, payload: vcppsData, created: true };
}

async function applySmartManufacturing(source, saved) {
  const { applyStarterSmartManufacturing } = require('./industryStarterSmService');
  return applyStarterSmartManufacturing({
    sourceSimulationSMID: source.simulationSMID,
    customerSimulationSMID: saved.simulationSMID,
  });
}

/**
 * start-simulation (Node-RED cache) → insert vCPPS → Grafana outbox → SM copy.
 * SimulationHistory must already exist so later UI Fetch Simulation Data works.
 */
async function completeStarterRuntime({ source, tenant, saved, content, actorEmail }) {
  const nodered = await startNodeRed(content);
  const vcpps = await ensureCustomerVcpps(content);
  let grafana = { skipped: true, reason: 'no_vcpps' };
  try {
    grafana = await notifyGrafanaForVcpps(vcpps.payload, actorEmail);
  } catch (err) {
    console.warn('[industryStarter] Grafana enqueue failed (non-blocking):', err.message);
    grafana = { skipped: false, failed: true, error: err.message };
  }
  const smartManufacturing = await applySmartManufacturing(source, saved);
  return {
    nodered,
    smartManufacturing,
    grafana,
    vcppsId: vcpps.payload?.vcppsId || null,
    vcppsCreated: vcpps.created,
    simulationSMID: saved.simulationSMID,
    simulationId: String(saved._id),
    saved,
    content,
  };
}

async function createSimulationFromGolden({ source, tenant, templateId, targetUserId, actorEmail }) {
  const companyId = String(tenant.companyId);
  const quota = await enforceSimulationCreate(companyId);
  if (quota?.blocked) {
    const err = new Error(quota.body?.message || 'Simulation creation not allowed');
    err.statusCode = quota.statusCode;
    err.reason = quota.body?.reason;
    throw err;
  }

  const content = buildCreateSimulationContent(source, {
    targetCompanyId: companyId,
    targetUserId,
    templateId,
  });

  const gatewayJob = await projectAndWait(content, content.userID);
  // Persist before start-simulation so Node-RED "Fetch Simulation Data" can find the row.
  const saved = await persistSimulationHistory(content);
  await recordSimulationCreated(companyId);
  const runtime = await completeStarterRuntime({
    source,
    tenant,
    saved,
    content,
    actorEmail,
  });

  return {
    ...runtime,
    gatewayJob,
  };
}

async function rehydrateHistory(record) {
  if (!record) return null;
  if (!record.payloadFileId) return record;
  const bundle = await loadPayloadFromGridFS(record.payloadFileId);
  return {
    ...record,
    metadata: bundle.metadata ?? record.metadata ?? null,
    simulationData: bundle.simulationData ?? record.simulationData ?? [],
    plcs: bundle.plcs ?? record.plcs ?? [],
  };
}

async function resumeStarterRuntime({ source, tenant, saved, targetUserId, actorEmail }) {
  const hydrated = await rehydrateHistory(saved);
  const content = historyToStartPayload(hydrated);
  if (!content.userID && targetUserId) content.userID = targetUserId;
  if (!content.companyID && tenant?.companyId) content.companyID = String(tenant.companyId);
  return completeStarterRuntime({
    source,
    tenant,
    saved: hydrated,
    content,
    actorEmail,
  });
}

module.exports = {
  sanitizeString,
  toUrlSafeB64Always,
  buildSimulationIdUrls,
  buildIdReplacements,
  buildCreateSimulationContent,
  buildCustomerVcppsPayload,
  createSimulationFromGolden,
  resumeStarterRuntime,
  ensureCustomerVcpps,
  projectAndWait,
  persistSimulationHistory,
  startNodeRed,
};
