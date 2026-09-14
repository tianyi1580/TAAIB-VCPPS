<template>
  <fieldset :disabled="disabled" class="admin-explorer-editor space-y-4 border-0 p-0 m-0 min-w-0">
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <label class="admin-field-block">
        <span>Page kicker</span>
        <input v-model="model.pageKicker" type="text" />
      </label>
      <label class="admin-field-block">
        <span>Default title</span>
        <input v-model="model.defaultTitle" type="text" />
      </label>
    </div>

    <label class="admin-field-block">
      <span>Fallback — what was provisioned</span>
      <textarea v-model="model.fallbackProvisioned" rows="3" />
    </label>
    <label class="admin-field-block">
      <span>Fallback — what you can do</span>
      <textarea v-model="model.fallbackCanDo" rows="3" />
    </label>
    <label class="admin-field-block">
      <span>Fallback — what is locked</span>
      <textarea v-model="model.fallbackLocked" rows="3" />
    </label>
    <label class="admin-field-block">
      <span>Copy / customize locked message</span>
      <textarea v-model="model.copyLockedMessage" rows="3" />
    </label>
    <label class="admin-field-block">
      <span>Trial expired message</span>
      <textarea v-model="model.trialExpiredMessage" rows="2" />
    </label>
    <label class="admin-field-block">
      <span>No starters published message</span>
      <input v-model="model.noStartersMessage" type="text" />
    </label>

    <div class="admin-subsection">
      <h3>Provisioning status copy</h3>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label v-for="key in provisioningKeys" :key="key" class="admin-field">
          <span>{{ key }}</span>
          <textarea v-model="model.provisioningMessages[key]" rows="2" />
        </label>
      </div>
    </div>

    <div class="admin-subsection">
      <h3>Panel headings</h3>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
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
    </div>

    <div class="admin-subsection">
      <h3>Action labels</h3>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label v-for="key in actionKeys" :key="key" class="admin-field">
          <span>{{ key }}</span>
          <input v-model="model.actions[key]" type="text" />
        </label>
      </div>
    </div>

    <div class="admin-subsection">
      <h3>Start Here guide</h3>
      <label class="admin-field-block">
        <span>Guide title</span>
        <input v-model="model.guide.title" type="text" />
      </label>
      <label class="admin-field-block">
        <span>Guide subtitle</span>
        <input v-model="model.guide.subtitle" type="text" />
      </label>
      <label class="admin-field-block">
        <span>Upgrade hint</span>
        <input v-model="model.guide.upgradeHint" type="text" />
      </label>
      <div v-for="(step, index) in model.guide.steps" :key="index" class="admin-card-block">
        <label class="admin-field-block">
          <span>Step {{ index + 1 }} title</span>
          <input v-model="step.title" type="text" />
        </label>
        <label class="admin-field-block">
          <span>Step body</span>
          <textarea v-model="step.body" rows="2" />
        </label>
        <label class="admin-field-block">
          <span>Action label (optional)</span>
          <input v-model="step.actionLabel" type="text" />
        </label>
      </div>
    </div>
  </fieldset>
</template>

<script setup>
defineProps({
  disabled: { type: Boolean, default: false },
});

const model = defineModel({ type: Object, required: true });

const provisioningKeys = ['not_selected', 'selected', 'provisioning', 'ready', 'failed'];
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
</script>
