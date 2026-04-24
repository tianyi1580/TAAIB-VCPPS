from __future__ import annotations

import logging
import os
from typing import Any, Dict, Optional, Tuple

import pandas as pd

from .influx_native_pipeline import (
    build_bronze_frame,
    build_gold_frame,
    build_silver_frames,
    persist_layer_frames,
    summarize_layer_frames,
)
from .live_anomaly_model import score_live_gold_frame
from .live_forecast_model import score_live_forecast_frame
from .live_pdm_model import score_live_pdm_frame
from .model_lifecycle import build_runtime_model_lifecycle_meta
from .model_selection import (
    apply_descriptive_model_gating_to_payload,
    build_execution_status,
    normalize_selected_descriptive_models,
)
from .model_compatibility import build_model_compatibility_report
from .modeling_context_store import ModelingContextStore
from .run_pipeline_store import RunPipelineStore
from .run_output_store import RunOutputStore

logger = logging.getLogger(__name__)

_store = RunOutputStore()
_pipeline_store = RunPipelineStore()


def _safe_sql_literal(value: str) -> str:
    return (value or "").replace("'", "''")


def _get_influx_client():
    influx_host = os.getenv("INFLUX_HOST")
    influx_database = os.getenv("INFLUX_DATABASE")
    influx_token = os.getenv("INFLUX_TOKEN")
    if not influx_host or not influx_database or not influx_token:
        return None, "Missing INFLUX_HOST/INFLUX_DATABASE/INFLUX_TOKEN"
    try:
        from influxdb_client_3 import InfluxDBClient3
    except Exception as exc:
        return None, f"Influx client import failed: {exc}"
    return InfluxDBClient3(host=influx_host, database=influx_database, token=influx_token), None


def _query_df(client, query: str) -> Tuple[Optional[pd.DataFrame], Optional[str]]:
    try:
        table = client.query(query=query, language="sql")
    except Exception as exc:
        return None, f"Influx query execution failed: {exc}"
    if table is None:
        return None, "Influx query returned no table"
    try:
        return table.to_pandas(), None
    except Exception as exc:
        return None, f"Influx query result conversion failed: {exc}"


def _load_modeling_context(run_id: str) -> Tuple[Optional[Dict[str, Any]], str]:
    try:
        # Instantiate on demand so environment-backed storage resolution
        # matches the active backend process configuration.
        context_store = ModelingContextStore()
        doc, backend, status, warnings = context_store.get_session(run_id)
        if doc:
            if warnings:
                logger.warning(
                    "Run compute context loaded with warnings: run_id=%s backend=%s warnings=%s",
                    run_id,
                    backend,
                    "; ".join(warnings),
                )
            return doc, "ok"
        if warnings:
            return None, f"{status}: {'; '.join(warnings)}"
        return None, f"{status}:{backend}"
    except Exception as exc:
        return None, str(exc)


def _kpi_proxy_from_frame(frame: pd.DataFrame, window_seconds: float) -> Dict[str, float]:
    """
    Proxy KPIs derived from telemetry coverage and simple statistics.
    This is a placeholder until platform exposes true OEE/quality/downtime semantics.
    """
    row_count = float(len(frame))
    rows_per_hour = (row_count / max(window_seconds, 1.0)) * 3600.0
    # Treat "value" availability as a proxy for quality yield.
    quality_yield = float(frame["value"].notna().mean() * 100.0)
    # Downtime proxy: fraction of stale gaps above 2x median cadence.
    frame_sorted = frame.sort_values("time")
    diffs = frame_sorted["time"].diff().dt.total_seconds().dropna()
    if diffs.empty:
        downtime_minutes = 0.0
    else:
        med = float(diffs.median())
        downtime_minutes = float((diffs > (2.0 * med)).sum()) * (med / 60.0)
    # OEE proxy: combine quality proxy with utilization proxy from throughput coverage.
    utilization = min(1.0, rows_per_hour / 720.0)  # arbitrary scaling; kept explicit as proxy
    oee = max(0.0, min(100.0, quality_yield * utilization))
    return {
        "oee": oee,
        "throughput": rows_per_hour,
        "downtime_minutes": downtime_minutes,
        "quality_yield": quality_yield,
    }


def _zone_cards_from_frame(frame: pd.DataFrame, vcpps_id: str) -> list[Dict[str, Any]]:
    now_utc = pd.Timestamp.now(tz="UTC")
    cards: list[Dict[str, Any]] = []
    for pa, group in frame.groupby("pa"):
        zone_df = group.sort_values("time")
        latest = zone_df.iloc[-1]
        latest_time = latest["time"]
        latest_value = float(latest["value"])
        avg = float(zone_df["value"].mean())
        std = float(zone_df["value"].std(ddof=0))
        z = 0.0 if std <= 1e-9 else abs((latest_value - avg) / std)
        recency_s = float((now_utc - latest_time).total_seconds())
        if recency_s >= 600 or z >= 3.0:
            severity = "critical"
        elif recency_s >= 180 or z >= 2.0:
            severity = "high"
        elif recency_s >= 90 or z >= 1.2:
            severity = "medium"
        else:
            severity = "low"
        alerts_count = {"low": 0, "medium": 1, "high": 2, "critical": 3}[severity]
        cards.append(
            {
                "zoneId": str(pa).lstrip("P") if str(pa).upper().startswith("P") else str(pa),
                "zoneName": f"Process Area {pa}",
                "statusLabel": "Live telemetry (heuristic)",
                "severity": severity,
                "source": "live_influx",
                "alertsCount": alerts_count,
                "bullets": [
                    f"Source: Influx ({vcpps_id})",
                    f"Latest value: {latest_value:.3f}",
                    f"Avg/std: {avg:.3f}/{std:.3f}, z={z:.2f}",
                    f"Recency: {int(recency_s)}s",
                ],
                    "updatedAt": latest_time.isoformat(),
                "throughput": int(round(len(zone_df) * 3600.0 / max((zone_df['time'].max() - zone_df['time'].min()).total_seconds(), 1.0))),
                "alerts": None,
            }
        )
    return cards


def _resolve_sku_scope(ctx: Dict[str, Any]) -> tuple[str, list[str]]:
    sku_mode = str(ctx.get("sku_mode") or "single")
    sku_values = [str(item) for item in (ctx.get("sku_values") or []) if item]
    if not sku_values and ctx.get("sku"):
        sku_values = [str(ctx.get("sku"))]
    return sku_mode, sku_values


def _filter_frame_by_sku(frame: pd.DataFrame, sku_mode: str, sku_values: list[str]) -> pd.DataFrame:
    if not sku_values or "activeSku" not in frame.columns:
        return frame
    sku_series = frame["activeSku"].fillna("").astype(str)
    if sku_mode == "family":
        prefixes = tuple(value.lower() for value in sku_values)
        mask = sku_series.str.lower().map(lambda value: value.startswith(prefixes))
        return frame[mask]
    return frame[sku_series.isin(sku_values)]


def _throughput_scope_maps_from_frame(frame: pd.DataFrame, window_seconds: float) -> tuple[Dict[str, float], Dict[str, float]]:
    process_area_map: Dict[str, float] = {}
    machine_scope_map: Dict[str, float] = {}

    denom = max(window_seconds, 1.0)
    for pa_value, pa_group in frame.groupby("pa", dropna=False):
        pa_raw = str(pa_value or "").strip()
        if not pa_raw:
            continue
        process_area_map[pa_raw] = round((float(len(pa_group)) / denom) * 3600.0, 3)

    for (pa_value, machine_value), machine_group in frame.groupby(["pa", "machine"], dropna=False):
        pa_raw = str(pa_value or "").strip()
        machine_raw = str(machine_value or "").strip()
        if not pa_raw or not machine_raw:
            continue
        scope_key = f"{pa_raw}::{machine_raw}"
        machine_scope_map[scope_key] = round((float(len(machine_group)) / denom) * 3600.0, 3)

    return process_area_map, machine_scope_map


def _maintenance_items_from_frame(frame: pd.DataFrame) -> list[Dict[str, Any]]:
    items: list[Dict[str, Any]] = []
    now_utc = pd.Timestamp.now(tz="UTC")
    for (pa_value, machine_value), group in frame.groupby(["pa", "machine"], dropna=False):
        machine_df = group.sort_values("time")
        machine = str(machine_value or "").strip() or "unknown-machine"
        zone_id = str(pa_value or "").strip().lstrip("P")
        latest_time = machine_df["time"].max()
        value_std = float(machine_df["value"].std(ddof=0) or 0.0)
        recency_hours = max(0.0, float((now_utc - latest_time).total_seconds()) / 3600.0)
        health_score = max(0.05, min(0.99, 1.0 - min(0.7, value_std / 50.0) - min(0.25, recency_hours / 72.0)))
        rul_hours = round(max(4.0, health_score * 120.0), 1)
        asset_name = str(machine_df["machineName"].dropna().iloc[-1]).strip() if "machineName" in machine_df.columns and machine_df["machineName"].notna().any() else ""
        if not asset_name:
            asset_name = f"Machine {machine}"
        items.append(
            {
                "assetId": machine,
                "assetName": asset_name,
                "zoneId": zone_id,
                "nextMaintenanceUtc": (latest_time + pd.Timedelta(hours=max(4.0, min(72.0, rul_hours / 2.0)))).isoformat(),
                "rulHours": rul_hours,
                "healthScore": round(health_score, 3),
                "recommendation": "Inspect this asset for sensor drift and mechanical wear before the next shift." if health_score < 0.7 else "No immediate maintenance action. Continue routine monitoring.",
                "updatedAt": latest_time.isoformat(),
            }
        )
    items.sort(key=lambda item: (item["healthScore"], item["rulHours"]))
    return items[:8]


def _series_to_builtin(record: Dict[str, Any]) -> Dict[str, Any]:
    built: Dict[str, Any] = {}
    for key, value in record.items():
        if hasattr(value, "item"):
            try:
                built[key] = value.item()
                continue
            except Exception:
                pass
        if isinstance(value, pd.Timestamp):
            built[key] = value.isoformat()
        else:
            built[key] = value
    return built


def _build_bronze_layer(frame: pd.DataFrame, ctx: Dict[str, Any], start_ts: pd.Timestamp, end_ts: pd.Timestamp) -> Dict[str, Any]:
    pa_counts = frame.groupby("pa").size().sort_values(ascending=False)
    sensor_counts = frame.groupby("sensor").size().sort_values(ascending=False)
    sku_counts: Dict[str, int] = {}
    if "activeSku" in frame.columns:
        sku_counts = {str(k): int(v) for k, v in frame["activeSku"].fillna("").astype(str).value_counts().head(10).to_dict().items() if k}
    sample_cols = [c for c in ["time", "pa", "machine", "machineName", "sensor", "value", "activeSku", "userId"] if c in frame.columns]
    sample_rows = []
    for row in frame[sample_cols].sort_values("time").head(200).to_dict(orient="records"):
        normalized = _series_to_builtin(row)
        if isinstance(normalized.get("time"), pd.Timestamp):
            normalized["time"] = normalized["time"].isoformat()
        sample_rows.append(normalized)
    return {
        "layer": "bronze",
        "source": "influx_sensor",
        "tenant": str(ctx.get("tenant") or ""),
        "stream": str(ctx.get("stream") or ""),
        "time_window": {"start_utc": start_ts.isoformat(), "end_utc": end_ts.isoformat()},
        "row_count": int(len(frame)),
        "column_names": list(frame.columns),
        "process_area_counts": {str(k): int(v) for k, v in pa_counts.to_dict().items()},
        "sensor_counts_top10": {str(k): int(v) for k, v in sensor_counts.head(10).to_dict().items()},
        "sku_counts_top10": sku_counts,
        "sample_rows": sample_rows,
    }


def _build_silver_layer(frame: pd.DataFrame) -> Dict[str, Any]:
    working = frame.copy()
    bucket_seconds = int(os.getenv("RUN_COMPUTE_BUCKET_SECONDS", "300"))
    working["bucket_ts"] = working["time"].dt.floor(f"{bucket_seconds}s")
    silver = (
        working.groupby(["pa", "machine", "sensor", "bucket_ts"], dropna=False)["value"]
        .agg(["count", "mean", "std", "min", "max", "last"])
        .reset_index()
        .rename(
            columns={
                "count": "row_count",
                "mean": "value_mean",
                "std": "value_std",
                "min": "value_min",
                "max": "value_max",
                "last": "latest_value",
            }
        )
        .sort_values("bucket_ts")
    )
    silver["value_std"] = silver["value_std"].fillna(0.0)
    silver["bucket_start_utc"] = silver["bucket_ts"].map(lambda ts: ts.isoformat())
    silver["throughput_proxy"] = silver["row_count"].astype(float) * (3600.0 / max(bucket_seconds, 1))
    silver["instability_proxy"] = (silver["value_std"].astype(float) / (silver["value_mean"].abs() + 1.0)).round(6)
    silver["range_proxy"] = (silver["value_max"] - silver["value_min"]).round(6)
    silver_records = []
    for row in silver.head(500).to_dict(orient="records"):
        normalized = _series_to_builtin(row)
        normalized.pop("bucket_ts", None)
        silver_records.append(normalized)
    return {
        "layer": "silver",
        "bucket_seconds": bucket_seconds,
        "aggregate_count": int(len(silver)),
        "aggregates": silver_records,
    }


def _assess_model_lifecycle(
    frame: pd.DataFrame,
    zone_cards: list[Dict[str, Any]],
    kpi_proxy: Dict[str, float],
) -> Dict[str, Any]:
    diffs = frame.sort_values("time")["time"].diff().dt.total_seconds().dropna()
    stale_gap_ratio = float((diffs > (2.0 * float(diffs.median()))).mean()) if not diffs.empty and float(diffs.median()) > 0 else 0.0
    severe_zone_ratio = (
        sum(1 for item in zone_cards if str(item.get("severity")) in {"high", "critical"}) / max(len(zone_cards), 1)
    )
    data_quality_score = round(max(0.0, min(1.0, frame["value"].notna().mean() - stale_gap_ratio)), 3)
    retrain_recommended = bool(data_quality_score < 0.88 or severe_zone_ratio >= 0.5 or kpi_proxy["quality_yield"] < 85.0)
    reasons = []
    if data_quality_score < 0.88:
        reasons.append("Data quality score dropped below heuristic threshold.")
    if severe_zone_ratio >= 0.5:
        reasons.append("At least half of zones are high/critical in the selected window.")
    if kpi_proxy["quality_yield"] < 85.0:
        reasons.append("Quality yield proxy is below 85%.")
    if not reasons:
        reasons.append("No immediate offline retraining signal detected.")
    return {
        "retrainRecommended": retrain_recommended,
        "recommendedAction": "offline_retraining" if retrain_recommended else "reuse_current_artifacts",
        "dataQualityScore": data_quality_score,
        "staleGapRatio": round(stale_gap_ratio, 4),
        "severeZoneRatio": round(severe_zone_ratio, 4),
        "reasons": reasons,
    }


def _build_grasp_rl_artifacts(
    frame: pd.DataFrame,
    silver_long_df: pd.DataFrame,
    zone_cards: list[Dict[str, Any]],
    kpi_proxy: Dict[str, float],
    maintenance_items: list[Dict[str, Any]],
) -> Dict[str, Any]:
    """Build structured GRASP+RL-style artifacts for downstream governed consumption.

    This preserves the required upstream linkage pattern:
    - regime segmentation
    - selected feature signals
    - policy candidate set under constraints
    """
    severe = any(str(item.get("severity")) in {"high", "critical"} for item in zone_cards)
    degraded_maintenance = any(float(item.get("healthScore") or 0.0) < 0.7 for item in maintenance_items)
    throughput = float(kpi_proxy.get("throughput") or 0.0)
    quality = float(kpi_proxy.get("quality_yield") or 0.0)
    downtime = float(kpi_proxy.get("downtime_minutes") or 0.0)

    if severe or degraded_maintenance or quality < 92.0:
        current_regime = "degraded"
    elif throughput <= 0 or downtime > 45.0:
        current_regime = "bad"
    else:
        current_regime = "good"

    regime_segmentation = {
        "current_regime": current_regime,
        "regimes": {
            "good": "Stable throughput, acceptable quality, low anomaly pressure.",
            "degraded": "Recoverable drift detected; controlled correction recommended.",
            "bad": "High instability or downtime; recovery sequence required before ramp-up.",
        },
    }

    feature_importance: Dict[str, float] = {}
    if not silver_long_df.empty and {"sensor", "instability_proxy", "range_proxy"}.issubset(set(silver_long_df.columns)):
        scored = (
            silver_long_df.groupby("sensor", dropna=False)[["instability_proxy", "range_proxy"]]
            .mean()
            .assign(score=lambda df_: df_["instability_proxy"].fillna(0.0) * 0.6 + df_["range_proxy"].fillna(0.0) * 0.4)
            .sort_values("score", ascending=False)
            .head(8)
        )
        for sensor, row in scored.iterrows():
            sensor_key = str(sensor or "").strip()
            if not sensor_key:
                continue
            feature_importance[sensor_key] = round(float(row["score"]), 6)
    elif "sensor" in frame.columns:
        top_sensors = frame["sensor"].fillna("").astype(str).value_counts().head(8)
        total = float(max(int(top_sensors.sum()), 1))
        for sensor, count in top_sensors.items():
            sensor_key = str(sensor or "").strip()
            if not sensor_key:
                continue
            feature_importance[sensor_key] = round(float(count) / total, 6)

    policy_candidates: list[Dict[str, Any]] = [
        {
            "policy_id": "policy_staged_throughput_ramp",
            "description": "Increase throughput in bounded steps with short hold intervals between adjustments.",
            "expected_improvement": {"throughput_pct": 6.0, "quality_delta_pct": -0.2, "energy_delta_pct": 1.2},
            "constraints": {"quality_min_pct": 95, "requires_human_approval": True, "simulation_precheck_required": True},
        },
        {
            "policy_id": "policy_maintenance_first_then_ramp",
            "description": "Prioritize low-health assets before throughput ramp to reduce failure propagation risk.",
            "expected_improvement": {"throughput_pct": 4.5, "quality_delta_pct": 0.1, "energy_delta_pct": 0.8},
            "constraints": {"quality_min_pct": 95, "requires_human_approval": True, "simulation_precheck_required": True},
        },
    ]
    if current_regime == "bad":
        policy_candidates.insert(
            0,
            {
                "policy_id": "policy_recovery_sequence_first",
                "description": "Apply recovery sequence first, then resume staged ramp only after anomaly pressure drops.",
                "expected_improvement": {"throughput_pct": 3.2, "quality_delta_pct": 0.0, "energy_delta_pct": 0.4},
                "constraints": {"quality_min_pct": 95, "requires_human_approval": True, "simulation_precheck_required": True},
            },
        )

    return {
        "status": "available",
        "regime_segmentation": regime_segmentation,
        "feature_importance": feature_importance,
        "policy_candidates": policy_candidates,
    }


def _build_gold_layer(
    frame: pd.DataFrame,
    kpi_proxy: Dict[str, float],
    zone_cards: list[Dict[str, Any]],
    maintenance_items: list[Dict[str, Any]],
    points: list[Dict[str, float]],
    lifecycle: Dict[str, Any],
) -> Dict[str, Any]:
    zone_summary = [
        {
            "zoneId": str(item.get("zoneId")),
            "zoneName": str(item.get("zoneName")),
            "severity": str(item.get("severity")),
            "updatedAt": str(item.get("updatedAt")),
            "alertsCount": int(item.get("alertsCount") or 0),
            "source": str(item.get("source") or ""),
        }
        for item in zone_cards
    ]
    forecast_tail = points[-20:] if len(points) > 20 else points
    return {
        "layer": "gold",
        "telemetry_summary": {
            "row_count": int(len(frame)),
            "process_area_count": int(frame["pa"].nunique()),
            "machine_count": int(frame["machine"].fillna("").astype(str).nunique()),
            "sensor_count": int(frame["sensor"].fillna("").astype(str).nunique()),
        },
        "kpis": {
            "oee": round(kpi_proxy["oee"], 2),
            "throughput": round(kpi_proxy["throughput"], 2),
            "downtime_minutes": round(kpi_proxy["downtime_minutes"], 2),
            "quality_yield": round(kpi_proxy["quality_yield"], 2),
        },
        "zones": zone_summary,
        "maintenance": maintenance_items,
        "forecast_tail": forecast_tail,
        "model_lifecycle": lifecycle,
    }


def _trend_from_points(points: list[Dict[str, float]]) -> str:
    if len(points) < 3:
        return "stable"
    actual_series = pd.Series([float(item["actual"]) for item in points])
    slope = float(actual_series.iloc[-3:].diff().mean())
    if slope > 0.05:
        return "recovering"
    if slope < -0.05:
        return "declining"
    return "stable"


def _build_run_level_forecast_points(gold_df: pd.DataFrame) -> tuple[list[Dict[str, float]], float, float, float, str]:
    if gold_df.empty or "throughput_proxy" not in gold_df.columns:
        return [], 0.0, 0.0, 0.0, "stable"
    ordered = gold_df.sort_values("bucket_start_utc" if "bucket_start_utc" in gold_df.columns else "bucket_ts").tail(20).copy()
    actual_series = ordered["throughput_proxy"].astype(float)
    predicted_series = actual_series.shift(1).fillna(actual_series)
    residual_series = actual_series - predicted_series
    points = [
        {
            "actual": float(actual),
            "predicted": float(predicted),
            "residual": float(residual),
        }
        for actual, predicted, residual in zip(actual_series, predicted_series, residual_series)
    ]
    avg_actual = float(actual_series.mean()) if not actual_series.empty else 0.0
    avg_pred = float(predicted_series.mean()) if not predicted_series.empty else 0.0
    avg_resid = float(residual_series.mean()) if not residual_series.empty else 0.0
    return points, avg_actual, avg_pred, avg_resid, _trend_from_points(points)


def _is_cache_fresh(existing: Dict[str, Any], ttl_seconds: int) -> bool:
    created_at = existing.get("created_at")
    if not created_at:
        return False
    created_ts = pd.to_datetime(created_at, utc=True, errors="coerce")
    if pd.isna(created_ts):
        return False
    age_seconds = float((pd.Timestamp.now(tz="UTC") - created_ts).total_seconds())
    return age_seconds <= max(ttl_seconds, 0)


def compute_and_persist_run_dashboard(run_id: str, force_refresh: bool = False) -> Tuple[Optional[Dict[str, Any]], str]:
    runtime_lifecycle = build_runtime_model_lifecycle_meta()
    existing, status = _store.get(run_id)
    cache_ttl_seconds = int(os.getenv("RUN_OUTPUT_CACHE_TTL_SECONDS", "120"))
    if (
        not force_refresh
        and existing
        and isinstance(existing.get("payload"), dict)
        and _is_cache_fresh(existing, cache_ttl_seconds)
    ):
        payload = dict(existing["payload"])
        ctx, _ = _load_modeling_context(run_id)
        effective_selected_models = normalize_selected_descriptive_models(ctx, default_to_all=True) if ctx else normalize_selected_descriptive_models({}, default_to_all=True)
        execution_status = build_execution_status(effective_selected_models)
        if ctx:
            payload = apply_descriptive_model_gating_to_payload(payload, effective_selected_models)
        payload_meta = dict(payload.get("meta") or {})
        payload_meta.setdefault("effective_selected_descriptive_models", effective_selected_models)
        payload_meta.setdefault("model_execution_status", execution_status)
        payload_meta.setdefault("runtime_model_lifecycle", runtime_lifecycle)
        payload["meta"] = payload_meta
        return payload, "cached"

    ctx, ctx_status = _load_modeling_context(run_id)
    if not ctx:
        return None, f"context_unavailable: {ctx_status}"

    effective_selected_models = normalize_selected_descriptive_models(ctx, default_to_all=True)
    selected_model_set = set(effective_selected_models)
    model_execution_status = build_execution_status(effective_selected_models)
    logger.info(
        "Run compute model selection: run_id=%s effective=%s execution_status=%s",
        run_id,
        effective_selected_models,
        model_execution_status,
    )
    anomaly_selected = "anomaly_detection" in selected_model_set
    predictive_selected = "predictive_maintenance" in selected_model_set
    forecast_selected = "forecasting" in selected_model_set

    tenant = str(ctx.get("tenant") or "")
    vcpps = str(ctx.get("vcpps") or "")
    sku_mode, sku_values = _resolve_sku_scope(ctx)
    tw = ctx.get("time_window") or {}
    start_utc = tw.get("start_utc")
    end_utc = tw.get("end_utc")
    if not tenant or not vcpps or not start_utc or not end_utc:
        return None, "context_missing_fields: tenant/vcpps/time_window"

    client, err = _get_influx_client()
    if client is None:
        return None, f"influx_unavailable: {err}"

    start_ts = pd.to_datetime(start_utc, utc=True, errors="coerce")
    end_ts = pd.to_datetime(end_utc, utc=True, errors="coerce")
    if pd.isna(start_ts) or pd.isna(end_ts) or start_ts >= end_ts:
        return None, "invalid_time_window"

    window_seconds = float((end_ts - start_ts).total_seconds())
    safe_vcpps = _safe_sql_literal(vcpps)
    q = f"""
    SELECT time, pa, machine, "machineName", sensor, value, "activeSku", "userId", "vcppsId"
    FROM iox.sensor
    WHERE "vcppsId" = '{safe_vcpps}'
      AND time >= '{start_ts.isoformat()}'
      AND time <= '{end_ts.isoformat()}'
    ORDER BY time ASC
    """.strip()

    df, query_error = _query_df(client, q)
    if query_error:
        logger.warning(
            "Run compute query failed: run_id=%s tenant=%s vcpps=%s database=%s error=%s",
            run_id,
            tenant,
            vcpps,
            os.getenv("INFLUX_DATABASE") or "missing",
            query_error,
        )
        return None, f"influx_query_failed: {query_error}"

    if df is None or df.empty:
        return None, "no_telemetry_rows_in_window"

    # Normalize
    df["time"] = pd.to_datetime(df["time"], utc=True, errors="coerce")
    df["value"] = pd.to_numeric(df["value"], errors="coerce")
    df = df.dropna(subset=["time", "pa", "value"])
    if df.empty:
        return None, "no_valid_rows_after_normalization"
    raw_df = df.copy()
    filtered_df = _filter_frame_by_sku(df, sku_mode, sku_values)
    sku_scope_status = "filtered_scope" if not filtered_df.empty else "all_skus_fallback"
    df = filtered_df if not filtered_df.empty else raw_df

    kpi_proxy = _kpi_proxy_from_frame(df, window_seconds)
    throughput_by_process_area, throughput_by_machine_scope = _throughput_scope_maps_from_frame(df, window_seconds)
    zone_cards = _zone_cards_from_frame(df, vcpps) if anomaly_selected else []
    maintenance_items = _maintenance_items_from_frame(df) if predictive_selected else []
    # Insight: pick worst severity zone
    worst = next((z for z in sorted(zone_cards, key=lambda x: ["low","medium","high","critical"].index(x["severity"]))[::-1]), None)
    if worst is None:
        worst = {"zoneId": "unknown", "zoneName": "Unknown", "severity": "low"}

    points: list[Dict[str, float]] = []
    avg_actual = 0.0
    avg_pred = 0.0
    avg_resid = 0.0
    trend = "stable"
    bronze_df = build_bronze_frame(raw_df, run_id=run_id, tenant=tenant, vcpps=vcpps, stream=str(ctx.get("stream") or ""))
    silver_long_df, silver_wide_df = build_silver_frames(bronze_df, bucket_seconds=int(os.getenv("RUN_COMPUTE_BUCKET_SECONDS", "300")))
    gold_df = build_gold_frame(silver_wide_df)
    artifact_paths = persist_layer_frames(
        run_id=run_id,
        bronze_df=bronze_df,
        silver_long_df=silver_long_df,
        silver_wide_df=silver_wide_df,
        gold_df=gold_df,
    )
    bronze_layer, silver_layer, gold_layer = summarize_layer_frames(
        bronze_df,
        silver_long_df,
        silver_wide_df,
        gold_df,
        artifact_paths,
    )
    model_lifecycle = _assess_model_lifecycle(df, zone_cards, kpi_proxy)
    grasp_rl_artifacts = _build_grasp_rl_artifacts(df, silver_long_df, zone_cards, kpi_proxy, maintenance_items)
    compatibility = build_model_compatibility_report(vcpps, lookback_hours=72)
    if forecast_selected:
        points, avg_actual, avg_pred, avg_resid, trend = _build_run_level_forecast_points(gold_df)
    gold_layer.update(_build_gold_layer(df, kpi_proxy, zone_cards, maintenance_items, points, model_lifecycle))
    gold_layer["model_compatibility"] = compatibility
    scored_gold_df = None
    live_model_summary: Dict[str, Any] = {
        "status": "skipped_not_selected",
        "detail": "Anomaly Detection not selected for this run.",
    }
    if anomaly_selected:
        scored_gold_df, live_model_summary = score_live_gold_frame(gold_df)

    scored_forecast_df = None
    live_forecast_summary: Dict[str, Any] = {
        "status": "skipped_not_selected",
        "detail": "Forecasting not selected for this run.",
    }
    if forecast_selected:
        scored_forecast_df, live_forecast_summary = score_live_forecast_frame(gold_df)

    live_pdm_items = []
    live_pdm_summary: Dict[str, Any] = {
        "status": "skipped_not_selected",
        "detail": "Predictive Maintenance not selected for this run.",
    }
    if predictive_selected:
        live_pdm_items, live_pdm_summary = score_live_pdm_frame(silver_long_df)
        if live_pdm_items and live_pdm_summary and live_pdm_summary.get("status") == "ok":
            maintenance_items = live_pdm_items

    gold_layer["live_anomaly_model"] = live_model_summary
    gold_layer["live_forecast_model"] = live_forecast_summary
    gold_layer["live_pdm_model"] = live_pdm_summary
    gold_layer["runtime_model_lifecycle"] = runtime_lifecycle
    gold_layer["grasp_rl_artifacts"] = grasp_rl_artifacts

    if not anomaly_selected:
        payload_insight = {
            "zoneId": "n/a",
            "zoneName": "Not selected",
            "timestampUtc": end_ts.isoformat(),
            "summary": "Anomaly Detection model not selected for this session.",
            "actual": 0.0,
            "predicted": 0.0,
            "residual": 0.0,
            "regime": "N/A",
            "anomalyScore": 0.0,
            "threshold": 0.0,
            "isAnomaly": False,
            "confidenceScore": 0.0,
            "evidenceUsed": [],
            "modelUsed": "DISABLED",
            "policyProfile": "session_selection",
            "dqi": 0.0,
        }
    elif scored_gold_df is not None and live_model_summary and live_model_summary.get("status") == "ok":
        latest_bucket = live_model_summary["latestBucket"]
        insight_summary = (
            f"Influx-native anomaly model scored the latest bucket as "
            f"{'anomalous' if latest_bucket['isAnomaly'] else 'normal'} under regime {latest_bucket['regime']}."
        )
        payload_insight = {
            "zoneId": str(worst.get("zoneId")),
            "zoneName": str(worst.get("zoneName")),
            "timestampUtc": str(latest_bucket["bucketStartUtc"]),
            "summary": insight_summary,
            "actual": float(latest_bucket["dqi"]),
            "predicted": float(latest_bucket["anomalyProb"]),
            "residual": float(latest_bucket["anomalyProb"] - latest_bucket["threshold"]),
            "regime": str(latest_bucket["regime"]),
            "anomalyScore": float(latest_bucket["anomalyProb"]),
            "threshold": float(latest_bucket["threshold"]),
            "isAnomaly": bool(latest_bucket["isAnomaly"]),
            "confidenceScore": float(latest_bucket["anomalyProb"]),
            "evidenceUsed": [
                {"type": "model", "id": "LIVE_INFLUX_IF", "label": "Influx-native Isolation Forest"},
                {"type": "metric", "id": "dqi", "label": f"DQI {float(latest_bucket['dqi']):.4f}"},
                {"type": "metric", "id": "threshold", "label": f"Threshold {float(latest_bucket['threshold']):.4f}"},
            ],
            "modelUsed": "LIVE_INFLUX_IF",
            "policyProfile": "influx_native",
            "dqi": float(latest_bucket["dqi"]),
        }
    else:
        payload_insight = {
            "zoneId": str(worst.get("zoneId")),
            "zoneName": str(worst.get("zoneName")),
            "timestampUtc": end_ts.isoformat(),
            "summary": "Live telemetry insight (heuristic) for selected time window.",
            "actual": float(points[-1]["actual"]) if points else 0.0,
            "predicted": float(points[-1]["predicted"]) if points else 0.0,
            "residual": float(points[-1]["residual"]) if points else 0.0,
            "regime": "LIVE",
            "anomalyScore": 0.0,
            "threshold": 0.0,
            "isAnomaly": bool(str(worst.get("severity")) in {"high", "critical"}),
            "confidenceScore": 0.0,
            "evidenceUsed": [
                {"type": "telemetry_window", "id": run_id, "label": f"{start_ts.isoformat()} -> {end_ts.isoformat()}"},
            ],
            "modelUsed": "LIVE_HEURISTIC",
            "policyProfile": "live",
            "dqi": round(max(0.0, min(1.0, df["value"].notna().mean())), 3),
        }

    if not forecast_selected:
        points = []
        avg_actual = 0.0
        avg_pred = 0.0
        avg_resid = 0.0
        trend = "stable"
        forecast_summary = "Forecasting model not selected for this session."
    elif scored_forecast_df is not None and live_forecast_summary and live_forecast_summary.get("status") == "ok":
        forecast_df = scored_forecast_df.sort_values("bucket_start_utc" if "bucket_start_utc" in scored_forecast_df.columns else "bucket_ts").tail(20)
        points = [
            {
                "actual": float(row["actual"]),
                "predicted": float(row["predicted"]),
                "residual": float(row["residual"]),
            }
            for _, row in forecast_df.iterrows()
        ]
        avg_actual = float(forecast_df["actual"].mean())
        avg_pred = float(forecast_df["predicted"].mean())
        avg_resid = float(forecast_df["residual"].mean())
        trend = _trend_from_points(points)
        strategy_label = str(live_forecast_summary.get("strategy") or "").replace("_", " ").strip()
        forecast_summary = (
            f"Run-level throughput forecast using {strategy_label} over live Gold features."
            if strategy_label
            else "Run-level throughput forecast over live Gold features."
        )
    else:
        if live_forecast_summary and live_forecast_summary.get("status") == "insufficient_history":
            forecast_summary = "Run-level throughput history is too short for a trained forecast, so the chart falls back to previous-bucket persistence."
        else:
            forecast_summary = "Run-level throughput fallback based on previous-bucket persistence."

    gold_layer["maintenance"] = maintenance_items
    gold_layer["forecast_tail"] = points[-20:] if len(points) > 20 else points

    payload = {
        "kpis": [
            {"id": "oee", "label": "Overall Equipment Effectiveness", "value": round(kpi_proxy["oee"], 2), "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral"},
            {"id": "throughput", "label": "Throughput", "value": round(kpi_proxy["throughput"], 2), "unit": "rows/hr", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral"},
            {"id": "downtime", "label": "Downtime", "value": round(kpi_proxy["downtime_minutes"], 2), "unit": "min", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral"},
            {"id": "quality-yield", "label": "Quality Yield", "value": round(kpi_proxy["quality_yield"], 2), "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral"},
        ],
        "zoneStatus": zone_cards,
        "insight": payload_insight,
        "forecast": {
            "points": points,
            "summary": forecast_summary,
            "avgActual": round(avg_actual, 2),
            "avgPredicted": round(avg_pred, 2),
            "avgResidual": round(avg_resid, 3),
            "trend": trend,
        },
        "maintenance": maintenance_items,
    }

    payload = apply_descriptive_model_gating_to_payload(payload, effective_selected_models)
    payload["meta"] = {
        "effective_selected_descriptive_models": effective_selected_models,
        "model_execution_status": model_execution_status,
        "throughput_by_process_area": throughput_by_process_area,
        "throughput_by_machine_scope": throughput_by_machine_scope,
        "forecast_scope_level": "run_level",
        "runtime_model_lifecycle": runtime_lifecycle,
        "grasp_rl_artifacts": grasp_rl_artifacts,
    }
    gold_layer["model_execution_status"] = model_execution_status

    pipeline_ok, pipeline_msg = _pipeline_store.upsert(
        run_id=run_id,
        tenant=tenant,
        vcpps=vcpps,
        bronze=bronze_layer,
        silver=silver_layer,
        gold=gold_layer,
        meta={
            "time_window": {"start_utc": start_ts.isoformat(), "end_utc": end_ts.isoformat()},
            "source": "live_influx",
            "sku_mode": sku_mode,
            "sku_values": sku_values,
            "sku_scope_status": sku_scope_status,
            "selected_descriptive_models": effective_selected_models,
            "model_execution_status": model_execution_status,
            "runtime_model_lifecycle": runtime_lifecycle,
            "artifact_paths": artifact_paths,
        },
    )
    if not pipeline_ok:
        logger.warning("Failed to persist run pipeline layers: %s", pipeline_msg)

    ok, msg = _store.upsert(
        run_id=run_id,
        tenant=tenant,
        vcpps=vcpps,
        payload=payload,
        meta={
            "time_window": {"start_utc": start_ts.isoformat(), "end_utc": end_ts.isoformat()},
            "source": "live_influx",
            "sku_mode": sku_mode,
            "sku_values": sku_values,
            "sku_scope_status": sku_scope_status,
            "selected_descriptive_models": effective_selected_models,
            "model_execution_status": model_execution_status,
            "pipeline_status": "persisted" if pipeline_ok else f"unavailable: {pipeline_msg}",
            "model_lifecycle": model_lifecycle,
            "model_compatibility_status": compatibility.get("overallStatus"),
            "runtime_model_lifecycle": runtime_lifecycle,
            "grasp_rl_artifacts": grasp_rl_artifacts,
            "artifact_paths": artifact_paths,
        },
    )
    if not ok:
        logger.warning("Failed to persist run dashboard outputs: %s", msg)
        return payload, "computed_unpersisted"
    return payload, "computed_persisted"
