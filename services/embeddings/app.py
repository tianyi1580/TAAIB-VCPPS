"""
Local embeddings service for the RAG Documents source (api.md §3.2, data-model §5).

Serves BAAI/bge-small-en-v1.5 on CPU with sentence-transformers. The weights are baked
into the image at build time and pinned to one Hugging Face revision, so nothing is
downloaded at runtime. Vectors are L2-normalised, so Qdrant can use cosine distance.
"""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from typing import Any, Callable, Dict, List, Literal

from fastapi import FastAPI
from pydantic import BaseModel, Field

MODEL_NAME = os.getenv("EMBEDDING_MODEL", "BAAI/bge-small-en-v1.5")
MODEL_REVISION = os.getenv("EMBEDDING_MODEL_REVISION", "unknown")
MODEL_PATH = os.getenv("EMBEDDING_MODEL_PATH", MODEL_NAME)
EMBEDDING_DIM = int(os.getenv("EMBEDDING_DIM", "384"))
EMBED_BATCH = int(os.getenv("EMBED_BATCH", "32"))
MAX_TEXTS = 64
# bge's retrieval instruction is added to queries only; passages are embedded as they are.
QUERY_PREFIX = "Represent this sentence for searching relevant passages: "


class EmbedRequest(BaseModel):
    texts: List[str] = Field(min_length=1, max_length=MAX_TEXTS)
    kind: Literal["query", "passage"] = "passage"


class TokenizeRequest(BaseModel):
    texts: List[str] = Field(min_length=1, max_length=MAX_TEXTS)


class Encoder:
    """The sentence-transformers model, loaded once per process."""

    def __init__(self, path: str) -> None:
        from sentence_transformers import SentenceTransformer  # heavy import, kept out of the unit tests

        self.model = SentenceTransformer(path, device="cpu")
        self.max_tokens = int(self.model.max_seq_length)

    @property
    def dim(self) -> int:
        return int(self.model.get_sentence_embedding_dimension())

    def encode(self, texts: List[str]) -> List[List[float]]:
        vectors = self.model.encode(texts, batch_size=EMBED_BATCH, normalize_embeddings=True, convert_to_numpy=True)
        return vectors.astype("float32").tolist()

    def count(self, texts: List[str]) -> List[int]:
        """Tokens per text without [CLS]/[SEP]. The chunker's 480-token limit leaves room for them and the prefix."""
        return [len(ids) for ids in self.model.tokenizer(texts, add_special_tokens=False)["input_ids"]]


def embed(encoder: Any, request: EmbedRequest) -> Dict[str, Any]:
    texts = [QUERY_PREFIX + text for text in request.texts] if request.kind == "query" else list(request.texts)
    vectors = encoder.encode(texts)
    return {
        "vectors": vectors,
        "model": MODEL_NAME,
        "revision": MODEL_REVISION,
        "dim": len(vectors[0]),
        "truncated": [count + 2 > encoder.max_tokens for count in encoder.count(texts)],
    }


def tokenize(encoder: Any, request: TokenizeRequest) -> Dict[str, Any]:
    return {"counts": encoder.count(list(request.texts))}


def health(encoder: Any) -> Dict[str, Any]:
    return {"status": "ok", "model": MODEL_NAME, "revision": MODEL_REVISION, "dim": encoder.dim}


def create_app(load_encoder: Callable[[], Any] = lambda: Encoder(MODEL_PATH)) -> FastAPI:
    state: Dict[str, Any] = {}

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        encoder = load_encoder()
        if encoder.dim != EMBEDDING_DIM:
            raise RuntimeError(f"{MODEL_NAME} produces {encoder.dim}-dim vectors but EMBEDDING_DIM is {EMBEDDING_DIM}")
        state["encoder"] = encoder
        yield

    app = FastAPI(title="TAAIB embeddings", lifespan=lifespan)

    @app.get("/health")
    def get_health():
        return health(state["encoder"])

    @app.post("/embed")
    def post_embed(request: EmbedRequest):
        return embed(state["encoder"], request)

    @app.post("/tokenize")
    def post_tokenize(request: TokenizeRequest):
        return tokenize(state["encoder"], request)

    return app


app = create_app()
