#!/usr/bin/env python3
"""DG-03: Offline training, chronological backtesting, and artifact validation CLI.

Trains and validates the three Descriptive AI models (Anomaly Isolation Forest,
Predictive Maintenance Logistic Regression, and Throughput Forecasting) against
scoped Gold / Silver-long parquet snapshots (or a deterministic synthetic smoke
dataset via ``--smoke-test``) and stamps ``provenance_mode="validated_model_artifact"``
on all persisted artifacts and the consolidated ``training_manifest.json``.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
import tempfile
from typing import Any

import numpy as np
import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _build_synthetic_frames(rows: int = 72) -> tuple[pd.DataFrame, pd.DataFrame]:
    rng = np.random.default_rng(42)
    base_ts = datetime(2026, 11, 1, 0, 0, tzinfo=timezone.utc)
    buckets = [base_ts + timedelta(minutes=15 * idx) for idx in range(rows)]
    bucket_iso = [ts.isoformat() for ts in buckets]

    regimes = ["GOOD" if idx % 7 != 0 else ("TRANSIENT" if idx % 14 != 0 else "BAD") for idx in range(rows)]
    dqi = np.clip(0.94 - (np.arange(rows) % 7 == 0) * 0.28 + rng.normal(0.0, 0.02, size=rows), 0.25, 0.99)
    throughput = np.clip(
        135.0 + 8.0 * np.sin(np.linspace(0.0, 4.0 * np.pi, rows)) - (1.0 - dqi) * 45.0 + rng.normal(0.0, 1.5, size=rows),
        40.0,
        220.0,
    )
    instability = np.clip((1.0 - dqi) * 0.8 + rng.uniform(0.01, 0.08, size=rows), 0.0, 1.0)
    flatline = np.clip((np.arange(rows) % 11 == 0) * 0.65 + rng.uniform(0.0, 0.12, size=rows), 0.0, 1.0)
    missing_rate = np.clip(rng.uniform(0.0, 0.05, size=rows), 0.0, 1.0)
    anomaly_label = ((dqi < 0.72) | (instability > 0.32)).astype(int)

    gold_df = pd.DataFrame(
        {
            "tenant_id": "tenant-smoke",
            "vcpps_id": "line-smoke",
            "stream_id": "stream-1",
            "run_id": "run-smoke",
            "bucket_ts": buckets,
            "bucket_start_utc": bucket_iso,
            "regime": regimes,
            "dqi": dqi,
            "throughput_kpi_units_per_hour": throughput,
            "throughput_units_per_hour": throughput,
            "throughput_proxy": throughput,
            "throughput_kpi_source": "real_production_counter",
            "instability_proxy": instability,
            "anomaly_density_proxy": np.clip(anomaly_label * 0.6 + instability * 0.3, 0.0, 1.0),
            "sensor_failures_proxy": missing_rate,
            "flatline_proxy": flatline,
            "active_series": 4,
            "instability_mean": instability,
            "flatline_ratio_max": flatline,
            "missing_data_rate": missing_rate,
            "sensor_temp_mean": 68.0 + instability * 14.0 + rng.normal(0.0, 0.6, size=rows),
            "sensor_vibration_mean": 1.8 + instability * 3.2 + rng.normal(0.0, 0.1, size=rows),
            "sensor_pressure_mean": 4.2 - flatline * 0.7 + rng.normal(0.0, 0.08, size=rows),
            "real_event_count": anomaly_label,
            "anomaly_label": anomaly_label,
        }
    )

    silver_rows: list[dict[str, Any]] = []
    for idx, ts in enumerate(buckets):
        for machine_idx, (pa, machine) in enumerate((("P1", "P1M1"), ("P2", "P2M1"))):
            local_instability = float(np.clip(instability[idx] + (0.08 if machine_idx == 1 and idx % 5 == 0 else 0.0), 0.0, 1.0))
            local_flatline = float(np.clip(flatline[idx] + (0.15 if machine_idx == 0 and idx % 9 == 0 else 0.0), 0.0, 1.0))
            is_fault = int(local_instability > 0.30 or local_flatline > 0.55)
            for sensor_id, base_val in (("temp", 70.0), ("vib", 2.1)):
                val_mean = base_val + local_instability * 10.0
                silver_rows.append(
                    {
                        "tenant_id": "tenant-smoke",
                        "vcpps_id": "line-smoke",
                        "stream_id": "stream-1",
                        "run_id": "run-smoke",
                        "bucket_ts": ts,
                        "bucket_start_utc": ts.isoformat(),
                        "pa": pa,
                        "machine": machine,
                        "machineName": f"Machine {machine}",
                        "sensor": f"{machine}_{sensor_id}",
                        "value_mean": val_mean,
                        "value_std": 0.4 + local_instability * 1.8,
                        "value_min": val_mean - 1.5,
                        "value_max": val_mean + 1.5,
                        "sample_count": 15,
                        "missing_ratio": float(missing_rate[idx]),
                        "flatline_ratio": local_flatline,
                        "instability_component": local_instability,
                        "dqi": float(dqi[idx]),
                        "anomaly_label": is_fault,
                        "real_event_count": is_fault,
                        "fault_event_count": is_fault,
                    }
                )
    silver_long_df = pd.DataFrame(silver_rows)
    return gold_df, silver_long_df


def _redirect_model_paths(module: Any, target_dir: Path, results_name: str) -> dict[str, Any]:
    target_dir.mkdir(parents=True, exist_ok=True)
    originals = {
        "_MODEL_DIR": getattr(module, "_MODEL_DIR", None),
        "_MODEL_PATH": getattr(module, "_MODEL_PATH", None),
        "_SCALER_PATH": getattr(module, "_SCALER_PATH", None),
        "_METRICS_PATH": getattr(module, "_METRICS_PATH", None),
        "_RESULTS_PATH": getattr(module, "_RESULTS_PATH", None),
        "_BACKTEST_ROWS_PATH": getattr(module, "_BACKTEST_ROWS_PATH", None),
        "_BACKTEST_REPORT_PATH": getattr(module, "_BACKTEST_REPORT_PATH", None),
    }
    module._MODEL_DIR = target_dir
    module._MODEL_PATH = target_dir / "trained_model.pkl"
    module._SCALER_PATH = target_dir / "scaler.pkl"
    module._METRICS_PATH = target_dir / "evaluation_metrics.json"
    module._RESULTS_PATH = target_dir / results_name
    module._BACKTEST_ROWS_PATH = target_dir / "backtest_rows.csv"
    module._BACKTEST_REPORT_PATH = target_dir / "backtest_report.json"
    return originals


def _restore_model_paths(module: Any, originals: dict[str, Any]) -> None:
    for attr, value in originals.items():
        if value is not None:
            setattr(module, attr, value)


def _verify_mig15_mig16_contracts(
    *,
    gold_df: pd.DataFrame,
    silver_long_df: pd.DataFrame,
    live_anomaly_model: Any,
    live_pdm_model: Any,
    live_forecast_model: Any,
) -> dict[str, Any]:
    """Exercise MIG-15/MIG-16 empty, sparse, missing-timestamp, and multi-scope contracts."""
    empty_gold = gold_df.iloc[0:0].copy()
    empty_silver = silver_long_df.iloc[0:0].copy()

    multi_gold = gold_df.copy()
    multi_gold.loc[multi_gold.index[-1], "vcpps_id"] = "foreign-line"
    multi_silver = silver_long_df.copy()
    multi_silver.loc[multi_silver.index[-1], "vcpps_id"] = "foreign-line"

    sparse_gold = gold_df.iloc[:2].copy()
    nan_feature_gold = gold_df.copy()
    for col in nan_feature_gold.columns:
        if col not in {"tenant_id", "vcpps_id", "stream_id", "run_id", "bucket_ts", "bucket_start_utc", "regime"}:
            nan_feature_gold[col] = np.nan

    sparse_silver = silver_long_df.copy()
    sparse_silver["missing_ratio"] = 0.96
    one_bucket_silver = silver_long_df[silver_long_df["bucket_ts"] == silver_long_df["bucket_ts"].iloc[0]].copy()

    no_ts_gold = gold_df.drop(columns=["bucket_ts", "bucket_start_utc"], errors="ignore")
    no_ts_silver = silver_long_df.drop(columns=["bucket_ts", "bucket_start_utc"], errors="ignore")

    checks = {
        "anomaly_empty": live_anomaly_model.score_live_gold_frame(empty_gold)[1]["status"],
        "anomaly_scope_mismatch": live_anomaly_model.score_live_gold_frame(multi_gold)[1]["status"],
        "anomaly_no_timestamps": live_anomaly_model.score_live_gold_frame(no_ts_gold)[1]["status"],
        "anomaly_too_few_rows": live_anomaly_model.score_live_gold_frame(sparse_gold)[1]["status"],
        "anomaly_sparse_features": live_anomaly_model.score_live_gold_frame(nan_feature_gold)[1]["status"],
        "pdm_empty": live_pdm_model.score_live_pdm_frame(empty_silver)[1]["status"],
        "pdm_scope_mismatch": live_pdm_model.score_live_pdm_frame(multi_silver)[1]["status"],
        "pdm_no_timestamps": live_pdm_model.score_live_pdm_frame(no_ts_silver)[1]["status"],
        "pdm_sparse_signals": live_pdm_model.score_live_pdm_frame(sparse_silver)[1]["status"],
        "pdm_single_bucket": live_pdm_model.score_live_pdm_frame(one_bucket_silver)[1]["status"],
        "forecast_empty": live_forecast_model.score_live_forecast_frame(empty_gold)[1]["status"],
        "forecast_scope_mismatch": live_forecast_model.score_live_forecast_frame(multi_gold)[1]["status"],
        "forecast_no_timestamps": live_forecast_model.score_live_forecast_frame(no_ts_gold)[1]["status"],
        "forecast_too_few_rows": live_forecast_model.score_live_forecast_frame(sparse_gold)[1]["status"],
        "forecast_sparse_target": live_forecast_model.score_live_forecast_frame(nan_feature_gold)[1]["status"],
    }
    expected = {
        "anomaly_empty": "empty_gold_frame",
        "anomaly_scope_mismatch": "scope_validation_failed",
        "anomaly_no_timestamps": "no_valid_time_rows",
        "anomaly_too_few_rows": "insufficient_data",
        "anomaly_sparse_features": "sparse_feature_coverage",
        "pdm_empty": "empty_silver_frame",
        "pdm_scope_mismatch": "scope_validation_failed",
        "pdm_no_timestamps": "empty_machine_bucket_frame",
        "pdm_sparse_signals": "sparse_feature_coverage",
        "pdm_single_bucket": "insufficient_data",
        "forecast_empty": "empty_gold_frame",
        "forecast_scope_mismatch": "scope_validation_failed",
        "forecast_no_timestamps": "sparse_or_invalid_target_window",
        "forecast_too_few_rows": "insufficient_data",
        "forecast_sparse_target": "sparse_or_invalid_target_window",
    }
    mismatches = {k: {"actual": checks[k], "expected": expected[k]} for k in expected if checks[k] != expected[k]}
    if mismatches:
        raise RuntimeError(f"MIG-15/MIG-16 contract verification failed: {mismatches}")
    return {"passed": True, "checked_cases": len(expected), "statuses": checks}


def run_training_pipeline(
    *,
    gold_df: pd.DataFrame,
    silver_long_df: pd.DataFrame,
    output_dir: Path | None = None,
    verify_contracts: bool = False,
    provenance_mode: str = "validated_model_artifact",
) -> dict[str, Any]:
    from backend.app import live_anomaly_model, live_forecast_model, live_pdm_model

    saved_paths: list[tuple[Any, dict[str, Any]]] = []
    try:
        if output_dir is not None:
            saved_paths.append(
                (live_anomaly_model, _redirect_model_paths(live_anomaly_model, output_dir / "anomaly", "anomaly_results.csv"))
            )
            saved_paths.append(
                (live_pdm_model, _redirect_model_paths(live_pdm_model, output_dir / "pdm", "pdm_results.csv"))
            )
            saved_paths.append(
                (live_forecast_model, _redirect_model_paths(live_forecast_model, output_dir / "forecast", "forecast_results.csv"))
            )

        anomaly_metrics = live_anomaly_model.train_live_anomaly_model(
            gold_df,
            provenance_mode=provenance_mode,
        )
        _, anomaly_score_summary = live_anomaly_model.score_live_gold_frame(gold_df)

        pdm_metrics = live_pdm_model.train_live_pdm_model(
            silver_long_df,
            provenance_mode=provenance_mode,
        )
        _, pdm_score_summary = live_pdm_model.score_live_pdm_frame(silver_long_df)

        forecast_metrics = live_forecast_model.train_live_forecast_model(
            gold_df,
            provenance_mode=provenance_mode,
        )
        _, forecast_score_summary = live_forecast_model.score_live_forecast_frame(
            gold_df,
            horizon_seconds=3600,
        )
        contract_report = (
            _verify_mig15_mig16_contracts(
                gold_df=gold_df,
                silver_long_df=silver_long_df,
                live_anomaly_model=live_anomaly_model,
                live_pdm_model=live_pdm_model,
                live_forecast_model=live_forecast_model,
            )
            if verify_contracts
            else None
        )

        manifest = {
            "generated_at_utc": datetime.now(timezone.utc).isoformat(),
            "provenance_mode": provenance_mode,
            "models": {
                "anomaly_detection": {
                    "provenance_mode": anomaly_metrics.get("provenance_mode"),
                    "score_status": (anomaly_score_summary or {}).get("status"),
                    "metrics": anomaly_metrics,
                },
                "predictive_maintenance": {
                    "provenance_mode": pdm_metrics.get("provenance_mode"),
                    "score_status": (pdm_score_summary or {}).get("status"),
                    "metrics": pdm_metrics,
                },
                "forecasting": {
                    "provenance_mode": forecast_metrics.get("provenance_mode"),
                    "score_status": (forecast_score_summary or {}).get("status"),
                    "score_provenance_mode": (forecast_score_summary or {}).get("provenanceMode"),
                    "metrics": forecast_metrics,
                },
            },
        }
        if contract_report is not None:
            manifest["mig15_mig16_contract_checks"] = contract_report
        manifest_dir = output_dir if output_dir is not None else (REPO_ROOT / "models" / "live")
        manifest_dir.mkdir(parents=True, exist_ok=True)
        manifest_path = manifest_dir / "training_manifest.json"
        manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        manifest["manifest_path"] = str(manifest_path)
        return manifest
    finally:
        for module, originals in saved_paths:
            _restore_model_paths(module, originals)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Offline training and chronological validation CLI for Descriptive AI models (DG-03)."
    )
    parser.add_argument("--gold-parquet", type=Path, help="Path to Gold model-ready parquet file or directory.")
    parser.add_argument("--silver-long-parquet", type=Path, help="Path to Silver-long parquet file or directory.")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=None,
        help="Optional directory for model artifacts (defaults to canonical models/live paths, or a temp dir in --smoke-test).",
    )
    parser.add_argument(
        "--smoke-test",
        action="store_true",
        help="Run offline training + validation against a deterministic synthetic dataset.",
    )
    parser.add_argument(
        "--verify-contracts",
        action="store_true",
        help="Verify MIG-15/MIG-16 empty, sparse, missing-timestamp, and multi-scope input contracts on all 3 models.",
    )
    parser.add_argument(
        "--provenance-mode",
        choices=("validated_model_artifact", "synthetic_demo_baseline"),
        default=None,
        help="Explicit artifact provenance mode (defaults to synthetic_demo_baseline when materializing --smoke-test --output-dir, else validated_model_artifact).",
    )
    args = parser.parse_args(argv)

    if args.smoke_test:
        gold_df, silver_long_df = _build_synthetic_frames()
        if args.output_dir is not None:
            effective_provenance = args.provenance_mode or "synthetic_demo_baseline"
            manifest = run_training_pipeline(
                gold_df=gold_df,
                silver_long_df=silver_long_df,
                output_dir=args.output_dir,
                verify_contracts=args.verify_contracts,
                provenance_mode=effective_provenance,
            )
        else:
            effective_provenance = args.provenance_mode or "validated_model_artifact"
            with tempfile.TemporaryDirectory(prefix="dg03_smoke_") as tmp:
                manifest = run_training_pipeline(
                    gold_df=gold_df,
                    silver_long_df=silver_long_df,
                    output_dir=Path(tmp),
                    verify_contracts=args.verify_contracts,
                    provenance_mode=effective_provenance,
                )
        payload: dict[str, Any] = {
            "status": "ok",
            "mode": "smoke_test",
            "provenance_mode": manifest["provenance_mode"],
            "models": {
                name: {"provenance_mode": info["provenance_mode"], "score_status": info["score_status"]}
                for name, info in manifest["models"].items()
            },
        }
        if args.output_dir is not None:
            payload["manifest_path"] = manifest["manifest_path"]
        if "mig15_mig16_contract_checks" in manifest:
            payload["mig15_mig16_contract_checks"] = manifest["mig15_mig16_contract_checks"]
        print(json.dumps(payload, indent=2))
        return 0

    if not args.gold_parquet or not args.silver_long_parquet:
        parser.error("Provide both --gold-parquet and --silver-long-parquet, or pass --smoke-test.")

    gold_df = pd.read_parquet(args.gold_parquet)
    silver_long_df = pd.read_parquet(args.silver_long_parquet)
    effective_provenance = args.provenance_mode or "validated_model_artifact"
    manifest = run_training_pipeline(
        gold_df=gold_df,
        silver_long_df=silver_long_df,
        output_dir=args.output_dir,
        verify_contracts=args.verify_contracts,
        provenance_mode=effective_provenance,
    )
    print(json.dumps({"status": "ok", "manifest_path": manifest["manifest_path"], "provenance_mode": manifest["provenance_mode"]}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
