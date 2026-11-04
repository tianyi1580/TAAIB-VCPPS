<template>
  <!-- <div class="max-w-7xl mx-auto space-y-8 p-6"> -->
  <div class="flex items-start gap-6 h-[82vh] lg:flex-nowrap flex-wrap w-[100%]">
    <!-- Full-screen overlay while an existing simulation/draft is being loaded
         (data may be rehydrated from GridFS, which can take a moment). -->
    <div
        v-if="initialLoading"
        class="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-4 bg-black/60 backdrop-blur-sm"
    >
      <div class="sim-spinner"></div>
      <p class="text-sm font-medium text-gray-100">
        Loading simulation<span class="gateway-dots"></span>
      </p>
      <p class="text-xs text-gray-400">Fetching configuration{{ initialLoadingLabel }}</p>
    </div>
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
    <div class="cards p-8 rounded-lg w-[100%] max-h-[82vh] overflow-y-scroll create-simulation-scrollbar" style="height:auto!important;">
      <div class="flex justify-between items-center pb-8 flex-wrap gap-3">
        <h2 class="text-2xl font-bold text-white">{{ adminCopySession ? 'Edit scaffolding copy' : 'New Simulation' }}</h2>
        <label
          v-if="showTirePlantPrefill && !adminCopySession"
          class="flex items-center gap-2 text-sm text-gray-400 cursor-pointer select-none"
        >
          <input
            type="checkbox"
            v-model="useGatewayTestDefaults"
            @change="persistGatewayTestDefaultsToggle"
            class="rounded border-gray-600"
          />
          <span>Prefill tire production line</span>
        </label>
      </div>
      <div v-if="adminCopySession" class="mb-6 rounded-lg border border-[#ECBE41]/50 bg-[#1a1812] px-4 py-3 text-sm text-gray-200">
        Saving writes this copy to the target user ({{ adminCopySession.targetUserName || adminCopySession.targetUserId }}),
        not to your own account. The name stays <span class="text-[#ECBE41]">{{ adminCopySession.copyName }}</span> so the AAS ids stay unique.
        <span v-if="adminCopySaving"> Saving…</span>
      </div>
      <div
        v-if="gatewaySubmitting || gatewayJobPanel"
        class="mb-6 p-4 rounded-lg border border-orange-500/50 bg-[#1a1512] text-sm text-gray-200 space-y-2"
      >
        <p class="font-semibold text-orange-300 flex items-center gap-2">
          <span
            v-if="gatewayActive"
            class="inline-block w-4 h-4 rounded-full border-2 border-orange-300/30 border-t-orange-300 animate-spin"
            aria-hidden="true"
          ></span>
          AAS Gateway
        </p>
        <p v-if="gatewaySubmitting && !gatewayJobPanel?.jobId">
          Sending to gateway<span class="gateway-dots"></span>
        </p>
        <template v-if="gatewayJobPanel?.jobId">
          <p><span class="text-gray-400">Job:</span> {{ gatewayJobPanel.jobId }}</p>
          <p>
            <span class="text-gray-400">Status:</span> {{ gatewayJobPanel.status }}
            <span v-if="gatewayActive" class="gateway-dots text-orange-300"></span>
          </p>
          <p v-if="gatewayJobPanel.currentStage">
            <span class="text-gray-400">Stage:</span> {{ gatewayJobPanel.currentStage }}
          </p>
          <p v-if="gatewayJobPanel.totalTasks != null">
            <span class="text-gray-400">Planned tasks:</span> {{ gatewayJobPanel.totalTasks }}
            <span v-if="gatewayJobPanel.processAreaCount != null"> · {{ gatewayJobPanel.processAreaCount }} process areas</span>
          </p>
          <div v-if="gatewayJobPanel.totalTasks" class="space-y-1">
            <div class="h-2 w-full rounded-full bg-orange-300/15 overflow-hidden">
              <div
                class="h-full rounded-full bg-orange-400 transition-all duration-500"
                :class="{ 'gateway-progress-stripes': gatewayActive }"
                :style="{ width: gatewayPercent + '%' }"
              ></div>
            </div>
            <p class="text-xs text-gray-400">
              {{ gatewayJobPanel.completedTasks ?? 0 }} / {{ gatewayJobPanel.totalTasks }} tasks ({{ gatewayPercent }}%)
            </p>
          </div>
          <p v-if="gatewayJobPanel.tasksInDb != null">
            <span class="text-gray-400">In Mongo:</span> {{ gatewayJobPanel.tasksInDb }} tasks, {{ gatewayJobPanel.fragmentsInDb ?? '?' }} fragments
          </p>
        </template>
        <p v-if="gatewayJobPanel?.error" class="text-red-400">{{ gatewayJobPanel.error }}</p>
        <p v-if="gatewayJobPanel?.success" class="text-green-400">{{ gatewayJobPanel.success }}</p>
        <p v-if="gatewayJobPanel?.success && gatewayJobPanel?.status === 'TASKS_CREATED'" class="text-gray-500 text-xs">
          BaSyx projection disabled (B1). Node-RED not started. Check Mongo: aas_gateway_jobs / aas_gateway_tasks.
        </p>
        <p v-if="gatewayJobPanel?.success && gatewayJobPanel?.status === 'COMPLETED' && !gatewayJobPanel?.b3Done" class="text-gray-500 text-xs">
          BaSyx projection done. Node-RED + savesimulation still pending (B3).
        </p>
        <p v-if="gatewayJobPanel?.b3Done" class="text-gray-500 text-xs">
          Full gateway flow finished (BaSyx + Node-RED + savesimulation).
        </p>
      </div>
      <div class="flex gap-1 items-center mb-8">
        <div
            v-for="step,i in getSteps()"
            style="cursor:pointer;user-select:none;"
        >
          <div class="text-gray-400 mt-2 bg-black-card bg-black-card-tabs px-4 py-2 rounded-lg" @click="changeStep(i)">
            <p


                :class="currentStep == i ? 'font-bold text-white': ''"
            >
              {{ step }}


            </p>
            <button v-if="i > 0 && i<getSteps().length-2" @click.stop="editSKU(i)"
                    class="w-[20px] h-[20px] ml-2 flex items-center btn-edit-sku  bg-black-card bg-black-card-tabs justify-center">
              <PencilIcon class="w-5 h-5"/>
            </button>
            <button v-if="i > 0 && i<getSteps().length-2" @click.stop="openRemoveSkuConfirm(i)"
                    class="w-[20px] h-[20px] ml-1 flex items-center bg-black-card bg-black-card-tabs justify-center text-gray-400 hover:text-red-400">
              <TrashIcon class="w-5 h-5"/>
            </button>
          </div>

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
                  :readonly="!!adminCopySession"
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

          <div class="form-group w-full">
            <label for="simulationDescription" class="text-sm font-medium text-gray-300">Simulation Description</label>
            <div class="relative mt-1">
              <textarea
                id="simulationDescription"
                v-model="formData.simulationDescription"
                placeholder="Briefly describe this simulation (max 3,000 characters)"
                maxlength="3000"
                rows="3"
                class="input-field py-2 px-3 rounded-md focus:ring focus:ring-orange w-full resize-none"
              />
            </div>
            <div class="text-xs text-gray-500 text-right mt-1">{{ (formData.simulationDescription || '').length }} / 3000</div>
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
                           :id="plc1.id+'-skus-' + sku.id + '-' + i"/>
                    <label class="form-check-label" :for="plc1.id+'-skus-' + sku.id + '-' + i">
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
                  :value="Number((((sku.volume )/formData.productionTarget) * 100).toFixed(2))"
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
              {{
                skuTypes.reduce((sum, item) => sum + Number((Number(((item.volume / formData.productionTime) / formData.productionTarget) || 0) * 100).toFixed(2)), 0)
              }}%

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
                v-html="getProcessAreaTitle(areaConfig, index)"
            ></h3>
            <div class="flex items-center gap-2">
              <button @click="editProcessArea(areaConfig, index)"
                      class="w-[50px] h-[50px] flex items-center justify-center">
                <PencilIcon class="w-6 h-6"/>
              </button>
              <button @click.stop="openRemoveProcessAreaConfirm(index)"
                      class="w-[50px] h-[50px] flex items-center justify-center text-gray-400 hover:text-red-400">
                <TrashIcon class="w-6 h-6"/>
              </button>
            </div>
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
            @click="saveDraft"
            :disabled="isDraftSaving"
            class="btn cursor-pointer btn-secondary group px-4 py-2 rounded-md border text-gray-200 flex items-center disabled:opacity-50"
        >
          <FolderCheckIcon class="h-5 w-5 mr-2"/>
          {{ draftId ? "Update Draft" : "Save Draft" }}
        </button>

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
  <!-- Remove confirmation -->
  <div
      v-if="deleteConfirm"
      class="fixed inset-0 z-[60] flex items-center justify-center bg-black bg-opacity-50"
      @click.self="closeDeleteConfirm"
  >
    <div class="card-dark rounded-lg shadow-xl w-full max-w-md p-6 mx-4">
      <h2 class="text-lg font-bold text-gray-100 mb-2">
        Remove
      </h2>
      <p class="text-sm text-gray-300 mb-6">
        {{
          deleteConfirm.kind === 'sku'
              ? 'Are you sure you want to remove this SKU?'
              : 'Are you sure you want to remove this process area?'
        }}
      </p>
      <div class="flex justify-end gap-3">
        <button
            type="button"
            @click="closeDeleteConfirm"
            class="btn cursor-pointer btn-secondary group px-4 py-2 rounded-md border text-gray-200"
        >
          Cancel
        </button>
        <button
            type="button"
            @click="applyDeleteConfirm"
            class="btn cursor-pointer btn-primary group px-4 py-2 rounded-md text-white bg-red-600 hover:bg-red-700 border-0"
        >
          Remove
        </button>
      </div>
    </div>
  </div>
  <!-- Business Form Modal -->
  <div v-if="isSKUModalOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
    <div class="card-dark rounded-lg shadow-xl w-5/12 max-w-8xl max-h-[90vh] overflow-y-auto p-6">
      <div class="flex justify-between items-center mb-6">
        <h1 class="text-xl font-bold text-gray-100">
          Add SKU
        </h1>
        <button @click="closeSKU()" class="text-gray-400 hover:text-gray-200">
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


              {{
                sku.id != "" ? sku.id : getNextNumericId("SKU", skuTypes)
              }}:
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
                :value="(sku.volume / formData.productionTime)*100/sku.volume"
                disabled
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
        <button @click="closeProcessArea" class="text-gray-400 hover:text-gray-200">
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
              {{
                productionArea.id ? productionArea.id : getNextNumericId("P", skuTypes[currentStep - 1]?.productionAreas || [])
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
            <h2 class="text-xl font-bold text-gray-100">{{ getPreviewMachineId(index) }} </h2>

            <div class="form-group mt-3">
              <label for="name" class="text-sm font-medium text-gray-300"
              >Name: </label
              >
              <div
                  class="relative mt-1 input-field pl-10 py-3 inline-block  rounded-md focus:ring focus:ring-orange w-full">
                <div class="inline-block">
                  {{ getPreviewMachineId(index) }}:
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
              {{ sensor.id || getPreviewSensorId(sensor, index) }} — {{ sensor.types == "C" ? "Custom Sensor" : sensor.name }}</h2>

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
                  <option
                    v-for="(machinary, mIndex) in machinaries"
                    :key="mIndex"
                    :value="machinary.id || getPreviewMachineId(mIndex)"
                  >
                    {{ (machinary.id || getPreviewMachineId(mIndex)) }}{{ machinary.name ? ': ' + machinary.name : '' }}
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
              {{ actuator.id || getPreviewActuatorId(actuator, index) }} — {{ actuator.types == "C" ? "Custom Actuator" : actuator.name }}</h2>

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
                  <option
                    v-for="(machinary, mIndex) in machinaries"
                    :key="mIndex"
                    :value="machinary.id || getPreviewMachineId(mIndex)"
                  >
                    {{ (machinary.id || getPreviewMachineId(mIndex)) }}{{ machinary.name ? ': ' + machinary.name : '' }}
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

  <!-- Edit warning banner -->
  <div
    v-if="showEditWarningBanner && loadedFromExisting"
    class="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-yellow-900 border border-yellow-600 text-yellow-200 text-sm px-5 py-3 rounded-lg shadow-lg flex items-center gap-3"
  >
    <span>⚠️ Any changes to this simulation will create a <strong>new simulation</strong>.</span>
    <button class="ml-2 text-yellow-400 hover:text-white" @click="showEditWarningBanner = false">✕</button>
  </div>

  <!-- Edit confirm dialog -->
  <div v-if="showEditConfirmDialog" class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-60">
    <div class="card-dark rounded-lg shadow-xl p-6 w-full max-w-md">
      <h2 class="text-lg font-semibold text-white mb-3">Create New Simulation?</h2>
      <p class="text-gray-300 text-sm mb-6">
        You have made changes to an existing simulation. Saving will create a <strong>new simulation</strong> with these changes. The original will not be modified.
      </p>
      <div class="flex justify-end gap-3">
        <button @click="confirmEditChange(false)" class="px-4 py-2 rounded bg-gray-700 text-gray-300 hover:bg-gray-600 text-sm">Cancel</button>
        <button @click="confirmEditChange(true)" class="px-4 py-2 rounded bg-[#eabd58] text-black hover:bg-yellow-400 text-sm font-medium">Proceed & Create New</button>
      </div>
    </div>
  </div>

  <UpgradeRequiredModal
    :show="showUpgradeModal"
    title="Upgrade to create another simulation"
    :message="upgradeMessage"
    :reason="upgradeReason"
    :requested-plan-id="upgradeRequestedPlanId"
    :current-plan-code="currentPlanCode"
    :submitting="upgradeSubmitting"
    :submitted="upgradeSubmitted"
    :error="upgradeError"
    @close="showUpgradeModal = false"
    @update:reason="upgradeReason = $event"
    @update:requested-plan-id="upgradeRequestedPlanId = $event"
    @submit="submitUpgradeRequest"
  />

  <!-- Unsaved work recovered after a lapsed session -->
  <div v-if="showRestorePrompt" class="fixed inset-0 z-[150] flex items-center justify-center bg-black bg-opacity-60">
    <div class="card-dark rounded-lg shadow-xl p-6 w-full max-w-md">
      <h2 class="text-lg font-semibold text-white mb-3">Restore your unsaved work?</h2>
      <p class="text-gray-300 text-sm mb-2">
        We kept the entries you were working on before this page was last closed or your session ended.
      </p>
      <p class="text-gray-400 text-xs mb-6">
        Last kept: {{ backupSavedAtLabel }}
      </p>
      <div class="flex justify-end gap-3">
        <button @click="discardBackupRestore" class="px-4 py-2 rounded bg-gray-700 text-gray-300 hover:bg-gray-600 text-sm">Discard</button>
        <button @click="acceptBackupRestore" class="px-4 py-2 rounded bg-[#eabd58] text-black hover:bg-yellow-400 text-sm font-medium">Restore my work</button>
      </div>
    </div>
  </div>

  <!-- Simulation picker popout -->
  <div v-if="showSimPicker" class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-60">
    <div class="card-dark rounded-lg shadow-xl w-full max-w-2xl max-h-[80vh] flex flex-col p-6">
      <div class="flex justify-between items-center mb-4">
        <h2 class="text-lg font-semibold text-white">Company Simulations</h2>
        <button class="text-gray-400 hover:text-white text-xl" @click="showSimPicker = false">✕</button>
      </div>

      <!-- Search + sort -->
      <div class="flex gap-3 mb-4">
        <input
          v-model="simPickerSearch"
          type="text"
          placeholder="Search by name or description..."
          class="input-field flex-1 py-2 px-3 rounded text-sm"
        />
        <select v-model="simPickerSort" class="input-field py-2 px-3 rounded text-sm">
          <option value="date">Sort by Date</option>
          <option value="name">Sort by Name</option>
        </select>
      </div>

      <!-- List -->
      <div class="overflow-y-auto flex-1 divide-y divide-gray-700">
        <div v-if="simPickerLoading" class="text-gray-400 text-sm py-4 text-center">Loading...</div>
        <div v-else-if="simPickerSorted.length === 0" class="text-gray-500 text-sm py-4 text-center">No simulations found.</div>
        <div
          v-for="sim in simPickerSorted"
          :key="sim._id"
          class="py-3 px-2 hover:bg-gray-800 cursor-pointer rounded"
          @click="selectExistingSimulation(sim)"
        >
          <div class="flex justify-between items-start gap-4">
            <div class="flex-1 min-w-0">
              <p class="text-white text-sm font-medium truncate">{{ sim.simulationName }}</p>
              <p class="text-gray-400 text-xs mt-0.5 line-clamp-2">{{ sim.simulationDescription || 'No description.' }}</p>
            </div>
            <div class="text-right shrink-0">
              <p class="text-gray-500 text-xs">{{ sim.userID === keycloak?.tokenParsed?.sub ? 'You' : sim.userID }}</p>
              <p class="text-gray-600 text-xs mt-0.5">{{ sim.createdAt ? new Date(sim.createdAt).toLocaleDateString() : '' }}</p>
            </div>
          </div>
        </div>
      </div>

      <div class="mt-4 pt-4 border-t border-gray-700">
        <button
          @click="showSimPicker = false"
          class="w-full py-2 rounded bg-[#eabd58] text-black font-medium hover:bg-yellow-400 text-sm"
        >
          + Create New Simulation
        </button>
      </div>
    </div>
  </div>

</template>

<script setup lang="ts">
// @ts-nocheck
import ActuatorConfig from "@/components/simulation/ActuatorConfig.vue";
import SensorConfig from "@/components/simulation/SensorConfig.vue";

import {
  ActuatorValue,
  ProductionArea,
  SaveDraftRequest,
  Sensor,
  SensorValue,
  SimulationDraft,
  SimulationFormData,
  SKU
} from "@/types/simulation";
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
import {computed, inject, onBeforeUnmount, onMounted, reactive, ref, toRaw, watch, nextTick} from "vue";
import {useRoute, useRouter} from "vue-router";
import {useToast} from "vue-toast-notification";
import MachinaryConfig from "@/components/simulation/MachinaryConfig.vue";
import axios from "axios";
import { buildPreprocessingPortalUrl } from "@/utils/preprocessingPortal";
import { buildGatewayTestDefaults, isGatewayTestSimulationName } from "@/fixtures/gatewayTestDefaults";
import { tenantApi, adminApi } from "@/api/subscriptionApi";
import { SESSION_ENDING_EVENT } from "@/auth/sessionKeepAlive";
import { isIndustryExplorerPlan } from "@/config/subscriptionFeature";
import UpgradeRequiredModal from "@/views/subscription/UpgradeRequiredModal.vue";

const keycloak = inject("$keycloak") as any;
const $toast = useToast();

const route = useRoute();
const router = useRouter();
const smid = route.query.smid as string;
const industryTemplate = (route.query.industryTemplate as string) || '';
const draftId = ref((route.query.draftId as string) || "");
const ADMIN_COPY_STORAGE_KEY = 'tiemac.adminCopyEdit';
interface AdminCopySession {
  sourceSimulationId: string;
  targetTenantId: string;
  targetUserId: string;
  targetCompanyId: string;
  targetUserName?: string;
  copyName: string;
  simulationDescription?: string;
  simulationData?: any[];
  plcs?: any[];
  multiplier?: string | number | null;
  productionTime?: string | number | null;
  target?: string | number | null;
  productionTarget?: string | number | null;
}
function readAdminCopySession(): AdminCopySession | null {
  if ((route.query.adminCopy as string) !== '1') return null;
  try {
    const raw = sessionStorage.getItem(ADMIN_COPY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AdminCopySession;
    if (!parsed?.sourceSimulationId || !parsed?.targetCompanyId || !parsed?.targetUserId || !parsed?.copyName) return null;
    return parsed;
  } catch {
    return null;
  }
}
const adminCopySession = ref<AdminCopySession | null>(readAdminCopySession());
const adminCopySaving = ref(false);
const isDraftSaving = ref(false);
const draftSchemaVersion = 1;
const showTirePlantPrefill = ref(false);
const useGatewayTestDefaults = ref(false);
// Loading overlay shown while an existing simulation (smid) or draft is fetched on mount.
const initialLoading = ref(false);
const initialLoadingLabel = computed(() => (
  adminCopySession.value ? ' (scaffolding copy)'
    : smid ? ' (existing simulation)'
    : draftId.value ? ' (draft)'
      : industryTemplate ? ' (industry starter)'
        : ''
));
const gatewaySubmitting = ref(false);
const gatewayJobPanel = ref<{
  jobId?: string;
  status?: string;
  currentStage?: string;
  totalTasks?: number;
  completedTasks?: number;
  percentComplete?: number;
  processAreaCount?: number;
  tasksInDb?: number;
  fragmentsInDb?: number;
  basyxProjectionEnabled?: boolean;
  b3Done?: boolean;
  error?: string;
  success?: string;
} | null>(null);

// Drives the "still working" spinner/progress in the gateway panel.
const GATEWAY_TERMINAL_STATUSES = ['COMPLETED', 'FAILED_TERMINAL', 'CANCELLED'];
const gatewayActive = computed(() => {
  if (gatewayJobPanel.value?.error || gatewayJobPanel.value?.b3Done) return false;
  if (gatewaySubmitting.value) return true;
  const status = gatewayJobPanel.value?.status;
  return !!status && !GATEWAY_TERMINAL_STATUSES.includes(status);
});
const gatewayPercent = computed(() => {
  const p = gatewayJobPanel.value;
  if (!p?.totalTasks) return 0;
  if (typeof p.percentComplete === 'number') return Math.min(100, Math.max(0, p.percentComplete));
  if (typeof p.completedTasks === 'number') {
    return Math.min(100, Math.round((p.completedTasks / p.totalTasks) * 100));
  }
  return 0;
});

async function loadTirePlantPrefillAccess() {
  const companyId = localStorage.getItem('companyID');
  if (!companyId) {
    showTirePlantPrefill.value = false;
    useGatewayTestDefaults.value = false;
    return;
  }
  try {
    const data = await tenantApi.getContext(companyId);
    const ctx = data?.context;
    showTirePlantPrefill.value = ctx?.canMarkIndustryTemplates === true || ctx?.isTiemac === true;
  } catch (err) {
    console.warn('Tire plant prefill access unavailable', err);
    showTirePlantPrefill.value = false;
  }
  if (!showTirePlantPrefill.value) {
    useGatewayTestDefaults.value = false;
    return;
  }
  useGatewayTestDefaults.value = localStorage.getItem('createSim.useGatewayTestDefaults') === '1';
}

function applyGatewayTestDefaults() {
  if (!showTirePlantPrefill.value) return;
  const defaults = buildGatewayTestDefaults();
  formData.value = { ...formData.value, ...defaults.formData };
  skuTypes.value = defaults.skuTypes;
  plcs.value = defaults.plcs;
  rebuildStepsAndAreasFromSkuTypes();
  currentStep.value = 0;
  isDirty.value = false;
  $toast.info(`Tire production line loaded (${defaults.formData.processName}).`, {
    duration: 5000,
    dismissible: true,
  });
}

function persistGatewayTestDefaultsToggle() {
  if (!showTirePlantPrefill.value) {
    useGatewayTestDefaults.value = false;
    return;
  }
  localStorage.setItem('createSim.useGatewayTestDefaults', useGatewayTestDefaults.value ? '1' : '0');
  if (useGatewayTestDefaults.value && !draftId.value && !smid && !industryTemplate && !adminCopySession.value) {
    applyGatewayTestDefaults();
  }
}

function applyIndustryStarterRecord(record: any) {
  formData.value.processName = record.simulationName || record.displayName || formData.value.processName;
  const storedMultiplier = parseFloat(record.multiplier);
  formData.value.multiplier = storedMultiplier > 0 && storedMultiplier < 1
    ? String(1 / storedMultiplier)
    : String(record.multiplier ?? formData.value.multiplier ?? '');
  formData.value.productionTime = parseInt(record.productionTime ?? formData.value.productionTime ?? '0', 10);
  formData.value.target = parseInt(record.target ?? formData.value.target ?? '0', 10);
  formData.value.productionTarget = parseInt(record.productionTarget ?? formData.value.productionTarget ?? '0', 10);
  skuTypes.value = Array.isArray(record.simulationData)
    ? record.simulationData.map((item: any) => ({ ...item }))
    : [];
  plcs.value = Array.isArray(record.plcs) ? record.plcs : [];
  rebuildStepsAndAreasFromSkuTypes();
  currentStep.value = 0;
  isDirty.value = false;
}

async function loadIndustryStarterPrefill() {
  const companyId = localStorage.getItem('companyID');
  if (!companyId || !industryTemplate) return false;
  try {
    const res = await tenantApi.getIndustryExplorerPrefill(companyId, industryTemplate);
    const prefill = res?.prefill;
    if (!prefill || !Array.isArray(prefill.simulationData) || !prefill.simulationData.length) {
      $toast.error('Industry starter has no plant data to load.', { duration: 5000, dismissible: true });
      return false;
    }
    applyIndustryStarterRecord(prefill);
    $toast.info(`Loaded starter ${prefill.displayName || prefill.simulationName}. Finish the wizard and save to create your simulation.`, {
      duration: 6000,
      dismissible: true,
    });
    return true;
  } catch (err) {
    console.error('Error loading industry starter prefill:', err);
    $toast.error('Unable to load industry starter.', { duration: 5000, dismissible: true });
    return false;
  }
}

console.log(smid);

const skuTypes: SKU[] = ref<SKU[]>([]);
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

function clearProcessArea() {
  productionArea.id = "";
  productionArea.name = "";
  productionArea.description = "";
  productionArea.sensors = [];
  productionArea.actuators = [];
  productionArea.machinaries = [];

  sensors = ref([]);
  actuators = ref([]);
  machinaries = ref([]);

}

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

  clearProcessArea();
  if (skuTypes.value[currentStep.value - 1] && skuTypes.value[currentStep.value - 1].productionAreas) {
    isProcessAreaOpen.value = true
  } else {
    $toast.error("Please select SKU first.", {
      duration: 5000,
      dismissible: true,
    });
  }
}


const rebuildStepsAndAreasFromSkuTypes = () => {
  steps.value = ["Configure Simulation", "PLCs", "Review & Create"];
  processAreas.splice(0, processAreas.length);

  skuTypes.value.forEach((skuItem) => {
    steps.value.splice(steps.value.length - 2, 0, `${skuItem.id}:${skuItem.name}`);
    (skuItem.productionAreas || []).forEach((area) => {
      if (!processAreas.some(item => item.id === area.id)) {
        processAreas.push(area);
      }
    });
  });
};

const getNextNumericId = (prefix: string, items: any[] = []) => {
  let max = 0;
  for (const item of items) {
    const match = String(item?.id || "").match(new RegExp(`^${prefix}(\\d+)$`));
    if (match && match[1]) {
      max = Math.max(max, Number(match[1]));
    }
  }
  return `${prefix}${max + 1}`;
};

/** Extract BaSyx SMC idShort for a machine (P1M1 → M1). */
const toLocalMachineId = (machineId: string, paId: string) => {
  const pa = String(paId || '').toUpperCase()
  const full = String(machineId || '').toUpperCase()
  const match = full.match(new RegExp(`^${pa}M(\\d+)$`))
  if (match) return `M${match[1]}`
  const local = full.match(/^M(\d+)$/)
  if (local) return `M${local[1]}`
  return full.replace(pa, '')
}

/** Extract BaSyx SMC idShort for a sensor (P1M1S1 → S1). */
const toLocalSensorId = (sensorId: string, machineId: string, paId: string) => {
  const full = String(sensorId || '').toUpperCase()
  const machine = String(machineId || '').toUpperCase()
  if (full.startsWith(machine)) {
    const rest = full.slice(machine.length)
    if (/^S\d+$/.test(rest)) return rest
  }
  const match = full.match(/S(\d+)$/)
  return match ? `S${match[1]}` : full
}

/** Extract BaSyx SMC idShort for an actuator (P1M1A1 → A1). */
const toLocalActuatorId = (actuatorId: string, machineId: string, paId: string) => {
  const full = String(actuatorId || '').toUpperCase()
  const machine = String(machineId || '').toUpperCase()
  if (full.startsWith(machine)) {
    const rest = full.slice(machine.length)
    if (/^A\d+$/.test(rest)) return rest
  }
  const match = full.match(/A(\d+)$/)
  return match ? `A${match[1]}` : full
}

/** Resolve a sensor/actuator machine reference (id, name, index, legacy M1) to full machine id. */
const resolveMachineId = (machineRef: string, machines: any[], paPrefix: string) => {
  const ref = String(machineRef ?? '').trim()
  const pa = paPrefix.toUpperCase()
  if (/^P\d+M\d+$/i.test(ref)) return ref.toUpperCase()

  const byId = machines.find(m => m.id && String(m.id).toUpperCase() === ref.toUpperCase())
  if (byId?.id) return String(byId.id).toUpperCase()

  const byName = machines.find(m => m.name === ref)
  if (byName?.id) return String(byName.id).toUpperCase()
  if (byName) return `${pa}M${machines.indexOf(byName) + 1}`

  const legacyM = ref.match(/^M(\d+)$/i)
  if (legacyM) {
    const idx = Number(legacyM[1]) - 1
    if (machines[idx]?.id) return String(machines[idx].id).toUpperCase()
    return `${pa}M${legacyM[1]}`
  }

  if (/^\d+$/.test(ref)) {
    const idx = Number(ref)
    if (machines[idx]?.id) return String(machines[idx].id).toUpperCase()
    return `${pa}M${idx + 1}`
  }

  return machines[0]?.id ? String(machines[0].id).toUpperCase() : `${pa}M1`
}

/** Assign P1 / P1M1 / P1M1S1 / P1M1A1 ids to every asset in a process area. */
const assignHierarchicalIdsToProductionArea = (area: any) => {
  if (!area?.id) return
  const paPrefix = String(area.id).toUpperCase()
  const machines = area.machinaries || []

  machines.forEach((m: any, i: number) => {
    m.id = `${paPrefix}M${i + 1}`
    m.process = (area.name || '').toLowerCase()
  })

  const machineSensorCount: Record<string, number> = {}
  for (const s of (area.sensors || [])) {
    const machId = resolveMachineId(s.machine, machines, paPrefix)
    machineSensorCount[machId] = (machineSensorCount[machId] || 0) + 1
    s.id = `${machId}S${machineSensorCount[machId]}`
    s.machine = machId
    s.process = (area.name || '').toLowerCase()
  }

  const machineActuatorCount: Record<string, number> = {}
  for (const a of (area.actuators || [])) {
    const machId = resolveMachineId(a.machine, machines, paPrefix)
    machineActuatorCount[machId] = (machineActuatorCount[machId] || 0) + 1
    a.id = `${machId}A${machineActuatorCount[machId]}`
    a.machine = machId
    a.process = (area.name || '').toLowerCase()
  }
}

/** Re-number all process areas across every SKU (draft save, submit, load). */
const normalizeAllSkuTypeHierarchicalIds = () => {
  for (const sku of skuTypes.value) {
    for (const pa of (sku.productionAreas || [])) {
      assignHierarchicalIdsToProductionArea(pa)
    }
  }
  rebuildStepsAndAreasFromSkuTypes()
}

const getProcessAreaPrefix = () => {
  return (productionArea.id || getNextNumericId("P", skuTypes.value[currentStep.value - 1]?.productionAreas || [])).toUpperCase()
}

const getPreviewMachineId = (index: number) => `${getProcessAreaPrefix()}M${index + 1}`

const getPreviewSensorId = (sensor: any, sensorIndex: number) => {
  const paPrefix = getProcessAreaPrefix()
  const machId = resolveMachineId(sensor.machine, machinaries.value, paPrefix)
  let count = 0
  for (let i = 0; i <= sensorIndex; i++) {
    if (resolveMachineId(sensors.value[i]?.machine, machinaries.value, paPrefix) === machId) count++
  }
  return `${machId}S${count}`
}

const getPreviewActuatorId = (actuator: any, actuatorIndex: number) => {
  const paPrefix = getProcessAreaPrefix()
  const machId = resolveMachineId(actuator.machine, machinaries.value, paPrefix)
  let count = 0
  for (let i = 0; i <= actuatorIndex; i++) {
    if (resolveMachineId(actuators.value[i]?.machine, machinaries.value, paPrefix) === machId) count++
  }
  return `${machId}A${count}`
}

const getProcessAreaTitle = (areaConfig: any, fallbackIndex: number) => {
  const idMatch = String(areaConfig?.id || "").match(/^P(\d+)$/);
  const displayNumber = idMatch?.[1] || String(fallbackIndex + 1);
  return `Process Area ${displayNumber}: ${areaConfig?.name || ""}`;
};

const DRAFT_BACKUP_KEY = "vcpps.createSimulation.backup";
const AUTO_SAVE_INTERVAL_MS = 3 * 60 * 1000;

interface DraftBackup {
  savedAt: string;
  userID: string;
  draftId: string;
  currentStep: number;
  steps: string[];
  formData: SimulationFormData;
  skuTypes: SKU[];
  plcs: any[];
}

const hasUnsavedEdits = ref(false);
const isAutoSaving = ref(false);
/**
 * Guards every unattended write. If an existing draft failed to load, the page holds
 * an empty plant, and autosaving or backing that up would destroy the stored draft.
 */
const draftStateIsTrustworthy = ref(false);
const lastDraftSavedAt = ref<Date | null>(null);
const pendingBackup = ref<DraftBackup | null>(null);
const showRestorePrompt = ref(false);
let autoSaveTimer: ReturnType<typeof setInterval> | null = null;

const backupSavedAtLabel = computed(() =>
  pendingBackup.value ? new Date(pendingBackup.value.savedAt).toLocaleString() : "",
);

/**
 * Best-effort in-browser copy so a lapsed session can never cost the user their
 * entries. Large plants may exceed the storage quota, in which case the periodic
 * server autosave remains the safety net.
 */
const writeLocalBackup = () => {
  if (!draftStateIsTrustworthy.value) return;
  try {
    const backup: DraftBackup = {
      savedAt: new Date().toISOString(),
      userID: keycloak?.tokenParsed?.sub || "",
      draftId: draftId.value || "",
      currentStep: currentStep.value,
      steps: toRaw(steps.value),
      formData: toRaw(formData.value),
      skuTypes: toRaw(skuTypes.value),
      plcs: toRaw(plcs.value),
    };
    localStorage.setItem(DRAFT_BACKUP_KEY, JSON.stringify(backup));
  } catch (err) {
    console.warn("[draft] local backup could not be written", err);
  }
};

const clearLocalBackup = () => {
  try {
    localStorage.removeItem(DRAFT_BACKUP_KEY);
  } catch (err) {
    console.warn("[draft] local backup could not be cleared", err);
  }
};

const readLocalBackup = (): DraftBackup | null => {
  try {
    const raw = localStorage.getItem(DRAFT_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DraftBackup;
    return Array.isArray(parsed?.skuTypes) ? parsed : null;
  } catch (err) {
    console.warn("[draft] local backup could not be read", err);
    return null;
  }
};

const applyBackup = (backup: DraftBackup) => {
  formData.value = {...formData.value, ...backup.formData};
  skuTypes.value = Array.isArray(backup.skuTypes) ? backup.skuTypes : [];
  plcs.value = Array.isArray(backup.plcs) ? backup.plcs : [];
  currentStep.value = Number.isInteger(backup.currentStep) ? backup.currentStep : 0;

  rebuildStepsAndAreasFromSkuTypes();
  normalizeAllSkuTypeHierarchicalIds();
  currentStep.value = Math.min(currentStep.value, getSteps().length - 1);
};

/** Offer the backup only when it is genuinely ahead of what the server already has. */
const offerBackupRestore = (serverSavedAt?: string) => {
  const backup = readLocalBackup();
  if (!backup) return;
  // Never offer one person's work to another on a shared machine.
  if ((backup.userID || "") !== (keycloak?.tokenParsed?.sub || "")) return;
  if ((backup.draftId || "") !== (draftId.value || "")) return;

  const serverTime = serverSavedAt ? new Date(serverSavedAt).getTime() : 0;
  if (new Date(backup.savedAt).getTime() <= serverTime) {
    clearLocalBackup();
    return;
  }

  pendingBackup.value = backup;
  showRestorePrompt.value = true;
};

const acceptBackupRestore = () => {
  if (pendingBackup.value) applyBackup(pendingBackup.value);
  showRestorePrompt.value = false;
  pendingBackup.value = null;
  hasUnsavedEdits.value = true;
  $toast.success("Restored your unsaved work. Press Save Draft to store it.", {
    duration: 6000,
    dismissible: true
  });
};

const discardBackupRestore = () => {
  clearLocalBackup();
  showRestorePrompt.value = false;
  pendingBackup.value = null;
};

const loadDraftById = async () => {
  if (!draftId.value) {
    return;
  }

  const userID = keycloak?.tokenParsed?.sub;
  const companyID = localStorage.getItem("companyID");
  if (!userID || !companyID) {
    return;
  }

  try {
    const res = await axios.post("https://client.tiemac.com/api/getsimulationdraft", {
      draftId: draftId.value,
      userID,
      companyID
    });

    const draft: SimulationDraft = res?.data?.draft;
    if (!draft) {
      return;
    }

    if (draft.metadata?.formData) {
      formData.value = {...formData.value, ...draft.metadata.formData};
    }
    formData.value.processName = draft.simulationName || formData.value.processName;

    skuTypes.value = Array.isArray(draft.simulationData) ? draft.simulationData : [];
    plcs.value = Array.isArray(draft.plcs) ? draft.plcs : [];
    currentStep.value = Number.isInteger(draft.currentStep) ? draft.currentStep : 0;

    rebuildStepsAndAreasFromSkuTypes();
    normalizeAllSkuTypeHierarchicalIds();
    currentStep.value = Math.min(currentStep.value, getSteps().length - 1);

    lastDraftSavedAt.value = draft.metadata?.draftSavedAt ? new Date(draft.metadata.draftSavedAt) : null;
    draftStateIsTrustworthy.value = true;
    offerBackupRestore(draft.metadata?.draftSavedAt);
  } catch (err) {
    console.error("Error fetching draft:", err);
    $toast.error("Unable to load draft.", {
      duration: 5000,
      dismissible: true
    });
  }
};

onMounted(async () => {
  // Show the overlay only when we actually have to fetch an existing record.
  if (draftId.value || smid || industryTemplate || adminCopySession.value) initialLoading.value = true;
  hydratingPlant.value = true;
  try {
    await loadTirePlantPrefillAccess();
    if (adminCopySession.value) {
      applyIndustryStarterRecord({
        simulationName: adminCopySession.value.copyName,
        simulationDescription: adminCopySession.value.simulationDescription,
        multiplier: adminCopySession.value.multiplier,
        productionTime: adminCopySession.value.productionTime,
        target: adminCopySession.value.target,
        productionTarget: adminCopySession.value.productionTarget,
        simulationData: adminCopySession.value.simulationData,
        plcs: adminCopySession.value.plcs,
      });
      formData.value.simulationDescription = adminCopySession.value.simulationDescription || '';
      formData.value.processName = adminCopySession.value.copyName;
      $toast.info(`Editing copy ${adminCopySession.value.copyName} for the target user. Save writes it to their account.`, {
        duration: 6000,
        dismissible: true,
      });
    } else if (draftId.value) {
      await loadDraftById();
      return;
    }

    if (smid) {
      try {
        const res = await axios.post('https://client.tiemac.com/api/getsimulation', {
          smid,
          companyID: localStorage.getItem('companyID'),
        });

        if (res.data && res.data.length > 0 && Array.isArray(res.data[0].simulationData) && res.data[0].simulationData.length > 0) {
          formData.value.processName = res.data[0].simulationName;
          const storedMultiplier = parseFloat(res.data[0].multiplier);
          formData.value.multiplier = storedMultiplier > 0 && storedMultiplier < 1
            ? String(1 / storedMultiplier)
            : String(res.data[0].multiplier);
          formData.value.productionTime = parseInt(res.data[0].productionTime ?? "0");
          formData.value.target = parseInt(res.data[0].target ?? "0");
          formData.value.productionTarget = parseInt(res.data[0].productionTarget ?? "0");

          skuTypes.value = res.data[0].simulationData.map((item: any) => ({...item}));
          plcs.value = res.data[0].plcs || [];
          rebuildStepsAndAreasFromSkuTypes();
          loadedFromExisting.value = true;
        }
      } catch (err) {
        console.error('Error fetching simulation data:', err);
      }
    } else if (industryTemplate) {
      await loadIndustryStarterPrefill();
    }

    // Always pre-load existing sim names for duplicate guard (silent, no UI change)
    if (!draftId.value && !smid && !industryTemplate && !adminCopySession.value && useGatewayTestDefaults.value) {
      applyGatewayTestDefaults();
    }

    try {
      const companyID = localStorage.getItem('companyID');
      const res = await axios.post(
        'https://client.tiemac.com/api/getsimulationsbycompany',
        { companyID },
        { headers: { Authorization: `Bearer ${keycloak.token}` } },
      );
      const records = res.data || [];
      existingSimNames.value = records.map((s: any) => (s.simulationName || '').toLowerCase());
      // Pre-load list for when user opens the picker manually; do NOT auto-open
      if (!smid) {
        simPickerList.value = records;
      }
      if (industryTemplate && records.length > 0) {
        loadedFromExisting.value = true;
        $toast.info('Industry starters are not updated in place. Saving changes creates a new simulation. Trial plans allow 1 — upgrade to add another.', {
          duration: 7000,
          dismissible: true,
        });
      }
    } catch (e) {
      console.error('Failed to pre-load company simulations', e);
    }

    // Nothing had to be fetched into the plant, so what is on screen is the truth.
    draftStateIsTrustworthy.value = true;
  } finally {
    initialLoading.value = false;
    await nextTick();
    hydratingPlant.value = false;
    isDirty.value = false;
    showEditWarningBanner.value = false;
  }
});

const markDraftDirty = () => {
  hasUnsavedEdits.value = true;
};

const flushBackupBeforeSessionEnds = () => {
  if (hasUnsavedEdits.value) writeLocalBackup();
};

onMounted(() => {
  // Cheap edit detection: a deep watcher over a large plant is far too costly here.
  document.addEventListener("input", markDraftDirty, true);
  document.addEventListener("change", markDraftDirty, true);
  document.addEventListener("click", markDraftDirty, true);
  window.addEventListener(SESSION_ENDING_EVENT, flushBackupBeforeSessionEnds);
  window.addEventListener("beforeunload", flushBackupBeforeSessionEnds);

  autoSaveTimer = setInterval(() => { void autoSaveDraft(); }, AUTO_SAVE_INTERVAL_MS);

  if (!draftId.value && !smid && !adminCopySession.value) offerBackupRestore();
});

onBeforeUnmount(() => {
  document.removeEventListener("input", markDraftDirty, true);
  document.removeEventListener("change", markDraftDirty, true);
  document.removeEventListener("click", markDraftDirty, true);
  window.removeEventListener(SESSION_ENDING_EVENT, flushBackupBeforeSessionEnds);
  window.removeEventListener("beforeunload", flushBackupBeforeSessionEnds);

  if (autoSaveTimer) {
    clearInterval(autoSaveTimer);
    autoSaveTimer = null;
  }
});


/*if(smid){
  const res = await axios.post('https://client.tiemac.com/api/getsimulation', {
    smid,
    companyID: localStorage.getItem('companyID'),
  });

  if (Array.isArray(res.data.simulationData)) {
    skuTypes.splice(0, skuTypes.length, ...res.data.simulationData); // ✅ mutate the array reactively
  }
}*/
const totalMaximumSimulationVolume = computed(() => {
  return skuTypes.value.reduce(
      (sum, item) => sum + Number(item.maximumSimulationVolume || 0),
      0
  );
});

const addPLCButton = () => {

  if (steps.value.length > 3) {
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

  // Backwards compatibility: older simulations stored machine as name (or legacy ids).
  // Normalize IDs + machine references so dropdown selections don't appear blank.
  assignHierarchicalIdsToProductionArea(productionArea);
  sensors.value = [...(productionArea.sensors || [])];
  actuators.value = [...(productionArea.actuators || [])];
  machinaries.value = [...(productionArea.machinaries || [])];

  console.log(productionArea);
  isProcessAreaOpen.value = true;

  // Add your edit logic here
};

const editSKU = (index) => {
  index = index - 1;
  console.log("Editing SKU:", "Index:", index);

  console.log(skuTypes.value[index]);
  sku.id = skuTypes.value[index].id;
  sku.name = skuTypes.value[index].name;
  sku.volume = skuTypes.value[index].volume;
  sku.dailyVolume = skuTypes.value[index].dailyVolume;
  sku.time = skuTypes.value[index].time;
  sku.defaultPercentage = skuTypes.value[index].defaultPercentage;
  sku.maximumSimulationVolume = skuTypes.value[index].maximumSimulationVolume;
  sku.productionAreas = skuTypes.value[index].productionAreas ? [...skuTypes.value[index].productionAreas] : [];
  isSKUModalOpen.value = true;

  /*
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
    isProcessAreaOpen.value = true;*/

  // Add your edit logic here
};

const removeSKU = (stepIndex: number) => {
  const skuIndex = stepIndex - 1;
  if (skuIndex < 0 || skuIndex >= skuTypes.value.length) {
    return;
  }

  const removedSku = skuTypes.value[skuIndex];
  skuTypes.value.splice(skuIndex, 1);

  // Keep PLC links consistent after SKU removal.
  plcs.value = plcs.value.map((item) => ({
    ...item,
    skus: Array.isArray(item.skus) ? item.skus.filter((skuId) => skuId !== removedSku.id) : []
  }));

  const previousCurrentStep = currentStep.value;
  rebuildStepsAndAreasFromSkuTypes();

  // Keep user on the same logical SKU step after deletion.
  if (previousCurrentStep > stepIndex) {
    currentStep.value = previousCurrentStep - 1;
  } else {
    currentStep.value = previousCurrentStep;
  }
  currentStep.value = Math.min(currentStep.value, getSteps().length - 1);
};

const removeProcessArea = (areaIndex: number) => {
  const skuIndex = currentStep.value - 1;
  const currentSku = skuTypes.value[skuIndex];
  if (!currentSku || !Array.isArray(currentSku.productionAreas)) {
    return;
  }

  if (areaIndex < 0 || areaIndex >= currentSku.productionAreas.length) {
    return;
  }

  const removedArea = currentSku.productionAreas[areaIndex];
  currentSku.productionAreas.splice(areaIndex, 1);

  // Keep PLC links consistent after Process Area removal.
  plcs.value = plcs.value.map((item) => ({
    ...item,
    productionAreas: Array.isArray(item.productionAreas)
        ? item.productionAreas.filter((areaId) => areaId !== removedArea.id)
        : []
  }));

  rebuildStepsAndAreasFromSkuTypes();
};

type DeleteConfirmState =
    | { kind: 'sku'; stepIndex: number }
    | { kind: 'process'; areaIndex: number };

const deleteConfirm = ref<DeleteConfirmState | null>(null);

const openRemoveSkuConfirm = (stepIndex: number) => {
  deleteConfirm.value = {kind: 'sku', stepIndex};
};

const openRemoveProcessAreaConfirm = (areaIndex: number) => {
  deleteConfirm.value = {kind: 'process', areaIndex};
};

const closeDeleteConfirm = () => {
  deleteConfirm.value = null;
};

const applyDeleteConfirm = () => {
  const state = deleteConfirm.value;
  if (!state) {
    return;
  }
  if (state.kind === 'sku') {
    removeSKU(state.stepIndex);
  } else {
    removeProcessArea(state.areaIndex);
  }
  closeDeleteConfirm();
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
let totalProcessAreas = ref(0);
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

  skuTypes.value.forEach((item) => {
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

  skuTypes.value.forEach((item) => {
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

  skuTypes.value.forEach((item) => {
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

  console.log("SENSOR");
  console.log(sensorMap);


  // Convert object to array format
  return Object.entries(sensorMap).map(([id, data]) => ({id, data}));


};

const processMachinary = () => {


  const sensorMap = {};

  skuTypes.value.forEach((item) => {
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
      productionArea.id = getNextNumericId("P", skuTypes.value[currentStep.value - 1].productionAreas);
  } else {
    edit = true
  }
  console.log("SENSORS");

  // productionArea.name = "P" + (processCounter + 1)+":"+productionArea.name;

  const normalActuatorsArray = [...actuators.value];
  const normalSensorsArray = [...sensors.value];
  const normalMachinaryArray = [...machinaries.value];
  console.log(normalSensorsArray);

  // Assign hierarchical ids: P1 → P1M1 → P1M1S1 / P1M1A1 (always, including edit/resave)
  productionArea.machinaries = normalMachinaryArray;
  productionArea.sensors = normalSensorsArray;
  productionArea.actuators = normalActuatorsArray;
  assignHierarchicalIdsToProductionArea(productionArea);

  for (var i = 0; i < productionArea.sensors.length; i++) {
    productionArea.sensors[i].default.push({
      skuID: skuTypes.value[currentStep.value - 1].id,
      start: productionArea.sensors[i].minRange,
      end: productionArea.sensors[i].maxRange,
      randomness: productionArea.sensors[i].randomness,
      errorRate: productionArea.sensors[i].errorRate,
      location: productionArea.sensors[i].location,
      mode: productionArea.sensors[i].mode,
      multiqty: productionArea.sensors[i].multiqty,
    });
  }

  for (var i = 0; i < productionArea.actuators.length; i++) {
    productionArea.actuators[i].default.push({
      skuID: skuTypes.value[currentStep.value - 1].id,
      start: productionArea.actuators[i].start,
      end: productionArea.actuators[i].end,
      triggers: productionArea.actuators[i].triggers
    });
  }

  console.log("PRODUCTION AREA FINAL");
  console.log(productionArea);
  console.log(skuTypes.value);
  console.log(currentStep.value);

  if (edit) {
    const index = skuTypes.value[currentStep.value - 1].productionAreas.findIndex(item => item.id == productionArea.id);

    if (index > -1) {
      skuTypes.value[currentStep.value - 1].productionAreas[index] = {...productionArea};
    }

  } else {
    skuTypes.value[currentStep.value - 1].productionAreas.push({...productionArea});
  }

  // Snapshot before reactive reset — used below to sync global `processAreas` for PLC UI.
  const areaForGlobalList = {...productionArea};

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

  console.log(JSON.stringify(skuTypes.value));

  if (edit) {


    const index = processAreas.findIndex(item => item.id == areaForGlobalList.id);
    if (index > -1) {
      processAreas[index] = {...areaForGlobalList};
    }


  } else {


    for (let i = 0; i < skuTypes.value.length; i++) {
      for (let j = 0; j < skuTypes.value[i].productionAreas.length; j++) {

        const exists = processAreas.some(item => item.id == skuTypes.value[i].productionAreas[j].id);

        if (!exists) {
          processAreas.push(skuTypes.value[i].productionAreas[j]);
        }
      }
    }

    totalProcessAreas.value += 1;

  }

  console.log("Total Process Areas: " + totalProcessAreas.value);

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
  if (index < 0 || index >= machinaries.value.length) {
    return;
  }

  const removedMachineName = machinaries.value[index]?.name;
  machinaries.value.splice(index, 1);

  if (removedMachineName) {
    sensors.value = sensors.value.map((sensor: any) => ({
      ...sensor,
      machine: sensor.machine === removedMachineName ? "" : sensor.machine
    }));
    actuators.value = actuators.value.map((actuator: any) => ({
      ...actuator,
      machine: actuator.machine === removedMachineName ? "" : actuator.machine
    }));
  }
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


const isProcessAreaOpen = ref(false);
const isPLCOpen = ref(false);
let isSKUModalOpen = ref(false);
let isMachineOpen = ref(false);

// Simulation picker popout
const showSimPicker = ref(false);
const simPickerList = ref<any[]>([]);
const simPickerSort = ref<'date' | 'name'>('date');
const simPickerSearch = ref('');
const simPickerLoading = ref(false);

// Loaded-from-existing state — for edit warnings
const loadedFromExisting = ref(false);
const hydratingPlant = ref(false);
const isDirty = ref(false);
const showEditWarningBanner = ref(false);
const showEditConfirmDialog = ref(false);
let pendingChangeCallback: (() => void) | null = null;
const STARTER_EDIT_UPGRADE_MESSAGE =
  'Your Tier 1 starter is protected. The provisioned use case counts against the 1 simulation allowed. Upgrade to copy and create additional simulations.';
const showUpgradeModal = ref(false);
const upgradeMessage = ref(STARTER_EDIT_UPGRADE_MESSAGE);
const upgradeReason = ref('');
const upgradeRequestedPlanId = ref('');
const currentPlanCode = ref(localStorage.getItem('user_role') || '');
const upgradeSubmitting = ref(false);
const upgradeSubmitted = ref(false);
const upgradeError = ref('');

// Duplicate name guard
const existingSimNames = ref<string[]>([]);

const steps = ref(["Configure Simulation", 'PLCs', 'Review & Create']);

// Form Data with Validation
const formData = ref<SimulationFormData>({
  processName: "",
  simulationDescription: "",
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

// Watches must be declared AFTER all refs they depend on to avoid TDZ errors
watch(formData, () => { markDirty(); }, { deep: true });
watch(skuTypes, () => { markDirty(); }, { deep: true });
watch(plcs, () => { markDirty(); }, { deep: true });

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


function closeSKU() {
  isSKUModalOpen.value = false;
  clearSKU();
}

function closeProcessArea() {
  isProcessAreaOpen.value = false
  clearProcessArea();
}

function createSKU() {

  let validation = true;
  let total = 0;
  for (let i = 0; i < skuTypes.value.length; i++) {

    if (sku.id != skuTypes.value[i].id) {
      console.log(skuTypes.value[i].volume);
      total += skuTypes.value[i].volume;
    }
  }
  total += sku.volume;

  console.log("Total SKU Volume: " + total);
  console.log("Total SKU Volume: " + formData.value.productionTarget);

  if (total > formData.value.productionTarget) {
    validation = false;
    $toast.error("Total SKU volume exceeds production target.", {
      duration: 5000,
      dismissible: true,
    });
    return;
  }

  if (validation) {

    let edit = false;
    if (sku.id == "") {
      sku.id = getNextNumericId("SKU", skuTypes.value);
    } else {
      edit = true
    }


    sku.dailyVolume = sku.volume / formData.value.productionTime;

    sku.defaultPercentage = (sku.volume / formData.value.productionTime) * 100 / sku.volume
    if (edit) {

      const index = skuTypes.value.findIndex(item => item.id == sku.id);

      steps.value[index + 1] = sku.id + ":" + sku.name;

      if (index !== -1) {
        // Update existing item
        skuTypes.value[index] = {...sku};
      } else {
        // Add new item
        skuTypes.value.push({...sku});
      }


    } else {
      steps.value.splice(steps.value.length - 2, 0, sku.id + ":" + sku.name);
      if (steps.value.length > 4) {
        // console.log(steps);
        // console.log(skuTypes);

        // Always clone process areas from the first SKU (SKU1), not from the previous step's SKU.
        const firstSku = skuTypes.value[0];
        const normalArray = [...(firstSku?.productionAreas || [])];

        console.log(normalArray)


        var prodArea = [];

        console.log("NORMAL ARRAY");
        console.log(normalArray);


        for (var i = 0; i < normalArray.length; i++) {

          var productionArray: any = {
            // Keep same P* ids as the source SKU (e.g. P1, P3, P4) — do not renumber by index.
            id: normalArray[i].id || ("P" + (i + 1)),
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

          totalProcessAreas.value += 1;
        }


        console.log(prodArea);
        sku.productionAreas = prodArea;
      }
      skuTypes.value.push({...sku});
    }


    // sku.name = sku.id + ":" + sku.name;


    // console.log(steps);
    console.log(skuTypes.value);
    isSKUModalOpen.value = false;
    clearSKU();
  }
}

function createPLC() {

  plc.id = getNextNumericId("PLC", plcs.value);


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

const buildDraftPayload = (userID: string, companyID: string): SaveDraftRequest => {
  normalizeAllSkuTypeHierarchicalIds();
  return {
    draftId: draftId.value || undefined,
    userID,
    companyID,
    draftName: formData.value.processName || "Untitled Draft",
    draftSchemaVersion,
    currentStep: currentStep.value,
    steps: [...steps.value],
    formData: {...formData.value},
    skuTypes: [...skuTypes.value],
    plcs: [...plcs.value]
  };
};

/**
 * Shared save path for the Save Draft button and the background autosave.
 * Never navigates away on failure — the entries stay on screen so nothing is lost.
 */
const submitDraft = async (options: { silent: boolean }): Promise<boolean> => {
  if (adminCopySession.value) {
    if (!options.silent) {
      $toast.info('Drafts stay off while you edit a scaffolding copy.', { duration: 4000, dismissible: true });
    }
    return false;
  }
  const userID = keycloak?.tokenParsed?.sub;
  const companyID = localStorage.getItem("companyID");

  if (!userID || !companyID) {
    if (!options.silent) {
      $toast.error("Missing user context. Please re-login and try again.", {
        duration: 5000,
        dismissible: true
      });
    }
    return false;
  }

  if (!options.silent) isDraftSaving.value = true;
  try {
    try {
      await keycloak.updateToken(60);
    } catch (tokenErr) {
      console.warn("[saveDraft] token refresh failed — staying on this page so work is not lost", tokenErr);
      writeLocalBackup();
      if (!options.silent) {
        $toast.error("Your session has ended. Sign in again — this page and your entries are kept and will be restored.", {
          duration: 10000,
          dismissible: true
        });
      }
      return false;
    }

    const res = await axios.post(
      "https://client.tiemac.com/api/savesimulationdraft",
      buildDraftPayload(userID, companyID),
      {
        timeout: 180000,
        headers: { Authorization: `Bearer ${keycloak.token}` },
      },
    );
    const savedDraftId = res?.data?.draft?._id;

    if (savedDraftId && savedDraftId !== draftId.value) {
      draftId.value = savedDraftId;
      // Keep in-memory plant data — do not remount via router.replace (that
      // reloads the draft from the server and can wipe unsaved work).
      const next = new URL(window.location.href);
      next.searchParams.set("draftId", savedDraftId);
      window.history.replaceState({}, "", `${next.pathname}${next.search}`);
    }

    hasUnsavedEdits.value = false;
    lastDraftSavedAt.value = new Date();
    clearLocalBackup();

    if (!options.silent) {
      $toast.success("Draft saved successfully.", {
        duration: 3000,
        dismissible: true
      });
    }
    return true;
  } catch (error: any) {
    console.error("Draft save error:", error);
    writeLocalBackup();

    if (options.silent) return false;

    const status = error?.response?.status;
    const serverMsg = error?.response?.data?.message || "";
    let message = "Unable to save draft.";
    if (status === 401) {
      message = "Your session has ended. Sign in again — this page and your entries are kept and will be restored.";
    } else if (status === 413 || /too large|BSON|16MB|16 MB/i.test(serverMsg)) {
      message = "Draft is too large to save in one document. Try again — large plants are now stored in chunks.";
    } else if (status === 504 || error?.code === "ECONNABORTED") {
      message = "Save timed out. Wait a moment and try Save Draft again — your work is still on this page.";
    } else if (serverMsg) {
      message = `Unable to save draft: ${serverMsg}`;
    }
    $toast.error(message, {
      duration: 8000,
      dismissible: true
    });
    return false;
  } finally {
    if (!options.silent) isDraftSaving.value = false;
  }
};

const saveDraft = () => submitDraft({ silent: false });

/**
 * A long editing session makes no server calls, which is what let the Keycloak
 * session lapse and sent users back to the login page. Saving periodically both
 * keeps the draft current and keeps the session alive.
 */
const autoSaveDraft = async () => {
  if (adminCopySession.value) return;
  if (!draftStateIsTrustworthy.value) return;
  if (isDraftSaving.value || isAutoSaving.value || !hasUnsavedEdits.value) return;
  const worthSaving = !!draftId.value
    || (!!formData.value.processName && skuTypes.value.length > 0);
  if (!worthSaving) return;

  isAutoSaving.value = true;
  try {
    await submitDraft({ silent: true });
  } finally {
    isAutoSaving.value = false;
  }
};

const sanitizeString = (str: string) => {
  if (str) {
    return str.replace(/[^a-zA-Z0-9]/g, "");
  } else {
    return "";
  }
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
    data.push(createProcessAreaSKUCollection(mac.id, mac.data[i].name));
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
        "idShort": "currentValue",
        "description": [
          {
            "language": "en",
            "text": "Current value"
          }
        ],
        "value": 0,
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
        "idShort": "currentValue",
        "description": [
          {
            "language": "en",
            "text": "Current value"
          }
        ],
        "value": 0,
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

function createProcessAreaSKUCollection(idShort: string, name: string) {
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

  console.log("TIMELIMIT : " + formData.value);
  // check if the sum of the percentages is equal to 100
  var totalPercentageSKU = 0;

  for (var i = 0; i < skuTypes.value.length; i++) {
    totalPercentageSKU += skuTypes.value[i].defaultPercentage;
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

  for (var i = 0; i < skuTypes.value.length; i++) {

    console.log(skuTypes.value[i].defaultPercentage);
    skuTimes["SKU" + (i + 1)] = (skuTypes.value[i].defaultPercentage / 100) * timeLimit

  }

  console.log("SKUTIMES");
  console.log(skuTimes);

  // Calculate number of tires that can be produced for each SKU
  const tiresProduced = {
    /*    sku1: Math.floor(skuTimes.sku1 / timePerTire.sku1),
        sku2: Math.floor(skuTimes.sku2 / timePerTire.sku2),
        sku3: Math.floor(skuTimes.sku3 / timePerTire.sku3),
        sku4: Math.floor(skuTimes.sku4 / timePerTire.sku4),
        sku5: Math.floor(skuTimes.sku5 / timePerTire.sku5),*/
  };


  for (var i = 0; i < skuTypes.value.length; i++) {
    tiresProduced["SKU" + (i + 1)] = Math.floor(skuTimes["SKU" + (i + 1)] / skuTypes.value[i].time);

  }

  console.log(tiresProduced);

  targets.value = tiresProduced;

  ///Object.values(targets,va).reduce((acc, value) => acc + value, 0)
  console.log("TIRE PRODUCCED");
  console.log(tiresProduced);
  return tiresProduced;
}

let aasPackage: any;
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

  // On final submit step — check for duplicate name and edit warning
  if (currentStep.value === getSteps().length - 1 && !_bypassGuards.value) {
    if (!adminCopySession.value && !loadedFromExisting.value && isNameDuplicate()) {
      $toast.error(`A simulation named "${formData.value.processName}" already exists. Please use a different name.`, {
        duration: 6000,
        dismissible: true,
      });
      return;
    }
    if (!adminCopySession.value && loadedFromExisting.value && isDirty.value) {
      if (await blockIfTrialCreateUpgrade()) return;
      showEditConfirmDialog.value = true;
      pendingChangeCallback = () => submitSimulation();
      return;
    }
  }
  _bypassGuards.value = false;

  if (currentStep.value < getSteps().length - 1) {
    currentStep.value++;

    if (currentStep.value == getSteps().length - 1) {
      //formData.value.percentages = [skuTypes[0].defaultPercentage, skuTypes[1].defaultPercentage, skuTypes[2].defaultPercentage, skuTypes[3].defaultPercentage, skuTypes[4].defaultPercentage]
      calculateTarget(formData.value.productionTime * 24 * 60);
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

  /**
   * Final Vue 3 component to transform your skuType array into a BaSyx-style JSON payload.
   * - Maintains the same structure/dialects we aligned on (SubmodelElementCollection, Property, ReferenceElement).
   * - Ensures process/machine are ReferenceElements (P1/M1 by default).
   * - Keeps your IDs stable: sensors=S1, actuators=A1, machinary=M1, process=P1.
   */

  /* ======= Constants: stable IDs across your ecosystem ======= */

  const adminCopy = adminCopySession.value;
  if (adminCopy) formData.value.processName = adminCopy.copyName;
  const _companyId = adminCopy?.targetCompanyId || localStorage.getItem("companyID") || 'unknown'
  const _simName = sanitizeString(adminCopy?.copyName || formData.value.processName) || 'default'
  const _userId = adminCopy?.targetUserId || keycloak?.tokenParsed?.sub || 'unknown'

  const IDS = {
    SM: {
      PROCESS_AREAS: 'https://tiemaccorporation.com/ids/Submodel/PA_' + _companyId + '_' + _simName,
      SENSORS: 'https://tiemaccorporation.com/ids/Submodel/Sensors_' + _companyId + '_' + _simName,
      ACTUATORS: 'https://tiemaccorporation.com/ids/Submodel/Actuators_' + _companyId + '_' + _simName,
      MACHINARY: 'https://tiemaccorporation.com/ids/Submodel/Machinery_' + _companyId + '_' + _simName,
      SIM_CONFIG: 'https://tiemaccorporation.com/ids/Submodel/SimConfig_' + _companyId + '_' + _simName,
      PLC: 'https://tiemaccorporation.com/ids/Submodel/PLC_' + _companyId + '_' + _simName,
      COMPANY_PROFILE: 'https://tiemaccorporation.com/ids/Submodel/CompanyProfile_' + _companyId,
      USERS: 'https://tiemaccorporation.com/ids/Submodel/Users_' + _userId,
      PLANT_HIERARCHY: 'https://tiemaccorporation.com/ids/Submodel/PlantHierarchy_' + _companyId,
      NAMEPLATE: 'https://tiemaccorporation.com/ids/Submodel/Nameplate_' + _companyId + '_' + _simName,
      TECHNICAL_DATA: 'https://tiemaccorporation.com/ids/Submodel/TechnicalData_' + _companyId + '_' + _simName,
      CONTACT_INFO: 'https://tiemaccorporation.com/ids/Submodel/ContactInformation_' + _companyId + '_' + _simName,
      HANDOVER_DOCS: 'https://tiemaccorporation.com/ids/Submodel/HandoverDocumentation_' + _companyId + '_' + _simName,
      HANDOVER_DOCS_PA: 'https://tiemaccorporation.com/ids/Submodel/HandoverDocumentationPA_' + _companyId + '_' + _simName,
      MAINTENANCE: 'https://tiemaccorporation.com/ids/Submodel/Maintenance_' + _companyId + '_' + _simName,
      bomForSku: (skuId: string) => 'https://tiemaccorporation.com/ids/Submodel/BOM_' + skuId + '_' + _companyId + '_' + _simName,
      SKUS: 'https://tiemaccorporation.com/ids/Submodel/SKUs_' + _companyId + '_' + _simName,
      VCPPS_PA: 'https://tiemaccorporation.com/ids/Submodel/vCPPS_PA_' + _companyId + '_' + _simName,
      VCPPS_M: 'https://tiemaccorporation.com/ids/Submodel/vCPPS_M_' + _companyId + '_' + _simName,
      // Per-process-area submodel id (Variant A). The gateway splits the global
      // Sensors/Actuators/Machinary/ProcessAreas payloads into one submodel per PA
      // using this exact scheme, so references written here resolve in BaSyx.
      processAreaSm: (paId: string) => 'https://tiemaccorporation.com/ids/Submodel/PA_' + _companyId + '_' + _simName + '/' + String(paId || '').toUpperCase()
    },
    AAS: {
      SIMULATION: 'https://tiemaccorporation.com/ids/SimulationAAS/' + _companyId + '_' + _simName,
      PROCESS_AAS: 'https://tiemaccorporation.com/ids/ProcessAreaAAS/' + _companyId + '_' + _simName,
      MACHINARY_AAS: 'https://tiemaccorporation.com/ids/MachineryAAS/' + _companyId + '_' + _simName,
      COMPANY_AAS: 'https://tiemaccorporation.com/ids/CompanyAAS/' + _companyId,
      USERS_AAS: 'https://tiemaccorporation.com/ids/UsersAAS/' + _userId
    },
    ASSET: {
      SIM_PROCESS: 'https://tiemaccorporation.com/ids/Asset/SimulationProcess/' + _companyId + '_' + _simName,
      PROCESS_AREA: 'https://tiemaccorporation.com/ids/Asset/ProcessArea/' + _companyId + '_' + _simName,
      MACHINARY: 'https://tiemaccorporation.com/ids/Asset/Machinery/' + _companyId + '_' + _simName,
      COMPANY: 'https://tiemaccorporation.com/ids/Asset/Company/' + _companyId,
      USERS: 'https://tiemaccorporation.com/ids/Asset/Users/' + _userId
    },
    CD: {
      PERCENTAGE: 'https://tiemaccorporation.com/ids/ConceptDescription/Percentage_' + _companyId + '_' + _simName,
      TEXT_VALUE: 'https://tiemaccorporation.com/ids/ConceptDescription/TextValue_' + _companyId + '_' + _simName
    }
  }


  let userID = "";
  let fullName = "";

  if (adminCopy?.targetUserId) {
    userID = adminCopy.targetUserId;
    fullName = adminCopy.targetUserName || '';
  } else if (keycloak?.tokenParsed?.sub) {
    userID = keycloak.tokenParsed.sub;
  }
  if (!adminCopy && keycloak?.tokenParsed?.name) {
    fullName = keycloak.tokenParsed?.name;
  }


  const DEFAULT_PROCESS_IDSHORT = 'P1'     // maps "p1" -> "P1"
  const DEFAULT_SENSOR_IDSHORT = 'S1'
  const DEFAULT_ACTUATOR_IDSHORT = 'A1'
  const DEFAULT_MACHINE_IDSHORT = 'M1'

  /* ======= UI state ======= */
  const inputText = ref('')
  const outputJson = ref(null)
  const error = ref('')

  const prettyOutput = computed(() =>
      outputJson.value ? JSON.stringify(outputJson.value, null, 2) : ''
  )

  /* ======= Utilities ======= */
  function safeParse(json) {
    try {
      const data = JSON.parse(json)
      if (!Array.isArray(data)) throw new Error('Root should be an array of SKUs')
      return {data}
    } catch (e) {
      return {error: e.message}
    }
  }

  function asNumberIfNumeric(v) {
    if (v === null || v === undefined) return v
    if (typeof v === 'number') return v
    if (typeof v === 'string') {
      const t = v.trim()
      if (t === '') return 0          // <— NEW: empty string -> 0
      const n = Number(t)
      if (!isNaN(n)) return n
    }
    return v
  }


  function modelRef(keys) {
    return {type: 'ModelReference', keys}
  }

  function key(type, value) {
    return {type, value}
  }

  function refToProcessAreaP1() {
    return modelRef([
      key('Submodel', IDS.SM.PROCESS_AREAS),
      key('SubmodelElementCollection', DEFAULT_PROCESS_IDSHORT)
    ])
  }

  function refToMachineByIdShort(idShort) {
    const target = idShort && typeof idShort === 'string' ? idShort : DEFAULT_MACHINE_IDSHORT
    return modelRef([
      key('Submodel', IDS.SM.MACHINARY),
      key('SubmodelElementCollection', target)
    ])
  }

  function property(idShort, value, valueType, description) {
    const o = {idShort, value, valueType, modelType: 'Property'}
    if (description) o.description = [{language: 'en', text: description}]
    return o
  }

  function refElement(idShort, ref, description) {
    const o = {idShort, modelType: 'ReferenceElement', value: ref}
    if (description) o.description = [{language: 'en', text: description}]
    return o
  }

  function smc(idShort, value, description) {
    const obj = {idShort, modelType: 'SubmodelElementCollection', value}
    if (description) obj.description = [{language: 'en', text: description}]
    return obj
  }

  /* ======= Builders ======= */
  function buildSensorsSubmodel(skus) {
    // build machine name -> id map from all PAs
    const machineNameToId = {}
    for (const sku of skus) {
      for (const pa of (sku.productionAreas || [])) {
        for (const m of (pa.machinaries || [])) {
          if (m.name && m.id) machineNameToId[m.name] = m.id
        }
      }
    }

    // Nested map: paId → machId → sensorId → skuCollections[]
    const nested: Map<string, Map<string, Map<string, any[]>>> = new Map()

    for (const sku of skus) {
      for (const pa of (sku.productionAreas || [])) {
        const paIdShort = (pa.id || DEFAULT_PROCESS_IDSHORT).toUpperCase()
        for (const s of (pa.sensors || [])) {
          const sensorId = s.id || DEFAULT_SENSOR_IDSHORT
          const name = s.name || 'Sensor'
          const from = s.minRange ?? s.default?.[0]?.start ?? '0'
          const to = s.maxRange ?? s.default?.[0]?.end ?? '0'
          const randomness = s.randomness ?? s.default?.[0]?.randomness ?? '0'
          const errorRate = s.errorRate ?? s.default?.[0]?.errorRate ?? '0'
          const location = s.location ?? s.default?.[0]?.location ?? ''
          const mode = s.mode ?? s.default?.[0]?.mode ?? ''
          const qty = s.multiqty ?? s.default?.[0]?.multiqty ?? 0

          // resolve machine id (full hierarchical P1M1)
          const machineId = resolveMachineId(s.machine, pa.machinaries || [], paIdShort)

          const skuCollection = smc(sku.id, [
            property('from', String(from), 'xs:double', 'Minimum value'),
            property('currentValue', 0, 'xs:double', 'Current value'),
            property('to', String(to), 'xs:double', 'Maximum value'),
            property('randomness', String(randomness), 'xs:double', 'Randomness %'),
            property('errorRate', String(errorRate), 'xs:double', 'Downtime %'),
            property('sensorLocation', location, 'xs:string', 'Location of the Sensor'),
            property('sensorMode', mode, 'xs:string', 'Mode'),
            property('sensorQuantity', asNumberIfNumeric(qty), 'xs:double', 'Quantity'),
            refElement('process', modelRef([
              key('Submodel', IDS.SM.processAreaSm(paIdShort)),
            ]), 'Process reference'),
            property('unit', s.unit ?? '', 'xs:string', 'Unit'),
            refElement('machine', modelRef([
              key('Submodel', IDS.SM.processAreaSm(paIdShort)),
              key('SubmodelElementCollection', 'Machinary'),
              key('SubmodelElementCollection', toLocalMachineId(machineId, paIdShort)),
            ]), 'Machine reference'),
            property('name', name, 'xs:string', 'Sensor Name')
          ], `Sensor configuration for ${sku.id}`)

          if (!nested.has(paIdShort)) nested.set(paIdShort, new Map())
          const machMap = nested.get(paIdShort)!
          if (!machMap.has(machineId)) machMap.set(machineId, new Map())
          const sensorMap = machMap.get(machineId)!
          if (!sensorMap.has(sensorId)) sensorMap.set(sensorId, [])
          sensorMap.get(sensorId)!.push(skuCollection)
        }
      }
    }

    // Emit: P1 → M1 → S1 → [SKU1, SKU2, ...]
    // IDs stored as hierarchical (P1M1, P1M1S1); extract local parts for BaSyx SMC idShorts
    const paCollections = []
    for (const [paId, machMap] of nested.entries()) {
      const machSMCs = []
      for (const [machId, sensorMap] of machMap.entries()) {
        const localMachId = toLocalMachineId(machId, paId)
        const sensorSMCs = []
        for (const [sensorId, skuCollections] of sensorMap.entries()) {
          const localSensorId = toLocalSensorId(sensorId, machId, paId)
          sensorSMCs.push(smc(localSensorId, skuCollections))
        }
        machSMCs.push(smc(localMachId, sensorSMCs))
      }
      paCollections.push(smc(paId, machSMCs))
    }

    return {
      idShort: 'Sensors',
      description: [{language: 'en', text: 'Submodel containing sensor mock configurations'}],
      id: IDS.SM.SENSORS,
      kind: 'Instance',
      semanticId: modelRef([key('Submodel', 'https://tiemaccorporation.com/sensor-config')]),
      submodelElements: paCollections,
      modelType: 'Submodel'
    }
  }


  function buildActuatorsSubmodel(skus) {
    const machineNameToId = {}
    for (const sku of skus) {
      for (const pa of (sku.productionAreas || [])) {
        for (const m of (pa.machinaries || [])) {
          if (m.name && m.id) machineNameToId[m.name] = m.id
        }
      }
    }

    // Nested map: paId → machId → actuatorId → skuCollections[]
    const nested: Map<string, Map<string, Map<string, any[]>>> = new Map()

    for (const sku of skus) {
      for (const pa of (sku.productionAreas || [])) {
        const paIdShort = (pa.id || DEFAULT_PROCESS_IDSHORT).toUpperCase()
        for (const a of (pa.actuators || [])) {
          const actId = a.id || DEFAULT_ACTUATOR_IDSHORT
          const name = a.name || 'Actuator'
          const from = a.start ?? a.default?.[0]?.start ?? '0'
          const to = a.end ?? a.default?.[0]?.end ?? '0'
          const triggerType = Array.isArray(a.triggers) ? a.triggers.join(',') : (a.triggerType || '')
          const unit = a.unit ?? ''

          const machineId = resolveMachineId(a.machine, pa.machinaries || [], paIdShort)

          const skuCollection = smc(sku.id, [
            property('from', String(from), 'xs:double', 'Minimum value'),
            property('currentValue', 0, 'xs:double', 'Current value'),
            property('to', String(to), 'xs:double', 'Maximum value'),
            property('triggerType', triggerType, 'xs:string', 'Trigger Type(s)'),
            refElement('process', modelRef([
              key('Submodel', IDS.SM.processAreaSm(paIdShort)),
            ]), 'Process reference'),
            property('unit', unit, 'xs:string', 'Unit'),
            property('name', name, 'xs:string', 'Actuator Name'),
            refElement('machine', modelRef([
              key('Submodel', IDS.SM.processAreaSm(paIdShort)),
              key('SubmodelElementCollection', 'Machinary'),
              key('SubmodelElementCollection', toLocalMachineId(machineId, paIdShort)),
            ]), 'Machine reference')
          ], `Actuator configuration for ${sku.id}`)

          if (!nested.has(paIdShort)) nested.set(paIdShort, new Map())
          const machMap = nested.get(paIdShort)!
          if (!machMap.has(machineId)) machMap.set(machineId, new Map())
          const actMap = machMap.get(machineId)!
          if (!actMap.has(actId)) actMap.set(actId, [])
          actMap.get(actId)!.push(skuCollection)
        }
      }
    }

    // Emit: P1 → M1 → A1 → [SKU1, SKU2, ...]
    // IDs stored as hierarchical (P1M1, P1M1A1); extract local parts for BaSyx SMC idShorts
    const paCollections = []
    for (const [paId, machMap] of nested.entries()) {
      const machSMCs = []
      for (const [machId, actMap] of machMap.entries()) {
        const localMachId = toLocalMachineId(machId, paId)
        const actSMCs = []
        for (const [actId, skuCollections] of actMap.entries()) {
          const localActId = toLocalActuatorId(actId, machId, paId)
          actSMCs.push(smc(localActId, skuCollections))
        }
        machSMCs.push(smc(localMachId, actSMCs))
      }
      paCollections.push(smc(paId, machSMCs))
    }

    return {
      idShort: 'Actuators',
      description: [{language: 'en', text: 'Submodel containing actuator mock configurations'}],
      id: IDS.SM.ACTUATORS,
      kind: 'Instance',
      semanticId: modelRef([key('Submodel', 'https://tiemaccorporation.com/actuator-config')]),
      submodelElements: paCollections,
      modelType: 'Submodel'
    }
  }


  function buildMachinarySubmodel(skus) {
    // Nested map: paId → machId → skuCollections[]
    const nested: Map<string, Map<string, any[]>> = new Map()

    for (const sku of skus) {
      for (const pa of (sku.productionAreas || [])) {
        const paIdShort = (pa.id || DEFAULT_PROCESS_IDSHORT).toUpperCase()
        for (const m of (pa.machinaries || [])) {
          const machId = m.id || DEFAULT_MACHINE_IDSHORT
          const name = m.name || `${machId}:${machId}`
          const capacity = asNumberIfNumeric(m.capacity ?? 0)

          const skuCollection = smc(sku.id, [
            property('capacity', capacity, 'xs:double', 'Capacity value'),
            refElement('process', modelRef([
              key('Submodel', IDS.SM.processAreaSm(paIdShort)),
            ]), 'Process reference'),
            property('name', name, 'xs:string', 'Machine Name')
          ], `Machinary configuration for ${sku.id}`)

          if (!nested.has(paIdShort)) nested.set(paIdShort, new Map())
          const machMap = nested.get(paIdShort)!
          if (!machMap.has(machId)) machMap.set(machId, [])
          machMap.get(machId)!.push(skuCollection)
        }
      }
    }

    // Emit: P1 → M1 → [SKU1, SKU2, ...]
    // IDs stored as hierarchical (P1M1); extract local part for BaSyx SMC idShort
    const paCollections = []
    for (const [paId, machMap] of nested.entries()) {
      const machSMCs = []
      for (const [machId, skuCollections] of machMap.entries()) {
        const localMachId = toLocalMachineId(machId, paId)
        machSMCs.push(smc(localMachId, skuCollections))
      }
      paCollections.push(smc(paId, machSMCs))
    }

    return {
      idShort: 'Machinary',
      description: [{language: 'en', text: 'Submodel containing machinary mock configurations'}],
      id: IDS.SM.MACHINARY,
      kind: 'Instance',
      semanticId: modelRef([key('Submodel', 'https://tiemaccorporation.com/machinary-config')]),
      submodelElements: paCollections,
      modelType: 'Submodel'
    }
  }


  function buildProcessAreasSubmodel(skus) {
    // build machine name → id lookup
    const machineNameToId = {}
    for (const sku of skus) {
      for (const pa of (sku.productionAreas || [])) {
        for (const m of (pa.machinaries || [])) {
          if (m.name && m.id) machineNameToId[m.name] = m.id
        }
      }
    }

    // Gather all PA ids & names seen across SKUs
    const processAreas = new Map() // idShort -> { name, refs: [] }

    // Build a ref that navigates the full nested path in the target submodel.
    // For sensors/actuators: Submodel → PA → Machine → Asset → SKU
    // For machines:          Submodel → PA → Machine → SKU
    // IDs are stored hierarchically (P1M1, P1M1S1); extract local parts for BaSyx navigation keys.
    // Variant A: every asset for this PA lives inside the per-PA submodel
    // ProcessArea_<PA> under category collections (Sensors/Actuators/Machinary).
    // Keys: Submodel(ProcessArea_<PA>) -> SMC(category) -> SMC(machine) -> [SMC(asset)] -> SMC(sku).
    function pushNestedRef(arr, category, paId, machId, assetId, skuId) {
      const localMachId = toLocalMachineId(machId, paId)
      const localAssetId = assetId
        ? (/A\d+$/i.test(String(assetId))
            ? toLocalActuatorId(assetId, machId, paId)
            : toLocalSensorId(assetId, machId, paId))
        : null
      const keys = [
        key('Submodel', IDS.SM.processAreaSm(paId)),
        key('SubmodelElementCollection', category),
        key('SubmodelElementCollection', localMachId),
      ]
      if (localAssetId) keys.push(key('SubmodelElementCollection', localAssetId))
      keys.push(key('SubmodelElementCollection', skuId))
      // Qualify the ref idShort with the machine (M1S1_SKU1) so two machines in the
      // same PA don't collide on local asset ids (S1, A1) — keeps idShorts unique.
      const refLabel = localAssetId ? `${localMachId}${localAssetId}` : localMachId
      arr.push(refElement(`${refLabel}_${skuId}`, modelRef(keys)))
    }

    for (const sku of skus) {
      for (const pa of (sku.productionAreas || [])) {
        const paIdShort = (pa.id || DEFAULT_PROCESS_IDSHORT).toUpperCase()
        const paName = pa.name || paIdShort
        if (!processAreas.has(paIdShort)) processAreas.set(paIdShort, { name: paName, refs: [] })

        // Sensors: navigate PA → Sensors → Machine → Sensor → SKU
        for (const s of (pa.sensors || [])) {
          const sensorId = s.id || DEFAULT_SENSOR_IDSHORT
          const machId = resolveMachineId(s.machine, pa.machinaries || [], paIdShort)
          pushNestedRef(processAreas.get(paIdShort).refs, 'Sensors', paIdShort, machId, sensorId, sku.id)
        }
        // Actuators: navigate PA → Actuators → Machine → Actuator → SKU
        for (const a of (pa.actuators || [])) {
          const actId = a.id || DEFAULT_ACTUATOR_IDSHORT
          const machId = resolveMachineId(a.machine, pa.machinaries || [], paIdShort)
          pushNestedRef(processAreas.get(paIdShort).refs, 'Actuators', paIdShort, machId, actId, sku.id)
        }
        // Machinaries: navigate PA → Machinary → Machine → SKU (no asset level)
        for (const m of (pa.machinaries || [])) {
          const machId = m.id || DEFAULT_MACHINE_IDSHORT
          pushNestedRef(processAreas.get(paIdShort).refs, 'Machinary', paIdShort, machId, null, sku.id)
        }
      }
    }

    // Emit one collection per PA id
    const paCollections = []
    for (const [paIdShort, obj] of processAreas.entries()) {
      paCollections.push(
          smc(paIdShort, [
            property('name', obj.name, 'xs:string', 'Process Area Name'),
            smc('skus', obj.refs)
          ])
      )
    }

    return {
      idShort: 'ProcessAreas',
      description: [{ language: 'en', text: 'Submodel containing Process Areas mock configurations' }],
      id: IDS.SM.PROCESS_AREAS,
      kind: 'Instance',
      semanticId: modelRef([ key('Submodel', 'https://tiemaccorporation.com/process-area-config') ]),
      submodelElements: paCollections,
      modelType: 'Submodel'
    }
  }



  function buildSimulationConfigSubmodel(skus) {
    // Pass-through defaults; adjust formulas if you want Target/CalculatedTargets computed from your data
    const skuPercentages = skus.map(sku =>
        property(sku.id, asNumberIfNumeric(sku.defaultPercentage ?? 100), 'xs:double')
    )
    const calculatedTargets = skus.map(sku =>
        property(sku.id, 1440, 'xs:double') // placeholder (kept from earlier)
    )

    return {
      idShort: 'SimulationConfig',
      description: [{language: 'en', text: 'Submodel containing the configuration of the simulation'}],
      id: IDS.SM.SIM_CONFIG,
      kind: 'Instance',
      semanticId: modelRef([key('Submodel', 'https://tiemaccorporation.com/simulation-config')]),
      submodelElements: [
        property('ProcessName', formData.value.processName, 'xs:string'),
        property('Target', formData.value.target, 'xs:positiveInteger'),
        property('ProductionTarget', formData.value.productionTarget, 'xs:positiveInteger'),
        property('ProductionTime', formData.value.productionTime, 'xs:double'),
        property('Multiplier', parseInt(formData.value.multiplier), 'xs:double'),
        smc('SKUPercentages', skuPercentages),
        smc('CalculatedTargets', calculatedTargets)
      ],
      modelType: 'Submodel'
    }
  }

  /*

    function buildPLCSubmodel() {
      return {
        idShort: 'PLC',
        description: [{language: 'en', text: 'PLC containing machinary mock configurations'}],
        id: IDS.SM.PLC,
        kind: 'Instance',
        semanticId: modelRef([key('Submodel', 'https://tiemaccorporation.com/machinary-config')]),
        submodelElements: [],
        modelType: 'Submodel'
      }
    }
  */

  function buildPLCSubmodelFromLists(plcList = [], skus = []) {
    // collect all known PA ids/names from SKUs so we can map names -> idShorts
    const knownPAIds = new Map() // idShort -> displayName
    for (const sku of skus) {
      for (const pa of (sku.productionAreas || [])) {
        const idShort = (pa.id || DEFAULT_PROCESS_IDSHORT).toUpperCase()
        const name = pa.name || idShort
        if (!knownPAIds.has(idShort)) knownPAIds.set(idShort, name)
      }
    }

    // Helper to coerce a PA token (id or name) into an idShort (e.g., "P1")
    function toPAIdShort(token) {
      if (!token) return null
      const t = String(token).trim()
      // If user supplied "P1" already:
      if (knownPAIds.has(t.toUpperCase())) return t.toUpperCase()
      // Try matching by name (case-insensitive)
      for (const [idShort, displayName] of knownPAIds.entries()) {
        if (displayName?.toLowerCase() === t.toLowerCase()) return idShort
      }
      // Fallback: if it looks like P* pattern, accept as-is
      if (/^P[0-9]+$/i.test(t)) return t.toUpperCase()
      return null
    }

    const plcCollections = (plcList || []).map(p => {
      // Normalize PA list to idShorts we know
      const paIds = (Array.isArray(p.productionAreas) ? p.productionAreas : [])
          .map(toPAIdShort)
          .filter(Boolean)

      // Build references to the per-PA submodel (Variant A: ProcessArea_<PA>).
      const paRefEls = paIds.map(idShort =>
          refElement(`PA_${idShort}`, modelRef([
            key('Submodel', IDS.SM.processAreaSm(idShort))
          ]), 'Process Area reference')
      )

      return smc(p.id || 'PLC', [
        property('manufacturer', p.type ?? '', 'xs:string', 'PLC Manufacturer'),
        property('name', p.name ?? '', 'xs:string', 'PLC Custom Name'),
        property('processarea', (p.productionAreas || []).join(','), 'xs:string', 'Process Areas (comma-separated)'),
        property('skus', (p.skus || []).join(','), 'xs:string', 'SKUs (comma-separated)'),
        property('protocol', p.protocol ?? '', 'xs:string', 'Communication Protocol'),
        property('templates', p.templates ?? '', 'xs:string', 'Templates'),
        smc('processAreaRefs', paRefEls, 'Process Area references')
      ], `PLC configuration for ${p.id || ''}`)
    })

    return {
      idShort: 'PLC',
      description: [{language: 'en', text: 'PLC containing machinary mock configurations'}],
      id: IDS.SM.PLC,
      kind: 'Instance',
      semanticId: modelRef([key('Submodel', 'https://tiemaccorporation.com/machinary-config')]),
      submodelElements: plcCollections,
      modelType: 'Submodel'
    }
  }


  function buildConceptDescriptions() {
    return [
      {
        idShort: 'percentage',
        id: IDS.CD.PERCENTAGE,
        embeddedDataSpecifications: [
          {
            dataSpecification: modelRef([key('GlobalReference', 'http://admin-shell.io/DataSpecificationTemplates/DataSpecificationIEC61360/3/0')]),
            dataSpecificationContent: {
              preferredName: [{language: 'en', text: 'Percentage'}],
              unit: '%',
              dataType: 'REAL_MEASURE',
              definition: [{
                language: 'en',
                text: 'Dimensionless ratio expressed as a fraction of 100, representing a part of a whole in terms of hundredths'
              }],
              modelType: 'DataSpecificationIec61360'
            }
          }
        ],
        modelType: 'ConceptDescription'
      },
      {
        idShort: 'textValue',
        id: IDS.CD.TEXT_VALUE,
        embeddedDataSpecifications: [
          {
            dataSpecification: modelRef([key('GlobalReference', 'http://admin-shell.io/DataSpecificationTemplates/DataSpecificationIEC61360/3/0')]),
            dataSpecificationContent: {
              preferredName: [{language: 'en', text: 'Text Value'}],
              dataType: 'STRING',
              definition: [{
                language: 'en',
                text: 'A general-purpose textual value that can store arbitrary alphanumeric information.'
              }],
              modelType: 'DataSpecificationIec61360'
            }
          }
        ],
        modelType: 'ConceptDescription'
      }
    ]
  }

  function buildAASPackage(skus) {
    console.log(JSON.stringify(skus));
    const sensors = buildSensorsSubmodel(skus)
    const actuators = buildActuatorsSubmodel(skus)
    const machinary = buildMachinarySubmodel(skus)
    const processAreas = buildProcessAreasSubmodel(skus)
    const simConfig = buildSimulationConfigSubmodel(skus)

    // Variant A: the gateway projects one submodel per process area (ProcessArea_<PA>)
    // instead of the shared Sensors/Actuators/Machinary/ProcessAreas submodels.
    // Register those per-PA submodels in the shells so BaSyx refs do not dangle.
    const processAreaIds = (processAreas.submodelElements || []).map((e: any) => e.idShort)
    const processAreaSmRefs = processAreaIds.map((paId: string) =>
      modelRef([key('Submodel', IDS.SM.processAreaSm(paId))]))
    var finalPlc: any = []


    console.log(plcs.value.length);
    for (var i = 0; i < plcs.value.length; i++) {

      console.log("PLC " + i);
      finalPlc.push(plcs.value[i])

    }

    function buildPlantHierarchySubmodel() {
      return {
        idShort: 'PlantHierarchy',
        id: IDS.SM.PLANT_HIERARCHY,
        modelType: 'Submodel',
        kind: 'Instance',
        description: [{language: 'en', text: 'Machine-readable tenant hierarchy — links CompanyAAS to its child shells'}],
        submodelElements: [
          {
            idShort: 'FrontEndSimulationConfig',
            modelType: 'ReferenceElement',
            value: modelRef([key('AssetAdministrationShell', IDS.AAS.SIMULATION)])
          },
          smc('ProcessAreas', [
            {
              idShort: _simName,
              modelType: 'ReferenceElement',
              value: modelRef([key('AssetAdministrationShell', IDS.AAS.PROCESS_AAS)])
            }
          ]),
          smc('Machines', [
            {
              idShort: _simName,
              modelType: 'ReferenceElement',
              value: modelRef([key('AssetAdministrationShell', IDS.AAS.MACHINARY_AAS)])
            }
          ])
        ]
      }
    }

    function buildNameplateSubmodel() {
      return {
        idShort: 'Nameplate',
        id: IDS.SM.NAMEPLATE,
        modelType: 'Submodel',
        kind: 'Instance',
        submodelElements: [
          {idShort: 'ManufacturerName', modelType: 'Property', valueType: 'xs:string', value: ''},
          {idShort: 'ManufacturerProductDesignation', modelType: 'Property', valueType: 'xs:string', value: ''},
          {idShort: 'SerialNumber', modelType: 'Property', valueType: 'xs:string', value: ''},
          {idShort: 'YearOfConstruction', modelType: 'Property', valueType: 'xs:string', value: ''},
          {idShort: 'HardwareVersion', modelType: 'Property', valueType: 'xs:string', value: ''},
          {idShort: 'SoftwareVersion', modelType: 'Property', valueType: 'xs:string', value: ''}
        ]
      }
    }

    function buildTechnicalDataSubmodel() {
      return {
        idShort: 'TechnicalData',
        id: IDS.SM.TECHNICAL_DATA,
        modelType: 'Submodel',
        kind: 'Instance',
        submodelElements: [
          {idShort: 'MaxOperatingTemperature', modelType: 'Property', valueType: 'xs:double', value: ''},
          {idShort: 'NominalVoltage', modelType: 'Property', valueType: 'xs:double', value: ''},
          {idShort: 'RatedPower', modelType: 'Property', valueType: 'xs:double', value: ''},
          {idShort: 'Weight', modelType: 'Property', valueType: 'xs:double', value: ''}
        ]
      }
    }

    function buildContactInformationSubmodel() {
      return {
        idShort: 'ContactInformation',
        id: IDS.SM.CONTACT_INFO,
        modelType: 'Submodel',
        kind: 'Instance',
        submodelElements: [
          {idShort: 'SupplierName', modelType: 'Property', valueType: 'xs:string', value: ''},
          {idShort: 'SupplierEmail', modelType: 'Property', valueType: 'xs:string', value: ''},
          {idShort: 'SupplierPhone', modelType: 'Property', valueType: 'xs:string', value: ''}
        ]
      }
    }

    const HANDOVER_SEMANTIC_ID = {
      type: 'ExternalReference',
      keys: [{ type: 'GlobalReference', value: 'https://admin-shell.io/idta/HandoverDocumentation/1/2' }]
    }

    const HANDOVER_FILE_ELEMENTS = [
      { idShort: 'OperatingManual',  modelType: 'File', contentType: 'application/octet-stream', value: '' },
      { idShort: 'SafetyDataSheet',  modelType: 'File', contentType: 'application/octet-stream', value: '' },
      { idShort: 'Certifications',   modelType: 'File', contentType: 'application/octet-stream', value: '' },
      { idShort: 'Drawings',         modelType: 'File', contentType: 'application/octet-stream', value: '' },
      { idShort: 'SOP',              modelType: 'File', contentType: 'application/octet-stream', value: '' },
      { idShort: 'VendorManual',     modelType: 'File', contentType: 'application/octet-stream', value: '' },
      { idShort: 'Other',            modelType: 'File', contentType: 'application/octet-stream', value: '' },
    ]

    function buildHandoverDocumentationSubmodel(smId?: string) {
      return {
        idShort: 'HandoverDocumentation',
        id: smId ?? IDS.SM.HANDOVER_DOCS,
        modelType: 'Submodel',
        kind: 'Instance',
        semanticId: HANDOVER_SEMANTIC_ID,
        submodelElements: HANDOVER_FILE_ELEMENTS.map(el => ({ ...el }))
      }
    }

    function buildHandoverDocumentationPASubmodel() {
      return {
        idShort: 'HandoverDocumentation',
        id: IDS.SM.HANDOVER_DOCS_PA,
        modelType: 'Submodel',
        kind: 'Instance',
        semanticId: HANDOVER_SEMANTIC_ID,
        submodelElements: HANDOVER_FILE_ELEMENTS.map(el => ({ ...el }))
      }
    }

    // IDTA Hierarchical Structures semanticId — activates BaSyx Bills of Material plugin
    const BOM_SEMANTIC_ID = {
      type: 'ExternalReference',
      keys: [{ type: 'GlobalReference', value: 'https://admin-shell.io/idta/HierarchicalStructures/1/0/Submodel' }]
    }

    function buildBOMSubmodelForSKU(skuId: string) {
      // One structured BOM submodel per SKU, as confirmed by client.
      // EntryNode is the root of the BOM hierarchy (BaSyx Bills of Material plugin reads this).
      // SourceFile stores the uploaded BOM document (PDF/Excel).
      return {
        idShort: 'BOM_' + skuId,
        id: IDS.SM.bomForSku(skuId),
        modelType: 'Submodel',
        kind: 'Instance',
        semanticId: BOM_SEMANTIC_ID,
        description: [{ language: 'en', text: 'Structured BOM for SKU ' + skuId }],
        submodelElements: [
          smc('EntryNode', []),  // root of the BOM hierarchy — populated by user via BaSyx BOM plugin
          { idShort: 'SourceFile', modelType: 'File', contentType: 'application/octet-stream', value: '' },
          smc('SourceFile_Meta', [])  // populated at upload time
        ]
      }
    }

    function buildMaintenanceSubmodel() {
      return {
        idShort: 'Maintenance',
        id: IDS.SM.MAINTENANCE,
        modelType: 'Submodel',
        kind: 'Instance',
        submodelElements: [
          {idShort: 'LastServiceDate', modelType: 'Property', valueType: 'xs:dateTime', value: ''},
          {idShort: 'NextServiceDate', modelType: 'Property', valueType: 'xs:dateTime', value: ''},
          {idShort: 'ServiceIntervalDays', modelType: 'Property', valueType: 'xs:int', value: ''},
          smc('MaintenanceHistory', []),
          {idShort: 'MaintenanceDoc', modelType: 'File', contentType: 'application/octet-stream', value: ''},
        ]
      }
    }

    function buildSKUsSubmodel(skus) {
      const skuCollections = skus.map(sku =>
        smc(sku.id || sku.name, [
          {idShort: 'name', modelType: 'Property', valueType: 'xs:string', value: sku.name || ''},
          {idShort: 'volume', modelType: 'Property', valueType: 'xs:double', value: String(sku.volume || '')},
          {idShort: 'cycleTime', modelType: 'Property', valueType: 'xs:double', value: String(sku.time || '')}
        ])
      )
      return {
        idShort: 'SKUs',
        id: IDS.SM.SKUS,
        modelType: 'Submodel',
        kind: 'Instance',
        submodelElements: skuCollections
      }
    }

    function buildVcppsPASubmodel() {
      return {
        idShort: 'vCPPS',
        id: IDS.SM.VCPPS_PA,
        modelType: 'Submodel',
        kind: 'Instance',
        description: [{language: 'en', text: 'vCPPS enrichment layer — populated by Smart Manufacturing Module'}],
        submodelElements: [
          smc('WIPBin', []),
          smc('FinishedWorkBin', []),
          smc('AreaOperatingEnvelope', []),
          smc('AreaSafetyEnvelope', [])
        ]
      }
    }

    function buildVcppsMSubmodel() {
      return {
        idShort: 'vCPPS',
        id: IDS.SM.VCPPS_M,
        modelType: 'Submodel',
        kind: 'Instance',
        description: [{language: 'en', text: 'vCPPS enrichment layer — populated by Smart Manufacturing Module'}],
        submodelElements: [
          smc('BPProfiles', []),
          smc('AMBP', []),
          smc('OperatingEnvelope', []),
          smc('SafetyEnvelope', []),
          smc('HealthMonitoring', []),
          smc('ModelCard', [])
        ]
      }
    }

    function buildCompanyProfileSubmodel() {
      return {
        idShort: "CompanyProfile",
        id: IDS.SM.COMPANY_PROFILE, // e.g. "https://tiemaccorporation.com/ids/Submodel/4632_9627_7398_8238"
        modelType: "Submodel",
        kind: "Instance",
        submodelElements: [
          {
            idShort: "companyID",
            modelType: "Property",
            valueType: "xs:string",
            value: localStorage.getItem("companyID")
          },
          {
            idShort: "companyName",
            modelType: "Property",
            valueType: "xs:string",
            value: sanitizeString(localStorage.getItem("companyName"))
          }
        ]
      }

    }

    function buildUsersSubmodel() {
      return {
        idShort: "Users",
        id: IDS.SM.USERS, // e.g. "https://tiemaccorporation.com/ids/Submodel/1029_9332_6994_9356"
        modelType: "Submodel",
        kind: "Instance",
        submodelElements: [
          {
            idShort: "userID",
            modelType: "Property",
            valueType: "xs:string",
            value: userID
          },
          {
            idShort: "userName",
            modelType: "Property",
            valueType: "xs:string",
            value: fullName
          }
        ]
      }
    }


    const plc = buildPLCSubmodelFromLists(finalPlc, skus);
    const companyProfile = buildCompanyProfileSubmodel()
    const users = buildUsersSubmodel()
    const plantHierarchy = buildPlantHierarchySubmodel()
    const nameplate = buildNameplateSubmodel()
    const technicalData = buildTechnicalDataSubmodel()
    const contactInformation = buildContactInformationSubmodel()
    const handoverDocumentation = buildHandoverDocumentationSubmodel()
    const handoverDocumentationPA = buildHandoverDocumentationPASubmodel()
    const bomSubmodels = skus.map((sku: any) => buildBOMSubmodelForSKU(sku.id || sku.name))
    const maintenance = buildMaintenanceSubmodel()
    const skusSubmodel = buildSKUsSubmodel(skus)
    const vcppsPA = buildVcppsPASubmodel()
    const vcppsM = buildVcppsMSubmodel()

    const assetAdministrationShells = [
      {
        idShort: 'FrontEndSimulationConfig',
        displayName: [{language: 'en', text: formData.value.processName}],
        administration: {
          version: '1',
          revision: '0',
          creator: {type: 'ExternalReference', keys: [key('GlobalReference', 'Tiemac')]}
        },
        id: IDS.AAS.SIMULATION,
        assetInformation: {assetKind: 'Instance', globalAssetId: IDS.ASSET.SIM_PROCESS},
        submodels: [
          modelRef([key('Submodel', IDS.SM.SIM_CONFIG)]),
          ...processAreaSmRefs
        ],
        modelType: 'AssetAdministrationShell'
      },
      {
        idShort: 'ProcessAreaAAS',
        id: IDS.AAS.PROCESS_AAS,
        modelType: 'AssetAdministrationShell',
        assetInformation: {assetKind: 'Instance', globalAssetId: IDS.ASSET.PROCESS_AREA},
        submodels: [
          ...processAreaSmRefs,
          modelRef([key('Submodel', IDS.SM.HANDOVER_DOCS_PA)]),
          modelRef([key('Submodel', IDS.SM.VCPPS_PA)])
        ]
      },
      {
        idShort: 'MachinaryAAS',
        administration: {
          version: '1',
          revision: '0',
          creator: {type: 'ExternalReference', keys: [key('GlobalReference', 'Tiemac')]}
        },
        id: IDS.AAS.MACHINARY_AAS,
        assetInformation: {assetKind: 'Instance', globalAssetId: IDS.ASSET.MACHINARY},
        submodels: [
          modelRef([key('Submodel', IDS.SM.PLC)]),
          modelRef([key('Submodel', IDS.SM.NAMEPLATE)]),
          modelRef([key('Submodel', IDS.SM.TECHNICAL_DATA)]),
          modelRef([key('Submodel', IDS.SM.CONTACT_INFO)]),
          modelRef([key('Submodel', IDS.SM.HANDOVER_DOCS)]),
          ...skus.map((sku: any) => modelRef([key('Submodel', IDS.SM.bomForSku(sku.id || sku.name))])),
          modelRef([key('Submodel', IDS.SM.MAINTENANCE)]),
          modelRef([key('Submodel', IDS.SM.SKUS)]),
          modelRef([key('Submodel', IDS.SM.VCPPS_M)])
        ],
        modelType: 'AssetAdministrationShell'
      },
      {
        idShort: 'CompanyAAS',
        id: IDS.AAS.COMPANY_AAS,
        modelType: 'AssetAdministrationShell',
        assetInformation: {assetKind: 'Instance', globalAssetId: IDS.ASSET.COMPANY},
        submodels: [
          modelRef([key('Submodel', IDS.SM.COMPANY_PROFILE)]),
          modelRef([key('Submodel', IDS.SM.PLANT_HIERARCHY)])
        ]
      },
      {
        idShort: 'UsersAAS',
        id: IDS.AAS.USERS_AAS,
        modelType: 'AssetAdministrationShell',
        assetInformation: {assetKind: 'Instance', globalAssetId: IDS.ASSET.USERS},
        submodels: [modelRef([key('Submodel', IDS.SM.USERS)])]
      }
    ]

    return {
      assetAdministrationShells,
      submodels: [
        processAreas, sensors, actuators, machinary, simConfig, plc, companyProfile, users,
        plantHierarchy, nameplate, technicalData, contactInformation, handoverDocumentation,
        handoverDocumentationPA, ...bomSubmodels, maintenance, skusSubmodel, vcppsPA, vcppsM
      ],
      conceptDescriptions: buildConceptDescriptions()
    }
  }

  normalizeAllSkuTypeHierarchicalIds();
  aasPackage = buildAASPackage(skuTypes.value);

  console.log("payload", aasPackage);

  const plainSkuTypes: SKU[] = [...skuTypes.value];
  console.log(plainSkuTypes);

  const BASYX_VERIFY = "https://basyx.tiemac.com";

  function b64UrlSafe(id: string) {
    return btoa(id).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Back off gateway job polling: 2s → 5s → 10s by elapsed wait time. */
  function gatewayPollIntervalMs(elapsedMs: number): number {
    if (elapsedMs < 30_000) return 2_000;
    if (elapsedMs < 120_000) return 5_000;
    return 10_000;
  }

  async function verifySubmodelExistsForB3(submodelId: string) {
    const res = await fetch(`${BASYX_VERIFY}/submodels/${b64UrlSafe(submodelId)}`, { method: 'GET' });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`BaSyx submodel missing after gateway projection: ${submodelId} (HTTP ${res.status}) ${body}`);
    }
  }

  async function verifyGatewayProjection(ids: any, skus: SKU[]) {
    await verifySubmodelExistsForB3(ids.SM.HANDOVER_DOCS);
    await verifySubmodelExistsForB3(ids.SM.HANDOVER_DOCS_PA);
    await verifySubmodelExistsForB3(ids.SM.MAINTENANCE);
    for (const sku of skus) {
      const skuId = (sku as any).id || (sku as any).name;
      if (skuId) await verifySubmodelExistsForB3(ids.SM.bomForSku(String(skuId)));
    }
  }

  async function startNodeRedAndSaveSimulation(content: any) {
    const userId = keycloak.tokenParsed?.sub;
    const noderedRes = await fetch("https://nodered.tiemac.com/start-simulation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(content),
    });
    if (!noderedRes.ok) {
      const body = await noderedRes.text().catch(() => '');
      throw new Error(`Node-RED start-simulation failed (HTTP ${noderedRes.status}) ${body}`);
    }

    await axios.post('https://client.tiemac.com/api/savesimulation', content, {
      headers: { Authorization: `Bearer ${keycloak.token}` },
    }).catch((err: any) => {
      const data = err?.response?.data;
      const msg = data?.message;
      if (err?.response?.status === 403) {
        if (data?.reason === 'upgrade_required' || (isIndustryExplorerPlan() && data?.reason === 'quota_exceeded')) {
          openUpgradeModal(msg);
          throw new Error(msg || STARTER_EDIT_UPGRADE_MESSAGE);
        }
        throw new Error(msg || 'Simulation creation not allowed for your subscription plan.');
      }
      throw err;
    });

    draftId.value = '';
    try {
      await keycloak.updateToken(30);
    } catch (e) {
      console.warn('[CreateSimulation] token refresh before preprocessing failed', e);
    }
    window.open(
      buildPreprocessingPortalUrl({
        userId: userId || '',
        simulationSMID: content.simulationSMID,
        companyID: content.companyID,
        accessToken: keycloak.token,
      }),
      '_blank',
    );
    router.push('/dashboard');
  }

  async function pollAasGatewayJob(jobId: string) {
    const started = Date.now();
    while (true) {
      const res = await axios.get(
        `https://client.tiemac.com/api/aas-gateway/jobs/${encodeURIComponent(jobId)}`,
        { headers: { Authorization: `Bearer ${keycloak.token}` } },
      );
      const job = res.data;
      const terminal = new Set(['COMPLETED', 'FAILED_TERMINAL', 'FAILED_RETRYABLE', 'CANCELLED']);
      if (!job.basyxProjectionEnabled) {
        terminal.add('TASKS_CREATED');
      }
      gatewayJobPanel.value = {
        jobId: job.jobId || jobId,
        status: job.status,
        currentStage: job.currentStage,
        totalTasks: job.totalTasks,
        completedTasks: job.completedTasks,
        percentComplete: job.percentComplete,
        processAreaCount: job.processAreaCount,
        tasksInDb: job.tasksInDb,
        fragmentsInDb: job.fragmentsInDb,
        basyxProjectionEnabled: job.basyxProjectionEnabled,
      };
      if (terminal.has(job.status)) return job;
      await sleep(gatewayPollIntervalMs(Date.now() - started));
    }
  }

  async function submitViaAasGateway(
    content: any,
    postProjection?: { ids: any; plainSkuTypes: SKU[] },
  ) {
    gatewaySubmitting.value = true;
    gatewayJobPanel.value = { status: 'SENDING' };
    $toast.info('Sending to AAS Gateway…', { duration: 4000, dismissible: true });
    try {
      const postRes = await axios.post(
        'https://client.tiemac.com/api/aas-gateway/simulation/project',
        content,
        { headers: { Authorization: `Bearer ${keycloak.token}` } },
      );
      if (postRes.status !== 202 || !postRes.data?.jobId) {
        const msg = postRes.data?.message || `Gateway rejected request (HTTP ${postRes.status})`;
        throw new Error(msg);
      }
      const jobId = postRes.data.jobId as string;
      gatewayJobPanel.value = { jobId, status: 'RAW_PERSISTED', currentStage: 'Fragment builder queued…' };
      $toast.info(`Gateway job accepted (${jobId}). Building fragments…`, { duration: 5000, dismissible: true });
      const job = await pollAasGatewayJob(jobId);
      if (job.status === 'FAILED_TERMINAL' || job.status === 'FAILED_RETRYABLE') {
        throw new Error(job.currentStage || job.errors?.[0]?.message || 'Gateway job failed');
      }
      if (job.status === 'COMPLETED') {
        const msg = `OK: BaSyx projection complete — ${job.completedTasks ?? job.totalTasks}/${job.totalTasks} tasks.`;
        gatewayJobPanel.value = {
          jobId: job.jobId || jobId,
          status: job.status,
          currentStage: job.currentStage,
          totalTasks: job.totalTasks,
          completedTasks: job.completedTasks,
          percentComplete: job.percentComplete,
          processAreaCount: job.processAreaCount,
          tasksInDb: job.tasksInDb,
          fragmentsInDb: job.fragmentsInDb,
          basyxProjectionEnabled: job.basyxProjectionEnabled,
          success: msg,
        };
        $toast.success(`Gateway B2: BaSyx done (${job.totalTasks} tasks).`, { duration: 6000, dismissible: true });
        console.log('[CreateSimulation] gateway B2 job result', job);

        if (postProjection && job.basyxProjectionEnabled) {
          try {
            gatewayJobPanel.value = {
              ...gatewayJobPanel.value,
              currentStage: 'Verifying BaSyx targets…',
            };
            $toast.info('Starting Node-RED + savesimulation (B3)…', { duration: 5000, dismissible: true });
            await verifyGatewayProjection(postProjection.ids, postProjection.plainSkuTypes);
            gatewayJobPanel.value = {
              ...gatewayJobPanel.value,
              currentStage: 'Node-RED start-simulation + savesimulation…',
            };
            await startNodeRedAndSaveSimulation(content);
            gatewayJobPanel.value = {
              ...gatewayJobPanel.value,
              b3Done: true,
              success: `Complete: BaSyx + Node-RED + savesimulation (${content.simulationName}).`,
              currentStage: 'B3 finished — simulation started',
            };
            $toast.success('Gateway B3: simulation started and saved.', { duration: 9000, dismissible: true });
          } catch (b3Err: any) {
            const b3Msg = b3Err?.message || String(b3Err);
            gatewayJobPanel.value = {
              ...gatewayJobPanel.value,
              error: `B3 failed after BaSyx: ${b3Msg}`,
              currentStage: 'BaSyx OK — Node-RED/save failed',
            };
            throw b3Err;
          }
        }
        return job;
      }
      if (job.status === 'TASKS_CREATED') {
        const inDb = job.tasksInDb ?? null;
        const frInDb = job.fragmentsInDb ?? null;
        const dbOk = inDb == null || inDb === job.totalTasks;
        const msg = dbOk
          ? `OK: ${job.totalTasks} tasks prepared, ${job.processAreaCount ?? '?'} process areas. BaSyx not started yet.`
          : `WARNING: job reports ${job.totalTasks} tasks but Mongo has ${inDb ?? '?'} (fragments: ${frInDb ?? '?'}). Redeploy gateway with latest persistPlan fix.`;
        gatewayJobPanel.value = {
          jobId: job.jobId || jobId,
          status: job.status,
          currentStage: job.currentStage,
          totalTasks: job.totalTasks,
          processAreaCount: job.processAreaCount,
          tasksInDb: inDb ?? undefined,
          fragmentsInDb: frInDb ?? undefined,
          success: dbOk ? msg : undefined,
          error: dbOk ? undefined : msg,
        };
        if (dbOk) {
          $toast.success(`Gateway B1: ${job.totalTasks} tasks, ${job.processAreaCount ?? '?'} PAs.`, { duration: 9000, dismissible: true });
        } else {
          $toast.error(msg, { duration: 12000, dismissible: true });
        }
        console.log('[CreateSimulation] gateway B1 job result', job);
        return job;
      }
      gatewayJobPanel.value = {
        jobId,
        status: job.status,
        currentStage: job.currentStage,
        error: `Unexpected status: ${job.status}`,
      };
      $toast.warning(`Gateway stopped at status: ${job.status}`, { duration: 7000, dismissible: true });
      return job;
    } catch (err: any) {
      gatewayJobPanel.value = {
        ...(gatewayJobPanel.value || {}),
        error: err?.message || String(err),
      };
      throw err;
    } finally {
      gatewaySubmitting.value = false;
    }
  }

  // AAS projection always goes through the async gateway (fragment + project to BaSyx,
  // then save simulation history). The legacy "direct PUT to BaSyx from the browser"
  // path was removed — it could not handle large plants (16 MB BSON limit).
  try {
    if (await blockIfTrialCreateUpgrade()) return;

    const userId = adminCopy?.targetUserId || keycloak.tokenParsed?.sub;
    const content = {
      draftId: draftId.value || undefined,
      userID: userId,
      companyID: _companyId,
      sensorSMID: base64UrlEncode(IDS.SM.SENSORS),
      actuatorSMID: base64UrlEncode(IDS.SM.ACTUATORS),
      simulationSMID: base64UrlEncode(IDS.AAS.SIMULATION),
      companySMID: base64UrlEncode(IDS.SM.COMPANY_PROFILE),
      plcSMID: base64UrlEncode(IDS.SM.PLC),
      processAreaSMID: base64UrlEncode(IDS.SM.PROCESS_AREAS),
      machinarySMID: base64UrlEncode(IDS.SM.MACHINARY),
      vcppsPASMID: base64UrlEncode(IDS.SM.VCPPS_PA),
      vcppsMachinarySMID: base64UrlEncode(IDS.SM.VCPPS_M),
      multiplier: parseInt(formData.value.multiplier),
      productionTime: formData.value.productionTime,
      target: formData.value.target,
      productionTarget: formData.value.productionTarget,
      simulationName: formData.value.processName,
      simulationDescription: formData.value.simulationDescription,
      metadata: {
        ...aasPackage,
        isGatewayTestSimulation: isGatewayTestSimulationName(formData.value.processName),
        simulationName: formData.value.processName,
      },
      simulationData: plainSkuTypes,
      plcs: plcs.value,
    };
    if (adminCopy) {
      adminCopySaving.value = true;
      try {
        await adminApi.copyScaffoldings({
          sourceSimulationIds: [adminCopy.sourceSimulationId],
          targetTenantId: adminCopy.targetTenantId,
          targetUserId: adminCopy.targetUserId,
          edited: {
            sourceSimulationId: adminCopy.sourceSimulationId,
            expectedCopyName: adminCopy.copyName,
            content,
          },
        });
        sessionStorage.removeItem(ADMIN_COPY_STORAGE_KEY);
        adminCopySession.value = null;
        $toast.success(`Saved scaffolding copy ${content.simulationName} for the target user.`, {
          duration: 7000,
          dismissible: true,
        });
        router.push('/subscription/admin/scaffolding-copy');
      } finally {
        adminCopySaving.value = false;
      }
      return;
    }
    await submitViaAasGateway(content, { ids: IDS, plainSkuTypes });
  } catch (err: any) {
    console.error('[CreateSimulation] gateway flow failed:', err);
    $toast.error(`AAS Gateway failed: ${err?.message || err}`, { duration: 8000, dismissible: true });
  }
  return;

  function base64UrlEncode(input: string): string {
    const base64Id = btoa(unescape(encodeURIComponent(input)));
    const urlSafeBase64Id = base64Id.replace(/\+/g, '-').replace(/\//g, '_');

    return urlSafeBase64Id.replace(/=+$/, '');
  }
}

function getSteps() {

  return steps.value;
}

// ---- Simulation picker ----

const simPickerSorted = computed(() => {
  let list = [...simPickerList.value];
  const q = simPickerSearch.value.toLowerCase();
  if (q) list = list.filter(s => s.simulationName?.toLowerCase().includes(q) || s.simulationDescription?.toLowerCase().includes(q));
  if (simPickerSort.value === 'name') list.sort((a, b) => (a.simulationName || '').localeCompare(b.simulationName || ''));
  else list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return list;
});

async function openSimPicker() {
  showSimPicker.value = true;
  // If already loaded from onMounted, don't re-fetch
  if (simPickerList.value.length > 0) return;
  simPickerLoading.value = true;
  try {
    const companyID = localStorage.getItem('companyID');
    const res = await axios.post(
      'https://client.tiemac.com/api/getsimulationsbycompany',
      { companyID },
      { headers: { Authorization: `Bearer ${keycloak.token}` } },
    );
    simPickerList.value = res.data || [];
    existingSimNames.value = simPickerList.value.map((s: any) => (s.simulationName || '').toLowerCase());
  } catch (e) {
    console.error('Failed to load company simulations', e);
  } finally {
    simPickerLoading.value = false;
  }
}

function selectExistingSimulation(sim: any) {
  showSimPicker.value = false;
  router.push({ path: '/create-simulation', query: { smid: sim.simulationSMID } });
}

// ---- Edit warning ----

function markDirty() {
  if (hydratingPlant.value) return;
  if (!loadedFromExisting.value || isDirty.value) return;
  isDirty.value = true;
  showEditWarningBanner.value = true;
}

function openUpgradeModal(message?: string) {
  upgradeMessage.value = message || STARTER_EDIT_UPGRADE_MESSAGE;
  upgradeReason.value = 'Create additional simulations / customize the industry starter.';
  upgradeRequestedPlanId.value = '';
  upgradeSubmitted.value = false;
  upgradeError.value = '';
  showUpgradeModal.value = true;
}

async function blockIfTrialCreateUpgrade() {
  if (adminCopySession.value) return false;
  const companyID = localStorage.getItem('companyID');
  if (!companyID) return false;
  try {
    const quota = await tenantApi.checkQuota(companyID);
    if (quota.allowed) return false;
    if (quota.reason === 'upgrade_required' || (isIndustryExplorerPlan() && (quota.reason === 'quota_exceeded' || quota.reason === 'trial_expired'))) {
      openUpgradeModal(quota.message);
      return true;
    }
    $toast.error(
      `Monthly simulation limit reached (${quota.used ?? 0}/${quota.limit ?? '—'}). Upgrade your plan to create more simulations.`,
      { duration: 8000, dismissible: true },
    );
    return true;
  } catch (e) {
    console.error('Failed to check simulation quota', e);
    return false;
  }
}

async function submitUpgradeRequest() {
  if (!upgradeRequestedPlanId.value) {
    upgradeError.value = 'Please select the plan you want to upgrade to.';
    return;
  }
  if (!upgradeReason.value.trim()) {
    upgradeError.value = 'Please describe why you need to upgrade.';
    return;
  }
  const companyID = localStorage.getItem('companyID');
  if (!companyID) {
    upgradeError.value = 'No company context found.';
    return;
  }
  upgradeSubmitting.value = true;
  upgradeError.value = '';
  try {
    await tenantApi.requestUpgrade({
      companyId: companyID,
      requestReason: upgradeReason.value,
      requestedPlanId: upgradeRequestedPlanId.value,
    });
    upgradeSubmitted.value = true;
  } catch (e: unknown) {
    const axiosErr = e as { response?: { data?: { message?: string } }; message?: string };
    upgradeError.value = axiosErr.response?.data?.message || axiosErr.message || 'Upgrade request failed';
  } finally {
    upgradeSubmitting.value = false;
  }
}

function confirmEditChange(proceed: boolean) {
  showEditConfirmDialog.value = false;
  if (proceed && pendingChangeCallback) {
    pendingChangeCallback();
    pendingChangeCallback = null;
  }
}

// ---- Duplicate name guard ----

function isNameDuplicate(): boolean {
  const name = (formData.value.processName || '').toLowerCase().trim();
  return existingSimNames.value.includes(name);
}

// Called by the confirm dialog to bypass the guard and proceed with submission
const _bypassGuards = ref(false);
function submitSimulation() {
  _bypassGuards.value = true;
  handleSubmit(new Event('submit'));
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
/* Spinning ring for the "loading existing simulation" overlay.
   Self-contained CSS animation so it never depends on Tailwind's animate-spin. */
.sim-spinner {
  width: 3rem;
  height: 3rem;
  border-radius: 9999px;
  border: 4px solid rgba(255, 170, 80, 0.18);
  border-top-color: #ff8a1f;
  border-right-color: #ff8a1f;
  animation: sim-spinner-rotate 0.8s linear infinite;
  box-shadow: 0 0 12px rgba(255, 138, 31, 0.25);
}

@keyframes sim-spinner-rotate {
  to { transform: rotate(360deg); }
}

/* Animated "..." that signals the gateway is still working (not frozen). */
.gateway-dots::after {
  content: '';
  animation: gateway-dots-anim 1.4s steps(4, end) infinite;
}

@keyframes gateway-dots-anim {
  0% { content: ''; }
  25% { content: '.'; }
  50% { content: '..'; }
  75% { content: '...'; }
  100% { content: ''; }
}

/* Moving stripes on the progress bar while projection is in progress. */
.gateway-progress-stripes {
  background-image: linear-gradient(
    45deg,
    rgba(255, 255, 255, 0.25) 25%,
    transparent 25%,
    transparent 50%,
    rgba(255, 255, 255, 0.25) 50%,
    rgba(255, 255, 255, 0.25) 75%,
    transparent 75%,
    transparent
  );
  background-size: 1rem 1rem;
  animation: gateway-progress-stripes-anim 1s linear infinite;
}

@keyframes gateway-progress-stripes-anim {
  from { background-position: 0 0; }
  to { background-position: 1rem 0; }
}

.create-simulation-scrollbar {
  scrollbar-width: thin;
  scrollbar-color: #9d6843 #2B2623;
}

.create-simulation-scrollbar::-webkit-scrollbar {
  width: 10px;
}

.create-simulation-scrollbar::-webkit-scrollbar-track {
  background: #2B2623;
  border-radius: 8px;
}

.create-simulation-scrollbar::-webkit-scrollbar-thumb {
  background: #9d6843;
  border-radius: 8px;
}

.create-simulation-scrollbar::-webkit-scrollbar-thumb:hover {
  background: #FF720DFF;
}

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
