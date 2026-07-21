const mongoose = require('mongoose');

const tenantSubscriptionSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, unique: true },
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
    subscriptionStatus: { type: String, default: 'pending' },
    paymentStatus: { type: String, default: 'none' },
    provisioningStatus: { type: String, enum: ['pending', 'in_progress', 'complete', 'failed'], default: 'pending' },
    paymentProviderType: { type: String },
    externalSubscriptionId: { type: String },
    externalCustomerId: { type: String },
    checkoutSessionId: { type: String },
    displayPrice: { type: Number },
    currency: { type: String, default: 'USD' },
    billingInterval: { type: String },
    effectiveStartDate: { type: Date },
    effectiveEndDate: { type: Date },
    renewalDate: { type: Date },
    activatedAt: { type: Date },
    paymentFailedAt: { type: Date },
    suspendedAt: { type: Date },
    cancelledAt: { type: Date },
    lastProvisionedAt: { type: Date },
    consultationHoursUsed: { type: Number, default: 0 },
    subscriptionNotes: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TenantSubscription', tenantSubscriptionSchema, 'tenant_subscriptions');
