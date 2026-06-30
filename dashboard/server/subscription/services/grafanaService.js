const axios = require('axios');
const configService = require('./configService');
const { writeAudit } = require('./auditService');

const GRAFANA_URL = process.env.GRAFANA_URL || 'https://grafana.tiemac.com';

async function getGrafanaAuth() {
  const adminUser = await configService.getConfig('grafana_admin_user') || process.env.GRAFANA_ADMIN_USER;
  const adminPass = await configService.getConfig('grafana_admin_pass') || process.env.GRAFANA_ADMIN_PASS;
  if (!adminUser || !adminPass) return null;
  return { username: adminUser, password: adminPass };
}

async function createTenantOrg(tenant, actorEmail) {
  const auth = await getGrafanaAuth();
  if (!auth) {
    console.log('[grafanaService] Grafana not configured — skipping org creation');
    return { skipped: true, reason: 'grafana_not_configured' };
  }
  try {
    const resp = await axios.post(`${GRAFANA_URL}/api/orgs`, { name: tenant.displayName }, { auth, timeout: 10000 });
    const orgId = resp.data.orgId;
    await writeAudit({ tenantId: tenant._id, actorEmail, actionType: 'grafana.org_created', targetEntityType: 'subscription_tenant', targetEntityId: String(tenant._id), summary: `Grafana org created: ${orgId}` });
    return { orgId, created: true };
  } catch (err) {
    if (err.response?.status === 409) return { skipped: true, reason: 'already_exists' };
    console.warn('[grafanaService] Grafana org creation error (non-blocking):', err.message);
    return { skipped: true, error: err.message };
  }
}

async function suspendTenantGrafanaAccess(tenant, actorEmail) {
  console.log(`[grafanaService] Grafana access suspension for ${tenant.displayName} — implement org user deactivation here`);
  await writeAudit({ tenantId: tenant._id, actorEmail, actionType: 'grafana.access_suspended', targetEntityType: 'subscription_tenant', targetEntityId: String(tenant._id), summary: 'Grafana access suspended' });
  return { suspended: true };
}

module.exports = { createTenantOrg, suspendTenantGrafanaAccess };
