from __future__ import annotations

from typing import Iterable, Sequence

from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.domain.models import QueryExecutionResponse, QueryPlanResponse

from .models import AssertionDetail, MatrixQuestion, SelectionWaiver


def selected_sources(response: QueryPlanResponse | QueryExecutionResponse) -> list[SourceCode]:
    return [d.source for d in response.plan.decisions if d.selected]


def _same_set(left: Iterable[SourceCode], right: Iterable[SourceCode]) -> bool:
    return set(left) == set(right)


def selection_assertions(
    case: MatrixQuestion,
    response: QueryPlanResponse | QueryExecutionResponse,
    *,
    waiver: SelectionWaiver | None = None,
) -> tuple[list[AssertionDetail], bool]:
    actual = selected_sources(response)
    expected = case.expected_sources
    assertions = [AssertionDetail(
        name="all-five-decisions-present",
        passed={d.source for d in response.plan.decisions} == set(SourceCode),
        message="Source plan must explicitly account for A/T/D/R/E, including skipped sources.",
    )]

    exact = _same_set(actual, expected)
    if exact:
        assertions.append(AssertionDetail(
            name="source-selection",
            passed=True,
            message=f"Selected sources match Version 2 starting expectation: {[s.value for s in expected]}",
        ))
        return assertions, False

    waived = bool(waiver and _same_set(actual, waiver.allowed_sources))
    assertions.append(AssertionDetail(
        name="source-selection",
        passed=waived,
        message=(
            f"Selected sources {[s.value for s in actual]} differ from starting expectation {[s.value for s in expected]}; "
            + (f"documented waiver accepted: {waiver.rationale}" if waived and waiver else "no matching documented waiver")
        ),
    ))
    return assertions, waived


def execution_assertions(case: MatrixQuestion, response: QueryExecutionResponse) -> list[AssertionDetail]:
    selected = {d.source for d in response.plan.decisions if d.selected}
    traces = {t.source for t in response.trace}
    usable_evidence = {e.source for e in response.evidence if not e.rejected_reason}
    return [
        AssertionDetail(
            name="correlation-id",
            passed=bool(response.correlation_id),
            message="Every execution must emit a correlation ID for replay/audit.",
        ),
        AssertionDetail(
            name="trace-accounting",
            passed=selected.issubset(traces),
            message="Every selected source must be represented in the invocation trace.",
        ),
        AssertionDetail(
            name="context-spine",
            passed=bool(response.context.tenant_id and response.context.vcpps_id),
            message="Tenant and selected-vCPPS context must survive into the execution response.",
        ),
        AssertionDetail(
            name="usable-evidence-subset",
            passed=usable_evidence.issubset(selected),
            message="Only Director-selected sources may contribute normalized evidence.",
        ),
        AssertionDetail(
            name="answer-or-explicit-gap",
            passed=response.answer is not None or bool(response.gaps),
            message="Execution must produce either a governed answer or explicit gaps.",
        ),
    ]
