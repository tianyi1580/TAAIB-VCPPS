"""
Token counting for the chunk limits (data-model §4, rule 8).

Real ingestion counts with the embedding model's tokenizer through the embeddings
service (`EmbeddingsClient.count`). `ApproxTokenCounter` is an offline estimate for
`--dry-run --approx-tokens` previews; it is never used to index.
"""

from __future__ import annotations

import math
import re
from typing import List, Protocol, Sequence

_PIECE = re.compile(r"\w+|[^\w\s]")


class TokenCounter(Protocol):
    def count(self, texts: Sequence[str]) -> List[int]:
        ...


class ApproxTokenCounter:
    """Counts one token per punctuation mark and one per four characters of a word.

    This overestimates WordPiece on English text, so preview chunks come out slightly
    smaller than real ones, never larger. Like WordPiece, it is additive over
    whitespace-joined texts.
    """

    def count(self, texts: Sequence[str]) -> List[int]:
        return [
            sum(max(1, math.ceil(len(p) / 4)) if p[0].isalnum() or p[0] == "_" else 1 for p in _PIECE.findall(t))
            for t in texts
        ]
