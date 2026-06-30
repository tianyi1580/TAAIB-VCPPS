const mongoose = require('mongoose');

const paymentPlanMappingSchema = new mongoose.Schema(
  {
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan', required: true, index: true },
    planCode: { type: String, required: true },
    planName: { type: String, required: true },
    providerType: { type: String, required: true, default: 'stripe' },
    stripeProductId: { type: String },
    stripePriceId: { type: String },
    billingType: { type: String },
    displayPrice: { type: Number },
    currency: { type: String, default: 'USD' },
    isActiveMapping: { type: Boolean, default: true },
    requiresManualQuote: { type: Boolean, default: false },
    requiresManualApproval: { type: Boolean, default: true },
    lastUpdatedBy: { type: String },
  },
  { timestamps: true }
);

paymentPlanMappingSchema.index({ planId: 1, providerType: 1 }, { unique: true });

module.exports = mongoose.model('PaymentPlanMapping', paymentPlanMappingSchema, 'payment_plan_mappings');
