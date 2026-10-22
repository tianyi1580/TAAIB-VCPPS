<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import {
  createModelingContext,
  fetchVcppsSimulationState,
  deleteModelingContextSession,
  fetchModelingContextHistory,
  fetchTelemetryWindow,
  fetchTenants,
  fetchVcppsContext,
  fetchVcppsList,
  getInheritedTenantId,
  startVcppsSimulation,
  stopVcppsSimulation,
  type ModelingContextHistoryItem,
  type TelemetryWindowResponse,
} from '../api/dashboard'
import type {
  DescriptiveModelId,
  ModelingContextContract,
  ModelingTypeId,
  ModelingGoalId,
  SKUModeId,
  TenantListItem,
  VCPPSSimulationStateResponse,
  VCPPSContextResponse,
  VCPPSListItem,
} from '../types'
import { ENABLE_DEV_FALLBACK_DATA } from '../config/runtimeFlags'
import { humanizeIdentifier } from '../utils/displayLabels'
import BrandMark from '../components/BrandMark.vue'
import TenantLogo from '../components/TenantLogo.vue'

const props = withDefaults(defineProps<{
  theme: 'light' | 'dark'
  canExitConfiguration?: boolean
}>(), {
  canExitConfiguration: false,
})

type TenantOption = {
  id: string
  label: string
  isDemo: boolean
}

const FALLBACK_TENANT_OPTIONS: TenantOption[] = [
  { id: 'tenant-demo', label: 'Demo Tenant', isDemo: true },
  { id: 'tenant-emea', label: 'Demo Tenant EMEA', isDemo: true },
]

const FALLBACK_VCPPS_OPTIONS: VCPPSListItem[] = [
  { id: 'vcpps-grain-atlanta', name: 'Grain & Cereals Facility - Atlanta', tenant_id: 'tenant-demo', status: 'running' },
  { id: 'vcpps-milling-berlin', name: 'Milling Plant - Berlin', tenant_id: 'tenant-demo', status: 'running' },
  { id: 'vcpps-packaging-dubai', name: 'Packaging Hub - Dubai', tenant_id: 'tenant-demo', status: 'running' },
  { id: 'vcpps-baking-milan', name: 'Baking Complex - Milan', tenant_id: 'tenant-emea', status: 'running' },
]

const DESCRIPTIVE_MODEL_OPTIONS: Array<{ id: DescriptiveModelId; label: string; description: string }> = [
  { id: 'anomaly_detection', label: 'Anomaly Detection', description: 'Detect unusual operating conditions and process drift.' },
  { id: 'predictive_maintenance', label: 'Predictive Maintenance', description: 'Identify maintenance risk before failures occur.' },
  { id: 'forecasting', label: 'Forecasting', description: 'Project near-term production behavior and trends.' },
]

const DESCRIPTIVE_GOALS_BY_MODEL: Record<DescriptiveModelId, { id: ModelingGoalId; label: string }> = {
  anomaly_detection: { id: 'anomaly_detection', label: 'Anomaly Detection' },
  predictive_maintenance: { id: 'predictive_maintenance', label: 'Predictive Maintenance' },
  forecasting: { id: 'forecasting', label: 'Forecasting' },
}

const AGENTIC_GOAL_GROUPS: Array<{ section: string; options: Array<{ id: ModelingGoalId; label: string }> }> = [
  {
    section: 'Governed Knowledge',
    options: [
      { id: 'sop_retrieval', label: 'SOP Retrieval' },
      { id: 'maintenance_guidance', label: 'Maintenance Guidance' },
      { id: 'incident_recall', label: 'Incident Recall' },
      { id: 'constraint_lookup', label: 'Constraint Lookup' },
    ],
  },
  {
    section: 'Agentic Orchestration',
    options: [
      { id: 'explain_system_behavior', label: 'Explain System Behavior' },
      { id: 'recommend_actions', label: 'Recommend Actions' },
      { id: 'draft_control_logic', label: 'Draft Control Logic' },
      { id: 'validate_constraints', label: 'Validate Constraints' },
    ],
  },
]

const ALL_MODELING_GOAL_IDS: ModelingGoalId[] = [
  ...DESCRIPTIVE_MODEL_OPTIONS.map((model) => model.id),
  ...AGENTIC_GOAL_GROUPS.flatMap((group) => group.options.map((option) => option.id)),
]

const STREAM_OPTIONS = [
  { id: 'stream-1', label: 'Stream 1 - Normal Operations', vcppsId: 'vcpps-grain-atlanta' },
  { id: 'stream-2', label: 'Stream 2 - Bottleneck Analysis', vcppsId: 'vcpps-grain-atlanta' },
  { id: 'stream-3', label: 'Stream 3 - Critical Recovery', vcppsId: 'vcpps-grain-atlanta' },
]

const DEFAULT_HORIZON_OPTIONS = [
  { id: 'shift', label: 'Shift' },
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
]

const DEFAULT_SKU_OPTIONS = [
  { id: 'SKU-001', label: 'SKU-001' },
  { id: 'SKU-002', label: 'SKU-002' },
  { id: 'SKU-003', label: 'SKU-003' },
  { id: 'SKU-004', label: 'SKU-004' },
]

const DEFAULT_PRODUCT_FAMILY_OPTIONS = [
  { id: 'Family-A', label: 'Product Family A' },
  { id: 'Family-B', label: 'Product Family B' },
]

const SKU_MODE_OPTIONS: Array<{ id: SKUModeId; label: string; description: string }> = [
  { id: 'single', label: 'Single SKU', description: 'Analyze one SKU only.' },
  { id: 'family', label: 'Product Family', description: 'Analyze at product family scope.' },
  { id: 'all', label: 'All SKUs', description: 'Analyze all available SKUs in scope.' },
]

const USER_OPTIONS = [
  { id: 'user-1', label: 'User 1 - Operator' },
  { id: 'user-2', label: 'User 2 - Process Engineer' },
  { id: 'user-3', label: 'User 3 - Plant Manager' },
]

const DEFAULT_MODELING_STREAM_ID = 'stream-1'
// Hidden until real tenant/vCPPS stream definitions are available from the platform.
const SHOW_MODELING_STREAM_SELECTOR = false
// User identity should come from the platform session/auth context, not a manual demo selector.
const SHOW_MANUAL_USER_SELECTOR = false

const DRAFT_STORAGE_KEY = 'taaib_modeling_context_draft_v3'
const MANUAL_TENANT_FALLBACK_ENABLED = (import.meta.env.VITE_ENABLE_MANUAL_TENANT_FALLBACK ?? 'true').toLowerCase() !== 'false'
const SHOW_STEP0_DEBUG = (import.meta.env.VITE_SHOW_STEP0_DEBUG ?? 'false').toLowerCase() === 'true'

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

const numberFormatter = new Intl.NumberFormat()

function defaultTimeRange() {
  const end = new Date()
  const start = new Date(end.getTime() - 4 * 60 * 60 * 1000)
  return {
    start: start.toISOString().slice(0, 16),
    end: end.toISOString().slice(0, 16),
  }
}

function generateFrontendRunId(): string {
  return `run_frontend_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean))).sort()
}

function normalizeSkuMode(mode: unknown, skuValues: string[]): SKUModeId {
  const raw = String(mode ?? '').trim().toLowerCase()
  if (raw === 'single' || raw === 'family' || raw === 'all') return raw
  // Legacy compatibility: historical "multi" maps to explicit-set semantics.
  if (raw === 'multi') return skuValues.length > 1 ? 'all' : 'single'
  return 'single'
}

function toTenantOption(id: string, isDemo: boolean): TenantOption {
  if (isDemo) {
    const fallback = FALLBACK_TENANT_OPTIONS.find((item) => item.id === id)
    return fallback ?? { id, label: humanizeIdentifier(id), isDemo: true }
  }
  return { id, label: humanizeIdentifier(id), isDemo: false }
}

const tenantLogoUrl = ref<string | null>(null)
const tenantName = ref<string | null>(null)
const sessionUserId = ref<string | null>(null)
const sessionUserDisplayName = ref<string | null>(null)
/** Companies._id — still used by AAS/Users; dual-match with stamped subscription tenantId. */
const sessionCompanyId = ref<string | null>(null)

async function loadSessionProfile() {
  try {
    const response = await fetch('/intelligence/api/session', {
      credentials: 'include',
    })

    if (!response.ok) return

    const data = await response.json()
    tenantLogoUrl.value = data.logoDataUrl || null
    tenantName.value = data.tenantName || data.companyName || null
    sessionUserId.value = data.userId || data.userUsername || null
    sessionUserDisplayName.value = data.userName || data.userUsername || data.email || null
    sessionCompanyId.value = data.companyId ? String(data.companyId) : null
    // Canonical Intelligence tenant = SubscriptionTenant._id from vcpps-api.
    // Must win over inherited companyId from the parent shell.
    if (data.tenantId) {
      platformTenantId.value = String(data.tenantId)
      tenantId.value = String(data.tenantId)
    }
    if (sessionUserId.value) {
      userId.value = sessionUserId.value
    }
  } catch (_err) {
    tenantLogoUrl.value = null
    tenantName.value = null
    sessionUserId.value = null
    sessionUserDisplayName.value = null
    sessionCompanyId.value = null
  }
}

const defaultRange = defaultTimeRange()
const inheritedTenantId = ref(getInheritedTenantId() ?? '')
const platformTenantId = ref('')
const tenantId = ref(inheritedTenantId.value || '')
const tenantOptions = ref<TenantOption[]>(ENABLE_DEV_FALLBACK_DATA ? [...FALLBACK_TENANT_OPTIONS] : [])
const tenantOptionsFromTenantsApi = ref(false)
const tenantsLoading = ref(false)
const tenantsError = ref('')
const allVcppsOptions = ref<VCPPSListItem[]>([])
const vcppsSource = ref<'live' | 'fallback'>('fallback')
const vcppsLoading = ref(false)
const vcppsError = ref('')
const vcppsId = ref('')
const selectedVcppsContext = ref<VCPPSContextResponse | null>(null)
const vcppsContextLoading = ref(false)
const vcppsContextError = ref('')
const modelingTypeId = ref<ModelingTypeId>('descriptive_ai_ml')
const selectedDescriptiveModels = ref<DescriptiveModelId[]>(DESCRIPTIVE_MODEL_OPTIONS.map((model) => model.id))
const agenticEnabled = ref(true)
const goals = ref<ModelingGoalId[]>([])
const streamId = ref(DEFAULT_MODELING_STREAM_ID)
const horizonOptions = ref([...DEFAULT_HORIZON_OPTIONS])
const horizon = ref(DEFAULT_HORIZON_OPTIONS[0].id)
const skuMode = ref<SKUModeId>('all')
const skuOptions = ref([...DEFAULT_SKU_OPTIONS])
const productFamilyOptions = ref([...DEFAULT_PRODUCT_FAMILY_OPTIONS])
const singleSku = ref(DEFAULT_SKU_OPTIONS[0].id)
const multiSkus = ref<string[]>([DEFAULT_SKU_OPTIONS[0].id])
const productFamily = ref(DEFAULT_PRODUCT_FAMILY_OPTIONS[0].id)
const timeStart = ref(defaultRange.start)
const timeEnd = ref(defaultRange.end)
const timeWindowInverted = computed(() => Boolean(timeStart.value && timeEnd.value && timeStart.value >= timeEnd.value))
let telemetryWindowSeq = 0
let telemetryWindowTimer: ReturnType<typeof setTimeout> | null = null
const userId = ref(USER_OPTIONS[0].id)
const telemetryWindow = ref<TelemetryWindowResponse | null>(null)
const telemetryWindowLoading = ref(false)
const telemetryWindowError = ref('')
const errors = ref<string[]>([])
const submitting = ref(false)
const saveIdempotencyKey = ref('')
const settingsOpen = ref(false)
const recentSessions = ref<ModelingContextHistoryItem[]>([])
const deletingRunId = ref('')
const showAllRecentSessions = ref(false)
const historyError = ref('')
const submitNotice = ref('')
const simulationState = ref<VCPPSSimulationStateResponse | null>(null)
const simulationLoading = ref(false)
const simulationActionLoading = ref<'start' | 'stop' | null>(null)
const simulationError = ref('')
const simulationNotice = ref('')

const effectiveTenantId = computed(() => platformTenantId.value || inheritedTenantId.value || tenantId.value)

const showManualTenantSelector = computed(() => !inheritedTenantId.value && !platformTenantId.value && MANUAL_TENANT_FALLBACK_ENABLED)

const tenantContextUnavailable = computed(() => !showManualTenantSelector.value && !effectiveTenantId.value)

const requiresOrganizationSelection = computed(() => (
  showManualTenantSelector.value
  && !inheritedTenantId.value
  && !platformTenantId.value
  && !effectiveTenantId.value
  && tenantOptions.value.length > 1
))

const plantSelectorDisabled = computed(() => (
  submitting.value
  || tenantsLoading.value
  || vcppsLoading.value
  || requiresOrganizationSelection.value
  || vcppsOptions.value.length === 0
))

const plantSelectorPlaceholder = computed(() => {
  if (requiresOrganizationSelection.value) return 'Choose organization first'
  if (vcppsLoading.value) return 'Loading plant instances...'
  return 'Select plant instance'
})

const tenantMatchIds = computed(() => {
  const ids = new Set<string>()
  if (platformTenantId.value) ids.add(platformTenantId.value)
  if (inheritedTenantId.value) ids.add(inheritedTenantId.value)
  if (tenantId.value) ids.add(tenantId.value)
  if (sessionCompanyId.value) ids.add(sessionCompanyId.value)
  return ids
})

const vcppsOptions = computed(() => {
  if (requiresOrganizationSelection.value) {
    return []
  }
  // Never show the full directory when session tenant is missing.
  if (tenantMatchIds.value.size === 0) {
    return []
  }
  return allVcppsOptions.value.filter((v) => {
    if (tenantMatchIds.value.has(v.tenant_id)) return true
    if (v.company_id && tenantMatchIds.value.has(v.company_id)) return true
    return false
  })
})

const selectedTenantDisplay = computed(() => {
  if (tenantName.value) return tenantName.value
  const resolved = effectiveTenantId.value
  const matched = tenantOptions.value.find((item) => item.id === resolved)
  if (!matched) return resolved
  return matched.label
})

const tenantSourceLabel = computed(() => {
  if (platformTenantId.value) return 'Resolved from platform session (subscription tenant)'
  if (inheritedTenantId.value) return 'Inherited from parent platform session'
  if (showManualTenantSelector.value) return 'Select your organization to view available plant instances.'
  return 'Tenant context is currently unavailable'
})

const vcppsEmptyStateMessage = computed(() => {
  if (vcppsLoading.value) return ''
  if (vcppsOptions.value.length > 0) return ''
  if (!effectiveTenantId.value) return 'No vCPPS instances are available yet for the current session context.'
  if (vcppsSource.value === 'live') return 'No live vCPPS instances are available for the selected tenant.'
  if (ENABLE_DEV_FALLBACK_DATA) return 'No fallback vCPPS instances are configured for the selected tenant.'
  return 'Live vCPPS directory data is unavailable right now. Demo fallback options are disabled.'
})

const selectedScopeSummary = computed(() => {
  const modeLabel = SKU_MODE_OPTIONS.find((mode) => mode.id === skuMode.value)?.label ?? 'Selected scope'
  const values = resolvedSkuValues.value.join(', ')
  return `${modeLabel} - ${values || 'None selected'}`
})

const descriptiveGoalOptions = computed(() => {
  return selectedDescriptiveModels.value
    .map((modelId) => DESCRIPTIVE_GOALS_BY_MODEL[modelId])
    .filter((goal): goal is { id: ModelingGoalId; label: string } => Boolean(goal))
})

const groupedGoalOptions = computed(() => {
  const groups: Array<{ section: string; options: Array<{ id: ModelingGoalId; label: string }> }> = []
  if (descriptiveGoalOptions.value.length) {
    groups.push({ section: 'Descriptive AI / ML', options: descriptiveGoalOptions.value })
  }
  if (agenticEnabled.value) {
    groups.push(...AGENTIC_GOAL_GROUPS)
  }
  return groups
})

const allowedGoalIds = computed<ModelingGoalId[]>(() => {
  return uniqueStrings(
    groupedGoalOptions.value.flatMap((group) => group.options.map((option) => option.id))
  ) as ModelingGoalId[]
})

const selectedVcppsOption = computed(() => vcppsOptions.value.find((item) => item.id === vcppsId.value) ?? null)
const showViewportLoading = computed(() => (
  submitting.value
  || (Boolean(vcppsId.value) && (vcppsContextLoading.value || telemetryWindowLoading.value))
))
const viewportLoadingLabel = computed(() => {
  if (submitting.value) return 'Applying selected instance configuration...'
  if (vcppsContextLoading.value) return 'Loading selected instance context...'
  if (telemetryWindowLoading.value) return 'Checking telemetry window for selected instance...'
  return 'Loading instance data...'
})

const simulationStatusNormalized = computed(() => (simulationState.value?.simulation_status ?? '').trim().toLowerCase())
const simulationStatusLabel = computed(() => {
  if (!vcppsId.value) return 'Not selected'
  if (simulationLoading.value) return 'Checking...'
  if (!simulationState.value?.simulation_status) return 'Unknown'
  if (simulationStatusNormalized.value === 'running') return 'Running'
  if (simulationStatusNormalized.value === 'stopped') return 'Stopped'
  return humanizeIdentifier(simulationState.value.simulation_status)
})

const simulationControlsAvailable = computed(() => {
  if (!vcppsId.value) return false
  return simulationState.value?.controls_available !== false
})

const canStartSimulation = computed(() => (
  simulationControlsAvailable.value
  && simulationActionLoading.value === null
  && simulationStatusNormalized.value !== 'running'
))

const canStopSimulation = computed(() => (
  simulationControlsAvailable.value
  && simulationActionLoading.value === null
  && simulationStatusNormalized.value !== 'stopped'
))

const visibleRecentSessions = computed(() => (
  showAllRecentSessions.value ? recentSessions.value : recentSessions.value.slice(0, 2)
))

const canToggleRecentSessions = computed(() => recentSessions.value.length > 2)

const baselineSummary = computed(() => {
  if (!selectedVcppsOption.value) {
    return []
  }
  const summary = [
    { label: 'Platform status', value: selectedVcppsContext.value?.status ?? selectedVcppsOption.value.status ?? 'unknown' },
    { label: 'Active SKU', value: selectedVcppsContext.value?.active_sku ?? 'Not provided' },
    {
      label: 'Production horizon options',
      value: selectedVcppsContext.value?.production_horizon_options?.join(', ') || 'Shift, Day, Week, Month',
    },
  ]

  if (SHOW_STEP0_DEBUG) {
    summary.splice(2, 0, { label: 'Data source mode', value: vcppsSource.value })
  }

  return summary
})

const availableStreams = computed(() => {
  const matched = STREAM_OPTIONS.filter((s) => s.vcppsId === vcppsId.value)
  if (matched.length) return matched
  return STREAM_OPTIONS
})

const resolvedSkuValues = computed<string[]>(() => {
  if (skuMode.value === 'single') return singleSku.value ? [singleSku.value] : []
  if (skuMode.value === 'family') return productFamily.value ? [productFamily.value] : []
  return uniqueStrings(skuOptions.value.map((item) => item.id))
})

function formatDateTime(value?: string | null): string {
  if (!value) return 'Unknown time'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return dateTimeFormatter.format(parsed)
}

function formatCount(value?: number | null): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return '0'
  return numberFormatter.format(value)
}

function telemetryProviderLabel(source?: string | null): string {
  if (source === 'live_timescale') return 'Timescale'
  if (source === 'live_influx') return 'Influx'
  return ''
}

function formatTelemetryRange(start?: string | null, end?: string | null): string {
  if (!start || !end) return 'No telemetry range available yet.'
  return `${formatDateTime(start)} - ${formatDateTime(end)}`
}

function formatModelingTypeLabel(value?: string): string {
  if (!value) return 'Modeling setup'
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
}

function resolveVcppsLabel(vcpps: string): string {
  const matched = allVcppsOptions.value.find((item) => item.id === vcpps)
  return matched?.name ?? humanizeIdentifier(vcpps)
}

function formatSessionSummary(session: ModelingContextHistoryItem): string {
  const parts = [
    formatModelingTypeLabel(session.modeling_type),
    humanizeIdentifier(session.horizon),
  ].filter(Boolean)
  return parts.join(' · ')
}

function formatTenantOptionLabel(option: TenantOption): string {
  return option.label || option.id
}

function toSkuOptions(values: string[], fallback: Array<{ id: string; label: string }>) {
  if (!values.length) return [...fallback]
  return values.map((value) => ({ id: value, label: value }))
}

function humanizeRunSetupError(rawMessage: string): string {
  const raw = String(rawMessage || '').trim()
  const normalized = raw.toLowerCase()
  if (normalized.includes('no_rows_after_scope_validation') || normalized.includes('empty_query_result')) {
    return 'No telemetry rows matched the selected tenant, plant, SKU scope, and time window. Try All SKUs, widen the time window, or choose a running plant with live telemetry.'
  }
  if (normalized.includes('no_telemetry_rows_in_window')) {
    return 'No live telemetry rows were found in the selected time window. Choose a window inside the available telemetry range.'
  }
  if (normalized.includes('spark_materialization_failed')) {
    return 'The scoped data pipeline could not build this run. Verify the selected plant, SKU scope, and time window have live telemetry.'
  }
  return raw || 'Modeling context persistence failed'
}

function resumeSession(session: ModelingContextHistoryItem) {
  const explicitModels = normalizeSelectedDescriptiveModels(session.selected_descriptive_models ?? [])
  const goalDerivedModels = normalizeSelectedDescriptiveModels((session.goals ?? []).filter((goal) =>
    DESCRIPTIVE_MODEL_OPTIONS.some((model) => model.id === goal)
  ))
  const fallbackModels = session.modeling_type === 'descriptive_ai_ml'
    ? DESCRIPTIVE_MODEL_OPTIONS.map((model) => model.id)
    : []
  const nextModels = explicitModels.length
    ? explicitModels
    : (goalDerivedModels.length ? goalDerivedModels : fallbackModels)
  selectedDescriptiveModels.value = nextModels

  const hasAgenticGoals = (session.goals ?? []).some((goal) => AGENTIC_GOAL_GROUPS.some((group) => group.options.some((option) => option.id === goal)))
  const legacyAgenticMode = session.modeling_type === 'agentic_orchestration' || session.modeling_type === 'governed_knowledge'
  const inferredAgentic = session.agentic_enabled ?? (legacyAgenticMode || hasAgenticGoals)
  agenticEnabled.value = Boolean(inferredAgentic)
  syncLegacyModelingType()

  const validGoals = (session.goals ?? []).filter((goal): goal is ModelingGoalId => ALL_MODELING_GOAL_IDS.includes(goal as ModelingGoalId))
  goals.value = validGoals
  syncGoalsWithConfiguration(true)

  if (session.stream) {
    streamId.value = session.stream
  }
  if (session.horizon) {
    horizon.value = session.horizon
  }

  const resolvedSkuValues = Array.isArray(session.sku_values) ? uniqueStrings(session.sku_values) : []
  const mode = normalizeSkuMode(session.sku_mode, resolvedSkuValues)
  skuMode.value = mode
  if (skuMode.value === 'single') {
    singleSku.value = session.sku || resolvedSkuValues[0] || singleSku.value
  } else if (skuMode.value === 'family') {
    productFamily.value = session.sku || resolvedSkuValues[0] || productFamily.value
  } else {
    multiSkus.value = resolvedSkuValues.length ? resolvedSkuValues : multiSkus.value
  }

  submitNotice.value = `Loaded session from ${formatDateTime(session.created_at)}. Review details and open dashboard when ready.`
}

function applyVcppsContextHints(contextPayload: VCPPSContextResponse | null) {
  if (!contextPayload) {
    horizonOptions.value = [...DEFAULT_HORIZON_OPTIONS]
    skuOptions.value = [...DEFAULT_SKU_OPTIONS]
    productFamilyOptions.value = [...DEFAULT_PRODUCT_FAMILY_OPTIONS]
    skuMode.value = 'all'
    return
  }

  const horizonHints = uniqueStrings(contextPayload.production_horizon_options ?? [])
  horizonOptions.value = toSkuOptions(horizonHints, DEFAULT_HORIZON_OPTIONS)

  const skuHints = uniqueStrings(contextPayload.available_skus ?? [])
  // A loaded plant keeps the document's SKU ids. Demo SKU-001..SKU-004 are only the empty form before a plant is chosen.
  skuOptions.value = skuHints.map((value) => ({ id: value, label: value }))
  if (skuHints.length === 0 || skuMode.value === 'single') {
    skuMode.value = 'all'
  }

  const familyHints = uniqueStrings(contextPayload.product_families ?? [])
  productFamilyOptions.value = toSkuOptions(familyHints, DEFAULT_PRODUCT_FAMILY_OPTIONS)

  if (!horizonOptions.value.some((item) => item.id === horizon.value)) {
    horizon.value = contextPayload.suggested_production_horizon && horizonOptions.value.some((item) => item.id === contextPayload.suggested_production_horizon)
      ? contextPayload.suggested_production_horizon
      : horizonOptions.value[0]?.id ?? DEFAULT_HORIZON_OPTIONS[0].id
  }

  if (contextPayload.active_sku && skuOptions.value.some((item) => item.id === contextPayload.active_sku)) {
    singleSku.value = contextPayload.active_sku
  } else if (!skuOptions.value.some((item) => item.id === singleSku.value)) {
    singleSku.value = skuOptions.value[0]?.id ?? ''
  }

  multiSkus.value = uniqueStrings(multiSkus.value.filter((item) => skuOptions.value.some((sku) => sku.id === item)))
  if (!multiSkus.value.length && skuOptions.value[0]) {
    multiSkus.value = [skuOptions.value[0].id]
  }

  if (!productFamilyOptions.value.some((item) => item.id === productFamily.value)) {
    productFamily.value = productFamilyOptions.value[0]?.id ?? DEFAULT_PRODUCT_FAMILY_OPTIONS[0].id
  }
}

async function loadTenants() {
  tenantsLoading.value = true
  tenantsError.value = ''
  tenantOptionsFromTenantsApi.value = false
  try {
    const response = await fetchTenants()
    const allowResponseItems = response.source === 'live' || ENABLE_DEV_FALLBACK_DATA
    const mapped = (allowResponseItems ? (response.items ?? []) : []).map((item: TenantListItem) => ({
      id: item.id,
      label: item.label || humanizeIdentifier(item.id),
      isDemo: response.source !== 'live',
    }))
    if (mapped.length) {
      tenantOptions.value = mapped
      tenantOptionsFromTenantsApi.value = true
      if (!inheritedTenantId.value && !tenantId.value && mapped.length === 1) {
        tenantId.value = mapped[0].id
      }
    } else {
      tenantOptions.value = ENABLE_DEV_FALLBACK_DATA ? [...FALLBACK_TENANT_OPTIONS] : []
      if (response.source !== 'live' && !ENABLE_DEV_FALLBACK_DATA) {
        tenantsError.value = 'Live organization directory is unavailable. Demo fallback organizations are disabled.'
      }
    }
  } catch (e) {
    tenantsError.value = e instanceof Error ? e.message : 'Failed to load tenant options'
    tenantOptions.value = ENABLE_DEV_FALLBACK_DATA ? [...FALLBACK_TENANT_OPTIONS] : []
  } finally {
    tenantsLoading.value = false
  }
}

function normalizeSelectedDescriptiveModels(values: string[]): DescriptiveModelId[] {
  const allowed = new Set(DESCRIPTIVE_MODEL_OPTIONS.map((option) => option.id))
  return uniqueStrings(values.filter((value): value is DescriptiveModelId => allowed.has(value as DescriptiveModelId))) as DescriptiveModelId[]
}

function defaultGoalsForCurrentConfiguration(): ModelingGoalId[] {
  const defaults = [...descriptiveGoalOptions.value.map((goal) => goal.id)]
  if (agenticEnabled.value) {
    defaults.push(...AGENTIC_GOAL_GROUPS.flatMap((group) => group.options.map((option) => option.id)))
  }
  return uniqueStrings(defaults) as ModelingGoalId[]
}

function syncDescriptiveGoalsForModelChanges(nextModels: DescriptiveModelId[], previousModels: DescriptiveModelId[]) {
  const previous = new Set(previousModels)
  const newlyAdded = nextModels.filter((modelId) => !previous.has(modelId))
  if (!newlyAdded.length) return

  const goalsToAdd = newlyAdded
    .map((modelId) => DESCRIPTIVE_GOALS_BY_MODEL[modelId]?.id)
    .filter((goalId): goalId is ModelingGoalId => Boolean(goalId))
    .filter((goalId) => allowedGoalIds.value.includes(goalId))

  if (!goalsToAdd.length) return
  goals.value = uniqueStrings([...goals.value, ...goalsToAdd]) as ModelingGoalId[]
}

function syncGoalsWithConfiguration(seedWhenEmpty = true) {
  const startedEmpty = goals.value.length === 0
  const allowed = new Set(allowedGoalIds.value)
  goals.value = goals.value.filter((goal) => allowed.has(goal))

  const descriptiveGoals = descriptiveGoalOptions.value.map((goal) => goal.id)
  const selectedDescriptiveGoals = goals.value.filter((goal) => descriptiveGoals.includes(goal))
  if (descriptiveGoals.length > 0 && selectedDescriptiveGoals.length === 0) {
    goals.value = uniqueStrings([...descriptiveGoals, ...goals.value]) as ModelingGoalId[]
  }

  if (seedWhenEmpty && startedEmpty && allowedGoalIds.value.length > 0) {
    const defaults = defaultGoalsForCurrentConfiguration().filter((goal) => allowed.has(goal))
    goals.value = defaults.length ? defaults : [allowedGoalIds.value[0]]
  }
}

function syncLegacyModelingType() {
  modelingTypeId.value = agenticEnabled.value ? 'agentic_orchestration' : 'descriptive_ai_ml'
}

function toggleDescriptiveModel(modelId: DescriptiveModelId) {
  if (selectedDescriptiveModels.value.includes(modelId)) {
    selectedDescriptiveModels.value = selectedDescriptiveModels.value.filter((id) => id !== modelId)
    return
  }
  selectedDescriptiveModels.value = [...selectedDescriptiveModels.value, modelId]
}

watch(
  selectedDescriptiveModels,
  (models, previousModels) => {
    const normalized = normalizeSelectedDescriptiveModels(models)
    if (normalized.join('|') !== models.join('|')) {
      selectedDescriptiveModels.value = normalized
      return
    }
    const normalizedPrevious = normalizeSelectedDescriptiveModels(previousModels ?? [])
    syncLegacyModelingType()
    syncDescriptiveGoalsForModelChanges(normalized, normalizedPrevious)
    syncGoalsWithConfiguration(true)
  },
  { deep: true }
)

watch(agenticEnabled, () => {
  syncLegacyModelingType()
  syncGoalsWithConfiguration(true)
})

watch(vcppsId, () => {
  streamId.value = ''
  const first = availableStreams.value[0]
  if (first) streamId.value = first.id
})

watch(effectiveTenantId, async () => {
  if (requiresOrganizationSelection.value) {
    allVcppsOptions.value = []
    vcppsId.value = ''
    vcppsLoading.value = false
    return
  }
  await loadVcppsOptions(effectiveTenantId.value || undefined)
  if (vcppsId.value && !vcppsOptions.value.some((v) => v.id === vcppsId.value)) {
    vcppsId.value = ''
  }
  void loadRecentHistory()
})

watch(vcppsId, () => {
  void loadRecentHistory()
})

watch(vcppsId, async (next) => {
  telemetryWindow.value = null
  telemetryWindowError.value = ''
  selectedVcppsContext.value = null
  vcppsContextError.value = ''
  simulationState.value = null
  simulationError.value = ''
  simulationNotice.value = ''
  applyVcppsContextHints(null)
  if (!next) return
  vcppsContextLoading.value = true
  try {
    selectedVcppsContext.value = await fetchVcppsContext(next, effectiveTenantId.value || undefined)
    applyVcppsContextHints(selectedVcppsContext.value)
  } catch (e) {
    vcppsContextError.value = e instanceof Error ? e.message : 'Failed to load selected vCPPS context'
    applyVcppsContextHints(null)
  } finally {
    vcppsContextLoading.value = false
  }

})

function toDatetimeLocalValue(value: Date): string {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

async function refreshTelemetryWindow(options?: { snapToAvailable?: boolean }) {
  const plant = vcppsId.value
  telemetryWindowError.value = ''
  if (!plant) {
    telemetryWindowSeq += 1
    telemetryWindow.value = null
    telemetryWindowLoading.value = false
    return
  }
  const seq = ++telemetryWindowSeq
  telemetryWindowLoading.value = true
  try {
    const startUtc = timeStart.value ? new Date(timeStart.value).toISOString() : undefined
    const endUtc = timeEnd.value ? new Date(timeEnd.value).toISOString() : undefined
    const nextWindow = await fetchTelemetryWindow(plant, 168, startUtc, endUtc)
    if (seq !== telemetryWindowSeq) return
    telemetryWindow.value = nextWindow
    const start = nextWindow.available_start_utc ? new Date(nextWindow.available_start_utc) : null
    const end = nextWindow.available_end_utc ? new Date(nextWindow.available_end_utc) : null
    if (!start || !end) return
    const minLocal = toDatetimeLocalValue(start)
    const maxLocal = toDatetimeLocalValue(end)
    if (options?.snapToAvailable) {
      timeStart.value = minLocal
      timeEnd.value = maxLocal
      return
    }
    // Nudge only a field that is outside available data. Never rewrite a mid-edit
    // Start/End pair back to the full lookback — that is why the 4-hour check kept resetting.
    if (timeStart.value && timeStart.value < minLocal) timeStart.value = minLocal
    if (timeEnd.value && timeEnd.value > maxLocal) timeEnd.value = maxLocal
  } catch (e) {
    if (seq !== telemetryWindowSeq) return
    telemetryWindowError.value = e instanceof Error ? e.message : 'Failed to load telemetry window'
  } finally {
    if (seq === telemetryWindowSeq) telemetryWindowLoading.value = false
  }
}

watch(vcppsId, (next) => {
  if (telemetryWindowTimer) {
    clearTimeout(telemetryWindowTimer)
    telemetryWindowTimer = null
  }
  if (!next) {
    void refreshTelemetryWindow()
    return
  }
  void refreshTelemetryWindow({ snapToAvailable: true })
})

watch([timeStart, timeEnd], () => {
  if (!vcppsId.value) return
  if (telemetryWindowTimer) clearTimeout(telemetryWindowTimer)
  telemetryWindowTimer = setTimeout(() => {
    void refreshTelemetryWindow()
  }, 400)
})

watch([vcppsId, effectiveTenantId], () => {
  void loadSimulationState()
})

function toggleGoal(id: ModelingGoalId) {
  if (!allowedGoalIds.value.includes(id)) {
    return
  }
  const descriptiveGoalIds = descriptiveGoalOptions.value.map((goal) => goal.id)
  const isDescriptiveGoal = descriptiveGoalIds.includes(id)
  if (goals.value.includes(id)) {
    if (isDescriptiveGoal) {
      const remainingDescriptiveGoals = goals.value.filter((goal) => descriptiveGoalIds.includes(goal) && goal !== id)
      if (descriptiveGoalIds.length > 0 && remainingDescriptiveGoals.length === 0) {
        return
      }
    }
    goals.value = goals.value.filter((g) => g !== id)
    syncGoalsWithConfiguration(false)
    return
  }
  goals.value = uniqueStrings([...goals.value, id]) as ModelingGoalId[]
  syncGoalsWithConfiguration(false)
}

const emit = defineEmits<{ setContext: [ctx: ModelingContextContract]; toggleTheme: []; exitConfiguration: []; launchDemo: [] }>()

function buildContract(overrides?: Partial<ModelingContextContract>): ModelingContextContract {
  const nextRunId = generateFrontendRunId()
  const skuValues = resolvedSkuValues.value
  const selectedUser = USER_OPTIONS.find((u) => u.id === userId.value)
  const effectiveUserId = sessionUserId.value || userId.value || USER_OPTIONS[0].id
  const effectiveUserDisplayName = sessionUserDisplayName.value || selectedUser?.label || 'Local Demo User'
  return {
    tenantId: effectiveTenantId.value,
    vcppsId: vcppsId.value,
    streamId: streamId.value || DEFAULT_MODELING_STREAM_ID,
    horizon: horizon.value,
    sku: skuMode.value === 'all' ? '' : (skuValues[0] ?? ''),
    skuMode: skuMode.value,
    skuValues,
    targetSkus: skuValues,
    modelingTypeId: modelingTypeId.value,
    modelingGoals: goals.value,
    selectedDescriptiveModels: selectedDescriptiveModels.value,
    agenticEnabled: agenticEnabled.value,
    timeRangeStartUtc: new Date(timeStart.value).toISOString(),
    timeRangeEndUtc: new Date(timeEnd.value).toISOString(),
    runId: nextRunId,
    userId: effectiveUserId,
    userDisplayName: effectiveUserDisplayName,
    schemaVersion: '1.0',
    contractVersion: '1.0',
    ...overrides,
  }
}

function deriveTenantOptions(items: VCPPSListItem[], source: 'live' | 'fallback'): TenantOption[] {
  if (source === 'fallback') {
    return ENABLE_DEV_FALLBACK_DATA ? [...FALLBACK_TENANT_OPTIONS] : []
  }
  const liveTenantIds = uniqueStrings(items.map((item) => item.tenant_id))
  if (!liveTenantIds.length) {
    return []
  }
  return liveTenantIds.map((id) => toTenantOption(id, false))
}

async function loadVcppsOptions(activeTenant?: string) {
  vcppsLoading.value = true
  vcppsError.value = ''
  try {
    const response = await fetchVcppsList(activeTenant)
    const source = response.source === 'live' ? 'live' : 'fallback'
    const fetchedLive = response.items?.length ? response.items : []
    vcppsSource.value = source
    allVcppsOptions.value = source === 'live'
      ? fetchedLive
      : (ENABLE_DEV_FALLBACK_DATA ? FALLBACK_VCPPS_OPTIONS : [])

    // In platform-like mode, derive tenant context from trusted gateway-scoped vCPPS data.
    if (!inheritedTenantId.value && !MANUAL_TENANT_FALLBACK_ENABLED) {
      const tenantCandidates = uniqueStrings(allVcppsOptions.value.map((item) => item.tenant_id))
      if (tenantCandidates.length === 1) {
        platformTenantId.value = tenantCandidates[0]
        tenantId.value = tenantCandidates[0]
      }
    }

    if (source !== 'live' && !ENABLE_DEV_FALLBACK_DATA) {
      vcppsError.value = 'Live plant directory is unavailable. Demo fallback plant list is disabled.'
    }

    // Keep the tenant selector sourced from /api/tenants when available.
    // Only derive tenants from vCPPS items if tenants API data is unavailable.
    if (!tenantOptionsFromTenantsApi.value) {
      const derivedOptions = deriveTenantOptions(allVcppsOptions.value, source)
      if (derivedOptions.length) {
        tenantOptions.value = derivedOptions
      }
    }
  } catch (e) {
    allVcppsOptions.value = ENABLE_DEV_FALLBACK_DATA ? FALLBACK_VCPPS_OPTIONS : []
    if (!tenantOptionsFromTenantsApi.value && !tenantOptions.value.length) {
      tenantOptions.value = deriveTenantOptions(FALLBACK_VCPPS_OPTIONS, 'fallback')
    }
    vcppsSource.value = 'fallback'
    const baseError = e instanceof Error ? e.message : 'Failed to load vCPPS list'
    vcppsError.value = ENABLE_DEV_FALLBACK_DATA
      ? baseError
      : `${baseError}. Demo fallback plant list is disabled.`
  } finally {
    if (vcppsId.value && !vcppsOptions.value.some((v) => v.id === vcppsId.value)) {
      vcppsId.value = ''
    }
    vcppsLoading.value = false
  }
}

async function deleteSession(session: ModelingContextHistoryItem) {
  if (!session.run_id || deletingRunId.value) return
  const when = formatDateTime(session.created_at)
  if (!window.confirm(`Delete the session from ${when}? The saved dashboard for that run is removed too.`)) return
  deletingRunId.value = session.run_id
  historyError.value = ''
  try {
    await deleteModelingContextSession(
      session.run_id,
      session.tenant || effectiveTenantId.value,
      session.vcpps || vcppsId.value,
    )
    recentSessions.value = recentSessions.value.filter((item) => item.run_id !== session.run_id)
  } catch (e) {
    historyError.value = e instanceof Error ? e.message : 'Could not delete that session.'
  } finally {
    deletingRunId.value = ''
  }
}

async function loadRecentHistory() {
  if (!effectiveTenantId.value || !vcppsId.value) {
    recentSessions.value = []
    return
  }
  historyError.value = ''
  try {
    const history = await fetchModelingContextHistory(effectiveTenantId.value, vcppsId.value, 5)
    recentSessions.value = history.sessions
  } catch {
    recentSessions.value = []
    historyError.value = 'Recent session history is temporarily unavailable.'
  }
}

async function loadSimulationState() {
  simulationNotice.value = ''
  if (!vcppsId.value) {
    simulationState.value = null
    simulationError.value = ''
    simulationLoading.value = false
    return
  }

  simulationLoading.value = true
  simulationError.value = ''
  try {
    simulationState.value = await fetchVcppsSimulationState(vcppsId.value, effectiveTenantId.value || undefined)
  } catch (e) {
    simulationState.value = null
    simulationError.value = e instanceof Error ? e.message : 'Could not read simulation state'
  } finally {
    simulationLoading.value = false
  }
}

async function changeSimulationState(action: 'start' | 'stop') {
  if (!vcppsId.value || simulationActionLoading.value) return

  simulationActionLoading.value = action
  simulationError.value = ''
  simulationNotice.value = ''

  try {
    const result = action === 'start'
      ? await startVcppsSimulation(vcppsId.value, effectiveTenantId.value || undefined)
      : await stopVcppsSimulation(vcppsId.value, effectiveTenantId.value || undefined)

    if (!result.success) {
      const warningText = result.warnings?.length ? ` ${result.warnings[0]}` : ''
      simulationError.value = `${result.message}${warningText}`.trim()
      return
    }

    simulationNotice.value = result.message
    await loadSimulationState()
  } catch (e) {
    simulationError.value = e instanceof Error ? e.message : 'Simulation update failed'
  } finally {
    simulationActionLoading.value = null
  }
}

onMounted(async () => {
  await loadTenants()
  try {
    const draftRaw = window.localStorage.getItem(DRAFT_STORAGE_KEY)
    if (draftRaw) {
      const draft = JSON.parse(draftRaw) as Record<string, unknown>
      if (!inheritedTenantId.value && MANUAL_TENANT_FALLBACK_ENABLED) {
        tenantId.value = String(draft.tenantId ?? tenantId.value)
      }
      vcppsId.value = String(draft.vcppsId ?? vcppsId.value)
      modelingTypeId.value = (draft.modelingTypeId as ModelingTypeId) ?? modelingTypeId.value
      if (Array.isArray(draft.selectedDescriptiveModels)) {
        selectedDescriptiveModels.value = normalizeSelectedDescriptiveModels(draft.selectedDescriptiveModels as string[])
      } else if (Array.isArray(draft.goals)) {
        selectedDescriptiveModels.value = normalizeSelectedDescriptiveModels(
          (draft.goals as string[]).filter((goal) => DESCRIPTIVE_MODEL_OPTIONS.some((model) => model.id === goal))
        )
      }
      if (typeof draft.agenticEnabled === 'boolean') {
        agenticEnabled.value = draft.agenticEnabled
      } else {
        const legacyType = String(draft.modelingTypeId ?? '')
        agenticEnabled.value = legacyType === 'agentic_orchestration' || legacyType === 'governed_knowledge'
      }
      goals.value = Array.isArray(draft.goals) ? draft.goals as ModelingGoalId[] : goals.value
      streamId.value = String(draft.streamId ?? streamId.value)
      horizon.value = String(draft.horizon ?? horizon.value)
      const draftSkus = Array.isArray(draft.multiSkus) ? (draft.multiSkus as string[]) : []
      skuMode.value = normalizeSkuMode(draft.skuMode, draftSkus)
      singleSku.value = String(draft.singleSku ?? singleSku.value)
      multiSkus.value = Array.isArray(draft.multiSkus) ? draft.multiSkus as string[] : multiSkus.value
      productFamily.value = String(draft.productFamily ?? productFamily.value)
      timeStart.value = String(draft.timeStart ?? timeStart.value)
      timeEnd.value = String(draft.timeEnd ?? timeEnd.value)
      userId.value = String(draft.userId ?? userId.value)
    }
  } catch {
    // keep defaults if draft is malformed
  }
  if (inheritedTenantId.value && !platformTenantId.value) {
    // Parent shell often injects Companies._id; keep it only until /api/session
    // resolves SubscriptionTenant._id into platformTenantId.
    tenantId.value = inheritedTenantId.value
  }

  await loadSessionProfile()

  if (!requiresOrganizationSelection.value) {
    await loadVcppsOptions(effectiveTenantId.value || undefined)
  }
  if (vcppsId.value && !vcppsOptions.value.some((v) => v.id === vcppsId.value)) {
    vcppsId.value = ''
  }

  syncLegacyModelingType()
  syncGoalsWithConfiguration(true)
  void loadRecentHistory()
})

watch(
  [tenantId, vcppsId, modelingTypeId, selectedDescriptiveModels, agenticEnabled, goals, streamId, horizon, skuMode, singleSku, multiSkus, productFamily, timeStart, timeEnd, userId],
  () => {
    window.localStorage.setItem(
      DRAFT_STORAGE_KEY,
      JSON.stringify({
        tenantId: effectiveTenantId.value,
        vcppsId: vcppsId.value,
        modelingTypeId: modelingTypeId.value,
        selectedDescriptiveModels: selectedDescriptiveModels.value,
        agenticEnabled: agenticEnabled.value,
        goals: goals.value,
        streamId: streamId.value,
        horizon: horizon.value,
        skuMode: skuMode.value,
        singleSku: singleSku.value,
        multiSkus: multiSkus.value,
        productFamily: productFamily.value,
        timeStart: timeStart.value,
        timeEnd: timeEnd.value,
        userId: userId.value,
      })
    )
  },
  { deep: true }
)

async function submitContract(contract: ModelingContextContract) {
  submitting.value = true
  submitNotice.value = ''
  if (!saveIdempotencyKey.value) {
    saveIdempotencyKey.value = globalThis.crypto?.randomUUID?.() ?? `save-${Date.now()}`
  }
  try {
    const persisted = await createModelingContext(contract, saveIdempotencyKey.value)
    saveIdempotencyKey.value = ''
    submitNotice.value = 'Configuration saved. Opening dashboard with the selected setup.'
    window.localStorage.removeItem(DRAFT_STORAGE_KEY)
    emit('setContext', persisted)
  } catch (e) {
    const msg = humanizeRunSetupError(e instanceof Error ? e.message : 'Modeling context persistence failed')
    errors.value = [
      'Could not save configuration to the server.',
      'Run compute did not complete for this context. Please fix the issue and retry.',
      msg,
    ]
    submitNotice.value = 'Save failed. Staying on this page so you can retry with a valid run context.'
    return
  } finally {
    submitting.value = false
  }
}

async function handleProduce() {
  const errs: string[] = []
  const agenticDependencyMessage = 'Please select at least one descriptive AI/ML model before enabling Agentic (GenAI) Modeling.'
  if (!effectiveTenantId.value) errs.push('Tenant context is required (inherited session or live organization selection).')
  if (!vcppsId.value) errs.push('Please select a vCPPS.')
  if (selectedDescriptiveModels.value.length === 0) errs.push('Select at least one descriptive AI/ML model.')
  if (agenticEnabled.value && selectedDescriptiveModels.value.length === 0) {
    errs.push(agenticDependencyMessage)
    window.alert(agenticDependencyMessage)
  }
  if (!modelingTypeId.value) errs.push('Please select a Modeling Type.')
  const invalidGoals = goals.value.filter((goal) => !allowedGoalIds.value.includes(goal))
  if (invalidGoals.length > 0) {
    errs.push('Selected Modeling Goals are not valid for the current model configuration.')
  }
  const requiredDescriptiveGoalIds = descriptiveGoalOptions.value.map((goal) => goal.id)
  const selectedDescriptiveGoalCount = goals.value.filter((goal) => requiredDescriptiveGoalIds.includes(goal)).length
  if (selectedDescriptiveModels.value.length > 0 && selectedDescriptiveGoalCount === 0) {
    errs.push('Select at least one descriptive Modeling Goal for the selected descriptive AI/ML models.')
  }
  if (goals.value.length === 0) errs.push('Select at least one Modeling Goal.')
  if (!SHOW_MODELING_STREAM_SELECTOR && !streamId.value) streamId.value = DEFAULT_MODELING_STREAM_ID
  if (SHOW_MODELING_STREAM_SELECTOR && !streamId.value) errs.push('Please select a Modeling Stream.')
  if (!horizon.value) errs.push('Please select a Production Horizon.')
  if (resolvedSkuValues.value.length === 0) errs.push('Please select at least one SKU value for the selected SKU mode.')
  if (!timeStart.value || !timeEnd.value) errs.push('Please set a time window.')
  if (timeStart.value >= timeEnd.value) errs.push('Start time must be before end time.')
  if (vcppsId.value && !telemetryWindowLoading.value && telemetryWindow.value && Number(telemetryWindow.value.row_count ?? 0) <= 0) {
    errs.push('The selected time window has no telemetry rows. Widen Start and End inside the available data range.')
  }
  if (telemetryWindow.value?.available_start_utc && telemetryWindow.value?.available_end_utc) {
    const minLocal = new Date(telemetryWindow.value.available_start_utc)
    const maxLocal = new Date(telemetryWindow.value.available_end_utc)
    const minStr = new Date(minLocal.getTime() - minLocal.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    const maxStr = new Date(maxLocal.getTime() - maxLocal.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    if (timeStart.value < minStr || timeEnd.value > maxStr) {
      errs.push('Time window must be within available vCPPS production telemetry window.')
    }
  }

  if (errs.length > 0) {
    errors.value = errs
    return
  }
  errors.value = []

  const contract = buildContract()
  await submitContract(contract)
}
</script>

<template>
  <div class="w-full min-h-screen bg-[#F4F5F7] dark:bg-[#0F0F10] text-slate-900 dark:text-slate-100 flex flex-col text-[15px]">
    <Transition name="fade">
      <div
        v-if="showViewportLoading"
        class="fixed inset-0 z-50 flex items-center justify-center bg-[#F4F5F7]/70 dark:bg-[#0F0F10]/72 backdrop-blur-sm"
      >
        <div class="taaib-fade-in w-full max-w-md mx-4 rounded-2xl border border-amber-200/60 dark:border-white/15 bg-white/95 dark:bg-[rgba(20,20,20,0.92)] shadow-2xl px-6 py-6">
          <div class="flex items-center gap-3">
            <div class="relative h-10 w-10 flex items-center justify-center">
              <div class="absolute inset-0 rounded-full border-2 border-brand-amber/35 taaib-pulse-ring" />
              <div class="h-2.5 w-2.5 rounded-full bg-brand-amber" />
            </div>
            <div>
              <div class="text-sm font-semibold text-gray-900 dark:text-slate-100">{{ viewportLoadingLabel }}</div>
              <div class="text-xs text-gray-500 dark:text-slate-400">Preparing dashboard context and telemetry assets</div>
            </div>
          </div>
          <div class="mt-4 h-1.5 w-full rounded-full bg-gray-200 dark:bg-white/10 overflow-hidden">
            <div class="h-full rounded-full bg-gradient-to-r from-brand-burnt to-brand-amber dark:from-brand-amber dark:to-brand-hover taaib-loading-bar" />
          </div>
        </div>
      </div>
    </Transition>

    <div class="tiemac-topbar min-h-[86px] md:min-h-[90px] px-5 md:px-7 py-3.5 md:py-4 flex items-center justify-between gap-4 md:gap-6">
      <div class="flex items-center gap-3 min-w-0">
        <BrandMark subtitle="Modeling Configuration" compact />
      </div>
      <div class="flex items-center gap-2">
        <button
          v-if="props.canExitConfiguration"
          type="button"
          class="tiemac-topbar-btn inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] whitespace-nowrap"
          @click="emit('exitConfiguration')"
        >
          Back to Dashboard
        </button>
        <button
          type="button"
          class="tiemac-topbar-btn inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px]"
          @click="settingsOpen = !settingsOpen"
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
          Settings
        </button>

        <TenantLogo
          :src="tenantLogoUrl"
          :tenant-name="tenantName"
          compact
        />
      </div>
    </div>

    <div
      v-if="settingsOpen"
      class="px-5 md:px-7 py-3.5"
      :class="props.theme === 'dark' ? 'border-b border-[#4a3d33] bg-[#262220]/96 text-[#f7ebde]' : 'border-b border-amber-200 bg-amber-50/85 text-slate-800'"
    >
      <div class="max-w-[1500px] mx-auto">
        <div
          class="rounded-xl px-4 py-3.5 md:px-5 md:py-4"
          :class="props.theme === 'dark' ? 'border border-[#5d5147] bg-[#2f2926] text-[#f7ebde]' : 'border border-amber-200 bg-white/90 text-slate-800'"
        >
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-3.5 md:gap-4">
            <div class="min-w-0">
              <div
                class="text-[11px] uppercase tracking-[0.08em]"
                :class="props.theme === 'dark' ? 'text-[#fff3e4]' : 'text-amber-800'"
              >
                Display Preferences
              </div>
              <div
                class="mt-0.5 text-[15px]"
                :class="props.theme === 'dark' ? 'text-[#f7ebde]' : 'text-slate-800'"
              >
                Appearance mode:
                <span
                  class="font-semibold"
                  :class="props.theme === 'dark' ? 'text-[#fff7ef]' : 'text-slate-950'"
                >
                  {{ props.theme }}
                </span>
              </div>
            </div>
            <button
              type="button"
              class="tiemac-topbar-btn rounded-xl px-3.5 py-2 text-[13px] self-start md:self-auto"
              :class="props.theme === 'light' ? 'border-amber-300 bg-white text-amber-900 hover:border-amber-400 hover:bg-amber-50 hover:text-amber-950' : ''"
              @click="emit('toggleTheme')"
            >
              Toggle {{ props.theme === 'dark' ? 'Light' : 'Dark' }} Mode
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="border-b border-gray-200 dark:border-white/10 px-6 py-4 bg-white dark:bg-[rgba(20,20,20,0.85)]">
      <div class="max-w-[1500px] mx-auto rounded-2xl border border-amber-200 dark:border-white/10 bg-[#F7F4EE] dark:bg-[rgba(40,40,40,0.60)] px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 class="text-[28px] font-semibold text-gray-900 dark:text-slate-100">Configure Your Plant Analysis</h1>
          <p class="mt-1.5 text-[17px] text-gray-700 dark:text-slate-200">
            Choose the plant scope, analysis models, and time window, then open the dashboard.
          </p>
          <div class="mt-3 flex flex-wrap gap-2 text-sm">
            <span class="inline-flex items-center rounded-full border border-amber-300/70 bg-white px-3 py-1.5 font-medium text-brand-burnt dark:border-white/15 dark:bg-white/5 dark:text-brand-amber">1. Select Plant</span>
            <span class="inline-flex items-center rounded-full border border-amber-300/70 bg-white px-3 py-1.5 font-medium text-brand-burnt dark:border-white/15 dark:bg-white/5 dark:text-brand-amber">2. Choose Models</span>
            <span class="inline-flex items-center rounded-full border border-amber-300/70 bg-white px-3 py-1.5 font-medium text-brand-burnt dark:border-white/15 dark:bg-white/5 dark:text-brand-amber">3. Set Scope</span>
            <span class="inline-flex items-center rounded-full border border-amber-300/70 bg-white px-3 py-1.5 font-medium text-brand-burnt dark:border-white/15 dark:bg-white/5 dark:text-brand-amber">4. Set Time Window</span>
          </div>
        </div>
        <div class="shrink-0">
          <button
            type="button"
            class="inline-flex items-center gap-2 px-5 py-3 rounded-xl font-semibold text-white bg-gradient-to-r from-[#ff720d] to-[#e65c00] hover:from-[#ff852e] hover:to-[#ff720d] shadow-lg shadow-orange-500/20 transition-all transform hover:-translate-y-0.5 active:translate-y-0 cursor-pointer"
            title="Immediately open and showcase the Five-Source Adapter Workbench"
            @click="emit('launchDemo')"
          >
            <svg class="w-5 h-5 text-amber-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            <span>Showcase Five-Source Workbench</span>
          </button>
        </div>
      </div>
    </div>

    <div class="flex-1 overflow-y-auto px-6 py-4">
      <div class="max-w-[1500px] mx-auto grid grid-cols-1 xl:grid-cols-[minmax(0,1.45fr)_minmax(360px,420px)] items-start gap-5">
        <div class="space-y-5 xl:order-2 xl:self-start xl:sticky xl:top-0">
          <div class="border border-gray-200 dark:border-slate-700 rounded-2xl p-5 bg-white dark:bg-slate-900/70 space-y-4 shadow-sm">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div class="text-base font-semibold uppercase tracking-wide text-[#ff720d] dark:text-[#ecbe41] mb-1">Selected Plant Summary</div>
                <p class="text-[15px] text-gray-600 dark:text-slate-300">
                  Keep this panel in view while you complete your setup.
                </p>
                <div class="mt-2.5 space-y-2 text-[17px]">
                  <div>
                    <span class="text-gray-500 dark:text-slate-400">Tenant:</span>
                    <span class="ml-1 font-semibold text-gray-900 dark:text-slate-100">{{ selectedTenantDisplay || 'Not selected' }}</span>
                  </div>
                  <div>
                    <span class="text-gray-500 dark:text-slate-400">Plant:</span>
                    <span class="ml-1 font-semibold text-gray-900 dark:text-slate-100">{{ selectedVcppsOption?.name || 'Not selected' }}</span>
                  </div>
                </div>
              </div>
              <div v-if="SHOW_STEP0_DEBUG" class="text-[11px] text-gray-500 dark:text-slate-400">Mode: {{ vcppsSource }}</div>
            </div>

            <div v-if="!vcppsId" class="rounded-xl border border-dashed border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-950/40 px-4 py-4 text-sm text-gray-600 dark:text-slate-300">
              Select a plant instance to view the current setup and available data range.
            </div>
            <div v-else class="space-y-3">
              <div v-if="vcppsContextLoading" class="text-[15px] text-gray-500 dark:text-slate-400">Loading plant summary...</div>
              <div
                v-for="item in baselineSummary"
                :key="item.label"
                class="rounded-lg bg-gray-100 dark:bg-slate-800/70 px-3.5 py-2.5"
              >
                <div class="text-[10px] uppercase tracking-wide text-gray-600 dark:text-slate-300">{{ item.label }}</div>
                <div class="text-[15px] text-gray-800 dark:text-slate-100 break-words mt-0.5">{{ item.value }}</div>
              </div>
              <div v-if="vcppsContextError" class="text-[15px] text-amber-700 dark:text-amber-300">{{ vcppsContextError }}</div>
            </div>

            <div class="rounded-xl bg-gray-100 dark:bg-slate-800/70 px-4 py-3.5">
              <div class="text-base font-semibold text-gray-800 dark:text-slate-100 mb-1">Available Data</div>
              <div v-if="!vcppsId" class="text-[15px] text-gray-600 dark:text-slate-300">Select a plant instance to view available data.</div>
              <div v-else-if="vcppsContextLoading || telemetryWindowLoading" class="text-[15px] text-gray-600 dark:text-slate-300">Loading available data...</div>
              <div v-else-if="telemetryWindow?.available_start_utc && telemetryWindow?.available_end_utc" class="space-y-1">
                <div class="text-[15px] text-gray-800 dark:text-slate-100">Selected window records: {{ formatCount(telemetryWindow.row_count) }}</div>
                <div class="text-[15px] text-gray-700 dark:text-slate-200 break-words">Available data: {{ formatTelemetryRange(telemetryWindow.available_start_utc, telemetryWindow.available_end_utc) }}</div>
              </div>
              <div v-else class="space-y-1">
                <div class="text-[15px] text-gray-800 dark:text-slate-100">Records found: 0</div>
                <div class="text-[15px] text-gray-600 dark:text-slate-300">No live telemetry window detected yet.</div>
              </div>
              <div class="mt-2 text-sm text-gray-500 dark:text-slate-400">If plant data updates, refresh this page before starting a new analysis.</div>
            </div>

            <div class="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/60 px-4 py-3.5 space-y-3">
              <div class="flex items-center justify-between gap-3">
                <div class="text-base font-semibold text-gray-800 dark:text-slate-100">Simulation Control</div>
                <span
                  class="inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold"
                  :class="{
                    'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700/70 dark:bg-emerald-950/40 dark:text-emerald-300': simulationStatusNormalized === 'running',
                    'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-300': simulationStatusNormalized === 'stopped',
                    'border-gray-300 bg-gray-100 text-gray-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200': simulationStatusNormalized !== 'running' && simulationStatusNormalized !== 'stopped',
                  }"
                >
                  {{ simulationStatusLabel }}
                </span>
              </div>

              <div v-if="!vcppsId" class="text-[15px] text-gray-600 dark:text-slate-300">
                Select a plant instance to start or stop simulation.
              </div>

              <div v-else class="space-y-2.5">
                <div v-if="simulationLoading" class="text-[15px] text-gray-600 dark:text-slate-300">Checking current simulation state...</div>
                <div v-else-if="simulationState?.message" class="text-sm text-gray-600 dark:text-slate-300">{{ simulationState.message }}</div>

                <div v-if="!simulationControlsAvailable" class="text-sm text-amber-700 dark:text-amber-300">
                  Controls are currently unavailable from backend configuration.
                </div>

                <div v-if="simulationState?.warnings?.length" class="text-sm text-amber-700 dark:text-amber-300">
                  {{ simulationState.warnings[0] }}
                </div>

                <div v-if="simulationError" class="text-sm text-red-700 dark:text-red-300">{{ simulationError }}</div>
                <div v-else-if="simulationNotice" class="text-sm text-emerald-700 dark:text-emerald-300">{{ simulationNotice }}</div>

                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    class="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-emerald-700/70 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-900/40"
                    :disabled="!canStartSimulation"
                    @click="changeSimulationState('start')"
                  >
                    {{ simulationActionLoading === 'start' ? 'Starting...' : 'Start Simulation' }}
                  </button>
                  <button
                    type="button"
                    class="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-rose-700/70 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-900/40"
                    :disabled="!canStopSimulation"
                    @click="changeSimulationState('stop')"
                  >
                    {{ simulationActionLoading === 'stop' ? 'Stopping...' : 'Stop Simulation' }}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="space-y-5 xl:order-1">
          <div class="border border-gray-200 dark:border-slate-700 rounded-xl p-3.5 bg-gray-50 dark:bg-slate-900/60">
            <div class="text-sm font-semibold text-gray-700 dark:text-slate-200 mb-2">Recent Sessions</div>
            <div v-if="historyError" class="text-sm text-gray-500 dark:text-slate-400">{{ historyError }}</div>
            <div v-else-if="recentSessions.length === 0" class="text-sm text-gray-500 dark:text-slate-400">No prior sessions yet for this tenant and plant instance.</div>
            <div v-else class="space-y-2">
              <div
                v-for="s in visibleRecentSessions"
                :key="s.run_id"
                class="rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-3 py-2"
              >
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    <div class="text-[15px] text-gray-900 dark:text-slate-100 truncate">{{ resolveVcppsLabel(s.vcpps) }}</div>
                    <div class="text-sm text-gray-500 dark:text-slate-400 mt-0.5">{{ formatDateTime(s.created_at) }}</div>
                    <div class="text-sm text-gray-500 dark:text-slate-400 mt-1 truncate">
                      {{ formatSessionSummary(s) }}
                    </div>
                    <div v-if="SHOW_STEP0_DEBUG" class="text-[11px] text-gray-400 dark:text-slate-500 mt-1">Run ID: {{ s.run_id }}</div>
                  </div>
                  <div class="flex shrink-0 gap-2">
                    <button
                      type="button"
                      class="rounded-md border border-gray-300 dark:border-slate-700 px-2.5 py-1.5 text-sm text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
                      @click="resumeSession(s)"
                    >
                      Resume
                    </button>
                    <button
                      type="button"
                      class="rounded-md border border-rose-300 px-2.5 py-1.5 text-sm text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-rose-700/70 dark:text-rose-300 dark:hover:bg-rose-950/40"
                      :disabled="deletingRunId === s.run_id"
                      @click="deleteSession(s)"
                    >
                      {{ deletingRunId === s.run_id ? 'Deleting...' : 'Delete' }}
                    </button>
                  </div>
                </div>
              </div>
              <button
                v-if="canToggleRecentSessions"
                type="button"
                class="text-sm text-[#9d6843] dark:text-[#ecbe41] hover:underline"
                @click="showAllRecentSessions = !showAllRecentSessions"
              >
                {{ showAllRecentSessions ? 'Show fewer sessions' : `Show all sessions (${recentSessions.length})` }}
              </button>
            </div>
          </div>

          <div v-if="submitNotice" class="text-base text-gray-600 dark:text-slate-300">{{ submitNotice }}</div>

          <div class="rounded-xl border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900/50 px-4 py-4 space-y-2.5">
            <div class="text-base font-semibold text-gray-700 dark:text-slate-200">Tenant Scope</div>
            <div class="text-[15px] text-gray-500 dark:text-slate-400">{{ tenantSourceLabel }}</div>
            <div v-if="tenantsLoading" class="text-[15px] text-gray-500 dark:text-slate-400">Loading organizations...</div>

            <div v-if="showManualTenantSelector">
              <label class="block text-base font-semibold text-gray-700 dark:text-slate-200 mb-1.5">
                Organization
              </label>
              <select
                v-model="tenantId"
                :disabled="vcppsLoading || submitting || tenantsLoading"
                class="w-full px-3 py-2.5 border border-gray-300 dark:border-slate-700 rounded text-base bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#9d6843] dark:focus:border-[#ecbe41]/70"
              >
                <option value="" disabled>Select organization</option>
                <option v-for="t in tenantOptions" :key="t.id" :value="t.id">{{ formatTenantOptionLabel(t) }}</option>
              </select>
              <div v-if="tenantsError" class="text-[15px] text-amber-700 dark:text-amber-300 mt-1">{{ tenantsError }}</div>
            </div>

            <div v-else-if="effectiveTenantId" class="text-sm text-gray-800 dark:text-slate-100">
              {{ selectedTenantDisplay || effectiveTenantId }}
            </div>

            <div v-else-if="tenantContextUnavailable" class="text-[15px] text-amber-700 dark:text-amber-300">
              Tenant inheritance is expected but no tenant value is currently available.
            </div>
          </div>

          <div class="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 px-4 py-4">
            <div class="text-base font-semibold text-gray-800 dark:text-slate-100">Guided Workflow</div>
            <p class="mt-1 text-[15px] text-gray-600 dark:text-slate-300">
              Complete each section in order. Required fields are marked with <span class="font-semibold text-red-500">*</span>.
            </p>
          </div>

          <div class="space-y-5" :class="{ 'pointer-events-none opacity-70': tenantsLoading }" :aria-busy="tenantsLoading ? 'true' : 'false'">

          <div class="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 px-4 py-4">
            <label class="block text-base font-semibold text-gray-700 dark:text-slate-200 mb-1.5">
              1. Plant Instance (vCPPS) <span class="text-red-500">*</span>
              <span v-if="vcppsLoading" class="ml-2 font-normal text-gray-500 dark:text-slate-400">Loading plant instances...</span>
              <span v-else-if="SHOW_STEP0_DEBUG" class="ml-2 font-normal text-gray-500 dark:text-slate-400">Mode: {{ vcppsSource }}</span>
            </label>
            <div class="text-[15px] text-gray-500 dark:text-slate-400 mb-2">Select the manufacturing instance that this run should analyze.</div>
            <div v-if="vcppsError" class="text-[15px] text-amber-700 dark:text-amber-300 mb-1.5">{{ vcppsError }}</div>
            <select
              v-model="vcppsId"
              :disabled="plantSelectorDisabled"
              class="w-full px-3 py-2.5 border border-gray-300 dark:border-slate-700 rounded text-base bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#9d6843] dark:focus:border-[#ecbe41]/70"
            >
              <option value="" disabled>{{ plantSelectorPlaceholder }}</option>
              <option v-for="v in vcppsOptions" :key="v.id" :value="v.id">{{ v.name }}</option>
            </select>
            <div v-if="vcppsContextLoading" class="text-[15px] text-gray-500 dark:text-slate-400 mt-1.5">Loading plant summary...</div>
            <div v-if="vcppsEmptyStateMessage" class="text-[15px] text-gray-500 dark:text-slate-400 mt-1.5">{{ vcppsEmptyStateMessage }}</div>
          </div>

          <div class="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 px-4 py-4">
            <div class="text-base font-semibold text-gray-700 dark:text-slate-200 mb-1">
              2. Descriptive AI/ML Models <span class="text-red-500">*</span>
            </div>
            <div class="text-[15px] text-gray-500 dark:text-slate-400 mb-3">Choose one or more descriptive models used for baseline KPI and behavior profiling.</div>
            <div class="space-y-2">
              <label
                v-for="model in DESCRIPTIVE_MODEL_OPTIONS"
                :key="model.id"
                :class="[
                  'flex items-center gap-3 p-3.5 border rounded-lg cursor-pointer transition-colors',
                  selectedDescriptiveModels.includes(model.id)
                    ? 'border-[#ff720d]/45 bg-[#fff4ea] dark:bg-[#3a332f] dark:border-[#ecbe41]/50'
                    : 'border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600',
                ]"
              >
                <input
                  type="checkbox"
                  :checked="selectedDescriptiveModels.includes(model.id)"
                  class="h-4 w-4 flex-shrink-0"
                  @change="toggleDescriptiveModel(model.id)"
                />
                <div>
                  <div class="text-base font-medium text-gray-900 dark:text-slate-100">{{ model.label }}</div>
                  <div class="text-sm text-gray-500 dark:text-slate-400 mt-0.5">{{ model.description }}</div>
                </div>
              </label>

              <label
                :class="[
                  'flex items-center gap-3 p-3.5 border rounded-lg cursor-pointer transition-colors',
                  agenticEnabled
                    ? 'border-[#ff720d]/45 bg-[#fff4ea] dark:bg-[#3a332f] dark:border-[#ecbe41]/50'
                    : 'border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600',
                ]"
              >
                <input
                  v-model="agenticEnabled"
                  type="checkbox"
                  class="h-4 w-4 flex-shrink-0"
                />
                <div>
                  <div class="text-base font-medium text-gray-900 dark:text-slate-100">Agentic (GenAI) Modeling</div>
                  <div class="text-sm text-gray-500 dark:text-slate-400 mt-0.5">Includes Governed Knowledge and Agentic Orchestration capabilities.</div>
                </div>
              </label>
            </div>
          </div>

          <div class="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 px-4 py-4">
            <div class="text-base font-semibold text-gray-700 dark:text-slate-200 mb-1">
              3. Modeling Goals <span class="text-red-500">*</span>
            </div>
            <div class="text-[15px] text-gray-500 dark:text-slate-400 mb-3">Define what this run should optimize and monitor across operations, quality, and sustainability.</div>
            <div class="space-y-3">
              <div
                v-for="group in groupedGoalOptions"
                :key="group.section"
                class="rounded-lg border border-gray-200 dark:border-slate-700 p-3 bg-white dark:bg-slate-900/50"
              >
                <div class="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-slate-400 mb-2">{{ group.section }}</div>
                <div class="space-y-2">
                  <label
                    v-for="g in group.options"
                    :key="g.id"
                    class="flex items-center gap-2.5 cursor-pointer text-gray-900 dark:text-slate-100"
                  >
                    <input
                      type="checkbox"
                      :checked="goals.includes(g.id)"
                      class="w-4 h-4"
                      @change="toggleGoal(g.id)"
                    />
                    <span class="text-base">{{ g.label }}</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div v-if="SHOW_MODELING_STREAM_SELECTOR" class="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 px-4 py-4">
            <div class="text-base font-semibold text-gray-700 dark:text-slate-200 mb-1">
              4. Modeling Stream <span class="text-red-500">*</span>
            </div>
            <div class="text-[15px] text-gray-500 dark:text-slate-400 mb-3">Select the production stream to align models and KPI aggregation logic.</div>
            <div class="space-y-2">
              <label
                v-for="(s, idx) in availableStreams"
                :key="`${s.id}-${idx}`"
                :class="[
                  'flex items-center gap-3 p-3 border rounded-lg cursor-pointer transition-colors',
                  streamId === s.id
                    ? 'border-[#ff720d]/45 bg-[#fff4ea] dark:bg-[#3a332f] dark:border-[#ecbe41]/50'
                    : 'border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600',
                ]"
              >
                <input
                  v-model="streamId"
                  type="radio"
                  name="stream"
                  :value="s.id"
                  class="h-4 w-4 flex-shrink-0"
                />
                <span class="text-base text-gray-900 dark:text-slate-100">{{ s.label }}</span>
              </label>
            </div>
          </div>

          <div class="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 px-4 py-4">
            <label class="block text-base font-semibold text-gray-700 dark:text-slate-200 mb-1.5">
              4. Production Horizon <span class="text-red-500">*</span>
              <span class="ml-2 text-sm font-normal text-gray-500 dark:text-slate-400">Scope only (time window remains explicit below)</span>
            </label>
            <div class="text-[15px] text-gray-500 dark:text-slate-400 mb-2">Use horizon to indicate planning intent while keeping an explicit telemetry window below.</div>
            <select
              v-model="horizon"
              class="w-full px-3 py-2.5 border border-gray-300 dark:border-slate-700 rounded text-base bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#9d6843] dark:focus:border-[#ecbe41]/70"
            >
              <option v-for="h in horizonOptions" :key="h.id" :value="h.id">{{ h.label }}</option>
            </select>
          </div>

          <div class="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 px-4 py-4">
            <div class="text-base font-semibold text-gray-700 dark:text-slate-200 mb-1">
              5. SKU Selection Mode <span class="text-red-500">*</span>
            </div>
            <div class="text-[15px] text-gray-500 dark:text-slate-400 mb-3">Choose whether this run targets one SKU, one product family, or all SKUs.</div>
            <p v-if="selectedVcppsContext && skuOptions.length === 0" class="mb-3 text-sm text-amber-700 dark:text-amber-300">
              This plant document did not return SKU keys. All SKUs mode runs without a SKU filter.
            </p>
            <div class="space-y-2">
              <label
                v-for="mode in SKU_MODE_OPTIONS"
                :key="mode.id"
                :class="[
                  'flex items-center gap-3 p-3.5 border rounded-lg cursor-pointer transition-colors',
                  skuMode === mode.id
                    ? 'border-[#ff720d]/45 bg-[#fff4ea] dark:bg-[#3a332f] dark:border-[#ecbe41]/50'
                    : 'border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600',
                ]"
              >
                <input
                  v-model="skuMode"
                  type="radio"
                  name="skuMode"
                  :value="mode.id"
                  class="h-4 w-4 flex-shrink-0"
                />
                <div>
                  <div class="text-base font-medium text-gray-900 dark:text-slate-100">{{ mode.label }}</div>
                  <div class="text-sm text-gray-500 dark:text-slate-400 mt-0.5">{{ mode.description }}</div>
                </div>
              </label>
            </div>
          </div>

          <div class="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 px-4 py-4">
            <label class="block text-base font-semibold text-gray-700 dark:text-slate-200 mb-1.5">
              6. SKU Values <span class="text-red-500">*</span>
            </label>
            <select
              v-if="skuMode === 'single'"
              v-model="singleSku"
              class="w-full px-3 py-2.5 border border-gray-300 dark:border-slate-700 rounded text-base bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#9d6843] dark:focus:border-[#ecbe41]/70"
            >
              <option v-for="s in skuOptions" :key="s.id" :value="s.id">{{ s.label }}</option>
            </select>
            <select
              v-else-if="skuMode === 'family'"
              v-model="productFamily"
              class="w-full px-3 py-2.5 border border-gray-300 dark:border-slate-700 rounded text-base bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#9d6843] dark:focus:border-[#ecbe41]/70"
            >
              <option v-for="f in productFamilyOptions" :key="f.id" :value="f.id">{{ f.label }}</option>
            </select>
            <div v-else class="rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900/60 px-3 py-2.5 text-[15px] text-gray-600 dark:text-slate-300">
              Using all available SKUs for this selected plant context.
            </div>
            <div class="text-[15px] text-gray-500 dark:text-slate-400 mt-1.5">Selected scope: {{ selectedScopeSummary }}</div>
          </div>

          <div class="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 px-4 py-4">
            <div class="text-base font-semibold text-gray-700 dark:text-slate-200 mb-2">
              7. Time Window <span class="text-red-500">*</span>
            </div>
            <div class="text-[15px] text-gray-500 dark:text-slate-400 mb-2.5">
              <span v-if="telemetryWindowLoading">Checking available telemetry…</span>
              <span v-else-if="telemetryProviderLabel(telemetryWindow?.source) && telemetryWindow?.available_start_utc && telemetryWindow?.available_end_utc">
                Selected window: {{ formatCount(telemetryWindow.row_count) }} data points, sensors and actuators, whole plant ({{ telemetryProviderLabel(telemetryWindow?.source) }}). Available data: {{ formatTelemetryRange(telemetryWindow.available_start_utc, telemetryWindow.available_end_utc) }}.
              </span>
              <span v-else-if="telemetryWindowError">Telemetry window unavailable ({{ telemetryWindowError }}). You can still proceed, but results may fall back.</span>
              <span v-else class="text-gray-400 dark:text-slate-500">Select a Plant Instance (vCPPS) to validate available telemetry window.</span>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div>
                <label class="text-base text-gray-500 dark:text-slate-400 mb-1 block">Start</label>
                <input
                  v-model="timeStart"
                  type="datetime-local"
                  class="w-full px-3 py-2.5 border border-gray-300 dark:border-slate-700 rounded text-base bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#9d6843] dark:focus:border-[#ecbe41]/70"
                />
              </div>
              <div>
                <label class="text-base text-gray-500 dark:text-slate-400 mb-1 block">End</label>
                <input
                  v-model="timeEnd"
                  type="datetime-local"
                  class="w-full px-3 py-2.5 border border-gray-300 dark:border-slate-700 rounded text-base bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#9d6843] dark:focus:border-[#ecbe41]/70"
                />
              </div>
            </div>
            <div v-if="timeWindowInverted" class="text-[15px] text-amber-700 dark:text-amber-300 mt-2">
              Start must be before End. The other field stays as you left it — set End after Start (13 Oct 11:45 → 15:45).
            </div>
          </div>

          <div v-if="SHOW_MANUAL_USER_SELECTOR" class="rounded-xl border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900/40 px-4 py-3.5">
            <div class="text-base font-semibold text-gray-600 dark:text-slate-300 mb-1.5">
              User
            </div>
            <div class="space-y-1.5 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-2.5">
              <label
                v-for="u in USER_OPTIONS"
                :key="u.id"
                class="flex items-center gap-2 cursor-pointer text-gray-700 dark:text-slate-200"
              >
                <input v-model="userId" type="radio" name="user" :value="u.id" class="h-4 w-4 flex-shrink-0" />
                <span class="text-base">{{ u.label }}</span>
              </label>
            </div>
          </div>

          <div
            v-if="errors.length > 0"
            class="border border-red-200 dark:border-red-500/40 bg-red-50 dark:bg-red-950/20 rounded-xl p-3.5 text-base text-red-700 dark:text-red-300 space-y-1"
          >
            <div v-for="(e, i) in errors" :key="i">• {{ e }}</div>
          </div>

          <div class="pt-2 pb-10">
            <button
              type="button"
              :disabled="submitting || tenantsLoading"
              class="w-full py-3.5 tiemac-btn-primary text-[17px] font-semibold rounded-xl transition-colors disabled:opacity-60"
              @click="handleProduce"
            >
              {{ submitting ? 'Saving configuration…' : 'Open Dashboard' }}
            </button>
          </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
