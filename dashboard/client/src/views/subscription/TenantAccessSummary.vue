<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { tenantApi } from '../../api/subscriptionApi';
import type { TenantContext } from '../../types/subscription';

const companyId = localStorage.getItem('companyID') || '';
const ctx = ref<TenantContext | null>(null);

onMounted(async () => {
  if (!companyId) return;
  try {
    const r = await tenantApi.getContext(companyId);
    ctx.value = r.context;
  } catch { /* no subscription yet */ }
});
</script>

<template>
  <div class="p-6 max-w-2xl mx-auto text-gray-100 bg-gray-900/90 backdrop-blur-sm rounded-xl shadow-2xl">
    <h1 class="text-xl font-bold text-[#ECBE41] mb-4">Your Access Summary</h1>
    <div v-if="ctx?.tenant">
      <div class="mb-4 p-3 bg-gray-800 rounded text-sm">
        <p><strong>Plan:</strong> {{ ctx.plan?.planDisplayName || '—' }}</p>
        <p><strong>Status:</strong> {{ ctx.tenant.lifecycleStatus }}</p>
        <p><strong>Your role:</strong> {{ ctx.tenantUser?.role || '—' }}</p>
      </div>
      <h2 class="font-semibold mb-2">Module access</h2>
      <ul class="space-y-2">
        <li v-for="e in ctx.entitlements" :key="e.featureKey" class="flex justify-between items-center p-2 bg-gray-800 rounded text-sm">
          <span>{{ e.featureLabel }}</span>
          <span :class="e.enabled ? 'text-green-400' : 'text-gray-500'" class="text-xs font-medium">{{ e.enabled ? '✓ Enabled' : '✗ Not included' }}</span>
        </li>
      </ul>
      <p class="mt-6 text-sm text-gray-500">Need different access? Contact your Tenant Administrator.</p>
    </div>
    <div v-else class="text-gray-500 text-sm">
      No subscription record found.
      <router-link to="/subscription/register" class="text-[#ECBE41] underline ml-1">Register your organization</router-link>
    </div>
  </div>
</template>
