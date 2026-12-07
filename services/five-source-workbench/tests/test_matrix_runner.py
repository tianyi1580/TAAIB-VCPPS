import pytest

from taaib_workbench.regression.matrix import load_question_matrix
from taaib_workbench.regression.models import SimulationScenario
from taaib_workbench.regression.runner import MatrixRegressionRunner
from taaib_workbench.regression.simulation import build_simulated_services
from taaib_workbench.services.execution import WorkbenchExecutionService


def build_execution(services):
    return WorkbenchExecutionService(
        settings=services.settings,
        health=services.health_service(),
        invocation=services.invocation_manager(),
        source_policy=services.policy_service(),
        sufficiency=services.sufficiency_service(),
        audit_store=services.audit_store,
        director=services.director,
        buckets=services.buckets,
        booster=services.booster,
        enforcement=services.enforcement,
        answer_composer=services.answer_composer,
    )


@pytest.mark.asyncio
async def test_all_100_matrix_plan_expectations_pass_fixture_director():
    matrix = load_question_matrix()
    services = build_simulated_services(matrix, SimulationScenario(name="healthy", description="healthy"))
    execution = build_execution(services)
    report = await MatrixRegressionRunner(matrix, plan_callable=execution.plan, execute_callable=execution.execute).run()
    assert report.summary.total == 100
    assert report.summary.passed == 100
    assert report.summary.failed == 0
    assert report.summary.errors == 0


@pytest.mark.asyncio
async def test_representative_execute_paths_emit_trace_evidence_and_answer():
    matrix = load_question_matrix()
    services = build_simulated_services(matrix, SimulationScenario(name="healthy", description="healthy"))
    execution = build_execution(services)
    runner = MatrixRegressionRunner(matrix, plan_callable=execution.plan, execute_callable=execution.execute)
    report = await runner.run(execute=True, case_ids=["Q001", "Q006", "Q093", "Q010", "Q099"])
    assert report.summary.total == 5
    assert report.summary.passed == 5
    assert all(row.correlation_id for row in report.results)
