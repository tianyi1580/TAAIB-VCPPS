<script setup lang="ts">
import { computed } from 'vue'
import type { InsightViewModel } from '../types'
import { displayModelLabel, displayPolicyLabel } from '../utils/displayLabels'

const props = defineProps<{
  insight: InsightViewModel | null
  zoneName?: string
  loading?: boolean
  unavailableMessage?: string | null
}>()

const emit = defineEmits<{ navigateToRootCause: []; navigateToGenAI: [] }>()

const modelLabel = computed(() => displayModelLabel(props.insight?.modelUsed))
const policyLabel = computed(() => displayPolicyLabel(props.insight?.policyProfile))
const normalizedConfidence = computed(() => {
  const raw = Number(props.insight?.confidenceScore ?? 0)
  if (!Number.isFinite(raw) || raw <= 0) return 0
  return raw <= 1 ? Math.round(raw * 100) : Math.round(raw)
})
const showConfidenceGauge = computed(() => {
  if (!props.insight) return false
  if (props.insight.isHeuristic) return false
  return normalizedConfidence.value > 0
})
const confidenceWidth = computed(() => {
  const clamped = Math.min(100, Math.max(0, normalizedConfidence.value))
  return `${clamped}%`
})
const visibleFactors = computed(() => props.insight?.correlatedFactors.slice(0, 4) ?? [])
const visibleEvidence = computed(() => props.insight?.evidenceUsed.slice(0, 4) ?? [])
</script>

<template>
  <div class="tiemac-panel p-5">
    <template v-if="loading && !props.insight">
      <div class="text-base text-gray-500 dark:text-slate-400">Building AI insight for the selected run...</div>
    </template>
    <template v-else-if="props.unavailableMessage">
      <div class="text-base text-gray-500 dark:text-slate-400">{{ props.unavailableMessage }}</div>
    </template>
    <template v-else-if="!props.insight">
      <div class="text-base text-gray-500 dark:text-slate-400">No AI insight is available for the current scope.</div>
    </template>
    <template v-else>
      <div class="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <div class="text-[14px] uppercase tracking-wide font-semibold text-[#ff720d] dark:text-[#ecbe41]">AI Insight</div>
          <div class="text-lg font-semibold text-gray-900 dark:text-slate-100">
            {{ props.zoneName ? `${props.zoneName} (ID ${props.insight.zoneId})` : `Process Area ${props.insight.zoneId}` }}
          </div>
          <div class="mt-0.5 text-xs text-gray-500 dark:text-slate-400">Interpretation for the current operating context</div>
        </div>
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <span class="px-2.5 py-0.5 rounded border border-[#ff720d]/50 text-[#9d6843] dark:text-[#ecbe41]">
            {{ modelLabel }}
          </span>
          <span class="px-2.5 py-0.5 rounded border border-[#d8c0ac] dark:border-[#6f5a49] text-[#6f6259] dark:text-[#c7b09c]">
            {{ policyLabel }}
          </span>
          <span
            v-if="props.insight.isHeuristic"
            class="px-2.5 py-0.5 rounded border border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300"
          >
            Live estimate mode
          </span>
        </div>
      </div>

      <div class="rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-950/40 p-3.5">
        <div class="text-xs uppercase tracking-wide text-gray-500 dark:text-slate-400">Insight Summary</div>
        <div class="text-sm font-semibold text-gray-900 dark:text-slate-100">{{ props.insight.timeWindow }}</div>
        <p class="mt-2 text-[15px] leading-relaxed text-gray-700 dark:text-slate-200">{{ props.insight.summary }}</p>
      </div>

      <div class="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3.5 text-[15px] leading-relaxed">
        <div class="rounded-lg border border-gray-200 dark:border-slate-700 p-3">
          <div class="font-semibold mb-2 text-gray-900 dark:text-slate-100">Contributing Signals</div>
          <ul class="space-y-1.5 text-gray-700 dark:text-slate-200">
            <li v-for="(factor, idx) in visibleFactors" :key="idx">• {{ factor }}</li>
          </ul>
          <div v-if="visibleFactors.length === 0" class="text-sm text-gray-500 dark:text-slate-400">No contributors available.</div>
        </div>

        <div class="rounded-lg border border-gray-200 dark:border-slate-700 p-3">
          <div class="font-semibold mb-1 text-gray-900 dark:text-slate-100">Confidence</div>
          <div v-if="showConfidenceGauge" class="w-full h-2 rounded-full bg-gray-200 dark:bg-slate-800 overflow-hidden">
            <div class="h-full bg-[#ff720d]" :style="{ width: confidenceWidth }" />
          </div>
          <div v-if="showConfidenceGauge" class="mt-1.5 text-sm text-gray-700 dark:text-slate-200">{{ normalizedConfidence }}%</div>
          <div v-else class="text-sm text-gray-500 dark:text-slate-400">Confidence is available when a live anomaly model score is present.</div>
          <div class="mt-2 text-sm text-gray-700 dark:text-slate-200">
            <span v-if="props.insight.patternMatchCount !== null && props.insight.patternMatchCount !== undefined && props.insight.patternMatchCount > 0">
              Matched {{ props.insight.patternMatchCount }} similar incidents in the last 30 days.
            </span>
            <span v-else-if="props.insight.isHeuristic">
              Similar-incident match is unavailable while live estimate mode is active.
            </span>
            <span v-else>
              No similar incidents were matched in the current lookback window.
            </span>
          </div>
        </div>
      </div>

      <div class="mt-4 rounded-lg border border-gray-200 dark:border-slate-700 p-3">
        <div class="font-semibold mb-2 text-gray-900 dark:text-slate-100">Supporting Evidence</div>
        <ul class="space-y-1.5 text-[15px] text-gray-700 dark:text-slate-200">
          <li v-for="ev in visibleEvidence" :key="ev.id">• {{ ev.label }}</li>
        </ul>
        <div v-if="visibleEvidence.length === 0" class="text-sm text-gray-500 dark:text-slate-400">No evidence references available.</div>
      </div>

      <div class="border-t border-gray-200 dark:border-slate-700 pt-3 mt-4 flex gap-2">
        <button
          type="button"
          class="flex-1 px-3 py-2.5 border border-[#ff720d] rounded-lg text-[15px] font-semibold text-[#9d6843] dark:text-[#ecbe41] hover:bg-[#fff1e6] dark:hover:bg-[#3a332f]"
          @click="emit('navigateToRootCause')"
        >
          View Root Cause
        </button>
        <button
          type="button"
          class="flex-1 px-3 py-2.5 border border-[#ff720d] rounded-lg text-[15px] font-semibold text-[#9d6843] dark:text-[#ecbe41] hover:bg-[#fff1e6] dark:hover:bg-[#3a332f]"
          @click="emit('navigateToGenAI')"
        >
          See Recovery Recommendations
        </button>
      </div>
    </template>
  </div>
</template>
