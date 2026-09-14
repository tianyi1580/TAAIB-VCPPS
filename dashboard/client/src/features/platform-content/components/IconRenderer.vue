<template>
  <component :is="icon" v-bind="$attrs" />
</template>

<script setup>
import { computed } from 'vue';
import { resolveIcon } from './iconRegistry.js';

const props = defineProps({
  iconKey: { type: String, required: true }
});

const icon = computed(() => resolveIcon(props.iconKey));
</script>
