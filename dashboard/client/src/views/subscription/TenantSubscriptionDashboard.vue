<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { tenantApi } from '../../api/subscriptionApi';
import { clearSubscriptionCache } from '../../guards/subscriptionGuard';
import type { TenantContext } from '../../types/subscription';

const route = useRoute();
const companyId = localStorage.getItem('companyID') || '';
const ctx = ref<TenantContext | null>(null);
const users = ref<Array<{ userEmail: string; firstName?: string; lastName?: string; role: string; status: string }>>([]);
const loading = ref(false);
const error = ref('');
const banner = ref('');
const inviteForm = ref({ email: '', role: 'simulation_user', firstName: '', lastName: '', jobTitle: '' });
const inviting = ref(false);
const upgradeReason = ref('');
const documents = ref<Array<Record<string, unknown>>>([]);
const docUploading = ref(false);
const docType = ref('pilot_agreement');
const docName = ref('');
const docFile = ref<File | null>(null);

async function load() {
  if (!companyId) { error.value = 'No company context found.'; return; }
  loading.value = true;
  try {
    const [ctxRes, usersRes, docsRes] = await Promise.all([
      tenantApi.getContext(companyId),
      tenantApi.getUsers(companyId),
      tenantApi.listDocuments(companyId).catch(() => ({ documents: [] })),
    ]);
    ctx.value = ctxRes.context;
    users.value = usersRes.users || [];
    documents.value = docsRes.documents || [];
    clearSubscriptionCache();
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Failed to load subscription dashboard';
  } finally {
    loading.value = false;
  }
}

async function payNow() {
  const base = window.location.origin;
  const r = await tenantApi.startCheckout(companyId, `${base}/subscription/tenant?payment=success`, `${base}/subscription/tenant?payment=cancel`);
  if (r.session?.url) window.location.href = r.session.url;
}

async function invite() {
  inviting.value = true;
  try {
    const result = await tenantApi.inviteUser({ companyId, ...inviteForm.value });
    inviteForm.value = { email: '', role: 'simulation_user', firstName: '', lastName: '', jobTitle: '' };
    banner.value = result?.resent ? 'Invitation resent.' : 'Invitation sent.';
    await load();
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Invite failed';
  } finally { inviting.value = false; }
}

async function requestUpgrade() {
  await tenantApi.requestUpgrade({ companyId, requestReason: upgradeReason.value });
  upgradeReason.value = '';
  banner.value = 'Upgrade request submitted. A platform administrator will review it.';
}

function onDocFile(e: Event) {
  const input = e.target as HTMLInputElement;
  docFile.value = input.files?.[0] || null;
}

async function uploadSupportingDoc() {
  if (!docFile.value) { error.value = 'Select a file to upload'; return; }
  docUploading.value = true;
  error.value = '';
  try {
    const fd = new FormData();
    fd.append('file', docFile.value);
    fd.append('companyId', companyId);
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

const lifecycleStatus = computed(() => ctx.value?.tenant?.lifecycleStatus || '—');
const planName = computed(() => ctx.value?.plan?.planDisplayName || ctx.value?.plan?.planName || '—');
const simsUsed = computed(() => ctx.value?.usage?.simulationsCreatedThisPeriod ?? 0);
const simsLimit = computed(() => ctx.value?.plan?.unlimitedSimulations ? '∞' : (ctx.value?.usage?.maxSimulationsAllowedThisPeriod ?? ctx.value?.plan?.maxSimulationsPerMonth ?? '—'));
const usersCount = computed(() => users.value.filter((u) => u.status === 'Active').length);
const userLimit = computed(() => ctx.value?.plan?.unlimitedUsers ? '∞' : (ctx.value?.usage?.maxAllowedUsers ?? ctx.value?.plan?.maxUsers ?? '—'));
const canPay = computed(() => ['ApprovedPendingPayment', 'PaymentPending'].includes(lifecycleStatus.value));

const ROLES = [{ value: 'simulation_user', label: 'Simulation User' }, { value: 'simulation_admin', label: 'Simulation Admin' }, { value: 'dashboard_viewer', label: 'Dashboard Viewer' }, { value: 'data_upload_user', label: 'Data Upload User' }, { value: 'read_only_user', label: 'Read-Only User' }];

onMounted(() => {
  if (route.query.payment === 'success') banner.value = 'Payment confirmed! Your account is being provisioned.';
  if (route.query.payment === 'cancel') banner.value = 'Payment was cancelled. You can complete it when ready.';
  if (route.query.status) banner.value = `Access is limited while your subscription status is: ${route.query.status}`;
  load();
});
</script>

<template>
  <div class="p-6 max-w-4xl mx-auto text-gray-100">
    <h1 class="text-2xl font-bold text-[#ECBE41] mb-4">Subscription Dashboard</h1>

    <div v-if="banner" class="mb-4 p-3 bg-amber-900/30 border border-amber-600 rounded text-sm">{{ banner }}</div>
    <p v-if="error" class="text-red-400 mb-4">{{ error }}</p>
    <p v-if="loading" class="text-gray-400">Loading…</p>

    <div v-if="ctx">
      <!-- Status card -->
      <div class="grid grid-cols-2 gap-4 mb-6 sm:grid-cols-4">
        <div class="bg-gray-800 rounded p-3">
          <p class="text-xs text-gray-400">Status</p>
          <p class="font-semibold mt-1">{{ lifecycleStatus }}</p>
        </div>
        <div class="bg-gray-800 rounded p-3">
          <p class="text-xs text-gray-400">Plan</p>
          <p class="font-semibold mt-1">{{ planName }}</p>
        </div>
        <div class="bg-gray-800 rounded p-3">
          <p class="text-xs text-gray-400">Simulations this month</p>
          <p class="font-semibold mt-1">{{ simsUsed }} / {{ simsLimit }}</p>
        </div>
        <div class="bg-gray-800 rounded p-3">
          <p class="text-xs text-gray-400">Active users</p>
          <p class="font-semibold mt-1">{{ usersCount }} / {{ userLimit }}</p>
        </div>
      </div>

      <!-- Pay button -->
      <div v-if="canPay" class="mb-6 p-4 bg-[#ECBE41]/10 border border-[#ECBE41]/40 rounded">
        <p class="mb-2 text-sm">Your subscription has been approved. Complete payment to activate your account.</p>
        <button class="px-4 py-2 bg-[#ECBE41] text-black rounded font-medium" @click="payNow">Complete Payment (Stripe)</button>
      </div>

      <!-- No subscription -->
      <div v-if="!ctx.tenant" class="mb-6 text-gray-400 text-sm">
        No subscription found.
        <router-link to="/subscription/register" class="text-[#ECBE41] underline ml-1">Register your organization</router-link>
      </div>

      <!-- Entitlements -->
      <div v-if="ctx.entitlements?.length" class="mb-6">
        <h2 class="font-semibold mb-2">Enabled features</h2>
        <div class="flex flex-wrap gap-2">
          <span v-for="e in ctx.entitlements.filter(e => e.enabled)" :key="e.featureKey" class="px-2 py-0.5 bg-green-900/40 border border-green-700 rounded-full text-xs text-green-300">{{ e.featureLabel }}</span>
        </div>
      </div>

      <!-- Users -->
      <div v-if="lifecycleStatus === 'Active'" class="mb-6">
        <h2 class="font-semibold mb-3">Team members</h2>
        <ul class="text-sm space-y-1 mb-4">
          <li v-for="u in users" :key="u.userEmail" class="flex justify-between p-2 bg-gray-800 rounded">
            <span>{{ u.firstName ? `${u.firstName} ${u.lastName} (${u.userEmail})` : u.userEmail }}</span>
            <span class="text-xs text-gray-400">{{ u.role }} · {{ u.status }}</span>
          </li>
        </ul>
        <div class="p-4 bg-gray-800 rounded">
          <h3 class="text-sm font-medium mb-2">Invite a user</h3>
          <div class="grid grid-cols-2 gap-2 mb-2">
            <input v-model="inviteForm.firstName" placeholder="First name" class="input-sm" />
            <input v-model="inviteForm.lastName" placeholder="Last name" class="input-sm" />
          </div>
          <input v-model="inviteForm.email" type="email" placeholder="Email *" class="input-sm w-full mb-2" />
          <input v-model="inviteForm.jobTitle" placeholder="Job title" class="input-sm w-full mb-2" />
          <select v-model="inviteForm.role" class="input-sm w-full mb-3">
            <option v-for="r in ROLES" :key="r.value" :value="r.value">{{ r.label }}</option>
          </select>
          <button :disabled="inviting || !inviteForm.email" class="px-4 py-2 bg-[#ECBE41] text-black rounded text-sm disabled:opacity-50" @click="invite">
            {{ inviting ? 'Sending…' : 'Send Invitation' }}
          </button>
        </div>
      </div>

      <!-- Supporting documents (Pilot / FSD) -->
      <div class="mb-6 p-4 bg-gray-800 rounded">
        <h2 class="font-semibold mb-2 text-sm">Supporting documents</h2>
        <p class="text-xs text-gray-400 mb-3">Upload Pilot agreements, tax docs, or deployment paperwork for platform review.</p>
        <ul class="text-xs space-y-1 mb-3 max-h-32 overflow-y-auto">
          <li v-for="d in documents" :key="String(d._id)" class="flex justify-between gap-2 text-gray-300">
            <span>{{ d.documentName }} ({{ d.documentType }})</span>
            <span class="text-gray-500">{{ d.reviewStatus }}</span>
          </li>
          <li v-if="!documents.length" class="text-gray-600">No documents uploaded yet.</li>
        </ul>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
          <select v-model="docType" class="input-sm">
            <option value="pilot_agreement">Pilot agreement</option>
            <option value="business_verification">Business verification</option>
            <option value="tax_document">Tax document</option>
            <option value="contract">Contract</option>
            <option value="deployment_document">Deployment document</option>
            <option value="support_document">Support document</option>
            <option value="other">Other</option>
          </select>
          <input v-model="docName" placeholder="Document name (optional)" class="input-sm" />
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

      <!-- Upgrade -->
      <div class="mt-4 p-4 bg-gray-800 rounded">
        <h2 class="font-semibold mb-2 text-sm">Request plan upgrade</h2>
        <textarea v-model="upgradeReason" class="input-sm w-full mb-2 resize-none" rows="2" placeholder="Describe your needs and why you need to upgrade" />
        <button class="px-3 py-1.5 bg-gray-700 rounded text-sm hover:bg-gray-600" @click="requestUpgrade">Submit Upgrade Request</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.input-sm { @apply px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm text-gray-100 focus:outline-none focus:border-[#ECBE41]; }
</style>
