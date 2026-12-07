from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.core.settings import AppSettings
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.development.stubs import DevelopmentAnswerComposer, DevelopmentBooster, DevelopmentBuckets, DevelopmentEnforcement
from taaib_workbench.domain.enums import EligibilityState, SourceCode
from taaib_workbench.domain.models import ActorContext, ContextSpine, EvidenceEnvelope, QueryRequest, SourceAvailability, SourceDecision, SourcePlan, SourceTrace
from taaib_workbench.services.execution import WorkbenchExecutionService
from taaib_workbench.services.health import SourceHealthService
from taaib_workbench.services.invocation import SourceInvocationManager
from taaib_workbench.services.policy import InMemoryPolicyStore, SourcePolicyService
from taaib_workbench.services.sufficiency import EvidenceSufficiencyService
from taaib_workbench.storage.memory import InMemoryAuditStore


class Director:
    async def plan(self, request, availability):
        return SourcePlan(intent_class="current_state", decisions=[
            SourceDecision(source=SourceCode.AAS, eligible=EligibilityState.ELIGIBLE, selected=True, required=True, reason_code="CTX", rationale="context", capability="describe_context")
        ])


class Adapter(SourceAdapter):
    source = SourceCode.AAS
    async def health(self, context, actor):
        return SourceAvailability(source=self.source, available=True, configured=True)
    async def invoke(self, *, capability, context, actor, parameters, correlation_id):
        return [EvidenceEnvelope(
            evidence_id="e1", correlation_id=correlation_id, source=self.source,
            capability=capability, source_ref="aas", context=context, summary="Asset context",
        )], SourceTrace(trace_id="t1", correlation_id=correlation_id, source=self.source, capability=capability, action="invoke", status="success", record_count=1)


async def test_execution_persists_replay_and_marks_contribution():
    registry = SourceRegistry()
    adapters = {SourceCode.AAS: Adapter()}
    policies = InMemoryPolicyStore()
    policy_service = SourcePolicyService(policies)
    audit = InMemoryAuditStore()
    service = WorkbenchExecutionService(
        settings=AppSettings(),
        health=SourceHealthService(registry, adapters, policies),
        invocation=SourceInvocationManager(adapters, policy_service),
        source_policy=policy_service,
        sufficiency=EvidenceSufficiencyService(),
        audit_store=audit,
        director=Director(),
        buckets=DevelopmentBuckets(),
        booster=DevelopmentBooster(),
        enforcement=DevelopmentEnforcement(),
        answer_composer=DevelopmentAnswerComposer(),
    )
    response = await service.execute(QueryRequest(
        question="what is this asset",
        context=ContextSpine(tenant_id="t", vcpps_id="v"),
        actor=ActorContext(),
    ))
    assert response.answer is not None
    assert response.evidence[0].contributed is True
    replay = await audit.get(response.correlation_id)
    assert replay is not None
    assert replay.answer is not None
