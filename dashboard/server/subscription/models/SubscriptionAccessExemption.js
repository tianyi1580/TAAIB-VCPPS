const mongoose = require('mongoose');

const subscriptionAccessExemptionSchema = new mongoose.Schema(
  {
    companyId: { type: String, index: true },
    userEmail: { type: String, index: true },
    scope: {
      type: String,
      enum: ['company', 'user'],
      required: true,
    },
    reason: { type: String, default: 'legacy_internal_user' },
    grantedBy: { type: String, required: true },
    active: { type: Boolean, default: true, index: true },
    revokedAt: { type: Date },
    revokedBy: { type: String },
  },
  { timestamps: true }
);

subscriptionAccessExemptionSchema.index(
  { companyId: 1, userEmail: 1, scope: 1, active: 1 },
  { name: 'exemption_lookup' }
);

module.exports = mongoose.model(
  'SubscriptionAccessExemption',
  subscriptionAccessExemptionSchema,
  'subscription_access_exemptions'
);
