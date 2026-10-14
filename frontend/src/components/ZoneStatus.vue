<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { fetchHealthMonitoring } from '../api/dashboard'
import type { ModelingContextContract, ZoneCard } from '../types'
import { isOperationalLiveSource } from '../utils/sourceState'
import type { OverviewRunState } from '../utils/overviewRunState'

const props = defineProps<{
  zones: ZoneCard[]
  loading?: boolean
  deferHealth?: boolean
  context?: ModelingContextContract | null
  unavailableMessage?: string | null
  runState?: OverviewRunState | null
  familiarPlant?: boolean
  progressNote?: string | null
}>()

// Per-zone worst health lookup
const zoneHealth = ref<Record<string, { score: number; risk: string }>>({}) 

async function loadZoneHealthOverlay() {
  if (props.deferHealth) {
    return
  }
  if (!props.context?.runId) {
    zoneHealth.value = {}
    return
  }
  try {
    const hm = await fetchHealthMonitoring({
      tenantId: props.context.tenantId,
      vcppsId: props.context.vcppsId,
      streamId: props.context.streamId,
      horizon: props.context.horizon,
      sku: props.context.sku,
      runId: props.context.runId,
      workflowScope: props.context.workflowScope,
    })
    if (!isOperationalLiveSource(hm.source)) {
      zoneHealth.value = {}
      return
    }
    const map: Record<string, { score: number; risk: string }> = {}
    for (const a of hm.assets) {
      const existing = map[a.zoneId]
      if (!existing || a.healthScore < existing.score) {
        map[a.zoneId] = { score: a.healthScore, risk: a.riskLevel }
      }
    }
    zoneHealth.value = map
  } catch {
    // Health overlay is best-effort and should not block zone cards.
  }
}

watch(
  () => [
    props.context?.tenantId,
    props.context?.vcppsId,
    props.context?.streamId,
    props.context?.horizon,
    props.context?.sku,
    props.context?.runId,
    props.context?.workflowScope?.selectedProcessAreaIds?.join(','),
    props.context?.workflowScope?.selectedMachineIds?.join(','),
    props.context?.workflowScope?.selectedMachineScopeKeys?.join(','),
    props.context?.workflowScope?.focusedMachineId,
    props.context?.workflowScope?.focusedMachineScopeKey,
    props.context?.workflowScope?.appliedAt,
    props.deferHealth,
  ],
  () => {
    void loadZoneHealthOverlay()
  },
  { immediate: true }
)

const emit = defineEmits<{
  navigateToRootCause: [zoneId: string]
  selectZone: [zoneId: string]
}>()

const selectedZoneId = ref<string | null>(null)

function processAreaDisplayName(zone: ZoneCard): string {
  const rawName = String(zone.zoneName ?? '').trim()
  if (rawName) return rawName
  return `Process Area ${zone.zoneId}`
}

function formatTime(isoString: string): string {
  if (!isoString) return ''
  const parsed = new Date(isoString)
  if (Number.isNaN(parsed.getTime())) return ''
  return parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
}

function isDocumentCard(zone: ZoneCard): boolean {
  return zone.source === 'vcpps_document'
}

function formatSource(source?: string): string {
  if (source === 'vcpps_document') return 'vCPPS document'
  if (source === 'live_timescale') return 'Timescale'
  if (source === 'live_influx') return 'Influx'
  if (source === 'fallback') return 'Fallback'
  return 'Unknown'
}

function formatStatusLabel(statusLabel: string): string {
  if (statusLabel === 'Live telemetry normal (heuristic)') return 'Operating Normally'
  if (statusLabel === 'Moderate live deviation (heuristic)') return 'Minor Variance Detected'
  return statusLabel
}

const throughputFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })

function formatThroughput(value: number): string {
  const normalized = Number(value)
  if (!Number.isFinite(normalized)) return '0'
  return throughputFormatter.format(Math.round(normalized))
}

const liveZones = computed(() => props.zones.filter((zone) => isOperationalLiveSource(zone.source)))
const documentZones = computed(() => props.zones.filter((zone) => isDocumentCard(zone)))
const hasLiveZones = computed(() => liveZones.value.length > 0)
const hasFallbackZones = computed(() => props.zones.some((zone) => zone.source === 'fallback'))
const isAllFallback = computed(() => hasFallbackZones.value && !hasLiveZones.value)
const displayZones = computed(() => (liveZones.value.length ? liveZones.value : documentZones.value))
const documentOnly = computed(() => displayZones.value.length > 0 && displayZones.value.every((zone) => isDocumentCard(zone)))
const statusBanner = computed(() => {
  switch (props.runState) {
    case 'loading-hierarchy':
      return 'Loading plant hierarchy...'
    case 'loading-telemetry':
      return 'Loading telemetry for the selected run...'
    case 'computing':
      if (props.progressNote) return props.progressNote
      return documentZones.value.length
        ? 'Still reading telemetry. These areas stay on screen from the plant document.'
        : 'Still reading telemetry.'
    case 'partial':
      return props.progressNote || 'Partial results. Compute is still running, and cards already filled stay on screen.'
    case 'failure':
      return props.unavailableMessage || 'This run failed before process area status was available.'
    case 'no-data':
      return props.unavailableMessage || 'No process area status is available for the current scope.'
    default:
      return null
  }
})
const showLegacyEmptyState = computed(() => !props.runState)

watch(
  () => displayZones.value.map((zone) => zone.zoneId).join('|'),
  () => {
    if (!displayZones.value.length) {
      selectedZoneId.value = null
      return
    }
    const exists = selectedZoneId.value && displayZones.value.some((zone) => zone.zoneId === selectedZoneId.value)
    if (!exists) {
      selectedZoneId.value = displayZones.value[0].zoneId
    }
  },
  { immediate: true }
)

const severityStyles: Record<string, { accentColor: string; textColor: string; isAlert: boolean }> = {
  low: { accentColor: 'border-green-600', textColor: 'text-green-700 dark:text-green-300', isAlert: false },
  medium: { accentColor: 'border-yellow-600', textColor: 'text-yellow-700 dark:text-yellow-300', isAlert: false },
  high: { accentColor: 'border-red-600', textColor: 'text-red-700 dark:text-red-300', isAlert: true },
  critical: { accentColor: 'border-red-600', textColor: 'text-red-700 dark:text-red-300', isAlert: true },
}

function cardAccent(zone: ZoneCard): string {
  if (isDocumentCard(zone) && !props.familiarPlant) return 'border-amber-500'
  return severityStyles[zone.severity]?.accentColor ?? 'border-gray-400'
}

function onClick(zone: ZoneCard) {
  selectedZoneId.value = zone.zoneId
  emit('selectZone', zone.zoneId)
  if (isDocumentCard(zone)) return
  emit('navigateToRootCause', zone.zoneId)
}
</script>

<template>
  <div class="tiemac-panel p-5">
    <div class="flex flex-wrap items-center gap-2">
      <div class="text-[14px] uppercase tracking-wide font-semibold text-[#ff720d] dark:text-[#ecbe41]">Process Area Status</div>
      <span
        v-if="!props.familiarPlant && (props.runState === 'computing' || props.runState === 'partial')"
        class="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
      >
        <span class="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-current animate-pulse" />
        {{ props.runState === 'partial' ? 'Partial' : 'Computing' }}
      </span>
    </div>
    <div class="text-[15px] text-[#7f6a5b] dark:text-[#bfa898] mt-1 mb-4">
      {{ documentOnly && !props.familiarPlant ? 'Telemetry fills in when the read finishes.' : 'Select a process area card to focus Root Cause Analysis.' }}
    </div>
    <div
      v-if="statusBanner"
      class="mb-3 rounded-lg border border-[#e4d3c4] bg-[#f7f0e9] px-3 py-2.5 text-[15px] text-[#6f6259] dark:border-[#5f4f44] dark:bg-[#3a322e]/75 dark:text-[#dcc6b3]"
    >
      {{ statusBanner }}
    </div>
    <div
      v-else-if="showLegacyEmptyState && props.loading && !props.zones.length"
      class="mb-3 rounded-lg border border-[#e4d3c4] bg-[#f7f0e9] px-3 py-2.5 text-[15px] text-[#6f6259] dark:border-[#5f4f44] dark:bg-[#3a322e]/75 dark:text-[#dcc6b3]"
    >
      Loading process area status for the selected run...
    </div>
    <div
      v-else-if="showLegacyEmptyState && !props.zones.length"
      class="mb-3 rounded-lg border border-[#e4d3c4] bg-[#f7f0e9] px-3 py-2.5 text-[15px] text-[#6f6259] dark:border-[#5f4f44] dark:bg-[#3a322e]/75 dark:text-[#dcc6b3]"
    >
      {{ props.unavailableMessage || 'No process area status is available for the current scope.' }}
    </div>
    <div
      v-if="isAllFallback"
      class="mb-3 rounded-lg border border-[#e4d3c4] bg-[#f7f0e9] px-3 py-2.5 text-[15px] text-[#6f6259] dark:border-[#5f4f44] dark:bg-[#3a322e]/75 dark:text-[#dcc6b3]"
    >
      No live telemetry available for the selected run.
    </div>
    <div
      v-else-if="hasFallbackZones && hasLiveZones"
      class="mb-3 rounded-lg border border-[#e4d3c4] bg-[#f7f0e9] px-3 py-2.5 text-[15px] text-[#6f6259] dark:border-[#5f4f44] dark:bg-[#3a322e]/75 dark:text-[#dcc6b3]"
    >
      Some process areas are unavailable because live telemetry is missing for this run.
    </div>
    <div v-if="displayZones.length" class="space-y-3.5">
      <button
        v-for="zone in displayZones"
        :key="zone.zoneId"
        type="button"
          :class="[
          'w-full text-left border border-[#e4d3c4] dark:border-[#5f4f44] rounded-xl p-3.5 border-l-4 transition-all hover:border-[#c39a76] dark:hover:border-[#8f745f] cursor-pointer bg-white/90 dark:bg-[#302a27]/90',
          cardAccent(zone),
          selectedZoneId === zone.zoneId ? 'border-[#ff720d] bg-[#fff4ea] dark:border-[#ecbe41] dark:bg-[#3a322e]' : '',
        ]"
        @click="onClick(zone)"
      >
        <div class="flex items-start gap-2 mb-2">
          <div class="flex-1">
            <div class="flex items-center gap-2 mb-1">
              <div class="text-base font-semibold text-gray-900 dark:text-slate-50">
                {{ processAreaDisplayName(zone) }}
              </div>
              <div class="text-xs text-gray-500 dark:text-slate-400">
                ID: {{ zone.zoneId }}
              </div>
              <span
                v-if="zone.alertsCount > 0"
                class="px-1.5 py-0.5 bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300 text-[11px] font-semibold rounded"
              >
                {{ zone.alertsCount }} Active Alert{{ zone.alertsCount > 1 ? 's' : '' }}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-2 text-[13px] text-[#7f6a5b] dark:text-[#bfa898] mb-2.5">
              <span v-if="formatTime(zone.updatedAt)">Last Updated: {{ formatTime(zone.updatedAt) }}</span>
              <span
                v-if="!(props.familiarPlant && isDocumentCard(zone))"
                class="px-1.5 py-0.5 rounded bg-[#ffe8d7] text-[#9d6843] dark:bg-[#4a352a]/70 dark:text-[#ecbe41]"
              >
                Source: {{ formatSource(zone.source) }}
              </span>
              <span
                v-if="zoneHealth[zone.zoneId]"
                :class="[
                  'px-1.5 py-0.5 rounded text-[11px] font-medium',
                  zoneHealth[zone.zoneId].risk === 'healthy'
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                    : zoneHealth[zone.zoneId].risk === 'degraded'
                      ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                      : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
                ]"
              >
                Health: {{ Math.round(zoneHealth[zone.zoneId].score * 100) }}%
              </span>
            </div>
            <div
              :class="[
                'text-base mb-1.5 leading-relaxed',
                severityStyles[zone.severity]?.textColor ?? 'text-gray-700 dark:text-slate-100',
                severityStyles[zone.severity]?.isAlert ? 'font-medium' : '',
              ]"
            >
              {{ severityStyles[zone.severity]?.isAlert ? '⚠ ' : '' }}
              Status: {{ formatStatusLabel(zone.statusLabel) }}
            </div>
            <div v-if="!isDocumentCard(zone)" class="text-[15px] text-gray-500 dark:text-slate-400 mb-2.5">
              Severity: {{ zone.severity.charAt(0).toUpperCase() + zone.severity.slice(1) }}
            </div>
            <ul class="list-disc list-inside space-y-1 text-[15px] leading-relaxed text-gray-600 dark:text-slate-300 mb-3">
              <li v-for="(bullet, idx) in zone.bullets" :key="idx">{{ bullet }}</li>
            </ul>
            <div
              v-if="zone.throughput > 0"
              class="text-[15px] text-gray-700 dark:text-slate-200 font-semibold pt-2.5 border-t border-gray-200 dark:border-slate-700"
            >
              Current Throughput: {{ formatThroughput(zone.throughput) }} units/hr
            </div>
          </div>
        </div>
      </button>
    </div>
    <div v-if="displayZones.length" class="mt-4 text-[15px] text-gray-500 dark:text-slate-400 italic">
      Select a process area to update analysis.
    </div>
  </div>
</template>
