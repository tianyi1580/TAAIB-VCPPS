from __future__ import annotations
from typing import Dict, Optional
from taaib_workbench.adapters.configured import CapabilityBinding, ConfiguredSourceAdapter
from taaib_workbench.adapters.transport import AdapterTransport
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.normalization.sources import TelemetryNormalizer


class TelemetryAdapter(ConfiguredSourceAdapter):
    """Live/event/time-series evidence adapter."""
    CAPABILITIES = ["get_current_state", "query_time_window", "get_events", "get_kpi_window"]
    def __init__(self, *, transport: AdapterTransport, base_url: str = "", bindings: Optional[Dict[str, CapabilityBinding]] = None, static_headers: Optional[Dict[str, str]] = None, health_binding: CapabilityBinding | None = None, health_timeout_seconds: float = 5.0):
        super().__init__(source=SourceCode.TELEMETRY, display_name="Telemetry", capabilities=self.CAPABILITIES, transport=transport, normalizer=TelemetryNormalizer(), base_url=base_url, bindings=bindings, static_headers=static_headers, health_binding=health_binding, health_timeout_seconds=health_timeout_seconds)
