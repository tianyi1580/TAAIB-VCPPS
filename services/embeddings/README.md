# embeddings

Local embeddings service for the RAG Documents source (task DOC-02; api.md §3.2,
data-model §5). It serves `BAAI/bge-small-en-v1.5` (384 dimensions, 512-token input, MIT)
on CPU. The weights are downloaded at image build time and pinned to one Hugging Face
revision, so nothing is fetched at runtime.

| Method | Path | Request | Response |
|---|---|---|---|
| POST | `/embed` | `{texts: [...], kind: "query" \| "passage"}`, at most 64 texts | `{vectors, model, revision, dim, truncated}` |
| POST | `/tokenize` | `{texts: [...]}`, at most 64 texts | `{counts}`, without `[CLS]`/`[SEP]` |
| GET | `/health` | — | `{status, model, revision, dim}` |

Queries get the model's retrieval prefix; passages are embedded as they are. Vectors are
L2-normalised. `truncated` is true when a text plus the special tokens exceeds 512 tokens.

Run it with the local RAG stack (`intelligence/docker-compose.rag-local.yml`). Unit tests,
inside the image:

```bash
docker-compose -f intelligence/docker-compose.rag-local.yml run --rm embeddings python -m unittest discover -s tests -t .
```
