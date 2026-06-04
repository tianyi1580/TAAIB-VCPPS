import type { RouteLocationNormalized } from 'vue-router';
import { SUBSCRIPTION_MODULE_ENABLED, isPlatformAdmin } from '../config/subscriptionFeature';
import { subscriptionApi } from '../api/subscriptionApi';

/** Tenant states that may use gated platform modules */
const ACTIVE_TENANT_STATUSES = ['Active', 'Provisioning', 'PaymentConfirmed'];

const OPEN_PATH_PREFIXES = ['/subscription', '/logged-out'];

let cachedCompanyId: string | null = null;
let cachedStatus: string | null = null;
let cachedHasTenant = false;
let cacheAt = 0;
const CACHE_MS = 60_000;

function isOpenPath(path: string) {
  return OPEN_PATH_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

async function resolveTenantStatus(companyId: string): Promise<{
  hasTenant: boolean;
  lifecycleStatus: string | null;
}> {
  const now = Date.now();
  if (cachedCompanyId === companyId && now - cacheAt < CACHE_MS) {
    return { hasTenant: cachedHasTenant, lifecycleStatus: cachedStatus };
  }
  try {
    const { context } = await subscriptionApi.getContext(companyId);
    const hasTenant = Boolean(context?.tenant);
    const lifecycleStatus = context?.tenant?.lifecycleStatus ?? null;
    cachedCompanyId = companyId;
    cachedHasTenant = hasTenant;
    cachedStatus = lifecycleStatus;
    cacheAt = now;
    return { hasTenant, lifecycleStatus };
  } catch {
    return { hasTenant: false, lifecycleStatus: null };
  }
}

export function clearSubscriptionGuardCache() {
  cachedCompanyId = null;
  cachedStatus = null;
  cacheAt = 0;
}

export async function subscriptionRouteGuard(to: RouteLocationNormalized) {
  if (!SUBSCRIPTION_MODULE_ENABLED) return true;
  if (isOpenPath(to.path)) return true;
  if (isPlatformAdmin()) return true;

  const companyId = localStorage.getItem('companyID');
  if (!companyId) return true;

  const { hasTenant, lifecycleStatus } = await resolveTenantStatus(companyId);
  if (!hasTenant) return true;

  if (lifecycleStatus && ACTIVE_TENANT_STATUSES.includes(lifecycleStatus)) {
    const feature = to.meta.subscriptionFeature as string | undefined;
    if (feature) {
      try {
        const result = await subscriptionApi.checkCanAccess(companyId, feature, 'view');
        if (!result.allowed && result.reason !== 'no_tenant_record_legacy') {
          return { path: '/subscription/access', query: { blocked: feature } };
        }
      } catch {
        /* allow on API failure for resilience */
      }
    }
    return true;
  }

  if (to.path === '/') return true;
  return { path: '/subscription/tenant', query: { pending: lifecycleStatus || 'unknown' } };
}
