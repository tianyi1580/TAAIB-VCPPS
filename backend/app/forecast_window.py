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
