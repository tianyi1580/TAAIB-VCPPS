<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { publicApi, tenantApi } from '../../api/subscriptionApi';
import {
  buildPreprocessingPortalUrl,
  buildVcppsRuntimeDashboardUrl,
} from '../../utils/preprocessingPortal';
import UpgradeRequiredModal from './UpgradeRequiredModal.vue';
import type {
  IndustryExplorerModule,
  IndustryExplorerOption,
  IndustryExplorerPayload,
  IndustryExplorerTemplate,
} from '../../types/subscription';
import { setSharedExplorerPayload } from '../../utils/industryExplorerNav';

const FALLBACK_PROVISIONED =
  'Complete starter Simulation/vCPPS with plant hierarchy, equipment, scenario data, KPIs, rules, sample telemetry, descriptive AI and RAG context.';
const FALLBACK_CAN_DO =
  'Explore modules, run the baseline, ask Intelligence Layer questions, execute approved what-if scenarios and view Operational Reality summaries.';
const FALLBACK_LOCKED =
  'No extra simulations and no copy/customize until a higher-tier subscription.';

const router = useRouter();
const route = useRoute();
const keycloak = inject('$keycloak') as any;
const companyId = ref(localStorage.getItem('companyID') || '');
const loading = ref(false);
const saving = ref(false);
const startingRuntime = ref(false);
const error = ref('');
const explorer = ref<IndustryExplorerPayload | null>(null);
const catalogTemplates = ref<IndustryExplorerTemplate[]>([]);
const areaOptions = ref<IndustryExplorerOption[]>([]);
const roleOptions = ref<IndustryExplorerOption[]>([]);
const selectForm = ref({ templateId: '', areaOfInterest: '', role: '' });
const tenantName = ref(localStorage.getItem('companyName') || '');

const showUpgradeModal = ref(false);
const upgradeMessage = ref('');
const upgradeReason = ref('');
const upgradeRequestedPlanId = ref('');
const upgradeSubmitting = ref(false);
const upgradeSubmitted = ref(false);
const upgradeError = ref('');
const copyNotice = ref('');
const openSimWhenReady = ref(false);
const skipSelectWatch = ref(true);
let selectDebounce: ReturnType<typeof setTimeout> | null = null;

function getCompanyId() {
  return localStorage.getItem('companyID') || companyId.value;
}

function sanitizeHtml(value?: string | null) {
  if (!value) return '';
  return String(value)
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+=/gi, ' ')
    .replace(/javascript:/gi, '');
}

function youtubeEmbed(url?: string | null) {
  if (!url) return '';
  const match = String(url).match(/^.*(youtu\.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/);
  return match && match[2]?.length === 11 ? `https://www.youtube.com/embed/${match[2]}` : '';
}

const provisioningStatus = computed(() => explorer.value?.provisioning?.status || 'not_selected');
const trialExpired = computed(() => explorer.value?.trial?.expired === true);
const template = computed(() => explorer.value?.template || null);
const modules = computed(() => explorer.value?.modules || []);
const provisionedHtml = computed(() => sanitizeHtml(template.value?.provisionedHtml));
const canDoHtml = computed(() => sanitizeHtml(template.value?.canDoHtml));
const lockedHtml = computed(() => sanitizeHtml(template.value?.lockedHtml));
const embedUrl = computed(() => youtubeEmbed(template.value?.videoUrl));
const remainingLabel = computed(() => {
  if (trialExpired.value) return 'Expired';
  return explorer.value?.trial?.remainingLabel || 'Ready to activate';
});

const selectedCatalog = computed(() =>
  catalogTemplates.value.find((t) => t.templateId === selectForm.value.templateId) || null
);

function moduleEnabled(mod: IndustryExplorerModule) {
  if (!Boolean(mod?.enabled) || trialExpired.value) return false;
  if (
    (
      mod.key === 'simulation_front_end'
      || mod.key === 'smart_manufacturing'
      || mod.key === 'intelligence_layer'
    )
    && provisioningStatus.value !== 'ready'
  ) {
    return false;
  }
  return true;
}

function applyExplorer(payload?: IndustryExplorerPayload | null) {
  if (!payload) return;
  explorer.value = payload;
  setSharedExplorerPayload(payload);
}

function scrollToGuide() {
  window.document.getElementById('start-here-guide')?.scrollIntoView({ behavior: 'smooth' });
}

function openModule(mod: IndustryExplorerModule) {
  if (mod.key === 'start_here') {
    scrollToGuide();
    return;
  }
  if (!moduleEnabled(mod)) return;
  if (mod.kind === 'external') {
    window.open(mod.href, '_blank', 'noopener');
    return;
  }
  let query = { ...(mod.query || {}) };
  if (mod.key === 'simulation_front_end' && provisioningStatus.value === 'ready') {
    const smid = explorer.value?.provisioning?.starterSimulationSMID;
    if (smid) query = { smid };
  }
  router.push({ path: mod.href, query });
}

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let pollStartedAt = 0;

function stopProvisionPoll() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function shouldPollProvisioning() {
  return explorer.value?.provisioning?.status === 'provisioning';
}

function openStarterSimulationIfReady() {
  const smid = explorer.value?.provisioning?.starterSimulationSMID;
  if (provisioningStatus.value !== 'ready' || !smid) return false;
  router.push({ path: '/create-simulation', query: { smid } });
  return true;
}

async function pollExplorerOnce() {
  await loadExplorer({ silent: true });
  if (explorer.value?.provisioning?.status === 'ready') {
    stopProvisionPoll();
    if (openSimWhenReady.value) openStarterSimulationIfReady();
    return;
  }
  if (!shouldPollProvisioning()) {
    stopProvisionPoll();
    return;
  }
  const elapsed = Date.now() - pollStartedAt;
  if (elapsed > 10 * 60 * 1000) {
    stopProvisionPoll();
    return;
  }
  const delay = elapsed > 2 * 60 * 1000 ? 10000 : 3000;
  pollTimer = setTimeout(() => {
    void pollExplorerOnce();
  }, delay);
}

function startProvisionPoll() {
  stopProvisionPoll();
  if (!shouldPollProvisioning()) return;
  pollStartedAt = Date.now();
  pollTimer = setTimeout(() => {
    void pollExplorerOnce();
  }, 3000);
}

function simulationModule() {
  return modules.value.find((m) => m.key === 'simulation_front_end');
}

function intelligenceModule() {
  return modules.value.find((m) => m.key === 'intelligence_layer');
}

function smartMfgModule() {
  return modules.value.find((m) => m.key === 'smart_manufacturing');
}

function canRunBaseline() {
  if (provisioningStatus.value !== 'ready') return false;
  const sm = smartMfgModule();
  const sim = simulationModule();
  return Boolean((sm && moduleEnabled(sm)) || (sim && moduleEnabled(sim)));
}

async function runBaselineVcpps() {
  if (!canRunBaseline() || startingRuntime.value) return;
  startingRuntime.value = true;
  error.value = '';
  try {
    const res = await tenantApi.startIndustryStarterRuntime({ companyId: getCompanyId() });
    applyExplorer(res.explorer || explorer.value);
    const runtime = (res.runtime || {}) as {
      vcppsId?: string | null;
      simulationSMID?: string | null;
      userId?: string | null;
      companyId?: string | null;
      processAreaSMID?: string | null;
    };
    try {
      await keycloak?.updateToken?.(30);
    } catch (e) {
      console.warn('[IndustryExplorer] token refresh before vCPPS run failed', e);
    }
    const userId = runtime.userId || keycloak?.tokenParsed?.sub || '';
    const smid = runtime.simulationSMID || explorer.value?.provisioning?.starterSimulationSMID || '';
    const company = String(runtime.companyId || getCompanyId() || '');
    if (userId && smid && company) {
      const liveUrl = runtime.vcppsId
        ? buildVcppsRuntimeDashboardUrl({
            userId,
            simulationSMID: smid,
            companyID: company,
            vcppsId: String(runtime.vcppsId),
            processAreaSMID: runtime.processAreaSMID,
            accessToken: keycloak?.token,
          })
        : buildPreprocessingPortalUrl({
            userId,
            simulationSMID: smid,
            companyID: company,
            accessToken: keycloak?.token,
          });
      window.open(liveUrl, '_blank', 'noopener');
    }
    const sm = smartMfgModule();
    if (sm && moduleEnabled(sm)) {
      router.push({ path: sm.href });
    }
  } catch (e: unknown) {
    const axiosErr = e as { response?: { data?: { message?: string } }; message?: string };
    error.value = axiosErr.response?.data?.message || axiosErr.message || 'Could not start baseline vCPPS';
  } finally {
    startingRuntime.value = false;
  }
}

async function loadExplorer(opts?: { silent?: boolean }) {
  const cid = getCompanyId();
  if (!cid) {
    error.value = 'No company context found.';
    return;
  }
  if (!opts?.silent) loading.value = true;
  error.value = '';
  try {
    const res = await tenantApi.getIndustryExplorer(cid);
    applyExplorer(res.explorer || res);
    areaOptions.value = explorer.value?.areaOfInterestOptions || areaOptions.value;
    roleOptions.value = explorer.value?.roleOptions || roleOptions.value;
    skipSelectWatch.value = true;
    selectForm.value.templateId = explorer.value?.selection?.templateId || '';
    selectForm.value.areaOfInterest = explorer.value?.selection?.areaOfInterest || '';
    selectForm.value.role = explorer.value?.selection?.role || '';
    try {
      const ctx = await tenantApi.getContext(cid);
      tenantName.value = ctx.context?.tenant?.displayName || tenantName.value;
      if (ctx.resolvedCompanyId) {
        localStorage.setItem('companyID', String(ctx.resolvedCompanyId));
        companyId.value = String(ctx.resolvedCompanyId);
      }
    } catch { /* explorer payload is enough */ }
  } catch (e: unknown) {
    const axiosErr = e as { response?: { data?: { message?: string } }; message?: string };
    error.value = axiosErr.response?.data?.message || axiosErr.message || 'Failed to load Industry Explorer';
  } finally {
    loading.value = false;
    await nextTick();
    skipSelectWatch.value = false;
  }
}

async function loadCatalog() {
  try {
    const catalog = await publicApi.getIndustryTemplates();
    catalogTemplates.value = catalog.templates || [];
    if (!areaOptions.value.length) areaOptions.value = catalog.areaOfInterestOptions || [];
    if (!roleOptions.value.length) roleOptions.value = catalog.roleOptions || [];
  } catch {
    catalogTemplates.value = [];
  }
}

async function selectStarter() {
  if (!selectForm.value.templateId) {
    error.value = 'Select an industry starter to continue.';
    return;
  }
  saving.value = true;
  error.value = '';
  try {
    const res = await tenantApi.selectIndustryTemplate({
      companyId: getCompanyId(),
      templateId: selectForm.value.templateId,
      areaOfInterest: selectForm.value.areaOfInterest,
      role: selectForm.value.role,
    });
    applyExplorer(res.explorer || explorer.value);
  } catch (e: unknown) {
    const axiosErr = e as { response?: { data?: { message?: string } }; message?: string };
    error.value = axiosErr.response?.data?.message || axiosErr.message || 'Could not save starter selection';
  } finally {
    saving.value = false;
  }
}

async function retryProvision() {
  openSimWhenReady.value = true;
  saving.value = true;
  error.value = '';
  try {
    const res = await tenantApi.provisionIndustryStarter({ companyId: getCompanyId() });
    applyExplorer(res.explorer || explorer.value);
    if (provisioningStatus.value === 'ready' && openStarterSimulationIfReady()) return;
    startProvisionPoll();
  } catch (e: unknown) {
    const axiosErr = e as { response?: { data?: { message?: string } }; message?: string };
    error.value = axiosErr.response?.data?.message || axiosErr.message || 'Provisioning retry failed';
  } finally {
    saving.value = false;
  }
}

async function copyCustomize() {
  copyNotice.value = '';
  upgradeError.value = '';
  try {
    await tenantApi.copyCustomizeIndustryStarter({ companyId: getCompanyId() });
    copyNotice.value = 'Copy/customize is available on your current plan.';
  } catch (e: unknown) {
    const axiosErr = e as { response?: { status?: number; data?: { reason?: string; message?: string } } };
    const data = axiosErr.response?.data;
    if (axiosErr.response?.status === 403 && data?.reason === 'upgrade_required') {
      upgradeMessage.value = data?.message || explorer.value?.copy?.message || FALLBACK_LOCKED;
      upgradeReason.value = 'Copy / customize the provisioned industry starter vCPPS.';
      upgradeRequestedPlanId.value = '';
      upgradeSubmitted.value = false;
      showUpgradeModal.value = true;
      return;
    }
    error.value = data?.message || 'Copy/customize is not available.';
  }
}

async function submitUpgrade() {
  if (!upgradeRequestedPlanId.value) {
    upgradeError.value = 'Please select the plan you want to upgrade to.';
    return;
  }
  if (!upgradeReason.value.trim()) {
    upgradeError.value = 'Please describe why you need to upgrade.';
    return;
  }
  upgradeSubmitting.value = true;
  upgradeError.value = '';
  try {
    await tenantApi.requestUpgrade({
      companyId: getCompanyId(),
      requestReason: upgradeReason.value,
      requestedPlanId: upgradeRequestedPlanId.value,
    });
    upgradeSubmitted.value = true;
  } catch (e: unknown) {
    const axiosErr = e as { response?: { data?: { message?: string } }; message?: string };
    upgradeError.value = axiosErr.response?.data?.message || axiosErr.message || 'Upgrade request failed';
  } finally {
    upgradeSubmitting.value = false;
  }
}

function openUpgradeFromQuery() {
  window.document.getElementById('copy-customize')?.scrollIntoView({ behavior: 'smooth' });
  if (explorer.value?.copy?.canCopyCustomize) return;
  upgradeMessage.value = explorer.value?.copy?.message || FALLBACK_LOCKED;
  upgradeReason.value = 'Copy / customize the provisioned industry starter vCPPS.';
  upgradeRequestedPlanId.value = '';
  upgradeSubmitted.value = false;
  upgradeError.value = '';
  showUpgradeModal.value = true;
}

function applySectionQuery(section: string) {
  if (section === 'trial') {
    window.document.getElementById('trial-status')?.scrollIntoView({ behavior: 'smooth' });
    return;
  }
  if (section === 'upgrade') {
    openUpgradeFromQuery();
  }
}

onMounted(async () => {
  await Promise.all([loadExplorer(), loadCatalog()]);
  applySectionQuery(String(route.query.section || ''));
  startProvisionPoll();
});

onUnmounted(() => {
  stopProvisionPoll();
  if (selectDebounce) clearTimeout(selectDebounce);
});

watch(
  () => route.query.section,
  (section) => applySectionQuery(String(section || '')),
);

watch(
  selectForm,
  () => {
    if (skipSelectWatch.value || !selectForm.value.templateId) return;
    if (provisioningStatus.value !== 'not_selected' && provisioningStatus.value !== 'selected') return;
    if (selectDebounce) clearTimeout(selectDebounce);
    selectDebounce = setTimeout(() => {
      void selectStarter();
    }, 400);
  },
  { deep: true },
);
</script>

<template>
  <div class="p-4 md:p-6 max-w-6xl mx-auto text-gray-100">
      <div class="flex-1 bg-gray-900/90 rounded-xl shadow-2xl overflow-hidden">
        <div id="trial-status" class="p-6 md:p-8 border-b border-gray-800">
          <p class="text-xs uppercase tracking-wide text-teal-300 mb-2">Tier 1 Industry Explorer</p>
          <h1 class="text-2xl md:text-3xl font-bold text-[#ECBE41] mb-2">
            {{ template?.displayName || 'Choose your industry starter vCPPS' }}
          </h1>
          <p class="text-sm text-gray-400">
            Provisioned for: {{ tenantName || 'Your organization' }}
            <span class="mx-2">|</span>
            Access: {{ explorer?.accessLevel || 'Level 1 trial envelope' }}
            <span class="mx-2">|</span>
            Expires in: {{ remainingLabel }}
          </p>
          <p v-if="explorer?.selection?.areaOfInterestLabel" class="text-xs text-gray-500 mt-2">
            Focus: {{ explorer.selection.areaOfInterestLabel }}
            <span v-if="explorer.selection.roleLabel"> · Role: {{ explorer.selection.roleLabel }}</span>
          </p>
        </div>

        <div class="p-6 md:p-8 space-y-6">
          <p v-if="error" class="text-sm text-red-400">{{ error }}</p>
          <p v-if="loading" class="text-sm text-gray-400">Loading starter workspace…</p>
          <p v-if="copyNotice" class="text-sm text-green-400">{{ copyNotice }}</p>

          <div
            v-if="explorer?.provisioning?.userMessage"
            class="text-sm rounded p-3"
            :class="{
              'bg-amber-900/30 border border-amber-700 text-amber-200': provisioningStatus === 'not_selected' || provisioningStatus === 'selected',
              'bg-blue-900/30 border border-blue-700 text-blue-200': provisioningStatus === 'provisioning',
              'bg-green-900/30 border border-green-700 text-green-300': provisioningStatus === 'ready',
              'bg-red-900/30 border border-red-700 text-red-300': provisioningStatus === 'failed',
            }"
          >
            {{ explorer.provisioning.userMessage }}
            <button
              v-if="provisioningStatus === 'failed' || provisioningStatus === 'provisioning'"
              type="button"
              class="ml-3 underline"
              :disabled="saving"
              @click="retryProvision"
            >
              Retry
            </button>
          </div>

          <div v-if="trialExpired" class="text-sm rounded p-3 bg-gray-800 border border-gray-600 text-gray-300">
            This Tier 1 trial has expired. Execution is locked. You can still review the starter summary and request an upgrade.
          </div>

          <div v-if="provisioningStatus === 'not_selected' || provisioningStatus === 'selected'" class="rounded border border-gray-700 p-4 space-y-3">
            <h2 class="font-semibold text-[#ECBE41]">Choose your industry starter</h2>
            <p v-if="!catalogTemplates.length" class="text-xs text-amber-300">
              Tiemac has not published industry starters yet.
            </p>
            <template v-else>
              <select v-model="selectForm.templateId" class="input">
                <option value="">Select an industry use case</option>
                <option v-for="t in catalogTemplates" :key="t.templateId" :value="t.templateId">{{ t.displayName }}</option>
              </select>
              <select v-model="selectForm.areaOfInterest" class="input">
                <option value="">Primary area of interest</option>
                <option v-for="o in areaOptions" :key="o.id" :value="o.id">{{ o.label }}</option>
              </select>
              <select v-model="selectForm.role" class="input">
                <option value="">Role</option>
                <option v-for="o in roleOptions" :key="o.id" :value="o.id">{{ o.label }}</option>
              </select>
              <p v-if="selectedCatalog?.summary" class="text-xs text-gray-400">{{ selectedCatalog.summary }}</p>
              <div class="flex flex-wrap gap-3">
                <button
                  type="button"
                  class="px-4 py-2 bg-gray-700 rounded font-medium disabled:opacity-50"
                  :disabled="saving || !selectForm.templateId"
                  @click="selectStarter"
                >
                  {{ saving ? 'Saving…' : 'Save selection' }}
                </button>
                <button
                  type="button"
                  class="px-4 py-2 bg-[#ECBE41] text-black rounded font-medium disabled:opacity-50"
                  :disabled="saving || provisioningStatus !== 'selected'"
                  @click="retryProvision"
                >
                  {{ saving ? 'Starting…' : 'Create starter plant' }}
                </button>
              </div>
            </template>
          </div>

          <div class="flex flex-wrap gap-3">
            <button
              type="button"
              class="px-4 py-2 bg-[#ECBE41] text-black rounded font-medium disabled:opacity-50"
              :disabled="!canRunBaseline() || startingRuntime"
              @click="runBaselineVcpps"
            >
              {{ startingRuntime ? 'Starting…' : 'Run baseline vCPPS' }}
            </button>
            <button
              type="button"
              class="px-4 py-2 bg-gray-700 rounded font-medium disabled:opacity-50"
              :disabled="!intelligenceModule() || !moduleEnabled(intelligenceModule()!)"
              @click="intelligenceModule() && openModule(intelligenceModule()!)"
            >
              Open Intelligence Layer
            </button>
            <button
              type="button"
              class="px-4 py-2 bg-gray-700 rounded font-medium"
              @click="scrollToGuide"
            >
              View Start Here guide
            </button>
          </div>

          <div v-if="embedUrl" class="aspect-video bg-black rounded-lg overflow-hidden border border-gray-700">
            <iframe
              :src="embedUrl"
              class="w-full h-full"
              title="Industry starter overview"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowfullscreen
            />
          </div>

          <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div class="bg-gray-800 rounded-lg p-5 border-t-2 border-teal-600">
              <h3 class="font-bold mb-2">What was provisioned</h3>
              <div v-if="provisionedHtml" class="text-sm text-gray-300 html-render" v-html="provisionedHtml" />
              <p v-else class="text-sm text-gray-300">
                {{ template?.summary || FALLBACK_PROVISIONED }}
              </p>
            </div>
            <div class="bg-gray-800 rounded-lg p-5 border-t-2 border-blue-600">
              <h3 class="font-bold mb-2">What you can do</h3>
              <div v-if="canDoHtml" class="text-sm text-gray-300 html-render" v-html="canDoHtml" />
              <p v-else class="text-sm text-gray-300">{{ FALLBACK_CAN_DO }}</p>
            </div>
            <div class="bg-gray-800 rounded-lg p-5 border-t-2 border-gray-500">
              <h3 class="font-bold mb-2">What is locked</h3>
              <div v-if="lockedHtml" class="text-sm text-gray-300 html-render" v-html="lockedHtml" />
              <p v-else class="text-sm text-gray-300">
                {{ explorer?.copy?.message || FALLBACK_LOCKED }}
              </p>
            </div>
          </div>

          <section id="start-here-guide" class="rounded border border-gray-700 p-5 space-y-3">
            <h2 class="font-semibold text-[#ECBE41]">Start Here</h2>
            <p class="text-xs text-gray-400">A short path through the existing platform — no new modules.</p>
            <ol class="space-y-3 text-sm">
              <li>
                <p class="font-medium">1. Understand the starter</p>
                <p class="text-gray-400">{{ template?.summary || 'Read the provisioned use-case summary above.' }}</p>
              </li>
              <li>
                <p class="font-medium">2. Run the baseline</p>
                <button type="button" class="text-[#ECBE41] underline disabled:text-gray-500" :disabled="!canRunBaseline() || startingRuntime" @click="runBaselineVcpps">
                  {{ startingRuntime ? 'Starting…' : 'Run baseline vCPPS' }}
                </button>
              </li>
              <li>
                <p class="font-medium">3. Ask the Intelligence Layer</p>
                <button type="button" class="text-[#ECBE41] underline disabled:text-gray-500" :disabled="!intelligenceModule() || !moduleEnabled(intelligenceModule()!)" @click="intelligenceModule() && openModule(intelligenceModule()!)">
                  Open Intelligence Layer
                </button>
              </li>
              <li>
                <p class="font-medium">4. Run a vCPPS what-if</p>
                <button type="button" class="text-[#ECBE41] underline disabled:text-gray-500" :disabled="!smartMfgModule() || !moduleEnabled(smartMfgModule()!)" @click="smartMfgModule() && openModule(smartMfgModule()!)">
                  Open Smart Manufacturing
                </button>
              </li>
              <li>
                <p class="font-medium">5. See the upgrade path</p>
                <p class="text-gray-400">Attempt copy/customize to understand the higher-tier transition.</p>
              </li>
            </ol>
          </section>

          <div class="flex flex-wrap items-center gap-3">
            <button
              id="copy-customize"
              type="button"
              class="px-4 py-2 bg-gray-700 rounded font-medium hover:bg-gray-600"
              @click="copyCustomize"
            >
              Copy / customize this use case
            </button>
            <p class="text-xs text-gray-500">
              {{ trialExpired ? 'Trial expired — upgrade to continue.' : 'Level 0/1 starters stay protected until you upgrade.' }}
            </p>
          </div>
        </div>
      </div>

    <UpgradeRequiredModal
      :show="showUpgradeModal"
      title="Upgrade to copy this starter"
      :message="upgradeMessage"
      :reason="upgradeReason"
      :requested-plan-id="upgradeRequestedPlanId"
      :current-plan-code="explorer?.planCode"
      :submitting="upgradeSubmitting"
      :submitted="upgradeSubmitted"
      :error="upgradeError"
      @close="showUpgradeModal = false"
      @update:reason="upgradeReason = $event"
      @update:requested-plan-id="upgradeRequestedPlanId = $event"
      @submit="submitUpgrade"
    />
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
.html-render :deep(p) { margin-bottom: 0.5rem; }
.html-render :deep(ul) { list-style: disc; padding-left: 1.25rem; }
.html-render :deep(ol) { list-style: decimal; padding-left: 1.25rem; }
.html-render :deep(a) { color: #ecbe41; text-decoration: underline; }
</style>
