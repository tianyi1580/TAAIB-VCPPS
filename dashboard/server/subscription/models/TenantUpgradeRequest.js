const mongoose = require('mongoose');

const tenantUpgradeRequestSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    currentPlanId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
    requestedPlanId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
    requestReason: { type: String },
    requestedUserCount: { type: Number },
    requestedSimulationVolume: { type: Number },
    requiresPrivateCloud: { type: Boolean, default: false },
    requiresMachineConnectivity: { type: String, enum: ['none', 'one', 'multiple', 'unlimited'], default: 'none' },
    requestStatus: {
      type: String,
      enum: ['submitted', 'under_review', 'approved', 'rejected', 'cancelled'],
      default: 'submitted',
    },
    requestedBy: { type: String },
    reviewedBy: { type: String },
    reviewedAt: { type: Date },
    decisionNotes: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TenantUpgradeRequest', tenantUpgradeRequestSchema, 'tenant_upgrade_requests');
