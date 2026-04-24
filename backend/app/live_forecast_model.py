from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import HuberRegressor, Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler

logger = logging.getLogger(__name__)

_REPO_ROOT = Path(__file__).resolve().parents[2]
_MODEL_DIR = _REPO_ROOT / "models" / "live" / "forecast"
_MODEL_PATH = _MODEL_DIR / "trained_model.pkl"
_SCALER_PATH = _MODEL_DIR / "scaler.pkl"
_METRICS_PATH = _MODEL_DIR / "evaluation_metrics.json"
_RESULTS_PATH = _MODEL_DIR / "forecast_results.csv"

_META_COLUMNS = {
    "tenant_id",
    "vcpps_id",
    "stream_id",
    "run_id",
    "bucket_ts",
    "bucket_start_utc",
    "regime",
    "modeling_type_id",
    "schema_version",
}


def live_forecast_model_exists() -> bool:
    return _MODEL_PATH.exists() and _SCALER_PATH.exists()


def _ensure_dir() -> None:
    _MODEL_DIR.mkdir(parents=True, exist_ok=True)


def _build_training_frame(gold_df: pd.DataFrame) -> pd.DataFrame:
    df = gold_df.copy().sort_values("bucket_start_utc" if "bucket_start_utc" in gold_df.columns else "bucket_ts").reset_index(drop=True)
    if "throughput_proxy" not in df.columns:
        raise ValueError("Gold dataframe must contain `throughput_proxy` for live forecasting.")
    for lag in [1, 2, 3, 6, 12]:
        df[f"throughput_lag_{lag}"] = df["throughput_proxy"].shift(lag)
        if "dqi" in df.columns:
            df[f"dqi_lag_{lag}"] = df["dqi"].shift(lag)
    for window in [3, 6, 12]:
        df[f"throughput_roll_mean_{window}"] = df["throughput_proxy"].rolling(window, min_periods=1).mean()
        df[f"throughput_roll_std_{window}"] = df["throughput_proxy"].rolling(window, min_periods=1).std().fillna(0.0)
    bucket_times = pd.to_datetime(df["bucket_start_utc"], utc=True, errors="coerce") if "bucket_start_utc" in df.columns else pd.to_datetime(df["bucket_ts"], utc=True, errors="coerce")
    df["hour_sin"] = np.sin(2 * np.pi * bucket_times.dt.hour / 24)
    df["hour_cos"] = np.cos(2 * np.pi * bucket_times.dt.hour / 24)
    df["dow_sin"] = np.sin(2 * np.pi * bucket_times.dt.dayofweek / 7)
    df["dow_cos"] = np.cos(2 * np.pi * bucket_times.dt.dayofweek / 7)
    df["forecast_target"] = df["throughput_proxy"].shift(-1)
    return df.dropna(subset=["forecast_target"]).copy()


def _pick_feature_columns(df: pd.DataFrame, feature_cap: int = 64) -> List[str]:
    stable_cols = [
        "throughput_proxy",
        "anomaly_density_proxy",
        "instability_proxy",
        "sensor_failures_proxy",
        "flatline_proxy",
        "dqi",
        "throughput_lag_1",
        "throughput_lag_2",
        "throughput_lag_3",
        "throughput_lag_6",
        "throughput_lag_12",
        "dqi_lag_1",
        "dqi_lag_2",
        "dqi_lag_3",
        "dqi_lag_6",
        "dqi_lag_12",
        "throughput_roll_mean_3",
        "throughput_roll_mean_6",
        "throughput_roll_mean_12",
        "throughput_roll_std_3",
        "throughput_roll_std_6",
        "throughput_roll_std_12",
        "hour_sin",
        "hour_cos",
        "dow_sin",
        "dow_cos",
    ]
    return [
        col for col in stable_cols
        if col in df.columns and col not in _META_COLUMNS and col != "forecast_target" and pd.api.types.is_numeric_dtype(df[col])
    ]


def _predict_with_strategy(
    df: pd.DataFrame,
    *,
    strategy: str,
    model: Any,
    scaler: Optional[StandardScaler],
    feature_cols: List[str],
) -> np.ndarray:
    if strategy == "naive_last":
        return df["throughput_proxy"].astype(float).values
    if strategy == "rolling_mean_3":
        if "throughput_roll_mean_3" in df.columns:
            return df["throughput_roll_mean_3"].astype(float).values
        return df["throughput_proxy"].astype(float).values
    X = df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    if scaler is not None:
        X = scaler.transform(X)
    return model.predict(X)


def train_live_forecast_model(gold_df: pd.DataFrame) -> Dict[str, Any]:
    _ensure_dir()
    df = _build_training_frame(gold_df)
    feature_cols = _pick_feature_columns(df)
    if not feature_cols:
        raise ValueError("No numeric features available for live forecast training.")
    if len(df) < 16:
        raise ValueError("Not enough Gold rows to train a stable live forecast model.")

    X = df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    y = df["forecast_target"].astype(float).values
    X_train, X_temp, y_train, y_temp = train_test_split(X, y, train_size=0.70, random_state=42, shuffle=False)
    X_val, X_test, y_val, y_test = train_test_split(X_temp, y_temp, train_size=0.50, random_state=42, shuffle=False)

    scaler = StandardScaler()
    X_train_s = scaler.fit_transform(X_train)
    X_val_s = scaler.transform(X_val)
    X_test_s = scaler.transform(X_test)

    candidate_defs = [
        {"name": "naive_last", "kind": "baseline"},
        {"name": "rolling_mean_3", "kind": "baseline"},
        {"name": "ridge", "kind": "model", "estimator": Ridge(alpha=1.0), "scaled": True},
        {"name": "huber", "kind": "model", "estimator": HuberRegressor(max_iter=500), "scaled": True},
        {
            "name": "rf",
            "kind": "model",
            "estimator": RandomForestRegressor(
                n_estimators=300,
                max_depth=10,
                min_samples_leaf=2,
                random_state=42,
                n_jobs=-1,
            ),
            "scaled": False,
        },
    ]
    train_df = df.iloc[: len(X_train)].copy()
    val_df = df.iloc[len(X_train): len(X_train) + len(X_val)].copy()
    test_df = df.iloc[len(X_train) + len(X_val):].copy()

    best_model = None
    best_scaler: Optional[StandardScaler] = None
    best_strategy = "naive_last"
    best_params: Dict[str, Any] = {"strategy": "naive_last", "model_type": "baseline"}
    best_rmse = float("inf")
    for candidate in candidate_defs:
        if candidate["kind"] == "baseline":
            pred_val = _predict_with_strategy(val_df, strategy=str(candidate["name"]), model=None, scaler=None, feature_cols=feature_cols)
        else:
            estimator = candidate["estimator"]
            if candidate["scaled"]:
                estimator.fit(X_train_s, y_train)
                pred_val = estimator.predict(X_val_s)
            else:
                estimator.fit(X_train, y_train)
                pred_val = estimator.predict(X_val)
        rmse = float(np.sqrt(mean_squared_error(y_val, pred_val)))
        if rmse < best_rmse:
            best_rmse = rmse
            best_strategy = str(candidate["name"])
            if candidate["kind"] == "model":
                best_model = estimator
                best_scaler = scaler if candidate["scaled"] else None
                best_params = {"strategy": best_strategy, "model_type": type(estimator).__name__}
            else:
                best_model = None
                best_scaler = None
                best_params = {"strategy": best_strategy, "model_type": "baseline"}

    pred_test = _predict_with_strategy(
        test_df,
        strategy=best_strategy,
        model=best_model,
        scaler=best_scaler,
        feature_cols=feature_cols,
    )
    rmse = float(np.sqrt(mean_squared_error(y_test, pred_test)))
    mae = float(mean_absolute_error(y_test, pred_test))
    mask = y_test != 0
    mape = float(np.mean(np.abs((y_test[mask] - pred_test[mask]) / y_test[mask])) * 100) if mask.any() else float("nan")

    model_bundle = {
        "model": best_model,
        "scaler": best_scaler,
        "feature_columns": feature_cols,
        "best_params": best_params,
        "strategy": best_strategy,
        "target_name": "forecast_target",
        "target_bounds": {"min": float(np.min(y_train)), "max": float(np.max(y_train))},
    }
    joblib.dump(model_bundle, _MODEL_PATH)
    joblib.dump({"feature_columns": feature_cols, "strategy": best_strategy}, _SCALER_PATH)

    results = pd.DataFrame({"actual": y_test, "predicted": pred_test, "residual": y_test - pred_test})
    results.to_csv(_RESULTS_PATH, index=False)

    metrics = {
        "RMSE": round(rmse, 6),
        "MAE": round(mae, 6),
        "MAPE_%": round(mape, 4) if not np.isnan(mape) else None,
        "selected_feature_count": len(feature_cols),
        "selected_features": feature_cols,
        "best_params": best_params,
        "model_type": str(best_params.get("model_type")),
        "model_used": "LIVE_INFLUX_FORECAST_RF" if best_strategy == "rf" else f"LIVE_{best_strategy.upper()}",
    }
    _METRICS_PATH.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    return metrics


def score_live_forecast_frame(gold_df: pd.DataFrame) -> tuple[Optional[pd.DataFrame], Optional[Dict[str, Any]]]:
    if not live_forecast_model_exists():
        return None, {"status": "missing_live_forecast_model", "detail": f"Expected {_MODEL_PATH} and {_SCALER_PATH}."}

    bundle = joblib.load(_MODEL_PATH)
    feature_cols: List[str] = bundle["feature_columns"]
    df = _build_training_frame(gold_df)
    if df.empty:
        return None, {"status": "empty_training_frame", "detail": "Gold frame did not produce usable forecast rows."}
    if len(df) < 2:
        return None, {"status": "insufficient_history", "detail": "Need at least two forecast buckets to render run-level forecast."}
    missing = [col for col in feature_cols if col not in df.columns]
    if missing:
        return None, {"status": "missing_features", "detail": f"Missing feature columns: {missing[:10]}", "missingCount": len(missing)}

    strategy = str(bundle.get("strategy") or "naive_last")
    pred = _predict_with_strategy(
        df,
        strategy=strategy,
        model=bundle.get("model"),
        scaler=bundle.get("scaler"),
        feature_cols=feature_cols,
    )
    bounds = bundle.get("target_bounds") or {}
    lower = float(bounds.get("min")) if bounds.get("min") is not None else None
    upper = float(bounds.get("max")) if bounds.get("max") is not None else None
    if strategy not in {"naive_last", "rolling_mean_3"} and lower is not None and upper is not None:
        pred = np.clip(pred, lower, upper)
    df = df.copy()
    df["predicted_throughput"] = pred
    df["actual"] = df["forecast_target"].astype(float)
    df["predicted"] = df["predicted_throughput"].astype(float)
    df["residual"] = df["actual"] - df["predicted"]
    latest = df.sort_values("bucket_start_utc" if "bucket_start_utc" in df.columns else "bucket_ts").iloc[-1]
    summary = {
        "status": "ok",
        "modelUsed": "LIVE_INFLUX_FORECAST_RF" if strategy == "rf" else f"LIVE_{strategy.upper()}",
        "strategy": strategy,
        "selectedFeatureCount": len(feature_cols),
        "latestBucket": {
            "bucketStartUtc": str(latest.get("bucket_start_utc") or latest.get("bucket_ts")),
            "actual": float(latest.get("actual") or 0.0),
            "predicted": float(latest.get("predicted") or 0.0),
            "residual": float(latest.get("residual") or 0.0),
        },
        "artifactPaths": {
            "trainedModel": str(_MODEL_PATH),
            "scaler": str(_SCALER_PATH),
            "metrics": str(_METRICS_PATH),
            "results": str(_RESULTS_PATH),
        },
    }
    return df, summary
