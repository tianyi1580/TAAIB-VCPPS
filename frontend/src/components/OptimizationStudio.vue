<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { createReviewRequest, fetchOptimizationComparison, refreshDashboardRun } from '../api/dashboard'
import type { ModelingContextContract, OptimizationComparisonResponse, OptimizationMetric } from '../types'
import { isOperationalLiveSource } from '../utils/sourceState'
import { displayPlantLabel, formatLocalTimeRange, formatWorkflowScopeSummary, shortRunLabel } from '../utils/displayLabels'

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

const comparisonData = computed<OptimizationMetric[]>(() => optimization.value?.metrics ?? [])
const summary = computed(() => optimization.value?.summary)
const graspEvidence = computed(() => summary.value?.graspEvidence ?? [])
const policyCandidates = computed(() => summary.value?.policyCandidates ?? [])

const scopeLabel = computed(() => {
  const ctx = props.context
  if (!ctx) return 'the selected context'
  const sku = (ctx.sku ?? '').trim() || 'not selected'
  const horizon = (ctx.horizon ?? '').trim() || 'not selected'
  const windowLabel = formatLocalTimeRange(ctx.timeRangeStartUtc, ctx.timeRangeEndUtc)
  const workflowLabel = formatWorkflowScopeSummary(ctx.workflowScope)
  return `${displayPlantLabel(ctx.vcppsId)} · SKU ${sku} · Horizon ${horizon} · ${windowLabel} · Run ${shortRunLabel(ctx.runId)} · ${workflowLabel}`
})

const hasOperationalSource = computed(() => isOperationalLiveSource(optimization.value?.source))

const unavailableMessage = computed(() => {
  if (loading.value || error.value) return null
  if (!optimization.value || !hasOperationalSource.value) {
    return `No real optimization results are available for ${scopeLabel.value}.`
  }
  if (!comparisonData.value.length || !summary.value) {
    return `No real optimization results are available for ${scopeLabel.value}.`
  }
  return null
})

const riskBadgeClass = computed(() => {
  const score = summary.value?.riskScore ?? 0
  if (score < 35) return 'bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-900/30 dark:text-emerald-200 dark:border-emerald-700'
  if (score < 60) return 'bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-700'
  return 'bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-900/30 dark:text-rose-200 dark:border-rose-700'
})

function rowMax(metric: OptimizationMetric): number {
  return Math.max(Math.abs(metric.baseline), Math.abs(metric.optimized), 1)
}

function barWidth(value: number, metric: OptimizationMetric) {
  return Math.max(6, (Math.abs(value) / rowMax(metric)) * 220)
}

function percentDelta(metric: OptimizationMetric): number {
  if (!metric.baseline) return 0
  return ((metric.optimized - metric.baseline) / metric.baseline) * 100
}

function deltaClass(metric: OptimizationMetric): string {
  const delta = percentDelta(metric)
  const lowerIsBetter = /downtime|energy/i.test(metric.metric)
  const isPositiveOutcome = lowerIsBetter ? delta <= 0 : delta >= 0
  return isPositiveOutcome ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'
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
      runId: props.context.runId,
      workflowScope: props.context.workflowScope,
      selectedDescriptiveModels: props.context.selectedDescriptiveModels ?? [],
    })
    await load()
    refreshMessage.value = 'Run recomputed successfully for current context.'
  } catch (e) {
    refreshMessage.value = e instanceof Error ? e.message : 'Run recompute failed.'
  } finally {
    refreshing.value = false
  }
}

async function sendTopActionToReviewQueue() {
  if (!props.context?.tenantId || !props.context?.vcppsId || !props.context?.runId) return
  const actions = summary.value?.recommendedActions ?? []
  const selectedAction = actions[selectedRecommendationIndex.value]
  if (!selectedAction) {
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
      recommendation: selectedAction,
      context: {
        stream_id: props.context.streamId,
        horizon: props.context.horizon,
        sku: props.context.sku,
        workflow_scope: props.context.workflowScope ?? {},
      },
      evidence_refs: [
        { type: 'run', id: props.context.runId, label: `Run ${shortRunLabel(props.context.runId)}` },
        { type: 'optimization', id: 'baseline_vs_optimized', label: 'Optimization Studio projection' },
      ],
      payload: {
        summary: summary.value ?? {},
        metrics: comparisonData.value ?? [],
      },
    })
    const requestId = String((res as Record<string, unknown>).request_id ?? '')
    reviewMessage.value = requestId
      ? `Review request created for selected action: ${requestId}`
      : 'Review request created successfully.'
  } catch (e) {
    reviewMessage.value = e instanceof Error ? e.message : 'Failed to create review request.'
  } finally {
    reviewCreating.value = false
  }
}

function formatSourceLabel(source?: string): string {
  const normalized = (source ?? '').trim()
  if (!normalized) return 'Unavailable'
  if (isOperationalLiveSource(normalized)) return 'Live run output'
  return normalized.replace(/_/g, ' ')
}

async function load() {
  if (!props.context?.runId) {
    optimization.value = null
    error.value = 'Modeling context is unavailable. Please complete Step-0 to view scoped optimization results.'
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
      runId: props.context.runId,
      workflowScope: props.context.workflowScope,
    })
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Failed to load optimization comparison'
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
  () => summary.value?.recommendedActions,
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
            <p class="mt-2 text-sm md:text-base text-gray-700 dark:text-slate-300">{{ scopeLabel }}</p>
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
            <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Projected throughput</div>
            <div class="mt-1 text-2xl md:text-3xl font-semibold text-[#412d1f] dark:text-[#f4ddc2]">
              {{ summary?.projectedThroughput ?? 0 }} rows/hr
            </div>
            <div class="mt-2 text-sm text-gray-800 dark:text-slate-200">
              Change: <span class="font-semibold">{{ (summary?.throughputChangePercent ?? 0) >= 0 ? '+' : '' }}{{ summary?.throughputChangePercent ?? 0 }}%</span>
            </div>
            <div class="mt-2 text-sm text-gray-700 dark:text-slate-300">
              Quality target: <span class="font-semibold">{{ summary?.projectedQualityYield ?? 0 }}%</span>
              · Energy change: <span class="font-semibold">{{ (summary?.projectedEnergyChangePercent ?? 0) >= 0 ? '+' : '' }}{{ summary?.projectedEnergyChangePercent ?? 0 }}%</span>
            </div>
          </div>

          <div class="rounded-xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/80 dark:bg-[#1f1a17] p-5 space-y-3.5">
            <div>
              <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Risk score</div>
              <div class="mt-1 inline-flex items-center px-3 py-1.5 rounded-full text-sm font-semibold" :class="riskBadgeClass">
                {{ summary?.riskScore ?? 0 }} · {{ summary?.riskLabel || 'n/a' }}
              </div>
            </div>
            <div>
              <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Model confidence</div>
              <div class="mt-1 text-sm font-medium text-gray-900 dark:text-slate-100">{{ summary?.modelConfidence ?? 0 }}%</div>
            </div>
            <div>
              <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Source</div>
              <div class="mt-1 text-sm text-gray-700 dark:text-slate-300">{{ formatSourceLabel(optimization?.source) }}</div>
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
        <div v-else-if="loading" class="text-sm text-gray-600 dark:text-slate-300">Loading optimization comparison…</div>
        <div v-else-if="unavailableMessage" class="rounded-lg border border-dashed border-amber-300 dark:border-amber-700 p-3 text-sm text-gray-700 dark:text-slate-300">
          {{ unavailableMessage }}
        </div>

        <div v-else class="space-y-8 md:space-y-9">
          <div class="grid grid-cols-1 xl:grid-cols-[430px_minmax(0,1fr)] gap-7 md:gap-9 items-stretch">
            <section class="rounded-xl border border-[#d7c0ac] dark:border-[#6f5a49] bg-[#fffaf5] dark:bg-[#2a2420] p-5 md:p-6 h-full">
              <h3 class="text-lg md:text-xl font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Recommended Actions</h3>
              <ol class="mt-4 pr-1 space-y-2.5 text-sm text-gray-800 dark:text-slate-200">
                <li
                  v-for="(action, idx) in (summary?.recommendedActions ?? [])"
                  :key="action"
                  class="rounded-xl border px-3 py-2.5 cursor-pointer transition-colors"
                  :class="selectedRecommendationIndex === idx
                    ? 'bg-[#ffe7cf] border-[#e5b98b] dark:bg-[#3a2e24] dark:border-[#85684f]'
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
                    <span class="leading-6">{{ action }}</span>
                  </label>
                </li>
              </ol>

              <button
                type="button"
                class="mt-5 w-full px-4 py-2.5 rounded-xl text-sm font-semibold border border-[#d38b40] text-[#1f140b] bg-[#ffb13b] hover:bg-[#ff9e1b] dark:border-[#d38b40] dark:text-[#1f140b] dark:bg-[#ffb13b] dark:hover:bg-[#ff9e1b] disabled:opacity-60"
                :disabled="reviewCreating || loading || !hasOperationalSource"
                @click="sendTopActionToReviewQueue"
              >
                {{ reviewCreating ? 'Submitting…' : 'Send Selected Action To Review Queue' }}
              </button>

              <h4 class="mt-7 text-lg md:text-xl font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Guardrails</h4>
              <ul class="mt-3 pr-1 space-y-3 text-sm text-gray-700 dark:text-slate-300 list-disc pl-6">
                <li v-for="rule in (summary?.guardrails ?? [])" :key="rule">{{ rule }}</li>
              </ul>
            </section>

            <section class="rounded-2xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-6 md:p-7 h-full">
              <h3 class="text-lg md:text-xl font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Baseline vs Optimized</h3>
              <div v-if="comparisonData.length" class="mt-4 space-y-3.5">
                <article v-for="row in comparisonData" :key="row.metric" class="rounded-xl border border-slate-200 dark:border-slate-700 bg-[#faf8f5] dark:bg-[#211c19] p-3.5 md:p-4">
                  <div class="flex items-center justify-between gap-3">
                    <h4 class="text-sm font-semibold text-gray-900 dark:text-slate-100">{{ row.metric }} ({{ row.unit }})</h4>
                    <span class="text-xs font-semibold" :class="deltaClass(row)">
                      {{ percentDelta(row) >= 0 ? '+' : '' }}{{ percentDelta(row).toFixed(2) }}%
                    </span>
                  </div>
                  <div class="mt-2.5 grid grid-cols-[110px_1fr] gap-2.5 items-center text-xs">
                    <span class="text-gray-600 dark:text-slate-400">Baseline {{ row.baseline }}</span>
                    <div class="h-[18px] rounded bg-gray-100 dark:bg-slate-800 overflow-hidden">
                      <div class="h-full bg-slate-300 dark:bg-slate-600" :style="{ width: barWidth(row.baseline, row) + 'px' }" />
                    </div>
                    <span class="text-gray-700 dark:text-slate-300 font-semibold">Optimized {{ row.optimized }}</span>
                    <div class="h-[18px] rounded bg-gray-100 dark:bg-slate-800 overflow-hidden">
                      <div class="h-full bg-[#ff720d]" :style="{ width: barWidth(row.optimized, row) + 'px' }" />
                    </div>
                  </div>
                </article>
              </div>
            </section>
          </div>

          <div class="grid grid-cols-1 xl:grid-cols-2 gap-5">
              <section class="rounded-2xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-6 md:p-7">
                <h3 class="text-lg font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Constraints Acknowledged</h3>
                <p class="mt-1 text-xs text-gray-600 dark:text-slate-400">Safety, quality, and platform constraints applied during recommendation generation.</p>
                <ul v-if="(summary?.constraintsAcknowledged ?? []).length" class="mt-3 max-h-52 overflow-auto pr-2 space-y-2 text-sm text-gray-800 dark:text-slate-200 list-disc pl-5">
                  <li v-for="item in (summary?.constraintsAcknowledged ?? [])" :key="item">{{ item }}</li>
                </ul>
                <p v-else class="mt-3 text-sm text-gray-600 dark:text-slate-400">No explicit constraint acknowledgements were returned for this run.</p>
              </section>

              <section class="rounded-2xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-6 md:p-7">
                <h3 class="text-lg font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Validation Checklist</h3>
                <p class="mt-1 text-xs text-gray-600 dark:text-slate-400">Required checks before approving and applying any optimization action.</p>
                <ul v-if="(summary?.validationChecklist ?? []).length" class="mt-3 max-h-52 overflow-auto pr-2 space-y-2 text-sm text-gray-800 dark:text-slate-200 list-disc pl-5">
                  <li v-for="item in (summary?.validationChecklist ?? [])" :key="item">{{ item }}</li>
                </ul>
                <p v-else class="mt-3 text-sm text-gray-600 dark:text-slate-400">No validation checklist was returned for this run.</p>
                <div class="mt-4 flex flex-wrap gap-2">
                  <span class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200">
                    Simulation precheck: {{ summary?.simulationPrecheckRequired ? 'required' : 'optional' }}
                  </span>
                  <span class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200">
                    Human approval: {{ summary?.approvalRequired ? 'required' : 'optional' }}
                  </span>
                </div>
              </section>
          </div>

          <div class="grid grid-cols-1 xl:grid-cols-2 gap-5">
              <section class="rounded-2xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-6 md:p-7">
                <h3 class="text-lg font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Execution Notes</h3>
                <p class="mt-1 text-xs text-gray-600 dark:text-slate-400">Operational context and run-time constraints used during projection.</p>
                <ul v-if="(summary?.executionNotes ?? []).length" class="mt-3 max-h-52 overflow-auto pr-2 space-y-2 text-sm text-gray-800 dark:text-slate-200 list-disc pl-5">
                  <li v-for="note in (summary?.executionNotes ?? [])" :key="note">{{ note }}</li>
                </ul>
                <p v-else class="mt-3 text-sm text-gray-600 dark:text-slate-400">No execution notes available for this run.</p>
              </section>

              <section class="rounded-2xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-6 md:p-7">
                <h3 class="text-lg font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">GRASP/RL Linkage</h3>
                <p class="mt-1 text-xs text-gray-600 dark:text-slate-400">Upstream optimization intelligence attached to this run context.</p>
                <div class="mt-3 flex flex-wrap items-center gap-2">
                  <span class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border"
                    :class="(summary?.graspRlStatus || 'unavailable') === 'available'
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-900/30 dark:text-emerald-200 dark:border-emerald-700'
                      : 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-700'"
                  >
                    Status: {{ summary?.graspRlStatus || 'unavailable' }}
                  </span>
                  <span class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800/70 dark:text-slate-200">
                    Regime: {{ summary?.regimeContext || 'unknown' }}
                  </span>
                </div>
                <ul v-if="graspEvidence.length" class="mt-3 max-h-52 overflow-auto pr-2 space-y-2 text-xs text-gray-700 dark:text-slate-300 list-disc pl-5">
                  <li v-for="item in graspEvidence" :key="item">{{ item }}</li>
                </ul>
                <p v-else class="mt-3 text-sm text-gray-600 dark:text-slate-400">No GRASP/RL evidence linked for this run.</p>
              </section>
          </div>

          <div class="grid grid-cols-1 xl:grid-cols-2 gap-5">
              <section class="rounded-2xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-6 md:p-7">
                <h3 class="text-lg font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Policy Candidates</h3>
                <p class="mt-1 text-xs text-gray-600 dark:text-slate-400">Suggested control policy paths derived from regime and feature signals.</p>
                <ul v-if="policyCandidates.length" class="mt-3 max-h-52 overflow-auto pr-2 space-y-2 text-sm text-gray-800 dark:text-slate-200 list-disc pl-5">
                  <li v-for="candidate in policyCandidates" :key="candidate">{{ candidate }}</li>
                </ul>
                <p v-else class="mt-3 text-sm text-gray-600 dark:text-slate-400">No policy candidates available.</p>
              </section>

              <section class="rounded-2xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-6 md:p-7">
                <h3 class="text-lg font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Assumptions</h3>
                <p class="mt-1 text-xs text-gray-600 dark:text-slate-400">Model and telemetry assumptions that affect interpretation.</p>
                <ul v-if="(summary?.assumptions ?? []).length" class="mt-3 max-h-52 overflow-auto pr-2 space-y-2 text-xs text-gray-700 dark:text-slate-300 list-disc pl-5">
                  <li v-for="assumption in (summary?.assumptions ?? [])" :key="assumption">{{ assumption }}</li>
                </ul>
                <p v-else class="mt-3 text-sm text-gray-600 dark:text-slate-400">No assumptions were reported for this run.</p>
              </section>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
