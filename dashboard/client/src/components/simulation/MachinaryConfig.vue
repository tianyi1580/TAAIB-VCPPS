<template>
  <div class="grid grid-cols-2 gap-12 justify-between">
    <TransitionGroup
      enter-active-class="transition duration-300 ease-out"
      enter-from-class="transform -translate-y-4 opacity-0"
      enter-to-class="transform translate-y-0 opacity-100"
      leave-active-class="transition duration-200 ease-in"
      leave-from-class="transform translate-y-0 opacity-100"
      leave-to-class="transform -translate-y-4 opacity-0"
    >
      <div
        v-for="machinary in machinaries"
        :key="machinary.id"
        class="flex-1 space-x-4 p-4 card-dark rounded-lg"
      >
        <div class="flex-1 space-y-4">
          <div class="flex items-start space-x-4">
            <div class="flex-shrink-0">
              <component
                :is="machinary.icon"
                class="w-8 h-8 text-green-500 transition-transform duration-300 group-hover:scale-110"
              />
            </div>

            <div class="flex-1 space-y-4">
              <h4 class="text-gray-300 font-medium flex items-center gap-2">
                <Settings class="h-4 w-4 text-blue-400" />
                {{ machinary.id }} — {{ machinary.name }}
              </h4>


              <div class="grid grid-cols-2 gap-4">
                <div class="form-group  gap-4">
                  <label  class="text-sm text-gray-400">Capacity</label>
                  <div class="relative mt-2">
                    <input
                    placeholder="Enter value"
                      type="number"
                      v-model.number="machinary.capacity"
                      class="w-fulltext-white rounded-lg p-2 border input-field focus:ring focus:ring-orange no-spinner"
                      @input="updateValue"
                    />

                  </div>
                </div>


              </div>
            </div>
          </div>
        </div>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
/* Hide the spinner for number inputs */
.no-spinner::-webkit-outer-spin-button,
.no-spinner::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.no-spinner {
  -moz-appearance: textfield; /* Firefox */
}
</style>

<script setup lang="ts">
import { ref, watch } from 'vue'

import { Settings } from "lucide-vue-next";

const props = defineProps<{
  modelValue: Record<string, any>
  machinaries: any[]
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: Record<string, any>): void
}>()

const localValue = ref<Record<string, any>>(props.modelValue)

watch(() => props.modelValue, (newValue) => {
  localValue.value = newValue
})

const updateValue = () => {
  emit('update:modelValue', localValue.value)
}
</script>
