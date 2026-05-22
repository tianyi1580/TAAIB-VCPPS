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
        v-for="sensor in sensors"
        :key="sensor.id"
        class="flex-1  space-x-4 p-4 card-dark rounded-lg"
      >
        <div class="flex-1 space-y-4">
          <div class="flex items-start space-x-4">
            <div class="flex-shrink-0">
              <component
                :is="sensor.icon"
                class="w-8 h-8 text-blue-500 transition-transform duration-300 group-hover:scale-110"
              />
            </div>

            <div class="flex-1 space-y-4">
              <h4 class="text-gray-300 font-medium flex items-center gap-2">
                <Gauge class="h-4 w-4 text-blue-400" />
                {{ sensor.id }} — {{ sensor.name }}
                <p class="text-sm text-gray-400 italic">({{ sensor.unit=='Custom' ?  sensor.customUnit:sensor.unit }})
                  <!-- - {{ sensor.unit }} -->
                </p>
              </h4>

              <div class="form-group mt-3">
                <label for="type" class="text-sm font-medium text-gray-300"
                >Machine: </label>
                <div class="relative mt-1">
                  <select
                      v-model="sensor.machine"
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

              <div class="grid grid-cols-2 gap-4">
                <div class="form-group gap-4">
                  <label class="text-sm text-gray-400"
                    >Start Value </label
                  >
                  <div class="relative mt-2">

                    <input
                    placeholder="Enter value"
                      type="number"
                      v-model.number="sensor.minRange"
                      :min="sensor.range[0]"
                      :max="sensor.range[1]"
                      class="w-full input-field focus:ring focus:ring-orange text-white rounded-lg p-2 border  no-spinner"
                      @input="updateValue"
                    />
                    <span
                      class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400"
                    >
                      {{ sensor.unit=='Custom' ?  sensor.customUnit:sensor.unit }}
                    </span>
                  </div>
                </div>



                <div class="form-group gap-4">
                  <label class="text-sm text-gray-400"
                    >End Value </label
                  >
                  <div class="relative mt-2">
                    <input
                    placeholder="Enter value"
                      type="number"
                      v-model.number="sensor.maxRange"
                      :min="sensor.range[0]"
                      :max="sensor.range[1]"
                      class="w-full text-white rounded-lg p-2 border input-field focus:ring focus:ring-orange no-spinner"
                      @input="updateValue"
                    />
                    <span
                      class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400"
                    >
                      {{ sensor.unit=='Custom' ?  sensor.customUnit:sensor.unit }}
                    </span>
                  </div>
                </div>

                <div class="form-group gap-4">
                  <label  class="text-sm text-gray-400" >Randomness (%)</label>

                  <div class="relative mt-2">
                    <input
                    placeholder="Enter value"
                      type="number"
                      v-model.number="sensor.randomness"
                      min="0"
                      max="100"
                       class="w-full  text-white rounded-lg p-2 border input-field focus:ring focus:ring-orange no-spinner"
                      @input="updateValue"
                    />
                    <span
                      class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400"
                    >
                      %
                    </span>
                  </div>
                </div>

                <div class="form-group gap-4">
                  <label  class="text-sm text-gray-400" >Error Rate (%)</label>
                  <div class="relative mt-2">
                    <input
                    placeholder="Enter value"
                      type="number"
                      v-model.number="sensor.errorRate"
                      min="0"
                      max="100"
                       class="w-full text-white rounded-lg p-2 border input-field focus:ring focus:ring-orange  no-spinner"
                      @input="updateValue"
                    />
                    <span
                      class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400"
                    >
                      %
                    </span>
                  </div>
                </div>
                <div class="form-group gap-4">
                  <label  class="text-sm text-gray-400 block mb-1" >Location</label>
                  <label>
                    <input type="radio" value="Input" v-model="sensor.location" />
                    Input
                  </label>
                  <label>
                    <input type="radio" value="Inside" v-model="sensor.location" />
                    Inside
                  </label>
                  <label>
                    <input type="radio" value="Outside" v-model="sensor.location" />
                    Outside
                  </label>
                </div>
                <div class="form-group gap-4">
                  <label class="text-sm text-gray-400 block mb-1">Sensor Mode</label>
                  <label>
                    <input type="radio" value="Single" v-model="sensor.mode" />
                    Single
                  </label>
                  <label>
                    <input type="radio" value="Multi" v-model="sensor.mode" />
                    Multi
                  </label>
                </div>

                <div v-show="sensor.mode === 'Multi'" class="form-group gap-4">
                  <label class="text-sm text-gray-400">Quantity</label>
                  <div class="relative mt-2">
                    <input
                        placeholder="Enter Quantity"
                        type="number"
                        v-model.number="sensor.multiqty"
                        min="0"
                        max="100"
                        class="w-full text-white rounded-lg p-2 border input-field focus:ring focus:ring-orange no-spinner"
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

<script setup lang="ts">
import { ref, watch } from "vue";
import type { Sensor, SensorValue } from "@/types/simulation";
import { Gauge } from "lucide-vue-next";

const props = defineProps<{
  modelValue: Record<string, SensorValue>;
  sensors: Sensor[];
  machinaries:any[]
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: Record<string, SensorValue>): void;
}>();

const localValue = ref<Record<string, SensorValue>>(props.modelValue);
console.log("Test");
console.log(localValue);
watch(
  () => props.modelValue,
  (newValue) => {
    localValue.value = newValue;
  }
);

const updateValue = () => {
  emit("update:modelValue", localValue.value);
};
</script>

<style scoped>
/* Hide the number input spinners */
.no-spinner::-webkit-outer-spin-button,
.no-spinner::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.no-spinner {
  -moz-appearance: textfield;
}
</style>
