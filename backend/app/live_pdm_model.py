from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import joblib
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import f1_score, precision_score, recall_score, roc_auc_score
from sklearn.preprocessing import StandardScaler

logger = logging.getLogger(__name__)

_REPO_ROOT = Path(__file__).resolve().parents[2]
_MODEL_DIR = _REPO_ROOT / "models" / "live" / "pdm"
_MODEL_PATH = _MODEL_DIR / "trained_model.pkl"
_SCALER_PATH = _MODEL_DIR / "scaler.pkl"
_METRICS_PATH = _MODEL_DIR / "evaluation_metrics.json"
_RESULTS_PATH = _MODEL_DIR / "pdm_results.csv"


def live_pdm_model_exists() -> bool:
    return _MODEL_PATH.exists() and _SCALER_PATH.exists()


def _ensure_dir() -> None:
    _MODEL_DIR.mkdir(parents=True, exist_ok=True)


def _build_machine_bucket_frame(silver_long_df: pd.DataFrame) -> pd.DataFrame:
    if silver_long_df.empty:
        return pd.DataFrame()
    agg = (
        silver_long_df.groupby(
            ["tenant_id", "vcpps_id", "stream_id", "bucket_ts", "bucket_start_utc", "pa", "machine", "machineName"],
            dropna=False,
        )
        .agg(
            series_count=("series_key", "nunique"),
            row_rate_mean=("row_rate_per_hour", "mean"),
            row_rate_sum=("row_rate_per_hour", "sum"),
            value_std_mean=("value_std", "mean"),
            value_std_max=("value_std", "max"),
            delta_abs_mean=("delta_abs_mean", "mean"),
            flatline_ratio_mean=("flatline_ratio", "mean"),
            flatline_ratio_max=("flatline_ratio", "max"),
            instability_mean=("instability_component", "mean"),
            instability_max=("instability_component", "max"),
            anomaly_flag_mean=("anomaly_flag_proxy", "mean"),
        )
        .reset_index()
        .sort_values(["vcpps_id", "machine", "bucket_ts"])
    )
    bucket_times = pd.to_datetime(agg["bucket_start_utc"], utc=True, errors="coerce")
    agg["hour_sin"] = np.sin(2 * np.pi * bucket_times.dt.hour / 24)
    agg["hour_cos"] = np.cos(2 * np.pi * bucket_times.dt.hour / 24)
    agg["dow_sin"] = np.sin(2 * np.pi * bucket_times.dt.dayofweek / 7)
    agg["dow_cos"] = np.cos(2 * np.pi * bucket_times.dt.dayofweek / 7)

    grouped = agg.groupby(["vcpps_id", "pa", "machine"], dropna=False)
    for col in ["row_rate_sum", "value_std_mean", "flatline_ratio_mean", "instability_mean", "anomaly_flag_mean"]:
        for lag in [1, 2, 3]:
            agg[f"{col}_lag_{lag}"] = grouped[col].shift(lag)
        for window in [3, 6]:
            agg[f"{col}_roll_mean_{window}"] = grouped[col].transform(lambda s: s.rolling(window, min_periods=1).mean())
            agg[f"{col}_roll_std_{window}"] = grouped[col].transform(lambda s: s.rolling(window, min_periods=1).std().fillna(0.0))
        agg[f"{col}_delta_1"] = grouped[col].diff().fillna(0.0)
        rolling_mean = grouped[col].transform(lambda s: s.rolling(6, min_periods=3).mean())
        rolling_std = grouped[col].transform(lambda s: s.rolling(6, min_periods=3).std())
        agg[f"{col}_zscore_6"] = (
            ((agg[col] - rolling_mean) / rolling_std.replace(0.0, np.nan))
            .replace([np.inf, -np.inf], np.nan)
            .fillna(0.0)
        )

    instability_threshold = float(agg["instability_mean"].quantile(0.85)) if not agg.empty else 0.0
    anomaly_threshold = float(agg["anomaly_flag_mean"].quantile(0.85)) if not agg.empty else 0.0
    grouped = agg.groupby(["vcpps_id", "pa", "machine"], dropna=False)
    future_flatline = grouped["flatline_ratio_max"].shift(-1).fillna(0.0).combine(grouped["flatline_ratio_max"].shift(-2).fillna(0.0), max)
    future_instability = grouped["instability_mean"].shift(-1).fillna(0.0).combine(grouped["instability_mean"].shift(-2).fillna(0.0), max)
    future_anomaly = grouped["anomaly_flag_mean"].shift(-1).fillna(0.0).combine(grouped["anomaly_flag_mean"].shift(-2).fillna(0.0), max)
    agg["event_within_2buckets"] = (
        (future_flatline >= 0.75)
        | (future_instability >= instability_threshold)
        | (future_anomaly >= max(anomaly_threshold, 0.25))
    ).astype(int)
    return agg.dropna().copy()


def _feature_columns(df: pd.DataFrame) -> List[str]:
    excluded = {
        "tenant_id",
        "vcpps_id",
        "stream_id",
        "bucket_ts",
        "bucket_start_utc",
        "pa",
        "machine",
        "machineName",
        "event_within_2buckets",
    }
    return [col for col in df.columns if col not in excluded and pd.api.types.is_numeric_dtype(df[col])]


def _split_train_val_test(df: pd.DataFrame) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    ordered = df.sort_values(["bucket_ts", "vcpps_id", "machine"]).reset_index(drop=True)
    if len(ordered) < 30:
        raise ValueError("Need at least 30 machine-bucket rows to train and validate the live PdM model.")
    train_end = max(1, int(len(ordered) * 0.70))
    val_end = max(train_end + 1, int(len(ordered) * 0.85))
    val_end = min(val_end, len(ordered) - 1)
    train_df = ordered.iloc[:train_end].copy()
    val_df = ordered.iloc[train_end:val_end].copy()
    test_df = ordered.iloc[val_end:].copy()
    if train_df.empty or val_df.empty or test_df.empty:
        raise ValueError("Unable to create non-empty train/validation/test splits for the live PdM model.")
    return train_df, val_df, test_df


def _fit_scaled_logistic_regression(
    train_df: pd.DataFrame,
    val_df: pd.DataFrame,
    feature_cols: List[str],
) -> Tuple[LogisticRegression, StandardScaler, float, Dict[str, float]]:
    X_train = train_df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    y_train = train_df["event_within_2buckets"].astype(int).values
    X_val = val_df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    y_val = val_df["event_within_2buckets"].astype(int).values

    scaler = StandardScaler()
    X_train_s = scaler.fit_transform(X_train)
    X_val_s = scaler.transform(X_val)

    model = LogisticRegression(max_iter=800, class_weight="balanced", random_state=42, C=0.3)
    model.fit(X_train_s, y_train)

    val_prob = model.predict_proba(X_val_s)[:, 1]
    best_threshold = 0.5
    best_metrics = {"f1": -1.0, "precision": 0.0, "recall": 0.0}
    for threshold in np.arange(0.15, 0.71, 0.05):
        val_pred = (val_prob >= threshold).astype(int)
        f1 = float(f1_score(y_val, val_pred, zero_division=0))
        precision = float(precision_score(y_val, val_pred, zero_division=0))
        recall = float(recall_score(y_val, val_pred, zero_division=0))
        current = (f1, precision, recall)
        previous = (best_metrics["f1"], best_metrics["precision"], best_metrics["recall"])
        if current > previous:
            best_threshold = float(threshold)
            best_metrics = {"f1": f1, "precision": precision, "recall": recall}

    return model, scaler, best_threshold, best_metrics


def train_live_pdm_model(silver_long_df: pd.DataFrame) -> Dict[str, Any]:
    _ensure_dir()
    df = _build_machine_bucket_frame(silver_long_df)
    if df.empty:
        raise ValueError("Silver-long dataframe did not produce enough machine-bucket rows for PdM training.")
    if df["event_within_2buckets"].nunique() < 2:
        raise ValueError("Proxy PdM label has only one class; widen the training window before training.")

    feature_cols = _feature_columns(df)
    train_df, val_df, test_df = _split_train_val_test(df)
    model, scaler, threshold, val_metrics = _fit_scaled_logistic_regression(train_df, val_df, feature_cols)

    X_test = test_df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    y_test = test_df["event_within_2buckets"].astype(int).values
    X_test_s = scaler.transform(X_test)
    prob = model.predict_proba(X_test_s)[:, 1]
    pred = (prob >= threshold).astype(int)
    metrics = {
        "precision": round(float(precision_score(y_test, pred, zero_division=0)), 6),
        "recall": round(float(recall_score(y_test, pred, zero_division=0)), 6),
        "f1": round(float(f1_score(y_test, pred, zero_division=0)), 6),
        "roc_auc": round(float(roc_auc_score(y_test, prob)), 6) if len(np.unique(y_test)) > 1 else None,
        "positive_rate": round(float(df["event_within_2buckets"].mean()), 6),
        "train_rows": int(len(train_df)),
        "validation_rows": int(len(val_df)),
        "test_rows": int(len(test_df)),
        "calibrated_threshold": round(float(threshold), 6),
        "validation_precision": round(float(val_metrics["precision"]), 6),
        "validation_recall": round(float(val_metrics["recall"]), 6),
        "validation_f1": round(float(val_metrics["f1"]), 6),
        "selected_feature_count": len(feature_cols),
        "selected_features": feature_cols,
        "label_name": "event_within_2buckets",
        "model_type": "LogisticRegression",
        "model_used": "LIVE_INFLUX_PDM_LR",
    }

    joblib.dump(
        {
            "model": model,
            "scaler": scaler,
            "feature_columns": feature_cols,
            "threshold": threshold,
            "training_rows": len(df),
        },
        _MODEL_PATH,
    )
    joblib.dump({"feature_columns": feature_cols, "threshold": threshold}, _SCALER_PATH)
    pd.DataFrame({"actual": y_test, "prediction": pred, "probability": prob}).to_csv(_RESULTS_PATH, index=False)
    _METRICS_PATH.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    return metrics


def score_live_pdm_frame(silver_long_df: pd.DataFrame) -> Tuple[Optional[List[Dict[str, Any]]], Optional[Dict[str, Any]]]:
    if not live_pdm_model_exists():
        return None, {"status": "missing_live_pdm_model", "detail": f"Expected {_MODEL_PATH} and {_SCALER_PATH}."}

    df = _build_machine_bucket_frame(silver_long_df)
    if df.empty:
        return None, {"status": "empty_machine_bucket_frame", "detail": "Silver-long frame did not produce usable machine-bucket rows."}

    bundle = joblib.load(_MODEL_PATH)
    feature_cols: List[str] = bundle["feature_columns"]
    missing = [col for col in feature_cols if col not in df.columns]
    if missing:
        return None, {"status": "missing_features", "detail": f"Missing PdM features: {missing[:10]}", "missingCount": len(missing)}

    X = df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    X_s = bundle["scaler"].transform(X)
    prob = bundle["model"].predict_proba(X_s)[:, 1]
    threshold = float(bundle.get("threshold", 0.5))
    pred = (prob >= threshold).astype(int)
    scored = df.copy()
    scored["event_probability"] = prob
    scored["prediction"] = pred

    latest = (
        scored
        .sort_values(["pa", "machine", "bucket_ts"])
        .groupby(["pa", "machine"], dropna=False)
        .tail(1)
    )
    items: List[Dict[str, Any]] = []
    for _, row in latest.sort_values("event_probability", ascending=False).iterrows():
        risk = float(row["event_probability"])
        health = round(max(0.05, min(0.99, 1.0 - risk)), 3)
        rul = round(max(4.0, min(120.0, (1.0 - risk) * 120.0)), 1)
        bucket_time = pd.to_datetime(row["bucket_start_utc"], utc=True, errors="coerce")
        next_maintenance = bucket_time + pd.Timedelta(hours=max(4.0, min(72.0, rul / 2.0)))
        if risk >= 0.7:
            recommendation = "Inspect this asset soon; the model indicates elevated interruption risk."
        elif risk >= 0.45:
            recommendation = "Schedule a maintenance review and monitor this asset over the next few telemetry windows."
        else:
            recommendation = "No immediate maintenance action. Continue routine monitoring."
        machine_name = str(row["machineName"] or "").strip()
        machine_id = str(row["machine"] or "unknown-machine").strip() or "unknown-machine"
        items.append(
            {
                "assetId": machine_id,
                "assetName": machine_name or f"Machine {machine_id}",
                "zoneId": str(row["pa"]).lstrip("P"),
                "nextMaintenanceUtc": next_maintenance.isoformat(),
                "rulHours": rul,
                "healthScore": health,
                "recommendation": recommendation,
                "updatedAt": bucket_time.isoformat() if not pd.isna(bucket_time) else pd.Timestamp.now(tz="UTC").isoformat(),
            }
        )

    summary = {
        "status": "ok",
        "modelUsed": "LIVE_INFLUX_PDM_LR",
        "threshold": round(float(threshold), 6),
        "itemCount": len(items),
        "highestRisk": round(float(latest["event_probability"].max()), 6) if not latest.empty else 0.0,
        "artifactPaths": {
            "trainedModel": str(_MODEL_PATH),
            "scaler": str(_SCALER_PATH),
            "metrics": str(_METRICS_PATH),
            "results": str(_RESULTS_PATH),
        },
    }
    return items[:8], summary
