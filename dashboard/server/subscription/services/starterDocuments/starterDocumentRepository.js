const { randomUUID } = require('crypto');
const mongoose = require('mongoose');
const StarterUseCaseDocumentAttachment = require('../../models/StarterUseCaseDocumentAttachment');
const StarterUseCaseDocumentRevision = require('../../models/StarterUseCaseDocumentRevision');
const StarterUseCaseDocumentProcessingJob = require('../../models/StarterUseCaseDocumentProcessingJob');
const { StarterDocumentDomainError } = require('./starterDocumentErrors');
const { assertMatchesParent, planRevisionActivation } = require('./starterDocumentDomain');
const { attachmentToRecord, revisionToRecord } = require('./starterDocumentMappers');
const { assertTemplateExists, getUseCaseSnapshotByTemplateId } = require('./starterDocumentUseCasePort');

function httpConflict(message) {
  const err = new StarterDocumentDomainError('CONFLICT', message);
  err.statusCode = 409;
  return err;
}

async function createAttachment({
  templateId,
  ownerTenantId,
  title,
  description,
  category,
  sortOrder,
  visibility,
  createdBySubject,
}) {
  await assertTemplateExists(templateId);
  const attachmentId = randomUUID();
  const doc = await StarterUseCaseDocumentAttachment.create({
    attachmentId,
    templateId: String(templateId).trim(),
    ownerTenantId: String(ownerTenantId),
    title: String(title).trim(),
    description: description || '',
    category: category || 'general',
    sortOrder: Number(sortOrder) || 0,
    visibility: visibility || 'admin-only',
    publication: 'draft',
    createdBySubject: createdBySubject || '',
  });
  return attachmentToRecord(doc.toObject());
}

async function listAttachmentsByTemplateId(templateId) {
  const docs = await StarterUseCaseDocumentAttachment.find({ templateId: String(templateId).trim() })
    .sort({ sortOrder: 1, title: 1 })
    .lean();
  return docs.map(attachmentToRecord);
}

async function getAttachmentById(attachmentId) {
  const doc = await StarterUseCaseDocumentAttachment.findOne({ attachmentId }).lean();
  if (!doc) throw new StarterDocumentDomainError('NOT_FOUND', 'Attachment not found');
  return attachmentToRecord(doc);
}

async function updateAttachmentMetadata({
  attachmentId,
  expectedUpdatedAt,
  patch,
}) {
  const expected = new Date(expectedUpdatedAt);
  const update = {};
  if (patch.title != null) update.title = String(patch.title).trim();
  if (patch.description != null) update.description = String(patch.description);
  if (patch.category != null) update.category = String(patch.category);
  if (patch.sortOrder != null) update.sortOrder = Number(patch.sortOrder);
  if (patch.visibility != null) update.visibility = patch.visibility;
  if (patch.publication != null) update.publication = patch.publication;

  const doc = await StarterUseCaseDocumentAttachment.findOneAndUpdate(
    { attachmentId, updatedAt: expected },
    { $set: update },
    { new: true }
  ).lean();
  if (!doc) throw httpConflict('Attachment was updated by another session');
  return attachmentToRecord(doc);
}

async function getNextRevisionOrdinal(attachmentId) {
  const last = await StarterUseCaseDocumentRevision.findOne({ attachmentId })
    .sort({ ordinal: -1 })
    .select('ordinal')
    .lean();
  return (last?.ordinal || 0) + 1;
}

async function createRevision({
  attachmentId,
  originalName,
  mime,
  sizeBytes,
  sha256,
  originalStorageKey,
  createdBySubject,
}) {
  const attachment = await getAttachmentById(attachmentId);
  const ordinal = await getNextRevisionOrdinal(attachmentId);
  const revisionId = randomUUID();
  const doc = await StarterUseCaseDocumentRevision.create({
    revisionId,
    attachmentId,
    ordinal,
    originalName,
    mime,
    sizeBytes,
    sha256,
    originalStorageKey,
    status: 'staged',
    createdBySubject: createdBySubject || '',
  });
  await StarterUseCaseDocumentProcessingJob.create({
    jobId: randomUUID(),
    revisionId,
    status: 'pending',
  });
  return revisionToRecord(doc.toObject());
}

async function getRevisionById(revisionId) {
  const doc = await StarterUseCaseDocumentRevision.findOne({ revisionId }).lean();
  if (!doc) throw new StarterDocumentDomainError('NOT_FOUND', 'Revision not found');
  return revisionToRecord(doc);
}

async function updateRevisionProcessingState(revisionId, patch) {
  const doc = await StarterUseCaseDocumentRevision.findOneAndUpdate(
    { revisionId },
    { $set: patch },
    { new: true }
  ).lean();
  if (!doc) throw new StarterDocumentDomainError('NOT_FOUND', 'Revision not found');
  return revisionToRecord(doc);
}

async function activateRevision({ attachmentId, revisionId, expectedAttachmentUpdatedAt }) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const attachmentDoc = await StarterUseCaseDocumentAttachment.findOne({ attachmentId }).session(session);
      if (!attachmentDoc) throw new StarterDocumentDomainError('NOT_FOUND', 'Attachment not found');
      const expected = new Date(expectedAttachmentUpdatedAt);
      if (attachmentDoc.updatedAt.getTime() !== expected.getTime()) {
        throw httpConflict('Attachment was updated by another session');
      }

      const candidateDoc = await StarterUseCaseDocumentRevision.findOne({ revisionId, attachmentId }).session(session);
      if (!candidateDoc) throw new StarterDocumentDomainError('NOT_FOUND', 'Revision not found');

      let previousDoc = null;
      if (attachmentDoc.activeRevisionId) {
        previousDoc = await StarterUseCaseDocumentRevision.findOne({
          revisionId: attachmentDoc.activeRevisionId,
        }).session(session);
      }

      const useCase = await getUseCaseSnapshotByTemplateId(attachmentDoc.templateId);
      const attachmentRecord = attachmentToRecord(attachmentDoc.toObject());
      assertMatchesParent(attachmentRecord, useCase);

      const planned = planRevisionActivation(
        attachmentRecord,
        revisionToRecord(candidateDoc.toObject()),
        previousDoc ? revisionToRecord(previousDoc.toObject()) : null,
        new Date().toISOString()
      );

      candidateDoc.status = planned.candidate.status;
      await candidateDoc.save({ session });
      if (previousDoc && planned.previous) {
        previousDoc.status = planned.previous.status;
        await previousDoc.save({ session });
      }
      attachmentDoc.activeRevisionId = planned.attachment.activeRevisionId;
      attachmentDoc.markModified('activeRevisionId');
      await attachmentDoc.save({ session });

      result = {
        attachment: attachmentToRecord(attachmentDoc.toObject()),
        candidate: revisionToRecord(candidateDoc.toObject()),
        previous: previousDoc ? revisionToRecord(previousDoc.toObject()) : null,
      };
    });
    return result;
  } finally {
    session.endSession();
  }
}

module.exports = {
  createAttachment,
  listAttachmentsByTemplateId,
  getAttachmentById,
  updateAttachmentMetadata,
  createRevision,
  getRevisionById,
  updateRevisionProcessingState,
  activateRevision,
};
