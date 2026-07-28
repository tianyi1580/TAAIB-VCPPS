<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { tenantApi } from '../../api/subscriptionApi';
import { clearSubscriptionCache } from '../../guards/subscriptionGuard';
import { setTenantPermissions } from '../../config/subscriptionFeature';
import type { TenantContext } from '../../types/subscription';

const route = useRoute();
const ctx = ref<TenantContext | null>(null);
const loading = ref(false);
const error = ref('');
const banner = ref('');
const documents = ref<Array<Record<string, unknown>>>([]);
const docUploading = ref(false);
const docType = ref('pilot_agreement');
const docName = ref('');
const docFile = ref<File | null>(null);
const profileSaving = ref(false);
const logoUploading = ref(false);
const logoFile = ref<File | null>(null);
const tenantProfileForm = ref({
  legalName: '',
  displayName: '',
  website: '',
  country: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  businessRegistrationNumber: '',
  taxId: '',
  primaryOperatingLocation: '',
});

function syncCompanyId(resolvedId?: string) {
  const cid = resolvedId || ctx.value?.tenant?.companyId;
  if (cid) {
    localStorage.setItem('companyID', String(cid));
    const name = ctx.value?.tenant?.displayName;
    if (name) localStorage.setItem('companyName', name);
  }
}

async function load() {
  const storedCompanyId = localStorage.getItem('companyID') || '';
  if (!storedCompanyId) { error.value = 'No company context found.'; return; }
  loading.value = true;
  error.value = '';
  try {
    const [r, docsRes] = await Promise.all([
      tenantApi.getContext(storedCompanyId),
      tenantApi.listDocuments(storedCompanyId).catch(() => ({ documents: [] })),
    ]);
    ctx.value = r.context;
    documents.value = docsRes.documents || [];
    Object.assign(tenantProfileForm.value, {
      legalName: r.context?.tenant?.legalName || '',
      displayName: r.context?.tenant?.displayName || '',
      website: (r.context?.tenant as Record<string, unknown>)?.website || '',
      country: r.context?.tenant?.country || '',
      addressLine1: (r.context?.tenant as Record<string, unknown>)?.addressLine1 || '',
      addressLine2: (r.context?.tenant as Record<string, unknown>)?.addressLine2 || '',
      city: (r.context?.tenant as Record<string, unknown>)?.city || '',
      state: (r.context?.tenant as Record<string, unknown>)?.state || '',
      postalCode: (r.context?.tenant as Record<string, unknown>)?.postalCode || '',
      businessRegistrationNumber: (r.context?.tenant as Record<string, unknown>)?.businessRegistrationNumber || '',
      taxId: (r.context?.tenant as Record<string, unknown>)?.taxId || '',
      primaryOperatingLocation: (r.context?.tenant as Record<string, unknown>)?.primaryOperatingLocation || '',
    });
    if (r.context?.permissions) setTenantPermissions(r.context.permissions);
    if (r.resolvedCompanyId) syncCompanyId(r.resolvedCompanyId);
    else if (ctx.value?.tenant?.companyId) syncCompanyId(String(ctx.value.tenant.companyId));
    clearSubscriptionCache();
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Failed to load dashboard';
  } finally {
    loading.value = false;
  }
}

async function payNow() {
  const cid = localStorage.getItem('companyID') || '';
  const base = window.location.origin;
  const r = await tenantApi.startCheckout(cid, `${base}/subscription/tenant?payment=success`, `${base}/subscription/tenant?payment=cancel`);
  if (r.session?.url) window.location.href = r.session.url;
}

function onDocFile(e: Event) {
  const input = e.target as HTMLInputElement;
  docFile.value = input.files?.[0] || null;
}

function onLogoFile(e: Event) {
  const input = e.target as HTMLInputElement;
  logoFile.value = input.files?.[0] || null;
}

async function uploadSupportingDoc() {
  const cid = localStorage.getItem('companyID') || '';
  if (!docFile.value) { error.value = 'Select a file to upload'; return; }
  docUploading.value = true;
  error.value = '';
  try {
    const fd = new FormData();
    fd.append('file', docFile.value);
    fd.append('companyId', cid);
    fd.append('documentType', docType.value);
    if (docName.value) fd.append('documentName', docName.value);
    await tenantApi.uploadDocument(fd);
    docFile.value = null;
    docName.value = '';
    banner.value = 'Supporting document uploaded for platform review.';
    await load();
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Document upload failed';
  } finally {
    docUploading.value = false;
  }
}

async function saveTenantProfile() {
  const cid = localStorage.getItem('companyID') || '';
  profileSaving.value = true;
  error.value = '';
  try {
    await tenantApi.updateTenantProfile({ companyId: cid, ...tenantProfileForm.value });
    banner.value = 'Tenant profile updated.';
    await load();
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Tenant profile update failed';
  } finally {
    profileSaving.value = false;
  }
}

async function uploadCompanyLogo() {
  const cid = localStorage.getItem('companyID') || '';
  if (!logoFile.value) { error.value = 'Select a logo file to upload'; return; }
  logoUploading.value = true;
  error.value = '';
  try {
    const fd = new FormData();
    fd.append('file', logoFile.value);
    fd.append('companyId', cid);
    await tenantApi.uploadTenantLogo(fd);
    logoFile.value = null;
    banner.value = 'Company logo uploaded.';
    await load();
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Company logo upload failed';
  } finally {
    logoUploading.value = false;
  }
}

const lifecycleStatus = computed(() => ctx.value?.tenant?.lifecycleStatus || '—');
const effectivePlan = computed(() => (isUpgradePayment.value ? ctx.value?.currentPlan : ctx.value?.plan) || ctx.value?.plan);
const planName = computed(() => {
  if (isUpgradePayment.value && ctx.value?.plan) {
    return `${effectivePlan.value?.planDisplayName || '—'} → ${ctx.value.plan.planDisplayName || ctx.value.plan.planName}`;
  }
  return ctx.value?.plan?.planDisplayName || ctx.value?.plan?.planName || '—';
});
const simsUsed = computed(() => ctx.value?.usage?.simulationsCreatedThisPeriod ?? 0);
const simsLimit = computed(() => effectivePlan.value?.unlimitedSimulations ? '∞' : (ctx.value?.usage?.maxSimulationsAllowedThisPeriod ?? effectivePlan.value?.maxSimulationsPerMonth ?? '—'));
const usersCount = computed(() => ctx.value?.usage?.activeUserCount ?? 0);
const userLimit = computed(() => effectivePlan.value?.unlimitedUsers ? '∞' : (ctx.value?.usage?.maxAllowedUsers ?? effectivePlan.value?.maxUsers ?? '—'));
const canPay = computed(() => ['ApprovedPendingPayment', 'PaymentPending'].includes(lifecycleStatus.value));
const canPayAction = computed(() => canPay.value && (ctx.value?.permissions?.canStartCheckout ?? true));
const canManageUsersLink = computed(() => ctx.value?.permissions?.canManageUsers ?? false);
const canViewPlanLink = computed(() =>
  ctx.value?.permissions?.canStartCheckout
  || ctx.value?.permissions?.canRequestUpgrade
  || !ctx.value?.permissions,
);
const companyLogoFileName = computed(() => String((ctx.value?.tenant as Record<string, unknown>)?.companyLogoFileName || ''));
const isUpgradePayment = computed(() => Boolean(ctx.value?.upgradePaymentPending));
const userLimitReached = computed(() => {
  const usage = ctx.value?.usage;
  if (!usage) return false;
  if (!Number.isFinite(usage.maxAllowedUsers) || usage.maxAllowedUsers >= 999999) return false;
  return usage.activeUserCount >= usage.maxAllowedUsers;
});
const simLimitReached = computed(() => {
  const usage = ctx.value?.usage;
  if (!usage) return false;
  if (!Number.isFinite(usage.maxSimulationsAllowedThisPeriod) || usage.maxSimulationsAllowedThisPeriod >= 999999) return false;
  return usage.simulationsCreatedThisPeriod >= usage.maxSimulationsAllowedThisPeriod;
});

function provisioningBadgeClass(status?: string) {
  if (status === 'provisioned') return 'bg-green-900/40 border border-green-700 text-green-300';
  if (status === 'suspended') return 'bg-amber-900/40 border border-amber-700 text-amber-300';
  if (status === 'error') return 'bg-red-900/40 border border-red-700 text-red-300';
  if (status === 'not_required') return 'bg-gray-800 border border-gray-700 text-gray-500';
  return 'bg-blue-900/40 border border-blue-700 text-blue-300';
}

const statusColors: Record<string, string> = {
  Active: 'text-green-400',
  Provisioning: 'text-blue-400',
  PaymentConfirmed: 'text-blue-400',
  ApprovedPendingPayment: 'text-yellow-400',
  PaymentPending: 'text-yellow-400',
  UnderReview: 'text-amber-400',
  EmailVerificationPending: 'text-orange-400',
  Suspended: 'text-red-400',
  Cancelled: 'text-red-400',
  Expired: 'text-red-400',
  Rejected: 'text-red-400',
};

onMounted(() => {
  if (route.query.payment === 'success') banner.value = 'Payment confirmed! Your account is being provisioned.';
  if (route.query.payment === 'cancel') banner.value = 'Payment cancelled. You can complete it when you are ready.';
  if (route.query.status) banner.value = `Access is limited. Current status: ${route.query.status}`;
  load();
});
</script>

<template>
  <div class="p-6 max-w-4xl mx-auto text-gray-100 bg-gray-900/90 backdrop-blur-sm rounded-xl shadow-2xl">
    <h1 class="text-2xl font-bold text-[#ECBE41] mb-4">Tenant Dashboard</h1>

    <div v-if="banner" class="mb-4 p-3 bg-amber-900/30 border border-amber-600 rounded text-sm">{{ banner }}</div>
    <p v-if="error" class="text-red-400 mb-4">{{ error }}</p>
    <p v-if="loading" class="text-gray-400">Loading…</p>

    <div v-if="ctx?.tenant">
      <!-- Status + plan cards -->
      <div v-if="userLimitReached" class="mb-4 p-3 bg-amber-900/30 border border-amber-600 rounded text-sm">
        User limit reached: {{ usersCount }} / {{ userLimit }} active users. Upgrade your plan to add more users.
      </div>
      <div v-if="simLimitReached" class="mb-4 p-3 bg-amber-900/30 border border-amber-600 rounded text-sm">
        Simulation limit reached: {{ simsUsed }} / {{ simsLimit }} simulations this month. Upgrade your plan to create more.
      </div>
      <div class="grid grid-cols-2 gap-4 mb-6 sm:grid-cols-4">
        <div class="bg-gray-800 rounded p-4">
          <p class="text-xs text-gray-400 mb-1">Status</p>
          <p class="font-semibold" :class="statusColors[lifecycleStatus] || 'text-gray-300'">{{ lifecycleStatus }}</p>
        </div>
        <div class="bg-gray-800 rounded p-4">
          <p class="text-xs text-gray-400 mb-1">Plan</p>
          <p class="font-semibold">{{ planName }}</p>
        </div>
        <div class="bg-gray-800 rounded p-4">
          <p class="text-xs text-gray-400 mb-1">Simulations this month</p>
          <p class="font-semibold">{{ simsUsed }} / {{ simsLimit }}</p>
        </div>
        <div class="bg-gray-800 rounded p-4">
          <p class="text-xs text-gray-400 mb-1">Active users</p>
          <p class="font-semibold">{{ usersCount }} / {{ userLimit }}</p>
        </div>
      </div>

      <!-- Payment CTA -->
      <div v-if="canPay" class="mb-6 p-4 bg-[#ECBE41]/10 border border-[#ECBE41]/40 rounded">
        <p v-if="isUpgradePayment" class="mb-2 text-sm font-medium">
          Your plan upgrade to <strong>{{ planName }}</strong> has been approved.
          Complete payment to activate the new plan. Your current plan remains active until payment is confirmed.
        </p>
        <p v-else class="mb-2 text-sm font-medium">Your subscription has been approved. Complete payment to activate full access.</p>
        <button v-if="canPayAction" class="px-4 py-2 bg-[#ECBE41] text-black rounded font-medium" @click="payNow">Complete Payment (Stripe)</button>
        <p v-else-if="canPay" class="text-xs text-gray-400">Payment must be completed by a Tenant Administrator or Billing Contact.</p>
      </div>

      <!-- Enabled modules -->
      <div v-if="ctx.entitlements?.length" class="mb-6">
        <h2 class="font-semibold mb-3 text-sm">Enabled modules</h2>
        <div class="flex flex-wrap gap-2">
          <span
            v-for="e in ctx.entitlements"
            :key="e.featureKey"
            class="px-2 py-0.5 rounded-full text-xs"
            :class="e.enabled ? 'bg-green-900/40 border border-green-700 text-green-300' : 'bg-gray-800 border border-gray-700 text-gray-600'"
          >
            {{ e.featureLabel }}
          </span>
        </div>
      </div>

      <div v-if="ctx.featureProvisioning?.length" class="mb-6 p-4 bg-gray-800 rounded">
        <h2 class="font-semibold mb-2 text-sm">Provisioned feature systems</h2>
        <p class="text-xs text-gray-400 mb-3">Shows the external feature systems currently activated for your subscription.</p>
        <div class="space-y-2">
          <div
            v-for="fp in ctx.featureProvisioning"
            :key="fp.featureKey"
            class="flex flex-wrap items-center justify-between gap-2 border-t border-gray-700 pt-2 first:border-t-0 first:pt-0"
          >
            <div>
              <p class="text-sm text-gray-200">{{ fp.featureKey }}</p>
              <p class="text-xs text-gray-500">{{ fp.externalSystem }} | desired: {{ fp.desiredState }}</p>
            </div>
            <div class="text-right">
              <span class="px-2 py-0.5 rounded-full text-xs" :class="provisioningBadgeClass(fp.status)">{{ fp.status }}</span>
              <p class="text-[11px] text-gray-500 mt-1">{{ fp.statusReason || '—' }}</p>
            </div>
          </div>
        </div>
      </div>

      <!-- Supporting documents -->
      <div v-if="canManageUsersLink" class="mb-6 p-4 bg-gray-800 rounded">
        <h2 class="font-semibold mb-2 text-sm">Supporting documents</h2>
        <p class="text-xs text-gray-400 mb-3">Upload Pilot / FSD supporting docs for platform review.</p>
        <ul class="text-xs space-y-1 mb-3 max-h-28 overflow-y-auto">
          <li v-for="d in documents" :key="String(d._id)" class="flex justify-between gap-2 text-gray-300">
            <span>{{ d.documentName }} ({{ d.documentType }})</span>
            <span class="text-gray-500">{{ d.reviewStatus }}</span>
          </li>
          <li v-if="!documents.length" class="text-gray-600">No documents uploaded yet.</li>
        </ul>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
          <select v-model="docType" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm">
            <option value="pilot_agreement">Pilot agreement</option>
            <option value="business_verification">Business verification</option>
            <option value="tax_document">Tax document</option>
            <option value="contract">Contract</option>
            <option value="deployment_document">Deployment document</option>
            <option value="support_document">Support document</option>
            <option value="other">Other</option>
          </select>
          <input v-model="docName" placeholder="Document name (optional)" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
        </div>
        <input type="file" class="block text-xs text-gray-400 mb-2" @change="onDocFile" />
        <button
          :disabled="docUploading || !docFile"
          class="px-3 py-1.5 bg-gray-700 rounded text-sm hover:bg-gray-600 disabled:opacity-50"
          @click="uploadSupportingDoc"
        >
          {{ docUploading ? 'Uploading…' : 'Upload for review' }}
        </button>
      </div>

      <div v-if="canManageUsersLink" class="mb-6 p-4 bg-gray-800 rounded">
        <h2 class="font-semibold mb-2 text-sm">Tenant profile</h2>
        <p class="text-xs text-gray-400 mb-3">Tenant administrators can keep company information and logo up to date.</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
          <input v-model="tenantProfileForm.legalName" placeholder="Legal name" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
          <input v-model="tenantProfileForm.displayName" placeholder="Display name" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
          <input v-model="tenantProfileForm.website" placeholder="Website" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
          <input v-model="tenantProfileForm.country" placeholder="Country" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
          <input v-model="tenantProfileForm.addressLine1" placeholder="Address line 1" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
          <input v-model="tenantProfileForm.addressLine2" placeholder="Address line 2" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
          <input v-model="tenantProfileForm.city" placeholder="City" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
          <input v-model="tenantProfileForm.state" placeholder="State" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
          <input v-model="tenantProfileForm.postalCode" placeholder="Postal code" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
          <input v-model="tenantProfileForm.businessRegistrationNumber" placeholder="Business registration number" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
          <input v-model="tenantProfileForm.taxId" placeholder="Tax / VAT / GST ID" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
          <input v-model="tenantProfileForm.primaryOperatingLocation" placeholder="Primary operating location" class="w-full px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm" />
        </div>
        <div class="flex flex-wrap gap-3 items-center mb-3">
          <button :disabled="profileSaving" class="px-3 py-1.5 bg-[#ECBE41] text-black rounded text-sm disabled:opacity-50" @click="saveTenantProfile">
            {{ profileSaving ? 'Saving…' : 'Save tenant profile' }}
          </button>
          <span v-if="companyLogoFileName" class="text-xs text-gray-400">
            Current logo: {{ companyLogoFileName }}
          </span>
        </div>
        <input type="file" class="block text-xs text-gray-400 mb-2" @change="onLogoFile" />
        <button
          :disabled="logoUploading || !logoFile"
          class="px-3 py-1.5 bg-gray-700 rounded text-sm hover:bg-gray-600 disabled:opacity-50"
          @click="uploadCompanyLogo"
        >
          {{ logoUploading ? 'Uploading…' : 'Upload company logo' }}
        </button>
      </div>

      <!-- Navigation links to other tenant screens -->
      <div class="grid grid-cols-2 gap-3 mt-4">
        <router-link v-if="canManageUsersLink" to="/subscription/users" class="p-3 bg-gray-800 rounded flex items-center gap-2 hover:bg-gray-700 text-sm">
          <span class="text-[#ECBE41]">&#128101;</span> Manage Users
        </router-link>
        <router-link v-if="canViewPlanLink" to="/subscription/plan" class="p-3 bg-gray-800 rounded flex items-center gap-2 hover:bg-gray-700 text-sm">
          <span class="text-[#ECBE41]">&#128196;</span> Subscription &amp; Plan
        </router-link>
      </div>
    </div>

    <div v-else-if="!loading" class="text-gray-400 text-sm">
      No subscription found for this company.
      <router-link to="/subscription/register" class="text-[#ECBE41] underline ml-1">Register your organization</router-link>
    </div>
  </div>
</template>
