const mongoose = require('mongoose');

const consultationHourEntrySchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    entryType: { type: String, enum: ['consumption', 'adjustment'], default: 'consumption' },
    hours: { type: Number, required: true },
    description: { type: String, default: '' },
    sessionDate: { type: Date },
    recordedBy: { type: String, required: true },
    recordedByRole: { type: String },
    balanceAfter: { type: Number },
  },
  { timestamps: true }
);

consultationHourEntrySchema.index({ tenantId: 1, createdAt: -1 });

module.exports = mongoose.model(
  'ConsultationHourEntry',
  consultationHourEntrySchema,
  'subscription_consultation_hour_entries'
);
