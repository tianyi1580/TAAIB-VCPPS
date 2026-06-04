const mongoose = require('mongoose');

const paymentPlanMappingSchema = new mongoose.Schema(
  {
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan', required: true, index: true },
    providerType: { type: String, required: true },
    configurationId: { type: String, required: true },
    externalProductId: { type: String, required: true },
    externalPriceId: { type: String, required: true },
    isActive: { type: Boolean, default: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

paymentPlanMappingSchema.index({ planId: 1, providerType: 1, configurationId: 1 }, { unique: true });

module.exports = mongoose.model('PaymentPlanMapping', paymentPlanMappingSchema, 'payment_plan_mappings');
