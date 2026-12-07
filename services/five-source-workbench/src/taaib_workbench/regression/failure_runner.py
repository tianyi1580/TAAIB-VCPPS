from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Iterable, Optional

from pydantic import BaseModel, Field

from taaib_workbench.domain.enums import EvidenceSufficiency, SourceCode, SourceLifecycleState
from taaib_workbench.domain.models import QueryRequest
from taaib_workbench.services.execution import WorkbenchExecutionService

from .matrix import QuestionMatrix
from .models import AssertionDetail, CaseResult, RegressionReport, RegressionSummary
from .runner import default_actor, default_context
from .scenarios import standard_scenarios
from .simulation import build_simulated_services


class FailureExpectation(BaseModel):
    scenario: str
    case_id: str
    expected_sufficiency: EvidenceSufficiency
    expected_gap_codes: list[str] = Field(default_factory=list)
    expected_policy_reason_codes: list[str] = Field(default_factory=list)
    expected_source_states: dict[SourceCode, SourceLifecycleState] = Field(default_factory=dict)
    note: str = ""


def load_failure_expectations(path: str | Path) -> list[FailureExpectation]:
    payload = json.loads(Path(path).read_text(encoding="utf-8"))
    return [FailureExpectation.model_validate(row) for row in payload["cases"]]


def _execution_service(services) -> WorkbenchExecutionService:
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


class FailurePermutationRunner:
    def __init__(self, matrix: QuestionMatrix) -> None:
        self.matrix = matrix
        self.scenarios = standard_scenarios()

    async def run_one(self, expectation: FailureExpectation) -> CaseResult:
        started = time.perf_counter()
        case = self.matrix.by_id(expectation.case_id)
        scenario = self.scenarios[expectation.scenario]
        services = build_simulated_services(self.matrix, scenario)
        execution = _execution_service(services)
        request = QueryRequest(
            question=case.question,
            context=default_context(),
            actor=default_actor(),
            requested_mode="developer",
            request_id=f"failure-{expectation.scenario}-{case.id}",
        )
        try:
            response = await execution.execute(request)
            gap_codes = {g.code for g in response.gaps}
            policy_codes = {p.reason_code for p in response.policy_decisions}
            states = {d.source: d.state for d in response.plan.decisions}
            assertions = [
                AssertionDetail(
                    name="expected-sufficiency",
                    passed=response.sufficiency == expectation.expected_sufficiency,
                    message=f"Expected {expectation.expected_sufficiency.value}; actual {response.sufficiency.value}.",
                ),
                AssertionDetail(
                    name="expected-gap-codes",
                    passed=set(expectation.expected_gap_codes).issubset(gap_codes),
                    message=f"Expected gap codes {expectation.expected_gap_codes}; actual {sorted(gap_codes)}.",
                ),
                AssertionDetail(
                    name="expected-policy-codes",
                    passed=set(expectation.expected_policy_reason_codes).issubset(policy_codes),
                    message=f"Expected policy codes {expectation.expected_policy_reason_codes}; actual {sorted(policy_codes)}.",
                ),
            ]
            for source, expected_state in expectation.expected_source_states.items():
                assertions.append(AssertionDetail(
                    name=f"state-{source.value}",
                    passed=states.get(source) == expected_state,
                    message=f"Expected {source.value} state {expected_state.value}; actual {states.get(source)}.",
                ))
            passed = all(a.passed for a in assertions)
            return CaseResult(
                case_id=f"{expectation.scenario}:{case.id}",
                category=case.category,
                persona=case.persona,
                question=case.question,
                expected_sources=case.expected_sources,
                actual_sources=[d.source for d in response.plan.decisions if d.selected],
                status="PASS" if passed else "FAIL",
                correlation_id=response.correlation_id,
                sufficiency=response.sufficiency,
                assertions=assertions,
                elapsed_ms=int((time.perf_counter() - started) * 1000),
            )
        except Exception as exc:
            return CaseResult(
                case_id=f"{expectation.scenario}:{case.id}",
                category=case.category,
                persona=case.persona,
                question=case.question,
                expected_sources=case.expected_sources,
                status="ERROR",
                error=f"{type(exc).__name__}: {exc}",
                elapsed_ms=int((time.perf_counter() - started) * 1000),
            )

    async def run(self, expectations: Iterable[FailureExpectation]) -> RegressionReport:
        results = [await self.run_one(e) for e in expectations]
        summary = RegressionSummary(
            total=len(results),
            passed=sum(r.status == "PASS" for r in results),
            passed_with_waiver=0,
            failed=sum(r.status == "FAIL" for r in results),
            errors=sum(r.status == "ERROR" for r in results),
        )
        return RegressionReport(
            mode="fixture-failure-permutations",
            matrix_deck_version=self.matrix.metadata.deck_version,
            scenario="multi-scenario",
            selection_policy="exact",
            summary=summary,
            results=results,
        )
