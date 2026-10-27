"""Storage strategy for Sprint-1 modeling context contracts.

Priority order:
1) MongoDB (if configured and reachable)
2) Local JSON file
3) In-memory fallback
"""

from __future__ import annotations

import json
import importlib
import logging
import os
import pathlib
import threading
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)


class ModelingContextStore:
    def __init__(self) -> None:
        self._mongo_uri = os.getenv("MONGODB_URI") or os.getenv("MONGO_URI")
        # Required env vars for Mongo mode:
        # - MONGODB_URI (or MONGO_URI)
        # Optional env vars:
        # - MONGODB_DB (default: taaib)
        # - MONGODB_COLLECTION (default: modeling_context_sessions)
        self._mongo_db = os.getenv("MONGODB_DB", "taaib")
        self._mongo_collection_name = os.getenv("MONGODB_COLLECTION", "modeling_context_sessions")

        self._mongo_client = None
        self._mongo_collection = None
        self._mongo_error: Optional[str] = None

        self._file_path = pathlib.Path(__file__).resolve().parent.parent / "demo_data" / "modeling_context_sessions.json"
        self._lock = threading.Lock()
        self._memory_records: List[Dict[str, Any]] = []

    def _get_mongo_collection(self):
        if self._mongo_collection is not None:
            return self._mongo_collection, None

        if not self._mongo_uri:
            return None, "MongoDB URI not configured"

        try:
            pymongo = importlib.import_module("pymongo")
            MongoClient = pymongo.MongoClient
            DESCENDING = pymongo.DESCENDING

            if self._mongo_client is None:
                self._mongo_client = MongoClient(self._mongo_uri, serverSelectionTimeoutMS=1200)
                self._mongo_client.admin.command("ping")

            db = self._mongo_client[self._mongo_db]
            collection = db[self._mongo_collection_name]
            collection.create_index([("tenant", 1), ("vcpps", 1), ("created_at", DESCENDING)])
            collection.create_index("run_id", unique=True)
            collection.create_index("idempotency_key", unique=True, sparse=True)
            collection.create_index("run_compute_job.status")
            self._mongo_collection = collection
            self._mongo_error = None
            logger.info("Modeling context storage: MongoDB connected")
            return self._mongo_collection, None
        except Exception as exc:  # pragma: no cover - exercised in integration/runtime
            self._mongo_error = str(exc)
            logger.warning("Modeling context storage: MongoDB unavailable; using fallback storage (%s)", exc)
            return None, self._mongo_error

    def _read_file_records(self) -> List[Dict[str, Any]]:
        if not self._file_path.exists():
            return []
        with self._file_path.open("r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, list):
            return data
        return []

    def _write_file_records(self, records: List[Dict[str, Any]]) -> None:
        self._file_path.parent.mkdir(parents=True, exist_ok=True)
        with self._file_path.open("w", encoding="utf-8") as f:
            json.dump(records, f, indent=2)

    def _upsert_memory(self, record: Dict[str, Any]) -> None:
        run_id = record.get("run_id")
        self._memory_records = [r for r in self._memory_records if r.get("run_id") != run_id]
        self._memory_records.append(record)
        self._memory_records.sort(key=lambda r: r.get("created_at", ""), reverse=True)

    def create_session(self, record: Dict[str, Any]) -> Tuple[Dict[str, Any], str, str, List[str]]:
        warnings: List[str] = []

        collection, mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                collection.replace_one({"run_id": record["run_id"]}, record, upsert=True)
                return record, "mongodb", "persisted", warnings
            except Exception as exc:  # pragma: no cover - runtime storage behavior
                msg = f"MongoDB write failed: {exc}"
                warnings.append(msg)
                logger.warning("Modeling context storage fallback after MongoDB write failure: %s", exc)
        elif mongo_err:
            warnings.append(f"MongoDB unavailable: {mongo_err}")

        try:
            with self._lock:
                records = self._read_file_records()
                records = [r for r in records if r.get("run_id") != record.get("run_id")]
                records.append(record)
                records.sort(key=lambda r: r.get("created_at", ""), reverse=True)
                self._write_file_records(records)
            self._upsert_memory(record)
            if warnings:
                return record, "file", "persisted_with_fallback", warnings
            return record, "file", "persisted", warnings
        except Exception as exc:  # pragma: no cover - runtime storage behavior
            warnings.append(f"File persistence failed: {exc}")
            logger.warning("Modeling context storage fallback after file write failure: %s", exc)

        self._upsert_memory(record)
        return record, "memory", "in_memory_only", warnings

    def list_sessions(self, tenant: str, vcpps: str, limit: int = 25) -> Tuple[List[Dict[str, Any]], str, str, List[str]]:
        warnings: List[str] = []

        collection, mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                docs = list(
                    collection.find(
                        {"tenant": tenant, "vcpps": vcpps},
                        {"_id": 0},
                    ).sort("created_at", -1).limit(limit)
                )
                return docs, "mongodb", "retrieved", warnings
            except Exception as exc:  # pragma: no cover - runtime storage behavior
                warnings.append(f"MongoDB read failed: {exc}")
                logger.warning("Modeling context history fallback after MongoDB read failure: %s", exc)
        elif mongo_err:
            warnings.append(f"MongoDB unavailable: {mongo_err}")

        try:
            with self._lock:
                records = self._read_file_records()
            filtered = [r for r in records if r.get("tenant") == tenant and r.get("vcpps") == vcpps]
            filtered.sort(key=lambda r: r.get("created_at", ""), reverse=True)
            return filtered[:limit], "file", "retrieved_with_fallback" if warnings else "retrieved", warnings
        except Exception as exc:  # pragma: no cover - runtime storage behavior
            warnings.append(f"File history read failed: {exc}")
            logger.warning("Modeling context history fallback to memory after file read failure: %s", exc)

        filtered = [r for r in self._memory_records if r.get("tenant") == tenant and r.get("vcpps") == vcpps]
        filtered.sort(key=lambda r: r.get("created_at", ""), reverse=True)
        return filtered[:limit], "memory", "retrieved_in_memory", warnings

    def get_session(self, run_id: str) -> Tuple[Optional[Dict[str, Any]], str, str, List[str]]:
        warnings: List[str] = []

        collection, mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                doc = collection.find_one({"run_id": run_id}, {"_id": 0})
                if doc:
                    return doc, "mongodb", "retrieved", warnings
                return None, "mongodb", "missing", warnings
            except Exception as exc:  # pragma: no cover - runtime storage behavior
                warnings.append(f"MongoDB read failed: {exc}")
                logger.warning("Modeling context get_session fallback after MongoDB read failure: %s", exc)
        elif mongo_err:
            warnings.append(f"MongoDB unavailable: {mongo_err}")

        try:
            with self._lock:
                records = self._read_file_records()
            doc = next((r for r in records if r.get("run_id") == run_id), None)
            if doc:
                return doc, "file", "retrieved_with_fallback" if warnings else "retrieved", warnings
        except Exception as exc:  # pragma: no cover - runtime storage behavior
            warnings.append(f"File read failed: {exc}")
            logger.warning("Modeling context get_session fallback to memory after file read failure: %s", exc)

        doc = next((r for r in self._memory_records if r.get("run_id") == run_id), None)
        if doc:
            return doc, "memory", "retrieved_in_memory", warnings
        return None, "memory", "missing", warnings

    def find_session_by_idempotency_key(self, idempotency_key: str) -> Tuple[Optional[Dict[str, Any]], str, str, List[str]]:
        """Return the saved setup for a repeated submit. The key lives outside the worker process."""
        key = str(idempotency_key or "").strip()
        warnings: List[str] = []
        if not key:
            return None, "memory", "missing", warnings

        collection, mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                doc = collection.find_one({"idempotency_key": key}, {"_id": 0})
                if doc:
                    return doc, "mongodb", "retrieved", warnings
            except Exception as exc:  # pragma: no cover - runtime storage behavior
                warnings.append(f"MongoDB read failed: {exc}")
                logger.warning("Idempotency lookup failed in MongoDB: %s", exc)
        elif mongo_err:
            warnings.append(f"MongoDB unavailable: {mongo_err}")

        try:
            with self._lock:
                records = self._read_file_records()
            doc = next((r for r in records if r.get("idempotency_key") == key), None)
            if doc:
                return doc, "file", "retrieved_with_fallback" if warnings else "retrieved", warnings
        except Exception as exc:  # pragma: no cover - runtime storage behavior
            warnings.append(f"File read failed: {exc}")

        doc = next((r for r in self._memory_records if r.get("idempotency_key") == key), None)
        if doc:
            return doc, "memory", "retrieved_in_memory", warnings
        return None, "memory", "missing", warnings

    def patch_session(self, run_id: str, fields: Dict[str, Any]) -> bool:
        """Update one saved setup in place. Does not create a second session."""
        key = str(run_id or "").strip()
        if not key or not fields:
            return False
        updated = False

        collection, _mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                result = collection.update_one({"run_id": key}, {"$set": fields})
                updated = result.matched_count > 0
            except Exception as exc:  # pragma: no cover - runtime storage behavior
                logger.warning("Modeling context patch failed in MongoDB for %s: %s", key, exc)

        try:
            with self._lock:
                records = self._read_file_records()
                changed = False
                for record in records:
                    if record.get("run_id") == key:
                        record.update(fields)
                        changed = True
                if changed:
                    self._write_file_records(records)
                    updated = True
        except Exception as exc:  # pragma: no cover - runtime storage behavior
            logger.warning("Modeling context patch failed in file storage for %s: %s", key, exc)

        for record in self._memory_records:
            if record.get("run_id") == key:
                record.update(fields)
                updated = True
        return updated

    def delete_session(self, run_id: str, tenant: str, vcpps: str) -> Tuple[bool, str, List[str]]:
        """Remove one saved setup when tenant and plant match. Does not touch other runs."""
        key = str(run_id or "").strip()
        tenant_key = str(tenant or "").strip()
        vcpps_key = str(vcpps or "").strip()
        warnings: List[str] = []
        if not key or not tenant_key or not vcpps_key:
            return False, "missing", warnings

        def _matches(record: Dict[str, Any]) -> bool:
            return (
                str(record.get("run_id") or "") == key
                and str(record.get("tenant") or "") == tenant_key
                and str(record.get("vcpps") or "") == vcpps_key
            )

        deleted = False
        collection, mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                result = collection.delete_one({"run_id": key, "tenant": tenant_key, "vcpps": vcpps_key})
                deleted = result.deleted_count > 0
            except Exception as exc:  # pragma: no cover - runtime storage behavior
                warnings.append(f"MongoDB delete failed: {exc}")
                logger.warning("Modeling context delete failed in MongoDB for %s: %s", key, exc)
        elif mongo_err:
            warnings.append(f"MongoDB unavailable: {mongo_err}")

        try:
            with self._lock:
                records = self._read_file_records()
                kept = [record for record in records if not _matches(record)]
                if len(kept) != len(records):
                    self._write_file_records(kept)
                    deleted = True
        except Exception as exc:  # pragma: no cover - runtime storage behavior
            warnings.append(f"File delete failed: {exc}")
            logger.warning("Modeling context delete failed in file storage for %s: %s", key, exc)

        before = len(self._memory_records)
        self._memory_records = [record for record in self._memory_records if not _matches(record)]
        if len(self._memory_records) != before:
            deleted = True
        return deleted, "deleted" if deleted else "missing", warnings

    def list_sessions_with_job_status(self, statuses: set[str]) -> List[Dict[str, Any]]:
        """Saved setups whose compute job is still queued or running."""
        wanted = {str(status) for status in statuses if str(status).strip()}
        if not wanted:
            return []
        warnings: List[str] = []

        collection, mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                docs = list(
                    collection.find(
                        {"run_compute_job.status": {"$in": sorted(wanted)}},
                        {"_id": 0, "run_id": 1, "run_compute_job": 1},
                    ).limit(200)
                )
                return docs
            except Exception as exc:  # pragma: no cover - runtime storage behavior
                warnings.append(str(exc))
                logger.warning("Job-status scan failed in MongoDB: %s", exc)
        elif mongo_err:
            warnings.append(mongo_err)

        found: List[Dict[str, Any]] = []
        try:
            with self._lock:
                records = self._read_file_records()
        except Exception as exc:  # pragma: no cover - runtime storage behavior
            logger.warning("Job-status scan failed in file storage: %s", exc)
            records = []
        seen = set()
        for record in list(records) + list(self._memory_records):
            run_id = str(record.get("run_id") or "")
            job = record.get("run_compute_job")
            if not run_id or run_id in seen or not isinstance(job, dict):
                continue
            if str(job.get("status") or "") in wanted:
                seen.add(run_id)
                found.append({"run_id": run_id, "run_compute_job": dict(job)})
        return found

    def claim_queued_run_compute_job(self, *, worker_id: str) -> Optional[Dict[str, Any]]:
        """Atomically take one queued run_compute_job for an external worker (CP03).

        Returns {"run_id", "run_compute_job"} or None when the queue is empty.
        """
        from datetime import datetime, timezone

        claimant = str(worker_id or "").strip() or "unknown_worker"
        now = datetime.now(timezone.utc).isoformat()

        collection, _mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                pymongo = importlib.import_module("pymongo")
                doc = collection.find_one_and_update(
                    {"run_compute_job.status": "queued"},
                    {
                        "$set": {
                            "run_compute_job.status": "running",
                            "run_compute_job.claimed_by": claimant,
                            "run_compute_job.claimed_at": now,
                            "run_compute_job.updated_at": now,
                            "run_compute_job.process_token": claimant,
                        }
                    },
                    sort=[("run_compute_job.updated_at", 1)],
                    return_document=pymongo.ReturnDocument.AFTER,
                    projection={"_id": 0, "run_id": 1, "run_compute_job": 1},
                )
                if doc and doc.get("run_id"):
                    return {
                        "run_id": str(doc.get("run_id")),
                        "run_compute_job": dict(doc.get("run_compute_job") or {}),
                    }
            except Exception as exc:  # pragma: no cover - runtime storage behavior
                logger.warning("Queued job claim failed in MongoDB: %s", exc)

        def _claim_in_records(records: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
            best_idx: Optional[int] = None
            best_updated = ""
            for idx, record in enumerate(records):
                job = record.get("run_compute_job")
                if not isinstance(job, dict) or str(job.get("status") or "") != "queued":
                    continue
                run_id = str(record.get("run_id") or "").strip()
                if not run_id:
                    continue
                updated = str(job.get("updated_at") or "")
                if best_idx is None or updated < best_updated:
                    best_idx = idx
                    best_updated = updated
            if best_idx is None:
                return None
            record = records[best_idx]
            job = dict(record.get("run_compute_job") or {})
            run_id = str(record.get("run_id") or "").strip()
            job["status"] = "running"
            job["stage"] = str(job.get("stage") or "queued")
            job["claimed_by"] = claimant
            job["claimed_at"] = now
            job["updated_at"] = now
            job["process_token"] = claimant
            record["run_compute_job"] = job
            return {"run_id": run_id, "run_compute_job": dict(job)}

        try:
            with self._lock:
                records = self._read_file_records()
                claimed = _claim_in_records(records)
                if claimed:
                    self._write_file_records(records)
                    self._upsert_memory(
                        next(r for r in records if str(r.get("run_id") or "") == claimed["run_id"])
                    )
                # File backend is authoritative when readable; do not re-claim from stale memory.
                return claimed
        except Exception as exc:  # pragma: no cover - runtime storage behavior
            logger.warning("Queued job claim failed in file storage: %s", exc)

        with self._lock:
            claimed = _claim_in_records(self._memory_records)
        return claimed
