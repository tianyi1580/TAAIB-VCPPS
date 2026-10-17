<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { fetchPlantHierarchyV2, fetchPlantMachineDetail, fetchPlantMachinePage, fetchPlantManifest, fetchPlantScopeKeys, updateModelingContextMachineScope } from '../api/dashboard'
import { useModelingContext } from '../composables/useModelingContext'
import { formatLocalTimeRange } from '../utils/displayLabels'
import { hierarchyFetchGate } from '../utils/fetchGate'
import type {
  ModelingContextContract,
  PlantHierarchyV2DetailItem,
  PlantHierarchyV2Machine,
  PlantHierarchyV2MachineDetail,
  PlantHierarchyV2ProcessArea,
  PlantHierarchyV2Response,
  PlantMachineCard,
  PlantManifestResponse,
} from '../types'

type MachineSectionKey = 'nameplate' | 'sensors' | 'actuators' | 'technical' | 'operating' | 'safety' | 'documentation'

const sectionLabels: Array<{ key: MachineSectionKey; title: string }> = [
  { key: 'nameplate', title: 'Nameplate' },
  { key: 'sensors', title: 'Sensors' },
  { key: 'actuators', title: 'Actuators' },
  { key: 'technical', title: 'Technical' },
  { key: 'operating', title: 'Operating' },
  { key: 'safety', title: 'Safety' },
  { key: 'documentation', title: 'Documentation' },
]

const props = defineProps<{
  context: ModelingContextContract
  /** Slide 22 SCL-05: hierarchy stays usable while Overview compute continues. */
  computeInProgress?: boolean
  runStageSentence?: string
}>()

const { setContext } = useModelingContext()

const hierarchy = ref<PlantHierarchyV2Response | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
const pagedMode = ref(false)
const plantRevision = ref<string | null>(null)
const areaNextCursor = ref<Record<string, string | null>>({})
const areaPageLoading = ref<string | null>(null)
const scopeLoading = ref(false)
const selectedAreaIds = ref<string[]>([])
const selectedMachineScopeKeys = ref<string[]>([])
const focusedMachineScopeKey = ref<string | null>(null)
const applyNotice = ref<string | null>(null)
const showTechnicalDetails = ref(false)
const showHierarchyInfo = ref(false)

const isLive = computed(() => hierarchy.value?.source === 'live')

const contextSku = computed(() => {
  if (props.context.skuMode === 'all') return 'All SKUs'
  return hierarchy.value?.context.sku || props.context.sku || 'Not provided'
})
const contextHorizon = computed(() => hierarchy.value?.context.horizon || props.context.horizon || 'Not provided')
const contextWindow = computed(() => {
  const start = hierarchy.value?.context.time_window_start_utc || props.context.timeRangeStartUtc
  const end = hierarchy.value?.context.time_window_end_utc || props.context.timeRangeEndUtc
  return formatLocalTimeRange(start, end)
})

const totalAreas = computed(() => hierarchy.value?.process_areas.length ?? 0)
const totalMachines = computed(() => {
  const documented = hierarchy.value?.selection_summary.total_machines
  if (pagedMode.value && typeof documented === 'number') return documented
  return hierarchy.value?.process_areas.reduce((sum, area) => sum + area.machines.length, 0) ?? 0
})
const selectedAreaCount = computed(() => selectedAreaIds.value.length)
const selectedMachineCount = computed(() => selectedMachineScopeKeys.value.length)

const hierarchyInfoMessages = computed(() => {
  const messages = new Set<string>()
  const single = (hierarchy.value?.warning ?? '').trim()
  if (single) messages.add(single)
  for (const item of hierarchy.value?.warnings ?? []) {
    const normalized = String(item ?? '').trim()
    if (normalized) messages.add(normalized)
  }
  return Array.from(messages)
})

const wholeNumberFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })

function machineScopeKey(areaId: string, machineId: string): string {
  // Page cards already use area::bare (e.g. P1::P1M1). Do not prefix again.
  if (machineId.includes('::')) return machineId
  return `${areaId}::${machineId}`
}

function machineIdFromScopeKey(scopeKey: string): string {
  // Bare Timescale / document machine id is the last segment.
  const parts = scopeKey.split('::')
  return parts[parts.length - 1] || scopeKey
}

function areaIdFromScopeKey(scopeKey: string): string {
  const delimiterIndex = scopeKey.indexOf('::')
  if (delimiterIndex === -1) return ''
  return scopeKey.slice(0, delimiterIndex)
}

function allMachineScopeKeys(): string[] {
  if (!hierarchy.value) return []
  return hierarchy.value.process_areas.flatMap((area) => area.machines.map((machine) => machineScopeKey(area.id, machine.id)))
}

function machineScopeKeysForArea(area: PlantHierarchyV2ProcessArea): string[] {
  return area.machines.map((machine) => machineScopeKey(area.id, machine.id))
}

const selectedMachineIds = computed(() => {
  const ids = new Set<string>()
  for (const scopeKey of selectedMachineScopeKeys.value) {
    const machineId = machineIdFromScopeKey(scopeKey)
    if (machineId) ids.add(machineId)
  }
  return Array.from(ids)
})

const focusedMachineSelectedInScope = computed(() => {
  if (!focusedMachineScopeKey.value) return false
  return selectedMachineScopeKeys.value.includes(focusedMachineScopeKey.value)
})

const appliedFocusedMachineScopeKey = computed(() => {
  if (!focusedMachineScopeKey.value) return undefined
  return focusedMachineSelectedInScope.value ? focusedMachineScopeKey.value : undefined
})

const appliedFocusedMachineId = computed(() => {
  const scopeKey = appliedFocusedMachineScopeKey.value
  if (!scopeKey) return undefined
  const machineId = machineIdFromScopeKey(scopeKey)
  return machineId || undefined
})

const focusedMachineWithArea = computed(() => {
  if (!hierarchy.value || !focusedMachineScopeKey.value) return null
  const targetAreaId = areaIdFromScopeKey(focusedMachineScopeKey.value)
  const targetMachineId = machineIdFromScopeKey(focusedMachineScopeKey.value)
  const area = hierarchy.value.process_areas.find((item) => item.id === targetAreaId)
  if (!area) return null
  const machine = area.machines.find((item) => (
    item.id === focusedMachineScopeKey.value
    || item.id === targetMachineId
    || machineIdFromScopeKey(item.id) === targetMachineId
  ))
  if (machine) return { area, machine }
  return null
})

function isMachineSelected(area: PlantHierarchyV2ProcessArea, machineId: string): boolean {
  return selectedMachineScopeKeys.value.includes(machineScopeKey(area.id, machineId))
}

function isAreaSelected(area: PlantHierarchyV2ProcessArea): boolean {
  const scopeKeys = machineScopeKeysForArea(area)
  if (!scopeKeys.length) {
    return selectedAreaIds.value.includes(area.id)
  }
  return scopeKeys.every((scopeKey) => selectedMachineScopeKeys.value.includes(scopeKey))
}

function isAreaPartiallySelected(area: PlantHierarchyV2ProcessArea): boolean {
  const scopeKeys = machineScopeKeysForArea(area)
  if (!scopeKeys.length) return false
  const selected = scopeKeys.filter((scopeKey) => selectedMachineScopeKeys.value.includes(scopeKey)).length
  return selected > 0 && selected < scopeKeys.length
}

function setAreaSelection(area: PlantHierarchyV2ProcessArea, selected: boolean) {
  const areaSet = new Set(selectedAreaIds.value)
  const scopeKeySet = new Set(selectedMachineScopeKeys.value)
  const scopeKeys = machineScopeKeysForArea(area)

  if (selected) {
    areaSet.add(area.id)
    scopeKeys.forEach((scopeKey) => scopeKeySet.add(scopeKey))
  } else {
    areaSet.delete(area.id)
    scopeKeys.forEach((scopeKey) => scopeKeySet.delete(scopeKey))
  }

  selectedAreaIds.value = Array.from(areaSet)
  selectedMachineScopeKeys.value = Array.from(scopeKeySet)
}

function setMachineSelection(area: PlantHierarchyV2ProcessArea, machineId: string, selected: boolean) {
  const scopeKeySet = new Set(selectedMachineScopeKeys.value)
  const areaSet = new Set(selectedAreaIds.value)
  const scopeKey = machineScopeKey(area.id, machineId)
  if (selected) {
    scopeKeySet.add(scopeKey)
  } else {
    scopeKeySet.delete(scopeKey)
  }

  const scopeKeys = machineScopeKeysForArea(area)
  const allMachinesSelected = scopeKeys.length > 0 && scopeKeys.every((item) => scopeKeySet.has(item))
  if (allMachinesSelected || (scopeKeys.length === 0 && selected)) {
    areaSet.add(area.id)
  } else {
    areaSet.delete(area.id)
  }

  selectedMachineScopeKeys.value = Array.from(scopeKeySet)
  selectedAreaIds.value = Array.from(areaSet)
}

async function handleAreaCheck(area: PlantHierarchyV2ProcessArea, event: Event) {
  const checked = (event.target as HTMLInputElement | null)?.checked ?? false
  let target = area
  if (pagedMode.value && checked && areaNextCursor.value[area.id] !== null) {
    scopeLoading.value = true
    try {
      await ensureAreaMachines(area.id)
      target = hierarchy.value?.process_areas.find((item) => item.id === area.id) ?? area
    } catch (e) {
      applyNotice.value = e instanceof Error ? e.message : 'Could not load machines for this area.'
      return
    } finally {
      scopeLoading.value = false
    }
  }
  setAreaSelection(target, checked)
}

function handleMachineCheck(area: PlantHierarchyV2ProcessArea, machineId: string, event: Event) {
  const checked = (event.target as HTMLInputElement | null)?.checked ?? false
  setMachineSelection(area, machineId, checked)
}

async function focusMachine(area: PlantHierarchyV2ProcessArea, machineId: string) {
  focusedMachineScopeKey.value = machineScopeKey(area.id, machineId)
  applyNotice.value = null
  if (!pagedMode.value || !props.context.tenantId || !props.context.vcppsId) return
  const current = area.machines.find((item) => item.id === machineId)
  if (!current || current.detail.summary) return
  try {
    const detail = await fetchPlantMachineDetail({
      tenant: props.context.tenantId,
      vcpps: props.context.vcppsId,
      sku: requestedSku(),
      scopeKey: machineId,
    })
    const latest = hierarchy.value?.process_areas.find((item) => item.id === area.id)
    if (!latest) return
    replaceAreaMachines(area.id, latest.machines.map((item) => (
      item.id === machineId
        ? {
          ...item,
          detail: {
            ...item.detail,
            summary: detail.summary,
            sensors: detail.sensors,
            actuators: detail.actuators,
          },
        }
        : item
    )))
  } catch (e) {
    applyNotice.value = e instanceof Error ? e.message : 'Could not load this machine.'
  }
}

function machineSectionItems(machine: PlantHierarchyV2Machine, key: MachineSectionKey): PlantHierarchyV2DetailItem[] {
  return machine.detail[key]
}

function formatMachineDetailValue(item: PlantHierarchyV2DetailItem): string | null {
  const raw = item.value
  if (raw === undefined || raw === null) return null
  const text = String(raw).trim()
  if (!text) return null

  if (/telemetry\s*rows/i.test(item.label)) {
    const numeric = Number.parseInt(text.replace(/,/g, ''), 10)
    if (Number.isFinite(numeric)) {
      return wholeNumberFormatter.format(numeric)
    }
  }

  return text
}

function requestedSku(): string | undefined {
  if (props.context.skuMode === 'all') return undefined
  return props.context.sku || props.context.skuValues?.[0]
}

function emptyMachineDetail(): PlantHierarchyV2MachineDetail {
  return {
    summary: '',
    nameplate: [],
    sensors: [],
    actuators: [],
    technical: [],
    operating: [],
    safety: [],
    documentation: [],
    unavailable_sections: [],
    technical_details: {},
  }
}

function cardFromPage(row: PlantMachineCard): PlantHierarchyV2Machine {
  return {
    id: row.id,
    label: row.label,
    status: row.status,
    kind: row.kind,
    sensor_count: row.sensorCount,
    actuator_count: row.actuatorCount,
    detail_sections_available: [],
    detail: emptyMachineDetail(),
  }
}

function manifestToHierarchy(manifest: PlantManifestResponse): PlantHierarchyV2Response {
  return {
    source: manifest.source,
    storage_backend: manifest.storage_backend,
    warning: manifest.warning,
    warnings: manifest.warning ? [manifest.warning] : [],
    context: {
      tenant: manifest.tenant,
      vcpps: manifest.vcpps,
      sku: manifest.sku,
      horizon: props.context.horizon,
      time_window_start_utc: props.context.timeRangeStartUtc,
      time_window_end_utc: props.context.timeRangeEndUtc,
      run_id: props.context.runId,
    },
    selection_summary: {
      total_process_areas: manifest.totalAreas,
      total_machines: manifest.totalMachines,
      default_selected_process_areas: 0,
      default_selected_machines: 0,
    },
    process_areas: manifest.areas.map((area) => ({
      id: area.id,
      label: area.label,
      status: 'ready',
      machine_count: area.machineCount,
      selected_default: false,
      machines: [],
    })),
  }
}

function replaceAreaMachines(areaId: string, machines: PlantHierarchyV2Machine[]) {
  if (!hierarchy.value) return
  hierarchy.value = {
    ...hierarchy.value,
    process_areas: hierarchy.value.process_areas.map((area) => (
      area.id === areaId ? { ...area, machines } : area
    )),
  }
}

async function loadAreaPage(areaId: string) {
  if (!hierarchy.value || !props.context.tenantId || !props.context.vcppsId) return
  if (areaNextCursor.value[areaId] === null) return
  const area = hierarchy.value.process_areas.find((item) => item.id === areaId)
  if (!area || area.machine_count === 0) {
    areaNextCursor.value = { ...areaNextCursor.value, [areaId]: null }
    return
  }
  areaPageLoading.value = areaId
  try {
    const page = await hierarchyFetchGate.run(() => fetchPlantMachinePage({
      tenant: props.context.tenantId,
      vcpps: props.context.vcppsId,
      sku: requestedSku(),
      areaId,
      cursor: areaNextCursor.value[areaId] || undefined,
      revision: plantRevision.value || undefined,
      pageSize: 20,
    }))
    plantRevision.value = page.revision
    const current = hierarchy.value.process_areas.find((item) => item.id === areaId)
    replaceAreaMachines(areaId, [...(current?.machines ?? []), ...page.machines.map(cardFromPage)])
    areaNextCursor.value = { ...areaNextCursor.value, [areaId]: page.nextCursor ?? null }
    applyNotice.value = null
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Could not load machines for this area.'
    if (message.includes('API 409')) {
      applyNotice.value = 'Plant equipment changed. Click Show machines again to reload this area.'
      replaceAreaMachines(areaId, [])
      const next = { ...areaNextCursor.value }
      delete next[areaId]
      areaNextCursor.value = next
      plantRevision.value = null
    } else {
      applyNotice.value = message
    }
  } finally {
    areaPageLoading.value = null
  }
}

async function ensureAreaMachines(areaId: string) {
  let guard = 0
  while (guard < 200 && areaNextCursor.value[areaId] !== null) {
    await loadAreaPage(areaId)
    guard += 1
  }
}

async function selectAllScope() {
  if (!hierarchy.value || !props.context.tenantId || !props.context.vcppsId) return
  if (!pagedMode.value) {
    selectedAreaIds.value = hierarchy.value.process_areas.map((area) => area.id)
    selectedMachineScopeKeys.value = allMachineScopeKeys()
    return
  }
  scopeLoading.value = true
  applyNotice.value = null
  try {
    const keys: string[] = []
    let cursor: string | undefined
    let revision = plantRevision.value || undefined
    let guard = 0
    while (guard < 500) {
      const page = await hierarchyFetchGate.run(() => fetchPlantScopeKeys({
        tenant: props.context.tenantId,
        vcpps: props.context.vcppsId,
        sku: requestedSku(),
        cursor,
        revision,
        pageSize: 100,
      }))
      plantRevision.value = page.revision
      revision = page.revision
      keys.push(...page.scopeKeys)
      if (!page.nextCursor) break
      cursor = page.nextCursor
      guard += 1
    }
    selectedAreaIds.value = hierarchy.value.process_areas.map((area) => area.id)
    selectedMachineScopeKeys.value = keys
  } catch (e) {
    applyNotice.value = e instanceof Error ? e.message : 'Could not load the machine list.'
  } finally {
    scopeLoading.value = false
  }
}

function clearScopeSelection() {
  selectedAreaIds.value = []
  selectedMachineScopeKeys.value = []
}

function initializeSelectionFromContext() {
  if (!hierarchy.value) return

  if (pagedMode.value) {
    const allAreaIds = hierarchy.value.process_areas.map((area) => area.id)
    const existingScope = props.context.workflowScope
    const scopedAreaIds = existingScope?.selectedProcessAreaIds ?? []
    const scopedMachineScopeKeys = existingScope?.selectedMachineScopeKeys ?? []
    selectedAreaIds.value = scopedAreaIds.filter((id) => allAreaIds.includes(id))
    selectedMachineScopeKeys.value = [...scopedMachineScopeKeys]
    focusedMachineScopeKey.value = existingScope?.focusedMachineScopeKey ?? null
    applyNotice.value = null
    return
  }

  const allAreaIds = hierarchy.value.process_areas.map((area) => area.id)
  const allScopeKeys = allMachineScopeKeys()
  const allScopeKeySet = new Set(allScopeKeys)
  const existingScope = props.context.workflowScope
  const scopedAreaIds = existingScope?.selectedProcessAreaIds ?? []
  const scopedMachineIds = existingScope?.selectedMachineIds ?? []
  const scopedMachineScopeKeys = existingScope?.selectedMachineScopeKeys ?? []

  if (existingScope && (scopedAreaIds.length > 0 || scopedMachineIds.length > 0 || scopedMachineScopeKeys.length > 0)) {
    const areaSet = new Set(scopedAreaIds.filter((id) => allAreaIds.includes(id)))
    const scopeKeySet = new Set(scopedMachineScopeKeys.filter((key) => allScopeKeySet.has(key)))

    if (!scopeKeySet.size && scopedMachineIds.length) {
      for (const machineId of scopedMachineIds) {
        for (const scopeKey of allScopeKeys) {
          if (machineIdFromScopeKey(scopeKey) === machineId) {
            scopeKeySet.add(scopeKey)
          }
        }
      }
    }

    for (const area of hierarchy.value.process_areas) {
      const scopeKeys = machineScopeKeysForArea(area)
      if (scopeKeys.length > 0 && scopeKeys.every((key) => scopeKeySet.has(key))) {
        areaSet.add(area.id)
      }
    }

    selectedAreaIds.value = Array.from(areaSet)
    selectedMachineScopeKeys.value = Array.from(scopeKeySet)
  } else {
    selectedAreaIds.value = allAreaIds
    selectedMachineScopeKeys.value = allScopeKeys
  }

  const scopeFocusedMachineScopeKey = existingScope?.focusedMachineScopeKey
  if (scopeFocusedMachineScopeKey && allScopeKeySet.has(scopeFocusedMachineScopeKey)) {
    focusedMachineScopeKey.value = scopeFocusedMachineScopeKey
  } else {
    const scopeFocusedMachineId = existingScope?.focusedMachineId
    if (scopeFocusedMachineId) {
      const legacyKey = allScopeKeys.find((scopeKey) => machineIdFromScopeKey(scopeKey) === scopeFocusedMachineId)
      focusedMachineScopeKey.value = legacyKey ?? selectedMachineScopeKeys.value[0] ?? allScopeKeys[0] ?? null
    } else {
      focusedMachineScopeKey.value = selectedMachineScopeKeys.value[0] ?? allScopeKeys[0] ?? null
    }
  }
  applyNotice.value = null
}

async function applySelectedScope() {
  const coversWholePlant = totalMachines.value > 0 && selectedMachineCount.value === totalMachines.value
  if (!coversWholePlant && selectedMachineIds.value.length === 0) {
    applyNotice.value = pagedMode.value
      ? 'Show machines for an area, tick at least one machine (or Select all), then Apply.'
      : 'Select at least one machine, or use Select all for the whole plant.'
    return
  }
  const scopedMachineIds = coversWholePlant ? [] : selectedMachineIds.value
  const selectedScope = {
    selectedProcessAreaIds: coversWholePlant ? [] : selectedAreaIds.value,
    selectedMachineIds: scopedMachineIds,
    selectedMachineScopeKeys: coversWholePlant ? [] : selectedMachineScopeKeys.value,
    focusedMachineId: coversWholePlant ? undefined : appliedFocusedMachineId.value,
    focusedMachineScopeKey: coversWholePlant ? undefined : appliedFocusedMachineScopeKey.value,
    appliedAt: new Date().toISOString(),
    source: 'plant_hierarchy_v2' as const,
  }
  if (!props.context.runId || !props.context.tenantId || !props.context.vcppsId) {
    setContext({
      ...props.context,
      workflowScope: selectedScope,
    })
    applyNotice.value = 'Selected equipment is stored in this browser only until a run exists.'
    return
  }
  applyNotice.value = 'Saving this machine selection...'
  try {
    const result = await updateModelingContextMachineScope(props.context.runId, {
      tenant: props.context.tenantId,
      vcpps: props.context.vcppsId,
      selectedProcessAreaIds: selectedScope.selectedProcessAreaIds,
      selectedMachineIds: selectedScope.selectedMachineIds,
      selectedMachineScopeKeys: selectedScope.selectedMachineScopeKeys,
      focusedMachineId: selectedScope.focusedMachineId,
      focusedMachineScopeKey: selectedScope.focusedMachineScopeKey,
      coversWholePlant,
    })
    setContext({
      ...props.context,
      workflowScope: selectedScope,
    })
    if (result.recompute_status === 'unchanged') {
      applyNotice.value = coversWholePlant
        ? 'Whole plant is already the scope of this run.'
        : `This run already reads these ${selectedMachineCount.value} machines.`
      return
    }
    applyNotice.value = coversWholePlant
      ? 'Whole plant selected. Telemetry is being read again for every machine.'
      : `Reading telemetry for ${selectedMachineCount.value} of ${totalMachines.value} machines. The overview updates when that read finishes.`
  } catch (e) {
    applyNotice.value = e instanceof Error ? e.message : 'Could not save the machine selection.'
  }
}

async function loadHierarchy() {
  if (!props.context?.tenantId || !props.context?.vcppsId) {
    hierarchy.value = null
    selectedAreaIds.value = []
    selectedMachineScopeKeys.value = []
    focusedMachineScopeKey.value = null
    return
  }

  loading.value = true
  error.value = null
  showTechnicalDetails.value = false
  pagedMode.value = false
  plantRevision.value = null
  areaNextCursor.value = {}
  try {
    const sku = requestedSku()
    try {
      const manifest = await fetchPlantManifest({
        tenant: props.context.tenantId,
        vcpps: props.context.vcppsId,
        sku,
      })
      plantRevision.value = manifest.revision
      if (manifest.smallPlant) {
        hierarchy.value = await fetchPlantHierarchyV2({
          tenant: props.context.tenantId,
          vcpps: props.context.vcppsId,
          sku,
          horizon: props.context.horizon,
          timeRangeStartUtc: props.context.timeRangeStartUtc,
          timeRangeEndUtc: props.context.timeRangeEndUtc,
          runId: props.context.runId,
        })
      } else {
        pagedMode.value = true
        hierarchy.value = manifestToHierarchy(manifest)
      }
    } catch {
      // Keep the familiar full hierarchy if the manifest endpoint is unavailable.
      plantRevision.value = null
      hierarchy.value = await fetchPlantHierarchyV2({
        tenant: props.context.tenantId,
        vcpps: props.context.vcppsId,
        sku,
        horizon: props.context.horizon,
        timeRangeStartUtc: props.context.timeRangeStartUtc,
        timeRangeEndUtc: props.context.timeRangeEndUtc,
        runId: props.context.runId,
      })
    }
    initializeSelectionFromContext()
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Failed to load plant hierarchy'
    hierarchy.value = null
  } finally {
    loading.value = false
  }
}

watch(
  () => [
    props.context.tenantId,
    props.context.vcppsId,
    props.context.sku,
    props.context.skuMode,
    props.context.skuValues?.join(','),
    props.context.horizon,
    props.context.timeRangeStartUtc,
    props.context.timeRangeEndUtc,
    props.context.runId,
  ],
  () => {
    void loadHierarchy()
  },
  { immediate: true }
)

watch(
  () => props.context.workflowScope,
  () => {
    if (hierarchy.value) {
      initializeSelectionFromContext()
    }
  },
  { deep: true }
)
</script>

<template>
  <div class="tiemac-panel rounded-2xl bg-gradient-to-br from-white via-[#fff8f1] to-[#f4e6d8] dark:from-[#332d2a] dark:via-[#2f2926] dark:to-[#252220]">
    <div class="px-6 py-5 border-b border-[#dbc4b0] dark:border-[#56463a]">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 class="text-xl md:text-2xl font-bold text-slate-900 dark:text-slate-100">Plant Workflow Scope</h2>
          <p class="text-sm md:text-base text-slate-600 dark:text-slate-300 mt-1">
            Choose process areas and machines for this Intelligence Layer run.
          </p>
          <p v-if="pagedMode" class="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Area counts are loaded. Machine cards load 20 at a time. Opening a machine loads its signals.
          </p>
          <p
            v-if="computeInProgress"
            class="mt-2 rounded-lg border border-amber-200 bg-amber-50/90 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200"
          >
            {{ runStageSentence || 'The run is still reading telemetry.' }}
            You can browse and select machines now; Apply updates the run when you are ready.
          </p>
        </div>
        <div
          v-if="hierarchy"
          :class="[
            'inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-sm font-medium',
            isLive
              ? 'border-emerald-300 text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-900/20'
              : 'border-amber-300 text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-900/20'
          ]"
        >
          <span class="w-2 h-2 rounded-full" :class="isLive ? 'bg-emerald-500' : 'bg-amber-500'" />
          {{ isLive ? 'Live data' : 'Fallback data' }}
        </div>
      </div>
    </div>

    <div v-if="loading" class="p-6 text-base text-slate-600 dark:text-slate-300">Loading plant workflow scope...</div>

    <div v-else-if="error" class="p-6 text-base text-red-700 dark:text-red-300">{{ error }}</div>

    <div v-else-if="hierarchy" class="p-6 space-y-5">
      <div
        v-if="hierarchyInfoMessages.length"
        class="rounded-xl border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-slate-900/60 px-4 py-3 text-sm text-slate-700 dark:text-slate-200"
      >
        <button
          type="button"
          class="inline-flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200"
          @click="showHierarchyInfo = !showHierarchyInfo"
        >
          <span class="inline-flex h-5 w-5 items-center justify-center rounded-full border border-slate-400 text-xs">i</span>
          About this hierarchy source
          <span class="text-xs text-slate-500 dark:text-slate-400">{{ showHierarchyInfo ? 'Hide' : 'Show' }}</span>
        </button>
        <div v-if="showHierarchyInfo" class="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
          <div v-for="message in hierarchyInfoMessages" :key="message">{{ message }}</div>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3">
          <div class="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">vCPPS</div>
          <div class="text-base font-semibold text-slate-900 dark:text-slate-100 mt-1">{{ hierarchy.context.vcpps }}</div>
        </div>
        <div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3">
          <div class="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">SKU / Product</div>
          <div class="text-base font-semibold text-slate-900 dark:text-slate-100 mt-1">{{ contextSku }}</div>
        </div>
        <div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3">
          <div class="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">Production horizon</div>
          <div class="text-base font-semibold text-slate-900 dark:text-slate-100 mt-1">{{ contextHorizon }}</div>
        </div>
        <div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3">
          <div class="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">Time window</div>
          <div class="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1">{{ contextWindow }}</div>
        </div>
      </div>

      <div class="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-4">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div class="text-sm text-amber-900 dark:text-amber-200 font-semibold">Current workflow scope</div>
            <div class="text-sm text-amber-800 dark:text-amber-100 mt-1">
              {{ selectedAreaCount }} / {{ totalAreas }} process areas selected · {{ selectedMachineCount }} / {{ totalMachines }} machines selected
            </div>
            <div class="text-xs text-amber-700 dark:text-amber-200/90 mt-1">
              This selection defines the equipment scope for the current Intelligence Layer workflow.
            </div>
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="tiemac-btn-secondary rounded-lg px-3 py-2 text-sm font-medium"
              :disabled="scopeLoading"
              @click="selectAllScope"
            >
              {{ scopeLoading ? 'Loading machines…' : 'Select all' }}
            </button>
            <button
              type="button"
              class="tiemac-btn-secondary rounded-lg px-3 py-2 text-sm font-medium"
              @click="clearScopeSelection"
            >
              Clear all
            </button>
            <button
              type="button"
              class="tiemac-btn-primary rounded-lg px-4 py-2 text-sm font-semibold"
              @click="applySelectedScope"
            >
              Apply selected scope
            </button>
          </div>
        </div>
        <div v-if="applyNotice" class="mt-3 text-sm text-emerald-700 dark:text-emerald-300">{{ applyNotice }}</div>
      </div>

      <div class="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div class="xl:col-span-2 space-y-4">
          <div
            v-if="!hierarchy.process_areas.length"
            class="rounded-2xl border border-dashed border-slate-300 dark:border-slate-600 px-4 py-5 bg-slate-50/70 dark:bg-slate-900/40"
          >
            <div class="text-base font-semibold text-slate-800 dark:text-slate-200">No scoped process areas found</div>
            <div class="text-sm text-slate-600 dark:text-slate-300 mt-1">
              The selected tenant, vCPPS, and SKU context did not return plant structure data. Update Step-0 selections or verify source onboarding.
            </div>
          </div>

          <div
            v-for="area in hierarchy.process_areas"
            :key="area.id"
            class="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-sm"
          >
            <div class="px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
              <label class="flex items-center gap-3 min-w-0">
                <input
                  type="checkbox"
                  class="w-5 h-5 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
                  :checked="isAreaSelected(area)"
                  @change="handleAreaCheck(area, $event)"
                >
                <div class="min-w-0">
                  <div class="text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">{{ area.label }}</div>
                  <div class="text-sm text-slate-600 dark:text-slate-300">{{ area.machine_count }} machines</div>
                </div>
              </label>
              <div class="text-xs font-medium px-2 py-1 rounded-full border"
                :class="isAreaPartiallySelected(area)
                  ? 'border-amber-300 text-amber-700 dark:text-amber-300'
                  : (isAreaSelected(area) ? 'border-emerald-300 text-emerald-700 dark:text-emerald-300' : 'border-slate-300 text-slate-500 dark:text-slate-400')"
              >
                {{ isAreaPartiallySelected(area) ? 'Partially selected' : (isAreaSelected(area) ? 'Selected' : 'Not selected') }}
              </div>
            </div>

            <div class="p-4 grid grid-cols-1 lg:grid-cols-2 gap-3">
              <button
                v-for="machine in area.machines"
                :key="machineScopeKey(area.id, machine.id)"
                type="button"
                class="text-left rounded-xl border px-3 py-3 transition-colors"
                :class="[
                  isMachineSelected(area, machine.id)
                    ? 'border-cyan-400 bg-cyan-50/80 dark:bg-cyan-950/20'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40',
                  focusedMachineScopeKey === machineScopeKey(area.id, machine.id)
                    ? 'ring-2 ring-cyan-400/60'
                    : ''
                ]"
                @click="focusMachine(area, machine.id)"
              >
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <input
                        type="checkbox"
                        class="w-4 h-4 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
                        :checked="isMachineSelected(area, machine.id)"
                        @click.stop
                        @change="handleMachineCheck(area, machine.id, $event)"
                      >
                      <span class="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">{{ machine.label }}</span>
                    </div>
                    <div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">ID: {{ machine.id }}</div>
                    <div class="text-xs text-slate-500 dark:text-slate-400 mt-1">{{ machine.kind || 'Machine asset' }}</div>
                  </div>
                  <span class="text-xs px-2 py-1 rounded-full border"
                    :class="machine.status === 'paused' ? 'border-amber-300 text-amber-700 dark:text-amber-300' : 'border-emerald-300 text-emerald-700 dark:text-emerald-300'"
                  >
                    {{ machine.status === 'paused' ? 'Paused' : 'Ready' }}
                  </span>
                </div>
                <div class="mt-3 flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
                  <span class="px-2 py-1 rounded bg-slate-200/70 dark:bg-slate-700/70">Sensors: {{ machine.sensor_count }}</span>
                  <span class="px-2 py-1 rounded bg-slate-200/70 dark:bg-slate-700/70">Actuators: {{ machine.actuator_count }}</span>
                </div>
              </button>

              <div
                v-if="!area.machines.length && pagedMode && area.machine_count > 0"
                class="rounded-xl border border-dashed border-slate-300 dark:border-slate-600 px-3 py-4 text-sm text-slate-600 dark:text-slate-300"
              >
                <button
                  type="button"
                  class="tiemac-btn-secondary rounded-lg px-3 py-2 text-sm font-medium"
                  :disabled="areaPageLoading === area.id"
                  @click="loadAreaPage(area.id)"
                >
                  {{ areaPageLoading === area.id ? 'Loading machines…' : `Show machines (${area.machine_count})` }}
                </button>
              </div>
              <div
                v-else-if="!area.machines.length"
                class="rounded-xl border border-dashed border-slate-300 dark:border-slate-600 px-3 py-4 text-sm text-slate-500 dark:text-slate-400"
              >
                No machines available for this process area.
              </div>
              <div
                v-if="pagedMode && area.machines.length && areaNextCursor[area.id]"
                class="lg:col-span-2"
              >
                <button
                  type="button"
                  class="tiemac-btn-secondary rounded-lg px-3 py-2 text-sm font-medium"
                  :disabled="areaPageLoading === area.id"
                  @click="loadAreaPage(area.id)"
                >
                  {{ areaPageLoading === area.id ? 'Loading machines…' : 'Load more machines' }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div class="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 h-fit xl:sticky xl:top-4">
          <h3 class="text-lg font-semibold text-slate-900 dark:text-slate-100">Viewed machine details</h3>
          <div class="text-xs text-slate-500 dark:text-slate-400 mt-1">
            This panel shows the machine card you last opened. Scope checkboxes define what is selected for workflow execution.
          </div>
          <div v-if="focusedMachineWithArea" class="mt-3 space-y-3">
            <div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 px-3 py-3">
              <div class="text-base font-semibold text-slate-900 dark:text-slate-100">{{ focusedMachineWithArea.machine.label }}</div>
              <div class="text-sm text-slate-600 dark:text-slate-300">Process area: {{ focusedMachineWithArea.area.label }}</div>
              <div class="text-sm text-slate-600 dark:text-slate-300">Machine ID: {{ focusedMachineWithArea.machine.id }}</div>
              <div
                class="text-xs mt-1"
                :class="focusedMachineSelectedInScope ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'"
              >
                {{ focusedMachineSelectedInScope ? 'Selected for workflow scope' : 'Viewing details only (not selected for workflow scope)' }}
              </div>
              <div class="text-sm text-slate-600 dark:text-slate-300 mt-1">
                {{ focusedMachineWithArea.machine.detail.summary || 'Machine detail is partially available.' }}
              </div>
            </div>

            <div
              v-for="section in sectionLabels"
              :key="section.key"
              class="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-3"
            >
              <div class="text-sm font-semibold text-slate-800 dark:text-slate-200">{{ section.title }}</div>
              <div v-if="machineSectionItems(focusedMachineWithArea.machine, section.key).length" class="mt-2 space-y-1.5">
                <div
                  v-for="item in machineSectionItems(focusedMachineWithArea.machine, section.key)"
                  :key="`${section.key}-${item.label}-${item.value || 'na'}`"
                  class="text-sm text-slate-700 dark:text-slate-300"
                >
                  <span class="font-medium">{{ item.label }}</span>
                  <span v-if="formatMachineDetailValue(item) !== null">: {{ formatMachineDetailValue(item) }}</span>
                </div>
              </div>
              <div v-else class="mt-2 text-sm text-slate-500 dark:text-slate-400">Not provided.</div>
            </div>

            <div class="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-3">
              <button
                type="button"
                class="text-sm font-semibold text-[#ff720d] dark:text-[#ecbe41]"
                @click="showTechnicalDetails = !showTechnicalDetails"
              >
                {{ showTechnicalDetails ? 'Hide technical details' : 'Show technical details' }}
              </button>
              <pre
                v-if="showTechnicalDetails"
                class="mt-2 text-xs text-slate-600 dark:text-slate-300 overflow-x-auto whitespace-pre-wrap break-all"
              >{{ JSON.stringify(focusedMachineWithArea.machine.detail.technical_details, null, 2) }}</pre>
            </div>
          </div>
          <div v-else class="mt-3 text-sm text-slate-500 dark:text-slate-400">
            Select a machine card to view details. Scope checkboxes above determine workflow selection.
          </div>
        </div>
      </div>
    </div>

    <div v-else class="p-6 text-base text-slate-600 dark:text-slate-300">No hierarchy data available.</div>
  </div>
</template>
