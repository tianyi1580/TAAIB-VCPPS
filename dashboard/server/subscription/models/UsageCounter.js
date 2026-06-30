const mongoose = require('mongoose');

const usageCounterSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    periodKey: { type: String, required: true },
    usagePeriodStart: { type: Date },
    usagePeriodEnd: { type: Date },
    activeUserCount: { type: Number, default: 0 },
    maxAllowedUsers: { type: Number, default: 1 },
    simulationsCreatedThisPeriod: { type: Number, default: 0 },
    maxSimulationsAllowedThisPeriod: { type: Number, default: 1 },
    historicalUploadsCount: { type: Number, default: 0 },
    runtimeConnectedMachineCount: { type: Number, default: 0 },
    runtimeMachineLimit: { type: Number, default: 0 },
    oip3dSessionsUsed: { type: Number, default: 0 },
    lastUsageCounterResetAt: { type: Date },
    usageLimitStatus: {
      type: String,
      enum: ['normal', 'near_limit', 'exceeded', 'suspended'],
      default: 'normal',
    },
  },
  { timestamps: true }
);

usageCounterSchema.index({ tenantId: 1, periodKey: 1 }, { unique: true });

module.exports = mongoose.model('UsageCounter', usageCounterSchema, 'usage_counters');
