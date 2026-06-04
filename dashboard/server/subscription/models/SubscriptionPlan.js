const mongoose = require('mongoose');

const subscriptionPlanSchema = new mongoose.Schema(
  {
    planCode: { type: String, required: true, unique: true },
    planName: { type: String, required: true },
    level: { type: Number, required: true },
    keycloakRoleName: { type: String, required: true },
    maxUsers: { type: Number, default: 1 },
    maxSimulationsPerMonth: { type: Number, default: 5 },
    requiresPayment: { type: Boolean, default: false },
    isVisible: { type: Boolean, default: true },
    description: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SubscriptionPlan', subscriptionPlanSchema, 'subscription_plans');
