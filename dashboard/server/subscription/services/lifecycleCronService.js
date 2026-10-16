const SubscriptionTenant = require('../models/SubscriptionTenant');
const TenantSubscription = require('../models/TenantSubscription');
const { TENANT_LIFECYCLE } = require('../config');
const {
  checkFailedPaymentAccess,
  checkTrialBillingStatus,
} = require('./billingPolicyService');
const { writeAudit } = require('./auditService');

/**
 * Background job: suspend/expire tenants whose payment grace or trial has ended.
 * On-access checks already block; this keeps lifecycleStatus in sync without waiting for traffic.
 */
async function runLifecycleMaintenance(actorEmail = 'system:lifecycle-cron') {
  const results = {
    paymentGraceSuspended: 0,
    trialExpired: 0,
    termExpired: 0,
    errors: [],
  };

  const failedSubs = await TenantSubscription.find({
    subscriptionStatus: { $in: ['payment_failed', 'past_due'] },
  }).limit(200);

  for (const sub of failedSubs) {
    try {
      const tenant = await SubscriptionTenant.findById(sub.tenantId);
      if (!tenant) continue;
      const access = await checkFailedPaymentAccess(tenant);
      if (access && access.allowed === false && tenant.lifecycleStatus === TENANT_LIFECYCLE.ACTIVE) {
        // checkFailedPaymentAccess may already have set Suspended
        const refreshed = await SubscriptionTenant.findById(sub.tenantId);
        if (refreshed?.lifecycleStatus === TENANT_LIFECYCLE.SUSPENDED) {
          sub.subscriptionStatus = 'suspended';
          sub.suspendedAt = new Date();
          await sub.save();
          await writeAudit({
            tenantId: sub.tenantId,
            actorEmail,
            actionType: 'tenant.auto_suspend_payment_grace',
            targetEntityType: 'subscription_tenant',
            targetEntityId: String(sub.tenantId),
            summary: 'Auto-suspended after failed-payment grace expired',
          });
        try {
          const { syncGovernanceNonBlocking } = require('./basyxSyncService');
          await syncGovernanceNonBlocking(sub.tenantId, 'tenant.auto_suspend_payment_grace');
        } catch (err) {
          console.warn('[lifecycleCron] BaSyx sync after payment-grace suspend failed:', err.message);
        }
          results.paymentGraceSuspended += 1;
        }
      }
    } catch (err) {
      results.errors.push({ tenantId: String(sub.tenantId), error: err.message });
    }
  }

  const endedSubs = await TenantSubscription.find({
    subscriptionStatus: { $in: ['active', 'cancel_scheduled', 'suspended'] },
    effectiveEndDate: { $lt: new Date() },
  }).limit(200);

  for (const sub of endedSubs) {
    try {
      const tenant = await SubscriptionTenant.findById(sub.tenantId);
      if (!tenant) continue;
      if (![TENANT_LIFECYCLE.CANCELLED, TENANT_LIFECYCLE.EXPIRED].includes(tenant.lifecycleStatus)) {
        tenant.lifecycleStatus = sub.subscriptionStatus === 'cancel_scheduled'
          ? TENANT_LIFECYCLE.CANCELLED
          : TENANT_LIFECYCLE.EXPIRED;
        await tenant.save();
        sub.subscriptionStatus = tenant.lifecycleStatus === TENANT_LIFECYCLE.CANCELLED ? 'cancelled' : 'expired';
        if (tenant.lifecycleStatus === TENANT_LIFECYCLE.CANCELLED) sub.cancelledAt = new Date();
        await sub.save();
        await writeAudit({
          tenantId: sub.tenantId,
          actorEmail,
          actionType: tenant.lifecycleStatus === TENANT_LIFECYCLE.CANCELLED ? 'tenant.auto_cancelled' : 'tenant.auto_expired_term',
          targetEntityType: 'subscription_tenant',
          targetEntityId: String(sub.tenantId),
          summary: tenant.lifecycleStatus === TENANT_LIFECYCLE.CANCELLED
            ? 'Auto-cancelled after scheduled end of term'
            : 'Auto-expired after subscription term ended',
        });
        try {
          const { revokeTenantRuntimeAccess } = require('./tenantAccessRevocationService');
          await revokeTenantRuntimeAccess(
            tenant,
            actorEmail,
            tenant.lifecycleStatus === TENANT_LIFECYCLE.CANCELLED
              ? 'Auto-cancelled after scheduled end of term'
              : 'Auto-expired after subscription term ended'
          );
        } catch (err) {
          console.warn('[lifecycleCron] runtime revoke after term transition failed:', err.message);
        }
        try {
          const { syncGovernanceNonBlocking } = require('./basyxSyncService');
          await syncGovernanceNonBlocking(sub.tenantId, 'tenant.auto_term_transition');
        } catch (err) {
          console.warn('[lifecycleCron] BaSyx sync after term transition failed:', err.message);
        }
        results.termExpired += 1;
      }
    } catch (err) {
      results.errors.push({ tenantId: String(sub.tenantId), error: err.message });
    }
  }

  const trialSubs = await TenantSubscription.find({
    subscriptionStatus: 'trial',
    effectiveEndDate: { $lt: new Date() },
  }).limit(200);

  for (const sub of trialSubs) {
    try {
      const tenant = await SubscriptionTenant.findById(sub.tenantId);
      if (!tenant) continue;
      const trial = await checkTrialBillingStatus(tenant);
      if (trial && trial.active === false) {
        if ([TENANT_LIFECYCLE.ACTIVE, TENANT_LIFECYCLE.PROVISIONING].includes(tenant.lifecycleStatus)) {
          tenant.lifecycleStatus = TENANT_LIFECYCLE.EXPIRED;
          await tenant.save();
          sub.subscriptionStatus = 'expired';
          await sub.save();
          await writeAudit({
            tenantId: sub.tenantId,
            actorEmail,
            actionType: 'tenant.auto_expire_trial',
            targetEntityType: 'subscription_tenant',
            targetEntityId: String(sub.tenantId),
            summary: 'Auto-expired after trial ended',
          });
          try {
            const { revokeTenantRuntimeAccess } = require('./tenantAccessRevocationService');
            await revokeTenantRuntimeAccess(
              tenant,
              actorEmail,
              'Auto-expired after trial ended'
            );
          } catch (err) {
            console.warn('[lifecycleCron] runtime revoke after trial expiry failed:', err.message);
          }
          try {
            const { syncGovernanceNonBlocking } = require('./basyxSyncService');
            await syncGovernanceNonBlocking(sub.tenantId, 'tenant.auto_expire_trial');
          } catch (err) {
            console.warn('[lifecycleCron] BaSyx sync after trial expiry failed:', err.message);
          }
          results.trialExpired += 1;
        }
      }
    } catch (err) {
      results.errors.push({ tenantId: String(sub.tenantId), error: err.message });
    }
  }

  // Active tenants flagged high fraud → auto-suspend
  const fraudTenants = await SubscriptionTenant.find({
    lifecycleStatus: TENANT_LIFECYCLE.ACTIVE,
    fraudFlag: { $in: ['high', 'manual_review'] },
  }).limit(100);
  results.fraudSuspended = 0;
  for (const tenant of fraudTenants) {
    try {
      const { suspendTenant } = require('./tenantService');
      await suspendTenant(tenant._id, `Auto-suspended due to fraud flag: ${tenant.fraudFlag}`, actorEmail);
      results.fraudSuspended += 1;
    } catch (err) {
      results.errors.push({ tenantId: String(tenant._id), error: err.message });
    }
  }

  return results;
}

let _timer = null;

function startLifecycleCron({ intervalMs = 60 * 60 * 1000 } = {}) {
  if (_timer) return { started: false, reason: 'already_running' };
  const tick = async () => {
    try {
      const r = await runLifecycleMaintenance();
      if (r.paymentGraceSuspended || r.trialExpired || r.termExpired || r.errors.length) {
        console.log('[lifecycleCron]', JSON.stringify(r));
      }
    } catch (err) {
      console.warn('[lifecycleCron] tick failed:', err.message);
    }
  };
  setTimeout(tick, 15000);
  _timer = setInterval(tick, intervalMs);
  if (typeof _timer.unref === 'function') _timer.unref();
  return { started: true, intervalMs };
}

module.exports = {
  runLifecycleMaintenance,
  startLifecycleCron,
};
