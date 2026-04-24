from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.app.live_forecast_model import train_live_forecast_model
from backend.app.parquet_io import read_parquet


def _resolve_gold_path(run_id: str | None) -> Path:
    runtime_root = REPO_ROOT / "backend" / "runtime_data" / "run_layers"
    if run_id:
        path = runtime_root / run_id / "gold_model_ready.parquet"
        if not path.exists():
            raise FileNotFoundError(f"Gold artifact not found for run_id={run_id}: {path}")
        return path
    candidates = sorted(runtime_root.glob("*/gold_model_ready.parquet"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not candidates:
        raise FileNotFoundError("No Gold artifacts found under backend/runtime_data/run_layers.")
    return candidates[0]


def _resolve_gold_paths(limit_recent_runs: int | None = None) -> list[Path]:
    runtime_root = REPO_ROOT / "backend" / "runtime_data" / "run_layers"
    candidates = sorted(runtime_root.glob("*/gold_model_ready.parquet"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not candidates:
        raise FileNotFoundError("No Gold artifacts found under backend/runtime_data/run_layers.")
    if limit_recent_runs is not None and limit_recent_runs > 0:
        return candidates[:limit_recent_runs]
    return candidates


def main() -> None:
    parser = argparse.ArgumentParser(description="Train live forecast model from Influx-native Gold features.")
    parser.add_argument("--run-id", default=None, help="Optional run ID whose Gold artifact should be used.")
    parser.add_argument("--gold-path", default=None, help="Optional explicit path to a Gold parquet file.")
    parser.add_argument(
        "--limit-recent-runs",
        type=int,
        default=None,
        help="When no explicit run/path is provided, optionally combine N most-recent Gold artifacts.",
    )
    args = parser.parse_args()

    if args.gold_path:
        gold_paths = [Path(args.gold_path)]
    elif args.run_id:
        gold_paths = [_resolve_gold_path(args.run_id)]
    else:
        gold_paths = _resolve_gold_paths(limit_recent_runs=args.limit_recent_runs)

    gold_df = pd.concat([read_parquet(path) for path in gold_paths], ignore_index=True)
    metrics = train_live_forecast_model(gold_df)
    print(
        json.dumps(
            {
                "gold_paths": [str(path) for path in gold_paths],
                "combined_input_rows": int(len(gold_df)),
                "metrics": metrics,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
