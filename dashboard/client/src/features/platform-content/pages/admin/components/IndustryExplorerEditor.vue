<template>
  <fieldset :disabled="disabled" class="admin-explorer-editor border-0 p-0 m-0 min-w-0 space-y-4">
    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Tier 1 copy</span>
          <h2>Page introduction</h2>
        </div>
      </div>
      <div class="admin-form-grid two-col">
        <label class="admin-field-block">
          <span>Page kicker</span>
          <input v-model="model.pageKicker" type="text" />
        </label>
        <label class="admin-field-block">
          <span>Default title</span>
          <input v-model="model.defaultTitle" type="text" />
        </label>
      </div>
    </section>

    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Summary panels</span>
          <h2>Starter overview containers</h2>
          <p>These containers appear below the starter video on Industry Explorer. Titles, descriptions, border accent tones, visibility, and order can be changed here.</p>
        </div>
        <button type="button" class="admin-primary-button" @click="addPanel"><Plus :size="16" /> Add container</button>
      </div>

      <div class="admin-card-editor-list">
        <ExplorerPanelEditor
          v-for="(panel, index) in model.summaryPanels"
          :key="panel.id"
          :panel="panel"
          :index="index"
          :count="model.summaryPanels.length"
          @move-up="movePanel(index, -1)"
          @move-down="movePanel(index, 1)"
          @delete="removePanel(index)"
        />
      </div>
    </section>

    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Access messages</span>
          <h2>Upgrade and availability copy</h2>
        </div>
      </div>
      <div class="admin-form-grid two-col">
        <label class="admin-field-block span-two">
          <span>Copy / customize locked message</span>
          <textarea v-model="model.copyLockedMessage" rows="3" />
        </label>
        <label class="admin-field-block span-two">
          <span>Trial expired message</span>
          <textarea v-model="model.trialExpiredMessage" rows="2" />
        </label>
        <label class="admin-field-block span-two">
          <span>No starters published message</span>
          <input v-model="model.noStartersMessage" type="text" />
        </label>
      </div>
    </section>

    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Provisioning flow</span>
          <h2>Status messages</h2>
        </div>
      </div>
      <div class="admin-form-grid two-col">
        <label v-for="key in provisioningKeys" :key="key" class="admin-field-block">
          <span>{{ provisioningLabels[key] }}</span>
          <textarea v-model="model.provisioningMessages[key]" rows="2" />
        </label>
      </div>
    </section>

    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Buttons and placeholders</span>
          <h2>Action labels</h2>
        </div>
      </div>
      <div class="admin-form-grid two-col">
        <label v-for="key in actionKeys" :key="key" class="admin-field-block">
          <span>{{ actionLabels[key] }}</span>
          <input v-model="model.actions[key]" type="text" />
        </label>
      </div>
    </section>

    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Onboarding</span>
          <h2>Start Here guide</h2>
        </div>
      </div>
      <div class="admin-form-grid two-col">
        <label class="admin-field-block span-two">
          <span>Guide title</span>
          <input v-model="model.guide.title" type="text" />
        </label>
        <label class="admin-field-block span-two">
          <span>Guide subtitle</span>
          <input v-model="model.guide.subtitle" type="text" />
        </label>
        <label class="admin-field-block span-two">
          <span>Upgrade hint</span>
          <input v-model="model.guide.upgradeHint" type="text" />
        </label>
      </div>

      <div class="admin-explorer-step-list">
        <article v-for="(step, index) in model.guide.steps" :key="index" class="admin-card-block">
          <p class="admin-explorer-step-title">Step {{ index + 1 }}</p>
          <div class="admin-form-grid two-col">
            <label class="admin-field-block span-two">
              <span>Step title</span>
              <input v-model="step.title" type="text" />
            </label>
            <label class="admin-field-block span-two">
              <span>Step body</span>
              <textarea v-model="step.body" rows="2" />
            </label>
            <label class="admin-field-block span-two">
              <span>Action label (optional)</span>
              <input v-model="step.actionLabel" type="text" />
            </label>
          </div>
        </article>
      </div>
    </section>
  </fieldset>
</template>

<script setup>
import { Plus } from 'lucide-vue-next';
import ExplorerPanelEditor from './ExplorerPanelEditor.vue';

defineProps({
  disabled: { type: Boolean, default: false },
});

const model = defineModel({ type: Object, required: true });

const provisioningKeys = ['not_selected', 'selected', 'provisioning', 'ready', 'failed'];
const provisioningLabels = {
  not_selected: 'Not selected',
  selected: 'Selected',
  provisioning: 'Provisioning',
  ready: 'Ready',
  failed: 'Failed',
};

const actionKeys = [
  'saveSelection',
  'createStarterPlant',
  'runBaseline',
  'openIntelligence',
  'viewGuide',
  'copyCustomize',
  'copyHintActive',
  'copyHintExpired',
  'retry',
  'selectPlaceholder',
  'areaPlaceholder',
  'rolePlaceholder',
  'chooseStarterHeading',
];

const actionLabels = {
  saveSelection: 'Save selection',
  createStarterPlant: 'Create starter plant',
  runBaseline: 'Run baseline vCPPS',
  openIntelligence: 'Open Intelligence Layer',
  viewGuide: 'View Start Here guide',
  copyCustomize: 'Copy / customize this use case',
  copyHintActive: 'Copy hint (active trial)',
  copyHintExpired: 'Copy hint (expired trial)',
  retry: 'Retry',
  selectPlaceholder: 'Select placeholder',
  areaPlaceholder: 'Area of interest placeholder',
  rolePlaceholder: 'Role placeholder',
  chooseStarterHeading: 'Choose starter heading',
};

function ensureSummaryPanels() {
  if (!Array.isArray(model.value.summaryPanels)) {
    model.value.summaryPanels = [];
  }
}

function normalizePanelOrders() {
  ensureSummaryPanels();
  model.value.summaryPanels.forEach((panel, index) => {
    panel.order = index + 1;
  });
}

function movePanel(index, delta) {
  ensureSummaryPanels();
  const target = index + delta;
  if (target < 0 || target >= model.value.summaryPanels.length) return;
  const [panel] = model.value.summaryPanels.splice(index, 1);
  model.value.summaryPanels.splice(target, 0, panel);
  normalizePanelOrders();
}

function removePanel(index) {
  ensureSummaryPanels();
  if (model.value.summaryPanels.length <= 1) {
    window.alert('Industry Explorer must keep at least one summary container.');
    return;
  }
  if (!window.confirm('Delete this container from the draft?')) return;
  model.value.summaryPanels.splice(index, 1);
  normalizePanelOrders();
}

function addPanel() {
  ensureSummaryPanels();
  const id = `panel-${crypto.randomUUID().slice(0, 8)}`;
  model.value.summaryPanels.push({
    id,
    title: 'New summary container',
    body: 'Describe what the tenant sees in this overview panel.',
    tone: 'blue',
    order: model.value.summaryPanels.length + 1,
    enabled: true,
  });
}
</script>
