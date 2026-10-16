from __future__ import annotations

import importlib
import logging
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)


def _now_utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class RunOutputStore:
    """
    Stores computed, run-scoped dashboard outputs (KPIs/zones/insight/forecast/maintenance) in MongoDB.

    This is distinct from:
    - InfluxDB: primary time-series telemetry
    - BaSyx/AAS: digital twin structure + constraints
    - MongoDB (this store): persisted derived outputs + history keyed by run_id
    """

    def __init__(self) -> None:
        self._mongo_uri = None
        self._mongo_db = None
        self._collection_name = None

    def _get_collection(self):
        mongo_uri = os.getenv("MONGODB_URI") or os.getenv("MONGO_URI")
        mongo_db = os.getenv("MONGODB_DB", "taaib")
        collection_name = os.getenv("MONGODB_RUN_OUTPUTS_COLLECTION", "run_dashboard_outputs")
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
            col.create_index([("tenant", 1), ("vcpps", 1), ("created_at", -1)])
            return col, None
        except Exception as exc:
            return None, str(exc)

    def get(self, run_id: str) -> Tuple[Optional[Dict[str, Any]], str]:
        col, err = self._get_collection()
        if col is None:
            return None, f"unavailable: {err}"
        doc = col.find_one({"run_id": run_id}, {"_id": 0})
        return doc, "ok" if doc else "missing"

    def get_latest_for_scope(
        self,
        *,
        tenant: str,
        vcpps: str,
        stream: Optional[str] = None,
        horizon: Optional[str] = None,
        sku_mode: Optional[str] = None,
        sku_values: Optional[List[str]] = None,
        exclude_run_id: Optional[str] = None,
        limit: int = 100,
    ) -> Tuple[Optional[Dict[str, Any]], str]:
        col, err = self._get_collection()
        if col is None:
            return None, f"unavailable: {err}"

        query: Dict[str, Any] = {"tenant": tenant, "vcpps": vcpps}
        if exclude_run_id:
            query["run_id"] = {"$ne": exclude_run_id}
        if stream:
            query["meta.scope_contract.stream"] = stream
        if horizon:
            query["meta.scope_contract.horizon"] = horizon

        docs = list(col.find(query, {"_id": 0}).sort("created_at", -1).limit(max(1, int(limit))))
        requested_mode = str(sku_mode or "").strip().lower()
        requested_values = sorted({str(v).strip() for v in (sku_values or []) if str(v).strip()})
        for doc in docs:
            payload = doc.get("payload") if isinstance(doc, dict) else None
            if not isinstance(payload, dict):
                continue
            scope_contract = (((doc or {}).get("meta") or {}).get("scope_contract") or {})
            candidate_mode = str(scope_contract.get("sku_mode") or "").strip().lower()
            candidate_values = sorted({str(v).strip() for v in (scope_contract.get("sku_values") or []) if str(v).strip()})
            if requested_mode and candidate_mode and requested_mode != "all" and requested_mode != candidate_mode:
                continue
            if requested_values and candidate_values and requested_values != candidate_values:
                continue
            if requested_values and candidate_mode == "all":
                continue
            if isinstance(payload, dict):
                return doc, "ok"
        return None, "missing"

    def upsert(self, *, run_id: str, tenant: str, vcpps: str, payload: Dict[str, Any], meta: Optional[Dict[str, Any]] = None) -> Tuple[bool, str]:
        col, err = self._get_collection()
        if col is None:
            return False, f"unavailable: {err}"
        doc = {
            "run_id": run_id,
            "tenant": tenant,
            "vcpps": vcpps,
            "created_at": _now_utc_iso(),
            "meta": meta or {},
            "payload": payload,
        }
        col.replace_one({"run_id": run_id}, doc, upsert=True)
        return True, "ok"

    def delete(self, run_id: str) -> Tuple[bool, str]:
        col, err = self._get_collection()
        if col is None:
            return False, f"unavailable: {err}"
        result = col.delete_one({"run_id": str(run_id or "").strip()})
        return result.deleted_count > 0, "ok"
