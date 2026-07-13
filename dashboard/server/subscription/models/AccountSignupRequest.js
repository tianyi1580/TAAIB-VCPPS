const mongoose = require('mongoose');

const accountSignupRequestSchema = new mongoose.Schema(
  {
    username: { type: String, required: true, trim: true, index: true },
    email: { type: String, required: true, trim: true, lowercase: true, index: true },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    passwordEncrypted: {
      ciphertext: String,
      iv: String,
      tag: String,
    },
    status: {
      type: String,
      enum: ['PendingApproval', 'Approved', 'Rejected'],
      default: 'PendingApproval',
      index: true,
    },
    keycloakUserId: { type: String },
    rejectionReason: { type: String },
    approvalNotes: { type: String },
    approvedBy: { type: String },
    approvedAt: { type: Date },
    rejectedAt: { type: Date },
    submittedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

module.exports = mongoose.model(
  'AccountSignupRequest',
  accountSignupRequestSchema,
  'account_signup_requests'
);
