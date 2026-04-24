<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { fetchBehaviorProfiles } from '../api/dashboard'
import type { BehaviorProfileResponse, ModelingContextContract } from '../types'
import { isOperationalLiveSource } from '../utils/sourceState'

const props = defineProps<{
  context?: ModelingContextContract | null
}>()

const emit = defineEmits<{ 'availability-change': [available: boolean] }>()

const data = ref<BehaviorProfileResponse | null>(null)
const error = ref<string | null>(null)
const loading = ref(false)
const expandedAsset = ref<string | null>(null)

const hasOperationalSource = computed(() => isOperationalLiveSource(data.value?.source))
const hasRenderableData = computed(() => {
  const profiles = data.value?.profiles ?? []
  return hasOperationalSource.value && profiles.length > 0
})
const unavailableMessage = computed(() => {
  if (loading.value || error.value || !data.value) return null
  if (!hasOperationalSource.value) {
    return 'Behavior profiles are unavailable for this run.'
  }
  return null
})

function formatSourceLabel(source?: string): string {
  const normalized = (source ?? '').trim()
  if (!normalized) return 'Unavailable'
  if (isOperationalLiveSource(normalized)) return 'Live'
  return 'Unavailable'
}

async function load() {
  if (!props.context?.runId) {
    data.value = null
    error.value = 'Modeling context is unavailable. Please complete Step-0 to view scoped behavior profiles.'
    loading.value = false
    return
  }

  loading.value = true
  error.value = null
  try {
    data.value = await fetchBehaviorProfiles(undefined, {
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
  } catch (e: any) {
    error.value = e.message ?? 'Failed to load behavior profiles'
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
  () => [loading.value, hasRenderableData.value],
  () => {
    emit('availability-change', !loading.value && hasRenderableData.value)
  },
  { immediate: true }
)

function toggleExpand(assetId: string) {
  expandedAsset.value = expandedAsset.value === assetId ? null : assetId
}

function driftBadgeClass(status: string): string {
  switch (status) {
    case 'stable':
      return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
    case 'warning':
      return 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
    case 'drifting':
      return 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
    default:
      return 'bg-gray-100 text-gray-700 dark:bg-slate-700 dark:text-slate-300'
  }
}

function driftIcon(status: string): string {
  switch (status) {
    case 'stable': return '●'
    case 'warning': return '◐'
    case 'drifting': return '○'
    default: return '?'
  }
}

const regimeColors: Record<string, string> = {
  STEADY: 'bg-emerald-500',
  TRANSIENT: 'bg-amber-500',
  RECOVERY: 'bg-blue-500',
}

function policyBadge(policy: string): string {
  switch (policy) {
    case 'conservative':
      return 'text-emerald-600 dark:text-emerald-400'
    case 'balanced':
      return 'text-amber-600 dark:text-amber-400'
    case 'high_sensitivity':
      return 'text-red-600 dark:text-red-400'
    default:
      return 'text-gray-600 dark:text-slate-400'
  }
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return iso
  }
}
</script>

<template>
  <div class="tiemac-panel p-5">
    <div class="flex items-center justify-between mb-4">
      <div class="text-[14px] uppercase tracking-wide font-semibold text-[#ff720d] dark:text-[#ecbe41]">
        Behavior Profiles
      </div>
      <div class="flex items-center gap-3">
        <span v-if="data" class="text-[11px] text-gray-400 dark:text-slate-500">
          {{ data.modelVersion }} · Source: {{ formatSourceLabel(data.source) }}
        </span>
        <button
          type="button"
          class="text-[13px] text-gray-500 dark:text-slate-400 hover:text-[#ff720d] dark:hover:text-[#ecbe41]"
          :disabled="loading"
          @click="load"
        >
          {{ loading ? 'Loading…' : '↻ Refresh' }}
        </button>
      </div>
    </div>

    <!-- Error -->
    <div v-if="error" class="text-sm text-red-600 dark:text-red-400 mb-3">{{ error }}</div>

    <!-- Loading -->
    <div v-if="loading && !data" class="space-y-3">
      <div v-for="i in 3" :key="i" class="h-20 rounded tiemac-skeleton" />
    </div>

    <template v-if="data">
      <div
        v-if="unavailableMessage"
        class="mb-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-[15px] text-gray-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300"
      >
        {{ unavailableMessage }}
      </div>
      <div v-else-if="data.profiles.length === 0" class="text-sm text-gray-500 dark:text-slate-400">
        No behavior profiles are available for the current scope.
      </div>
      <div v-else class="space-y-3">
        <div
          v-for="profile in data.profiles"
          :key="profile.assetId"
          class="border border-gray-100 dark:border-slate-700 rounded-xl overflow-hidden transition-colors"
        >
          <!-- Header row (always visible) -->
          <button
            type="button"
            class="w-full text-left p-3.5 hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors"
            @click="toggleExpand(profile.assetId)"
          >
            <div class="flex items-center justify-between mb-2">
              <div class="flex items-center gap-2">
                <div>
                  <div class="text-[15px] font-semibold text-gray-900 dark:text-slate-50">{{ profile.assetName }}</div>
                  <div class="text-[11px] text-gray-400 dark:text-slate-500">ID: {{ profile.assetId }} · Process area: {{ profile.zoneName }}</div>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <span
                  :class="['text-[11px] font-semibold px-2 py-0.5 rounded-full', driftBadgeClass(profile.driftStatus)]"
                >
                  {{ driftIcon(profile.driftStatus) }} {{ profile.driftStatus.charAt(0).toUpperCase() + profile.driftStatus.slice(1) }}
                </span>
                <svg
                  class="w-3.5 h-3.5 text-gray-400 transition-transform"
                  :class="{ 'rotate-180': expandedAsset === profile.assetId }"
                  fill="none" stroke="currentColor" viewBox="0 0 24 24"
                >
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
                </svg>
              </div>
            </div>

            <!-- Regime distribution bar -->
            <div class="flex items-center gap-2">
              <span class="text-[11px] text-gray-500 dark:text-slate-400 w-14 shrink-0">Regimes</span>
              <div class="flex-1 h-3 bg-gray-200 dark:bg-slate-700 rounded-full overflow-hidden flex">
                <div
                  v-for="(pct, regime) in profile.regimeDistribution"
                  :key="regime"
                  :class="['h-full', regimeColors[regime] ?? 'bg-gray-400']"
                  :style="{ width: `${Math.round(pct * 100)}%` }"
                  :title="`${regime}: ${Math.round(pct * 100)}%`"
                />
              </div>
              <div class="flex items-center gap-1.5 text-[11px] text-gray-500 dark:text-slate-400 shrink-0">
                <span v-for="(pct, regime) in profile.regimeDistribution" :key="regime">
                  {{ regime.charAt(0) }}{{ regime.slice(1).toLowerCase() }} {{ Math.round(pct * 100) }}%
                </span>
              </div>
            </div>
          </button>

          <!-- Expanded detail -->
          <div
            v-if="expandedAsset === profile.assetId"
            class="px-3.5 pb-3.5 border-t border-gray-100 dark:border-slate-700 bg-gray-50/50 dark:bg-slate-800/30"
          >
            <!-- Normal ranges -->
            <div class="mt-2.5 mb-2">
              <div class="text-[12px] font-medium text-gray-600 dark:text-slate-300 mb-1.5">Normal Operating Ranges</div>
              <div class="flex flex-wrap gap-3">
                <div
                  v-for="(range, metric) in profile.normalRanges"
                  :key="metric"
                  class="text-[13px] text-gray-500 dark:text-slate-400"
                >
                  <span class="font-medium text-gray-700 dark:text-slate-200 capitalize">{{ metric }}</span>:
                  {{ range.min }}–{{ range.max }}<span v-if="range.unit" class="ml-0.5">{{ range.unit }}</span>
                </div>
              </div>
            </div>

            <!-- Per-regime thresholds -->
            <div class="mb-2">
              <div class="text-[12px] font-medium text-gray-600 dark:text-slate-300 mb-1.5">Regime Thresholds</div>
              <div class="flex flex-wrap gap-3">
                <div
                  v-for="(th, regime) in profile.regimeThresholds"
                  :key="regime"
                  class="text-[13px]"
                >
                  <span class="font-medium text-gray-700 dark:text-slate-200">{{ regime }}</span>:
                  <span class="text-gray-500 dark:text-slate-400">{{ th.anomalyThreshold.toFixed(4) }}</span>
                  <span :class="['ml-1 italic', policyBadge(th.policy)]">({{ th.policy.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()) }})</span>
                </div>
              </div>
            </div>

            <!-- Drift + calibration -->
            <div class="flex flex-wrap items-center gap-4 text-[13px] text-gray-500 dark:text-slate-400 mb-1.5">
              <span>Drift score: <span class="font-medium text-gray-700 dark:text-slate-200">{{ (profile.driftScore * 100).toFixed(0) }}%</span></span>
              <span>Last calibration: <span class="font-medium text-gray-700 dark:text-slate-200">{{ formatDate(profile.lastCalibrationUtc) }}</span></span>
              <span>Model: <span class="font-medium text-gray-700 dark:text-slate-200">{{ profile.modelVersion }}</span></span>
            </div>

            <!-- Notes -->
            <div class="text-[13px] text-gray-600 dark:text-slate-300 italic">
              {{ profile.notes }}
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
