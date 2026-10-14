"""Forecast history follows the selected time window."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

import pandas as pd


def history_frame_for_window(
    frame: pd.DataFrame,
    ts_col: str,
    start_ts: Any,
    end_ts: Any,
) -> pd.DataFrame:
    """Buckets inside Start and End. A longer window keeps more than 24 buckets."""
    ordered = frame.sort_values(ts_col)
    stamps = pd.to_datetime(ordered[ts_col], utc=True, errors="coerce")
    start = pd.to_datetime(start_ts, utc=True, errors="coerce")
    end = pd.to_datetime(end_ts, utc=True, errors="coerce")
    if pd.isna(start) or pd.isna(end):
        return ordered.copy()
    inside = stamps.notna() & (stamps >= start) & (stamps <= end)
    windowed = ordered.loc[inside]
    if windowed.empty:
        return ordered.copy()
    return windowed.copy()


def history_points_for_window(
    frame: pd.DataFrame,
    ts_col: str,
    value_col: str,
    start_ts: Any,
    end_ts: Any,
) -> List[Dict[str, Any]]:
    """History points for the selected window. Future forecast points are not included."""
    if frame is None or frame.empty or ts_col not in frame.columns or value_col not in frame.columns:
        return []
    history_df = history_frame_for_window(frame, ts_col, start_ts, end_ts)
    points: List[Dict[str, Any]] = []
    for _, row in history_df.iterrows():
        bucket_ts = pd.to_datetime(row.get(ts_col), utc=True, errors="coerce")
        value = pd.to_numeric(row.get(value_col), errors="coerce")
        points.append(
            {
                "timestampUtc": bucket_ts.isoformat() if not pd.isna(bucket_ts) else str(row.get(ts_col)),
                "phase": "history_actual",
                "actual": float(value) if not pd.isna(value) else 0.0,
                "predicted": None,
                "residual": None,
            }
        )
    return points


def trim_phased_forecast_points(
    points: List[Dict[str, Any]],
    future_limit: Optional[int],
) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Keep every history point. The horizon limit applies only to future points."""
    history = [item for item in points if str(item.get("phase") or "").strip().lower().startswith("history")]
    future = [item for item in points if str(item.get("phase") or "").strip().lower().startswith("forecast")]
    if future_limit:
        future = future[:future_limit] if len(future) > future_limit else future
    return history, future, history + future
