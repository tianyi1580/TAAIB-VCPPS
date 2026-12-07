"""DOC-03: scoped Qdrant index lookup with authoritative MongoDB re-checks.

Only the trusted internal ws-b/orchestration boundary may call this repository.
Scope filtering is not a substitute for host membership authorization (L-01).
"""
from __future__ import annotations

import json
import logging
import math
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any

try:
    from .helpers import KnowledgeRepository, RetrievalError
except ImportError:
    from helpers import KnowledgeRepository, RetrievalError

logger = logging.getLogger(__name__)
NARROWING = {"id_short", "submodel_kind", "sku_id", "doc_type"}
APPROVER_ROLE = "Admin"
_PENDING = {"approval_status": "pending", "approved_by": None, "approved_by_name": None,
            "approved_by_role": None, "approved_at": None, "approval_source": None}


class ScopeError(RetrievalError):
    code = "CONTEXT_UNRESOLVED"
    status_code = 400


class NotPlatformDocument(RetrievalError):
    """The document's approval is not recorded in the vCPPS platform (for example an ERP document)."""
    code = "DOCUMENT_NOT_PLATFORM"
    status_code = 409


class RepositoryUnavailable(RetrievalError):
    code = "R_UNAVAILABLE"
    status_code = 503


@dataclass(frozen=True)
class Settings:
    mongo_uri: str = "mongodb://localhost:27017"
    mongo_db: str = "plant_knowledge"
    qdrant_url: str = "http://qdrant:6333"
    collection: str = "rag_chunks__bge_small_en_v1_5__384"
    embeddings_url: str = "http://embeddings:8080"
    dim: int = 384
    top_k: int = 5
    min_score: float = 0.35
    timeout: float = 5.0

    def __post_init__(self):
        if self.mongo_db.casefold() == "vcpps":
            raise ValueError("Document data must remain outside vcpps")
        # Every retrieved passage goes into the answer prompt, and the answer model accepts
        # roughly 25k tokens; 20 passages of at most 480 tokens stay well inside that.
        if self.dim != 384 or not 1 <= self.top_k <= 20:
            raise ValueError("document search requires 384 dimensions and RAG_TOP_K in 1..20")
        if not math.isfinite(self.min_score) or not -1 <= self.min_score <= 1:
            raise ValueError("RAG_MIN_SCORE must be finite and in -1..1")
        if not math.isfinite(self.timeout) or self.timeout <= 0:
            raise ValueError("RAG_HTTP_TIMEOUT_SECONDS must be positive")

    @classmethod
    def from_env(cls):
        return cls(
            mongo_uri=os.getenv("MONGO_URI", cls.mongo_uri),
            mongo_db=os.getenv("MONGO_DB_NAME", cls.mongo_db),
            qdrant_url=os.getenv("QDRANT_URL", cls.qdrant_url).rstrip("/"),
            collection=os.getenv("QDRANT_COLLECTION", cls.collection),
            embeddings_url=os.getenv("EMBEDDINGS_URL", cls.embeddings_url).rstrip("/"),
            top_k=int(os.getenv("RAG_TOP_K", "5")),
            min_score=float(os.getenv("RAG_MIN_SCORE", "0.35")),
            timeout=float(os.getenv("RAG_HTTP_TIMEOUT_SECONDS", "5")),
        )


def scoped_filter(context, filters=None):
    """No defaults, caller-supplied operators, or lifecycle overrides."""
    if not isinstance(context, dict):
        raise ScopeError("tenant_id and vcpps_id are required")
    scope = {}
    for key in ("tenant_id", "vcpps_id"):
        value = context.get(key)
        if not isinstance(value, str) or not value.strip() or value in {"DEFAULT", "PLANT_DEFAULT"}:
            raise ScopeError("tenant_id and vcpps_id must be explicit non-empty strings")
        scope[key] = value
    if context.get("aas_shell_id") is not None:
        value = context["aas_shell_id"]
        if not isinstance(value, str) or not value.strip():
            raise ScopeError("aas_shell_id must be a non-empty string")
        scope["aas_shell_id"] = value
    if filters is None:
        filters = {}
    if not isinstance(filters, dict) or set(filters) - NARROWING:
        raise ScopeError("Unsupported document filter")
    for key, value in filters.items():
        if not isinstance(value, str) or not value.strip():
            raise ScopeError("Document filters must be non-empty strings")
        scope[key] = value
    return {**scope, "status": "active", "approval_status": "approved"}


def qdrant_filter(scope):
    return {"must": [{"key": key, "match": {"value": value}} for key, value in scope.items()]}


def http_json(method, url, body, timeout):
    data = json.dumps(body, allow_nan=False).encode() if body is not None else None
    request = urllib.request.Request(url, data=data, method=method,
                                     headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except (urllib.error.URLError, OSError, ValueError) as exc:
        # Do not echo endpoints, credentials, response bodies or document text.
        raise RepositoryUnavailable("RAG dependency request failed") from exc


MAX_DOCUMENTS = 500


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


def platform_approval_fields(approval):
    """Register fields for the platform's answer; same rule as the ingestion sync.

    Approved only when the flag is true and the platform names an Admin approver; anything
    else is pending, so the document stays out of search.
    """
    if not isinstance(approval, dict):
        raise ScopeError("approval must be an object")
    text = {k: approval.get(k).strip() if isinstance(approval.get(k), str) else ""
            for k in ("approverRole", "approverUserId", "approverName", "approvedAt")}
    if approval.get("approvedForAi") is True and text["approverRole"] == APPROVER_ROLE and text["approverUserId"]:
        return {"approval_status": "approved", "approved_by": text["approverUserId"],
                "approved_by_name": text["approverName"] or None, "approved_by_role": APPROVER_ROLE,
                "approved_at": text["approvedAt"] or None, "approval_source": "platform"}
    return dict(_PENDING)


def document_summary(doc):
    """Fields safe to show in the document list. No text, hashes, storage paths or uploader.

    The approver is included: who approved a document for AI use is part of the audit trail.
    """
    meta = doc.get("basyx_meta") if isinstance(doc.get("basyx_meta"), dict) else {}
    failure = doc.get("failure") if isinstance(doc.get("failure"), dict) else {}
    parser = doc.get("parser") if isinstance(doc.get("parser"), dict) else {}
    status, approval = doc.get("status"), doc.get("approval_status")
    return {
        "doc_id": doc.get("_id"),
        "title": meta.get("doc_title") or doc.get("doc_title") or doc.get("filename"),
        "filename": doc.get("filename"),
        "doc_type": doc.get("doc_type"),
        "doc_version": meta.get("doc_version") or doc.get("doc_version"),
        "effective_date": meta.get("effective_date"),
        "mime_type": doc.get("mime_type"),
        "size_bytes": doc.get("size_bytes"),
        "page_count": doc.get("page_count"),
        "chunk_count": doc.get("chunk_count"),
        "status": status,
        "approval_status": approval,
        "approved_by": doc.get("approved_by") if approval == "approved" else None,
        "approved_by_name": doc.get("approved_by_name") if approval == "approved" else None,
        "approved_by_role": doc.get("approved_by_role") if approval == "approved" else None,
        "approved_at": _iso(doc.get("approved_at")) if approval == "approved" else None,
        "approval_source": doc.get("approval_source") if approval == "approved" else None,
        "source_system": doc.get("source_system") or "vcpps",
        "failure_code": failure.get("code"),
        "ocr": bool(parser.get("ocr")),  # the text was read from page images, so it can contain reading errors
        "searchable": status == "indexed" and approval == "approved",
        "registered_at": _iso(doc.get("registered_at")),
        "indexed_at": _iso(doc.get("indexed_at")),
        "updated_at": _iso(doc.get("updated_at")),
    }


class QdrantMongoRepository(KnowledgeRepository):
    def __init__(self, settings=None, *, db=None, request=http_json):
        self.settings = settings or Settings.from_env()
        self.request = request
        self._client = None
        if db is None:
            from pymongo import MongoClient
            self._client = MongoClient(self.settings.mongo_uri, connect=False,
                                      serverSelectionTimeoutMS=5000, socketTimeoutMS=5000,
                                      connectTimeoutMS=5000, tz_aware=True)
            db = self._client[self.settings.mongo_db]
        self.db = db
        self.cards = db["knowledge_cards"]
        self.documents = db["rag_documents"]

    def close(self):
        if self._client is not None:
            self._client.close()

    def _qpath(self, suffix=""):
        return self.settings.qdrant_url + "/collections/" + urllib.parse.quote(self.settings.collection, safe="") + suffix

    def _request(self, method, url, body=None):
        try:
            return self.request(method, url, body, self.settings.timeout)
        except RepositoryUnavailable:
            raise
        except Exception as exc:
            raise RepositoryUnavailable("RAG dependency request failed") from exc

    def _read_cards(self, ids, scope):
        """Query AND validate cards and parent state; stale index hits never win."""
        try:
            records = list(self.cards.find({"_id": {"$in": ids}, **scope}))
            parent_scope = {k: v for k, v in scope.items() if k != "status"}
            parent_scope["status"] = "indexed"
            doc_ids = list({c.get("doc_id") for c in records if isinstance(c.get("doc_id"), str)})
            parents = {d["_id"]: d for d in self.documents.find({"_id": {"$in": doc_ids}, **parent_scope})}
            valid = {}
            for card in records:
                if card.get("_id") not in ids or any(card.get(k) != v for k, v in scope.items()):
                    continue
                parent = parents.get(card.get("doc_id"))
                if parent and all(parent.get(k) == v for k, v in parent_scope.items()):
                    # Origin and content identity come from the Mongo document SoR,
                    # never from stale index/card payloads or request parameters.
                    origin = parent.get("source_system", "vcpps")
                    version = (parent.get("basyx_meta") or {}).get("doc_version", parent.get("doc_version"))
                    valid[card["_id"]] = {**card,
                        "source_system": origin,
                        "content_sha256": parent.get("content_sha256"),
                        "doc_version": version if origin != "vcpps" else version or card.get("doc_version")}
            missing = len(set(ids) - set(valid))
            if missing:
                logger.error("SECURITY_FILTER_MISMATCH: dropped %d unavailable or ineligible cards", missing)
            return valid
        except Exception as exc:
            raise RepositoryUnavailable("RAG document store unavailable") from exc

    def get_cards(self, chunk_ids, context):
        scope = scoped_filter(context)
        if not isinstance(chunk_ids, list) or len(chunk_ids) > 100 or any(
            not isinstance(i, str) or not i.strip() for i in chunk_ids
        ):
            raise ScopeError("chunk_ids must contain at most 100 non-empty strings")
        ids = list(dict.fromkeys(chunk_ids))
        if not ids:
            return []
        valid = self._read_cards(ids, scope)
        return [valid[i] for i in ids if i in valid]

    def search(self, query, context, filters=None, top_k=None):
        start = time.perf_counter()
        scope = scoped_filter(context, filters)
        limit = self.settings.top_k if top_k is None else top_k
        if not isinstance(query, str) or not query.strip() or len(query) > 16000:
            raise ScopeError("query must contain 1..16000 characters")
        if type(limit) is not int or not 1 <= limit <= 100:
            raise ScopeError("top_k must be an integer in 1..100")
        embedded = self._request("POST", self.settings.embeddings_url + "/embed",
                                 {"texts": [query], "kind": "query"})
        try:
            vectors = embedded["vectors"]
            vector = vectors[0]
            if embedded["dim"] != self.settings.dim or len(vectors) != 1 or len(vector) != self.settings.dim:
                raise ValueError()
            if any(type(v) not in (int, float) or not math.isfinite(v) for v in vector):
                raise ValueError()
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise RepositoryUnavailable("Invalid embedding response") from exc
        response = self._request("POST", self._qpath("/points/search"), {
            "vector": vector, "filter": qdrant_filter(scope), "limit": limit,
            "score_threshold": self.settings.min_score, "with_payload": False, "with_vector": False,
        })
        try:
            hits = response["result"]
            if not isinstance(hits, list):
                raise ValueError()
            scores = {}
            for hit in hits[:limit]:
                score = hit["score"]
                if not isinstance(hit["id"], str) or type(score) not in (int, float) or not math.isfinite(score):
                    raise ValueError()
                if score >= self.settings.min_score:
                    scores.setdefault(hit["id"], score)
        except (KeyError, TypeError, ValueError) as exc:
            raise RepositoryUnavailable("Invalid vector search response") from exc
        valid = self._read_cards(list(scores), scope) if scores else {}
        doc_scope = {k: v for k, v in scope.items() if k not in {"status", "approval_status"}}
        try:
            indexed = self.documents.count_documents({**doc_scope, "status": "indexed"})
            approved = self.documents.count_documents({**doc_scope, "status": "indexed", "approval_status": "approved"})
            incomplete = max(0, indexed - approved) + self.documents.count_documents({
                **doc_scope, "status": {"$in": ["registered", "parsing", "parsed", "indexing", "failed", "unsupported"]},
            })
        except Exception as exc:
            raise RepositoryUnavailable("RAG document store unavailable") from exc
        return {
            "results": [{"chunk_id": i, "doc_id": valid[i]["doc_id"], "score": score, "card": valid[i]}
                        for i, score in scores.items() if i in valid],
            "searched_scope": {"tenant_id": scope["tenant_id"], "vcpps_id": scope["vcpps_id"],
                               "filters": scope, "indexed_documents": indexed, "approved_documents": approved,
                               "incomplete_documents": incomplete},
            "latency_ms": round((time.perf_counter() - start) * 1000, 2),
        }

    def list_documents(self, context):
        """Document register for one tenant and vCPPS, every lifecycle state, newest first."""
        scope = scoped_filter(context)
        doc_scope = {k: v for k, v in scope.items() if k not in {"status", "approval_status"}}
        try:
            rows = [d for d in self.documents.find(doc_scope)
                    if all(d.get(k) == v for k, v in doc_scope.items())]
        except Exception as exc:
            raise RepositoryUnavailable("RAG document store unavailable") from exc
        rows.sort(key=lambda d: str(d.get("registered_at") or ""), reverse=True)
        return [document_summary(d) for d in rows[:MAX_DOCUMENTS]]

    def get_document(self, doc_id, context):
        """One document record in scope, or None. The caller decides what may be served."""
        scope = scoped_filter(context)
        if not isinstance(doc_id, str) or not doc_id.strip() or len(doc_id) > 200:
            raise ScopeError("doc_id must be a non-empty string")
        doc_scope = {k: v for k, v in scope.items() if k not in {"status", "approval_status"}}
        try:
            row = self.documents.find_one({"_id": doc_id, **doc_scope})
        except Exception as exc:
            raise RepositoryUnavailable("RAG document store unavailable") from exc
        if not row or row.get("_id") != doc_id or any(row.get(k) != v for k, v in doc_scope.items()):
            return None
        return row

    def document_slot(self, doc_id, context):
        """Where the platform keeps this document, for writing its approval back; None if out of scope."""
        row = self.get_document(doc_id, context)
        if row is None:
            return None
        return {"doc_id": row["_id"], "source_system": row.get("source_system") or "vcpps",
                "submodel_kind": row.get("submodel_kind"), "id_short": row.get("id_short"),
                "sku_id": row.get("sku_id"), "status": row.get("status")}

    def _set_index_approval(self, doc_id, status):
        self._request("POST", self._qpath("/points/payload") + "?wait=true",
                      {"payload": {"approval_status": status},
                       "filter": {"must": [{"key": "doc_id", "match": {"value": doc_id}}]}})

    def mirror_platform_approval(self, doc_id, context, approval, now):
        """Mirror the platform's recorded answer onto the register, the cards and the index.

        An approval updates the index first: until the register says approved, the card
        re-check keeps the document out of search. A withdrawal updates the register and the
        cards first, so the document leaves search even if the index cannot be updated; the
        stale index entry is then dropped by the re-check. Returns (summary, index_updated).
        """
        wanted = platform_approval_fields(approval)
        row = self.get_document(doc_id, context)
        if row is None:
            return None, False
        if (row.get("source_system") or "vcpps") != "vcpps":
            raise NotPlatformDocument("Approval of this document is not recorded in the vCPPS platform")
        approved = wanted["approval_status"] == "approved"
        index_updated = True
        if approved:
            self._set_index_approval(doc_id, "approved")
        try:
            self.cards.update_many({"doc_id": doc_id}, {"$set": {"approval_status": wanted["approval_status"]}})
            self.documents.update_one({"_id": doc_id}, {"$set": {**wanted, "updated_at": now}})
        except Exception as exc:
            raise RepositoryUnavailable("RAG document store unavailable") from exc
        if not approved:
            try:
                self._set_index_approval(doc_id, "pending")
            except RepositoryUnavailable:
                index_updated = False
                logger.warning("approval withdrawn for %s; index payload not updated, re-check excludes it", doc_id)
        return document_summary(self.get_document(doc_id, context)), index_updated

    def semantic_search(self, query, filters, limit):
        # Legacy /rag/query already sends the selected vCPPS in plant_id (api §6).
        # Do not change the public camelCase request or translate it into a physical plant filter.
        filters = filters or {}
        context = {"tenant_id": filters.get("tenant_id"),
                   "vcpps_id": filters.get("vcpps_id") or filters.get("plant_id")}
        if filters.get("aas_shell_id") is not None:
            context["aas_shell_id"] = filters["aas_shell_id"]
        narrow = {k: filters[k] for k in NARROWING if k in filters}
        result = self.search(query, context, narrow, limit)
        # This inherited path has no ERP governance binding. It cannot turn a
        # locally approved ERP document into AI-eligible evidence.
        return [self._legacy_card(row["card"]) for row in result["results"]
                if row["card"].get("source_system") == "vcpps"]

    @staticmethod
    def _legacy_card(card):
        return {**card, "card_id": card["_id"], "title": card["doc_title"], "content": card["text"],
                "metadata": {"title": card["doc_title"], "approval_status": card["approval_status"],
                             "plant": card["vcpps_id"], "tenant_id": card["tenant_id"],
                             "plant_id": card["vcpps_id"], "doc_id": card["doc_id"],
                             "version": card.get("doc_version"), "locations": card.get("locations", [])}}

    def get_by_asset(self, asset_id, doc_type):
        # The inherited signature contains no tenant/vCPPS. Never perform an unscoped read.
        raise ScopeError("Asset-only retrieval requires an authorized tenant/vCPPS search context")

    def get_by_incident(self, pattern, filters):
        return self.semantic_search(pattern, filters, self.settings.top_k)

    def readiness(self):
        result = {"qdrant": "down", "embeddings": "down", "collection": "missing", "mongo": "down"}
        try:
            self.db.command("ping")
            result["mongo"] = "ok"
        except Exception:
            pass
        try:
            self._request("GET", self.settings.qdrant_url + "/collections")
            result["qdrant"] = "ok"
        except RepositoryUnavailable:
            pass
        try:
            info = self._request("GET", self._qpath())
            if info["result"]["config"]["params"]["vectors"]["size"] == self.settings.dim:
                result["collection"] = self.settings.collection
        except (RepositoryUnavailable, KeyError, TypeError):
            pass
        try:
            health = self._request("GET", self.settings.embeddings_url + "/health")
            if health.get("dim") == self.settings.dim and health.get("status") in {"ok", "healthy"}:
                result["embeddings"] = "ok"
        except (RepositoryUnavailable, AttributeError):
            pass
        return result
