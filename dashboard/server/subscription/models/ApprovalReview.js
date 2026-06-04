const mongoose = require('mongoose');

const approvalReviewSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    action: { type: String, enum: ['approve', 'reject', 'request_info', 'assign_plan'], required: true },
    performedBy: { type: String, required: true },
    notes: { type: String },
    previousStatus: { type: String },
    newStatus: { type: String },
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('ApprovalReview', approvalReviewSchema, 'approval_reviews');
