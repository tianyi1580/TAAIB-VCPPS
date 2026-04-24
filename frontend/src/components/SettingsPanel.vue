<script setup lang="ts">
import { computed, ref, toRefs } from 'vue'
import type { ModelingContextContract } from '../types'
import { formatLocalTimeRange, humanizeIdentifier } from '../utils/displayLabels'

const props = defineProps<{
  theme: 'light' | 'dark'
  context: ModelingContextContract
  isLoading?: boolean
}>()
const { theme, context, isLoading } = toRefs(props)

const emit = defineEmits<{
  toggleTheme: []
  changeConfiguration: []
  refreshOverview: []
}>()

const showTechnicalDetails = ref(false)

const tenantLabel = computed(() => humanizeIdentifier(context.value.tenantId))
const plantLabel = computed(() => humanizeIdentifier(context.value.vcppsId))
const streamLabel = computed(() => humanizeIdentifier(context.value.streamId))
const horizonLabel = computed(() => humanizeIdentifier(context.value.horizon))
const windowLabel = computed(() => {
  return formatLocalTimeRange(context.value.timeRangeStartUtc, context.value.timeRangeEndUtc)
})
</script>

<template>
  <div class="space-y-4">
    <div class="tiemac-panel rounded-lg p-5">
      <div class="text-[13px] uppercase tracking-wide font-semibold text-[#ff720d] dark:text-[#ecbe41] mb-4">
        Settings
      </div>
      <div class="grid gap-4 lg:grid-cols-2">
        <div class="rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800/40 p-4">
          <div class="text-sm font-semibold text-gray-900 dark:text-slate-100 mb-1">Appearance</div>
          <div class="text-xs text-gray-500 dark:text-slate-400 mb-3">
            Use the display mode that fits the control-room environment.
          </div>
          <div class="flex items-center gap-3">
            <button
              type="button"
              :class="[
                'rounded-lg border px-3 py-2 text-sm font-medium transition-colors',
                theme === 'light'
                  ? 'border-[#ff720d] bg-[#fff2e5] text-[#9d6843] dark:bg-[#3a332f] dark:text-[#ecbe41]'
                  : 'border-gray-300 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800',
              ]"
              @click="theme !== 'light' && emit('toggleTheme')"
            >
              Light mode
            </button>
            <button
              type="button"
              :class="[
                'rounded-lg border px-3 py-2 text-sm font-medium transition-colors',
                theme === 'dark'
                  ? 'border-[#ff720d] bg-[#fff2e5] text-[#9d6843] dark:bg-[#3a332f] dark:text-[#ecbe41]'
                  : 'border-gray-300 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800',
              ]"
              @click="theme !== 'dark' && emit('toggleTheme')"
            >
              Dark mode
            </button>
          </div>
        </div>

        <div class="rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800/40 p-4">
          <div class="text-sm font-semibold text-gray-900 dark:text-slate-100 mb-1">Run controls</div>
          <div class="text-xs text-gray-500 dark:text-slate-400 mb-3">
            Return to configuration or refresh the current run output.
          </div>
          <div class="flex flex-wrap gap-3">
            <button
              type="button"
              class="tiemac-btn-secondary rounded-lg px-3 py-2 text-sm font-medium"
              @click="emit('changeConfiguration')"
            >
              Open Configuration
            </button>
            <button
              type="button"
              class="tiemac-btn-primary rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50"
              :disabled="isLoading"
              @click="emit('refreshOverview')"
            >
              {{ isLoading ? 'Refreshing…' : 'Refresh Overview Data' }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="tiemac-panel rounded-lg p-5">
      <div class="text-[13px] uppercase tracking-wide font-semibold text-[#ff720d] dark:text-[#ecbe41] mb-4">
        Active Configuration
      </div>
      <div class="grid gap-3 md:grid-cols-2 xl:grid-cols-4 text-sm">
        <div class="rounded border border-gray-200 dark:border-slate-700 px-3 py-2 bg-gray-50 dark:bg-slate-800/40">
          <div class="text-[10px] uppercase tracking-wide text-gray-400 dark:text-slate-500">Organization</div>
          <div class="text-gray-900 dark:text-slate-100 break-words">{{ tenantLabel }}</div>
        </div>
        <div class="rounded border border-gray-200 dark:border-slate-700 px-3 py-2 bg-gray-50 dark:bg-slate-800/40">
          <div class="text-[10px] uppercase tracking-wide text-gray-400 dark:text-slate-500">Plant</div>
          <div class="text-gray-900 dark:text-slate-100 break-words">{{ plantLabel }}</div>
        </div>
        <div class="rounded border border-gray-200 dark:border-slate-700 px-3 py-2 bg-gray-50 dark:bg-slate-800/40">
          <div class="text-[10px] uppercase tracking-wide text-gray-400 dark:text-slate-500">Stream / Horizon</div>
          <div class="text-gray-900 dark:text-slate-100">{{ streamLabel }} · {{ horizonLabel }}</div>
        </div>
        <div class="rounded border border-gray-200 dark:border-slate-700 px-3 py-2 bg-gray-50 dark:bg-slate-800/40">
          <div class="text-[10px] uppercase tracking-wide text-gray-400 dark:text-slate-500">Window</div>
          <div class="text-gray-900 dark:text-slate-100 break-words">{{ windowLabel }}</div>
        </div>
      </div>

      <div class="mt-3">
        <button
          type="button"
          class="rounded-lg border border-gray-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
          @click="showTechnicalDetails = !showTechnicalDetails"
        >
          {{ showTechnicalDetails ? 'Hide technical IDs' : 'Show technical IDs' }}
        </button>
      </div>

      <div
        v-if="showTechnicalDetails"
        class="mt-3 rounded border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800/30 px-3 py-2 text-xs text-gray-600 dark:text-slate-300"
      >
        Tenant ID: {{ context.tenantId }} · Plant ID: {{ context.vcppsId }} · Stream ID: {{ context.streamId }} · Run ID: {{ context.runId }}
      </div>
    </div>
  </div>
</template>
