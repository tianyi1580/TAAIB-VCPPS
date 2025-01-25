<script setup lang="ts">
import { computed } from 'vue';
import type { ProductionProcess } from '@/types/simulation';

const props = defineProps<{
  simulation: ProductionProcess;
}>();

const statusColor = computed(() => {
  switch (props.simulation.status) {
    case 'active':
      return 'bg-green-900 text-green-100';
    case 'completed':
      return 'bg-blue-900 text-blue-100';
    case 'paused':
      return 'bg-yellow-900 text-yellow-100';
    default:
      return 'bg-gray-700 text-gray-100';
  }
});
</script>

<template>
  <div
    class="bg-black-card  rounded-lg shadow-lg p-6 cursor-pointer transform transition-transform hover:scale-102 hover:shadow-xl border border-gray-700"
    @click="$emit('click')"
  >
    <div class="flex justify-between items-start mb-4">
      <h2 class="text-xl font-bold text-gray-100">{{ simulation.skuName }}</h2>
      <span
        :class="[
          'px-3 py-1 rounded-full text-sm font-medium',
          statusColor
        ]"
      >
        {{ simulation.status }}
      </span>
    </div>

    <div class="space-y-3">
      <div class="flex justify-between">
        <span class="text-sm text-gray-400">Progress</span>
        <span class="text-sm font-medium text-gray-200">
          {{ simulation.currentOutput }}/{{ simulation.target }}
        </span>
      </div>
      <div class="flex justify-between">
        <span class="text-sm text-gray-400">Runtime</span>
        <span class="text-sm font-medium text-gray-200">{{ simulation.runtime }}h</span>
      </div>
      <div class="flex justify-between">
        <span class="text-sm text-gray-400">Areas</span>
        <span class="text-sm font-medium text-gray-200">
          {{ simulation.productionAreas.length }}
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hover\:scale-102:hover {
  transform: scale(1.02);
}
</style>
