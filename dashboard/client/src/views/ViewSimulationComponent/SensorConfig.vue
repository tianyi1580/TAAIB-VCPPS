<script setup lang="ts">
import { ref } from 'vue';
import type { Sensor } from '@/types/simulation';

const props = defineProps<{
  sensor: Sensor;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const config = ref({ ...props.sensor });
</script>

<template>
  <div class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-end">
    <div class="bg-white w-96 h-full p-6 overflow-y-auto">
      <div class="flex justify-between items-center mb-6">
        <h2 class="text-xl font-bold">Sensor Configuration</h2>
        <button
          @click="emit('close')"
          class="text-gray-500 hover:text-gray-700"
        >
          ×
        </button>
      </div>

      <div class="space-y-4">
        <div>
          <label class="block text-sm font-medium text-gray-700">Name</label>
          <input
            v-model="config.name"
            type="text"
            class="mt-1 block w-full rounded-md border-gray-300 shadow-sm"
          />
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700"
            >Min Range</label
          >
          <input
            v-model="config.minRange"
            type="number"
            class="mt-1 block w-full rounded-md border-gray-300 shadow-sm"
          />
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700"
            >Max Range</label
          >
          <input
            v-model="config.maxRange"
            type="number"
            class="mt-1 block w-full rounded-md border-gray-300 shadow-sm"
          />
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700"
            >Randomness</label
          >
          <input
            v-model="config.randomness"
            type="number"
            class="mt-1 block w-full rounded-md border-gray-300 shadow-sm"
          />
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700"
            >Error Rate</label
          >
          <input
            v-model="config.errorRate"
            type="number"
            class="mt-1 block w-full rounded-md border-gray-300 shadow-sm"
          />
        </div>
      </div>
    </div>
  </div>
</template>
