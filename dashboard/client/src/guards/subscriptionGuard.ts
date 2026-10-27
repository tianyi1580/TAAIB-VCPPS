import { isPublicNoLayoutPath } from '../config/publicPaths';
import type { RouteLocationNormalized } from 'vue-router';
import { PLATFORM_ADMIN_DEFAULT_PATH } from '../config/platformAdminTabRoutes';
import { SUBSCRIPTION_ENABLED, isPlatformAdmin, setTenantPermissions } from '../config/subscriptionFeature';
import { tenantApi } from '../api/subscriptionApi';
import type { TenantLifecycle, TenantPermissions } from '../types/subscription';

const ACTIVE: TenantLifecycle[] = ['Active', 'Provisioning', 'PaymentConfirmed'];
const OPEN_PATHS = ['/subscription', '/logged-out', '/subscription/signup', '/public/starter-use-cases', '/embed/starter-use-cases'];
const TENANT_SUBSCRIPTION_PATHS = ['/subscription/tenant', '/subscription/dashboard', '/subscription/plan', '/subscription/users', '/subscription/access', '/industry-explorer'];

let _cache: {
  companyId: string;
  lifecycleStatus: TenantLifecycle | null;
  hasTenant: boolean;
  upgradePaymentPending: boolean;
  permissions: TenantPermissions | null;
  ts: number;
} | null = null;
const CACHE_TTL = 60_000;

function isOpenPath(path: string) {
  return OPEN_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

function isTenantSubscriptionPath(path: string) {
  return TENANT_SUBSCRIPTION_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

export function clearSubscriptionCache() {
  _cache = null;
}

async function resolveStatus(companyId: string) {
  if (_cache && _cache.companyId === companyId && Date.now() - _cache.ts < CACHE_TTL) {
    return {
      hasTenant: _cache.hasTenant,
      lifecycleStatus: _cache.lifecycleStatus,
      upgradePaymentPending: _cache.upgradePaymentPending,
      permissions: _cache.permissions,
    };
  }
  try {
    const { context } = await tenantApi.getContext(companyId);
    const hasTenant = Boolean(context?.tenant);
    const lifecycleStatus = (context?.tenant?.lifecycleStatus as TenantLifecycle) ?? null;
    const upgradePaymentPending = Boolean(context?.upgradePaymentPending);
    const permissions = context?.permissions ?? null;
    setTenantPermissions(permissions);
    _cache = { companyId, hasTenant, lifecycleStatus, upgradePaymentPending, permissions, ts: Date.now() };
    return { hasTenant, lifecycleStatus, upgradePaymentPending, permissions };
  } catch {
    return { hasTenant: false, lifecycleStatus: null, upgradePaymentPending: false, permissions: null };
  }
}

export async function subscriptionGuard(to: RouteLocationNormalized) {
  if (!SUBSCRIPTION_ENABLED) return true;
  if (isOpenPath(to.path) || isPublicNoLayoutPath(to.path)) return true;

  // Platform admins can always access admin routes; redirect away from tenant-only routes
  if (isPlatformAdmin()) {
    if (isTenantSubscriptionPath(to.path)) {
      return { path: PLATFORM_ADMIN_DEFAULT_PATH };
    }
    if (to.path === '/subscription/admin') {
      return { path: PLATFORM_ADMIN_DEFAULT_PATH };
    }
    return true;
  }

  const companyId = localStorage.getItem('companyID');
  if (!companyId) return true;

  const { hasTenant, lifecycleStatus, upgradePaymentPending, permissions } = await resolveStatus(companyId);

  const requiredPerm = to.meta.tenantPermission as keyof TenantPermissions | undefined;
  if (requiredPerm && permissions && permissions[requiredPerm] === false) {
    return { path: '/subscription/dashboard', query: { status: 'forbidden' } };
  }

  if (!hasTenant) return true;
  if (lifecycleStatus && ACTIVE.includes(lifecycleStatus)) return true;
  // Upgrade approved awaiting payment: keep platform access on current plan until checkout
  if (upgradePaymentPending) return true;

  // Allow navigation to home and subscription-specific pages even when not active
  if (to.path === '/' || isTenantSubscriptionPath(to.path)) return true;
  // Redirect to the subscription dashboard with status context
  return { path: '/subscription/dashboard', query: { status: lifecycleStatus || 'pending' } };
}
