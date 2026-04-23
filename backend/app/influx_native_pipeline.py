from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any, Dict, List

import pandas as pd

logger = logging.getLogger(__name__)

_RUNTIME_ROOT = Path(__file__).resolve().parents[1] / "runtime_data" / "run_layers"


def _series_key(row: pd.Series) -> str:
    pa = str(row.get("pa") or "unknown-pa").strip().replace(" ", "_")
    machine = str(row.get("machine") or "unknown-machine").strip().replace(" ", "_")
    sensor = str(row.get("sensor") or "unknown-sensor").strip().replace(" ", "_")
    return f"{pa}__{machine}__{sensor}"


def _safe_slug(value: str) -> str:
    return "".join(ch if ch.isalnum() or ch in {"-", "_"} else "-" for ch in (value or "")).strip("-_") or "unknown"


def build_bronze_frame(
    source_df: pd.DataFrame,
    *,
    run_id: str,
    tenant: str,
    vcpps: str,
    stream: str,
) -> pd.DataFrame:
    bronze = source_df.copy()
    bronze["timestamp_utc"] = pd.to_datetime(bronze["time"], utc=True, errors="coerce")
    bronze["value"] = pd.to_numeric(bronze["value"], errors="coerce")
    bronze = bronze.dropna(subset=["timestamp_utc", "pa", "machine", "sensor", "value"]).sort_values("timestamp_utc")
    bronze["tenant_id"] = tenant
    bronze["vcpps_id"] = vcpps
    bronze["stream_id"] = stream
    bronze["run_id"] = run_id
    bronze["source"] = "influx_sensor"
    bronze["dataset"] = "iox.sensor"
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


def build_silver_frames(bronze_df: pd.DataFrame, *, bucket_seconds: int = 300) -> tuple[pd.DataFrame, pd.DataFrame]:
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

    # Per-series z-score over bucket-level means to estimate anomaly density without FF-specific signals.
    series_mean = silver_long.groupby("series_key")["value_mean"].transform("mean")
    series_std = silver_long.groupby("series_key")["value_mean"].transform("std").fillna(0.0)
    silver_long["mean_zscore"] = ((silver_long["value_mean"] - series_mean).abs() / series_std.replace(0.0, pd.NA)).fillna(0.0)
    silver_long["anomaly_flag_proxy"] = (silver_long["mean_zscore"] >= 2.0).astype(float)

    expected_series = max(int(bronze_df["series_key"].nunique()), 1)
    bucket_metrics = (
        silver_long.groupby(["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts"], dropna=False)
        .agg(
            active_series=("series_key", "nunique"),
            throughput_proxy=("row_count", "sum"),
            anomaly_density_proxy=("anomaly_flag_proxy", "mean"),
            instability_proxy=("instability_component", "mean"),
            flatline_proxy=("flatline_ratio", "mean"),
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
            ]
        ],
        on=["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts"],
        how="left",
    )
    return silver_long, silver_wide


def build_gold_frame(silver_wide_df: pd.DataFrame) -> pd.DataFrame:
    if silver_wide_df.empty:
        return pd.DataFrame()

    gold = silver_wide_df.copy()
    feature_cols = ["anomaly_density_proxy", "instability_proxy", "sensor_failures_proxy"]
    weights = {
        "anomaly_density_proxy": float(os.getenv("INFLUX_DQI_W1", "0.34")),
        "instability_proxy": float(os.getenv("INFLUX_DQI_W2", "0.33")),
        "sensor_failures_proxy": float(os.getenv("INFLUX_DQI_W3", "0.33")),
    }

    # Neutral live defaults until live retraining/optimization recalibrates weights.
    for col in feature_cols:
        series = gold[col].astype(float)
        lo = float(series.min())
        hi = float(series.max())
        denom = hi - lo
        gold[f"{col}_norm"] = 0.0 if abs(denom) <= 1e-12 else (series - lo) / denom

    gold["dqi"] = sum(gold[f"{col}_norm"] * weight for col, weight in weights.items())
    p50 = float(gold["dqi"].quantile(0.50))
    p80 = float(gold["dqi"].quantile(0.80))
    gold["regime"] = gold["dqi"].map(
        lambda value: "GOOD" if value <= p50 else ("DEGRADED" if value >= p80 else "TRANSIENT")
    )
    gold["modeling_type_id"] = "A-1-Descriptive-RegimeConditioned-LiveInflux"
    gold["schema_version"] = "2.0.0-live-influx"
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

    bronze_df.to_parquet(bronze_path, index=False)
    silver_long_df.to_parquet(silver_long_path, index=False)
    silver_wide_df.to_parquet(silver_wide_path, index=False)
    gold_df.to_parquet(gold_path, index=False)

    metadata = {
        "run_id": run_id,
        "bronze_rows": int(len(bronze_df)),
        "silver_long_rows": int(len(silver_long_df)),
        "silver_wide_rows": int(len(silver_wide_df)),
        "gold_rows": int(len(gold_df)),
    }
    metadata_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    return {
        "bronze": str(bronze_path),
        "silver_long": str(silver_long_path),
        "silver_wide": str(silver_wide_path),
        "gold_model_ready": str(gold_path),
        "metadata": str(metadata_path),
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

    silver_summary = {
        "layer": "silver",
        "bucket_count": int(silver_wide_df["bucket_ts"].nunique()) if not silver_wide_df.empty else 0,
        "series_count": int(silver_long_df["series_key"].nunique()) if not silver_long_df.empty else 0,
        "aggregate_count": int(len(silver_long_df)),
        "feature_count": len([c for c in silver_wide_df.columns if "__" in c]),
        "proxy_columns": [
            "throughput_proxy",
            "anomaly_density_proxy",
            "instability_proxy",
            "sensor_failures_proxy",
            "flatline_proxy",
        ],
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
        "model_ready_feature_count": len(gold_df.columns),
        "artifactPath": artifact_paths["gold_model_ready"],
    }
    return bronze_summary, silver_summary, gold_summary
