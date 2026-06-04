const entitlementService = require('../services/entitlementService');
const { FEATURE_FLAG } = require('../config');

/**
 * Call before saving a new simulation (non-draft).
 * Returns { blocked, statusCode, body } or null if allowed.
 */
async function enforceSimulationCreate(companyID, isDraft) {
  if (!FEATURE_FLAG || isDraft) return null;

  const access = await entitlementService.canAccess({
    companyId: companyID,
    featureKey: 'create_simulation',
    scope: 'create',
  });
  if (!access.allowed && access.reason !== 'no_tenant_record_legacy') {
    return {
      blocked: true,
      statusCode: 403,
      body: { status: false, message: 'Simulation creation not allowed', reason: access.reason },
    };
  }

  const quota = await entitlementService.checkSimulationQuota(companyID);
  if (!quota.allowed) {
    return {
      blocked: true,
      statusCode: 403,
      body: {
        status: false,
        message: 'Monthly simulation limit reached',
        limit: quota.limit,
        used: quota.used,
      },
    };
  }

  return null;
}

async function recordSimulationCreated(companyID, isDraft) {
  if (!FEATURE_FLAG || isDraft) return;
  await entitlementService.incrementSimulationUsage(companyID);
}

module.exports = { enforceSimulationCreate, recordSimulationCreated };
