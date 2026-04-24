<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { createReviewRequest, fetchOptimizationComparison, refreshDashboardRun } from '../api/dashboard'
import type {
  ModelingContextContract,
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
const error = ref<string | null>(null)
const refreshing = ref(false)
const refreshMessage = ref<string | null>(null)
const reviewCreating = ref(false)
const reviewMessage = ref<string | null>(null)
const selectedRecommendationIndex = ref(0)

const baseComparisonData = computed<OptimizationMetric[]>(() => optimization.value?.metrics ?? [])
const summary = computed(() => optimization.value?.summary)

const DEFAULT_ACTIONS: OptimizationRecommendedAction[] = [
  {
    displayLabel: 'Increase speed slowly in the selected process area',
    plainDescription: 'Raise the setpoint in small steps and check throughput every 5 minutes.',
    whyThisHelps: 'Improves output while keeping process stability in check.',
    rawAction: 'Increase setpoint incrementally in the constrained process area while monitoring throughput every 5 minutes.',
    requiresReview: true,
  },
  {
    displayLabel: 'Check weak machines before increasing output',
    plainDescription: 'Inspect low-health assets first so the line does not fail during the ramp-up.',
    whyThisHelps: 'Prevents avoidable stoppages during higher production demand.',
    rawAction: 'Prioritize low-health assets for maintenance check before aggressive throughput ramp-up.',
    requiresReview: true,
  },
  {
    displayLabel: 'Send the plan for supervisor review',
    plainDescription: 'A supervisor must approve the action before it can be applied.',
    whyThisHelps: 'Keeps changes safe and compliant before execution.',
    rawAction: 'Submit selected optimization recommendation for supervisor approval.',
    requiresReview: true,
  },
]

const SAFETY_CHECKS = [
  'Keep quality above the required limit.',
  'Do not apply changes until a supervisor approves them.',
  'Run a simulation check before applying the action.',
  'Stop if risk increases.',
]

const CHECKS_BEFORE_APPROVAL = [
  'Confirm the recommendation matches the selected plant and SKU.',
  'Confirm quality stays within the required limit.',
  'Run the simulation precheck.',
  'Supervisor approves in the review queue.',
]

const HOW_CALCULATED = [
  'Compared current plant performance with a safer adjusted plan.',
  'Checked quality, downtime, energy, and machine health before recommending an action.',
  'Prepared the action for human approval before anything is applied.',
]

const METRIC_HINTS: Record<string, string> = {
  throughput: 'How much product the line can move.',
  quality: 'Percent expected to meet quality target.',
  downtime: 'Expected stopped time.',
  energy: 'Estimated energy use.',
  oee: 'Overall line effectiveness.',
}

const hasOptimizationData = computed(() => {
  return Boolean(optimization.value && summary.value && baseComparisonData.value.length)
})

const sourceLabel = computed(() => {
  if (summary.value?.sourceLabel) return summary.value.sourceLabel
  const source = String(optimization.value?.source ?? '').trim().toLowerCase()
  return source.includes('live') ? 'latest plant data' : 'current analysis'
})

function fallbackActionFromText(raw: string, idx: number): OptimizationRecommendedAction {
  const defaultAction = DEFAULT_ACTIONS[idx] ?? DEFAULT_ACTIONS[DEFAULT_ACTIONS.length - 1]
  const lowered = raw.toLowerCase()
  if (lowered.includes('maintenance') || lowered.includes('health') || lowered.includes('inspect')) {
    return {
      ...DEFAULT_ACTIONS[1],
      rawAction: raw,
    }
  }
  if (lowered.includes('review') || lowered.includes('approve')) {
    return {
      ...DEFAULT_ACTIONS[2],
      rawAction: raw,
    }
  }
  return {
    ...defaultAction,
    rawAction: raw,
  }
}

const actionCards = computed<OptimizationRecommendedAction[]>(() => {
  const details = summary.value?.recommendedActionDetails ?? []
  if (details.length) {
    return details.map((detail, idx) => {
      const fallback = DEFAULT_ACTIONS[idx] ?? DEFAULT_ACTIONS[DEFAULT_ACTIONS.length - 1]
      return {
        actionId: detail.actionId,
        displayLabel: detail.displayLabel || fallback.displayLabel,
        plainDescription: detail.plainDescription || fallback.plainDescription,
        whyThisHelps: detail.whyThisHelps || fallback.whyThisHelps,
        rawAction: detail.rawAction || detail.displayLabel || fallback.rawAction,
        requiresReview: detail.requiresReview ?? true,
        metricScenario: Array.isArray(detail.metricScenario) ? detail.metricScenario : [],
      }
    })
  }

  const raw = summary.value?.recommendedActions ?? []
  if (raw.length) {
    return raw.map((item, idx) => fallbackActionFromText(item, idx))
  }

  return DEFAULT_ACTIONS
})

const selectedAction = computed<OptimizationRecommendedAction | null>(() => {
  const action = actionCards.value[selectedRecommendationIndex.value]
  return action ?? null
})

const comparisonData = computed<OptimizationMetric[]>(() => {
  const scenario = selectedAction.value?.metricScenario ?? []
  return scenario.length ? scenario : baseComparisonData.value
})

const selectedThroughputMetric = computed(() => {
  return comparisonData.value.find((metric) => /throughput/i.test(metric.metric))
})

const safetyBadgeLabel = computed(() => {
  const status = String(summary.value?.safetyStatus ?? '').toLowerCase()
  if (status === 'safe_to_review') return 'Safe to review'
  if (status === 'needs_review') return 'Needs review'
  const risk = summary.value?.riskScore ?? 0
  return risk <= 45 ? 'Safe to review' : 'Needs review'
})

const riskBadgeClass = computed(() => {
  return safetyBadgeLabel.value === 'Safe to review'
    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-900/30 dark:text-emerald-200 dark:border-emerald-700'
    : 'bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-700'
})

const throughputUnitLabel = computed(() => {
  const unit = String(selectedThroughputMetric.value?.unit ?? '').toLowerCase()
  if (!unit || unit.includes('row') || unit.includes('/hr') || unit.includes('hr')) {
    return 'units/hr'
  }
  return selectedThroughputMetric.value?.unit ?? 'units/hr'
})

const projectedThroughputLabel = computed(() => {
  const value = selectedThroughputMetric.value?.optimized ?? summary.value?.projectedThroughput ?? 0
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)} ${throughputUnitLabel.value}`
})

const estimatedChangeLabel = computed(() => {
  const change = selectedThroughputMetric.value
    ? percentDelta(selectedThroughputMetric.value)
    : summary.value?.throughputChangePercent ?? 0
  return `${change >= 0 ? '+' : ''}${change.toFixed(1)}%`
})

function normalizeMetricKey(metricName: string): string {
  return metricName.trim().toLowerCase()
}

function rowMax(metric: OptimizationMetric): number {
  return Math.max(Math.abs(metric.baseline), Math.abs(metric.optimized), 1)
}

function barWidth(value: number, metric: OptimizationMetric) {
  return Math.max(8, (Math.abs(value) / rowMax(metric)) * 220)
}

function percentDelta(metric: OptimizationMetric): number {
  if (!metric.baseline && !metric.optimized) return 0
  if (!metric.baseline && metric.optimized) return 100
  return ((metric.optimized - metric.baseline) / metric.baseline) * 100
}

function lowerIsBetter(metricName: string): boolean {
  return /downtime|energy/i.test(metricName)
}

function hasMajorDelta(metric: OptimizationMetric): boolean {
  return Math.abs(percentDelta(metric)) >= 0.2
}

function metricHelpText(metricName: string): string {
  const key = normalizeMetricKey(metricName)
  if (summary.value?.metricHelpText && summary.value.metricHelpText[key]) {
    return summary.value.metricHelpText[key]
  }
  if (key.includes('throughput')) return METRIC_HINTS.throughput
  if (key.includes('quality')) return METRIC_HINTS.quality
  if (key.includes('downtime')) return METRIC_HINTS.downtime
  if (key.includes('energy')) return METRIC_HINTS.energy
  if (key.includes('oee')) return METRIC_HINTS.oee
  return 'Estimated change based on current context.'
}

function metricValue(value: number, unit: string): string {
  const maxFractionDigits = /%|idx/i.test(unit) ? 2 : 1
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: maxFractionDigits }).format(value)} ${unit}`.trim()
}

function isPositiveOutcome(metric: OptimizationMetric): boolean {
  const delta = percentDelta(metric)
  return lowerIsBetter(metric.metric) ? delta <= 0 : delta >= 0
}

function deltaClass(metric: OptimizationMetric): string {
  if (!hasMajorDelta(metric)) return 'text-slate-600 dark:text-slate-300'
  return isPositiveOutcome(metric) ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'
}

function changeLabel(metric: OptimizationMetric): string {
  const delta = percentDelta(metric)
  if (!hasMajorDelta(metric)) return 'No major change'
  if (lowerIsBetter(metric.metric) && delta < 0) {
    return `Reduced ${Math.abs(delta).toFixed(1)}%`
  }
  return `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%`
}

function changeHint(metric: OptimizationMetric): string {
  if (!hasMajorDelta(metric)) return 'No major change from current values.'
  if (lowerIsBetter(metric.metric)) {
    return isPositiveOutcome(metric) ? 'Lower is better.' : 'Higher than current.'
  }
  return isPositiveOutcome(metric) ? 'Higher is better for this metric.' : 'Lower than current.'
}

const canSubmitForApproval = computed(() => {
  return Boolean(!loading.value && selectedAction.value && props.context?.tenantId && props.context?.vcppsId && props.context?.runId)
})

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
    refreshMessage.value = 'Plan refreshed using the latest available run data.'
  } catch (e) {
    console.error(e)
    refreshMessage.value = 'Could not refresh optimization right now. Please try again.'
  } finally {
    refreshing.value = false
  }
}

async function sendTopActionToReviewQueue() {
  if (!props.context?.tenantId || !props.context?.vcppsId || !props.context?.runId) return
  const action = selectedAction.value
  if (!action) {
    reviewMessage.value = 'No recommended action is available to submit for review.'
    return
  }
  reviewCreating.value = true
  reviewMessage.value = null
  try {
    const res = await createReviewRequest({
      run_id: props.context.runId,
      tenant_id: props.context.tenantId,
      plant_id: props.context.vcppsId,
      user_id: props.context.userId,
      user_display_name: props.context.userDisplayName,
      source_type: 'recommend',
      goal: props.context.modelingGoals?.[0],
      summary: 'Optimization Studio recommendation requires human review before vCPPS apply.',
      recommendation: action.rawAction || action.displayLabel,
      context: {
        stream_id: props.context.streamId,
        horizon: props.context.horizon,
        sku: props.context.sku,
        sku_mode: props.context.skuMode,
        sku_values: props.context.skuValues ?? [],
        workflow_scope: props.context.workflowScope ?? {},
      },
      evidence_refs: [
        { type: 'run', id: props.context.runId, label: `Run ${shortRunLabel(props.context.runId)}` },
        { type: 'optimization', id: 'baseline_vs_optimized', label: 'Optimization Studio projection' },
      ],
      payload: {
        summary: summary.value ?? {},
        metrics: comparisonData.value ?? [],
        selectedAction: action,
      },
    })
    const requestId = String((res as Record<string, unknown>).request_id ?? '')
    reviewMessage.value = requestId
      ? 'Selected action was sent for approval successfully.'
      : 'Selected action was sent for approval successfully.'
  } catch (e) {
    console.error(e)
    reviewMessage.value = 'Could not send the selected action for approval. Please try again.'
  } finally {
    reviewCreating.value = false
  }
}

async function load() {
  if (!props.context?.runId) {
    optimization.value = null
    error.value = null
    loading.value = false
    return
  }

  loading.value = true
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
    })
  } catch (e) {
    console.error(e)
    error.value = 'Optimization could not be loaded. Check the selected plant/time window and try again.'
  } finally {
    loading.value = false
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
  ],
  () => {
    void load()
  },
  { immediate: true }
)

watch(
  () => actionCards.value,
  (actions) => {
    const length = Array.isArray(actions) ? actions.length : 0
    if (!length) {
      selectedRecommendationIndex.value = 0
      return
    }
    if (selectedRecommendationIndex.value < 0 || selectedRecommendationIndex.value >= length) {
      selectedRecommendationIndex.value = 0
    }
  },
  { immediate: true }
)
</script>

<template>
  <div class="px-4 py-6 md:px-10 md:py-8 lg:px-12 text-gray-900 dark:text-slate-100">
    <section class="tiemac-panel rounded-2xl p-6 md:p-9">
      <div class="rounded-2xl border border-[#e2c9b6] dark:border-[#6f5a49] bg-gradient-to-r from-[#fff7ef] to-[#fff2e2] dark:from-[#2e2722] dark:to-[#231d18] p-6 md:p-7">
        <div class="flex flex-col md:flex-row md:items-start md:justify-between gap-5">
          <div>
            <p class="text-[11px] uppercase tracking-[0.16em] text-[#b36a28] dark:text-[#ecbe41] font-semibold">Optimization Engine</p>
            <h2 class="mt-1 text-2xl md:text-3xl font-semibold text-[#2b1f16] dark:text-[#f6e4cd] leading-tight">Optimization Studio</h2>
            <p class="mt-2 text-sm md:text-base text-gray-700 dark:text-slate-300">
              Review the safest improvement plan for the selected plant and send it for approval before anything is applied.
            </p>
          </div>
          <div class="flex flex-wrap gap-2.5 md:justify-end md:max-w-[420px]">
            <button
              type="button"
              class="px-4 py-2.5 rounded-xl text-xs font-semibold border border-[#caa789] text-[#6e3f1e] bg-white/80 hover:bg-white dark:border-[#6f5a49] dark:text-[#f6ddb8] dark:bg-[#1c1714] dark:hover:bg-[#26201c] disabled:opacity-60"
              :disabled="refreshing || loading || !props.context?.runId"
              @click="recomputeRun"
            >
              {{ refreshing ? 'Recomputing…' : 'Recompute Run' }}
            </button>
          </div>
        </div>

        <div class="mt-5 grid grid-cols-1 md:grid-cols-[1.7fr_1fr] gap-5">
          <div class="rounded-xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/80 dark:bg-[#1f1a17] p-5">
            <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Expected improvement</div>
            <div class="mt-1 text-2xl md:text-3xl font-semibold text-[#412d1f] dark:text-[#f4ddc2]">
              {{ projectedThroughputLabel }}
            </div>
            <div class="mt-2 text-sm text-gray-800 dark:text-slate-200">
              Estimated change: <span class="font-semibold">{{ estimatedChangeLabel }}</span>
            </div>
            <div class="mt-2 text-sm text-gray-700 dark:text-slate-300">
              Next step: choose one action below and send it for approval.
            </div>
          </div>

          <div class="rounded-xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/80 dark:bg-[#1f1a17] p-5 space-y-3.5">
            <div>
              <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Safety status</div>
              <div class="mt-1 inline-flex items-center px-3 py-1.5 rounded-full text-sm font-semibold" :class="riskBadgeClass">
                {{ safetyBadgeLabel }}
              </div>
            </div>
            <div>
              <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Confidence</div>
              <div class="mt-1 text-sm font-medium text-gray-900 dark:text-slate-100">{{ summary?.modelConfidence ?? 0 }}%</div>
            </div>
            <div>
              <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Source</div>
              <div class="mt-1 text-sm text-gray-700 dark:text-slate-300">{{ sourceLabel }}</div>
            </div>
          </div>
        </div>
      </div>

      <div class="mt-8">
        <div v-if="refreshMessage" class="mb-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-[#1f1a17] p-3 text-xs text-gray-700 dark:text-slate-300">
          {{ refreshMessage }}
        </div>
        <div v-if="reviewMessage" class="mb-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-[#1f1a17] p-3 text-xs text-gray-700 dark:text-slate-300">
          {{ reviewMessage }}
        </div>
        <div v-if="error" class="rounded-lg border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/20 p-3 text-sm text-red-700 dark:text-red-300">
          {{ error }}
        </div>
        <div v-else-if="loading" class="text-sm text-gray-600 dark:text-slate-300">Building the recommended improvement plan…</div>
        <div v-else-if="!hasOptimizationData" class="rounded-lg border border-dashed border-amber-300 dark:border-amber-700 p-3 text-sm text-gray-700 dark:text-slate-300">
          Choose a plant and time window in Configuration, then run optimization.
        </div>

        <div v-else class="space-y-8 md:space-y-9">
          <div class="grid grid-cols-1 xl:grid-cols-[430px_minmax(0,1fr)] gap-7 md:gap-9 items-stretch">
            <section class="rounded-xl border border-[#d7c0ac] dark:border-[#6f5a49] bg-[#fffaf5] dark:bg-[#2a2420] p-5 md:p-6 h-full">
              <h3 class="text-lg md:text-xl font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Recommended Actions</h3>
              <p class="mt-1 text-xs text-gray-600 dark:text-slate-400">Select one action to move the plan forward safely.</p>
              <ol class="mt-4 pr-1 space-y-2.5 text-sm text-gray-800 dark:text-slate-200">
                <li
                  v-for="(action, idx) in actionCards"
                  :key="action.actionId || `${action.displayLabel}-${idx}`"
                  class="rounded-xl border px-3 py-2.5 cursor-pointer transition-colors"
                  :class="selectedRecommendationIndex === idx
                    ? 'bg-[#f6efe9] border-[#c5976d] dark:bg-[#332720] dark:border-[#98775d]'
                    : 'bg-white/60 border-[#e7d6c7] hover:bg-[#fff3e6] dark:bg-[#2b241f] dark:border-[#6f5a49] dark:hover:bg-[#34291f]'"
                  @click="selectedRecommendationIndex = idx"
                >
                  <label class="flex items-start gap-3 cursor-pointer">
                    <span class="w-6 shrink-0 text-[#7a4b2a] dark:text-[#ecbe41] font-semibold leading-6">{{ idx + 1 }}.</span>
                    <input
                      type="radio"
                      name="optimization_recommendation"
                      class="peer sr-only"
                      :checked="selectedRecommendationIndex === idx"
                      @change="selectedRecommendationIndex = idx"
                    >
                    <span class="mt-1 h-[18px] w-[18px] shrink-0 rounded-full border-2 border-[#8a725e] bg-transparent flex items-center justify-center peer-checked:border-[#ff9e1b]">
                      <span class="h-[6px] w-[6px] rounded-full bg-[#ff720d] opacity-55 peer-checked:opacity-100" />
                    </span>
                    <span>
                      <span class="block leading-6 font-semibold">{{ action.displayLabel }}</span>
                      <span class="block text-xs text-gray-700 dark:text-slate-300">{{ action.plainDescription }}</span>
                      <span v-if="action.whyThisHelps" class="block mt-1 text-[11px] text-gray-600 dark:text-slate-400">Why this helps: {{ action.whyThisHelps }}</span>
                    </span>
                  </label>
                </li>
              </ol>

              <button
                type="button"
                class="mt-5 w-full px-4 py-2.5 rounded-xl text-sm font-semibold border border-[#d38b40] text-[#1f140b] bg-[#ffb13b] hover:bg-[#ff9e1b] dark:border-[#d38b40] dark:text-[#1f140b] dark:bg-[#ffb13b] dark:hover:bg-[#ff9e1b] disabled:opacity-60"
                :disabled="reviewCreating || !canSubmitForApproval"
                @click="sendTopActionToReviewQueue"
              >
                {{ reviewCreating ? 'Submitting…' : 'Send Selected Action for Approval' }}
              </button>

              <h4 class="mt-7 text-lg md:text-xl font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Safety checks</h4>
              <ul class="mt-3 pr-1 space-y-3 text-sm text-gray-700 dark:text-slate-300 list-disc pl-6">
                <li v-for="rule in SAFETY_CHECKS" :key="rule">{{ rule }}</li>
              </ul>
            </section>

            <section class="rounded-2xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-6 md:p-7 h-full">
              <h3 class="text-lg md:text-xl font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Before vs After Recommendation</h3>
              <div v-if="comparisonData.length" class="mt-4 space-y-3.5">
                <article v-for="row in comparisonData" :key="row.metric" class="rounded-xl border border-slate-200 dark:border-slate-700 bg-[#faf8f5] dark:bg-[#211c19] p-3.5 md:p-4">
                  <div class="flex items-center justify-between gap-3">
                    <h4 class="text-sm font-semibold text-gray-900 dark:text-slate-100">{{ row.metric }}</h4>
                    <span class="text-xs font-semibold" :class="deltaClass(row)">
                      {{ changeLabel(row) }}
                    </span>
                  </div>
                  <p class="mt-1 text-[11px] text-gray-600 dark:text-slate-400">{{ metricHelpText(row.metric) }}</p>
                  <div class="mt-2.5 grid grid-cols-[110px_1fr] gap-2.5 items-center text-xs">
                    <span class="text-gray-600 dark:text-slate-400">Current {{ metricValue(row.baseline, row.unit) }}</span>
                    <div class="h-[18px] rounded bg-gray-100 dark:bg-slate-800 overflow-hidden">
                      <div class="h-full bg-slate-300 dark:bg-slate-600" :style="{ width: barWidth(row.baseline, row) + 'px' }" />
                    </div>
                    <span class="text-gray-700 dark:text-slate-300 font-semibold">After recommendation {{ metricValue(row.optimized, row.unit) }}</span>
                    <div class="h-[18px] rounded bg-gray-100 dark:bg-slate-800 overflow-hidden">
                      <div class="h-full" :class="isPositiveOutcome(row) ? 'bg-emerald-500' : 'bg-rose-500'" :style="{ width: barWidth(row.optimized, row) + 'px' }" />
                    </div>
                  </div>
                  <p class="mt-2 text-[11px]" :class="deltaClass(row)">{{ changeHint(row) }}</p>
                </article>
              </div>
            </section>
          </div>

          <div class="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <section class="rounded-2xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-6 md:p-7">
              <h3 class="text-lg font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Checks before approval</h3>
              <ul class="mt-3 space-y-2 text-sm text-gray-800 dark:text-slate-200 list-disc pl-5">
                <li v-for="item in CHECKS_BEFORE_APPROVAL" :key="item">{{ item }}</li>
              </ul>
            </section>

            <section class="rounded-2xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-6 md:p-7">
              <h3 class="text-lg font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">How this was calculated</h3>
              <ul class="mt-3 space-y-2 text-sm text-gray-800 dark:text-slate-200 list-disc pl-5">
                <li v-for="item in HOW_CALCULATED" :key="item">{{ item }}</li>
              </ul>
            </section>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
