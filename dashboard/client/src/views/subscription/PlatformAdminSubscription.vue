<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { subscriptionApi } from '../../api/subscriptionApi';
import type { SubscriptionTenant, SubscriptionPlan, PaymentConfigurationMasked } from '../../types/subscription';

type Tab = 'tenants' | 'plans' | 'mappings' | 'access' | 'payment' | 'audit';

const activeTab = ref<Tab>('tenants');
const tabs: { id: Tab; label: string }[] = [
  { id: 'tenants', label: 'Tenants' },
  { id: 'plans', label: 'Plans' },
  { id: 'mappings', label: 'Stripe mappings' },
  { id: 'access', label: 'Access mapping' },
  { id: 'payment', label: 'Payment' },
  { id: 'audit', label: 'Audit' },
];

const tenants = ref<SubscriptionTenant[]>([]);
const plans = ref<SubscriptionPlan[]>([]);
const configurations = ref<PaymentConfigurationMasked[]>([]);
const planMappings = ref<Array<Record<string, unknown>>>([]);
const accessMappings = ref<
  Array<{
    featureKey: string;
    featureLabel: string;
    keycloakResourceName: string;
    scopes: string[];
    description?: string;
  }>
>([]);
const auditLogs = ref<Array<{ action: string; actorEmail: string; createdAt: string }>>([]);
const loading = ref(false);
const error = ref('');
const successMsg = ref('');

const selectedTenant = ref<SubscriptionTenant | null>(null);
const reviewNotes = ref('');
const selectedPlanId = ref('');
const statusFilter = ref('');

const connectForm = ref({
  label: '',
  mode: 'test',
  publishableKey: '',
  secretKey: '',
  webhookSigningSecret: '',
});

const mappingForm = ref({
  planId: '',
  configurationId: '',
  externalProductId: '',
  externalPriceId: '',
});

const accessForm = ref({
  featureKey: '',
  featureLabel: '',
  keycloakResourceName: '',
  scopesText: 'view',
  description: '',
});

const editingPlan = ref<SubscriptionPlan | null>(null);
const planEdit = ref({ maxUsers: 1, maxSimulationsPerMonth: 5, requiresPayment: false, isVisible: true });

const selectedPlan = computed(() => plans.value.find((p) => p._id === selectedPlanId.value));
const needsCheckout = computed(() => {
  const s = selectedTenant.value?.lifecycleStatus;
  return s === 'ApprovedPendingPayment' || s === 'PaymentPending';
});

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const [t, p, c, m, a, logs] = await Promise.all([
      subscriptionApi.listTenants(statusFilter.value || undefined),
      subscriptionApi.listPlans(),
      subscriptionApi.listPaymentConfigurations('stripe'),
      subscriptionApi.listPlanMappings(),
      subscriptionApi.listAccessMappings(),
      subscriptionApi.getAuditLogs(),
    ]);
    tenants.value = t.tenants || [];
    plans.value = p.plans || [];
    configurations.value = c.configurations || [];
    planMappings.value = m.mappings || [];
    accessMappings.value = a.mappings || [];
    auditLogs.value = logs.logs || [];
    if (configurations.value.length && !mappingForm.value.configurationId) {
      const active = configurations.value.find((x) => x.status === 'active');
      if (active) mappingForm.value.configurationId = active.configurationId;
    }
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Failed to load admin data';
  } finally {
    loading.value = false;
  }
}

function flash(msg: string) {
  successMsg.value = msg;
  setTimeout(() => (successMsg.value = ''), 4000);
}

async function seedPlans() {
  await subscriptionApi.seedPlans();
  await load();
  flash('Plans seeded');
}

async function reviewTenant(tenant: SubscriptionTenant, action: string) {
  await subscriptionApi.reviewTenant(tenant._id, {
    action,
    planId: selectedPlanId.value || undefined,
    notes: reviewNotes.value,
  });
  await load();
  flash(`Tenant ${action} completed`);
}

async function startCheckout(tenant: SubscriptionTenant) {
  const base = window.location.origin;
  const res = await subscriptionApi.startCheckout(
    tenant._id,
    `${base}/subscription/tenant?payment=success`,
    `${base}/subscription/tenant?payment=cancel`
  );
  if (res.session?.url) {
    window.location.href = res.session.url;
  } else {
    flash('Checkout session created');
  }
}

async function resendVerification(tenant: SubscriptionTenant) {
  const res = await subscriptionApi.resendVerification(tenant._id);
  if (res.verificationLink) {
    flash(res.emailSent ? 'Verification email sent' : `Link (SMTP off): ${res.verificationLink}`);
  }
}

async function savePlanMapping() {
  if (!mappingForm.value.planId || !mappingForm.value.configurationId) {
    error.value = 'Plan and configuration required';
    return;
  }
  await subscriptionApi.upsertPlanMapping({
    planId: mappingForm.value.planId,
    providerType: 'stripe',
    configurationId: mappingForm.value.configurationId,
    externalProductId: mappingForm.value.externalProductId,
    externalPriceId: mappingForm.value.externalPriceId,
  });
  mappingForm.value.externalProductId = '';
  mappingForm.value.externalPriceId = '';
  await load();
  flash('Plan mapping saved');
}

async function saveAccessMapping() {
  if (!accessForm.value.featureKey) {
    error.value = 'Feature key required';
    return;
  }
  await subscriptionApi.upsertAccessMapping(accessForm.value.featureKey, {
    featureLabel: accessForm.value.featureLabel,
    keycloakResourceName: accessForm.value.keycloakResourceName,
    scopes: accessForm.value.scopesText.split(',').map((s) => s.trim()).filter(Boolean),
    description: accessForm.value.description,
  });
  accessForm.value.featureKey = '';
  await load();
  flash('Access mapping saved');
}

function editAccessMapping(m: (typeof accessMappings.value)[0]) {
  accessForm.value = {
    featureKey: m.featureKey,
    featureLabel: m.featureLabel,
    keycloakResourceName: m.keycloakResourceName,
    scopesText: (m.scopes || []).join(', '),
    description: m.description || '',
  };
}

function startEditPlan(p: SubscriptionPlan) {
  editingPlan.value = p;
  planEdit.value = {
    maxUsers: p.maxUsers,
    maxSimulationsPerMonth: p.maxSimulationsPerMonth,
    requiresPayment: p.requiresPayment,
    isVisible: p.isVisible ?? true,
  };
}

async function savePlanEdit() {
  if (!editingPlan.value) return;
  await subscriptionApi.updatePlan(editingPlan.value._id, planEdit.value);
  editingPlan.value = null;
  await load();
  flash('Plan updated');
}

async function connectStripe() {
  await subscriptionApi.connectPaymentProvider({
    providerType: 'stripe',
    label: connectForm.value.label,
    mode: connectForm.value.mode,
    publishableKey: connectForm.value.publishableKey,
    credentials: {
      secretKey: connectForm.value.secretKey,
      webhookSigningSecret: connectForm.value.webhookSigningSecret,
    },
    activate: true,
  });
  connectForm.value.secretKey = '';
  connectForm.value.webhookSigningSecret = '';
  await load();
  flash('Stripe connected');
}

async function activateConfig(id: string) {
  await subscriptionApi.activatePaymentConfig(id);
  await load();
}

async function disconnectConfig(id: string) {
  await subscriptionApi.disconnectPaymentConfig(id);
  await load();
}

function mappingPlanLabel(m: Record<string, unknown>) {
  const plan = m.planId as { planName?: string } | string | undefined;
  if (plan && typeof plan === 'object' && plan.planName) return plan.planName;
  return String(m.planId ?? '—');
}

onMounted(load);
</script>

<template>
  <div class="p-6 max-w-6xl mx-auto text-gray-100">
    <h1 class="text-2xl font-bold text-[#ECBE41] mb-4">Platform Admin — Subscription</h1>

    <div class="flex flex-wrap gap-2 mb-6 border-b border-gray-700 pb-3">
      <button
        v-for="t in tabs"
        :key="t.id"
        class="px-3 py-1 rounded text-sm"
        :class="activeTab === t.id ? 'bg-[#ECBE41] text-black' : 'bg-gray-800 text-gray-300'"
        @click="activeTab = t.id"
      >
        {{ t.label }}
      </button>
    </div>

    <p v-if="error" class="text-red-400 mb-3">{{ error }}</p>
    <p v-if="successMsg" class="text-green-400 mb-3">{{ successMsg }}</p>
    <p v-if="loading" class="text-gray-400 mb-3">Loading…</p>

    <!-- Tenants -->
    <section v-show="activeTab === 'tenants'">
      <div class="flex flex-wrap gap-2 justify-between items-center mb-3">
        <h2 class="text-lg font-semibold">Tenant review queue</h2>
        <div class="flex gap-2">
          <select v-model="statusFilter" class="p-1 bg-gray-800 rounded text-sm" @change="load">
            <option value="">All statuses</option>
            <option value="EmailVerificationPending">Email pending</option>
            <option value="UnderReview">Under review</option>
            <option value="ApprovedPendingPayment">Approved (payment)</option>
            <option value="PaymentPending">Payment pending</option>
            <option value="Active">Active</option>
            <option value="Rejected">Rejected</option>
          </select>
          <button class="px-3 py-1 bg-gray-700 rounded text-sm" @click="seedPlans">Seed plans</button>
        </div>
      </div>
      <div class="overflow-x-auto border border-gray-700 rounded mb-6">
        <table class="w-full text-sm">
          <thead class="bg-gray-800">
            <tr>
              <th class="p-2 text-left">Company</th>
              <th class="p-2 text-left">Email</th>
              <th class="p-2 text-left">Status</th>
              <th class="p-2 text-left">Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="t in tenants" :key="t._id" class="border-t border-gray-700">
              <td class="p-2">{{ t.companyName }}</td>
              <td class="p-2">{{ t.primaryContactEmail }}</td>
              <td class="p-2">{{ t.lifecycleStatus }}</td>
              <td class="p-2">
                <button class="text-[#ECBE41]" @click="selectedTenant = t">Review</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <section v-if="selectedTenant" class="p-4 border border-[#ECBE41] rounded">
        <h3 class="font-semibold mb-2">Review: {{ selectedTenant.companyName }}</h3>
        <p class="text-xs text-gray-400 mb-2">Status: {{ selectedTenant.lifecycleStatus }}</p>
        <select v-model="selectedPlanId" class="w-full mb-2 p-2 bg-gray-800 rounded text-sm">
          <option value="">Select plan</option>
          <option v-for="p in plans" :key="p._id" :value="p._id">
            {{ p.planName }}{{ p.requiresPayment ? ' (paid)' : '' }}
          </option>
        </select>
        <textarea v-model="reviewNotes" class="w-full mb-3 p-2 bg-gray-800 rounded text-sm" rows="2" placeholder="Notes for approve / reject / request info" />
        <div class="flex flex-wrap gap-2">
          <button class="px-3 py-1 bg-green-700 rounded text-sm" @click="reviewTenant(selectedTenant, 'approve')">Approve</button>
          <button class="px-3 py-1 bg-amber-700 rounded text-sm" @click="reviewTenant(selectedTenant, 'request_info')">Request more info</button>
          <button class="px-3 py-1 bg-red-800 rounded text-sm" @click="reviewTenant(selectedTenant, 'reject')">Reject</button>
          <button
            v-if="selectedTenant.lifecycleStatus === 'EmailVerificationPending'"
            class="px-3 py-1 bg-gray-600 rounded text-sm"
            @click="resendVerification(selectedTenant)"
          >
            Resend verification email
          </button>
          <button
            v-if="needsCheckout && selectedPlan?.requiresPayment"
            class="px-3 py-1 bg-[#ECBE41] text-black rounded text-sm"
            @click="startCheckout(selectedTenant)"
          >
            Start Stripe checkout
          </button>
        </div>
      </section>
    </section>

    <!-- Plans -->
    <section v-show="activeTab === 'plans'">
      <h2 class="text-lg font-semibold mb-3">Plan management</h2>
      <table class="w-full text-sm border border-gray-700 rounded mb-4">
        <thead class="bg-gray-800">
          <tr>
            <th class="p-2 text-left">Plan</th>
            <th class="p-2 text-left">Users</th>
            <th class="p-2 text-left">Sims/mo</th>
            <th class="p-2 text-left">Payment</th>
            <th class="p-2"></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in plans" :key="p._id" class="border-t border-gray-700">
            <td class="p-2">{{ p.planName }} ({{ p.planCode }})</td>
            <td class="p-2">{{ p.maxUsers }}</td>
            <td class="p-2">{{ p.maxSimulationsPerMonth }}</td>
            <td class="p-2">{{ p.requiresPayment ? 'Yes' : 'No' }}</td>
            <td class="p-2">
              <button class="text-[#ECBE41] text-xs" @click="startEditPlan(p)">Edit</button>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="editingPlan" class="p-4 bg-gray-800 rounded max-w-md">
        <h3 class="font-medium mb-2">Edit {{ editingPlan.planName }}</h3>
        <label class="block text-xs mb-1">Max users</label>
        <input v-model.number="planEdit.maxUsers" type="number" class="w-full mb-2 p-2 bg-gray-900 rounded" />
        <label class="block text-xs mb-1">Max simulations / month</label>
        <input v-model.number="planEdit.maxSimulationsPerMonth" type="number" class="w-full mb-2 p-2 bg-gray-900 rounded" />
        <label class="flex items-center gap-2 text-sm mb-2">
          <input v-model="planEdit.requiresPayment" type="checkbox" /> Requires payment
        </label>
        <label class="flex items-center gap-2 text-sm mb-3">
          <input v-model="planEdit.isVisible" type="checkbox" /> Visible in registration
        </label>
        <button class="px-3 py-1 bg-[#ECBE41] text-black rounded text-sm mr-2" @click="savePlanEdit">Save</button>
        <button class="px-3 py-1 bg-gray-600 rounded text-sm" @click="editingPlan = null">Cancel</button>
      </div>
    </section>

    <!-- Stripe plan mappings -->
    <section v-show="activeTab === 'mappings'">
      <h2 class="text-lg font-semibold mb-3">Plan → Stripe price mapping</h2>
      <div class="grid gap-2 max-w-lg mb-4 p-4 bg-gray-800 rounded">
        <select v-model="mappingForm.planId" class="p-2 bg-gray-900 rounded">
          <option value="">Select plan</option>
          <option v-for="p in plans" :key="p._id" :value="p._id">{{ p.planName }}</option>
        </select>
        <select v-model="mappingForm.configurationId" class="p-2 bg-gray-900 rounded">
          <option value="">Stripe configuration</option>
          <option v-for="c in configurations" :key="c.configurationId" :value="c.configurationId">
            {{ c.label }} ({{ c.mode }})
          </option>
        </select>
        <input v-model="mappingForm.externalProductId" placeholder="Stripe product ID" class="p-2 bg-gray-900 rounded" />
        <input v-model="mappingForm.externalPriceId" placeholder="Stripe price ID" class="p-2 bg-gray-900 rounded" />
        <button class="px-4 py-2 bg-[#ECBE41] text-black rounded w-fit" @click="savePlanMapping">Save mapping</button>
      </div>
      <ul class="text-sm space-y-2">
        <li v-for="(m, i) in planMappings" :key="i" class="p-2 bg-gray-800 rounded">
          Plan {{ mappingPlanLabel(m) }} →
          {{ m.externalPriceId }} (config: {{ m.configurationId }})
        </li>
        <li v-if="!planMappings.length" class="text-gray-500">No mappings yet.</li>
      </ul>
    </section>

    <!-- Access mapping -->
    <section v-show="activeTab === 'access'">
      <h2 class="text-lg font-semibold mb-3">Feature → Keycloak mapping</h2>
      <div class="grid gap-2 max-w-lg mb-4 p-4 bg-gray-800 rounded">
        <input v-model="accessForm.featureKey" placeholder="Feature key (e.g. create_simulation)" class="p-2 bg-gray-900 rounded" />
        <input v-model="accessForm.featureLabel" placeholder="Display label" class="p-2 bg-gray-900 rounded" />
        <input v-model="accessForm.keycloakResourceName" placeholder="Keycloak resource name" class="p-2 bg-gray-900 rounded" />
        <input v-model="accessForm.scopesText" placeholder="Scopes (comma-separated)" class="p-2 bg-gray-900 rounded" />
        <input v-model="accessForm.description" placeholder="Description" class="p-2 bg-gray-900 rounded" />
        <button class="px-4 py-2 bg-[#ECBE41] text-black rounded w-fit" @click="saveAccessMapping">Save mapping</button>
      </div>
      <table class="w-full text-sm border border-gray-700 rounded">
        <thead class="bg-gray-800">
          <tr>
            <th class="p-2 text-left">Feature</th>
            <th class="p-2 text-left">KC resource</th>
            <th class="p-2 text-left">Scopes</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in accessMappings" :key="m.featureKey" class="border-t border-gray-700">
            <td class="p-2">{{ m.featureLabel }} ({{ m.featureKey }})</td>
            <td class="p-2">{{ m.keycloakResourceName }}</td>
            <td class="p-2">{{ (m.scopes || []).join(', ') }}</td>
            <td class="p-2">
              <button class="text-[#ECBE41] text-xs" @click="editAccessMapping(m)">Edit</button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <!-- Payment -->
    <section v-show="activeTab === 'payment'">
      <h2 class="text-lg font-semibold mb-3">Payment providers</h2>
      <p class="text-sm text-gray-400 mb-3">Extensible: add providers on the server without changing tenant lifecycle.</p>
      <div class="grid gap-2 mb-4 max-w-lg">
        <input v-model="connectForm.label" placeholder="Label" class="p-2 bg-gray-800 rounded" />
        <select v-model="connectForm.mode" class="p-2 bg-gray-800 rounded">
          <option value="test">test</option>
          <option value="live">live</option>
        </select>
        <input v-model="connectForm.publishableKey" placeholder="Publishable key" class="p-2 bg-gray-800 rounded" />
        <input v-model="connectForm.secretKey" type="password" placeholder="Secret key" class="p-2 bg-gray-800 rounded" />
        <input v-model="connectForm.webhookSigningSecret" type="password" placeholder="Webhook secret" class="p-2 bg-gray-800 rounded" />
        <button class="px-4 py-2 bg-[#ECBE41] text-black rounded w-fit" @click="connectStripe">Connect Stripe</button>
      </div>
      <ul class="space-y-2">
        <li v-for="c in configurations" :key="c.configurationId" class="flex justify-between p-3 bg-gray-800 rounded text-sm">
          <span>{{ c.label }} ({{ c.mode }}) — {{ c.status }}</span>
          <span>
            <button v-if="c.status !== 'active'" class="mr-2 text-[#ECBE41]" @click="activateConfig(c.configurationId)">Activate</button>
            <button class="text-red-400" @click="disconnectConfig(c.configurationId)">Disconnect</button>
          </span>
        </li>
      </ul>
    </section>

    <!-- Audit -->
    <section v-show="activeTab === 'audit'">
      <h2 class="text-lg font-semibold mb-3">Audit log</h2>
      <ul class="text-sm space-y-1 max-h-96 overflow-y-auto">
        <li v-for="(log, i) in auditLogs" :key="i" class="text-gray-400 border-b border-gray-800 py-1">
          {{ log.createdAt }} — {{ log.actorEmail }} — {{ log.action }}
        </li>
      </ul>
    </section>
  </div>
</template>
