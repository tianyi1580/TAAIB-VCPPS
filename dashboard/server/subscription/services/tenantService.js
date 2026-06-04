const crypto = require('crypto');
const Companies = require('../../models/Companies');
const Users = require('../../models/Users');
const Tenant = require('../models/Tenant');
const TenantUser = require('../models/TenantUser');
const TenantSubscription = require('../models/TenantSubscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const ApprovalReview = require('../models/ApprovalReview');
const { TENANT_LIFECYCLE, TENANT_USER_ROLES } = require('../config');
const { writeAudit } = require('./auditService');
const { createCheckoutForTenant } = require('./paymentService');
const { syncSubscriptionGovernanceSubmodel } = require('./basyxSync');
const { sendVerificationEmail } = require('./emailService');

async function registerTenant({
  companyName,
  primaryContactEmail,
  contactName,
  keycloakUserId,
}) {
  let company = await Companies.findOne({ company_name: companyName });
  if (!company) {
    company = new Companies({ company_name: companyName });
    await company.save();
  }

  let tenant = await Tenant.findOne({ companyId: company._id });
  if (tenant && tenant.lifecycleStatus !== TENANT_LIFECYCLE.DRAFT && tenant.lifecycleStatus !== TENANT_LIFECYCLE.REJECTED) {
    throw new Error('Tenant already registered for this company');
  }

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);

  if (!tenant) {
    tenant = await Tenant.create({
      companyId: company._id,
      companyName,
      primaryContactEmail,
      lifecycleStatus: TENANT_LIFECYCLE.EMAIL_VERIFICATION_PENDING,
      emailVerificationToken: token,
      emailVerificationExpiresAt: expiresAt,
      submittedAt: new Date(),
    });
  } else {
    tenant.lifecycleStatus = TENANT_LIFECYCLE.EMAIL_VERIFICATION_PENDING;
    tenant.emailVerificationToken = token;
    tenant.emailVerificationExpiresAt = expiresAt;
    tenant.submittedAt = new Date();
    await tenant.save();
  }

  await TenantUser.findOneAndUpdate(
    { tenantId: tenant._id, userEmail: primaryContactEmail },
    {
      tenantId: tenant._id,
      companyId: company._id,
      userEmail: primaryContactEmail,
      keycloakUserId,
      role: TENANT_USER_ROLES.TENANT_ADMIN,
      status: 'pending',
      isPrimaryContact: true,
    },
    { upsert: true, new: true }
  );

  await TenantSubscription.findOneAndUpdate(
    { tenantId: tenant._id },
    { tenantId: tenant._id, subscriptionStatus: 'pending', paymentStatus: 'none' },
    { upsert: true, new: true }
  );

  let emailResult = { sent: false };
  try {
    emailResult = await sendVerificationEmail({
      to: primaryContactEmail,
      companyName,
      token,
    });
  } catch (err) {
    console.error('[subscription] verification email failed:', err.message);
  }

  return { tenant, verificationToken: token, emailResult };
}

async function resendVerificationEmail(tenantId) {
  const tenant = await Tenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  if (tenant.lifecycleStatus !== TENANT_LIFECYCLE.EMAIL_VERIFICATION_PENDING) {
    throw new Error('Tenant is not awaiting email verification');
  }
  const token = crypto.randomBytes(32).toString('hex');
  tenant.emailVerificationToken = token;
  tenant.emailVerificationExpiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
  await tenant.save();
  const emailResult = await sendVerificationEmail({
    to: tenant.primaryContactEmail,
    companyName: tenant.companyName,
    token,
  });
  return { tenant, emailResult };
}

async function verifyEmail(token) {
  const tenant = await Tenant.findOne({
    emailVerificationToken: token,
    emailVerificationExpiresAt: { $gt: new Date() },
  });
  if (!tenant) throw new Error('Invalid or expired verification token');

  tenant.emailVerifiedAt = new Date();
  tenant.lifecycleStatus = TENANT_LIFECYCLE.UNDER_REVIEW;
  tenant.emailVerificationToken = undefined;
  await tenant.save();

  await syncSubscriptionGovernanceSubmodel(tenant._id);
  return tenant;
}

async function listTenantsByStatus(status) {
  const query = status ? { lifecycleStatus: status } : {};
  return Tenant.find(query).sort({ updatedAt: -1 });
}

async function reviewTenant({ tenantId, action, performedBy, notes, planId }) {
  const tenant = await Tenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');

  const previousStatus = tenant.lifecycleStatus;
  let newStatus = previousStatus;

  switch (action) {
    case 'approve':
      tenant.approvedAt = new Date();
      if (planId) tenant.approvedPlanId = planId;
      const plan = planId ? await SubscriptionPlan.findById(planId) : null;
      if (plan?.requiresPayment) {
        newStatus = TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT;
      } else {
        newStatus = TENANT_LIFECYCLE.PROVISIONING;
      }
      break;
    case 'reject':
      newStatus = TENANT_LIFECYCLE.REJECTED;
      tenant.rejectedAt = new Date();
      tenant.rejectionReason = notes;
      break;
    case 'request_info':
      newStatus = TENANT_LIFECYCLE.UNDER_REVIEW;
      break;
    case 'assign_plan':
      if (!planId) throw new Error('planId required');
      tenant.approvedPlanId = planId;
      break;
    default:
      throw new Error(`Unknown action: ${action}`);
  }

  tenant.lifecycleStatus = newStatus;
  await tenant.save();

  await ApprovalReview.create({
    tenantId,
    action,
    performedBy,
    notes,
    previousStatus,
    newStatus,
    planId,
  });

  await writeAudit({
    actorEmail: performedBy,
    action: `tenant.${action}`,
    resourceType: 'tenant',
    resourceId: tenantId,
    tenantId,
    details: { previousStatus, newStatus, planId },
  });

  if (newStatus === TENANT_LIFECYCLE.PROVISIONING) {
    await activateTenant(tenantId, performedBy);
  }

  await syncSubscriptionGovernanceSubmodel(tenantId);
  return tenant;
}

async function startPayment(tenantId, successUrl, cancelUrl) {
  const tenant = await Tenant.findById(tenantId);
  if (!tenant?.approvedPlanId) throw new Error('Tenant has no approved plan');

  const plan = await SubscriptionPlan.findById(tenant.approvedPlanId);
  const session = await createCheckoutForTenant(tenant, plan, successUrl, cancelUrl);

  tenant.lifecycleStatus = TENANT_LIFECYCLE.PAYMENT_PENDING;
  await tenant.save();

  await TenantSubscription.findOneAndUpdate(
    { tenantId },
    {
      planId: plan._id,
      paymentStatus: 'pending',
      checkoutSessionId: session.sessionId,
      paymentProviderType: 'stripe',
    },
    { upsert: true }
  );

  return session;
}

async function onPaymentConfirmed(tenantId, { checkoutSessionId, customerId, subscriptionId }) {
  const tenant = await Tenant.findById(tenantId);
  if (!tenant) return;

  tenant.lifecycleStatus = TENANT_LIFECYCLE.PAYMENT_CONFIRMED;
  tenant.stripeCustomerId = customerId;
  tenant.paymentCustomerId = customerId;
  await tenant.save();

  await TenantSubscription.findOneAndUpdate(
    { tenantId },
    {
      paymentStatus: 'paid',
      externalCustomerId: customerId,
      externalSubscriptionId: subscriptionId,
      checkoutSessionId,
    }
  );

  await activateTenant(tenantId, 'stripe_webhook');
}

async function onSubscriptionUpdated(tenantId, { status }) {
  if (status === 'canceled' || status === 'unpaid') {
    await Tenant.findByIdAndUpdate(tenantId, { lifecycleStatus: TENANT_LIFECYCLE.SUSPENDED });
  }
}

async function activateTenant(tenantId, actorEmail) {
  const tenant = await Tenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');

  tenant.lifecycleStatus = TENANT_LIFECYCLE.ACTIVE;
  await tenant.save();

  await TenantUser.updateMany(
    { tenantId, isPrimaryContact: true },
    { status: 'active' }
  );

  await TenantSubscription.findOneAndUpdate(
    { tenantId },
    { subscriptionStatus: 'active', provisioningStatus: 'complete', activatedAt: new Date() },
    { upsert: true }
  );

  const plan = tenant.approvedPlanId ? await SubscriptionPlan.findById(tenant.approvedPlanId) : null;
  if (plan) {
    await Users.updateMany(
      { company_id: String(tenant.companyId) },
      { $set: { user_plan: plan.keycloakRoleName } }
    );
  }

  await writeAudit({
    actorEmail,
    action: 'tenant.activate',
    resourceType: 'tenant',
    resourceId: tenantId,
    tenantId,
  });

  await syncSubscriptionGovernanceSubmodel(tenantId);
  return tenant;
}

async function getTenantContext(companyId, userEmail) {
  const tenant = await Tenant.findOne({ companyId });
  if (!tenant) return null;
  const tenantUser = await TenantUser.findOne({ tenantId: tenant._id, userEmail });
  const subscription = await TenantSubscription.findOne({ tenantId: tenant._id });
  const plan = tenant.approvedPlanId ? await SubscriptionPlan.findById(tenant.approvedPlanId) : null;
  const PlanEntitlement = require('../models/PlanEntitlement');
  const entitlements = plan ? await PlanEntitlement.find({ planId: plan._id }) : [];
  const UsageCounter = require('../models/UsageCounter');
  const { currentPeriodKey } = require('./entitlementService');
  const usage = await UsageCounter.findOne({ tenantId: tenant._id, periodKey: currentPeriodKey() });

  return { tenant, tenantUser, subscription, plan, entitlements, usage };
}

module.exports = {
  registerTenant,
  verifyEmail,
  resendVerificationEmail,
  listTenantsByStatus,
  reviewTenant,
  startPayment,
  onPaymentConfirmed,
  onSubscriptionUpdated,
  activateTenant,
  getTenantContext,
};
