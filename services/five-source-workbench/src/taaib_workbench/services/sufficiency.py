from __future__ import annotations

from typing import Sequence

from taaib_workbench.domain.enums import EvidenceSufficiency, SourceLifecycleState
from taaib_workbench.domain.models import EvidenceEnvelope, GapRecord, SourcePlan


class EvidenceSufficiencyService:
    """Transparent mechanical sufficiency indicator for the workbench UI.

    Existing Enforcement may impose stricter semantic/safety rules. This service only
    reports whether required selected sources returned usable evidence.
    """

    def evaluate(
        self,
        plan: SourcePlan,
        evidence: Sequence[EvidenceEnvelope],
        gaps: Sequence[GapRecord],
    ) -> EvidenceSufficiency:
        if any(g.required and g.severity in {"error", "critical"} for g in gaps):
            return EvidenceSufficiency.INSUFFICIENT

        required_sources = {d.source for d in plan.decisions if d.selected and d.required}
        returned_sources = {
            e.source for e in evidence
            if e.returned and not e.rejected_reason
        }
        if required_sources and not required_sources.issubset(returned_sources):
            return EvidenceSufficiency.PARTIAL if returned_sources else EvidenceSufficiency.INSUFFICIENT

        selected_sources = {d.source for d in plan.decisions if d.selected}
        if selected_sources and not selected_sources.intersection(returned_sources):
            return EvidenceSufficiency.INSUFFICIENT
        if any(g.required for g in gaps):
            return EvidenceSufficiency.PARTIAL
        return EvidenceSufficiency.SUFFICIENT
