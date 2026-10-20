from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd
from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.app.model_compatibility import _get_influx_client, _safe_sql_literal  # noqa: E402
from backend.app.telemetry_adapter import (  # noqa: E402
    is_timescale_configured,
    query_sensor_telemetry_batched,
    telemetry_backend,
)
from backend.app.telemetry_source import influx_event_tables_allowed  # noqa: E402

INFLUX_DATASET_TABLES: Dict[str, str] = {
    "bronze_influx_telemetry_long": "INFLUX_TELEMETRY_TABLE",
    "bronze_influx_states": "INFLUX_STATES_TABLE",
    "bronze_influx_faults_events": "INFLUX_FAULTS_EVENTS_TABLE",
    "bronze_influx_plc_exec_trace": "INFLUX_PLC_EXEC_TRACE_TABLE",
    "bronze_influx_bp_ambp_observations": "INFLUX_BP_AMBP_OBS_TABLE",
}

INFLUX_DATASET_DEFAULTS: Dict[str, str] = {
    "bronze_influx_telemetry_long": "iox.sensor",
    "bronze_influx_states": "iox.states",
    "bronze_influx_faults_events": "iox.faults_events",
    "bronze_influx_plc_exec_trace": "iox.plc_exec_trace",
    "bronze_influx_bp_ambp_observations": "iox.bp_ambp_observations",
}

MONGO_DATASET_COLLECTIONS: Dict[str, str] = {
    "bronze_mongo_asset_registry": "MONGO_ASSET_REGISTRY_COLLECTION",
    "bronze_mongo_tag_dictionary": "MONGO_TAG_DICTIONARY_COLLECTION",
    "bronze_mongo_process_topology": "MONGO_PROCESS_TOPOLOGY_COLLECTION",
    "bronze_mongo_sku_registry": "MONGO_SKU_REGISTRY_COLLECTION",
    "bronze_mongo_wip_runs": "MONGO_WIP_RUNS_COLLECTION",
    "bronze_mongo_events_log": "MONGO_EVENTS_LOG_COLLECTION",
    "bronze_mongo_modeling_contracts": "MONGO_MODELING_CONTRACTS_COLLECTION",
    "bronze_mongo_nocode_plc_logic_defs": "MONGO_NOCODE_PLC_LOGIC_DEFS_COLLECTION",
    "bronze_mongo_nocode_plc_logic_versions": "MONGO_NOCODE_PLC_LOGIC_VERSIONS_COLLECTION",
    "bronze_mongo_bp_definitions": "MONGO_BP_DEFINITIONS_COLLECTION",
    "bronze_mongo_ambp_definitions": "MONGO_AMBP_DEFINITIONS_COLLECTION",
    "bronze_mongo_bp_ambp_policy_cards": "MONGO_BP_AMBP_POLICY_CARDS_COLLECTION",
    "bronze_mongo_plc_bp_ambp_execution_meta": "MONGO_PLC_BP_AMBP_EXEC_META_COLLECTION",
}

MONGO_DATASET_DEFAULTS: Dict[str, str] = {
    "bronze_mongo_asset_registry": "asset_registry",
    "bronze_mongo_tag_dictionary": "tag_dictionary",
    "bronze_mongo_process_topology": "process_topology",
    "bronze_mongo_sku_registry": "sku_registry",
    "bronze_mongo_wip_runs": "wip_runs",
    "bronze_mongo_events_log": "events_log",
    "bronze_mongo_modeling_contracts": "modeling_contracts",
    "bronze_mongo_nocode_plc_logic_defs": "nocode_plc_logic_defs",
    "bronze_mongo_nocode_plc_logic_versions": "nocode_plc_logic_versions",
    "bronze_mongo_bp_definitions": "bp_definitions",
    "bronze_mongo_ambp_definitions": "ambp_definitions",
    "bronze_mongo_bp_ambp_policy_cards": "bp_ambp_policy_cards",
    "bronze_mongo_plc_bp_ambp_execution_meta": "plc_bp_ambp_execution_meta",
}

REQUIRED_BRONZE_COLUMNS = ["tenant_id", "vcpps_id", "stream_id", "source", "dataset", "date"]
REQUIRED_SILVER_LONG_COLUMNS = [
    "tenant_id",
    "vcpps_id",
    "stream_id",
    "run_id",
    "bucket_ts",
    "series_key",
    "row_count",
    "value_mean",
    "delta_abs_mean",
    "flatline_ratio",
]
REQUIRED_SILVER_WIDE_COLUMNS = [
    "tenant_id",
    "vcpps_id",
    "stream_id",
    "run_id",
    "bucket_ts",
    "throughput_proxy",
    "throughput_units_per_hour",
    "instability_proxy",
    "missing_data_rate",
    "quality_yield_pct",
    "downtime_minutes",
]
REQUIRED_GOLD_COLUMNS = [
    "tenant_id",
    "vcpps_id",
    "stream_id",
    "run_id",
    "bucket_ts",
    "dqi",
    "regime",
    "throughput_units_per_hour",
    "quality_yield_pct",
    "downtime_minutes",
]

_SCOPE_COLS: Dict[str, List[str]] = {
    "vcpps": ["vcppsId", "vcpps_id", "vcpps"],
    "tenant": ["tenantId", "tenant_id", "tenant", "companyId", "company_id"],
    "stream": ["streamId", "stream_id", "stream"],
    "sku": ["activeSku", "active_sku", "sku", "skuId", "targetSku"],
    "user": ["userId", "user_id", "ownerUserId", "createdBy", "username"],
    "user_type": ["userType", "user_type", "role", "userRole"],
}

_TIME_COLS = ["timestamp_utc", "time", "event_time", "updatedAt", "createdAt"]

_PRODUCTION_SIGNAL_HINTS: tuple[tuple[str, int], ...] = (
    ("produced_units", 8),
    ("producedunits", 8),
    ("good_units", 8),
    ("goodunits", 8),
    ("completed_units", 7),
    ("completedunits", 7),
    ("part_counter", 7),
    ("partcount", 6),
    ("unit_count", 6),
    ("output_count", 6),
    ("cycle_count", 4),
)

_GOOD_SIGNAL_HINTS = ("good_units", "good_count", "pass_count", "ok_count", "accepted_units")
_BAD_SIGNAL_HINTS = ("reject", "scrap", "bad_units", "defect", "fail_count")


def _safe_slug(value: str) -> str:
    return "".join(ch if ch.isalnum() or ch in {"-", "_"} else "-" for ch in (value or "")).strip("-_") or "unknown"


def _run_id(vcpps_id: str) -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    suffix = datetime.now(timezone.utc).strftime("%f")[-4:]
    clean = "".join(ch if ch.isalnum() or ch in {"-", "_"} else "-" for ch in vcpps_id)[:24]
    return f"spark-{clean}-{stamp}-{suffix}"


def _bool_env(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return str(raw).strip().lower() in {"1", "true", "yes", "on"}


def _use_pandas_local_engine() -> bool:
    if not _bool_env("SPARK_WINDOWS_PANDAS_ENGINE", True):
        return False
    return os.name == "nt"


def _first_col(df: pd.DataFrame, candidates: List[str]) -> Optional[str]:
    for c in candidates:
        if c in df.columns:
            return c
    return None


def _parse_timestamp(series: pd.Series) -> pd.Series:
    return pd.to_datetime(series, utc=True, errors="coerce")


def _normalize_token(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())


def _normalize_sku_token(value: Any) -> str:
    base = _normalize_token(value)
    if not base:
        return ""
    match = re.match(r"^([a-z]*)(\d+)([a-z]*)$", base)
    if not match:
        return base
    prefix, digits, suffix = match.groups()
    trimmed = digits.lstrip("0") or "0"
    return f"{prefix}{trimmed}{suffix}"


def _expand_vcpps_tokens(value: str) -> List[str]:
    base = _normalize_token(value)
    if not base:
        return []
    out = {base}
    uuid_match = re.search(r"[0-9a-f]{8}[0-9a-f]{4}[0-9a-f]{4}[0-9a-f]{4}[0-9a-f]{12}", base)
    if uuid_match:
        out.add(uuid_match.group(0))
    return sorted(out)


def _parse_list_arg(raw: str) -> List[str]:
    if not str(raw or "").strip():
        return []
    return [item.strip() for item in str(raw).split(",") if item.strip()]


def _parse_optional_time(raw: Optional[str]) -> Optional[datetime]:
    if raw is None:
        return None
    ts = pd.to_datetime(raw, utc=True, errors="coerce")
    if pd.isna(ts):
        raise ValueError(f"Invalid timestamp: {raw}")
    return ts.to_pydatetime()


def _load_watermarks(path: Path) -> Dict[str, str]:
    if not path.exists():
        return {}
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    return payload if isinstance(payload, dict) else {}


def _save_watermarks(path: Path, payload: Dict[str, str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def _watermark_key(tenant_id: str, stream_id: str, dataset_name: str) -> str:
    return f"{tenant_id}::{stream_id}::{dataset_name}"


def _require_spark(app_name: str):
    os.environ.setdefault("PYSPARK_DRIVER_PYTHON", sys.executable)
    os.environ.setdefault("PYSPARK_PYTHON", sys.executable)
    try:
        from pyspark.sql import SparkSession  # type: ignore
    except Exception as exc:  # pragma: no cover
        raise RuntimeError(f"PySpark is required for Spark materialization: {exc}") from exc

    spark = (
        SparkSession.builder.appName(app_name)
        .config("spark.sql.session.timeZone", "UTC")
        .config("spark.sql.adaptive.enabled", os.getenv("SPARK_SQL_ADAPTIVE_ENABLED", "true"))
        .config("spark.sql.adaptive.coalescePartitions.enabled", os.getenv("SPARK_SQL_ADAPTIVE_COALESCE", "true"))
        .config("spark.sql.adaptive.skewJoin.enabled", os.getenv("SPARK_SQL_ADAPTIVE_SKEW", "true"))
        .config("spark.sql.shuffle.partitions", os.getenv("SPARK_SQL_SHUFFLE_PARTITIONS", "200"))
        .config("spark.sql.parquet.filterPushdown", "true")
        .config("spark.sql.parquet.enableVectorizedReader", "true")
        .config("spark.serializer", "org.apache.spark.serializer.KryoSerializer")
        .config("spark.executor.resource.gpu.amount", "0")
        .config("spark.task.resource.gpu.amount", "0")
        .getOrCreate()
    )
    return spark


def _allow_windows_pandas_fallback() -> bool:
    return os.name == "nt" and _bool_env("SPARK_WINDOWS_PANDAS_ENGINE", True)


def _apply_scope_validation(
    raw_df: pd.DataFrame,
    *,
    dataset_name: str,
    start_ts: datetime,
    end_ts: datetime,
    tenant_id: str,
    vcpps_id: str,
    stream_id: str,
    sku_mode: str,
    sku_values: List[str],
    user_id: str,
    user_type: str,
    strict_scope: bool,
    require_vcpps_col: bool,
) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    report: Dict[str, Any] = {
        "dataset": dataset_name,
        "status": "ok",
        "row_counts": {"queried": int(len(raw_df)), "after_time": 0, "after_scope": 0},
        "field_validation": {},
        "warnings": [],
    }

    if raw_df.empty:
        report["status"] = "empty_query_result"
        return raw_df, report

    frame = raw_df.copy()
    time_col = _first_col(frame, _TIME_COLS)
    if time_col is None:
        report["status"] = "missing_time_column"
        report["warnings"].append("No timestamp column available for time-range scope validation.")
        return pd.DataFrame(), report

    frame["_scope_time"] = _parse_timestamp(frame[time_col])
    frame = frame[frame["_scope_time"].notna()].copy()
    frame = frame[(frame["_scope_time"] >= pd.Timestamp(start_ts)) & (frame["_scope_time"] <= pd.Timestamp(end_ts))].copy()
    report["row_counts"]["after_time"] = int(len(frame))
    if frame.empty:
        report["status"] = "empty_after_time_filter"
        return frame, report

    specs: List[Tuple[str, List[str], List[str], bool]] = [
        ("vcpps", _SCOPE_COLS["vcpps"], _expand_vcpps_tokens(vcpps_id), require_vcpps_col),
        ("tenant", _SCOPE_COLS["tenant"], [_normalize_token(tenant_id)] if _normalize_token(tenant_id) else [], False),
        ("stream", _SCOPE_COLS["stream"], [_normalize_token(stream_id)] if _normalize_token(stream_id) else [], False),
        ("sku", _SCOPE_COLS["sku"], [_normalize_sku_token(item) for item in sku_values if _normalize_sku_token(item)], False),
        ("user", _SCOPE_COLS["user"], [_normalize_token(user_id)] if _normalize_token(user_id) else [], False),
        ("user_type", _SCOPE_COLS["user_type"], [_normalize_token(user_type)] if _normalize_token(user_type) else [], False),
    ]

    for field_name, candidates, tokens, hard_required in specs:
        if not tokens:
            report["field_validation"][field_name] = {"status": "not_requested", "expected": []}
            continue

        present = [col for col in candidates if col in frame.columns]
        if not present:
            status = "missing_required_scope_column" if hard_required else "scope_column_unavailable"
            report["field_validation"][field_name] = {
                "status": status,
                "expected": tokens,
                "columns": candidates,
            }
            if hard_required and strict_scope:
                report["status"] = "missing_required_scope_column"
                return pd.DataFrame(), report
            report["warnings"].append(f"Scope columns not present for {field_name}; cannot enforce this filter.")
            continue

        before = frame
        mask = pd.Series(False, index=frame.index)
        matched_cols: List[str] = []
        for col in present:
            if field_name == "sku":
                normalized = frame[col].map(_normalize_sku_token)
            else:
                normalized = frame[col].map(_normalize_token)
            if field_name == "sku" and str(sku_mode or "single").strip().lower() == "family":
                col_mask = normalized.map(lambda item: any(item.startswith(token) for token in tokens))
            elif field_name == "vcpps":
                col_mask = normalized.map(
                    lambda item: any(
                        item == token or (len(token) >= 6 and token in item) or (len(item) >= 6 and item in token)
                        for token in tokens
                    )
                )
            else:
                col_mask = normalized.isin(tokens)
            if bool(col_mask.any()):
                matched_cols.append(col)
            mask = mask | col_mask

        frame = frame[mask].copy()
        report["field_validation"][field_name] = {
            "status": "ok" if not frame.empty else "empty_after_scope_filter",
            "expected": tokens,
            "present_columns": present,
            "matched_columns": matched_cols,
            "rows_matching": int(len(frame)),
            "mode": "prefix" if field_name == "sku" and str(sku_mode or "single").strip().lower() == "family" else "exact",
        }
        if frame.empty:
            report["status"] = "empty_after_scope_filter"
            no_match_required = field_name not in {"user", "user_type"}
            if (strict_scope and no_match_required) or hard_required:
                return frame, report
            frame = before
            report["status"] = "ok"
            report["field_validation"][field_name]["status"] = "no_match_scope_skipped"
            report["field_validation"][field_name]["rows_matching"] = int(len(frame))
            if strict_scope and not no_match_required:
                report["warnings"].append(f"No matches for {field_name}; continuing because this scope key is advisory.")
            else:
                report["warnings"].append(f"No matches for {field_name}; continuing because strict scope is disabled.")

    report["row_counts"]["after_scope"] = int(len(frame))
    return frame.drop(columns=["_scope_time"], errors="ignore"), report


def _query_influx_table(
    client,
    *,
    table_name: str,
    vcpps_id: str,
    start_ts: datetime,
    end_ts: datetime,
) -> Tuple[pd.DataFrame, Optional[str]]:
    safe_vcpps = _safe_sql_literal(vcpps_id)
    query = f"""
    SELECT *
    FROM {table_name}
    WHERE "vcppsId" = '{safe_vcpps}'
      AND time >= '{start_ts.isoformat()}'
      AND time <= '{end_ts.isoformat()}'
    ORDER BY time ASC
    """.strip()
    try:
        table = client.query(query=query, language="sql")
        return (table.to_pandas() if table is not None else pd.DataFrame()), None
    except Exception as exc:
        return pd.DataFrame(), str(exc)


def _build_mongo_scope_query(
    *,
    vcpps_id: str,
    tenant_id: str,
    stream_id: str,
    sku_values: List[str],
    user_id: str,
    user_type: str,
) -> Dict[str, Any]:
    clauses: List[Dict[str, Any]] = [
        {
            "$or": [
                {"vcppsId": vcpps_id},
                {"vcpps_id": vcpps_id},
                {"payload.vcppsId": vcpps_id},
                {"payload.vcpps_id": vcpps_id},
            ]
        }
    ]

    if str(tenant_id or "").strip():
        clauses.append(
            {
                "$or": [
                    {"tenantId": tenant_id},
                    {"tenant_id": tenant_id},
                    {"companyId": tenant_id},
                    {"company_id": tenant_id},
                    {"payload.tenantId": tenant_id},
                    {"payload.tenant_id": tenant_id},
                ]
            }
        )
    if str(stream_id or "").strip():
        clauses.append(
            {
                "$or": [
                    {"streamId": stream_id},
                    {"stream_id": stream_id},
                    {"payload.streamId": stream_id},
                    {"payload.stream_id": stream_id},
                ]
            }
        )
    if sku_values:
        clauses.append(
            {
                "$or": [{"activeSku": {"$in": sku_values}}, {"sku": {"$in": sku_values}}, {"skuId": {"$in": sku_values}}]
            }
        )
    if str(user_id or "").strip():
        clauses.append(
            {
                "$or": [
                    {"userId": user_id},
                    {"user_id": user_id},
                    {"ownerUserId": user_id},
                    {"createdBy": user_id},
                    {"payload.userId": user_id},
                ]
            }
        )
    if str(user_type or "").strip():
        clauses.append(
            {
                "$or": [
                    {"userType": user_type},
                    {"user_type": user_type},
                    {"role": user_type},
                    {"payload.userType": user_type},
                ]
            }
        )

    return {"$and": clauses} if len(clauses) > 1 else clauses[0]


def _flatten_doc_rows(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    if not isinstance(doc, dict):
        return rows
    rows.append(doc)
    for key in ["items", "rows", "events", "history", "tags", "signals", "sensors"]:
        value = doc.get(key)
        if isinstance(value, list):
            for item in value:
                if isinstance(item, dict):
                    merged = dict(doc)
                    merged.update(item)
                    rows.append(merged)
    payload = doc.get("payload")
    if isinstance(payload, dict):
        rows.extend(_flatten_doc_rows(payload))
    return rows


def _load_mongo_raw_rows(
    *,
    collection_name: str,
    vcpps_id: str,
    tenant_id: str,
    stream_id: str,
    sku_values: List[str],
    user_id: str,
    user_type: str,
    start_ts: datetime,
    end_ts: datetime,
) -> Tuple[pd.DataFrame, Optional[str]]:
    mongo_uri = os.getenv("MONGODB_URI") or os.getenv("MONGO_URI")
    if not mongo_uri:
        return pd.DataFrame(), "missing_mongo_uri"

    mongo_db = os.getenv("MONGODB_DB") or os.getenv("MONGO_DB") or "taaib"
    try:
        import pymongo  # type: ignore
    except Exception as exc:
        return pd.DataFrame(), f"pymongo_import_failed:{exc}"

    client = pymongo.MongoClient(mongo_uri, serverSelectionTimeoutMS=2500)
    try:
        db = client[mongo_db]
        if collection_name not in db.list_collection_names():
            return pd.DataFrame(), "missing_collection"
        query = _build_mongo_scope_query(
            vcpps_id=vcpps_id,
            tenant_id=tenant_id,
            stream_id=stream_id,
            sku_values=sku_values,
            user_id=user_id,
            user_type=user_type,
        )
        docs = list(db[collection_name].find(query, {"_id": 0}).limit(300000))
    except Exception as exc:
        return pd.DataFrame(), f"mongo_query_failed:{exc}"
    finally:
        client.close()

    if not docs:
        return pd.DataFrame(), None

    rows: List[Dict[str, Any]] = []
    for doc in docs:
        rows.extend(_flatten_doc_rows(doc))
    frame = pd.DataFrame(rows)
    if frame.empty:
        return pd.DataFrame(), None

    ts_col = _first_col(frame, _TIME_COLS)
    if ts_col is not None:
        timestamps = _parse_timestamp(frame[ts_col])
        mask = timestamps.notna() & (timestamps >= pd.Timestamp(start_ts)) & (timestamps <= pd.Timestamp(end_ts))
        frame = frame[mask].copy()
    return frame, None


def _normalize_influx_dataset(
    raw_df: pd.DataFrame,
    *,
    dataset_name: str,
    tenant_id: str,
    vcpps_id: str,
    stream_id: str,
    run_id: str,
    ingest_time_utc: str,
    schema_version: str,
) -> pd.DataFrame:
    if raw_df.empty:
        return pd.DataFrame()

    df = raw_df.copy()
    ts_col = _first_col(df, _TIME_COLS)
    if ts_col is None:
        return pd.DataFrame()

    df["timestamp_utc"] = _parse_timestamp(df[ts_col])
    df = df[df["timestamp_utc"].notna()].copy()
    if df.empty:
        return pd.DataFrame()

    pa_col = _first_col(df, ["process_area_id", "pa", "processAreaId", "zoneId"])
    asset_col = _first_col(df, ["asset_id", "assetId", "machine", "machine_id"])
    machine_name_col = _first_col(df, ["machineName", "asset_name", "machine_name"])
    tag_col = _first_col(df, ["tag_id", "tagId", "sensor", "sensor_id", "actuator_id", "measurement_name"])
    value_num_col = _first_col(df, ["value_numeric", "value", "signal_value", "event_value", "score_value"])
    value_str_col = _first_col(df, ["value_string", "status", "event_code", "class_label"])
    quality_col = _first_col(df, ["quality_code", "quality", "severity", "priority"])
    measurement_col = _first_col(df, ["measurement_name", "measurement", "sensor", "sensor_id"])
    field_col = _first_col(df, ["field_name", "field", "event_type", "observation_type"])

    out = pd.DataFrame(index=df.index.copy())
    out["tenant_id"] = tenant_id
    out["vcpps_id"] = vcpps_id
    out["stream_id"] = stream_id
    out["process_area_id"] = df[pa_col].fillna("").astype(str) if pa_col else ""
    out["asset_id"] = df[asset_col].fillna("").astype(str) if asset_col else ""
    out["tag_id"] = df[tag_col].fillna("").astype(str) if tag_col else ""
    out["timestamp_utc"] = df["timestamp_utc"]
    out["value_numeric"] = pd.to_numeric(df[value_num_col], errors="coerce") if value_num_col else pd.NA
    out["value_string"] = df[value_str_col].fillna("").astype(str) if value_str_col else ""
    out["quality_code"] = df[quality_col].fillna("").astype(str) if quality_col else ""
    out["measurement_name"] = df[measurement_col].fillna(dataset_name).astype(str) if measurement_col else dataset_name
    out["field_name"] = df[field_col].fillna("").astype(str) if field_col else ""

    out["event_type"] = df[_first_col(df, ["event_type", "observation_type", "status", "type"])].fillna("").astype(str) if _first_col(df, ["event_type", "observation_type", "status", "type"]) else ""
    out["event_code"] = df[_first_col(df, ["event_code", "code"])].fillna("").astype(str) if _first_col(df, ["event_code", "code"]) else ""
    out["correlation_id"] = df[_first_col(df, ["correlation_id", "correlationId"])].fillna("").astype(str) if _first_col(df, ["correlation_id", "correlationId"]) else ""
    out["bp_id"] = df[_first_col(df, ["bp_id", "bpId"])].fillna("").astype(str) if _first_col(df, ["bp_id", "bpId"]) else ""
    out["ambp_id"] = df[_first_col(df, ["ambp_id", "ambpId"])].fillna("").astype(str) if _first_col(df, ["ambp_id", "ambpId"]) else ""
    out["class_label"] = df[_first_col(df, ["class_label", "behavior_class"])].fillna("").astype(str) if _first_col(df, ["class_label", "behavior_class"]) else ""
    out["threshold_ref"] = df[_first_col(df, ["threshold_ref", "thresholdRef"])].fillna("").astype(str) if _first_col(df, ["threshold_ref", "thresholdRef"]) else ""

    active_sku_col = _first_col(df, ["activeSku", "active_sku", "sku", "skuId"])
    user_col = _first_col(df, ["userId", "user_id", "ownerUserId", "createdBy", "username"])
    user_type_col = _first_col(df, ["userType", "user_type", "role", "userRole"])
    tenant_raw_col = _first_col(df, _SCOPE_COLS["tenant"])
    stream_raw_col = _first_col(df, _SCOPE_COLS["stream"])

    out["activeSku"] = df[active_sku_col].fillna("").astype(str) if active_sku_col else ""
    out["userId"] = df[user_col].fillna("").astype(str) if user_col else ""
    out["userType"] = df[user_type_col].fillna("").astype(str) if user_type_col else ""
    out["tenant_raw"] = df[tenant_raw_col].fillna("").astype(str) if tenant_raw_col else ""
    out["stream_raw"] = df[stream_raw_col].fillna("").astype(str) if stream_raw_col else ""

    out["time"] = out["timestamp_utc"]
    out["pa"] = out["process_area_id"]
    out["machine"] = out["asset_id"]
    out["machineName"] = df[machine_name_col].fillna("").astype(str) if machine_name_col else out["asset_id"]
    out["sensor"] = out["tag_id"]
    out["value"] = out["value_numeric"]

    out["ingest_time_utc"] = ingest_time_utc
    out["run_id"] = run_id
    out["schema_version"] = schema_version
    out["source"] = "influxdb3"
    out["dataset"] = dataset_name
    out["date"] = out["timestamp_utc"].dt.date.astype(str)
    out["payload_json"] = ""
    return out


def _normalize_mongo_dataset(
    raw_df: pd.DataFrame,
    *,
    dataset_name: str,
    tenant_id: str,
    vcpps_id: str,
    stream_id: str,
    run_id: str,
    ingest_time_utc: str,
    schema_version: str,
) -> pd.DataFrame:
    if raw_df.empty:
        return pd.DataFrame()

    df = raw_df.copy()
    created_col = _first_col(df, ["createdAt", "created_at", "time", "timestamp_utc"])
    updated_col = _first_col(df, ["updatedAt", "updated_at", "time", "timestamp_utc"])
    pa_col = _first_col(df, ["process_area_id", "pa", "processAreaId", "zoneId"])
    asset_col = _first_col(df, ["asset_id", "assetId", "machine", "machine_id"])
    tag_col = _first_col(df, ["tag_id", "tagId", "sensor", "measurement_name", "name"])

    created = _parse_timestamp(df[created_col]) if created_col else pd.Series(pd.NaT, index=df.index)
    updated = _parse_timestamp(df[updated_col]) if updated_col else created
    fallback_ts = pd.Timestamp.now(tz="UTC")
    created = created.fillna(updated).fillna(fallback_ts)
    updated = updated.fillna(created).fillna(fallback_ts)

    out = pd.DataFrame(index=df.index.copy())
    out["tenant_id"] = tenant_id
    out["vcpps_id"] = vcpps_id
    out["stream_id"] = stream_id
    out["record_id"] = (
        df[_first_col(df, ["record_id", "id", "_id", "logic_id", "bp_id", "ambp_id"])].fillna("").astype(str)
        if _first_col(df, ["record_id", "id", "_id", "logic_id", "bp_id", "ambp_id"])
        else [f"{dataset_name}-{idx}" for idx in range(len(df))]
    )
    out["createdAt"] = created
    out["updatedAt"] = updated
    out["ingest_time_utc"] = ingest_time_utc
    out["run_id"] = run_id
    out["schema_version"] = schema_version
    out["source"] = "mongodb"
    out["dataset"] = dataset_name
    out["date"] = out["updatedAt"].dt.date.astype(str)

    out["process_area_id"] = df[pa_col].fillna("").astype(str) if pa_col else ""
    out["asset_id"] = df[asset_col].fillna("").astype(str) if asset_col else ""
    out["tag_id"] = df[tag_col].fillna("").astype(str) if tag_col else ""
    out["timestamp_utc"] = out["updatedAt"]

    out["event_type"] = df[_first_col(df, ["event_type", "type", "status", "kind", "category"])].fillna("").astype(str) if _first_col(df, ["event_type", "type", "status", "kind", "category"]) else ""
    out["event_code"] = df[_first_col(df, ["event_code", "code"])].fillna("").astype(str) if _first_col(df, ["event_code", "code"]) else ""
    out["event_value"] = pd.to_numeric(df[_first_col(df, ["event_value", "value", "score", "risk_score"])], errors="coerce") if _first_col(df, ["event_value", "value", "score", "risk_score"]) else pd.NA
    out["value_string"] = out["event_code"]
    out["severity"] = df[_first_col(df, ["severity", "priority", "level", "approval_status"])].fillna("").astype(str) if _first_col(df, ["severity", "priority", "level", "approval_status"]) else ""

    out["logic_id"] = df[_first_col(df, ["logic_id", "logicId"])].fillna("").astype(str) if _first_col(df, ["logic_id", "logicId"]) else ""
    out["logic_version"] = df[_first_col(df, ["logic_version", "version", "logicVersion"])].fillna("").astype(str) if _first_col(df, ["logic_version", "version", "logicVersion"]) else ""
    out["bp_id"] = df[_first_col(df, ["bp_id", "bpId"])].fillna("").astype(str) if _first_col(df, ["bp_id", "bpId"]) else ""
    out["bp_version"] = df[_first_col(df, ["bp_version", "bpVersion"])].fillna("").astype(str) if _first_col(df, ["bp_version", "bpVersion"]) else ""
    out["ambp_id"] = df[_first_col(df, ["ambp_id", "ambpId"])].fillna("").astype(str) if _first_col(df, ["ambp_id", "ambpId"]) else ""
    out["ambp_version"] = df[_first_col(df, ["ambp_version", "ambpVersion"])].fillna("").astype(str) if _first_col(df, ["ambp_version", "ambpVersion"]) else ""
    out["approval_status"] = df[_first_col(df, ["approval_status", "status", "state"])].fillna("").astype(str) if _first_col(df, ["approval_status", "status", "state"]) else ""

    lower_col = _first_col(df, ["lower_limit", "low_limit", "min", "minimum", "expected_min"])
    upper_col = _first_col(df, ["upper_limit", "high_limit", "max", "maximum", "expected_max"])
    out["lower_limit"] = pd.to_numeric(df[lower_col], errors="coerce") if lower_col else pd.NA
    out["upper_limit"] = pd.to_numeric(df[upper_col], errors="coerce") if upper_col else pd.NA

    active_sku_col = _first_col(df, _SCOPE_COLS["sku"])
    user_col = _first_col(df, _SCOPE_COLS["user"])
    user_type_col = _first_col(df, _SCOPE_COLS["user_type"])
    tenant_raw_col = _first_col(df, _SCOPE_COLS["tenant"])
    stream_raw_col = _first_col(df, _SCOPE_COLS["stream"])

    out["activeSku"] = df[active_sku_col].fillna("").astype(str) if active_sku_col else ""
    out["userId"] = df[user_col].fillna("").astype(str) if user_col else ""
    out["userType"] = df[user_type_col].fillna("").astype(str) if user_type_col else ""
    out["tenant_raw"] = df[tenant_raw_col].fillna("").astype(str) if tenant_raw_col else ""
    out["stream_raw"] = df[stream_raw_col].fillna("").astype(str) if stream_raw_col else ""

    out["time"] = out["timestamp_utc"]
    out["pa"] = out["process_area_id"]
    out["machine"] = out["asset_id"]
    out["machineName"] = out["asset_id"]
    out["sensor"] = out["tag_id"]
    out["value"] = out["event_value"]

    out["payload_json"] = df.apply(lambda row: json.dumps(row.dropna().to_dict(), default=str), axis=1)
    return out


def _validate_required_columns(frame: pd.DataFrame, required: List[str]) -> Dict[str, Any]:
    missing = [col for col in required if col not in frame.columns]
    return {"status": "ok" if not missing else "missing_columns", "missing_columns": missing}


def _max_timestamp_iso(frame: pd.DataFrame, column: str) -> Optional[str]:
    if frame.empty or column not in frame.columns:
        return None
    ts = pd.to_datetime(frame[column], utc=True, errors="coerce").max()
    if pd.isna(ts):
        return None
    return ts.isoformat()


def _windows_extended_path(path: Path) -> str:
    raw = str(path.resolve())
    if os.name != "nt" or raw.startswith("\\\\?\\"):
        return raw
    return f"\\\\?\\{raw}"


def _write_partitioned_parquet(spark_df, *, output_root: Path, pandas_frame: Optional[pd.DataFrame] = None) -> List[str]:
    output_root.mkdir(parents=True, exist_ok=True)
    partition_cols = ["tenant_id", "vcpps_id", "stream_id", "source", "dataset", "date"]
    should_use_spark_writer = spark_df is not None and not _use_pandas_local_engine()
    if should_use_spark_writer:
        try:
            spark_df.write.mode("append").partitionBy(*partition_cols).parquet(str(output_root))
            return [str(output_root)]
        except Exception as exc:
            text = str(exc)
            if "HADOOP_HOME" not in text and "winutils" not in text and "hadoop.home.dir" not in text:
                raise

    frame = pandas_frame.copy() if pandas_frame is not None else spark_df.toPandas()
    if frame.empty:
        return []
    missing = [col for col in partition_cols if col not in frame.columns]
    if missing:
        raise RuntimeError(f"pandas_parquet_fallback_missing_partition_columns:{missing}")

    written: List[str] = []
    for keys, group in frame.groupby(partition_cols, dropna=False):
        if not isinstance(keys, tuple):
            keys = (keys,)
        partition_dir = output_root
        for col, value in zip(partition_cols, keys):
            safe_value = str(value if value is not None else "null").replace("/", "_").replace("\\", "_")
            partition_dir = partition_dir / f"{col}={safe_value}"
        Path(_windows_extended_path(partition_dir)).mkdir(parents=True, exist_ok=True)
        part_path = partition_dir / f"part-{uuid.uuid4().hex}.parquet"
        group.drop(columns=partition_cols, errors="ignore").to_parquet(_windows_extended_path(part_path), index=False)
        written.append(str(part_path))
    return [str(output_root)]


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


def _counter_units_from_series(series: pd.Series) -> Tuple[float, float, int]:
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
        resets += 1
        if cur > 0:
            produced_units += cur

    monotonic_ratio = float(non_negative_steps) / float(total_steps) if total_steps > 0 else 0.0
    return produced_units, monotonic_ratio, resets


def _derive_throughput_signal(telemetry_df: pd.DataFrame) -> Dict[str, Any]:
    result = {
        "signal_name": None,
        "produced_units_total": 0.0,
        "counter_resets": 0,
        "status": "unavailable",
        "note": "No production counter detected.",
    }
    if telemetry_df.empty or "sensor" not in telemetry_df.columns:
        return result

    candidates = sorted(set(telemetry_df["sensor"].dropna().astype(str).tolist()))
    candidates = [name for name in candidates if _sensor_keyword_score(name) > 0]
    if not candidates:
        return result

    best: Optional[Dict[str, Any]] = None
    for sensor_name in candidates:
        sensor_df = telemetry_df[telemetry_df["sensor"].fillna("").astype(str) == sensor_name]
        if sensor_df.empty:
            continue

        total_units = 0.0
        reset_count = 0
        monotonic_weight = 0.0
        weight_sum = 0.0
        for (_, _), scope_df in sensor_df.groupby(["pa", "machine"], dropna=False):
            ordered = scope_df.sort_values("time")
            units, monotonic_ratio, resets = _counter_units_from_series(ordered["value_numeric"])
            if units <= 0:
                continue
            total_units += units
            reset_count += resets
            monotonic_weight += monotonic_ratio * units
            weight_sum += units

        if total_units <= 0:
            continue
        avg_monotonic = monotonic_weight / weight_sum if weight_sum > 0 else 0.0
        score = (_sensor_keyword_score(sensor_name) * 10.0) + (avg_monotonic * 25.0) + min(20.0, math.log10(total_units + 1.0) * 8.0)
        if avg_monotonic < 0.55:
            score -= 25.0
        candidate = {
            "signal_name": sensor_name,
            "produced_units_total": float(total_units),
            "counter_resets": int(reset_count),
            "score": float(score),
        }
        if best is None or float(candidate["score"]) > float(best["score"]):
            best = candidate

    if best is None:
        return result
    return {
        "signal_name": best["signal_name"],
        "produced_units_total": round(float(best["produced_units_total"]), 6),
        "counter_resets": int(best["counter_resets"]),
        "status": "ok",
        "note": f"Derived from cumulative production counter '{best['signal_name']}'.",
    }


def _bucketize_counter_throughput(telemetry_df: pd.DataFrame, signal_name: Optional[str], bucket_seconds: int) -> pd.DataFrame:
    if telemetry_df.empty or not signal_name:
        return pd.DataFrame(columns=["bucket_ts", "throughput_units_per_hour"]) 

    signal_df = telemetry_df[telemetry_df["sensor"].fillna("").astype(str) == str(signal_name)].copy()
    if signal_df.empty:
        return pd.DataFrame(columns=["bucket_ts", "throughput_units_per_hour"]) 

    signal_df["bucket_ts"] = pd.to_datetime(signal_df["time"], utc=True, errors="coerce").dt.floor(f"{max(int(bucket_seconds), 1)}s")
    signal_df = signal_df.dropna(subset=["bucket_ts"]).sort_values(["pa", "machine", "time"])

    rows: List[Dict[str, Any]] = []
    for (_, _), scope_df in signal_df.groupby(["pa", "machine"], dropna=False):
        ordered = scope_df.sort_values("time")
        values = pd.to_numeric(ordered["value_numeric"], errors="coerce").astype(float).to_list()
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
            rows.append({"bucket_ts": buckets[idx], "produced_units": produced_units})

    if not rows:
        return pd.DataFrame(columns=["bucket_ts", "throughput_units_per_hour"])

    out = pd.DataFrame(rows).groupby("bucket_ts", dropna=False)["produced_units"].sum().reset_index()
    out["throughput_units_per_hour"] = out["produced_units"].astype(float) * (3600.0 / max(int(bucket_seconds), 1))
    return out[["bucket_ts", "throughput_units_per_hour"]]


def _bucketize_quality_yield(telemetry_df: pd.DataFrame, bucket_seconds: int) -> Tuple[pd.DataFrame, str, str]:
    if telemetry_df.empty:
        return pd.DataFrame(columns=["bucket_ts", "quality_yield_pct"]), "", "unavailable"

    sensor_names = telemetry_df["sensor"].dropna().astype(str)
    if sensor_names.empty:
        return pd.DataFrame(columns=["bucket_ts", "quality_yield_pct"]), "", "unavailable"

    def _find_sensor(hints: Tuple[str, ...]) -> Optional[str]:
        scored: List[Tuple[int, str]] = []
        for sensor in sorted(set(sensor_names.tolist())):
            token = re.sub(r"[^a-z0-9]+", "_", sensor.strip().lower())
            score = 0
            for hint in hints:
                if hint in token:
                    score += 1
            if score > 0:
                scored.append((score, sensor))
        if not scored:
            return None
        scored.sort(key=lambda item: (-item[0], item[1]))
        return scored[0][1]

    good_sensor = _find_sensor(_GOOD_SIGNAL_HINTS)
    bad_sensor = _find_sensor(_BAD_SIGNAL_HINTS)
    if not good_sensor or not bad_sensor:
        return pd.DataFrame(columns=["bucket_ts", "quality_yield_pct"]), "", "proxy_missing_quality_counters"

    base = telemetry_df.copy()
    base["bucket_ts"] = pd.to_datetime(base["time"], utc=True, errors="coerce").dt.floor(f"{max(int(bucket_seconds), 1)}s")
    base = base.dropna(subset=["bucket_ts"])

    good = _bucketize_counter_throughput(base, good_sensor, bucket_seconds)
    bad = _bucketize_counter_throughput(base, bad_sensor, bucket_seconds)
    if good.empty or bad.empty:
        return pd.DataFrame(columns=["bucket_ts", "quality_yield_pct"]), f"{good_sensor}|{bad_sensor}", "proxy_counter_deltas_empty"

    merged = good.merge(bad, on="bucket_ts", how="outer", suffixes=("_good", "_bad")).fillna(0.0)
    merged["good_units_per_hour"] = pd.to_numeric(merged["throughput_units_per_hour_good"], errors="coerce").fillna(0.0)
    merged["bad_units_per_hour"] = pd.to_numeric(merged["throughput_units_per_hour_bad"], errors="coerce").fillna(0.0)
    denominator = (merged["good_units_per_hour"] + merged["bad_units_per_hour"]).replace(0.0, pd.NA)
    merged["quality_yield_pct"] = (merged["good_units_per_hour"] / denominator * 100.0).fillna(pd.NA)
    return merged[["bucket_ts", "quality_yield_pct"]], f"{good_sensor}|{bad_sensor}", "real_counter_yield"


def _bucketize_data_quality(telemetry_df: pd.DataFrame, bucket_seconds: int) -> pd.DataFrame:
    if telemetry_df.empty:
        return pd.DataFrame(columns=["bucket_ts", "missing_data_rate", "invalid_value_rate"]) 

    base = telemetry_df.copy()
    base["bucket_ts"] = pd.to_datetime(base["time"], utc=True, errors="coerce").dt.floor(f"{max(int(bucket_seconds), 1)}s")
    base = base.dropna(subset=["bucket_ts"])
    if base.empty:
        return pd.DataFrame(columns=["bucket_ts", "missing_data_rate", "invalid_value_rate"]) 

    base["invalid_value_flag"] = pd.to_numeric(base["value_numeric"], errors="coerce").isna().astype(float)
    bucket = (
        base.groupby("bucket_ts", dropna=False)
        .agg(total_rows=("invalid_value_flag", "count"), invalid_rows=("invalid_value_flag", "sum"))
        .reset_index()
    )
    bucket["missing_data_rate"] = (bucket["invalid_rows"] / bucket["total_rows"].replace(0, pd.NA)).fillna(0.0)
    bucket["invalid_value_rate"] = bucket["missing_data_rate"]
    return bucket[["bucket_ts", "missing_data_rate", "invalid_value_rate"]]


def _classify_event_category(text: str) -> str:
    corpus = str(text or "").strip().lower()
    if any(token in corpus for token in ["ambp", "degradation score", "behavior class"]):
        if any(token in corpus for token in ["violation", "degrad", "drift", "breach"]):
            return "ambp_violation"
    if any(token in corpus for token in ["bp", "behavior profile"]):
        if any(token in corpus for token in ["violation", "envelope", "limit", "breach"]):
            return "bp_violation"
    if any(token in corpus for token in ["maintenance", "service", "workorder"]):
        return "maintenance"
    if any(token in corpus for token in ["intervention", "manual action", "operator"]):
        return "intervention"
    if any(token in corpus for token in ["downtime", "stop", "halt", "trip"]):
        return "downtime"
    if any(token in corpus for token in ["incident", "safety"]):
        return "incident"
    if any(token in corpus for token in ["fault", "alarm", "error", "failure"]):
        return "fault"
    if "state" in corpus:
        return "state"
    return "event"


def _safe_norm(series: pd.Series) -> pd.Series:
    values = pd.to_numeric(series, errors="coerce").fillna(0.0)
    if values.empty:
        return values
    span = float(values.max() - values.min())
    if abs(span) <= 1e-12:
        return pd.Series(0.0, index=values.index)
    return (values - float(values.min())) / span


def _build_silver_gold_pandas(
    *,
    run_id: str,
    tenant_id: str,
    vcpps_id: str,
    stream_id: str,
    telemetry_pdf: pd.DataFrame,
    event_pdf: pd.DataFrame,
    tag_limits_pdf: pd.DataFrame,
    bucket_seconds: int,
    window_seconds: float,
) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, Dict[str, Any]]:
    if telemetry_pdf.empty:
        return pd.DataFrame(), pd.DataFrame(), pd.DataFrame(), {
            "status": "empty_telemetry",
            "missing_data_rate_mean": 1.0,
            "flatline_ratio_mean": 0.0,
            "invalid_value_rate_mean": 1.0,
            "limit_violations_total": 0,
            "event_counts_total": 0,
        }

    telemetry_all = telemetry_pdf.copy()
    telemetry_all["time"] = pd.to_datetime(telemetry_all.get("time", telemetry_all.get("timestamp_utc")), utc=True, errors="coerce")
    telemetry_all["value_numeric"] = pd.to_numeric(telemetry_all.get("value_numeric", telemetry_all.get("value")), errors="coerce")
    telemetry_all["process_area_id"] = telemetry_all.get("process_area_id", telemetry_all.get("pa", "")).fillna("").astype(str)
    telemetry_all["asset_id"] = telemetry_all.get("asset_id", telemetry_all.get("machine", "")).fillna("").astype(str)
    telemetry_all["tag_id"] = telemetry_all.get("tag_id", telemetry_all.get("sensor", "")).fillna("").astype(str)

    telemetry_clean = telemetry_all.dropna(subset=["time", "value_numeric"]).copy()
    telemetry_clean = telemetry_clean[
        (telemetry_clean["process_area_id"].astype(str).str.strip() != "")
        & (telemetry_clean["asset_id"].astype(str).str.strip() != "")
        & (telemetry_clean["tag_id"].astype(str).str.strip() != "")
    ].copy()
    if telemetry_clean.empty:
        return pd.DataFrame(), pd.DataFrame(), pd.DataFrame(), {
            "status": "empty_after_telemetry_cleaning",
            "missing_data_rate_mean": 1.0,
            "flatline_ratio_mean": 0.0,
            "invalid_value_rate_mean": 1.0,
            "limit_violations_total": 0,
            "event_counts_total": 0,
        }

    bucket_freq = f"{max(bucket_seconds, 1)}s"
    telemetry_clean = telemetry_clean.sort_values(["process_area_id", "asset_id", "tag_id", "time"]).copy()
    group_cols = ["process_area_id", "asset_id", "tag_id"]
    telemetry_clean["prev_value"] = telemetry_clean.groupby(group_cols)["value_numeric"].shift(1)
    telemetry_clean["delta_abs"] = (telemetry_clean["value_numeric"] - telemetry_clean["prev_value"]).abs().fillna(0.0)
    telemetry_clean["is_flatline"] = (
        telemetry_clean["prev_value"].notna()
        & ((telemetry_clean["value_numeric"] - telemetry_clean["prev_value"]).abs() <= 1e-9)
    ).astype(float)
    telemetry_clean["bucket_ts"] = telemetry_clean["time"].dt.floor(bucket_freq)

    silver_long = (
        telemetry_clean.groupby(group_cols + ["bucket_ts"], dropna=False)
        .agg(
            row_count=("value_numeric", "count"),
            value_mean=("value_numeric", "mean"),
            value_std=("value_numeric", lambda s: float(pd.to_numeric(s, errors="coerce").std(ddof=0) or 0.0)),
            value_min=("value_numeric", "min"),
            value_max=("value_numeric", "max"),
            latest_value=("value_numeric", "max"),
            delta_abs_mean=("delta_abs", "mean"),
            flatline_ratio=("is_flatline", "mean"),
        )
        .reset_index()
    )
    silver_long["tenant_id"] = tenant_id
    silver_long["vcpps_id"] = vcpps_id
    silver_long["stream_id"] = stream_id
    silver_long["run_id"] = run_id
    silver_long["pa"] = silver_long["process_area_id"]
    silver_long["machine"] = silver_long["asset_id"]
    silver_long["machineName"] = silver_long["asset_id"]
    silver_long["sensor"] = silver_long["tag_id"]
    silver_long["series_key"] = silver_long["process_area_id"] + "__" + silver_long["asset_id"] + "__" + silver_long["tag_id"]
    silver_long["bucket_start_utc"] = silver_long["bucket_ts"]
    silver_long["row_rate_per_hour"] = pd.to_numeric(silver_long["row_count"], errors="coerce").fillna(0.0) * (3600.0 / max(bucket_seconds, 1))
    silver_long["instability_component"] = pd.to_numeric(silver_long["value_std"], errors="coerce").fillna(0.0) / (
        pd.to_numeric(silver_long["value_mean"], errors="coerce").abs().fillna(0.0) + 1.0
    )
    silver_long["range_proxy"] = pd.to_numeric(silver_long["value_max"], errors="coerce").fillna(0.0) - pd.to_numeric(silver_long["value_min"], errors="coerce").fillna(0.0)

    event_count_cols = [
        "fault_event_count",
        "downtime_event_count",
        "maintenance_event_count",
        "intervention_event_count",
        "incident_event_count",
        "bp_violation_count",
        "ambp_violation_count",
        "real_event_count",
    ]
    event_bucket = pd.DataFrame(columns=["bucket_ts", "pa", "machine"] + event_count_cols)
    if not event_pdf.empty:
        events = event_pdf.copy()
        events["timestamp_utc"] = pd.to_datetime(events.get("timestamp_utc", events.get("time")), utc=True, errors="coerce")
        events = events.dropna(subset=["timestamp_utc"]).copy()
        if not events.empty:
            for col in ["event_type", "value_string", "payload_json", "dataset"]:
                if col not in events.columns:
                    events[col] = ""
            events["event_category"] = events.apply(
                lambda row: _classify_event_category(
                    f"{row.get('event_type') or ''} {row.get('value_string') or ''} {row.get('dataset') or ''} {row.get('payload_json') or ''}"
                ),
                axis=1,
            )
            events["bucket_ts"] = events["timestamp_utc"].dt.floor(bucket_freq)
            events["pa"] = events.get("process_area_id", events.get("pa", "")).fillna("").astype(str)
            events["machine"] = events.get("asset_id", events.get("machine", "")).fillna("").astype(str)
            bucket = events.groupby(["bucket_ts", "pa", "machine", "event_category"], dropna=False).size().rename("count").reset_index()
            pivot = bucket.pivot_table(index=["bucket_ts", "pa", "machine"], columns="event_category", values="count", aggfunc="sum", fill_value=0).reset_index()
            event_bucket = pd.DataFrame({
                "bucket_ts": pivot["bucket_ts"],
                "pa": pivot["pa"],
                "machine": pivot["machine"],
                "fault_event_count": pivot.get("fault", 0),
                "downtime_event_count": pivot.get("downtime", 0),
                "maintenance_event_count": pivot.get("maintenance", 0),
                "intervention_event_count": pivot.get("intervention", 0),
                "incident_event_count": pivot.get("incident", 0),
                "bp_violation_count": pivot.get("bp_violation", 0),
                "ambp_violation_count": pivot.get("ambp_violation", 0),
            })
            event_bucket["real_event_count"] = event_bucket[event_count_cols[:-1]].sum(axis=1)

    silver_long = silver_long.merge(event_bucket, on=["bucket_ts", "pa", "machine"], how="left")
    for col in event_count_cols:
        silver_long[col] = pd.to_numeric(silver_long.get(col), errors="coerce").fillna(0).astype(int)

    silver_long["limit_violation_count"] = 0
    if not tag_limits_pdf.empty:
        limits = tag_limits_pdf.copy()
        limits["tag_id"] = limits.get("tag_id", limits.get("sensor", "")).fillna("").astype(str)
        limits["lower_limit"] = pd.to_numeric(limits.get("lower_limit"), errors="coerce")
        limits["upper_limit"] = pd.to_numeric(limits.get("upper_limit"), errors="coerce")
        limits = limits[["tag_id", "lower_limit", "upper_limit"]].dropna(subset=["tag_id"]).drop_duplicates()
        if not limits.empty:
            limited = silver_long.merge(limits, left_on="sensor", right_on="tag_id", how="left", suffixes=("", "_limit"))
            has_limit = limited["tag_id_limit"].notna() if "tag_id_limit" in limited.columns else limited["lower_limit"].notna() | limited["upper_limit"].notna()
            low = limited["lower_limit"].notna() & (pd.to_numeric(limited["value_min"], errors="coerce") < limited["lower_limit"])
            high = limited["upper_limit"].notna() & (pd.to_numeric(limited["value_max"], errors="coerce") > limited["upper_limit"])
            silver_long["limit_violation_count"] = (has_limit & (low | high)).astype(int).to_numpy()

    silver_wide = (
        silver_long.groupby(["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts"], dropna=False)
        .agg(
            bucket_start_utc=("bucket_start_utc", "max"),
            active_series=("series_key", "nunique"),
            row_count=("row_count", "sum"),
            instability_proxy=("instability_component", "mean"),
            range_proxy=("range_proxy", "mean"),
            flatline_proxy=("flatline_ratio", "mean"),
            fault_event_count=("fault_event_count", "sum"),
            downtime_event_count=("downtime_event_count", "sum"),
            maintenance_event_count=("maintenance_event_count", "sum"),
            intervention_event_count=("intervention_event_count", "sum"),
            incident_event_count=("incident_event_count", "sum"),
            bp_violation_count=("bp_violation_count", "sum"),
            ambp_violation_count=("ambp_violation_count", "sum"),
            limit_violation_count=("limit_violation_count", "sum"),
            real_event_count=("real_event_count", "sum"),
        )
        .reset_index()
    )
    silver_wide["throughput_proxy"] = pd.to_numeric(silver_wide["row_count"], errors="coerce").fillna(0.0) * (3600.0 / max(bucket_seconds, 1))

    telemetry_for_signals = telemetry_all.copy()
    telemetry_for_signals["pa"] = telemetry_for_signals["process_area_id"]
    telemetry_for_signals["machine"] = telemetry_for_signals["asset_id"]
    telemetry_for_signals["sensor"] = telemetry_for_signals["tag_id"]
    telemetry_for_signals["time"] = pd.to_datetime(telemetry_for_signals["time"], utc=True, errors="coerce")

    throughput_info = _derive_throughput_signal(telemetry_for_signals)
    throughput_bucket = _bucketize_counter_throughput(telemetry_for_signals, throughput_info.get("signal_name"), bucket_seconds)
    quality_bucket, quality_signal_name, quality_source = _bucketize_quality_yield(telemetry_for_signals, bucket_seconds)
    dq_bucket = _bucketize_data_quality(telemetry_for_signals, bucket_seconds)

    downtime_bucket = pd.DataFrame(columns=["bucket_ts", "downtime_minutes", "downtime_source"])
    if not event_pdf.empty and "timestamp_utc" in event_pdf.columns:
        events = event_pdf.copy()
        events["timestamp_utc"] = pd.to_datetime(events["timestamp_utc"], utc=True, errors="coerce")
        events = events.dropna(subset=["timestamp_utc"]).copy()
        if not events.empty:
            for col in ["event_type", "value_string", "payload_json"]:
                if col not in events.columns:
                    events[col] = ""
            events["event_category"] = events.apply(
                lambda row: _classify_event_category(f"{row.get('event_type') or ''} {row.get('value_string') or ''} {row.get('payload_json') or ''}"),
                axis=1,
            )
            events = events[events["event_category"] == "downtime"].copy()
            if not events.empty:
                events["bucket_ts"] = events["timestamp_utc"].dt.floor(bucket_freq)
                downtime_bucket = events.groupby("bucket_ts", dropna=False).size().rename("downtime_event_count").reset_index()
                downtime_bucket["downtime_minutes"] = pd.to_numeric(downtime_bucket["downtime_event_count"], errors="coerce").fillna(0.0) * (bucket_seconds / 60.0)
                downtime_bucket["downtime_source"] = "event_pulse_proxy"
                downtime_bucket = downtime_bucket[["bucket_ts", "downtime_minutes", "downtime_source"]]

    kpi_bucket = pd.DataFrame(columns=["bucket_ts"])
    for bucket_df in [throughput_bucket, quality_bucket, dq_bucket, downtime_bucket]:
        if bucket_df is None or bucket_df.empty:
            continue
        kpi_bucket = bucket_df.copy() if kpi_bucket.empty else kpi_bucket.merge(bucket_df, on="bucket_ts", how="outer")
    if kpi_bucket.empty:
        kpi_bucket = pd.DataFrame(columns=["bucket_ts", "throughput_units_per_hour", "quality_yield_pct", "missing_data_rate", "invalid_value_rate", "downtime_minutes"])

    defaults = {
        "throughput_units_per_hour": pd.NA,
        "quality_yield_pct": pd.NA,
        "missing_data_rate": pd.NA,
        "invalid_value_rate": pd.NA,
        "downtime_minutes": 0.0,
        "downtime_source": "unavailable",
    }
    for col, default in defaults.items():
        if col not in kpi_bucket.columns:
            kpi_bucket[col] = default
    kpi_bucket["throughput_signal_name"] = str(throughput_info.get("signal_name") or "")
    kpi_bucket["throughput_source"] = "real_counter_signal" if throughput_info.get("status") == "ok" else "proxy_scaled"
    kpi_bucket["throughput_is_proxy"] = 0 if throughput_info.get("status") == "ok" else 1
    kpi_bucket["quality_signal_name"] = str(quality_signal_name or "")
    kpi_bucket["quality_source"] = str(quality_source or "proxy_missing_quality_counters")
    kpi_bucket["quality_is_proxy"] = 0 if quality_source == "real_counter_yield" else 1
    for col in ["throughput_units_per_hour", "quality_yield_pct", "missing_data_rate", "invalid_value_rate", "downtime_minutes"]:
        kpi_bucket[col] = pd.to_numeric(kpi_bucket[col], errors="coerce")
    kpi_bucket["downtime_minutes"] = kpi_bucket["downtime_minutes"].fillna(0.0)
    if not kpi_bucket.empty:
        kpi_bucket["bucket_ts"] = pd.to_datetime(kpi_bucket["bucket_ts"], utc=True, errors="coerce")
        kpi_bucket = kpi_bucket.dropna(subset=["bucket_ts"]).copy()
        silver_wide = silver_wide.merge(kpi_bucket, on="bucket_ts", how="left")

    for col, default in defaults.items():
        if col not in silver_wide.columns:
            silver_wide[col] = default
    for col in ["throughput_signal_name", "throughput_source", "quality_signal_name", "quality_source", "downtime_source"]:
        if col not in silver_wide.columns:
            silver_wide[col] = ""
        silver_wide[col] = silver_wide[col].fillna("")
    for col in ["throughput_is_proxy", "quality_is_proxy"]:
        if col not in silver_wide.columns:
            silver_wide[col] = 1
        silver_wide[col] = pd.to_numeric(silver_wide[col], errors="coerce").fillna(1).astype(int)

    gold = silver_wide.copy()
    gold["anomaly_density_proxy"] = pd.to_numeric(gold["instability_proxy"], errors="coerce").fillna(0.0)
    max_active = float(pd.to_numeric(gold["active_series"], errors="coerce").fillna(0.0).max() or 0.0)
    gold["sensor_failures_proxy"] = 0.0 if max_active <= 0 else (1.0 - (pd.to_numeric(gold["active_series"], errors="coerce").fillna(0.0) / max_active)).clip(0.0, 1.0)
    gold["anomaly_truth_flag"] = (
        pd.to_numeric(gold["fault_event_count"], errors="coerce").fillna(0)
        + pd.to_numeric(gold["incident_event_count"], errors="coerce").fillna(0)
        + pd.to_numeric(gold["bp_violation_count"], errors="coerce").fillna(0)
        + pd.to_numeric(gold["ambp_violation_count"], errors="coerce").fillna(0)
        + pd.to_numeric(gold["downtime_event_count"], errors="coerce").fillna(0)
        + pd.to_numeric(gold["limit_violation_count"], errors="coerce").fillna(0)
        > 0
    ).astype(int)
    gold["maintenance_truth_flag"] = (
        pd.to_numeric(gold["maintenance_event_count"], errors="coerce").fillna(0)
        + pd.to_numeric(gold["intervention_event_count"], errors="coerce").fillna(0)
        + pd.to_numeric(gold["downtime_event_count"], errors="coerce").fillna(0)
        + pd.to_numeric(gold["fault_event_count"], errors="coerce").fillna(0)
        > 0
    ).astype(int)
    gold["anomaly_density_proxy_norm"] = _safe_norm(gold["anomaly_density_proxy"])
    gold["instability_proxy_norm"] = _safe_norm(gold["instability_proxy"])
    gold["sensor_failures_proxy_norm"] = _safe_norm(gold["sensor_failures_proxy"])
    gold["dqi"] = gold["anomaly_density_proxy_norm"] * 0.34 + gold["instability_proxy_norm"] * 0.33 + gold["sensor_failures_proxy_norm"] * 0.33

    median_dqi = float(pd.to_numeric(gold["dqi"], errors="coerce").fillna(0.0).quantile(0.5)) if not gold.empty else 0.0
    p80_dqi = float(pd.to_numeric(gold["dqi"], errors="coerce").fillna(0.0).quantile(0.8)) if not gold.empty else 0.0
    p80_instability = float(pd.to_numeric(gold["instability_proxy"], errors="coerce").fillna(0.0).quantile(0.8)) if not gold.empty else 0.0
    p80_flatline = float(pd.to_numeric(gold["flatline_proxy"], errors="coerce").fillna(0.0).quantile(0.8)) if not gold.empty else 0.0
    p85_instability = float(pd.to_numeric(gold["instability_proxy"], errors="coerce").fillna(0.0).quantile(0.85)) if not gold.empty else 0.0
    p85_flatline = float(pd.to_numeric(gold["flatline_proxy"], errors="coerce").fillna(0.0).quantile(0.85)) if not gold.empty else 0.0
    p85_sensor_failures = float(pd.to_numeric(gold["sensor_failures_proxy"], errors="coerce").fillna(0.0).quantile(0.85)) if not gold.empty else 0.0

    gold["regime"] = "TRANSIENT"
    gold.loc[pd.to_numeric(gold["dqi"], errors="coerce").fillna(0.0) <= median_dqi, "regime"] = "GOOD"
    gold.loc[pd.to_numeric(gold["dqi"], errors="coerce").fillna(0.0) >= p80_dqi, "regime"] = "DEGRADED"
    gold["anomaly_label"] = (
        (gold["anomaly_truth_flag"] == 1)
        | (pd.to_numeric(gold["dqi"], errors="coerce").fillna(0.0) >= p80_dqi)
        | (pd.to_numeric(gold["instability_proxy"], errors="coerce").fillna(0.0) >= p80_instability)
        | (pd.to_numeric(gold["flatline_proxy"], errors="coerce").fillna(0.0) >= p80_flatline)
    ).astype(int)
    gold["anomaly_label_mode"] = "derived_operational_labels"
    gold["pdm_label"] = (
        (gold["maintenance_truth_flag"] == 1)
        | (pd.to_numeric(gold["instability_proxy"], errors="coerce").fillna(0.0) >= p85_instability)
        | (pd.to_numeric(gold["flatline_proxy"], errors="coerce").fillna(0.0) >= p85_flatline)
        | (pd.to_numeric(gold["sensor_failures_proxy"], errors="coerce").fillna(0.0) >= p85_sensor_failures)
    ).astype(int)
    gold["pdm_label_mode"] = "derived_operational_labels"
    gold["fault_flag"] = gold["anomaly_truth_flag"]
    gold["maintenance_event"] = (pd.to_numeric(gold["maintenance_event_count"], errors="coerce").fillna(0) > 0).astype(int)
    gold["intervention_event"] = (pd.to_numeric(gold["intervention_event_count"], errors="coerce").fillna(0) > 0).astype(int)
    gold["downtime_event"] = (pd.to_numeric(gold["downtime_event_count"], errors="coerce").fillna(0) > 0).astype(int)
    gold["incident_flag"] = (pd.to_numeric(gold["incident_event_count"], errors="coerce").fillna(0) > 0).astype(int)
    gold["bp_violation_flag"] = (pd.to_numeric(gold["bp_violation_count"], errors="coerce").fillna(0) > 0).astype(int)
    gold["ambp_violation_flag"] = (pd.to_numeric(gold["ambp_violation_count"], errors="coerce").fillna(0) > 0).astype(int)
    throughput_real = pd.to_numeric(gold["throughput_units_per_hour"], errors="coerce")
    gold["throughput_kpi_units_per_hour"] = throughput_real.where(pd.to_numeric(gold["throughput_is_proxy"], errors="coerce").fillna(1) != 1, gold["throughput_proxy"]).fillna(gold["throughput_proxy"])
    gold["quality_yield_kpi"] = pd.to_numeric(gold["quality_yield_pct"], errors="coerce").fillna(100.0 - (pd.to_numeric(gold["missing_data_rate"], errors="coerce").fillna(0.0) * 100.0))
    gold["downtime_kpi_minutes"] = pd.to_numeric(gold["downtime_minutes"], errors="coerce").fillna(0.0)
    gold["maintenance_risk_flag"] = ((gold["maintenance_truth_flag"] == 1) | (gold["pdm_label"] == 1)).astype(int)
    gold["maintenance_risk_score"] = (
        pd.to_numeric(gold["instability_proxy"], errors="coerce").fillna(0.0) * 0.35
        + pd.to_numeric(gold["sensor_failures_proxy"], errors="coerce").fillna(0.0) * 0.20
        + (gold["maintenance_truth_flag"] == 1).astype(float) * 0.25
        + (pd.to_numeric(gold["downtime_event_count"], errors="coerce").fillna(0) > 0).astype(float) * 0.20
    )
    gold["throughput_kpi_source"] = gold["throughput_is_proxy"].apply(lambda value: "proxy_telemetry_density" if int(value or 0) == 1 else "real_counter_signal")
    gold["quality_kpi_source"] = gold.apply(lambda row: row.get("quality_source") if int(row.get("quality_is_proxy") or 0) == 1 else "real_counter_yield", axis=1)
    gold["downtime_kpi_source"] = gold["downtime_source"].replace("", pd.NA).fillna("event_pulse_proxy")
    gold["kpi_traceability"] = gold.apply(
        lambda row: (
            f"throughput:{row.get('throughput_signal_name') or ''}|"
            f"quality:{row.get('quality_signal_name') or ''}|"
            f"events:fault={int(row.get('fault_event_count') or 0)},"
            f"maint={int(row.get('maintenance_event_count') or 0)},"
            f"down={int(row.get('downtime_event_count') or 0)}"
        ),
        axis=1,
    )
    gold["modeling_type_id"] = "A-1-Descriptive-RegimeConditioned-LiveInflux"
    gold["schema_version"] = "2.2.2-live-pandas"
    gold["dqi_weight_w1_anomaly_density"] = 0.34
    gold["dqi_weight_w2_instability"] = 0.33
    gold["dqi_weight_w3_sensor_failures"] = 0.33

    silver_long = silver_long.drop(columns=["process_area_id", "asset_id", "tag_id"], errors="ignore")

    dq_report = {
        "status": "ok",
        "engine": "pandas_windows",
        "window_seconds": float(window_seconds),
        "throughput_signal": str(throughput_info.get("signal_name") or ""),
        "throughput_signal_status": str(throughput_info.get("status") or "unavailable"),
        "throughput_signal_note": str(throughput_info.get("note") or ""),
        "produced_units_total": float(throughput_info.get("produced_units_total") or 0.0),
        "counter_resets": int(throughput_info.get("counter_resets") or 0),
        "missing_data_rate_mean": float(pd.to_numeric(silver_wide.get("missing_data_rate"), errors="coerce").fillna(0.0).mean()) if not silver_wide.empty else 1.0,
        "invalid_value_rate_mean": float(pd.to_numeric(silver_wide.get("invalid_value_rate"), errors="coerce").fillna(0.0).mean()) if not silver_wide.empty else 1.0,
        "flatline_ratio_mean": float(pd.to_numeric(silver_long.get("flatline_ratio"), errors="coerce").fillna(0.0).mean()) if not silver_long.empty else 0.0,
        "limit_violations_total": int(pd.to_numeric(silver_long.get("limit_violation_count"), errors="coerce").fillna(0.0).sum()) if not silver_long.empty else 0,
        "event_counts_total": int(pd.to_numeric(silver_wide.get("real_event_count"), errors="coerce").fillna(0.0).sum()) if not silver_wide.empty else 0,
    }
    return silver_long, silver_wide, gold, dq_report


def _build_silver_gold(
    spark,
    *,
    run_id: str,
    tenant_id: str,
    vcpps_id: str,
    stream_id: str,
    telemetry_pdf: pd.DataFrame,
    event_pdf: pd.DataFrame,
    tag_limits_pdf: pd.DataFrame,
    bucket_seconds: int,
    window_seconds: float,
) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, Dict[str, Any]]:
    if spark is None or _use_pandas_local_engine():
        return _build_silver_gold_pandas(
            run_id=run_id,
            tenant_id=tenant_id,
            vcpps_id=vcpps_id,
            stream_id=stream_id,
            telemetry_pdf=telemetry_pdf,
            event_pdf=event_pdf,
            tag_limits_pdf=tag_limits_pdf,
            bucket_seconds=bucket_seconds,
            window_seconds=window_seconds,
        )

    from pyspark.sql.functions import abs as spark_abs, col  # type: ignore

    if telemetry_pdf.empty:
        return pd.DataFrame(), pd.DataFrame(), pd.DataFrame(), {
            "status": "empty_telemetry",
            "missing_data_rate_mean": 1.0,
            "flatline_ratio_mean": 0.0,
            "invalid_value_rate_mean": 1.0,
            "limit_violations_total": 0,
            "event_counts_total": 0,
        }

    telemetry_all = telemetry_pdf.copy()
    telemetry_all["time"] = pd.to_datetime(telemetry_all.get("time", telemetry_all.get("timestamp_utc")), utc=True, errors="coerce")
    telemetry_all["value_numeric"] = pd.to_numeric(telemetry_all.get("value_numeric", telemetry_all.get("value")), errors="coerce")
    telemetry_all["process_area_id"] = telemetry_all.get("process_area_id", telemetry_all.get("pa", "")).fillna("").astype(str)
    telemetry_all["asset_id"] = telemetry_all.get("asset_id", telemetry_all.get("machine", "")).fillna("").astype(str)
    telemetry_all["tag_id"] = telemetry_all.get("tag_id", telemetry_all.get("sensor", "")).fillna("").astype(str)

    telemetry_clean = telemetry_all.dropna(subset=["time", "value_numeric"]).copy()
    telemetry_clean = telemetry_clean[
        (telemetry_clean["process_area_id"].astype(str).str.strip() != "")
        & (telemetry_clean["asset_id"].astype(str).str.strip() != "")
        & (telemetry_clean["tag_id"].astype(str).str.strip() != "")
    ].copy()
    if telemetry_clean.empty:
        return pd.DataFrame(), pd.DataFrame(), pd.DataFrame(), {
            "status": "empty_after_telemetry_cleaning",
            "missing_data_rate_mean": 1.0,
            "flatline_ratio_mean": 0.0,
            "invalid_value_rate_mean": 1.0,
            "limit_violations_total": 0,
            "event_counts_total": 0,
        }

    telemetry_clean = telemetry_clean[["time", "process_area_id", "asset_id", "tag_id", "value_numeric"]].rename(columns={"time": "timestamp_utc"})
    telemetry_sdf = spark.createDataFrame(telemetry_clean)
    telemetry_sdf.createOrReplaceTempView("telemetry_rows")

    silver_long = spark.sql(
        f"""
        WITH ordered AS (
            SELECT
                timestamp_utc,
                process_area_id,
                asset_id,
                tag_id,
                value_numeric,
                LAG(value_numeric) OVER (
                    PARTITION BY process_area_id, asset_id, tag_id
                    ORDER BY timestamp_utc
                ) AS prev_value
            FROM telemetry_rows
        ),
        enriched AS (
            SELECT
                timestamp_utc,
                process_area_id,
                asset_id,
                tag_id,
                value_numeric,
                CASE WHEN prev_value IS NULL THEN 0.0 ELSE ABS(value_numeric - prev_value) END AS delta_abs,
                CASE
                    WHEN prev_value IS NULL THEN 0.0
                    WHEN ABS(value_numeric - prev_value) <= 1e-9 THEN 1.0
                    ELSE 0.0
                END AS is_flatline,
                from_unixtime(CAST(floor(unix_timestamp(timestamp_utc) / {bucket_seconds}) * {bucket_seconds} AS BIGINT)) AS bucket_ts
            FROM ordered
        )
        SELECT
            '{tenant_id}' AS tenant_id,
            '{vcpps_id}' AS vcpps_id,
            '{stream_id}' AS stream_id,
            '{run_id}' AS run_id,
            bucket_ts,
            process_area_id AS pa,
            asset_id AS machine,
            asset_id AS machineName,
            tag_id AS sensor,
            concat_ws('__', process_area_id, asset_id, tag_id) AS series_key,
            count(*) AS row_count,
            avg(value_numeric) AS value_mean,
            stddev_pop(value_numeric) AS value_std,
            min(value_numeric) AS value_min,
            max(value_numeric) AS value_max,
            max(value_numeric) AS latest_value,
            avg(delta_abs) AS delta_abs_mean,
            avg(is_flatline) AS flatline_ratio
        FROM enriched
        GROUP BY process_area_id, asset_id, tag_id, bucket_ts
        """
    )
    silver_long = (
        silver_long
        .withColumn("value_std", col("value_std").cast("double"))
        .fillna({"value_std": 0.0})
        .withColumn("bucket_start_utc", col("bucket_ts"))
        .withColumn("row_rate_per_hour", col("row_count") * (3600.0 / max(bucket_seconds, 1)))
        .withColumn("instability_component", col("value_std") / (spark_abs(col("value_mean")) + 1.0))
        .withColumn("range_proxy", col("value_max") - col("value_min"))
    )
    silver_long.createOrReplaceTempView("silver_long_base")

    if not event_pdf.empty:
        events = event_pdf.copy()
        events["timestamp_utc"] = pd.to_datetime(events.get("timestamp_utc", events.get("time")), utc=True, errors="coerce")
        events = events.dropna(subset=["timestamp_utc"]).copy()
        if "event_type" not in events.columns:
            events["event_type"] = ""
        if "value_string" not in events.columns:
            events["value_string"] = ""
        if "payload_json" not in events.columns:
            events["payload_json"] = ""
        events["event_category"] = events.apply(
            lambda row: _classify_event_category(
                str(row.get("event_type") or "")
                + " "
                + str(row.get("value_string") or "")
                + " "
                + str(row.get("dataset") or "")
                + " "
                + str(row.get("payload_json") or "")
            ),
            axis=1,
        )
        events["bucket_ts"] = events["timestamp_utc"].dt.floor(f"{bucket_seconds}s")
        events["pa"] = events.get("process_area_id", events.get("pa", "")).fillna("").astype(str)
        events["machine"] = events.get("asset_id", events.get("machine", "")).fillna("").astype(str)
        events_sdf = spark.createDataFrame(events[["bucket_ts", "pa", "machine", "event_category"]])
        events_sdf.createOrReplaceTempView("event_rows")

        event_bucket = spark.sql(
            """
            SELECT
                bucket_ts,
                pa,
                machine,
                SUM(CASE WHEN event_category = 'fault' THEN 1 ELSE 0 END) AS fault_event_count,
                SUM(CASE WHEN event_category = 'downtime' THEN 1 ELSE 0 END) AS downtime_event_count,
                SUM(CASE WHEN event_category = 'maintenance' THEN 1 ELSE 0 END) AS maintenance_event_count,
                SUM(CASE WHEN event_category = 'intervention' THEN 1 ELSE 0 END) AS intervention_event_count,
                SUM(CASE WHEN event_category = 'incident' THEN 1 ELSE 0 END) AS incident_event_count,
                SUM(CASE WHEN event_category = 'bp_violation' THEN 1 ELSE 0 END) AS bp_violation_count,
                SUM(CASE WHEN event_category = 'ambp_violation' THEN 1 ELSE 0 END) AS ambp_violation_count,
                COUNT(*) AS real_event_count
            FROM event_rows
            GROUP BY bucket_ts, pa, machine
            """
        )
        event_bucket.createOrReplaceTempView("event_bucket")
        silver_long = spark.sql(
            """
            SELECT
                base.*,
                coalesce(evt.fault_event_count, 0) AS fault_event_count,
                coalesce(evt.downtime_event_count, 0) AS downtime_event_count,
                coalesce(evt.maintenance_event_count, 0) AS maintenance_event_count,
                coalesce(evt.intervention_event_count, 0) AS intervention_event_count,
                coalesce(evt.incident_event_count, 0) AS incident_event_count,
                coalesce(evt.bp_violation_count, 0) AS bp_violation_count,
                coalesce(evt.ambp_violation_count, 0) AS ambp_violation_count,
                coalesce(evt.real_event_count, 0) AS real_event_count
            FROM silver_long_base base
            LEFT JOIN event_bucket evt
              ON base.bucket_ts = evt.bucket_ts
             AND base.pa = evt.pa
             AND base.machine = evt.machine
            """
        )
    else:
        silver_long = (
            silver_long
            .withColumn("fault_event_count", silver_long["row_count"] * 0)
            .withColumn("downtime_event_count", silver_long["row_count"] * 0)
            .withColumn("maintenance_event_count", silver_long["row_count"] * 0)
            .withColumn("intervention_event_count", silver_long["row_count"] * 0)
            .withColumn("incident_event_count", silver_long["row_count"] * 0)
            .withColumn("bp_violation_count", silver_long["row_count"] * 0)
            .withColumn("ambp_violation_count", silver_long["row_count"] * 0)
            .withColumn("real_event_count", silver_long["row_count"] * 0)
        )

    if not tag_limits_pdf.empty:
        limits = tag_limits_pdf.copy()
        limits["tag_id"] = limits.get("tag_id", limits.get("sensor", "")).fillna("").astype(str)
        limits["lower_limit"] = pd.to_numeric(limits.get("lower_limit"), errors="coerce")
        limits["upper_limit"] = pd.to_numeric(limits.get("upper_limit"), errors="coerce")
        limits = limits[["tag_id", "lower_limit", "upper_limit"]].dropna(subset=["tag_id"]).drop_duplicates()
        if not limits.empty:
            limits_sdf = spark.createDataFrame(limits)
            limits_sdf.createOrReplaceTempView("tag_limits")
            silver_long.createOrReplaceTempView("silver_long_with_events")
            silver_long = spark.sql(
                """
                SELECT
                    sl.*,
                    CASE
                        WHEN tl.tag_id IS NULL THEN 0
                        WHEN (tl.lower_limit IS NOT NULL AND sl.value_min < tl.lower_limit)
                          OR (tl.upper_limit IS NOT NULL AND sl.value_max > tl.upper_limit)
                        THEN 1 ELSE 0
                    END AS limit_violation_count
                FROM silver_long_with_events sl
                LEFT JOIN tag_limits tl
                  ON sl.sensor = tl.tag_id
                """
            )
        else:
            silver_long = silver_long.withColumn("limit_violation_count", silver_long["row_count"] * 0)
    else:
        silver_long = silver_long.withColumn("limit_violation_count", silver_long["row_count"] * 0)

    silver_long.createOrReplaceTempView("silver_long_rows")
    silver_wide = spark.sql(
        f"""
        SELECT
            tenant_id,
            vcpps_id,
            stream_id,
            run_id,
            bucket_ts,
            max(bucket_start_utc) AS bucket_start_utc,
            count(DISTINCT series_key) AS active_series,
            sum(row_count) * {3600.0 / max(bucket_seconds, 1)} AS throughput_proxy,
            avg(instability_component) AS instability_proxy,
            avg(range_proxy) AS range_proxy,
            avg(flatline_ratio) AS flatline_proxy,
            sum(fault_event_count) AS fault_event_count,
            sum(downtime_event_count) AS downtime_event_count,
            sum(maintenance_event_count) AS maintenance_event_count,
            sum(intervention_event_count) AS intervention_event_count,
            sum(incident_event_count) AS incident_event_count,
            sum(bp_violation_count) AS bp_violation_count,
            sum(ambp_violation_count) AS ambp_violation_count,
            sum(limit_violation_count) AS limit_violation_count,
            sum(real_event_count) AS real_event_count
        FROM silver_long_rows
        GROUP BY tenant_id, vcpps_id, stream_id, run_id, bucket_ts
        """
    )

    telemetry_for_signals = telemetry_all.copy()
    telemetry_for_signals["pa"] = telemetry_for_signals["process_area_id"]
    telemetry_for_signals["machine"] = telemetry_for_signals["asset_id"]
    telemetry_for_signals["sensor"] = telemetry_for_signals["tag_id"]
    telemetry_for_signals["time"] = pd.to_datetime(telemetry_for_signals["time"], utc=True, errors="coerce")

    throughput_info = _derive_throughput_signal(telemetry_for_signals)
    throughput_bucket = _bucketize_counter_throughput(telemetry_for_signals, throughput_info.get("signal_name"), bucket_seconds)
    quality_bucket, quality_signal_name, quality_source = _bucketize_quality_yield(telemetry_for_signals, bucket_seconds)
    dq_bucket = _bucketize_data_quality(telemetry_for_signals, bucket_seconds)

    downtime_bucket = pd.DataFrame(columns=["bucket_ts", "downtime_minutes", "downtime_source"])
    if not event_pdf.empty and "timestamp_utc" in event_pdf.columns:
        events = event_pdf.copy()
        events["timestamp_utc"] = pd.to_datetime(events["timestamp_utc"], utc=True, errors="coerce")
        events = events.dropna(subset=["timestamp_utc"]).copy()
        if not events.empty:
            if "event_type" not in events.columns:
                events["event_type"] = ""
            if "value_string" not in events.columns:
                events["value_string"] = ""
            if "payload_json" not in events.columns:
                events["payload_json"] = ""
            events["event_category"] = events.apply(
                lambda row: _classify_event_category(
                    str(row.get("event_type") or "")
                    + " "
                    + str(row.get("value_string") or "")
                    + " "
                    + str(row.get("payload_json") or "")
                ),
                axis=1,
            )
            events = events[events["event_category"] == "downtime"].copy()
            if not events.empty:
                events["bucket_ts"] = events["timestamp_utc"].dt.floor(f"{bucket_seconds}s")
                downtime_bucket = events.groupby("bucket_ts", dropna=False).size().rename("downtime_event_count").reset_index()
                downtime_bucket["downtime_minutes"] = pd.to_numeric(downtime_bucket["downtime_event_count"], errors="coerce").fillna(0.0) * (bucket_seconds / 60.0)
                downtime_bucket["downtime_source"] = "event_pulse_proxy"
                downtime_bucket = downtime_bucket[["bucket_ts", "downtime_minutes", "downtime_source"]]

    kpi_bucket = pd.DataFrame(columns=["bucket_ts"]) 
    for bucket_df in [throughput_bucket, quality_bucket, dq_bucket, downtime_bucket]:
        if bucket_df is None or bucket_df.empty:
            continue
        if kpi_bucket.empty:
            kpi_bucket = bucket_df.copy()
        else:
            kpi_bucket = kpi_bucket.merge(bucket_df, on="bucket_ts", how="outer")

    if kpi_bucket.empty:
        kpi_bucket = pd.DataFrame(columns=["bucket_ts", "throughput_units_per_hour", "quality_yield_pct", "missing_data_rate", "invalid_value_rate", "downtime_minutes"]) 

    if "throughput_units_per_hour" not in kpi_bucket.columns:
        kpi_bucket["throughput_units_per_hour"] = pd.NA
    if "quality_yield_pct" not in kpi_bucket.columns:
        kpi_bucket["quality_yield_pct"] = pd.NA
    if "missing_data_rate" not in kpi_bucket.columns:
        kpi_bucket["missing_data_rate"] = pd.NA
    if "invalid_value_rate" not in kpi_bucket.columns:
        kpi_bucket["invalid_value_rate"] = pd.NA
    if "downtime_minutes" not in kpi_bucket.columns:
        kpi_bucket["downtime_minutes"] = 0.0
    if "downtime_source" not in kpi_bucket.columns:
        kpi_bucket["downtime_source"] = "unavailable"

    kpi_bucket["throughput_signal_name"] = str(throughput_info.get("signal_name") or "")
    kpi_bucket["throughput_source"] = "real_counter_signal" if throughput_info.get("status") == "ok" else "proxy_scaled"
    kpi_bucket["throughput_is_proxy"] = 0 if throughput_info.get("status") == "ok" else 1

    kpi_bucket["quality_signal_name"] = str(quality_signal_name or "")
    kpi_bucket["quality_source"] = str(quality_source or "proxy_missing_quality_counters")
    kpi_bucket["quality_is_proxy"] = 0 if quality_source == "real_counter_yield" else 1

    kpi_bucket["throughput_units_per_hour"] = pd.to_numeric(kpi_bucket["throughput_units_per_hour"], errors="coerce")
    kpi_bucket["quality_yield_pct"] = pd.to_numeric(kpi_bucket["quality_yield_pct"], errors="coerce")
    kpi_bucket["missing_data_rate"] = pd.to_numeric(kpi_bucket["missing_data_rate"], errors="coerce")
    kpi_bucket["invalid_value_rate"] = pd.to_numeric(kpi_bucket["invalid_value_rate"], errors="coerce")
    kpi_bucket["downtime_minutes"] = pd.to_numeric(kpi_bucket["downtime_minutes"], errors="coerce").fillna(0.0)

    silver_wide.createOrReplaceTempView("silver_wide_base")
    if not kpi_bucket.empty:
        kpi_bucket["bucket_ts"] = pd.to_datetime(kpi_bucket["bucket_ts"], utc=True, errors="coerce")
        kpi_bucket = kpi_bucket.dropna(subset=["bucket_ts"]).copy()
    if not kpi_bucket.empty:
        kpi_sdf = spark.createDataFrame(kpi_bucket)
        kpi_sdf.createOrReplaceTempView("kpi_bucket")
        silver_wide = spark.sql(
            """
            SELECT
                base.*,
                kpi.throughput_units_per_hour,
                kpi.throughput_signal_name,
                kpi.throughput_source,
                kpi.throughput_is_proxy,
                kpi.quality_yield_pct,
                kpi.quality_signal_name,
                kpi.quality_source,
                kpi.quality_is_proxy,
                kpi.missing_data_rate,
                kpi.invalid_value_rate,
                kpi.downtime_minutes,
                kpi.downtime_source
            FROM silver_wide_base base
            LEFT JOIN kpi_bucket kpi
              ON base.bucket_ts = kpi.bucket_ts
            """
        )
    else:
        from pyspark.sql.functions import lit  # type: ignore

        silver_wide = (
            silver_wide
            .withColumn("throughput_units_per_hour", silver_wide["throughput_proxy"])
            .withColumn("throughput_signal_name", lit(""))
            .withColumn("throughput_source", lit("proxy_scaled"))
            .withColumn("throughput_is_proxy", lit(1))
            .withColumn("quality_yield_pct", lit(95.0))
            .withColumn("quality_signal_name", lit(""))
            .withColumn("quality_source", lit("proxy_missing_quality_counters"))
            .withColumn("quality_is_proxy", lit(1))
            .withColumn("missing_data_rate", lit(0.0))
            .withColumn("invalid_value_rate", lit(0.0))
            .withColumn("downtime_minutes", lit(0.0))
            .withColumn("downtime_source", lit("unavailable"))
        )

    silver_wide.createOrReplaceTempView("silver_wide_rows")
    gold = spark.sql(
        """
        SELECT
            *,
            instability_proxy AS anomaly_density_proxy,
            CASE
                WHEN max(active_series) OVER() = 0 THEN 0.0
                ELSE greatest(0.0, least(1.0, 1.0 - (active_series / max(active_series) OVER())))
            END AS sensor_failures_proxy,
            CASE
                WHEN fault_event_count + incident_event_count + bp_violation_count + ambp_violation_count + downtime_event_count + limit_violation_count > 0
                THEN 1 ELSE 0
            END AS anomaly_truth_flag,
            CASE
                WHEN maintenance_event_count + intervention_event_count + downtime_event_count + fault_event_count > 0
                THEN 1 ELSE 0
            END AS maintenance_truth_flag
        FROM silver_wide_rows
        """
    )
    gold.createOrReplaceTempView("gold_pre")

    gold = spark.sql(
        """
        SELECT
            *,
            CASE
                WHEN (max(anomaly_density_proxy) OVER() - min(anomaly_density_proxy) OVER()) = 0 THEN 0.0
                ELSE (anomaly_density_proxy - min(anomaly_density_proxy) OVER()) / (max(anomaly_density_proxy) OVER() - min(anomaly_density_proxy) OVER())
            END AS anomaly_density_proxy_norm,
            CASE
                WHEN (max(instability_proxy) OVER() - min(instability_proxy) OVER()) = 0 THEN 0.0
                ELSE (instability_proxy - min(instability_proxy) OVER()) / (max(instability_proxy) OVER() - min(instability_proxy) OVER())
            END AS instability_proxy_norm,
            CASE
                WHEN (max(sensor_failures_proxy) OVER() - min(sensor_failures_proxy) OVER()) = 0 THEN 0.0
                ELSE (sensor_failures_proxy - min(sensor_failures_proxy) OVER()) / (max(sensor_failures_proxy) OVER() - min(sensor_failures_proxy) OVER())
            END AS sensor_failures_proxy_norm
        FROM gold_pre
        """
    )
    gold = gold.withColumn(
        "dqi",
        gold["anomaly_density_proxy_norm"] * 0.34 + gold["instability_proxy_norm"] * 0.33 + gold["sensor_failures_proxy_norm"] * 0.33,
    )
    gold.createOrReplaceTempView("gold_base")

    gold = spark.sql(
        """
        SELECT
            *,
            CASE
                WHEN dqi <= percentile_approx(dqi, 0.5) OVER() THEN 'GOOD'
                WHEN dqi >= percentile_approx(dqi, 0.8) OVER() THEN 'DEGRADED'
                ELSE 'TRANSIENT'
            END AS regime,
            CASE
                WHEN (
                    fault_event_count + incident_event_count + bp_violation_count + ambp_violation_count + downtime_event_count + limit_violation_count
                ) > 0 THEN 1
                WHEN (
                    dqi >= percentile_approx(dqi, 0.8) OVER()
                    OR instability_proxy >= percentile_approx(instability_proxy, 0.8) OVER()
                    OR flatline_proxy >= percentile_approx(flatline_proxy, 0.8) OVER()
                ) THEN 1
                ELSE 0
            END AS anomaly_label,
            'derived_operational_labels' AS anomaly_label_mode,
            CASE
                WHEN (
                    maintenance_event_count + intervention_event_count + downtime_event_count + fault_event_count
                ) > 0 THEN 1
                WHEN (
                    instability_proxy >= percentile_approx(instability_proxy, 0.85) OVER()
                    OR flatline_proxy >= percentile_approx(flatline_proxy, 0.85) OVER()
                    OR sensor_failures_proxy >= percentile_approx(sensor_failures_proxy, 0.85) OVER()
                ) THEN 1
                ELSE 0
            END AS pdm_label,
            'derived_operational_labels' AS pdm_label_mode,
            anomaly_truth_flag AS fault_flag,
            CASE WHEN maintenance_event_count > 0 THEN 1 ELSE 0 END AS maintenance_event,
            CASE WHEN intervention_event_count > 0 THEN 1 ELSE 0 END AS intervention_event,
            CASE WHEN downtime_event_count > 0 THEN 1 ELSE 0 END AS downtime_event,
            CASE WHEN incident_event_count > 0 THEN 1 ELSE 0 END AS incident_flag,
            CASE WHEN bp_violation_count > 0 THEN 1 ELSE 0 END AS bp_violation_flag,
            CASE WHEN ambp_violation_count > 0 THEN 1 ELSE 0 END AS ambp_violation_flag,
            CASE WHEN throughput_is_proxy = 1 THEN throughput_proxy ELSE coalesce(throughput_units_per_hour, throughput_proxy) END AS throughput_kpi_units_per_hour,
            coalesce(quality_yield_pct, 100.0 - (missing_data_rate * 100.0)) AS quality_yield_kpi,
            coalesce(downtime_minutes, 0.0) AS downtime_kpi_minutes,
            CASE WHEN (maintenance_truth_flag = 1 OR pdm_label = 1) THEN 1 ELSE 0 END AS maintenance_risk_flag,
            (
                coalesce(instability_proxy, 0.0) * 0.35
                + coalesce(sensor_failures_proxy, 0.0) * 0.20
                + CASE WHEN maintenance_truth_flag = 1 THEN 0.25 ELSE 0.0 END
                + CASE WHEN downtime_event_count > 0 THEN 0.20 ELSE 0.0 END
            ) AS maintenance_risk_score,
            CASE WHEN throughput_is_proxy = 1 THEN 'proxy_telemetry_density' ELSE 'real_counter_signal' END AS throughput_kpi_source,
            CASE WHEN quality_is_proxy = 1 THEN quality_source ELSE 'real_counter_yield' END AS quality_kpi_source,
            coalesce(downtime_source, 'event_pulse_proxy') AS downtime_kpi_source,
            concat_ws('|',
                concat('throughput:', coalesce(throughput_signal_name, '')),
                concat('quality:', coalesce(quality_signal_name, '')),
                concat('events:fault=', cast(fault_event_count as string), ',maint=', cast(maintenance_event_count as string), ',down=', cast(downtime_event_count as string))
            ) AS kpi_traceability,
            'A-1-Descriptive-RegimeConditioned-LiveInflux' AS modeling_type_id,
            '2.2.2-live-spark' AS schema_version,
            0.34 AS dqi_weight_w1_anomaly_density,
            0.33 AS dqi_weight_w2_instability,
            0.33 AS dqi_weight_w3_sensor_failures
        FROM gold_base
        """
    )

    silver_long_pdf = silver_long.toPandas()
    silver_wide_pdf = silver_wide.toPandas()
    gold_pdf = gold.toPandas()

    dq_report = {
        "status": "ok",
        "window_seconds": float(window_seconds),
        "throughput_signal": str(throughput_info.get("signal_name") or ""),
        "throughput_signal_status": str(throughput_info.get("status") or "unavailable"),
        "throughput_signal_note": str(throughput_info.get("note") or ""),
        "produced_units_total": float(throughput_info.get("produced_units_total") or 0.0),
        "counter_resets": int(throughput_info.get("counter_resets") or 0),
        "missing_data_rate_mean": float(pd.to_numeric(silver_wide_pdf.get("missing_data_rate"), errors="coerce").fillna(0.0).mean()) if not silver_wide_pdf.empty else 1.0,
        "invalid_value_rate_mean": float(pd.to_numeric(silver_wide_pdf.get("invalid_value_rate"), errors="coerce").fillna(0.0).mean()) if not silver_wide_pdf.empty else 1.0,
        "flatline_ratio_mean": float(pd.to_numeric(silver_long_pdf.get("flatline_ratio"), errors="coerce").fillna(0.0).mean()) if not silver_long_pdf.empty else 0.0,
        "limit_violations_total": int(pd.to_numeric(silver_long_pdf.get("limit_violation_count"), errors="coerce").fillna(0.0).sum()) if not silver_long_pdf.empty else 0,
        "event_counts_total": int(pd.to_numeric(silver_wide_pdf.get("real_event_count"), errors="coerce").fillna(0.0).sum()) if not silver_wide_pdf.empty else 0,
    }
    return silver_long_pdf, silver_wide_pdf, gold_pdf, dq_report


def main() -> None:
    parser = argparse.ArgumentParser(description="Spark Bronze/Silver/Gold materialization aligned to client addenda.")
    parser.add_argument("--vcpps-id", required=True, help="vCPPS identifier to materialize.")
    parser.add_argument("--tenant-id", required=True, help="Tenant identifier.")
    parser.add_argument("--stream-id", required=True, help="Stream identifier.")
    parser.add_argument("--hours", type=int, default=72, help="Lookback window in hours (used when start/end are omitted).")
    parser.add_argument("--start-time", default=None, help="Explicit UTC/ISO start time.")
    parser.add_argument("--end-time", default=None, help="Explicit UTC/ISO end time.")
    parser.add_argument("--sku-mode", default="single", choices=["single", "family", "all"], help="SKU scoping mode.")
    parser.add_argument("--sku-values", default="", help="Comma-separated SKU values for scope.")
    parser.add_argument("--user-id", default="", help="Optional user scope.")
    parser.add_argument("--user-type", default="", help="Optional user type/role scope.")
    parser.add_argument("--strict-scope", default="true", choices=["true", "false"], help="Whether scope mismatches hard-fail dataset materialization.")
    parser.add_argument("--run-id", default=None, help="Optional explicit run id.")
    parser.add_argument("--extraction-mode", default="incremental", choices=["incremental", "snapshot", "backfill"])
    parser.add_argument("--output-root", default=str(REPO_ROOT / "backend" / "runtime_data" / "lakehouse"), help="Base output path.")
    parser.add_argument("--source", default="both", choices=["influx", "mongo", "both"], help="Sources to ingest.")
    parser.add_argument("--machine-ids", default="", help="Comma-separated machine ids. Empty reads every machine in the window.")
    parser.add_argument(
        "--resume-from-slice",
        type=int,
        default=-1,
        help="Timescale partition index to continue from. -1 = auto from disk checkpoint when fingerprint matches.",
    )
    parser.add_argument(
        "--checkpoint-dir",
        default="",
        help="Optional override root for run_compute read checkpoints (sets RUN_COMPUTE_CHECKPOINT_ROOT).",
    )
    args = parser.parse_args()
    if str(args.checkpoint_dir or "").strip():
        os.environ["RUN_COMPUTE_CHECKPOINT_ROOT"] = str(args.checkpoint_dir).strip()

    backend_env = REPO_ROOT / "backend" / ".env"
    load_dotenv(backend_env, override=False)

    run_id = args.run_id or _run_id(args.vcpps_id)
    started_at = time.time()
    execution_time = datetime.now(timezone.utc)

    explicit_start = _parse_optional_time(args.start_time)
    explicit_end = _parse_optional_time(args.end_time)
    if explicit_end is None:
        explicit_end = execution_time
    if explicit_start is None:
        explicit_start = explicit_end - timedelta(hours=int(args.hours))
    if explicit_start >= explicit_end:
        raise RuntimeError("start_time must be strictly earlier than end_time.")

    scope_start = explicit_start
    scope_end = explicit_end
    sku_values = _parse_list_arg(args.sku_values)
    strict_scope = str(args.strict_scope).strip().lower() == "true"
    schema_version = os.getenv("BRONZE_SCHEMA_VERSION", "2.2.2")
    ingest_time_utc = execution_time.isoformat()

    output_root = Path(args.output_root)
    bronze_root = output_root / "bronze"
    silver_root = output_root / "silver"
    gold_root = output_root / "gold"
    metadata_root = output_root / "job_metadata" / f"run_id={_safe_slug(run_id)}"
    metadata_root.mkdir(parents=True, exist_ok=True)
    manifest_path = metadata_root / "manifest.json"
    validation_path = metadata_root / "validation_report.json"
    if manifest_path.exists():
        raise RuntimeError(f"Manifest already exists for run_id={run_id}; manifest immutability prevents overwrite.")

    watermarks_path = output_root / "_watermarks.json"
    prior_watermarks = _load_watermarks(watermarks_path)

    spark = None
    if not _use_pandas_local_engine():
        try:
            spark = _require_spark("taaib-bronze-silver-gold-materialization")
        except Exception as exc:
            if not _allow_windows_pandas_fallback():
                raise
            print(
                json.dumps(
                    {
                        "level": "warning",
                        "message": "Spark initialization failed; falling back to pandas engine for local Windows materialization.",
                        "detail": str(exc),
                    }
                ),
                file=sys.stderr,
            )
            spark = None

    try:
        dataset_frames: Dict[str, pd.DataFrame] = {}
        dataset_reports: Dict[str, Dict[str, Any]] = {}
        scope_reports: Dict[str, Dict[str, Any]] = {}

        if args.source in {"influx", "both"}:
            backend = telemetry_backend()
            influx_client = None
            influx_err = None
            # Event tables are not the analytical dataset. A Timescale run does not open them.
            if influx_event_tables_allowed(is_timescale_configured()):
                influx_client, influx_err = _get_influx_client()
                if influx_client is None and backend != "timescale":
                    raise RuntimeError(f"Telemetry unavailable: {influx_err}")
            else:
                influx_client, influx_err = None, "skipped_timescale_contract"

            for dataset_name, env_key in INFLUX_DATASET_TABLES.items():
                table_name = os.getenv(env_key, INFLUX_DATASET_DEFAULTS[dataset_name])
                raw_df = pd.DataFrame()
                raw_err: Optional[str] = None
                meta: Dict[str, Any] = {}

                if dataset_name == "bronze_influx_telemetry_long" and is_timescale_configured():
                    machine_scope = _parse_list_arg(getattr(args, "machine_ids", ""))
                    # -1 = auto-resume from a matching disk checkpoint after the
                    # batched reader knows the final machine list / fingerprint.
                    resume_arg = (
                        int(args.resume_from_slice)
                        if int(args.resume_from_slice) >= 0
                        else None
                    )
                    raw_df, meta = query_sensor_telemetry_batched(
                        args.vcpps_id,
                        tenant_hint=args.tenant_id,
                        time_window_start_utc=scope_start.isoformat(),
                        time_window_end_utc=scope_end.isoformat(),
                        machine_ids=machine_scope,
                        run_id=run_id,
                        resume_from_slice_index=resume_arg,
                        enable_checkpoint=True,
                    )
                    if raw_df is None:
                        raw_err = str(meta.get("detail") or "timescale_query_failed")
                        raw_df = pd.DataFrame()
                    table_name = str(meta.get("schema") or "timescale.sensor_telemetry")
                elif not influx_event_tables_allowed(is_timescale_configured()):
                    dataset_reports[dataset_name] = {
                        "status": "skipped",
                        "table": table_name,
                        "reason": "Timescale is the telemetry contract. This Influx table is not part of the analytical dataset.",
                        "rows": 0,
                    }
                    dataset_frames[dataset_name] = pd.DataFrame()
                    continue
                else:
                    if influx_client is None:
                        raw_err = influx_err or "influx_unavailable_for_optional_dataset"
                    else:
                        raw_df, raw_err = _query_influx_table(
                            influx_client,
                            table_name=table_name,
                            vcpps_id=args.vcpps_id,
                            start_ts=scope_start,
                            end_ts=scope_end,
                        )

                if raw_err:
                    err_report: Dict[str, Any] = {
                        "status": "query_error",
                        "table": table_name,
                        "error": raw_err,
                        "rows": 0,
                    }
                    if dataset_name == "bronze_influx_telemetry_long" and meta:
                        err_report["failed_slice_index"] = meta.get("failedSliceIndex")
                        err_report["resume_from_slice_index"] = meta.get("resumeFromSliceIndex")
                        err_report["next_slice_index"] = meta.get("nextSliceIndex")
                        err_report["read_fingerprint"] = meta.get("readFingerprint")
                    dataset_reports[dataset_name] = err_report
                    dataset_frames[dataset_name] = pd.DataFrame()
                    continue

                scoped_df, scope_report = _apply_scope_validation(
                    raw_df,
                    dataset_name=dataset_name,
                    start_ts=scope_start,
                    end_ts=scope_end,
                    tenant_id=args.tenant_id,
                    vcpps_id=args.vcpps_id,
                    stream_id=args.stream_id,
                    sku_mode=args.sku_mode,
                    sku_values=sku_values,
                    user_id=args.user_id,
                    user_type=args.user_type,
                    strict_scope=strict_scope,
                    require_vcpps_col=True,
                )
                scope_reports[dataset_name] = scope_report
                if dataset_name == "bronze_influx_telemetry_long" and scoped_df.empty:
                    raise RuntimeError(f"no_rows_after_scope_validation: {scope_report.get('status')}")

                normalized = _normalize_influx_dataset(
                    scoped_df,
                    dataset_name=dataset_name,
                    tenant_id=args.tenant_id,
                    vcpps_id=args.vcpps_id,
                    stream_id=args.stream_id,
                    run_id=run_id,
                    ingest_time_utc=ingest_time_utc,
                    schema_version=schema_version,
                )
                dataset_frames[dataset_name] = normalized
                report = {
                    "status": "ok",
                    "table": table_name,
                    "rows_raw": int(len(raw_df)),
                    "rows_scoped": int(len(scoped_df)),
                    "rows": int(len(normalized)),
                    "scope_status": scope_report.get("status"),
                    "backend": "timescale" if dataset_name == "bronze_influx_telemetry_long" and is_timescale_configured() else "influx",
                    "machine_batch_count": meta.get("machineBatchCount") if dataset_name == "bronze_influx_telemetry_long" else None,
                    "machine_count": meta.get("machineCount") if dataset_name == "bronze_influx_telemetry_long" else None,
                    "signal_types": meta.get("signalTypes") if dataset_name == "bronze_influx_telemetry_long" else None,
                }
                if dataset_name == "bronze_influx_telemetry_long" and meta:
                    report["resume_from_slice_index"] = meta.get("resumeFromSliceIndex")
                    report["resumed_slices"] = meta.get("resumedSlices")
                    report["time_partition_count"] = meta.get("timePartitionCount")
                    report["read_fingerprint"] = meta.get("readFingerprint")
                dataset_reports[dataset_name] = report

        if args.source in {"mongo", "both"}:
            for dataset_name, env_key in MONGO_DATASET_COLLECTIONS.items():
                collection_name = os.getenv(env_key, MONGO_DATASET_DEFAULTS[dataset_name])
                raw_df, raw_err = _load_mongo_raw_rows(
                    collection_name=collection_name,
                    vcpps_id=args.vcpps_id,
                    tenant_id=args.tenant_id,
                    stream_id=args.stream_id,
                    sku_values=sku_values,
                    user_id=args.user_id,
                    user_type=args.user_type,
                    start_ts=scope_start,
                    end_ts=scope_end,
                )
                if raw_err and raw_err != "missing_collection":
                    dataset_reports[dataset_name] = {
                        "status": "query_error",
                        "collection": collection_name,
                        "error": raw_err,
                        "rows": 0,
                    }
                    dataset_frames[dataset_name] = pd.DataFrame()
                    continue
                if raw_err == "missing_collection":
                    dataset_reports[dataset_name] = {
                        "status": "missing_collection",
                        "collection": collection_name,
                        "rows": 0,
                    }
                    dataset_frames[dataset_name] = pd.DataFrame()
                    continue

                scoped_df, scope_report = _apply_scope_validation(
                    raw_df,
                    dataset_name=dataset_name,
                    start_ts=scope_start,
                    end_ts=scope_end,
                    tenant_id=args.tenant_id,
                    vcpps_id=args.vcpps_id,
                    stream_id=args.stream_id,
                    sku_mode=args.sku_mode,
                    sku_values=sku_values,
                    user_id=args.user_id,
                    user_type=args.user_type,
                    strict_scope=False,
                    require_vcpps_col=False,
                )
                scope_reports[dataset_name] = scope_report

                normalized = _normalize_mongo_dataset(
                    scoped_df,
                    dataset_name=dataset_name,
                    tenant_id=args.tenant_id,
                    vcpps_id=args.vcpps_id,
                    stream_id=args.stream_id,
                    run_id=run_id,
                    ingest_time_utc=ingest_time_utc,
                    schema_version=schema_version,
                )
                dataset_frames[dataset_name] = normalized
                dataset_reports[dataset_name] = {
                    "status": "ok",
                    "collection": collection_name,
                    "rows_raw": int(len(raw_df)),
                    "rows_scoped": int(len(scoped_df)),
                    "rows": int(len(normalized)),
                    "scope_status": scope_report.get("status"),
                }

        manifest_rows: List[Dict[str, Any]] = []
        validation_report: Dict[str, Any] = {"scope_validation": scope_reports}

        for dataset_name, frame in sorted(dataset_frames.items()):
            if frame.empty:
                validation_report[dataset_name] = {"status": "empty_dataset", "missing_columns": []}
                manifest_rows.append(
                    {
                        "run_id": run_id,
                        "tenant_id": args.tenant_id,
                        "vcpps_id": args.vcpps_id,
                        "stream_id": args.stream_id,
                        "dataset_name": dataset_name,
                        "source_system": "influxdb3" if dataset_name.startswith("bronze_influx") else "mongodb",
                        "extraction_mode": args.extraction_mode,
                        "time_range_start": scope_start.isoformat(),
                        "time_range_end": scope_end.isoformat(),
                        "watermark_before": prior_watermarks.get(_watermark_key(args.tenant_id, args.stream_id, dataset_name)),
                        "watermark_after": None,
                        "row_count": 0,
                        "min_timestamp": None,
                        "max_timestamp": None,
                        "schema_version": schema_version,
                        "file_paths_written": [],
                        "validation_status": "empty_dataset",
                        "validation_details": {"status": "empty_dataset", "missing_columns": []},
                        "execution_timestamp": execution_time.isoformat(),
                        "job_duration_seconds": 0.0,
                    }
                )
                continue

            validation = _validate_required_columns(frame, REQUIRED_BRONZE_COLUMNS)
            validation_report[dataset_name] = validation

            sdf = spark.createDataFrame(frame) if spark is not None else None
            paths = _write_partitioned_parquet(sdf, output_root=bronze_root, pandas_frame=frame)
            min_ts = _max_timestamp_iso(frame, "timestamp_utc") or _max_timestamp_iso(frame, "updatedAt")
            max_ts = _max_timestamp_iso(frame, "timestamp_utc") or _max_timestamp_iso(frame, "updatedAt")
            manifest_rows.append(
                {
                    "run_id": run_id,
                    "tenant_id": args.tenant_id,
                    "vcpps_id": args.vcpps_id,
                    "stream_id": args.stream_id,
                    "dataset_name": dataset_name,
                    "source_system": "influxdb3" if dataset_name.startswith("bronze_influx") else "mongodb",
                    "extraction_mode": args.extraction_mode,
                    "time_range_start": scope_start.isoformat(),
                    "time_range_end": scope_end.isoformat(),
                    "watermark_before": prior_watermarks.get(_watermark_key(args.tenant_id, args.stream_id, dataset_name)),
                    "watermark_after": max_ts,
                    "row_count": int(len(frame)),
                    "min_timestamp": min_ts,
                    "max_timestamp": max_ts,
                    "schema_version": schema_version,
                    "file_paths_written": paths,
                    "validation_status": validation["status"],
                    "validation_details": validation,
                    "execution_timestamp": execution_time.isoformat(),
                    "job_duration_seconds": 0.0,
                }
            )

        telemetry_pdf = dataset_frames.get("bronze_influx_telemetry_long", pd.DataFrame())
        if telemetry_pdf.empty:
            raise RuntimeError(
                "No telemetry rows available for Spark materialization after scoped extraction. "
                "Verify Influx source readiness, vCPPS scope, and time window."
            )

        event_frames = [
            dataset_frames.get("bronze_influx_faults_events", pd.DataFrame()),
            dataset_frames.get("bronze_influx_states", pd.DataFrame()),
            dataset_frames.get("bronze_influx_bp_ambp_observations", pd.DataFrame()),
            dataset_frames.get("bronze_mongo_events_log", pd.DataFrame()),
        ]
        event_pdf = (
            pd.concat([df for df in event_frames if isinstance(df, pd.DataFrame) and not df.empty], ignore_index=True)
            if any(isinstance(df, pd.DataFrame) and not df.empty for df in event_frames)
            else pd.DataFrame()
        )
        tag_limits_pdf = dataset_frames.get("bronze_mongo_tag_dictionary", pd.DataFrame())

        bucket_seconds = max(int(os.getenv("RUN_COMPUTE_BUCKET_SECONDS", "300")), 1)
        window_seconds = max(1.0, float((scope_end - scope_start).total_seconds()))
        silver_long_pdf, silver_wide_pdf, gold_pdf, silver_dq_report = _build_silver_gold(
            spark,
            run_id=run_id,
            tenant_id=args.tenant_id,
            vcpps_id=args.vcpps_id,
            stream_id=args.stream_id,
            telemetry_pdf=telemetry_pdf,
            event_pdf=event_pdf,
            tag_limits_pdf=tag_limits_pdf,
            bucket_seconds=bucket_seconds,
            window_seconds=window_seconds,
        )

        validation_report["silver_data_quality"] = silver_dq_report

        for dataset_name, frame, root, required in [
            ("silver_long", silver_long_pdf, silver_root, REQUIRED_SILVER_LONG_COLUMNS),
            ("silver_wide", silver_wide_pdf, silver_root, REQUIRED_SILVER_WIDE_COLUMNS),
            ("gold_model_ready", gold_pdf, gold_root, REQUIRED_GOLD_COLUMNS),
        ]:
            validation = _validate_required_columns(frame, required)
            validation_report[dataset_name] = validation
            if frame.empty:
                manifest_rows.append(
                    {
                        "run_id": run_id,
                        "tenant_id": args.tenant_id,
                        "vcpps_id": args.vcpps_id,
                        "stream_id": args.stream_id,
                        "dataset_name": dataset_name,
                        "source_system": "spark",
                        "extraction_mode": args.extraction_mode,
                        "time_range_start": scope_start.isoformat(),
                        "time_range_end": scope_end.isoformat(),
                        "watermark_before": prior_watermarks.get(_watermark_key(args.tenant_id, args.stream_id, dataset_name)),
                        "watermark_after": None,
                        "row_count": 0,
                        "min_timestamp": None,
                        "max_timestamp": None,
                        "schema_version": schema_version,
                        "file_paths_written": [],
                        "validation_status": "empty_dataset",
                        "validation_details": validation,
                        "execution_timestamp": execution_time.isoformat(),
                        "job_duration_seconds": 0.0,
                    }
                )
                continue

            frame = frame.copy()
            frame["tenant_id"] = args.tenant_id
            frame["vcpps_id"] = args.vcpps_id
            frame["stream_id"] = args.stream_id
            frame["source"] = "spark"
            frame["dataset"] = dataset_name
            if "bucket_ts" in frame.columns:
                frame["bucket_ts"] = pd.to_datetime(frame["bucket_ts"], utc=True, errors="coerce")
                frame["date"] = frame["bucket_ts"].dt.date.astype(str)
            else:
                frame["date"] = execution_time.date().isoformat()

            sdf = spark.createDataFrame(frame) if spark is not None else None
            paths = _write_partitioned_parquet(sdf, output_root=root, pandas_frame=frame)
            min_ts = _max_timestamp_iso(frame, "bucket_ts")
            max_ts = _max_timestamp_iso(frame, "bucket_ts")
            manifest_rows.append(
                {
                    "run_id": run_id,
                    "tenant_id": args.tenant_id,
                    "vcpps_id": args.vcpps_id,
                    "stream_id": args.stream_id,
                    "dataset_name": dataset_name,
                    "source_system": "spark",
                    "extraction_mode": args.extraction_mode,
                    "time_range_start": scope_start.isoformat(),
                    "time_range_end": scope_end.isoformat(),
                    "watermark_before": prior_watermarks.get(_watermark_key(args.tenant_id, args.stream_id, dataset_name)),
                    "watermark_after": max_ts,
                    "row_count": int(len(frame)),
                    "min_timestamp": min_ts,
                    "max_timestamp": max_ts,
                    "schema_version": schema_version,
                    "file_paths_written": paths,
                    "validation_status": validation["status"],
                    "validation_details": validation,
                    "execution_timestamp": execution_time.isoformat(),
                    "job_duration_seconds": 0.0,
                }
            )

        elapsed = float(time.time() - started_at)
        for row in manifest_rows:
            row["job_duration_seconds"] = round(elapsed, 3)

        manifest = {
            "run_id": run_id,
            "tenant_id": args.tenant_id,
            "vcpps_id": args.vcpps_id,
            "stream_id": args.stream_id,
            "engine": "pandas_windows" if spark is None else "spark",
            "extraction_mode": args.extraction_mode,
            "time_range_start": scope_start.isoformat(),
            "time_range_end": scope_end.isoformat(),
            "execution_timestamp": execution_time.isoformat(),
            "job_duration_seconds": round(elapsed, 3),
            "scope_contract": {
                "tenant_id": args.tenant_id,
                "vcpps_id": args.vcpps_id,
                "stream_id": args.stream_id,
                "sku_mode": args.sku_mode,
                "sku_values": sku_values,
                "user_id": args.user_id,
                "user_type": args.user_type,
                "start_time": scope_start.isoformat(),
                "end_time": scope_end.isoformat(),
                "strict_scope": bool(strict_scope),
            },
            "datasets": manifest_rows,
            "dataset_reports": dataset_reports,
            "paths": {
                "bronze": str(bronze_root),
                "silver": str(silver_root),
                "gold": str(gold_root),
                "validation_report": str(validation_path),
                "manifest": str(manifest_path),
                "watermarks": str(watermarks_path),
            },
        }

        # Persist validation + immutable manifest before watermark advancement.
        validation_path.write_text(json.dumps(validation_report, indent=2), encoding="utf-8")
        manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

        # Watermark advancement (non-negotiable): only after write + validation + manifest persist.
        updated = dict(prior_watermarks)
        for row in manifest_rows:
            if row["validation_status"] not in {"ok"}:
                continue
            watermark_after = row.get("watermark_after")
            if not watermark_after:
                continue
            key = _watermark_key(str(row["tenant_id"]), str(row["stream_id"]), str(row["dataset_name"]))
            updated[key] = watermark_after
        _save_watermarks(watermarks_path, updated)

        print(
            json.dumps(
                {
                    "run_id": run_id,
                    "status": "ok",
                    "output_root": str(output_root),
                    "manifest": str(manifest_path),
                    "validation_report": str(validation_path),
                    "watermarks": str(watermarks_path),
                },
                indent=2,
            )
        )
    finally:
        if spark is not None:
            spark.stop()


if __name__ == "__main__":
    main()
