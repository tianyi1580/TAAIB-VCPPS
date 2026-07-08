const SubscriptionTenant = require('../models/SubscriptionTenant');
const TenantSubscription = require('../models/TenantSubscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const TenantUpgradeRequest = require('../models/TenantUpgradeRequest');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const { TENANT_LIFECYCLE } = require('../config');
const { writeAudit } = require('./auditService');
const { provisionTenant } = require('./provisioningService');
const { syncSubscriptionGovernanceSubmodel } = require('./basyxSyncService');
const { getSmtpTransport, getFromAddress, getAppBaseUrl } = require('./emailService');

async function sendUpgradeDecisionEmail({ to, legalName, decision, planName, notes, dashboardUrl }) {
  const isApproved = decision === 'approved';
  const subject = isApproved
    ? `Your upgrade request has been approved — ${planName} plan activated`
    : `Update on your upgrade request — TAAIB vCPPS`;

  const html = `
    <div style="font-family:sans-serif;background:#111827;color:#e5e7eb;padding:32px;border-radius:8px;max-width:600px">
      <h1 style="color:#ECBE41;margin-bottom:4px">${isApproved ? 'Upgrade Approved ✓' : 'Upgrade Request Update'}</h1>
      <p style="color:#9ca3af;margin-top:0">TAAIB vCPPS Platform</p>

      <p>Dear <strong>${legalName}</strong>,</p>

      ${isApproved ? `
        <p>Your plan upgrade request has been <strong style="color:#4ade80">approved</strong> by the TAAIB Platform Administrator.</p>
        <div style="background:#1f2937;border:1px solid #374151;border-radius:8px;padding:16px;margin:20px 0">
          <p style="margin:0;color:#9ca3af">New Plan</p>
          <p style="margin:4px 0 0;font-size:18px;font-weight:bold;color:#ECBE41">${planName}</p>
          <p style="margin:8px 0 0;color:#9ca3af;font-size:13px">Your account has been updated and you now have access to all features included in your new plan.</p>
        </div>
        <a href="${dashboardUrl}" style="display:inline-block;padding:10px 20px;background:#ECBE41;color:#000;text-decoration:none;border-radius:4px;font-weight:bold;margin-top:8px">Go to Dashboard</a>
      ` : `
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
  const SimulationHistory = require('../../models/SimulationHistory');
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (tenant) {
    const currentPlan = await SubscriptionPlan.findById(tenant.approvedPlanId);
    if (currentPlan?.allowedFeatures?.includes('historical_data_upload') && !targetPlan.allowedFeatures?.includes('historical_data_upload')) {
      issues.push('Target plan does not support historical data upload — existing uploads would be inaccessible');
    }
    if (currentPlan?.privateCloudTenancy && !targetPlan.privateCloudTenancy) {
      issues.push('Target plan does not include private cloud tenancy');
    }
  }
  return issues;
}

async function approveUpgradeRequest(requestId, adminEmail, newStripeCheckoutRequired = false) {
  const request = await TenantUpgradeRequest.findById(requestId);
  if (!request) throw new Error('Upgrade request not found');
  const tenant = await SubscriptionTenant.findById(request.tenantId);
  if (!tenant) throw new Error('Tenant not found');
  const newPlan = await SubscriptionPlan.findById(request.requestedPlanId);
  if (!newPlan) throw new Error('Target plan not found');

  const isDowngrade = newPlan.level < (await SubscriptionPlan.findById(tenant.approvedPlanId))?.level;
  if (isDowngrade) {
    const issues = await preCheckDowngrade(request.tenantId, newPlan);
    if (issues.length) throw new Error(`Downgrade blocked: ${issues.join('; ')}`);
  }

  request.requestStatus = 'approved';
  request.reviewedBy = adminEmail;
  request.reviewedAt = new Date();
  await request.save();

  tenant.approvedPlanId = newPlan._id;
  if (newPlan.requiresPayment && newStripeCheckoutRequired) {
    tenant.lifecycleStatus = TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT;
    await tenant.save();
  } else {
    await tenant.save();
    await provisionTenant(request.tenantId, adminEmail);
  }

  await writeAudit({ tenantId: request.tenantId, actorEmail: adminEmail, actionType: 'tenant.upgrade_approved', targetEntityType: 'tenant_upgrade_request', targetEntityId: String(requestId), summary: `Upgrade to ${newPlan.planCode} approved` });
  await syncSubscriptionGovernanceSubmodel(request.tenantId);

  // Email notification (non-blocking)
  const baseUrl = await getAppBaseUrl();
  sendUpgradeDecisionEmail({
    to: tenant.primaryContactEmail,
    legalName: tenant.legalName || tenant.displayName,
    decision: 'approved',
    planName: newPlan.planDisplayName || newPlan.planCode,
    dashboardUrl: baseUrl.replace(/\/$/, ''),
  }).catch(() => {});

  return { tenant, request, newPlan };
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

  // Email notification (non-blocking)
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

module.exports = { approveUpgradeRequest, rejectUpgradeRequest, listUpgradeRequests, preCheckDowngrade, checkBillingGracePeriod };
