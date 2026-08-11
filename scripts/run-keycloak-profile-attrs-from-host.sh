#!/bin/bash
# From WebServer HOST (not inside keycloak) — uses server container (has node+axios).
# Adds managed User Profile attrs + sets grafana_org/grafana_role on developer.

set -euo pipefail

cat > /tmp/kc-profile-attrs.js << 'EOF'
const axios = require('axios');
const { getKeycloakAdminToken, KEYCLOAK_URL, KEYCLOAK_REALM } = require('/app/subscription/services/keycloakAdminService');

const USER_EMAIL = process.env.USER_EMAIL || 'developer@tiemac.com';
const GRAFANA_ORG_NAME = process.env.GRAFANA_ORG_NAME || 'marek';

(async () => {
  const token = await getKeycloakAdminToken();
  if (!token) throw new Error('no admin token');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const base = `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}`;

  const profileResp = await axios.get(`${base}/users/profile`, { headers, timeout: 15000 });
  const profile = profileResp.data || {};
  const attrs = Array.isArray(profile.attributes) ? profile.attributes : [];
  const names = new Set(attrs.map((a) => a.name));
  for (const [name, displayName] of [
    ['grafana_org', 'Grafana Org'],
    ['grafana_role', 'Grafana Role'],
  ]) {
    if (!names.has(name)) {
      attrs.push({
        name,
        displayName,
        permissions: { view: ['admin', 'user'], edit: ['admin'] },
        multivalued: false,
        required: false,
      });
      console.log('added profile attr', name);
    } else {
      console.log('profile attr exists', name);
    }
  }
  profile.attributes = attrs;
  profile.unmanagedAttributePolicy = 'ENABLED';
  await axios.put(`${base}/users/profile`, profile, { headers, timeout: 15000 });
  console.log('user profile updated');

  const usersResp = await axios.get(`${base}/users`, {
    headers,
    params: { email: USER_EMAIL, exact: true, max: 1 },
    timeout: 10000,
  });
  const user = usersResp.data?.[0];
  if (!user) throw new Error('user not found: ' + USER_EMAIL);
  console.log('user', user.id, user.email);

  await axios.put(
    `${base}/users/${user.id}`,
    {
      id: user.id,
      username: user.username,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      enabled: user.enabled,
      emailVerified: user.emailVerified,
      attributes: {
        ...(user.attributes || {}),
        grafana_org: [GRAFANA_ORG_NAME],
        grafana_role: ['Admin'],
      },
    },
    { headers, timeout: 10000 }
  );
  console.log('attributes set');

  const check = await axios.get(`${base}/users/${user.id}`, {
    headers,
    params: { userProfileMetadata: false },
    timeout: 10000,
  });
  console.log('VERIFY attributes:', JSON.stringify(check.data.attributes || {}, null, 2));
})().catch((e) => {
  console.error('ERR', e.message, e.response?.data);
  process.exit(1);
});
EOF

docker cp /tmp/kc-profile-attrs.js taaib-vcpps-server-1:/app/kc-profile-attrs.js
docker exec taaib-vcpps-server-1 node /app/kc-profile-attrs.js
