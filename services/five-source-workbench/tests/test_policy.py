from taaib_workbench.domain.enums import EligibilityState, PolicyResultState, SourceCode
from taaib_workbench.domain.models import ActorContext, ContextSpine, EvidenceEnvelope, SourceDecision, SourcePolicyProfile
from taaib_workbench.services.policy import InMemoryPolicyStore, SourcePolicyService


async def test_role_policy_blocks_selection():
    store = InMemoryPolicyStore([SourcePolicyProfile(source=SourceCode.ERP, allowed_roles=["finance"])])
    service = SourcePolicyService(store)
    decision = SourceDecision(
        source=SourceCode.ERP,
        eligible=EligibilityState.UNKNOWN,
        selected=True,
        reason_code="BUSINESS",
        rationale="business impact",
        capability="get_financial_context",
    )
    output, events = await service.evaluate_selection(decision, ActorContext(roles=["operator"]))
    assert output.eligible == EligibilityState.INELIGIBLE
    assert output.policy_result == PolicyResultState.BLOCKED
    assert events[0].reason_code == "ROLE_NOT_ALLOWED"


async def test_redaction_and_staleness_are_visible():
    store = InMemoryPolicyStore([SourcePolicyProfile(
        source=SourceCode.ERP,
        redact_fields=["customer.ssn"],
        max_age_seconds=10,
    )])
    service = SourcePolicyService(store)
    evidence = EvidenceEnvelope(
        evidence_id="e1", correlation_id="c1", source=SourceCode.ERP,
        capability="get_customer_context", source_ref="erp", context=ContextSpine(tenant_id="t", vcpps_id="v"),
        summary="customer", structured_data={"customer": {"ssn": "123", "name": "A"}}, data_age_seconds=50,
    )
    output, events = await service.apply_to_evidence([evidence])
    assert output[0].structured_data["customer"]["ssn"] == "[REDACTED]"
    assert output[0].rejected_reason == "STALE_EVIDENCE"
    assert {e.reason_code for e in events} == {"FIELDS_REDACTED", "STALE_EVIDENCE"}
