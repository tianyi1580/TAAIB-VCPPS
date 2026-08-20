const entitlementService = require('../services/entitlementService');

async function enforceSimulationCreate(companyID) {
  if (!companyID) {
    if (entitlementService.isLegacyBypassEnabled()) return null;
    return {
      blocked: true,
      statusCode: 403,
      body: {
        status: false,
        message: 'companyID is required for simulation entitlement checks',
        reason: 'missing_company_id',
      },
    };
  }

  const access = await entitlementService.canAccess({ companyId: companyID, featureKey: 'simulation_module', scope: 'create' });
  if (!access.allowed) {
    return {
      blocked: true,
      statusCode: 403,
      body: {
        status: false,
        message: 'Simulation creation not allowed for your current subscription status.',
        reason: access.reason,
      },
    };
  }

  const quota = await entitlementService.checkSimulationQuota(companyID);
  if (!quota.allowed) {
    return {
      blocked: true,
      statusCode: 403,
      body: {
        status: false,
        message: `Monthly simulation limit reached (${quota.used || 0}/${quota.limit || 0}).`,
        reason: quota.reason,
        limit: quota.limit,
        used: quota.used,
      },
    };
  }

  return null;
}

async function enforceSimulationRetrieval(companyID, simulation) {
  if (!companyID) {
    if (entitlementService.isLegacyBypassEnabled()) return null;
    return {
      blocked: true,
      statusCode: 403,
      body: {
        status: false,
        message: 'companyID is required for simulation entitlement checks',
        reason: 'missing_company_id',
      },
    };
  }
  if (!simulation) return null;

  const access = await entitlementService.canAccess({ companyId: companyID, featureKey: 'simulation_module', scope: 'view' });
  if (!access.allowed) {
    return {
      blocked: true,
      statusCode: 403,
      body: {
        status: false,
        message: 'Simulation retrieval not allowed.',
        reason: access.reason,
      },
    };
  }

  if (access.plan?.planCode === 'level0' && simulation.createdAt) {
    const check = await entitlementService.checkLevel0Access(companyID, simulation.createdAt);
    if (!check.allowed) {
      return {
        blocked: true,
        statusCode: 403,
        body: {
          status: false,
          message: 'Level 0 simulation access expired (3-day limit).',
          reason: check.reason,
        },
      };
    }
  }

  return null;
}

async function enforceSimulationDelete(companyID, userEmail) {
  if (!companyID) {
    if (entitlementService.isLegacyBypassEnabled()) return null;
    return {
      blocked: true,
      statusCode: 403,
      body: {
        status: false,
        message: 'companyID is required for simulation entitlement checks',
        reason: 'missing_company_id',
      },
    };
  }

  const base = { companyId: companyID, featureKey: 'simulation_module', userEmail };
  let access = await entitlementService.canAccess({ ...base, scope: 'delete' });
  // Plans seeded before delete scope was added may only grant create/view/execute.
  // Role middleware already restricts delete to simulation_admin / tenant_admin.
  if (!access.allowed && access.reason === 'scope_not_allowed') {
    access = await entitlementService.canAccess({ ...base, scope: 'create' });
  }
  if (!access.allowed) {
    return {
      blocked: true,
      statusCode: 403,
      body: {
        status: false,
        message: 'Simulation deletion not allowed for your current subscription.',
        reason: access.reason,
      },
    };
  }
  return null;
}

async function recordSimulationCreated(companyID) {
  if (!companyID) return;
  await entitlementService.incrementSimulationUsage(companyID);
}

module.exports = {
  enforceSimulationCreate,
  enforceSimulationRetrieval,
  enforceSimulationDelete,
  recordSimulationCreated,
};
