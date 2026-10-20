"""
Client for the local embeddings service (api.md §3.2, data-model §5).

Passages are embedded in batches of 32 (architecture §5). The same service counts
tokens with the model's tokenizer, so `EmbeddingsClient` is also the chunker's
`TokenCounter`.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any, Dict, List, Sequence, Tuple

EMBED_BATCH = 32
TOKENIZE_BATCH = 64


class EmbeddingsError(Exception):
    pass


class EmbeddingsClient:
    def __init__(self, base_url: str, expected_dim: int, timeout: float = 60.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.expected_dim = expected_dim
        self.timeout = timeout

    def health(self) -> Dict[str, Any]:
        return self._request("GET", "/health")

    def count(self, texts: Sequence[str]) -> List[int]:
        counts: List[int] = []
        for start in range(0, len(texts), TOKENIZE_BATCH):
            batch = list(texts[start:start + TOKENIZE_BATCH])
            result = self._request("POST", "/tokenize", {"texts": batch})
            if len(result.get("counts") or []) != len(batch):
                raise EmbeddingsError("/tokenize returned a different number of counts than texts")
            counts.extend(int(c) for c in result["counts"])
        return counts

    def embed(self, texts: Sequence[str], kind: str = "passage") -> Tuple[List[List[float]], str]:
        """Return one vector per text and the model label `model@revision`."""
        vectors: List[List[float]] = []
        model = ""
        for start in range(0, len(texts), EMBED_BATCH):
            batch = list(texts[start:start + EMBED_BATCH])
            result = self._request("POST", "/embed", {"texts": batch, "kind": kind})
            batch_vectors = result.get("vectors") or []
            if len(batch_vectors) != len(batch):
                raise EmbeddingsError("/embed returned a different number of vectors than texts")
            if int(result.get("dim") or 0) != self.expected_dim:
                raise EmbeddingsError(f"/embed returned dim {result.get('dim')}, the collection expects {self.expected_dim}")
            vectors.extend(batch_vectors)
            model = f"{result.get('model')}@{result.get('revision')}"
        return vectors, model

    def _request(self, method: str, path: str, body: Any = None) -> Dict[str, Any]:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        request = urllib.request.Request(
            self.base_url + path, data=data, method=method, headers={"Content-Type": "application/json"}
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:
            raise EmbeddingsError(f"{method} {path} failed: {exc}") from exc
