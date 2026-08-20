function vcppsOwnerUserId(doc) {
  const id = doc?.payload?.userId || doc?.payload?.userID || null;
  return id != null ? String(id) : null;
}

function vcppsCompanyId(doc) {
  const id = doc?.payload?.companyId || doc?.payload?.companyID || null;
  return id != null ? String(id) : null;
}

/**
 * Align with list filters (buildLegacyVcppsFilter): visible if company OR user matches.
 * Previous AND checks + ObjectId/string mismatch caused "Simulation not found" for listed sims.
 */
function assertVcppsOwnership(childVcpps, userID, companyID) {
  if (!childVcpps.length) return;

  const ownerIds = new Set(childVcpps.map(vcppsOwnerUserId).filter(Boolean));
  const companyIds = new Set(childVcpps.map(vcppsCompanyId).filter(Boolean));
  if (!ownerIds.size && !companyIds.size) return;

  const userKey = userID != null ? String(userID) : null;
  const companyKey = companyID != null ? String(companyID) : null;
  const companyOk = !!(companyKey && companyIds.has(companyKey));
  const userOk = !!(userKey && ownerIds.has(userKey));

  if (companyOk || userOk) return;

  const err = new Error('Simulation not found');
  err.code = 'NOT_FOUND';
  throw err;
}

module.exports = {
  vcppsOwnerUserId,
  vcppsCompanyId,
  assertVcppsOwnership,
};
