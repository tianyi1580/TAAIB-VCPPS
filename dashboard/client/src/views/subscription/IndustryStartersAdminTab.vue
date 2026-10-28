<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { adminApi } from '../../api/subscriptionApi';
import StarterUseCaseDocumentsAdmin from '../../features/starter-documents/components/StarterUseCaseDocumentsAdmin.vue';
import { createTaaibStarterDocumentAdminApi } from '../../features/starter-documents/taaibAdminApi';

const props = defineProps<{
  canWrite: boolean;
}>();

const emit = defineEmits<{
  flash: [payload: { message: string; type?: 'ok' | 'err' }];
}>();

interface IndustryTemplate {
  id: string;
  templateId: string;
  displayName: string;
  status: string;
  summary?: string;
  defaultStartRoute?: string;
  provisionedHtml?: string;
  canDoHtml?: string;
  lockedHtml?: string;
  videoUrl?: string;
  sortOrder?: number;
  sourceCompanyId?: string;
  sourceSimulationId?: string;
  sourceSimulationSMID?: string;
  sourceSimulationName?: string;
  nodeRedConfigured?: boolean;
  nodeRedRuleCount?: number;
  markedBy?: string;
}

interface MarkableSimulation {
  simulationId: string;
  simulationName: string;
  simulationDescription?: string;
  companyId?: string;
  simulationSMID?: string;
  isDraft?: boolean;
  alreadyMarked?: boolean;
  canMarkAsTemplate?: boolean;
  template?: { templateId?: string; displayName?: string; status?: string } | null;
}

const loading = ref(false);
const saving = ref(false);
const templates = ref<IndustryTemplate[]>([]);
const markableSims = ref<MarkableSimulation[]>([]);
const simsTotal = ref(0);
const catalogFilter = ref('');
const simCompanyId = ref(localStorage.getItem('companyID') || '');
const simQuery = ref('');
const markForm = ref({
  sourceSimulationId: '',
  displayName: '',
  templateId: '',
  summary: '',
  active: true,
});
const editingTemplateId = ref('');
const documentsTemplate = ref<IndustryTemplate | null>(null);
const starterDocumentApi = shallowRef(createTaaibStarterDocumentAdminApi());
const presentationForm = ref({
  summary: '',
  defaultStartRoute: '',
  provisionedHtml: '',
  canDoHtml: '',
  lockedHtml: '',
  videoUrl: '',
  sortOrder: 0,
});

const selectedMarkable = computed(
  () => markableSims.value.find((s) => s.simulationId === markForm.value.sourceSimulationId) || null,
);

function slugTemplateId(value: string) {
  const slug = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  if (!slug) return '';
  return slug.startsWith('tpl_') ? slug : `tpl_${slug}`;
}

function onMarkSimulationPicked() {
  const item = selectedMarkable.value;
  if (!item) return;
  markForm.value.displayName = item.template?.displayName || item.simulationName || '';
  markForm.value.templateId = item.template?.templateId || slugTemplateId(item.simulationName);
  markForm.value.summary = item.simulationDescription || item.template?.displayName || '';
  markForm.value.active = item.template?.status ? item.template.status === 'active' : true;
}

function flash(message: string, type: 'ok' | 'err' = 'ok') {
  emit('flash', { message, type });
}

function apiErr(e: unknown, fallback: string) {
  const ax = e as { response?: { data?: { message?: string } }; message?: string };
  return ax?.response?.data?.message || (e instanceof Error ? e.message : '') || fallback;
}

async function loadTemplates() {
  loading.value = true;
  try {
    const res = await adminApi.listIndustryTemplates(catalogFilter.value || undefined);
    templates.value = (res.templates || []) as IndustryTemplate[];
  } catch (e: unknown) {
    flash(apiErr(e, 'Could not load industry starters'), 'err');
  } finally {
    loading.value = false;
  }
}

async function loadMarkableSimulations() {
  try {
    const res = await adminApi.listMarkableSimulations({
      companyId: simCompanyId.value.trim() || undefined,
      q: simQuery.value.trim() || undefined,
      limit: 50,
    });
    markableSims.value = (res.items || []) as MarkableSimulation[];
    simsTotal.value = Number(res.total || 0);
  } catch (e: unknown) {
    flash(apiErr(e, 'Could not load simulations'), 'err');
  }
}

async function load() {
  await Promise.all([loadTemplates(), loadMarkableSimulations()]);
}

async function saveIndustryStarter() {
  if (!props.canWrite || !markForm.value.sourceSimulationId || !markForm.value.displayName) return;
  if (selectedMarkable.value?.isDraft) {
    flash('Save the simulation before marking it as a starter.', 'err');
    return;
  }
  saving.value = true;
  try {
    const res = await adminApi.markIndustryTemplate({
      sourceSimulationId: markForm.value.sourceSimulationId,
      displayName: markForm.value.displayName,
      templateId: markForm.value.templateId || undefined,
      summary: markForm.value.summary,
      status: markForm.value.active ? 'active' : 'inactive',
    });
    flash(
      res?.created
        ? `Marked ${res.template?.templateId} as industry starter.`
        : `Updated ${res.template?.templateId}.`,
    );
    await load();
  } catch (e: unknown) {
    flash(apiErr(e, 'Could not mark starter'), 'err');
  } finally {
    saving.value = false;
  }
}

async function activateIndustryStarter(id: string) {
  if (!props.canWrite || !id) return;
  saving.value = true;
  try {
    await adminApi.updateIndustryTemplate(id, { status: 'active' });
    flash('Starter activated in the public dropdown.');
    await loadTemplates();
  } catch (e: unknown) {
    flash(apiErr(e, 'Could not activate starter'), 'err');
  } finally {
    saving.value = false;
  }
}

async function unmarkIndustryStarter(id: string) {
  if (!props.canWrite || !id) return;
  saving.value = true;
  try {
    await adminApi.unmarkIndustryTemplate(id);
    flash('Starter unmarked (hidden from the public dropdown).');
    await loadTemplates();
  } catch (e: unknown) {
    flash(apiErr(e, 'Could not unmark starter'), 'err');
  } finally {
    saving.value = false;
  }
}

function openStarterDocuments(tpl: IndustryTemplate) {
  documentsTemplate.value = tpl;
  editingTemplateId.value = '';
}

function closeStarterDocuments() {
  documentsTemplate.value = null;
}

function startPresentationEdit(tpl: IndustryTemplate) {
  documentsTemplate.value = null;
  editingTemplateId.value = tpl.id;
  presentationForm.value = {
    summary: tpl.summary || '',
    defaultStartRoute: tpl.defaultStartRoute || '',
    provisionedHtml: tpl.provisionedHtml || '',
    canDoHtml: tpl.canDoHtml || '',
    lockedHtml: tpl.lockedHtml || '',
    videoUrl: tpl.videoUrl || '',
    sortOrder: tpl.sortOrder || 0,
  };
}

async function savePresentation() {
  if (!props.canWrite || !editingTemplateId.value) return;
  saving.value = true;
  try {
    await adminApi.updateIndustryTemplate(editingTemplateId.value, {
      summary: presentationForm.value.summary,
      defaultStartRoute: presentationForm.value.defaultStartRoute,
      provisionedHtml: presentationForm.value.provisionedHtml,
      canDoHtml: presentationForm.value.canDoHtml,
      lockedHtml: presentationForm.value.lockedHtml,
      videoUrl: presentationForm.value.videoUrl,
      sortOrder: presentationForm.value.sortOrder,
    });
    flash('Starter presentation updated.');
    editingTemplateId.value = '';
    await loadTemplates();
  } catch (e: unknown) {
    flash(apiErr(e, 'Could not update starter presentation'), 'err');
  } finally {
    saving.value = false;
  }
}

async function deleteIndustryStarter(tpl: IndustryTemplate) {
  if (!props.canWrite || !tpl?.id) return;
  const label = tpl.templateId || tpl.displayName || 'this starter';
  if (!window.confirm(`Delete catalog entry ${label}? The source simulation is not deleted.`)) return;
  saving.value = true;
  try {
    await adminApi.deleteIndustryTemplate(tpl.id);
    flash(`Deleted catalog entry ${label}.`);
    await loadTemplates();
  } catch (e: unknown) {
    flash(apiErr(e, 'Could not delete starter'), 'err');
  } finally {
    saving.value = false;
  }
}

defineExpose({ load });
</script>

<template>
  <section>
    <h2 class="font-semibold mb-2 text-[#ECBE41]">Industry Starters</h2>
    <p class="text-sm text-gray-400 mb-3">
      Publish a saved simulation as the public Industry Explorer dropdown. Marking does
      <span class="text-gray-200">not</span> copy the plant into customer tenants. Golden masters stay in the source company.
      Level 0/1 customers pick one on Start Here, then <span class="text-gray-200">Create starter plant</span> copies it into their company.
    </p>
    <div class="mb-5 text-xs text-gray-400 bg-gray-800/60 border border-gray-700 rounded p-3 space-y-1">
      <p><span class="text-[#ECBE41]">Activate</span> — show this starter in registration and Start Here.</p>
      <p><span class="text-amber-300">Unmark</span> — hide it from customers. The source simulation stays.</p>
      <p><span class="text-red-300">Delete</span> — remove the catalog entry only. The source simulation stays.</p>
      <p>Node-RED ready means the source vCPPS has Save Final Configuration (plcLogic). Active starters without that stay hidden from customers.</p>
      <p>Tiemac staff can still mark from Home (My Dashboard) after <span class="text-gray-200">Activate internal tenant</span> on Legacy Users.</p>
    </div>

    <div class="flex flex-wrap items-center gap-2 mb-4">
      <select v-model="catalogFilter" class="input-sm" @change="loadTemplates">
        <option value="">All catalog statuses</option>
        <option value="active">Active</option>
        <option value="inactive">Inactive</option>
      </select>
      <button class="px-3 py-1 bg-gray-700 rounded text-sm hover:bg-gray-600" :disabled="loading" @click="load">
        {{ loading ? 'Loading…' : 'Refresh' }}
      </button>
    </div>

    <div class="overflow-x-auto rounded border border-gray-700 mb-8">
      <table class="w-full text-sm">
        <thead class="bg-gray-800 text-gray-400">
          <tr>
            <th class="p-2 text-left">Name</th>
            <th class="p-2 text-left">Template id</th>
            <th class="p-2 text-left">Catalog</th>
            <th class="p-2 text-left">Source</th>
            <th class="p-2 text-left">Node-RED</th>
            <th class="p-2 text-left">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="tpl in templates" :key="tpl.id" class="border-t border-gray-700 align-top">
            <td class="p-2">
              <span class="text-gray-200">{{ tpl.displayName }}</span>
              <span v-if="tpl.summary" class="block text-xs text-gray-500">{{ tpl.summary }}</span>
            </td>
            <td class="p-2 font-mono text-xs text-gray-300">{{ tpl.templateId }}</td>
            <td class="p-2 text-xs">
              <span :class="tpl.status === 'active' ? 'text-green-300' : 'text-amber-300'">{{ tpl.status }}</span>
            </td>
            <td class="p-2 text-xs text-gray-400">
              <span class="text-gray-200">{{ tpl.sourceSimulationName || '—' }}</span>
              <span class="block font-mono text-[11px] text-gray-600">{{ tpl.sourceCompanyId || '—' }}</span>
              <span v-if="tpl.sourceSimulationSMID" class="block font-mono text-[11px] text-gray-600">{{ tpl.sourceSimulationSMID }}</span>
            </td>
            <td class="p-2 text-xs">
              <span :class="tpl.nodeRedConfigured ? 'text-green-400' : 'text-amber-300'">
                {{ tpl.nodeRedConfigured ? `ready (${tpl.nodeRedRuleCount || 0} rules)` : 'missing Save Final' }}
              </span>
            </td>
            <td class="p-2 text-xs space-x-2 whitespace-nowrap">
              <button
                v-if="canWrite && tpl.status === 'active'"
                class="text-amber-300 hover:underline"
                :disabled="saving"
                @click="unmarkIndustryStarter(tpl.id)"
              >Unmark</button>
              <button
                v-else-if="canWrite"
                class="text-[#ECBE41] hover:underline disabled:opacity-50"
                :disabled="saving || !tpl.nodeRedConfigured"
                :title="tpl.nodeRedConfigured ? '' : 'PLC Logic Save Final is required before this starter can go public'"
                @click="activateIndustryStarter(tpl.id)"
              >Activate</button>
              <button
                v-if="canWrite"
                class="text-sky-300 hover:underline"
                :disabled="saving"
                @click="openStarterDocuments(tpl)"
              >Starter documents</button>
              <button
                v-if="canWrite"
                class="text-teal-300 hover:underline"
                :disabled="saving"
                @click="startPresentationEdit(tpl)"
              >Edit presentation</button>
              <button
                v-if="canWrite"
                class="text-red-300 hover:underline"
                :disabled="saving"
                @click="deleteIndustryStarter(tpl)"
              >Delete</button>
            </td>
          </tr>
          <tr v-if="!templates.length">
            <td colspan="6" class="p-3 text-sm text-gray-500">
              {{ loading ? 'Loading catalog…' : 'No industry starters marked yet. Mark a saved simulation below.' }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="documentsTemplate && canWrite" class="mb-8">
      <div class="flex items-center justify-between gap-3 mb-3">
        <h3 class="font-semibold text-[#ECBE41]">
          Starter documents — <span class="font-mono text-sm text-gray-300">{{ documentsTemplate.templateId }}</span>
        </h3>
        <button class="text-xs text-gray-400 hover:text-gray-200" type="button" @click="closeStarterDocuments">Close</button>
      </div>
      <StarterUseCaseDocumentsAdmin
        :api="starterDocumentApi"
        :use-case-id="documentsTemplate.templateId"
        :use-case-title="documentsTemplate.displayName"
        :use-case-published="documentsTemplate.status === 'active'"
      />
    </div>

    <div v-if="editingTemplateId" class="mb-8 rounded border border-teal-700/60 bg-gray-900/60 p-4 space-y-3">
      <div class="flex items-center justify-between gap-3">
        <h3 class="font-semibold text-[#ECBE41]">Edit starter presentation</h3>
        <button class="text-xs text-gray-400 hover:text-gray-200" type="button" @click="editingTemplateId = ''">Close</button>
      </div>
      <p class="text-xs text-gray-400">Customer-facing summary, provisioned/can-do/locked copy, video URL, route, and sort order. Plain text is rendered safely on Industry Explorer.</p>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label class="flex flex-col gap-1 text-xs text-gray-400 md:col-span-2">
          Summary
          <textarea v-model="presentationForm.summary" class="input-sm min-h-[72px]" :disabled="!canWrite" />
        </label>
        <label class="flex flex-col gap-1 text-xs text-gray-400">
          Default start route
          <input v-model="presentationForm.defaultStartRoute" class="input-sm" placeholder="/industry-explorer" :disabled="!canWrite" />
        </label>
        <label class="flex flex-col gap-1 text-xs text-gray-400">
          Sort order
          <input v-model.number="presentationForm.sortOrder" type="number" class="input-sm" :disabled="!canWrite" />
        </label>
        <label class="flex flex-col gap-1 text-xs text-gray-400 md:col-span-2">
          What was provisioned
          <textarea v-model="presentationForm.provisionedHtml" class="input-sm min-h-[96px]" :disabled="!canWrite" />
        </label>
        <label class="flex flex-col gap-1 text-xs text-gray-400 md:col-span-2">
          What you can do
          <textarea v-model="presentationForm.canDoHtml" class="input-sm min-h-[96px]" :disabled="!canWrite" />
        </label>
        <label class="flex flex-col gap-1 text-xs text-gray-400 md:col-span-2">
          What is locked
          <textarea v-model="presentationForm.lockedHtml" class="input-sm min-h-[96px]" :disabled="!canWrite" />
        </label>
        <label class="flex flex-col gap-1 text-xs text-gray-400 md:col-span-2">
          Overview video URL
          <input v-model="presentationForm.videoUrl" class="input-sm" placeholder="https://www.youtube.com/watch?v=..." :disabled="!canWrite" />
        </label>
      </div>
      <button
        class="px-3 py-1.5 rounded bg-[#ECBE41] text-black hover:bg-yellow-400 text-sm font-medium disabled:opacity-60"
        :disabled="!canWrite || saving"
        @click="savePresentation"
      >
        {{ saving ? 'Saving…' : 'Save presentation' }}
      </button>
    </div>

    <h3 class="font-semibold mb-2 text-[#ECBE41]">Mark a simulation as starter</h3>
    <p class="text-xs text-gray-400 mb-3">
      Filter by the source company, then pick a saved (not draft) simulation. Customers see only
      <span class="text-gray-200">active</span> starters that have Node-RED Save Final.
    </p>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
      <input v-model="simCompanyId" class="input-sm" placeholder="Source company ID (recommended)" :disabled="!canWrite" />
      <div class="flex gap-2">
        <input v-model="simQuery" class="input-sm flex-1" placeholder="Search simulation name" :disabled="!canWrite" @keyup.enter="loadMarkableSimulations" />
        <button class="px-3 py-1 bg-gray-700 rounded text-sm hover:bg-gray-600" :disabled="!canWrite" @click="loadMarkableSimulations">
          Load
        </button>
      </div>
      <label class="flex flex-col gap-1 text-xs text-gray-400">
        Simulation
        <select v-model="markForm.sourceSimulationId" class="input-sm" :disabled="!canWrite" @change="onMarkSimulationPicked">
          <option value="">Select a simulation</option>
          <option v-for="item in markableSims" :key="item.simulationId" :value="item.simulationId">
            {{ item.simulationName }}{{ item.isDraft ? ' (draft)' : '' }}{{ item.alreadyMarked ? ' (marked)' : '' }}
          </option>
        </select>
        <span v-if="simsTotal" class="text-[11px] text-gray-500">Showing {{ markableSims.length }} of {{ simsTotal }}</span>
      </label>
      <label class="flex flex-col gap-1 text-xs text-gray-400">
        Display name
        <input v-model="markForm.displayName" class="input-sm" placeholder="Grain milling" :disabled="!canWrite" />
      </label>
      <label class="flex flex-col gap-1 text-xs text-gray-400">
        Template id
        <input v-model="markForm.templateId" class="input-sm font-mono" placeholder="tpl_grain_milling" :disabled="!canWrite" />
      </label>
      <label class="flex flex-col gap-1 text-xs text-gray-400">
        Summary
        <input v-model="markForm.summary" class="input-sm" placeholder="Starter shown in the public dropdown" :disabled="!canWrite" />
      </label>
    </div>
    <label class="flex items-center gap-2 text-sm text-gray-300 mb-3 cursor-pointer select-none">
      <input v-model="markForm.active" type="checkbox" class="rounded border-gray-600" :disabled="!canWrite" />
      Active in public dropdown
    </label>
    <p v-if="selectedMarkable?.isDraft" class="text-xs text-amber-300 mb-3">
      Drafts are listed for visibility. Save/submit the simulation before marking it as a starter.
    </p>
    <button
      class="px-3 py-1.5 rounded bg-[#ECBE41] text-black hover:bg-yellow-400 text-sm font-medium disabled:opacity-60"
      :disabled="!canWrite || saving || !markForm.sourceSimulationId || !markForm.displayName || selectedMarkable?.isDraft"
      @click="saveIndustryStarter"
    >
      {{ saving ? 'Saving…' : 'Save as industry starter' }}
    </button>
  </section>
</template>

<style scoped>
.input-sm {
  padding: 0.375rem 0.75rem;
  background: rgb(17 24 39);
  border: 1px solid rgb(75 85 99);
  border-radius: 0.25rem;
  font-size: 0.875rem;
  color: rgb(243 244 246);
  outline: none;
}

.input-sm:focus {
  border-color: #ecbe41;
}
</style>
