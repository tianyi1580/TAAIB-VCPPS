from __future__ import annotations

import asyncio
from typing import Any, Optional

from taaib_workbench.domain.models import ReplayRecord
from taaib_workbench.storage.base import AuditStore


class MongoAuditStore(AuditStore):
    """MongoDB replay store using the existing MongoDB system where available.

    `pymongo` is optional so the seed can be imported in environments that have not
    enabled Mongo-backed replay yet. Operations run in a worker thread to avoid
    blocking the FastAPI event loop.
    """

    def __init__(self, uri: str, database: str, collection: str = "agentic_evidence_replay") -> None:
        if not uri or not database:
            raise ValueError("MongoAuditStore requires uri and database")
        try:
            from pymongo import MongoClient  # type: ignore
        except ImportError as exc:
            raise RuntimeError("Install the 'mongo' optional dependency to use MongoAuditStore") from exc
        self._client = MongoClient(uri)
        self._collection = self._client[database][collection]

    def _save_sync(self, record: ReplayRecord) -> None:
        payload = record.model_dump(mode="json", exclude_none=True)
        self._collection.replace_one(
            {"correlation_id": record.correlation_id},
            payload,
            upsert=True,
        )

    async def save(self, record: ReplayRecord) -> None:
        await asyncio.to_thread(self._save_sync, record)

    def _get_sync(self, correlation_id: str) -> Optional[ReplayRecord]:
        doc: Any = self._collection.find_one({"correlation_id": correlation_id}, {"_id": 0})
        return ReplayRecord.model_validate(doc) if doc else None

    async def get(self, correlation_id: str) -> ReplayRecord | None:
        return await asyncio.to_thread(self._get_sync, correlation_id)
