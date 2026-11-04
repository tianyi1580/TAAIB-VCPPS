"""ws-c agentic orchestration wrapper service.

TODO:
- Split orchestration/enforcement modules fully out of backend package.
- Replace direct module import with ws-c local package once extracted.
"""

from __future__ import annotations

import os
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, Header, HTTPException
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


@app.post("/internal/workbench/compose")
def compose_workbench_answer(
    body: WorkbenchComposeRequest,
    x_taaib_tenant_id: Optional[str] = Header(default=None),
    x_taaib_user_id: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    _enforce_tenant_match(body.tenant_id, x_taaib_tenant_id)
    _enforce_trusted_user_header(x_taaib_user_id)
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
