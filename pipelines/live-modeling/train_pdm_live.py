from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.app.live_pdm_model import train_live_pdm_model
from backend.app.parquet_io import read_parquet


def _resolve_silver_long_path(run_id: str | None) -> Path:
    runtime_root = REPO_ROOT / "backend" / "runtime_data" / "run_layers"
    if run_id:
        path = runtime_root / run_id / "silver_long.parquet"
        if not path.exists():
            raise FileNotFoundError(f"Silver-long artifact not found for run_id={run_id}: {path}")
        return path
    candidates = sorted(runtime_root.glob("*/silver_long.parquet"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not candidates:
        raise FileNotFoundError("No Silver-long artifacts found under backend/runtime_data/run_layers.")
    return candidates[0]


def _resolve_silver_long_paths(limit_recent_runs: int | None = None) -> list[Path]:
    runtime_root = REPO_ROOT / "backend" / "runtime_data" / "run_layers"
    candidates = sorted(runtime_root.glob("*/silver_long.parquet"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not candidates:
        raise FileNotFoundError("No Silver-long artifacts found under backend/runtime_data/run_layers.")
    if limit_recent_runs is not None and limit_recent_runs > 0:
        return candidates[:limit_recent_runs]
    return candidates


def main() -> None:
    parser = argparse.ArgumentParser(description="Train live PdM model from Influx-native Silver-long features.")
    parser.add_argument("--run-id", default=None, help="Optional run ID whose Silver-long artifact should be used.")
    parser.add_argument("--silver-long-path", default=None, help="Optional explicit path to a Silver-long parquet file.")
    parser.add_argument(
        "--limit-recent-runs",
        type=int,
        default=None,
        help="When no explicit run/path is provided, optionally limit the number of recent Silver-long artifacts to combine.",
    )
    parser.add_argument(
        "--events-path",
        default=None,
        help="Optional CSV/Parquet path with real maintenance/intervention events (columns: run_id, pa, machine, event_time).",
    )
    args = parser.parse_args()

    if args.silver_long_path:
        silver_long_paths = [Path(args.silver_long_path)]
    elif args.run_id:
        silver_long_paths = [_resolve_silver_long_path(args.run_id)]
    else:
        silver_long_paths = _resolve_silver_long_paths(limit_recent_runs=args.limit_recent_runs)

    silver_long_df = pd.concat([read_parquet(path) for path in silver_long_paths], ignore_index=True)

    external_events_df = None
    if args.events_path:
        events_path = Path(args.events_path)
        if events_path.suffix.lower() in {".csv", ".txt"}:
            external_events_df = pd.read_csv(events_path)
        else:
            external_events_df = read_parquet(events_path)

    metrics = train_live_pdm_model(silver_long_df, external_events_df=external_events_df)
    print(
        json.dumps(
            {
                "silver_long_paths": [str(path) for path in silver_long_paths],
                "combined_input_rows": int(len(silver_long_df)),
                "external_events_path": str(args.events_path) if args.events_path else None,
                "metrics": metrics,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
