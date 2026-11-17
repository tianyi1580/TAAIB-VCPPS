<template>
  <div class="card cards w-full px-6 py-4">
    <h2 class="text-base font-semibold text-white mb-4">Simulation Documents</h2>

    <div v-if="loading" class="text-sm text-gray-400">Loading simulations…</div>
    <div v-else-if="simulations.length === 0" class="text-sm text-gray-500">No simulations found.</div>
    <div v-else class="table-container">
      <table class="table">
        <thead>
          <tr>
            <th scope="col" class="font-bold">Simulation</th>
            <th scope="col" class="font-bold">Status</th>
            <th scope="col" class="font-bold">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y table-container">
          <tr v-for="sim in simulations" :key="sim.id">
            <td>{{ sim.name }}</td>
            <td>
              <span :class="[
                'px-2 py-1 text-xs font-medium rounded-full',
                sim.status === 'running'   ? 'bg-green-900 text-green-300' :
                sim.status === 'completed' ? 'bg-blue-900 text-blue-300' : 'bg-red-900 text-red-300'
              ]">{{ sim.status }}</span>
            </td>
            <td @click.stop>
              <div class="flex items-center gap-2">
                <button
                  @click="openUpload(sim)"
                  class="px-2 py-1 text-xs font-medium rounded bg-orange-600 text-white hover:bg-orange-700"
                >Upload Doc</button>
                <button
                  @click="openView(sim)"
                  class="px-2 py-1 text-xs font-medium rounded bg-gray-600 text-white hover:bg-gray-500"
                >View Docs</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <UploadDocumentModal
    v-if="uploadSim"
    :show="showUpload"
    :simulation-name="uploadSim.name"
    :machinery-sm-id="uploadSim.machinerySmId"
    :process-area-sm-id="uploadSim.processAreaSmId"
    :maintenance-sm-id="uploadSim.maintenanceSmId"
    :uploaded-by="uploadSim.uploadedBy"
    :sku-list="uploadSim.skuList"
    :company-id="uploadSim.companyId"
    :sim-name="uploadSim.simName"
    @close="showUpload = false"
  />

  <DocumentViewerModal
    v-if="viewSim"
    :show="showView"
    :simulation-name="viewSim.name"
    :machinery-sm-id="viewSim.machinerySmId"
    :process-area-sm-id="viewSim.processAreaSmId"
    :maintenance-sm-id="viewSim.maintenanceSmId"
    :sku-list="viewSim.skuList"
    :company-id="viewSim.companyId"
    :sim-name="viewSim.simName"
    :can-approve-ai="canApproveAi"
    @close="showView = false"
  />
</template>

<script setup lang="ts">
import { ref, onMounted, inject } from 'vue';
import axios from 'axios';
import UploadDocumentModal from '@/components/UploadDocumentModal.vue';
import DocumentViewerModal from '@/components/DocumentViewerModal.vue';
import { tenantApi } from '@/api/subscriptionApi';

const keycloak = inject('$keycloak') as any;

interface SimRow {
  id: number;
  name: string;
  status: string;
  simulationName: string;
  companyID: string;
  skuList: string[];
}

const loading = ref(true);
const simulations = ref<SimRow[]>([]);

function sanitize(str: string) { return (str || '').replace(/[^a-zA-Z0-9]/g, ''); }

function isLegacy(smid: string) {
  if (!smid) return false;
  try {
    const b64 = smid.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    return !atob(padded).includes('SimulationAAS/');
  } catch { return false; }
}

onMounted(async () => {
  try {
    const userID = keycloak?.tokenParsed?.sub;
    const companyID = localStorage.getItem('companyID');
    const res = await axios.post(
      'https://client.tiemac.com/api/getsimulations',
      { userID, companyID },
      { headers: { Authorization: `Bearer ${keycloak.token}` } },
    );
    const raw: any[] = res.data || [];
    simulations.value = raw
      .filter(s => !(s._isLegacy === true || isLegacy(s.simulationSMID || '')))
      .map((s, i) => ({
        id: i,
        name: s.userFriendlyName || s.simulationName || 'Unnamed',
        status: s.status || 'running',
        simulationName: s.simulationName || s.userFriendlyName || '',
        companyID: s.companyID || '',
        skuList: Array.isArray(s.simulationData)
          ? s.simulationData.map((sku: any) => sku.id || sku.name).filter(Boolean)
          : [],
      }));
  } catch {
    // silently fail — panel just shows empty state
  } finally {
    loading.value = false;
  }
});

// ---- Upload modal ----
const showUpload = ref(false);
const uploadSim = ref<any>(null);

function openUpload(sim: SimRow) {
  const companyId = sim.companyID;
  const simName = sanitize(sim.simulationName);
  const base = (s: string) =>
    companyId && simName
      ? `https://tiemaccorporation.com/ids/Submodel/${s}_${companyId}_${simName}`
      : null;
  uploadSim.value = {
    name: sim.name,
    machinerySmId:   base('HandoverDocumentation'),
    processAreaSmId: base('HandoverDocumentationPA'),
    maintenanceSmId: base('Maintenance'),
    uploadedBy:      keycloak?.tokenParsed?.preferred_username || keycloak?.tokenParsed?.email || '',
    skuList:         sim.skuList,
    companyId,
    simName,
  };
  showUpload.value = true;
}

// ---- View modal ----
const showView = ref(false);
const viewSim = ref<any>(null);
const canApproveAi = ref(false);

async function openView(sim: SimRow) {
  const companyId = sim.companyID;
  const simName = sanitize(sim.simulationName);
  const base = (s: string) =>
    companyId && simName
      ? `https://tiemaccorporation.com/ids/Submodel/${s}_${companyId}_${simName}`
      : null;
  viewSim.value = {
    name: sim.name,
    machinerySmId:   base('HandoverDocumentation'),
    processAreaSmId: base('HandoverDocumentationPA'),
    maintenanceSmId: base('Maintenance'),
    skuList:         sim.skuList,
    companyId,
    simName,
  };
  canApproveAi.value = false;
  showView.value = true;
  if (!sim.companyID) return;
  try {
    const ctx = await tenantApi.getContext(sim.companyID);
    canApproveAi.value = ctx?.role === 'tenant_admin' || ctx?.permissions?.canManageUsers === true;
  } catch {
    canApproveAi.value = false;
  }
}
</script>
