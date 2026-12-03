"""DG-02 & DG-03 tests: truthful KPI unavailability, heuristic GRASP+RL provenance, and forecast artifact provenance."""
from __future__ import annotations

from pathlib import Path
import pandas as pd
import pytest

from backend.app import grasp_rl_loop, live_forecast_model
from backend.app.grasp_rl_loop import optimize_grasp_rl_recommendations
from backend.app.run_compute import _build_grasp_rl_artifacts
from backend.app.services import build_optimization_comparison
from scripts.train_descriptive_models import _build_synthetic_frames, run_training_pipeline


def _sample_telemetry_frame() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "time": pd.to_datetime(["2026-11-01T00:00:00Z", "2026-11-01T00:15:00Z"], utc=True),
            "pa": ["P1", "P1"],
            "machine": ["P1M1", "P1M1"],
            "sensor": ["P1M1S1", "P1M1S1"],
            "value": [42.0, 43.0],
        }
    )


def test_unavailable_kpi_cards_suppress_fabricated_degraded_regime_and_candidates():
    """DG-02: Missing quality_yield / downtime on vCPPS document must never coerce to 0.0 -> 'degraded'."""
    production_kpis = [
        {"id": "oee", "value": 0.0, "sourceMode": "unavailable", "status": "neutral", "deltaLabel": "Not on the vCPPS document"},
        {"id": "throughput", "value": 140.0, "sourceMode": "measured", "status": "neutral", "deltaLabel": ""},
        {"id": "downtime", "value": 0.0, "sourceMode": "unavailable", "status": "neutral", "deltaLabel": "Not on the vCPPS document"},
        {"id": "quality-yield", "value": 0.0, "sourceMode": "unavailable", "status": "neutral", "deltaLabel": "Not on the vCPPS document"},
    ]
    artifacts = _build_grasp_rl_artifacts(
        run_id="run-dg02",
        tenant="tenant-a",
        vcpps="line-a",
        stream="stream-1",
        sku_values=[],
        frame=_sample_telemetry_frame(),
        silver_long_df=pd.DataFrame(),
        zone_cards=[],
        kpi_proxy={"throughput": 140.0, "quality_yield": 0.0, "downtime_minutes": 0.0, "oee": 0.0},
        maintenance_items=[],
        production_kpis=production_kpis,
    )
    assert artifacts["status"] == "unavailable"
    assert artifacts["provenance_mode"] == "rule_based_heuristic"
    assert artifacts["regime_segmentation"]["current_regime"] == "unavailable"
    assert set(artifacts["missing_inputs"]) == {"quality_yield", "downtime_minutes"}
    assert artifacts["policy_candidates"] == []
    assert artifacts["selected_policy"] is None


def test_available_grasp_rl_loop_is_explicitly_labeled_rule_based_heuristic(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(grasp_rl_loop, "_STATE_PATH", tmp_path / "grasp_rl_loop_state.json")
    loop = optimize_grasp_rl_recommendations(
        run_id="run-heur",
        tenant="tenant-a",
        vcpps="line-a",
        stream="stream-1",
        sku_values=["SKU1"],
        regime="degraded",
        kpi_proxy={"throughput": 120.0, "quality_yield": 90.5, "downtime_minutes": 18.0},
        maintenance_items=[{"assetId": "P1M1", "healthScore": 0.64}],
        anomaly_pressure=0.25,
        feature_importance={"P1M1S1": 0.82},
    )
    assert loop["status"] == "available"
    assert loop["provenance_mode"] == "rule_based_heuristic"
    assert len(loop["policy_candidates"]) >= 1
    assert all(c["provenance_mode"] == "rule_based_heuristic" for c in loop["policy_candidates"])
    assert "RL policy engine" not in str(loop)


def test_services_optimization_respects_unavailable_grasp_status(monkeypatch):
    from backend.app import services

    fake_payload = {
        "kpis": [{"id": "throughput", "value": 125.0}],
        "zoneStatus": [],
        "maintenance": [],
        "forecast": {
            "points": [
                {"timestampUtc": "2026-11-01T00:00:00Z", "phase": "history_actual", "actual": 125.0},
                {"timestampUtc": "2026-11-01T01:00:00Z", "phase": "forecast_future", "predicted": 124.0},
            ],
            "summary": "Stable",
            "avgActual": 125.0,
            "avgPredicted": 124.0,
            "avgResidual": 0.0,
            "trend": "stable",
            "confidenceScore": 0.8,
            "provenanceMode": "runtime_trained_baseline",
        },
        "meta": {
            "grasp_rl_artifacts": {
                "status": "unavailable",
                "provenance_mode": "rule_based_heuristic",
                "missing_inputs": ["quality_yield"],
                "regime_segmentation": {"current_regime": "unavailable"},
                "policy_candidates": [],
                "selected_policy": None,
            }
        },
    }
    monkeypatch.setattr(services, "_load_run_payload", lambda _ctx: (fake_payload, "ok"))
    resp = build_optimization_comparison({"runId": "run-u", "tenantId": "tenant-a", "vcppsId": "line-a"})
    assert resp.summary.graspRlStatus == "unavailable"
    assert resp.summary.graspProvenanceMode == "rule_based_heuristic"
    assert resp.summary.regimeContext == "unavailable"
    assert resp.summary.policyCandidates == []
    assert "runtime_trained_baseline" in (resp.summary.sourceLabel or "")


def test_forecast_runtime_baseline_vs_validated_artifact_and_strict_gate(tmp_path: Path, monkeypatch):
    gold_df, silver_long_df = _build_synthetic_frames(rows=48)
    model_dir = tmp_path / "forecast_runtime"
    model_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(live_forecast_model, "_MODEL_DIR", model_dir)
    monkeypatch.setattr(live_forecast_model, "_MODEL_PATH", model_dir / "model.joblib")
    monkeypatch.setattr(live_forecast_model, "_SCALER_PATH", model_dir / "scaler.joblib")
    monkeypatch.setattr(live_forecast_model, "_METRICS_PATH", model_dir / "metrics.json")
    monkeypatch.setattr(live_forecast_model, "_RESULTS_PATH", model_dir / "results.csv")
    monkeypatch.setattr(live_forecast_model, "_BACKTEST_ROWS_PATH", model_dir / "backtest.csv")
    monkeypatch.setattr(live_forecast_model, "_BACKTEST_REPORT_PATH", model_dir / "report.json")

    # Strict gate blocks scoring when no validated artifact exists.
    monkeypatch.setenv("TAAIB_FORECAST_REQUIRE_VALIDATED_ARTIFACT", "1")
    scored_df, summary = live_forecast_model.score_live_forecast_frame(gold_df, horizon_seconds=1800)
    assert scored_df is None
    assert summary is not None
    assert summary["status"] == "missing_validated_forecast_model"
    assert summary["provenanceMode"] == "unavailable"

    # Default runtime auto-training stamps runtime_trained_baseline.
    monkeypatch.setenv("TAAIB_FORECAST_REQUIRE_VALIDATED_ARTIFACT", "0")
    scored_df, summary = live_forecast_model.score_live_forecast_frame(gold_df, horizon_seconds=1800)
    assert scored_df is not None and summary is not None
    assert summary["status"] == "ok"
    assert summary["provenanceMode"] == "runtime_trained_baseline"
    assert summary["provenanceLabel"] == "Runtime-trained baseline (unvalidated)"

    # Strict gate rejects runtime-trained artifact until offline validation CLI runs.
    monkeypatch.setenv("TAAIB_FORECAST_REQUIRE_VALIDATED_ARTIFACT", "1")
    scored_df, summary = live_forecast_model.score_live_forecast_frame(gold_df, horizon_seconds=1800)
    assert scored_df is None
    assert summary["status"] == "unvalidated_or_incompatible_forecast_artifact"

    # DG-03 offline CLI validates all three models with validated_model_artifact provenance
    # and verifies MIG-15/MIG-16 empty, sparse, missing-timestamp, and multi-scope contracts.
    cli_out = tmp_path / "offline_validated"
    manifest = run_training_pipeline(
        gold_df=gold_df,
        silver_long_df=silver_long_df,
        output_dir=cli_out,
        verify_contracts=True,
    )
    assert manifest["provenance_mode"] == "validated_model_artifact"
    for name in ("anomaly_detection", "predictive_maintenance", "forecasting"):
        assert manifest["models"][name]["provenance_mode"] == "validated_model_artifact"
        assert manifest["models"][name]["score_status"] == "ok"
    contract_checks = manifest["mig15_mig16_contract_checks"]
    assert contract_checks["passed"] is True
    assert contract_checks["checked_cases"] == 15


def test_dg03_canonical_pkl_layout_and_models_live_dir_env_roundtrip(tmp_path, monkeypatch):
    from backend.app import live_anomaly_model, live_forecast_model, live_pdm_model
    from scripts.train_descriptive_models import _build_synthetic_frames, main as cli_main

    demo_dir = tmp_path / "demo_models_live"
    rc = cli_main(["--smoke-test", "--output-dir", str(demo_dir)])
    assert rc == 0

    for sub in ("anomaly", "pdm", "forecast"):
        assert (demo_dir / sub / "trained_model.pkl").exists()
        assert (demo_dir / sub / "scaler.pkl").exists()
        assert (demo_dir / sub / "evaluation_metrics.json").exists()
        assert (demo_dir / sub / "backtest_report.json").exists()
    assert (demo_dir / "training_manifest.json").exists()

    # Point runtime modules at TAAIB_MODELS_LIVE_DIR without monkeypatching _MODEL_PATH.
    monkeypatch.setenv("TAAIB_MODELS_LIVE_DIR", str(demo_dir))
    monkeypatch.setenv("TAAIB_FORECAST_REQUIRE_VALIDATED_ARTIFACT", "0")
    assert live_anomaly_model.live_model_exists() is True
    assert live_pdm_model.live_pdm_model_exists() is True
    assert live_forecast_model.live_forecast_model_exists() is True

    gold_df, silver_long_df = _build_synthetic_frames()
    _, anom_summary = live_anomaly_model.score_live_gold_frame(gold_df)
    _, pdm_summary = live_pdm_model.score_live_pdm_frame(silver_long_df)
    _, fc_summary = live_forecast_model.score_live_forecast_frame(gold_df, horizon_seconds=1800)

    # Synthetic --smoke-test --output-dir artifacts stamp synthetic_demo_baseline honestly,
    # never claiming validated_model_artifact on unvalidated synthetic data.
    assert anom_summary["status"] == "ok"
    assert anom_summary["provenance_mode"] == "synthetic_demo_baseline"
    assert "Synthetic demo" in anom_summary["provenanceLabel"]
    assert pdm_summary["status"] == "ok"
    assert pdm_summary["provenance_mode"] == "synthetic_demo_baseline"
    assert fc_summary["status"] == "ok"
    assert fc_summary["provenanceMode"] == "synthetic_demo_baseline"
    assert "Synthetic demo" in fc_summary["provenanceLabel"]

    # Strict validated-artifact production gate still rejects synthetic_demo_baseline.
    monkeypatch.setenv("TAAIB_FORECAST_REQUIRE_VALIDATED_ARTIFACT", "1")
    strict_df, strict_summary = live_forecast_model.score_live_forecast_frame(gold_df, horizon_seconds=1800)
    assert strict_df is None
    assert strict_summary["status"] == "unvalidated_or_incompatible_forecast_artifact"

