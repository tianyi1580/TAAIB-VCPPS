<script setup lang="ts">
import { computed } from 'vue';
import { iconRegistry } from '../utils/iconRegistry';
const props = withDefaults(defineProps<{ name: string; size?: number; strokeWidth?: number }>(), { size: 24, strokeWidth: 1.8 });
const component = computed(() => iconRegistry[props.name as keyof typeof iconRegistry] ?? iconRegistry.settings);
</script>
<template>
  <component :is="component" :size="size" :stroke-width="strokeWidth" aria-hidden="true" />
</template>
