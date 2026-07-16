import { isPublicNoLayoutPath } from '../config/publicPaths';
import type { RouteLocationNormalized } from 'vue-router';
import { SUBSCRIPTION_ENABLED, isPlatformAdmin } from '../config/subscriptionFeature';
import { tenantApi } from '../api/subscriptionApi';
import type { TenantLifecycle } from '../types/subscription';

const ACTIVE: TenantLifecycle[] = ['Active', 'Provisioning', 'PaymentConfirmed'];
const OPEN_PATHS = ['/subscription', '/logged-out', '/subscription/signup'];
const TENANT_SUBSCRIPTION_PATHS = ['/subscription/tenant', '/subscription/dashboard', '/subscription/plan', '/subscription/users', '/subscription/access'];

let _cache: {
  companyId: string;
  lifecycleStatus: TenantLifecycle | null;
  hasTenant: boolean;
  upgradePaymentPending: boolean;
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
    };
  }
  try {
    const { context } = await tenantApi.getContext(companyId);
    const hasTenant = Boolean(context?.tenant);
    const lifecycleStatus = (context?.tenant?.lifecycleStatus as TenantLifecycle) ?? null;
    const upgradePaymentPending = Boolean(context?.upgradePaymentPending);
    _cache = { companyId, hasTenant, lifecycleStatus, upgradePaymentPending, ts: Date.now() };
    return { hasTenant, lifecycleStatus, upgradePaymentPending };
  } catch {
    return { hasTenant: false, lifecycleStatus: null, upgradePaymentPending: false };
  }
}

export async function subscriptionGuard(to: RouteLocationNormalized) {
  if (!SUBSCRIPTION_ENABLED) return true;
  if (isOpenPath(to.path) || isPublicNoLayoutPath(to.path)) return true;

  // Platform admins can always access admin routes; redirect away from tenant-only routes
  if (isPlatformAdmin()) {
    if (isTenantSubscriptionPath(to.path)) {
      return { path: '/subscription/admin' };
    }
    return true;
  }

  const companyId = localStorage.getItem('companyID');
  if (!companyId) return true;

  const { hasTenant, lifecycleStatus, upgradePaymentPending } = await resolveStatus(companyId);
  if (!hasTenant) return true;
  if (lifecycleStatus && ACTIVE.includes(lifecycleStatus)) return true;
  // Upgrade approved awaiting payment: keep platform access on current plan until checkout
  if (upgradePaymentPending) return true;

  // Allow navigation to home and subscription-specific pages even when not active
  if (to.path === '/' || isTenantSubscriptionPath(to.path)) return true;
  // Redirect to the subscription dashboard with status context
  return { path: '/subscription/dashboard', query: { status: lifecycleStatus || 'pending' } };
}
