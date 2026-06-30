const mongoose = require('mongoose');

const subscriptionPlanSchema = new mongoose.Schema(
  {
    planCode: { type: String, required: true, unique: true, index: true },
    planName: { type: String, required: true },
    planDisplayName: { type: String, required: true },
    level: { type: Number, required: true },
    keycloakRoleName: { type: String, required: true },
    isActivePlan: { type: Boolean, default: true },
    isPublicPlan: { type: Boolean, default: true },
    planVisibility: { type: String, enum: ['public', 'private', 'invite_only', 'custom'], default: 'public' },
    requiresManualApproval: { type: Boolean, default: true },
    requiresManualQuote: { type: Boolean, default: false },
    requiresPayment: { type: Boolean, default: false },
    maxUsers: { type: Number, default: 1 },
    unlimitedUsers: { type: Boolean, default: false },
    maxSimulationsPerMonth: { type: Number, default: 1 },
    unlimitedSimulations: { type: Boolean, default: false },
    trialDurationDays: { type: Number, default: null },
    dataRetentionPolicy: { type: String, default: 'standard' },
    displayPrice: { type: Number, default: 0 },
    currency: { type: String, default: 'USD' },
    billingType: {
      type: String,
      enum: ['free', 'monthly', 'annual', 'pilot_fixed_term', 'enterprise_custom'],
      default: 'free',
    },
    description: { type: String },
    allowedFeatures: [{ type: String }],
    consultationHoursIncluded: { type: Number, default: 0 },
    customSetupIncluded: { type: Boolean, default: false },
    privateCloudTenancy: { type: Boolean, default: false },
    physicalMachineConnectivityLimit: {
      type: String,
      enum: ['none', 'one', 'unlimited'],
      default: 'none',
    },
    sortOrder: { type: Number, default: 0 },
    paymentCollectionEnabled: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SubscriptionPlan', subscriptionPlanSchema, 'subscription_plans');
