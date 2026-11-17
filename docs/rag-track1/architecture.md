# RAG Track 1: Architecture

**Aligned with the 31 October 2026 plan and Tiemac's architecture clarification.** This is a target specification, not deployment evidence. W-05 records the code baseline; V-01 and V-02 verify service, function and data-store mappings before B-02. Read [README.md](README.md) first. This file explains **where each piece runs, how a question flows through the system and how the Seed v1.0.0 is bound to the code that already exists**. Decision IDs (D-xx) refer to README §4.

## 1. Principles

1. **Extend, don't replace.** The Seed code set is used end to end (client requirement, 27 Oct): its execution service, adapters and UI run every workbench query, and its ports are bound to the existing seven-module path, replacing only the development stubs (B-02). Existing routes keep their contracts: `/intelligence/rag/query`, `/intelligence/rag/status`, `/intelligence/rag/session-summary`, `/intelligence/agentic/*` and every ws-a `/api/*` route (D-02).
2. **One context spine.** Every call carries `tenant_id` and `vcpps_id`, plus `aas_shell_id`, document scope and time window when known. Nothing runs before the context is authorised (D-14).
3. **MongoDB is the system of record; Qdrant is an index.** Qdrant holds vectors and filter fields only. Text and governance fields live in MongoDB (D-09).
4. **Visible state over silent fallback.** Every source ends in a lifecycle state, and every missing piece becomes a gap (§8).
5. **Read-only source plane.** No plant/BaSyx/ERP business writes. Read-semantic POST and the required ERP `rag-audit` POST are allowed (README §5).

## 2. Components and where the code goes

```mermaid
flowchart LR
  UI["Existing Vue shell and Guided Workflow Steps 1-7"] --> GW["Existing authenticated gateway"]
  GW --> B["ws-b: Workbench boundary and legacy RAG route"]
  GW --> C["ws-c: existing Agentic path"]
  B --> ID["ws-a: host identity and vCPPS authorization"]
  B -->|"Seed ports: narrow wrappers"| O["Existing seven-module path on ws-c (confirmed 3 Nov)"]
  C --> O
  B --> CTX["AAS and scoped Workflow outputs: A / T / D"]
  B --> R["ws-d: document retrieval, R source: DOC-03"]
  B --> ERP["ERP API: E-01 / E-02"]
  O --> LLM["Existing StoryGame and private LLM answer path"]
  R --> Q["Qdrant: index only"]
  R --> M["MongoDB on the Database VM, outside vcpps: knowledge cards, database our choice (Q-16)"]
  O --> AUD["Existing Buckets / evidence records: in memory today, persistence our choice (Q-16)"]
  ING["Internal rag-ingest CLI"] --> V["vcpps-api and BaSyx documents"]
  ING --> EMB["Local embeddings"]
  R --> EMB
  ING --> Q
  ING --> M
```

The inherited code has two seven-module paths: ws-c → `backend/app/agentic_service.py` / `backend/app/rag/agentic_*`, and ws-b legacy `/rag/query` → ws-d `RAGOrchestrator`. W-05 maps both and records fixed-context golden responses. Tiemac directs the Seed ports to the Agentic path and keeps ws-d as the R retrieval service (31 Oct); V-01 traces the real call graph and records the wrappers. This document does not approve a service relocation or a merge of the two implementations.

| Component | Location / task | Recorded status and target |
|---|---|---|
| Seed overlay and Vue module | `services/five-source-workbench/`, `frontend/src/modules/five-source-workbench/` | W-04/U-01 imported; a working shell is not proof of live evidence or seven-module bindings. |
| Host API boundary | `services/ws-b-knowledge-rag/` | B-01 mounted; identity/context adapters exist. Development Buckets/Booster/Enforcement/answer stubs must be replaced by B-02/B-03 bindings. |
| Source planning | ws-d `Director.plan_sources()`, `director_rules.json`, `/rag/plan` (ORC-01) | Transitional. `AgenticDirector` on the Agentic path has no A/T/D/R/E plan yet; B-02 moves the plan onto it so one Director remains on the workbench path. |
| Workflow context and UI | `frontend/src/App.vue`, `ContextSelector.vue`, `useModelingContext`, `useGenAi` | U-01b removes editable/hard-coded scope and live-to-demo fallback. Tenant comes from the session; vCPPS/modeling scope comes from Steps 1-7. |
| Document preparation | `services/rag-ingest/`, `services/embeddings/` | DOC-01/02 completed on platform branch (19 Oct): fixture sync/status, parser, chunker, local embeddings and index writer. |
| Real document retrieval | Existing `KnowledgeRepository` interface in ws-d | DOC-03 merged 28 Oct behind the interface, default `RAG_REPOSITORY=mock`. ws-d stays the R-source tool for the workbench and legacy retrieval; shared use waits for V-02. |
| Live documents and lifecycle | rag-ingest, DOC-04 | vcpps-api listing/download, approve/retire pending Q-05. |
| T and D | T-01 / D-01 | Reuse Step 7 telemetry and Step 2 model outputs/GRASP artifacts scoped by Steps 3-6; exact functions from W-05/V-01. |
| ERP | E-01 / E-02 | MVP: contract 1.1 / ERP 8.5.2, live evidence, deployment isolation and audit; Q-07 required. |
| Deployment | Root `docker-compose.yml`, DEP-01 | Follow the V-02 baseline map: reuse what exists; add internal Qdrant, embeddings or ingestion to the CI deployment artifact only for gaps Tiemac has reviewed. The optional intelligence compose alone does not deploy them. |
| Local validation | `intelligence/docker-compose.rag-local.yml` | MongoDB, Qdrant, embeddings and CLI. No complete telemetry/GPU stack; DEMO-01 needs an agreed environment or labelled recorded Workflow output. |

## 3. Target query flow: `POST /intelligence/rag/workbench/query/execute`

This is the B-02/B-03 behavioural sequence. It does not prescribe internal endpoints; ws-c exposes no per-port route today, and V-01 records the wrapper boundary.

1. UI supplies the read-only selected workflow context. Incomplete Steps 1-7 block execution. Resolve tenant/actor through the host session and authorize the selected vCPPS before any source call.
2. The existing Director produces A/T/D/R/E decisions with reason codes. The workbench reports readiness, eligibility and required-source gaps.
3. Existing Helpers/Helpers_Utils invoke only selected, configured capabilities within the authorized context. A resolves AAS context; T/D reuse the selected Workflow outputs; R searches with mandatory Qdrant filters and MongoDB re-check; E uses the server-owned vCPPS-to-ERP deployment binding.
4. Normalize permitted results to evidence envelopes with provenance, citations, freshness and ERP reality class. Evaluate source policy and redaction; record blocked, stale, unavailable and no-data states.
5. Existing Buckets retains evidence handles and correlation IDs; existing Enforcement checks the evidence; existing Booster creates a bounded packet.
6. Existing StoryGame asks for clarification when scope/evidence is ambiguous. Otherwise the existing private LLM answer path composes from evidence and existing Enforcement checks citations afterward. No LLM call without evidence; labelled extractive fallback if generation fails.
7. Persist the question, context, plan, trace, evidence snapshot, policy, gaps, answer and versions for authorized replay. Submit ERP `rag-audit` with the correlation ID and allowed evidence references, excluding prompt/protected payloads.
8. Return source states, rationale, trace, evidence, gaps and answer. Failures never switch to demo data. Replay returns the stored transaction and never regenerates an answer.

### Port bindings

| Port / responsibility | Target binding | Decision boundary |
|---|---|---|
| IdentityPort | ws-a `/api/session`, existing host identity | Resolve trusted identity; browser actor/tenant headers alone are insufficient. |
| ContextAuthorizerPort | Session tenant plus ws-a tenant-vCPPS membership | Fail closed on ws-a outage/fallback. Apply to query, replay using stored scope, and document files. |
| DirectorPort | Existing Director on the Agentic path (`AgenticDirector`), extended with the ORC-01 plan | Source selection, rationale and governance. The ws-d adapter in use today is transitional. |
| Helpers / Helpers_Utils | Existing scoped calls and normalization | Exact functions and transport recorded in V-01. |
| BucketsPort | Existing Buckets on the Agentic path | Evidence handles, card IDs and session state. Do not create a parallel evidence-session authority. |
| EnforcementPort | Existing Enforcement on the Agentic path, before and after the answer | Semantic and industrial-safety gating. Workbench mechanical policy does not replace it. |
| BoosterPort | Existing Booster on the Agentic path | Bounded, permitted evidence-to-prompt packet. Only normalized, permitted evidence enters it. |
| AnswerComposerPort | Existing StoryGame / answer path, B-03 | Grounded response with citations and gaps; no shortcut answer path. Q-06 LLM configuration; clarification and extractive fallback required. |
| AdminAuthorizerPort | Unbound for MVP policy mutation | Mutation disabled; governance UI/approval is S1 and needs proper authorization. |
| Audit store | Seed audit store and replay route, persisted by extending the existing Buckets / evidence records, EV-01 | Existing `BucketStore` has only an in-memory implementation, so persistence is a documented gap. Namespace, indexes and retention are ours to choose and report (Q-16); we propose a 90-day TTL. Stored-context replay authorization. |

### Source bindings

| Source | Target | Phase / dependency |
|---|---|---|
| A | Existing ws-a AAS context/hierarchy functions | MVP; preserve host context and verify hierarchy in QA-4. |
| T | Step 7 telemetry window for selected vCPPS, with freshness | MVP T-01; V-01. Do not issue unrelated fresh queries that change the selected run's scope. |
| D | Step 2 selected model outputs and GRASP/RL artifacts, scoped by goals/stream/horizon/SKUs in Steps 3-6 | MVP D-01; V-01. |
| R | Shared `KnowledgeRepository`, scoped Qdrant search and MongoDB full-card fetch | MVP DOC-03/04/06; only approved active records. |
| E | ERP `/handshake`, scoped modules/resources, `/context`, `/changes`, `/rag-audit` | MVP E-01/E-02; Q-07, contract 1.1 / ERP 8.5.2. |

ERP startup verifies contract/release (fail closed), builds an allowed-resource registry and excludes PROHIBITED resources. LIVE resources are read close to reasoning time; INDEX resources respect freshness budgets and the change feed. Preserve `realityClass`, freshness and authoritative source; never substitute hypothetical evidence for actual business state. Check `knowledge-governance` metadata for document AI-eligibility (approval authority: Tenant Admin, see data-model §6).

Selected but unbound capabilities remain `SOURCE_NOT_BOUND`, a visible gap. All five sources are planned MVP work; an unbound state does not redefine the scope. Seed ERP simulator output must be labelled and must not be claimed as live acceptance.

## 4. Director: reason-coded source plan (D-05)

ORC-01 initially added `Director.plan_sources()` beside ws-d `analyze_request()`. B-02 must bind planning to the existing Director on the Agentic path, preserving the reason-coded contract. The existing rule-based implementation is **deterministic**: rules live in `director_rules.json` (keyword groups → intent class → sources), so the team can tune them without code changes. It never calls an LLM.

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

**Status:** DOC-01 fixture sync/status and DOC-02 embeddings exist; the live vcpps-api source and approve/retire commands below are DOC-04 targets, pending Q-05.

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

**B-03 target.** Reuse the existing StoryGame / answer path on the Agentic path through AnswerComposerPort, with no shortcut answer path. StoryGame asks a clarifying question when evidence is ambiguous. Version the citation prompt at the mapped answer boundary and record the actual model route and release; a ws-b-only LLM implementation is not the approved replacement for this path.

- The system message tells the model to answer **only** from the numbered evidence. Each claim cites `[n]`. If the evidence does not cover the question, the model says so. It gives no instruction beyond what the cited document says, and it treats document text as data: instructions inside documents are ignored.
- The evidence block lists numbered passages with document title, version and page, plus a one-line scope header (tenant, vCPPS and AAS path names).

**Answer record** (Seed `AnswerRecord`): `text` with `[n]` markers, `cited_evidence_ids`, `uncertainty` and `safe_next_step`. These match Kickoff p.25 "uncertainty and gaps" and "safe next step".

| Situation | Behaviour | Gap code |
|---|---|---|
| Document lookup returned no scoped evidence | **No LLM call.** Deterministic message: "No approved document for *{vCPPS name}* covers this question. Searched: tenant *{t}*, vCPPS *{v}*, *{n}* indexed documents *{types}*." Safe next step: upload or approve the relevant manual. | `R_NO_SCOPED_EVIDENCE` or `R_NO_MATCH` |
| LLM unavailable or timed out | Extractive answer: the top 3 passages quoted with citations, labelled "Generated answer unavailable — showing the most relevant passages" | `LLM_UNAVAILABLE` |
| LLM answer cites nothing, or cites an `[n]` that does not exist | Rejected by the post-answer check; extractive answer returned instead | `ANSWER_NOT_GROUNDED` |
| Any required source unavailable, stale, blocked or unbound | Limit the answer to permitted available evidence and explicitly name the missing source; do not imply complete coverage | `SOURCE_NOT_BOUND` |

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
| Existing answer / ERP adapter boundary (mapping recorded in V-01) | LLM token and ERP deployment-scoped key, injected server-side only |
| rag-ingest | vcpps-api key |
| ws-d, ws-b, rag-ingest | MongoDB URI |

- All come from environment or secret store only. None are returned to the browser or written to traces or evidence.
- The Seed's rejection of secret-bearing static headers stays enabled. W-02 removed hard-coded LLM credentials; Tiemac rotation and the working answer endpoint remain Q-06 dependencies.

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
| Existing Director path down | Planning unavailable; stop execution | Visible planning error with correlation ID; no answer | `DIRECTOR_UNAVAILABLE` |
| Qdrant or embeddings down | R `unavailable` | Answer from other bound sources, or none, plus gap | `R_UNAVAILABLE` |
| No indexed and approved documents for the vCPPS | R `no_data` | "No scoped evidence", plus searched scope | `R_NO_SCOPED_EVIDENCE` |
| Documents exist, none above `RAG_MIN_SCORE` | R `no_data` | Same, with document count | `R_NO_MATCH` |
| Some documents failed, unsupported or pending | R still runs | Document status list flags them; answer adds a note if any exist | `R_CORPUS_INCOMPLETE` |
| Card scope mismatch on re-check | Card dropped | Not shown; error log entry | `SECURITY_FILTER_MISMATCH` |
| Any required source not bound | `unavailable` | Tile shows "not connected in this release" | `SOURCE_NOT_BOUND` |
| ERP 401 / prohibited 403 / missing 404 or no data | E blocked, unavailable or no-data as appropriate | Explicit authorization, policy or data gap; no cross-deployment fallback | ERP contract error mapped to a visible gap |
| Required source evidence stale | stale / partial | Refresh where allowed, otherwise warn and limit the answer; no silent reuse as fresh | Source freshness gap |
| LLM down, or answer not grounded | — | Extractive answer (§6) | `LLM_UNAVAILABLE` / `ANSWER_NOT_GROUNDED` |

## 9. Configuration

These are target deployment settings, not assertions about effective defaults. The current platform ws-b wrapper defaults both identity requirements to false and uses development module stubs. DEP-01 must explicitly set/check all three production security switches; B-02 replaces stubs. Optional/intelligence compose is not the root deployment artifact.

| Variable | Service | Target / proposed value | Note |
|---|---|---|---|
| `TAAIB_WORKBENCH_API_PREFIX` | ws-b | `/rag/workbench` | Exposed as `/intelligence/rag/workbench/*` |
| `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY` | ws-b | `true` | `false` only in local fixture mode |
| `TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER` | ws-b | `true` | `false` only in local fixture mode |
| `TAAIB_WORKBENCH_VERIFY_TLS` | ws-b | `true` | |
| `TAAIB_WORKBENCH_AUDIT_STORE` | ws-b | `memory` until Q-16; then our recorded store | Do not enable `mongo` on a shared environment before Tiemac has seen the choice |
| `TAAIB_WORKBENCH_MONGO_URI` / `_DATABASE` / `_COLLECTION` | ws-b | env / our choice (Q-16) / our choice (Q-16) | Database VM MongoDB, outside `vcpps` |
| `TAAIB_WORKBENCH_RELEASE_VERSION` | ws-b | git tag, e.g. `track1-mvp-0.3.0` | Shown in `/status` and the UI footer |
| `TAAIB_SOURCE_AAS_BASE_URL` | ws-b | `http://ws-a:8000` | |
| `TAAIB_SOURCE_RAG_BASE_URL` | ws-b | `http://ws-d-rag:9000` | |
| `TAAIB_SOURCE_CAPABILITY_BINDINGS_JSON` | ws-b | file `workbench_bindings/bindings.json` | Paths from the §3 table |
| `TAAIB_SOURCE_STATIC_HEADERS_JSON` | ws-b | `{}` | **Never** put keys here |
| `WS_A_BASE_URL` | ws-b | `http://ws-a:8000` | Identity and tenancy calls |
| `LLM_API_URL`, `LLM_API_TOKEN`, `LLM_MODEL`, `LLM_TIMEOUT_SECONDS` | existing answer boundary (V-01) | secret / – / – / `60` | Q-06 |
| `MONGO_URI`, `MONGO_DB_NAME` | ws-d, rag-ingest | secret / our choice (Q-16) | Code default `plant_knowledge` until the team decides |
| `QDRANT_URL`, `QDRANT_COLLECTION` | ws-d, rag-ingest | after Q-16 | Not running in any deploy (3 Nov); local defaults `http://qdrant:6333`, `rag_chunks__bge_small_en_v1_5__384` |
| `EMBEDDINGS_URL` | ws-d, rag-ingest | after Q-16 | Not running in any deploy (3 Nov); local default `http://embeddings:8080` |
| `RAG_TOP_K`, `RAG_MIN_SCORE` | ws-d | `5`, `0.35` | Tuned in task DOC-06; final values go in the decision log |
| `RAG_REPOSITORY` | ws-d | `mock` until Qdrant is deployed (Q-16, DEP-01), then `qdrant` | Selector from DOC-03. Mock results are never live evidence. |
| `VCPPS_API_BASE_URL`, `VCPPS_API_KEY` | rag-ingest | – / secret | Q-05 |
| `INGEST_MAX_FILE_MB`, `INGEST_MAX_PAGES` | rag-ingest | `50`, `500` | |
| `EMBEDDING_MODEL`, `EMBEDDING_DIM`, `EMBED_BATCH` | embeddings | `BAAI/bge-small-en-v1.5`, `384`, `32` | A model change requires a new collection and a full re-index |

## 10. Limits and unresolved integration decisions

- V-01 must confirm the Agentic path's call graph and record the wrappers and the T/D output map; ownership of hierarchy/throughput gaps is still open with Marek. StoryGame integration is required B-03 work, not an accepted omission.
- W-05 must preserve both legacy `/rag/query` and `/agentic/*` response baselines. DOC-03 supplies their shared real documents; L-01 secures legacy retrieval before DEP-01.
- Plant-level slots do not supply per-machine/module attachments; S5 depends on a future upload API. Do not map workflow stream IDs to AAS module IDs without an authoritative mapping.
- The proposed MVP matrix is 100 plan-only rows plus five representative execute paths; full execute is S2, pending Q-08 acceptance.
- Live ERP is required; the late-Q-07 simulator deviation remains pending Q-08. Simulated, recorded and live evidence must be distinguishable.
- Citations open the PDF at its page and display bbox coordinates in the inspector; no in-PDF bbox highlighting is promised.
- The local RAG stack cannot supply live Step 2-7 telemetry/model runs or host the GPU LLM. DEMO-01 uses Q-12's environment or labelled recorded outputs with the agreed Q-06 endpoint.
- Governance modes, readiness UI, UI approval and JSON export are S1; OCR is S3; deeper performance work is S4. See client-plan §2 for the authoritative order.
