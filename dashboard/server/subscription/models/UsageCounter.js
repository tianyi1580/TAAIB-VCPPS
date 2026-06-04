const mongoose = require('mongoose');

const usageCounterSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    periodKey: { type: String, required: true },
    activeUsers: { type: Number, default: 0 },
    simulationsCreated: { type: Number, default: 0 },
    historicalUploads: { type: Number, default: 0 },
    runtimeConnections: { type: Number, default: 0 },
  },
  { timestamps: true }
);

usageCounterSchema.index({ tenantId: 1, periodKey: 1 }, { unique: true });

module.exports = mongoose.model('UsageCounter', usageCounterSchema, 'usage_counters');
