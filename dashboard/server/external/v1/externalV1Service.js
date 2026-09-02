const SimulationHistory = require('../../models/SimulationHistory');
const Vcpps = require('../../models/Vcpps');
const {
  buildSimulationHistoryFilter,
  buildLegacyVcppsFilter,
  buildVcppsStatusMap,
} = require('../../lib/simulationListHelpers');
const { listTemplates } = require('../../subscription/services/industryTemplateService');
const IndustryUseCaseTemplate = require('../../subscription/models/IndustryUseCaseTemplate');
const { getShell, getSubmodel, toUrlSafeB64 } = require('../../lib/basyxRead');

const SMID_KEYS = [
  'sensorSMID',
  'actuatorSMID',
  'processAreaSMID',
  'machinarySMID',
  'companySMID',
  'plcSMID',
];

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function sanitizeString(str) {
  return String(str || '').replace(/[^a-zA-Z0-9]/g, '');
}

function toVcppsListDto(row, liveStatus) {
  const status = liveStatus || row.status || 'created';
  return {
    simulationSMID: row.simulationSMID || '',
    simulationName: row.simulationName || '',
    status,
    running: status === 'running',
    sensorSMID: row.sensorSMID || '',
    actuatorSMID: row.actuatorSMID || '',
    processAreaSMID: row.processAreaSMID || '',
    machinarySMID: row.machinarySMID || '',
    companySMID: row.companySMID || '',
    plcSMID: row.plcSMID || '',
    updatedAt: row.updatedAt || row.createdAt || null,
  };
}

function buildProcessAreaShellId(companyId, simulationName) {
  const simName = sanitizeString(simulationName);
  if (!companyId || !simName) return '';
  return `https://tiemaccorporation.com/ids/ProcessAreaAAS/${companyId}_${simName}`;
}

function buildMachineryShellId(companyId, simulationName) {
  const simName = sanitizeString(simulationName);
  if (!companyId || !simName) return '';
  return `https://tiemaccorporation.com/ids/MachineryAAS/${companyId}_${simName}`;
}

function submodelIdsFromShell(shell) {
  const refs = shell?.submodels || shell?.submodelRefs || [];
  const ids = [];
  for (const ref of refs) {
    const keys = ref?.keys || ref?.value?.keys || [];
    for (const key of keys) {
      if (key?.value) ids.push(String(key.value));
    }
  }
  return ids;
}

async function listClientVcpps(companyId) {
  const historyFilter = buildSimulationHistoryFilter({ companyID: companyId });
  const current = await SimulationHistory.find(historyFilter)
    .select(
      'simulationSMID simulationName status sensorSMID actuatorSMID processAreaSMID machinarySMID companySMID plcSMID updatedAt createdAt companyID'
    )
    .sort({ updatedAt: -1 })
    .lean();
  const legacyQuery = buildLegacyVcppsFilter({ companyID: companyId });
  const legacyRaw = legacyQuery ? await Vcpps.find(legacyQuery).lean() : [];
  const vcppsStatusMap = buildVcppsStatusMap(legacyRaw);
  return current.map((row) => toVcppsListDto(row, vcppsStatusMap[row.simulationSMID]));
}

async function listIndustryStarters({ status } = {}) {
  const templates = await listTemplates({ status });
  const smids = templates.map((t) => t.sourceSimulationSMID).filter(Boolean);
  let statusMap = {};
  if (smids.length) {
    const [legacyRaw, historyRows] = await Promise.all([
      Vcpps.find({ 'payload.simulationSMID': { $in: smids } }).lean(),
      SimulationHistory.find({ simulationSMID: { $in: smids }, isDraft: { $ne: true } })
        .select('simulationSMID status')
        .lean(),
    ]);
    statusMap = buildVcppsStatusMap(legacyRaw);
    for (const row of historyRows) {
      if (!statusMap[row.simulationSMID] && row.status) {
        statusMap[row.simulationSMID] = row.status;
      }
    }
  }
  return templates.map((t) => {
    const runtimeStatus = statusMap[t.sourceSimulationSMID] || '';
    return {
      templateId: t.templateId,
      displayName: t.displayName,
      status: t.status,
      sourceCompanyId: t.sourceCompanyId,
      sourceSimulationSMID: t.sourceSimulationSMID || '',
      simulationName: t.sourceSimulationName || '',
      runtimeStatus: runtimeStatus || null,
      running: runtimeStatus === 'running',
    };
  });
}

async function loadOwnedSimulation(companyId, simulationSMID) {
  const row = await SimulationHistory.findOne({
    simulationSMID: String(simulationSMID),
    companyID: String(companyId),
    isDraft: { $ne: true },
  }).lean();
  if (!row) {
    throw httpError(404, 'Simulation not found');
  }
  return row;
}

function warnResult(warnings, label, result) {
  if (result?.ok && result.data) return result.data;
  if (result?.skipped) return null;
  warnings.push(`${label} unavailable${result?.status ? ` (${result.status})` : ''}`);
  return null;
}

async function composeFullAas(companyId, simulationSMID) {
  const sim = await loadOwnedSimulation(companyId, simulationSMID);
  const warnings = [];
  const processAreaId = buildProcessAreaShellId(sim.companyID, sim.simulationName);
  const machineryId = buildMachineryShellId(sim.companyID, sim.simulationName);

  const [simShell, paShell, machShell] = await Promise.all([
    getShell(sim.simulationSMID),
    processAreaId ? getShell(processAreaId) : Promise.resolve({ skipped: true }),
    machineryId ? getShell(machineryId) : Promise.resolve({ skipped: true }),
  ]);

  const shells = {
    simulationConfig: warnResult(warnings, 'Simulation Config shell', simShell),
    processArea: warnResult(warnings, 'Process Area shell', paShell),
    machinery: warnResult(warnings, 'Machinery shell', machShell),
  };

  const submodelIdSet = new Set();
  for (const key of SMID_KEYS) {
    if (sim[key]) submodelIdSet.add(sim[key]);
  }
  for (const shell of Object.values(shells)) {
    for (const id of submodelIdsFromShell(shell)) {
      submodelIdSet.add(toUrlSafeB64(id));
    }
  }

  const submodels = [];
  for (const id of submodelIdSet) {
    const result = await getSubmodel(id);
    const data = warnResult(warnings, `Submodel ${id}`, result);
    if (data) submodels.push(data);
  }

  return {
    simulationSMID: sim.simulationSMID,
    companyId: String(sim.companyID),
    shells,
    submodels,
    warnings,
  };
}

function vcppsMatchFilter(simulationSMID, companyId) {
  const filter = { 'payload.simulationSMID': String(simulationSMID) };
  if (companyId) {
    filter.$or = [
      { 'payload.companyId': String(companyId) },
      { 'payload.companyID': String(companyId) },
    ];
  }
  return filter;
}

async function setRuntimeStatus({ companyId, simulationSMID, status, requireCompany = true }) {
  if (status !== 'running' && status !== 'stopped') {
    throw httpError(400, 'status must be running or stopped');
  }
  if (requireCompany) {
    await loadOwnedSimulation(companyId, simulationSMID);
  }
  const filter = vcppsMatchFilter(simulationSMID, requireCompany ? companyId : null);
  const docs = await Vcpps.find(filter).select('_id').lean();
  if (!docs.length) {
    throw httpError(409, 'vCPPS runtime record not found; start the plant in TAAIB-vCPPS first');
  }
  await Vcpps.updateMany(filter, { $set: { 'payload.status': status } });
  const historyFilter = requireCompany
    ? { simulationSMID: String(simulationSMID), companyID: String(companyId) }
    : { simulationSMID: String(simulationSMID) };
  await SimulationHistory.updateMany(historyFilter, { $set: { status } });
  return { simulationSMID: String(simulationSMID), status, running: status === 'running' };
}

async function setStarterRuntimeStatus(templateId, status) {
  const template = await IndustryUseCaseTemplate.findOne({
    templateId: String(templateId || '').trim(),
  }).lean();
  if (!template) {
    throw httpError(404, 'Industry template not found');
  }
  if (!template.sourceSimulationSMID) {
    throw httpError(409, 'Starter has no source simulation SMID');
  }
  return setRuntimeStatus({
    companyId: template.sourceCompanyId,
    simulationSMID: template.sourceSimulationSMID,
    status,
    requireCompany: Boolean(template.sourceCompanyId),
  });
}

module.exports = {
  SMID_KEYS,
  sanitizeString,
  toVcppsListDto,
  buildProcessAreaShellId,
  buildMachineryShellId,
  listClientVcpps,
  listIndustryStarters,
  composeFullAas,
  setRuntimeStatus,
  setStarterRuntimeStatus,
  httpError,
};
