/**
 * Tier 1 Industry Explorer — Template Registry.
 * Tiemac Super Admin marks an existing SimulationHistory row as a golden starter.
 * Public dropdown reads only active templates. Golden masters stay in the source tenant.
 */
const IndustryUseCaseTemplate = require('../models/IndustryUseCaseTemplate');
const { TEMPLATE_STATUSES } = IndustryUseCaseTemplate;
const SimulationHistory = require('../../models/SimulationHistory');
const { writeAudit } = require('./auditService');
const { isWriteAdmin } = require('./platformAdminPermissions');

const SIMULATION_LIST_SELECT =
  'simulationName simulationDescription companyID simulationSMID userID createdAt status isDraft';

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function canManageIndustryTemplates(roles = []) {
  return isWriteAdmin(roles);
}

function isTiemacEmail(email) {
  return String(email || '').toLowerCase().trim().endsWith('@tiemac.com');
}

function isInternalTiemacTenant(tenant) {
  return tenant?.tiemacInternal === true;
}

/**
 * isTiemac is independent of Keycloak platform_super_admin and of free-text industrySector.
 * Internal tenants are flagged only by Activate internal tenant (tiemacInternal).
 * @tiemac.com email still counts as Tiemac identity but does not grant mark rights by itself.
 * Marking: internal tenant flag or platform write-admin (not a random customer tenant_admin).
 */
function resolveIsTiemac({ tenant, email, roles } = {}) {
  const viaInternalTenant = isInternalTiemacTenant(tenant);
  const viaTiemacEmail = isTiemacEmail(email);
  const viaPlatformAdmin = canManageIndustryTemplates(roles);
  return {
    isTiemac: viaInternalTenant || viaTiemacEmail,
    canMarkIndustryTemplates: viaInternalTenant || viaPlatformAdmin,
    via: {
      internalTenant: viaInternalTenant,
      tiemacEmail: viaTiemacEmail,
      platformAdmin: viaPlatformAdmin,
    },
  };
}

function normalizeTemplateId(value) {
  const raw = String(value || '').trim().toLowerCase();
  const slug = raw
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  if (!slug) {
    throw httpError(400, 'templateId is required');
  }
  return slug.startsWith('tpl_') ? slug : `tpl_${slug}`;
}

function assertValidStatus(status) {
  if (!TEMPLATE_STATUSES.includes(status)) {
    throw httpError(400, `status must be one of: ${TEMPLATE_STATUSES.join(', ')}`);
  }
  return status;
}

function sanitizePresentationHtml(value) {
  return String(value || '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+=/gi, ' ')
    .replace(/javascript:/gi, '')
    .slice(0, 20000);
}

function toPublicDto(doc) {
  return {
    templateId: doc.templateId,
    displayName: doc.displayName,
    version: doc.version || '1.0',
    status: doc.status,
    summary: doc.summary || '',
    defaultStartRoute: doc.defaultStartRoute || '',
    sortOrder: doc.sortOrder || 0,
    provisionedHtml: doc.provisionedHtml || '',
    canDoHtml: doc.canDoHtml || '',
    lockedHtml: doc.lockedHtml || '',
    videoUrl: doc.videoUrl || '',
    ...(doc.nodeRedStatus
      ? {
          nodeRedConfigured: doc.nodeRedConfigured === true,
          nodeRedStatus: doc.nodeRedStatus,
        }
      : {}),
  };
}

function toAdminDto(doc) {
  return {
    id: String(doc._id),
    ...toPublicDto(doc),
    sourceCompanyId: doc.sourceCompanyId,
    sourceSimulationId: String(doc.sourceSimulationId),
    sourceSimulationSMID: doc.sourceSimulationSMID || '',
    sourceSimulationName: doc.sourceSimulationName || '',
    markedBy: doc.markedBy || '',
    markedAt: doc.markedAt || null,
    updatedAt: doc.updatedAt || null,
  };
}

function filterActiveTemplates(templates = []) {
  return templates.filter((t) => t.status === 'active').map(toPublicDto);
}

function buildTemplateFields(simulation, input = {}, actorEmail = '') {
  if (!simulation) {
    throw httpError(404, 'Simulation not found');
  }
  if (simulation.isDraft) {
    throw httpError(400, 'Drafts cannot be marked as industry templates');
  }
  const displayName = String(input.displayName || simulation.simulationName || '').trim();
  if (!displayName) {
    throw httpError(400, 'displayName is required');
  }
  const status = assertValidStatus(input.status || 'active');
  const templateId = normalizeTemplateId(input.templateId || displayName);
  const fields = {
    templateId,
    displayName,
    sourceCompanyId: String(simulation.companyID),
    sourceSimulationId: String(simulation._id),
    sourceSimulationSMID: simulation.simulationSMID || '',
    sourceSimulationName: simulation.simulationName || displayName,
    version: String(input.version || '1.0').trim() || '1.0',
    status,
    summary: String(input.summary || simulation.simulationDescription || '').trim(),
    defaultStartRoute: String(input.defaultStartRoute || '').trim(),
    provisionedHtml: sanitizePresentationHtml(input.provisionedHtml),
    canDoHtml: sanitizePresentationHtml(input.canDoHtml),
    lockedHtml: sanitizePresentationHtml(input.lockedHtml),
    videoUrl: String(input.videoUrl || '').trim().slice(0, 500),
    sortOrder: Number.isFinite(Number(input.sortOrder)) ? Number(input.sortOrder) : 0,
  };
  if (actorEmail) {
    fields.markedBy = actorEmail;
    fields.markedAt = new Date();
  }
  return fields;
}

async function loadSimulation(sourceSimulationId) {
  if (!sourceSimulationId) {
    throw httpError(400, 'sourceSimulationId is required');
  }
  const simulation = await SimulationHistory.findById(sourceSimulationId)
    .select(`${SIMULATION_LIST_SELECT} _id`)
    .lean();
  if (!simulation) {
    throw httpError(404, 'Simulation not found');
  }
  return simulation;
}

async function listActiveTemplates() {
  const docs = await IndustryUseCaseTemplate.find({ status: 'active' })
    .sort({ sortOrder: 1, displayName: 1 })
    .lean();
  const { attachSmartManufacturingStatus } = require('./industryStarterSmService');
  const withSm = await attachSmartManufacturingStatus(docs.map(toAdminDto));
  return withSm.filter((t) => t.nodeRedConfigured === true).map(toPublicDto);
}

async function listTemplates({ status } = {}) {
  const filter = {};
  if (status) {
    assertValidStatus(status);
    filter.status = status;
  }
  const docs = await IndustryUseCaseTemplate.find(filter)
    .sort({ sortOrder: 1, displayName: 1 })
    .lean();
  const { attachSmartManufacturingStatus } = require('./industryStarterSmService');
  return attachSmartManufacturingStatus(docs.map(toAdminDto));
}

async function getTemplateById(id) {
  const doc = await IndustryUseCaseTemplate.findById(id).lean();
  if (!doc) {
    throw httpError(404, 'Industry template not found');
  }
  return toAdminDto(doc);
}

async function getActiveTemplateRecord(templateId) {
  if (!templateId) {
    throw httpError(400, 'templateId is required');
  }
  const doc = await IndustryUseCaseTemplate.findOne({
    templateId: String(templateId).trim(),
    status: 'active',
  }).lean();
  if (!doc) {
    throw httpError(400, 'This starter is temporarily unavailable.');
  }
  const { getSmartManufacturingStatus } = require('./industryStarterSmService');
  const sm = await getSmartManufacturingStatus(doc.sourceSimulationSMID);
  if (!sm.nodeRedConfigured) {
    throw httpError(400, 'This starter is temporarily unavailable.');
  }
  return doc;
}

async function getActiveTemplateByTemplateId(templateId) {
  return toPublicDto(await getActiveTemplateRecord(templateId));
}

async function listMarkableSimulations({ companyId, q, page = 1, limit = 50 } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
  const filter = {};
  if (companyId) {
    filter.companyID = String(companyId);
  }
  if (q && String(q).trim()) {
    const escaped = String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.simulationName = { $regex: escaped, $options: 'i' };
  }

  const [total, simulations, templates] = await Promise.all([
    SimulationHistory.countDocuments(filter),
    SimulationHistory.find(filter)
      .select(SIMULATION_LIST_SELECT)
      .sort({ _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    IndustryUseCaseTemplate.find({}).select('sourceSimulationId templateId displayName status').lean(),
  ]);

  const bySource = new Map(templates.map((t) => [String(t.sourceSimulationId), t]));
  const items = simulations.map((sim) => {
    const marked = bySource.get(String(sim._id));
    return {
      simulationId: String(sim._id),
      simulationName: sim.simulationName,
      simulationDescription: sim.simulationDescription || '',
      companyId: sim.companyID,
      simulationSMID: sim.simulationSMID,
      createdAt: sim.createdAt,
      status: sim.status || 'created',
      isDraft: sim.isDraft === true,
      canMarkAsTemplate: sim.isDraft !== true,
      alreadyMarked: Boolean(marked),
      template: marked
        ? {
            templateId: marked.templateId,
            displayName: marked.displayName,
            status: marked.status,
          }
        : null,
    };
  });

  return { items, page: safePage, limit: safeLimit, total };
}

async function markSimulation({ sourceSimulationId, actorEmail, actorRole, allowedCompanyId, ...input }) {
  const simulation = await loadSimulation(sourceSimulationId);
  if (allowedCompanyId && String(simulation.companyID) !== String(allowedCompanyId)) {
    throw httpError(403, 'Can only mark simulations from your company');
  }
  const fields = buildTemplateFields(simulation, input, actorEmail);

  const [existingBySource, existingByTemplateId] = await Promise.all([
    IndustryUseCaseTemplate.findOne({ sourceSimulationId: String(simulation._id) }),
    IndustryUseCaseTemplate.findOne({ templateId: fields.templateId }),
  ]);

  if (existingByTemplateId && (!existingBySource || String(existingByTemplateId._id) !== String(existingBySource._id))) {
    throw httpError(409, `templateId already in use: ${fields.templateId}`);
  }

  let doc;
  let created = false;
  if (existingBySource) {
    Object.assign(existingBySource, fields);
    doc = await existingBySource.save();
  } else {
    doc = await IndustryUseCaseTemplate.create(fields);
    created = true;
  }

  await writeAudit({
    actorEmail,
    actorRole,
    actionType: created ? 'industry_template.marked' : 'industry_template.updated',
    targetEntityType: 'industry_use_case_template',
    targetEntityId: doc._id,
    summary: `${created ? 'Marked' : 'Updated'} industry template ${doc.templateId}`,
    details: {
      templateId: doc.templateId,
      sourceSimulationId: doc.sourceSimulationId,
      sourceCompanyId: doc.sourceCompanyId,
      status: doc.status,
    },
  });

  return { created, template: toAdminDto(doc) };
}

async function updateTemplate(id, { actorEmail, actorRole, ...input }) {
  const doc = await IndustryUseCaseTemplate.findById(id);
  if (!doc) {
    throw httpError(404, 'Industry template not found');
  }

  if (input.displayName != null) {
    const displayName = String(input.displayName).trim();
    if (!displayName) throw httpError(400, 'displayName is required');
    doc.displayName = displayName;
  }
  if (input.templateId != null) {
    const templateId = normalizeTemplateId(input.templateId);
    const clash = await IndustryUseCaseTemplate.findOne({ templateId, _id: { $ne: doc._id } });
    if (clash) throw httpError(409, `templateId already in use: ${templateId}`);
    doc.templateId = templateId;
  }
  if (input.status != null) {
    doc.status = assertValidStatus(input.status);
  }
  if (input.version != null) {
    doc.version = String(input.version).trim() || doc.version;
  }
  if (input.summary != null) {
    doc.summary = String(input.summary).trim();
  }
  if (input.defaultStartRoute != null) {
    doc.defaultStartRoute = String(input.defaultStartRoute).trim();
  }
  if (input.provisionedHtml != null) {
    doc.provisionedHtml = sanitizePresentationHtml(input.provisionedHtml);
  }
  if (input.canDoHtml != null) {
    doc.canDoHtml = sanitizePresentationHtml(input.canDoHtml);
  }
  if (input.lockedHtml != null) {
    doc.lockedHtml = sanitizePresentationHtml(input.lockedHtml);
  }
  if (input.videoUrl != null) {
    doc.videoUrl = String(input.videoUrl).trim().slice(0, 500);
  }
  if (input.sortOrder != null) {
    doc.sortOrder = Number.isFinite(Number(input.sortOrder)) ? Number(input.sortOrder) : doc.sortOrder;
  }

  await doc.save();
  await writeAudit({
    actorEmail,
    actorRole,
    actionType: 'industry_template.updated',
    targetEntityType: 'industry_use_case_template',
    targetEntityId: doc._id,
    summary: `Updated industry template ${doc.templateId}`,
    details: { templateId: doc.templateId, status: doc.status },
  });
  return toAdminDto(doc);
}

async function unmarkTemplate(id, { actorEmail, actorRole } = {}) {
  return updateTemplate(id, { actorEmail, actorRole, status: 'inactive' });
}

async function deleteTemplate(id, { actorEmail, actorRole } = {}) {
  const doc = await IndustryUseCaseTemplate.findById(id);
  if (!doc) {
    throw httpError(404, 'Industry template not found');
  }
  const snapshot = toAdminDto(doc);
  await IndustryUseCaseTemplate.deleteOne({ _id: doc._id });
  await writeAudit({
    actorEmail,
    actorRole,
    actionType: 'industry_template.deleted',
    targetEntityType: 'industry_use_case_template',
    targetEntityId: doc._id,
    summary: `Deleted industry template ${doc.templateId}`,
    details: {
      templateId: doc.templateId,
      sourceSimulationId: doc.sourceSimulationId,
      sourceCompanyId: doc.sourceCompanyId,
    },
  });
  return snapshot;
}

async function findTemplateBySourceSimulationSMID(simulationSMID) {
  const id = String(simulationSMID || '').trim();
  if (!id) return null;
  return IndustryUseCaseTemplate.findOne({
    $or: [
      { sourceSimulationSMID: id },
      { sourceSimulationId: id },
    ],
  }).select('templateId status sourceSimulationSMID sourceSimulationId').lean();
}

module.exports = {
  TEMPLATE_STATUSES,
  canManageIndustryTemplates,
  isTiemacEmail,
  isInternalTiemacTenant,
  resolveIsTiemac,
  normalizeTemplateId,
  assertValidStatus,
  toPublicDto,
  toAdminDto,
  filterActiveTemplates,
  buildTemplateFields,
  listActiveTemplates,
  listTemplates,
  getTemplateById,
  getActiveTemplateByTemplateId,
  getActiveTemplateRecord,
  listMarkableSimulations,
  markSimulation,
  updateTemplate,
  unmarkTemplate,
  deleteTemplate,
  findTemplateBySourceSimulationSMID,
};
