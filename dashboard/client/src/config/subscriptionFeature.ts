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

function getAllRoles(): string[] {
  try {
    const stored = localStorage.getItem('user_roles');
    if (stored) return JSON.parse(stored) as string[];
  } catch { /* ignore */ }
  const single = localStorage.getItem('user_role') || '';
  return single ? [single] : [];
}

export function isPlatformAdmin(): boolean {
  return getAllRoles().some((r) => PLATFORM_ADMIN_ROLE_NAMES.includes(r));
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
  return getAllRoles().includes('tenant_admin') || isPlatformAdmin();
}
