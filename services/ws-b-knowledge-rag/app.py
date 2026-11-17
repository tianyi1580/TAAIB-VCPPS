"""ws-b Knowledge/RAG service.

This service owns the public /rag boundary and calls ws-d over HTTP.
It avoids importing backend internals so service ownership stays explicit.
"""

from __future__ import annotations

import json
import os
from typing import Any, Dict, Optional
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import FastAPI, Header, HTTPException, Request as FastAPIRequest
from starlette.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel


class RAGQueryRequest(BaseModel):
    query: str
    tenantId: Optional[str] = None
    plantId: Optional[str] = None
    assetId: Optional[str] = None
    streamId: Optional[str] = None
    horizon: Optional[str] = None
    sku: Optional[str] = None
    modelingGoals: Optional[list[str]] = None
    timeRangeStartUtc: Optional[str] = None
    timeRangeEndUtc: Optional[str] = None
    userId: Optional[str] = None


app = FastAPI(
    title="TAAIB WS-B Knowledge/RAG API",
    description="WS-B API boundary with ws-d runtime integration",
    version="0.1.0",
)


def _env_flag(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return str(raw).strip().lower() in {"1", "true", "yes", "on"}


TRUST_GATEWAY_IDENTITY_HEADERS = _env_flag("TRUST_GATEWAY_IDENTITY_HEADERS", False)
WS_D_BASE_URL = (os.getenv("WS_D_BASE_URL") or "http://ws-d-rag:9000").strip().rstrip("/")
WS_B_TIMEOUT_SECONDS = float((os.getenv("WS_B_TIMEOUT_SECONDS") or "8").strip())
_LAST_SESSION_ID: Optional[str] = None


def _trusted_identity(user_id: Optional[str], tenant_id: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    trusted_tenant = (tenant_id or "").strip() or None
    trusted_user = (user_id or "").strip() or None
    if TRUST_GATEWAY_IDENTITY_HEADERS:
        if not trusted_tenant:
            raise HTTPException(status_code=401, detail="Missing trusted tenant header: X-TAAIB-Tenant-ID")
        if not trusted_user:
            raise HTTPException(status_code=401, detail="Missing trusted user header: X-TAAIB-User-ID")
    return trusted_user, trusted_tenant


def _resolve_tenant(body_tenant: Optional[str], header_tenant: Optional[str]) -> Optional[str]:
    if TRUST_GATEWAY_IDENTITY_HEADERS:
        trusted = (header_tenant or "").strip()
        if not trusted:
            raise HTTPException(status_code=401, detail="Missing trusted tenant header: X-TAAIB-Tenant-ID")
        return trusted
    return (body_tenant or "").strip() or (header_tenant or "").strip() or None


def _http_json(method: str, path: str, payload: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    url = f"{WS_D_BASE_URL}{path}"
    body = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"

    request = Request(url=url, method=method.upper(), data=body, headers=headers)
    try:
        with urlopen(request, timeout=WS_B_TIMEOUT_SECONDS) as response:
            raw = response.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else {}
    except HTTPError as exc:
        detail = f"ws-d returned HTTP {exc.code} for {path}"
        raise HTTPException(status_code=502, detail=detail) from exc
    except URLError as exc:
        raise HTTPException(status_code=503, detail=f"ws-d unreachable at {WS_D_BASE_URL}: {exc}") from exc
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail=f"ws-d timeout for {path}") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"ws-b runtime integration error: {exc}") from exc


def _map_cards_to_evidence(cards: list[Dict[str, Any]]) -> list[Dict[str, Any]]:
    mapped: list[Dict[str, Any]] = []
    for card in cards:
        metadata = card.get("metadata") if isinstance(card.get("metadata"), dict) else {}
        steps = card.get("relevant_steps") if isinstance(card.get("relevant_steps"), list) else []
        mapped.append(
            {
                "source": "ws-d-runtime",
                "doc_id": str(card.get("card_id") or metadata.get("card_id") or "unknown"),
                "doc_type": str(card.get("doc_type") or metadata.get("doc_type") or "document"),
                "title": str(metadata.get("title") or card.get("title") or card.get("document_title") or "Untitled"),
                "snippet": str(card.get("content") or metadata.get("summary") or card.get("snippet")
                               or "\n".join(step for step in steps if isinstance(step, str)))[:280],
                "approval_status": str(metadata.get("approval_status") or card.get("approval_status") or "unknown"),
            }
        )
    return mapped


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "status": "healthy",
        "service": "ws-b",
        "component": "rag-wrapper",
        "release_version": os.getenv("TAAIB_RELEASE_VERSION", "unreleased"),
    }


@app.get("/ready")
def ready() -> Dict[str, Any]:
    runtime = _http_json("GET", "/ready")
    payload = {
        "status": "ready" if runtime.get("status") == "ready" else "not_ready",
        "service": "ws-b",
        "trust_gateway_identity_headers": TRUST_GATEWAY_IDENTITY_HEADERS,
        "runtime_source": "ws-d-http",
        "runtime": runtime,
    }
    if payload["status"] != "ready":
        return JSONResponse(status_code=503, content=payload)
    return payload


@app.post("/rag/query")
async def rag_query(
    body: RAGQueryRequest,
    request: FastAPIRequest,
    x_taaib_tenant_id: Optional[str] = Header(default=None),
    x_taaib_user_id: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    global _LAST_SESSION_ID
    _, trusted_tenant = _trusted_identity(x_taaib_user_id, x_taaib_tenant_id)
    if TRUST_GATEWAY_IDENTITY_HEADERS and body.tenantId and trusted_tenant and body.tenantId != trusted_tenant:
        raise HTTPException(status_code=403, detail="tenantId does not match trusted gateway tenant context")

    # Legacy plantId carries a selected vCPPS ID, not a physical plant identifier.
    # Validate that exact ID against current host membership before retrieval.
    services = getattr(request.app.state, "workbench_services", None)
    if services is None or services.identity is None or services.context_authorizer is None:
        raise HTTPException(status_code=503, detail={"code": "CONTEXT_CHECK_UNAVAILABLE"})
    from taaib_workbench.domain.models import ContextSpine
    from taaib_workbench.integration.ws_a_security import HostAccessError, SessionActor
    try:
        actor = await services.identity.actor_from_headers(dict(request.headers))
        if not isinstance(actor, SessionActor):
            raise HostAccessError(401, "IDENTITY_UNAUTHORIZED")
        if ((body.tenantId and body.tenantId.strip() != actor.tenant_id)
                or (body.userId and body.userId.strip() != actor.user_id)):
            raise HostAccessError(403, "CONTEXT_UNAUTHORIZED")
        plant_scope = (body.plantId or "").strip()
        if not plant_scope:
            raise HostAccessError(400, "CONTEXT_UNRESOLVED")
        context_spine = ContextSpine(tenant_id=actor.tenant_id, vcpps_id=plant_scope)
        await services.context_authorizer.assert_context_access(actor, context_spine, "rag.query")
    except HostAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail={"code": exc.code}) from exc
    user_id = actor.user_id
    tenant_scope = actor.tenant_id
    ws_d_payload = {
        "query": body.query,
        "user_context": {
            "user_id": user_id,
            "tenant_id": tenant_scope,
            "plant_id": plant_scope,
            "asset_ids": [body.assetId] if body.assetId else [],
            "user_role": "operator",
        },
    }

    ws_d_result = await run_in_threadpool(_http_json, "POST", "/rag/retrieve", ws_d_payload)
    cards = ws_d_result.get("evidence_cards") if isinstance(ws_d_result.get("evidence_cards"), list) else []
    session_id = str(ws_d_result.get("session_id") or "") or None
    if session_id:
        _LAST_SESSION_ID = session_id

    context: Dict[str, Any] = {}
    if tenant_scope:
        context["tenant_id"] = tenant_scope
    if plant_scope:
        context["plant_id"] = plant_scope

    return {
        "rag_triggered": len(cards) > 0,
        "director": {
            "rag_needed": len(cards) > 0,
            "strategy": "ws-d-retrieve",
            "query": body.query,
            "scope": context.get("tenant_id") or "DEFAULT",
        },
        "telemetry": [],
        "mongo_evidence": _map_cards_to_evidence(cards),
        "aas_injected": None,
        "explanation": str(ws_d_result.get("evidence_prompt") or "Evidence retrieved from ws-d runtime."),
        "session_id": session_id,
        "runtime_source": "ws-d-http",
        "runtime_note": None,
    }


@app.get("/rag/status")
def rag_status() -> Dict[str, Any]:
    ready = _http_json("GET", "/ready")
    modules = _http_json("GET", "/modules/status")
    return {
        "runtime_available": ready.get("status") == "ready",
        "runtime_source": "ws-d-http",
        "detail": "ws-d runtime reachable over internal network",
        "ready": ready,
        "modules": modules,
    }


@app.get("/rag/session-summary")
def rag_summary() -> Dict[str, Any]:
    if not _LAST_SESSION_ID:
        return {
            "runtime_source": "ws-d-http",
            "session_id": None,
            "summary": {
                "status": "idle",
                "reason": "No ws-b query has established a ws-d session yet.",
            },
        }

    summary = _http_json("GET", f"/session/{_LAST_SESSION_ID}/summary")
    return {
        "runtime_source": "ws-d-http",
        "session_id": _LAST_SESSION_ID,
        "summary": summary,
    }


# ─── Five-Source Adapter Workbench (Additive Integration) ─────────────────────
try:
    import logging
    from taaib_workbench.integration.mount import mount_workbench
    try:
        from .workbench_bindings import build_platform_workbench_services
    except ImportError:
        from workbench_bindings import build_platform_workbench_services

    workbench_services = build_platform_workbench_services()
    app.state.workbench_services = workbench_services
    mount_workbench(app, workbench_services, prefix="/rag/workbench")
    try:
        from .documents import mount_documents
    except ImportError:
        from documents import mount_documents
    mount_documents(app, workbench_services, WS_D_BASE_URL, WS_B_TIMEOUT_SECONDS)
    logging.getLogger(__name__).info("Five-Source Adapter Workbench successfully mounted at /rag/workbench")
except Exception as _wb_exc:
    import logging
    if (os.getenv("TAAIB_WORKBENCH_ENVIRONMENT") or "").strip().lower() == "production":
        raise
    logging.getLogger(__name__).warning("Five-Source Adapter Workbench mount skipped: %s", _wb_exc)
