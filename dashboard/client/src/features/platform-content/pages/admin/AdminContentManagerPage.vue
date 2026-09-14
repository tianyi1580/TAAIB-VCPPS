<template>
  <div class="cms-admin-host min-w-0 space-y-4">
    <div v-if="loading" class="text-sm text-gray-400">Loading content administration…</div>

    <div
      v-else-if="fatalError"
      class="text-sm rounded p-3 bg-red-900/30 border border-red-700 text-red-300 space-y-2"
    >
      <p class="font-medium">Content administration could not be loaded.</p>
      <p>{{ fatalError }}</p>
      <button type="button" class="px-3 py-1 bg-gray-700 rounded text-sm hover:bg-gray-600" @click="load">
        Retry
      </button>
    </div>

    <template v-else-if="bundle">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex flex-wrap gap-2 text-xs">
          <span class="px-2 py-1 rounded border border-gray-600 bg-gray-800 text-gray-300">
            Draft v{{ draftVersion }}
          </span>
          <span class="px-2 py-1 rounded border border-gray-600 bg-gray-800 text-gray-300">
            Published v{{ bundle.publishedVersion }}
          </span>
          <span
            v-if="syncLabel"
            class="px-2 py-1 rounded border"
            :class="syncLabelClass"
          >
            {{ syncLabel }}
          </span>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            v-if="canWrite"
            type="button"
            class="px-3 py-1 text-sm bg-[#ECBE41] text-black rounded font-medium hover:bg-yellow-400 disabled:opacity-50"
            :disabled="busy"
            @click="publishAll"
          >
            Publish all core content
          </button>
          <button
            v-if="canWrite"
            type="button"
            class="px-3 py-1 text-sm rounded border border-red-800 text-red-300 hover:bg-red-900/20 disabled:opacity-50"
            :disabled="busy"
            @click="resetAllDrafts"
          >
            Reset all drafts to seed
          </button>
        </div>
      </div>

      <div class="flex flex-wrap gap-1 border-b border-gray-700 pb-3">
        <button
          v-for="tab in modeTabs"
          :key="tab.id"
          type="button"
          class="px-4 py-1.5 rounded text-sm font-medium"
          :class="mode === tab.id ? 'bg-[#ECBE41] text-black' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'"
          @click="mode = tab.id"
        >
          {{ tab.label }}
        </button>
      </div>

      <div v-if="mode === 'pages'" class="flex flex-wrap gap-1">
        <button
          v-for="page in pageChoices"
          :key="page.slug"
          type="button"
          class="px-3 py-1.5 rounded text-sm border"
          :class="selectedSlug === page.slug
            ? 'bg-[#ECBE41]/15 border-[#ECBE41]/60 text-[#ECBE41]'
            : 'bg-gray-800 border-gray-700 text-gray-300 hover:bg-gray-700'"
          @click="selectPage(page.slug)"
        >
          {{ page.label }}
        </button>
      </div>

      <div
        v-if="mode === 'pages' && workingPage"
        class="flex flex-wrap items-center justify-between gap-3 rounded border border-gray-700 bg-gray-800/60 p-3"
      >
        <div class="min-w-0">
          <p class="font-medium text-gray-100 truncate">{{ workingPage.title }}</p>
          <p class="text-xs text-gray-400">{{ pageChoices.find((p) => p.slug === selectedSlug)?.caption }}</p>
        </div>
        <div class="flex flex-wrap gap-2 justify-end">
          <button
            type="button"
            class="px-3 py-1 text-sm bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-50"
            :disabled="!canWrite || busy"
            @click="revertPage"
          >
            Revert draft
          </button>
          <button
            type="button"
            class="px-3 py-1 text-sm bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-50"
            :disabled="!canWrite || busy || !isDirty"
            @click="savePageDraft"
          >
            Save draft
          </button>
          <button
            type="button"
            class="px-3 py-1 text-sm bg-[#ECBE41] text-black rounded font-medium hover:bg-yellow-400 disabled:opacity-50"
            :disabled="!canWrite || busy"
            @click="publishPage"
          >
            Publish
          </button>
        </div>
      </div>

      <div
        v-else-if="mode === 'navigation'"
        class="flex flex-wrap items-center justify-between gap-3 rounded border border-gray-700 bg-gray-800/60 p-3"
      >
        <div>
          <p class="font-medium text-gray-100">Sidebar navigation draft</p>
          <p class="text-xs text-gray-400">Labels and order are CMS-managed; route IDs remain stable.</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="px-3 py-1 text-sm bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-50"
            :disabled="!canWrite || busy"
            @click="revertNavigation"
          >
            Revert draft
          </button>
          <button
            type="button"
            class="px-3 py-1 text-sm bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-50"
            :disabled="!canWrite || busy || !navigationDirty"
            @click="saveNavigation"
          >
            Save draft
          </button>
          <button
            type="button"
            class="px-3 py-1 text-sm bg-[#ECBE41] text-black rounded font-medium hover:bg-yellow-400 disabled:opacity-50"
            :disabled="!canWrite || busy"
            @click="publishNavigation"
          >
            Publish
          </button>
        </div>
      </div>

      <div
        v-else-if="mode === 'brand'"
        class="flex flex-wrap items-center justify-between gap-3 rounded border border-gray-700 bg-gray-800/60 p-3"
      >
        <div>
          <p class="font-medium text-gray-100">Global platform brand</p>
          <p class="text-xs text-gray-400">Logo, name, tagline, and owner text shared across content landing pages.</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="px-3 py-1 text-sm bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-50"
            :disabled="!canWrite || busy"
            @click="revertBrand"
          >
            Revert draft
          </button>
          <button
            type="button"
            class="px-3 py-1 text-sm bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-50"
            :disabled="!canWrite || busy || !brandDirty"
            @click="saveBrand"
          >
            Save draft
          </button>
          <button
            type="button"
            class="px-3 py-1 text-sm bg-[#ECBE41] text-black rounded font-medium hover:bg-yellow-400 disabled:opacity-50"
            :disabled="!canWrite || busy"
            @click="publishBrand"
          >
            Publish
          </button>
        </div>
      </div>

      <div
        v-else-if="mode === 'industry_explorer'"
        class="flex flex-wrap items-center justify-between gap-3 rounded border border-gray-700 bg-gray-800/60 p-3"
      >
        <div>
          <p class="font-medium text-gray-100">Industry Explorer global copy</p>
          <p class="text-xs text-gray-400">
            Start Here headings, fallback panels, guide steps, and status messages. Starter-specific content stays in Industry Starters.
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="px-3 py-1 text-sm bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-50"
            :disabled="!canWrite || busy"
            @click="revertIndustryExplorer"
          >
            Revert draft
          </button>
          <button
            type="button"
            class="px-3 py-1 text-sm bg-gray-700 rounded hover:bg-gray-600 disabled:opacity-50"
            :disabled="!canWrite || busy || !explorerDirty"
            @click="saveIndustryExplorer"
          >
            Save draft
          </button>
          <button
            type="button"
            class="px-3 py-1 text-sm bg-[#ECBE41] text-black rounded font-medium hover:bg-yellow-400 disabled:opacity-50"
            :disabled="!canWrite || busy"
            @click="publishIndustryExplorer"
          >
            Publish
          </button>
        </div>
      </div>

      <div v-if="mode === 'pages' && workingPage" class="space-y-4">
        <div class="rounded border border-gray-700 bg-gray-800/40 p-4">
          <PageEditor v-model="workingPage" :disabled="!canWrite" />
        </div>

        <details class="rounded border border-gray-700 bg-gray-800/40 overflow-hidden">
          <summary class="px-4 py-3 cursor-pointer text-sm font-medium text-[#ECBE41] hover:bg-gray-800/80">
            Live preview — draft rendering
          </summary>
          <div class="border-t border-gray-700 overflow-auto max-h-[70vh] bg-[#f4f7fa]">
            <ContentLandingPage :page="workingPage" :brand="bundle.draft.brand" />
          </div>
        </details>
      </div>

      <div v-else-if="mode === 'navigation'" class="rounded border border-gray-700 bg-gray-800/40 p-4">
        <NavigationEditor v-model="workingNavigation" :disabled="!canWrite" />
      </div>

      <div v-else-if="mode === 'brand'" class="rounded border border-gray-700 bg-gray-800/40 p-4">
        <BrandEditor v-if="workingBrand" v-model="workingBrand" :disabled="!canWrite" />
      </div>

      <div v-else-if="mode === 'industry_explorer'" class="rounded border border-gray-700 bg-gray-800/40 p-4">
        <IndustryExplorerEditor v-if="workingExplorer" v-model="workingExplorer" :disabled="!canWrite" />
      </div>

      <div v-else class="overflow-x-auto rounded border border-gray-700">
        <table class="w-full text-sm">
          <thead class="bg-gray-800 text-gray-400">
            <tr>
              <th class="p-2 text-left">Time</th>
              <th class="p-2 text-left">Kind</th>
              <th class="p-2 text-left">Actor</th>
              <th class="p-2 text-left">Action</th>
              <th class="p-2 text-left">Subject</th>
              <th class="p-2 text-left">Detail</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="event in bundle.audit" :key="event.id" class="border-t border-gray-700">
              <td class="p-2 text-xs text-gray-400 whitespace-nowrap">{{ formatDate(event.at) }}</td>
              <td class="p-2">
                <span
                  class="px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wide"
                  :class="event.kind === 'publish'
                    ? 'bg-green-900/40 text-green-300 border border-green-800'
                    : 'bg-gray-900/60 text-gray-300 border border-gray-700'"
                >
                  {{ event.kind === 'publish' ? 'Publish' : 'Activity' }}
                </span>
              </td>
              <td class="p-2">{{ event.actor }}</td>
              <td class="p-2 font-mono text-xs">{{ event.action }}</td>
              <td class="p-2">{{ event.subject }}</td>
              <td class="p-2 text-gray-400">{{ event.detail }}</td>
            </tr>
            <tr v-if="!bundle.audit.length">
              <td colspan="6" class="p-3 text-sm text-gray-500">No content actions recorded yet.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import ContentLandingPage from '../../components/ContentLandingPage.vue';
import PageEditor from './components/PageEditor.vue';
import NavigationEditor from './components/NavigationEditor.vue';
import BrandEditor from './components/BrandEditor.vue';
import IndustryExplorerEditor from './components/IndustryExplorerEditor.vue';
import { contentApi } from '../../services/apiClient.js';

const props = defineProps({
  canWrite: { type: Boolean, default: true },
});

const emit = defineEmits(['flash']);

const loading = ref(true);
const busy = ref(false);
const fatalError = ref('');
const bundle = ref(null);
const draftVersion = ref(0);
const mode = ref('pages');
const selectedSlug = ref('erp');
const workingPage = ref(null);
const savedPageSnapshot = ref('');
const workingNavigation = ref([]);
const savedNavigationSnapshot = ref('');
const workingBrand = ref(null);
const savedBrandSnapshot = ref('');
const workingExplorer = ref(null);
const savedExplorerSnapshot = ref('');

const modeTabs = [
  { id: 'pages', label: 'Page content' },
  { id: 'navigation', label: 'Navigation' },
  { id: 'brand', label: 'Brand' },
  { id: 'industry_explorer', label: 'Industry Explorer' },
  { id: 'audit', label: 'Audit' },
];

const pageChoices = [
  { slug: 'erp', label: 'ERP', caption: 'Business Operating Reality' },
  { slug: 'isg', label: 'ISG', caption: 'Scenario planning' },
  { slug: 'smart-manufacturing', label: 'Smart Manufacturing', caption: 'Plant Operating Reality' },
];

const isDirty = computed(() => workingPage.value && JSON.stringify(workingPage.value) !== savedPageSnapshot.value);
const navigationDirty = computed(() => JSON.stringify(workingNavigation.value) !== savedNavigationSnapshot.value);
const brandDirty = computed(() => workingBrand.value && JSON.stringify(workingBrand.value) !== savedBrandSnapshot.value);
const explorerDirty = computed(() => workingExplorer.value && JSON.stringify(workingExplorer.value) !== savedExplorerSnapshot.value);

const syncLabel = computed(() => {
  if (mode.value === 'pages') {
    if (isDirty.value) return 'Unsaved page changes';
    return 'Page draft synchronized';
  }
  if (mode.value === 'navigation') {
    if (navigationDirty.value) return 'Unsaved navigation changes';
    return 'Navigation draft synchronized';
  }
  if (mode.value === 'brand') {
    if (brandDirty.value) return 'Unsaved brand changes';
    return 'Brand draft synchronized';
  }
  if (mode.value === 'industry_explorer') {
    if (explorerDirty.value) return 'Unsaved explorer changes';
    return 'Explorer draft synchronized';
  }
  return '';
});

const syncLabelClass = computed(() => {
  if (syncLabel.value.startsWith('Unsaved')) {
    return 'border-amber-700 bg-amber-900/30 text-amber-200';
  }
  return 'border-green-800 bg-green-900/20 text-green-300';
});

function clone(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

function selectPage(slug) {
  if (isDirty.value && !window.confirm('Discard unsaved browser changes and switch pages?')) return;
  selectedSlug.value = slug;
  workingPage.value = clone(bundle.value.draft.pages[slug]);
  savedPageSnapshot.value = JSON.stringify(workingPage.value);
}

function syncNavigationFromBundle() {
  workingNavigation.value = clone(bundle.value.draft.navigation);
  savedNavigationSnapshot.value = JSON.stringify(workingNavigation.value);
}

function syncBrandFromBundle() {
  workingBrand.value = clone(bundle.value.draft.brand);
  savedBrandSnapshot.value = JSON.stringify(workingBrand.value);
}

function syncExplorerFromBundle() {
  workingExplorer.value = clone(bundle.value.draft.industryExplorer);
  savedExplorerSnapshot.value = JSON.stringify(workingExplorer.value);
}

async function load() {
  loading.value = true;
  fatalError.value = '';
  try {
    bundle.value = await contentApi.getAdminBundle();
    draftVersion.value = bundle.value.draftVersion;
    workingPage.value = clone(bundle.value.draft.pages[selectedSlug.value] || bundle.value.draft.pages.erp);
    selectedSlug.value = workingPage.value.slug;
    savedPageSnapshot.value = JSON.stringify(workingPage.value);
    syncNavigationFromBundle();
    syncBrandFromBundle();
    syncExplorerFromBundle();
  } catch (error) {
    fatalError.value = error.message;
  } finally {
    loading.value = false;
  }
}

function notify(type, text) {
  emit('flash', { message: text, type: type === 'success' ? 'ok' : 'err' });
}

async function run(operation, successText) {
  busy.value = true;
  try {
    const result = await operation();
    if (result?.draftVersion) draftVersion.value = result.draftVersion;
    notify('success', successText);
    return result;
  } catch (error) {
    if (error.status === 409) {
      notify('error', 'Another administrator changed the draft. Reloading the latest content.');
      await load();
    } else {
      notify('error', error.message || 'The content action failed.');
    }
    throw error;
  } finally {
    busy.value = false;
  }
}

async function savePageDraft() {
  if (!props.canWrite) return null;
  try {
    const result = await run(
      () => contentApi.saveDraftPage(selectedSlug.value, workingPage.value, draftVersion.value),
      'Draft page saved.',
    );
    bundle.value.draft.pages[selectedSlug.value] = clone(result.page);
    savedPageSnapshot.value = JSON.stringify(workingPage.value);
    return result;
  } catch {
    return null;
  }
}

async function publishPage() {
  if (!props.canWrite) return;
  try {
    if (isDirty.value) {
      const saved = await savePageDraft();
      if (!saved) return;
    }
    await run(
      () => contentApi.publishPage(selectedSlug.value, draftVersion.value),
      'Page published.',
    );
    await load();
  } catch {
    // Error already surfaced.
  }
}

async function revertPage() {
  if (!props.canWrite) return;
  if (!window.confirm('Replace this draft with the currently published page?')) return;
  try {
    const result = await run(
      () => contentApi.revertPage(selectedSlug.value, draftVersion.value),
      'Draft restored from published content.',
    );
    bundle.value.draft.pages[selectedSlug.value] = clone(result.page);
    workingPage.value = clone(result.page);
    savedPageSnapshot.value = JSON.stringify(workingPage.value);
  } catch {
    // Error already surfaced.
  }
}

async function saveNavigation() {
  if (!props.canWrite) return null;
  try {
    const result = await run(
      () => contentApi.saveDraftNavigation(workingNavigation.value, draftVersion.value),
      'Navigation draft saved.',
    );
    bundle.value.draft.navigation = clone(result.navigation);
    savedNavigationSnapshot.value = JSON.stringify(workingNavigation.value);
    return result;
  } catch {
    return null;
  }
}

async function publishNavigation() {
  if (!props.canWrite) return;
  try {
    if (navigationDirty.value) {
      const saved = await saveNavigation();
      if (!saved) return;
    }
    await run(
      () => contentApi.publishNavigation(draftVersion.value),
      'Navigation published.',
    );
    await load();
  } catch {
    // Error already surfaced.
  }
}

async function revertNavigation() {
  if (!props.canWrite) return;
  if (!window.confirm('Replace the navigation draft with the currently published copy?')) return;
  try {
    const result = await run(
      () => contentApi.revertNavigation(draftVersion.value),
      'Navigation draft restored from published content.',
    );
    bundle.value.draft.navigation = clone(result.navigation);
    workingNavigation.value = clone(result.navigation);
    savedNavigationSnapshot.value = JSON.stringify(workingNavigation.value);
  } catch {
    // Error already surfaced.
  }
}

async function saveBrand() {
  if (!props.canWrite) return null;
  try {
    const result = await run(
      () => contentApi.saveDraftBrand(workingBrand.value, draftVersion.value),
      'Brand draft saved.',
    );
    bundle.value.draft.brand = clone(result.brand);
    savedBrandSnapshot.value = JSON.stringify(workingBrand.value);
    return result;
  } catch {
    return null;
  }
}

async function publishBrand() {
  if (!props.canWrite) return;
  try {
    if (brandDirty.value) {
      const saved = await saveBrand();
      if (!saved) return;
    }
    await run(
      () => contentApi.publishBrand(draftVersion.value),
      'Brand published.',
    );
    await load();
  } catch {
    // Error already surfaced.
  }
}

async function revertBrand() {
  if (!props.canWrite) return;
  if (!window.confirm('Replace the brand draft with the currently published copy?')) return;
  try {
    const result = await run(
      () => contentApi.revertBrand(draftVersion.value),
      'Brand draft restored from published content.',
    );
    bundle.value.draft.brand = clone(result.brand);
    workingBrand.value = clone(result.brand);
    savedBrandSnapshot.value = JSON.stringify(workingBrand.value);
  } catch {
    // Error already surfaced.
  }
}

async function publishAll() {
  if (!props.canWrite) return;
  if (!window.confirm('Publish navigation, brand, ERP, ISG, and Smart Manufacturing from the current drafts?')) return;
  try {
    if (isDirty.value) {
      const saved = await savePageDraft();
      if (!saved) return;
    }
    if (navigationDirty.value) {
      const saved = await saveNavigation();
      if (!saved) return;
    }
    if (brandDirty.value) {
      const saved = await saveBrand();
      if (!saved) return;
    }
    await run(
      () => contentApi.publishAll(draftVersion.value),
      'Navigation, brand, and core pages published.',
    );
    await load();
  } catch {
    // Error already surfaced.
  }
}

async function saveIndustryExplorer() {
  if (!props.canWrite) return null;
  try {
    const result = await run(
      () => contentApi.saveDraftIndustryExplorer(workingExplorer.value, draftVersion.value),
      'Industry Explorer draft saved.',
    );
    bundle.value.draft.industryExplorer = clone(result.industryExplorer);
    savedExplorerSnapshot.value = JSON.stringify(workingExplorer.value);
    return result;
  } catch {
    return null;
  }
}

async function publishIndustryExplorer() {
  if (!props.canWrite) return;
  try {
    if (explorerDirty.value) {
      const saved = await saveIndustryExplorer();
      if (!saved) return;
    }
    await run(
      () => contentApi.publishIndustryExplorer(draftVersion.value),
      'Industry Explorer content published.',
    );
    await load();
  } catch {
    // Error already surfaced.
  }
}

async function revertIndustryExplorer() {
  if (!props.canWrite) return;
  if (!window.confirm('Replace the Industry Explorer draft with the currently published copy?')) return;
  try {
    const result = await run(
      () => contentApi.revertIndustryExplorer(draftVersion.value),
      'Industry Explorer draft restored from published content.',
    );
    bundle.value.draft.industryExplorer = clone(result.industryExplorer);
    workingExplorer.value = clone(result.industryExplorer);
    savedExplorerSnapshot.value = JSON.stringify(workingExplorer.value);
  } catch {
    // Error already surfaced.
  }
}

async function resetAllDrafts() {
  if (!props.canWrite) return;
  if (!window.confirm('Restore ALL draft pages and navigation to the controlled seed? Published content will not change.')) return;
  try {
    await run(
      () => contentApi.resetDraftToSeed(draftVersion.value),
      'All drafts restored to the controlled seed.',
    );
    await load();
  } catch {
    // Error already surfaced.
  }
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

defineExpose({ load });

onMounted(load);
</script>

<style scoped>
.cms-admin-host :deep(.admin-editor-section),
.cms-admin-host :deep(.navigation-editor),
.cms-admin-host :deep(.admin-explorer-editor),
.cms-admin-host :deep(.admin-card-editor) {
  background: transparent;
  border: 0;
  padding: 0;
  box-shadow: none;
}

.cms-admin-host :deep(.admin-section-heading h2),
.cms-admin-host :deep(.admin-subsection h3) {
  color: #ecbe41;
  font-size: 0.95rem;
  font-weight: 600;
}

.cms-admin-host :deep(.admin-kicker) {
  color: rgb(94 234 212);
  font-size: 10px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.cms-admin-host :deep(.admin-section-heading p),
.cms-admin-host :deep(.admin-form-grid label),
.cms-admin-host :deep(.admin-field-block),
.cms-admin-host :deep(.admin-field),
.cms-admin-host :deep(.admin-repeat-row label),
.cms-admin-host :deep(.admin-nav-child-row label),
.cms-admin-host :deep(.admin-color-grid label),
.cms-admin-host :deep(.admin-form-grid small) {
  color: rgb(156 163 175);
}

.cms-admin-host :deep(.admin-form-grid label:not(.admin-toggle-field)),
.cms-admin-host :deep(.admin-field-block),
.cms-admin-host :deep(.admin-field),
.cms-admin-host :deep(.admin-repeat-row label),
.cms-admin-host :deep(.admin-nav-child-row label),
.cms-admin-host :deep(.admin-color-grid label) {
  display: grid;
  gap: 0.375rem;
  align-content: start;
}

.cms-admin-host :deep(.admin-form-grid input:not([type='checkbox']):not([type='color'])),
.cms-admin-host :deep(.admin-form-grid select),
.cms-admin-host :deep(.admin-form-grid textarea),
.cms-admin-host :deep(.admin-field-block input:not([type='checkbox']):not([type='color'])),
.cms-admin-host :deep(.admin-field-block textarea),
.cms-admin-host :deep(.admin-field input:not([type='checkbox'])),
.cms-admin-host :deep(.admin-field textarea),
.cms-admin-host :deep(.admin-repeat-row input:not([type='checkbox'])),
.cms-admin-host :deep(.admin-nav-child-row input:not([type='checkbox'])),
.cms-admin-host :deep(.admin-nav-child-row select),
.cms-admin-host :deep(.admin-color-control input[type='text']) {
  width: 100%;
  min-height: 2.375rem;
  padding: 0.5rem 0.75rem;
  background: rgb(17 24 39);
  border: 1px solid rgb(75 85 99);
  border-radius: 0.375rem;
  font-size: 0.875rem;
  line-height: 1.25;
  color: rgb(243 244 246);
  outline: none;
  box-sizing: border-box;
}

.cms-admin-host :deep(.admin-form-grid textarea),
.cms-admin-host :deep(.admin-field-block textarea),
.cms-admin-host :deep(.admin-field textarea) {
  min-height: 5.5rem;
  resize: vertical;
}

.cms-admin-host :deep(.admin-form-grid select),
.cms-admin-host :deep(.admin-nav-child-row select) {
  appearance: none;
  background-image:
    linear-gradient(45deg, transparent 50%, rgb(156 163 175) 50%),
    linear-gradient(135deg, rgb(156 163 175) 50%, transparent 50%);
  background-position:
    calc(100% - 1rem) calc(50% - 0.15rem),
    calc(100% - 0.65rem) calc(50% - 0.15rem);
  background-size: 0.35rem 0.35rem, 0.35rem 0.35rem;
  background-repeat: no-repeat;
  padding-right: 2rem;
}

.cms-admin-host :deep(.admin-form-grid input:focus),
.cms-admin-host :deep(.admin-form-grid textarea:focus),
.cms-admin-host :deep(.admin-form-grid select:focus),
.cms-admin-host :deep(.admin-field-block input:focus),
.cms-admin-host :deep(.admin-field-block textarea:focus),
.cms-admin-host :deep(.admin-field input:focus),
.cms-admin-host :deep(.admin-field textarea:focus),
.cms-admin-host :deep(.admin-repeat-row input:focus),
.cms-admin-host :deep(.admin-nav-child-row input:focus),
.cms-admin-host :deep(.admin-nav-child-row select:focus),
.cms-admin-host :deep(.admin-color-control input[type='text']:focus) {
  border-color: #ecbe41;
  box-shadow: 0 0 0 1px rgb(236 190 65 / 0.25);
}

.cms-admin-host :deep(.admin-primary-button) {
  padding: 0.375rem 0.75rem;
  border-radius: 0.25rem;
  font-size: 0.875rem;
  font-weight: 500;
  background: #ecbe41;
  color: rgb(0 0 0);
  border: 1px solid #ecbe41;
}

.cms-admin-host :deep(.admin-secondary-button) {
  padding: 0.375rem 0.75rem;
  border-radius: 0.25rem;
  font-size: 0.875rem;
  background: rgb(55 65 81);
  color: rgb(243 244 246);
  border: 1px solid rgb(75 85 99);
}

.cms-admin-host :deep(.admin-card-editor) {
  border: 1px solid rgb(75 85 99);
  border-radius: 0.5rem;
  background: rgb(17 24 39 / 0.5);
  padding: 0.75rem;
}

.cms-admin-host :deep(.admin-card-editor-header) {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid rgb(75 85 99);
  background: transparent;
}

.cms-admin-host :deep(.admin-card-editor-title) {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  min-width: 0;
}

.cms-admin-host :deep(.admin-card-editor-title strong) {
  color: rgb(255 255 255);
  font-size: 0.875rem;
  font-weight: 600;
}

.cms-admin-host :deep(.admin-card-preview-icon) {
  color: #ecbe41;
  flex-shrink: 0;
}

.cms-admin-host :deep(.admin-card-preview-asset) {
  width: 20px;
  height: 20px;
  object-fit: contain;
  flex-shrink: 0;
}

.cms-admin-host :deep(.admin-form-grid label > span),
.cms-admin-host :deep(.admin-field-block > span),
.cms-admin-host :deep(.admin-field > span),
.cms-admin-host :deep(.admin-repeat-row label > span),
.cms-admin-host :deep(.admin-nav-child-row label > span),
.cms-admin-host :deep(.admin-color-grid label > span) {
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.cms-admin-host :deep(.admin-color-control input[type='color']) {
  width: 2.375rem;
  height: 2.375rem;
  padding: 0.125rem;
  border: 1px solid rgb(75 85 99);
  border-radius: 0.375rem;
  background: rgb(17 24 39);
}

.cms-admin-host :deep(.admin-form-grid) {
  display: grid;
  gap: 0.75rem;
}

.cms-admin-host :deep(.admin-form-grid.two-col) {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.cms-admin-host :deep(.admin-form-grid.three-col) {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.cms-admin-host :deep(.admin-form-grid .span-two) {
  grid-column: 1 / -1;
}

.cms-admin-host :deep(.admin-explorer-step-list) {
  display: grid;
  gap: 0.75rem;
  margin-top: 0.75rem;
}

.cms-admin-host :deep(.admin-explorer-step-title) {
  margin: 0 0 0.75rem;
  color: rgb(209 213 219);
  font-size: 0.8125rem;
  font-weight: 600;
}

.cms-admin-host :deep(.admin-form-grid label.admin-toggle-field) {
  display: flex !important;
  flex-direction: row !important;
  align-items: center !important;
  align-self: end;
  gap: 0.625rem;
}

.cms-admin-host :deep(.admin-toggle-row) {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 0.75rem;
}

.cms-admin-host :deep(.admin-toggle-field) {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  width: 100%;
  min-height: 2.375rem;
  margin: 0;
  padding: 0.5rem 0.75rem;
  border: 1px solid rgb(75 85 99);
  border-radius: 0.375rem;
  background: rgb(17 24 39);
  cursor: pointer;
  box-sizing: border-box;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.cms-admin-host :deep(.admin-toggle-field:hover:not(.is-disabled)) {
  border-color: rgb(157 104 67 / 0.85);
}

.cms-admin-host :deep(.admin-toggle-field:has(input:checked)) {
  border-color: rgb(236 190 65 / 0.75);
  background: rgb(55 48 43 / 0.55);
}

.cms-admin-host :deep(.admin-toggle-field.is-disabled) {
  opacity: 0.55;
  cursor: not-allowed;
}

.cms-admin-host :deep(.admin-toggle-field input[type='checkbox']) {
  width: 1rem !important;
  height: 1rem !important;
  min-height: 1rem;
  margin: 0;
  padding: 0;
  accent-color: #ecbe41;
  flex-shrink: 0;
  cursor: inherit;
}

.cms-admin-host :deep(.admin-toggle-field span) {
  color: rgb(243 244 246);
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.25;
}

.cms-admin-host :deep(.inline-check) {
  display: flex !important;
  align-items: center;
  gap: 0.625rem !important;
  width: 100%;
  min-height: 2.375rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid rgb(75 85 99);
  border-radius: 0.375rem;
  background: rgb(17 24 39);
  cursor: pointer;
  box-sizing: border-box;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.cms-admin-host :deep(.inline-check:hover) {
  border-color: rgb(157 104 67 / 0.85);
}

.cms-admin-host :deep(.inline-check:has(input:checked)) {
  border-color: rgb(236 190 65 / 0.75);
  background: rgb(55 48 43 / 0.55);
}

.cms-admin-host :deep(.inline-check input[type='checkbox']) {
  width: 1rem !important;
  height: 1rem !important;
  min-height: 1rem;
  margin: 0;
  padding: 0;
  accent-color: #ecbe41;
  flex-shrink: 0;
}

.cms-admin-host :deep(.inline-check span) {
  color: rgb(243 244 246);
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.25;
}

.cms-admin-host :deep(.admin-nav-editor-item) {
  border: 1px solid rgb(75 85 99);
  border-radius: 0.5rem;
  background: rgb(17 24 39 / 0.5);
  padding: 0.75rem;
}

.cms-admin-host :deep(.icon-only),
.cms-admin-host :deep(.admin-card-actions button) {
  background: rgb(55 65 81);
  border: 1px solid rgb(75 85 99);
  color: rgb(209 213 219);
}

.cms-admin-host :deep(input:disabled),
.cms-admin-host :deep(textarea:disabled),
.cms-admin-host :deep(select:disabled),
.cms-admin-host :deep(button:disabled) {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>
