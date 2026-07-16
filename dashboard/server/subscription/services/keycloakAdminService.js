const axios = require('axios');

const KEYCLOAK_URL = process.env.KEYCLOAK_URL || 'https://keycloak.tiemac.com';
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM || 'TAAIBRealm';
const KEYCLOAK_ADMIN_CLIENT_ID = process.env.KEYCLOAK_ADMIN_CLIENT_ID || 'admin-cli';
const KEYCLOAK_ADMIN_CLIENT_SECRET = process.env.KEYCLOAK_ADMIN_CLIENT_SECRET;
const KEYCLOAK_ADMIN_USERNAME = process.env.KEYCLOAK_ADMIN_USERNAME || 'admin';
const KEYCLOAK_ADMIN_PASSWORD = process.env.KEYCLOAK_ADMIN_PASSWORD;

async function getKeycloakAdminToken() {
  try {
    // Prefer client_credentials when a confidential client secret is configured.
    if (KEYCLOAK_ADMIN_CLIENT_SECRET) {
      const resp = await axios.post(
        `${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token`,
        new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: KEYCLOAK_ADMIN_CLIENT_ID,
          client_secret: KEYCLOAK_ADMIN_CLIENT_SECRET,
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 }
      );
      return resp.data.access_token;
    }

    // Fallback: password grant (admin-cli + realm master admin user).
    if (KEYCLOAK_ADMIN_PASSWORD) {
      const resp = await axios.post(
        `${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token`,
        new URLSearchParams({
          grant_type: 'password',
          client_id: KEYCLOAK_ADMIN_CLIENT_ID,
          username: KEYCLOAK_ADMIN_USERNAME,
          password: KEYCLOAK_ADMIN_PASSWORD,
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 }
      );
      return resp.data.access_token;
    }

    return null;
  } catch (err) {
    console.warn('[keycloakAdminService] admin token failed:', err.message);
    return null;
  }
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

async function createUserWithPassword({ username, email, firstName, lastName, password, emailVerified = true }, adminToken) {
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
    { type: 'password', value: password, temporary: false },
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

module.exports = {
  getKeycloakAdminToken,
  findExistingKeycloakUser,
  deleteKeycloakUserById,
  deleteKeycloakUser,
  createUserWithPassword,
  assignRealmRole,
  KEYCLOAK_URL,
  KEYCLOAK_REALM,
};
