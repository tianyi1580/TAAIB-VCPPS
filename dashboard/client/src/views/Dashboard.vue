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

    <!-- AAS Shell Browser -->
    <div class="card cards w-full px-6 py-4">
      <h2 class="text-base font-semibold text-white mb-4">AAS Shell Browser</h2>

      <!-- Simulations Section -->
      <div v-if="currentSimulations.length > 0" class="mb-4">
        <div class="flex items-center gap-2 mb-2">
          <span class="text-xs font-bold tracking-widest uppercase text-gray-400">📦 Simulations</span>
        </div>
        <div
          v-for="sim in currentSimulations"
          :key="'aas-group-' + sim.id"
          class="mb-2 ml-2"
        >
          <button
            class="flex items-center gap-2 text-sm font-medium text-gray-300 hover:text-white w-full text-left py-1"
            @click="toggleAasGroup(sim.id)"
          >
            <span class="text-gray-500">{{ openAasGroup === sim.id ? '▾' : '›' }}</span>
            {{ sim.name }}
            <span :class="[
              'ml-auto text-xs px-1.5 py-0.5 rounded-full',
              sim.status === 'running' ? 'bg-green-900 text-green-300' :
              sim.status === 'completed' ? 'bg-blue-900 text-blue-300' : 'bg-red-900 text-red-300'
            ]">{{ sim.status }}</span>
          </button>
          <div v-if="openAasGroup === sim.id && sim.aasLinks" class="ml-4 flex flex-col gap-1 mt-1">
            <a
              v-for="link in sim.aasLinks"
              :key="link.label"
              :href="link.url"
              target="_blank"
              rel="noopener"
              class="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-gray-800 border border-gray-700 text-xs text-gray-300 hover:bg-gray-700 hover:text-white"
            >
              {{ link.label }}
            </a>
          </div>
        </div>
      </div>

      <!-- Legacy Simulations Section -->
      <div v-if="legacySimulations.length > 0" class="mb-4">
        <div class="flex items-center gap-2 mb-2">
          <span class="text-xs font-bold tracking-widest uppercase text-gray-400">📁 Legacy Simulations</span>
        </div>
        <div
          v-for="sim in legacySimulations"
          :key="'legacy-group-' + sim.id"
          class="mb-2 ml-2"
        >
          <button
            class="flex items-center gap-2 text-sm font-medium text-gray-500 hover:text-gray-300 w-full text-left py-1"
            @click="toggleAasGroup(sim.id)"
          >
            <span class="text-gray-600">{{ openAasGroup === sim.id ? '▾' : '›' }}</span>
            {{ sim.name }}
            <span class="ml-auto text-xs px-1.5 py-0.5 rounded-full bg-gray-800 text-gray-400">legacy</span>
          </button>
          <div v-if="openAasGroup === sim.id && sim.aasLinks" class="ml-4 flex flex-col gap-1 mt-1">
            <a
              v-for="link in sim.aasLinks"
              :key="link.label"
              :href="link.url"
              target="_blank"
              rel="noopener"
              class="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-gray-800 border border-gray-700 text-xs text-gray-400 hover:bg-gray-700 hover:text-white"
            >
              {{ link.label }}
            </a>
          </div>
        </div>
      </div>

      <!-- Company & Users Section -->
      <div class="mb-2">
        <div class="flex items-center gap-2 mb-2">
          <span class="text-xs font-bold tracking-widest uppercase text-gray-400">🏢 Company &amp; Users</span>
        </div>
        <div class="ml-2 flex flex-wrap gap-2">
          <a
            v-if="companyAasUrl"
            :href="companyAasUrl"
            target="_blank"
            rel="noopener"
            class="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-gray-800 border border-gray-700 text-xs text-gray-300 hover:bg-gray-700 hover:text-white"
          >
            Company AAS
          </a>
          <a
            v-if="userAasUrl"
            :href="userAasUrl"
            target="_blank"
            rel="noopener"
            class="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-gray-800 border border-gray-700 text-xs text-gray-300 hover:bg-gray-700 hover:text-white"
          >
            User AAS
          </a>
        </div>
      </div>
    </div>

    <!-- Recent Simulations Table -->
    <div class="card cards tableCards w-full">
      <h2 class="text-xl font-semibold text-white mb-4">Recent Simulations</h2>
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs text-gray-300">
        <div>
          <span v-if="recentTotal > 0">
            Showing {{ recentFrom }}–{{ recentTo }} of {{ recentTotal }}
          </span>
          <span v-else>No simulations yet.</span>
        </div>
        <div class="flex items-center gap-2">
          <label class="flex items-center gap-2">
            <span class="text-gray-400">Rows</span>
            <select
              v-model.number="recentPageSize"
              class="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-gray-200"
              @change="onRecentPageSizeChange"
            >
              <option :value="10">10</option>
              <option :value="25">25</option>
              <option :value="50">50</option>
            </select>
          </label>
          <button
            class="px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
            :disabled="recentPage <= 1 || isRecentLoading"
            @click="setRecentPage(recentPage - 1)"
          >Prev</button>
          <span class="text-gray-400">Page {{ recentPage }}</span>
          <button
            class="px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
            :disabled="recentTo >= recentTotal || isRecentLoading"
            @click="setRecentPage(recentPage + 1)"
          >Next</button>
        </div>
      </div>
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
              <th scope="col" class="font-bold">AAS Shells</th>
            </tr>
          </thead>
          <tbody class="divide-y table-container">
          <tr
              v-for="simulation in currentSimulations"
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
              <!-- Actions — stop row click so only the buttons fire -->
              <td @click.stop>
                <div class="flex items-center gap-2 flex-nowrap">
                  <button
                    v-if="simulation.aasLinks?.length"
                    type="button"
                    class="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md bg-[#ECBE41] text-black hover:bg-[#f0c95a] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ECBE41]/60"
                    :aria-expanded="openAasMenu === simulation.id"
                    aria-haspopup="menu"
                    title="Open related AAS shells in BaSyx"
                    @click="toggleAasMenu(simulation.id, simulation.aasLinks, $event, simulation.name)"
                  >
                    AAS
                    <svg class="h-3 w-3 opacity-80" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                      <path fill-rule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clip-rule="evenodd" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    @click="openVcppsPortal(simulation.simulationSMID, simulation.companyID)"
                    class="px-2 py-1 text-xs font-medium rounded bg-blue-700 hover:bg-blue-600 text-white"
                    title="Open this simulation in vCPPS (Node-RED)"
                  >
                    vCPPS
                  </button>
                  <button
                    v-if="!simulation.isLegacy"
                    type="button"
                    @click="openUploadModal(simulation)"
                    class="px-2 py-1 text-xs font-medium rounded bg-orange-600 text-white hover:bg-orange-700"
                    title="Upload document to this simulation"
                  >
                    Upload Doc
                  </button>
                  <button
                    v-if="!simulation.isLegacy"
                    type="button"
                    @click="openViewModal(simulation)"
                    class="px-2 py-1 text-xs font-medium rounded bg-gray-600 text-white hover:bg-gray-500"
                    title="View documents for this simulation"
                  >
                    View Docs
                  </button>
                  <button
                    v-if="!simulation.isLegacy"
                    type="button"
                    @click="openDeleteConfirm(simulation)"
                    class="px-2 py-1 text-xs font-medium rounded bg-red-800 text-white hover:bg-red-700 disabled:opacity-50"
                    :disabled="deletingSimulationSMID === simulation.simulationSMID"
                    title="Delete simulation, all vCPPS instances, and BaSyx resources"
                  >
                    {{ deletingSimulationSMID === simulation.simulationSMID ? 'Deleting…' : 'Delete' }}
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Legacy simulations (vCPPS-only records — no SimulationHistory row) -->
    <div v-if="legacySimulations.length > 0" class="card cards tableCards w-full">
      <h2 class="text-xl font-semibold text-white mb-2">Legacy Simulations</h2>
      <p class="text-sm text-gray-400 mb-4">
        Older runtime-only records (from vCPPS before SimulationHistory migration). Delete removes all matching vCPPS instances and BaSyx resources.
      </p>
      <div class="table-container">
        <table class="table">
          <thead>
            <tr>
              <th scope="col" class="font-bold">Name</th>
              <th scope="col" class="font-bold">Status</th>
              <th scope="col" class="font-bold">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y table-container">
            <tr v-for="simulation in legacySimulations" :key="'legacy-row-' + simulation.simulationSMID">
              <td>{{ simulation.name }}</td>
              <td>
                <span class="px-2 py-1 text-xs font-medium rounded-full bg-gray-800 text-gray-300">
                  {{ simulation.status }}
                </span>
              </td>
              <td @click.stop>
                <div class="flex items-center gap-2 flex-wrap">
                  <button
                    v-if="simulation.aasLinks?.length"
                    type="button"
                    class="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md bg-[#ECBE41] text-black hover:bg-[#f0c95a] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ECBE41]/60"
                    :aria-expanded="openAasMenu === simulation.id"
                    aria-haspopup="menu"
                    title="Open related AAS shells in BaSyx"
                    @click="toggleAasMenu(simulation.id, simulation.aasLinks, $event, simulation.name)"
                  >
                    AAS
                    <svg class="h-3 w-3 opacity-80" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                      <path fill-rule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clip-rule="evenodd" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    @click="openVcppsPortal(simulation.simulationSMID, simulation.companyID)"
                    class="px-2 py-1 text-xs font-medium rounded bg-blue-700 hover:bg-blue-600 text-white"
                    title="Open in vCPPS (Node-RED)"
                  >
                    vCPPS
                  </button>
                  <button
                    type="button"
                    @click="openDeleteConfirm(simulation)"
                    class="px-2 py-1 text-xs font-medium rounded bg-red-800 text-white hover:bg-red-700 disabled:opacity-50"
                    :disabled="deletingSimulationSMID === simulation.simulationSMID"
                    title="Delete legacy simulation and all vCPPS instances"
                  >
                    {{ deletingSimulationSMID === simulation.simulationSMID ? 'Deleting…' : 'Delete' }}
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="canMarkIndustryTemplates" class="card cards tableCards w-full">
      <h2 class="text-xl font-semibold text-white mb-1">Industry starter</h2>
      <p class="text-xs text-gray-400 mb-4">
        Mark a saved simulation as the public dropdown starter. This does not copy it. Customers load it in Create Simulation.
      </p>
      <p v-if="markMessage" class="text-sm mb-3" :class="markError ? 'text-red-400' : 'text-green-400'">
        {{ markMessage }}
      </p>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4 text-sm">
        <label class="flex flex-col gap-1 text-gray-300">
          Simulation
          <select
            v-model="markForm.sourceSimulationId"
            class="bg-gray-800 border border-gray-700 rounded px-2 py-2 text-gray-200"
            @change="onMarkSimulationPicked"
          >
            <option value="">Select a simulation</option>
            <option
              v-for="item in markableSims"
              :key="item.simulationId"
              :value="item.simulationId"
            >
              {{ item.simulationName }}{{ item.isDraft ? ' (draft)' : '' }}{{ item.alreadyMarked ? ' (marked)' : '' }}
            </option>
          </select>
        </label>
        <label class="flex flex-col gap-1 text-gray-300">
          Display name
          <input
            v-model="markForm.displayName"
            class="bg-gray-800 border border-gray-700 rounded px-2 py-2 text-gray-200"
            placeholder="Grain milling"
          />
        </label>
        <label class="flex flex-col gap-1 text-gray-300">
          Template id
          <input
            v-model="markForm.templateId"
            class="bg-gray-800 border border-gray-700 rounded px-2 py-2 text-gray-200"
            placeholder="tpl_grain_milling"
          />
        </label>
        <label class="flex flex-col gap-1 text-gray-300">
          Summary
          <input
            v-model="markForm.summary"
            class="bg-gray-800 border border-gray-700 rounded px-2 py-2 text-gray-200"
            placeholder="Starter for signup dropdown"
          />
        </label>
      </div>
      <label class="flex items-center gap-2 text-sm text-gray-300 mb-4 cursor-pointer select-none">
        <input v-model="markForm.active" type="checkbox" class="rounded border-gray-600" />
        Active in public dropdown
      </label>
      <p v-if="selectedMarkable?.isDraft" class="text-xs text-amber-300 mb-3">
        Drafts are listed for visibility. Save/submit the simulation before marking it as a starter.
      </p>
      <button
        class="px-3 py-1.5 rounded bg-[#eabd58] text-black hover:bg-yellow-400 text-xs font-medium disabled:opacity-60"
        :disabled="markSaving || !markForm.sourceSimulationId || !markForm.displayName || selectedMarkable?.isDraft"
        @click="saveIndustryStarter"
      >
        {{ markSaving ? 'Saving…' : 'Save as industry starter' }}
      </button>

      <div v-if="markedTemplates.length" class="mt-6">
        <h3 class="text-sm font-semibold text-gray-300 mb-2">Currently marked</h3>
        <div class="table-container">
          <table class="table">
            <thead>
              <tr>
                <th class="font-bold">Name</th>
                <th class="font-bold">Template id</th>
                <th class="font-bold">Catalog</th>
                <th class="font-bold">Node-RED</th>
                <th class="font-bold">Actions</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="tpl in markedTemplates" :key="tpl.id">
                <td>{{ tpl.displayName }}</td>
                <td>{{ tpl.templateId }}</td>
                <td>{{ tpl.status }}</td>
                <td>
                  <span :class="tpl.nodeRedConfigured ? 'text-green-400' : 'text-amber-300'">
                    {{ tpl.nodeRedConfigured ? `ready (${tpl.nodeRedRuleCount || 0} rules)` : 'missing Save Final' }}
                  </span>
                </td>
                <td class="flex gap-2">
                  <button
                    v-if="tpl.status === 'active'"
                    class="px-2 py-1 text-xs rounded bg-gray-700 hover:bg-gray-600 text-white"
                    :disabled="markSaving"
                    @click="unmarkIndustryStarter(tpl.id)"
                  >
                    Unmark
                  </button>
                  <button
                    v-else
                    class="px-2 py-1 text-xs rounded bg-[#eabd58] hover:bg-yellow-400 text-black disabled:opacity-50"
                    :disabled="markSaving || !tpl.nodeRedConfigured"
                    :title="tpl.nodeRedConfigured ? '' : 'PLC Logic Save Final is required before this starter can go public'"
                    @click="activateIndustryStarter(tpl.id)"
                  >
                    Activate
                  </button>
                  <button
                    class="px-2 py-1 text-xs rounded bg-red-800 hover:bg-red-700 text-white"
                    :disabled="markSaving"
                    @click="deleteIndustryStarter(tpl)"
                  >
                    Delete
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="text-xs text-gray-400 mt-3">
          Node-RED ready means the source vCPPS has Save Final Configuration (plcLogic). Active starters without that stay hidden from the customer dropdown.
        </p>
      </div>
    </div>

    <div class="card cards tableCards w-full">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 class="text-xl font-semibold text-white">Draft Simulations</h2>
        <button
          class="px-3 py-1.5 rounded bg-[#eabd58] text-black hover:bg-yellow-400 text-xs font-medium disabled:opacity-60 disabled:cursor-not-allowed"
          :disabled="recentSimulations.length === 0"
          @click="openVcppsPortal()"
        >
          Open vCPPS (Node-RED)
        </button>
      </div>
      <div v-if="isDraftLoading" class="text-white">Loading drafts...</div>
      <div v-else-if="draftsTotal === 0" class="text-gray-300">No drafts saved yet.</div>
      <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs text-gray-300">
        <div>Showing {{ draftsFrom }}–{{ draftsTo }} of {{ draftsTotal }}</div>
        <div class="flex items-center gap-2">
          <label class="flex items-center gap-2">
            <span class="text-gray-400">Rows</span>
            <select
              v-model.number="draftsPageSize"
              class="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-gray-200"
              @change="onDraftsPageSizeChange"
            >
              <option :value="10">10</option>
              <option :value="25">25</option>
              <option :value="50">50</option>
            </select>
          </label>
          <button
            class="px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
            :disabled="draftsPage <= 1 || isDraftLoading"
            @click="setDraftsPage(draftsPage - 1)"
          >Prev</button>
          <span class="text-gray-400">Page {{ draftsPage }}</span>
          <button
            class="px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
            :disabled="draftsTo >= draftsTotal || isDraftLoading"
            @click="setDraftsPage(draftsPage + 1)"
          >Next</button>
        </div>
      </div>
        <div class="table-container">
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
      </template>
    </div>

  </div>

  <!-- Upload Document Modal -->
  <UploadDocumentModal
    v-if="uploadModalSim"
    :show="showUploadModal"
    :simulation-name="uploadModalSim.name"
    :machinery-sm-id="uploadModalSim.machinerySmId"
    :process-area-sm-id="uploadModalSim.processAreaSmId"
    :maintenance-sm-id="uploadModalSim.maintenanceSmId"
    :uploaded-by="uploadModalSim.uploadedBy"
    :sku-list="uploadModalSim.skuList"
    :company-id="uploadModalSim.companyId"
    :sim-name="uploadModalSim.simName"
    @close="showUploadModal = false"
  />

  <!-- View Documents Modal -->
  <DocumentViewerModal
    v-if="viewModalSim"
    :show="showViewModal"
    :simulation-name="viewModalSim.name"
    :machinery-sm-id="viewModalSim.machinerySmId"
    :process-area-sm-id="viewModalSim.processAreaSmId"
    :maintenance-sm-id="viewModalSim.maintenanceSmId"
    :sku-list="viewModalSim.skuList"
    :company-id="viewModalSim.companyId"
    :sim-name="viewModalSim.simName"
    @close="showViewModal = false"
  />

  <!-- Delete simulation confirm -->
  <div
    v-if="deleteConfirmSim"
    class="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
    @click.self="closeDeleteConfirm"
  >
    <div class="w-full max-w-lg rounded-lg border border-gray-700 bg-gray-900 p-6 shadow-xl text-gray-100">
      <h3 class="text-lg font-semibold text-white mb-2">Delete simulation?</h3>
      <p class="text-sm text-gray-300 mb-3">
        You are about to permanently delete
        <span class="font-medium text-white">{{ deleteConfirmSim.name }}</span>.
      </p>
      <ul class="text-sm text-gray-400 list-disc pl-5 space-y-1 mb-5">
        <li>Simulation configuration in MongoDB (SimulationHistory)</li>
        <li>All vCPPS runtime instances and their history (<code>vcpps</code>, <code>vcpps_states</code>)</li>
        <li>BaSyx shells and simulation-scoped submodels</li>
        <li v-if="canForceDeleteSimulation">Intelligence Layer modeling sessions (when force is enabled)</li>
      </ul>
      <p class="text-xs text-amber-400 mb-3">
        This cannot be undone. Blocked if the simulation is an Industry Starter source, or if an Intelligence Layer session is linked (unless force is enabled).
      </p>
      <label
        v-if="canForceDeleteSimulation"
        class="flex items-start gap-2 text-sm text-amber-200 mb-4 cursor-pointer"
      >
        <input v-model="forceDeleteIntelligence" type="checkbox" class="mt-1" />
        <span>
          <strong>Force delete (platform admin):</strong> also remove linked Intelligence Layer sessions, then delete Mongo / BaSyx / vCPPS as usual.
        </span>
      </label>
      <p v-if="deleteError" class="text-sm text-red-400 mb-4">{{ deleteError }}</p>
      <div class="flex justify-end gap-3">
        <button
          class="px-4 py-2 text-sm rounded bg-gray-700 hover:bg-gray-600"
          :disabled="!!deletingSimulationSMID"
          @click="closeDeleteConfirm"
        >
          Cancel
        </button>
        <button
          class="px-4 py-2 text-sm rounded bg-red-700 hover:bg-red-600 disabled:opacity-50"
          :disabled="!!deletingSimulationSMID"
          @click="confirmDeleteSimulation"
        >
          {{ deletingSimulationSMID ? 'Deleting…' : (forceDeleteIntelligence ? 'Force delete permanently' : 'Delete permanently') }}
        </button>
      </div>
    </div>
  </div>

  <Teleport to="body">
    <div
      v-if="openAasMenu != null"
      class="fixed z-[9999] rounded-lg border border-[#9d6843]/70 bg-[#1a1614] shadow-2xl text-sm overflow-hidden"
      :style="aasMenuStyle"
      role="menu"
      aria-label="AAS shell links"
      @click.stop
    >
      <div class="px-3 py-2 border-b border-gray-700/80 bg-[#2B2623]">
        <p class="text-[10px] uppercase tracking-wider text-[#ECBE41] font-semibold">AAS Shells</p>
        <p v-if="aasMenuTitle" class="text-xs text-gray-400 truncate mt-0.5" :title="aasMenuTitle">{{ aasMenuTitle }}</p>
      </div>
      <a
        v-for="link in openAasLinks"
        :key="link.label"
        :href="link.url"
        target="_blank"
        rel="noopener noreferrer"
        role="menuitem"
        class="flex items-center gap-2.5 px-3 py-2.5 text-gray-200 hover:bg-[#9d6843]/35 hover:text-white transition-colors border-b border-gray-800/80 last:border-0"
      >
        <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#ECBE41]/15 text-[9px] font-bold text-[#ECBE41]">AAS</span>
        <span class="flex-1 leading-snug">{{ link.label }}</span>
        <svg class="h-3.5 w-3.5 shrink-0 text-gray-500" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M5 5a1 1 0 011-1h4.5a.75.75 0 010 1.5H7.56l6.47 6.47a.75.75 0 11-1.06 1.06L6.5 6.56V10.5a.75.75 0 01-1.5 0V5z" />
          <path d="M13.25 4.25A.75.75 0 0114 3.5h2.25a.75.75 0 01.75.75V6.5a.75.75 0 01-1.5 0V5.81l-5.47 5.47a.75.75 0 11-1.06-1.06L14.19 4.75H13.25a.75.75 0 01-.75-.75z" />
        </svg>
      </a>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import {ref, onMounted, onUnmounted, inject, computed} from 'vue';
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
import UploadDocumentModal from '@/components/UploadDocumentModal.vue';
import DocumentViewerModal from '@/components/DocumentViewerModal.vue';
import { buildPreprocessingPortalUrl } from '@/utils/preprocessingPortal';
import { tenantApi } from '@/api/subscriptionApi';
import { isFullPlatformAdmin } from '@/config/subscriptionFeature';

const router = useRouter();

const keycloak = inject("$keycloak") as any;
const canForceDeleteSimulation = isFullPlatformAdmin();
const forceDeleteIntelligence = ref(false);

// ---- AAS deep-link helpers ----

type AasLink = { label: string; url: string };

const openAasMenu = ref<string | number | null>(null);
const openAasLinks = ref<AasLink[]>([]);
const aasMenuTitle = ref('');
const aasMenuStyle = ref<Record<string, string>>({ top: '0px', left: '0px', width: '240px' });
const openAasGroup = ref<number | null>(null);

function toggleAasGroup(id: number) {
  openAasGroup.value = openAasGroup.value === id ? null : id;
}

function closeAasMenu() {
  openAasMenu.value = null;
  openAasLinks.value = [];
  aasMenuTitle.value = '';
}

function toggleAasMenu(
  id: string | number,
  links: AasLink[] | null | undefined,
  event: MouseEvent,
  title = '',
) {
  event.stopPropagation();
  event.preventDefault();
  if (openAasMenu.value === id) {
    closeAasMenu();
    return;
  }
  const items = Array.isArray(links) ? links : [];
  if (!items.length) return;

  const btn = event.currentTarget as HTMLElement | null;
  if (!btn) return;
  const rect = btn.getBoundingClientRect();
  const menuWidth = 240;
  const estimatedHeight = 36 + items.length * 42 + 8;
  let top = rect.bottom + 6;
  let left = rect.left;
  if (left + menuWidth > window.innerWidth - 8) {
    left = Math.max(8, rect.right - menuWidth);
  }
  if (left < 8) left = 8;
  if (top + estimatedHeight > window.innerHeight - 8) {
    top = Math.max(8, rect.top - estimatedHeight - 6);
  }
  aasMenuStyle.value = {
    top: `${Math.round(top)}px`,
    left: `${Math.round(left)}px`,
    width: `${menuWidth}px`,
  };
  openAasLinks.value = items;
  aasMenuTitle.value = title;
  openAasMenu.value = id;
}

function onDocumentClickCloseAas() {
  closeAasMenu();
}

function onEscapeCloseAas(event: KeyboardEvent) {
  if (event.key === 'Escape') closeAasMenu();
}

function onViewportChangeCloseAas() {
  if (openAasMenu.value != null) closeAasMenu();
}

// Company AAS and User AAS — one each, shown persistently in the dashboard header.
// IDs are computed from localStorage / Keycloak token — no API call needed.
const companyAasUrl = computed(() => {
  const companyId = localStorage.getItem('companyID');
  if (!companyId) return null;
  const id = `https://tiemaccorporation.com/ids/CompanyAAS/${companyId}`;
  return `https://aas.tiemac.com/?aasId=${b64urlEncode(id)}`;
});

const userAasUrl = computed(() => {
  const userId = keycloak?.tokenParsed?.sub;
  if (!userId) return null;
  const id = `https://tiemaccorporation.com/ids/UsersAAS/${userId}`;
  return `https://aas.tiemac.com/?aasId=${b64urlEncode(id)}`;
});

// View Documents modal state
const showViewModal = ref(false);
const viewModalSim = ref<{
  name: string;
  machinerySmId: string | null;
  processAreaSmId: string | null;
  maintenanceSmId: string | null;
  skuList: string[];
  companyId: string;
  simName: string;
} | null>(null);

function openViewModal(sim: any) {
  const ids = resolveSubmodelIds(sim);
  viewModalSim.value = {
    name: sim.name,
    machinerySmId:   ids.machinerySmId,
    processAreaSmId: ids.processAreaSmId,
    maintenanceSmId: ids.maintenanceSmId,
    skuList:         sim.skuList || [],
    companyId:       ids.companyId,
    simName:         ids.simName,
  };
  showViewModal.value = true;
}

// Upload Document modal state
const showUploadModal = ref(false);
const uploadModalSim = ref<{
  name: string;
  machinerySmId: string | null;
  processAreaSmId: string | null;
  maintenanceSmId: string | null;
  uploadedBy: string;
  skuList: string[];
  companyId: string;
  simName: string;
} | null>(null);

// Decode machinarySMID (base64url-encoded Machinery submodel ID) to derive
// all related submodel IDs. This is the source of truth — the IDs were stored
// at simulation creation time and are guaranteed to match what's in BaSyx.
function resolveSubmodelIds(sim: any): {
  machinerySmId: string | null;
  processAreaSmId: string | null;
  maintenanceSmId: string | null;
  companyId: string;
  simName: string;
} {
  const MACHINERY_PREFIX = 'https://tiemaccorporation.com/ids/Submodel/Machinery_';
  const BASE_URL = 'https://tiemaccorporation.com/ids/Submodel/';

  // Try decoding machinarySMID first — most reliable source
  if (sim.machinarySMID) {
    try {
      const b64 = sim.machinarySMID.replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const decoded = atob(padded);
      if (decoded.startsWith(MACHINERY_PREFIX)) {
        const suffix = decoded.slice(MACHINERY_PREFIX.length); // "{companyId}_{simName}"
        // companyID is an alphanumeric MongoDB-style ID with no underscores;
        // simName is sanitized to alphanumeric only — safe to split on first underscore
        const firstUs = suffix.indexOf('_');
        const companyId = firstUs > 0 ? suffix.slice(0, firstUs) : sim.companyID || '';
        const simName   = firstUs > 0 ? suffix.slice(firstUs + 1) : sanitizeString(sim.simulationName);
        return {
          machinerySmId:   `${BASE_URL}HandoverDocumentation_${suffix}`,
          processAreaSmId: `${BASE_URL}HandoverDocumentationPA_${suffix}`,
          maintenanceSmId: `${BASE_URL}Maintenance_${suffix}`,
          companyId,
          simName,
        };
      }
    } catch { /* fall through to companyID fallback */ }
  }

  // Fallback: compute from companyID + simulationName
  const companyId = sim.companyID || '';
  const simName   = sanitizeString(sim.simulationName);
  const base = (suffix: string) =>
    companyId && simName ? `${BASE_URL}${suffix}_${companyId}_${simName}` : null;
  return {
    machinerySmId:   base('HandoverDocumentation'),
    processAreaSmId: base('HandoverDocumentationPA'),
    maintenanceSmId: base('Maintenance'),
    companyId,
    simName,
  };
}

function openUploadModal(sim: any) {
  const ids = resolveSubmodelIds(sim);
  uploadModalSim.value = {
    name: sim.name,
    machinerySmId:   ids.machinerySmId,
    processAreaSmId: ids.processAreaSmId,
    maintenanceSmId: ids.maintenanceSmId,
    uploadedBy:      keycloak?.tokenParsed?.preferred_username || keycloak?.tokenParsed?.email || '',
    skuList:         sim.skuList || [],
    companyId:       ids.companyId,
    simName:         ids.simName,
  };
  showUploadModal.value = true;
}

// Replicates sanitizeString() from CreateSimulation.vue so IDs match exactly
function sanitizeString(str: string): string {
  return (str || '').replace(/[^a-zA-Z0-9]/g, '');
}

function b64urlEncode(str: string): string {
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function openVcppsPortal(simulationSMID?: string, companyID?: string) {
  const userId = keycloak?.tokenParsed?.sub;
  if (!userId) return;

  const preferredSimulationSMID = simulationSMID || recentSimulations.value?.[0]?.simulationSMID || '';
  const preferredCompanyID = companyID || recentSimulations.value?.[0]?.companyID || localStorage.getItem('companyID') || '';
  if (!preferredSimulationSMID || !preferredCompanyID) return;

  try {
    await keycloak.updateToken(30);
  } catch (e) {
    console.warn('[Dashboard] token refresh before vCPPS portal failed', e);
  }

  const url = buildPreprocessingPortalUrl({
    userId,
    simulationSMID: preferredSimulationSMID,
    companyID: preferredCompanyID,
    accessToken: keycloak?.token,
  });
  window.open(url, '_blank');
}

// A simulation is "legacy" if its SMID decodes to the old random-number format
// New format: .../SimulationAAS/companyId_simName
// Old format: .../Simulation/N_N_N_N  (random numeric segments, no "AAS")
function isLegacySmid(smid: string): boolean {
  if (!smid) return false;
  try {
    // Normalise base64url → base64, pad, decode
    const b64 = smid.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const decoded = atob(padded);
    return !decoded.includes('SimulationAAS/');
  } catch {
    return false;
  }
}

// Build the three per-simulation AAS shell links for the BaSyx Web UI
function buildAasLinks(s: any): { label: string; url: string }[] | null {
  const simShellId = s.simulationSMID;
  const companyId  = s.companyID;
  const rawName    = s.simulationName || s.name;
  const BASE = 'https://aas.tiemac.com';

  if (!simShellId) return null;

  // Legacy records had random IDs — only the Simulation Config shell is known
  if (s.isLegacy || isLegacySmid(simShellId) || !companyId || !rawName) {
    return [{ label: 'Simulation Config AAS', url: `${BASE}/?aasId=${simShellId}` }];
  }

  const simName = sanitizeString(rawName);
  const processAASId   = `https://tiemaccorporation.com/ids/ProcessAreaAAS/${companyId}_${simName}`;
  const machineryAASId = `https://tiemaccorporation.com/ids/MachineryAAS/${companyId}_${simName}`;

  return [
    { label: 'Simulation Config AAS', url: `${BASE}/?aasId=${simShellId}` },
    { label: 'Process Area AAS',      url: `${BASE}/?aasId=${b64urlEncode(processAASId)}` },
    { label: 'Machinery AAS',         url: `${BASE}/?aasId=${b64urlEncode(machineryAASId)}` },
  ];
}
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
const currentSimulations = computed(() => recentSimulations.value.filter((s:any) => !s.isLegacy));
const legacySimulations = computed(() => {
  const seen = new Set<string>();
  return recentSimulations.value.filter((s: any) => {
    if (!s.isLegacy) return false;
    const key = s.simulationSMID || s.name;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
});

// Pagination state (server-side)
const isRecentLoading = ref(false);
const recentPage = ref(1);
const recentPageSize = ref(10);
const recentTotal = ref(0);

const draftsPage = ref(1);
const draftsPageSize = ref(10);
const draftsTotal = ref(0);

const recentFrom = computed(() => (recentTotal.value === 0 ? 0 : (recentPage.value - 1) * recentPageSize.value + 1));
const recentTo = computed(() => Math.min(recentTotal.value, recentPage.value * recentPageSize.value));
const draftsFrom = computed(() => (draftsTotal.value === 0 ? 0 : (draftsPage.value - 1) * draftsPageSize.value + 1));
const draftsTo = computed(() => Math.min(draftsTotal.value, draftsPage.value * draftsPageSize.value));


const isLoading = ref(true);
const isDraftLoading = ref(true);
const error = ref(null);

const canMarkIndustryTemplates = ref(false);
const markableSims = ref<any[]>([]);
const markedTemplates = ref<any[]>([]);
const markSaving = ref(false);
const markMessage = ref('');
const markError = ref(false);
const markForm = ref({
  sourceSimulationId: '',
  displayName: '',
  templateId: '',
  summary: '',
  active: true,
});
const selectedMarkable = computed(() =>
  markableSims.value.find((s) => s.simulationId === markForm.value.sourceSimulationId) || null
);

function slugTemplateId(value: string) {
  const slug = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  if (!slug) return '';
  return slug.startsWith('tpl_') ? slug : `tpl_${slug}`;
}

function onMarkSimulationPicked() {
  const item = markableSims.value.find((s) => s.simulationId === markForm.value.sourceSimulationId);
  if (!item) return;
  markForm.value.displayName = item.template?.displayName || item.simulationName || '';
  markForm.value.templateId = item.template?.templateId || slugTemplateId(item.simulationName);
  markForm.value.summary = item.simulationDescription || item.template?.summary || '';
  markForm.value.active = item.template?.status ? item.template.status === 'active' : true;
}

async function loadIndustryMarkPanel() {
  const companyId = localStorage.getItem('companyID');
  if (!companyId) return;
  try {
    const data = await tenantApi.getContext(companyId);
    canMarkIndustryTemplates.value = data?.context?.canMarkIndustryTemplates === true;
    if (!canMarkIndustryTemplates.value) return;
    const [sims, templates] = await Promise.all([
      tenantApi.listTenantMarkableSimulations(companyId),
      tenantApi.listTenantIndustryTemplates(companyId),
    ]);
    markableSims.value = sims?.items || [];
    markedTemplates.value = templates?.templates || [];
  } catch (err) {
    console.warn('Industry starter mark panel unavailable', err);
    canMarkIndustryTemplates.value = false;
  }
}

async function saveIndustryStarter() {
  const companyId = localStorage.getItem('companyID');
  if (!companyId || !markForm.value.sourceSimulationId || !markForm.value.displayName) return;
  markSaving.value = true;
  markMessage.value = '';
  markError.value = false;
  try {
    const res = await tenantApi.markTenantIndustryTemplate({
      companyId,
      sourceSimulationId: markForm.value.sourceSimulationId,
      displayName: markForm.value.displayName,
      templateId: markForm.value.templateId || undefined,
      summary: markForm.value.summary,
      status: markForm.value.active ? 'active' : 'inactive',
    });
    markMessage.value = res?.created
      ? `Marked ${res.template?.templateId} as industry starter.`
      : `Updated ${res.template?.templateId}.`;
    await loadIndustryMarkPanel();
  } catch (err: any) {
    markError.value = true;
    markMessage.value = err?.response?.data?.message || err?.message || 'Could not mark starter.';
  } finally {
    markSaving.value = false;
  }
}

async function activateIndustryStarter(id: string) {
  const companyId = localStorage.getItem('companyID');
  if (!companyId || !id) return;
  markSaving.value = true;
  markMessage.value = '';
  markError.value = false;
  try {
    await tenantApi.updateTenantIndustryTemplate(id, { companyId, status: 'active' });
    markMessage.value = 'Starter activated in the public dropdown.';
    await loadIndustryMarkPanel();
  } catch (err: any) {
    markError.value = true;
    markMessage.value = err?.response?.data?.message || err?.message || 'Could not activate starter.';
  } finally {
    markSaving.value = false;
  }
}

async function unmarkIndustryStarter(id: string) {
  const companyId = localStorage.getItem('companyID');
  if (!companyId || !id) return;
  markSaving.value = true;
  markMessage.value = '';
  markError.value = false;
  try {
    await tenantApi.unmarkTenantIndustryTemplate(id, companyId);
    markMessage.value = 'Starter unmarked.';
    await loadIndustryMarkPanel();
  } catch (err: any) {
    markError.value = true;
    markMessage.value = err?.response?.data?.message || err?.message || 'Could not unmark starter.';
  } finally {
    markSaving.value = false;
  }
}

async function deleteIndustryStarter(tpl: { id: string; templateId?: string; displayName?: string }) {
  const companyId = localStorage.getItem('companyID');
  if (!companyId || !tpl?.id) return;
  const label = tpl.templateId || tpl.displayName || 'this starter';
  if (!window.confirm(`Delete catalog entry ${label}? The simulation itself is not deleted.`)) return;
  markSaving.value = true;
  markMessage.value = '';
  markError.value = false;
  try {
    await tenantApi.deleteTenantIndustryTemplate(tpl.id, companyId);
    markMessage.value = `Deleted catalog entry ${label}.`;
    await loadIndustryMarkPanel();
  } catch (err: any) {
    markError.value = true;
    markMessage.value = err?.response?.data?.message || err?.message || 'Could not delete starter.';
  } finally {
    markSaving.value = false;
  }
}

// API call
const fetchSimulationHistory = async () => {
  try {
    const userID = keycloak.tokenParsed?.sub;
    const companyID = localStorage.getItem("companyID");
    isRecentLoading.value = true;
    isDraftLoading.value = true;

    const authHeaders = { headers: { Authorization: `Bearer ${keycloak.token}` } };

    const [resResult, draftResult] = await Promise.allSettled([
      axios.post('https://client.tiemac.com/api/getsimulations-paged', {
        userID,
        companyID,
        page: recentPage.value,
        pageSize: recentPageSize.value,
        includeLegacyPreview: true
      }, authHeaders),
      axios.post("https://client.tiemac.com/api/getsimulationdrafts-paged", {
        userID,
        companyID,
        page: draftsPage.value,
        pageSize: draftsPageSize.value
      }, authHeaders)
    ]);

    const res = resResult.status === 'fulfilled' ? resResult.value : null;
    const draftRes = draftResult.status === 'fulfilled' ? draftResult.value : null;
    if (resResult.status === 'rejected') {
      console.error('getsimulations-paged failed', resResult.reason);
    }
    if (draftResult.status === 'rejected') {
      console.warn('getsimulationdrafts-paged failed', draftResult.reason);
    }

    // If paged list is empty but company has sims, fall back to company listing
    let payload = res?.data || {};
    if (companyID && !(payload.items || []).length && !(payload.totalCurrent > 0)) {
      try {
        const byCo = await axios.post(
          'https://client.tiemac.com/api/getsimulationsbycompany',
          { companyID },
          authHeaders,
        );
        const list = Array.isArray(byCo?.data) ? byCo.data : (byCo?.data?.simulations || []);
        if (list.length) {
          payload = {
            status: true,
            items: list,
            legacyPreview: [],
            totalCurrent: list.length,
            legacyCount: 0,
            stats: {
              totalSimulations: list.length,
              ongoingSimulations: list.filter((s: any) => s.status === 'running').length,
              finishedSimulations: list.filter((s: any) => s.status === 'completed').length,
            },
          };
        }
      } catch (fallbackErr) {
        console.warn('company simulation fallback failed', fallbackErr);
      }
    }

    const simulations:any[] = payload.items || [];
    const legacyPreview:any[] = payload.legacyPreview || [];

    recentTotal.value = payload.totalCurrent || simulations.length || 0;
    draftsTotal.value = draftRes?.data?.total || 0;
    drafts.value = draftRes?.data?.drafts || [];

    const st = payload.stats || {};
    stats.value = [
      { name: 'Total Simulations', value: String(st.totalSimulations ?? recentTotal.value ?? 0), icon: CogIcon },
      { name: 'Ongoing Simulations', value: st.ongoingSimulations ?? 0, icon: CubeIcon },
      { name: 'Finished Simulations', value: st.finishedSimulations ?? 0, icon: BuildingOffice2Icon },
      { name: 'Total Simulated Hours', value: "-", icon: ChartBarIcon }
    ];

    // Assuming your backend gives the following keys:
    // name, skuType, startTime, endTime, runningHours, throughput, status
    const recentRows = simulations.map((s:any, index:any) => {
      const row = {
        id:  index,
        name: s.userFriendlyName || s.simulationName || 'Unnamed Simulation',
        skuType: s.skuType || 'N/A',
        startTime: moment(s.createdAt).format("MM/DD/YYYY h:mm A") || 'N/A',
        endTime: s.endTime || 'N/A',
        runningHours: s.runningHours || '0',
        throughput: s.throughput || '0/day',
        status: s.status || 'running',
        icon: getStatusIcon("running"),
        smid: s.simulationSMID || '',
        // raw fields needed for AAS link computation
        simulationSMID: s.simulationSMID || '',
        simulationName: s.simulationName || s.userFriendlyName || '',
        simulationId: s._id ? String(s._id) : '',
        companyID: s.companyID || s.companyId || '',
        machinarySMID: s.machinarySMID || '',
        isLegacy: s._isLegacy === true,
        // SKU list used by BOM upload modal — simulationData stores the full skuTypes array
        skuList: Array.isArray(s.simulationData)
          ? s.simulationData.map((sku: any) => sku.id || sku.name).filter(Boolean)
          : [],
        aasLinks: null as any,
      };
      row.aasLinks = buildAasLinks(row);
      return row;
    });
    // Keep legacy sims visible in the AAS browser sections without loading the full history.
    const recentSmids = new Set(recentRows.map((row) => row.simulationSMID).filter(Boolean));
    const legacyRows = legacyPreview
      .filter((s: any) => s.simulationSMID && !recentSmids.has(s.simulationSMID))
      .map((s:any, index:any) => {
      const row = {
        id:  100000 + index,
        name: s.userFriendlyName || s.simulationName || 'Unnamed Simulation',
        skuType: s.skuType || 'N/A',
        startTime: s.createdAt ? moment(s.createdAt).format("MM/DD/YYYY h:mm A") : 'N/A',
        endTime: s.endTime || 'N/A',
        runningHours: s.runningHours || '0',
        throughput: s.throughput || '0/day',
        status: s.status || 'legacy',
        icon: getStatusIcon(s.status || 'stopped'),
        smid: s.simulationSMID || '',
        simulationSMID: s.simulationSMID || '',
        simulationName: s.simulationName || s.userFriendlyName || '',
        companyID: s.companyID || s.companyId || '',
        machinarySMID: s.machinarySMID || '',
        isLegacy: true,
        skuList: Array.isArray(s.simulationData)
          ? s.simulationData.map((sku: any) => sku.id || sku.name).filter(Boolean)
          : [],
        aasLinks: null as any,
      };
      row.aasLinks = buildAasLinks(row);
      return row;
    });

    recentSimulations.value = [...recentRows, ...legacyRows];
  } catch (err) {

    console.error(err);
  } finally {
    isLoading.value = false;
    isRecentLoading.value = false;
    isDraftLoading.value = false;
  }
};

function setRecentPage(p: number) {
  recentPage.value = Math.max(1, p);
  fetchSimulationHistory();
}
function setDraftsPage(p: number) {
  draftsPage.value = Math.max(1, p);
  fetchSimulationHistory();
}
function onRecentPageSizeChange() {
  recentPage.value = 1;
  fetchSimulationHistory();
}
function onDraftsPageSizeChange() {
  draftsPage.value = 1;
  fetchSimulationHistory();
}

const deleteDraft = async (draftId: string) => {
  try {
    const userID = keycloak.tokenParsed?.sub;
    const companyID = localStorage.getItem("companyID");
    await axios.post("https://client.tiemac.com/api/deletesimulationdraft", {draftId, userID, companyID});
    drafts.value = drafts.value.filter((item) => item._id !== draftId);
    // Refresh counts/page after deletion
    if (drafts.value.length === 0 && draftsPage.value > 1) draftsPage.value -= 1;
    fetchSimulationHistory();
  } catch (err) {
    console.error(err);
  }
};

const deleteConfirmSim = ref<{ name: string; simulationSMID: string; companyID?: string } | null>(null);
const deleteError = ref('');
const deletingSimulationSMID = ref('');

function openDeleteConfirm(sim: { name: string; simulationSMID: string; companyID?: string }) {
  deleteError.value = '';
  forceDeleteIntelligence.value = false;
  deleteConfirmSim.value = {
    name: sim.name,
    simulationSMID: sim.simulationSMID,
    companyID: sim.companyID,
  };
}

function closeDeleteConfirm() {
  if (deletingSimulationSMID.value) return;
  deleteConfirmSim.value = null;
  deleteError.value = '';
  forceDeleteIntelligence.value = false;
}

async function confirmDeleteSimulation() {
  if (!deleteConfirmSim.value) return;
  const userID = keycloak.tokenParsed?.sub;
  const companyID = deleteConfirmSim.value.companyID || localStorage.getItem('companyID');
  const simulationSMID = deleteConfirmSim.value.simulationSMID;
  if (!simulationSMID || !companyID) {
    deleteError.value = 'Missing simulation or company context.';
    return;
  }

  deletingSimulationSMID.value = simulationSMID;
  deleteError.value = '';
  try {
    const res = await axios.post(
      'https://client.tiemac.com/api/deletesimulation',
      {
        simulationSMID,
        userID,
        companyID,
        force: !!(canForceDeleteSimulation && forceDeleteIntelligence.value),
      },
      { headers: { Authorization: `Bearer ${keycloak.token}` } },
    );
    if (!res.data?.deleted) {
      deleteError.value = res.data?.message || 'Simulation was not deleted.';
      return;
    }
    deleteConfirmSim.value = null;
    deleteError.value = '';
    forceDeleteIntelligence.value = false;
    if (currentSimulations.value.length === 1 && recentPage.value > 1) {
      recentPage.value -= 1;
    }
    await fetchSimulationHistory();
  } catch (err: any) {
    const reason = err?.response?.data?.reason;
    const msg = err?.response?.data?.message
      || err?.message
      || 'Delete failed.';
    if (reason === 'industry_starter_source') {
      deleteError.value = `${msg} Force delete does not bypass this — unmark the Industry Starter first.`;
    } else if (reason === 'intelligence_layer_linked' && canForceDeleteSimulation) {
      deleteError.value = `${msg} Enable “Force delete” above and try again.`;
    } else {
      deleteError.value = msg;
    }
  } finally {
    deletingSimulationSMID.value = '';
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

onMounted(() => {
  fetchSimulationHistory();
  loadIndustryMarkPanel();
  document.addEventListener('click', onDocumentClickCloseAas);
  document.addEventListener('keydown', onEscapeCloseAas);
  window.addEventListener('resize', onViewportChangeCloseAas);
  window.addEventListener('scroll', onViewportChangeCloseAas, true);
  // Note: openAasGroup intentionally stays open on outside click (better UX for browsing shells)
});

onUnmounted(() => {
  document.removeEventListener('click', onDocumentClickCloseAas);
  document.removeEventListener('keydown', onEscapeCloseAas);
  window.removeEventListener('resize', onViewportChangeCloseAas);
  window.removeEventListener('scroll', onViewportChangeCloseAas, true);
});

</script>
