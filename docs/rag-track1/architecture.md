# RAG Track 1: Architecture

Read [README.md](README.md) first. This file explains **where each piece runs, how a question flows through the system and how the Seed v1.0.0 is bound to the code that already exists**. Decision IDs (D-xx) refer to README §4.

## 1. Principles

1. **Extend, don't replace.** New behaviour enters through the Seed's ports and adapters, or through additive methods and routes. Existing routes keep their contracts: `/intelligence/rag/query`, `/rag/status`, `/rag/session-summary`, `/intelligence/agentic/*` and every ws-a `/api/*` route (D-02).
2. **One context spine.** Every call carries `tenant_id` and `vcpps_id`, plus `aas_shell_id`, document scope and time window when known. Nothing runs before the context is authorised (D-14).
3. **MongoDB is the system of record; Qdrant is an index.** Qdrant holds vectors and filter fields only. Text and governance fields live in MongoDB (D-09).
4. **Visible state over silent fallback.** Every source ends in a lifecycle state, and every missing piece becomes a gap (§8).
5. **Read-only.** Nothing in Track 1 writes to plants, BaSyx or ERP (README §5).

## 2. Components and where the code goes

```mermaid
flowchart LR
  subgraph Browser
    UI["Intelligence Layer (Vue 3)<br/>+ Five-Source Workbench module (NEW)"]
  end
  subgraph WebVM["WebServer VM: intelligence stack (internal network)"]
    GW["gateway (nginx)<br/>edge check"]
    WSA["ws-a backend :8000<br/>session, vcpps-list, context,<br/>telemetry, dashboard"]
    WSB["ws-b RAG boundary :8001<br/>legacy /rag/query<br/>+ Seed workbench /rag/workbench/* (NEW)"]
    WSC["ws-c agentic :8002<br/>(unchanged)"]
    WSD["ws-d RAG runtime :9000<br/>Director.plan_sources (NEW)<br/>Qdrant repository (NEW)<br/>Booster, Enforcement"]
    EMB["embeddings :8080 (NEW)<br/>bge-small-en-v1.5"]
    QD["qdrant :6333 (NEW)<br/>index only"]
    ING["rag-ingest (NEW)<br/>CLI job: OpenDataLoader"]
  end
  MONGO[("MongoDB<br/>plant_knowledge (NEW DB)")]
  VAPI["vcpps-api → BaSyx<br/>document list / download"]
  LLM["Private LLM endpoint"]
  ERP["ERP Source-5 (stretch S3)"]

  UI --> GW
  GW -->|/intelligence/api/*| WSA
  GW -->|/intelligence/rag/*| WSB
  GW -->|/intelligence/agentic/*| WSC
  WSB -->|identity, tenancy, A source| WSA
  WSB -->|plan, search, cards, packet, checks| WSD
  WSB --> LLM
  WSB -.-> ERP
  WSD --> EMB
  WSD --> QD
  WSD --> MONGO
  WSB -->|replay records| MONGO
  ING --> VAPI
  ING --> EMB
  ING --> QD
  ING --> MONGO
```

| Component | Repo location | Change | Implementation Status |
|---|---|---|---|
| Seed workbench package `taaib_workbench`, with tests, testdata, docs, and scripts | `services/five-source-workbench/` (vendored copy of Seed `backend/`, `testdata/`, `docs/`, `scripts/`, `examples/`) | NEW. Vendored overlay package. | **Integrated & verified (28/28 tests PASS)** |
| Port bindings and adapter configuration | `services/ws-b-knowledge-rag/workbench_bindings/` (`identity.py`, `context.py`, `director.py`, `utils.py`, `bindings.json`) | NEW. Host Identity, Context Authorizer, and WsD Director bindings. | **Integrated & verified** |
| ws-b app | `services/ws-b-knowledge-rag/app.py`, `Dockerfile`, `requirements.txt` | Mount Seed router at `/rag/workbench/*`. Dockerfile updated with package install. | **Mounted & verified** |
| ws-d Director | `services/ws-d-knowledge-rag/director.py`, `director_rules.json`, `app.py` | Additive `plan_sources()` method and `/rag/plan` endpoint. `analyze_request()` unchanged. | **Integrated & verified (100/100 matrix PASS)** |
| Vue module & navigation | `frontend/src/modules/five-source-workbench/`, `frontend/src/App.vue`, `TopNav.vue` | Embeddable Vue 3 module mounted in `App.vue` under "Five-Source Workbench" tab. | **Integrated & build clean** |
| ws-d retrieval | `services/ws-d-knowledge-rag/retrieval/qdrant_repository.py` | NEW `QdrantMongoRepository` implementing `KnowledgeRepository` interface | Next phase (DOC-03) |
| Ingestion job | `services/rag-ingest/` (Python 3.11 + Java 17 JRE + `opendataloader-pdf`) | NEW. CLI only; no HTTP server. | Next phase (DOC-01) |
| Embeddings service | `services/embeddings/` (FastAPI, model baked into the image) | NEW | Next phase (DOC-02) |
| Compose | `intelligence/docker-compose.intelligence.yml` | Add `qdrant`, `embeddings` and `rag-ingest` (profile `tools`). `expose` only, no `ports`. | MVP |
| Local dev compose | `intelligence/docker-compose.rag-local.yml` | NEW: local MongoDB, published dev ports, sample-PDF fixture source | MVP |
| ws-a (`backend/`) | `backend/app/llm.py`, `backend/app/agentic_service.py` | Secret hygiene: parameterize LLM credentials via `os.getenv`. Called read-only over internal network. | **Updated & verified** |
| ws-c and `backend/app/rag/agentic_*` | — | **Unchanged** (D-04) | — |

## 3. Query flow: `POST /intelligence/rag/workbench/query/execute`

This follows the Seed's `ExecutionService.execute` order: health → plan → invoke → policy → buckets → enforcement → booster → answer → replay.

```mermaid
sequenceDiagram
  autonumber
  participant UI as Vue workbench
  participant B as ws-b (Seed router)
  participant A as ws-a
  participant D as ws-d
  participant Q as Qdrant
  participant M as MongoDB
  participant L as LLM

  UI->>B: query/execute {question, context, requested_mode}
  B->>A: GET /api/session (forward identity headers)  [IdentityPort]
  B->>A: GET /api/vcpps-list?tenantId=…  [ContextAuthorizerPort]
  Note over B: vcpps_id not in tenant list → BLOCKED, stop
  B->>D: GET /ready (+ qdrant, embeddings)  [health: R]
  B->>A: GET /health  [health: A]
  B->>D: POST /rag/plan  [DirectorPort]
  D-->>B: SourcePlan (A/T/D/R/E + reason codes)
  B->>A: GET /api/vcpps-context?vcppsId=…  [A.describe_context]
  B->>D: POST /rag/search {query, context}  [R.search]
  D->>Q: filtered vector search (tenant, vcpps, active, approved)
  D->>M: fetch cards by id + re-check scope
  D-->>B: chunks + scores + citations
  B->>B: normalize → EvidenceEnvelope, policy, freshness
  B->>D: POST /rag/evidence-check  [Buckets + Enforcement pre-answer]
  B->>D: POST /rag/packet  [BoosterPort]
  B->>L: chat completion (citation prompt)  [AnswerComposerPort]
  B->>D: POST /enforcement/validate (citations)  [post-answer check]
  B->>M: save ReplayRecord (correlation_id)
  B-->>UI: availability, plan, trace, evidence, gaps, sufficiency, answer
```

**Port bindings.** The left column is the Seed port. The right column is the existing code it wraps.

| Seed port | MVP binding | Existing code reused |
|---|---|---|
| `IdentityPort` | Calls ws-a `/api/session`, forwarding `Authorization`, `X-Forwarded-Email` and `X-Forwarded-Preferred-Username`. Browser-supplied `X-TAAIB-Tenant-ID` is **ignored** for authorisation. | `backend/app/session_proxy.py` |
| `ContextAuthorizerPort` | `context.tenant_id` must equal the session's `tenantId` / `companyId`, which must come from the platform API or a token claim, never from a browser header alone. `vcpps_id` must appear in ws-a `/api/vcpps-list` for that tenant. **Fails closed** if the list comes from the local fallback or ws-a is unreachable. Also applied to replay, using the replay record's stored context. Cross-tenant platform-admin access is out of MVP scope. | `backend/app/session_proxy.py`, `backend/app/main.py:1178` |
| `DirectorPort` | ws-d `POST /rag/plan` → `Director.plan_sources()` (§4) | `services/ws-d-knowledge-rag/director.py` (extended) |
| `BucketsPort` | ws-d `POST /rag/evidence-check` stores evidence handles in a `Buckets` instance keyed by correlation ID (existing TTL) | `services/ws-d-knowledge-rag/buckets.py` |
| `EnforcementPort` (before the answer) | Same ws-d call: `HelpersUtils` and `Enforcement` reject unapproved, deprecated or out-of-scope cards and return policy decisions and gaps | `helpers_utils.py`, `enforcement.py` |
| `BoosterPort` | ws-d `POST /rag/packet` → `Booster.package_evidence` + `compile_evidence_prompt` on R cards; A context is passed through as one short block | `booster.py` |
| `AnswerComposerPort` | ws-b calls the private LLM with the fixed citation prompt (§6), then checks citations through the existing ws-d `/enforcement/validate`. Falls back to an extractive answer. | `services/ws-d-knowledge-rag/app.py:186` |
| `AdminAuthorizerPort` | **Not bound in the MVP.** The Seed then returns 501 for policy mutation, which is the intended safe default. | — |
| Audit store | Seed `MongoAuditStore`: `TAAIB_WORKBENCH_AUDIT_STORE=mongo`, database `plant_knowledge`, collection `rag_replay_records` | Seed `storage/mongo.py` |

**Source adapter bindings.** Seed capability names are listed in the Seed handoff guide §4.

| Source | Capability (Seed name) | Bound to | Transport | Phase |
|---|---|---|---|---|
| A: AAS | `describe_context`, `resolve_asset` | ws-a `GET /api/vcpps-context`, `GET /api/plant-hierarchy/v2` | `HttpJsonTransport` (internal) | MVP |
| R: RAG Documents | `search`, `get_card` | ws-d `POST /rag/search`, `POST /rag/cards` | `HttpJsonTransport` (internal) | MVP |
| R | `get_by_asset` | ws-d `POST /rag/search` with `id_short` / `submodel_kind` filters | same | MVP |
| R | `get_template`, `get_bp_ambp` | Not mapped. Returns `unavailable` if selected. | — | Later |
| T: Telemetry | `get_current_state`, `query_time_window` | ws-a `GET /api/telemetry-window`, `GET /api/zone-status` | `HttpJsonTransport` | Stretch S1 |
| D: Descriptive AI + GRASP | `describe_behavior`, `diagnose_deviation` | ws-a `GET /api/insight`, `/api/forecast`, `/api/behavior-profiles`, `/api/optimization/comparison` | `HttpJsonTransport` | Stretch S2 |
| E: ERP | `get_inventory_context`, `get_order_context`, … | ERP Source-5 `POST /deployments/{code}/context` and similar, using `DynamicHeaderTransport` for `x-api-key` | HTTPS | Stretch S3 |

Unbound capabilities stay empty, which is the Seed default. A selected but unbound source is therefore reported as `unavailable` with reason `SOURCE_NOT_BOUND`, never invented (Seed `PARTIAL_EVIDENCE_BEHAVIOR.md`).

## 4. Director: reason-coded source plan (D-05)

`Director.plan_sources(question, context) -> SourcePlan` is a new method next to the existing `analyze_request()`. It is **deterministic**: rules live in `director_rules.json` (keyword groups → intent class → sources), so the team can tune them without code changes. It never calls an LLM.

**Intent classes and source profiles** (Workbench v2 s.45):

| Intent class | Typical cues (examples, not exhaustive) | Sources selected |
|---|---|---|
| `context_only` | "which module", "which AAS", "identifiers" | A |
| `manual_lookup` | manual, procedure, SOP, startup, lockout, step(s), specification, spec, drawing, datasheet, certificate, operating limit, threshold, "what does … say", cite, page | A + R |
| `current_state` | now, right now, current(ly), last N minutes/hours, sensor(s), alarm, running, stopped | A + T |
| `root_cause` | why, root cause, bottleneck, anomaly, deviation, degrading, constraint | A + T + D (+ R if a document cue is also present) |
| `business_consequence` | customer, order, commitment, inventory, stock, lot, cost, margin, finance, supplier, shipment, schedule, project, work order | A + E (+ T + D if a plant-state cue is also present) |
| `high_stakes_signoff` | approve, approval, sign off, commit, release the batch, execute the recommendation | A + T + D + R + E |

**Rules.**

1. A is always selected and `required` (`CONTEXT_SPINE_REQUIRED`).
2. Every other source gets `selected=true` with a `*_REQUIRED` reason when its cue group matches or its intent profile includes it. Otherwise it gets `selected=false` with a `NO_*_INTENT` reason (table below).
3. A selected source is `required` unless the intent marks it optional. Required plus unavailable or blocked lowers sufficiency to `partial` or `insufficient`.
4. Mismatches against the 100-question matrix are fixed by **changing the rule table**, never by special-casing question IDs. Deliberate differences go into the Seed waiver file (`testdata/selection_waivers.example.json` format) with a one-line reason.

**Reason codes** (stable strings for tests and the UI):

| Source | Selected | Skipped |
|---|---|---|
| A | `CONTEXT_SPINE_REQUIRED` | — (A is never skipped) |
| T | `LIVE_STATE_REQUIRED` | `NO_LIVE_STATE_INTENT` |
| D | `ANALYTICS_REQUIRED` | `NO_ANALYTICS_INTENT` |
| R | `DOCUMENT_EVIDENCE_REQUIRED` | `NO_DOCUMENT_INTENT` |
| E | `BUSINESS_IMPACT_REQUIRED` | `NO_BUSINESS_INTENT` |
| any | `SIGNOFF_ALL_SOURCES` (signoff intent) | — |

Lifecycle states added by the workbench after planning: `SOURCE_NOT_BOUND`, `POLICY_BLOCKED`, `CONTEXT_UNAUTHORIZED`.

## 5. Ingestion flow (D-06, D-07, D-13)

Ingestion runs as a one-shot job in the `rag-ingest` container. A tenant admin or a team member with the GT vcpps-api key starts it; it is never triggered from the browser in the MVP.

```mermaid
sequenceDiagram
  autonumber
  participant CLI as rag-ingest sync
  participant V as vcpps-api / BaSyx
  participant M as MongoDB
  participant P as OpenDataLoader (JVM)
  participant E as embeddings
  participant Q as Qdrant
  CLI->>V: GET /vcpps-list?companyId=tenant (vCPPS belongs to tenant?)
  CLI->>V: GET /vcpps/{vcppsId}/documents
  loop each File element
    CLI->>V: GET …/documents/{submodel}/{idShort}/download
    CLI->>M: upsert rag_documents by slot (unchanged sha256 and indexed → skip)
    Note over CLI,M: new sha256 for an existing slot → old version superseded (Qdrant points deleted)
  end
  CLI->>P: convert(input_path=[all new PDFs], format="json")  (one JVM per batch)
  CLI->>CLI: validate (no text or any page error → failed), chunk (data-model §4)
  CLI->>E: POST /embed (passages, batches of 32)
  CLI->>M: insert knowledge_cards (status=indexing)
  CLI->>Q: upsert points (id = chunk_id, payload filters)
  CLI->>M: cards → active, document → indexed (or failed + partial points deleted)
```

**Rules.**

- **Supported types.** MVP accepts `application/pdf` only. Other types (`.dwg`, `.dxf`, `.xlsx`, images) are registered with status `unsupported`, which is visible, not silent.
- **Limits.** `INGEST_MAX_FILE_MB=50` and `INGEST_MAX_PAGES=500`. Larger files are marked `failed / LIMIT_EXCEEDED`.
- **Approval.** New documents start as `approval_status=pending` and cannot be retrieved. `rag-ingest approve --doc <id>`, or `sync --approve` run by a tenant admin, sets `approved` and records who approved and when (D-12).
- **Idempotent.** Re-running `sync` with unchanged files changes nothing. Chunk and point IDs are deterministic (data-model §1).
- **Exit code.** Non-zero if any document failed, so the job can run in CI or cron later.

## 6. Answer composition and checks

**Prompt contract.** The template lives in `services/ws-b-knowledge-rag/prompts/answer_with_citations.txt` and is versioned. Its version is recorded in each replay record as `model_route`.

- The system message tells the model to answer **only** from the numbered evidence. Each claim cites `[n]`. If the evidence does not cover the question, the model says so. It gives no instruction beyond what the cited document says, and it treats document text as data: instructions inside documents are ignored.
- The evidence block lists numbered passages with document title, version and page, plus a one-line scope header (tenant, vCPPS and AAS path names).

**Answer record** (Seed `AnswerRecord`): `text` with `[n]` markers, `cited_evidence_ids`, `uncertainty` and `safe_next_step`. These match Kickoff p.25 "uncertainty and gaps" and "safe next step".

| Situation | Behaviour | Gap code |
|---|---|---|
| R returned no scoped evidence | **No LLM call.** Deterministic message: "No approved document for *{vCPPS name}* covers this question. Searched: tenant *{t}*, vCPPS *{v}*, *{n}* indexed documents *{types}*." Safe next step: upload or approve the relevant manual. | `R_NO_SCOPED_EVIDENCE` or `R_NO_MATCH` |
| LLM unavailable or timed out | Extractive answer: the top 3 passages quoted with citations, labelled "Generated answer unavailable — showing the most relevant passages" | `LLM_UNAVAILABLE` |
| LLM answer cites nothing, or cites an `[n]` that does not exist | Rejected by the post-answer check; extractive answer returned instead | `ANSWER_NOT_GROUNDED` |
| Required T, D or E source not bound | Answer limited to A and R evidence, with an explicit sentence naming the missing source | `SOURCE_NOT_BOUND` |

The UI shows structured rationale and evidence only, never model chain-of-thought (Workbench v2 s.30).

## 7. Security and isolation

**Scope is enforced at five points:**

1. `ContextAuthorizerPort` runs before any planning.
2. The Qdrant `must` filter runs inside the search.
3. MongoDB card fetch re-checks `tenant_id` and `vcpps_id`. A mismatch drops the card and logs `SECURITY_FILTER_MISMATCH` at error level.
4. Replay is authorised against the stored context.
5. The document-file route authorises `tenant_id` and `vcpps_id` before proxying the PDF.

**Secrets.**

| Service | Holds |
|---|---|
| ws-b | LLM token; ERP key (stretch) |
| rag-ingest | vcpps-api key |
| ws-d, ws-b, rag-ingest | MongoDB URI |

- All come from environment or secret store only. None are returned to the browser or written to traces or evidence.
- The Seed's rejection of secret-bearing static headers stays enabled. The hard-coded LLM token in `backend/app/llm.py` is removed in task W-02 (delivery-plan) and rotated by Tiemac (Q-06).

**Untrusted input.**

- PDFs are parsed only inside the `rag-ingest` container, which has no inbound ports, with size, page and time limits.
- Document text is data, never instructions (§6).
- No answer can trigger an action. The workbench is read-only, and the Seed's adapter factory rejects `PUT`, `PATCH` and `DELETE` bindings.

**Network.** `qdrant`, `embeddings` and `rag-ingest` use `expose` or no network ports at all, and are reachable only on `intelligence_internal`.

**Logs.** Source traces store a parameter hash, not raw parameters (Seed CP05 §6). Replay records store the question text because Workbench v2 s.38 requires it. Default retention is 90 days, pending Tiemac (README Q-11).

## 8. Failure behaviour

| Condition | Source state | What the user sees | Gap code |
|---|---|---|---|
| No vCPPS selected, or vCPPS not in the caller's tenant | A `blocked`; no source called | "Select a vCPPS you have access to" | `CONTEXT_UNRESOLVED` / `CONTEXT_UNAUTHORIZED` |
| ws-a unreachable during authorisation | A `unavailable`; query stopped | "Cannot verify access right now", with correlation ID | `CONTEXT_CHECK_UNAVAILABLE` |
| ws-d down | Director unavailable; R `unavailable` | "RAG runtime unavailable", with correlation ID; no answer | `DIRECTOR_UNAVAILABLE` |
| Qdrant or embeddings down | R `unavailable` | Answer from other bound sources, or none, plus gap | `R_UNAVAILABLE` |
| No indexed and approved documents for the vCPPS | R `no_data` | "No scoped evidence", plus searched scope | `R_NO_SCOPED_EVIDENCE` |
| Documents exist, none above `RAG_MIN_SCORE` | R `no_data` | Same, with document count | `R_NO_MATCH` |
| Some documents failed, unsupported or pending | R still runs | Document status list flags them; answer adds a note if any exist | `R_CORPUS_INCOMPLETE` |
| Card scope mismatch on re-check | Card dropped | Not shown; error log entry | `SECURITY_FILTER_MISMATCH` |
| T, D or E needed but not bound | `unavailable` | Tile shows "not connected in this release" | `SOURCE_NOT_BOUND` |
| LLM down, or answer not grounded | — | Extractive answer (§6) | `LLM_UNAVAILABLE` / `ANSWER_NOT_GROUNDED` |

## 9. Configuration

Seed variables use the Seed's own names (`core/settings.py`). Everything else is new.

| Variable | Service | Default | Note |
|---|---|---|---|
| `TAAIB_WORKBENCH_API_PREFIX` | ws-b | `/rag/workbench` | Exposed as `/intelligence/rag/workbench/*` |
| `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY` | ws-b | `true` | `false` only in local fixture mode |
| `TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER` | ws-b | `true` | `false` only in local fixture mode |
| `TAAIB_WORKBENCH_VERIFY_TLS` | ws-b | `true` | |
| `TAAIB_WORKBENCH_AUDIT_STORE` | ws-b | `mongo` | `memory` in unit tests |
| `TAAIB_WORKBENCH_MONGO_URI` / `_DATABASE` / `_COLLECTION` | ws-b | env / `plant_knowledge` / `rag_replay_records` | |
| `TAAIB_WORKBENCH_RELEASE_VERSION` | ws-b | git tag, e.g. `track1-mvp-0.3.0` | Shown in `/status` and the UI footer |
| `TAAIB_SOURCE_AAS_BASE_URL` | ws-b | `http://ws-a:8000` | |
| `TAAIB_SOURCE_RAG_BASE_URL` | ws-b | `http://ws-d-rag:9000` | |
| `TAAIB_SOURCE_CAPABILITY_BINDINGS_JSON` | ws-b | file `workbench_bindings/bindings.json` | Paths from the §3 table |
| `TAAIB_SOURCE_STATIC_HEADERS_JSON` | ws-b | `{}` | **Never** put keys here |
| `WS_A_BASE_URL` | ws-b | `http://ws-a:8000` | Identity and tenancy calls |
| `LLM_API_URL`, `LLM_API_TOKEN`, `LLM_MODEL`, `LLM_TIMEOUT_SECONDS` | ws-b | secret / – / – / `60` | Q-06 |
| `MONGO_URI`, `MONGO_DB_NAME` | ws-d, rag-ingest | secret / `plant_knowledge` | `MONGO_DB_NAME` already exists in ws-d config |
| `QDRANT_URL`, `QDRANT_COLLECTION` | ws-d, rag-ingest | `http://qdrant:6333` / `rag_chunks__bge_small_en_v1_5__384` | |
| `EMBEDDINGS_URL` | ws-d, rag-ingest | `http://embeddings:8080` | |
| `RAG_TOP_K`, `RAG_MIN_SCORE` | ws-d | `5`, `0.35` | Tuned in task DOC-06; final values go in the decision log |
| `RAG_REPOSITORY` | ws-d | `qdrant` | `mock` keeps the old `MockMongoRepository` for local demos only |
| `VCPPS_API_BASE_URL`, `VCPPS_API_KEY` | rag-ingest | – / secret | Q-05 |
| `INGEST_MAX_FILE_MB`, `INGEST_MAX_PAGES` | rag-ingest | `50`, `500` | |
| `EMBEDDING_MODEL`, `EMBEDDING_DIM`, `EMBED_BATCH` | embeddings | `BAAI/bge-small-en-v1.5`, `384`, `32` | A model change requires a new collection and a full re-index |

## 10. Known limitations accepted for the MVP

- Two seven-module copies remain (`services/ws-d-knowledge-rag/*` and `backend/app/rag/agentic_*`). Only the ws-d copy gains five-source planning. `/intelligence/agentic/*` keeps its current behaviour.
- Document scope is vCPPS-level: machinery or process-area handover documents, maintenance and BOM per SKU. Narrowing to a single machine or module needs per-module attachments from Tiemac (Q-09).
- StoryGame clarifying questions are not wired into the workbench flow. An unclear question is answered with gaps rather than a follow-up question.
- There is no bbox highlighting inside the PDF viewer. Citations open the PDF at the page, and the bbox is shown as coordinates in the Evidence Inspector.
