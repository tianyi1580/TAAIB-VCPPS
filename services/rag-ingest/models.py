"""
Data passed between the ingestion stages: source files, parsed elements and chunks.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


@dataclass(frozen=True)
class SourceApproval:
    """The platform's decision on a document's use by AI, as the document source reports it."""

    approved: bool
    approver_user_id: str = ""
    approver_name: str = ""
    approver_role: str = ""
    approved_at: str = ""


@dataclass
class SourceDocument:
    """One file listed by a source, together with the BaSyx slot it came from."""

    tenant_id: str
    vcpps_id: str
    aas_shell_id: str
    submodel_id: str
    submodel_kind: str
    id_short: str
    doc_type: str
    filename: str
    mime_type: str
    data: bytes
    sku_id: Optional[str] = None
    site_id: Optional[str] = None
    plant_id: Optional[str] = None
    basyx_meta: Dict[str, Any] = field(default_factory=dict)
    # Where the document was uploaded: `vcpps` (attached to the AAS) or `erp`.
    source_system: str = "vcpps"
    # None: the source carries no approval (test fixtures); approval then comes from `sync --approve`.
    approval: Optional[SourceApproval] = None

    @property
    def slot(self) -> tuple:
        return (self.submodel_id, self.id_short)


@dataclass
class Element:
    """One OpenDataLoader content element, flattened for chunking.

    Lists keep their items and tables keep their rows, so the chunker can split them
    between items or rows instead of mid-text. `has_header` says whether a table's first
    row is a header row, which the chunker repeats when it splits the table.
    """

    type: str
    page: int
    bbox: Optional[List[float]]
    text: str = ""
    heading_level: Optional[int] = None
    items: List[str] = field(default_factory=list)
    rows: List[List[str]] = field(default_factory=list)
    has_header: bool = True

    def char_count(self) -> int:
        return len(self.text) + sum(len(i) for i in self.items) + sum(len(c) for row in self.rows for c in row)


@dataclass
class ParsedDocument:
    page_count: int
    elements: List[Element]
    ocr: bool = False  # True when the text was read from page images, not from the PDF text layer


class ParseFailure(Exception):
    """The parser could not produce usable text. `code` is the failure code."""

    def __init__(self, code: str, message: str):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message


@dataclass
class Chunk:
    chunk_index: int
    text: str
    heading_path: List[str]
    element_types: List[str]
    locations: List[Dict[str, Any]]
    token_count: int

    @property
    def page_start(self) -> int:
        return min(loc["page"] for loc in self.locations)
