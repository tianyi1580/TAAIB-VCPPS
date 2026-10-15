from __future__ import annotations
from typing import Dict, Optional
from taaib_workbench.adapters.configured import CapabilityBinding, ConfiguredSourceAdapter
from taaib_workbench.adapters.transport import AdapterTransport
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.normalization.sources import DescriptiveAINormalizer


class DescriptiveAIAdapter(ConfiguredSourceAdapter):
    """Descriptive AI + GRASP analytics/optimization evidence adapter."""
    CAPABILITIES = ["describe_behavior", "diagnose_deviation", "rank_constraints", "evaluate_alternatives"]
    def __init__(self, *, transport: AdapterTransport, base_url: str = "", bindings: Optional[Dict[str, CapabilityBinding]] = None, static_headers: Optional[Dict[str, str]] = None, health_binding: CapabilityBinding | None = None, health_timeout_seconds: float = 5.0):
        super().__init__(source=SourceCode.DESCRIPTIVE_AI, display_name="Descriptive AI + GRASP", capabilities=self.CAPABILITIES, transport=transport, normalizer=DescriptiveAINormalizer(), base_url=base_url, bindings=bindings, static_headers=static_headers, health_binding=health_binding, health_timeout_seconds=health_timeout_seconds)
