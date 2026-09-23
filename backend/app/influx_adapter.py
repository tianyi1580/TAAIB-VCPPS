"""Backward-compatible exports; live telemetry now prefers Timescale. """

from .telemetry_adapter import get_telemetry_window, query_sensor_telemetry, telemetry_backend

__all__ = ["get_telemetry_window", "query_sensor_telemetry", "telemetry_backend"]
