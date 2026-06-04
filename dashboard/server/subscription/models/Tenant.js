const mongoose = require('mongoose');
const { TENANT_LIFECYCLE } = require('../config');

const tenantSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Companies', required: true, index: true },
    companyName: { type: String, required: true },
    primaryContactEmail: { type: String, required: true, index: true },
    lifecycleStatus: {
      type: String,
      enum: Object.values(TENANT_LIFECYCLE),
      default: TENANT_LIFECYCLE.DRAFT,
    },
    approvedPlanId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
    stripeCustomerId: { type: String },
    paymentCustomerId: { type: String },
    paymentProviderType: { type: String },
    emailVerifiedAt: { type: Date },
    emailVerificationToken: { type: String },
    emailVerificationExpiresAt: { type: Date },
    submittedAt: { type: Date },
    approvedAt: { type: Date },
    rejectedAt: { type: Date },
    rejectionReason: { type: String },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    syncStatus: {
      basyx: { lastSyncedAt: Date, status: String, errorMessage: String },
      keycloak: { lastSyncedAt: Date, status: String, errorMessage: String },
    },
  },
  { timestamps: true }
);

tenantSchema.index({ lifecycleStatus: 1 });

module.exports = mongoose.model('SubscriptionTenant', tenantSchema, 'subscription_tenants');
