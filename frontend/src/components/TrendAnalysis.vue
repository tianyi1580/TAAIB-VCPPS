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

const hoveredIndex = ref<number | null>(null)
type ChartDatum = { label: string; actual: number; predicted: number; residual: number }

const isDark = computed(() => props.theme !== 'light')
const uiColors = computed(() => ({
  grid: isDark.value ? '#574538' : '#d7c0ac',
  axis: isDark.value ? '#c3ab95' : '#7f6a5b',
  tooltipBg: isDark.value ? 'rgba(42, 38, 37, 0.96)' : 'rgba(255, 251, 245, 0.98)',
  tooltipBorder: isDark.value ? 'rgba(236, 190, 65, 0.45)' : 'rgba(157, 104, 67, 0.32)',
  tooltipText: isDark.value ? '#f2e7dd' : '#2f251e',
}))

function buildTickLabel(index: number, total: number): string {
  const start = props.timeRangeStartUtc ? new Date(props.timeRangeStartUtc) : null
  const end = props.timeRangeEndUtc ? new Date(props.timeRangeEndUtc) : null
  if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || total <= 1) {
    return `Point ${index + 1}`
  }
  const ratio = index / Math.max(total - 1, 1)
  const sample = new Date(start.getTime() + (end.getTime() - start.getTime()) * ratio)
  return sample.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

const chartData = computed<ChartDatum[]>(() => {
  if (props.forecast?.points?.length) {
    const src = props.forecast.points
    return src.map((p, index) => ({
      label: buildTickLabel(index, src.length),
      actual: p.actual,
      predicted: p.predicted,
      residual: p.residual,
    }))
  }
  return []
})
const hasChartData = computed(() => chartData.value.length > 0)

const chartScale = computed(() => {
  const values = chartData.value.flatMap((d) => [d.actual, d.predicted])
  if (!values.length) return { min: 0, max: 1 }
  const min = Math.min(...values)
  const max = Math.max(...values)
  const padding = (max - min) * 0.15 || 1
  return { min: min - padding, max: max + padding }
})

const VIEW_W = 1280
const VIEW_H = 248
const plot = { left: 64, right: 1240, top: 24, bottom: 188 }

const chartPoints = computed(() => {
  const { min, max } = chartScale.value
  const range = max - min || 1
  return chartData.value.map((d, i) => {
    const x = chartData.value.length > 1
      ? plot.left + (i / (chartData.value.length - 1)) * (plot.right - plot.left)
      : (plot.left + plot.right) / 2
    const actualY = plot.bottom - ((d.actual - min) / range) * (plot.bottom - plot.top)
    const predictedY = plot.bottom - ((d.predicted - min) / range) * (plot.bottom - plot.top)
    return { ...d, x, actualY, predictedY }
  })
})

function smoothPath(points: Array<{ x: number; y: number }>): string {
  if (!points.length) return ''
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`
  let d = `M ${points[0].x} ${points[0].y}`
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1]
    const curr = points[i]
    const cx = (prev.x + curr.x) / 2
    d += ` C ${cx} ${prev.y}, ${cx} ${curr.y}, ${curr.x} ${curr.y}`
  }
  return d
}

const pathActual = computed(() => smoothPath(chartPoints.value.map((p) => ({ x: p.x, y: p.actualY }))))
const pathPredicted = computed(() => smoothPath(chartPoints.value.map((p) => ({ x: p.x, y: p.predictedY }))))

const yTicks = computed(() => {
  const { min, max } = chartScale.value
  const step = (max - min) / 4
  return [0, 1, 2, 3, 4].map((i) => {
    const value = max - i * step
    const y = plot.top + (i / 4) * (plot.bottom - plot.top)
    return { y, label: value.toFixed(value >= 10 ? 1 : 2) }
  })
})

const xTicks = computed(() => chartPoints.value)

function onSvgMouseMove(event: MouseEvent) {
  const svg = event.currentTarget as SVGSVGElement
  if (!svg || !chartPoints.value.length) return
  const bounds = svg.getBoundingClientRect()
  const mouseX = ((event.clientX - bounds.left) / bounds.width) * VIEW_W
  let nearest = 0
  let minDist = Number.POSITIVE_INFINITY
  chartPoints.value.forEach((pt, idx) => {
    const dist = Math.abs(pt.x - mouseX)
    if (dist < minDist) {
      minDist = dist
      nearest = idx
    }
  })
  hoveredIndex.value = nearest
}

const hoveredPoint = computed(() => (hoveredIndex.value === null ? null : chartPoints.value[hoveredIndex.value] ?? null))

const trendSummaryLabel = computed(() => {
  const raw = (props.forecast?.summary ?? '').trim()
  if (!raw) return 'Trend outlook generated from the selected run window.'
  if (raw.toLowerCase().includes('run-level throughput forecast using naive last over live gold features')) {
    return 'Run-level throughput outlook generated from the current live feature window.'
  }
  return raw
})
</script>

<template>
  <div class="tiemac-panel p-5">
    <div class="flex items-center justify-between mb-4">
      <div>
        <div class="text-[14px] uppercase tracking-wide font-semibold text-[#8c661e] dark:text-[#ecbe41]">Trend Outlook</div>
        <div class="text-sm text-gray-600 dark:text-slate-300">
          Run-level throughput outlook for the selected workflow scope.
        </div>
      </div>
      <div class="flex gap-3 text-[13px]">
        <span class="inline-flex items-center gap-1 text-gray-700 dark:text-slate-300">
          <span class="w-5 h-0.5 bg-[#ff720d]" />
          Actual
        </span>
        <span class="inline-flex items-center gap-1 text-gray-700 dark:text-slate-300">
          <span class="w-5 h-0.5 bg-[#ecbe41]" />
          Predicted
        </span>
      </div>
    </div>

    <div class="h-64 border border-gray-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-950/85 overflow-x-auto">
      <div
        v-if="!hasChartData"
        class="h-full flex items-center justify-center text-base text-gray-500 dark:text-slate-400"
      >
        {{
          props.loading
            ? 'Loading forecast trend for the selected run...'
            : (props.unavailableMessage || 'No forecast trend is available for the current scope.')
        }}
      </div>
      <div class="w-full min-w-[960px] h-full relative">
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
          <line
            v-for="tick in xTicks"
            :key="`grid-x-${tick.label}`"
            :x1="tick.x"
            :y1="plot.top"
            :x2="tick.x"
            :y2="plot.bottom"
            :stroke="uiColors.grid"
            stroke-width="0.7"
            stroke-dasharray="3 3"
          />

          <text v-for="tick in yTicks" :key="`label-${tick.y}`" x="8" :y="tick.y + 2" :fill="uiColors.axis" font-size="12">
            {{ tick.label }}
          </text>
          <text
            v-for="tick in xTicks"
            :key="`xtick-${tick.label}`"
            :x="tick.x"
            y="216"
            text-anchor="middle"
            :fill="uiColors.axis"
            font-size="12"
          >
            {{ tick.label }}
          </text>

          <text
            :x="(plot.left + plot.right) / 2"
            y="236"
            text-anchor="middle"
            :fill="uiColors.axis"
            font-size="12"
          >
            Timeline (local time)
          </text>

          <path
            v-if="pathActual"
            :d="pathActual"
            fill="none"
            stroke="#ff720d"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            :style="{ filter: isDark ? 'drop-shadow(0 0 0.8px #ff720d)' : 'none' }"
          />

          <path
            v-if="pathPredicted"
            :d="pathPredicted"
            fill="none"
            stroke="#ecbe41"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-dasharray="4 3"
            :style="{ filter: isDark ? 'drop-shadow(0 0 0.8px #ecbe41)' : 'none' }"
          />

          <circle
            v-for="(pt, idx) in chartPoints"
            :key="`actual-pt-${idx}`"
            :cx="pt.x"
            :cy="pt.actualY"
            r="3"
            :fill="isDark ? '#2f2926' : '#ffffff'"
            stroke="#ff720d"
            stroke-width="1.3"
            style="pointer-events: none"
          />

          <circle
            v-for="(pt, idx) in chartPoints"
            :key="`predicted-pt-${idx}`"
            :cx="pt.x"
            :cy="pt.predictedY"
            r="2.7"
            :fill="isDark ? '#2f2926' : '#ffffff'"
            stroke="#ecbe41"
            stroke-width="1.2"
            style="pointer-events: none"
          />

          <line
            v-if="hoveredPoint"
            :x1="hoveredPoint.x"
            :y1="plot.top"
            :x2="hoveredPoint.x"
            :y2="plot.bottom"
            stroke="#ff720d"
            stroke-opacity="0.45"
            stroke-dasharray="2 2"
          />
          <circle
            v-if="hoveredPoint"
            :cx="hoveredPoint.x"
            :cy="hoveredPoint.actualY"
            r="4.2"
            fill="#ff720d"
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
            top: '16%',
          }"
        >
          <div class="font-semibold text-[#ecbe41] mb-1">{{ hoveredPoint.label }}</div>
          <div>actual: <span style="color:#ff720d">{{ Number(hoveredPoint.actual).toFixed(3) }}</span></div>
          <div>predicted: <span style="color:#ecbe41">{{ Number(hoveredPoint.predicted).toFixed(3) }}</span></div>
          <div>residual: <span>{{ Number(hoveredPoint.residual).toFixed(3) }}</span></div>
        </div>
      </div>
    </div>

    <div
      v-if="hasChartData"
      class="mt-2 text-[13px] text-gray-600 dark:text-slate-400 italic text-center"
    >
      {{ trendSummaryLabel }}
    </div>
  </div>
</template>
