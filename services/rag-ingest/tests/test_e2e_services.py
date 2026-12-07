"""
The sync lifecycle against real MongoDB, Qdrant and the embeddings service.

Skipped unless RAG_E2E=1. The test uses its own database and collection and drops both at the end:

    docker-compose -f intelligence/docker-compose.rag-local.yml up -d mongo qdrant embeddings
    docker-compose -f intelligence/docker-compose.rag-local.yml run --rm -e RAG_E2E=1 \
      --entrypoint python rag-ingest -m unittest tests.test_e2e_services -v
"""

import os
import unittest
import uuid

from config import Settings
from embed_client import EmbeddingsClient
from indexer import PAYLOAD_FIELDS, QdrantIndexer
from parser_odl import OdlParser
from pipeline import sync
from registry import MongoStore
from tests.fakes import TENANT, VCPPS, source
from tests.make_local_fixtures import manual_pdf, sop_pdf
from tests.pdfgen import image_pdf


@unittest.skipUnless(os.getenv("RAG_E2E") == "1", "set RAG_E2E=1 with MongoDB, Qdrant and embeddings running")
class RealServicesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.settings = Settings.from_env()
        suffix = uuid.uuid4().hex[:8]
        cls.db_name = f"rag_e2e_{suffix}"
        cls.store = MongoStore(cls.settings.mongo_uri, cls.db_name)
        cls.store.ping()
        cls.store.ensure_indexes()
        cls.embedder = EmbeddingsClient(cls.settings.embeddings_url, cls.settings.embedding_dim)
        cls.indexer = QdrantIndexer(cls.settings.qdrant_url, f"rag_e2e_{suffix}__bge_small_en_v1_5__384", cls.settings.embedding_dim)
        cls.indexer.ensure_collection()

    @classmethod
    def tearDownClass(cls):
        cls.store._client.drop_database(cls.db_name)
        cls.indexer._request("DELETE", cls.indexer._path())

    def run_sync(self, sources):
        return sync(
            sources, tenant_id=TENANT, vcpps_id=VCPPS, store=self.store, parser=OdlParser(self.settings.max_pages),
            counter=self.embedder, embedder=self.embedder, indexer=self.indexer,
            max_file_bytes=self.settings.max_file_mb * 1024 * 1024,
            started_by="e2e@example.com", approve_by="test@example.com",
        )

    def current(self, filename):
        return next(d for d in self.store.documents_for_vcpps(VCPPS, TENANT)
                    if d["filename"] == filename and d["status"] not in ("superseded", "retired"))

    def qdrant(self, method, suffix, body=None):
        return self.indexer._request(method, self.indexer._path(suffix), body)["result"]

    def snapshot(self):
        documents = {d["_id"]: (d["status"], d["updated_at"]) for d in self.store.documents_for_vcpps(VCPPS, TENANT)}
        cards = {doc_id: len(self.store.cards_for_doc(doc_id)) for doc_id in documents}
        points = self.qdrant("POST", "/points/count", {"exact": True})["count"]
        return documents, cards, points

    def test_sync_lifecycle(self):
        manual = source("fx200-manual.pdf", "OperatingManual", manual_pdf())
        manual_v5 = source("fx200-manual.pdf", "OperatingManual", manual_pdf(edition="5.0"))
        sop = source("changeover-sop.pdf", "SOP", sop_pdf())
        scan = source("scan.pdf", "Certifications", image_pdf())

        # Two text PDFs are registered, parsed, indexed and approved; the run exits 0.
        first = self.run_sync([manual, sop])
        self.assertEqual((first.counts["registered"], first.counts["indexed"], first.exit_code), (2, 2, 0))

        # Cards match their Qdrant points and stay within the limits, with the real tokenizer.
        for filename in ("fx200-manual.pdf", "changeover-sop.pdf"):
            document = self.current(filename)
            cards = self.store.cards_for_doc(document["_id"])
            self.assertEqual(len(cards), document["chunk_count"])
            self.assertEqual(self.indexer.count_doc(document["_id"]), document["chunk_count"])
            for card, tokens in zip(cards, self.embedder.count([c["text"] for c in cards])):
                self.assertLessEqual(card["token_count"], 480)
                self.assertEqual(card["token_count"], tokens)  # per-sentence counts add up to the joined text's count
                pages = {location["page"] for location in card["locations"]}
                self.assertTrue(pages <= set(range(1, document["page_count"] + 1)) and len(pages) <= 2)
            point = self.qdrant("GET", f"/points/{cards[0]['_id']}")
            self.assertEqual(set(point["payload"]), set(PAYLOAD_FIELDS))
            self.assertEqual((point["payload"]["status"], point["payload"]["approval_status"]), ("active", "approved"))

        # Re-running with unchanged files changes nothing.
        before = self.snapshot()
        again = self.run_sync([manual, sop])
        self.assertEqual(again.counts["skipped_unchanged"], 2)
        self.assertEqual(self.snapshot(), before)

        # New content supersedes the old version and deletes its points.
        old = self.current("fx200-manual.pdf")
        replaced = self.run_sync([manual_v5, sop])
        new = self.current("fx200-manual.pdf")
        self.assertEqual((replaced.counts["superseded"], self.store.get_document(old["_id"])["status"]), (1, "superseded"))
        self.assertEqual(self.indexer.count_doc(old["_id"]), 0)
        self.assertEqual(self.indexer.count_doc(new["_id"]), new["chunk_count"])

        # The image-only PDF fails with PARSE_EMPTY, gets no cards or points, and the run exits 1.
        with_scan = self.run_sync([manual_v5, sop, scan])
        failed = self.current("scan.pdf")
        self.assertEqual((failed["status"], failed["failure"]["code"], with_scan.exit_code), ("failed", "PARSE_EMPTY", 1))
        self.assertEqual((self.store.cards_for_doc(failed["_id"]), self.indexer.count_doc(failed["_id"])), ([], 0))

        # Retrieval check ahead of the ws-d search API: the mandatory filter finds the manual for a start-up question.
        vectors, _ = self.embedder.embed(["What has to be checked before start-up?"], kind="query")
        must = [{"key": k, "match": {"value": v}} for k, v in
                (("tenant_id", TENANT), ("vcpps_id", VCPPS), ("status", "active"), ("approval_status", "approved"))]
        hits = self.qdrant("POST", "/points/query", {"query": vectors[0], "filter": {"must": must}, "limit": 3, "with_payload": True})
        self.assertEqual(hits["points"][0]["payload"]["doc_id"], new["_id"])


if __name__ == "__main__":
    unittest.main()
