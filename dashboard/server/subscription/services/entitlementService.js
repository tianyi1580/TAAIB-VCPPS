/**
 * Feature entitlement resolution for subscription tenants.
 */
const mongoose = require('mongoose');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const PlanEntitlement = require('../models/PlanEntitlement');
const UsageCounter = require('../models/UsageCounter');
const { TENANT_LIFECYCLE } = require('../config');

const ACTIVE_STATUSES = [TENANT_LIFECYCLE.ACTIVE];

const PAYMENT_PENDING_STATUSES = [
  TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT,
  TENANT_LIFECYCLE.PAYMENT_PENDING,
];

function currentPeriodKey(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function periodBounds(date = new Date()) {
  const periodStart = new Date(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const periodEnd = new Date(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 23, 59, 59, 999);
  return { periodStart, periodEnd };
}

async function countSimulationsThisPeriod(companyId, date = new Date()) {
  const SimulationHistory = require('../../models/SimulationHistory');
  const { periodStart, periodEnd } = periodBounds(date);
  return SimulationHistory.countDocuments({
    companyID: String(companyId),
    isDraft: { $ne: true },
    createdAt: { $gte: periodStart, $lte: periodEnd },
  });
}

/**
 * Reconcile usage_counters with live tenant membership + simulation history.
 */
async function refreshTenantUsageSnapshot(tenant, plan) {
  if (!tenant?._id) return null;

  const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
  const periodKey = currentPeriodKey();
  const activeUserCount = await SubscriptionTenantUser.countDocuments({ tenantId: tenant._id, status: 'Active' });
  const maxAllowedUsers = plan?.unlimitedUsers ? 999999 : (plan?.maxUsers || 1);
  const simulationsCreatedThisPeriod = await countSimulationsThisPeriod(tenant.companyId);
  const maxSimulationsAllowedThisPeriod = plan?.unlimitedSimulations ? 999999 : (plan?.maxSimulationsPerMonth || 1);
  const runtimeMachineLimit = plan?.physicalMachineConnectivityLimit === 'unlimited'
    ? 999999
    : plan?.physicalMachineConnectivityLimit === 'one'
      ? 1
      : 0;

  let usageLimitStatus = 'normal';
  const userExceeded = maxAllowedUsers < 999999 && activeUserCount >= maxAllowedUsers;
  const simExceeded = maxSimulationsAllowedThisPeriod < 999999
    && simulationsCreatedThisPeriod >= maxSimulationsAllowedThisPeriod;
  const userNear = maxAllowedUsers < 999999 && activeUserCount >= Math.max(0, maxAllowedUsers - 1);
  const simNear = maxSimulationsAllowedThisPeriod < 999999
    && simulationsCreatedThisPeriod >= Math.max(0, maxSimulationsAllowedThisPeriod - 1);

  if (userExceeded || simExceeded) usageLimitStatus = 'exceeded';
  else if (userNear || simNear) usageLimitStatus = 'near_limit';

  return UsageCounter.findOneAndUpdate(
    { tenantId: tenant._id, periodKey },
    {
      $set: {
        activeUserCount,
        maxAllowedUsers,
        simulationsCreatedThisPeriod,
        maxSimulationsAllowedThisPeriod,
        runtimeMachineLimit,
        usageLimitStatus,
      },
    },
    { upsert: true, new: true }
  );
}

async function resolveEffectivePlanId(tenant) {
  if (
    tenant.pendingUpgradeFromPlanId
    && PAYMENT_PENDING_STATUSES.includes(tenant.lifecycleStatus)
  ) {
    return tenant.pendingUpgradeFromPlanId;
  }
  return tenant.approvedPlanId;
}

function isEntitlementActiveLifecycle(tenant) {
  if (ACTIVE_STATUSES.includes(tenant.lifecycleStatus)) return true;
  // Upgrade awaiting payment: keep current plan access until checkout completes
  if (
    tenant.pendingUpgradeFromPlanId
    && PAYMENT_PENDING_STATUSES.includes(tenant.lifecycleStatus)
  ) {
    return true;
  }
  return false;
}

async function resolveTenantByCompanyId(companyId) {
  if (!companyId) return null;
  const id = String(companyId);
  // Avoid CastError → 500 when localStorage/body has a non-ObjectId company id
  if (!mongoose.Types.ObjectId.isValid(id) || String(new mongoose.Types.ObjectId(id)) !== id) {
    return null;
  }
  try {
    return await SubscriptionTenant.findOne({ companyId: id });
  } catch (err) {
    console.warn('[entitlementService] tenant lookup failed:', err.message);
    return null;
  }
}

/**
 * Legacy companies without a SubscriptionTenant row are denied by default.
 * Opt-in only: SUBSCRIPTION_LEGACY_BYPASS=true (migration/cutover).
 */
function isLegacyBypassEnabled() {
  return String(process.env.SUBSCRIPTION_LEGACY_BYPASS || 'false').toLowerCase() === 'true';
}

/**
 * Feature access check.
 * Companies with a subscription tenant must be Active with plan entitlements.
 * Companies with no subscription row are denied unless SUBSCRIPTION_LEGACY_BYPASS=true.
 */
async function canAccess({ companyId, featureKey, scope, userEmail }) {
  try {
    try {
      const { hasAccessExemption } = require('./legacyAccessService');
      const exemption = await hasAccessExemption({ companyId, userEmail });
      if (exemption.exempt) {
        return { allowed: true, reason: `subscription_bypass_${exemption.scope}`, bypass: true };
      }
    } catch (err) {
      console.warn('[entitlementService] exemption check failed:', err.message);
    }

    const tenant = await resolveTenantByCompanyId(companyId);
    if (!tenant) {
      if (isLegacyBypassEnabled()) {
        return { allowed: true, reason: 'no_subscription_record_legacy' };
      }
      return { allowed: false, reason: 'no_subscription_record' };
    }

    const { checkTrialBillingStatus, checkFailedPaymentAccess } = require('./billingPolicyService');
    const trialStatus = await checkTrialBillingStatus(tenant);
    if (!trialStatus.active) {
      return { allowed: false, reason: trialStatus.reason || 'trial_expired', status: tenant.lifecycleStatus };
    }

    const paymentStatus = await checkFailedPaymentAccess(tenant);
    if (!paymentStatus.allowed) {
      return { allowed: false, reason: paymentStatus.reason || 'payment_failed', status: tenant.lifecycleStatus };
    }

    if (!isEntitlementActiveLifecycle(tenant)) {
      return { allowed: false, reason: 'tenant_not_active', status: tenant.lifecycleStatus };
    }

    const effectivePlanId = await resolveEffectivePlanId(tenant);
    if (!effectivePlanId) return { allowed: false, reason: 'no_plan_assigned' };

    let plan = null;
    try {
      plan = await SubscriptionPlan.findById(effectivePlanId);
    } catch (err) {
      console.warn('[entitlementService] plan lookup failed:', err.message);
      return { allowed: false, reason: 'plan_lookup_failed' };
    }
    if (!plan) return { allowed: false, reason: 'plan_not_found' };

    const entitlement = await PlanEntitlement.findOne({ planId: plan._id, featureKey });
    if (!entitlement || !entitlement.enabled) return { allowed: false, reason: 'feature_not_in_plan' };

    if (scope && entitlement.scopes?.length && !entitlement.scopes.includes(scope)) {
      return { allowed: false, reason: 'scope_not_allowed' };
    }

    return { allowed: true, plan, tenant, entitlement };
  } catch (err) {
    console.error('[entitlementService.canAccess]', err);
    if (isLegacyBypassEnabled()) {
      return { allowed: true, reason: 'entitlement_error_legacy_bypass' };
    }
    return { allowed: false, reason: 'entitlement_check_error', detail: err.message };
  }
}

async function checkSimulationQuota(companyId, userEmail) {
  try {
    const { hasAccessExemption } = require('./legacyAccessService');
    const exemption = await hasAccessExemption({ companyId, userEmail });
    if (exemption.exempt) {
      return { allowed: true, reason: `subscription_bypass_${exemption.scope}`, bypass: true };
    }
  } catch (err) {
    console.warn('[entitlementService] quota exemption check failed:', err.message);
  }

  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) {
    if (isLegacyBypassEnabled()) {
      return { allowed: true, reason: 'no_subscription_record_legacy' };
    }
    return { allowed: false, reason: 'no_subscription_record' };
  }

  const { checkTrialBillingStatus, checkFailedPaymentAccess } = require('./billingPolicyService');
  const trialStatus = await checkTrialBillingStatus(tenant);
  if (!trialStatus.active) {
    return { allowed: false, reason: trialStatus.reason || 'trial_expired' };
  }
  const paymentStatus = await checkFailedPaymentAccess(tenant);
  if (!paymentStatus.allowed) {
    return { allowed: false, reason: paymentStatus.reason || 'payment_failed' };
  }

  if (!isEntitlementActiveLifecycle(tenant)) {
    return { allowed: false, reason: 'tenant_not_active' };
  }

  const effectivePlanId = await resolveEffectivePlanId(tenant);
  const plan = await SubscriptionPlan.findById(effectivePlanId);
  if (!plan) return { allowed: false, reason: 'no_plan' };

  if (plan.unlimitedSimulations) return { allowed: true, unlimited: true, planCode: plan.planCode, planLevel: plan.level };

  const used = await countSimulationsThisPeriod(companyId);
  const limit = plan.maxSimulationsPerMonth;

  await refreshTenantUsageSnapshot(tenant, plan);

  if (used >= limit) {
    return { allowed: false, reason: 'quota_exceeded', used, limit, remaining: 0, planCode: plan.planCode, planLevel: plan.level };
  }
  return { allowed: true, used, limit, remaining: limit - used, planCode: plan.planCode, planLevel: plan.level };
}

async function checkLevel0Access(companyId, simulationCreatedAt) {
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) return { allowed: true };
  const plan = await SubscriptionPlan.findById(tenant.approvedPlanId);
  if (!plan || plan.planCode !== 'level0') return { allowed: true };
  if (!plan.trialDurationDays) return { allowed: true };
  const expiryMs = new Date(simulationCreatedAt).getTime() + plan.trialDurationDays * 24 * 60 * 60 * 1000;
  if (Date.now() > expiryMs) return { allowed: false, reason: 'level0_3day_expiry' };
  return { allowed: true };
}

async function checkUserQuota(tenantId) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) return { allowed: false, reason: 'tenant_not_found' };
  const plan = await SubscriptionPlan.findById(tenant.approvedPlanId);
  if (!plan) return { allowed: false, reason: 'no_plan' };
  if (plan.unlimitedUsers) return { allowed: true, unlimited: true };
  const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
  const activeCount = await SubscriptionTenantUser.countDocuments({ tenantId, status: 'Active' });
  if (activeCount >= plan.maxUsers) return { allowed: false, reason: 'user_quota_exceeded', used: activeCount, limit: plan.maxUsers };
  return { allowed: true, used: activeCount, limit: plan.maxUsers };
}

async function incrementSimulationUsage(companyId) {
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) return;
  const effectivePlanId = await resolveEffectivePlanId(tenant);
  const plan = effectivePlanId ? await SubscriptionPlan.findById(effectivePlanId) : null;
  await refreshTenantUsageSnapshot(tenant, plan);
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenant._id, 'usage.simulation_created');
  } catch (err) {
    console.warn('[entitlementService] BaSyx sync after simulation usage update failed:', err.message);
  }
}

async function incrementHistoricalUploadUsage(companyId) {
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) return null;

  const periodKey = currentPeriodKey();
  const usage = await UsageCounter.findOneAndUpdate(
    { tenantId: tenant._id, periodKey },
    {
      $setOnInsert: {
        tenantId: tenant._id,
        periodKey,
        usagePeriodStart: new Date(),
      },
      $inc: { historicalUploadsCount: 1 },
    },
    { upsert: true, new: true }
  );

  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenant._id, 'usage.historical_upload');
  } catch (err) {
    console.warn('[entitlementService] BaSyx sync after historical upload update failed:', err.message);
  }

  return usage;
}

module.exports = {
  canAccess,
  checkSimulationQuota,
  checkLevel0Access,
  checkUserQuota,
  incrementSimulationUsage,
  incrementHistoricalUploadUsage,
  countSimulationsThisPeriod,
  refreshTenantUsageSnapshot,
  currentPeriodKey,
  resolveTenantByCompanyId,
  isEntitlementActiveLifecycle,
  isLegacyBypassEnabled,
  ACTIVE_STATUSES,
};
