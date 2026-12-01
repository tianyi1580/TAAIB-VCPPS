const axios = require('axios');
const crypto = require('crypto');
const configService = require('./configService');
const { writeAudit } = require('./auditService');
const { getKeycloakAdminToken, ensureTenantGrafanaIdentity, syncTenantGrafanaIdentity, clearTenantGrafanaIdentity } = require('./keycloakAdminService');
const { stampVcppsInfluxRouting } = require('./stampVcppsInfluxRouting');
const {
  isTimescaleConfigured,
  timescaleSchemaName,
  timescaleDatasourceUid,
  grafanaTenantTimescaleUrl,
  ensureTenantTimescaleSchema,
  resolveTimescaleAdminConfig,
  buildTimescaleSensorPanelSql,
  TIMESCALE_DS_CONFIG_VERSION,
  syncVcppsLabelsForCompany,
  verifyTenantTimescaleAccess,
} = require('./timescaleTenantService');
const { DASHBOARD_TEMPLATE_VERSION, buildTenantOverviewDashboard } = require('./grafanaDashboardTemplate');
const { mapTenantRoleToGrafanaAccess, tenantUserEligibleForGrafana } = require('./grafanaRoleMapping');
const { USER_LIFECYCLE } = require('../config');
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
 * Grant folder-level permissions so org members can browse dashboards.
 * Uses org roles (Admin/Editor/Viewer) — team membership is not required.
 * Permission levels: Admin=4, Edit=2, View=1.
 */
async function ensureFolderPermissions(folderUid, orgId, creds) {
  if (!folderUid) return { skipped: true, reason: 'no_folder_uid' };
  const opts = grafanaHttpOpts(creds, orgId);
  const items = [
    { role: 'Admin', permission: 4 },
    { role: 'Editor', permission: 2 },
    { role: 'Viewer', permission: 1 },
  ];

  try {
    const resp = await axios.post(
      `${GRAFANA_URL}/api/folders/${encodeURIComponent(folderUid)}/permissions`,
      { items },
      opts
    );
    console.log(`[grafanaService] folder permissions set folderUid=${folderUid} status=${resp.status}`);
    return { updated: resp.status < 300 };
  } catch (err) {
    console.warn('[grafanaService] folder permissions skipped:', err.message);
    return { skipped: true, error: err.message };
  }
}

/**
 * Set org home dashboard preference (users land on Overview after login).
 */
async function setOrgHomeDashboard(orgId, dashboardUid, creds) {
  if (!orgId || !dashboardUid) return { skipped: true, reason: 'missing_args' };
  const opts = grafanaHttpOpts(creds, orgId);
  try {
    // Resolve numeric id from uid
    const dashResp = await axios.get(
      `${GRAFANA_URL}/api/dashboards/uid/${encodeURIComponent(dashboardUid)}`,
      { ...opts, validateStatus: (s) => s < 500 }
    );
    const dashId = dashResp.data?.dashboard?.id;
    if (!dashId) return { skipped: true, reason: 'dashboard_id_not_found' };

    const resp = await axios.put(
      `${GRAFANA_URL}/api/org/preferences`,
      { homeDashboardId: dashId },
      opts
    );
    console.log(`[grafanaService] org home dashboard set org=${orgId} dashId=${dashId} status=${resp.status}`);
    return { updated: resp.status < 300, dashId };
  } catch (err) {
    console.warn('[grafanaService] setOrgHomeDashboard skipped:', err.message);
    return { skipped: true, error: err.message };
  }
}

/**
 * Ensure a tenant folder + starter dashboard mapping in the org.
 * Dashboard is wired to the tenant Influx datasource when uid is known.
 * Also sets folder permissions (Editors/Viewers) and org home dashboard.
 */
async function ensureTenantFolderAndDashboard(orgId, tenantName, creds, datasourceUid = null, timescaleOpts = null) {
  const folderTitle = `${tenantName} Dashboards`;
  const dashTitle = `${tenantName} Overview`;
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

  // Set folder permissions so org-role members (Admin/Editor/Viewer) can browse dashboards
  if (folderUid) {
    await ensureFolderPermissions(folderUid, orgId, creds);
  }

  let dashboardUid = null;
  if (folderUid) {
    try {
      const search = await axios.get(`${GRAFANA_URL}/api/search`, {
        ...opts,
        params: { query: dashTitle, type: 'dash-db' },
      });
      const existingDash = Array.isArray(search.data)
        ? search.data.find((d) => d.title === dashTitle)
        : null;
      dashboardUid = existingDash?.uid || null;

      const dashboard = buildTenantOverviewDashboard({
        title: dashTitle,
        datasourceUid,
        timescaleDatasourceUid: timescaleOpts?.timescaleDatasourceUid || null,
        timescaleSchema: timescaleOpts?.timescaleSchema || null,
      });
      dashboard.id = existingDash?.id || null;
      dashboard.uid = dashboardUid || null;

      const dash = await axios.post(
        `${GRAFANA_URL}/api/dashboards/db`,
        {
          dashboard,
          folderUid,
          overwrite: true,
          message: `vCPPS tenant provisioning template v${DASHBOARD_TEMPLATE_VERSION}`,
        },
        opts
      );
      dashboardUid = dash.data?.uid || dashboardUid;
    } catch (err) {
      console.warn('[grafanaService] dashboard ensure skipped:', err.message);
    }
  }

  // Set org home dashboard so users land on Overview after login
  if (dashboardUid) {
    await setOrgHomeDashboard(orgId, dashboardUid, creds);
  }

  return { folderUid, dashboardUid, templateVersion: DASHBOARD_TEMPLATE_VERSION };
}

/** Spec 5.4 / 11.4: per-tenant Influx database name */
function influxDbName(tenantId) {
  return `taaib_tenant_${tenantIdShort(tenantId)}`;
}

function influxDatasourceUid(tenantId) {
  return `taaib_influx_${tenantIdShort(tenantId)}`;
}

function influxReadTokenConfigKey(tenantId) {
  return `influx_read_token_${String(tenantId)}`;
}

function influxAuthHeader(token) {
  const t = String(token || '').trim();
  if (!t) return null;
  if (t.startsWith('Token ') || t.startsWith('Bearer ')) return t;
  return `Token ${t}`;
}

async function resolveInfluxProvisioningConfig() {
  const baseUrl = (
    process.env.INFLUX_PROVISIONING_URL ||
    process.env.INFLUX_HOST ||
    'http://45.17.104.83:8086'
  ).replace(/\/$/, '');
  const adminToken =
    (await configService.getConfig('influx_admin_token')) ||
    process.env.INFLUX_PROVISIONING_TOKEN ||
    process.env.INFLUX_TOKEN;
  return { baseUrl, adminToken };
}

function grafanaTenantInfluxUrl() {
  return (
    process.env.GRAFANA_TENANT_INFLUX_URL ||
    process.env.INFLUX_PROVISIONING_URL ||
    process.env.INFLUX_HOST ||
    'http://45.17.104.83:8086'
  ).replace(/\/$/, '');
}

/**
 * Phase 4: ensure tenant-specific InfluxDB 3 database exists (idempotent).
 */
async function ensureTenantInfluxDatabase(tenantId) {
  const dbName = influxDbName(tenantId);
  const { baseUrl, adminToken } = await resolveInfluxProvisioningConfig();
  if (!adminToken) {
    return { skipped: true, reason: 'no_influx_admin_token', dbName };
  }
  const auth = influxAuthHeader(adminToken);
  const jsonHeaders = {
    Authorization: auth,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  try {
    const createResp = await axios.post(
      `${baseUrl}/api/v3/configure/database`,
      { db: dbName },
      {
        headers: jsonHeaders,
        timeout: 15000,
        validateStatus: (s) => s < 500,
      }
    );
    if (createResp.status < 400) {
      return { dbName, created: true, status: createResp.status };
    }
    if (createResp.status === 409) {
      return { dbName, created: false, alreadyExists: true, status: 409 };
    }
    // Already exists or API variant — best-effort verify via show databases
    const showResp = await axios.get(`${baseUrl}/api/v3/configure/database`, {
      headers: { Authorization: auth, Accept: 'application/json' },
      timeout: 15000,
      validateStatus: (s) => s < 500,
    });
    const body = typeof showResp.data === 'string' ? showResp.data : JSON.stringify(showResp.data || '');
    if (body.includes(dbName)) {
      return { dbName, created: false, alreadyExists: true, status: showResp.status };
    }
    console.warn('[grafanaService] ensureTenantInfluxDatabase unexpected status', createResp.status, createResp.data);
    return { dbName, skipped: true, status: createResp.status, error: 'influx_db_create_failed', body: createResp.data };
  } catch (err) {
    console.warn('[grafanaService] ensureTenantInfluxDatabase error (non-blocking):', err.message);
    return { skipped: true, dbName, error: err.message };
  }
}

/**
 * Phase 4: tenant read token in encrypted PlatformConfiguration (never on provisioning doc).
 * Bootstraps from platform INFLUX_TOKEN until per-tenant tokens are issued by ops/automation.
 */
async function resolveTenantInfluxReadToken(tenantId) {
  const configKey = influxReadTokenConfigKey(tenantId);
  const existing = await configService.getConfig(configKey);
  if (existing) return { token: existing, configKey, bootstrapped: false };

  const platform =
    (await configService.getConfig('influx_grafana_read_token')) ||
    process.env.INFLUX_GRAFANA_READ_TOKEN ||
    process.env.INFLUX_TOKEN;
  if (!platform) return { skipped: true, reason: 'no_influx_read_token', configKey };

  await configService.setConfig(configKey, platform, {
    adminEmail: 'system:grafana-worker',
    configType: 'general',
    description: `Influx read token reference for tenant ${tenantId} Grafana datasource`,
    isSensitive: true,
  });
  return { token: platform, configKey, bootstrapped: true };
}

/**
 * Phase 4 FR-006: default Influx datasource in tenant Grafana org (via org SA token).
 */
async function ensureTenantInfluxDataSource(orgId, tenantId, tenantName, orgCreds) {
  if (!orgId || !tenantId || !orgCreds) return { skipped: true, reason: 'missing_args' };

  const dbResult = await ensureTenantInfluxDatabase(tenantId);
  const tokenResult = await resolveTenantInfluxReadToken(tenantId);
  if (!tokenResult.token) {
    return { skipped: true, reason: tokenResult.reason || 'no_influx_read_token', dbResult };
  }

  const uid = influxDatasourceUid(tenantId);
  const dbName = dbResult.dbName || influxDbName(tenantId);
  const opts = grafanaHttpOpts(orgCreds, orgId);
  const payload = {
    name: `TAAIB Telemetry (${tenantName || tenantIdShort(tenantId)})`,
    uid,
    type: 'influxdb',
    access: 'proxy',
    url: grafanaTenantInfluxUrl(),
    isDefault: false,
    jsonData: {
      version: 'InfluxQL',
      dbName,
      httpMode: 'GET',
      httpHeaderName1: 'Authorization',
    },
    secureJsonData: {
      httpHeaderValue1: influxAuthHeader(tokenResult.token),
    },
  };

  try {
    const existing = await axios.get(`${GRAFANA_URL}/api/datasources/uid/${encodeURIComponent(uid)}`, opts);
    let resp;
    if (existing.status === 200 && existing.data?.id) {
      resp = await axios.put(`${GRAFANA_URL}/api/datasources/uid/${encodeURIComponent(uid)}`, payload, opts);
    } else {
      resp = await axios.post(`${GRAFANA_URL}/api/datasources`, payload, opts);
    }
    if (resp.status >= 400) {
      console.warn('[grafanaService] ensureTenantInfluxDataSource failed', resp.status, resp.data?.message || resp.data);
      return {
        skipped: true,
        status: resp.status,
        error: resp.data?.message || 'datasource_upsert_failed',
        uid,
        dbName,
        dbResult,
        tokenConfigKey: tokenResult.configKey,
      };
    }

    let healthOk = false;
    try {
      const health = await axios.get(`${GRAFANA_URL}/api/datasources/uid/${encodeURIComponent(uid)}/health`, opts);
      healthOk = health.status === 200 && (health.data?.status === 'OK' || health.data?.message === 'Data source is working');
    } catch {
      /* health endpoint optional */
    }

    console.log(`[grafanaService] tenant Influx datasource ready org=${orgId} uid=${uid} db=${dbName} health=${healthOk}`);
    return {
      datasourceUid: uid,
      datasourceId: resp.data?.datasource?.id || resp.data?.id,
      dbName,
      dbResult,
      tokenConfigKey: tokenResult.configKey,
      tokenBootstrapped: tokenResult.bootstrapped,
      healthOk,
      updated: true,
    };
  } catch (err) {
    console.warn('[grafanaService] ensureTenantInfluxDataSource error (non-blocking):', err.message);
    return { skipped: true, error: err.message, uid, dbName };
  }
}

/**
 * Add a Grafana user to a tenant org as Admin.
 * Tries email and username (login). User must already exist in Grafana
 * (created on first Keycloak OAuth login) — if not, returns skipped.
 * On success, removes the user from Main Org (id=1) so they are tenant-isolated.
 */

/**
 * Timescale/Postgres datasource beside Influx (soft-fail; never blocks Influx).
 * Feature flag: TIMESCALE_HOST + TIMESCALE_PASSWORD.
 *
 * Timescale/Postgres datasource beside Influx (soft-fail; never blocks Influx).
 * Grafana connects as taaib_ro_{8hex} (SELECT on the tenant schema).
 * Schema DDL and Node-RED writes stay on TIMESCALE_USER.
 * Queries use schema-qualified sensor_telemetry. jsonData.database is required by Grafana 12.
 */
async function ensureTenantTimescaleDataSource(orgId, tenantId, tenantName, orgCreds) {
  if (!orgId || !tenantId || !orgCreds) return { skipped: true, reason: 'missing_args' };
  if (!isTimescaleConfigured()) {
    return { skipped: true, reason: 'timescale_not_configured' };
  }

  const schemaResult = await ensureTenantTimescaleSchema(tenantId);
  const schema = schemaResult.schema || timescaleSchemaName(tenantId);
  if (!schemaResult.readRole || !schemaResult.readPassword) {
    return {
      skipped: true,
      reason: schemaResult.reason || 'read_role_missing',
      schema,
      error: schemaResult.error,
    };
  }

  const uid = timescaleDatasourceUid(tenantId);
  const admin = resolveTimescaleAdminConfig();
  const opts = grafanaHttpOpts(orgCreds, orgId);
  const payload = {
    name: `TAAIB Timescale (${tenantName || tenantIdShort(tenantId)})`,
    uid,
    type: 'postgres',
    access: 'proxy',
    url: grafanaTenantTimescaleUrl(),
    user: schemaResult.readRole,
    database: admin.database,
    isDefault: true,
    jsonData: {
      database: admin.database,
      sslmode: 'disable',
      postgresVersion: 1600,
      timescaledb: true,
      searchPath: `${schema},public`,
    },
    secureJsonData: {
      password: schemaResult.readPassword,
    },
  };

  try {
    const existing = await axios.get(`${GRAFANA_URL}/api/datasources/uid/${encodeURIComponent(uid)}`, opts).catch((err) => {
      if (err.response?.status === 404) return { status: 404, data: null };
      throw err;
    });
    let resp;
    try {
      if (existing.status === 200 && existing.data?.id) {
        payload.id = existing.data.id;
        if (existing.data.version != null) payload.version = existing.data.version;
        resp = await axios.put(`${GRAFANA_URL}/api/datasources/uid/${encodeURIComponent(uid)}`, payload, opts);
      } else {
        resp = await axios.post(`${GRAFANA_URL}/api/datasources`, payload, opts);
      }
    } catch (err) {
      if (!(existing.status === 200 && existing.data?.id)) throw err;
      console.warn('[grafanaService] Timescale datasource update failed, recreating', err.response?.status || err.message);
      await axios.delete(`${GRAFANA_URL}/api/datasources/uid/${encodeURIComponent(uid)}`, opts).catch((delErr) => {
        if (delErr.response?.status !== 404) throw delErr;
      });
      delete payload.id;
      delete payload.version;
      resp = await axios.post(`${GRAFANA_URL}/api/datasources`, payload, opts);
    }
    if (resp.status >= 400) {
      console.warn('[grafanaService] ensureTenantTimescaleDataSource failed', resp.status, resp.data?.message || resp.data);
      return {
        skipped: true,
        status: resp.status,
        error: resp.data?.message || 'datasource_upsert_failed',
        uid,
        schema,
        schemaResult: {
          schema: schemaResult.schema,
          readRole: schemaResult.readRole,
          readRoleConfigKey: schemaResult.readRoleConfigKey,
        },
      };
    }

    const readSavedUser = async () => {
      const saved = await axios.get(`${GRAFANA_URL}/api/datasources/uid/${encodeURIComponent(uid)}`, opts);
      return saved.data?.user || '';
    };
    let savedUser = await readSavedUser();
    if (savedUser !== schemaResult.readRole) {
      console.warn(
        `[grafanaService] Timescale datasource user stayed ${savedUser || '(empty)'}, expected ${schemaResult.readRole}; recreating`
      );
      await axios.delete(`${GRAFANA_URL}/api/datasources/uid/${encodeURIComponent(uid)}`, opts).catch((err) => {
        if (err.response?.status !== 404) throw err;
      });
      delete payload.id;
      delete payload.version;
      resp = await axios.post(`${GRAFANA_URL}/api/datasources`, payload, opts);
      if (resp.status >= 400) {
        return {
          skipped: true,
          status: resp.status,
          error: resp.data?.message || 'datasource_recreate_failed',
          uid,
          schema,
        };
      }
      savedUser = await readSavedUser();
      if (savedUser !== schemaResult.readRole) {
        return {
          skipped: true,
          reason: 'datasource_user_not_applied',
          error: `grafana user stayed ${savedUser || '(empty)'}`,
          uid,
          schema,
        };
      }
    }

    let healthOk = false;
    try {
      const health = await axios.get(`${GRAFANA_URL}/api/datasources/uid/${encodeURIComponent(uid)}/health`, opts);
      healthOk =
        health.status === 200 &&
        (health.data?.status === 'OK' || /working/i.test(String(health.data?.message || '')));
    } catch {
      /* health endpoint optional */
    }

    console.log(`[grafanaService] tenant Timescale datasource ready org=${orgId} uid=${uid} schema=${schema} health=${healthOk}`);
    return {
      datasourceUid: uid,
      datasourceId: resp.data?.datasource?.id || resp.data?.id,
      schema,
      schemaResult: {
        schema: schemaResult.schema,
        readRole: schemaResult.readRole,
        readRoleConfigKey: schemaResult.readRoleConfigKey,
      },
      healthOk,
      updated: true,
      exampleSql: buildTimescaleSensorPanelSql(),
    };
  } catch (err) {
    console.warn('[grafanaService] ensureTenantTimescaleDataSource error (non-blocking):', err.message);
    return { skipped: true, error: err.message, uid, schema };
  }
}

/**
 * Pre-create a Grafana user in the tenant org so first Keycloak OAuth login does not
 * land in empty Main Org. Requires GF_AUTH_OAUTH_ALLOW_INSECURE_EMAIL_LOOKUP=true so
 * OAuth (login=preferred_username) links to this email-matched account.
 */
async function createGrafanaUserInOrg(orgId, email, auth) {
  const login = email;
  const password = crypto.randomBytes(24).toString('base64url');
  const createResp = await axios.post(
    `${GRAFANA_URL}/api/admin/users`,
    {
      name: email,
      email,
      login,
      password,
      OrgId: Number(orgId),
    },
    { auth, timeout: 10000, validateStatus: (s) => s < 500 }
  );
  if (createResp.status === 200 && createResp.data?.id) {
    console.log(`[grafanaService] createGrafanaUserInOrg: created user=${email} id=${createResp.data.id} org=${orgId}`);
    return { grafanaUserId: createResp.data.id, login, created: true };
  }
  // 412 = already exists (race) — caller will re-lookup
  if (createResp.status === 412 || createResp.status === 409) {
    console.log(`[grafanaService] createGrafanaUserInOrg: already exists email=${email} status=${createResp.status}`);
    return { alreadyExists: true, status: createResp.status };
  }
  console.warn(
    `[grafanaService] createGrafanaUserInOrg failed status=${createResp.status}`,
    createResp.data?.message || createResp.data
  );
  return { skipped: true, reason: 'create_failed', status: createResp.status, body: createResp.data };
}

async function ensureUserInOrg(orgId, userEmail, role = 'Admin', auth) {
  if (!orgId || !userEmail) return { skipped: true, reason: 'missing_args' };
  const email = String(userEmail).trim();
  const loginGuess = email.includes('@') ? email.split('@')[0] : email;
  const candidates = [...new Set([email, loginGuess].filter(Boolean))];

  try {
    let grafanaUserId = null;
    let matchedLogin = null;
    let preCreated = false;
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

    // First Keycloak login used to JIT-create the user in Main Org (empty dashboards)
    // until reconcile ran and a refresh applied the tenant org. Pre-create in tenant org.
    if (!grafanaUserId) {
      const created = await createGrafanaUserInOrg(orgId, email, auth);
      if (created?.grafanaUserId) {
        grafanaUserId = created.grafanaUserId;
        matchedLogin = created.login || email;
        preCreated = true;
      } else if (created?.alreadyExists) {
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
      }
      if (!grafanaUserId) {
        console.warn(`[grafanaService] ensureUserInOrg: could not create/find Grafana user for ${candidates.join('|')}`);
        return { skipped: true, reason: 'grafana_user_create_failed', orgId, candidates, create: created };
      }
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
      // 200 = added, 409 = already member — patch role if needed
      if (addResp.status === 200 || addResp.status === 409) {
        addedVia = candidate;
        if (addResp.status === 409 && grafanaUserId && role) {
          try {
            await axios.patch(
              `${GRAFANA_URL}/api/orgs/${orgId}/users/${grafanaUserId}`,
              { role },
              { auth, timeout: 10000, validateStatus: (s) => s < 500 }
            );
          } catch {
            /* role patch best-effort */
          }
        }
        console.log(`[grafanaService] ensureUserInOrg: org=${orgId} user=${candidate} status=${addResp.status} role=${role}`);
        break;
      }
    }

    if (!addedVia) {
      console.warn(`[grafanaService] ensureUserInOrg failed org=${orgId} status=${lastStatus}`, lastBody);
      return { skipped: true, reason: 'add_failed', status: lastStatus, body: lastBody, orgId };
    }

    // Switch active org BEFORE removing Main Org — otherwise the first Grafana
    // session stays on Main Org / Viewer until the user logs out / refreshes.
    const switched = await setGrafanaUserCurrentOrg(grafanaUserId, orgId, auth);

    // Isolate: remove from Main Org (1) if present — tenants must not share Main Org
    const removedFromMain = await removeUserFromOrg(1, grafanaUserId, auth);

    return {
      added: lastStatus === 200,
      alreadyMember: lastStatus === 409,
      preCreated,
      grafanaUserId,
      orgId,
      role,
      switchedCurrentOrg: !!switched?.ok,
      loginOrEmail: addedVia,
      removedFromMainOrg: removedFromMain,
    };
  } catch (err) {
    console.warn('[grafanaService] ensureUserInOrg error (non-blocking):', err.message);
    return { skipped: true, error: err.message };
  }
}

/** Grafana Admin API: set the user's active/default org so the next page load is tenant-scoped. */
async function setGrafanaUserCurrentOrg(grafanaUserId, orgId, auth) {
  if (!grafanaUserId || !orgId || !auth) return { skipped: true };
  try {
    const resp = await axios.post(
      `${GRAFANA_URL}/api/users/${grafanaUserId}/using/${orgId}`,
      {},
      { auth, timeout: 10000, validateStatus: (s) => s < 500 }
    );
    console.log(`[grafanaService] setGrafanaUserCurrentOrg user=${grafanaUserId} org=${orgId} status=${resp.status}`);
    return { ok: resp.status === 200, status: resp.status };
  } catch (err) {
    console.warn('[grafanaService] setGrafanaUserCurrentOrg failed (non-blocking):', err.message);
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

async function resolveTenantUserKeycloakId(tenantUser, adminToken) {
  if (tenantUser?.keycloakUserId) return tenantUser.keycloakUserId;
  if (!tenantUser?.userEmail || !adminToken) return null;
  try {
    const resp = await axios.get(`${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users`, {
      params: { email: tenantUser.userEmail, exact: true, max: 1 },
      headers: { Authorization: `Bearer ${adminToken}` },
      timeout: 10000,
    });
    const kcUserId = Array.isArray(resp.data) && resp.data[0]?.id ? resp.data[0].id : null;
    if (kcUserId) {
      await SubscriptionTenantUser.updateOne({ _id: tenantUser._id }, { $set: { keycloakUserId: kcUserId } });
    }
    return kcUserId;
  } catch (err) {
    console.warn('[grafanaService] resolveTenantUserKeycloakId failed:', err.message);
    return null;
  }
}

async function lookupGrafanaUserId(userEmail, auth) {
  if (!userEmail || !auth) return null;
  const email = String(userEmail).trim();
  const loginGuess = email.includes('@') ? email.split('@')[0] : email;
  for (const candidate of [...new Set([email, loginGuess].filter(Boolean))]) {
    try {
      const lookupResp = await axios.get(`${GRAFANA_URL}/api/users/lookup`, {
        auth,
        timeout: 10000,
        params: { loginOrEmail: candidate },
        validateStatus: (s) => s < 500,
      });
      if (lookupResp.status === 200 && lookupResp.data?.id) return lookupResp.data.id;
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

/**
 * Phase 5: reconcile one tenant user's Grafana org membership + Keycloak identity.
 */
async function reconcileTenantUserMembership(state, tenantUser, auth, adminToken) {
  const access = mapTenantRoleToGrafanaAccess(tenantUser.role, { isPrimaryContact: !!tenantUser.isPrimaryContact });
  if (!tenantUserEligibleForGrafana(tenantUser) || !access) {
    return revokeTenantUserGrafanaAccess({ tenantId: state.tenantId, user: tenantUser, state, auth, adminToken });
  }

  const memberResult = await ensureUserInOrg(
    state.grafanaOrgId,
    tenantUser.userEmail,
    access.orgRole,
    auth
  );

  const kcUserId = await resolveTenantUserKeycloakId(tenantUser, adminToken);
  let kcResult = { skipped: true, reason: 'no_keycloak_user_id' };
  if (kcUserId) {
    kcResult = await syncTenantGrafanaIdentity(
      {
        tenantId: state.tenantId,
        keycloakUserId: kcUserId,
        grafanaOrgName: state.grafanaOrgName || 'unknown',
        grafanaGroupRole: access.groupRole,
        grafanaRole: access.claimRole,
      },
      adminToken
    );
  }

  return {
    email: tenantUser.userEmail,
    role: tenantUser.role,
    grafanaOrgRole: access.orgRole,
    memberResult,
    kcResult,
    synced: !!(memberResult.added || memberResult.alreadyMember || kcResult?.groupResult?.added),
  };
}

/**
 * Phase 5: remove Grafana org membership and Keycloak tenant Grafana identity.
 */
async function revokeTenantUserGrafanaAccess({ tenantId, user, userId, state = null, auth = null, adminToken = null }) {
  const tenantUser =
    user ||
    (userId ? await SubscriptionTenantUser.findOne({ _id: userId, tenantId }).select('userEmail keycloakUserId role status isPrimaryContact') : null);
  if (!tenantUser) return { skipped: true, reason: 'user_not_found' };

  const provisioning =
    state || (await GrafanaTenantProvisioning.findOne({ tenantId, status: 'READY' }).select('grafanaOrgId grafanaOrgName tenantId'));
  if (!provisioning?.grafanaOrgId) return { skipped: true, reason: 'tenant_not_ready' };

  auth = auth || (await getGrafanaAuth());
  adminToken = adminToken || (await getKeycloakAdminToken());

  let grafanaUserId = null;
  if (auth) {
    grafanaUserId = await lookupGrafanaUserId(tenantUser.userEmail, auth);
    if (grafanaUserId) {
      await removeUserFromOrg(provisioning.grafanaOrgId, grafanaUserId, auth);
    }
  }

  let kcResult = { skipped: true, reason: 'no_admin_token' };
  const kcUserId = await resolveTenantUserKeycloakId(tenantUser, adminToken);
  if (kcUserId && adminToken) {
    kcResult = await clearTenantGrafanaIdentity({ tenantId, keycloakUserId: kcUserId }, adminToken);
  }

  console.log(
    `[grafanaService] revoked Grafana access tenant=${tenantId} email=${tenantUser.userEmail} grafanaUser=${grafanaUserId || 'n/a'}`
  );
  return { revoked: true, email: tenantUser.userEmail, grafanaUserId, kcResult };
}

async function syncTenantUserGrafanaAccess({ tenantId, userId }) {
  const state = await GrafanaTenantProvisioning.findOne({ tenantId, status: 'READY', grafanaOrgId: { $exists: true, $ne: null } });
  if (!state) return { skipped: true, reason: 'tenant_not_ready' };

  const tenantUser = await SubscriptionTenantUser.findOne({ _id: userId, tenantId }).select(
    'userEmail keycloakUserId role status isPrimaryContact'
  );
  if (!tenantUser) return { skipped: true, reason: 'user_not_found' };

  const auth = await getGrafanaAuth();
  if (!auth) return { skipped: true, reason: 'grafana_not_configured' };
  const adminToken = await getKeycloakAdminToken();

  return reconcileTenantUserMembership(state, tenantUser, auth, adminToken);
}

function syncTenantUserGrafanaAccessNonBlocking({ tenantId, userId, reason = 'membership_change' }) {
  syncTenantUserGrafanaAccess({ tenantId, userId })
    .then((result) => {
      if (result?.synced || result?.revoked) {
        console.log(`[grafanaService] syncTenantUserGrafanaAccess ${reason}:`, JSON.stringify(result));
      }
    })
    .catch((err) => {
      console.warn(`[grafanaService] syncTenantUserGrafanaAccess failed (${reason}):`, err.message);
    });
}

/**
 * Deck identity layer: Keycloak group + grafana_org/grafana_role attributes.
 * Grafana membership is reconciled via ensureUserInOrg (pre-creates user when missing).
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
 * Deck Phase 5: reconcile Grafana org membership for all ACTIVE tenant users.
 */
async function reconcileReadyTenantMemberships({ limit = 20 } = {}) {
  const auth = await getGrafanaAuth();
  if (!auth) return { skipped: true, reason: 'grafana_not_configured' };

  const ready = await GrafanaTenantProvisioning.find({ status: 'READY', grafanaOrgId: { $exists: true, $ne: null } })
    .sort({ updatedAt: 1 })
    .limit(limit);

  const results = { checked: 0, usersSynced: 0, usersRevoked: 0, added: 0, skipped: 0, errors: 0 };
  const adminToken = await getKeycloakAdminToken();

  for (const state of ready) {
    results.checked += 1;
    try {
      try {
        await stampVcppsInfluxRouting({
          companyId: state.companyId,
          tenantId: state.tenantId,
          vcppsId: state.firstVcppsId,
        });
      } catch (stampErr) {
        console.warn('[grafanaService] reconcile stamp influx routing failed:', stampErr.message);
      }

      const tenantUsers = await SubscriptionTenantUser.find({ tenantId: state.tenantId }).select(
        'userEmail keycloakUserId role status isPrimaryContact'
      );

      for (const tenantUser of tenantUsers) {
        if (tenantUserEligibleForGrafana(tenantUser)) {
          const syncResult = await reconcileTenantUserMembership(state, tenantUser, auth, adminToken);
          if (syncResult?.memberResult?.added) results.added += 1;
          if (syncResult?.synced) results.usersSynced += 1;
          else results.skipped += 1;

          if (tenantUser.isPrimaryContact && syncResult?.kcResult) {
            const kcResult = syncResult.kcResult;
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
        } else if (
          tenantUser.status === USER_LIFECYCLE.DEACTIVATED ||
          tenantUser.status === USER_LIFECYCLE.SUSPENDED ||
          tenantUser.status === USER_LIFECYCLE.LOCKED
        ) {
          const revokeResult = await revokeTenantUserGrafanaAccess({
            tenantId: state.tenantId,
            user: tenantUser,
            state,
            auth,
            adminToken,
          });
          if (revokeResult?.revoked) results.usersRevoked += 1;
        }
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

      // Phase 4: Influx datasource per tenant org (backfill + retry when health fails)
      if (!state.grafanaInfluxDatasourceUid || !state.details?.influxOk || state.details?.influxHealthOk === false) {
        const saToken = await configService.getConfig(grafanaSaTokenConfigKey(state.tenantId));
        const orgCreds = saToken ? { token: saToken } : auth;
        const influxResult = await ensureTenantInfluxDataSource(
          state.grafanaOrgId,
          state.tenantId,
          state.grafanaOrgName,
          orgCreds
        );
        if (influxResult.datasourceUid || influxResult.updated) {
          await GrafanaTenantProvisioning.updateOne(
            { _id: state._id },
            {
              $set: {
                grafanaInfluxDatasourceUid: influxResult.datasourceUid || state.grafanaInfluxDatasourceUid,
                'details.influxOk': !!influxResult.updated,
                'details.influxDbName': influxResult.dbName || state.details?.influxDbName,
                'details.influxTokenRef': influxResult.tokenConfigKey || influxReadTokenConfigKey(state.tenantId),
                'details.influxHealthOk': !!influxResult.healthOk,
                'details.influxError': influxResult.error || null,
              },
            }
          );
        } else if (influxResult.error || influxResult.reason) {
          await GrafanaTenantProvisioning.updateOne(
            { _id: state._id },
            {
              $set: {
                'details.influxOk': false,
                'details.influxError': influxResult.error || influxResult.reason,
              },
            }
          );
        }
      }

      // Timescale/Postgres datasource per tenant org (soft-fail beside Influx).
      // Runs for existing READY tenants, not only the first outbox provision.
      let timescaleResult = { skipped: true };
      const needsTimescaleEnsure =
        !state.grafanaTimescaleDatasourceUid ||
        !state.details?.timescaleOk ||
        state.details?.timescaleHealthOk === false ||
        !state.details?.timescaleIsDefault ||
        state.details?.timescaleDsConfigVersion !== TIMESCALE_DS_CONFIG_VERSION;
      let timescaleVerify = null;
      if (!needsTimescaleEnsure) {
        timescaleVerify = await verifyTenantTimescaleAccess(state.tenantId);
        if (timescaleVerify && !timescaleVerify.ok) {
          console.warn(
            `[grafanaService] Timescale self-heal tenant=${state.tenantId} reason=${timescaleVerify.reason}`
          );
        }
      }
      if (needsTimescaleEnsure || (timescaleVerify && !timescaleVerify.ok)) {
        const saTokenTs = await configService.getConfig(grafanaSaTokenConfigKey(state.tenantId));
        const orgCredsTs = saTokenTs ? { token: saTokenTs } : auth;
        try {
          timescaleResult = await ensureTenantTimescaleDataSource(
            state.grafanaOrgId,
            state.tenantId,
            state.grafanaOrgName,
            orgCredsTs
          );
        } catch (tsErr) {
          console.warn('[grafanaService] reconcile Timescale soft-fail:', tsErr.message);
          timescaleResult = { skipped: true, error: tsErr.message };
        }
        if (timescaleResult.datasourceUid || timescaleResult.updated) {
          await GrafanaTenantProvisioning.updateOne(
            { _id: state._id },
            {
              $set: {
                timescaleSchema: timescaleResult.schema || state.timescaleSchema,
                grafanaTimescaleDatasourceUid: timescaleResult.datasourceUid || state.grafanaTimescaleDatasourceUid,
                timescaleRoleName: timescaleResult.schemaResult?.readRole || state.timescaleRoleName,
                'details.timescaleRoleName': timescaleResult.schemaResult?.readRole || state.details?.timescaleRoleName,
                'details.timescaleRoleRef': timescaleResult.schemaResult?.readRoleConfigKey || state.details?.timescaleRoleRef,
                'details.timescaleOk': !!timescaleResult.updated,
                'details.timescaleHealthOk': !!timescaleResult.healthOk,
                'details.timescaleIsDefault': !!timescaleResult.updated,
                'details.timescaleDsConfigVersion': timescaleResult.updated ? TIMESCALE_DS_CONFIG_VERSION : state.details?.timescaleDsConfigVersion,
                'details.timescaleError': timescaleResult.error || null,
              },
            }
          );
        } else if (timescaleResult.error || timescaleResult.reason) {
          await GrafanaTenantProvisioning.updateOne(
            { _id: state._id },
            {
              $set: {
                'details.timescaleOk': false,
                'details.timescaleError': timescaleResult.error || timescaleResult.reason,
              },
            }
          );
        }
      } else if (timescaleVerify?.ok) {
        await GrafanaTenantProvisioning.updateOne(
          { _id: state._id },
          { $set: { 'details.timescaleVerifiedAt': new Date() } }
        );
      }

      // Managed Overview: seed + upgrade template (vCPPS selectors). Does not touch tenant-created dashboards.
      // Use the uid from this pass — updateOne does not refresh the in-memory state document.
      const influxUid = state.grafanaInfluxDatasourceUid;
      const timescaleUid = timescaleResult.datasourceUid || state.grafanaTimescaleDatasourceUid || null;
      const timescaleSchema = timescaleResult.schema || state.timescaleSchema || null;

      // Keep Grafana vCPPS dropdown labels in sync with Mongo friendly names.
      if (timescaleSchema && state.companyId) {
        try {
          await syncVcppsLabelsForCompany(timescaleSchema, state.companyId, state.tenantId);
        } catch (labelErr) {
          console.warn('[grafanaService] vcpps label sync skipped:', labelErr.message);
        }
      }

      const needsDashUpgrade =
        !!influxUid &&
        (state.details?.dashboardTemplateVersion !== DASHBOARD_TEMPLATE_VERSION ||
          !state.details?.dashboardWiredToInflux ||
          (!!timescaleUid && state.details?.dashboardTimescaleUid !== timescaleUid));

      // Re-apply folder permissions when ACL version is outdated (fixes team-only ACL bug)
      if (state.grafanaFolderUid && state.details?.folderPermissionsVersion !== 2) {
        const saTokenFP = await configService.getConfig(grafanaSaTokenConfigKey(state.tenantId));
        const fpCreds = saTokenFP ? { token: saTokenFP } : auth;
        const fpResult = await ensureFolderPermissions(state.grafanaFolderUid, state.grafanaOrgId, fpCreds);
        if (fpResult.updated) {
          await GrafanaTenantProvisioning.updateOne(
            { _id: state._id },
            { $set: { 'details.folderPermissionsSet': true, 'details.folderPermissionsVersion': 2 } }
          );
        }
      }

      // Ensure org home dashboard is set
      if (state.grafanaDashboardUid && !state.details?.homeDashboardSet) {
        const saTokenHD = await configService.getConfig(grafanaSaTokenConfigKey(state.tenantId));
        const hdCreds = saTokenHD ? { token: saTokenHD } : auth;
        const hdResult = await setOrgHomeDashboard(state.grafanaOrgId, state.grafanaDashboardUid, hdCreds);
        if (hdResult.updated) {
          await GrafanaTenantProvisioning.updateOne(
            { _id: state._id },
            { $set: { 'details.homeDashboardSet': true } }
          );
        }
      }

      if (needsDashUpgrade) {
        const saTokenDash = await configService.getConfig(grafanaSaTokenConfigKey(state.tenantId));
        const dashCreds = saTokenDash ? { token: saTokenDash } : auth;
        const mapping = await ensureTenantFolderAndDashboard(
          state.grafanaOrgId,
          state.grafanaOrgName,
          dashCreds,
          influxUid,
          {
            timescaleDatasourceUid: timescaleUid,
            timescaleSchema,
          }
        );
        if (mapping.dashboardUid) {
          await GrafanaTenantProvisioning.updateOne(
            { _id: state._id },
            {
              $set: {
                grafanaFolderUid: mapping.folderUid || state.grafanaFolderUid,
                grafanaDashboardUid: mapping.dashboardUid,
                'details.dashboardWiredToInflux': true,
                'details.dashboardTemplateVersion': DASHBOARD_TEMPLATE_VERSION,
                ...(timescaleUid ? { 'details.dashboardTimescaleUid': timescaleUid } : {}),
              },
            }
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
      let influxResult = { skipped: true };
      let timescaleResult = { skipped: true };
      if (orgId) {
        // Spec FR-005: create org SA with bootstrap, then provision resources with org-scoped token
        saResult = await ensureTenantServiceAccount(orgId, tenant._id, auth);
        const orgCreds = saResult.token ? { token: saResult.token } : auth;
        const team = await ensureTenantTeam(orgId, `${tenant.displayName} Editors`, orgCreds);
        teamId = team.teamId || null;
        influxResult = await ensureTenantInfluxDataSource(orgId, tenant._id, tenant.displayName, orgCreds);
        try {
          timescaleResult = await ensureTenantTimescaleDataSource(orgId, tenant._id, tenant.displayName, orgCreds);
        } catch (tsErr) {
          console.warn('[grafanaService] Timescale provision soft-fail:', tsErr.message);
          timescaleResult = { skipped: true, error: tsErr.message };
        }
        const mapping = await ensureTenantFolderAndDashboard(
          orgId,
          tenant.displayName,
          orgCreds,
          influxResult.datasourceUid || null,
          {
            timescaleDatasourceUid: timescaleResult.datasourceUid || null,
            timescaleSchema: timescaleResult.schema || null,
          }
        );
        folderUid = mapping.folderUid || null;
        dashboardUid = mapping.dashboardUid || null;

        if (timescaleResult.schema && tenant.companyId) {
          try {
            await syncVcppsLabelsForCompany(timescaleResult.schema, tenant.companyId, tenant._id);
          } catch (labelErr) {
            console.warn('[grafanaService] vcpps label sync (provision) skipped:', labelErr.message);
          }
        }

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
            grafanaInfluxDatasourceUid: influxResult.datasourceUid || undefined,
            'details.influxOk': !!influxResult.updated,
            'details.influxDbName': influxResult.dbName || undefined,
            'details.influxTokenRef': influxResult.tokenConfigKey || undefined,
            'details.influxHealthOk': !!influxResult.healthOk,
            'details.influxError': influxResult.error || influxResult.reason || null,
            timescaleSchema: timescaleResult.schema || undefined,
            grafanaTimescaleDatasourceUid: timescaleResult.datasourceUid || undefined,
            timescaleRoleName: timescaleResult.schemaResult?.readRole || undefined,
            'details.timescaleRoleName': timescaleResult.schemaResult?.readRole || undefined,
            'details.timescaleRoleRef': timescaleResult.schemaResult?.readRoleConfigKey || undefined,
            'details.timescaleOk': !!timescaleResult.updated,
            'details.timescaleHealthOk': !!timescaleResult.healthOk,
            'details.timescaleError': timescaleResult.error || timescaleResult.reason || null,
            'details.dashboardWiredToInflux': !!dashboardUid && !!influxResult.datasourceUid,
            'details.dashboardWiredToTimescale': !!dashboardUid && !!timescaleResult.datasourceUid,
            'details.dashboardTemplateVersion': DASHBOARD_TEMPLATE_VERSION,
            lastError: orgResult.error || null,
            lastEventId: event.eventId,
            firstVcppsId: event.vcppsId,
          },
        },
        { upsert: true }
      );

      try {
        await stampVcppsInfluxRouting({
          companyId: event.companyId,
          tenantId: tenant._id,
          vcppsId: event.vcppsId,
        });
      } catch (stampErr) {
        console.warn('[grafanaService] stamp vCPPS influx routing failed:', stampErr.message);
      }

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
      if (m.added || m.usersSynced || m.usersRevoked || m.errors) console.log('[grafanaReconcile]', JSON.stringify(m));
    } catch (err) {
      console.warn('[grafanaWorker] tick failed:', err.message);
    }
  };
  setTimeout(tick, 20000);
  _workerTimer = setInterval(tick, intervalMs);
  if (typeof _workerTimer.unref === 'function') _workerTimer.unref();
  return { started: true, intervalMs };
}

/**
 * Delete the tenant Grafana org (dashboards, datasources, membership).
 * Never deletes the main org (id 1).
 */
async function deleteTenantGrafanaOrg(tenantId) {
  const state = await GrafanaTenantProvisioning.findOne({ tenantId }).select('grafanaOrgId').lean();
  const orgId = Number(state?.grafanaOrgId);
  if (!orgId) return { skipped: true, reason: 'no_grafana_org' };
  if (orgId === 1) return { skipped: true, reason: 'refuse_main_org', orgId };

  const auth = await getGrafanaAuth();
  if (!auth) return { skipped: true, reason: 'grafana_not_configured', orgId };

  try {
    const resp = await axios.delete(`${GRAFANA_URL}/api/orgs/${orgId}`, {
      auth,
      timeout: 15000,
      validateStatus: (s) => s < 500,
    });
    if (resp.status >= 400 && resp.status !== 404) {
      return { skipped: true, orgId, error: `grafana_org_delete_${resp.status}` };
    }
    await configService.deleteConfig(grafanaSaTokenConfigKey(tenantId));
    console.log(`[grafanaService] deleted org=${orgId} tenantId=${tenantId} status=${resp.status}`);
    return { orgId, deleted: resp.status !== 404, status: resp.status };
  } catch (err) {
    console.warn('[grafanaService] deleteTenantGrafanaOrg error (non-blocking):', err.message);
    return { skipped: true, orgId, error: err.message };
  }
}

/** Drop the per-tenant InfluxDB 3 database Node-RED writes (taaib_tenant_{8hex}). */
async function deleteTenantInfluxDatabase(tenantId) {
  const dbName = influxDbName(tenantId);
  if (!/^taaib_tenant_[a-f0-9]{8}$/i.test(dbName)) {
    return { skipped: true, reason: 'invalid_db_name', dbName };
  }
  const { baseUrl, adminToken } = await resolveInfluxProvisioningConfig();
  if (!adminToken) return { skipped: true, reason: 'no_influx_admin_token', dbName };

  try {
    const resp = await axios.delete(`${baseUrl}/api/v3/configure/database`, {
      params: { db: dbName },
      headers: { Authorization: influxAuthHeader(adminToken), Accept: 'application/json' },
      timeout: 15000,
      validateStatus: (s) => s < 500,
    });
    if (resp.status >= 400 && resp.status !== 404) {
      console.warn('[grafanaService] deleteTenantInfluxDatabase unexpected status', resp.status);
      return { dbName, skipped: true, status: resp.status, error: 'influx_db_delete_failed' };
    }
    await configService.deleteConfig(influxReadTokenConfigKey(tenantId));
    console.log(`[grafanaService] deleted influx db=${dbName} status=${resp.status}`);
    return { dbName, deleted: resp.status !== 404, status: resp.status };
  } catch (err) {
    console.warn('[grafanaService] deleteTenantInfluxDatabase error (non-blocking):', err.message);
    return { skipped: true, dbName, error: err.message };
  }
}

module.exports = {
  createTenantOrg,
  ensureUserInOrg,
  ensureTenantServiceAccount,
  ensureTenantInfluxDataSource,
  ensureTenantTimescaleDataSource,
  deleteTenantGrafanaOrg,
  deleteTenantInfluxDatabase,
  removeUserFromOrg,
  setKeycloakGrafanaAttributes,
  reconcileReadyTenantMemberships,
  reconcileTenantUserMembership,
  syncTenantUserGrafanaAccess,
  syncTenantUserGrafanaAccessNonBlocking,
  revokeTenantUserGrafanaAccess,
  suspendTenantGrafanaAccess,
  processGrafanaOutboxBatch,
  startGrafanaOutboxWorker,
  DASHBOARD_TEMPLATE_VERSION,
  getGrafanaAuth,
  grafanaSaName,
  grafanaSaTokenConfigKey,
  influxDbName,
  influxDatasourceUid,
  influxReadTokenConfigKey,
};
