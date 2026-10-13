<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { fetchHealthMonitoring } from '../api/dashboard'
import type { ModelingContextContract, ZoneCard } from '../types'
import { isOperationalLiveSource } from '../utils/sourceState'

const props = defineProps<{
  zones: ZoneCard[]
  loading?: boolean
  deferHealth?: boolean
  context?: ModelingContextContract | null
  unavailableMessage?: string | null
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
  return new Date(isoString).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
}

function formatSource(source?: string): string {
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
const hasLiveZones = computed(() => liveZones.value.length > 0)
const hasFallbackZones = computed(() => props.zones.some((zone) => zone.source === 'fallback'))
const isAllFallback = computed(() => hasFallbackZones.value && !hasLiveZones.value)
const displayZones = computed(() => liveZones.value)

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

function onClick(zone: ZoneCard) {
  selectedZoneId.value = zone.zoneId
  emit('selectZone', zone.zoneId)
  emit('navigateToRootCause', zone.zoneId)
}
</script>

<template>
  <div class="tiemac-panel p-5">
    <div class="text-[14px] uppercase tracking-wide font-semibold text-[#ff720d] dark:text-[#ecbe41]">Process Area Status</div>
    <div class="text-[15px] text-[#7f6a5b] dark:text-[#bfa898] mt-1 mb-4">Select a process area card to focus Root Cause Analysis.</div>
    <div
      v-if="props.loading && !props.zones.length"
      class="mb-3 rounded-lg border border-[#e4d3c4] bg-[#f7f0e9] px-3 py-2.5 text-[15px] text-[#6f6259] dark:border-[#5f4f44] dark:bg-[#3a322e]/75 dark:text-[#dcc6b3]"
    >
      Loading process area status for the selected run...
    </div>
    <div
      v-else-if="!props.zones.length"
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
          severityStyles[zone.severity]?.accentColor ?? 'border-gray-400',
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
              <span>Last Updated: {{ formatTime(zone.updatedAt) }}</span>
              <span class="px-1.5 py-0.5 rounded bg-[#ffe8d7] text-[#9d6843] dark:bg-[#4a352a]/70 dark:text-[#ecbe41]">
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
            <div class="text-[15px] text-gray-500 dark:text-slate-400 mb-2.5">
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
