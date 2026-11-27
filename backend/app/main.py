"""
main.py — FastAPI entry point for the TAAIB-vCPPS Intelligence Layer demo backend.
Run with: uvicorn app.main:app --reload
"""
from datetime import datetime, timezone
import importlib
import json
import os
import logging
import re
import shutil
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from pathlib import Path
from dotenv import load_dotenv
from fastapi import Body, FastAPI, Query, HTTPException, Header
from fastapi import Request as HttpRequest
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from typing import Any, List, Optional, Tuple

from .session_proxy import build_session_payload
from .telemetry_evidence import telemetry_evidence_router
from .document_approval import write_approval
from .workbench_run_access import authorize_run_read, resolve_run_identity

from .data_loader import load_vcpps_sample
from .modeling_context_store import ModelingContextStore
from .review_request_store import ReviewRequestStore
from .rag_runtime_adapter import rag_query_adapted, rag_runtime_status, rag_session_summary
from .influx_adapter import get_telemetry_window
from .telemetry_adapter import query_signal_stats
from .model_selection import (
    build_execution_status,
    has_selection_mismatch,
    normalize_selected_descriptive_models,
    parse_selected_models_hint_csv,
)
from .model_compatibility import build_model_compatibility_report
from .run_compute import compute_and_persist_run_dashboard
from .run_jobs import peek_run_compute, start_run_compute
from .run_pipeline_store import RunPipelineStore
from .agentic_service import AgenticService
from .sku_mode import normalize_sku_values, resolve_sku_mode
from .schemas import (
    BasyxShellsResponse,
    BasyxSubmodelDetailResponse,
    BasyxZoneDetailResponse,
    BasyxZonesResponse,
    BehaviorProfileResponse,
    DashboardResponse,
    ForecastResponse,
    HealthMonitoringResponse,
    InsightResponse,
    KPIStat,
    MaintenanceResponse,
    ModelCompatibilityResponse,
    ModelingContextCreateRequest,
    ModelingContextEcho,
    MachineScopeUpdateRequest,
    MachineScopeUpdateResponse,
    ModelingContextDeleteResponse,
    ModelingContextHistoryItem,
    ModelingContextHistoryResponse,
    ModelingContextRecord,
    TelemetrySignalStatsResponse,
    TelemetryWindowResponse,
    VCPPSSimulationControlRequest,
    VCPPSSimulationControlResponse,
    VCPPSSimulationStateResponse,
    PlantHierarchyMachine,
    PlantHierarchyProcessArea,
    PlantHierarchyResponse,
    PlantHierarchyV2ContextSummary,
    PlantHierarchyV2Response,
    PlantHierarchyV2SelectionSummary,
    PlantMachineDetailResponse,
    PlantMachinePageResponse,
    PlantManifestResponse,
    PlantScopeKeyPageResponse,
    OptimizationComparisonResponse,
    RAGQueryRequest,
    RAGQueryResponse,
    RAGSessionSummaryResponse,
    RAGStatusResponse,
    TenantsResponse,
    VCPPSContextResponse,
    VCPPSListResponse,
    ZoneCard,
    AgenticExplainRequest,
    AgenticExplainResponse,
    AgenticRecommendRequest,
    AgenticRecommendResponse,
    AgenticDraftLogicRequest,
    AgenticDraftLogicResponse,
    AgenticReviewRequestCreateRequest,
    AgenticReviewRequestListResponse,
    AgenticReviewRequestItem,
    AgenticReviewDecisionRequest,
    AgenticReviewDecisionResponse,
    AgenticReviewApplyRequest,
    AgenticReviewApplyResponse,
    AgenticReviewDeleteResponse,
    AgenticReviewRequestResponse,
)
from .services import (
    apply_context_filters_to_dashboard_payload,
    enrich_dashboard_payload_for_rca,
    build_operator_plant_hierarchy_v2_from_payload,
    build_live_plant_hierarchy,
    build_live_operator_plant_hierarchy_v2,
    build_basyx_shells,
    build_basyx_submodel_detail,
    build_basyx_zone_detail,
    build_basyx_zones,
    build_tenants_list,
    build_vcpps_context,
    build_vcpps_list,
    build_vcpps_simulation_state,
    control_vcpps_simulation,
    proxy_platform_vcpps_request,
    build_behavior_profiles,
    build_dashboard,
    build_forecast,
    build_health_monitoring_for_context,
    build_insight,
    build_kpis,
    build_maintenance,
    build_optimization_comparison,
    build_zone_status,
    _humanize_unavailable_reason,
)


# Ensure .env values are available to app-level services.
def _load_backend_env() -> None:
    backend_env_path = Path(__file__).resolve().parents[1] / ".env"
    logger = logging.getLogger(__name__)
    backend_loaded = load_dotenv(dotenv_path=backend_env_path, override=False)
    logger.warning("Environment load attempted from %s (loaded=%s)", backend_env_path, backend_loaded)

    influx_present = all([
        bool(os.getenv("INFLUX_HOST")),
        bool(os.getenv("INFLUX_DATABASE")),
        bool(os.getenv("INFLUX_TOKEN")),
    ])
    timescale_present = bool(str(os.getenv("TIMESCALE_HOST") or "").strip() and os.getenv("TIMESCALE_PASSWORD"))
    if not timescale_present and not influx_present:
        test_connections_env_path = Path(__file__).resolve().parents[2] / "scripts" / "test-connections" / ".env"
        test_connections_loaded = load_dotenv(dotenv_path=test_connections_env_path, override=False)
        logger.warning(
            "Environment fallback load attempted from %s (loaded=%s)",
            test_connections_env_path,
            test_connections_loaded,
        )

    logger.warning(
        "Telemetry env after startup: timescale_host=%s timescale_password=%s influx_host=%s influx_database=%s influx_token=%s active_vcpps=%s",
        "present" if bool(str(os.getenv("TIMESCALE_HOST") or "").strip()) else "missing",
        "present" if bool(os.getenv("TIMESCALE_PASSWORD")) else "missing",
        "present" if bool(os.getenv("INFLUX_HOST")) else "missing",
        "present" if bool(os.getenv("INFLUX_DATABASE")) else "missing",
        "present" if bool(os.getenv("INFLUX_TOKEN")) else "missing",
        os.getenv("INFLUX_ACTIVE_VCPPS_ID") or "missing",
    )


_load_backend_env()

logger = logging.getLogger(__name__)
context_store = ModelingContextStore()
review_request_store = ReviewRequestStore()
pipeline_store = RunPipelineStore()
agentic_service = AgenticService()  # Initialize agentic framework

HITL_NOTIFICATION_WEBHOOK_URL = (os.getenv("HITL_NOTIFICATION_WEBHOOK_URL") or "").strip()


def _emit_hitl_notification(event: str, payload: dict[str, Any]) -> None:
    """Best-effort webhook notification for HITL queue events."""
    if not HITL_NOTIFICATION_WEBHOOK_URL:
        return
    try:
        body = {
            "event": event,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "payload": payload,
        }
        req = Request(
            HITL_NOTIFICATION_WEBHOOK_URL,
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urlopen(req, timeout=3.0):
            pass
    except Exception as exc:
        logger.warning("HITL notification webhook failed: %s", exc)


def _slug_part(value: str, default: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "-", (value or "").strip().lower()).strip("-")
    if not cleaned:
        return default
    return cleaned[:18]


def _generate_run_id(tenant: str, vcpps: str) -> str:
    ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    tenant_part = _slug_part(tenant, "tenant")
    vcpps_part = _slug_part(vcpps, "vcpps")
    suffix = datetime.now(timezone.utc).strftime("%f")[-4:]
    return f"run-{tenant_part}-{vcpps_part}-{ts}-{suffix}"


def _first_nonempty(*values: Optional[str]) -> Optional[str]:
    for value in values:
        if value is not None and str(value).strip():
            return str(value).strip()
    return None


def _env_flag(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return str(raw).strip().lower() in {"1", "true", "yes", "on"}


TRUST_GATEWAY_IDENTITY_HEADERS = _env_flag("TRUST_GATEWAY_IDENTITY_HEADERS", False)
READINESS_REQUIRE_LIVE_CONFIG = _env_flag("READINESS_REQUIRE_LIVE_CONFIG", False)
WS_A_READY_REQUIRE_PEERS = _env_flag("WS_A_READY_REQUIRE_PEERS", False)
WS_A_ENABLE_LEGACY_AI_ROUTES = _env_flag("WS_A_ENABLE_LEGACY_AI_ROUTES", True)


def _cors_allow_origins() -> list[str]:
    configured = (os.getenv("CORS_ALLOW_ORIGINS") or "").strip()
    if configured:
        return [origin.strip() for origin in configured.split(",") if origin.strip()]
    return [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]


def _resolve_tenant_from_request(
    *,
    tenant_id: Optional[str],
    tenantId: Optional[str],
    inheritedTenant: Optional[str],
    x_taaib_tenant_id: Optional[str],
) -> Optional[str]:
    if TRUST_GATEWAY_IDENTITY_HEADERS:
        # In production mode, tenant context is trusted only from gateway-injected headers.
        trusted_tenant = _first_nonempty(x_taaib_tenant_id)
        if not trusted_tenant:
            raise HTTPException(status_code=401, detail="Missing trusted tenant header: X-TAAIB-Tenant-ID")
        return trusted_tenant
    return _first_nonempty(tenant_id, tenantId, inheritedTenant, x_taaib_tenant_id)


def _enforce_gateway_tenant(payload_tenant: Optional[str], header_tenant: Optional[str]) -> None:
    if not TRUST_GATEWAY_IDENTITY_HEADERS:
        return
    payload_value = (payload_tenant or "").strip()
    header_value = (header_tenant or "").strip()
    if payload_value and header_value and payload_value != header_value:
        raise HTTPException(
            status_code=403,
            detail="Tenant in request payload does not match trusted gateway tenant context.",
        )


def _legacy_ai_route_guard(path: str) -> None:
    """Block split-service AI entrypoints on ws-a when legacy is off.

    Review-queue routes stay on ws-a (they are not on ws-c yet), so they are
    not blocked here even when WS_A_ENABLE_LEGACY_AI_ROUTES=false.
    """
    if WS_A_ENABLE_LEGACY_AI_ROUTES:
        return
    normalized = str(path or "")
    review_on_ws_a = normalized.startswith("/api/agentic/review")
    if review_on_ws_a:
        return
    raise HTTPException(
        status_code=404,
        detail=(
            f"Route '{path}' is disabled in ws-a deployment mode. "
            "Use /intelligence/rag/* for ws-b and /intelligence/agentic/* for ws-c."
        ),
    )


def _peer_ready_urls() -> list[str]:
    raw = (os.getenv("WS_A_PEER_READY_URLS") or "").strip()
    if not raw:
        return []
    return [token.strip() for token in raw.split(",") if token.strip()]


def _peer_ready_timeout_seconds() -> float:
    raw = (os.getenv("WS_A_PEER_READY_TIMEOUT_SECONDS") or "2.0").strip()
    try:
        return max(0.2, float(raw))
    except Exception:
        return 2.0


def _check_peer_ready(url: str, timeout_seconds: float) -> dict[str, Any]:
    try:
        with urlopen(url, timeout=timeout_seconds) as response:
            status_code = int(getattr(response, "status", None) or response.getcode())
            return {
                "url": url,
                "status": "ok" if status_code < 400 else "not_ready",
                "http_status": status_code,
            }
    except HTTPError as exc:
        return {
            "url": url,
            "status": "not_ready",
            "http_status": int(exc.code or 500),
            "error": str(exc),
        }
    except (URLError, TimeoutError) as exc:
        return {
            "url": url,
            "status": "not_ready",
            "http_status": 503,
            "error": str(exc),
        }
    except Exception as exc:
        return {
            "url": url,
            "status": "not_ready",
            "http_status": 500,
            "error": str(exc),
        }


def _parse_csv_query(value: Optional[str]) -> list[str]:
    if value is None:
        return []
    return [token.strip() for token in str(value).split(",") if token.strip()]


def _build_request_context(
    *,
    tenant_id: Optional[str],
    vcpps_id: Optional[str],
    stream_id: Optional[str],
    horizon: Optional[str],
    sku: Optional[str],
    sku_mode: Optional[str] = None,
    sku_values: Optional[str] = None,
    run_id: Optional[str] = None,
    workflow_process_area_ids: Optional[str] = None,
    workflow_machine_ids: Optional[str] = None,
    workflow_machine_scope_keys: Optional[str] = None,
    workflow_focused_machine_id: Optional[str] = None,
    workflow_focused_machine_scope_key: Optional[str] = None,
    selected_action_ids: Optional[str] = None,
) -> dict[str, Any]:
    context = {
        k: v
        for k, v in (
            ("tenantId", tenant_id),
            ("vcppsId", vcpps_id),
            ("streamId", stream_id),
            ("horizon", horizon),
            ("sku", sku),
            ("sku_mode", sku_mode),
            ("runId", run_id),
        )
        if v
    }
    parsed_sku_values = _parse_csv_query(sku_values)
    if parsed_sku_values:
        context["sku_values"] = parsed_sku_values
    area_ids = _parse_csv_query(workflow_process_area_ids)
    machine_ids = _parse_csv_query(workflow_machine_ids)
    machine_scope_keys = _parse_csv_query(workflow_machine_scope_keys)
    if area_ids:
        context["workflowScopeProcessAreaIds"] = area_ids
    if machine_ids:
        context["workflowScopeMachineIds"] = machine_ids
    if machine_scope_keys:
        context["workflowScopeMachineScopeKeys"] = machine_scope_keys
    if workflow_focused_machine_id:
        context["workflowScopeFocusedMachineId"] = workflow_focused_machine_id
    if workflow_focused_machine_scope_key:
        context["workflowScopeFocusedMachineScopeKey"] = workflow_focused_machine_scope_key
    parsed_action_ids = _parse_csv_query(selected_action_ids)
    if parsed_action_ids:
        context["selectedActionIds"] = parsed_action_ids
    return context


def _store_machine_scope(run_id: Optional[str], context: dict[str, Any]) -> None:
    """Keep a hierarchy machine selection on the session so the next run can read only those machines."""
    if not run_id:
        return
    machine_ids = context.get("workflowScopeMachineIds") or []
    machine_keys = context.get("workflowScopeMachineScopeKeys") or []
    if not machine_ids and not machine_keys:
        return
    try:
        context_store.patch_session(
            run_id,
            {
                "workflowScopeMachineIds": list(machine_ids),
                "workflowScopeMachineScopeKeys": list(machine_keys),
            },
        )
    except Exception:
        logger.exception("Could not store workflow machine scope: run_id=%s", run_id)


def _enrich_context_from_run_session(context: dict[str, Any], run_id: Optional[str]) -> dict[str, Any]:
    if not run_id:
        return context

    record, backend, status, warnings = context_store.get_session(run_id)
    if not record:
        if status != "missing":
            logger.warning("Dashboard run context lookup status=%s backend=%s warnings=%s", status, backend, warnings)
        return context

    if not context.get("tenantId") and record.get("tenant"):
        context["tenantId"] = str(record.get("tenant"))
    if not context.get("vcppsId") and record.get("vcpps"):
        context["vcppsId"] = str(record.get("vcpps"))
    if not context.get("streamId") and record.get("stream"):
        context["streamId"] = str(record.get("stream"))
    if not context.get("horizon") and record.get("horizon"):
        context["horizon"] = str(record.get("horizon"))
    if not context.get("sku") and record.get("sku"):
        context["sku"] = str(record.get("sku"))
    if not context.get("sku_mode") and record.get("sku_mode"):
        context["sku_mode"] = str(record.get("sku_mode"))
    if not context.get("sku_values") and record.get("sku_values"):
        context["sku_values"] = list(record.get("sku_values") or [])

    if "modeling_type" in record:
        context["modeling_type"] = str(record.get("modeling_type") or "")
    if "goals" in record:
        context["goals"] = list(record.get("goals") or [])
    if "selected_descriptive_models" in record:
        context["selected_descriptive_models"] = list(record.get("selected_descriptive_models") or [])
    if "agentic_enabled" in record:
        context["agentic_enabled"] = bool(record.get("agentic_enabled"))
    if "user_id" in record and record.get("user_id"):
        context["user_id"] = str(record.get("user_id"))
    if "user_type" in record and record.get("user_type"):
        context["user_type"] = str(record.get("user_type"))

    return context


def _attach_dashboard_selection_meta(
    payload: dict[str, Any],
    context: dict[str, Any],
    frontend_selected_hint: list[str],
) -> dict[str, Any]:
    effective_selected_models = normalize_selected_descriptive_models(context, default_to_all=True)
    payload_meta = dict(payload.get("meta") or {})
    effective_from_payload = payload_meta.get("effective_selected_descriptive_models")
    if isinstance(effective_from_payload, list) and effective_from_payload:
        effective_selected_models = [str(item) for item in effective_from_payload if str(item).strip()]
    payload_meta["effective_selected_descriptive_models"] = effective_selected_models
    payload_meta["model_execution_status"] = payload_meta.get("model_execution_status") or build_execution_status(effective_selected_models)
    selection_mismatch = has_selection_mismatch(frontend_selected_hint, effective_selected_models)
    if selection_mismatch:
        payload_meta["selection_mismatch"] = True
        payload_meta["frontend_selected_descriptive_models"] = frontend_selected_hint
        payload_meta["selection_warning"] = (
            "Frontend selected descriptive models do not match the persisted run selection. "
            "Backend execution uses persisted run selection."
        )
    payload["meta"] = payload_meta
    logger.info(
        "Dashboard selection meta: runId=%s frontend=%s effective=%s status=%s mismatch=%s",
        context.get("runId"),
        frontend_selected_hint,
        payload_meta.get("effective_selected_descriptive_models"),
        payload_meta.get("model_execution_status"),
        selection_mismatch,
    )
    return payload


def _normalize_machine_id(machine: dict, fallback_name: str) -> str:
    machine_id = machine.get("id")
    if machine_id is None or machine_id == "":
        return fallback_name
    return str(machine_id)


def _build_plant_hierarchy_response(
    payload: dict,
    requested_sku: Optional[str],
    storage_backend: str,
    requested_tenant: str,
    requested_vcpps: str,
    strict_sku_matching: bool,
    warning: Optional[str] = None,
) -> PlantHierarchyResponse:
    tenant = str(payload.get("companyId", ""))
    vcpps = str(payload.get("vcppsId", ""))
    process_areas_by_sku = (payload.get("data") or {}).get("processAreas") or {}
    available_skus = list(process_areas_by_sku.keys())

    if not tenant or not vcpps:
        raise HTTPException(status_code=500, detail="vCPPS document missing companyId/vcppsId")
    if not available_skus:
        raise HTTPException(status_code=500, detail="vCPPS document missing data.processAreas")

    selected_sku, sku_warning = _resolve_sku(
        process_areas_by_sku,
        requested_sku=requested_sku,
        active_sku=payload.get("activeSku"),
        strict=strict_sku_matching,
    )
    warning = _merge_warning(warning, sku_warning)

    paused_machines = set(payload.get("pausedMachines") or [])
    areas_for_sku = process_areas_by_sku.get(selected_sku) or []
    process_areas: List[PlantHierarchyProcessArea] = []

    for area in areas_for_sku:
        area_id = str(area.get("id", ""))
        area_name = str(area.get("name", area_id))
        machines: List[PlantHierarchyMachine] = []

        for machine in area.get("machineries") or []:
            machine_name = str(machine.get("name", "Unnamed Machine"))
            paused_key = f"{area_name}.{machine_name}"
            machines.append(
                PlantHierarchyMachine(
                    id=_normalize_machine_id(machine, machine_name),
                    name=machine_name,
                    sensor_count=len(machine.get("sensors") or []),
                    actuator_count=len(machine.get("actuators") or []),
                    is_paused=paused_key in paused_machines,
                )
            )

        process_areas.append(
            PlantHierarchyProcessArea(
                id=area_id or area_name,
                name=area_name,
                machines=machines,
            )
        )

    return PlantHierarchyResponse(
        tenant=tenant,
        vcpps=vcpps,
        sku=selected_sku,
        source="live" if storage_backend == "mongodb" else "fallback",
        storage_backend=storage_backend,
        requested_tenant=requested_tenant,
        requested_vcpps=requested_vcpps,
        resolved_tenant=tenant,
        resolved_vcpps=vcpps,
        requested_sku=requested_sku,
        resolved_sku=selected_sku,
        warning=warning,
        process_areas=process_areas,
    )


def _merge_warning(base_warning: Optional[str], next_warning: Optional[str]) -> Optional[str]:
    if not base_warning:
        return next_warning
    if not next_warning:
        return base_warning
    return f"{base_warning} {next_warning}"


def _normalize_sku_token(value: Optional[str]) -> str:
    if not value:
        return ""
    lowered = value.strip().lower()
    alnum = re.sub(r"[^a-z0-9]", "", lowered)
    alnum = re.sub(r"^sku0+", "sku", alnum)
    return alnum


def _platform_proxy_response(result: dict[str, Any]) -> JSONResponse:
    status_code = int(result.get("status_code") or 500)
    body = result.get("body")
    if body is None:
        body = {}
    if not isinstance(body, (dict, list, str, int, float, bool)):
        body = {"detail": str(body)}
    return JSONResponse(status_code=status_code, content=body)


def _resolve_sku(
    process_areas_by_sku: dict,
    requested_sku: Optional[str],
    active_sku: Optional[str],
    strict: bool,
) -> Tuple[str, Optional[str]]:
    available_skus = list(process_areas_by_sku.keys())
    if not available_skus:
        raise HTTPException(status_code=500, detail="vCPPS document missing SKU process areas")

    if strict:
        selected = requested_sku or active_sku or available_skus[0]
        if selected not in process_areas_by_sku:
            raise HTTPException(status_code=404, detail=f"SKU '{selected}' not found for requested tenant/vcpps")
        return selected, None

    if requested_sku and requested_sku in process_areas_by_sku:
        return requested_sku, None

    if requested_sku:
        requested_norm = _normalize_sku_token(requested_sku)
        if requested_norm:
            for sku_key in available_skus:
                if _normalize_sku_token(sku_key) == requested_norm:
                    return sku_key, f"Demo SKU '{requested_sku}' mapped to '{sku_key}' for fallback data."

            for sku_key in available_skus:
                if sku_key.strip().lower() == requested_sku.strip().lower():
                    return sku_key, f"Demo SKU '{requested_sku}' matched to '{sku_key}' using case-insensitive comparison."

    if active_sku and active_sku in process_areas_by_sku:
        if requested_sku and requested_sku != active_sku:
            return active_sku, f"Demo fallback used active SKU '{active_sku}' because requested SKU '{requested_sku}' was not found."
        return active_sku, None

    fallback_sku = available_skus[0]
    if requested_sku and requested_sku != fallback_sku:
        return fallback_sku, f"Demo fallback used first available SKU '{fallback_sku}' because requested SKU '{requested_sku}' was not found."
    return fallback_sku, None


def _read_vcpps_payload_from_mongo(tenant: str, vcpps: str) -> Tuple[Optional[dict], bool]:
    mongo_uri = os.getenv("MONGODB_URI") or os.getenv("MONGO_URI")
    if not mongo_uri:
        return None, False

    mongo_db = os.getenv("MONGODB_DB") or os.getenv("MONGO_DB") or "taaib"
    mongo_collection_name = os.getenv("VCPPS_COLLECTION") or os.getenv("MONGODB_VCPPS_COLLECTION") or "vcpps"

    pymongo = importlib.import_module("pymongo")
    client = pymongo.MongoClient(mongo_uri, serverSelectionTimeoutMS=1200)
    try:
        client.admin.command("ping")
        collection = client[mongo_db][mongo_collection_name]
        doc = collection.find_one(
            {
                "payload.companyId": tenant,
                "payload.vcppsId": vcpps,
            },
            {"_id": 0, "payload": 1},
        )
        if not doc:
            return None, True
        payload = doc.get("payload")
        if isinstance(payload, dict):
            return payload, True
        return None, True
    finally:
        client.close()


def _extract_fallback_payloads(fallback_doc: object) -> List[dict]:
    if isinstance(fallback_doc, dict):
        payload = fallback_doc.get("payload")
        if isinstance(payload, dict):
            return [payload]
        return []

    if isinstance(fallback_doc, list):
        payloads: List[dict] = []
        for item in fallback_doc:
            if isinstance(item, dict):
                payload = item.get("payload")
                if isinstance(payload, dict):
                    payloads.append(payload)
        return payloads

    return []


def _matches_alias(value: str, aliases: object) -> bool:
    if not value:
        return False
    if isinstance(aliases, str):
        return aliases.strip().lower() == value.strip().lower()
    if isinstance(aliases, list):
        return any(isinstance(v, str) and v.strip().lower() == value.strip().lower() for v in aliases)
    return False


def _resolve_fallback_payload(
    tenant: str,
    vcpps: str,
    allow_implicit_single_payload: bool = True,
) -> Tuple[dict, Optional[str]]:
    fallback_doc = load_vcpps_sample()
    payloads = _extract_fallback_payloads(fallback_doc)
    if not payloads:
        raise HTTPException(status_code=500, detail="Fallback file missing payload document(s)")

    for payload in payloads:
        if str(payload.get("companyId", "")) == tenant and str(payload.get("vcppsId", "")) == vcpps:
            return payload, None

    for payload in payloads:
        alias_map = payload.get("aliases") if isinstance(payload.get("aliases"), dict) else {}
        if _matches_alias(tenant, alias_map.get("tenant")) and _matches_alias(vcpps, alias_map.get("vcpps")):
            return payload, "Demo fallback document matched via configured aliases instead of raw tenant/vcpps IDs."

    if len(payloads) == 1 and allow_implicit_single_payload:
        return payloads[0], "Demo fallback document used because exact tenant/vcpps match was not found."

    raise HTTPException(status_code=404, detail="No vCPPS document found for requested tenant/vcpps")

app = FastAPI(
    title="TAAIB-vCPPS Intelligence Layer Demo API",
    description="Intelligence Layer backend serving live Influx/Mongo-backed outputs with deterministic fallback paths.",
    version="0.1.0",
)


@app.on_event("startup")
def load_environment() -> None:
    """Load backend/.env at startup using an explicit path."""
    _load_backend_env()

# ─── CORS — allow local Vite dev server ──────────────────────────────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_allow_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(telemetry_evidence_router(
    store=context_store, session_provider=build_session_payload, listing_provider=build_vcpps_list,
))


# ─── Health ───────────────────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {"status": "ok", "release_version": os.getenv("TAAIB_RELEASE_VERSION", "unreleased")}


@app.get("/ready")
def ready():
    missing: list[str] = []
    if not _first_nonempty(os.getenv("MONGO_URI"), os.getenv("MONGODB_URI")):
        missing.append("MONGO_URI|MONGODB_URI")
    timescale_ok = bool(str(os.getenv("TIMESCALE_HOST") or "").strip() and os.getenv("TIMESCALE_PASSWORD"))
    influx_ok = all([
        bool(os.getenv("INFLUX_HOST")),
        bool(os.getenv("INFLUX_DATABASE")),
        bool(os.getenv("INFLUX_TOKEN")),
    ])
    if not timescale_ok and not influx_ok:
        missing.append("TIMESCALE_HOST+TIMESCALE_PASSWORD|INFLUX_HOST+INFLUX_DATABASE+INFLUX_TOKEN")
    spark_enabled = str(os.getenv("SPARK_MATERIALIZE_ON_RUN", "1")).strip().lower() in {"1", "true", "yes", "on"}
    spark_required = str(os.getenv("RUN_COMPUTE_SPARK_REQUIRED", "1")).strip().lower() in {"1", "true", "yes", "on"}
    spark_missing_dependencies: list[str] = []
    if spark_enabled and spark_required:
        try:
            if importlib.util.find_spec("pyspark") is None:
                spark_missing_dependencies.append("pyspark")
        except Exception:
            spark_missing_dependencies.append("pyspark")
        if shutil.which("java") is None:
            spark_missing_dependencies.append("java_runtime")

    peer_urls = _peer_ready_urls()
    peer_timeout = _peer_ready_timeout_seconds()
    peer_results = [_check_peer_ready(url, peer_timeout) for url in peer_urls]
    peer_failures = [row for row in peer_results if row.get("status") != "ok"]

    payload: dict[str, Any] = {
        "status": "ready",
        "mode": "strict" if READINESS_REQUIRE_LIVE_CONFIG else "degraded_allowed",
        "trust_gateway_identity_headers": TRUST_GATEWAY_IDENTITY_HEADERS,
        "missing_live_config": missing,
        "telemetry_backend": "timescale" if timescale_ok else ("influx" if influx_ok else "none"),
        "peer_ready_requirements_enabled": WS_A_READY_REQUIRE_PEERS,
        "peer_ready_checks": peer_results,
        "spark_required": spark_required,
        "spark_enabled": spark_enabled,
        "spark_missing_dependencies": spark_missing_dependencies,
    }
    if spark_enabled and spark_required and spark_missing_dependencies:
        payload["status"] = "not_ready"
        return JSONResponse(status_code=503, content=payload)
    if READINESS_REQUIRE_LIVE_CONFIG and missing:
        payload["status"] = "not_ready"
        return JSONResponse(status_code=503, content=payload)
    if WS_A_READY_REQUIRE_PEERS and peer_failures:
        payload["status"] = "not_ready"
        return JSONResponse(status_code=503, content=payload)
    return payload


@app.get("/api/telemetry-access")
def get_telemetry_access():
    """Running-process inventory for Gate A-G01. No secrets and no telemetry rows."""
    from .telemetry_adapter import is_influx_configured, is_timescale_configured, telemetry_backend
    from .telemetry_source import build_telemetry_access_inventory

    return build_telemetry_access_inventory(
        backend=telemetry_backend(),
        timescale_configured=is_timescale_configured(),
        influx_configured=is_influx_configured(),
    )


@app.get("/api/session")
def get_session(
    authorization: Optional[str] = Header(default=None),
    x_forwarded_user: Optional[str] = Header(default=None),
    x_forwarded_email: Optional[str] = Header(default=None),
    x_forwarded_preferred_username: Optional[str] = Header(default=None),
    x_taaib_tenant_id: Optional[str] = Header(default=None),
    x_taaib_user_id: Optional[str] = Header(default=None),
):
    """Returns user/company/session details for deployed frontend header/UI use."""
    return build_session_payload(
        authorization=authorization,
        x_forwarded_user=x_forwarded_user,
        x_forwarded_email=x_forwarded_email,
        x_forwarded_preferred_username=x_forwarded_preferred_username,
        x_taaib_tenant_id=x_taaib_tenant_id,
        x_taaib_user_id=x_taaib_user_id,
    )

# ─── KPIs ─────────────────────────────────────────────────────────────────────

@app.get("/api/kpis", response_model=List[KPIStat])
def get_kpis(
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    streamId: Optional[str] = Query(default=None),
    horizon: Optional[str] = Query(default=None),
    sku: Optional[str] = Query(default=None),
    runId: Optional[str] = Query(default=None),
    workflowProcessAreaIds: Optional[str] = Query(default=None),
    workflowMachineIds: Optional[str] = Query(default=None),
    workflowMachineScopeKeys: Optional[str] = Query(default=None),
    workflowFocusedMachineId: Optional[str] = Query(default=None),
    workflowFocusedMachineScopeKey: Optional[str] = Query(default=None),
):
    """Returns KPI cards from real run-scoped outputs when available."""
    context = _build_request_context(
        tenant_id=tenantId,
        vcpps_id=vcppsId,
        stream_id=streamId,
        horizon=horizon,
        sku=sku,
        run_id=runId,
        workflow_process_area_ids=workflowProcessAreaIds,
        workflow_machine_ids=workflowMachineIds,
        workflow_machine_scope_keys=workflowMachineScopeKeys,
        workflow_focused_machine_id=workflowFocusedMachineId,
        workflow_focused_machine_scope_key=workflowFocusedMachineScopeKey,
    )
    return build_kpis(context)


# ─── Zone Status ──────────────────────────────────────────────────────────────

@app.get("/api/zone-status", response_model=List[ZoneCard])
def get_zone_status(
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    streamId: Optional[str] = Query(default=None),
    horizon: Optional[str] = Query(default=None),
    sku: Optional[str] = Query(default=None),
    runId: Optional[str] = Query(default=None),
    workflowProcessAreaIds: Optional[str] = Query(default=None),
    workflowMachineIds: Optional[str] = Query(default=None),
    workflowMachineScopeKeys: Optional[str] = Query(default=None),
    workflowFocusedMachineId: Optional[str] = Query(default=None),
    workflowFocusedMachineScopeKey: Optional[str] = Query(default=None),
):
    """Returns zone cards using live Influx telemetry first (heuristic stage), with deterministic fallback."""
    context = _build_request_context(
        tenant_id=tenantId,
        vcpps_id=vcppsId,
        stream_id=streamId,
        horizon=horizon,
        sku=sku,
        run_id=runId,
        workflow_process_area_ids=workflowProcessAreaIds,
        workflow_machine_ids=workflowMachineIds,
        workflow_machine_scope_keys=workflowMachineScopeKeys,
        workflow_focused_machine_id=workflowFocusedMachineId,
        workflow_focused_machine_scope_key=workflowFocusedMachineScopeKey,
    )
    logger.warning("Zone status request context received: %s", context)
    logger.warning("Zone status request selected vcppsId: %s", context.get("vcppsId"))
    return build_zone_status(context)


# ─── Insight ──────────────────────────────────────────────────────────────────

@app.get("/api/insight", response_model=InsightResponse)
def get_insight(
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    streamId: Optional[str] = Query(default=None),
    horizon: Optional[str] = Query(default=None),
    sku: Optional[str] = Query(default=None),
    runId: Optional[str] = Query(default=None),
    workflowProcessAreaIds: Optional[str] = Query(default=None),
    workflowMachineIds: Optional[str] = Query(default=None),
    workflowMachineScopeKeys: Optional[str] = Query(default=None),
    workflowFocusedMachineId: Optional[str] = Query(default=None),
    workflowFocusedMachineScopeKey: Optional[str] = Query(default=None),
):
    """Returns anomaly insight from real run-scoped outputs when available."""
    context = _build_request_context(
        tenant_id=tenantId,
        vcpps_id=vcppsId,
        stream_id=streamId,
        horizon=horizon,
        sku=sku,
        run_id=runId,
        workflow_process_area_ids=workflowProcessAreaIds,
        workflow_machine_ids=workflowMachineIds,
        workflow_machine_scope_keys=workflowMachineScopeKeys,
        workflow_focused_machine_id=workflowFocusedMachineId,
        workflow_focused_machine_scope_key=workflowFocusedMachineScopeKey,
    )
    return build_insight(context)


# ─── Forecast ─────────────────────────────────────────────────────────────────

@app.get("/api/forecast", response_model=ForecastResponse)
def get_forecast(
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    streamId: Optional[str] = Query(default=None),
    horizon: Optional[str] = Query(default=None),
    sku: Optional[str] = Query(default=None),
    runId: Optional[str] = Query(default=None),
    workflowProcessAreaIds: Optional[str] = Query(default=None),
    workflowMachineIds: Optional[str] = Query(default=None),
    workflowMachineScopeKeys: Optional[str] = Query(default=None),
    workflowFocusedMachineId: Optional[str] = Query(default=None),
    workflowFocusedMachineScopeKey: Optional[str] = Query(default=None),
):
    """Returns forecast summary and points from real run-scoped outputs when available."""
    context = _build_request_context(
        tenant_id=tenantId,
        vcpps_id=vcppsId,
        stream_id=streamId,
        horizon=horizon,
        sku=sku,
        run_id=runId,
        workflow_process_area_ids=workflowProcessAreaIds,
        workflow_machine_ids=workflowMachineIds,
        workflow_machine_scope_keys=workflowMachineScopeKeys,
        workflow_focused_machine_id=workflowFocusedMachineId,
        workflow_focused_machine_scope_key=workflowFocusedMachineScopeKey,
    )
    return build_forecast(context)


# ─── Dashboard (combined) ─────────────────────────────────────────────────────

def _run_stage_sentence(stage: str) -> str:
    normalized = str(stage or "").strip().lower()
    if normalized == "reading":
        return "Reading the selected window."
    if normalized == "scoring":
        return "Scoring the selected window."
    return "Queued. This run has not started reading yet."


def _dashboard_while_compute_runs(
    context: dict[str, Any],
    frontend_selected_hint: list[str],
    status: str,
    stage: str = "queued",
    partial: dict[str, Any] | None = None,
) -> DashboardResponse:
    """Return the dashboard shell while compute is off the request thread."""
    dashboard = build_dashboard(context)
    dashboard_payload = _attach_dashboard_selection_meta(dashboard.model_dump(), context, frontend_selected_hint)
    ready = partial if isinstance(partial, dict) else {}
    if ready.get("kpis"):
        dashboard_payload["kpis"] = ready["kpis"]
    if ready.get("zoneStatus"):
        dashboard_payload["zoneStatus"] = ready["zoneStatus"]
    ready_forecast = ready.get("forecast") if isinstance(ready.get("forecast"), dict) else None
    if ready_forecast and ready_forecast.get("points"):
        dashboard_payload["forecast"] = ready_forecast
    meta = dict(dashboard_payload.get("meta") or {})
    meta["run_compute_status"] = status
    meta["run_compute_stage"] = stage if stage in {"queued", "reading", "scoring"} else "queued"
    meta["run_compute_in_progress"] = status in {"queued", "running"}
    meta["run_compute_partial"] = bool(
        ready.get("kpis") or ready.get("zoneStatus") or (ready_forecast and ready_forecast.get("points"))
    )
    if meta["run_compute_in_progress"]:
        meta["run_compute_fallback"] = False
        if not dashboard_payload.get("kpis"):
            message = _run_stage_sentence(str(meta["run_compute_stage"]))
            meta["kpi_unavailable_reason"] = message
            meta["insight_unavailable_reason"] = message
            meta["forecast_unavailable_reason"] = message
            meta["maintenance_unavailable_reason"] = message
            meta["data_reason"] = message
    dashboard_payload["meta"] = meta
    dashboard_payload = enrich_dashboard_payload_for_rca(dashboard_payload, context)
    return DashboardResponse(**dashboard_payload)


@app.get("/api/dashboard", response_model=DashboardResponse)
def get_dashboard(
    http_request: HttpRequest,
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    streamId: Optional[str] = Query(default=None),
    horizon: Optional[str] = Query(default=None),
    sku: Optional[str] = Query(default=None),
    skuMode: Optional[str] = Query(default=None),
    skuValues: Optional[str] = Query(default=None),
    runId: Optional[str] = Query(default=None),
    workflowProcessAreaIds: Optional[str] = Query(default=None),
    workflowMachineIds: Optional[str] = Query(default=None),
    workflowMachineScopeKeys: Optional[str] = Query(default=None),
    workflowFocusedMachineId: Optional[str] = Query(default=None),
    workflowFocusedMachineScopeKey: Optional[str] = Query(default=None),
    selectedDescriptiveModels: Optional[str] = Query(default=None),
    refresh: bool = Query(default=False),
    evidenceOnly: bool = Query(default=False),
    x_taaib_tenant_id: Optional[str] = Header(default=None),
    x_taaib_user_id: Optional[str] = Header(default=None),
):
    """Combined endpoint — returns kpis, zoneStatus, insight, and forecast. Uses modeling context (streamId, etc.) to vary data when provided."""
    _ = (x_taaib_tenant_id, x_taaib_user_id)
    run_scope = None
    if runId:
        tenant, user = resolve_run_identity(build_session_payload, http_request.headers)
        run_scope = authorize_run_read(
            context_store,
            build_vcpps_list,
            runId,
            tenant,
            user,
            tenantId,
            vcppsId,
        )
    if evidenceOnly:
        if not runId or refresh or run_scope is None:
            raise HTTPException(status_code=422, detail="Saved evidence requires runId and refresh=false")
        from .run_output_store import RunOutputStore

        saved, status = RunOutputStore().get(runId)
        if not saved:
            raise HTTPException(
                status_code=404 if status == "missing" else 503,
                detail="Saved dashboard unavailable",
            )
        if saved.get("tenant") != run_scope["tenant"] or saved.get("vcpps") != run_scope["vcpps"]:
            raise HTTPException(status_code=403, detail="Saved dashboard scope unauthorized")
        payload = dict(saved["payload"])
        payload["meta"] = {
            **payload.get("meta", {}),
            "evidence_saved_at": saved.get("created_at"),
            "run_id": runId,
        }
        return DashboardResponse(**payload)
    frontend_selected_hint = parse_selected_models_hint_csv(selectedDescriptiveModels)
    context = _build_request_context(
        tenant_id=tenantId,
        vcpps_id=vcppsId,
        stream_id=streamId,
        horizon=horizon,
        sku=sku,
        sku_mode=skuMode,
        sku_values=skuValues,
        run_id=runId,
        workflow_process_area_ids=workflowProcessAreaIds,
        workflow_machine_ids=workflowMachineIds,
        workflow_machine_scope_keys=workflowMachineScopeKeys,
        workflow_focused_machine_id=workflowFocusedMachineId,
        workflow_focused_machine_scope_key=workflowFocusedMachineScopeKey,
    )
    if frontend_selected_hint:
        context["selectedDescriptiveModels"] = frontend_selected_hint
    context = _enrich_context_from_run_session(context, runId)
    if refresh:
        context["refresh"] = "true"
    logger.warning("Dashboard request context received: %s", context)
    logger.warning("Dashboard request selected vcppsId: %s", context.get("vcppsId"))
    try:
        if runId:
            _store_machine_scope(runId, context)
            job = peek_run_compute(runId)
            if job and job.get("status") in {"queued", "running"}:
                return _dashboard_while_compute_runs(
                    context,
                    frontend_selected_hint,
                    str(job.get("status") or "running"),
                    str(job.get("stage") or "queued"),
                    job.get("partial_payload") if isinstance(job.get("partial_payload"), dict) else None,
                )
            if refresh:
                started = start_run_compute(runId, force_refresh=True)
                return _dashboard_while_compute_runs(
                    context,
                    frontend_selected_hint,
                    str(started.get("status") or "queued"),
                    str(started.get("stage") or "queued"),
                )
            payload, status = compute_and_persist_run_dashboard(runId, force_refresh=False, blocking=False)
            if not payload and not (job and job.get("status") == "failed"):
                started = start_run_compute(runId, force_refresh=True)
                return _dashboard_while_compute_runs(
                    context,
                    frontend_selected_hint,
                    str(started.get("status") or "queued"),
                    str(started.get("stage") or "queued"),
                )
            if payload:
                logger.warning("Dashboard served from run compute path: runId=%s status=%s", runId, status)
                payload = _attach_dashboard_selection_meta(dict(payload), context, frontend_selected_hint)
                payload = apply_context_filters_to_dashboard_payload(payload, context)
                payload = enrich_dashboard_payload_for_rca(payload, context)
                return DashboardResponse(**payload)
            if job and job.get("status") == "failed":
                context["run_compute_status"] = str(job.get("detail") or "run_compute_failed")
            else:
                context["run_compute_status"] = status
            logger.warning(
                "Dashboard run compute unavailable; using fallback build path: runId=%s status=%s",
                runId,
                context.get("run_compute_status"),
            )
        dashboard = build_dashboard(context)
        dashboard_payload = _attach_dashboard_selection_meta(dashboard.model_dump(), context, frontend_selected_hint)
        if runId and context.get("run_compute_status"):
            dashboard_payload.setdefault("meta", {})
            dashboard_payload["meta"]["run_compute_status"] = str(context.get("run_compute_status"))
            if dashboard_payload["meta"].get("served_from_previous_successful_run"):
                dashboard_payload["meta"]["run_compute_fallback"] = False
            else:
                dashboard_payload["meta"]["run_compute_fallback"] = True
            if job and job.get("status") == "failed":
                dashboard_payload["meta"]["run_compute_terminal"] = True
        dashboard_payload = enrich_dashboard_payload_for_rca(dashboard_payload, context)
        first_source = dashboard.zoneStatus[0].source if dashboard.zoneStatus else "none"
        logger.warning("Dashboard zoneStatus source resolved: %s (zones=%s)", first_source, len(dashboard.zoneStatus))
        return DashboardResponse(**dashboard_payload)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Dashboard build failed: {e!s}")


@app.get("/api/run-pipeline")
def get_run_pipeline(
    http_request: HttpRequest,
    runId: str = Query(...),
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    x_taaib_tenant_id: Optional[str] = Header(default=None),
    x_taaib_user_id: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    """Returns persisted Bronze/Silver/Gold summaries for a run when available."""
    _ = (x_taaib_tenant_id, x_taaib_user_id)
    tenant, user = resolve_run_identity(build_session_payload, http_request.headers)
    context = authorize_run_read(
        context_store,
        build_vcpps_list,
        runId,
        tenant,
        user,
        tenantId,
        vcppsId,
    )
    doc, status = pipeline_store.get(runId)
    if not doc:
        code = 404 if status == "missing" else 503
        raise HTTPException(status_code=code, detail="Run pipeline materialization unavailable")
    if doc.get("tenant") != context["tenant"] or doc.get("vcpps") != context["vcpps"]:
        raise HTTPException(status_code=403, detail="Run pipeline scope unauthorized")
    return doc


@app.get("/internal/workbench/runs/{run_id}/context")
def get_workbench_run_context(
    run_id: str,
    http_request: HttpRequest,
    x_taaib_tenant_id: Optional[str] = Header(default=None),
    x_taaib_user_id: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    """Internal read-only saved-run scope contract for Five-Source Workbench Source D."""
    _ = (x_taaib_tenant_id, x_taaib_user_id)
    tenant, user = resolve_run_identity(build_session_payload, http_request.headers)
    return authorize_run_read(context_store, build_vcpps_list, run_id, tenant, user)


@app.post("/internal/workbench/documents/ai-approval")
def post_workbench_document_approval(http_request: HttpRequest, body: Any = Body(default=None)) -> dict[str, Any]:
    """Internal: write a Tenant Admin's AI approval of one vCPPS document to the platform.

    Not routed by the gateway. The acting user, tenant and role come from the session ws-a
    resolves from the forwarded identity headers, never from the request body. Plain def:
    the session and platform calls block, so FastAPI runs this in its thread pool.
    """
    return write_approval(build_session_payload, build_vcpps_list, http_request.headers, body)


# ─── Predictive Maintenance (PdM model output) ───────────────────────────────

@app.get("/api/maintenance", response_model=MaintenanceResponse)
def get_maintenance(
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    streamId: Optional[str] = Query(default=None),
    horizon: Optional[str] = Query(default=None),
    sku: Optional[str] = Query(default=None),
    runId: Optional[str] = Query(default=None),
    workflowProcessAreaIds: Optional[str] = Query(default=None),
    workflowMachineIds: Optional[str] = Query(default=None),
    workflowMachineScopeKeys: Optional[str] = Query(default=None),
    workflowFocusedMachineId: Optional[str] = Query(default=None),
    workflowFocusedMachineScopeKey: Optional[str] = Query(default=None),
):
    """Returns predictive maintenance outputs from real run-scoped results when available."""
    context = _build_request_context(
        tenant_id=tenantId,
        vcpps_id=vcppsId,
        stream_id=streamId,
        horizon=horizon,
        sku=sku,
        run_id=runId,
        workflow_process_area_ids=workflowProcessAreaIds,
        workflow_machine_ids=workflowMachineIds,
        workflow_machine_scope_keys=workflowMachineScopeKeys,
        workflow_focused_machine_id=workflowFocusedMachineId,
        workflow_focused_machine_scope_key=workflowFocusedMachineScopeKey,
    )
    try:
        items = build_maintenance(context)
        source = "run_output_live" if items else "unavailable"
        return MaintenanceResponse(items=items, source=source)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Maintenance load failed: {e!s}")


# ─── Optimization (model outputs: baseline vs optimized) ──────────────────────

@app.get("/api/optimization/comparison", response_model=OptimizationComparisonResponse)
def get_optimization_comparison(
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    streamId: Optional[str] = Query(default=None),
    horizon: Optional[str] = Query(default=None),
    sku: Optional[str] = Query(default=None),
    runId: Optional[str] = Query(default=None),
    selectedActionIds: Optional[str] = Query(default=None),
    workflowProcessAreaIds: Optional[str] = Query(default=None),
    workflowMachineIds: Optional[str] = Query(default=None),
    workflowMachineScopeKeys: Optional[str] = Query(default=None),
    workflowFocusedMachineId: Optional[str] = Query(default=None),
    workflowFocusedMachineScopeKey: Optional[str] = Query(default=None),
):
    """Returns optimization comparison when a real runtime path exists; otherwise explicit unavailable state."""
    context = _build_request_context(
        tenant_id=tenantId,
        vcpps_id=vcppsId,
        stream_id=streamId,
        horizon=horizon,
        sku=sku,
        run_id=runId,
        selected_action_ids=selectedActionIds,
        workflow_process_area_ids=workflowProcessAreaIds,
        workflow_machine_ids=workflowMachineIds,
        workflow_machine_scope_keys=workflowMachineScopeKeys,
        workflow_focused_machine_id=workflowFocusedMachineId,
        workflow_focused_machine_scope_key=workflowFocusedMachineScopeKey,
    )
    try:
        response = build_optimization_comparison(context)
        if str(getattr(response, "source", "")).strip().lower().startswith("unavailable") and runId:
            active_job = peek_run_compute(runId)
            if active_job and active_job.get("status") in {"queued", "running"}:
                return response
            payload, compute_status = compute_and_persist_run_dashboard(
                runId,
                force_refresh=False,
                blocking=False,
            )
            if payload:
                logger.info(
                    "Optimization comparison recovered via on-demand run compute: runId=%s status=%s",
                    runId,
                    compute_status,
                )
                return build_optimization_comparison(context)
            logger.warning(
                "Optimization comparison unavailable after on-demand compute: runId=%s status=%s",
                runId,
                compute_status,
            )
        return response
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Optimization comparison failed: {e!s}")


# ─── Health Monitoring ───────────────────────────────────────────────────────

@app.get("/api/health-monitoring", response_model=HealthMonitoringResponse)
def get_health_monitoring(
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    streamId: Optional[str] = Query(default=None),
    horizon: Optional[str] = Query(default=None),
    sku: Optional[str] = Query(default=None),
    runId: Optional[str] = Query(default=None),
    workflowProcessAreaIds: Optional[str] = Query(default=None),
    workflowMachineIds: Optional[str] = Query(default=None),
    workflowMachineScopeKeys: Optional[str] = Query(default=None),
    workflowFocusedMachineId: Optional[str] = Query(default=None),
    workflowFocusedMachineScopeKey: Optional[str] = Query(default=None),
):
    """Returns health scores from real run-scoped maintenance outputs when available."""
    context = _build_request_context(
        tenant_id=tenantId,
        vcpps_id=vcppsId,
        stream_id=streamId,
        horizon=horizon,
        sku=sku,
        run_id=runId,
        workflow_process_area_ids=workflowProcessAreaIds,
        workflow_machine_ids=workflowMachineIds,
        workflow_machine_scope_keys=workflowMachineScopeKeys,
        workflow_focused_machine_id=workflowFocusedMachineId,
        workflow_focused_machine_scope_key=workflowFocusedMachineScopeKey,
    )
    try:
        return build_health_monitoring_for_context(context)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Health monitoring failed: {e!s}")


# ─── Behavior Profiles ───────────────────────────────────────────────────────

@app.get("/api/behavior-profiles", response_model=BehaviorProfileResponse)
def get_behavior_profiles(
    asset_id: Optional[str] = Query(default=None),
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    streamId: Optional[str] = Query(default=None),
    horizon: Optional[str] = Query(default=None),
    sku: Optional[str] = Query(default=None),
    runId: Optional[str] = Query(default=None),
    workflowProcessAreaIds: Optional[str] = Query(default=None),
    workflowMachineIds: Optional[str] = Query(default=None),
    workflowMachineScopeKeys: Optional[str] = Query(default=None),
    workflowFocusedMachineId: Optional[str] = Query(default=None),
    workflowFocusedMachineScopeKey: Optional[str] = Query(default=None),
):
    """Returns per-asset learned behavioral profiles (regime distribution, thresholds, drift)."""
    context = _build_request_context(
        tenant_id=tenantId,
        vcpps_id=vcppsId,
        stream_id=streamId,
        horizon=horizon,
        sku=sku,
        run_id=runId,
        workflow_process_area_ids=workflowProcessAreaIds,
        workflow_machine_ids=workflowMachineIds,
        workflow_machine_scope_keys=workflowMachineScopeKeys,
        workflow_focused_machine_id=workflowFocusedMachineId,
        workflow_focused_machine_scope_key=workflowFocusedMachineScopeKey,
    )
    try:
        return build_behavior_profiles(asset_id, context)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Behavior profiles failed: {e!s}")


# ─── vCPPS list proxy (platform API with fallback) ───────────────────────────

@app.get("/api/vcpps-list", response_model=VCPPSListResponse)
def get_vcpps_list(
    tenant_id: Optional[str] = Query(default=None),
    tenantId: Optional[str] = Query(default=None),
    inheritedTenant: Optional[str] = Query(default=None),
    x_taaib_tenant_id: Optional[str] = Header(default=None),
):
    """Returns live vCPPS list when platform API is reachable, otherwise deterministic fallback."""
    resolved_tenant = _resolve_tenant_from_request(
        tenant_id=tenant_id,
        tenantId=tenantId,
        inheritedTenant=inheritedTenant,
        x_taaib_tenant_id=x_taaib_tenant_id,
    )
    return build_vcpps_list(resolved_tenant)


@app.get("/api/companies", response_model=TenantsResponse)
def get_companies():
    """Returns company/tenant options for inherited-session fallback and local development flows."""
    return build_tenants_list()


@app.get("/api/tenants", response_model=TenantsResponse)
def get_tenants_compat():
    """Compatibility alias for legacy clients that still call /api/tenants."""
    return get_companies()


@app.get("/api/users", response_model=TenantsResponse)
def get_tenants():
    """Backward-compatible alias for /api/companies."""
    return get_companies()


@app.get("/api/vcpps-context", response_model=VCPPSContextResponse)
def get_vcpps_context(
    vcpps_id: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    tenant_id: Optional[str] = Query(default=None),
    tenantId: Optional[str] = Query(default=None),
    inheritedTenant: Optional[str] = Query(default=None),
    x_taaib_tenant_id: Optional[str] = Header(default=None),
):
    """Returns selected vCPPS context metadata including SKU and horizon hints."""
    resolved_vcpps = _first_nonempty(vcpps_id, vcppsId)
    if not resolved_vcpps:
        raise HTTPException(status_code=400, detail="vcppsId is required")

    resolved_tenant = _resolve_tenant_from_request(
        tenant_id=tenant_id,
        tenantId=tenantId,
        inheritedTenant=inheritedTenant,
        x_taaib_tenant_id=x_taaib_tenant_id,
    )
    try:
        return build_vcpps_context(resolved_vcpps, resolved_tenant)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/vcpps-simulation-state", response_model=VCPPSSimulationStateResponse)
@app.get("/api/vcpps-simulation-status", response_model=VCPPSSimulationStateResponse)
@app.get("/api/simulation-status", response_model=VCPPSSimulationStateResponse)
def get_vcpps_simulation_state(
    vcpps_id: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    tenant_id: Optional[str] = Query(default=None),
    tenantId: Optional[str] = Query(default=None),
    inheritedTenant: Optional[str] = Query(default=None),
    x_taaib_tenant_id: Optional[str] = Header(default=None),
):
    """Returns current simulation status when available for the selected vCPPS."""
    resolved_vcpps = _first_nonempty(vcpps_id, vcppsId)
    if not resolved_vcpps:
        raise HTTPException(status_code=400, detail="vcppsId is required")

    resolved_tenant = _resolve_tenant_from_request(
        tenant_id=tenant_id,
        tenantId=tenantId,
        inheritedTenant=inheritedTenant,
        x_taaib_tenant_id=x_taaib_tenant_id,
    )
    return build_vcpps_simulation_state(resolved_vcpps, resolved_tenant)


@app.post("/api/vcpps-simulation/start", response_model=VCPPSSimulationControlResponse)
@app.post("/api/vcpps-simulation-start", response_model=VCPPSSimulationControlResponse)
@app.post("/api/simulation/start", response_model=VCPPSSimulationControlResponse)
def start_vcpps_simulation(
    payload: VCPPSSimulationControlRequest,
    x_taaib_tenant_id: Optional[str] = Header(default=None),
):
    """Starts simulation for selected vCPPS using backend-managed platform credentials."""
    _enforce_gateway_tenant(payload.tenant_id, x_taaib_tenant_id)
    return control_vcpps_simulation(payload.vcpps_id, "running")


@app.post("/api/vcpps-simulation/stop", response_model=VCPPSSimulationControlResponse)
@app.post("/api/vcpps-simulation-stop", response_model=VCPPSSimulationControlResponse)
@app.post("/api/simulation/stop", response_model=VCPPSSimulationControlResponse)
def stop_vcpps_simulation(
    payload: VCPPSSimulationControlRequest,
    x_taaib_tenant_id: Optional[str] = Header(default=None),
):
    """Stops simulation for selected vCPPS using backend-managed platform credentials."""
    _enforce_gateway_tenant(payload.tenant_id, x_taaib_tenant_id)
    return control_vcpps_simulation(payload.vcpps_id, "stopped")


# ─── vCPPS PLC/BP/AMBP passthrough endpoints ───────────────────────────────

@app.patch("/api/vcpps/{vcppsId}")
def patch_vcpps_root(vcppsId: str, payload: dict[str, Any] = Body(...)):
    """Proxy PATCH /vcpps/{vcppsId} (used for aiControl/status writes)."""
    result = proxy_platform_vcpps_request(
        vcpps_id=vcppsId,
        method="PATCH",
        payload=payload,
    )
    return _platform_proxy_response(result)


@app.get("/api/vcpps/{vcppsId}/plc-rules/catalog")
def get_vcpps_plc_rules_catalog(vcppsId: str):
    """Proxy GET /vcpps/{vcppsId}/plc-rules/catalog."""
    result = proxy_platform_vcpps_request(
        vcpps_id=vcppsId,
        method="GET",
        resource_path="plc-rules/catalog",
    )
    return _platform_proxy_response(result)


@app.get("/api/vcpps/{vcppsId}/plc-rules")
def get_vcpps_plc_rules(vcppsId: str):
    """Proxy GET /vcpps/{vcppsId}/plc-rules."""
    result = proxy_platform_vcpps_request(
        vcpps_id=vcppsId,
        method="GET",
        resource_path="plc-rules",
    )
    return _platform_proxy_response(result)


@app.patch("/api/vcpps/{vcppsId}/plc-rules/{ruleId}")
def patch_vcpps_plc_rule(vcppsId: str, ruleId: str, payload: dict[str, Any] = Body(...)):
    """Proxy PATCH /vcpps/{vcppsId}/plc-rules/{ruleId}."""
    result = proxy_platform_vcpps_request(
        vcpps_id=vcppsId,
        method="PATCH",
        resource_path=f"plc-rules/{ruleId}",
        payload=payload,
    )
    return _platform_proxy_response(result)


@app.get("/api/vcpps/{vcppsId}/bp/catalog")
def get_vcpps_bp_catalog(vcppsId: str):
    """Proxy GET /vcpps/{vcppsId}/bp/catalog."""
    result = proxy_platform_vcpps_request(
        vcpps_id=vcppsId,
        method="GET",
        resource_path="bp/catalog",
    )
    return _platform_proxy_response(result)


@app.get("/api/vcpps/{vcppsId}/bp")
def get_vcpps_bp(vcppsId: str):
    """Proxy GET /vcpps/{vcppsId}/bp."""
    result = proxy_platform_vcpps_request(
        vcpps_id=vcppsId,
        method="GET",
        resource_path="bp",
    )
    return _platform_proxy_response(result)


@app.patch("/api/vcpps/{vcppsId}/bp/{sku}/{processAreaId}/{machineId}")
def patch_vcpps_bp(
    vcppsId: str,
    sku: str,
    processAreaId: str,
    machineId: str,
    payload: dict[str, Any] = Body(...),
):
    """Proxy PATCH /vcpps/{vcppsId}/bp/{sku}/{processAreaId}/{machineId}."""
    result = proxy_platform_vcpps_request(
        vcpps_id=vcppsId,
        method="PATCH",
        resource_path=f"bp/{sku}/{processAreaId}/{machineId}",
        payload=payload,
    )
    return _platform_proxy_response(result)


@app.get("/api/vcpps/{vcppsId}/ambp/catalog")
def get_vcpps_ambp_catalog(vcppsId: str):
    """Proxy GET /vcpps/{vcppsId}/ambp/catalog."""
    result = proxy_platform_vcpps_request(
        vcpps_id=vcppsId,
        method="GET",
        resource_path="ambp/catalog",
    )
    return _platform_proxy_response(result)


@app.get("/api/vcpps/{vcppsId}/ambp")
def get_vcpps_ambp(vcppsId: str):
    """Proxy GET /vcpps/{vcppsId}/ambp."""
    result = proxy_platform_vcpps_request(
        vcpps_id=vcppsId,
        method="GET",
        resource_path="ambp",
    )
    return _platform_proxy_response(result)


@app.patch("/api/vcpps/{vcppsId}/ambp/{sku}/{processAreaId}/{machineId}")
def patch_vcpps_ambp(
    vcppsId: str,
    sku: str,
    processAreaId: str,
    machineId: str,
    payload: dict[str, Any] = Body(...),
):
    """Proxy PATCH /vcpps/{vcppsId}/ambp/{sku}/{processAreaId}/{machineId}."""
    result = proxy_platform_vcpps_request(
        vcpps_id=vcppsId,
        method="PATCH",
        resource_path=f"ambp/{sku}/{processAreaId}/{machineId}",
        payload=payload,
    )
    return _platform_proxy_response(result)


# ─── BaSyx proxy endpoints (active backend path) ─────────────────────────────

@app.get("/api/shells", response_model=BasyxShellsResponse)
def get_shells():
    """Returns normalized shell summaries from BaSyx with live/fallback source."""
    return build_basyx_shells()


@app.get("/api/zones", response_model=BasyxZonesResponse)
def get_zones():
    """Returns normalized zone summaries from BaSyx with live/fallback source."""
    return build_basyx_zones()


@app.get("/api/zone-detail", response_model=BasyxZoneDetailResponse)
def get_zone_detail(zone_id: str = Query(...)):
    """Returns normalized zone detail by zone ID, live when available, fallback otherwise."""
    zone = build_basyx_zone_detail(zone_id)
    if zone is None:
        raise HTTPException(status_code=404, detail="Zone not found")
    return zone


@app.get("/api/submodel-detail", response_model=BasyxSubmodelDetailResponse)
def get_submodel_detail(submodel_id: str = Query(...)):
    """Returns normalized submodel detail by submodel ID, live when available, fallback otherwise."""
    submodel = build_basyx_submodel_detail(submodel_id)
    if submodel is None:
        raise HTTPException(status_code=404, detail="Submodel not found")
    return submodel


# ─── Plant Hierarchy (Sprint 1) ─────────────────────────────────────────────

@app.get("/api/plant-hierarchy", response_model=PlantHierarchyResponse)
def get_plant_hierarchy(
    tenant: str = Query(...),
    vcpps: str = Query(...),
    sku: Optional[str] = Query(default=None),
):
    """Returns hierarchy with BaSyx-backed live data first, then existing Mongo/demo fallback."""
    try:
        live_hierarchy = build_live_plant_hierarchy(tenant=tenant, vcpps=vcpps, sku=sku)
        if live_hierarchy is not None:
            return live_hierarchy
    except Exception as exc:
        logger.warning("Plant hierarchy BaSyx live build failed; using legacy fallback path (%s)", exc)

    payload: Optional[dict] = None
    storage_backend = "demo_file"
    warning: Optional[str] = None
    mongo_available = False

    try:
        payload, mongo_available = _read_vcpps_payload_from_mongo(tenant, vcpps)
        if payload:
            storage_backend = "mongodb"
            return _build_plant_hierarchy_response(
                payload,
                sku,
                storage_backend,
                requested_tenant=tenant,
                requested_vcpps=vcpps,
                strict_sku_matching=True,
            )
        if mongo_available:
            raise HTTPException(status_code=404, detail="No vCPPS document found for requested tenant/vcpps")
    except Exception as exc:
        if isinstance(exc, HTTPException):
            raise
        logger.warning("Plant hierarchy Mongo read failed; using demo fallback (%s)", exc)

    payload, warning = _resolve_fallback_payload(tenant, vcpps)
    storage_backend = "demo_file"

    return _build_plant_hierarchy_response(
        payload,
        sku,
        storage_backend,
        requested_tenant=tenant,
        requested_vcpps=vcpps,
        strict_sku_matching=False,
        warning=warning,
    )


@app.get("/api/plant-hierarchy/v2", response_model=PlantHierarchyV2Response)
def get_plant_hierarchy_v2(
    tenant: str = Query(...),
    vcpps: str = Query(...),
    sku: Optional[str] = Query(default=None),
    horizon: Optional[str] = Query(default=None),
    timeRangeStartUtc: Optional[str] = Query(default=None),
    timeRangeEndUtc: Optional[str] = Query(default=None),
    runId: Optional[str] = Query(default=None),
):
    """Scope tree from the vCPPS document. Timescale is scanned only when that document has no process areas."""
    from .vcpps_sku import process_areas_by_sku_from_payload

    basyx_candidate: Optional[PlantHierarchyV2Response] = None
    payload: Optional[dict] = None
    storage_backend = "demo_file"
    warning: Optional[str] = None
    mongo_available = False

    try:
        payload, mongo_available = _read_vcpps_payload_from_mongo(tenant, vcpps)
        if payload and process_areas_by_sku_from_payload(payload):
            storage_backend = "mongodb"
            process_areas_by_sku = process_areas_by_sku_from_payload(payload)
            resolved_sku, sku_warning = _resolve_sku(
                process_areas_by_sku,
                requested_sku=sku,
                active_sku=payload.get("activeSku"),
                strict=True,
            )
            warning = _merge_warning(
                sku_warning,
                "Workflow scope is the vCPPS document. Timescale was not scanned to build this tree.",
            )
            return build_operator_plant_hierarchy_v2_from_payload(
                payload=payload,
                requested_tenant=tenant,
                requested_vcpps=vcpps,
                requested_sku=sku,
                resolved_sku=resolved_sku,
                storage_backend=storage_backend,
                horizon=horizon,
                time_window_start_utc=timeRangeStartUtc,
                time_window_end_utc=timeRangeEndUtc,
                run_id=runId,
                warning=warning,
            )
        if mongo_available and not payload:
            warning = _merge_warning(
                warning,
                "No Mongo vCPPS document matched the selected tenant/vCPPS; attempting telemetry scope.",
            )
    except Exception as exc:
        if isinstance(exc, HTTPException):
            raise
        logger.warning("Plant hierarchy v2 Mongo read failed; trying telemetry scope (%s)", exc)

    try:
        basyx_candidate = build_live_operator_plant_hierarchy_v2(
            tenant=tenant,
            vcpps=vcpps,
            sku=sku,
            horizon=horizon,
            time_window_start_utc=timeRangeStartUtc,
            time_window_end_utc=timeRangeEndUtc,
            run_id=runId,
        )
        if basyx_candidate is not None and basyx_candidate.source == "live":
            return basyx_candidate
    except Exception as exc:
        logger.warning("Plant hierarchy v2 telemetry scope failed; trying payload fallback path (%s)", exc)

    try:
        payload, warning = _resolve_fallback_payload(
            tenant,
            vcpps,
            allow_implicit_single_payload=False,
        )
        storage_backend = "demo_file"
        process_areas_by_sku = process_areas_by_sku_from_payload(payload)
        resolved_sku, sku_warning = _resolve_sku(
            process_areas_by_sku,
            requested_sku=sku,
            active_sku=payload.get("activeSku"),
            strict=False,
        )
        warning = _merge_warning(warning, sku_warning)
        return build_operator_plant_hierarchy_v2_from_payload(
            payload=payload,
            requested_tenant=tenant,
            requested_vcpps=vcpps,
            requested_sku=sku,
            resolved_sku=resolved_sku,
            storage_backend=storage_backend,
            horizon=horizon,
            time_window_start_utc=timeRangeStartUtc,
            time_window_end_utc=timeRangeEndUtc,
            run_id=runId,
            warning=warning,
        )
    except HTTPException as exc:
        if exc.status_code == 404:
            warnings: List[str] = []
            if basyx_candidate is not None:
                warnings.extend(basyx_candidate.warnings)
            warnings.append("No scoped hierarchy data was found for the selected tenant/vCPPS context.")
            return PlantHierarchyV2Response(
                source="fallback",
                storage_backend="none",
                warning="No context-matched hierarchy data available. Update Step-0 selections or verify data onboarding.",
                warnings=warnings,
                context=PlantHierarchyV2ContextSummary(
                    tenant=tenant,
                    vcpps=vcpps,
                    sku=sku or "not_provided",
                    requested_sku=sku,
                    horizon=horizon,
                    time_window_start_utc=timeRangeStartUtc,
                    time_window_end_utc=timeRangeEndUtc,
                    run_id=runId,
                ),
                selection_summary=PlantHierarchyV2SelectionSummary(
                    total_process_areas=0,
                    total_machines=0,
                    default_selected_process_areas=0,
                    default_selected_machines=0,
                ),
                process_areas=[],
            )
        raise
    except Exception as exc:
        if basyx_candidate is not None:
            fallback_warnings = list(basyx_candidate.warnings)
            fallback_warnings.append(
                "Tenant/vCPPS payload fallback unavailable; using BaSyx fallback structure."
            )
            basyx_candidate.warnings = fallback_warnings
            return basyx_candidate
        raise HTTPException(status_code=500, detail=f"Plant hierarchy v2 build failed: {exc!s}")


def _hierarchy_document(tenant: str, vcpps: str, sku: Optional[str]):
    """The same vCPPS document the full hierarchy uses, without building every machine card."""
    from .vcpps_sku import process_areas_by_sku_from_payload

    warning: Optional[str] = None
    payload, mongo_available = _read_vcpps_payload_from_mongo(tenant, vcpps)
    storage_backend = "mongodb"
    if not payload or not process_areas_by_sku_from_payload(payload):
        if mongo_available and not payload:
            warning = "No Mongo vCPPS document matched the selected tenant/vCPPS."
        payload, warning = _resolve_fallback_payload(
            tenant,
            vcpps,
            allow_implicit_single_payload=False,
        )
        storage_backend = "demo_file"
    if not isinstance(payload, dict):
        raise HTTPException(status_code=404, detail="No vCPPS document found for requested tenant/vcpps")
    areas = process_areas_by_sku_from_payload(payload)
    resolved_sku, sku_warning = _resolve_sku(
        areas,
        requested_sku=sku,
        active_sku=payload.get("activeSku"),
        strict=storage_backend == "mongodb",
    )
    return payload, resolved_sku, storage_backend, _merge_warning(warning, sku_warning)


@app.get("/api/plant-hierarchy/manifest", response_model=PlantManifestResponse)
def get_plant_hierarchy_manifest(
    tenant: str = Query(...),
    vcpps: str = Query(...),
    sku: Optional[str] = Query(default=None),
):
    """Slide 22 SCL-01. Area counts only. Machines stay on the page endpoint."""
    from .hierarchy_pages import build_plant_manifest

    try:
        payload, resolved_sku, storage_backend, warning = _hierarchy_document(tenant, vcpps, sku)
        manifest = build_plant_manifest(payload, resolved_sku)
        # build_plant_manifest also returns sku; keep the resolved value once.
        manifest.pop("sku", None)
        return PlantManifestResponse(
            tenant=str(payload.get("companyId") or tenant),
            vcpps=str(payload.get("vcppsId") or vcpps),
            sku=resolved_sku,
            source="live" if storage_backend == "mongodb" else "fallback",
            storage_backend=storage_backend,
            warning=warning,
            **manifest,
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Plant manifest failed: {exc!s}") from exc


@app.get("/api/plant-hierarchy/areas/{area_id}/machines", response_model=PlantMachinePageResponse)
def get_plant_hierarchy_area_machines(
    area_id: str,
    tenant: str = Query(...),
    vcpps: str = Query(...),
    sku: Optional[str] = Query(default=None),
    cursor: Optional[str] = Query(default=None),
    revision: Optional[str] = Query(default=None),
    pageSize: int = Query(default=20, ge=1, le=100),
):
    """Slide 22 SCL-02/SCL-03. One page of machine cards. Cursor carries plant revision."""
    from .hierarchy_pages import RevisionMismatchError, page_area_machines

    try:
        payload, resolved_sku, _storage, _warning = _hierarchy_document(tenant, vcpps, sku)
        paused_raw = payload.get("pausedMachines") or []
        paused = {str(item) for item in paused_raw} if isinstance(paused_raw, list) else set()
        page = page_area_machines(
            payload,
            resolved_sku,
            area_id,
            cursor=cursor,
            page_size=pageSize,
            paused_machines=paused,
            revision=revision,
        )
    except KeyError:
        raise HTTPException(status_code=404, detail=f"Process area {area_id} was not found")
    except RevisionMismatchError as exc:
        raise HTTPException(
            status_code=409,
            detail=(
                "Plant hierarchy changed since this page started. "
                f"Reload the area list. currentRevision={exc.current_revision}"
            ),
        ) from exc
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail="cursor must be a continuation token from the previous page (with revision)",
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Machine page failed: {exc!s}") from exc
    return PlantMachinePageResponse(**page)


@app.get("/api/plant-hierarchy/scope-keys", response_model=PlantScopeKeyPageResponse)
def get_plant_hierarchy_scope_keys(
    tenant: str = Query(...),
    vcpps: str = Query(...),
    sku: Optional[str] = Query(default=None),
    cursor: Optional[str] = Query(default=None),
    revision: Optional[str] = Query(default=None),
    pageSize: int = Query(default=100, ge=1, le=100),
):
    """Slide 22 SCL-02/SCL-03. Machine selection keys, paged. Cursor carries plant revision."""
    from .hierarchy_pages import RevisionMismatchError, page_scope_keys

    try:
        payload, resolved_sku, _storage, _warning = _hierarchy_document(tenant, vcpps, sku)
        page = page_scope_keys(
            payload,
            resolved_sku,
            cursor=cursor,
            page_size=pageSize,
            revision=revision,
        )
    except RevisionMismatchError as exc:
        raise HTTPException(
            status_code=409,
            detail=(
                "Plant hierarchy changed since this page started. "
                f"Reload Select all. currentRevision={exc.current_revision}"
            ),
        ) from exc
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail="cursor must be a continuation token from the previous page (with revision)",
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Scope key page failed: {exc!s}") from exc
    return PlantScopeKeyPageResponse(**page)


@app.get("/api/plant-hierarchy/machine", response_model=PlantMachineDetailResponse)
def get_plant_hierarchy_machine(
    scopeKey: str = Query(...),
    tenant: str = Query(...),
    vcpps: str = Query(...),
    sku: Optional[str] = Query(default=None),
):
    """Slide 22 SCL-02. Sensors and actuators for the one machine the operator opened."""
    from .hierarchy_pages import machine_signal_detail

    try:
        payload, resolved_sku, _storage, _warning = _hierarchy_document(tenant, vcpps, sku)
        detail = machine_signal_detail(payload, resolved_sku, scopeKey)
    except KeyError:
        raise HTTPException(status_code=404, detail="Machine was not found on this plant")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Machine detail failed: {exc!s}") from exc
    return PlantMachineDetailResponse(**detail)


# ─── Modeling Context Contract (Sprint 1) ───────────────────────────────────

@app.post("/api/modeling-context", response_model=ModelingContextRecord)
def create_modeling_context(body: ModelingContextCreateRequest):
    """
    Accepts Step-0 contract payload, generates run_id, persists contract session,
    and returns the persisted modeling context contract record.
    """
    created_at = datetime.now(timezone.utc).isoformat()
    idempotency_key = str(body.idempotency_key or "").strip()
    if idempotency_key:
        existing, _backend, _status, _warnings = context_store.find_session_by_idempotency_key(idempotency_key)
        if existing and existing.get("tenant") == body.tenant and existing.get("vcpps") == body.vcpps:
            try:
                replay = dict(existing)
                warnings = list(replay.get("warnings") or [])
                warnings.append("Returned the saved setup for this submit. A second submit did not start another run.")
                replay["warnings"] = warnings
                logger.info(
                    "Modeling context replayed: idempotency_key=%s run_id=%s",
                    idempotency_key,
                    replay.get("run_id"),
                )
                return ModelingContextRecord.model_validate(replay)
            except Exception:
                logger.exception("Stored idempotency match could not be returned: key=%s", idempotency_key)

    run_id = _generate_run_id(body.tenant, body.vcpps)

    sku_values = normalize_sku_values(body.sku_values or body.target_skus, body.sku)
    try:
        resolved_sku_mode, sku_mode_info = resolve_sku_mode(body.sku_mode, sku_values)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=(
                "Invalid SKU mode in modeling context. "
                f"received sku_mode={body.sku_mode!r}; "
                "allowed values are ['single', 'family', 'all']; "
                f"sku_values={sku_values}; error={exc}"
            ),
        )
    target_skus = body.target_skus or sku_values
    if resolved_sku_mode == "all":
        sku_values = []
    time_window = body.time_window or {
        "start_utc": None,
        "end_utc": None,
        "label": None,
    }

    record = {
        "run_id": run_id,
        "tenant": body.tenant,
        "vcpps": body.vcpps,
        "stream": body.stream,
        "modeling_type": body.modeling_type,
        "goals": body.goals,
        "selected_descriptive_models": body.selected_descriptive_models,
        "agentic_enabled": body.agentic_enabled,
        "horizon": body.horizon,
        "sku": body.sku or (sku_values[0] if sku_values else None),
        "sku_mode": resolved_sku_mode,
        "sku_values": sku_values,
        "target_skus": target_skus,
        "time_window": time_window if isinstance(time_window, dict) else time_window.model_dump(),
        "created_at": created_at,
        "storage_backend": "pending",
        "persistence_status": "pending",
        "notes": body.notes,
        "user_id": body.user_id,
        "user_display_name": body.user_display_name,
        "user_type": body.user_type,
        "warnings": [],
    }
    if idempotency_key:
        record["idempotency_key"] = idempotency_key
    if sku_mode_info.get("legacy_mapped"):
        record["warnings"].append(
            "Legacy sku_mode was normalized to a supported mode before run compute."
        )

    _, backend, status, warnings = context_store.create_session(record)
    record["storage_backend"] = backend
    record["persistence_status"] = status
    record["warnings"] = list(warnings or [])

    # Save and return inside the gateway budget. Compute continues on a background thread.
    job = start_run_compute(run_id, force_refresh=True)
    record["warnings"].append(
        f"Run compute {job.get('status') or 'queued'}: configuration saved. "
        "Dashboard results appear when the job finishes."
    )

    logger.info(
        "Modeling context created: run_id=%s tenant=%s vcpps=%s storage=%s status=%s compute_status=%s",
        run_id,
        body.tenant,
        body.vcpps,
        backend,
        status,
        job.get("status"),
    )

    return ModelingContextRecord(**record)


@app.get("/api/modeling-context/history", response_model=ModelingContextHistoryResponse)
def get_modeling_context_history(
    tenant: Optional[str] = Query(default=None),
    vcpps: Optional[str] = Query(default=None),
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
):
    """Retrieves prior modeling context sessions for a tenant and vCPPS, newest first."""
    effective_tenant = tenant or tenantId
    effective_vcpps = vcpps or vcppsId

    if not effective_tenant or not effective_vcpps:
        raise HTTPException(status_code=400, detail="Both tenant and vcpps are required")

    records, backend, status, warnings = context_store.list_sessions(effective_tenant, effective_vcpps, limit=limit)

    sessions = [
        ModelingContextHistoryItem(
            run_id=r.get("run_id", ""),
            tenant=r.get("tenant", ""),
            vcpps=r.get("vcpps", ""),
            stream=r.get("stream", ""),
            modeling_type=r.get("modeling_type", ""),
            goals=r.get("goals", []),
            selected_descriptive_models=r.get("selected_descriptive_models", []),
            agentic_enabled=bool(r.get("agentic_enabled", False)),
            horizon=r.get("horizon", ""),
            sku=r.get("sku"),
            sku_mode=r.get("sku_mode"),
            sku_values=r.get("sku_values") or r.get("target_skus") or ([r.get("sku")] if r.get("sku") else []),
            user_id=r.get("user_id"),
            user_display_name=r.get("user_display_name"),
            user_type=r.get("user_type"),
            created_at=r.get("created_at", ""),
            storage_backend=r.get("storage_backend", backend),
            persistence_status=r.get("persistence_status", "unknown"),
        )
        for r in records
    ]

    return ModelingContextHistoryResponse(
        tenant=effective_tenant,
        vcpps=effective_vcpps,
        sessions=sessions,
        storage_backend=backend,
        retrieval_status=status,
        warnings=warnings,
    )


@app.delete("/api/modeling-context/{run_id}", response_model=ModelingContextDeleteResponse)
def delete_modeling_context(
    run_id: str,
    tenant: Optional[str] = Query(default=None),
    vcpps: Optional[str] = Query(default=None),
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
):
    """Remove one saved session and its dashboard output. Tenant and plant must match."""
    effective_tenant = str(tenant or tenantId or "").strip()
    effective_vcpps = str(vcpps or vcppsId or "").strip()
    key = str(run_id or "").strip()
    if not key or not effective_tenant or not effective_vcpps:
        raise HTTPException(status_code=400, detail="run id, tenant, and vcpps are required")

    job = peek_run_compute(key)
    if job and job.get("status") in {"queued", "running"}:
        raise HTTPException(
            status_code=409,
            detail="This run is still computing. Wait until it finishes, then delete it.",
        )

    deleted, status, warnings = context_store.delete_session(key, effective_tenant, effective_vcpps)
    if not deleted:
        detail = warnings[0] if warnings else "Session was not found for this tenant and plant."
        raise HTTPException(status_code=404, detail=detail)

    dashboard_deleted = False
    try:
        from .run_output_store import RunOutputStore

        dashboard_deleted, _output_status = RunOutputStore().delete(key)
    except Exception:
        logger.exception("Could not delete dashboard output: run_id=%s", key)

    return ModelingContextDeleteResponse(
        run_id=key,
        deleted=True,
        dashboard_output_deleted=dashboard_deleted,
        detail=status,
    )


@app.post("/api/modeling-context/{run_id}/machine-scope", response_model=MachineScopeUpdateResponse)
def update_modeling_context_machine_scope(run_id: str, body: MachineScopeUpdateRequest):
    """Store the hierarchy machine selection and read Timescale again for that scope.

    Select all stores an empty machine list, which is the whole plant.
    A subset is the only machine filter on the next read.
    """
    from .telemetry_batches import dedupe_ids, machine_ids_from_context

    key = str(run_id or "").strip()
    tenant = str(body.tenant or "").strip()
    vcpps = str(body.vcpps or "").strip()
    if not key or not tenant or not vcpps:
        raise HTTPException(status_code=400, detail="run id, tenant, and vcpps are required")

    record, _backend, status, _warnings = context_store.get_session(key)
    if not record:
        raise HTTPException(status_code=404, detail=f"Session was not found ({status}).")
    if str(record.get("tenant") or "") != tenant or str(record.get("vcpps") or "") != vcpps:
        raise HTTPException(status_code=404, detail="Session was not found for this tenant and plant.")

    covers_whole_plant = bool(body.covers_whole_plant)
    machine_ids = [] if covers_whole_plant else dedupe_ids(body.selected_machine_ids)
    scope_keys = [] if covers_whole_plant else dedupe_ids(body.selected_machine_scope_keys)
    area_ids = [] if covers_whole_plant else dedupe_ids(body.selected_process_area_ids)
    if not covers_whole_plant and not machine_ids and not scope_keys:
        raise HTTPException(
            status_code=400,
            detail="Select at least one machine, or use Select all for the whole plant.",
        )

    previous_ids = machine_ids_from_context(record)
    scope_changed = previous_ids != machine_ids
    applied_at = datetime.now(timezone.utc).isoformat()
    fields = {
        "workflowScopeMachineIds": machine_ids,
        "workflowScopeMachineScopeKeys": scope_keys,
        "workflowScopeProcessAreaIds": area_ids,
        "workflowScopeFocusedMachineId": None if covers_whole_plant else body.focused_machine_id,
        "workflowScopeFocusedMachineScopeKey": None if covers_whole_plant else body.focused_machine_scope_key,
        "workflowScope": {
            "selectedProcessAreaIds": area_ids,
            "selectedMachineIds": machine_ids,
            "selectedMachineScopeKeys": scope_keys,
            "focusedMachineId": None if covers_whole_plant else body.focused_machine_id,
            "focusedMachineScopeKey": None if covers_whole_plant else body.focused_machine_scope_key,
            "appliedAt": applied_at,
            "source": "plant_hierarchy_v2",
        },
        "pending_scope_recompute": False,
    }
    if not context_store.patch_session(key, fields):
        raise HTTPException(status_code=500, detail="Could not store the machine selection.")

    if not scope_changed:
        return MachineScopeUpdateResponse(
            run_id=key,
            machine_count=len(machine_ids),
            covers_whole_plant=covers_whole_plant,
            recompute_status="unchanged",
            detail="This run already uses that machine scope.",
        )

    job = peek_run_compute(key)
    if job and job.get("status") in {"queued", "running"}:
        context_store.patch_session(key, {"pending_scope_recompute": True})
        return MachineScopeUpdateResponse(
            run_id=key,
            machine_count=len(machine_ids),
            covers_whole_plant=covers_whole_plant,
            recompute_status="deferred",
            detail="The current read will finish, then telemetry is read again for this selection.",
        )

    started = start_run_compute(key, force_refresh=True)
    return MachineScopeUpdateResponse(
        run_id=key,
        machine_count=len(machine_ids),
        covers_whole_plant=covers_whole_plant,
        recompute_status=str(started.get("status") or "queued"),
        detail="Telemetry is being read again for this selection.",
    )


# ─── Modeling Context Echo ────────────────────────────────────────────────

@app.get("/api/modeling-context/echo", response_model=ModelingContextEcho)
def echo_modeling_context(
    tenantId: Optional[str] = Query(default=None),
    vcppsId: Optional[str] = Query(default=None),
    streamId: Optional[str] = Query(default=None),
    horizon: Optional[str] = Query(default=None),
    sku: Optional[str] = Query(default=None),
    runId: Optional[str] = Query(default=None),
):
    """
    Echoes modeling context query params back to the frontend.
    Demonstrates that UI→backend context-passing plumbing is wired correctly.
    """
    return ModelingContextEcho(
        tenantId=tenantId,
        vcppsId=vcppsId,
        streamId=streamId,
        horizon=horizon,
        sku=sku,
        runId=runId,
    )


@app.get("/api/telemetry-window", response_model=TelemetryWindowResponse)
def api_telemetry_window(
    vcppsId: str = Query(...),
    lookbackHours: int = Query(default=24, ge=1, le=168),
    tenantId: Optional[str] = Query(default=None),
    timeRangeStartUtc: Optional[str] = Query(default=None),
    timeRangeEndUtc: Optional[str] = Query(default=None),
):
    """Available bounds stay on the lookback. row_count follows Start/End when both are set."""
    return TelemetryWindowResponse(
        **get_telemetry_window(
            vcppsId,
            lookback_hours=lookbackHours,
            tenant_hint=tenantId,
            time_window_start_utc=timeRangeStartUtc,
            time_window_end_utc=timeRangeEndUtc,
        )
    )


@app.get("/api/telemetry-signal-stats", response_model=TelemetrySignalStatsResponse)
def api_telemetry_signal_stats(
    vcppsId: str = Query(...),
    signalId: str = Query(...),
    timeRangeStartUtc: str = Query(...),
    timeRangeEndUtc: str = Query(...),
    tenantId: Optional[str] = Query(default=None),
):
    """One signal's count, min, max, and average for a Grafana spot check. Not a hierarchy card."""
    stats = query_signal_stats(
        vcppsId,
        signalId,
        tenant_hint=tenantId,
        time_window_start_utc=timeRangeStartUtc,
        time_window_end_utc=timeRangeEndUtc,
    )
    return TelemetrySignalStatsResponse(
        source=str(stats.get("source") or "fallback"),
        vcppsId=str(stats.get("vcppsId") or vcppsId),
        signalId=str(stats.get("signalId") or signalId),
        points=int(stats.get("points") or 0),
        min=stats.get("min"),
        max=stats.get("max"),
        avg=stats.get("avg"),
        detail=str(stats.get("detail") or ""),
    )


@app.get("/api/model-compatibility", response_model=ModelCompatibilityResponse)
def get_model_compatibility(
    vcppsId: str = Query(...),
    lookbackHours: int = Query(default=72, ge=1, le=168),
):
    """Reports whether current live telemetry and local artifacts are compatible with FF-trained inference paths."""
    return ModelCompatibilityResponse(**build_model_compatibility_report(vcppsId, lookback_hours=lookbackHours))


# ─── RAG query (Director + InfluxDB/MongoDB/AAS stubs) ───────────────────────

@app.post("/api/rag/query", response_model=RAGQueryResponse)
def post_rag_query(body: RAGQueryRequest):
    """RAG pipeline via ws-d runtime adapter with deterministic fallback path."""
    _legacy_ai_route_guard("/api/rag/query")
    context = {}
    if body.tenantId:
        context["tenant_id"] = body.tenantId
    if body.plantId:
        context["plant_id"] = body.plantId
    if body.assetId:
        context["asset_id"] = body.assetId
    if body.streamId:
        context["stream_id"] = body.streamId
    if body.horizon:
        context["horizon"] = body.horizon
    if body.sku:
        context["sku"] = body.sku
    if body.modelingGoals:
        context["modeling_goals"] = body.modelingGoals
    if body.timeRangeStartUtc:
        context["time_range_start"] = body.timeRangeStartUtc
    if body.timeRangeEndUtc:
        context["time_range_end"] = body.timeRangeEndUtc
    return RAGQueryResponse(**rag_query_adapted(body.query, context))


@app.get("/api/rag/status", response_model=RAGStatusResponse)
def get_rag_status():
    """Returns active RAG runtime availability for adapter vs fallback mode."""
    _legacy_ai_route_guard("/api/rag/status")
    return RAGStatusResponse(**rag_runtime_status())


@app.get("/api/rag/session-summary", response_model=RAGSessionSummaryResponse)
def get_rag_session_summary():
    """Returns summary from current ws-d RAG session when available."""
    _legacy_ai_route_guard("/api/rag/session-summary")
    return RAGSessionSummaryResponse(**rag_session_summary())


# ─── Agentic Endpoints (7-module framework) ──────────────────────────────────

@app.post("/api/agentic/explain", response_model=AgenticExplainResponse)
async def post_agentic_explain(body: AgenticExplainRequest, request: HttpRequest):
    """
    Process an 'Explain' request through the 7-module agentic framework.
    
    Returns:
    - what_happened: Description of the event
    - where: Affected asset IDs
    - when: Time window
    - evidence_summary: Telemetry + model + GRASP insights
    - likely_causes: Ranked causes
    - confidence: 0-1 score
    - assumptions: List of assumptions
    
    Per PDF section 1.2.2 Demo A: "Why did throughput drop in Mixing over the last 2 hours?"
    Output must cite: affected assets, telemetry windows, descriptive model results, and AAS constraints.
    """
    _legacy_ai_route_guard("/api/agentic/explain")
    if body.telemetry_run_id is not None:
        result = await agentic_service.handle_saved_telemetry_explain_request(
            question=body.question, identity_headers=dict(request.headers),
            context={"tenant_id": body.tenant_id, "vcpps_id": body.plant_id, "run_id": body.telemetry_run_id,
                     "time_window": {"start": body.time_range_start_utc, "end": body.time_range_end_utc}},
        )
        return JSONResponse(result)
    try:
        result = await agentic_service.handle_explain_request(
            user_question=body.question,
            tenant_id=body.tenant_id or "default",
            plant_id=body.plant_id or "selected-plant",
            machine_ids=body.machine_ids,
            time_window_start=body.time_range_start_utc or datetime.now(timezone.utc).isoformat(),
            time_window_end=body.time_range_end_utc or datetime.now(timezone.utc).isoformat(),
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
        return AgenticExplainResponse(**result)
    except Exception as e:
        logger.error(f"Explain request failed: {e}")
        return AgenticExplainResponse(
            success=False,
            error=str(e)
        )


@app.post("/api/agentic/recommend", response_model=AgenticRecommendResponse)
async def post_agentic_recommend(body: AgenticRecommendRequest):
    """
    Process a 'Recommend' request through the 7-module agentic framework.
    
    Returns ranked options with:
    - options: Ranked recommendations with tradeoffs
    - constraints_acknowledged: Safety/quality/policy constraints
    - predicted_impact: Model-based impact predictions
    - validation_checklist: Checks to run before implementation
    - confidence: 0-1 score
    
    Per PDF section 1.2.2 Demo B: "What should we change to restore nominal throughput while maintaining defect rate thresholds?"
    Output must include: options + tradeoffs + safety/quality constraints + what evidence supports each.
    """
    _legacy_ai_route_guard("/api/agentic/recommend")
    try:
        result = await agentic_service.handle_recommend_request(
            user_question=body.question,
            goal=body.goal,
            tenant_id=body.tenant_id,
            plant_id=body.plant_id,
            machine_ids=body.machine_ids,
            time_window_start=body.time_range_start_utc,
            time_window_end=body.time_range_end_utc,
            sku=body.sku,
            modeling_goals=body.modeling_goals,
            telemetry_data=body.telemetry_data,
            model_outputs=body.model_outputs,
            aas_context=body.aas_context,
            grasp_rl_artifacts=body.grasp_rl_artifacts,
        )
        return AgenticRecommendResponse(**result)
    except Exception as e:
        logger.error(f"Recommend request failed: {e}")
        return AgenticRecommendResponse(
            success=False,
            error=str(e)
        )


@app.post("/api/agentic/draft-logic", response_model=AgenticDraftLogicResponse)
async def post_agentic_draft_logic(body: AgenticDraftLogicRequest):
    """
    Process a 'Draft Logic' request through the 7-module agentic framework.
    
    Returns a structured, template-constrained no-code PLC logic template with:
    - target_machines: Machine IDs
    - sensor_triggers: Bounded sensor conditions (STRICT: bounded=true)
    - actuator_actions: Bounded actuator actions (STRICT: bounded=true, no freeform)
    - timing_rules: Debounce, cooldown, dwell times
    - rollback_conditions: Conditions to revert actions
    - safety_interlocks: Safety constraints (e.g., "never exceed 100% output")
    - simulation_precheck_required: Must be True
    - approval_required: Must be True (human review required)
    
    CRITICAL: No freeform control logic allowed. Enforced by AgenticEnforcement module.
    
    Per PDF section 1.2.2 Demo C: "Generate a draft no-code PLC logic template to reduce clogging risk in Bagging while maintaining line rate."
    Output structure: machine(s), sensor(s), actuator(s), trigger conditions (bounded), effect and rollback conditions.
    """
    _legacy_ai_route_guard("/api/agentic/draft-logic")
    try:
        result = await agentic_service.handle_draft_logic_request(
            user_question=body.question,
            goal=body.goal,
            tenant_id=body.tenant_id,
            plant_id=body.plant_id,
            machine_ids=body.machine_ids,
            time_window_start=body.time_range_start_utc,
            time_window_end=body.time_range_end_utc,
            sku=body.sku,
            modeling_goals=body.modeling_goals,
            telemetry_data=body.telemetry_data,
            model_outputs=body.model_outputs,
            aas_context=body.aas_context,
            grasp_rl_artifacts=body.grasp_rl_artifacts,
        )
        if result.get("success") and result.get("approval_required"):
            created_at = datetime.now(timezone.utc).isoformat()
            review_request_id = f"review_{int(datetime.now(timezone.utc).timestamp() * 1000)}_{os.urandom(2).hex()}"
            review_record = {
                "request_id": review_request_id,
                "status": "pending_review",
                "created_at": created_at,
                "run_id": None,
                "tenant_id": body.tenant_id,
                "plant_id": body.plant_id,
                "user_id": "user-session",
                "user_display_name": None,
                "source_job_id": result.get("job_id"),
                "source_type": "draft_logic",
                "goal": body.goal,
                "summary": "Draft no-code PLC logic template queued for human review.",
                "recommendation": None,
                "context": {
                    "machine_ids": body.machine_ids,
                    "time_range_start_utc": body.time_range_start_utc,
                    "time_range_end_utc": body.time_range_end_utc,
                    "sku": body.sku,
                    "modeling_goals": body.modeling_goals or [],
                },
                "evidence_refs": [{"type": "agentic_job", "id": result.get("job_id"), "label": "Agentic Draft Logic Job"}] if result.get("job_id") else [],
                "payload": {
                    "output": result.get("output") or {},
                    "approval_required": bool(result.get("approval_required")),
                    "simulation_precheck_required": bool(result.get("simulation_precheck_required")),
                },
            }
            _, _, _, warnings = review_request_store.create_request(review_record)
            if warnings:
                logger.warning("Draft logic review queue publish warnings: %s", warnings)
            _emit_hitl_notification(
                "review_request_created",
                {
                    "request_id": review_request_id,
                    "status": "pending_review",
                    "tenant_id": body.tenant_id,
                    "plant_id": body.plant_id,
                    "source_type": "draft_logic",
                },
            )
            result["review_request_id"] = review_request_id
            result["review_request_status"] = "pending_review"
        return AgenticDraftLogicResponse(**result)
    except Exception as e:
        logger.error(f"Draft logic request failed: {e}")
        return AgenticDraftLogicResponse(
            success=False,
            error=str(e)
        )


@app.post("/api/agentic/review-request", response_model=AgenticReviewRequestResponse)
def post_agentic_review_request(body: AgenticReviewRequestCreateRequest):
    """Create a backend-backed HITL review request object for audit/retrieval."""
    _legacy_ai_route_guard("/api/agentic/review-request")

    if not body.tenant_id.strip():
        raise HTTPException(status_code=400, detail="tenant_id is required")
    if not body.plant_id.strip():
        raise HTTPException(status_code=400, detail="plant_id is required")

    created_at = datetime.now(timezone.utc).isoformat()
    request_id = f"review_{int(datetime.now(timezone.utc).timestamp() * 1000)}_{os.urandom(2).hex()}"
    record = {
        "request_id": request_id,
        "status": "pending_review",
        "created_at": created_at,
        "run_id": body.run_id,
        "tenant_id": body.tenant_id,
        "plant_id": body.plant_id,
        "user_id": body.user_id,
        "user_display_name": body.user_display_name,
        "source_job_id": body.source_job_id,
        "source_type": body.source_type,
        "goal": body.goal,
        "summary": body.summary,
        "recommendation": body.recommendation,
        "context": body.context,
        "evidence_refs": body.evidence_refs,
        "payload": body.payload,
    }

    _, storage_backend, persistence_status, warnings = review_request_store.create_request(record)
    _emit_hitl_notification(
        "review_request_created",
        {
            "request_id": request_id,
            "status": "pending_review",
            "tenant_id": body.tenant_id,
            "plant_id": body.plant_id,
            "source_type": body.source_type,
        },
    )
    return AgenticReviewRequestResponse(
        request_id=request_id,
        status="pending_review",
        created_at=created_at,
        storage_backend=storage_backend,
        persistence_status=persistence_status,
        warnings=warnings,
    )


def _append_review_audit(record: dict[str, Any], action: str, actor: str, detail: dict[str, Any]) -> None:
    trail = record.get("audit_trail")
    if not isinstance(trail, list):
        trail = []
        record["audit_trail"] = trail
    trail.append(
        {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "action": action,
            "actor": actor,
            "detail": detail,
        }
    )


def _extract_contract_target(payload: Any, *, target: str, rule_id: Optional[str] = None) -> Optional[dict[str, Any]]:
    """Extract a best-effort contract object from live vCPPS payload for key/type validation."""
    if isinstance(payload, dict):
        if target == "plc_rule":
            if rule_id and payload.get("id") == rule_id:
                return payload
            for key in ("items", "rules", "data", "result", "payload"):
                value = payload.get(key)
                candidate = _extract_contract_target(value, target=target, rule_id=rule_id)
                if candidate:
                    return candidate
            # If this dict looks like a single rule object, return as fallback.
            if any(k in payload for k in ("enabled", "conditions", "actions", "name", "ruleId", "id")):
                return payload
            return None
        # For bp/ambp machine payloads, typically direct object shape is enough.
        if any(k in payload for k in ("setpoints", "constraints", "status", "enabled", "parameters", "controls")):
            return payload
        for key in ("data", "result", "payload", "item"):
            value = payload.get(key)
            candidate = _extract_contract_target(value, target=target, rule_id=rule_id)
            if candidate:
                return candidate
        return payload if payload else None
    if isinstance(payload, list):
        if target == "plc_rule" and rule_id:
            for item in payload:
                if isinstance(item, dict) and (item.get("id") == rule_id or item.get("ruleId") == rule_id):
                    return item
        for item in payload:
            candidate = _extract_contract_target(item, target=target, rule_id=rule_id)
            if candidate:
                return candidate
    return None


def _validate_payload_against_contract(payload: dict[str, Any], contract: dict[str, Any]) -> dict[str, Any]:
    """Validate payload keys/types against live target contract object."""
    unknown_fields: list[str] = []
    type_mismatches: list[dict[str, str]] = []

    for key, value in payload.items():
        if key not in contract:
            unknown_fields.append(key)
            continue
        expected = contract.get(key)
        if expected is None:
            continue
        expected_type = type(expected)
        if expected_type in (int, float) and isinstance(value, (int, float)):
            continue
        if not isinstance(value, expected_type):
            type_mismatches.append(
                {
                    "field": key,
                    "expected_type": expected_type.__name__,
                    "actual_type": type(value).__name__,
                }
            )

    return {
        "unknown_fields": unknown_fields,
        "type_mismatches": type_mismatches,
        "valid": not unknown_fields and not type_mismatches,
    }


@app.get("/api/agentic/review-requests", response_model=AgenticReviewRequestListResponse)
def get_agentic_review_requests(
    tenant_id: Optional[str] = Query(default=None),
    plant_id: Optional[str] = Query(default=None),
    status: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=500),
):
    """List HITL review queue items for operator/reviewer workflows."""
    _legacy_ai_route_guard("/api/agentic/review-requests")
    items, backend, retrieval_status, warnings = review_request_store.list_requests(
        tenant_id=tenant_id,
        plant_id=plant_id,
        status=status,
        limit=limit,
    )
    mapped = [AgenticReviewRequestItem(**item) for item in items]
    return AgenticReviewRequestListResponse(
        items=mapped,
        count=len(mapped),
        storage_backend=backend,
        retrieval_status=retrieval_status,
        warnings=warnings,
    )


@app.post("/api/agentic/review-requests/{request_id}/decision", response_model=AgenticReviewDecisionResponse)
def post_agentic_review_decision(request_id: str, body: AgenticReviewDecisionRequest):
    """Record human approval/rejection for a queued HITL review request."""
    _legacy_ai_route_guard("/api/agentic/review-requests/{request_id}/decision")
    decision = (body.decision or "").strip().lower()
    if decision not in {"approve", "reject"}:
        raise HTTPException(status_code=400, detail="decision must be one of: approve, reject")

    record, _, _, get_warnings = review_request_store.get_request(request_id)
    if record is None:
        raise HTTPException(status_code=404, detail=f"Review request '{request_id}' not found")

    current_status = str(record.get("status", "")).strip().lower()
    if current_status not in {"pending_review", "approved", "rejected"}:
        raise HTTPException(status_code=409, detail=f"Review request in non-decision state: {current_status}")

    now = datetime.now(timezone.utc).isoformat()
    next_status = "approved" if decision == "approve" else "rejected"
    actor = body.reviewer_id or body.reviewer_display_name or "reviewer"
    decision_payload = {
        "decision": decision,
        "reviewer_id": body.reviewer_id,
        "reviewer_display_name": body.reviewer_display_name,
        "note": body.note,
        "simulation_precheck_passed": body.simulation_precheck_passed,
        "decided_at": now,
    }
    record["status"] = next_status
    record["updated_at"] = now
    record["decision"] = decision_payload
    _append_review_audit(
        record,
        action="decision",
        actor=actor,
        detail={
            "from_status": current_status,
            "to_status": next_status,
            "decision": decision,
            "simulation_precheck_passed": body.simulation_precheck_passed,
        },
    )

    _, storage_backend, persistence_status, save_warnings = review_request_store.upsert_request(record)
    _emit_hitl_notification(
        "review_request_decision",
        {
            "request_id": request_id,
            "status": next_status,
            "decision": decision,
            "tenant_id": record.get("tenant_id"),
            "plant_id": record.get("plant_id"),
        },
    )
    warnings = list(get_warnings) + list(save_warnings)
    return AgenticReviewDecisionResponse(
        request_id=request_id,
        status=next_status,
        decision=decision_payload,
        storage_backend=storage_backend,
        persistence_status=persistence_status,
        warnings=warnings,
    )


@app.post("/api/agentic/review-requests/{request_id}/apply", response_model=AgenticReviewApplyResponse)
def post_agentic_review_apply(request_id: str, body: AgenticReviewApplyRequest):
    """Apply approved HITL action to vCPPS control surface via platform proxy endpoints."""
    _legacy_ai_route_guard("/api/agentic/review-requests/{request_id}/apply")
    record, _, _, get_warnings = review_request_store.get_request(request_id)
    if record is None:
        raise HTTPException(status_code=404, detail=f"Review request '{request_id}' not found")

    status_value = str(record.get("status", "")).strip().lower()
    if status_value != "approved":
        raise HTTPException(status_code=409, detail=f"Review request must be approved before apply (current={status_value})")
    if not body.simulation_precheck_passed:
        raise HTTPException(status_code=400, detail="simulation_precheck_passed must be true before apply")
    source_type = str(record.get("source_type", "")).strip().lower()
    if source_type != "draft_logic":
        raise HTTPException(
            status_code=400,
            detail=(
                "Apply is currently supported only for review requests sourced from "
                "draft_logic templates. Recommendations must be converted into a "
                "bounded control template first."
            ),
        )

    plant_id = str(record.get("plant_id", "")).strip()
    if not plant_id:
        raise HTTPException(status_code=400, detail="Review request missing plant_id")

    target = (body.apply_target or "").strip().lower()
    if target not in {"plc_rule", "bp_machine", "ambp_machine"}:
        raise HTTPException(status_code=400, detail="apply_target must be one of: plc_rule, bp_machine, ambp_machine")
    if not isinstance(body.payload, dict) or not body.payload:
        raise HTTPException(status_code=400, detail="payload is required for apply")

    target_contract = None

    if target == "plc_rule":
        if not (body.rule_id or "").strip():
            raise HTTPException(status_code=400, detail="rule_id is required when apply_target=plc_rule")
        contract_result = proxy_platform_vcpps_request(
            vcpps_id=plant_id,
            method="GET",
            resource_path=f"plc-rules/{body.rule_id}",
        )
        if int(contract_result.get("status_code", 500)) < 300:
            target_contract = _extract_contract_target(contract_result.get("body"), target=target, rule_id=body.rule_id)
        proxy_result = proxy_platform_vcpps_request(
            vcpps_id=plant_id,
            method="PATCH",
            resource_path=f"plc-rules/{body.rule_id}",
            payload=body.payload,
        )
    elif target == "bp_machine":
        if not all([(body.sku or "").strip(), (body.process_area_id or "").strip(), (body.machine_id or "").strip()]):
            raise HTTPException(status_code=400, detail="sku, process_area_id, and machine_id are required when apply_target=bp_machine")
        contract_result = proxy_platform_vcpps_request(
            vcpps_id=plant_id,
            method="GET",
            resource_path=f"bp/{body.sku}/{body.process_area_id}/{body.machine_id}",
        )
        if int(contract_result.get("status_code", 500)) < 300:
            target_contract = _extract_contract_target(contract_result.get("body"), target=target)
        proxy_result = proxy_platform_vcpps_request(
            vcpps_id=plant_id,
            method="PATCH",
            resource_path=f"bp/{body.sku}/{body.process_area_id}/{body.machine_id}",
            payload=body.payload,
        )
    else:
        if not all([(body.sku or "").strip(), (body.process_area_id or "").strip(), (body.machine_id or "").strip()]):
            raise HTTPException(status_code=400, detail="sku, process_area_id, and machine_id are required when apply_target=ambp_machine")
        contract_result = proxy_platform_vcpps_request(
            vcpps_id=plant_id,
            method="GET",
            resource_path=f"ambp/{body.sku}/{body.process_area_id}/{body.machine_id}",
        )
        if int(contract_result.get("status_code", 500)) < 300:
            target_contract = _extract_contract_target(contract_result.get("body"), target=target)
        proxy_result = proxy_platform_vcpps_request(
            vcpps_id=plant_id,
            method="PATCH",
            resource_path=f"ambp/{body.sku}/{body.process_area_id}/{body.machine_id}",
            payload=body.payload,
        )

    validation_report = {"valid": True, "unknown_fields": [], "type_mismatches": [], "contract_available": bool(target_contract)}
    if isinstance(target_contract, dict):
        validation_report = _validate_payload_against_contract(body.payload, target_contract)
        validation_report["contract_available"] = True
        if not validation_report.get("valid"):
            raise HTTPException(
                status_code=400,
                detail={
                    "message": "Apply payload failed live contract validation.",
                    "validation_report": validation_report,
                },
            )

    response_code = int(proxy_result.get("status_code", 500))
    response_body = proxy_result.get("body")
    apply_ok = 200 <= response_code < 300
    next_status = "applied" if apply_ok else "apply_failed"
    now = datetime.now(timezone.utc).isoformat()
    apply_result = {
        "apply_target": target,
        "validation_report": validation_report,
        "platform_status_code": response_code,
        "platform_response": response_body,
        "applied_at": now,
        "note": body.note,
        "simulation_precheck_passed": body.simulation_precheck_passed,
    }
    record["status"] = next_status
    record["updated_at"] = now
    record["apply_result"] = apply_result
    actor = body.reviewer_id or body.reviewer_display_name or "reviewer"
    _append_review_audit(
        record,
        action="apply",
        actor=actor,
        detail={
            "from_status": status_value,
            "to_status": next_status,
            "apply_target": target,
            "platform_status_code": response_code,
        },
    )

    _, storage_backend, persistence_status, save_warnings = review_request_store.upsert_request(record)
    _emit_hitl_notification(
        "review_request_apply",
        {
            "request_id": request_id,
            "status": next_status,
            "tenant_id": record.get("tenant_id"),
            "plant_id": record.get("plant_id"),
            "apply_target": target,
            "platform_status_code": response_code,
        },
    )
    warnings = list(get_warnings) + list(save_warnings)
    return AgenticReviewApplyResponse(
        request_id=request_id,
        status=next_status,
        apply_result=apply_result,
        storage_backend=storage_backend,
        persistence_status=persistence_status,
        warnings=warnings,
    )


@app.delete("/api/agentic/review-requests/{request_id}", response_model=AgenticReviewDeleteResponse)
def delete_agentic_review_request(request_id: str):
    """Delete a review request from queue storage."""
    _legacy_ai_route_guard("/api/agentic/review-requests/{request_id}")
    deleted, storage_backend, persistence_status, warnings = review_request_store.delete_request(request_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Review request '{request_id}' not found")
    _emit_hitl_notification(
        "review_request_deleted",
        {
            "request_id": request_id,
        },
    )
    return AgenticReviewDeleteResponse(
        request_id=request_id,
        deleted=True,
        storage_backend=storage_backend,
        persistence_status=persistence_status,
        warnings=warnings,
    )
