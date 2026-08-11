const express = require('express');
const { onVcppsCreated } = require('../services/grafanaOutboxService');

const router = express.Router();

function requireInternalKey(req, res, next) {
  const expected = process.env.GRAFANA_INTERNAL_API_KEY || '';
  if (!expected) {
    console.error('[grafanaInternal] GRAFANA_INTERNAL_API_KEY is not set');
    return res.status(503).json({ error: 'internal_api_not_configured' });
  }
  const provided = req.headers['x-grafana-internal-key'] || req.headers['x-internal-api-key'];
  if (!provided || provided !== expected) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  return next();
}

/**
 * POST /internal/grafana/on-vcpps-created
 * Body: { companyId, vcppsId, createdByUserId?, actorEmail? }
 *
 * Called from Node-RED after Save vCPPS insertOne succeeds.
 * Also usable manually (curl) to backfill legacy tenants without creating a new vCPPS.
 */
router.post('/on-vcpps-created', requireInternalKey, async (req, res) => {
  try {
    const { companyId, companyID, vcppsId, createdByUserId, userId } = req.body || {};
    const result = await onVcppsCreated({
      companyId: companyId || companyID,
      vcppsId,
      createdByUserId: createdByUserId || userId,
      actorEmail: req.body?.actorEmail,
    });
    return res.status(result.statusCode).json(result.body);
  } catch (err) {
    console.error('[grafanaInternal] on-vcpps-created failed:', err);
    return res.status(500).json({ error: 'internal_error', message: err.message });
  }
});

module.exports = router;
