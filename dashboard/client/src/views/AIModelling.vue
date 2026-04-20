<template>
  <div class="space-y-6">
    <!-- Stats Section -->
    <div
      class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-6"
    >
      <div v-for="menu in menus" :key="menu.name">
        <a :href="menu.link"  :target="menu.target" >
          <div class="card cards menu">
            <div class="items-center">
              <img class="inline" :src="menu.icon" :alt="menu.name" />
              <p class="text-center">{{ menu.name }}</p>
            </div>
          </div>
        </a>
      </div>
    </div>

    <button
      @click="openModal"
      class="btn cursor-pointer btn-primary group px-4 py-2 rounded-md text-white flex items-center justify-center"
    >
      Click here to learn more about the datasets used in AI Modeling
    </button>

    <div class="card-dark rounded-lg p-4 text-sm text-gray-200">
      <p class="font-semibold mb-2">Intelligence layer (example)</p>
      <p>User ID (from Keycloak token): {{ tokenUserId || 'not available' }}</p>
      <p>Tenant ID (localStorage companyID): {{ localTenantId || 'not available' }}</p>
    </div>

    <!-- Recent Simulations Table -->
    <SimulationDocPanel />
  </div>
  <div
    v-if="isModalOpen"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50"
    @click.self="closeModal"
  >
    <div
      class="card-dark rounded-lg shadow-xl w-11/12 max-w-8xl max-h-[90vh] overflow-y-auto p-6"
    >
      <div class="flex justify-between items-center mb-6">
        <h1 class="text-xl font-bold text-gray-100">
          About the datasets used in the TAAIB – vCPPS Platform
        </h1>
        <button @click="closeModal" class="text-gray-400 hover:text-gray-200">
          <span class="text-2xl">×</span>
        </button>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div class="bg-black-card rounded-lg shadow-lg p-6">
          <div class="text-sm font-medium text-gray-100">
            The "Bosch Production Line Performance" was a competition hosted by
            Bosch on Kaggle in 2016, aimed at predicting manufacturing failures
            to optimize production lines.
          </div>

          <section class=" mt-2">
            <h2 class="text-sm font-semibold text-orange mb-2">Purpose:</h2>
            <ul class="list-disc pl-6">
              <li class="text-sm">
                Bosch launched the competition to leverage external expertise in
                data science to improve their production line performance,
                specifically focusing on predicting manufacturing failures.
              </li>
            </ul>
          </section>

          <!-- Data Usage -->
          <section class="mt-2">
            <h2 class="text-sm font-semibold text-orange mb-2">Data Usage:</h2>
            <ul class="list-disc pl-6">
              <li class="mt-2 text-sm">
                The competition used anonymized sensor data from Bosch's
                production lines to predict whether parts would fail quality
                checks, aiming to preemptively address manufacturing issues.
              </li>
              <li class="mt-2 text-sm">
                <strong>Parts:</strong> The dataset includes over 1.1 million
                observations of parts passing through various stages of an
                assembly line, with each part corresponding to different
                measurements or tests.
              </li>
              <li class="mt-2 text-sm">
                <strong>Features:</strong> Approximately 4,264 features per
                part, including:
                <ul class="list-disc pl-6">
                  <li class="mt-2">
                    <strong>Numeric features:</strong> Measurements from various
                    sensors, such as:
                    <ul class="list-disc pl-6">
                      <li>Temperature sensors</li>
                      <li>Pressure sensors</li>
                      <li>Vibration sensors</li>
                      <li>Electrical current or voltage sensors</li>
                      <li>
                        Dimensional measurements (e.g., length, width, diameter)
                      </li>
                    </ul>
                  </li>
                  <li class="mt-2">
                    <strong>Categorical features:</strong> Types of components
                    or steps in the production line, such as:
                    <ul class="list-disc pl-6">
                      <li>Machine IDs</li>
                      <li>Tool types used in the production process</li>
                      <li>Material types</li>
                      <li>
                        Specific steps or operations in the production line
                      </li>
                    </ul>
                  </li>
                  <li class="mt-2">
                    <strong>Date features:</strong> Timestamps of measurements,
                    allowing analysis of trends and patterns over time.
                  </li>
                </ul>
              </li>
            </ul>
          </section>
        </div>
        <div class="bg-black-card rounded-lg shadow-lg p-6">
          <section class="mt-2">
            <h2 class="text-sm font-semibold text-orange">
              Pros of Using Bosch Dataset for TAAIB - vCPPS Platform Framework:
            </h2>
            <ol class="list-decimal pl-6">
              <li class="text-sm mt-2">
                <strong>Volume of Data:</strong> Over a million observations for
                training robust AI models.
              </li>
              <li class="text-sm mt-2">
                <strong>Diversity of Features:</strong> Features analogous to
                sensor readings in tire manufacturing.
              </li>
              <li class="text-sm mt-2">
                <strong>Complexity:</strong> Multi-stage processes mirror tire
                manufacturing complexities.
              </li>
              <li class="text-sm mt-2">
                <strong>Real-World Applicability:</strong> Principles can be
                applied to tire manufacturing.
              </li>
              <li class="text-sm mt-2">
                <strong>Benchmarking:</strong> Insights from algorithms and
                feature selections provide a starting point for models.
              </li>
            </ol>
          </section>

          <!-- Cons -->
          <section class="mt-2">
            <h2 class="text-sm font-semibold text-orange mt-2">
              Cons of Using Bosch Dataset for TAAIB - vCPPS Platform Framework:
            </h2>
            <ol class="list-decimal pl-6">
              <li class="text-sm mt-2">
                <strong>Domain Disparity:</strong> The dataset is from
                electronics manufacturing, not tire production.
              </li>
              <li class="text-sm mt-2">
                <strong>Feature Interpretation:</strong> Abstraction or
                assumptions needed for context.
              </li>
              <li class="text-sm mt-2">
                <strong>Outcome Variable:</strong> Bosch's failure prediction
                may not directly translate to tire manufacturing.
              </li>
              <li class="text-sm mt-2">
                <strong>Data Quality and Bias:</strong> Biases specific to
                Bosch's production might mislead models.
              </li>
            </ol>
          </section>

          <!-- Additional Datasets -->
          <section class="mt-2">
            <h2 class="text-sm font-semibold text-orange mt-2">
              Two Other Datasets Used in AI Modeling:
            </h2>
            <ol class="list-decimal pl-6  mt-2">
              <li class="text-sm">
                <a
                  href="https://www.kaggle.com/code/aadharshviswanath/aircraft-engine-maintance-forcasting/input"
                  class="text-blue-500 underline"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Dataset</a
                >
                for predicting maintenance on airplane engine.
              </li>
              <li class="text-sm mt-2">
                <a
                  href="https://www.kaggle.com/datasets?search=ramy+harik"
                  class="text-blue-500 underline"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Datasets</a
                >
                Analog and Multi-modal Manufacturing Datasets (more details can
                be found in
                <a
                  href="https://arxiv.org/pdf/2401.15544"
                  class="text-blue-500 underline"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  this paper</a
                >).
              </li>
            </ol>
            <p class="text-sm  mt-2">
              Although from different industries, the principles of production
              optimization, predicting failures, and forecasting can be applied
              to tire manufacturing use cases.
            </p>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { inject, ref } from 'vue';
import SimulationDocPanel from '@/components/SimulationDocPanel.vue';

import Forcasting from '../assets/forecast.png';
import Management from '../assets/management.png';
import PredictiveMaintenance from '../assets/predictive-maintenance.png';

const keycloak = inject('$keycloak') as any;
const tokenUserId = keycloak?.tokenParsed?.sub || '';
const localTenantId = localStorage.getItem('companyID') || '';

const menus = [
  {
    name: 'Predictive Maintenance',
    icon: PredictiveMaintenance,
    link: 'https://youtu.be/tAmk5CSF1lk',
    target:'_blank'
  }, {
    name: 'Process Optimization',
    icon: Management,
    link: 'https://youtu.be/mpNEZ4XFkvE',
    target:'_blank'
  }, {
    name: 'Forcasting',
    icon: Forcasting,
    link: 'https://youtu.be/_hCXrdWH9e8',
    target:'_blank'
  }];

const isModalOpen = ref(false);
//const selectedMenu = ref({name: '', icon: '', link: ''});

// Open modal with selected menu data
function openModal() {
  //selectedMenu.value = menu;
  isModalOpen.value = true;
}

// Close modal
function closeModal() {
  isModalOpen.value = false;
}
</script>
