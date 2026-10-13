const express = require('express');
const {
  extractEmailFromHeaders,
  evaluateEdgeAccess,
} = require('../services/edgeAccessService');

const router = express.Router();

function requireEdgeInternalKey(req, res, next) {
  const expected =
    process.env.EDGE_ACCESS_API_KEY ||
    process.env.GRAFANA_INTERNAL_API_KEY ||
    '';
  if (!expected) {
    console.error('[edgeAccess] EDGE_ACCESS_API_KEY / GRAFANA_INTERNAL_API_KEY not set');
    return res.status(503).send('Forbidden');
  }
  const provided =
    req.headers['x-edge-access-key'] ||
    req.headers['x-internal-api-key'] ||
    req.headers['x-grafana-internal-key'];
  if (!provided || provided !== expected) {
    return res.status(401).send('Unauthorized');
  }
  return next();
}

/**
 * GET /api/subscription/internal/edge-access
 * nginx auth_request after oauth2-proxy. Body empty; status 200 | 401 | 403.
 * Do not put role/reason strings in the response body (security).
 */
router.get('/edge-access', requireEdgeInternalKey, async (req, res) => {
  try {
    const email = extractEmailFromHeaders(req.headers);
    // Optional roles header (comma-separated) if proxy forwards them
    const rolesRaw =
      req.headers['x-forwarded-groups'] ||
      req.headers['x-auth-request-groups'] ||
      '';
    const roles = String(rolesRaw)
      .split(/[,\s]+/)
      .map((r) => r.trim())
      .filter(Boolean);

    const result = await evaluateEdgeAccess({ email, roles });
    if (!result.allowed) {
      // Log server-side only
      console.warn('[edgeAccess] denied', result.reason, result.email || '(no email)');
      const code = result.reason === 'missing_email' ? 401 : 403;
      return res.status(code).send(code === 401 ? 'Unauthorized' : 'Forbidden');
    }
    return res.status(200).send('OK');
  } catch (err) {
    console.warn('[edgeAccess] error:', err.message);
    return res.status(403).send('Forbidden');
  }
});

module.exports = router;
