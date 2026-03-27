<template>
  <div class="space-y-6">
    <!-- Stats Section -->
    <div v-if="isLoading" class="text-white">Loading...</div>
    <div v-else-if="error" class="text-red-400">{{ error }}</div>
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
      <div v-for="stat in stats" :key="stat.name" class="card cards">
        <div class="flex items-center">
          <div class="flex-shrink-0">
            <component :is="stat.icon" class="h-12 w-12 text-[#FF720DFF]" />
          </div>
          <div class="ml-4">
            <h3 class="text-[13px] font-medium text-gray-300">
              {{ stat.name }}
            </h3>
            <!-- <p class="text-sm text-gray-400">{{ stat.detail }}</p> -->
            <p class="text-2xl font-semibold text-white">{{ stat.value }}</p>
          </div>
        </div>
      </div>
    </div>

    <!-- Recent Simulations Table -->
    <div class="card cards tableCards w-full">
      <h2 class="text-xl font-semibold text-white mb-4">Recent Simulations</h2>
      <div class="table-container">
        <table class="table">
          <thead>
            <tr>
              <th scope="col"></th>
              <th scope="col" class="font-bold">Name</th>
              <th scope="col" class="font-bold">SKU Type</th>
              <th scope="col" class="font-bold">Start Time</th>
              <th scope="col" class="font-bold">End Time</th>
              <th scope="col" class="font-bold">Running Hours</th>
              <th scope="col" class="font-bold">Throughput</th>
              <th scope="col" class="font-bold">Status</th>
            </tr>
          </thead>
          <tbody class="divide-y table-container">
          <tr
              v-for="simulation in recentSimulations"
              :key="simulation.id"
              @click="goToSimulation(simulation.smid)"
              class="cursor-pointer hover:bg-gray-100 transition"
          >

              <td class="flex items-center">
                <component
                  :is="simulation.icon"
                  :class="[
                    'h-5 w-5 mr-2',
                    simulation.status === 'running' ? 'text-green-500 animate-spin' :
                    simulation.status === 'completed' ? 'text-blue-500' : 'text-red-500'
                  ]"
                />
              </td>
              <td>{{ simulation.name }}</td>
              <td>{{ simulation.skuType }}</td>
              <td>{{ simulation.startTime }}</td>
              <td>{{ simulation.endTime }}</td>
              <td>{{ simulation.runningHours }}</td>
              <td>{{ simulation.throughput }}</td>
              <td>
                <span
                  :class="[
                  'px-2 py-1 text-xs font-medium rounded-full',
                  simulation.status === 'running' ? 'bg-green-900 text-green-300' :
                  simulation.status === 'completed' ? 'bg-blue-900 text-blue-300' :
                  'bg-red-900 text-red-300'
                ]"
                >
                  {{ simulation.status }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="card cards tableCards w-full">
      <h2 class="text-xl font-semibold text-white mb-4">Draft Simulations</h2>
      <div v-if="isDraftLoading" class="text-white">Loading drafts...</div>
      <div v-else-if="drafts.length === 0" class="text-gray-300">No drafts saved yet.</div>
      <div v-else class="table-container">
        <table class="table">
          <thead>
          <tr>
            <th scope="col" class="font-bold">Draft Name</th>
            <th scope="col" class="font-bold">Step</th>
            <th scope="col" class="font-bold">Last Updated</th>
            <th scope="col" class="font-bold">Actions</th>
          </tr>
          </thead>
          <tbody class="divide-y table-container">
          <tr v-for="draft in drafts" :key="draft._id">
            <td>{{ draft.draftName || draft.simulationName || "Untitled Draft" }}</td>
            <td>{{ draft.currentStep ?? 0 }}</td>
            <td>{{ draft.updatedAt ? moment(draft.updatedAt).format("MM/DD/YYYY h:mm A") : "N/A" }}</td>
            <td class="flex gap-2">
              <button
                  class="px-3 py-1 rounded bg-blue-700 hover:bg-blue-600 text-white text-xs"
                  @click="goToDraft(draft._id)"
              >
                Continue
              </button>
              <button
                  class="px-3 py-1 rounded bg-red-700 hover:bg-red-600 text-white text-xs"
                  @click="deleteDraft(draft._id)"
              >
                Delete
              </button>
            </td>
          </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {ref, onMounted, inject} from 'vue';
import axios from 'axios';
import {DraftListItem} from "@/types/simulation";
import {
  ArrowPathIcon,
  BuildingOffice2Icon,
  ChartBarIcon,
  CheckCircleIcon,
  CogIcon,
  CubeIcon,
  XCircleIcon
} from '@heroicons/vue/24/outline';
import moment from 'moment-timezone';
import { useRouter } from 'vue-router';

const router = useRouter();

const keycloak = inject("$keycloak") as any;
// Simulated stats data (will be updated later)
const stats:any = ref([
  { name: 'Total Simulations', value: '0', icon: CogIcon },
  { name: 'Ongoing Simulations', value: '0', icon: CubeIcon },
  { name: 'Finished Simulations', value: '0', icon: BuildingOffice2Icon },
  { name: 'Total Simulated Hours', value: '0', icon: ChartBarIcon }
]);

const goToSimulation = (smid:any) => {
  router.push({ path: '/create-simulation', query: { smid } });
};
const goToDraft = (draftId: string) => {
  router.push({path: '/create-simulation', query: {draftId}});
};

// Replace with dynamic simulations from API
const recentSimulations:any = ref([]);
const drafts = ref<DraftListItem[]>([]);


const isLoading = ref(true);
const isDraftLoading = ref(true);
const error = ref(null);

// API call
const fetchSimulationHistory = async () => {
  try {


    const userID = keycloak.tokenParsed?.sub;
    const res = await axios.post('https://client.tiemac.com/api/getsimulations', { userID });
    const companyID = localStorage.getItem("companyID");
    const draftRes = await axios.post("https://client.tiemac.com/api/getsimulationdrafts", { userID, companyID });

    const simulations:any = res.data || [];
    drafts.value = draftRes?.data?.drafts || [];

    console.log(res.data);

    // Optional: calculate derived stats (adjust if API gives stats directly)
    const totalSimulations = simulations.length;
    const ongoing = simulations.filter((s:any) => s.status === 'running').length;
    const completed = simulations.filter((s:any) => s.status === 'completed').length;
  //  const totalHours = simulations.reduce((acc:any, s:any) => acc + parseFloat(s.runningHours || 0), 0);

    stats.value = [
      { name: 'Total Simulations', value: totalSimulations.toString(), icon: CogIcon },
      { name: 'Ongoing Simulations', value: ongoing, icon: CubeIcon },
      { name: 'Finished Simulations', value: completed, icon: BuildingOffice2Icon },
      { name: 'Total Simulated Hours', value: "-", icon: ChartBarIcon }
    ];

    // Assuming your backend gives the following keys:
    // name, skuType, startTime, endTime, runningHours, throughput, status
    recentSimulations.value = simulations.map((s:any, index:any) => ({
      id:  index,
      name: s.userFriendlyName || 'Unnamed Simulation',
      skuType: s.skuType || 'N/A',
      startTime: moment(s.createdAt).format("MM/DD/YYYY h:mm A") || 'N/A',
      endTime: s.endTime || 'N/A',
      runningHours: s.runningHours || '0',
      throughput: s.throughput || '0/day',
      status: s.status || 'running',
      icon: getStatusIcon("running"),
      smid:s.simulationSMID || ''
    }));
  } catch (err) {

    console.error(err);
  } finally {
    isLoading.value = false;
    isDraftLoading.value = false;
  }
};

const deleteDraft = async (draftId: string) => {
  try {
    const userID = keycloak.tokenParsed?.sub;
    const companyID = localStorage.getItem("companyID");
    await axios.post("https://client.tiemac.com/api/deletesimulationdraft", {draftId, userID, companyID});
    drafts.value = drafts.value.filter((item) => item._id !== draftId);
  } catch (err) {
    console.error(err);
  }
};

// Utility: Choose icon based on status
const getStatusIcon = (status: string) => {
  switch (status) {
    case 'running': return ArrowPathIcon;
    case 'completed': return CheckCircleIcon;
    case 'stopped': return XCircleIcon;
    default: return XCircleIcon;
  }
};

onMounted(fetchSimulationHistory);

</script>
