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
