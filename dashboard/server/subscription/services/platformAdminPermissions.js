const {
  PLATFORM_ROLES,
  ALL_PLATFORM_ADMIN_ROLES,
  WRITE_ADMIN_ROLES,
  BILLING_ADMIN_ROLES,
  ACCESS_ADMIN_ROLES,
} = require('../config');

const ROLE_LABELS = {
  [PLATFORM_ROLES.SUPER_ADMIN]: 'Super Administrator',
  [PLATFORM_ROLES.SUBSCRIPTION_ADMIN]: 'Subscription Administrator',
  [PLATFORM_ROLES.SUPPORT_ADMIN]: 'Support Administrator',
  [PLATFORM_ROLES.BILLING_ADMIN]: 'Billing Administrator',
  [PLATFORM_ROLES.ACCESS_ADMIN]: 'Access Administrator',
  [PLATFORM_ROLES.PLATFORM_ADMIN]: 'Platform Administrator',
};

const ROLE_PRIORITY = [
  PLATFORM_ROLES.SUPER_ADMIN,
  PLATFORM_ROLES.PLATFORM_ADMIN,
  PLATFORM_ROLES.SUBSCRIPTION_ADMIN,
  PLATFORM_ROLES.BILLING_ADMIN,
  PLATFORM_ROLES.ACCESS_ADMIN,
  PLATFORM_ROLES.SUPPORT_ADMIN,
];

function hasAnyRole(roles = [], allowed = []) {
  return roles.some((r) => allowed.includes(r));
}

function isFullAdmin(roles = []) {
  return hasAnyRole(roles, [
    PLATFORM_ROLES.SUPER_ADMIN,
    PLATFORM_ROLES.PLATFORM_ADMIN,
  ]);
}

function isWriteAdmin(roles = []) {
  return hasAnyRole(roles, WRITE_ADMIN_ROLES);
}

function isBillingAdmin(roles = []) {
  return hasAnyRole(roles, BILLING_ADMIN_ROLES);
}

function isAccessAdmin(roles = []) {
  return hasAnyRole(roles, ACCESS_ADMIN_ROLES);
}

function isSupportAdmin(roles = []) {
  return roles.includes(PLATFORM_ROLES.SUPPORT_ADMIN);
}

function isPlatformAdmin(roles = []) {
  return hasAnyRole(roles, ALL_PLATFORM_ADMIN_ROLES);
}

/**
 * Resolve the highest-priority platform role for display / audit.
 */
function resolvePrimaryPlatformRole(roles = []) {
  for (const role of ROLE_PRIORITY) {
    if (roles.includes(role)) return role;
  }
  return roles.find((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r)) || null;
}

/**
 * Slide 13 permission matrix — legacy platform_admin retains full access.
 */
function getPlatformAdminPermissions(roles = []) {
  const full = isFullAdmin(roles);
  const write = isWriteAdmin(roles);
  const billing = isBillingAdmin(roles);
  const access = isAccessAdmin(roles);
  const support = isSupportAdmin(roles);
  const view = isPlatformAdmin(roles);

  const supportOnly = support && !write && !billing && !access && !full;

  return {
    canViewAdmin: view,
    canManageTenants: write,
    canManagePlans: write,
    canManageUpgrades: write,
    canManageAccountRequests: write,
    canManageBilling: billing,
    canManageAccess: access,
    canAssistOnboarding: support || write,
    canStartCheckout: write || billing,
    canDeleteTenants: write,
    canRunSeed: write,
    canManageContent: write,
    canManageSmtp: write,
    canInvitePlatformStaff: full,
    supportOnly,
    roles: roles.filter((r) => ALL_PLATFORM_ADMIN_ROLES.includes(r)),
    primaryRole: resolvePrimaryPlatformRole(roles),
    roleLabel: ROLE_LABELS[resolvePrimaryPlatformRole(roles)] || 'Platform Administrator',
  };
}

module.exports = {
  ROLE_LABELS,
  getPlatformAdminPermissions,
  resolvePrimaryPlatformRole,
  isPlatformAdmin,
  isFullAdmin,
  isWriteAdmin,
  isBillingAdmin,
  isAccessAdmin,
  isSupportAdmin,
};
