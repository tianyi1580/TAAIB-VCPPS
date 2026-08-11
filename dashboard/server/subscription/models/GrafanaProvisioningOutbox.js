const mongoose = require('mongoose');

/**
 * Durable first-vCPPS -> Grafana provisioning events (transactional outbox pattern).
 * Phase 1: enqueue only. Phase 2+ worker consumes these records.
 */
const grafanaProvisioningOutboxSchema = new mongoose.Schema(
  {
    eventType: { type: String, required: true, default: 'vcpps.created.v1', index: true },
    eventId: { type: String, required: true, unique: true },
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    companyId: { type: String, required: true, index: true },
    vcppsId: { type: String, required: true, index: true },
    createdByUserId: { type: String },
    isFirstActiveForTenant: { type: Boolean, required: true, default: true },
    grafanaProvisioningRequired: { type: Boolean, required: true, default: true },
    subscriptionLevel: { type: String },
    status: {
      type: String,
      enum: ['pending', 'processing', 'processed', 'failed', 'skipped'],
      default: 'pending',
      index: true,
    },
    attempts: { type: Number, default: 0 },
    lastError: { type: String },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, collection: 'grafana_provisioning_outbox' }
);

grafanaProvisioningOutboxSchema.index({ status: 1, createdAt: 1 });
grafanaProvisioningOutboxSchema.index(
  { tenantId: 1, eventType: 1, isFirstActiveForTenant: 1 },
  {
    unique: true,
    partialFilterExpression: {
      isFirstActiveForTenant: true,
      status: { $in: ['pending', 'processing', 'processed'] },
    },
  }
);
grafanaProvisioningOutboxSchema.index(
  { tenantId: 1, eventType: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ['pending', 'processing'] },
    },
  }
);

module.exports = mongoose.model('GrafanaProvisioningOutbox', grafanaProvisioningOutboxSchema);
