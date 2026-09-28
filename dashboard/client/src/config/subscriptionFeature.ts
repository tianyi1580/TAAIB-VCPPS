import type { TenantPermissions } from '../types/subscription';

/** Feature flag — subscription module UI is on by default. Set VITE_SUBSCRIPTION_DISABLED=true to hide all subscription routes. */
export const SUBSCRIPTION_ENABLED = import.meta.env.VITE_SUBSCRIPTION_DISABLED !== 'true';

const PLATFORM_ADMIN_ROLE_NAMES = [
  'platform_super_admin',
  'platform_subscription_admin',
  'platform_billing_admin',
  'platform_access_admin',
  'platform_support_admin',
  'platform_admin',
];

let cachedTenantPermissions: TenantPermissions | null = null;

export function setTenantPermissions(perms: TenantPermissions | null) {
  cachedTenantPermissions = perms;
}

export function getTenantPermissionsCache(): TenantPermissions | null {
  return cachedTenantPermissions;
}

function getAllRoles(): string[] {
  try {
    const stored = localStorage.getItem('user_roles');
    if (stored) return JSON.parse(stored) as string[];
  } catch { /* ignore */ }
  const single = localStorage.getItem('user_role') || '';
  return single ? [single] : [];
}

export function isIndustryExplorerPlan(planCode?: string | null): boolean {
  const code = String(planCode || '').toLowerCase();
  if (code === 'level0' || code === 'level1') return true;
  if (code && code !== 'level0' && code !== 'level1') return false;
  return getAllRoles().some((r) => {
    const n = String(r).toLowerCase();
    return n === 'level0' || n === 'level1';
  });
}

export function isPlatformAdmin(): boolean {
  return getAllRoles().some((r) => PLATFORM_ADMIN_ROLE_NAMES.includes(r));
}

/** Super / legacy platform_admin — can force-delete sims with Intelligence Layer sessions. */
export function isFullPlatformAdmin(): boolean {
  const roles = getAllRoles();
  return roles.includes('platform_super_admin') || roles.includes('platform_admin');
}

export function isBillingAdmin(): boolean {
  const roles = getAllRoles();
  return roles.includes('platform_super_admin') || roles.includes('platform_billing_admin') || roles.includes('platform_admin');
}

export function isAccessAdmin(): boolean {
  const roles = getAllRoles();
  return roles.includes('platform_super_admin') || roles.includes('platform_access_admin') || roles.includes('platform_admin');
}

export function isTenantAdmin(): boolean {
  if (isPlatformAdmin()) return true;
  return cachedTenantPermissions?.canManageUsers === true;
}

export function canManageTenantBilling(): boolean {
  if (isPlatformAdmin()) return true;
  return cachedTenantPermissions?.canStartCheckout === true;
}

export function canCreateSimulation(): boolean {
  if (isPlatformAdmin()) return true;
  return cachedTenantPermissions?.canCreateSimulation !== false;
}

export function canInviteTenantUsers(): boolean {
  if (isPlatformAdmin()) return true;
  return cachedTenantPermissions?.canInviteUsers === true;
}
