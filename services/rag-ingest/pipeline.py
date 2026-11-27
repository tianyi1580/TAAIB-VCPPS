"""
`sync`: register, parse, chunk, embed and index one vCPPS's documents.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional, Set, Tuple

import ids
from config import ConfigError
from chunker import chunk_document, embed_text
from embed_client import EmbeddingsError
from indexer import QdrantError, point_payload
from models import Chunk, ParsedDocument, ParseFailure, SourceApproval, SourceDocument
from parser_odl import is_pdf
from registry import CLOSED, IN_PROGRESS, OverlayStore, new_document, transition, utc_now

COUNT_KEYS = ("listed", "skipped_unchanged", "registered", "indexed", "failed", "unsupported", "superseded", "retired",
              "approval_updated")
# The same bytes fail parsing the same way every time, so only transient failures are retried.
RETRY_STAGES = {"download", "embed", "index"}
APPROVAL_SOURCE_INGEST = "ingest_cli"
APPROVAL_SOURCE_PLATFORM = "platform"
# Only this platform role may approve a document for AI use.
APPROVER_ROLE = "Admin"
_PENDING = {"approval_status": "pending", "approved_by": None, "approved_by_name": None,
            "approved_by_role": None, "approved_at": None, "approval_source": None}
OCR_RETRY_CODES = {"PARSE_EMPTY", "OCR_ERROR"}


@dataclass
class SyncResult:
    job_id: str
    counts: Dict[str, int]
    errors: List[Dict[str, str]]
    documents: List[Dict[str, Any]]
    exit_code: int


class NullIndexer:
    """Stands in for Qdrant during --dry-run."""

    def upsert(self, points: List[Dict[str, Any]]) -> None:
        pass

    def delete_doc(self, doc_id: str) -> None:
        pass

    def set_approval(self, doc_id: str, approval: str) -> None:
        pass


def sync(
    sources: List[SourceDocument],
    *,
    tenant_id: str,
    vcpps_id: str,
    store: Any,
    parser: Any,
    counter: Any,
    embedder: Any,
    indexer: Any,
    max_file_bytes: int,
    started_by: str,
    approve_by: Optional[str] = None,
    dry_run: bool = False,
    clock: Callable[[], datetime] = utc_now,
) -> SyncResult:
    """Bring the registry, cards and index of one vCPPS in line with `sources`.

    With `dry_run`, every change goes to an in-memory overlay and nothing is embedded or
    indexed, so the result previews a real run without writing anything.
    """
    if dry_run:
        store, indexer, embedder = OverlayStore(store), NullIndexer(), None
    run = _SyncRun(store, parser, counter, embedder, indexer, max_file_bytes, clock, dry_run)
    return run.run(sources, tenant_id=tenant_id, vcpps_id=vcpps_id, started_by=started_by, approve_by=approve_by)


def card_record(document: Dict[str, Any], chunk: Chunk, now: datetime) -> Dict[str, Any]:
    meta = document.get("basyx_meta") or {}
    return {
        "_id": ids.chunk_id(document["_id"], chunk.chunk_index),
        "tenant_id": document["tenant_id"],
        "vcpps_id": document["vcpps_id"],
        "aas_shell_id": document["aas_shell_id"],
        "site_id": document.get("site_id"),
        "plant_id": document.get("plant_id"),
        "submodel_id": document["submodel_id"],
        "submodel_kind": document["submodel_kind"],
        "id_short": document["id_short"],
        "sku_id": document.get("sku_id"),
        "doc_type": document["doc_type"],
        "doc_id": document["_id"],
        "doc_title": meta.get("doc_title") or document["filename"],
        "doc_version": meta.get("doc_version"),
        "filename": document["filename"],
        "content_sha256": document["content_sha256"],
        "chunk_index": chunk.chunk_index,
        "text": chunk.text,
        "heading_path": chunk.heading_path,
        "element_types": chunk.element_types,
        "locations": chunk.locations,
        "token_count": chunk.token_count,
        "status": "indexing",
        "approval_status": document["approval_status"],
        "ingested_at": now,
        "embedding_model": None,
    }


class _SyncRun:
    def __init__(self, store, parser, counter, embedder, indexer, max_file_bytes, clock, dry_run) -> None:
        self.store = store
        self.parser = parser
        self.counter = counter
        self.embedder = embedder
        self.indexer = indexer
        self.max_file_bytes = max_file_bytes
        self.clock = clock
        self.dry_run = dry_run
        self.job_id = str(uuid.uuid4())
        self.counts = dict.fromkeys(COUNT_KEYS, 0)
        self.errors: List[Dict[str, str]] = []
        self.reports: Dict[str, Dict[str, Any]] = {}

    def run(self, sources, *, tenant_id, vcpps_id, started_by, approve_by) -> SyncResult:
        self.store.insert_job({
            "_id": self.job_id, "tenant_id": tenant_id, "vcpps_id": vcpps_id, "mode": "sync",
            "started_by": started_by, "started_at": self.clock(), "finished_at": None,
            "counts": dict(self.counts), "errors": [], "exit_code": None,
        })
        if approve_by and any(source.approval is not None for source in sources):
            raise ConfigError("this source reports the platform's approval; --approve cannot override it")
        listed_slots: Set[Tuple[str, str]] = set()
        to_parse: Dict[str, Tuple[SourceDocument, Dict[str, Any]]] = {}
        approvals: Dict[str, SourceApproval] = {}
        for source in sources:
            self.counts["listed"] += 1
            listed_slots.add(source.slot)
            document_id, document = self._register(source)
            if document is not None:
                to_parse[document["_id"]] = (source, document)
            if source.approval is not None:
                approvals[document_id] = source.approval

        self._parse_and_index(to_parse, approve_by)
        self._apply_platform_approvals(approvals)
        # An empty listing is more likely a source error than a vCPPS whose every
        # document was removed, so it retires nothing.
        if listed_slots:
            self._retire_removed(tenant_id, vcpps_id, listed_slots)

        failed = any(row["status"] == "failed" for row in self.reports.values())
        exit_code = 1 if failed or any(e["stage"] == "approval" for e in self.errors) else 0
        self.store.update_job(self.job_id, {
            "finished_at": self.clock(), "counts": dict(self.counts), "errors": list(self.errors), "exit_code": exit_code,
        })
        return SyncResult(self.job_id, dict(self.counts), list(self.errors), list(self.reports.values()), exit_code)

    def _register(self, source: SourceDocument) -> Tuple[str, Optional[Dict[str, Any]]]:
        """Record one listed file. Returns its ID, and the document if it still has to be parsed."""
        now = self.clock()
        sha = ids.sha256_hex(source.data)
        document_id = ids.doc_id(source.tenant_id, source.vcpps_id, source.submodel_id, source.id_short, sha)
        document = self.store.get_document(document_id)
        if document is not None and not _needs_work(document, retry_empty=getattr(self.parser, "ocr_enabled", False)):
            self.counts["skipped_unchanged"] += 1
            self._report(document)
            return document_id, None

        if document is None:
            document = new_document(source, document_id, sha, self.job_id, now)
            self.store.insert_document(document)
            self.counts["registered"] += 1
        else:  # a transient failure, a run that stopped half-way, or a closed version back in its slot
            self.indexer.delete_doc(document_id)
            self.store.delete_cards(document_id)
            if document["status"] != "registered":
                transition(self.store, document, "registered", now,
                           failure=None, superseded_by=None, ingest_job_id=self.job_id)

        self._supersede_older(document, now)
        if not is_pdf(source.data):
            transition(self.store, document, "unsupported", now)
            self.counts["unsupported"] += 1
            self._report(document)
            return document_id, None
        return document_id, document

    def _supersede_older(self, document: Dict[str, Any], now: datetime) -> None:
        """BaSyx keeps no history: new content in a slot supersedes the old version at once."""
        older_versions = self.store.open_versions_for_slot(
            document["tenant_id"], document["vcpps_id"], document["submodel_id"], document["id_short"]
        )
        for older in older_versions:
            if older["_id"] == document["_id"]:
                continue
            self._close(older, "superseded", now, superseded_by=document["_id"])
            self.counts["superseded"] += 1
            self.store.update_document(document["_id"], {"supersedes": older["_id"]})
            document["supersedes"] = older["_id"]

    def _parse_and_index(self, to_parse, approve_by: Optional[str]) -> None:
        now = self.clock()
        batch: Dict[str, bytes] = {}
        for document_id, (source, document) in to_parse.items():
            transition(self.store, document, "parsing", now)
            if len(source.data) > self.max_file_bytes:
                self._fail(document, "parse", "LIMIT_EXCEEDED", f"{len(source.data)} bytes, limit {self.max_file_bytes}")
            else:
                batch[document_id] = source.data

        results = self.parser.parse_batch(batch)  # one OpenDataLoader run for the whole batch
        for document_id in batch:
            _, document = to_parse[document_id]
            result = results.get(document_id) or ParseFailure("PARSE_ERROR", "the parser returned no result")
            if isinstance(result, ParseFailure):
                self._fail(document, "parse", result.code, result.message)
            else:
                self._index(document, result, approve_by)

    def _index(self, document: Dict[str, Any], parsed: ParsedDocument, approve_by: Optional[str]) -> None:
        now = self.clock()
        transition(self.store, document, "parsed", now, page_count=parsed.page_count, parser=self._parser_info(parsed))
        chunks = chunk_document(parsed.elements, self.counter)
        if not chunks:
            self._fail(document, "chunk", "PARSE_EMPTY", "the document produced no chunk")
            return
        if approve_by:
            # The command line cannot check the approver's role, so the role stays empty and the
            # record says the approval was given at ingestion, not in the platform.
            approval = {"approval_status": "approved", "approved_by": approve_by, "approved_by_role": None,
                        "approved_at": now, "approval_source": APPROVAL_SOURCE_INGEST}
            self.store.update_document(document["_id"], approval)
            document.update(approval)

        cards = [card_record(document, chunk, now) for chunk in chunks]
        self.store.replace_cards(document["_id"], cards)
        transition(self.store, document, "indexing", now, chunk_count=len(cards))

        model = None
        if not self.dry_run:
            texts = [embed_text(card["doc_title"], chunk) for card, chunk in zip(cards, chunks)]
            try:
                vectors, model = self.embedder.embed(texts, kind="passage")
            except EmbeddingsError as exc:
                self._abandon(document, "embed", "EMBED_ERROR", str(exc))
                return
            points = [
                {"id": card["_id"], "vector": vector, "payload": point_payload(card, chunk.page_start)}
                for card, chunk, vector in zip(cards, chunks, vectors)
            ]
            try:
                self.indexer.upsert(points)
            except QdrantError as exc:
                self._abandon(document, "index", "INDEX_ERROR", str(exc))
                return

        self.store.update_cards(document["_id"], {"status": "active", "embedding_model": model})
        transition(self.store, document, "indexed", now, indexed_at=now, embedding_model=model)
        self.counts["indexed"] += 1
        self._report(document)

    def _apply_platform_approvals(self, approvals: Dict[str, SourceApproval]) -> None:
        """Mirror the platform's approval onto each listed document, its cards and its points.

        The platform is the authority: an approval cleared there is cleared here, whatever
        approved the document before. An approval is accepted only from the Admin role with a
        named approver; anything else leaves the document pending, so it stays out of search.
        """
        for document_id, approval in approvals.items():
            document = self.store.get_document(document_id)
            if document is None or document["status"] in CLOSED:
                continue
            wanted = dict(_PENDING)
            if approval.approved and approval.approver_role == APPROVER_ROLE and approval.approver_user_id:
                wanted = {"approval_status": "approved", "approved_by": approval.approver_user_id,
                          "approved_by_name": approval.approver_name or None,
                          "approved_by_role": approval.approver_role, "approved_at": approval.approved_at or None,
                          "approval_source": APPROVAL_SOURCE_PLATFORM}
            if all(document.get(key) == value for key, value in wanted.items()):
                continue
            approving = wanted["approval_status"] == "approved"
            indexed = document["status"] == "indexed"
            # An approval updates the points first: if Qdrant fails, nothing changes and the next
            # sync retries. A withdrawal updates the register and cards first, so the document
            # leaves search even when Qdrant fails; search drops the stale point on its re-check.
            if approving and indexed and not self._set_index_approval(document_id, "approved"):
                continue
            self.store.update_cards(document_id, {"approval_status": wanted["approval_status"]})
            self.store.update_document(document_id, {**wanted, "updated_at": self.clock()})
            document.update(wanted)
            self.counts["approval_updated"] += 1
            if not approving and indexed:
                self._set_index_approval(document_id, wanted["approval_status"])
            self._report(document)

    def _set_index_approval(self, document_id: str, status: str) -> bool:
        try:
            self.indexer.set_approval(document_id, status)
            return True
        except QdrantError as exc:
            self.errors.append({"doc_id": document_id, "stage": "approval", "code": "INDEX_ERROR"})
            print(f"approval of {document_id} not written to the index: {exc}")
            return False

    def _retire_removed(self, tenant_id: str, vcpps_id: str, listed_slots: Set[Tuple[str, str]]) -> None:
        now = self.clock()
        for document in self.store.documents_for_vcpps(vcpps_id, tenant_id):
            if document["status"] in CLOSED or (document["submodel_id"], document["id_short"]) in listed_slots:
                continue
            self._close(document, "retired", now)
            self.counts["retired"] += 1

    def _close(self, document: Dict[str, Any], status: str, now: datetime, **fields: Any) -> None:
        """Supersede or retire a version: drop its points, keep its card text for replay."""
        self.indexer.delete_doc(document["_id"])
        self.store.update_cards(document["_id"], {"status": status})
        transition(self.store, document, status, now, **fields)
        self._report(document)

    def _abandon(self, document: Dict[str, Any], stage: str, code: str, message: str) -> None:
        """Embedding or indexing failed: remove partial points and the cards, then fail."""
        try:
            self.indexer.delete_doc(document["_id"])
        except QdrantError:
            pass  # leftover points have no card, so retrieval drops them; the retry deletes them
        self.store.delete_cards(document["_id"])
        self._fail(document, stage, code, message)

    def _parser_info(self, parsed: ParsedDocument) -> Dict[str, Any]:
        info = dict(self.parser.describe())
        if parsed.ocr:
            info["ocr"] = True  # the text was read from page images
        return info

    def _fail(self, document: Dict[str, Any], stage: str, code: str, message: str) -> None:
        transition(self.store, document, "failed", self.clock(),
                   failure={"stage": stage, "code": code, "message": message[:500]})
        self.counts["failed"] += 1
        self.errors.append({"doc_id": document["_id"], "stage": stage, "code": code})
        self._report(document)

    def _report(self, document: Dict[str, Any]) -> None:
        failure = document.get("failure") or {}
        self.reports[document["_id"]] = {
            "doc_id": document["_id"],
            "filename": document["filename"],
            "submodel_kind": document["submodel_kind"],
            "id_short": document["id_short"],
            "status": document["status"],
            "approval_status": document["approval_status"],
            "page_count": document.get("page_count"),
            "chunk_count": document.get("chunk_count"),
            "failure_code": failure.get("code"),
        }


def _needs_work(document: Dict[str, Any], retry_empty: bool = False) -> bool:
    status = document["status"]
    if status in IN_PROGRESS or status in CLOSED:
        return True
    if status == "failed":
        failure = document.get("failure") or {}
        if retry_empty and failure.get("code") in OCR_RETRY_CODES:
            return True  # OCR is configured now: a file without a text layer gets another try
        return failure.get("stage") in RETRY_STAGES
    return False  # indexed, unsupported, or a parse failure of these exact bytes
