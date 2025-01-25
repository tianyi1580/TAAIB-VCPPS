<script setup lang="ts">
import { ref } from 'vue';
import type { ProductionProcess } from '@/types/simulation';
import { mockSimulations } from '../mock/simulations';
import SimulationCard from './SimulationCard.vue';
import SimulationDetails from './SimulationDetails.vue';

const simulations = ref<ProductionProcess[]>(mockSimulations);
const selectedSimulation = ref<ProductionProcess | null>(null);
const pollingInterval = ref(1000);

const openSimulation = (simulation: ProductionProcess) => {
  selectedSimulation.value = simulation;
};

const closeSimulation = () => {
  selectedSimulation.value = null;
};
</script>

<template>
  <div class="min-h-screen cards p-6">
    <div class="max-w-7xl mx-auto">
      <!-- Global Polling Control -->
      <div class="bg-black-card  rounded-lg shadow-lg p-4 mb-6">
        <label class="block text-sm font-medium text-gray-300 mb-2">
          Polling Interval (milliseconds)
        </label>
        <input
          v-model="pollingInterval"
          type="number"
          min="100"
          step="100"
          class=" bg-light-orange text-gray-100 w-48 rounded-md border-gray-600 shadow-sm focus:border-blue-500 focus:ring-blue-500"
        />
      </div>

      <!-- Simulations Grid -->
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        <SimulationCard
          v-for="simulation in simulations"
          :key="simulation.id"
          :simulation="simulation"
          @click="openSimulation(simulation)"
        />
      </div>

      <!-- Simulation Details Modal -->
      <SimulationDetails
        v-if="selectedSimulation"
        :simulation="selectedSimulation"
        :polling-interval="pollingInterval"
        @close="closeSimulation"
      />
    </div>
  </div>
</template>
