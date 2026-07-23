const mongoose = require('mongoose');
const { INVITABLE_PLATFORM_ROLES } = require('../config');

const platformStaffInviteSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, index: true },
    firstName: { type: String, trim: true },
    lastName: { type: String, trim: true },
    username: { type: String, trim: true },
    role: {
      type: String,
      required: true,
      enum: INVITABLE_PLATFORM_ROLES,
    },
    invitedBy: { type: String, required: true },
    keycloakUserId: { type: String },
    status: {
      type: String,
      enum: ['invited', 'active', 'failed'],
      default: 'invited',
    },
    createdUser: { type: Boolean, default: false },
    notes: { type: String },
    lastError: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PlatformStaffInvite', platformStaffInviteSchema, 'platform_staff_invites');
