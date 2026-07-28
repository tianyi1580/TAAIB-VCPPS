const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const TenantSubscription = require('../models/TenantSubscription');
const TenantUpgradeRequest = require('../models/TenantUpgradeRequest');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const { TENANT_LIFECYCLE, KEYCLOAK_RESOURCES } = require('../config');
const { writeAudit } = require('./auditService');
const { provisionTenant } = require('./provisioningService');
const { syncSubscriptionGovernanceSubmodel } = require('./basyxSyncService');
const { getSmtpTransport, getFromAddress, getAppBaseUrl, sendTenantApprovalEmail } = require('./emailService');

const { planRequiresCheckout: resolvePlanRequiresCheckout } = require('./billingPolicyService');

const PAYMENT_PENDING_STATUSES = [
  TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT,
  TENANT_LIFECYCLE.PAYMENT_PENDING,
];

async function planRequiresCheckout(plan) {
  return resolvePlanRequiresCheckout(plan);
}

async function sendUpgradeDecisionEmail({ to, legalName, decision, planName, notes, dashboardUrl, requiresPayment }) {
  const isApproved = decision === 'approved';
  const subject = isApproved
    ? requiresPayment
      ? `Your plan upgrade has been approved — complete payment for ${planName}`
      : `Your upgrade request has been approved — ${planName} plan activated`
    : `Update on your upgrade request — TAAIB vCPPS`;

  const html = `
    <div style="font-family:sans-serif;background:#111827;color:#e5e7eb;padding:32px;border-radius:8px;max-width:600px">
      <h1 style="color:#ECBE41;margin-bottom:4px">${isApproved ? (requiresPayment ? 'Upgrade Approved — Payment Required' : 'Upgrade Approved ✓') : 'Upgrade Request Update'}</h1>
      <p style="color:#9ca3af;margin-top:0">TAAIB vCPPS Platform</p>

      <p>Dear <strong>${legalName}</strong>,</p>

      ${isApproved ? (requiresPayment ? `
        <p>Your plan upgrade request has been <strong style="color:#4ade80">approved</strong> by the TAAIB Platform Administrator.</p>
        <div style="background:#1f2937;border:1px solid #374151;border-radius:8px;padding:16px;margin:20px 0">
          <p style="margin:0;color:#9ca3af">New Plan</p>
          <p style="margin:4px 0 0;font-size:18px;font-weight:bold;color:#ECBE41">${planName}</p>
          <p style="margin:8px 0 0;color:#9ca3af;font-size:13px">Complete payment in your subscription dashboard to activate the upgraded plan. Your current plan remains active until payment is confirmed.</p>
        </div>
        <a href="${dashboardUrl}/dashboard" style="display:inline-block;padding:10px 20px;background:#ECBE41;color:#000;text-decoration:none;border-radius:4px;font-weight:bold;margin-top:8px">Complete Payment</a>
      ` : `
        <p>Your plan upgrade request has been <strong style="color:#4ade80">approved</strong> by the TAAIB Platform Administrator.</p>
        <div style="background:#1f2937;border:1px solid #374151;border-radius:8px;padding:16px;margin:20px 0">
          <p style="margin:0;color:#9ca3af">New Plan</p>
          <p style="margin:4px 0 0;font-size:18px;font-weight:bold;color:#ECBE41">${planName}</p>
          <p style="margin:8px 0 0;color:#9ca3af;font-size:13px">Your account has been updated and you now have access to all features included in your new plan.</p>
        </div>
        <a href="${dashboardUrl}/dashboard" style="display:inline-block;padding:10px 20px;background:#ECBE41;color:#000;text-decoration:none;border-radius:4px;font-weight:bold;margin-top:8px">Go to Dashboard</a>
      `) : `
        <p>Your plan upgrade request has been <strong style="color:#f87171">reviewed</strong> by the TAAIB Platform Administrator.</p>
        <div style="background:#1f2937;border:1px solid #374151;border-radius:8px;padding:16px;margin:20px 0">
          <p style="margin:0;color:#9ca3af">Decision</p>
          <p style="margin:4px 0 0;color:#f87171;font-weight:bold">Not approved at this time</p>
          ${notes ? `<p style="margin:12px 0 0;color:#9ca3af;font-size:13px">Administrator note: <span style="color:#e5e7eb">${notes}</span></p>` : ''}
        </div>
        <p style="color:#9ca3af;font-size:13px">You may submit a new upgrade request from your subscription plan page if your needs change.</p>
        <a href="${dashboardUrl}/plan" style="display:inline-block;padding:10px 20px;background:#1f2937;color:#ECBE41;border:1px solid #ECBE41;text-decoration:none;border-radius:4px;margin-top:8px">View My Plan</a>
      `}

      <p style="color:#6b7280;font-size:12px;margin-top:32px;border-top:1px solid #374151;padding-top:16px">
        This is an automated notification from TAAIB vCPPS Platform. Please do not reply to this email.
      </p>
    </div>
  `;

  try {
    const transport = await getSmtpTransport();
    if (!transport) {
      console.log(`[upgradeService] SMTP not configured. Upgrade ${decision} notification for ${to}`);
      return { sent: false };
    }
    const from = await getFromAddress();
    await transport.sendMail({ from, to, subject, html });
    return { sent: true };
  } catch (err) {
    console.warn('[upgradeService] Upgrade decision email failed (non-blocking):', err.message);
    return { sent: false, error: err.message };
  }
}

async function preCheckDowngrade(tenantId, targetPlan) {
  const issues = [];
  const userCount = await SubscriptionTenantUser.countDocuments({ tenantId, status: 'Active' });
  if (!targetPlan.unlimitedUsers && userCount > targetPlan.maxUsers) {
    issues.push(`Active users (${userCount}) exceed target plan limit (${targetPlan.maxUsers})`);
  }

  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) return issues;

  const currentPlan = await SubscriptionPlan.findById(tenant.approvedPlanId);
  const UsageCounter = require('../models/UsageCounter');
  const { currentPeriodKey } = require('./entitlementService');
  const usage = await UsageCounter.findOne({ tenantId, periodKey: currentPeriodKey() });

  const hasFeature = (plan, resource) => !!plan?.allowedFeatures?.includes(resource);
  if (
    hasFeature(currentPlan, KEYCLOAK_RESOURCES.HISTORICAL_DATA_UPLOAD)
    && !hasFeature(targetPlan, KEYCLOAK_RESOURCES.HISTORICAL_DATA_UPLOAD)
  ) {
    issues.push('Target plan does not support historical data upload — existing uploads would be inaccessible');
  }
  if (
    (currentPlan?.privateCloudTenancy || hasFeature(currentPlan, KEYCLOAK_RESOURCES.PRIVATE_CLOUD_TENANCY))
    && !(targetPlan.privateCloudTenancy || hasFeature(targetPlan, KEYCLOAK_RESOURCES.PRIVATE_CLOUD_TENANCY))
  ) {
    issues.push('Target plan does not include private cloud tenancy');
  }
  if (currentPlan?.customSetupIncluded && !targetPlan.customSetupIncluded) {
    issues.push('Target plan does not include custom setup');
  }
  if (
    hasFeature(currentPlan, KEYCLOAK_RESOURCES.OIP_3D_VISUALIZATION)
    && !hasFeature(targetPlan, KEYCLOAK_RESOURCES.OIP_3D_VISUALIZATION)
  ) {
    if ((usage?.oip3dSessionsUsed || 0) > 0) {
      issues.push('Target plan does not include OIP 3D — existing OIP sessions would be inaccessible');
    } else {
      issues.push('Target plan does not include OIP 3D visualization');
    }
  }
  if (
    hasFeature(currentPlan, KEYCLOAK_RESOURCES.RUNTIME_IO_MACHINE)
    && !hasFeature(targetPlan, KEYCLOAK_RESOURCES.RUNTIME_IO_MACHINE)
    && (usage?.runtimeConnectedMachineCount || 0) > 0
  ) {
    issues.push('Target plan does not include Runtime I/O but machines are still connected');
  }

  const currentMachineLimit = currentPlan?.physicalMachineConnectivityLimit || 'none';
  const targetMachineLimit = targetPlan?.physicalMachineConnectivityLimit || 'none';
  const machineRank = { none: 0, one: 1, unlimited: 2 };
  if ((machineRank[currentMachineLimit] || 0) > (machineRank[targetMachineLimit] || 0)) {
    const connected = usage?.runtimeConnectedMachineCount || 0;
    if (targetMachineLimit === 'none' && connected > 0) {
      issues.push(`Target plan has no Runtime I/O connectivity but ${connected} machine(s) are connected`);
    } else if (targetMachineLimit === 'one' && connected > 1) {
      issues.push(`Target plan allows 1 Runtime I/O machine but ${connected} are connected`);
    } else {
      issues.push('Target plan reduces Runtime I/O machine connectivity');
    }
  }

  if (
    !targetPlan.unlimitedSimulations
    && usage
    && usage.simulationsCreatedThisPeriod > (targetPlan.maxSimulationsPerMonth || 0)
  ) {
    issues.push(
      `Simulations created this period (${usage.simulationsCreatedThisPeriod}) exceed target plan limit (${targetPlan.maxSimulationsPerMonth})`
    );
  }

  return issues;
}

/**
 * Approve a tenant upgrade request — mirrors initial tenant review flow:
 * paid plans → ApprovedPendingPayment + Stripe checkout; free plans → provision immediately.
 */
async function approveUpgradeRequest(requestId, adminEmail, { bypassPayment = false } = {}) {
  const request = await TenantUpgradeRequest.findById(requestId);
  if (!request) throw new Error('Upgrade request not found');
  if (request.requestStatus !== 'submitted' && request.requestStatus !== 'under_review') {
    throw new Error(`Upgrade request cannot be approved from status: ${request.requestStatus}`);
  }

  const tenant = await SubscriptionTenant.findById(request.tenantId);
  if (!tenant) throw new Error('Tenant not found');
  const newPlan = await SubscriptionPlan.findById(request.requestedPlanId);
  if (!newPlan) throw new Error('Target plan not found');

  const currentPlan = tenant.approvedPlanId
    ? await SubscriptionPlan.findById(tenant.approvedPlanId)
    : null;
  const isDowngrade = currentPlan && newPlan.level < currentPlan.level;
  if (isDowngrade) {
    const issues = await preCheckDowngrade(request.tenantId, newPlan);
    if (issues.length) throw new Error(`Downgrade blocked: ${issues.join('; ')}`);
  }

  const previousPlanId = tenant.approvedPlanId;
  const requiresCheckout = bypassPayment ? false : await planRequiresCheckout(newPlan);
  const wasActive = tenant.lifecycleStatus === TENANT_LIFECYCLE.ACTIVE;

  request.requestStatus = 'approved';
  request.reviewedBy = adminEmail;
  request.reviewedAt = new Date();
  await request.save();

  tenant.approvedPlanId = newPlan._id;
  tenant.approvedAt = new Date();
  tenant.approvedBy = adminEmail;

  let provisionResult = null;

  if (requiresCheckout) {
    tenant.pendingUpgradeFromPlanId = previousPlanId || null;
    tenant.lifecycleStatus = TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT;
    await tenant.save();

    await TenantSubscription.findOneAndUpdate(
      { tenantId: request.tenantId },
      {
        paymentStatus: 'pending',
        subscriptionStatus: wasActive ? 'active' : 'pending',
      },
      { upsert: true }
    );
  } else {
    tenant.pendingUpgradeFromPlanId = null;
    await tenant.save();
    provisionResult = await provisionTenant(request.tenantId, adminEmail);
  }

  await writeAudit({
    tenantId: request.tenantId,
    actorEmail: adminEmail,
    actionType: bypassPayment ? 'tenant.upgrade_approved_bypass' : 'tenant.upgrade_approved',
    targetEntityType: 'tenant_upgrade_request',
    targetEntityId: String(requestId),
    summary: requiresCheckout
      ? `Upgrade to ${newPlan.planCode} approved — awaiting payment`
      : bypassPayment
        ? `Upgrade to ${newPlan.planCode} approved with payment bypass and provisioned`
        : `Upgrade to ${newPlan.planCode} approved and provisioned`,
    details: { planCode: newPlan.planCode, requiresCheckout, previousPlanId, bypassPayment },
  });
  await syncSubscriptionGovernanceSubmodel(request.tenantId);

  const baseUrl = (await getAppBaseUrl()).replace(/\/$/, '');

  if (requiresCheckout) {
    try {
      await sendTenantApprovalEmail({
        to: tenant.primaryContactEmail,
        legalName: tenant.legalName,
        displayName: tenant.displayName,
        planName: newPlan.planDisplayName || newPlan.planCode,
        requiresPayment: true,
      });
    } catch (err) {
      console.warn('[upgradeService] approval email failed (non-blocking):', err.message);
    }
  }

  sendUpgradeDecisionEmail({
    to: tenant.primaryContactEmail,
    legalName: tenant.legalName || tenant.displayName,
    decision: 'approved',
    planName: newPlan.planDisplayName || newPlan.planCode,
    dashboardUrl: baseUrl,
    requiresPayment: requiresCheckout,
  }).catch(() => {});

  return {
    tenant,
    request,
    newPlan,
    requiresPayment: requiresCheckout,
    requiresCheckout,
    provisionResult,
  };
}

async function rejectUpgradeRequest(requestId, adminEmail, notes) {
  const request = await TenantUpgradeRequest.findById(requestId);
  if (!request) throw new Error('Upgrade request not found');
  request.requestStatus = 'rejected';
  request.reviewedBy = adminEmail;
  request.reviewedAt = new Date();
  request.decisionNotes = notes;
  await request.save();
  await writeAudit({ tenantId: request.tenantId, actorEmail: adminEmail, actionType: 'tenant.upgrade_rejected', targetEntityType: 'tenant_upgrade_request', targetEntityId: String(requestId), summary: `Upgrade request rejected: ${notes}` });

  const tenant = await SubscriptionTenant.findById(request.tenantId);
  if (tenant) {
    const baseUrl = await getAppBaseUrl();
    sendUpgradeDecisionEmail({
      to: tenant.primaryContactEmail,
      legalName: tenant.legalName || tenant.displayName,
      decision: 'rejected',
      planName: '',
      notes,
      dashboardUrl: baseUrl.replace(/\/$/, ''),
      requiresPayment: false,
    }).catch(() => {});
  }

  return request;
}

async function listUpgradeRequests(status) {
  const query = status ? { requestStatus: status } : {};
  return TenantUpgradeRequest.find(query).populate('tenantId').populate('currentPlanId').populate('requestedPlanId').sort({ createdAt: -1 });
}

async function checkBillingGracePeriod(tenantId, gracePeriodDays = 7) {
  const sub = await TenantSubscription.findOne({ tenantId });
  if (!sub || sub.subscriptionStatus !== 'payment_failed') return { suspend: false };
  const failedSince = sub.updatedAt;
  const daysSinceFailure = (Date.now() - new Date(failedSince).getTime()) / (1000 * 60 * 60 * 24);
  return { suspend: daysSinceFailure >= gracePeriodDays, daysSinceFailure: Math.round(daysSinceFailure), gracePeriodDays };
}

module.exports = {
  approveUpgradeRequest,
  rejectUpgradeRequest,
  listUpgradeRequests,
  preCheckDowngrade,
  checkBillingGracePeriod,
  planRequiresCheckout,
  PAYMENT_PENDING_STATUSES,
};
