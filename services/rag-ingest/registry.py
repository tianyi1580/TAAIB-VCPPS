"""
Document registry.

`rag_documents` holds one record per document version, `knowledge_cards` its chunks and
`rag_ingest_jobs` one record per run. MongoDB is the system of record; Qdrant only
indexes active cards.
"""

from __future__ import annotations

import copy
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from models import SourceDocument

CLOSED = {"superseded", "retired"}
IN_PROGRESS = {"registered", "parsing", "parsed", "indexing"}

_FLOW = {
    "registered": {"parsing", "unsupported"},
    "parsing": {"parsed", "failed", "registered"},
    "parsed": {"indexing", "failed", "registered"},
    "indexing": {"indexed", "failed", "registered"},
    "indexed": set(),
    "failed": {"registered"},
    "unsupported": set(),
}
# On top of the forward flow above:
# - A version can be superseded (its slot got new content) or retired (its slot
#   disappeared) from any open state, not only from `indexed`.
# - A version left in progress by a crashed run restarts from `registered`.
# - `parsed -> failed` covers a document that yields no chunks.
# - IDs are content-derived, so a slot that gets an old file back, or a removed slot
#   that returns, reopens the closed version: `superseded/retired -> registered`.
TRANSITIONS = {state: allowed | CLOSED for state, allowed in _FLOW.items()}
TRANSITIONS.update({state: {"registered"} for state in CLOSED})


class InvalidTransition(Exception):
    pass


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def check_transition(current: str, new: str) -> None:
    if new not in TRANSITIONS.get(current, set()):
        raise InvalidTransition(f"document status {current} -> {new} is not allowed")


def transition(store: Any, document: Dict[str, Any], new_status: str, now: datetime, **fields: Any) -> None:
    check_transition(document["status"], new_status)
    update = {"status": new_status, "updated_at": now, **fields}
    store.update_document(document["_id"], update)
    document.update(update)


def new_document(source: SourceDocument, document_id: str, content_sha256: str, job_id: str, now: datetime) -> Dict[str, Any]:
    return {
        "_id": document_id,
        "tenant_id": source.tenant_id,
        "vcpps_id": source.vcpps_id,
        "aas_shell_id": source.aas_shell_id,
        "site_id": source.site_id,
        "plant_id": source.plant_id,
        "submodel_id": source.submodel_id,
        "submodel_kind": source.submodel_kind,
        "id_short": source.id_short,
        "sku_id": source.sku_id,
        "doc_type": source.doc_type,
        "filename": source.filename,
        "mime_type": source.mime_type,
        "size_bytes": len(source.data),
        "content_sha256": content_sha256,
        "basyx_meta": dict(source.basyx_meta),
        "source_system": source.source_system,
        "status": "registered",
        "failure": None,
        "approval_status": "pending",
        "approved_by": None,
        "approved_by_name": None,
        "approved_by_role": None,
        "approved_at": None,
        "approval_source": None,
        "confidentiality": "internal",
        "page_count": None,
        "chunk_count": None,
        "parser": None,
        "embedding_model": None,
        "supersedes": None,
        "superseded_by": None,
        "registered_at": now,
        "indexed_at": None,
        "updated_at": now,
        "ingest_job_id": job_id,
    }


class MemoryStore:
    """In-memory store for tests. Same interface as `MongoStore`."""

    def __init__(self) -> None:
        self.documents: Dict[str, Dict[str, Any]] = {}
        self.cards: Dict[str, Dict[str, Any]] = {}
        self.jobs: Dict[str, Dict[str, Any]] = {}

    def get_document(self, document_id: str) -> Optional[Dict[str, Any]]:
        document = self.documents.get(document_id)
        return copy.deepcopy(document) if document else None

    def insert_document(self, document: Dict[str, Any]) -> None:
        self.documents[document["_id"]] = copy.deepcopy(document)

    def update_document(self, document_id: str, fields: Dict[str, Any]) -> None:
        self.documents[document_id].update(copy.deepcopy(fields))

    def documents_for_vcpps(self, vcpps_id: str, tenant_id: Optional[str] = None) -> List[Dict[str, Any]]:
        found = [
            copy.deepcopy(d) for d in self.documents.values()
            if d["vcpps_id"] == vcpps_id and (tenant_id is None or d["tenant_id"] == tenant_id)
        ]
        return sorted(found, key=lambda d: (d["registered_at"], d["_id"]))

    def open_versions_for_slot(self, tenant_id: str, vcpps_id: str, submodel_id: str, id_short: str) -> List[Dict[str, Any]]:
        return [
            d for d in self.documents_for_vcpps(vcpps_id, tenant_id)
            if d["submodel_id"] == submodel_id and d["id_short"] == id_short and d["status"] not in CLOSED
        ]

    def replace_cards(self, document_id: str, cards: List[Dict[str, Any]]) -> None:
        self.delete_cards(document_id)
        for card in cards:
            self.cards[card["_id"]] = copy.deepcopy(card)

    def delete_cards(self, document_id: str) -> None:
        for card_id in [k for k, c in self.cards.items() if c["doc_id"] == document_id]:
            del self.cards[card_id]

    def update_cards(self, document_id: str, fields: Dict[str, Any]) -> None:
        for card in self.cards.values():
            if card["doc_id"] == document_id:
                card.update(copy.deepcopy(fields))

    def cards_for_doc(self, document_id: str) -> List[Dict[str, Any]]:
        found = [copy.deepcopy(c) for c in self.cards.values() if c["doc_id"] == document_id]
        return sorted(found, key=lambda c: c["chunk_index"])

    def insert_job(self, job: Dict[str, Any]) -> None:
        self.jobs[job["_id"]] = copy.deepcopy(job)

    def update_job(self, job_id: str, fields: Dict[str, Any]) -> None:
        self.jobs[job_id].update(copy.deepcopy(fields))


class OverlayStore(MemoryStore):
    """Read-through view used by `sync --dry-run`: writes stay in memory, the base store is never changed."""

    def __init__(self, base: Any) -> None:
        super().__init__()
        self.base = base

    def get_document(self, document_id: str) -> Optional[Dict[str, Any]]:
        if document_id in self.documents:
            return super().get_document(document_id)
        return self.base.get_document(document_id)

    def update_document(self, document_id: str, fields: Dict[str, Any]) -> None:
        if document_id not in self.documents:
            self.documents[document_id] = self.base.get_document(document_id)
        super().update_document(document_id, fields)

    def documents_for_vcpps(self, vcpps_id: str, tenant_id: Optional[str] = None) -> List[Dict[str, Any]]:
        merged = {d["_id"]: d for d in self.base.documents_for_vcpps(vcpps_id, tenant_id)}
        merged.update({d["_id"]: d for d in super().documents_for_vcpps(vcpps_id, tenant_id)})
        return sorted(merged.values(), key=lambda d: (d["registered_at"], d["_id"]))


class MongoStore:
    """pymongo implementation of the store interface."""

    def __init__(self, uri: str, db_name: str) -> None:
        if db_name.casefold() == "vcpps":
            raise ValueError("Document data must remain outside vcpps")
        from pymongo import MongoClient  # imported lazily so unit tests run without pymongo

        self._client = MongoClient(uri, serverSelectionTimeoutMS=5000, tz_aware=True)
        db = self._client[db_name]
        self._documents = db["rag_documents"]
        self._cards = db["knowledge_cards"]
        self._jobs = db["rag_ingest_jobs"]

    def ping(self) -> None:
        self._client.admin.command("ping")

    def ensure_indexes(self) -> None:
        self._documents.create_index([("tenant_id", 1), ("vcpps_id", 1), ("status", 1)])
        self._documents.create_index([("tenant_id", 1), ("vcpps_id", 1), ("submodel_id", 1), ("id_short", 1), ("status", 1)])
        self._documents.create_index(
            [("content_sha256", 1), ("tenant_id", 1), ("vcpps_id", 1), ("submodel_id", 1), ("id_short", 1)], unique=True
        )
        self._cards.create_index([("tenant_id", 1), ("vcpps_id", 1), ("status", 1), ("approval_status", 1)])
        self._cards.create_index([("doc_id", 1), ("chunk_index", 1)])

    def get_document(self, document_id: str) -> Optional[Dict[str, Any]]:
        return self._documents.find_one({"_id": document_id})

    def insert_document(self, document: Dict[str, Any]) -> None:
        self._documents.insert_one(dict(document))

    def update_document(self, document_id: str, fields: Dict[str, Any]) -> None:
        self._documents.update_one({"_id": document_id}, {"$set": fields})

    def documents_for_vcpps(self, vcpps_id: str, tenant_id: Optional[str] = None) -> List[Dict[str, Any]]:
        query: Dict[str, Any] = {"vcpps_id": vcpps_id}
        if tenant_id is not None:
            query["tenant_id"] = tenant_id
        return list(self._documents.find(query).sort([("registered_at", 1), ("_id", 1)]))

    def open_versions_for_slot(self, tenant_id: str, vcpps_id: str, submodel_id: str, id_short: str) -> List[Dict[str, Any]]:
        return list(self._documents.find({
            "tenant_id": tenant_id,
            "vcpps_id": vcpps_id,
            "submodel_id": submodel_id,
            "id_short": id_short,
            "status": {"$nin": sorted(CLOSED)},
        }))

    def replace_cards(self, document_id: str, cards: List[Dict[str, Any]]) -> None:
        self._cards.delete_many({"doc_id": document_id})
        if cards:
            self._cards.insert_many([dict(card) for card in cards])

    def delete_cards(self, document_id: str) -> None:
        self._cards.delete_many({"doc_id": document_id})

    def update_cards(self, document_id: str, fields: Dict[str, Any]) -> None:
        self._cards.update_many({"doc_id": document_id}, {"$set": fields})

    def cards_for_doc(self, document_id: str) -> List[Dict[str, Any]]:
        return list(self._cards.find({"doc_id": document_id}).sort("chunk_index", 1))

    def insert_job(self, job: Dict[str, Any]) -> None:
        self._jobs.insert_one(dict(job))

    def update_job(self, job_id: str, fields: Dict[str, Any]) -> None:
        self._jobs.update_one({"_id": job_id}, {"$set": fields})
