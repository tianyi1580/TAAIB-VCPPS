// Backend API response shapes (match backend/app/schemas.py)

export interface KPIStat {
  id: string
  label: string
  value: number
  unit: string
  deltaValue: number
  deltaLabel: string
  status: string
  sourceMode?: string
  sourceLabel?: string | null
  windowLabel?: string | null
  timestampUtc?: string | null
}

export interface ZoneCard {
  zoneId: string
  zoneName: string
  statusLabel: string
  severity: string
  source?: string
  alertsCount: number
  bullets: string[]
  updatedAt: string
  throughput: number
}

export interface EvidenceRef {
  type: string
  id: string
  label: string
}

export interface InsightResponse {
  zoneId: string
  zoneName: string
  timestampUtc: string
  summary: string
  actual: number
  predicted: number
  residual: number
  regime: string
  anomalyScore: number
  threshold: number
  isAnomaly: boolean
  confidenceScore: number
  evidenceUsed: EvidenceRef[]
  modelUsed: string
  policyProfile: string
  dqi: number
}

export interface ForecastPoint {
  timestampUtc?: string
  phase?: 'history_actual' | 'forecast_future' | string
  actual?: number | null
  predicted?: number | null
  residual?: number | null
  predictedLower?: number | null
  predictedUpper?: number | null
  confidenceBand?: number | null
}

export interface ForecastResponse {
  points: ForecastPoint[]
  summary: string
  metricLabel?: string
  unit?: string
  avgActual: number
  avgPredicted: number
  avgResidual: number
  trend: string
  horizon?: string
  horizonLabel?: string
  forecastStartsUtc?: string | null
  confidenceScore?: number | null
  stepSeconds?: number
  historyPoints?: number
  futurePoints?: number
  provenanceMode?: string | null
  provenanceLabel?: string | null
}

/** Predictive maintenance model output (PdM) */
export interface MaintenanceItem {
  assetId: string
  assetName: string
  zoneId: string
  nextMaintenanceUtc: string
  rulHours: number
  healthScore: number
  recommendation: string
  updatedAt: string
}

export interface RootCauseSelectedAreaMeta {
  areaId: string
  areaLabel: string
  status: string
  severity: string
  lastUpdatedUtc: string
}

export interface RootCauseSelectorAreaMeta {
  areaId: string
  areaLabel: string
  status: string
  severity: string
  alertsCount: number
  lastUpdatedUtc: string
}

export interface RootCauseSignalMeta {
  title: string
  detail: string
  scope?: 'area' | 'run' | string
}

export interface RootCauseEvidenceMeta {
  label: string
  value: string
  whyItMatters: string
  scope?: 'area' | 'run' | string
}

export interface RootCauseAvailabilityMeta {
  state: 'available' | 'unavailable' | string
  reasons: string[]
}

export interface RootCauseFreshnessMeta {
  isRunLevelInsight: boolean
  lastUpdatedUtc: string
}

export interface RootCauseTechnicalMeta {
  selectedZoneId?: string
  insightZoneId?: string
  insightModelUsed?: string
  workflowScopeApplied?: boolean
  workflowScopeNotes?: string[]
  [key: string]: unknown
}

export interface RootCauseMeta {
  version: string
  generatedAtUtc: string
  selectedArea: RootCauseSelectedAreaMeta
  selectorAreas: RootCauseSelectorAreaMeta[]
  operatorSummary: string
  contributingSignals: RootCauseSignalMeta[]
  evidence: RootCauseEvidenceMeta[]
  nextChecks: string[]
  freshness: RootCauseFreshnessMeta
  sourceClassification: 'model_based' | 'heuristic' | 'mixed' | 'unavailable' | string
  availability: RootCauseAvailabilityMeta
  technicalDetails?: RootCauseTechnicalMeta
}

export interface DashboardResponse {
  kpis: KPIStat[]
  zoneStatus: ZoneCard[]
  insight: InsightResponse
  forecast: ForecastResponse
  maintenance?: MaintenanceItem[]
  meta?: {
    effective_selected_descriptive_models?: DescriptiveModelId[]
    model_execution_status?: Record<DescriptiveModelId, 'executed' | 'skipped_not_selected'>
    selection_mismatch?: boolean
    frontend_selected_descriptive_models?: DescriptiveModelId[]
    forecast_provenance_mode?: string
    grasp_rl_provenance_mode?: string
    grasp_rl_artifacts?: Record<string, unknown>
    rca?: RootCauseMeta
    [key: string]: unknown
  }
}

/** Optimization model output: baseline vs optimized (GET /api/optimization/comparison) */
export interface OptimizationMetric {
  metric: string
  unit: string
  current: number
  baseline: number
  optimized: number
  deltaVsBaseline: number
  deltaPctVsBaseline: number
}

export interface OptimizationChartPoint {
  timestampUtc?: string
  phase?: string
  current?: number | null
  baseline?: number | null
  optimized?: number | null
  deltaVsBaseline?: number | null
  predictedLower?: number | null
  predictedUpper?: number | null
}

export interface OptimizationConflict {
  actionIds: string[]
  reason: string
}

export interface OptimizationRecommendedAction {
  actionId?: string
  displayLabel: string
  plainDescription: string
  whyThisHelps?: string
  rawAction?: string
  requiresReview?: boolean
  score?: number
  compatibleActionIds?: string[]
  incompatibleActionIds?: string[]
  expectedImpactSummary?: string
  evidenceUsed?: string[]
  metricScenario?: OptimizationMetric[]
}

export interface OptimizationSummary {
  projectedThroughput: number
  throughputChangePercent: number
  projectedEnergyChangePercent: number
  projectedQualityYield: number
  riskScore: number
  riskLabel: string
  modelConfidence: number
  recommendedActions: string[]
  guardrails: string[]
  assumptions: string[]
  executionNotes: string[]
  graspRlStatus: string
  graspProvenanceMode?: string | null
  regimeContext: string
  graspEvidence: string[]
  policyCandidates: string[]
  constraintsAcknowledged: string[]
  validationChecklist: string[]
  simulationPrecheckRequired: boolean
  approvalRequired: boolean
  operatorSummary?: string
  safetyStatus?: 'safe_to_review' | 'needs_review' | string
  sourceLabel?: string
  currentThroughput: number
  forecastNoActionThroughput: number
  selectedScenarioThroughput: number
  riskIfNoAction: string
  evidenceUsed: string[]
  selectedActionIds: string[]
  baselineOnly: boolean
  hasConflicts: boolean
  conflictMessage?: string | null
  chartMetricLabel: string
  chartUnit: string
  recommendedActionDetails?: OptimizationRecommendedAction[]
  metricHelpText?: Record<string, string>
}

export interface OptimizationComparisonResponse {
  metrics: OptimizationMetric[]
  chartPoints: OptimizationChartPoint[]
  conflicts: OptimizationConflict[]
  summary: OptimizationSummary
  source: string
  runId: string
}

export type ModelingTypeId = 'descriptive_ai_ml' | 'governed_knowledge' | 'agentic_orchestration'
export type DescriptiveModelId = 'anomaly_detection' | 'predictive_maintenance' | 'forecasting'
export type ModelingGoalId =
  | 'anomaly_detection'
  | 'predictive_maintenance'
  | 'forecasting'
  | 'sop_retrieval'
  | 'maintenance_guidance'
  | 'incident_recall'
  | 'constraint_lookup'
  | 'explain_system_behavior'
  | 'recommend_actions'
  | 'draft_control_logic'
  | 'validate_constraints'

export type SKUModeId = 'single' | 'family' | 'all'

export interface WorkflowScopeSelection {
  selectedProcessAreaIds: string[]
  selectedMachineIds: string[]
  selectedMachineScopeKeys?: string[]
  focusedMachineId?: string
  focusedMachineScopeKey?: string
  appliedAt?: string
  source?: 'plant_hierarchy_v2'
}

export interface ModelingContextContract {
  tenantId: string
  vcppsId: string
  streamId: string
  horizon: string
  sku: string
  skuMode?: SKUModeId
  skuValues?: string[]
  targetSkus?: string[]
  modelingTypeId?: ModelingTypeId
  modelingGoals?: ModelingGoalId[]
  selectedDescriptiveModels?: DescriptiveModelId[]
  agenticEnabled?: boolean
  timeRangeStartUtc: string
  timeRangeEndUtc: string
  runId: string
  createdAt?: string
  storageBackend?: string
  persistenceStatus?: string
  contextWarnings?: string[]
  notes?: string
  userId?: string
  userDisplayName?: string
  schemaVersion?: string
  contractVersion?: string
  workflowScope?: WorkflowScopeSelection
}

/** Behavior Profile types (matches backend BehaviorProfile schemas) */
export interface NormalRange {
  min: number
  max: number
  unit?: string
}

export interface RegimeThreshold {
  anomalyThreshold: number
  policy: string
}

export interface BehaviorProfile {
  assetId: string
  assetName: string
  zoneId: string
  zoneName: string
  regimeDistribution: Record<string, number>
  normalRanges: Record<string, NormalRange>
  regimeThresholds: Record<string, RegimeThreshold>
  driftStatus: 'stable' | 'warning' | 'drifting'
  driftScore: number
  lastCalibrationUtc: string
  modelVersion: string
  notes: string
}

export interface BehaviorProfileResponse {
  profiles: BehaviorProfile[]
  generatedUtc: string
  modelVersion: string
  source: string
}

/** Health monitoring asset (matches backend HealthMonitoringAsset) */
export interface HealthMonitoringAsset {
  assetId: string
  assetName: string
  zoneId: string
  zoneName: string
  healthScore: number
  healthPercent: number
  riskLevel: 'healthy' | 'degraded' | 'critical'
  rulHours: number
  nextMaintenanceUtc: string
  anomalyScore?: number
  isAnomaly: boolean
  recommendation: string
  updatedAt: string
}

export interface HealthMonitoringResponse {
  assets: HealthMonitoringAsset[]
  overallHealth: string
  overallScore: number
  timestamp: string
  source?: string
}

export interface PlantHierarchyMachine {
  id: string
  name: string
  sensor_count: number
  actuator_count: number
  is_paused: boolean
  machine_kind?: string
  child_nodes: Array<{
    id: string
    name: string
    node_type?: string
    model_type?: string
    value?: unknown
  }>
}

export interface PlantHierarchyProcessArea {
  id: string
  name: string
  machines: PlantHierarchyMachine[]
}

export interface PlantHierarchyResponse {
  tenant: string
  vcpps: string
  sku: string
  source: 'live' | 'fallback'
  storage_backend: string
  requested_tenant: string
  requested_vcpps: string
  resolved_tenant: string
  resolved_vcpps: string
  requested_sku?: string
  resolved_sku: string
  warning?: string
  process_areas: PlantHierarchyProcessArea[]
}

export interface PlantHierarchyV2DetailItem {
  label: string
  value?: string | null
}

export interface PlantHierarchyV2MachineDetail {
  summary?: string | null
  nameplate: PlantHierarchyV2DetailItem[]
  sensors: PlantHierarchyV2DetailItem[]
  actuators: PlantHierarchyV2DetailItem[]
  technical: PlantHierarchyV2DetailItem[]
  operating: PlantHierarchyV2DetailItem[]
  safety: PlantHierarchyV2DetailItem[]
  documentation: PlantHierarchyV2DetailItem[]
  unavailable_sections: string[]
  technical_details: Record<string, unknown>
}

export interface PlantHierarchyV2Machine {
  id: string
  label: string
  status: string
  kind?: string | null
  sensor_count: number
  actuator_count: number
  detail_sections_available: string[]
  detail: PlantHierarchyV2MachineDetail
}

export interface PlantHierarchyV2ProcessArea {
  id: string
  label: string
  status: string
  machine_count: number
  selected_default: boolean
  machines: PlantHierarchyV2Machine[]
}

export interface PlantHierarchyV2ContextSummary {
  tenant: string
  vcpps: string
  sku: string
  requested_sku?: string | null
  horizon?: string | null
  time_window_start_utc?: string | null
  time_window_end_utc?: string | null
  run_id?: string | null
}

export interface PlantHierarchyV2SelectionSummary {
  total_process_areas: number
  total_machines: number
  default_selected_process_areas: number
  default_selected_machines: number
}

export interface PlantHierarchyV2Response {
  source: 'live' | 'fallback'
  storage_backend: string
  warning?: string | null
  warnings: string[]
  context: PlantHierarchyV2ContextSummary
  selection_summary: PlantHierarchyV2SelectionSummary
  process_areas: PlantHierarchyV2ProcessArea[]
}

export interface PlantManifestArea {
  id: string
  label: string
  machineCount: number
  sensorCount: number
  actuatorCount: number
}

export interface PlantManifestResponse {
  tenant: string
  vcpps: string
  sku: string
  source: 'live' | 'fallback'
  storage_backend: string
  revision: string
  totalAreas: number
  totalMachines: number
  totalSensors: number
  totalActuators: number
  smallPlant: boolean
  warning?: string | null
  areas: PlantManifestArea[]
}

export interface PlantMachineCard {
  id: string
  label: string
  status: string
  kind: string
  sensorCount: number
  actuatorCount: number
}

export interface PlantMachinePageResponse {
  areaId: string
  revision: string
  offset: number
  pageSize: number
  totalMachines: number
  nextCursor?: string | null
  machines: PlantMachineCard[]
}

export interface PlantScopeKeyPageResponse {
  revision: string
  offset: number
  pageSize: number
  totalMachines: number
  nextCursor?: string | null
  scopeKeys: string[]
}

export interface PlantMachineDetailResponse {
  id: string
  label: string
  areaId: string
  summary: string
  sensors: PlantHierarchyV2DetailItem[]
  actuators: PlantHierarchyV2DetailItem[]
}

export interface VCPPSListItem {
  id: string
  name: string
  tenant_id: string
  status: string
  company_id?: string | null
}

export interface VCPPSListResponse {
  items: VCPPSListItem[]
  source: 'live' | 'fallback'
}

export interface TenantListItem {
  id: string
  label: string
}

export interface TenantsResponse {
  items: TenantListItem[]
  source: 'live' | 'fallback'
}

export interface VCPPSContextResponse {
  tenant_id: string
  vcpps_id: string
  display_name: string
  status: string
  source: 'live' | 'fallback'
  active_sku?: string | null
  available_skus: string[]
  product_families: string[]
  production_horizon_options: string[]
  suggested_production_horizon?: string | null
  warnings: string[]
}

export interface VCPPSSimulationStateResponse {
  vcpps_id: string
  simulation_status?: string | null
  ai_control?: string | null
  controls_available: boolean
  source: 'live' | 'unavailable'
  message: string
  warnings: string[]
}

export interface VCPPSSimulationControlResponse {
  vcpps_id: string
  requested_state: 'running' | 'stopped' | string
  success: boolean
  simulation_status?: string | null
  ai_control?: string | null
  source: 'live' | 'unavailable'
  message: string
  warnings: string[]
}

/** View model for AI Insight UI (derived from InsightResponse) */
export interface InsightViewModel {
  zoneId: string
  zoneName: string
  timeWindow: string
  summary: string
  correlatedFactors: string[]
  patternMatchCount?: number | null
  confidenceScore: number
  evidenceUsed: EvidenceRef[]
  modelUsed: string
  policyProfile: string
  anomalyScore?: number | null
  threshold?: number | null
  isHeuristic: boolean
}

export type PlatformJsonObject = Record<string, unknown>

export type ReviewRequestStatus = 'pending_review' | 'approved' | 'rejected' | 'applied' | 'apply_failed' | string

export interface AgenticReviewRequestItem {
  request_id: string
  status: ReviewRequestStatus
  created_at: string
  updated_at?: string | null
  run_id?: string | null
  tenant_id: string
  plant_id: string
  user_id?: string | null
  user_display_name?: string | null
  source_job_id?: string | null
  source_type?: string | null
  goal?: string | null
  summary?: string | null
  recommendation?: string | null
  context: Record<string, unknown>
  evidence_refs: Array<Record<string, unknown>>
  payload: Record<string, unknown>
  decision?: Record<string, unknown> | null
  apply_result?: Record<string, unknown> | null
  audit_trail: Array<Record<string, unknown>>
}

export interface AgenticReviewRequestListResponse {
  items: AgenticReviewRequestItem[]
  count: number
  storage_backend: string
  retrieval_status: string
  warnings: string[]
}
