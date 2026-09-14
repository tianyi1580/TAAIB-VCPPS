<template>
  <article class="admin-card-editor">
    <header class="admin-card-editor-header">
      <div class="admin-card-editor-title">
        <strong>Step {{ index + 1 }}</strong>
      </div>
      <div class="admin-card-actions">
        <button type="button" :disabled="index === 0" title="Move up" @click="$emit('move-up')"><ArrowUp :size="16" /></button>
        <button type="button" :disabled="index === count - 1" title="Move down" @click="$emit('move-down')"><ArrowDown :size="16" /></button>
        <button type="button" class="danger" title="Delete step" @click="$emit('delete')"><Trash2 :size="16" /></button>
      </div>
    </header>

    <div class="admin-form-grid two-col">
      <label class="span-two">
        <span>Step title</span>
        <input v-model.trim="step.title" type="text" maxlength="160" />
      </label>
      <label>
        <span>Linked action (optional)</span>
        <select :value="step.actionKey || ''" @change="onActionKeyChange">
          <option value="">None — title and body only</option>
          <option value="run_baseline">Run baseline vCPPS</option>
          <option value="open_intelligence">Open Intelligence Layer</option>
          <option value="open_smart_manufacturing">Open Smart Manufacturing</option>
        </select>
      </label>
      <label :class="{ 'is-disabled': !step.actionKey }">
        <span>Action button label</span>
        <input
          v-model.trim="step.actionLabel"
          type="text"
          maxlength="120"
          :disabled="!step.actionKey"
          placeholder="Uses default action label when blank"
        />
      </label>
    </div>

    <label class="admin-field-block">
      <span>Step body</span>
      <textarea v-model.trim="step.body" rows="3" maxlength="800"></textarea>
      <small>{{ (step.body || '').length }}/800</small>
    </label>
  </article>
</template>

<script setup>
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-vue-next';

const step = defineModel({ type: Object, required: true });

defineProps({
  index: { type: Number, required: true },
  count: { type: Number, required: true },
});

defineEmits(['move-up', 'move-down', 'delete']);

function onActionKeyChange(event) {
  const value = event.target.value;
  if (!value) {
    delete step.value.actionKey;
    delete step.value.actionLabel;
    return;
  }
  step.value.actionKey = value;
}
</script>
