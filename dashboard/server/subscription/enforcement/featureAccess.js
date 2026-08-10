/**
 * Feature entitlement enforcement for platform (non-subscription) APIs.
 */
const entitlementService = require('../services/entitlementService');

function isLegacyBypassEnabled() {
  return entitlementService.isLegacyBypassEnabled();
}

/**
 * Resolve company id from common request shapes used by legacy sim APIs.
 */
function defaultCompanyId(req) {
  return req.body?.companyID || req.body?.companyId || req.query?.companyId || req.query?.companyID || null;
}

/**
 * Middleware: require feature entitlement for the caller's company.
 * When legacy bypass is off, missing companyId is denied.
 */
function requireFeatureAccess({ featureKey, scope, getCompanyId = defaultCompanyId } = {}) {
  return async (req, res, next) => {
    try {
      const companyId = getCompanyId(req) || req.auth?.companyId;
      if (!companyId) {
        if (isLegacyBypassEnabled()) return next();
        return res.status(403).json({
          status: false,
          message: 'companyID is required for subscription entitlement checks',
          reason: 'missing_company_id',
        });
      }

      const userEmail = req.auth?.email || null;
      const access = await entitlementService.canAccess({ companyId, featureKey, scope, userEmail });
      if (!access.allowed) {
        return res.status(403).json({
          status: false,
          message: 'Access denied for your current subscription entitlement',
          reason: access.reason,
          featureKey,
          scope: scope || null,
        });
      }
      req.entitlement = access;
      next();
    } catch (err) {
      console.error('[requireFeatureAccess]', err);
      // Prefer deny over 500 so the dashboard can show a clear entitlement error
      return res.status(403).json({
        status: false,
        message: 'Access check failed',
        reason: 'entitlement_check_error',
        detail: err.message,
      });
    }
  };
}

/**
 * One-shot check usable inside route handlers.
 */
async function checkFeatureOrBlock(companyId, featureKey, scope) {
  if (!companyId) {
    if (isLegacyBypassEnabled()) return null;
    return {
      blocked: true,
      statusCode: 403,
      body: {
        status: false,
        message: 'companyID is required for subscription entitlement checks',
        reason: 'missing_company_id',
      },
    };
  }
  const access = await entitlementService.canAccess({ companyId, featureKey, scope });
  if (!access.allowed) {
    return {
      blocked: true,
      statusCode: 403,
      body: {
        status: false,
        message: 'Access denied for your current subscription entitlement',
        reason: access.reason,
        featureKey,
        scope: scope || null,
      },
    };
  }
  return null;
}

module.exports = {
  requireFeatureAccess,
  checkFeatureOrBlock,
  defaultCompanyId,
  isLegacyBypassEnabled,
};
