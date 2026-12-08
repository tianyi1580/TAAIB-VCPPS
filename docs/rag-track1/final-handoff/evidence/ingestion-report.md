# Ingestion report per vCPPS

Georgia Tech Team 6347 · read on 3 December 2026 · local stack with synthetic manuals · same ingestion code as `main` `954c7b3`

Twelve of 13 synthetic manuals over three vCPPS were indexed (27 pages, 39 chunks); the one scanned PDF without a text layer failed as intended and is shown as incomplete. This is the local stack in [../local-env/](../local-env/) (MongoDB knowledge database, Qdrant, embeddings service), filled with the manuals committed in `services/rag-ingest/fixtures/synthetic`. No client documents were ingested: production has no document store yet, and no manuals have been approved for AI use.

## How the documents were ingested

For each vCPPS, `rag-ingest sync --tenant <t> --vcpps <v> --source /fixtures/<t>/<v> --approve` parsed each PDF with OpenDataLoader, chunked it by heading, embedded the chunks (`BAAI/bge-small-en-v1.5`, revision `5c38ec7c`, 384 dimensions), indexed them in Qdrant and recorded a fixture approval. The manuals were ingested on 19 Nov 2026; the registry below was read on 3 Dec with `rag-ingest status`. On the platform, approval comes from the Tenant Admin's decision in the platform instead of `--approve`.

## Result

| vCPPS | Documents | Indexed and approved | Failed | Pages indexed | Chunks |
|---|---|---|---|---|---|
| tenant-a / line-01 | 5 | 4 | 1 (scanned PDF) | 9 | 13 |
| tenant-a / line-02 | 4 | 4 | 0 | 9 | 13 |
| tenant-b / line-03 | 4 | 4 | 0 | 9 | 13 |
| **Total** | **13** | **12** | **1** | **27** | **39** |

Per document (raw output in [raw/ingest-status.txt](raw/ingest-status.txt)):

| vCPPS | File | AAS document slot | Pages | Chunks | Status |
|---|---|---|---|---|---|
| line-01 | operating-manual.pdf | OperatingManual | 4 | 5 | indexed, approved |
| line-01 | changeover-sop.pdf | SOP | 2 | 2 | indexed, approved |
| line-01 | maintenance-guide.pdf | MaintenanceDoc | 2 | 3 | indexed, approved |
| line-01 | isolation-canary.pdf | Other | 1 | 3 | indexed, approved |
| line-01 | **scanned-vendor-note.pdf** | VendorManual | — | — | **failed `PARSE_EMPTY`, approval pending** |
| line-02, line-03 | the same four manuals, written for each line | | 4/2/2/1 | 5/2/3/3 | indexed, approved |

## The failed scanned PDF

`scanned-vendor-note.pdf` is an image-only page with no text layer, included on purpose. OpenDataLoader returns no text, so the document is registered as `failed` with `PARSE_EMPTY`, is never embedded and never becomes searchable. The failure stays visible downstream:

- ws-d reports `incomplete_documents: 1` in the searched scope of every line-01 search;
- the Workbench shows source R as **PARTIAL** with the warning `R_CORPUS_INCOMPLETE` ("1 scoped document(s) are not indexed and approved"); seen again on 7 Dec for Q001 on line-01.

The optional OCR pass (`INGEST_OCR_URL`, off by default) indexes this file with page and position and marks it "OCR text"; it was run end to end in a throwaway database on 16 Nov. The OCR service is not part of the local stack, so the file stays failed here.

## Chunk metadata

Every chunk keeps its scope, AAS location, document version, page and position. Example: the first hit for "What is the correct startup procedure for the selected packaging line?" on line-01 (score 0.746):

| Field | Value |
|---|---|
| `tenant_id`, `vcpps_id` | tenant-a, line-01 |
| `aas_shell_id` | `urn:taaib:synthetic:aas:tenant-a:line-01` |
| `submodel_id`, `id_short` | `…:line-01:HandoverDocumentation`, OperatingManual |
| `doc_title`, `doc_version`, `filename` | Amber Carton Line - Operating manual, 1.0, operating-manual.pdf |
| `content_sha256` | `86c70ca7…6880` |
| `chunk_index`, `heading_path` | 0, ["1 Startup procedure"] |
| `locations` | page 1, four bounding boxes |
| `token_count` | 95 |
| `status`, `approval_status`, `source_system` | active, approved, vcpps |
| `embedding_model` | `BAAI/bge-small-en-v1.5@5c38ec7c…` |

## Not covered

- Client documents: needs the complete document listing live on `api.tiemac.com`, a document store in production and approved manuals for the vCPPS.
- Documents attached to individual module shells.
- OCR on a deployed stack.

## Reproduce

With the stack in [../local-env/](../local-env/) running:

```bash
cd local-env
set -a; . ./.env; set +a
for s in tenant-a/line-01 tenant-a/line-02 tenant-b/line-03; do
  docker compose -p taaib-local-rag -f "$TAAIB_REPO/intelligence/docker-compose.rag-local.yml" --profile tools \
    run --rm -T rag-ingest status --tenant "${s%/*}" --vcpps "${s#*/}"
done
```
