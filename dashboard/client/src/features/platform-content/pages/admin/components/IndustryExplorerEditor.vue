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
          <span class="admin-kicker">Onboarding</span>
          <h2>Start Here guide</h2>
          <p>Ordered steps shown in the Start Here section on Industry Explorer. Add text-only steps or wire a step to an existing platform action.</p>
        </div>
        <button type="button" class="admin-primary-button" @click="addGuideStep"><Plus :size="16" /> Add step</button>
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

      <div class="admin-card-editor-list">
        <GuideStepEditor
          v-for="(step, index) in model.guide.steps"
          :key="step.id || index"
          v-model="model.guide.steps[index]"
          :index="index"
          :count="model.guide.steps.length"
          @move-up="moveGuideStep(index, -1)"
          @move-down="moveGuideStep(index, 1)"
          @delete="removeGuideStep(index)"
        />
      </div>
    </section>
  </fieldset>
</template>

<script setup>
import { Plus } from 'lucide-vue-next';
import ExplorerPanelEditor from './ExplorerPanelEditor.vue';
import GuideStepEditor from './GuideStepEditor.vue';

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

function ensureGuideSteps() {
  if (!model.value.guide) {
    model.value.guide = { title: 'Start Here', subtitle: '', upgradeHint: '', steps: [] };
  }
  if (!Array.isArray(model.value.guide.steps)) {
    model.value.guide.steps = [];
  }
}

function moveGuideStep(index, delta) {
  ensureGuideSteps();
  const target = index + delta;
  if (target < 0 || target >= model.value.guide.steps.length) return;
  const [step] = model.value.guide.steps.splice(index, 1);
  model.value.guide.steps.splice(target, 0, step);
}

function removeGuideStep(index) {
  ensureGuideSteps();
  if (model.value.guide.steps.length <= 1) {
    window.alert('The Start Here guide must keep at least one step.');
    return;
  }
  if (!window.confirm('Delete this guide step from the draft?')) return;
  model.value.guide.steps.splice(index, 1);
}

function addGuideStep() {
  ensureGuideSteps();
  model.value.guide.steps.push({
    id: `guide-step-${crypto.randomUUID().slice(0, 8)}`,
    title: `${model.value.guide.steps.length + 1}. New guide step`,
    body: 'Describe what the tenant should do at this point.',
  });
}
</script>
