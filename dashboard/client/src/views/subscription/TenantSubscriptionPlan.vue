<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { tenantApi, publicApi } from '../../api/subscriptionApi';
import { setTenantPermissions } from '../../config/subscriptionFeature';
import type { TenantContext, SubscriptionPlan } from '../../types/subscription';

function getCompanyId() {
  return localStorage.getItem('companyID') || '';
}

const ctx = ref<TenantContext | null>(null);
const loading = ref(false);
const error = ref('');
const upgradeReason = ref('');
const upgradeRequestedPlanId = ref('');
const upgradeSubmitted = ref(false);
const availablePlans = ref<SubscriptionPlan[]>([]);

function apiErr(e: unknown, fallback: string) {
  const ax = e as { response?: { data?: { message?: string } }; message?: string };
  return ax?.response?.data?.message || (e instanceof Error ? e.message : '') || fallback;
}

async function load() {
  const storedCompanyId = getCompanyId();
  if (!storedCompanyId) return;
  loading.value = true;
  error.value = '';
  try {
    const r = await tenantApi.getContext(storedCompanyId);
    ctx.value = r.context;
    if (r.context?.permissions) setTenantPermissions(r.context.permissions);
    if (r.resolvedCompanyId) {
      localStorage.setItem('companyID', String(r.resolvedCompanyId));
    } else if (ctx.value?.tenant?.companyId) {
      localStorage.setItem('companyID', String(ctx.value.tenant.companyId));
    }
  } catch (e: unknown) {
    error.value = apiErr(e, 'Failed to load subscription details');
  } finally {
    loading.value = false;
  }
}

async function payNow() {
  const base = window.location.origin;
  const r = await tenantApi.startCheckout(getCompanyId(), `${base}/subscription/plan?payment=success`, `${base}/subscription/plan?payment=cancel`);
  if (r.session?.url) window.location.href = r.session.url;
}

async function requestUpgrade() {
  if (!upgradeReason.value.trim()) return;
  await tenantApi.requestUpgrade({
    companyId: getCompanyId(),
    requestReason: upgradeReason.value,
    requestedPlanId: upgradeRequestedPlanId.value || undefined,
  });
  upgradeSubmitted.value = true;
  upgradeReason.value = '';
  upgradeRequestedPlanId.value = '';
}

const canPay = computed(() => ['ApprovedPendingPayment', 'PaymentPending'].includes(ctx.value?.tenant?.lifecycleStatus || ''));
const canPayAction = computed(() => canPay.value && (ctx.value?.permissions?.canStartCheckout ?? true));
const canRequestUpgradeAction = computed(() => ctx.value?.permissions?.canRequestUpgrade ?? true);
const isUpgradePayment = computed(() => Boolean(ctx.value?.upgradePaymentPending));
const plan = computed(() => (isUpgradePayment.value ? ctx.value?.currentPlan : ctx.value?.plan) || ctx.value?.plan);
const pendingPlan = computed(() => (isUpgradePayment.value ? ctx.value?.plan : null));
const sub = computed(() => ctx.value?.subscription);
const lifecycleStatus = computed(() => ctx.value?.tenant?.lifecycleStatus || '—');

const isPilotOrFSD = computed(() => ['pilot', 'full_scale'].includes(plan.value?.planCode || ''));
const consultationHours = computed(() => ctx.value?.consultationHours);
const showConsultationHours = computed(() => (consultationHours.value?.included ?? 0) > 0);
const canLogConsultation = computed(() => (ctx.value?.permissions?.canManageUsers ?? false) && showConsultationHours.value);

const consultLogHours = ref('');
const consultLogDescription = ref('');
const consultLogError = ref('');
const consultLogSuccess = ref(false);

async function logConsultationHours() {
  consultLogError.value = '';
  consultLogSuccess.value = false;
  const hours = Number(consultLogHours.value);
  if (!Number.isFinite(hours) || hours <= 0) {
    consultLogError.value = 'Enter a positive number of hours';
    return;
  }
  try {
    await tenantApi.recordConsultationHours({
      companyId: getCompanyId(),
      hours,
      description: consultLogDescription.value,
    });
    consultLogHours.value = '';
    consultLogDescription.value = '';
    consultLogSuccess.value = true;
    await load();
  } catch (e: unknown) {
    consultLogError.value = e instanceof Error ? e.message : 'Failed to record hours';
  }
}

onMounted(async () => {
  await load();
  // Load available plans for upgrade selection (exclude current plan)
  // Uses the public endpoint — no admin role required for tenants
  try {
    const r = await publicApi.getPlans();
    availablePlans.value = (r.plans || []).filter((p: SubscriptionPlan) =>
      p.planCode !== (ctx.value?.upgradePaymentPending ? ctx.value?.currentPlan?.planCode : ctx.value?.plan?.planCode)
    );
  } catch { /* non-blocking */ }
});
</script>

<template>
  <div class="p-6 max-w-3xl mx-auto text-gray-100 bg-gray-900/90 backdrop-blur-sm rounded-xl shadow-2xl">
    <h1 class="text-2xl font-bold text-[#ECBE41] mb-4">Subscription &amp; Plan</h1>

    <p v-if="error" class="text-red-400 mb-4">{{ error }}</p>
    <p v-if="loading" class="text-gray-400">Loading…</p>

    <div v-if="ctx?.tenant">

      <!-- Current plan summary -->
      <div class="bg-gray-800 rounded p-5 mb-6">
        <div class="flex justify-between items-start mb-3">
          <div>
            <p class="text-xs text-gray-400 mb-0.5">{{ isUpgradePayment ? 'Active Plan (until payment)' : 'Current Plan' }}</p>
            <h2 class="text-xl font-bold text-[#ECBE41]">{{ plan?.planDisplayName || '—' }}</h2>
            <p v-if="isUpgradePayment && pendingPlan" class="text-xs text-amber-300 mt-1">
              Upgrade pending: {{ pendingPlan.planDisplayName }} — payment required
            </p>
          </div>
          <span class="text-xs px-2 py-1 rounded-full"
            :class="lifecycleStatus === 'Active' ? 'bg-green-900/50 text-green-300 border border-green-700' : 'bg-gray-700 text-gray-400'">
            {{ lifecycleStatus }}
          </span>
        </div>
        <div class="grid grid-cols-2 gap-4 text-sm mb-4">
          <div>
            <p class="text-gray-400 text-xs">User allowance</p>
            <p class="font-medium">{{ plan?.unlimitedUsers ? 'Unlimited' : plan?.maxUsers }} users</p>
          </div>
          <div>
            <p class="text-gray-400 text-xs">Simulation allowance</p>
            <p class="font-medium">{{ plan?.unlimitedSimulations ? 'Unlimited' : plan?.maxSimulationsPerMonth }} / month</p>
          </div>
          <div>
            <p class="text-gray-400 text-xs">Payment status</p>
            <p class="font-medium">{{ sub?.paymentStatus || '—' }}</p>
          </div>
          <div>
            <p class="text-gray-400 text-xs">Subscription status</p>
            <p class="font-medium">{{ sub?.subscriptionStatus || '—' }}</p>
          </div>
          <div v-if="sub?.renewalDate">
            <p class="text-gray-400 text-xs">Renewal date</p>
            <p class="font-medium">{{ new Date(sub.renewalDate).toLocaleDateString() }}</p>
          </div>
          <div v-if="sub?.activatedAt">
            <p class="text-gray-400 text-xs">Activated</p>
            <p class="font-medium">{{ new Date(sub.activatedAt).toLocaleDateString() }}</p>
          </div>
        </div>
      </div>

      <div v-if="showConsultationHours" class="bg-gray-800 rounded p-5 mb-6">
        <h2 class="font-semibold mb-3 text-sm text-[#ECBE41]">Consultation hours</h2>
        <div class="grid grid-cols-3 gap-4 text-sm mb-3">
          <div>
            <p class="text-gray-400 text-xs">Included</p>
            <p class="font-medium">{{ consultationHours?.included }}</p>
          </div>
          <div>
            <p class="text-gray-400 text-xs">Used</p>
            <p class="font-medium">{{ consultationHours?.used }}</p>
          </div>
          <div>
            <p class="text-gray-400 text-xs">Remaining</p>
            <p class="font-medium" :class="consultationHours?.lowBalance ? 'text-amber-300' : ''">{{ consultationHours?.remaining }}</p>
          </div>
        </div>
        <p v-if="consultationHours?.lowBalance" class="text-xs text-amber-300 mb-3">You are running low on included consultation hours. Contact the platform team to schedule additional support.</p>
        <div v-if="canLogConsultation" class="border-t border-gray-700 pt-3 space-y-2">
          <p class="text-xs text-gray-400">Log completed consultation time (tenant administrator).</p>
          <div class="flex flex-wrap gap-2">
            <input v-model="consultLogHours" type="number" min="0.25" step="0.25" class="input-sm w-24" placeholder="Hours" />
            <input v-model="consultLogDescription" type="text" class="input-sm flex-1 min-w-[12rem]" placeholder="Session notes (optional)" />
            <button class="px-3 py-1.5 bg-gray-700 rounded text-sm hover:bg-gray-600" @click="logConsultationHours">Record usage</button>
          </div>
          <p v-if="consultLogError" class="text-xs text-red-400">{{ consultLogError }}</p>
          <p v-if="consultLogSuccess" class="text-xs text-green-400">Consultation hours recorded.</p>
        </div>
      </div>

      <!-- Complete payment CTA -->
      <div v-if="canPay" class="mb-6 p-4 bg-[#ECBE41]/10 border border-[#ECBE41]/40 rounded">
        <p v-if="isUpgradePayment" class="mb-2 text-sm">
          Your upgrade to <strong>{{ pendingPlan?.planDisplayName }}</strong> has been approved.
          Complete payment to activate the new plan. Your current plan (<strong>{{ plan?.planDisplayName }}</strong>) remains active until payment is confirmed.
        </p>
        <p v-else class="mb-2 text-sm">Complete payment to activate your subscription.</p>
        <button v-if="canPayAction" class="px-4 py-2 bg-[#ECBE41] text-black rounded font-medium" @click="payNow">Complete Payment (Stripe)</button>
        <p v-else-if="canPay" class="text-xs text-gray-400">Payment must be completed by a Tenant Administrator or Billing Contact.</p>
      </div>

      <!-- Included modules -->
      <div class="mb-6">
        <h2 class="font-semibold mb-3 text-sm">Included modules</h2>
        <div class="space-y-1">
          <div v-for="e in ctx.entitlements" :key="e.featureKey"
            class="flex justify-between items-center p-2 rounded text-sm"
            :class="e.enabled ? 'bg-gray-800' : 'bg-gray-900/50'"
          >
            <span :class="e.enabled ? 'text-gray-200' : 'text-gray-600'">{{ e.featureLabel }}</span>
            <span :class="e.enabled ? 'text-green-400 text-xs' : 'text-gray-600 text-xs'">{{ e.enabled ? '✓ Included' : '✗ Not in plan' }}</span>
          </div>
        </div>
      </div>

      <!-- Upgrade request -->
      <div v-if="canRequestUpgradeAction" class="p-4 bg-gray-800 rounded">
        <h2 class="font-semibold mb-2 text-sm">Request a plan upgrade</h2>
        <div v-if="isPilotOrFSD" class="mb-3 p-3 bg-blue-900/30 border border-blue-700 rounded text-xs text-blue-300">
          For Pilot and Full Scale Deployment upgrades, please contact the TAAIB Platform team directly. These plans involve custom contracts and pricing.
        </div>
        <div v-if="upgradeSubmitted" class="p-3 bg-green-900/30 border border-green-700 rounded text-sm text-green-300">
          ✓ Upgrade request submitted. A Platform Administrator will review it and get back to you.
        </div>
        <div v-if="!upgradeSubmitted" class="space-y-3">
          <!-- Plan selection -->
          <div>
            <label class="text-xs text-gray-400 block mb-1">Plan you want to upgrade to <span class="text-gray-600">(optional but recommended)</span></label>
            <select v-model="upgradeRequestedPlanId" class="input-sm w-full">
              <option value="">— Select a plan (or describe in reason below) —</option>
              <option v-for="p in availablePlans" :key="p._id" :value="p._id">
                {{ p.planDisplayName }}
                {{ p.requiresPayment ? ' (paid)' : ' (free)' }}
                {{ p.maxUsers ? ` — up to ${p.unlimitedUsers ? 'unlimited' : p.maxUsers} users` : '' }}
                {{ p.maxSimulationsPerMonth ? `, ${p.unlimitedSimulations ? 'unlimited' : p.maxSimulationsPerMonth} sims/month` : '' }}
              </option>
            </select>
          </div>
          <!-- Reason -->
          <div>
            <label class="text-xs text-gray-400 block mb-1">Reason for upgrade *</label>
            <textarea
              v-model="upgradeReason"
              class="input-sm w-full resize-none"
              rows="3"
              placeholder="Describe your needs — number of users required, simulations per month, features needed, and why you need to upgrade"
            />
          </div>
          <button
            :disabled="!upgradeReason.trim()"
            class="px-4 py-2 bg-[#ECBE41] text-black rounded text-sm font-medium hover:bg-yellow-400 disabled:opacity-50"
            @click="requestUpgrade"
          >
            Submit Upgrade Request
          </button>
        </div>
      </div>
      <p v-else class="text-xs text-gray-500">Plan upgrade requests require Tenant Administrator role.</p>
    </div>

    <div v-else-if="!loading" class="text-gray-400 text-sm">
      No subscription found.
      <router-link to="/subscription/register" class="text-[#ECBE41] underline ml-1">Register your organization</router-link>
    </div>
  </div>
</template>

<style scoped>
.input-sm { @apply px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm text-gray-100 focus:outline-none focus:border-[#ECBE41]; }
</style>
