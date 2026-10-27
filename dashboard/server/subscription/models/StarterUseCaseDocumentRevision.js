const mongoose = require('mongoose');

const MIMES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

const starterUseCaseDocumentRevisionSchema = new mongoose.Schema(
  {
    revisionId: { type: String, required: true, unique: true, index: true },
    attachmentId: { type: String, required: true, index: true },
    ordinal: { type: Number, required: true },
    originalName: { type: String, required: true, maxlength: 255 },
    mime: { type: String, enum: MIMES, required: true },
    sizeBytes: { type: Number, required: true },
    sha256: { type: String, required: true },
    originalStorageKey: { type: String, required: true },
    previewStorageKey: { type: String, default: null },
    previewMime: { type: String, default: null },
    scanStatus: {
      type: String,
      enum: ['pending', 'clean', 'infected', 'error'],
      default: 'pending',
    },
    previewStatus: {
      type: String,
      enum: ['pending', 'processing', 'ready', 'failed'],
      default: 'pending',
    },
    status: {
      type: String,
      enum: ['staged', 'active', 'retired'],
      default: 'staged',
      index: true,
    },
    createdBySubject: { type: String, default: '' },
  },
  { timestamps: true }
);

starterUseCaseDocumentRevisionSchema.index({ attachmentId: 1, ordinal: 1 }, { unique: true });

module.exports = mongoose.model(
  'StarterUseCaseDocumentRevision',
  starterUseCaseDocumentRevisionSchema,
  'starter_use_case_document_revisions'
);
module.exports.MIMES = MIMES;
