const mongoose = require('mongoose');

const approvalReviewSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    action: {
      type: String,
      enum: ['approve', 'approve_bypass', 'reject', 'request_info', 'assign_plan', 'suspend', 'reactivate'],
      required: true,
    },
    performedBy: { type: String, required: true },
    performedByRole: { type: String },
    requestedPlanId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
    approvedPlanId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
    previousStatus: { type: String },
    newStatus: { type: String },
    approvalNotes: { type: String },
    rejectionReason: { type: String },
    additionalInfoRequested: { type: String },
    riskFlag: { type: String, enum: ['none', 'low', 'medium', 'high', 'manual_review'], default: 'none' },
    reviewedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

module.exports = mongoose.model('ApprovalReview', approvalReviewSchema, 'approval_reviews');
