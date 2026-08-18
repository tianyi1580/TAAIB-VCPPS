const crypto = require('crypto');
const TenantInvitation = require('../models/TenantInvitation');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const { USER_LIFECYCLE } = require('../config');
const {
  getKeycloakAdminToken,
  createUserWithPassword,
  findExistingKeycloakUser,
  assignRealmRole,
  setRequiredActions,
} = require('./keycloakAdminService');
const { writeAudit } = require('./auditService');
const { sendInvitationEmail } = require('./emailService');

function usernameFromEmail(email) {
  const local = String(email || '')
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  return local.length >= 3 ? local.slice(0, 64) : `user_${crypto.randomBytes(4).toString('hex')}`;
}

function validatePassword(password, confirmPassword) {
  if (!password || String(password).length < 8) {
    throw new Error('Password must be at least 8 characters');
  }
  if (password !== confirmPassword) {
    throw new Error('Passwords do not match');
  }
}

function httpError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Persist a Team Members row as Invited the moment the invite is sent,
 * so the tenant admin can see (and resend to) the person before they accept.
 */
async function createPendingInviteMember({ tenant, invitation, invitedBy }) {
  const email = String(invitation.invitedEmail).toLowerCase();
  return SubscriptionTenantUser.findOneAndUpdate(
    { tenantId: tenant._id, userEmail: email },
    {
      $setOnInsert: {
        tenantId: tenant._id,
        companyId: tenant.companyId,
        userEmail: email,
        status: USER_LIFECYCLE.INVITED,
      },
      $set: {
        role: invitation.invitedRole,
        firstName: invitation.firstName,
        lastName: invitation.lastName,
        phone: invitation.phone,
        phoneCountryCode: invitation.phoneCountryCode,
        jobTitle: invitation.jobTitle,
        department: invitation.department,
        country: invitation.country,
        timezone: invitation.timezone,
        mfaRequired: !!invitation.mfaRequired,
        invitedBy,
        invitationId: invitation._id,
      },
    },
    { upsert: true, new: true }
  );
}

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * First invite creates the pending member and sends the email.
 * Inviting the same email again only resends if they have not accepted yet.
 * If they already accepted, no email is sent.
 */
async function createOrResendInvite({ tenant, invitedBy, fields }) {
  const invitedEmail = String(fields.email || '').trim().toLowerCase();
  if (!invitedEmail) throw httpError('Email is required', 400);

  const acceptedInvite = await TenantInvitation.findOne({
    tenantId: tenant._id,
    invitedEmail,
    status: 'Accepted',
  }).sort({ createdAt: -1 });
  const member = await SubscriptionTenantUser.findOne({ tenantId: tenant._id, userEmail: invitedEmail });
  if (acceptedInvite || (member && member.status !== USER_LIFECYCLE.INVITED)) {
    throw httpError('This person has already accepted the invitation. A new invitation will not be sent.', 400);
  }

  const token = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  const profile = {
    invitedRole: fields.role,
    invitedBy,
    firstName: fields.firstName,
    lastName: fields.lastName,
    jobTitle: fields.jobTitle,
    department: fields.department,
    country: fields.country,
    timezone: fields.timezone,
    phone: fields.phone,
    phoneCountryCode: fields.phoneCountryCode,
    mfaRequired: !!fields.mfaRequired,
    requiresTenantApproval: fields.requiresTenantApproval !== false,
  };

  let invitation = await TenantInvitation.findOne({
    tenantId: tenant._id,
    invitedEmail,
    status: { $in: ['Invited', 'Expired'] },
  }).sort({ createdAt: -1 });

  const resent = Boolean(invitation);
  if (invitation) {
    invitation.set({
      ...profile,
      token,
      status: 'Invited',
      sentAt: new Date(),
      expiresAt,
      acceptedAt: null,
      keycloakUserLinked: false,
    });
    await invitation.save();
  } else {
    invitation = await TenantInvitation.create({
      tenantId: tenant._id,
      invitedEmail,
      token,
      expiresAt,
      ...profile,
    });
  }

  await createPendingInviteMember({ tenant, invitation, invitedBy });

  const emailResult = await sendInvitationEmail({
    to: invitedEmail,
    invitedBy,
    tenantName: tenant.displayName || tenant.legalName || 'your organization',
    role: invitation.invitedRole,
    token,
  });

  await writeAudit({
    tenantId: tenant._id,
    actorEmail: invitedBy,
    actorRole: 'tenant_admin',
    actionType: resent ? 'tenant_user.invitation_resent' : 'tenant_user.invite',
    targetEntityType: 'tenant_invitation',
    targetEntityId: String(invitation._id),
    summary: resent
      ? `Resent invitation to ${invitedEmail} as ${invitation.invitedRole}`
      : `Invited ${invitedEmail} as ${invitation.invitedRole}`,
  });

  return { invitation, emailResult, resent };
}

/**
 * Invited people have no Keycloak account yet, so accept is public:
 * they set a password on this call, we create the login, then they sign in.
 * If the email already has a Keycloak login, we link membership and they
 * sign in with their existing password.
 */
async function acceptInvitation({ token, password, confirmPassword, firstName, lastName }) {
  const inv = await TenantInvitation.findOne({ token, status: 'Invited' });
  if (!inv) throw httpError('Invitation not found or already used', 404);
  if (new Date() > inv.expiresAt) {
    inv.status = 'Expired';
    await inv.save();
    throw httpError('Invitation has expired', 400);
  }

  const tenant = await SubscriptionTenant.findById(inv.tenantId);
  if (!tenant) throw httpError('Tenant not found', 404);
  if (tenant.lifecycleStatus !== 'Active') {
    throw httpError('Cannot accept invitation until the tenant subscription is active', 400);
  }

  const adminToken = await getKeycloakAdminToken();
  if (!adminToken) {
    throw httpError('Account setup is temporarily unavailable. Please try again later.', 503);
  }

  const email = String(inv.invitedEmail).toLowerCase();
  const existing = await findExistingKeycloakUser({ username: email, email }, adminToken);

  let keycloakUserId = existing?.id || null;
  const existingAccount = Boolean(existing);

  if (!existingAccount) {
    validatePassword(password, confirmPassword);
    const created = await createUserWithPassword(
      {
        username: usernameFromEmail(email),
        email,
        firstName: firstName || inv.firstName || '',
        lastName: lastName || inv.lastName || '',
        password,
        emailVerified: true,
        temporary: false,
      },
      adminToken
    );
    keycloakUserId = created.userId;
  }

  const memberStatus = inv.requiresTenantApproval === false
    ? USER_LIFECYCLE.ACTIVE
    : USER_LIFECYCLE.PENDING_TENANT_APPROVAL;

  inv.status = 'Accepted';
  inv.acceptedAt = new Date();
  inv.keycloakUserLinked = !!keycloakUserId;
  await inv.save();

  const tenantUser = await SubscriptionTenantUser.findOneAndUpdate(
    { tenantId: inv.tenantId, userEmail: email },
    {
      tenantId: inv.tenantId,
      companyId: tenant.companyId,
      userEmail: email,
      keycloakUserId,
      role: inv.invitedRole,
      status: memberStatus,
      firstName: firstName || inv.firstName,
      lastName: lastName || inv.lastName,
      phone: inv.phone,
      phoneCountryCode: inv.phoneCountryCode,
      jobTitle: inv.jobTitle,
      department: inv.department,
      country: inv.country,
      timezone: inv.timezone,
      mfaRequired: !!inv.mfaRequired,
      invitationId: inv._id,
      invitedBy: inv.invitedBy,
      activatedAt: memberStatus === USER_LIFECYCLE.ACTIVE ? new Date() : undefined,
    },
    { upsert: true, new: true }
  );

  if (tenantUser?.status === USER_LIFECYCLE.ACTIVE) {
    try {
      const { syncTenantUserGrafanaAccessNonBlocking } = require('./grafanaService');
      syncTenantUserGrafanaAccessNonBlocking({
        tenantId: inv.tenantId,
        userId: String(tenantUser._id),
        reason: 'invitation_accepted',
      });
    } catch (err) {
      console.warn('[acceptInvitation] Grafana sync failed (non-blocking):', err.message);
    }
  }

  if (keycloakUserId && tenant.approvedPlanId) {
    try {
      const plan = await SubscriptionPlan.findById(tenant.approvedPlanId);
      if (plan?.keycloakRoleName) {
        await assignRealmRole(keycloakUserId, plan.keycloakRoleName, adminToken);
      }
      if (inv.mfaRequired) {
        await setRequiredActions(keycloakUserId, ['CONFIGURE_TOTP'], adminToken);
      }
    } catch (err) {
      console.warn('[acceptInvitation] KC role/MFA assign failed (non-blocking):', err.message);
    }
  }

  await writeAudit({
    tenantId: inv.tenantId,
    actorEmail: email,
    actorRole: inv.invitedRole,
    actionType: 'tenant_user.invitation_accepted',
    targetEntityType: 'tenant_invitation',
    targetEntityId: String(inv._id),
    summary: `Invitation accepted by ${email}`,
  });

  const needsApproval = memberStatus === USER_LIFECYCLE.PENDING_TENANT_APPROVAL;
  let message = 'Account created. Sign in with the password you just set.';
  if (existingAccount) {
    message = 'Invitation accepted. Sign in with your existing password.';
  } else if (needsApproval) {
    message = 'Account created. Sign in with the password you just set. A tenant admin must approve your access before you can use the platform.';
  }

  return {
    tenantId: inv.tenantId,
    existingAccount,
    needsApproval,
    message,
  };
}

module.exports = {
  usernameFromEmail,
  createPendingInviteMember,
  createOrResendInvite,
  acceptInvitation,
};
