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
  return SubscriptionTenant.findOne({ companyId });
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
async function canAccess({ companyId, featureKey, scope }) {
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) {
    if (isLegacyBypassEnabled()) {
      return { allowed: true, reason: 'no_subscription_record_legacy' };
    }
    return { allowed: false, reason: 'no_subscription_record' };
  }

  if (!isEntitlementActiveLifecycle(tenant)) {
    return { allowed: false, reason: 'tenant_not_active', status: tenant.lifecycleStatus };
  }

  const effectivePlanId = await resolveEffectivePlanId(tenant);
  if (!effectivePlanId) return { allowed: false, reason: 'no_plan_assigned' };

  const plan = await SubscriptionPlan.findById(effectivePlanId);
  if (!plan) return { allowed: false, reason: 'plan_not_found' };

  const entitlement = await PlanEntitlement.findOne({ planId: plan._id, featureKey });
  if (!entitlement || !entitlement.enabled) return { allowed: false, reason: 'feature_not_in_plan' };

  if (scope && entitlement.scopes?.length && !entitlement.scopes.includes(scope)) {
    return { allowed: false, reason: 'scope_not_allowed' };
  }

  return { allowed: true, plan, tenant, entitlement };
}

async function checkSimulationQuota(companyId) {
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) {
    if (isLegacyBypassEnabled()) {
      return { allowed: true, reason: 'no_subscription_record_legacy' };
    }
    return { allowed: false, reason: 'no_subscription_record' };
  }

  if (!isEntitlementActiveLifecycle(tenant)) {
    return { allowed: false, reason: 'tenant_not_active' };
  }

  const effectivePlanId = await resolveEffectivePlanId(tenant);
  const plan = await SubscriptionPlan.findById(effectivePlanId);
  if (!plan) return { allowed: false, reason: 'no_plan' };

  if (plan.unlimitedSimulations) return { allowed: true, unlimited: true };

  const periodKey = currentPeriodKey();
  const counter = await UsageCounter.findOne({ tenantId: tenant._id, periodKey });
  const used = counter?.simulationsCreatedThisPeriod || 0;
  const limit = plan.maxSimulationsPerMonth;

  if (used >= limit) return { allowed: false, reason: 'quota_exceeded', used, limit, remaining: 0 };
  return { allowed: true, used, limit, remaining: limit - used };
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
  const periodKey = currentPeriodKey();
  await UsageCounter.findOneAndUpdate(
    { tenantId: tenant._id, periodKey },
    { $inc: { simulationsCreatedThisPeriod: 1 } },
    { upsert: true, new: true }
  );
}

module.exports = {
  canAccess,
  checkSimulationQuota,
  checkLevel0Access,
  checkUserQuota,
  incrementSimulationUsage,
  currentPeriodKey,
  resolveTenantByCompanyId,
  isLegacyBypassEnabled,
  ACTIVE_STATUSES,
};
