from __future__ import annotations

import time
from typing import Awaitable, Callable, Dict, Iterable, Optional

from taaib_workbench.domain.models import ActorContext, ContextSpine, QueryExecutionResponse, QueryPlanResponse, QueryRequest, TimeWindow

from .assertions import execution_assertions, selected_sources, selection_assertions
from .matrix import QuestionMatrix
from .models import CaseResult, MatrixQuestion, RegressionReport, RegressionSummary, SelectionWaiver

PlanCallable = Callable[[QueryRequest], Awaitable[QueryPlanResponse]]
ExecuteCallable = Callable[[QueryRequest], Awaitable[QueryExecutionResponse]]


def default_context() -> ContextSpine:
    return ContextSpine(
        tenant_id="fixture-tenant",
        site_id="fixture-site",
        plant_id="fixture-plant",
        vcpps_id="fixture-vcpps",
        aas_shell_id="fixture-aas-shell",
        aas_path="/AAS/Fixture/Line1",
        module_id="fixture-module",
        submodule_id="fixture-submodule",
        time_window=TimeWindow(preset="last_24_hours"),
    )


def default_actor() -> ActorContext:
    return ActorContext(user_id="matrix-runner", display_name="Matrix Runner", roles=["workbench-admin", "developer"])


class MatrixRegressionRunner:
    def __init__(
        self,
        matrix: QuestionMatrix,
        *,
        plan_callable: PlanCallable,
        execute_callable: Optional[ExecuteCallable] = None,
        waivers: Optional[Dict[str, SelectionWaiver]] = None,
        mode: str = "fixture",
        selection_policy: str = "exact",
        scenario: str | None = None,
        context: ContextSpine | None = None,
        actor: ActorContext | None = None,
    ) -> None:
        self.matrix = matrix
        self.plan_callable = plan_callable
        self.execute_callable = execute_callable
        self.waivers = waivers or {}
        self.mode = mode
        self.selection_policy = selection_policy
        self.scenario = scenario
        self.context = context or default_context()
        self.actor = actor or default_actor()

    def _request(self, case: MatrixQuestion) -> QueryRequest:
        return QueryRequest(
            question=case.question,
            context=self.context.model_copy(deep=True),
            actor=self.actor.model_copy(deep=True),
            requested_mode="developer",
            request_id=f"matrix-{case.id.lower()}",
        )

    async def _run_case(self, case: MatrixQuestion, *, execute: bool) -> CaseResult:
        started = time.perf_counter()
        try:
            request = self._request(case)
            if execute:
                if self.execute_callable is None:
                    raise RuntimeError("execute_callable was not configured")
                response = await self.execute_callable(request)
            else:
                response = await self.plan_callable(request)

            waiver = self.waivers.get(case.id)
            selection, waiver_applied = selection_assertions(case, response, waiver=waiver)
            assertions = list(selection)
            if execute:
                assertions.extend(execution_assertions(case, response))
            passed = all(a.passed for a in assertions)
            status = "PASS_WITH_WAIVER" if passed and waiver_applied else ("PASS" if passed else "FAIL")
            return CaseResult(
                case_id=case.id,
                category=case.category,
                persona=case.persona,
                question=case.question,
                expected_sources=case.expected_sources,
                actual_sources=selected_sources(response),
                status=status,
                waiver_applied=waiver_applied,
                waiver_rationale=waiver.rationale if waiver_applied and waiver else None,
                correlation_id=response.correlation_id,
                sufficiency=response.sufficiency if isinstance(response, QueryExecutionResponse) else None,
                assertions=assertions,
                elapsed_ms=int((time.perf_counter() - started) * 1000),
            )
        except Exception as exc:  # regression harness must report, not abort the suite
            return CaseResult(
                case_id=case.id,
                category=case.category,
                persona=case.persona,
                question=case.question,
                expected_sources=case.expected_sources,
                status="ERROR",
                assertions=[],
                elapsed_ms=int((time.perf_counter() - started) * 1000),
                error=f"{type(exc).__name__}: {exc}",
            )

    async def run(self, *, execute: bool = False, case_ids: Iterable[str] | None = None) -> RegressionReport:
        cases = self.matrix.questions
        if case_ids is not None:
            wanted = set(case_ids)
            cases = [case for case in cases if case.id in wanted]
        results = [await self._run_case(case, execute=execute) for case in cases]
        summary = RegressionSummary(
            total=len(results),
            passed=sum(r.status == "PASS" for r in results),
            passed_with_waiver=sum(r.status == "PASS_WITH_WAIVER" for r in results),
            failed=sum(r.status == "FAIL" for r in results),
            errors=sum(r.status == "ERROR" for r in results),
        )
        return RegressionReport(
            mode=self.mode + ("-execute" if execute else "-plan"),
            matrix_deck_version=self.matrix.metadata.deck_version,
            scenario=self.scenario,
            selection_policy=self.selection_policy,
            summary=summary,
            results=results,
        )
