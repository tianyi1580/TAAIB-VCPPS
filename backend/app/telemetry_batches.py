"""Chunk a Timescale read by machine without deciding which rows are kept.

An empty machine list means the caller has not narrowed the plant. A non-empty
list is the hierarchy selection and is the only machine filter.

Slide 24 SCL-07–11 live here as query-shape helpers. They do not decide
which document signals exist; they only bound HOW a window is read.
"""

from __future__ import annotations

import hashlib
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple


class QueryCancelled(Exception):
    """SCL-08: a worker stopped between partitions. No rows were dropped silently."""


def dedupe_ids(ids: Sequence[str]) -> List[str]:
    clean: List[str] = []
    seen: set[str] = set()
    for raw in ids:
        item = str(raw or "").strip()
        if not item or item in seen:
            continue
        seen.add(item)
        clean.append(item)
    return clean


def chunk_ids(ids: Sequence[str], size: int) -> List[List[str]]:
    clean = dedupe_ids(ids)
    width = max(1, int(size))
    return [clean[index : index + width] for index in range(0, len(clean), width)]


def machine_id_predicate(machine_ids: Sequence[str]) -> tuple[str, List[str]]:
    """Placeholder IN-list. Identifiers are parameters, not pasted into SQL."""
    ids = dedupe_ids(machine_ids)
    if not ids:
        return "", []
    placeholders = ", ".join(["%s"] * len(ids))
    return f"machine_id IN ({placeholders})", ids


def signal_id_predicate(signal_ids: Sequence[str]) -> tuple[str, List[str]]:
    """Sensor or actuator id. Same placeholders twice; values are parameters."""
    ids = dedupe_ids(signal_ids)
    if not ids:
        return "", []
    placeholders = ", ".join(["%s"] * len(ids))
    clause = f"(sensor_id IN ({placeholders}) OR actuator_id IN ({placeholders}))"
    return clause, list(ids) + list(ids)


def closed_time_window(start_utc: Optional[str], end_utc: Optional[str]) -> bool:
    """SCL-07: an ordinary analytical read needs both ends."""
    return bool(str(start_utc or "").strip() and str(end_utc or "").strip())


def refuse_unbounded_analytical_read(start_utc: Optional[str], end_utc: Optional[str]) -> Optional[str]:
    if closed_time_window(start_utc, end_utc):
        return None
    return "unbounded_window_refused"


def parse_utc(value: str) -> datetime:
    token = str(value or "").strip().replace("Z", "+00:00")
    parsed = datetime.fromisoformat(token)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def time_partitions(
    start_utc: str,
    end_utc: str,
    hours: float = 1.0,
) -> List[Tuple[str, str]]:
    """SCL-08: split a closed window into time slices. Adjacent, no overlap, no gap."""
    start = parse_utc(start_utc)
    end = parse_utc(end_utc)
    if start >= end:
        return []
    width = timedelta(hours=max(0.25, float(hours)))
    slices: List[Tuple[str, str]] = []
    cursor = start
    while cursor < end:
        nxt = min(cursor + width, end)
        slices.append((cursor.isoformat(), nxt.isoformat()))
        cursor = nxt
    return slices


def estimate_frame_bytes(row_count: int, column_count: int = 12) -> int:
    """Rough in-process size. Used as a cap signal, not a wire measurement."""
    return max(0, int(row_count)) * max(1, int(column_count)) * 32


def authorized_cache_key(
    *,
    tenant_schema: str,
    vcpps_id: str,
    purpose: str,
    start_utc: str,
    end_utc: str,
    revision: str = "",
    extra: str = "",
) -> str:
    """SCL-11: tenant + plant + time + revision. Never a bare signal list."""
    raw = "|".join(
        [
            str(tenant_schema or "").strip(),
            str(vcpps_id or "").strip(),
            str(purpose or "").strip(),
            str(start_utc or "").strip(),
            str(end_utc or "").strip(),
            str(revision or "").strip(),
            str(extra or "").strip(),
        ]
    )
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]
    return f"{tenant_schema}|{vcpps_id}|{purpose}|{digest}"


class AuthorizedReadCache:
    """Short-lived process cache for COUNT / DISTINCT helpers, not raw frames."""

    def __init__(self) -> None:
        self._items: Dict[str, Tuple[float, Any]] = {}

    def get(self, key: str, ttl_seconds: float) -> Any:
        item = self._items.get(key)
        if item is None:
            return None
        stamped, value = item
        if time.monotonic() - stamped > max(0.0, float(ttl_seconds)):
            self._items.pop(key, None)
            return None
        return value

    def put(self, key: str, value: Any) -> None:
        self._items[key] = (time.monotonic(), value)

    def clear(self) -> None:
        self._items.clear()


def raise_if_cancelled(cancel: Optional[Callable[[], bool]]) -> None:
    if cancel is not None and cancel():
        raise QueryCancelled("telemetry read cancelled")


def machine_ids_from_context(context: Optional[Dict[str, Any]]) -> List[str]:
    """Machine ids stored on a modeling context. Empty means the whole plant."""
    ctx = context or {}
    scope = ctx.get("workflowScope") if isinstance(ctx.get("workflowScope"), dict) else {}
    raw_ids = ctx.get("workflowScopeMachineIds") or scope.get("selectedMachineIds") or []
    raw_keys = ctx.get("workflowScopeMachineScopeKeys") or scope.get("selectedMachineScopeKeys") or []
    if isinstance(raw_ids, str):
        raw_ids = [part for part in raw_ids.split(",") if part.strip()]
    if isinstance(raw_keys, str):
        raw_keys = [part for part in raw_keys.split(",") if part.strip()]
    collected: List[str] = []
    if isinstance(raw_ids, list):
        collected.extend(str(item) for item in raw_ids)
    if isinstance(raw_keys, list):
        for item in raw_keys:
            raw = str(item or "").strip()
            if "::" not in raw:
                continue
            collected.append(raw)
    # Cards may send area::bare or area::area::bare; Timescale uses the bare id.
    bare = [
        (str(item).split("::")[-1] if "::" in str(item) else str(item)).strip()
        for item in collected
        if str(item).strip()
    ]
    return dedupe_ids(bare)
