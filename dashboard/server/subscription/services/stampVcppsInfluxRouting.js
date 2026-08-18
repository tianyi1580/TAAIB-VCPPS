const mongoose = require('mongoose');
const Vcpps = require('../../models/Vcpps');

/** Same rule as grafanaService.influxDbName / Spec 5.4 */
function tenantIdShort(tenantId) {
  return String(tenantId || '').replace(/[^a-fA-F0-9]/g, '').slice(0, 8) || 'unknown';
}

function influxDbName(tenantId) {
  return `taaib_tenant_${tenantIdShort(tenantId)}`;
}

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
 * Persist subscription tenantId + Influx DB name on vCPPS docs.
 * Grafana datasources are named from tenantId (not companyId).
 */
async function stampVcppsInfluxRouting({ companyId, tenantId, vcppsId }) {
  if (!tenantId) {
    return { matchedCount: 0, skipped: true, reason: 'no_tenantId' };
  }
  const dbName = influxDbName(tenantId);
  const tenantIdStr = String(tenantId);
  const or = [];

  if (vcppsId) {
    or.push({ 'payload.vcppsId': String(vcppsId) });
    or.push({ 'payload.payload.vcppsId': String(vcppsId) });
  }

  const companyValues = companyIdQueryValues(companyId);
  if (companyValues.length) {
    or.push({ 'payload.companyId': { $in: companyValues } });
    or.push({ 'payload.companyID': { $in: companyValues } });
    or.push({ 'payload.payload.companyId': { $in: companyValues } });
    or.push({ 'payload.payload.companyID': { $in: companyValues } });
  }

  if (!or.length) {
    return { matchedCount: 0, skipped: true, reason: 'no_filter', influxDatabase: dbName };
  }

  const result = await Vcpps.updateMany(
    { $or: or },
    {
      $set: {
        'payload.tenantId': tenantIdStr,
        'payload.influxDatabase': dbName,
      },
    }
  );

  return {
    matchedCount: result.matchedCount ?? result.n ?? 0,
    modifiedCount: result.modifiedCount ?? result.nModified ?? 0,
    influxDatabase: dbName,
    tenantId: tenantIdStr,
  };
}

module.exports = {
  stampVcppsInfluxRouting,
  influxDbName,
  tenantIdShort,
};
