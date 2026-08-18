const axios = require('axios');
const configService = require('./configService');
const { writeAudit } = require('./auditService');
const { getKeycloakAdminToken, ensureTenantGrafanaIdentity } = require('./keycloakAdminService');
const GrafanaProvisioningOutbox = require('../models/GrafanaProvisioningOutbox');
const GrafanaTenantProvisioning = require('../models/GrafanaTenantProvisioning');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');

const KEYCLOAK_URL = (process.env.KEYCLOAK_URL || 'https://keycloak.tiemac.com').replace(/\/$/, '');
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM || 'TAAIBRealm';

const GRAFANA_URL = (process.env.GRAFANA_URL || 'https://grafana.tiemac.com').replace(/\/$/, '');

async function getGrafanaAuth() {
  const adminUser = await configService.getConfig('grafana_admin_user') || process.env.GRAFANA_ADMIN_USER;
  // Prefer GRAFANA_ADMIN_PASSWORD (compose/.env); keep GRAFANA_ADMIN_PASS as legacy alias
  const adminPass =
    (await configService.getConfig('grafana_admin_pass')) ||
    process.env.GRAFANA_ADMIN_PASSWORD ||
    process.env.GRAFANA_ADMIN_PASS;
  if (!adminUser || !adminPass) return null;
  return { username: adminUser, password: adminPass };
}

/** Spec 5.4: taaib-provisioner-{tenantIdShort} */
function tenantIdShort(tenantId) {
  return String(tenantId || '').replace(/[^a-fA-F0-9]/g, '').slice(0, 8) || 'unknown';
}

function grafanaSaName(tenantId) {
  return `taaib-provisioner-${tenantIdShort(tenantId)}`;
}

function grafanaSaTokenConfigKey(tenantId) {
  return `grafana_sa_token_${String(tenantId)}`;
}

/**
 * HTTP opts for Grafana. Bootstrap uses Basic Auth; steady-state uses org SA Bearer.
 * Never log creds/token.
 */
function grafanaHttpOpts(creds, orgId) {
  const headers = {};
  if (orgId != null && orgId !== '') headers['X-Grafana-Org-Id'] = String(orgId);
  const opts = { timeout: 10000, headers, validateStatus: (s) => s < 500 };
  if (creds?.token) {
    headers.Authorization = `Bearer ${creds.token}`;
  } else if (creds?.username && creds?.password) {
    opts.auth = { username: creds.username, password: creds.password };
  }
  return opts;
}

/**
 * Spec FR-005 / step 6: org-scoped service account. Token stored encrypted via configService.
 * Returns token in memory for the current tick only — never persist it on GrafanaTenantProvisioning.
 */
async function ensureTenantServiceAccount(orgId, tenantId, bootstrapAuth) {
  if (!orgId || !tenantId || !bootstrapAuth) {
    return { skipped: true, reason: 'missing_args' };
  }
  const name = grafanaSaName(tenantId);
  const tokenName = `${name}-token`;
  const configKey = grafanaSaTokenConfigKey(tenantId);
  const opts = grafanaHttpOpts(bootstrapAuth, orgId);

  try {
    let serviceAccountId = null;
    const search = await axios.get(`${GRAFANA_URL}/api/serviceaccounts/search`, {
      ...opts,
      params: { query: name, perpage: 50 },
    });
    const list = Array.isArray(search.data?.serviceAccounts) ? search.data.serviceAccounts : [];
    const existing = list.find((sa) => sa.name === name);
    if (existing?.id) {
      serviceAccountId = existing.id;
    } else {
      const created = await axios.post(
        `${GRAFANA_URL}/api/serviceaccounts`,
        { name, role: 'Admin', isDisabled: false },
        opts
      );
      if (created.status >= 400) {
        console.warn('[grafanaService] service account create failed', created.status, created.data?.message || created.data);
        return { skipped: true, status: created.status, error: created.data?.message || 'sa_create_failed', name };
      }
      serviceAccountId = created.data?.id || created.data?.serviceAccountId;
    }

    if (!serviceAccountId) {
      return { skipped: true, reason: 'no_service_account_id', name };
    }

    const stored = await configService.getConfig(configKey);
    if (stored) {
      return {
        serviceAccountId,
        serviceAccountName: name,
        token: stored,
        tokenStored: true,
        created: !existing,
        configKey,
      };
    }

    // Token lost after create: delete our named token if present, then issue a new one (spec 6.2)
    const tokensResp = await axios.get(`${GRAFANA_URL}/api/serviceaccounts/${serviceAccountId}/tokens`, opts);
    const tokens = Array.isArray(tokensResp.data) ? tokensResp.data : [];
    for (const t of tokens) {
      if (t?.name === tokenName && t.id) {
        await axios.delete(`${GRAFANA_URL}/api/serviceaccounts/${serviceAccountId}/tokens/${t.id}`, opts);
      }
    }

    const tokenResp = await axios.post(
      `${GRAFANA_URL}/api/serviceaccounts/${serviceAccountId}/tokens`,
      { name: tokenName },
      opts
    );
    const token = tokenResp.data?.key || tokenResp.data?.token;
    if (tokenResp.status >= 400 || !token) {
      console.warn('[grafanaService] service account token create failed', tokenResp.status);
      return {
        skipped: true,
        serviceAccountId,
        serviceAccountName: name,
        error: 'sa_token_create_failed',
        status: tokenResp.status,
      };
    }

    await configService.setConfig(configKey, token, {
      adminEmail: 'system:grafana-worker',
      configType: 'general',
      description: `Grafana org service-account token for tenant ${tenantId} (never log)`,
      isSensitive: true,
    });

    console.log(`[grafanaService] org service account ready org=${orgId} sa=${serviceAccountId} name=${name}`);
    return {
      serviceAccountId,
      serviceAccountName: name,
      token,
      tokenStored: true,
      created: true,
      configKey,
    };
  } catch (err) {
    console.warn('[grafanaService] ensureTenantServiceAccount error (non-blocking):', err.message);
    return { skipped: true, error: err.message, name };
  }
}

async function findOrgByName(name, auth) {
  try {
    const resp = await axios.get(`${GRAFANA_URL}/api/orgs/name/${encodeURIComponent(name)}`, {
      auth,
      timeout: 10000,
      validateStatus: (s) => s < 500,
    });
    if (resp.status === 200) return resp.data;
  } catch {
    /* ignore */
  }
  return null;
}

async function createTenantOrg(tenant, actorEmail) {
  const auth = await getGrafanaAuth();
  if (!auth) {
    console.log('[grafanaService] Grafana not configured — skipping org creation');
    return { skipped: true, reason: 'grafana_not_configured' };
  }
  try {
    const existing = await findOrgByName(tenant.displayName, auth);
    if (existing?.id) {
      return { orgId: existing.id, created: false, existing: true };
    }
    const resp = await axios.post(`${GRAFANA_URL}/api/orgs`, { name: tenant.displayName }, { auth, timeout: 10000 });
    const orgId = resp.data.orgId || resp.data.id;
    await writeAudit({
      tenantId: tenant._id,
      actorEmail,
      actionType: 'grafana.org_created',
      targetEntityType: 'subscription_tenant',
      targetEntityId: String(tenant._id),
      summary: `Grafana org created: ${orgId}`,
    });
    return { orgId, created: true };
  } catch (err) {
    if (err.response?.status === 409) {
      const existing = await findOrgByName(tenant.displayName, auth);
      return { orgId: existing?.id, skipped: true, reason: 'already_exists' };
    }
    console.warn('[grafanaService] Grafana org creation error (non-blocking):', err.message);
    return { skipped: true, error: err.message };
  }
}

async function ensureTenantTeam(orgId, teamName, creds) {
  try {
    const opts = grafanaHttpOpts(creds, orgId);
    const list = await axios.get(`${GRAFANA_URL}/api/teams/search`, {
      ...opts,
      params: { name: teamName },
    });
    const existing = Array.isArray(list.data?.teams) ? list.data.teams.find((t) => t.name === teamName) : null;
    if (existing?.id) return { teamId: existing.id, created: false };

    const resp = await axios.post(
      `${GRAFANA_URL}/api/teams`,
      { name: teamName, orgId },
      opts
    );
    return { teamId: resp.data?.teamId || resp.data?.id, created: true };
  } catch (err) {
    console.warn('[grafanaService] team create skipped:', err.message);
    return { teamId: null, error: err.message };
  }
}

/**
 * Ensure a tenant folder + starter dashboard mapping in the org.
 */
async function ensureTenantFolderAndDashboard(orgId, tenantName, creds) {
  const folderTitle = `${tenantName} Dashboards`;
  const opts = grafanaHttpOpts(creds, orgId);
  let folderUid = null;
  try {
    const folders = await axios.get(`${GRAFANA_URL}/api/folders`, opts);
    const existing = Array.isArray(folders.data) ? folders.data.find((f) => f.title === folderTitle) : null;
    if (existing?.uid) {
      folderUid = existing.uid;
    } else {
      const created = await axios.post(
        `${GRAFANA_URL}/api/folders`,
        { title: folderTitle },
        opts
      );
      folderUid = created.data?.uid || null;
    }
  } catch (err) {
    console.warn('[grafanaService] folder ensure skipped:', err.message);
  }

  let dashboardUid = null;
  if (folderUid) {
    try {
      const dash = await axios.post(
        `${GRAFANA_URL}/api/dashboards/db`,
        {
          dashboard: {
            id: null,
            uid: null,
            title: `${tenantName} Overview`,
            tags: ['vcpps', 'tenant'],
            timezone: 'browser',
            schemaVersion: 38,
            version: 0,
            panels: [],
          },
          folderUid,
          overwrite: false,
          message: 'vCPPS tenant provisioning',
        },
        opts
      );
      dashboardUid = dash.data?.uid || null;
    } catch (err) {
      // Dashboard may already exist on retries
      console.warn('[grafanaService] dashboard ensure skipped:', err.message);
    }
  }

  return { folderUid, dashboardUid };
}

/**
 * Add a Grafana user to a tenant org as Admin.
 * Tries email and username (login). User must already exist in Grafana
 * (created on first Keycloak OAuth login) — if not, returns skipped.
 * On success, removes the user from Main Org (id=1) so they are tenant-isolated.
 */
async function ensureUserInOrg(orgId, userEmail, role = 'Admin', auth) {
  if (!orgId || !userEmail) return { skipped: true, reason: 'missing_args' };
  const email = String(userEmail).trim();
  const loginGuess = email.includes('@') ? email.split('@')[0] : email;
  const candidates = [...new Set([email, loginGuess].filter(Boolean))];

  try {
    let grafanaUserId = null;
    let matchedLogin = null;
    for (const candidate of candidates) {
      const lookupResp = await axios.get(`${GRAFANA_URL}/api/users/lookup`, {
        auth,
        timeout: 10000,
        params: { loginOrEmail: candidate },
        validateStatus: (s) => s < 500,
      });
      if (lookupResp.status === 200 && lookupResp.data?.id) {
        grafanaUserId = lookupResp.data.id;
        matchedLogin = candidate;
        break;
      }
    }

    if (!grafanaUserId) {
      console.log(`[grafanaService] ensureUserInOrg: Grafana user not found yet for ${candidates.join('|')} (login once via Keycloak first)`);
      return { skipped: true, reason: 'grafana_user_not_yet_created', orgId, candidates };
    }

    // Add to org — try matched login/email first, then other candidates
    let lastStatus = null;
    let lastBody = null;
    let addedVia = null;
    for (const candidate of [matchedLogin, ...candidates].filter(Boolean)) {
      const addResp = await axios.post(
        `${GRAFANA_URL}/api/orgs/${orgId}/users`,
        { loginOrEmail: candidate, role },
        { auth, timeout: 10000, validateStatus: (s) => s < 500 }
      );
      lastStatus = addResp.status;
      lastBody = addResp.data;
      // 200 = added, 409 = already member
      if (addResp.status === 200 || addResp.status === 409) {
        addedVia = candidate;
        console.log(`[grafanaService] ensureUserInOrg: org=${orgId} user=${candidate} status=${addResp.status}`);
        break;
      }
    }

    if (!addedVia) {
      console.warn(`[grafanaService] ensureUserInOrg failed org=${orgId} status=${lastStatus}`, lastBody);
      return { skipped: true, reason: 'add_failed', status: lastStatus, body: lastBody, orgId };
    }

    // Isolate: remove from Main Org (1) if present — tenants must not share Main Org
    const removedFromMain = await removeUserFromOrg(1, grafanaUserId, auth);

    return {
      added: lastStatus === 200,
      alreadyMember: lastStatus === 409,
      grafanaUserId,
      orgId,
      role,
      loginOrEmail: addedVia,
      removedFromMainOrg: removedFromMain,
    };
  } catch (err) {
    console.warn('[grafanaService] ensureUserInOrg error (non-blocking):', err.message);
    return { skipped: true, error: err.message };
  }
}

/** Remove Grafana user from an org. Best-effort; 404 = already gone. */
async function removeUserFromOrg(orgId, grafanaUserId, auth) {
  if (!orgId || !grafanaUserId) return { skipped: true };
  // Never remove admin (userId 1) from Main Org via this helper in bulk flows — only tenant users
  try {
    const resp = await axios.delete(`${GRAFANA_URL}/api/orgs/${orgId}/users/${grafanaUserId}`, {
      auth,
      timeout: 10000,
      validateStatus: (s) => s < 500,
    });
    console.log(`[grafanaService] removeUserFromOrg org=${orgId} user=${grafanaUserId} status=${resp.status}`);
    return { removed: resp.status === 200, status: resp.status, body: resp.data };
  } catch (err) {
    console.warn('[grafanaService] removeUserFromOrg error (non-blocking):', err.message);
    return { skipped: true, error: err.message };
  }
}

/**
 * Deck identity layer: Keycloak group + grafana_org/grafana_role attributes.
 * Grafana membership is reconciled separately (ensureUserInOrg) after first login.
 */
async function setKeycloakGrafanaAttributes(keycloakUserId, grafanaOrgName, grafanaRole = 'Admin', tenantId = null) {
  if (!keycloakUserId) return { skipped: true, reason: 'no_keycloak_user_id' };
  try {
    const adminToken = await getKeycloakAdminToken();
    if (!adminToken) return { skipped: true, reason: 'no_admin_token' };
    if (tenantId) {
      const result = await ensureTenantGrafanaIdentity(
        { tenantId, keycloakUserId, grafanaOrgName, grafanaRole },
        adminToken
      );
      console.log('[grafanaService] Keycloak identity:', JSON.stringify(result));
      return result;
    }
    const { setUserAttributes } = require('./keycloakAdminService');
    return setUserAttributes(
      keycloakUserId,
      { grafana_org: [grafanaOrgName], grafana_role: [grafanaRole] },
      adminToken
    );
  } catch (err) {
    console.warn('[grafanaService] setKeycloakGrafanaAttributes error (non-blocking):', err.message);
    return { skipped: true, error: err.message };
  }
}

/**
 * Deck: reconcile Grafana org membership for READY tenants (after Keycloak login creates the user).
 */
async function reconcileReadyTenantMemberships({ limit = 20 } = {}) {
  const auth = await getGrafanaAuth();
  if (!auth) return { skipped: true, reason: 'grafana_not_configured' };

  const ready = await GrafanaTenantProvisioning.find({ status: 'READY', grafanaOrgId: { $exists: true, $ne: null } })
    .sort({ updatedAt: 1 })
    .limit(limit);

  const results = { checked: 0, added: 0, skipped: 0, errors: 0 };

  for (const state of ready) {
    results.checked += 1;
    try {
      const primaryUser = await SubscriptionTenantUser.findOne({
        tenantId: state.tenantId,
        isPrimaryContact: true,
      }).select('userEmail keycloakUserId');
      if (!primaryUser?.userEmail) {
        results.skipped += 1;
        continue;
      }

      const memberResult = await ensureUserInOrg(state.grafanaOrgId, primaryUser.userEmail, 'Admin', auth);
      if (memberResult.added) results.added += 1;
      else if (memberResult.alreadyMember) results.alreadyMember = (results.alreadyMember || 0) + 1;
      else results.skipped += 1;

      // Keycloak identity: always ensure group; attrs best-effort (deck groups are primary)
      let kcUserId = primaryUser.keycloakUserId || null;
      if (!kcUserId) {
        const adminToken = await getKeycloakAdminToken();
        if (adminToken) {
          const resp = await axios.get(`${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users`, {
            params: { email: primaryUser.userEmail, exact: true, max: 1 },
            headers: { Authorization: `Bearer ${adminToken}` },
            timeout: 10000,
          });
          kcUserId = Array.isArray(resp.data) && resp.data[0]?.id ? resp.data[0].id : null;
          if (kcUserId) {
            await SubscriptionTenantUser.updateOne({ _id: primaryUser._id }, { $set: { keycloakUserId: kcUserId } });
          }
        }
      }
      // Retry KC attrs until they stick; groups alone must not permanently stop attr retries
      const needKcSync =
        memberResult.added ||
        !state.details?.kcGroupOk ||
        !state.details?.kcAttrsOk;
      if (kcUserId && needKcSync) {
        const kcResult = await setKeycloakGrafanaAttributes(
          kcUserId,
          state.grafanaOrgName || 'unknown',
          'Admin',
          state.tenantId
        );
        const attrsOk = !!(kcResult?.attrResult?.updated || kcResult?.updated);
        const groupOk = !!(
          kcResult?.groupResult?.added ||
          kcResult?.groupResult?.alreadyMember ||
          kcResult?.group?.groupId
        );
        await GrafanaTenantProvisioning.updateOne(
          { _id: state._id },
          {
            $set: {
              'details.kcIdentityOk': !!(attrsOk || groupOk),
              'details.kcAttrsOk': attrsOk,
              'details.kcGroupOk': groupOk,
              'details.kcAttrReason': kcResult?.attrResult?.reason || kcResult?.attrResult?.error || null,
            },
          }
        );
      }

      // Phase 2 leftover: backfill org-scoped service account for tenants provisioned before SA existed
      if (!state.grafanaServiceAccountId || !state.details?.saOk) {
        const saResult = await ensureTenantServiceAccount(state.grafanaOrgId, state.tenantId, auth);
        if (saResult.serviceAccountId || saResult.tokenStored) {
          await GrafanaTenantProvisioning.updateOne(
            { _id: state._id },
            {
              $set: {
                grafanaServiceAccountId: saResult.serviceAccountId ? String(saResult.serviceAccountId) : state.grafanaServiceAccountId,
                grafanaServiceAccountName: saResult.serviceAccountName || state.grafanaServiceAccountName,
                'details.saOk': !!saResult.tokenStored,
                'details.saTokenRef': saResult.configKey || grafanaSaTokenConfigKey(state.tenantId),
                'details.saError': saResult.error || null,
              },
            }
          );
        } else if (saResult.error) {
          await GrafanaTenantProvisioning.updateOne(
            { _id: state._id },
            { $set: { 'details.saError': saResult.error, 'details.saOk': false } }
          );
        }
      }
    } catch (err) {
      results.errors += 1;
      console.warn('[grafanaService] reconcile membership failed:', err.message);
    }
  }
  return results;
}


async function suspendTenantGrafanaAccess(tenant, actorEmail) {
  const auth = await getGrafanaAuth();
  const state = await GrafanaTenantProvisioning.findOne({ tenantId: tenant._id });
  let orgId = state?.grafanaOrgId;

  if (!auth) {
    await writeAudit({
      tenantId: tenant._id,
      actorEmail,
      actionType: 'grafana.access_suspended',
      targetEntityType: 'subscription_tenant',
      targetEntityId: String(tenant._id),
      summary: 'Grafana suspend skipped — not configured',
    });
    return { suspended: false, reason: 'grafana_not_configured' };
  }

  if (!orgId) {
    const org = await findOrgByName(tenant.displayName, auth);
    orgId = org?.id;
  }

  let disabledUsers = 0;
  if (orgId) {
    try {
      const usersResp = await axios.get(`${GRAFANA_URL}/api/orgs/${orgId}/users`, {
        auth,
        timeout: 10000,
        validateStatus: (s) => s < 500,
      });
      const users = Array.isArray(usersResp.data) ? usersResp.data : [];
      for (const u of users) {
        if (!u.userId && !u.userID) continue;
        const userId = u.userId || u.userID;
        // Soft-disable: remove from org (cannot delete admin users)
        try {
          await axios.delete(`${GRAFANA_URL}/api/orgs/${orgId}/users/${userId}`, {
            auth,
            timeout: 10000,
            validateStatus: (s) => s < 500,
          });
          disabledUsers += 1;
        } catch {
          /* ignore per-user failures */
        }
      }
    } catch (err) {
      console.warn('[grafanaService] suspend users failed:', err.message);
    }
  }

  if (state) {
    state.status = 'SUSPENDED';
    state.lastError = null;
    await state.save();
  }

  await writeAudit({
    tenantId: tenant._id,
    actorEmail,
    actionType: 'grafana.access_suspended',
    targetEntityType: 'subscription_tenant',
    targetEntityId: String(tenant._id),
    summary: `Grafana access suspended (org=${orgId || 'n/a'}, usersRemoved=${disabledUsers})`,
  });
  return { suspended: true, orgId, disabledUsers };
}

/**
 * Process pending Grafana outbox events: create org + default team, mark READY.
 */
async function processGrafanaOutboxBatch({ limit = 10 } = {}) {
  const auth = await getGrafanaAuth();
  const pending = await GrafanaProvisioningOutbox.find({ status: 'pending' })
    .sort({ createdAt: 1 })
    .limit(limit);

  const results = { processed: 0, failed: 0, skipped: 0 };

  for (const event of pending) {
    try {
      event.status = 'processing';
      await event.save();

      const tenant = await SubscriptionTenant.findById(event.tenantId);
      if (!tenant) {
        event.status = 'failed';
        event.lastError = 'tenant_not_found';
        await event.save();
        results.failed += 1;
        continue;
      }

      if (!auth) {
        event.status = 'pending';
        event.lastError = 'grafana_not_configured';
        await event.save();
        results.skipped += 1;
        continue;
      }

      const orgResult = await createTenantOrg(tenant, 'system:grafana-worker');
      const orgId = orgResult.orgId;
      let teamId = null;
      let folderUid = null;
      let dashboardUid = null;
      let saResult = { skipped: true };
      if (orgId) {
        // Spec FR-005: create org SA with bootstrap, then provision resources with org-scoped token
        saResult = await ensureTenantServiceAccount(orgId, tenant._id, auth);
        const orgCreds = saResult.token ? { token: saResult.token } : auth;
        const team = await ensureTenantTeam(orgId, `${tenant.displayName} Editors`, orgCreds);
        teamId = team.teamId || null;
        const mapping = await ensureTenantFolderAndDashboard(orgId, tenant.displayName, orgCreds);
        folderUid = mapping.folderUid || null;
        dashboardUid = mapping.dashboardUid || null;

        // Add primary tenant user to Grafana org as Admin + set Keycloak claims
        try {
          const primaryUser = await SubscriptionTenantUser.findOne({
            tenantId: tenant._id,
            isPrimaryContact: true,
          }).select('userEmail keycloakUserId');

          if (primaryUser?.userEmail) {
            const memberResult = await ensureUserInOrg(orgId, primaryUser.userEmail, 'Admin', auth);
            console.log('[grafanaService] ensureUserInOrg result:', JSON.stringify(memberResult));
          }

          // Resolve keycloakUserId — stored on new accounts, may be missing on legacy accounts
          let kcUserId = primaryUser?.keycloakUserId || null;
          if (!kcUserId && primaryUser?.userEmail) {
            try {
              const adminToken = await getKeycloakAdminToken();
              if (adminToken) {
                const resp = await axios.get(
                  `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users`,
                  {
                    params: { email: primaryUser.userEmail, exact: true, max: 1 },
                    headers: { Authorization: `Bearer ${adminToken}` },
                    timeout: 10000,
                  }
                );
                kcUserId = Array.isArray(resp.data) && resp.data[0]?.id ? resp.data[0].id : null;
                if (kcUserId) {
                  // Backfill for future calls
                  await primaryUser.constructor.updateOne(
                    { _id: primaryUser._id },
                    { $set: { keycloakUserId: kcUserId } }
                  );
                }
              }
            } catch (lookupErr) {
              console.warn('[grafanaService] KC user lookup failed (non-blocking):', lookupErr.message);
            }
          }

          if (kcUserId) {
            await setKeycloakGrafanaAttributes(kcUserId, tenant.displayName, 'Admin', tenant._id);
          }
          console.log(
            `[grafanaService] user membership set tenant=${tenant._id} org=${orgId} email=${primaryUser?.userEmail || 'n/a'}`
          );
        } catch (memberErr) {
          console.warn('[grafanaService] user membership setup failed (non-blocking):', memberErr.message);
        }
      }

      await GrafanaTenantProvisioning.findOneAndUpdate(
        { tenantId: tenant._id },
        {
          $set: {
            companyId: event.companyId,
            status: orgId ? 'READY' : 'FAILED_RETRYABLE',
            grafanaOrgId: orgId ? String(orgId) : undefined,
            grafanaOrgName: tenant.displayName,
            grafanaTeamId: teamId ? String(teamId) : undefined,
            grafanaFolderUid: folderUid || undefined,
            grafanaDashboardUid: dashboardUid || undefined,
            grafanaServiceAccountId: saResult.serviceAccountId ? String(saResult.serviceAccountId) : undefined,
            grafanaServiceAccountName: saResult.serviceAccountName || undefined,
            'details.saOk': !!saResult.tokenStored,
            'details.saTokenRef': saResult.configKey || grafanaSaTokenConfigKey(tenant._id),
            'details.saError': saResult.error || null,
            lastError: orgResult.error || null,
            lastEventId: event.eventId,
            firstVcppsId: event.vcppsId,
          },
        },
        { upsert: true }
      );

      event.status = orgId ? 'processed' : 'failed';
      event.attempts = (event.attempts || 0) + 1;
      event.lastError = orgResult.error || null;
      await event.save();
      if (orgId) results.processed += 1;
      else results.failed += 1;
    } catch (err) {
      event.status = 'failed';
      event.lastError = err.message;
      await event.save();
      results.failed += 1;
    }
  }

  return results;
}

let _workerTimer = null;

function startGrafanaOutboxWorker({ intervalMs = 60 * 1000 } = {}) {
  if (_workerTimer) return { started: false, reason: 'already_running' };
  const tick = async () => {
    try {
      const r = await processGrafanaOutboxBatch();
      if (r.processed || r.failed) console.log('[grafanaWorker]', JSON.stringify(r));
      // Deck: reconcile membership after login (user may not exist in Grafana at first vCPPS)
      const m = await reconcileReadyTenantMemberships();
      if (m.added || m.errors) console.log('[grafanaReconcile]', JSON.stringify(m));
    } catch (err) {
      console.warn('[grafanaWorker] tick failed:', err.message);
    }
  };
  setTimeout(tick, 20000);
  _workerTimer = setInterval(tick, intervalMs);
  if (typeof _workerTimer.unref === 'function') _workerTimer.unref();
  return { started: true, intervalMs };
}

module.exports = {
  createTenantOrg,
  ensureUserInOrg,
  ensureTenantServiceAccount,
  removeUserFromOrg,
  setKeycloakGrafanaAttributes,
  reconcileReadyTenantMemberships,
  suspendTenantGrafanaAccess,
  processGrafanaOutboxBatch,
  startGrafanaOutboxWorker,
  getGrafanaAuth,
  grafanaSaName,
  grafanaSaTokenConfigKey,
};
