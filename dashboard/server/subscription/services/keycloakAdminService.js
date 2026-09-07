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

  await setUserPassword(userId, password, adminToken, { temporary });

  return { userId };
}

async function setUserPassword(userId, password, adminToken, { temporary = false } = {}) {
  if (!userId || !password || !adminToken) throw new Error('Missing Keycloak password reset arguments');
  await axios.put(
    `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${userId}/reset-password`,
    { type: 'password', value: password, temporary: Boolean(temporary) },
    { headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, timeout: 10000 }
  );
  return { set: true, userId };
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

/** Deck path: /taaib/tenants/{tenantId}/grafana/{admin|editor|viewer} */
function grafanaGroupPath(tenantId, role = 'admin') {
  return `/taaib/tenants/${String(tenantId)}/grafana/${String(role).toLowerCase()}`;
}

/**
 * Ensure a Keycloak group exists by path (creates missing path segments).
 * Returns group id.
 */
async function ensureGroupByPath(groupPath, adminToken) {
  if (!adminToken || !groupPath) return { skipped: true, reason: 'missing_args' };
  const parts = String(groupPath).split('/').filter(Boolean);
  let parentId = null;
  let currentPath = '';

  for (const part of parts) {
    currentPath = `${currentPath}/${part}`;
    try {
      const listUrl = parentId
        ? `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/groups/${parentId}/children`
        : `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/groups`;
      const listResp = await axios.get(listUrl, {
        headers: { Authorization: `Bearer ${adminToken}` },
        params: parentId ? { max: 200 } : { search: part, exact: false, max: 100 },
        timeout: 10000,
      });
      const children = Array.isArray(listResp.data) ? listResp.data : [];
      let match = children.find((g) => g.name === part && (parentId ? true : String(g.path || '') === currentPath || g.name === part));
      if (!parentId) {
        // top-level search may return nested; prefer exact path
        match = children.find((g) => String(g.path || '') === currentPath) || children.find((g) => g.name === part && !g.path?.slice(1).includes('/'));
      }
      if (!match) {
        const createResp = await axios.post(
          parentId
            ? `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/groups/${parentId}/children`
            : `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/groups`,
          { name: part },
          { headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, timeout: 10000 }
        );
        const location = createResp.headers.location || createResp.headers.Location;
        parentId = location ? String(location).split('/').pop() : null;
        if (!parentId) {
          const again = await axios.get(listUrl, {
            headers: { Authorization: `Bearer ${adminToken}` },
            params: { max: 200 },
            timeout: 10000,
          });
          const found = (Array.isArray(again.data) ? again.data : []).find((g) => g.name === part);
          parentId = found?.id || null;
        }
      } else {
        parentId = match.id;
      }
    } catch (err) {
      console.warn('[keycloakAdminService] ensureGroupByPath failed at', currentPath, err.message);
      return { skipped: true, error: err.message, path: currentPath };
    }
  }
  return { groupId: parentId, path: groupPath };
}

async function addUserToGroup(keycloakUserId, groupId, adminToken) {
  if (!adminToken || !keycloakUserId || !groupId) return { skipped: true, reason: 'missing_args' };
  try {
    await axios.put(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}/groups/${groupId}`,
      {},
      { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 10000 }
    );
    return { added: true, keycloakUserId, groupId };
  } catch (err) {
    console.warn('[keycloakAdminService] addUserToGroup failed:', err.message);
    return { skipped: true, error: err.message };
  }
}

async function removeUserFromGroup(keycloakUserId, groupId, adminToken) {
  if (!adminToken || !keycloakUserId || !groupId) return { skipped: true, reason: 'missing_args' };
  try {
    const resp = await axios.delete(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}/groups/${groupId}`,
      { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 10000, validateStatus: (s) => s < 500 }
    );
    return { removed: resp.status === 204 || resp.status === 200, status: resp.status, groupId };
  } catch (err) {
    console.warn('[keycloakAdminService] removeUserFromGroup failed:', err.message);
    return { skipped: true, error: err.message };
  }
}

async function listUserGroups(keycloakUserId, adminToken) {
  if (!adminToken || !keycloakUserId) return [];
  try {
    const resp = await axios.get(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}/groups`,
      { headers: { Authorization: `Bearer ${adminToken}` }, params: { max: 200 }, timeout: 10000 }
    );
    return Array.isArray(resp.data) ? resp.data : [];
  } catch (err) {
    console.warn('[keycloakAdminService] listUserGroups failed:', err.message);
    return [];
  }
}

async function removeUserFromTenantGrafanaGroups(tenantId, keycloakUserId, adminToken) {
  if (!adminToken || !keycloakUserId || !tenantId) return { skipped: true, reason: 'missing_args' };
  const prefix = `/taaib/tenants/${String(tenantId)}/grafana/`;
  const groups = await listUserGroups(keycloakUserId, adminToken);
  const matches = groups.filter((g) => String(g.path || '').startsWith(prefix));
  const removed = [];
  for (const group of matches) {
    const result = await removeUserFromGroup(keycloakUserId, group.id, adminToken);
    if (result.removed) removed.push(group.path || group.id);
  }
  return { removed, count: removed.length };
}

/**
 * Keycloak 24+: custom attrs are dropped unless declared in User Profile (or unmanaged ENABLED).
 * Ensure grafana_org / grafana_role exist as managed attributes before writing them.
 */
async function ensureGrafanaUserProfileAttributes(adminToken) {
  if (!adminToken) return { skipped: true, reason: 'no_token' };
  try {
    const headers = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' };
    const url = `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/profile`;
    const getResp = await axios.get(url, { headers, timeout: 15000 });
    const profile = getResp.data || {};
    const attrs = Array.isArray(profile.attributes) ? [...profile.attributes] : [];
    const byName = new Map(attrs.map((a) => [a.name, a]));
    let changed = false;

    for (const [name, displayName] of [
      ['grafana_org', 'Grafana Org'],
      ['grafana_role', 'Grafana Role'],
    ]) {
      const existing = byName.get(name);
      if (!existing) {
        attrs.push({
          name,
          displayName,
          permissions: { view: ['admin', 'user'], edit: ['admin'] },
          multivalued: false,
        });
        changed = true;
        continue;
      }
      // Ensure admin can edit — otherwise Admin API silently drops values
      const edit = existing.permissions?.edit || [];
      if (!edit.includes('admin')) {
        existing.permissions = {
          view: Array.from(new Set([...(existing.permissions?.view || []), 'admin', 'user'])),
          edit: Array.from(new Set([...edit, 'admin'])),
        };
        changed = true;
      }
    }

    // Always force ENABLED — previous runs may have registered attr names while policy stayed DISABLED
    if (profile.unmanagedAttributePolicy !== 'ENABLED') {
      profile.unmanagedAttributePolicy = 'ENABLED';
      changed = true;
    }

    if (!changed) {
      return {
        updated: false,
        reason: 'already_configured',
        unmanagedAttributePolicy: profile.unmanagedAttributePolicy,
      };
    }

    const body = {
      ...profile,
      attributes: attrs,
      unmanagedAttributePolicy: 'ENABLED',
    };
    delete body.unmanagedAttributePolicyMetadata;

    const putResp = await axios.put(url, body, {
      headers,
      timeout: 15000,
      validateStatus: (s) => s < 500,
    });
    if (putResp.status >= 400) {
      console.warn('[keycloakAdminService] user profile PUT status', putResp.status, putResp.data);
      const policyOnly = await axios.put(
        url,
        { ...profile, unmanagedAttributePolicy: 'ENABLED' },
        { headers, timeout: 15000, validateStatus: (s) => s < 500 }
      );
      return {
        updated: policyOnly.status < 400,
        status: policyOnly.status,
        fallback: 'policy_only',
        errorBody: putResp.data,
      };
    }
    return { updated: true, status: putResp.status, unmanagedAttributePolicy: 'ENABLED' };
  } catch (err) {
    console.warn('[keycloakAdminService] ensureGrafanaUserProfileAttributes failed:', err.message, err.response?.data);
    return { skipped: true, error: err.message };
  }
}

/**
 * Set user attributes (grafana_org / grafana_role).
 */
async function setUserAttributes(keycloakUserId, attributes, adminToken) {
  if (!adminToken || !keycloakUserId || !attributes) return { skipped: true, reason: 'missing_args' };
  try {
    const profileResult = await ensureGrafanaUserProfileAttributes(adminToken);
    const getResp = await axios.get(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}`,
      { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 10000 }
    );
    const user = getResp.data || {};
    const merged = { ...(user.attributes || {}) };
    for (const [k, v] of Object.entries(attributes)) {
      merged[k] = Array.isArray(v) ? v : [String(v)];
    }

    // Writable fields only — echoing access/userProfileMetadata causes silent attr drops
    const putBody = {
      id: user.id,
      username: user.username,
      email: user.email,
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      enabled: user.enabled !== false,
      emailVerified: !!user.emailVerified,
      requiredActions: user.requiredActions || [],
      attributes: merged,
    };
    if (user.federationLink) putBody.federationLink = user.federationLink;

    const putResp = await axios.put(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}`,
      putBody,
      {
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        timeout: 10000,
        validateStatus: (s) => s < 500,
      }
    );
    if (putResp.status >= 400) {
      console.warn('[keycloakAdminService] setUserAttributes PUT failed', putResp.status, putResp.data);
      return { skipped: true, status: putResp.status, body: putResp.data, profileResult };
    }

    const verify = await axios.get(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}`,
      { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 10000 }
    );
    const saved = verify.data?.attributes || {};
    const ok = Object.keys(attributes).every((k) => Array.isArray(saved[k]) && saved[k].length);
    if (!ok) {
      console.warn(
        '[keycloakAdminService] setUserAttributes VERIFY empty — Keycloak dropped attrs',
        JSON.stringify(saved),
        'profileResult=',
        JSON.stringify(profileResult)
      );
      return { skipped: true, reason: 'attrs_dropped_by_keycloak', saved, profileResult };
    }
    console.log('[keycloakAdminService] setUserAttributes OK', JSON.stringify(saved));
    return { updated: true, keycloakUserId, attributes: saved, profileResult };
  } catch (err) {
    console.warn('[keycloakAdminService] setUserAttributes failed:', err.message, err.response?.data);
    return { skipped: true, error: err.message };
  }
}

/**
 * Phase 5: sync Keycloak tenant Grafana group + claims (admin/editor/viewer).
 * Removes stale tenant Grafana groups before adding the target group.
 */
async function syncTenantGrafanaIdentity(
  { tenantId, keycloakUserId, grafanaOrgName, grafanaGroupRole = 'admin', grafanaRole = 'Admin' },
  adminToken
) {
  if (!adminToken) {
    adminToken = await getKeycloakAdminToken();
  }
  if (!adminToken || !keycloakUserId || !tenantId || !grafanaOrgName || !grafanaGroupRole) {
    return { skipped: true, reason: 'missing_args' };
  }
  const removedGroups = await removeUserFromTenantGrafanaGroups(tenantId, keycloakUserId, adminToken);
  const path = grafanaGroupPath(tenantId, grafanaGroupRole);
  const group = await ensureGroupByPath(path, adminToken);
  let groupResult = { skipped: true };
  if (group.groupId) {
    groupResult = await addUserToGroup(keycloakUserId, group.groupId, adminToken);
  }
  const attrResult = await setUserAttributes(
    keycloakUserId,
    { grafana_org: [grafanaOrgName], grafana_role: [grafanaRole] },
    adminToken
  );
  return { path, group, groupResult, attrResult, removedGroups };
}

/**
 * Deck identity: group + grafana_org/grafana_role claims for a tenant admin.
 */
async function ensureTenantGrafanaIdentity({ tenantId, keycloakUserId, grafanaOrgName, grafanaRole = 'Admin' }, adminToken) {
  const groupRole = String(grafanaRole).toLowerCase();
  const normalizedGroupRole = groupRole === 'editor' || groupRole === 'viewer' ? groupRole : 'admin';
  return syncTenantGrafanaIdentity(
    {
      tenantId,
      keycloakUserId,
      grafanaOrgName,
      grafanaGroupRole: normalizedGroupRole,
      grafanaRole,
    },
    adminToken
  );
}

async function clearTenantGrafanaIdentity({ tenantId, keycloakUserId }, adminToken) {
  if (!adminToken) {
    adminToken = await getKeycloakAdminToken();
  }
  if (!adminToken || !keycloakUserId || !tenantId) return { skipped: true, reason: 'missing_args' };
  const removedGroups = await removeUserFromTenantGrafanaGroups(tenantId, keycloakUserId, adminToken);
  const getResp = await axios.get(
    `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}`,
    { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 10000 }
  );
  const user = getResp.data || {};
  const merged = { ...(user.attributes || {}) };
  delete merged.grafana_org;
  delete merged.grafana_role;
  const putBody = {
    id: user.id,
    username: user.username,
    email: user.email,
    firstName: user.firstName || '',
    lastName: user.lastName || '',
    enabled: user.enabled !== false,
    emailVerified: !!user.emailVerified,
    requiredActions: user.requiredActions || [],
    attributes: merged,
  };
  if (user.federationLink) putBody.federationLink = user.federationLink;
  const putResp = await axios.put(
    `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}`,
    putBody,
    {
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      timeout: 10000,
      validateStatus: (s) => s < 500,
    }
  );
  return {
    cleared: putResp.status < 400,
    status: putResp.status,
    removedGroups,
  };
}

module.exports = {
  getKeycloakAdminToken,
  describeAdminAuthConfig,
  searchKeycloakUsers,
  findExistingKeycloakUser,
  deleteKeycloakUserById,
  deleteKeycloakUser,
  createUserWithPassword,
  setUserPassword,
  assignRealmRole,
  setRequiredActions,
  grafanaGroupPath,
  ensureGroupByPath,
  addUserToGroup,
  removeUserFromGroup,
  listUserGroups,
  removeUserFromTenantGrafanaGroups,
  setUserAttributes,
  ensureGrafanaUserProfileAttributes,
  syncTenantGrafanaIdentity,
  ensureTenantGrafanaIdentity,
  clearTenantGrafanaIdentity,
  KEYCLOAK_URL,
  KEYCLOAK_REALM,
};
