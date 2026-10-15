from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.domain.enums import EligibilityState, SourceCode, SourceLifecycleState
from taaib_workbench.domain.models import ActorContext, ContextSpine, EvidenceEnvelope, SourceAvailability, SourceDecision, SourcePlan, SourceTrace
from taaib_workbench.services.invocation import SourceInvocationManager
from taaib_workbench.services.policy import InMemoryPolicyStore, SourcePolicyService


class StubAdapter(SourceAdapter):
    source = SourceCode.AAS

    async def health(self, context, actor):
        return SourceAvailability(source=self.source, available=True)

    async def invoke(self, *, capability, context, actor, parameters, correlation_id):
        return [EvidenceEnvelope(
            evidence_id="e1", correlation_id=correlation_id, source=self.source,
            capability=capability, source_ref="stub", context=context, summary="ok",
        )], SourceTrace(
            trace_id="tr1", correlation_id=correlation_id, source=self.source,
            capability=capability, action="invoke", status="success", record_count=1,
        )


async def test_invocation_executes_only_selected_source():
    manager = SourceInvocationManager(
        {SourceCode.AAS: StubAdapter()},
        SourcePolicyService(InMemoryPolicyStore()),
    )
    plan = SourcePlan(intent_class="test", decisions=[
        SourceDecision(source=SourceCode.AAS, eligible=EligibilityState.ELIGIBLE, selected=True, reason_code="R", rationale="x", capability="describe_context"),
        SourceDecision(source=SourceCode.ERP, eligible=EligibilityState.ELIGIBLE, selected=False, reason_code="N", rationale="skip"),
    ])
    out_plan, evidence, traces, policy, gaps = await manager.execute(
        plan,
        context=ContextSpine(tenant_id="t", vcpps_id="v"),
        actor=ActorContext(),
        correlation_id="c1",
    )
    assert len(evidence) == 1
    states = {d.source: d.state for d in out_plan.decisions}
    assert states[SourceCode.AAS] == SourceLifecycleState.RETURNED
    assert states[SourceCode.ERP] == SourceLifecycleState.SKIPPED
    assert len(traces) == 2
    assert gaps == []
