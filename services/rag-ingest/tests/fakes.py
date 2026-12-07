"""Test doubles for the embeddings service, Qdrant, the parser and the clock."""

from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone
from typing import Dict, List

from models import Element, ParsedDocument, ParseFailure, SourceDocument


class WordCounter:
    """One token per whitespace-separated word, which keeps chunker arithmetic readable."""

    def count(self, texts):
        return [len(text.split()) for text in texts]


class FakeEmbedder:
    def __init__(self, dim: int = 8, fail: bool = False):
        self.dim = dim
        self.fail = fail
        self.calls = 0

    def embed(self, texts, kind="passage"):
        self.calls += 1
        if self.fail:
            from embed_client import EmbeddingsError  # imported on use: the parsing tests need only the parsing modules

            raise EmbeddingsError("embeddings service unavailable")
        vectors = [[b / 255 for b in hashlib.sha256(text.encode()).digest()[: self.dim]] for text in texts]
        return vectors, "fake-model@test"


class MemoryIndexer:
    def __init__(self, fail_upsert: bool = False):
        self.points: Dict[str, dict] = {}
        self.fail_upsert = fail_upsert

    def upsert(self, points: List[dict]) -> None:
        if self.fail_upsert:
            from indexer import QdrantError

            self.points[points[0]["id"]] = points[0]  # a partial write before the failure
            raise QdrantError("qdrant unavailable")
        for point in points:
            self.points[point["id"]] = point

    def delete_doc(self, doc_id: str) -> None:
        for point_id in [k for k, p in self.points.items() if p["payload"]["doc_id"] == doc_id]:
            del self.points[point_id]

    def set_approval(self, doc_id: str, approval: str) -> None:
        if getattr(self, "fail_set_approval", False):
            from indexer import QdrantError

            raise QdrantError("qdrant unavailable")
        for point in self.points.values():
            if point["payload"]["doc_id"] == doc_id:
                point["payload"]["approval_status"] = approval

    def count_doc(self, doc_id: str) -> int:
        return sum(1 for p in self.points.values() if p["payload"]["doc_id"] == doc_id)


class FakeParser:
    """Returns a prepared result per file content and records every batch."""

    def __init__(self, results_by_content: Dict[bytes, object]):
        self.results = results_by_content
        self.batches: List[List[str]] = []

    def describe(self):
        return {"name": "fake-parser", "version": "0"}

    def parse_batch(self, pdfs):
        self.batches.append(sorted(pdfs))
        return {key: self.results.get(data, ParseFailure("PARSE_ERROR", "unknown fixture")) for key, data in pdfs.items()}


class Clock:
    def __init__(self):
        self.now = datetime(2026, 10, 20, 15, 0, tzinfo=timezone.utc)

    def __call__(self):
        self.now += timedelta(seconds=1)
        return self.now


def paragraph(words: int, page: int = 1, prefix: str = "W") -> Element:
    """A paragraph of `words` words in sentences of ten words. Capitalised so sentences split."""
    tokens = [f"{prefix}{i}" for i in range(words)]
    sentences = [" ".join(tokens[i:i + 10]) + "." for i in range(0, words, 10)]
    return Element("paragraph", page, [56.0, 100.0 + page, 540.0, 700.0], text=" ".join(sentences))


def parsed(*elements: Element, page_count: int = 2) -> ParsedDocument:
    return ParsedDocument(page_count=page_count, elements=list(elements))


TENANT = "tenant-A"
VCPPS = "vcpps-line-01"
SHELL = "https://tiemaccorporation.com/ids/AAS/SimulationAAS_tenant-A_line_01"
MACHINERY = "https://tiemaccorporation.com/ids/Submodel/HandoverDocumentation_tenant-A_line_01"


def source(filename: str, id_short: str, data: bytes) -> SourceDocument:
    return SourceDocument(
        tenant_id=TENANT, vcpps_id=VCPPS, aas_shell_id=SHELL, submodel_id=MACHINERY,
        submodel_kind="machinery", id_short=id_short, doc_type=id_short, filename=filename,
        mime_type="application/pdf", data=data,
        basyx_meta={"doc_title": filename.upper(), "doc_version": "1"},
    )
