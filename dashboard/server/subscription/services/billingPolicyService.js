const configService = require('./configService');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const TenantSubscription = require('../models/TenantSubscription');
const {
  CONFIG_KEYS,
  TENANT_LIFECYCLE,
  PAYMENT_ACTIVATION_POLICIES,
  FAILED_PAYMENT_POLICIES,
  BILLING_INTERVALS,
  PLAN_CODES,
} = require('../config');
const { writeAudit } = require('./auditService');

function mapBillingTypeToInterval(billingType) {
  const map = {
    monthly: BILLING_INTERVALS.MONTH,
    annual: BILLING_INTERVALS.YEAR,
    pilot_fixed_term: BILLING_INTERVALS.PILOT,
    enterprise_custom: BILLING_INTERVALS.CUSTOM,
    free: BILLING_INTERVALS.MONTH,
  };
  return map[billingType] || billingType || BILLING_INTERVALS.MONTH;
}

async function getPlatformPaymentActivationPolicy() {
  const value = await configService.getConfig(CONFIG_KEYS.STRIPE_PAYMENT_ACTIVATION_POLICY);
  return value || PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED;
}

async function getFailedPaymentPolicy() {
  const value = await configService.getConfig(CONFIG_KEYS.STRIPE_FAILED_PAYMENT_POLICY);
  return value || FAILED_PAYMENT_POLICIES.GRACE_7_DAYS;
}

async function getDefaultBillingInterval() {
  const value = await configService.getConfig(CONFIG_KEYS.STRIPE_DEFAULT_BILLING_INTERVAL);
  return value || BILLING_INTERVALS.MONTH;
}

/**
 * Resolve effective activation policy for a plan (plan rules override platform default).
 */
function resolvePlanActivationPolicy(plan, platformPolicy) {
  if (!plan) return platformPolicy || PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED;

  if (plan.paymentCollectionEnabled === false) {
    return PAYMENT_ACTIVATION_POLICIES.PAYMENT_BYPASS;
  }

  if (
    plan.planCode === PLAN_CODES.LEVEL_0
    || (plan.trialDurationDays && plan.trialDurationDays > 0 && !plan.requiresPayment)
  ) {
    return PAYMENT_ACTIVATION_POLICIES.TRIAL_THEN_BILLING;
  }

  if (
    plan.requiresManualQuote
    || plan.billingType === 'pilot_fixed_term'
    || plan.billingType === 'enterprise_custom'
    || plan.planCode === PLAN_CODES.PILOT
    || plan.planCode === PLAN_CODES.FULL_SCALE
  ) {
    return PAYMENT_ACTIVATION_POLICIES.MANUAL_PAYMENT;
  }

  if (!plan.requiresPayment) {
    return PAYMENT_ACTIVATION_POLICIES.PAYMENT_BYPASS;
  }

  if (platformPolicy === PAYMENT_ACTIVATION_POLICIES.PAYMENT_BYPASS) {
    return PAYMENT_ACTIVATION_POLICIES.PAYMENT_BYPASS;
  }

  if (platformPolicy === PAYMENT_ACTIVATION_POLICIES.TRIAL_THEN_BILLING && plan.trialDurationDays) {
    return PAYMENT_ACTIVATION_POLICIES.TRIAL_THEN_BILLING;
  }

  if (platformPolicy === PAYMENT_ACTIVATION_POLICIES.AUTO_ON_APPROVAL) {
    return PAYMENT_ACTIVATION_POLICIES.AUTO_ON_APPROVAL;
  }

  if (platformPolicy === PAYMENT_ACTIVATION_POLICIES.MANUAL_PAYMENT) {
    return PAYMENT_ACTIVATION_POLICIES.MANUAL_PAYMENT;
  }

  return PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED;
}

/**
 * Determine tenant lifecycle + billing actions after admin approval (slide 19).
 */
async function resolvePostApprovalOutcome(plan, platformPolicyOverride) {
  const platformPolicy = platformPolicyOverride || await getPlatformPaymentActivationPolicy();
  const policy = resolvePlanActivationPolicy(plan, platformPolicy);
  const billingInterval = mapBillingTypeToInterval(plan?.billingType)
    || await getDefaultBillingInterval();

  const base = {
    policy,
    platformPolicy,
    billingInterval,
    requiresCheckout: false,
    provisionImmediately: false,
    autoStartCheckout: false,
    trialEndsAt: null,
    manualPayment: false,
  };

  switch (policy) {
    case PAYMENT_ACTIVATION_POLICIES.PAYMENT_BYPASS:
      return { ...base, provisionImmediately: true };

    case PAYMENT_ACTIVATION_POLICIES.TRIAL_THEN_BILLING: {
      const trialDays = plan?.trialDurationDays;
      if (!trialDays || trialDays < 1) {
        return {
          ...base,
          provisionImmediately: true,
          trialEndsAt: null,
          requiresCheckout: false,
        };
      }
      const trialEndsAt = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000);
      return {
        ...base,
        provisionImmediately: true,
        trialEndsAt,
        requiresCheckout: false,
      };
    }

    case PAYMENT_ACTIVATION_POLICIES.AUTO_ON_APPROVAL:
      return {
        ...base,
        requiresCheckout: true,
        autoStartCheckout: true,
      };

    case PAYMENT_ACTIVATION_POLICIES.MANUAL_PAYMENT:
      return {
        ...base,
        requiresCheckout: Boolean(plan?.requiresPayment),
        manualPayment: true,
      };

    case PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED:
    default:
      return {
        ...base,
        requiresCheckout: Boolean(plan?.requiresPayment),
      };
  }
}

async function planRequiresCheckout(plan) {
  const outcome = await resolvePostApprovalOutcome(plan);
  return outcome.requiresCheckout;
}

async function applyTrialSubscription({ tenantId, planId, trialEndsAt, billingInterval }) {
  if (!trialEndsAt) return null;
  return TenantSubscription.findOneAndUpdate(
    { tenantId },
    {
      planId,
      subscriptionStatus: 'trial',
      paymentStatus: 'none',
      effectiveStartDate: new Date(),
      effectiveEndDate: trialEndsAt,
      billingInterval: billingInterval || BILLING_INTERVALS.MONTH,
    },
    { upsert: true, new: true },
  );
}

async function checkTrialBillingStatus(tenant) {
  if (!tenant?._id) return { active: true };
  const sub = await TenantSubscription.findOne({ tenantId: tenant._id });
  if (!sub || sub.subscriptionStatus !== 'trial' || !sub.effectiveEndDate) {
    return { active: true };
  }
  if (new Date() <= new Date(sub.effectiveEndDate)) {
    return { active: true, trial: true, trialEndsAt: sub.effectiveEndDate };
  }
  return { active: false, reason: 'trial_expired', trialEndsAt: sub.effectiveEndDate };
}

function failedPaymentGraceDays(policy) {
  if (policy === FAILED_PAYMENT_POLICIES.IMMEDIATE_SUSPEND) return 0;
  if (policy === FAILED_PAYMENT_POLICIES.GRACE_14_DAYS) return 14;
  return 7;
}

async function applyFailedPaymentPolicy(tenantId, { actorEmail = 'stripe_webhook' } = {}) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) return { handled: false, reason: 'tenant_not_found' };

  const policy = await getFailedPaymentPolicy();
  const graceDays = failedPaymentGraceDays(policy);
  const now = new Date();

  await TenantSubscription.findOneAndUpdate(
    { tenantId },
    {
      paymentStatus: 'failed',
      subscriptionStatus: 'payment_failed',
      paymentFailedAt: now,
    },
    { upsert: true },
  );

  if (graceDays === 0) {
    tenant.lifecycleStatus = TENANT_LIFECYCLE.SUSPENDED;
    await tenant.save();
    await writeAudit({
      tenantId,
      actorEmail,
      actionType: 'tenant.payment_failed_suspend',
      targetEntityType: 'subscription_tenant',
      targetEntityId: String(tenantId),
      summary: 'Tenant suspended immediately after failed payment',
      details: { policy },
    });
    try {
      const { syncGovernanceNonBlocking } = require('./basyxSyncService');
      await syncGovernanceNonBlocking(tenantId, 'tenant.payment_failed_suspend');
    } catch (err) {
      console.warn('[billingPolicyService] BaSyx sync after immediate failed-payment suspend failed:', err.message);
    }
    return { handled: true, suspended: true, policy, graceDays };
  }

  await writeAudit({
    tenantId,
    actorEmail,
    actionType: 'tenant.payment_failed_grace',
    targetEntityType: 'subscription_tenant',
    targetEntityId: String(tenantId),
    summary: `Failed payment recorded — ${graceDays}-day grace period`,
    details: { policy, graceDays },
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, 'tenant.payment_failed_grace');
  } catch (err) {
    console.warn('[billingPolicyService] BaSyx sync after failed-payment grace update failed:', err.message);
  }

  return { handled: true, suspended: false, policy, graceDays };
}

async function applyChargeDisputePolicy(tenantId, { actorEmail = 'stripe_webhook', eventType = 'charge.dispute.created' } = {}) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) return { handled: false, reason: 'tenant_not_found' };

  const { suspendTenant } = require('./tenantService');
  await suspendTenant(tenantId, `Auto-suspended due to payment dispute (${eventType})`, actorEmail);
  await TenantSubscription.findOneAndUpdate(
    { tenantId },
    {
      paymentStatus: 'disputed',
      subscriptionStatus: 'payment_disputed',
    },
    { upsert: true }
  );
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, `tenant.payment_dispute.${eventType}`);
  } catch (err) {
    console.warn('[billingPolicyService] BaSyx sync after charge dispute failed:', err.message);
  }

  return { handled: true, suspended: true, eventType };
}

async function checkFailedPaymentAccess(tenant) {
  if (!tenant?._id) return { allowed: true };
  const sub = await TenantSubscription.findOne({ tenantId: tenant._id });
  if (!sub || sub.subscriptionStatus !== 'payment_failed') {
    return { allowed: true };
  }

  const policy = await getFailedPaymentPolicy();
  const graceDays = failedPaymentGraceDays(policy);
  if (graceDays === 0) {
    return { allowed: false, reason: 'payment_failed_suspended', policy };
  }

  const failedAt = sub.paymentFailedAt || sub.updatedAt;
  const daysSince = (Date.now() - new Date(failedAt).getTime()) / (1000 * 60 * 60 * 24);
  if (daysSince >= graceDays) {
    if (tenant.lifecycleStatus !== TENANT_LIFECYCLE.SUSPENDED) {
      tenant.lifecycleStatus = TENANT_LIFECYCLE.SUSPENDED;
      await tenant.save();
    }
    return { allowed: false, reason: 'payment_grace_expired', policy, graceDays, daysSince };
  }

  return { allowed: true, grace: true, policy, graceDays, daysSince };
}

module.exports = {
  mapBillingTypeToInterval,
  getPlatformPaymentActivationPolicy,
  getFailedPaymentPolicy,
  getDefaultBillingInterval,
  resolvePlanActivationPolicy,
  resolvePostApprovalOutcome,
  planRequiresCheckout,
  applyTrialSubscription,
  checkTrialBillingStatus,
  applyFailedPaymentPolicy,
  applyChargeDisputePolicy,
  checkFailedPaymentAccess,
  failedPaymentGraceDays,
};
