const jwt = require('jsonwebtoken');
const {
  ALL_PLATFORM_ADMIN_ROLES,
  WRITE_ADMIN_ROLES,
  BILLING_ADMIN_ROLES,
  ACCESS_ADMIN_ROLES,
} = require('../config');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');

function decodeKeycloakToken(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7);
  try {
    return jwt.decode(token);
  } catch {
    return null;
  }
}

function getAuthContext(req) {
  const decoded = decodeKeycloakToken(req);
  if (!decoded) return null;
  const roles = decoded.realm_access?.roles || [];
  const email = decoded.email || decoded.preferred_username || '';
  const userId = decoded.sub || '';
  return { roles, email, userId, decoded };
}

function requireAuth(req, res, next) {
  const ctx = getAuthContext(req);
  if (!ctx || !ctx.email) {
    return res.status(401).json({ status: false, message: 'Authentication required' });
  }
  req.auth = ctx;
  next();
}

/** Any of the 5 platform admin roles can access */
function requirePlatformAdmin(req, res, next) {
  const ctx = getAuthContext(req);
  if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
  req.auth = ctx;
  if (!ctx.roles.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r))) {
    return res.status(403).json({ status: false, message: 'Platform administrator access required' });
  }
  next();
}

/** Write operations: only Super Admin, Subscription Admin, or legacy platform_admin */
function requireWriteAdmin(req, res, next) {
  const ctx = getAuthContext(req);
  if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
  req.auth = ctx;
  if (!ctx.roles.some((r) => WRITE_ADMIN_ROLES.includes(r))) {
    return res.status(403).json({ status: false, message: 'Subscription or Super Administrator access required' });
  }
  next();
}

/** Stripe/billing configuration: Billing Admin or Super Admin */
function requireBillingAdmin(req, res, next) {
  const ctx = getAuthContext(req);
  if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
  req.auth = ctx;
  if (!ctx.roles.some((r) => BILLING_ADMIN_ROLES.includes(r))) {
    return res.status(403).json({ status: false, message: 'Billing Administrator access required' });
  }
  next();
}

/** Keycloak access mappings: Access Admin or Super Admin */
function requireAccessAdmin(req, res, next) {
  const ctx = getAuthContext(req);
  if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
  req.auth = ctx;
  if (!ctx.roles.some((r) => ACCESS_ADMIN_ROLES.includes(r))) {
    return res.status(403).json({ status: false, message: 'Access Administrator access required' });
  }
  next();
}

/** Tenant Admin or any platform admin.
 * Checks: (1) KC platform admin roles, (2) KC tenant_admin realm role (legacy),
 * (3) MongoDB subscription_tenant_users — primary contact or tenant_admin role in DB. */
async function requireTenantAdmin(req, res, next) {
  const ctx = getAuthContext(req);
  if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
  req.auth = ctx;

  // Platform admins always pass (cross-tenant by design)
  if (ctx.roles.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r))) return next();

  const requestedCompanyId = req.body?.companyId || req.query?.companyId || null;

  try {
    const SubscriptionTenant = require('../models/SubscriptionTenant');
    const dbUser = await SubscriptionTenantUser.findOne({
      userEmail: ctx.email,
      role: { $in: ['tenant_admin', 'tenant_billing_contact'] },
      status: 'Active',
    });
    if (!dbUser) {
      return res.status(403).json({
        status: false,
        message: 'Tenant administrator access required (active membership)',
      });
    }

    const tenant = await SubscriptionTenant.findById(dbUser.tenantId);
    if (!tenant || tenant.lifecycleStatus !== 'Active') {
      return res.status(403).json({
        status: false,
        message: 'Tenant is not active — administrator access is unavailable',
      });
    }

    // Enforce tenant isolation when a companyId is supplied
    if (requestedCompanyId) {
      const matchesCompany =
        String(tenant.companyId) === String(requestedCompanyId)
        || String(dbUser.companyId) === String(requestedCompanyId);
      if (!matchesCompany) {
        return res.status(403).json({
          status: false,
          message: 'Access denied for this tenant',
        });
      }
    }

    // Legacy KC realm role alone is not enough without Active membership above
    req.auth.tenantId = String(dbUser.tenantId);
    req.auth.companyId = String(tenant.companyId);
    return next();
  } catch (err) {
    return res.status(403).json({ status: false, message: 'Tenant administrator access required' });
  }
}

module.exports = {
  requireAuth,
  requirePlatformAdmin,
  requireWriteAdmin,
  requireBillingAdmin,
  requireAccessAdmin,
  requireTenantAdmin,
  getAuthContext,
};
