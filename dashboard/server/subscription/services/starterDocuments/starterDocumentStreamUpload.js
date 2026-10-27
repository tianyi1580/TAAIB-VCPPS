const { validateUploadDeclaration } = require('./starterDocumentUploadValidation');
const { newManagedStorageKey } = require('./starterDocumentStorage');
const { StarterDocumentDomainError } = require('./starterDocumentErrors');
const repository = require('./starterDocumentRepository');

async function uploadRevisionStream({
  templateId,
  attachmentId,
  declaration,
  bodyBuffer,
  contentLength,
  createdBySubject,
  storage,
}) {
  const decl = validateUploadDeclaration(declaration);
  if (!Number.isSafeInteger(contentLength) || contentLength !== decl.sizeBytes) {
    throw new StarterDocumentDomainError('CONTENT_LENGTH_MISMATCH', 'Content-Length must match declared bytes');
  }
  if (!Buffer.isBuffer(bodyBuffer) || bodyBuffer.length !== decl.sizeBytes) {
    throw new StarterDocumentDomainError('INCOMPLETE_UPLOAD', 'Received byte count did not match declaration');
  }

  await repository.getAttachmentForTemplate(attachmentId, templateId);

  const originalStorageKey = newManagedStorageKey('originals');
  let preserved = false;
  let stageCommitAttempted = false;
  try {
    async function* oneShot() {
      yield bodyBuffer;
    }
    const measured = await storage.putStagedOriginal({
      generatedStorageKey: originalStorageKey,
      input: oneShot(),
      maxBytes: decl.sizeBytes,
    });
    if (measured.sizeBytes !== decl.sizeBytes) {
      throw new StarterDocumentDomainError('INCOMPLETE_UPLOAD', 'Received byte count did not match declaration');
    }
    stageCommitAttempted = true;
    let rev;
    try {
      rev = await repository.createRevision({
        attachmentId,
        originalName: decl.displayFilename,
        mime: decl.expectedMime,
        sizeBytes: measured.sizeBytes,
        sha256: measured.sha256,
        originalStorageKey,
        createdBySubject,
      });
    } catch (err) {
      throw new StarterDocumentDomainError(
        'UPLOAD_COMMIT_OUTCOME_UNKNOWN',
        'Upload metadata result uncertain; reconcile host transaction before storage cleanup'
      );
    }
    preserved = true;
    return {
      revisionId: rev.id,
      attachmentId: rev.attachmentId,
      sizeBytes: rev.sizeBytes,
      sha256: rev.sha256,
      processingState: 'pending',
    };
  } finally {
    if (!preserved && !stageCommitAttempted) {
      await storage.removeTemporaryObject(originalStorageKey).catch(() => undefined);
    }
  }
}

module.exports = { uploadRevisionStream };
