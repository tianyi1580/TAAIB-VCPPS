const mongoose = require('mongoose');
const SimulationHistory = require('../../models/SimulationHistory');
const Vcpps = require('../../models/Vcpps');
const Users = require('../../models/Users');
const Companies = require('../../models/Companies');
const {
  buildSimulationHistoryFilter,
  buildLegacyVcppsFilter,
  buildVcppsStatusMap,
} = require('../../lib/simulationListHelpers');
const { listTemplates } = require('../../subscription/services/industryTemplateService');
const IndustryUseCaseTemplate = require('../../subscription/models/IndustryUseCaseTemplate');
const SubscriptionTenant = require('../../subscription/models/SubscriptionTenant');
const SubscriptionTenantUser = require('../../subscription/models/SubscriptionTenantUser');
const { ALL_PLATFORM_ADMIN_ROLES } = require('../../subscription/config');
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

function isValidObjectId(id) {
  if (!id) return false;
  const s = String(id);
  return mongoose.Types.ObjectId.isValid(s) && String(new mongoose.Types.ObjectId(s)) === s;
}

function isPlatformClientScope(authViaApiKey, auth) {
  if (authViaApiKey) return true;
  return Boolean(auth?.roles?.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r)));
}

function toClientDto(row = {}) {
  return {
    companyId: row.companyId ? String(row.companyId) : '',
    displayName: row.displayName || row.companyName || '',
    legalName: row.legalName || '',
    lifecycleStatus: row.lifecycleStatus || null,
    tiemacInternal: Boolean(row.tiemacInternal),
  };
}

function upsertClient(map, row) {
  const dto = toClientDto(row);
  if (!dto.companyId) return;
  const existing = map.get(dto.companyId);
  if (!existing) {
    map.set(dto.companyId, dto);
    return;
  }
  if (!existing.displayName && dto.displayName) existing.displayName = dto.displayName;
  if (!existing.legalName && dto.legalName) existing.legalName = dto.legalName;
  if (!existing.lifecycleStatus && dto.lifecycleStatus) existing.lifecycleStatus = dto.lifecycleStatus;
  if (dto.tiemacInternal) existing.tiemacInternal = true;
}

async function listAccessibleCompanyIds({ authViaApiKey, auth }) {
  if (isPlatformClientScope(authViaApiKey, auth)) return null;
  const email = auth?.email;
  if (!email) throw httpError(401, 'Authentication required');
  const emailLc = String(email).toLowerCase();
  const blocked = ['Suspended', 'Deactivated', 'Locked'];
  const [memberships, userRow, primaryTenants] = await Promise.all([
    SubscriptionTenantUser.find({
      $or: [{ userEmail: emailLc }, { userEmail: email }],
      status: { $nin: blocked },
    })
      .select('companyId')
      .lean(),
    Users.findOne({ $or: [{ user_email: emailLc }, { user_email: email }] })
      .select('company_id')
      .lean(),
    SubscriptionTenant.find({
      $or: [{ primaryContactEmail: emailLc }, { primaryContactEmail: email }],
    })
      .select('companyId')
      .lean(),
  ]);
  const ids = new Set();
  for (const m of memberships) {
    if (m.companyId) ids.add(String(m.companyId));
  }
  for (const t of primaryTenants) {
    if (t.companyId) ids.add(String(t.companyId));
  }
  if (userRow?.company_id) ids.add(String(userRow.company_id));
  return [...ids];
}

async function listClients({ authViaApiKey, auth } = {}) {
  const allowedIds = await listAccessibleCompanyIds({ authViaApiKey, auth });
  const map = new Map();

  const tenantFilter = {};
  if (allowedIds) {
    if (!allowedIds.length) return [];
    tenantFilter.companyId = { $in: allowedIds };
  } else {
    tenantFilter.companyId = { $ne: null };
  }

  const tenants = await SubscriptionTenant.find(tenantFilter)
    .select('companyId displayName legalName lifecycleStatus tiemacInternal')
    .sort({ displayName: 1 })
    .lean();
  for (const t of tenants) {
    upsertClient(map, t);
  }

  const companyQuery = allowedIds
    ? { _id: { $in: allowedIds.filter(isValidObjectId) } }
    : {};
  const companies = await Companies.find(companyQuery).select('company_name').lean();
  for (const c of companies) {
    upsertClient(map, {
      companyId: String(c._id),
      displayName: c.company_name || '',
    });
  }

  if (allowedIds) {
    for (const id of allowedIds) {
      upsertClient(map, { companyId: id });
    }
  } else {
    const plantCompanyIds = await SimulationHistory.distinct('companyID', { isDraft: { $ne: true } });
    for (const id of plantCompanyIds) {
      upsertClient(map, { companyId: id });
    }
  }

  return [...map.values()].sort((a, b) =>
    String(a.displayName).localeCompare(String(b.displayName), undefined, { sensitivity: 'base' })
  );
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
  toClientDto,
  isPlatformClientScope,
  buildProcessAreaShellId,
  buildMachineryShellId,
  listClients,
  listClientVcpps,
  listIndustryStarters,
  composeFullAas,
  setRuntimeStatus,
  setStarterRuntimeStatus,
  httpError,
};
