# RAG Track 1: API Contracts

**External** endpoints are reached through the gateway at `/intelligence/…`, behind the existing `auth_request` edge check. **Internal** endpoints are reachable only on the `intelligence_internal` Docker network and must never be added to the gateway.

**Conventions:**
- New workbench APIs use the Seed models and their `snake_case` fields. Legacy routes keep their existing `camelCase` payloads (D-15).
- Every workbench response carries `correlation_id`.
- Errors use FastAPI's `{"detail": …}`, with `detail = {"code": "<GAP_OR_ERROR_CODE>", "message": "…", "correlation_id": "…"}`. Codes are listed in §5.
- The server ignores any `actor` sent by the browser and replaces it with the identity resolved by `IdentityPort` (Seed CP05 §1).

## 1. Summary

| Method | External path | Service | Purpose | Phase |
|---|---|---|---|---|
| GET | `/intelligence/rag/workbench/status` | ws-b (Seed) | Release version, bound ports, adapter registration; no secrets | MVP |
| GET | `/intelligence/rag/workbench/sources/health?tenant_id=&vcpps_id=` | ws-b (Seed) | Five `SourceAvailability` records | MVP |
| POST | `/intelligence/rag/workbench/query/plan` | ws-b (Seed) | Source plan only; nothing is retrieved | MVP |
| POST | `/intelligence/rag/workbench/query/execute` | ws-b (Seed) | Plan, retrieve, check, answer, store replay | MVP |
| GET | `/intelligence/rag/workbench/evidence/{correlation_id}` | ws-b (Seed) | Replay a stored transaction | MVP |
| POST | `/intelligence/rag/workbench/sources/{source}/test` | ws-b (Seed) | Controlled readiness test for A, T, D, R or E | API in MVP; UI is stretch S4 |
| GET / PUT | `/intelligence/rag/workbench/admin/policy[/{source}]` | ws-b (Seed) | Source policy | Returns **501** in the MVP (`AdminAuthorizerPort` not bound) |
| GET | `/intelligence/rag/documents?vcpps_id=` | ws-b (new route) | Document registry status for the selected vCPPS | MVP |
| GET | `/intelligence/rag/documents/{doc_id}/file` | ws-b (new route) | Streams the PDF for a citation; the UI opens `…/file#page=N` | MVP |
| POST | `/intelligence/rag/query` | ws-b (existing) | Legacy GenAI path. Shape unchanged; see §6. | Hardened |
| GET | `/intelligence/rag/status`, `/intelligence/rag/session-summary` | ws-b (existing) | Unchanged | — |

Names follow the Seed contract (Workbench v2 s.37) under the ws-b prefix chosen in D-03. Kickoff p.66 says route names may follow the codebase as long as the behaviour matches. Its "RAG query" contract is met by `query/execute`, and its "document ingest" contract by the ingestion CLI (§4) plus the document status route.

## 2. External endpoints

### 2.1 `POST /intelligence/rag/workbench/query/execute`

**Request** (Seed `QueryRequest`):

```json
{
  "question": "What is the correct startup procedure for the selected packaging line?",
  "context": {
    "tenant_id": "tenant-A",
    "vcpps_id": "vcpps-line-01",
    "aas_shell_id": "https://tiemaccorporation.com/ids/AAS/SimulationAAS_tenant-A_line_01",
    "time_window": { "preset": "last_8h" }
  },
  "requested_mode": "operator"
}
```

**Response** (Seed `QueryExecutionResponse`, abridged):

```json
{
  "correlation_id": "5d1c…",
  "request_id": "f02a…",
  "context": { "tenant_id": "tenant-A", "vcpps_id": "vcpps-line-01", "aas_shell_id": "…" },
  "availability": [
    { "source": "A", "available": true,  "configured": true,  "lifecycle_state": "ready" },
    { "source": "T", "available": false, "configured": false, "lifecycle_state": "unavailable",
      "health_message": "Not connected in this release" },
    { "source": "R", "available": true,  "configured": true,  "lifecycle_state": "ready",
      "metadata": { "indexed_documents": 3, "approved_documents": 3 } }
  ],
  "plan": {
    "intent_class": "manual_lookup",
    "decisions": [
      { "source": "A", "selected": true,  "required": true, "reason_code": "CONTEXT_SPINE_REQUIRED",
        "rationale": "Selected vCPPS and AAS path scope every answer.", "state": "used" },
      { "source": "T", "selected": false, "reason_code": "NO_LIVE_STATE_INTENT",
        "rationale": "The question does not ask about current plant state.", "state": "skipped" },
      { "source": "D", "selected": false, "reason_code": "NO_ANALYTICS_INTENT", "state": "skipped" },
      { "source": "R", "selected": true,  "required": true, "reason_code": "DOCUMENT_EVIDENCE_REQUIRED",
        "rationale": "Procedure question needs a governed document citation.", "state": "used" },
      { "source": "E", "selected": false, "reason_code": "NO_BUSINESS_INTENT", "state": "skipped" }
    ]
  },
  "trace": [
    { "source": "R", "capability": "search", "endpoint_or_tool": "ws-d POST /rag/search",
      "parameters_hash": "sha256:…", "status": "ok", "latency_ms": 184, "record_count": 5 }
  ],
  "evidence": [
    { "evidence_id": "…", "source": "R", "capability": "search",
      "source_ref": "8c3f…", "source_record_id": "2f0c6b0e-…",
      "summary": "Before start-up, verify that the guard interlocks are closed…",
      "freshness_class": "indexed", "approval_status": "approved", "confidence": 0.71,
      "citations": [ { "label": "[1] Filler FX-200 Operating Manual v4.0, p.23", "source_ref": "8c3f…",
                       "page": 23, "bbox": [56.7, 402.1, 538.6, 611.9],
                       "uri": "/intelligence/rag/documents/8c3f…/file#page=23" } ],
      "contributed": true }
  ],
  "policy_decisions": [],
  "gaps": [],
  "sufficiency": "sufficient",
  "answer": {
    "text": "Close and check the guard interlocks, set the CIP valve to RUN, then … [1][2]",
    "cited_evidence_ids": ["…", "…"],
    "uncertainty": null,
    "safe_next_step": "Confirm the checklist on page 23 with the line supervisor before start-up."
  }
}
```

**No-evidence response.** `answer.text` holds the deterministic message from architecture §6, `sufficiency` is `"insufficient"`, and `gaps` contains:

```json
{ "code": "R_NO_SCOPED_EVIDENCE", "source": "R", "required": true, "severity": "warning",
  "message": "No approved document for Line 01 covers this question. Searched: tenant tenant-A, vCPPS vcpps-line-01, 3 indexed documents (OperatingManual, SOP, MaintenanceDoc)." }
```

**Status codes:**

| Code | When |
|---|---|
| 200 | Normal, including answers that carry gaps |
| 400 | Context fields missing |
| 403 | `CONTEXT_UNAUTHORIZED` |
| 503 | `DIRECTOR_UNAVAILABLE` or `CONTEXT_CHECK_UNAVAILABLE` |

Every response body carries `correlation_id`.

### 2.2 `POST /intelligence/rag/workbench/query/plan`

The request is the same as §2.1. It returns `correlation_id`, `request_id`, `context`, `availability` and `plan` (Seed `QueryPlanResponse`). Nothing is retrieved. It is used by the matrix runner (delivery-plan §5) and by the UI's "plan first" mode.

### 2.3 `GET /intelligence/rag/workbench/evidence/{correlation_id}`

Returns the stored `ReplayRecord` (data-model §2.4).

| Code | When |
|---|---|
| 403 | The caller's identity or tenant does not match the **stored** context |
| 404 | Unknown correlation ID |
| 410 | Record expired under retention |

Replay **never** regenerates an answer. It shows what was recorded (Iteration Plan US9).

### 2.4 `GET /intelligence/rag/workbench/sources/health`

Seed contract. In the MVP:

| Source | Status reported |
|---|---|
| A | `ready` if ws-a `/health` is OK and the vCPPS context resolves |
| R | `ready` if ws-d `/ready`, Qdrant and embeddings are up **and** at least one approved document is indexed for the vCPPS. `no_data` if there are none. |
| T, D, E | `configured=false`, `unavailable`, message "Not connected in this release" (until stretch S1, S2 or S3) |

### 2.5 `GET /intelligence/rag/documents?vcpps_id=…`

The tenant comes from the resolved identity, and the vCPPS must pass `ContextAuthorizerPort`.

```json
{
  "tenant_id": "tenant-A",
  "vcpps_id": "vcpps-line-01",
  "counts": { "indexed": 3, "pending": 1, "failed": 1, "unsupported": 1, "superseded": 2 },
  "documents": [
    { "doc_id": "8c3f…", "doc_title": "Filler FX-200 Operating Manual", "doc_version": "4.0",
      "doc_type": "OperatingManual", "submodel_kind": "machinery", "filename": "fx200-manual.pdf",
      "status": "indexed", "approval_status": "approved", "page_count": 64, "chunk_count": 211,
      "indexed_at": "2026-10-20T15:04:11Z", "failure": null },
    { "doc_id": "a91d…", "doc_title": "Line 01 Drawings", "doc_type": "Drawings",
      "status": "failed", "approval_status": "pending",
      "failure": { "stage": "parse", "code": "PARSE_EMPTY", "message": "No extractable text (scanned image?)" } }
  ]
}
```

Superseded and retired versions are counted but not listed. Add `?include=history` to list them. This route answers matrix row Q070, "Which documents failed ingestion or are stale for this vCPPS?".

### 2.6 `GET /intelligence/rag/documents/{doc_id}/file`

ws-b checks that the document's `tenant_id` and `vcpps_id` match an authorised context for the caller. It then streams the bytes from vcpps-api `GET /vcpps/{vcppsId}/documents/{submodel}/{idShort}/download`, using the server-side key, with `Content-Type: application/pdf` and `Content-Disposition: inline`.

| Code | When |
|---|---|
| 409 `DOCUMENT_VERSION_CHANGED` | The BaSyx file's hash no longer matches `content_sha256`, so the cited version was superseded. The UI then shows the replayed text snapshot. |
| 403 / 404 | As usual |

## 3. Internal endpoints

### 3.1 ws-d (`http://ws-d-rag:9000`)

| Method | Path | Request | Response | Notes |
|---|---|---|---|---|
| POST | `/rag/plan` | `{question, context}` | Seed `SourcePlan` | `Director.plan_sources()` (architecture §4) |
| POST | `/rag/search` | `{query, context:{tenant_id, vcpps_id, aas_shell_id?}, filters?:{id_short?, submodel_kind?, sku_id?, doc_type?}, top_k?}` | `{results:[{chunk_id, doc_id, score, card}], searched_scope:{tenant_id, vcpps_id, filters, indexed_documents, approved_documents}, latency_ms}` | **400** if `tenant_id` or `vcpps_id` is missing. **503** `R_UNAVAILABLE` if Qdrant or embeddings is down. `card` holds `text`, citation fields and `locations`. |
| POST | `/rag/cards` | `{chunk_ids[], context}` | `{cards[]}` | Scope re-checked; mismatches dropped and logged |
| POST | `/rag/evidence-check` | `{correlation_id, context, evidence[]}` | `{policy_decisions[], gaps[], evidence[]}` | Buckets stores the handles; HelpersUtils and Enforcement reject unapproved, deprecated or out-of-scope items |
| POST | `/rag/packet` | `{correlation_id, evidence[]}` | `{prompt_evidence, packaged[]}` | Existing `Booster` |
| POST | `/enforcement/validate` | existing body + additive `correlation_id` | existing response | Post-answer citation check |
| GET | `/rag/documents` | `?tenant_id=&vcpps_id=[&include=history]` | as §2.5 | Called only by ws-b after authorisation |
| GET | `/ready` | — | existing + `{qdrant: ok\|down, embeddings: ok\|down, collection: <name>\|missing}` | Extended, additive |

`/rag/process`, `/rag/retrieve`, `/session/*`, `/modules/status` and `/ws/rag-stream` stay as they are. When `RAG_REPOSITORY=qdrant`, `/rag/retrieve` uses `QdrantMongoRepository`, so the legacy path returns real documents (§6).

### 3.2 embeddings (`http://embeddings:8080`)

| Method | Path | Request | Response |
|---|---|---|---|
| POST | `/embed` | `{texts:[…], kind:"query"\|"passage"}` (≤ 64 texts) | `{vectors:[[…384 floats…]], model, revision, dim:384, truncated:[bool]}` |
| POST | `/tokenize` | `{texts:[…]}` | `{counts:[int]}` |
| GET | `/health` | — | `{status, model, revision, dim}` |

## 4. Ingestion CLI (`rag-ingest`)

```bash
docker compose -f intelligence/docker-compose.intelligence.yml --profile tools \
  run --rm rag-ingest <command> [options]
```

| Command | Purpose |
|---|---|
| `sync --tenant <tenant_id> --vcpps <vcpps_id> [--approve --by <email>] [--dry-run]` | List the vCPPS's BaSyx documents and register, parse, chunk, embed and index new or changed ones. Supersede changed slots and retire removed ones. `--dry-run` reports only. |
| `sync … --source <dir>` | **Fixture mode.** Read PDFs and a `manifest.json` (file → `submodel_kind`, `id_short`, `doc_type`, metadata) from a folder instead of vcpps-api. Used in tests and until the vcpps-api key arrives (Q-05). |
| `approve --doc <doc_id> --by <email> [--reject]` | Set `approval_status` on the document, its cards and its Qdrant payloads together |
| `retire --doc <doc_id> --by <email>` | Remove from search; keep text for replay |
| `reindex --vcpps <vcpps_id>` | Re-parse and re-embed all current documents, e.g. after a chunking or model change |
| `status --vcpps <vcpps_id>` | Print the registry table |

| Exit code | Meaning |
|---|---|
| 0 | OK |
| 1 | At least one document failed |
| 2 | Configuration or authentication error |
| 3 | vCPPS does not belong to the tenant |

The command prints the job ID and counts (data-model §2.3).

## 5. Gap and error codes

| Code | Meaning | Raised by |
|---|---|---|
| `CONTEXT_UNRESOLVED` | No vCPPS or tenant in the request | ws-b |
| `CONTEXT_UNAUTHORIZED` | vCPPS is not in the caller's tenant, or the replay or document belongs to another context | ws-b |
| `CONTEXT_CHECK_UNAVAILABLE` | ws-a could not confirm access, so we fail closed | ws-b |
| `DIRECTOR_UNAVAILABLE` | ws-d planning failed | ws-b |
| `SOURCE_NOT_BOUND` | A selected source has no binding in this release | Seed invocation |
| `POLICY_BLOCKED` | Source or field blocked by policy | Seed policy |
| `R_UNAVAILABLE` | Qdrant, embeddings or ws-d search is down | ws-d / ws-b |
| `R_NO_SCOPED_EVIDENCE` | No indexed and approved documents for this vCPPS | ws-d |
| `R_NO_MATCH` | Documents exist, but none scored above `RAG_MIN_SCORE` | ws-d |
| `R_CORPUS_INCOMPLETE` | Some documents for this vCPPS are failed, unsupported or pending | ws-d |
| `SECURITY_FILTER_MISMATCH` | A card failed the MongoDB scope re-check. Logged at error level; never shown with data. | ws-d |
| `LLM_UNAVAILABLE` | LLM call failed; extractive fallback used | ws-b |
| `ANSWER_NOT_GROUNDED` | LLM answer failed the citation check; extractive fallback used | ws-b |
| `DOCUMENT_VERSION_CHANGED` | Cited file was replaced in BaSyx | ws-b |
| `PARSE_ERROR`, `PARSE_EMPTY`, `LIMIT_EXCEEDED`, `DOWNLOAD_ERROR`, `EMBED_ERROR`, `INDEX_ERROR` | Ingestion failures, stored on the document (data-model §2.1) | rag-ingest |

## 6. Legacy route compatibility: `POST /intelligence/rag/query`

The current GenAI panel calls this route (`frontend/src/composables/useGenAi.ts:287`). Its request and response shapes stay the same. Three things change once real documents are indexed:

1. **Authorisation is added.** ws-b applies the same `IdentityPort` and `ContextAuthorizerPort` checks before calling ws-d. Today the route trusts `tenantId` from the body or a browser header. With real documents behind it, that would allow cross-tenant reads. Callers without a valid session now get 403.
2. **`plantId` is read as `vcpps_id`.** The existing frontend sends the vCPPS ID in `plantId` (`useGenAi.ts:295`). This shim is documented here and removed once the GenAI panel moves to the workbench API.
3. **`mongo_evidence[]` contains real cards** (`doc_id`, `title`, `snippet`, `approval_status`) instead of the 3 mock cards. `RAG_REPOSITORY=mock` restores the old behaviour for local demos only.
