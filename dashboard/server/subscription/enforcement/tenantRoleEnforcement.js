/**
 * Tenant role enforcement for legacy platform APIs (simulation, upload).
 * When JWT is absent, role checks are skipped to preserve legacy callers;
 * plan entitlements still apply via featureAccess / simulationLimits.
 */
const mongoose = require('mongoose');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const { ALL_PLATFORM_ADMIN_ROLES } = require('../config');
const { getAuthContext } = require('../middleware/subscriptionAuth');
const { getTenantPermissions } = require('../services/tenantPermissions');
const { isLegacyBypassEnabled } = require('../services/entitlementService');

function isValidObjectId(id) {
  if (!id) return false;
  const s = String(id);
  return mongoose.Types.ObjectId.isValid(s) && String(new mongoose.Types.ObjectId(s)) === s;
}

async function resolveTenantUserRole(email, companyId) {
  if (!email) return null;

  try {
    let tenant = null;
    if (companyId && isValidObjectId(companyId)) {
      tenant = await SubscriptionTenant.findOne({ companyId: String(companyId) });
    }
    if (!tenant) {
      const byEmail = await SubscriptionTenantUser.findOne({ userEmail: email, status: 'Active' });
      if (!byEmail) return null;
      tenant = await SubscriptionTenant.findById(byEmail.tenantId);
    }
    if (!tenant) return null;

    if (companyId && String(tenant.companyId) !== String(companyId) && isValidObjectId(companyId)) {
      const byCompany = await SubscriptionTenantUser.findOne({
        userEmail: email,
        companyId: String(companyId),
        status: 'Active',
      });
      if (byCompany) return byCompany.role;
    }

    const member = await SubscriptionTenantUser.findOne({
      tenantId: tenant._id,
      userEmail: email,
      status: 'Active',
    });
    return member?.role || null;
  } catch (err) {
    console.warn('[tenantRoleEnforcement] resolveTenantUserRole failed:', err.message);
    return null;
  }
}

async function checkTenantRolePermission(req, companyId, permissionKey) {
  if (isLegacyBypassEnabled()) return { allowed: true, skipped: true };

  const ctx = await getAuthContext(req);
  if (!ctx?.email) return { allowed: true, skipped: true };

  if (ctx.roles?.some((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r))) {
    return { allowed: true, bypass: 'platform_admin' };
  }

  try {
    const { hasAccessExemption } = require('../services/legacyAccessService');
    const exemption = await hasAccessExemption({ companyId, userEmail: ctx.email });
    if (exemption.exempt) return { allowed: true, bypass: `subscription_bypass_${exemption.scope}` };
  } catch (err) {
    console.warn('[tenantRoleEnforcement] exemption check failed:', err.message);
  }

  const role = await resolveTenantUserRole(ctx.email, companyId);
  if (!role) return { allowed: true, skipped: true };

  const permissions = getTenantPermissions(role);
  if (!permissions[permissionKey]) {
    return {
      allowed: false,
      reason: 'insufficient_tenant_role',
      role,
      permissionKey,
    };
  }

  return { allowed: true, role, permissions };
}

function requireTenantRolePermission(permissionKey, getCompanyId) {
  return async (req, res, next) => {
    try {
      const companyId = (typeof getCompanyId === 'function' ? getCompanyId(req) : null) || req.auth?.companyId;
      const result = await checkTenantRolePermission(req, companyId, permissionKey);
      if (!result.allowed) {
        return res.status(403).json({
          status: false,
          message: 'Access denied for your tenant role',
          reason: result.reason,
          permission: permissionKey,
          role: result.role,
        });
      }
      if (result.role) {
        req.tenantRole = result.role;
        req.tenantPermissions = result.permissions;
      }
      return next();
    } catch (err) {
      console.error('[requireTenantRolePermission]', err);
      // Role check failure should not blank the dashboard with a 500
      return next();
    }
  };
}

module.exports = {
  resolveTenantUserRole,
  checkTenantRolePermission,
  requireTenantRolePermission,
};
