/**
 * Edge entitlement check for oauth2-fronted hosts (intelligence, later streamsheets/…).
 * Used by nginx auth_request after oauth2-proxy injects X-Forwarded-Email.
 */
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const { ALL_PLATFORM_ADMIN_ROLES, TENANT_LIFECYCLE, USER_LIFECYCLE } = require('../config');
const { checkTrialBillingStatus, checkFailedPaymentAccess } = require('./billingPolicyService');
const { isEntitlementActiveLifecycle } = require('./entitlementService');

function normalizeEmail(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

function extractEmailFromHeaders(headers = {}) {
  const candidates = [
    headers['x-forwarded-email'],
    headers['x-auth-request-email'],
    headers['x-forwarded-preferred-username'],
    headers['x-auth-request-user'],
  ];
  for (const c of candidates) {
    if (c && String(c).includes('@')) return normalizeEmail(c);
  }
  // preferred_username sometimes is the email without looking like it in first pass
  for (const c of candidates) {
    if (c && String(c).trim()) return normalizeEmail(c);
  }
  return '';
}

/**
 * @returns {{ allowed: boolean, reason: string, email?: string, tenantId?: string }}
 */
async function evaluateEdgeAccess({ email, roles = [] } = {}) {
  const emailLc = normalizeEmail(email);
  if (!emailLc) {
    return { allowed: false, reason: 'missing_email' };
  }

  const roleList = Array.isArray(roles) ? roles : [];
  if (roleList.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r))) {
    return { allowed: true, reason: 'platform_admin', email: emailLc };
  }

  let membership = await SubscriptionTenantUser.findOne({
    userEmail: { $regex: new RegExp(`^${emailLc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
  }).lean();

  // Primary contact may exist before a SubscriptionTenantUser row in edge cases
  if (!membership) {
    const asPrimary = await SubscriptionTenant.findOne({
      primaryContactEmail: { $regex: new RegExp(`^${emailLc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
    }).lean();
    if (asPrimary) {
      membership = {
        tenantId: asPrimary._id,
        status: USER_LIFECYCLE.ACTIVE,
        userEmail: emailLc,
      };
    }
  }

  if (!membership) {
    return { allowed: false, reason: 'no_tenant_membership', email: emailLc };
  }

  if (membership.status && membership.status !== USER_LIFECYCLE.ACTIVE) {
    return {
      allowed: false,
      reason: 'user_not_active',
      email: emailLc,
      tenantId: String(membership.tenantId),
    };
  }

  const tenant = await SubscriptionTenant.findById(membership.tenantId);
  if (!tenant) {
    return { allowed: false, reason: 'tenant_not_found', email: emailLc };
  }

  if (tenant.lifecycleStatus === TENANT_LIFECYCLE.SUSPENDED) {
    return {
      allowed: false,
      reason: 'tenant_suspended',
      email: emailLc,
      tenantId: String(tenant._id),
    };
  }

  if (tenant.lifecycleStatus === TENANT_LIFECYCLE.EXPIRED) {
    return {
      allowed: false,
      reason: 'tenant_expired',
      email: emailLc,
      tenantId: String(tenant._id),
    };
  }

  if (tenant.lifecycleStatus === TENANT_LIFECYCLE.CANCELLED) {
    return {
      allowed: false,
      reason: 'tenant_cancelled',
      email: emailLc,
      tenantId: String(tenant._id),
    };
  }

  const trial = await checkTrialBillingStatus(tenant);
  if (trial && trial.active === false) {
    return {
      allowed: false,
      reason: trial.reason || 'trial_expired',
      email: emailLc,
      tenantId: String(tenant._id),
    };
  }

  const payment = await checkFailedPaymentAccess(tenant);
  if (payment && payment.allowed === false) {
    return {
      allowed: false,
      reason: payment.reason || 'payment_failed',
      email: emailLc,
      tenantId: String(tenant._id),
    };
  }

  if (!isEntitlementActiveLifecycle(tenant)) {
    return {
      allowed: false,
      reason: 'tenant_not_active',
      email: emailLc,
      tenantId: String(tenant._id),
      lifecycleStatus: tenant.lifecycleStatus,
    };
  }

  return {
    allowed: true,
    reason: 'entitled',
    email: emailLc,
    tenantId: String(tenant._id),
  };
}

module.exports = {
  normalizeEmail,
  extractEmailFromHeaders,
  evaluateEdgeAccess,
};
