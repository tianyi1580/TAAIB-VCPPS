from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field

from .enums import (
    EligibilityState,
    EvidenceSufficiency,
    FreshnessClass,
    PolicyResultState,
    SourceCode,
    SourceLifecycleState,
)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class TimeWindow(BaseModel):
    start: Optional[datetime] = None
    end: Optional[datetime] = None
    preset: Optional[str] = None


class ContextSpine(BaseModel):
    """Selected-vCPPS isolation context that must travel with every source call."""

    tenant_id: str = Field(min_length=1)
    site_id: Optional[str] = None
    plant_id: Optional[str] = None
    vcpps_id: str = Field(min_length=1)
    run_id: Optional[str] = Field(default=None, min_length=1, max_length=300)
    aas_shell_id: Optional[str] = None
    aas_path: Optional[str] = None
    module_id: Optional[str] = None
    submodule_id: Optional[str] = None
    time_window: Optional[TimeWindow] = None


class ActorContext(BaseModel):
    user_id: Optional[str] = None
    display_name: Optional[str] = None
    roles: List[str] = Field(default_factory=list)


class SourceAvailability(BaseModel):
    source: SourceCode
    available: bool
    eligible: EligibilityState = EligibilityState.UNKNOWN
    configured: bool = False
    lifecycle_state: SourceLifecycleState = SourceLifecycleState.UNKNOWN
    capabilities: List[str] = Field(default_factory=list)
    health_message: Optional[str] = None
    checked_at: datetime = Field(default_factory=utc_now)
    latency_ms: Optional[int] = None
    metadata: Dict[str, Any] = Field(default_factory=dict)


class SourceDecision(BaseModel):
    source: SourceCode
    eligible: EligibilityState
    selected: bool
    reason_code: str
    rationale: str
    policy_result: PolicyResultState = PolicyResultState.NOT_EVALUATED
    freshness_requirement: FreshnessClass = FreshnessClass.UNKNOWN
    invocation: Optional[str] = None
    capability: Optional[str] = None
    parameters: Dict[str, Any] = Field(default_factory=dict)
    required: bool = False
    contributed: bool = False
    state: SourceLifecycleState = SourceLifecycleState.READY


class SourcePlan(BaseModel):
    intent_class: str
    confidence: Optional[float] = None
    required_evidence: List[str] = Field(default_factory=list)
    decisions: List[SourceDecision] = Field(default_factory=list)
    plan_version: str = "seed-v1"


class Citation(BaseModel):
    label: str
    source_ref: str
    page: Optional[int] = None
    bbox: Optional[List[float]] = None
    uri: Optional[str] = None


class EvidenceEnvelope(BaseModel):
    """Common enterprise evidence shape returned by every source adapter."""

    evidence_id: str
    correlation_id: str
    source: SourceCode
    capability: str
    source_ref: str
    source_record_id: Optional[str] = None
    context: ContextSpine

    freshness_class: FreshnessClass = FreshnessClass.UNKNOWN
    observed_at: Optional[datetime] = None
    data_age_seconds: Optional[float] = None
    validity_seconds: Optional[float] = None

    eligibility: EligibilityState = EligibilityState.UNKNOWN
    policy_result: PolicyResultState = PolicyResultState.NOT_EVALUATED
    approval_status: Optional[str] = None
    redaction_state: Optional[str] = None
    role_constraints: List[str] = Field(default_factory=list)

    summary: str
    structured_data: Dict[str, Any] = Field(default_factory=dict)
    raw_reference: Optional[str] = None
    citations: List[Citation] = Field(default_factory=list)
    confidence: Optional[float] = None
    gaps: List[str] = Field(default_factory=list)

    selected: bool = False
    invoked: bool = False
    returned: bool = False
    contributed: bool = False
    rejected_reason: Optional[str] = None


class SourceTrace(BaseModel):
    trace_id: str
    correlation_id: str
    source: SourceCode
    capability: Optional[str] = None
    action: str
    endpoint_or_tool: Optional[str] = None
    parameters_hash: Optional[str] = None
    status: str
    latency_ms: Optional[int] = None
    freshness_seconds: Optional[float] = None
    record_count: Optional[int] = None
    started_at: datetime = Field(default_factory=utc_now)
    finished_at: Optional[datetime] = None
    error_code: Optional[str] = None
    safe_message: Optional[str] = None


class PolicyDecision(BaseModel):
    policy_id: str
    source: Optional[SourceCode] = None
    result: PolicyResultState
    reason_code: str
    message: str
    redacted_fields: List[str] = Field(default_factory=list)


class GapRecord(BaseModel):
    code: str
    message: str
    source: Optional[SourceCode] = None
    required: bool = False
    severity: str = "warning"


class QueryRequest(BaseModel):
    question: str = Field(min_length=1)
    context: ContextSpine
    actor: ActorContext = Field(default_factory=ActorContext)
    requested_mode: str = "operator"
    request_id: Optional[str] = None


class QueryPlanResponse(BaseModel):
    correlation_id: str
    request_id: str
    context: ContextSpine
    availability: List[SourceAvailability]
    plan: SourcePlan


class AnswerRecord(BaseModel):
    outcome: Optional[str] = None
    prompt_version: Optional[str] = None
    text: str
    cited_evidence_ids: List[str] = Field(default_factory=list)
    uncertainty: Optional[str] = None
    safe_next_step: Optional[str] = None


class QueryExecutionResponse(BaseModel):
    correlation_id: str
    request_id: str
    context: ContextSpine
    availability: List[SourceAvailability]
    plan: SourcePlan
    trace: List[SourceTrace] = Field(default_factory=list)
    evidence: List[EvidenceEnvelope] = Field(default_factory=list)
    policy_decisions: List[PolicyDecision] = Field(default_factory=list)
    gaps: List[GapRecord] = Field(default_factory=list)
    sufficiency: EvidenceSufficiency = EvidenceSufficiency.UNKNOWN
    answer: Optional[AnswerRecord] = None


class ReplayRecord(QueryExecutionResponse):
    question: Optional[str] = None
    created_at: datetime = Field(default_factory=utc_now)
    # When the record stops being replayable; set by the store that holds it.
    expires_at: Optional[datetime] = None
    release_version: Optional[str] = None
    model_route: Optional[str] = None
    service_version: Optional[str] = None
    ui_version: Optional[str] = None


class SourceTestRequest(BaseModel):
    context: ContextSpine
    actor: ActorContext = Field(default_factory=ActorContext)
    capability: Optional[str] = None
    parameters: Dict[str, Any] = Field(default_factory=dict)


class SourceTestResponse(BaseModel):
    source: SourceCode
    availability: SourceAvailability
    trace: Optional[SourceTrace] = None
    safe_details: Dict[str, Any] = Field(default_factory=dict)


class SourcePolicyProfile(BaseModel):
    source: SourceCode
    enabled: bool = True
    allowed_roles: List[str] = Field(default_factory=list)
    allowed_capabilities: List[str] = Field(default_factory=list)
    freshness_requirement: FreshnessClass = FreshnessClass.UNKNOWN
    max_age_seconds: Optional[float] = None
    redact_fields: List[str] = Field(default_factory=list)
    metadata: Dict[str, Any] = Field(default_factory=dict)


class PolicyUpdateRequest(BaseModel):
    profile: SourcePolicyProfile
    actor: ActorContext = Field(default_factory=ActorContext)


class WorkbenchStatus(BaseModel):
    execution_bound: bool = False
    release_version: str
    service_name: str
    adapters_bound: List[SourceCode] = Field(default_factory=list)
    director_bound: bool = False
    buckets_bound: bool = False
    booster_bound: bool = False
    enforcement_bound: bool = False
    answer_composer_bound: bool = False
    identity_bound: bool = False
    context_authorizer_bound: bool = False
    require_host_identity: bool = False
    require_context_authorizer: bool = False
    audit_store: str = "unknown"
