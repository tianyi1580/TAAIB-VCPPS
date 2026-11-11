from __future__ import annotations

from typing import Any, Dict, List, Protocol, Sequence, Union

from taaib_workbench.domain.models import (
    ActorContext,
    AnswerRecord,
    ContextSpine,
    EvidenceEnvelope,
    GapRecord,
    PolicyDecision,
    QueryRequest,
    QueryPlanResponse,
    QueryExecutionResponse,
    ReplayRecord,
    SourceAvailability,
    SourcePlan,
)


class DirectorPort(Protocol):
    """Port to the EXISTING Director. The workbench must not become a second Director."""

    async def plan(self, request: QueryRequest, availability: Sequence[SourceAvailability]) -> SourcePlan: ...


class BucketsPort(Protocol):
    async def retain_evidence_handles(self, correlation_id: str, evidence: Sequence[EvidenceEnvelope]) -> None: ...


class BoosterPort(Protocol):
    async def build_evidence_packet(self, request: QueryRequest, evidence: Sequence[EvidenceEnvelope]) -> Dict[str, Any]: ...


class EnforcementPort(Protocol):
    async def evaluate(
        self,
        request: QueryRequest,
        plan: SourcePlan,
        evidence: Sequence[EvidenceEnvelope],
    ) -> tuple[List[PolicyDecision], List[GapRecord], List[EvidenceEnvelope]]: ...


class AnswerComposerPort(Protocol):
    async def compose(
        self,
        request: QueryRequest,
        grounded_packet: Dict[str, Any],
        evidence: Sequence[EvidenceEnvelope],
        gaps: Sequence[GapRecord],
    ) -> Union[str, AnswerRecord]: ...


class IdentityPort(Protocol):
    async def actor_from_headers(self, headers: Dict[str, str]) -> ActorContext: ...


class AdminAuthorizerPort(Protocol):
    async def assert_workbench_admin(self, actor: ActorContext) -> None: ...


class ContextAuthorizerPort(Protocol):
    """Port to the host platform tenancy/authorization boundary.

    Implementations should reject cross-tenant/cross-vCPPS access before a source
    invocation occurs. The seed never invents tenancy rules; it delegates them.
    """

    async def assert_context_access(
        self, actor: ActorContext, context: ContextSpine, operation: str
    ) -> None: ...


class QueryExecutionPort(Protocol):
    """Delegate a complete query lifecycle to the existing Agentic authority."""

    async def plan(self, request: QueryRequest) -> QueryPlanResponse: ...

    async def execute(self, request: QueryRequest) -> QueryExecutionResponse: ...

    async def replay(self, correlation_id: str, actor: ActorContext) -> ReplayRecord: ...
