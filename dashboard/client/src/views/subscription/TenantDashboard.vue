<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { tenantApi } from '../../api/subscriptionApi';
import { clearSubscriptionCache } from '../../guards/subscriptionGuard';
import type { TenantContext } from '../../types/subscription';

const route = useRoute();
const companyId = localStorage.getItem('companyID') || '';
const ctx = ref<TenantContext | null>(null);
const loading = ref(false);
const error = ref('');
const banner = ref('');

async function load() {
  if (!companyId) { error.value = 'No company context found.'; return; }
  loading.value = true;
  try {
    const r = await tenantApi.getContext(companyId);
    ctx.value = r.context;
    clearSubscriptionCache();
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Failed to load dashboard';
  } finally {
    loading.value = false;
  }
}

async function payNow() {
  const base = window.location.origin;
  const r = await tenantApi.startCheckout(companyId, `${base}/subscription/tenant?payment=success`, `${base}/subscription/tenant?payment=cancel`);
  if (r.session?.url) window.location.href = r.session.url;
}

const lifecycleStatus = computed(() => ctx.value?.tenant?.lifecycleStatus || '—');
const planName = computed(() => ctx.value?.plan?.planDisplayName || ctx.value?.plan?.planName || '—');
const simsUsed = computed(() => ctx.value?.usage?.simulationsCreatedThisPeriod ?? 0);
const simsLimit = computed(() => ctx.value?.plan?.unlimitedSimulations ? '∞' : (ctx.value?.usage?.maxSimulationsAllowedThisPeriod ?? ctx.value?.plan?.maxSimulationsPerMonth ?? '—'));
const usersCount = computed(() => ctx.value?.usage?.activeUserCount ?? 0);
const userLimit = computed(() => ctx.value?.plan?.unlimitedUsers ? '∞' : (ctx.value?.usage?.maxAllowedUsers ?? ctx.value?.plan?.maxUsers ?? '—'));
const canPay = computed(() => ['ApprovedPendingPayment', 'PaymentPending'].includes(lifecycleStatus.value));

const statusColors: Record<string, string> = {
  Active: 'text-green-400',
  Provisioning: 'text-blue-400',
  PaymentConfirmed: 'text-blue-400',
  ApprovedPendingPayment: 'text-yellow-400',
  PaymentPending: 'text-yellow-400',
  UnderReview: 'text-amber-400',
  EmailVerificationPending: 'text-orange-400',
  Suspended: 'text-red-400',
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
        <p class="mb-2 text-sm font-medium">Your subscription has been approved. Complete payment to activate full access.</p>
        <button class="px-4 py-2 bg-[#ECBE41] text-black rounded font-medium" @click="payNow">Complete Payment (Stripe)</button>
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

      <!-- Navigation links to other tenant screens -->
      <div class="grid grid-cols-2 gap-3 mt-4">
        <router-link to="/subscription/users" class="p-3 bg-gray-800 rounded flex items-center gap-2 hover:bg-gray-700 text-sm">
          <span class="text-[#ECBE41]">&#128101;</span> Manage Users
        </router-link>
        <router-link to="/subscription/plan" class="p-3 bg-gray-800 rounded flex items-center gap-2 hover:bg-gray-700 text-sm">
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
