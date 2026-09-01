<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { publicApi, tenantApi } from '../../api/subscriptionApi';
import type {
  IndustryExplorerModule,
  IndustryExplorerOption,
  IndustryExplorerPayload,
  IndustryExplorerTemplate,
} from '../../types/subscription';

const FALLBACK_PROVISIONED =
  'Complete starter Simulation/vCPPS with plant hierarchy, equipment, scenario data, KPIs, rules, sample telemetry, descriptive AI and RAG context.';
const FALLBACK_CAN_DO =
  'Explore modules, run the baseline, ask Intelligence Layer questions, execute approved what-if scenarios and view Operational Reality summaries.';
const FALLBACK_LOCKED =
  'No extra simulations and no copy/customize until a higher-tier subscription.';

const router = useRouter();
const companyId = ref(localStorage.getItem('companyID') || '');
const loading = ref(false);
const saving = ref(false);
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
const upgradeSubmitting = ref(false);
const upgradeSubmitted = ref(false);
const upgradeError = ref('');
const copyNotice = ref('');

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
  return Boolean(mod?.enabled) && !trialExpired.value;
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

function simulationModule() {
  return modules.value.find((m) => m.key === 'simulation_front_end');
}

function intelligenceModule() {
  return modules.value.find((m) => m.key === 'intelligence_layer');
}

function smartMfgModule() {
  return modules.value.find((m) => m.key === 'smart_manufacturing');
}

async function loadExplorer() {
  const cid = getCompanyId();
  if (!cid) {
    error.value = 'No company context found.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const res = await tenantApi.getIndustryExplorer(cid);
    explorer.value = res.explorer || res;
    areaOptions.value = explorer.value?.areaOfInterestOptions || areaOptions.value;
    roleOptions.value = explorer.value?.roleOptions || roleOptions.value;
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
    explorer.value = res.explorer || explorer.value;
  } catch (e: unknown) {
    const axiosErr = e as { response?: { data?: { message?: string } }; message?: string };
    error.value = axiosErr.response?.data?.message || axiosErr.message || 'Could not save starter selection';
  } finally {
    saving.value = false;
  }
}

async function retryProvision() {
  saving.value = true;
  error.value = '';
  try {
    const res = await tenantApi.provisionIndustryStarter({ companyId: getCompanyId() });
    explorer.value = res.explorer || explorer.value;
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
      upgradeSubmitted.value = false;
      showUpgradeModal.value = true;
      return;
    }
    error.value = data?.message || 'Copy/customize is not available.';
  }
}

async function submitUpgrade() {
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
    });
    upgradeSubmitted.value = true;
  } catch (e: unknown) {
    const axiosErr = e as { response?: { data?: { message?: string } }; message?: string };
    upgradeError.value = axiosErr.response?.data?.message || axiosErr.message || 'Upgrade request failed';
  } finally {
    upgradeSubmitting.value = false;
  }
}

onMounted(async () => {
  await Promise.all([loadExplorer(), loadCatalog()]);
});
</script>

<template>
  <div class="p-4 md:p-6 max-w-6xl mx-auto text-gray-100">
    <div class="flex flex-col lg:flex-row gap-6">
      <aside class="lg:w-56 shrink-0 bg-gray-900/90 rounded-xl p-3 space-y-1">
        <p class="text-[11px] uppercase tracking-wide text-gray-500 px-2 py-1">Starter workspace</p>
        <button
          v-for="mod in modules"
          :key="mod.key"
          type="button"
          class="w-full text-left px-3 py-2 rounded text-sm"
          :class="moduleEnabled(mod) || mod.key === 'start_here'
            ? 'hover:bg-gray-800 text-gray-100'
            : 'text-gray-500 cursor-not-allowed'"
          :disabled="mod.key !== 'start_here' && !moduleEnabled(mod)"
          @click="openModule(mod)"
        >
          {{ mod.label }}
        </button>
      </aside>

      <div class="flex-1 bg-gray-900/90 rounded-xl shadow-2xl overflow-hidden">
        <div class="p-6 md:p-8 border-b border-gray-800">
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
              'bg-green-900/30 border border-green-700 text-green-300': provisioningStatus === 'ready',
              'bg-red-900/30 border border-red-700 text-red-300': provisioningStatus === 'failed',
            }"
          >
            {{ explorer.provisioning.userMessage }}
            <button
              v-if="provisioningStatus === 'failed'"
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

          <div v-if="provisioningStatus === 'not_selected'" class="rounded border border-gray-700 p-4 space-y-3">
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
              <button
                type="button"
                class="px-4 py-2 bg-[#ECBE41] text-black rounded font-medium disabled:opacity-50"
                :disabled="saving || !selectForm.templateId"
                @click="selectStarter"
              >
                {{ saving ? 'Saving…' : 'Use this starter' }}
              </button>
            </template>
          </div>

          <div class="flex flex-wrap gap-3">
            <button
              type="button"
              class="px-4 py-2 bg-[#ECBE41] text-black rounded font-medium disabled:opacity-50"
              :disabled="!simulationModule() || !moduleEnabled(simulationModule()!)"
              @click="simulationModule() && openModule(simulationModule()!)"
            >
              Run baseline vCPPS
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
                <button type="button" class="text-[#ECBE41] underline disabled:text-gray-500" :disabled="!simulationModule() || !moduleEnabled(simulationModule()!)" @click="simulationModule() && openModule(simulationModule()!)">
                  Open Simulation Front End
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
    </div>

    <div v-if="showUpgradeModal" class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div class="w-full max-w-lg bg-gray-900 border border-gray-700 rounded-xl p-6 text-gray-100">
        <h2 class="text-lg font-bold text-[#ECBE41] mb-2">Upgrade to copy this starter</h2>
        <p class="text-sm text-gray-300 mb-4">{{ upgradeMessage }}</p>
        <div v-if="upgradeSubmitted" class="text-sm text-green-300">
          Upgrade request submitted. A Platform Administrator will review it.
        </div>
        <div v-else class="space-y-3">
          <label class="text-xs text-gray-400 block">Reason for upgrade *</label>
          <textarea v-model="upgradeReason" rows="3" class="input resize-none" />
          <p v-if="upgradeError" class="text-xs text-red-400">{{ upgradeError }}</p>
          <div class="flex justify-end gap-2">
            <button type="button" class="px-3 py-1.5 bg-gray-700 rounded text-sm" @click="showUpgradeModal = false">Close</button>
            <button
              type="button"
              class="px-3 py-1.5 bg-[#ECBE41] text-black rounded text-sm font-medium disabled:opacity-50"
              :disabled="upgradeSubmitting || !upgradeReason.trim()"
              @click="submitUpgrade"
            >
              {{ upgradeSubmitting ? 'Submitting…' : 'Submit upgrade request' }}
            </button>
          </div>
        </div>
        <button v-if="upgradeSubmitted" type="button" class="mt-4 px-3 py-1.5 bg-gray-700 rounded text-sm" @click="showUpgradeModal = false">Close</button>
      </div>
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
.html-render :deep(p) { margin-bottom: 0.5rem; }
.html-render :deep(ul) { list-style: disc; padding-left: 1.25rem; }
.html-render :deep(ol) { list-style: decimal; padding-left: 1.25rem; }
.html-render :deep(a) { color: #ecbe41; text-decoration: underline; }
</style>
