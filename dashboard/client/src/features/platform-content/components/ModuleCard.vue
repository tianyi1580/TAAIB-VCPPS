<template>
  <article class="content-card" :class="`tone-${card.tone || 'neutral'}`">
    <div class="content-card-icon" aria-hidden="true">
      <IconRenderer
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
import IconRenderer from './IconRenderer.vue';

defineProps({
  card: { type: Object, required: true },
});
</script>
