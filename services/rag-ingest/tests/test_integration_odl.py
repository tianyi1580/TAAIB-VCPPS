"""Real OpenDataLoader runs on generated PDFs. Skipped unless opendataloader-pdf and Java are installed."""

import importlib.util
import shutil
import unittest

from models import ParsedDocument, ParseFailure
from parser_odl import OdlParser
from pipeline import sync
from registry import MemoryStore
from tests.fakes import TENANT, VCPPS, Clock, FakeEmbedder, MemoryIndexer, WordCounter, source
from tests.pdfgen import image_pdf, text_pdf

HAVE_OPENDATALOADER = importlib.util.find_spec("opendataloader_pdf") is not None and shutil.which("java") is not None

BODY = (
    "The filler must only be started by trained operators. Before start-up, verify that all guard "
    "interlocks are closed and that the CIP valve is in the RUN position. Check the product level in "
    "the buffer tank and confirm that the capping head is free of debris."
)


def manual_pdf() -> bytes:
    return text_pdf([
        [(20, "Filler FX-200 Operating Manual"), (14, "1 Safety"), (10, BODY), (14, "2 Start-up"), (10, BODY)],
        [(14, "3 Maintenance"), (10, BODY), (10, BODY)],
    ])


def sop_pdf() -> bytes:
    return text_pdf([[(16, "Changeover SOP"), (10, BODY), (10, BODY)]])


@unittest.skipUnless(HAVE_OPENDATALOADER, "needs opendataloader-pdf and a Java runtime")
class OpenDataLoaderIntegrationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.results = OdlParser(max_pages=500).parse_batch({"manual": manual_pdf(), "sop": sop_pdf(), "scan": image_pdf()})

    def test_text_pdfs_parse_with_pages_and_boxes(self):
        manual = self.results["manual"]
        self.assertIsInstance(manual, ParsedDocument)
        self.assertEqual(manual.page_count, 2)
        self.assertEqual({element.page for element in manual.elements}, {1, 2})
        self.assertTrue(all(element.bbox and len(element.bbox) == 4 for element in manual.elements))
        self.assertIsInstance(self.results["sop"], ParsedDocument)

    def test_reading_order_follows_the_page(self):
        text = " ".join(element.text for element in self.results["manual"].elements)
        self.assertLess(text.index("1 Safety"), text.index("2 Start-up"))
        self.assertLess(text.index("2 Start-up"), text.index("3 Maintenance"))

    def test_image_only_pdf_is_parse_empty(self):
        scan = self.results["scan"]
        self.assertIsInstance(scan, ParseFailure)
        self.assertEqual(scan.code, "PARSE_EMPTY")

    def test_sync_with_the_real_parser(self):
        store, indexer = MemoryStore(), MemoryIndexer()
        result = sync(
            [source("manual.pdf", "OperatingManual", manual_pdf()), source("sop.pdf", "SOP", sop_pdf()),
             source("scan.pdf", "Certifications", image_pdf())],
            tenant_id=TENANT, vcpps_id=VCPPS, store=store, parser=OdlParser(max_pages=500), counter=WordCounter(),
            embedder=FakeEmbedder(), indexer=indexer, max_file_bytes=50 * 1024 * 1024,
            started_by="test@example.com", clock=Clock(),
        )
        self.assertEqual((result.counts["indexed"], result.counts["failed"], result.exit_code), (2, 1, 1))
        for document in store.documents.values():
            if document["status"] == "indexed":
                self.assertEqual(indexer.count_doc(document["_id"]), document["chunk_count"])


if __name__ == "__main__":
    unittest.main()
