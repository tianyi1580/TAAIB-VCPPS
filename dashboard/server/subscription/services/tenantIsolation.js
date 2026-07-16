/**
 * Tenant isolation helpers — bind companyId access to JWT membership.
 */
const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const { ALL_PLATFORM_ADMIN_ROLES } = require('../config');

function isPlatformAdmin(auth) {
  return Boolean(auth?.roles?.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r)));
}

/**
 * Assert the caller may access the given companyId.
 * Platform admins always pass. Everyone else needs Active membership on that tenant.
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

  const tenant = await SubscriptionTenant.findOne({ companyId: String(companyId) });
  if (!tenant) {
    return { ok: false, statusCode: 404, reason: 'tenant_not_found', message: 'Tenant not found' };
  }

  const membership = await SubscriptionTenantUser.findOne({
    tenantId: tenant._id,
    userEmail: String(auth.email).toLowerCase(),
    status: 'Active',
  });

  // Emails in DB may be mixed case — also try exact email from token
  const membershipExact = membership || await SubscriptionTenantUser.findOne({
    tenantId: tenant._id,
    userEmail: auth.email,
    status: 'Active',
  });

  if (!membershipExact) {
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
    membership: membershipExact,
  };
}

/**
 * Express middleware factory: require tenant membership for companyId on the request.
 */
function requireCompanyAccess(getCompanyId = (req) => req.body?.companyId || req.query?.companyId || req.body?.companyID) {
  return async (req, res, next) => {
    try {
      if (!req.auth) {
        return res.status(401).json({ status: false, message: 'Authentication required' });
      }
      const companyId = getCompanyId(req);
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
      next();
    } catch (err) {
      return res.status(500).json({ status: false, message: err.message });
    }
  };
}

module.exports = {
  assertCompanyAccess,
  requireCompanyAccess,
  isPlatformAdmin,
};
