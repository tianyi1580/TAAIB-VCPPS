const AccountSignupRequest = require('../models/AccountSignupRequest');
const Users = require('../../models/Users');
const { encrypt, decrypt } = require('../crypto/encryption');
const { writeAudit } = require('./auditService');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const { TENANT_LIFECYCLE } = require('../config');
const {
  getKeycloakAdminToken,
  createUserWithPassword,
  findExistingKeycloakUser,
  deleteKeycloakUser,
} = require('./keycloakAdminService');
const {
  sendAccountSignupReceivedEmail,
  sendAccountAccessApprovedEmail,
  sendTenantRejectionEmail,
} = require('./emailService');

/** Tenants that already have (or had) platform access — do not allow reopening signup. */
const ACCESS_GRANTED_STATUSES = [
  TENANT_LIFECYCLE.ACTIVE,
  TENANT_LIFECYCLE.SUSPENDED,
  TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT,
  TENANT_LIFECYCLE.PAYMENT_PENDING,
  TENANT_LIFECYCLE.PAYMENT_CONFIRMED,
  TENANT_LIFECYCLE.PROVISIONING,
];

function validateSignupInput({ username, email, firstName, lastName, password, confirmPassword }) {
  if (!username?.trim()) throw new Error('Username is required');
  if (!/^[a-zA-Z0-9._-]{3,64}$/.test(username.trim())) {
    throw new Error('Username must be 3–64 characters (letters, numbers, . _ - only)');
  }
  if (!email?.trim()) throw new Error('Email is required');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error('Invalid email address');
  if (!firstName?.trim()) throw new Error('First name is required');
  if (!lastName?.trim()) throw new Error('Last name is required');
  if (!password || password.length < 8) throw new Error('Password must be at least 8 characters');
  if (password !== confirmPassword) throw new Error('Passwords do not match');
}

/**
 * True when this email already has org access (or is mid payment/provisioning).
 * Inactive / rejected / no-tenant users may reopen a signup request.
 */
async function hasGrantedAccess(email) {
  if (!email) return false;

  const tenant = await SubscriptionTenant.findOne({
    primaryContactEmail: email,
    lifecycleStatus: { $in: ACCESS_GRANTED_STATUSES },
  });
  if (tenant) return true;

  const membership = await SubscriptionTenantUser.findOne({ userEmail: email });
  if (!membership?.tenantId) return false;

  const memberTenant = await SubscriptionTenant.findById(membership.tenantId);
  return !!(memberTenant && ACCESS_GRANTED_STATUSES.includes(memberTenant.lifecycleStatus));
}

async function createSignupRequest(fields) {
  const {
    username, email, firstName, lastName, password, confirmPassword,
  } = fields;

  validateSignupInput({ username, email, firstName, lastName, password, confirmPassword });

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedUsername = username.trim();
  const firstNameTrim = firstName?.trim() || '';
  const lastNameTrim = lastName?.trim() || '';

  // Fully onboarded / access-granted accounts cannot reuse the public form.
  if (await hasGrantedAccess(normalizedEmail)) {
    throw new Error('An account with this email already exists and has access. Contact support if you need help.');
  }

  const adminToken = await getKeycloakAdminToken();

  // Username taken by a different identity → hard conflict.
  const kcByUsername = username
    ? await findExistingKeycloakUser({ username: normalizedUsername, email: null }, adminToken)
    : null;
  if (kcByUsername && String(kcByUsername.email || '').toLowerCase() !== normalizedEmail) {
    throw new Error('Username is already in use. Please choose a different username.');
  }

  // Same email (or same username+email) still in Keycloak but no granted access → clear login so request can be reopened.
  const kcByEmail = await findExistingKeycloakUser({ username: null, email: normalizedEmail }, adminToken);
  const reclaimableKc = kcByEmail || (kcByUsername && String(kcByUsername.email || '').toLowerCase() === normalizedEmail
    ? kcByUsername
    : null);
  if (reclaimableKc) {
    await deleteKeycloakUser(
      { userId: reclaimableKc.id, username: normalizedUsername, email: normalizedEmail },
      adminToken
    );
  }

  // Drop orphan app-user rows for this login (no granted-access tenant).
  await Users.deleteMany({
    $or: [
      { user_email: normalizedEmail },
      { user_username: normalizedUsername },
    ],
  });

  // Username held by another pending request → conflict.
  const pendingOtherUsername = await AccountSignupRequest.findOne({
    username: normalizedUsername,
    email: { $ne: normalizedEmail },
    status: 'PendingApproval',
  });
  if (pendingOtherUsername) {
    throw new Error('Username is already in use. Please choose a different username.');
  }

  // Reopen this email's pending request with the latest details instead of rejecting.
  let request = await AccountSignupRequest.findOne({
    email: normalizedEmail,
    status: 'PendingApproval',
  });

  const isReopened = !!request;

  if (request) {
    request.username = normalizedUsername;
    request.email = normalizedEmail;
    request.firstName = firstNameTrim;
    request.lastName = lastNameTrim;
    request.passwordEncrypted = encrypt(password);
    request.keycloakUserId = undefined;
    request.submittedAt = new Date();
    request.rejectionReason = undefined;
    request.approvalNotes = undefined;
    request.approvedBy = undefined;
    request.approvedAt = undefined;
    await request.save();
  } else {
    // Clear stale Approved/Rejected rows for this identity, then open a fresh request.
    await AccountSignupRequest.deleteMany({
      $or: [{ email: normalizedEmail }, { username: normalizedUsername }],
      status: { $in: ['Approved', 'Rejected'] },
    });

    request = await AccountSignupRequest.create({
      username: normalizedUsername,
      email: normalizedEmail,
      firstName: firstNameTrim,
      lastName: lastNameTrim,
      passwordEncrypted: encrypt(password),
      status: 'PendingApproval',
      submittedAt: new Date(),
    });
  }

  try {
    await sendAccountSignupReceivedEmail({
      to: normalizedEmail,
      firstName: firstNameTrim || normalizedUsername,
      username: normalizedUsername,
    });
  } catch (err) {
    console.error('[accountSignupService] confirmation email error:', err.message);
  }

  await writeAudit({
    actorEmail: normalizedEmail,
    actionType: isReopened ? 'account_signup.reopened' : 'account_signup.submitted',
    targetEntityType: 'account_signup_request',
    targetEntityId: String(request._id),
    summary: isReopened
      ? `Account sign-up request reopened for ${normalizedUsername}`
      : `Account sign-up request submitted for ${normalizedUsername}`,
  });

  request._reopened = isReopened;
  return request;
}

async function listSignupRequests({ status, page = 1, limit = 20 }) {
  const query = status ? { status } : {};
  const skip = (page - 1) * limit;
  const [requests, total] = await Promise.all([
    AccountSignupRequest.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit),
    AccountSignupRequest.countDocuments(query),
  ]);
  return { requests, total, page, pages: Math.ceil(total / limit) };
}

async function approveSignupRequest(requestId, { performedBy, notes }) {
  const request = await AccountSignupRequest.findById(requestId);
  if (!request) throw new Error('Sign-up request not found');
  if (request.status !== 'PendingApproval') throw new Error('Request is not pending approval');
  if (!request.passwordEncrypted?.ciphertext) throw new Error('Stored credentials missing — ask user to submit again');

  const password = decrypt(request.passwordEncrypted);
  const adminToken = await getKeycloakAdminToken();
  const { userId } = await createUserWithPassword(
    {
      username: request.username,
      email: request.email,
      firstName: request.firstName,
      lastName: request.lastName,
      password,
      emailVerified: true,
    },
    adminToken
  );

  request.status = 'Approved';
  request.keycloakUserId = userId;
  request.approvedBy = performedBy;
  request.approvedAt = new Date();
  request.approvalNotes = notes || '';
  request.passwordEncrypted = undefined;
  await request.save();

  try {
    await sendAccountAccessApprovedEmail({
      to: request.email,
      firstName: request.firstName || request.username,
      username: request.username,
    });
  } catch (err) {
    console.error('[accountSignupService] approval email error:', err.message);
  }

  await writeAudit({
    actorEmail: performedBy,
    actorRole: 'platform_admin',
    actionType: 'account_signup.approved',
    targetEntityType: 'account_signup_request',
    targetEntityId: String(request._id),
    summary: `Approved account sign-up for ${request.username}`,
    details: { keycloakUserId: userId, notes },
  });

  return request;
}

async function rejectSignupRequest(requestId, { performedBy, notes }) {
  const request = await AccountSignupRequest.findById(requestId);
  if (!request) throw new Error('Sign-up request not found');
  if (request.status !== 'PendingApproval') throw new Error('Request is not pending approval');

  request.status = 'Rejected';
  request.rejectedAt = new Date();
  request.rejectionReason = notes || 'Rejected by administrator';
  request.passwordEncrypted = undefined;
  await request.save();

  try {
    await sendTenantRejectionEmail({
      to: request.email,
      legalName: request.firstName || request.username,
      notes: request.rejectionReason,
    });
  } catch (err) {
    console.error('[accountSignupService] rejection email error:', err.message);
  }

  await writeAudit({
    actorEmail: performedBy,
    actorRole: 'platform_admin',
    actionType: 'account_signup.rejected',
    targetEntityType: 'account_signup_request',
    targetEntityId: String(request._id),
    summary: `Rejected account sign-up for ${request.username}`,
    details: { notes },
  });

  return request;
}

async function deleteSignupRequest(requestId, performedBy) {
  const request = await AccountSignupRequest.findById(requestId);
  if (!request) throw new Error('Sign-up request not found');

  const email = String(request.email || '').toLowerCase();
  const username = request.username;
  const cleanup = {
    keycloak: null,
    usersRemoved: 0,
    tenantUsersRemoved: 0,
  };

  // If this login already owns an org registration, force the full tenant delete path
  // so we do not leave a broken half-deleted tenant in the Tenants tab.
  if (email) {
    const SubscriptionTenant = require('../models/SubscriptionTenant');
    const { TENANT_LIFECYCLE } = require('../config');
    const activeTenant = await SubscriptionTenant.findOne({
      primaryContactEmail: email,
      lifecycleStatus: { $nin: [TENANT_LIFECYCLE.DRAFT, TENANT_LIFECYCLE.REJECTED] },
    });
    if (activeTenant) {
      throw new Error(
        'This user already has an organization registration. Use Delete Tenant on the Tenants tab to remove Keycloak login and all related data together.'
      );
    }
  }

  // Keep App DB + Keycloak Users list consistent: remove login if it was created on approve
  // (or still exists under this username/email from a previous attempt).
  const adminToken = await getKeycloakAdminToken();
  cleanup.keycloak = await deleteKeycloakUser(
    { userId: request.keycloakUserId, username, email },
    adminToken
  );

  const userQueryOr = [
    ...(email ? [{ user_email: email }] : []),
    ...(username ? [{ user_username: username }] : []),
  ];
  if (userQueryOr.length) {
    const usersResult = await Users.deleteMany({ $or: userQueryOr });
    cleanup.usersRemoved = usersResult.deletedCount || 0;
  }

  const tenantUserQueryOr = [
    ...(email ? [{ userEmail: email }] : []),
    ...(request.keycloakUserId ? [{ keycloakUserId: request.keycloakUserId }] : []),
    ...(cleanup.keycloak?.userId ? [{ keycloakUserId: cleanup.keycloak.userId }] : []),
  ];
  if (tenantUserQueryOr.length) {
    const tenantUsersResult = await SubscriptionTenantUser.deleteMany({ $or: tenantUserQueryOr });
    cleanup.tenantUsersRemoved = tenantUsersResult.deletedCount || 0;
  }

  await AccountSignupRequest.findByIdAndDelete(requestId);

  await writeAudit({
    actorEmail: performedBy,
    actionType: 'account_signup.deleted',
    targetEntityType: 'account_signup_request',
    targetEntityId: String(requestId),
    summary: `Deleted account sign-up request for ${request.username} (Keycloak + related user data cleared)`,
    details: cleanup,
  });

  return { deleted: true, requestId, cleanup };
}

module.exports = {
  createSignupRequest,
  listSignupRequests,
  approveSignupRequest,
  rejectSignupRequest,
  deleteSignupRequest,
};
