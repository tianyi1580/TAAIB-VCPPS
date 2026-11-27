"""Private document register and file endpoints. Host authentication/authorization stays in ws-b.

The register is read from the existing document records. File bytes are not kept by this
service: they come from a read-only file source, and a file is served only when its SHA-256
matches the hash recorded at ingest, so the reader sees exactly the content that was indexed.
"""
from datetime import datetime, timezone
import hashlib
import os
from pathlib import Path
import re

from fastapi import APIRouter, Body
from fastapi.responses import Response

try:
    from .helpers import RetrievalError
    from .repository import (QdrantMongoRepository, RepositoryUnavailable, ScopeError,
                             scoped_filter)
    from .retrieval_api import retrieval_http_error
except ImportError:
    from helpers import RetrievalError
    from repository import (QdrantMongoRepository, RepositoryUnavailable, ScopeError,
                            scoped_filter)
    from retrieval_api import retrieval_http_error

MAX_FILE_BYTES = 100 * 1024 * 1024
_SEGMENT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$")


class DocumentNotFound(RetrievalError):
    code = "DOCUMENT_NOT_FOUND"
    status_code = 404


class DocumentNotViewable(RetrievalError):
    """In scope, but not indexed and approved."""
    code = "DOCUMENT_NOT_VIEWABLE"
    status_code = 409


class DocumentFileUnavailable(RetrievalError):
    """Record exists; the original file cannot be supplied or no longer matches it."""
    code = "DOCUMENT_FILE_UNAVAILABLE"
    status_code = 404


class DirectoryFileSource:
    """Read-only files laid out as <root>/<tenant_id>/<vcpps_id>/<filename>."""

    def __init__(self, root):
        self.root = Path(root).resolve()

    @classmethod
    def from_env(cls):
        root = (os.getenv("RAG_DOCUMENT_FILE_ROOT") or "").strip()
        return cls(root) if root else None

    def read(self, document):
        parts = [document.get("tenant_id"), document.get("vcpps_id"), document.get("filename")]
        if any(not isinstance(p, str) or not _SEGMENT.match(p) or ".." in p for p in parts):
            return None
        path = (self.root.joinpath(*parts)).resolve()
        if self.root not in path.parents or not path.is_file() or path.stat().st_size > MAX_FILE_BYTES:
            return None
        return path.read_bytes()


def build_documents_router(get_repository, get_file_source=DirectoryFileSource.from_env):
    router = APIRouter()

    def repository():
        repo = get_repository()
        if not isinstance(repo, QdrantMongoRepository):
            raise RepositoryUnavailable("Document retrieval is not configured")
        return repo

    @router.post("/rag/documents")
    def documents(body: dict = Body(...)):
        try:
            scoped_filter(body.get("context"))
            return {"documents": repository().list_documents(body.get("context"))}
        except RetrievalError as exc:
            raise retrieval_http_error(exc) from exc

    @router.post("/rag/documents/file")
    def document_file(body: dict = Body(...)):
        try:
            scoped_filter(body.get("context"))
            if "doc_id" not in body:
                raise ScopeError("doc_id is required")
            document = repository().get_document(body["doc_id"], body.get("context"))
            if document is None:
                raise DocumentNotFound("Document not found for the selected vCPPS")
            if document.get("status") != "indexed" or document.get("approval_status") != "approved":
                raise DocumentNotViewable("Document is not indexed and approved")
            if document.get("mime_type") != "application/pdf":
                raise DocumentFileUnavailable("Only PDF documents can be opened")
            source = get_file_source()
            try:
                content = source.read(document) if source is not None else None
            except OSError as exc:
                raise DocumentFileUnavailable("Original file is not available") from exc
            expected = document.get("content_sha256")
            if content is None or not expected or hashlib.sha256(content).hexdigest() != expected:
                raise DocumentFileUnavailable("Original file is not available")
            return Response(content=content, media_type="application/pdf",
                            headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"})
        except RetrievalError as exc:
            raise retrieval_http_error(exc) from exc

    def doc_id_of(body):
        scoped_filter(body.get("context"))
        doc_id = body.get("doc_id")
        if not isinstance(doc_id, str) or not doc_id.strip():
            raise ScopeError("doc_id is required")
        return doc_id

    @router.post("/rag/documents/slot")
    def document_slot(body: dict = Body(...)):
        try:
            slot = repository().document_slot(doc_id_of(body), body.get("context"))
            if slot is None:
                raise DocumentNotFound("Document not found for the selected vCPPS")
            return slot
        except RetrievalError as exc:
            raise retrieval_http_error(exc) from exc

    @router.post("/rag/documents/approval")
    def document_approval(body: dict = Body(...)):
        """Mirror an approval the platform has already recorded; ws-b calls this after the write-back."""
        try:
            summary, index_updated = repository().mirror_platform_approval(
                doc_id_of(body), body.get("context"), body.get("approval"), datetime.now(timezone.utc))
            if summary is None:
                raise DocumentNotFound("Document not found for the selected vCPPS")
            return {"document": summary, "index_updated": index_updated}
        except RetrievalError as exc:
            raise retrieval_http_error(exc) from exc

    return router
