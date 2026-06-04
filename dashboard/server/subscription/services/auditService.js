const AuditLog = require('../models/AuditLog');

async function writeAudit({ actorEmail, actorRole, action, resourceType, resourceId, tenantId, details }) {
  return AuditLog.create({
    actorEmail,
    actorRole,
    action,
    resourceType,
    resourceId: resourceId ? String(resourceId) : undefined,
    tenantId,
    details: details || {},
  });
}

module.exports = { writeAudit };
