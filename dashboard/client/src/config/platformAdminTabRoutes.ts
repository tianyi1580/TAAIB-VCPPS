/** Platform Admin — Subscription tab ids (internal) ↔ URL slugs under /subscription/admin */

export type PlatformAdminTab =
  | 'dashboard'
  | 'account_requests'
  | 'tenants'
  | 'upgrades'
  | 'plans'
  | 'stripe_mappings'
  | 'access'
  | 'payment'
  | 'legacy_users'
  | 'industry_starters'
  | 'scaffolding_copy'
  | 'azure_backup'
  | 'basyx_orphans'
  | 'gateway_jobs'
  | 'content_management'
  | 'platform_staff'
  | 'audit';

export const PLATFORM_ADMIN_BASE_PATH = '/subscription/admin';
export const PLATFORM_ADMIN_DEFAULT_PATH = `${PLATFORM_ADMIN_BASE_PATH}/dashboard`;

const TAB_TO_SLUG: Record<PlatformAdminTab, string> = {
  dashboard: 'dashboard',
  account_requests: 'account-request',
  tenants: 'tenants',
  legacy_users: 'legacy-users',
  industry_starters: 'industry-starters',
  scaffolding_copy: 'scaffolding-copy',
  azure_backup: 'azure-backup',
  basyx_orphans: 'basyx-orphans',
  gateway_jobs: 'gateway-jobs',
  content_management: 'content-management',
  upgrades: 'upgrade-requests',
  plans: 'plans',
  stripe_mappings: 'stripe-mappings',
  access: 'access-mapping',
  payment: 'payment-config',
  platform_staff: 'platform-staff',
  audit: 'audit-log',
};

const SLUG_TO_TAB = Object.fromEntries(
  Object.entries(TAB_TO_SLUG).map(([tab, slug]) => [slug, tab as PlatformAdminTab]),
) as Record<string, PlatformAdminTab>;

export const PLATFORM_ADMIN_TAB_SLUGS = Object.values(TAB_TO_SLUG);

export function platformAdminTabToPath(tab: PlatformAdminTab): string {
  return `${PLATFORM_ADMIN_BASE_PATH}/${TAB_TO_SLUG[tab]}`;
}

export function platformAdminSlugToTab(slug: string | undefined | null): PlatformAdminTab | null {
  if (!slug) return null;
  return SLUG_TO_TAB[String(slug).trim().toLowerCase()] ?? null;
}

export function isPlatformAdminRoute(path: string): boolean {
  return path === PLATFORM_ADMIN_BASE_PATH || path.startsWith(`${PLATFORM_ADMIN_BASE_PATH}/`);
}
