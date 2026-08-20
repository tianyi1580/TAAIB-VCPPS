const {
  ALL_PLATFORM_ADMIN_ROLES,
  WRITE_ADMIN_ROLES,
  BILLING_ADMIN_ROLES,
  ACCESS_ADMIN_ROLES,
} = require('../config');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const { verifyAccessToken } = require('../services/jwtVerifyService');
const { getPlatformAdminPermissions } = require('../services/platformAdminPermissions');
const { getTenantPermissions } = require('../services/tenantPermissions');
const { resolveTenantUserRole } = require('../enforcement/tenantRoleEnforcement');
const { isLegacyBypassEnabled } = require('../services/entitlementService');

function extractBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  return auth.slice(7);
}

function buildAuthContext(decoded) {
  if (!decoded) return null;
  const roles = decoded.realm_access?.roles || [];
  const email = decoded.email || decoded.preferred_username || '';
  const userId = decoded.sub || '';
  return { roles, email, userId, decoded };
}

/**
 * Verify Keycloak JWT (JWKS) and return auth context.
 * Falls back to decode-only when SUBSCRIPTION_JWT_VERIFY=false.
 */
async function getAuthContext(req) {
  if (req.auth?.decoded) return req.auth;
  const token = extractBearerToken(req);
  if (!token) return null;
  try {
    const decoded = await verifyAccessToken(token);
    return buildAuthContext(decoded);
  } catch (err) {
    console.warn('[subscriptionAuth] JWT verification failed:', err.message);
    return null;
  }
}

function attachAuth(req, ctx) {
  req.auth = ctx;
  return ctx;
}

function requireAuth(req, res, next) {
  getAuthContext(req)
    .then((ctx) => {
      if (!ctx || !ctx.email) {
        return res.status(401).json({ status: false, message: 'Authentication required' });
      }
      attachAuth(req, ctx);
      next();
    })
    .catch((err) => res.status(401).json({ status: false, message: err.message || 'Authentication required' }));
}

function attachPlatformPermissions(ctx) {
  ctx.platformPermissions = getPlatformAdminPermissions(ctx.roles);
  return ctx;
}

/** Any of the 5 platform admin roles can access */
function requirePlatformAdmin(req, res, next) {
  getAuthContext(req)
    .then((ctx) => {
      if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
      attachAuth(req, attachPlatformPermissions(ctx));
      if (!ctx.platformPermissions.canViewAdmin) {
        return res.status(403).json({ status: false, message: 'Platform administrator access required' });
      }
      next();
    })
    .catch((err) => res.status(401).json({ status: false, message: err.message || 'Authentication required' }));
}

/** Check a named permission from the slide-13 matrix (req.auth must be set). */
function requirePlatformPermission(permissionKey, message) {
  return (req, res, next) => {
    const perms = req.auth?.platformPermissions || getPlatformAdminPermissions(req.auth?.roles || []);
    if (!perms[permissionKey]) {
      return res.status(403).json({
        status: false,
        message: message || `Insufficient platform administrator permissions (${permissionKey})`,
      });
    }
    return next();
  };
}

/** Write operations: only Super Admin, Subscription Admin, or legacy platform_admin */
function requireWriteAdmin(req, res, next) {
  getAuthContext(req)
    .then((ctx) => {
      if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
      attachAuth(req, ctx);
      if (!ctx.roles.some((r) => WRITE_ADMIN_ROLES.includes(r))) {
        return res.status(403).json({ status: false, message: 'Subscription or Super Administrator access required' });
      }
      next();
    })
    .catch((err) => res.status(401).json({ status: false, message: err.message || 'Authentication required' }));
}

/** Stripe/billing configuration: Billing Admin or Super Admin */
function requireBillingAdmin(req, res, next) {
  getAuthContext(req)
    .then((ctx) => {
      if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
      attachAuth(req, ctx);
      if (!ctx.roles.some((r) => BILLING_ADMIN_ROLES.includes(r))) {
        return res.status(403).json({ status: false, message: 'Billing Administrator access required' });
      }
      next();
    })
    .catch((err) => res.status(401).json({ status: false, message: err.message || 'Authentication required' }));
}

/** Keycloak access mappings: Access Admin or Super Admin */
function requireAccessAdmin(req, res, next) {
  getAuthContext(req)
    .then((ctx) => {
      if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
      attachAuth(req, ctx);
      if (!ctx.roles.some((r) => ACCESS_ADMIN_ROLES.includes(r))) {
        return res.status(403).json({ status: false, message: 'Access Administrator access required' });
      }
      next();
    })
    .catch((err) => res.status(401).json({ status: false, message: err.message || 'Authentication required' }));
}

/** Active tenant membership lookup — attaches tenantRole + tenantPermissions. */
async function loadActiveTenantMembership(ctx, requestedCompanyId, allowedRoles, { allowPendingPayment = false } = {}) {
  const SubscriptionTenant = require('../models/SubscriptionTenant');
  const dbUser = await SubscriptionTenantUser.findOne({
    userEmail: ctx.email,
    role: { $in: allowedRoles },
    status: 'Active',
  });
  if (!dbUser) return null;

  const tenant = await SubscriptionTenant.findById(dbUser.tenantId);
  if (!tenant) return null;

  const allowedStatuses = allowPendingPayment
    ? ['Active', 'ApprovedPendingPayment', 'PaymentPending']
    : ['Active'];
  if (!allowedStatuses.includes(tenant.lifecycleStatus)) return null;

  if (requestedCompanyId) {
    const matchesCompany =
      String(tenant.companyId) === String(requestedCompanyId)
      || String(dbUser.companyId) === String(requestedCompanyId);
    if (!matchesCompany) return null;
  }

  return { dbUser, tenant };
}

/** Tenant Administrator only (slide 14) — not billing contact. */
async function requireTenantAdmin(req, res, next) {
  try {
    const ctx = await getAuthContext(req);
    if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
    attachAuth(req, ctx);

    if (ctx.roles.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r))) return next();

    const requestedCompanyId = req.body?.companyId || req.query?.companyId || req.body?.companyID || null;
    const membership = await loadActiveTenantMembership(ctx, requestedCompanyId, ['tenant_admin']);
    if (!membership) {
      return res.status(403).json({
        status: false,
        message: 'Tenant administrator access required (active membership)',
        reason: 'insufficient_tenant_role',
      });
    }

    req.auth.tenantId = String(membership.dbUser.tenantId);
    req.auth.companyId = String(membership.tenant.companyId);
    req.auth.tenantRole = membership.dbUser.role;
    req.auth.tenantPermissions = getTenantPermissions(membership.dbUser.role);
    return next();
  } catch (err) {
    return res.status(403).json({ status: false, message: 'Tenant administrator access required' });
  }
}

/** Billing contact or tenant admin — checkout and payment views. */
async function requireTenantBilling(req, res, next) {
  try {
    const ctx = await getAuthContext(req);
    if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
    attachAuth(req, ctx);

    if (ctx.roles.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r))) return next();

    const requestedCompanyId = req.body?.companyId || req.query?.companyId || req.body?.companyID || null;
    const membership = await loadActiveTenantMembership(
      ctx,
      requestedCompanyId,
      ['tenant_admin', 'tenant_billing_contact'],
      { allowPendingPayment: true },
    );
    if (!membership) {
      return res.status(403).json({
        status: false,
        message: 'Tenant billing access required',
        reason: 'insufficient_tenant_role',
      });
    }

    req.auth.tenantId = String(membership.dbUser.tenantId);
    req.auth.companyId = String(membership.tenant.companyId);
    req.auth.tenantRole = membership.dbUser.role;
    req.auth.tenantPermissions = getTenantPermissions(membership.dbUser.role);
    return next();
  } catch (err) {
    return res.status(403).json({ status: false, message: 'Tenant billing access required' });
  }
}

/** Named tenant permission from slide-14 matrix. */
function requireTenantPermission(permissionKey, message) {
  return async (req, res, next) => {
    try {
      if (!req.auth?.email) {
        return res.status(401).json({ status: false, message: 'Authentication required' });
      }
      if (req.auth.roles?.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r))) return next();

      const companyId = req.body?.companyId || req.query?.companyId || req.body?.companyID || req.auth.companyId;
      const role = req.auth.tenantRole || await resolveTenantUserRole(req.auth.email, companyId);
      if (!role) {
        return res.status(403).json({
          status: false,
          message: message || 'Tenant membership required',
          reason: 'missing_tenant_role',
        });
      }

      const permissions = getTenantPermissions(role);
      req.auth.tenantRole = role;
      req.auth.tenantPermissions = permissions;

      if (!permissions[permissionKey]) {
        return res.status(403).json({
          status: false,
          message: message || `Insufficient tenant permissions (${permissionKey})`,
          reason: 'insufficient_tenant_role',
          role,
          permission: permissionKey,
        });
      }
      return next();
    } catch (err) {
      return res.status(403).json({ status: false, message: 'Tenant access denied' });
    }
  };
}

/** Simulation delete — tenant_admin or simulation_admin; legacy users without tenant role may delete when bypass applies. */
async function requireSimulationDeleteRole(req, res, next) {
  try {
    const ctx = await getAuthContext(req);
    if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
    attachAuth(req, ctx);

    if (ctx.roles.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r))) return next();

    const companyId = req.auth?.companyId || req.body?.companyId || req.body?.companyID || req.query?.companyId;

    if (req.auth?.legacyBypass || isLegacyBypassEnabled()) {
      return next();
    }

    try {
      const { hasAccessExemption } = require('../services/legacyAccessService');
      const exemption = await hasAccessExemption({ companyId, userEmail: ctx.email });
      if (exemption.exempt) return next();
    } catch (err) {
      console.warn('[requireSimulationDeleteRole] exemption check failed:', err.message);
    }

    const role = await resolveTenantUserRole(ctx.email, companyId);
    if (!role) {
      // Same as simulation create: legacy Mongo users without subscription tenant membership.
      return next();
    }

    const permissions = getTenantPermissions(role);
    if (!permissions.canDeleteSimulation) {
      return res.status(403).json({
        status: false,
        message: 'Simulation administrator or tenant administrator access required',
        reason: 'insufficient_tenant_role',
        role,
      });
    }
    req.auth.tenantRole = role;
    req.auth.tenantPermissions = permissions;
    return next();
  } catch (err) {
    return res.status(403).json({ status: false, message: 'Simulation delete access required' });
  }
}

module.exports = {
  requireAuth,
  requirePlatformAdmin,
  requireWriteAdmin,
  requireBillingAdmin,
  requireAccessAdmin,
  requirePlatformPermission,
  requireTenantAdmin,
  requireTenantBilling,
  requireTenantPermission,
  requireSimulationDeleteRole,
  getAuthContext,
};
