const mongoose = require('mongoose');

const planEntitlementSchema = new mongoose.Schema(
  {
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan', required: true, index: true },
    featureKey: { type: String, required: true },
    featureLabel: { type: String, required: true },
    enabled: { type: Boolean, default: false },
    scopes: [{ type: String }],
    limits: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

planEntitlementSchema.index({ planId: 1, featureKey: 1 }, { unique: true });

module.exports = mongoose.model('PlanEntitlement', planEntitlementSchema, 'plan_entitlements');
