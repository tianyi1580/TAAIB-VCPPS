<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch, defineProps } from 'vue';
import type { ProductionProcess } from '@/types/simulation';
import ProcessHeader from './ProcessHeader.vue';
import ProductionArea from './ProductionArea.vue';

const props = defineProps<{
  simulation: ProductionProcess;
  pollingInterval: number;
}>();

const localSimulation = ref<ProductionProcess>({ ...props.simulation });
let pollingTimer: NodeJS.Timeout;

const startPolling = () => {
  clearInterval(pollingTimer);
  pollingTimer = setInterval(() => {
    // Simulate data update
    localSimulation.value.productionAreas.forEach((area:any) => {
      area.sensors.forEach((sensor:any) => {
        const randomChange = (Math.random() - 0.5) * sensor.randomness;
        sensor.value = Math.max(sensor.minRange * 0.8,
          Math.min(sensor.maxRange * 1.2, sensor.value + randomChange));
      });
    });
  }, props.pollingInterval);
};

watch(() => props.pollingInterval, startPolling);

onMounted(startPolling);
onUnmounted(() => clearInterval(pollingTimer));
</script>

<template>
  <div
    class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50"
    @click.self="$emit('close')"
  >
    <div class="card-dark rounded-lg shadow-xl w-11/12 max-w-6xl max-h-[90vh] overflow-y-auto p-6">
      <div class="flex justify-between items-center mb-6">
        <h1 class="text-2xl font-bold text-gray-100">
          Simulation Details
        </h1>
        <button
          @click="$emit('close')"
          class="text-gray-400 hover:text-gray-200"
        >
          <span class="text-2xl">×</span>
        </button>
      </div>

      <ProcessHeader :process="localSimulation" />

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
        <ProductionArea
          v-for="area in localSimulation.productionAreas"
          :key="area.id"
          :area="area"
          :polling-interval="pollingInterval"
        />
      </div>
    </div>
  </div>
</template>
