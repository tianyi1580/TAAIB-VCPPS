"""ws-c agentic orchestration wrapper service.

TODO:
- Split orchestration/enforcement modules fully out of backend package.
- Replace direct module import with ws-c local package once extracted.
"""

from __future__ import annotations

import os
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from taaib_workbench.domain.models import QueryRequest, SourceAvailability, SourcePlan, EvidenceEnvelope, ContextSpine
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.integration.ws_a_security import WsASecurity, current_host_headers
from app.rag.agentic_booster import PromptPackageBuilder
from pydantic import BaseModel

from app.agentic_service import AgenticService


class WorkbenchEvidence(BaseModel):
    evidence_id: str
    source: str
    source_ref: Optional[str] = None
    summary: str
    citations: List[Dict[str, Any]] = []
    document_title: Optional[str] = None
    confidence: Optional[float] = None
    freshness_class: Optional[str] = None
    reality_class: Optional[str] = None


class WorkbenchGap(BaseModel):
    code: str
    message: str = ""
    source: Optional[str] = None
    required: bool = False
    severity: Optional[str] = None


class WorkbenchComposeRequest(BaseModel):
    question: str
    tenant_id: str
    vcpps_id: str
    evidence: List[WorkbenchEvidence] = []
    gaps: List[WorkbenchGap] = []


class ExplainRequest(BaseModel):
    question: str
    tenant_id: Optional[str] = None
    plant_id: Optional[str] = None
    machine_ids: Optional[List[str]] = None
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


class RecommendRequest(BaseModel):
    question: str
    goal: str
    tenant_id: Optional[str] = None
    plant_id: Optional[str] = None
    machine_ids: Optional[List[str]] = None
    time_range_start_utc: Optional[str] = None
    time_range_end_utc: Optional[str] = None
    sku: Optional[str] = None
    modeling_goals: Optional[List[str]] = None
    telemetry_data: Optional[Dict[str, Any]] = None
    model_outputs: Optional[Dict[str, Any]] = None
    aas_context: Optional[Dict[str, Any]] = None
    grasp_rl_artifacts: Optional[Dict[str, Any]] = None


class DraftLogicRequest(BaseModel):
    question: str
    goal: str
    tenant_id: Optional[str] = None
    plant_id: Optional[str] = None
    machine_ids: Optional[List[str]] = None
    time_range_start_utc: Optional[str] = None
    time_range_end_utc: Optional[str] = None
    sku: Optional[str] = None
    modeling_goals: Optional[List[str]] = None
    telemetry_data: Optional[Dict[str, Any]] = None
    model_outputs: Optional[Dict[str, Any]] = None
    aas_context: Optional[Dict[str, Any]] = None
    grasp_rl_artifacts: Optional[Dict[str, Any]] = None


app = FastAPI(
    title="TAAIB WS-C Agentic Orchestration API",
    description="Thin runnable ws-c wrapper around existing agentic orchestration module",
    version="0.1.0",
)

service = AgenticService()


def _env_flag(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return str(raw).strip().lower() in {"1", "true", "yes", "on"}


TRUST_GATEWAY_IDENTITY_HEADERS = _env_flag("TRUST_GATEWAY_IDENTITY_HEADERS", False)


def _resolved_tenant(body_tenant: Optional[str], header_tenant: Optional[str]) -> str:
    if TRUST_GATEWAY_IDENTITY_HEADERS:
        trusted = (header_tenant or "").strip()
        if not trusted:
            raise HTTPException(status_code=401, detail="Missing trusted tenant header: X-TAAIB-Tenant-ID")
        return trusted
    return (body_tenant or "").strip() or (header_tenant or "").strip()


def _enforce_tenant_match(body_tenant: Optional[str], header_tenant: Optional[str]) -> None:
    if not TRUST_GATEWAY_IDENTITY_HEADERS:
        return
    bt = (body_tenant or "").strip()
    ht = (header_tenant or "").strip()
    if bt and ht and bt != ht:
        raise HTTPException(status_code=403, detail="tenant_id does not match trusted gateway header")


def _enforce_trusted_user_header(header_user: Optional[str]) -> None:
    if not TRUST_GATEWAY_IDENTITY_HEADERS:
        return
    if not (header_user or "").strip():
        raise HTTPException(status_code=401, detail="Missing trusted user header: X-TAAIB-User-ID")


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "status": "healthy",
        "service": "ws-c",
        "component": "agentic-wrapper",
    }


@app.get("/ready")
def ready() -> Dict[str, Any]:
    return {
        "status": "ready",
        "service": "ws-c",
        "trust_gateway_identity_headers": TRUST_GATEWAY_IDENTITY_HEADERS,
    }


@app.middleware("http")
async def private_identity(request: Request, call_next):
    # Private routes never inherit permissive legacy development defaults.
    if request.url.path.startswith("/internal/workbench/"):
        if not request.headers.get("x-taaib-tenant-id", "").strip() or not request.headers.get("x-taaib-user-id", "").strip():
            return JSONResponse(status_code=401, content={"detail": "Missing trusted host identity"})
    forwarded = {key: value for key, value in request.headers.items() if key.lower() in WsASecurity.IDENTITY_HEADERS}
    token = current_host_headers.set(forwarded)
    try:
        return await call_next(request)
    finally:
        current_host_headers.reset(token)


class PortRequest(BaseModel):
    request: QueryRequest
    availability: List[SourceAvailability] = []
    evidence: List[EvidenceEnvelope] = []
    plan: Optional[SourcePlan] = None


class RetainRequest(BaseModel):
    context: Optional[ContextSpine] = None
    correlation_id: str
    evidence: List[EvidenceEnvelope]


def validate_port(body, tenant, user):
    if body.request.context.tenant_id != tenant or body.request.actor.user_id != user:
        raise HTTPException(403, "Host identity does not match request")
    try:
        service.helpers.normalize_workbench_evidence(body.request.context, body.evidence, service.utils)
    except ValueError:
        raise HTTPException(403, "Evidence scope mismatch")


class SourcePortRequest(PortRequest):
    source: SourceCode
    capability: Optional[str] = None
    parameters: Dict[str, Any] = {}
    correlation_id: str = ""


@app.post("/internal/workbench/sources/health")
async def workbench_source_health(body: SourcePortRequest, x_taaib_tenant_id: str = Header(), x_taaib_user_id: str = Header()):
    validate_port(body, x_taaib_tenant_id, x_taaib_user_id)
    return await service.helpers.workbench_sources()[body.source].health(body.request.context, body.request.actor)


@app.post("/internal/workbench/sources/invoke")
async def workbench_source_invoke(body: SourcePortRequest, x_taaib_tenant_id: str = Header(), x_taaib_user_id: str = Header()):
    validate_port(body, x_taaib_tenant_id, x_taaib_user_id)
    if not body.capability or not body.correlation_id:
        raise HTTPException(422, "Capability and correlation ID are required")
    try:
        evidence, trace = await service.helpers.invoke_workbench_source(body.source, body.request,
            body.capability, body.parameters, body.correlation_id)
    except ValueError:
        raise HTTPException(403, "Source evidence scope mismatch")
    return {"evidence": evidence, "trace": trace}


@app.post("/internal/workbench/plan")
async def workbench_plan(body: PortRequest, x_taaib_tenant_id: str = Header(), x_taaib_user_id: str = Header()):
    validate_port(body, x_taaib_tenant_id, x_taaib_user_id)
    return await service.director.plan_sources(body.request, body.availability)


@app.post("/internal/workbench/buckets/retain")
def workbench_retain(body: RetainRequest, x_taaib_tenant_id: str = Header(), x_taaib_user_id: str = Header()):
    if body.context and body.context.tenant_id != x_taaib_tenant_id:
        raise HTTPException(403, "Bucket context mismatch")
    if any(e.context.tenant_id != x_taaib_tenant_id or e.correlation_id != body.correlation_id for e in body.evidence):
        raise HTTPException(403, "Evidence scope mismatch")
    try:
        service.bucket_store.retain_workbench(body.correlation_id, body.evidence, body.context)
    except ValueError:
        raise HTTPException(403, "Bucket scope mismatch")
    except Exception:
        raise HTTPException(503, "Bucket store unavailable")
    return {"retained": len(body.evidence)}


@app.post("/internal/workbench/booster/packet")
def workbench_packet(body: PortRequest, x_taaib_tenant_id: str = Header(), x_taaib_user_id: str = Header()):
    validate_port(body, x_taaib_tenant_id, x_taaib_user_id)
    tokenizer = None
    if os.getenv("EMBEDDINGS_URL"):
        def tokenizer(text):
            import requests
            with requests.Session() as client:
                client.trust_env = False
                response = client.post(os.environ["EMBEDDINGS_URL"].rstrip("/") + "/tokenize",
                    json={"texts": [text]}, timeout=2, allow_redirects=False)
                response.raise_for_status()
                count = response.json()["counts"][0]
                if not isinstance(count, int) or isinstance(count, bool) or count < 0:
                    raise ValueError("Invalid tokenizer response")
                return count
    return PromptPackageBuilder.build_workbench_packet(body.request, body.evidence, token_counter=tokenizer)


@app.post("/internal/workbench/enforcement/evaluate")
def workbench_evaluate(body: PortRequest, x_taaib_tenant_id: str = Header(), x_taaib_user_id: str = Header()):
    validate_port(body, x_taaib_tenant_id, x_taaib_user_id)
    if body.plan is None:
        raise HTTPException(422, "Source plan is required")
    policy, gaps, evidence = service.enforcement.evaluate_workbench(body.request, body.plan, body.evidence)
    return {"policy": policy, "gaps": gaps, "evidence": evidence}


@app.post("/internal/workbench/compose")
def compose_workbench_answer(
    body: WorkbenchComposeRequest,
    x_taaib_tenant_id: Optional[str] = Header(default=None),
    x_taaib_user_id: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    if body.tenant_id != x_taaib_tenant_id:
        raise HTTPException(403, "Host tenant does not match request")
    return service.compose_workbench_answer(
        question=body.question,
        tenant_id=_resolved_tenant(body.tenant_id, x_taaib_tenant_id),
        vcpps_id=body.vcpps_id,
        evidence=[item.model_dump(exclude_none=True) for item in body.evidence],
        gaps=[item.model_dump(exclude_none=True) for item in body.gaps],
    )


@app.post("/agentic/explain")
async def explain(
    body: ExplainRequest,
    x_taaib_tenant_id: Optional[str] = Header(default=None),
    x_taaib_user_id: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    _enforce_tenant_match(body.tenant_id, x_taaib_tenant_id)
    _enforce_trusted_user_header(x_taaib_user_id)
    return await service.handle_explain_request(
        user_question=body.question,
        tenant_id=_resolved_tenant(body.tenant_id, x_taaib_tenant_id),
        plant_id=body.plant_id or "",
        machine_ids=body.machine_ids or [],
        time_window_start=body.time_range_start_utc or "",
        time_window_end=body.time_range_end_utc or "",
        sku=body.sku,
        modeling_goals=body.modeling_goals,
        telemetry_data=body.telemetry_data,
        model_outputs=body.model_outputs,
        aas_context=body.aas_context,
        grasp_rl_artifacts=body.grasp_rl_artifacts,
        human_in_loop_enabled=bool(body.human_in_loop_enabled),
        interaction_mode=body.interaction_mode,
        workflow_stage=body.workflow_stage,
        scope_context=body.scope_context,
        evidence_plan=body.evidence_plan,
    )


@app.post("/agentic/recommend")
async def recommend(
    body: RecommendRequest,
    x_taaib_tenant_id: Optional[str] = Header(default=None),
    x_taaib_user_id: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    _enforce_tenant_match(body.tenant_id, x_taaib_tenant_id)
    _enforce_trusted_user_header(x_taaib_user_id)
    return await service.handle_recommend_request(
        user_question=body.question,
        goal=body.goal,
        tenant_id=_resolved_tenant(body.tenant_id, x_taaib_tenant_id),
        plant_id=body.plant_id or "",
        machine_ids=body.machine_ids or [],
        time_window_start=body.time_range_start_utc or "",
        time_window_end=body.time_range_end_utc or "",
        sku=body.sku,
        modeling_goals=body.modeling_goals,
        telemetry_data=body.telemetry_data,
        model_outputs=body.model_outputs,
        aas_context=body.aas_context,
        grasp_rl_artifacts=body.grasp_rl_artifacts,
    )


@app.post("/agentic/draft-logic")
async def draft_logic(
    body: DraftLogicRequest,
    x_taaib_tenant_id: Optional[str] = Header(default=None),
    x_taaib_user_id: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    _enforce_tenant_match(body.tenant_id, x_taaib_tenant_id)
    _enforce_trusted_user_header(x_taaib_user_id)
    return await service.handle_draft_logic_request(
        user_question=body.question,
        goal=body.goal,
        tenant_id=_resolved_tenant(body.tenant_id, x_taaib_tenant_id),
        plant_id=body.plant_id or "",
        machine_ids=body.machine_ids or [],
        time_window_start=body.time_range_start_utc,
        time_window_end=body.time_range_end_utc,
        sku=body.sku,
        modeling_goals=body.modeling_goals,
        telemetry_data=body.telemetry_data,
        model_outputs=body.model_outputs,
        aas_context=body.aas_context,
        grasp_rl_artifacts=body.grasp_rl_artifacts,
    )
