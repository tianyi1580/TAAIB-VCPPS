<template>
  <div v-if="show" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60" @click.self="$emit('close')">
    <div class="cards rounded-lg shadow-xl p-6 w-full max-w-3xl space-y-4 max-h-[90vh] overflow-y-auto">

      <!-- Header -->
      <div class="flex justify-between items-center">
        <h2 class="text-xl font-bold text-white">Documents — {{ simulationName }}</h2>
        <button @click="$emit('close')" class="text-gray-400 hover:text-white">
          <XMarkIcon class="w-6 h-6" />
        </button>
      </div>

      <!-- Loading -->
      <div v-if="loading" class="text-center py-10 text-gray-400 text-sm">Loading documents…</div>

      <!-- Error -->
      <div v-else-if="fetchError" class="text-sm text-red-400">{{ fetchError }}</div>

      <!-- No documents -->
      <div v-else-if="allSections.every(s => s.files.length === 0)" class="text-center py-10 text-gray-500 text-sm">
        No documents uploaded yet for this simulation.
      </div>

      <!-- Sections -->
      <div v-else class="space-y-5">
        <div v-for="section in allSections" :key="section.label" v-show="section.files.length > 0">
          <h3 class="text-xs font-bold uppercase tracking-widest text-gray-400 mb-2">{{ section.label }}</h3>
          <div class="space-y-2">
            <div
              v-for="doc in section.files"
              :key="doc.idShort"
              class="flex items-start justify-between bg-black/30 rounded px-4 py-3 gap-4"
            >
              <div class="flex items-center gap-3 min-w-0">
                <DocumentIcon class="w-7 h-7 text-orange-400 shrink-0" />
                <div class="min-w-0">
                  <div class="flex items-center gap-2 min-w-0">
                    <p class="text-sm font-medium text-white truncate">{{ doc.title || doc.idShort }}</p>
                    <span
                      class="text-[10px] bg-gray-700 text-gray-200 rounded px-1.5 py-0.5 shrink-0"
                      :title="docTypeFor(section, doc)"
                    >
                      {{ docTypeFor(section, doc) }}
                    </span>
                  </div>
                  <p class="text-xs text-gray-400 truncate">{{ doc.fileName }}</p>
                  <div class="flex flex-wrap gap-3 mt-1 text-xs text-gray-500">
                    <span v-if="doc.version">v{{ doc.version }}</span>
                    <span v-if="doc.uploadedAt">{{ doc.uploadedAt }}</span>
                    <span v-if="doc.uploadedBy">by {{ doc.uploadedBy }}</span>
                    <span v-if="doc.vendor">{{ doc.vendor }}</span>
                  </div>
                  <label v-if="canApproveAi" class="mt-2 flex items-center gap-2 text-xs text-gray-200">
                    <input
                      type="checkbox"
                      :checked="doc.approvedForAi"
                      :disabled="doc._approving"
                      @change="toggleApproval(section, doc, $event)"
                    />
                    Approve for AI
                  </label>
                  <p v-else class="mt-1 text-xs" :class="doc.approvedForAi ? 'text-green-400' : 'text-gray-500'">
                    {{ doc.approvedForAi ? 'Approved for AI' : 'Not approved for AI' }}
                  </p>
                  <p v-if="doc.approvedForAi && doc.approverName" class="text-xs text-gray-500">
                    Approved by {{ doc.approverName }}<span v-if="doc.approverRole"> ({{ doc.approverRole }})</span>
                  </p>
                  <p v-if="doc._approvalError" class="text-xs text-red-400">{{ doc._approvalError }}</p>
                  <p v-if="doc.description" class="text-xs text-gray-500 mt-0.5 italic truncate">{{ doc.description }}</p>
                  <div v-if="doc.tags" class="flex flex-wrap gap-1 mt-1">
                    <span
                      v-for="tag in doc.tags.split(',')"
                      :key="tag"
                      class="text-xs bg-gray-700 text-gray-300 rounded px-1.5 py-0.5"
                    >{{ tag.trim() }}</span>
                  </div>
                </div>
              </div>
              <div class="flex shrink-0 gap-2">
                <a
                  :href="downloadUrl(section.submodelId, doc.idShort)"
                  target="_blank"
                  rel="noopener"
                  class="text-xs font-medium bg-orange-600 hover:bg-orange-700 text-white px-3 py-1.5 rounded"
                >
                  Download
                </a>
                <button
                  @click="deleteDoc(section, doc)"
                  :disabled="doc._deleting"
                  title="Delete document"
                  class="flex items-center gap-1 text-xs font-medium bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white px-3 py-1.5 rounded"
                >
                  <TrashIcon class="w-3.5 h-3.5" />
                  {{ doc._deleting ? '…' : 'Delete' }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import axios from 'axios';
import { XMarkIcon, DocumentIcon, TrashIcon } from '@heroicons/vue/24/outline';

const props = defineProps<{
  show: boolean;
  simulationName: string;
  machinerySmId: string | null;
  processAreaSmId: string | null;
  maintenanceSmId: string | null;
  skuList: string[];
  companyId: string;
  simName: string;
  canApproveAi?: boolean;
}>();

defineEmits<{ (e: 'close'): void }>();

interface DocFile {
  idShort: string;
  fileName: string;
  contentType: string;
  title: string;
  version: string;
  uploadedAt: string;
  uploadedBy: string;
  vendor: string;
  description: string;
  tags: string;
  approvedForAi: boolean;
  approverRole: string;
  approverUserId: string;
  approverName: string;
  _deleting?: boolean;
  _approving?: boolean;
  _approvalError?: string;
}

interface Section {
  label: string;
  submodelId: string;
  files: DocFile[];
}

const loading = ref(false);
const fetchError = ref('');
const allSections = ref<Section[]>([]);

const BASYX = 'https://basyx.tiemac.com';

function docTypeFor(section: Section, doc: DocFile): string {
  const sectionLabel = String(section.label || '').toLowerCase();
  const smId = String(section.submodelId || '').toLowerCase();
  const id = String(doc.idShort || '');

  if (sectionLabel.startsWith('bom') || smId.includes('/bom_')) return 'BOM';
  if (sectionLabel.startsWith('maintenance')) return 'Maintenance';

  const map: Record<string, string> = {
    OperatingManual: 'Operating Manual',
    SafetyDataSheet: 'Safety Data Sheet',
    Certifications: 'Certifications',
    Drawings: 'Drawings',
    SOP: 'SOP',
    VendorManual: 'Vendor Manual',
    Other: 'Other',
    MaintenanceDoc: 'Maintenance',
    SourceFile: 'BOM',
  };
  return map[id] || id || 'Document';
}

function b64url(id: string): string {
  return btoa(id).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function downloadUrl(submodelId: string, idShort: string): string {
  return `${BASYX}/submodels/${b64url(submodelId)}/submodel-elements/${idShort}/attachment`;
}

async function fetchSubmodelFiles(submodelId: string): Promise<DocFile[]> {
  try {
    const res = await fetch(`${BASYX}/submodels/${b64url(submodelId)}/submodel-elements`);
    if (!res.ok) return [];
    const data = await res.json();
    const elements: any[] = data.result ?? data ?? [];

    // Build a meta map: idShort → meta object (values from _Meta SMC)
    const metaMap: Record<string, Record<string, string>> = {};
    for (const el of elements) {
      if (el.modelType === 'SubmodelElementCollection' && el.idShort?.endsWith('_Meta')) {
        const baseId = el.idShort.replace(/_Meta$/, '');
        const vals: Record<string, string> = {};
        for (const child of el.value ?? []) {
          if (child.modelType === 'Property') {
            vals[child.idShort] = child.value ?? '';
          }
        }
        metaMap[baseId] = vals;
      }
    }

    const files: DocFile[] = [];
    for (const el of elements) {
      if (el.modelType === 'File' && el.value) {
        const meta = metaMap[el.idShort] ?? {};
        files.push({
          idShort:     el.idShort,
          fileName:    el.value.split('/').pop() ?? el.value,
          contentType: el.contentType ?? '',
          title:       meta['Title'] ?? '',
          version:     meta['Version'] ?? '',
          uploadedAt:  meta['UploadedAt'] ?? '',
          uploadedBy:  meta['UploadedBy'] ?? '',
          vendor:      meta['Vendor'] ?? '',
          description: meta['Description'] ?? '',
          tags:        meta['Tags'] ?? '',
          approvedForAi: ['true', '1', 'yes'].includes(String(meta['ApprovedForAi'] ?? '').trim().toLowerCase()),
          approverRole: '',
          approverUserId: '',
          approverName: '',
        });
        const file = files[files.length - 1];
        if (file.approvedForAi) {
          file.approverRole = meta['ApproverRole'] ?? '';
          file.approverUserId = meta['ApproverUserId'] ?? '';
          file.approverName = meta['ApproverName'] ?? '';
        }
      }
    }
    return files;
  } catch {
    return [];
  }
}

async function toggleApproval(section: Section, doc: DocFile, event: Event) {
  const input = event.target as HTMLInputElement;
  const next = input.checked;
  doc._approving = true;
  doc._approvalError = '';
  try {
    const res = await axios.post('https://client.tiemac.com/api/aas-documents/ai-approval', {
      submodelId: section.submodelId,
      idShort: doc.idShort,
      approvedForAi: next,
      companyId: props.companyId,
    });
    doc.approvedForAi = res.data?.approvedForAi === true;
    doc.approverRole = res.data?.approverRole || '';
    doc.approverUserId = res.data?.approverUserId || '';
    doc.approverName = res.data?.approverName || '';
  } catch (err: any) {
    input.checked = doc.approvedForAi;
    doc._approvalError = err?.response?.data?.message || 'Could not update AI approval.';
  } finally {
    doc._approving = false;
  }
}

async function deleteDoc(section: Section, doc: DocFile) {
  if (!confirm(`Delete "${doc.title || doc.idShort}" (${doc.fileName})? This cannot be undone.`)) return;
  doc._deleting = true;
  try {
    const encodedSmId = b64url(section.submodelId);
    await fetch(`${BASYX}/submodels/${encodedSmId}/submodel-elements/${doc.idShort}`, { method: 'DELETE' });
    await fetch(`${BASYX}/submodels/${encodedSmId}/submodel-elements/${doc.idShort}_Meta`, { method: 'DELETE' });
    section.files = section.files.filter(f => f.idShort !== doc.idShort);
  } catch {
    doc._deleting = false;
  }
}

async function loadDocuments() {
  loading.value = true;
  fetchError.value = '';
  allSections.value = [];

  try {
    const sections: Section[] = [];

    if (props.machinerySmId) {
      sections.push({
        label: 'Machinery — HandoverDocumentation',
        submodelId: props.machinerySmId,
        files: await fetchSubmodelFiles(props.machinerySmId),
      });
    }

    if (props.processAreaSmId) {
      sections.push({
        label: 'Process Area — HandoverDocumentation',
        submodelId: props.processAreaSmId,
        files: await fetchSubmodelFiles(props.processAreaSmId),
      });
    }

    if (props.maintenanceSmId) {
      sections.push({
        label: 'Maintenance',
        submodelId: props.maintenanceSmId,
        files: await fetchSubmodelFiles(props.maintenanceSmId),
      });
    }

    for (const sku of props.skuList) {
      const bomId = `https://tiemaccorporation.com/ids/Submodel/BOM_${sku}_${props.companyId}_${props.simName}`;
      sections.push({
        label: `BOM — SKU: ${sku}`,
        submodelId: bomId,
        files: await fetchSubmodelFiles(bomId),
      });
    }

    allSections.value = sections;
  } catch (err: any) {
    fetchError.value = 'Failed to load documents. Please try again.';
  } finally {
    loading.value = false;
  }
}

watch(() => props.show, (val) => {
  if (val) loadDocuments();
}, { immediate: true });
</script>
