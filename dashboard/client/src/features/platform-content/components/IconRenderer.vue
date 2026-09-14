<template>
  <component
    :is="icon"
    :size="size"
    :stroke-width="strokeWidth"
    v-bind="$attrs"
  />
</template>

<script setup>
import { computed } from 'vue';
import { resolveIcon } from './iconRegistry.js';

const props = defineProps({
  iconKey: { type: String, required: true },
  size: { type: [Number, String], default: 24 },
  strokeWidth: { type: [Number, String], default: 2 },
});

const icon = computed(() => resolveIcon(props.iconKey));
</script>
