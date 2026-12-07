from __future__ import annotations

import json
import logging
import math
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from .influx_native_pipeline import (
    build_bronze_frame,
    build_gold_frame,
    build_silver_frames,
    persist_layer_frames,
    summarize_layer_frames,
)
from .grasp_rl_loop import optimize_grasp_rl_recommendations
from .forecast_window import history_frame_for_window, history_points_for_window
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
from .parquet_io import read_parquet
from .run_pipeline_store import RunPipelineStore
from .run_output_store import RunOutputStore
from .sku_mode import ALLOWED_SKU_MODES, normalize_sku_values, resolve_sku_mode
from .telemetry_batches import machine_ids_from_context
from .vcpps_sku import apply_document_production_kpis, document_signal_ids, document_throughput_cards, signals_with_zero_rows

logger = logging.getLogger(__name__)

_store = RunOutputStore()
_pipeline_store = RunPipelineStore()
_PYSPARK_BOOTSTRAP_ATTEMPTED = False

_PRODUCTION_SIGNAL_HINTS: tuple[tuple[str, int], ...] = (
    ("produced_units", 6),
    ("producedunits", 6),
    ("good_units", 6),
    ("goodunits", 6),
    ("completed_units", 6),
    ("completedunits", 6),
    ("part_counter", 6),
    ("partcounter", 6),
    ("part_count", 5),
    ("partcount", 5),
    ("unit_count", 5),
    ("unitcount", 5),
    ("output_count", 5),
    ("outputcount", 5),
    ("cycle_count", 3),
    ("cyclecount", 3),
)

_EVENT_FLAG_COLUMNS: Dict[str, str] = {
    "fault_flag": "fault",
    "fault": "fault",
    "failure_flag": "fault",
    "sensor_failure": "fault",
    "alarm_flag": "fault",
    "alarm": "fault",
    "anomaly_label": "fault",
    "downtime_event": "downtime",
    "downtime": "downtime",
    "maintenance_event": "maintenance",
    "maintenance_required": "maintenance",
    "intervention_event": "intervention",
    "incident_flag": "incident",
    "bp_violation": "bp_violation",
    "ambp_violation": "ambp_violation",
    "limit_violation": "bp_violation",
}

_LIMIT_LOWER_KEYS = (
    "lower_limit",
    "low_limit",
    "min",
    "minimum",
    "min_value",
    "expected_min",
    "range_min",
)
_LIMIT_UPPER_KEYS = (
    "upper_limit",
    "high_limit",
    "max",
    "maximum",
    "max_value",
    "expected_max",
    "range_max",
)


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


def _first_present_column(frame: pd.DataFrame, candidates: List[str]) -> Optional[str]:
    for col in candidates:
        if col in frame.columns:
            return col
    return None


def _coerce_truthy_series(series: pd.Series) -> pd.Series:
    if pd.api.types.is_bool_dtype(series):
        return series.fillna(False)
    numeric = pd.to_numeric(series, errors="coerce")
    if numeric.notna().mean() >= 0.80:
        return numeric.fillna(0.0).astype(float) > 0.0
    text = series.fillna("").astype(str).str.strip().str.lower()
    truthy = {"1", "true", "yes", "y", "fault", "failure", "anomaly", "downtime", "maintenance", "intervention", "incident"}
    return text.isin(truthy)


def _event_category_from_text(raw_value: Any, source_hint: str) -> str:
    text = str(raw_value or "").strip().lower()
    source = str(source_hint or "").strip().lower()
    corpus = f"{source} {text}"
    if any(token in corpus for token in ["ambp", "advanced machine behavior", "degradation score"]):
        if any(token in corpus for token in ["violation", "breach", "drift", "degrad", "out_of_range"]):
            return "ambp_violation"
    if any(token in corpus for token in ["bp", "behavior profile"]):
        if any(token in corpus for token in ["violation", "breach", "envelope", "out_of_range", "limit"]):
            return "bp_violation"
    if any(token in corpus for token in ["downtime", "stop", "halt", "trip"]):
        return "downtime"
    if any(token in corpus for token in ["maintenance", "workorder", "service"]):
        return "maintenance"
    if any(token in corpus for token in ["intervention", "operator_action", "manual_action"]):
        return "intervention"
    if any(token in corpus for token in ["incident", "safety", "near_miss"]):
        return "incident"
    if any(token in corpus for token in ["fault", "alarm", "error", "failure", "violation"]):
        return "fault"
    if "state" in corpus:
        return "state"
    if "plc_exec" in corpus or "exec_trace" in corpus:
        return "plc_exec"
    return "event"


def _normalize_event_rows(
    frame: pd.DataFrame,
    *,
    source_hint: str,
    tenant: str,
    vcpps: str,
    stream: str,
    run_id: str,
    start_ts: pd.Timestamp,
    end_ts: pd.Timestamp,
) -> pd.DataFrame:
    if frame.empty:
        return pd.DataFrame()

    working = frame.copy()
    time_col = _first_present_column(working, ["event_time", "timestamp_utc", "time", "updatedAt", "createdAt"])
    if time_col is None:
        return pd.DataFrame()

    working["event_time"] = pd.to_datetime(working[time_col], utc=True, errors="coerce")
    working = working[working["event_time"].notna()].copy()
    working = working[(working["event_time"] >= start_ts) & (working["event_time"] <= end_ts)].copy()
    if working.empty:
        return pd.DataFrame()

    for target, candidates in [
        ("pa", ["pa", "process_area_id", "processAreaId", "processArea", "zoneId"]),
        ("machine", ["machine", "asset_id", "assetId", "machine_id"]),
        ("sensor", ["sensor", "tag_id", "tagId", "tag", "measurement_name"]),
    ]:
        src = _first_present_column(working, candidates)
        if src is None:
            working[target] = ""
        else:
            working[target] = working[src].fillna("").astype(str)

    event_col = _first_present_column(working, ["event_type", "type", "eventType", "observation_type", "status", "kind", "category"])
    severity_col = _first_present_column(working, ["severity", "priority", "level", "score_value", "event_value"])
    value_col = _first_present_column(working, ["event_value", "score_value", "value", "value_numeric"])
    if event_col is None:
        working["event_type"] = source_hint
    else:
        working["event_type"] = working[event_col].fillna(source_hint).astype(str)
    if severity_col is None:
        working["severity"] = ""
    else:
        working["severity"] = working[severity_col].fillna("").astype(str)
    if value_col is None:
        working["event_value"] = pd.NA
    else:
        working["event_value"] = working[value_col]

    working["event_category"] = working["event_type"].map(lambda raw: _event_category_from_text(raw, source_hint))
    working["tenant_id"] = tenant
    working["vcpps_id"] = vcpps
    working["stream_id"] = stream
    working["run_id"] = run_id
    working["source_system"] = source_hint
    return working[
        [
            "tenant_id",
            "vcpps_id",
            "stream_id",
            "run_id",
            "event_time",
            "pa",
            "machine",
            "sensor",
            "event_type",
            "event_category",
            "severity",
            "event_value",
            "source_system",
        ]
    ]


def _query_optional_influx_table(
    client,
    *,
    table_name: str,
    vcpps: str,
    start_ts: pd.Timestamp,
    end_ts: pd.Timestamp,
) -> tuple[pd.DataFrame, Optional[str]]:
    safe_table = table_name.strip()
    if not safe_table:
        return pd.DataFrame(), "missing_table_name"
    safe_vcpps = _safe_sql_literal(vcpps)
    query_with_scope = f"""
    SELECT *
    FROM {safe_table}
    WHERE "vcppsId" = '{safe_vcpps}'
      AND time >= '{start_ts.isoformat()}'
      AND time <= '{end_ts.isoformat()}'
    ORDER BY time ASC
    """.strip()
    df, err = _query_df(client, query_with_scope)
    if err:
        return pd.DataFrame(), err
    return df if isinstance(df, pd.DataFrame) else pd.DataFrame(), None


def _extract_inline_event_rows(
    frame: pd.DataFrame,
    *,
    tenant: str,
    vcpps: str,
    stream: str,
    run_id: str,
    start_ts: pd.Timestamp,
    end_ts: pd.Timestamp,
) -> pd.DataFrame:
    if frame.empty or "time" not in frame.columns:
        return pd.DataFrame()
    working = frame.copy()
    working["time"] = pd.to_datetime(working["time"], utc=True, errors="coerce")
    working = working[working["time"].notna()].copy()
    working = working[(working["time"] >= start_ts) & (working["time"] <= end_ts)].copy()
    if working.empty:
        return pd.DataFrame()

    events: List[pd.DataFrame] = []
    for col, category in _EVENT_FLAG_COLUMNS.items():
        if col not in working.columns:
            continue
        mask = _coerce_truthy_series(working[col])
        if not bool(mask.any()):
            continue
        flagged = working[mask].copy()
        flagged["event_time"] = flagged["time"]
        flagged["event_type"] = col
        flagged["event_category"] = category
        flagged["severity"] = "inline_flag"
        flagged["event_value"] = flagged[col]
        flagged["tenant_id"] = tenant
        flagged["vcpps_id"] = vcpps
        flagged["stream_id"] = stream
        flagged["run_id"] = run_id
        from .telemetry_adapter import is_timescale_configured

        flagged["source_system"] = "timescale_inline_telemetry" if is_timescale_configured() else "influx_inline_telemetry"
        flagged["pa"] = flagged["pa"].fillna("").astype(str) if "pa" in flagged.columns else ""
        flagged["machine"] = flagged["machine"].fillna("").astype(str) if "machine" in flagged.columns else ""
        flagged["sensor"] = flagged["sensor"].fillna("").astype(str) if "sensor" in flagged.columns else ""
        events.append(
            flagged[
                [
                    "tenant_id",
                    "vcpps_id",
                    "stream_id",
                    "run_id",
                    "event_time",
                    "pa",
                    "machine",
                    "sensor",
                    "event_type",
                    "event_category",
                    "severity",
                    "event_value",
                    "source_system",
                ]
            ]
        )

    if not events:
        return pd.DataFrame()
    return pd.concat(events, ignore_index=True)


def _get_mongo_client():
    mongo_uri = os.getenv("MONGODB_URI") or os.getenv("MONGO_URI")
    if not mongo_uri:
        return None, "missing_mongo_uri"
    try:
        import pymongo  # type: ignore
    except Exception as exc:
        return None, f"pymongo_import_failed:{exc}"
    try:
        client = pymongo.MongoClient(mongo_uri, serverSelectionTimeoutMS=2500)
        client.admin.command("ping")
        return client, None
    except Exception as exc:
        return None, f"mongo_connection_failed:{exc}"


def _flatten_docs_for_events(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    if not isinstance(doc, dict):
        return rows
    if any(key in doc for key in ["time", "event_time", "createdAt", "updatedAt"]):
        rows.append(doc)
    for key in ["events", "history", "logs", "items"]:
        value = doc.get(key)
        if isinstance(value, list):
            for item in value:
                if isinstance(item, dict):
                    merged = dict(doc)
                    merged.update(item)
                    rows.append(merged)
    payload = doc.get("payload")
    if isinstance(payload, dict):
        rows.extend(_flatten_docs_for_events(payload))
    return rows


def _extract_mongo_events(
    *,
    tenant: str,
    vcpps: str,
    stream: str,
    run_id: str,
    start_ts: pd.Timestamp,
    end_ts: pd.Timestamp,
) -> tuple[pd.DataFrame, Dict[str, Any]]:
    client, err = _get_mongo_client()
    if client is None:
        return pd.DataFrame(), {"status": "unavailable", "reason": err}

    db_name = os.getenv("MONGODB_DB") or os.getenv("MONGO_DB") or "taaib"
    collection_names = [
        item.strip()
        for item in (os.getenv("MONGO_EVENTS_COLLECTIONS") or "events_log,events,maintenance_events").split(",")
        if item.strip()
    ]
    reports: Dict[str, Any] = {}
    all_rows: List[pd.DataFrame] = []
    try:
        db = client[db_name]
        for collection_name in collection_names:
            if collection_name not in db.list_collection_names():
                reports[collection_name] = {"status": "missing_collection"}
                continue
            query = {
                "$or": [
                    {"vcppsId": vcpps},
                    {"vcpps_id": vcpps},
                    {"payload.vcppsId": vcpps},
                    {"payload.vcpps_id": vcpps},
                ]
            }
            docs = list(db[collection_name].find(query, {"_id": 0}).limit(300000))
            flat_rows: List[Dict[str, Any]] = []
            for doc in docs:
                flat_rows.extend(_flatten_docs_for_events(doc))
            frame = pd.DataFrame(flat_rows)
            normalized = _normalize_event_rows(
                frame,
                source_hint=f"mongo:{collection_name}",
                tenant=tenant,
                vcpps=vcpps,
                stream=stream,
                run_id=run_id,
                start_ts=start_ts,
                end_ts=end_ts,
            )
            reports[collection_name] = {"status": "ok", "rows": int(len(normalized))}
            if not normalized.empty:
                all_rows.append(normalized)
    finally:
        client.close()

    if not all_rows:
        return pd.DataFrame(), {"status": "ok", "collections": reports, "rows": 0}
    merged = pd.concat(all_rows, ignore_index=True)
    return merged, {"status": "ok", "collections": reports, "rows": int(len(merged))}


def _first_numeric_in_doc(doc: Dict[str, Any], keys: tuple[str, ...]) -> Optional[float]:
    for key in keys:
        if key not in doc:
            continue
        try:
            value = float(doc[key])
        except Exception:
            continue
        if value == value:
            return value
    return None


def _flatten_tag_limit_docs(doc: Dict[str, Any], inherited: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    if not isinstance(doc, dict):
        return []
    base = dict(inherited or {})
    for k in ["pa", "process_area_id", "machine", "asset_id", "assetId", "vcppsId", "vcpps_id"]:
        if k in doc and doc[k] is not None:
            base[k] = doc[k]

    rows: List[Dict[str, Any]] = []
    sensor = doc.get("sensor") or doc.get("tag_id") or doc.get("tagId") or doc.get("measurement_name") or doc.get("name")
    lower = _first_numeric_in_doc(doc, _LIMIT_LOWER_KEYS)
    upper = _first_numeric_in_doc(doc, _LIMIT_UPPER_KEYS)
    if sensor is not None and (lower is not None or upper is not None):
        rows.append(
            {
                "sensor": str(sensor),
                "lower_limit": lower,
                "upper_limit": upper,
                "pa": str(base.get("pa") or base.get("process_area_id") or ""),
                "machine": str(base.get("machine") or base.get("asset_id") or base.get("assetId") or ""),
            }
        )

    for child_key in ["tags", "sensors", "signals", "channels", "items", "attributes"]:
        child = doc.get(child_key)
        if isinstance(child, list):
            for item in child:
                if isinstance(item, dict):
                    rows.extend(_flatten_tag_limit_docs(item, inherited=base))
    payload = doc.get("payload")
    if isinstance(payload, dict):
        rows.extend(_flatten_tag_limit_docs(payload, inherited=base))
    return rows


def _extract_mongo_tag_limits(*, vcpps: str) -> tuple[pd.DataFrame, Dict[str, Any]]:
    client, err = _get_mongo_client()
    if client is None:
        return pd.DataFrame(), {"status": "unavailable", "reason": err}

    db_name = os.getenv("MONGODB_DB") or os.getenv("MONGO_DB") or "taaib"
    collection_names = [
        item.strip()
        for item in (os.getenv("MONGO_TAG_COLLECTIONS") or "tag_dictionary,tags,asset_registry").split(",")
        if item.strip()
    ]
    reports: Dict[str, Any] = {}
    all_rows: List[pd.DataFrame] = []
    try:
        db = client[db_name]
        for collection_name in collection_names:
            if collection_name not in db.list_collection_names():
                reports[collection_name] = {"status": "missing_collection"}
                continue
            query = {
                "$or": [
                    {"vcppsId": vcpps},
                    {"vcpps_id": vcpps},
                    {"payload.vcppsId": vcpps},
                    {"payload.vcpps_id": vcpps},
                ]
            }
            docs = list(db[collection_name].find(query, {"_id": 0}).limit(250000))
            rows: List[Dict[str, Any]] = []
            for doc in docs:
                rows.extend(_flatten_tag_limit_docs(doc))
            frame = pd.DataFrame(rows)
            if frame.empty:
                reports[collection_name] = {"status": "ok", "rows": 0}
                continue
            frame["sensor"] = frame["sensor"].fillna("").astype(str)
            frame["lower_limit"] = pd.to_numeric(frame["lower_limit"], errors="coerce")
            frame["upper_limit"] = pd.to_numeric(frame["upper_limit"], errors="coerce")
            frame = frame[(frame["sensor"] != "") & (frame["lower_limit"].notna() | frame["upper_limit"].notna())].copy()
            reports[collection_name] = {"status": "ok", "rows": int(len(frame))}
            if not frame.empty:
                all_rows.append(frame[["sensor", "lower_limit", "upper_limit", "pa", "machine"]])
    finally:
        client.close()

    if not all_rows:
        return pd.DataFrame(), {"status": "ok", "collections": reports, "rows": 0}
    merged = pd.concat(all_rows, ignore_index=True).drop_duplicates(subset=["sensor", "pa", "machine"])
    return merged, {"status": "ok", "collections": reports, "rows": int(len(merged))}


def _load_label_inputs(
    *,
    client,
    scoped_raw_df: pd.DataFrame,
    tenant: str,
    vcpps: str,
    stream: str,
    run_id: str,
    start_ts: pd.Timestamp,
    end_ts: pd.Timestamp,
) -> tuple[pd.DataFrame, pd.DataFrame, Dict[str, Any]]:
    report: Dict[str, Any] = {"influx": {}, "mongo_events": {}, "mongo_tag_limits": {}, "inline_flags": {}}
    all_event_frames: List[pd.DataFrame] = []

    inline_events = _extract_inline_event_rows(
        scoped_raw_df,
        tenant=tenant,
        vcpps=vcpps,
        stream=stream,
        run_id=run_id,
        start_ts=start_ts,
        end_ts=end_ts,
    )
    report["inline_flags"] = {"rows": int(len(inline_events))}
    if not inline_events.empty:
        all_event_frames.append(inline_events)

    from .telemetry_adapter import is_timescale_configured
    from .telemetry_source import influx_event_tables_allowed

    influx_event_sources = {
        "faults_events": os.getenv("INFLUX_FAULTS_EVENTS_TABLE", "iox.faults_events"),
        "states": os.getenv("INFLUX_STATES_TABLE", "iox.states"),
        "plc_exec_trace": os.getenv("INFLUX_PLC_EXEC_TRACE_TABLE", "iox.plc_exec_trace"),
        "bp_ambp_observations": os.getenv("INFLUX_BP_AMBP_OBS_TABLE", "iox.bp_ambp_observations"),
    }
    if not influx_event_tables_allowed(is_timescale_configured()):
        for source_name, table_name in influx_event_sources.items():
            report["influx"][source_name] = {
                "status": "skipped",
                "table": table_name,
                "reason": "Timescale is the telemetry contract. This Influx table is not part of the analytical dataset.",
            }
        influx_event_sources = {}
    for source_name, table_name in influx_event_sources.items():
        df, err = _query_optional_influx_table(
            client,
            table_name=table_name,
            vcpps=vcpps,
            start_ts=start_ts,
            end_ts=end_ts,
        )
        if err:
            report["influx"][source_name] = {"status": "error", "table": table_name, "error": err}
            continue
        normalized = _normalize_event_rows(
            df,
            source_hint=f"influx:{source_name}",
            tenant=tenant,
            vcpps=vcpps,
            stream=stream,
            run_id=run_id,
            start_ts=start_ts,
            end_ts=end_ts,
        )
        report["influx"][source_name] = {"status": "ok", "table": table_name, "rows": int(len(normalized))}
        if not normalized.empty:
            all_event_frames.append(normalized)

    mongo_events_df, mongo_events_report = _extract_mongo_events(
        tenant=tenant,
        vcpps=vcpps,
        stream=stream,
        run_id=run_id,
        start_ts=start_ts,
        end_ts=end_ts,
    )
    report["mongo_events"] = mongo_events_report
    if not mongo_events_df.empty:
        all_event_frames.append(mongo_events_df)

    tag_limits_df, tag_limits_report = _extract_mongo_tag_limits(vcpps=vcpps)
    report["mongo_tag_limits"] = tag_limits_report

    if not all_event_frames:
        report["event_rows_total"] = 0
        return pd.DataFrame(), tag_limits_df, report

    merged_events = pd.concat(all_event_frames, ignore_index=True)
    merged_events = merged_events.dropna(subset=["event_time"]).copy()
    merged_events = merged_events.sort_values("event_time")
    report["event_rows_total"] = int(len(merged_events))
    report["event_categories"] = {
        str(k): int(v) for k, v in merged_events["event_category"].value_counts().to_dict().items()
    }
    return merged_events, tag_limits_df, report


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


def _sensor_keyword_score(sensor_name: str) -> int:
    raw = str(sensor_name or "").strip().lower()
    normalized = re.sub(r"[^a-z0-9]+", "_", raw).strip("_")
    if not normalized:
        return 0
    score = 0
    for token, weight in _PRODUCTION_SIGNAL_HINTS:
        if token in normalized or token in raw:
            score += weight
    return score


def _counter_units_from_series(series: pd.Series) -> tuple[float, float, int]:
    values = pd.to_numeric(series, errors="coerce").dropna().astype(float)
    if len(values) < 2:
        return 0.0, 0.0, 0

    produced_units = 0.0
    non_negative_steps = 0
    total_steps = 0
    resets = 0
    arr = values.to_list()
    for idx in range(1, len(arr)):
        prev = arr[idx - 1]
        cur = arr[idx]
        diff = cur - prev
        total_steps += 1
        if diff >= 0:
            produced_units += diff
            non_negative_steps += 1
            continue
        # Counter reset/rollover: treat post-reset value as fresh cumulative count.
        resets += 1
        if cur > 0:
            produced_units += cur

    monotonic_ratio = float(non_negative_steps) / float(total_steps) if total_steps > 0 else 0.0
    return produced_units, monotonic_ratio, resets


def _derive_production_throughput_from_frame(frame: pd.DataFrame, window_seconds: float) -> Dict[str, Any]:
    runtime_hours = max(window_seconds, 1.0) / 3600.0
    empty_response = {
        "throughput_units_per_hour": None,
        "produced_units_total": 0.0,
        "throughput_by_process_area": {},
        "throughput_by_machine_scope": {},
        "signal_name": None,
        "signal_status": "unavailable",
        "signal_note": "No production-output signal found (expected produced_units/good_units/completed_units/part_counter).",
        "counter_resets": 0,
    }

    if frame.empty or "sensor" not in frame.columns or "value" not in frame.columns:
        return empty_response

    candidate_names = sorted(set(frame["sensor"].dropna().astype(str).tolist()))
    keyword_candidates = [name for name in candidate_names if _sensor_keyword_score(name) > 0]
    if not keyword_candidates:
        return empty_response

    best: Optional[Dict[str, Any]] = None
    for sensor_name in keyword_candidates:
        sensor_df = frame[frame["sensor"].fillna("").astype(str) == sensor_name]
        if sensor_df.empty:
            continue

        pa_units: Dict[str, float] = {}
        machine_units: Dict[str, float] = {}
        total_units = 0.0
        monotonic_weighted_sum = 0.0
        weighted_steps = 0.0
        reset_count = 0

        for (pa_value, machine_value), scope_df in sensor_df.groupby(["pa", "machine"], dropna=False):
            ordered = scope_df.sort_values("time")
            units, monotonic_ratio, resets = _counter_units_from_series(ordered["value"])
            if units <= 0:
                continue
            pa_key = str(pa_value or "").strip()
            machine_key = str(machine_value or "").strip()
            if pa_key:
                pa_units[pa_key] = pa_units.get(pa_key, 0.0) + units
            if pa_key and machine_key:
                scope_key = f"{pa_key}::{machine_key}"
                machine_units[scope_key] = machine_units.get(scope_key, 0.0) + units
            total_units += units
            monotonic_weighted_sum += monotonic_ratio * units
            weighted_steps += units
            reset_count += resets

        if total_units <= 0:
            continue

        avg_monotonic = monotonic_weighted_sum / weighted_steps if weighted_steps > 0 else 0.0
        keyword_score = _sensor_keyword_score(sensor_name)
        # Prefer strongly named, near-monotonic counters with substantial production deltas.
        selection_score = (keyword_score * 10.0) + (avg_monotonic * 25.0) + min(20.0, math.log10(total_units + 1.0) * 8.0)
        if avg_monotonic < 0.55:
            selection_score -= 25.0

        candidate = {
            "throughput_units_per_hour": round(total_units / runtime_hours, 3),
            "produced_units_total": round(total_units, 3),
            "throughput_by_process_area": {k: round(v / runtime_hours, 3) for k, v in pa_units.items()},
            "throughput_by_machine_scope": {k: round(v / runtime_hours, 3) for k, v in machine_units.items()},
            "signal_name": sensor_name,
            "signal_status": "ok",
            "signal_note": f"Derived from cumulative production counter '{sensor_name}'.",
            "counter_resets": int(reset_count),
            "selection_score": float(selection_score),
        }

        if best is None or float(candidate["selection_score"]) > float(best["selection_score"]):
            best = candidate

    if best is None:
        return empty_response

    best.pop("selection_score", None)
    return best


def _kpi_proxy_from_frame(
    frame: pd.DataFrame,
    window_seconds: float,
    *,
    quality_source_frame: Optional[pd.DataFrame] = None,
    throughput_units_per_hour: Optional[float] = None,
) -> Dict[str, float]:
    """
    Proxy KPIs derived from telemetry coverage and simple statistics.
    This is a placeholder until platform exposes true OEE/quality/downtime semantics.
    """
    throughput = float(throughput_units_per_hour or 0.0)
    quality_frame = quality_source_frame if isinstance(quality_source_frame, pd.DataFrame) else frame
    # Treat "value" availability as a proxy for quality yield, but compute from pre-clean rows.
    if "value" in quality_frame.columns and not quality_frame.empty:
        quality_yield = float(quality_frame["value"].notna().mean() * 100.0)
    else:
        quality_yield = 0.0
    # Downtime proxy: fraction of stale gaps above 2x median cadence.
    frame_sorted = frame.sort_values("time")
    diffs = frame_sorted["time"].diff().dt.total_seconds().dropna()
    if diffs.empty:
        downtime_minutes = 0.0
    else:
        med = float(diffs.median())
        downtime_minutes = float((diffs > (2.0 * med)).sum()) * (med / 60.0)
    # OEE proxy: combine quality proxy with utilization proxy from throughput coverage.
    utilization = min(1.0, throughput / 720.0)  # arbitrary scaling; kept explicit as proxy
    oee = max(0.0, min(100.0, quality_yield * utilization))
    return {
        "oee": oee,
        "throughput": throughput,
        "downtime_minutes": downtime_minutes,
        "quality_yield": quality_yield,
    }


def _normalize_scope_token(value: Any) -> str:
    if value is None:
        return ""
    return re.sub(r"[^a-z0-9]+", "", str(value).strip().lower())


def _normalize_sku_scope_token(value: Any) -> str:
    base = _normalize_scope_token(value)
    if not base:
        return ""
    match = re.match(r"^([a-z]*)(\d+)([a-z]*)$", base)
    if not match:
        return base
    prefix, digits, suffix = match.groups()
    trimmed = digits.lstrip("0") or "0"
    return f"{prefix}{trimmed}{suffix}"


def _expand_vcpps_tokens(value: str) -> list[str]:
    base = _normalize_scope_token(value)
    if not base:
        return []
    tokens = {base}
    uuid_match = re.search(r"[0-9a-f]{8}[0-9a-f]{4}[0-9a-f]{4}[0-9a-f]{4}[0-9a-f]{12}", base)
    if uuid_match:
        tokens.add(uuid_match.group(0))
    return [token for token in tokens if token]


def _context_scope_filters(
    frame: pd.DataFrame,
    *,
    tenant: str,
    stream: str,
    vcpps: str,
    sku_mode: str,
    sku_values: list[str],
    user_id: str,
    user_type: str,
    start_ts: pd.Timestamp,
    end_ts: pd.Timestamp,
) -> tuple[pd.DataFrame, Dict[str, Any]]:
    scoped = frame.copy()
    report: Dict[str, Any] = {
        "requested_context": {
            "tenant": tenant,
            "stream": stream,
            "vcpps": vcpps,
            "sku_mode": sku_mode,
            "sku_values": list(sku_values),
            "time_window": {"start_utc": start_ts.isoformat(), "end_utc": end_ts.isoformat()},
        },
        "row_counts": {
            "queried": int(len(frame)),
            "after_time_filter": 0,
            "after_scope_filters": 0,
        },
        "field_validation": {},
        "status": "ok",
        "warnings": [],
    }

    if "time" not in scoped.columns:
        report["status"] = "missing_time_column"
        report["warnings"].append("Telemetry rows do not include `time`; cannot validate time-window scope.")
        return pd.DataFrame(), report

    scoped["time"] = pd.to_datetime(scoped["time"], utc=True, errors="coerce")
    window_mask = scoped["time"].notna() & (scoped["time"] >= start_ts) & (scoped["time"] <= end_ts)
    scoped = scoped[window_mask].copy()
    report["row_counts"]["after_time_filter"] = int(len(scoped))
    if scoped.empty:
        report["status"] = "empty_after_time_filter"
        report["warnings"].append("No telemetry rows remained after time-window filtering.")
        return scoped, report

    time_min = scoped["time"].min()
    time_max = scoped["time"].max()
    report["field_validation"]["time_window"] = {
        "status": "ok",
        "rows_matching": int(len(scoped)),
        "matched_min_utc": time_min.isoformat() if not pd.isna(time_min) else None,
        "matched_max_utc": time_max.isoformat() if not pd.isna(time_max) else None,
    }

    field_specs: list[tuple[str, list[str], list[str], str]] = [
        ("vcpps", ["vcppsId", "vcpps_id", "vcpps"], _expand_vcpps_tokens(vcpps), "required_always"),
        ("tenant", ["tenantId", "tenant_id", "tenant", "companyId", "company_id"], [_normalize_scope_token(tenant)], "required_if_present"),
        ("stream", ["streamId", "stream_id", "stream"], [_normalize_scope_token(stream)], "required_if_present"),
    ]

    sku_tokens = [_normalize_sku_scope_token(item) for item in sku_values if _normalize_sku_scope_token(item)]
    if sku_tokens:
        field_specs.append(("sku", ["activeSku", "sku", "skuId"], sku_tokens, "required_if_present"))
    user_tokens = [_normalize_scope_token(user_id)] if _normalize_scope_token(user_id) else []
    if user_tokens:
        field_specs.append(("user", ["userId", "user_id", "ownerUserId", "createdBy", "username"], user_tokens, "optional"))
    user_type_tokens = [_normalize_scope_token(user_type)] if _normalize_scope_token(user_type) else []
    if user_type_tokens:
        field_specs.append(("user_type", ["userType", "user_type", "role", "userRole"], user_type_tokens, "optional"))

    for field_name, candidate_cols, expected_tokens, mode in field_specs:
        if not expected_tokens:
            report["field_validation"][field_name] = {"status": "not_requested", "columns": candidate_cols}
            continue
        present_cols = [col for col in candidate_cols if col in scoped.columns]
        if not present_cols:
            status = "missing_column_required" if mode == "required_always" else "missing_column_unavailable"
            report["field_validation"][field_name] = {
                "status": status,
                "expected": expected_tokens,
                "columns": candidate_cols,
            }
            if mode == "required_always":
                report["status"] = "missing_required_scope_column"
                report["warnings"].append(f"Missing required scope column(s) for {field_name}: {candidate_cols}.")
                return pd.DataFrame(), report
            report["warnings"].append(f"Scope column for {field_name} was not found in telemetry; filter could not be applied.")
            continue

        scoped_before = scoped.copy()
        combined_mask = pd.Series(False, index=scoped.index)
        matched_cols: list[str] = []
        for col in present_cols:
            if field_name == "sku":
                series_tokens = scoped[col].map(_normalize_sku_scope_token)
            else:
                series_tokens = scoped[col].map(_normalize_scope_token)
            if field_name == "sku" and sku_mode == "family":
                col_mask = series_tokens.map(lambda value: any(value.startswith(token) for token in expected_tokens))
            elif field_name == "vcpps":
                col_mask = series_tokens.map(
                    lambda value: any(
                        value == token
                        or (len(token) >= 6 and token in value)
                        or (len(value) >= 6 and value in token)
                        for token in expected_tokens
                    )
                )
            else:
                col_mask = series_tokens.isin(expected_tokens)
            if bool(col_mask.any()):
                matched_cols.append(col)
            combined_mask = combined_mask | col_mask

        scoped = scoped[combined_mask].copy()
        rows_matching = int(len(scoped))
        field_status = "ok" if rows_matching > 0 else ("empty_after_required_filter" if mode != "optional" else "empty_after_optional_filter")
        report["field_validation"][field_name] = {
            "status": field_status,
            "expected": expected_tokens,
            "present_columns": present_cols,
            "matched_columns": matched_cols,
            "rows_matching": rows_matching,
            "filter_mode": "prefix_family" if field_name == "sku" and sku_mode == "family" else "exact",
        }
        if rows_matching == 0:
            observed_preview: dict[str, list[str]] = {}
            for col in present_cols[:3]:
                sample = (
                    scoped_before[col]
                    .dropna()
                    .astype(str)
                    .map(lambda value: value.strip())
                    .loc[lambda s: s != ""]
                    .head(5)
                    .tolist()
                )
                if sample:
                    observed_preview[col] = sample
            if observed_preview:
                report["field_validation"][field_name]["observed_preview"] = observed_preview
            if mode != "optional":
                report["status"] = "empty_after_scope_filter"
                report["warnings"].append(f"No rows matched enforced {field_name} scope filter.")
                return scoped, report
            # Optional scope keys (tenant/stream/sku) should not hard-fail run compute.
            scoped = scoped_before
            report["field_validation"][field_name]["status"] = "no_match_optional_filter_skipped"
            report["field_validation"][field_name]["rows_matching"] = int(len(scoped))
            report["warnings"].append(f"No rows matched optional {field_name} filter; continuing without this filter.")
            continue

    report["row_counts"]["after_scope_filters"] = int(len(scoped))
    return scoped, report


def _bucket_throughput_units_from_signal(
    frame: pd.DataFrame,
    *,
    signal_name: Optional[str],
    bucket_seconds: int,
) -> pd.DataFrame:
    if frame.empty or not signal_name:
        return pd.DataFrame()

    signal_df = frame[frame["sensor"].fillna("").astype(str) == str(signal_name)].copy()
    if signal_df.empty:
        return pd.DataFrame()
    signal_df["bucket_ts"] = signal_df["time"].dt.floor(f"{max(bucket_seconds, 1)}s")
    signal_df = signal_df.sort_values(["pa", "machine", "time"])

    unit_rows: list[Dict[str, Any]] = []
    for (_, _), scope_df in signal_df.groupby(["pa", "machine"], dropna=False):
        ordered = scope_df.sort_values("time")
        values = pd.to_numeric(ordered["value"], errors="coerce").astype(float).to_list()
        buckets = ordered["bucket_ts"].to_list()
        if len(values) < 2:
            continue
        for idx in range(1, len(values)):
            prev = float(values[idx - 1])
            cur = float(values[idx])
            diff = cur - prev
            produced_units = diff if diff >= 0 else max(cur, 0.0)
            if produced_units <= 0:
                continue
            unit_rows.append({"bucket_ts": buckets[idx], "produced_units": produced_units})

    if not unit_rows:
        return pd.DataFrame()

    produced = pd.DataFrame(unit_rows)
    out = (
        produced.groupby("bucket_ts", dropna=False)["produced_units"]
        .sum()
        .reset_index()
        .sort_values("bucket_ts")
    )
    out["throughput_units_per_hour"] = out["produced_units"].astype(float) * (3600.0 / max(bucket_seconds, 1))
    return out[["bucket_ts", "throughput_units_per_hour"]]


def _inject_throughput_units_feature(
    silver_wide_df: pd.DataFrame,
    *,
    scoped_clean_frame: pd.DataFrame,
    production_metrics: Dict[str, Any],
    bucket_seconds: int,
) -> tuple[pd.DataFrame, str]:
    if silver_wide_df.empty:
        return silver_wide_df, "silver_wide_empty"

    source = "proxy_scaled_from_row_rate"
    merged = silver_wide_df.copy()
    bucket_units_df = _bucket_throughput_units_from_signal(
        scoped_clean_frame,
        signal_name=production_metrics.get("signal_name"),
        bucket_seconds=bucket_seconds,
    )
    if not bucket_units_df.empty:
        merged = merged.merge(bucket_units_df, on="bucket_ts", how="left")
        source = "counter_signal_bucketized"

    if "throughput_units_per_hour" not in merged.columns:
        merged["throughput_units_per_hour"] = pd.NA
    coverage = float(merged["throughput_units_per_hour"].notna().mean()) if not merged.empty else 0.0
    if coverage < 0.80:
        run_target = float(production_metrics.get("throughput_units_per_hour") or 0.0)
        proxy_mean = float(merged["throughput_proxy"].astype(float).mean()) if "throughput_proxy" in merged.columns else 0.0
        if run_target > 0 and proxy_mean > 1e-9:
            scale = run_target / proxy_mean
            merged["throughput_units_per_hour"] = merged["throughput_units_per_hour"].fillna(merged["throughput_proxy"].astype(float) * scale)
            source = f"{source}+scaled_proxy_fill"
        else:
            merged["throughput_units_per_hour"] = merged["throughput_units_per_hour"].fillna(
                pd.to_numeric(merged.get("throughput_proxy"), errors="coerce").fillna(0.0)
            )
            source = f"{source}+proxy_passthrough_fill"

    merged["throughput_units_per_hour"] = pd.to_numeric(merged["throughput_units_per_hour"], errors="coerce").fillna(0.0)
    return merged, source


def _zone_cards_from_frame(
    frame: pd.DataFrame,
    vcpps_id: str,
    throughput_by_process_area: Optional[Dict[str, float]] = None,
) -> list[Dict[str, Any]]:
    from .telemetry_adapter import telemetry_backend
    from .telemetry_source import source_fields_for_backend

    now_utc = pd.Timestamp.now(tz="UTC")
    cards: list[Dict[str, Any]] = []
    source, provider = source_fields_for_backend(telemetry_backend())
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
        pa_key = str(pa or "").strip()
        zone_throughput = float((throughput_by_process_area or {}).get(pa_key) or 0.0)
        cards.append(
            {
                "zoneId": str(pa).lstrip("P") if str(pa).upper().startswith("P") else str(pa),
                "zoneName": f"Process Area {pa}",
                "statusLabel": "Live telemetry (heuristic)",
                "severity": severity,
                "source": source,
                "alertsCount": alerts_count,
                "bullets": [
                    f"Source: {provider} ({vcpps_id})",
                    f"Latest value: {latest_value:.3f}",
                    f"Avg/std: {avg:.3f}/{std:.3f}, z={z:.2f}",
                    f"Recency: {int(recency_s)}s",
                ],
                "updatedAt": latest_time.isoformat(),
                "throughput": int(round(zone_throughput)),
                "alerts": None,
            }
        )
    return cards


def _throughput_units_from_sku_production(
    vcpps_id: str,
    sku_values: list[str],
    window_seconds: float,
) -> tuple[Optional[float], bool]:
    """Window target and whether a positive daily target is configured on ``skuProduction``."""
    from .telemetry_adapter import load_vcpps_sku_production
    from .vcpps_sku import has_configured_daily_target, sku_production_window_units

    try:
        production = load_vcpps_sku_production(vcpps_id)
    except Exception as exc:
        logger.warning("skuProduction throughput skipped for %s: %s", vcpps_id, exc)
        return None, False
    return (
        sku_production_window_units(production, sku_values, window_seconds),
        has_configured_daily_target(production, sku_values),
    )


def _resolve_sku_scope(ctx: Dict[str, Any]) -> tuple[str, list[str], Dict[str, Any]]:
    sku_values = normalize_sku_values(ctx.get("sku_values") or [], ctx.get("sku"))
    sku_mode, sku_mode_info = resolve_sku_mode(ctx.get("sku_mode"), sku_values)
    if sku_mode == "all":
        sku_values = []
        sku_mode_info["sku_values"] = []
        sku_mode_info["mapping_note"] = (
            f"{sku_mode_info.get('mapping_note') or 'resolved'}; all_mode_ignores_sku_filter"
        )
    return sku_mode, sku_values, sku_mode_info


def _normalize_goal_ids(ctx: Dict[str, Any]) -> list[str]:
    raw = ctx.get("goals") or ctx.get("modelingGoals") or []
    if isinstance(raw, str):
        raw = [raw]
    out: list[str] = []
    for item in raw if isinstance(raw, list) else []:
        token = str(item or "").strip().lower()
        if token and token not in out:
            out.append(token)
    return out


def _horizon_seconds(horizon: str) -> Optional[int]:
    key = str(horizon or "").strip().lower()
    if key == "shift":
        return 8 * 3600
    if key == "day":
        return 24 * 3600
    if key == "week":
        return 7 * 24 * 3600
    if key == "month":
        return 30 * 24 * 3600
    return None


def _resolve_bucket_seconds(horizon: str, goal_ids: list[str]) -> int:
    key = str(horizon or "").strip().lower()
    if key == "shift":
        bucket = 300
    elif key == "day":
        bucket = 600
    elif key == "week":
        bucket = 1800
    elif key == "month":
        bucket = 3600
    else:
        bucket = int(os.getenv("RUN_COMPUTE_BUCKET_SECONDS", "300"))
    goals = set(goal_ids or [])
    if "reduce_defects" in goals or "validate_constraints" in goals:
        bucket = max(120, int(bucket * 0.5))
    if "improve_energy" in goals:
        bucket = min(3600, int(bucket * 1.5))
    return max(60, int(bucket))


_ANSI_ESCAPE_RE = re.compile(r"\x1B\[[0-?]*[ -/]*[@-~]")


def _spark_fail_status(cleaned: str) -> str:
    from .spark_fail import spark_fail_status

    return spark_fail_status(cleaned)


def _clean_spark_error(blob: str) -> str:
    text = _ANSI_ESCAPE_RE.sub("", str(blob or ""))
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines:
        return "unknown_spark_error"

    # Prefer the actual exception message over traceback source lines such as
    # `raise RuntimeError(...)`, which are not useful in the UI.
    for line in reversed(lines):
        lower = line.lower()
        if lower.startswith("runtimeerror:"):
            return line.split(":", 1)[1].strip()[:600] or line[:600]
        if lower.startswith("valueerror:"):
            return line.split(":", 1)[1].strip()[:600] or line[:600]
        if lower.startswith("exception:"):
            return line.split(":", 1)[1].strip()[:600] or line[:600]

    priority_tokens = (
        "no_rows_after_scope_validation",
        "invalid choice",
        "invalid_sku_mode",
        "spark_materializer_missing",
        "error:",
    )
    lowered = [line.lower() for line in lines]
    for token in priority_tokens:
        for idx, line in enumerate(lowered):
            if "raise runtimeerror" in line:
                continue
            if token in line:
                return lines[idx][:600]
    if any("traceback" in line for line in lowered):
        tail = lines[-6:]
        return " | ".join(tail)[:700]
    return lines[-1][:600]


def _is_missing_pyspark_error(blob: str) -> bool:
    text = str(blob or "").lower()
    return "modulenotfounderror" in text and "no module named 'pyspark'" in text


def _try_bootstrap_pyspark() -> tuple[bool, str]:
    global _PYSPARK_BOOTSTRAP_ATTEMPTED
    if _PYSPARK_BOOTSTRAP_ATTEMPTED:
        return False, "bootstrap_already_attempted"
    _PYSPARK_BOOTSTRAP_ATTEMPTED = True

    enabled = str(os.getenv("SPARK_AUTO_INSTALL_PYSPARK", "1")).strip().lower() in {"1", "true", "yes", "on"}
    if not enabled:
        return False, "bootstrap_disabled"

    try:
        proc = subprocess.run(
            [sys.executable, "-m", "pip", "install", "pyspark"],
            capture_output=True,
            text=True,
            timeout=int(os.getenv("SPARK_PIP_INSTALL_TIMEOUT_SEC", "600")),
        )
    except Exception as exc:
        return False, f"bootstrap_exec_failed:{exc}"

    if proc.returncode != 0:
        detail = _clean_spark_error((proc.stderr or "") + "\n" + (proc.stdout or ""))
        return False, f"bootstrap_install_failed:{detail}"

    return True, "bootstrap_install_ok"


def _resolve_spark_materialize_script_path() -> tuple[Optional[Path], list[str]]:
    raw_override = os.getenv("SPARK_MATERIALIZE_SCRIPT_PATH")
    searched: list[str] = []
    if raw_override and str(raw_override).strip():
        candidate = Path(str(raw_override).strip()).expanduser().resolve()
        searched.append(str(candidate))
        if candidate.exists():
            return candidate, searched

    target_parts = ("pipelines", "bronze-materializer", "spark_materialize.py")
    seen: set[str] = set()
    for base in [Path(__file__).resolve()] + list(Path(__file__).resolve().parents):
        candidate = (base / target_parts[0] / target_parts[1] / target_parts[2]).resolve()
        key = str(candidate)
        if key in seen:
            continue
        seen.add(key)
        searched.append(key)
        if candidate.exists():
            return candidate, searched

    return None, searched


def _machine_ids_for_run(ctx: Dict[str, Any]) -> list[str]:
    """Hierarchy selection saved on the session. Empty keeps the whole plant."""
    return machine_ids_from_context(ctx)


def _observed_signal_ids(frame: pd.DataFrame) -> list[str]:
    if frame is None or getattr(frame, "empty", True):
        return []
    found: list[str] = []
    for column in ("sensor", "sensor_id", "actuator_id", "tag_id"):
        if column not in frame.columns:
            continue
        found.extend(str(item) for item in frame[column].tolist())
    return found


def _telemetry_signal_gaps(
    vcpps: str,
    sku_values: list[str],
    machine_ids: list[str],
    frame: pd.DataFrame,
) -> Dict[str, Any]:
    """Document signals the read did not return. A gap is zero rows, not a null value."""
    try:
        from .telemetry_adapter import load_vcpps_process_area_payload

        payload = load_vcpps_process_area_payload(vcpps)
        signals = document_signal_ids(payload, sku_values, machine_ids)
    except Exception as exc:
        logger.exception("Document signal list failed: vcpps=%s", vcpps)
        return {
            "documentSignalCount": 0,
            "signalsWithRows": 0,
            "signalsWithZeroRows": 0,
            "missingSignalIds": [],
            "detail": f"Document signal list failed: {exc}",
        }
    if not signals:
        return {
            "documentSignalCount": 0,
            "signalsWithRows": 0,
            "signalsWithZeroRows": 0,
            "missingSignalIds": [],
            "detail": "The vCPPS document has no process-area signals for this scope.",
        }
    gap = signals_with_zero_rows(signals, _observed_signal_ids(frame))
    gap["detail"] = "ok"
    gap["machineScope"] = list(machine_ids)
    gap["sensorCount"] = sum(1 for item in signals if item.get("kind") == "sensor")
    gap["actuatorCount"] = sum(1 for item in signals if item.get("kind") == "actuator")
    return gap


def _run_spark_materialization_if_enabled(
    *,
    run_id: str,
    tenant: str,
    vcpps: str,
    stream: str,
    sku_mode: str,
    sku_values: list[str],
    user_id: str,
    user_type: str,
    start_ts: pd.Timestamp,
    end_ts: pd.Timestamp,
    machine_ids: Optional[list[str]] = None,
) -> tuple[bool, str, Dict[str, Any]]:
    enabled = str(os.getenv("SPARK_MATERIALIZE_ON_RUN", "1")).strip().lower() in {"1", "true", "yes", "on"}
    if not enabled:
        return True, "disabled", {}
    script_path, searched_paths = _resolve_spark_materialize_script_path()
    if script_path is None:
        searched = ",".join(searched_paths[:6])
        return False, f"spark_materializer_missing:searched={searched}", {}
    if str(sku_mode or "").strip().lower() not in set(ALLOWED_SKU_MODES):
        return (
            False,
            (
                "invalid_sku_mode_before_spark:"
                f" received_sku_mode={sku_mode!r};"
                f" allowed={list(ALLOWED_SKU_MODES)};"
                f" sku_values={list(sku_values or [])}"
            ),
            {
                "received_sku_mode": sku_mode,
                "allowed_sku_modes": list(ALLOWED_SKU_MODES),
                "sku_values": list(sku_values or []),
            },
        )
    hours = max(1, int((end_ts - start_ts).total_seconds() / 3600.0))
    sku_values_arg = ",".join([str(item).strip() for item in sku_values if str(item).strip()])
    cmd = [
        sys.executable,
        str(script_path),
        "--run-id",
        run_id,
        "--tenant-id",
        tenant,
        "--vcpps-id",
        vcpps,
        "--stream-id",
        stream,
        "--start-time",
        start_ts.isoformat(),
        "--end-time",
        end_ts.isoformat(),
        "--sku-mode",
        str(sku_mode or "single"),
        "--sku-values",
        sku_values_arg,
        "--user-id",
        str(user_id or ""),
        "--user-type",
        str(user_type or ""),
        "--strict-scope",
        str(os.getenv("SPARK_STRICT_SCOPE", "true")),
        "--hours",
        str(hours),
        "--source",
        str(os.getenv("SPARK_MATERIALIZE_SOURCE", "both")),
        "--machine-ids",
        ",".join([str(item).strip() for item in (machine_ids or []) if str(item).strip()]),
    ]
    if os.getenv("SPARK_LAKEHOUSE_OUTPUT_ROOT"):
        cmd.extend(["--output-root", str(os.getenv("SPARK_LAKEHOUSE_OUTPUT_ROOT"))])
    if os.getenv("RUN_COMPUTE_CHECKPOINT_ROOT"):
        cmd.extend(["--checkpoint-dir", str(os.getenv("RUN_COMPUTE_CHECKPOINT_ROOT"))])
    # Mid-job resume: spark auto-loads matching Timescale partition checkpoints
    # for this run_id unless an explicit slice index is forced via env.
    resume_slice = (os.getenv("RUN_COMPUTE_RESUME_FROM_SLICE") or "").strip()
    if resume_slice.isdigit():
        cmd.extend(["--resume-from-slice", resume_slice])

    def _clear_read_checkpoint() -> None:
        try:
            from .compute_read_checkpoint import clear_checkpoint

            clear_checkpoint(run_id)
        except Exception:
            logger.exception("Could not clear compute read checkpoint: run_id=%s", run_id)

    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=int(os.getenv("SPARK_MATERIALIZE_TIMEOUT_SEC", "900")))
    if proc.returncode != 0:
        err_blob = (proc.stderr or "") + "\n" + (proc.stdout or "")
        if _is_missing_pyspark_error(err_blob):
            boot_ok, boot_status = _try_bootstrap_pyspark()
            if boot_ok:
                retry_proc = subprocess.run(
                    cmd,
                    capture_output=True,
                    text=True,
                    timeout=int(os.getenv("SPARK_MATERIALIZE_TIMEOUT_SEC", "900")),
                )
                if retry_proc.returncode == 0:
                    try:
                        output_payload = json.loads((retry_proc.stdout or "{}").strip() or "{}")
                        if not isinstance(output_payload, dict):
                            output_payload = {}
                    except Exception:
                        output_payload = {}
                    output_payload["pyspark_bootstrap"] = {
                        "status": boot_status,
                        "applied": True,
                    }
                    _clear_read_checkpoint()
                    return True, "ok_after_pyspark_bootstrap", output_payload
                err_blob = (retry_proc.stderr or "") + "\n" + (retry_proc.stdout or "")
            else:
                cleaned_boot = _clean_spark_error(err_blob)
                return False, f"spark_materialization_failed:pyspark_missing:{boot_status}:{cleaned_boot}", {}
        if "Manifest already exists for run_id=" in err_blob and "manifest immutability prevents overwrite" in err_blob:
            output_root = _spark_lakehouse_root()
            _clear_read_checkpoint()
            return (
                True,
                "manifest_exists_reuse",
                {
                    "manifest": str(output_root / "job_metadata" / f"run_id={run_id}" / "manifest.json"),
                    "validation_report": str(output_root / "job_metadata" / f"run_id={run_id}" / "validation_report.json"),
                },
            )
        cleaned = _clean_spark_error(err_blob)
        return False, _spark_fail_status(cleaned), {}
    try:
        output_payload = json.loads((proc.stdout or "{}").strip() or "{}")
        if not isinstance(output_payload, dict):
            output_payload = {}
    except Exception:
        output_payload = {}
    _clear_read_checkpoint()
    return True, "ok", output_payload


def _spark_lakehouse_root() -> Path:
    raw = os.getenv("SPARK_LAKEHOUSE_OUTPUT_ROOT")
    if raw and str(raw).strip():
        return Path(str(raw)).expanduser().resolve()
    return (Path(__file__).resolve().parents[1] / "runtime_data" / "lakehouse").resolve()


def _read_scoped_spark_dataset(
    *,
    layer: str,
    tenant: str,
    vcpps: str,
    stream: str,
    source: str,
    dataset: str,
    run_id: str,
    output_root: Path,
) -> pd.DataFrame:
    base = output_root / layer / f"tenant_id={tenant}" / f"vcpps_id={vcpps}" / f"stream_id={stream}" / f"source={source}" / f"dataset={dataset}"
    if not base.exists():
        return pd.DataFrame()
    frame = read_parquet(base)
    if frame.empty:
        return frame
    if "run_id" in frame.columns:
        frame = frame[frame["run_id"].fillna("").astype(str) == str(run_id)].copy()
    return frame


def _load_spark_materialized_layers(
    *,
    run_id: str,
    tenant: str,
    vcpps: str,
    stream: str,
    spark_output: Dict[str, Any],
) -> tuple[Optional[Dict[str, pd.DataFrame]], Dict[str, Any], str]:
    output_root = _spark_lakehouse_root()
    manifest_path: Optional[Path] = None
    validation_path: Optional[Path] = None
    if isinstance(spark_output, dict):
        manifest_raw = spark_output.get("manifest")
        validation_raw = spark_output.get("validation_report")
        if manifest_raw:
            manifest_path = Path(str(manifest_raw))
        if validation_raw:
            validation_path = Path(str(validation_raw))
    if manifest_path is None:
        candidate = output_root / "job_metadata" / f"run_id={run_id}" / "manifest.json"
        if candidate.exists():
            manifest_path = candidate
    if validation_path is None:
        candidate = output_root / "job_metadata" / f"run_id={run_id}" / "validation_report.json"
        if candidate.exists():
            validation_path = candidate

    manifest_doc: Dict[str, Any] = {}
    validation_doc: Dict[str, Any] = {}
    if manifest_path and manifest_path.exists():
        try:
            payload = json.loads(manifest_path.read_text(encoding="utf-8"))
            if isinstance(payload, dict):
                manifest_doc = payload
        except Exception:
            manifest_doc = {}
    if validation_path and validation_path.exists():
        try:
            payload = json.loads(validation_path.read_text(encoding="utf-8"))
            if isinstance(payload, dict):
                validation_doc = payload
        except Exception:
            validation_doc = {}

    bronze_telemetry_df = _read_scoped_spark_dataset(
        layer="bronze",
        tenant=tenant,
        vcpps=vcpps,
        stream=stream,
        source="influxdb3",
        dataset="bronze_influx_telemetry_long",
        run_id=run_id,
        output_root=output_root,
    )
    silver_long_df = _read_scoped_spark_dataset(
        layer="silver",
        tenant=tenant,
        vcpps=vcpps,
        stream=stream,
        source="spark",
        dataset="silver_long",
        run_id=run_id,
        output_root=output_root,
    )
    silver_wide_df = _read_scoped_spark_dataset(
        layer="silver",
        tenant=tenant,
        vcpps=vcpps,
        stream=stream,
        source="spark",
        dataset="silver_wide",
        run_id=run_id,
        output_root=output_root,
    )
    gold_df = _read_scoped_spark_dataset(
        layer="gold",
        tenant=tenant,
        vcpps=vcpps,
        stream=stream,
        source="spark",
        dataset="gold_model_ready",
        run_id=run_id,
        output_root=output_root,
    )

    if bronze_telemetry_df.empty:
        return None, {"manifest": manifest_doc, "validation": validation_doc}, "spark_bronze_telemetry_missing_or_empty"
    if silver_long_df.empty:
        return None, {"manifest": manifest_doc, "validation": validation_doc}, "spark_silver_long_missing_or_empty"
    if silver_wide_df.empty:
        return None, {"manifest": manifest_doc, "validation": validation_doc}, "spark_silver_wide_missing_or_empty"
    if gold_df.empty:
        return None, {"manifest": manifest_doc, "validation": validation_doc}, "spark_gold_missing_or_empty"

    scope_validation = {}
    if isinstance(validation_doc.get("scope_validation"), dict):
        scope_validation = validation_doc.get("scope_validation")

    metadata = {
        "manifest": manifest_doc,
        "validation": validation_doc,
        "manifest_path": str(manifest_path) if manifest_path else None,
        "validation_path": str(validation_path) if validation_path else None,
        "scope_validation": scope_validation,
        "output_root": str(output_root),
    }
    return (
        {
            "bronze_telemetry": bronze_telemetry_df,
            "silver_long": silver_long_df,
            "silver_wide": silver_wide_df,
            "gold_model_ready": gold_df,
        },
        metadata,
        "ok",
    )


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


def _assess_model_lifecycle(
    frame: pd.DataFrame,
    zone_cards: list[Dict[str, Any]],
    kpi_proxy: Dict[str, Any],
    *,
    quality_available: bool = True,
) -> Dict[str, Any]:
    diffs = frame.sort_values("time")["time"].diff().dt.total_seconds().dropna()
    stale_gap_ratio = float((diffs > (2.0 * float(diffs.median()))).mean()) if not diffs.empty and float(diffs.median()) > 0 else 0.0
    severe_zone_ratio = (
        sum(1 for item in zone_cards if str(item.get("severity")) in {"high", "critical"}) / max(len(zone_cards), 1)
    )
    data_quality_score = round(max(0.0, min(1.0, frame["value"].notna().mean() - stale_gap_ratio)), 3)
    raw_quality = kpi_proxy.get("quality_yield")
    quality_value: Optional[float] = None
    if quality_available and raw_quality is not None:
        try:
            parsed_quality = float(raw_quality)
            if not np.isnan(parsed_quality) and not np.isinf(parsed_quality):
                quality_value = parsed_quality
        except (TypeError, ValueError):
            quality_value = None
    quality_low = bool(quality_value is not None and quality_value < 85.0)
    retrain_recommended = bool(data_quality_score < 0.88 or severe_zone_ratio >= 0.5 or quality_low)
    reasons = []
    if data_quality_score < 0.88:
        reasons.append("Data quality score dropped below heuristic threshold.")
    if severe_zone_ratio >= 0.5:
        reasons.append("At least half of zones are high/critical in the selected window.")
    if quality_low:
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


def _detect_missing_grasp_kpi_inputs(
    kpi_proxy: Dict[str, Any],
    production_kpis: Optional[list[Dict[str, Any]]] = None,
) -> list[str]:
    missing: list[str] = []
    if isinstance(production_kpis, list):
        card_map = {
            str(card.get("id") or "").strip(): card
            for card in production_kpis
            if isinstance(card, dict)
        }
        for card_id, kpi_key in (
            ("throughput", "throughput"),
            ("quality-yield", "quality_yield"),
            ("downtime", "downtime_minutes"),
        ):
            card = card_map.get(card_id)
            if not isinstance(card, dict):
                continue
            source_mode = str(card.get("sourceMode") or "").strip().lower()
            if source_mode in {"unavailable", "no_data"}:
                missing.append(kpi_key)
            elif (
                card_id == "throughput"
                and float(card.get("value") or 0.0) <= 0.0
                and str(card.get("status") or "").strip().lower() == "warning"
                and "not on the vcpps document" in str(card.get("deltaLabel") or "").strip().lower()
            ):
                missing.append(kpi_key)

    for kpi_key in ("throughput", "quality_yield", "downtime_minutes"):
        raw = kpi_proxy.get(kpi_key) if isinstance(kpi_proxy, dict) else None
        if raw is None or (isinstance(raw, str) and not raw.strip()):
            missing.append(kpi_key)
            continue
        try:
            numeric = float(raw)
        except (TypeError, ValueError):
            missing.append(kpi_key)
            continue
        if np.isnan(numeric) or np.isinf(numeric):
            missing.append(kpi_key)

    explicit_missing = kpi_proxy.get("missing_inputs") if isinstance(kpi_proxy, dict) else None
    if isinstance(explicit_missing, list):
        for token in explicit_missing:
            cleaned = str(token or "").strip()
            if cleaned:
                missing.append(cleaned)

    return list(dict.fromkeys(missing))


def _build_grasp_rl_artifacts(
    *,
    run_id: str,
    tenant: str,
    vcpps: str,
    stream: str,
    sku_values: list[str],
    frame: pd.DataFrame,
    silver_long_df: pd.DataFrame,
    zone_cards: list[Dict[str, Any]],
    kpi_proxy: Dict[str, Any],
    maintenance_items: list[Dict[str, Any]],
    production_kpis: Optional[list[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Build structured GRASP+RL-style heuristic artifacts for downstream governed consumption.

    This preserves the required upstream linkage pattern:
    - regime segmentation
    - selected feature signals
    - policy candidate set under constraints
    """
    missing_inputs = _detect_missing_grasp_kpi_inputs(kpi_proxy, production_kpis)

    feature_importance: Dict[str, float] = {}
    if not silver_long_df.empty and "sensor" in silver_long_df.columns:
        scored_frame = silver_long_df.copy()
        instability_col = "instability_component" if "instability_component" in scored_frame.columns else None
        if instability_col is None and "instability_proxy" in scored_frame.columns:
            instability_col = "instability_proxy"
        if "range_proxy" not in scored_frame.columns and {"value_max", "value_min"}.issubset(scored_frame.columns):
            scored_frame["range_proxy"] = pd.to_numeric(scored_frame["value_max"], errors="coerce").fillna(0.0) - pd.to_numeric(
                scored_frame["value_min"], errors="coerce"
            ).fillna(0.0)

        if instability_col is not None and "range_proxy" in scored_frame.columns:
            scored = (
                scored_frame.groupby("sensor", dropna=False)[[instability_col, "range_proxy"]]
                .mean()
                .assign(
                    score=lambda df_: df_[instability_col].fillna(0.0) * 0.6 + pd.to_numeric(df_["range_proxy"], errors="coerce").fillna(0.0) * 0.4
                )
                .sort_values("score", ascending=False)
                .head(8)
            )
        else:
            scored = pd.DataFrame()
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

    anomaly_pressure = 0.0
    if zone_cards:
        severe_count = sum(1 for item in zone_cards if str(item.get("severity")) in {"high", "critical"})
        anomaly_pressure = severe_count / max(len(zone_cards), 1)
    if not silver_long_df.empty and "anomaly_label" in silver_long_df.columns:
        try:
            anomaly_pressure = max(anomaly_pressure, float(pd.to_numeric(silver_long_df["anomaly_label"], errors="coerce").fillna(0.0).mean()))
        except Exception:
            pass

    if missing_inputs:
        current_regime = "unavailable"
        optimization_loop = optimize_grasp_rl_recommendations(
            run_id=run_id,
            tenant=tenant,
            vcpps=vcpps,
            stream=stream,
            sku_values=sku_values,
            regime=current_regime,
            kpi_proxy=kpi_proxy,
            maintenance_items=maintenance_items,
            anomaly_pressure=anomaly_pressure,
            feature_importance=feature_importance,
            missing_inputs=missing_inputs,
        )
        return {
            "status": "unavailable",
            "provenance_mode": "rule_based_heuristic",
            "missing_inputs": missing_inputs,
            "degraded_reason": str(
                optimization_loop.get("degraded_reason")
                or f"Required KPI inputs are unavailable ({', '.join(missing_inputs)}); heuristic regime classification and policy candidates were suppressed."
            ),
            "regime_segmentation": {
                "current_regime": "unavailable",
                "missing_inputs": missing_inputs,
                "regimes": {
                    "good": "Stable throughput, acceptable quality, low anomaly pressure.",
                    "degraded": "Recoverable drift detected; controlled correction recommended.",
                    "bad": "High instability or downtime; recovery sequence required before ramp-up.",
                    "unavailable": "Required KPI inputs are unavailable; heuristic regime classification suppressed.",
                },
            },
            "feature_importance": feature_importance,
            "policy_candidates": [],
            "selected_policy": None,
            "optimization_loop": optimization_loop,
            "control_mode": str(optimization_loop.get("control_mode") or "recommendation_only"),
            "evidence": optimization_loop.get("evidence") if isinstance(optimization_loop.get("evidence"), list) else [],
        }

    severe = any(str(item.get("severity")) in {"high", "critical"} for item in zone_cards)
    degraded_maintenance = any(float(item.get("healthScore") or 0.0) < 0.7 for item in maintenance_items)
    throughput = float(kpi_proxy["throughput"])
    quality = float(kpi_proxy["quality_yield"])
    downtime = float(kpi_proxy["downtime_minutes"])

    if severe or degraded_maintenance or quality < 92.0:
        current_regime = "degraded"
    elif throughput <= 0 or downtime > 45.0:
        current_regime = "bad"
    else:
        current_regime = "good"

    regime_segmentation = {
        "current_regime": current_regime,
        "missing_inputs": [],
        "regimes": {
            "good": "Stable throughput, acceptable quality, low anomaly pressure.",
            "degraded": "Recoverable drift detected; controlled correction recommended.",
            "bad": "High instability or downtime; recovery sequence required before ramp-up.",
        },
    }

    optimization_loop = optimize_grasp_rl_recommendations(
        run_id=run_id,
        tenant=tenant,
        vcpps=vcpps,
        stream=stream,
        sku_values=sku_values,
        regime=current_regime,
        kpi_proxy=kpi_proxy,
        maintenance_items=maintenance_items,
        anomaly_pressure=anomaly_pressure,
        feature_importance=feature_importance,
        missing_inputs=[],
    )
    policy_candidates = optimization_loop.get("policy_candidates") if isinstance(optimization_loop.get("policy_candidates"), list) else []
    selected_policy = optimization_loop.get("selected_policy") if isinstance(optimization_loop.get("selected_policy"), dict) else None

    return {
        "status": "available",
        "provenance_mode": "rule_based_heuristic",
        "missing_inputs": [],
        "regime_segmentation": regime_segmentation,
        "feature_importance": feature_importance,
        "policy_candidates": policy_candidates,
        "selected_policy": selected_policy,
        "optimization_loop": optimization_loop,
        "control_mode": str(optimization_loop.get("control_mode") or "recommendation_only"),
        "evidence": optimization_loop.get("evidence") if isinstance(optimization_loop.get("evidence"), list) else [],
    }


def _build_gold_layer(
    frame: pd.DataFrame,
    kpi_proxy: Dict[str, float],
    zone_cards: list[Dict[str, Any]],
    maintenance_items: list[Dict[str, Any]],
    points: list[Dict[str, Any]],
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


def _trend_from_points(points: list[Dict[str, Any]]) -> str:
    if len(points) < 3:
        return "uncertain"
    series_values: list[float] = []
    for item in points:
        chosen = item.get("predicted")
        if chosen is None:
            chosen = item.get("actual")
        try:
            number = float(chosen)
        except Exception:
            continue
        if np.isnan(number) or np.isinf(number):
            continue
        series_values.append(number)
    if len(series_values) < 3:
        return "uncertain"
    actual_series = pd.Series(series_values)
    slope = float(actual_series.iloc[-3:].diff().mean())
    if slope > 0.05:
        return "increasing"
    if slope < -0.05:
        return "decreasing"
    return "stable"


def _forecast_horizon_label(horizon: str) -> str:
    normalized = str(horizon or "").strip().lower()
    if normalized == "shift":
        return "next shift"
    if normalized == "day":
        return "next day"
    if normalized == "week":
        return "next week"
    if normalized == "month":
        return "next month"
    return "selected horizon"


def _operator_forecast_summary(trend: str, horizon_label: str) -> str:
    if trend == "increasing":
        return f"Throughput is expected to increase slightly over the {horizon_label}."
    if trend == "decreasing":
        return f"Throughput may decrease over the {horizon_label}. Check the selected area before increasing output."
    if trend == "stable":
        return f"Throughput is expected to stay stable over the {horizon_label}."
    return "Not enough recent data to forecast reliably. Choose a larger time window or run the model again."


def _is_cache_fresh(existing: Dict[str, Any], ttl_seconds: int) -> bool:
    created_at = existing.get("created_at")
    if not created_at:
        return False
    created_ts = pd.to_datetime(created_at, utc=True, errors="coerce")
    if pd.isna(created_ts):
        return False
    age_seconds = float((pd.Timestamp.now(tz="UTC") - created_ts).total_seconds())
    return age_seconds <= max(ttl_seconds, 0)


def _ready_production_kpis(
    *,
    kpi_proxy: Dict[str, float],
    gold_df: pd.DataFrame,
    production_metrics: Dict[str, Any],
    throughput_alignment_source: str,
    throughput_col_used: str,
    quality_col_used: str,
    downtime_col_used: str,
    vcpps: str,
    sku_values: list[str],
    window_seconds: float,
    start_ts: Any = None,
    end_ts: Any = None,
    latest_timestamp_utc: Optional[str] = None,
) -> tuple[list[Dict[str, Any]], Optional[float], bool, str]:
    """KPI cards that can be shown before model scoring finishes."""
    from .vcpps_sku import format_kpi_window_label

    window_label = format_kpi_window_label(start_ts, end_ts, window_seconds)
    throughput_available = bool(float(kpi_proxy.get("throughput") or 0.0) > 0.0)
    throughput_note = str(production_metrics.get("signal_note") or "").strip()
    if not throughput_note:
        if throughput_col_used == "throughput_proxy":
            throughput_note = "Estimated from available plant data."
        elif throughput_col_used == "throughput_kpi_units_per_hour":
            throughput_note = "Calculated from available production data."
        elif throughput_col_used == "throughput_units_per_hour":
            throughput_note = "Calculated from production readings."
        else:
            throughput_note = "Estimated from available plant data."
    throughput_is_proxy = (
        "proxy" in str(throughput_alignment_source or "").lower()
        or str(production_metrics.get("signal_status") or "").lower() != "ok"
    )
    measured_machine_throughput: Optional[float] = None
    measured_machine_source: Optional[str] = None
    if str(production_metrics.get("signal_status") or "").lower() == "ok":
        raw_rate = production_metrics.get("throughput_units_per_hour")
        if raw_rate is not None and float(raw_rate) > 0.0:
            measured_machine_throughput = float(raw_rate)
            sig_name = str(production_metrics.get("signal_name") or "production_counter")
            backend_kind = str(production_metrics.get("measurement_backend") or "TimescaleDB machine counter")
            measured_machine_source = f"{backend_kind} ({sig_name})"
    quality_source_mode = ""
    if "quality_kpi_source" in gold_df.columns and not gold_df.empty:
        quality_modes = gold_df["quality_kpi_source"].dropna().astype(str)
        if not quality_modes.empty:
            quality_source_mode = str(quality_modes.value_counts().idxmax())
    quality_is_proxy = (
        quality_col_used == "derived_from_missing_data_rate"
        or bool(quality_source_mode and "real_counter_yield" not in quality_source_mode.lower())
    )
    downtime_source_mode = ""
    if "downtime_kpi_source" in gold_df.columns and not gold_df.empty:
        downtime_modes = gold_df["downtime_kpi_source"].dropna().astype(str)
        if not downtime_modes.empty:
            downtime_source_mode = str(downtime_modes.value_counts().idxmax())
    downtime_is_proxy = not downtime_source_mode or "machine_state" not in downtime_source_mode.lower()
    oee_is_proxy = throughput_is_proxy or quality_is_proxy or downtime_is_proxy
    document_window_units, configured_daily_target = _throughput_units_from_sku_production(
        vcpps, sku_values, window_seconds
    )
    base_source_label = measured_machine_source or ("TimescaleDB telemetry proxy" if throughput_is_proxy else "TimescaleDB production telemetry")
    cards = apply_document_production_kpis(
        [
            {"id": "oee", "label": "Overall Equipment Effectiveness", "value": round(kpi_proxy["oee"], 2), "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated" if oee_is_proxy else "measured", "sourceLabel": base_source_label},
            {
                "id": "throughput",
                "label": "Throughput",
                "value": round(kpi_proxy["throughput"], 2),
                "unit": "units/hr",
                "deltaValue": 0.0,
                "deltaLabel": "" if throughput_available else throughput_note,
                "status": "neutral" if throughput_available else "warning",
                "sourceMode": "estimated" if throughput_is_proxy else "measured",
                "sourceLabel": base_source_label,
            },
            {"id": "downtime", "label": "Downtime", "value": round(kpi_proxy["downtime_minutes"], 2), "unit": "min", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated" if downtime_is_proxy else "measured", "sourceLabel": base_source_label},
            {"id": "quality-yield", "label": "Quality Yield", "value": round(kpi_proxy["quality_yield"], 2), "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated" if quality_is_proxy else "measured", "sourceLabel": base_source_label},
        ],
        document_window_units,
        configured_daily_target=configured_daily_target,
        measured_machine_throughput=measured_machine_throughput,
        measured_machine_source=measured_machine_source,
        window_label=window_label,
        timestamp_utc=latest_timestamp_utc,
    )
    throughput_from_document = bool(
        measured_machine_throughput is None
        and document_window_units is not None
        and configured_daily_target
    )
    return cards, document_window_units, throughput_from_document, throughput_note


def _history_forecast_while_scoring(
    gold_df: pd.DataFrame,
    *,
    start_ts: pd.Timestamp,
    end_ts: pd.Timestamp,
    horizon: str,
) -> Optional[Dict[str, Any]]:
    """History buckets for the selected window. The future line is still scoring."""
    try:
        from .live_forecast_model import _build_feature_frame

        feature_df, _target_col, _target_mode = _build_feature_frame(gold_df)
    except Exception:
        logger.exception("Could not build forecast history before scoring")
        return None
    points = history_points_for_window(
        feature_df,
        "bucket_start_utc",
        "throughput_model_target",
        start_ts,
        end_ts,
    )
    if not points:
        return None
    actuals = [float(item.get("actual") or 0.0) for item in points]
    return {
        "points": points,
        "summary": "History for the selected window is on the chart. The future line is still scoring.",
        "metricLabel": "Throughput forecast",
        "unit": "units/hr",
        "avgActual": round(sum(actuals) / len(actuals), 2),
        "avgPredicted": 0.0,
        "avgResidual": 0.0,
        "trend": "uncertain",
        "horizon": horizon,
        "historyPoints": len(points),
        "futurePoints": 0,
        "provenanceMode": "scoring_in_progress",
        "provenanceLabel": "Scoring in progress",
    }


def _note_run_partial(run_id: str, *, kpis: list[Dict[str, Any]], zone_cards: list[Dict[str, Any]]) -> None:
    """Show the cards that are ready. Scoring continues after this."""
    if not kpis and not zone_cards:
        return
    try:
        from .run_jobs import note_run_partial

        note_run_partial(run_id, {"kpis": kpis, "zoneStatus": zone_cards})
    except Exception:
        logger.exception("Could not record partial dashboard cards: run_id=%s", run_id)


def _note_run_partial_forecast(run_id: str, forecast: Dict[str, Any]) -> None:
    """Add history points without dropping cards already on screen."""
    if not forecast.get("points"):
        return
    try:
        from .run_jobs import note_run_partial

        note_run_partial(run_id, {"forecast": forecast})
    except Exception:
        logger.exception("Could not record forecast history: run_id=%s", run_id)


def _note_run_stage(run_id: str, stage: str) -> None:
    """Tell the overview which sentence to show. The telemetry read itself is unchanged."""
    try:
        from .run_jobs import note_run_stage

        note_run_stage(run_id, stage)
    except Exception:
        logger.exception("Could not record run stage: run_id=%s stage=%s", run_id, stage)


def compute_and_persist_run_dashboard(
    run_id: str,
    force_refresh: bool = False,
    *,
    blocking: bool = True,
) -> Tuple[Optional[Dict[str, Any]], str]:
    runtime_lifecycle = build_runtime_model_lifecycle_meta()
    existing, status = _store.get(run_id)
    cache_ttl_seconds = int(os.getenv("RUN_OUTPUT_CACHE_TTL_SECONDS", "120"))
    stored_payload = existing.get("payload") if isinstance(existing, dict) else None
    cache_is_fresh = isinstance(existing, dict) and _is_cache_fresh(existing, cache_ttl_seconds)
    # A dashboard read must show the saved result after the short freshness window.
    # A new calculation starts only from an explicit refresh (force_refresh=True).
    serve_stored = (not force_refresh) and isinstance(stored_payload, dict) and (cache_is_fresh or not blocking)
    if serve_stored:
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

    if not blocking:
        return None, "run_compute_not_ready"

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
    stream = str(ctx.get("stream") or "")
    horizon = str(ctx.get("horizon") or "")
    modeling_type = str(ctx.get("modeling_type") or ctx.get("modelingTypeId") or "")
    user_id = str(ctx.get("user_id") or ctx.get("userId") or "")
    user_type = str(ctx.get("user_type") or ctx.get("userType") or "")
    goal_ids = _normalize_goal_ids(ctx)
    try:
        sku_mode, sku_values, sku_mode_info = _resolve_sku_scope(ctx)
    except ValueError as exc:
        return None, f"invalid_sku_mode: {exc}"
    tw = ctx.get("time_window") or {}
    start_utc = tw.get("start_utc")
    end_utc = tw.get("end_utc")
    if not tenant or not vcpps or not stream or not start_utc or not end_utc:
        return None, "context_missing_fields: tenant/vcpps/stream/time_window"

    start_ts = pd.to_datetime(start_utc, utc=True, errors="coerce")
    end_ts = pd.to_datetime(end_utc, utc=True, errors="coerce")
    if pd.isna(start_ts) or pd.isna(end_ts) or start_ts >= end_ts:
        return None, "invalid_time_window"

    requested_start_ts = start_ts
    requested_end_ts = end_ts
    horizon_seconds = _horizon_seconds(horizon)
    if horizon_seconds is not None:
        clipped_start = end_ts - pd.Timedelta(seconds=horizon_seconds)
        if clipped_start > start_ts:
            start_ts = clipped_start

    window_seconds = float((end_ts - start_ts).total_seconds())
    spark_required = str(os.getenv("RUN_COMPUTE_SPARK_REQUIRED", "1")).strip().lower() in {"1", "true", "yes", "on"}
    allow_pandas_fallback = str(os.getenv("RUN_COMPUTE_ALLOW_PANDAS_FALLBACK", "0")).strip().lower() in {"1", "true", "yes", "on"}
    machine_ids = _machine_ids_for_run(ctx)
    _note_run_stage(run_id, "reading")
    # CP04: save already returned; if Timescale is down now, fail the job cleanly
    # before Spark so the operator keeps the saved setup and a clear detail.
    from .telemetry_adapter import load_vcpps_states_window_throughput, timescale_readiness
    from .vcpps_sku import build_empty_window_kpi_cards, format_kpi_window_label

    ts_ok, ts_detail = timescale_readiness()
    if not ts_ok:
        return None, f"timescale_unavailable_after_save:{ts_detail}"
    window_label = format_kpi_window_label(start_ts, end_ts, window_seconds)
    early_units, early_configured = _throughput_units_from_sku_production(vcpps, sku_values, window_seconds)
    early_kpis = document_throughput_cards(
        early_units,
        configured_daily_target=early_configured,
        window_label=window_label,
    )
    if early_kpis:
        _note_run_partial(run_id, kpis=early_kpis, zone_cards=[])
    spark_ok, spark_status, spark_output = _run_spark_materialization_if_enabled(
        run_id=run_id,
        tenant=tenant,
        vcpps=vcpps,
        stream=stream,
        sku_mode=sku_mode,
        sku_values=sku_values,
        user_id=user_id,
        user_type=user_type,
        start_ts=start_ts,
        end_ts=end_ts,
        machine_ids=machine_ids,
    )
    if not spark_ok and (spark_required or not allow_pandas_fallback):
        return None, spark_status

    spark_layers, spark_meta, spark_load_status = _load_spark_materialized_layers(
        run_id=run_id,
        tenant=tenant,
        vcpps=vcpps,
        stream=stream,
        spark_output=spark_output,
    )
    if spark_layers is None:
        if spark_required or not allow_pandas_fallback:
            return None, f"spark_materialized_layers_unavailable: {spark_load_status}"
        return None, f"pandas_fallback_disabled_or_unimplemented: {spark_load_status}"

    _note_run_stage(run_id, "scoring")
    bronze_df = spark_layers["bronze_telemetry"].copy()
    silver_long_df = spark_layers["silver_long"].copy()
    silver_wide_df = spark_layers["silver_wide"].copy()
    gold_df = spark_layers["gold_model_ready"].copy()
    bronze_row_count = int(len(bronze_df))
    silver_long_row_count = int(len(silver_long_df))
    silver_wide_row_count = int(len(silver_wide_df))
    gold_row_count = int(len(gold_df))

    scoped_raw_df = bronze_df.copy()
    if "time" not in scoped_raw_df.columns and "timestamp_utc" in scoped_raw_df.columns:
        scoped_raw_df["time"] = pd.to_datetime(scoped_raw_df["timestamp_utc"], utc=True, errors="coerce")
    if "pa" not in scoped_raw_df.columns and "process_area_id" in scoped_raw_df.columns:
        scoped_raw_df["pa"] = scoped_raw_df["process_area_id"]
    if "machine" not in scoped_raw_df.columns and "asset_id" in scoped_raw_df.columns:
        scoped_raw_df["machine"] = scoped_raw_df["asset_id"]
    if "sensor" not in scoped_raw_df.columns and "tag_id" in scoped_raw_df.columns:
        scoped_raw_df["sensor"] = scoped_raw_df["tag_id"]
    telemetry_signal_gaps = _telemetry_signal_gaps(
        vcpps,
        sku_values,
        machine_ids,
        scoped_raw_df,
    )
    logger.info(
        "Document signal gaps: vcpps=%s document=%s missing=%s machines=%s detail=%s",
        vcpps,
        telemetry_signal_gaps.get("documentSignalCount"),
        telemetry_signal_gaps.get("signalsWithZeroRows"),
        len(machine_ids),
        telemetry_signal_gaps.get("detail"),
    )
    if "value" not in scoped_raw_df.columns:
        scoped_raw_df["value"] = pd.to_numeric(scoped_raw_df.get("value_numeric"), errors="coerce")

    scoped_raw_df["value"] = pd.to_numeric(scoped_raw_df["value"], errors="coerce")
    preclean_value_rows = int(scoped_raw_df["value"].notna().sum()) if "value" in scoped_raw_df.columns else 0
    preclean_total_rows = int(len(scoped_raw_df))
    required_cols = [col for col in ["time", "pa", "machine", "sensor", "value"] if col in scoped_raw_df.columns]
    scoped_clean_df = scoped_raw_df.dropna(subset=required_cols).copy()
    if scoped_clean_df.empty:
        _note_run_partial(run_id, kpis=build_empty_window_kpi_cards(window_label=window_label), zone_cards=[])
        return None, "no_valid_rows_after_spark_materialization"
    scoped_clean_df["time"] = pd.to_datetime(scoped_clean_df["time"], utc=True, errors="coerce")
    scoped_clean_df = scoped_clean_df[scoped_clean_df["time"].notna()].copy()
    if scoped_clean_df.empty:
        _note_run_partial(run_id, kpis=build_empty_window_kpi_cards(window_label=window_label), zone_cards=[])
        return None, "no_valid_time_rows_after_spark_materialization"

    scope_validation = {}
    if isinstance(spark_meta.get("scope_validation"), dict):
        scope_validation = dict(spark_meta.get("scope_validation") or {})
    if not scope_validation:
        scope_validation = {
            "status": "spark_scope_unavailable",
            "warnings": ["Spark scope validation report was not found for this run."],
            "row_counts": {"queried": preclean_total_rows, "after_scope_filters": preclean_total_rows},
        }
    scope_validation.setdefault("status", "ok")
    scope_validation.setdefault("row_counts", {})
    scope_validation["row_counts"]["after_cleaning"] = int(len(scoped_clean_df))
    sku_scope_status = "scope_validated_via_spark_manifest"
    detected_sku_values: list[str] = []
    for sku_col in ["activeSku", "sku", "skuId"]:
        if sku_col not in scoped_raw_df.columns:
            continue
        tokens = (
            scoped_raw_df[sku_col]
            .dropna()
            .astype(str)
            .map(lambda item: item.strip())
            .loc[lambda series: series != ""]
            .drop_duplicates()
            .tolist()
        )
        for token in tokens:
            if token not in detected_sku_values:
                detected_sku_values.append(token)
    if not detected_sku_values:
        for sku_col in ["activeSku", "sku", "skuId"]:
            if sku_col not in gold_df.columns:
                continue
            tokens = (
                gold_df[sku_col]
                .dropna()
                .astype(str)
                .map(lambda item: item.strip())
                .loc[lambda series: series != ""]
                .drop_duplicates()
                .tolist()
            )
            for token in tokens:
                if token not in detected_sku_values:
                    detected_sku_values.append(token)

    label_generation_report = {}
    if isinstance(spark_meta.get("validation"), dict):
        label_generation_report = dict(spark_meta.get("validation") or {})
    label_event_rows = int(pd.to_numeric(silver_wide_df.get("real_event_count"), errors="coerce").fillna(0.0).sum()) if not silver_wide_df.empty else 0
    tag_limit_rows = int(pd.to_numeric(silver_wide_df.get("limit_violation_count"), errors="coerce").fillna(0.0).sum()) if not silver_wide_df.empty else 0

    production_metrics = _derive_production_throughput_from_frame(scoped_clean_df, window_seconds)
    if str(production_metrics.get("signal_status") or "").lower() == "ok":
        production_metrics["measurement_backend"] = "TimescaleDB machine counter"
    else:
        mongo_states_metrics = load_vcpps_states_window_throughput(
            vcpps,
            tenant_id=tenant,
            start_ts=start_ts,
            end_ts=end_ts,
            window_seconds=window_seconds,
            machine_ids=machine_ids,
        )
        if str(mongo_states_metrics.get("signal_status") or "").lower() == "ok":
            production_metrics = {
                **mongo_states_metrics,
                "measurement_backend": "MongoDB vcpps_states",
            }
    latest_obs_ts = scoped_clean_df["time"].max()
    latest_obs_iso = (
        latest_obs_ts.isoformat().replace("+00:00", "Z")
        if pd.notna(latest_obs_ts)
        else production_metrics.get("latest_timestamp_utc")
    )
    throughput_by_process_area = dict(production_metrics.get("throughput_by_process_area") or {})
    throughput_by_machine_scope = dict(production_metrics.get("throughput_by_machine_scope") or {})
    throughput_alignment_source = "spark_gold_throughput"
    if "throughput_kpi_source" in gold_df.columns and not gold_df.empty:
        mode = gold_df["throughput_kpi_source"].dropna().astype(str)
        if not mode.empty:
            throughput_alignment_source = str(mode.value_counts().idxmax())

    throughput_kpi = 0.0
    throughput_col_used = ""
    for col in ["throughput_kpi_units_per_hour", "throughput_units_per_hour", "throughput_proxy"]:
        if col not in gold_df.columns:
            continue
        series = pd.to_numeric(gold_df[col], errors="coerce")
        if not bool(series.notna().any()):
            continue
        throughput_kpi = float(series.fillna(0.0).mean())
        throughput_col_used = col
        break
    if throughput_col_used and throughput_alignment_source == "spark_gold_throughput":
        throughput_alignment_source = f"gold_column:{throughput_col_used}"

    downtime_kpi = 0.0
    downtime_col_used = ""
    for col in ["downtime_kpi_minutes", "downtime_minutes"]:
        if col not in gold_df.columns:
            continue
        series = pd.to_numeric(gold_df[col], errors="coerce")
        if not bool(series.notna().any()):
            continue
        downtime_kpi = float(series.fillna(0.0).sum())
        downtime_col_used = col
        break

    quality_kpi = 0.0
    quality_col_used = ""
    for col in ["quality_yield_kpi", "quality_yield_pct"]:
        if col not in gold_df.columns:
            continue
        series = pd.to_numeric(gold_df[col], errors="coerce")
        if not bool(series.notna().any()):
            continue
        quality_kpi = float(series.fillna(0.0).mean())
        quality_col_used = col
        break
    if not quality_col_used and "missing_data_rate" in gold_df.columns:
        missing_rate = pd.to_numeric(gold_df["missing_data_rate"], errors="coerce")
        if bool(missing_rate.notna().any()):
            quality_kpi = float((100.0 - missing_rate.fillna(0.0) * 100.0).clip(lower=0.0, upper=100.0).mean())
            quality_col_used = "derived_from_missing_data_rate"
    kpi_proxy = _kpi_proxy_from_frame(
        scoped_clean_df,
        window_seconds,
        quality_source_frame=scoped_raw_df,
        throughput_units_per_hour=throughput_kpi or production_metrics.get("throughput_units_per_hour"),
    )
    if throughput_col_used:
        kpi_proxy["throughput"] = throughput_kpi
    if downtime_col_used:
        kpi_proxy["downtime_minutes"] = downtime_kpi
    if quality_col_used:
        kpi_proxy["quality_yield"] = quality_kpi

    zone_cards = _zone_cards_from_frame(scoped_clean_df, vcpps, throughput_by_process_area) if anomaly_selected else []
    heuristic_maintenance_items = _maintenance_items_from_frame(scoped_clean_df)
    maintenance_items: list[Dict[str, Any]] = []
    # Insight: pick worst severity zone
    worst = next((z for z in sorted(zone_cards, key=lambda x: ["low","medium","high","critical"].index(x["severity"]))[::-1]), None)
    if worst is None:
        worst = {"zoneId": "unknown", "zoneName": "Unknown", "severity": "low"}

    points: list[Dict[str, float]] = []
    avg_actual = 0.0
    avg_pred = 0.0
    avg_resid = 0.0
    trend = "stable"
    bucket_seconds = _resolve_bucket_seconds(horizon, goal_ids)

    output_root = _spark_lakehouse_root()
    artifact_paths = {
        "bronze": str(output_root / "bronze" / f"tenant_id={tenant}" / f"vcpps_id={vcpps}" / f"stream_id={stream}" / "source=influxdb3" / "dataset=bronze_influx_telemetry_long"),
        "silver_long": str(output_root / "silver" / f"tenant_id={tenant}" / f"vcpps_id={vcpps}" / f"stream_id={stream}" / "source=spark" / "dataset=silver_long"),
        "silver_wide": str(output_root / "silver" / f"tenant_id={tenant}" / f"vcpps_id={vcpps}" / f"stream_id={stream}" / "source=spark" / "dataset=silver_wide"),
        "gold_model_ready": str(output_root / "gold" / f"tenant_id={tenant}" / f"vcpps_id={vcpps}" / f"stream_id={stream}" / "source=spark" / "dataset=gold_model_ready"),
        "manifest": str(spark_meta.get("manifest_path") or ""),
        "validation_report": str(spark_meta.get("validation_path") or ""),
        "watermarks": str(output_root / "_watermarks.json"),
    }

    bronze_for_summary = scoped_clean_df.copy()
    bronze_for_summary["run_id"] = run_id
    bronze_for_summary["tenant_id"] = tenant
    bronze_for_summary["vcpps_id"] = vcpps
    bronze_for_summary["stream_id"] = stream
    bronze_for_summary["source"] = "influxdb3"
    bronze_for_summary["dataset"] = "bronze_influx_telemetry_long"
    bronze_for_summary["date"] = bronze_for_summary["time"].dt.date.astype(str)
    if "activeSku" not in bronze_for_summary.columns:
        bronze_for_summary["activeSku"] = scoped_raw_df.get("activeSku", "")
    if "machineName" not in bronze_for_summary.columns:
        bronze_for_summary["machineName"] = bronze_for_summary["machine"]

    bronze_layer, silver_layer, gold_layer = summarize_layer_frames(
        bronze_for_summary,
        silver_long_df,
        silver_wide_df,
        gold_df,
        artifact_paths,
    )
    production_kpis, document_window_units, throughput_from_document, throughput_note = _ready_production_kpis(
        kpi_proxy=kpi_proxy,
        gold_df=gold_df,
        production_metrics=production_metrics,
        throughput_alignment_source=throughput_alignment_source,
        throughput_col_used=throughput_col_used,
        quality_col_used=quality_col_used,
        downtime_col_used=downtime_col_used,
        vcpps=vcpps,
        sku_values=sku_values,
        window_seconds=window_seconds,
        start_ts=start_ts,
        end_ts=end_ts,
        latest_timestamp_utc=latest_obs_iso,
    )
    quality_available = not any(
        isinstance(card, dict)
        and str(card.get("id") or "") == "quality-yield"
        and str(card.get("sourceMode") or "").strip().lower() == "unavailable"
        for card in production_kpis
    )
    model_lifecycle = _assess_model_lifecycle(
        scoped_clean_df,
        zone_cards,
        kpi_proxy,
        quality_available=quality_available,
    )
    grasp_rl_artifacts = _build_grasp_rl_artifacts(
        run_id=run_id,
        tenant=tenant,
        vcpps=vcpps,
        stream=stream,
        sku_values=sku_values,
        frame=scoped_clean_df,
        silver_long_df=silver_long_df,
        zone_cards=zone_cards,
        kpi_proxy=kpi_proxy,
        maintenance_items=heuristic_maintenance_items,
        production_kpis=production_kpis,
    )
    compatibility = build_model_compatibility_report(vcpps, lookback_hours=72)
    gold_layer.update(_build_gold_layer(scoped_clean_df, kpi_proxy, zone_cards, maintenance_items, points, model_lifecycle))
    gold_layer["model_compatibility"] = compatibility
    _note_run_partial(run_id, kpis=production_kpis, zone_cards=zone_cards)
    scored_gold_df = None
    live_model_summary: Dict[str, Any] = {
        "status": "skipped_not_selected",
        "detail": "Anomaly Detection not selected for this run.",
    }
    if anomaly_selected:
        try:
            scored_gold_df, live_model_summary = score_live_gold_frame(gold_df)
        except Exception as exc:
            scored_gold_df = None
            live_model_summary = {
                "status": "model_scoring_failed",
                "detail": str(exc),
            }

    scored_forecast_df = None
    live_forecast_summary: Dict[str, Any] = {
        "status": "skipped_not_selected",
        "detail": "Forecasting not selected for this run.",
    }
    if forecast_selected:
        history_forecast = _history_forecast_while_scoring(
            gold_df,
            start_ts=start_ts,
            end_ts=end_ts,
            horizon=horizon,
        )
        if history_forecast:
            _note_run_partial_forecast(run_id, history_forecast)
        try:
            scored_forecast_df, live_forecast_summary = score_live_forecast_frame(
                gold_df,
                horizon_seconds=horizon_seconds,
            )
        except Exception as exc:
            scored_forecast_df = None
            live_forecast_summary = {
                "status": "model_scoring_failed",
                "detail": str(exc),
            }

    live_pdm_items = []
    live_pdm_summary: Dict[str, Any] = {
        "status": "skipped_not_selected",
        "detail": "Predictive Maintenance not selected for this run.",
    }
    if predictive_selected:
        try:
            live_pdm_items, live_pdm_summary = score_live_pdm_frame(silver_long_df)
            if live_pdm_items and live_pdm_summary and live_pdm_summary.get("status") == "ok":
                maintenance_items = live_pdm_items
        except Exception as exc:
            live_pdm_items = []
            live_pdm_summary = {
                "status": "model_scoring_failed",
                "detail": str(exc),
            }

    gold_layer["live_anomaly_model"] = live_model_summary
    gold_layer["live_forecast_model"] = live_forecast_summary
    gold_layer["live_pdm_model"] = live_pdm_summary
    gold_layer["runtime_model_lifecycle"] = runtime_lifecycle
    gold_layer["grasp_rl_artifacts"] = grasp_rl_artifacts
    gold_layer["scope_validation"] = scope_validation
    gold_layer["throughput_alignment_source"] = throughput_alignment_source
    gold_layer["label_generation_report"] = label_generation_report
    gold_layer["label_event_rows"] = int(label_event_rows)
    gold_layer["tag_limit_rows"] = int(tag_limit_rows)
    gold_layer["scope_contract"] = {
        "tenant": tenant,
        "vcpps": vcpps,
        "stream": stream,
        "sku_mode": sku_mode,
        "sku_mode_resolution": sku_mode_info,
        "sku_values": sku_values,
        "horizon": horizon,
        "modeling_type": modeling_type,
        "goals": goal_ids,
        "user_id": user_id or None,
        "user_type": user_type or None,
        "requested_window_start_utc": requested_start_ts.isoformat(),
        "requested_window_end_utc": requested_end_ts.isoformat(),
        "effective_window_start_utc": start_ts.isoformat(),
        "effective_window_end_utc": end_ts.isoformat(),
        "bucket_seconds": bucket_seconds,
        "spark_required": spark_required,
        "spark_materialization_status": spark_status,
        "spark_manifest_path": spark_meta.get("manifest_path"),
        "spark_validation_report_path": spark_meta.get("validation_path"),
    }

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
        failure_detail = str((live_model_summary or {}).get("detail") or (live_model_summary or {}).get("status") or "model unavailable")
        payload_insight = {
            "zoneId": str(worst.get("zoneId")),
            "zoneName": str(worst.get("zoneName")),
            "timestampUtc": end_ts.isoformat(),
            "summary": f"Anomaly model could not score this context: {failure_detail}",
            "actual": 0.0,
            "predicted": 0.0,
            "residual": 0.0,
            "regime": "UNAVAILABLE",
            "anomalyScore": 0.0,
            "threshold": 0.0,
            "isAnomaly": False,
            "confidenceScore": 0.0,
            "evidenceUsed": [
                {"type": "telemetry_window", "id": run_id, "label": f"{start_ts.isoformat()} -> {end_ts.isoformat()}"},
            ],
            "modelUsed": "LIVE_INFLUX_IF_UNAVAILABLE",
            "policyProfile": "strict_no_heuristic_fallback",
            "dqi": 0.0,
        }

    horizon_label = _forecast_horizon_label(horizon)
    if not forecast_selected:
        points = []
        avg_actual = 0.0
        avg_pred = 0.0
        avg_resid = 0.0
        trend = "uncertain"
        forecast_summary = "Forecasting was not selected in Configuration."
    elif scored_forecast_df is not None and live_forecast_summary and live_forecast_summary.get("status") == "ok":
        ts_col = "bucket_start_utc" if "bucket_start_utc" in scored_forecast_df.columns else "bucket_ts"
        history_df = history_frame_for_window(scored_forecast_df, ts_col, start_ts, end_ts)
        points = []
        for _, row in history_df.iterrows():
            bucket_ts = pd.to_datetime(row.get(ts_col), utc=True, errors="coerce")
            points.append(
                {
                    "timestampUtc": bucket_ts.isoformat() if not pd.isna(bucket_ts) else str(row.get(ts_col)),
                    "phase": "history_actual",
                    "actual": float(row.get("throughput_model_target") or 0.0),
                    "predicted": None,
                    "residual": None,
                }
            )

        future_points = live_forecast_summary.get("futureForecast") if isinstance(live_forecast_summary, dict) else None
        future_series: list[Dict[str, Any]] = []
        last_history_ts = pd.to_datetime(history_df[ts_col].iloc[-1], utc=True, errors="coerce") if not history_df.empty else pd.NaT
        if isinstance(future_points, list):
            for point in future_points:
                if not isinstance(point, dict):
                    continue
                point_ts = pd.to_datetime(point.get("timestampUtc"), utc=True, errors="coerce")
                if pd.isna(point_ts) or (not pd.isna(last_history_ts) and point_ts <= last_history_ts):
                    continue
                future_series.append(
                    {
                        "timestampUtc": point_ts.isoformat(),
                        "phase": "forecast_future",
                        "actual": None,
                        "predicted": float(point.get("predicted") or 0.0),
                        "residual": None,
                        "predictedLower": float(point.get("predictedLower") or 0.0),
                        "predictedUpper": float(point.get("predictedUpper") or 0.0),
                        "confidenceBand": float(point.get("confidenceBand") or 0.0),
                    }
                )
        points.extend(future_series)

        avg_actual = float(history_df["throughput_model_target"].mean()) if "throughput_model_target" in history_df.columns and not history_df.empty else 0.0
        avg_pred = float(np.mean([float(item.get("predicted") or 0.0) for item in future_series])) if future_series else 0.0
        avg_resid = float(history_df["residual"].mean()) if "residual" in history_df.columns and not history_df.empty else 0.0
        trend = str(live_forecast_summary.get("forecastDirection") or _trend_from_points(future_series if future_series else points))
        if trend not in {"increasing", "stable", "decreasing", "uncertain"}:
            trend = _trend_from_points(future_series if future_series else points)
        forecast_summary = _operator_forecast_summary(trend, horizon_label)
    else:
        status_token = str((live_forecast_summary or {}).get("status") or "").strip().lower()
        failure_detail = str((live_forecast_summary or {}).get("detail") or status_token or "model unavailable")
        if status_token == "insufficient_data":
            forecast_summary = "Not enough recent plant data to forecast. Choose a larger time window or run the model again."
        else:
            forecast_summary = "Forecast could not be loaded. Check the selected plant/time window and try again."
        trend = "uncertain"

    gold_layer["maintenance"] = maintenance_items
    gold_layer["forecast_tail"] = points[-20:] if len(points) > 20 else points

    confidence_score = float((live_forecast_summary or {}).get("reliabilityScore") or 0.0) if forecast_selected else 0.0
    forecast_starts_utc = next(
        (str(item.get("timestampUtc")) for item in points if str(item.get("phase") or "").startswith("forecast") and item.get("timestampUtc")),
        None,
    )

    forecast_provenance_mode = (
        str(
            (live_forecast_summary or {}).get("provenanceMode")
            or (live_forecast_summary or {}).get("provenance_mode")
            or "unavailable"
        )
        if forecast_selected
        else "not_selected"
    )
    forecast_provenance_label = (
        str((live_forecast_summary or {}).get("provenanceLabel") or "Unavailable")
        if forecast_selected
        else "Not selected"
    )
    anomaly_provenance_mode = (
        str((live_model_summary or {}).get("provenance_mode") or "unavailable")
        if anomaly_selected
        else "not_selected"
    )
    pdm_provenance_mode = (
        str((live_pdm_summary or {}).get("provenance_mode") or "unavailable")
        if predictive_selected
        else "not_selected"
    )
    grasp_rl_provenance_mode = str(grasp_rl_artifacts.get("provenance_mode") or "rule_based_heuristic")

    payload = {
        "kpis": production_kpis,
        "zoneStatus": zone_cards,
        "insight": payload_insight,
        "forecast": {
            "points": points,
            "summary": forecast_summary,
            "metricLabel": "Throughput forecast",
            "unit": "units/hr",
            "avgActual": round(avg_actual, 2),
            "avgPredicted": round(avg_pred, 2),
            "avgResidual": round(avg_resid, 3),
            "trend": trend,
            "horizon": horizon,
            "horizonLabel": horizon_label,
            "forecastStartsUtc": forecast_starts_utc,
            "confidenceScore": round(confidence_score, 3),
            "stepSeconds": int((live_forecast_summary or {}).get("forecastStepSeconds") or 0),
            "historyPoints": int(len([item for item in points if str(item.get("phase") or "").startswith("history")])),
            "futurePoints": int(len([item for item in points if str(item.get("phase") or "").startswith("forecast")])),
            "provenanceMode": forecast_provenance_mode,
            "provenanceLabel": forecast_provenance_label,
        },
        "maintenance": maintenance_items,
    }
    kpi_payload_before_save = {
        str(item.get("id") or ""): float(item.get("value") or 0.0)
        for item in payload.get("kpis", [])
        if str(item.get("id") or "").strip()
    }
    pipeline_debug = {
        "run_status": "computed",
        "bronze_row_count": bronze_row_count,
        "silver_long_row_count": silver_long_row_count,
        "silver_wide_row_count": silver_wide_row_count,
        "gold_row_count": gold_row_count,
        "detected_sku_values": detected_sku_values,
        "selected_sku_mode": sku_mode,
        "selected_sku_values": sku_values,
        "throughput_column_used": throughput_col_used or None,
        "quality_column_used": quality_col_used or None,
        "downtime_column_used": downtime_col_used or None,
        "sku_production_window_units": document_window_units,
        "kpi_payload_before_save": kpi_payload_before_save,
        "model_output_count": {
            "zone_status_items": int(len(zone_cards)),
            "forecast_points": int(len(points)),
            "maintenance_items": int(len(maintenance_items)),
        },
    }

    payload = apply_descriptive_model_gating_to_payload(payload, effective_selected_models)
    from .telemetry_adapter import is_timescale_configured, telemetry_backend

    payload["meta"] = {
        "effective_selected_descriptive_models": effective_selected_models,
        "model_execution_status": model_execution_status,
        "scope_validation": scope_validation,
        "scope_validation_status": scope_validation.get("status"),
        "scoped_row_count_preclean": preclean_total_rows,
        "scoped_value_non_null_rows": preclean_value_rows,
        "throughput_alignment_source": throughput_alignment_source,
        "throughput_by_process_area": throughput_by_process_area,
        "throughput_by_machine_scope": throughput_by_machine_scope,
        "production_throughput_signal": production_metrics.get("signal_name"),
        "production_throughput_status": production_metrics.get("signal_status"),
        "production_throughput_note": "From vCPPS skuProduction" if throughput_from_document else throughput_note,
        "sku_production_window_units": document_window_units,
        "telemetry_signal_gaps": telemetry_signal_gaps,
        "telemetry_machine_scope_count": len(machine_ids),
        "telemetry_contract": {
            "backend": "timescale" if is_timescale_configured() else telemetry_backend(),
            "signalTypes": "sensor_and_actuator",
            "influxEventTables": "skipped" if is_timescale_configured() else "legacy_backend",
            "documentSignalCount": telemetry_signal_gaps.get("documentSignalCount"),
        },
        "sku_production_throughput_applied": throughput_from_document,
        "production_units_total": float(production_metrics.get("produced_units_total") or 0.0),
        "production_counter_resets": int(production_metrics.get("counter_resets") or 0),
        "forecast_scope_level": "run_level",
        "forecast_model_summary": live_forecast_summary,
        "forecast_status": (live_forecast_summary or {}).get("status"),
        "forecast_signal_mode": (live_forecast_summary or {}).get("signalMode"),
        "forecast_provenance_mode": forecast_provenance_mode,
        "anomaly_provenance_mode": anomaly_provenance_mode,
        "pdm_provenance_mode": pdm_provenance_mode,
        "grasp_rl_provenance_mode": grasp_rl_provenance_mode,
        "runtime_model_lifecycle": runtime_lifecycle,
        "grasp_rl_artifacts": grasp_rl_artifacts,
        "label_generation_report": label_generation_report,
        "label_event_rows": int(label_event_rows),
        "tag_limit_rows": int(tag_limit_rows),
        "scope_contract": gold_layer["scope_contract"],
        "spark_manifest_path": spark_meta.get("manifest_path"),
        "spark_validation_report_path": spark_meta.get("validation_path"),
        "detected_sku_values": detected_sku_values,
        "throughput_column_used": throughput_col_used or None,
        "quality_column_used": quality_col_used or None,
        "downtime_column_used": downtime_col_used or None,
        "pipeline_debug": pipeline_debug,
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
            "source": "spark_lakehouse",
            "sku_mode": sku_mode,
            "sku_mode_resolution": sku_mode_info,
            "sku_values": sku_values,
            "sku_scope_status": sku_scope_status,
            "scope_validation": scope_validation,
            "scope_validation_status": scope_validation.get("status"),
            "scoped_row_count_preclean": preclean_total_rows,
            "scoped_value_non_null_rows": preclean_value_rows,
            "throughput_alignment_source": throughput_alignment_source,
            "label_generation_report": label_generation_report,
            "label_event_rows": int(label_event_rows),
            "tag_limit_rows": int(tag_limit_rows),
            "selected_descriptive_models": effective_selected_models,
            "model_execution_status": model_execution_status,
            "runtime_model_lifecycle": runtime_lifecycle,
            "artifact_paths": artifact_paths,
            "scope_contract": gold_layer["scope_contract"],
            "spark_manifest_path": spark_meta.get("manifest_path"),
            "spark_validation_report_path": spark_meta.get("validation_path"),
            "forecast_model_summary": live_forecast_summary,
            "forecast_status": (live_forecast_summary or {}).get("status"),
            "forecast_signal_mode": (live_forecast_summary or {}).get("signalMode"),
            "detected_sku_values": detected_sku_values,
            "throughput_column_used": throughput_col_used or None,
            "quality_column_used": quality_col_used or None,
            "downtime_column_used": downtime_col_used or None,
            "pipeline_debug": pipeline_debug,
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
            "source": "spark_lakehouse",
            "sku_mode": sku_mode,
            "sku_mode_resolution": sku_mode_info,
            "sku_values": sku_values,
            "sku_scope_status": sku_scope_status,
            "scope_validation": scope_validation,
            "scope_validation_status": scope_validation.get("status"),
            "scoped_row_count_preclean": preclean_total_rows,
            "scoped_value_non_null_rows": preclean_value_rows,
            "throughput_alignment_source": throughput_alignment_source,
            "label_generation_report": label_generation_report,
            "label_event_rows": int(label_event_rows),
            "tag_limit_rows": int(tag_limit_rows),
            "selected_descriptive_models": effective_selected_models,
            "model_execution_status": model_execution_status,
            "pipeline_status": "persisted" if pipeline_ok else f"unavailable: {pipeline_msg}",
            "model_lifecycle": model_lifecycle,
            "model_compatibility_status": compatibility.get("overallStatus"),
            "runtime_model_lifecycle": runtime_lifecycle,
            "grasp_rl_artifacts": grasp_rl_artifacts,
            "artifact_paths": artifact_paths,
            "scope_contract": gold_layer["scope_contract"],
            "spark_manifest_path": spark_meta.get("manifest_path"),
            "spark_validation_report_path": spark_meta.get("validation_path"),
            "forecast_model_summary": live_forecast_summary,
            "forecast_status": (live_forecast_summary or {}).get("status"),
            "forecast_signal_mode": (live_forecast_summary or {}).get("signalMode"),
            "detected_sku_values": detected_sku_values,
            "throughput_column_used": throughput_col_used or None,
            "quality_column_used": quality_col_used or None,
            "downtime_column_used": downtime_col_used or None,
            "pipeline_debug": pipeline_debug,
        },
    )
    if not ok:
        logger.warning("Failed to persist run dashboard outputs: %s", msg)
        return payload, "computed_unpersisted"
    return payload, "computed_persisted"
