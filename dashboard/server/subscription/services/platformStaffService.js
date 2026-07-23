const crypto = require('crypto');
const PlatformStaffInvite = require('../models/PlatformStaffInvite');
const { INVITABLE_PLATFORM_ROLES, PLATFORM_ROLES } = require('../config');
const { ROLE_LABELS } = require('./platformAdminPermissions');
const { writeAudit } = require('./auditService');
const {
  getKeycloakAdminToken,
  findExistingKeycloakUser,
  createUserWithPassword,
  assignRealmRole,
  describeAdminAuthConfig,
} = require('./keycloakAdminService');
const { sendPlatformStaffInviteEmail } = require('./emailService');

function generateTempPassword() {
  return `Tm${crypto.randomBytes(9).toString('base64url')}!1`;
}

function normalizeUsername(email, explicit) {
  if (explicit && String(explicit).trim()) {
    return String(explicit).trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  }
  const local = String(email || '').split('@')[0] || 'user';
  return local.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 40) || 'platform_user';
}

/**
 * Invite a platform support/billing/subscription/access admin.
 * Creates Keycloak user if missing, assigns realm role, emails login details.
 * Restricted to invitable platform roles (not super admin).
 */
async function invitePlatformStaff({
  email,
  firstName,
  lastName,
  role,
  username,
  notes,
  invitedBy,
}) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    throw new Error('Valid email is required');
  }
  if (!INVITABLE_PLATFORM_ROLES.includes(role)) {
    throw new Error(`Invalid platform role. Allowed: ${INVITABLE_PLATFORM_ROLES.join(', ')}`);
  }

  const authCfg = describeAdminAuthConfig();
  if (!authCfg.ready) {
    throw new Error(authCfg.message || 'Keycloak admin credentials not configured on server');
  }

  const adminToken = await getKeycloakAdminToken();
  if (!adminToken) throw new Error('Unable to obtain Keycloak admin token');

  const existing = await findExistingKeycloakUser({ email: normalizedEmail, username }, adminToken);
  let keycloakUserId = existing?.id || null;
  let createdUser = false;
  let temporaryPassword = null;
  const resolvedUsername = existing?.username || normalizeUsername(normalizedEmail, username);

  if (!keycloakUserId) {
    temporaryPassword = generateTempPassword();
    const created = await createUserWithPassword(
      {
        username: resolvedUsername,
        email: normalizedEmail,
        firstName: firstName || '',
        lastName: lastName || '',
        password: temporaryPassword,
        emailVerified: true,
        temporary: true,
      },
      adminToken
    );
    keycloakUserId = created.userId;
    createdUser = true;
  }

  const roleResult = await assignRealmRole(keycloakUserId, role, adminToken);
  if (roleResult.skipped) {
    throw new Error(
      roleResult.reason === 'role_not_found'
        ? `Keycloak realm role "${role}" not found — create it in TAAIBRealm first`
        : `Failed to assign role: ${roleResult.error || roleResult.reason}`
    );
  }

  const invite = await PlatformStaffInvite.create({
    email: normalizedEmail,
    firstName: firstName || '',
    lastName: lastName || '',
    username: resolvedUsername,
    role,
    invitedBy,
    keycloakUserId,
    status: 'active',
    createdUser,
    notes: notes || '',
  });

  const roleLabel = ROLE_LABELS[role] || role;
  let emailResult = { sent: false };
  try {
    emailResult = await sendPlatformStaffInviteEmail({
      to: normalizedEmail,
      firstName: firstName || resolvedUsername,
      username: resolvedUsername,
      roleLabel,
      temporaryPassword,
      invitedBy,
    });
  } catch (err) {
    console.warn('[platformStaffService] invite email failed (non-blocking):', err.message);
  }

  await writeAudit({
    actorEmail: invitedBy,
    actorRole: PLATFORM_ROLES.SUPER_ADMIN,
    actionType: 'platform_staff.invited',
    targetEntityType: 'platform_staff_invite',
    targetEntityId: String(invite._id),
    summary: `Invited ${normalizedEmail} as ${role}`,
    details: {
      role,
      keycloakUserId,
      createdUser,
      emailSent: Boolean(emailResult.sent),
    },
  });

  return {
    invite,
    createdUser,
    emailSent: Boolean(emailResult.sent),
    loginUrl: emailResult.loginUrl,
    temporaryPassword: temporaryPassword || undefined,
  };
}

async function listPlatformStaffInvites({ limit = 50 } = {}) {
  const invites = await PlatformStaffInvite.find()
    .sort({ createdAt: -1 })
    .limit(Math.min(Number(limit) || 50, 100));
  return { invites, invitableRoles: INVITABLE_PLATFORM_ROLES.map((role) => ({
    role,
    label: ROLE_LABELS[role] || role,
  })) };
}

module.exports = {
  invitePlatformStaff,
  listPlatformStaffInvites,
  INVITABLE_PLATFORM_ROLES,
};
