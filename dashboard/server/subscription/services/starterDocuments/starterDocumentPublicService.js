const IndustryUseCaseTemplate = require('../../models/IndustryUseCaseTemplate');
const { StarterDocumentDomainError } = require('./starterDocumentErrors');
const {
  assessPublicUseCase,
  assessPublicDocument,
  toPublicDocument,
  assertCasePublicationTransition,
} = require('./starterDocumentDomain');
const {
  mapTemplateToUseCaseSnapshot,
  getUseCaseSnapshotByTemplateId,
} = require('./starterDocumentUseCasePort');
const repository = require('./starterDocumentRepository');
const { assertSafePublicId } = require('./starterDocumentIdentifiers');

function toPublicUseCaseSummary(useCase, documentCount) {
  return {
    templateId: useCase.id,
    title: useCase.title,
    description: useCase.description || '',
    publishedAt: useCase.publishedAt,
    documentCount,
  };
}

async function listPublishedUseCases() {
  const docs = await IndustryUseCaseTemplate.find({ starterPublication: 'published' })
    .sort({ sortOrder: 1, displayName: 1 })
    .lean();

  const out = [];
  for (const doc of docs) {
    const useCase = mapTemplateToUseCaseSnapshot(doc);
    if (!assessPublicUseCase(useCase).allowed) continue;
    const documents = await listPublicDocumentsForUseCase(useCase);
    out.push(toPublicUseCaseSummary(useCase, documents.length));
  }
  return out;
}

async function listPublicDocumentsForUseCase(useCase) {
  const attachments = await repository.listAttachmentsByTemplateId(useCase.id);
  const documents = [];
  for (const document of attachments) {
    if (!document.activeRevisionId) continue;
    let revision;
    try {
      revision = await repository.getRevisionById(document.activeRevisionId);
    } catch (_err) {
      continue;
    }
    const decision = assessPublicDocument({ useCase, document, revision });
    if (!decision.allowed) continue;
    documents.push(toPublicDocument({ useCase, document, revision }));
  }
  documents.sort((a, b) => (a.sortOrder - b.sortOrder) || String(a.title).localeCompare(String(b.title)));
  return documents;
}

async function getPublishedUseCaseDetail(templateId) {
  const id = assertSafePublicId(templateId);
  const useCase = await getUseCaseSnapshotByTemplateId(id);
  if (!assessPublicUseCase(useCase).allowed) {
    throw new StarterDocumentDomainError('NOT_FOUND', 'Starter use case not found');
  }
  const documents = await listPublicDocumentsForUseCase(useCase);
  return {
    ...toPublicUseCaseSummary(useCase, documents.length),
    documents,
  };
}

async function resolvePublicPreview(templateId, documentId) {
  const useCaseId = assertSafePublicId(templateId);
  const attachmentId = assertSafePublicId(documentId);
  const useCase = await getUseCaseSnapshotByTemplateId(useCaseId);
  if (!assessPublicUseCase(useCase).allowed) {
    throw new StarterDocumentDomainError('NOT_FOUND', 'Document not found');
  }
  const document = await repository.getAttachmentForTemplate(attachmentId, useCaseId);
  if (!document.activeRevisionId) {
    throw new StarterDocumentDomainError('NOT_FOUND', 'Document not found');
  }
  const revision = await repository.getRevisionById(document.activeRevisionId);
  const decision = assessPublicDocument({ useCase, document, revision });
  if (!decision.allowed) {
    throw new StarterDocumentDomainError('NOT_FOUND', 'Document not found');
  }
  return { useCase, document, revision };
}

async function setUseCasePublication({ templateId, target, actorEmail }) {
  const id = assertSafePublicId(templateId);

  const current = await IndustryUseCaseTemplate.findOne({ templateId: id }).lean();
  if (!current) {
    throw new StarterDocumentDomainError('NOT_FOUND', 'Starter use case not found');
  }
  const from = current.starterPublication || 'draft';
  assertCasePublicationTransition(from, target);

  const patch = {
    starterPublication: target,
    starterPublishedAt: target === 'published' ? new Date() : null,
  };
  if (actorEmail) {
    patch.markedBy = actorEmail;
  }

  const updated = await IndustryUseCaseTemplate.findOneAndUpdate(
    { templateId: id },
    { $set: patch },
    { new: true }
  ).lean();

  return mapTemplateToUseCaseSnapshot(updated);
}

module.exports = {
  listPublishedUseCases,
  getPublishedUseCaseDetail,
  resolvePublicPreview,
  setUseCasePublication,
  toPublicUseCaseSummary,
};
