from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any, Dict, List, Optional

import pandas as pd

from .live_anomaly_model import live_model_exists
from .live_forecast_model import live_forecast_model_exists
from .live_pdm_model import live_pdm_model_exists
from .model_lifecycle import build_runtime_model_lifecycle_meta

logger = logging.getLogger(__name__)

_REPO_ROOT = Path(__file__).resolve().parents[2]
_ANOMALY_DIR = _REPO_ROOT / "Anomaly Detection"
_FORECAST_DIR = _REPO_ROOT / "Temporal Forecasting"

_ANOMALY_SIGNAL_TOKENS = [
    "CycleCount",
    "GreenRocketTray",
    "SafetyDoor",
    "EStop",
    "VFD",
    "Stopper",
    "Gripper_Load",
    "Gripper_Pot",
    "JointAngle",
]


def _get_influx_client():
    """Optional Influx client for legacy event tables (faults/states). Telemetry uses Timescale."""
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


def _query_df(client, query: str) -> Optional[pd.DataFrame]:
    try:
        table = client.query(query=query, language="sql")
        if table is None:
            return None
        return table.to_pandas()
    except Exception as exc:
        logger.warning("Model compatibility Influx query failed: %s", exc)
        return None


def _safe_sql_literal(value: str) -> str:
    return (value or "").replace("'", "''")


def _read_json(path: Path) -> Optional[Dict[str, Any]]:
    if not path.exists():
        return None
    with path.open("r", encoding="utf-8") as f:
        data = json.load(f)
    return data if isinstance(data, dict) else None


def _load_live_telemetry_profile(vcpps_id: str, lookback_hours: int) -> Dict[str, Any]:
    from .telemetry_adapter import query_sensor_telemetry

    df, meta = query_sensor_telemetry(vcpps_id, lookback_hours=lookback_hours, signal_type="sensor")
    if df is None:
        return {
            "available": False,
            "rowCount": 0,
            "columns": [],
            "processAreas": [],
            "machines": [],
            "sensorCount": 0,
            "sensorSample": [],
            "activeSkus": [],
            "detail": meta.get("detail") or "telemetry query failed",
            "source": meta.get("source"),
            "schema": meta.get("schema"),
        }
    if df.empty:
        return {
            "available": False,
            "rowCount": 0,
            "columns": ["time", "pa", "machine", "machineName", "sensor", "value", "activeSku", "userId", "vcppsId"],
            "processAreas": [],
            "machines": [],
            "sensorCount": 0,
            "sensorSample": [],
            "activeSkus": [],
            "detail": "No telemetry rows returned for the selected lookback.",
            "source": meta.get("source"),
            "schema": meta.get("schema"),
        }
    sensors = sorted(df["sensor"].dropna().astype(str).unique().tolist()) if "sensor" in df.columns else []
    active_skus = sorted([item for item in df["activeSku"].dropna().astype(str).unique().tolist() if item]) if "activeSku" in df.columns else []
    return {
        "available": True,
        "rowCount": int(len(df)),
        "columns": list(df.columns),
        "processAreas": sorted(df["pa"].dropna().astype(str).unique().tolist())[:20] if "pa" in df.columns else [],
        "machines": sorted(df["machine"].dropna().astype(str).unique().tolist())[:20] if "machine" in df.columns else [],
        "sensorCount": len(sensors),
        "sensorSample": sensors[:30],
        "activeSkus": active_skus[:20],
        "detail": "ok",
        "source": meta.get("source"),
        "schema": meta.get("schema"),
    }


def _summarize_anomaly_contract() -> Dict[str, Any]:
    metrics = _read_json(_ANOMALY_DIR / "evaluation_metrics.json") or {}
    contract = _read_json(_ANOMALY_DIR / "modeling_context_contract.json") or {}
    trained_model_path = _ANOMALY_DIR / "trained_model.pkl"
    scaler_path = _ANOMALY_DIR / "scaler.pkl"
    return {
        "trainedArtifactAvailable": trained_model_path.exists(),
        "scalerArtifactAvailable": scaler_path.exists(),
        "artifactPaths": {
            "trainedModel": str(trained_model_path),
            "scaler": str(scaler_path),
            "metrics": str(_ANOMALY_DIR / "evaluation_metrics.json"),
            "contract": str(_ANOMALY_DIR / "modeling_context_contract.json"),
        },
        "ffSpecificSignalTokens": _ANOMALY_SIGNAL_TOKENS,
        "dqiFeatures": ((contract.get("etl_eda_parameters") or {}).get("dqi_features")) or [],
        "targetDefinition": metrics.get("target_definition") or {},
        "trainingContext": {
            "tenantId": metrics.get("tenant_id"),
            "vcppsId": metrics.get("vcpps_id"),
            "streamId": metrics.get("stream_id"),
            "resampleSeconds": metrics.get("resample_seconds"),
        },
    }


def _summarize_forecast_contract() -> Dict[str, Any]:
    metrics = _read_json(_FORECAST_DIR / "evaluation_metrics.json") or {}
    model_path = _FORECAST_DIR / "trained_model.pt"
    scaler_path = _FORECAST_DIR / "scaler.pkl"
    selected_features = metrics.get("selected_features") or []
    return {
        "trainedArtifactAvailable": model_path.exists(),
        "scalerArtifactAvailable": scaler_path.exists(),
        "artifactPaths": {
            "trainedModel": str(model_path),
            "scaler": str(scaler_path),
            "metrics": str(_FORECAST_DIR / "evaluation_metrics.json"),
        },
        "selectedFeatureCount": len(selected_features),
        "selectedFeatureSample": selected_features[:30],
        "trainingContext": {
            "device": metrics.get("device"),
            "epochsCompleted": metrics.get("epochs_completed"),
        },
    }


def _match_signal_tokens(live_profile: Dict[str, Any], tokens: List[str]) -> Dict[str, Any]:
    search_space = " ".join(
        list(live_profile.get("columns") or [])
        + list(live_profile.get("machines") or [])
        + list(live_profile.get("sensorSample") or [])
    ).lower()
    matched = [token for token in tokens if token.lower() in search_space]
    return {
        "matchedTokens": matched,
        "unmatchedTokens": [token for token in tokens if token not in matched],
        "matchRatio": round(len(matched) / max(len(tokens), 1), 3),
    }


def _assess_influx_native_pipeline(live_profile: Dict[str, Any]) -> Dict[str, Any]:
    required_columns = ["time", "pa", "machine", "sensor", "value"]
    blockers: List[str] = []
    columns = set(live_profile.get("columns") or [])
    missing = [col for col in required_columns if col not in columns]
    if missing:
        blockers.append(f"Missing required Influx-native Bronze columns: {', '.join(missing)}.")
    if not live_profile.get("available"):
        blockers.append("No live telemetry rows were returned for the selected vCPPS/lookback.")
    if int(live_profile.get("rowCount") or 0) < 1000:
        blockers.append("Live telemetry sample is too small to build stable Silver/Gold distributions.")
    spark_script = _REPO_ROOT / "pipelines" / "bronze-materializer" / "spark_materialize.py"
    if not spark_script.exists():
        blockers.append("Spark materialization entrypoint is missing: pipelines/bronze-materializer/spark_materialize.py")
    try:
        import pyspark  # type: ignore  # noqa: F401
        spark_runtime = "available"
    except Exception as exc:
        spark_runtime = f"missing:{exc}"
        blockers.append("PySpark runtime is not installed; Spark materialization cannot execute.")
    return {
        "compatibilityStatus": "ready" if not blockers else "requires_attention",
        "blockers": blockers,
        "requiredColumns": required_columns,
        "sparkEntrypoint": str(spark_script),
        "sparkRuntime": spark_runtime,
        "detail": "Influx-native Bronze/Silver/Gold uses real `pa/machine/sensor/value` telemetry, and Spark is the required scale path.",
    }


def build_model_compatibility_report(vcpps_id: str, lookback_hours: int = 72) -> Dict[str, Any]:
    live_profile = _load_live_telemetry_profile(vcpps_id, lookback_hours)
    runtime_lifecycle = build_runtime_model_lifecycle_meta()
    native_pipeline = _assess_influx_native_pipeline(live_profile)
    anomaly_contract = _summarize_anomaly_contract()
    forecast_contract = _summarize_forecast_contract()
    token_match = _match_signal_tokens(live_profile, _ANOMALY_SIGNAL_TOKENS)
    live_anomaly_ready = live_model_exists()
    live_forecast_ready = live_forecast_model_exists()
    live_pdm_ready = live_pdm_model_exists()

    telemetry_source = str(live_profile.get("source") or "")
    timescale_inputs = telemetry_source == "timescale"
    input_name = "Timescale" if timescale_inputs else "the configured telemetry backend"
    anomaly_blockers: List[str] = []
    if not native_pipeline["blockers"]:
        if not live_anomaly_ready:
            anomaly_blockers.append(
                f"Anomaly model file is not on this server. Scores are not invented. Inputs stay on {input_name}."
            )

    forecast_blockers: List[str] = []
    if not native_pipeline["blockers"]:
        if not live_forecast_ready:
            forecast_blockers.append(
                f"Forecast model file is not on this server. Scores are not invented. Inputs stay on {input_name}."
            )

    maintenance_blockers: List[str] = []
    if not native_pipeline["blockers"]:
        if not live_pdm_ready:
            maintenance_blockers.append(
                f"Maintenance model file is not on this server. Scores are not invented. Inputs stay on {input_name}."
            )

    overall_status = "all_live_models_ready"
    if native_pipeline["blockers"]:
        overall_status = "requires_influx_native_preprocessing_work"
    elif anomaly_blockers and forecast_blockers and maintenance_blockers:
        overall_status = "requires_influx_native_model_training"
    elif anomaly_blockers:
        overall_status = "anomaly_training_pending"
    elif forecast_blockers:
        overall_status = "anomaly_ready_forecast_pending"
    elif maintenance_blockers:
        overall_status = "anomaly_forecast_ready_maintenance_pending"

    recommended_actions = [
        "Run Spark materialization as the primary path for Bronze/Silver/Gold. When Timescale is configured, that read is the analytical dataset.",
        "Do not mix optional Influx event tables into a Timescale run. Faults and states are not a substitute for the sensor and actuator window.",
        "Train anomaly, forecast, and maintenance models on the Timescale Silver/Gold features. Do not invent scores while the model files are missing.",
        "Use `throughput_units_per_hour` as the primary forecast target and only fall back to `throughput_proxy` when production counters are unavailable.",
        "Prioritize real labels from fault/downtime/maintenance/intervention/BP-AMBP violation events; enable explicit proxy fallback only when those labels are absent in the scoped window.",
        "Regenerate and version trained artifacts under `models/live/` on the live-compatible feature contract before enabling true runtime inference.",
        "Continue writing run-scoped telemetry summaries and inference outputs to MongoDB so dashboard reads stay traceable and cacheable.",
    ]

    return {
        "source": "timescale_contract" if timescale_inputs else "influx_native_pipeline_audit",
        "vcppsId": vcpps_id,
        "lookbackHours": int(lookback_hours),
        "overallStatus": overall_status,
        "liveTelemetry": {
            **live_profile,
            "nativePipeline": native_pipeline,
            "runtimeModelLifecycle": runtime_lifecycle,
        },
        "anomalyModel": {
            **anomaly_contract,
            "liveArtifactAvailable": live_anomaly_ready,
            "signalMatch": token_match,
            "compatibilityStatus": "ready_for_inference" if not anomaly_blockers else "training_pending",
            "blockers": anomaly_blockers,
        },
        "forecastModel": {
            **forecast_contract,
            "liveArtifactAvailable": live_forecast_ready,
            "compatibilityStatus": "ready_for_inference" if not forecast_blockers else "training_pending",
            "blockers": forecast_blockers,
        },
        "maintenanceModel": {
            "compatibilityStatus": "ready_for_inference" if not maintenance_blockers else "training_pending",
            "liveArtifactAvailable": live_pdm_ready,
            "artifactPaths": {
                "trainedModel": str(_REPO_ROOT / "models" / "live" / "pdm" / "trained_model.pkl"),
                "scaler": str(_REPO_ROOT / "models" / "live" / "pdm" / "scaler.pkl"),
                "metrics": str(_REPO_ROOT / "models" / "live" / "pdm" / "evaluation_metrics.json"),
            },
            "targetDefinition": {
                "label": "event_within_2buckets",
                "description": "Future interruption risk using real maintenance/downtime/intervention/fault events when available, with explicit instability/flatline proxy fallback.",
            },
            "trainingContext": {"source": "predictive maintenance notebooks -> live machine-bucket classifier"},
            "blockers": maintenance_blockers,
        },
        "recommendedActions": recommended_actions,
    }
