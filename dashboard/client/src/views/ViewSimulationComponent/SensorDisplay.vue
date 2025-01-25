<script setup lang="ts">
// @ts-nocheck
import { ref, computed, defineProps } from 'vue';
import type { Sensor } from '@/types/simulation';
import SensorChart from './SensorChart.vue';

const props = defineProps<{
  sensor: Sensor;
  pollingInterval: number;
}>();

const showConfig = ref(false);
const showChart = ref(false);

const valueColor = computed(() => {
  const value = props.sensor.value;
  return value >= props.sensor.minRange && value <= props.sensor.maxRange
    ? 'text-green-400'
    : 'text-red-400';
});
</script>

<template>
  <div class="card-dark rounded-lg shadow p-4">
    <div class="flex justify-between items-center mb-2">
      <h3 class="text-lg font-medium text-gray-100">{{ sensor.name }}</h3>
      <div class="flex gap-2">
        <button
          @click="showConfig = !showConfig"
          class="p-2 bg-light-orange-button rounded-full text-gray-300 hover:text-gray-100"
        >
          <span class="material-icons">settings</span>
        </button>
        <button
          @click="showChart = !showChart"
          class="p-2 bg-light-orange-button rounded-full text-gray-300 hover:text-gray-100"
        >
          <span class="material-icons">trending_up</span>
        </button>
      </div>
    </div>

    <div class="flex items-baseline gap-2">
      <span :class="valueColor" class="text-2xl font-bold">
        {{ sensor.value.toFixed(1) }}
      </span>
      <span class="text-gray-400">{{ sensor.unit }}</span>
    </div>

    <!-- Configuration Side Panel -->
    <div
      v-if="showConfig"
      class="fixed inset-y-0 right-0 w-96 card-dark shadow-lg transform transition-transform duration-300 z-50"
    >
      <div class="p-6">
        <div class="flex justify-between items-center mb-6">
          <h4 class="text-xl font-bold text-gray-100">Sensor Configuration</h4>
          <button
            @click="showConfig = false"
            class="p-2 bg-light-orange-button rounded-full text-gray-300 hover:text-gray-100"
          >
            <span class="material-icons">close</span>
          </button>
        </div>
        <div class="space-y-4">
          <div>
            <label class="text-sm text-gray-400">Range</label>
            <div class="flex gap-2 items-center mt-1">
              <span class="text-gray-300">{{ sensor.minRange }}</span>
              <div class="flex-1 h-2 bg-light-orange rounded">
                <div
                  class="h-full bg-orange rounded"
                  :style="{
                    width: `${
                      ((sensor.value - sensor.minRange) /
                        (sensor.maxRange - sensor.minRange)) *
                      100
                    }%`
                  }"
                ></div>
              </div>
              <span class="text-gray-300">{{ sensor.maxRange }}</span>
            </div>
          </div>
          <div>
            <label class="text-sm text-gray-400">Randomness</label>
            <div class="text-gray-200 mt-1">{{ sensor.randomness }}</div>
          </div>
          <div>
            <label class="text-sm text-gray-400">Error Rate</label>
            <div class="text-gray-200 mt-1">{{ sensor.errorRate }}%</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Chart Side Panel -->
    <div
      v-if="showChart"
      class="fixed inset-y-0 right-0 w-[600px] card-dark shadow-lg transform transition-transform duration-300 z-50"
    >
      <div class="p-6">
        <div class="flex justify-between items-center mb-6">
          <h4 class="text-xl font-bold text-gray-100">Live Readings</h4>
          <button
            @click="showChart = false"
            class="p-2 bg-light-orange-button rounded-full text-gray-300 hover:text-gray-100"
          >
            <span class="material-icons">close</span>
          </button>
        </div>
        <SensorChart
          :sensor="sensor"
          :polling-interval="pollingInterval"
        />
      </div>
    </div>
  </div>
</template>
