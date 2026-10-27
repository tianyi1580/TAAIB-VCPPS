const { StarterDocumentDomainError } = require('./starterDocumentErrors');
const { assertSafePublicId } = require('./starterDocumentIdentifiers');

const CASE_EDGES = [
  ['draft', 'published'],
  ['published', 'draft'],
  ['published', 'archived'],
  ['draft', 'archived'],
  ['archived', 'draft'],
];

const DOC_EDGES = CASE_EDGES;

function assertCasePublicationTransition(from, to) {
  if (from === to) return;
  if (!CASE_EDGES.some(([a, b]) => a === from && b === to)) {
    throw new StarterDocumentDomainError('INVALID_TRANSITION', `Invalid use case publication transition: ${from} -> ${to}`);
  }
}

function assertDocumentPublicationTransition(from, to) {
  if (from === to) return;
  if (!DOC_EDGES.some(([a, b]) => a === from && b === to)) {
    throw new StarterDocumentDomainError('INVALID_TRANSITION', `Invalid document publication transition: ${from} -> ${to}`);
  }
}

function assertRevisionOwnership(revision, attachment) {
  if (revision.attachmentId !== attachment.id) {
    throw new StarterDocumentDomainError('BOUNDARY_MISMATCH', 'Revision does not belong to attachment');
  }
}

function assertMatchesParent(document, useCase) {
  if (document.useCaseId !== useCase.id || document.ownerTenantId !== useCase.ownerTenantId) {
    throw new StarterDocumentDomainError('BOUNDARY_MISMATCH', 'Attachment is not owned by the requested use case');
  }
}

function assessPublicUseCase(useCase) {
  return useCase.publication === 'published'
    ? { allowed: true }
    : { allowed: false, reason: 'PARENT_NOT_PUBLISHED' };
}

function assessPublicDocument(ctx) {
  const { useCase, document, revision } = ctx;
  if (document.useCaseId !== useCase.id) return { allowed: false, reason: 'PARENT_DOCUMENT_MISMATCH' };
  if (document.ownerTenantId !== useCase.ownerTenantId) return { allowed: false, reason: 'TENANT_MISMATCH' };
  if (useCase.publication !== 'published') return { allowed: false, reason: 'PARENT_NOT_PUBLISHED' };
  if (document.publication !== 'published') return { allowed: false, reason: 'DOCUMENT_NOT_PUBLISHED' };
  if (document.visibility !== 'public') return { allowed: false, reason: 'DOCUMENT_NOT_PUBLIC' };
  if (!document.activeRevisionId || !revision) return { allowed: false, reason: 'NO_ACTIVE_REVISION' };
  if (revision.attachmentId !== document.id || revision.id !== document.activeRevisionId) {
    return { allowed: false, reason: 'REVISION_NOT_OWNED_BY_DOCUMENT' };
  }
  if (revision.status !== 'active') return { allowed: false, reason: 'REVISION_NOT_ACTIVE' };
  if (revision.scanStatus !== 'clean') return { allowed: false, reason: 'REVISION_NOT_SCANNED_CLEAN' };
  if (revision.previewStatus !== 'ready') return { allowed: false, reason: 'PREVIEW_NOT_READY' };
  if (revision.previewMime !== 'application/pdf') return { allowed: false, reason: 'PREVIEW_NOT_PDF' };
  if (!revision.previewStorageKey) return { allowed: false, reason: 'PREVIEW_NOT_PRESENT' };
  return { allowed: true };
}

function buildPublicPreviewPath(useCaseId, documentId) {
  assertSafePublicId(useCaseId);
  assertSafePublicId(documentId);
  return `/api/public/starter-use-cases/${useCaseId}/documents/${documentId}/preview`;
}

function toPublicDocument(ctx) {
  const decision = assessPublicDocument(ctx);
  if (!decision.allowed) {
    throw new StarterDocumentDomainError('NOT_PUBLIC', `Document not public: ${decision.reason}`);
  }
  const { document, useCase } = ctx;
  return {
    id: document.id,
    useCaseId: useCase.id,
    title: document.title,
    description: document.description,
    category: document.category,
    sortOrder: document.sortOrder,
    mime: 'application/pdf',
    previewUrl: buildPublicPreviewPath(useCase.id, document.id),
  };
}

function planRevisionActivation(document, candidate, previous, now) {
  assertRevisionOwnership(candidate, document);
  if (
    candidate.status !== 'staged'
    || candidate.scanStatus !== 'clean'
    || candidate.previewStatus !== 'ready'
    || candidate.previewMime !== 'application/pdf'
    || !candidate.previewStorageKey
  ) {
    throw new StarterDocumentDomainError('REVISION_NOT_READY', 'Staged revision must be scanned clean and have a complete PDF preview');
  }
  if (previous) {
    assertRevisionOwnership(previous, document);
    if (previous.id !== document.activeRevisionId || previous.status !== 'active') {
      throw new StarterDocumentDomainError('ACTIVE_REVISION_CONFLICT', 'Previous revision does not match the active attachment');
    }
    if (candidate.ordinal <= previous.ordinal) {
      throw new StarterDocumentDomainError('VERSION_ORDER', 'Candidate revision must increase the version number');
    }
  } else if (document.activeRevisionId !== null) {
    throw new StarterDocumentDomainError('ACTIVE_REVISION_CONFLICT', 'Active revision is missing');
  }
  return {
    attachment: { ...document, activeRevisionId: candidate.id, updatedAt: now },
    candidate: { ...candidate, status: 'active' },
    previous: previous ? { ...previous, status: 'retired' } : null,
  };
}

module.exports = {
  assertCasePublicationTransition,
  assertDocumentPublicationTransition,
  assertMatchesParent,
  assertRevisionOwnership,
  assessPublicUseCase,
  assessPublicDocument,
  buildPublicPreviewPath,
  toPublicDocument,
  planRevisionActivation,
};
