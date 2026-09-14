<template>
  <article class="admin-card-editor">
    <header>
      <div class="admin-card-editor-title">
        <img v-if="card.iconAsset" class="admin-seeded-icon" :src="card.iconAsset" alt="" />
        <IconRenderer v-else :icon-key="card.iconKey" :size="20" />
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
        <input v-model.trim="card.title" type="text" maxlength="160" />
      </label>
      <label>
        <span>Icon</span>
        <select v-model="card.iconKey">
          <option v-for="icon in iconOptions" :key="icon" :value="icon">{{ icon }}</option>
        </select>
      </label>
      <label class="span-two">
        <span>Seeded icon asset (optional)</span>
        <input v-model.trim="card.iconAsset" type="text" maxlength="240" placeholder="/content-icons/…" />
        <small>Seeded assets are exact crops from the supplied design guide. Clear this path to use the vector icon selected above.</small>
      </label>
      <label>
        <span>Accent tone</span>
        <select v-model="card.tone">
          <option value="blue">Blue</option>
          <option value="teal">Teal</option>
          <option value="orange">Orange</option>
          <option value="neutral">Neutral</option>
        </select>
      </label>
      <label class="inline-check">
        <input v-model="card.enabled" type="checkbox" />
        <span>Visible</span>
      </label>
    </div>

    <label class="admin-field-block">
      <span>Description</span>
      <textarea v-model.trim="card.body" rows="4" maxlength="700"></textarea>
      <small>{{ card.body.length }}/700</small>
    </label>
  </article>
</template>

<script setup>
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-vue-next';
import IconRenderer from '../../../components/IconRenderer.vue';

defineProps({
  card: { type: Object, required: true },
  index: { type: Number, required: true },
  count: { type: Number, required: true },
  iconOptions: { type: Array, required: true }
});

defineEmits(['move-up', 'move-down', 'delete']);
</script>
