from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import TransformedTargetRegressor
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import HuberRegressor, Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error
from sklearn.preprocessing import StandardScaler

logger = logging.getLogger(__name__)

_REPO_ROOT = Path(__file__).resolve().parents[2]
_DEFAULT_MODEL_DIR = _REPO_ROOT / "models" / "live" / "forecast"
_MODEL_DIR = _DEFAULT_MODEL_DIR
_MODEL_PATH = _MODEL_DIR / "trained_model.pkl"
_SCALER_PATH = _MODEL_DIR / "scaler.pkl"
_METRICS_PATH = _MODEL_DIR / "evaluation_metrics.json"
_RESULTS_PATH = _MODEL_DIR / "forecast_results.csv"
_BACKTEST_ROWS_PATH = _MODEL_DIR / "backtest_rows.csv"
_BACKTEST_REPORT_PATH = _MODEL_DIR / "backtest_report.json"


def _active_model_paths() -> Dict[str, Path]:
    if _MODEL_DIR != _DEFAULT_MODEL_DIR or _MODEL_PATH != (_DEFAULT_MODEL_DIR / "trained_model.pkl"):
        return {
            "dir": _MODEL_DIR,
            "model": _MODEL_PATH,
            "scaler": _SCALER_PATH,
            "metrics": _METRICS_PATH,
            "results": _RESULTS_PATH,
            "backtest_rows": _BACKTEST_ROWS_PATH,
            "backtest_report": _BACKTEST_REPORT_PATH,
        }
    env_root = (os.getenv("TAAIB_MODELS_LIVE_DIR") or "").strip()
    if env_root:
        base = Path(env_root).expanduser() / "forecast"
        return {
            "dir": base,
            "model": base / "trained_model.pkl",
            "scaler": base / "scaler.pkl",
            "metrics": base / "evaluation_metrics.json",
            "results": base / "forecast_results.csv",
            "backtest_rows": base / "backtest_rows.csv",
            "backtest_report": base / "backtest_report.json",
        }
    return {
        "dir": _MODEL_DIR,
        "model": _MODEL_PATH,
        "scaler": _SCALER_PATH,
        "metrics": _METRICS_PATH,
        "results": _RESULTS_PATH,
        "backtest_rows": _BACKTEST_ROWS_PATH,
        "backtest_report": _BACKTEST_REPORT_PATH,
    }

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
_GROUP_CANDIDATES = ("run_id", "stream_id", "activeSku", "sku", "tenant_id", "vcpps_id")
_MIN_ROWS_FOR_BASELINE = 8
_MIN_ROWS_FOR_MODEL = 24
_MODEL_SELECTION_MARGIN = 0.03


def _infer_signal_mode(df: pd.DataFrame, target_col: str) -> str:
    if target_col == "throughput_proxy":
        return "proxy"
    if target_col == "throughput_units_per_hour":
        return "real_counter"
    if "throughput_kpi_source" not in df.columns:
        return "kpi_derived"
    source = df["throughput_kpi_source"].dropna().astype(str).str.strip().str.lower()
    if source.empty:
        return "kpi_derived"
    distinct = sorted(set(source.tolist()))
    if len(distinct) == 1 and "proxy" in distinct[0]:
        return "proxy"
    if len(distinct) == 1 and "real" in distinct[0]:
        return "real_counter"
    if any("proxy" in item for item in distinct) and any("real" in item for item in distinct):
        return "mixed"
    return "kpi_derived"


def _validate_scoped_frame(df: pd.DataFrame) -> tuple[bool, str]:
    invariant_cols = ("tenant_id", "vcpps_id", "stream_id", "run_id")
    for col in invariant_cols:
        if col not in df.columns:
            continue
        tokens = df[col].dropna().astype(str).str.strip()
        if tokens.empty:
            continue
        distinct = tokens[tokens != ""].drop_duplicates()
        if len(distinct) > 1:
            return False, f"scope_mismatch:{col}:{len(distinct)}"
    return True, "ok"


def live_forecast_model_exists() -> bool:
    paths = _active_model_paths()
    return paths["model"].exists() and paths["scaler"].exists()


def _ensure_dir() -> None:
    _active_model_paths()["dir"].mkdir(parents=True, exist_ok=True)


def _resolve_target_column(df: pd.DataFrame) -> tuple[str, str]:
    candidates = [
        ("throughput_kpi_units_per_hour", "kpi_aligned_units_per_hour"),
        ("throughput_units_per_hour", "counter_units_per_hour"),
        ("throughput_proxy", "proxy_units_per_hour"),
    ]
    first_present: Optional[tuple[str, str]] = None
    for col, mode in candidates:
        if col not in df.columns:
            continue
        if first_present is None:
            first_present = (col, mode)
        series = pd.to_numeric(df[col], errors="coerce").replace([np.inf, -np.inf], np.nan)
        if len(series) == 0 or not bool(series.notna().any()):
            continue
        if float(series.fillna(0.0).abs().sum()) <= 1e-9:
            continue
        return col, mode

    if first_present is not None:
        col, mode = first_present
        series = pd.to_numeric(df[col], errors="coerce").replace([np.inf, -np.inf], np.nan)
        if bool(series.notna().any()):
            return col, mode

    raise ValueError(
        "No usable throughput signal found for forecasting target. "
        "Expected one of throughput_kpi_units_per_hour, throughput_units_per_hour, throughput_proxy."
    )


def _build_feature_frame(gold_df: pd.DataFrame) -> tuple[pd.DataFrame, str, str]:
    df = gold_df.copy()
    ts_col = "bucket_start_utc" if "bucket_start_utc" in df.columns else ("bucket_ts" if "bucket_ts" in df.columns else None)
    if ts_col is None:
        raise ValueError("missing_time_column_for_forecast")

    bucket_times = pd.to_datetime(df[ts_col], utc=True, errors="coerce")
    df["_bucket_time"] = bucket_times
    df = df[df["_bucket_time"].notna()].copy()
    if df.empty:
        raise ValueError("no_valid_time_rows_for_forecast")
    df = df.sort_values("_bucket_time").drop_duplicates(subset=["_bucket_time"], keep="last").reset_index(drop=True)
    df["bucket_start_utc"] = df["_bucket_time"].dt.strftime("%Y-%m-%d %H:%M:%S")
    df["bucket_ts"] = df["_bucket_time"]

    target_col, target_mode = _resolve_target_column(df)
    target_series = pd.to_numeric(df[target_col], errors="coerce").replace([np.inf, -np.inf], np.nan)
    coverage = float(target_series.notna().mean()) if len(target_series) else 0.0
    if coverage < 0.40:
        raise ValueError(f"insufficient_target_coverage:{coverage:.3f}")
    target_filled = target_series.interpolate(limit_direction="both")
    target_filled = target_filled.ffill().bfill()
    if not bool(target_filled.notna().any()):
        raise ValueError("no_usable_target_values_after_interpolation")
    df["throughput_model_target"] = target_filled.astype(float).clip(lower=0.0)
    df["forecast_signal_mode"] = _infer_signal_mode(df, target_col)
    df["target_coverage_ratio"] = coverage

    # Leakage-safe temporal features: only past/current values at each row (pad initial prefix with t=0 value, never 0.0).
    initial_target = float(df["throughput_model_target"].iloc[0])
    dqi_series = pd.to_numeric(df["dqi"], errors="coerce").ffill().bfill() if "dqi" in df.columns else None
    initial_dqi = float(dqi_series.iloc[0]) if dqi_series is not None and bool(dqi_series.notna().any()) else 0.0
    for lag in [1, 2, 3, 6, 12]:
        df[f"throughput_lag_{lag}"] = df["throughput_model_target"].shift(lag).fillna(initial_target)
        if dqi_series is not None:
            df[f"dqi_lag_{lag}"] = dqi_series.shift(lag).fillna(initial_dqi)
    for window in [3, 6, 12]:
        df[f"throughput_roll_mean_{window}"] = df["throughput_model_target"].rolling(window, min_periods=1).mean()
        df[f"throughput_roll_std_{window}"] = df["throughput_model_target"].rolling(window, min_periods=1).std().fillna(0.0)

    deltas = df["_bucket_time"].diff().dt.total_seconds().fillna(0.0)
    typical_step = float(deltas[deltas > 0].median()) if bool((deltas > 0).any()) else 0.0
    df["bucket_delta_seconds"] = deltas
    if typical_step > 0:
        df["sparse_gap_flag"] = (deltas > (typical_step * 2.5)).astype(float)
    else:
        df["sparse_gap_flag"] = 0.0

    df["hour_sin"] = np.sin(2 * np.pi * df["_bucket_time"].dt.hour / 24)
    df["hour_cos"] = np.cos(2 * np.pi * df["_bucket_time"].dt.hour / 24)
    df["dow_sin"] = np.sin(2 * np.pi * df["_bucket_time"].dt.dayofweek / 7)
    df["dow_cos"] = np.cos(2 * np.pi * df["_bucket_time"].dt.dayofweek / 7)
    df["typical_step_seconds"] = typical_step
    return df, target_col, target_mode


def _to_training_rows(feature_df: pd.DataFrame) -> pd.DataFrame:
    out = feature_df.copy()
    out["forecast_target"] = out["throughput_model_target"].shift(-1)
    out = out.dropna(subset=["forecast_target"]).copy()
    return out


def _build_training_frame(gold_df: pd.DataFrame) -> tuple[pd.DataFrame, str, str]:
    feature_df, target_col, target_mode = _build_feature_frame(gold_df)
    out = _to_training_rows(feature_df)
    out["target_column_used"] = target_col
    out["target_mode"] = target_mode
    return out, target_col, target_mode


def _pick_feature_columns(df: pd.DataFrame, feature_cap: int = 64) -> List[str]:
    stable_cols = [
        "throughput_model_target",
        "anomaly_density_proxy",
        "instability_proxy",
        "sensor_failures_proxy",
        "flatline_proxy",
        "dqi",
        "bucket_delta_seconds",
        "sparse_gap_flag",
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
    cols = [
        col
        for col in stable_cols
        if col in df.columns and col not in _META_COLUMNS and col != "forecast_target" and pd.api.types.is_numeric_dtype(df[col])
    ]
    return cols[:feature_cap]


def _predict_with_strategy(
    df: pd.DataFrame,
    *,
    strategy: str,
    model: Any,
    scaler: Optional[StandardScaler],
    feature_cols: List[str],
) -> np.ndarray:
    baseline = pd.to_numeric(df.get("throughput_model_target"), errors="coerce").fillna(0.0).values
    if strategy == "naive_last":
        return baseline
    if strategy == "rolling_mean_3":
        if "throughput_roll_mean_3" in df.columns:
            return pd.to_numeric(df["throughput_roll_mean_3"], errors="coerce").fillna(0.0).values
        return baseline
    X = df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    if scaler is not None:
        X = scaler.transform(X)
    return model.predict(X)


def _safe_float(value: Any, default: float = 0.0) -> float:
    try:
        number = float(value)
    except Exception:
        return default
    if np.isnan(number) or np.isinf(number):
        return default
    return number


def _resolve_step_seconds(feature_df: pd.DataFrame) -> int:
    if "typical_step_seconds" in feature_df.columns:
        raw = pd.to_numeric(feature_df["typical_step_seconds"], errors="coerce").dropna()
        if not raw.empty:
            step = int(round(float(raw.iloc[-1])))
            if step > 0:
                return step
    if "bucket_ts" in feature_df.columns:
        times = pd.to_datetime(feature_df["bucket_ts"], utc=True, errors="coerce")
        deltas = times.diff().dt.total_seconds().dropna()
        positive = deltas[deltas > 0]
        if not positive.empty:
            return max(60, int(round(float(positive.median()))))
    return 300


def _resolve_horizon_steps(step_seconds: int, horizon_seconds: Optional[int]) -> int:
    if horizon_seconds is None or horizon_seconds <= 0:
        return 12
    return max(1, min(336, int(round(float(horizon_seconds) / max(float(step_seconds), 1.0)))))


def _prepare_future_feature_row(
    *,
    next_ts: pd.Timestamp,
    history_targets: List[float],
    history_dqi: List[float],
    template_last: pd.Series,
    step_seconds: int,
    typical_step_seconds: float,
    feature_cols: List[str],
) -> pd.DataFrame:
    if not history_targets:
        raise ValueError("missing_history_targets_for_future_forecast")
    last_target = float(history_targets[-1])
    last_dqi = float(history_dqi[-1]) if history_dqi else _safe_float(template_last.get("dqi"), 0.0)

    row: Dict[str, Any] = {
        "bucket_ts": pd.to_datetime(next_ts, utc=True),
        "bucket_start_utc": pd.to_datetime(next_ts, utc=True).isoformat(),
        "throughput_model_target": last_target,
        "throughput_kpi_units_per_hour": last_target,
        "throughput_units_per_hour": last_target,
        "throughput_proxy": last_target,
        "dqi": last_dqi,
        "bucket_delta_seconds": float(step_seconds),
        "sparse_gap_flag": float(step_seconds > (max(typical_step_seconds, 1.0) * 2.5)),
    }

    row["anomaly_density_proxy"] = _safe_float(template_last.get("anomaly_density_proxy"), 0.0)
    row["instability_proxy"] = _safe_float(template_last.get("instability_proxy"), 0.0)
    row["sensor_failures_proxy"] = _safe_float(template_last.get("sensor_failures_proxy"), 0.0)
    row["flatline_proxy"] = _safe_float(template_last.get("flatline_proxy"), 0.0)

    for lag in [1, 2, 3, 6, 12]:
        if len(history_targets) >= lag:
            row[f"throughput_lag_{lag}"] = float(history_targets[-lag])
        else:
            row[f"throughput_lag_{lag}"] = float(history_targets[0])

        if history_dqi and len(history_dqi) >= lag:
            row[f"dqi_lag_{lag}"] = float(history_dqi[-lag])
        elif history_dqi:
            row[f"dqi_lag_{lag}"] = float(history_dqi[0])
        else:
            row[f"dqi_lag_{lag}"] = last_dqi

    for window in [3, 6, 12]:
        tail = history_targets[-window:] if len(history_targets) >= window else history_targets
        arr = np.asarray(tail, dtype=float)
        row[f"throughput_roll_mean_{window}"] = float(arr.mean()) if arr.size else last_target
        row[f"throughput_roll_std_{window}"] = float(arr.std()) if arr.size else 0.0

    row["hour_sin"] = float(np.sin(2 * np.pi * next_ts.hour / 24))
    row["hour_cos"] = float(np.cos(2 * np.pi * next_ts.hour / 24))
    row["dow_sin"] = float(np.sin(2 * np.pi * next_ts.dayofweek / 7))
    row["dow_cos"] = float(np.cos(2 * np.pi * next_ts.dayofweek / 7))

    for col in feature_cols:
        if col in row:
            continue
        row[col] = _safe_float(template_last.get(col), 0.0)
    return pd.DataFrame([row])


def _forecast_future_points(
    feature_df: pd.DataFrame,
    bundle: Dict[str, Any],
    *,
    horizon_seconds: Optional[int],
    confidence_band: float,
) -> tuple[pd.DataFrame, int]:
    if feature_df.empty:
        return pd.DataFrame(), 0

    step_seconds = _resolve_step_seconds(feature_df)
    step_count = _resolve_horizon_steps(step_seconds, horizon_seconds)

    if "bucket_ts" not in feature_df.columns:
        return pd.DataFrame(), 0
    ordered = feature_df.copy()
    ordered["_forecast_time"] = pd.to_datetime(ordered["bucket_ts"], utc=True, errors="coerce")
    ordered = ordered[ordered["_forecast_time"].notna()].copy()
    ordered = ordered.drop_duplicates(subset=["_forecast_time"], keep="last").sort_values("_forecast_time")
    if ordered.empty:
        return pd.DataFrame(), 0

    last_ts = pd.to_datetime(ordered["_forecast_time"].iloc[-1], utc=True, errors="coerce")
    if pd.isna(last_ts):
        return pd.DataFrame(), 0

    target_hist = pd.to_numeric(ordered.get("throughput_model_target"), errors="coerce").replace([np.inf, -np.inf], np.nan)
    history_df = ordered.loc[target_hist.notna(), ["_forecast_time"]].copy()
    history_df["value"] = target_hist[target_hist.notna()].astype(float).values
    if len(history_df) < _MIN_ROWS_FOR_BASELINE:
        return pd.DataFrame(), 0

    values = history_df["value"].to_numpy(dtype=float)
    recent_window = values[-min(len(values), 24):]
    trend_window = values[-min(len(values), 12):]
    current_level = float(pd.Series(recent_window).ewm(alpha=0.35, adjust=False).mean().iloc[-1])
    last_value = float(values[-1])
    recent_mean = float(np.mean(recent_window))
    recent_min = float(np.min(recent_window))
    recent_max = float(np.max(recent_window))
    recent_range = max(recent_max - recent_min, 0.0)
    recent_std = float(np.std(recent_window))

    if len(trend_window) >= 4:
        x = np.arange(len(trend_window), dtype=float)
        raw_slope = float(np.polyfit(x, trend_window, 1)[0])
    else:
        raw_slope = 0.0
    slope_limit = max(recent_std * 0.35, recent_range * 0.08, abs(current_level) * 0.025, 0.25)
    slope = float(np.clip(raw_slope, -slope_limit, slope_limit))
    if abs(slope) < max(recent_std * 0.05, abs(current_level) * 0.003, 0.05):
        slope = 0.0

    bounds = bundle.get("target_bounds") or {}
    trained_lower = float(bounds.get("min")) if bounds.get("min") is not None else None
    trained_upper = float(bounds.get("max")) if bounds.get("max") is not None else None
    tolerance = max(recent_std * 2.0, recent_range * 0.25, abs(current_level) * 0.12, 1.0)
    lower = max(0.0, recent_min - tolerance)
    upper = recent_max + tolerance
    if trained_lower is not None:
        lower = max(0.0, min(lower, trained_lower))
    if trained_upper is not None and trained_upper > 0:
        upper = max(upper, min(trained_upper * 1.15, upper + tolerance))
    if upper <= lower:
        upper = lower + max(abs(current_level) * 0.20, 1.0)

    trend_supported_drop = slope < -max(abs(recent_mean) * 0.01, recent_std * 0.15, 0.25)
    if not trend_supported_drop and recent_mean > 0:
        lower = max(lower, recent_mean * 0.72)

    future_rows: List[Dict[str, Any]] = []
    ts_cursor = last_ts
    previous = last_value
    level_anchor = (0.88 * last_value) + (0.12 * current_level)
    base_band = max(float(confidence_band or 0.0) * 0.5, recent_std * 0.8, recent_range * 0.10, 0.0)
    max_step_change = max(abs(last_value) * 0.035, recent_std * 0.45, recent_range * 0.06, 0.5)
    for idx in range(step_count):
        ts_cursor = ts_cursor + pd.Timedelta(seconds=step_seconds)
        horizon_pos = idx + 1
        damped_steps = (1.0 - (0.88 ** horizon_pos)) / (1.0 - 0.88)
        raw_value = last_value + (slope * damped_steps)
        if horizon_pos > 3:
            raw_value = (0.90 * raw_value) + (0.10 * level_anchor)
        candidate = (0.74 * previous) + (0.26 * raw_value)
        step_delta = float(np.clip(candidate - previous, -max_step_change, max_step_change))
        pred_value = previous + step_delta
        pred_value = float(np.clip(max(0.0, pred_value), lower, upper))

        band = base_band * (1.0 + 0.08 * np.sqrt(float(horizon_pos)))
        lower_ci = max(0.0, pred_value - band)
        upper_ci = max(lower_ci, pred_value + band)
        future_rows.append(
            {
                "timestampUtc": pd.to_datetime(ts_cursor, utc=True).isoformat(),
                "step": int(idx + 1),
                "predicted": float(pred_value),
                "predictedLower": float(lower_ci),
                "predictedUpper": float(upper_ci),
                "confidenceBand": float(band),
            }
        )
        previous = pred_value

    return pd.DataFrame(future_rows), step_seconds


def _regime_confidence_multiplier(feature_df: pd.DataFrame) -> tuple[float, str]:
    if "regime" not in feature_df.columns or feature_df.empty:
        return 1.0, "unknown"
    regimes = feature_df["regime"].dropna().astype(str).str.strip()
    if regimes.empty:
        return 1.0, "unknown"
    latest = str(regimes.iloc[-1]).lower()
    bad_tokens = ("bad", "degraded", "fault", "unstable", "transient")
    if any(token in latest for token in bad_tokens):
        return 1.6, latest
    return 1.0, latest


def _timestamp_regularity_score(times: pd.Series) -> float:
    parsed = pd.to_datetime(times, utc=True, errors="coerce").dropna().sort_values()
    if len(parsed) < 4:
        return 0.35
    deltas = parsed.diff().dt.total_seconds().dropna()
    positive = deltas[deltas > 0]
    if len(positive) < 3:
        return 0.45
    median_delta = float(positive.median())
    if median_delta <= 0:
        return 0.45
    irregularity = float((positive - median_delta).abs().median() / median_delta)
    return float(np.clip(1.0 - (irregularity * 1.8), 0.25, 1.0))


def _forecast_reliability_score(
    df: pd.DataFrame,
    feature_df: pd.DataFrame,
    *,
    signal_mode: str,
    horizon_seconds: Optional[int],
    step_seconds: int,
    model_mae: float,
    naive_mae: float,
    future_df: pd.DataFrame,
) -> tuple[float, Dict[str, Any]]:
    actual = pd.to_numeric(df.get("actual"), errors="coerce").replace([np.inf, -np.inf], np.nan).dropna()
    if actual.empty or future_df.empty:
        return 0.0, {"status": "unavailable"}

    history_count = int(len(actual))
    recent = actual.tail(min(history_count, 24)).astype(float)
    recent_mean = max(abs(float(recent.mean())), 1e-6)
    volatility_ratio = float(recent.std(ddof=0) / recent_mean) if len(recent) > 1 else 1.0
    history_score = float(np.clip((history_count - _MIN_ROWS_FOR_BASELINE) / 40.0, 0.0, 1.0))
    volatility_score = float(np.clip(1.0 - (volatility_ratio * 2.8), 0.0, 1.0))
    time_col = "bucket_start_utc" if "bucket_start_utc" in df.columns else "bucket_ts"
    regularity_score = _timestamp_regularity_score(df[time_col]) if time_col in df.columns else 0.5

    horizon_steps = int(len(future_df))
    if horizon_seconds and step_seconds > 0:
        horizon_steps = max(horizon_steps, int(round(float(horizon_seconds) / max(float(step_seconds), 1.0))))
    horizon_score = float(np.clip(1.0 - ((horizon_steps - 6) / 90.0), 0.25, 1.0))

    source_score = 0.88
    normalized_signal = str(signal_mode or "").strip().lower()
    if normalized_signal == "proxy":
        source_score = 0.58
    elif normalized_signal in {"kpi_derived", "mixed"}:
        source_score = 0.72

    scope_cols = [col for col in ("tenant_id", "vcpps_id", "stream_id", "run_id") if col in feature_df.columns]
    scoped_count = 0
    for col in scope_cols:
        values = feature_df[col].dropna().astype(str).str.strip()
        if len(values[values != ""].drop_duplicates()) == 1:
            scoped_count += 1
    scope_score = 0.65 + (0.35 * (scoped_count / max(len(scope_cols), 1))) if scope_cols else 0.65

    model_score = 0.65
    if np.isfinite(model_mae) and np.isfinite(naive_mae) and naive_mae > 0:
        model_score = 0.58 + float(np.clip((naive_mae - model_mae) / naive_mae, -0.25, 0.30))
    model_score = float(np.clip(model_score, 0.35, 0.88))

    score = (
        0.14 * history_score
        + 0.13 * regularity_score
        + 0.15 * volatility_score
        + 0.28 * horizon_score
        + 0.20 * source_score
        + 0.05 * scope_score
        + 0.05 * model_score
    )
    score = float(np.clip(0.30 + (score * 0.60), 0.30, 0.90))
    if horizon_steps >= 96:
        score = min(score, 0.72)
    if normalized_signal == "proxy" and horizon_steps >= 96:
        score = min(score, 0.65)
    if history_count < 16:
        score = min(score, 0.58)
    factors = {
        "historyScore": round(history_score, 3),
        "regularityScore": round(regularity_score, 3),
        "volatilityRatio": round(volatility_ratio, 4),
        "volatilityScore": round(volatility_score, 3),
        "horizonScore": round(horizon_score, 3),
        "sourceScore": round(source_score, 3),
        "scopeScore": round(float(scope_score), 3),
        "modelScore": round(model_score, 3),
        "historyRows": history_count,
        "horizonSteps": horizon_steps,
    }
    return score, factors


def _bundle_needs_retrain(bundle: Dict[str, Any], df: pd.DataFrame, target_col: str) -> tuple[bool, str]:
    feature_cols = [str(col) for col in (bundle.get("feature_columns") or []) if str(col).strip()]
    if not feature_cols:
        return True, "missing_feature_columns"

    bundle_target = str(bundle.get("target_column") or "").strip()
    if bundle_target and bundle_target != target_col:
        return True, f"target_column_changed:{bundle_target}->{target_col}"

    current_signal_mode = _infer_signal_mode(df, target_col)
    bundle_signal_mode = str(bundle.get("signal_mode") or "").strip().lower()
    if bundle_signal_mode and bundle_signal_mode != current_signal_mode:
        return True, f"signal_mode_changed:{bundle_signal_mode}->{current_signal_mode}"

    if (
        target_col == "throughput_kpi_units_per_hour"
        and "throughput_kpi_units_per_hour" not in feature_cols
        and "throughput_model_target" not in feature_cols
    ):
        return True, "kpi_target_missing_from_bundle_features"

    bounds = bundle.get("target_bounds") or {}
    lower = bounds.get("min")
    upper = bounds.get("max")
    current = pd.to_numeric(df.get("throughput_model_target"), errors="coerce").replace([np.inf, -np.inf], np.nan).dropna()
    if not current.empty and upper is not None:
        try:
            upper_f = float(upper)
            p95 = float(current.quantile(0.95))
            if upper_f > 0 and p95 > (upper_f * 1.5):
                return True, f"target_scale_exceeds_bundle_bounds:p95={p95:.3f},bound_max={upper_f:.3f}"
        except Exception:
            return True, "invalid_bundle_target_bounds"

    stats = bundle.get("target_stats") or {}
    try:
        bundle_p95 = float(stats.get("p95")) if stats.get("p95") is not None else None
    except Exception:
        bundle_p95 = None
    if bundle_p95 is None or bundle_p95 <= 0:
        return True, "missing_target_stats"
    if not current.empty:
        current_p95 = float(current.quantile(0.95))
        if current_p95 <= 0:
            return True, "invalid_current_target_scale"
        ratio = current_p95 / bundle_p95
        if ratio < 0.50 or ratio > 1.50:
            return True, f"target_scale_shift:ratio={ratio:.3f},current_p95={current_p95:.3f},bundle_p95={bundle_p95:.3f}"

    current_scoped, current_scope_status = _validate_scoped_frame(df)
    bundle_scope = bundle.get("scope_validation") or {}
    if current_scoped and not bool(bundle_scope.get("is_scoped", False)):
        return True, f"scope_upgraded_to_scoped:{current_scope_status}"
    return False, ""


def _time_split(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    if len(df) < 24:
        raise ValueError("Need at least 24 Gold rows to train a stable live forecast model.")
    train_end = max(1, int(len(df) * 0.70))
    val_end = max(train_end + 1, int(len(df) * 0.85))
    val_end = min(val_end, len(df) - 1)
    train_df = df.iloc[:train_end].copy()
    val_df = df.iloc[train_end:val_end].copy()
    test_df = df.iloc[val_end:].copy()
    if train_df.empty or val_df.empty or test_df.empty:
        raise ValueError("Unable to produce non-empty chronological train/validation/test splits.")
    return train_df, val_df, test_df


def _backtest_report_rows(scored_df: pd.DataFrame) -> tuple[pd.DataFrame, Dict[str, Any]]:
    if scored_df.empty:
        return pd.DataFrame(), {"groupBy": [], "rows": 0, "metrics": []}

    group_cols = [col for col in _GROUP_CANDIDATES if col in scored_df.columns]
    rows = scored_df.copy()
    rows["actual"] = pd.to_numeric(rows["actual"], errors="coerce").fillna(0.0)
    rows["predicted"] = pd.to_numeric(rows["predicted"], errors="coerce").fillna(0.0)
    rows["abs_error"] = (rows["actual"] - rows["predicted"]).abs()
    rows["squared_error"] = (rows["actual"] - rows["predicted"]) ** 2

    if not group_cols:
        group_cols = ["all"]
        rows["all"] = "all"

    report_metrics: List[Dict[str, Any]] = []
    for key, grp in rows.groupby(group_cols, dropna=False):
        if not isinstance(key, tuple):
            key = (key,)
        rmse = float(np.sqrt(grp["squared_error"].mean()))
        mae = float(grp["abs_error"].mean())
        non_zero = grp["actual"] != 0
        mape = float((grp.loc[non_zero, "abs_error"] / grp.loc[non_zero, "actual"].abs()).mean() * 100.0) if bool(non_zero.any()) else None
        key_dict = {group_cols[idx]: str(value) for idx, value in enumerate(key)}
        report_metrics.append(
            {
                "group": key_dict,
                "rows": int(len(grp)),
                "rmse": round(rmse, 6),
                "mae": round(mae, 6),
                "mape_pct": round(mape, 6) if mape is not None else None,
            }
        )
    report_metrics.sort(key=lambda item: item["rows"], reverse=True)
    report = {"groupBy": group_cols, "rows": int(len(rows)), "metrics": report_metrics}
    return rows, report


def train_live_forecast_model(
    gold_df: pd.DataFrame,
    *,
    provenance_mode: str = "runtime_trained_baseline",
) -> Dict[str, Any]:
    if provenance_mode not in {"runtime_trained_baseline", "validated_model_artifact", "synthetic_demo_baseline"}:
        raise ValueError(f"Unsupported forecast provenance_mode: {provenance_mode}")
    _ensure_dir()
    df, target_col, target_mode = _build_training_frame(gold_df)
    if len(df) < _MIN_ROWS_FOR_BASELINE:
        raise ValueError(f"insufficient_rows_for_forecast_training:{len(df)}")
    feature_cols = _pick_feature_columns(df)
    if not feature_cols:
        raise ValueError("No numeric features available for live forecast training.")

    if len(df) >= _MIN_ROWS_FOR_MODEL:
        train_df, val_df, test_df = _time_split(df)
        training_mode = "model_or_baseline"
    else:
        train_end = max(3, int(len(df) * 0.60))
        val_end = max(train_end + 1, int(len(df) * 0.80))
        val_end = min(val_end, len(df) - 1)
        train_df = df.iloc[:train_end].copy()
        val_df = df.iloc[train_end:val_end].copy()
        test_df = df.iloc[val_end:].copy()
        if train_df.empty or val_df.empty or test_df.empty:
            raise ValueError(f"insufficient_rows_for_forecast_training:{len(df)}")
        training_mode = "baseline_preferred_small_sample"

    X_train = train_df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    y_train = train_df["forecast_target"].astype(float).values
    X_val = val_df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    y_val = val_df["forecast_target"].astype(float).values
    X_test = test_df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    y_test = test_df["forecast_target"].astype(float).values

    scaler = StandardScaler()
    X_train_s = scaler.fit_transform(X_train)
    X_val_s = scaler.transform(X_val)
    X_test_s = scaler.transform(X_test)

    candidate_defs = [{"name": "naive_last", "kind": "baseline"}, {"name": "rolling_mean_3", "kind": "baseline"}]
    if len(df) >= _MIN_ROWS_FOR_MODEL:
        candidate_defs.extend(
            [
                {"name": "ridge", "kind": "model", "estimator": Ridge(alpha=1.0), "scaled": True},
                {
                    "name": "huber",
                    "kind": "model",
                    "estimator": TransformedTargetRegressor(
                        regressor=HuberRegressor(max_iter=2000, alpha=1.0, tol=1e-3),
                        transformer=StandardScaler(),
                    ),
                    "scaled": True,
                },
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
        )

    best_model = None
    best_scaler: Optional[StandardScaler] = None
    best_strategy = "naive_last"
    best_params: Dict[str, Any] = {"strategy": "naive_last", "model_type": "baseline"}
    selected_test_pred: Optional[np.ndarray] = None
    selection_rows: List[Dict[str, Any]] = []
    candidate_results: List[Dict[str, Any]] = []

    for candidate in candidate_defs:
        if candidate["kind"] == "baseline":
            pred_val = _predict_with_strategy(
                val_df,
                strategy=str(candidate["name"]),
                model=None,
                scaler=None,
                feature_cols=feature_cols,
            )
            pred_test = _predict_with_strategy(
                test_df,
                strategy=str(candidate["name"]),
                model=None,
                scaler=None,
                feature_cols=feature_cols,
            )
        else:
            estimator = candidate["estimator"]
            if candidate["scaled"]:
                estimator.fit(X_train_s, y_train)
                pred_val = estimator.predict(X_val_s)
                pred_test = estimator.predict(X_test_s)
            else:
                estimator.fit(X_train, y_train)
                pred_val = estimator.predict(X_val)
                pred_test = estimator.predict(X_test)
        rmse = float(np.sqrt(mean_squared_error(y_val, pred_val)))
        mae_val = float(mean_absolute_error(y_val, pred_val))
        rmse_test = float(np.sqrt(mean_squared_error(y_test, pred_test)))
        mae_test = float(mean_absolute_error(y_test, pred_test))
        selection_rows.append(
            {
                "name": str(candidate["name"]),
                "kind": str(candidate["kind"]),
                "val_rmse": rmse,
                "val_mae": mae_val,
                "test_rmse": rmse_test,
                "test_mae": mae_test,
            }
        )
        candidate_result: Dict[str, Any] = {
            "name": str(candidate["name"]),
            "kind": str(candidate["kind"]),
            "val_rmse": rmse,
            "val_mae": mae_val,
            "test_rmse": rmse_test,
            "test_mae": mae_test,
            "pred_test": np.asarray(pred_test, dtype=float),
            "model": None,
            "scaler": None,
            "params": {"strategy": str(candidate["name"]), "model_type": "baseline"},
        }
        if candidate["kind"] == "model":
            candidate_result["model"] = estimator
            candidate_result["scaler"] = scaler if candidate["scaled"] else None
            model_cls = (
                type(estimator.regressor).__name__
                if isinstance(estimator, TransformedTargetRegressor)
                else type(estimator).__name__
            )
            candidate_result["params"] = {
                "strategy": str(candidate["name"]),
                "model_type": model_cls,
            }
        candidate_results.append(candidate_result)

    if not candidate_results:
        raise ValueError("no_forecast_candidates_evaluated")

    best_candidate = min(candidate_results, key=lambda item: float(item["val_rmse"]))
    best_baseline_candidate = min(
        (item for item in candidate_results if str(item["kind"]) == "baseline"),
        key=lambda item: float(item["val_rmse"]),
    )
    selection_policy = "lowest_validation_rmse"
    relative_gain_vs_baseline = 0.0
    if (
        str(best_candidate["kind"]) == "model"
        and float(best_baseline_candidate["val_rmse"]) > 0.0
    ):
        relative_gain_vs_baseline = (
            float(best_baseline_candidate["val_rmse"]) - float(best_candidate["val_rmse"])
        ) / float(best_baseline_candidate["val_rmse"])
        if relative_gain_vs_baseline < _MODEL_SELECTION_MARGIN:
            best_candidate = best_baseline_candidate
            selection_policy = "baseline_guardrail_small_margin"
    elif str(best_candidate["kind"]) == "baseline":
        selection_policy = "baseline_best_validation_rmse"

    best_strategy = str(best_candidate["name"])
    best_model = best_candidate.get("model")
    best_scaler = best_candidate.get("scaler")
    best_params = dict(best_candidate.get("params") or {"strategy": best_strategy, "model_type": "baseline"})
    selected_test_pred = np.asarray(best_candidate["pred_test"], dtype=float)

    if selected_test_pred is None:
        selected_test_pred = _predict_with_strategy(
            test_df,
            strategy=best_strategy,
            model=best_model,
            scaler=best_scaler,
            feature_cols=feature_cols,
        )
    pred_test = np.clip(selected_test_pred.astype(float), a_min=0.0, a_max=None)
    rmse = float(np.sqrt(mean_squared_error(y_test, pred_test)))
    mae = float(mean_absolute_error(y_test, pred_test))
    mask = y_test != 0
    mape = float(np.mean(np.abs((y_test[mask] - pred_test[mask]) / y_test[mask])) * 100) if mask.any() else float("nan")

    baseline_naive = _predict_with_strategy(
        test_df,
        strategy="naive_last",
        model=None,
        scaler=None,
        feature_cols=feature_cols,
    )
    baseline_roll = _predict_with_strategy(
        test_df,
        strategy="rolling_mean_3",
        model=None,
        scaler=None,
        feature_cols=feature_cols,
    )
    baseline_naive_mae = float(mean_absolute_error(y_test, baseline_naive))
    baseline_roll_mae = float(mean_absolute_error(y_test, baseline_roll))
    baseline_naive_rmse = float(np.sqrt(mean_squared_error(y_test, baseline_naive)))
    baseline_roll_rmse = float(np.sqrt(mean_squared_error(y_test, baseline_roll)))

    signal_mode = str(df.get("forecast_signal_mode", pd.Series(["unknown"])).iloc[-1] if not df.empty else "unknown")
    scope_ok, scope_status = _validate_scoped_frame(df)
    scope_signature = {
        key: sorted(df[key].dropna().astype(str).str.strip().replace("", pd.NA).dropna().drop_duplicates().tolist())
        for key in ("tenant_id", "vcpps_id", "stream_id", "run_id")
        if key in df.columns
    }

    model_bundle = {
        "model": best_model,
        "scaler": best_scaler,
        "provenance_mode": provenance_mode,
        "feature_columns": feature_cols,
        "best_params": best_params,
        "strategy": best_strategy,
        "target_name": "forecast_target",
        "target_column": target_col,
        "target_mode": target_mode,
        "signal_mode": signal_mode,
        "target_bounds": {"min": float(np.min(y_train)), "max": float(np.max(y_train))},
        "target_stats": {
            "p05": float(np.quantile(df["throughput_model_target"].astype(float).values, 0.05)),
            "p50": float(np.quantile(df["throughput_model_target"].astype(float).values, 0.50)),
            "p95": float(np.quantile(df["throughput_model_target"].astype(float).values, 0.95)),
        },
        "training_rows": int(len(df)),
        "training_mode": training_mode,
        "scope_validation": {"status": scope_status, "is_scoped": bool(scope_ok), "scope_signature": scope_signature},
        "selection_diagnostics": selection_rows,
        "selection_policy": selection_policy,
        "selection_margin_to_baseline_pct": round(relative_gain_vs_baseline * 100.0, 4),
        "baseline_comparison": {
            "naive_last": {"test_rmse": baseline_naive_rmse, "test_mae": baseline_naive_mae},
            "rolling_mean_3": {"test_rmse": baseline_roll_rmse, "test_mae": baseline_roll_mae},
            "selected_strategy": best_strategy,
            "selected_test_rmse": rmse,
            "selected_test_mae": mae,
            "selection_policy": selection_policy,
            "selection_margin_to_baseline_pct": round(relative_gain_vs_baseline * 100.0, 4),
            "selected_beats_naive_on_test": bool(rmse <= baseline_naive_rmse + 1e-9),
            "selected_beats_rolling_on_test": bool(rmse <= baseline_roll_rmse + 1e-9),
        },
    }
    paths = _active_model_paths()
    joblib.dump(model_bundle, paths["model"])
    joblib.dump(
        {
            "provenance_mode": provenance_mode,
            "feature_columns": feature_cols,
            "strategy": best_strategy,
            "target_column": target_col,
            "target_mode": target_mode,
        },
        paths["scaler"],
    )

    results = test_df.copy()
    results["actual"] = y_test
    results["predicted"] = pred_test
    results["residual"] = results["actual"] - results["predicted"]
    results.to_csv(paths["results"], index=False)

    backtest_rows, backtest_report = _backtest_report_rows(results)
    backtest_rows.to_csv(paths["backtest_rows"], index=False)
    paths["backtest_report"].write_text(json.dumps(backtest_report, indent=2), encoding="utf-8")

    metrics = {
        "RMSE": round(rmse, 6),
        "MAE": round(mae, 6),
        "MAPE_%": round(mape, 4) if not np.isnan(mape) else None,
        "selected_feature_count": len(feature_cols),
        "selected_features": feature_cols,
        "best_params": best_params,
        "model_type": str(best_params.get("model_type")),
        "model_used": "LIVE_INFLUX_FORECAST_RF" if best_strategy == "rf" else f"LIVE_{best_strategy.upper()}",
        "provenance_mode": provenance_mode,
        "target_column": target_col,
        "target_mode": target_mode,
        "signal_mode": signal_mode,
        "training_mode": training_mode,
        "selection_policy": selection_policy,
        "selection_margin_to_baseline_pct": round(relative_gain_vs_baseline * 100.0, 4),
        "baseline_naive_test_rmse": round(baseline_naive_rmse, 6),
        "baseline_rolling_test_rmse": round(baseline_roll_rmse, 6),
        "selected_beats_naive_on_test": bool(rmse <= baseline_naive_rmse + 1e-9),
        "selected_beats_rolling_on_test": bool(rmse <= baseline_roll_rmse + 1e-9),
        "scope_validation_status": scope_status,
        "split_strategy": "chronological_time_split",
    }
    paths["metrics"].write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    return metrics


def _forecast_provenance_label(provenance_mode: str) -> str:
    normalized = str(provenance_mode or "").strip().lower()
    if normalized == "validated_model_artifact":
        return "Validated model artifact"
    if normalized == "synthetic_demo_baseline":
        return "Synthetic demo model artifact (unvalidated)"
    if normalized == "runtime_trained_baseline":
        return "Runtime-trained baseline (unvalidated)"
    if normalized == "rule_based_heuristic":
        return "Rule-based heuristic"
    return "Unavailable"


def _require_validated_forecast_artifact() -> bool:
    return str(os.getenv("TAAIB_FORECAST_REQUIRE_VALIDATED_ARTIFACT", "0")).strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def score_live_forecast_frame(
    gold_df: pd.DataFrame,
    *,
    horizon_seconds: Optional[int] = None,
) -> tuple[Optional[pd.DataFrame], Optional[Dict[str, Any]]]:
    if gold_df.empty:
        return None, {
            "status": "empty_gold_frame",
            "provenanceMode": "unavailable",
            "provenance_mode": "unavailable",
            "provenanceLabel": "Unavailable",
            "detail": "Gold dataframe is empty.",
        }
    raw_scoped_ok, raw_scoped_status = _validate_scoped_frame(gold_df)
    if not raw_scoped_ok:
        return None, {
            "status": "scope_validation_failed",
            "provenanceMode": "unavailable",
            "provenance_mode": "unavailable",
            "provenanceLabel": "Unavailable",
            "detail": f"Forecast input rows do not match a single scoped run context: {raw_scoped_status}",
        }
    try:
        feature_df, target_col, target_mode = _build_feature_frame(gold_df)
    except ValueError as exc:
        return None, {
            "status": "sparse_or_invalid_target_window",
            "provenanceMode": "unavailable",
            "provenance_mode": "unavailable",
            "provenanceLabel": "Unavailable",
            "detail": str(exc),
        }
    df = _to_training_rows(feature_df)
    if df.empty:
        return None, {
            "status": "empty_training_frame",
            "provenanceMode": "unavailable",
            "provenance_mode": "unavailable",
            "provenanceLabel": "Unavailable",
            "detail": "Gold frame did not produce usable forecast rows.",
        }
    if len(df) < _MIN_ROWS_FOR_BASELINE:
        return None, {
            "status": "insufficient_data",
            "provenanceMode": "unavailable",
            "provenance_mode": "unavailable",
            "provenanceLabel": "Unavailable",
            "detail": (
                f"Need at least {_MIN_ROWS_FOR_BASELINE} forecast buckets for a reliable run-level forecast; "
                f"received {len(df)}."
            ),
            "requiredRows": _MIN_ROWS_FOR_BASELINE,
            "receivedRows": int(len(df)),
        }
    scoped_ok, scoped_status = _validate_scoped_frame(feature_df)
    if not scoped_ok:
        return None, {
            "status": "scope_validation_failed",
            "provenanceMode": "unavailable",
            "provenance_mode": "unavailable",
            "provenanceLabel": "Unavailable",
            "detail": f"Forecast input rows do not match a single scoped run context: {scoped_status}",
        }
    require_validated = _require_validated_forecast_artifact()
    if not live_forecast_model_exists():
        if require_validated:
            return None, {
                "status": "missing_validated_forecast_model",
                "provenanceMode": "unavailable",
                "provenance_mode": "unavailable",
                "provenanceLabel": "Unavailable",
                "detail": (
                    "Validated forecast model artifact is required "
                    "(TAAIB_FORECAST_REQUIRE_VALIDATED_ARTIFACT=1); runtime auto-training is disabled."
                ),
            }
        train_live_forecast_model(gold_df, provenance_mode="runtime_trained_baseline")

    paths = _active_model_paths()
    bundle = joblib.load(paths["model"])
    needs_retrain, retrain_reason = _bundle_needs_retrain(bundle, feature_df, target_col)
    bundle_provenance = str(bundle.get("provenance_mode") or "runtime_trained_baseline")
    if require_validated and (bundle_provenance != "validated_model_artifact" or needs_retrain):
        reason_detail = (
            f"retrain required ({retrain_reason})"
            if needs_retrain
            else f"artifact provenance is '{bundle_provenance}'"
        )
        return None, {
            "status": "unvalidated_or_incompatible_forecast_artifact",
            "provenanceMode": "unavailable",
            "provenance_mode": "unavailable",
            "provenanceLabel": "Unavailable",
            "detail": (
                "Validated forecast model artifact is required "
                f"(TAAIB_FORECAST_REQUIRE_VALIDATED_ARTIFACT=1), but {reason_detail}."
            ),
        }
    retrained = False
    retrain_metrics: Optional[Dict[str, Any]] = None
    if needs_retrain:
        retrain_metrics = train_live_forecast_model(gold_df, provenance_mode="runtime_trained_baseline")
        bundle = joblib.load(paths["model"])
        retrained = True
        logger.info("Live forecast model auto-retrained before scoring: reason=%s metrics=%s", retrain_reason, retrain_metrics)

    feature_cols: List[str] = bundle["feature_columns"]
    missing = [col for col in feature_cols if col not in df.columns]
    if missing:
        return None, {
            "status": "missing_features",
            "provenanceMode": "unavailable",
            "provenance_mode": "unavailable",
            "provenanceLabel": "Unavailable",
            "detail": f"Missing feature columns: {missing[:10]}",
            "missingCount": len(missing),
        }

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
    pred = np.clip(np.asarray(pred, dtype=float), a_min=0.0, a_max=None)

    df = df.copy()
    df["predicted_throughput"] = pred
    df["actual"] = df["forecast_target"].astype(float)
    df["predicted"] = df["predicted_throughput"].astype(float)
    df["residual"] = df["actual"] - df["predicted"]
    naive = _predict_with_strategy(df, strategy="naive_last", model=None, scaler=None, feature_cols=feature_cols)
    df["baseline_naive"] = np.clip(np.asarray(naive, dtype=float), a_min=0.0, a_max=None)
    df["baseline_naive_abs_error"] = (df["actual"] - df["baseline_naive"]).abs()
    df["model_abs_error"] = (df["actual"] - df["predicted"]).abs()

    latest = df.sort_values("bucket_start_utc" if "bucket_start_utc" in df.columns else "bucket_ts").iloc[-1]
    model_mae = float(df["model_abs_error"].mean())
    naive_mae = float(df["baseline_naive_abs_error"].mean())
    signal_mode = str(bundle.get("signal_mode") or _infer_signal_mode(df, target_col))
    confidence_band_base = float(np.quantile(np.abs(df["residual"].astype(float).values), 0.90)) if not df.empty else 0.0
    regime_multiplier, latest_regime = _regime_confidence_multiplier(feature_df)
    confidence_band = float(confidence_band_base * regime_multiplier)
    future_df, future_step_seconds = _forecast_future_points(
        feature_df,
        bundle,
        horizon_seconds=horizon_seconds,
        confidence_band=confidence_band,
    )
    future_values = pd.to_numeric(future_df.get("predicted"), errors="coerce").dropna() if not future_df.empty else pd.Series(dtype=float)
    latest_actual = float(latest.get("actual") or 0.0)
    if future_values.empty or latest_actual <= 0:
        forecast_direction = "uncertain"
    else:
        recent_actual = pd.to_numeric(df["actual"], errors="coerce").replace([np.inf, -np.inf], np.nan).dropna().tail(12)
        recent_level = float(((0.85 * latest_actual) + (0.15 * recent_actual.mean()))) if not recent_actual.empty else latest_actual
        final_delta_pct = (float(future_values.iloc[-1]) - recent_level) / max(abs(recent_level), 1e-6)
        if final_delta_pct > 0.03:
            forecast_direction = "increasing"
        elif final_delta_pct < -0.03:
            forecast_direction = "decreasing"
        else:
            forecast_direction = "stable"
    reliability_score, reliability_factors = _forecast_reliability_score(
        df,
        feature_df,
        signal_mode=signal_mode,
        horizon_seconds=horizon_seconds,
        step_seconds=future_step_seconds,
        model_mae=model_mae,
        naive_mae=naive_mae,
        future_df=future_df,
    )
    training_start = str(feature_df["bucket_start_utc"].iloc[0]) if "bucket_start_utc" in feature_df.columns and not feature_df.empty else None
    training_end = str(feature_df["bucket_start_utc"].iloc[-1]) if "bucket_start_utc" in feature_df.columns and not feature_df.empty else None
    provenance_mode = str(bundle.get("provenance_mode") or "runtime_trained_baseline")
    provenance_label = _forecast_provenance_label(provenance_mode)
    summary = {
        "status": "ok",
        "provenanceMode": provenance_mode,
        "provenance_mode": provenance_mode,
        "provenanceLabel": provenance_label,
        "modelUsed": "LIVE_INFLUX_FORECAST_RF" if strategy == "rf" else f"LIVE_{strategy.upper()}",
        "strategy": strategy,
        "selectedFeatureCount": len(feature_cols),
        "targetColumn": str(bundle.get("target_column") or target_col),
        "targetMode": str(bundle.get("target_mode") or target_mode),
        "signalMode": signal_mode,
        "dataQualityMode": (
            "insufficient_data" if len(df) < _MIN_ROWS_FOR_BASELINE else ("proxy" if signal_mode == "proxy" else "real_or_kpi")
        ),
        "modelQuality": {
            "mae": model_mae,
            "baselineNaiveMae": naive_mae,
            "beatsNaive": bool(model_mae <= naive_mae + 1e-9),
            "confidenceBandP90AbsError": confidence_band,
        },
        "regimeGating": {
            "latestRegime": latest_regime,
            "confidenceMultiplier": regime_multiplier,
            "baseConfidenceBand": confidence_band_base,
            "adjustedConfidenceBand": confidence_band,
        },
        "baselineComparison": bundle.get("baseline_comparison") or {},
        "selectionPolicy": str(bundle.get("selection_policy") or "lowest_validation_rmse"),
        "selectionMarginToBaselinePct": float(bundle.get("selection_margin_to_baseline_pct") or 0.0),
        "scopeValidation": bundle.get("scope_validation") or {},
        "autoRetrained": bool(retrained),
        "autoRetrainReason": retrain_reason if retrained else None,
        "autoRetrainMetrics": retrain_metrics if retrained else None,
        "latestBucket": {
            "bucketStartUtc": str(latest.get("bucket_start_utc") or latest.get("bucket_ts")),
            "actual": float(latest.get("actual") or 0.0),
            "predicted": float(latest.get("predicted") or 0.0),
            "residual": float(latest.get("residual") or 0.0),
        },
        "trainingWindow": {
            "startUtc": training_start,
            "endUtc": training_end,
            "rows": int(len(feature_df)),
        },
        "forecastHorizonSeconds": int(horizon_seconds) if horizon_seconds else None,
        "forecastStepSeconds": int(future_step_seconds) if future_step_seconds else None,
        "forecastHorizonSteps": int(len(future_df)),
        "forecastMethod": "deterministic_damped_trend",
        "forecastDirection": forecast_direction,
        "reliabilityScore": round(reliability_score, 3),
        "reliabilityFactors": reliability_factors,
        "futureForecast": future_df.to_dict(orient="records"),
        "artifactPaths": {
            "trainedModel": str(paths["model"]),
            "scaler": str(paths["scaler"]),
            "metrics": str(paths["metrics"]),
            "results": str(paths["results"]),
            "backtestRows": str(paths["backtest_rows"]),
            "backtestReport": str(paths["backtest_report"]),
        },
    }
    return df, summary
