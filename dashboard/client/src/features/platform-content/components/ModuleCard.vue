<template>
  <article class="content-card" :class="`tone-${card.tone || 'neutral'}`">
    <div class="content-card-icon" aria-hidden="true">
      <img
        v-if="usesAssetIcon"
        class="content-card-icon-asset"
        :src="card.iconAsset"
        alt=""
      />
      <IconRenderer
        v-else
        :icon-key="card.iconKey"
        :size="36"
        :stroke-width="1.75"
        class="content-card-vector-icon"
      />
    </div>
    <div class="content-card-copy">
      <h3>{{ card.title }}</h3>
      <p>{{ card.body }}</p>
    </div>
  </article>
</template>

<script setup>
import { computed } from 'vue';
import IconRenderer from './IconRenderer.vue';

const props = defineProps({
  card: { type: Object, required: true },
});

const usesAssetIcon = computed(() =>
  props.card.iconSource === 'asset' && Boolean(props.card.iconAsset),
);
</script>
