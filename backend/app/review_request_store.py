"""Persistence for Human-in-the-Loop review request handoffs.

Priority order:
1) MongoDB (if configured and reachable)
2) Local JSON file
3) In-memory fallback
"""

from __future__ import annotations

import importlib
import json
import logging
import os
import pathlib
import threading
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)


class ReviewRequestStore:
    def __init__(self) -> None:
        self._mongo_uri = os.getenv("MONGODB_URI") or os.getenv("MONGO_URI")
        self._mongo_db = os.getenv("MONGODB_DB", "taaib")
        self._mongo_collection_name = os.getenv("MONGODB_HITL_REVIEW_COLLECTION", "hitl_review_requests")

        self._mongo_client = None
        self._mongo_collection = None
        self._mongo_error: Optional[str] = None

        self._file_path = pathlib.Path(__file__).resolve().parent.parent / "demo_data" / "hitl_review_requests.json"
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
            collection.create_index([("tenant_id", 1), ("plant_id", 1), ("created_at", DESCENDING)])
            collection.create_index("request_id", unique=True)
            self._mongo_collection = collection
            self._mongo_error = None
            logger.info("Review request storage: MongoDB connected")
            return self._mongo_collection, None
        except Exception as exc:  # pragma: no cover - runtime behavior
            self._mongo_error = str(exc)
            logger.warning("Review request storage: MongoDB unavailable; using fallback storage (%s)", exc)
            return None, self._mongo_error

    def _read_file_records(self) -> List[Dict[str, Any]]:
        if not self._file_path.exists():
            return []
        with self._file_path.open("r", encoding="utf-8") as file_obj:
            data = json.load(file_obj)
        if isinstance(data, list):
            return data
        return []

    def _write_file_records(self, records: List[Dict[str, Any]]) -> None:
        self._file_path.parent.mkdir(parents=True, exist_ok=True)
        with self._file_path.open("w", encoding="utf-8") as file_obj:
            json.dump(records, file_obj, indent=2)

    def _upsert_memory(self, record: Dict[str, Any]) -> None:
        request_id = record.get("request_id")
        self._memory_records = [r for r in self._memory_records if r.get("request_id") != request_id]
        self._memory_records.append(record)
        self._memory_records.sort(key=lambda r: r.get("created_at", ""), reverse=True)

    def create_request(self, record: Dict[str, Any]) -> Tuple[Dict[str, Any], str, str, List[str]]:
        warnings: List[str] = []

        collection, mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                collection.replace_one({"request_id": record["request_id"]}, record, upsert=True)
                return record, "mongodb", "persisted", warnings
            except Exception as exc:  # pragma: no cover - runtime behavior
                warnings.append(f"MongoDB write failed: {exc}")
                logger.warning("Review request storage fallback after MongoDB write failure: %s", exc)
        elif mongo_err:
            warnings.append(f"MongoDB unavailable: {mongo_err}")

        try:
            with self._lock:
                records = self._read_file_records()
                records = [r for r in records if r.get("request_id") != record.get("request_id")]
                records.append(record)
                records.sort(key=lambda r: r.get("created_at", ""), reverse=True)
                self._write_file_records(records)
            self._upsert_memory(record)
            if warnings:
                return record, "file", "persisted_with_fallback", warnings
            return record, "file", "persisted", warnings
        except Exception as exc:  # pragma: no cover - runtime behavior
            warnings.append(f"File persistence failed: {exc}")
            logger.warning("Review request storage fallback after file write failure: %s", exc)

        self._upsert_memory(record)
        return record, "memory", "in_memory_only", warnings

    def get_request(self, request_id: str) -> Tuple[Optional[Dict[str, Any]], str, str, List[str]]:
        warnings: List[str] = []

        collection, mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                doc = collection.find_one({"request_id": request_id}, {"_id": 0})
                if doc:
                    return doc, "mongodb", "retrieved", warnings
                return None, "mongodb", "missing", warnings
            except Exception as exc:  # pragma: no cover - runtime behavior
                warnings.append(f"MongoDB read failed: {exc}")
                logger.warning("Review request get fallback after MongoDB read failure: %s", exc)
        elif mongo_err:
            warnings.append(f"MongoDB unavailable: {mongo_err}")

        try:
            with self._lock:
                records = self._read_file_records()
            doc = next((r for r in records if r.get("request_id") == request_id), None)
            if doc:
                return doc, "file", "retrieved_with_fallback" if warnings else "retrieved", warnings
        except Exception as exc:  # pragma: no cover - runtime behavior
            warnings.append(f"File read failed: {exc}")
            logger.warning("Review request get fallback to memory after file read failure: %s", exc)

        doc = next((r for r in self._memory_records if r.get("request_id") == request_id), None)
        if doc:
            return doc, "memory", "retrieved_in_memory", warnings
        return None, "memory", "missing", warnings

    def list_requests(
        self,
        *,
        tenant_id: Optional[str] = None,
        plant_id: Optional[str] = None,
        status: Optional[str] = None,
        limit: int = 50,
    ) -> Tuple[List[Dict[str, Any]], str, str, List[str]]:
        warnings: List[str] = []

        def _filter_rows(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
            out = rows
            if tenant_id:
                out = [r for r in out if str(r.get("tenant_id", "")).strip() == tenant_id]
            if plant_id:
                out = [r for r in out if str(r.get("plant_id", "")).strip() == plant_id]
            if status:
                out = [r for r in out if str(r.get("status", "")).strip() == status]
            out.sort(key=lambda r: str(r.get("created_at", "")), reverse=True)
            return out[: max(1, int(limit))]

        collection, mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                query: Dict[str, Any] = {}
                if tenant_id:
                    query["tenant_id"] = tenant_id
                if plant_id:
                    query["plant_id"] = plant_id
                if status:
                    query["status"] = status
                docs = list(collection.find(query, {"_id": 0}).sort("created_at", -1).limit(max(1, int(limit))))
                return docs, "mongodb", "retrieved", warnings
            except Exception as exc:  # pragma: no cover - runtime behavior
                warnings.append(f"MongoDB list failed: {exc}")
                logger.warning("Review request list fallback after MongoDB read failure: %s", exc)
        elif mongo_err:
            warnings.append(f"MongoDB unavailable: {mongo_err}")

        try:
            with self._lock:
                records = self._read_file_records()
            filtered = _filter_rows(records)
            return filtered, "file", "retrieved_with_fallback" if warnings else "retrieved", warnings
        except Exception as exc:  # pragma: no cover - runtime behavior
            warnings.append(f"File list failed: {exc}")
            logger.warning("Review request list fallback to memory after file read failure: %s", exc)

        filtered = _filter_rows(self._memory_records)
        return filtered, "memory", "retrieved_in_memory", warnings

    def upsert_request(self, record: Dict[str, Any]) -> Tuple[Dict[str, Any], str, str, List[str]]:
        return self.create_request(record)

    def delete_request(self, request_id: str) -> Tuple[bool, str, str, List[str]]:
        warnings: List[str] = []

        collection, mongo_err = self._get_mongo_collection()
        if collection is not None:
            try:
                result = collection.delete_one({"request_id": request_id})
                if result.deleted_count > 0:
                    return True, "mongodb", "deleted", warnings
                return False, "mongodb", "missing", warnings
            except Exception as exc:  # pragma: no cover - runtime behavior
                warnings.append(f"MongoDB delete failed: {exc}")
                logger.warning("Review request delete fallback after MongoDB failure: %s", exc)
        elif mongo_err:
            warnings.append(f"MongoDB unavailable: {mongo_err}")

        try:
            with self._lock:
                records = self._read_file_records()
                next_records = [r for r in records if r.get("request_id") != request_id]
                deleted = len(next_records) != len(records)
                if deleted:
                    self._write_file_records(next_records)
            self._memory_records = [r for r in self._memory_records if r.get("request_id") != request_id]
            return deleted, "file", "deleted_with_fallback" if warnings and deleted else ("deleted" if deleted else "missing"), warnings
        except Exception as exc:  # pragma: no cover - runtime behavior
            warnings.append(f"File delete failed: {exc}")
            logger.warning("Review request delete fallback to memory after file delete failure: %s", exc)

        before = len(self._memory_records)
        self._memory_records = [r for r in self._memory_records if r.get("request_id") != request_id]
        deleted = len(self._memory_records) != before
        return deleted, "memory", "deleted_in_memory" if deleted else "missing", warnings
