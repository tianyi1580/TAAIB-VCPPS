# rag-ingest

One-shot ingestion job for the RAG Documents source (R) of the five-source workbench. It
reads one vCPPS's documents, parses the PDFs with
[OpenDataLoader PDF](https://github.com/opendataloader-project/opendataloader-pdf), cuts them
into chunks, embeds the chunks with the local embeddings service and indexes them in Qdrant.
MongoDB (`plant_knowledge`) is the system of record; Qdrant only holds vectors and filter fields.

This first version implements `sync` from a fixture folder, and `status`.

## Status

| Done | Not yet |
|---|---|
| Content-derived IDs, document registry and lifecycle | Live vcpps-api source |
| OpenDataLoader batch parsing and validation | `approve`, `retire`, `reindex` commands |
| Structure-aware chunking | Search API in ws-d |
| Embeddings client, Qdrant writer (REST) | Deployment compose and CI wiring |
| `sync --source`, `sync --dry-run`, `status` | |
| Local stack `intelligence/docker-compose.rag-local.yml` with `services/embeddings` | |

## Run

Locally, with Python 3.10+ and a Java 11+ runtime on the `PATH`:

```bash
pip install -r services/rag-ingest/requirements.txt
python services/rag-ingest/cli.py sync --tenant tenant-A --vcpps vcpps-line-01 \
  --source fixtures/tenant-A/line-01 --dry-run --approx-tokens --offline
```

`--dry-run` parses and chunks the PDFs and prints what would be indexed, writing nothing.
`--approx-tokens` estimates tokens instead of calling the embeddings service, and
`--offline` skips MongoDB and treats the registry as empty, so this preview needs no
service at all. Both flags are refused without `--dry-run`.

With the local stack (MongoDB, Qdrant and the embeddings service in Docker), from the
repository root:

```bash
python services/rag-ingest/tests/make_local_fixtures.py   # sample PDFs in services/rag-ingest/.local-fixtures
docker-compose -f intelligence/docker-compose.rag-local.yml up -d mongo qdrant embeddings
docker-compose -f intelligence/docker-compose.rag-local.yml run --rm rag-ingest \
  sync --tenant tenant-A --vcpps vcpps-line-01 --source /fixtures/tenant-A/line-01 --approve --by test@example.com
```

Set `RAG_FIXTURES` to mount another fixture folder at `/fixtures`.

## Commands

| Command | What it does |
|---|---|
| `sync --tenant T --vcpps V --source DIR [--approve --by EMAIL] [--dry-run [--approx-tokens] [--offline]]` | Register new or changed files, parse them in one OpenDataLoader run, chunk, embed and index. Supersede changed slots, retire slots missing from the listing. |
| `status --vcpps V [--tenant T]` | Print the registry table of one vCPPS. |

`sync` prints the job ID, the counts (`listed`, `skipped_unchanged`, `registered`, `indexed`,
`failed`, `unsupported`, `superseded`, `retired`) and one line per document.

| Exit code | Meaning |
|---|---|
| 0 | OK |
| 1 | At least one listed document is `failed` |
| 2 | Configuration, manifest or service error |
| 3 | The source belongs to another tenant or vCPPS |

The fixture folder holds the PDFs and a `manifest.json` that names each file's BaSyx slot;
the format is in the docstring of `source_fixture.py`.

## Configuration

| Variable | Default |
|---|---|
| `MONGO_URI`, `MONGO_DB_NAME` | `mongodb://localhost:27017`, `plant_knowledge` |
| `QDRANT_URL`, `QDRANT_COLLECTION` | `http://qdrant:6333`, `rag_chunks__bge_small_en_v1_5__384` |
| `EMBEDDINGS_URL`, `EMBEDDING_DIM` | `http://embeddings:8080`, `384` |
| `INGEST_MAX_FILE_MB`, `INGEST_MAX_PAGES` | `50`, `500` |
| `INGEST_OCR_URL`, `INGEST_OCR_TIMEOUT_MS` | empty (OCR off), `600000` |

## OCR for scanned PDFs (optional)

Without `INGEST_OCR_URL` nothing changes: a PDF without a text layer fails with `PARSE_EMPTY`.
With it, such a PDF is converted a second time through a local OpenDataLoader hybrid server
(`services/rag-ocr`, docling with EasyOCR, CPU). PDFs that have text never go to the server.

```bash
docker-compose -f intelligence/docker-compose.rag-local.yml --profile ocr up -d rag-ocr
INGEST_OCR_URL=http://rag-ocr:5002 docker-compose -f intelligence/docker-compose.rag-local.yml run --rm rag-ingest sync ...
```

- The document record gets `parser.ocr: true`, so it is known that the text was read from page images.
  Pages and bounding boxes are kept as for any other document.
- A document that failed with `PARSE_EMPTY` or `OCR_ERROR` is tried again on the next `sync` once OCR is configured.
- If the server cannot be reached or fails, the document fails with `OCR_ERROR`; if OCR finds
  under 200 characters, it stays `PARSE_EMPTY`. There is no silent fallback.
- The server image is several GB and downloads its models on first start into the `rag-ocr-models`
  volume. It is in the local stack only and is not part of any deployment or of CI.
- OCR text can contain reading errors. Documents still need approval before they are searchable.

## Edge cases

- `header`, `footer` and `image` elements are skipped. Captions are kept as text.
- A parse failure is not retried while the file is unchanged, because the same bytes fail
  the same way (except a file without text once OCR is configured, see above). Embedding and indexing failures are retried on the next `sync`.
- A document that failed at embedding or indexing keeps no cards and no points.
- A listing with no documents retires nothing, since an empty listing is more likely a
  source error than a vCPPS whose every document was removed.
- If a slot gets an earlier file back, that earlier version is reopened (its IDs are
  content-derived) and the current one is superseded.
- `sync --approve` approves the documents indexed in that run only.
  It is meant for test data: the record says `approval_source: ingest_cli` and carries no
  approver role, because the command line cannot check one. In the platform a tenant admin
  approves a document for AI use; that approval is recorded with `approval_source: platform`,
  the approver and the approver's role.
- When the source reports the platform's approval (the live vcpps-api listing), `sync`
  mirrors it onto the document, its cards and its points on every run, also for unchanged
  files: approved by an Admin with a named approver → `approved`, `approval_source: platform`;
  anything else, including an approval withdrawn in the platform → `pending`. `--approve`
  is refused for such a source. If Qdrant rejects an approval, the document keeps its old
  state, the job exits 1 and the next `sync` retries. A withdrawal updates the document and
  its cards first, so the document leaves search even if Qdrant rejects the update (the job
  still exits 1); search re-checks the cards and drops the stale point.
- The live listing maps `approvedForAi`, `approverRole`, `approverUserId`, `approverName` and
  `approvedAt`; a missing or non-boolean flag is not approved and empty strings are absent.
- A Tenant Admin can also approve from the Workbench Documents panel
  (`POST /rag/documents/{doc_id}/ai-approval` on ws-b). ws-a writes the approval to the
  vCPPS document API as the signed-in user, and ws-d mirrors the recorded answer at once;
  if that mirror fails, the next `sync` applies it.
- Each document record carries `source_system`: `vcpps` for a file attached to the AAS
  (the default) or `erp`. Documents from both are kept per vCPPS.

## Tests

```bash
cd services/rag-ingest
python -m unittest discover -s tests -t .
```

The unit tests need no services. `tests/test_integration_odl.py` runs the real parser on
generated PDFs and is skipped unless `opendataloader-pdf` and Java are installed.
`tests/test_e2e_services.py` runs a full sync cycle (indexing, an unchanged re-run, a
superseded file, a failed scan) against the local stack,
in its own database and collection that it drops afterwards:

```bash
docker-compose -f intelligence/docker-compose.rag-local.yml run --rm -e RAG_E2E=1 \
  --entrypoint python rag-ingest -m unittest tests.test_e2e_services -v
```


## Reviewed database provisioning

Normal `sync` uses a document writer and no longer creates MongoDB indexes. Before a reviewed persistent run, an administrator applies the collection validators/indexes in `scripts/track1-review/bootstrap-knowledge.js` to the approved Database VM `plant_knowledge`. The registry rejects the platform's `vcpps` database. The local lifecycle test provisions its own isolated test database explicitly; this does not authorize production provisioning. See the review runbook for the container and live-source gates.
