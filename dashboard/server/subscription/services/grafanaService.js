const axios = require('axios');
const configService = require('./configService');
const { writeAudit } = require('./auditService');
const GrafanaProvisioningOutbox = require('../models/GrafanaProvisioningOutbox');
const GrafanaTenantProvisioning = require('../models/GrafanaTenantProvisioning');
const SubscriptionTenant = require('../models/SubscriptionTenant');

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

async function ensureTenantTeam(orgId, teamName, auth) {
  try {
    const list = await axios.get(`${GRAFANA_URL}/api/teams/search`, {
      params: { name: teamName },
      auth,
      timeout: 10000,
      headers: { 'X-Grafana-Org-Id': String(orgId) },
      validateStatus: (s) => s < 500,
    });
    const existing = Array.isArray(list.data?.teams) ? list.data.teams.find((t) => t.name === teamName) : null;
    if (existing?.id) return { teamId: existing.id, created: false };

    const resp = await axios.post(
      `${GRAFANA_URL}/api/teams`,
      { name: teamName, orgId },
      {
        auth,
        timeout: 10000,
        headers: { 'X-Grafana-Org-Id': String(orgId) },
        validateStatus: (s) => s < 500,
      }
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
async function ensureTenantFolderAndDashboard(orgId, tenantName, auth) {
  const folderTitle = `${tenantName} Dashboards`;
  let folderUid = null;
  try {
    const folders = await axios.get(`${GRAFANA_URL}/api/folders`, {
      auth,
      timeout: 10000,
      headers: { 'X-Grafana-Org-Id': String(orgId) },
      validateStatus: (s) => s < 500,
    });
    const existing = Array.isArray(folders.data) ? folders.data.find((f) => f.title === folderTitle) : null;
    if (existing?.uid) {
      folderUid = existing.uid;
    } else {
      const created = await axios.post(
        `${GRAFANA_URL}/api/folders`,
        { title: folderTitle },
        {
          auth,
          timeout: 10000,
          headers: { 'X-Grafana-Org-Id': String(orgId) },
          validateStatus: (s) => s < 500,
        }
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
        {
          auth,
          timeout: 10000,
          headers: { 'X-Grafana-Org-Id': String(orgId) },
          validateStatus: (s) => s < 500,
        }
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
 * Disable Grafana org users for a suspended tenant (best-effort).
 */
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
      if (orgId) {
        const team = await ensureTenantTeam(orgId, `${tenant.displayName} Editors`, auth);
        teamId = team.teamId || null;
        const mapping = await ensureTenantFolderAndDashboard(orgId, tenant.displayName, auth);
        folderUid = mapping.folderUid || null;
        dashboardUid = mapping.dashboardUid || null;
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
  suspendTenantGrafanaAccess,
  processGrafanaOutboxBatch,
  startGrafanaOutboxWorker,
  getGrafanaAuth,
};
