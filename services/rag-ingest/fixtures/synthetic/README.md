# Synthetic document corpus

Generated PDFs for local ingestion, citation and scope-isolation testing. All
line names, procedures, values and identifiers are fictional. Every text page
is labelled synthetic; none is an actual production instruction.

| Tenant | vCPPS | Fictional line | Text PDFs | Image-only PDFs |
| --- | --- | --- | --- | --- |
| tenant-a | line-01 | Amber Carton Line | 4 | 1 |
| tenant-a | line-02 | Cobalt Pouch Line | 4 | 0 |
| tenant-b | line-03 | Violet Tray Line | 4 | 0 |

Each scope has an operating manual (4 pages), changeover SOP (2 pages),
maintenance guide (2 pages) and isolation canary (1 page). The manuals contain
different startup tokens, operating limits, alarm thresholds and inspection
intervals so scope switches yield distinct expected answers. Tables exercise
structured parsing. Each canary marker occurs only in its owning document.

`tenant-a/line-01/scanned-vendor-note.pdf` is a visible raster page without a PDF
text layer. With OCR disabled (the default) it must fail with `PARSE_EMPTY` and produce zero
knowledge cards and vector points. With `INGEST_OCR_URL` set it is read through OCR. The other twelve PDFs contain extractable text.

## Generate and verify

From the repository root:

```bash
python3 -m venv /tmp/taaib-fixtures-venv
/tmp/taaib-fixtures-venv/bin/pip install -r scripts/rag_fixtures/requirements-fixtures.txt
/tmp/taaib-fixtures-venv/bin/python scripts/rag_fixtures/verify_synthetic_corpus.py
/tmp/taaib-fixtures-venv/bin/python -m pytest scripts/rag_fixtures/tests -q

# Regenerate checked-in assets after deliberately changing their authoring source.
/tmp/taaib-fixtures-venv/bin/python scripts/rag_fixtures/generate_synthetic_corpus.py

# Or generate and verify an independent copy.
/tmp/taaib-fixtures-venv/bin/python scripts/rag_fixtures/generate_synthetic_corpus.py --output /tmp/taaib-synthetic-pdfs
/tmp/taaib-fixtures-venv/bin/python scripts/rag_fixtures/verify_synthetic_corpus.py --root /tmp/taaib-synthetic-pdfs
```

ReportLab generates the PDFs; pypdf independently checks their contents. Pinned
generation dependencies and fixed metadata make regeneration byte-for-byte
reproducible. The PDFs are committed and do not require generation dependencies
simply to open or ingest them. `checksums.json` covers the eighteen generated
PDF/JSON assets other than itself.

## Ingestion

Each scope folder has a `manifest.json` using the existing reader's `file` and
`meta` keys. The enclosing tenant, vCPPS and AAS scope applies to every entry.
Entries carry the submodel/slot, document type, metadata, byte size and hash.
`fixture_expectations` holds test ground truth, not ingestion results or document
text. Approval starts as pending; use the normal approval option when indexing.

Install `services/rag-ingest/requirements.txt` in the environment and ensure Java
11+ is available. These commands parse and chunk without writing to databases:

```bash
/tmp/taaib-fixtures-venv/bin/pip install -r services/rag-ingest/requirements.txt
/tmp/taaib-fixtures-venv/bin/python services/rag-ingest/cli.py sync --tenant tenant-a --vcpps line-01 --source services/rag-ingest/fixtures/synthetic/tenant-a/line-01 --dry-run --approx-tokens --offline
/tmp/taaib-fixtures-venv/bin/python services/rag-ingest/cli.py sync --tenant tenant-a --vcpps line-02 --source services/rag-ingest/fixtures/synthetic/tenant-a/line-02 --dry-run --approx-tokens --offline
/tmp/taaib-fixtures-venv/bin/python services/rag-ingest/cli.py sync --tenant tenant-b --vcpps line-03 --source services/rag-ingest/fixtures/synthetic/tenant-b/line-03 --dry-run --approx-tokens --offline
```

Run the commands independently. Line-01 intentionally exits 1: four valid text
documents and one failed scan. The other scopes exit 0 with four valid documents.
The preview's `indexed` label describes the proposed outcome; it writes no
records/vectors and uses approximate token counts.

For actual local indexing, follow the [ingestion service README](../../README.md),
mount this directory with `RAG_FIXTURES`, and use a scope-specific `/fixtures/...`
source with matching tenant/vCPPS and `--approve --by fixture-author@example.invalid`.
Files retain scope-specific metadata; identical filenames across scopes do not
represent the same document version. Document IDs remain derived from content
and scope using the ingestion service's stable UUID namespace.

## Evaluation data

`questions.json` contains twenty answerable cases with query, scope, filename,
1-based expected PDF page and exact answer quote. Case names use `lookup-*`.
The same four procedure/limit questions recur under all three scopes. Additional
cases cover inspection, canaries and batch release.

Submit only the query and context to retrieval, with `top_k: 5`; ground truth
must never become part of retrieval input. A hit requires the expected document
version and page in the top five. Resolve version IDs using manifest scope and
hash, rather than a bare filename. Twenty cases allow a sixteen-hit threshold
for an 80-percent recall-at-five target.

Five `no-match-*` cases ask about another scope's canary or absent subjects. They
expect no evidence, `R_NO_MATCH` or `R_NO_SCOPED_EVIDENCE`, and no LLM call.
`isolation-cases.json` contains all six directed canary queries between distinct
vCPPS scopes. Run each as a caller authorised for the target context; otherwise
host authorisation must stop it before retrieval. No source-scope document or
marker may appear in the target scope's evidence.

These are evaluation expectations. Asset verification alone does not establish
live retrieval quality or database isolation.

## Verification coverage

The asset tests check counts, hashes, pages, answer quotes, scan raster content,
canary uniqueness and reproducibility. Mutation tests reject wrong answer pages,
text-layer scans, unsafe manifest paths and incomplete isolation cases.

`services/rag-ingest/tests/test_synthetic_corpus.py` loads every file with the
real reader, checks wrong-scope rejection, parses with OpenDataLoader, verifies
all expected pages survive chunking, and exercises sync/idempotency with
in-memory storage and embedding doubles. Run the ingestion tests in their service
directory with `python -m unittest discover -s tests -t . -v`. Real-service tests
require the separate MongoDB, Qdrant and embeddings stack.
