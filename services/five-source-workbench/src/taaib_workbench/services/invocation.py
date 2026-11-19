from __future__ import annotations

import asyncio
from typing import Dict, List, Sequence, Tuple

from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.core.ids import new_trace_id
from taaib_workbench.domain.enums import EligibilityState, PolicyResultState, SourceCode, SourceLifecycleState
from taaib_workbench.domain.models import (
    ActorContext,
    ContextSpine,
    EvidenceEnvelope,
    GapRecord,
    PolicyDecision,
    SourceDecision,
    SourcePlan,
    SourceTrace,
    utc_now,
)
from taaib_workbench.services.policy import SourcePolicyService


class SourceInvocationManager:
    """Executes the Director's source plan and records the source lifecycle.

    It never invents new source selections. Decisions arrive from the existing Director.
    Mechanical access policy may block a selected source before invocation.
    """

    def __init__(
        self,
        adapters: Dict[SourceCode, SourceAdapter],
        source_policy: SourcePolicyService,
        *,
        max_parallel_calls: int = 5,
    ) -> None:
        self.adapters = adapters
        self.source_policy = source_policy
        self.semaphore = asyncio.Semaphore(max(1, max_parallel_calls))

    async def _invoke_one(
        self,
        decision: SourceDecision,
        *,
        context: ContextSpine,
        actor: ActorContext,
        correlation_id: str,
    ) -> tuple[SourceDecision, List[EvidenceEnvelope], SourceTrace, List[PolicyDecision], List[GapRecord]]:
        policy_decision, policy_events = await self.source_policy.evaluate_selection(decision, actor)
        gaps: List[GapRecord] = []

        if not policy_decision.selected:
            trace = SourceTrace(
                trace_id=new_trace_id(), correlation_id=correlation_id, source=decision.source,
                capability=decision.capability, action="skip", status="skipped",
                safe_message=decision.rationale, finished_at=utc_now(),
            )
            policy_decision.state = SourceLifecycleState.SKIPPED
            return policy_decision, [], trace, policy_events, gaps

        if policy_decision.eligible == EligibilityState.INELIGIBLE or policy_decision.policy_result == PolicyResultState.BLOCKED:
            trace = SourceTrace(
                trace_id=new_trace_id(), correlation_id=correlation_id, source=decision.source,
                capability=decision.capability, action="invoke", status="blocked",
                error_code="SOURCE_POLICY_BLOCK", safe_message="Source invocation blocked by access policy",
                finished_at=utc_now(),
            )
            policy_decision.state = SourceLifecycleState.BLOCKED
            gaps.append(GapRecord(
                code="SOURCE_BLOCKED",
                message=f"Selected source {decision.source.name} was blocked by policy.",
                source=decision.source,
                required=decision.required,
                severity="error" if decision.required else "warning",
            ))
            return policy_decision, [], trace, policy_events, gaps

        adapter = self.adapters.get(decision.source)
        if adapter is None:
            trace = SourceTrace(
                trace_id=new_trace_id(), correlation_id=correlation_id, source=decision.source,
                capability=decision.capability, action="invoke", status="unavailable",
                error_code="ADAPTER_NOT_BOUND", safe_message="Selected source adapter is not bound",
                finished_at=utc_now(),
            )
            policy_decision.state = SourceLifecycleState.UNAVAILABLE
            gaps.append(GapRecord(
                code="SOURCE_UNAVAILABLE",
                message=f"Selected source {decision.source.name} is not bound to the deployed environment.",
                source=decision.source,
                required=decision.required,
                severity="error" if decision.required else "warning",
            ))
            return policy_decision, [], trace, policy_events, gaps

        capability = decision.capability
        if not capability:
            trace = SourceTrace(
                trace_id=new_trace_id(), correlation_id=correlation_id, source=decision.source,
                action="invoke", status="blocked", error_code="CAPABILITY_NOT_SPECIFIED",
                safe_message="Director selected a source without an executable capability", finished_at=utc_now(),
            )
            policy_decision.state = SourceLifecycleState.BLOCKED
            gaps.append(GapRecord(
                code="CAPABILITY_NOT_SPECIFIED",
                message=f"Director selected {decision.source.name} but did not supply a capability.",
                source=decision.source, required=decision.required,
                severity="error" if decision.required else "warning",
            ))
            return policy_decision, [], trace, policy_events, gaps

        async with self.semaphore:
            evidence, trace = await adapter.invoke(
                capability=capability,
                context=context,
                actor=actor,
                parameters=decision.parameters,
                correlation_id=correlation_id,
            )

        if trace.status in {"success", "partial"}:
            policy_decision.state = SourceLifecycleState.PARTIAL if trace.status == "partial" else SourceLifecycleState.RETURNED
            if trace.status == "partial":
                gaps.append(GapRecord(
                    code=("R_CORPUS_INCOMPLETE" if decision.source == SourceCode.RAG_DOCUMENTS
                          and trace.error_code == "R_CORPUS_INCOMPLETE" else "SOURCE_PARTIAL_EVIDENCE"),
                    source=decision.source,
                    required=(False if decision.source == SourceCode.RAG_DOCUMENTS
                              and trace.error_code == "R_CORPUS_INCOMPLETE" else decision.required),
                    message=trace.safe_message or "Selected source returned partial evidence.", severity="warning",
                ))
            for item in evidence:
                item.selected = True
                item.invoked = True
                item.returned = True
        elif trace.status == "no_data":
            policy_decision.state = SourceLifecycleState.NO_DATA
            gap_code = (
                trace.error_code
                if decision.source == SourceCode.RAG_DOCUMENTS and trace.error_code in {"R_NO_SCOPED_EVIDENCE", "R_NO_MATCH"}
                else "SOURCE_NO_DATA"
            )
            if gap_code == "R_NO_MATCH" and trace.safe_message:
                gap_message = f"Selected source {decision.source.name} returned no matching passage: {trace.safe_message}"
            elif gap_code == "R_NO_SCOPED_EVIDENCE" and trace.safe_message:
                gap_message = f"Selected source {decision.source.name} returned no scoped evidence: {trace.safe_message}"
            else:
                gap_message = f"Selected source {decision.source.name} returned no scoped evidence."
            gaps.append(GapRecord(
                code=gap_code,
                message=gap_message,
                source=decision.source, required=decision.required,
                severity="error" if decision.required else "warning",
            ))
        elif decision.source == SourceCode.ERP and trace.status == "blocked":
            policy_decision.state = SourceLifecycleState.BLOCKED
            policy_decision.policy_result = PolicyResultState.BLOCKED
            policy_decision.eligible = EligibilityState.INELIGIBLE
            gaps.append(GapRecord(code="SOURCE_BLOCKED", source=decision.source, required=decision.required,
                message="ERP invocation was blocked by its binding or effective policy.",
                severity="error" if decision.required else "warning"))
        else:
            policy_decision.state = SourceLifecycleState.UNAVAILABLE
            gaps.append(GapRecord(
                code="SOURCE_CALL_FAILED",
                message=f"Selected source {decision.source.name} failed safely: {trace.safe_message or trace.status}.",
                source=decision.source, required=decision.required,
                severity="error" if decision.required else "warning",
            ))
        return policy_decision, evidence, trace, policy_events, gaps

    async def execute(
        self,
        plan: SourcePlan,
        *,
        context: ContextSpine,
        actor: ActorContext,
        correlation_id: str,
    ) -> tuple[SourcePlan, List[EvidenceEnvelope], List[SourceTrace], List[PolicyDecision], List[GapRecord]]:
        tasks = [
            self._invoke_one(d, context=context, actor=actor, correlation_id=correlation_id)
            for d in plan.decisions
        ]
        results = await asyncio.gather(*tasks) if tasks else []
        decisions: List[SourceDecision] = []
        evidence: List[EvidenceEnvelope] = []
        traces: List[SourceTrace] = []
        policy: List[PolicyDecision] = []
        gaps: List[GapRecord] = []
        for decision, ev, trace, pe, gp in results:
            decisions.append(decision)
            evidence.extend(ev)
            traces.append(trace)
            policy.extend(pe)
            gaps.extend(gp)
        out_plan = plan.model_copy(deep=True)
        out_plan.decisions = decisions
        return out_plan, evidence, traces, policy, gaps
