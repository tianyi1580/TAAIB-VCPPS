<template>
  <article class="admin-card-editor">
    <header class="admin-card-editor-header">
      <div class="admin-card-editor-title">
        <strong>Container {{ index + 1 }}</strong>
      </div>
      <div class="admin-card-actions">
        <button type="button" :disabled="index === 0" title="Move up" @click="$emit('move-up')"><ArrowUp :size="16" /></button>
        <button type="button" :disabled="index === count - 1" title="Move down" @click="$emit('move-down')"><ArrowDown :size="16" /></button>
        <button type="button" class="danger" title="Delete container" @click="$emit('delete')"><Trash2 :size="16" /></button>
      </div>
    </header>

    <div class="admin-form-grid two-col">
      <label>
        <span>Title</span>
        <input v-model.trim="panel.title" type="text" maxlength="160" />
      </label>
      <label>
        <span>Border accent tone</span>
        <select v-model="panel.tone">
          <option value="blue">Blue</option>
          <option value="teal">Teal</option>
          <option value="orange">Orange</option>
          <option value="neutral">Neutral</option>
        </select>
      </label>
      <label class="admin-toggle-field">
        <input v-model="panel.enabled" type="checkbox" />
        <span>Visible</span>
      </label>
    </div>

    <label class="admin-field-block">
      <span>Description</span>
      <textarea v-model.trim="panel.body" rows="4" maxlength="1600"></textarea>
      <small>{{ panel.body.length }}/1600</small>
    </label>
  </article>
</template>

<script setup>
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-vue-next';

defineProps({
  panel: { type: Object, required: true },
  index: { type: Number, required: true },
  count: { type: Number, required: true },
});

defineEmits(['move-up', 'move-down', 'delete']);
</script>
