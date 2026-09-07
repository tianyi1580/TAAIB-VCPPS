<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { publicApi } from '../../api/subscriptionApi';
import type { SubscriptionPlan } from '../../types/subscription';

const props = defineProps<{
  show: boolean;
  title?: string;
  message: string;
  reason: string;
  requestedPlanId: string;
  currentPlanCode?: string | null;
  submitting?: boolean;
  submitted?: boolean;
  error?: string;
}>();

const emit = defineEmits<{
  close: [];
  submit: [];
  'update:reason': [value: string];
  'update:requestedPlanId': [value: string];
}>();

const availablePlans = ref<SubscriptionPlan[]>([]);
const plansLoading = ref(false);

async function loadPlans() {
  plansLoading.value = true;
  try {
    const r = await publicApi.getPlans() as { plans?: SubscriptionPlan[] };
    const current = String(props.currentPlanCode || '').toLowerCase();
    availablePlans.value = (r.plans || []).filter((p: SubscriptionPlan) => String(p.planCode || '').toLowerCase() !== current);
  } catch {
    availablePlans.value = [];
  } finally {
    plansLoading.value = false;
  }
}

watch(
  () => props.show,
  (show) => {
    if (show) loadPlans();
  },
);

const canSubmit = computed(() => Boolean(props.reason.trim() && props.requestedPlanId));
const selectedPlan = computed(() =>
  availablePlans.value.find((p) => p._id === props.requestedPlanId) || null
);
const isPilotOrFsd = computed(() => ['pilot', 'full_scale'].includes(selectedPlan.value?.planCode || ''));
</script>

<template>
  <div v-if="show" class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
    <div class="w-full max-w-lg bg-gray-900 border border-gray-700 rounded-xl p-6 text-gray-100">
      <h2 class="text-lg font-bold text-[#ECBE41] mb-2">{{ title || 'Upgrade required' }}</h2>
      <p class="text-sm text-gray-300 mb-4">{{ message }}</p>
      <div v-if="submitted" class="text-sm text-green-300">
        Upgrade request submitted. A Platform Administrator will review it.
      </div>
      <div v-else class="space-y-3">
        <div>
          <label class="text-xs text-gray-400 block mb-1">Plan you want to upgrade to *</label>
          <select
            class="input"
            :value="requestedPlanId"
            :disabled="plansLoading"
            @change="emit('update:requestedPlanId', ($event.target as HTMLSelectElement).value)"
          >
            <option value="">{{ plansLoading ? 'Loading plans…' : '— Select a plan —' }}</option>
            <option v-for="p in availablePlans" :key="p._id" :value="p._id">
              {{ p.planDisplayName }}
              {{ p.requiresPayment ? ' (paid)' : ' (free)' }}
              {{ p.maxUsers ? ` — up to ${p.unlimitedUsers ? 'unlimited' : p.maxUsers} users` : '' }}
              {{ p.maxSimulationsPerMonth ? `, ${p.unlimitedSimulations ? 'unlimited' : p.maxSimulationsPerMonth} sims/month` : '' }}
            </option>
          </select>
        </div>
        <div v-if="isPilotOrFsd" class="p-3 bg-blue-900/30 border border-blue-700 rounded text-xs text-blue-300">
          For Pilot and Full Scale Deployment upgrades, please contact the TAAIB Platform team directly. These plans involve custom contracts and pricing.
        </div>
        <div>
          <label class="text-xs text-gray-400 block mb-1">Reason for upgrade *</label>
          <textarea
            :value="reason"
            rows="3"
            class="input resize-none"
            @input="emit('update:reason', ($event.target as HTMLTextAreaElement).value)"
          />
        </div>
        <p v-if="error" class="text-xs text-red-400">{{ error }}</p>
        <div class="flex justify-end gap-2">
          <button type="button" class="px-3 py-1.5 bg-gray-700 rounded text-sm" @click="emit('close')">Close</button>
          <button
            type="button"
            class="px-3 py-1.5 bg-[#ECBE41] text-black rounded text-sm font-medium disabled:opacity-50"
            :disabled="submitting || !canSubmit"
            @click="emit('submit')"
          >
            {{ submitting ? 'Submitting…' : 'Submit upgrade request' }}
          </button>
        </div>
      </div>
      <button
        v-if="submitted"
        type="button"
        class="mt-4 px-3 py-1.5 bg-gray-700 rounded text-sm"
        @click="emit('close')"
      >
        Close
      </button>
    </div>
  </div>
</template>

<style scoped>
.input {
  width: 100%;
  padding: 0.5rem 0.75rem;
  background: rgb(17 24 39);
  border: 1px solid rgb(75 85 99);
  border-radius: 0.25rem;
  font-size: 0.875rem;
  color: rgb(243 244 246);
  outline: none;
}
.input:focus {
  border-color: #ecbe41;
}
</style>
