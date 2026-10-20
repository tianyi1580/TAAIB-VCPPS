"""
Content-derived identifiers (data-model §1).

Every ID is derived from content, so re-ingesting the same file always produces the
same document, chunk and Qdrant point IDs.
"""

from __future__ import annotations

import hashlib
import uuid

# uuid5(NAMESPACE_URL, "https://tiemac.com/taaib/rag-track1"). Fixed; never re-generate.
RAG_NS = uuid.UUID("07353f4e-ee64-5f2e-8ebc-e84941e35938")


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def doc_id(tenant_id: str, vcpps_id: str, submodel_id: str, id_short: str, content_sha256: str) -> str:
    """One document version: one file's bytes in one BaSyx slot of one vCPPS."""
    return str(uuid.uuid5(RAG_NS, f"{tenant_id}|{vcpps_id}|{submodel_id}|{id_short}|{content_sha256}"))


def chunk_id(document_id: str, chunk_index: int) -> str:
    """One chunk of a document version. Also the Qdrant point ID."""
    return str(uuid.uuid5(RAG_NS, f"{document_id}|{chunk_index}"))
