"""
Structure-aware chunking over OpenDataLoader elements (D-10, data-model §4).

1. Elements are walked in reading order with a heading path updated by headings.
2. A heading of level <= 2 starts a new chunk. Otherwise a new chunk starts when the
   next element would push the chunk past TARGET_TOKENS.
3. No chunk exceeds MAX_TOKENS: an oversized paragraph is split at sentence
   boundaries, an oversized list between items.
4. A table is its own chunk. An oversized table is split between rows, with the
   header row repeated if the table has one. A row is only split if it alone exceeds
   MAX_TOKENS.
5. The last sentence of a chunk (<= OVERLAP_MAX_TOKENS) is repeated at the start of
   the next chunk in the same section.
6. A chunk covers at most two consecutive pages. `locations` lists the page and bbox
   of every element in it, in order.

Token counts are summed per sentence, item or row. That is exact for tokenizers that
split on whitespace first, such as WordPiece (bge-small).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import List, Optional, Sequence, Tuple

from models import Chunk, Element
from tokens import TokenCounter

TARGET_TOKENS = 350
MAX_TOKENS = 480
OVERLAP_MAX_TOKENS = 40
SECTION_HEADING_LEVEL = 2

_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[\"'(\[]?[A-Z0-9])")
_WORD_WINDOW_FALLBACK_CHARS = 200


def split_sentences(text: str) -> List[str]:
    return [s for s in (part.strip() for part in _SENTENCE_END.split(text)) if s]


def embed_text(doc_title: str, chunk: Chunk) -> str:
    """Text sent to the embedder: title and heading path as a prefix. Stored text has none."""
    prefix = " > ".join(part for part in [doc_title, *chunk.heading_path] if part)
    return f"{prefix}\n{chunk.text}" if prefix else chunk.text


def chunk_document(elements: Sequence[Element], counter: TokenCounter) -> List[Chunk]:
    elements = [element for element in elements if element.char_count()]
    units = _count_units(elements, counter)
    return _Assembler().run(elements, units)


@dataclass
class _Unit:
    """A sentence, list item, table row or heading: the smallest piece the chunker moves."""

    text: str
    tokens: int


@dataclass
class _Piece:
    """All or part of one element inside one chunk."""

    element: Element
    units: List[_Unit]
    continued: bool = False

    @property
    def tokens(self) -> int:
        return sum(unit.tokens for unit in self.units)

    @property
    def text(self) -> str:
        joiner = "\n" if self.element.type in ("list", "table") else " "
        return joiner.join(unit.text for unit in self.units)


@dataclass
class _Draft:
    heading_path: List[str]
    overlap: Optional[_Unit] = None
    pieces: List[_Piece] = field(default_factory=list)

    @property
    def tokens(self) -> int:
        return (self.overlap.tokens if self.overlap else 0) + sum(piece.tokens for piece in self.pieces)

    @property
    def has_body(self) -> bool:
        return any(piece.element.type != "heading" for piece in self.pieces)

    def accepts_page(self, page: int) -> bool:
        if not self.pieces:
            return True
        first = min(piece.element.page for piece in self.pieces)
        return first <= page <= first + 1


class _Assembler:
    def __init__(self) -> None:
        self.chunks: List[Chunk] = []
        self.stack: List[Tuple[int, str]] = []
        self.draft = _Draft(heading_path=[])

    @property
    def path(self) -> List[str]:
        return [text for _, text in self.stack]

    def run(self, elements: Sequence[Element], units: Sequence[List[_Unit]]) -> List[Chunk]:
        for element, element_units in zip(elements, units):
            if element.type == "heading":
                self._heading(element, element_units)
            elif element.type == "table":
                self._table(element, element_units)
            else:
                self._text(element, element_units)
        self._flush()
        return self.chunks

    def _heading(self, element: Element, units: List[_Unit]) -> None:
        level = element.heading_level or 1
        self.stack = [(lvl, text) for lvl, text in self.stack if lvl < level] + [(level, element.text)]
        if level <= SECTION_HEADING_LEVEL:
            self._flush()
        self._text(element, units)

    def _table(self, element: Element, units: List[_Unit]) -> None:
        self._flush()
        header = units[0] if element.has_header else None
        part = [units[0]]
        for row in units[1:]:
            if sum(unit.tokens for unit in part) + row.tokens <= MAX_TOKENS:
                part.append(row)
                continue
            if not (len(part) == 1 and part[0] is header):  # never emit a header alone
                self._emit(_Draft(self.path, pieces=[_Piece(element, part)]))
            fits_header = header is not None and header.tokens + row.tokens <= MAX_TOKENS
            part = [header, row] if fits_header else [row]
        self._emit(_Draft(self.path, pieces=[_Piece(element, part)]))

    def _text(self, element: Element, units: List[_Unit]) -> None:
        if self.draft.pieces and not self.draft.accepts_page(element.page):
            self._break()
        elif self.draft.has_body and self.draft.tokens + sum(u.tokens for u in units) > TARGET_TOKENS:
            self._break()

        remaining, continued = list(units), False
        while remaining:
            room = MAX_TOKENS - self.draft.tokens
            take: List[_Unit] = []
            for unit in remaining:
                if sum(u.tokens for u in take) + unit.tokens > room:
                    break
                take.append(unit)
            if not take:
                if self.draft.pieces:
                    self._break()
                elif self.draft.overlap:
                    self.draft.overlap = None
                else:
                    raise AssertionError("unit larger than MAX_TOKENS")  # _fit prevents this
                continue
            self.draft.pieces.append(_Piece(element, take, continued))
            remaining = remaining[len(take):]
            if remaining:
                self._break()
                continued = True

    def _break(self) -> None:
        """End the chunk inside a section and carry its last sentence over."""
        previous = self.draft
        self._flush()
        self.draft.overlap = _overlap_of(previous)

    def _flush(self) -> None:
        if self.draft.has_body:
            self._emit(self.draft)
        self.draft = _Draft(heading_path=self.path)

    def _emit(self, draft: _Draft) -> None:
        body = "\n".join(piece.text for piece in draft.pieces)
        if draft.overlap:
            first = draft.pieces[0]
            joiner = " " if first.continued and first.element.type not in ("list", "table") else "\n"
            body = draft.overlap.text + joiner + body
        locations: List[dict] = []
        for piece in draft.pieces:
            location = {"page": piece.element.page, "bbox": piece.element.bbox}
            if not locations or locations[-1] != location:
                locations.append(location)
        self.chunks.append(Chunk(
            chunk_index=len(self.chunks),
            text=body,
            heading_path=list(draft.heading_path),
            element_types=list(dict.fromkeys(piece.element.type for piece in draft.pieces)),
            locations=locations,
            token_count=draft.tokens,
        ))


def _overlap_of(draft: _Draft) -> Optional[_Unit]:
    if not draft.has_body or draft.pieces[-1].element.type in ("heading", "table"):
        return None
    last = draft.pieces[-1].units[-1]
    return last if last.tokens <= OVERLAP_MAX_TOKENS else None


def _raw_units(element: Element) -> List[str]:
    if element.type == "table":
        return [" | ".join(row) for row in element.rows]
    if element.type == "list":
        return list(element.items)
    if element.type == "heading":
        return [element.text]
    return split_sentences(element.text) or [element.text]


def _count_units(elements: Sequence[Element], counter: TokenCounter) -> List[List[_Unit]]:
    raw = [_raw_units(element) for element in elements]
    flat = [text for texts in raw for text in texts]
    counts = iter(counter.count(flat) if flat else [])
    units = [[_Unit(text, next(counts)) for text in texts] for texts in raw]
    return [_fit(element_units, counter) for element_units in units]


def _fit(units: List[_Unit], counter: TokenCounter) -> List[_Unit]:
    """Split every unit over MAX_TOKENS: into sentences first, then into word windows."""
    out: List[_Unit] = []
    for unit in units:
        if unit.tokens <= MAX_TOKENS:
            out.append(unit)
            continue
        sentences = split_sentences(unit.text)
        if len(sentences) > 1:
            out.extend(_fit(_counted(sentences, counter), counter))
            continue
        words = unit.text.split()
        if len(words) <= 1:
            text = unit.text
            words = [text[i:i + _WORD_WINDOW_FALLBACK_CHARS] for i in range(0, len(text), _WORD_WINDOW_FALLBACK_CHARS)]
        out.extend(_windows(_counted(words, counter)))
    return out


def _counted(texts: List[str], counter: TokenCounter) -> List[_Unit]:
    return [_Unit(text, tokens) for text, tokens in zip(texts, counter.count(texts))]


def _windows(words: List[_Unit]) -> List[_Unit]:
    windows: List[_Unit] = []
    current: List[_Unit] = []
    for word in words:
        if current and sum(w.tokens for w in current) + word.tokens > MAX_TOKENS:
            windows.append(_Unit(" ".join(w.text for w in current), sum(w.tokens for w in current)))
            current = []
        current.append(word)
    if current:
        windows.append(_Unit(" ".join(w.text for w in current), sum(w.tokens for w in current)))
    return windows
