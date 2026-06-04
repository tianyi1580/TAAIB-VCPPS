const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema(
  {
    actorEmail: { type: String, required: true },
    actorRole: { type: String },
    action: { type: String, required: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String },
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant' },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

auditLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model('SubscriptionAuditLog', auditLogSchema, 'subscription_audit_logs');
