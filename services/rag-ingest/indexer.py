"""
Qdrant writer over the REST API.

Qdrant is an index only: points carry the vector and the filter payload, never text.
The point ID is the chunk ID, so re-ingesting a file overwrites the same points.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List

PAYLOAD_FIELDS = (
    "tenant_id", "vcpps_id", "aas_shell_id", "submodel_kind", "id_short", "sku_id",
    "doc_id", "doc_type", "status", "approval_status", "page_start",
)
KEYWORD_INDEXES = ("tenant_id", "vcpps_id", "status", "approval_status", "submodel_kind", "id_short", "doc_id")
UPSERT_BATCH = 64


class QdrantError(Exception):
    pass


class QdrantIndexer:
    def __init__(self, base_url: str, collection: str, dim: int, timeout: float = 30.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.collection = collection
        self.dim = dim
        self.timeout = timeout

    def ensure_collection(self) -> None:
        """Create the collection and its keyword payload indexes if they are missing."""
        info = self._request("GET", self._path(), allow_404=True)
        if info is None:
            self._request("PUT", self._path(), {"vectors": {"size": self.dim, "distance": "Cosine"}})
            schema: Dict[str, Any] = {}
        else:
            result = info.get("result") or {}
            size = (((result.get("config") or {}).get("params") or {}).get("vectors") or {}).get("size")
            if size != self.dim:
                raise QdrantError(f"collection {self.collection} has vector size {size}, expected {self.dim}")
            schema = result.get("payload_schema") or {}
        for name in KEYWORD_INDEXES:
            if name not in schema:
                self._request("PUT", self._path("/index") + "?wait=true", {"field_name": name, "field_schema": "keyword"})

    def upsert(self, points: List[Dict[str, Any]]) -> None:
        for start in range(0, len(points), UPSERT_BATCH):
            self._request("PUT", self._path("/points") + "?wait=true", {"points": points[start:start + UPSERT_BATCH]})

    def set_approval(self, doc_id: str, approval: str) -> None:
        self._request("POST", self._path("/points/payload") + "?wait=true",
                      {"payload": {"approval_status": approval}, "filter": _doc_filter(doc_id)})

    def delete_doc(self, doc_id: str) -> None:
        self._request("POST", self._path("/points/delete") + "?wait=true", {"filter": _doc_filter(doc_id)})

    def count_doc(self, doc_id: str) -> int:
        result = self._request("POST", self._path("/points/count"), {"filter": _doc_filter(doc_id), "exact": True})
        return int(((result or {}).get("result") or {}).get("count") or 0)

    def _path(self, suffix: str = "") -> str:
        return f"/collections/{urllib.parse.quote(self.collection, safe='')}{suffix}"

    def _request(self, method: str, path: str, body: Any = None, allow_404: bool = False) -> Any:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        request = urllib.request.Request(
            self.base_url + path, data=data, method=method, headers={"Content-Type": "application/json"}
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return json.loads(response.read().decode("utf-8") or "{}")
        except urllib.error.HTTPError as exc:
            if allow_404 and exc.code == 404:
                return None
            raise QdrantError(f"{method} {path} returned HTTP {exc.code}") from exc
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:
            raise QdrantError(f"{method} {path} failed: {exc}") from exc


def _doc_filter(doc_id: str) -> Dict[str, Any]:
    return {"must": [{"key": "doc_id", "match": {"value": doc_id}}]}


def point_payload(card: Dict[str, Any], page_start: int) -> Dict[str, Any]:
    payload = {name: card.get(name) for name in PAYLOAD_FIELDS if name not in ("status", "page_start")}
    payload["status"] = "active"
    payload["page_start"] = page_start
    return payload
