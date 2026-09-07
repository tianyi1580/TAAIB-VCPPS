/**
 * Tenant isolation helpers — bind companyId access to JWT membership.
 */
const mongoose = require('mongoose');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const { ALL_PLATFORM_ADMIN_ROLES } = require('../config');

function isPlatformAdmin(auth) {
  return Boolean(auth?.roles?.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r)));
}

const BLOCKED_MEMBER_STATUSES = ['Suspended', 'Deactivated', 'Locked'];

function isValidObjectId(id) {
  if (!id) return false;
  const s = String(id);
  return mongoose.Types.ObjectId.isValid(s) && String(new mongoose.Types.ObjectId(s)) === s;
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isPrimaryContact(tenant, emailLc) {
  return Boolean(tenant && normalizeEmail(tenant.primaryContactEmail) === emailLc);
}

async function findTenantMembership(tenantId, emailLc, emailRaw) {
  if (!tenantId || !emailLc) return null;
  const emails = [emailLc];
  if (emailRaw && String(emailRaw) !== emailLc) emails.push(emailRaw);
  return SubscriptionTenantUser.findOne({
    tenantId,
    userEmail: { $in: emails },
    status: { $nin: BLOCKED_MEMBER_STATUSES },
  });
}

async function resolveTenantByEmail(emailLc, emailRaw) {
  const emails = [emailLc];
  if (emailRaw && String(emailRaw) !== emailLc) emails.push(emailRaw);

  const membership = await SubscriptionTenantUser.findOne({
    userEmail: { $in: emails },
    status: { $nin: BLOCKED_MEMBER_STATUSES },
  }).sort({ updatedAt: -1 });

  if (membership) {
    const tenant = await SubscriptionTenant.findById(membership.tenantId);
    if (tenant) return { tenant, membership, resolvedViaEmail: true };
  }

  const tenant = await SubscriptionTenant.findOne({
    primaryContactEmail: { $in: emails },
  }).sort({ updatedAt: -1 });
  if (!tenant) return null;
  const primaryMembership = await findTenantMembership(tenant._id, emailLc, emailRaw);
  return { tenant, membership: primaryMembership, resolvedViaEmail: true };
}

/**
 * Assert the caller may access the given companyId.
 * Platform admins always pass.
 * Tenant members pass for any non-terminated membership (includes Invited /
 * PendingRegistration during onboarding before Active provisioning).
 *
 * Stale localStorage companyIDs (or two tenants sharing a Companies row) must
 * resolve to the caller's own tenant instead of 403.
 */
async function assertCompanyAccess(auth, companyId) {
  if (!auth?.email) {
    return { ok: false, statusCode: 401, reason: 'unauthenticated', message: 'Authentication required' };
  }
  if (!companyId) {
    return { ok: false, statusCode: 400, reason: 'missing_company_id', message: 'companyId required' };
  }

  if (isPlatformAdmin(auth)) {
    return { ok: true, platformAdmin: true, companyId: String(companyId) };
  }

  const emailLc = normalizeEmail(auth.email);
  const companyIdStr = String(companyId);

  let tenant = null;
  let membership = null;
  let resolvedViaEmail = false;

  try {
    if (isValidObjectId(companyIdStr)) {
      const candidates = await SubscriptionTenant.find({ companyId: companyIdStr }).sort({ updatedAt: -1 });
      for (const candidate of candidates) {
        const candidateMembership = await findTenantMembership(candidate._id, emailLc, auth.email);
        if (candidateMembership || isPrimaryContact(candidate, emailLc)) {
          tenant = candidate;
          membership = candidateMembership;
          break;
        }
      }
    }
  } catch (err) {
    console.warn('[tenantIsolation] tenant lookup failed:', err.message);
    tenant = null;
    membership = null;
  }

  // Wrong/stale companyId, or companyId shared with another org — use the caller's tenant.
  if (!tenant) {
    const byEmail = await resolveTenantByEmail(emailLc, auth.email);
    if (byEmail) {
      tenant = byEmail.tenant;
      membership = byEmail.membership;
      resolvedViaEmail = true;
    }
  }

  if (!tenant) {
    // Legacy / bypassed users — bind to Mongo Users.company_id when possible
    try {
      const Users = require('../../models/Users');
      const { hasAccessExemption } = require('./legacyAccessService');
      const { isLegacyBypassEnabled } = require('./entitlementService');
      const exemption = await hasAccessExemption({ companyId, userEmail: auth.email });
      const userRow = await Users.findOne({
        $or: [{ user_email: emailLc }, { user_email: auth.email }],
      }).lean();
      const userCompanyId = userRow?.company_id ? String(userRow.company_id) : null;

      if (exemption.exempt && exemption.scope === 'user') {
        return {
          ok: true,
          platformAdmin: false,
          companyId: userCompanyId || companyIdStr,
          legacyBypass: true,
          membership: null,
          resolvedViaEmail: Boolean(userCompanyId && userCompanyId !== companyIdStr),
        };
      }

      const effectiveCompanyId = userCompanyId || companyIdStr;
      const companyExemption = await hasAccessExemption({
        companyId: effectiveCompanyId,
        userEmail: auth.email,
      });

      if (companyExemption.exempt || exemption.exempt || isLegacyBypassEnabled()) {
        return {
          ok: true,
          platformAdmin: false,
          companyId: effectiveCompanyId,
          legacyBypass: true,
          membership: null,
          resolvedViaEmail: Boolean(userCompanyId && userCompanyId !== companyIdStr),
        };
      }

      // Same-company membership is enough for isolation; entitlements still gate features
      if (userCompanyId && (userCompanyId === companyIdStr || !companyIdStr)) {
        return {
          ok: true,
          platformAdmin: false,
          companyId: userCompanyId,
          membership: null,
          resolvedViaEmail: false,
        };
      }
    } catch (err) {
      console.warn('[tenantIsolation] legacy exemption check failed:', err.message);
    }
    return { ok: false, statusCode: 404, reason: 'tenant_not_found', message: 'Tenant not found' };
  }

  if (!membership) {
    membership = await findTenantMembership(tenant._id, emailLc, auth.email);
  }

  if (!membership && !isPrimaryContact(tenant, emailLc)) {
    return {
      ok: false,
      statusCode: 403,
      reason: 'not_a_member',
      message: 'Access denied for this tenant',
    };
  }

  return {
    ok: true,
    platformAdmin: false,
    companyId: String(tenant.companyId),
    tenantId: String(tenant._id),
    tenant,
    membership: membership || null,
    resolvedViaEmail,
  };
}

/**
 * Express middleware factory: require tenant membership for companyId on the request.
 * If companyId is omitted, resolve it from the authenticated user's Mongo Users.company_id
 * (common for legacy dashboard calls that only sent userID).
 */
function requireCompanyAccess(getCompanyId = (req) => req.body?.companyId || req.query?.companyId || req.body?.companyID) {
  return async (req, res, next) => {
    try {
      if (!req.auth) {
        return res.status(401).json({ status: false, message: 'Authentication required' });
      }
      let companyId = getCompanyId(req);
      if (!companyId && req.auth.email) {
        try {
          const Users = require('../../models/Users');
          const emailLc = String(req.auth.email).toLowerCase();
          const mongoUser = await Users.findOne({
            $or: [{ user_email: emailLc }, { user_email: req.auth.email }],
          }).lean();
          if (mongoUser?.company_id) {
            companyId = String(mongoUser.company_id);
            // Make downstream handlers see the resolved company
            if (req.body && typeof req.body === 'object') {
              if (!req.body.companyID && !req.body.companyId) req.body.companyID = companyId;
            }
          }
        } catch (err) {
          console.warn('[tenantIsolation] company resolve from Users failed:', err.message);
        }
      }
      const result = await assertCompanyAccess(req.auth, companyId);
      if (!result.ok) {
        return res.status(result.statusCode).json({
          status: false,
          message: result.message,
          reason: result.reason,
        });
      }
      req.auth.companyId = result.companyId;
      if (result.tenantId) req.auth.tenantId = result.tenantId;
      if (result.legacyBypass) req.auth.legacyBypass = true;
      next();
    } catch (err) {
      console.error('[requireCompanyAccess]', err);
      return res.status(403).json({
        status: false,
        message: 'Company access check failed',
        reason: 'company_access_error',
        detail: err.message,
      });
    }
  };
}

module.exports = {
  assertCompanyAccess,
  requireCompanyAccess,
  isPlatformAdmin,
};
