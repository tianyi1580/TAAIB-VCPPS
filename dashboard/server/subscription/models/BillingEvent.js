const mongoose = require('mongoose');

const billingEventSchema = new mongoose.Schema(
  {
    providerType: { type: String, required: true, default: 'stripe' },
    externalEventId: { type: String, required: true, unique: true },
    eventType: { type: String, required: true },
    eventStatus: {
      type: String,
      enum: ['processed', 'ignored', 'failed', 'pending_review'],
      default: 'processed',
    },
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', index: true },
    tenantSubscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'TenantSubscription' },
    receivedAt: { type: Date, default: Date.now },
    processedAt: { type: Date },
    billingStateAfterEvent: { type: String },
    requiresAdminReview: { type: Boolean, default: false },
    eventSummary: { type: String },
    errorMessage: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('BillingEvent', billingEventSchema, 'billing_events');
