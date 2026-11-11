from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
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
        if database.casefold() == "vcpps":
            raise ValueError("Workbench replay must remain outside vcpps")
        try:
            from pymongo import MongoClient  # type: ignore
        except ImportError as exc:
            raise RuntimeError("Install the 'mongo' optional dependency to use MongoAuditStore") from exc
        self._client = MongoClient(uri, tz_aware=True, serverSelectionTimeoutMS=5000)
        self._collection = self._client[database][collection]

    def _save_sync(self, record: ReplayRecord) -> None:
        payload = record.model_dump(mode="json", exclude_none=True)
        # JSON handles nested enums; only BSON Date can drive Mongo's TTL monitor.
        payload.pop("created_at", None)
        scope = {
            "correlation_id": record.correlation_id,
            "context.tenant_id": record.context.tenant_id,
            "context.vcpps_id": record.context.vcpps_id,
            "context.run_id": record.context.run_id,
        }
        self._collection.update_one(
            scope,
            {"$set": payload, "$setOnInsert": {"created_at": record.created_at}},
            upsert=True,
        )

    async def save(self, record: ReplayRecord) -> None:
        await asyncio.to_thread(self._save_sync, record)

    def _get_sync(self, correlation_id: str) -> Optional[ReplayRecord]:
        doc: Any = self._collection.find_one(
            {
                "correlation_id": correlation_id,
                "created_at": {"$gt": datetime.now(timezone.utc) - timedelta(days=90)},
            },
            {"_id": 0},
        )
        return ReplayRecord.model_validate(doc) if doc else None

    async def get(self, correlation_id: str) -> ReplayRecord | None:
        return await asyncio.to_thread(self._get_sync, correlation_id)
