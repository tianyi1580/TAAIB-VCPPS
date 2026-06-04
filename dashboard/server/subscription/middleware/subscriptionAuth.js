const jwt = require('jsonwebtoken');
const { FEATURE_FLAG, PLATFORM_ADMIN_ROLES } = require('../config');

function extractAuth(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  let decoded = null;
  if (token) {
    decoded = jwt.decode(token);
  }
  const email = req.body?.actorEmail || req.body?.email || decoded?.email || req.headers['x-user-email'];
  const userId = req.body?.userId || decoded?.sub || req.headers['x-user-id'];
  const roles = decoded?.realm_access?.roles || req.body?.roles || [];
  return { token, decoded, email, userId, roles };
}

function requireSubscriptionModule(req, res, next) {
  if (!FEATURE_FLAG) {
    return res.status(503).json({ status: false, message: 'Subscription module is disabled' });
  }
  next();
}

function attachAuth(req, res, next) {
  req.auth = extractAuth(req);
  if (!req.auth.email) {
    return res.status(401).json({ status: false, message: 'Authentication required' });
  }
  next();
}

function requirePlatformAdmin(req, res, next) {
  const { roles, email } = req.auth;
  const isAdmin = roles.some(
    (r) => PLATFORM_ADMIN_ROLES.includes(r) || r === 'admin' || r === 'level5'
  );
  if (!isAdmin) {
    return res.status(403).json({ status: false, message: 'Platform admin access required' });
  }
  if (!email) {
    return res.status(401).json({ status: false, message: 'Actor email required' });
  }
  next();
}

function requireTenantAdmin(req, res, next) {
  const { roles } = req.auth;
  const tenantAdminRoles = ['tenant_admin', 'level3', 'level4', 'level5', 'Pilot', 'Full Scale'];
  const ok =
    roles.includes('tenant_admin') ||
    roles.some((r) => PLATFORM_ADMIN_ROLES.includes(r) || tenantAdminRoles.includes(r));
  if (!ok) {
    return res.status(403).json({ status: false, message: 'Tenant admin access required' });
  }
  next();
}

module.exports = {
  extractAuth,
  requireSubscriptionModule,
  attachAuth,
  requirePlatformAdmin,
  requireTenantAdmin,
};
