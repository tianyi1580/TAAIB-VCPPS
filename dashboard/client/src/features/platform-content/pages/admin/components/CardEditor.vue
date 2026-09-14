<template>
  <article class="admin-card-editor">
    <header class="admin-card-editor-header">
      <div class="admin-card-editor-title">
        <img
          v-if="usesAssetIcon"
          :src="card.iconAsset"
          alt=""
          class="admin-card-preview-icon admin-card-preview-asset"
        />
        <IconRenderer
          v-else
          :icon-key="card.iconKey"
          :size="20"
          :stroke-width="1.75"
          class="admin-card-preview-icon"
        />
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
        <span>Icon source</span>
        <select v-model="card.iconSource">
          <option value="asset">Design guide PNG</option>
          <option value="vector">Lucide vector</option>
        </select>
      </label>
      <label v-if="card.iconSource === 'vector'">
        <span>Lucide icon</span>
        <select v-model="card.iconKey">
          <option v-for="icon in iconOptions" :key="icon" :value="icon">{{ icon }}</option>
        </select>
      </label>
      <label v-else class="span-two">
        <span>PNG asset path</span>
        <input v-model.trim="card.iconAsset" type="text" maxlength="240" placeholder="/content-icons/erp-example.png" />
        <small>Seeded design-guide crops live under /content-icons/</small>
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
      <label class="admin-toggle-field">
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
import { computed } from 'vue';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-vue-next';
import IconRenderer from '../../../components/IconRenderer.vue';

const props = defineProps({
  card: { type: Object, required: true },
  index: { type: Number, required: true },
  count: { type: Number, required: true },
  iconOptions: { type: Array, required: true },
});

defineEmits(['move-up', 'move-down', 'delete']);

const usesAssetIcon = computed(() =>
  props.card.iconSource === 'asset' && Boolean(props.card.iconAsset),
);
</script>
