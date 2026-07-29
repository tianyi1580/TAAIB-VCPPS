const AuditLog = require('../models/AuditLog');

async function writeAudit({
  tenantId,
  actorEmail,
  actorUserId,
  actorRole,
  actionType,
  targetEntityType,
  targetEntityId,
  eventOutcome = 'success',
  ipAddress,
  userAgent,
  summary,
  details,
}) {
  const doc = {
    actorEmail,
    actorUserId,
    actorRole,
    actionType,
    targetEntityType,
    targetEntityId: targetEntityId ? String(targetEntityId) : undefined,
    eventOutcome,
    ipAddress,
    userAgent,
    summary,
    details: details || {},
    eventTimestamp: new Date(),
  };
  if (tenantId) doc.tenantId = tenantId;
  return AuditLog.create(doc);
}

module.exports = { writeAudit };
