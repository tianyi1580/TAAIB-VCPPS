/**
 * Sync Mongo KeycloakResourceMapping catalog into Keycloak Authorization Services
 * (resources, scopes, role policies, resource permissions) for the configured client.
 *
 * Env:
 *   KEYCLOAK_AUTHZ_CLIENT_ID — confidential/resource-server client (default: taaib-vcpps)
 *   KEYCLOAK_URL / KEYCLOAK_REALM / KEYCLOAK_ADMIN_CLIENT_* — admin API access
 */
const axios = require('axios');
const KeycloakResourceMapping = require('../models/KeycloakResourceMapping');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const {
  getKeycloakAdminToken,
  KEYCLOAK_URL,
  KEYCLOAK_REALM,
} = require('./keycloakAdminService');

const AUTHZ_CLIENT_ID = process.env.KEYCLOAK_AUTHZ_CLIENT_ID || 'taaib-vcpps';

function authzBase(clientUuid) {
  return `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/clients/${clientUuid}/authz/resource-server`;
}

async function kcGet(url, token, params) {
  const resp = await axios.get(url, {
    headers: { Authorization: `Bearer ${token}` },
    params,
    timeout: 15000,
    validateStatus: () => true,
  });
  return resp;
}

async function kcPost(url, token, body) {
  return axios.post(url, body, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    timeout: 15000,
    validateStatus: () => true,
  });
}

async function kcPut(url, token, body) {
  return axios.put(url, body, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    timeout: 15000,
    validateStatus: () => true,
  });
}

async function resolveClientUuid(clientId, token) {
  const resp = await kcGet(
    `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/clients`,
    token,
    { clientId, max: 5 }
  );
  if (resp.status >= 400) throw new Error(`Client lookup failed (${resp.status})`);
  const match = (resp.data || []).find((c) => c.clientId === clientId);
  if (!match?.id) throw new Error(`Keycloak client '${clientId}' not found`);
  return match;
}

async function ensureAuthorizationEnabled(client, token) {
  if (client.authorizationServicesEnabled) return client;
  const updated = { ...client, authorizationServicesEnabled: true, serviceAccountsEnabled: true };
  const resp = await kcPut(
    `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/clients/${client.id}`,
    token,
    updated
  );
  if (resp.status >= 400) {
    throw new Error(`Failed to enable Authorization Services on ${client.clientId}: ${resp.status}`);
  }
  return { ...client, authorizationServicesEnabled: true };
}

async function listScopes(clientUuid, token) {
  const resp = await kcGet(`${authzBase(clientUuid)}/scope`, token, { max: 500 });
  if (resp.status >= 400) return [];
  return Array.isArray(resp.data) ? resp.data : [];
}

async function ensureScope(clientUuid, scopeName, token, scopeCache) {
  const existing = scopeCache.find((s) => s.name === scopeName);
  if (existing) return existing;
  const resp = await kcPost(`${authzBase(clientUuid)}/scope`, token, {
    name: scopeName,
    displayName: scopeName,
  });
  if (resp.status >= 400 && resp.status !== 409) {
    throw new Error(`Create scope '${scopeName}' failed: ${resp.status} ${JSON.stringify(resp.data)}`);
  }
  const refreshed = await listScopes(clientUuid, token);
  scopeCache.splice(0, scopeCache.length, ...refreshed);
  const created = scopeCache.find((s) => s.name === scopeName);
  if (!created) throw new Error(`Scope '${scopeName}' not found after create`);
  return created;
}

async function listResources(clientUuid, token) {
  const resp = await kcGet(`${authzBase(clientUuid)}/resource`, token, { max: 500, deep: true });
  if (resp.status >= 400) return [];
  return Array.isArray(resp.data) ? resp.data : [];
}

async function ensureResource(clientUuid, mapping, scopeObjs, token, resourceCache) {
  const name = mapping.keycloakResourceName;
  const scopePayload = scopeObjs.map((s) => ({ id: s.id, name: s.name }));
  const existing = resourceCache.find((r) => r.name === name);

  const body = {
    name,
    displayName: mapping.featureLabel || name,
    type: `urn:taaib:resource:${mapping.featureKey}`,
    scopes: scopePayload,
    attributes: {
      featureKey: [mapping.featureKey],
      planCodes: mapping.appliesToPlanCodes || [],
    },
  };

  if (existing?._id || existing?.id) {
    const id = existing._id || existing.id;
    const resp = await kcPut(`${authzBase(clientUuid)}/resource/${id}`, token, { ...body, _id: id, id });
    if (resp.status >= 400) {
      throw new Error(`Update resource '${name}' failed: ${resp.status}`);
    }
    return { id, name };
  }

  const resp = await kcPost(`${authzBase(clientUuid)}/resource`, token, body);
  if (resp.status >= 400 && resp.status !== 409) {
    throw new Error(`Create resource '${name}' failed: ${resp.status} ${JSON.stringify(resp.data)}`);
  }
  const refreshed = await listResources(clientUuid, token);
  resourceCache.splice(0, resourceCache.length, ...refreshed);
  const created = resourceCache.find((r) => r.name === name);
  return { id: created?._id || created?.id, name };
}

async function getRealmRole(roleName, token) {
  const resp = await kcGet(
    `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/roles/${encodeURIComponent(roleName)}`,
    token
  );
  if (resp.status >= 400) return null;
  return resp.data;
}

async function listPolicies(clientUuid, token) {
  const resp = await kcGet(`${authzBase(clientUuid)}/policy`, token, { max: 500, permission: false });
  if (resp.status >= 400) return [];
  return Array.isArray(resp.data) ? resp.data : [];
}

async function ensureRolePolicy(clientUuid, roleName, roleId, token, policyCache) {
  const policyName = `plan-role-${roleName}`;
  const existing = policyCache.find((p) => p.name === policyName);
  if (existing) return existing;

  const resp = await kcPost(`${authzBase(clientUuid)}/policy/role`, token, {
    name: policyName,
    description: `Allows realm role ${roleName}`,
    logic: 'POSITIVE',
    decisionStrategy: 'UNANIMOUS',
    roles: [{ id: roleId, required: false }],
  });
  if (resp.status >= 400 && resp.status !== 409) {
    throw new Error(`Create role policy '${policyName}' failed: ${resp.status}`);
  }
  const refreshed = await listPolicies(clientUuid, token);
  policyCache.splice(0, policyCache.length, ...refreshed);
  return policyCache.find((p) => p.name === policyName);
}

async function listPermissions(clientUuid, token) {
  const resp = await kcGet(`${authzBase(clientUuid)}/permission`, token, { max: 500 });
  if (resp.status >= 400) return [];
  return Array.isArray(resp.data) ? resp.data : [];
}

async function ensureResourcePermission(clientUuid, mapping, resourceId, policyIds, scopeIds, token, permCache) {
  const permName = `perm-${mapping.featureKey}`;
  const existing = permCache.find((p) => p.name === permName);
  const body = {
    name: permName,
    description: `Permission for ${mapping.featureLabel || mapping.featureKey}`,
    type: 'resource',
    logic: 'POSITIVE',
    decisionStrategy: 'AFFIRMATIVE',
    resources: [resourceId],
    policies: policyIds,
    scopes: scopeIds,
  };

  if (existing?.id) {
    const resp = await kcPut(
      `${authzBase(clientUuid)}/permission/resource/${existing.id}`,
      token,
      { ...body, id: existing.id }
    );
    if (resp.status >= 400) {
      throw new Error(`Update permission '${permName}' failed: ${resp.status}`);
    }
    return existing;
  }

  const resp = await kcPost(`${authzBase(clientUuid)}/permission/resource`, token, body);
  if (resp.status >= 400 && resp.status !== 409) {
    throw new Error(`Create permission '${permName}' failed: ${resp.status} ${JSON.stringify(resp.data)}`);
  }
  const refreshed = await listPermissions(clientUuid, token);
  permCache.splice(0, permCache.length, ...refreshed);
  return permCache.find((p) => p.name === permName);
}

async function planCodeToRoleName(planCode) {
  const plan = await SubscriptionPlan.findOne({ planCode });
  if (plan?.keycloakRoleName) return plan.keycloakRoleName;
  const fallback = {
    level0: 'level0',
    level1: 'level1',
    level2: 'level2',
    level3: 'level3',
    level4: 'level4',
    level5: 'level5',
    pilot: 'Pilot',
    full_scale: 'Full Scale',
  };
  return fallback[planCode] || planCode;
}

/**
 * Sync all active KeycloakResourceMapping rows into KC AuthZ.
 */
async function syncAllKeycloakAuthzMappings({ actorEmail } = {}) {
  const { describeAdminAuthConfig } = require('./keycloakAdminService');
  const authCfg = describeAdminAuthConfig();
  const token = await getKeycloakAdminToken();
  if (!token) {
    return {
      ok: false,
      skipped: true,
      reason: 'no_admin_token',
      message: authCfg.ready
        ? `Keycloak admin token request failed (mode: ${authCfg.mode}). Check KEYCLOAK_ADMIN_PASSWORD / Direct Access Grants on admin-cli.`
        : authCfg.message,
    };
  }

  let client = await resolveClientUuid(AUTHZ_CLIENT_ID, token);
  client = await ensureAuthorizationEnabled(client, token);
  const clientUuid = client.id;

  const scopeCache = await listScopes(clientUuid, token);
  const resourceCache = await listResources(clientUuid, token);
  const policyCache = await listPolicies(clientUuid, token);
  const permCache = await listPermissions(clientUuid, token);

  const mappings = await KeycloakResourceMapping.find({ isActive: true });
  const results = [];

  for (const mapping of mappings) {
    try {
      const scopeObjs = [];
      for (const scopeName of mapping.scopes || ['view']) {
        scopeObjs.push(await ensureScope(clientUuid, scopeName, token, scopeCache));
      }

      const resource = await ensureResource(clientUuid, mapping, scopeObjs, token, resourceCache);
      if (!resource.id) throw new Error('Resource id missing after upsert');

      const policyIds = [];
      for (const planCode of mapping.appliesToPlanCodes || []) {
        const roleName = await planCodeToRoleName(planCode);
        const realmRole = await getRealmRole(roleName, token);
        if (!realmRole?.id) {
          console.warn(`[keycloakAuthzSync] realm role missing: ${roleName}`);
          continue;
        }
        const policy = await ensureRolePolicy(clientUuid, roleName, realmRole.id, token, policyCache);
        if (policy?.id) policyIds.push(policy.id);
      }

      if (policyIds.length) {
        await ensureResourcePermission(
          clientUuid,
          mapping,
          resource.id,
          policyIds,
          scopeObjs.map((s) => s.id),
          token,
          permCache
        );
      }

      mapping.syncStatus = 'synced';
      mapping.lastSyncedToKeycloakAt = new Date();
      mapping.syncFailureReason = null;
      await mapping.save();

      results.push({ featureKey: mapping.featureKey, status: 'synced', resourceId: resource.id, policies: policyIds.length });
    } catch (err) {
      mapping.syncStatus = 'failed';
      mapping.syncFailureReason = err.message;
      await mapping.save().catch(() => {});
      results.push({ featureKey: mapping.featureKey, status: 'failed', error: err.message });
      console.warn(`[keycloakAuthzSync] ${mapping.featureKey}:`, err.message);
    }
  }

  const failed = results.filter((r) => r.status === 'failed').length;
  return {
    ok: failed === 0,
    clientId: AUTHZ_CLIENT_ID,
    clientUuid,
    synced: results.filter((r) => r.status === 'synced').length,
    failed,
    results,
    actorEmail: actorEmail || null,
  };
}

module.exports = {
  syncAllKeycloakAuthzMappings,
  AUTHZ_CLIENT_ID,
};
