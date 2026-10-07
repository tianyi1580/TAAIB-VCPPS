/**
 * Side effects when a tenant loses paid/trial access (expire / suspend).
 * Pause runtime (do not delete) so upgrade can resume the same starter.
 */
const SimulationHistory = require('../../models/SimulationHistory');
const Vcpps = require('../../models/Vcpps');
const { writeAudit } = require('./auditService');

/**
 * Flip all company vCPPS / history from running → stopped.
 * Node-RED cyclic inject only processes payload.status === 'running'.
 */
async function pauseTenantSimulations(tenant) {
  const companyId = tenant?.companyId ? String(tenant.companyId) : null;
  if (!companyId) {
    return { pausedSmids: 0, vcppsModified: 0, reason: 'no_company_id' };
  }

  const running = await SimulationHistory.find({
    companyID: companyId,
    status: 'running',
    isDraft: { $ne: true },
  })
    .select('simulationSMID')
    .lean();

  const smids = [
    ...new Set(
      running
        .map((r) => String(r.simulationSMID || '').trim())
        .filter(Boolean)
    ),
  ];

  for (const simulationSMID of smids) {
    await Vcpps.updateMany(
      {
        'payload.simulationSMID': simulationSMID,
        $or: [
          { 'payload.companyId': companyId },
          { 'payload.companyID': companyId },
        ],
      },
      { $set: { 'payload.status': 'stopped' } }
    );
    await SimulationHistory.updateMany(
      { simulationSMID, companyID: companyId },
      { $set: { status: 'stopped' } }
    );
  }

  // Catch any running Vcpps rows that history missed
  const vcppsResult = await Vcpps.updateMany(
    {
      $or: [
        { 'payload.companyId': companyId },
        { 'payload.companyID': companyId },
      ],
      'payload.status': 'running',
    },
    { $set: { 'payload.status': 'stopped' } }
  );

  return {
    pausedSmids: smids.length,
    vcppsModified: vcppsResult.modifiedCount || vcppsResult.nModified || 0,
  };
}

/**
 * Revoke Grafana org membership, pause sims, mark feature systems suspended.
 * Safe to call repeatedly (idempotent-ish).
 */
async function revokeTenantRuntimeAccess(tenant, actorEmail, reason) {
  const results = {
    grafana: null,
    simulations: null,
    features: null,
    errors: [],
  };

  try {
    const { suspendTenantGrafanaAccess } = require('./grafanaService');
    results.grafana = await suspendTenantGrafanaAccess(tenant, actorEmail);
  } catch (err) {
    results.errors.push(`grafana: ${err.message}`);
    console.warn('[tenantAccessRevocation] Grafana suspend failed:', err.message);
  }

  try {
    results.simulations = await pauseTenantSimulations(tenant);
  } catch (err) {
    results.errors.push(`simulations: ${err.message}`);
    console.warn('[tenantAccessRevocation] pause sims failed:', err.message);
  }

  try {
    const { setTenantFeatureSystemsStatus } = require('./featureProvisioningService');
    results.features = await setTenantFeatureSystemsStatus(
      tenant,
      'suspended',
      actorEmail,
      reason || 'access_revoked'
    );
  } catch (err) {
    results.errors.push(`features: ${err.message}`);
    console.warn('[tenantAccessRevocation] feature suspend failed:', err.message);
  }

  try {
    await writeAudit({
      tenantId: tenant._id,
      actorEmail,
      actionType: 'tenant.runtime_access_revoked',
      targetEntityType: 'subscription_tenant',
      targetEntityId: String(tenant._id),
      summary: reason || 'Runtime access revoked (Grafana + pause sims)',
      details: {
        grafana: results.grafana,
        simulations: results.simulations,
        features: results.features,
        errors: results.errors,
      },
    });
  } catch (err) {
    console.warn('[tenantAccessRevocation] audit failed:', err.message);
  }

  return results;
}

module.exports = {
  pauseTenantSimulations,
  revokeTenantRuntimeAccess,
};
