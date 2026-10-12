const mongoose = require('mongoose');

const starterUseCaseDocumentProcessingJobSchema = new mongoose.Schema(
  {
    jobId: { type: String, required: true, unique: true, index: true },
    revisionId: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: ['pending', 'claimed', 'ready', 'failed'],
      default: 'pending',
      index: true,
    },
    leaseOwner: { type: String, default: null },
    leaseExpiresAt: { type: Date, default: null },
    lastError: { type: String, default: '' },
    attemptCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model(
  'StarterUseCaseDocumentProcessingJob',
  starterUseCaseDocumentProcessingJobSchema,
  'starter_use_case_document_processing_jobs'
);
