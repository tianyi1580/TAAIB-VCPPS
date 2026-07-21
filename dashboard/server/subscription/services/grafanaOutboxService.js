const crypto = require('crypto');
const mongoose = require('mongoose');
const Vcpps = require('../../models/Vcpps');
const GrafanaProvisioningOutbox = require('../models/GrafanaProvisioningOutbox');
const GrafanaTenantProvisioning = require('../models/GrafanaTenantProvisioning');
const { resolveTenantByCompanyId } = require('./entitlementService');
const { writeAudit } = require('./auditService');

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

/**
 * Called after a successful vCPPS insert (from Node-RED).
 * Enqueues Grafana provisioning only on first active vCPPS (count === 1).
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

  const vcppsCount = await countVcppsForCompany(companyIdStr);
  const isFirstActiveForTenant = vcppsCount === 1;

  if (!isFirstActiveForTenant) {
    return {
      ok: true,
      statusCode: 200,
      body: {
        grafanaProvisioningRequired: false,
        reason: 'not_first_vcpps',
        vcppsCount,
        companyId: companyIdStr,
        tenantId: String(tenant._id),
        vcppsId,
      },
    };
  }

  let state = await GrafanaTenantProvisioning.findOne({ tenantId: tenant._id });
  if (state && ['QUEUED', 'PROVISIONING', 'READY'].includes(state.status)) {
    return {
      ok: true,
      statusCode: 200,
      body: {
        grafanaProvisioningRequired: false,
        reason: 'already_queued_or_ready',
        status: state.status,
        tenantId: String(tenant._id),
        vcppsId,
      },
    };
  }

  const eventId = crypto.randomUUID();
  try {
    await GrafanaProvisioningOutbox.create({
      eventType: 'vcpps.created.v1',
      eventId,
      tenantId: tenant._id,
      companyId: companyIdStr,
      vcppsId: String(vcppsId),
      createdByUserId: createdByUserId ? String(createdByUserId) : undefined,
      isFirstActiveForTenant: true,
      grafanaProvisioningRequired: true,
      status: 'pending',
      details: { vcppsCount },
    });
  } catch (err) {
    // Unique partial index: another concurrent first-event already exists
    if (err && err.code === 11000) {
      state = await GrafanaTenantProvisioning.findOne({ tenantId: tenant._id });
      return {
        ok: true,
        statusCode: 200,
        body: {
          grafanaProvisioningRequired: false,
          reason: 'duplicate_first_event',
          status: state?.status || 'QUEUED',
          tenantId: String(tenant._id),
          vcppsId,
        },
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
      summary: `Grafana provisioning queued for first vCPPS ${vcppsId}`,
      details: { eventId, vcppsId, vcppsCount },
    });
  } catch (auditErr) {
    console.warn('[grafanaOutboxService] audit failed (non-blocking):', auditErr.message);
  }

  console.log(
    `[grafanaOutboxService] queued first-vCPPS provisioning tenant=${tenant._id} vcpps=${vcppsId} event=${eventId}`
  );

  return {
    ok: true,
    statusCode: 200,
    body: {
      grafanaProvisioningRequired: true,
      reason: 'first_vcpps',
      status: state.status,
      eventId,
      tenantId: String(tenant._id),
      companyId: companyIdStr,
      vcppsId,
      vcppsCount,
    },
  };
}

module.exports = {
  onVcppsCreated,
  countVcppsForCompany,
};
