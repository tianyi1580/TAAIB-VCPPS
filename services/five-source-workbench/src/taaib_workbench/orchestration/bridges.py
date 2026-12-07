from __future__ import annotations

import inspect
from dataclasses import dataclass
from typing import Any, Callable, Dict, Sequence

from taaib_workbench.domain.models import (
    EvidenceEnvelope,
    GapRecord,
    PolicyDecision,
    QueryRequest,
    SourceAvailability,
    SourcePlan,
)
from taaib_workbench.orchestration.bindings import ExistingModuleBindings, import_callable


async def _call(fn: Callable[..., Any], **kwargs: Any) -> Any:
    value = fn(**kwargs)
    if inspect.isawaitable(value):
        return await value
    return value


class CallableDirectorBridge:
    def __init__(self, fn: Callable[..., Any]) -> None:
        self.fn = fn

    async def plan(self, request: QueryRequest, availability: Sequence[SourceAvailability]) -> SourcePlan:
        value = await _call(self.fn, request=request, availability=availability)
        return value if isinstance(value, SourcePlan) else SourcePlan.model_validate(value)


class CallableBucketsBridge:
    def __init__(self, fn: Callable[..., Any]) -> None:
        self.fn = fn

    async def retain_evidence_handles(self, correlation_id: str, evidence: Sequence[EvidenceEnvelope]) -> None:
        await _call(self.fn, correlation_id=correlation_id, evidence=evidence)


class CallableBoosterBridge:
    def __init__(self, fn: Callable[..., Any]) -> None:
        self.fn = fn

    async def build_evidence_packet(self, request: QueryRequest, evidence: Sequence[EvidenceEnvelope]) -> Dict[str, Any]:
        value = await _call(self.fn, request=request, evidence=evidence)
        if not isinstance(value, dict):
            raise TypeError("Existing Booster binding must return a mapping")
        return value


class CallableEnforcementBridge:
    def __init__(self, fn: Callable[..., Any]) -> None:
        self.fn = fn

    async def evaluate(self, request: QueryRequest, plan: SourcePlan, evidence: Sequence[EvidenceEnvelope]):
        value = await _call(self.fn, request=request, plan=plan, evidence=evidence)
        if isinstance(value, tuple) and len(value) == 3:
            policy, gaps, accepted = value
        elif isinstance(value, dict):
            policy = value.get("policy_decisions", value.get("policyDecisions", []))
            gaps = value.get("gaps", [])
            accepted = value.get("evidence", [])
        else:
            raise TypeError("Existing Enforcement binding must return (policy, gaps, evidence) or a mapping")
        return (
            [x if isinstance(x, PolicyDecision) else PolicyDecision.model_validate(x) for x in policy],
            [x if isinstance(x, GapRecord) else GapRecord.model_validate(x) for x in gaps],
            [x if isinstance(x, EvidenceEnvelope) else EvidenceEnvelope.model_validate(x) for x in accepted],
        )


class CallableAnswerComposerBridge:
    def __init__(self, fn: Callable[..., Any]) -> None:
        self.fn = fn

    async def compose(self, request: QueryRequest, grounded_packet: Dict[str, Any], evidence: Sequence[EvidenceEnvelope], gaps: Sequence[GapRecord]) -> str:
        value = await _call(
            self.fn,
            request=request,
            grounded_packet=grounded_packet,
            evidence=evidence,
            gaps=gaps,
        )
        if isinstance(value, str):
            return value
        if isinstance(value, dict):
            for key in ("text", "answer", "response"):
                if isinstance(value.get(key), str):
                    return value[key]
        raise TypeError("Existing answer-composition binding must return a string or answer mapping")


def bind_existing_modules(services: Any, bindings: ExistingModuleBindings) -> Any:
    """Attach audited existing callables to WorkbenchServices without changing their modules.

    The function specs use `package.module:function`. Leave a field empty when the
    production implementation needs a custom bridge instead of this simple signature.
    """
    if bindings.director_plan:
        services.director = CallableDirectorBridge(import_callable(bindings.director_plan))
    if bindings.buckets_retain:
        services.buckets = CallableBucketsBridge(import_callable(bindings.buckets_retain))
    if bindings.booster_build_packet:
        services.booster = CallableBoosterBridge(import_callable(bindings.booster_build_packet))
    if bindings.enforcement_evaluate:
        services.enforcement = CallableEnforcementBridge(import_callable(bindings.enforcement_evaluate))
    if bindings.answer_compose:
        services.answer_composer = CallableAnswerComposerBridge(import_callable(bindings.answer_compose))
    return services
