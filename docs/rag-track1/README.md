# RAG Track 1: Specification and 6-Week MVP Plan

| | |
|---|---|
| Team | DCC-6347 (Keyang Lyu, Tianyi Ma, Usman Rashid, Bohan Zhang) |
| Client | Dr. Michael Treasure, Tiemac (TCOMT Corporation) |
| Status | **Draft for team review.** Nothing here is approved by Tiemac until the open questions in §6 are answered. |
| Last updated | 11 Oct 2026 |
| AI assistance | Drafted with an AI assistant from the sources listed in §8 and an audit of this repository. Per the client's GenAI policy (Kickoff p.122), every section must be read and corrected by the team. Reviewed by: ☐ Keyang ☐ Tianyi ☐ Usman ☐ Bohan |

This folder describes **what we will build for Track 1 and in what order**. The other files in `docs/` describe the existing TAAIB platform. Where they disagree with this folder about the RAG component, this folder takes precedence.

| File | What it answers |
|---|---|
| [README.md](README.md) (this file) | Goal, MVP scope, what exists today, key decisions, open questions, traceability |
| [architecture.md](architecture.md) | Components, request and ingestion flows, how the Seed v1.0.0 is bound to existing code, Director rules, failure behaviour, security |
| [data-model.md](data-model.md) | MongoDB collections, Qdrant collection, chunking rules, IDs, document status lifecycle |
| [api.md](api.md) | External and internal endpoints, payloads, error and gap codes, ingestion CLI |
| [delivery-plan.md](delivery-plan.md) | Three sprints, owners, acceptance criteria, first implementation task, tests, demo script |

---

## 1. Goal in one paragraph

Tiemac's 4 Oct 2026 email defines Track 1 as the **full RAG component**. The minimum bar is the design and implementation scope of the starter code (**Seed v1.0.0**), its documentation and the **Workbench deck v2**. We must integrate it into the existing Intelligence Layer without regressions and add **OpenDataLoader** PDF parsing. That scope is larger than four students can finish in six weeks. So we commit to a **minimum viable product (MVP)** that runs end to end, and we rank the remaining client requirements as stretch goals in a fixed priority order (§3.2).

**MVP in one sentence:** for a selected vCPPS, a user asks a document question in the Intelligence Layer and gets an answer that cites the document, version and page. If no approved document in that vCPPS covers the question, the user gets an explicit "no scoped evidence" message instead. Either way the response shows which of the five sources were used or skipped and why, and carries a correlation ID that replays the whole transaction.

Terms used throughout:

- **Selected vCPPS / context spine.** The one production system the user picked, plus its tenant, AAS shell and time window. Every lookup is filtered by it (Kickoff p.10, p.49).
- **Five sources.** A = AAS, T = Telemetry, D = Descriptive AI + GRASP, R = RAG Documents, E = ERP (Workbench v2 s.45).
- **Chunk / knowledge card.** One passage of a parsed document, stored with its page and position. The inherited code calls these *knowledge cards*.
- **Gap.** A visible statement that evidence is missing, blocked, stale or unavailable. It replaces any guess (Kickoff p.42 "No silent failure").

---

## 2. Where we start: audit of the current code

Audited on 11 Oct 2026 against this repository (`main` at `2e86692`, which contains Tiemac `main` up to `abbf131`, 7 Oct 2026).

| Area | What the code does today | Evidence |
|---|---|---|
| Deployed request path | Browser → gateway (nginx `auth_request` edge check) → `/intelligence/rag/query` → **ws-b** → **ws-d** `/rag/retrieve` → `RAGOrchestrator` (the 7 modules) | `intelligence/gateway/templates/default.conf.template`, `services/ws-b-knowledge-rag/app.py:139`, `services/ws-d-knowledge-rag/rag_orchestrator.py` |
| Document retrieval | **Mock only.** `MockMongoRepository` returns 3 hard-coded cards. There is no Qdrant client, no embedding call and no PDF parser anywhere in the repo. | `services/ws-d-knowledge-rag/helpers.py:41`, `rag_orchestrator.py:87`. `config.py` names a `knowledge_cards` collection and `all-MiniLM-L6-v2`, but nothing uses them. |
| Retrieval scope | ws-b forwards `tenant_id`, `plant_id` and `asset_ids` only. The frontend sends the **vCPPS ID in the `plantId` field**. There is no `vcpps_id` filter. | `frontend/src/composables/useGenAi.ts:295`, `services/ws-b-knowledge-rag/app.py:152-160` |
| Seven modules | Implemented **twice**: `services/ws-d-knowledge-rag/*` (RAG path, keyword Director that decides whether documents are needed) and `backend/app/rag/agentic_*` (used by ws-c `/agentic/*`). The agentic Director's evidence plan always requests AAS, telemetry, models and GRASP, with no documents, no ERP and no reason codes. | `services/ws-d-knowledge-rag/director.py`, `backend/app/rag/agentic_director.py:167` |
| Where documents live | BaSyx AAS File attachments in the `HandoverDocumentation`, `HandoverDocumentationPA`, `Maintenance` and `BOM_{sku}` submodels of each vCPPS. They are uploaded through vcpps-api and listed and downloaded there with an `X-API-Key`. Metadata sits in a sibling `{idShort}_Meta` collection (title, version, effective date, vendor, tags, uploader). There is **one slot per document type**, a new upload overwrites the old file with no history, and there is **no approval field**. | `vcpps-api/server.js:1829` (upload), `:1977` (list), `:2077` (download) |
| Telemetry store | Live telemetry is read from **TimescaleDB** since 23 Sep 2026. DD v1 still says InfluxDB. | commit `ed5ed89`, `backend/app/telemetry_adapter.py` |
| Identity | ws-a `/api/session` resolves the user and tenant from the JWT or `X-Forwarded-Email`. ws-a `/api/vcpps-list` returns only the tenant's vCPPS (fixed 23 Sep, `ea09f80`). | `backend/app/main.py:767`, `:1178` |
| Tests and CI | Backend: 15 pytest tests in 2 files. ws-b, ws-c, ws-d: no tests. Frontend: `vue-tsc -b && vite build` only. GitLab CI has deploy jobs only. | `backend/tests/`, `frontend/package.json`, `.gitlab-ci.yml` |
| Security | `backend/app/llm.py` contains a **hard-coded LLM URL and bearer token**. | `backend/app/llm.py` (value not reproduced here) |
| Seed v1.0.0 | Overlay package `taaib_workbench` (28 tests) plus a Vue module. Every port and source binding is **empty by default**. Its "Q001–Q100 100/100 PASS" uses `MatrixFixtureDirector`, which reads the expected sources from the matrix, so it tests the harness, not a real Director. The Vue module fails `vue-tsc` with 4 errors as shipped. | Seed package from Tiemac (`TAAIB-vCPPS-Five-Source-Adapter-Workbench-GT-Track1-Development-Seed-v1.0.0-FINAL.zip`); fix noted in `delivery-plan.md` task W-04 |

**What this means.** Workbench v2 s.18 describes the work as "close gaps in an inherited RAG baseline". For documents, the gap is the whole pipeline: registry, parsing, chunking, embeddings, vector index and scoped retrieval. That pipeline is the critical path of the MVP.

---

## 3. Scope

### 3.1 MVP: committed for the end of Sprint 3 (week 6)

| ID | Capability | Done when | Client source |
|---|---|---|---|
| M1 | **Context spine enforced on the server.** `tenant_id`, `vcpps_id`, optional `aas_shell_id` and document scope, and the time window travel with every call. The vCPPS must belong to the caller's tenant; otherwise the query is blocked. | A query for a vCPPS outside the caller's tenant returns `BLOCKED / CONTEXT_UNAUTHORIZED` and touches no source. | Kickoff p.49-50, p.71; Seed CP05 §2 |
| M2 | **Document ingestion.** For one vCPPS: list its BaSyx documents → register → parse with OpenDataLoader → chunk → embed locally → index in Qdrant. Each document's status is visible. A failed parse is never partly indexed, and an overwritten document is superseded. | Three sample manuals for three vCPPS are indexed with full metadata, and an image-only PDF ends as `failed`. | Kickoff p.38, p.57-59; Workbench v2 s.20 |
| M3 | **Scoped retrieval.** Hard filters on tenant, vCPPS, `active` and `approved` are applied **inside** the vector search. Full chunk text is then read from MongoDB, which is the system of record. | The leakage test in M8 passes. | Kickoff p.60; Workbench v2 s.12, s.15 |
| M4 | **Cited answer.** Uses the existing private LLM route. Every claim cites `[n]`, mapped to document, version, page and bbox. No evidence produces an explicit gap naming the scope searched. If the LLM is down, the system shows the retrieved passages, labelled as such. | 20 test questions with known pages: correct document and page in the top 5 for ≥ 80 %, and 5/5 out-of-scope questions answered with a gap. | Kickoff p.25, p.61; Workbench v2 s.40 |
| M5 | **Five-source workbench spine (Seed grafted).** The source registry and health checks cover A/T/D/R/E. The **existing ws-d Director**, extended, emits a reason-coded plan for all five sources. A and R are bound. T, D and E are **shown honestly**: `SKIPPED` with a reason when not needed, and `UNAVAILABLE — not bound in this release` (a visible gap) when needed. | The plan-only run of all 100 matrix rows reports agreement. A is selected in 100 % of rows, R is selected exactly when expected in ≥ 90 % of rows, and every mismatch is reviewed. | Workbench v2 s.11, s.29-31; Seed handoff §3 |
| M6 | **Evidence and replay.** Every query returns a correlation ID. The replay record (question, context, plan, trace, evidence, gaps, answer, versions) is stored in MongoDB, and replay is authorised against the stored context. | Opening a past correlation ID reproduces the same plan, evidence and answer, and fails for another tenant. | Workbench v2 s.38, s.69; Seed CP05 §2 |
| M7 | **Vue workbench inside the existing app.** Context header, five source tiles, "why these sources", answer with clickable citations (opens the PDF at the page), evidence inspector, replay by correlation ID, and a document status list for the vCPPS. No second login, router or tenant store. | Reviewers can run the M8 demo without developer tools. | Workbench v2 s.28-36; Seed handoff §3 Phase F |
| M8 | **Proof.** Leakage test across 3 vCPPS, R failure permutations, plan-only matrix report, regression smoke of existing flows, and deployment to `georgia-tech/production` with a release label in `/intelligence/health`. | The evidence pack in `delivery-plan.md` §6 is complete. | Kickoff p.76-77, p.80 #5 #6 #8 |

**Coverage of the client's 100-question matrix.** With A and R bound, the 10 rows whose expected sources are A or A+R can be answered fully. The other 90 rows return R evidence where relevant plus visible gaps for T, D and E. Each stretch goal raises the number of fully answerable rows: T → 14, D → 26, E → up to 100.

### 3.2 Stretch, in priority order: start the next only when the previous is done and the MVP is green

**Update 23 Oct:** S1 (T) and S2 (D) moved into the MVP as tasks T-01 and D-01 in Sprint 2, to meet the Seed handoff guide (Phase B, §9 representative rows). M5 therefore binds A, T, D and R.

**Update 23 Oct (2):** Track 2 is dropped (S7 and the IaC status app no longer apply). The remaining Track 1 requirements, including the §3.3 deferrals, are now stretch S1-S7 in [client-plan.md](client-plan.md) §2; the table below is kept for history.

| # | Stretch goal | Why this order |
|---|---|---|
| S1 | Bind **T** (Telemetry) to the existing ws-a telemetry functions (read-only) | Cheapest. The code exists in `backend/app/telemetry_adapter.py`. Unlocks A+T and A+T+R rows. |
| S2 | Bind **D** (Descriptive AI + GRASP) to the existing ws-a dashboard, insight and behaviour-profile functions | The Kickoff says these pipelines must be "preserved and incorporated" (p.61, p.73). Unlocks root-cause rows. |
| S3 | **ERP Source-5 adapter**: handshake, resources, composite context, evidence envelope with `realityClass` and freshness, `rag-audit` | Required by the client (Kickoff p.62-65; 74 of 100 rows need E), but **blocked on the ERP handoff package** (ERP guide p.20). Built against the contract with Seed simulators until access arrives. |
| S4 | Admin surfaces: per-source readiness tests in the UI, read-only policy view, evidence export (JSON) | Seed features beyond the MVP spine (Workbench v2 s.27, s.42). |
| S5 | OCR for scanned PDFs (OpenDataLoader hybrid mode, local) | Only if test documents turn out to be scans. |
| S6 | Deployed-HTTP run of all 100 rows with documented waivers | Becomes meaningful once T, D and E are bound. |
| S7 | Track 2 backup (optional per client) | Needs Azure access, which Tiemac grants only after Track 1 progress. |

### 3.3 Deferred: we propose not to do these in the 6 weeks. **Client confirmation required (Q-08).**

| Item | From | Reason |
|---|---|---|
| AAS hierarchy UI rework (Iteration Plan US2) | Kickoff p.51-52 | The 4 Oct email narrowed Track 1 to the RAG component. The A adapter still uses the existing hierarchy and context endpoints. |
| MongoDB throughput KPI (US3) | Kickoff p.53-56 | Not part of the RAG component. The D source exposes existing KPIs read-only (S2). |
| Separate Vue IaC status app (US12) | Kickoff p.69 | Track 2 infrastructure. GPU work is out of scope per the client. |
| Merging the two seven-module copies | Audit in §2 | High regression risk. Recorded as a known limitation (D-04). |

---

## 4. Key decisions

Full reasoning is in the linked files. A decision changes only by team agreement, and the change is recorded here with a date.

| ID | Decision | Why | Details |
|---|---|---|---|
| D-01 | Work in the client platform repo on branch **`georgia-tech/production`**, through feature branches and merge requests. The GitHub copy is a mirror for course review. | Tiemac designated this branch for GT work (`docu/GEORGIA_TECH_BRANCH.md` on that branch, commit `da307f5`), and deploys run from GitLab CI. | delivery-plan §1 |
| D-02 | **Preserve first.** Graft the Seed and extend the existing services. Existing routes `/intelligence/rag/query` and `/intelligence/agentic/*` keep their request and response contracts. The only behaviour change: the legacy `/rag/query` gains the same authorisation check, because it will start returning real documents (api.md §6). | Kickoff p.42 #06; Workbench v2 s.12; Seed handoff §12 | architecture §1 |
| D-03 | **Mount the Seed workbench API in ws-b** (the RAG boundary service) at `/rag/workbench/*`, which is exposed as `/intelligence/rag/workbench/*`. | ws-b is already the RAG boundary behind the gateway's edge check, so no nginx change is needed. Its dependencies are unpinned and compatible with the Seed; ws-d pins FastAPI 0.104 and Pydantic 2.5, which are too old for the Seed. ws-a and the dashboard stay untouched. | architecture §2 |
| D-04 | **Under review (client feedback, 23 Oct; settle in IR-01):** the client wants the workbench flow to run through the existing seven-module Agentic path, which the GenAI Assistant reaches through ws-c `AgenticService`. Original decision: **R uses the ws-d pipeline copy**, which is the deployed `/rag/query` path. `backend/app/rag/agentic_*` (ws-c) is not modified in Track 1. | Touch one copy only. Merging them is deferred (§3.3). | architecture §2, §10 |
| D-05 | **The Director is the existing ws-d `Director`**, extended with an additive `plan_sources()` method that returns a reason-coded A/T/D/R/E plan from deterministic rules. No second Director, and no LLM in source selection. | Seed: "the current Director remains the source-selection authority". Workbench v2 s.41: deterministic reason codes. Deterministic rules are testable against the matrix. | architecture §4 |
| D-06 | The **document source of truth is BaSyx**, accessed through vcpps-api list and download with a server-side key. There is no new upload UI in the MVP. | Documents already live there (Kickoff p.57 "AAS uploads → Registry"). | architecture §5 |
| D-07 | **OpenDataLoader PDF** (`opendataloader-pdf`, local CPU mode, Java 11+ in the image) produces JSON elements with page and bounding box. Any parse error or empty text means the whole document is `failed`. | Kickoff p.58. Apache-2.0 for v2.0+. No GPU required. | data-model §4 |
| D-08 | **Embeddings run in a local service using `BAAI/bge-small-en-v1.5`** (384 dimensions, cosine, 512-token input), with the model baked into the image. | The model named in the inherited config, all-MiniLM-L6-v2, truncates input at 256 tokens, which is too short for procedure chunks. The model is configurable, and the collection name encodes model and dimension. Embeddings stay local (Workbench v2 s.15). | data-model §5 |
| D-09 | **MongoDB is the system of record; Qdrant is index-only.** Database `plant_knowledge`, which is ws-d's existing default; collections in data-model §2. The Qdrant point ID equals the chunk ID. | Workbench v2 s.12, s.15; Seed CP05 §7; DD v1 Data Design | data-model §2-3 |
| D-10 | **Chunking** is structure-aware over OpenDataLoader elements: target ~350 tokens, hard maximum 480, a table is never split mid-row, and a chunk spans at most 2 pages. Every chunk carries its page and bbox list. | Fits the 512-token model, keeps citations precise, and answers the Kickoff decision-register item "RAG chunking strategy" (p.121). | data-model §4 |
| D-11 | **Filters are applied before scoring**, inside Qdrant: must `tenant_id`, `vcpps_id`, `status=active`, `approval_status=approved`. Results are re-checked against MongoDB, and any mismatch is dropped and logged as a security gap. | Kickoff p.57, p.60: "do not rely on post-hoc filtering". | data-model §3 |
| D-12 | **Document approval** lives in our registry (`pending` → `approved` / `rejected`, set by a tenant admin through the ingestion CLI). Only approved documents can be retrieved. | BaSyx metadata has no approval field. Kickoff p.60 #03 and Seed CP05 §7 require it. ERP `knowledge-governance` may become the authority later (Q-03). | data-model §6 |
| D-13 | **Ingestion is admin-only and internal**: a CLI run as a one-shot job in a dedicated `rag-ingest` container on the internal network, never through the public gateway. Users see document status read-only. | Avoids building a new authorisation surface in the MVP, and keeps untrusted PDF parsing out of the request-serving services. | api §4 |
| D-14 | **Identity and tenancy reuse ws-a.** The Seed `IdentityPort` calls ws-a `/api/session` with the incoming identity headers. `ContextAuthorizerPort` requires the vCPPS to be in ws-a `/api/vcpps-list` for that tenant, and fails closed on fallback data. Production flags `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY` and `TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER` are on. | Seed CP05 §1-2. Never trust browser-supplied tenant headers. | architecture §7 |
| D-15 | **Storage field names use `snake_case`**, matching ws-d and the Seed models. New workbench APIs follow the Seed contract (`snake_case`). Legacy routes keep their `camelCase`. | One naming rule per layer. The DD v1 camelCase examples map 1:1 (data-model §8). | data-model §8 |

---

## 5. Constraints that apply to every task

From Kickoff p.24, p.42, p.123 and Seed CP05 §3-6.

1. **Read-only evidence plane.** No PLC, actuator, MQTT, BaSyx or ERP writes from any Track 1 code. Source adapters may use only `GET`, `HEAD` and `POST`.
2. **No cross-vCPPS or cross-tenant data** in retrieval, answers, replay or logs.
3. **No secrets in code, the browser, traces or evidence.** Keys come from environment or secret stores only. The ERP key and vcpps-api key are used only by servers.
4. **No public endpoints.** Qdrant and the embeddings service have no published ports in deployment.
5. **No silent failure.** Missing, blocked, stale or unbound sources appear as gaps, never as zeros or invented facts.
6. **No rewrite of working flows.** Changes are additive, behind the Seed ports, and run against the regression smoke before merge.

---

## 6. Open questions for Tiemac

| ID | Question | Needed by | Owner to ask |
|---|---|---|---|
| Q-01 | May we add two containers, **Qdrant and an embeddings service**, to the intelligence stack on the WebServer VM, with internal network only? Which Qdrant version do you prefer? | Sprint 1, week 2 | Marek |
| Q-02 | May the RAG data use a separate MongoDB database **`plant_knowledge`** (ws-d's existing default) on the platform MongoDB? | Sprint 1, week 2 | Marek |
| Q-03 | **Who approves a document for AI use?** Our proposal: a tenant admin, recorded in our registry. Should ERP `knowledge-governance` be the authority instead? | Sprint 2 | Dr. Treasure, Michael |
| Q-04 | Which **3 demo vCPPS** (ideally in 2 tenants) and which approved sample manuals should we use for isolation tests? (Kickoff p.130 Q5) | Sprint 1, week 1 | Marek |
| Q-05 | A **vcpps-api key scoped to GT** for server-side document listing and download | Sprint 1, week 2 | Marek |
| Q-06 | **LLM endpoint** for answer composition from ws-b (URL, model, token through the secret store). Please also **rotate the token hard-coded in `backend/app/llm.py`**. | Sprint 2, week 3 | Zayn / Marek |
| Q-07 | **ERP handoff package**: base URL, `deploymentCode` per demo tenant/vCPPS, `x-api-key`, contract artifacts, test vectors (ERP guide p.20). When? | **Now** (E-01 in Sprint 2 since 23 Oct) | Michael |
| Q-08 | Do you accept the **deferrals in §3.3**, namely the AAS tree UI, the throughput KPI and the IaC status app? | Go/No-Go | Dr. Treasure |
| Q-09 | Can documents be attached **per machine or module**? The upload API currently targets only `machinery` or `process-area` (`vcpps-api/server.js:1812`). Until then, module-level narrowing (Kickoff p.60 #02) is not possible. | Sprint 2 | Zayn (answered 19 Oct by `docu/AAS_DOCUMENT_UPLOAD_GUIDANCE.md`: plant-level slots only) |
| Q-10 | May the embeddings image download its model from Hugging Face at **build time**, or must we mirror it? | Sprint 1, week 2 | Marek |
| Q-11 | How long may **replay records** (which include question text) be kept? We propose 90 days. | Sprint 2 | Dr. Treasure |
| Q-12 | Is there a **test environment** for `georgia-tech/production`? If not, do we validate on the local stack and hand the branch to Tiemac for review and merge into `main`? (Added 22 Oct) | Sprint 2, week 4 | Marek |
| Q-13 | May real client documents be processed on **team laptops** for local testing, or only on Tiemac infrastructure? (Kickoff p.130 #06; added 22 Oct) | Before real documents are shared | Dr. Treasure |

---

## 7. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Approval for new containers or the database (Q-01, Q-02) is slow | MVP cannot be deployed | Build and test on the local stack, ask in week 1, and deploy in Sprint 3 |
| Sample documents are scanned images | Nothing to index | Ask for text PDFs (Q-04). OCR is stretch S5. |
| ERP handoff never arrives | E stays `UNAVAILABLE` | Already outside the MVP. Build S3 against the contract and simulators. |
| The two seven-module copies drift | Confusing behaviour | Touch only ws-d (D-04) and record a known limitation |
| Retrieval quality is too low with a small model | Wrong citations | Labelled 20-question set and tuning of `RAG_MIN_SCORE` and `top_k` in Sprint 2. The model can be swapped with a full re-index. |
| Course workload in weeks 5-6 (Expo, DD v2) | Sprint 3 slips | Sprint 3 holds proof and hardening only; no new features start after week 5 |

---

## 8. Sources and traceability

**Client material** (provided by Tiemac; not stored in this repository):
- **Kickoff**: TAAIB vCPPS Phase 2 GT Kickoff Development Guide
- **Workbench v2**: Five-Source Adapter Workbench Deck v2, 75 slides; the earlier 61-slide deck is a subset
- **Seed**: Seed v1.0.0 zip, including `FINAL_STUDENT_HANDOFF_GUIDE`, `CP05_SECURITY_AND_PRODUCTION_BOUNDARIES` and `KNOWN_LIMITATIONS_AND_FINISHING_WORK`
- **ERP guide**: ERP Source-5 RAG API guide (PDF, ERP 8.4.8) and the v2 summary in `ERP Platform RAG API Integration Guide.md` (ERP 8.5.2, contract 1.1)
- `taaib_vcpps_phase_2_development_guide.md`

**Team material** (team course deliverables; not stored in this repository):
- Iteration Plan, with user stories US1-US12
- Detailed Design v1 (DD v1)
- User Research report, with requirements R-01…R-61
- User stories (39 stories)
- Mid-level prototype tasks

| Client requirement | Covered by |
|---|---|
| RAG indexes AAS module/submodule documents (Kickoff p.80 #5) | M2, D-06, D-07; data-model §4 |
| RAG retrieval is selected-vCPPS scoped (p.80 #6) | M1, M3, D-11; leakage test in delivery-plan §5 |
| Chunk metadata contract (p.59) | data-model §2.2 |
| OpenDataLoader requirements (p.58) | D-07; data-model §4 |
| Answer pattern and gaps (p.25, p.61) | M4; architecture §6 |
| Audit evidence (p.72), evidence record (Workbench v2 s.38) | M6; data-model §2.4 |
| Source lifecycle and tiles (Workbench v2 s.11, s.29) | M5, M7 |
| API surface (Workbench v2 s.37; Kickoff p.66) | api.md |
| Acceptance tests (Workbench v2 s.69; Kickoff p.74-77) | delivery-plan §5 |
| Seed definition of done, 14 points (Seed handoff §10) | MVP covers points 1-10 and 12-14 for A and R. Point 11 (reproducible 100-question baseline) is partial: plan-only for all rows, execute-mode for A and R rows. See delivery-plan §7. |
| Team requirements R-18…R-23 and R-32…R-40; US5, US7, US8, US9, US11 | delivery-plan §8 |
