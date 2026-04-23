from __future__ import annotations

import importlib
import logging
import os
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Tuple

logger = logging.getLogger(__name__)


def _now_utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class RunPipelineStore:
    """
    Stores run-scoped Bronze/Silver/Gold materialization summaries in MongoDB.

    The payloads are intentionally summary-oriented rather than full raw telemetry dumps,
    so a run can be inspected later without exceeding Mongo document size limits.
    """

    def __init__(self) -> None:
        self._mongo_uri = None
        self._mongo_db = None
        self._collection_name = None

    def _get_collection(self):
        mongo_uri = os.getenv("MONGODB_URI") or os.getenv("MONGO_URI")
        mongo_db = os.getenv("MONGODB_DB", "taaib")
        collection_name = os.getenv("MONGODB_RUN_PIPELINE_COLLECTION", "run_pipeline_layers")
        if not self._mongo_uri:
            self._mongo_uri = mongo_uri
        if not self._mongo_db:
            self._mongo_db = mongo_db
        if not self._collection_name:
            self._collection_name = collection_name
        if not self._mongo_uri:
            return None, "MongoDB URI not configured"
        try:
            pymongo = importlib.import_module("pymongo")
            client = pymongo.MongoClient(self._mongo_uri, serverSelectionTimeoutMS=3000)
            client.admin.command("ping")
            db = client[self._mongo_db]
            col = db[self._collection_name]
            col.create_index("run_id", unique=True)
            col.create_index([("tenant", 1), ("vcpps", 1), ("updated_at", -1)])
            return col, None
        except Exception as exc:
            return None, str(exc)

    def get(self, run_id: str) -> Tuple[Optional[Dict[str, Any]], str]:
        col, err = self._get_collection()
        if col is None:
            return None, f"unavailable: {err}"
        doc = col.find_one({"run_id": run_id}, {"_id": 0})
        return doc, "ok" if doc else "missing"

    def upsert(
        self,
        *,
        run_id: str,
        tenant: str,
        vcpps: str,
        bronze: Dict[str, Any],
        silver: Dict[str, Any],
        gold: Dict[str, Any],
        meta: Optional[Dict[str, Any]] = None,
    ) -> Tuple[bool, str]:
        col, err = self._get_collection()
        if col is None:
            return False, f"unavailable: {err}"
        existing = col.find_one({"run_id": run_id}, {"created_at": 1, "_id": 0}) or {}
        doc = {
            "run_id": run_id,
            "tenant": tenant,
            "vcpps": vcpps,
            "created_at": existing.get("created_at") or _now_utc_iso(),
            "updated_at": _now_utc_iso(),
            "meta": meta or {},
            "bronze": bronze,
            "silver": silver,
            "gold": gold,
        }
        col.replace_one({"run_id": run_id}, doc, upsert=True)
        return True, "ok"
