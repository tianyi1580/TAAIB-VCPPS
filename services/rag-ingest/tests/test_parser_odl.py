import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from models import Element, ParsedDocument, ParseFailure
from parser_odl import OdlParser, convert_batch, is_pdf, normalize, validate

FIXTURE = Path(__file__).parent / "fixtures" / "odl_sample.json"


class NormalizeTest(unittest.TestCase):
    def setUp(self):
        self.parsed = normalize(json.loads(FIXTURE.read_text(encoding="utf-8")))
        self.elements = self.parsed.elements

    def test_reading_order_is_kept_and_furniture_is_skipped(self):
        self.assertEqual(self.parsed.page_count, 2)
        self.assertEqual(
            [e.type for e in self.elements],
            ["heading", "heading", "paragraph", "list", "caption", "heading", "paragraph", "table", "formula"],
        )

    def test_headings_keep_their_level(self):
        self.assertEqual(
            [(e.text, e.heading_level) for e in self.elements if e.type == "heading"],
            [("Filler FX-200 Operating Manual", 1), ("5 Start-up", 2), ("5.1 Pre-start checks", 3)],
        )

    def test_paragraph_text_is_collapsed_and_its_box_kept(self):
        paragraph = self.elements[2]
        self.assertEqual(
            paragraph.text,
            "Before start-up, verify that the guard interlocks are closed. The CIP valve must be in the RUN position.",
        )
        self.assertEqual((paragraph.page, paragraph.bbox), (1, [56.71, 402.1, 538.6, 611.9]))

    def test_list_items_include_nested_text(self):
        self.assertEqual(
            self.elements[3].items,
            ["1. Check the humidity sensors", "2. Verify that the HVAC system runs Record the reading in the log."],
        )

    def test_table_rows_come_from_the_cells(self):
        self.assertEqual(self.elements[7].rows, [["Parameter", "Limit"], ["Pressure", "3.5 bar"]])
        self.assertTrue(self.elements[7].has_header)

    def test_table_without_header_cells_is_marked(self):
        cell = {"type": "table cell", "is_header": False, "kids": [{"type": "paragraph", "content": "x"}]}
        doc = {"number of pages": 1, "kids": [
            {"type": "table", "page number": 1, "bounding box": [0, 0, 1, 1], "rows": [{"cells": [cell]}, {"cells": [cell]}]},
        ]}
        self.assertFalse(normalize(doc).elements[0].has_header)

    def test_text_block_children_are_flattened(self):
        self.assertEqual((self.elements[6].text, self.elements[6].page), ("Inspect all seals and gaskets for wear.", 2))


class ValidateTest(unittest.TestCase):
    @staticmethod
    def doc(text, page=1, pages=1):
        return ParsedDocument(pages, [Element("paragraph", page, None, text=text)])

    def assert_fails(self, parsed, code, max_pages=500):
        with self.assertRaises(ParseFailure) as caught:
            validate(parsed, max_pages)
        self.assertEqual(caught.exception.code, code)

    def test_enough_text_passes(self):
        validate(self.doc("x" * 200), max_pages=500)

    def test_too_little_text_is_parse_empty(self):
        self.assert_fails(self.doc("x" * 199), "PARSE_EMPTY")
        self.assert_fails(ParsedDocument(1, []), "PARSE_EMPTY")

    def test_too_many_pages_is_limit_exceeded(self):
        self.assert_fails(self.doc("x" * 300, pages=501), "LIMIT_EXCEEDED")

    def test_element_outside_the_page_range_is_a_parse_error(self):
        self.assert_fails(self.doc("x" * 300, page=2, pages=1), "PARSE_ERROR")

    def test_pdf_detection(self):
        self.assertTrue(is_pdf(b"%PDF-1.7\n..."))
        self.assertFalse(is_pdf(b"PK\x03\x04 a zip container such as .docx"))


class ConvertBatchTest(unittest.TestCase):
    """convert_batch and OdlParser against a stand-in for the opendataloader_pdf module."""

    @staticmethod
    def fake_convert(outputs=None, skip=()):
        calls = []

        def convert(input_path, output_dir, format, **options):
            assert options == {"quiet": True, "image_output": "off"}
            calls.append(sorted(Path(p).stem for p in input_path))
            for path in input_path:
                stem = Path(path).stem
                if b"BAD" in Path(path).read_bytes():
                    raise RuntimeError("java exited with status 1")
                if stem not in skip:
                    doc = (outputs or {}).get(stem, {"number of pages": 1, "kids": []})
                    (Path(output_dir) / f"{stem}.json").write_text(json.dumps(doc), encoding="utf-8")

        convert.calls = calls
        return convert

    @staticmethod
    def with_module(convert):
        return mock.patch.dict(sys.modules, {"opendataloader_pdf": SimpleNamespace(convert=convert)})

    def run_batch(self, convert, pdfs):
        with self.with_module(convert), tempfile.TemporaryDirectory() as tmp:
            return convert_batch(pdfs, Path(tmp))

    def test_whole_batch_is_one_call(self):
        convert = self.fake_convert()
        results = self.run_batch(convert, {"a": b"%PDF a", "b": b"%PDF b"})
        self.assertEqual(convert.calls, [["a", "b"]])
        self.assertTrue(all(isinstance(r, dict) for r in results.values()))

    def test_missing_output_is_a_parse_error(self):
        results = self.run_batch(self.fake_convert(skip={"b"}), {"a": b"%PDF a", "b": b"%PDF b"})
        self.assertIsInstance(results["a"], dict)
        self.assertEqual(results["b"].code, "PARSE_ERROR")

    def test_failed_batch_is_retried_file_by_file(self):
        convert = self.fake_convert()
        results = self.run_batch(convert, {"good": b"%PDF ok", "bad": b"%PDF BAD"})
        self.assertEqual(convert.calls, [["bad", "good"], ["good"], ["bad"]])
        self.assertIsInstance(results["good"], dict)
        self.assertEqual(results["bad"].code, "PARSE_ERROR")

    def test_parser_validates_every_document(self):
        sample = json.loads(FIXTURE.read_text(encoding="utf-8"))
        convert = self.fake_convert(outputs={"manual": sample})
        with self.with_module(convert):
            results = OdlParser(max_pages=500).parse_batch({"manual": b"%PDF manual", "scan": b"%PDF scan"})
        self.assertIsInstance(results["manual"], ParsedDocument)
        self.assertEqual(results["scan"].code, "PARSE_EMPTY")

    def ocr_convert(self, sample, fail_ocr=False, ocr_text=True):
        """Fake `convert`: a file without text gives no elements locally and the sample through OCR."""
        calls = []

        def convert(input_path, output_dir, **options):
            ocr = options.get("hybrid")
            calls.append((sorted(Path(p).stem for p in input_path), {k: v for k, v in options.items() if k.startswith("hybrid")}))
            if ocr and fail_ocr:
                raise RuntimeError("hybrid backend not reachable")
            for path in input_path:
                stem = Path(path).stem
                has_text = stem == "manual" or (ocr and ocr_text)
                doc = sample if has_text else {"number of pages": 1, "kids": []}
                (Path(output_dir) / f"{stem}.json").write_text(json.dumps(doc), encoding="utf-8")

        convert.calls = calls
        return convert

    def parse_with_ocr(self, convert, **parser_options):
        with self.with_module(convert):
            return OdlParser(max_pages=500, **parser_options).parse_batch({"manual": b"%PDF manual", "scan": b"%PDF scan"})

    def test_ocr_reads_only_the_documents_without_text(self):
        sample = json.loads(FIXTURE.read_text(encoding="utf-8"))
        convert = self.ocr_convert(sample)
        results = self.parse_with_ocr(convert, ocr_url="http://ocr:5002", ocr_timeout_ms=1000)
        self.assertEqual([names for names, _ in convert.calls], [["manual", "scan"], ["scan"]])
        self.assertEqual(convert.calls[0][1], {})
        self.assertEqual(convert.calls[1][1], {"hybrid": "docling-fast", "hybrid_mode": "full", "hybrid_url": "http://ocr:5002",
                                               "hybrid_fallback": False, "hybrid_timeout": "1000"})
        self.assertEqual((results["manual"].ocr, results["scan"].ocr), (False, True))
        self.assertGreater(len(results["scan"].elements), 0)

    def test_without_an_ocr_server_nothing_is_sent_anywhere(self):
        convert = self.ocr_convert(json.loads(FIXTURE.read_text(encoding="utf-8")))
        results = self.parse_with_ocr(convert)
        self.assertEqual(len(convert.calls), 1)
        self.assertEqual(results["scan"].code, "PARSE_EMPTY")

    def test_ocr_failure_and_empty_ocr_result_keep_the_document_failed(self):
        sample = json.loads(FIXTURE.read_text(encoding="utf-8"))
        failed = self.parse_with_ocr(self.ocr_convert(sample, fail_ocr=True), ocr_url="http://ocr:5002")
        self.assertEqual(failed["scan"].code, "OCR_ERROR")
        self.assertIn("not reachable", failed["scan"].message)
        self.assertIsInstance(failed["manual"], ParsedDocument)
        blank = self.parse_with_ocr(self.ocr_convert(sample, ocr_text=False), ocr_url="http://ocr:5002")
        self.assertEqual(blank["scan"].code, "PARSE_EMPTY")
        self.assertIn("after OCR", blank["scan"].message)


if __name__ == "__main__":
    unittest.main()
