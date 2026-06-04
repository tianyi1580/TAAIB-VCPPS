const PlanEntitlement = require('../models/PlanEntitlement');
const KeycloakResourceMapping = require('../models/KeycloakResourceMapping');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const Tenant = require('../models/Tenant');
const TenantSubscription = require('../models/TenantSubscription');
const UsageCounter = require('../models/UsageCounter');
const { TENANT_LIFECYCLE } = require('../config');

const ACTIVE_STATUSES = [
  TENANT_LIFECYCLE.ACTIVE,
  TENANT_LIFECYCLE.PROVISIONING,
  TENANT_LIFECYCLE.PAYMENT_CONFIRMED,
];

function currentPeriodKey(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function resolveTenantByCompanyId(companyId) {
  return Tenant.findOne({ companyId });
}

async function getPlanForTenant(tenant) {
  if (!tenant?.approvedPlanId) return null;
  return SubscriptionPlan.findById(tenant.approvedPlanId);
}

async function getEntitlementsForPlan(planId) {
  return PlanEntitlement.find({ planId });
}

async function canAccess({ companyId, featureKey, scope, keycloakRoles = [] }) {
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) {
    return { allowed: true, reason: 'no_tenant_record_legacy' };
  }
  if (!ACTIVE_STATUSES.includes(tenant.lifecycleStatus)) {
    return { allowed: false, reason: 'tenant_not_active', status: tenant.lifecycleStatus };
  }

  const plan = await getPlanForTenant(tenant);
  if (!plan) {
    return { allowed: false, reason: 'no_plan_assigned' };
  }

  const entitlement = await PlanEntitlement.findOne({ planId: plan._id, featureKey });
  if (!entitlement || !entitlement.enabled) {
    return { allowed: false, reason: 'feature_not_in_plan' };
  }

  if (scope && entitlement.scopes?.length && !entitlement.scopes.includes(scope)) {
    return { allowed: false, reason: 'scope_not_allowed' };
  }

  const mapping = await KeycloakResourceMapping.findOne({ featureKey });
  if (mapping && keycloakRoles.length) {
    const roleOk = keycloakRoles.includes(plan.keycloakRoleName);
    if (!roleOk) {
      return { allowed: false, reason: 'keycloak_role_mismatch' };
    }
  }

  return { allowed: true, plan, tenant, entitlement };
}

async function checkSimulationQuota(companyId) {
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) return { allowed: true, remaining: Infinity };

  const plan = await getPlanForTenant(tenant);
  if (!plan) return { allowed: false, reason: 'no_plan' };

  const periodKey = currentPeriodKey();
  let counter = await UsageCounter.findOne({ tenantId: tenant._id, periodKey });
  if (!counter) {
    counter = await UsageCounter.create({ tenantId: tenant._id, periodKey });
  }

  const limit = plan.maxSimulationsPerMonth;
  const used = counter.simulationsCreated || 0;
  if (used >= limit) {
    return { allowed: false, reason: 'simulation_quota_exceeded', limit, used };
  }
  return { allowed: true, limit, used, remaining: limit - used };
}

async function incrementSimulationUsage(companyId) {
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) return;
  const periodKey = currentPeriodKey();
  await UsageCounter.findOneAndUpdate(
    { tenantId: tenant._id, periodKey },
    { $inc: { simulationsCreated: 1 } },
    { upsert: true, new: true }
  );
}

async function checkUserQuota(tenantId) {
  const tenant = await Tenant.findById(tenantId);
  const plan = await getPlanForTenant(tenant);
  if (!plan) return { allowed: false };
  const TenantUser = require('../models/TenantUser');
  const activeCount = await TenantUser.countDocuments({ tenantId, status: 'active' });
  if (activeCount >= plan.maxUsers) {
    return { allowed: false, reason: 'user_quota_exceeded', limit: plan.maxUsers, used: activeCount };
  }
  return { allowed: true, limit: plan.maxUsers, used: activeCount };
}

module.exports = {
  currentPeriodKey,
  resolveTenantByCompanyId,
  getPlanForTenant,
  getEntitlementsForPlan,
  canAccess,
  checkSimulationQuota,
  incrementSimulationUsage,
  checkUserQuota,
  ACTIVE_STATUSES,
};
