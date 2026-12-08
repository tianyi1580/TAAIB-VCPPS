# Baseline map: confirmed with Tiemac

Team 6347. Drafted 31 October 2026 from the code and deployment configuration on `georgia-tech/production` `647b213`; **Confirmed** column filled in on 3 November from Tiemac's written replies on Teams and Marek's two files (`Client Files/DEPLOYED_HOST_TOPOLOGY.md`, `Client Files/BASELINE_MAP_FEEDBACK.md`), which were checked against the CI deploy lists on `main` and `docker ps` on the three hosts.

The matching diagram is [diagram/TAAIB_Intelligence_Data_Flow_2026-11-08.drawio](diagram/TAAIB_Intelligence_Data_Flow_2026-11-08.drawio). Secret values and server addresses stay out of this file. Topology is confirmed for `main`; routes on our branches are not deployed until they are merged.

## 1. Services

Host is the server role of the CI job that deploys the service from `main`.

| Service | Host (CI job) | Entry point | Environment set in root compose | Confirmed |
|---|---|---|---|---|
| Gateway + Vue UI | WebServer (`deploy-webserver`) | `intelligence/gateway` | Subscription check URL | Yes, container `intelligence` |
| ws-a | WebServer | `backend/app/main.py`, port 8000 | vcpps-api, TimescaleDB, InfluxDB, MongoDB, BaSyx, LLM | Yes |
| ws-a compute worker | WebServer | `backend/` | As ws-a, without LLM | Yes |
| ws-b | WebServer | `services/ws-b-knowledge-rag/app.py`, port 8001 | Only `WS_D_BASE_URL` | Yes, public `/rag` boundary, calls ws-d |
| ws-c | WebServer | `services/ws-c-agentic-orchestration/app.py`, port 8002 | LLM only | Yes, public `/agentic/*` |
| ws-d | WebServer | `services/ws-d-knowledge-rag/app.py`, port 9000 | **None**, so the mock repository | Yes, compose service `ws-d-rag`; Docker network only; Mongo path still mock |
| LLM API | Application (`deploy-application`) | `spark-api` | | Yes, API wrapper only |
| Model | Database (`deploy-database`) | `mistral` | | Yes, live container `ministral-chat` (image `ministral-engine`) |
| MongoDB, TimescaleDB, InfluxDB | Database | | | Yes. A second `mongo` container also runs on WebServer; the Database VM `mongo` is the authority for plant data |
| vcpps-api, BaSyx | WebServer | | | Yes (`aas-env`, `aas-registry`, `sm-registry`, `aas-ui`) |
| Qdrant | **Not in root compose** | Local compose only | | Yes, **not running** |
| Embeddings | **Not in root compose** | `services/embeddings`, local compose only | | Yes, **not running** |
| rag-ingest | **Not in root compose** | `services/rag-ingest`, local compose only | | Yes, **not running**; no dedicated knowledge-card service either |

Nothing runs that is not in the repository. Live names that differ from the compose service: `mistral` → `ministral-chat`, `oauth2-nodered` → `oauth2-proxy-new`, `aas-web-ui` → `aas-ui`.

## 2. Seed ports

Authority and retained behaviour are from Tiemac's clarification of 31 October. "Today" is from the code; `AgenticService` was also run locally with the network blocked. **3 November:** Tiemac confirmed that ws-c `AgenticService` is the seven-module path, and that we may extend these modules on ws-c, without creating new ones and without changing `/agentic/*` behaviour.

| Seed port | Existing authority | Retained behaviour | On ws-c today | Binding needs | Confirmed |
|---|---|---|---|---|---|
| DirectorPort | Director | Source selection, rationale, governance | `AgenticDirector` is created, not called. Evidence plan is a fixed dictionary | Add the A/T/D/R/E plan and reason codes | Today: yes. Extend: approved |
| BucketsPort | Buckets | Evidence handles, card IDs, session state | `InMemoryBucketStore`, called; keyed by job ID; four evidence kinds | Correlation ID; document and ERP evidence | Today: yes, in memory. Extend: approved |
| BoosterPort | Booster | Bounded, permitted evidence-to-prompt packet | `PromptPackageBuilder`, called; no document or ERP input | Document and ERP input | Today: yes. Extend: approved |
| EnforcementPort | Enforcement | Semantic and industrial-safety gating | `validate_output`, called after the output; no citation check | Pre-answer use; citation check; gaps returned | Today: yes. Extend: approved |
| AnswerComposerPort | StoryGame / answer path | Grounded response with citations and gaps | `AgenticStoryGame` is created, not called; answer from `_call_llm`; no citations | Answer entry point with citations; clarification | Today: yes. Extend: approved |
| Helpers, Helpers_Utils | Helpers, Helpers_Utils | Scoped source calls and normalisation | Created, not called; evidence comes in the request body | Decide how the Seed adapters relate to them | Today: yes. Wiring is our call |

Wrapper boundary: **approved 3 November.** ws-b may call ws-c through new internal routes that the gateway does not expose, on the internal Docker network as ws-b already calls ws-d, sharing the one `AgenticService`, provided nothing regresses upstream or downstream. `/agentic/*` does not change.

ws-d serves R retrieval (`/rag/search`, `/rag/cards`). Its own seven-module stack stays behind the legacy `/rag/query`; Tiemac asks us not to merge the two designs.

## 3. Sources

Not covered by the 3 November replies. A reads through ws-a only: `describe_context` returns the vCPPS name, status and SKUs from the vCPPS document, and `resolve_asset` returns process areas and machines derived from telemetry identifiers. Neither reads BaSyx; whether A should is asked as Q-17.

| Source | Seed adapter binding | Reads from | Status | Confirmed |
|---|---|---|---|---|
| A | ws-a `/api/vcpps-context`, `/api/plant-hierarchy/v2` | MongoDB `vcpps` | Bound on the branch | |
| T | Candidates: ws-a `/api/telemetry-window`, `/api/telemetry-signal-stats` | TimescaleDB, per-tenant `sensor_telemetry` | Not bound | |
| D | Candidates: ws-a `/api/dashboard`, `/api/run-pipeline?runId=` | MongoDB `run_dashboard_outputs`, `run_pipeline_layers`, by `run_id` | Not bound; source of persisted GRASP/RL artifacts unconfirmed | |
| R | ws-d `/rag/search`, `/rag/cards` | Knowledge cards and index, below | Bound on the branch; mock by default | Mock confirmed |
| E | ERP Source-5 RAG API, contract 1.1 | ERP platform | Not bound; needs the X-API-Key | |

### Machine names (Marek, Teams, 9 November)

At the meeting Michael saw a machine shown as "M1" on the Intelligence screen, without its name. Marek: the friendly name is already available from vcpps-api, and the screen should show it next to the ID.

| vcpps-api route | Returns |
|---|---|
| `GET /vcpps/{vcppsId}/bp/catalog`, `GET /vcpps/{vcppsId}/ambp/catalog` | `id` (e.g. `P1M1`) and `name` (e.g. "Rotary Rinser") for every machine, sensor and actuator |
| `GET /vcpps/{vcppsId}/plc-rules/catalog` | The machine `name` |
| `GET /vcpps/{vcppsId}/bp`, `GET /vcpps/{vcppsId}/ambp` | Profiles keyed by machine `id` only; no name |

Marek's ask: where a screen uses `/bp` or `/ambp`, look the name up by `id` in the matching catalog and show it next to the ID.

In the code on `georgia-tech/production` at `bb87430`, before the fix:

- ws-a already proxies all five routes (`/api/vcpps/{vcppsId}/bp/catalog`, `/ambp/catalog`, `/plc-rules/catalog`, `/bp`, `/ambp`), and `frontend/src/api/dashboard.ts` has the fetch functions. No component calls the catalog functions.
- The telemetry-based plant hierarchy (`/api/plant-hierarchy/v2`, also what A's `resolve_asset` returns) labels a machine with the telemetry `machineName` when the rows carry one, and otherwise with the raw telemetry machine ID. This is the likely source of "M1"; which screen Michael saw is still to confirm.

Fix: task U-04 in the delivery plan, on `georgia-tech/production` since 11 November (`aa671a7`). Machines are labelled "Name (ID)" from the catalogs in the plant hierarchy, the saved telemetry evidence and the Workbench telemetry source; the ID alone is shown where the catalog has no name. Not yet checked on the running screen.

## 4. Data stores (Tiemac's table)

| Component | Design settled | Found in the code | Confirmed on 3 Nov | Our decision to record |
|---|---|---|---|---|
| Documents | MongoDB knowledge-card system of record | Code defaults: database `plant_knowledge`, collections `rag_documents`, `knowledge_cards`. No environment sets them in root compose | No live card store; ws-d Mongo path is mock. One Mongo server for plant data, on the Database VM | Logical database and collections on the Database VM `mongo`, **outside `vcpps`**; tell Tiemac before binding |
| Embeddings | Local text-to-vector service | `services/embeddings`, `BAAI/bge-small-en-v1.5`, 384 dimensions; local compose only | Not running | Documented gap: new internal container |
| Qdrant | Index only, with card ID and scope | Collection `rag_chunks__bge_small_en_v1_5__384`; filters `tenant_id`, `vcpps_id`, `doc_id`, `approval_status`, `active`; local compose only | Not running | Documented gap: new internal container with a persistent volume |
| Replay | Buckets, trace, correlation ID | `BucketStore` has only an in-memory implementation. The Seed audit store is in memory by default; optional Mongo collection `agentic_evidence_replay`, database unset | In memory; no retention defined | Collection in the same logical database; retention ours to choose (we propose 90 days) |

## 5. Documented gaps for Tiemac's review

Tiemac leaves the Seed database, collections and retention to us, and asks us to document the choice so hosts do not collide. New containers still need a documented gap and review (31 October). To send with the review package:

1. **Qdrant**, internal network only, persistent volume, no published port.
2. **Embeddings** (`BAAI/bge-small-en-v1.5`, 384 dimensions), internal network only.
3. **rag-ingest**, run as a job, not a long-running public service.
4. **Logical database** on the Database VM `mongo`, separate from `vcpps`, for knowledge cards, documents and replay records; name, collections, indexes and a 90-day TTL on replay, to agree within the team and report back.
