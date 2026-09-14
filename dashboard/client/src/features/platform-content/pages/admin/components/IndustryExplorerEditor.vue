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
          <span class="admin-kicker">Starter summary</span>
          <h2>Fallback panel copy</h2>
        </div>
      </div>
      <div class="admin-form-grid two-col">
        <label class="admin-field-block span-two">
          <span>Fallback — what was provisioned</span>
          <textarea v-model="model.fallbackProvisioned" rows="3" />
        </label>
        <label class="admin-field-block span-two">
          <span>Fallback — what you can do</span>
          <textarea v-model="model.fallbackCanDo" rows="3" />
        </label>
        <label class="admin-field-block span-two">
          <span>Fallback — what is locked</span>
          <textarea v-model="model.fallbackLocked" rows="3" />
        </label>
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
          <span class="admin-kicker">Summary panels</span>
          <h2>Panel headings</h2>
        </div>
      </div>
      <div class="admin-form-grid three-col">
        <label class="admin-field-block">
          <span>Provisioned</span>
          <input v-model="model.panels.provisionedHeading" type="text" />
        </label>
        <label class="admin-field-block">
          <span>Can do</span>
          <input v-model="model.panels.canDoHeading" type="text" />
        </label>
        <label class="admin-field-block">
          <span>Locked</span>
          <input v-model="model.panels.lockedHeading" type="text" />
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
</script>
