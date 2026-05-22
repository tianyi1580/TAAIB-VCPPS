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
        v-for="actuator in actuators"
        :key="actuator.id"
        class="flex-1 space-x-4 p-4 card-dark rounded-lg"
      >
        <div class="flex-1 space-y-4">
          <div class="flex items-start space-x-4">
            <div class="flex-shrink-0">
              <component
                :is="actuator.icon"
                class="w-8 h-8 text-green-500 transition-transform duration-300 group-hover:scale-110"
              />
            </div>

            <div class="flex-1 space-y-4">
              <h4 class="text-gray-300 font-medium flex items-center gap-2">
                  <Gauge class="h-4 w-4 text-blue-400" />
                  {{ actuator.id }} — {{ actuator.name }}
                  <p class="text-sm text-gray-400 italic">
                    {{ actuator.type }} - {{ actuator.unit=='Custom' ?  actuator.customUnit:actuator.unit }}
                  </p>
                </h4>

              <div class="form-group mt-3">
                <label for="type" class="text-sm font-medium text-gray-300"
                >Machine: </label>
                <div class="relative mt-1">
                  <select
                      v-model="actuator.machine"
                      required
                      class="input-field pl-10 py-3 rounded-md  focus:ring focus:ring-orange w-full">
                    <option value="" disabled selected hidden>
                      Select an option
                    </option>
                    <option v-for="machinary in machinaries" :key="machinary.id" :value="machinary.id">
                      {{ machinary.id }}{{ machinary.name ? ': ' + machinary.name : '' }}
                    </option>
                  </select>
                </div>
              </div>
              <div class="grid grid-cols-2 gap-4 mt-1">
                <!-- Column 1 -->
                <div class="form-group mt-3 gap-4">
                  <div class="form-check">
                    <input class="form-check-input" type="checkbox" value="Timer-Based" v-model="actuator.triggers" id="timer" />
                    <label class="form-check-label" for="timer"> Timer - Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Sensor-Threshold-Based" v-model="actuator.triggers" id="sensor" />
                    <label class="form-check-label" for="sensor"> Sensor - Threshold-Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Counter-Based" v-model="actuator.triggers" id="counter" />
                    <label class="form-check-label" for="counter"> Counter - Based </label>
                  </div>
                </div>

                <!-- Column 2 -->
                <div class="form-group mt-3 gap-4">
                  <div class="form-check">
                    <input class="form-check-input" type="checkbox" value="Safety-Interlocked-Based" v-model="actuator.triggers" id="safety" />
                    <label class="form-check-label" for="safety"> Safety & Interlocked - Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Logical-AND-OR-Based" v-model="actuator.triggers" id="logical" />
                    <label class="form-check-label" for="logical"> Logical AND/OR - Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Emergency-Stop-Rules" v-model="actuator.triggers" id="emergency" />
                    <label class="form-check-label" for="emergency"> Emergency Stop - Rules </label>
                  </div>
                </div>

                <!-- Column 3 -->
                <div class="form-group mt-3 gap-4">
                  <div class="form-check">
                    <input class="form-check-input" type="checkbox" value="Mode-Based" v-model="actuator.triggers" id="mode" />
                    <label class="form-check-label" for="mode"> Mode - Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Sequence-Control-Based" v-model="actuator.triggers" id="sequence" />
                    <label class="form-check-label" for="sequence"> Sequence Control - Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Communication-Based" v-model="actuator.triggers" id="communication" />
                    <label class="form-check-label" for="communication"> Communication - Based </label>
                  </div>
                </div>
              </div>
              <div class="grid grid-cols-2 gap-4">
                <div class="form-group  gap-4">
                  <label  class="text-sm text-gray-400">Start Value ({{ actuator.unit=='Custom' ?  actuator.customUnit:actuator.unit }})</label>
                  <div class="relative mt-2">
                    <input
                    placeholder="Enter value"
                      type="number"
                      v-model.number="actuator.start"
                      :min="actuator.range[0]"
                      :max="actuator.range[1]"
                      class="w-fulltext-white rounded-lg p-2 border input-field focus:ring focus:ring-orange no-spinner"
                      @input="updateValue"
                    />
                    <span class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400">
                      {{ actuator.unit=='Custom' ?  actuator.customUnit:actuator.unit }}
                    </span>
                  </div>
                </div>

                <div class="form-group">
                  <label  class="text-sm text-gray-400">End Value ({{ actuator.unit=='Custom' ?  actuator.customUnit:actuator.unit }})</label>
                  <div class="relative mt-2">
                    <input
                    placeholder="Enter value"
                      type="number"
                      v-model.number="actuator.end"
                      :min="actuator.range[0]"
                      :max="actuator.range[1]"
                      class="w-full text-white rounded-lg p-2 border  input-field focus:ring focus:ring-orange no-spinner"
                    />
                    <span class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400">
                    {{ actuator.unit=='Custom' ?  actuator.customUnit:actuator.unit }}
                    </span>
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
import type { Actuator, ActuatorValue } from '@/types/simulation'
import { Gauge } from "lucide-vue-next";

const props = defineProps<{
  modelValue: Record<string, ActuatorValue>
  actuators: Actuator[],
  machinaries:any[]
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: Record<string, ActuatorValue>): void
}>()

const localValue = ref<Record<string, ActuatorValue>>(props.modelValue)

watch(() => props.modelValue, (newValue) => {
  localValue.value = newValue
})

const updateValue = () => {
  emit('update:modelValue', localValue.value)
}
</script>
