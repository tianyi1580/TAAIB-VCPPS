"""Synthetic PDF corpus contract with the fixture reader and PDF parser."""
import importlib.util
import json
from pathlib import Path
import shutil
import unittest

from chunker import chunk_document
from ids import doc_id, sha256_hex
from models import ParsedDocument, ParseFailure
from parser_odl import OdlParser
from pipeline import sync
from registry import MemoryStore
from source_fixture import ScopeError, load_fixture
from tests.fakes import FakeEmbedder, MemoryIndexer, WordCounter


ROOT = Path(__file__).resolve().parents[1] / "fixtures/synthetic"
MANIFESTS = sorted(ROOT.glob("*/*/manifest.json"))
HAVE_ODL = importlib.util.find_spec("opendataloader_pdf") is not None and shutil.which("java") is not None


class SyntheticReaderContractTest(unittest.TestCase):
    def test_all_thirteen_real_pdfs_load_with_their_metadata_and_scope(self):
        count = 0
        self.assertEqual(len(MANIFESTS), 3)
        for path in MANIFESTS:
            manifest = json.loads(path.read_text())
            documents = load_fixture(path.parent, manifest["tenant_id"], manifest["vcpps_id"])
            self.assertEqual(len(documents), len(manifest["documents"]))
            for document, entry in zip(documents, manifest["documents"]):
                self.assertEqual(document.filename, entry["file"])
                self.assertEqual(sha256_hex(document.data), entry["content_sha256"])
                self.assertEqual(document.basyx_meta, entry["meta"])
                self.assertEqual((document.tenant_id, document.vcpps_id),
                                 (manifest["tenant_id"], manifest["vcpps_id"]))
                self.assertEqual(document.aas_shell_id, manifest["aas_shell_id"])
                self.assertTrue(document.data.startswith(b"%PDF-"))
                count += 1
        self.assertEqual(count, 13)

    def test_each_folder_rejects_a_wrong_tenant_or_vcpps(self):
        for path in MANIFESTS:
            manifest = json.loads(path.read_text())
            for tenant, line in [("wrong-tenant", manifest["vcpps_id"]), (manifest["tenant_id"], "wrong-line")]:
                with self.subTest(path=path, tenant=tenant, line=line), self.assertRaises(ScopeError):
                    load_fixture(path.parent, tenant, line)


@unittest.skipUnless(HAVE_ODL, "needs opendataloader-pdf and Java")
class SyntheticRealParserTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sources = []
        cls.expectations = {}
        for path in MANIFESTS:
            manifest = json.loads(path.read_text())
            documents = load_fixture(path.parent, manifest["tenant_id"], manifest["vcpps_id"])
            cls.sources.extend(documents)
            for document, entry in zip(documents, manifest["documents"]):
                cls.expectations[cls.key(document)] = entry["fixture_expectations"]
        cls.parsed = OdlParser(max_pages=500).parse_batch({cls.key(doc): doc.data for doc in cls.sources})

    @staticmethod
    def key(document):
        return doc_id(document.tenant_id, document.vcpps_id, document.submodel_id,
                      document.id_short, sha256_hex(document.data))

    def test_twelve_text_pdfs_parse_and_scan_fails_empty(self):
        successes = failures = 0
        for key, parsed in self.parsed.items():
            expected = self.expectations[key]
            with self.subTest(key=key):
                if expected["text_layer"]:
                    self.assertIsInstance(parsed, ParsedDocument)
                    self.assertEqual(parsed.page_count, expected["page_count"])
                    self.assertTrue(parsed.elements)
                    self.assertTrue(all(element.bbox and len(element.bbox) == 4 for element in parsed.elements))
                    successes += 1
                else:
                    self.assertIsInstance(parsed, ParseFailure)
                    self.assertEqual(parsed.code, "PARSE_EMPTY")
                    failures += 1
        self.assertEqual((successes, failures), (12, 1))

    def test_all_twenty_ground_truth_pages_survive_parsing_and_chunking(self):
        questions = json.loads((ROOT / "questions.json").read_text())["answerable"]
        for row in questions:
            for answer in row["expected"]:
                document = next(doc for doc in self.sources if
                                (doc.tenant_id, doc.vcpps_id, doc.filename) ==
                                (row["context"]["tenant_id"], row["context"]["vcpps_id"], answer["filename"]))
                parsed = self.parsed[self.key(document)]
                self.assertIsInstance(parsed, ParsedDocument)
                matching = [element for element in parsed.elements if element.page == answer["page"]]
                text = " ".join(" ".join([element.text, *element.items,
                                *(cell for cells in element.rows for cell in cells)]) for element in matching)
                self.assertIn(" ".join(answer["answer_quote"].split()), " ".join(text.split()), row["id"])
                chunks = chunk_document(parsed.elements, WordCounter())
                self.assertTrue(any(answer["page"] in {loc["page"] for loc in chunk.locations}
                                    and answer["answer_quote"] in chunk.text for chunk in chunks), row["id"])

    def test_sync_indexes_all_scopes_without_cross_scope_records_and_is_idempotent(self):
        store, indexer = MemoryStore(), MemoryIndexer()
        # Reuse the real ODL batch from setUpClass; only external storage,
        # embeddings and tokenization are doubles in this local integration test.
        parsed = self.parsed

        class ParsedBatch:
            def describe(self):
                return OdlParser(max_pages=500).describe()

            def parse_batch(self, pdfs):
                return {key: parsed[key] for key in pdfs}

        for path in MANIFESTS:
            manifest = json.loads(path.read_text())
            tenant, line = manifest["tenant_id"], manifest["vcpps_id"]
            documents = [doc for doc in self.sources if (doc.tenant_id, doc.vcpps_id) == (tenant, line)]
            options = dict(tenant_id=tenant, vcpps_id=line, store=store, parser=ParsedBatch(),
                           counter=WordCounter(), embedder=FakeEmbedder(), indexer=indexer,
                           max_file_bytes=50 * 1024 * 1024, started_by="integration@example.invalid",
                           approve_by="integration@example.invalid")
            result = sync(documents, **options)
            self.assertEqual(result.counts["indexed"], 4)
            self.assertEqual(result.counts["failed"], 1 if line == "line-01" else 0)
            self.assertEqual(result.exit_code, 1 if line == "line-01" else 0)
            for record in store.documents_for_vcpps(line, tenant):
                cards = store.cards_for_doc(record["_id"])
                self.assertEqual(indexer.count_doc(record["_id"]), len(cards))
                if record["status"] == "indexed":
                    self.assertTrue(cards)
                    for card in cards:
                        self.assertEqual((card["tenant_id"], card["vcpps_id"]), (tenant, line))
                        self.assertLessEqual(card["token_count"], 480)
                        self.assertLessEqual(len({location["page"] for location in card["locations"]}), 2)
                else:
                    self.assertEqual((record["status"], record["failure"]["code"], cards), ("failed", "PARSE_EMPTY", []))
            before = dict(indexer.points)
            again = sync(documents, **options)
            self.assertEqual(again.counts["skipped_unchanged"], len(documents))
            self.assertEqual(indexer.points, before)
        self.assertEqual(len(store.documents), 13)


if __name__ == "__main__":
    unittest.main()
