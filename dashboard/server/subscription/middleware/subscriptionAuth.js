const jwt = require('jsonwebtoken');
const {
  ALL_PLATFORM_ADMIN_ROLES,
  WRITE_ADMIN_ROLES,
  BILLING_ADMIN_ROLES,
  ACCESS_ADMIN_ROLES,
  PLATFORM_ROLES,
  TENANT_ROLES,
} = require('../config');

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

/** Tenant Admin or any platform admin */
function requireTenantAdmin(req, res, next) {
  const ctx = getAuthContext(req);
  if (!ctx) return res.status(401).json({ status: false, message: 'Authentication required' });
  req.auth = ctx;
  const isPlatformAdmin = ctx.roles.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r));
  const isTenantAdmin = ctx.roles.includes(TENANT_ROLES.TENANT_ADMIN);
  if (!isPlatformAdmin && !isTenantAdmin) {
    return res.status(403).json({ status: false, message: 'Tenant administrator access required' });
  }
  next();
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
