from pathlib import Path

import pytest

from taaib_workbench.regression.failure_runner import FailurePermutationRunner, load_failure_expectations
from taaib_workbench.regression.matrix import load_question_matrix


@pytest.mark.asyncio
async def test_failure_permutation_catalog_behaves_as_documented():
    matrix = load_question_matrix()
    path = Path(__file__).parents[1] / "src" / "taaib_workbench" / "regression" / "data" / "failure_scenarios_v1.json"
    cases = load_failure_expectations(path)
    report = await FailurePermutationRunner(matrix).run(cases)
    assert report.summary.total == 7
    assert report.summary.passed == 7
    assert report.summary.failed == 0
    assert report.summary.errors == 0
