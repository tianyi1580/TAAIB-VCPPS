"""
rag-ingest configuration, read from the environment.
"""

from __future__ import annotations

import os
from dataclasses import dataclass


class ConfigError(Exception):
    """A setting, the manifest or a backing service is unusable. The CLI exits with code 2."""


def _int_env(name: str, default: int) -> int:
    raw = os.getenv(name, str(default))
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} must be an integer, got {raw!r}") from exc


@dataclass(frozen=True)
class Settings:
    mongo_uri: str
    mongo_db_name: str
    qdrant_url: str
    qdrant_collection: str
    embeddings_url: str
    embedding_dim: int
    max_file_mb: int
    max_pages: int
    ocr_url: str
    ocr_timeout_ms: int

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            mongo_uri=os.getenv("MONGO_URI", "mongodb://localhost:27017"),
            mongo_db_name=os.getenv("MONGO_DB_NAME", "plant_knowledge"),
            qdrant_url=os.getenv("QDRANT_URL", "http://qdrant:6333"),
            qdrant_collection=os.getenv("QDRANT_COLLECTION", "rag_chunks__bge_small_en_v1_5__384"),
            embeddings_url=os.getenv("EMBEDDINGS_URL", "http://embeddings:8080"),
            embedding_dim=_int_env("EMBEDDING_DIM", 384),
            max_file_mb=_int_env("INGEST_MAX_FILE_MB", 50),
            max_pages=_int_env("INGEST_MAX_PAGES", 500),
            # OCR is off unless a local OpenDataLoader hybrid server is named here.
            ocr_url=os.getenv("INGEST_OCR_URL", "").strip(),
            ocr_timeout_ms=_int_env("INGEST_OCR_TIMEOUT_MS", 600000),
        )
