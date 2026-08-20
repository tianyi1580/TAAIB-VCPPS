function buildSimulationHistoryFilter({ companyID, userID }) {
  if (companyID) {
    return { companyID: String(companyID), isDraft: { $ne: true } };
  }
  if (userID) {
    return { userID, isDraft: { $ne: true } };
  }
  return null;
}

/** Match Vcpps rows by company and/or owning user (some runtime records omit companyId). */
function buildLegacyVcppsFilter({ companyID, userID }) {
  const clauses = [];
  if (companyID) {
    clauses.push(
      { 'payload.companyId': String(companyID) },
      { 'payload.companyID': String(companyID) },
    );
  }
  if (userID) {
    clauses.push(
      { 'payload.userId': userID },
      { 'payload.userID': userID },
    );
  }
  if (!clauses.length) return null;
  return { $or: clauses };
}

function normalizeLegacyVcppsPayload(p) {
  return {
    ...p,
    userID: p.userId || p.userID,
    companyID: p.companyId || p.companyID,
    simulationName: p.simulationName,
    simulationSMID: p.simulationSMID,
    status: p.status || 'legacy',
    _isLegacy: true,
  };
}

/**
 * Legacy = Vcpps runtime records with no SimulationHistory row for the same SMID.
 * Dedupe multiple Vcpps documents per SMID (keep newest).
 */
function partitionLegacyVcpps(legacyRaw, currentSmids, previewLimit = 50) {
  const bySmid = new Map();
  for (const r of legacyRaw || []) {
    const p = r.payload;
    if (!p?.simulationSMID || currentSmids.has(p.simulationSMID)) continue;
    const existing = bySmid.get(p.simulationSMID);
    if (!existing || String(r._id) > String(existing._id)) {
      bySmid.set(p.simulationSMID, r);
    }
  }
  const sorted = [...bySmid.values()].sort((a, b) => String(b._id).localeCompare(String(a._id)));
  return {
    legacyCount: sorted.length,
    legacyPreview: sorted.slice(0, previewLimit).map((r) => normalizeLegacyVcppsPayload(r.payload)),
  };
}

function buildVcppsStatusMap(legacyRaw) {
  const map = {};
  for (const r of legacyRaw || []) {
    if (r.payload?.simulationSMID && r.payload?.status) {
      map[r.payload.simulationSMID] = r.payload.status;
    }
  }
  return map;
}

module.exports = {
  buildSimulationHistoryFilter,
  buildLegacyVcppsFilter,
  normalizeLegacyVcppsPayload,
  partitionLegacyVcpps,
  buildVcppsStatusMap,
};
