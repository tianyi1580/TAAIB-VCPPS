/**
 * Clone a golden SimulationHistory into a customer tenant.
 * Does not mutate the source. Does not copy live Vcpps runtime or BaSyx shells.
 */
const SimulationHistory = require('../../models/SimulationHistory');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const { TENANT_LIFECYCLE } = require('../config');
const { writeAudit } = require('./auditService');
const { getActiveTemplateRecord } = require('./industryTemplateService');
const {
  loadPayloadFromGridFS,
  offloadHeavyFieldsIfNeeded,
} = require('../../lib/simulationPayloadStore');
const { recordSimulationCreated } = require('../enforcement/simulationLimits');

const SMID_KEYS = [
  'simulationSMID',
  'sensorSMID',
  'actuatorSMID',
  'companySMID',
  'plcSMID',
  'processAreaSMID',
  'machinarySMID',
  'vcppsPASMID',
  'vcppsMachinarySMID',
];

function remapString(value, replacements) {
  if (typeof value !== 'string' || !value) return value;
  let out = value;
  for (const [from, to] of replacements) {
    if (!from || from === to) continue;
    if (out.includes(from)) out = out.split(from).join(to);
  }
  return out;
}

function remapDeep(value, replacements) {
  if (value == null) return value;
  if (typeof value === 'string') return remapString(value, replacements);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((item) => remapDeep(item, replacements));
  if (typeof value === 'object') {
    if (value._bsontype === 'ObjectId') return value;
    const out = {};
    for (const [key, nested] of Object.entries(value)) {
      out[key] = remapDeep(nested, replacements);
    }
    return out;
  }
  return value;
}

async function rehydrate(record) {
  if (!record) return null;
  if (!record.payloadFileId) return record;
  try {
    const bundle = await loadPayloadFromGridFS(record.payloadFileId);
    return {
      ...record,
      metadata: bundle.metadata ?? record.metadata ?? null,
      simulationData: bundle.simulationData ?? record.simulationData ?? [],
      plcs: bundle.plcs ?? record.plcs ?? [],
    };
  } catch (err) {
    throw new Error(`Failed to load golden starter payload: ${err.message}`);
  }
}

function buildClonePayload(source, { targetCompanyId, targetUserId, templateId }) {
  const replacements = [
    [String(source.companyID || ''), String(targetCompanyId)],
    [String(source.userID || ''), String(targetUserId || source.userID || '')],
  ].filter(([from, to]) => from && to && from !== to);

  const cloned = remapDeep({ ...source }, replacements);
  delete cloned._id;
  delete cloned.__v;
  delete cloned.createdAt;
  delete cloned.updatedAt;
  delete cloned.payloadFileId;

  cloned.companyID = String(targetCompanyId);
  cloned.userID = String(targetUserId || cloned.userID || '');
  cloned.isDraft = false;
  cloned.draftName = '';
  cloned.status = 'created';

  for (const key of SMID_KEYS) {
    if (cloned[key] != null) cloned[key] = remapString(String(cloned[key]), replacements);
  }

  const meta = cloned.metadata && typeof cloned.metadata === 'object' && !Array.isArray(cloned.metadata)
    ? cloned.metadata
    : {};
  cloned.metadata = {
    ...meta,
    industryExplorer: {
      clonedFromTemplateId: templateId,
      clonedFromSimulationId: String(source._id),
      clonedAt: new Date().toISOString(),
    },
  };
  return cloned;
}

async function findExistingClone(tenant) {
  if (tenant.provisionedSimulationId) {
    const existing = await SimulationHistory.findById(tenant.provisionedSimulationId)
      .select('_id companyID simulationSMID')
      .lean();
    if (existing && String(existing.companyID) === String(tenant.companyId)) {
      return existing;
    }
  }
  if (!tenant.industryTemplateId || !tenant.companyId) return null;
  return SimulationHistory.findOne({
    companyID: String(tenant.companyId),
    'metadata.industryExplorer.clonedFromTemplateId': tenant.industryTemplateId,
  }).select('_id companyID simulationSMID').lean();
}

async function resolveTargetUserId(tenant) {
  const primary = await SubscriptionTenantUser.findOne({
    tenantId: tenant._id,
    isPrimaryContact: true,
  }).lean();
  return primary?.keycloakUserId || tenant.keycloakUserId || primary?.userEmail || 'industry-explorer';
}

async function provisionStarterForTenant(tenant, actorEmail = 'system') {
  if (!tenant?.industryTemplateId) {
    return { skipped: true, reason: 'no_template_selected' };
  }

  const alreadyCopied = await findExistingClone(tenant);
  if (alreadyCopied) {
    if (String(tenant.provisionedSimulationId) !== String(alreadyCopied._id)
      || tenant.industryProvisioningStatus !== 'ready') {
      tenant.provisionedSimulationId = String(alreadyCopied._id);
      tenant.industryProvisioningStatus = 'ready';
      await tenant.save();
    }
    return {
      skipped: true,
      reason: 'already_copied',
      simulationId: String(alreadyCopied._id),
      simulationSMID: alreadyCopied.simulationSMID,
    };
  }

  const template = await getActiveTemplateRecord(tenant.industryTemplateId);
  const source = await rehydrate(
    await SimulationHistory.findById(template.sourceSimulationId).lean()
  );
  if (!source || source.isDraft) {
    throw new Error('Golden starter simulation is missing or is a draft');
  }

  const targetUserId = await resolveTargetUserId(tenant);
  const payload = buildClonePayload(source, {
    targetCompanyId: tenant.companyId,
    targetUserId,
    templateId: template.templateId,
  });
  const explorerMeta = payload.metadata?.industryExplorer;
  await offloadHeavyFieldsIfNeeded(payload, `explorer_${template.templateId}_${tenant.companyId}`);
  if (explorerMeta) {
    payload.metadata = { ...(payload.metadata || {}), industryExplorer: explorerMeta };
  }

  const saved = await SimulationHistory.create(payload);
  await recordSimulationCreated(String(tenant.companyId));

  tenant.provisionedSimulationId = String(saved._id);
  tenant.industryProvisioningStatus = 'ready';
  await tenant.save();

  await writeAudit({
    tenantId: tenant._id,
    actorEmail,
    actionType: 'industry_explorer.starter_copied',
    targetEntityType: 'simulation_history',
    targetEntityId: saved._id,
    summary: `Copied industry starter ${template.templateId} into tenant`,
    details: {
      templateId: template.templateId,
      sourceSimulationId: String(source._id),
      simulationSMID: saved.simulationSMID,
    },
  });

  return {
    skipped: false,
    simulationId: String(saved._id),
    simulationSMID: saved.simulationSMID,
    templateId: template.templateId,
  };
}

async function tryProvisionStarterForTenant(tenant, actorEmail = 'system') {
  if (!tenant?.industryTemplateId) return { skipped: true, reason: 'no_template_selected' };
  try {
    return await provisionStarterForTenant(tenant, actorEmail);
  } catch (err) {
    console.warn('[industryStarterCopy] provision failed:', err.message);
    try {
      tenant.industryProvisioningStatus = 'failed';
      await tenant.save();
    } catch (saveErr) {
      console.warn('[industryStarterCopy] failed to persist failed status:', saveErr.message);
    }
    await writeAudit({
      tenantId: tenant._id,
      actorEmail,
      actionType: 'industry_explorer.starter_copy_failed',
      targetEntityType: 'subscription_tenant',
      targetEntityId: tenant._id,
      eventOutcome: 'failure',
      summary: `Industry starter copy failed: ${err.message}`,
      details: { templateId: tenant.industryTemplateId, error: err.message },
    }).catch(() => {});
    return { skipped: false, failed: true, error: err.message };
  }
}

async function loadStarterPrefill(templateId) {
  const template = await getActiveTemplateRecord(templateId);
  const source = await rehydrate(
    await SimulationHistory.findById(template.sourceSimulationId).lean()
  );
  if (!source || source.isDraft) {
    throw new Error('Golden starter simulation is missing or is a draft');
  }
  return {
    templateId: template.templateId,
    displayName: template.displayName,
    simulationName: source.simulationName || template.displayName,
    simulationDescription: source.simulationDescription || '',
    simulationData: source.simulationData || [],
    plcs: source.plcs || [],
    metadata: source.metadata && typeof source.metadata === 'object' ? source.metadata : {},
    multiplier: source.multiplier,
    productionTime: source.productionTime,
    target: source.target,
    productionTarget: source.productionTarget,
  };
}

async function tryProvisionIfActive(tenant, actorEmail) {
  if (!tenant || tenant.lifecycleStatus !== TENANT_LIFECYCLE.ACTIVE) {
    return { skipped: true, reason: 'tenant_not_active' };
  }
  return tryProvisionStarterForTenant(tenant, actorEmail);
}

module.exports = {
  SMID_KEYS,
  remapString,
  remapDeep,
  buildClonePayload,
  loadStarterPrefill,
  provisionStarterForTenant,
  tryProvisionStarterForTenant,
  tryProvisionIfActive,
};
