<script setup lang="ts">
import { computed } from 'vue'
import type { MaintenanceItem } from '../types'

const props = withDefaults(defineProps<{
  items: MaintenanceItem[]
  loading?: boolean
  unavailableMessage?: string | null
}>(), {
  loading: false,
  unavailableMessage: null,
})

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch {
    return iso
  }
}

function healthClass(score: number): string {
  if (score >= 0.8) return 'text-green-700 dark:text-emerald-400'
  if (score >= 0.6) return 'text-yellow-700 dark:text-amber-400'
  return 'text-red-700 dark:text-rose-400'
}

function healthBarClass(score: number): string {
  if (score >= 0.8) return 'bg-emerald-500'
  if (score >= 0.6) return 'bg-amber-500'
  return 'bg-rose-500'
}

function healthStatus(score: number): string {
  if (score >= 0.8) return 'Healthy'
  if (score >= 0.6) return 'Watch'
  return 'Needs attention'
}

const averageHealth = computed(() => {
  if (!props.items.length) return 0
  const total = props.items.reduce((sum, item) => sum + item.healthScore, 0)
  return Math.round((total / props.items.length) * 100)
})

const dueSoonCount = computed(() => {
  const now = Date.now()
  const seventyTwoHours = 72 * 60 * 60 * 1000
  return props.items.filter((item) => {
    const when = new Date(item.nextMaintenanceUtc).getTime()
    return !Number.isNaN(when) && when - now <= seventyTwoHours
  }).length
})
</script>

<template>
  <div class="tiemac-panel p-5">
    <div class="flex items-start justify-between gap-3 mb-4">
      <div>
        <div class="text-[14px] uppercase tracking-wide font-semibold text-[#ff720d] dark:text-[#ecbe41]">Predictive Maintenance</div>
        <p class="text-sm text-[#7f6a5b] dark:text-[#c5ae99] mt-1">Asset health, remaining useful life, and recommended next checks for selected equipment.</p>
      </div>
    </div>

    <p v-if="props.loading && !props.items.length" class="text-sm text-gray-500 dark:text-slate-400">Loading predictive maintenance results...</p>
    <p v-else-if="props.unavailableMessage" class="text-sm text-gray-500 dark:text-slate-400">{{ props.unavailableMessage }}</p>
    <p v-else-if="!props.items.length" class="text-sm text-gray-500 dark:text-slate-400">No predictive maintenance results are available yet for this run.</p>

    <div v-else class="space-y-4">
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div class="rounded-lg border border-[#e4d3c4] dark:border-[#5f4f44] bg-[#f7f0e9] dark:bg-[#3a332f]/70 px-3 py-2.5">
          <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Assets in view</div>
          <div class="text-lg font-semibold text-gray-900 dark:text-slate-100">{{ props.items.length }}</div>
        </div>
        <div class="rounded-lg border border-[#e4d3c4] dark:border-[#5f4f44] bg-[#f7f0e9] dark:bg-[#3a332f]/70 px-3 py-2.5">
          <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Average equipment health</div>
          <div class="text-lg font-semibold text-gray-900 dark:text-slate-100">{{ averageHealth }}%</div>
        </div>
        <div class="rounded-lg border border-[#e4d3c4] dark:border-[#5f4f44] bg-[#f7f0e9] dark:bg-[#3a332f]/70 px-3 py-2.5">
          <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Next checks due soon</div>
          <div class="text-lg font-semibold text-gray-900 dark:text-slate-100">{{ dueSoonCount }}</div>
        </div>
      </div>

      <div class="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
        <div
          v-for="m in props.items"
          :key="`${m.zoneId}::${m.assetId}`"
          class="rounded-xl border border-[#e4d3c4] dark:border-[#5f4f44] bg-white/95 dark:bg-[#332d2a]/90 p-4"
        >
          <div class="flex items-start justify-between gap-3">
            <div>
              <div class="text-base font-semibold text-gray-900 dark:text-slate-100">{{ m.assetName }}</div>
              <div class="text-xs text-gray-500 dark:text-slate-400">ID: {{ m.assetId }}</div>
              <div class="text-sm text-gray-500 dark:text-slate-400">Process area {{ m.zoneId }}</div>
            </div>
            <span :class="['text-xs font-semibold px-2 py-0.5 rounded-full', healthClass(m.healthScore)]">
              {{ healthStatus(m.healthScore) }}
            </span>
          </div>

          <div class="mt-3">
            <div class="flex items-center justify-between text-sm text-gray-600 dark:text-slate-300 mb-1">
              <span>Equipment health</span>
              <span class="font-semibold">{{ (m.healthScore * 100).toFixed(0) }}%</span>
            </div>
            <div class="h-2.5 rounded-full bg-gray-200 dark:bg-slate-700 overflow-hidden">
              <div
                :class="['h-full rounded-full', healthBarClass(m.healthScore)]"
                :style="{ width: `${Math.max(0, Math.min(100, m.healthScore * 100))}%` }"
              />
            </div>
          </div>

          <div class="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
            <div class="rounded-lg bg-gray-50 dark:bg-slate-800/40 px-3 py-2">
              <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Estimated remaining life</div>
              <div class="font-medium text-gray-900 dark:text-slate-100">{{ m.rulHours }} hours</div>
            </div>
            <div class="rounded-lg bg-gray-50 dark:bg-slate-800/40 px-3 py-2">
              <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Next recommended check</div>
              <div class="font-medium text-gray-900 dark:text-slate-100">{{ formatDate(m.nextMaintenanceUtc) }}</div>
            </div>
          </div>

          <div class="mt-3 rounded-lg border border-rose-200 dark:border-rose-700/40 bg-rose-50 dark:bg-rose-950/20 px-3 py-2.5">
            <div class="text-[11px] uppercase tracking-wide text-rose-700 dark:text-rose-300">Operator action</div>
            <div class="text-sm text-rose-800 dark:text-rose-200">{{ m.recommendation }}</div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
