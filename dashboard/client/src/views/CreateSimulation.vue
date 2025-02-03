<template>
  <div class="max-w-7xl mx-auto space-y-8 p-6">
    <div class="cards p-8 rounded-lg shadow-lg">
      <div class="flex justify-between items-center pb-8">
        <h2 class="text-2xl font-bold text-white">New Simulation</h2>
      </div>
      <div class="flex justify-between gap-1 items-center mb-8">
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
                <option v-for="day in 5" :key="day" :value="day">
                  {{ day }} {{ day === 1 ? "Day" : "Days" }}
                </option>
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
        </div>
      </div>
      <div v-else-if="currentStep == getSteps().length - 1">
        <table class="table-auto">
          <thead>
            <tr>
              <th>SKU Type</th>
              <th>Percentage</th>
              <th>Calculated Target</th>
              <!-- <th>Calculated Time consumed</th> -->
            </tr>
          </thead>
          <tbody>
            <tr v-for="sku,i in skuTypes">
              <td>{{ sku.name }}</td>
              <td>
                <input
                  style="color:black"
                  v-model="formData.percentages[i]"
                  type="number"
                  class="mr-2 rounded p-1 pl-2"
                />%
              </td>
              <td>{{targets[sku.id.toLowerCase() as any]}}</td>
              <!-- <td>{{timePerTire[i] * targets[sku.id.toLowerCase()]}}</td> -->
            </tr>
            <tr>
              <th style="background-color: rgb(80,60,120);">Sum</th>
              <th style="background-color: rgb(80,60,120);">
                {{formData.percentages.reduce((a,b)=>a+b,0)}}%
              </th>
              <th style="background-color: rgb(80,60,120);">
                {{targets.sku1 + targets.sku2 + targets.sku3 + targets.sku4 + targets.sku5}}
              </th>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td></td>
              <td></td>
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
        <template v-for="areaConfig in productionAreas" :key="areaConfig.id">
          <div class="flex items-center justify-between">
            <h3
              class="text-xl flex gap-2 font-medium text-white py-4"
              v-html="areaConfig.name"
            ></h3>
          </div>
          <div class="space-y-6 mb-8">
            <div class="bg-black-card pl-4 pr-4 pb-8 rounded-lg shadow-md">
              <h3 class="text-lg pt-4 pr-4 pb-4 font-medium text-gray-400">
                Sensors Configuration
              </h3>
              <SensorConfig
                v-model="formData.sensorValues[currentStep-1]"
                :sensors="areaConfig.sensors"
              />
              <h3 class="text-lg pt-4 pr-4 pb-4 font-medium text-gray-400">
                Actuator Configuration
              </h3>
              <ActuatorConfig
                v-model="formData.actuatorValues[currentStep-1]"
                :actuators="areaConfig.actuators"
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
            Run Simulation
          </div>
          <div v-else>Next</div>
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
  productionAreas,
  skuTypes,
} from "@/data/simulationData";
import type { SimulationFormData } from "@/types/simulation";
import {
  ArrowPathIcon,
  PlayIcon,
} from "@heroicons/vue/24/outline";
import { useVuelidate } from "@vuelidate/core";
import { required } from "@vuelidate/validators";
import { computed, ref } from "vue";
import { useToast } from "vue-toast-notification";

const $toast = useToast();

// Form Data with Validation
const formData = ref<SimulationFormData>({
  processName: "",
  skuType: "",
  target: null,
  productionTime: null,
  selectedAreas: [], // Change to an array
  sensorValues: [],
  actuatorValues: [],
  percentages: [],
  multiplier: null,
});

const currentStep = ref(0);
const targets: any = ref([]);
const timePerTire = {
    sku1: 40,
    sku2: 50,
    sku3: 35,
    sku4: 46,
    sku5: 33,
  };
// Validation Rules
const rules = {
  processName: { required },
  // skuType: { required },
  // target: { required, minValue: minValue(1) },
  productionTime: { required },
  multiplier: { required },
  // selectedAreas: { required },
};

const v$ = useVuelidate(rules, formData);

// Initialize sensor and actuator values
function initializeSensorData(){
  for(let i = 0; i<5;i++){
    formData.value.sensorValues[i] = [];
    formData.value.actuatorValues[i] = [];
    productionAreas.forEach((area) => {
      area.sensors.forEach((sensor) => {
        formData.value.sensorValues[i][sensor.id] = sensor.default.filter(item=>item.skuID == 'SKU'+(i+1))[0];
      });

      area.actuators.forEach((actuator) => {
        formData.value.actuatorValues[i][actuator.id] = actuator.default.filter(item=>item.skuID == 'SKU'+(i+1))[0];
      });
    });
  }
}
initializeSensorData();

// Computed Properties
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

  // Reset sensor and actuator values
  initializeSensorData();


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

function createSensorCollection(idShort: string) {
  let sensor = {
    "idShort": idShort,
    "value": [
      createSensorSKUCollection("SKU1", formData.value.sensorValues[0][idShort]['start'], formData.value.sensorValues[0][idShort]['end'], formData.value.sensorValues[0][idShort]['randomness'], formData.value.sensorValues[0][idShort]['errorRate']),
      createSensorSKUCollection("SKU2", formData.value.sensorValues[1][idShort]['start'], formData.value.sensorValues[1][idShort]['end'], formData.value.sensorValues[1][idShort]['randomness'], formData.value.sensorValues[1][idShort]['errorRate']),
      createSensorSKUCollection("SKU3", formData.value.sensorValues[2][idShort]['start'], formData.value.sensorValues[2][idShort]['end'], formData.value.sensorValues[2][idShort]['randomness'], formData.value.sensorValues[2][idShort]['errorRate']),
      createSensorSKUCollection("SKU4", formData.value.sensorValues[3][idShort]['start'], formData.value.sensorValues[3][idShort]['end'], formData.value.sensorValues[3][idShort]['randomness'], formData.value.sensorValues[3][idShort]['errorRate']),
      createSensorSKUCollection("SKU5", formData.value.sensorValues[4][idShort]['start'], formData.value.sensorValues[4][idShort]['end'], formData.value.sensorValues[4][idShort]['randomness'], formData.value.sensorValues[4][idShort]['errorRate']),
    ],
    "modelType": "SubmodelElementCollection"
  }
  return sensor;
}

function createActuatorCollection(idShort: string) {
  let sensor = {
    "idShort": idShort,
    "value": [
      createActuatorSKUCollection("SKU1", formData.value.actuatorValues[0][idShort]['start'], formData.value.actuatorValues[0][idShort]['end']),
      createActuatorSKUCollection("SKU2", formData.value.actuatorValues[1][idShort]['start'], formData.value.actuatorValues[1][idShort]['end']),
      createActuatorSKUCollection("SKU3", formData.value.actuatorValues[2][idShort]['start'], formData.value.actuatorValues[2][idShort]['end']),
      createActuatorSKUCollection("SKU4", formData.value.actuatorValues[3][idShort]['start'], formData.value.actuatorValues[3][idShort]['end']),
      createActuatorSKUCollection("SKU5", formData.value.actuatorValues[4][idShort]['start'], formData.value.actuatorValues[4][idShort]['end']),
    ],
    "modelType": "SubmodelElementCollection"
  }
  return sensor;
}

function createSensorSKUCollection(idShort: string, from: number, to: number, randomness: number, errorRate: number) {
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
      }
    ],
    "modelType": "SubmodelElementCollection"
  }
  return sku;
}

function createActuatorSKUCollection(idShort: string, from: number, to: number) {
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
      }
    ],
    "modelType": "SubmodelElementCollection"
  }
  return sku;
}

// ... existing code ...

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
  if(currentStep.value < getSteps().length - 1){
    currentStep.value++;

    if(currentStep.value == getSteps().length - 1){
      formData.value.percentages = [skuTypes[0].defaultPercentage, skuTypes[1].defaultPercentage, skuTypes[2].defaultPercentage, skuTypes[3].defaultPercentage, skuTypes[4].defaultPercentage]
      calculateTarget(skuTypes[0].defaultPercentage, skuTypes[1].defaultPercentage, skuTypes[2].defaultPercentage, skuTypes[3].defaultPercentage, skuTypes[4].defaultPercentage, formData.value.productionTime * 24 * 60);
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
  const sensorIdentifier = "https://tiemaccorporation.com/ids/Submodel/" + generateRandomIdentifier();
  const actuatorIdentifier = "https://tiemaccorporation.com/ids/Submodel/" + generateRandomIdentifier();
  const simulationIdentifier = "https://tiemaccorporation.com/ids/Submodel/" + generateRandomIdentifier();

  // create empty AAS first
  let aasPackage= {
    "assetAdministrationShells": [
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
          }
        ],
        "modelType": "AssetAdministrationShell"
      }
    ],
    "submodels": [],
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
      }
    ]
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
      "submodelElements": [
        createSensorCollection("S1"),
        createSensorCollection("S2"),
        createSensorCollection("S6"),
        createSensorCollection("S7"),
        createSensorCollection("S8"),
        createSensorCollection("S9"),
        createSensorCollection("S11"),
        createSensorCollection("S12"),
      ],
      "modelType": "Submodel"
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
      "submodelElements": [
        createActuatorCollection("A1"),
        createActuatorCollection("A2"),
        createActuatorCollection("A3"),
        createActuatorCollection("A4"),
        createActuatorCollection("A5"),
        createActuatorCollection("A6"),
        createActuatorCollection("A13"),
        createActuatorCollection("A14"),
        createActuatorCollection("A15"),
      ],
      "modelType": "Submodel"
  }

  // calculate the target based on the percentages of each SKU and the time it takes to produce each SKU
  const timeLimit = formData.value.productionTime * 24 * 60; // convert days to minutes
  let percentageSKU1 = formData.value.percentages[0];
  let percentageSKU2 = formData.value.percentages[1];
  let percentageSKU3 = formData.value.percentages[2];
  let percentageSKU4 = formData.value.percentages[3];
  let percentageSKU5 = formData.value.percentages[4];

  const target = calculateTarget(percentageSKU1, percentageSKU2, percentageSKU3, percentageSKU4, percentageSKU5, timeLimit);
  const aggregateTarget = target.sku1 + target.sku2 + target.sku3 + target.sku4 + target.sku5;
  console.log("target", target, aggregateTarget);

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
          "value": [
            {
              "idShort": "SKU1",
              "valueType": "xs:double",
              "value": percentageSKU1,
              "modelType": "Property"
            },
            {
              "idShort": "SKU2",
              "valueType": "xs:double",
              "value": percentageSKU2,
              "modelType": "Property"
            },
            {
              "idShort": "SKU3",
              "valueType": "xs:double",
              "value": percentageSKU3,
              "modelType": "Property"
            },
            {
              "idShort": "SKU4",
              "valueType": "xs:double",
              "value": percentageSKU4,
              "modelType": "Property"
            },
            {
              "idShort": "SKU5",
              "valueType": "xs:double",
              "value": percentageSKU5,
              "modelType": "Property"
            }
          ],
          "modelType": "SubmodelElementCollection"
        }
    ],
    "modelType": "Submodel"
  }

  // add submodels to aasPackage
  aasPackage.submodels.push(sensorSubmodel);
  aasPackage.submodels.push(actuatorSubmodel);
  aasPackage.submodels.push(simulationSubmodel);

  console.log("payload", aasPackage);
  console.log("selectedAreas", selectedAreaConfigs);

  // Handle form submission
  const path = "https://client.tiemac.com:8081/upload";
  const headers = {};

  const file = new Blob([JSON.stringify(aasPackage)], { type: "application/json" });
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
      startSimulation(sensorIdentifier, actuatorIdentifier, simulationIdentifier);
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

async function startSimulation(sensorSMID: string, actuatorSMID: string, simulationSMID: string) {
  // Handle form submission
  const path = "http://172.172.185.44:1880/start-simulation";
  const headers = { "Content-Type": "application/json" };
  const content = {
    "sensorSMID": base64UrlEncode(sensorSMID),
    "actuatorSMID": base64UrlEncode(actuatorSMID),
    "simulationSMID": base64UrlEncode(simulationSMID),
    "multiplier": 1/parseInt(formData.value.multiplier),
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

function calculateTarget(percentageSKU1: number, percentageSKU2: number, percentageSKU3: number, percentageSKU4: number, percentageSKU5: number, timeLimit: number) {
  // check if the sum of the percentages is equal to 100
  if (percentageSKU1 + percentageSKU2 + percentageSKU3 + percentageSKU4 + percentageSKU5 !== 100) {
    return 0;
  }

  // calculate the target based on the percentages of each SKU and the time it takes to produce each SKU
  // the maximum time for all is limited by the productionTime

  // SKU1 time: 10min + 15min + 5min + (2min + 3min) + (2min + 3min) = 40min (Shipping = 3min; Production Time = 37min)
  // SKU2 time: 12min + 18min + 6min + (3min + 4min) + (3min + 4min) = 50min (Shipping = 4min; Production Time = 46min)
  // SKU3 time: 9min  + 12min + 4min + (2min + 3min) + (2min + 3min) = 35min (Shipping = 3min; Production Time = 32min)
  // SKU4 time: 11min + 16min + 5min + (3min + 4min) + (3min + 4min) = 46min (Shipping = 4min; Production Time = 42min)
  // SKU5 time: 8min  + 12min + 3min + (2min + 3min) + (2min + 3min) = 33min (Shipping = 3min; Production Time = 30min)

  // Time required to produce one tire for each SKU


  // Calculate total time allocated to each SKU based on percentages
  const skuTimes = {
    sku1: (percentageSKU1 / 100) * timeLimit,
    sku2: (percentageSKU2 / 100) * timeLimit,
    sku3: (percentageSKU3 / 100) * timeLimit,
    sku4: (percentageSKU4 / 100) * timeLimit,
    sku5: (percentageSKU5 / 100) * timeLimit,
  };

  // Calculate number of tires that can be produced for each SKU
  const tiresProduced = {
    sku1: Math.floor(skuTimes.sku1 / timePerTire.sku1),
    sku2: Math.floor(skuTimes.sku2 / timePerTire.sku2),
    sku3: Math.floor(skuTimes.sku3 / timePerTire.sku3),
    sku4: Math.floor(skuTimes.sku4 / timePerTire.sku4),
    sku5: Math.floor(skuTimes.sku5 / timePerTire.sku5),
  };
  targets.value = tiresProduced;
  return tiresProduced;
}

function getSteps(){
  const steps = ['Configure Simulation'];
  for(let i = 0; i<skuTypes.length; i++){
    steps.push(skuTypes[i].name);
  }
  steps.push('Review & Run');
  return steps;
}

async function changeStep(newStep:number){
  const isValid = await v$.value.$validate();
  if (!isValid) {
    $toast.error("Please fix the errors in the form before submitting.", {
      duration: 5000,
      dismissible: true,
    });
    return;
  }
  currentStep.value = newStep;
  if(newStep == getSteps().length - 1){
    formData.value.percentages = [skuTypes[0].defaultPercentage, skuTypes[1].defaultPercentage, skuTypes[2].defaultPercentage, skuTypes[3].defaultPercentage, skuTypes[4].defaultPercentage]
    calculateTarget(skuTypes[0].defaultPercentage, skuTypes[1].defaultPercentage, skuTypes[2].defaultPercentage, skuTypes[3].defaultPercentage, skuTypes[4].defaultPercentage, formData.value.productionTime * 24 * 60);
  }
}

function recalculateTargets(){
  calculateTarget(formData.value.percentages[0], formData.value.percentages[1], formData.value.percentages[2], formData.value.percentages[3], formData.value.percentages[4], formData.value.productionTime * 24 * 60);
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

th, td {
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
  th, td {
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
