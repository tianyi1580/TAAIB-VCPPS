<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useModelingContext } from '../composables/useModelingContext'
import { useGenAi } from '../composables/useGenAi'
import SavedTelemetryEvidence from './SavedTelemetryEvidence.vue'
import { useDashboardData } from '../composables/useDashboardData'
import { formatLocalTimeRange, humanizeIdentifier } from '../utils/displayLabels'
defineProps<{
  onNavigateToOptimization?: () => void
}>()

const emit = defineEmits<{ navigateToOptimization: []; navigateToRootCause: []; navigateToReviewQueue: [] }>()

const { context } = useModelingContext()
const { data: dashboardData } = useDashboardData(context)
const { explainResult, recommendResult, explainViaAgentic, recommendViaAgentic, draftLogicViaAgentic, createReviewRequest, decideReviewRequest, applyReviewRequest, isLoading, activeAction, error, clearGenAiState, savedTelemetryEvidence, savedTelemetryGaps, savedTelemetryCorrelation } = useGenAi()
const lastQuestion = ref<string>('')
const showTechnicalContext = ref(false)
const humanReviewRequested = ref(false)
const reviewRequestStatus = ref<{ requestId: string; status: string; createdAt: string } | null>(null)
const reviewDecisionStatus = ref<'pending_review' | 'approved' | 'rejected' | 'applied' | 'apply_failed' | null>(null)
const reviewDecisionNote = ref('')
const applyTarget = ref<'plc_rule' | 'bp_machine' | 'ambp_machine'>('plc_rule')
const applyRuleId = ref('')
const applySku = ref('')
const applyProcessAreaId = ref('')
const applyMachineId = ref('')
const applyPayloadText = ref('{}')
const applyStatusText = ref<string>('')
const interactionMode = ref<'quick' | 'human_in_loop'>('quick')
const modeLocked = ref(false)
const hitlStage = ref<'scope' | 'plan' | 'retrieve' | 'analyze' | 'ready'>('scope')
const selectedLine = ref<string>('context_stream')
const selectedProcessArea = ref<string>('all')
const selectedTimeWindow = ref<'context' | 'last_15m' | 'last_30m' | 'last_1h' | 'last_2h' | 'last_4h' | 'last_8h' | 'last_24h'>('context')
const selectedGoal = ref<
  | 'explain_system_behavior'
  | 'recommend_actions'
  | 'restore_throughput'
  | 'reduce_defects'
  | 'maintenance_guidance'
  | 'incident_recall'
  | 'constraint_lookup'
  | 'validate_constraints'
  | 'draft_control_logic'
  | 'improve_energy'
>('explain_system_behavior')
const includeTelemetry = ref(true)
const includeAas = ref(true)
const includeModels = ref(true)
const includeGrasp = ref(true)
const questionValidationError = ref<string>('')
const retrievedEvidencePreview = ref<string[]>([])
const draftLogicResult = ref<{
  success?: boolean
  output?: Record<string, unknown>
  jobId?: string
  approvalRequired?: boolean
  simulationPrecheckRequired?: boolean
  reviewRequestId?: string
  reviewRequestStatus?: string
  error?: string
  enforcement?: {
    stage?: string
    message?: string
    missingItems?: string[]
    enforcementReport?: Record<string, unknown>
  }
} | null>(null)
const isExplainLoading = computed(() => isLoading.value && activeAction.value === 'explain')
const isRecommendLoading = computed(() => isLoading.value && activeAction.value === 'recommend')
const isDraftLoading = computed(() => isLoading.value && activeAction.value === 'draft_logic')
const isReviewRequestLoading = computed(() => isLoading.value && activeAction.value === 'review_request')
const isReviewDecisionLoading = computed(() => isLoading.value && activeAction.value === 'review_decision')
const isReviewApplyLoading = computed(() => isLoading.value && activeAction.value === 'review_apply')
const loadingMessage = computed(() => {
  if (!isLoading.value) return ''
  if (isRecommendLoading.value) return 'Generating recovery plan with enforced constraints...'
  if (isDraftLoading.value) return 'Generating draft logic template and running enforcement checks...'
  if (isReviewRequestLoading.value) return 'Submitting human review request...'
  if (isReviewDecisionLoading.value) return 'Recording reviewer decision...'
  if (isReviewApplyLoading.value) return 'Applying approved change to vCPPS...'
  return 'Querying RAG pipeline (Director -> Helper -> Booster)...'
})
const hasExplain = computed(() => Boolean(explainResult.value?.explanation))
const organizationLabel = computed(() => humanizeIdentifier(context.value?.tenantId))
const plantLabel = computed(() => humanizeIdentifier(context.value?.vcppsId))
const streamLabel = computed(() => humanizeIdentifier(context.value?.streamId))
const runLabel = computed(() => (context.value?.runId ? 'Active session' : '—'))
const timeWindowLabel = computed(() => {
  if (!context.value) return '—'
  return formatLocalTimeRange(context.value.timeRangeStartUtc, context.value.timeRangeEndUtc)
})
const isHitlMode = computed(() => interactionMode.value === 'human_in_loop')
const canToggleMode = computed(() => !isLoading.value && !modeLocked.value)
const processAreaOptions = computed(() => {
  const zones = dashboardData.value?.zoneStatus ?? []
  return zones.map((z) => ({ id: z.zoneId, label: z.zoneName || z.zoneId }))
})
const lineOptions = computed(() => {
  const fromZones = (dashboardData.value?.zoneStatus ?? []).map((z) => ({ id: z.zoneId, label: `Process Area ${z.zoneId}` }))
  return [{ id: 'context_stream', label: `Context stream (${context.value?.streamId ?? 'stream'})` }, ...fromZones]
})
const hitlProgressLabel = computed(() => {
  if (!isHitlMode.value) return 'Quick mode'
  const labels: Record<string, string> = {
    scope: 'Step 1/5 Scope',
    plan: 'Step 2/5 Evidence plan',
    retrieve: 'Step 3/5 Retrieve evidence',
    analyze: 'Step 4/5 Summarize and analyze',
    ready: 'Step 5/5 Ready to ask',
  }
  return labels[hitlStage.value] || 'Human-in-the-loop'
})
const draftOutputEntries = computed<Array<[string, unknown]>>(() => {
  const output = draftLogicResult.value?.output
  if (!output || typeof output !== 'object' || Array.isArray(output)) return []
  return Object.entries(output as Record<string, unknown>)
})

function handleNavigate() {
  emit('navigateToOptimization')
}

const GOAL_PRIORITY: Array<typeof selectedGoal.value> = [
  'recommend_actions',
  'draft_control_logic',
  'validate_constraints',
  'maintenance_guidance',
  'incident_recall',
  'constraint_lookup',
  'explain_system_behavior',
]

function mapStepGoalToAssistantGoal(goal: string): typeof selectedGoal.value | null {
  const g = String(goal || '').trim().toLowerCase()
  if (!g) return null
  if (g === 'recommend_actions') return 'recommend_actions'
  if (g === 'draft_control_logic') return 'draft_control_logic'
  if (g === 'validate_constraints') return 'validate_constraints'
  if (g === 'maintenance_guidance') return 'maintenance_guidance'
  if (g === 'incident_recall') return 'incident_recall'
  if (g === 'constraint_lookup') return 'constraint_lookup'
  if (g === 'explain_system_behavior') return 'explain_system_behavior'
  if (g === 'forecasting') return 'restore_throughput'
  if (g === 'predictive_maintenance') return 'maintenance_guidance'
  if (g === 'anomaly_detection') return 'explain_system_behavior'
  return null
}

function deriveAssistantGoalFromContext(): typeof selectedGoal.value {
  const contextGoals = context.value?.modelingGoals ?? []
  const mapped = contextGoals
    .map((goal) => mapStepGoalToAssistantGoal(goal))
    .filter((goal): goal is typeof selectedGoal.value => Boolean(goal))
  if (!mapped.length) return 'explain_system_behavior'
  for (const preferred of GOAL_PRIORITY) {
    if (mapped.includes(preferred)) return preferred
  }
  return mapped[0]
}

async function requestHumanReview() {
  if (!recommendResult.value || isReviewRequestLoading.value) return
  const summary = recommendResult.value.recommendations.slice(0, 3).join(' | ')
  const response = await createReviewRequest({
    runId: context.value?.runId,
    tenantId: context.value?.tenantId,
    plantId: context.value?.vcppsId,
    userId: context.value?.userId,
    userDisplayName: context.value?.userDisplayName,
    sourceJobId: explainResult.value?.raw?.job_id ?? undefined,
    sourceType: 'recommend',
    goal: selectedGoal.value,
    summary: summary || 'Recovery plan generated by assistant.',
    recommendation: recommendResult.value.estimatedImprovement,
    context: {
      stream_id: context.value?.streamId,
      horizon: context.value?.horizon,
      sku: context.value?.sku,
      process_area: selectedProcessArea.value,
      line_id: resolveLineId(),
      time_window: resolveTimeWindow(),
      modeling_goals: context.value?.modelingGoals ?? [],
      interaction_mode: interactionMode.value,
      workflow_stage: hitlStage.value,
    },
    evidenceRefs: recommendResult.value.evidenceUsed,
    rawPayload: {
      recommend_result: recommendResult.value,
      explain_job_id: explainResult.value?.raw?.job_id ?? null,
    },
  })
  if (!response.success) {
    globalThis.alert(response.error || 'Failed to create human review request.')
    return
  }
  humanReviewRequested.value = true
  reviewRequestStatus.value = {
    requestId: response.data.request_id,
    status: response.data.status,
    createdAt: response.data.created_at,
  }
  reviewDecisionStatus.value = response.data.status
}

function draftReviewRequestId(): string | null {
  return draftLogicResult.value?.reviewRequestId || reviewRequestStatus.value?.requestId || null
}

async function approveDraftReviewRequest() {
  const requestId = draftReviewRequestId()
  if (!requestId || isReviewDecisionLoading.value) return
  const response = await decideReviewRequest({
    requestId,
    decision: 'approve',
    reviewerId: context.value?.userId,
    reviewerDisplayName: context.value?.userDisplayName,
    note: reviewDecisionNote.value || 'Approved from GenAI Assistant.',
    simulationPrecheckPassed: true,
  })
  if (!response.success) {
    globalThis.alert(response.error || 'Failed to record approval decision.')
    return
  }
  reviewDecisionStatus.value = response.data.status
}

async function rejectDraftReviewRequest() {
  const requestId = draftReviewRequestId()
  if (!requestId || isReviewDecisionLoading.value) return
  const response = await decideReviewRequest({
    requestId,
    decision: 'reject',
    reviewerId: context.value?.userId,
    reviewerDisplayName: context.value?.userDisplayName,
    note: reviewDecisionNote.value || 'Rejected from GenAI Assistant.',
  })
  if (!response.success) {
    globalThis.alert(response.error || 'Failed to record rejection decision.')
    return
  }
  reviewDecisionStatus.value = response.data.status
}

function ensureApplyPayloadSeeded() {
  if (!draftLogicResult.value?.output) return
  if (applyPayloadText.value.trim() === '{}' || applyPayloadText.value.trim() === '') {
    applyPayloadText.value = JSON.stringify(draftLogicResult.value.output, null, 2)
  }
}

async function applyApprovedDraftToVcpps() {
  const requestId = draftReviewRequestId()
  if (!requestId || isReviewApplyLoading.value) return
  if (reviewDecisionStatus.value !== 'approved') {
    globalThis.alert('Approve the review request before applying to vCPPS.')
    return
  }
  if (applyTarget.value === 'plc_rule' && !applyRuleId.value.trim()) {
    globalThis.alert('Rule ID is required for PLC Rule apply target.')
    return
  }
  if (applyTarget.value !== 'plc_rule') {
    if (!applySku.value.trim() || !applyProcessAreaId.value.trim() || !applyMachineId.value.trim()) {
      globalThis.alert('SKU, Process Area ID, and Machine ID are required for BP/AMBP apply target.')
      return
    }
  }
  let parsedPayload: Record<string, unknown>
  try {
    parsedPayload = JSON.parse(applyPayloadText.value || '{}') as Record<string, unknown>
  } catch {
    globalThis.alert('Apply payload is not valid JSON.')
    return
  }
  const response = await applyReviewRequest({
    requestId,
    applyTarget: applyTarget.value,
    requestPayload: parsedPayload,
    simulationPrecheckPassed: true,
    note: reviewDecisionNote.value || undefined,
    ruleId: applyRuleId.value || undefined,
    sku: applySku.value || undefined,
    processAreaId: applyProcessAreaId.value || undefined,
    machineId: applyMachineId.value || undefined,
    reviewerId: context.value?.userId,
    reviewerDisplayName: context.value?.userDisplayName,
  })
  if (!response.success) {
    globalThis.alert(response.error || 'Apply action failed.')
    return
  }
  reviewDecisionStatus.value = response.data.status
  applyStatusText.value = `Apply status: ${response.data.status} (platform status ${response.data.apply_result?.platform_status_code ?? 'unknown'})`
}

function resolveMachineIds(): string[] {
  const all = dashboardData.value?.zoneStatus?.map((z) => z.zoneId) ?? []
  if (selectedProcessArea.value === 'all') return all
  return all.includes(selectedProcessArea.value) ? [selectedProcessArea.value] : all
}

function resolveLineId(): string {
  return selectedLine.value
}

function validateSavedTelemetrySelection(): boolean {
  if (includeTelemetry.value && context.value?.runId &&
      (selectedTimeWindow.value !== 'context' || selectedProcessArea.value !== 'all' || selectedLine.value !== 'context_stream')) {
    clearGenAiState()
    questionValidationError.value = 'Telemetry uses the saved workflow scope and window. Return to the saved selection, or save a workflow for the narrower scope.'
    return false
  }
  return true
}

function resolveTimeWindow() {
  const now = new Date()
  const contextStart = context.value?.timeRangeStartUtc
  const contextEnd = context.value?.timeRangeEndUtc
  if (selectedTimeWindow.value === 'context' && contextStart && contextEnd) {
    return { start: contextStart, end: contextEnd }
  }
  if (selectedTimeWindow.value === 'last_15m') {
    return { start: new Date(now.getTime() - 15 * 60 * 1000).toISOString(), end: now.toISOString() }
  }
  if (selectedTimeWindow.value === 'last_30m') {
    return { start: new Date(now.getTime() - 30 * 60 * 1000).toISOString(), end: now.toISOString() }
  }
  if (selectedTimeWindow.value === 'last_1h') {
    return { start: new Date(now.getTime() - 60 * 60 * 1000).toISOString(), end: now.toISOString() }
  }
  if (selectedTimeWindow.value === 'last_2h') {
    return { start: new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(), end: now.toISOString() }
  }
  if (selectedTimeWindow.value === 'last_4h') {
    return { start: new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString(), end: now.toISOString() }
  }
  if (selectedTimeWindow.value === 'last_8h') {
    return { start: new Date(now.getTime() - 8 * 60 * 60 * 1000).toISOString(), end: now.toISOString() }
  }
  return { start: new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString(), end: now.toISOString() }
}

function isSpecificOperationalQuestion(question: string): boolean {
  const q = question.toLowerCase()
  const broad = ['explain everything', 'summarize everything', 'how is it going', 'status update']
  if (broad.some((b) => q.includes(b))) return false
  const topic = ['throughput', 'oee', 'anomaly', 'forecast', 'maintenance', 'quality', 'energy', 'regime', 'downtime', 'sensor']
  const hasTopic = topic.some((t) => q.includes(t))
  const hasScopeSignal = ['line', 'zone', 'machine', 'asset', 'shift', 'window', 'last', 'hour', 'today'].some((s) => q.includes(s))
  return hasTopic && (hasScopeSignal || q.split(/\s+/).length >= 6)
}

function switchInteractionMode(mode: 'quick' | 'human_in_loop') {
  if (!canToggleMode.value) return
  interactionMode.value = mode
  questionValidationError.value = ''
  if (mode === 'human_in_loop') {
    hitlStage.value = 'scope'
  }
}

function resetSessionMode() {
  modeLocked.value = false
  questionValidationError.value = ''
  if (isHitlMode.value) hitlStage.value = 'scope'
}

function clearSession() {
  // Clear all generated artifacts and unlock mode switching.
  clearGenAiState()
  lastQuestion.value = ''
  draftLogicResult.value = null
  questionValidationError.value = ''
  modeLocked.value = false
  hitlStage.value = 'scope'
  selectedLine.value = 'context_stream'
  selectedProcessArea.value = 'all'
  selectedTimeWindow.value = 'context'
  selectedGoal.value = 'explain_system_behavior'
  includeTelemetry.value = true
  includeAas.value = true
  includeModels.value = true
  includeGrasp.value = true
  retrievedEvidencePreview.value = []
  humanReviewRequested.value = false
  reviewRequestStatus.value = null
  reviewDecisionStatus.value = null
  reviewDecisionNote.value = ''
  applyTarget.value = 'plc_rule'
  applyRuleId.value = ''
  applySku.value = ''
  applyProcessAreaId.value = ''
  applyMachineId.value = ''
  applyPayloadText.value = '{}'
  applyStatusText.value = ''
  selectedGoal.value = deriveAssistantGoalFromContext()
}

function buildHitlQuestion(): string {
  const zoneLabel = selectedProcessArea.value === 'all'
    ? 'the selected process scope'
    : (processAreaOptions.value.find((z) => z.id === selectedProcessArea.value)?.label || selectedProcessArea.value)
  const tw = resolveTimeWindow()
  const windowLabel = `${new Date(tw.start).toISOString()} to ${new Date(tw.end).toISOString()}`
  const goalMap: Record<string, string> = {
    explain_system_behavior: `Explain system behavior in ${zoneLabel} during ${windowLabel}, including telemetry patterns, model findings, and likely causes.`,
    recommend_actions: `Recommend prioritized corrective actions for ${zoneLabel} during ${windowLabel}, with constraints and tradeoffs.`,
    restore_throughput: `What should we change to restore throughput in ${zoneLabel} during ${windowLabel} while respecting safety and quality constraints?`,
    reduce_defects: `Analyze likely quality/defect drivers in ${zoneLabel} during ${windowLabel} and suggest corrective actions.`,
    maintenance_guidance: `Provide maintenance guidance for ${zoneLabel} during ${windowLabel} based on health and anomaly evidence.`,
    incident_recall: `Compare this situation in ${zoneLabel} during ${windowLabel} against similar prior incidents and summarize lessons.`,
    constraint_lookup: `List active process constraints relevant to ${zoneLabel} during ${windowLabel} and explain impact.`,
    validate_constraints: `Validate whether recommended actions for ${zoneLabel} during ${windowLabel} satisfy safety and quality constraints.`,
    draft_control_logic: `Draft control-logic-ready guidance for ${zoneLabel} during ${windowLabel} with bounded conditions and approvals.`,
    improve_energy: `How can we improve energy efficiency in ${zoneLabel} during ${windowLabel} without hurting throughput or quality?`,
  }
  return goalMap[selectedGoal.value] ?? goalMap.explain_system_behavior
}

function onRefinePlan() {
  hitlStage.value = 'scope'
}

function onConfirmEvidencePlan() {
  if (!includeTelemetry.value && !includeAas.value && !includeModels.value && !includeGrasp.value) {
    questionValidationError.value = 'Select at least one evidence source in the plan.'
    return
  }
  questionValidationError.value = ''
  hitlStage.value = 'retrieve'
  retrievedEvidencePreview.value = [
    includeTelemetry.value ? 'Telemetry windows queued' : '',
    includeAas.value ? 'AAS slice queued' : '',
    includeModels.value ? 'Descriptive model outputs queued' : '',
    includeGrasp.value ? 'Optimization guidance queued' : '',
  ].filter(Boolean)
}

function onCollectEvidence() {
  hitlStage.value = 'analyze'
}

async function runHitlAnalysis() {
  if (isLoading.value) return
  if (!validateSavedTelemetrySelection()) return
  const question = buildHitlQuestion()
  questionValidationError.value = ''
  modeLocked.value = true
  lastQuestion.value = question
  const timeWindow = resolveTimeWindow()
  await explainViaAgentic(question, {
    telemetryRunId: includeTelemetry.value ? context.value?.runId : undefined,
    tenantId: context.value?.tenantId,
    plantId: context.value?.vcppsId,
    machineIds: resolveMachineIds(),
    timeRangeStartUtc: timeWindow.start,
    timeRangeEndUtc: timeWindow.end,
    sku: context.value?.sku,
    modelingGoals: context.value?.modelingGoals,
    telemetryData: includeTelemetry.value ? buildTelemetryContext() : undefined,
    modelOutputs: includeModels.value ? buildModelOutputsContext() : undefined,
    aasContext: includeAas.value ? buildAASContext() : undefined,
    graspRlArtifacts: includeGrasp.value ? buildGraspRlArtifactsContext() : undefined,
    humanInLoopEnabled: true,
    interactionMode: 'human_in_loop',
    workflowStage: 'analyze',
    scopeContext: {
      line_id: resolveLineId(),
      process_area: selectedProcessArea.value,
      machine_ids: resolveMachineIds(),
      time_window: timeWindow,
      goal: selectedGoal.value,
    },
    evidencePlan: {
      telemetry: includeTelemetry.value,
      aas_context: includeAas.value,
      model_outputs: includeModels.value,
      grasp_rl: includeGrasp.value,
    },
  })
  hitlStage.value = 'ready'
}

/**
 * Build model outputs from dashboard data
 */
function buildModelOutputsContext() {
  if (!dashboardData.value) return undefined
  return {
    anomaly_score: dashboardData.value.insight?.anomalyScore ?? 0,
    anomaly_detected: dashboardData.value.insight?.isAnomaly ?? false,
    anomaly_regime: dashboardData.value.insight?.regime,
    forecast_provenance_mode:
      dashboardData.value.forecast?.provenanceMode ??
      (typeof dashboardData.value.meta?.forecast_provenance_mode === 'string'
        ? dashboardData.value.meta.forecast_provenance_mode
        : 'runtime_trained_baseline'),
    forecast_next_hour:
      dashboardData.value.forecast?.points
        ?.map((p) => (p.predicted == null ? null : Number(p.predicted)))
        .filter((v): v is number => v != null && Number.isFinite(v)) ?? [],
    maintenance_health: dashboardData.value.maintenance?.map((m) => ({ asset: m.assetId, health: m.healthScore })),
  }
}

/**
 * Build AAS context from dashboard data
 */
function buildAASContext() {
  if (!dashboardData.value) return undefined
  return {
    asset_ids: dashboardData.value.zoneStatus?.map((z) => z.zoneId) ?? [],
    zone_status: dashboardData.value.zoneStatus?.map((z) => ({ id: z.zoneId, status: z.statusLabel })) ?? [],
  }
}

/**
 * Build telemetry data from dashboard insights
 */
function buildTelemetryContext() {
  if (!dashboardData.value?.insight) return undefined
  return {
    zone_id: dashboardData.value.insight.zoneId,
    actual_value: dashboardData.value.insight.actual,
    predicted_value: dashboardData.value.insight.predicted,
    residual: dashboardData.value.insight.residual,
    anomaly_score: dashboardData.value.insight.anomalyScore,
    threshold: dashboardData.value.insight.threshold,
    timestamp: dashboardData.value.insight.timestampUtc,
  }
}

/**
 * Build GRASP/RL artifact context from available dashboard signals.
 */
function buildGraspRlArtifactsContext() {
  const serverArtifacts = dashboardData.value?.meta?.grasp_rl_artifacts
  if (serverArtifacts && typeof serverArtifacts === 'object') {
    const status = typeof serverArtifacts.status === 'string' ? serverArtifacts.status : 'unavailable'
    const provenanceMode =
      typeof serverArtifacts.provenance_mode === 'string'
        ? serverArtifacts.provenance_mode
        : 'rule_based_heuristic'
    const regimeSeg =
      serverArtifacts.regime_segmentation && typeof serverArtifacts.regime_segmentation === 'object'
        ? (serverArtifacts.regime_segmentation as Record<string, unknown>)
        : {}
    if (status !== 'available') {
      return {
        status: 'unavailable',
        provenance_mode: provenanceMode,
        missing_inputs: Array.isArray(serverArtifacts.missing_inputs) ? serverArtifacts.missing_inputs : [],
        regimes: {
          active_regime: 'unavailable',
        },
        feature_importance:
          serverArtifacts.feature_importance && typeof serverArtifacts.feature_importance === 'object'
            ? serverArtifacts.feature_importance
            : {},
        policies: [],
      }
    }
    return {
      status: 'available',
      provenance_mode: provenanceMode,
      regimes: {
        active_regime: typeof regimeSeg.current_regime === 'string' ? regimeSeg.current_regime : 'unknown',
      },
      feature_importance:
        serverArtifacts.feature_importance && typeof serverArtifacts.feature_importance === 'object'
          ? serverArtifacts.feature_importance
          : {},
      policies: Array.isArray(serverArtifacts.policy_candidates) ? serverArtifacts.policy_candidates : [],
    }
  }
  if (!dashboardData.value?.insight) return undefined
  const insight = dashboardData.value.insight
  const normalizedRegime = String(insight.regime ?? '').trim().toUpperCase()
  if (!normalizedRegime || normalizedRegime === 'UNAVAILABLE' || normalizedRegime === 'N/A') {
    return {
      status: 'unavailable',
      provenance_mode: 'rule_based_heuristic',
      regimes: { active_regime: 'unavailable' },
      feature_importance: {},
      policies: [],
    }
  }
  return {
    status: 'available',
    provenance_mode: 'rule_based_heuristic',
    regimes: {
      active_regime: insight.regime,
      anomaly_score: insight.anomalyScore,
      confidence_score: insight.confidenceScore,
    },
    feature_importance: {
      residual: Math.abs(insight.residual),
      threshold: insight.threshold,
      dqi: insight.dqi,
    },
    policies: insight.policyProfile ? [{ name: insight.policyProfile, provenance_mode: 'rule_based_heuristic' }] : [],
  }
}

function onSubmit(e: Event) {
  if (isHitlMode.value) {
    questionValidationError.value = 'Use the Human-in-the-Loop stage actions (Scope -> Plan -> Retrieve -> Analyze).'
    return
  }
  const form = e.target as HTMLFormElement
  const input = form.querySelector<HTMLInputElement>('[name=question]')
  const question = input?.value?.trim() ?? ''
  if (!question) {
    questionValidationError.value = 'Please type a question.'
    return
  }
  if (question) {
    if (!validateSavedTelemetrySelection()) return
    questionValidationError.value = ''
    if (isHitlMode.value) {
      if (hitlStage.value !== 'ready') {
        questionValidationError.value = 'Complete all Human-in-the-Loop steps before submitting.'
        return
      }
      if (!isSpecificOperationalQuestion(question)) {
        questionValidationError.value = 'Human-in-the-Loop mode requires a specific scoped operational question. Use Quick mode for broad questions.'
        return
      }
    }
    modeLocked.value = true
    lastQuestion.value = question
    const timeWindow = resolveTimeWindow()
    explainViaAgentic(question, {
      telemetryRunId: includeTelemetry.value ? context.value?.runId : undefined,
      tenantId: context.value?.tenantId,
      plantId: context.value?.vcppsId,
      machineIds: resolveMachineIds(),
      timeRangeStartUtc: timeWindow.start,
      timeRangeEndUtc: timeWindow.end,
      sku: context.value?.sku,
      modelingGoals: context.value?.modelingGoals,
      telemetryData: includeTelemetry.value ? buildTelemetryContext() : undefined,
      modelOutputs: includeModels.value ? buildModelOutputsContext() : undefined,
      aasContext: includeAas.value ? buildAASContext() : undefined,
      graspRlArtifacts: includeGrasp.value ? buildGraspRlArtifactsContext() : undefined,
      humanInLoopEnabled: isHitlMode.value,
      interactionMode: interactionMode.value,
      workflowStage: isHitlMode.value ? hitlStage.value : 'quick',
      scopeContext: {
        process_area: selectedProcessArea.value,
        machine_ids: resolveMachineIds(),
        time_window: timeWindow,
      },
      evidencePlan: {
        telemetry: includeTelemetry.value,
        aas_context: includeAas.value,
        model_outputs: includeModels.value,
        grasp_rl: includeGrasp.value,
      },
    })
    if (input) input.value = ''
  }
}

function onRecommend() {
  if (explainResult.value?.explanation) {
    recommendViaAgentic(
      "Generate recovery plan for the identified issue.",
      "restore-throughput",
      {
        tenantId: context.value?.tenantId,
        plantId: context.value?.vcppsId,
        machineIds: resolveMachineIds(),
        timeRangeStartUtc: resolveTimeWindow().start,
        timeRangeEndUtc: resolveTimeWindow().end,
        sku: context.value?.sku,
        modelingGoals: context.value?.modelingGoals,
        telemetryData: buildTelemetryContext(),
        modelOutputs: buildModelOutputsContext(),
        aasContext: buildAASContext(),
        graspRlArtifacts: buildGraspRlArtifactsContext(),
      }
    )
  }
}

async function onDraftLogic() {
  if (!explainResult.value?.explanation) return
  const response = await draftLogicViaAgentic(
    'Generate a draft no-code PLC logic template to stabilize throughput while respecting current safety and quality constraints.',
    'stabilize-throughput-safely',
    {
      tenantId: context.value?.tenantId,
      plantId: context.value?.vcppsId,
      machineIds: resolveMachineIds(),
      timeRangeStartUtc: resolveTimeWindow().start,
      timeRangeEndUtc: resolveTimeWindow().end,
      sku: context.value?.sku,
      modelingGoals: context.value?.modelingGoals,
      telemetryData: buildTelemetryContext(),
      modelOutputs: buildModelOutputsContext(),
      aasContext: buildAASContext(),
      graspRlArtifacts: buildGraspRlArtifactsContext(),
    }
  )
  draftLogicResult.value = response
  if (response?.reviewRequestStatus) {
    reviewDecisionStatus.value = response.reviewRequestStatus
  }
  ensureApplyPayloadSeeded()
}

function formatDraftKey(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
}

function isSimpleDraftValue(value: unknown): boolean {
  if (value === null || value === undefined) return true
  const type = typeof value
  if (type === 'string' || type === 'number' || type === 'boolean') return true
  return Array.isArray(value) && value.every((item) => {
    const itemType = typeof item
    return item === null || itemType === 'string' || itemType === 'number' || itemType === 'boolean'
  })
}

function formatSimpleDraftValue(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (Array.isArray(value)) return value.map(String).join(', ')
  return String(value)
}

watch(isLoading, (loading) => {
  if (loading) modeLocked.value = true
})

watch(
  () => context.value?.modelingGoals,
  () => {
    if (!modeLocked.value) {
      selectedGoal.value = deriveAssistantGoalFromContext()
    }
  },
  { immediate: true, deep: true }
)
</script>

<template>
  <div class="h-full flex text-gray-900 dark:text-slate-100">
    <div class="flex-1 flex flex-col border-r border-gray-200 dark:border-slate-800 min-h-0">
      <div class="border-b border-gray-200 dark:border-slate-800 px-6 py-3 bg-white/90 dark:bg-[rgba(20,20,20,0.82)] backdrop-blur">
        <div class="flex items-center justify-between gap-3">
          <div>
            <div class="text-sm font-semibold text-brand-burnt dark:text-brand-amber">GenAI Assistant</div>
            <div class="text-[11px] text-gray-500 dark:text-slate-400">
              {{ hitlProgressLabel }}
              <span v-if="modeLocked"> · mode locked to this active session</span>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <div class="inline-flex items-center gap-1 rounded-lg border border-gray-300 dark:border-slate-700 p-1">
            <button
              type="button"
              class="px-2 py-1 text-[11px] rounded"
              :class="interactionMode === 'quick' ? 'bg-[#FFF3E0] dark:bg-white/5 text-brand-burnt dark:text-brand-amber font-semibold' : 'text-gray-500 dark:text-slate-400'"
              :disabled="!canToggleMode"
              @click="switchInteractionMode('quick')"
            >
              Quick
            </button>
            <button
              type="button"
              class="px-2 py-1 text-[11px] rounded"
              :class="interactionMode === 'human_in_loop' ? 'bg-[#FFF3E0] dark:bg-white/5 text-brand-burnt dark:text-brand-amber font-semibold' : 'text-gray-500 dark:text-slate-400'"
              :disabled="!canToggleMode"
              @click="switchInteractionMode('human_in_loop')"
            >
              Human-in-the-Loop
            </button>
            </div>
            <button
              type="button"
              class="px-2.5 py-1.5 text-[11px] border border-gray-300 dark:border-slate-700 rounded-md hover:bg-gray-50 dark:hover:bg-slate-800"
              @click="clearSession"
            >
              Clear Chat
            </button>
            <button
              type="button"
              class="px-2.5 py-1.5 text-[11px] border border-brand-amber/60 rounded-md text-brand-burnt dark:text-brand-amber hover:bg-[#FFF3E0]/60 dark:hover:bg-white/5"
              @click="emit('navigateToReviewQueue')"
            >
              Open Review Queue
            </button>
          </div>
        </div>
      </div>

      <div v-if="isHitlMode" class="border-b border-gray-200 dark:border-slate-800 px-6 py-3 bg-[#F7F4EE] dark:bg-slate-900/60">
        <div class="text-xs font-semibold text-brand-burnt dark:text-brand-amber mb-2">Scoped Operator Workflow</div>
        <div v-if="hitlStage === 'scope'" class="space-y-2">
          <div class="grid grid-cols-1 md:grid-cols-4 gap-2">
            <label class="text-[11px]">
              <span class="block text-gray-500 dark:text-slate-400 mb-1">Line</span>
              <select v-model="selectedLine" class="w-full rounded border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1">
                <option v-for="opt in lineOptions" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
              </select>
            </label>
            <label class="text-[11px]">
              <span class="block text-gray-500 dark:text-slate-400 mb-1">Process area</span>
              <select v-model="selectedProcessArea" class="w-full rounded border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1">
                <option value="all">All selected process areas</option>
                <option v-for="opt in processAreaOptions" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
              </select>
            </label>
            <label class="text-[11px]">
              <span class="block text-gray-500 dark:text-slate-400 mb-1">Time window</span>
              <select v-model="selectedTimeWindow" class="w-full rounded border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1">
                <option value="context">Modeling context window</option>
                <option value="last_15m">Last 15 minutes</option>
                <option value="last_30m">Last 30 minutes</option>
                <option value="last_1h">Last 1 hour</option>
                <option value="last_2h">Last 2 hours</option>
                <option value="last_4h">Last 4 hours</option>
                <option value="last_8h">Last 8 hours</option>
                <option value="last_24h">Last 24 hours</option>
              </select>
            </label>
            <label class="text-[11px]">
              <span class="block text-gray-500 dark:text-slate-400 mb-1">Goal</span>
              <select v-model="selectedGoal" class="w-full rounded border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1">
                <option value="explain_system_behavior">Explain system behavior</option>
                <option value="recommend_actions">Recommend actions</option>
                <option value="restore_throughput">Restore throughput</option>
                <option value="reduce_defects">Reduce defects</option>
                <option value="maintenance_guidance">Maintenance guidance</option>
                <option value="incident_recall">Incident recall</option>
                <option value="constraint_lookup">Constraint lookup</option>
                <option value="validate_constraints">Validate constraints</option>
                <option value="draft_control_logic">Draft control logic</option>
                <option value="improve_energy">Improve energy efficiency</option>
              </select>
            </label>
          </div>
          <div class="flex gap-2">
            <button type="button" class="px-2 py-1 text-[11px] border border-brand-amber/50 rounded disabled:opacity-50 hover:bg-[#FFF3E0]/60 dark:hover:bg-white/5" :disabled="isLoading" @click="hitlStage = 'plan'">Confirm scope</button>
            <button type="button" class="px-2 py-1 text-[11px] border border-gray-300 dark:border-slate-700 rounded disabled:opacity-50" :disabled="isLoading" @click="resetSessionMode">Start new session</button>
          </div>
        </div>
        <div v-else-if="hitlStage === 'plan'" class="space-y-2 text-[11px]">
          <div class="text-gray-700 dark:text-slate-300">AI assistant plan preview for selected scope and goal.</div>
          <div class="rounded border border-gray-300 dark:border-slate-700 p-2 bg-white dark:bg-slate-900">
            <div><span class="font-semibold">Line:</span> {{ lineOptions.find((z) => z.id === selectedLine)?.label || selectedLine }}</div>
            <div><span class="font-semibold">Scope:</span> {{ selectedProcessArea === 'all' ? 'All selected process areas' : (processAreaOptions.find((z) => z.id === selectedProcessArea)?.label || selectedProcessArea) }}</div>
            <div><span class="font-semibold">Goal:</span> {{ selectedGoal.replace('_', ' ') }}</div>
            <div><span class="font-semibold">Planned question:</span> {{ buildHitlQuestion() }}</div>
          </div>
          <div class="flex flex-wrap gap-3">
            <label><input v-model="includeTelemetry" type="checkbox" class="mr-1">Telemetry</label>
            <label><input v-model="includeAas" type="checkbox" class="mr-1">AAS context</label>
            <label><input v-model="includeModels" type="checkbox" class="mr-1">Model outputs</label>
            <label><input v-model="includeGrasp" type="checkbox" class="mr-1">Optimization guidance</label>
          </div>
          <div class="flex gap-2">
            <button type="button" class="px-2 py-1 text-[11px] border border-gray-300 dark:border-slate-700 rounded disabled:opacity-50" :disabled="isLoading" @click="onRefinePlan">Refine plan</button>
            <button type="button" class="px-2 py-1 text-[11px] border border-brand-amber/50 rounded disabled:opacity-50 hover:bg-[#FFF3E0]/60 dark:hover:bg-white/5" :disabled="isLoading" @click="onConfirmEvidencePlan">Confirm plan & collect evidence</button>
          </div>
        </div>
        <div v-else-if="hitlStage === 'retrieve'" class="space-y-2 text-[11px]">
          <div class="text-gray-700 dark:text-slate-300">Evidence retrieval stage.</div>
          <div class="rounded border border-gray-300 dark:border-slate-700 p-2 bg-white dark:bg-slate-900">
            <div v-for="item in retrievedEvidencePreview" :key="item">• {{ item }}</div>
          </div>
          <div v-if="isLoading" class="italic text-gray-500 dark:text-slate-400">Collecting evidence…</div>
          <button type="button" class="px-2 py-1 text-[11px] border border-brand-amber/50 rounded disabled:opacity-50 hover:bg-[#FFF3E0]/60 dark:hover:bg-white/5" :disabled="isLoading" @click="onCollectEvidence">Proceed to summarize/analyze</button>
        </div>
        <div v-else-if="hitlStage === 'analyze'" class="space-y-2 text-[11px]">
          <div class="text-gray-700 dark:text-slate-300">Summarize + analyze using selected scope and evidence plan.</div>
          <button type="button" class="px-2 py-1 text-[11px] border border-brand-amber/50 rounded disabled:opacity-50 hover:bg-[#FFF3E0]/60 dark:hover:bg-white/5" :disabled="isLoading" @click="runHitlAnalysis">Run summarize + analyze</button>
        </div>
        <div v-else class="space-y-2 text-[11px]">
          <div class="text-emerald-700 dark:text-emerald-300 font-medium">Analysis ready. Review output below, then enforce/validate and proceed to draft template.</div>
          <div class="flex gap-2">
            <button type="button" class="px-2 py-1 text-[11px] border border-brand-amber/50 rounded disabled:opacity-50 hover:bg-[#FFF3E0]/60 dark:hover:bg-white/5" :disabled="isLoading || !hasExplain" @click="onRecommend">Run enforce & validate</button>
            <button type="button" class="px-2 py-1 text-[11px] border border-brand-amber/50 rounded disabled:opacity-50 hover:bg-[#FFF3E0]/60 dark:hover:bg-white/5" :disabled="isLoading || !hasExplain" @click="onDraftLogic">Generate PLC draft template</button>
            <button type="button" class="px-2 py-1 text-[11px] border border-gray-300 dark:border-slate-700 rounded disabled:opacity-50" :disabled="isLoading" @click="resetSessionMode">New session</button>
          </div>
        </div>
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4 bg-[#F7F4EE]/35 dark:bg-[rgba(30,30,30,0.5)]">
        <div
          v-if="!lastQuestion && !explainResult && !recommendResult && !draftLogicResult && !isLoading && !error"
          class="rounded-2xl border border-dashed border-gray-300 dark:border-slate-700 bg-white/80 dark:bg-[rgba(45,45,45,0.45)] p-6"
        >
          <div class="text-base font-semibold text-brand-burnt dark:text-brand-amber">Ask about operations, quality, maintenance, or constraints.</div>
          <div class="mt-1 text-sm text-gray-600 dark:text-slate-300">
            Use Quick mode for broad manufacturing questions, or Human-in-the-Loop for staged scoped analysis.
          </div>
        </div>

        <div v-if="lastQuestion" class="flex justify-end">
          <div class="max-w-[78%] rounded-2xl rounded-br-md border border-brand-amber/35 bg-[#FFF3E0] dark:bg-[rgba(216,122,28,0.18)] px-4 py-3 shadow-sm">
            <div class="text-[10px] uppercase tracking-wide text-brand-burnt dark:text-brand-amber font-semibold mb-1">You</div>
            <div class="text-sm text-gray-900 dark:text-slate-100 whitespace-pre-wrap">{{ lastQuestion }}</div>
          </div>
        </div>

        <SavedTelemetryEvidence v-if="savedTelemetryEvidence" :evidence="savedTelemetryEvidence"
          :gaps="savedTelemetryGaps" :correlation-id="savedTelemetryCorrelation" />

        <div v-if="error" class="flex justify-start">
          <div class="max-w-[82%] rounded-2xl rounded-bl-md border border-red-200/80 dark:border-red-500/35 bg-red-50 dark:bg-red-950/20 px-4 py-3">
            <div class="text-[10px] uppercase tracking-wide text-red-600 dark:text-red-300 font-semibold mb-1">Assistant</div>
            <div class="text-sm text-red-700 dark:text-red-200">{{ error }}</div>
          </div>
        </div>

        <div v-else-if="explainResult" class="flex justify-start">
          <div class="max-w-[86%] rounded-2xl rounded-bl-md border border-gray-300 dark:border-slate-700 p-4 bg-white dark:bg-[rgba(45,45,45,0.72)] shadow-sm">
          <div class="text-[10px] uppercase tracking-wide text-brand-burnt dark:text-brand-amber font-semibold mb-2">Assistant</div>

          <div class="space-y-3">
            <section>
              <div class="text-xs font-semibold mb-1 text-brand-burnt dark:text-brand-amber">Short Answer</div>
              <p class="text-sm leading-6 text-gray-800 dark:text-slate-100">{{ explainResult.operatorSummary.shortAnswer }}</p>
            </section>

            <section>
              <div class="text-xs font-semibold mb-1 text-brand-burnt dark:text-brand-amber">What This Means</div>
              <p class="text-sm leading-6 text-gray-700 dark:text-slate-200">{{ explainResult.operatorSummary.whatThisMeans }}</p>
            </section>

            <section class="rounded-lg border border-amber-300/70 dark:border-amber-500/45 bg-amber-50/80 dark:bg-amber-950/20 p-3">
              <div class="text-xs font-semibold mb-2 text-amber-800 dark:text-amber-300">What To Check Next</div>
              <ul class="text-sm space-y-1.5 text-gray-800 dark:text-slate-100 list-disc list-outside ml-4">
                <li v-for="(check, i) in explainResult.operatorSummary.whatToCheckNext" :key="i">{{ check }}</li>
              </ul>
            </section>

            <section>
              <div class="text-xs font-semibold mb-2 text-brand-burnt dark:text-brand-amber">Evidence Used</div>
              <ul class="text-xs space-y-1.5 text-gray-600 dark:text-slate-300 list-disc list-outside ml-4">
                <li v-for="(line, i) in explainResult.operatorSummary.evidenceUsed" :key="i">{{ line }}</li>
              </ul>
            </section>

            <div class="text-sm font-medium text-gray-800 dark:text-slate-100">
              {{ explainResult.operatorSummary.confidence }}
            </div>

            <div
              v-if="explainResult.operatorSummary.timeWindow?.start && explainResult.operatorSummary.timeWindow?.end"
              class="text-xs text-gray-500 dark:text-slate-400"
            >
              Time window: {{ formatLocalTimeRange(explainResult.operatorSummary.timeWindow.start, explainResult.operatorSummary.timeWindow.end) }}
            </div>
          </div>

          <details class="mt-4 rounded border border-gray-200 dark:border-slate-700 bg-gray-50/80 dark:bg-slate-900/45 p-3">
            <summary class="cursor-pointer text-xs font-semibold text-gray-600 dark:text-slate-300">Technical details</summary>
            <div v-if="explainResult.raw?.job_id" class="mt-2 text-[11px] text-gray-500 dark:text-slate-400">
              Job ID: {{ explainResult.raw.job_id }}
            </div>
            <pre class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[11px] text-gray-600 dark:text-slate-300">{{ JSON.stringify(explainResult.operatorSummary.technicalDetails ?? explainResult.raw?.output ?? {}, null, 2) }}</pre>
          </details>

          <div class="mt-3 pt-3 border-t border-gray-300 dark:border-slate-700">
            <div class="text-xs font-semibold mb-2 text-brand-burnt dark:text-brand-amber">Evidence References</div>
            <ul class="text-xs space-y-2 text-gray-500 dark:text-slate-400">
              <li v-for="ev in explainResult.evidenceUsed" :key="ev.id" class="flex items-start gap-2">
                <span
                  class="inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase"
                  :class="{
                    'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300': ev.type === 'telemetry',
                    'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300': ev.type === 'sop' || ev.type === 'incident',
                    'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300': ev.type === 'aas',
                    'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300': ev.type === 'agentic',
                    'bg-gray-100 text-gray-600 dark:bg-slate-800 dark:text-slate-300': !['telemetry','sop','incident','aas','agentic'].includes(ev.type),
                  }"
                >{{ ev.type }}</span>
                <span>{{ ev.label }}</span>
              </li>
            </ul>
          </div>

          <div class="flex gap-2 flex-wrap mt-3">
            <button
              type="button"
              class="px-3 py-1.5 border border-brand-amber/50 rounded text-xs font-medium hover:bg-[#FFF3E0]/60 dark:hover:bg-white/5"
              @click="emit('navigateToRootCause')"
            >
              Show root cause correlation
            </button>
            <button
              type="button"
              class="px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded text-xs font-medium text-gray-500 dark:text-slate-400 cursor-not-allowed"
              disabled
            >
              Compare with prior incident (pending)
            </button>
          </div>
          </div>
        </div>

        <template v-if="recommendResult">
          <div class="flex justify-end">
            <div class="max-w-[78%] rounded-2xl rounded-br-md border border-brand-amber/35 bg-[#FFF3E0] dark:bg-[rgba(216,122,28,0.18)] px-4 py-3 shadow-sm">
            <div class="text-[10px] uppercase tracking-wide text-brand-burnt dark:text-brand-amber font-semibold mb-1">You</div>
            <div class="text-sm text-gray-900 dark:text-slate-100">
              Generate recovery plan for afternoon shift.
            </div>
          </div>
          </div>
          <div class="flex justify-start">
          <div class="max-w-[86%] border border-gray-300 dark:border-slate-700 rounded-2xl rounded-bl-md p-4 bg-white dark:bg-[rgba(45,45,45,0.72)] shadow-sm">
            <div class="text-[10px] uppercase tracking-wide text-brand-burnt dark:text-brand-amber font-semibold mb-2">Assistant</div>
            <div class="text-sm font-semibold mb-3 text-brand-burnt dark:text-brand-amber">Draft Recovery Plan — Process Area 2 (Milling)</div>
            <div class="space-y-3 text-sm mb-4">
              <div
                v-for="(rec, i) in recommendResult.recommendations"
                :key="i"
                class="border-l-2 border-brand-amber pl-3"
              >
                <div class="font-medium">{{ i + 1 }}. {{ rec }}</div>
              </div>
            </div>
            <div class="text-sm mb-1">
              <span class="font-medium">Estimated throughput improvement:</span>
              {{ recommendResult.estimatedImprovement }}
            </div>
            <div class="text-sm mb-4">
              <span class="font-medium">Model Confidence: </span> {{ recommendResult.confidenceScore }}%
            </div>
            <div class="mb-4 rounded-lg border-2 border-amber-400/80 dark:border-amber-500/60 bg-amber-50 dark:bg-amber-950/25 p-3.5">
              <div class="text-xs font-semibold text-amber-800 dark:text-amber-300">Human Review Checkpoint</div>
              <p class="mt-1 text-xs text-amber-700 dark:text-amber-200">
                Validate safety constraints, maintenance windows, and SOP alignment before applying any recovery action.
              </p>
              <div class="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  class="px-3 py-1.5 rounded text-xs font-semibold bg-amber-500 text-slate-900 hover:bg-amber-400 disabled:opacity-50"
                  :disabled="isReviewRequestLoading"
                  @click="requestHumanReview"
                >
                  {{ isReviewRequestLoading ? 'Submitting Review...' : 'Request Human Review' }}
                </button>
                <button
                  type="button"
                  class="px-3 py-1.5 rounded text-xs font-semibold border border-amber-400 text-amber-800 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-900/25"
                  @click="emit('navigateToReviewQueue')"
                >
                  Open Review Queue
                </button>
                <span v-if="humanReviewRequested" class="text-[11px] text-amber-800 dark:text-amber-200">
                  Review submitted{{ reviewRequestStatus?.requestId ? ` · ID ${reviewRequestStatus.requestId}` : '' }}.
                </span>
              </div>
              <div v-if="reviewRequestStatus" class="mt-2 text-[11px] text-amber-900 dark:text-amber-200">
                Status: {{ reviewRequestStatus.status }} · Created: {{ new Date(reviewRequestStatus.createdAt).toLocaleString() }}
              </div>
            </div>
            <div class="mt-3 pt-3 border-t border-gray-300 dark:border-slate-700">
              <div class="text-xs font-semibold mb-2 text-brand-burnt dark:text-brand-amber">Evidence References</div>
              <ul class="text-xs space-y-1 text-gray-500 dark:text-slate-400">
                <li v-for="ev in recommendResult.evidenceUsed" :key="ev.id">• {{ ev.label }}</li>
              </ul>
            </div>
            <div class="flex gap-2 mt-4">
              <button
                type="button"
                class="px-4 py-2 border border-brand-amber/60 rounded text-xs font-semibold hover:bg-[#FFF3E0]/60 dark:hover:bg-white/5"
                @click="handleNavigate"
              >
                Review in Optimization Studio
              </button>
              <button
                type="button"
                class="px-4 py-2 border border-gray-300 dark:border-slate-700 rounded text-xs font-medium text-gray-500 dark:text-slate-400 cursor-not-allowed"
                disabled
              >
                Refine Plan (pending)
              </button>
            </div>
          </div>
          </div>
        </template>

        <template v-if="draftLogicResult">
          <div class="flex justify-end">
            <div class="max-w-[78%] rounded-2xl rounded-br-md border border-brand-amber/35 bg-[#FFF3E0] dark:bg-[rgba(216,122,28,0.18)] px-4 py-3 shadow-sm">
            <div class="text-[10px] uppercase tracking-wide text-brand-burnt dark:text-brand-amber font-semibold mb-1">You</div>
            <div class="text-sm text-gray-900 dark:text-slate-100">
              Generate a draft no-code PLC logic template for safe throughput stabilization.
            </div>
          </div>
          </div>
          <div class="flex justify-start">
          <div class="max-w-[86%] border border-gray-300 dark:border-slate-700 rounded-2xl rounded-bl-md p-4 bg-white dark:bg-[rgba(45,45,45,0.72)] shadow-sm">
            <div class="text-[10px] uppercase tracking-wide text-brand-burnt dark:text-brand-amber font-semibold mb-2">Assistant</div>
            <div class="text-sm font-semibold mb-3 text-brand-burnt dark:text-brand-amber">Draft Logic Template</div>

            <div v-if="!draftLogicResult.success" class="text-sm text-red-500 dark:text-red-400">
              {{ draftLogicResult.error || 'Draft logic generation failed.' }}
            </div>
            <div
              v-if="!draftLogicResult.success && draftLogicResult.enforcement"
              class="mt-3 rounded border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-800 dark:text-red-200"
            >
              <div class="font-semibold mb-1">Enforcement Failure Details</div>
              <div><span class="font-medium">Stage:</span> {{ draftLogicResult.enforcement.stage || 'enforce' }}</div>
              <div class="mt-1"><span class="font-medium">Message:</span> {{ draftLogicResult.enforcement.message || 'Draft logic failed enforcement.' }}</div>
              <div v-if="draftLogicResult.enforcement.missingItems?.length" class="mt-1">
                <span class="font-medium">Missing items:</span> {{ draftLogicResult.enforcement.missingItems.join(', ') }}
              </div>
              <div class="mt-2">
                <div class="font-medium mb-1">Enforcement report</div>
                <pre class="whitespace-pre-wrap break-words">{{ JSON.stringify(draftLogicResult.enforcement.enforcementReport ?? {}, null, 2) }}</pre>
              </div>
            </div>

            <template v-else>
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs mb-4">
                <div class="bg-white dark:bg-slate-800 rounded p-3">
                  <span class="font-semibold">Approval Required:</span>
                  {{ draftLogicResult.approvalRequired ? 'Yes' : 'No' }}
                </div>
                <div class="bg-white dark:bg-slate-800 rounded p-3">
                  <span class="font-semibold">Simulation Precheck:</span>
                  {{ draftLogicResult.simulationPrecheckRequired ? 'Required' : 'Not required' }}
                </div>
              </div>

              <details v-if="draftLogicResult.jobId" class="mb-3 rounded border border-gray-200 dark:border-slate-700 bg-gray-50/80 dark:bg-slate-900/45 p-2">
                <summary class="cursor-pointer text-xs font-semibold text-gray-600 dark:text-slate-300">Technical details</summary>
                <div class="mt-2 text-[11px] text-gray-500 dark:text-slate-400">Job ID: {{ draftLogicResult.jobId }}</div>
              </details>
              <div v-if="draftLogicResult.reviewRequestId" class="mb-3 text-xs text-emerald-700 dark:text-emerald-300">
                Published to Review Queue · Request ID {{ draftLogicResult.reviewRequestId }} · Status {{ draftLogicResult.reviewRequestStatus || 'pending_review' }}
              </div>
              <div v-if="draftLogicResult.reviewRequestId" class="mb-3">
                <button
                  type="button"
                  class="px-3 py-1.5 rounded text-xs font-semibold border border-emerald-500/70 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/20"
                  @click="emit('navigateToReviewQueue')"
                >
                  Open Review Queue
                </button>
              </div>
              <div v-if="draftLogicResult.reviewRequestId" class="mb-4 rounded border border-emerald-300 dark:border-emerald-700 bg-emerald-50/60 dark:bg-emerald-950/20 p-3 space-y-2">
                <div class="text-xs font-semibold text-emerald-800 dark:text-emerald-300">Human Decision & Apply</div>
                <div class="text-[11px] text-emerald-800 dark:text-emerald-300">
                  Current review status: <span class="font-semibold">{{ reviewDecisionStatus || draftLogicResult.reviewRequestStatus || 'pending_review' }}</span>
                </div>
                <textarea
                  v-model="reviewDecisionNote"
                  rows="2"
                  class="w-full rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                  placeholder="Reviewer note (optional)"
                />
                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    class="px-3 py-1.5 rounded border border-emerald-500 text-xs font-semibold text-emerald-800 dark:text-emerald-300 disabled:opacity-50"
                    :disabled="isReviewDecisionLoading || reviewDecisionStatus === 'approved'"
                    @click="approveDraftReviewRequest"
                  >
                    {{ isReviewDecisionLoading ? 'Saving...' : 'Approve' }}
                  </button>
                  <button
                    type="button"
                    class="px-3 py-1.5 rounded border border-red-400 text-xs font-semibold text-red-700 dark:text-red-300 disabled:opacity-50"
                    :disabled="isReviewDecisionLoading || reviewDecisionStatus === 'rejected'"
                    @click="rejectDraftReviewRequest"
                  >
                    {{ isReviewDecisionLoading ? 'Saving...' : 'Reject' }}
                  </button>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <label class="text-[11px] text-emerald-900 dark:text-emerald-300">
                    Apply target
                    <select v-model="applyTarget" class="mt-1 w-full rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs">
                      <option value="plc_rule">PLC Rule</option>
                      <option value="bp_machine">BP Machine</option>
                      <option value="ambp_machine">AMBP Machine</option>
                    </select>
                  </label>
                  <label v-if="applyTarget === 'plc_rule'" class="text-[11px] text-emerald-900 dark:text-emerald-300">
                    Rule ID
                    <input v-model="applyRuleId" class="mt-1 w-full rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs" placeholder="rule-id" />
                  </label>
                  <template v-else>
                    <label class="text-[11px] text-emerald-900 dark:text-emerald-300">
                      SKU
                      <input v-model="applySku" class="mt-1 w-full rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs" placeholder="SKU-001" />
                    </label>
                    <label class="text-[11px] text-emerald-900 dark:text-emerald-300">
                      Process Area ID
                      <input v-model="applyProcessAreaId" class="mt-1 w-full rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs" placeholder="area-1" />
                    </label>
                    <label class="text-[11px] text-emerald-900 dark:text-emerald-300 md:col-span-2">
                      Machine ID
                      <input v-model="applyMachineId" class="mt-1 w-full rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs" placeholder="machine-1" />
                    </label>
                  </template>
                </div>
                <label class="block text-[11px] text-emerald-900 dark:text-emerald-300">
                  Apply payload (JSON)
                  <textarea v-model="applyPayloadText" rows="6" class="mt-1 w-full rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono text-[11px]" />
                </label>
                <div class="flex items-center gap-2">
                  <button
                    type="button"
                    class="px-3 py-1.5 rounded bg-emerald-600 text-white text-xs font-semibold disabled:opacity-50"
                    :disabled="isReviewApplyLoading || reviewDecisionStatus !== 'approved'"
                    @click="applyApprovedDraftToVcpps"
                  >
                    {{ isReviewApplyLoading ? 'Applying...' : 'Apply to vCPPS' }}
                  </button>
                  <span v-if="applyStatusText" class="text-[11px] text-emerald-900 dark:text-emerald-300">{{ applyStatusText }}</span>
                </div>
              </div>

              <div class="bg-white dark:bg-slate-800 rounded p-3">
                <div class="text-xs font-semibold mb-2 text-brand-burnt dark:text-brand-amber">Generated Output</div>
                <div v-if="draftOutputEntries.length" class="space-y-3">
                  <div
                    v-for="entry in draftOutputEntries"
                    :key="entry[0]"
                    class="rounded border border-gray-200 dark:border-slate-700 p-2"
                  >
                    <div class="text-[11px] font-semibold text-brand-burnt dark:text-brand-amber mb-1">
                      {{ formatDraftKey(entry[0]) }}
                    </div>
                    <div v-if="isSimpleDraftValue(entry[1])" class="text-xs text-gray-700 dark:text-slate-200">
                      {{ formatSimpleDraftValue(entry[1]) }}
                    </div>
                    <pre v-else class="text-xs whitespace-pre-wrap break-words text-gray-700 dark:text-slate-200">{{ JSON.stringify(entry[1], null, 2) }}</pre>
                  </div>
                </div>
                <div v-else class="text-xs text-gray-500 dark:text-slate-400">No structured output fields were returned.</div>
              </div>
            </template>
          </div>
          </div>
        </template>

        <div v-if="isLoading" class="flex justify-start">
          <div class="max-w-[82%] rounded-2xl rounded-bl-md border border-gray-300 dark:border-slate-700 bg-white dark:bg-[rgba(45,45,45,0.72)] px-4 py-3">
            <div class="text-[10px] uppercase tracking-wide text-brand-burnt dark:text-brand-amber font-semibold mb-2">Assistant</div>
            <div class="flex items-center gap-2 text-sm text-gray-600 dark:text-slate-300">
              <span class="inline-block h-3.5 w-3.5 rounded-full border-2 border-brand-amber border-t-transparent animate-spin" />
              {{ loadingMessage }}
            </div>
          </div>
        </div>
      </div>

      <div class="border-t border-gray-200 dark:border-slate-800 px-6 py-3 bg-white/95 dark:bg-[rgba(20,20,20,0.9)] backdrop-blur sticky bottom-0">
        <div v-if="questionValidationError" class="mb-2 text-xs text-amber-700 dark:text-amber-300">
          {{ questionValidationError }}
        </div>
        <div v-if="!isHitlMode" class="mb-2 grid grid-cols-1 md:grid-cols-2 gap-2">
          <button
            type="button"
            class="h-10 px-4 border border-brand-amber/50 rounded-lg text-sm font-medium hover:bg-[#FFF3E0]/70 dark:hover:bg-white/5 disabled:opacity-50"
            :disabled="isLoading || !hasExplain"
            @click="onRecommend"
          >
            {{ isRecommendLoading ? 'Generating Recovery Plan...' : 'Generate Recovery Plan' }}
          </button>
          <button
            type="button"
            class="h-10 px-4 border border-brand-amber/50 rounded-lg text-sm font-medium hover:bg-[#FFF3E0]/70 dark:hover:bg-white/5 disabled:opacity-50"
            :disabled="isLoading || !hasExplain"
            @click="onDraftLogic"
          >
            {{ isDraftLoading ? 'Generating Draft Logic...' : 'Generate Draft Logic Template' }}
          </button>
        </div>
        <form v-if="!isHitlMode" class="flex gap-2" @submit.prevent="onSubmit">
          <input
            name="question"
            type="text"
            placeholder="Ask a question about your process…"
            class="flex-1 px-4 py-3 border border-gray-300 dark:border-slate-700 rounded-xl text-sm bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100"
          />
          <button
            type="submit"
            :disabled="isLoading"
            class="px-5 py-3 border border-brand-amber bg-brand-amber text-slate-900 rounded-xl text-sm font-semibold hover:bg-brand-hover disabled:opacity-50"
          >
            {{ isExplainLoading ? 'Sending...' : 'Send' }}
          </button>
        </form>
        <div v-else class="text-[11px] text-gray-500 dark:text-slate-400">
          Human-in-the-Loop mode uses staged controls above instead of free-form chat input.
        </div>
        <div v-if="!isHitlMode && !hasExplain" class="mt-2 text-[11px] text-gray-500 dark:text-slate-400">
            Send a question first to enable recovery and draft actions.
        </div>
      </div>
    </div>

    <div class="w-[35%] flex flex-col bg-[#ECEBE8]/60 dark:bg-[rgba(40,40,40,0.60)]">
      <div class="border-b border-gray-200 dark:border-slate-800 px-6 py-3">
        <div class="text-sm font-semibold text-brand-burnt dark:text-brand-amber">Context Awareness</div>
      </div>
      <div class="px-6 py-4 space-y-4">
        <div>
          <div class="text-xs font-semibold mb-3 text-brand-burnt dark:text-brand-amber">Active Scope</div>
          <div class="space-y-2 text-xs">
            <div class="flex justify-between">
              <span class="text-gray-600 dark:text-slate-400">Organization:</span>
              <span class="font-medium">{{ organizationLabel }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-gray-600 dark:text-slate-400">Plant:</span>
              <span class="font-medium truncate ml-2 text-right">{{ plantLabel }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-gray-600 dark:text-slate-400">Stream:</span>
              <span class="font-medium">{{ streamLabel }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-gray-600 dark:text-slate-400">Run:</span>
              <span class="font-medium truncate ml-2 text-right">{{ runLabel }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-gray-600 dark:text-slate-400">Time Window:</span>
              <span class="font-medium">{{ timeWindowLabel }}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-gray-600 dark:text-slate-400">User:</span>
              <span class="font-medium">{{ context?.userDisplayName ?? '—' }}</span>
            </div>
          </div>
          <button
            type="button"
            class="mt-3 rounded border border-gray-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800"
            @click="showTechnicalContext = !showTechnicalContext"
          >
            {{ showTechnicalContext ? 'Hide technical IDs' : 'Show technical IDs' }}
          </button>
          <div
            v-if="showTechnicalContext"
            class="mt-2 rounded border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-[10px] text-gray-600 dark:text-slate-300"
          >
            Tenant ID: {{ context?.tenantId ?? '—' }} · Plant ID: {{ context?.vcppsId ?? '—' }} · Run ID: {{ context?.runId ?? '—' }}
          </div>
        </div>
        <div class="border-t border-gray-300 dark:border-slate-700" />
        <div>
          <div class="text-xs font-semibold mb-3 text-brand-burnt dark:text-brand-amber">Data Sources Used</div>
          <div v-if="explainResult?.raw?.rag_triggered" class="space-y-3">
            <div>
              <div class="text-[10px] uppercase font-semibold text-blue-600 dark:text-blue-400 mb-1">Live Telemetry</div>
              <ul class="text-xs space-y-1 text-gray-700 dark:text-slate-200 list-disc list-inside">
                <li v-for="t in explainResult.raw.telemetry" :key="t.measurement">{{ t.measurement }}: {{ t.value }} ({{ t.sample_time_utc }})</li>
              </ul>
            </div>
            <div>
              <div class="text-[10px] uppercase font-semibold text-amber-600 dark:text-amber-400 mb-1">Operational Knowledge</div>
              <ul class="text-xs space-y-1 text-gray-700 dark:text-slate-200 list-disc list-inside">
                <li v-for="m in explainResult.raw.mongo_evidence" :key="m.doc_id">{{ m.title }}</li>
              </ul>
            </div>
            <div v-if="explainResult.raw.aas_injected?.aas_resolved">
              <div class="text-[10px] uppercase font-semibold text-purple-600 dark:text-purple-400 mb-1">Digital Twin Context</div>
              <ul class="text-xs space-y-1 text-gray-700 dark:text-slate-200 list-disc list-inside">
                <li>Assets: {{ explainResult.raw.aas_injected.asset_ids.join(', ') }}</li>
                <li v-for="el in explainResult.raw.aas_injected.submodel_elements" :key="el.id_short">{{ el.id_short }}: {{ el.value }}</li>
              </ul>
            </div>
          </div>
          <ul v-else class="text-xs space-y-2 text-gray-700 dark:text-slate-200 list-disc list-inside">
            <li>Live telemetry</li>
            <li>Operational knowledge base</li>
            <li>Digital twin context</li>
            <li>Procedure and incident documents</li>
          </ul>
        </div>
        <div class="pt-4 text-[10px] text-gray-500 dark:text-slate-400 leading-tight italic">
          Recommendations are based on current operating conditions and similar historical patterns.
        </div>
      </div>
    </div>

  </div>
</template>
