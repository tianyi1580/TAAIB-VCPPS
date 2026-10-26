function toIso(date) {
  if (!date) return null;
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

function attachmentToRecord(doc) {
  return {
    id: doc.attachmentId,
    useCaseId: doc.templateId,
    ownerTenantId: doc.ownerTenantId,
    title: doc.title,
    description: doc.description || '',
    category: doc.category || 'general',
    sortOrder: doc.sortOrder || 0,
    visibility: doc.visibility,
    publication: doc.publication,
    activeRevisionId: doc.activeRevisionId || null,
    createdAt: toIso(doc.createdAt),
    updatedAt: toIso(doc.updatedAt),
  };
}

function revisionToRecord(doc) {
  return {
    id: doc.revisionId,
    attachmentId: doc.attachmentId,
    ordinal: doc.ordinal,
    originalName: doc.originalName,
    mime: doc.mime,
    sizeBytes: doc.sizeBytes,
    sha256: doc.sha256,
    originalStorageKey: doc.originalStorageKey,
    previewStorageKey: doc.previewStorageKey || null,
    previewMime: doc.previewMime || null,
    scanStatus: doc.scanStatus,
    previewStatus: doc.previewStatus,
    status: doc.status,
    createdBySubject: doc.createdBySubject || '',
    createdAt: toIso(doc.createdAt),
  };
}

module.exports = {
  attachmentToRecord,
  revisionToRecord,
};
