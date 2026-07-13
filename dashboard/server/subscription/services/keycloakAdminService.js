const axios = require('axios');

const KEYCLOAK_URL = process.env.KEYCLOAK_URL || 'https://keycloak.tiemac.com';
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM || 'TAAIBRealm';
const KEYCLOAK_ADMIN_CLIENT_ID = process.env.KEYCLOAK_ADMIN_CLIENT_ID || 'admin-cli';
const KEYCLOAK_ADMIN_CLIENT_SECRET = process.env.KEYCLOAK_ADMIN_CLIENT_SECRET;

async function getKeycloakAdminToken() {
  if (!KEYCLOAK_ADMIN_CLIENT_SECRET) return null;
  try {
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
  } catch (err) {
    console.warn('[keycloakAdminService] admin token failed:', err.message);
    return null;
  }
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

module.exports = { getKeycloakAdminToken, createUserWithPassword, KEYCLOAK_URL, KEYCLOAK_REALM };
