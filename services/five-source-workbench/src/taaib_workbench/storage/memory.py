from __future__ import annotations

from taaib_workbench.domain.models import ReplayRecord
from .base import AuditStore


class InMemoryAuditStore(AuditStore):
    def __init__(self) -> None:
        self._records: dict[str, ReplayRecord] = {}

    async def save(self, record: ReplayRecord) -> None:
        self._records[record.correlation_id] = record

    async def get(self, correlation_id: str) -> ReplayRecord | None:
        return self._records.get(correlation_id)
