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

type ExplorerContent = NonNullable<IndustryExplorerPayload['content']>;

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

const cms = computed<ExplorerContent | null>(() => explorer.value?.content || null);

function label(path: string, fallback: string) {
  const parts = path.split('.');
  let cursor: unknown = cms.value;
  for (const part of parts) {
    if (!cursor || typeof cursor !== 'object') return fallback;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === 'string' && cursor.trim() ? cursor : fallback;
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
type SummaryPanel = {
  id: string;
  title: string;
  body?: string;
  tone?: string;
  order?: number;
  enabled?: boolean;
  displayBody?: string;
};

function panelBodyFromTemplate(panel: SummaryPanel) {
  const t = template.value;
  if (panel.id === 'provisioned') {
    return t?.provisionedText || t?.summary || panel.body || label('fallbackProvisioned', '');
  }
  if (panel.id === 'can_do') {
    return t?.canDoText || panel.body || label('fallbackCanDo', '');
  }
  if (panel.id === 'locked') {
    return t?.lockedText || explorer.value?.copy?.message || panel.body || label('fallbackLocked', '');
  }
  return panel.body || '';
}

function panelBorderClass(tone?: string) {
  const map: Record<string, string> = {
    teal: 'border-teal-600',
    blue: 'border-blue-600',
    orange: 'border-orange-500',
    neutral: 'border-gray-500',
  };
  return map[tone || 'neutral'] || 'border-gray-500';
}

const summaryPanels = computed(() => {
  const panels = cms.value?.summaryPanels || [];
  return [...panels]
    .filter((panel) => panel.enabled !== false)
    .sort((a, b) => (a.order || 0) - (b.order || 0))
    .map((panel) => ({
      ...panel,
      displayBody: panelBodyFromTemplate(panel),
    }));
});

const summaryPanelColumns = computed(() => {
  const count = summaryPanels.value.length;
  if (count <= 1) return 'grid-cols-1';
  if (count === 2) return 'grid-cols-1 md:grid-cols-2';
  return 'grid-cols-1 md:grid-cols-3';
});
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

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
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
      alreadyRunning?: boolean;
      started?: boolean;
    };

    // First open after flipping to running races oauth2-proxy → Keycloak (502).
    // Second click on the same user worked; wait briefly when we just started.
    if (!runtime.alreadyRunning) {
      await sleep(1500);
    }

    try {
      await keycloak?.updateToken?.(30);
    } catch (e) {
      console.warn('[IndustryExplorer] token refresh before vCPPS run failed', e);
    }

    // Prefer Keycloak sub; same dashboard query shape as preprocessing → Dashboard.
    const userId = String(keycloak?.tokenParsed?.sub || runtime.userId || '').trim();
    const smid = String(
      runtime.simulationSMID || explorer.value?.provisioning?.starterSimulationSMID || ''
    ).trim();
    const company = String(runtime.companyId || getCompanyId() || '').trim();
    const vcppsId = String(runtime.vcppsId || '').trim();

    if (userId && smid && company && vcppsId) {
      window.open(
        buildVcppsRuntimeDashboardUrl({
          userId,
          simulationSMID: smid,
          companyID: company,
          vcppsId,
          processAreaSMID: runtime.processAreaSMID,
          accessToken: keycloak?.token,
        }),
        '_blank',
        'noopener'
      );
    } else if (userId && smid && company) {
      window.open(
        buildPreprocessingPortalUrl({
          userId,
          simulationSMID: smid,
          companyID: company,
          accessToken: keycloak?.token,
        }),
        '_blank',
        'noopener'
      );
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
      upgradeMessage.value = data?.message || explorer.value?.copy?.message || label('fallbackLocked', '');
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
  upgradeMessage.value = explorer.value?.copy?.message || label('fallbackLocked', '');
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
          <p class="text-xs uppercase tracking-wide text-teal-300 mb-2">{{ label('pageKicker', 'Tier 1 Industry Explorer') }}</p>
          <h1 class="text-2xl md:text-3xl font-bold text-[#ECBE41] mb-2">
            {{ template?.displayName || label('defaultTitle', 'Choose your industry starter vCPPS') }}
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
              {{ label('actions.retry', 'Retry') }}
            </button>
          </div>

          <div v-if="trialExpired" class="text-sm rounded p-3 bg-gray-800 border border-gray-600 text-gray-300">
            {{ label('trialExpiredMessage', 'This Tier 1 trial has expired. Execution is locked.') }}
          </div>

          <div v-if="provisioningStatus === 'not_selected' || provisioningStatus === 'selected'" class="rounded border border-gray-700 p-4 space-y-3">
            <h2 class="font-semibold text-[#ECBE41]">{{ label('actions.chooseStarterHeading', 'Choose your industry starter') }}</h2>
            <p v-if="!catalogTemplates.length" class="text-xs text-amber-300">
              {{ label('noStartersMessage', 'Tiemac has not published industry starters yet.') }}
            </p>
            <template v-else>
              <select v-model="selectForm.templateId" class="input">
                <option value="">{{ label('actions.selectPlaceholder', 'Select an industry use case') }}</option>
                <option v-for="t in catalogTemplates" :key="t.templateId" :value="t.templateId">{{ t.displayName }}</option>
              </select>
              <select v-model="selectForm.areaOfInterest" class="input">
                <option value="">{{ label('actions.areaPlaceholder', 'Primary area of interest') }}</option>
                <option v-for="o in areaOptions" :key="o.id" :value="o.id">{{ o.label }}</option>
              </select>
              <select v-model="selectForm.role" class="input">
                <option value="">{{ label('actions.rolePlaceholder', 'Role') }}</option>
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
                  {{ saving ? 'Saving…' : label('actions.saveSelection', 'Save selection') }}
                </button>
                <button
                  type="button"
                  class="px-4 py-2 bg-[#ECBE41] text-black rounded font-medium disabled:opacity-50"
                  :disabled="saving || provisioningStatus !== 'selected'"
                  @click="retryProvision"
                >
                  {{ saving ? 'Starting…' : label('actions.createStarterPlant', 'Create starter plant') }}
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
              {{ startingRuntime ? 'Starting…' : label('actions.runBaseline', 'Run baseline vCPPS') }}
            </button>
            <button
              type="button"
              class="px-4 py-2 bg-gray-700 rounded font-medium disabled:opacity-50"
              :disabled="!intelligenceModule() || !moduleEnabled(intelligenceModule()!)"
              @click="intelligenceModule() && openModule(intelligenceModule()!)"
            >
              {{ label('actions.openIntelligence', 'Open Intelligence Layer') }}
            </button>
            <button
              type="button"
              class="px-4 py-2 bg-gray-700 rounded font-medium"
              @click="scrollToGuide"
            >
              {{ label('actions.viewGuide', 'View Start Here guide') }}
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

          <div class="grid gap-4" :class="summaryPanelColumns">
            <div
              v-for="panel in summaryPanels"
              :key="panel.id"
              class="bg-gray-800 rounded-lg p-5 border-t-2"
              :class="panelBorderClass(panel.tone)"
            >
              <h3 class="font-bold mb-2">{{ panel.title }}</h3>
              <p class="text-sm text-gray-300 whitespace-pre-line">{{ panel.displayBody }}</p>
            </div>
          </div>

          <section id="start-here-guide" class="rounded border border-gray-700 p-5 space-y-3">
            <h2 class="font-semibold text-[#ECBE41]">{{ label('guide.title', 'Start Here') }}</h2>
            <p class="text-xs text-gray-400">{{ label('guide.subtitle', 'A short path through the existing platform — no new modules.') }}</p>
            <ol class="space-y-3 text-sm">
              <li v-for="step in cms?.guide?.steps || []" :key="step.id || step.title">
                <p class="font-medium">{{ step.title }}</p>
                <p v-if="step.body" class="text-gray-400">{{ step.body }}</p>
                <button
                  v-if="step.actionKey === 'run_baseline'"
                  type="button"
                  class="text-[#ECBE41] underline disabled:text-gray-500"
                  :disabled="!canRunBaseline() || startingRuntime"
                  @click="runBaselineVcpps"
                >
                  {{ startingRuntime ? 'Starting…' : (step.actionLabel || label('actions.runBaseline', 'Run baseline vCPPS')) }}
                </button>
                <button
                  v-else-if="step.actionKey === 'open_intelligence'"
                  type="button"
                  class="text-[#ECBE41] underline disabled:text-gray-500"
                  :disabled="!intelligenceModule() || !moduleEnabled(intelligenceModule()!)"
                  @click="intelligenceModule() && openModule(intelligenceModule()!)"
                >
                  {{ step.actionLabel || label('actions.openIntelligence', 'Open Intelligence Layer') }}
                </button>
                <button
                  v-else-if="step.actionKey === 'open_smart_manufacturing'"
                  type="button"
                  class="text-[#ECBE41] underline disabled:text-gray-500"
                  :disabled="!smartMfgModule() || !moduleEnabled(smartMfgModule()!)"
                  @click="smartMfgModule() && openModule(smartMfgModule()!)"
                >
                  {{ step.actionLabel || 'Open Smart Manufacturing' }}
                </button>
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
              {{ label('actions.copyCustomize', 'Copy / customize this use case') }}
            </button>
            <p class="text-xs text-gray-500">
              {{ trialExpired ? label('actions.copyHintExpired', 'Trial expired — upgrade to continue.') : label('actions.copyHintActive', label('guide.upgradeHint', 'Level 0/1 starters stay protected until you upgrade.')) }}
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
</style>
