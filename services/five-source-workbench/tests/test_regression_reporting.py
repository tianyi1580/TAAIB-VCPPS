from pathlib import Path

import pytest

from taaib_workbench.regression.matrix import load_question_matrix
from taaib_workbench.regression.models import SimulationScenario
from taaib_workbench.regression.reporting import write_csv, write_json, write_junit, write_markdown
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
async def test_report_writers_create_ci_friendly_artifacts(tmp_path: Path):
    matrix = load_question_matrix()
    services = build_simulated_services(matrix, SimulationScenario(name="healthy", description="healthy"))
    execution = build_execution(services)
    report = await MatrixRegressionRunner(matrix, plan_callable=execution.plan).run(case_ids=["Q001", "Q006"])
    outputs = [
        write_json(report, tmp_path / "r.json"),
        write_csv(report, tmp_path / "r.csv"),
        write_markdown(report, tmp_path / "r.md"),
        write_junit(report, tmp_path / "r.xml"),
    ]
    assert all(p.exists() and p.stat().st_size > 0 for p in outputs)
    assert "testsuite" in (tmp_path / "r.xml").read_text()
