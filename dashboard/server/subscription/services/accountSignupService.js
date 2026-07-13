const AccountSignupRequest = require('../models/AccountSignupRequest');
const Users = require('../../models/Users');
const { encrypt, decrypt } = require('../crypto/encryption');
const { writeAudit } = require('./auditService');
const {
  getKeycloakAdminToken,
  createUserWithPassword,
  findExistingKeycloakUser,
} = require('./keycloakAdminService');
const {
  sendAccountSignupReceivedEmail,
  sendAccountAccessApprovedEmail,
  sendTenantRejectionEmail,
} = require('./emailService');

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

async function createSignupRequest(fields) {
  const {
    username, email, firstName, lastName, password, confirmPassword,
  } = fields;

  validateSignupInput({ username, email, firstName, lastName, password, confirmPassword });

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedUsername = username.trim();

  // Only a pending request should block a new submission.
  const pendingRequest = await AccountSignupRequest.findOne({
    $or: [{ email: normalizedEmail }, { username: normalizedUsername }],
    status: 'PendingApproval',
  });
  if (pendingRequest) {
    throw new Error('A sign-up request for this email or username is already pending review');
  }

  // Keycloak is the source of truth for live login accounts.
  const adminToken = await getKeycloakAdminToken();
  const liveKeycloakUser = await findExistingKeycloakUser(
    { username: normalizedUsername, email: normalizedEmail },
    adminToken
  );
  if (liveKeycloakUser) {
    throw new Error('An account with this email or username already exists');
  }

  // Stale Approved/Rejected rows (e.g. after Keycloak user was deleted) must not block re-signup.
  await AccountSignupRequest.deleteMany({
    $or: [{ email: normalizedEmail }, { username: normalizedUsername }],
    status: { $in: ['Approved', 'Rejected'] },
  });

  // Users collection may still hold an orphaned profile after Keycloak deletion.
  // Only block when we cannot verify Keycloak (no admin token).
  if (!adminToken) {
    const existingUser = await Users.findOne({
      $or: [{ user_email: normalizedEmail }, { user_username: normalizedUsername }],
    });
    if (existingUser) throw new Error('An account with this email or username already exists');
  }

  const request = await AccountSignupRequest.create({
    username: normalizedUsername,
    email: normalizedEmail,
    firstName: firstName?.trim() || '',
    lastName: lastName?.trim() || '',
    passwordEncrypted: encrypt(password),
    status: 'PendingApproval',
    submittedAt: new Date(),
  });

  try {
    await sendAccountSignupReceivedEmail({
      to: normalizedEmail,
      firstName: firstName?.trim() || normalizedUsername,
      username: normalizedUsername,
    });
  } catch (err) {
    console.error('[accountSignupService] confirmation email error:', err.message);
  }

  await writeAudit({
    actorEmail: normalizedEmail,
    actionType: 'account_signup.submitted',
    targetEntityType: 'account_signup_request',
    targetEntityId: String(request._id),
    summary: `Account sign-up request submitted for ${normalizedUsername}`,
  });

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

  // Allow deleting Approved rows so admins can clear leftovers after removing a Keycloak user.
  await AccountSignupRequest.findByIdAndDelete(requestId);

  await writeAudit({
    actorEmail: performedBy,
    actionType: 'account_signup.deleted',
    targetEntityType: 'account_signup_request',
    targetEntityId: String(requestId),
    summary: `Deleted account sign-up request for ${request.username}`,
  });

  return { deleted: true, requestId };
}

module.exports = {
  createSignupRequest,
  listSignupRequests,
  approveSignupRequest,
  rejectSignupRequest,
  deleteSignupRequest,
};
