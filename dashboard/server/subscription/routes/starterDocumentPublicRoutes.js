/**
 * Phase E/G — anonymous read API for published Starter Use Case documents.
 * Mounted at /api/public and /public (nginx may strip /api). SPA HTML for
 * /public/starter-use-cases is served by dashboard nginx, not this router.
 * Disabled unless STARTER_PUBLIC_PUBLISHING_ENABLED is truthy.
 */
const express = require('express');
const { isStarterPublicPublishingEnabled } = require('../services/starterDocuments/starterDocumentPublicFlag');
const {
  listPublishedUseCases,
  getPublishedUseCaseDetail,
  resolvePublicPreview,
} = require('../services/starterDocuments/starterDocumentPublicService');
const { StarterDocumentDomainError } = require('../services/starterDocuments/starterDocumentErrors');
const { openDocumentStorage } = require('../services/starterDocuments');
const {
  applyPublicEmbedHeaders,
  getPublicEmbedPolicy,
} = require('../services/starterDocuments/starterDocumentEmbedSecurity');

const router = express.Router();

function requirePublicEnabled(req, res, next) {
  if (!isStarterPublicPublishingEnabled()) {
    return res.status(404).json({
      status: false,
      code: 'PUBLIC_PUBLISHING_DISABLED',
      message: 'Public starter document publishing is not enabled',
    });
  }
  return next();
}

function mapError(err, res) {
  if (err instanceof StarterDocumentDomainError) {
    if (err.code === 'NOT_FOUND' || err.code === 'INVALID_ID') {
      return res.status(404).json({ status: false, message: 'Not found' });
    }
    return res.status(400).json({ status: false, code: err.code, message: err.message });
  }
  return res.status(500).json({ status: false, message: 'Request failed' });
}

router.use(requirePublicEnabled);

/** Embed allowlist for marketing iframe (Phase F). Available when public flag is on. */
router.get('/starter-use-cases/embed-policy', (req, res) => {
  res.json({ status: true, ...getPublicEmbedPolicy() });
});

router.get('/starter-use-cases', async (req, res) => {
  try {
    const items = await listPublishedUseCases();
    res.json({
      status: true,
      count: items.length,
      items,
    });
  } catch (err) {
    mapError(err, res);
  }
});

router.get('/starter-use-cases/:templateId', async (req, res) => {
  try {
    const detail = await getPublishedUseCaseDetail(req.params.templateId);
    res.json({ status: true, ...detail });
  } catch (err) {
    mapError(err, res);
  }
});

async function streamPublicPreview(req, res) {
  try {
    const { revision } = await resolvePublicPreview(req.params.templateId, req.params.documentId);
    if (req.method === 'HEAD') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      applyPublicEmbedHeaders(res);
      return res.status(200).end();
    }
    const storage = await openDocumentStorage();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    applyPublicEmbedHeaders(res);
    for await (const chunk of storage.streamApprovedPreview(revision.previewStorageKey)) {
      res.write(chunk);
    }
    res.end();
  } catch (err) {
    mapError(err, res);
  }
}

router.get('/starter-use-cases/:templateId/documents/:documentId/preview', streamPublicPreview);
router.head('/starter-use-cases/:templateId/documents/:documentId/preview', streamPublicPreview);

module.exports = router;
