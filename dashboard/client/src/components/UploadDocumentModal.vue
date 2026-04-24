<template>
  <div v-if="show" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60" @click.self="$emit('close')">
    <div
      class="cards rounded-lg shadow-xl p-8 w-full max-w-xl space-y-5 max-h-[90vh] overflow-y-auto"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <!-- Header -->
      <div class="flex justify-between items-center">
        <h2 class="text-xl font-bold text-white">Upload Document</h2>
        <button @click="$emit('close')" class="text-gray-400 hover:text-white">
          <XMarkIcon class="w-6 h-6" />
        </button>
      </div>

      <!-- Target path (read-only) -->
      <div class="bg-black/30 rounded px-3 py-2 text-xs text-gray-400 space-y-0.5">
        <div><span class="text-gray-500">Simulation:</span> {{ simulationName }}</div>
        <div v-if="resolvedTarget">
          <span class="text-gray-500">Target submodel:</span>
          <span class="text-orange-400 ml-1">{{ resolvedTargetLabel }}</span>
        </div>
      </div>

      <!-- Row 1: Document Type + Upload Target -->
      <div class="grid grid-cols-2 gap-4">
        <div class="space-y-1">
          <label class="text-sm font-medium text-gray-300">Document Type <span class="text-red-400">*</span></label>
          <select v-model="docType" @change="autoSetTarget" class="input-field py-2 px-3 rounded-md w-full">
            <option value="" disabled>Select type</option>
            <option v-for="opt in DOC_TYPES" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
        </div>
        <!-- SKU selector — shown only when BOM type is selected -->
        <div v-if="isBomType && skuList.length > 0" class="space-y-1">
          <label class="text-sm font-medium text-gray-300">SKU <span class="text-red-400">*</span></label>
          <select v-model="selectedSku" class="input-field py-2 px-3 rounded-md w-full">
            <option value="" disabled>Select SKU</option>
            <option v-for="sku in skuList" :key="sku" :value="sku">{{ sku }}</option>
          </select>
        </div>
        <!-- Target selector — shown for non-BOM types when both targets exist -->
        <div v-else-if="!isBomType && machinerySmId && processAreaSmId" class="space-y-1">
          <label class="text-sm font-medium text-gray-300">Upload Target <span class="text-red-400">*</span></label>
          <select v-model="target" class="input-field py-2 px-3 rounded-md w-full">
            <option value="machinery">Machinery AAS</option>
            <option value="processArea">Process Area AAS</option>
          </select>
        </div>
      </div>

      <!-- Row 2: Document Title + Version -->
      <div class="grid grid-cols-2 gap-4">
        <div class="space-y-1">
          <label class="text-sm font-medium text-gray-300">Document Title <span class="text-red-400">*</span></label>
          <input
            v-model="docTitle"
            type="text"
            placeholder="e.g. Conveyor Belt Manual v2"
            class="input-field py-2 px-3 rounded-md w-full"
          />
        </div>
        <div class="space-y-1">
          <label class="text-sm font-medium text-gray-300">Revision / Version</label>
          <input
            v-model="docVersion"
            type="text"
            placeholder="e.g. v1.0"
            class="input-field py-2 px-3 rounded-md w-full"
          />
        </div>
      </div>

      <!-- Row 3: Effective Date + Vendor/Source -->
      <div class="grid grid-cols-2 gap-4">
        <div class="space-y-1">
          <label class="text-sm font-medium text-gray-300">Effective Date</label>
          <input
            v-model="effectiveDate"
            type="date"
            class="input-field py-2 px-3 rounded-md w-full"
          />
        </div>
        <div class="space-y-1">
          <label class="text-sm font-medium text-gray-300">Vendor / Source</label>
          <input
            v-model="vendor"
            type="text"
            placeholder="e.g. Siemens"
            class="input-field py-2 px-3 rounded-md w-full"
          />
        </div>
      </div>

      <!-- Description -->
      <div class="space-y-1">
        <label class="text-sm font-medium text-gray-300">Description</label>
        <textarea
          v-model="description"
          rows="2"
          placeholder="Optional — briefly describe this document"
          class="input-field py-2 px-3 rounded-md w-full resize-none"
        />
      </div>

      <!-- Tags -->
      <div class="space-y-1">
        <label class="text-sm font-medium text-gray-300">Tags <span class="text-gray-500 text-xs">(comma-separated)</span></label>
        <input
          v-model="tags"
          type="text"
          placeholder="e.g. safety, inspection, 2025"
          class="input-field py-2 px-3 rounded-md w-full"
        />
      </div>

      <!-- File Drop Zone -->
      <div class="space-y-1">
        <label class="text-sm font-medium text-gray-300">File <span class="text-red-400">*</span></label>
        <div
          :class="[
            'border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-colors',
            dragging ? 'border-orange-500 bg-orange-500/10' : 'border-gray-600 hover:border-gray-400'
          ]"
          @click="fileInput?.click()"
        >
          <input
            ref="fileInput"
            type="file"
            class="hidden"
            accept="application/pdf,image/*,.xlsx,.docx,.xls,.doc,.dwg,.dxf,.step,.stp,.iges,.igs,.stl"
            @change="onFileChange"
          />
          <div v-if="!selectedFile">
            <ArrowUpTrayIcon class="w-8 h-8 mx-auto text-gray-500 mb-2" />
            <p class="text-sm text-gray-400">Drag & drop or <span class="text-orange-400">browse</span></p>
            <p class="text-xs text-gray-500 mt-1">PDF, images, Office docs, CAD files — up to 50 MB</p>
          </div>
          <div v-else class="space-y-1">
            <DocumentIcon class="w-8 h-8 mx-auto text-orange-400 mb-1" />
            <p class="text-sm text-white font-medium">{{ selectedFile.name }}</p>
            <p class="text-xs text-gray-400">{{ formatSize(selectedFile.size) }} · {{ detectedContentType }}</p>
            <button @click.stop="selectedFile = null" class="text-xs text-red-400 hover:text-red-300 mt-1">Remove</button>
          </div>
        </div>
      </div>

      <!-- Content Type Override (for CAD/unusual files) -->
      <div v-if="selectedFile && showContentTypeOverride" class="space-y-1">
        <label class="text-sm font-medium text-gray-300">Content Type Override <span class="text-gray-500 text-xs">(admin — correct if browser misidentifies)</span></label>
        <input
          v-model="contentTypeOverride"
          type="text"
          :placeholder="detectedContentType"
          class="input-field py-2 px-3 rounded-md w-full font-mono text-xs"
        />
      </div>
      <button
        v-if="selectedFile"
        @click="showContentTypeOverride = !showContentTypeOverride"
        class="text-xs text-gray-500 hover:text-gray-300 -mt-3"
      >
        {{ showContentTypeOverride ? 'Hide' : 'Override content type' }}
      </button>

      <!-- Error / Success -->
      <p v-if="errorMsg" class="text-sm text-red-400">{{ errorMsg }}</p>
      <p v-if="successMsg" class="text-sm text-green-400">{{ successMsg }}</p>

      <!-- Target resolution warning — shown when submodel ID cannot be computed -->
      <p v-if="docType && !resolvedTarget && !isBomType" class="text-sm text-yellow-400">
        ⚠ Cannot resolve upload target — simulation is missing company or name data.
      </p>
      <p v-if="isBomType && !selectedSku" class="text-sm text-yellow-400">
        ⚠ Please select a SKU to upload a BOM document.
      </p>

      <!-- Actions -->
      <div class="flex justify-end gap-3 pt-2">
        <button @click="$emit('close')" class="text-gray-400 hover:text-white text-sm px-4 py-2 rounded">Cancel</button>
        <button
          @click="upload"
          :disabled="uploading || !docType || !selectedFile || !docTitle || !resolvedTarget"
          class="bg-orange-600 hover:bg-orange-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold px-5 py-2 rounded"
        >
          {{ uploading ? 'Uploading…' : 'Upload' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { XMarkIcon, ArrowUpTrayIcon, DocumentIcon } from '@heroicons/vue/24/outline';
import axios from 'axios';

const props = defineProps<{
  show: boolean;
  simulationName: string;
  machinerySmId: string | null;
  processAreaSmId: string | null;
  maintenanceSmId: string | null;
  uploadedBy: string;
  skuList: string[];
  companyId: string;
  simName: string;
}>();

defineEmits<{ (e: 'close'): void }>();

// Document type definitions with routing info
// route: 'handover' | 'maintenance' | 'bom'
// defaultTarget: 'machinery' | 'processArea'
const DOC_TYPES = [
  { label: 'Operating Manual',  value: 'OperatingManual',  route: 'handover',     defaultTarget: 'machinery' },
  { label: 'Safety Data Sheet', value: 'SafetyDataSheet',  route: 'handover',     defaultTarget: 'machinery' },
  { label: 'Certification',     value: 'Certifications',   route: 'handover',     defaultTarget: 'machinery' },
  { label: 'Drawing / CAD',     value: 'Drawings',         route: 'handover',     defaultTarget: 'machinery' },
  { label: 'SOP',               value: 'SOP',              route: 'handover',     defaultTarget: 'machinery' },
  { label: 'Maintenance',       value: 'MaintenanceDoc',   route: 'maintenance',  defaultTarget: 'machinery' },
  { label: 'BOM',               value: 'BOMSourceFile',    route: 'bom',          defaultTarget: 'machinery' },
  { label: 'Vendor Manual',     value: 'VendorManual',     route: 'handover',     defaultTarget: 'machinery' },
  { label: 'Other',             value: 'Other',            route: 'handover',     defaultTarget: 'machinery' },
];

// Form state
const docType     = ref('');
const target      = ref<'machinery' | 'processArea'>('machinery');
const selectedSku = ref('');
const docTitle    = ref('');
const docVersion  = ref('');
const effectiveDate = ref('');
const vendor      = ref('');
const description = ref('');
const tags        = ref('');

// File state
const fileInput   = ref<HTMLInputElement | null>(null);
const selectedFile = ref<File | null>(null);
const dragging    = ref(false);
const showContentTypeOverride = ref(false);
const contentTypeOverride = ref('');

// UX state
const uploading   = ref(false);
const errorMsg    = ref('');
const successMsg  = ref('');

// Detected content type from the selected file
const detectedContentType = computed(() => {
  if (!selectedFile.value) return '';
  return selectedFile.value.type || 'application/octet-stream';
});

const effectiveContentType = computed(() =>
  contentTypeOverride.value.trim() || detectedContentType.value
);

const isBomType = computed(() => {
  const type = DOC_TYPES.find(t => t.value === docType.value);
  return type?.route === 'bom';
});

// Auto-set target based on doc type routing rule
function autoSetTarget() {
  const type = DOC_TYPES.find(t => t.value === docType.value);
  if (type) target.value = type.defaultTarget as 'machinery' | 'processArea';
}

// Resolved submodel ID based on doc type route + target
const resolvedTarget = computed(() => {
  const type = DOC_TYPES.find(t => t.value === docType.value);
  if (!type) return null;

  if (type.route === 'maintenance') return props.maintenanceSmId || props.machinerySmId;
  if (type.route === 'bom') {
    // Each SKU has its own BOM submodel — ID is BOM_{skuId}_{companyId}_{simName}
    if (selectedSku.value && props.companyId && props.simName) {
      return `https://tiemaccorporation.com/ids/Submodel/BOM_${selectedSku.value}_${props.companyId}_${props.simName}`;
    }
    return null;
  }

  // handover
  return target.value === 'processArea' ? props.processAreaSmId : props.machinerySmId;
});

const resolvedTargetLabel = computed(() => {
  const type = DOC_TYPES.find(t => t.value === docType.value);
  if (!type) return '';
  if (type.route === 'maintenance') return 'Maintenance submodel (Machinery AAS)';
  if (type.route === 'bom') return selectedSku.value ? `BOM submodel for SKU: ${selectedSku.value}` : 'Select a SKU above';
  return target.value === 'processArea'
    ? 'HandoverDocumentation (Process Area AAS)'
    : 'HandoverDocumentation (Machinery AAS)';
});

// File input handlers
function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  setFile(file);
}

function onDrop(e: DragEvent) {
  dragging.value = false;
  const file = e.dataTransfer?.files?.[0] ?? null;
  setFile(file);
}

function setFile(file: File | null) {
  selectedFile.value = file;
  contentTypeOverride.value = '';
  showContentTypeOverride.value = false;
  errorMsg.value = '';
  successMsg.value = '';
}

// Reset the form after successful upload
function resetForm() {
  docType.value = '';
  selectedSku.value = '';
  docTitle.value = '';
  docVersion.value = '';
  effectiveDate.value = '';
  vendor.value = '';
  description.value = '';
  tags.value = '';
  selectedFile.value = null;
  contentTypeOverride.value = '';
  showContentTypeOverride.value = false;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

// Reset messages when modal is opened
watch(() => props.show, (val) => {
  if (val) { errorMsg.value = ''; successMsg.value = ''; }
});

async function upload() {
  console.log('[UploadModal] upload() called', {
    docType: docType.value,
    docTitle: docTitle.value,
    resolvedTarget: resolvedTarget.value,
    selectedFile: selectedFile.value?.name,
    machinerySmId: props.machinerySmId,
    companyId: props.companyId,
    simName: props.simName,
  });
  if (!selectedFile.value || !docType.value || !docTitle.value || !resolvedTarget.value) {
    console.warn('[UploadModal] early return — missing:', {
      file: !selectedFile.value,
      docType: !docType.value,
      docTitle: !docTitle.value,
      resolvedTarget: !resolvedTarget.value,
    });
    return;
  }

  uploading.value = true;
  errorMsg.value = '';
  successMsg.value = '';

  // BaSyx scaffold expects BOM file element idShort = "SourceFile"
  // while the UI docType enum uses "BOMSourceFile".
  const baasIdShort = docType.value === 'BOMSourceFile' ? 'SourceFile' : docType.value;

  const formData = new FormData();
  formData.append('file', selectedFile.value);
  formData.append('submodelId', resolvedTarget.value);
  formData.append('idShort', baasIdShort);
  formData.append('contentType', effectiveContentType.value);
  // Metadata
  formData.append('docTitle', docTitle.value);
  formData.append('docVersion', docVersion.value);
  formData.append('effectiveDate', effectiveDate.value);
  formData.append('vendor', vendor.value);
  formData.append('description', description.value);
  formData.append('tags', tags.value);
  formData.append('uploadedBy', props.uploadedBy || '');

  try {
    await axios.post('https://client.tiemac.com/api/uploaddocument', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
    successMsg.value = 'Document uploaded successfully.';
    resetForm();
  } catch (err: any) {
    errorMsg.value = err?.response?.data?.message || 'Upload failed. Please try again.';
  } finally {
    uploading.value = false;
  }
}
</script>
