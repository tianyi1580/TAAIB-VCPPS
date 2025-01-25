<template>
  <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
    <div
      v-for="area in areas"
      :key="area.id"
      class="relative group"
    >
      <div
        class="card cursor-pointer transition-all duration-300 hover:scale-105"
        :class="{ 'ring-2 ring-blue-500': modelValue.includes(area.id) }"
        @click="toggleSelection(area.id)"
      >
        <div class="absolute top-4 right-4">
          <input
            type="checkbox"
            :name="name"
            :id="area.id"
            :value="area.id"
            :checked="modelValue.includes(area.id)"
            class="hidden"
          />
          <div
            class="w-6 h-6 rounded-full border-2 flex items-center justify-center"
            :class="modelValue.includes(area.id) ? 'border-blue-500 bg-blue-500' : 'border-gray-400'"
          >
            <CheckIcon v-if="modelValue.includes(area.id)" class="w-4 h-4 text-white" />
          </div>
        </div>

        <div class="flex items-center space-x-4">
          <div>
            <h3 class="text-md flex gap-2 font-medium text-white" v-html="area.name"></h3>
            <p class="text-sm text-gray-400">{{ area.description }}</p>
          </div>
        </div>

        <div class="mt-4 grid grid-cols-2 gap-4">
          <div class="text-sm text-gray-400">
            <span class="block font-medium">Sensors:</span>
            {{ area.sensors.length }}
          </div>
          <div class="text-sm text-gray-400">
            <span class="block font-medium">Actuators:</span>
            {{ area.actuators.length }}
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { CheckIcon } from '@heroicons/vue/24/outline'
import type { ProductionArea } from '@/types/simulation'

const props = defineProps<{
  modelValue: string[]
  areas: ProductionArea[]
  name: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string[]): void
}>()

const toggleSelection = (areaId: string) => {
  const index = props.modelValue.indexOf(areaId)
  if (index > -1) {
    emit('update:modelValue', props.modelValue.filter(id => id !== areaId))
  } else {
    emit('update:modelValue', [...props.modelValue, areaId])
  }
}
</script>