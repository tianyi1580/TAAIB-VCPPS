# DOC-03 scoped document retrieval

Implements the team's `docs/rag-track1/api.md` §3.1 and `data-model.md` §2–3,
read from `course-docs/docs`. No deployment or public gateway change is included.

## Configuration

The existing default is preserved: `RAG_REPOSITORY=mock`. Set
`RAG_REPOSITORY=qdrant` explicitly for synthetic local validation. Invalid mode
names fail startup. A failed real dependency never falls back to the mock repository.

| Variable | Default |
|---|---|
| MONGO_URI | mongodb://localhost:27017 |
| MONGO_DB_NAME | plant_knowledge |
| QDRANT_URL | http://qdrant:6333 |
| QDRANT_COLLECTION | rag_chunks__bge_small_en_v1_5__384 |
| EMBEDDINGS_URL | http://embeddings:8080 |
| RAG_TOP_K | 5 (1..20: every passage goes into the answer prompt) |
| RAG_MIN_SCORE | 0.35 (untuned; DOC-06 owns evaluation) |
| RAG_HTTP_TIMEOUT_SECONDS | 5 |

Use the same Mongo database, Qdrant collection and embeddings service as rag-ingest.
These defaults are container DNS names; host-side tests need the local stack's
published loopback ports. Do not use production credentials for synthetic tests.

## Private API

`POST /rag/search`:

```json
{"query":"What is the startup procedure?","context":{"tenant_id":"tenant-a","vcpps_id":"line-01"},"filters":{"id_short":"OperatingManual"},"top_k":5}
```

Returns `results` (`chunk_id`, `doc_id`, `score`, `card`), `searched_scope`, and
`latency_ms`. `searched_scope.filters` records all applied scope/lifecycle/approval
and optional narrowing filters, including AAS shell when supplied. Counts refer
to documents within those scope/narrowing filters: indexed documents and the
approved subset of indexed documents. Empty matches still return this scope.
The calling answer path can distinguish `R_NO_SCOPED_EVIDENCE` from `R_NO_MATCH`
using the approved count; this change does not add a competing answer composer.

`POST /rag/cards`:

```json
{"chunk_ids":["<chunk UUID>"],"context":{"tenant_id":"tenant-a","vcpps_id":"line-01"}}
```

Returns `cards`, in requested order without duplicates. Missing/ineligible cards
are dropped. Both routes reject missing scope with 400. Dependency failures return
503 with `detail.code=R_UNAVAILABLE`; exceptions do not reveal connection strings.
`top_k` and card batches are bounded at 100; blank/structured filter values and
attempts to override mandatory filters are rejected. No new runtime packages are
required: HTTP uses urllib; MongoDB uses the already-pinned pymongo.

## Isolation and lifecycle

Qdrant receives mandatory tenant, vCPPS, active, approved filters **inside** search.
Optional AAS shell and id_short/submodel_kind/sku_id/doc_type narrow that search.
Only candidate IDs and scores are taken from Qdrant, never evidence text.
MongoDB cards are fetched with the same filters; parent rag_documents must also
be indexed, approved and in scope. Parent lookups are batched. Unavailable or
ineligible candidates produce a count-only SECURITY_FILTER_MISMATCH log entry.
Page/bbox, source version and other card provenance remain available in the result.

These are private transport endpoints, not an authentication layer. ws-b must
resolve identity and authorize membership before calling them. In particular,
**L-01 must secure the legacy route before production real-document activation**.
DEP-01 owns network isolation and deployment. Nothing in this change enables live
credentials or changes the gateway.

## Legacy compatibility

The existing KnowledgeRepository interface is retained. When qdrant mode is
selected, semantic_search adapts stored text/title/IDs into the legacy helper
shape. The selected vCPPS carried in legacy plant_id is mapped only for retrieval;
the external camelCase request is unchanged. Asset-specific legacy requests use
the original question and authorized plant-level scope; no machine-level document
attachment is invented. The unscoped get_by_asset signature fails closed for the
real repository. The existing Booster and response fields are preserved.

Workbench integration note: the vendored generic adapter currently sends
`{context, actor, parameters}`. The approved DOC-03 API takes `{query, context,
filters, top_k}`. B-02's binding must map those shapes and normalize the nested
`results[].card`; merely setting the path in bindings.json is not sufficient.
No generic Seed transport contract is changed by this task.

Readiness retains existing fields and, in real mode, checks Mongo, embeddings,
Qdrant and collection dimension, returning 503 if a dependency is unavailable.
It does not prove per-vCPPS document availability; search counts provide that.

## Tests and review

From the repository root, using an isolated Python environment:

```powershell
python -m pip install -r services/ws-d-knowledge-rag/requirements-test.txt
python -m pytest services/ws-d-knowledge-rag/tests --import-mode=importlib -q
```

The suite uses fake HTTP and Mongo dependencies and synthetic records. It covers
pre-search filters, missing scope, cross-tenant/vCPPS/AAS isolation, optional
filters, lifecycle/approval changes, parent revocation, low scores, provenance,
dependency failures, HTTP shapes and legacy retrieval. It is not a claim of live
Mongo/Qdrant integration, retrieval quality, or deployment acceptance.

Before merge: run the W-05 regression runner against its unchanged golden file,
review the diff with a teammate, and retain local-stack evidence when Docker is
available. DOC-04 live ingestion and DOC-06 tuning remain separate tasks.

AI assistance: Codex helped implement this change and its tests. Human review,
explanation and the team's merge-request approval are still required.

## Verification recorded for this implementation

- DOC-03 offline unit/HTTP suite: **21 passed** (12 additional subtests). Existing
  Pydantic `dict()` deprecation warnings remain.
- `git diff --check`: passed.
- W-05 runner: attempted, blocked on Windows because its blanket socket.connect
  mock also blocks asyncio's local socketpair setup. No golden file was changed;
  full W-05 pass is not claimed. Run in the team's supported Linux/CI environment.
- Live local-stack integration: not run; Docker Desktop Linux engine was unavailable.
- No client service contacted, no commit/push/deployment performed.
