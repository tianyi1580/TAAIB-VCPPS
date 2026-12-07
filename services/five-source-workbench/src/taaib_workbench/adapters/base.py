from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, List

from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.domain.models import (
    ActorContext,
    ContextSpine,
    EvidenceEnvelope,
    SourceAvailability,
    SourceTrace,
)


class SourceAdapter(ABC):
    """Stable integration boundary for one of A/T/D/R/E.

    Implementations may call an existing Python helper directly, a local container,
    or an HTTP endpoint. They must not decide whether they should be used; that
    remains the Director's responsibility.
    """

    source: SourceCode

    @abstractmethod
    async def health(self, context: ContextSpine, actor: ActorContext) -> SourceAvailability:
        raise NotImplementedError

    @abstractmethod
    async def invoke(
        self,
        *,
        capability: str,
        context: ContextSpine,
        actor: ActorContext,
        parameters: Dict[str, Any],
        correlation_id: str,
    ) -> tuple[List[EvidenceEnvelope], SourceTrace]:
        raise NotImplementedError

    async def readiness_test(
        self,
        *,
        context: ContextSpine,
        actor: ActorContext,
        capability: str | None = None,
    ) -> SourceAvailability:
        return await self.health(context, actor)
