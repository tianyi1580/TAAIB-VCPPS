from __future__ import annotations

from typing import Dict, Sequence

from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.domain.enums import EligibilityState, FreshnessClass, PolicyResultState, SourceCode
from taaib_workbench.domain.models import QueryRequest, SourceAvailability, SourceDecision, SourcePlan

from .matrix import QuestionMatrix


DEFAULT_CAPABILITIES: Dict[SourceCode, str] = {
    SourceCode.AAS: "describe_context",
    SourceCode.TELEMETRY: "get_current_state",
    SourceCode.DESCRIPTIVE_AI: "diagnose_deviation",
    SourceCode.RAG_DOCUMENTS: "search",
    SourceCode.ERP: "get_order_context",
}

DEFAULT_FRESHNESS: Dict[SourceCode, FreshnessClass] = {
    SourceCode.AAS: FreshnessClass.CACHED,
    SourceCode.TELEMETRY: FreshnessClass.LIVE,
    SourceCode.DESCRIPTIVE_AI: FreshnessClass.NEAR_REAL_TIME,
    SourceCode.RAG_DOCUMENTS: FreshnessClass.INDEXED,
    SourceCode.ERP: FreshnessClass.NEAR_REAL_TIME,
}


class MatrixFixtureDirector:
    """Deterministic test fixture only; never mount as the deployed Director.

    It converts the Version 2 matrix's *starting expectations* into SourcePlan objects
    so the rest of the workbench can be tested independently from the current Director.
    A separate remote runner is provided to test the actual deployed Director.
    """

    def __init__(
        self,
        matrix: QuestionMatrix,
        registry: SourceRegistry,
        *,
        selected_sources_required: bool = True,
    ) -> None:
        self.matrix = matrix
        self.registry = registry
        self.selected_sources_required = selected_sources_required

    async def plan(self, request: QueryRequest, availability: Sequence[SourceAvailability]) -> SourcePlan:
        case = self.matrix.by_question(request.question)
        expected = case.expected_set
        availability_map = {a.source: a for a in availability}
        decisions = []
        for descriptor in self.registry.list():
            selected = descriptor.source in expected
            availability_item = availability_map.get(descriptor.source)
            eligibility = availability_item.eligible if availability_item else EligibilityState.UNKNOWN
            decisions.append(SourceDecision(
                source=descriptor.source,
                eligible=eligibility,
                selected=selected,
                reason_code=f"MATRIX_{case.id}_{'EXPECTED' if selected else 'NOT_REQUIRED'}",
                rationale=(
                    case.selection_rationale if selected
                    else f"Version 2 matrix starting expectation for {case.id} does not require this source."
                ),
                policy_result=PolicyResultState.NOT_EVALUATED,
                freshness_requirement=DEFAULT_FRESHNESS[descriptor.source],
                capability=DEFAULT_CAPABILITIES[descriptor.source] if selected else None,
                parameters={"question": case.question, "matrix_case_id": case.id} if selected else {},
                required=selected and self.selected_sources_required,
            ))
        return SourcePlan(
            intent_class=f"matrix:{case.category.lower().replace(' ', '_')}",
            confidence=1.0,
            required_evidence=[s.value for s in case.expected_sources],
            decisions=decisions,
            plan_version="v2-matrix-fixture",
        )
