const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', index: true },
    actorEmail: { type: String, required: true },
    actorUserId: { type: String },
    actorRole: { type: String },
    actionType: { type: String, required: true },
    targetEntityType: { type: String },
    targetEntityId: { type: String },
    eventOutcome: { type: String, enum: ['success', 'failure', 'pending'], default: 'success' },
    ipAddress: { type: String },
    userAgent: { type: String },
    summary: { type: String },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
    eventTimestamp: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

auditLogSchema.index({ eventTimestamp: -1 });

module.exports = mongoose.model('SubscriptionAuditLog', auditLogSchema, 'subscription_audit_logs');
