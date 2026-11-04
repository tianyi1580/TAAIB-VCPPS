<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { adminApi, configApi, type PlatformAdminPermissions } from '../../api/subscriptionApi';
import type { SubscriptionTenant, SubscriptionPlan, AccessMapping, PlanMapping, TenantFeatureProvisioning, ConsultationHoursSummary } from '../../types/subscription';
import IndustryStartersAdminTab from './IndustryStartersAdminTab.vue';
import ScaffoldingCopyAdminTab from './ScaffoldingCopyAdminTab.vue';
import AzureBackupAdminTab from '../../features/azure-backup/AzureBackupAdminTab.vue';
import ContentManagementAdminTab from './ContentManagementAdminTab.vue';
import BasyxOrphansAdminTab from './BasyxOrphansAdminTab.vue';
import GatewayJobsAdminTab from './GatewayJobsAdminTab.vue';
import {
  PLATFORM_ADMIN_DEFAULT_PATH,
  platformAdminSlugToTab,
  platformAdminTabToPath,
  type PlatformAdminTab,
} from '../../config/platformAdminTabRoutes';

const props = defineProps<{ tabSlug?: string }>();

type Tab = PlatformAdminTab;

const route = useRoute();
const router = useRouter();
const activeTab = ref<Tab>('dashboard');
const industryStartersTab = ref<{ load: () => Promise<void> } | null>(null);
const contentManagementTab = ref<{ load: () => Promise<void> } | null>(null);
const basyxOrphansTab = ref<{ load: () => Promise<void> } | null>(null);
const gatewayJobsTab = ref<{ load: () => Promise<void> } | null>(null);
const allTabs: { id: Tab; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'account_requests', label: 'Account Requests' },
  { id: 'tenants', label: 'Tenants' },
  { id: 'legacy_users', label: 'Legacy Users' },
  { id: 'industry_starters', label: 'Industry Starters' },
  { id: 'scaffolding_copy', label: 'Copy Scaffolding' },
  { id: 'azure_backup', label: 'Azure Backup' },
  { id: 'basyx_orphans', label: 'BaSyx Orphans' },
  { id: 'gateway_jobs', label: 'Gateway Jobs' },
  { id: 'content_management', label: 'Content Management' },
  { id: 'upgrades', label: 'Upgrade Requests' },
  { id: 'plans', label: 'Plans' },
  { id: 'stripe_mappings', label: 'Stripe Mappings' },
  { id: 'access', label: 'Access Mapping' },
  { id: 'payment', label: 'Payment Config' },
  { id: 'platform_staff', label: 'Platform Staff' },
  { id: 'audit', label: 'Audit Log' },
];

const adminProfile = ref<{ roleLabel?: string; primaryRole?: string; roles?: string[]; permissions?: PlatformAdminPermissions } | null>(null);
const perms = computed(() => adminProfile.value?.permissions ?? null);
const isSuperAdmin = computed(() => (adminProfile.value?.roles || []).includes('platform_super_admin'));
const tabs = computed(() => {
  let list = allTabs;
  if (!perms.value?.canInvitePlatformStaff) list = list.filter((t) => t.id !== 'platform_staff');
  if (!perms.value?.canManageTenants) list = list.filter((t) => t.id !== 'legacy_users');
  if (!perms.value?.canManageContent) list = list.filter((t) => t.id !== 'content_management');
  if (!isSuperAdmin.value) list = list.filter((t) => t.id !== 'scaffolding_copy');
  return list;
});

async function loadAdminProfile() {
  try {
    const r = await adminApi.getMe();
    adminProfile.value = r;
  } catch {
    adminProfile.value = null;
  }
}

const loading = ref(false);
const flash = ref('');
const flashType = ref<'ok' | 'err'>('ok');

function showFlash(msg: string, type: 'ok' | 'err' = 'ok') {
  flash.value = msg; flashType.value = type;
  setTimeout(() => (flash.value = ''), 4000);
}

function apiErr(e: unknown, fallback: string) {
  const ax = e as { response?: { data?: { message?: string } }; message?: string };
  return ax?.response?.data?.message || (e instanceof Error ? e.message : '') || fallback;
}

// ─── Analytics Dashboard ────────────────────────────────────────────────────
interface TenantStats {
  active: number;
  pending: number;
  review: number;
  suspended: number;
  rejected: number;
  approvedPendingPayment: number;
}
interface AnalyticsData {
  tenantStats?: TenantStats;
  planDistribution?: Array<{ planCode: string; count: number }>;
  simulationsThisMonth?: number;
  paymentFailures?: number;
  newTenantsThisMonth?: number;
  upcomingRenewals?: number;
  failedPaymentEvents?: Array<Record<string, unknown>>;
  upcomingRenewalList?: Array<Record<string, unknown>>;
  pendingDocuments?: Array<Record<string, unknown>>;
}
const analytics = ref<AnalyticsData | null>(null);

// Computed helpers so templates never need `as` casts
const approvedPendingPayment = computed(() => analytics.value?.tenantStats?.approvedPendingPayment ?? 0);
const upcomingRenewals = computed(() => analytics.value?.upcomingRenewals ?? 0);

async function loadAnalytics() {
  try {
    const r = await adminApi.getAnalytics();
    analytics.value = r;
  } catch { /* may not have data yet */ }
}

// ─── Upgrade Requests ───────────────────────────────────────────────────────
interface UpgradeRequest { _id: string; requestStatus: string; requestReason: string; requestedBy: string; tenantId: Record<string, unknown>; requestedPlanId: Record<string, unknown> }
const upgradeRequests = ref<UpgradeRequest[]>([]);

async function loadUpgradeRequests() {
  try {
    const r = await adminApi.listUpgradeRequests();
    upgradeRequests.value = r.requests || [];
  } catch { /* empty */ }
}

async function approveUpgrade(id: string, bypassPayment = false) {
  const r = await adminApi.approveUpgradeRequest(id, bypassPayment ? { bypassPayment: true } : {});
  await loadUpgradeRequests();
  if (bypassPayment) {
    showFlash('Upgrade approved with payment bypass — provisioned without Stripe');
  } else if (r.requiresCheckout || r.requiresPayment) {
    showFlash('Upgrade approved — tenant status set to ApprovedPendingPayment. Client will see Stripe checkout.');
  } else {
    showFlash('Upgrade approved and provisioned');
  }
}

async function rejectUpgrade(id: string) {
  await adminApi.rejectUpgradeRequest(id, 'Rejected by administrator');
  await loadUpgradeRequests();
  showFlash('Upgrade rejected');
}

async function deleteUpgradeRequest(id: string) {
  if (!confirm('Delete this upgrade request? This cannot be undone.')) return;
  await adminApi.deleteUpgradeRequest(id);
  await loadUpgradeRequests();
  showFlash('Upgrade request deleted');
}

// ─── Account sign-up requests ────────────────────────────────────────────────
interface AccountSignupRequest {
  _id: string;
  username: string;
  email: string;
  firstName?: string;
  lastName?: string;
  status: string;
  submittedAt?: string;
  createdAt?: string;
}

const accountRequests = ref<AccountSignupRequest[]>([]);
const accountRequestFilter = ref('PendingApproval');
const accountReviewNotes = ref('');

async function loadAccountRequests() {
  try {
    const r = await adminApi.getAccountRequests(accountRequestFilter.value || undefined);
    accountRequests.value = r.requests || [];
  } catch { accountRequests.value = []; }
}

async function approveAccountRequest(id: string) {
  try {
    await adminApi.approveAccountRequest(id, accountReviewNotes.value || undefined);
    showFlash('Account approved — user can sign in');
    accountReviewNotes.value = '';
    await loadAccountRequests();
  } catch (e: unknown) { showFlash(apiErr(e, 'Approve failed'), 'err'); }
}

async function rejectAccountRequest(id: string) {
  const notes = accountReviewNotes.value.trim() || 'Rejected by administrator';
  if (!confirm('Reject this account request?')) return;
  try {
    await adminApi.rejectAccountRequest(id, notes);
    showFlash('Account request rejected');
    accountReviewNotes.value = '';
    await loadAccountRequests();
  } catch (e: unknown) { showFlash(apiErr(e, 'Reject failed'), 'err'); }
}

async function deleteAccountRequest(id: string) {
  const row = accountRequests.value.find((r) => r._id === id);
  const alreadyOnboarded = row?.status === 'Approved';
  const warn = alreadyOnboarded
    ? `Remove ${row?.email || 'this request'} from the list? Their organisation and Keycloak login are kept.`
    : 'Delete this account request? This also removes the Keycloak login and related user data so lists stay consistent.';
  if (!confirm(warn)) return;
  try {
    const result = await adminApi.deleteAccountRequest(id) as { cleanup?: { tenantKept?: string } };
    if (result?.cleanup?.tenantKept) {
      showFlash(`Removed from the list. Tenant "${result.cleanup.tenantKept}" was not deleted.`);
    } else {
      showFlash('Account request and related user data deleted');
    }
    await loadAccountRequests();
  } catch (e: unknown) { showFlash(apiErr(e, 'Delete failed'), 'err'); }
}

// ─── Tenants ────────────────────────────────────────────────────────────────
const tenants = ref<SubscriptionTenant[]>([]);
const tenantTotal = ref(0);
const tenantPage = ref(1);
const statusFilter = ref('');
const selectedTenant = ref<SubscriptionTenant | null>(null);
const selectedTenantDetail = ref<{
  tenant?: SubscriptionTenant & Record<string, unknown>;
  subscription?: Record<string, unknown>;
  tenantUsers?: Array<Record<string, unknown>>;
  featureProvisioning?: TenantFeatureProvisioning[];
  consultationHours?: ConsultationHoursSummary;
} | null>(null);
const tenantDocuments = ref<Array<Record<string, unknown>>>([]);
const tenantUserRoleDrafts = ref<Record<string, string>>({});
const tenantUserInviteForm = ref({
  email: '',
  role: 'simulation_user',
  firstName: '',
  lastName: '',
  jobTitle: '',
  department: '',
  country: '',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  phone: '',
  phoneCountryCode: '+1',
  mfaRequired: false,
  requiresTenantApproval: true,
});
const reviewPlanId = ref('');
const reviewNotes = ref('');
const reviewRiskFlag = ref('none');
const plans = ref<SubscriptionPlan[]>([]);
const adminConsultHours = ref('');
const adminConsultDescription = ref('');
const adminConsultAllowOverage = ref(false);
const adminConsultEntryType = ref<'consumption' | 'adjustment'>('consumption');

async function adminRecordConsultationHours() {
  if (!selectedTenant.value) return;
  const hours = Number(adminConsultHours.value);
  if (!Number.isFinite(hours) || hours <= 0) {
    showFlash('Enter a positive number of hours', 'err');
    return;
  }
  try {
    await adminApi.recordTenantConsultationHours(selectedTenant.value._id, {
      hours,
      description: adminConsultDescription.value,
      entryType: adminConsultEntryType.value,
      allowOverage: adminConsultAllowOverage.value,
    });
    showFlash('Consultation hours updated');
    adminConsultHours.value = '';
    adminConsultDescription.value = '';
    await selectTenant(selectedTenant.value);
  } catch (e: unknown) {
    showFlash(e instanceof Error ? e.message : 'Failed to record consultation hours', 'err');
  }
}

async function loadTenants() {
  loading.value = true;
  try {
    const r = await adminApi.getTenants(statusFilter.value || undefined, tenantPage.value);
    tenants.value = r.tenants || [];
    tenantTotal.value = r.total || 0;
  } catch (e: unknown) { showFlash(e instanceof Error ? e.message : 'Error', 'err'); }
  finally { loading.value = false; }
}

async function selectTenant(t: SubscriptionTenant) {
  selectedTenant.value = t;
  reviewNotes.value = '';
  reviewRiskFlag.value = t.fraudFlag || 'none';
  const d = await adminApi.getTenant(t._id);
  selectedTenantDetail.value = d;
  tenantUserRoleDrafts.value = Object.fromEntries(((d?.tenantUsers || []) as Array<Record<string, unknown>>).map((u) => [String(u._id), String(u.role || '')]));
  if (d?.tenant) selectedTenant.value = d.tenant as SubscriptionTenant;
  reviewPlanId.value = resolveReviewPlanId(selectedTenant.value);
  try {
    const docs = await adminApi.getTenantDocuments(t._id);
    tenantDocuments.value = docs.documents || [];
  } catch {
    tenantDocuments.value = [];
  }
}

function resolveReviewPlanId(tenant: SubscriptionTenant | null | undefined) {
  if (!tenant) return '';
  const approved = tenant.approvedPlanId as unknown;
  if (approved) {
    const id = typeof approved === 'object' && approved
      ? String((approved as { _id?: string })._id || '')
      : String(approved);
    if (id && plans.value.some((p) => p._id === id)) return id;
  }
  const code = String(tenant.requestedPlanCode || '').trim();
  if (!code) return '';
  const match = plans.value.find((p) => p.planCode === code);
  return match?._id || '';
}

async function adminSetTenantUserStatus(userId: string, status: string) {
  if (!selectedTenant.value) return;
  try {
    await adminApi.updateTenantUserStatus(selectedTenant.value._id, userId, { status });
    showFlash(`Tenant user status updated to ${status}`);
    await selectTenant(selectedTenant.value);
  } catch (e: unknown) {
    showFlash(e instanceof Error ? e.message : 'Failed to update user status', 'err');
  }
}

async function adminSaveTenantUserRole(userId: string) {
  if (!selectedTenant.value) return;
  try {
    await adminApi.updateTenantUserRole(selectedTenant.value._id, userId, { role: tenantUserRoleDrafts.value[userId] });
    showFlash('Tenant user role updated');
    await selectTenant(selectedTenant.value);
  } catch (e: unknown) {
    showFlash(e instanceof Error ? e.message : 'Failed to update user role', 'err');
  }
}

async function adminResendTenantInvitation(userId: string) {
  if (!selectedTenant.value) return;
  try {
    await adminApi.resendTenantInvitation(selectedTenant.value._id, userId);
    showFlash('Invitation resent');
  } catch (e: unknown) {
    showFlash(e instanceof Error ? e.message : 'Failed to resend invitation', 'err');
  }
}

async function adminInviteTenantUser() {
  if (!selectedTenant.value || !tenantUserInviteForm.value.email) return;
  try {
    await adminApi.inviteTenantUser(selectedTenant.value._id, { ...tenantUserInviteForm.value });
    showFlash('Tenant user invited');
    tenantUserInviteForm.value.email = '';
    tenantUserInviteForm.value.firstName = '';
    tenantUserInviteForm.value.lastName = '';
    await selectTenant(selectedTenant.value);
  } catch (e: unknown) {
    showFlash(e instanceof Error ? e.message : 'Failed to invite tenant user', 'err');
  }
}

async function reviewDocument(docId: string, reviewStatus: string) {
  try {
    await adminApi.reviewTenantDocument(docId, { reviewStatus });
    showFlash(`Document ${reviewStatus}`);
    if (selectedTenant.value) {
      const docs = await adminApi.getTenantDocuments(selectedTenant.value._id);
      tenantDocuments.value = docs.documents || [];
    }
  } catch (e: unknown) {
    showFlash(e instanceof Error ? e.message : 'Document review failed', 'err');
  }
}

function detailValue(value: unknown, fallback = '—') {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

function formatDate(value: unknown) {
  if (!value) return '—';
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString();
}

function recordField(obj: unknown, key: string) {
  return obj && typeof obj === 'object' ? (obj as Record<string, unknown>)[key] : undefined;
}

function analyticsTenantLabel(value: unknown) {
  return String(recordField(value, 'displayName') || value || '—');
}

function analyticsPlanLabel(value: unknown) {
  return String(recordField(value, 'planDisplayName') || recordField(value, 'planCode') || 'plan');
}

function provisioningBadgeClass(status: string) {
  if (status === 'provisioned') return 'bg-green-900/40 text-green-300 border border-green-700';
  if (status === 'suspended') return 'bg-amber-900/40 text-amber-300 border border-amber-700';
  if (status === 'error') return 'bg-red-900/40 text-red-300 border border-red-700';
  if (status === 'not_required') return 'bg-gray-800 text-gray-500 border border-gray-700';
  return 'bg-blue-900/40 text-blue-300 border border-blue-700';
}

async function suspendSelectedTenant() {
  if (!selectedTenant.value) return;
  const reason = reviewNotes.value.trim() || 'Suspended by administrator';
  if (!confirm(`Suspend tenant "${selectedTenant.value.displayName}"?`)) return;
  try {
    await adminApi.suspendTenant(selectedTenant.value._id, reason);
    showFlash('Tenant suspended');
    selectedTenant.value = null;
    selectedTenantDetail.value = null;
    await loadTenants();
  } catch (e: unknown) { showFlash(e instanceof Error ? e.message : 'Error', 'err'); }
}

async function reviewTenant(action: string) {
  if (!selectedTenant.value) return;
  try {
    await adminApi.reviewTenant(selectedTenant.value._id, { action, planId: reviewPlanId.value || undefined, notes: reviewNotes.value, riskFlag: reviewRiskFlag.value });
    if (action === 'approve_bypass') {
      showFlash('Tenant activated with payment bypass (no Stripe required)');
    } else {
      showFlash(`Tenant ${action} completed`);
    }
    selectedTenant.value = null;
    selectedTenantDetail.value = null;
    await loadTenants();
  } catch (e: unknown) { showFlash(e instanceof Error ? e.message : 'Error', 'err'); }
}

async function startCheckout(tenantId: string) {
  const base = window.location.origin;
  const r = await adminApi.startCheckout(tenantId, `${base}/subscription/tenant?payment=success`, `${base}/subscription/tenant?payment=cancel`);
  if (r.session?.url) window.open(r.session.url, '_blank');
}

async function deleteTenant() {
  if (!selectedTenant.value) return;
  const name = selectedTenant.value.displayName || selectedTenant.value.legalName || selectedTenant.value._id;
  if (!confirm(`HARD DELETE: This will permanently delete tenant "${name}" and their data: Keycloak logins, Grafana org, Node-RED simulations, Influx and Timescale telemetry, and Mongo records.\n\nThe shared Node-RED editor stays. This cannot be undone. Are you sure?`)) return;
  try {
    await adminApi.deleteTenant(selectedTenant.value._id);
    showFlash(`Tenant "${name}" permanently deleted`);
    selectedTenant.value = null;
    await loadTenants();
  } catch (e: unknown) { showFlash(e instanceof Error ? e.message : 'Delete failed', 'err'); }
}

async function seed() {
  await adminApi.seed();
  showFlash('Plans and mappings seeded');
  await loadPlans();
}

const STATUS_OPTIONS = ['', 'EmailVerificationPending', 'UnderReview', 'MoreInfoRequired', 'ApprovedPendingPayment', 'PaymentPending', 'Active', 'Suspended', 'Rejected'];

// ─── Plans ──────────────────────────────────────────────────────────────────
interface PlanEditForm {
  maxUsers?: number;
  maxSimulationsPerMonth?: number;
  requiresPayment?: boolean;
  isActivePlan?: boolean;
  planVisibility?: string;
  displayPrice?: number;
  paymentCollectionEnabled?: boolean;
  trialDurationDays?: number | null;
}
const editingPlan = ref<SubscriptionPlan | null>(null);
const planEditForm = ref<PlanEditForm>({});

async function loadPlans() {
  const r = await adminApi.getPlans();
  plans.value = r.plans || [];
}

function startEditPlan(p: SubscriptionPlan) {
  editingPlan.value = p;
  planEditForm.value = {
    maxUsers: p.maxUsers,
    maxSimulationsPerMonth: p.maxSimulationsPerMonth,
    requiresPayment: p.requiresPayment,
    isActivePlan: p.isActivePlan,
    planVisibility: p.planVisibility,
    displayPrice: p.displayPrice,
    paymentCollectionEnabled: (p as SubscriptionPlan & { paymentCollectionEnabled?: boolean }).paymentCollectionEnabled ?? true,
    trialDurationDays: p.trialDurationDays ?? null,
  };
}

async function savePlan() {
  if (!editingPlan.value) return;
  const payload: PlanEditForm = { ...planEditForm.value };
  const days = payload.trialDurationDays;
  if (days === null || days === undefined || days === ('' as unknown as number) || Number.isNaN(Number(days)) || Number(days) < 1) {
    payload.trialDurationDays = null;
  } else {
    payload.trialDurationDays = Number(days);
  }
  await adminApi.updatePlan(editingPlan.value._id, payload as unknown as Record<string, unknown>);
  editingPlan.value = null;
  await loadPlans();
  showFlash('Plan updated');
}

// ─── Stripe Mappings ─────────────────────────────────────────────────────────
const planMappings = ref<PlanMapping[]>([]);
const mappingForm = ref({ planId: '', stripeProductId: '', stripePriceId: '', billingType: 'monthly', displayPrice: 0, currency: 'USD', requiresManualQuote: false });

async function loadPlanMappings() {
  const r = await adminApi.getPlanMappings();
  planMappings.value = r.mappings || [];
}

async function savePlanMapping() {
  const plan = plans.value.find((p) => p._id === mappingForm.value.planId);
  if (!plan) { showFlash('Select a plan first', 'err'); return; }
  await adminApi.upsertPlanMapping({ ...mappingForm.value, planCode: plan.planCode, planName: plan.planName });
  await loadPlanMappings();
  showFlash('Mapping saved');
}

// ─── Access Mapping ──────────────────────────────────────────────────────────
const accessMappings = ref<AccessMapping[]>([]);
const editingMapping = ref<AccessMapping | null>(null);
const mappingEditScopes = ref('');
const syncingMappings = ref(false);
const lastSyncResult = ref('');

async function loadAccessMappings() {
  const r = await adminApi.getAccessMappings();
  accessMappings.value = r.mappings || [];
}

async function syncAccessMappings() {
  syncingMappings.value = true;
  lastSyncResult.value = '';
  try {
    const r = await adminApi.syncAccessMappingsToKeycloak();
    if (r.skipped) {
      lastSyncResult.value = r.message || 'Sync skipped — Keycloak admin credentials not configured';
    } else {
      lastSyncResult.value = `Synced ${r.synced || 0} mapping(s) to Keycloak` + (r.failed ? ` (${r.failed} failed)` : '');
    }
    await loadAccessMappings();
    showFlash(lastSyncResult.value);
  } catch (e: unknown) {
    lastSyncResult.value = e instanceof Error ? e.message : 'Sync failed';
    showFlash(lastSyncResult.value);
  } finally {
    syncingMappings.value = false;
  }
}

function editMapping(m: AccessMapping) {
  editingMapping.value = { ...m };
  mappingEditScopes.value = (m.scopes || []).join(', ');
}

async function saveAccessMapping() {
  if (!editingMapping.value) return;
  await adminApi.updateAccessMapping(editingMapping.value.featureKey, { ...editingMapping.value, scopes: mappingEditScopes.value.split(',').map((s) => s.trim()).filter(Boolean) });
  editingMapping.value = null;
  await loadAccessMappings();
  showFlash('Access mapping updated');
}

// ─── Payment Config ──────────────────────────────────────────────────────────
interface StripeConfig {
  secretKey: string;
  publishableKey: string;
  webhookSecret: string;
  mode: string;
  currency: string;
  paymentActivationPolicy: string;
  failedPaymentPolicy: string;
  defaultBillingInterval: string;
}
interface ConnectionStatus { ok: boolean; error?: string; testedAt?: string }

const stripeConfig = ref<StripeConfig>({ secretKey: '', publishableKey: '', webhookSecret: '', mode: 'test', currency: 'USD', paymentActivationPolicy: 'manual_approval_required', failedPaymentPolicy: 'grace_7_days', defaultBillingInterval: 'month' });
const stripeWebhookAt = ref('');
const stripeWebhookStatus = ref('');
const stripeIsConfigured = ref(false);
const stripeConnection = ref<ConnectionStatus | null>(null);
const smtpConfig = ref({ host: '', port: '587', user: '', pass: '', from: '', secure: 'false' });
const smtpEnvironment = ref<'development' | 'production'>('development');
const smtpIsConfigured = ref(false);
const smtpConnection = ref<ConnectionStatus | null>(null);
const configLoading = ref(false);
const stripeSaving = ref(false);
const smtpSaving = ref(false);
let smtpSkipEnvironmentWatch = false;

const SMTP_PRESETS = {
  development: { host: 'smtp.gmail.com', port: '587', secure: 'false' },
  production: { host: 'smtp-relay.brevo.com', port: '587', secure: 'false' },
} as const;

const smtpIsProduction = computed(() => smtpEnvironment.value === 'production');

function inferSmtpEnvironment(host: string, stored?: string): 'development' | 'production' {
  if (stored === 'production' || stored === 'development') return stored;
  const hostLc = String(host || '').toLowerCase();
  if (hostLc.includes('brevo')) return 'production';
  return 'development';
}

function applySmtpPreset(mode: 'development' | 'production', wipeCredentials = false) {
  const preset = SMTP_PRESETS[mode];
  smtpConfig.value.host = preset.host;
  smtpConfig.value.port = preset.port;
  smtpConfig.value.secure = preset.secure;
  if (wipeCredentials) {
    smtpConfig.value.user = '';
    smtpConfig.value.pass = '';
  }
}

watch(smtpEnvironment, (mode, prev) => {
  if (smtpSkipEnvironmentWatch || mode === prev) return;
  applySmtpPreset(mode, true);
});

watch(() => smtpConfig.value.secure, (secure) => {
  if (secure === 'true') smtpConfig.value.port = '465';
  else if (secure === 'false' && (smtpConfig.value.port === '465' || !smtpConfig.value.port)) {
    smtpConfig.value.port = '587';
  }
});

async function loadConfigs() {
  configLoading.value = true;
  try {
    const [stripe, smtp] = await Promise.all([
      configApi.getByType('stripe'),
      configApi.getByType('smtp'),
    ]);
    const configs = stripe.configs as Array<{ configKey: string; maskedValue: string; isSet?: boolean }>;
    const smtpConfigs = smtp.configs as Array<{ configKey: string; maskedValue: string; isSet?: boolean }>;
    const find = (arr: typeof configs, key: string) => arr.find((c) => c.configKey === key)?.maskedValue || '';
    const isSet = (arr: typeof configs, key: string) => !!arr.find((c) => c.configKey === key && c.isSet);

    stripeConfig.value.mode = find(configs, 'stripe_mode') || 'test';
    stripeConfig.value.currency = find(configs, 'stripe_default_currency') || 'USD';
    stripeConfig.value.paymentActivationPolicy = find(configs, 'stripe_payment_activation_policy') || 'manual_approval_required';
    stripeConfig.value.failedPaymentPolicy = find(configs, 'stripe_failed_payment_policy') || 'grace_7_days';
    stripeConfig.value.defaultBillingInterval = find(configs, 'stripe_default_billing_interval') || 'month';
    stripeWebhookAt.value = find(configs, 'stripe_last_webhook_at');
    stripeWebhookStatus.value = find(configs, 'stripe_last_webhook_status');
    stripeIsConfigured.value = isSet(configs, 'stripe_secret_key');
    const stripeConnRaw = find(configs, 'stripe_connection_status');
    stripeConnection.value = stripeConnRaw ? (() => { try { return JSON.parse(stripeConnRaw); } catch { return null; } })() : null;

    smtpConfig.value.host = find(smtpConfigs, 'smtp_host');
    smtpConfig.value.port = find(smtpConfigs, 'smtp_port') || '587';
    smtpConfig.value.from = find(smtpConfigs, 'smtp_from');
    smtpConfig.value.secure = find(smtpConfigs, 'smtp_secure') || 'false';
    smtpIsConfigured.value = isSet(smtpConfigs, 'smtp_host');
    const storedEnv = find(smtpConfigs, 'smtp_environment');
    smtpSkipEnvironmentWatch = true;
    smtpEnvironment.value = inferSmtpEnvironment(smtpConfig.value.host, storedEnv);
    if (!smtpConfig.value.host) {
      applySmtpPreset(smtpEnvironment.value, false);
    }
    smtpSkipEnvironmentWatch = false;
    const smtpConnRaw = find(smtpConfigs, 'smtp_connection_status');
    smtpConnection.value = smtpConnRaw ? (() => { try { return JSON.parse(smtpConnRaw); } catch { return null; } })() : null;
  } catch { /* no config yet */ }
  finally { configLoading.value = false; }
}

async function saveStripe() {
  stripeSaving.value = true;
  try {
    const cfg = stripeConfig.value;
    const r = await configApi.setStripe({ secretKey: cfg.secretKey || undefined, publishableKey: cfg.publishableKey || undefined, webhookSecret: cfg.webhookSecret || undefined, mode: cfg.mode, currency: cfg.currency, paymentActivationPolicy: cfg.paymentActivationPolicy, failedPaymentPolicy: cfg.failedPaymentPolicy, defaultBillingInterval: cfg.defaultBillingInterval });
    stripeConfig.value.secretKey = '';
    stripeConfig.value.publishableKey = '';
    stripeConfig.value.webhookSecret = '';
    if (r.connectionResult) stripeConnection.value = r.connectionResult;
    showFlash(r.connectionResult?.ok ? 'Stripe saved — connection verified ✓' : `Stripe saved — connection failed: ${r.connectionResult?.error || 'unknown'}`, r.connectionResult?.ok ? 'ok' : 'err');
    await loadConfigs();
  } finally { stripeSaving.value = false; }
}

async function clearStripe() {
  if (!confirm(
    'Clear Stripe configuration?\n\n'
    + 'This will also permanently remove all Stripe plan mappings (product IDs and price IDs).\n'
    + 'After switching to a different Stripe account you must create new mappings.\n\n'
    + 'This cannot be undone. Continue?'
  )) return;
  try {
    const r = await configApi.clearStripe();
    stripeIsConfigured.value = false;
    stripeConnection.value = null;
    planMappings.value = [];
    showFlash(
      r.mappingsDeleted
        ? `Stripe configuration cleared (${r.mappingsDeleted} plan mapping(s) removed)`
        : 'Stripe configuration and plan mappings cleared'
    );
    await loadConfigs();
    await loadPlanMappings();
  } catch (e: unknown) {
    showFlash(e instanceof Error ? e.message : 'Failed to clear Stripe configuration', 'err');
  }
}

async function saveSmtp() {
  if (!smtpConfig.value.host?.trim()) {
    showFlash('SMTP server is required', 'err');
    return;
  }
  if (!smtpConfig.value.user?.trim()) {
    showFlash(smtpIsProduction.value ? 'Brevo Login is required' : 'SMTP username is required', 'err');
    return;
  }
  if (!smtpIsConfigured.value && !smtpConfig.value.pass?.trim()) {
    showFlash(
      smtpIsProduction.value
        ? 'Brevo SMTP Key is required on first save'
        : 'SMTP password / app password is required on first save',
      'err',
    );
    return;
  }

  smtpSaving.value = true;
  try {
    const r = await configApi.setSmtp({
      host: smtpConfig.value.host.trim(),
      port: smtpConfig.value.port,
      user: smtpConfig.value.user.trim(),
      pass: smtpConfig.value.pass || undefined,
      from: smtpConfig.value.from?.trim() || undefined,
      secure: smtpConfig.value.secure,
      environment: smtpEnvironment.value,
    });
    smtpConfig.value.pass = '';
    if (r.connectionResult) smtpConnection.value = r.connectionResult;
    showFlash(r.connectionResult?.ok ? 'SMTP saved — connection verified ✓' : `SMTP saved — connection failed: ${r.connectionResult?.error || 'unknown'}`, r.connectionResult?.ok ? 'ok' : 'err');
    await loadConfigs();
  } catch (e: unknown) {
    showFlash(e instanceof Error ? e.message : 'Failed to save SMTP configuration', 'err');
  } finally { smtpSaving.value = false; }
}

async function clearSmtp() {
  if (!confirm('Clear all SMTP configuration?')) return;
  try {
    await configApi.clearSmtp();
    smtpIsConfigured.value = false;
    smtpConnection.value = null;
    smtpSkipEnvironmentWatch = true;
    smtpEnvironment.value = 'development';
    smtpConfig.value = { host: '', port: '587', user: '', pass: '', from: '', secure: 'false' };
    applySmtpPreset('development', false);
    smtpSkipEnvironmentWatch = false;
    showFlash('SMTP configuration cleared');
    await loadConfigs();
  } catch (e: unknown) {
    smtpSkipEnvironmentWatch = false;
    showFlash(e instanceof Error ? e.message : 'Failed to clear SMTP configuration', 'err');
  }
}

function clearSmtpCredentials() {
  smtpConfig.value.user = '';
  smtpConfig.value.pass = '';
}

// ─── Audit Logs ──────────────────────────────────────────────────────────────
const auditLogs = ref<Array<{ actionType: string; actorEmail: string; summary: string; eventTimestamp: string }>>([]);
const auditPage = ref(1);

async function loadAuditLogs() {
  const r = await adminApi.getAuditLogs({ page: auditPage.value });
  auditLogs.value = r.logs || [];
}

// ─── Platform Staff Invite ──────────────────────────────────────────────────
interface PlatformStaffInviteRow {
  _id: string;
  email: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  role: string;
  invitedBy: string;
  createdUser?: boolean;
  status: string;
  createdAt?: string;
}
interface InvitableRole { role: string; label: string }

const platformStaffInvites = ref<PlatformStaffInviteRow[]>([]);
const invitablePlatformRoles = ref<InvitableRole[]>([]);
const invitingStaff = ref(false);
const staffInviteForm = ref({
  email: '',
  firstName: '',
  lastName: '',
  username: '',
  role: 'platform_support_admin',
  notes: '',
});
const lastTempPassword = ref('');

async function loadPlatformStaff() {
  try {
    const r = await adminApi.listPlatformStaff();
    platformStaffInvites.value = r.invites || [];
    invitablePlatformRoles.value = r.invitableRoles || [];
    if (!staffInviteForm.value.role && invitablePlatformRoles.value.length) {
      staffInviteForm.value.role = invitablePlatformRoles.value[0].role;
    }
  } catch (e: unknown) {
    showFlash(e instanceof Error ? e.message : 'Failed to load platform staff', 'err');
  }
}

async function invitePlatformStaff() {
  if (!staffInviteForm.value.email || !staffInviteForm.value.role) return;
  invitingStaff.value = true;
  lastTempPassword.value = '';
  try {
    const r = await adminApi.invitePlatformStaff({ ...staffInviteForm.value });
    const bits = [
      r.createdUser ? 'Keycloak user created' : 'Existing Keycloak user updated',
      r.emailSent ? 'email sent' : 'email not sent (check SMTP)',
    ];
    showFlash(`Invited ${staffInviteForm.value.email} — ${bits.join(', ')}`);
    if (r.temporaryPassword) lastTempPassword.value = r.temporaryPassword;
    staffInviteForm.value = {
      email: '',
      firstName: '',
      lastName: '',
      username: '',
      role: staffInviteForm.value.role || 'platform_support_admin',
      notes: '',
    };
    await loadPlatformStaff();
  } catch (e: unknown) {
    showFlash(e instanceof Error ? e.message : 'Invite failed', 'err');
  } finally {
    invitingStaff.value = false;
  }
}

// ─── Legacy Users (pre-subscription) ─────────────────────────────────────────
const legacyUsers = ref<Array<Record<string, unknown>>>([]);
const legacyUsersTotal = ref(0);
const legacyUsersPage = ref(1);
const legacyKeycloakUsers = ref<Array<Record<string, unknown>>>([]);
const legacyKeycloakAvailable = ref(true);
const legacyKeycloakMessage = ref('');
const legacyLoading = ref(false);

async function loadLegacyUsers() {
  if (!perms.value?.canManageTenants) return;
  legacyLoading.value = true;
  try {
    const r = await adminApi.listLegacyUsers(legacyUsersPage.value, 50);
    legacyUsers.value = r.users || [];
    legacyUsersTotal.value = r.total || 0;
  } catch (e: unknown) {
    showFlash(apiErr(e, 'Failed to load legacy users'), 'err');
  } finally {
    legacyLoading.value = false;
  }
}

async function loadLegacyKeycloakUsers() {
  if (!perms.value?.canManageTenants) return;
  try {
    const r = await adminApi.listLegacyKeycloakUsers(100);
    legacyKeycloakAvailable.value = r.available !== false;
    legacyKeycloakMessage.value = r.message || '';
    legacyKeycloakUsers.value = r.users || [];
  } catch (e: unknown) {
    legacyKeycloakAvailable.value = false;
    legacyKeycloakMessage.value = apiErr(e, 'Failed to load Keycloak users');
    legacyKeycloakUsers.value = [];
  }
}

async function grantCompanyBypass(row: Record<string, unknown>) {
  try {
    await adminApi.grantLegacyBypass({
      scope: 'company',
      companyId: row.companyId,
      reason: 'legacy_demo_internal_user',
    });
    showFlash(`Bypass granted for company ${row.companyName || row.companyId}`);
    await loadLegacyUsers();
  } catch (e: unknown) {
    showFlash(apiErr(e, 'Failed to grant bypass'), 'err');
  }
}

async function grantUserBypass(row: Record<string, unknown>) {
  try {
    await adminApi.grantLegacyBypass({
      scope: 'user',
      userEmail: row.userEmail,
      companyId: row.companyId,
      reason: 'legacy_demo_internal_user',
    });
    showFlash(`Bypass granted for ${row.userEmail}`);
    await loadLegacyUsers();
  } catch (e: unknown) {
    showFlash(apiErr(e, 'Failed to grant bypass'), 'err');
  }
}

async function revokeBypass(row: Record<string, unknown>) {
  try {
    await adminApi.revokeLegacyBypass({
      scope: row.bypassScope || 'company',
      companyId: row.companyId,
      userEmail: row.userEmail,
    });
    showFlash('Bypass revoked');
    await loadLegacyUsers();
  } catch (e: unknown) {
    showFlash(apiErr(e, 'Failed to revoke bypass'), 'err');
  }
}

async function activateInternalTenant(row: Record<string, unknown>) {
  try {
    const r = await adminApi.activateInternalTenant({
      companyId: row.companyId,
      reason: 'legacy_demo_internal_access',
    });
    showFlash(`Internal Active tenant created (${r.userCount || 0} users linked)`);
    await loadLegacyUsers();
    await loadTenants();
  } catch (e: unknown) {
    showFlash(apiErr(e, 'Failed to activate internal tenant'), 'err');
  }
}

// ─── Init ────────────────────────────────────────────────────────────────────
async function loadAll() {
  await Promise.all([loadAdminProfile(), loadTenants(), loadPlans(), loadAnalytics()]);
}

async function loadTabData(tab: Tab) {
  if (tab === 'dashboard') await loadAnalytics();
  if (tab === 'account_requests') await loadAccountRequests();
  if (tab === 'upgrades') await loadUpgradeRequests();
  if (tab === 'stripe_mappings') await loadPlanMappings();
  if (tab === 'access') await loadAccessMappings();
  if (tab === 'payment') await loadConfigs();
  if (tab === 'legacy_users') {
    await loadLegacyUsers();
    await loadLegacyKeycloakUsers();
  }
  if (tab === 'industry_starters') await industryStartersTab.value?.load();
  if (tab === 'scaffolding_copy') return;
  if (tab === 'basyx_orphans') await basyxOrphansTab.value?.load();
  if (tab === 'gateway_jobs') await gatewayJobsTab.value?.load();
  if (tab === 'content_management') await contentManagementTab.value?.load();
  if (tab === 'platform_staff') await loadPlatformStaff();
  if (tab === 'audit') await loadAuditLogs();
}

function routeSlug(): string {
  const fromParam = route.params.tabSlug;
  if (typeof fromParam === 'string') return fromParam;
  if (Array.isArray(fromParam) && fromParam[0]) return fromParam[0];
  return props.tabSlug ?? '';
}

async function syncTabFromRoute() {
  const tab = platformAdminSlugToTab(routeSlug());
  if (!tab) {
    if (route.path !== PLATFORM_ADMIN_DEFAULT_PATH) {
      await router.replace(PLATFORM_ADMIN_DEFAULT_PATH);
    }
    return;
  }
  if (!tabs.value.some((t) => t.id === tab)) {
    await router.replace(PLATFORM_ADMIN_DEFAULT_PATH);
    return;
  }
  activeTab.value = tab;
  await loadTabData(tab);
}

onMounted(async () => {
  await loadAll();
  await syncTabFromRoute();
});

watch(
  () => route.params.tabSlug,
  () => {
    void syncTabFromRoute();
  },
);

async function handleTabChange(tab: Tab) {
  const path = platformAdminTabToPath(tab);
  if (route.path !== path) {
    await router.push(path);
    return;
  }
  activeTab.value = tab;
  await loadTabData(tab);
}
</script>

<template>
  <div class="p-6 max-w-7xl mx-auto min-w-0 text-gray-100 bg-gray-900/90 backdrop-blur-sm rounded-xl shadow-2xl">
    <div class="flex justify-between items-center mb-6">
      <div>
        <h1 class="text-2xl font-bold text-[#ECBE41]">Platform Admin — Subscription</h1>
        <p v-if="adminProfile?.roleLabel" class="text-xs text-gray-400 mt-1">
          Signed in as <span class="text-gray-200">{{ adminProfile.roleLabel }}</span>
          <span v-if="perms?.supportOnly" class="ml-2 px-2 py-0.5 rounded-full bg-amber-900/40 text-amber-300 border border-amber-700">Read-only</span>
        </p>
      </div>
      <button v-if="perms?.canRunSeed" class="px-3 py-1 text-sm bg-gray-700 rounded hover:bg-gray-600" @click="seed">Seed plans</button>
    </div>

    <!-- Flash -->
    <div v-if="flash" class="mb-4 px-4 py-2 rounded text-sm" :class="flashType === 'ok' ? 'bg-green-900/40 text-green-300 border border-green-700' : 'bg-red-900/40 text-red-300 border border-red-700'">
      {{ flash }}
    </div>

    <!-- Tabs -->
    <div class="flex flex-wrap gap-1 mb-6 border-b border-gray-700 pb-3">
      <button v-for="t in tabs" :key="t.id" class="px-4 py-1.5 rounded text-sm font-medium" :class="activeTab === t.id ? 'bg-[#ECBE41] text-black' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'" @click="handleTabChange(t.id)">
        {{ t.label }}
      </button>
    </div>

    <!-- Dashboard Tab -->
    <section v-show="activeTab === 'dashboard'">
      <h2 class="font-semibold mb-4 text-[#ECBE41]">Overview</h2>
      <div v-if="analytics" class="grid grid-cols-2 gap-3 sm:grid-cols-4 mb-6">
        <div class="bg-gray-800 rounded p-3 text-center">
          <p class="text-2xl font-bold text-green-400">{{ analytics.tenantStats?.active ?? 0 }}</p>
          <p class="text-xs text-gray-400 mt-1">Active</p>
        </div>
        <div class="bg-gray-800 rounded p-3 text-center">
          <p class="text-2xl font-bold text-amber-400">{{ analytics.tenantStats?.review ?? 0 }}</p>
          <p class="text-xs text-gray-400 mt-1">Under Review</p>
        </div>
        <div class="bg-gray-800 rounded p-3 text-center">
          <p class="text-2xl font-bold text-blue-400">{{ analytics.tenantStats?.pending ?? 0 }}</p>
          <p class="text-xs text-gray-400 mt-1">Email Pending</p>
        </div>
        <div class="bg-gray-800 rounded p-3 text-center">
          <p class="text-2xl font-bold text-yellow-400">{{ approvedPendingPayment }}</p>
          <p class="text-xs text-gray-400 mt-1">Approved — Awaiting Payment</p>
        </div>
        <div class="bg-gray-800 rounded p-3 text-center">
          <p class="text-2xl font-bold text-red-400">{{ analytics.tenantStats?.suspended ?? 0 }}</p>
          <p class="text-xs text-gray-400 mt-1">Suspended</p>
        </div>
        <div class="bg-gray-800 rounded p-3 text-center">
          <p class="text-2xl font-bold text-[#ECBE41]">{{ analytics.newTenantsThisMonth ?? 0 }}</p>
          <p class="text-xs text-gray-400 mt-1">New this month</p>
        </div>
        <div class="bg-gray-800 rounded p-3 text-center">
          <p class="text-2xl font-bold text-red-400">{{ analytics.paymentFailures ?? 0 }}</p>
          <p class="text-xs text-gray-400 mt-1">Payment Failures</p>
        </div>
        <div class="bg-gray-800 rounded p-3 text-center">
          <p class="text-2xl font-bold text-purple-400">{{ upcomingRenewals }}</p>
          <p class="text-xs text-gray-400 mt-1">Renewals (30 days)</p>
        </div>
      </div>
      <div v-if="analytics" class="grid grid-cols-2 gap-4 mb-6">
        <div class="bg-gray-800 rounded p-4">
          <h3 class="text-sm font-medium mb-3 text-gray-300">Plan distribution (active tenants)</h3>
          <ul class="space-y-1 text-sm">
            <li v-for="p in analytics.planDistribution" :key="p.planCode" class="flex justify-between">
              <span class="text-gray-400">{{ p.planCode }}</span>
              <span class="font-medium">{{ p.count }}</span>
            </li>
            <li v-if="!analytics.planDistribution?.length" class="text-gray-600 text-xs">No active tenants yet</li>
          </ul>
        </div>
        <div class="bg-gray-800 rounded p-4">
          <h3 class="text-sm font-medium mb-3 text-gray-300">Usage this month</h3>
          <div class="space-y-2 text-sm">
            <div class="flex justify-between"><span class="text-gray-400">Simulations created</span><span class="font-medium">{{ analytics.simulationsThisMonth ?? 0 }}</span></div>
          </div>
        </div>
      </div>
      <div v-if="analytics" class="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
        <div class="bg-gray-800 rounded p-4">
          <h3 class="text-sm font-medium mb-3 text-red-300">Failed payments (recent)</h3>
          <ul class="space-y-2 text-xs max-h-40 overflow-y-auto">
            <li v-for="(e, i) in analytics.failedPaymentEvents || []" :key="i" class="border-t border-gray-700 pt-2 text-gray-400">
              {{ String(e.eventType || 'invoice.payment_failed') }} — tenant {{ analyticsTenantLabel(e.tenantId) }}
              <span class="block text-gray-600">{{ e.receivedAt ? new Date(String(e.receivedAt)).toLocaleString() : '' }}</span>
            </li>
            <li v-if="!analytics.failedPaymentEvents?.length" class="text-gray-600">No failed payment events</li>
          </ul>
        </div>
        <div class="bg-gray-800 rounded p-4">
          <h3 class="text-sm font-medium mb-3 text-purple-300">Upcoming renewals</h3>
          <ul class="space-y-2 text-xs max-h-40 overflow-y-auto">
            <li v-for="(r, i) in analytics.upcomingRenewalList || []" :key="i" class="border-t border-gray-700 pt-2 text-gray-400">
              {{ analyticsTenantLabel(r.tenantId) }}
              — {{ analyticsPlanLabel(r.planId) }}
              <span class="block text-gray-600">{{ r.renewalDate ? new Date(String(r.renewalDate)).toLocaleDateString() : '' }}</span>
            </li>
            <li v-if="!analytics.upcomingRenewalList?.length" class="text-gray-600">No renewals in next 30 days</li>
          </ul>
        </div>
        <div class="bg-gray-800 rounded p-4">
          <h3 class="text-sm font-medium mb-3 text-amber-300">Pending supporting docs</h3>
          <ul class="space-y-2 text-xs max-h-40 overflow-y-auto">
            <li v-for="(d, i) in analytics.pendingDocuments || []" :key="i" class="border-t border-gray-700 pt-2 text-gray-400">
              {{ String(d.documentName || 'Document') }} ({{ String(d.documentType || '') }})
              <span class="block text-gray-600">{{ analyticsTenantLabel(d.tenantId) }}</span>
            </li>
            <li v-if="!analytics.pendingDocuments?.length" class="text-gray-600">No pending documents</li>
          </ul>
        </div>
      </div>
      <p v-if="!analytics" class="text-gray-500 text-sm">Loading analytics…</p>
    </section>

    <!-- Account Requests Tab -->
    <section v-show="activeTab === 'account_requests'">
      <p class="text-sm text-gray-400 mb-3">Public sign-up requests. Approve creates or attaches a Keycloak login (visible in TAAIBRealm Users). Delete on a pending request also removes that login. If they already have an organisation, Delete only removes the row from this list.</p>
      <div class="flex gap-2 mb-3">
        <select v-model="accountRequestFilter" class="input-sm" @change="loadAccountRequests">
          <option value="">All</option>
          <option value="PendingApproval">Pending Approval</option>
          <option value="Approved">Approved</option>
          <option value="Rejected">Rejected</option>
        </select>
        <button class="px-3 py-1 text-sm bg-gray-700 rounded" @click="loadAccountRequests">Refresh</button>
      </div>
      <textarea v-model="accountReviewNotes" class="input-sm w-full mb-3 resize-none" rows="2" placeholder="Notes for approve/reject (optional)" />
      <div class="overflow-x-auto rounded border border-gray-700">
        <table class="w-full text-sm">
          <thead class="bg-gray-800 text-gray-400">
            <tr>
              <th class="p-2 text-left">Username</th>
              <th class="p-2 text-left">Email</th>
              <th class="p-2 text-left">Name</th>
              <th class="p-2 text-left">Status</th>
              <th class="p-2 text-left">Submitted</th>
              <th class="p-2"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in accountRequests" :key="r._id" class="border-t border-gray-700 hover:bg-gray-800/50">
              <td class="p-2 font-medium">{{ r.username }}</td>
              <td class="p-2 text-gray-400">{{ r.email }}</td>
              <td class="p-2 text-gray-400">{{ r.firstName }} {{ r.lastName }}</td>
              <td class="p-2">
                <span class="px-2 py-0.5 rounded-full text-xs" :class="r.status === 'Approved' ? 'bg-green-900 text-green-300' : r.status === 'Rejected' ? 'bg-red-900 text-red-300' : 'bg-amber-900 text-amber-300'">{{ r.status }}</span>
              </td>
              <td class="p-2 text-xs text-gray-500">{{ formatDate(r.submittedAt || r.createdAt) }}</td>
              <td class="p-2">
                <div class="flex gap-2">
                  <template v-if="r.status === 'PendingApproval' && perms?.canManageAccountRequests">
                    <button class="text-green-400 text-xs hover:underline" @click="approveAccountRequest(r._id)">Approve</button>
                    <button class="text-red-400 text-xs hover:underline" @click="rejectAccountRequest(r._id)">Reject</button>
                  </template>
                  <button v-if="perms?.canManageAccountRequests" class="text-gray-500 text-xs hover:underline" @click="deleteAccountRequest(r._id)">Delete</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!accountRequests.length" class="text-gray-500 text-sm mt-3">No account requests found.</p>
    </section>

    <!-- Tenants Tab -->
    <section v-show="activeTab === 'tenants'">
      <div class="flex gap-2 mb-3">
        <select v-model="statusFilter" class="input-sm" @change="loadTenants">
          <option v-for="s in STATUS_OPTIONS" :key="s" :value="s">{{ s || 'All statuses' }}</option>
        </select>
        <button class="px-3 py-1 text-sm bg-gray-700 rounded" @click="loadTenants">Refresh</button>
      </div>
      <div class="overflow-x-auto rounded border border-gray-700 mb-4">
        <table class="w-full text-sm">
          <thead class="bg-gray-800 text-gray-400">
            <tr><th class="p-2 text-left">Company</th><th class="p-2 text-left">Email</th><th class="p-2 text-left">Source</th><th class="p-2 text-left">Status</th><th class="p-2 text-left">Risk</th><th class="p-2"></th></tr>
          </thead>
          <tbody>
            <tr v-for="t in tenants" :key="t._id" class="border-t border-gray-700 hover:bg-gray-800/50">
              <td class="p-2 font-medium">{{ t.displayName || t.legalName }}</td>
              <td class="p-2 text-gray-400">{{ t.primaryContactEmail }}</td>
              <td class="p-2 text-xs text-gray-500">{{ t.registrationSource === 'public_signup' ? 'Public' : 'Authenticated' }}</td>
              <td class="p-2"><span class="px-2 py-0.5 rounded-full text-xs" :class="t.lifecycleStatus === 'Active' ? 'bg-green-900 text-green-300' : t.lifecycleStatus === 'Rejected' ? 'bg-red-900 text-red-300' : 'bg-gray-700 text-gray-300'">{{ t.lifecycleStatus }}</span></td>
              <td class="p-2 text-xs text-gray-500">{{ t.fraudFlag }}</td>
              <td class="p-2"><button class="text-[#ECBE41] text-xs hover:underline" @click="selectTenant(t)">Review</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!tenants.length" class="text-gray-500 text-sm">No tenants found.</p>

      <!-- Review Panel -->
      <div v-if="selectedTenant" class="p-4 border border-[#ECBE41]/40 rounded bg-gray-800/50 mt-4">
        <div class="flex justify-between items-start mb-3">
          <div>
            <h3 class="font-semibold text-[#ECBE41]">{{ selectedTenant.displayName }}</h3>
            <p class="text-sm text-gray-400">{{ selectedTenant.primaryContactEmail }} — {{ selectedTenant.lifecycleStatus }}</p>
          </div>
          <button class="text-gray-500 text-xs" @click="selectedTenant = null">✕ Close</button>
        </div>
        <div class="grid grid-cols-2 gap-2 text-xs text-gray-400 mb-3">
          <span>Type: {{ selectedTenant.tenantType }}</span>
          <span>Country: {{ selectedTenant.country }}</span>
          <span>Plan requested: {{ selectedTenant.requestedPlanCode || 'none' }}</span>
          <span>Fraud flag: {{ selectedTenant.fraudFlag }}</span>
          <span>Source: {{ selectedTenant.registrationSource === 'public_signup' ? 'Public sign-up' : 'Authenticated registration' }}</span>
          <span>Submitted: {{ formatDate(selectedTenant.submittedAt || selectedTenant.createdAt) }}</span>
        </div>

        <div v-if="selectedTenantDetail?.tenant" class="mb-4 space-y-3 max-h-72 overflow-y-auto pr-1">
          <details open class="rounded border border-gray-700 bg-gray-900/40 p-3">
            <summary class="cursor-pointer text-sm font-medium text-[#ECBE41] mb-2">Organization Details</summary>
            <div class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-gray-400">
              <span>Legal name: {{ detailValue(selectedTenantDetail.tenant.legalName) }}</span>
              <span>Display name: {{ detailValue(selectedTenantDetail.tenant.displayName) }}</span>
              <span>Industry: {{ detailValue(selectedTenantDetail.tenant.industrySector) }}</span>
              <span>Segment: {{ detailValue(selectedTenantDetail.tenant.manufacturingSegment) }}</span>
              <span>Website: {{ detailValue(selectedTenantDetail.tenant.website) }}</span>
              <span>Employees: {{ detailValue(selectedTenantDetail.tenant.employeeCount) }}</span>
              <span>Revenue: {{ detailValue(selectedTenantDetail.tenant.annualRevenueRange) }}</span>
              <span>Reg. number: {{ detailValue(selectedTenantDetail.tenant.businessRegistrationNumber) }}</span>
              <span class="col-span-2">Address: {{ detailValue(selectedTenantDetail.tenant.addressLine1) }}, {{ detailValue(selectedTenantDetail.tenant.city) }}, {{ detailValue(selectedTenantDetail.tenant.state) }} {{ detailValue(selectedTenantDetail.tenant.postalCode) }}</span>
            </div>
          </details>

          <details open class="rounded border border-gray-700 bg-gray-900/40 p-3">
            <summary class="cursor-pointer text-sm font-medium text-[#ECBE41] mb-2">Primary Contact</summary>
            <div class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-gray-400">
              <span>Name: {{ detailValue(selectedTenantDetail.tenant.primaryContactFirstName) }} {{ detailValue(selectedTenantDetail.tenant.primaryContactLastName) }}</span>
              <span>Email: {{ detailValue(selectedTenantDetail.tenant.primaryContactEmail) }}</span>
              <span>Phone: {{ detailValue(selectedTenantDetail.tenant.primaryContactPhoneCountryCode) }} {{ detailValue(selectedTenantDetail.tenant.primaryContactPhone) }}</span>
              <span>Job title: {{ detailValue(selectedTenantDetail.tenant.primaryContactJobTitle) }}</span>
              <span>Department: {{ detailValue(selectedTenantDetail.tenant.primaryContactDepartment) }}</span>
              <span>Timezone: {{ detailValue(selectedTenantDetail.tenant.primaryContactTimezone) }}</span>
            </div>
          </details>

          <details open class="rounded border border-gray-700 bg-gray-900/40 p-3">
            <summary class="cursor-pointer text-sm font-medium text-[#ECBE41] mb-2">Subscription Request</summary>
            <div class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-gray-400">
              <span>Plan: {{ detailValue(selectedTenantDetail.tenant.requestedPlanCode) }}</span>
              <span>Expected users: {{ detailValue(selectedTenantDetail.tenant.expectedUserCount) }}</span>
              <span>Simulations/mo: {{ detailValue(selectedTenantDetail.tenant.expectedSimulationsPerMonth) }}</span>
              <span>Use case: {{ detailValue(selectedTenantDetail.tenant.intendedUseCase) }}</span>
              <span>BaSyx: {{ detailValue(selectedTenantDetail.tenant.needsBasyxAccess) }}</span>
              <span>MongoDB: {{ detailValue(selectedTenantDetail.tenant.needsMongodbAccess) }}</span>
              <span>InfluxDB: {{ detailValue(selectedTenantDetail.tenant.needsInfluxdbAccess) }}</span>
              <span>Private cloud: {{ detailValue(selectedTenantDetail.tenant.needsPrivateCloud) }}</span>
              <span class="col-span-2">Notes: {{ detailValue(selectedTenantDetail.tenant.notesToAdmin) }}</span>
            </div>
          </details>

          <details open class="rounded border border-gray-700 bg-gray-900/40 p-3">
            <summary class="cursor-pointer text-sm font-medium text-[#ECBE41] mb-2">Industry Starter</summary>
            <div class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-gray-400">
              <span>Template: {{ detailValue(selectedTenantDetail.tenant.industryTemplateId) }}</span>
              <span>Provisioning: {{ detailValue(selectedTenantDetail.tenant.industryProvisioningStatus || 'not_selected') }}</span>
              <span>Area of interest: {{ detailValue(selectedTenantDetail.tenant.industryAreaOfInterest) }}</span>
              <span>Explorer role: {{ detailValue(selectedTenantDetail.tenant.industryExplorerRole) }}</span>
              <span class="col-span-2">Provisioned simulation: {{ detailValue(selectedTenantDetail.tenant.provisionedSimulationId) }}</span>
            </div>
            <p class="text-[11px] text-gray-500 mt-2">
              Catalog publish / unmark is on the Industry Starters tab. This block is what the tenant selected, not the golden master list.
            </p>
          </details>

          <details v-if="selectedTenantDetail.tenantUsers?.length" class="rounded border border-gray-700 bg-gray-900/40 p-3">
            <summary class="cursor-pointer text-sm font-medium text-[#ECBE41] mb-2">Tenant Users ({{ selectedTenantDetail.tenantUsers.length }})</summary>
            <div v-for="u in selectedTenantDetail.tenantUsers" :key="String(u._id)" class="text-xs text-gray-400 border-t border-gray-700 pt-2 mt-2">
              <div class="flex flex-wrap items-center gap-2 justify-between">
                <div>
                  <span>{{ u.userEmail }} — {{ u.status }}</span>
                  <span class="block text-gray-500">{{ u.firstName || '—' }} {{ u.lastName || '' }}</span>
                </div>
                <div v-if="perms?.canManageTenants" class="flex flex-wrap gap-2 items-center">
                  <select v-if="!u.isPrimaryContact" v-model="tenantUserRoleDrafts[String(u._id)]" class="input-sm">
                    <option value="tenant_billing_contact">Tenant Billing Contact</option>
                    <option value="simulation_admin">Simulation Administrator</option>
                    <option value="simulation_user">Simulation User</option>
                    <option value="smart_manufacturing_user">Smart Manufacturing User</option>
                    <option value="intelligence_layer_user">Intelligence Layer User</option>
                    <option value="data_upload_user">Data Upload User</option>
                    <option value="dashboard_viewer">Dashboard Viewer</option>
                    <option value="read_only_user">Read-Only User</option>
                  </select>
                  <button v-if="!u.isPrimaryContact" class="text-[#ECBE41] hover:underline" @click="adminSaveTenantUserRole(String(u._id))">Save role</button>
                  <button v-if="u.status === 'Active' && !u.isPrimaryContact" class="text-amber-400 hover:underline" @click="adminSetTenantUserStatus(String(u._id), 'Suspended')">Suspend</button>
                  <button v-if="(u.status === 'Suspended' || u.status === 'Locked' || u.status === 'Deactivated' || u.status === 'PendingTenantApproval') && !u.isPrimaryContact" class="text-green-400 hover:underline" @click="adminSetTenantUserStatus(String(u._id), 'Active')">Activate</button>
                  <button v-if="u.status === 'Active' && !u.isPrimaryContact" class="text-orange-400 hover:underline" @click="adminSetTenantUserStatus(String(u._id), 'Locked')">Lock</button>
                  <button v-if="u.status !== 'Deactivated' && !u.isPrimaryContact" class="text-red-400 hover:underline" @click="adminSetTenantUserStatus(String(u._id), 'Deactivated')">Deactivate</button>
                  <button v-if="u.status === 'Invited'" class="text-cyan-400 hover:underline" @click="adminResendTenantInvitation(String(u._id))">Resend invite</button>
                </div>
              </div>
            </div>
            <div v-if="perms?.canManageTenants" class="border-t border-gray-700 pt-3 mt-3">
              <p class="text-xs text-gray-500 mb-2">Platform admin override: invite a tenant user on behalf of the tenant.</p>
              <div class="grid grid-cols-2 gap-2 mb-2">
                <input v-model="tenantUserInviteForm.firstName" class="input-sm" placeholder="First name" />
                <input v-model="tenantUserInviteForm.lastName" class="input-sm" placeholder="Last name" />
                <input v-model="tenantUserInviteForm.email" class="input-sm" placeholder="Email" />
                <select v-model="tenantUserInviteForm.role" class="input-sm">
                  <option value="tenant_billing_contact">Tenant Billing Contact</option>
                  <option value="simulation_admin">Simulation Administrator</option>
                  <option value="simulation_user">Simulation User</option>
                  <option value="smart_manufacturing_user">Smart Manufacturing User</option>
                  <option value="intelligence_layer_user">Intelligence Layer User</option>
                  <option value="data_upload_user">Data Upload User</option>
                  <option value="dashboard_viewer">Dashboard Viewer</option>
                  <option value="read_only_user">Read-Only User</option>
                </select>
              </div>
              <div class="grid grid-cols-2 gap-2 mb-2">
                <input v-model="tenantUserInviteForm.phoneCountryCode" class="input-sm" placeholder="Phone country code" />
                <input v-model="tenantUserInviteForm.phone" class="input-sm" placeholder="Phone number" />
                <input v-model="tenantUserInviteForm.timezone" class="input-sm" placeholder="Timezone" />
                <input v-model="tenantUserInviteForm.country" class="input-sm" placeholder="Country" />
              </div>
              <label class="flex items-center gap-2 text-xs mb-2">
                <input v-model="tenantUserInviteForm.mfaRequired" type="checkbox" />
                Require MFA
              </label>
              <button class="px-3 py-1 bg-gray-700 rounded text-xs hover:bg-gray-600" @click="adminInviteTenantUser">Invite user</button>
            </div>
          </details>

          <details class="rounded border border-gray-700 bg-gray-900/40 p-3">
            <summary class="cursor-pointer text-sm font-medium text-[#ECBE41] mb-2">
              Feature-system provisioning ({{ selectedTenantDetail.featureProvisioning?.length || 0 }})
            </summary>
            <div
              v-for="fp in selectedTenantDetail.featureProvisioning || []"
              :key="fp.featureKey"
              class="text-xs text-gray-400 border-t border-gray-700 pt-2 mt-2 flex flex-wrap items-center justify-between gap-2"
            >
              <div>
                <span class="font-medium text-gray-200">{{ fp.featureKey }}</span>
                <span class="block text-gray-500">{{ fp.externalSystem }} | desired: {{ fp.desiredState }}</span>
              </div>
              <div class="text-right">
                <span class="px-2 py-0.5 rounded-full border text-[11px]" :class="provisioningBadgeClass(fp.status)">{{ fp.status }}</span>
                <span class="block text-gray-500 mt-1">
                  {{ fp.provisionedAt ? `Provisioned ${formatDate(fp.provisionedAt)}` : fp.suspendedAt ? `Suspended ${formatDate(fp.suspendedAt)}` : (fp.statusReason || '—') }}
                </span>
              </div>
            </div>
            <p v-if="!selectedTenantDetail.featureProvisioning?.length" class="text-xs text-gray-600">No feature-system provisioning records yet.</p>
          </details>

          <details
            v-if="(selectedTenantDetail.consultationHours?.included ?? 0) > 0 || perms?.canManageTenants"
            class="rounded border border-gray-700 bg-gray-900/40 p-3"
          >
            <summary class="cursor-pointer text-sm font-medium text-[#ECBE41] mb-2">Consultation hours</summary>
            <div v-if="selectedTenantDetail.consultationHours" class="text-xs text-gray-400 grid grid-cols-3 gap-2 mb-3">
              <span>Included: {{ selectedTenantDetail.consultationHours.included }}</span>
              <span>Used: {{ selectedTenantDetail.consultationHours.used }}</span>
              <span>Remaining: {{ selectedTenantDetail.consultationHours.remaining }}</span>
            </div>
            <div
              v-for="entry in selectedTenantDetail.consultationHours?.recentEntries || []"
              :key="String(entry._id)"
              class="text-xs text-gray-500 border-t border-gray-700 pt-2 mt-2"
            >
              {{ entry.entryType === 'adjustment' ? 'Adjustment' : 'Used' }} {{ entry.hours }}h
              — {{ entry.description || '—' }}
              <span class="block text-gray-600">by {{ entry.recordedBy }} · {{ formatDate(entry.createdAt) }}</span>
            </div>
            <div v-if="perms?.canManageTenants" class="border-t border-gray-700 pt-3 mt-3 space-y-2">
              <select v-model="adminConsultEntryType" class="input-sm w-full">
                <option value="consumption">Record consumption</option>
                <option value="adjustment">Credit hours (adjustment)</option>
              </select>
              <div class="flex flex-wrap gap-2">
                <input v-model="adminConsultHours" type="number" min="0.25" step="0.25" class="input-sm w-24" placeholder="Hours" />
                <input v-model="adminConsultDescription" type="text" class="input-sm flex-1" placeholder="Notes" />
              </div>
              <label v-if="adminConsultEntryType === 'consumption'" class="flex items-center gap-2 text-xs text-gray-400">
                <input v-model="adminConsultAllowOverage" type="checkbox" />
                Allow recording above remaining balance
              </label>
              <button class="px-3 py-1 bg-gray-600 text-white rounded text-sm hover:bg-gray-500" @click="adminRecordConsultationHours">Save</button>
            </div>
          </details>

          <details class="rounded border border-gray-700 bg-gray-900/40 p-3">
            <summary class="cursor-pointer text-sm font-medium text-[#ECBE41] mb-2">Supporting documents ({{ tenantDocuments.length }})</summary>
            <div v-for="d in tenantDocuments" :key="String(d._id)" class="text-xs text-gray-400 border-t border-gray-700 pt-2 mt-2 flex flex-wrap gap-2 items-center">
              <span>{{ d.documentName }} ({{ d.documentType }}) — {{ d.reviewStatus }}</span>
              <button v-if="perms?.canManageTenants && d.reviewStatus === 'pending'" class="text-green-400 hover:underline" @click="reviewDocument(String(d._id), 'approved')">Approve</button>
              <button v-if="perms?.canManageTenants && d.reviewStatus === 'pending'" class="text-red-400 hover:underline" @click="reviewDocument(String(d._id), 'rejected')">Reject</button>
            </div>
            <p v-if="!tenantDocuments.length" class="text-xs text-gray-600">No documents uploaded for this tenant.</p>
          </details>
        </div>
        <select v-model="reviewPlanId" class="input-sm w-full mb-2" :disabled="!perms?.canManageTenants">
          <option value="">Select plan to assign</option>
          <option v-for="p in plans" :key="p._id" :value="p._id">{{ p.planDisplayName }} ({{ p.planCode }}){{ p.requiresPayment ? ' — paid' : '' }}</option>
        </select>
        <p v-if="selectedTenant?.requestedPlanCode && reviewPlanId" class="text-[11px] text-gray-500 mb-2">
          Pre-filled from requested plan <span class="font-mono text-gray-300">{{ selectedTenant.requestedPlanCode }}</span>. Change only if you are assigning a different plan.
        </p>
        <textarea v-model="reviewNotes" class="input-sm w-full mb-2 resize-none" rows="2" placeholder="Notes (required for rejection / request-info)" :disabled="!perms?.canManageTenants" />
        <select v-model="reviewRiskFlag" class="input-sm w-full mb-3" :disabled="!perms?.canManageTenants">
          <option value="none">Risk: None</option>
          <option value="low">Risk: Low</option>
          <option value="medium">Risk: Medium</option>
          <option value="high">Risk: High</option>
          <option value="manual_review">Risk: Manual Review Required</option>
        </select>
        <div v-if="perms?.canManageTenants || perms?.canAssistOnboarding || perms?.canStartCheckout || perms?.canDeleteTenants" class="flex flex-wrap gap-2">
          <button v-if="perms?.canManageTenants" class="px-3 py-1 bg-green-700 text-white rounded text-sm hover:bg-green-600" @click="reviewTenant('approve')">Approve</button>
          <button
            v-if="perms?.canManageTenants"
            class="px-3 py-1 bg-teal-700 text-white rounded text-sm hover:bg-teal-600"
            title="Activate this tenant without Stripe — for demos / internal use. Real clients should use Approve."
            @click="reviewTenant('approve_bypass')"
          >Approve + Bypass</button>
          <button v-if="perms?.canManageTenants" class="px-3 py-1 bg-amber-700 text-white rounded text-sm hover:bg-amber-600" @click="reviewTenant('request_info')">Request Info</button>
          <button v-if="perms?.canManageTenants" class="px-3 py-1 bg-red-800 text-white rounded text-sm hover:bg-red-700" @click="reviewTenant('reject')">Reject</button>
          <button v-if="perms?.canStartCheckout && (selectedTenant.lifecycleStatus === 'ApprovedPendingPayment' || selectedTenant.lifecycleStatus === 'PaymentPending')" class="px-3 py-1 bg-[#ECBE41] text-black rounded text-sm" @click="startCheckout(selectedTenant._id)">Start Checkout</button>
          <button v-if="perms?.canManageTenants && selectedTenant.lifecycleStatus !== 'Suspended'" class="px-3 py-1 bg-gray-600 text-white rounded text-sm" @click="suspendSelectedTenant">Suspend</button>
          <button v-if="perms?.canAssistOnboarding" class="px-3 py-1 bg-gray-600 text-white rounded text-sm" @click="adminApi.resendVerification(selectedTenant._id).then(() => showFlash('Email resent'))">Resend Email</button>
          <button v-if="perms?.canDeleteTenants" class="px-3 py-1 text-sm rounded border border-red-700 text-red-400 hover:bg-red-900/30 hover:border-red-500 transition-colors" @click="deleteTenant" title="Permanently delete tenant and all data">Delete Tenant</button>
        </div>
        <p v-if="perms?.canManageTenants" class="text-xs text-gray-500 mt-2">Use <span class="text-teal-400">Approve + Bypass</span> for support demos (no payment). Use <span class="text-green-400">Approve</span> for real paying clients.</p>
        <p v-else class="text-xs text-gray-500">View-only access — contact a Subscription Administrator to approve or modify tenants.</p>
        <p class="text-xs text-gray-600 mt-2">Delete removes the tenant, Keycloak logins, Grafana org, Node-RED simulations, telemetry databases, and Mongo records. The shared Node-RED editor stays. This cannot be undone.</p>
      </div>
    </section>

    <!-- Upgrade Requests Tab -->
    <section v-show="activeTab === 'upgrades'">
      <h2 class="font-semibold mb-3">Tenant Upgrade Requests</h2>
      <div class="overflow-x-auto rounded border border-gray-700">
        <table class="w-full text-sm">
          <thead class="bg-gray-800 text-gray-400">
            <tr><th class="p-2 text-left">Company</th><th class="p-2 text-left">Requested Plan</th><th class="p-2 text-left">Reason</th><th class="p-2 text-left">Status</th><th class="p-2"></th></tr>
          </thead>
          <tbody>
            <tr v-for="r in upgradeRequests" :key="r._id" class="border-t border-gray-700">
              <td class="p-2">{{ String(r.tenantId?.displayName || r.tenantId?._id || r.tenantId || '') }}</td>
              <td class="p-2">{{ String(r.requestedPlanId?.planDisplayName || r.requestedPlanId?._id || r.requestedPlanId || '') }}</td>
              <td class="p-2 text-gray-400 text-xs max-w-48 truncate">{{ r.requestReason || '—' }}</td>
              <td class="p-2"><span class="text-xs px-2 py-0.5 rounded-full" :class="r.requestStatus === 'approved' ? 'bg-green-900 text-green-300' : r.requestStatus === 'rejected' ? 'bg-red-900 text-red-300' : 'bg-gray-700 text-gray-300'">{{ r.requestStatus }}</span></td>
              <td class="p-2">
                <div class="flex gap-2 items-center">
                  <template v-if="r.requestStatus === 'submitted' && perms?.canManageUpgrades">
                    <button class="text-green-400 text-xs hover:underline" @click="approveUpgrade(r._id)">Approve</button>
                    <button class="text-teal-400 text-xs hover:underline" title="Provision upgrade without Stripe" @click="approveUpgrade(r._id, true)">Approve + Bypass</button>
                    <button class="text-red-400 text-xs hover:underline" @click="rejectUpgrade(r._id)">Reject</button>
                  </template>
                  <button v-if="perms?.canManageUpgrades" class="px-2 py-0.5 text-xs rounded border border-gray-600 text-gray-400 hover:border-red-600 hover:text-red-400 hover:bg-red-900/20 transition-colors" @click="deleteUpgradeRequest(r._id)" title="Delete request">Delete</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!upgradeRequests.length" class="text-gray-500 text-sm mt-3">No upgrade requests.</p>
    </section>

    <!-- Plans Tab -->
    <section v-show="activeTab === 'plans'">
      <div class="overflow-x-auto rounded border border-gray-700">
        <table class="w-full text-sm">
          <thead class="bg-gray-800 text-gray-400"><tr><th class="p-2 text-left">Plan</th><th class="p-2 text-left">Users</th><th class="p-2 text-left">Sims/mo</th><th class="p-2 text-left">Duration</th><th class="p-2 text-left">Payment</th><th class="p-2 text-left">Visible</th><th class="p-2"></th></tr></thead>
          <tbody>
            <tr v-for="p in plans" :key="p._id" class="border-t border-gray-700">
              <td class="p-2 font-medium">{{ p.planDisplayName }}</td>
              <td class="p-2">{{ p.unlimitedUsers ? '∞' : p.maxUsers }}</td>
              <td class="p-2">{{ p.unlimitedSimulations ? '∞' : p.maxSimulationsPerMonth }}</td>
              <td class="p-2 text-xs">{{ p.trialDurationDays ? `${p.trialDurationDays} days` : '—' }}</td>
              <td class="p-2 text-xs">{{ p.requiresPayment ? 'Yes' : 'Free' }}</td>
              <td class="p-2 text-xs">{{ p.isActivePlan ? 'Yes' : 'Hidden' }}</td>
              <td class="p-2"><button v-if="perms?.canManagePlans" class="text-[#ECBE41] text-xs" @click="startEditPlan(p)">Edit</button><span v-else class="text-xs text-gray-600">View only</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="editingPlan && perms?.canManagePlans" class="mt-4 p-4 bg-gray-800 rounded max-w-lg">
        <h3 class="font-medium mb-3">Edit: {{ editingPlan.planDisplayName }}</h3>
        <div class="grid grid-cols-2 gap-3 mb-3">
          <div><label class="text-xs text-gray-400">Max Users</label><input v-model.number="planEditForm.maxUsers" type="number" class="input-sm w-full mt-1" /></div>
          <div><label class="text-xs text-gray-400">Sims/month</label><input v-model.number="planEditForm.maxSimulationsPerMonth" type="number" class="input-sm w-full mt-1" /></div>
          <div><label class="text-xs text-gray-400">Display Price</label><input v-model.number="planEditForm.displayPrice" type="number" class="input-sm w-full mt-1" /></div>
          <div>
            <label class="text-xs text-gray-400">Access duration (days)</label>
            <input v-model.number="planEditForm.trialDurationDays" type="number" min="1" placeholder="e.g. 5" class="input-sm w-full mt-1" />
            <p class="text-[11px] text-gray-500 mt-1">For Starter / Trial free plans. Set 5 → access lasts 5 days. Clear for no auto-expiry. Applies to new approvals.</p>
          </div>
          <div>
            <label class="text-xs text-gray-400">Visibility</label>
            <select v-model="planEditForm.planVisibility" class="input-sm w-full mt-1">
              <option value="public">Public</option><option value="private">Private</option><option value="invite_only">Invite Only</option><option value="custom">Custom</option>
            </select>
          </div>
        </div>
        <div class="flex flex-wrap gap-3 text-sm mb-3">
          <label class="flex items-center gap-2"><input v-model="planEditForm.requiresPayment" type="checkbox" /> Requires payment</label>
          <label class="flex items-center gap-2"><input v-model="planEditForm.isActivePlan" type="checkbox" /> Active / visible</label>
          <label class="flex items-center gap-2"><input v-model="planEditForm.paymentCollectionEnabled" type="checkbox" /> Payment collection on</label>
        </div>
        <!-- KC entitlement mapping linked to this plan -->
        <div class="border-t border-gray-700 pt-3 mt-2">
          <p class="text-xs text-gray-400 mb-2">Keycloak role assigned to this plan on provisioning:</p>
          <p class="font-mono text-xs text-[#ECBE41] px-2 py-1 bg-gray-900 rounded inline-block">{{ editingPlan.keycloakRoleName }}</p>
        </div>
        <div class="flex gap-2 mt-4">
          <button class="px-3 py-1 bg-[#ECBE41] text-black rounded text-sm" @click="savePlan">Save</button>
          <button class="px-3 py-1 bg-gray-700 rounded text-sm" @click="editingPlan = null">Cancel</button>
        </div>
      </div>
    </section>

    <!-- Stripe Mappings Tab -->
    <section v-show="activeTab === 'stripe_mappings'">
      <h2 class="font-semibold mb-3">Map plans to Stripe products/prices</h2>
      <div v-if="perms?.canManageBilling" class="grid grid-cols-1 gap-3 max-w-lg mb-4 p-4 bg-gray-800 rounded">
        <select v-model="mappingForm.planId" class="input-sm">
          <option value="">Select plan</option>
          <option v-for="p in plans" :key="p._id" :value="p._id">{{ p.planDisplayName }}</option>
        </select>
        <input v-model="mappingForm.stripeProductId" placeholder="Stripe Product ID" class="input-sm" />
        <input v-model="mappingForm.stripePriceId" placeholder="Stripe Price ID" class="input-sm" />
        <div class="grid grid-cols-2 gap-2">
          <select v-model="mappingForm.billingType" class="input-sm">
            <option value="monthly">Monthly</option><option value="annual">Annual</option><option value="pilot_fixed_term">Pilot</option><option value="enterprise_custom">Enterprise</option>
          </select>
          <input v-model.number="mappingForm.displayPrice" type="number" placeholder="Display price" class="input-sm" />
        </div>
        <label class="flex items-center gap-2 text-sm"><input v-model="mappingForm.requiresManualQuote" type="checkbox" /> Requires manual quote</label>
        <button class="px-4 py-2 bg-[#ECBE41] text-black rounded text-sm w-fit" @click="savePlanMapping">Save mapping</button>
      </div>
      <p v-else class="text-xs text-gray-500 mb-4">Stripe plan mappings are read-only for your role. Billing Administrators can edit mappings.</p>
      <div class="overflow-x-auto rounded border border-gray-700">
        <table class="w-full text-sm"><thead class="bg-gray-800 text-gray-400"><tr><th class="p-2 text-left">Plan</th><th class="p-2 text-left">Product ID</th><th class="p-2 text-left">Price ID</th><th class="p-2 text-left">Interval</th><th class="p-2 text-left">Type</th></tr></thead>
          <tbody>
            <tr v-for="m in planMappings" :key="String(m.planId)" class="border-t border-gray-700">
              <td class="p-2">{{ m.planName }}</td>
              <td class="p-2 font-mono text-xs">{{ m.stripeProductId || '—' }}</td>
              <td class="p-2 font-mono text-xs">{{ m.stripePriceId || '—' }}</td>
              <td class="p-2 text-xs">{{ m.billingType === 'monthly' ? 'month' : m.billingType === 'annual' ? 'year' : m.billingType || '—' }}</td>
              <td class="p-2 text-xs">{{ m.billingType }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Access Mapping Tab -->
    <section v-show="activeTab === 'access'">
      <!-- Critical: friendly names first; raw KC identifiers in advanced view (slide 37) -->
      <h2 class="font-semibold mb-1">Access mapping — Features to Keycloak</h2>
      <p class="text-xs text-gray-400 mb-3">Friendly feature names are shown first. Keycloak resource identifiers are in the advanced/edit view.</p>
      <div class="flex items-center gap-3 mb-3">
        <button
          v-if="perms?.canManageAccess"
          class="px-3 py-1.5 bg-[#ECBE41] text-black rounded text-sm disabled:opacity-50"
          :disabled="syncingMappings"
          @click="syncAccessMappings"
        >
          {{ syncingMappings ? 'Syncing…' : 'Sync to Keycloak AuthZ' }}
        </button>
        <span v-else class="text-xs text-gray-500">Access mapping sync requires Access Administrator role.</span>
        <span v-if="lastSyncResult" class="text-xs text-gray-400">{{ lastSyncResult }}</span>
      </div>
      <div class="overflow-x-auto rounded border border-gray-700 mb-4">
        <table class="w-full text-sm">
          <thead class="bg-gray-800 text-gray-400">
            <tr><th class="p-2 text-left">Feature (friendly)</th><th class="p-2 text-left">Allowed scopes</th><th class="p-2 text-left">KC sync</th><th class="p-2 text-left">Status</th><th class="p-2"></th></tr>
          </thead>
          <tbody>
            <tr v-for="m in accessMappings" :key="m.featureKey" class="border-t border-gray-700">
              <td class="p-2">
                <p class="font-medium">{{ m.featureLabel }}</p>
                <!-- Raw KC identifier in subdued style — not the primary focus -->
                <p class="text-xs text-gray-600 font-mono">{{ m.keycloakResourceName }}</p>
              </td>
              <td class="p-2 text-xs text-gray-300">{{ (m.scopes || []).join(', ') }}</td>
              <td class="p-2">
                <span class="text-xs px-1.5 py-0.5 rounded"
                  :class="{
                    'bg-green-900/50 text-green-300': m.syncStatus === 'synced',
                    'bg-red-900/50 text-red-300': m.syncStatus === 'failed',
                    'bg-amber-900/40 text-amber-300': !m.syncStatus || m.syncStatus === 'pending',
                  }"
                >{{ m.syncStatus || 'pending' }}</span>
              </td>
              <td class="p-2">
                <span class="text-xs px-1.5 py-0.5 rounded" :class="m.isActive ? 'bg-green-900/50 text-green-300' : 'bg-gray-700 text-gray-500'">{{ m.isActive ? 'Active' : 'Inactive' }}</span>
              </td>
              <td class="p-2"><button v-if="perms?.canManageAccess" class="text-[#ECBE41] text-xs" @click="editMapping(m)">Edit</button><span v-else class="text-xs text-gray-600">View only</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="editingMapping && perms?.canManageAccess" class="p-4 bg-gray-800 rounded max-w-lg">
        <h3 class="font-medium mb-1">Edit: {{ editingMapping.featureLabel }}</h3>
        <p class="text-xs text-gray-500 mb-3">Advanced / technical identifiers</p>
        <label class="text-xs text-gray-400 block mb-1">Keycloak Resource Name (advanced)</label>
        <input v-model="editingMapping.keycloakResourceName" placeholder="KC resource name" class="input-sm w-full mb-2 font-mono" />
        <label class="text-xs text-gray-400 block mb-1">Scopes (comma-separated)</label>
        <input v-model="mappingEditScopes" placeholder="view, create, execute" class="input-sm w-full mb-2" />
        <label class="flex items-center gap-2 text-sm mb-3"><input v-model="editingMapping.isActive" type="checkbox" /> Active</label>
        <div class="flex gap-2">
          <button class="px-3 py-1 bg-[#ECBE41] text-black rounded text-sm" @click="saveAccessMapping">Save</button>
          <button class="px-3 py-1 bg-gray-700 rounded text-sm" @click="editingMapping = null">Cancel</button>
        </div>
      </div>
    </section>

    <!-- Payment Config Tab -->
    <section v-show="activeTab === 'payment'">
      <div class="grid grid-cols-1 gap-6 max-w-2xl">

        <!-- Stripe -->
        <div class="p-4 bg-gray-800 rounded">
          <div class="flex items-center justify-between mb-1">
            <h3 class="font-semibold text-[#ECBE41]">Stripe Configuration</h3>
            <!-- Connection badge -->
            <span v-if="stripeConnection" class="text-xs px-2 py-0.5 rounded-full font-medium"
              :class="stripeConnection.ok ? 'bg-green-900/50 text-green-300 border border-green-700' : 'bg-red-900/50 text-red-300 border border-red-700'">
              {{ stripeConnection.ok ? '✓ Connected' : '✗ Connection failed' }}
            </span>
            <span v-else-if="stripeIsConfigured" class="text-xs px-2 py-0.5 rounded-full bg-amber-900/40 text-amber-300 border border-amber-700">Keys stored — not tested</span>
            <span v-else class="text-xs px-2 py-0.5 rounded-full bg-gray-700 text-gray-400">Not configured</span>
          </div>
          <p class="text-xs text-gray-400 mb-3">Keys stored AES-256-GCM encrypted. Connection is tested automatically on save.</p>

          <!-- Current config summary (when configured) -->
          <div v-if="stripeIsConfigured" class="mb-3 p-2 bg-gray-900 rounded text-xs space-y-1 text-gray-300">
            <p>Mode: <span class="text-[#ECBE41]">{{ stripeConfig.mode }}</span> &nbsp;|&nbsp; Currency: <span class="text-[#ECBE41]">{{ stripeConfig.currency }}</span></p>
            <p v-if="stripeConnection?.error" class="text-red-400">Last error: {{ stripeConnection.error }}</p>
            <p v-if="stripeConnection?.testedAt" class="text-gray-500">Tested: {{ new Date(stripeConnection.testedAt).toLocaleString() }}</p>
          </div>

          <p v-if="!perms?.canManageBilling" class="text-xs text-amber-400/80 mb-3">View-only — Billing Administrators can change Stripe settings.</p>

          <div class="space-y-2">
            <select v-model="stripeConfig.mode" class="input-sm w-full" :disabled="!perms?.canManageBilling"><option value="test">Test mode</option><option value="live">Live mode</option></select>
            <input v-model="stripeConfig.publishableKey" placeholder="Publishable key (pk_test_… or pk_live_…)" class="input-sm w-full" :disabled="!perms?.canManageBilling" />
            <input v-model="stripeConfig.secretKey" type="password" placeholder="Secret key (sk_test_… or sk_live_…)" class="input-sm w-full" :disabled="!perms?.canManageBilling" />
            <input v-model="stripeConfig.webhookSecret" type="password" placeholder="Webhook signing secret (whsec_…)" class="input-sm w-full" :disabled="!perms?.canManageBilling" />
            <input v-model="stripeConfig.currency" placeholder="Default currency (USD)" class="input-sm w-full" :disabled="!perms?.canManageBilling" />
            <select v-model="stripeConfig.paymentActivationPolicy" class="input-sm w-full" :disabled="!perms?.canManageBilling">
              <option value="manual_approval_required">Manual approval — tenant completes checkout (default)</option>
              <option value="auto_on_approval">Auto-start Stripe checkout when admin approves</option>
              <option value="payment_bypass">Payment bypass — provision without Stripe</option>
              <option value="trial_then_billing">Trial then billing — Level 0 style (plan override)</option>
              <option value="manual_payment">Manual payment / quote — Pilot &amp; FSD (plan override)</option>
            </select>
            <select v-model="stripeConfig.failedPaymentPolicy" class="input-sm w-full" :disabled="!perms?.canManageBilling">
              <option value="grace_7_days">Failed payment policy: 7-day grace period then suspend</option>
              <option value="grace_14_days">Failed payment policy: 14-day grace period then suspend</option>
              <option value="immediate_suspend">Failed payment policy: suspend immediately</option>
            </select>
            <select v-model="stripeConfig.defaultBillingInterval" class="input-sm w-full" :disabled="!perms?.canManageBilling">
              <option value="month">Default billing interval: Monthly</option>
              <option value="year">Default billing interval: Annual</option>
              <option value="pilot">Default billing interval: Pilot fixed term</option>
              <option value="custom">Default billing interval: Enterprise custom</option>
            </select>
            <div v-if="perms?.canManageBilling" class="flex gap-2 pt-1">
              <button class="px-4 py-2 bg-[#ECBE41] text-black rounded text-sm font-medium disabled:opacity-50" :disabled="stripeSaving" @click="saveStripe">
                {{ stripeSaving ? 'Saving & testing…' : 'Save Stripe Config' }}
              </button>
              <button v-if="stripeIsConfigured" class="px-3 py-2 bg-red-900/50 text-red-300 border border-red-700 rounded text-sm hover:bg-red-800/50" @click="clearStripe" title="Removes Stripe keys and all product/price plan mappings">
                Clear / Switch account
              </button>
            </div>
          </div>
          <!-- Webhook status -->
          <div class="mt-4 border-t border-gray-700 pt-3 text-xs text-gray-400 space-y-1">
            <p class="font-medium text-gray-300">Stripe webhook events</p>
            <p>Last received: <span>{{ stripeWebhookAt || 'No webhook received yet' }}</span></p>
            <p>Status: <span :class="stripeWebhookStatus === 'ok' ? 'text-green-400' : 'text-gray-500'">{{ stripeWebhookStatus || '—' }}</span></p>
            <p class="text-gray-600">Webhook URL: <span class="font-mono">https://client.tiemac.com/api/subscription/webhooks/stripe</span></p>
          </div>
        </div>

        <!-- SMTP -->
        <div class="p-4 bg-gray-800 rounded">
          <div class="flex items-center justify-between mb-1">
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="font-semibold text-[#ECBE41]">SMTP / Email Configuration</h3>
              <span class="text-xs px-2 py-0.5 rounded-full bg-gray-700 text-gray-300 border border-gray-600">
                {{ smtpIsProduction ? 'Production (Brevo)' : 'Development (Gmail)' }}
              </span>
            </div>
            <span v-if="smtpConnection" class="text-xs px-2 py-0.5 rounded-full font-medium"
              :class="smtpConnection.ok ? 'bg-green-900/50 text-green-300 border border-green-700' : 'bg-red-900/50 text-red-300 border border-red-700'">
              {{ smtpConnection.ok ? '✓ Connected' : '✗ Connection failed' }}
            </span>
            <span v-else-if="smtpIsConfigured" class="text-xs px-2 py-0.5 rounded-full bg-amber-900/40 text-amber-300 border border-amber-700">Host stored — not tested</span>
            <span v-else class="text-xs px-2 py-0.5 rounded-full bg-gray-700 text-gray-400">Not configured</span>
          </div>
          <p class="text-xs text-gray-400 mb-3">Used for verification emails and invitations. Passwords encrypted in DB.</p>

          <div v-if="smtpIsConfigured && smtpConnection?.error" class="mb-3 p-2 bg-gray-900 rounded text-xs text-red-400">
            Last error: {{ smtpConnection.error }}
          </div>

          <p v-if="!perms?.canManageSmtp" class="text-xs text-amber-400/80 mb-3">View-only — Subscription Administrators can change SMTP settings.</p>

          <div class="space-y-2">
            <div>
              <label class="block text-xs text-gray-400 mb-1">Environment Mode</label>
              <select v-model="smtpEnvironment" class="input-sm w-full" :disabled="!perms?.canManageSmtp">
                <option value="development">Development (Gmail)</option>
                <option value="production">Production (Brevo)</option>
              </select>
              <p class="text-xs text-gray-500 mt-1">
                {{ smtpIsProduction
                  ? 'Production uses Brevo relay (smtp-relay.brevo.com). Enter your Brevo SMTP login and SMTP key from the Brevo dashboard.'
                  : 'Development uses Gmail (smtp.gmail.com). Use a Google App Password — not your normal Gmail password.' }}
              </p>
            </div>
            <div>
              <label class="block text-xs text-gray-400 mb-1">SMTP Server</label>
              <input v-model="smtpConfig.host" placeholder="SMTP Host" class="input-sm w-full" :disabled="!perms?.canManageSmtp" />
            </div>
            <div class="grid grid-cols-3 gap-2">
              <div>
                <label class="block text-xs text-gray-400 mb-1">Port</label>
                <input v-model="smtpConfig.port" placeholder="587" class="input-sm w-full" :disabled="!perms?.canManageSmtp" />
              </div>
              <div class="col-span-2">
                <label class="block text-xs text-gray-400 mb-1">Protocol</label>
                <select v-model="smtpConfig.secure" class="input-sm w-full" :disabled="!perms?.canManageSmtp">
                  <option value="false">STARTTLS (587)</option>
                  <option value="true">SSL/TLS (465)</option>
                </select>
              </div>
            </div>
            <div>
              <label class="block text-xs text-gray-400 mb-1">{{ smtpIsProduction ? 'Brevo Login' : 'SMTP username' }}</label>
              <input
                v-model="smtpConfig.user"
                :placeholder="smtpIsProduction ? 'e.g., 97f91e001@smtp-brevo.com' : 'e.g., yourname@gmail.com'"
                class="input-sm w-full"
                :disabled="!perms?.canManageSmtp"
              />
            </div>
            <div>
              <label class="block text-xs text-gray-400 mb-1">{{ smtpIsProduction ? 'Brevo SMTP Key value (Master Password)' : 'SMTP password' }}</label>
              <input v-model="smtpConfig.pass" type="password" placeholder="••••••••••••" class="input-sm w-full" :disabled="!perms?.canManageSmtp" />
            </div>
            <div>
              <label class="block text-xs text-gray-400 mb-1">From address</label>
              <input v-model="smtpConfig.from" placeholder="noreply@example.com" class="input-sm w-full" :disabled="!perms?.canManageSmtp" />
            </div>
            <div v-if="perms?.canManageSmtp" class="flex gap-2 pt-1">
              <button class="px-4 py-2 bg-[#ECBE41] text-black rounded text-sm font-medium disabled:opacity-50" :disabled="smtpSaving" @click="saveSmtp">
                {{ smtpSaving ? 'Saving & testing…' : 'Save SMTP Config' }}
              </button>
              <button class="px-3 py-2 bg-red-900/50 text-red-300 border border-red-700 rounded text-sm hover:bg-red-800/50" @click="clearSmtpCredentials">
                Clear credentials
              </button>
              <button v-if="smtpIsConfigured" class="px-3 py-2 bg-red-900/50 text-red-300 border border-red-700 rounded text-sm hover:bg-red-800/50" @click="clearSmtp">
                Clear / Switch account
              </button>
            </div>
          </div>
        </div>

      </div>
    </section>

    <!-- Legacy Users Tab -->
    <section v-show="activeTab === 'legacy_users' && perms?.canManageTenants">
      <h2 class="font-semibold mb-2 text-[#ECBE41]">Legacy / Pre-subscription Users</h2>
      <p class="text-sm text-gray-400 mb-4">
        These are existing Keycloak / Mongo users who created simulations before the subscription module.
        For shared demo companies (for example all <span class="font-mono">@tiemac.com</span> people under company
        <span class="font-mono">tiemac</span> / <span class="font-mono">dev2</span>), use
        <span class="text-gray-200">Bypass company</span> once. Prefer
        <span class="text-gray-200">Activate internal tenant</span> when you want a real Active Full Scale subscription record.
      </p>
      <div class="mb-4 text-xs text-gray-400 bg-gray-800/60 border border-gray-700 rounded p-3 space-y-1">
        <p><span class="text-[#ECBE41]">Bypass company</span> — unlocks every user that shares this company ID (best for demo teams).</p>
        <p><span class="text-blue-300">Bypass user</span> — unlocks only this email.</p>
        <p><span class="text-teal-300">Activate internal tenant</span> — creates Active Full Scale tenant, links Mongo users, and grants company bypass.</p>
        <p><span class="text-red-300">Revoke</span> — removes bypass (appears after a bypass is granted).</p>
      </div>

      <div class="flex flex-wrap gap-2 mb-3">
        <button class="px-3 py-1 bg-gray-700 rounded text-sm hover:bg-gray-600" :disabled="legacyLoading" @click="loadLegacyUsers">
          {{ legacyLoading ? 'Loading…' : 'Refresh Mongo users' }}
        </button>
        <button class="px-3 py-1 bg-gray-700 rounded text-sm hover:bg-gray-600" @click="loadLegacyKeycloakUsers">Refresh Keycloak list</button>
      </div>

      <div class="overflow-x-auto rounded border border-gray-700 mb-6">
        <table class="w-full text-sm">
          <thead class="bg-gray-800 text-gray-400">
            <tr>
              <th class="p-2 text-left">Email</th>
              <th class="p-2 text-left">Company</th>
              <th class="p-2 text-left">Sims</th>
              <th class="p-2 text-left">Subscription</th>
              <th class="p-2 text-left">Bypass</th>
              <th class="p-2 text-left">Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="u in legacyUsers" :key="String(u.userId)" class="border-t border-gray-700 align-top">
              <td class="p-2">{{ u.userEmail }}</td>
              <td class="p-2 text-xs text-gray-400">
                <span class="text-gray-200">{{ u.companyName }}</span>
                <span class="block font-mono text-[11px] text-gray-600">{{ u.companyId }}</span>
              </td>
              <td class="p-2">{{ u.simulationCount }}</td>
              <td class="p-2 text-xs">
                <span v-if="u.hasSubscriptionTenant" class="text-green-300">{{ u.tenantLifecycle }}</span>
                <span v-else class="text-amber-300">No subscription tenant</span>
                <span v-if="u.tenantUserRole" class="block text-gray-500">{{ u.tenantUserRole }} / {{ u.tenantUserStatus }}</span>
              </td>
              <td class="p-2 text-xs">
                <span v-if="u.bypassActive" class="text-green-300">Active ({{ u.bypassScope }})</span>
                <span v-else class="text-gray-500">None</span>
              </td>
              <td class="p-2 text-xs space-x-2 whitespace-nowrap">
                <button
                  v-if="!u.bypassActive"
                  class="text-[#ECBE41] hover:underline"
                  title="Unlock all users in this company from subscription checks"
                  @click="grantCompanyBypass(u)"
                >Bypass company</button>
                <button
                  v-if="!u.bypassActive"
                  class="text-blue-300 hover:underline"
                  title="Unlock only this email from subscription checks"
                  @click="grantUserBypass(u)"
                >Bypass user</button>
                <button
                  v-if="u.bypassActive"
                  class="text-red-300 hover:underline"
                  title="Remove the active subscription bypass"
                  @click="revokeBypass(u)"
                >Revoke</button>
                <button
                  class="text-teal-300 hover:underline"
                  title="Create Active Full Scale tenant for this company and link existing users"
                  @click="activateInternalTenant(u)"
                >Activate internal tenant</button>
              </td>
            </tr>
            <tr v-if="!legacyUsers.length && !legacyLoading">
              <td colspan="6" class="p-4 text-gray-500 text-center">No Mongo Users found.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="text-xs text-gray-500 mb-6">Showing page {{ legacyUsersPage }} — {{ legacyUsersTotal }} Mongo users total.</p>

      <h3 class="font-semibold mb-2 text-sm text-[#ECBE41]">Keycloak realm users (visibility)</h3>
      <p v-if="!legacyKeycloakAvailable" class="text-xs text-amber-300 mb-2">{{ legacyKeycloakMessage || 'Keycloak admin API not available from server.' }}</p>
      <div class="overflow-x-auto rounded border border-gray-700">
        <table class="w-full text-sm">
          <thead class="bg-gray-800 text-gray-400">
            <tr>
              <th class="p-2 text-left">Username</th>
              <th class="p-2 text-left">Email</th>
              <th class="p-2 text-left">Name</th>
              <th class="p-2 text-left">Enabled</th>
              <th class="p-2 text-left">In Mongo</th>
              <th class="p-2 text-left">Subscription member</th>
              <th class="p-2 text-left">Bypass</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="u in legacyKeycloakUsers" :key="String(u.keycloakId)" class="border-t border-gray-700">
              <td class="p-2">{{ u.username }}</td>
              <td class="p-2">{{ u.email || '—' }}</td>
              <td class="p-2 text-xs text-gray-400">{{ u.firstName }} {{ u.lastName }}</td>
              <td class="p-2">
                <span :class="u.enabled ? 'text-green-300' : 'text-red-300'">{{ u.enabled ? 'Yes' : 'Disabled' }}</span>
              </td>
              <td class="p-2 text-xs">{{ u.inMongoUsers ? 'Yes' : 'No' }}</td>
              <td class="p-2 text-xs">{{ u.hasSubscriptionMembership ? 'Yes' : 'No' }}</td>
              <td class="p-2 text-xs">{{ u.bypassActive ? 'Yes' : 'No' }}</td>
            </tr>
            <tr v-if="!legacyKeycloakUsers.length">
              <td colspan="7" class="p-4 text-gray-500 text-center">No Keycloak users returned.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Industry Starters Tab -->
    <section v-show="activeTab === 'scaffolding_copy'">
      <ScaffoldingCopyAdminTab />
    </section>

    <section v-show="activeTab === 'industry_starters'">
      <IndustryStartersAdminTab
        ref="industryStartersTab"
        :can-write="Boolean(perms?.canManageTenants)"
        @flash="(e) => showFlash(e.message, e.type || 'ok')"
      />
    </section>

    <!-- Azure Backup Services (CP05 host embed — API owned by Marek) -->
    <section v-show="activeTab === 'azure_backup'">
      <AzureBackupAdminTab />
    </section>

    <!-- BaSyx orphan AAS Tab -->
    <section v-show="activeTab === 'basyx_orphans'">
      <BasyxOrphansAdminTab
        ref="basyxOrphansTab"
        :can-write="Boolean(perms?.canManageTenants)"
        @flash="(e) => showFlash(e.message, e.type || 'ok')"
      />
    </section>

    <!-- AAS Gateway jobs purge Tab -->
    <section v-show="activeTab === 'gateway_jobs'">
      <GatewayJobsAdminTab
        ref="gatewayJobsTab"
        :can-write="Boolean(perms?.canManageTenants)"
        @flash="(e) => showFlash(e.message, e.type || 'ok')"
      />
    </section>

    <!-- Content Management Tab -->
    <section v-show="activeTab === 'content_management'">
      <ContentManagementAdminTab
        ref="contentManagementTab"
        :can-write="Boolean(perms?.canManageContent)"
        @flash="(e) => showFlash(e.message, e.type || 'ok')"
      />
    </section>

    <!-- Platform Staff Tab (super admin only) -->
    <section v-show="activeTab === 'platform_staff' && perms?.canInvitePlatformStaff">
      <h2 class="font-semibold mb-2 text-[#ECBE41]">Invite Platform Staff</h2>
      <p class="text-sm text-gray-400 mb-4">
        Invite Tiemac support / billing / subscription / access admins. Creates a Keycloak login if needed and assigns the selected platform role.
        They can then open <span class="font-mono text-gray-300">/subscription/admin/dashboard</span>.
      </p>

      <div class="p-4 bg-gray-800 rounded mb-6 max-w-xl">
        <div class="grid grid-cols-2 gap-2 mb-2">
          <input v-model="staffInviteForm.firstName" placeholder="First name" class="input-sm" />
          <input v-model="staffInviteForm.lastName" placeholder="Last name" class="input-sm" />
        </div>
        <input v-model="staffInviteForm.email" type="email" placeholder="Work email *" class="input-sm w-full mb-2" />
        <input v-model="staffInviteForm.username" placeholder="Username (optional — defaults from email)" class="input-sm w-full mb-2" />
        <select v-model="staffInviteForm.role" class="input-sm w-full mb-2">
          <option v-for="r in invitablePlatformRoles" :key="r.role" :value="r.role">{{ r.label }} ({{ r.role }})</option>
        </select>
        <textarea v-model="staffInviteForm.notes" class="input-sm w-full mb-3 resize-none" rows="2" placeholder="Notes (optional)" />
        <button
          class="px-4 py-2 bg-[#ECBE41] text-black rounded text-sm font-medium disabled:opacity-50"
          :disabled="invitingStaff || !staffInviteForm.email"
          @click="invitePlatformStaff"
        >
          {{ invitingStaff ? 'Inviting…' : 'Invite staff member' }}
        </button>
        <div v-if="lastTempPassword" class="mt-3 p-3 bg-gray-900 border border-amber-700 rounded text-xs text-amber-200">
          Temporary password (copy now — shown once): <code class="text-[#ECBE41]">{{ lastTempPassword }}</code>
        </div>
      </div>

      <h3 class="font-medium mb-2 text-sm text-gray-300">Recent invitations</h3>
      <div class="overflow-x-auto rounded border border-gray-700">
        <table class="w-full text-sm">
          <thead class="bg-gray-800 text-gray-400">
            <tr>
              <th class="p-2 text-left">Email</th>
              <th class="p-2 text-left">Role</th>
              <th class="p-2 text-left">Invited by</th>
              <th class="p-2 text-left">Status</th>
              <th class="p-2 text-left">When</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="inv in platformStaffInvites" :key="inv._id" class="border-t border-gray-700">
              <td class="p-2">{{ inv.email }}</td>
              <td class="p-2 text-xs font-mono">{{ inv.role }}</td>
              <td class="p-2 text-xs text-gray-400">{{ inv.invitedBy }}</td>
              <td class="p-2 text-xs">{{ inv.status }}{{ inv.createdUser ? ' (new user)' : '' }}</td>
              <td class="p-2 text-xs text-gray-500">{{ inv.createdAt ? new Date(inv.createdAt).toLocaleString() : '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!platformStaffInvites.length" class="text-gray-500 text-sm mt-3">No platform staff invitations yet.</p>
    </section>

    <!-- Audit Tab -->
    <section v-show="activeTab === 'audit'">
      <div class="overflow-x-auto rounded border border-gray-700">
        <table class="w-full text-sm"><thead class="bg-gray-800 text-gray-400"><tr><th class="p-2 text-left">Timestamp</th><th class="p-2 text-left">Actor</th><th class="p-2 text-left">Action</th><th class="p-2 text-left">Summary</th></tr></thead>
          <tbody>
            <tr v-for="(log, i) in auditLogs" :key="i" class="border-t border-gray-700 text-xs">
              <td class="p-2 text-gray-400 whitespace-nowrap">{{ new Date(log.eventTimestamp).toLocaleString() }}</td>
              <td class="p-2">{{ log.actorEmail }}</td>
              <td class="p-2 font-mono">{{ log.actionType }}</td>
              <td class="p-2 text-gray-400">{{ log.summary }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!auditLogs.length" class="text-gray-500 text-sm mt-3">No audit logs yet.</p>
    </section>
  </div>
</template>

<style scoped>
.input-sm {
  padding: 0.375rem 0.75rem;
  background: rgb(17 24 39);
  border: 1px solid rgb(75 85 99);
  border-radius: 0.25rem;
  font-size: 0.875rem;
  color: rgb(243 244 246);
  outline: none;
}

.input-sm:focus {
  border-color: #ecbe41;
}
</style>
