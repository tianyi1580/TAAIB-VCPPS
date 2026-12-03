import math
import tempfile
import unittest
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.exceptions import ConvergenceWarning

import backend.app.live_forecast_model as lfm


def _build_gold_frame(
    *,
    rows: int = 96,
    base_value: float = 160.0,
    amplitude: float = 24.0,
    sparse: bool = False,
    missing_target: bool = False,
    constant: bool = False,
    multi_scope: bool = False,
    source_mode: str = "real_counter_signal",
) -> pd.DataFrame:
    ts = pd.date_range("2026-04-20T00:00:00Z", periods=rows, freq="5min", tz="UTC")
    if sparse:
        ts = ts.delete(list(range(4, len(ts), 7)))
    seq = np.arange(len(ts), dtype=float)
    if constant:
        values = np.full(len(ts), base_value, dtype=float)
    else:
        values = base_value + amplitude * np.sin(seq / 3.0) + 6.0 * np.cos(seq / 8.0)
    values = np.clip(values, 0.0, None)

    if source_mode == "proxy_telemetry_density":
        throughput_units = np.full(len(ts), np.nan, dtype=float)
        throughput_kpi_source = "proxy_telemetry_density"
    else:
        throughput_units = values.copy()
        throughput_kpi_source = "real_counter_signal"

    if missing_target:
        throughput_kpi = np.full(len(ts), np.nan, dtype=float)
        throughput_units = np.full(len(ts), np.nan, dtype=float)
        throughput_proxy = np.full(len(ts), np.nan, dtype=float)
    else:
        throughput_kpi = values.copy()
        throughput_proxy = values.copy()

    frame = pd.DataFrame(
        {
            "tenant_id": "tenant-a",
            "vcpps_id": "vcpps-a",
            "stream_id": "stream-1",
            "run_id": "run-1",
            "bucket_start_utc": ts,
            "throughput_kpi_units_per_hour": throughput_kpi,
            "throughput_units_per_hour": throughput_units,
            "throughput_proxy": throughput_proxy,
            "throughput_kpi_source": throughput_kpi_source,
            "dqi": np.clip(0.35 + 0.05 * np.sin(seq / 10.0), 0.0, 1.0),
            "anomaly_density_proxy": np.clip(0.2 + 0.03 * np.cos(seq / 9.0), 0.0, 1.0),
            "instability_proxy": np.clip(0.15 + 0.02 * np.sin(seq / 6.0), 0.0, 1.0),
            "sensor_failures_proxy": np.clip(0.08 + 0.01 * np.cos(seq / 5.0), 0.0, 1.0),
            "flatline_proxy": np.clip(0.04 + 0.01 * np.sin(seq / 11.0), 0.0, 1.0),
        }
    )

    if multi_scope and len(frame) > 10:
        frame.loc[frame.index[len(frame) // 2 :], "tenant_id"] = "tenant-b"
    return frame


class LiveForecastModelTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        root = Path(self._tmpdir.name) / "forecast"
        root.mkdir(parents=True, exist_ok=True)

        self._orig_paths = (
            lfm._MODEL_DIR,
            lfm._MODEL_PATH,
            lfm._SCALER_PATH,
            lfm._METRICS_PATH,
            lfm._RESULTS_PATH,
            lfm._BACKTEST_ROWS_PATH,
            lfm._BACKTEST_REPORT_PATH,
        )
        lfm._MODEL_DIR = root
        lfm._MODEL_PATH = root / "trained_model.pkl"
        lfm._SCALER_PATH = root / "scaler.pkl"
        lfm._METRICS_PATH = root / "evaluation_metrics.json"
        lfm._RESULTS_PATH = root / "forecast_results.csv"
        lfm._BACKTEST_ROWS_PATH = root / "backtest_rows.csv"
        lfm._BACKTEST_REPORT_PATH = root / "backtest_report.json"

    def tearDown(self) -> None:
        (
            lfm._MODEL_DIR,
            lfm._MODEL_PATH,
            lfm._SCALER_PATH,
            lfm._METRICS_PATH,
            lfm._RESULTS_PATH,
            lfm._BACKTEST_ROWS_PATH,
            lfm._BACKTEST_REPORT_PATH,
        ) = self._orig_paths
        self._tmpdir.cleanup()

    def test_normal_values_train_and_score(self) -> None:
        gold = _build_gold_frame(rows=120, base_value=180.0, amplitude=28.0)
        metrics = lfm.train_live_forecast_model(gold)
        self.assertIn("target_column", metrics)
        scored, summary = lfm.score_live_forecast_frame(gold)
        self.assertIsNotNone(scored)
        self.assertEqual(summary.get("status"), "ok")
        self.assertEqual(summary.get("targetColumn"), "throughput_kpi_units_per_hour")
        self.assertIn(summary.get("signalMode"), {"real_counter", "kpi_derived", "mixed"})
        self.assertIsInstance(summary.get("futureForecast"), list)

    def test_near_zero_values_are_clamped_non_negative(self) -> None:
        gold = _build_gold_frame(rows=90, base_value=0.7, amplitude=0.4, source_mode="real_counter_signal")
        scored, summary = lfm.score_live_forecast_frame(gold)
        self.assertEqual(summary.get("status"), "ok")
        self.assertTrue(bool((scored["predicted"] >= 0.0).all()))

    def test_large_range_triggers_auto_retrain_when_scale_shifts(self) -> None:
        low = _build_gold_frame(rows=100, base_value=180.0, amplitude=24.0)
        _, low_summary = lfm.score_live_forecast_frame(low)
        self.assertEqual(low_summary.get("status"), "ok")

        high = _build_gold_frame(rows=100, base_value=42000.0, amplitude=7000.0, source_mode="proxy_telemetry_density")
        _, high_summary = lfm.score_live_forecast_frame(high)
        self.assertEqual(high_summary.get("status"), "ok")
        self.assertTrue(bool(high_summary.get("autoRetrained")))

    def test_sparse_timestamps_are_supported(self) -> None:
        gold = _build_gold_frame(rows=120, base_value=210.0, amplitude=34.0, sparse=True)
        scored, summary = lfm.score_live_forecast_frame(gold)
        self.assertEqual(summary.get("status"), "ok")
        self.assertGreaterEqual(len(scored), 20)

    def test_missing_target_values_raise(self) -> None:
        gold = _build_gold_frame(rows=96, missing_target=True)
        with self.assertRaises(ValueError):
            lfm.train_live_forecast_model(gold)

    def test_constant_series_prefers_stable_forecast(self) -> None:
        gold = _build_gold_frame(rows=96, base_value=144.0, amplitude=0.0, constant=True)
        scored, summary = lfm.score_live_forecast_frame(gold)
        self.assertEqual(summary.get("status"), "ok")
        mae = float((pd.to_numeric(scored["actual"], errors="coerce") - pd.to_numeric(scored["predicted"], errors="coerce")).abs().mean())
        self.assertTrue(mae <= 1.0)

    def test_scope_mismatch_is_rejected(self) -> None:
        gold = _build_gold_frame(rows=96, multi_scope=True)
        scored, summary = lfm.score_live_forecast_frame(gold)
        self.assertIsNone(scored)
        self.assertEqual((summary or {}).get("status"), "scope_validation_failed")

    def test_future_forecast_respects_horizon_and_timestamps(self) -> None:
        gold = _build_gold_frame(rows=96, base_value=160.0, amplitude=20.0)
        scored, summary = lfm.score_live_forecast_frame(gold, horizon_seconds=3600)
        self.assertEqual((summary or {}).get("status"), "ok")
        self.assertIsNotNone(scored)
        future = (summary or {}).get("futureForecast") or []
        self.assertGreaterEqual(len(future), 1)
        last_hist_ts = pd.to_datetime(scored["bucket_start_utc"].iloc[-1], utc=True, errors="coerce")
        first_future_ts = pd.to_datetime(future[0].get("timestampUtc"), utc=True, errors="coerce")
        self.assertTrue(first_future_ts > last_hist_ts)

    def test_trainer_converges_without_sklearn_convergence_warnings_across_scales(self) -> None:
        for base_value, amplitude in ((0.7, 0.4), (180.0, 28.0), (42000.0, 7000.0)):
            gold = _build_gold_frame(rows=100, base_value=base_value, amplitude=amplitude)
            with warnings.catch_warnings(record=True) as caught:
                warnings.simplefilter("always", ConvergenceWarning)
                metrics = lfm.train_live_forecast_model(gold)
            conv_warnings = [w for w in caught if issubclass(w.category, ConvergenceWarning)]
            self.assertEqual(conv_warnings, [], f"Unexpected ConvergenceWarning for base={base_value}: {conv_warnings}")
            self.assertIn("RMSE", metrics)


if __name__ == "__main__":
    unittest.main()
