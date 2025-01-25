<script setup lang="ts">
import { computed } from 'vue';
import { ChartBarIcon, WrenchScrewdriverIcon } from '@heroicons/vue/24/outline';
import type { Sensor } from '@/types/simulation';

const props = defineProps<{
  sensor: Sensor;
}>();

const emit = defineEmits<{
  (e: 'openConfig'): void;
  (e: 'openGraph'): void;
}>();

const isInRange = computed(() => {
  return (props.sensor.value ?? 0) >= (props.sensor.minRange ?? 0) && (props.sensor.value ?? 0) <= (props.sensor.maxRange ?? 0);
});
</script>

<template>
  <div class="bg-white rounded-lg shadow p-4">
    <div class="flex justify-between items-center mb-2">
      <h3 class="font-medium text-gray-900">{{ sensor.name }}</h3>
      <div class="flex space-x-2">
        <button
          @click="emit('openConfig')"
          class="p-1 hover:bg-gray-100 rounded-full"
        >
          <WrenchScrewdriverIcon class="h-5 w-5 text-gray-500" />
        </button>
        <button
          @click="emit('openGraph')"
          class="p-1 hover:bg-gray-100 rounded-full"
        >
          <ChartBarIcon class="h-5 w-5 text-gray-500" />
        </button>
      </div>
    </div>
    <div class="flex items-center justify-between">
      <span
        :class="[
          'text-2xl font-semibold',
          isInRange ? 'text-green-600' : 'text-red-600'
        ]"
      >
        {{ sensor.value }} {{ sensor.unit }}
      </span>
      <span class="text-sm text-gray-500">{{ sensor.type }}</span>
    </div>
  </div>
</template>