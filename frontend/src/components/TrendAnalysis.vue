<script setup lang="ts">
import { ref, computed } from 'vue'
import type { ForecastResponse } from '../types'

const props = defineProps<{
  forecast?: ForecastResponse | null
  loading?: boolean
  unavailableMessage?: string | null
  theme?: 'light' | 'dark'
  timeRangeStartUtc?: string
  timeRangeEndUtc?: string
}>()

type ChartDatum = {
  label: string
  timestampUtc?: string
  phase?: string
  actual: number | null
  predicted: number | null
  predictedLower: number | null
  predictedUpper: number | null
}

const hoveredIndex = ref<number | null>(null)
const isDark = computed(() => props.theme !== 'light')
const uiColors = computed(() => ({
  grid: isDark.value ? '#574538' : '#d7c0ac',
  axis: isDark.value ? '#c3ab95' : '#7f6a5b',
  tooltipBg: isDark.value ? 'rgba(42, 38, 37, 0.96)' : 'rgba(255, 251, 245, 0.98)',
  tooltipBorder: isDark.value ? 'rgba(236, 190, 65, 0.45)' : 'rgba(157, 104, 67, 0.32)',
  tooltipText: isDark.value ? '#f2e7dd' : '#2f251e',
}))

const VIEW_W = 1280
const VIEW_H = 258
const plot = { left: 64, right: 1238, top: 24, bottom: 190 }

function finiteNumber(value: unknown): number | null {
  if (value == null) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function formatTime(timestampUtc?: string): string {
  if (!timestampUtc) return ''
  const ts = new Date(timestampUtc)
  if (Number.isNaN(ts.getTime())) return ''
  return ts.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function formatDateTime(timestampUtc?: string): string {
  if (!timestampUtc) return ''
  const ts = new Date(timestampUtc)
  if (Number.isNaN(ts.getTime())) return ''
  return ts.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function sanitizeOperatorText(raw?: string | null): string {
  const text = String(raw ?? '').trim()
  const blocked = /(huber|gold features|proxy|bucket\(s\)|bucket|forecast step|baseline guardrail|naive|model underperformed|raw model|feature)/i
  if (!text || blocked.test(text)) return ''
  return text.replace(/\s+/g, ' ')
}

function downsample<T>(items: T[], maxItems: number): T[] {
  if (items.length <= maxItems) return items
  const out: T[] = []
  const last = items.length - 1
  for (let i = 0; i < maxItems; i += 1) {
    out.push(items[Math.round((i / Math.max(maxItems - 1, 1)) * last)])
  }
  return out
}

const metricLabel = computed(() => props.forecast?.metricLabel || 'Throughput forecast')
const unitLabel = computed(() => props.forecast?.unit || 'units/hr')
const horizonLabel = computed(() => props.forecast?.horizonLabel || props.forecast?.horizon || 'selected horizon')

const chartData = computed<ChartDatum[]>(() => {
  const points = props.forecast?.points ?? []
  const prepared = points
    .map((p, index) => ({
      index,
      timestampUtc: p.timestampUtc,
      phase: p.phase,
      actual: finiteNumber(p.actual),
      predicted: finiteNumber(p.predicted),
      predictedLower: finiteNumber(p.predictedLower),
      predictedUpper: finiteNumber(p.predictedUpper),
    }))
    .filter((p) => p.actual != null || p.predicted != null)
    .sort((a, b) => {
      const at = a.timestampUtc ? new Date(a.timestampUtc).getTime() : Number.NaN
      const bt = b.timestampUtc ? new Date(b.timestampUtc).getTime() : Number.NaN
      if (Number.isNaN(at) || Number.isNaN(bt)) return a.index - b.index
      return at - bt
    })

  const history = prepared.filter((p) => String(p.phase ?? '').startsWith('history') || p.actual != null)
  const forecast = prepared.filter((p) => String(p.phase ?? '').startsWith('forecast') || (p.predicted != null && p.actual == null))
  return [...downsample(history, 48), ...downsample(forecast, 80)].map((p) => ({
    label: formatTime(p.timestampUtc) || `Point ${p.index + 1}`,
    timestampUtc: p.timestampUtc,
    phase: p.phase,
    actual: p.actual,
    predicted: p.predicted,
    predictedLower: p.predictedLower,
    predictedUpper: p.predictedUpper,
  }))
})

const hasChartData = computed(() => chartData.value.length > 0)
const hasForecast = computed(() => chartData.value.some((p) => p.predicted != null))

const chartScale = computed(() => {
  const values = chartData.value
    .flatMap((d) => [d.actual, d.predicted, d.predictedLower, d.predictedUpper])
    .filter((v): v is number => v != null && Number.isFinite(v))
  if (!values.length) return { min: 0, max: 1 }
  const min = Math.min(...values)
  const max = Math.max(...values)
  const padding = Math.max((max - min) * 0.16, Math.abs(max) * 0.04, 1)
  return { min: Math.max(0, min - padding), max: max + padding }
})

const chartPoints = computed(() => {
  const { min, max } = chartScale.value
  const range = max - min || 1
  return chartData.value.map((d, i) => {
    const x = chartData.value.length > 1
      ? plot.left + (i / (chartData.value.length - 1)) * (plot.right - plot.left)
      : (plot.left + plot.right) / 2
    const yFor = (value: number | null) => (value == null ? null : plot.bottom - ((value - min) / range) * (plot.bottom - plot.top))
    return {
      ...d,
      x,
      actualY: yFor(d.actual),
      predictedY: yFor(d.predicted),
      predictedLowerY: yFor(d.predictedLower),
      predictedUpperY: yFor(d.predictedUpper),
    }
  })
})

function linePath(points: Array<{ x: number; y: number }>): string {
  if (!points.length) return ''
  return points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')
}

const actualSeries = computed(() => chartPoints.value.filter((p) => p.actualY != null).map((p) => ({ x: p.x, y: Number(p.actualY) })))
const forecastSeries = computed(() => {
  const forecast = chartPoints.value.filter((p) => p.predictedY != null).map((p) => ({ x: p.x, y: Number(p.predictedY) }))
  const lastActual = [...chartPoints.value].reverse().find((p) => p.actualY != null)
  return lastActual && forecast.length ? [{ x: lastActual.x, y: Number(lastActual.actualY) }, ...forecast] : forecast
})
const bandPath = computed(() => {
  const upper = chartPoints.value.filter((p) => p.predictedUpperY != null).map((p) => ({ x: p.x, y: Number(p.predictedUpperY) }))
  const lower = chartPoints.value.filter((p) => p.predictedLowerY != null).map((p) => ({ x: p.x, y: Number(p.predictedLowerY) })).reverse()
  if (!upper.length || !lower.length) return ''
  return `${linePath(upper)} ${lower.map((p) => `L ${p.x} ${p.y}`).join(' ')} Z`
})
const pathActual = computed(() => linePath(actualSeries.value))
const pathForecast = computed(() => linePath(forecastSeries.value))

const forecastStartPoint = computed(() => chartPoints.value.find((p) => p.predictedY != null) ?? null)
const yTicks = computed(() => {
  const { min, max } = chartScale.value
  const step = (max - min) / 4
  return [0, 1, 2, 3, 4].map((i) => {
    const value = max - i * step
    const y = plot.top + (i / 4) * (plot.bottom - plot.top)
    return { y, label: value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2) }
  })
})
const xTicks = computed(() => {
  if (chartPoints.value.length <= 7) return chartPoints.value
  const candidates = downsample(chartPoints.value, 6)
  const start = forecastStartPoint.value
  const merged = start ? [...candidates, start] : candidates
  return [...new Map(merged.map((p) => [Math.round(p.x), p])).values()].sort((a, b) => a.x - b.x)
})

const plottedWindowLabel = computed(() => {
  const first = chartData.value[0]?.timestampUtc
  const last = chartData.value[chartData.value.length - 1]?.timestampUtc
  if (!first || !last) return ''
  return `${formatDateTime(first)} - ${formatDateTime(last)}`
})
const summaryText = computed(() => {
  const clean = sanitizeOperatorText(props.forecast?.summary)
  if (clean) return clean
  const trend = String(props.forecast?.trend ?? '').toLowerCase()
  if (trend === 'increasing') return `Throughput is expected to increase slightly over the ${horizonLabel.value}.`
  if (trend === 'decreasing') return `Throughput may decrease over the ${horizonLabel.value}. Check the selected area before increasing output.`
  if (trend === 'stable') return `Throughput is expected to stay stable over the ${horizonLabel.value}.`
  return 'Not enough recent data to forecast reliably. Choose a larger time window or run the model again.'
})
const whatThisMeans = computed(() => {
  const trend = String(props.forecast?.trend ?? '').toLowerCase()
  if (trend === 'increasing') return 'Output is expected to improve modestly. Keep watching the selected area for demand or staffing changes.'
  if (trend === 'decreasing') return 'Output may slow down. Check the selected area before increasing production targets.'
  if (trend === 'stable') return 'No major throughput change is expected in this horizon.'
  return 'The model needs more recent plant data before it can give a reliable outlook.'
})
const emptyMessage = computed(() => {
  if (props.loading) return 'Building forecast...'
  const raw = String(props.unavailableMessage ?? '').trim()
  const normalized = raw.toLowerCase()
  if (normalized.includes('forecasting model not selected') || normalized.includes('forecasting was not selected')) {
    return 'Forecasting was not selected in Configuration.'
  }
  if (normalized.includes('spark_materialization_failed')) {
    return 'Forecast could not be loaded. Check the selected plant/time window and try again.'
  }
  return 'Not enough recent plant data to forecast. Choose a larger time window or run the model again.'
})

function onSvgMouseMove(event: MouseEvent) {
  const svg = event.currentTarget as SVGSVGElement
  if (!svg || !chartPoints.value.length) return
  const bounds = svg.getBoundingClientRect()
  const mouseX = ((event.clientX - bounds.left) / bounds.width) * VIEW_W
  hoveredIndex.value = chartPoints.value.reduce((nearest, pt, idx) => {
    return Math.abs(pt.x - mouseX) < Math.abs(chartPoints.value[nearest].x - mouseX) ? idx : nearest
  }, 0)
}

const hoveredPoint = computed(() => (hoveredIndex.value === null ? null : chartPoints.value[hoveredIndex.value] ?? null))
</script>

<template>
  <div class="tiemac-panel p-5">
    <div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between mb-4">
      <div>
        <div class="text-[14px] uppercase tracking-wide font-semibold text-[#8c661e] dark:text-[#ecbe41]">Trend Outlook</div>
        <div class="text-sm text-gray-600 dark:text-slate-300">
          Expected production trend for the selected plant and time window.
        </div>
        <div v-if="hasChartData && plottedWindowLabel" class="mt-1 text-xs text-amber-700 dark:text-amber-300">
          {{ metricLabel }} ({{ unitLabel }}) for {{ horizonLabel }} - {{ plottedWindowLabel }}
        </div>
        <div v-if="props.forecast?.provenanceLabel" class="mt-1 text-xs text-gray-500 dark:text-slate-400">
          Provenance: {{ props.forecast.provenanceLabel }}
        </div>
      </div>
      <div v-if="hasChartData" class="flex flex-wrap gap-3 text-[13px]">
        <span class="inline-flex items-center gap-1 text-gray-700 dark:text-slate-300">
          <span class="w-5 h-0.5 bg-[#ff720d]" />
          Recent actual
        </span>
        <span class="inline-flex items-center gap-1 text-gray-700 dark:text-slate-300">
          <span class="w-5 h-0.5 border-t-2 border-dashed border-[#ecbe41]" />
          Future forecast
        </span>
      </div>
    </div>

    <div class="h-64 border border-gray-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-950/85 overflow-x-auto">
      <div
        v-if="!hasChartData"
        class="h-full flex items-center justify-center px-6 text-center text-base text-gray-500 dark:text-slate-400"
      >
        {{ emptyMessage }}
      </div>
      <div class="w-full min-w-[880px] h-full relative">
        <svg
          v-if="hasChartData"
          class="w-full h-full"
          :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`"
          preserveAspectRatio="xMidYMid meet"
          @mousemove="onSvgMouseMove"
          @mouseleave="hoveredIndex = null"
        >
          <line
            v-for="tick in yTicks"
            :key="`grid-y-${tick.y}`"
            :x1="plot.left"
            :y1="tick.y"
            :x2="plot.right"
            :y2="tick.y"
            :stroke="uiColors.grid"
            stroke-width="0.8"
            stroke-dasharray="3 3"
          />
          <text v-for="tick in yTicks" :key="`label-${tick.y}`" x="8" :y="tick.y + 2" :fill="uiColors.axis" font-size="12">
            {{ tick.label }}
          </text>
          <line
            v-if="forecastStartPoint"
            :x1="forecastStartPoint.x"
            :y1="plot.top"
            :x2="forecastStartPoint.x"
            :y2="plot.bottom"
            stroke="#9d6843"
            stroke-width="1.2"
            stroke-dasharray="5 4"
          />
          <text
            v-if="forecastStartPoint"
            :x="Math.min(forecastStartPoint.x + 8, plot.right - 128)"
            :y="plot.top + 14"
            fill="#9d6843"
            font-size="12"
          >
            Forecast starts
          </text>

          <path v-if="bandPath" :d="bandPath" fill="#ecbe41" opacity="0.13" />
          <path
            v-if="pathActual"
            :d="pathActual"
            fill="none"
            stroke="#ff720d"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <path
            v-if="pathForecast"
            :d="pathForecast"
            fill="none"
            stroke="#ecbe41"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-dasharray="7 5"
          />

          <circle
            v-for="(pt, idx) in chartPoints.filter((item) => item.actualY != null)"
            :key="`actual-pt-${idx}`"
            :cx="pt.x"
            :cy="pt.actualY ?? 0"
            r="3"
            :fill="isDark ? '#2f2926' : '#ffffff'"
            stroke="#ff720d"
            stroke-width="1.3"
            style="pointer-events: none"
          />
          <circle
            v-for="(pt, idx) in chartPoints.filter((item) => item.predictedY != null)"
            :key="`forecast-pt-${idx}`"
            :cx="pt.x"
            :cy="pt.predictedY ?? 0"
            r="2.8"
            :fill="isDark ? '#2f2926' : '#ffffff'"
            stroke="#ecbe41"
            stroke-width="1.2"
            style="pointer-events: none"
          />

          <text
            v-for="tick in xTicks"
            :key="`xtick-${tick.label}-${Math.round(tick.x)}`"
            :x="tick.x"
            y="220"
            text-anchor="middle"
            :fill="uiColors.axis"
            font-size="12"
          >
            {{ tick.label }}
          </text>
          <text :x="(plot.left + plot.right) / 2" y="242" text-anchor="middle" :fill="uiColors.axis" font-size="12">
            Time
          </text>

          <line
            v-if="hoveredPoint"
            :x1="hoveredPoint.x"
            :y1="plot.top"
            :x2="hoveredPoint.x"
            :y2="plot.bottom"
            stroke="#ff720d"
            stroke-opacity="0.42"
            stroke-dasharray="2 2"
          />
        </svg>

        <div
          v-if="hoveredPoint"
          class="absolute z-10 px-3 py-2 text-[12px] rounded border pointer-events-none shadow"
          :style="{
            backgroundColor: uiColors.tooltipBg,
            borderColor: uiColors.tooltipBorder,
            color: uiColors.tooltipText,
            left: `${Math.min(Math.max((hoveredPoint.x / VIEW_W) * 100, 8), 78)}%`,
            top: '14%',
          }"
        >
          <div class="font-semibold text-[#ecbe41] mb-1">{{ formatDateTime(hoveredPoint.timestampUtc) || hoveredPoint.label }}</div>
          <div v-if="hoveredPoint.actual != null">Actual: <span style="color:#ff720d">{{ Number(hoveredPoint.actual).toFixed(1) }} {{ unitLabel }}</span></div>
          <div v-if="hoveredPoint.predicted != null">Forecast: <span style="color:#ecbe41">{{ Number(hoveredPoint.predicted).toFixed(1) }} {{ unitLabel }}</span></div>
          <div v-if="hoveredPoint.predictedLower != null && hoveredPoint.predictedUpper != null">
            Expected range: <span>{{ Number(hoveredPoint.predictedLower).toFixed(1) }} - {{ Number(hoveredPoint.predictedUpper).toFixed(1) }}</span>
          </div>
        </div>
      </div>
    </div>

    <div v-if="hasChartData" class="mt-3 grid gap-3 md:grid-cols-[1.2fr_0.8fr]">
      <div class="rounded border border-amber-200/70 dark:border-amber-400/20 bg-amber-50/70 dark:bg-amber-950/20 px-4 py-3">
        <div class="text-xs font-semibold uppercase tracking-wide text-[#8c661e] dark:text-[#ecbe41]">What this means</div>
        <div class="mt-1 text-sm text-gray-700 dark:text-slate-200">{{ summaryText }}</div>
        <div class="mt-1 text-xs text-gray-600 dark:text-slate-400">{{ whatThisMeans }}</div>
      </div>
      <div class="rounded border border-gray-200 dark:border-slate-700 px-4 py-3 text-sm text-gray-700 dark:text-slate-300">
        <div class="font-semibold text-gray-800 dark:text-slate-100">Forecast horizon: {{ horizonLabel }}</div>
        <div class="mt-1">Forecast begins after the latest actual reading.</div>
        <div v-if="hasForecast && props.forecast?.confidenceScore" class="mt-1">
          Reliability: {{ Math.round(Number(props.forecast.confidenceScore) * 100) }}%
        </div>
      </div>
    </div>
  </div>
</template>
