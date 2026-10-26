const mongoose = require('mongoose');

const VISIBILITY = ['public', 'platform-authorized', 'admin-only'];
const PUBLICATION = ['draft', 'published', 'archived'];

const starterUseCaseDocumentAttachmentSchema = new mongoose.Schema(
  {
    attachmentId: { type: String, required: true, unique: true, index: true },
    templateId: { type: String, required: true, index: true },
    ownerTenantId: { type: String, required: true, index: true },
    title: { type: String, required: true, maxlength: 240 },
    description: { type: String, default: '', maxlength: 4000 },
    category: { type: String, default: 'general', maxlength: 120 },
    sortOrder: { type: Number, default: 0 },
    visibility: { type: String, enum: VISIBILITY, default: 'admin-only' },
    publication: { type: String, enum: PUBLICATION, default: 'draft', index: true },
    activeRevisionId: { type: String, default: null },
    createdBySubject: { type: String, default: '' },
  },
  { timestamps: true }
);

starterUseCaseDocumentAttachmentSchema.index({ templateId: 1, sortOrder: 1, title: 1 });

module.exports = mongoose.model(
  'StarterUseCaseDocumentAttachment',
  starterUseCaseDocumentAttachmentSchema,
  'starter_use_case_document_attachments'
);
module.exports.VISIBILITY = VISIBILITY;
module.exports.PUBLICATION = PUBLICATION;
