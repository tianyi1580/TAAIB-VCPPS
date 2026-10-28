const express = require('express');
const IndustryUseCaseTemplate = require('../models/IndustryUseCaseTemplate');
const { requireWriteAdmin } = require('../middleware/subscriptionAuth');
const { writeAudit } = require('../services/auditService');
const { assertDocumentPublicationTransition } = require('../services/starterDocuments/starterDocumentDomain');
const { StarterDocumentDomainError } = require('../services/starterDocuments/starterDocumentErrors');
const repository = require('../services/starterDocuments/starterDocumentRepository');
const { uploadRevisionStream } = require('../services/starterDocuments/starterDocumentStreamUpload');
const { openDocumentStorage } = require('../services/starterDocuments');
const { attachmentToAdminDto } = require('../services/starterDocuments/starterDocumentAdminDto');
const { isWriteAdmin } = require('../services/platformAdminPermissions');
const { PLATFORM_ROLES } = require('../config');

const router = express.Router({ mergeParams: true });

function listCapabilities(req) {
  const roles = req.auth?.roles || [];
  const write = isWriteAdmin(roles);
  const superAdmin = roles.includes(PLATFORM_ROLES.SUPER_ADMIN);
  // Michael: only Tiemac Super Admin may mark documents / starters public.
  return { canManage: write, canPublish: superAdmin };
}

function mapError(err, res) {
  if (err.statusCode === 409 || err.code === 'CONFLICT') {
    return res.status(409).json({ status: false, code: err.code || 'CONFLICT', message: err.message });
  }
  if (err.code === 'NOT_FOUND') {
    return res.status(404).json({ status: false, message: err.message });
  }
  if (err instanceof StarterDocumentDomainError) {
    return res.status(400).json({ status: false, code: err.code, message: err.message });
  }
  return res.status(500).json({ status: false, message: err.message || 'Request failed' });
}

async function resolveOwnerTenantId(templateId) {
  const doc = await IndustryUseCaseTemplate.findOne({ templateId: String(templateId).trim() })
    .select('sourceCompanyId templateId')
    .lean();
  if (!doc) throw new StarterDocumentDomainError('NOT_FOUND', 'Starter use case not found');
  return String(doc.sourceCompanyId || '');
}

router.get('/', async (req, res) => {
  try {
    const templateId = req.params.templateId;
    const attachments = await repository.listAttachmentsByTemplateId(templateId);
    const documents = await Promise.all(
      attachments.map(async (a) => {
        const revisions = await repository.listRevisionsByAttachmentId(a.id);
        return attachmentToAdminDto(a, revisions);
      })
    );
    res.json({ status: true, documents, templateId, capabilities: listCapabilities(req) });
  } catch (err) {
    mapError(err, res);
  }
});

router.post('/', requireWriteAdmin, async (req, res) => {
  try {
    const templateId = req.params.templateId;
    const ownerTenantId = await resolveOwnerTenantId(templateId);
    const body = req.body || {};
    const attachment = await repository.createAttachment({
      templateId,
      ownerTenantId,
      title: body.title,
      description: body.description,
      category: body.category,
      sortOrder: body.sortOrder,
      visibility: body.visibility,
      createdBySubject: req.auth?.email || '',
    });
    await writeAudit({
      tenantId: ownerTenantId,
      actorEmail: req.auth?.email,
      actorUserId: req.auth?.userId,
      actorRole: req.auth?.roles?.[0],
      actionType: 'starter_document_attachment_create',
      targetEntityType: 'starter_document_attachment',
      targetEntityId: attachment.id,
      summary: `Created starter document metadata for ${templateId}`,
      details: { templateId, attachmentId: attachment.id },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.status(201).json({ status: true, ...attachmentToAdminDto(attachment, []) });
  } catch (err) {
    mapError(err, res);
  }
});

router.patch('/:attachmentId', requireWriteAdmin, async (req, res) => {
  try {
    const { templateId, attachmentId } = req.params;
    await repository.getAttachmentForTemplate(attachmentId, templateId);
    const body = req.body || {};
    const attachment = await repository.updateAttachmentMetadata({
      attachmentId,
      expectedUpdatedAt: body.expectedUpdatedAt,
      patch: body,
    });
    const revisions = await repository.listRevisionsByAttachmentId(attachmentId);
    res.json({ status: true, ...attachmentToAdminDto(attachment, revisions) });
  } catch (err) {
    mapError(err, res);
  }
});

function requireSuperAdmin(req, res, next) {
  if (!(req.auth?.roles || []).includes(PLATFORM_ROLES.SUPER_ADMIN)) {
    return res.status(403).json({ status: false, message: 'Tiemac Super Administrator access required' });
  }
  return next();
}

router.patch('/:attachmentId/publication', requireSuperAdmin, async (req, res) => {
  try {
    const { templateId, attachmentId } = req.params;
    const current = await repository.getAttachmentForTemplate(attachmentId, templateId);
    const target = req.body?.target;
    assertDocumentPublicationTransition(current.publication, target);
    const attachment = await repository.updateAttachmentMetadata({
      attachmentId,
      expectedUpdatedAt: req.body?.expectedUpdatedAt,
      patch: { publication: target },
    });
    const revisions = await repository.listRevisionsByAttachmentId(attachmentId);
    res.json({ status: true, ...attachmentToAdminDto(attachment, revisions) });
  } catch (err) {
    mapError(err, res);
  }
});

const rawUpload = express.raw({ type: () => true, limit: '52mb' });

router.post('/:attachmentId/revisions', requireWriteAdmin, rawUpload, async (req, res) => {
  try {
    const { templateId, attachmentId } = req.params;
    const filename = decodeURIComponent(String(req.get('x-taaib-original-filename') || 'upload.bin'));
    const declaredBytes = Number(req.get('x-taaib-declared-bytes'));
    const declaredMime = String(req.get('x-taaib-declared-mime') || req.get('content-type') || '').trim();
    const contentLength = Number(req.get('content-length'));
    const storage = await openDocumentStorage();
    const receipt = await uploadRevisionStream({
      templateId,
      attachmentId,
      declaration: { filename, byteLength: declaredBytes, claimedMime: declaredMime },
      bodyBuffer: req.body,
      contentLength,
      createdBySubject: req.auth?.email || '',
      storage,
    });
    res.status(201).json({ status: true, ...receipt });
  } catch (err) {
    mapError(err, res);
  }
});

router.post('/:attachmentId/revisions/:revisionId/activate', requireWriteAdmin, async (req, res) => {
  try {
    const { templateId, attachmentId, revisionId } = req.params;
    const attachmentBefore = await repository.getAttachmentForTemplate(attachmentId, templateId);
    const result = await repository.activateRevision({
      attachmentId,
      revisionId,
      expectedAttachmentUpdatedAt: req.body?.expectedUpdatedAt || attachmentBefore.updatedAt,
    });
    const revisions = await repository.listRevisionsByAttachmentId(attachmentId);
    res.json({
      status: true,
      ...attachmentToAdminDto(result.attachment, revisions),
    });
  } catch (err) {
    mapError(err, res);
  }
});

async function streamAdminPreview(req, res) {
  try {
    const { templateId, attachmentId, revisionId } = req.params;
    await repository.getAttachmentForTemplate(attachmentId, templateId);
    const rev = await repository.getRevisionById(revisionId);
    if (rev.attachmentId !== attachmentId || rev.previewStatus !== 'ready' || !rev.previewStorageKey) {
      return res.status(404).json({ status: false, message: 'Preview not available' });
    }
    if (req.method === 'HEAD') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).end();
    }
    const storage = await openDocumentStorage();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'no-store');
    for await (const chunk of storage.streamApprovedPreview(rev.previewStorageKey)) {
      res.write(chunk);
    }
    res.end();
  } catch (err) {
    mapError(err, res);
  }
}

router.get('/:attachmentId/revisions/:revisionId/preview', streamAdminPreview);
router.head('/:attachmentId/revisions/:revisionId/preview', streamAdminPreview);

module.exports = router;
