const mongoose = require('mongoose');

const tenantSubscriptionSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, unique: true },
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
    subscriptionStatus: { type: String, default: 'pending' },
    paymentStatus: { type: String, default: 'none' },
    provisioningStatus: { type: String, default: 'pending' },
    paymentProviderType: { type: String },
    externalSubscriptionId: { type: String },
    externalCustomerId: { type: String },
    checkoutSessionId: { type: String },
    currentPeriodStart: { type: Date },
    currentPeriodEnd: { type: Date },
    activatedAt: { type: Date },
    suspendedAt: { type: Date },
    cancelledAt: { type: Date },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TenantSubscription', tenantSubscriptionSchema, 'tenant_subscriptions');
