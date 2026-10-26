const IndustryUseCaseTemplate = require('../../models/IndustryUseCaseTemplate');
const { StarterDocumentDomainError } = require('./starterDocumentErrors');

function toIso(date) {
  if (!date) return null;
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

function mapTemplateToUseCaseSnapshot(doc) {
  if (!doc) {
    throw new StarterDocumentDomainError('NOT_FOUND', 'Starter use case not found');
  }
  const publication = doc.starterPublication || 'draft';
  return {
    id: doc.templateId,
    ownerTenantId: String(doc.sourceCompanyId || ''),
    slug: doc.templateId,
    title: doc.displayName || doc.templateId,
    industry: '',
    description: doc.summary || '',
    publication,
    updatedAt: toIso(doc.updatedAt) || new Date().toISOString(),
    publishedAt: publication === 'published' ? toIso(doc.starterPublishedAt) || toIso(doc.updatedAt) : null,
  };
}

async function getUseCaseSnapshotByTemplateId(templateId) {
  const doc = await IndustryUseCaseTemplate.findOne({ templateId: String(templateId).trim() }).lean();
  if (!doc) {
    throw new StarterDocumentDomainError('NOT_FOUND', 'Starter use case not found');
  }
  return mapTemplateToUseCaseSnapshot(doc);
}

async function assertTemplateExists(templateId) {
  const count = await IndustryUseCaseTemplate.countDocuments({ templateId: String(templateId).trim() });
  if (!count) {
    throw new StarterDocumentDomainError('NOT_FOUND', 'Starter use case not found');
  }
}

module.exports = {
  mapTemplateToUseCaseSnapshot,
  getUseCaseSnapshotByTemplateId,
  assertTemplateExists,
};
