<script setup lang="ts">
// @ts-nocheck
import { computed } from 'vue';
import type { ProductionProcess } from '../types/production';

const props = defineProps<{
  process: ProductionProcess;
}>();

const progress = computed(() => {
  return (props.process.currentOutput / props.process.target) * 100;
});
</script>

<template>
  <div class="bg-black-card rounded-lg shadow-lg p-6 mb-6">
    <div class="flex justify-between items-center mb-4">
      <div>
        <h1 class="text-2xl font-bold text-gray-100">{{ process.skuName }}</h1>
        <p class="text-gray-400">Started: {{ new Date(process.startTime).toLocaleString() }}</p>
      </div>
      <div class="text-right">
        <div class="text-sm text-gray-400">Progress</div>
        <div class="text-xl font-bold text-gray-100">
          {{ process.currentOutput }}/{{ process.target }}
        </div>
      </div>
    </div>

    <div class="h-2 bg-light-orange rounded-full mb-4">
      <div
        class="h-full bg-orange rounded-full transition-all duration-500"
        :style="{ width: `${progress}%` }"
      ></div>
    </div>

    <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
      <div>
        <span class="text-sm text-gray-400">Runtime</span>
        <div class="text-lg font-medium text-gray-100">{{ process.runtime }}h</div>
      </div>
      <div>
        <span class="text-sm text-gray-400">Downtime</span>
        <div class="text-lg font-medium text-gray-100">{{ process.downtime }}h</div>
      </div>
      <div>
        <span class="text-sm text-gray-400">Error Rate</span>
        <div class="text-lg font-medium text-gray-100">{{ process.errorRate }}%</div>
      </div>
      <div>
        <span class="text-sm text-gray-400">Throughput</span>
        <div class="text-lg font-medium text-gray-100">{{ process.throughput }}/h</div>
      </div>
    </div>
  </div>
</template>
