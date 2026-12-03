from __future__ import annotations

import json
import logging
import os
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
_DEFAULT_MODEL_DIR = _REPO_ROOT / "models" / "live" / "pdm"
_MODEL_DIR = _DEFAULT_MODEL_DIR
_MODEL_PATH = _MODEL_DIR / "trained_model.pkl"
_SCALER_PATH = _MODEL_DIR / "scaler.pkl"
_METRICS_PATH = _MODEL_DIR / "evaluation_metrics.json"
_RESULTS_PATH = _MODEL_DIR / "pdm_results.csv"
_BACKTEST_ROWS_PATH = _MODEL_DIR / "backtest_rows.csv"
_BACKTEST_REPORT_PATH = _MODEL_DIR / "backtest_report.json"
_ALLOWED_PROVENANCE_MODES = {"validated_model_artifact", "synthetic_demo_baseline"}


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
        base = Path(env_root).expanduser() / "pdm"
        return {
            "dir": base,
            "model": base / "trained_model.pkl",
            "scaler": base / "scaler.pkl",
            "metrics": base / "evaluation_metrics.json",
            "results": base / "pdm_results.csv",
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


def _provenance_label(provenance_mode: str) -> str:
    normalized = str(provenance_mode or "").strip().lower()
    if normalized == "validated_model_artifact":
        return "Validated model artifact"
    if normalized == "synthetic_demo_baseline":
        return "Synthetic demo model artifact (unvalidated)"
    return "Unavailable"

_REAL_EVENT_CANDIDATES = (
    "real_event_count",
    "maintenance_event_count",
    "intervention_event_count",
    "downtime_event_count",
    "fault_event_count",
    "incident_event_count",
    "bp_violation_count",
    "ambp_violation_count",
    "maintenance_event",
    "maintenance_required",
    "intervention_event",
    "downtime_event",
    "anomaly_label",
    "incident_flag",
    "fault_flag",
    "failure_flag",
)
_GROUP_CANDIDATES = ("run_id", "stream_id", "activeSku", "sku", "tenant_id", "vcpps_id", "pa", "machine")
_MIN_BUCKETS_FOR_PDM_SCORING = 2
_MIN_SIGNAL_COVERAGE = 0.25
_PDM_SIGNAL_COLUMNS = (
    "value_mean",
    "value_std",
    "row_rate_per_hour",
    "delta_abs_mean",
    "flatline_ratio",
    "instability_component",
)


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


def live_pdm_model_exists() -> bool:
    paths = _active_model_paths()
    return paths["model"].exists() and paths["scaler"].exists()


def _ensure_dir() -> None:
    _active_model_paths()["dir"].mkdir(parents=True, exist_ok=True)


def _binary_series(series: pd.Series) -> pd.Series:
    if pd.api.types.is_bool_dtype(series):
        return series.astype(int)
    numeric = pd.to_numeric(series, errors="coerce")
    if numeric.notna().mean() >= 0.8:
        return (numeric.fillna(0.0).astype(float) > 0.0).astype(int)
    text = series.fillna("").astype(str).str.strip().str.lower()
    positives = {"1", "true", "yes", "y", "maintenance", "intervention", "downtime", "fault", "failure", "incident"}
    return text.isin(positives).astype(int)


def _build_machine_bucket_frame(
    silver_long_df: pd.DataFrame,
    external_events_df: Optional[pd.DataFrame] = None,
) -> tuple[pd.DataFrame, str, Optional[str]]:
    if silver_long_df.empty:
        return pd.DataFrame(), "none", None

    working = silver_long_df.copy()
    if "tenant_id" not in working.columns:
        working["tenant_id"] = ""
    if "vcpps_id" not in working.columns:
        working["vcpps_id"] = ""
    if "stream_id" not in working.columns:
        working["stream_id"] = ""
    if "run_id" not in working.columns:
        working["run_id"] = "unknown_run"
    if "bucket_ts" not in working.columns and "bucket_start_utc" not in working.columns:
        return pd.DataFrame(), "none", None
    if "bucket_ts" in working.columns:
        working["bucket_ts"] = pd.to_datetime(working["bucket_ts"], utc=True, errors="coerce")
    elif "bucket_start_utc" in working.columns:
        working["bucket_ts"] = pd.to_datetime(working["bucket_start_utc"], utc=True, errors="coerce")
    working = working[working["bucket_ts"].notna()].copy()
    if working.empty:
        return pd.DataFrame(), "none", None
    if "bucket_start_utc" not in working.columns:
        working["bucket_start_utc"] = working["bucket_ts"].map(
            lambda ts: ts.isoformat() if not pd.isna(ts) else None
        )
    if "pa" not in working.columns:
        working["pa"] = "unknown-pa"
    if "machine" not in working.columns:
        working["machine"] = "unknown-machine"
    if "machineName" not in working.columns:
        working["machineName"] = working["machine"].fillna("").astype(str)
    if "series_key" not in working.columns:
        if "sensor" in working.columns:
            working["series_key"] = working["sensor"].fillna("").astype(str)
        else:
            working["series_key"] = working["machine"].fillna("").astype(str)
    for numeric_col in ["row_rate_per_hour", "value_std", "delta_abs_mean", "flatline_ratio", "instability_component"]:
        if numeric_col not in working.columns:
            working[numeric_col] = 0.0
        working[numeric_col] = pd.to_numeric(working[numeric_col], errors="coerce").fillna(0.0)
    if "anomaly_flag_proxy" not in working.columns:
        if "anomaly_label" in working.columns:
            working["anomaly_flag_proxy"] = pd.to_numeric(working["anomaly_label"], errors="coerce").fillna(0.0)
        elif "real_event_count" in working.columns:
            working["anomaly_flag_proxy"] = (
                pd.to_numeric(working["real_event_count"], errors="coerce").fillna(0.0) > 0.0
            ).astype(float)
        else:
            working["anomaly_flag_proxy"] = 0.0

    agg = (
        working.groupby(
            ["tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts", "bucket_start_utc", "pa", "machine", "machineName"],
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
        .sort_values(["run_id", "vcpps_id", "machine", "bucket_ts"])
    )
    optional_label_cols = [
        "fault_event_count",
        "downtime_event_count",
        "maintenance_event_count",
        "intervention_event_count",
        "incident_event_count",
        "bp_violation_count",
        "ambp_violation_count",
        "limit_violation_count",
        "fault_flag",
        "incident_flag",
        "maintenance_event",
        "intervention_event",
        "downtime_event",
        "anomaly_label",
        "real_event_count",
    ]
    group_keys = ["run_id", "vcpps_id", "stream_id", "bucket_ts", "pa", "machine"]
    for col in optional_label_cols:
        if col not in working.columns:
            continue
        bucket_col = (
            working.assign(_col=pd.to_numeric(working[col], errors="coerce").fillna(0.0))
            .groupby(group_keys, dropna=False)["_col"]
            .max()
            .reset_index()
            .rename(columns={"_col": col})
        )
        agg = agg.merge(bucket_col, on=group_keys, how="left")
        agg[col] = pd.to_numeric(agg[col], errors="coerce").fillna(0.0)

    bucket_times = pd.to_datetime(agg["bucket_start_utc"], utc=True, errors="coerce")
    agg["hour_sin"] = np.sin(2 * np.pi * bucket_times.dt.hour / 24)
    agg["hour_cos"] = np.cos(2 * np.pi * bucket_times.dt.hour / 24)
    agg["dow_sin"] = np.sin(2 * np.pi * bucket_times.dt.dayofweek / 7)
    agg["dow_cos"] = np.cos(2 * np.pi * bucket_times.dt.dayofweek / 7)

    grouped = agg.groupby(["run_id", "vcpps_id", "pa", "machine"], dropna=False)
    for col in ["row_rate_sum", "value_std_mean", "flatline_ratio_mean", "instability_mean", "anomaly_flag_mean"]:
        for lag in [1, 2, 3]:
            agg[f"{col}_lag_{lag}"] = grouped[col].shift(lag)
        for window in [3, 6]:
            agg[f"{col}_roll_mean_{window}"] = grouped[col].transform(lambda s: s.rolling(window, min_periods=1).mean())
            agg[f"{col}_roll_std_{window}"] = grouped[col].transform(lambda s: s.rolling(window, min_periods=1).std().fillna(0.0))
        agg[f"{col}_delta_1"] = grouped[col].diff().fillna(0.0)
        rolling_mean = grouped[col].transform(lambda s: s.rolling(6, min_periods=3).mean())
        rolling_std = grouped[col].transform(lambda s: s.rolling(6, min_periods=3).std())
        agg[f"{col}_zscore_6"] = (((agg[col] - rolling_mean) / rolling_std.replace(0.0, np.nan)).replace([np.inf, -np.inf], np.nan).fillna(0.0))

    label_mode = "derived_operational_labels"
    label_column: Optional[str] = "derived_operational_event_within_2buckets"
    agg["external_event_flag"] = 0

    if external_events_df is not None and not external_events_df.empty:
        events = external_events_df.copy()
        events["event_time"] = pd.to_datetime(events.get("event_time"), utc=True, errors="coerce")
        events = events.dropna(subset=["event_time"])
        if "machine" in events.columns:
            events["machine"] = events["machine"].astype(str)
            if "pa" in events.columns:
                events["pa"] = events["pa"].astype(str)
            else:
                events["pa"] = ""
            if "run_id" not in events.columns:
                events["run_id"] = ""
            event_index = set(
                (
                    str(row.get("run_id", "")),
                    str(row.get("pa", "")),
                    str(row.get("machine", "")),
                    pd.Timestamp(row["event_time"]).floor("5min"),
                )
                for _, row in events.iterrows()
            )
            agg["external_event_flag"] = agg.apply(
                lambda row: 1
                if (
                    str(row.get("run_id", "")),
                    str(row.get("pa", "")),
                    str(row.get("machine", "")),
                    pd.Timestamp(row["bucket_ts"]).floor("5min"),
                )
                in event_index
                else 0,
                axis=1,
            )
            agg["external_event_flag"] = pd.to_numeric(agg["external_event_flag"], errors="coerce").fillna(0).astype(int)

    for candidate in _REAL_EVENT_CANDIDATES:
        if candidate in agg.columns:
            agg[candidate] = _binary_series(agg[candidate]).astype(int)
            continue
        if candidate not in working.columns:
            agg[candidate] = 0
            continue
        event_bucket = (
            working.assign(_label=_binary_series(working[candidate]))
            .groupby(["run_id", "vcpps_id", "stream_id", "bucket_ts", "pa", "machine"], dropna=False)["_label"]
            .max()
            .reset_index()
            .rename(columns={"_label": candidate})
        )
        agg = agg.merge(
            event_bucket,
            on=["run_id", "vcpps_id", "stream_id", "bucket_ts", "pa", "machine"],
            how="left",
        )
        agg[candidate] = pd.to_numeric(agg[candidate], errors="coerce").fillna(0).astype(int)

    grouped = agg.groupby(["run_id", "vcpps_id", "pa", "machine"], dropna=False)
    event_signal_cols = [
        "external_event_flag",
        "real_event_count",
        "maintenance_event_count",
        "intervention_event_count",
        "downtime_event_count",
        "fault_event_count",
        "incident_event_count",
        "bp_violation_count",
        "ambp_violation_count",
        "anomaly_label",
        "maintenance_required",
        "maintenance_event",
        "intervention_event",
        "downtime_event",
        "fault_flag",
        "incident_flag",
        "failure_flag",
    ]
    for col in event_signal_cols:
        if col not in agg.columns:
            agg[col] = 0
        agg[col] = pd.to_numeric(agg[col], errors="coerce").fillna(0.0)
    agg["event_signal"] = (agg[event_signal_cols].sum(axis=1) > 0.0).astype(int)

    instability_threshold = float(agg["instability_mean"].quantile(0.80)) if not agg.empty else 0.0
    anomaly_threshold = float(agg["anomaly_flag_mean"].quantile(0.80)) if not agg.empty else 0.0
    flatline_threshold = float(agg["flatline_ratio_max"].quantile(0.80)) if not agg.empty else 0.0

    future_event = grouped["event_signal"].shift(-1).fillna(0.0).combine(grouped["event_signal"].shift(-2).fillna(0.0), max)
    future_flatline = grouped["flatline_ratio_max"].shift(-1).fillna(0.0).combine(grouped["flatline_ratio_max"].shift(-2).fillna(0.0), max)
    future_instability = grouped["instability_mean"].shift(-1).fillna(0.0).combine(grouped["instability_mean"].shift(-2).fillna(0.0), max)
    future_anomaly = grouped["anomaly_flag_mean"].shift(-1).fillna(0.0).combine(grouped["anomaly_flag_mean"].shift(-2).fillna(0.0), max)

    agg["event_risk_score"] = (
        (future_event > 0).astype(float) * 1.0
        + (future_flatline >= max(flatline_threshold, 0.55)).astype(float) * 0.35
        + (future_instability >= instability_threshold).astype(float) * 0.45
        + (future_anomaly >= max(anomaly_threshold, 0.25)).astype(float) * 0.35
    )
    agg["event_within_2buckets"] = (agg["event_risk_score"] >= 0.75).astype(int)

    return agg.dropna().copy(), label_mode, label_column


def _feature_columns(df: pd.DataFrame) -> List[str]:
    excluded = {
        "tenant_id",
        "vcpps_id",
        "stream_id",
        "run_id",
        "bucket_ts",
        "bucket_start_utc",
        "pa",
        "machine",
        "machineName",
        "event_within_2buckets",
    }
    return [col for col in df.columns if col not in excluded and pd.api.types.is_numeric_dtype(df[col])]


def _split_train_val_test(df: pd.DataFrame) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    ordered = df.sort_values(["bucket_ts", "run_id", "vcpps_id", "machine"]).reset_index(drop=True)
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


def _build_backtest_report(scored: pd.DataFrame) -> tuple[pd.DataFrame, Dict[str, Any]]:
    rows = scored.copy()
    rows["actual"] = pd.to_numeric(rows["actual"], errors="coerce").fillna(0.0)
    rows["prediction"] = pd.to_numeric(rows["prediction"], errors="coerce").fillna(0.0)
    rows["probability"] = pd.to_numeric(rows["probability"], errors="coerce").fillna(0.0)

    group_cols = [col for col in _GROUP_CANDIDATES if col in rows.columns]
    if not group_cols:
        rows["all"] = "all"
        group_cols = ["all"]

    metrics: List[Dict[str, Any]] = []
    for key, grp in rows.groupby(group_cols, dropna=False):
        if not isinstance(key, tuple):
            key = (key,)
        actual = grp["actual"].astype(int).values
        pred = grp["prediction"].astype(int).values
        precision = float(precision_score(actual, pred, zero_division=0))
        recall = float(recall_score(actual, pred, zero_division=0))
        f1 = float(f1_score(actual, pred, zero_division=0))
        try:
            auc = float(roc_auc_score(actual, grp["probability"].values))
        except Exception:
            auc = None
        if auc is not None and (np.isnan(auc) or np.isinf(auc)):
            auc = None
        metrics.append(
            {
                "group": {group_cols[idx]: str(value) for idx, value in enumerate(key)},
                "rows": int(len(grp)),
                "precision": round(precision, 6),
                "recall": round(recall, 6),
                "f1": round(f1, 6),
                "roc_auc": round(auc, 6) if auc is not None else None,
            }
        )
    metrics.sort(key=lambda item: item["rows"], reverse=True)
    report = {"groupBy": group_cols, "rows": int(len(rows)), "metrics": metrics}
    return rows, report


def train_live_pdm_model(
    silver_long_df: pd.DataFrame,
    external_events_df: Optional[pd.DataFrame] = None,
    *,
    provenance_mode: str = "validated_model_artifact",
) -> Dict[str, Any]:
    if provenance_mode not in _ALLOWED_PROVENANCE_MODES:
        raise ValueError(f"Unsupported PdM provenance_mode: {provenance_mode}")
    _ensure_dir()
    df, label_mode, label_column = _build_machine_bucket_frame(silver_long_df, external_events_df=external_events_df)
    if df.empty:
        raise ValueError("Silver-long dataframe did not produce enough machine-bucket rows for PdM training.")
    if df["event_within_2buckets"].nunique() < 2:
        if "event_risk_score" in df.columns and pd.to_numeric(df["event_risk_score"], errors="coerce").nunique() > 1:
            threshold = float(pd.to_numeric(df["event_risk_score"], errors="coerce").quantile(0.80))
            df["event_within_2buckets"] = (pd.to_numeric(df["event_risk_score"], errors="coerce") >= threshold).astype(int)
        if df["event_within_2buckets"].nunique() < 2:
            synth_score = (
                pd.to_numeric(df.get("instability_mean"), errors="coerce").fillna(0.0) * 0.45
                + pd.to_numeric(df.get("flatline_ratio_max"), errors="coerce").fillna(0.0) * 0.30
                + pd.to_numeric(df.get("anomaly_flag_mean"), errors="coerce").fillna(0.0) * 0.25
            )
            if synth_score.nunique() > 1:
                threshold = float(synth_score.quantile(0.80))
                df["event_within_2buckets"] = (synth_score >= threshold).astype(int)
        if df["event_within_2buckets"].nunique() < 2:
            raise ValueError("PdM label has one class even after derived-label synthesis; insufficient telemetry variance.")

    feature_cols = _feature_columns(df)
    train_df, val_df, test_df = _split_train_val_test(df)
    model, scaler, threshold, val_metrics = _fit_scaled_logistic_regression(train_df, val_df, feature_cols)

    X_test = test_df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    y_test = test_df["event_within_2buckets"].astype(int).values
    X_test_s = scaler.transform(X_test)
    prob = model.predict_proba(X_test_s)[:, 1]
    pred = (prob >= threshold).astype(int)
    scored = test_df.copy()
    scored["actual"] = y_test
    scored["prediction"] = pred
    scored["probability"] = prob

    paths = _active_model_paths()
    metrics = {
        "provenance_mode": provenance_mode,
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
        "label_mode": label_mode,
        "label_column": label_column,
        "model_type": "LogisticRegression",
        "model_used": "LIVE_INFLUX_PDM_LR",
        "split_strategy": "chronological_time_split",
    }

    joblib.dump(
        {
            "provenance_mode": provenance_mode,
            "model": model,
            "scaler": scaler,
            "feature_columns": feature_cols,
            "threshold": threshold,
            "training_rows": len(df),
            "label_mode": label_mode,
            "label_column": label_column,
        },
        paths["model"],
    )
    joblib.dump(
        {
            "provenance_mode": provenance_mode,
            "feature_columns": feature_cols,
            "threshold": threshold,
            "label_mode": label_mode,
            "label_column": label_column,
        },
        paths["scaler"],
    )

    backtest_rows, backtest_report = _build_backtest_report(scored)
    backtest_rows.to_csv(paths["backtest_rows"], index=False)
    paths["backtest_report"].write_text(json.dumps(backtest_report, indent=2), encoding="utf-8")
    scored.to_csv(paths["results"], index=False)
    paths["metrics"].write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    return metrics


def score_live_pdm_frame(silver_long_df: pd.DataFrame) -> Tuple[Optional[List[Dict[str, Any]]], Optional[Dict[str, Any]]]:
    paths = _active_model_paths()
    if not live_pdm_model_exists():
        return None, {
            "status": "missing_live_pdm_model",
            "provenance_mode": "unavailable",
            "detail": f"Expected {paths['model']} and {paths['scaler']}.",
        }
    if silver_long_df.empty:
        return None, {
            "status": "empty_silver_frame",
            "provenance_mode": "unavailable",
            "detail": "Silver-long dataframe is empty.",
        }

    scoped_ok, scoped_status = _validate_scoped_frame(silver_long_df)
    if not scoped_ok:
        return None, {
            "status": "scope_validation_failed",
            "provenance_mode": "unavailable",
            "detail": f"PdM input rows do not match a single scoped run context: {scoped_status}",
        }

    present_signals = [col for col in _PDM_SIGNAL_COLUMNS if col in silver_long_df.columns]
    if not present_signals:
        return None, {
            "status": "sparse_feature_coverage",
            "provenance_mode": "unavailable",
            "detail": "Silver-long dataframe contains none of the required numeric PdM signal columns.",
        }
    signal_frame = silver_long_df[present_signals].apply(pd.to_numeric, errors="coerce").replace([np.inf, -np.inf], np.nan)
    max_col_coverage = float(signal_frame.notna().mean().max()) if not signal_frame.empty else 0.0
    mean_missing_ratio = (
        float(pd.to_numeric(silver_long_df["missing_ratio"], errors="coerce").dropna().mean())
        if "missing_ratio" in silver_long_df.columns
        and bool(pd.to_numeric(silver_long_df["missing_ratio"], errors="coerce").notna().any())
        else 0.0
    )
    if max_col_coverage < _MIN_SIGNAL_COVERAGE or mean_missing_ratio >= 0.90:
        return None, {
            "status": "sparse_feature_coverage",
            "provenance_mode": "unavailable",
            "detail": (
                f"Silver-long window is too sparse to score PdM safely "
                f"(maxSignalCoverage={max_col_coverage:.3f}, meanMissingRatio={mean_missing_ratio:.3f})."
            ),
            "maxSignalCoverage": round(max_col_coverage, 6),
            "meanMissingRatio": round(mean_missing_ratio, 6),
        }

    ts_col = "bucket_ts" if "bucket_ts" in silver_long_df.columns else ("bucket_start_utc" if "bucket_start_utc" in silver_long_df.columns else None)
    if ts_col is None:
        return None, {
            "status": "empty_machine_bucket_frame",
            "provenance_mode": "unavailable",
            "detail": "Silver-long frame lacks bucket_ts and bucket_start_utc columns.",
        }
    parsed_raw_ts = pd.to_datetime(silver_long_df[ts_col], utc=True, errors="coerce").dropna()
    if parsed_raw_ts.empty:
        return None, {
            "status": "empty_machine_bucket_frame",
            "provenance_mode": "unavailable",
            "detail": "Silver-long frame contains no parseable UTC bucket timestamps.",
        }
    raw_distinct_buckets = int(parsed_raw_ts.nunique())
    if raw_distinct_buckets < _MIN_BUCKETS_FOR_PDM_SCORING:
        return None, {
            "status": "insufficient_data",
            "provenance_mode": "unavailable",
            "detail": (
                f"Need at least {_MIN_BUCKETS_FOR_PDM_SCORING} distinct time buckets to score PdM; "
                f"received {raw_distinct_buckets}."
            ),
            "requiredBuckets": _MIN_BUCKETS_FOR_PDM_SCORING,
            "receivedBuckets": raw_distinct_buckets,
        }

    df, _, _ = _build_machine_bucket_frame(silver_long_df, external_events_df=None)
    if df.empty:
        return None, {
            "status": "empty_machine_bucket_frame",
            "provenance_mode": "unavailable",
            "detail": "Silver-long frame did not produce usable machine-bucket rows.",
        }

    bundle = joblib.load(paths["model"])
    feature_cols: List[str] = bundle["feature_columns"]
    missing = [col for col in feature_cols if col not in df.columns]
    if missing:
        return None, {
            "status": "missing_features",
            "provenance_mode": "unavailable",
            "detail": f"Missing PdM features: {missing[:10]}",
            "missingCount": len(missing),
        }

    X = df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).values
    X_s = bundle["scaler"].transform(X)
    prob = bundle["model"].predict_proba(X_s)[:, 1]
    threshold = float(bundle.get("threshold", 0.5))
    pred = (prob >= threshold).astype(int)
    scored = df.copy()
    scored["event_probability"] = prob
    scored["prediction"] = pred

    latest = scored.sort_values(["pa", "machine", "bucket_ts"]).groupby(["pa", "machine"], dropna=False).tail(1)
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

    provenance_mode = str(bundle.get("provenance_mode") or "validated_model_artifact")
    summary = {
        "status": "ok",
        "provenance_mode": provenance_mode,
        "provenanceMode": provenance_mode,
        "provenanceLabel": _provenance_label(provenance_mode),
        "modelUsed": "LIVE_INFLUX_PDM_LR",
        "threshold": round(float(threshold), 6),
        "itemCount": len(items),
        "highestRisk": round(float(latest["event_probability"].max()), 6) if not latest.empty else 0.0,
        "labelMode": str(bundle.get("label_mode") or "derived_operational_labels"),
        "labelColumn": bundle.get("label_column"),
        "artifactPaths": {
            "trainedModel": str(paths["model"]),
            "scaler": str(paths["scaler"]),
            "metrics": str(paths["metrics"]),
            "results": str(paths["results"]),
            "backtestRows": str(paths["backtest_rows"]),
            "backtestReport": str(paths["backtest_report"]),
        },
    }
    return items[:8], summary
