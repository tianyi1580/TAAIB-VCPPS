"""The sync lifecycle against in-memory MongoDB, Qdrant and embeddings doubles."""

import copy
import dataclasses
import unittest

import ids
from indexer import PAYLOAD_FIELDS
from config import ConfigError
from models import ParseFailure, SourceApproval
from pipeline import sync
from registry import MemoryStore
from tests.fakes import (
    TENANT, VCPPS, Clock, FakeEmbedder, FakeParser, MemoryIndexer, WordCounter, paragraph, parsed, source,
)

MANUAL_V1 = b"%PDF-1.4 manual v1"
MANUAL_V2 = b"%PDF-1.4 manual v2"
SOP = b"%PDF-1.4 sop"
SCAN = b"%PDF-1.4 scan"

CARD_FIELDS = {
    "_id", "tenant_id", "vcpps_id", "aas_shell_id", "site_id", "plant_id", "submodel_id", "submodel_kind",
    "id_short", "sku_id", "doc_type", "doc_id", "doc_title", "doc_version", "filename", "content_sha256",
    "chunk_index", "text", "heading_path", "element_types", "locations", "token_count", "status",
    "approval_status", "ingested_at", "embedding_model",
}


class SyncTest(unittest.TestCase):
    def setUp(self):
        self.store = MemoryStore()
        self.indexer = MemoryIndexer()
        self.embedder = FakeEmbedder()
        self.parser = FakeParser({
            MANUAL_V1: parsed(paragraph(400), paragraph(300, page=2, prefix="M")),
            MANUAL_V2: parsed(paragraph(120, prefix="N")),
            SOP: parsed(paragraph(250, prefix="S"), page_count=1),
            SCAN: ParseFailure("PARSE_EMPTY", "0 characters of text, minimum 200"),
        })

    def sync(self, sources, **overrides):
        options = dict(
            tenant_id=TENANT, vcpps_id=VCPPS, store=self.store, parser=self.parser, counter=WordCounter(),
            embedder=self.embedder, indexer=self.indexer, max_file_bytes=10_000,
            started_by="test@example.com", clock=Clock(),
        )
        options.update(overrides)
        return sync(sources, **options)

    @staticmethod
    def first_set(manual=MANUAL_V1):
        return [source("manual.pdf", "OperatingManual", manual), source("sop.pdf", "SOP", SOP),
                source("scan.pdf", "Certifications", SCAN)]

    def current(self, filename):
        return next(d for d in self.store.documents.values()
                    if d["filename"] == filename and d["status"] not in ("superseded", "retired"))

    def test_first_run_indexes_the_text_pdfs_and_fails_the_scan(self):
        result = self.sync(self.first_set())
        self.assertEqual(result.counts, {"listed": 3, "skipped_unchanged": 0, "registered": 3, "indexed": 2,
                                         "failed": 1, "unsupported": 0, "superseded": 0, "retired": 0,
                                         "approval_updated": 0})
        self.assertEqual(result.exit_code, 1)
        self.assertEqual([len(batch) for batch in self.parser.batches], [3])  # one parser run for all new PDFs

        for filename in ("manual.pdf", "sop.pdf"):
            document = self.current(filename)
            cards = self.store.cards_for_doc(document["_id"])
            self.assertEqual(document["status"], "indexed")
            self.assertEqual(document["chunk_count"], len(cards))
            self.assertEqual(self.indexer.count_doc(document["_id"]), len(cards))
            for card in cards:
                self.assertEqual(card["status"], "active")
                self.assertEqual(set(self.indexer.points[card["_id"]]["payload"]), set(PAYLOAD_FIELDS))
                self.assertLessEqual(card["token_count"], 480)
                pages = {location["page"] for location in card["locations"]}
                self.assertTrue(pages <= set(range(1, document["page_count"] + 1)))
                self.assertLessEqual(len(pages), 2)

        scan = self.current("scan.pdf")
        self.assertEqual((scan["status"], scan["failure"]["code"]), ("failed", "PARSE_EMPTY"))
        self.assertEqual((self.store.cards_for_doc(scan["_id"]), self.indexer.count_doc(scan["_id"])), ([], 0))
        self.assertEqual(result.errors, [{"doc_id": scan["_id"], "stage": "parse", "code": "PARSE_EMPTY"}])
        self.assertEqual(self.store.jobs[result.job_id]["exit_code"], 1)

    def test_cards_carry_the_documented_fields(self):
        self.sync([source("sop.pdf", "SOP", SOP)])
        document = self.current("sop.pdf")
        cards = self.store.cards_for_doc(document["_id"])
        for index, card in enumerate(cards):
            self.assertEqual(set(card), CARD_FIELDS)
            self.assertEqual(card["_id"], ids.chunk_id(document["_id"], index))
            self.assertEqual((card["doc_title"], card["embedding_model"]), ("SOP.PDF", "fake-model@test"))

    def test_rerun_with_unchanged_files_changes_nothing(self):
        self.sync(self.first_set())
        before = copy.deepcopy((self.store.documents, self.store.cards, self.indexer.points, self.embedder.calls))
        result = self.sync(self.first_set())
        self.assertEqual(result.counts["skipped_unchanged"], 3)
        self.assertEqual(sum(result.counts[k] for k in ("registered", "indexed", "failed", "superseded", "retired")), 0)
        self.assertEqual((self.store.documents, self.store.cards, self.indexer.points, self.embedder.calls), before)
        self.assertEqual(result.exit_code, 1)  # the scan is still failed

    def test_changed_file_supersedes_the_old_version(self):
        self.sync(self.first_set())
        old = self.current("manual.pdf")
        result = self.sync(self.first_set(manual=MANUAL_V2))
        new = self.current("manual.pdf")
        old_now = self.store.documents[old["_id"]]
        self.assertEqual((old_now["status"], old_now["superseded_by"], new["supersedes"]), ("superseded", new["_id"], old["_id"]))
        self.assertEqual(self.indexer.count_doc(old["_id"]), 0)
        old_cards = self.store.cards_for_doc(old["_id"])
        self.assertTrue(old_cards and all(c["status"] == "superseded" for c in old_cards))  # text kept for replay
        self.assertEqual((new["status"], self.indexer.count_doc(new["_id"])), ("indexed", new["chunk_count"]))
        self.assertEqual((result.counts["registered"], result.counts["superseded"]), (1, 1))

    def test_old_content_back_in_its_slot_reopens_that_version(self):
        self.sync([source("manual.pdf", "OperatingManual", MANUAL_V1)])
        first = self.current("manual.pdf")
        self.sync([source("manual.pdf", "OperatingManual", MANUAL_V2)])
        second = self.current("manual.pdf")
        self.sync([source("manual.pdf", "OperatingManual", MANUAL_V1)])
        self.assertEqual(self.store.documents[first["_id"]]["status"], "indexed")
        self.assertEqual(self.store.documents[second["_id"]]["status"], "superseded")
        self.assertEqual(self.indexer.count_doc(first["_id"]), self.store.documents[first["_id"]]["chunk_count"])
        self.assertEqual(self.indexer.count_doc(second["_id"]), 0)

    def test_new_documents_stay_pending_until_approved(self):
        self.sync([source("sop.pdf", "SOP", SOP)])
        pending = self.current("sop.pdf")
        self.assertEqual(pending["approval_status"], "pending")

        self.sync([source("manual.pdf", "OperatingManual", MANUAL_V1)], approve_by="admin@example.com")
        approved = self.current("manual.pdf")
        self.assertEqual((approved["approval_status"], approved["approved_by"]), ("approved", "admin@example.com"))
        self.assertEqual((approved["approval_source"], approved["approved_by_role"]), ("ingest_cli", None))
        self.assertEqual((pending["approval_source"], pending["approved_by"], pending["source_system"]), (None, None, "vcpps"))
        for card in self.store.cards_for_doc(approved["_id"]):
            self.assertEqual(card["approval_status"], "approved")
            self.assertEqual(self.indexer.points[card["_id"]]["payload"]["approval_status"], "approved")

    def approved_by_platform(self, data=SOP, approved=True, role="Admin", user="admin-7"):
        return [dataclasses.replace(source("sop.pdf", "SOP", data), approval=SourceApproval(
            approved, approver_user_id=user if approved else "", approver_name="Ada Admin" if approved else "",
            approver_role=role if approved else "", approved_at="2026-11-18T09:00:00Z" if approved else ""))]

    def assert_searchable(self, document, expected):
        state = "approved" if expected else "pending"
        self.assertEqual(document["approval_status"], state)
        for card in self.store.cards_for_doc(document["_id"]):
            self.assertEqual(card["approval_status"], state)
            self.assertEqual(self.indexer.points[card["_id"]]["payload"]["approval_status"], state)

    def test_platform_approval_is_mirrored_and_cleared_with_the_platform(self):
        result = self.sync(self.approved_by_platform())
        sop = self.current("sop.pdf")
        self.assertEqual((sop["approved_by"], sop["approved_by_name"], sop["approved_by_role"], sop["approved_at"],
                          sop["approval_source"]), ("admin-7", "Ada Admin", "Admin", "2026-11-18T09:00:00Z", "platform"))
        self.assert_searchable(sop, True)
        self.assertEqual((result.counts["approval_updated"], result.exit_code), (1, 0))

        unchanged = self.sync(self.approved_by_platform())  # nothing to do on a second run
        self.assertEqual((unchanged.counts["skipped_unchanged"], unchanged.counts["approval_updated"]), (1, 0))

        cleared = self.sync(self.approved_by_platform(approved=False))  # same file, approval withdrawn
        sop = self.current("sop.pdf")
        self.assertEqual((cleared.counts["approval_updated"], cleared.counts["indexed"]), (1, 0))
        self.assertEqual((sop["approved_by"], sop["approval_source"]), (None, None))
        self.assert_searchable(sop, False)

    def test_platform_approval_needs_the_admin_role_and_an_approver(self):
        for listing in (self.approved_by_platform(role="Operator"), self.approved_by_platform(user="")):
            self.sync(listing)
            self.assert_searchable(self.current("sop.pdf"), False)

    def test_platform_withdrawal_overrides_an_earlier_command_line_approval(self):
        self.sync([source("sop.pdf", "SOP", SOP)], approve_by="admin@example.com")
        self.sync(self.approved_by_platform(approved=False))
        self.assert_searchable(self.current("sop.pdf"), False)

    def test_command_line_approval_cannot_override_the_platform(self):
        with self.assertRaises(ConfigError):
            self.sync(self.approved_by_platform(approved=False), approve_by="admin@example.com")

    def test_approval_not_written_to_the_index_is_retried(self):
        self.sync([source("sop.pdf", "SOP", SOP)])
        self.indexer.fail_set_approval = True
        result = self.sync(self.approved_by_platform())
        self.assertEqual((result.exit_code, result.errors[-1]["stage"]), (1, "approval"))
        self.assert_searchable(self.current("sop.pdf"), False)  # nothing changed, so nothing is half-approved
        self.indexer.fail_set_approval = False
        self.sync(self.approved_by_platform())
        self.assert_searchable(self.current("sop.pdf"), True)

    def test_withdrawal_leaves_search_even_when_the_index_fails(self):
        self.sync(self.approved_by_platform())
        self.indexer.fail_set_approval = True
        result = self.sync(self.approved_by_platform(approved=False))
        sop = self.current("sop.pdf")
        self.assertEqual((result.exit_code, result.errors[-1]["stage"]), (1, "approval"))
        self.assertEqual(sop["approval_status"], "pending")
        for card in self.store.cards_for_doc(sop["_id"]):
            self.assertEqual(card["approval_status"], "pending")  # the search re-check reads the cards

    def test_embedding_failure_leaves_no_cards_or_points_and_is_retried(self):
        result = self.sync([source("sop.pdf", "SOP", SOP)], embedder=FakeEmbedder(fail=True))
        failed = self.current("sop.pdf")
        self.assertEqual((failed["status"], failed["failure"]["code"], result.exit_code), ("failed", "EMBED_ERROR", 1))
        self.assertEqual((self.store.cards_for_doc(failed["_id"]), self.indexer.count_doc(failed["_id"])), ([], 0))

        retry = self.sync([source("sop.pdf", "SOP", SOP)])
        self.assertEqual((self.current("sop.pdf")["status"], retry.counts["indexed"], retry.exit_code), ("indexed", 1, 0))

    def test_index_failure_removes_partial_points(self):
        indexer = MemoryIndexer(fail_upsert=True)
        self.sync([source("sop.pdf", "SOP", SOP)], indexer=indexer)
        failed = self.current("sop.pdf")
        self.assertEqual(failed["failure"]["code"], "INDEX_ERROR")
        self.assertEqual((indexer.points, self.store.cards_for_doc(failed["_id"])), ({}, []))

    def test_slot_missing_from_the_listing_is_retired(self):
        self.sync(self.first_set())
        sop = self.current("sop.pdf")
        result = self.sync([source("manual.pdf", "OperatingManual", MANUAL_V1), source("scan.pdf", "Certifications", SCAN)])
        self.assertEqual(self.store.documents[sop["_id"]]["status"], "retired")
        self.assertEqual(self.indexer.count_doc(sop["_id"]), 0)
        self.assertTrue(all(c["status"] == "retired" for c in self.store.cards_for_doc(sop["_id"])))
        self.assertEqual(result.counts["retired"], 1)

    def test_non_pdf_is_unsupported_and_never_parsed(self):
        result = self.sync([source("layout.dwg", "Drawings", b"AC1032 not a pdf")])
        self.assertEqual(self.current("layout.dwg")["status"], "unsupported")
        self.assertEqual((result.counts["unsupported"], result.exit_code, self.parser.batches), (1, 0, [[]]))

    def test_file_over_the_size_limit_fails_without_parsing(self):
        self.sync([source("sop.pdf", "SOP", SOP)], max_file_bytes=5)
        self.assertEqual(self.current("sop.pdf")["failure"]["code"], "LIMIT_EXCEEDED")
        self.assertEqual(self.parser.batches, [[]])

    def test_dry_run_reports_without_writing(self):
        result = self.sync(self.first_set(), dry_run=True)
        self.assertEqual((result.counts["indexed"], result.counts["failed"]), (2, 1))
        self.assertEqual((self.store.documents, self.store.cards, self.store.jobs, self.indexer.points), ({}, {}, {}, {}))
        self.assertEqual(self.embedder.calls, 0)

    def test_a_scan_that_failed_is_read_again_once_ocr_is_configured(self):
        self.sync(self.first_set())
        self.assertEqual(self.current("scan.pdf")["failure"]["code"], "PARSE_EMPTY")

        unchanged = self.sync(self.first_set())  # same bytes, still no OCR: not parsed again
        self.assertEqual((unchanged.counts["skipped_unchanged"], unchanged.counts["failed"]), (3, 0))

        text = parsed(paragraph(260, prefix="O"), page_count=1)
        text.ocr = True
        self.parser.results[SCAN] = text
        self.parser.ocr_enabled = True
        result = self.sync(self.first_set())
        scan = self.current("scan.pdf")
        self.assertEqual((result.counts["skipped_unchanged"], result.counts["indexed"], result.exit_code), (2, 1, 0))
        self.assertEqual((scan["status"], scan["failure"], scan["parser"]["ocr"]), ("indexed", None, True))
        self.assertGreater(scan["chunk_count"], 0)
        self.assertNotIn("ocr", self.current("manual.pdf")["parser"])


if __name__ == "__main__":
    unittest.main()
