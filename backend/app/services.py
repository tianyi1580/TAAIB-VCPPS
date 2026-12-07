"""
services.py
Business logic: transforms live and fallback backend data into frontend-friendly response objects.
"""
import json
import os
import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.error import HTTPError, URLError
from urllib.parse import quote, unquote, urlparse, urlencode
from urllib.request import Request, urlopen

import pandas as pd

# Live Influx data → run output persistence
from .asset_labels import asset_display_label
from .forecast_window import trim_phased_forecast_points
from .run_output_store import RunOutputStore

from .data_loader import (
    load_vcpps_sample,
)
from .basyx_adapter import (
    get_basyx_shells,
    get_basyx_submodel_detail,
    get_basyx_zone_detail,
    get_basyx_zones,
)
from .model_selection import (
    apply_descriptive_model_gating_to_payload,
    build_execution_status,
    normalize_selected_descriptive_models,
)
from .schemas import (
    BasyxSubmodelSummary,
    BasyxShellsResponse,
    BasyxSubmodelDetailResponse,
    BasyxZoneDetailResponse,
    BasyxZonesResponse,
    BehaviorProfileResponse,
    DashboardResponse,
    EvidenceRef,
    ForecastPoint,
    ForecastResponse,
    HealthMonitoringResponse,
    InsightResponse,
    KPIStat,
    MaintenanceItem,
    OptimizationChartPoint,
    OptimizationComparisonResponse,
    OptimizationConflict,
    OptimizationMetric,
    OptimizationRecommendedAction,
    OptimizationSummary,
    PlantHierarchyMachine,
    PlantHierarchyProcessArea,
    PlantHierarchyResponse,
    PlantHierarchyV2ContextSummary,
    PlantHierarchyV2DetailItem,
    PlantHierarchyV2Machine,
    PlantHierarchyV2MachineDetail,
    PlantHierarchyV2ProcessArea,
    PlantHierarchyV2Response,
    PlantHierarchyV2SelectionSummary,
    ZoneAlert,
    ZoneCard,
    TenantListItem,
    TenantsResponse,
    VCPPSListItem,
    VCPPSListResponse,
    VCPPSContextResponse,
    VCPPSSimulationStateResponse,
    VCPPSSimulationControlResponse,
)


logger = logging.getLogger(__name__)

_run_output_store = RunOutputStore()


def _now_utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _context_scope_label(context: Optional[Dict[str, Any]] = None) -> str:
    ctx = context or {}
    tenant = str(ctx.get("tenantId") or ctx.get("tenant") or "unknown-tenant")
    vcpps = str(ctx.get("vcppsId") or ctx.get("vcpps") or "unknown-vcpps")
    sku = str(ctx.get("sku") or "not-selected")
    horizon = str(ctx.get("horizon") or "not-selected")
    run_id = str(ctx.get("runId") or "not-available")
    scope = _extract_workflow_scope(ctx)
    scope_label = "workflow=all"
    if scope["has_selection"]:
        machine_count = len(scope.get("selected_machine_scope_keys") or scope["selected_machine_ids"])
        scope_label = (
            f"workflow=areas[{len(scope['selected_process_area_ids'])}]"
            f"/machines[{machine_count}]"
        )
    return f"tenant={tenant}, vCPPS={vcpps}, SKU={sku}, horizon={horizon}, run={run_id}, {scope_label}"


def _load_run_payload(context: Optional[Dict[str, Any]] = None) -> tuple[Optional[Dict[str, Any]], str]:
    run_id = str((context or {}).get("runId") or "").strip()
    if not run_id:
        return None, "missing_run_id"
    stored, status = _run_output_store.get(run_id)
    if stored and isinstance(stored.get("payload"), dict):
        return dict(stored["payload"]), "ok"
    return None, status


def _normalize_token(value: Any) -> str:
    return str(value or "").strip().lower()


def _compact_token(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", _normalize_token(value))


def _token_variants_for_process_area(value: Any) -> set[str]:
    raw = _normalize_token(value)
    if not raw:
        return set()

    compact = _compact_token(raw)
    variants = {raw}
    if compact:
        variants.add(compact)

    if raw.startswith("p") and raw[1:].isdigit():
        variants.add(raw[1:])
    if raw.startswith("pa") and raw[2:].isdigit():
        variants.add(raw[2:])

    digits = "".join(ch for ch in raw if ch.isdigit())
    if digits:
        stripped = digits.lstrip("0") or "0"
        variants.update({digits, stripped, f"p{stripped}", f"pa{stripped}"})

    return {item for item in variants if item}


def _token_variants_for_machine(value: Any) -> set[str]:
    raw = _normalize_token(value)
    if not raw:
        return set()

    variants = {raw}
    compact = _compact_token(raw)
    if compact:
        variants.add(compact)

    pieces = [piece.strip().lower() for piece in re.split(r"[\\/:#._\-\s]+", raw) if piece.strip()]
    if pieces:
        last_piece = pieces[-1]
        variants.add(last_piece)
        compact_last = _compact_token(last_piece)
        if compact_last:
            variants.add(compact_last)
    if len(pieces) >= 2:
        tail_pair = f"{pieces[-2]}-{pieces[-1]}"
        variants.add(tail_pair)
        compact_tail = _compact_token(tail_pair)
        if compact_tail:
            variants.add(compact_tail)

    return {item for item in variants if item}


def _coerce_scope_values(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    if isinstance(value, str):
        return [token.strip() for token in value.split(",") if token.strip()]
    return []


def _parse_machine_scope_key(scope_key: Any) -> Optional[tuple[str, str]]:
    raw = str(scope_key or "").strip()
    if not raw or "::" not in raw:
        return None
    area_id, machine_id = raw.split("::", 1)
    area = area_id.strip()
    machine = machine_id.strip()
    if not area or not machine:
        return None
    return area, machine


def _extract_workflow_scope(context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    ctx = context or {}
    workflow_scope = ctx.get("workflowScope") if isinstance(ctx.get("workflowScope"), dict) else {}

    selected_process_area_ids = _coerce_scope_values(
        ctx.get("workflowScopeProcessAreaIds") or workflow_scope.get("selectedProcessAreaIds")
    )
    selected_machine_ids = _coerce_scope_values(
        ctx.get("workflowScopeMachineIds") or workflow_scope.get("selectedMachineIds")
    )
    selected_machine_scope_keys = _coerce_scope_values(
        ctx.get("workflowScopeMachineScopeKeys") or workflow_scope.get("selectedMachineScopeKeys")
    )
    focused_machine_id = str(
        (ctx.get("workflowScopeFocusedMachineId") or workflow_scope.get("focusedMachineId") or "")
    ).strip() or None
    focused_machine_scope_key = str(
        (ctx.get("workflowScopeFocusedMachineScopeKey") or workflow_scope.get("focusedMachineScopeKey") or "")
    ).strip() or None

    process_area_tokens: set[str] = set()
    for area_id in selected_process_area_ids:
        process_area_tokens.update(_token_variants_for_process_area(area_id))

    machine_tokens: set[str] = set()
    for machine_id in selected_machine_ids:
        machine_tokens.update(_token_variants_for_machine(machine_id))

    scoped_machine_pairs: list[tuple[str, str]] = []
    for scope_key in selected_machine_scope_keys:
        parsed_pair = _parse_machine_scope_key(scope_key)
        if not parsed_pair:
            continue
        scoped_machine_pairs.append(parsed_pair)
        machine_tokens.update(_token_variants_for_machine(parsed_pair[1]))

    focused_machine_tokens = _token_variants_for_machine(focused_machine_id) if focused_machine_id else set()

    focused_pair = _parse_machine_scope_key(focused_machine_scope_key) if focused_machine_scope_key else None
    if focused_pair:
        focused_machine_tokens.update(_token_variants_for_machine(focused_pair[1]))

    deduped_pairs: list[tuple[str, str]] = []
    seen_pairs: set[tuple[str, str]] = set()
    for pair in scoped_machine_pairs:
        if pair in seen_pairs:
            continue
        seen_pairs.add(pair)
        deduped_pairs.append(pair)

    return {
        "selected_process_area_ids": selected_process_area_ids,
        "selected_machine_ids": selected_machine_ids,
        "selected_machine_scope_keys": selected_machine_scope_keys,
        "focused_machine_id": focused_machine_id,
        "focused_machine_scope_key": focused_machine_scope_key,
        "focused_machine_pair": focused_pair,
        "process_area_tokens": process_area_tokens,
        "machine_tokens": machine_tokens,
        "focused_machine_tokens": focused_machine_tokens,
        "scoped_machine_pairs": deduped_pairs,
        "has_selection": bool(selected_process_area_ids or selected_machine_ids or selected_machine_scope_keys),
    }


def _zone_matches_scope(zone_id: Any, process_area_tokens: set[str]) -> bool:
    if not process_area_tokens:
        return True
    return bool(_token_variants_for_process_area(zone_id) & process_area_tokens)


def _machine_matches_scope(machine_id: Any, machine_tokens: set[str]) -> bool:
    if not machine_tokens:
        return True
    return bool(_token_variants_for_machine(machine_id) & machine_tokens)


def _horizon_point_limit(horizon: Any) -> Optional[int]:
    horizon_key = _normalize_token(horizon)
    if horizon_key == "shift":
        return 8
    if horizon_key == "day":
        return 24
    if horizon_key == "week":
        return 56
    if horizon_key == "month":
        return 96
    return None


def _apply_horizon_to_forecast_payload(payload: Dict[str, Any], context: Optional[Dict[str, Any]]) -> None:
    forecast = payload.get("forecast")
    if not isinstance(forecast, dict):
        return

    points = forecast.get("points")
    if not isinstance(points, list) or not points:
        return

    limit = _horizon_point_limit((context or {}).get("horizon"))
    has_phased_series = any(isinstance(item, dict) and str(item.get("phase") or "").strip() for item in points)
    if has_phased_series:
        history, future, trimmed_points = trim_phased_forecast_points(points, limit)
        forecast["points"] = trimmed_points
        forecast["historyPoints"] = len(history)
        forecast["futurePoints"] = len(future)
        try:
            actual_values = [float(item.get("actual")) for item in history if item.get("actual") is not None]
            pred_values = [float(item.get("predicted")) for item in future if item.get("predicted") is not None]
            resid_values = [float(item.get("residual")) for item in trimmed_points if item.get("residual") is not None]
            forecast["avgActual"] = round((sum(actual_values) / max(len(actual_values), 1)) if actual_values else 0.0, 3)
            forecast["avgPredicted"] = round((sum(pred_values) / max(len(pred_values), 1)) if pred_values else 0.0, 3)
            forecast["avgResidual"] = round((sum(resid_values) / max(len(resid_values), 1)) if resid_values else 0.0, 3)
        except Exception:
            pass
        return

    if not limit or len(points) <= limit:
        return

    trimmed_points = points[-limit:]
    forecast["points"] = trimmed_points
    try:
        avg_actual = sum(float(item.get("actual") or 0.0) for item in trimmed_points) / max(len(trimmed_points), 1)
        avg_pred = sum(float(item.get("predicted") or 0.0) for item in trimmed_points) / max(len(trimmed_points), 1)
        avg_resid = sum(float(item.get("residual") or 0.0) for item in trimmed_points) / max(len(trimmed_points), 1)
        forecast["avgActual"] = round(avg_actual, 3)
        forecast["avgPredicted"] = round(avg_pred, 3)
        forecast["avgResidual"] = round(avg_resid, 3)
    except Exception:
        pass


def _sum_zone_throughput(zone_rows: List[Dict[str, Any]]) -> float:
    total = 0.0
    for row in zone_rows:
        try:
            total += float(row.get("throughput") or 0.0)
        except Exception:
            continue
    return total


def _apply_scope_aware_kpis(
    scoped_payload: Dict[str, Any],
    unscoped_payload: Dict[str, Any],
    *,
    scope_applied: bool,
    workflow_scope: Dict[str, Any],
    notes: List[str],
    meta: Dict[str, Any],
) -> None:
    kpis = [dict(item) for item in scoped_payload.get("kpis") or [] if isinstance(item, dict)]
    if not kpis:
        return

    throughput_kpi: Optional[Dict[str, Any]] = None
    for item in kpis:
        if str(item.get("id") or "").strip().lower() == "throughput":
            throughput_kpi = item
            break

    if throughput_kpi is None:
        scoped_payload["kpis"] = kpis
        return

    payload_meta = unscoped_payload.get("meta") or {}
    throughput_by_process_area_raw = payload_meta.get("throughput_by_process_area")
    throughput_by_machine_scope_raw = payload_meta.get("throughput_by_machine_scope")

    throughput_by_process_area: Dict[str, float] = {}
    if isinstance(throughput_by_process_area_raw, dict):
        for key, value in throughput_by_process_area_raw.items():
            try:
                throughput_by_process_area[str(key)] = float(value)
            except Exception:
                continue

    throughput_by_machine_scope: Dict[str, float] = {}
    if isinstance(throughput_by_machine_scope_raw, dict):
        for key, value in throughput_by_machine_scope_raw.items():
            try:
                throughput_by_machine_scope[str(key)] = float(value)
            except Exception:
                continue

    baseline_throughput = 0.0
    if throughput_by_process_area:
        baseline_throughput = sum(float(v) for v in throughput_by_process_area.values())
    if baseline_throughput <= 0:
        baseline_throughput = _sum_zone_throughput([
            dict(item)
            for item in (unscoped_payload.get("zoneStatus") or [])
            if isinstance(item, dict)
        ])

    scoped_throughput = 0.0
    scoped_value_mode = "zone_sum_fallback"

    selected_scope_keys = [
        str(item).strip()
        for item in (workflow_scope.get("selected_machine_scope_keys") or [])
        if str(item).strip()
    ]
    selected_area_ids = [
        str(item).strip()
        for item in (workflow_scope.get("selected_process_area_ids") or [])
        if str(item).strip()
    ]

    if selected_scope_keys and throughput_by_machine_scope:
        matched_scope_values = [
            throughput_by_machine_scope[key]
            for key in selected_scope_keys
            if key in throughput_by_machine_scope
        ]
        if matched_scope_values:
            scoped_throughput = sum(float(v) for v in matched_scope_values)
            scoped_value_mode = "machine_scope_sum"

    if scoped_throughput <= 0 and selected_area_ids and throughput_by_process_area:
        matched_area_values: List[float] = []
        matched_area_keys: set[str] = set()
        for selected_area in selected_area_ids:
            selected_tokens = _token_variants_for_process_area(selected_area)
            for area_key, value in throughput_by_process_area.items():
                if area_key in matched_area_keys:
                    continue
                if _token_variants_for_process_area(area_key) & selected_tokens:
                    matched_area_values.append(float(value))
                    matched_area_keys.add(area_key)
        if matched_area_values:
            scoped_throughput = sum(matched_area_values)
            scoped_value_mode = "process_area_sum"

    if scoped_throughput <= 0:
        scoped_throughput = _sum_zone_throughput([
            dict(item)
            for item in (scoped_payload.get("zoneStatus") or [])
            if isinstance(item, dict)
        ])

    if scoped_throughput > 0:
        throughput_kpi["value"] = float(round(scoped_throughput, 0))
        throughput_kpi["unit"] = "units/hr"
        if scope_applied and baseline_throughput > 0:
            throughput_kpi["deltaValue"] = float(round(scoped_throughput - baseline_throughput, 0))
            throughput_kpi["deltaLabel"] = "vs full-run throughput"
            meta["workflow_scope_throughput_mode"] = scoped_value_mode
        else:
            throughput_kpi["deltaValue"] = 0.0
            throughput_kpi["deltaLabel"] = ""
            meta["workflow_scope_throughput_mode"] = scoped_value_mode
    else:
        meta["workflow_scope_throughput_mode"] = "run_level_fallback"
        throughput_kpi["deltaValue"] = 0.0
        throughput_kpi["deltaLabel"] = ""
        if scope_applied:
            notes.append("Throughput remains run-level because scoped throughput is unavailable.")

    scoped_payload["kpis"] = kpis


def apply_context_filters_to_dashboard_payload(payload: Dict[str, Any], context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Apply workflow scope and horizon constraints to non-GenAI dashboard payloads."""
    scoped_payload = dict(payload or {})
    scoped_payload["kpis"] = list(payload.get("kpis") or []) if isinstance(payload.get("kpis"), list) else []
    scoped_payload["zoneStatus"] = [dict(item) for item in (payload.get("zoneStatus") or []) if isinstance(item, dict)]
    scoped_payload["maintenance"] = [dict(item) for item in (payload.get("maintenance") or []) if isinstance(item, dict)]
    if isinstance(payload.get("insight"), dict):
        scoped_payload["insight"] = dict(payload.get("insight") or {})
    if isinstance(payload.get("forecast"), dict):
        scoped_payload["forecast"] = dict(payload.get("forecast") or {})

    _apply_horizon_to_forecast_payload(scoped_payload, context)

    meta = dict(scoped_payload.get("meta") or {})
    workflow_scope = _extract_workflow_scope(context)
    meta["workflow_scope_selected_process_areas"] = workflow_scope["selected_process_area_ids"]
    meta["workflow_scope_selected_machines"] = workflow_scope["selected_machine_ids"]
    meta["workflow_scope_selected_machine_scope_keys"] = workflow_scope["selected_machine_scope_keys"]
    meta["workflow_scope_focused_machine"] = workflow_scope["focused_machine_id"]
    meta["workflow_scope_focused_machine_scope_key"] = workflow_scope["focused_machine_scope_key"]

    if not workflow_scope["has_selection"]:
        meta["workflow_scope_applied"] = False
        scoped_payload["meta"] = meta
        return scoped_payload

    process_area_tokens = set(workflow_scope["process_area_tokens"])
    machine_tokens = set(workflow_scope["machine_tokens"])
    scoped_machine_pairs = workflow_scope.get("scoped_machine_pairs") or []
    selected_scope_area_tokens: set[str] = set()
    for selected_area_id, _ in scoped_machine_pairs:
        selected_scope_area_tokens.update(_token_variants_for_process_area(selected_area_id))

    throughput_by_machine_scope_raw = meta.get("throughput_by_machine_scope")
    throughput_by_machine_scope: Dict[str, float] = {}
    if isinstance(throughput_by_machine_scope_raw, dict):
        for key, value in throughput_by_machine_scope_raw.items():
            try:
                throughput_by_machine_scope[str(key)] = float(value)
            except Exception:
                continue

    effective_process_area_tokens = set(process_area_tokens)
    if not effective_process_area_tokens and selected_scope_area_tokens:
        effective_process_area_tokens = set(selected_scope_area_tokens)

    def _matches_scoped_pair(zone_id: Any, asset_id: Any) -> bool:
        if not scoped_machine_pairs:
            return False
        for selected_area_id, selected_machine_id in scoped_machine_pairs:
            if not _zone_matches_scope(zone_id, _token_variants_for_process_area(selected_area_id)):
                continue
            if _machine_matches_scope(asset_id, _token_variants_for_machine(selected_machine_id)):
                return True
        return False

    zones = [dict(item) for item in scoped_payload.get("zoneStatus") or [] if isinstance(item, dict)]
    maintenance = [dict(item) for item in scoped_payload.get("maintenance") or [] if isinstance(item, dict)]

    available_zone_ids = sorted({str(item.get("zoneId")) for item in zones + maintenance if item.get("zoneId") is not None})
    available_asset_ids = sorted({str(item.get("assetId")) for item in maintenance if item.get("assetId") is not None})

    available_zone_tokens: set[str] = set()
    for zone_id in available_zone_ids:
        available_zone_tokens.update(_token_variants_for_process_area(zone_id))

    available_machine_tokens: set[str] = set()
    for asset_id in available_asset_ids:
        available_machine_tokens.update(_token_variants_for_machine(asset_id))

    unmatched_process_area_ids = [
        area_id
        for area_id in workflow_scope["selected_process_area_ids"]
        if not (_token_variants_for_process_area(area_id) & available_zone_tokens)
    ]
    unmatched_machine_ids = [
        machine_id
        for machine_id in workflow_scope["selected_machine_ids"]
        if not (_token_variants_for_machine(machine_id) & available_machine_tokens)
    ]
    unmatched_machine_scope_keys: List[str] = []
    for scope_key in workflow_scope["selected_machine_scope_keys"]:
        parsed = _parse_machine_scope_key(scope_key)
        if not parsed:
            unmatched_machine_scope_keys.append(scope_key)
            continue
        if scope_key in throughput_by_machine_scope:
            continue
        area_id, machine_id = parsed
        has_match = any(
            _zone_matches_scope(item.get("zoneId"), _token_variants_for_process_area(area_id))
            and _machine_matches_scope(item.get("assetId"), _token_variants_for_machine(machine_id))
            for item in maintenance
        )
        if not has_match:
            unmatched_machine_scope_keys.append(scope_key)

    area_filter_applicable = bool(effective_process_area_tokens) and any(
        _zone_matches_scope(item.get("zoneId"), effective_process_area_tokens) for item in zones + maintenance
    )
    pair_filter_requested = bool(scoped_machine_pairs)
    pair_filter_applied_by_throughput = pair_filter_requested and any(
        scope_key in throughput_by_machine_scope
        for scope_key in workflow_scope["selected_machine_scope_keys"]
    )
    pair_filter_applicable = pair_filter_requested and (
        pair_filter_applied_by_throughput
        or any(_matches_scoped_pair(item.get("zoneId"), item.get("assetId")) for item in maintenance)
    )
    machine_filter_applicable = (not pair_filter_requested) and bool(machine_tokens) and any(
        _machine_matches_scope(item.get("assetId"), machine_tokens) for item in maintenance
    )
    machine_constraint_applied = pair_filter_applicable or machine_filter_applicable

    notes: List[str] = []
    if process_area_tokens and not area_filter_applicable:
        notes.append("Selected process areas could not be mapped to run outputs; area filtering was not applied.")
    if pair_filter_requested and not pair_filter_applicable:
        notes.append("Selected machine entries could not be mapped to area-asset pairs in run outputs; pair filtering was not applied.")
    elif machine_tokens and not machine_filter_applicable:
        notes.append("Selected machines could not be mapped to maintenance assets; machine filtering was not applied.")

    if pair_filter_requested and pair_filter_applicable:
        filtered_maintenance = [
            row for row in maintenance
            if (not area_filter_applicable or _zone_matches_scope(row.get("zoneId"), effective_process_area_tokens))
            and _matches_scoped_pair(row.get("zoneId"), row.get("assetId"))
        ]
    elif pair_filter_requested:
        filtered_maintenance = [
            row for row in maintenance
            if not area_filter_applicable or _zone_matches_scope(row.get("zoneId"), effective_process_area_tokens)
        ]
    else:
        filtered_maintenance = [
            row for row in maintenance
            if (not area_filter_applicable or _zone_matches_scope(row.get("zoneId"), effective_process_area_tokens))
            and (not machine_filter_applicable or _machine_matches_scope(row.get("assetId"), machine_tokens))
        ]

    machine_zone_tokens: set[str] = set()
    if machine_constraint_applied:
        for row in filtered_maintenance:
            machine_zone_tokens.update(_token_variants_for_process_area(row.get("zoneId")))
        if not machine_zone_tokens and selected_scope_area_tokens:
            machine_zone_tokens.update(selected_scope_area_tokens)

    filtered_zones: List[Dict[str, Any]] = []
    for zone in zones:
        if area_filter_applicable and not _zone_matches_scope(zone.get("zoneId"), effective_process_area_tokens):
            continue
        if machine_constraint_applied:
            zone_tokens = _token_variants_for_process_area(zone.get("zoneId"))
            if not machine_zone_tokens or not (zone_tokens & machine_zone_tokens):
                continue
        filtered_zones.append(zone)

    scope_narrowed = (
        (area_filter_applicable and len(filtered_zones) < len(zones))
        or (machine_constraint_applied and len(filtered_maintenance) < len(maintenance))
    )
    scope_applied = area_filter_applicable or machine_constraint_applied

    scoped_payload["zoneStatus"] = filtered_zones
    scoped_payload["maintenance"] = filtered_maintenance

    _apply_scope_aware_kpis(
        scoped_payload,
        payload,
        scope_applied=scope_applied,
        workflow_scope=workflow_scope,
        notes=notes,
        meta=meta,
    )

    if scope_narrowed:
        meta["workflow_scope_kpis_mode"] = "run_level_aggregate_unscoped"
        meta["workflow_scope_forecast_mode"] = "run_level_aggregate_unscoped"
        notes.append("KPI and forecast panels remain run-level aggregates when scoped series-level rollups are unavailable.")
    else:
        meta["workflow_scope_kpis_mode"] = "run_level_aggregate"
        meta["workflow_scope_forecast_mode"] = "run_level_aggregate"

    if isinstance(scoped_payload.get("insight"), dict):
        insight_zone_id = scoped_payload["insight"].get("zoneId")
        insight_zone_in_scope = any(
            _zone_matches_scope(insight_zone_id, _token_variants_for_process_area(zone.get("zoneId")))
            for zone in filtered_zones
        ) if filtered_zones else False

        if scope_applied and filtered_zones and not insight_zone_in_scope:
            scoped_payload["insight"] = _unavailable_insight(
                context,
                reason="insight_zone_out_of_scope",
            ).model_dump()
        elif scope_applied and not filtered_zones:
            scoped_payload["insight"] = _unavailable_insight(
                context,
                reason="no_scoped_zone_results",
            ).model_dump()

    meta["workflow_scope_applied"] = scope_applied
    meta["workflow_scope_narrowed"] = scope_narrowed
    meta["workflow_scope_zone_count"] = len(filtered_zones)
    meta["workflow_scope_maintenance_count"] = len(filtered_maintenance)
    meta["workflow_scope_available_zone_ids"] = available_zone_ids
    meta["workflow_scope_available_asset_ids"] = available_asset_ids
    meta["workflow_scope_unmatched_process_areas"] = unmatched_process_area_ids
    meta["workflow_scope_unmatched_machines"] = unmatched_machine_ids
    meta["workflow_scope_unmatched_machine_scope_keys"] = unmatched_machine_scope_keys
    meta["workflow_scope_pair_filter_requested"] = pair_filter_requested
    meta["workflow_scope_pair_filter_applied"] = pair_filter_applicable
    meta["workflow_scope_machine_filter_applied"] = machine_filter_applicable
    gap_meta = meta.get("telemetry_signal_gaps") if isinstance(meta.get("telemetry_signal_gaps"), dict) else {}
    read_scope = [str(item).strip() for item in (gap_meta.get("machineScope") or []) if str(item).strip()]
    requested_ids = [str(item).strip() for item in workflow_scope["selected_machine_ids"] if str(item).strip()]
    if read_scope and set(read_scope) == set(requested_ids):
        notes = [note for note in notes if "pair filtering was not applied" not in note]
        notes.append("Timescale read was limited to the selected machines.")

    if notes:
        meta["workflow_scope_notes"] = notes

    scoped_payload["meta"] = meta
    return scoped_payload


def _coerce_float(value: Any) -> Optional[float]:
    try:
        result = float(value)
    except Exception:
        return None
    return result if result == result else None


def _parse_iso_timestamp(value: Any) -> Optional[datetime]:
    text = str(value or "").strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except Exception:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _zone_label(zone: Dict[str, Any]) -> str:
    zone_name = str(zone.get("zoneName") or "").strip()
    if zone_name:
        cleaned = re.sub(r"\s*[-|:]\s*(live telemetry.*|heuristic.*|status.*)$", "", zone_name, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        if cleaned:
            return cleaned
    zone_id = str(zone.get("zoneId") or "").strip()
    if zone_id:
        return f"Process Area {zone_id}"
    return "Process area"


def _friendly_asset_label(value: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return "equipment"
    if raw.isdigit():
        return f"Machine {raw}"
    if _compact_token(raw).isdigit():
        return f"Machine {_compact_token(raw)}"
    return raw


def _operator_status_phrase(status: Any, severity: Any) -> str:
    severity_value = _normalize_token(severity)
    if severity_value in {"critical", "high"}:
        return "needs immediate attention"
    if severity_value == "medium":
        return "needs closer monitoring"
    if severity_value == "low":
        return "is operating normally"
    status_text = _safe_summary_text(status).lower()
    return status_text or "is in an unknown state"


def _match_zone_by_area_id(zones: List[Dict[str, Any]], area_id: Any) -> Optional[Dict[str, Any]]:
    tokens = _token_variants_for_process_area(area_id)
    if not tokens:
        return None
    for zone in zones:
        if _token_variants_for_process_area(zone.get("zoneId")) & tokens:
            return zone
    return None


def _match_maintenance_for_zone(maintenance: List[Dict[str, Any]], zone_id: Any) -> List[Dict[str, Any]]:
    zone_tokens = _token_variants_for_process_area(zone_id)
    if not zone_tokens:
        return []
    return [
        row
        for row in maintenance
        if _token_variants_for_process_area(row.get("zoneId")) & zone_tokens
    ]


def _source_mode(insight: Dict[str, Any], has_zone_data: bool, has_maintenance: bool) -> str:
    model_used = _normalize_token(insight.get("modelUsed"))
    if model_used in {"", "unavailable", "disabled"}:
        if has_zone_data or has_maintenance:
            return "heuristic"
        return "unavailable"
    if model_used in {"live_influx_if", "influx_if"}:
        return "model_based"
    if model_used in {"live_heuristic", "heuristic"}:
        return "heuristic"
    if has_zone_data and has_maintenance:
        return "mixed"
    return "model_based"


def _safe_summary_text(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    return re.sub(r"\s+", " ", text)


def _sorted_maintenance_for_priority(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    def _score(item: Dict[str, Any]) -> float:
        risk = _coerce_float(item.get("riskScore"))
        health = _coerce_float(item.get("healthIndex"))
        risk_component = risk if risk is not None else 0.0
        health_component = (1.0 - health) if health is not None else 0.0
        return risk_component + max(health_component, 0.0)

    return sorted(rows, key=_score, reverse=True)


def enrich_dashboard_payload_for_rca(payload: Dict[str, Any], context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """
    Build a non-breaking RCA-friendly metadata shape using existing dashboard fields.
    This intentionally does not introduce a new RCA model pipeline.
    """
    enriched_payload = dict(payload or {})
    meta = dict(enriched_payload.get("meta") or {})

    zones = [dict(item) for item in (enriched_payload.get("zoneStatus") or []) if isinstance(item, dict)]
    maintenance = [dict(item) for item in (enriched_payload.get("maintenance") or []) if isinstance(item, dict)]
    insight = dict(enriched_payload.get("insight") or {}) if isinstance(enriched_payload.get("insight"), dict) else {}
    forecast = dict(enriched_payload.get("forecast") or {}) if isinstance(enriched_payload.get("forecast"), dict) else {}

    workflow_scope = _extract_workflow_scope(context)
    selected_area_id: Optional[str] = None
    focused_pair = workflow_scope.get("focused_machine_pair")
    if isinstance(focused_pair, tuple) and focused_pair and focused_pair[0]:
        selected_area_id = str(focused_pair[0])
    elif workflow_scope.get("selected_process_area_ids"):
        selected_area_id = str(workflow_scope["selected_process_area_ids"][0])

    selected_zone = _match_zone_by_area_id(zones, selected_area_id) if selected_area_id else None
    if selected_zone is None and zones and not selected_area_id:
        selected_zone = dict(zones[0])
        selected_area_id = str(selected_zone.get("zoneId") or selected_area_id or "")

    selected_label = _zone_label(selected_zone or {"zoneId": selected_area_id})
    selected_zone_id = str((selected_zone or {}).get("zoneId") or selected_area_id or "")
    selected_status = str((selected_zone or {}).get("statusLabel") or "unknown")
    selected_severity = str((selected_zone or {}).get("severity") or "unknown")

    matching_maintenance = _sorted_maintenance_for_priority(_match_maintenance_for_zone(maintenance, selected_zone_id))

    insight_zone_id = str(insight.get("zoneId") or "").strip()
    insight_zone_match = bool(
        selected_zone_id
        and insight_zone_id
        and (_token_variants_for_process_area(selected_zone_id) & _token_variants_for_process_area(insight_zone_id))
    )
    insight_is_run_level = bool(insight) and not insight_zone_match

    last_updated_candidates = [
        _parse_iso_timestamp((selected_zone or {}).get("updatedAt")),
        _parse_iso_timestamp(insight.get("timestampUtc")),
    ]
    forecast_points = forecast.get("points") if isinstance(forecast.get("points"), list) else []
    if forecast_points:
        last_updated_candidates.append(_parse_iso_timestamp(forecast_points[-1].get("ts")))
    last_updated = max((item for item in last_updated_candidates if item is not None), default=None)

    operator_summary_parts: List[str] = []
    if selected_zone:
        operator_summary_parts.append(f"{selected_label} {_operator_status_phrase(selected_status, selected_severity)}.")
    else:
        operator_summary_parts.append("No process area telemetry is available for the current scope.")

    insight_summary = _safe_summary_text(insight.get("summary"))
    if insight_summary:
        if insight_is_run_level:
            operator_summary_parts.append(
                "The available AI summary is run-level, so it may not be specific to this selected process area."
            )
        operator_summary_parts.append(insight_summary)

    forecast_summary = _safe_summary_text(forecast.get("summary"))
    if forecast_summary:
        operator_summary_parts.append(f"Trend outlook: {forecast_summary}")

    operator_summary = " ".join(part for part in operator_summary_parts if part).strip()

    contributing_signals: List[Dict[str, Any]] = []
    if selected_zone:
        alerts_count = int(_coerce_float(selected_zone.get("alertsCount")) or 0)
        severity_lower = selected_severity.lower()
        if severity_lower in {"critical", "high"}:
            contributing_signals.append({
                "title": "Elevated area risk",
                "detail": "The selected process area is currently in a high-risk state.",
                "scope": "area",
            })
        if alerts_count > 0:
            contributing_signals.append({
                "title": "Recent alerts in this area",
                "detail": f"{alerts_count} alerts were reported recently for this process area.",
                "scope": "area",
            })

    if insight_summary:
        contributing_signals.append({
            "title": "AI operating pattern signal",
            "detail": insight_summary,
            "scope": "run" if insight_is_run_level else "area",
        })

    if matching_maintenance:
        top_asset = matching_maintenance[0]
        asset_name = _friendly_asset_label(top_asset.get("assetName") or top_asset.get("assetId") or "priority equipment")
        risk_value = _coerce_float(top_asset.get("riskScore"))
        if risk_value is not None:
            contributing_signals.append({
                "title": "Equipment health risk",
                "detail": f"{asset_name} is showing elevated equipment risk ({round(risk_value * 100, 1)}%).",
                "scope": "area",
            })
        else:
            contributing_signals.append({
                "title": "Equipment health attention",
                "detail": f"{asset_name} has maintenance attention flags for this area.",
                "scope": "area",
            })

    evidence: List[Dict[str, Any]] = []
    if selected_zone:
        evidence.append({
            "label": "Current operating state",
            "value": f"{selected_status} ({selected_severity})",
            "whyItMatters": "This gives the fastest snapshot of current operating stability for the area.",
            "scope": "area",
        })
        alerts_count = int(_coerce_float(selected_zone.get("alertsCount")) or 0)
        evidence.append({
            "label": "Recent alert count",
            "value": str(alerts_count),
            "whyItMatters": "More alerts usually indicate recurring instability that needs inspection.",
            "scope": "area",
        })

    actual = _coerce_float(insight.get("actual"))
    predicted = _coerce_float(insight.get("predicted"))
    residual = _coerce_float(insight.get("residual"))
    if actual is not None and predicted is not None and residual is not None:
        evidence.append({
            "label": "Observed vs expected output",
            "value": f"{actual:.2f} observed vs {predicted:.2f} expected (gap {residual:+.2f})",
            "whyItMatters": "A larger gap indicates behavior drift that can impact quality or throughput.",
            "scope": "run" if insight_is_run_level else "area",
        })

    for row in matching_maintenance[:2]:
        asset_name = _friendly_asset_label(row.get("assetName") or row.get("assetId") or "equipment")
        recommendation = _safe_summary_text(row.get("recommendation")) or "Inspect this equipment for wear and calibration drift."
        evidence.append({
            "label": f"Maintenance check for {asset_name}",
            "value": recommendation,
            "whyItMatters": "Maintenance flags indicate likely operational contributors in this area.",
            "scope": "area",
        })

    next_checks: List[str] = []
    for row in matching_maintenance[:3]:
        recommendation = _safe_summary_text(row.get("recommendation"))
        if recommendation:
            next_checks.append(recommendation)
    if not next_checks and selected_zone:
        next_checks.append("Verify sensors and machine setup in the selected process area, then re-check after the next cycle.")
    if insight_is_run_level:
        next_checks.append("Treat AI summary as run-level context and verify local conditions before acting on it as area-specific.")

    selector_areas: List[Dict[str, Any]] = []
    for zone in zones:
        selector_areas.append({
            "areaId": str(zone.get("zoneId") or ""),
            "areaLabel": _zone_label(zone),
            "status": str(zone.get("statusLabel") or "unknown"),
            "severity": str(zone.get("severity") or "unknown"),
            "alertsCount": int(_coerce_float(zone.get("alertsCount")) or 0),
            "lastUpdatedUtc": str(zone.get("updatedAt") or ""),
        })

    source_mode = _source_mode(insight, bool(zones), bool(maintenance))
    unavailable_reasons: List[str] = []
    if not zones:
        unavailable_reasons.append("no_process_areas")
    selected_area_has_direct_evidence = bool(selected_zone or matching_maintenance)
    if not selected_area_has_direct_evidence:
        unavailable_reasons.append("no_evidence_for_selected_area")
    if _normalize_token(insight.get("modelUsed")) == "unavailable":
        unavailable_reasons.append("insight_unavailable_for_current_scope")
    if bool(meta.get("workflow_scope_applied")) and not zones:
        unavailable_reasons.append("selected_scope_too_narrow")
    if not zones:
        unavailable_reasons.append("telemetry_unavailable")
    elif str((selected_zone or {}).get("source") or "").strip().lower() in {"unavailable", "none"}:
        unavailable_reasons.append("telemetry_unavailable")

    rca_meta = {
        "version": "v1",
        "generatedAtUtc": _now_utc_iso(),
        "selectedArea": {
            "areaId": selected_zone_id,
            "areaLabel": selected_label,
            "status": selected_status,
            "severity": selected_severity,
            "lastUpdatedUtc": last_updated.isoformat() if last_updated else "",
        },
        "selectorAreas": selector_areas,
        "operatorSummary": operator_summary,
        "contributingSignals": contributing_signals,
        "evidence": evidence,
        "nextChecks": next_checks,
        "freshness": {
            "isRunLevelInsight": insight_is_run_level,
            "lastUpdatedUtc": last_updated.isoformat() if last_updated else "",
        },
        "sourceClassification": source_mode,
        "availability": {
            "state": "unavailable" if unavailable_reasons else "available",
            "reasons": unavailable_reasons,
        },
        "technicalDetails": {
            "selectedZoneId": selected_zone_id,
            "insightZoneId": insight_zone_id,
            "insightModelUsed": str(insight.get("modelUsed") or ""),
            "workflowScopeApplied": bool(meta.get("workflow_scope_applied")),
            "workflowScopeNotes": list(meta.get("workflow_scope_notes") or []),
        },
    }

    meta["rca"] = rca_meta
    enriched_payload["meta"] = meta
    return enriched_payload


def _humanize_unavailable_reason(reason: Optional[str]) -> str:
    raw = str(reason or "").strip()
    if not raw:
        return "No computed results are available for the selected run and scope."

    normalized = raw.lower()

    if "no_rows_after_scope_validation" in normalized or "empty_query_result" in normalized:
        return (
            "No telemetry rows matched the selected tenant, plant, SKU scope, and time window. "
            "Try widening the time window, loosening the SKU filter, or choosing a plant with live telemetry."
        )
    if "no_telemetry_rows_in_window" in normalized:
        return (
            "No live telemetry rows were found in the selected time window. "
            "Try a wider historical window or a plant with active telemetry."
        )
    if "no_valid_rows_after_normalization" in normalized:
        return (
            "Telemetry was found, but none of the rows passed validation for this run. "
            "Check required fields such as timestamps, sensor values, and scope columns."
        )
    if normalized in {"queued", "running"}:
        return "Run compute is still in progress. Results will appear on this page when the job finishes."
    if normalized.startswith("invalid_time_window"):
        return "The selected time window is invalid. Please choose a start time that is earlier than the end time."
    if normalized.startswith("context_missing_fields"):
        return "The run context is incomplete. Please reselect the tenant, plant, stream, and time window."
    if normalized.startswith("context_unavailable"):
        return "The saved run context could not be loaded. Please recreate the run and try again."
    if "spark_materializer_missing" in normalized:
        return "The Spark materialization pipeline is not available in this environment."
    if "pyspark_missing" in normalized:
        return "Spark dependencies are missing in this environment, so the scoped data pipeline could not run."
    if normalized.startswith("timescale_unavailable_after_save"):
        return (
            "Configuration was saved, but TimescaleDB was unreachable when compute started. "
            "The saved setup is still here — retry when Timescale is available."
        )
    if normalized.startswith("spark_resource_exhausted"):
        return (
            "Spark ran out of memory (Java heap) while materializing this window. "
            "Try a shorter time window or fewer machines; the saved setup is still here."
        )
    if normalized.startswith("spark_materialization_failed"):
        return (
            "The scoped Spark materialization step failed for this run. "
            "Please verify that the selected scope has live data and that the Spark pipeline is healthy."
        )
    if normalized.startswith("spark_materialized_layers_unavailable"):
        return "The Spark pipeline did not produce the scoped Bronze, Silver, and Gold layers needed for this run."
    if normalized.startswith("influx_unavailable") or normalized.startswith("influx_query_failed"):
        return "The live telemetry query failed. This run did not switch to another database."
    if normalized.startswith("invalid_sku_mode"):
        return "The selected SKU mode is invalid for this run context."

    return raw


def _unavailable_insight(context: Optional[Dict[str, Any]] = None, reason: Optional[str] = None) -> InsightResponse:
    _ = context
    message = "AI insight is unavailable for the selected run and scope."
    human_reason = _humanize_unavailable_reason(reason)
    if human_reason:
        message = f"{message} {human_reason}"
    return InsightResponse(
        zoneId="n/a",
        zoneName="Unavailable",
        timestampUtc=_now_utc_iso(),
        summary=message,
        actual=0.0,
        predicted=0.0,
        residual=0.0,
        regime="UNAVAILABLE",
        anomalyScore=0.0,
        threshold=0.0,
        isAnomaly=False,
        confidenceScore=0.0,
        evidenceUsed=[],
        modelUsed="UNAVAILABLE",
        policyProfile="unavailable",
        dqi=0.0,
    )


def _unavailable_forecast(context: Optional[Dict[str, Any]] = None, reason: Optional[str] = None) -> ForecastResponse:
    _ = context
    summary = "Not enough recent plant data to forecast. Choose a larger time window or run the model again."
    human_reason = _humanize_unavailable_reason(reason)
    if human_reason:
        summary = "Forecast could not be loaded. Check the selected plant/time window and try again."
    return ForecastResponse(
        points=[],
        summary=summary,
        metricLabel="Throughput forecast",
        unit="units/hr",
        avgActual=0.0,
        avgPredicted=0.0,
        avgResidual=0.0,
        trend="uncertain",
        horizonLabel="selected horizon",
        confidenceScore=0.0,
    )


def _kpi_snapshot_from_payload(payload: Dict[str, Any]) -> Dict[str, float]:
    out: Dict[str, float] = {}
    for item in payload.get("kpis") or []:
        if not isinstance(item, dict):
            continue
        key = str(item.get("id") or "").strip()
        if not key:
            continue
        try:
            out[key] = float(item.get("value") or 0.0)
        except Exception:
            out[key] = 0.0
    return out


def _operator_kpi_row(item: Dict[str, Any]) -> Dict[str, Any]:
    row = dict(item or {})
    kpi_id = str(row.get("id") or "").strip().lower()
    labels = {
        "oee": "Overall Equipment Effectiveness",
        "throughput": "Throughput",
        "downtime": "Downtime",
        "quality-yield": "Quality Yield",
        "quality_yield": "Quality Yield",
    }
    if kpi_id in labels:
        row["label"] = labels[kpi_id]
    else:
        row["label"] = str(row.get("label") or "KPI").replace("Proxy ", "").replace("proxy ", "").strip()
    delta_label = str(row.get("deltaLabel") or "").strip()
    if delta_label and any(token in delta_label.lower() for token in ("proxy", "gold", "bucket", "model")):
        row["deltaLabel"] = "Estimated from available plant data."
    return row


def _sanitize_operator_kpis(payload: Dict[str, Any]) -> Dict[str, Any]:
    if isinstance(payload.get("kpis"), list):
        payload = dict(payload)
        payload["kpis"] = [_operator_kpi_row(item) for item in payload.get("kpis") or [] if isinstance(item, dict)]
    return payload


def _emit_vcpps_debug(message: str) -> None:
    logger.warning(message)
    print(message)


def _safe_sql_literal(value: str) -> str:
    return (value or "").replace("'", "''")


def _sql_timestamp_literal(value: str) -> Optional[str]:
    text = str(value or "").strip()
    if not text:
        return None
    parsed = _parse_iso_timestamp(text)
    if parsed is None:
        return None
    # Use RFC3339 literal accepted by Influx SQL engine.
    return parsed.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _zone_id_from_process_area(pa: str) -> str:
    text = str(pa or "").strip()
    if text.upper().startswith("P") and text[1:].isdigit():
        return text[1:]
    return text or "unknown"


def _zone_severity_heuristic(z_score: float, recency_seconds: float) -> str:
    """
    Workstream A heuristic severity only.
    This is intentionally not the final model/DQI severity pipeline.
    """
    if recency_seconds >= 600 or z_score >= 3.0:
        return "critical"
    if recency_seconds >= 180 or z_score >= 2.0:
        return "high"
    if recency_seconds >= 90 or z_score >= 1.2:
        return "medium"
    return "low"


def _query_influx_zone_rows(
    vcpps_id: str,
    lookback_minutes: int,
    *,
    time_window_start_utc: Optional[str] = None,
    time_window_end_utc: Optional[str] = None,
    tenant_hint: Optional[str] = None,
) -> Optional[pd.DataFrame]:
    from .telemetry_adapter import query_sensor_telemetry

    logger.warning(
        "Zone status debug: querying vcppsId=%s tenant_hint=%s lookback_minutes=%s",
        vcpps_id,
        tenant_hint or "",
        lookback_minutes,
    )
    df, meta = query_sensor_telemetry(
        vcpps_id,
        tenant_hint=tenant_hint,
        lookback_minutes=lookback_minutes,
        time_window_start_utc=time_window_start_utc,
        time_window_end_utc=time_window_end_utc,
        signal_type="sensor",
    )
    logger.warning(
        "Zone status debug: source=%s schema=%s detail=%s rows=%s",
        meta.get("source"),
        meta.get("schema"),
        meta.get("detail"),
        meta.get("rowCount"),
    )
    if df is None or df.empty:
        return None
    keep = [col for col in ["time", "pa", "machine", "machineName", "sensor", "value"] if col in df.columns]
    return df[keep] if keep else df


def _build_live_influx_zone_status(context: Optional[Dict[str, Any]] = None) -> Optional[List[ZoneCard]]:
    logger.warning("Zone status debug: request context keys=%s", sorted((context or {}).keys()))
    logger.warning("Zone status debug: context.vcppsId=%s", (context or {}).get("vcppsId"))
    requested_vcpps = str((context or {}).get("vcppsId") or os.getenv("INFLUX_ACTIVE_VCPPS_ID") or "").strip()
    if not requested_vcpps:
        logger.warning("Zone status fallback reason: no vcppsId in context or INFLUX_ACTIVE_VCPPS_ID")
        return None

    tenant_hint = str(
        (context or {}).get("tenantId")
        or (context or {}).get("tenant")
        or (context or {}).get("companyId")
        or ""
    ).strip() or None
    lookback_minutes = int(os.getenv("INFLUX_ZONE_LOOKBACK_MINUTES", "60"))
    from .telemetry_adapter import telemetry_backend
    from .telemetry_source import source_fields_for_backend

    source, provider = source_fields_for_backend(telemetry_backend())
    frame = _query_influx_zone_rows(requested_vcpps, lookback_minutes, tenant_hint=tenant_hint)
    if frame is None or frame.empty:
        logger.warning("Zone status fallback reason: no usable rows returned from telemetry query")
        return None

    required = {"time", "pa", "value"}
    if not required.issubset(set(frame.columns)):
        logger.warning("Zone status fallback reason: live query missing required columns; got=%s", list(frame.columns))
        return None

    frame["time"] = pd.to_datetime(frame["time"], utc=True, errors="coerce")
    frame["value"] = pd.to_numeric(frame["value"], errors="coerce")
    frame = frame.dropna(subset=["time", "pa", "value"])
    if frame.empty:
        logger.warning("Zone status fallback reason: live frame empty after type normalization")
        return None

    now_utc = pd.Timestamp.now(tz="UTC")
    cards: List[ZoneCard] = []

    for pa, group in frame.groupby("pa"):
        zone_df = group.sort_values("time")
        latest = zone_df.iloc[-1]

        latest_time = latest["time"]
        latest_value = float(latest["value"])
        baseline_avg = float(zone_df["value"].mean())
        baseline_std = float(zone_df["value"].std(ddof=0))
        if baseline_std <= 1e-9:
            z_score = 0.0
        else:
            z_score = abs((latest_value - baseline_avg) / baseline_std)

        diffs = zone_df["time"].diff().dropna().dt.total_seconds()
        cadence_seconds = float(diffs.median()) if not diffs.empty else None
        recency_seconds = float((now_utc - latest_time).total_seconds())
        severity = _zone_severity_heuristic(z_score, recency_seconds)

        status_label = {
            "low": "Live telemetry normal (heuristic)",
            "medium": "Moderate live deviation (heuristic)",
            "high": "High live deviation (heuristic)",
            "critical": "Critical live deviation or stale telemetry (heuristic)",
        }[severity]

        alerts_count = {"low": 0, "medium": 1, "high": 2, "critical": 3}[severity]
        zone_id = _zone_id_from_process_area(str(pa))

        row_count = int(len(zone_df))
        rows_per_hour = int(round(row_count * (60.0 / max(float(lookback_minutes), 1.0))))

        bullets = [
            f"Source: {provider} ({requested_vcpps})",
            f"Latest value: {latest_value:.3f}",
            f"Baseline avg/std: {baseline_avg:.3f} / {baseline_std:.3f}",
            f"z-score: {z_score:.2f}, recency: {int(recency_seconds)}s, cadence: {cadence_seconds:.2f}s" if cadence_seconds is not None else f"z-score: {z_score:.2f}, recency: {int(recency_seconds)}s",
        ]

        alerts: Optional[List[ZoneAlert]] = None
        if alerts_count > 0:
            alerts = [
                ZoneAlert(
                    alertId=f"zone-{zone_id}-heuristic",
                    severity=severity,
                    message=(
                        "Live telemetry heuristic triggered. "
                        f"z-score={z_score:.2f}, recency={int(recency_seconds)}s. "
                        "This is not final ML/DQI severity."
                    ),
                    timestampUtc=latest_time.isoformat(),
                )
            ]

        cards.append(
            ZoneCard(
                zoneId=zone_id,
                zoneName=f"Process Area {pa}",
                statusLabel=status_label,
                severity=severity,
                source=source,
                alertsCount=alerts_count,
                bullets=bullets,
                updatedAt=latest_time.isoformat(),
                throughput=max(rows_per_hour, 0),
                alerts=alerts,
            )
        )

    if not cards:
        logger.warning("Zone status fallback reason: live query produced no process-area cards")
        return None

    def _sort_key(card: ZoneCard) -> Any:
        return (0, int(card.zoneId)) if card.zoneId.isdigit() else (1, card.zoneId)

    cards.sort(key=_sort_key)
    return cards


# ─── KPIs ─────────────────────────────────────────────────────────────────────

def build_kpis(context: Optional[Dict[str, Any]] = None) -> List[KPIStat]:
    """KPIs come only from real run-scoped payloads."""
    payload, status = _load_run_payload(context)
    if not payload:
        logger.warning("KPI unavailable for scope=%s status=%s", _context_scope_label(context), status)
        return []

    scoped_payload = apply_context_filters_to_dashboard_payload(payload, context)
    raw_items = scoped_payload.get("kpis")
    if not isinstance(raw_items, list):
        return []

    result: List[KPIStat] = []
    for item in raw_items:
        try:
            result.append(KPIStat(**_operator_kpi_row(item)))
        except Exception as exc:
            logger.warning("Skipping invalid KPI row from run payload: %s", exc)
    return result


# ─── Zone Status (DQI / Isolation Forest severity + structured alerts) ─────────

def _severity_from_dqi(dqi: float, anomaly_score: float, threshold: float, is_anomaly: bool) -> str:
    """Derive severity from DQI and Isolation Forest anomaly_score vs threshold."""
    if is_anomaly and anomaly_score >= threshold:
        if dqi < 0.5:
            return "critical"
        if dqi < 0.7:
            return "high"
        if dqi < 0.85:
            return "medium"
    elif is_anomaly:
        return "medium"
    if dqi < 0.6:
        return "high"
    if dqi < 0.8:
        return "medium"
    return "low"


def _build_zone_status_fallback(context: Optional[Dict[str, Any]] = None) -> List[ZoneCard]:
    _ = context
    return []


def build_zone_status(context: Optional[Dict[str, Any]] = None) -> List[ZoneCard]:
    """Zone cards from live telemetry only; no deterministic demo fallback."""
    live_cards = _build_live_influx_zone_status(context)
    if live_cards:
        workflow_scope = _extract_workflow_scope(context)
        process_area_tokens = workflow_scope.get("process_area_tokens") or set()
        if process_area_tokens:
            live_cards = [
                card for card in live_cards
                if _zone_matches_scope(card.zoneId, process_area_tokens)
            ]
        elif workflow_scope.get("scoped_machine_pairs"):
            scoped_area_tokens: set[str] = set()
            for selected_area_id, _ in workflow_scope.get("scoped_machine_pairs"):
                scoped_area_tokens.update(_token_variants_for_process_area(selected_area_id))
            if scoped_area_tokens:
                live_cards = [
                    card for card in live_cards
                    if _zone_matches_scope(card.zoneId, scoped_area_tokens)
                ]
        logger.warning("Zone status source selected: %s (cards=%s)", live_cards[0].source, len(live_cards))
        return live_cards
    logger.warning("Zone status unavailable for scope=%s", _context_scope_label(context))
    return []


# ─── Insight ──────────────────────────────────────────────────────────────────

def _default_insight() -> InsightResponse:
    """Retained helper for compatibility; returns unavailable insight."""
    return _unavailable_insight(None, reason="no_anomaly_payload")


def build_insight(context: Optional[Dict[str, Any]] = None) -> InsightResponse:
    """Insight from real run-scoped payloads only."""
    payload, status = _load_run_payload(context)
    if payload:
        payload = apply_context_filters_to_dashboard_payload(payload, context)
    if payload and isinstance(payload.get("insight"), dict):
        try:
            return InsightResponse(**payload["insight"])
        except Exception as exc:
            logger.warning("Run payload insight invalid for scope=%s: %s", _context_scope_label(context), exc)
    return _unavailable_insight(context, reason=status)


# ─── Forecast ─────────────────────────────────────────────────────────────────

def build_forecast(context: Optional[Dict[str, Any]] = None) -> ForecastResponse:
    payload, status = _load_run_payload(context)
    if payload:
        payload = apply_context_filters_to_dashboard_payload(payload, context)
    if payload and isinstance(payload.get("forecast"), dict):
        try:
            return ForecastResponse(**payload["forecast"])
        except Exception as exc:
            logger.warning("Run payload forecast invalid for scope=%s: %s", _context_scope_label(context), exc)
    return _unavailable_forecast(context, reason=status)


# ─── Optimization (Baseline vs Optimized) ─────────────────────────────────────

def build_optimization_comparison(context: Optional[Dict[str, Any]] = None) -> OptimizationComparisonResponse:
    """Build a forecast-driven optimization comparison for the selected run scope."""
    ctx = context or {}
    run_id = str(ctx.get("runId") or "")
    scope = _context_scope_label(context)
    payload, status = _load_run_payload(ctx)
    if payload:
        payload = apply_context_filters_to_dashboard_payload(payload, ctx)

    def _num(value: Any, default: float = 0.0) -> float:
        try:
            return float(value)
        except Exception:
            return default

    def _num_optional(value: Any) -> Optional[float]:
        try:
            parsed = float(value)
        except Exception:
            return None
        if pd.isna(parsed):
            return None
        return parsed

    def _clamp(value: float, lower: float, upper: float) -> float:
        return max(lower, min(upper, value))

    def _pct_delta(baseline: float, optimized: float) -> float:
        if abs(baseline) <= 1e-9:
            return 0.0 if abs(optimized) <= 1e-9 else 100.0
        return ((optimized - baseline) / baseline) * 100.0

    def _risk_label(score: float) -> str:
        if score < 35.0:
            return "Low operational risk"
        if score < 60.0:
            return "Medium operational risk"
        return "High operational risk"

    def _metric_row(metric: str, unit: str, current: float, baseline: float, optimized: float) -> OptimizationMetric:
        delta_value = optimized - baseline
        return OptimizationMetric(
            metric=metric,
            unit=unit,
            current=round(current, 2),
            baseline=round(baseline, 2),
            optimized=round(optimized, 2),
            deltaVsBaseline=round(delta_value, 2),
            deltaPctVsBaseline=round(_pct_delta(baseline, optimized), 2),
        )

    def _unavailable(
        reason: str,
        *,
        assumptions: Optional[List[str]] = None,
        grasp_status: str = "unavailable",
        regime_context: str = "unknown",
    ) -> OptimizationComparisonResponse:
        unavailable_assumptions = assumptions[:] if assumptions else []
        if reason:
            unavailable_assumptions.append(reason)
        return OptimizationComparisonResponse(
            metrics=[],
            chartPoints=[],
            conflicts=[],
            summary=OptimizationSummary(
                projectedThroughput=0.0,
                throughputChangePercent=0.0,
                projectedEnergyChangePercent=0.0,
                projectedQualityYield=0.0,
                riskScore=0.0,
                riskLabel=f"Unavailable for selected context ({scope})",
                modelConfidence=0.0,
                recommendedActions=[],
                guardrails=[],
                assumptions=unavailable_assumptions,
                executionNotes=[],
                graspRlStatus=grasp_status,
                regimeContext=regime_context,
                graspEvidence=[],
                policyCandidates=[],
                constraintsAcknowledged=[],
                validationChecklist=[],
                simulationPrecheckRequired=True,
                approvalRequired=True,
                currentThroughput=0.0,
                forecastNoActionThroughput=0.0,
                selectedScenarioThroughput=0.0,
                riskIfNoAction=reason,
                evidenceUsed=[],
                selectedActionIds=[],
                baselineOnly=True,
                hasConflicts=False,
                conflictMessage=None,
                chartMetricLabel="Throughput forecast",
                chartUnit="units/hr",
            ),
            source="unavailable",
            runId=run_id or "unavailable",
        )

    if not payload:
        return _unavailable(f"Run output unavailable: {status}")

    def _kpi_value(kpi_id: str, default: float = 0.0) -> float:
        for row in payload.get("kpis") or []:
            if str(row.get("id") or "").strip().lower() == kpi_id:
                return _num(row.get("value"), default)
        return default

    forecast_block = payload.get("forecast") if isinstance(payload.get("forecast"), dict) else {}
    raw_points = forecast_block.get("points") if isinstance(forecast_block.get("points"), list) else []
    prepared_points: List[Dict[str, Any]] = []
    for index, point in enumerate(raw_points):
        if not isinstance(point, dict):
            continue
        timestamp_text = str(point.get("timestampUtc") or "").strip()
        timestamp_obj = pd.to_datetime(timestamp_text, utc=True, errors="coerce") if timestamp_text else pd.NaT
        prepared_points.append(
            {
                "index": index,
                "timestampUtc": timestamp_text or None,
                "timestamp": timestamp_obj,
                "phase": str(point.get("phase") or "").strip().lower(),
                "actual": _num_optional(point.get("actual")),
                "predicted": _num_optional(point.get("predicted")),
                "predictedLower": _num_optional(point.get("predictedLower")),
                "predictedUpper": _num_optional(point.get("predictedUpper")),
            }
        )
    prepared_points.sort(
        key=lambda item: (
            1 if pd.isna(item["timestamp"]) else 0,
            item["timestamp"] if not pd.isna(item["timestamp"]) else item["index"],
        )
    )
    history_points = [item for item in prepared_points if item["phase"].startswith("history") or item["actual"] is not None]
    future_points = [item for item in prepared_points if item["phase"].startswith("forecast") and item["predicted"] is not None]
    if not future_points:
        return _unavailable(
            "Forecast baseline unavailable for this scope. Select a run with forecasting output and retry.",
            assumptions=["Optimization Studio now requires no-action forecast points as the baseline scenario."],
        )

    maintenance_rows = payload.get("maintenance") if isinstance(payload.get("maintenance"), list) else []
    zone_rows = payload.get("zoneStatus") if isinstance(payload.get("zoneStatus"), list) else []
    health_scores = [_num((row or {}).get("healthScore"), 0.0) for row in maintenance_rows if isinstance(row, dict)]
    avg_health = sum(health_scores) / len(health_scores) if health_scores else 0.82
    low_health_assets = len([score for score in health_scores if score < 0.72])
    severe_zone_ratio = 0.0
    if zone_rows:
        severe_zone_ratio = sum(
            1 for row in zone_rows
            if str((row or {}).get("severity") or "").strip().lower() in {"high", "critical"}
        ) / max(len(zone_rows), 1)

    current_point_value = next(
        (
            item["actual"] if item["actual"] is not None else item["predicted"]
            for item in reversed(history_points)
            if item["actual"] is not None or item["predicted"] is not None
        ),
        None,
    )
    current_throughput = _kpi_value("throughput", current_point_value or 0.0)
    if current_throughput <= 0.0 and current_point_value is not None:
        current_throughput = float(current_point_value)
    if current_throughput <= 0.0:
        current_throughput = sum(_num((row or {}).get("throughput"), 0.0) for row in zone_rows if isinstance(row, dict))
    if current_throughput <= 0.0:
        return _unavailable(
            "Current throughput KPI is unavailable for the selected scope.",
            assumptions=["Optimization requires a valid throughput KPI and forecast trajectory."],
        )

    current_quality = _kpi_value("quality-yield", 95.0)
    current_downtime = _kpi_value("downtime", 0.0)
    current_oee = _kpi_value("oee", 0.0)
    if current_oee <= 0.0:
        current_oee = _clamp((current_quality * 0.58) + (max(50.0, 100.0 - min(40.0, current_downtime)) * 0.32), 35.0, 95.0)
    current_energy = max(1.0, current_throughput * (1.0 + max(0.0, 1.0 - avg_health)))

    future_predicted_values = [_num(item["predicted"], 0.0) for item in future_points if item["predicted"] is not None]
    baseline_throughput = sum(future_predicted_values) / len(future_predicted_values)
    decline_ratio = max(0.0, (current_throughput - baseline_throughput) / max(current_throughput, 1.0))
    quality_baseline = _clamp(current_quality - (decline_ratio * 8.5) - (severe_zone_ratio * 1.25), 0.0, 100.0)
    downtime_baseline = max(0.0, current_downtime * (1.0 + (severe_zone_ratio * 0.45) + max(0.0, 0.78 - avg_health) * 0.55))
    energy_baseline = max(1.0, current_energy * (1.0 + (decline_ratio * 0.22)))
    oee_baseline = _clamp(current_oee * (1.0 - (decline_ratio * 0.35)) - (severe_zone_ratio * 2.2), 0.0, 100.0)

    risk_no_action_score = _clamp(
        18.0 + (decline_ratio * 65.0) + (severe_zone_ratio * 26.0) + max(0.0, 0.8 - avg_health) * 32.0,
        10.0,
        88.0,
    )
    forecast_trend = str(forecast_block.get("trend") or "uncertain").strip().lower()
    if forecast_trend == "decreasing":
        risk_if_no_action = "Forecast shows declining throughput if the current operating pattern continues."
    elif severe_zone_ratio >= 0.34:
        risk_if_no_action = "Anomaly pressure remains elevated and is likely to keep suppressing line performance."
    elif avg_health < 0.72:
        risk_if_no_action = "Maintenance health is weak enough that no-action operation risks additional downtime."
    else:
        risk_if_no_action = "No-action keeps the current plan, but the forecast still does not recover to current throughput."

    scope_meta = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
    grasp_rl_artifacts = scope_meta.get("grasp_rl_artifacts") if isinstance(scope_meta.get("grasp_rl_artifacts"), dict) else {}
    regime_info = grasp_rl_artifacts.get("regime_segmentation") if isinstance(grasp_rl_artifacts.get("regime_segmentation"), dict) else {}
    feature_info = grasp_rl_artifacts.get("feature_importance") if isinstance(grasp_rl_artifacts.get("feature_importance"), dict) else {}
    policy_info = grasp_rl_artifacts.get("policy_candidates") if isinstance(grasp_rl_artifacts.get("policy_candidates"), list) else []
    selected_policy = grasp_rl_artifacts.get("selected_policy") if isinstance(grasp_rl_artifacts.get("selected_policy"), dict) else {}
    selected_effect = selected_policy.get("expected_improvement") if isinstance(selected_policy.get("expected_improvement"), dict) else {}
    regime_context = str(regime_info.get("current_regime") or "unavailable")
    grasp_status = (
        "available"
        if str(grasp_rl_artifacts.get("status") or "").strip().lower() == "available"
        else "unavailable"
    )
    grasp_provenance_mode = str(grasp_rl_artifacts.get("provenance_mode") or "rule_based_heuristic")
    forecast_provenance_mode = str(
        forecast_block.get("provenanceMode")
        or scope_meta.get("forecast_provenance_mode")
        or "runtime_trained_baseline"
    )

    stream_key = _normalize_token(ctx.get("streamId") or ctx.get("stream") or "")
    horizon_key = _normalize_token(ctx.get("horizon") or "")
    stream_label = "normal_operations"
    if "bottleneck" in stream_key or stream_key.endswith("2") or "stream-2" in stream_key:
        stream_label = "bottleneck_analysis"
    elif "critical" in stream_key or "recovery" in stream_key or stream_key.endswith("3") or "stream-3" in stream_key:
        stream_label = "critical_recovery"
    scope_narrowed = bool(scope_meta.get("workflow_scope_narrowed"))

    selected_action_ids = [
        str(item).strip()
        for item in (ctx.get("selectedActionIds") or [])
        if str(item).strip()
    ]

    policy_id = str(selected_policy.get("policy_id") or "policy").strip()
    policy_desc = str(selected_policy.get("description") or "").strip()
    ramp_throughput_pct = _clamp(_num(selected_effect.get("throughput_pct"), 8.0), 3.0, 14.0)
    ramp_quality_delta = _clamp(_num(selected_effect.get("quality_delta_pct"), -0.2), -1.2, 0.5)
    ramp_downtime_delta = _clamp(_num(selected_effect.get("downtime_delta_pct"), -5.0), -18.0, 10.0)
    ramp_energy_delta = _clamp(_num(selected_effect.get("energy_delta_pct"), 2.0), -4.0, 8.0)

    action_templates: List[Dict[str, Any]] = [
        {
            "actionId": "maintenance_first_recovery",
            "displayLabel": "Maintenance-first recovery",
            "plainDescription": "Inspect weak assets first, then recover throughput on a healthier line state.",
            "whyThisHelps": "Improves uptime and reduces the chance of a failed ramp-up under degraded health.",
            "rawAction": "Complete a targeted maintenance-first recovery before increasing throughput.",
            "requiresReview": True,
            "compatibleActionIds": ["bounded_ramp_up", "quality_protection_mode"],
            "incompatibleActionIds": [],
            "effects": {
                "throughput_pct": 5.8 if low_health_assets else 4.2,
                "quality_delta_points": 0.55,
                "downtime_delta_pct": -14.0,
                "energy_delta_pct": -2.3,
                "oee_delta_pct": 4.8,
                "risk_delta": -11.0,
            },
            "profile": "maintenance",
            "score_bias": 5.0 if low_health_assets else 1.5,
            "evidenceUsed": [
                f"Average maintenance health score {avg_health:.3f}.",
                f"Low-health assets detected: {low_health_assets}.",
            ],
        },
        {
            "actionId": "bounded_ramp_up",
            "displayLabel": "Bounded ramp-up using GRASP/RL policy",
            "plainDescription": "Raise throughput in bounded steps using the selected GRASP/RL policy candidate.",
            "whyThisHelps": "Targets a recovery above the no-action forecast while staying inside governed operating bounds.",
            "rawAction": (
                f"Apply bounded ramp-up policy {policy_id}: {policy_desc}" if policy_desc
                else "Apply the selected bounded ramp-up policy under human review."
            ),
            "requiresReview": True,
            "compatibleActionIds": ["maintenance_first_recovery"],
            "incompatibleActionIds": ["quality_protection_mode"],
            "effects": {
                "throughput_pct": ramp_throughput_pct,
                "quality_delta_points": ramp_quality_delta,
                "downtime_delta_pct": ramp_downtime_delta,
                "energy_delta_pct": ramp_energy_delta,
                "oee_delta_pct": _clamp((ramp_throughput_pct * 0.42) + max(0.0, -ramp_downtime_delta) * 0.12, 1.0, 8.5),
                "risk_delta": 7.5 if ramp_throughput_pct >= 9.0 else 4.0,
            },
            "profile": "ramp",
            "score_bias": 4.0,
            "evidenceUsed": [
                f"Forecast no-action throughput averages {baseline_throughput:.1f} units/hr.",
                f"GRASP/RL selected policy {policy_id}.",
            ] if policy_desc else [
                f"Forecast no-action throughput averages {baseline_throughput:.1f} units/hr.",
                "GRASP/RL policy candidate selected for bounded recovery.",
            ],
        },
        {
            "actionId": "quality_protection_mode",
            "displayLabel": "Quality-protection slowdown",
            "plainDescription": "Temporarily reduce line aggressiveness to protect yield and stabilize anomalies.",
            "whyThisHelps": "Useful when quality or anomaly pressure matters more than immediate throughput recovery.",
            "rawAction": "Switch to a quality-protection operating profile and re-evaluate after the next horizon window.",
            "requiresReview": True,
            "compatibleActionIds": ["maintenance_first_recovery"],
            "incompatibleActionIds": ["bounded_ramp_up"],
            "effects": {
                "throughput_pct": -2.8,
                "quality_delta_points": 1.15,
                "downtime_delta_pct": -3.5,
                "energy_delta_pct": -2.8,
                "oee_delta_pct": 1.4,
                "risk_delta": -8.5,
            },
            "profile": "quality",
            "score_bias": 2.0 if current_quality < 95.0 or severe_zone_ratio >= 0.34 else -1.0,
            "evidenceUsed": [
                f"Current quality yield is {current_quality:.2f}%.",
                f"Severe anomaly ratio is {severe_zone_ratio:.2f}.",
            ],
        },
    ]

    action_lookup = {str(action["actionId"]): action for action in action_templates}
    selected_action_ids = [action_id for action_id in selected_action_ids if action_id in action_lookup]

    conflicts: List[OptimizationConflict] = []
    selected_action_set = set(selected_action_ids)
    for action_id in selected_action_ids:
        action = action_lookup[action_id]
        for other_id in action.get("incompatibleActionIds") or []:
            if other_id in selected_action_set and action_id < other_id:
                conflicts.append(
                    OptimizationConflict(
                        actionIds=[action_id, other_id],
                        reason="These actions push the line in opposite directions and should not be simulated together.",
                    )
                )

    def _scenario_result(action_ids: List[str], *, ignore_conflicts: bool = False) -> Dict[str, Any]:
        local_conflicts = []
        if not ignore_conflicts:
            local_conflicts = [conflict for conflict in conflicts if all(item in action_ids for item in conflict.actionIds)]
        if not action_ids or local_conflicts:
            current_ts = history_points[-1]["timestampUtc"] if history_points else future_points[0].get("timestampUtc")
            chart_points = [
                OptimizationChartPoint(
                    timestampUtc=current_ts,
                    phase="current",
                    current=round(current_throughput, 3),
                    baseline=round(current_throughput, 3),
                    optimized=round(current_throughput, 3),
                    deltaVsBaseline=0.0,
                )
            ]
            for future in future_points:
                baseline_value = _num(future.get("predicted"), 0.0)
                chart_points.append(
                    OptimizationChartPoint(
                        timestampUtc=future.get("timestampUtc"),
                        phase="forecast_future",
                        baseline=round(baseline_value, 3),
                        optimized=round(baseline_value, 3),
                        deltaVsBaseline=0.0,
                        predictedLower=future.get("predictedLower"),
                        predictedUpper=future.get("predictedUpper"),
                    )
                )
            metrics = [
                _metric_row("Throughput", "units/hr", current_throughput, baseline_throughput, baseline_throughput),
                _metric_row("Quality Yield", "%", current_quality, quality_baseline, quality_baseline),
                _metric_row("Downtime", "min", current_downtime, downtime_baseline, downtime_baseline),
                _metric_row("Energy Proxy Index", "idx", current_energy, energy_baseline, energy_baseline),
                _metric_row("OEE", "%", current_oee, oee_baseline, oee_baseline),
            ]
            return {
                "metrics": metrics,
                "chartPoints": chart_points,
                "throughput": baseline_throughput,
                "quality": quality_baseline,
                "downtime": downtime_baseline,
                "energy": energy_baseline,
                "oee": oee_baseline,
                "throughput_change_pct": 0.0,
                "energy_change_pct": 0.0,
                "risk_score": risk_no_action_score,
                "risk_label": _risk_label(risk_no_action_score),
                "conflicts": local_conflicts,
                "operator_summary": "No action selected. Showing forecasted future outcome if the current operating plan remains unchanged.",
            }

        throughput_multiplier = 1.0
        downtime_multiplier = 1.0
        energy_multiplier = 1.0
        oee_multiplier = 1.0
        quality_delta_points = 0.0
        risk_score = risk_no_action_score
        selected_effects = [action_lookup[action_id] for action_id in action_ids]
        for index, action in enumerate(selected_effects):
            effects = action["effects"]
            damping = max(0.58, 1.0 - (index * 0.18))
            throughput_multiplier *= 1.0 + (_num(effects.get("throughput_pct"), 0.0) / 100.0) * damping
            downtime_multiplier *= 1.0 + (_num(effects.get("downtime_delta_pct"), 0.0) / 100.0) * damping
            energy_multiplier *= 1.0 + (_num(effects.get("energy_delta_pct"), 0.0) / 100.0) * damping
            oee_multiplier *= 1.0 + (_num(effects.get("oee_delta_pct"), 0.0) / 100.0) * damping
            quality_delta_points += _num(effects.get("quality_delta_points"), 0.0) * damping
            risk_score += _num(effects.get("risk_delta"), 0.0) * damping

        if {"maintenance_first_recovery", "bounded_ramp_up"}.issubset(set(action_ids)):
            throughput_multiplier *= 1.03
            downtime_multiplier *= 0.95
            quality_delta_points += 0.12
            risk_score -= 4.0
        if {"maintenance_first_recovery", "quality_protection_mode"}.issubset(set(action_ids)):
            quality_delta_points += 0.18
            risk_score -= 2.5

        throughput_multiplier = _clamp(throughput_multiplier, 0.82, 1.26)
        downtime_multiplier = _clamp(downtime_multiplier, 0.68, 1.18)
        energy_multiplier = _clamp(energy_multiplier, 0.78, 1.18)
        oee_multiplier = _clamp(oee_multiplier, 0.92, 1.16)
        selected_throughput = max(0.0, baseline_throughput * throughput_multiplier)
        selected_quality = _clamp(quality_baseline + quality_delta_points, 0.0, 100.0)
        selected_downtime = max(0.0, downtime_baseline * downtime_multiplier)
        selected_energy = max(0.0, energy_baseline * energy_multiplier)
        selected_oee = _clamp(oee_baseline * oee_multiplier + (quality_delta_points * 0.45), 0.0, 100.0)

        chart_points = [
            OptimizationChartPoint(
                timestampUtc=history_points[-1]["timestampUtc"] if history_points else future_points[0].get("timestampUtc"),
                phase="current",
                current=round(current_throughput, 3),
                baseline=round(current_throughput, 3),
                optimized=round(current_throughput, 3),
                deltaVsBaseline=0.0,
            )
        ]
        total_future = max(len(future_points) - 1, 1)
        for index, future in enumerate(future_points):
            baseline_value = _num(future.get("predicted"), 0.0)
            progress = index / total_future
            point_multiplier = 1.0
            for action in selected_effects:
                effects = action["effects"]
                throughput_pct = _num(effects.get("throughput_pct"), 0.0)
                profile = str(action.get("profile") or "flat")
                if profile == "maintenance":
                    profile_weight = 0.25 + (0.9 * progress)
                elif profile == "ramp":
                    profile_weight = 0.55 + (0.45 * progress)
                elif profile == "quality":
                    profile_weight = 1.0
                else:
                    profile_weight = 0.75 + (0.25 * progress)
                point_multiplier *= 1.0 + ((throughput_pct / 100.0) * profile_weight)
            if {"maintenance_first_recovery", "bounded_ramp_up"}.issubset(set(action_ids)):
                point_multiplier *= 1.0 + (0.03 * progress)
            point_multiplier = _clamp(point_multiplier, 0.8, 1.28)
            optimized_value = max(0.0, baseline_value * point_multiplier)
            chart_points.append(
                OptimizationChartPoint(
                    timestampUtc=future.get("timestampUtc"),
                    phase="forecast_future",
                    baseline=round(baseline_value, 3),
                    optimized=round(optimized_value, 3),
                    deltaVsBaseline=round(optimized_value - baseline_value, 3),
                    predictedLower=future.get("predictedLower"),
                    predictedUpper=future.get("predictedUpper"),
                )
            )

        risk_score = _clamp(risk_score, 8.0, 92.0)
        metrics = [
            _metric_row("Throughput", "units/hr", current_throughput, baseline_throughput, selected_throughput),
            _metric_row("Quality Yield", "%", current_quality, quality_baseline, selected_quality),
            _metric_row("Downtime", "min", current_downtime, downtime_baseline, selected_downtime),
            _metric_row("Energy Proxy Index", "idx", current_energy, energy_baseline, selected_energy),
            _metric_row("OEE", "%", current_oee, oee_baseline, selected_oee),
        ]
        return {
            "metrics": metrics,
            "chartPoints": chart_points,
            "throughput": selected_throughput,
            "quality": selected_quality,
            "downtime": selected_downtime,
            "energy": selected_energy,
            "oee": selected_oee,
            "throughput_change_pct": _pct_delta(baseline_throughput, selected_throughput),
            "energy_change_pct": _pct_delta(energy_baseline, selected_energy),
            "risk_score": risk_score,
            "risk_label": _risk_label(risk_score),
            "conflicts": local_conflicts,
            "operator_summary": (
                f"{len(action_ids)} action(s) selected. Projected throughput shifts from "
                f"{baseline_throughput:.1f} to {selected_throughput:.1f} units/hr over the selected horizon."
            ),
        }

    recommended_action_details: List[OptimizationRecommendedAction] = []
    for action in action_templates:
        scenario = _scenario_result([str(action["actionId"])], ignore_conflicts=True)
        throughput_metric = next((metric for metric in scenario["metrics"] if metric.metric.lower() == "throughput"), None)
        score = 55.0 + _num(action.get("score_bias"), 0.0)
        if throughput_metric is not None:
            score += _num(throughput_metric.deltaPctVsBaseline, 0.0) * 1.2
        if str(action["actionId"]) == "quality_protection_mode":
            score += max(0.0, (scenario["quality"] - quality_baseline) * 5.0)
        recommended_action_details.append(
            OptimizationRecommendedAction(
                actionId=str(action["actionId"]),
                displayLabel=str(action["displayLabel"]),
                plainDescription=str(action["plainDescription"]),
                whyThisHelps=str(action["whyThisHelps"]),
                rawAction=str(action["rawAction"]),
                requiresReview=bool(action.get("requiresReview", True)),
                score=round(score, 2),
                compatibleActionIds=list(action.get("compatibleActionIds") or []),
                incompatibleActionIds=list(action.get("incompatibleActionIds") or []),
                expectedImpactSummary=(
                    f"{throughput_metric.deltaVsBaseline:+.1f} units/hr vs no-action baseline"
                    if throughput_metric is not None else None
                ),
                evidenceUsed=list(action.get("evidenceUsed") or []),
                metricScenario=scenario["metrics"],
            )
        )
    recommended_action_details.sort(key=lambda item: _num(item.score, 0.0), reverse=True)
    recommended_actions = [item.displayLabel for item in recommended_action_details]

    scenario = _scenario_result(selected_action_ids, ignore_conflicts=False)

    grasp_evidence: List[str] = []
    if isinstance(regime_info.get("regimes"), dict):
        grasp_evidence.append(f"Regime segmentation modes: {', '.join(sorted(regime_info['regimes'].keys()))}")
    if feature_info:
        top_features = sorted(feature_info.items(), key=lambda item: float(item[1]), reverse=True)[:4]
        grasp_evidence.append(
            "Top GRASP-selected features: " + ", ".join(f"{name} ({float(score):.3f})" for name, score in top_features)
        )
    if policy_info:
        grasp_evidence.append(f"RL policy candidates available: {len(policy_info)}")
    if selected_policy:
        grasp_evidence.append(f"RL selected policy: {selected_policy.get('policy_id')}")

    policy_candidates_text: List[str] = []
    for candidate in policy_info[:4]:
        if not isinstance(candidate, dict):
            continue
        candidate_id = str(candidate.get("policy_id") or candidate.get("id") or "policy").strip()
        description = str(candidate.get("description") or "").strip()
        policy_candidates_text.append(f"{candidate_id}: {description}" if description else candidate_id)

    evidence_used = [
        f"No-action forecast uses {len(future_points)} future throughput points for horizon '{forecast_block.get('horizonLabel') or forecast_block.get('horizon') or (horizon_key or 'selected')}'.",
        f"Current throughput is {current_throughput:.1f} units/hr and no-action forecast averages {baseline_throughput:.1f} units/hr.",
        f"Average maintenance health score is {avg_health:.3f}.",
    ]
    if severe_zone_ratio > 0.0:
        evidence_used.append(f"High/critical anomaly ratio across scoped process areas is {severe_zone_ratio:.2f}.")
    if policy_desc:
        evidence_used.append(f"GRASP/RL selected policy {policy_id}: {policy_desc}")
    elif grasp_status == "available":
        evidence_used.append("GRASP/RL policy candidates were included in the decisioning context.")

    model_confidence = _clamp(
        42.0 + (_num(forecast_block.get("confidenceScore"), 0.0) * 45.0) + (avg_health * 16.0) - (severe_zone_ratio * 10.0),
        25.0,
        95.0,
    )
    safety_status = "safe_to_review" if scenario["risk_score"] <= 45.0 and not conflicts else "needs_review"
    assumptions = [
        f"Optimization used run-scoped telemetry, forecast, and model outputs for stream '{stream_label}'.",
        "Throughput baseline is the no-action forecast, not the current KPI snapshot.",
        "Combined action scenarios use bounded deterministic interaction logic with diminishing returns and conflict checks.",
    ]
    if grasp_status == "available":
        assumptions.append(
            f"GRASP+RL-style heuristic artifacts ({grasp_provenance_mode}) were used as context for action ranking."
        )
    else:
        missing_inputs = grasp_rl_artifacts.get("missing_inputs")
        missing_note = (
            f" (missing KPI inputs: {', '.join(str(x) for x in missing_inputs)})"
            if isinstance(missing_inputs, list) and missing_inputs
            else ""
        )
        assumptions.append(
            f"GRASP+RL heuristic policy context was unavailable in this run payload{missing_note}; ranking relies on forecast, anomaly, and maintenance context."
        )

    guardrails = [
        "Keep quality above the required limit.",
        "Do not apply changes until a supervisor approves them.",
        "Run a simulation check before applying the action.",
        "Stop if risk increases.",
    ]
    constraints_acknowledged = [
        "Quality and downtime tradeoffs remain visible before approval.",
        "Human approval is required before any execution.",
        "Simulation precheck is required before execution.",
        "Conflicting action bundles are blocked from comparison until resolved.",
    ]
    validation_checklist = [
        "Confirm the recommendation matches the selected plant and SKU.",
        "Confirm quality stays within the required limit.",
        "Run the simulation precheck.",
        "Supervisor approves in the review queue.",
    ]
    execution_notes = [
        f"Horizon: {horizon_key or 'default'}",
        f"Workflow scope narrowed: {'yes' if scope_narrowed else 'no'}",
        f"Selected actions: {', '.join(selected_action_ids) if selected_action_ids else 'none (baseline only)'}",
    ]
    conflict_message = scenario["conflicts"][0].reason if scenario["conflicts"] else None

    return OptimizationComparisonResponse(
        metrics=scenario["metrics"],
        chartPoints=scenario["chartPoints"],
        conflicts=scenario["conflicts"],
        summary=OptimizationSummary(
            projectedThroughput=round(scenario["throughput"], 2),
            throughputChangePercent=round(scenario["throughput_change_pct"], 2),
            projectedEnergyChangePercent=round(scenario["energy_change_pct"], 2),
            projectedQualityYield=round(scenario["quality"], 2),
            riskScore=round(scenario["risk_score"], 2),
            riskLabel=scenario["risk_label"],
            modelConfidence=round(model_confidence, 2),
            recommendedActions=recommended_actions,
            guardrails=guardrails,
            assumptions=assumptions,
            executionNotes=execution_notes,
            graspRlStatus=grasp_status,
            graspProvenanceMode=grasp_provenance_mode,
            regimeContext=regime_context,
            graspEvidence=grasp_evidence,
            policyCandidates=policy_candidates_text,
            constraintsAcknowledged=constraints_acknowledged,
            validationChecklist=validation_checklist,
            simulationPrecheckRequired=True,
            approvalRequired=True,
            operatorSummary=scenario["operator_summary"],
            safetyStatus=safety_status,
            sourceLabel=f"forecast ({forecast_provenance_mode}) + run-scoped outputs ({grasp_provenance_mode})",
            currentThroughput=round(current_throughput, 2),
            forecastNoActionThroughput=round(baseline_throughput, 2),
            selectedScenarioThroughput=round(scenario["throughput"], 2),
            riskIfNoAction=risk_if_no_action,
            evidenceUsed=evidence_used,
            selectedActionIds=selected_action_ids,
            baselineOnly=not selected_action_ids,
            hasConflicts=bool(scenario["conflicts"]),
            conflictMessage=conflict_message,
            chartMetricLabel=str(forecast_block.get("metricLabel") or "Throughput forecast"),
            chartUnit="units/hr",
            recommendedActionDetails=recommended_action_details,
            metricHelpText={
                "throughput": "Forecasted throughput over the selected horizon.",
                "quality yield": "Expected quality yield if the no-action plan or selected actions continue.",
                "downtime": "Expected downtime over the same horizon.",
                "energy proxy index": "Relative operating energy demand for comparison purposes.",
                "oee": "Expected overall line effectiveness across the same horizon.",
            },
        ),
        source="forecast_driven_run_output_live",
        runId=run_id or "unavailable",
    )


# ─── Predictive Maintenance ───────────────────────────────────────────────────

def build_maintenance(context: Optional[Dict[str, Any]] = None) -> List[MaintenanceItem]:
    """Maintenance rows come from persisted real run outputs only."""
    payload, status = _load_run_payload(context)
    if not payload:
        logger.warning("Maintenance unavailable for scope=%s status=%s", _context_scope_label(context), status)
        return []

    scoped_payload = apply_context_filters_to_dashboard_payload(payload, context)
    raw_items = scoped_payload.get("maintenance")
    if not isinstance(raw_items, list):
        return []

    items: List[MaintenanceItem] = []
    for row in raw_items:
        try:
            items.append(MaintenanceItem(**row))
        except Exception as exc:
            logger.warning("Skipping invalid maintenance row from run payload: %s", exc)
    return items


# ─── Health Monitoring ───────────────────────────────────────────────────────────

_ZONE_NAMES = {"1": "Receiving & Cleaning", "2": "Milling", "3": "Mixing", "4": "Bagging"}


def _risk_level(health: float) -> str:
    if health >= 0.8:
        return "healthy"
    if health >= 0.6:
        return "degraded"
    return "critical"


def build_health_monitoring() -> "HealthMonitoringResponse":
    """Combine persisted real run maintenance outputs into a health view; no demo artifact fallback."""
    from .schemas import HealthMonitoringAsset, HealthMonitoringResponse
    return build_health_monitoring_for_context(None)


def build_health_monitoring_for_context(context: Optional[Dict[str, Any]] = None) -> "HealthMonitoringResponse":
    from .schemas import HealthMonitoringAsset, HealthMonitoringResponse

    payload, status = _load_run_payload(context)
    if payload:
        payload = apply_context_filters_to_dashboard_payload(payload, context)
    maintenance_rows = payload.get("maintenance") if payload else None
    if not isinstance(maintenance_rows, list):
        return HealthMonitoringResponse(
            assets=[],
            overallHealth="unavailable",
            overallScore=0.0,
            timestamp=_now_utc_iso(),
            source=f"unavailable:{status}",
        )

    assets: List[HealthMonitoringAsset] = []
    for row in maintenance_rows:
        try:
            health = float(row.get("healthScore"))
            zone_id = str(row.get("zoneId") or "")
            assets.append(
                HealthMonitoringAsset(
                    assetId=str(row.get("assetId") or "unknown-asset"),
                    assetName=str(row.get("assetName") or "Unknown Asset"),
                    zoneId=zone_id,
                    zoneName=_ZONE_NAMES.get(zone_id, f"Process Area {zone_id}"),
                    healthScore=round(health, 3),
                    healthPercent=max(0, min(100, int(round(health * 100)))),
                    riskLevel=_risk_level(health),
                    rulHours=float(row.get("rulHours") or 0.0),
                    nextMaintenanceUtc=str(row.get("nextMaintenanceUtc") or ""),
                    anomalyScore=None,
                    isAnomaly=False,
                    recommendation=str(row.get("recommendation") or "No recommendation available."),
                    updatedAt=str(row.get("updatedAt") or _now_utc_iso()),
                )
            )
        except Exception as exc:
            logger.warning("Skipping invalid health-monitoring row from run payload: %s", exc)

    avg_health = sum(a.healthScore for a in assets) / len(assets) if assets else 0.0
    source = "run_output_live" if assets else f"unavailable:{status}"
    overall_health = _risk_level(avg_health) if assets else "unavailable"
    return HealthMonitoringResponse(
        assets=assets,
        overallHealth=overall_health,
        overallScore=round(avg_health, 3),
        timestamp=_now_utc_iso(),
        source=source,
    )


# ─── Behavior Profiles ───────────────────────────────────────────────────────────

def build_behavior_profiles(asset_id: Optional[str] = None, context: Optional[Dict[str, Any]] = None) -> "BehaviorProfileResponse":
    """Behavior profile demo artifacts are disabled in normal user-facing flow."""
    from .schemas import BehaviorProfile, BehaviorProfileResponse, NormalRange, RegimeThreshold
    _ = (BehaviorProfile, NormalRange, RegimeThreshold, asset_id)
    scope = _context_scope_label(context)
    return BehaviorProfileResponse(
        profiles=[],
        generatedUtc=_now_utc_iso(),
        modelVersion="unavailable",
        source=f"unavailable:{scope}",
    )


# ─── Platform vCPPS list (live + fallback) ───────────────────────────────────

_VCPPS_FALLBACK_ITEMS = [
    VCPPSListItem(
        id="vcpps-grain-atlanta",
        name="Grain & Cereals Facility - Atlanta",
        tenant_id="tenant-demo",
        status="running",
    ),
    VCPPSListItem(
        id="vcpps-milling-berlin",
        name="Milling Plant - Berlin",
        tenant_id="tenant-demo",
        status="running",
    ),
    VCPPSListItem(
        id="vcpps-packaging-dubai",
        name="Packaging Hub - Dubai",
        tenant_id="tenant-demo",
        status="running",
    ),
]


def _extract_vcpps_items(payload: Any) -> List[Dict[str, Any]]:
    def _extract(candidate: Any) -> List[Dict[str, Any]]:
        if isinstance(candidate, list):
            return [item for item in candidate if isinstance(item, dict)]

        if isinstance(candidate, dict):
            for key in (
                "value",
                "items",
                "data",
                "result",
                "results",
                "vcpps",
                "vcppsList",
                "vcpps_list",
                "list",
                "records",
                "payload",
            ):
                value = candidate.get(key)
                if isinstance(value, list):
                    return [item for item in value if isinstance(item, dict)]

            # Support one-level wrapped object responses like {"data": {"items": [...]}}.
            for key in ("data", "result", "payload", "response"):
                value = candidate.get(key)
                if isinstance(value, dict):
                    nested_items = _extract(value)
                    if nested_items:
                        return nested_items

        return []

    return _extract(payload)


def _normalize_vcpps_item(item: Dict[str, Any]) -> Optional[VCPPSListItem]:
    # Some upstream responses return Mongo-style wrappers: {"_id": ..., "payload": {...}}.
    candidate = item.get("payload") if isinstance(item.get("payload"), dict) else item

    vcpps_id = (
        candidate.get("id")
        or candidate.get("vcppsId")
        or candidate.get("vcpps_id")
        or candidate.get("vcpps")
        or candidate.get("uuid")
    )
    if not vcpps_id:
        return None

    display_name = (
        candidate.get("name")
        or candidate.get("userFriendlyName")
        or candidate.get("displayName")
        or candidate.get("label")
    )
    company_raw = (
        candidate.get("companyId")
        or candidate.get("companyID")
        or candidate.get("company_id")
        or candidate.get("organizationId")
    )
    company_id = str(company_raw).strip() if company_raw not in (None, "") else None
    tenant_id = (
        candidate.get("tenant_id")
        or candidate.get("tenantId")
        or candidate.get("tenant")
        or company_id
        or "unknown"
    )
    status = candidate.get("status") or "unknown"

    return VCPPSListItem(
        id=str(vcpps_id),
        name=str(display_name or vcpps_id),
        tenant_id=str(tenant_id),
        status=str(status),
        company_id=company_id,
    )


def _item_tenant_tokens(item: VCPPSListItem) -> set[str]:
    tokens = {item.tenant_id.strip().lower()}
    if item.company_id:
        tokens.add(item.company_id.strip().lower())
    return {t for t in tokens if t}


def _filter_by_tenant(items: List[VCPPSListItem], tenant_id: Optional[str]) -> List[VCPPSListItem]:
    if not tenant_id:
        return []
    tenant_norm = tenant_id.strip().lower()
    if not tenant_norm:
        return []

    filtered = [item for item in items if tenant_norm in _item_tenant_tokens(item)]
    if filtered:
        return filtered

    # Expand SubscriptionTenant._id <-> Companies._id aliases via Mongo.
    aliases = _tenant_alias_ids(tenant_id)
    if len(aliases) > 1:
        alias_filtered = [item for item in items if _item_tenant_tokens(item) & aliases]
        if alias_filtered:
            return alias_filtered

    return []


def _tenant_alias_ids(tenant_id: str) -> set[str]:
    """Return {subscription_tenant_id, company_id} for the given token (lowercased)."""
    raw = (tenant_id or "").strip()
    aliases = {raw.lower()} if raw else set()
    if not raw:
        return aliases

    try:
        from .telemetry_adapter import _mongo_client, _mongo_db, _OBJECT_ID_RE

        client, _err = _mongo_client()
        if client is None:
            return aliases
        try:
            db = _mongo_db(client)
            values: List[Any] = [raw]
            if _OBJECT_ID_RE.match(raw):
                from bson import ObjectId

                oid = ObjectId(raw)
                values.append(oid)
                by_id = db["subscription_tenants"].find_one({"_id": oid}, {"_id": 1, "companyId": 1})
                if by_id:
                    aliases.add(str(by_id["_id"]).lower())
                    if by_id.get("companyId") is not None:
                        aliases.add(str(by_id["companyId"]).lower())

            by_company = db["subscription_tenants"].find_one(
                {"companyId": {"$in": values}},
                {"_id": 1, "companyId": 1},
            )
            if by_company:
                aliases.add(str(by_company["_id"]).lower())
                if by_company.get("companyId") is not None:
                    aliases.add(str(by_company["companyId"]).lower())
        finally:
            try:
                client.close()
            except Exception:
                pass
    except Exception as exc:
        logger.debug("vCPPS tenant alias expand failed: %s", exc)

    return aliases


def _sort_vcpps_for_live_use(items: List[VCPPSListItem]) -> List[VCPPSListItem]:
    status_rank = {
        "running": 0,
        "stopped": 1,
        "finished": 2,
        "creation_in_progress": 3,
        "created": 4,
    }

    def _key(item: VCPPSListItem) -> tuple[int, str, str]:
        status = (item.status or "").strip().lower()
        return (
            status_rank.get(status, 9),
            (item.name or "").strip().lower(),
            (item.id or "").strip().lower(),
        )

    return sorted(items, key=_key)


def _fetch_vcpps_live_items() -> List[VCPPSListItem]:
    base_url = (os.getenv("TIEMAC_API_BASE_URL") or "").strip().rstrip("/")
    api_key = (os.getenv("TIEMAC_API_KEY") or "").strip()
    timeout_seconds = float((os.getenv("TIEMAC_PLATFORM_TIMEOUT_SECONDS") or "8").strip())

    _emit_vcpps_debug(
        "vCPPS live fetch env presence: "
        f"TIEMAC_API_BASE_URL={'present' if bool(base_url) else 'missing'} "
        f"TIEMAC_API_KEY={'present' if bool(api_key) else 'missing'}"
    )

    if not base_url:
        raise ValueError("TIEMAC_API_BASE_URL is not configured")
    if not api_key:
        raise ValueError("TIEMAC_API_KEY is not configured")

    url = f"{base_url}/vcpps-list"
    _emit_vcpps_debug(f"vCPPS live fetch upstream URL: {url}")
    headers = {
        "X-API-Key": api_key,
    }
    request = Request(url=url, headers=headers, method="GET")

    try:
        with urlopen(request, timeout=timeout_seconds) as response:
            status_code = getattr(response, "status", None) or response.getcode()
            _emit_vcpps_debug(f"vCPPS live fetch upstream status: {status_code}")
            body = response.read().decode("utf-8")
    except HTTPError as exc:
        logger.warning("vCPPS live fetch HTTPError: status=%s message=%s", exc.code, exc)
        raise RuntimeError(f"Platform API call failed: {exc}") from exc
    except (URLError, TimeoutError) as exc:
        logger.warning("vCPPS live fetch transport error: %s", exc)
        raise RuntimeError(f"Platform API call failed: {exc}") from exc

    try:
        payload = json.loads(body)
    except json.JSONDecodeError as exc:
        logger.warning("vCPPS live fetch JSON parse error: %s", exc)
        raise RuntimeError(f"Platform API JSON parse failed: {exc}") from exc

    payload_type = type(payload).__name__
    payload_keys = list(payload.keys()) if isinstance(payload, dict) else []
    _emit_vcpps_debug(
        "vCPPS live fetch parse success: "
        f"top_level_type={payload_type} keys={payload_keys}"
    )

    raw_items = _extract_vcpps_items(payload)
    normalized: List[VCPPSListItem] = []
    for raw_item in raw_items:
        item = _normalize_vcpps_item(raw_item)
        if item is not None:
            normalized.append(item)

    logger.info(
        "vCPPS live fetch normalized items: raw_count=%s normalized_count=%s",
        len(raw_items),
        len(normalized),
    )
    return _sort_vcpps_for_live_use(normalized)


def build_vcpps_list(
    tenant_id: Optional[str] = None,
    *,
    allow_unscoped: bool = False,
) -> VCPPSListResponse:
    """
    Returns vCPPS list from platform API, scoped to tenant when provided.

    Never returns the full cross-tenant directory unless allow_unscoped=True
    (internal callers such as tenant-option derivation only).
    """
    try:
        live_items = _fetch_vcpps_live_items()
        if not live_items:
            logger.warning("vCPPS live fetch returned zero items; using fallback list")
            if not tenant_id and not allow_unscoped:
                return VCPPSListResponse(items=[], source="fallback")
            if not tenant_id and allow_unscoped:
                return VCPPSListResponse(items=_sort_vcpps_for_live_use(_VCPPS_FALLBACK_ITEMS), source="fallback")
            return VCPPSListResponse(items=_filter_by_tenant(_VCPPS_FALLBACK_ITEMS, tenant_id), source="fallback")

        if not tenant_id:
            if allow_unscoped:
                return VCPPSListResponse(items=_sort_vcpps_for_live_use(live_items), source="live")
            logger.warning("vCPPS list refused without tenant_id (refusing unscoped dump)")
            return VCPPSListResponse(items=[], source="live")

        filtered_live = _filter_by_tenant(live_items, tenant_id)
        if filtered_live:
            return VCPPSListResponse(items=_sort_vcpps_for_live_use(filtered_live), source="live")

        logger.warning(
            "vCPPS live fetch tenant filter returned no matches for tenant_id=%s; returning empty (not unfiltered)",
            tenant_id,
        )
        return VCPPSListResponse(items=[], source="live")
    except Exception as exc:
        _emit_vcpps_debug(f"vCPPS fallback triggered due to live fetch failure: {exc}")
        if not tenant_id and not allow_unscoped:
            return VCPPSListResponse(items=[], source="fallback")
        if not tenant_id and allow_unscoped:
            return VCPPSListResponse(items=_sort_vcpps_for_live_use(_VCPPS_FALLBACK_ITEMS), source="fallback")
        return VCPPSListResponse(items=_filter_by_tenant(_VCPPS_FALLBACK_ITEMS, tenant_id), source="fallback")


def _humanize_identifier(value: str) -> str:
    cleaned = " ".join((value or "").replace("-", " ").replace("_", " ").split())
    return cleaned.title() if cleaned else value


def _extract_vcpps_sample_payloads() -> List[Dict[str, Any]]:
    sample = load_vcpps_sample()
    payloads: List[Dict[str, Any]] = []
    if isinstance(sample, dict):
        payload = sample.get("payload")
        if isinstance(payload, dict):
            payloads.append(payload)
    elif isinstance(sample, list):
        for item in sample:
            if isinstance(item, dict) and isinstance(item.get("payload"), dict):
                payloads.append(item["payload"])
    return payloads


def _find_payload_for_vcpps(vcpps_id: str, tenant_id: Optional[str]) -> Optional[Dict[str, Any]]:
    aliases = _tenant_alias_ids(tenant_id) if tenant_id else set()
    for payload in _extract_vcpps_sample_payloads():
        if str(payload.get("vcppsId", "")) != vcpps_id:
            continue
        if aliases:
            tokens = {
                str(payload.get("tenantId") or "").strip().lower(),
                str(payload.get("companyId") or payload.get("companyID") or "").strip().lower(),
            }
            tokens.discard("")
            if not (tokens & aliases):
                continue
        return payload
    return None


def build_tenants_list() -> TenantsResponse:
    listing = build_vcpps_list(None, allow_unscoped=True)
    seen: Dict[str, TenantListItem] = {}
    for item in listing.items:
        tenant_id = (item.tenant_id or "").strip()
        if not tenant_id or tenant_id in seen:
            continue
        seen[tenant_id] = TenantListItem(id=tenant_id, label=_humanize_identifier(tenant_id))

    if not seen:
        for item in _VCPPS_FALLBACK_ITEMS:
            tenant_id = item.tenant_id.strip()
            if tenant_id and tenant_id not in seen:
                seen[tenant_id] = TenantListItem(id=tenant_id, label=_humanize_identifier(tenant_id))

    return TenantsResponse(items=list(seen.values()), source=listing.source)


def build_vcpps_context(vcpps_id: str, tenant_id: Optional[str] = None) -> VCPPSContextResponse:
    tenant_hint = (tenant_id or "").strip()
    if not tenant_hint:
        raise ValueError("tenant_id is required to resolve vCPPS context")

    listing = build_vcpps_list(tenant_hint)
    chosen = next((item for item in listing.items if item.id == vcpps_id), None)
    warnings: List[str] = []

    if chosen is None:
        raise ValueError(f"No vCPPS '{vcpps_id}' found for tenant '{tenant_hint}'")

    payload = _find_payload_for_vcpps(vcpps_id, tenant_hint)
    if payload is None and chosen is not None:
        payload = _find_payload_for_vcpps(vcpps_id, chosen.tenant_id)

    resolved_tenant = tenant_hint or (chosen.tenant_id if chosen else str((payload or {}).get("companyId", "")))
    display_name = (
        (chosen.name if chosen else "")
        or str((payload or {}).get("userFriendlyName") or (payload or {}).get("vcppsId") or vcpps_id)
    )
    status = (chosen.status if chosen else str((payload or {}).get("status") or "unknown"))

    available_skus: List[str] = []
    product_families: List[str] = []
    active_sku: Optional[str] = None

    if payload:
        from .vcpps_sku import process_area_sku_ids, sku_ids_from_vcpps_payload

        active_sku = payload.get("activeSku")
        available_skus = sku_ids_from_vcpps_payload(payload)
        for sku_key in process_area_sku_ids(payload):
            if isinstance(sku_key, str) and "-" in sku_key:
                family = sku_key.split("-")[0].strip()
                if family and family not in product_families:
                    product_families.append(family)

    if not available_skus:
        # The sample file does not contain a live plant. Read key names from Mongo.
        # Do not SELECT the telemetry window here: that loads every row just to list SKUs.
        from .telemetry_adapter import list_vcpps_sku_ids

        for sku in list_vcpps_sku_ids(vcpps_id):
            if sku not in available_skus:
                available_skus.append(sku)
        if available_skus:
            warnings.append("SKU options were read from the live vCPPS document.")

    if not available_skus:
        warnings.append("No SKU keys were found on the vCPPS document.")

    if not product_families:
        product_families = ["Default Family"]

    horizons = ["shift", "day", "week", "month"]

    return VCPPSContextResponse(
        tenant_id=resolved_tenant,
        vcpps_id=vcpps_id,
        display_name=display_name,
        status=status,
        source=listing.source if chosen is not None else "fallback",
        active_sku=str(active_sku) if active_sku else None,
        available_skus=available_skus,
        product_families=product_families,
        production_horizon_options=horizons,
        suggested_production_horizon="shift",
        warnings=warnings,
    )


def _platform_control_config() -> Dict[str, Any]:
    base_url = (os.getenv("TIEMAC_API_BASE_URL") or "").strip().rstrip("/")
    api_key = (os.getenv("TIEMAC_API_KEY") or "").strip()
    timeout_seconds = float((os.getenv("TIEMAC_PLATFORM_TIMEOUT_SECONDS") or "8").strip())
    path_template = (os.getenv("TIEMAC_VCPPS_CONTROL_PATH_TEMPLATE") or "/vcpps/{vcppsId}").strip()
    return {
        "base_url": base_url,
        "api_key": api_key,
        "timeout_seconds": timeout_seconds,
        "path_template": path_template,
    }


def _platform_control_missing_warnings(config: Dict[str, Any]) -> List[str]:
    warnings: List[str] = []
    if not config.get("base_url"):
        warnings.append("Missing backend setting TIEMAC_API_BASE_URL")
    if not config.get("api_key"):
        warnings.append("Missing backend setting TIEMAC_API_KEY")
    return warnings


def _resolve_control_path(path_template: str, vcpps_id: str) -> str:
    encoded_id = quote(vcpps_id, safe="")
    template = path_template or "/vcpps/{vcppsId}"
    if "{vcppsId}" in template:
        return template.replace("{vcppsId}", encoded_id)
    if "{vcpps_id}" in template:
        return template.replace("{vcpps_id}", encoded_id)
    normalized = template.rstrip("/")
    if not normalized:
        normalized = "/vcpps"
    return f"{normalized}/{encoded_id}"


def _candidate_control_paths(path_template: str, vcpps_id: str) -> List[str]:
    primary = _resolve_control_path(path_template, vcpps_id)
    candidates: List[str] = [primary]

    normalized = primary.strip()
    if normalized.startswith("/vcpps/"):
        candidates.append(f"/api{normalized}")
    elif normalized.startswith("/api/vcpps/"):
        candidates.append(normalized[len("/api"):])

    deduped: List[str] = []
    seen: set[str] = set()
    for candidate in candidates:
        item = candidate.strip()
        if not item or item in seen:
            continue
        seen.add(item)
        deduped.append(item)
    return deduped


def _platform_request_json(
    *,
    method: str,
    url: str,
    api_key: str,
    timeout_seconds: float,
    payload: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    headers = {
        "Accept": "application/json",
        "X-API-Key": api_key,
    }
    body = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload).encode("utf-8")

    request = Request(url=url, headers=headers, data=body, method=method)
    with urlopen(request, timeout=timeout_seconds) as response:
        status_code = getattr(response, "status", None) or response.getcode()
        raw_body = response.read().decode("utf-8")

    parsed: Any = None
    if raw_body:
        try:
            parsed = json.loads(raw_body)
        except json.JSONDecodeError:
            parsed = {"raw": raw_body}

    return {
        "status_code": int(status_code),
        "body": parsed,
    }


def _http_error_body(exc: HTTPError) -> Dict[str, Any]:
    raw_body = ""
    try:
        raw_body = exc.read().decode("utf-8")
    except Exception:
        raw_body = ""

    if raw_body:
        try:
            parsed = json.loads(raw_body)
            if isinstance(parsed, dict):
                return parsed
            return {"detail": parsed}
        except json.JSONDecodeError:
            return {"detail": raw_body}

    reason = exc.reason if getattr(exc, "reason", None) else str(exc)
    return {"detail": reason}


def proxy_platform_vcpps_request(
    *,
    vcpps_id: str,
    method: str,
    resource_path: str = "",
    payload: Optional[Dict[str, Any]] = None,
    query_params: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """Proxy a platform API request under /vcpps/{vcppsId}/... and preserve upstream status/body."""
    config = _platform_control_config()
    missing = _platform_control_missing_warnings(config)
    if missing:
        return {
            "status_code": 503,
            "body": {
                "detail": "Platform API is unavailable because backend configuration is incomplete.",
                "warnings": missing,
            },
        }

    control_path = _resolve_control_path(config["path_template"], vcpps_id).rstrip("/")
    suffix = (resource_path or "").strip()
    if suffix:
        control_path = f"{control_path}/{suffix.lstrip('/')}"

    url = f"{config['base_url']}{control_path}"
    if query_params:
        safe_query = {str(k): str(v) for k, v in query_params.items() if v is not None and str(v).strip()}
        if safe_query:
            url = f"{url}?{urlencode(safe_query)}"

    try:
        return _platform_request_json(
            method=method.upper(),
            url=url,
            api_key=config["api_key"],
            timeout_seconds=config["timeout_seconds"],
            payload=payload,
        )
    except HTTPError as exc:
        return {
            "status_code": int(exc.code or 500),
            "body": _http_error_body(exc),
        }
    except (URLError, TimeoutError) as exc:
        return {
            "status_code": 503,
            "body": {
                "detail": "Could not reach the upstream platform API.",
                "error": str(exc),
            },
        }
    except Exception as exc:
        return {
            "status_code": 500,
            "body": {
                "detail": "Unexpected platform API proxy failure.",
                "error": str(exc),
            },
        }


def _extract_status_field(payload: Any) -> Optional[str]:
    if isinstance(payload, dict):
        for key in ("status", "simulation_status", "simulationStatus", "state"):
            value = payload.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip().lower()

        nested = payload.get("payload")
        if isinstance(nested, dict):
            nested_status = _extract_status_field(nested)
            if nested_status:
                return nested_status

        for key in ("data", "result"):
            nested_value = payload.get(key)
            if isinstance(nested_value, dict):
                nested_status = _extract_status_field(nested_value)
                if nested_status:
                    return nested_status

    return None


def _extract_ai_control_field(payload: Any) -> Optional[str]:
    if isinstance(payload, dict):
        for key in ("aiControl", "ai_control", "aicontrol"):
            value = payload.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip().lower()

        nested = payload.get("payload")
        if isinstance(nested, dict):
            nested_value = _extract_ai_control_field(nested)
            if nested_value:
                return nested_value

        for key in ("data", "result"):
            nested_value = payload.get(key)
            if isinstance(nested_value, dict):
                ai_value = _extract_ai_control_field(nested_value)
                if ai_value:
                    return ai_value

    return None


def build_vcpps_simulation_state(vcpps_id: str, tenant_id: Optional[str] = None) -> VCPPSSimulationStateResponse:
    config = _platform_control_config()
    missing = _platform_control_missing_warnings(config)
    if missing:
        return VCPPSSimulationStateResponse(
            vcpps_id=vcpps_id,
            controls_available=False,
            source="unavailable",
            message="Simulation controls are unavailable because backend platform configuration is missing.",
            warnings=missing,
        )

    try:
        listing = build_vcpps_list(tenant_id)
        chosen = next((item for item in listing.items if item.id == vcpps_id), None)

        if chosen is None:
            return VCPPSSimulationStateResponse(
                vcpps_id=vcpps_id,
                controls_available=True,
                source="live",
                message="Simulation state could not be determined for the selected plant.",
                warnings=["The selected vCPPS was not found for the current tenant."],
            )

        status_value = (chosen.status or "").strip().lower()
        if status_value not in {"running", "stopped"}:
            status_value = None

        message = "Simulation state retrieved from platform API."
        if not status_value:
            message = "Simulation state is currently unknown for the selected plant."

        return VCPPSSimulationStateResponse(
            vcpps_id=vcpps_id,
            simulation_status=status_value,
            controls_available=True,
            source="live",
            message=message,
        )
    except Exception as exc:
        logger.warning("Simulation state fetch failed for vcpps_id=%s: %s", vcpps_id, exc)
        return VCPPSSimulationStateResponse(
            vcpps_id=vcpps_id,
            controls_available=True,
            source="unavailable",
            message="Could not read the current simulation state from the platform API.",
            warnings=[str(exc)],
        )


def control_vcpps_simulation(vcpps_id: str, requested_state: str) -> VCPPSSimulationControlResponse:
    desired = (requested_state or "").strip().lower()
    if desired not in {"running", "stopped"}:
        return VCPPSSimulationControlResponse(
            vcpps_id=vcpps_id,
            requested_state=desired or "unknown",
            success=False,
            source="unavailable",
            message="Requested simulation state is invalid. Use 'running' or 'stopped'.",
        )

    config = _platform_control_config()
    missing = _platform_control_missing_warnings(config)
    if missing:
        return VCPPSSimulationControlResponse(
            vcpps_id=vcpps_id,
            requested_state=desired,
            success=False,
            source="unavailable",
            message="Simulation control is unavailable because backend platform configuration is missing.",
            warnings=missing,
        )

    control_paths = _candidate_control_paths(config["path_template"], vcpps_id)
    if not control_paths:
        control_paths = [_resolve_control_path(config["path_template"], vcpps_id)]

    try:
        final_response: Optional[Dict[str, Any]] = None
        last_http_error: Optional[HTTPError] = None

        for control_path in control_paths:
            control_url = f"{config['base_url']}{control_path}"
            try:
                if desired == "stopped":
                    _platform_request_json(
                        method="PATCH",
                        url=control_url,
                        api_key=config["api_key"],
                        timeout_seconds=config["timeout_seconds"],
                        payload={"aiControl": "yes"},
                    )
                    final_response = _platform_request_json(
                        method="PATCH",
                        url=control_url,
                        api_key=config["api_key"],
                        timeout_seconds=config["timeout_seconds"],
                        payload={"status": "stopped"},
                    )
                else:
                    final_response = _platform_request_json(
                        method="PATCH",
                        url=control_url,
                        api_key=config["api_key"],
                        timeout_seconds=config["timeout_seconds"],
                        payload={"aiControl": "yes", "status": "running"},
                    )
                break
            except HTTPError as exc:
                last_http_error = exc
                if int(exc.code or 0) == 404:
                    logger.warning(
                        "Simulation control path returned 404 for vcpps_id=%s desired=%s path=%s; trying next candidate if available",
                        vcpps_id,
                        desired,
                        control_path,
                    )
                    continue
                raise

        if final_response is None:
            if last_http_error is not None:
                raise last_http_error
            raise RuntimeError("No simulation control path candidates succeeded")

        payload = final_response.get("body")
        status_value = _extract_status_field(payload) or desired
        ai_control_value = _extract_ai_control_field(payload) or "yes"

        return VCPPSSimulationControlResponse(
            vcpps_id=vcpps_id,
            requested_state=desired,
            success=True,
            simulation_status=status_value,
            ai_control=ai_control_value,
            source="live",
            message=f"Simulation state updated to '{status_value}'.",
        )
    except HTTPError as exc:
        logger.warning("Simulation control HTTP error for vcpps_id=%s desired=%s: %s", vcpps_id, desired, exc)
        return VCPPSSimulationControlResponse(
            vcpps_id=vcpps_id,
            requested_state=desired,
            success=False,
            source="unavailable",
            message="Platform API rejected the simulation control request.",
            warnings=[f"HTTP {exc.code}: {exc.reason or str(exc)}"],
        )
    except (URLError, TimeoutError) as exc:
        logger.warning("Simulation control transport error for vcpps_id=%s desired=%s: %s", vcpps_id, desired, exc)
        return VCPPSSimulationControlResponse(
            vcpps_id=vcpps_id,
            requested_state=desired,
            success=False,
            source="unavailable",
            message="Could not reach the platform API while updating simulation state.",
            warnings=[str(exc)],
        )
    except Exception as exc:
        logger.warning("Simulation control failed for vcpps_id=%s desired=%s: %s", vcpps_id, desired, exc)
        return VCPPSSimulationControlResponse(
            vcpps_id=vcpps_id,
            requested_state=desired,
            success=False,
            source="unavailable",
            message="Simulation control request failed unexpectedly.",
            warnings=[str(exc)],
        )


# ─── Dashboard (combined) ───────────────────────────────────────────────────────────

def build_dashboard(context: Optional[Dict[str, Any]] = None, zone_status: Optional[List[ZoneCard]] = None) -> DashboardResponse:
    """
    Combined dashboard.

    Priority order:
    1) If runId is present and we have persisted run outputs in Mongo, return those.
    2) Otherwise fall back to current file-backed/demo behavior (with live zone telemetry heuristic when available).
    """
    run_id = (context or {}).get("runId") or ""
    effective_selected_models = normalize_selected_descriptive_models(context, default_to_all=True)
    selected_model_set = set(effective_selected_models)
    execution_status = build_execution_status(effective_selected_models)
    anomaly_selected = "anomaly_detection" in selected_model_set
    forecast_selected = "forecasting" in selected_model_set
    predictive_selected = "predictive_maintenance" in selected_model_set

    if run_id:
        stored, status = _run_output_store.get(str(run_id))
        if stored and isinstance(stored.get("payload"), dict):
            payload = apply_descriptive_model_gating_to_payload(stored["payload"], effective_selected_models)
            payload_meta = dict(payload.get("meta") or {})
            stored_meta = dict(stored.get("meta") or {})
            payload_meta.setdefault(
                "effective_selected_descriptive_models",
                stored_meta.get("selected_descriptive_models") or effective_selected_models,
            )
            payload_meta.setdefault(
                "model_execution_status",
                stored_meta.get("model_execution_status") or execution_status,
            )
            payload_meta.setdefault("run_output_lookup_status", status)
            payload_meta.setdefault("kpi_payload_after_load", _kpi_snapshot_from_payload(payload))
            payload["meta"] = payload_meta
            payload = apply_context_filters_to_dashboard_payload(payload, context)
            payload = _sanitize_operator_kpis(payload)
            try:
                return DashboardResponse(**payload)
            except Exception as exc:
                logger.warning("Run output store payload invalid for run_id=%s: %s", run_id, exc)
        tenant = str((context or {}).get("tenantId") or (context or {}).get("tenant") or "").strip()
        vcpps = str((context or {}).get("vcppsId") or (context or {}).get("vcpps") or "").strip()
        stream = str((context or {}).get("streamId") or (context or {}).get("stream") or "").strip() or None
        horizon = str((context or {}).get("horizon") or "").strip() or None
        raw_compute_status = str((context or {}).get("run_compute_status") or "").strip().lower()
        is_empty_window_failure = any(
            token in raw_compute_status
            for token in (
                "no_valid_rows",
                "no_valid_time_rows",
                "no_telemetry_rows",
                "empty_window",
                "empty_telemetry",
            )
        )
        if tenant and vcpps and not is_empty_window_failure:
            requested_sku_mode = str((context or {}).get("sku_mode") or "").strip() or None
            raw_sku_values = (context or {}).get("sku_values") or []
            if isinstance(raw_sku_values, str):
                requested_sku_values = [item.strip() for item in raw_sku_values.split(",") if item.strip()]
            elif isinstance(raw_sku_values, list):
                requested_sku_values = [str(item).strip() for item in raw_sku_values if str(item).strip()]
            else:
                requested_sku_values = []
            latest_doc, latest_status = _run_output_store.get_latest_for_scope(
                tenant=tenant,
                vcpps=vcpps,
                stream=stream,
                horizon=horizon,
                sku_mode=requested_sku_mode,
                sku_values=requested_sku_values,
                exclude_run_id=str(run_id),
            )
            if latest_doc and isinstance(latest_doc.get("payload"), dict):
                payload = apply_descriptive_model_gating_to_payload(latest_doc["payload"], effective_selected_models)
                payload_meta = dict(payload.get("meta") or {})
                payload_meta["served_from_previous_successful_run"] = True
                payload_meta["served_from_run_id"] = str(latest_doc.get("run_id") or "")
                payload_meta["active_run_id"] = str(run_id)
                payload_meta["latest_scope_lookup_status"] = latest_status
                if (context or {}).get("run_compute_status"):
                    payload_meta["kpi_unavailable_reason"] = str((context or {}).get("run_compute_status"))
                    payload_meta["insight_unavailable_reason"] = str((context or {}).get("run_compute_status"))
                    payload_meta["forecast_unavailable_reason"] = str((context or {}).get("run_compute_status"))
                    payload_meta["maintenance_unavailable_reason"] = str((context or {}).get("run_compute_status"))
                payload_meta.setdefault(
                    "effective_selected_descriptive_models",
                    (latest_doc.get("meta") or {}).get("selected_descriptive_models") or effective_selected_models,
                )
                payload_meta.setdefault(
                    "model_execution_status",
                    (latest_doc.get("meta") or {}).get("model_execution_status") or execution_status,
                )
                payload_meta.setdefault("kpi_payload_after_load", _kpi_snapshot_from_payload(payload))
                payload["meta"] = payload_meta
                payload = apply_context_filters_to_dashboard_payload(payload, context)
                payload = _sanitize_operator_kpis(payload)
                try:
                    return DashboardResponse(**payload)
                except Exception as exc:
                    logger.warning("Scoped latest run payload invalid for run_id=%s fallback=%s: %s", run_id, latest_doc.get("run_id"), exc)

    unavailable_reason = str((context or {}).get("run_compute_status") or "no_computed_results_available")
    human_unavailable_reason = _humanize_unavailable_reason(unavailable_reason)
    is_empty_window = any(
        token in unavailable_reason.lower()
        for token in (
            "no_valid_rows",
            "no_valid_time_rows",
            "no_telemetry_rows",
            "empty_window",
            "empty_telemetry",
        )
    )
    fallback_kpis: list[Dict[str, Any]] = []
    if is_empty_window:
        from .vcpps_sku import build_empty_window_kpi_cards, format_kpi_window_label

        ctx_window_label = format_kpi_window_label(
            (context or {}).get("window_start") or (context or {}).get("startTs"),
            (context or {}).get("window_end") or (context or {}).get("endTs"),
        )
        fallback_kpis = build_empty_window_kpi_cards(window_label=ctx_window_label)
    payload = {
        "kpis": fallback_kpis,
        "zoneStatus": [],
        "insight": _unavailable_insight(context, reason=unavailable_reason).model_dump() if anomaly_selected else {},
        "forecast": _unavailable_forecast(context, reason=unavailable_reason).model_dump() if forecast_selected else {},
        "maintenance": [],
        "meta": {
            "effective_selected_descriptive_models": effective_selected_models,
            "model_execution_status": execution_status,
            "data_status": "no_data" if is_empty_window else "unavailable",
            "data_reason": human_unavailable_reason,
            "data_reason_raw": unavailable_reason,
            "kpi_unavailable_reason": human_unavailable_reason,
            "insight_unavailable_reason": human_unavailable_reason,
            "forecast_unavailable_reason": human_unavailable_reason,
            "maintenance_unavailable_reason": human_unavailable_reason,
            "context_scope": _context_scope_label(context),
        },
    }
    payload = apply_descriptive_model_gating_to_payload(payload, effective_selected_models)
    payload = apply_context_filters_to_dashboard_payload(payload, context)
    payload = _sanitize_operator_kpis(payload)
    return DashboardResponse(**payload)


# ─── BaSyx proxy integration (active backend path) ───────────────────────────

def build_basyx_shells() -> BasyxShellsResponse:
    return get_basyx_shells()


def build_basyx_zones() -> BasyxZonesResponse:
    return get_basyx_zones()


def build_basyx_zone_detail(zone_id: str) -> Optional[BasyxZoneDetailResponse]:
    return get_basyx_zone_detail(zone_id)


def build_basyx_submodel_detail(submodel_id: str) -> Optional[BasyxSubmodelDetailResponse]:
    return get_basyx_submodel_detail(submodel_id)


def _pick_name(*values: Optional[str]) -> str:
    for value in values:
        if value and str(value).strip():
            return str(value).strip()
    return "unknown"


def _build_machine_child_nodes(submodel: BasyxSubmodelSummary) -> List[Dict[str, Any]]:
    child_nodes: List[Dict[str, Any]] = []
    for idx, element in enumerate(submodel.elementSummaries or []):
        element_id = element.get("idShort") or f"element-{idx + 1}"
        child_nodes.append(
            {
                "id": f"{submodel.id}:{element_id}",
                "name": str(element_id),
                "node_type": "submodel_element",
                "model_type": element.get("modelType"),
                "value": element.get("value"),
            }
        )
    return child_nodes


def build_live_plant_hierarchy(
    tenant: str,
    vcpps: str,
    sku: Optional[str] = None,
) -> Optional[PlantHierarchyResponse]:
    """Builds hierarchy from active BaSyx proxy data. Returns None if no zones are available."""
    zones_response = get_basyx_zones()
    if zones_response.source == "fallback" or not zones_response.items:
        logger.warning("Plant hierarchy live builder skipped BaSyx fallback or empty zones")
        return None

    process_areas: List[PlantHierarchyProcessArea] = []
    for zone in zones_response.items:
        machines: List[PlantHierarchyMachine] = []

        for submodel in zone.submodels:
            machine_name = _pick_name(submodel.idShort, submodel.description, submodel.id)
            machines.append(
                PlantHierarchyMachine(
                    id=submodel.id,
                    name=machine_name,
                    sensor_count=submodel.elementCount,
                    actuator_count=0,
                    is_paused=False,
                    machine_kind=submodel.kind,
                    child_nodes=_build_machine_child_nodes(submodel),
                )
            )

        process_areas.append(
            PlantHierarchyProcessArea(
                id=zone.zoneId,
                name=_pick_name(zone.zoneName, zone.idShort, zone.zoneId),
                machines=machines,
            )
        )

    resolved_sku = sku or "basyx-live"
    warning: Optional[str] = None
    if zones_response.source == "fallback":
        warning = "BaSyx live hierarchy unavailable; showing deterministic fallback hierarchy."

    storage_backend = "basyx_live" if zones_response.source == "live" else "basyx_fallback"
    return PlantHierarchyResponse(
        tenant=tenant,
        vcpps=vcpps,
        sku=resolved_sku,
        source=zones_response.source,
        storage_backend=storage_backend,
        requested_tenant=tenant,
        requested_vcpps=vcpps,
        resolved_tenant=tenant,
        resolved_vcpps=vcpps,
        requested_sku=sku,
        resolved_sku=resolved_sku,
        warning=warning,
        process_areas=process_areas,
    )


def _normalize_text(*values: Optional[str]) -> str:
    joined = " ".join(str(value) for value in values if value)
    return re.sub(r"[^a-z0-9]+", " ", joined.lower()).strip()


def _to_text(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, dict):
        return f"{len(value)} fields"
    if isinstance(value, list):
        return f"{len(value)} items"
    text = str(value).strip()
    if re.match(r"^[a-z][a-z0-9+\-.]*://", text.lower()):
        humanized = _humanize_operator_label(text)
        return humanized or "Reference available"
    return text if text else None


def _humanize_operator_label(value: Optional[str], fallback: str = "Unknown") -> str:
    if not value:
        return fallback

    raw = str(value).strip()
    if not raw:
        return fallback

    if re.match(r"^[a-z][a-z0-9+\-.]*://", raw.lower()):
        parsed = urlparse(raw)
        candidate = parsed.fragment or parsed.path or parsed.netloc
        raw = unquote((candidate or raw).strip("/"))
        if "/" in raw:
            raw = raw.split("/")[-1]

    raw = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", raw)
    raw = re.sub(r"[_:/\\.\-]+", " ", raw)
    tokens = [token for token in raw.split() if token]
    noisy_tokens = {
        "aas",
        "submodel",
        "submodels",
        "urn",
        "http",
        "https",
        "www",
        "com",
        "org",
        "net",
    }
    cleaned = [token for token in tokens if token.lower() not in noisy_tokens]
    chosen = cleaned or tokens
    if not chosen:
        return fallback

    label = " ".join(chosen)
    label = re.sub(r"\s+", " ", label).strip()
    if not label:
        return fallback
    return label.title()


def _normalized_scope_token(value: Optional[str]) -> str:
    if not value:
        return ""
    return re.sub(r"[^a-z0-9]", "", value.lower())


def _zone_scope_text(zone: Any) -> str:
    parts: List[str] = [
        getattr(zone, "zoneId", "") or "",
        getattr(zone, "zoneName", "") or "",
        getattr(zone, "idShort", "") or "",
        getattr(zone, "globalAssetId", "") or "",
    ]

    for submodel in getattr(zone, "submodels", []) or []:
        parts.extend([
            submodel.id or "",
            submodel.idShort or "",
            submodel.description or "",
            " ".join(submodel.semanticIds or []),
        ])

    return _normalized_scope_token(" ".join(parts))


def _select_context_scoped_zones(
    zones: List[Any],
    tenant: str,
    vcpps: str,
    sku: Optional[str],
) -> List[Any]:
    if not zones:
        return []

    vcpps_token = _normalized_scope_token(vcpps)
    tenant_token = _normalized_scope_token(tenant)
    sku_token = _normalized_scope_token(sku) if sku else ""

    if not vcpps_token:
        return list(zones)

    scored: List[tuple[int, Any]] = []
    for zone in zones:
        haystack = _zone_scope_text(zone)
        score = 0
        if vcpps_token and vcpps_token in haystack:
            score += 10
        if tenant_token and tenant_token in haystack:
            score += 3
        if sku_token and sku_token in haystack:
            score += 2
        if score > 0:
            scored.append((score, zone))

    if not scored:
        return []

    max_score = max(score for score, _ in scored)
    threshold = max(1, max_score - 2)
    return [zone for score, zone in scored if score >= threshold]


def _classify_submodel_for_operator(submodel: BasyxSubmodelSummary) -> str:
    text = _normalize_text(submodel.id, submodel.idShort, submodel.description, " ".join(submodel.semanticIds or []))
    if any(token in text for token in ("process area", "processarea", "workflow", "line overview")):
        return "operating"
    if any(token in text for token in ("nameplate", "manufacturer", "serial", "part number", "partnumber")):
        return "nameplate"
    if any(token in text for token in ("sensor", "measurement", "telemetry", "signal", "temperature", "pressure", "flow")):
        return "sensors"
    if any(token in text for token in ("actuator", "valve", "motor", "drive", "pump", "switch", "relay")):
        return "actuators"
    if any(token in text for token in ("technical", "spec", "rating", "capacity", "setpoint")):
        return "technical"
    if any(token in text for token in ("safety", "alarm", "interlock", "hazard", "guard")):
        return "safety"
    if any(token in text for token in ("documentation", "handover", "manual", "sop", "drawing", "instruction")):
        return "documentation"
    return "machine"


def _detail_items_from_element_summaries(element_summaries: List[Dict[str, Any]], limit: int = 8) -> List[PlantHierarchyV2DetailItem]:
    items: List[PlantHierarchyV2DetailItem] = []
    for idx, element in enumerate(element_summaries[:limit]):
        label = str(element.get("idShort") or f"Signal {idx + 1}")
        items.append(
            PlantHierarchyV2DetailItem(
                label=label,
                value=_to_text(element.get("value")),
            )
        )
    return items


def _payload_collection_count(value: Any) -> int:
    """Full sensor or actuator count. The detail list may be shorter."""
    if isinstance(value, dict) or isinstance(value, list):
        return len(value)
    return 0


def _detail_items_from_payload(value: Any, default_label_prefix: str, limit: int = 8) -> List[PlantHierarchyV2DetailItem]:
    items: List[PlantHierarchyV2DetailItem] = []

    if isinstance(value, dict):
        for idx, (key, raw) in enumerate(value.items()):
            if idx >= limit:
                break
            items.append(
                PlantHierarchyV2DetailItem(
                    label=_humanize_operator_label(str(key), fallback=f"{default_label_prefix} {idx + 1}"),
                    value=_to_text(raw),
                )
            )
        return items

    if isinstance(value, list):
        for idx, raw in enumerate(value[:limit]):
            if isinstance(raw, dict):
                label = _humanize_operator_label(
                    str(raw.get("name") or raw.get("id") or raw.get("idShort") or raw.get("type") or f"{default_label_prefix} {idx + 1}"),
                    fallback=f"{default_label_prefix} {idx + 1}",
                )
                if raw.get("name"):
                    label = asset_display_label(label, raw.get("id"))
                candidate_value = raw.get("value")
                if candidate_value is None:
                    candidate_value = raw.get("state")
                if candidate_value is None:
                    candidate_value = raw.get("unit")
                items.append(PlantHierarchyV2DetailItem(label=label, value=_to_text(candidate_value)))
            else:
                items.append(PlantHierarchyV2DetailItem(label=f"{default_label_prefix} {idx + 1}", value=_to_text(raw)))
        return items

    text = _to_text(value)
    if text is not None:
        items.append(PlantHierarchyV2DetailItem(label=default_label_prefix, value=text))
    return items


def _score_submodel_match(machine_submodel: BasyxSubmodelSummary, support_submodel: BasyxSubmodelSummary) -> int:
    machine_tokens = set(_normalize_text(machine_submodel.id, machine_submodel.idShort, machine_submodel.description).split())
    support_tokens = set(_normalize_text(support_submodel.id, support_submodel.idShort, support_submodel.description).split())
    if not machine_tokens or not support_tokens:
        return 0
    return len(machine_tokens.intersection(support_tokens))


def _summarize_machine_detail(detail: PlantHierarchyV2MachineDetail) -> str:
    sensor_count = len(detail.sensors)
    actuator_count = len(detail.actuators)
    return (
        f"{sensor_count} sensor signals and {actuator_count} actuator signals available for workflow scoping."
    )


def _operator_machine_label(machine_id: str, machine_name: str) -> str:
    raw_id = str(machine_id or "").strip()
    raw_name = str(machine_name or "").strip()

    normalized_name = re.sub(r"[^a-z0-9]+", "", raw_name.lower())
    if normalized_name and re.fullmatch(r"finishe?d?\d*", normalized_name):
        return f"Machine {raw_id or raw_name}"

    label = _humanize_operator_label(raw_name or raw_id, fallback=f"Machine {raw_id or 'Unknown'}")

    normalized_id = re.sub(r"[^A-Z0-9]+", "", raw_id.upper())
    normalized_label = re.sub(r"[^A-Z0-9]+", "", label.upper())
    if normalized_id and normalized_id == normalized_label:
        return f"Machine {raw_id}"
    return asset_display_label(label, raw_id)


def _build_machine_from_submodels(
    zone_id: str,
    zone_name: str,
    machine_submodel: BasyxSubmodelSummary,
    support_submodels: List[tuple[str, BasyxSubmodelSummary]],
) -> PlantHierarchyV2Machine:
    base_detail = PlantHierarchyV2MachineDetail(
        technical=_detail_items_from_element_summaries(machine_submodel.elementSummaries),
        technical_details={
            "zone_id": zone_id,
            "zone_name": zone_name,
            "primary_submodel_id": machine_submodel.id,
            "primary_submodel_id_short": machine_submodel.idShort,
            "support_submodel_ids": [item.id for _, item in support_submodels],
        },
    )

    for category, submodel in support_submodels:
        items = _detail_items_from_element_summaries(submodel.elementSummaries)
        if not items and submodel.description:
            items = [PlantHierarchyV2DetailItem(label="Description", value=submodel.description)]

        if category == "nameplate":
            base_detail.nameplate.extend(items)
        elif category == "sensors":
            base_detail.sensors.extend(items)
        elif category == "actuators":
            base_detail.actuators.extend(items)
        elif category == "technical":
            base_detail.technical.extend(items)
        elif category == "operating":
            base_detail.operating.extend(items)
        elif category == "safety":
            base_detail.safety.extend(items)
        elif category == "documentation":
            base_detail.documentation.extend(items)

    detail_sections_available = [
        section
        for section in ("nameplate", "sensors", "actuators", "technical", "operating", "safety", "documentation")
        if getattr(base_detail, section)
    ]
    base_detail.unavailable_sections = [
        section
        for section in ("nameplate", "sensors", "actuators", "technical", "operating", "safety", "documentation")
        if not getattr(base_detail, section)
    ]
    base_detail.summary = _summarize_machine_detail(base_detail)

    machine_label = _humanize_operator_label(
        machine_submodel.description or machine_submodel.idShort or machine_submodel.id,
        fallback="Machine",
    )
    return PlantHierarchyV2Machine(
        id=f"{zone_id}::{machine_submodel.id}",
        label=machine_label,
        status="ready",
        kind=_humanize_operator_label(machine_submodel.kind, fallback="Machine asset") if machine_submodel.kind else None,
        sensor_count=len(base_detail.sensors),
        actuator_count=len(base_detail.actuators),
        detail_sections_available=detail_sections_available,
        detail=base_detail,
    )


def _selection_summary(process_areas: List[PlantHierarchyV2ProcessArea]) -> PlantHierarchyV2SelectionSummary:
    total_process_areas = len(process_areas)
    total_machines = sum(len(area.machines) for area in process_areas)
    return PlantHierarchyV2SelectionSummary(
        total_process_areas=total_process_areas,
        total_machines=total_machines,
        default_selected_process_areas=total_process_areas,
        default_selected_machines=total_machines,
    )


def _build_telemetry_operator_plant_hierarchy_v2(
    tenant: str,
    vcpps: str,
    sku: Optional[str],
    horizon: Optional[str],
    time_window_start_utc: Optional[str],
    time_window_end_utc: Optional[str],
    run_id: Optional[str],
) -> Optional[PlantHierarchyV2Response]:
    lookback_minutes = int(os.getenv("INFLUX_HIERARCHY_LOOKBACK_MINUTES", "1440"))
    frame = _query_influx_zone_rows(
        vcpps,
        lookback_minutes,
        time_window_start_utc=time_window_start_utc,
        time_window_end_utc=time_window_end_utc,
        tenant_hint=tenant or None,
    )
    if frame is None or frame.empty:
        return None

    required = {"pa", "machine"}
    if not required.issubset(set(frame.columns)):
        return None

    telemetry = frame.copy()
    telemetry = telemetry.dropna(subset=["pa", "machine"])
    if telemetry.empty:
        return None

    process_areas: List[PlantHierarchyV2ProcessArea] = []
    warnings: List[str] = [
        "Hierarchy scope is derived from live telemetry identifiers to preserve deterministic filtering alignment."
    ]

    for pa_value, pa_group in telemetry.groupby("pa"):
        pa_raw = str(pa_value).strip()
        if not pa_raw:
            continue

        area_id = pa_raw.lower()
        area_label = f"Process Area {pa_raw}"
        machines: List[PlantHierarchyV2Machine] = []

        for machine_value, machine_group in pa_group.groupby("machine"):
            machine_raw = str(machine_value).strip()
            if not machine_raw:
                continue

            machine_name = machine_raw
            if "machineName" in machine_group.columns:
                machine_name_values = [
                    str(item).strip()
                    for item in machine_group["machineName"].dropna().astype(str).tolist()
                    if str(item).strip()
                ]
                if machine_name_values:
                    machine_name = machine_name_values[-1]

            machine_id = machine_raw.lower()
            machine_label = _operator_machine_label(machine_raw, machine_name)

            sensor_names: List[str] = []
            if "sensor" in machine_group.columns:
                sensor_names = sorted(
                    {
                        str(sensor).strip()
                        for sensor in machine_group["sensor"].dropna().astype(str).tolist()
                        if str(sensor).strip()
                    }
                )

            sensor_items = [
                PlantHierarchyV2DetailItem(label=sensor)
                for sensor in sensor_names[:12]
            ]

            telemetry_row_count = int(len(machine_group))
            telemetry_row_count_label = f"{telemetry_row_count:,}"

            detail = PlantHierarchyV2MachineDetail(
                summary=(
                    f"Telemetry-aligned machine with {len(sensor_names)} sensor channels and {telemetry_row_count_label} telemetry rows in process area {pa_raw}."
                ),
                sensors=sensor_items,
                operating=[
                    PlantHierarchyV2DetailItem(label="Telemetry rows", value=telemetry_row_count_label),
                    PlantHierarchyV2DetailItem(label="Telemetry source", value="timescale.sensor_telemetry"),
                ],
                technical_details={
                    "source": "live_telemetry",
                    "process_area": area_id,
                    "machine": machine_id,
                    "machine_scope_key": f"{area_id}::{machine_id}",
                    "telemetry_row_count": telemetry_row_count,
                },
            )
            detail.unavailable_sections = [
                section
                for section in ("nameplate", "actuators", "technical", "safety", "documentation")
                if not getattr(detail, section)
            ]

            detail_sections_available = [
                section
                for section in ("nameplate", "sensors", "actuators", "technical", "operating", "safety", "documentation")
                if getattr(detail, section)
            ]

            machines.append(
                PlantHierarchyV2Machine(
                    id=machine_id,
                    label=machine_label,
                    status="ready",
                    kind="Telemetry asset",
                    sensor_count=len(sensor_names),
                    actuator_count=0,
                    detail_sections_available=detail_sections_available,
                    detail=detail,
                )
            )

        machines.sort(key=lambda item: _normalize_text(item.id))
        process_areas.append(
            PlantHierarchyV2ProcessArea(
                id=area_id,
                label=area_label,
                status="ready" if machines else "not_available",
                machine_count=len(machines),
                selected_default=True,
                machines=machines,
            )
        )

    if not process_areas:
        return None

    process_areas.sort(key=lambda item: _normalize_text(item.id))
    resolved_sku = sku or "not_provided"
    return PlantHierarchyV2Response(
        source="live",
        storage_backend="timescale_live_hierarchy",
        warning="Telemetry-aligned hierarchy is active for workflow scope selection.",
        warnings=warnings,
        context=PlantHierarchyV2ContextSummary(
            tenant=tenant,
            vcpps=vcpps,
            sku=resolved_sku,
            requested_sku=sku,
            horizon=horizon,
            time_window_start_utc=time_window_start_utc,
            time_window_end_utc=time_window_end_utc,
            run_id=run_id,
        ),
        selection_summary=_selection_summary(process_areas),
        process_areas=process_areas,
    )


def build_live_operator_plant_hierarchy_v2(
    tenant: str,
    vcpps: str,
    sku: Optional[str] = None,
    horizon: Optional[str] = None,
    time_window_start_utc: Optional[str] = None,
    time_window_end_utc: Optional[str] = None,
    run_id: Optional[str] = None,
) -> Optional[PlantHierarchyV2Response]:
    telemetry_candidate = _build_telemetry_operator_plant_hierarchy_v2(
        tenant=tenant,
        vcpps=vcpps,
        sku=sku,
        horizon=horizon,
        time_window_start_utc=time_window_start_utc,
        time_window_end_utc=time_window_end_utc,
        run_id=run_id,
    )
    if telemetry_candidate is not None:
        return telemetry_candidate
    logger.info(
        "Plant hierarchy v2 telemetry scope unavailable for tenant=%s vcpps=%s sku=%s; falling back to payload-scoped hierarchy",
        tenant,
        vcpps,
        sku,
    )
    return None


def build_operator_plant_hierarchy_v2_from_payload(
    payload: Dict[str, Any],
    requested_tenant: str,
    requested_vcpps: str,
    requested_sku: Optional[str],
    resolved_sku: str,
    storage_backend: str,
    horizon: Optional[str] = None,
    time_window_start_utc: Optional[str] = None,
    time_window_end_utc: Optional[str] = None,
    run_id: Optional[str] = None,
    warning: Optional[str] = None,
) -> PlantHierarchyV2Response:
    tenant = str(payload.get("companyId", "")) or requested_tenant
    vcpps = str(payload.get("vcppsId", "")) or requested_vcpps
    from .vcpps_sku import process_areas_by_sku_from_payload

    process_areas_by_sku = process_areas_by_sku_from_payload(payload)
    areas_for_sku = process_areas_by_sku.get(resolved_sku) or []
    paused_machines = set(payload.get("pausedMachines") or [])

    process_areas: List[PlantHierarchyV2ProcessArea] = []
    for area in areas_for_sku:
        area_id = str(area.get("id") or area.get("name") or "area")
        area_label = _humanize_operator_label(str(area.get("name") or area_id), fallback="Process Area")
        machines: List[PlantHierarchyV2Machine] = []

        for idx, machine in enumerate(area.get("machineries") or []):
            machine_name = _humanize_operator_label(str(machine.get("name") or f"Machine {idx + 1}"), fallback=f"Machine {idx + 1}")
            machine_id_raw = machine.get("id")
            machine_id = str(machine_id_raw) if machine_id_raw not in (None, "") else f"{area_id}::{idx + 1}"

            sensor_items = _detail_items_from_payload(machine.get("sensors") or [], "Sensor")
            actuator_items = _detail_items_from_payload(machine.get("actuators") or [], "Actuator")
            nameplate_items = _detail_items_from_payload(machine.get("nameplate") or {}, "Nameplate")
            technical_items = _detail_items_from_payload(machine.get("technicalData") or machine.get("technical_data") or {}, "Technical")
            operating_items = _detail_items_from_payload(machine.get("processParameters") or machine.get("operating") or {}, "Operating")
            safety_items = _detail_items_from_payload(machine.get("safety") or machine.get("safetyInfo") or {}, "Safety")
            documentation_items = _detail_items_from_payload(machine.get("documentation") or machine.get("handoverDocumentation") or {}, "Document")

            detail = PlantHierarchyV2MachineDetail(
                summary=f"{len(sensor_items)} sensor signals and {len(actuator_items)} actuator signals available for workflow scoping.",
                nameplate=nameplate_items,
                sensors=sensor_items,
                actuators=actuator_items,
                technical=technical_items,
                operating=operating_items,
                safety=safety_items,
                documentation=documentation_items,
                technical_details={
                    "source": "vcpps_payload",
                    "payload_machine_keys": sorted(str(key) for key in machine.keys()),
                },
            )
            detail.unavailable_sections = [
                section
                for section in ("nameplate", "sensors", "actuators", "technical", "operating", "safety", "documentation")
                if not getattr(detail, section)
            ]
            detail_sections_available = [
                section
                for section in ("nameplate", "sensors", "actuators", "technical", "operating", "safety", "documentation")
                if getattr(detail, section)
            ]

            paused_key = f"{area_label}.{machine_name}"
            status = "paused" if paused_key in paused_machines else "ready"
            machines.append(
                PlantHierarchyV2Machine(
                    id=f"{area_id}::{machine_id}",
                    label=asset_display_label(machine_name, machine_id_raw),
                    status=status,
                    kind=_humanize_operator_label(_to_text(machine.get("machineKind") or machine.get("type")), fallback="Machine asset"),
                    sensor_count=_payload_collection_count(machine.get("sensors") or []),
                    actuator_count=_payload_collection_count(machine.get("actuators") or []),
                    detail_sections_available=detail_sections_available,
                    detail=detail,
                )
            )

        area_status = "ready"
        if not machines:
            area_status = "not_available"
        elif any(machine.status == "paused" for machine in machines):
            area_status = "partial"

        process_areas.append(
            PlantHierarchyV2ProcessArea(
                id=area_id,
                label=area_label,
                status=area_status,
                machine_count=len(machines),
                selected_default=True,
                machines=machines,
            )
        )

    source = "live" if storage_backend == "mongodb" else "fallback"
    warnings: List[str] = []
    if source == "fallback":
        warnings.append("Hierarchy source is fallback/demo. Some sections may be unavailable.")

    return PlantHierarchyV2Response(
        source=source,
        storage_backend=storage_backend,
        warning=warning,
        warnings=warnings,
        context=PlantHierarchyV2ContextSummary(
            tenant=tenant,
            vcpps=vcpps,
            sku=resolved_sku,
            requested_sku=requested_sku,
            horizon=horizon,
            time_window_start_utc=time_window_start_utc,
            time_window_end_utc=time_window_end_utc,
            run_id=run_id,
        ),
        selection_summary=_selection_summary(process_areas),
        process_areas=process_areas,
    )
