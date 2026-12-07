"""
OpenDataLoader PDF wrapper.

All new PDFs of one sync run are converted in a single `opendataloader_pdf.convert`
call, because every call starts a JVM. The JSON output is flattened into `Element`s in
OpenDataLoader's reading order (XY-Cut++) and validated before any chunk is written:
a failed document gets no cards and no points (Kickoff p.58 #05).

OCR is optional. When an OCR server is configured (OpenDataLoader hybrid mode, a local
`opendataloader-pdf-hybrid` process), a PDF without a usable text layer is converted a
second time through that server; every other PDF keeps the local path. The result is
marked `ocr=True`, so the registry records how the text was read.
"""

from __future__ import annotations

import json
import tempfile
from importlib import metadata
from pathlib import Path
from typing import Any, Dict, List, Optional, Union

from models import Element, ParsedDocument, ParseFailure

PARSER_NAME = "opendataloader-pdf"
MIN_TEXT_CHARS = 200
OCR_BACKEND = "docling-fast"

# Running headers and footers repeat on every page, and images carry no text.
# Captions arrive as their own elements and are kept.
SKIPPED_TYPES = {"image", "header", "footer"}


def parser_version() -> str:
    try:
        return metadata.version(PARSER_NAME)
    except metadata.PackageNotFoundError:
        return "unknown"


def is_pdf(data: bytes) -> bool:
    return b"%PDF-" in data[:1024]


class OdlParser:
    """Converts, normalises and validates a batch of PDFs keyed by doc_id."""

    def __init__(self, max_pages: int, workdir: Optional[Path] = None, ocr_url: str = "", ocr_timeout_ms: int = 0):
        self.max_pages = max_pages
        self.workdir = workdir
        self.ocr_url = ocr_url
        self.ocr_timeout_ms = ocr_timeout_ms

    @property
    def ocr_enabled(self) -> bool:
        return bool(self.ocr_url)

    def describe(self) -> Dict[str, str]:
        return {"name": PARSER_NAME, "version": parser_version()}

    def parse_batch(self, pdfs: Dict[str, bytes]) -> Dict[str, Union[ParsedDocument, ParseFailure]]:
        if not pdfs:
            return {}
        with tempfile.TemporaryDirectory(prefix="rag-ingest-", dir=self.workdir) as tmp:
            results = self._convert(pdfs, Path(tmp) / "text")
            empty = {key: pdfs[key] for key, result in results.items()
                     if isinstance(result, ParseFailure) and result.code == "PARSE_EMPTY"}
            if empty and self.ocr_enabled:
                results.update(self._convert(empty, Path(tmp) / "ocr", ocr=True))
        return results

    def _convert(self, pdfs: Dict[str, bytes], workdir: Path, ocr: bool = False) -> Dict[str, Union[ParsedDocument, ParseFailure]]:
        options = ocr_options(self.ocr_url, self.ocr_timeout_ms) if ocr else None
        results: Dict[str, Union[ParsedDocument, ParseFailure]] = {}
        for key, output in convert_batch(pdfs, workdir, options).items():
            if isinstance(output, ParseFailure):
                # A failed OCR run is reported as such: the first pass already showed the file has no text layer.
                results[key] = ParseFailure("OCR_ERROR", f"OCR server {self.ocr_url}: {output.message}") if ocr else output
                continue
            try:
                parsed = validate(normalize(output), self.max_pages)
                parsed.ocr = ocr
                results[key] = parsed
            except ParseFailure as failure:
                results[key] = ParseFailure(failure.code, f"{failure.message} (after OCR)") if ocr else failure
        return results


def ocr_options(url: str, timeout_ms: int) -> Dict[str, Any]:
    """Send every page to the OCR server and never fall back silently to the local path."""
    options: Dict[str, Any] = {"hybrid": OCR_BACKEND, "hybrid_mode": "full", "hybrid_url": url, "hybrid_fallback": False}
    if timeout_ms > 0:
        options["hybrid_timeout"] = str(timeout_ms)
    return options


def convert_batch(pdfs: Dict[str, bytes], workdir: Path, options: Optional[Dict[str, Any]] = None) -> Dict[str, Union[dict, ParseFailure]]:
    """Run one OpenDataLoader conversion for all PDFs and return the JSON per key.

    Each file is written under its key, so output names never collide. If the batch
    call itself fails, every file is retried on its own to find the bad one. `options`
    are extra `convert` arguments, used for the OCR pass.
    """
    import opendataloader_pdf  # needs Java at runtime; imported lazily so tests run without it

    in_dir, out_dir = workdir / "in", workdir / "out"
    in_dir.mkdir(parents=True, exist_ok=True)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = []
    for key, data in pdfs.items():
        path = in_dir / f"{key}.pdf"
        path.write_bytes(data)
        paths.append(str(path))

    try:
        # Images are not used (captions arrive as text), so skip writing them.
        opendataloader_pdf.convert(input_path=paths, output_dir=str(out_dir), format="json", quiet=True, image_output="off", **(options or {}))
    except Exception as exc:  # the wrapper raises whatever the Java CLI run raised
        if len(pdfs) == 1:
            return {key: ParseFailure("PARSE_ERROR", _short(exc)) for key in pdfs}
        results: Dict[str, Union[dict, ParseFailure]] = {}
        for key, data in pdfs.items():
            results.update(convert_batch({key: data}, workdir / key, options))
        return results

    results = {}
    for key in pdfs:
        output = next(out_dir.rglob(f"{key}.json"), None)
        if output is None:
            results[key] = ParseFailure("PARSE_ERROR", "OpenDataLoader produced no output file")
            continue
        try:
            results[key] = json.loads(output.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            results[key] = ParseFailure("PARSE_ERROR", f"unreadable JSON output: {_short(exc)}")
    return results


def normalize(doc: Dict[str, Any]) -> ParsedDocument:
    """Flatten OpenDataLoader JSON into elements, keeping its reading order."""
    try:
        page_count = int(doc.get("number of pages") or 0)
    except (TypeError, ValueError):
        page_count = 0
    elements: List[Element] = []
    for node in doc.get("kids") or []:
        _walk(node, elements)
    return ParsedDocument(page_count=page_count, elements=elements)


def validate(parsed: ParsedDocument, max_pages: int) -> ParsedDocument:
    if parsed.page_count > max_pages:
        raise ParseFailure("LIMIT_EXCEEDED", f"{parsed.page_count} pages, limit {max_pages}")
    for element in parsed.elements:
        if not 1 <= element.page <= parsed.page_count:
            raise ParseFailure("PARSE_ERROR", f"element on page {element.page} outside 1..{parsed.page_count}")
    chars = sum(element.char_count() for element in parsed.elements)
    if chars < MIN_TEXT_CHARS:
        raise ParseFailure("PARSE_EMPTY", f"{chars} characters of text, minimum {MIN_TEXT_CHARS}")
    return parsed


def _walk(node: Any, out: List[Element]) -> None:
    if not isinstance(node, dict):
        return
    kind = str(node.get("type") or "").strip().lower()
    if kind in SKIPPED_TYPES:
        return
    page, bbox = _page(node), _bbox(node)

    if kind == "list":
        items = [text for text in (_text_of(item) for item in node.get("list items") or []) if text]
        if items:
            out.append(Element("list", page, bbox, items=items))
        return
    if kind == "table":
        raw_rows = [row for row in node.get("rows") or [] if isinstance(row, dict)]
        rows = [[_text_of(cell) for cell in row.get("cells") or []] for row in raw_rows]
        rows = [row for row in rows if any(row)]
        if rows:
            # OpenDataLoader flags header cells with `is_header`; without the flag, assume a header row.
            first_cells = (raw_rows[0].get("cells") or []) if raw_rows else []
            has_header = all(bool(cell.get("is_header", True)) for cell in first_cells if isinstance(cell, dict))
            out.append(Element("table", page, bbox, rows=rows, has_header=has_header))
        return

    text = _clean(node.get("content"))
    if kind == "heading":
        if text:
            out.append(Element("heading", page, bbox, text=text, heading_level=_heading_level(node)))
        return
    if text:
        out.append(Element(kind or "paragraph", page, bbox, text=text))
        return
    for kid in node.get("kids") or []:  # text blocks and any other container
        _walk(kid, out)


def _text_of(node: Any) -> str:
    """Text of a list item or table cell, including nested elements."""
    if not isinstance(node, dict) or str(node.get("type") or "").lower() in SKIPPED_TYPES:
        return ""
    parts = [_clean(node.get("content"))]
    for key in ("kids", "list items"):
        parts.extend(_text_of(kid) for kid in node.get(key) or [])
    for row in node.get("rows") or []:
        if isinstance(row, dict):
            parts.extend(_text_of(cell) for cell in row.get("cells") or [])
    return " ".join(part for part in parts if part)


def _clean(value: Any) -> str:
    return " ".join(str(value).split()) if value else ""


def _page(node: Dict[str, Any]) -> int:
    try:
        return int(node.get("page number"))
    except (TypeError, ValueError):
        return 0


def _bbox(node: Dict[str, Any]) -> Optional[List[float]]:
    box = node.get("bounding box")
    if isinstance(box, (list, tuple)) and len(box) == 4:
        try:
            return [round(float(v), 2) for v in box]
        except (TypeError, ValueError):
            return None
    return None


def _heading_level(node: Dict[str, Any]) -> int:
    try:
        return max(int(node.get("heading level")), 1)
    except (TypeError, ValueError):
        return 1  # e.g. only `level: "Title"` is present


def _short(exc: BaseException) -> str:
    return " ".join(str(exc).split())[:300] or type(exc).__name__
