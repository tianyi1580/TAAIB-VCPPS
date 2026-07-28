const TenantFeatureProvisioning = require('../models/TenantFeatureProvisioning');
const { KEYCLOAK_RESOURCES } = require('../config');
const { writeAudit } = require('./auditService');

const FEATURE_DEFINITIONS = [
  {
    featureKey: 'basyx_visual_access',
    resourceName: KEYCLOAK_RESOURCES.BASYX_VISUAL_ACCESS,
    externalSystem: 'basyx',
    requested: (tenant) => !!tenant?.needsBasyxAccess,
  },
  {
    featureKey: 'influxdb_visual_access',
    resourceName: KEYCLOAK_RESOURCES.INFLUXDB_VISUAL_ACCESS,
    externalSystem: 'influxdb',
    requested: (tenant) => !!tenant?.needsInfluxdbAccess,
  },
  {
    featureKey: 'oip_3d_visualization',
    resourceName: KEYCLOAK_RESOURCES.OIP_3D_VISUALIZATION,
    externalSystem: 'oip3d',
    requested: (tenant) => !!tenant?.needsOip3d,
  },
  {
    featureKey: 'runtime_io_machine',
    resourceName: KEYCLOAK_RESOURCES.RUNTIME_IO_MACHINE,
    externalSystem: 'runtime_io',
    requested: (tenant) => String(tenant?.needsPhysicalMachineConnectivity || 'none') !== 'none',
  },
];

function planAllowsFeature(plan, def) {
  return !!plan?.allowedFeatures?.includes(def.resourceName);
}

function buildDesiredFeatures(tenant, plan) {
  return FEATURE_DEFINITIONS.map((def) => {
    const requested = def.requested(tenant);
    const enabled = planAllowsFeature(plan, def);
    return {
      ...def,
      desiredState: enabled ? 'required' : 'not_required',
      status: enabled ? 'provisioned' : 'not_required',
      statusReason: enabled
        ? (requested ? 'requested_and_entitled' : 'entitled_by_plan')
        : (requested ? 'requested_but_not_in_plan' : 'not_in_plan'),
      details: {
        requested,
        enabledByPlan: enabled,
        companyId: tenant?.companyId ? String(tenant.companyId) : null,
      },
    };
  });
}

async function provisionTenantFeatureSystems(tenant, plan, actorEmail = 'system') {
  if (!tenant?._id) return [];
  const desired = buildDesiredFeatures(tenant, plan);
  const now = new Date();
  const results = [];

  for (const feature of desired) {
    const record = await TenantFeatureProvisioning.findOneAndUpdate(
      { tenantId: tenant._id, featureKey: feature.featureKey },
      {
        $set: {
          companyId: tenant.companyId,
          externalSystem: feature.externalSystem,
          desiredState: feature.desiredState,
          status: feature.status,
          statusReason: feature.statusReason,
          provisionedAt: feature.status === 'provisioned' ? now : undefined,
          suspendedAt: undefined,
          lastAttemptedAt: now,
          lastError: null,
          details: {
            ...feature.details,
            planCode: plan?.planCode || null,
            planName: plan?.planDisplayName || null,
          },
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    await writeAudit({
      tenantId: tenant._id,
      actorEmail,
      actionType: feature.status === 'provisioned' ? 'tenant.feature_provisioned' : 'tenant.feature_not_required',
      targetEntityType: 'tenant_feature_provisioning',
      targetEntityId: String(record._id),
      summary: `${feature.externalSystem} ${feature.status} for ${feature.featureKey}`,
      details: {
        desiredState: feature.desiredState,
        statusReason: feature.statusReason,
        planCode: plan?.planCode || null,
      },
    });

    results.push(record);
  }

  return results;
}

async function setTenantFeatureSystemsStatus(tenant, status, actorEmail = 'system', reason = null) {
  if (!tenant?._id) return { matched: 0 };
  const update = {
    status,
    statusReason: reason || status,
    lastAttemptedAt: new Date(),
  };
  if (status === 'suspended') update.suspendedAt = new Date();
  if (status === 'provisioned') update.suspendedAt = undefined;

  const res = await TenantFeatureProvisioning.updateMany(
    { tenantId: tenant._id, desiredState: 'required' },
    { $set: update }
  );

  await writeAudit({
    tenantId: tenant._id,
    actorEmail,
    actionType: `tenant.feature_status_${status}`,
    targetEntityType: 'subscription_tenant',
    targetEntityId: String(tenant._id),
    summary: `Feature-system provisioning state set to ${status}`,
    details: { reason: reason || status },
  });

  return res;
}

module.exports = {
  FEATURE_DEFINITIONS,
  buildDesiredFeatures,
  provisionTenantFeatureSystems,
  setTenantFeatureSystemsStatus,
};
