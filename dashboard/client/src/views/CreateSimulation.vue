<template>
  <!-- <div class="max-w-7xl mx-auto space-y-8 p-6"> -->
  <div class="flex items-start gap-6 lg:h-[82vh] lg:flex-nowrap flex-wrap w-[100%]">
    <div
        class="flex items-center flex-row lg:flex-col gap-2 cards rounded-lg shadow-lg overflow-auto w-[100%] lg:w-[60px] pt-4 px-4 pb-0 lg:py-4 lg:pt-0 lg:px-0 lg:pb-0">
      <button @click="addSKUButton" class="w-[50px] h-[50px] flex items-center justify-center">
        <TagIcon class="w-6 h-6"/>
      </button>
      <button @click="addProcessAreaButton" class="w-[50px] h-[50px] flex items-center justify-center">
        <AdjustmentsHorizontalIcon class="w-6 h-6"/>
      </button>
      <button @click="addPLCButton" class="w-[50px] h-[50px] flex items-center justify-center">
        <Cog6ToothIcon class="w-6 h-6"/>
      </button>

    </div>
    <div class="cards p-8 rounded-lg w-[100%] shadow-lg" style="height:auto!important;">
      <div class="flex justify-between items-center pb-8">
        <h2 class="text-2xl font-bold text-white">New Simulation</h2>
      </div>
      <div class="flex gap-1 items-center mb-8">
        <div
            v-for="step,i in getSteps()"
            style="cursor:pointer;user-select:none;"
        >
          <p
              @click="changeStep(i)"
              class="text-gray-400 mt-2 bg-black-card px-4 py-2 rounded-lg"
              :class="currentStep == i ? 'font-bold text-white': ''"
          >
            {{ step }}
          </p>
        </div>
      </div>
      <div class="mt-6" v-if="currentStep == 0">
        <div class="flex flex-wrap justify-between gap-8">
          <div class="form-group flex-1">
            <label for="processName" class="text-sm font-medium text-gray-300"
            >Simulation Name</label
            >
            <div class="relative mt-1">
              <input
                  type="text"
                  id="processName"
                  v-model="formData.processName"
                  required
                  placeholder="Enter a name"
                  class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                  :class="{ 'border-red-500': v$.processName.$error }"
              />
            </div>
            <span
                v-if="v$.processName.$error"
                class="text-sm text-red-500 mt-1"
            >
              {{ v$.processName.$errors[0].$message }}
            </span>
          </div>

          <div class="form-group flex-1">
            <label class="text-sm font-medium text-gray-300"
            >Production Time</label
            >
            <div class="relative mt-1">
              <select
                  v-model="formData.productionTime"
                  required
                  class="input-field pl-10 py-3 rounded-md  focus:ring focus:ring-orange w-full"
                  :class="{ 'border-red-500': v$.productionTime.$error }"
              >
                <option value="" disabled selected hidden>
                  Select an option
                </option>
                <option v-for="day in 31" :key="day" :value="day">
                  {{ day }} {{ day === 1 ? "Day" : "Days" }}
                </option>

                <option key="60" value="60">60 Days</option>
                <option key="90" value="90">90 Days</option>
              </select>
            </div>

            <span
                v-if="v$.productionTime.$error"
                class="text-sm text-red-500 mt-1"
            >
              {{ v$.productionTime.$errors[0].$message }}
            </span>
          </div>
          <div class="form-group flex-1">
            <label class="text-sm font-medium text-gray-300"
            >Simulation Speed Multiplier</label
            >
            <div class="relative mt-1">
              <select
                  v-model="formData.multiplier"
                  required
                  class="input-field pl-10 py-3  rounded-md  focus:ring focus:ring-orange w-full"
                  :class="{ 'border-red-500': v$.multiplier.$error }"
              >
                <option value="" disabled selected hidden>
                  Select an option
                </option>
                <option value="1">1x</option>
                <option value="10">10x</option>
                <option value="100">100x</option>
                <option value="1000">1000x</option>
              </select>
            </div>

            <span v-if="v$.multiplier.$error" class="text-sm text-red-500 mt-1">
              {{ v$.multiplier.$errors[0].$message }}
            </span>
          </div>

          <div class="form-group flex-1">
            <label for="productionTarget" class="text-sm font-medium text-gray-300"
            > Total Simulation Production Target</label
            >
            <div class="relative mt-1">
              <input
                  type="text"
                  id="productionTarget"
                  v-model="formData.productionTarget"
                  required
                  placeholder=""
                  class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"

              />
            </div>

          </div>
        </div>
      </div>
      <div v-else-if="currentStep == getSteps().length - 2">
        <template
            v-for="(plc1, index) in plcs"
            :key="plc1.id"
        >
          <div class="flex items-center justify-between">
            <h3
                class="text-xl flex gap-2 font-medium text-white py-4"
                v-html="`PLC ${index + 1}: ${plc1.type}`"
            ></h3>
          </div>
          <div class="grid grid-cols-2 gap-12 justify-between">


            <div class="flex-1 bg-black-card p-4 card-dark rounded-lg">
              <div class="form-group mt-3">
                <label for="name" class="text-sm font-medium text-gray-300"
                >Manufacturer: </label
                >
                <div class="relative  mt-1">
                  <select v-model="plc1.type"
                          class="input-field pl-10 py-3  rounded-md  focus:ring focus:ring-orange w-full">
                    <option disabled value="">Select PLC Type</option>
                    <option value="Siemens">Siemens</option>
                    <option value="Allen-Bradley">Allen-Bradley</option>
                    <option value="Schneider Electric">Schneider Electric</option>
                    <option value="Mitsubishi">Mitsubishi</option>
                    <option value="Omron">Omron</option>
                    <option value="Custom">Custom</option>
                  </select>

                </div>
              </div>
              <div class="form-group mt-3" v-show="plc1.type == 'Custom'">
                <label for="name" class="text-sm font-medium text-gray-300"
                >Name: </label
                >

                <div class="relative mt-1">
                  <input
                      type="text"
                      id="name"
                      v-model="plc1.name"
                      required
                      placeholder="Enter Custom PLC"
                      class="input-field pl-10   rounded-md focus:ring focus:ring-orange w-full"
                  />
                </div>
              </div>
              <div class="form-group mt-3" v-if="skuTypes.length > 0">
                <div class="relative mt-1">
                  <label class="text-sm  font-medium text-gray-300"
                  >SKUs: </label>
                  <div class="form-check mt-1" v-for="(sku, i) in skuTypes" :key="sku.id">
                    <input class="form-check-input mr-2" type="checkbox" :value="sku.id" v-model="plc1.skus"
                           :id="'skus-' + sku.id + '-' + i"/>
                    <label class="form-check-label" :for="'skus-' + sku.id + '-' + i">
                      {{ sku.id + " - " + sku.name }}
                    </label>
                  </div>

                </div>
              </div>
              <div class="form-group mt-3" v-if="processAreas.length > 0">
                <div class="relative mt-1">
                  <label class="text-sm  font-medium text-gray-300"
                  >Process Areas: </label>
                  <div class="form-check mt-1" v-for="(processArea, i) in processAreas" :key="processArea.id">
                    <input class="form-check-input mr-2" type="checkbox" :value="processArea.id"
                           v-model="plc1.productionAreas"
                           :id="'processes-' + processArea.id + '-' + i"/>
                    <label class="form-check-label" :for="'processes-' + processArea.id + '-' + i">
                      {{ processArea.id + " - " + processArea.name }}
                    </label>
                  </div>

                </div>
              </div>
              <div class="form-group mt-3">
                <label for="name" class="text-sm font-medium text-gray-300"
                >Communication Protocol: </label
                >
                <div class="relative  mt-1">
                  <select v-model="plc1.protocol"
                          class="input-field pl-10 py-3  rounded-md  focus:ring focus:ring-orange w-full">
                    <option disabled value="">Select Communication Protocol</option>
                    <option value="OPC UA">OPC UA</option>
                    <option value="MQTT">MQTT</option>
                    <option value="Modbus">Modbus</option>
                    <option value="Profinet">Profinet</option>
                    <option value="Ethernet/IP">Ethernet/IP</option>

                  </select>

                </div>
              </div>

              <div class="form-group mt-3">
                <label for="name" class="text-sm font-medium text-gray-300"
                >Templates: </label
                >
                <div class="relative  mt-1">
                  <select v-model="plc1.templates"
                          class="input-field pl-10 py-3  rounded-md  focus:ring focus:ring-orange w-full">
                    <option disabled value="">Select Logic Templates</option>
                    <option value="Sequencing Control">Sequencing Control</option>
                    <option value="PID Control">PID Control</option>
                    <option value="Discrete On/Off Logic">Discrete On/Off Logic</option>
                    <option value="State Machine Logic">State Machine Logic</option>


                  </select>

                </div>
              </div>
            </div>


          </div>
        </template>
      </div>
      <div v-else-if="currentStep == getSteps().length - 1">
        <table class="table-auto">
          <thead>
          <tr>
            <th>SKU Type</th>
            <th>Percentage</th>
            <th>Calculated Target</th>
            <th>Maximum Simulation Volume</th>
            <!-- <th>Calculated Time consumed</th> -->
          </tr>
          </thead>
          <tbody>
          <tr v-for="sku,i in skuTypes">
            <td>{{ sku.id + ":" + sku.name }}</td>
            <td>
              <input
                  style="color:black"
                  :value="sku.volume / formData.productionTime"
                  disabled
                  type="number"
                  class="mr-2 rounded p-1 pl-2"
              />%
            </td>
            <!--            <td>{{ sku.id }}</td>-->
            <td>{{ sku.time * targets[sku.id] }}</td>
            <td>
              <input
                  style="color:black"
                  v-model="sku.maximumSimulationVolume"

                  type="number"
                  class="mr-2 rounded p-1 pl-2"
              />
            </td>
          </tr>
          <tr>
            <th style="background-color: rgb(80,60,120);">Sum</th>
            <th style="background-color: rgb(80,60,120);">
              {{ skuTypes.reduce((sum, item) => sum + Number((item.volume / formData.productionTime) || 0), 0) }}%

            </th>
            <th style="background-color: rgb(80,60,120);">
              {{ skuTypes.reduce((sum, item) => sum + Number(item.time * targets[item.id] || 0), 0) }}
            </th>

            <th style="background-color: rgb(80,60,120);">
              {{ totalMaximumSimulationVolume }}

            </th>
          </tr>
          </tbody>
          <tfoot>
          <tr>
            <td></td>
            <td></td>
            <td>&nbsp;</td>
            <td style="display:flex;justify-content: end;">
              <button
                  @click="recalculateTargets"
                  class="btn cursor-pointer btn-primary group px-4 py-2 ext-white"
              >
                Recalculate
              </button>
            </td>

          </tr>
          </tfoot>
        </table>
      </div>
      <div v-else>
        <template
            v-for="(areaConfig, index) in skuTypes[currentStep - 1].productionAreas"
            :key="areaConfig.id"
        >
          <div class="flex items-center justify-between">
            <h3
                class="text-xl flex gap-2 font-medium text-white py-4"
                v-html="`Process Area ${index + 1}: ${areaConfig.name}`"
            ></h3>
            <button @click="editProcessArea(areaConfig, index)"
                    class="w-[50px] h-[50px] flex items-center justify-center">
              <PencilIcon class="w-6 h-6"/>
            </button>
          </div>
          <div class="space-y-6 mb-8">
            <div class="bg-black-card pl-4 pr-4 pb-8 rounded-lg shadow-md">
              <h3 v-show="areaConfig.machinaries.length>0" class="text-lg pt-4 pr-4 pb-4 font-medium text-gray-400">
                Machinary Configuration
              </h3>
              <MachinaryConfig
                  :key="areaConfig.id"
                  v-model="areaConfig.machinaries"
                  :machinaries="areaConfig.machinaries"
              />
              <h3 v-show="areaConfig.sensors.length>0" class="text-lg pt-4 pr-4 pb-4 font-medium text-gray-400">
                Sensors Configuration
              </h3>
              <SensorConfig
                  :key="areaConfig.id"
                  v-model="areaConfig.sensors"
                  :sensors="areaConfig.sensors"
                  :machinaries="areaConfig.machinaries"
              />
              <h3 v-show="areaConfig.actuators.length>0" class="text-lg pt-4 pr-4 pb-4 font-medium text-gray-400">
                Actuator Configuration
              </h3>
              <ActuatorConfig
                  :key="areaConfig.id"
                  v-model="areaConfig.actuators"
                  :actuators="areaConfig.actuators"
                  :machinaries="areaConfig.machinaries"
              />
            </div>
          </div>
        </template>
      </div>
      <!-- Form Actions -->
      <div class="flex justify-end space-x-4 mt-6">
        <button
            type="button"
            @click="resetForm"
            class="btn cursor-pointer btn-secondary group px-4 py-2 rounded-md border text-gray-200 flex items-center"
        >
          <ArrowPathIcon
              class="h-5 w-5 mr-2 transition-transform group-active:rotate-180"
          />
          Reset
        </button>

        <button
            @click="handleSubmit"
            class="btn cursor-pointer btn-primary group px-4 py-2 rounded-md text-white flex items-center justify-center"
        >
          <div
              v-if="currentStep == getSteps().length - 1"
              class="flex items-center"
          >
            <PlayIcon
                class="h-5 w-5 mr-2 transition-transform group-active:translate-x-1"
            />
            Create Simulation
          </div>
          <div v-else>Next</div>
        </button>
      </div>
    </div>
  </div>

  <!-- </div> -->
  <!-- Business Form Modal -->
  <div v-if="isSKUModalOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
    <div class="card-dark rounded-lg shadow-xl w-5/12 max-w-8xl max-h-[90vh] overflow-y-auto p-6">
      <div class="flex justify-between items-center mb-6">
        <h1 class="text-xl font-bold text-gray-100">
          Add SKU
        </h1>
        <button @click="isSKUModalOpen = false" class="text-gray-400 hover:text-gray-200">
          <span class="text-2xl">×</span>
        </button>


      </div>
      <div class="flex-box">
        <div class="form-group mt-3">
          <label for="name" class="text-sm font-medium text-gray-300"
          >Name: </label
          >
          <div
              class="relative mt-1 input-field pl-10 py-3 inline-block  rounded-md focus:ring focus:ring-orange w-full">
            <div class="inline-block">
              SKU{{ steps.length - 2 }}:
            </div>
            <input
                type="text"
                id="name"
                v-model="sku.name"
                required
                placeholder="Enter SKU name"
                class="input-field-sub"
            />
          </div>

        </div>

        <div class="form-group flex-1 mt-3">
          <label for="volume" class="text-sm font-medium text-gray-300"
          >Minimum Simulation Volume: </label
          >
          <div class="relative mt-1">
            <input
                type="number"
                id="volume"
                v-model="sku.volume"
                required
                placeholder="Enter Volume"
                class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
            />
          </div>

        </div>

        <div class="form-group flex-1 mt-3">
          <label for="dailyVolume" class="text-sm font-medium text-gray-300"
          >Daily Minimum Simulation Volume: </label
          >
          <div class="relative mt-1">
            <input
                type="number"
                id="dailyVolume"

                disabled
                :value="sku.volume / formData.productionTime"
                placeholder="Enter Daily Volume"
                class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
            />
          </div>

        </div>

        <div class="form-group flex-1 mt-3">
          <label for="defaultPercentage" class="text-sm font-medium text-gray-300"
          >Daily Minimum Simulation Volume Percentage %: </label
          >
          <div class="relative mt-1">
            <input
                type="number"
                id="defaultPercentage"
                v-model="sku.defaultPercentage"
                required
                placeholder="Enter Default Percentage"
                class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
            />
          </div>

        </div>
        <div class="form-group flex-1 mt-3">
          <label for="time" class="text-sm font-medium text-gray-300"
          >Time per SKU Unit:</label
          >
          <div class="relative mt-1">
            <input
                type="number"
                id="time"
                v-model="sku.time"
                required
                placeholder="Enter Time"
                class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
            />
          </div>

        </div>

        <div class="flex justify-end space-x-4 mt-6">

          <button
              @click="createSKU"
              class="btn cursor-pointer btn-primary group px-4 py-2 rounded-md text-white flex items-center justify-center"
          >

            <div>Add</div>
          </button>
        </div>


      </div>
    </div>
  </div>

  <div v-if="isPLCOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
    <div class="card-dark rounded-lg shadow-xl w-5/12 max-w-8xl max-h-[90vh] overflow-y-auto p-6">
      <div class="flex justify-between items-center mb-6">
        <h1 class="text-xl font-bold text-gray-100">
          Add PLC
        </h1>
        <button @click="isPLCOpen = false" class="text-gray-400 hover:text-gray-200">
          <span class="text-2xl">×</span>
        </button>


      </div>
      <div class="flex-box">
        <div class="form-group mt-3">
          <label for="name" class="text-sm font-medium text-gray-300"
          >Manufacturer: </label
          >
          <div class="relative  mt-1">
            <select v-model="plc.type" class="input-field pl-10 py-3  rounded-md  focus:ring focus:ring-orange w-full">
              <option disabled value="">Select PLC Type</option>
              <option value="Siemens">Siemens</option>
              <option value="Allen-Bradley">Allen-Bradley</option>
              <option value="Schneider Electric">Schneider Electric</option>
              <option value="Mitsubishi">Mitsubishi</option>
              <option value="Omron">Omron</option>
              <option value="Custom">Custom</option>
            </select>

          </div>
        </div>
        <div class="form-group mt-3">

          <div v-show="plc.type == 'Custom'" class="relative mt-1">
            <input
                type="text"
                id="name"
                v-model="plc.name"
                required
                placeholder="Enter Custom PLC"
                class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
            />
          </div>
        </div>
        <div class="form-group mt-3" v-if="skuTypes.length > 0">
          <div class="relative mt-1">
            <label class="text-sm  font-medium text-gray-300"
            >SKUs: </label>
            <div class="form-check mt-1" v-for="(sku, i) in skuTypes" :key="sku.id">
              <input class="form-check-input mr-2" type="checkbox" :value="sku.id" v-model="plc.skus"
                     :id="'sku-' + sku.id + '-' + i"/>
              <label class="form-check-label" :for="'sku-' + sku.id + '-' + i">
                {{ sku.id + " - " + sku.name }}
              </label>
            </div>

          </div>
        </div>
        <div class="form-group mt-3" v-if="processAreas.length > 0">
          <div class="relative mt-1">
            <label class="text-sm  font-medium text-gray-300"
            >Process Areas: </label>
            <div class="form-check mt-1" v-for="(processArea, i) in processAreas" :key="processArea.id">
              <input class="form-check-input mr-2" type="checkbox" :value="processArea.id" v-model="plc.productionAreas"
                     :id="'process-' + processArea.id + '-' + i"/>
              <label class="form-check-label" :for="'process-' + processArea.id + '-' + i">
                {{ processArea.id + " - " + processArea.name }}
              </label>
            </div>

          </div>
        </div>
        <div class="form-group mt-3">
          <label for="name" class="text-sm font-medium text-gray-300"
          >Communication Protocol: </label
          >
          <div class="relative  mt-1">
            <select v-model="plc.protocol"
                    class="input-field pl-10 py-3  rounded-md  focus:ring focus:ring-orange w-full">
              <option disabled value="">Select Communication Protocol</option>
              <option value="OPC UA">OPC UA</option>
              <option value="MQTT">MQTT</option>
              <option value="Modbus">Modbus</option>
              <option value="Profinet">Profinet</option>
              <option value="Ethernet/IP">Ethernet/IP</option>

            </select>

          </div>
        </div>

        <div class="form-group mt-3">
          <label for="name" class="text-sm font-medium text-gray-300"
          >Templates: </label
          >
          <div class="relative  mt-1">
            <select v-model="plc.templates"
                    class="input-field pl-10 py-3  rounded-md  focus:ring focus:ring-orange w-full">
              <option disabled value="">Select Logic Templates</option>
              <option value="Sequencing Control">Sequencing Control</option>
              <option value="PID Control">PID Control</option>
              <option value="Discrete On/Off Logic">Discrete On/Off Logic</option>
              <option value="State Machine Logic">State Machine Logic</option>


            </select>

          </div>
        </div>

      </div>


      <div class="flex justify-end space-x-4 mt-6">

        <button
            @click="createPLC"
            class="btn cursor-pointer btn-primary group px-4 py-2 rounded-md text-white flex items-center justify-center"
        >

          <div>Add</div>
        </button>
      </div>


    </div>
  </div>


  <div v-if="isProcessAreaOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
    <div class="card-dark rounded-lg shadow-xl w-6/12 max-w-8xl max-h-[90vh] overflow-y-auto p-6">
      <div class="flex justify-between items-center mb-6">
        <h1 class="text-xl font-bold text-gray-100">
          Add Process Area
        </h1>
        <button @click="isProcessAreaOpen = false" class="text-gray-400 hover:text-gray-200">
          <span class="text-2xl">×</span>
        </button>


      </div>
      <div class="flex-box">
        <div class="form-group mt-3">
          <label for="name" class="text-sm font-medium text-gray-300"
          >Name: </label
          >
          <div
              class="relative mt-1 input-field pl-10 py-3 inline-block  rounded-md focus:ring focus:ring-orange w-full">
            <div class="inline-block">
              P{{
                skuTypes[steps.length - 4].productionAreas ? skuTypes[steps.length - 4].productionAreas.length + 1 : 1
              }}:
            </div>
            <input
                type="text"
                id="name"
                v-model="productionArea.name"
                required
                placeholder="Enter Process Area"
                class="input-field-sub"
            />
          </div>

        </div>

        <div class="form-group flex-1 mt-3">
          <label for="volume" class="text-sm font-medium text-gray-300"
          >Description: </label
          >
          <div class="relative mt-1">
            <input
                type="text"
                id="description"
                v-model="productionArea.description"
                required
                placeholder="Enter Description"
                class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
            />
          </div>

        </div>
        <div class="form-group flex-1 mt-3">
          <hr/>

          <div class="form-group mt-3">


            <button
                @click="addMachinary"
                class="btn cursor-pointer inline-block btn-primary ml-3 mt-1 mb-3 group px-4 py-2 rounded-md text-white  items-center justify-center"
            >
              <div>Add Machinary</div>
            </button>
          </div>
          <div class="flex-box mt-3 bg-black  p-4 rounded-md" v-for="(machinary, index) in machinaries"
               :key="index">
            <button @click="removeMachinary(index)" class="text-gray-400 hover:text-gray-200 float-right">
              <TrashIcon class="w-6 h-6"/>
            </button>
            <h2 class="text-xl font-bold text-gray-100">{{ "Machinary " + (index + 1) }} </h2>

            <div class="form-group mt-3">
              <label for="name" class="text-sm font-medium text-gray-300"
              >Name: </label
              >
              <div
                  class="relative mt-1 input-field pl-10 py-3 inline-block  rounded-md focus:ring focus:ring-orange w-full">
                <div class="inline-block">
                  M{{ index + 1 }}:
                </div>
                <input
                    type="text"
                    id="name"
                    v-model="machinary.name"
                    required
                    class="input-field-sub"
                />
              </div>

            </div>
            <div class="form-group mt-3">
              <label for="type" class="text-sm font-medium text-gray-300"
              >{{ "M" + (index + 1) + ":" + machinary.name }} Per Hour Capacity: </label
              >
              <div class="relative mt-1">
                <input
                    type="text"
                    id="type"
                    v-model="machinary.capacity"
                    required

                    class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                />
              </div>

            </div>

          </div>
          <hr/>
          <div class="form-group mt-3">

            <div class="relative inline-block mt-1">
              <select v-model="currentSensor"
                      class="input-field pl-10 py-3  rounded-md  focus:ring focus:ring-orange w-full">
                <option disabled value="">Select Sensor</option>
                <option value="1">Temperature Sensors</option>
                <option value="2">Pressure Sensors</option>
                <option value="3">Level Sensors</option>
                <option value="4">Flow Sensors</option>
                <option value="5">Moisture/Humidity Sensors</option>
                <option value="6">Force Sensors</option>
                <option value="7">Thickness Sensors</option>
                <option value="8">Speed Sensors</option>
                <option value="9">Position Sensors</option>
                <option value="10">Tension Sensors</option>
                <option value="11">Gas Sensors</option>
                <option value="12">Vibration Sensors</option>
                <option value="13">Proximity Sensors</option>
                <option value="14">Torque Sensors</option>
                <option value="15">Strain Gauges</option>
                <option value="16">Vision/Camera Sensors</option>
                <option value="17">Infrared Sensors</option>
                <option value="18">Weight Sensors</option>
                <option value="19">Color Sensors</option>
                <option value="20">Thermal Imaging Cameras</option>
                <option value="21">Accelerometers</option>
                <option value="22">Motion Sensors</option>
                <option value="23">Laser Sensors</option>
                <option value="24">Infrared Sensors (Range 8-14)</option>
                <option value="C">Custom Sensor</option>
              </select>

            </div>
            <button
                @click="addSensor"
                class="btn cursor-pointer inline-block btn-primary ml-3 mt-3 group px-4 py-2 rounded-md text-white  items-center justify-center"
            >
              <div>Add Sensor</div>
            </button>
          </div>

          <div class="flex-box mt-3 bg-black  p-4 rounded-md" v-for="(sensor, index) in sensors"
               :key="index">
            <button @click="removeSensor(index)" class="text-gray-400 hover:text-gray-200 float-right">
              <TrashIcon class="w-6 h-6"/>
            </button>
            <h2 class="text-xl font-bold text-gray-100">
              {{ sensor.types == "C" ? "Sensor " + (index + 1) : sensor.name }}</h2>

            <div class="form-group mt-3">
              <label for="name" class="text-sm font-medium text-gray-300"
              >Name: </label
              >
              <div class="relative mt-1">
                <input
                    type="text"
                    id="name"
                    v-model="sensor.name"
                    required
                    class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                />
              </div>

            </div>
            <div class="form-group mt-3">
              <label for="type" class="text-sm font-medium text-gray-300"
              >Type: </label
              >
              <div class="relative mt-1">
                <input
                    type="text"
                    id="type"
                    v-model="sensor.type"
                    required

                    class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                />
              </div>

            </div>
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
                  <option v-for="machinary in machinaries" :key="machinary.id" :value="machinary.name">
                    {{ machinary.name }}
                  </option>
                </select>
              </div>
            </div>
            <div class="form-group mt-3">
              <label for="unit" class="text-sm font-medium text-gray-300"
              >Unit: </label
              >
              <div class="relative mt-1">
                <select v-model="sensor.unit"
                        class="input-field pl-10 py-3  rounded-md  focus:ring focus:ring-orange w-full">
                  <option disabled value="">Select Unit</option>
                  <option value="kg">
                    KG
                  </option>
                  <option value="bar">
                    Bar
                  </option>
                  <option value="rpm">
                    RPM
                  </option>
                  <option value="liters/minute">
                    Liters/Minute
                  </option>
                  <option value="pieces/hour">
                    Pieces/Hour
                  </option>
                  <option value="lux">
                    Lux
                  </option>
                  <option value="packages/minute">
                    Packages/Minute
                  </option>
                  <option value="characters/second">
                    Characters/Second
                  </option>
                  <option value="pH">
                    pH
                  </option>
                  <option value="μS/cm">
                    μS/cm
                  </option>
                  <option value="Pass/Fail">
                    Pass/Fail
                  </option>
                  <option value="°C">°C</option>
                  <option value="Custom">Custom</option>
                </select>
              </div>

            </div>

            <div v-show="sensor.unit=='Custom'" class="form-group mt-3">
              <label for="type" class="text-sm font-medium text-gray-300"
              >Custom Unit: </label>
              <div class="relative mt-1">
                <input
                    type="text"
                    id="type"
                    v-model="sensor.customUnit"
                    required

                    class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                />
              </div>
            </div>
            <div class="form-group mt-3">

              <h3>Location</h3>
              <label>
                <input type="radio" class="form-check-input" value="Input" v-model="sensor.location"/>
                Input
              </label>
              <label>
                <input type="radio" class="form-check-input" value="Inside" v-model="sensor.location"/>
                Inside
              </label>
              <label>
                <input type="radio" class="form-check-input" value="Outside" v-model="sensor.location"/>
                Outside
              </label>

            </div>

            <div class="form-group mt-3">
              <h3>Sensor Mode</h3>
              <label>
                <input type="radio" value="Single" v-model="sensor.mode"/>
                Single
              </label>
              <label>
                <input type="radio" value="Multi" v-model="sensor.mode"/>
                Multi
              </label>
            </div>
            <div v-show="sensor.mode == 'Multi'" class="form-group gap-4">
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
            <div class="grid grid-cols-2 gap-4">
              <div class="form-group mt-3 gap-4">
                <label for="minRange" class="text-sm font-medium text-gray-300"
                >Start Value: </label
                >
                <div class="relative mt-1">
                  <input
                      type="text"
                      id="minRange"
                      v-model="sensor.minRange"
                      required

                      class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                  />
                </div>

              </div>
              <div class="form-group mt-3 gap-4">
                <label for="maxRange" class="text-sm font-medium text-gray-300"
                >End Value: </label
                >
                <div class="relative mt-1">
                  <input
                      type="text"
                      id="maxRange"
                      v-model="sensor.maxRange"
                      required

                      class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                  />
                </div>

              </div>
              <div class="form-group mt-3 gap-4">
                <label for="randomness" class="text-sm font-medium text-gray-300"
                >Randomness: </label
                >
                <div class="relative mt-1">
                  <input
                      type="text"
                      id="randomness"
                      v-model="sensor.randomness"
                      required

                      class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                  />
                </div>

              </div>
              <div class="form-group mt-3 gap-4">
                <label for="errorrate" class="text-sm font-medium text-gray-300"
                >Error Rate: </label
                >
                <div class="relative mt-1">
                  <input
                      type="text"
                      id="errorrate"
                      v-model="sensor.errorRate"
                      required

                      class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                  />
                </div>

              </div>
            </div>
          </div>
        </div>
        <div class="form-group flex-1 mt-3">
          <hr/>

          <div class="form-group mt-3">

            <div class="relative inline-block mt-1">
              <select v-model="currentActuator"
                      class="input-field pl-10 py-3  rounded-md  focus:ring focus:ring-orange w-full">
                <option disabled value="">Select Actuator</option>
                <option value="1">Pneumatic Valves/Actuators</option>
                <option value="2">Hydraulic Actuators</option>
                <option value="3">Electric Motors/Servo Motors</option>
                <option value="4">Robotic Arms</option>
                <option value="5">Conveyor Belt Speed Controllers</option>
                <option value="6">Heating Elements</option>
                <option value="7">Cooling Systems</option>
                <option value="8">Ventilation System Actuators</option>
                <option value="C">Custom Actuator</option>
              </select>

            </div>
            <button
                @click="addActuator"
                class="btn cursor-pointer inline-block btn-primary group mt-3 px-4 py-2 rounded-md text-white ml-3 items-center justify-center"
            >
              <div>Add Actuator</div>
            </button>
          </div>
          <div class="flex-box mt-3 bg-black  p-4 rounded-md" v-for="(actuator, index) in actuators"
               :key="index">
            <button @click="removeActuator(index)" class="text-gray-400 hover:text-gray-200 float-right">
              <TrashIcon class="w-6 h-6"/>
            </button>
            <h2 class="text-xl font-bold text-gray-100">
              {{ actuator.types == "C" ? "Actuator " + (index + 1) : actuator.name }}</h2>

            <div class="form-group mt-3">
              <label for="name" class="text-sm font-medium text-gray-300"
              >Name: </label
              >
              <div class="relative mt-1">
                <input
                    type="text"
                    id="name"
                    v-model="actuator.name"
                    required
                    class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                />
              </div>

            </div>
            <div class="form-group mt-3">
              <label for="type" class="text-sm font-medium text-gray-300"
              >Type: </label
              >
              <div class="relative mt-1">
                <input
                    type="text"
                    id="type"
                    v-model="actuator.type"
                    required

                    class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                />
              </div>

            </div>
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
                  <option v-for="machinary in machinaries" :key="machinary.id" :value="machinary.name">
                    {{ machinary.name }}
                  </option>
                </select>
              </div>
            </div>
            <div class="form-group mt-3">
              <label for="unit" class="text-sm font-medium text-gray-300"
              >Unit: </label
              >
              <div class="relative mt-1">
                <select v-model="actuator.unit"
                        class="input-field pl-10 py-3  rounded-md  focus:ring focus:ring-orange w-full">
                  <option disabled value="">Select Unit</option>
                  <option value="kg">
                    KG
                  </option>
                  <option value="bar">
                    Bar
                  </option>
                  <option value="rpm">
                    RPM
                  </option>
                  <option value="liters/minute">
                    Liters/Minute
                  </option>
                  <option value="pieces/hour">
                    Pieces/Hour
                  </option>
                  <option value="lux">
                    Lux
                  </option>
                  <option value="packages/minute">
                    Packages/Minute
                  </option>
                  <option value="characters/second">
                    Characters/Second
                  </option>
                  <option value="pH">
                    pH
                  </option>
                  <option value="μS/cm">
                    μS/cm
                  </option>
                  <option value="Pass/Fail">
                    Pass/Fail
                  </option>
                  <option value="Custom">Custom</option>
                </select>
              </div>

            </div>
            <div v-show="actuator.unit=='Custom'" class="form-group mt-3">
              <label for="type" class="text-sm font-medium text-gray-300"
              >Custom Unit: </label>
              <div class="relative mt-1">
                <input
                    type="text"
                    id="type"
                    v-model="actuator.customUnit"
                    required

                    class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                />
              </div>
            </div>
            <div class="form-group mt-3">
              <label class="text-sm  font-medium text-gray-300"
              >Trigger Type: </label
              >
              <div class="grid grid-cols-3 gap-4 mt-1">
                <!-- Column 1 -->
                <div class="form-group mt-3 gap-4">
                  <div class="form-check">
                    <input class="form-check-input" type="checkbox" value="Timer-Based" v-model="actuator.triggers"
                           id="timer"/>
                    <label class="form-check-label" for="timer"> Timer - Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Sensor-Threshold-Based"
                           v-model="actuator.triggers" id="sensor"/>
                    <label class="form-check-label" for="sensor"> Sensor - Threshold-Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Counter-Based" v-model="actuator.triggers"
                           id="counter"/>
                    <label class="form-check-label" for="counter"> Counter - Based </label>
                  </div>
                </div>

                <!-- Column 2 -->
                <div class="form-group mt-3 gap-4">
                  <div class="form-check">
                    <input class="form-check-input" type="checkbox" value="Safety-Interlocked-Based"
                           v-model="actuator.triggers" id="safety"/>
                    <label class="form-check-label" for="safety"> Safety & Interlocked - Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Logical-AND-OR-Based"
                           v-model="actuator.triggers" id="logical"/>
                    <label class="form-check-label" for="logical"> Logical AND/OR - Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Emergency-Stop-Rules"
                           v-model="actuator.triggers" id="emergency"/>
                    <label class="form-check-label" for="emergency"> Emergency Stop - Rules </label>
                  </div>
                </div>

                <!-- Column 3 -->
                <div class="form-group mt-3 gap-4">
                  <div class="form-check">
                    <input class="form-check-input" type="checkbox" value="Mode-Based" v-model="actuator.triggers"
                           id="mode"/>
                    <label class="form-check-label" for="mode"> Mode - Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Sequence-Control-Based"
                           v-model="actuator.triggers" id="sequence"/>
                    <label class="form-check-label" for="sequence"> Sequence Control - Based </label>
                  </div>

                  <div class="form-group mt-3 gap-4">
                    <input class="form-check-input" type="checkbox" value="Communication-Based"
                           v-model="actuator.triggers" id="communication"/>
                    <label class="form-check-label" for="communication"> Communication - Based </label>
                  </div>
                </div>
              </div>
            </div>
            <div class="grid grid-cols-2 gap-4">
              <div class="form-group mt-3 gap-4">
                <label for="start" class="text-sm font-medium text-gray-300"
                >Start Value: </label
                >
                <div class="relative mt-1">
                  <input
                      type="text"
                      id="start"
                      v-model="actuator.start"
                      required

                      class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                  />
                </div>

              </div>
              <div class="form-group mt-3 gap-4">
                <label for="end" class="text-sm font-medium text-gray-300"
                >End Value: </label
                >
                <div class="relative mt-1">
                  <input
                      type="text"
                      id="end"
                      v-model="actuator.end"
                      required

                      class="input-field pl-10 py-3  rounded-md focus:ring focus:ring-orange w-full"
                  />
                </div>

              </div>

            </div>
          </div>


        </div>
        <div class="form-group flex-1 mt-3">
          <hr/>
        </div>

        <div class="flex justify-end space-x-4 mt-6">

          <button
              @click="createProductionArea"
              class="btn cursor-pointer btn-primary group px-4 py-2 rounded-md text-white flex items-center justify-center"
          >

            <div>Add</div>
          </button>
        </div>


      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// @ts-nocheck
import ActuatorConfig from "@/components/simulation/ActuatorConfig.vue";
import SensorConfig from "@/components/simulation/SensorConfig.vue";

import {ActuatorValue, ProductionArea, Sensor, SensorValue, SimulationFormData, SKU} from "@/types/simulation";
import {
  AcademicCapIcon,
  BuildingStorefrontIcon,
  InformationCircleIcon,
  TagIcon,
  AdjustmentsHorizontalIcon
} from "@heroicons/vue/24/outline";
import {FolderCheckIcon} from "lucide-vue-next";
import {
  ArrowPathIcon,
  PlayIcon,
  TrashIcon,
  Cog6ToothIcon,
  PencilIcon
} from "@heroicons/vue/24/outline";
import {useVuelidate} from "@vuelidate/core";
import {required} from "@vuelidate/validators";
import {computed, inject, reactive, ref, toRaw} from "vue";
import {useToast} from "vue-toast-notification";
import MachinaryConfig from "@/components/simulation/MachinaryConfig.vue";

const keycloak = inject("$keycloak") as any;
const $toast = useToast();

const skuTypes: SKU[] = reactive([
  /*{
    id: 'SKU1',
    name: 'Passenger Tire',
    volume: '4,000 tires',
    dailyVolume: 4000,
    defaultPercentage: 20,
    productionAreas: [
      {
        id: 'mixing',
        name: 'Process Area 1: <h5 class="text-gray-300">Mixing</h5>',
        description: 'Raw material mixing and preparation process',
        icon: 'BeakerIcon',
        sensors: [
          {
            id: 'S1',
            name: 'Weight Sensor',
            type: 'Load Cell',
            unit: 'kg',
            range: [0, 50],
            frequency: 1,
            icon: 'ScaleIcon',
            role: 'Controls raw material weight, essential for mixture accuracy.',
            default: [
              {skuID: "SKU1", start: 41, end: 42, randomness: 0, errorRate: 0}
            ],
          },
          {
            id: 'S2',
            name: 'Temperature Sensor',
            type: 'Thermocouple',
            unit: '°C',
            range: [0, 200],
            frequency: 1,
            icon: 'FireIcon',
            role: 'Monitors temperature during mixing, crucial for consistent material texture.',
            default: [
              {skuID: "SKU1", start: 182, end: 185, randomness: 0, errorRate: 0}
            ]
          }
        ],
        actuators: [
          {
            id: 'A1',
            name: 'Conveyor Motor',
            unit: 'rpm',
            range: [0, 1000],
            frequency: 1,
            icon: 'ArrowPathIcon',
            role: 'Controls material flow to the mixing process, impacting overall throughput.',
            default: [
              {skuID: "SKU1", start: 90, end: 95}
            ],
          },
          {
            id: 'A2',
            name: 'Mixing Motor',
            unit: 'rpm',
            range: [0, 1000],
            frequency: 1,
            icon: 'ArrowPathIcon',
            role: 'Drives the mixing process, directly impacting mixture consistency and throughput.',
            default: [
              {skuID: "SKU1", start: 930, end: 960}
            ],
          }
        ]
      },
      {
        id: 'curing',
        name: 'Process Area 2: <h5 class="text-gray-300">Curing</h5>',
        description: 'Curing process to harden the material',
        icon: 'FireIcon',
        sensors: [
          {
            id: 'S6',
            name: 'Level Sensor',
            type: 'Ultrasonic Sensor',
            unit: 'bar',
            range: [0, 1000],
            frequency: 1,
            icon: 'TagIcon',
            role: 'Monitores curing process level to ensure consistent product quality.',
            default: [
              {skuID: "SKU1", start: 505, end: 515, randomness: 0, errorRate: 0},

            ]
          },
          {
            id: 'S7',
            name: 'Flow Sensor',
            type: 'Magnetic Flow Meter',
            unit: 'liters/minute',
            range: [0, 100],
            frequency: 1,
            icon: 'TruckIcon',
            role: 'Verifies material flow, maintaining consistent curing conditions.',
            default: [
              {skuID: "SKU1", start: 51, end: 54, randomness: 0, errorRate: 0},

            ]
          }
        ],
        actuators: [
          {
            id: 'A3',
            name: 'Curing Press Hydraulic Cylinder',
            unit: 'bar',
            range: [0, 100],
            frequency: 10,
            icon: 'ArrowPathIcon',
            role: 'Applies curing pressure, impacting tire quality and overall throughput.',
            default: [
              {skuID: "SKU1", start: 90, end: 93},

            ],
          },
          {
            id: 'A4',
            name: 'Tire Building Robot',
            unit: 'pieces/hour',
            range: [0, 100],
            frequency: 1,
            icon: 'ArrowPathIcon',
            role: 'Automates tire building, directly impacting throughput and product consistency.',
            default: [
              {skuID: "SKU1", start: 91, end: 94},

            ],
          }
        ]
      },
      {
        id: 'inspection',
        name: 'Process Area 3: <h5 class="text-gray-300">Inspection</h5>',
        description: 'Inspection process for quality control',
        icon: 'MagnifyingGlassIcon',
        sensors: [
          {
            id: 'S11',
            name: 'Humidity Sensor',
            type: 'Humidity Sensor',
            unit: '%RH',
            range: [0, 100],
            frequency: 1,
            icon: 'BeakerIcon',
            role: 'Monitors ambient humidity, ensuring suitable inspection conditions.',
            default: [
              {skuID: "SKU1", start: 51, end: 53, randomness: 0, errorRate: 0},

            ]
          },
          {
            id: 'S12',
            name: 'Pressure Sensor',
            type: 'Pressure Transducer',
            unit: 'bar',
            range: [0, 10],
            frequency: 10,
            icon: 'TagIcon',
            role: 'Checks final product pressure, helping detect defects before further processing.',
            default: [
              {skuID: "SKU1", start: 5.1, end: 5.2, randomness: 0, errorRate: 0},

            ]
          }
        ],
        actuators: [
          {
            id: 'A5',
            name: 'Inspection Light',
            unit: 'lux',
            range: [0, 10000],
            frequency: 1,
            icon: 'FireIcon',
            role: 'Provides adequate lighting for inspection, ensuring quality control and minimizing errors.',
            default: [
              {skuID: "SKU1", start: 9000, end: 9500},

            ],
          },
          {
            id: 'A6',
            name: 'Cooling Fan',
            unit: 'rpm',
            range: [0, 1000],
            frequency: 1,
            icon: 'FireIcon',
            role: 'Controls cooling, maintaining suitable inspection conditions and product quality.',
            default: [
              {skuID: "SKU1", start: 960, end: 975},

            ],
          }
        ]
      },
      {
        id: 'markingPackaging',
        name: 'Process Area 4: <h5 class="text-gray-300">Packaging</h5>',
        description: 'Marking and packaging process',
        icon: 'TruckIcon',
        sensors: [
          {
            id: 'S1',
            name: 'Weight Sensor',
            type: 'Load Cell',
            unit: 'kg',
            range: [0, 50],
            frequency: 1,
            icon: 'ScaleIcon',
            role: 'Confirms correct weight before packaging, ensuring product consistency.',
            default: [
              {skuID: "SKU1", start: 41, end: 42, randomness: 0, errorRate: 0},

            ]
          },
          {
            id: 'S2',
            name: 'Temperature Sensor',
            type: 'Thermocouple',
            unit: '°C',
            range: [0, 200],
            frequency: 1,
            icon: 'FireIcon',
            role: 'Monitors temperature to verify that product conditions meet packaging standards.',
            default: [
              {skuID: "SKU1", start: 182, end: 185, randomness: 0, errorRate: 0},

            ]
          }
        ],
        actuators: [
          {
            id: 'A14',
            name: 'Marking System',
            unit: 'characters/second',
            range: [0, 100],
            frequency: 1,
            icon: 'ArrowPathIcon',
            role: 'Automates tire marking, ensuring product traceability and compliance.',
            default: [
              {skuID: "SKU1", start: 96, end: 98},

            ],
          },
          {
            id: 'A15',
            name: 'Packaging System',
            unit: 'packages/minute',
            range: [0, 100],
            frequency: 1,
            icon: 'ArrowPathIcon',
            role: 'Controls packaging rate, directly affecting throughput and delivery schedule.',
            default: [
              {skuID: "SKU1", start: 96, end: 98},

            ],
          }
        ]
      },
      {
        id: 'finalInspectionShipping',
        name: 'Process Area 5: <h5 class="text-gray-300">Final Inspection</h5>',
        description: 'Final inspection and shipping process',
        icon: 'TruckIcon',
        sensors: [
          {
            id: 'S8',
            name: 'Acidity Sensor',
            type: 'pH Sensor',
            unit: 'pH',
            range: [0, 14],
            frequency: 1,
            icon: 'FireIcon',
            role: 'Monitors acidity levels, ensuring product quality and compliance.',
            default: [
              {skuID: "SKU1", start: 52, end: 55, randomness: 0, errorRate: 0},

            ]
          },
          {
            id: 'S9',
            name: 'Conductivity Sensor',
            type: 'Conductivity Sensor',
            unit: 'μS/cm',
            range: [0, 100],
            frequency: 1,
            icon: 'BeakerIcon',
            role: 'Verifies product condition, ensuring readiness for shipping.',
            default: [
              {skuID: "SKU1", start: 53, end: 54, randomness: 0, errorRate: 0},

            ]
          }
        ],
        actuators: [
          {
            id: 'A13',
            name: 'Tire Inspection System',
            unit: 'Pass/Fail',
            range: [0, 1], // 0: Fail, 1: Pass
            frequency: 1,
            icon: 'TagIcon',
            role: 'Final quality check, impacting overall product quality and compliance before shipping.',
            default: [
              {skuID: "SKU1", start: 1, end: 1},

            ],
          },
          {
            id: 'A14',
            name: 'Marking System',
            unit: 'characters/second',
            range: [0, 100],
            frequency: 1,
            icon: 'ArrowPathIcon',
            role: 'Automates tire marking, ensuring product traceability and compliance.',
            default: [
              {skuID: "SKU1", start: 96, end: 98},

            ],
          },
          {
            id: 'A15',
            name: 'Packaging System',
            unit: 'packages/minute',
            range: [0, 100],
            frequency: 1,
            icon: 'ArrowPathIcon',
            role: 'Controls packaging rate, directly affecting throughput and delivery schedule.',
            default: [
              {skuID: "SKU1", start: 96, end: 98},

            ],
          }
        ]
      }
    ]
  },*/
]);
let plcs = ref<any[]>([]); // Now it's reactive


const processAreas: any[] = [];

let sku = reactive<SKU>({
  id: '',
  name: '',
  volume: '',
  dailyVolume: 0,
  time: 0,
  defaultPercentage: 0,
  maximumSimulationVolume: 0,
  productionAreas: []

})


let plc = reactive<any>({
  id: '',
  type: '',
  name: '',
  productionAreas: [],
  skus: [],
  protocol: "",
  templates: "",
})

function clearSKU() {
  sku.id = "";
  sku.name = "";
  sku.volume = "";
  sku.time = 0;
  sku.dailyVolume = 0;
  sku.defaultPercentage = 0;
  sku.maximumSimulationVolume = 0;
  sku.productionAreas = [];
}

function clearPLC() {

  plc.id = '';
  plc.type = '';
  plc.name = '';
  plc.productionAreas = [];
  plc.skus = [];
  plc.protocol = "";
  plc.templates = "";


}

const addSKUButton = () => {

  isSKUModalOpen.value = true;
}
const addProcessAreaButton = () => {

  if (skuTypes[currentStep.value - 1] && skuTypes[currentStep.value - 1].productionAreas) {
    isProcessAreaOpen.value = true
  } else {
    $toast.error("Please select SKU first.", {
      duration: 5000,
      dismissible: true,
    });
  }
}

const totalMaximumSimulationVolume = computed(() => {
  return skuTypes.reduce(
      (sum, item) => sum + Number(item.maximumSimulationVolume || 0),
      0
  );
});

const addPLCButton = () => {

  if (steps.length > 3) {
    isPLCOpen.value = true
  } else {
    $toast.error("Please add SKU first.", {
      duration: 5000,
      dismissible: true,
    });
  }
}
const editProcessArea = (areaConfig, index) => {
  console.log("Editing Process Area:", areaConfig, "Index:", index);

  productionArea.id = areaConfig.id;
  productionArea.name = areaConfig.name;
  productionArea.description = areaConfig.description || "";
  productionArea.icon = areaConfig.icon || "BeakerIcon";
  productionArea.sensors = areaConfig.sensors ? [...areaConfig.sensors] : [];
  productionArea.actuators = areaConfig.actuators ? [...areaConfig.actuators] : [];
  productionArea.machinaries = areaConfig.machinaries ? [...areaConfig.machinaries] : [];

  sensors.value = areaConfig.sensors ? [...areaConfig.sensors] : [];
  actuators.value = areaConfig.actuators ? [...areaConfig.actuators] : [];
  machinaries.value = areaConfig.machinaries ? [...areaConfig.machinaries] : [];

  console.log(productionArea);
  isProcessAreaOpen.value = true;

  // Add your edit logic here
};

let productionArea = reactive<ProductionArea>({
  id: '',
  name: '',
  description: '',
  icon: 'BeakerIcon',
  sensors: [],
  actuators: [],
  machinaries: []

});

let machinary = reactive<any>({
  id: '',
  name: '',
  capacity: '',
  process: ''
});

let sensors = ref([]);
let actuators = ref([]);
let machinaries = ref([]);

let currentSensor = ref("");
let currentMachinary = ref("");
let currentActuator = ref("");

const sensorList = [
  {"id": "1", "name": "Temperature Sensors", "unit": "°C"},
  {"id": "2", "name": "Pressure Sensors", "unit": "bar"},
  {"id": "3", "name": "Level Sensors", "unit": "mm"},
  {"id": "4", "name": "Flow Sensors", "unit": "liters/minute"},
  {"id": "5", "name": "Moisture/Humidity Sensors", "unit": "humidity"},
  {"id": "6", "name": "Force Sensors", "unit": "kN"},
  {"id": "7", "name": "Thickness Sensors", "unit": "mm"},
  {"id": "8", "name": "Speed Sensors", "unit": "rpm"},
  {"id": "9", "name": "Position Sensors", "unit": "mm"},
  {"id": "10", "name": "Tension Sensors", "unit": "N"},
  {"id": "11", "name": "Gas Sensors", "unit": "ppm"},
  {"id": "12", "name": "Vibration Sensors", "unit": "g"},
  {"id": "13", "name": "Proximity Sensors", "unit": "mm"},
  {"id": "14", "name": "Torque Sensors", "unit": "N"},
  {"id": "15", "name": "Strain Gauges", "unit": "kN"},
  {"id": "16", "name": "Vision/Camera Sensors", "unit": ""},
  {"id": "17", "name": "Infrared Sensors", "unit": ""},
  {"id": "18", "name": "Weight Sensors", "unit": ""},
  {"id": "19", "name": "Color Sensors", "unit": ""},
  {"id": "20", "name": "Thermal Imaging Cameras", "unit": ""},
  {"id": "21", "name": "Accelerometers", "unit": ""},
  {"id": "22", "name": "Motion Sensors", "unit": ""},
  {"id": "23", "name": "Laser Sensors", "unit": ""},
  {"id": "24", "name": "Infrared Sensors (Range 8-14)", "unit": ""}
]

const actuatorList = [
  {"id": "1", "name": "Pneumatic Valves/Actuators", "unit": ""},
  {"id": "2", "name": "Hydraulic Actuators", "unit": ""},
  {"id": "3", "name": "Electric Motors/Servo Motors", "unit": ""},
  {"id": "4", "name": "Robotic Arms", "unit": ""},
  {"id": "5", "name": "Conveyor Belt Speed Controllers", "unit": ""},
  {"id": "6", "name": "Heating Elements", "unit": ""},
  {"id": "7", "name": "Cooling Systems", "unit": ""},
  {"id": "8", "name": "Ventilation System Actuators", "unit": ""}
]
const processSensor = () => {


  const sensorMap = {};

  skuTypes.forEach((item) => {
    const skuName = item.name;

    item.productionAreas.forEach((area) => {
      area.sensors.forEach((sensor) => {
        const sensorId = sensor.id;

        const sensorData = {
          sku: skuName,
          start: sensor.minRange,
          end: sensor.maxRange,
          randomness: sensor.randomness,
          errorRate: sensor.errorRate,
          location: sensor.location,
          mode: sensor.mode,
          process: sensor.process,
          multiqty: sensor.multiqty,
          unit: sensor.unit == "Custom" ? sensor.customUnit : sensor.unit,
          name: sensor.name,
          machine: sensor.machine
        };

        if (!sensorMap[sensorId]) {
          sensorMap[sensorId] = [];
        }

        sensorMap[sensorId].push(sensorData);
      });
    });
  });

  // Convert object to array format
  return Object.entries(sensorMap).map(([id, data]) => ({id, data}));


};

const processActuator = () => {


  const sensorMap = {};

  skuTypes.forEach((item) => {
    const skuName = item.name;

    item.productionAreas.forEach((area) => {
      area.actuators.forEach((sensor) => {
        const sensorId = sensor.id;

        console.log("Sensors Info");
        console.log(sensor);
        const sensorData = {
          sku: skuName,
          start: sensor.start,
          end: sensor.end,
          process: sensor.process,
          unit: sensor.unit == "Custom" ? sensor.customUnit : sensor.unit,
          name: sensor.name,
          machine: sensor.machine,
          triggerType: sensor.triggers ? sensor.triggers.join(",") : ""
        };

        if (!sensorMap[sensorId]) {
          sensorMap[sensorId] = [];
        }

        sensorMap[sensorId].push(sensorData);
      });
    });
  });

  // Convert object to array format
  return Object.entries(sensorMap).map(([id, data]) => ({id, data}));


};

const processProcessAreas = () => {


  const sensorMap = {};

  skuTypes.forEach((item) => {
    const skuName = item.name;

    item.productionAreas.forEach((area) => {

      const sensorId = area.id;

      const sensorData = {
        name: area.name

      };

      if (!sensorMap[sensorId]) {
        sensorMap[sensorId] = [];
      }

      sensorMap[sensorId].push(sensorData);


    });
  });


  // Convert object to array format
  return Object.entries(sensorMap).map(([id, data]) => ({id, data}));


};

const processMachinary = () => {


  const sensorMap = {};

  skuTypes.forEach((item) => {
    const skuName = item.name;

    item.productionAreas.forEach((area) => {
      area.machinaries.forEach((machinary) => {
        const sensorId = machinary.id;

        const sensorData = {
          sku: skuName,
          capacity: machinary.capacity,
          process: machinary.process,
          name: machinary.id + ":" + machinary.name

        };

        if (!sensorMap[sensorId]) {
          sensorMap[sensorId] = [];
        }

        sensorMap[sensorId].push(sensorData);
      });
    });
  });


  // Convert object to array format
  return Object.entries(sensorMap).map(([id, data]) => ({id, data}));


};


function createProductionArea() {


  let edit = false;
  if (productionArea.id == "") {
    let processCounter = 0;
    for (var i = 0; i < skuTypes[currentStep.value - 1].productionAreas.length; i++) {
      ++processCounter;
    }


    productionArea.id = "P" + (processCounter + 1);
  } else {
    edit = true
  }
  console.log("SENSORS");

  // productionArea.name = "P" + (processCounter + 1)+":"+productionArea.name;

  const normalActuatorsArray = [...actuators.value];
  const normalSensorsArray = [...sensors.value];
  const normalMachinaryArray = [...machinaries.value];
  console.log(normalSensorsArray);

  let sensorCounter = 0;
  let actuatorsCounter = 0;
  let machinaryCounter = 0;

  for (var i = 0; i < skuTypes[currentStep.value - 1].productionAreas.length; i++) {
    for (var j = 0; j < skuTypes[currentStep.value - 1].productionAreas[i].sensors.length; j++) {
      ++sensorCounter;
    }

    for (var j = 0; j < skuTypes[currentStep.value - 1].productionAreas[i].actuators.length; j++) {
      ++actuatorsCounter;
    }
    for (var j = 0; j < skuTypes[currentStep.value - 1].productionAreas[i].machinaries.length; j++) {
      ++machinaryCounter;
    }

  }

  for (var i = 0; i < normalSensorsArray.length; i++) {
    if (!edit) {
      normalSensorsArray[i].id = "S" + (sensorCounter + i + 1);
    }
    normalSensorsArray[i].process = productionArea.name.toLowerCase();
    normalSensorsArray[i].default.push({
      skuID: "SKU" + skuTypes[currentStep.value - 1].id,
      start: normalSensorsArray[i].minRange,
      end: normalSensorsArray[i].maxRange,
      randomness: normalSensorsArray[i].randomness,
      errorRate: normalSensorsArray[i].errorRate,
      location: normalSensorsArray[i].location,
      mode: normalSensorsArray[i].mode,
      multiqty: normalSensorsArray[i].multiqty,
    });
  }


  productionArea.sensors = normalSensorsArray;

  for (var i = 0; i < normalActuatorsArray.length; i++) {
    if (!edit) {
      normalActuatorsArray[i].id = "A" + (actuatorsCounter + i + 1);
    }
    normalActuatorsArray[i].process = productionArea.name.toLowerCase();
    normalActuatorsArray[i].default.push({
      skuID: "SKU" + skuTypes[currentStep.value - 1].id,
      start: normalActuatorsArray[i].start,
      end: normalActuatorsArray[i].end,
      triggers: normalActuatorsArray[i].triggers
    });
  }

  productionArea.actuators = normalActuatorsArray;

  for (var i = 0; i < normalMachinaryArray.length; i++) {
    if (!edit) {
      normalMachinaryArray[i].id = "M" + (machinaryCounter + i + 1);
    }
    normalMachinaryArray[i].process = productionArea.name.toLowerCase();

  }


  productionArea.machinaries = normalMachinaryArray;

  console.log("PRODUCTION ARE");
  console.log(productionArea);
  console.log(skuTypes);
  console.log(currentStep.value);

  if (edit) {
    const index = skuTypes[currentStep.value - 1].productionAreas.findIndex(item => item.id == productionArea.id);

    if (index > -1) {
      skuTypes[currentStep.value - 1].productionAreas[index] = {...productionArea};
    }

  } else {
    skuTypes[currentStep.value - 1].productionAreas.push({...productionArea});
  }

  isProcessAreaOpen.value = false;


  sensors = ref([]);
  machinaries = ref([]);
  actuators = ref([]);

  productionArea = reactive<ProductionArea>({
    id: '',
    name: '',
    description: '',
    icon: 'BeakerIcon',
    sensors: [],
    actuators: [],
    machinaries: []
  });
  currentSensor = ref("");
  currentActuator = ref("");
  // clearSKU();

  sku = reactive<SKU>({
    id: '',
    name: '',
    volume: '',
    time: 0,
    dailyVolume: 0,
    defaultPercentage: 0,
    productionAreas: []

  })

  console.log(JSON.stringify(skuTypes));

  if (edit) {


    const index = processAreas.findIndex(item => item.id == productionArea.id);
    if (index > -1) {
      processAreas[index] = {...productionArea};
    }


  } else {


    for (let i = 0; i < skuTypes.length; i++) {
      for (let j = 0; j < skuTypes[i].productionAreas.length; j++) {

        const exists = processAreas.some(item => item.id == skuTypes[i].productionAreas[j].id);

        if (!exists) {
          processAreas.push(skuTypes[i].productionAreas[j]);
        }
      }
    }
  }


}

function createSensor(sensorName, type) {
  return {
    id: "",
    name: sensorName,
    type: "",
    unit: "",
    customUnit: "",
    range: [0, 1000],
    frequency: 0,
    icon: 'BeakerIcon',
    machine: '',
    value: 0,
    minRange: 0,
    maxRange: 0,
    randomness: 0,
    errorRate: 0,
    role: "",
    default: [],
    types: type,
    location: '',
    mode: '',
    multiqty: 0,

  }
}


function createActuator(actuatorName, type) {
  return {
    id: "",
    name: actuatorName,
    type: "",
    unit: "",
    customUnit: "",
    range: [0, 1000],
    frequency: 0,
    machine: "",
    icon: "TagIcon",
    start: 0,
    end: 0,
    role: "",
    default: [],
    types: type,
    triggers: []
  }
}

function createMachinary() {
  return {
    id: "",
    name: "",
    capacity: ""
  }
}

function removeSensor(index) {
  sensors.value.splice(index, 1)
}

function removeMachinary(index) {
  machinaries.value.splice(index, 1)
}

function addSensor() {

  if (currentSensor.value != "") {

    if (currentSensor.value != "C") {
      const sensorName = sensorList.filter((sensor) => sensor.id == currentSensor.value);

      if (sensorName && sensorName.length > 0 && sensorName[0].name) {
        sensors.value.push(createSensor(sensorName[0].name, currentSensor.value))

      }
    } else {
      sensors.value.push(createSensor("", currentSensor.value))
    }

    currentSensor = ref("");
  }
}

function addMachinary() {


  machinaries.value.push(createMachinary())


}

function addActuator() {


  if (currentActuator.value != "") {

    if (currentActuator.value != "C") {
      const actuatorName = actuatorList.filter((actuator) => actuator.id == currentActuator.value);

      if (actuatorName && actuatorName.length > 0 && actuatorName[0].name) {
        actuators.value.push(createActuator(actuatorName[0].name, currentActuator.value))

      }
    } else {
      actuators.value.push(createActuator("", currentActuator.value))
    }

    currentActuator = ref("");
  }
}

function removeActuator(index) {
  actuators.value.splice(index, 1)
}

/*const productionAreas: ProductionArea[] = [
  {
    id: 'mixing',
    name: 'Process Area 1: <h5 class="text-gray-300">Mixing</h5>',
    description: 'Raw material mixing and preparation process',
    icon: 'BeakerIcon',
    sensors: [
      {
        id: 'S1',
        name: 'Weight Sensor',
        type: 'Load Cell',
        unit: 'kg',
        range: [0, 50],
        frequency: 1,
        icon: 'ScaleIcon',
        role: 'Controls raw material weight, essential for mixture accuracy.',
        default: [
          {skuID: "SKU1", start: 41, end: 42, randomness: 0, errorRate: 0},
          {skuID: "SKU2", start: 62, end: 65, randomness: 0, errorRate: 0},
          {skuID: "SKU3", start: 41, end: 43, randomness: 0, errorRate: 0},
          {skuID: "SKU4", start: 52, end: 54, randomness: 0, errorRate: 0},
          {skuID: "SKU5", start: 31, end: 32, randomness: 0, errorRate: 0},
        ],
      },
      {
        id: 'S2',
        name: 'Temperature Sensor',
        type: 'Thermocouple',
        unit: '°C',
        range: [0, 200],
        frequency: 1,
        icon: 'FireIcon',
        role: 'Monitors temperature during mixing, crucial for consistent material texture.',
        default: [
          {skuID: "SKU1", start: 182, end: 185, randomness: 0, errorRate: 0},
          {skuID: "SKU2", start: 202, end: 208, randomness: 0, errorRate: 0},
          {skuID: "SKU3", start: 151, end: 154, randomness: 0, errorRate: 0},
          {skuID: "SKU4", start: 182, end: 186, randomness: 0, errorRate: 0},
          {skuID: "SKU5", start: 121, end: 123, randomness: 0, errorRate: 0},
        ]
      }
    ],
    actuators: [
      {
        id: 'A1',
        name: 'Conveyor Motor',
        unit: 'rpm',
        range: [0, 1000],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Controls material flow to the mixing process, impacting overall throughput.',
        default: [
          {skuID: "SKU1", start: 90, end: 95},
          {skuID: "SKU2", start: 88, end: 92},
          {skuID: "SKU3", start: 92, end: 96},
          {skuID: "SKU4", start: 89, end: 93},
          {skuID: "SKU5", start: 90, end: 94},
        ],
      },
      {
        id: 'A2',
        name: 'Mixing Motor',
        unit: 'rpm',
        range: [0, 1000],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Drives the mixing process, directly impacting mixture consistency and throughput.',
        default: [
          {skuID: "SKU1", start: 930, end: 960},
          {skuID: "SKU2", start: 945, end: 955},
          {skuID: "SKU3", start: 940, end: 950},
          {skuID: "SKU4", start: 950, end: 965},
          {skuID: "SKU5", start: 985, end: 990},
        ],
      }
    ]
  },
  {
    id: 'curing',
    name: 'Process Area 2: <h5 class="text-gray-300">Curing</h5>',
    description: 'Curing process to harden the material',
    icon: 'FireIcon',
    sensors: [
      {
        id: 'S6',
        name: 'Level Sensor',
        type: 'Ultrasonic Sensor',
        unit: 'bar',
        range: [0, 1000],
        frequency: 1,
        icon: 'TagIcon',
        role: 'Monitores curing process level to ensure consistent product quality.',
        default: [
          {skuID: "SKU1", start: 505, end: 515, randomness: 0, errorRate: 0},
          {skuID: "SKU2", start: 604, end: 612, randomness: 0, errorRate: 0},
          {skuID: "SKU3", start: 403, end: 408, randomness: 0, errorRate: 0},
          {skuID: "SKU4", start: 505, end: 510, randomness: 0, errorRate: 0},
          {skuID: "SKU5", start: 301, end: 305, randomness: 0, errorRate: 0},
        ]
      },
      {
        id: 'S7',
        name: 'Flow Sensor',
        type: 'Magnetic Flow Meter',
        unit: 'liters/minute',
        range: [0, 100],
        frequency: 1,
        icon: 'TruckIcon',
        role: 'Verifies material flow, maintaining consistent curing conditions.',
        default: [
          {skuID: "SKU1", start: 51, end: 54, randomness: 0, errorRate: 0},
          {skuID: "SKU2", start: 62, end: 65, randomness: 0, errorRate: 0},
          {skuID: "SKU3", start: 41, end: 43, randomness: 0, errorRate: 0},
          {skuID: "SKU4", start: 63, end: 64, randomness: 0, errorRate: 0},
          {skuID: "SKU5", start: 31, end: 32, randomness: 0, errorRate: 0},
        ]
      }
    ],
    actuators: [
      {
        id: 'A3',
        name: 'Curing Press Hydraulic Cylinder',
        unit: 'bar',
        range: [0, 100],
        frequency: 10,
        icon: 'ArrowPathIcon',
        role: 'Applies curing pressure, impacting tire quality and overall throughput.',
        default: [
          {skuID: "SKU1", start: 90, end: 93},
          {skuID: "SKU2", start: 93, end: 96},
          {skuID: "SKU3", start: 94, end: 95},
          {skuID: "SKU4", start: 92, end: 96},
          {skuID: "SKU5", start: 93, end: 95},
        ],
      },
      {
        id: 'A4',
        name: 'Tire Building Robot',
        unit: 'pieces/hour',
        range: [0, 100],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Automates tire building, directly impacting throughput and product consistency.',
        default: [
          {skuID: "SKU1", start: 91, end: 94},
          {skuID: "SKU2", start: 92, end: 93},
          {skuID: "SKU3", start: 94, end: 96},
          {skuID: "SKU4", start: 93, end: 98},
          {skuID: "SKU5", start: 95, end: 96},
        ],
      }
    ]
  },
  {
    id: 'inspection',
    name: 'Process Area 3: <h5 class="text-gray-300">Inspection</h5>',
    description: 'Inspection process for quality control',
    icon: 'MagnifyingGlassIcon',
    sensors: [
      {
        id: 'S11',
        name: 'Humidity Sensor',
        type: 'Humidity Sensor',
        unit: '%RH',
        range: [0, 100],
        frequency: 1,
        icon: 'BeakerIcon',
        role: 'Monitors ambient humidity, ensuring suitable inspection conditions.',
        default: [
          {skuID: "SKU1", start: 51, end: 53, randomness: 0, errorRate: 0},
          {skuID: "SKU2", start: 62, end: 65, randomness: 0, errorRate: 0},
          {skuID: "SKU3", start: 41, end: 42, randomness: 0, errorRate: 0},
          {skuID: "SKU4", start: 52, end: 54, randomness: 0, errorRate: 0},
          {skuID: "SKU5", start: 31, end: 32, randomness: 0, errorRate: 0},
        ]
      },
      {
        id: 'S12',
        name: 'Pressure Sensor',
        type: 'Pressure Transducer',
        unit: 'bar',
        range: [0, 10],
        frequency: 10,
        icon: 'TagIcon',
        role: 'Checks final product pressure, helping detect defects before further processing.',
        default: [
          {skuID: "SKU1", start: 5.1, end: 5.2, randomness: 0, errorRate: 0},
          {skuID: "SKU2", start: 6.2, end: 6.4, randomness: 0, errorRate: 0},
          {skuID: "SKU3", start: 4.1, end: 4.3, randomness: 0, errorRate: 0},
          {skuID: "SKU4", start: 5.1, end: 5.3, randomness: 0, errorRate: 0},
          {skuID: "SKU5", start: 3.1, end: 3.2, randomness: 0, errorRate: 0},
        ]
      }
    ],
    actuators: [
      {
        id: 'A5',
        name: 'Inspection Light',
        unit: 'lux',
        range: [0, 10000],
        frequency: 1,
        icon: 'FireIcon',
        role: 'Provides adequate lighting for inspection, ensuring quality control and minimizing errors.',
        default: [
          {skuID: "SKU1", start: 9000, end: 9500},
          {skuID: "SKU2", start: 9250, end: 9400},
          {skuID: "SKU3", start: 9300, end: 9425},
          {skuID: "SKU4", start: 9125, end: 9650},
          {skuID: "SKU5", start: 9675, end: 9900},
        ],
      },
      {
        id: 'A6',
        name: 'Cooling Fan',
        unit: 'rpm',
        range: [0, 1000],
        frequency: 1,
        icon: 'FireIcon',
        role: 'Controls cooling, maintaining suitable inspection conditions and product quality.',
        default: [
          {skuID: "SKU1", start: 960, end: 975},
          {skuID: "SKU2", start: 935, end: 980},
          {skuID: "SKU3", start: 950, end: 965},
          {skuID: "SKU4", start: 925, end: 940},
          {skuID: "SKU5", start: 955, end: 985},
        ],
      }
    ]
  },
  {
    id: 'markingPackaging',
    name: 'Process Area 4: <h5 class="text-gray-300">Packaging</h5>',
    description: 'Marking and packaging process',
    icon: 'TruckIcon',
    sensors: [
      {
        id: 'S1',
        name: 'Weight Sensor',
        type: 'Load Cell',
        unit: 'kg',
        range: [0, 50],
        frequency: 1,
        icon: 'ScaleIcon',
        role: 'Confirms correct weight before packaging, ensuring product consistency.',
        default: [
          {skuID: "SKU1", start: 41, end: 42, randomness: 0, errorRate: 0},
          {skuID: "SKU2", start: 62, end: 65, randomness: 0, errorRate: 0},
          {skuID: "SKU3", start: 41, end: 43, randomness: 0, errorRate: 0},
          {skuID: "SKU4", start: 52, end: 54, randomness: 0, errorRate: 0},
          {skuID: "SKU5", start: 31, end: 32, randomness: 0, errorRate: 0},
        ]
      },
      {
        id: 'S2',
        name: 'Temperature Sensor',
        type: 'Thermocouple',
        unit: '°C',
        range: [0, 200],
        frequency: 1,
        icon: 'FireIcon',
        role: 'Monitors temperature to verify that product conditions meet packaging standards.',
        default: [
          {skuID: "SKU1", start: 182, end: 185, randomness: 0, errorRate: 0},
          {skuID: "SKU2", start: 202, end: 208, randomness: 0, errorRate: 0},
          {skuID: "SKU3", start: 151, end: 154, randomness: 0, errorRate: 0},
          {skuID: "SKU4", start: 182, end: 186, randomness: 0, errorRate: 0},
          {skuID: "SKU5", start: 121, end: 123, randomness: 0, errorRate: 0},
        ]
      }
    ],
    actuators: [
      {
        id: 'A14',
        name: 'Marking System',
        unit: 'characters/second',
        range: [0, 100],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Automates tire marking, ensuring product traceability and compliance.',
        default: [
          {skuID: "SKU1", start: 96, end: 98},
          {skuID: "SKU2", start: 92, end: 95},
          {skuID: "SKU3", start: 93, end: 94},
          {skuID: "SKU4", start: 91, end: 97},
          {skuID: "SKU5", start: 95, end: 99},
        ],
      },
      {
        id: 'A15',
        name: 'Packaging System',
        unit: 'packages/minute',
        range: [0, 100],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Controls packaging rate, directly affecting throughput and delivery schedule.',
        default: [
          {skuID: "SKU1", start: 96, end: 98},
          {skuID: "SKU2", start: 92, end: 95},
          {skuID: "SKU3", start: 93, end: 94},
          {skuID: "SKU4", start: 91, end: 97},
          {skuID: "SKU5", start: 95, end: 99},
        ],
      }
    ]
  },
  {
    id: 'finalInspectionShipping',
    name: 'Process Area 5: <h5 class="text-gray-300">Final Inspection</h5>',
    description: 'Final inspection and shipping process',
    icon: 'TruckIcon',
    sensors: [
      {
        id: 'S8',
        name: 'Acidity Sensor',
        type: 'pH Sensor',
        unit: 'pH',
        range: [0, 14],
        frequency: 1,
        icon: 'FireIcon',
        role: 'Monitors acidity levels, ensuring product quality and compliance.',
        default: [
          {skuID: "SKU1", start: 52, end: 55, randomness: 0, errorRate: 0},
          {skuID: "SKU2", start: 63, end: 66, randomness: 0, errorRate: 0},
          {skuID: "SKU3", start: 51, end: 53, randomness: 0, errorRate: 0},
          {skuID: "SKU4", start: 62, end: 65, randomness: 0, errorRate: 0},
          {skuID: "SKU5", start: 41, end: 42, randomness: 0, errorRate: 0},
        ]
      },
      {
        id: 'S9',
        name: 'Conductivity Sensor',
        type: 'Conductivity Sensor',
        unit: 'μS/cm',
        range: [0, 100],
        frequency: 1,
        icon: 'BeakerIcon',
        role: 'Verifies product condition, ensuring readiness for shipping.',
        default: [
          {skuID: "SKU1", start: 53, end: 54, randomness: 0, errorRate: 0},
          {skuID: "SKU2", start: 62, end: 65, randomness: 0, errorRate: 0},
          {skuID: "SKU3", start: 52, end: 55, randomness: 0, errorRate: 0},
          {skuID: "SKU4", start: 61, end: 66, randomness: 0, errorRate: 0},
          {skuID: "SKU5", start: 42, end: 43, randomness: 0, errorRate: 0},
        ]
      }
    ],
    actuators: [
      {
        id: 'A13',
        name: 'Tire Inspection System',
        unit: 'Pass/Fail',
        range: [0, 1], // 0: Fail, 1: Pass
        frequency: 1,
        icon: 'TagIcon',
        role: 'Final quality check, impacting overall product quality and compliance before shipping.',
        default: [
          {skuID: "SKU1", start: 1, end: 1},
          {skuID: "SKU2", start: 1, end: 1},
          {skuID: "SKU3", start: 1, end: 1},
          {skuID: "SKU4", start: 1, end: 1},
          {skuID: "SKU5", start: 1, end: 1},
        ],
      },
      {
        id: 'A14',
        name: 'Marking System',
        unit: 'characters/second',
        range: [0, 100],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Automates tire marking, ensuring product traceability and compliance.',
        default: [
          {skuID: "SKU1", start: 96, end: 98},
          {skuID: "SKU2", start: 92, end: 95},
          {skuID: "SKU3", start: 93, end: 94},
          {skuID: "SKU4", start: 91, end: 97},
          {skuID: "SKU5", start: 95, end: 99},
        ],
      },
      {
        id: 'A15',
        name: 'Packaging System',
        unit: 'packages/minute',
        range: [0, 100],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Controls packaging rate, directly affecting throughput and delivery schedule.',
        default: [
          {skuID: "SKU1", start: 96, end: 98},
          {skuID: "SKU2", start: 92, end: 95},
          {skuID: "SKU3", start: 93, end: 94},
          {skuID: "SKU4", start: 91, end: 97},
          {skuID: "SKU5", start: 95, end: 99},
        ],
      }
    ]
  }
]*/

const isProcessAreaOpen = ref(false);
const isPLCOpen = ref(false);
let isSKUModalOpen = ref(false);
let isMachineOpen = ref(false);

const steps = ["Configure Simulation", 'PLCs', 'Review & Create'];

// Form Data with Validation
const formData = ref<SimulationFormData>({
  processName: "",
  skuType: "",
  target: null,
  productionTime: 0,
  productionTarget: null,
  selectedAreas: [], // Change to an array
  sensorValues: [],
  actuatorValues: [],
  percentages: [],
  multiplier: null,
});

const currentStep = ref(0);

// Validation Rules
const rules = {
  processName: {required},
  // skuType: { required },
  // target: { required, minValue: minValue(1) },
  productionTime: {required},
  multiplier: {required},
  // selectedAreas: { required },
};

const v$ = useVuelidate(rules, formData);

function createSKU() {

  sku.id = "SKU" + (steps.length - 2);
  // sku.name = sku.id + ":" + sku.name;

  sku.dailyVolume = sku.volume / formData.productionTime;
  steps.splice(steps.length - 2, 0, sku.id + ":" + sku.name);
  if (steps.length > 4) {
    // console.log(steps);
    // console.log(skuTypes);

    const normalArray = [...skuTypes[steps.length - 5].productionAreas];

    console.log(normalArray)


    var prodArea = [];

    console.log("NORMAL ARRAY");
    console.log(normalArray);

    for (var i = 0; i < normalArray.length; i++) {

      var productionArray: any = {
        id: normalArray[i].id + 1,
        name: normalArray[i].name,
        description: normalArray[i].description,
        icon: 'BeakerIcon',
        sensors: [],
        actuators: [],
        machinaries: []
      };


      for (var j = 0; j < normalArray[i].sensors.length; j++) {

        console.log(normalArray[i].sensors[j]);
        productionArray.sensors.push({
          id: normalArray[i].sensors[j].id,
          name: normalArray[i].sensors[j].name,
          type: normalArray[i].sensors[j].type,
          unit: normalArray[i].sensors[j].unit,
          customUnit: normalArray[i].sensors[j].customUnit,
          range: [0, 1000],
          frequency: normalArray[i].sensors[j].frequency,
          icon: 'BeakerIcon',
          value: normalArray[i].sensors[j].value,
          machine: normalArray[i].sensors[j].machine,
          minRange: normalArray[i].sensors[j].minRange,
          maxRange: normalArray[i].sensors[j].maxRange,
          process: normalArray[i].sensors[j].process,
          randomness: normalArray[i].sensors[j].randomness,
          errorRate: normalArray[i].sensors[j].errorRate,
          role: normalArray[i].sensors[j].role,
          default: normalArray[i].sensors[j].default,
          types: normalArray[i].sensors[j].typees,
          location: normalArray[i].sensors[j].location,
          mode: normalArray[i].sensors[j].mode,
          multiqty: normalArray[i].sensors[j].multiqty,
        });
      }

      for (var j = 0; j < normalArray[i].actuators.length; j++) {
        productionArray.actuators.push({
          id: normalArray[i].actuators[j].id,
          name: normalArray[i].actuators[j].name,
          type: normalArray[i].actuators[j].type,
          unit: normalArray[i].actuators[j].unit,
          customUnit: normalArray[i].actuators[j].customUnit,
          process: normalArray[i].actuators[j].process,
          machine: normalArray[i].actuators[j].machine,
          range: [0, 1000],
          frequency: 0,
          icon: "TagIcon",
          start: normalArray[i].actuators[j].start,
          end: normalArray[i].actuators[j].end,
          role: normalArray[i].actuators[j].role,
          default: normalArray[i].actuators[j].default,
          types: normalArray[i].actuators[j].types,
          triggers: normalArray[i].actuators[j].triggers
        });
      }

      for (var j = 0; j < normalArray[i].machinaries.length; j++) {
        productionArray.machinaries.push({
          id: normalArray[i].machinaries[j].id,
          name: normalArray[i].machinaries[j].name,
          process: normalArray[i].machinaries[j].process,
          capacity: normalArray[i].machinaries[j].capacity
        });
      }
      prodArea.push(productionArray);

    }


    console.log(prodArea);
    sku.productionAreas = prodArea;
  }
  skuTypes.push({...sku});
  // console.log(steps);
  console.log(skuTypes);
  isSKUModalOpen.value = false;
  clearSKU();
}

function createPLC() {

  plc.id = "PLC" + (plcs.value.length + 1);


  plcs.value.push({
    id: plc.id,
    type: plc.type,
    name: plc.name,
    productionAreas: plc.productionAreas,
    skus: plc.skus,
    protocol: plc.protocol,
    templates: plc.templates
  });

  console.log(plcs.value);
  isPLCOpen.value = false;
  clearPLC();
}

const selectedAreaConfigs = computed(() => {
  return productionAreas.filter((area) =>
      formData.value.selectedAreas.includes(area.id)
  );
});
// Methods
const resetForm = async () => {
  formData.value = {
    processName: "",
    skuType: "",
    target: null,
    productionTime: null,
    selectedAreas: [], // Reset to an empty array
    sensorValues: [],
    actuatorValues: [],
    percentages: [],
    multiplier: null,
  };

  await v$.value.$reset();
};

const sanitizeString = (str: string) => {
  return str.replace(/[^a-zA-Z0-9]/g, "");
};

function generateRandomIdentifier() {
  function getRandomSegment() {
    return Math.floor(1000 + Math.random() * 9000).toString();
  }

  return `${getRandomSegment()}_${getRandomSegment()}_${getRandomSegment()}_${getRandomSegment()}`;
}

function createSensorCollection(senr: any) {

  console.log("SENSOR DATA");
  console.log(senr);

  var data: any = []

  for (let i = 0; i < senr.data.length; i++) {
    data.push(createSensorSKUCollection(senr.data[i].sku, senr.data[i].start, senr.data[i].end, senr.data[i].randomness, senr.data[i].errorRate, senr.data[i].location,
        senr.data[i].mode,
        senr.data[i].multiqty, senr.data[i].process, senr.data[i].unit, senr.data[i].name, senr.data[i].machine));
  }
  var s: any = {
    "idShort": senr.id,
    "value": data,
    "modelType": "SubmodelElementCollection"
  }
  return s;
}

function createActuatorCollection(act: any) {

  console.log("ACtuator DATA");
  console.log(act);

  var data: any = []

  for (let i = 0; i < act.data.length; i++) {
    data.push(createActuatorSKUCollection(act.data[i].sku, act.data[i].start, act.data[i].end, act.data[i].triggerType, act.data[i].process, act.data[i].unit, act.data[i].name, act.data[i].machine));
  }

  let actuator = {
    "idShort": act.id,
    "value": data,
    "modelType": "SubmodelElementCollection"
  }
  return actuator;
}

function createProcessAreaCollection(mac: any) {

  console.log("Process Area DATA");
  console.log(mac);

  var data: any = []

  for (let i = 0; i < mac.data.length; i++) {
    data.push(createProcessAreaSKUCollection(mac.data[i].name));
  }

  let machinary = {
    "idShort": mac.id,
    "value": data,
    "modelType": "SubmodelElementCollection"
  }
  return machinary;
}
function createMachinaryCollection(mac: any) {

  console.log("Machinary DATA");
  console.log(mac);

  var data: any = []

  for (let i = 0; i < mac.data.length; i++) {
    data.push(createMachinarySKUCollection(mac.data[i].sku, Number(mac.data[i].capacity), mac.data[i].process, mac.data[i].name));
  }

  let machinary = {
    "idShort": mac.id,
    "value": data,
    "modelType": "SubmodelElementCollection"
  }
  return machinary;
}

function createPLCCollection(p: any) {

  console.log("PLC DATA");
  console.log(p);

//  var data: any  = [];

  // data.push(createPLCSKUCollection(p));


  let plc = {
    "idShort": p.id,
    "description": [
      {
        "language": "en",
        "text": "Machinary configuration for" + p.id
      }
    ],
    "value": [
      {
        "idShort": "manufacturer",
        "description": [
          {
            "language": "en",
            "text": "PLC Manufacturer"
          }
        ],
        "value": p.type,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {
        "idShort": "name",
        "description": [
          {
            "language": "en",
            "text": "PLC Custom Name"
          }
        ],
        "value": p.name,
        "valueType": "xs:string",
        "modelType": "Property"
      },

      {

        "idShort": "processarea",
        "description": [
          {
            "language": "en",
            "text": "Process Areas"
          }
        ],
        "value": p.productionAreas.join(","),
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "skus",
        "description": [
          {
            "language": "en",
            "text": "SKUs"
          }
        ],
        "value": p.skus.join(","),
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "protocol",
        "description": [
          {
            "language": "en",
            "text": "Communication Protocol"
          }
        ],
        "value": p.protocol,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "templates",
        "description": [
          {
            "language": "en",
            "text": "Templates"
          }
        ],
        "value": p.templates,
        "valueType": "xs:string",
        "modelType": "Property"
      }
    ],
    "modelType": "SubmodelElementCollection"
  }
  return plc;
}

function createSensorSKUCollection(idShort: string, from: number, to: number, randomness: number, errorRate: number, location: string, mode: string, qty: number, process: string, unit: string, name: string, machine: string) {
  let sku = {
    "idShort": idShort,
    "description": [
      {
        "language": "en",
        "text": "Sensor configuration for" + idShort
      }
    ],
    "value": [
      {
        "idShort": "from",
        "description": [
          {
            "language": "en",
            "text": "Minimum value"
          }
        ],
        "value": from,
        "valueType": "xs:double",
        "modelType": "Property"
      },
      {
        "idShort": "to",
        "description": [
          {
            "language": "en",
            "text": "Maximum value"
          }
        ],
        "value": to,
        "valueType": "xs:double",
        "modelType": "Property"
      },
      {
        "idShort": "randomness",
        "description": [
          {
            "language": "en",
            "text": "Randomness value of the sensor mock value given as percentage"
          }
        ],
        "semanticId": {
          "type": "ExternalReference",
          "keys": [
            {
              "type": "GlobalReference",
              "value": "https://tiemaccorporation.com/ids/ConceptDescription/4915_7788_4328_9798"
            }
          ]
        },
        "value": randomness,
        "valueType": "xs:double",
        "modelType": "Property"
      },
      {
        "idShort": "errorRate",
        "description": [
          {
            "language": "en",
            "text": "Downtime of the sensor mock value given as percentage"
          }
        ],
        "semanticId": {
          "type": "ExternalReference",
          "keys": [
            {
              "type": "GlobalReference",
              "value": "https://tiemaccorporation.com/ids/ConceptDescription/4915_7788_4328_9798"
            }
          ]
        },
        "value": errorRate,
        "valueType": "xs:double",
        "modelType": "Property"
      },
      {
        "idShort": "sensorLocation",
        "description": [
          {
            "language": "en",
            "text": "Location of the Sensor"
          }
        ],
        "semanticId": {
          "type": "ExternalReference",
          "keys": [
            {
              "type": "GlobalReference",
              "value": "https://tiemaccorporation.com/ids/ConceptDescription/1234_5678_9101_1121"
            }
          ]
        },
        "value": location,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {
        "idShort": "sensorMode",
        "description": [
          {
            "language": "en",
            "text": "Location of the Sensor"
          }
        ],
        "semanticId": {
          "type": "ExternalReference",
          "keys": [
            {
              "type": "GlobalReference",
              "value": "https://tiemaccorporation.com/ids/ConceptDescription/1234_5678_9101_1121"
            }
          ]
        },
        "value": mode,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {
        "idShort": "sensorQuantity",
        "description": [
          {
            "language": "en",
            "text": "Quantity of Sensorr"
          }
        ],
        "semanticId": {
          "type": "ExternalReference",
          "keys": [
            {
              "type": "GlobalReference",
              "value": "https://tiemaccorporation.com/ids/ConceptDescription/4915_7788_4328_9798"
            }
          ]
        },
        "value": qty,
        "valueType": "xs:double",
        "modelType": "Property"
      },
      {

        "idShort": "process",
        "description": [
          {
            "language": "en",
            "text": "Process Type"
          }
        ],
        "value": process,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "unit",
        "description": [
          {
            "language": "en",
            "text": "Unit"
          }
        ],
        "value": unit,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "machine",
        "description": [
          {
            "language": "en",
            "text": "Machine "
          }
        ],
        "value": machine,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "name",
        "description": [
          {
            "language": "en",
            "text": "Sensor Name"
          }
        ],
        "value": name,
        "valueType": "xs:string",
        "modelType": "Property"
      }
    ],
    "modelType": "SubmodelElementCollection"
  }
  return sku;
}

function createActuatorSKUCollection(idShort: string, from: number, to: number, triggerType: string, process: string, unit: string, name: string, machine: string) {
  let sku = {
    "idShort": idShort,
    "description": [
      {
        "language": "en",
        "text": "Actuator configuration for" + idShort
      }
    ],
    "value": [
      {
        "idShort": "from",
        "description": [
          {
            "language": "en",
            "text": "Minimum value"
          }
        ],
        "value": from,
        "valueType": "xs:double",
        "modelType": "Property"
      },
      {
        "idShort": "to",
        "description": [
          {
            "language": "en",
            "text": "Maximum value"
          }
        ],
        "value": to,
        "valueType": "xs:double",
        "modelType": "Property"
      },
      {

        "idShort": "triggerType",
        "description": [
          {
            "language": "en",
            "text": "Trigger Type"
          }
        ],
        "value": triggerType,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "process",
        "description": [
          {
            "language": "en",
            "text": "Process Type"
          }
        ],
        "value": process,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "unit",
        "description": [
          {
            "language": "en",
            "text": "Unit"
          }
        ],
        "value": unit,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "name",
        "description": [
          {
            "language": "en",
            "text": "Actuator Name"
          }
        ],
        "value": name,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "machine",
        "description": [
          {
            "language": "en",
            "text": "Machine Name"
          }
        ],
        "value": machine,
        "valueType": "xs:string",
        "modelType": "Property"
      }
    ],
    "modelType": "SubmodelElementCollection"
  }
  return sku;
}

function createMachinarySKUCollection(idShort: string, capacity: number, process: string, name: string) {
  let sku = {
    "idShort": idShort,
    "description": [
      {
        "language": "en",
        "text": "Machinary configuration for" + idShort
      }
    ],
    "value": [
      {
        "idShort": "capacity",
        "description": [
          {
            "language": "en",
            "text": "Capacity value"
          }
        ],
        "value": capacity,
        "valueType": "xs:double",
        "modelType": "Property"
      },
      {

        "idShort": "process",
        "description": [
          {
            "language": "en",
            "text": "Process Type"
          }
        ],
        "value": process,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "name",
        "description": [
          {
            "language": "en",
            "text": "Machine Name"
          }
        ],
        "value": name,
        "valueType": "xs:string",
        "modelType": "Property"
      }
    ],
    "modelType": "SubmodelElementCollection"
  }
  return sku;
}

function createProcessAreaSKUCollection(idShort: string,name: string) {
  let sku = {
    "idShort": idShort,
    "description": [
      {
        "language": "en",
        "text": "Process Area configuration for" + idShort
      }
    ],
    "value": [
      {
        "idShort": "name",
        "description": [
          {
            "language": "en",
            "text": "Process Area Name"
          }
        ],
        "value": name,
        "valueType": "xs:string",
        "modelType": "Property"
      },

    ],
    "modelType": "SubmodelElementCollection"
  }
  return sku;
}

function createPLCSKUCollection(data: any) {
  let sku = {
    "idShort": data.id,
    "description": [
      {
        "language": "en",
        "text": "Machinary configuration for" + data.id
      }
    ],
    "value": [
      {
        "idShort": "manufacturer",
        "description": [
          {
            "language": "en",
            "text": "PLC Manufacturer"
          }
        ],
        "value": data.type,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {
        "idShort": "name",
        "description": [
          {
            "language": "en",
            "text": "PLC Custom Name"
          }
        ],
        "value": data.name,
        "valueType": "xs:string",
        "modelType": "Property"
      },

      {

        "idShort": "processarea",
        "description": [
          {
            "language": "en",
            "text": "Process Areas"
          }
        ],
        "value": data.productionAreas.join(","),
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "skus",
        "description": [
          {
            "language": "en",
            "text": "SKUs"
          }
        ],
        "value": data.skus.join(","),
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "protocol",
        "description": [
          {
            "language": "en",
            "text": "Communication Protocol"
          }
        ],
        "value": data.protocol,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {

        "idShort": "templates",
        "description": [
          {
            "language": "en",
            "text": "Templates"
          }
        ],
        "value": data.templates,
        "valueType": "xs:string",
        "modelType": "Property"
      }
    ],
    "modelType": "SubmodelElementCollection"
  }
  return sku;
}

const targets: any = ref([]);

// ... existing code ...

function calculateTarget(timeLimit: number) {
  // check if the sum of the percentages is equal to 100
  var totalPercentageSKU = 0;

  for (var i = 0; i < skuTypes.length; i++) {
    totalPercentageSKU += skuTypes[i].defaultPercentage;
  }

  /* if (totalPercentageSKU !== 100) {
     return 0;
   }*/

  // calculate the target based on the percentages of each SKU and the time it takes to produce each SKU
  // the maximum time for all is limited by the productionTime

  // SKU1 time: 10min + 15min + 5min + (2min + 3min) + (2min + 3min) = 40min (Shipping = 3min; Production Time = 37min)
  // SKU2 time: 12min + 18min + 6min + (3min + 4min) + (3min + 4min) = 50min (Shipping = 4min; Production Time = 46min)
  // SKU3 time: 9min  + 12min + 4min + (2min + 3min) + (2min + 3min) = 35min (Shipping = 3min; Production Time = 32min)
  // SKU4 time: 11min + 16min + 5min + (3min + 4min) + (3min + 4min) = 46min (Shipping = 4min; Production Time = 42min)
  // SKU5 time: 8min  + 12min + 3min + (2min + 3min) + (2min + 3min) = 33min (Shipping = 3min; Production Time = 30min)

  // Time required to produce one tire for each SKU


  // Calculate total time allocated to each SKU based on percentages

  let skuTimes = {
    /*  sku1: (percentageSKU1 / 100) * timeLimit,
      sku2: (percentageSKU2 / 100) * timeLimit,
      sku3: (percentageSKU3 / 100) * timeLimit,
      sku4: (percentageSKU4 / 100) * timeLimit,
      sku5: (percentageSKU5 / 100) * timeLimit,*/
  };

  for (var i = 0; i < skuTypes.length; i++) {
    skuTimes["SKU" + (i + 1)] = (skuTypes[i].defaultPercentage / 100) * timeLimit

  }


  // Calculate number of tires that can be produced for each SKU
  const tiresProduced = {
    /*    sku1: Math.floor(skuTimes.sku1 / timePerTire.sku1),
        sku2: Math.floor(skuTimes.sku2 / timePerTire.sku2),
        sku3: Math.floor(skuTimes.sku3 / timePerTire.sku3),
        sku4: Math.floor(skuTimes.sku4 / timePerTire.sku4),
        sku5: Math.floor(skuTimes.sku5 / timePerTire.sku5),*/
  };


  for (var i = 0; i < skuTypes.length; i++) {
    tiresProduced["SKU" + (i + 1)] = Math.floor(skuTimes["SKU" + (i + 1)] / skuTypes[i].time);

  }

  targets.value = tiresProduced;

  ///Object.values(targets,va).reduce((acc, value) => acc + value, 0)
  console.log("TIRE PRODUCCED");
  console.log(tiresProduced);
  return tiresProduced;
}

const handleSubmit = async (event) => {
  event.preventDefault();

  const isValid = await v$.value.$validate();
  if (!isValid) {
    $toast.error("Please fix the errors in the form before submitting.", {
      duration: 5000,
      dismissible: true,
    });
    return;
  }
  if (currentStep.value < getSteps().length - 1) {
    currentStep.value++;

    if (currentStep.value == getSteps().length - 1) {
      //formData.value.percentages = [skuTypes[0].defaultPercentage, skuTypes[1].defaultPercentage, skuTypes[2].defaultPercentage, skuTypes[3].defaultPercentage, skuTypes[4].defaultPercentage]
      // calculateTarget(skuTypes[0].defaultPercentage, skuTypes[1].defaultPercentage, skuTypes[2].defaultPercentage, skuTypes[3].defaultPercentage, skuTypes[4].defaultPercentage, formData.value.productionTime * 24 * 60);
      return;
    }
    return;
  }

  // const payload = {
  //   ...formData.value,
  //   sensorValues: Object.fromEntries(
  //     Object.entries(formData.value.sensorValues).filter(([key]) =>
  //       selectedAreaConfigs.value.some((area) =>
  //         area.sensors.some((sensor) => sensor.id === key)
  //       )
  //     )
  //   ),
  //   actuatorValues: Object.fromEntries(
  //     Object.entries(formData.value.actuatorValues).filter(([key]) =>
  //       selectedAreaConfigs.value.some((area) =>
  //         area.actuators.some((actuator) => actuator.id === key)
  //       )
  //     )
  //   ),
  // };


  const aasIdentifier = generateRandomIdentifier();
  const assetIdentifier = generateRandomIdentifier();
  const machinaryIdentifier = "https://tiemaccorporation.com/ids/Submodel/" + generateRandomIdentifier();
  const sensorIdentifier = "https://tiemaccorporation.com/ids/Submodel/" + generateRandomIdentifier();
  const actuatorIdentifier = "https://tiemaccorporation.com/ids/Submodel/" + generateRandomIdentifier();
  const simulationIdentifier = "https://tiemaccorporation.com/ids/Submodel/" + generateRandomIdentifier();
  const plcIdentifier = "https://tiemaccorporation.com/ids/Submodel/" + generateRandomIdentifier();
  const processAreaIdentifier =  generateRandomIdentifier();
  const childASRReference =  generateRandomIdentifier();


  const macIdentifier = generateRandomIdentifier();
  const companyIdentifier = generateRandomIdentifier();
  const userIdentifier = generateRandomIdentifier();
  const userID = keycloak.tokenParsed?.sub;
  const fullName = keycloak.tokenParsed?.name;

  // create empty AAS first
  let aasPackage = {
    "assetAdministrationShells": [
      {
        "idShort": sanitizeString(localStorage.getItem("companyName")),
        "id": "https://tiemaccorporation.com/ids/CompanyAAS/" + companyIdentifier,
        "modelType": "AssetAdministrationShell",
        "assetInformation": {
          "assetKind": "Instance",
          "globalAssetId": "https://tiemaccorporation.com/ids/Asset/Company/" + companyIdentifier
        },
        "submodels": [

          {
            "type": "ModelReference",
            "keys": [
              {
                "type": "Submodel",
                "value": "https://tiemaccorporation.com/ids/Submodel/CompanyProfile"
              }
            ]
          }
        ]
      },
      {
        "idShort": "UsersAAS",
        "id": "https://tiemaccorporation.com/ids/UsersAAS/" + userIdentifier,
        "modelType": "AssetAdministrationShell",
        "assetInformation": {
          "assetKind": "Instance",
          "globalAssetId": "https://tiemaccorporation.com/ids/Asset/Users/" + userIdentifier
        },
        "submodels": [{
          "type": "ModelReference",
          "keys": [
            {
              "type": "Submodel",
              "value": "https://tiemaccorporation.com/ids/Submodel/UserProfile",
            }
          ]
        }]
      },
      {
        "idShort": sanitizeString(formData.value.processName),
        "displayName": [
          {
            "language": "en",
            "text": formData.value.processName
          }
        ],
        "administration": {
          "version": "1",
          "revision": "0",
          "creator": {
            "type": "ExternalReference",
            "keys": [
              {
                "type": "GlobalReference",
                "value": "Tiemac"
              }
            ]
          }
        },
        "id": "https://tiemaccorporation.com/ids/Simulation/" + aasIdentifier,
        "assetInformation": {
          "assetKind": "Instance",
          "globalAssetId": "https://tiemaccorporation.com/ids/SimulationProcess/" + assetIdentifier,
        },
        "submodels": [
          {
            "type": "ModelReference",
            "keys": [
              {
                "type": "Submodel",
                "value": simulationIdentifier
              }
            ]
          },
          {
            "type": "ModelReference",
            "keys": [
              {
                "type": "Submodel",
                "value": "https://tiemaccorporation.com/ids/Submodel/ProcessAreaReferences"
              }
            ]
          }
        ],
        "modelType": "AssetAdministrationShell"
      },
      {
        "idShort": "ProcessAreaAAS",
        "id": "https://tiemaccorporation.com/ids/ProcessAreaAAS/"+processAreaIdentifier,
        "modelType": "AssetAdministrationShell",
        "assetInformation": {
          "assetKind": "Instance",
          "globalAssetId": "https://tiemaccorporation.com/ids/Asset/ProcessArea/"+processAreaIdentifier
        },
        "submodels": [
          {
            "type": "ModelReference",
            "keys": [
              {
                "type": "Submodel",
                "value": machinaryIdentifier
              }
            ]
          }
        ]
      },
      {
        "idShort": "MachinaryAAS",
        "administration": {
          "version": "1",
          "revision": "0",
          "creator": {
            "type": "ExternalReference",
            "keys": [
              {
                "type": "GlobalReference",
                "value": "Tiemac"
              }
            ]
          }
        },
        "id": "https://tiemaccorporation.com/ids/Machinary/" + macIdentifier,
        "assetInformation": {
          "assetKind": "Instance",
          "globalAssetId": "https://tiemaccorporation.com/ids/Machinary/" + macIdentifier,
        },
        "submodels": [
          {
            "type": "ModelReference",
            "keys": [
              {
                "type": "Submodel",
                "value": sensorIdentifier
              }
            ]
          },
          {
            "type": "ModelReference",
            "keys": [
              {
                "type": "Submodel",
                "value": actuatorIdentifier
              }
            ]
          },
          {
            "type": "ModelReference",
            "keys": [
              {
                "type": "Submodel",
                "value": simulationIdentifier
              }
            ]
          },

          {
            "type": "ModelReference",
            "keys": [
              {
                "type": "Submodel",
                "value": plcIdentifier
              }
            ]
          }
        ],
        "modelType": "AssetAdministrationShell"
      }
    ],
    "submodels": [
      {
        "idShort": "CompanyProfile",
        "id": "https://tiemaccorporation.com/ids/Submodel/CompanyProfile",
        "modelType": "Submodel",
        "kind": "Instance",
        "submodelElements": [
          {
            "idShort": "companyID",
            "modelType": "Property",
            "valueType": "xs:string",
            "value": localStorage.getItem("companyID")
          },
          {
            "idShort": "companyName",
            "modelType": "Property",
            "valueType": "xs:string",
            "value": localStorage.getItem("companyName")
          }
        ]
      },
      {
        "idShort": "Users",
        "id": "https://tiemaccorporation.com/ids/Submodel/UserProfile",
        "modelType": "Submodel",
        "kind": "Instance",
        "submodelElements": [
          {
            "idShort": "userID",
            "modelType": "Property",
            "valueType": "xs:string",
            "value": userID
          },
          {
            "idShort": "userName",
            "modelType": "Property",
            "valueType": "xs:string",
            "value": fullName
          }
        ]
      }],
    "conceptDescriptions": [
      {
        "idShort": "percentage",
        "id": "https://tiemaccorporation.com/ids/ConceptDescription/4915_7788_4328_9798",
        "embeddedDataSpecifications": [
          {
            "dataSpecification": {
              "type": "ExternalReference",
              "keys": [
                {
                  "type": "GlobalReference",
                  "value": "http://admin-shell.io/DataSpecificationTemplates/DataSpecificationIEC61360/3/0"
                }
              ]
            },
            "dataSpecificationContent": {
              "preferredName": [
                {
                  "language": "en",
                  "text": "Percentage"
                }
              ],
              "unit": "%",
              "dataType": "REAL_MEASURE",
              "definition": [
                {
                  "language": "en",
                  "text": "Dimensionless ratio expressed as a fraction of 100, representing a part of a whole in terms of hundredths"
                }
              ],
              "modelType": "DataSpecificationIec61360"
            }
          }
        ],
        "modelType": "ConceptDescription"
      },
      {
        "idShort": "textValue",
        "id": "https://tiemaccorporation.com/ids/ConceptDescription/1234_5678_9101_1121",
        "embeddedDataSpecifications": [
          {
            "dataSpecification": {
              "type": "ExternalReference",
              "keys": [
                {
                  "type": "GlobalReference",
                  "value": "http://admin-shell.io/DataSpecificationTemplates/DataSpecificationIEC61360/3/0"
                }
              ]
            },
            "dataSpecificationContent": {
              "preferredName": [
                {
                  "language": "en",
                  "text": "Text Value"
                }
              ],
              "dataType": "STRING",
              "definition": [
                {
                  "language": "en",
                  "text": "A general-purpose textual value that can store arbitrary alphanumeric information."
                }
              ],
              "modelType": "DataSpecificationIec61360"
            }
          }
        ],
        "modelType": "ConceptDescription"
      }

    ]
  }

  var sen: any = processSensor();
  var finalSen: any = []


  console.log(JSON.stringify(sen));
  console.log(sen.length);
  for (var i = 0; i < sen.length; i++) {

    console.log("SEN " + i);
    finalSen.push(createSensorCollection(sen[i]))

  }

  // create sensor submodel
  let sensorSubmodel = {
    "idShort": "Sensors",
    "description": [
      {
        "language": "en",
        "text": "Submodel containing sensor mock configurations"
      }
    ],
    "id": sensorIdentifier,
    "kind": "Instance",
    "semanticId": {
      "type": "ModelReference",
      "keys": [
        {
          "type": "Submodel",
          "value": "https://tiemaccorporation.com/sensor-config"
        }
      ]
    },
    "submodelElements": finalSen,
    "modelType": "Submodel"
  }

  console.log(JSON.stringify(sensorSubmodel));


  var act: any = processActuator();
  var finalAct: any = []

  console.log("ACTUATORS");

  console.log(JSON.stringify(act));
  console.log(finalAct.length);
  for (var i = 0; i < act.length; i++) {

    console.log("ACT " + i);
    finalAct.push(createActuatorCollection(act[i]))

  }


  // create actuator submodel
  let actuatorSubmodel = {
    "idShort": "Actuators",
    "description": [
      {
        "language": "en",
        "text": "Submodel containing actuator mock configurations"
      }
    ],
    "id": actuatorIdentifier,
    "kind": "Instance",
    "semanticId": {
      "type": "ModelReference",
      "keys": [
        {
          "type": "Submodel",
          "value": "https://tiemaccorporation.com/actuator-config"
        }
      ]
    },
    "submodelElements": finalAct,
    "modelType": "Submodel"
  }


  var pm: any = processProcessAreas();
  var finalPM: any = []


  console.log(JSON.stringify(pm));
  console.log(pm.length);
  for (var i = 0; i < pm.length; i++) {

    console.log("SEN " + i);
    finalPM.push(createProcessAreaCollection(pm[i]))

  }

  // create sensor submodel
  let processAreaSubmodel = {
    "idShort": "ProcessAreas",
    "description": [
      {
        "language": "en",
        "text": "Submodel containing Process Areas mock configurations"
      }
    ],
    "id": "https://tiemaccorporation.com/ids/Submodel/ProcessAreaReferences",
    "kind": "Instance",
    "semanticId": {
      "type": "ModelReference",
      "keys": [
        {
          "type": "Submodel",
          "value": "https://tiemaccorporation.com/process-area-config"
        }
      ]
    },
    "submodelElements": finalPM,
    "modelType": "Submodel"
  }


  var mac: any = processMachinary();
  var finalMac: any = []


  console.log(JSON.stringify(mac));
  console.log(mac.length);
  for (var i = 0; i < mac.length; i++) {

    console.log("SEN " + i);
    finalMac.push(createMachinaryCollection(mac[i]))

  }

  // create sensor submodel
  let machinarySubmodel = {
    "idShort": "Machinary",
    "description": [
      {
        "language": "en",
        "text": "Submodel containing machinary mock configurations"
      }
    ],
    "id": machinaryIdentifier,
    "kind": "Instance",
    "semanticId": {
      "type": "ModelReference",
      "keys": [
        {
          "type": "Submodel",
          "value": "https://tiemaccorporation.com/machinary-config"
        }
      ]
    },
    "submodelElements": finalMac,
    "modelType": "Submodel"
  }

  console.log(JSON.stringify(machinarySubmodel));


  var finalPlc: any = []


  console.log(plcs.value.length);
  for (var i = 0; i < plcs.value.length; i++) {

    console.log("PLC " + i);
    finalPlc.push(createPLCCollection(plcs.value[i]))

  }

  // create sensor submodel
  let plcSubmodel = {
    "idShort": "PLC",
    "description": [
      {
        "language": "en",
        "text": "PLC containing machinary mock configurations"
      }
    ],
    "id": plcIdentifier,
    "kind": "Instance",
    "semanticId": {
      "type": "ModelReference",
      "keys": [
        {
          "type": "Submodel",
          "value": "https://tiemaccorporation.com/machinary-config"
        }
      ]
    },
    "submodelElements": finalPlc,
    "modelType": "Submodel"
  }

  console.log(JSON.stringify(plcSubmodel));


  // calculate the target based on the percentages of each SKU and the time it takes to produce each SKU
  const timeLimit = formData.value.productionTime * 24 * 60; // convert days to minutes

  const target = calculateTarget(timeLimit);


  let aggregateTarget = 0
  Object.keys(target).forEach(key => {
    console.log(`Sensor ID: ${key}`);
    console.log(`Data:`, target[key]);
    aggregateTarget = target[key];
  });


  console.log("target", target, aggregateTarget);

  let skuData: any = [];

  for (var i = 0; i < skuTypes.length; i++) {
    skuData.push(
        {
          "idShort": skuTypes[i].id,
          "valueType": "xs:double",
          "value": skuTypes[i].defaultPercentage,
          "modelType": "Property"
        });
  }

  // create simulation submodel
  let simulationSubmodel = {
    "idShort": "SimulationConfig",
    "description": [
      {
        "language": "en",
        "text": "Submodel containing the configuration of the simulation"
      }
    ],
    "id": simulationIdentifier,
    "kind": "Instance",
    "semanticId": {
      "type": "ModelReference",
      "keys": [
        {
          "type": "Submodel",
          "value": "https://tiemaccorporation.com/simulation-config"
        }
      ]
    },
    "submodelElements": [
      {
        "idShort": "ProcessName",
        "description": [
          {
            "language": "en",
            "text": "Name of the simulation process"
          }
        ],
        "value": formData.value.processName,
        "valueType": "xs:string",
        "modelType": "Property"
      },
      {
        "idShort": "Target",
        "description": [
          {
            "language": "en",
            "text": "Aggregated amount of tires to be produced"
          }
        ],
        "value": aggregateTarget,
        "valueType": "xs:positiveInteger",
        "modelType": "Property"
      },
      {
        "idShort": "ProductionTime",
        "description": [
          {
            "language": "en",
            "text": "Number of days to be simulated"
          }
        ],
        "value": formData.value.productionTime,
        "valueType": "xs:double",
        "modelType": "Property"
      },
      {
        "idShort": "SKUPercentages",
        "description": [
          {
            "language": "en",
            "text": "Percentage of each SKU to be produced"
          }
        ],
        "value": skuData,
        "modelType": "SubmodelElementCollection"
      }
    ],
    "modelType": "Submodel"
  }

  // add submodels to aasPackage
  aasPackage.submodels.push(processAreaSubmodel);
  aasPackage.submodels.push(sensorSubmodel);
  aasPackage.submodels.push(actuatorSubmodel);
  aasPackage.submodels.push(machinarySubmodel);
  aasPackage.submodels.push(simulationSubmodel);
  aasPackage.submodels.push(plcSubmodel);


  console.log("payload", aasPackage);
  console.log("selectedAreas", selectedAreaConfigs);

  // Handle form submission
  const path = "https://basyx.tiemac.com/upload";
  const headers = {};

  console.log(JSON.stringify(aasPackage));

  const sample = JSON.stringify({
    "assetAdministrationShells": [
      {
        "idShort": "tcomt",
        "id": "https://tiemaccorporation.com/ids/CompanyAAS/"+companyIdentifier,
        "modelType": "AssetAdministrationShell",
        "assetInformation": {
          "assetKind": "Instance",
          "globalAssetId": "https://tiemaccorporation.com/ids/Asset/Company/"+companyIdentifier
        },
        "submodels": [
          {
            "type": "ModelReference",
            "keys": [
              {
                "type": "Submodel",
                "value": "https://tiemaccorporation.com/ids/Submodel/CompanyProfile"
              }
            ]
          }
        ]
      }
    ],
    "submodels": [
      {
        "idShort": "CompanyProfile",
        "id": "https://tiemaccorporation.com/ids/Submodel/CompanyProfile",
        "modelType": "Submodel",
        "kind": "Instance",
        "submodelElements": [
          {
            "idShort": "companyID",
            "modelType": "Property",
            "valueType": "xs:string",
            "value": "67dfe14f4b9feac79a7aff11"
          },
          {
            "idShort": "companyName",
            "modelType": "Property",
            "valueType": "xs:string",
            "value": "tcomt"
          }
        ]
      },

    ],
    "conceptDescriptions": [
      {
        "idShort": "percentage",
        "id": "https://tiemaccorporation.com/ids/ConceptDescription/4915_7788_4328_9798",
        "embeddedDataSpecifications": [
          {
            "dataSpecification": {
              "type": "ExternalReference",
              "keys": [
                {
                  "type": "GlobalReference",
                  "value": "http://admin-shell.io/DataSpecificationTemplates/DataSpecificationIEC61360/3/0"
                }
              ]
            },
            "dataSpecificationContent": {
              "preferredName": [
                {
                  "language": "en",
                  "text": "Percentage"
                }
              ],
              "unit": "%",
              "dataType": "REAL_MEASURE",
              "definition": [
                {
                  "language": "en",
                  "text": "Dimensionless ratio expressed as a fraction of 100, representing a part of a whole in terms of hundredths"
                }
              ],
              "modelType": "DataSpecificationIec61360"
            }
          }
        ],
        "modelType": "ConceptDescription"
      },
      {
        "idShort": "textValue",
        "id": "https://tiemaccorporation.com/ids/ConceptDescription/1234_5678_9101_1121",
        "embeddedDataSpecifications": [
          {
            "dataSpecification": {
              "type": "ExternalReference",
              "keys": [
                {
                  "type": "GlobalReference",
                  "value": "http://admin-shell.io/DataSpecificationTemplates/DataSpecificationIEC61360/3/0"
                }
              ]
            },
            "dataSpecificationContent": {
              "preferredName": [
                {
                  "language": "en",
                  "text": "Text Value"
                }
              ],
              "dataType": "STRING",
              "definition": [
                {
                  "language": "en",
                  "text": "A general-purpose textual value that can store arbitrary alphanumeric information."
                }
              ],
              "modelType": "DataSpecificationIec61360"
            }
          }
        ],
        "modelType": "ConceptDescription"
      }
    ]
  });

  console.log(sample);

  const file = new Blob([sample], {type: "application/json"});
  const body = new FormData();
  body.append("file", file);

  try {
    const response = await fetch(path, {
      method: "POST",
      headers,
      body: body,
    });

    if (response.ok) {
      console.log("Upload successful, starting simulation...");
      startSimulation(sensorIdentifier, actuatorIdentifier, simulationIdentifier, plcIdentifier);
    } else {
      $toast.error("Failed to upload simulation configuration.", {
        duration: 5000,
        dismissible: true,
      });
    }
  } catch (error) {
    $toast.error("Failed to upload simulation configuration.", {
      duration: 5000,
      dismissible: true,
    });
  }
};

async function startSimulation(sensorSMID: string, actuatorSMID: string, simulationSMID: string, plcSMID: string) {
  // Handle form submission

  const userId = keycloak.tokenParsed?.sub;
  console.log("🔐 Unique User ID:", userId);

  const path = "https://nodered.tiemac.com/start-simulation";
  const headers = {"Content-Type": "application/json"};
  const content = {
    "userID": userId,
    "companyID": localStorage.getItem("companyID"),
    "sensorSMID": base64UrlEncode(sensorSMID),
    "actuatorSMID": base64UrlEncode(actuatorSMID),
    "simulationSMID": base64UrlEncode(simulationSMID),
    "plcSMID": base64UrlEncode(plcSMID),
    "multiplier": 1 / parseInt(formData.value.multiplier),
  }
  const body = JSON.stringify(content);

  try {
    const response = await fetch(path, {
      method: "POST",
      headers,
      body: body,
    });
    if (response.ok) {
      $toast.success("Simulation started successfully.", {
        duration: 5000,
        dismissible: true,
      });
    } else {
      $toast.error("Failed to start simulation.", {
        duration: 5000,
        dismissible: true,
      });
    }
  } catch (error) {
    $toast.error("Failed to start simulation.", {
      duration: 5000,
      dismissible: true,
    });
  }
}

function base64UrlEncode(input: string): string {
  const base64Id = btoa(unescape(encodeURIComponent(input)));
  const urlSafeBase64Id = base64Id.replace(/\+/g, '-').replace(/\//g, '_');

  return urlSafeBase64Id;
}

function getSteps() {

  return steps;
}

async function changeStep(newStep: number) {
  const isValid = await v$.value.$validate();
  if (!isValid) {
    $toast.error("Please fix the errors in the form before submitting.", {
      duration: 5000,
      dismissible: true,
    });
    return;
  }

  currentStep.value = newStep;

  console.log(newStep + " " + (getSteps().length - 1));
  if (newStep == getSteps().length - 1) {

    const timeLimit = formData.value.productionTime * 24 * 60; // convert days to minutes

    const target = calculateTarget(timeLimit);
    // formData.value.percentages = [skuTypes[0].defaultPercentage, skuTypes[1].defaultPercentage, skuTypes[2].defaultPercentage, skuTypes[3].defaultPercentage, skuTypes[4].defaultPercentage]
    // calculateTarget(skuTypes[0].defaultPercentage, skuTypes[1].defaultPercentage, skuTypes[2].defaultPercentage, skuTypes[3].defaultPercentage, skuTypes[4].defaultPercentage, formData.value.productionTime * 24 * 60);
  }
}

function recalculateTargets() {

  console.log("Terst");
  const timeLimit = formData.value.productionTime * 24 * 60; // convert days to minutes

  const target = calculateTarget(timeLimit);
}

// ... existing code ...
</script>
<style scoped>
/* Grundlegendes Styling */
.table-container {
  width: 100%;
  overflow-x: auto;
  margin: 20px 0;
  border-radius: 8px;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.1);
}

table {
  width: 100%;
  border-collapse: collapse;
  overflow: hidden;
  border-radius: 8px;
  font-family: Arial, sans-serif;
}

th,
td {
  padding: 12px 20px;
  text-align: left;
}

th {
  background-color: #0E0803;
  color: #ffffff;
  font-weight: bold;
}

td {
  background-color: #2B2623;
  color: #ffffff;
  border-bottom: 1px solid #0E0803;
}

/* Abwechselnde Zeilenfarben */
tr:nth-child(even) td {
  background-color: #2B2623;
}

/* Hover-Effekt für Zeilen */


/* Hover-Effekt für Zeilen */
tr:hover td {
  background-color: #0E0803;
  color: #fff;
}

/* Runde Ecken an den Tabellenenden */
table {
  border-radius: 8px;
  overflow: hidden;
}

/* Responsive Anpassungen */
@media (max-width: 768px) {

  th,
  td {
    padding: 10px;
  }

  .table-container {
    margin: 10px 0;
  }
}

/* Sortierbare Spalten */
th.sortable {
  cursor: pointer;
  position: relative;
}

th.sortable::after {
  content: '';
  position: absolute;
  right: 12px;
  top: 50%;
  width: 0;
  height: 0;
  border-left: 6px solid transparent;
  border-right: 6px solid transparent;
  border-top: 6px solid #fff;
  transform: translateY(-50%);
  opacity: 0.6;
}

th.sortable.sorted-asc::after {
  border-top: none;
  border-bottom: 6px solid #fff;
}

th.sortable.sorted-desc::after {
  border-bottom: none;
  border-top: 6px solid #fff;
}
</style>
