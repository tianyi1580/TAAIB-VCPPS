/**
 * Option C auth for /external/v1:
 * - Authorization: Bearer (Keycloak user) wins when present
 * - else X-API-Key vs EXTERNAL_API_KEY (machine; door closed if env empty)
 *
 * Subscription modules are required lazily so this file does not trigger the
 * existing subscriptionAuth <-> tenantRoleEnforcement circular load.
 */
const crypto = require('crypto');

function extractBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  return auth.slice(7);
}

function getConfiguredApiKey() {
  return String(process.env.EXTERNAL_API_KEY || '').trim();
}

function matchExternalApiKey(provided) {
  const expected = getConfiguredApiKey();
  if (!expected || provided == null || provided === '') return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function companyIdFromReq(req) {
  return req.params?.companyId || req.query?.companyId || req.query?.companyID || null;
}

function corsOrigins() {
  return String(process.env.EXTERNAL_API_CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function externalV1Cors(req, res, next) {
  const allowed = corsOrigins();
  if (!allowed.length) return next();
  const origin = req.headers.origin;
  if (origin && allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
}

function requireExternalAuth(req, res, next) {
  const bearer = extractBearerToken(req);
  if (bearer) {
    const { getAuthContext } = require('../../subscription/middleware/subscriptionAuth');
    const { assertCompanyAccess } = require('../../subscription/services/tenantIsolation');
    return getAuthContext(req)
      .then(async (ctx) => {
        if (!ctx || !ctx.email) {
          return res.status(401).json({ status: false, message: 'Authentication required' });
        }
        req.auth = ctx;
        req.authViaApiKey = false;
        const companyId = companyIdFromReq(req);
        if (companyId) {
          const isolation = await assertCompanyAccess(req.auth, companyId);
          if (!isolation.ok) {
            return res.status(isolation.statusCode).json({
              status: false,
              message: isolation.message,
              reason: isolation.reason,
            });
          }
          req.auth.companyId = isolation.companyId;
        }
        next();
      })
      .catch((err) =>
        res.status(401).json({ status: false, message: err.message || 'Authentication required' })
      );
  }

  const key = req.headers['x-api-key'];
  if (matchExternalApiKey(key)) {
    req.authViaApiKey = true;
    return next();
  }

  return res.status(401).json({ status: false, message: 'Authentication required' });
}

async function requireStarterCatalogAccess(req, res, next) {
  if (req.authViaApiKey) return next();
  const {
    resolveIsTiemac,
    canManageIndustryTemplates,
  } = require('../../subscription/services/industryTemplateService');
  if (canManageIndustryTemplates(req.auth?.roles || [])) return next();

  const companyId = companyIdFromReq(req);
  if (!companyId) {
    return res.status(403).json({
      status: false,
      message: 'companyId is required for starter catalog access',
    });
  }
  try {
    const SubscriptionTenant = require('../../subscription/models/SubscriptionTenant');
    const tenant = await SubscriptionTenant.findOne({ companyId: String(companyId) }).lean();
    const flags = resolveIsTiemac({
      tenant,
      email: req.auth?.email,
      roles: req.auth?.roles,
    });
    if (!flags.canMarkIndustryTemplates) {
      return res.status(403).json({
        status: false,
        message: 'Industry starter catalog is restricted to Tiemac',
      });
    }
    return next();
  } catch (err) {
    return res.status(500).json({ status: false, message: err.message });
  }
}

module.exports = {
  requireExternalAuth,
  requireStarterCatalogAccess,
  externalV1Cors,
  matchExternalApiKey,
  getConfiguredApiKey,
  extractBearerToken,
  companyIdFromReq,
};
