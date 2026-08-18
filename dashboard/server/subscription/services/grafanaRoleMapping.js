const { TENANT_ROLES, USER_LIFECYCLE } = require('../config');

/** Deck Keycloak group suffixes under /taaib/tenants/{tenantId}/grafana/{role}. */
const GRAFANA_GROUP_ROLES = ['admin', 'editor', 'viewer'];

/**
 * Map TAAIB tenant role → Keycloak Grafana group + Grafana org OAuth role.
 * Primary contact always gets Admin (first vCPPS / billing owner path).
 */
function mapTenantRoleToGrafanaAccess(tenantRole, { isPrimaryContact = false } = {}) {
  if (isPrimaryContact) {
    return { groupRole: 'admin', orgRole: 'Admin', claimRole: 'Admin' };
  }
  switch (tenantRole) {
    case TENANT_ROLES.TENANT_ADMIN:
      return { groupRole: 'admin', orgRole: 'Admin', claimRole: 'Admin' };
    case TENANT_ROLES.SIMULATION_ADMIN:
    case TENANT_ROLES.SIMULATION_USER:
    case TENANT_ROLES.SMART_MANUFACTURING_USER:
    case TENANT_ROLES.INTELLIGENCE_LAYER_USER:
    case TENANT_ROLES.DATA_UPLOAD_USER:
      return { groupRole: 'editor', orgRole: 'Editor', claimRole: 'Editor' };
    case TENANT_ROLES.DASHBOARD_VIEWER:
    case TENANT_ROLES.READ_ONLY_USER:
      return { groupRole: 'viewer', orgRole: 'Viewer', claimRole: 'Viewer' };
    default:
      return null;
  }
}

function tenantUserEligibleForGrafana(user) {
  if (!user || user.status !== USER_LIFECYCLE.ACTIVE) return false;
  return !!mapTenantRoleToGrafanaAccess(user.role, { isPrimaryContact: !!user.isPrimaryContact });
}

module.exports = {
  GRAFANA_GROUP_ROLES,
  mapTenantRoleToGrafanaAccess,
  tenantUserEligibleForGrafana,
};
