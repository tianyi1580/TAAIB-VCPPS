const crypto = require('crypto');
const mongoose = require('mongoose');
const Vcpps = require('../../models/Vcpps');
const GrafanaProvisioningOutbox = require('../models/GrafanaProvisioningOutbox');
const GrafanaTenantProvisioning = require('../models/GrafanaTenantProvisioning');
const { resolveTenantByCompanyId } = require('./entitlementService');
const { writeAudit } = require('./auditService');
const { stampVcppsInfluxRouting, influxDbName } = require('./stampVcppsInfluxRouting');

function normalizeCompanyId(companyId) {
  if (companyId == null) return null;
  return String(companyId).trim();
}

function companyIdQueryValues(companyId) {
  const raw = normalizeCompanyId(companyId);
  if (!raw) return [];
  const values = [raw];
  if (mongoose.Types.ObjectId.isValid(raw)) {
    values.push(new mongoose.Types.ObjectId(raw));
  }
  return values;
}

/**
 * Node-RED stores vCPPS docs with Mixed payload shapes.
 * Count any doc that belongs to this company.
 */
async function countVcppsForCompany(companyId) {
  const values = companyIdQueryValues(companyId);
  if (!values.length) return 0;
  return Vcpps.countDocuments({
    $or: [
      { 'payload.companyId': { $in: values } },
      { 'payload.companyID': { $in: values } },
      { 'payload.payload.companyId': { $in: values } },
      { 'payload.payload.companyID': { $in: values } },
    ],
  });
}

const SKIP_ENQUEUE_STATUSES = ['QUEUED', 'PROVISIONING', 'READY'];

function withInfluxRouting(body, tenantId) {
  if (!tenantId) return body;
  const schema = influxDbName(tenantId);
  return {
    ...body,
    tenantId: String(tenantId),
    influxDatabase: schema,
    timescaleSchema: schema,
  };
}

async function stampInfluxRoutingSafe({ companyId, tenantId, vcppsId }) {
  try {
    return await stampVcppsInfluxRouting({ companyId, tenantId, vcppsId });
  } catch (err) {
    console.warn('[grafanaOutboxService] stamp vCPPS influx routing failed:', err.message);
    return { skipped: true, reason: err.message };
  }
}

/**
 * Enqueue Grafana org provisioning when tenant has >=1 vCPPS and no active provisioning state.
 * Covers first vCPPS and legacy tenants that already have vCPPS but were never provisioned.
 */
async function enqueueGrafanaProvisioningIfNeeded({
  tenant,
  companyIdStr,
  vcppsId,
  vcppsCount,
  createdByUserId,
  actorEmail,
}) {
  await stampInfluxRoutingSafe({ companyId: companyIdStr, tenantId: tenant._id, vcppsId });
  let state = await GrafanaTenantProvisioning.findOne({ tenantId: tenant._id });
  if (state && SKIP_ENQUEUE_STATUSES.includes(state.status)) {
    return {
      ok: true,
      statusCode: 200,
      body: withInfluxRouting({
        grafanaProvisioningRequired: false,
        reason: 'already_queued_or_ready',
        status: state.status,
        tenantId: String(tenant._id),
        companyId: companyIdStr,
        vcppsId,
        vcppsCount,
      }, tenant._id),
    };
  }

  const isFirstActiveForTenant = vcppsCount === 1;
  const reason = isFirstActiveForTenant ? 'first_vcpps' : 'backfill_missing_org';
  const eventId = crypto.randomUUID();

  try {
    await GrafanaProvisioningOutbox.create({
      eventType: 'vcpps.created.v1',
      eventId,
      tenantId: tenant._id,
      companyId: companyIdStr,
      vcppsId: String(vcppsId),
      createdByUserId: createdByUserId ? String(createdByUserId) : undefined,
      isFirstActiveForTenant,
      grafanaProvisioningRequired: true,
      status: 'pending',
      details: { vcppsCount, reason },
    });
  } catch (err) {
    if (err && err.code === 11000) {
      state = await GrafanaTenantProvisioning.findOne({ tenantId: tenant._id });
      return {
        ok: true,
        statusCode: 200,
        body: withInfluxRouting({
          grafanaProvisioningRequired: false,
          reason: 'duplicate_pending_event',
          status: state?.status || 'QUEUED',
          tenantId: String(tenant._id),
          companyId: companyIdStr,
          vcppsId,
          vcppsCount,
        }, tenant._id),
      };
    }
    throw err;
  }

  state = await GrafanaTenantProvisioning.findOneAndUpdate(
    { tenantId: tenant._id },
    {
      $set: {
        companyId: companyIdStr,
        status: 'QUEUED',
        firstVcppsId: String(vcppsId),
        lastEventId: eventId,
        lastError: null,
      },
      $setOnInsert: { tenantId: tenant._id },
    },
    { upsert: true, new: true }
  );

  try {
    await writeAudit({
      tenantId: tenant._id,
      actorEmail: actorEmail || createdByUserId || 'system@nodered',
      actorUserId: createdByUserId ? String(createdByUserId) : undefined,
      actionType: 'grafana.provisioning_queued',
      targetEntityType: 'grafana_tenant_provisioning',
      targetEntityId: String(tenant._id),
      summary: `Grafana provisioning queued (${reason}) for vCPPS ${vcppsId}`,
      details: { eventId, vcppsId, vcppsCount, reason },
    });
  } catch (auditErr) {
    console.warn('[grafanaOutboxService] audit failed (non-blocking):', auditErr.message);
  }

  console.log(
    `[grafanaOutboxService] queued provisioning reason=${reason} tenant=${tenant._id} vcpps=${vcppsId} event=${eventId}`
  );

  return {
    ok: true,
    statusCode: 200,
    body: withInfluxRouting({
      grafanaProvisioningRequired: true,
      reason,
      status: state.status,
      eventId,
      tenantId: String(tenant._id),
      companyId: companyIdStr,
      vcppsId,
      vcppsCount,
    }, tenant._id),
  };
}

/**
 * Called after a successful vCPPS insert (from Node-RED).
 */
async function onVcppsCreated({ companyId, vcppsId, createdByUserId, actorEmail }) {
  const companyIdStr = normalizeCompanyId(companyId);
  if (!companyIdStr) {
    return { ok: false, statusCode: 400, body: { error: 'companyId_required' } };
  }
  if (!vcppsId) {
    return { ok: false, statusCode: 400, body: { error: 'vcppsId_required' } };
  }

  const tenant = await resolveTenantByCompanyId(companyIdStr);
  if (!tenant) {
    return {
      ok: true,
      statusCode: 200,
      body: {
        grafanaProvisioningRequired: false,
        reason: 'no_subscription_tenant',
        companyId: companyIdStr,
        vcppsId,
      },
    };
  }

  await stampInfluxRoutingSafe({ companyId: companyIdStr, tenantId: tenant._id, vcppsId });

  const vcppsCount = await countVcppsForCompany(companyIdStr);
  if (vcppsCount < 1) {
    return {
      ok: true,
      statusCode: 200,
      body: withInfluxRouting({
        grafanaProvisioningRequired: false,
        reason: 'no_vcpps_yet',
        vcppsCount,
        companyId: companyIdStr,
        tenantId: String(tenant._id),
        vcppsId,
      }, tenant._id),
    };
  }

  return enqueueGrafanaProvisioningIfNeeded({
    tenant,
    companyIdStr,
    vcppsId,
    vcppsCount,
    createdByUserId,
    actorEmail,
  });
}

async function findLatestVcppsIdForCompany(companyId) {
  const values = companyIdQueryValues(companyId);
  if (!values.length) return null;
  const doc = await Vcpps.findOne({
    $or: [
      { 'payload.companyId': { $in: values } },
      { 'payload.companyID': { $in: values } },
      { 'payload.payload.companyId': { $in: values } },
      { 'payload.payload.companyID': { $in: values } },
    ],
  }).sort({ _id: -1 }).select('payload').lean();
  const p = doc?.payload?.payload && typeof doc.payload.payload === 'object'
    ? doc.payload.payload
    : doc?.payload;
  return p?.vcppsId ? String(p.vcppsId) : null;
}

function formatGrafanaStatus(state, grafanaBase) {
  const base = String(grafanaBase || process.env.GRAFANA_URL || process.env.GRAFANA_ROOT_URL || 'https://grafana.tiemac.com')
    .replace(/\/$/, '');
  const ready = state?.status === 'READY' && !!state?.grafanaOrgId;
  const orgQ = state?.grafanaOrgId ? `orgId=${encodeURIComponent(String(state.grafanaOrgId))}` : '';
  const openUrl = ready
    ? (state.grafanaDashboardUid
      ? `${base}/d/${encodeURIComponent(state.grafanaDashboardUid)}?${orgQ}`
      : `${base}/?${orgQ}`)
    : null;
  return {
    ready,
    provisioningStatus: state?.status || 'NOT_PROVISIONED',
    grafanaOrgId: state?.grafanaOrgId || null,
    grafanaOrgName: state?.grafanaOrgName || null,
    grafanaDashboardUid: state?.grafanaDashboardUid || null,
    lastError: state?.lastError || null,
    openUrl,
    grafanaBaseUrl: base,
  };
}

/**
 * Status for Visualizations. Missing GrafanaTenantProvisioning must not 500.
 * If the tenant already has a vCPPS but no org row, enqueue the same first-vCPPS outbox.
 */
async function getTenantGrafanaStatus({ tenant, companyId, createdByUserId, actorEmail } = {}) {
  if (!tenant?._id) {
    return formatGrafanaStatus(null);
  }
  let state = await GrafanaTenantProvisioning.findOne({ tenantId: tenant._id }).lean();
  const skip = ['QUEUED', 'PROVISIONING', 'READY'];
  if (!state || !skip.includes(state.status)) {
    const companyIdStr = normalizeCompanyId(companyId || tenant.companyId);
    try {
      const vcppsCount = await countVcppsForCompany(companyIdStr);
      if (vcppsCount >= 1) {
        const vcppsId = await findLatestVcppsIdForCompany(companyIdStr);
        if (vcppsId) {
          await enqueueGrafanaProvisioningIfNeeded({
            tenant,
            companyIdStr,
            vcppsId,
            vcppsCount,
            createdByUserId,
            actorEmail,
          });
          state = await GrafanaTenantProvisioning.findOne({ tenantId: tenant._id }).lean();
        }
      }
    } catch (err) {
      console.warn('[grafanaOutboxService] Grafana status backfill failed (non-blocking):', err.message);
    }
  }
  return formatGrafanaStatus(state);
}

module.exports = {
  onVcppsCreated,
  enqueueGrafanaProvisioningIfNeeded,
  countVcppsForCompany,
  findLatestVcppsIdForCompany,
  formatGrafanaStatus,
  getTenantGrafanaStatus,
};
