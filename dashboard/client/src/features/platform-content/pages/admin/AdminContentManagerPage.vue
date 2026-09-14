<template>
  <section class="admin-content-page admin-content-page--host">
    <header class="admin-content-header">
      <div>
        <span class="admin-kicker">Admin Content Management</span>
        <h1>Business Operating Layer & Smart Manufacturing</h1>
        <p>Edit seeded content without changing Vue templates. Draft changes remain private until explicitly published.</p>
      </div>
      <div class="admin-version-pills" v-if="bundle">
        <span>Draft v{{ draftVersion }}</span>
        <span>Published v{{ bundle.publishedVersion }}</span>
      </div>
    </header>

    <div v-if="loading" class="cms-state-panel">Loading content administration…</div>
    <div v-else-if="fatalError" class="cms-state-panel cms-state-error">
      <strong>Content administration could not be loaded.</strong>
      <span>{{ fatalError }}</span>
      <button type="button" @click="load">Retry</button>
    </div>

    <template v-else-if="bundle">
      <div v-if="message" class="admin-message" :class="message.type">{{ message.text }}</div>

      <div class="admin-toolbar">
        <div class="admin-tab-group">
          <button type="button" :class="{ active: mode === 'pages' }" @click="mode = 'pages'">Page content</button>
          <button type="button" :class="{ active: mode === 'navigation' }" @click="mode = 'navigation'">Navigation</button>
          <button type="button" :class="{ active: mode === 'industry_explorer' }" @click="mode = 'industry_explorer'">Industry Explorer</button>
          <button type="button" :class="{ active: mode === 'audit' }" @click="mode = 'audit'">Audit</button>
        </div>
        <button type="button" class="admin-secondary-button danger-outline" @click="resetAllDrafts"><RotateCcw :size="15" /> Reset all drafts to seed</button>
      </div>

      <div v-if="mode === 'pages'" class="admin-page-workspace">
        <aside class="admin-page-list">
          <span class="admin-kicker">Content pages</span>
          <button
            v-for="page in pageChoices"
            :key="page.slug"
            type="button"
            :class="{ active: selectedSlug === page.slug }"
            @click="selectPage(page.slug)"
          >
            <IconRenderer :icon-key="page.iconKey" :size="18" />
            <span>
              <strong>{{ page.label }}</strong>
              <small>{{ page.caption }}</small>
            </span>
          </button>
        </aside>

        <div class="admin-page-editor-pane" v-if="workingPage">
          <div class="admin-action-bar">
            <div>
              <strong>{{ workingPage.title }}</strong>
              <small v-if="isDirty">Unsaved browser changes</small>
              <small v-else>Draft synchronized with server</small>
            </div>
            <div class="admin-action-buttons">
              <button type="button" class="admin-secondary-button" :disabled="busy" @click="revertPage"><RotateCcw :size="15" /> Revert draft</button>
              <button type="button" class="admin-secondary-button" :disabled="busy || !isDirty" @click="savePageDraft"><Save :size="15" /> Save draft</button>
              <button type="button" class="admin-primary-button" :disabled="busy" @click="publishPage"><Upload :size="15" /> Publish</button>
            </div>
          </div>

          <PageEditor v-model="workingPage" />

          <section class="admin-preview-section">
            <div class="admin-section-heading">
              <div>
                <span class="admin-kicker">Live preview</span>
                <h2>Draft rendering</h2>
                <p>The same generic renderer is used by the public page; no duplicate presentation logic is maintained here.</p>
              </div>
            </div>
            <div class="admin-preview-frame">
              <ContentLandingPage :page="workingPage" :brand="bundle.draft.brand" />
            </div>
          </section>
        </div>
      </div>

      <div v-else-if="mode === 'industry_explorer'" class="admin-single-pane">
        <div class="admin-action-bar">
          <div>
            <strong>Industry Explorer global copy</strong>
            <small>Start Here headings, fallback panels, guide steps, and status messages. Starter-specific content stays in Industry Starters.</small>
          </div>
          <div class="admin-action-buttons">
            <button type="button" class="admin-secondary-button" :disabled="busy" @click="revertIndustryExplorer"><RotateCcw :size="15" /> Revert draft</button>
            <button type="button" class="admin-secondary-button" :disabled="busy || !explorerDirty" @click="saveIndustryExplorer"><Save :size="15" /> Save draft</button>
            <button type="button" class="admin-primary-button" :disabled="busy" @click="publishIndustryExplorer"><Upload :size="15" /> Publish</button>
          </div>
        </div>
        <IndustryExplorerEditor v-if="workingExplorer" v-model="workingExplorer" />
      </div>

      <div v-else-if="mode === 'navigation'" class="admin-single-pane">
        <div class="admin-action-bar">
          <div>
            <strong>Sidebar navigation draft</strong>
            <small>Labels and order are CMS-managed; route IDs remain stable.</small>
          </div>
          <div class="admin-action-buttons">
            <button type="button" class="admin-secondary-button" :disabled="busy || !navigationDirty" @click="saveNavigation"><Save :size="15" /> Save draft</button>
            <button type="button" class="admin-primary-button" :disabled="busy" @click="publishNavigation"><Upload :size="15" /> Publish</button>
          </div>
        </div>
        <NavigationEditor v-model="workingNavigation" />
      </div>

      <div v-else class="admin-single-pane">
        <div class="admin-section-heading">
          <div>
            <span class="admin-kicker">Change evidence</span>
            <h2>Recent content actions</h2>
            <p>Recent publish and draft actions are recorded in the platform audit log and revision store.</p>
          </div>
        </div>
        <div class="admin-audit-table-wrap">
          <table class="admin-audit-table">
            <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Subject</th><th>Detail</th></tr></thead>
            <tbody>
              <tr v-for="event in bundle.audit" :key="event.id">
                <td>{{ formatDate(event.at) }}</td>
                <td>{{ event.actor }}</td>
                <td>{{ event.action }}</td>
                <td>{{ event.subject }}</td>
                <td>{{ event.detail }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>
  </section>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { RotateCcw, Save, Upload } from 'lucide-vue-next';
import IconRenderer from '../../components/IconRenderer.vue';
import ContentLandingPage from '../../components/ContentLandingPage.vue';
import PageEditor from './components/PageEditor.vue';
import NavigationEditor from './components/NavigationEditor.vue';
import IndustryExplorerEditor from './components/IndustryExplorerEditor.vue';
import { contentApi } from '../../services/apiClient.js';

const loading = ref(true);
const busy = ref(false);
const fatalError = ref('');
const message = ref(null);
const bundle = ref(null);
const draftVersion = ref(0);
const mode = ref('pages');
const selectedSlug = ref('erp');
const workingPage = ref(null);
const savedPageSnapshot = ref('');
const workingNavigation = ref([]);
const savedNavigationSnapshot = ref('');
const workingExplorer = ref(null);
const savedExplorerSnapshot = ref('');

const pageChoices = [
  { slug: 'erp', label: 'ERP', caption: 'Business Operating Reality', iconKey: 'Landmark' },
  { slug: 'isg', label: 'ISG', caption: 'Scenario planning', iconKey: 'FlaskConical' },
  { slug: 'smart-manufacturing', label: 'Smart Manufacturing', caption: 'Plant Operating Reality', iconKey: 'Factory' }
];

const isDirty = computed(() => workingPage.value && JSON.stringify(workingPage.value) !== savedPageSnapshot.value);
const navigationDirty = computed(() => JSON.stringify(workingNavigation.value) !== savedNavigationSnapshot.value);
const explorerDirty = computed(() => workingExplorer.value && JSON.stringify(workingExplorer.value) !== savedExplorerSnapshot.value);

function clone(value) {
  // Plain JSON clone — structuredClone fails on Vue reactive proxies from the loaded bundle.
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
    syncExplorerFromBundle();
  } catch (error) {
    fatalError.value = error.message;
  } finally {
    loading.value = false;
  }
}

function notify(type, text) {
  message.value = { type, text };
  window.setTimeout(() => {
    if (message.value?.text === text) message.value = null;
  }, 5000);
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
      notify('error', 'Another administrator changed the draft. The latest content will now be reloaded.');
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
  try {
    const result = await run(
      () => contentApi.saveDraftPage(selectedSlug.value, workingPage.value, draftVersion.value),
      'Draft page saved.'
    );
    bundle.value.draft.pages[selectedSlug.value] = clone(result.page);
    savedPageSnapshot.value = JSON.stringify(workingPage.value);
    return result;
  } catch {
    return null;
  }
}

async function publishPage() {
  try {
    if (isDirty.value) {
      const saved = await savePageDraft();
      if (!saved) return;
    }
    await run(
      () => contentApi.publishPage(selectedSlug.value, draftVersion.value),
      'Page published.'
    );
    await load();
  } catch {
    // Error already surfaced by run().
  }
}

async function revertPage() {
  if (!window.confirm('Replace this draft with the currently published page?')) return;
  try {
    const result = await run(
      () => contentApi.revertPage(selectedSlug.value, draftVersion.value),
      'Draft restored from published content.'
    );
    bundle.value.draft.pages[selectedSlug.value] = clone(result.page);
    workingPage.value = clone(result.page);
    savedPageSnapshot.value = JSON.stringify(workingPage.value);
  } catch {
    // Error already surfaced.
  }
}

async function saveNavigation() {
  try {
    const result = await run(
      () => contentApi.saveDraftNavigation(workingNavigation.value, draftVersion.value),
      'Navigation draft saved.'
    );
    bundle.value.draft.navigation = clone(result.navigation);
    savedNavigationSnapshot.value = JSON.stringify(workingNavigation.value);
    return result;
  } catch {
    return null;
  }
}

async function publishNavigation() {
  try {
    if (navigationDirty.value) {
      const saved = await saveNavigation();
      if (!saved) return;
    }
    await run(
      () => contentApi.publishNavigation(draftVersion.value),
      'Navigation published.'
    );
    await load();
  } catch {
    // Error already surfaced.
  }
}

async function saveIndustryExplorer() {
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
  if (!window.confirm('Restore ALL draft pages and navigation to the controlled seed? Published content will not change.')) return;
  try {
    await run(
      () => contentApi.resetDraftToSeed(draftVersion.value),
      'All drafts restored to the controlled seed.'
    );
    await load();
  } catch {
    // Error already surfaced.
  }
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

onMounted(load);
</script>
