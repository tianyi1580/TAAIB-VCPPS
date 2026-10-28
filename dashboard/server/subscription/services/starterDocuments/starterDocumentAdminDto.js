function revisionToAdminDto(rev) {
  const readyForActivation =
    rev.status === 'staged' && rev.scanStatus === 'clean' && rev.previewStatus === 'ready';
  return {
    id: rev.id,
    attachmentId: rev.attachmentId,
    ordinal: rev.ordinal,
    originalName: rev.originalName,
    mime: rev.mime,
    sizeBytes: rev.sizeBytes,
    scanStatus: rev.scanStatus,
    previewStatus: rev.previewStatus,
    status: rev.status,
    createdAt: rev.createdAt,
    readyForActivation,
  };
}

function attachmentToAdminDto(attachment, revisions = []) {
  const active = attachment.activeRevisionId
    ? revisions.find((r) => r.id === attachment.activeRevisionId)
    : null;
  return {
    id: attachment.id,
    useCaseId: attachment.useCaseId,
    title: attachment.title,
    description: attachment.description,
    category: attachment.category,
    sortOrder: attachment.sortOrder,
    visibility: attachment.visibility,
    publication: attachment.publication,
    activeRevisionId: attachment.activeRevisionId,
    updatedAt: attachment.updatedAt,
    createdAt: attachment.createdAt,
    revisions: revisions.map(revisionToAdminDto),
    capabilities: {
      canUploadRevision: true,
      canActivate: Boolean(revisions.some((r) => r.status === 'staged' && r.previewStatus === 'ready')),
      activeRevisionReady: Boolean(active && active.previewStatus === 'ready'),
    },
  };
}

module.exports = {
  attachmentToAdminDto,
  revisionToAdminDto,
};
