from __future__ import annotations
from typing import Dict, Optional
from taaib_workbench.adapters.configured import CapabilityBinding, ConfiguredSourceAdapter
from taaib_workbench.adapters.transport import AdapterTransport
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.normalization.sources import ERPNormalizer


class ERPAdapter(ConfiguredSourceAdapter):
    """Business Operating Reality adapter for policy-approved ERP API evidence."""
    CAPABILITIES = ["get_order_context", "get_inventory_context", "get_financial_context", "get_quality_context", "get_maintenance_context", "get_customer_context"]
    def __init__(self, *, transport: AdapterTransport, base_url: str = "", bindings: Optional[Dict[str, CapabilityBinding]] = None, static_headers: Optional[Dict[str, str]] = None, health_binding: CapabilityBinding | None = None, health_timeout_seconds: float = 5.0):
        super().__init__(source=SourceCode.ERP, display_name="ERP APIs", capabilities=self.CAPABILITIES, transport=transport, normalizer=ERPNormalizer(), base_url=base_url, bindings=bindings, static_headers=static_headers, health_binding=health_binding, health_timeout_seconds=health_timeout_seconds)
