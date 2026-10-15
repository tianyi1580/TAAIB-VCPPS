from __future__ import annotations

from abc import ABC, abstractmethod

from taaib_workbench.domain.models import ReplayRecord


class AuditStore(ABC):
    @abstractmethod
    async def save(self, record: ReplayRecord) -> None:
        raise NotImplementedError

    @abstractmethod
    async def get(self, correlation_id: str) -> ReplayRecord | None:
        raise NotImplementedError
