/** Feature flag: show subscription module routes in UI */
export const SUBSCRIPTION_MODULE_ENABLED =
  import.meta.env.VITE_SUBSCRIPTION_MODULE_ENABLED !== 'false';

export function isPlatformAdmin(): boolean {
  const role = localStorage.getItem('user_role') || '';
  return role === 'platform_admin' || role === 'admin';
}

export function isTenantAdmin(): boolean {
  const role = localStorage.getItem('user_role') || '';
  return role === 'tenant_admin' || isPlatformAdmin();
}
