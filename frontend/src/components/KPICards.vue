<script setup lang="ts">
import type { KPIStat } from '../types'
import {
  formatKpiTimestampUtc,
  formatKpiValue,
  hasKpiProvenanceMeta,
  isKpiNoData,
  isKpiUnavailable,
} from '../utils/kpiPresentation'

const props = withDefaults(defineProps<{
  stats: KPIStat[]
  loading?: boolean
  error?: string | null
  unavailableMessage?: string | null
}>(), {
  loading: false,
  error: null,
  unavailableMessage: null,
})

function statusValueClass(status: string, kpi?: KPIStat): string {
  if (kpi && isKpiNoData(kpi)) return 'text-gray-500 dark:text-slate-400'
  if (status === 'success') return 'text-emerald-500'
  if (status === 'danger') return 'text-rose-400'
  if (status === 'warning') return 'text-amber-400'
  return 'text-[#9d6843] dark:text-[#ecbe41]'
}

const wholeNumberFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
const oneDecimalFormatter = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })

function displayKpiLabel(kpi: KPIStat): string {
  const clean = String(kpi.label ?? '').replace(/\bproxy\b/gi, '').replace(/\s+/g, ' ').trim()
  const normalizedId = String(kpi.id ?? '').toLowerCase()
  if (normalizedId === 'oee') return 'Overall Equipment Effectiveness'
  if (normalizedId === 'throughput') return 'Throughput'
  if (normalizedId === 'downtime') return 'Downtime'
  if (normalizedId === 'quality-yield' || normalizedId === 'quality_yield') return 'Quality Yield'
  return clean || 'KPI'
}

function displayDeltaLabel(kpi: KPIStat): string {
  const raw = String(kpi.deltaLabel ?? '').trim()
  if (!raw) return ''
  if (/proxy|gold|bucket|model|debug/i.test(raw)) return 'Estimated from available plant data.'
  return raw
}

function isMeaningfulDelta(kpi: KPIStat): boolean {
  if (isKpiUnavailable(kpi) || isKpiNoData(kpi)) return false
  const delta = Number(kpi.deltaValue)
  if (!Number.isFinite(delta)) return false
  const label = displayDeltaLabel(kpi).toLowerCase()
  if (label.includes('proxy')) return false
  const unit = (kpi.unit ?? '').toLowerCase()
  const threshold = unit === 'rows/hr' || unit === 'units/hr' ? 1 : 0.1
  return Math.abs(delta) >= threshold
}

function formatDelta(kpi: KPIStat): string {
  const delta = Number(kpi.deltaValue)
  if (!Number.isFinite(delta)) return '0'
  const unit = (kpi.unit ?? '').toLowerCase()
  if (unit === 'rows/hr' || unit === 'units/hr') {
    const rounded = Math.round(delta)
    const prefix = rounded > 0 ? '+' : ''
    return `${prefix}${wholeNumberFormatter.format(rounded)}`
  }
  const rounded = Math.round(delta * 10) / 10
  const prefix = rounded > 0 ? '+' : ''
  return `${prefix}${oneDecimalFormatter.format(rounded)}`
}

function hasDeltaNote(kpi: KPIStat): boolean {
  const label = displayDeltaLabel(kpi)
  if (!label) return false
  if (label.toLowerCase().includes('proxy')) return false
  return !isMeaningfulDelta(kpi)
}
</script>

<template>
  <div class="space-y-3.5">
    <div class="text-base font-semibold uppercase tracking-wide text-[#ff720d] dark:text-[#ecbe41]">KPI Snapshot</div>

    <div v-if="props.loading && !props.stats.length" class="tiemac-panel p-4 text-base text-gray-500 dark:text-slate-400">
      Loading KPI cards for the selected run...
    </div>
    <div v-else-if="props.error && !props.stats.length" class="tiemac-panel p-4 text-base text-red-600 dark:text-red-400">
      KPI cards are unavailable for the current scope.
    </div>
    <div v-else-if="!props.stats.length" class="tiemac-panel p-4 text-base text-gray-500 dark:text-slate-400">
      {{ props.unavailableMessage || 'No KPI data found for the selected run and time window.' }}
    </div>
    <div v-else class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
    <div
      v-for="kpi in props.stats"
      :key="kpi.id"
      class="tiemac-panel p-5"
    >
      <div class="text-[12px] uppercase tracking-wide text-[#7f6a5b] dark:text-[#bfa898] mb-2">{{ displayKpiLabel(kpi) }}</div>
      <div :class="[isKpiNoData(kpi) ? 'text-[24px]' : 'text-[34px]', 'leading-tight font-semibold mb-1.5 text-gray-900 dark:text-slate-50', statusValueClass(kpi.status, kpi)]">
        {{ formatKpiValue(kpi) }}
        <span v-if="kpi.unit && !isKpiUnavailable(kpi) && !isKpiNoData(kpi)" class="text-[14px] text-[#7f6a5b] dark:text-[#bfa898] ml-1">{{ kpi.unit }}</span>
      </div>
      <div
        v-if="isMeaningfulDelta(kpi)"
        class="flex items-center gap-1 text-[12px]"
      >
        <svg
          v-if="kpi.deltaValue >= 0"
          class="w-3.5 h-3.5 text-gray-600"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
        </svg>
        <svg
          v-else
          class="w-3.5 h-3.5 text-gray-600"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 17h8m0 0V9m0 8l-8-8-4 4-6-6" />
        </svg>
        <span class="text-gray-700 dark:text-slate-200 font-medium">{{ formatDelta(kpi) }}</span>
        <span v-if="displayDeltaLabel(kpi)" class="text-gray-500 dark:text-slate-400">{{ displayDeltaLabel(kpi) }}</span>
      </div>
      <div v-else-if="hasDeltaNote(kpi)" class="text-[11px] text-gray-500 dark:text-slate-400">
        {{ displayDeltaLabel(kpi) }}
      </div>
      <div v-if="hasKpiProvenanceMeta(kpi)" class="mt-2 pt-2 border-t border-gray-200/60 dark:border-slate-700/60 space-y-0.5 text-[11px] text-gray-500 dark:text-slate-400">
        <div v-if="kpi.sourceLabel"><span class="font-medium text-gray-600 dark:text-slate-300">Source:</span> {{ kpi.sourceLabel }}<span v-if="kpi.unit && isKpiNoData(kpi)"> ({{ kpi.unit }})</span></div>
        <div v-if="kpi.windowLabel"><span class="font-medium text-gray-600 dark:text-slate-300">Window:</span> {{ kpi.windowLabel }}</div>
        <div v-if="kpi.timestampUtc"><span class="font-medium text-gray-600 dark:text-slate-300">As of:</span> {{ formatKpiTimestampUtc(kpi.timestampUtc) }}</div>
      </div>
    </div>
    </div>
  </div>
</template>
