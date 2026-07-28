const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const TenantDocument = require('../models/TenantDocument');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const { writeAudit } = require('./auditService');

const UPLOAD_DIR = path.join(__dirname, '../../../uploads/tenant-documents');

function ensureUploadDir() {
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
}

async function listDocuments(tenantId, { visibility } = {}) {
  const query = { tenantId };
  if (visibility) query.visibility = visibility;
  return TenantDocument.find(query).sort({ createdAt: -1 });
}

async function createDocument({
  tenantId,
  documentType,
  documentName,
  uploadedBy,
  file,
  visibility = 'platform_only',
}) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');

  ensureUploadDir();
  let storageReference = null;
  if (file) {
    const safeName = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}_${file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const dest = path.join(UPLOAD_DIR, safeName);
    fs.writeFileSync(dest, file.buffer);
    storageReference = `tenant-documents/${safeName}`;
  }

  const doc = await TenantDocument.create({
    tenantId,
    documentType: documentType || 'support_document',
    documentName: documentName || file?.originalname || 'Untitled',
    storageReference,
    uploadedBy,
    reviewStatus: 'pending',
    visibility,
  });

  await writeAudit({
    tenantId,
    actorEmail: uploadedBy,
    actionType: 'tenant_document.uploaded',
    targetEntityType: 'tenant_document',
    targetEntityId: String(doc._id),
    summary: `Uploaded document ${doc.documentName} (${doc.documentType})`,
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, 'tenant_document.uploaded');
  } catch (err) {
    console.warn('[tenantDocumentService] BaSyx sync after upload failed:', err.message);
  }

  return doc;
}

async function reviewDocument(documentId, { reviewStatus, reviewedBy, notes }) {
  const doc = await TenantDocument.findById(documentId);
  if (!doc) throw new Error('Document not found');
  if (!['approved', 'rejected', 'archived', 'pending'].includes(reviewStatus)) {
    throw new Error('Invalid reviewStatus');
  }
  doc.reviewStatus = reviewStatus;
  doc.reviewedBy = reviewedBy;
  doc.reviewedAt = new Date();
  await doc.save();

  await writeAudit({
    tenantId: doc.tenantId,
    actorEmail: reviewedBy,
    actionType: 'tenant_document.reviewed',
    targetEntityType: 'tenant_document',
    targetEntityId: String(doc._id),
    summary: `Document ${doc.documentName} marked ${reviewStatus}`,
    details: { notes },
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(doc.tenantId, 'tenant_document.reviewed');
  } catch (err) {
    console.warn('[tenantDocumentService] BaSyx sync after review failed:', err.message);
  }

  return doc;
}

async function listPendingDocuments(limit = 50) {
  return TenantDocument.find({ reviewStatus: 'pending' })
    .populate('tenantId', 'displayName legalName lifecycleStatus')
    .sort({ createdAt: -1 })
    .limit(limit);
}

module.exports = {
  listDocuments,
  createDocument,
  reviewDocument,
  listPendingDocuments,
  UPLOAD_DIR,
};
