from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.app.live_anomaly_model import train_live_anomaly_model
from backend.app.live_forecast_model import train_live_forecast_model
from backend.app.live_pdm_model import train_live_pdm_model
from backend.app.parquet_io import read_parquet


def _resolve_recent_paths(name: str, limit_recent_runs: int | None = None) -> list[Path]:
    root = REPO_ROOT / "backend" / "runtime_data" / "run_layers"
    candidates = sorted(root.glob(f"*/{name}"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not candidates:
        raise FileNotFoundError(f"No artifacts found for {name} under {root}")
    if limit_recent_runs is not None and limit_recent_runs > 0:
        return candidates[:limit_recent_runs]
    return candidates


def main() -> None:
    parser = argparse.ArgumentParser(description="Retrain live anomaly/forecast/PdM models from recent run-layer artifacts.")
    parser.add_argument(
        "--limit-recent-runs",
        type=int,
        default=20,
        help="Number of most-recent run artifacts to combine for training (default: 20).",
    )
    parser.add_argument(
        "--events-path",
        default=None,
        help="Optional CSV/Parquet path with external maintenance/intervention events for PdM training.",
    )
    args = parser.parse_args()

    gold_paths = _resolve_recent_paths("gold_model_ready.parquet", limit_recent_runs=args.limit_recent_runs)
    silver_long_paths = _resolve_recent_paths("silver_long.parquet", limit_recent_runs=args.limit_recent_runs)

    gold_df = pd.concat([read_parquet(path) for path in gold_paths], ignore_index=True)
    silver_long_df = pd.concat([read_parquet(path) for path in silver_long_paths], ignore_index=True)

    external_events_df = None
    if args.events_path:
        events_path = Path(args.events_path)
        if events_path.suffix.lower() in {".csv", ".txt"}:
            external_events_df = pd.read_csv(events_path)
        else:
            external_events_df = read_parquet(events_path)

    summary = {
        "input": {
            "gold_paths": [str(path) for path in gold_paths],
            "silver_long_paths": [str(path) for path in silver_long_paths],
            "combined_gold_rows": int(len(gold_df)),
            "combined_silver_long_rows": int(len(silver_long_df)),
            "external_events_path": str(args.events_path) if args.events_path else None,
        },
        "models": {
            "forecast": train_live_forecast_model(gold_df),
            "anomaly": train_live_anomaly_model(gold_df),
            "pdm": train_live_pdm_model(silver_long_df, external_events_df=external_events_df),
        },
    }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
