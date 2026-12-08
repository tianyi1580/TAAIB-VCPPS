# Implementation memo: Five-Source Workbench

Georgia Tech Team 6347 · release `main` `954c7b3`, running as `adfca2b` · updated 8 December 2026

The Workbench adds a governed question path to the Intelligence Layer: for the selected vCPPS, the existing Director picks the sources a question needs (AAS, telemetry, Descriptive AI, documents, ERP), Helpers collect evidence from them, and an answer is released only when Enforcement finds every sentence backed by cited evidence. It extends the existing ws-c Agentic modules and the existing Intelligence UI; it adds no second Director, no second login and no data store. This memo follows the outline of Kickoff p.79.

## 1. Architecture touched

```mermaid
flowchart LR
  UI["Intelligence UI<br/>Five-Source Workbench tab"] --> GW["intelligence gateway<br/>Keycloak + edge check"]
  GW -->|/intelligence/rag/workbench| B["ws-b<br/>Workbench API (Seed router)"]
  B -->|session and vCPPS membership| A["ws-a<br/>identity, context, saved run, KPIs"]
  B -->|private /internal/workbench| C["ws-c AgenticService<br/>Director, Helpers, Buckets,<br/>Booster, Enforcement, StoryGame"]
  C -->|A, T, D| A
  C -->|R| D["ws-d<br/>document search"]
  C -.->|E: off| E["ERP Source 5"]
  C --> LLM["Tiemac LLM endpoint"]
  A --> MG[("MongoDB<br/>vcpps, run outputs")]
  A --> TS[("TimescaleDB<br/>telemetry")]
  D -.->|off in production| Q[("Qdrant, embeddings,<br/>knowledge database")]
```

Solid lines run in production today. Dotted lines are built and tested but switched off: document search has no store configured in production, and ERP will not be connected (Tiemac, 4 Dec). The existing `/rag/query` and `/agentic/*` paths run as before.

### Services

| Component | What changed | State in production |
|---|---|---|
| Intelligence UI (`frontend/`) | New **Five-Source Workbench** tab built from the Seed Vue module: context header, source tiles, orchestration flow, why-these-sources, execution trace, evidence inspector, answer with citations, replay and audit, readiness, Documents panel with approve and withdraw for Tenant Admins. Overview throughput card shows unit, window, source and time, and "No data" for an empty window. | Deployed, visible to all users |
| Gateway (`intelligence/gateway`) | `/intelligence/rag/` waits up to 300 s, as `/intelligence/api/` already did | Deployed |
| ws-b (`services/ws-b-knowledge-rag`) | Mounts the Seed router at `/rag/workbench`; binds identity and vCPPS authorization to ws-a; hands plan, execute and replay to ws-c; documents register, PDF file and approval routes | Deployed |
| ws-c (`services/ws-c-agentic-orchestration`, `backend/app/rag/agentic_*`) | The existing seven modules now run the Workbench flow: Director plans A/T/D/R/E with reason codes, Helpers call each selected source adapter once, Buckets keep scoped evidence handles, Booster builds a bounded packet, Enforcement checks coverage before the answer and citations after it, StoryGame composes the grounded answer | Deployed |
| ws-a (`backend/`) | Saved-run context route; dashboard read with `evidenceOnly=true` (no compute, no writes); telemetry evidence for the exact saved window; throughput KPI from TimescaleDB machine counters, with MongoDB `vcpps_states` as fallback; model files loaded from a configured folder; `release_version` in health; document approval written to the platform as the signed-in user | Deployed |
| ws-d (`services/ws-d-knowledge-rag`) | Search scoped to tenant, vCPPS, active and approved documents; cards; documents register; approval mirror; Qdrant repository | Deployed in `mock` mode: document search returns 503 |
| Seed library (`services/five-source-workbench`) | The Seed, used end to end: context spine, source registry and policy, five adapters, evidence envelope, trace, replay, regression harness | Installed in ws-b and ws-c |
| ERP Source 5 adapter | Contract 1.1 client, policy discovery, evidence blocks, audit and usage callbacks with retries, governance check for ERP-origin documents | Deployed, disabled |
| Ingestion (`services/rag-ingest`, `embeddings`, `rag-ocr`) | OpenDataLoader parsing, heading-based chunks, `BAAI/bge-small-en-v1.5` embeddings, Qdrant index, approval mirror from the platform, optional OCR | Not started by the root compose |
| CI (`.gitlab-ci.yml`) | Test stage with five jobs before the deploy jobs | Active on every push |

### APIs and UI routes

- **Public, through the gateway** (`/intelligence/rag/...` and `/intelligence/api/rag/...` both reach ws-b): `GET workbench/status`, `GET workbench/sources/health`, `POST workbench/query/plan`, `POST workbench/query/execute`, `GET workbench/evidence/{correlation_id}` (replay), `POST workbench/sources/{source}/test`, `GET workbench/admin/policy` (refused until an admin authorizer is bound), `GET documents`, `GET documents/{id}/file`, `POST documents/{id}/ai-approval`.
- **Private, not routed by the gateway:** ws-c `/internal/workbench/*` (plan, execute, evidence) and ws-a `/internal/workbench/runs/{run_id}/context` and `/internal/workbench/documents/ai-approval`. They require the verified session or trusted hop identity.
- **Additive changes to existing routes:** ws-a `/api/dashboard?evidenceOnly=true`; `release_version` field in `/intelligence/health`.
- **UI:** the Five-Source Workbench tab in `/intelligence/`, between Plant Hierarchy and GenAI Assistant; no new route tree, login or tenant store.

### Data, collections and external sources

- **Read:** MongoDB `vcpps` documents and `vcpps_states`; saved run outputs (`run_dashboard_outputs`, `run_pipeline_layers`, `grasp_rl_artifacts`); TimescaleDB telemetry and machine counters; the vcpps-api document listing (when document search is on).
- **Written:** no plant, PLC or ERP business data. Two writes exist, both governed: a Tenant Admin's AI approval of a document, written to the platform's own record through vcpps-api as that user; and ERP audit and usage callbacks (ERP is off).
- **New stores:** none in production. Workbench replay and evidence handles stay in service memory for 24 hours. For document search, a separate knowledge database outside `vcpps`, Qdrant and the embeddings service are proposed and inactive (`scripts/track1-review/compose.proposed.yml`, `bootstrap-knowledge.js`).
- **External:** Tiemac's LLM endpoint (32,768-token context, 4,096-token reply); vcpps-api; ERP Source 5 (not connected).

## 2. Changed files

418 files changed against `main` `390f545` (44,750 lines added, 484 removed).

| Area | Files | Content |
|---|---|---|
| `services/five-source-workbench` | 150 | Seed library with its own tests, fixtures and docs |
| `services/rag-ingest`, `embeddings`, `rag-ocr` | 66 | Document ingestion pipeline |
| `frontend` | 63 | Workbench tab, components, tests |
| `scripts/` | 54 | Checks run by CI (regression, isolation, source failures, matrix) and review notes in `scripts/track1-review/` |
| `backend` | 45 | ws-a and ws-c code: saved-run evidence, throughput, grounded answers, tests |
| `services/ws-b-…`, `ws-c-…`, `ws-d-…` | 33 | Workbench routes, routing to ws-c, document search and documents API |
| Platform files | 7 | `.gitlab-ci.yml`, gateway template, `.gitignore`, two `.gitattributes`, `intelligence/docker-compose.rag-local.yml` (local only), `docu/baseline-audit.md` |

Not changed: the root `docker-compose.yml`, `overrides/`, the deploy job scripts and `vcpps-api`. The per-file inventory with hashes is [`scripts/track1-review/source-manifest.json`](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/954c7b34ad44692dcfd3665b9a3f43d5d2608da7/scripts/track1-review/source-manifest.json).

## 3. Why the changes were safe

1. **Extended, not replaced.** The Workbench runs through the existing ws-c AgenticService, as Tiemac directed on 31 Oct and 3 Nov. There is no second Director and no shortcut answer path. The recorded responses of `/rag/query` and `/agentic/*` are unchanged (12 of 12 golden responses identical).
2. **Mounted into the existing app.** The tab reuses the Intelligence UI's router, session and selected-vCPPS state. The tenant comes from the session; there is no tenant selector, second login or token store.
3. **Read-only evidence plane.** Source bindings reject PUT, PATCH and DELETE. The Workbench has no capability to write a PLC value, change equipment, change an ERP order or execute a recommendation.
4. **Access checks always on.** Every Workbench call resolves the user's session with ws-a and checks membership of the selected vCPPS; the browser's actor value is ignored. Another tenant's vCPPS, or another tenant's replay record, returns 403.
5. **Fail closed.** A required source that is unavailable, blocked, stale or empty creates a visible gap, and the answer is withheld with the reason and without a model call. With documents off, a document question is withheld; it is not answered from the other sources.
6. **No new storage, no deployment change.** The services are rebuilt from the same root compose by the same deploy jobs.
7. **Deploy gated by tests.** On `main`, the deploy jobs start only after the test stage (about 11 minutes): a failure of the backend, matrix, frontend or secret-scan job blocks the deploy; the dependency scan reports without blocking.
8. **No secrets in our code.** The application code reads the LLM token from the environment; static source headers that look like credentials are rejected; the secret scan of application code reports no findings. The root compose, which this merge did not change, still passes the LLM token to ws-a and ws-c as a literal (since April 2026); see [Known limitations](KNOWN_LIMITATIONS.md).
9. **One platform file with runtime effect**, the gateway timeout, tested both ways: without it nginx returned 504 after 60 s; with it the answer arrived after 75 s.

## 4. Assumptions

- Users reach the Intelligence UI through the Keycloak gateway, and ws-a is the authority for identity, tenant and vCPPS membership.
- Telemetry and Descriptive AI evidence come from the user's saved Guided Workflow run (vCPPS, models, time window); the Workbench never starts a computation.
- The LLM endpoint keeps a 32,768-token context and a 4,096-token reply; evidence and answer budgets are set to fit.
- A platform document becomes usable by the AI only after a Tenant Admin approves it in the platform (Tiemac, 16 Nov); an ERP-origin document only while the ERP's governance allows it.
- Keeping replay in memory is acceptable until Tiemac approves a store for it.

## 5. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Document search is off in production | 88 of the 100 questions on your list need documents or ERP and are withheld; users may read the tab as broken. The Documents tile shows READY because the ws-d health probe passes. | Each refusal names the missing source. Enable document search (see [Known limitations](KNOWN_LIMITATIONS.md)). |
| Replay and ERP audit status are in memory | Lost on a service restart; a replay ID older than the restart returns 404 | Approve a store; the Mongo store is implemented (`TAAIB_WORKBENCH_AUDIT_STORE=mongo`) |
| No validated Descriptive AI model files | Anomaly and maintenance scores show "unavailable"; the forecast shows "Runtime-trained baseline (unvalidated)" | Labels never show a made-up score; train and mount validated files |
| Squash merge | `georgia-tech/production` history is not an ancestor of `main`; merging that branch again would re-apply old commits | Start future work from `main` |
| LLM latency | A Workbench answer can take 20 to 90 s | Gateway waits 300 s, ws-b 240 s for ws-c, ws-c 120 s for the LLM (`LLM_TIMEOUT_SECONDS` in the root compose); after an LLM timeout the user gets the cited evidence, labelled, instead of a composed answer |
| Credential literals in existing platform compose files | Pre-existing, outside Track 1; the extended secret scan reports them | Platform owner to move them to secret variables and rotate |

## 6. Deployment and rollback

**Deployed** by pipeline 3162924324 on 7 Dec 2026: `intelligence` (gateway and UI), `ws-a`, `ws-a-run-compute-worker`, `ws-b`, `ws-c` and `ws-d-rag` rebuilt and recreated from the root compose; all healthy. As on every `main` deploy, the job also rebuilt the other web-server images and recreated the platform `server` container, whose code this merge did not change.

**Redeployed** by pipeline 3168468934 on 8 Dec 2026 as `main` `adfca2b`, after Tiemac's MR !73 (release label at deploy, backup-host script) and MR !74 (the gateway resolves ws-a, ws-b and ws-c at request time, is restarted after each deploy and must answer health and readiness, or the deploy fails). Neither changes Workbench code; tests gave the same results.

**Production settings agreed with Marek on 7 Dec:** the Five-Source Workbench tab is visible to all users from day one; the optional ws-b startup switches (`TAAIB_WORKBENCH_ENVIRONMENT=production` and the three `REQUIRE`/`VERIFY` switches) stay unset; the access checks are on regardless; the review notes in `scripts/track1-review/` stay in `main`.

**Release label.** Since MR !73 the deploy job sets `TAAIB_RELEASE_VERSION` on ws-a, its compute worker, ws-b and ws-c to `track1-<UTC commit date>-<short commit>` (now `track1-2026.12.08-adfca2be`), unless the server `.env` pins a value; `/intelligence/health` reports it. The Workbench status keeps its own label, `TAAIB_WORKBENCH_RELEASE_VERSION` on ws-b (default `seed-v1.0.0`).

**Turning on document search** follows the [deployment and rollback checklist](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/954c7b34ad44692dcfd3665b9a3f43d5d2608da7/scripts/track1-review/dep01-deployment-and-rollback-checklist.md) and [OPERATIONS.md](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/954c7b34ad44692dcfd3665b9a3f43d5d2608da7/services/five-source-workbench/docs/OPERATIONS.md): approve the knowledge database and containers; add Qdrant and embeddings to the root compose on the internal network only; set the document API settings on the ingest job; ingest approved manuals; then set `RAG_REPOSITORY=qdrant` on ws-d.

**Rollback**, in two levels; neither deletes data:

1. **Switch features off** (minutes, no rebuild): `RAG_REPOSITORY=mock` on ws-d and `TAAIB_ERP_ENABLED=false` on ws-b and ws-c, then `docker compose up -d ws-d-rag ws-b ws-c`. This is the current production state.
2. **Remove the release:** `git revert -m 1 954c7b3` on `main` and push; the pipeline redeploys the previous code. On `adfca2b` the revert applies without conflicts and keeps MR !73 and !74 (tested 8 Dec). Check `/intelligence/health` and the existing Intelligence screens afterwards.

## 7. Acceptance evidence and limitations

The evidence for each acceptance criterion is in [ACCEPTANCE_EVIDENCE.md](ACCEPTANCE_EVIDENCE.md); open items, next steps and the decision register are in [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).
