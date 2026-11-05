from __future__ import annotations

from typing import List

from taaib_workbench.core.ids import new_correlation_id, new_request_id
from taaib_workbench.core.settings import AppSettings
from taaib_workbench.domain.enums import EvidenceSufficiency
from taaib_workbench.domain.models import (
    AnswerRecord,
    GapRecord,
    QueryExecutionResponse,
    QueryPlanResponse,
    QueryRequest,
    ReplayRecord,
)
from taaib_workbench.services.health import SourceHealthService
from taaib_workbench.services.invocation import SourceInvocationManager
from taaib_workbench.services.policy import SourcePolicyService
from taaib_workbench.services.sufficiency import EvidenceSufficiencyService
from taaib_workbench.storage.base import AuditStore
from taaib_workbench.orchestration.ports import AnswerComposerPort, BoosterPort, BucketsPort, DirectorPort, EnforcementPort


class IntegrationNotReady(RuntimeError):
    pass


class IntegrationUnavailable(IntegrationNotReady):
    """A configured module dependency is unavailable; retry without a fallback path."""


class WorkbenchExecutionService:
    """Coordinates observable execution around the existing seven-module agentic layer."""

    def __init__(
        self,
        *,
        settings: AppSettings,
        health: SourceHealthService,
        invocation: SourceInvocationManager,
        source_policy: SourcePolicyService,
        sufficiency: EvidenceSufficiencyService,
        audit_store: AuditStore,
        director: DirectorPort | None,
        buckets: BucketsPort | None,
        booster: BoosterPort | None,
        enforcement: EnforcementPort | None,
        answer_composer: AnswerComposerPort | None,
    ) -> None:
        self.settings = settings
        self.health = health
        self.invocation = invocation
        self.source_policy = source_policy
        self.sufficiency = sufficiency
        self.audit_store = audit_store
        self.director = director
        self.buckets = buckets
        self.booster = booster
        self.enforcement = enforcement
        self.answer_composer = answer_composer

    def _require_director(self) -> DirectorPort:
        if self.director is None:
            raise IntegrationNotReady("Existing Director is not bound. Complete the baseline audit and bind DirectorPort.")
        return self.director

    async def plan(self, request: QueryRequest) -> QueryPlanResponse:
        correlation_id = new_correlation_id()
        request_id = request.request_id or new_request_id()
        availability = await self.health.check_all(request.context, request.actor)
        plan = await self._require_director().plan(request, availability)
        return QueryPlanResponse(
            correlation_id=correlation_id,
            request_id=request_id,
            context=request.context,
            availability=availability,
            plan=plan,
        )

    async def execute(self, request: QueryRequest) -> QueryExecutionResponse:
        correlation_id = new_correlation_id()
        request_id = request.request_id or new_request_id()
        availability = await self.health.check_all(request.context, request.actor)
        plan = await self._require_director().plan(request, availability)

        plan, evidence, traces, policy_events, gaps = await self.invocation.execute(
            plan, context=request.context, actor=request.actor, correlation_id=correlation_id
        )
        evidence, redaction_events = await self.source_policy.apply_to_evidence(evidence)
        policy_events.extend(redaction_events)

        if self.buckets is not None:
            await self.buckets.retain_evidence_handles(correlation_id, evidence)

        # Existing Enforcement remains the semantic/safety authority. If it is not bound,
        # execution can still support integration/testing but the gap is explicit.
        if self.enforcement is not None:
            enforcement_policy, enforcement_gaps, evidence = await self.enforcement.evaluate(request, plan, evidence)
            policy_events.extend(enforcement_policy)
            gaps.extend(enforcement_gaps)
        else:
            gaps.append(GapRecord(
                code="ENFORCEMENT_NOT_BOUND",
                message="Existing Enforcement module is not bound; result is integration-test evidence only.",
                required=True,
                severity="error",
            ))

        packet = {"evidence": [e.model_dump(mode="json", exclude_none=True) for e in evidence]}
        if self.booster is not None:
            packet = await self.booster.build_evidence_packet(request, evidence)
        else:
            gaps.append(GapRecord(
                code="BOOSTER_NOT_BOUND",
                message="Existing Booster is not bound; raw normalized evidence packet was used for integration testing.",
                required=False,
                severity="warning",
            ))

        answer = None
        if self.answer_composer is not None and self.enforcement is not None:
            composed = await self.answer_composer.compose(request, packet, evidence, gaps)
            if isinstance(composed, AnswerRecord):
                answer = composed
            else:
                cited = [e.evidence_id for e in evidence if not e.rejected_reason]
                answer = AnswerRecord(text=composed, cited_evidence_ids=cited)
            used_ids = set(answer.cited_evidence_ids)
            for e in evidence:
                e.contributed = e.evidence_id in used_ids
            for decision in plan.decisions:
                decision.contributed = any(e.source == decision.source and e.contributed for e in evidence)
        else:
            gaps.append(GapRecord(
                code="ANSWER_COMPOSER_NOT_BOUND",
                message="Existing answer composition path is not fully bound; no generated answer was released.",
                required=False,
                severity="warning",
            ))

        sufficiency = self.sufficiency.evaluate(plan, evidence, gaps)
        response = QueryExecutionResponse(
            correlation_id=correlation_id,
            request_id=request_id,
            context=request.context,
            availability=availability,
            plan=plan,
            trace=traces,
            evidence=evidence,
            policy_decisions=policy_events,
            gaps=gaps,
            sufficiency=sufficiency,
            answer=answer,
        )
        replay = ReplayRecord(
            **response.model_dump(),
            question=request.question,
            release_version=self.settings.release_version,
            model_route=self.settings.model_route,
            service_version=self.settings.release_version,
            ui_version=self.settings.ui_version,
        )
        await self.audit_store.save(replay)
        return response
