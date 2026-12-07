from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.metrics import accuracy_score, balanced_accuracy_score, precision_recall_fscore_support, roc_auc_score
from sklearn.preprocessing import StandardScaler

logger = logging.getLogger(__name__)

_REPO_ROOT = Path(__file__).resolve().parents[2]
_DEFAULT_MODEL_DIR = _REPO_ROOT / "models" / "live" / "anomaly"
_MODEL_DIR = _DEFAULT_MODEL_DIR
_MODEL_PATH = _MODEL_DIR / "trained_model.pkl"
_SCALER_PATH = _MODEL_DIR / "scaler.pkl"
_METRICS_PATH = _MODEL_DIR / "evaluation_metrics.json"
_RESULTS_PATH = _MODEL_DIR / "anomaly_results.csv"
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
        base = Path(env_root).expanduser() / "anomaly"
        return {
            "dir": base,
            "model": base / "trained_model.pkl",
            "scaler": base / "scaler.pkl",
            "metrics": base / "evaluation_metrics.json",
            "results": base / "anomaly_results.csv",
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

_METADATA_COLUMNS = {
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
_MIN_ROWS_FOR_ANOMALY_SCORING = 3
_MIN_FEATURE_COVERAGE = 0.25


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


def live_model_exists() -> bool:
    paths = _active_model_paths()
    return paths["model"].exists() and paths["scaler"].exists()


def _ensure_dir() -> None:
    _active_model_paths()["dir"].mkdir(parents=True, exist_ok=True)


def _pick_feature_columns(df: pd.DataFrame, feature_cap: int = 80) -> List[str]:
    stable_cols = [
        "dqi",
        "anomaly_density_proxy",
        "instability_proxy",
        "sensor_failures_proxy",
        "throughput_units_per_hour",
        "throughput_proxy",
        "flatline_proxy",
        "active_series",
        "fault_event_count",
        "downtime_event_count",
        "incident_event_count",
        "bp_violation_count",
        "ambp_violation_count",
        "limit_violation_count",
        "real_event_count",
        "fault_flag",
        "incident_flag",
        "bp_violation_flag",
        "ambp_violation_flag",
        "downtime_event",
        "maintenance_event",
        "intervention_event",
        "anomaly_density_proxy_norm",
        "instability_proxy_norm",
        "sensor_failures_proxy_norm",
        "dqi_weight_w1_anomaly_density",
        "dqi_weight_w2_instability",
        "dqi_weight_w3_sensor_failures",
    ]
    cols = [
        col
        for col in stable_cols
        if col in df.columns and col not in _METADATA_COLUMNS and pd.api.types.is_numeric_dtype(df[col])
    ]
    return cols[:feature_cap]


def _numeric_col(df: pd.DataFrame, col: str) -> pd.Series:
    if col in df.columns:
        return pd.to_numeric(df[col], errors="coerce").replace([np.inf, -np.inf], np.nan).fillna(0.0)
    return pd.Series(0.0, index=df.index, dtype=float)


def _fit_derivation_contract(train_df: pd.DataFrame) -> Dict[str, float]:
    dqi = _numeric_col(train_df, "dqi")
    instability = _numeric_col(train_df, "instability_proxy")
    anomaly_density = _numeric_col(train_df, "anomaly_density_proxy")
    sensor_failures = _numeric_col(train_df, "sensor_failures_proxy")
    return {
        "dqi_p50": float(dqi.quantile(0.50)),
        "dqi_p80": float(dqi.quantile(0.80)),
        "instability_p85": float(instability.quantile(0.85)),
        "anomaly_density_p85": float(anomaly_density.quantile(0.85)),
        "sensor_failures_p85": float(sensor_failures.quantile(0.85)),
    }


def _build_proxy_labels(df: pd.DataFrame, contract: Dict[str, float]) -> np.ndarray:
    dqi = _numeric_col(df, "dqi").values
    instability = _numeric_col(df, "instability_proxy").values
    anomaly_density = _numeric_col(df, "anomaly_density_proxy").values
    sensor_failures = _numeric_col(df, "sensor_failures_proxy").values
    event_count = _numeric_col(df, "real_event_count").values
    labels = (
        (dqi >= float(contract["dqi_p80"]))
        | (instability >= float(contract.get("instability_p85", 0.0)))
        | (anomaly_density >= float(contract.get("anomaly_density_p85", 0.0)))
        | (sensor_failures >= float(contract.get("sensor_failures_p85", 0.0)))
        | (event_count > 0.0)
    )
    return labels.astype(int)


def _derive_labels(df: pd.DataFrame, contract: Dict[str, float]) -> np.ndarray:
    if "anomaly_label" in df.columns:
        existing = pd.to_numeric(df["anomaly_label"], errors="coerce").fillna(0.0).astype(float)
        labels = (existing > 0.0).astype(int).values
        if len(np.unique(labels)) >= 2:
            return labels
    labels = _build_proxy_labels(df, contract)
    if len(np.unique(labels)) >= 2:
        return labels
    # Guarantee learnable split when telemetry exists but is uniformly clean/noisy.
    dqi = pd.to_numeric(df.get("dqi"), errors="coerce").fillna(0.0)
    threshold = float(dqi.quantile(0.85)) if len(dqi) else 0.0
    labels = (dqi >= threshold).astype(int).values
    return labels


def _score_to_prob(scores: np.ndarray, lo: float, span: float) -> np.ndarray:
    raw = -scores
    return np.clip((raw - lo) / max(span, 1e-6), 0.0, 1.0)


def _time_split(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    if len(df) < 24:
        raise ValueError("Need at least 24 Gold rows for chronological anomaly training.")
    train_end = max(1, int(len(df) * 0.70))
    val_end = max(train_end + 1, int(len(df) * 0.85))
    val_end = min(val_end, len(df) - 1)
    train_df = df.iloc[:train_end].copy()
    val_df = df.iloc[train_end:val_end].copy()
    test_df = df.iloc[val_end:].copy()
    if train_df.empty or val_df.empty or test_df.empty:
        raise ValueError("Unable to create non-empty chronological train/validation/test splits for anomaly model.")
    return train_df, val_df, test_df


def _backtest_report_rows(scored_df: pd.DataFrame) -> tuple[pd.DataFrame, Dict[str, Any]]:
    if scored_df.empty:
        return pd.DataFrame(), {"groupBy": [], "rows": 0, "metrics": []}
    rows = scored_df.copy()
    rows["actual"] = pd.to_numeric(rows["actual"], errors="coerce").fillna(0.0)
    rows["predicted_label"] = pd.to_numeric(rows["is_anomaly"], errors="coerce").fillna(0.0)
    rows["predicted_prob"] = pd.to_numeric(rows["anomaly_prob"], errors="coerce").fillna(0.0)

    group_cols = [col for col in _GROUP_CANDIDATES if col in rows.columns]
    if not group_cols:
        rows["all"] = "all"
        group_cols = ["all"]

    metrics: List[Dict[str, Any]] = []
    for key, grp in rows.groupby(group_cols, dropna=False):
        if not isinstance(key, tuple):
            key = (key,)
        actual = grp["actual"].astype(int).values
        pred = grp["predicted_label"].astype(int).values
        precision, recall, f1, _ = precision_recall_fscore_support(actual, pred, average="binary", zero_division=0)
        bal = balanced_accuracy_score(actual, pred) if len(np.unique(actual)) > 1 else 1.0
        try:
            auc = float(roc_auc_score(actual, grp["predicted_prob"].values))
        except Exception:
            auc = None
        if auc is not None and (np.isnan(auc) or np.isinf(auc)):
            auc = None
        metrics.append(
            {
                "group": {group_cols[idx]: str(value) for idx, value in enumerate(key)},
                "rows": int(len(grp)),
                "precision": round(float(precision), 6),
                "recall": round(float(recall), 6),
                "f1": round(float(f1), 6),
                "balanced_accuracy": round(float(bal), 6),
                "roc_auc": round(float(auc), 6) if auc is not None else None,
            }
        )
    metrics.sort(key=lambda item: item["rows"], reverse=True)
    return rows, {"groupBy": group_cols, "rows": int(len(rows)), "metrics": metrics}


def train_live_anomaly_model(
    gold_df: pd.DataFrame,
    *,
    provenance_mode: str = "validated_model_artifact",
) -> Dict[str, Any]:
    if provenance_mode not in _ALLOWED_PROVENANCE_MODES:
        raise ValueError(f"Unsupported anomaly provenance_mode: {provenance_mode}")
    if gold_df.empty:
        raise ValueError("Gold dataframe is empty.")
    if "regime" not in gold_df.columns or "dqi" not in gold_df.columns:
        raise ValueError("Gold dataframe must contain `regime` and `dqi` columns.")

    _ensure_dir()

    df = gold_df.copy().sort_values("bucket_start_utc" if "bucket_start_utc" in gold_df.columns else "bucket_ts").reset_index(drop=True)
    feature_cols = _pick_feature_columns(df)
    if not feature_cols:
        raise ValueError("No numeric feature columns available for live anomaly training.")
    df[feature_cols] = df[feature_cols].replace([np.inf, -np.inf], np.nan).fillna(0.0)

    train_df, val_df, test_df = _time_split(df)
    derivation_contract = _fit_derivation_contract(train_df)
    y_train = _derive_labels(train_df, derivation_contract)
    y_val = _derive_labels(val_df, derivation_contract)
    y_test = _derive_labels(test_df, derivation_contract)
    label_mode = "derived_operational_labels"
    label_col = "anomaly_label" if "anomaly_label" in df.columns else None

    scaler = StandardScaler()
    X_train = scaler.fit_transform(train_df[feature_cols].values)
    X_val = scaler.transform(val_df[feature_cols].values)
    X_test = scaler.transform(test_df[feature_cols].values)

    param_grid = [
        {"n_estimators": 150, "contamination": 0.06, "max_samples": 0.7, "max_features": 1.0},
        {"n_estimators": 250, "contamination": 0.10, "max_samples": 0.7, "max_features": 1.0},
        {"n_estimators": 300, "contamination": 0.14, "max_samples": 1.0, "max_features": 1.0},
    ]

    best_model = None
    best_params = param_grid[0]
    best_threshold = 0.5
    best_score = -1e9
    best_lo = 0.0
    best_span = 1.0

    for params in param_grid:
        model = IsolationForest(
            n_estimators=int(params["n_estimators"]),
            contamination=float(params["contamination"]),
            max_samples=float(params["max_samples"]),
            max_features=float(params["max_features"]),
            bootstrap=False,
            random_state=42,
            n_jobs=-1,
        )
        model.fit(X_train)
        train_scores = model.score_samples(X_train)
        val_scores = model.score_samples(X_val)
        lo = float(np.quantile(-train_scores, 0.01))
        hi = float(np.quantile(-train_scores, 0.99))
        span = max(hi - lo, 1e-6)
        val_prob = _score_to_prob(val_scores, lo, span)
        local_best = {"reward": -1e9, "threshold": 0.5}
        for q in np.linspace(0.60, 0.90, 13):
            th = float(np.quantile(val_prob, q))
            y_pred = (val_prob >= th).astype(int)
            precision, recall, f1, _ = precision_recall_fscore_support(y_val, y_pred, average="binary", zero_division=0)
            bal = balanced_accuracy_score(y_val, y_pred) if len(np.unique(y_val)) > 1 else 1.0
            reward = float(0.55 * precision + 0.25 * recall + 0.20 * bal)
            if reward > local_best["reward"]:
                local_best = {"reward": reward, "threshold": th}
        if local_best["reward"] > best_score:
            best_score = local_best["reward"]
            best_threshold = float(local_best["threshold"])
            best_model = model
            best_params = params
            best_lo = lo
            best_span = span

    assert best_model is not None

    def _score_frame(frame: pd.DataFrame, X_arr: np.ndarray, y_truth: np.ndarray) -> pd.DataFrame:
        out = frame.copy()
        out["anomaly_score"] = best_model.score_samples(X_arr)
        out["anomaly_prob"] = _score_to_prob(out["anomaly_score"].values, best_lo, best_span)
        out["policy_profile"] = out["regime"].map(
            lambda regime: "conservative" if regime == "GOOD" else ("balanced" if regime == "TRANSIENT" else "high_sensitivity")
        )
        out["threshold"] = out["regime"].map(
            lambda regime: best_threshold + 0.08 if regime == "GOOD" else (best_threshold if regime == "TRANSIENT" else max(0.05, best_threshold - 0.08))
        ).clip(lower=0.0, upper=1.0)
        out["is_anomaly"] = (out["anomaly_prob"] >= out["threshold"]).astype(int)
        out["actual_label"] = y_truth.astype(int)
        out["predicted"] = out["anomaly_prob"]
        out["actual"] = out["actual_label"].astype(float)
        out["residual"] = out["actual"] - out["predicted"]
        out["label_mode"] = label_mode
        out["label_column"] = label_col
        out["model_used"] = "LIVE_INFLUX_IF"
        return out

    test_scored = _score_frame(test_df, X_test, y_test)
    precision, recall, f1, _ = precision_recall_fscore_support(y_test, test_scored["is_anomaly"].values, average="binary", zero_division=0)
    bal_acc = balanced_accuracy_score(y_test, test_scored["is_anomaly"].values) if len(np.unique(y_test)) > 1 else 1.0
    acc = accuracy_score(y_test, test_scored["is_anomaly"].values)
    try:
        auc = float(roc_auc_score(y_test, test_scored["anomaly_prob"].values))
    except Exception:
        auc = None
    if auc is not None and (np.isnan(auc) or np.isinf(auc)):
        auc = None

    paths = _active_model_paths()
    model_bundle = {
        "provenance_mode": provenance_mode,
        "feature_columns": feature_cols,
        "model": best_model,
        "scaler": scaler,
        "probability_band": {"lo": best_lo, "span": best_span},
        "derivation_contract": derivation_contract,
        "base_threshold": best_threshold,
        "label_mode": label_mode,
        "label_column": label_col,
        "training_context": {
            "rows": int(len(df)),
            "train_rows": int(len(train_df)),
            "val_rows": int(len(val_df)),
            "test_rows": int(len(test_df)),
        },
    }
    joblib.dump(model_bundle, paths["model"])
    joblib.dump(
        {
            "provenance_mode": provenance_mode,
            "feature_columns": feature_cols,
            "derivation_contract": derivation_contract,
            "base_threshold": best_threshold,
            "label_mode": label_mode,
            "label_column": label_col,
        },
        paths["scaler"],
    )

    metrics = {
        "provenance_mode": provenance_mode,
        "precision": float(round(precision, 6)),
        "recall": float(round(recall, 6)),
        "f1_score": float(round(f1, 6)),
        "accuracy": float(round(acc, 6)),
        "balanced_accuracy": float(round(bal_acc, 6)),
        "roc_auc": float(round(auc, 6)) if auc is not None else None,
        "selected_feature_count": len(feature_cols),
        "selected_features": feature_cols,
        "best_params": best_params,
        "model_type": "IsolationForest",
        "model_used": "LIVE_INFLUX_IF",
        "label_mode": label_mode,
        "label_column": label_col,
        "split_strategy": "chronological_time_split",
    }
    paths["metrics"].write_text(json.dumps(metrics, indent=2), encoding="utf-8")

    backtest_rows, backtest_report = _backtest_report_rows(test_scored)
    backtest_rows.to_csv(paths["backtest_rows"], index=False)
    paths["backtest_report"].write_text(json.dumps(backtest_report, indent=2), encoding="utf-8")

    keep_cols = [
        col
        for col in [
            "bucket_start_utc",
            "actual",
            "predicted",
            "residual",
            "regime",
            "dqi",
            "anomaly_score",
            "threshold",
            "policy_profile",
            "is_anomaly",
            "actual_label",
            "label_mode",
            "label_column",
            "model_used",
        ]
        if col in test_scored.columns
    ]
    test_scored[keep_cols].to_csv(paths["results"], index=False)
    return metrics


def score_live_gold_frame(gold_df: pd.DataFrame) -> tuple[Optional[pd.DataFrame], Optional[Dict[str, Any]]]:
    paths = _active_model_paths()
    if not live_model_exists():
        return None, {
            "status": "missing_live_model",
            "provenance_mode": "unavailable",
            "detail": f"Expected {paths['model']} and {paths['scaler']}.",
        }
    if gold_df.empty:
        return None, {
            "status": "empty_gold_frame",
            "provenance_mode": "unavailable",
            "detail": "Gold dataframe is empty.",
        }

    scoped_ok, scoped_status = _validate_scoped_frame(gold_df)
    if not scoped_ok:
        return None, {
            "status": "scope_validation_failed",
            "provenance_mode": "unavailable",
            "detail": f"Anomaly input rows do not match a single scoped run context: {scoped_status}",
        }

    ts_col = "bucket_start_utc" if "bucket_start_utc" in gold_df.columns else ("bucket_ts" if "bucket_ts" in gold_df.columns else None)
    if ts_col is None:
        return None, {
            "status": "no_valid_time_rows",
            "provenance_mode": "unavailable",
            "detail": "Gold dataframe lacks bucket_start_utc and bucket_ts columns.",
        }
    parsed_ts = pd.to_datetime(gold_df[ts_col], utc=True, errors="coerce")
    valid_mask = parsed_ts.notna()
    if not bool(valid_mask.any()):
        return None, {
            "status": "no_valid_time_rows",
            "provenance_mode": "unavailable",
            "detail": "Gold dataframe contains no parseable UTC bucket timestamps.",
        }
    if int(valid_mask.sum()) < _MIN_ROWS_FOR_ANOMALY_SCORING:
        return None, {
            "status": "insufficient_data",
            "provenance_mode": "unavailable",
            "detail": (
                f"Need at least {_MIN_ROWS_FOR_ANOMALY_SCORING} valid Gold buckets to score anomaly detection; "
                f"received {int(valid_mask.sum())}."
            ),
            "requiredRows": _MIN_ROWS_FOR_ANOMALY_SCORING,
            "receivedRows": int(valid_mask.sum()),
        }

    bundle = joblib.load(paths["model"])
    feature_cols: List[str] = bundle["feature_columns"]
    missing = [col for col in feature_cols if col not in gold_df.columns]
    if missing:
        return None, {
            "status": "missing_features",
            "provenance_mode": "unavailable",
            "detail": f"Missing feature columns: {missing[:10]}",
            "missingCount": len(missing),
        }

    df = gold_df.loc[valid_mask].copy()
    df["_bucket_sort_ts"] = parsed_ts.loc[valid_mask]
    numeric_features = df[feature_cols].apply(pd.to_numeric, errors="coerce").replace([np.inf, -np.inf], np.nan)
    coverage = float(numeric_features.notna().mean().mean()) if feature_cols else 0.0
    if coverage < _MIN_FEATURE_COVERAGE:
        return None, {
            "status": "sparse_feature_coverage",
            "provenance_mode": "unavailable",
            "detail": (
                f"Insufficient non-null anomaly feature coverage ({coverage:.3f} < {_MIN_FEATURE_COVERAGE:.3f}); "
                "refusing to fabricate zero-filled scores."
            ),
            "featureCoverage": round(coverage, 6),
        }

    df[feature_cols] = numeric_features.fillna(0.0)
    if "regime" not in df.columns:
        df["regime"] = "TRANSIENT"
    else:
        df["regime"] = df["regime"].fillna("TRANSIENT").astype(str)
    scaler: StandardScaler = bundle["scaler"]
    X = scaler.transform(df[feature_cols].values)
    scores = bundle["model"].score_samples(X)
    lo = float(bundle["probability_band"]["lo"])
    span = float(bundle["probability_band"]["span"])
    base_threshold = float(bundle["base_threshold"])
    df["anomaly_score"] = scores
    df["anomaly_prob"] = _score_to_prob(scores, lo, span)
    df["policy_profile"] = df["regime"].map(
        lambda regime: "conservative" if regime == "GOOD" else ("balanced" if regime == "TRANSIENT" else "high_sensitivity")
    )
    df["threshold"] = df["regime"].map(
        lambda regime: base_threshold + 0.08 if regime == "GOOD" else (base_threshold if regime == "TRANSIENT" else max(0.05, base_threshold - 0.08))
    ).clip(lower=0.0, upper=1.0)
    df["is_anomaly"] = (df["anomaly_prob"] >= df["threshold"]).astype(int)
    df["model_used"] = "LIVE_INFLUX_IF"

    latest = df.sort_values("_bucket_sort_ts").iloc[-1]
    df = df.drop(columns=["_bucket_sort_ts"])
    provenance_mode = str(bundle.get("provenance_mode") or "validated_model_artifact")
    summary = {
        "status": "ok",
        "provenance_mode": provenance_mode,
        "provenanceMode": provenance_mode,
        "provenanceLabel": _provenance_label(provenance_mode),
        "modelUsed": "LIVE_INFLUX_IF",
        "selectedFeatureCount": len(feature_cols),
        "anomalyRate": round(float(df["is_anomaly"].mean()), 6),
        "labelMode": str(bundle.get("label_mode") or "derived_operational_labels"),
        "labelColumn": bundle.get("label_column"),
        "latestBucket": {
            "bucketStartUtc": str(latest.get("bucket_start_utc") or latest.get("bucket_ts")),
            "regime": str(latest.get("regime")),
            "dqi": round(float(latest.get("dqi") or 0.0), 6),
            "anomalyProb": round(float(latest.get("anomaly_prob") or 0.0), 6),
            "threshold": round(float(latest.get("threshold") or 0.0), 6),
            "isAnomaly": bool(latest.get("is_anomaly")),
        },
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
