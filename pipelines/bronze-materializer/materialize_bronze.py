from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.app.influx_native_pipeline import (
    build_bronze_frame,
    build_gold_frame,
    build_silver_frames,
    persist_layer_frames,
    summarize_layer_frames,
)
from backend.app.model_compatibility import _get_influx_client, _safe_sql_literal  # reuse live connection helpers


def _run_id(vcpps_id: str) -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    suffix = datetime.now(timezone.utc).strftime("%f")[-4:]
    clean = "".join(ch if ch.isalnum() or ch in {"-", "_"} else "-" for ch in vcpps_id)[:24]
    return f"live-{clean}-{stamp}-{suffix}"


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Legacy pandas materialization path. Use spark_materialize.py for production Bronze/Silver/Gold."
    )
    parser.add_argument("--vcpps-id", required=True, help="Target vCPPS ID from live Influx telemetry.")
    parser.add_argument("--hours", type=int, default=72, help="Telemetry lookback window in hours.")
    parser.add_argument("--tenant-id", default="tenant-live", help="Tenant label for lineage metadata.")
    parser.add_argument("--stream-id", default="stream-live", help="Stream label for lineage metadata.")
    parser.add_argument("--run-id", default=None, help="Optional explicit run ID.")
    args = parser.parse_args()

    backend_env = Path(__file__).resolve().parents[2] / "backend" / ".env"
    load_dotenv(backend_env, override=False)

    print(
        json.dumps(
            {
                "status": "legacy_fallback_mode",
                "message": "This script is a pandas fallback. Production path is pipelines/bronze-materializer/spark_materialize.py.",
            }
        )
    )

    client, err = _get_influx_client()
    if client is None:
        raise RuntimeError(err)

    safe_vcpps = _safe_sql_literal(args.vcpps_id)
    query = f"""
    SELECT time, pa, machine, "machineName", sensor, value, "activeSku", "userId", "vcppsId"
    FROM iox.sensor
    WHERE "vcppsId" = '{safe_vcpps}'
      AND time >= now() - interval '{int(args.hours)} hours'
    ORDER BY time ASC
    """.strip()
    table = client.query(query=query, language="sql")
    frame = table.to_pandas() if table is not None else pd.DataFrame()
    if frame.empty:
        raise RuntimeError("No telemetry rows returned for requested vCPPS/time window.")

    frame["time"] = pd.to_datetime(frame["time"], utc=True, errors="coerce")
    frame["value"] = pd.to_numeric(frame["value"], errors="coerce")
    frame = frame.dropna(subset=["time", "pa", "machine", "sensor", "value"])
    if frame.empty:
        raise RuntimeError("Telemetry rows were returned, but none survived normalization.")

    run_id = args.run_id or _run_id(args.vcpps_id)
    bronze_df = build_bronze_frame(
        frame,
        run_id=run_id,
        tenant=args.tenant_id,
        vcpps=args.vcpps_id,
        stream=args.stream_id,
        horizon="day",
        modeling_type="A-1-Descriptive-RegimeConditioned-LiveInflux",
        sku_mode="single",
        sku_values=[],
        user_id="",
        user_type="",
        goal_ids=[],
    )
    silver_long_df, silver_wide_df = build_silver_frames(bronze_df, bucket_seconds=int(os.getenv("RUN_COMPUTE_BUCKET_SECONDS", "300")))
    gold_df = build_gold_frame(silver_wide_df, goal_ids=[])
    artifact_paths = persist_layer_frames(
        run_id=run_id,
        bronze_df=bronze_df,
        silver_long_df=silver_long_df,
        silver_wide_df=silver_wide_df,
        gold_df=gold_df,
    )
    bronze_summary, silver_summary, gold_summary = summarize_layer_frames(
        bronze_df,
        silver_long_df,
        silver_wide_df,
        gold_df,
        artifact_paths,
    )

    print(
        json.dumps(
            {
                "run_id": run_id,
                "bronze": bronze_summary,
                "silver": silver_summary,
                "gold": gold_summary,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
