const axios = require('axios');

const KEYCLOAK_URL = (process.env.KEYCLOAK_URL || 'https://keycloak.tiemac.com').replace(/\/$/, '');
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM || 'TAAIBRealm';
const KEYCLOAK_ADMIN_CLIENT_ID = process.env.KEYCLOAK_ADMIN_CLIENT_ID || 'admin-cli';

/**
 * Obtain a Keycloak master-realm admin token.
 * 1) client_credentials when KEYCLOAK_ADMIN_CLIENT_SECRET is set
 * 2) password grant with KEYCLOAK_ADMIN_USERNAME / KEYCLOAK_ADMIN_PASSWORD (admin-cli)
 */
async function getKeycloakAdminToken() {
  const secret = (process.env.KEYCLOAK_ADMIN_CLIENT_SECRET || '').trim();
  const username = process.env.KEYCLOAK_ADMIN_USERNAME || 'admin';
  const password = (process.env.KEYCLOAK_ADMIN_PASSWORD || '').trim();
  const tokenUrl = `${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token`;

  try {
    if (secret) {
      const resp = await axios.post(
        tokenUrl,
        new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: KEYCLOAK_ADMIN_CLIENT_ID,
          client_secret: secret,
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 }
      );
      return resp.data.access_token;
    }

    if (password) {
      const resp = await axios.post(
        tokenUrl,
        new URLSearchParams({
          grant_type: 'password',
          client_id: KEYCLOAK_ADMIN_CLIENT_ID,
          username,
          password,
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 }
      );
      return resp.data.access_token;
    }

    return null;
  } catch (err) {
    const detail = err.response?.data?.error_description || err.response?.data?.error || err.message;
    console.warn('[keycloakAdminService] admin token failed:', detail);
    return null;
  }
}

function describeAdminAuthConfig() {
  const hasSecret = Boolean((process.env.KEYCLOAK_ADMIN_CLIENT_SECRET || '').trim());
  const hasPassword = Boolean((process.env.KEYCLOAK_ADMIN_PASSWORD || '').trim());
  if (hasSecret) return { mode: 'client_credentials', ready: true };
  if (hasPassword) return { mode: 'password', ready: true, username: process.env.KEYCLOAK_ADMIN_USERNAME || 'admin' };
  return {
    mode: 'none',
    ready: false,
    message:
      'Keycloak admin auth not configured. Set KEYCLOAK_ADMIN_PASSWORD (or KEYCLOAK_ADMIN_CLIENT_SECRET) in .env, then recreate the server container.',
  };
}

async function searchKeycloakUsers(params, adminToken) {
  if (!adminToken) return [];
  try {
    const resp = await axios.get(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users`,
      {
        params: { exact: true, max: 5, ...params },
        headers: { Authorization: `Bearer ${adminToken}` },
        timeout: 10000,
      }
    );
    return Array.isArray(resp.data) ? resp.data : [];
  } catch (err) {
    console.warn('[keycloakAdminService] user search failed:', err.message);
    return [];
  }
}

/** Returns a matching Keycloak user if username or email is already taken. */
async function findExistingKeycloakUser({ username, email }, adminToken) {
  if (!adminToken) return null;

  if (username) {
    const byUsername = await searchKeycloakUsers({ username }, adminToken);
    const match = byUsername.find(
      (u) => String(u.username || '').toLowerCase() === String(username).toLowerCase()
    );
    if (match) return match;
  }

  if (email) {
    const byEmail = await searchKeycloakUsers({ email }, adminToken);
    const match = byEmail.find(
      (u) => String(u.email || '').toLowerCase() === String(email).toLowerCase()
    );
    if (match) return match;
  }

  return null;
}

async function deleteKeycloakUserById(userId, adminToken) {
  if (!adminToken || !userId) return { deleted: false, reason: 'missing_token_or_id' };
  try {
    await axios.delete(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${userId}`,
      { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 10000 }
    );
    return { deleted: true, userId };
  } catch (err) {
    const status = err.response?.status;
    if (status === 404) return { deleted: false, reason: 'not_found', userId };
    console.warn('[keycloakAdminService] delete user failed:', err.message);
    return { deleted: false, reason: err.message, userId };
  }
}

/**
 * Resolve and delete a Keycloak user by id, or by username/email lookup.
 * Used so deleting an account/tenant request also removes the login from TAAIBRealm.
 */
async function deleteKeycloakUser({ userId, username, email }, adminToken) {
  if (!adminToken) return { deleted: false, reason: 'no_admin_token' };

  let resolvedId = userId || null;
  if (!resolvedId) {
    const match = await findExistingKeycloakUser({ username, email }, adminToken);
    resolvedId = match?.id || null;
  }
  if (!resolvedId) return { deleted: false, reason: 'user_not_in_keycloak' };

  return deleteKeycloakUserById(resolvedId, adminToken);
}

async function createUserWithPassword({ username, email, firstName, lastName, password, emailVerified = true, temporary = false }, adminToken) {
  if (!adminToken) throw new Error('Keycloak admin credentials not configured on server');

  let userId = null;
  let lastError = null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const tryUsername = attempt === 0 ? username : `${username}_${attempt}`;
    try {
      const resp = await axios.post(
        `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users`,
        {
          username: tryUsername,
          email,
          firstName: firstName || '',
          lastName: lastName || '',
          enabled: true,
          emailVerified,
        },
        { headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, timeout: 10000 }
      );
      const location = resp.headers.location || resp.headers.Location;
      userId = location ? String(location).split('/').pop() : null;
      if (userId) break;
    } catch (err) {
      lastError = err;
      const status = err.response?.status;
      if (status === 409) throw new Error('Username or email already exists in Keycloak');
      if (attempt === 2) throw new Error(lastError.response?.data?.errorMessage || lastError.message);
    }
  }

  if (!userId) throw new Error('Failed to create Keycloak user');

  await axios.put(
    `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${userId}/reset-password`,
    { type: 'password', value: password, temporary: Boolean(temporary) },
    { headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, timeout: 10000 }
  );

  return { userId };
}

async function assignRealmRole(keycloakUserId, roleName, adminToken) {
  if (!adminToken || !keycloakUserId || !roleName) return { skipped: true, reason: 'missing_args' };
  try {
    const rolesResp = await axios.get(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/roles`,
      { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 10000 }
    );
    const role = (rolesResp.data || []).find((r) => r.name === roleName);
    if (!role) return { skipped: true, reason: 'role_not_found', roleName };
    await axios.post(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}/role-mappings/realm`,
      [{ id: role.id, name: role.name }],
      { headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, timeout: 10000 }
    );
    return { assigned: true, roleName };
  } catch (err) {
    console.warn('[keycloakAdminService] assign realm role failed:', err.message);
    return { skipped: true, error: err.message };
  }
}

/**
 * Force Keycloak required actions (e.g. CONFIGURE_TOTP for MFA enrollment).
 */
async function setRequiredActions(keycloakUserId, actions = [], adminToken) {
  if (!adminToken || !keycloakUserId) return { skipped: true, reason: 'missing_args' };
  try {
    const getResp = await axios.get(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}`,
      { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 10000 }
    );
    const user = getResp.data || {};
    const existing = Array.isArray(user.requiredActions) ? user.requiredActions : [];
    const merged = Array.from(new Set([...existing, ...actions]));
    await axios.put(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}`,
      { ...user, requiredActions: merged },
      { headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, timeout: 10000 }
    );
    return { updated: true, requiredActions: merged };
  } catch (err) {
    console.warn('[keycloakAdminService] setRequiredActions failed:', err.message);
    return { skipped: true, error: err.message };
  }
}

module.exports = {
  getKeycloakAdminToken,
  describeAdminAuthConfig,
  searchKeycloakUsers,
  findExistingKeycloakUser,
  deleteKeycloakUserById,
  deleteKeycloakUser,
  createUserWithPassword,
  assignRealmRole,
  setRequiredActions,
  KEYCLOAK_URL,
  KEYCLOAK_REALM,
};
