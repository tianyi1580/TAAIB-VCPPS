const mongoose = require('mongoose');

const tenantDocumentSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    documentType: {
      type: String,
      enum: ['business_verification', 'tax_document', 'contract', 'pilot_agreement', 'deployment_document', 'support_document', 'other'],
      required: true,
    },
    documentName: { type: String, required: true },
    storageReference: { type: String },
    uploadedBy: { type: String },
    reviewStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'archived'],
      default: 'pending',
    },
    reviewedBy: { type: String },
    reviewedAt: { type: Date },
    visibility: {
      type: String,
      enum: ['platform_only', 'tenant_visible', 'restricted'],
      default: 'platform_only',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TenantDocument', tenantDocumentSchema, 'tenant_documents');
