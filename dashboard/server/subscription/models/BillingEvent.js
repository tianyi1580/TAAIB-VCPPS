const mongoose = require('mongoose');

const billingEventSchema = new mongoose.Schema(
  {
    providerType: { type: String, required: true },
    externalEventId: { type: String, required: true, unique: true },
    eventType: { type: String, required: true },
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant' },
    payloadSummary: { type: mongoose.Schema.Types.Mixed, default: {} },
    processedAt: { type: Date, default: Date.now },
    status: { type: String, enum: ['processed', 'ignored', 'failed'], default: 'processed' },
    errorMessage: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('BillingEvent', billingEventSchema, 'billing_events');
