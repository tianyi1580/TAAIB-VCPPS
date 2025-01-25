<script setup lang="ts">
import { computed, defineProps } from 'vue';
import type { ProductionArea as ProductionAreaType } from '@/types/simulation';
import SensorDisplay from './SensorDisplay.vue';

const props = defineProps<{
  area: ProductionAreaType;
  pollingInterval: number;
}>();

const statusColor = computed(() => {
  return props.area.status === 'running'
    ? 'bg-green-900 text-green-100'
    : 'bg-red-900 text-red-100';
});
</script>

<template>
  <div class="bg-black-card rounded-lg shadow-lg p-6">
    <div class="flex  justify-between items-center mb-4">
      <h2 class="text-xl font-bold text-gray-100">{{ area.name }}</h2>
      <span
        :class="[
          'px-3 py-1 rounded-full text-sm font-medium',
          statusColor
        ]"
      >
        {{ area.status }}
      </span>
    </div>

    <div class="grid grid-cols-2 gap-4 mb-6">
      <div>
        <span class="text-sm text-gray-400">Downtime</span>
        <div class="text-lg font-medium text-gray-100">
          {{ area.downtimePercentage }}%
        </div>
      </div>
      <div>
        <span class="text-sm text-gray-400">Error Rate</span>
        <div class="text-lg font-medium text-gray-100">
          {{ area.errorRate }}%
        </div>
      </div>
    </div>

    <div class="space-y-4">
      <SensorDisplay
        v-for="sensor in area.sensors"
        :key="sensor.id"
        :sensor="sensor"
        :polling-interval="pollingInterval"
      />
    </div>
  </div>
</template>
