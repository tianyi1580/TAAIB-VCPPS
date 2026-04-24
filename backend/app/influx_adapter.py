from __future__ import annotations

import logging
import os
from typing import Any, Dict, Optional

import pandas as pd

logger = logging.getLogger(__name__)


def _safe_sql_literal(value: str) -> str:
    return (value or "").replace("'", "''")


def _get_influx_client():
    influx_host = os.getenv("INFLUX_HOST")
    influx_database = os.getenv("INFLUX_DATABASE")
    influx_token = os.getenv("INFLUX_TOKEN")
    if not influx_host or not influx_database or not influx_token:
        return None, "Missing INFLUX_HOST/INFLUX_DATABASE/INFLUX_TOKEN"

    try:
        from influxdb_client_3 import InfluxDBClient3
    except Exception as exc:
        return None, f"Influx client import failed: {exc}"

    return InfluxDBClient3(host=influx_host, database=influx_database, token=influx_token), None


def _query_df(client, query: str) -> Optional[pd.DataFrame]:
    table = client.query(query=query, language="sql")
    if table is None:
        return None
    try:
        return table.to_pandas()
    except Exception:
        return None


def _candidate_lookbacks(requested_hours: int) -> list[int]:
    requested = max(1, int(requested_hours))
    candidates = [requested]
    for hours in (96, 72, 48, 24, 12, 6, 3, 1):
        if hours <= requested:
            candidates.append(hours)
    return list(dict.fromkeys(candidates))


def get_telemetry_window(vcpps_id: str, lookback_hours: int = 24) -> Dict[str, Any]:
    """
    Returns min/max timestamps available for a vCPPS within a discovery lookback.

    This is used to bound the Step-0 Time Window picker to a range where data exists.
    """
    client, err = _get_influx_client()
    if client is None:
        return {
            "source": "fallback",
            "vcppsId": vcpps_id,
            "available_start_utc": None,
            "available_end_utc": None,
            "row_count": 0,
            "detail": err,
        }

    safe_vcpps = _safe_sql_literal(vcpps_id)
    last_error = "No rows returned for telemetry window discovery query."
    df: Optional[pd.DataFrame] = None
    resolved_lookback = int(lookback_hours)
    for hours in _candidate_lookbacks(lookback_hours):
        q = f"""
        SELECT MIN(time) AS min_time, MAX(time) AS max_time, COUNT(*) AS row_count
        FROM iox.sensor
        WHERE "vcppsId" = '{safe_vcpps}'
          AND time >= now() - interval '{int(hours)} hours'
        """.strip()
        try:
            df = _query_df(client, q)
        except Exception as exc:
            last_error = str(exc)
            logger.warning("Telemetry window discovery failed for %s at %sh: %s", vcpps_id, hours, exc)
            df = None
            continue
        if df is not None and not df.empty:
            resolved_lookback = hours
            break

    if df is None or df.empty:
        return {
            "source": "fallback",
            "vcppsId": vcpps_id,
            "available_start_utc": None,
            "available_end_utc": None,
            "row_count": 0,
            "detail": last_error,
        }

    row = df.iloc[0].to_dict()
    min_time = row.get("min_time")
    max_time = row.get("max_time")
    row_count = int(row.get("row_count") or 0)

    # Normalize to UTC ISO strings when possible.
    def _to_iso(value: Any) -> Optional[str]:
        if value is None or value == "":
            return None
        ts = pd.to_datetime(value, utc=True, errors="coerce")
        if pd.isna(ts):
            return None
        return ts.isoformat()

    return {
        "source": "live_influx",
        "vcppsId": vcpps_id,
        "available_start_utc": _to_iso(min_time),
        "available_end_utc": _to_iso(max_time),
        "row_count": row_count,
        "detail": (
            f"ok (resolved discovery lookback={resolved_lookback}h)"
            if row_count > 0
            else f"No telemetry rows found in lookback window (resolved discovery lookback={resolved_lookback}h)."
        ),
    }

