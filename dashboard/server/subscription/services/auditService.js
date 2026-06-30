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
  return AuditLog.create({
    tenantId,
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
  });
}

module.exports = { writeAudit };
