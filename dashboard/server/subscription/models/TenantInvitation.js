const mongoose = require('mongoose');

const tenantInvitationSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    email: { type: String, required: true },
    role: { type: String, required: true },
    token: { type: String, required: true, unique: true },
    status: { type: String, enum: ['pending', 'accepted', 'expired', 'revoked'], default: 'pending' },
    expiresAt: { type: Date, required: true },
    invitedBy: { type: String, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TenantInvitation', tenantInvitationSchema, 'tenant_invitations');
