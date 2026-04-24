<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { fetchHealthMonitoring } from '../api/dashboard'
import type { HealthMonitoringResponse, HealthMonitoringAsset, ModelingContextContract } from '../types'
import { isOperationalLiveSource } from '../utils/sourceState'

const props = defineProps<{
  context?: ModelingContextContract | null
}>()

const emit = defineEmits<{ 'availability-change': [available: boolean] }>()

const data = ref<HealthMonitoringResponse | null>(null)
const error = ref<string | null>(null)
const loading = ref(false)

const hasOperationalSource = computed(() => isOperationalLiveSource(data.value?.source))
const hasRenderableData = computed(() => {
  const assets = data.value?.assets ?? []
  return hasOperationalSource.value && assets.length > 0
})
const unavailableMessage = computed(() => {
  if (loading.value || error.value || !data.value) return null
  if (!hasOperationalSource.value) {
    return 'Health monitoring is unavailable for this run.'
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
    error.value = 'Modeling context is unavailable. Please complete Step-0 to view scoped health data.'
    loading.value = false
    return
  }

  loading.value = true
  error.value = null
  try {
    data.value = await fetchHealthMonitoring({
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
    error.value = e.message ?? 'Failed to load health monitoring'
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

function riskBadgeClass(risk: string): string {
  switch (risk) {
    case 'healthy':
      return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
    case 'degraded':
      return 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
    case 'critical':
      return 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
    default:
      return 'bg-gray-100 text-gray-700 dark:bg-slate-700 dark:text-slate-300'
  }
}

function barColorClass(risk: string): string {
  switch (risk) {
    case 'healthy':
      return 'bg-emerald-500'
    case 'degraded':
      return 'bg-amber-500'
    case 'critical':
      return 'bg-red-500'
    default:
      return 'bg-gray-400'
  }
}

function overallBarColor(health: string): string {
  switch (health) {
    case 'healthy':
      return 'bg-emerald-500'
    case 'degraded':
      return 'bg-amber-500'
    case 'critical':
      return 'bg-red-500'
    default:
      return 'bg-gray-400'
  }
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch {
    return iso
  }
}

function riskIcon(asset: HealthMonitoringAsset): string {
  if (asset.isAnomaly) return '⚠'
  if (asset.riskLevel === 'critical') return '🔴'
  if (asset.riskLevel === 'degraded') return '🟡'
  return '🟢'
}
</script>

<template>
  <div class="tiemac-panel p-5">
    <div class="flex items-center justify-between mb-4">
      <div class="text-[14px] uppercase tracking-wide font-semibold text-[#ff720d] dark:text-[#ecbe41]">
        Health Monitoring
      </div>
      <div class="flex items-center gap-3">
        <span v-if="data" class="text-[11px] text-gray-400 dark:text-slate-500">
          Source: {{ formatSourceLabel(data.source) }}
        </span>
        <button
          type="button"
          class="text-sm text-gray-500 dark:text-slate-400 hover:text-[#ff720d] dark:hover:text-[#ecbe41]"
          :disabled="loading"
          @click="load"
        >
          {{ loading ? 'Loading…' : '↻ Refresh' }}
        </button>
      </div>
    </div>

    <div class="text-[15px] text-gray-500 dark:text-slate-400 mb-3">Equipment health, risk level, and recommended next steps for the selected run.</div>

    <!-- Error -->
    <div v-if="error" class="text-[15px] text-red-600 dark:text-red-400 mb-3">{{ error }}</div>

    <!-- Loading skeleton -->
    <div v-if="loading && !data" class="space-y-3">
      <div v-for="i in 3" :key="i" class="h-[72px] rounded tiemac-skeleton" />
    </div>

    <template v-if="data">
      <div
        v-if="unavailableMessage"
        class="mb-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-[15px] text-gray-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300"
      >
        {{ unavailableMessage }}
      </div>

      <!-- Overall health bar -->
      <div v-if="!unavailableMessage" class="mb-4 p-3.5 rounded-xl bg-gray-50 dark:bg-slate-800/60 border border-gray-100 dark:border-slate-700">
        <div class="flex items-center justify-between mb-1.5">
          <span class="text-base font-medium text-gray-700 dark:text-slate-200">Overall Asset Health</span>
          <span
            :class="['text-[11px] font-semibold px-2 py-0.5 rounded-full', riskBadgeClass(data.overallHealth)]"
          >
            {{ data.overallHealth.charAt(0).toUpperCase() + data.overallHealth.slice(1) }}
          </span>
        </div>
        <div class="w-full h-3 bg-gray-200 dark:bg-slate-700 rounded-full overflow-hidden">
          <div
            :class="['h-full rounded-full transition-all duration-500', overallBarColor(data.overallHealth)]"
            :style="{ width: `${Math.round(data.overallScore * 100)}%` }"
          />
        </div>
        <div class="text-sm text-gray-500 dark:text-slate-400 mt-1 text-right">
          {{ Math.round(data.overallScore * 100) }}%
        </div>
      </div>

      <!-- Per-asset cards -->
      <div v-if="!unavailableMessage && data.assets.length === 0" class="text-[15px] text-gray-500 dark:text-slate-400">
        No health monitoring rows were returned for the current scope.
      </div>
      <div v-else-if="!unavailableMessage" class="space-y-3">
        <div
          v-for="asset in data.assets"
          :key="asset.assetId"
          class="border border-gray-100 dark:border-slate-700 rounded-xl p-3.5 hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors"
        >
          <div class="flex items-center justify-between mb-2">
            <div class="flex items-center gap-2">
              <span class="text-base">{{ riskIcon(asset) }}</span>
              <div>
                <div class="text-base font-semibold text-gray-900 dark:text-slate-50">{{ asset.assetName }}</div>
                <div class="text-xs text-gray-500 dark:text-slate-400">ID: {{ asset.assetId }}</div>
              </div>
            </div>
            <span
              :class="['text-[11px] font-semibold px-2 py-0.5 rounded-full', riskBadgeClass(asset.riskLevel)]"
            >
              {{ asset.riskLevel.charAt(0).toUpperCase() + asset.riskLevel.slice(1) }}
            </span>
          </div>

          <!-- Health bar -->
          <div class="flex items-center gap-3 mb-2">
            <span class="text-sm text-gray-500 dark:text-slate-400 w-12 shrink-0">Health</span>
            <div class="flex-1 h-2.5 bg-gray-200 dark:bg-slate-700 rounded-full overflow-hidden">
              <div
                :class="['h-full rounded-full transition-all duration-500', barColorClass(asset.riskLevel)]"
                :style="{ width: `${asset.healthPercent}%` }"
              />
            </div>
            <span class="text-[15px] font-medium text-gray-700 dark:text-slate-200 w-10 text-right">
              {{ asset.healthPercent }}%
            </span>
          </div>

          <!-- Stats row -->
          <div class="flex flex-wrap items-center gap-3 text-[13px] leading-relaxed text-gray-500 dark:text-slate-400">
            <span>Process area: <span class="font-medium text-gray-700 dark:text-slate-200">{{ asset.zoneName }}</span></span>
            <span>Remaining useful life: <span class="font-medium text-gray-700 dark:text-slate-200">{{ asset.rulHours }} hours</span></span>
            <span>Next maintenance check: <span class="font-medium text-gray-700 dark:text-slate-200">{{ formatDate(asset.nextMaintenanceUtc) }}</span></span>
            <span v-if="asset.isAnomaly" class="text-red-600 dark:text-red-400 font-medium">
              Anomaly ({{ ((asset.anomalyScore ?? 0) * 100).toFixed(0) }}%)
            </span>
          </div>

          <!-- Recommendation -->
          <div class="mt-1.5 text-[15px] text-gray-600 dark:text-slate-300 italic">
            {{ asset.recommendation }}
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
