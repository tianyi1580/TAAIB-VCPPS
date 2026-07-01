const entitlementService = require('../services/entitlementService');

async function enforceUserInvite(tenantId) {
  const quota = await entitlementService.checkUserQuota(tenantId);
  if (!quota.allowed) {
    return {
      blocked: true,
      statusCode: 403,
      body: { status: false, message: `User limit reached for your subscription plan (${quota.used}/${quota.limit}).`, reason: quota.reason },
    };
  }
  return null;
}

module.exports = { enforceUserInvite };
