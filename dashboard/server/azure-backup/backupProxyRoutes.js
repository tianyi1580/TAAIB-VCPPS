/**
 * Same-origin gateway for Azure Backup Admin UI (/api/admin/backup/v1/*).
 *
 * - Always requires Platform Admin (Keycloak JWT via existing host auth).
 * - Never invents backup/restore success or demo snapshots.
 * - If AZURE_BACKUP_API_UPSTREAM is set, forwards to Marek's control plane.
 * - Otherwise fail-closed 503 so the Vue module shows an explicit outage.
 */
const express = require('express');
const axios = require('axios');
const { requirePlatformAdmin } = require('../subscription/middleware/subscriptionAuth');

const router = express.Router();
router.use(requirePlatformAdmin);

const UPSTREAM = String(process.env.AZURE_BACKUP_API_UPSTREAM || '').replace(/\/$/, '');
const TIMEOUT_MS = Number(process.env.AZURE_BACKUP_API_TIMEOUT_MS || 30000);

function unavailable(res, detail) {
  return res.status(503).json({
    error: 'BACKUP_API_UNAVAILABLE',
    message:
      detail
      || 'Azure Backup control plane is not configured. Set AZURE_BACKUP_API_UPSTREAM to Marek’s service (same-origin proxy only).',
    demo: false,
  });
}

async function forward(req, res) {
  if (!UPSTREAM) {
    return unavailable(res);
  }

  const suffix = req.originalUrl.replace(/^\/(?:api\/)?admin\/backup\/v1/, '') || '/';
  const target = `${UPSTREAM}/api/admin/backup/v1${suffix.startsWith('/') ? suffix : `/${suffix}`}`;

  try {
    const headers = {
      Accept: req.headers.accept || 'application/json',
      Authorization: req.headers.authorization || '',
    };
    if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
    if (req.headers['x-csrf-token']) headers['X-CSRF-Token'] = req.headers['x-csrf-token'];
    if (req.headers['x-idempotency-key']) headers['X-Idempotency-Key'] = req.headers['x-idempotency-key'];
    if (req.headers['if-match']) headers['If-Match'] = req.headers['if-match'];

    const upstream = await axios({
      method: req.method,
      url: target,
      headers,
      data: ['GET', 'HEAD'].includes(req.method) ? undefined : req.body,
      timeout: TIMEOUT_MS,
      validateStatus: () => true,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      responseType: 'json',
    });

    const correlation = upstream.headers['x-correlation-id'];
    if (correlation) res.setHeader('X-Correlation-Id', correlation);
    return res.status(upstream.status).json(upstream.data);
  } catch (err) {
    console.error('[azure-backup] upstream proxy failed:', err.message);
    return unavailable(res, 'Azure Backup upstream unreachable.');
  }
}

router.get('/health', (req, res) => {
  res.json({
    status: true,
    service: 'taaib-azure-backup-gateway',
    upstreamConfigured: Boolean(UPSTREAM),
    mode: UPSTREAM ? 'proxy' : 'fail-closed',
  });
});

router.all('*', forward);

module.exports = router;
