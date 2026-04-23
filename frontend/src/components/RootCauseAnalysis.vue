<script setup lang="ts">
import { computed, ref } from 'vue'
import type {
  ForecastResponse,
  InsightResponse,
  MaintenanceItem,
  ModelingContextContract,
  RootCauseEvidenceMeta,
  RootCauseMeta,
  RootCauseSelectorAreaMeta,
  RootCauseSignalMeta,
  ZoneCard,
} from '../types'
import { formatLocalDateTime } from '../utils/displayLabels'

const props = defineProps<{
  zone?: ZoneCard | null
  zones?: ZoneCard[]
  context?: ModelingContextContract | null
  insight?: InsightResponse | null
  maintenanceItems?: MaintenanceItem[]
  forecast?: ForecastResponse | null
  dashboardMeta?: { rca?: RootCauseMeta; [key: string]: unknown } | null
}>()

const emit = defineEmits<{ back: []; selectZone: [zoneId: string] }>()

const areaSearch = ref('')

function normalizeAreaTokens(value: unknown): Set<string> {
  const raw = String(value ?? '').trim().toLowerCase()
  if (!raw) return new Set()

  const compact = raw.replace(/[^a-z0-9]+/g, '')
  const tokens = new Set<string>([raw])
  if (compact) tokens.add(compact)

  if (raw.startsWith('p') && /^\d+$/.test(raw.slice(1))) tokens.add(raw.slice(1))
  if (raw.startsWith('pa') && /^\d+$/.test(raw.slice(2))) tokens.add(raw.slice(2))

  const digits = raw.replace(/\D+/g, '')
  if (digits) {
    const stripped = digits.replace(/^0+/, '') || '0'
    tokens.add(digits)
    tokens.add(stripped)
    tokens.add(`p${stripped}`)
    tokens.add(`pa${stripped}`)
  }

  return tokens
}

function areaIdsMatch(left: unknown, right: unknown): boolean {
  const leftTokens = normalizeAreaTokens(left)
  const rightTokens = normalizeAreaTokens(right)
  if (!leftTokens.size || !rightTokens.size) return false
  for (const token of leftTokens) {
    if (rightTokens.has(token)) return true
  }
  return false
}

function cleanAreaLabel(value: unknown, areaId: unknown): string {
  const raw = String(value ?? '').trim()
  const cleaned = raw.replace(/\s*[-|:]\s*(live telemetry.*|heuristic.*|status.*)$/i, '').replace(/\s+/g, ' ').trim()
  if (cleaned) return cleaned
  const id = String(areaId ?? '').trim()
  return id ? `Process Area ${id}` : 'Process area'
}

function friendlyAssetLabel(value: unknown): string {
  const text = String(value ?? '').trim()
  if (!text) return 'equipment'
  if (/^\d+$/.test(text)) return `Machine ${text}`
  return text
}

function sanitizeInsightSummary(value: unknown): string {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  if (/influx-native anomaly model scored the latest bucket as/i.test(raw)) {
    if (/anomalous/i.test(raw)) {
      return 'Automated monitoring marked the latest window as unusual compared with expected behavior.'
    }
    return 'Automated monitoring marked the latest window as within expected behavior.'
  }
  return raw.replace(/\bregime\s+[a-z0-9_\-]+/gi, 'the current operating pattern')
}

function cleanEvidenceLabel(value: unknown): string {
  const label = String(value ?? '').trim()
  const match = label.match(/^Maintenance\s+(?:recommendation|check)\s+for\s+(.+)$/i)
  if (!match) return label || 'Observed evidence'
  return `Maintenance check for ${friendlyAssetLabel(match[1])}`
}

function operatorStatus(severity: unknown): { title: string; badgeClass: string } {
  const level = String(severity ?? '').trim().toLowerCase()
  if (level === 'critical' || level === 'high') {
    return {
      title: 'Needs immediate attention',
      badgeClass: 'bg-rose-100 text-rose-700 border border-rose-300 dark:bg-rose-900/30 dark:text-rose-200 dark:border-rose-700',
    }
  }
  if (level === 'medium') {
    return {
      title: 'Needs closer monitoring',
      badgeClass: 'bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-700',
    }
  }
  return {
    title: 'Operating normally',
    badgeClass: 'bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-900/30 dark:text-emerald-200 dark:border-emerald-700',
  }
}

const rcaMeta = computed<RootCauseMeta | null>(() => {
  const candidate = props.dashboardMeta?.rca
  if (!candidate || typeof candidate !== 'object') return null
  return candidate
})

const contextSummary = computed(() => {
  const sku = String(props.context?.sku ?? '').trim()
  if (sku) return `Using current run scope. SKU in focus: ${sku}.`
  return 'Using current run and selected workflow scope.'
})

const fallbackSelectorAreas = computed<RootCauseSelectorAreaMeta[]>(() => {
  return (props.zones ?? []).map((zone) => ({
    areaId: String(zone.zoneId ?? ''),
    areaLabel: cleanAreaLabel(zone.zoneName, zone.zoneId),
    status: String(zone.statusLabel ?? 'unknown'),
    severity: String(zone.severity ?? 'unknown'),
    alertsCount: Number(zone.alertsCount ?? 0),
    lastUpdatedUtc: String(zone.updatedAt ?? ''),
  }))
})

const selectorAreas = computed<RootCauseSelectorAreaMeta[]>(() => {
  const fromMeta = rcaMeta.value?.selectorAreas
  if (Array.isArray(fromMeta) && fromMeta.length > 0) {
    return fromMeta.map((item) => ({
      areaId: String(item.areaId ?? ''),
      areaLabel: cleanAreaLabel(item.areaLabel, item.areaId),
      status: String(item.status ?? 'unknown'),
      severity: String(item.severity ?? 'unknown'),
      alertsCount: Number(item.alertsCount ?? 0),
      lastUpdatedUtc: String(item.lastUpdatedUtc ?? ''),
    }))
  }
  return fallbackSelectorAreas.value
})

const selectedAreaId = computed(() => {
  if (props.zone?.zoneId) return String(props.zone.zoneId)
  if (rcaMeta.value?.selectedArea?.areaId) return String(rcaMeta.value.selectedArea.areaId)
  if (selectorAreas.value.length > 0) return String(selectorAreas.value[0].areaId)
  return ''
})

const selectedArea = computed(() => {
  const matched = selectorAreas.value.find((item) => areaIdsMatch(item.areaId, selectedAreaId.value))
  if (matched) return matched
  return {
    areaId: selectedAreaId.value,
    areaLabel: cleanAreaLabel(props.zone?.zoneName || rcaMeta.value?.selectedArea?.areaLabel || 'Selected process area', selectedAreaId.value),
    status: String(props.zone?.statusLabel || rcaMeta.value?.selectedArea?.status || 'unknown'),
    severity: String(props.zone?.severity || rcaMeta.value?.selectedArea?.severity || 'unknown'),
    alertsCount: Number(props.zone?.alertsCount ?? 0),
    lastUpdatedUtc: String(props.zone?.updatedAt || rcaMeta.value?.selectedArea?.lastUpdatedUtc || props.insight?.timestampUtc || ''),
  }
})

const selectedStatus = computed(() => operatorStatus(selectedArea.value.severity))

const selectedAreaMaintenance = computed(() => {
  return (props.maintenanceItems ?? []).filter((item) => areaIdsMatch(item.zoneId, selectedAreaId.value))
})

const selectedMetaMatchesArea = computed(() => {
  const metaAreaId = rcaMeta.value?.selectedArea?.areaId
  if (!metaAreaId) return false
  return areaIdsMatch(metaAreaId, selectedAreaId.value)
})

const filteredSelectorAreas = computed(() => {
  const query = areaSearch.value.trim().toLowerCase()
  if (!query) return selectorAreas.value
  return selectorAreas.value.filter((item) => item.areaLabel.toLowerCase().includes(query))
})

const insightIsRunLevel = computed(() => {
  if (!props.insight || !selectedAreaId.value) return false
  return !areaIdsMatch(props.insight.zoneId, selectedAreaId.value)
})

const analysisBasis = computed(() => {
  const mode = String(rcaMeta.value?.sourceClassification ?? '').trim().toLowerCase()
  if (mode === 'model_based') return 'Assessment combines live model scoring with current telemetry.'
  if (mode === 'mixed') return 'Assessment combines model outputs and live operational checks.'
  if (mode === 'heuristic') return 'Assessment is based on live operational checks and heuristics.'
  return 'Assessment is limited because available telemetry is incomplete.'
})

const whatHappenedSummary = computed(() => {
  if (selectedMetaMatchesArea.value) {
    const metaSummary = String(rcaMeta.value?.operatorSummary ?? '').trim()
    if (metaSummary) return sanitizeInsightSummary(metaSummary)
  }

  const parts: string[] = []
  parts.push(`${selectedArea.value.areaLabel} ${selectedStatus.value.title.toLowerCase()}.`)

  const insightSummary = sanitizeInsightSummary(props.insight?.summary)
  if (insightSummary) {
    if (insightIsRunLevel.value) {
      parts.push('The AI summary available for this run is run-level context, not area-specific diagnosis.')
    }
    parts.push(insightSummary)
  }

  if (parts.length === 1) {
    parts.push('Use current area status, evidence, and maintenance checks to investigate likely contributors.')
  }

  return parts.join(' ')
})

const contributingSignals = computed<RootCauseSignalMeta[]>(() => {
  if (selectedMetaMatchesArea.value) {
    const fromMeta = rcaMeta.value?.contributingSignals
    if (Array.isArray(fromMeta) && fromMeta.length > 0) {
      return fromMeta.map((signal) => ({
        title: String(signal.title ?? 'Contributing signal'),
        detail: sanitizeInsightSummary(signal.detail),
        scope: signal.scope ?? 'area',
      }))
    }
  }

  const signals: RootCauseSignalMeta[] = []

  if (selectedArea.value.alertsCount > 0) {
    signals.push({
      title: 'Recent alerts in this area',
      detail: `${selectedArea.value.alertsCount} alerts were recorded recently for this process area.`,
      scope: 'area',
    })
  }

  if (selectedStatus.value.title !== 'Operating normally') {
    signals.push({
      title: 'Current area condition',
      detail: `${selectedArea.value.areaLabel} is currently flagged as ${selectedStatus.value.title.toLowerCase()}.`,
      scope: 'area',
    })
  }

  const insightSummary = sanitizeInsightSummary(props.insight?.summary)
  if (insightSummary) {
    signals.push({
      title: 'AI operating-pattern signal',
      detail: insightSummary,
      scope: insightIsRunLevel.value ? 'run' : 'area',
    })
  }

  const topMaintenance = selectedAreaMaintenance.value[0]
  if (topMaintenance) {
    signals.push({
      title: 'Maintenance attention item',
      detail: `${friendlyAssetLabel(topMaintenance.assetName || topMaintenance.assetId)} is flagged for follow-up checks in this area.`,
      scope: 'area',
    })
  }

  return signals
})

const observedEvidence = computed<RootCauseEvidenceMeta[]>(() => {
  if (selectedMetaMatchesArea.value) {
    const fromMeta = rcaMeta.value?.evidence
    if (Array.isArray(fromMeta) && fromMeta.length > 0) {
      return fromMeta.map((item) => ({
        label: cleanEvidenceLabel(item.label),
        value: sanitizeInsightSummary(item.value),
        whyItMatters: sanitizeInsightSummary(item.whyItMatters),
        scope: item.scope ?? 'area',
      }))
    }
  }

  const evidence: RootCauseEvidenceMeta[] = [
    {
      label: 'Current area condition',
      value: selectedStatus.value.title,
      whyItMatters: 'This is the fastest indicator of whether this process area is stable or under stress.',
      scope: 'area',
    },
    {
      label: 'Recent alert activity',
      value: `${selectedArea.value.alertsCount} alerts`,
      whyItMatters: 'Recurring alerts often indicate repeated local issues that should be checked first.',
      scope: 'area',
    },
  ]

  for (const item of selectedAreaMaintenance.value.slice(0, 2)) {
    evidence.push({
      label: `Maintenance check for ${friendlyAssetLabel(item.assetName || item.assetId)}`,
      value: String(item.recommendation ?? '').trim(),
      whyItMatters: 'Maintenance flags provide practical next checks linked to likely equipment contributors.',
      scope: 'area',
    })
  }

  const actual = Number(props.insight?.actual)
  const predicted = Number(props.insight?.predicted)
  const residual = Number(props.insight?.residual)
  if (Number.isFinite(actual) && Number.isFinite(predicted) && Number.isFinite(residual)) {
    evidence.push({
      label: 'Observed output gap',
      value: `${actual.toFixed(2)} observed vs ${predicted.toFixed(2)} expected (gap ${residual >= 0 ? '+' : ''}${residual.toFixed(2)})`,
      whyItMatters: 'A larger gap indicates behavior drift that can affect throughput or quality.',
      scope: insightIsRunLevel.value ? 'run' : 'area',
    })
  }

  return evidence
})

const nextChecks = computed(() => {
  if (selectedMetaMatchesArea.value) {
    const fromMeta = rcaMeta.value?.nextChecks
    if (Array.isArray(fromMeta) && fromMeta.length > 0) {
      return fromMeta.map((item) => sanitizeInsightSummary(item)).filter(Boolean)
    }
  }

  const checks = selectedAreaMaintenance.value
    .map((item) => String(item.recommendation ?? '').trim())
    .filter(Boolean)

  if (checks.length === 0) {
    checks.push('Inspect machine setup and sensor reliability in this area, then review the next production window.')
  }

  if (insightIsRunLevel.value) {
    checks.push('Treat the AI summary as run-level context and confirm local area evidence before acting.')
  }

  return checks
})

const lastUpdatedLabel = computed(() => {
  const fromSelectedArea = selectedArea.value.lastUpdatedUtc
  const fromInsight = props.insight?.timestampUtc
  return formatLocalDateTime(fromSelectedArea || fromInsight || null)
})

const availabilityReasons = computed(() => {
  const reasons = new Set<string>()
  if (selectedMetaMatchesArea.value) {
    const fromMeta = rcaMeta.value?.availability?.reasons
    if (Array.isArray(fromMeta)) {
      fromMeta.forEach((reason) => {
        const value = String(reason ?? '').trim()
        if (value) reasons.add(value)
      })
    }
  }

  if (selectorAreas.value.length === 0) reasons.add('no_process_areas')
  if (observedEvidence.value.length === 0) reasons.add('no_evidence_for_selected_area')
  if ((props.insight?.modelUsed ?? '').toUpperCase() === 'UNAVAILABLE') reasons.add('insight_unavailable_for_current_scope')
  if (!props.zone && !props.insight && !props.forecast) reasons.add('telemetry_unavailable')

  return Array.from(reasons)
})

const primaryUnavailableReason = computed(() => {
  const order = [
    'no_process_areas',
    'selected_scope_too_narrow',
    'telemetry_unavailable',
    'insight_unavailable_for_current_scope',
    'no_evidence_for_selected_area',
  ]

  for (const key of order) {
    if (availabilityReasons.value.includes(key)) return key
  }
  return ''
})

const unavailableState = computed(() => {
  if (!primaryUnavailableReason.value) return null

  if (primaryUnavailableReason.value === 'no_process_areas') {
    return {
      title: 'No process areas available for analysis',
      detail: 'The current run and selected scope did not return process-area status rows.',
      nextStep: 'Widen the scope or refresh once telemetry for this run is available.',
    }
  }
  if (primaryUnavailableReason.value === 'selected_scope_too_narrow') {
    return {
      title: 'Selected scope is too narrow',
      detail: 'The current workflow scope filtered out area-level RCA evidence.',
      nextStep: 'Include at least one more process area or machine and apply scope again.',
    }
  }
  if (primaryUnavailableReason.value === 'telemetry_unavailable') {
    return {
      title: 'Telemetry is currently unavailable',
      detail: 'No live telemetry was available to build area-level RCA evidence.',
      nextStep: 'Verify stream connectivity and refresh after telemetry resumes.',
    }
  }
  if (primaryUnavailableReason.value === 'insight_unavailable_for_current_scope') {
    return {
      title: 'AI summary unavailable for this scope',
      detail: 'This scope did not return a usable AI summary payload.',
      nextStep: 'Use area status and maintenance checks now, then broaden scope for richer context.',
    }
  }

  return {
    title: 'No evidence available for this process area',
    detail: 'Area-level signals are currently sparse for the selected process area.',
    nextStep: 'Try another process area or follow the available maintenance checks.',
  }
})

const technicalDetails = computed(() => ({
  selectedAreaId: selectedArea.value.areaId,
  insightZoneId: props.insight?.zoneId ?? '',
  runId: props.context?.runId ?? '',
  insightModelUsed: props.insight?.modelUsed ?? '',
  sourceClassification: rcaMeta.value?.sourceClassification ?? '',
  scopeApplied: Boolean(props.dashboardMeta?.workflow_scope_applied),
  scopeNotes: props.dashboardMeta?.workflow_scope_notes ?? [],
  metaTechnicalDetails: rcaMeta.value?.technicalDetails ?? {},
}))

function selectAreaById(zoneId: string) {
  const value = String(zoneId || '').trim()
  if (!value) return
  emit('selectZone', value)
}
</script>

<template>
  <div class="px-4 py-5 md:px-8 md:py-6 text-gray-900 dark:text-slate-100">
    <button
      type="button"
      class="mb-5 inline-flex items-center gap-2 text-sm text-gray-700 dark:text-slate-300 hover:text-[#9d6843] dark:hover:text-[#ecbe41]"
      @click="emit('back')"
    >
      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
      </svg>
      Back to Overview
    </button>

    <section class="tiemac-panel rounded-xl p-5 md:p-8">
      <div class="rounded-2xl border border-[#e2c9b6] dark:border-[#6f5a49] bg-gradient-to-r from-[#fff7ef] to-[#fff2e2] dark:from-[#2e2722] dark:to-[#231d18] p-5 md:p-6">
        <p class="text-[11px] uppercase tracking-[0.16em] text-[#b36a28] dark:text-[#ecbe41] font-semibold">Operator RCA</p>
        <h2 class="mt-1 text-2xl md:text-3xl font-semibold text-[#2b1f16] dark:text-[#f6e4cd] leading-tight">Root Cause Analysis</h2>
        <p class="mt-2 text-sm md:text-base text-gray-700 dark:text-slate-300">{{ contextSummary }}</p>

        <div class="mt-4 grid grid-cols-1 md:grid-cols-[1.7fr_1fr] gap-4">
          <div class="rounded-xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/80 dark:bg-[#1f1a17] p-4">
            <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Selected process area</div>
            <div class="mt-1 text-xl md:text-2xl font-semibold text-[#412d1f] dark:text-[#f4ddc2]">{{ selectedArea.areaLabel }}</div>
            <div class="mt-3 text-sm md:text-base text-gray-800 dark:text-slate-200 leading-relaxed">{{ whatHappenedSummary }}</div>
          </div>

          <div class="rounded-xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/80 dark:bg-[#1f1a17] p-4 space-y-3">
            <div>
              <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Current status</div>
              <div class="mt-1 inline-flex items-center px-3 py-1.5 rounded-full text-sm font-semibold" :class="selectedStatus.badgeClass">
                {{ selectedStatus.title }}
              </div>
            </div>
            <div>
              <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Last updated</div>
              <div class="mt-1 text-sm font-medium text-gray-900 dark:text-slate-100">{{ lastUpdatedLabel }}</div>
            </div>
            <div>
              <div class="text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">Assessment basis</div>
              <div class="mt-1 text-sm text-gray-700 dark:text-slate-300">{{ analysisBasis }}</div>
            </div>
          </div>
        </div>

        <p v-if="insightIsRunLevel" class="mt-4 text-xs md:text-sm rounded-lg border border-amber-300/80 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/20 px-3 py-2 text-amber-900 dark:text-amber-200">
          AI summary note: available AI insight is run-level context and not a process-area-specific diagnosis.
        </p>
      </div>

      <div class="mt-6 grid grid-cols-1 xl:grid-cols-[340px_minmax(0,1fr)] gap-6 md:gap-8">
        <aside class="rounded-xl border border-[#d7c0ac] dark:border-[#6f5a49] bg-[#fffaf5] dark:bg-[#2a2420] p-4 md:p-5 h-fit">
          <h3 class="text-sm font-semibold text-[#7a4b2a] dark:text-[#ecbe41]">Process areas</h3>
          <p class="mt-1 text-xs text-gray-600 dark:text-slate-400">Select a process area to update RCA details.</p>

          <div v-if="selectorAreas.length === 0" class="mt-4 rounded-lg border border-dashed border-amber-300 dark:border-amber-700 p-3 text-sm text-gray-700 dark:text-slate-300">
            <p class="font-medium">No process areas available.</p>
            <p class="mt-1 text-xs">Widen scope or refresh once telemetry is available.</p>
          </div>

          <template v-else>
            <label for="rca-area-search" class="mt-4 block text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400">Find process area</label>
            <input
              id="rca-area-search"
              v-model="areaSearch"
              type="text"
              placeholder="Search by process area name"
              class="mt-1 w-full rounded-lg border border-[#d7c0ac] dark:border-[#6f5a49] bg-white dark:bg-[#191614] px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#ff720d]/40"
            />

            <div class="mt-3 max-h-[420px] overflow-y-auto space-y-2 pr-1">
              <button
                v-for="area in filteredSelectorAreas"
                :key="area.areaId"
                type="button"
                class="w-full min-h-[52px] rounded-xl border px-3 py-2.5 text-left text-sm font-semibold transition"
                :class="areaIdsMatch(area.areaId, selectedAreaId)
                  ? 'border-[#c66d28] bg-[#ffeddc] text-[#5d3518] shadow-sm dark:border-[#ecbe41] dark:bg-[#3a2f24] dark:text-[#f3deb4]'
                  : 'border-[#d8c3b1] bg-white text-[#4b3728] hover:bg-[#fff2e6] dark:border-[#6f5a49] dark:bg-[#1e1916] dark:text-slate-200 dark:hover:bg-[#312821]'"
                @click="selectAreaById(area.areaId)"
              >
                {{ area.areaLabel }}
              </button>
            </div>

            <p v-if="filteredSelectorAreas.length === 0" class="mt-2 text-xs text-gray-600 dark:text-slate-400">
              No process areas matched your search.
            </p>
          </template>
        </aside>

        <main class="space-y-6 md:space-y-7">
          <section class="rounded-xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-5 md:p-6">
            <h3 class="text-lg md:text-xl font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Most likely contributing signals</h3>
            <div v-if="contributingSignals.length === 0" class="mt-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-3 text-sm text-gray-700 dark:text-slate-300">
              No strong contributing signals are available yet for this process area.
            </div>
            <ul v-else class="mt-3 space-y-3">
              <li v-for="signal in contributingSignals" :key="`${signal.title}-${signal.detail}`" class="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-3">
                <div class="text-sm font-semibold text-gray-900 dark:text-slate-100">{{ signal.title }}</div>
                <div class="mt-1 text-sm text-gray-700 dark:text-slate-300">{{ signal.detail }}</div>
                <div class="mt-1 text-[11px] uppercase tracking-wide text-gray-500 dark:text-slate-400">{{ signal.scope === 'run' ? 'Run-level signal' : 'Area-level signal' }}</div>
              </li>
            </ul>
          </section>

          <section class="rounded-xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-5 md:p-6">
            <h3 class="text-lg md:text-xl font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Evidence we observed</h3>
            <div v-if="observedEvidence.length === 0" class="mt-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-3 text-sm text-gray-700 dark:text-slate-300">
              No direct evidence is available for the selected process area.
            </div>
            <div v-else class="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
              <article v-for="item in observedEvidence" :key="`${item.label}-${item.value}`" class="rounded-lg border border-slate-200 dark:border-slate-700 bg-[#faf8f5] dark:bg-[#211c19] p-3.5">
                <h4 class="text-sm font-semibold text-gray-900 dark:text-slate-100">{{ item.label }}</h4>
                <p class="mt-1 text-sm text-gray-800 dark:text-slate-200">{{ item.value }}</p>
                <p class="mt-2 text-xs text-gray-600 dark:text-slate-400">Why this matters: {{ item.whyItMatters }}</p>
              </article>
            </div>
          </section>

          <section class="rounded-xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-5 md:p-6">
            <h3 class="text-lg md:text-xl font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">What to check next</h3>
            <ol class="mt-3 space-y-2 text-sm md:text-base text-gray-800 dark:text-slate-200 list-decimal pl-5">
              <li v-for="step in nextChecks" :key="step">{{ step }}</li>
            </ol>
          </section>

          <section v-if="unavailableState" class="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/20 p-5 md:p-6">
            <h3 class="text-lg font-semibold text-amber-900 dark:text-amber-200">{{ unavailableState.title }}</h3>
            <p class="mt-2 text-sm text-amber-900/90 dark:text-amber-100">{{ unavailableState.detail }}</p>
            <p class="mt-2 text-sm font-medium text-amber-900 dark:text-amber-100">Next step: {{ unavailableState.nextStep }}</p>
          </section>

          <details class="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-4 md:p-5">
            <summary class="cursor-pointer text-sm font-semibold text-gray-800 dark:text-slate-200">Technical details</summary>
            <div class="mt-3 text-xs md:text-sm text-gray-700 dark:text-slate-300 space-y-2">
              <p>Selected area ID: {{ technicalDetails.selectedAreaId || 'n/a' }}</p>
              <p>Insight zone ID: {{ technicalDetails.insightZoneId || 'n/a' }}</p>
              <p>Run ID: {{ technicalDetails.runId || 'n/a' }}</p>
              <p>Insight model source: {{ technicalDetails.insightModelUsed || 'n/a' }}</p>
              <p>Source classification: {{ technicalDetails.sourceClassification || 'n/a' }}</p>
              <p>Workflow scope applied: {{ technicalDetails.scopeApplied ? 'yes' : 'no' }}</p>
              <p v-if="Array.isArray(technicalDetails.scopeNotes) && technicalDetails.scopeNotes.length > 0">Scope notes: {{ technicalDetails.scopeNotes.join(' | ') }}</p>
            </div>
          </details>
        </main>
      </div>
    </section>
  </div>
</template>
