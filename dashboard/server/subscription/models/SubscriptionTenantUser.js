const mongoose = require('mongoose');
const { USER_LIFECYCLE, TENANT_ROLES } = require('../config');

const subscriptionTenantUserSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    companyId: { type: mongoose.Schema.Types.ObjectId, required: true },
    userEmail: { type: String, required: true, index: true },
    keycloakUserId: { type: String, index: true },
    firstName: { type: String },
    lastName: { type: String },
    phone: { type: String },
    phoneCountryCode: { type: String },
    jobTitle: { type: String },
    department: { type: String },
    country: { type: String },
    timezone: { type: String },
    preferredLanguage: { type: String, default: 'en' },
    role: {
      type: String,
      enum: Object.values(TENANT_ROLES),
      default: TENANT_ROLES.SIMULATION_USER,
    },
    status: {
      type: String,
      enum: Object.values(USER_LIFECYCLE),
      default: USER_LIFECYCLE.INVITED,
    },
    isPrimaryContact: { type: Boolean, default: false },
    mfaRequired: { type: Boolean, default: false },
    mfaEnrolled: { type: Boolean, default: false },
    invitedBy: { type: String },
    invitationId: { type: mongoose.Schema.Types.ObjectId, ref: 'TenantInvitation' },
    activatedAt: { type: Date },
    deactivatedAt: { type: Date },
  },
  { timestamps: true }
);

subscriptionTenantUserSchema.index({ tenantId: 1, userEmail: 1 }, { unique: true });

module.exports = mongoose.model('SubscriptionTenantUser', subscriptionTenantUserSchema, 'subscription_tenant_users');
