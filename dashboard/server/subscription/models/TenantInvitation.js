const mongoose = require('mongoose');

const tenantInvitationSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    invitedEmail: { type: String, required: true },
    invitedRole: { type: String, required: true },
    invitedBy: { type: String, required: true },
    token: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ['Invited', 'Accepted', 'Expired', 'Cancelled'],
      default: 'Invited',
    },
    sentAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    acceptedAt: { type: Date },
    keycloakUserLinked: { type: Boolean, default: false },
    firstName: { type: String },
    lastName: { type: String },
    jobTitle: { type: String },
    department: { type: String },
    country: { type: String },
    timezone: { type: String },
    phone: { type: String },
    phoneCountryCode: { type: String },
    mfaRequired: { type: Boolean, default: false },
    /** When true, invitee lands in PendingTenantApproval until a tenant admin activates them */
    requiresTenantApproval: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TenantInvitation', tenantInvitationSchema, 'tenant_invitations');
