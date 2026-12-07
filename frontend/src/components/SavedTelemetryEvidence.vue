<script setup lang="ts">
import type { SavedTelemetryEvidence } from '../composables/useGenAi'
import { assetLabel } from '../utils/displayLabels'
defineProps<{ evidence: SavedTelemetryEvidence; gaps: string[]; correlationId?: string | null }>()
const gapLabels: Record<string, string> = {
  TELEMETRY_NO_DATA: 'No telemetry was found in the saved window.',
  STALE_TELEMETRY: 'The observations are stale; they cannot establish the current state.',
  TELEMETRY_SERIES_LIMIT: 'Coverage is limited to part of the saved window’s signals.',
  TELEMETRY_UNIT_UNKNOWN: 'Engineering units are unavailable.',
  AAS_EVIDENCE_NOT_BOUND: 'Asset evidence has not been connected to this answer.',
  MODEL_EVIDENCE_NOT_BOUND: 'Model evidence has not been connected to this answer.',
}
</script>

<template>
  <section aria-label="Saved telemetry evidence" class="rounded-xl border border-gray-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900 space-y-3">
    <h3 class="font-semibold text-sm text-gray-900 dark:text-slate-100">Telemetry observations</h3>
    <p class="text-xs text-gray-600 dark:text-slate-300">
      Saved window: {{ evidence.context.time_window.start }} – {{ evidence.context.time_window.end }}
    </p>
    <ul v-if="gaps.length" class="text-xs text-amber-800 dark:text-amber-300 space-y-1">
      <li v-for="gap in gaps" :key="gap">{{ gapLabels[gap] ?? gap }}</li>
    </ul>
    <div v-if="evidence.items.length" class="overflow-auto max-h-72">
      <table class="w-full text-left text-xs text-gray-700 dark:text-slate-300">
        <caption class="sr-only">Recorded telemetry statistics for the saved workflow window. Units are unavailable.</caption>
        <thead><tr class="border-b dark:border-slate-700"><th class="p-2">Signal / machine</th><th class="p-2">Readings</th><th class="p-2">Min</th><th class="p-2">Max</th><th class="p-2">Mean</th><th class="p-2">Last observed</th></tr></thead>
        <tbody><tr v-for="item in evidence.items" :key="item.id" class="border-b dark:border-slate-800">
          <th scope="row" class="p-2 font-medium">{{ item.signal_id }} / {{ assetLabel(item.machine_name, item.machine_id) || 'Unspecified machine' }} ({{ item.signal_type }})</th>
          <td class="p-2">{{ item.points }}</td><td class="p-2">{{ item.min }}</td><td class="p-2">{{ item.max }}</td><td class="p-2">{{ item.mean }}</td><td class="p-2 whitespace-nowrap">{{ item.observed_at }}</td>
        </tr></tbody>
      </table>
    </div>
    <details class="text-xs text-gray-500 dark:text-slate-400">
      <summary class="cursor-pointer">Evidence references</summary>
      <p class="mt-2 break-all">Run: {{ evidence.context.run_id }} · Correlation: {{ correlationId ?? 'Unavailable' }}</p>
      <ul><li v-for="item in evidence.items" :key="item.id" class="break-all">{{ item.signal_id }}: {{ item.id }}</li></ul>
    </details>
  </section>
</template>
