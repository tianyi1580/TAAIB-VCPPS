from __future__ import annotations

import json
import logging
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

import pandas as pd

from .parquet_io import write_parquet

logger = logging.getLogger(__name__)

_RUNTIME_ROOT = Path(__file__).resolve().parents[1] / "runtime_data" / "run_layers"
_WATERMARK_PATH = _RUNTIME_ROOT / "_watermarks.json"

_DATASET_CONTRACTS: Dict[str, List[str]] = {
    "bronze": ["tenant_id", "vcpps_id", "stream_id", "run_id", "timestamp_utc", "pa", "machine", "sensor", "value"],
    "silver_long": ["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts", "series_key", "row_count", "value_mean"],
    "silver_wide": ["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts", "throughput_proxy", "instability_proxy"],
    "gold_model_ready": ["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts", "dqi", "regime"],
}

_EVENT_CATEGORY_TO_COUNT = {
    "fault": "fault_event_count",
    "downtime": "downtime_event_count",
    "maintenance": "maintenance_event_count",
    "intervention": "intervention_event_count",
    "incident": "incident_event_count",
    "bp_violation": "bp_violation_count",
    "ambp_violation": "ambp_violation_count",
    "state": "state_event_count",
    "plc_exec": "plc_exec_event_count",
    "event": "generic_event_count",
}

_ANOMALY_SIGNAL_COLUMNS = [
    "fault_event_count",
    "incident_event_count",
    "bp_violation_count",
    "ambp_violation_count",
    "downtime_event_count",
    "limit_violation_count",
]
_PDM_SIGNAL_COLUMNS = ["maintenance_event_count", "downtime_event_count", "intervention_event_count", "fault_event_count"]


def _series_key(row: pd.Series) -> str:
    pa = str(row.get("pa") or "unknown-pa").strip().replace(" ", "_")
    machine = str(row.get("machine") or "unknown-machine").strip().replace(" ", "_")
    sensor = str(row.get("sensor") or "unknown-sensor").strip().replace(" ", "_")
    return f"{pa}__{machine}__{sensor}"


def _safe_slug(value: str) -> str:
    return "".join(ch if ch.isalnum() or ch in {"-", "_"} else "-" for ch in (value or "")).strip("-_") or "unknown"


def _normalize_token(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())


def _validate_required_columns(df: pd.DataFrame, required: List[str]) -> Dict[str, Any]:
    missing = [col for col in required if col not in df.columns]
    return {"status": "ok" if not missing else "missing_columns", "missing_columns": missing}


def _max_timestamp_iso(df: pd.DataFrame, column: str) -> str | None:
    if column not in df.columns or df.empty:
        return None
    ts = pd.to_datetime(df[column], utc=True, errors="coerce").max()
    if pd.isna(ts):
        return None
    return ts.isoformat()


def _load_watermarks() -> Dict[str, str]:
    if not _WATERMARK_PATH.exists():
        return {}
    try:
        payload = json.loads(_WATERMARK_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}
    return payload if isinstance(payload, dict) else {}


def _save_watermarks(payload: Dict[str, str]) -> None:
    _WATERMARK_PATH.parent.mkdir(parents=True, exist_ok=True)
    _WATERMARK_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def build_bronze_frame(
    source_df: pd.DataFrame,
    *,
    run_id: str,
    tenant: str,
    vcpps: str,
    stream: str,
    horizon: str,
    modeling_type: str,
    sku_mode: str,
    sku_values: List[str],
    user_id: str,
    user_type: str,
    goal_ids: List[str],
) -> pd.DataFrame:
    bronze = source_df.copy()
    bronze["timestamp_utc"] = pd.to_datetime(bronze["time"], utc=True, errors="coerce")
    bronze["value"] = pd.to_numeric(bronze["value"], errors="coerce")
    bronze = bronze.dropna(subset=["timestamp_utc", "pa", "machine", "sensor", "value"]).sort_values("timestamp_utc")
    bronze["tenant_id"] = tenant
    bronze["vcpps_id"] = vcpps
    bronze["stream_id"] = stream
    bronze["run_id"] = run_id
    bronze["source"] = "timescale_sensor" if str(os.getenv("TIMESCALE_HOST") or "").strip() else "influx_sensor"
    bronze["dataset"] = "sensor_telemetry" if str(os.getenv("TIMESCALE_HOST") or "").strip() else "iox.sensor"
    bronze["modeling_type_id"] = modeling_type or "A-1-Descriptive-RegimeConditioned-LiveInflux"
    bronze["horizon"] = str(horizon or "")
    bronze["sku_mode"] = str(sku_mode or "")
    bronze["sku_values"] = ",".join([str(item) for item in sku_values if str(item).strip()])
    bronze["context_user_id"] = str(user_id or "")
    bronze["context_user_type"] = str(user_type or "")
    bronze["goal_ids"] = ",".join([str(item) for item in goal_ids if str(item).strip()])
    bronze["date"] = bronze["timestamp_utc"].dt.date.astype(str)
    bronze["series_key"] = bronze.apply(_series_key, axis=1)
    bronze["ingest_time_utc"] = pd.Timestamp.now(tz="UTC").isoformat()
    return bronze[
        [
            "tenant_id",
            "vcpps_id",
            "stream_id",
            "run_id",
            "source",
            "dataset",
            "date",
            "modeling_type_id",
            "horizon",
            "sku_mode",
            "sku_values",
            "context_user_id",
            "context_user_type",
            "goal_ids",
            "timestamp_utc",
            "pa",
            "machine",
            "machineName",
            "sensor",
            "series_key",
            "value",
            "activeSku",
            "userId",
            "ingest_time_utc",
        ]
    ]


def _prepare_event_counts(
    event_frame: pd.DataFrame,
    *,
    bucket_seconds: int,
) -> pd.DataFrame:
    if event_frame.empty:
        return pd.DataFrame()

    events = event_frame.copy()
    required = {"tenant_id", "vcpps_id", "stream_id", "run_id", "event_time", "pa", "machine", "event_category"}
    if not required.issubset(events.columns):
        return pd.DataFrame()

    events["event_time"] = pd.to_datetime(events["event_time"], utc=True, errors="coerce")
    events = events.dropna(subset=["event_time", "event_category"]).copy()
    if events.empty:
        return pd.DataFrame()

    events["bucket_ts"] = events["event_time"].dt.floor(f"{int(bucket_seconds)}s")
    events["event_category"] = events["event_category"].fillna("event").astype(str)
    counts = (
        events.groupby(
            ["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts", "pa", "machine", "event_category"],
            dropna=False,
        )
        .size()
        .rename("event_count")
        .reset_index()
    )
    if counts.empty:
        return pd.DataFrame()

    pivot = counts.pivot_table(
        index=["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts", "pa", "machine"],
        columns="event_category",
        values="event_count",
        aggfunc="sum",
        fill_value=0,
    ).reset_index()

    for category, count_col in _EVENT_CATEGORY_TO_COUNT.items():
        source_col = category
        if source_col in pivot.columns:
            pivot[count_col] = pd.to_numeric(pivot[source_col], errors="coerce").fillna(0.0)
        else:
            pivot[count_col] = 0.0

    keep_cols = ["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts", "pa", "machine", *_EVENT_CATEGORY_TO_COUNT.values()]
    return pivot[keep_cols]


def _prepare_sensor_limits(tag_limits_df: pd.DataFrame) -> pd.DataFrame:
    if tag_limits_df.empty:
        return pd.DataFrame(columns=["sensor_token", "lower_limit", "upper_limit"])

    limits = tag_limits_df.copy()
    if "sensor" not in limits.columns and "tag_id" in limits.columns:
        limits["sensor"] = limits["tag_id"]
    if "sensor" not in limits.columns:
        return pd.DataFrame(columns=["sensor_token", "lower_limit", "upper_limit"])

    limits["sensor_token"] = limits["sensor"].map(_normalize_token)
    limits["lower_limit"] = pd.to_numeric(limits.get("lower_limit"), errors="coerce")
    limits["upper_limit"] = pd.to_numeric(limits.get("upper_limit"), errors="coerce")
    limits = limits[limits["sensor_token"] != ""].copy()
    if limits.empty:
        return pd.DataFrame(columns=["sensor_token", "lower_limit", "upper_limit"])

    aggregated = (
        limits.groupby("sensor_token", dropna=False)
        .agg(lower_limit=("lower_limit", "mean"), upper_limit=("upper_limit", "mean"))
        .reset_index()
    )
    return aggregated


def build_silver_frames(
    bronze_df: pd.DataFrame,
    *,
    bucket_seconds: int = 300,
    event_frame: Optional[pd.DataFrame] = None,
    tag_limits_df: Optional[pd.DataFrame] = None,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    if bronze_df.empty:
        return pd.DataFrame(), pd.DataFrame()

    working = bronze_df.copy()
    working["bucket_ts"] = working["timestamp_utc"].dt.floor(f"{int(bucket_seconds)}s")
    working["delta_abs"] = working.groupby("series_key")["value"].diff().abs().fillna(0.0)
    working["is_flatline"] = (working["delta_abs"] <= 1e-9).astype(float)

    silver_long = (
        working.groupby(
            [
                "tenant_id",
                "vcpps_id",
                "stream_id",
                "run_id",
                "bucket_ts",
                "pa",
                "machine",
                "machineName",
                "sensor",
                "series_key",
            ],
            dropna=False,
        )
        .agg(
            row_count=("value", "count"),
            value_mean=("value", "mean"),
            value_std=("value", "std"),
            value_min=("value", "min"),
            value_max=("value", "max"),
            latest_value=("value", "last"),
            delta_abs_mean=("delta_abs", "mean"),
            flatline_ratio=("is_flatline", "mean"),
        )
        .reset_index()
        .sort_values(["bucket_ts", "series_key"])
    )
    silver_long["value_std"] = silver_long["value_std"].fillna(0.0)
    silver_long["bucket_start_utc"] = silver_long["bucket_ts"].map(lambda ts: ts.isoformat())
    silver_long["row_rate_per_hour"] = silver_long["row_count"].astype(float) * (3600.0 / max(bucket_seconds, 1))
    silver_long["instability_component"] = silver_long["value_std"].astype(float) / (silver_long["value_mean"].abs() + 1.0)
    silver_long["range_proxy"] = (silver_long["value_max"] - silver_long["value_min"]).astype(float)

    limits = _prepare_sensor_limits(tag_limits_df if isinstance(tag_limits_df, pd.DataFrame) else pd.DataFrame())
    silver_long["sensor_token"] = silver_long["sensor"].map(_normalize_token)
    silver_long = silver_long.merge(limits, on="sensor_token", how="left")
    has_lower = silver_long["lower_limit"].notna()
    has_upper = silver_long["upper_limit"].notna()
    below = has_lower & (silver_long["value_min"] < silver_long["lower_limit"])
    above = has_upper & (silver_long["value_max"] > silver_long["upper_limit"])
    silver_long["limit_violation_count"] = (below | above).astype(float)

    event_counts = _prepare_event_counts(event_frame if isinstance(event_frame, pd.DataFrame) else pd.DataFrame(), bucket_seconds=bucket_seconds)
    if not event_counts.empty:
        silver_long = silver_long.merge(
            event_counts,
            on=["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts", "pa", "machine"],
            how="left",
        )
    for count_col in _EVENT_CATEGORY_TO_COUNT.values():
        if count_col not in silver_long.columns:
            silver_long[count_col] = 0.0
        silver_long[count_col] = pd.to_numeric(silver_long[count_col], errors="coerce").fillna(0.0)

    # Per-series z-score over bucket-level means to estimate anomaly density when explicit labels are sparse.
    series_mean = silver_long.groupby("series_key")["value_mean"].transform("mean")
    series_std = silver_long.groupby("series_key")["value_mean"].transform("std").fillna(0.0)
    silver_long["mean_zscore"] = ((silver_long["value_mean"] - series_mean).abs() / series_std.replace(0.0, pd.NA)).fillna(0.0)
    silver_long["anomaly_flag_proxy"] = (silver_long["mean_zscore"] >= 2.0).astype(float)

    silver_long["fault_flag"] = (
        (silver_long["fault_event_count"] > 0)
        | (silver_long["incident_event_count"] > 0)
        | (silver_long["downtime_event_count"] > 0)
        | (silver_long["bp_violation_count"] > 0)
        | (silver_long["ambp_violation_count"] > 0)
        | (silver_long["limit_violation_count"] > 0)
    ).astype(int)
    silver_long["maintenance_event"] = (silver_long["maintenance_event_count"] > 0).astype(int)
    silver_long["intervention_event"] = (silver_long["intervention_event_count"] > 0).astype(int)
    silver_long["downtime_event"] = (silver_long["downtime_event_count"] > 0).astype(int)
    silver_long["incident_flag"] = (silver_long["incident_event_count"] > 0).astype(int)
    silver_long["bp_violation_flag"] = (silver_long["bp_violation_count"] > 0).astype(int)
    silver_long["ambp_violation_flag"] = (silver_long["ambp_violation_count"] > 0).astype(int)
    silver_long["anomaly_label"] = (
        silver_long[["fault_flag", "incident_flag", "bp_violation_flag", "ambp_violation_flag", "downtime_event"]]
        .max(axis=1)
        .astype(int)
    )
    silver_long["real_event_count"] = (
        silver_long[_ANOMALY_SIGNAL_COLUMNS + ["maintenance_event_count", "intervention_event_count"]]
        .sum(axis=1)
        .astype(float)
    )

    expected_series = max(int(bronze_df["series_key"].nunique()), 1)
    bucket_metrics = (
        silver_long.groupby(["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts"], dropna=False)
        .agg(
            active_series=("series_key", "nunique"),
            throughput_proxy=("row_count", "sum"),
            anomaly_density_proxy=("anomaly_flag_proxy", "mean"),
            instability_proxy=("instability_component", "mean"),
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
            anomaly_truth_flag=("anomaly_label", "max"),
            maintenance_truth_flag=("maintenance_event", "max"),
        )
        .reset_index()
        .sort_values("bucket_ts")
    )
    bucket_metrics["throughput_proxy"] = bucket_metrics["throughput_proxy"].astype(float) * (3600.0 / max(bucket_seconds, 1))
    bucket_metrics["sensor_failures_proxy"] = (
        1.0 - (bucket_metrics["active_series"].astype(float) / float(expected_series))
    ).clip(lower=0.0, upper=1.0)
    bucket_metrics["bucket_start_utc"] = bucket_metrics["bucket_ts"].map(lambda ts: ts.isoformat())

    silver_wide = silver_long.pivot_table(
        index=["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts"],
        columns="series_key",
        values=["value_mean", "value_std", "latest_value", "delta_abs_mean", "row_rate_per_hour"],
        aggfunc="first",
    ).sort_index()
    silver_wide.columns = [f"{metric}__{series}" for metric, series in silver_wide.columns]
    silver_wide = silver_wide.reset_index()
    silver_wide = silver_wide.merge(
        bucket_metrics[
            [
                "tenant_id",
                "vcpps_id",
                "stream_id",
                "run_id",
                "bucket_ts",
                "active_series",
                "throughput_proxy",
                "anomaly_density_proxy",
                "instability_proxy",
                "sensor_failures_proxy",
                "flatline_proxy",
                "bucket_start_utc",
                "fault_event_count",
                "downtime_event_count",
                "maintenance_event_count",
                "intervention_event_count",
                "incident_event_count",
                "bp_violation_count",
                "ambp_violation_count",
                "limit_violation_count",
                "real_event_count",
                "anomaly_truth_flag",
                "maintenance_truth_flag",
            ]
        ],
        on=["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts"],
        how="left",
    )
    return silver_long, silver_wide


def build_gold_frame(silver_wide_df: pd.DataFrame, *, goal_ids: Optional[List[str]] = None) -> pd.DataFrame:
    if silver_wide_df.empty:
        return pd.DataFrame()

    gold = silver_wide_df.copy()
    goal_set = {str(item or "").strip().lower() for item in (goal_ids or []) if str(item or "").strip()}
    for column in [
        "anomaly_density_proxy",
        "instability_proxy",
        "sensor_failures_proxy",
        "fault_event_count",
        "downtime_event_count",
        "maintenance_event_count",
        "intervention_event_count",
        "incident_event_count",
        "bp_violation_count",
        "ambp_violation_count",
        "limit_violation_count",
        "real_event_count",
        "anomaly_truth_flag",
        "maintenance_truth_flag",
    ]:
        if column not in gold.columns:
            gold[column] = 0.0
        gold[column] = pd.to_numeric(gold[column], errors="coerce").fillna(0.0)

    feature_cols = ["anomaly_density_proxy", "instability_proxy", "sensor_failures_proxy"]
    weights = {
        "anomaly_density_proxy": float(os.getenv("INFLUX_DQI_W1", "0.34")),
        "instability_proxy": float(os.getenv("INFLUX_DQI_W2", "0.33")),
        "sensor_failures_proxy": float(os.getenv("INFLUX_DQI_W3", "0.33")),
    }

    # Neutral live defaults until GRASP+RL tuning recalibrates these weights on governed runs.
    for col in feature_cols:
        series = gold[col].astype(float)
        lo = float(series.min())
        hi = float(series.max())
        denom = hi - lo
        gold[f"{col}_norm"] = 0.0 if abs(denom) <= 1e-12 else (series - lo) / denom

    gold["dqi"] = sum(gold[f"{col}_norm"] * weight for col, weight in weights.items())
    p50 = float(gold["dqi"].quantile(0.50))
    anomaly_q = 0.72 if ("reduce_defects" in goal_set or "validate_constraints" in goal_set) else 0.80
    pdm_q = 0.70 if "predictive_maintenance" in goal_set else 0.85
    anomaly_cut = float(gold["dqi"].quantile(anomaly_q))
    instab_cut = float(gold["instability_proxy"].quantile(max(0.65, anomaly_q)))
    flatline_cut = float(gold["flatline_proxy"].quantile(max(0.65, anomaly_q)))
    risk_cut = float(gold["instability_proxy"].quantile(pdm_q))

    gold["regime"] = gold["dqi"].map(
        lambda value: "GOOD" if value <= p50 else ("DEGRADED" if value >= anomaly_cut else "TRANSIENT")
    )
    anomaly_event_signal = (
        (gold["fault_event_count"] > 0)
        | (gold["incident_event_count"] > 0)
        | (gold["bp_violation_count"] > 0)
        | (gold["ambp_violation_count"] > 0)
        | (gold["downtime_event_count"] > 0)
        | (gold["limit_violation_count"] > 0)
        | (gold["anomaly_truth_flag"] > 0)
    )
    anomaly_telemetry_signal = (
        (gold["dqi"] >= anomaly_cut)
        | (gold["instability_proxy"] >= instab_cut)
        | (gold["flatline_proxy"] >= flatline_cut)
    )
    gold["anomaly_label"] = (anomaly_event_signal | anomaly_telemetry_signal).astype(int)
    gold["anomaly_label_mode"] = "derived_operational_labels"

    pdm_event_signal = (
        (gold["maintenance_event_count"] > 0)
        | (gold["intervention_event_count"] > 0)
        | (gold["downtime_event_count"] > 0)
        | (gold["fault_event_count"] > 0)
    )
    pdm_telemetry_signal = (
        (gold["instability_proxy"] >= risk_cut)
        | (gold["flatline_proxy"] >= float(gold["flatline_proxy"].quantile(pdm_q)))
        | (gold["sensor_failures_proxy"] >= float(gold["sensor_failures_proxy"].quantile(pdm_q)))
    )
    gold["pdm_label"] = (pdm_event_signal | pdm_telemetry_signal).astype(int)
    gold["pdm_label_mode"] = "derived_operational_labels"

    gold["fault_flag"] = (
        (gold["fault_event_count"] > 0)
        | (gold["incident_event_count"] > 0)
        | (gold["bp_violation_count"] > 0)
        | (gold["ambp_violation_count"] > 0)
        | (gold["limit_violation_count"] > 0)
    ).astype(int)
    gold["maintenance_event"] = (gold["maintenance_event_count"] > 0).astype(int)
    gold["intervention_event"] = (gold["intervention_event_count"] > 0).astype(int)
    gold["downtime_event"] = (gold["downtime_event_count"] > 0).astype(int)
    gold["incident_flag"] = (gold["incident_event_count"] > 0).astype(int)
    gold["bp_violation_flag"] = (gold["bp_violation_count"] > 0).astype(int)
    gold["ambp_violation_flag"] = (gold["ambp_violation_count"] > 0).astype(int)

    gold["modeling_type_id"] = "A-1-Descriptive-RegimeConditioned-LiveInflux"
    gold["schema_version"] = "2.1.0-live-influx-event-grounded"
    gold["dqi_weight_w1_anomaly_density"] = weights["anomaly_density_proxy"]
    gold["dqi_weight_w2_instability"] = weights["instability_proxy"]
    gold["dqi_weight_w3_sensor_failures"] = weights["sensor_failures_proxy"]
    return gold


def persist_layer_frames(
    *,
    run_id: str,
    bronze_df: pd.DataFrame,
    silver_long_df: pd.DataFrame,
    silver_wide_df: pd.DataFrame,
    gold_df: pd.DataFrame,
) -> Dict[str, str]:
    target_dir = _RUNTIME_ROOT / _safe_slug(run_id)
    target_dir.mkdir(parents=True, exist_ok=True)

    bronze_path = target_dir / "bronze.parquet"
    silver_long_path = target_dir / "silver_long.parquet"
    silver_wide_path = target_dir / "silver_wide.parquet"
    gold_path = target_dir / "gold_model_ready.parquet"
    metadata_path = target_dir / "layer_metadata.json"
    manifest_path = target_dir / "manifest.json"
    validation_path = target_dir / "validation_report.json"

    write_parquet(bronze_df, bronze_path, index=False)
    write_parquet(silver_long_df, silver_long_path, index=False)
    write_parquet(silver_wide_df, silver_wide_path, index=False)
    write_parquet(gold_df, gold_path, index=False)

    validation_report = {
        "bronze": _validate_required_columns(bronze_df, _DATASET_CONTRACTS["bronze"]),
        "silver_long": _validate_required_columns(silver_long_df, _DATASET_CONTRACTS["silver_long"]),
        "silver_wide": _validate_required_columns(silver_wide_df, _DATASET_CONTRACTS["silver_wide"]),
        "gold_model_ready": _validate_required_columns(gold_df, _DATASET_CONTRACTS["gold_model_ready"]),
    }
    validation_path.write_text(json.dumps(validation_report, indent=2), encoding="utf-8")

    max_ts = {
        "bronze": _max_timestamp_iso(bronze_df, "timestamp_utc"),
        "silver_long": _max_timestamp_iso(silver_long_df, "bucket_ts"),
        "silver_wide": _max_timestamp_iso(silver_wide_df, "bucket_ts"),
        "gold_model_ready": _max_timestamp_iso(gold_df, "bucket_ts"),
    }
    prior_watermarks = _load_watermarks()
    next_watermarks = dict(prior_watermarks)
    for dataset, value in max_ts.items():
        if value:
            next_watermarks[dataset] = value
    _save_watermarks(next_watermarks)

    metadata = {
        "run_id": run_id,
        "bronze_rows": int(len(bronze_df)),
        "silver_long_rows": int(len(silver_long_df)),
        "silver_wide_rows": int(len(silver_wide_df)),
        "gold_rows": int(len(gold_df)),
    }
    metadata_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    manifest = {
        "run_id": run_id,
        "source_system": "influxdb3",
        "datasets": [
            {
                "dataset_name": "bronze",
                "path": str(bronze_path),
                "row_count": int(len(bronze_df)),
                "watermark_before": prior_watermarks.get("bronze"),
                "watermark_after": next_watermarks.get("bronze"),
                "validation_status": validation_report["bronze"]["status"],
            },
            {
                "dataset_name": "silver_long",
                "path": str(silver_long_path),
                "row_count": int(len(silver_long_df)),
                "watermark_before": prior_watermarks.get("silver_long"),
                "watermark_after": next_watermarks.get("silver_long"),
                "validation_status": validation_report["silver_long"]["status"],
            },
            {
                "dataset_name": "silver_wide",
                "path": str(silver_wide_path),
                "row_count": int(len(silver_wide_df)),
                "watermark_before": prior_watermarks.get("silver_wide"),
                "watermark_after": next_watermarks.get("silver_wide"),
                "validation_status": validation_report["silver_wide"]["status"],
            },
            {
                "dataset_name": "gold_model_ready",
                "path": str(gold_path),
                "row_count": int(len(gold_df)),
                "watermark_before": prior_watermarks.get("gold_model_ready"),
                "watermark_after": next_watermarks.get("gold_model_ready"),
                "validation_status": validation_report["gold_model_ready"]["status"],
            },
        ],
    }
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    return {
        "bronze": str(bronze_path),
        "silver_long": str(silver_long_path),
        "silver_wide": str(silver_wide_path),
        "gold_model_ready": str(gold_path),
        "metadata": str(metadata_path),
        "manifest": str(manifest_path),
        "validation_report": str(validation_path),
        "watermarks": str(_WATERMARK_PATH),
    }


def summarize_layer_frames(
    bronze_df: pd.DataFrame,
    silver_long_df: pd.DataFrame,
    silver_wide_df: pd.DataFrame,
    gold_df: pd.DataFrame,
    artifact_paths: Dict[str, str],
) -> tuple[Dict[str, Any], Dict[str, Any], Dict[str, Any]]:
    bronze_summary = {
        "layer": "bronze",
        "source": "influx_sensor",
        "row_count": int(len(bronze_df)),
        "column_names": list(bronze_df.columns),
        "process_area_counts": {str(k): int(v) for k, v in bronze_df["pa"].astype(str).value_counts().to_dict().items()},
        "sensor_counts": {str(k): int(v) for k, v in bronze_df["sensor"].astype(str).value_counts().to_dict().items()},
        "active_skus": sorted([item for item in bronze_df["activeSku"].dropna().astype(str).unique().tolist() if item])[:20],
        "artifactPath": artifact_paths["bronze"],
    }

    anomaly_signal_total = 0.0
    pdm_signal_total = 0.0
    if not silver_wide_df.empty:
        anomaly_signal_total = float(silver_wide_df[[col for col in _ANOMALY_SIGNAL_COLUMNS if col in silver_wide_df.columns]].sum().sum())
        pdm_signal_total = float(silver_wide_df[[col for col in _PDM_SIGNAL_COLUMNS if col in silver_wide_df.columns]].sum().sum())

    silver_summary = {
        "layer": "silver",
        "bucket_count": int(silver_wide_df["bucket_ts"].nunique()) if not silver_wide_df.empty else 0,
        "series_count": int(silver_long_df["series_key"].nunique()) if not silver_long_df.empty else 0,
        "aggregate_count": int(len(silver_long_df)),
        "feature_count": len([c for c in silver_wide_df.columns if "__" in c]),
        "proxy_columns": [
            "throughput_proxy",
            "throughput_units_per_hour",
            "anomaly_density_proxy",
            "instability_proxy",
            "sensor_failures_proxy",
            "flatline_proxy",
        ],
        "labeling": {
            "anomaly_signal_total": anomaly_signal_total,
            "pdm_signal_total": pdm_signal_total,
        },
        "artifactPaths": {
            "silver_long": artifact_paths["silver_long"],
            "silver_wide": artifact_paths["silver_wide"],
        },
    }

    gold_summary = {
        "layer": "gold",
        "row_count": int(len(gold_df)),
        "dqi_stats": (
            {
                "min": round(float(gold_df["dqi"].min()), 6),
                "max": round(float(gold_df["dqi"].max()), 6),
                "mean": round(float(gold_df["dqi"].mean()), 6),
            }
            if not gold_df.empty
            else {"min": 0.0, "max": 0.0, "mean": 0.0}
        ),
        "regime_distribution": {str(k): int(v) for k, v in gold_df["regime"].value_counts().to_dict().items()} if not gold_df.empty else {},
        "anomaly_label_distribution": {str(k): int(v) for k, v in gold_df["anomaly_label"].value_counts().to_dict().items()} if "anomaly_label" in gold_df.columns else {},
        "pdm_label_distribution": {str(k): int(v) for k, v in gold_df["pdm_label"].value_counts().to_dict().items()} if "pdm_label" in gold_df.columns else {},
        "model_ready_feature_count": len(gold_df.columns),
        "artifactPath": artifact_paths["gold_model_ready"],
    }
    return bronze_summary, silver_summary, gold_summary
