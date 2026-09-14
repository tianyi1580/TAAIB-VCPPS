<template>
  <article class="card cards menu h-full content-module-card">
    <div class="items-center">
      <img
        v-if="card.iconAsset"
        class="inline"
        :src="card.iconAsset"
        :alt="card.title"
      />
      <div v-else class="content-module-icon-fallback" aria-hidden="true">
        <IconRenderer :icon-key="card.iconKey" class="h-20 w-20 text-[#ECBE41]" />
      </div>
      <p class="text-center">{{ card.title }}</p>
      <p v-if="card.body" class="content-module-body">{{ card.body }}</p>
    </div>
  </article>
</template>

<script setup>
import IconRenderer from './IconRenderer.vue';

defineProps({
  card: { type: Object, required: true },
});
</script>
