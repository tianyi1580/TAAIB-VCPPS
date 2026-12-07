from __future__ import annotations

from typing import Any, Dict, List, Sequence

from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.domain.enums import EligibilityState, FreshnessClass, PolicyResultState, SourceCode
from taaib_workbench.domain.models import (
    EvidenceEnvelope,
    GapRecord,
    PolicyDecision,
    QueryRequest,
    SourceAvailability,
    SourceDecision,
    SourcePlan,
)


class DevelopmentDirector:
    """LOCAL DEMO ONLY. Not a replacement for the deployed Director.

    It implements a deterministic keyword profile purely so the seed UI/API can be run
    before the actual existing Director binding is completed.
    """

    def __init__(self, registry: SourceRegistry) -> None:
        self.registry = registry

    async def plan(self, request: QueryRequest, availability: Sequence[SourceAvailability]) -> SourcePlan:
        q = request.question.lower()
        selected = {SourceCode.AAS}
        if any(x in q for x in ("current", "right now", "sensor", "alarm", "throughput", "temperature", "vibration")):
            selected.add(SourceCode.TELEMETRY)
        if any(x in q for x in ("why", "root cause", "optimiz", "alternative", "bottleneck", "scenario", "deviation")):
            selected.add(SourceCode.DESCRIPTIVE_AI)
        if any(x in q for x in ("manual", "procedure", "sop", "document", "spec", "lockout", "policy")):
            selected.add(SourceCode.RAG_DOCUMENTS)
        if any(x in q for x in ("customer", "order", "cost", "margin", "inventory", "schedule", "work order", "finance", "business")):
            selected.add(SourceCode.ERP)

        capability_map = {
            SourceCode.AAS: "describe_context",
            SourceCode.TELEMETRY: "get_current_state",
            SourceCode.DESCRIPTIVE_AI: "diagnose_deviation",
            SourceCode.RAG_DOCUMENTS: "search",
            SourceCode.ERP: "get_order_context",
        }
        availability_map = {a.source: a for a in availability}
        decisions: List[SourceDecision] = []
        for desc in self.registry.list():
            use = desc.source in selected
            decisions.append(SourceDecision(
                source=desc.source,
                eligible=availability_map.get(desc.source, SourceAvailability(source=desc.source, available=False)).eligible,
                selected=use,
                reason_code="DEV_PROFILE_SELECTED" if use else "DEV_PROFILE_NOT_REQUIRED",
                rationale="Development-only deterministic profile; bind existing Director for deployed behavior.",
                policy_result=PolicyResultState.NOT_EVALUATED,
                freshness_requirement=FreshnessClass.UNKNOWN,
                capability=capability_map[desc.source] if use else None,
                parameters={"question": request.question} if use else {},
                required=use and desc.source == SourceCode.AAS,
            ))
        return SourcePlan(intent_class="development_profile", confidence=1.0, decisions=decisions, plan_version="dev-only")


class DevelopmentBuckets:
    async def retain_evidence_handles(self, correlation_id: str, evidence: Sequence[EvidenceEnvelope]) -> None:
        return None


class DevelopmentBooster:
    async def build_evidence_packet(self, request: QueryRequest, evidence: Sequence[EvidenceEnvelope]) -> Dict[str, Any]:
        return {
            "question": request.question,
            "evidence": [
                {"evidence_id": e.evidence_id, "source": e.source.value, "summary": e.summary, "citations": [c.model_dump() for c in e.citations]}
                for e in evidence if not e.rejected_reason
            ],
        }


class DevelopmentEnforcement:
    async def evaluate(self, request: QueryRequest, plan: SourcePlan, evidence: Sequence[EvidenceEnvelope]):
        accepted = [e.model_copy(deep=True) for e in evidence if not e.rejected_reason]
        return [PolicyDecision(
            policy_id="dev-enforcement",
            result=PolicyResultState.ALLOWED,
            reason_code="DEV_ONLY",
            message="Development enforcement stub. Bind deployed Enforcement before production use.",
        )], [], accepted


class DevelopmentAnswerComposer:
    async def compose(self, request: QueryRequest, grounded_packet: Dict[str, Any], evidence: Sequence[EvidenceEnvelope], gaps: Sequence[GapRecord]) -> str:
        summaries = [e.summary for e in evidence if not e.rejected_reason][:5]
        return "Development-only grounded answer shell. Evidence received: " + ("; ".join(summaries) if summaries else "none")


class DevelopmentAdminAuthorizer:
    async def assert_workbench_admin(self, actor) -> None:
        if "workbench-admin" not in actor.roles:
            raise PermissionError("workbench-admin role required in local development stub")
