#!/bin/bash
# From WebServer HOST. Uses kcadm INSIDE keycloak for profile update (avoids axios JSON 400).
# Then sets user attributes via server node with minimal payload.

set -euo pipefail

REALM=TAAIBRealm
USER_EMAIL="${USER_EMAIL:-developer@tiemac.com}"
GRAFANA_ORG_NAME="${GRAFANA_ORG_NAME:-marek}"

echo "=== 1) Patch user profile via kcadm (inside keycloak) ==="
docker exec keycloak bash -lc '
KCADM=/opt/keycloak/bin/kcadm.sh
REALM=TAAIBRealm
$KCADM get users/profile -r $REALM > /tmp/p.json
# Ensure policy enabled
$KCADM update users/profile -r $REALM -s unmanagedAttributePolicy=ENABLED
'

# Add managed attrs using a small node script that only sends required profile fields
cat > /tmp/kc-fix-profile.js << 'EOF'
const axios = require('axios');
const { getKeycloakAdminToken, KEYCLOAK_URL, KEYCLOAK_REALM } = require('/app/subscription/services/keycloakAdminService');

const USER_EMAIL = process.env.USER_EMAIL || 'developer@tiemac.com';
const GRAFANA_ORG_NAME = process.env.GRAFANA_ORG_NAME || 'marek';

function cleanProfile(p) {
  const attrs = (p.attributes || []).map((a) => {
    const out = {
      name: a.name,
      displayName: a.displayName || a.name,
      permissions: a.permissions || { view: ['admin'], edit: ['admin'] },
      multivalued: !!a.multivalued,
    };
    if (a.validations) out.validations = a.validations;
    if (a.required !== undefined) out.required = a.required;
    if (a.group) out.group = a.group;
    return out;
  });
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
      });
      console.log('will add', name);
    }
  }
  return {
    attributes: attrs,
    groups: p.groups || [],
    unmanagedAttributePolicy: 'ENABLED',
  };
}

(async () => {
  const token = await getKeycloakAdminToken();
  if (!token) throw new Error('no admin token');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const base = `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}`;

  const profileResp = await axios.get(`${base}/users/profile`, { headers, timeout: 15000 });
  const body = cleanProfile(profileResp.data || {});
  console.log('PUT profile attrs count', body.attributes.length);
  await axios.put(`${base}/users/profile`, body, { headers, timeout: 15000, transformRequest: [(d) => JSON.stringify(d)] });
  console.log('profile OK');

  const usersResp = await axios.get(`${base}/users`, {
    headers,
    params: { email: USER_EMAIL, exact: true, max: 1 },
    timeout: 10000,
  });
  const user = usersResp.data?.[0];
  if (!user) throw new Error('user not found');

  const payload = {
    username: user.username,
    email: user.email,
    firstName: user.firstName || '',
    lastName: user.lastName || '',
    enabled: user.enabled !== false,
    emailVerified: !!user.emailVerified,
    attributes: {
      grafana_org: [GRAFANA_ORG_NAME],
      grafana_role: ['Admin'],
    },
  };
  await axios.put(`${base}/users/${user.id}`, payload, {
    headers,
    timeout: 10000,
    transformRequest: [(d) => JSON.stringify(d)],
  });
  console.log('user attrs set');

  const check = await axios.get(`${base}/users/${user.id}`, { headers, timeout: 10000 });
  console.log('VERIFY', JSON.stringify(check.data.attributes || {}, null, 2));
})().catch((e) => {
  console.error('ERR', e.message, JSON.stringify(e.response?.data || {}));
  process.exit(1);
});
EOF

docker cp /tmp/kc-fix-profile.js taaib-vcpps-server-1:/app/kc-fix-profile.js
docker exec taaib-vcpps-server-1 node /app/kc-fix-profile.js
