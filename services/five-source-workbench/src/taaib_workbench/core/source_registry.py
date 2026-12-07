from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional

from taaib_workbench.domain.enums import SourceCode


@dataclass(frozen=True)
class SourceDescriptor:
    source: SourceCode
    display_name: str
    evidence_domain: str
    source_class: str
    capabilities: List[str] = field(default_factory=list)
    context_spine_required: bool = True


DEFAULT_SOURCES: List[SourceDescriptor] = [
    SourceDescriptor(
        SourceCode.AAS,
        "AAS",
        "Semantic asset identity",
        "plant_context",
        ["resolve_asset", "resolve_module", "resolve_submodule", "describe_context"],
    ),
    SourceDescriptor(
        SourceCode.TELEMETRY,
        "Telemetry",
        "Live/event evidence",
        "plant_timeseries",
        ["get_current_state", "query_time_window", "get_events", "get_kpi_window"],
    ),
    SourceDescriptor(
        SourceCode.DESCRIPTIVE_AI,
        "Descriptive AI + GRASP",
        "Analytics + optimization",
        "plant_analytics",
        ["describe_behavior", "diagnose_deviation", "rank_constraints", "evaluate_alternatives"],
    ),
    SourceDescriptor(
        SourceCode.RAG_DOCUMENTS,
        "RAG Documents",
        "Manuals/procedures",
        "governed_documents",
        ["search", "get_card", "get_by_asset", "get_template", "get_bp_ambp"],
    ),
    SourceDescriptor(
        SourceCode.ERP,
        "ERP APIs",
        "Business reality",
        "business_system",
        ["get_order_context", "get_inventory_context", "get_financial_context", "get_quality_context", "get_maintenance_context", "get_customer_context"],
    ),
]


class SourceRegistry:
    def __init__(self, descriptors: Iterable[SourceDescriptor] = DEFAULT_SOURCES):
        self._sources: Dict[SourceCode, SourceDescriptor] = {d.source: d for d in descriptors}

    def get(self, source: SourceCode) -> SourceDescriptor:
        return self._sources[source]

    def list(self) -> List[SourceDescriptor]:
        return list(self._sources.values())

    def capability_owner(self, capability: str) -> Optional[SourceCode]:
        for descriptor in self._sources.values():
            if capability in descriptor.capabilities:
                return descriptor.source
        return None
