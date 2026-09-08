/**
 * Step 1 of Industry Explorer auto-provision:
 * load a submitted golden SimulationHistory and run the same Create Simulation
 * path the UI button uses (AAS gateway project + poll, Node-RED
 * start-simulation, savesimulation).
 *
 * Step 2: copy Smart Manufacturing from the golden vCPPS (submit-logic) onto
 * the customer vCPPS. Same outcome as PLC Logic Prefill + Save Final.
 */
const axios = require('axios');
const SimulationHistory = require('../../models/SimulationHistory');
const { remapDeep } = require('./industryStarterCopyService');
const {
  offloadHeavyFieldsIfNeeded,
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

async function createSimulationFromGolden({ source, tenant, templateId, targetUserId }) {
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
  const nodered = await startNodeRed(content);
  const saved = await persistSimulationHistory(content);
  await recordSimulationCreated(companyId);

  let smartManufacturing = { skipped: true, reason: 'nodered_skipped' };
  if (!nodered?.skipped) {
    const { applyStarterSmartManufacturing } = require('./industryStarterSmService');
    smartManufacturing = await applyStarterSmartManufacturing({
      sourceSimulationSMID: source.simulationSMID,
      customerSimulationSMID: saved.simulationSMID,
    });
  }

  return {
    saved,
    content,
    gatewayJob,
    nodered,
    smartManufacturing,
    simulationSMID: saved.simulationSMID,
    simulationId: String(saved._id),
  };
}

module.exports = {
  sanitizeString,
  toUrlSafeB64Always,
  buildSimulationIdUrls,
  buildCreateSimulationContent,
  createSimulationFromGolden,
};
