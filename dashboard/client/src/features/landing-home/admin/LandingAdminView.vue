<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { LandingPage, LandingSection } from '../schemas/landingSchemas';
import { contentApi } from '../services/contentApi';
import LandingRenderer from '../components/LandingRenderer.vue';
import DynamicIcon from '../components/DynamicIcon.vue';
import HeroEditor from './HeroEditor.vue';
import SplitStoryEditor from './SplitStoryEditor.vue';
import ModuleGridEditor from './ModuleGridEditor.vue';
import ValueBandEditor from './ValueBandEditor.vue';

const props = defineProps<{ canWrite: boolean }>();
const emit = defineEmits<{ flash: [payload: { message: string; type?: 'ok' | 'err' }] }>();

const page = ref<LandingPage | null>(null);
const revision = ref(0);
const published = ref<LandingPage | null>(null);
const assets = ref<{ name: string; url: string; folder: string }[]>([]);
const busy = ref(false);
const message = ref('');
const error = ref('');
const expanded = ref<Record<string, boolean>>({});
const dirty = ref(false);

const orderedSections = computed(() => (
  page.value ? [...page.value.sections].sort((a, b) => a.order - b.order) : []
));

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

async function load() {
  busy.value = true;
  error.value = '';
  message.value = '';
  try {
    const result = await contentApi.getAdmin();
    revision.value = result.revision;
    page.value = clone(result.draft!);
    published.value = clone(result.published!);
    assets.value = (await contentApi.listAssets()).assets;
    dirty.value = false;
    for (const section of page.value!.sections) {
      expanded.value[section.id] ??= false;
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Unable to load home landing content.';
    emit('flash', { message: error.value, type: 'err' });
  } finally {
    busy.value = false;
  }
}

function changeSection(id: string, next: LandingSection) {
  if (!page.value) return;
  page.value.sections = page.value.sections.map((section) => (section.id === id ? next : section));
  dirty.value = true;
}

function patchSection(id: string, partial: Partial<LandingSection>) {
  if (!page.value) return;
  page.value.sections = page.value.sections.map((section) => (
    section.id === id ? ({ ...section, ...partial } as LandingSection) : section
  ));
  dirty.value = true;
}

function moveSection(id: string, delta: number) {
  if (!page.value) return;
  const arr = [...orderedSections.value];
  const index = arr.findIndex((section) => section.id === id);
  const nextIndex = index + delta;
  if (index < 0 || nextIndex < 0 || nextIndex >= arr.length) return;
  [arr[index], arr[nextIndex]] = [arr[nextIndex], arr[index]];
  arr.forEach((section, position) => { section.order = (position + 1) * 10; });
  page.value.sections = arr;
  dirty.value = true;
}

async function save() {
  if (!page.value || !props.canWrite) return;
  busy.value = true;
  error.value = '';
  message.value = '';
  try {
    const result = await contentApi.saveDraft(page.value, revision.value);
    revision.value = result.revision;
    page.value = clone(result.draft!);
    message.value = 'Draft saved. Published home page is unchanged until Publish is selected.';
    dirty.value = false;
    emit('flash', { message: message.value, type: 'ok' });
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Save failed.';
    emit('flash', { message: error.value, type: 'err' });
  } finally {
    busy.value = false;
  }
}

async function publishDraft() {
  if (!page.value || !props.canWrite) return;
  if (dirty.value) {
    error.value = 'Save the draft before publishing.';
    emit('flash', { message: error.value, type: 'err' });
    return;
  }
  busy.value = true;
  try {
    const result = await contentApi.publish(revision.value);
    revision.value = result.revision;
    page.value = clone(result.draft!);
    published.value = clone(result.published!);
    message.value = 'Home landing page published successfully.';
    emit('flash', { message: message.value, type: 'ok' });
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Publish failed.';
    emit('flash', { message: error.value, type: 'err' });
  } finally {
    busy.value = false;
  }
}

async function reset() {
  if (!props.canWrite) return;
  if (!confirm('Reset the DRAFT to the controlled mockup seed? Published content will not change.')) return;
  busy.value = true;
  try {
    const result = await contentApi.resetDraft();
    revision.value = result.revision;
    page.value = clone(result.draft!);
    message.value = 'Draft reset from seed. Review and publish when ready.';
    dirty.value = false;
    emit('flash', { message: message.value, type: 'ok' });
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Reset failed.';
    emit('flash', { message: error.value, type: 'err' });
  } finally {
    busy.value = false;
  }
}

async function upload(file: File) {
  if (!props.canWrite) return;
  busy.value = true;
  try {
    const result = await contentApi.uploadAsset(file);
    assets.value = (await contentApi.listAssets()).assets;
    message.value = `Uploaded ${result.asset.name}. Select it in the relevant image field.`;
    emit('flash', { message: message.value, type: 'ok' });
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Upload failed.';
    emit('flash', { message: error.value, type: 'err' });
  } finally {
    busy.value = false;
  }
}

function updateTheme(keyName: string, value: string) {
  if (!page.value) return;
  (page.value.theme as Record<string, string>)[keyName] = value;
  dirty.value = true;
}

defineExpose({ load });
onMounted(load);
</script>

<template>
  <main class="taaib-admin">
    <div v-if="busy && !page" class="auth-box">Loading home landing administration…</div>

    <div v-else-if="error && !page" class="auth-box">
      <p class="status error">{{ error }}</p>
      <button class="primary" type="button" @click="load">Retry</button>
    </div>

    <div v-else class="taaib-admin-shell">
      <header class="taaib-admin-toolbar">
        <div class="taaib-admin-title">
          <h1>TAAIB Home Landing</h1>
          <p>Draft → preview → publish · revision {{ revision }} <span v-if="dirty">· unsaved changes</span></p>
        </div>
        <div class="taaib-admin-actions">
          <button type="button" @click="load" :disabled="busy"><DynamicIcon name="refresh" :size="15" /> Reload</button>
          <button type="button" @click="reset" :disabled="busy || !canWrite"><DynamicIcon name="undo" :size="15" /> Reset draft</button>
          <button class="primary" type="button" @click="save" :disabled="busy || !dirty || !canWrite"><DynamicIcon name="save" :size="15" /> Save draft</button>
          <button type="button" @click="publishDraft" :disabled="busy || dirty || !canWrite"><DynamicIcon name="check" :size="15" /> Publish</button>
        </div>
      </header>
      <p v-if="message" class="status success">{{ message }}</p>
      <p v-if="error && page" class="status error">{{ error }}</p>
      <p v-if="!canWrite" class="status">Read-only access. A write administrator can edit and publish home landing content.</p>

      <div v-if="page" class="taaib-admin-grid">
        <section class="taaib-admin-panel">
          <div class="taaib-admin-panel-header"><h2>Content & theme</h2><span>{{ orderedSections.length }} sections</span></div>
          <div class="taaib-admin-panel-body">
            <div class="field"><label>Page name</label><input v-model="page.name" :disabled="!canWrite" @input="dirty=true" /></div>
            <details class="section-editor" open>
              <summary class="section-editor-head"><strong>Theme tokens</strong></summary>
              <div class="section-editor-body color-grid">
                <div v-for="(_, themeKey) in page.theme" :key="themeKey" class="field">
                  <label>{{ themeKey }}</label>
                  <div v-if="String((page.theme as any)[themeKey]).startsWith('#')" class="color-field">
                    <input type="color" :value="(page.theme as any)[themeKey]" :disabled="!canWrite" @input="updateTheme(String(themeKey), ($event.target as HTMLInputElement).value)" />
                    <input :value="(page.theme as any)[themeKey]" :disabled="!canWrite" @input="updateTheme(String(themeKey), ($event.target as HTMLInputElement).value)" />
                  </div>
                  <input v-else :value="(page.theme as any)[themeKey]" :disabled="!canWrite" @input="updateTheme(String(themeKey), ($event.target as HTMLInputElement).value)" />
                </div>
              </div>
            </details>

            <div v-for="(section, index) in orderedSections" :key="section.id" class="section-editor">
              <div class="section-editor-head">
                <div><strong>{{ section.type }}</strong><div style="font-size:10px;color:#94aabd">{{ section.id }}</div></div>
                <div class="mini-actions">
                  <label style="font-size:11px"><input type="checkbox" :checked="section.enabled" :disabled="!canWrite" @change="patchSection(section.id,{enabled:($event.target as HTMLInputElement).checked})" /> On</label>
                  <button @click="moveSection(section.id,-1)" :disabled="index===0 || !canWrite">↑</button>
                  <button @click="moveSection(section.id,1)" :disabled="index===orderedSections.length-1 || !canWrite">↓</button>
                  <button @click="expanded[section.id]=!expanded[section.id]">{{ expanded[section.id]?'Close':'Edit' }}</button>
                </div>
              </div>
              <div v-if="expanded[section.id]" class="section-editor-body">
                <HeroEditor v-if="section.type==='hero'" :model-value="section" :assets="assets" :disabled="!canWrite" @update:model-value="changeSection(section.id,$event)" @upload="upload" />
                <SplitStoryEditor v-else-if="section.type==='splitStory'" :model-value="section" :assets="assets" :disabled="!canWrite" @update:model-value="changeSection(section.id,$event)" @upload="upload" />
                <ModuleGridEditor v-else-if="section.type==='moduleGrid'" :model-value="section" :assets="assets" :disabled="!canWrite" @update:model-value="changeSection(section.id,$event)" @upload="upload" />
                <ValueBandEditor v-else-if="section.type==='valueBand'" :model-value="section" :assets="assets" :disabled="!canWrite" @update:model-value="changeSection(section.id,$event)" @upload="upload" />
              </div>
            </div>
          </div>
        </section>

        <section class="taaib-admin-panel">
          <div class="taaib-admin-panel-header"><h2>Live draft preview</h2><span>Uses the same renderer as production</span></div>
          <div class="taaib-admin-panel-body"><div class="taaib-admin-preview-frame"><LandingRenderer :page="page" /></div></div>
        </section>
      </div>
    </div>
  </main>
</template>
