<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { subscriptionApi } from '../../api/subscriptionApi';

const companyId = localStorage.getItem('companyID') || '';
const entitlements = ref<Array<{ featureKey: string; featureLabel: string; enabled: boolean }>>([]);
const planName = ref('');
const lifecycleStatus = ref('');

onMounted(async () => {
  if (!companyId) return;
  try {
    const { context } = await subscriptionApi.getContext(companyId);
    planName.value = context?.plan?.planName || '—';
    lifecycleStatus.value = context?.tenant?.lifecycleStatus || '—';
    entitlements.value = (context?.entitlements || []).map((e: { featureKey: string; featureLabel: string; enabled: boolean }) => ({
      featureKey: e.featureKey,
      featureLabel: e.featureLabel,
      enabled: e.enabled,
    }));
  } catch {
    /* legacy tenants may have no subscription record */
  }
});
</script>

<template>
  <div class="p-6 max-w-3xl mx-auto text-gray-100">
    <h1 class="text-xl font-bold text-[#ECBE41] mb-4">Your access</h1>
    <p class="text-sm mb-4">Plan: {{ planName }} · Tenant status: {{ lifecycleStatus }}</p>
    <ul class="space-y-2 text-sm">
      <li v-for="e in entitlements" :key="e.featureKey" class="flex justify-between p-2 bg-gray-800 rounded">
        <span>{{ e.featureLabel }}</span>
        <span :class="e.enabled ? 'text-green-400' : 'text-gray-500'">{{ e.enabled ? 'Enabled' : 'Disabled' }}</span>
      </li>
    </ul>
    <p v-if="!entitlements.length" class="text-gray-500 text-sm">No subscription entitlements configured yet.</p>
  </div>
</template>
