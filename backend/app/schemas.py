from pydantic import AliasChoices, BaseModel, ConfigDict, Field
from typing import Any, Dict, List, Optional


class KPIStat(BaseModel):
    id: str
    label: str
    value: float
    unit: str
    deltaValue: float
    deltaLabel: str
    status: str  # success | warning | danger | neutral
    sourceMode: Optional[str] = None
    sourceLabel: Optional[str] = None
    windowLabel: Optional[str] = None
    timestampUtc: Optional[str] = None


class ZoneAlert(BaseModel):
    """Structured alert derived from DQI / Isolation Forest thresholds."""
    alertId: str
    severity: str  # low | medium | high | critical
    message: str
    timestampUtc: str
    dqi: Optional[float] = None
    anomalyScore: Optional[float] = None
    threshold: Optional[float] = None


class ZoneCard(BaseModel):
    zoneId: str
    zoneName: str
    statusLabel: str
    severity: str  # low | medium | high | critical
    source: Optional[str] = None  # live_timescale | live_influx | fallback
    alertsCount: int
    bullets: List[str]
    updatedAt: str
    throughput: int
    alerts: Optional[List[ZoneAlert]] = None


class EvidenceRef(BaseModel):
    type: str
    id: str
    label: str


class InsightResponse(BaseModel):
    zoneId: str
    zoneName: str
    timestampUtc: str
    summary: str
    actual: float
    predicted: float
    residual: float
    regime: str
    anomalyScore: float
    threshold: float
    isAnomaly: bool
    confidenceScore: float
    evidenceUsed: List[EvidenceRef]
    modelUsed: str
    policyProfile: str
    dqi: float


class ForecastPoint(BaseModel):
    timestampUtc: Optional[str] = None
    phase: Optional[str] = None  # history_actual | forecast_future
    actual: Optional[float] = None
    predicted: Optional[float] = None
    residual: Optional[float] = None
    predictedLower: Optional[float] = None
    predictedUpper: Optional[float] = None
    confidenceBand: Optional[float] = None


class ForecastResponse(BaseModel):
    points: List[ForecastPoint]
    summary: str
    metricLabel: Optional[str] = None
    unit: Optional[str] = None
    avgActual: float
    avgPredicted: float
    avgResidual: float
    trend: str  # increasing | stable | decreasing | uncertain
    horizon: Optional[str] = None
    horizonLabel: Optional[str] = None
    forecastStartsUtc: Optional[str] = None
    confidenceScore: Optional[float] = None
    stepSeconds: Optional[int] = None
    historyPoints: Optional[int] = None
    futurePoints: Optional[int] = None
    provenanceMode: Optional[str] = None
    provenanceLabel: Optional[str] = None


class ModelingContextEcho(BaseModel):
    tenantId: Optional[str] = None
    vcppsId: Optional[str] = None
    streamId: Optional[str] = None
    horizon: Optional[str] = None
    sku: Optional[str] = None
    runId: Optional[str] = None


class TelemetryWindowResponse(BaseModel):
    source: str  # live_timescale | live_influx | fallback
    vcppsId: str
    available_start_utc: Optional[str] = None
    available_end_utc: Optional[str] = None
    row_count: int
    detail: str


class TelemetrySignalStatsResponse(BaseModel):
    source: str
    vcppsId: str
    signalId: str
    points: int
    min: Optional[float] = None
    max: Optional[float] = None
    avg: Optional[float] = None
    detail: str


class ModelCompatibilitySection(BaseModel):
    compatibilityStatus: str
    blockers: List[str] = Field(default_factory=list)
    trainedArtifactAvailable: Optional[bool] = None
    scalerArtifactAvailable: Optional[bool] = None
    liveArtifactAvailable: Optional[bool] = None
    artifactPaths: Dict[str, str] = Field(default_factory=dict)
    signalMatch: Optional[Dict[str, Any]] = None
    selectedFeatureCount: Optional[int] = None
    selectedFeatureSample: Optional[List[str]] = None
    ffSpecificSignalTokens: Optional[List[str]] = None
    dqiFeatures: Optional[List[str]] = None
    targetDefinition: Optional[Dict[str, Any]] = None
    trainingContext: Optional[Dict[str, Any]] = None


class ModelCompatibilityResponse(BaseModel):
    source: str
    vcppsId: str
    lookbackHours: int
    overallStatus: str
    liveTelemetry: Dict[str, Any]
    anomalyModel: ModelCompatibilitySection
    forecastModel: ModelCompatibilitySection
    maintenanceModel: Optional[ModelCompatibilitySection] = None
    recommendedActions: List[str] = Field(default_factory=list)


class ModelingContextTimeWindow(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    label: Optional[str] = None
    start_utc: Optional[str] = Field(default=None, validation_alias=AliasChoices("start_utc", "timeRangeStartUtc"))
    end_utc: Optional[str] = Field(default=None, validation_alias=AliasChoices("end_utc", "timeRangeEndUtc"))


class ModelingContextCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    tenant: str = Field(validation_alias=AliasChoices("tenant", "tenantId"))
    vcpps: str = Field(validation_alias=AliasChoices("vcpps", "vcppsId"))
    stream: str = Field(validation_alias=AliasChoices("stream", "streamId"))
    modeling_type: str = Field(validation_alias=AliasChoices("modeling_type", "modelingTypeId"))
    goals: List[str] = Field(default_factory=list, validation_alias=AliasChoices("goals", "modelingGoals"))
    selected_descriptive_models: List[str] = Field(default_factory=list, validation_alias=AliasChoices("selected_descriptive_models", "selectedDescriptiveModels"))
    agentic_enabled: bool = Field(default=False, validation_alias=AliasChoices("agentic_enabled", "agenticEnabled"))
    horizon: str
    sku: Optional[str] = None
    sku_mode: Optional[str] = Field(default=None, validation_alias=AliasChoices("sku_mode", "skuMode"))
    sku_values: Optional[List[str]] = Field(default=None, validation_alias=AliasChoices("sku_values", "skuValues"))
    target_skus: Optional[List[str]] = None
    time_window: Optional[ModelingContextTimeWindow] = None
    notes: Optional[str] = None
    idempotency_key: Optional[str] = Field(default=None, validation_alias=AliasChoices("idempotency_key", "idempotencyKey"))
    user_id: Optional[str] = Field(default=None, validation_alias=AliasChoices("user_id", "userId"))
    user_display_name: Optional[str] = Field(default=None, validation_alias=AliasChoices("user_display_name", "userDisplayName"))
    user_type: Optional[str] = Field(default=None, validation_alias=AliasChoices("user_type", "userType", "userRole"))


class ModelingContextRecord(BaseModel):
    run_id: str
    tenant: str
    vcpps: str
    stream: str
    modeling_type: str
    goals: List[str]
    selected_descriptive_models: List[str] = Field(default_factory=list)
    agentic_enabled: bool = False
    horizon: str
    sku: Optional[str] = None
    sku_mode: Optional[str] = None
    sku_values: List[str] = Field(default_factory=list)
    target_skus: List[str] = Field(default_factory=list)
    time_window: ModelingContextTimeWindow
    created_at: str
    storage_backend: str
    persistence_status: str
    notes: Optional[str] = None
    user_id: Optional[str] = None
    user_display_name: Optional[str] = None
    user_type: Optional[str] = None
    warnings: List[str] = Field(default_factory=list)


class ModelingContextHistoryItem(BaseModel):
    run_id: str
    tenant: str
    vcpps: str
    stream: str
    modeling_type: str
    goals: List[str]
    selected_descriptive_models: List[str] = Field(default_factory=list)
    agentic_enabled: bool = False
    horizon: str
    sku: Optional[str] = None
    sku_mode: Optional[str] = None
    sku_values: List[str] = Field(default_factory=list)
    user_id: Optional[str] = None
    user_display_name: Optional[str] = None
    user_type: Optional[str] = None
    created_at: str
    storage_backend: str
    persistence_status: str


class ModelingContextHistoryResponse(BaseModel):
    tenant: str
    vcpps: str
    sessions: List[ModelingContextHistoryItem]
    storage_backend: str
    retrieval_status: str
    warnings: List[str] = Field(default_factory=list)


class ModelingContextDeleteResponse(BaseModel):
    run_id: str
    deleted: bool
    dashboard_output_deleted: bool
    detail: str


class MachineScopeUpdateRequest(BaseModel):
    tenant: str
    vcpps: str
    selected_process_area_ids: List[str] = Field(
        default_factory=list,
        validation_alias=AliasChoices("selectedProcessAreaIds", "selected_process_area_ids"),
    )
    selected_machine_ids: List[str] = Field(
        default_factory=list,
        validation_alias=AliasChoices("selectedMachineIds", "selected_machine_ids"),
    )
    selected_machine_scope_keys: List[str] = Field(
        default_factory=list,
        validation_alias=AliasChoices("selectedMachineScopeKeys", "selected_machine_scope_keys"),
    )
    focused_machine_id: Optional[str] = Field(
        default=None,
        validation_alias=AliasChoices("focusedMachineId", "focused_machine_id"),
    )
    focused_machine_scope_key: Optional[str] = Field(
        default=None,
        validation_alias=AliasChoices("focusedMachineScopeKey", "focused_machine_scope_key"),
    )
    covers_whole_plant: bool = Field(
        default=False,
        validation_alias=AliasChoices("coversWholePlant", "covers_whole_plant"),
    )


class MachineScopeUpdateResponse(BaseModel):
    run_id: str
    machine_count: int
    covers_whole_plant: bool
    recompute_status: str
    detail: str


class PlantHierarchyMachine(BaseModel):
    id: str
    name: str
    sensor_count: int
    actuator_count: int
    is_paused: bool
    machine_kind: Optional[str] = None
    child_nodes: List[Dict[str, Any]] = Field(default_factory=list)


class PlantHierarchyProcessArea(BaseModel):
    id: str
    name: str
    machines: List[PlantHierarchyMachine]


class PlantHierarchyResponse(BaseModel):
    tenant: str
    vcpps: str
    sku: str
    source: str = "fallback"  # live | fallback
    storage_backend: str
    requested_tenant: str
    requested_vcpps: str
    resolved_tenant: str
    resolved_vcpps: str
    requested_sku: Optional[str] = None
    resolved_sku: str
    warning: Optional[str] = None
    process_areas: List[PlantHierarchyProcessArea]


class PlantHierarchyV2DetailItem(BaseModel):
    label: str
    value: Optional[str] = None


class PlantHierarchyV2MachineDetail(BaseModel):
    summary: Optional[str] = None
    nameplate: List[PlantHierarchyV2DetailItem] = Field(default_factory=list)
    sensors: List[PlantHierarchyV2DetailItem] = Field(default_factory=list)
    actuators: List[PlantHierarchyV2DetailItem] = Field(default_factory=list)
    technical: List[PlantHierarchyV2DetailItem] = Field(default_factory=list)
    operating: List[PlantHierarchyV2DetailItem] = Field(default_factory=list)
    safety: List[PlantHierarchyV2DetailItem] = Field(default_factory=list)
    documentation: List[PlantHierarchyV2DetailItem] = Field(default_factory=list)
    unavailable_sections: List[str] = Field(default_factory=list)
    technical_details: Dict[str, Any] = Field(default_factory=dict)


class PlantHierarchyV2Machine(BaseModel):
    id: str
    label: str
    status: str
    kind: Optional[str] = None
    sensor_count: int
    actuator_count: int
    detail_sections_available: List[str] = Field(default_factory=list)
    detail: PlantHierarchyV2MachineDetail


class PlantHierarchyV2ProcessArea(BaseModel):
    id: str
    label: str
    status: str
    machine_count: int
    selected_default: bool = True
    machines: List[PlantHierarchyV2Machine] = Field(default_factory=list)


class PlantHierarchyV2ContextSummary(BaseModel):
    tenant: str
    vcpps: str
    sku: str
    requested_sku: Optional[str] = None
    horizon: Optional[str] = None
    time_window_start_utc: Optional[str] = None
    time_window_end_utc: Optional[str] = None
    run_id: Optional[str] = None


class PlantHierarchyV2SelectionSummary(BaseModel):
    total_process_areas: int
    total_machines: int
    default_selected_process_areas: int
    default_selected_machines: int


class PlantHierarchyV2Response(BaseModel):
    source: str  # live | fallback
    storage_backend: str
    warning: Optional[str] = None
    warnings: List[str] = Field(default_factory=list)
    context: PlantHierarchyV2ContextSummary
    selection_summary: PlantHierarchyV2SelectionSummary
    process_areas: List[PlantHierarchyV2ProcessArea] = Field(default_factory=list)


class PlantManifestArea(BaseModel):
    id: str
    label: str
    machineCount: int
    sensorCount: int
    actuatorCount: int


class PlantManifestResponse(BaseModel):
    tenant: str
    vcpps: str
    sku: str
    source: str
    storage_backend: str
    revision: str
    totalAreas: int
    totalMachines: int
    totalSensors: int
    totalActuators: int
    smallPlant: bool
    warning: Optional[str] = None
    areas: List[PlantManifestArea] = Field(default_factory=list)


class PlantMachineCard(BaseModel):
    id: str
    label: str
    status: str
    kind: str
    sensorCount: int
    actuatorCount: int


class PlantMachinePageResponse(BaseModel):
    areaId: str
    revision: str
    offset: int
    pageSize: int
    totalMachines: int
    nextCursor: Optional[str] = None
    machines: List[PlantMachineCard] = Field(default_factory=list)


class PlantScopeKeyPageResponse(BaseModel):
    revision: str
    offset: int
    pageSize: int
    totalMachines: int
    nextCursor: Optional[str] = None
    scopeKeys: List[str] = Field(default_factory=list)


class PlantMachineDetailResponse(BaseModel):
    id: str
    label: str
    areaId: str
    summary: str
    sensors: List[PlantHierarchyV2DetailItem] = Field(default_factory=list)
    actuators: List[PlantHierarchyV2DetailItem] = Field(default_factory=list)


class DashboardResponse(BaseModel):
    kpis: List[KPIStat]
    zoneStatus: List[ZoneCard]
    insight: InsightResponse
    forecast: ForecastResponse
    maintenance: Optional[List["MaintenanceItem"]] = None
    meta: Dict[str, Any] = Field(default_factory=dict)


# ─── Predictive Maintenance (PdM) ────────────────────────────────────────────

class MaintenanceItem(BaseModel):
    assetId: str
    assetName: str
    zoneId: str
    nextMaintenanceUtc: str
    rulHours: float
    healthScore: float
    recommendation: str
    updatedAt: str


class MaintenanceResponse(BaseModel):
    items: List[MaintenanceItem]
    source: str


# Resolve forward refs for DashboardResponse.maintenance in Pydantic v2.
DashboardResponse.model_rebuild()


# ─── Optimization (Baseline vs Optimized) ─────────────────────────────────────

class OptimizationMetric(BaseModel):
    metric: str
    unit: str
    current: float = 0.0
    baseline: float
    optimized: float
    deltaVsBaseline: float = 0.0
    deltaPctVsBaseline: float = 0.0


class OptimizationChartPoint(BaseModel):
    timestampUtc: Optional[str] = None
    phase: Optional[str] = None
    current: Optional[float] = None
    baseline: Optional[float] = None
    optimized: Optional[float] = None
    deltaVsBaseline: Optional[float] = None
    predictedLower: Optional[float] = None
    predictedUpper: Optional[float] = None


class OptimizationConflict(BaseModel):
    actionIds: List[str] = Field(default_factory=list)
    reason: str


class OptimizationRecommendedAction(BaseModel):
    actionId: Optional[str] = None
    displayLabel: str
    plainDescription: str
    whyThisHelps: Optional[str] = None
    rawAction: Optional[str] = None
    requiresReview: Optional[bool] = None
    score: Optional[float] = None
    compatibleActionIds: List[str] = Field(default_factory=list)
    incompatibleActionIds: List[str] = Field(default_factory=list)
    expectedImpactSummary: Optional[str] = None
    evidenceUsed: List[str] = Field(default_factory=list)
    metricScenario: List[OptimizationMetric] = Field(default_factory=list)


class OptimizationSummary(BaseModel):
    projectedThroughput: float
    throughputChangePercent: float
    projectedEnergyChangePercent: float
    projectedQualityYield: float
    riskScore: float
    riskLabel: str
    modelConfidence: float
    recommendedActions: List[str] = Field(default_factory=list)
    guardrails: List[str] = Field(default_factory=list)
    assumptions: List[str] = Field(default_factory=list)
    executionNotes: List[str] = Field(default_factory=list)
    graspRlStatus: str = "unavailable"
    graspProvenanceMode: Optional[str] = None
    regimeContext: str = "unknown"
    graspEvidence: List[str] = Field(default_factory=list)
    policyCandidates: List[str] = Field(default_factory=list)
    constraintsAcknowledged: List[str] = Field(default_factory=list)
    validationChecklist: List[str] = Field(default_factory=list)
    simulationPrecheckRequired: bool = True
    approvalRequired: bool = True
    operatorSummary: Optional[str] = None
    safetyStatus: Optional[str] = None
    sourceLabel: Optional[str] = None
    currentThroughput: float = 0.0
    forecastNoActionThroughput: float = 0.0
    selectedScenarioThroughput: float = 0.0
    riskIfNoAction: str = ""
    evidenceUsed: List[str] = Field(default_factory=list)
    selectedActionIds: List[str] = Field(default_factory=list)
    baselineOnly: bool = True
    hasConflicts: bool = False
    conflictMessage: Optional[str] = None
    chartMetricLabel: str = "Throughput forecast"
    chartUnit: str = "units/hr"
    recommendedActionDetails: List[OptimizationRecommendedAction] = Field(default_factory=list)
    metricHelpText: Dict[str, str] = Field(default_factory=dict)


class OptimizationComparisonResponse(BaseModel):
    metrics: List[OptimizationMetric]
    chartPoints: List[OptimizationChartPoint] = Field(default_factory=list)
    conflicts: List[OptimizationConflict] = Field(default_factory=list)
    summary: OptimizationSummary
    source: str
    runId: str


# ─── Health Monitoring ─────────────────────────────────────────────────────────

class HealthMonitoringAsset(BaseModel):
    assetId: str
    assetName: str
    zoneId: str
    zoneName: str
    healthScore: float  # 0.0–1.0
    healthPercent: int  # 0–100
    riskLevel: str  # healthy | degraded | critical
    rulHours: float
    nextMaintenanceUtc: str
    anomalyScore: Optional[float] = None
    isAnomaly: bool = False
    recommendation: str
    updatedAt: str


class HealthMonitoringResponse(BaseModel):
    assets: List[HealthMonitoringAsset]
    overallHealth: str  # healthy | degraded | critical
    overallScore: float
    timestamp: str
    source: str


# ─── Behavior Profiles ─────────────────────────────────────────────────────────

class NormalRange(BaseModel):
    min: float
    max: float
    unit: Optional[str] = None


class RegimeThreshold(BaseModel):
    anomalyThreshold: float
    policy: str  # conservative | balanced | high_sensitivity


class BehaviorProfile(BaseModel):
    assetId: str
    assetName: str
    zoneId: str
    zoneName: str
    regimeDistribution: Dict[str, float]  # e.g. {"STEADY": 0.62, "TRANSIENT": 0.24, ...}
    normalRanges: Dict[str, NormalRange]
    regimeThresholds: Dict[str, RegimeThreshold]
    driftStatus: str  # stable | warning | drifting
    driftScore: float  # 0.0–1.0
    lastCalibrationUtc: str
    modelVersion: str
    notes: str


class BehaviorProfileResponse(BaseModel):
    profiles: List[BehaviorProfile]
    generatedUtc: str
    modelVersion: str
    source: str


# ─── RAG query (Director + Helper stubs) ──────────────────────────────────────

class RAGQueryRequest(BaseModel):
    query: str
    tenantId: Optional[str] = None
    plantId: Optional[str] = None
    assetId: Optional[str] = None
    streamId: Optional[str] = None
    horizon: Optional[str] = None
    sku: Optional[str] = None
    modelingGoals: Optional[List[str]] = None
    timeRangeStartUtc: Optional[str] = None
    timeRangeEndUtc: Optional[str] = None


class RAGQueryResponse(BaseModel):
    rag_triggered: bool
    director: Dict[str, Any]
    telemetry: List[Dict[str, Any]]
    mongo_evidence: List[Dict[str, Any]]
    aas_injected: Optional[Dict[str, Any]] = None
    explanation: str
    likely_causes: Optional[List[str]] = None
    confidence_score: Optional[int] = None
    session_id: Optional[str] = None
    runtime_source: Optional[str] = None  # adapted_runtime | fallback | llm_integration
    runtime_note: Optional[str] = None


class RAGStatusResponse(BaseModel):
    runtime_available: bool
    runtime_source: str  # adapted_runtime | fallback
    detail: str
    session_id: Optional[str] = None


class RAGSessionSummaryResponse(BaseModel):
    runtime_source: str  # adapted_runtime | fallback
    session_id: Optional[str] = None
    summary: Dict[str, Any]


# ─── Agentic endpoints (7-module framework) ──────────────────────────────────

class AgenticExplainRequest(BaseModel):
    """Request for 'Explain' output from the agentic framework."""
    question: str
    telemetry_run_id: Optional[str] = None
    tenant_id: Optional[str] = None
    plant_id: Optional[str] = None
    machine_ids: List[str] = Field(default_factory=list)
    time_range_start_utc: Optional[str] = None
    time_range_end_utc: Optional[str] = None
    sku: Optional[str] = None
    modeling_goals: Optional[List[str]] = None
    telemetry_data: Optional[Dict[str, Any]] = None
    model_outputs: Optional[Dict[str, Any]] = None
    aas_context: Optional[Dict[str, Any]] = None
    grasp_rl_artifacts: Optional[Dict[str, Any]] = None
    human_in_loop_enabled: Optional[bool] = False
    interaction_mode: Optional[str] = None
    workflow_stage: Optional[str] = None
    scope_context: Optional[Dict[str, Any]] = None
    evidence_plan: Optional[Dict[str, Any]] = None


class AgenticExplainResponse(BaseModel):
    """Structured 'Explain' output from agentic framework."""
    success: bool
    output: Optional[Dict[str, Any]] = None  # ExplainOutput fields
    job_id: Optional[str] = None
    error: Optional[str] = None
    audit_trail: Optional[List[Dict[str, Any]]] = None


class AgenticRecommendRequest(BaseModel):
    """Request for 'Recommend' output from the agentic framework."""
    question: str
    goal: str  # "restore throughput", "reduce defects", etc.
    tenant_id: str
    plant_id: str
    machine_ids: List[str]
    time_range_start_utc: str
    time_range_end_utc: str
    sku: Optional[str] = None
    modeling_goals: Optional[List[str]] = None
    telemetry_data: Optional[Dict[str, Any]] = None
    model_outputs: Optional[Dict[str, Any]] = None
    aas_context: Optional[Dict[str, Any]] = None
    grasp_rl_artifacts: Optional[Dict[str, Any]] = None


class AgenticRecommendResponse(BaseModel):
    """Structured 'Recommend' output from agentic framework."""
    success: bool
    output: Optional[Dict[str, Any]] = None  # RecommendOutput fields
    goal: Optional[str] = None
    job_id: Optional[str] = None
    error: Optional[str] = None
    audit_trail: Optional[List[Dict[str, Any]]] = None


class AgenticDraftLogicRequest(BaseModel):
    """Request for 'Draft Logic' (no-code PLC template) output."""
    question: str
    goal: str  # "reduce clogging risk", "maintain line rate", etc.
    tenant_id: str
    plant_id: str
    machine_ids: List[str]
    time_range_start_utc: Optional[str] = None
    time_range_end_utc: Optional[str] = None
    sku: Optional[str] = None
    modeling_goals: Optional[List[str]] = None
    aas_context: Optional[Dict[str, Any]] = None
    telemetry_data: Optional[Dict[str, Any]] = None
    model_outputs: Optional[Dict[str, Any]] = None
    grasp_rl_artifacts: Optional[Dict[str, Any]] = None


class AgenticDraftLogicResponse(BaseModel):
    """Structured 'Draft Logic' output (bounded, no freeform logic)."""
    success: bool
    output: Optional[Dict[str, Any]] = None  # DraftLogicOutput fields
    goal: Optional[str] = None
    job_id: Optional[str] = None
    error: Optional[str] = None
    approval_required: bool = True  # Template must be reviewed
    simulation_precheck_required: bool = True
    review_request_id: Optional[str] = None
    review_request_status: Optional[str] = None
    audit_trail: Optional[List[Dict[str, Any]]] = None


class AgenticReviewRequestCreateRequest(BaseModel):
    """Create a backend-backed human review request for HITL handoff."""
    run_id: Optional[str] = None
    tenant_id: str
    plant_id: str
    user_id: Optional[str] = None
    user_display_name: Optional[str] = None
    source_job_id: Optional[str] = None
    source_type: str = "recommend"  # recommend | draft_logic | explain
    goal: Optional[str] = None
    summary: Optional[str] = None
    recommendation: Optional[str] = None
    context: Dict[str, Any] = Field(default_factory=dict)
    evidence_refs: List[Dict[str, Any]] = Field(default_factory=list)
    payload: Dict[str, Any] = Field(default_factory=dict)


class AgenticReviewRequestResponse(BaseModel):
    request_id: str
    status: str  # pending_review
    created_at: str
    storage_backend: str
    persistence_status: str
    warnings: List[str] = Field(default_factory=list)


class AgenticReviewRequestItem(BaseModel):
    request_id: str
    status: str
    created_at: str
    updated_at: Optional[str] = None
    run_id: Optional[str] = None
    tenant_id: str
    plant_id: str
    user_id: Optional[str] = None
    user_display_name: Optional[str] = None
    source_job_id: Optional[str] = None
    source_type: Optional[str] = None
    goal: Optional[str] = None
    summary: Optional[str] = None
    recommendation: Optional[str] = None
    context: Dict[str, Any] = Field(default_factory=dict)
    evidence_refs: List[Dict[str, Any]] = Field(default_factory=list)
    payload: Dict[str, Any] = Field(default_factory=dict)
    decision: Optional[Dict[str, Any]] = None
    apply_result: Optional[Dict[str, Any]] = None
    audit_trail: List[Dict[str, Any]] = Field(default_factory=list)


class AgenticReviewRequestListResponse(BaseModel):
    items: List[AgenticReviewRequestItem] = Field(default_factory=list)
    count: int
    storage_backend: str
    retrieval_status: str
    warnings: List[str] = Field(default_factory=list)


class AgenticReviewDecisionRequest(BaseModel):
    decision: str  # approve | reject
    reviewer_id: Optional[str] = None
    reviewer_display_name: Optional[str] = None
    note: Optional[str] = None
    simulation_precheck_passed: Optional[bool] = None


class AgenticReviewDecisionResponse(BaseModel):
    request_id: str
    status: str
    decision: Dict[str, Any]
    storage_backend: str
    persistence_status: str
    warnings: List[str] = Field(default_factory=list)


class AgenticReviewApplyRequest(BaseModel):
    apply_target: str  # plc_rule | bp_machine | ambp_machine
    payload: Dict[str, Any] = Field(default_factory=dict)
    simulation_precheck_passed: bool = True
    note: Optional[str] = None
    rule_id: Optional[str] = None
    sku: Optional[str] = None
    process_area_id: Optional[str] = None
    machine_id: Optional[str] = None
    reviewer_id: Optional[str] = None
    reviewer_display_name: Optional[str] = None


class AgenticReviewApplyResponse(BaseModel):
    request_id: str
    status: str
    apply_result: Dict[str, Any]
    storage_backend: str
    persistence_status: str
    warnings: List[str] = Field(default_factory=list)


class AgenticReviewDeleteResponse(BaseModel):
    request_id: str
    deleted: bool
    storage_backend: str
    persistence_status: str
    warnings: List[str] = Field(default_factory=list)


# ─── Platform vCPPS list ─────────────────────────────────────────────────────

class VCPPSListItem(BaseModel):
    id: str
    name: str
    tenant_id: str
    status: str
    company_id: Optional[str] = None


class VCPPSListResponse(BaseModel):
    items: List[VCPPSListItem]
    source: str  # live | fallback


class TenantListItem(BaseModel):
    id: str
    label: str


class TenantsResponse(BaseModel):
    items: List[TenantListItem] = Field(default_factory=list)
    source: str  # live | fallback


class VCPPSContextResponse(BaseModel):
    tenant_id: str
    vcpps_id: str
    display_name: str
    status: str
    source: str  # live | fallback
    active_sku: Optional[str] = None
    available_skus: List[str] = Field(default_factory=list)
    product_families: List[str] = Field(default_factory=list)
    production_horizon_options: List[str] = Field(default_factory=list)
    suggested_production_horizon: Optional[str] = None
    warnings: List[str] = Field(default_factory=list)


class VCPPSSimulationStateResponse(BaseModel):
    vcpps_id: str
    simulation_status: Optional[str] = None
    ai_control: Optional[str] = None
    controls_available: bool
    source: str  # live | unavailable
    message: str
    warnings: List[str] = Field(default_factory=list)


class VCPPSSimulationControlRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    vcpps_id: str = Field(validation_alias=AliasChoices("vcpps_id", "vcppsId"))
    tenant_id: Optional[str] = Field(default=None, validation_alias=AliasChoices("tenant_id", "tenantId"))


class VCPPSSimulationControlResponse(BaseModel):
    vcpps_id: str
    requested_state: str  # running | stopped
    success: bool
    simulation_status: Optional[str] = None
    ai_control: Optional[str] = None
    source: str  # live | unavailable
    message: str
    warnings: List[str] = Field(default_factory=list)


# ─── BaSyx proxy responses (active backend path) ─────────────────────────────

class BasyxShellSummary(BaseModel):
    id: str
    idShort: Optional[str] = None
    displayName: Optional[str] = None
    assetKind: Optional[str] = None
    globalAssetId: Optional[str] = None
    submodelIds: List[str] = Field(default_factory=list)
    submodelCount: int
    assetRef: Dict[str, Optional[str]]


class BasyxSubmodelSummary(BaseModel):
    id: str
    idShort: Optional[str] = None
    kind: Optional[str] = None
    description: Optional[str] = None
    semanticIds: List[str] = Field(default_factory=list)
    elementCount: int
    elementIdShorts: List[str] = Field(default_factory=list)
    elementSummaries: List[Dict[str, Any]] = Field(default_factory=list)


class BasyxZoneSummary(BaseModel):
    zoneId: str
    zoneName: str
    idShort: Optional[str] = None
    assetKind: Optional[str] = None
    globalAssetId: Optional[str] = None
    submodelCount: int
    submodels: List[BasyxSubmodelSummary] = Field(default_factory=list)


class BasyxShellsResponse(BaseModel):
    items: List[BasyxShellSummary] = Field(default_factory=list)
    count: int
    source: str  # live | fallback


class BasyxZonesResponse(BaseModel):
    items: List[BasyxZoneSummary] = Field(default_factory=list)
    count: int
    source: str  # live | fallback


class BasyxZoneDetailResponse(BaseModel):
    zoneId: str
    zoneName: str
    shell: BasyxShellSummary
    submodels: List[BasyxSubmodelSummary] = Field(default_factory=list)
    submodelCount: int
    source: str  # live | fallback


class BasyxSubmodelDetailResponse(BaseModel):
    item: BasyxSubmodelSummary
    source: str  # live | fallback
