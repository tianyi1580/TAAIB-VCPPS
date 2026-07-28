const mongoose = require('mongoose');

const tenantAccessRequestSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    requestedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenantUser', required: true, index: true },
    requestedByEmail: { type: String, required: true, index: true },
    currentRole: { type: String, required: true },
    requestedRole: { type: String, required: true },
    requestReason: { type: String, required: true },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'cancelled'],
      default: 'pending',
      index: true,
    },
    reviewedBy: { type: String },
    reviewedAt: { type: Date },
    reviewNotes: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TenantAccessRequest', tenantAccessRequestSchema, 'tenant_access_requests');
