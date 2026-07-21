const { TENANT_ROLES, TENANT_ROLE_LABELS } = require('../config');

const SIMULATION_WRITE_ROLES = [
  TENANT_ROLES.TENANT_ADMIN,
  TENANT_ROLES.SIMULATION_ADMIN,
  TENANT_ROLES.SIMULATION_USER,
];

const SIMULATION_DELETE_ROLES = [
  TENANT_ROLES.TENANT_ADMIN,
  TENANT_ROLES.SIMULATION_ADMIN,
];

const SIMULATION_VIEW_ROLES = [
  ...SIMULATION_WRITE_ROLES,
  TENANT_ROLES.DASHBOARD_VIEWER,
  TENANT_ROLES.READ_ONLY_USER,
];

const BILLING_ROLES = [
  TENANT_ROLES.TENANT_ADMIN,
  TENANT_ROLES.TENANT_BILLING_CONTACT,
];

const SMART_MANUFACTURING_ROLES = [
  TENANT_ROLES.TENANT_ADMIN,
  TENANT_ROLES.SMART_MANUFACTURING_USER,
  TENANT_ROLES.SIMULATION_ADMIN,
];

const INTELLIGENCE_LAYER_ROLES = [
  TENANT_ROLES.TENANT_ADMIN,
  TENANT_ROLES.INTELLIGENCE_LAYER_USER,
];

const UPLOAD_ROLES = [
  TENANT_ROLES.TENANT_ADMIN,
  TENANT_ROLES.DATA_UPLOAD_USER,
];

function hasRole(role, allowed = []) {
  return allowed.includes(role);
}

/**
 * Slide 14 tenant role permission matrix (MongoDB subscription roles).
 */
function getTenantPermissions(role) {
  const readOnly = role === TENANT_ROLES.READ_ONLY_USER;
  const dashboardViewer = role === TENANT_ROLES.DASHBOARD_VIEWER;

  return {
    canManageUsers: role === TENANT_ROLES.TENANT_ADMIN,
    canInviteUsers: role === TENANT_ROLES.TENANT_ADMIN,
    canRequestUpgrade: role === TENANT_ROLES.TENANT_ADMIN,
    canManageBilling: hasRole(role, BILLING_ROLES),
    canStartCheckout: hasRole(role, BILLING_ROLES),
    canCreateSimulation: hasRole(role, SIMULATION_WRITE_ROLES) && !readOnly,
    canEditSimulation: hasRole(role, SIMULATION_WRITE_ROLES) && !readOnly,
    canDeleteSimulation: hasRole(role, SIMULATION_DELETE_ROLES),
    canViewSimulation: hasRole(role, SIMULATION_VIEW_ROLES) || dashboardViewer,
    canUseSmartManufacturing: hasRole(role, SMART_MANUFACTURING_ROLES) && !readOnly,
    canUseIntelligenceLayer: hasRole(role, INTELLIGENCE_LAYER_ROLES) && !readOnly,
    canUploadData: hasRole(role, UPLOAD_ROLES),
    canViewDashboards: Boolean(role),
    readOnly,
    dashboardViewer,
    role: role || null,
    roleLabel: TENANT_ROLE_LABELS[role] || role || 'Tenant User',
  };
}

module.exports = {
  getTenantPermissions,
  BILLING_ROLES,
  SIMULATION_WRITE_ROLES,
  SIMULATION_DELETE_ROLES,
};
