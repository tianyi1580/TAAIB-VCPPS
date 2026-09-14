<template>
  <article class="content-card" :class="`tone-${card.tone || 'neutral'}`">
    <div class="content-card-icon" aria-hidden="true">
      <IconRenderer
        v-if="card.iconKey"
        :icon-key="card.iconKey"
        :size="36"
        :stroke-width="1.75"
        class="content-card-vector-icon"
      />
      <img
        v-else-if="card.iconAsset"
        class="content-card-icon-asset"
        :src="card.iconAsset"
        alt=""
      />
    </div>
    <div class="content-card-copy">
      <h3>{{ card.title }}</h3>
      <p>{{ card.body }}</p>
    </div>
  </article>
</template>

<script setup>
import IconRenderer from './IconRenderer.vue';

defineProps({
  card: { type: Object, required: true },
});
</script>
