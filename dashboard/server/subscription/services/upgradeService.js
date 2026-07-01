const SubscriptionTenant = require('../models/SubscriptionTenant');
const TenantSubscription = require('../models/TenantSubscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const TenantUpgradeRequest = require('../models/TenantUpgradeRequest');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const { TENANT_LIFECYCLE } = require('../config');
const { writeAudit } = require('./auditService');
const { provisionTenant } = require('./provisioningService');
const { syncSubscriptionGovernanceSubmodel } = require('./basyxSyncService');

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
