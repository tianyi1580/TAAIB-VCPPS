# Baseline map: draft to confirm with Marek

Team 6347, draft of 31 October 2026, from the code and deployment configuration on `georgia-tech/production` `647b213`.

Everything marked **Config** comes from the repository and has not been checked on the running stack. The **Confirmed** column is filled in from Marek's written reply. Secret values and server addresses stay out of this file.

## 1. Services

Host is the server role of the CI job that deploys the service from `main`.

| Service | Host (CI job) | Entry point | Environment set in root compose | Confirmed |
|---|---|---|---|---|
| Gateway + Vue UI | WebServer (`deploy-webserver`) | `intelligence/gateway` | Subscription check URL | |
| ws-a | WebServer | `backend/app/main.py`, port 8000 | vcpps-api, TimescaleDB, InfluxDB, MongoDB, BaSyx, LLM | |
| ws-a compute worker | WebServer | `backend/` | As ws-a, without LLM | |
| ws-b | WebServer | `services/ws-b-knowledge-rag/app.py`, port 8001 | Only `WS_D_BASE_URL` | |
| ws-c | WebServer | `services/ws-c-agentic-orchestration/app.py`, port 8002 | LLM only | |
| ws-d | WebServer | `services/ws-d-knowledge-rag/app.py`, port 9000 | **None**, so the mock repository | |
| LLM API | Application (`deploy-application`) | `spark-api` | | |
| Model | Database (`deploy-database`) | `mistral` | | |
| MongoDB, TimescaleDB, InfluxDB | Database | | | |
| vcpps-api, BaSyx | WebServer | | | |
| Qdrant | **Not in root compose** | Local compose only | | |
| Embeddings | **Not in root compose** | `services/embeddings`, local compose only | | |
| rag-ingest | **Not in root compose** | `services/rag-ingest`, local compose only | | |

To confirm: does the running stack match this, and is anything running that is not in the repository?

## 2. Seed ports

Authority and retained behaviour are from Tiemac's clarification of 31 October. "Today" is from the code; `AgenticService` was also run locally with the network blocked.

| Seed port | Existing authority | Retained behaviour | On ws-c today | Binding needs | Confirmed |
|---|---|---|---|---|---|
| DirectorPort | Director | Source selection, rationale, governance | `AgenticDirector` is created, not called. Evidence plan is a fixed dictionary | Add the A/T/D/R/E plan and reason codes | |
| BucketsPort | Buckets | Evidence handles, card IDs, session state | `InMemoryBucketStore`, called; keyed by job ID; four evidence kinds | Correlation ID; document and ERP evidence | |
| BoosterPort | Booster | Bounded, permitted evidence-to-prompt packet | `PromptPackageBuilder`, called; no document or ERP input | Document and ERP input | |
| EnforcementPort | Enforcement | Semantic and industrial-safety gating | `validate_output`, called after the output; no citation check | Pre-answer use; citation check; gaps returned | |
| AnswerComposerPort | StoryGame / answer path | Grounded response with citations and gaps | `AgenticStoryGame` is created, not called; answer from `_call_llm`; no citations | Answer entry point with citations; clarification | |
| Helpers, Helpers_Utils | Helpers, Helpers_Utils | Scoped source calls and normalisation | Created, not called; evidence comes in the request body | Decide how the Seed adapters relate to them | |

Wrapper boundary, proposed: additive internal routes on ws-c, on a prefix the gateway does not forward, sharing the one `AgenticService`. `/agentic/*` does not change.

ws-d serves R retrieval (`/rag/search`, `/rag/cards`). Its own seven modules stay behind the legacy `/rag/query`.

## 3. Sources

| Source | Seed adapter binding | Reads from | Status | Confirmed |
|---|---|---|---|---|
| A | ws-a `/api/vcpps-context`, `/api/plant-hierarchy/v2` | MongoDB `vcpps` | Bound on the branch | |
| T | Candidates: ws-a `/api/telemetry-window`, `/api/telemetry-signal-stats` | TimescaleDB, per-tenant `sensor_telemetry` | Not bound | |
| D | Candidates: ws-a `/api/dashboard`, `/api/run-pipeline?runId=` | MongoDB `run_dashboard_outputs`, `run_pipeline_layers`, by `run_id` | Not bound; source of persisted GRASP/RL artifacts unconfirmed | |
| R | ws-d `/rag/search`, `/rag/cards` | Knowledge cards and index, below | Bound on the branch; mock by default | |
| E | ERP Source-5 RAG API, contract 1.1 | ERP platform | Not bound; needs the X-API-Key | |

## 4. Data stores (Tiemac's table, pre-filled)

| Component | Design settled | Found in the code | To inspect | Evidence to return | Confirmed |
|---|---|---|---|---|---|
| Documents | MongoDB knowledge-card system of record | Code defaults: database `plant_knowledge`, collections `rag_documents`, `knowledge_cards`. No environment sets them in root compose | Mongo server, logical database, existing card schema and collections | Verified data-store map | |
| Embeddings | Local text-to-vector service | `services/embeddings`, `BAAI/bge-small-en-v1.5`, 384 dimensions; local compose only | Running container and endpoint, model and dimension | Live service binding | |
| Qdrant | Index only, with card ID and scope | Collection `rag_chunks__bge_small_en_v1_5__384`; filters `tenant_id`, `vcpps_id`, `doc_id`, `approval_status`, `active`; local compose only | Service, collection, filters, persistent volume | Validated query → card fetch | |
| Replay | Buckets, trace, correlation ID | `BucketStore` has only an in-memory implementation. The Seed audit store is in memory by default; optional Mongo collection `agentic_evidence_replay`, database unset | Current audit store, indexes, retention (we propose 90 days), approved scope | Replay schema and working trace | |

New databases or containers: list each one here as a documented gap for Tiemac's review once the inspection is done.
