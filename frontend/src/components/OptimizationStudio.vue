<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { createReviewRequest, fetchOptimizationComparison, refreshDashboardRun } from '../api/dashboard'
import type {
  ModelingContextContract,
  OptimizationChartPoint,
  OptimizationComparisonResponse,
  OptimizationMetric,
  OptimizationRecommendedAction,
} from '../types'
import { shortRunLabel } from '../utils/displayLabels'

const props = defineProps<{
  context?: ModelingContextContract | null
}>()

const optimization = ref<OptimizationComparisonResponse | null>(null)
const loading = ref(true)
const selectionUpdating = ref(false)
const error = ref<string | null>(null)
const refreshing = ref(false)
const refreshMessage = ref<string | null>(null)
const reviewCreating = ref(false)
const reviewMessage = ref<string | null>(null)
const selectedActionId = ref<string | null>(null)
const hoveredIndex = ref<number | null>(null)

const summary = computed(() => optimization.value?.summary ?? null)
const actionCards = computed<OptimizationRecommendedAction[]>(() => summary.value?.recommendedActionDetails ?? [])
const comparisonData = computed<OptimizationMetric[]>(() => optimization.value?.metrics ?? [])
const chartPoints = computed<OptimizationChartPoint[]>(() => optimization.value?.chartPoints ?? [])
const conflicts = computed(() => optimization.value?.conflicts ?? [])
const hasOptimizationData = computed(() => Boolean(optimization.value && summary.value && chartPoints.value.length))
const hasScenarioShift = computed(() => comparisonData.value.some((metric) => Math.abs(metric.deltaVsBaseline) > 0.01))
const throughputMetric = computed(() => comparisonData.value.find((metric) => metric.metric.toLowerCase() === 'throughput') ?? null)

const baselineThroughputLabel = computed(() => metricValue(summary.value?.forecastNoActionThroughput ?? 0, summary.value?.chartUnit ?? 'units/hr'))
const currentThroughputLabel = computed(() => metricValue(summary.value?.currentThroughput ?? 0, summary.value?.chartUnit ?? 'units/hr'))
const selectedThroughputLabel = computed(() => metricValue(summary.value?.selectedScenarioThroughput ?? summary.value?.forecastNoActionThroughput ?? 0, summary.value?.chartUnit ?? 'units/hr'))
const throughputDeltaLabel = computed(() => {
  if (!throughputMetric.value) return '0.0%'
  const delta = throughputMetric.value.deltaPctVsBaseline
  return `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%`
})
const comparisonHeadline = computed(() => {
  if (!throughputMetric.value) return 'Throughput comparison against the no-action baseline'
  const delta = throughputMetric.value.deltaVsBaseline
  const absDelta = Math.abs(delta)
  const direction = delta >= 0 ? 'improvement' : 'decline'
  return `${delta >= 0 ? '+' : '-'}${absDelta.toFixed(absDelta >= 100 ? 0 : 1)} ${throughputMetric.value.unit} ${direction} vs no-action baseline`
})
const conflictMessage = computed(() => summary.value?.conflictMessage || conflicts.value[0]?.reason || '')
const canSubmitForApproval = computed(() => {
  return Boolean(
    !loading.value
    && !reviewCreating.value
    && props.context?.tenantId
    && props.context?.vcppsId
    && props.context?.runId
    && selectedActionId.value
    && !summary.value?.hasConflicts
  )
})

function metricValue(value: number, unit: string): string {
  const maxFractionDigits = /%|idx/i.test(unit) ? 2 : 1
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: maxFractionDigits }).format(value)} ${unit}`.trim()
}

function isPositiveOutcome(metric: OptimizationMetric): boolean {
  const lowered = metric.metric.toLowerCase()
  if (lowered.includes('downtime') || lowered.includes('energy')) return metric.deltaVsBaseline <= 0
  return metric.deltaVsBaseline >= 0
}

function deltaClass(metric: OptimizationMetric): string {
  if (Math.abs(metric.deltaVsBaseline) <= 0.01) return 'text-slate-600 dark:text-slate-300'
  return isPositiveOutcome(metric) ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'
}

function metricHint(metric: OptimizationMetric): string {
  const key = metric.metric.trim().toLowerCase()
  const hints = summary.value?.metricHelpText ?? {}
  if (hints[key]) return hints[key]
  if (key.includes('throughput')) return 'Future throughput over the selected horizon.'
  if (key.includes('quality')) return 'Expected yield if the current or selected plan continues.'
  if (key.includes('downtime')) return 'Expected stopped time over the same horizon.'
  if (key.includes('energy')) return 'Relative operating energy demand for comparison.'
  return 'Future comparison against the no-action baseline.'
}

function impactClass(text?: string): string {
  if (!text) return 'text-[#8a4d1c] dark:text-[#f2cb9f]'
  const normalized = text.trim()
  if (normalized.startsWith('-')) return 'text-rose-700 dark:text-rose-300'
  if (normalized.startsWith('+')) return 'text-emerald-700 dark:text-emerald-300'
  return 'text-[#8a4d1c] dark:text-[#f2cb9f]'
}

function isSelected(actionId?: string): boolean {
  if (!actionId) return false
  return selectedActionId.value === actionId
}

function selectAction(actionId?: string) {
  if (!actionId || loading.value) return
  selectedActionId.value = actionId
}

async function load(options?: { preserveExisting?: boolean }) {
  if (!props.context?.runId) {
    optimization.value = null
    error.value = null
    loading.value = false
    selectionUpdating.value = false
    return
  }

  const preserveExisting = Boolean(options?.preserveExisting && optimization.value)
  if (preserveExisting) {
    selectionUpdating.value = true
  } else {
    loading.value = true
  }
  error.value = null
  try {
    optimization.value = await fetchOptimizationComparison({
      tenantId: props.context.tenantId,
      vcppsId: props.context.vcppsId,
      streamId: props.context.streamId,
      horizon: props.context.horizon,
      sku: props.context.sku,
      skuMode: props.context.skuMode,
      skuValues: props.context.skuValues,
      runId: props.context.runId,
      workflowScope: props.context.workflowScope,
      selectedActionIds: selectedActionId.value ? [selectedActionId.value] : [],
    })
  } catch (e) {
    console.error(e)
    error.value = 'Optimization could not be loaded. Check the selected plant/time window and try again.'
  } finally {
    loading.value = false
    selectionUpdating.value = false
  }
}

async function recomputeRun() {
  if (!props.context?.runId) return
  refreshing.value = true
  refreshMessage.value = null
  try {
    await refreshDashboardRun({
      tenantId: props.context.tenantId,
      vcppsId: props.context.vcppsId,
      streamId: props.context.streamId,
      horizon: props.context.horizon,
      sku: props.context.sku,
      skuMode: props.context.skuMode,
      skuValues: props.context.skuValues,
      runId: props.context.runId,
      workflowScope: props.context.workflowScope,
      selectedDescriptiveModels: props.context.selectedDescriptiveModels ?? [],
    })
    await load()
    refreshMessage.value = 'Optimization refreshed from the latest run outputs.'
  } catch (e) {
    console.error(e)
    refreshMessage.value = 'Could not refresh optimization right now. Please try again.'
  } finally {
    refreshing.value = false
  }
}

async function sendSelectedActionsToReviewQueue() {
  if (!props.context?.tenantId || !props.context?.vcppsId || !props.context?.runId || !summary.value) return
  const selectedAction = actionCards.value.find((action) => action.actionId && action.actionId === selectedActionId.value)
  if (!selectedAction) {
    reviewMessage.value = 'Select a scenario before sending it for review.'
    return
  }
  reviewCreating.value = true
  reviewMessage.value = null
  try {
    await createReviewRequest({
      run_id: props.context.runId,
      tenant_id: props.context.tenantId,
      plant_id: props.context.vcppsId,
      user_id: props.context.userId,
      user_display_name: props.context.userDisplayName,
      source_type: 'recommend',
      goal: props.context.modelingGoals?.[0],
      summary: 'Optimization Studio scenario requires human review before any vCPPS apply.',
      recommendation: selectedAction.rawAction || selectedAction.displayLabel,
      context: {
        stream_id: props.context.streamId,
        horizon: props.context.horizon,
        sku: props.context.sku,
        sku_mode: props.context.skuMode,
        sku_values: props.context.skuValues ?? [],
        workflow_scope: props.context.workflowScope ?? {},
        selected_action_ids: selectedActionId.value ? [selectedActionId.value] : [],
      },
      evidence_refs: [
        { type: 'run', id: props.context.runId, label: `Run ${shortRunLabel(props.context.runId)}` },
        { type: 'optimization', id: 'forecast_baseline_vs_selected', label: 'Optimization Studio forecast comparison' },
      ],
      payload: {
        summary: summary.value,
        metrics: comparisonData.value,
        chartPoints: chartPoints.value,
        selectedActions: [selectedAction],
      },
    })
    reviewMessage.value = 'Selected optimization scenario was sent for approval successfully.'
  } catch (e) {
    console.error(e)
    reviewMessage.value = 'Could not send the selected scenario for approval. Please try again.'
  } finally {
    reviewCreating.value = false
  }
}

const contextKey = computed(() => JSON.stringify({
  tenantId: props.context?.tenantId ?? null,
  vcppsId: props.context?.vcppsId ?? null,
  streamId: props.context?.streamId ?? null,
  horizon: props.context?.horizon ?? null,
  sku: props.context?.sku ?? null,
  runId: props.context?.runId ?? null,
  processAreas: props.context?.workflowScope?.selectedProcessAreaIds ?? [],
  machines: props.context?.workflowScope?.selectedMachineIds ?? [],
}))

watch(contextKey, () => {
  selectedActionId.value = null
  void load()
}, { immediate: true })

watch(actionCards, (cards) => {
  if (cards.length && selectedActionId.value) {
    const stillValid = cards.some((action) => action.actionId === selectedActionId.value)
    if (!stillValid) {
      selectedActionId.value = null
    }
  }
})

watch(selectedActionId, (newValue, oldValue) => {
  if (!props.context?.runId || newValue === oldValue) return
  if (oldValue == null && newValue == null) return
  if (!optimization.value) {
    void load()
    return
  }
  void load({ preserveExisting: true })
})

watch(
  () => JSON.stringify({
    tenantId: props.context?.tenantId ?? null,
    vcppsId: props.context?.vcppsId ?? null,
    streamId: props.context?.streamId ?? null,
    horizon: props.context?.horizon ?? null,
    sku: props.context?.sku ?? null,
    runId: props.context?.runId ?? null,
    processAreas: props.context?.workflowScope?.selectedProcessAreaIds ?? [],
    machines: props.context?.workflowScope?.selectedMachineIds ?? [],
  }),
  () => {
    hoveredIndex.value = null
    refreshMessage.value = null
    reviewMessage.value = null
  },
)

const plotW = 1080
const plotH = 320
const plot = { left: 84, right: 1018, top: 30, bottom: 236 }

function formatDateTime(timestampUtc?: string): string {
  if (!timestampUtc) return ''
  const ts = new Date(timestampUtc)
  if (Number.isNaN(ts.getTime())) return ''
  return ts.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

const orderedChartPoints = computed(() => {
  return [...chartPoints.value].sort((a, b) => {
    const at = a.timestampUtc ? new Date(a.timestampUtc).getTime() : 0
    const bt = b.timestampUtc ? new Date(b.timestampUtc).getTime() : 0
    return at - bt
  })
})

const chartScale = computed(() => {
  const values = orderedChartPoints.value.flatMap((point) => [
    point.current ?? null,
    point.baseline ?? null,
    point.optimized ?? null,
    point.predictedLower ?? null,
    point.predictedUpper ?? null,
  ]).filter((value): value is number => value != null && Number.isFinite(value))
  if (!values.length) return { min: 0, max: 1 }
  const min = Math.min(...values)
  const max = Math.max(...values)
  const padding = Math.max((max - min) * 0.12, 1)
  return { min: Math.max(0, min - padding), max: max + padding }
})

const plottedPoints = computed(() => {
  const scale = chartScale.value
  const range = scale.max - scale.min || 1
  return orderedChartPoints.value.map((point, index) => {
    const x = orderedChartPoints.value.length > 1
      ? plot.left + (index / (orderedChartPoints.value.length - 1)) * (plot.right - plot.left)
      : (plot.left + plot.right) / 2
    const yFor = (value?: number | null) => (value == null ? null : plot.bottom - ((value - scale.min) / range) * (plot.bottom - plot.top))
    return {
      ...point,
      x,
      currentY: yFor(point.current),
      baselineY: yFor(point.baseline),
      optimizedY: yFor(point.optimized),
      lowerY: yFor(point.predictedLower),
      upperY: yFor(point.predictedUpper),
    }
  })
})

function linePath(points: Array<{ x: number; y: number }>): string {
  if (!points.length) return ''
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ')
}

function smoothLinePath(points: Array<{ x: number; y: number }>): string {
  if (!points.length) return ''
  if (points.length < 3) return linePath(points)
  let path = `M ${points[0].x} ${points[0].y}`
  for (let index = 0; index < points.length - 1; index += 1) {
    const current = points[index]
    const next = points[index + 1]
    const controlX = (current.x + next.x) / 2
    path += ` C ${controlX} ${current.y}, ${controlX} ${next.y}, ${next.x} ${next.y}`
  }
  return path
}

function areaPath(points: Array<{ x: number; y: number }>, baselineY: number): string {
  if (!points.length) return ''
  const line = smoothLinePath(points)
  const last = points[points.length - 1]
  const first = points[0]
  return `${line} L ${last.x} ${baselineY} L ${first.x} ${baselineY} Z`
}

const baselineSeries = computed(() => plottedPoints.value.filter((point) => point.baselineY != null).map((point) => ({ x: point.x, y: Number(point.baselineY) })))
const optimizedSeries = computed(() => plottedPoints.value.filter((point) => point.optimizedY != null).map((point) => ({ x: point.x, y: Number(point.optimizedY) })))
const currentSeries = computed(() => plottedPoints.value.filter((point) => point.currentY != null).map((point) => ({ x: point.x, y: Number(point.currentY) })))
const pathCurrent = computed(() => smoothLinePath(currentSeries.value))
const pathBaseline = computed(() => smoothLinePath(baselineSeries.value))
const pathOptimized = computed(() => smoothLinePath(optimizedSeries.value))
const areaBaseline = computed(() => areaPath(baselineSeries.value, plot.bottom))
const areaOptimized = computed(() => areaPath(optimizedSeries.value, plot.bottom))
const currentPoint = computed(() => currentSeries.value[currentSeries.value.length - 1] ?? null)
const baselineFinalPoint = computed(() => baselineSeries.value[baselineSeries.value.length - 1] ?? null)
const optimizedFinalPoint = computed(() => optimizedSeries.value[optimizedSeries.value.length - 1] ?? null)
const yTicks = computed(() => {
  const scale = chartScale.value
  const step = (scale.max - scale.min) / 4
  return [0, 1, 2, 3, 4].map((index) => {
    const value = scale.max - (index * step)
    const y = plot.top + (index / 4) * (plot.bottom - plot.top)
    return { y, label: value.toFixed(value >= 100 ? 0 : 1) }
  })
})
const xTicks = computed(() => {
  if (plottedPoints.value.length <= 7) return plottedPoints.value
  const step = Math.max(1, Math.floor(plottedPoints.value.length / 6))
  return plottedPoints.value.filter((_, index) => index % step === 0 || index === plottedPoints.value.length - 1)
})

function onChartMouseMove(event: MouseEvent) {
  const svg = event.currentTarget as SVGSVGElement
  if (!svg || !plottedPoints.value.length) return
  const bounds = svg.getBoundingClientRect()
  const mouseX = ((event.clientX - bounds.left) / bounds.width) * plotW
  hoveredIndex.value = plottedPoints.value.reduce((nearest, point, index) => {
    return Math.abs(point.x - mouseX) < Math.abs(plottedPoints.value[nearest].x - mouseX) ? index : nearest
  }, 0)
}

const hoveredPoint = computed(() => hoveredIndex.value == null ? null : plottedPoints.value[hoveredIndex.value] ?? null)
const hoveredDelta = computed(() => {
  if (!hoveredPoint.value) return null
  const baseline = hoveredPoint.value.baseline ?? 0
  const selected = hoveredPoint.value.optimized ?? hoveredPoint.value.baseline ?? 0
  const delta = selected - baseline
  const unit = summary.value?.chartUnit || 'units/hr'
  return `${delta >= 0 ? '+' : '-'}${Math.abs(delta).toFixed(unit.includes('%') ? 2 : 1)} ${unit}`
})
</script>

<template>
  <div class="px-4 py-6 text-gray-900 dark:text-slate-100 md:px-10 md:py-8 lg:px-12">
    <section class="tiemac-panel rounded-2xl p-6 md:p-9">
      <div class="rounded-2xl border border-[#e2c9b6] bg-gradient-to-r from-[#fff7ef] to-[#fff2e2] p-5 dark:border-[#6f5a49] dark:from-[#2e2722] dark:to-[#231d18] md:p-6">
        <div class="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div>
            <p class="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#b36a28] dark:text-[#ecbe41]">Optimization Engine</p>
            <h2 class="mt-1 text-2xl font-semibold leading-tight text-[#2b1f16] dark:text-[#f6e4cd] md:text-3xl">Optimization Studio</h2>
          </div>
          <button
            type="button"
            class="rounded-xl border border-[#caa789] bg-white/80 px-4 py-2.5 text-xs font-semibold text-[#6e3f1e] hover:bg-white disabled:opacity-60 dark:border-[#6f5a49] dark:bg-[#1c1714] dark:text-[#f6ddb8] dark:hover:bg-[#26201c]"
            :disabled="refreshing || loading || !props.context?.runId"
            @click="recomputeRun"
          >
            {{ refreshing ? 'Recomputing…' : 'Recompute Run' }}
          </button>
        </div>

        <div class="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div class="rounded-xl border border-[#e5d4c6] bg-white/85 p-4 dark:border-[#5f4b3f] dark:bg-[#1f1a17]">
            <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Current KPI</div>
            <div class="mt-1 text-xl font-semibold text-[#412d1f] dark:text-[#f4ddc2]">{{ currentThroughputLabel }}</div>
            <div class="mt-1 text-xs text-gray-600 dark:text-slate-400">Actual throughput in the selected scope.</div>
          </div>
          <div class="rounded-xl border border-[#e5d4c6] bg-white/85 p-4 dark:border-[#5f4b3f] dark:bg-[#1f1a17]">
            <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Forecast No Action</div>
            <div class="mt-1 text-xl font-semibold text-[#412d1f] dark:text-[#f4ddc2]">{{ baselineThroughputLabel }}</div>
            <div class="mt-1 text-xs text-gray-600 dark:text-slate-400">Baseline forecast from the active model output.</div>
          </div>
          <div class="rounded-xl border border-[#e5d4c6] bg-white/85 p-4 dark:border-[#5f4b3f] dark:bg-[#1f1a17]">
            <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Selected Scenario</div>
            <div class="mt-1 text-xl font-semibold text-[#412d1f] dark:text-[#f4ddc2]">{{ selectedThroughputLabel }}</div>
            <div class="mt-1 text-xs text-gray-600 dark:text-slate-400">{{ selectedActionId ? 'Scenario-adjusted forecast.' : 'Select a scenario to compare.' }}</div>
          </div>
          <div class="rounded-xl border border-[#e5d4c6] bg-white/85 p-4 dark:border-[#5f4b3f] dark:bg-[#1f1a17]">
            <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Delta vs Baseline</div>
            <div class="mt-1 text-xl font-semibold" :class="hasScenarioShift ? 'text-emerald-700 dark:text-emerald-300' : 'text-[#412d1f] dark:text-[#f4ddc2]'">{{ throughputDeltaLabel }}</div>
            <div class="mt-1 text-xs text-gray-600 dark:text-slate-400">Percent change versus the no-action forecast.</div>
          </div>
        </div>
      </div>

      <div class="mt-6">
        <div v-if="refreshMessage" class="mb-3 rounded-lg border border-slate-300 bg-white/70 p-3 text-xs text-gray-700 dark:border-slate-700 dark:bg-[#1f1a17] dark:text-slate-300">
          {{ refreshMessage }}
        </div>
        <div v-if="reviewMessage" class="mb-3 rounded-lg border border-slate-300 bg-white/70 p-3 text-xs text-gray-700 dark:border-slate-700 dark:bg-[#1f1a17] dark:text-slate-300">
          {{ reviewMessage }}
        </div>
        <div v-if="error" class="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-700 dark:bg-red-950/20 dark:text-red-300">
          {{ error }}
        </div>
        <div v-else-if="loading" class="text-sm text-gray-600 dark:text-slate-300">Building forecast-driven optimization scenarios…</div>
        <div v-else-if="!hasOptimizationData" class="rounded-lg border border-dashed border-amber-300 p-3 text-sm text-gray-700 dark:border-amber-700 dark:text-slate-300">
          Choose a plant, run the models, and ensure forecast output exists for the selected scope.
        </div>

        <div v-else class="space-y-5">
          <div v-if="summary?.hasConflicts" class="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-700 dark:bg-amber-950/25 dark:text-amber-200">
            {{ conflictMessage }}
          </div>

          <div class="grid items-start gap-6 xl:grid-cols-[minmax(320px,0.38fr)_minmax(0,0.62fr)]">
            <section class="rounded-2xl border border-[#d7c0ac] bg-[#fffaf5] p-5 dark:border-[#6f5a49] dark:bg-[#2a2420]">
              <div class="flex items-center justify-between gap-3">
                <div>
                  <h3 class="text-lg font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Action Scenarios</h3>
                  <p class="mt-1 text-xs text-gray-600 dark:text-slate-400">Choose one scenario to compare against the no-action baseline.</p>
                </div>
                <div class="rounded-full bg-[#ffe4c4] px-3 py-1 text-[11px] font-semibold text-[#8a4d1c] dark:bg-[#473424] dark:text-[#f2cb9f]">
                  {{ actionCards.length }} scenarios
                </div>
              </div>

              <div class="mt-4 max-h-[42rem] space-y-3 overflow-y-auto pr-1">
                <label
                  v-for="action in actionCards"
                  :key="action.actionId"
                  class="block rounded-xl border px-4 py-3.5 shadow-sm transition"
                  :class="isSelected(action.actionId)
                    ? 'border-[#c5976d] bg-[#faf4ee] dark:border-[#98775d] dark:bg-[#302722]'
                    : 'border-[#eadccc] bg-white/78 hover:bg-[#fff6ec] dark:border-[#6f5a49] dark:bg-[#2b241f] dark:hover:bg-[#34291f]'"
                >
                  <div class="flex items-start gap-3">
                    <input
                      type="radio"
                      name="optimization-scenario"
                      class="mt-1 h-4 w-4 border-slate-300 text-[#ff720d] focus:ring-[#ff9e1b]"
                      :checked="isSelected(action.actionId)"
                      @change="selectAction(action.actionId)"
                    >
                    <div class="min-w-0 flex-1">
                      <div class="flex items-start justify-between gap-3">
                        <div class="pr-2 text-[15px] font-semibold leading-6 text-gray-900 dark:text-slate-100">{{ action.displayLabel }}</div>
                        <div v-if="action.score != null" class="min-w-[6rem] shrink-0 whitespace-nowrap rounded-full border border-[#f2cfaa] bg-[#fff0dc] px-3 py-1.5 text-center text-[11px] font-semibold leading-none text-[#8a4d1c] dark:border-[#6e533e] dark:bg-[#473424] dark:text-[#f2cb9f]">
                          Score {{ action.score.toFixed(1) }}
                        </div>
                      </div>
                      <p class="mt-2 text-sm leading-6 text-gray-700 dark:text-slate-300">{{ action.plainDescription }}</p>
                      <p v-if="action.whyThisHelps" class="mt-3 text-xs leading-5 text-gray-600 dark:text-slate-400">Why this helps: {{ action.whyThisHelps }}</p>
                      <p v-if="action.expectedImpactSummary" class="mt-3 text-sm font-semibold leading-5" :class="impactClass(action.expectedImpactSummary)">{{ action.expectedImpactSummary }}</p>
                      <div class="mt-3 flex flex-wrap gap-2 text-[11px]">
                        <span v-if="action.score != null" class="rounded-full border border-slate-300 bg-white/80 px-2.5 py-1 text-slate-600 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-300">
                          Ranked recommendation
                        </span>
                        <span v-if="isSelected(action.actionId)" class="rounded-full border border-[#d38b40] bg-[#fff2de] px-2.5 py-1 font-semibold text-[#8a4d1c] dark:border-[#d38b40] dark:bg-[#3a2a1f] dark:text-[#f2cb9f]">
                          Active scenario
                        </span>
                      </div>
                    </div>
                  </div>
                </label>
              </div>

              <button
                type="button"
                class="mt-5 w-full rounded-xl border border-[#d38b40] bg-[#ffb13b] px-4 py-2.5 text-sm font-semibold text-[#1f140b] hover:bg-[#ff9e1b] disabled:opacity-60"
                :disabled="!canSubmitForApproval"
                @click="sendSelectedActionsToReviewQueue"
              >
                {{ reviewCreating ? 'Submitting…' : 'Send Selected Scenario for Approval' }}
              </button>
            </section>

            <div class="space-y-5">
              <section class="rounded-2xl border border-[#e5d4c6] bg-white/85 p-6 dark:border-[#5f4b3f] dark:bg-[#1f1a17]">
                <div>
                  <h3 class="text-lg font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Metric Comparison</h3>
                  <p class="mt-1 text-sm text-gray-700 dark:text-slate-300">A lighter KPI breakdown aligned to the chart.</p>
                </div>
                <div class="mt-4 grid gap-3.5 xl:grid-cols-2">
                  <article v-for="metric in comparisonData" :key="metric.metric" class="rounded-xl border border-slate-200 bg-[#faf8f5] p-4 shadow-sm dark:border-slate-700 dark:bg-[#211c19]">
                    <div class="flex items-center justify-between gap-3">
                      <h4 class="text-sm font-semibold text-gray-900 dark:text-slate-100">{{ metric.metric }}</h4>
                      <span class="text-xs font-semibold" :class="deltaClass(metric)">
                        {{ metric.deltaVsBaseline >= 0 ? '+' : '' }}{{ metric.deltaVsBaseline.toFixed(metric.unit.includes('%') ? 2 : 1) }} {{ metric.unit }}
                      </span>
                    </div>
                    <p class="mt-1 text-[11px] leading-5 text-gray-600 dark:text-slate-400">{{ metricHint(metric) }}</p>
                    <div class="mt-3 space-y-2.5 text-xs">
                      <div class="flex items-center justify-between rounded-lg bg-white px-3 py-2.5 dark:bg-slate-900">
                        <div class="text-gray-500 dark:text-slate-400">Current</div>
                        <div class="font-semibold text-gray-900 dark:text-slate-100">{{ metricValue(metric.current, metric.unit) }}</div>
                      </div>
                      <div class="flex items-center justify-between rounded-lg bg-white px-3 py-2.5 dark:bg-slate-900">
                        <div class="text-gray-500 dark:text-slate-400">No action</div>
                        <div class="font-semibold text-gray-900 dark:text-slate-100">{{ metricValue(metric.baseline, metric.unit) }}</div>
                      </div>
                      <div class="flex items-center justify-between rounded-lg bg-white px-3 py-2.5 dark:bg-slate-900">
                        <div class="text-gray-500 dark:text-slate-400">Selected</div>
                        <div class="font-semibold text-gray-900 dark:text-slate-100">{{ metricValue(metric.optimized, metric.unit) }}</div>
                      </div>
                    </div>
                  </article>
                </div>
              </section>

              <section class="rounded-2xl border border-[#e5d4c6] bg-white/85 p-6 dark:border-[#5f4b3f] dark:bg-[#1f1a17]">
                <div class="grid gap-5 lg:grid-cols-2">
                  <div>
                    <h3 class="text-base font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Evidence Used</h3>
                    <ul class="mt-3 space-y-2 text-sm text-gray-800 dark:text-slate-200">
                      <li v-for="item in summary?.evidenceUsed || []" :key="item" class="rounded-lg bg-[#faf8f5] px-3 py-2 dark:bg-[#211c19]">{{ item }}</li>
                    </ul>
                  </div>
                  <div>
                    <h3 class="text-base font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Checks Before Approval</h3>
                    <ul class="mt-3 space-y-2 text-sm text-gray-800 dark:text-slate-200">
                      <li v-for="item in summary?.validationChecklist || []" :key="item" class="rounded-lg bg-[#faf8f5] px-3 py-2 dark:bg-[#211c19]">{{ item }}</li>
                    </ul>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
