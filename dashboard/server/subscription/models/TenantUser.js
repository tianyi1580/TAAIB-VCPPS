const mongoose = require('mongoose');
const { TENANT_USER_ROLES } = require('../config');

const tenantUserSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    companyId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    userEmail: { type: String, required: true, index: true },
    keycloakUserId: { type: String },
    role: {
      type: String,
      enum: Object.values(TENANT_USER_ROLES),
      default: TENANT_USER_ROLES.TENANT_USER,
    },
    status: { type: String, enum: ['pending', 'active', 'inactive', 'invited'], default: 'pending' },
    invitationId: { type: mongoose.Schema.Types.ObjectId, ref: 'TenantInvitation' },
    isPrimaryContact: { type: Boolean, default: false },
  },
  { timestamps: true }
);

tenantUserSchema.index({ tenantId: 1, userEmail: 1 }, { unique: true });

module.exports = mongoose.model('SubscriptionTenantUser', tenantUserSchema, 'subscription_tenant_users');
