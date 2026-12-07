from taaib_workbench.domain.enums import EligibilityState, SourceCode
from taaib_workbench.domain.models import ContextSpine, QueryPlanResponse, SourceDecision, SourcePlan
from taaib_workbench.regression.assertions import selection_assertions
from taaib_workbench.regression.matrix import load_question_matrix
from taaib_workbench.regression.models import SelectionWaiver


def test_documented_waiver_accepts_intentional_director_difference():
    matrix = load_question_matrix()
    case = matrix.by_id("Q001")
    response = QueryPlanResponse(
        correlation_id="corr-test",
        request_id="req-test",
        context=ContextSpine(tenant_id="t", vcpps_id="v"),
        availability=[],
        plan=SourcePlan(
            intent_class="test",
            decisions=[
                SourceDecision(source=s, eligible=EligibilityState.ELIGIBLE, selected=(s == SourceCode.AAS), reason_code="TEST", rationale="test")
                for s in SourceCode
            ],
        ),
    )
    waiver = SelectionWaiver(case_id="Q001", allowed_sources=[SourceCode.AAS], rationale="Test-only documented exception")
    assertions, applied = selection_assertions(case, response, waiver=waiver)
    assert applied is True
    assert all(a.passed for a in assertions)
