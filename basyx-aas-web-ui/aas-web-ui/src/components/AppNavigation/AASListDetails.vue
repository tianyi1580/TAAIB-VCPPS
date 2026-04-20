<template>
  <v-container class="pa-0" fluid>
    <v-sheet>
      <v-divider v-if="!singleAas && !isMobile" />
      <v-card-title class="bg-detailsHeader px-1 py-0 d-flex align-center" style="height: 32px">
        <!-- AAS Status -->
        <div
          v-if="
            !isMobile &&
              singleAas &&
              assetAdministrationShellData.status &&
              assetAdministrationShellData.status.trim() !== ''
          "
          class="text-body-small px-1"
        >
          <v-tooltip
            v-if="
              assetAdministrationShellData.status && assetAdministrationShellData.status === 'offline'
            "
            :text="'AAS status ' + assetAdministrationShellData.status"
          >
            <template #activator="{ props }">
              <v-icon v-bind="props" class="text-error" size="small"> mdi-cloud-off-outline </v-icon>
            </template>
          </v-tooltip>
        </div>
        <!-- Last Sync -->
        <div class="text-body-small ml-1">
          <v-icon class="text-body-small" size="small">mdi-autorenew</v-icon>
          <span
            class="text-body-small ml-1"
            :class="
              assetAdministrationShellData?.timestamp === 'no sync'
                ? 'text-error'
                : 'text-subtitleText'
            "
          >
            {{ assetAdministrationShellData.timestamp }}
          </span>
        </div>
        <v-spacer v-if="isMobile || singleAas" />
        <!-- Jump to Submodel List on mobile -->
        <v-btn
          v-if="isMobile"
          append-icon="mdi-chevron-right"
          border
          color="primary"
          density="compact"
          text="Submodels"
          variant="tonal"
          @click="gotoSubmodelList()"
        />
        <!-- Download AAS on Desktop -->
        <v-tooltip location="end" :open-delay="600">
          <template #activator="{ props }">
            <v-btn
              v-if="singleAas && !isMobile"
              v-bind="props"
              append-icon="mdi-download"
              border
              color="primary"
              density="compact"
              text="Download"
              variant="tonal"
              @click="openDownloadDialog(assetAdministrationShellData)"
            />
          </template>
          <span>Download Asset Administration Shell as .aasx file</span>
        </v-tooltip>
        <!-- Upload Document (TAAIB Document Hub) -->
        <v-tooltip location="end" :open-delay="600">
          <template #activator="{ props }">
            <v-btn
              v-if="singleAas && !isMobile"
              v-bind="props"
              append-icon="mdi-file-upload-outline"
              border
              class="ml-1"
              color="warning"
              density="compact"
              text="Upload Doc"
              variant="tonal"
              @click="uploadDocDialog = true"
            />
          </template>
          <span>Upload a document to this AAS via TAAIB Document Hub</span>
        </v-tooltip>
      </v-card-title>
      <v-divider />
      <v-card-text class="bg-detailsCard pa-0" style="overflow-y: auto" :style="{ height: detailsListHeight }">
        <!-- Asset Information -->
        <!-- 1) AssetInformation is mandatory for an AssetAdministrationShell -->
        <!-- 2) Minimal (empty) AssetInformation (generated with aas4j) will be { assetKind: null } -->
        <AssetInformation
          v-if="assetInformation?.assetKind && Object.keys(assetInformation).length > 1"
          :asset-object="assetInformation"
        />
        <v-divider
          v-if="assetInformation?.assetKind && Object.keys(assetInformation).length > 1"
          thickness="2"
        />
        <!-- AAS Details -->
        <v-list v-if="assetAdministrationShellData" class="bg-detailsCard" lines="one" nav>
          <!-- AAS Identification -->
          <IdentificationElement
            :identification-object="assetAdministrationShellData"
            :v-chip-content="
              getKeyTypeAbbreviation(assetAdministrationShellData.modelType)
            "
          />
          <!-- AAS Administrative Information-->
          <v-divider v-if="assetAdministrationShellData?.administration" />
          <AdministrativeInformationElement
            v-if="assetAdministrationShellData.administration"
            :administrative-information-object="assetAdministrationShellData.administration"
            :administrative-information-title="'Administrative Information'"
            :background-color="'detailsCard'"
            :small="false"
          />
          <v-divider
            v-if="
              assetAdministrationShellData.displayName &&
                assetAdministrationShellData.displayName.length > 0
            "
            class="mt-2"
          />
          <!-- AAS DisplayName -->
          <DisplayNameElement
            v-if="
              assetAdministrationShellData.displayName &&
                assetAdministrationShellData.displayName.length > 0
            "
            :display-name-array="assetAdministrationShellData.displayName"
            :display-name-title="'DisplayName'"
            :small="false"
          />
          <v-divider
            v-if="
              assetAdministrationShellData.description &&
                assetAdministrationShellData.description.length > 0
            "
            class="mt-2"
          />
          <!-- AAS Description -->
          <DescriptionElement
            v-if="
              assetAdministrationShellData.description &&
                assetAdministrationShellData.description.length > 0
            "
            :description-array="assetAdministrationShellData.description"
            :description-title="'Description'"
            :small="false"
          />
        </v-list>
      </v-card-text>
    </v-sheet>
  </v-container>
  <!-- Dialog for downloading AAS -->
  <DownloadAAS v-model="downloadAASDialog" :aas="aasToDownload" />

  <!-- TAAIB Document Hub Upload Dialog -->
  <v-dialog v-model="uploadDocDialog" max-width="560" persistent>
    <v-card class="pa-4" color="surface">
      <v-card-title class="d-flex justify-space-between align-center pb-2">
        <span class="text-h6">Upload Document</span>
        <v-btn density="compact" icon="mdi-close" variant="text" @click="closeUploadDialog" />
      </v-card-title>

      <!-- Read-only target path -->
      <v-card-text class="pb-0">
        <v-alert class="mb-4 text-body-2" density="compact" type="info" variant="tonal">
          Target: <strong>{{ assetAdministrationShellData.idShort || assetAdministrationShellData.id }}</strong>
        </v-alert>

        <v-row dense>
          <!-- Document Type -->
          <v-col cols="6">
            <v-select
              v-model="uploadDocType"
              density="compact"
              item-title="label"
              item-value="value"
              :items="UPLOAD_DOC_TYPES"
              label="Document Type *"
              variant="outlined"
              @update:model-value="autoSetUploadTarget"
            />
          </v-col>
          <!-- Target -->
          <v-col cols="6">
            <v-select
              v-model="uploadTarget"
              density="compact"
              item-title="label"
              item-value="value"
              :items="availableUploadTargets"
              label="Upload Target *"
              variant="outlined"
            />
          </v-col>
          <!-- Title -->
          <v-col cols="6">
            <v-text-field v-model="uploadTitle" density="compact" label="Document Title *" variant="outlined" />
          </v-col>
          <!-- Version -->
          <v-col cols="6">
            <v-text-field
              v-model="uploadVersion"
              density="compact"
              label="Revision / Version"
              placeholder="e.g. v1.0"
              variant="outlined"
            />
          </v-col>
          <!-- Effective Date -->
          <v-col cols="6">
            <v-text-field
              v-model="uploadEffectiveDate"
              density="compact"
              label="Effective Date"
              type="date"
              variant="outlined"
            />
          </v-col>
          <!-- Vendor -->
          <v-col cols="6">
            <v-text-field
              v-model="uploadVendor"
              density="compact"
              label="Vendor / Source"
              placeholder="e.g. Siemens"
              variant="outlined"
            />
          </v-col>
          <!-- Description -->
          <v-col cols="12">
            <v-textarea
              v-model="uploadDescription"
              auto-grow
              density="compact"
              label="Description"
              rows="2"
              variant="outlined"
            />
          </v-col>
          <!-- Tags -->
          <v-col cols="12">
            <v-text-field
              v-model="uploadTags"
              density="compact"
              label="Tags (comma-separated)"
              placeholder="e.g. safety, inspection"
              variant="outlined"
            />
          </v-col>
          <!-- File picker -->
          <v-col cols="12">
            <v-file-input
              v-model="uploadFile"
              accept="application/pdf,image/*,.xlsx,.docx,.xls,.doc,.dwg,.dxf,.step,.stp,.stl"
              density="compact"
              :hint="uploadFile ? uploadFile.name + ' · ' + formatUploadSize(uploadFile.size) : ''"
              label="File *"
              persistent-hint
              prepend-icon="mdi-paperclip"
              variant="outlined"
            />
          </v-col>
        </v-row>

        <v-alert v-if="uploadError" class="mt-2" density="compact" type="error">{{ uploadError }}</v-alert>
        <v-alert v-if="uploadSuccess" class="mt-2" density="compact" type="success">{{ uploadSuccess }}</v-alert>
      </v-card-text>

      <v-card-actions class="pt-0">
        <v-spacer />
        <v-btn variant="text" @click="closeUploadDialog">Cancel</v-btn>
        <v-btn
          color="warning"
          :disabled="!uploadDocType || !uploadTitle || !uploadFile || !resolvedUploadSubmodelId"
          :loading="uploadInProgress"
          variant="tonal"
          @click="submitUpload"
        >
          Upload
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script lang="ts" setup>
  import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useAASHandling } from '@/composables/AAS/AASHandling'
  import { useAASRepositoryClient } from '@/composables/Client/AASRepositoryClient'
  import { useAASStore } from '@/store/AASDataStore'
  import { useEnvStore } from '@/store/EnvironmentStore'
  import { useInfrastructureStore } from '@/store/InfrastructureStore'
  import { useNavigationStore } from '@/store/NavigationStore'
  import { extractEndpointHref } from '@/utils/AAS/DescriptorUtils'
  import { getKeyTypeAbbreviation } from '@/utils/AAS/KeyTypesUtil'

  // Vue Router
  const route = useRoute()
  const router = useRouter()

  // Composables
  const { fetchAssetInformation } = useAASRepositoryClient()
  const { aasIsAvailableById, fetchAas } = useAASHandling()

  // Stores
  const navigationStore = useNavigationStore()
  const aasStore = useAASStore()
  const envStore = useEnvStore()
  const infrastructureStore = useInfrastructureStore()

  // Data
  const assetAdministrationShellData = ref({} as any | null)
  const assetInformation = ref({} as any | null)
  const autoSyncInterval = ref<number | undefined>(undefined)
  const statusCheckInterval = ref<number | undefined>(undefined)
  const downloadAASDialog = ref(false) // Variable to store if the DownloadAAS Dialog should be shown
  const aasToDownload = ref({}) // Variable to store the AAS to be downloaded

  // TAAIB Document Hub upload state
  const TAAIB_API = 'https://client.tiemac.com/api'
  const TIEMAC_SM_BASE = 'https://tiemaccorporation.com/ids/Submodel'

  const UPLOAD_DOC_TYPES = [
    { label: 'Operating Manual', value: 'OperatingManual', route: 'handover', defaultTarget: 'machinery' },
    { label: 'Safety Data Sheet', value: 'SafetyDataSheet', route: 'handover', defaultTarget: 'machinery' },
    { label: 'Certification', value: 'Certifications', route: 'handover', defaultTarget: 'machinery' },
    { label: 'Drawing / CAD', value: 'Drawings', route: 'handover', defaultTarget: 'machinery' },
    { label: 'SOP', value: 'SOP', route: 'handover', defaultTarget: 'machinery' },
    { label: 'Maintenance', value: 'MaintenanceDoc', route: 'maintenance', defaultTarget: 'machinery' },
    { label: 'BOM', value: 'BOMSourceFile', route: 'bom', defaultTarget: 'machinery' },
    { label: 'Vendor Manual', value: 'VendorManual', route: 'handover', defaultTarget: 'machinery' },
    { label: 'Other', value: 'Other', route: 'handover', defaultTarget: 'machinery' },
  ]

  const uploadDocDialog = ref(false)
  const uploadDocType = ref('')
  const uploadTarget = ref<'machinery' | 'processArea'>('machinery')
  const uploadTitle = ref('')
  const uploadVersion = ref('')
  const uploadEffectiveDate = ref('')
  const uploadVendor = ref('')
  const uploadDescription = ref('')
  const uploadTags = ref('')
  const uploadFile = ref<File | null>(null)
  const uploadInProgress = ref(false)
  const uploadError = ref('')
  const uploadSuccess = ref('')

  // Extract companyId + simName from the currently selected AAS id
  // New format: https://tiemaccorporation.com/ids/{Type}/{companyId}_{simName}
  const aasIdParts = computed(() => {
    const id: string = assetAdministrationShellData.value?.id || ''
    const match = id.match(/\/ids\/\w+AAS\/([^_]+)_(.+)$/)
    return match ? { companyId: match[1], simName: match[2] } : null
  })

  const availableUploadTargets = computed(() => {
    const targets = [{ label: 'Machinery AAS', value: 'machinery' }]
    if (aasIdParts.value) targets.push({ label: 'Process Area AAS', value: 'processArea' })
    return targets
  })

  const resolvedUploadSubmodelId = computed(() => {
    const parts = aasIdParts.value
    if (!parts) return null
    const { companyId, simName } = parts
    const type = UPLOAD_DOC_TYPES.find(t => t.value === uploadDocType.value)
    if (!type) return null
    if (type.route === 'maintenance') return `${TIEMAC_SM_BASE}/Maintenance_${companyId}_${simName}`
    if (type.route === 'bom') return `${TIEMAC_SM_BASE}/BOMDocuments_${companyId}_${simName}`
    // handover
    return uploadTarget.value === 'processArea'
      ? `${TIEMAC_SM_BASE}/HandoverDocumentationPA_${companyId}_${simName}`
      : `${TIEMAC_SM_BASE}/HandoverDocumentation_${companyId}_${simName}`
  })

  function autoSetUploadTarget () {
    const type = UPLOAD_DOC_TYPES.find(t => t.value === uploadDocType.value)
    if (type) uploadTarget.value = type.defaultTarget as 'machinery' | 'processArea'
  }

  function formatUploadSize (bytes: number): string {
    if (bytes < 1024) return bytes + ' B'
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
  }

  function closeUploadDialog () {
    uploadDocDialog.value = false
    uploadDocType.value = ''
    uploadTitle.value = ''
    uploadVersion.value = ''
    uploadEffectiveDate.value = ''
    uploadVendor.value = ''
    uploadDescription.value = ''
    uploadTags.value = ''
    uploadFile.value = null
    uploadError.value = ''
    uploadSuccess.value = ''
  }

  async function submitUpload () {
    if (!uploadFile.value || !uploadDocType.value || !uploadTitle.value || !resolvedUploadSubmodelId.value) return
    uploadInProgress.value = true
    uploadError.value = ''
    uploadSuccess.value = ''
    const formData = new FormData()
    formData.append('file', uploadFile.value)
    formData.append('submodelId', resolvedUploadSubmodelId.value)
    formData.append('idShort', uploadDocType.value)
    formData.append('contentType', uploadFile.value.type || 'application/octet-stream')
    formData.append('docTitle', uploadTitle.value)
    formData.append('docVersion', uploadVersion.value)
    formData.append('effectiveDate', uploadEffectiveDate.value)
    formData.append('vendor', uploadVendor.value)
    formData.append('description', uploadDescription.value)
    formData.append('tags', uploadTags.value)
    try {
      await fetch(`${TAAIB_API}/uploaddocument`, { method: 'POST', body: formData })
      uploadSuccess.value = 'Document uploaded successfully.'
      uploadFile.value = null
      uploadDocType.value = ''
      uploadTitle.value = ''
    } catch (error: any) {
      uploadError.value = error?.message || 'Upload failed. Please try again.'
    } finally {
      uploadInProgress.value = false
    }
  }

  // Computed Properties
  const isMobile = computed(() => navigationStore.getIsMobile)
  const singleAas = computed(() => envStore.getSingleAas)
  const selectedAAS = computed(() => aasStore.getSelectedAAS) // Get the selected AAS from Store
  const aasRegistryURL = computed(() => infrastructureStore.getAASRegistryURL) // Get AAS Registry URL from Store
  const aasRepoURL = computed(() => infrastructureStore.getAASRepoURL) // Get the AAS Repository URL from the Store
  const detailsListHeight = computed(() => {
    if (isMobile.value) {
      return singleAas.value
        ? 'calc(100vh - 40px - 64px - 34px)' // Full height - footer - header - details header (divider)
        : 'calc(100vh - 231px - 40px - 64px - 36px - 64px)' // Full height - 4x AAS items - footer - header - details header (divider) - Searchbar
    } else {
      return singleAas.value
        ? 'calc(100vh - 64px - 48px - 40px - 34px)' // Full height - header - collapse button - footer - details header (divider)
        : 'calc(50vh - 40px - 48px - 33px)' // Half height - footer - collapse button - details header (divider)
    }
  })
  const autoSync = computed(() => navigationStore.getAutoSync)
  const statusCheck = computed(() => navigationStore.getStatusCheck)

  // Watchers
  watch(
    () => aasRegistryURL.value,
    async () => {
      initializeView()
    },
  )

  watch(
    () => aasRepoURL.value,
    async () => {
      initializeView()
    },
  )

  watch(
    () => selectedAAS.value,
    async () => {
      window.clearInterval(autoSyncInterval.value) // clear old interval
      if (autoSync.value.state && selectedAAS.value && Object.keys(selectedAAS.value).length > 0) {
        // create new interval
        autoSyncInterval.value = window.setInterval(async () => {
          assetAdministrationShellData.value = await fetchAas(selectedAAS.value.path) // update AAS data
        }, autoSync.value.interval)
      }

      window.clearInterval(statusCheckInterval.value) // clear old interval
      if (statusCheck.value.state === true && selectedAAS.value && Object.keys(selectedAAS.value).length > 0) {
        await updateStatusOfAas()

        // create new interval
        statusCheckInterval.value = window.setInterval(async () => {
          await updateStatusOfAas()
        }, statusCheck.value.interval)
      }

      initializeView()
    },
    { deep: true },
  )

  watch(
    () => autoSync.value,
    async autoSyncValue => {
      window.clearInterval(autoSyncInterval.value) // clear old interval
      if (autoSyncValue.state === true && selectedAAS.value && Object.keys(selectedAAS.value).length > 0) {
        assetAdministrationShellData.value = await fetchAas(selectedAAS.value.path) // update AAS data

        // create new interval
        autoSyncInterval.value = window.setInterval(async () => {
          assetAdministrationShellData.value = await fetchAas(selectedAAS.value.path) // update AAS data
        }, autoSyncValue.interval)
      }
    },
    { deep: true },
  )

  watch(
    () => statusCheck.value,
    async statusCheckValue => {
      window.clearInterval(statusCheckInterval.value) // clear old interval
      if (statusCheckValue.state === true) {
        assetAdministrationShellData.value.status = 'status loading'

        await updateStatusOfAas()

        // create new interval
        statusCheckInterval.value = window.setInterval(async () => {
          await updateStatusOfAas()
        }, statusCheck.value.interval)
      } else {
        assetAdministrationShellData.value.status = 'check disabled'

        // Reset status icon after 2 seconds
        setTimeout(() => {
          assetAdministrationShellData.value.status = ''
        }, 2000)
      }
    },
    { deep: true },
  )

  onMounted(async () => {
    if (autoSync.value.state) {
      // create new interval
      autoSyncInterval.value = window.setInterval(async () => {
        if (selectedAAS.value && Object.keys(selectedAAS.value).length > 0) {
          assetAdministrationShellData.value = await fetchAas(selectedAAS.value.path) // update AAS data
        }
      }, autoSync.value.interval)
    }

    if (statusCheck.value.state === true) {
      await updateStatusOfAas()

      // create new interval
      statusCheckInterval.value = window.setInterval(async () => {
        await updateStatusOfAas()
      }, statusCheck.value.interval)
    }

    initializeView(true)
  })

  onBeforeUnmount(() => {
    window.clearInterval(autoSyncInterval.value)
    window.clearInterval(statusCheckInterval.value)
  })

  async function initializeView (init = false): Promise<void> {
    if (!selectedAAS.value || Object.keys(selectedAAS.value).length === 0) {
      assetAdministrationShellData.value = {}
      assetInformation.value = {}
      return
    }

    assetAdministrationShellData.value = { ...selectedAAS.value } // create local copy
    updateAssetInformation()

    updateStatusOfAas(init)
  }

  async function updateStatusOfAas (init = false): Promise<void> {
    if (assetAdministrationShellData.value && Object.keys(assetAdministrationShellData.value).length > 0) {
      await new Promise(resolve => setTimeout(resolve, 600)) // Give the UI the chance to refresh status icons

      const aasIsAvailable = await aasIsAvailableById(assetAdministrationShellData.value.id)

      if (aasIsAvailable) {
        assetAdministrationShellData.value.status
          = statusCheck.value.state === true ? 'online' : (init ? '' : 'check disabled')
      } else {
        assetAdministrationShellData.value.status
          = statusCheck.value.state === true ? 'offline' : (init ? '' : 'check disabled')
      }
    }
  }

  async function updateAssetInformation (): Promise<void> {
    assetInformation.value = await fetchAssetInformation(
      extractEndpointHref(assetAdministrationShellData.value, 'AAS-3.0'),
    )
  }

  function gotoSubmodelList (): void {
    const query = structuredClone(route.query)
    if (Object.hasOwn(query, 'path')) delete query.path

    router.push({
      name: 'SubmodelList',
      query: query,
    })
  }

  function openDownloadDialog (aasDescriptor: any): void {
    downloadAASDialog.value = true
    aasToDownload.value = aasDescriptor
  }
</script>
