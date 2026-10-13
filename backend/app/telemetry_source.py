"""User-visible telemetry provider labels.

The label follows the backend that will actually be queried.
Timescale wins when it is configured. Influx is named only when it is the backend.
"""

from __future__ import annotations

from typing import Tuple


def source_fields_for_backend(backend: str) -> Tuple[str, str]:
    token = str(backend or "").strip().lower()
    if token == "timescale":
        return "live_timescale", "Timescale"
    if token == "influx":
        return "live_influx", "Influx"
    return "fallback", "unavailable"
