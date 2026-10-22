<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useModelingContext } from './composables/useModelingContext'
import { useDashboardData } from './composables/useDashboardData'
import { insightResponseToViewModel } from './utils/insightMapper'
import { fetchPlantHierarchyV2, fetchReviewRequests, fetchVcppsList } from './api/dashboard'
import ContextSelector from './views/ContextSelector.vue'
import KPICards from './components/KPICards.vue'
import ZoneStatus from './components/ZoneStatus.vue'
import AIInsight from './components/AIInsight.vue'
import TrendAnalysis from './components/TrendAnalysis.vue'
import MaintenancePanel from './components/MaintenancePanel.vue'
import HealthMonitoring from './components/HealthMonitoring.vue'
import BehaviorProfiles from './components/BehaviorProfiles.vue'
import PlantHierarchy from './components/PlantHierarchy.vue'
import TopNav from './components/TopNav.vue'
import BrandMark from './components/BrandMark.vue'
import GenAIAssistant from './components/GenAIAssistant.vue'
import ReviewQueue from './components/ReviewQueue.vue'
import RootCauseAnalysis from './components/RootCauseAnalysis.vue'
import OptimizationStudio from './components/OptimizationStudio.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import TenantLogo from './components/TenantLogo.vue'
import FiveSourceWorkbench from './modules/five-source-workbench/FiveSourceWorkbench.vue'
import { WorkbenchApi, type WorkbenchApiLike } from './modules/five-source-workbench/services/api'
import { DemoWorkbenchApi } from './modules/five-source-workbench/development/DemoWorkbenchApi'
import { ENABLE_DEV_FALLBACK_DATA } from './config/runtimeFlags'
import type {
  ContextSpine,
  ActorContext,
  SourceAvailability,
  SourceCode,
  SourcePolicyProfile,
  SourceTestResponse,
  WorkbenchMode,
  WorkbenchPlanResult,
  WorkbenchResult,
  WorkbenchStatus,
} from './modules/five-source-workbench/types'
import type { ModelingContextContract } from './types'
import { displayPlantLabel } from './utils/displayLabels'
import { isOperationalLiveSource } from './utils/sourceState'
import { classifyOverviewRunState, documentProcessAreaCards, isComputeFailureStatus, plantScale, totalMachineCount } from './utils/overviewRunState'
import type { PlantHierarchyV2ProcessArea } from './types'

class AdaptiveWorkbenchApi implements WorkbenchApiLike {
  private live = new WorkbenchApi({ baseUrl: '/intelligence/rag/workbench' })
  private demo = new DemoWorkbenchApi()

  async status(): Promise<WorkbenchStatus> {
    if (ENABLE_DEV_FALLBACK_DATA) return this.demo.status()
    try { return await this.live.status() } catch { return this.demo.status() }
  }
  async health(context: ContextSpine): Promise<SourceAvailability[]> {
    if (ENABLE_DEV_FALLBACK_DATA) return this.demo.health(context)
    try { return await this.live.health(context) } catch { return this.demo.health(context) }
  }
  async plan(question: string, context: ContextSpine, actor?: ActorContext, requestedMode?: WorkbenchMode): Promise<WorkbenchPlanResult> {
    if (ENABLE_DEV_FALLBACK_DATA) return this.demo.plan(question, context, actor, requestedMode)
    try { return await this.live.plan(question, context, actor, requestedMode) } catch { return this.demo.plan(question, context, actor, requestedMode) }
  }
  async execute(question: string, context: ContextSpine, actor?: ActorContext, requestedMode?: WorkbenchMode): Promise<WorkbenchResult> {
    if (ENABLE_DEV_FALLBACK_DATA) return this.demo.execute(question, context, actor, requestedMode)
    try { return await this.live.execute(question, context, actor, requestedMode) } catch { return this.demo.execute(question, context, actor, requestedMode) }
  }
  async replay(correlationId: string): Promise<WorkbenchResult> {
    if (ENABLE_DEV_FALLBACK_DATA) return this.demo.replay(correlationId)
    try { return await this.live.replay(correlationId) } catch { return this.demo.replay(correlationId) }
  }
  async testSource(source: SourceCode, context: ContextSpine, capability?: string, actor?: ActorContext, parameters?: Record<string, unknown>): Promise<SourceTestResponse> {
    if (ENABLE_DEV_FALLBACK_DATA) return this.demo.testSource(source, context, capability)
    try { return await this.live.testSource(source, context, capability, actor, parameters) } catch { return this.demo.testSource(source, context, capability) }
  }
  async listPolicies(): Promise<SourcePolicyProfile[]> {
    if (ENABLE_DEV_FALLBACK_DATA) return this.demo.listPolicies()
    try { return await this.live.listPolicies() } catch { return this.demo.listPolicies() }
  }
  async updatePolicy(profile: SourcePolicyProfile, actor: ActorContext): Promise<SourcePolicyProfile> {
    if (ENABLE_DEV_FALLBACK_DATA) return this.demo.updatePolicy(profile)
    try { return await this.live.updatePolicy(profile, actor) } catch { return this.demo.updatePolicy(profile) }
  }
}

const workbenchApi = new AdaptiveWorkbenchApi()

const activePage = ref('Overview')
const theme = ref<'light' | 'dark'>('dark')
const isConfigOpen = ref(false)
const contentViewport = ref<HTMLElement | null>(null)
const mountedPages = ref<string[]>(['Overview'])
const hasHealthData = ref(false)
const hasBehaviorData = ref(false)
const selectedRootCauseZoneId = ref<string | null>(null)
const { context, setContext } = useModelingContext()
const { data: dashboardData, loading: isLoading, error: dashboardError, refresh } = useDashboardData(context)

const workbenchContext = computed<ContextSpine>(() => ({
  tenant_id: context.value?.tenantId || '69e20223788830b899623db8',
  vcpps_id: context.value?.vcppsId || 'vcpps-01',
  plant_id: context.value?.vcppsId,
  module_id: context.value?.streamId,
  time_window: {
    start: context.value?.timeRangeStartUtc,
    end: context.value?.timeRangeEndUtc,
  },
}))

const workbenchActor = computed<ActorContext>(() => ({
  user_id: context.value?.userId || 'platform-operator',
  display_name: context.value?.userDisplayName || 'Authorized Operator',
  roles: ['operator'],
}))

const workbenchConfig = {
  defaultQuestion: 'Why is the selected motor showing abnormal current, and are customer commitments at risk?',
  allowAdminPolicyMutation: true,
}

const DESCRIPTIVE_MODELS = ['anomaly_detection', 'predictive_maintenance', 'forecasting'] as const
const AGENTIC_GOALS = [
  'sop_retrieval',
  'maintenance_guidance',
  'incident_recall',
  'constraint_lookup',
  'explain_system_behavior',
  'recommend_actions',
  'draft_control_logic',
  'validate_constraints',
] as const

const selectedDescriptiveModels = computed(() => {
  const ctx = context.value
  if (!ctx) return [] as string[]
  if (ctx.selectedDescriptiveModels?.length) {
    return Array.from(new Set(ctx.selectedDescriptiveModels.filter((model) => DESCRIPTIVE_MODELS.includes(model as typeof DESCRIPTIVE_MODELS[number]))))
  }
  const fromGoals = (ctx.modelingGoals ?? []).filter((goal) => DESCRIPTIVE_MODELS.includes(goal as typeof DESCRIPTIVE_MODELS[number]))
  if (fromGoals.length) {
    return Array.from(new Set(fromGoals))
  }
  if (ctx.modelingTypeId === 'descriptive_ai_ml') {
    return [...DESCRIPTIVE_MODELS]
  }
  return [] as string[]
})

const showAnomalyOutputs = computed(() => selectedDescriptiveModels.value.includes('anomaly_detection'))
const showMaintenanceOutputs = computed(() => selectedDescriptiveModels.value.includes('predictive_maintenance'))
const showForecastOutputs = computed(() => selectedDescriptiveModels.value.includes('forecasting'))
const showHealthOutputs = computed(() => showMaintenanceOutputs.value)
const showBehaviorOutputs = computed(() => showAnomalyOutputs.value)
const showGenAITab = computed(() => {
  const ctx = context.value
  if (!ctx) return false
  if (typeof ctx.agenticEnabled === 'boolean') return ctx.agenticEnabled
  if (ctx.modelingTypeId === 'agentic_orchestration' || ctx.modelingTypeId === 'governed_knowledge') return true
  return (ctx.modelingGoals ?? []).some((goal) => AGENTIC_GOALS.includes(goal as typeof AGENTIC_GOALS[number]))
})
const showRootCauseTab = computed(() => showAnomalyOutputs.value)
const showReviewQueueTab = computed(() => showGenAITab.value)
const pendingReviewCount = ref(0)
const reviewQueuePollHandle = ref<number | null>(null)
const headerPlantOptionName = ref('')
const headerPlantLookupToken = ref(0)

function applyTheme(nextTheme: 'light' | 'dark') {
  const darkEnabled = nextTheme === 'dark'
  const root = document.documentElement
  const body = document.body
  const app = document.getElementById('app')
  root.classList.toggle('dark', darkEnabled)
  body.classList.toggle('dark', darkEnabled)
  if (app) app.classList.toggle('dark', darkEnabled)
  window.localStorage.setItem('taaib_theme', nextTheme)
}

async function resolveHeaderPlantOptionName(tenantId?: string, vcppsId?: string) {
  if (!vcppsId) {
    headerPlantOptionName.value = ''
    return
  }

  const requestToken = ++headerPlantLookupToken.value
  try {
    const response = await fetchVcppsList(tenantId)
    if (requestToken !== headerPlantLookupToken.value) return
    const match = response.items.find((item) => item.id === vcppsId)
    headerPlantOptionName.value = (match?.name ?? '').trim()
  } catch {
    if (requestToken !== headerPlantLookupToken.value) return
    headerPlantOptionName.value = ''
  }
}

const tenantLogoUrl = ref<string | null>(null)
const tenantName = ref<string | null>(null)

async function loadSessionProfile() {
  try {
    const response = await fetch('/intelligence/api/session', {
      credentials: 'include',
    })

    if (!response.ok) return

    const data = await response.json()
    tenantLogoUrl.value = data.logoDataUrl || null
    tenantName.value = data.tenantName || null
  } catch (_err) {
    tenantLogoUrl.value = null
    tenantName.value = null
  }
}

onMounted(() => {
  loadSessionProfile()
})

onMounted(async () => {
  const storedTheme = window.localStorage.getItem('taaib_theme')
  if (storedTheme === 'light' || storedTheme === 'dark') {
    theme.value = storedTheme
  }
  applyTheme(theme.value)
  void resolveHeaderPlantOptionName(context.value?.tenantId, context.value?.vcppsId)
})

function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark'
}

watch(theme, (nextTheme) => applyTheme(nextTheme))

function humanizeUnavailableReason(rawReason?: string | null): string | null {
  const raw = String(rawReason ?? '').trim()
  if (!raw) return null
  const normalized = raw.toLowerCase()

  if (normalized.includes('restarted before this run finished')) {
    return 'The server restarted before this run finished. Your saved setup is still here.'
  }
  if (normalized.includes('no_rows_after_scope_validation') || normalized.includes('empty_query_result')) {
    return 'No telemetry rows matched the selected tenant, plant, SKU scope, and time window. Try widening the time window or loosening the SKU filter.'
  }
  if (normalized.includes('no_telemetry_rows_in_window')) {
    return 'No live telemetry rows were found in the selected time window. Try a wider historical window.'
  }
  if (normalized.includes('spark_materialization_failed')) {
    return 'The scoped data pipeline could not build results for this run. Please verify that the selected scope has live telemetry.'
  }
  if (normalized.includes('context_missing_fields')) {
    return 'This run is missing required context such as tenant, plant, stream, or time window.'
  }
  if (normalized === 'queued' || normalized === 'running') {
    return 'Run compute is still in progress. Results will appear on this page when the job finishes.'
  }
  if (normalized.includes('invalid_time_window')) {
    return 'The selected time window is invalid. Please choose a start time that is earlier than the end time.'
  }

  return raw
}

const kpis = computed(() => dashboardData.value?.kpis ?? [])
const zones = computed(() => dashboardData.value?.zoneStatus ?? [])
const forecast = computed(() => dashboardData.value?.forecast ?? null)
const maintenance = computed(() => dashboardData.value?.maintenance ?? [])
const runComputeFallback = computed(() => Boolean(dashboardData.value?.meta?.run_compute_fallback))
const hasLiveZoneTelemetry = computed(() => zones.value.some((zone) => isOperationalLiveSource(zone.source)))
const hasOnlyFallbackZones = computed(() => zones.value.length > 0 && zones.value.every((zone) => zone.source === 'fallback'))
const insightAvailable = computed(() => {
  const raw = dashboardData.value?.insight
  if (!raw) return false
  if (String(raw.modelUsed ?? '').toUpperCase() === 'UNAVAILABLE') return false
  if (!runComputeFallback.value) return true
  return raw.modelUsed === 'LIVE_HEURISTIC' || raw.modelUsed === 'LIVE_INFLUX_IF'
})
const insightUnavailableMessage = computed(() => {
  if (insightAvailable.value) return null
  if (computeInProgress.value) return runStageSentence.value
  if (isLoading.value) return null
  const backendReason = String(dashboardData.value?.meta?.insight_unavailable_reason ?? '').trim()
  const humanReason = humanizeUnavailableReason(backendReason)
  if (humanReason) return humanReason
  if (hasOnlyFallbackZones.value || !hasLiveZoneTelemetry.value) {
    return 'AI insight is unavailable until live telemetry is connected.'
  }
  if (runComputeFallback.value) {
    return 'AI insight is still being generated for this run. Refresh shortly.'
  }
  return null
})
const insightViewModel = computed(() => {
  const raw = dashboardData.value?.insight
  if (!raw || !insightAvailable.value) return null
  return insightResponseToViewModel(raw)
})
const forecastForDisplay = computed(() => {
  if (!forecast.value) return null
  return runComputeFallback.value ? null : forecast.value
})
const forecastUnavailableMessage = computed(() => {
  if (!showForecastOutputs.value) return null
  if (forecastForDisplay.value?.points?.length) return null
  if (computeInProgress.value) return runStageSentence.value
  if (isLoading.value) return null
  const backendReason = String(dashboardData.value?.meta?.forecast_unavailable_reason ?? '').trim()
  const humanReason = humanizeUnavailableReason(backendReason)
  if (humanReason) return humanReason
  if (hasOnlyFallbackZones.value || !hasLiveZoneTelemetry.value) {
    return 'Trend outlook is unavailable until live telemetry is connected.'
  }
  return 'Trend outlook is still being generated for this run. Refresh shortly.'
})
const maintenanceForDisplay = computed(() => (runComputeFallback.value ? [] : maintenance.value))
const maintenanceUnavailableMessage = computed(() => {
  if (!showMaintenanceOutputs.value) return null
  if (maintenanceForDisplay.value.length > 0) return null
  if (computeInProgress.value) return runStageSentence.value
  if (isLoading.value) return null
  const backendReason = String(dashboardData.value?.meta?.maintenance_unavailable_reason ?? '').trim()
  const humanReason = humanizeUnavailableReason(backendReason)
  if (humanReason) return humanReason
  if (runComputeFallback.value && (hasOnlyFallbackZones.value || !hasLiveZoneTelemetry.value)) {
    return 'Predictive maintenance is unavailable until live telemetry is connected.'
  }
  if (runComputeFallback.value) {
    return 'Predictive maintenance results are still being generated for this run.'
  }
  return null
})
const computeInProgress = computed(() => Boolean(dashboardData.value?.meta?.run_compute_in_progress))
const runStageSentence = computed(() => {
  if (!computeInProgress.value) return ''
  const stage = String(dashboardData.value?.meta?.run_compute_stage ?? 'queued').trim().toLowerCase()
  if (stage === 'reading') return 'Reading the selected window.'
  if (stage === 'scoring') return 'Scoring the selected window.'
  return 'Queued. This run has not started reading yet.'
})
const showHealthSection = computed(() => showHealthOutputs.value && !computeInProgress.value && Boolean(context.value?.runId))
const showBehaviorSection = computed(() => showBehaviorOutputs.value && !computeInProgress.value && Boolean(context.value?.runId))
const showMaintenanceSection = computed(() => showMaintenanceOutputs.value && (isLoading.value || computeInProgress.value || maintenanceForDisplay.value.length > 0))
const hierarchyAreas = ref<PlantHierarchyV2ProcessArea[]>([])
const hierarchyLoading = ref(false)
let hierarchyRequestToken = 0

async function loadOverviewHierarchy() {
  const ctx = context.value
  if (!ctx?.tenantId || !ctx?.vcppsId) {
    hierarchyAreas.value = []
    hierarchyLoading.value = false
    return
  }
  const requestToken = ++hierarchyRequestToken
  hierarchyLoading.value = true
  try {
    const requestedSku = ctx.skuMode === 'all' ? undefined : (ctx.sku || ctx.skuValues?.[0])
    const response = await fetchPlantHierarchyV2({
      tenant: ctx.tenantId,
      vcpps: ctx.vcppsId,
      sku: requestedSku,
      horizon: ctx.horizon,
      timeRangeStartUtc: ctx.timeRangeStartUtc,
      timeRangeEndUtc: ctx.timeRangeEndUtc,
      runId: ctx.runId,
    })
    if (requestToken !== hierarchyRequestToken) return
    hierarchyAreas.value = response.process_areas ?? []
  } catch {
    if (requestToken !== hierarchyRequestToken) return
    hierarchyAreas.value = []
  } finally {
    if (requestToken === hierarchyRequestToken) hierarchyLoading.value = false
  }
}

watch(
  () => [
    context.value?.tenantId,
    context.value?.vcppsId,
    context.value?.sku,
    context.value?.skuMode,
    context.value?.skuValues?.join(','),
    context.value?.horizon,
    context.value?.timeRangeStartUtc,
    context.value?.timeRangeEndUtc,
  ],
  () => {
    hierarchyAreas.value = []
    void loadOverviewHierarchy()
  },
  { immediate: true },
)

const liveZones = computed(() => zones.value.filter((zone) => isOperationalLiveSource(zone.source)))
const computeFailed = computed(() => (
  Boolean(dashboardData.value?.meta?.run_compute_terminal)
  || isComputeFailureStatus(
    dashboardData.value?.meta?.run_compute_status,
    dashboardData.value?.meta?.served_from_previous_successful_run,
  )
))
const zoneRunState = computed(() => classifyOverviewRunState({
  hierarchyLoading: hierarchyLoading.value,
  hierarchyAreaCount: hierarchyAreas.value.length,
  dashboardLoading: isLoading.value,
  dashboardError: Boolean(dashboardError.value),
  computeInProgress: computeInProgress.value,
  computeFailed: computeFailed.value,
  liveZoneCount: liveZones.value.length,
  hasModelOutput: Boolean(dashboardData.value?.meta?.run_compute_partial) && kpis.value.length > 0,
}))
const hierarchyMachineAreas = computed(() => hierarchyAreas.value.map((area) => ({
  machine_count: area.machine_count,
  machine_ids: area.machines.map((machine) => machine.id),
})))
const smallPlant = computed(() => plantScale(totalMachineCount(hierarchyMachineAreas.value)) === 'small')
const largePlant = computed(() => plantScale(totalMachineCount(hierarchyMachineAreas.value)) === 'large')
const documentZones = computed(() => documentProcessAreaCards(
  hierarchyAreas.value.map((area) => ({
    id: area.id,
    label: area.label,
    machine_count: area.machine_count,
    machine_ids: area.machines.map((machine) => machine.id),
  })),
  context.value?.workflowScope?.selectedProcessAreaIds ?? [],
  context.value?.workflowScope?.selectedMachineIds ?? [],
  smallPlant.value,
))
const waitingForZoneStatus = computed(() => (
  zoneRunState.value === 'computing'
  || zoneRunState.value === 'partial'
  || zoneRunState.value === 'loading-telemetry'
  || zoneRunState.value === 'loading-hierarchy'
))
const overviewZones = computed(() => {
  if (liveZones.value.length > 0) return liveZones.value
  if (!waitingForZoneStatus.value) return []
  if (smallPlant.value || largePlant.value) return documentZones.value
  return []
})
const zonePanelState = computed(() => (smallPlant.value && waitingForZoneStatus.value ? null : zoneRunState.value))
const kpiUnavailableMessage = computed(() => {
  if (dashboardError.value || kpis.value.length > 0) return null
  if (computeInProgress.value) return runStageSentence.value
  if (isLoading.value) return null
  if (computeFailed.value) {
    return humanizeUnavailableReason(String(dashboardData.value?.meta?.run_compute_status ?? ''))
      || 'This run failed before KPI results were available. Your saved setup is still here.'
  }
  const scopedReason = String(dashboardData.value?.meta?.kpi_unavailable_reason ?? '').trim()
  return humanizeUnavailableReason(scopedReason) || 'No KPI data is available for this run yet.'
})
const runScopeFailureNotice = computed(() => {
  const meta = dashboardData.value?.meta
  if (meta?.run_compute_in_progress) return null
  if (!meta?.served_from_previous_successful_run) return null
  const rawReason = String(meta.run_compute_status ?? meta.kpi_unavailable_reason ?? '').trim()
  const reason = rawReason.length > 240 ? `${rawReason.slice(0, 240)}…` : rawReason
  const servedRunId = String(meta.served_from_run_id ?? '').trim()
  const servedRunLabel = servedRunId ? ` (${servedRunId})` : ''
  if (reason) {
    return `Current run failed (${reason}). Showing latest successful scoped run${servedRunLabel}.`
  }
  return `Showing latest successful scoped run${servedRunLabel} while current run is still unavailable.`
})
const savedRunFailureNotice = computed(() => {
  if (computeInProgress.value || !computeFailed.value || runScopeFailureNotice.value) return null
  return humanizeUnavailableReason(String(dashboardData.value?.meta?.run_compute_status ?? ''))
    || 'This run failed. Your saved setup is still here.'
})
const signalGapNotice = computed(() => {
  if (computeInProgress.value) return ''
  const gap = dashboardData.value?.meta?.telemetry_signal_gaps as
    | {
        signalsWithZeroRows?: number
        documentSignalCount?: number
        sensorCount?: number
        actuatorCount?: number
        detail?: string
      }
    | undefined
  if (!gap || typeof gap !== 'object') return ''
  const missing = Number(gap.signalsWithZeroRows ?? NaN)
  const total = Number(gap.documentSignalCount ?? NaN)
  if (!Number.isFinite(total) || total <= 0) {
    const detail = String(gap.detail || '').trim()
    return detail || 'Document signal check found no process-area signals on this plant.'
  }
  if (!Number.isFinite(missing) || missing < 0) return ''
  const sensors = Number(gap.sensorCount ?? 0)
  const actuators = Number(gap.actuatorCount ?? 0)
  const split = sensors + actuators > 0 ? ` (${sensors} sensors, ${actuators} actuators)` : ''
  return `${missing} of ${total} document signals${split} have no rows in this window.`
})
const signalGapMissing = computed(() => {
  const gap = dashboardData.value?.meta?.telemetry_signal_gaps as { signalsWithZeroRows?: number } | undefined
  return Number(gap?.signalsWithZeroRows ?? 0) > 0
})
const telemetryContractNotice = computed(() => {
  if (computeInProgress.value) return ''
  const contract = dashboardData.value?.meta?.telemetry_contract as
    | { backend?: string; influxEventTables?: string }
    | undefined
  if (!contract || contract.backend !== 'timescale') return ''
  if (contract.influxEventTables === 'skipped') {
    return 'This run read Timescale for the document signals in the selected window. Influx event tables were not used.'
  }
  return 'This run read Timescale for the document signals in the selected window.'
})
const machineScopeNotice = computed(() => {
  if (computeInProgress.value) return ''
  const count = Number(dashboardData.value?.meta?.telemetry_machine_scope_count ?? 0)
  if (!Number.isFinite(count) || count <= 0) return ''
  return `This run read ${count} selected machines.`
})
const headerBadge = computed(() => {
  if (!smallPlant.value && computeInProgress.value) return 'Computing'
  if (isLoading.value) return 'Refreshing'
  if (computeFailed.value) return 'Failed'
  return 'Current'
})
const zoneUnavailableMessage = computed(() => {
  if (zoneRunState.value === 'failure') {
    return 'This run failed before process area status was available. Your saved setup is still here.'
  }
  if (zoneRunState.value === 'no-data') {
    return 'No process area status is available for this run yet.'
  }
  return null
})
const rootCauseZones = computed(() => zones.value)
const zonesRenderKey = computed(() => {
  const first = overviewZones.value[0]
  return `${zonePanelState.value ?? 'familiar'}|${overviewZones.value.length}|${first?.zoneId ?? 'none'}|${first?.zoneName ?? 'none'}|${first?.source ?? 'none'}`
})
watch(
  [
    () => context.value?.tenantId,
    () => context.value?.vcppsId,
  ],
  ([tenantId, vcppsId]) => {
    void resolveHeaderPlantOptionName(tenantId, vcppsId)
  },
  { immediate: true }
)

onUnmounted(() => {
  if (reviewQueuePollHandle.value !== null) {
    window.clearInterval(reviewQueuePollHandle.value)
    reviewQueuePollHandle.value = null
  }
})

const headerPlantLabel = computed(() => {
  const optionName = headerPlantOptionName.value.trim()
  if (optionName) return optionName
  return displayPlantLabel(context.value?.vcppsId)
})

const rootCauseZone = computed(() => {
  const selected = selectedRootCauseZoneId.value
  if (selected) {
    const bySelected = rootCauseZones.value.find((zone) => zone.zoneId === selected)
    if (bySelected) return bySelected
  }
  const insightZoneId = dashboardData.value?.insight?.zoneId
  const byInsight = rootCauseZones.value.find((zone) => zone.zoneId === insightZoneId) ?? zones.value.find((zone) => zone.zoneId === insightZoneId)
  if (byInsight) return byInsight
  return [...rootCauseZones.value].sort((a, b) => {
    const weight = { critical: 4, high: 3, medium: 2, low: 1 }
    return (weight[b.severity as keyof typeof weight] ?? 0) - (weight[a.severity as keyof typeof weight] ?? 0)
  })[0] ?? null
})
function setActivePage(page: string) {
  if (page === 'GenAI Assistant' && !showGenAITab.value) {
    activePage.value = 'Overview'
    return
  }
  if (page === 'Review Queue' && !showReviewQueueTab.value) {
    activePage.value = 'Overview'
    return
  }
  if (page === 'Root Cause Analysis' && !showRootCauseTab.value) {
    activePage.value = 'Overview'
    return
  }
  activePage.value = page
}

function onSetContext(ctx: ModelingContextContract) {
  setContext(ctx)
  isConfigOpen.value = false
  setActivePage('Overview')
}

function launchDemoWorkbench() {
  const demoCtx: ModelingContextContract = {
    tenantId: 'tenant-demo',
    vcppsId: 'vcpps-grain-atlanta',
    streamId: 'stream-01',
    horizon: 'shift',
    sku: 'SKU-01',
    skuMode: 'single',
    skuValues: ['SKU-01'],
    modelingTypeId: 'agentic_orchestration',
    selectedDescriptiveModels: ['anomaly_detection', 'predictive_maintenance', 'forecasting'],
    agenticEnabled: true,
    timeRangeStartUtc: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
    timeRangeEndUtc: new Date().toISOString(),
    runId: 'demo-run-' + Date.now(),
    userId: 'demo-operator',
    userDisplayName: 'Georgia Tech Demo Operator',
  }
  setContext(demoCtx)
  isConfigOpen.value = false
  setActivePage('Five-Source Workbench')
}

function openConfiguration() {
  isConfigOpen.value = !isConfigOpen.value
}

function closeConfiguration() {
  isConfigOpen.value = false
}

function openRootCause(zoneId?: string | null) {
  if (!showRootCauseTab.value) {
    return
  }
  selectedRootCauseZoneId.value = zoneId ?? rootCauseZone.value?.zoneId ?? null
  setActivePage('Root Cause Analysis')
}

function selectRootCauseZone(zoneId: string | null) {
  selectedRootCauseZoneId.value = zoneId
}

function onHealthAvailabilityChange(available: boolean) {
  hasHealthData.value = available
}

function onBehaviorAvailabilityChange(available: boolean) {
  hasBehaviorData.value = available
}

function ensurePageMounted(page: string) {
  if (!mountedPages.value.includes(page)) {
    mountedPages.value = [...mountedPages.value, page]
  }
}

async function scrollToTop() {
  await nextTick()
  window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  document.documentElement.scrollTop = 0
  document.body.scrollTop = 0
  if (contentViewport.value) {
    contentViewport.value.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }
}

watch(activePage, async (page) => {
  ensurePageMounted(page)
  await scrollToTop()
})

watch(
  () => context.value?.runId,
  async (runId) => {
    if (!runId) return
    ensurePageMounted('Overview')
    selectedRootCauseZoneId.value = null
    hasHealthData.value = false
    hasBehaviorData.value = false
    await scrollToTop()
  }
)

watch([showGenAITab, showRootCauseTab], ([genAiVisible, rootCauseVisible]) => {
  if (!genAiVisible && activePage.value === 'GenAI Assistant') {
    activePage.value = 'Overview'
  }
  if (!genAiVisible && activePage.value === 'Review Queue') {
    activePage.value = 'Overview'
  }
  if (!rootCauseVisible && activePage.value === 'Root Cause Analysis') {
    activePage.value = 'Overview'
  }
})

async function refreshPendingReviewCount() {
  if (!context.value?.tenantId || !context.value?.vcppsId || !showReviewQueueTab.value) {
    pendingReviewCount.value = 0
    return
  }
  try {
    const response = await fetchReviewRequests({
      tenantId: context.value.tenantId,
      plantId: context.value.vcppsId,
      status: 'pending_review',
      limit: 500,
    })
    pendingReviewCount.value = response.count
  } catch {
    pendingReviewCount.value = 0
  }
}

watch(
  () => [context.value?.tenantId, context.value?.vcppsId, showReviewQueueTab.value],
  () => {
    void refreshPendingReviewCount()
    if (reviewQueuePollHandle.value !== null) {
      window.clearInterval(reviewQueuePollHandle.value)
      reviewQueuePollHandle.value = null
    }
    if (showReviewQueueTab.value) {
      reviewQueuePollHandle.value = window.setInterval(() => {
        void refreshPendingReviewCount()
      }, 15000)
    }
  },
  { immediate: true }
)

const contextSwitching = ref(false)

watch(
  () => context.value?.vcppsId,
  (newVcpps, oldVcpps) => {
    if (newVcpps && oldVcpps && newVcpps !== oldVcpps) {
      contextSwitching.value = true
    }
  }
)

watch(isLoading, (loading) => {
  if (!loading) contextSwitching.value = false
})

const showLoadingOverlay = computed(() => {
  if (!context.value) return false
  if (hierarchyAreas.value.length > 0 || overviewZones.value.length > 0) return false
  if (isLoading.value && !dashboardData.value) return true
  if (isLoading.value && contextSwitching.value) return true
  return false
})

const loadingLabel = computed(() => {
  if (!context.value) return ''
  const vcpps = headerPlantLabel.value
  return `Loading ${vcpps} intelligence data`
})
</script>

<template>
  <ContextSelector
    v-if="!context || isConfigOpen"
    :theme="theme"
    :can-exit-configuration="Boolean(context)"
    @set-context="onSetContext"
    @exit-configuration="closeConfiguration"
    @toggle-theme="toggleTheme"
    @launch-demo="launchDemoWorkbench"
  />

  <div v-else class="min-h-screen tiemac-shell">
    <div class="tiemac-surface w-full min-h-screen flex flex-col overflow-hidden">
      <div class="tiemac-topbar min-h-[86px] md:min-h-[90px] px-5 md:px-7 py-3.5 md:py-4 flex items-center justify-between gap-4 md:gap-6">
        <div class="flex items-center gap-4 min-w-0">
          <BrandMark subtitle="Manufacturing Intelligence Dashboard" />
          <div class="min-w-0 hidden md:block">
            <div class="text-[10px] uppercase tracking-[0.09em] text-amber-100/60">Active Plant</div>
            <div class="text-[14px] font-semibold text-amber-50 truncate">{{ headerPlantLabel }}</div>
          </div>
        </div>

        <div class="flex items-center gap-2 md:gap-2.5">
          <button
            type="button"
            class="tiemac-topbar-btn inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] font-medium whitespace-nowrap"
            title="Open or close modeling configuration"
            @click="openConfiguration()"
          >
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 7h16M4 12h16M4 17h16" />
            </svg>
            {{ isConfigOpen ? 'Back to Dashboard' : 'Configuration' }}
          </button>

          <TenantLogo
            :src="tenantLogoUrl"
            :tenant-name="tenantName"
          />
        </div>
      </div>

      <TopNav
        :active-page="activePage"
        :theme="theme"
        :showGenAI="showGenAITab"
        :show-review-queue="false"
        :pending-review-count="pendingReviewCount"
        :show-root-cause="showRootCauseTab"
        @update:active-page="setActivePage"
        @open-settings="() => setActivePage('Settings')"
      />
      <div :class="[
        'h-px',
        theme === 'dark'
          ? 'bg-gradient-to-r from-transparent via-brand-amber/55 to-transparent'
          : 'bg-transparent',
      ]" />

      <div
        ref="contentViewport"
        :class="[
          'flex-1 overflow-y-auto pb-4 relative transition-[filter] duration-200',
          showLoadingOverlay ? 'overflow-hidden' : '',
        ]"
      >

        <!-- Full-page loading overlay -->
        <Transition name="fade">
          <div
            v-if="showLoadingOverlay"
            class="fixed inset-0 z-50 flex items-center justify-center bg-[#F4F5F7]/70 dark:bg-[#0F0F10]/72 backdrop-blur-sm"
          >
            <div class="taaib-fade-in flex flex-col items-center gap-6 max-w-sm w-full px-8 py-7 rounded-2xl border border-amber-200/60 dark:border-white/15 bg-white/95 dark:bg-[rgba(20,20,20,0.92)] shadow-2xl">
              <!-- Pulsing icon ring -->
              <div class="relative w-16 h-16 flex items-center justify-center">
                <div class="absolute inset-0 rounded-full border-2 border-brand-amber/35 dark:border-brand-amber/30 taaib-pulse-ring" />
                <svg class="w-8 h-8 text-brand-burnt dark:text-brand-amber" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </div>

              <!-- Label -->
              <div class="text-center">
                <div class="text-sm font-semibold text-gray-900 dark:text-slate-100">{{ loadingLabel }}</div>
                <div class="mt-1 text-xs text-gray-500 dark:text-slate-400">Connecting to telemetry sources and running models</div>
              </div>

              <!-- Progress bar -->
              <div class="w-full">
                <div class="h-1.5 w-full rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden">
                  <div class="h-full rounded-full bg-gradient-to-r from-brand-burnt to-brand-amber dark:from-brand-amber dark:to-brand-hover taaib-loading-bar" />
                </div>
                <div class="flex justify-between mt-2 text-[10px] text-gray-400 dark:text-slate-500 uppercase tracking-wider">
                  <span>Telemetry</span>
                  <span>Models</span>
                  <span>KPIs</span>
                  <span>Ready</span>
                </div>
              </div>
            </div>
          </div>
        </Transition>

        <div :class="[
          'transition-opacity duration-200',
          showLoadingOverlay ? 'opacity-40 pointer-events-none' : 'opacity-100',
        ]">
        <!-- Overview -->
        <div v-if="mountedPages.includes('Overview')" v-show="activePage === 'Overview'" class="px-6 py-6 md:py-7 space-y-7 md:space-y-8">
          <div class="tiemac-panel px-6 py-6 md:px-7">
            <div class="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 class="text-2xl md:text-[1.72rem] font-semibold text-gray-900 dark:text-slate-100">Operational Overview</h2>
                <p class="mt-2 text-[15px] md:text-base text-gray-600 dark:text-slate-300 max-w-3xl">
                  Live KPI status, process area conditions, AI insight, and model outputs for the selected run.
                </p>
              </div>
              <div class="flex items-start md:items-center gap-2.5 text-sm pt-1 md:pt-0">
                <span
                  :class="[
                    'inline-flex items-center rounded-full border px-3 py-1.5 font-medium',
                    (!smallPlant && computeInProgress) || isLoading || computeFailed
                      ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-900/20 dark:text-amber-300'
                      : 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-900/20 dark:text-emerald-300',
                  ]"
                >
                  <span
                    v-if="!smallPlant && computeInProgress"
                    class="mr-2 inline-block h-2 w-2 rounded-full bg-current animate-pulse"
                  />
                  {{ headerBadge }}
                </span>
                <span class="inline-flex items-center rounded-full border border-gray-300 dark:border-slate-600 px-3 py-1.5 font-medium text-gray-600 dark:text-slate-300">
                  Active run
                </span>
              </div>
            </div>
            <div v-if="dashboardError" class="mt-4 rounded-lg border border-red-200 dark:border-red-500/40 bg-red-50 dark:bg-red-950/20 px-4 py-3 text-base text-red-700 dark:text-red-300">
              {{ dashboardError }}
            </div>
            <div v-else-if="runScopeFailureNotice" class="mt-4 rounded-lg border border-amber-200 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/20 px-4 py-3 text-base text-amber-800 dark:text-amber-300">
              <p>{{ runScopeFailureNotice }}</p>
              <button
                type="button"
                class="mt-3 rounded-lg border border-amber-400 bg-white px-3 py-2 text-sm font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-500/50 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/40"
                @click="refresh(true)"
              >
                Retry this run
              </button>
            </div>
            <div v-else-if="savedRunFailureNotice" class="mt-4 rounded-lg border border-amber-200 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/20 px-4 py-3 text-base text-amber-800 dark:text-amber-300">
              <p>{{ savedRunFailureNotice }}</p>
              <button
                type="button"
                class="mt-3 rounded-lg border border-amber-400 bg-white px-3 py-2 text-sm font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-500/50 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/40"
                @click="refresh(true)"
              >
                Retry this run
              </button>
            </div>
            <p v-if="runStageSentence" class="mt-4 text-[15px] text-gray-700 dark:text-slate-200">
              {{ runStageSentence }}
            </p>
            <div
              v-if="!smallPlant && computeInProgress"
              class="mt-4 h-1 overflow-hidden rounded-full bg-amber-200/50 dark:bg-amber-500/20"
            >
              <div class="taaib-slide-bar h-full rounded-full bg-amber-500 dark:bg-amber-300" />
            </div>
            <p
              v-else-if="signalGapNotice || machineScopeNotice || telemetryContractNotice"
              class="mt-4 text-sm"
              :class="signalGapMissing ? 'text-amber-800 dark:text-amber-200' : 'text-slate-600 dark:text-slate-300'"
            >
              <span v-if="telemetryContractNotice" class="block">{{ telemetryContractNotice }}</span>
              <span v-if="machineScopeNotice">{{ machineScopeNotice }} </span>
              <span v-if="signalGapNotice">{{ signalGapNotice }}</span>
            </p>
          </div>

          <div class="tiemac-kpi-shell p-5">
            <div class="px-1 pb-3.5">
              <h3 class="text-base font-semibold text-[#9d6843] dark:text-[#ecbe41]">Production Snapshot</h3>
              <p class="text-sm text-gray-600 dark:text-slate-300">Core KPIs for throughput, quality, and utilization in the active run.</p>
            </div>
            <KPICards :stats="kpis" :loading="isLoading && (!computeInProgress || smallPlant)" :error="dashboardError" :unavailable-message="kpiUnavailableMessage" />
          </div>

          <div v-if="showAnomalyOutputs" class="tiemac-feature-shell space-y-3 p-5">
            <div class="px-1 pb-1.5">
              <div class="text-base font-semibold uppercase tracking-wide text-[#ff720d] dark:text-[#ecbe41]">Process Area Health & Insight</div>
              <p class="text-sm text-gray-600 dark:text-slate-300">Live process area conditions paired with an explainable insight summary.</p>
            </div>
            <div class="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <ZoneStatus
              :key="zonesRenderKey"
              :zones="overviewZones"
              :loading="isLoading"
              :defer-health="computeInProgress"
              :context="context"
              :run-state="zonePanelState"
              :familiar-plant="smallPlant"
              :progress-note="runStageSentence"
              :unavailable-message="zoneUnavailableMessage"
              @select-zone="(zoneId) => selectRootCauseZone(zoneId)"
              @navigate-to-root-cause="(zoneId) => openRootCause(zoneId)"
            />
            <AIInsight
              :insight="insightViewModel"
              :unavailable-message="insightUnavailableMessage"
              :zone-name="rootCauseZone?.zoneName"
              :loading="isLoading"
              @navigate-to-root-cause="() => openRootCause(selectedRootCauseZoneId ?? dashboardData?.insight?.zoneId ?? rootCauseZone?.zoneId)"
              @navigate-to-gen-a-i="() => showGenAITab && setActivePage('GenAI Assistant')"
            />
            </div>
          </div>

          <div v-if="showForecastOutputs" class="tiemac-feature-shell p-5">
            <TrendAnalysis
              :forecast="forecastForDisplay"
              :loading="isLoading"
              :unavailable-message="forecastUnavailableMessage"
              :theme="theme"
              :time-range-start-utc="context.timeRangeStartUtc"
              :time-range-end-utc="context.timeRangeEndUtc"
            />
          </div>

          <div v-if="showHealthSection" class="tiemac-module-shell p-5">
            <HealthMonitoring :context="context" @availability-change="onHealthAvailabilityChange" />
          </div>
          <div v-if="showBehaviorSection" class="tiemac-module-shell p-5">
            <BehaviorProfiles :context="context" @availability-change="onBehaviorAvailabilityChange" />
          </div>
          <div
            v-if="showMaintenanceSection"
            class="tiemac-module-shell p-5"
          >
            <MaintenancePanel
              :items="maintenanceForDisplay"
              :loading="isLoading"
              :unavailable-message="maintenanceUnavailableMessage"
            />
          </div>
        </div>

        <div v-if="mountedPages.includes('Plant Hierarchy')" v-show="activePage === 'Plant Hierarchy'" class="px-6 py-4">
          <PlantHierarchy
            :context="context"
            :compute-in-progress="computeInProgress"
            :run-stage-sentence="runStageSentence"
          />
        </div>

        <div v-if="mountedPages.includes('Five-Source Workbench')" v-show="activePage === 'Five-Source Workbench'" class="min-h-full">
          <FiveSourceWorkbench
            :api="workbenchApi"
            :initial-context="workbenchContext"
            :actor="workbenchActor"
            :config="workbenchConfig"
          />
        </div>

        <div v-if="showGenAITab && mountedPages.includes('GenAI Assistant')" v-show="activePage === 'GenAI Assistant'" class="min-h-full">
          <GenAIAssistant
            @navigate-to-optimization="() => setActivePage('Optimization Studio')"
            @navigate-to-root-cause="() => setActivePage('Root Cause Analysis')"
            @navigate-to-review-queue="() => setActivePage('Review Queue')"
          />
        </div>

        <div v-if="showReviewQueueTab && mountedPages.includes('Review Queue')" v-show="activePage === 'Review Queue'" class="min-h-full">
          <ReviewQueue :context="context" @navigate-to-genai="() => setActivePage('GenAI Assistant')" />
        </div>

        <div v-if="showRootCauseTab && mountedPages.includes('Root Cause Analysis')" v-show="activePage === 'Root Cause Analysis'">
          <RootCauseAnalysis
            :zone="rootCauseZone"
            :zones="rootCauseZones"
            :context="context"
            :insight="dashboardData?.insight ?? null"
            :maintenance-items="maintenanceForDisplay"
            :forecast="forecastForDisplay"
            :dashboard-meta="dashboardData?.meta ?? null"
            @select-zone="(zoneId) => selectRootCauseZone(zoneId)"
            @back="() => setActivePage('Overview')"
          />
        </div>

        <div v-if="mountedPages.includes('Settings')" v-show="activePage === 'Settings'" class="px-6 py-4">
          <SettingsPanel
            :theme="theme"
            :context="context"
            :is-loading="isLoading"
            @toggle-theme="toggleTheme"
            @change-configuration="openConfiguration"
            @refresh-overview="() => refresh(true)"
          />
        </div>

        <div v-if="mountedPages.includes('Optimization Studio')" v-show="activePage === 'Optimization Studio'">
          <OptimizationStudio :context="context" />
        </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.35s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
