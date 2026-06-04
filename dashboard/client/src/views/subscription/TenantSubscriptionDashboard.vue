<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { subscriptionApi } from '../../api/subscriptionApi';
import { clearSubscriptionGuardCache } from '../../guards/subscriptionGuard';

const route = useRoute();
const companyId = localStorage.getItem('companyID') || '';
const context = ref<{
  tenant?: { _id?: string; lifecycleStatus?: string };
  plan?: { planName?: string; maxSimulationsPerMonth?: number; requiresPayment?: boolean };
  usage?: { simulationsCreated?: number };
} | null>(null);
const users = ref<Array<{ userEmail: string; role: string; status: string }>>([]);
const inviteEmail = ref('');
const loading = ref(false);
const error = ref('');
const banner = ref('');

const lifecycleStatus = computed(() => context.value?.tenant?.lifecycleStatus || '—');
const planName = computed(() => context.value?.plan?.planName || '—');
const simulationsUsed = computed(() => context.value?.usage?.simulationsCreated ?? 0);
const simulationsLimit = computed(() => context.value?.plan?.maxSimulationsPerMonth ?? '—');
const canPay = computed(() => {
  const s = lifecycleStatus.value;
  return (s === 'ApprovedPendingPayment' || s === 'PaymentPending') && context.value?.plan?.requiresPayment;
});

async function load() {
  if (!companyId) {
    error.value = 'No company context';
    return;
  }
  loading.value = true;
  try {
    const [dash, u] = await Promise.all([
      subscriptionApi.getTenantDashboard(companyId),
      subscriptionApi.listTenantUsers(companyId),
    ]);
    context.value = dash.context;
    users.value = u.users || [];
    clearSubscriptionGuardCache();
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Failed to load tenant dashboard';
  } finally {
    loading.value = false;
  }
}

async function invite() {
  await subscriptionApi.inviteUser({ companyId, email: inviteEmail.value, role: 'tenant_user' });
  inviteEmail.value = '';
  await load();
}

async function payNow() {
  const base = window.location.origin;
  const res = await subscriptionApi.startTenantCheckout(
    companyId,
    `${base}/subscription/tenant?payment=success`,
    `${base}/subscription/tenant?payment=cancel`
  );
  if (res.session?.url) window.location.href = res.session.url;
}

onMounted(() => {
  if (route.query.payment === 'success') banner.value = 'Payment received — provisioning may take a moment.';
  if (route.query.payment === 'cancel') banner.value = 'Payment was cancelled. You can try again when ready.';
  if (route.query.pending) {
    banner.value = `Platform access is limited until your subscription is active (current status: ${route.query.pending}).`;
  }
  load();
});
</script>

<template>
  <div class="p-6 max-w-4xl mx-auto text-gray-100">
    <h1 class="text-2xl font-bold text-[#ECBE41] mb-6">Tenant subscription</h1>
    <p v-if="banner" class="mb-4 p-3 bg-amber-900/40 border border-amber-600 rounded text-sm">{{ banner }}</p>
    <p v-if="error" class="text-red-400 mb-4">{{ error }}</p>
    <p v-if="loading" class="text-gray-400">Loading…</p>

    <div v-if="context" class="mb-8 p-4 bg-gray-800 rounded">
      <p><strong>Status:</strong> {{ lifecycleStatus }}</p>
      <p><strong>Plan:</strong> {{ planName }}</p>
      <p>
        <strong>Simulations this month:</strong>
        {{ simulationsUsed }} / {{ simulationsLimit }}
      </p>
      <button
        v-if="canPay"
        class="mt-3 px-4 py-2 bg-[#ECBE41] text-black rounded text-sm"
        @click="payNow"
      >
        Complete payment (Stripe)
      </button>
    </div>

    <p v-if="!context && !loading" class="text-gray-400 text-sm mb-4">
      No subscription record for this company yet.
      <router-link to="/subscription/register" class="text-[#ECBE41]">Register your organization</router-link>
    </p>

    <section v-if="context" class="mb-6">
      <h2 class="text-lg font-semibold mb-2">Users</h2>
      <ul class="text-sm space-y-1 mb-4">
        <li v-for="u in users" :key="u.userEmail">{{ u.userEmail }} — {{ u.role }} ({{ u.status }})</li>
      </ul>
      <div class="flex gap-2">
        <input v-model="inviteEmail" type="email" placeholder="Invite email" class="flex-1 p-2 bg-gray-800 rounded" />
        <button class="px-4 py-2 bg-[#ECBE41] text-black rounded" @click="invite">Invite</button>
      </div>
    </section>
  </div>
</template>
