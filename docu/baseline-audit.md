# Intelligence and workbench baseline audit

## Evidence boundary

Source baseline: `georgia-tech/production` (`390cc2f`) merged with `main` (`ec61390`), plus reconciled Sprint 3 orchestration, `DG-03` model-loader, and `DEP-01` release/rollback updates (not yet merged into `main`). Deployed topology is documented from the November 3 Tiemac/Marek confirmations for `main`. Source availability, local tests, and deployed acceptance remain separate claims.

## Services and orchestration authority

| Service | Entrypoint / port | Role |
|---|---|---|
| Gateway + Vue SPA | `intelligence/gateway`, `frontend/src/App.vue` | Authenticated ingress; single-page view switcher (`App.vue`, no `vue-router`), API clients in `frontend/src/api/dashboard.ts` and `frontend/src/composables/useGenAi.ts` |
| ws-a | `backend/app/main.py`, `8000` | Host identity/session (`/api/session`), Guided Workflow runs, plant hierarchy (`/api/plant-hierarchy/v2`), saved telemetry (`/api/telemetry-evidence`), and persisted analytics (`/api/dashboard`, `/api/run-pipeline`) |
| ws-a compute worker | `backend/` worker process | Background Spark/Timescale compute and model scoring (`run_compute.py`); same data-store bindings as `ws-a` without LLM |
| ws-b | `services/ws-b-knowledge-rag/app.py`, `8001` | Public RAG boundary (`/rag/query`, `/rag/status`, `/rag/session-summary`) and Seed Workbench mount (`/rag/workbench/*`, `/rag/documents*`) |
| ws-c | `services/ws-c-agentic-orchestration/app.py`, `8002` | Singleton `AgenticService`: public GenAI Assistant routes (`/agentic/explain`, `/agentic/recommend`, `/agentic/draft-logic`) and authoritative Workbench seven-module path (`/internal/workbench/*`) |
| ws-d | `services/ws-d-knowledge-rag/app.py`, `9000` | Document retrieval (`/rag/search`, `/rag/cards`, private document register/file routes) plus legacy `/rag/retrieve` and `/rag/plan` (`ws-d` has no `/rag/query` route of its own; `/rag/query` lives on `ws-b`) |
| embeddings (planned) | `services/embeddings/app.py`, `8080` | Internal CPU embedding/tokenization (`BAAI/bge-small-en-v1.5`, 384-d, `/embed`, `/tokenize`, `/health`); local compose only until `Q-16` |

- **GenAI Assistant vs. legacy RAG path:** The GenAI Assistant (`frontend/src/composables/useGenAi.ts`) calls `ws-c` `/agentic/explain|recommend|draft-logic` directly and does **not** call `/rag/query`.
- **Two separate seven-module implementations (never merged):**
  - `ws-c` (`backend/app/rag/agentic_*.py`): `AgenticDirector` (`plan_sources`), `InMemoryBucketStore`/`BucketStore` (`retain_workbench`), `PromptPackageBuilder` (`build_workbench_packet`), `HelpersRegistry` (`retrieve_workbench`, `workbench_health`), `AgenticHelpersUtils`, `AgenticEnforcement` (`evaluate_workbench`, `validate_citations`, `validate_workbench_answer`), and `AgenticStoryGame` (`compose_grounded_answer`). Historically only `Buckets`, `Booster`, and `Enforcement` were called by legacy `/agentic/*`; the Workbench now binds all seven additively on `ws-c` without altering legacy `/agentic/*` contracts.
  - `ws-d` (`services/ws-d-knowledge-rag/`): `Director` (`plan_sources`), `Buckets`, `Booster` (`package_evidence`), `Helpers`, `HelpersUtils`, `Enforcement` (`block_output`), and `StoryGame`, retained solely behind legacy `ws-b /rag/query -> ws-d /rag/retrieve`.
- **Private Workbench hop:** `ws-b` delegates `/query/plan`, `/query/execute`, and `/evidence/{correlation_id}` over private HTTP to `ws-c` `/internal/workbench/*` via `ExistingAgenticExecution`. Private routes require verified session / trusted hop identity headers and are never exposed by the public gateway.

## Persistence and deployment status

No `qdrant`, `embeddings`, `rag-ingest`, or live knowledge-card store runs on `main` per the November 3 confirmation; `ws-d` defaults to `RAG_REPOSITORY=mock` and `ws-c` Bucket/replay state is in memory (24 h TTL).

Team proposal (`Q-16`, `scripts/track1-review/bootstrap-knowledge.js` & `compose.proposed.yml`, inactive until client review):
- **MongoDB:** Database VM `mongo`, logical database `plant_knowledge` strictly outside `vcpps` (`vcpps` writes rejected in code). Collections: `rag_documents`, `knowledge_cards`, `rag_ingest_jobs`, `agentic_evidence_replay`, and `agentic_buckets` (BSON `created_at` preserved; 90-day TTL and read cutoff).
- **Qdrant & embeddings:** Internal-only containers (`rag_chunks__bge_small_en_v1_5__384`, cosine, 384-d; mandatory `tenant_id`, `vcpps_id`, `approval_status`, `active` filters + MongoDB re-check), persistent Qdrant volume, zero published host ports. `rag-ingest` runs only as an explicit CLI job.

## Source interfaces, document governance and Vue context

- **A (AAS):** Bound to `ws-a` `/api/vcpps-context` and `/api/plant-hierarchy/v2` with friendly `"Name (ID)"` machine/sensor/actuator labels from `bp/catalog` and `ambp/catalog` (`U-04`). Reads via `ws-a`, not direct BaSyx (`Q-17`).
- **T (Telemetry):** Bound via `WsATelemetryAdapter` to `ws-a` `POST /api/telemetry-evidence` (`T-01`, hardened in `0136a73`). Reads the exact authorized Step 7 saved window from TimescaleDB `sensor_telemetry` in a read-only transaction, rejecting malformed aggregates, duplicate series, and stale windows before LLM generation.
- **D (Descriptive AI + GRASP+RL):** Bound via `SavedRunDescriptiveAdapter` (`D-01`) to `ws-a` `/internal/workbench/runs/{run_id}/context`, `/api/dashboard?runId=...&evidenceOnly=true`, and `/api/run-pipeline?runId=...`. Enforces `MIG-15`/`MIG-16` empty/sparse/scope/staleness guards (`DG-01`/`DG-02`), stamps honest provenance (`validated_model_artifact`, `synthetic_demo_baseline`, `runtime_trained_baseline`, `rule_based_heuristic`, `unavailable`), and supports `TAAIB_MODELS_LIVE_DIR` offline `.pkl` bundles (`DG-03`, live `/app/models/live/` host check pending `Q-18`).
- **R (RAG Documents):** Bound to `ws-d` `/rag/search`, `/rag/cards`, and `/rag/documents*` (`DOC-03`, `U-02`). Legacy `POST /rag/query` on `ws-b` now enforces live host-context authorization (`plantId -> vcpps_id` shim) with zero fabricated evidence on failure (`L-01`, `56fda20`/`b28203f`). Per Tiemac's November 16 `Q-03` confirmation and platform approval API (`bcdbbe3`, `def8f6a`, `91a4ef6`, plus `?strict=true` listing `ec61390`), a **Tenant Admin** approves AAS documents in the platform and ERP `knowledge-governance` governs ERP documents; our registry mirrors approval metadata (`source_system`, `approved_by`, `approved_by_role`, `approval_source`) and removes withdrawn documents from search. Optional local OCR (`services/rag-ocr`, `55810a7`) is off by default (`INGEST_OCR_URL`).
- **E (ERP Source-5):** Code bound via `ErpSource5Adapter` (`23bc095`, contract 1.1 / ERP 8.5.2: server-side `deployment_code` and key, `/handshake`, `/modules`, `/resources`, effective-policy checks, `POST /context`, and `POST /rag-audit` + `/usage` callbacks verified before answer release). Disabled by default (`TAAIB_ERP_ENABLED=false`) pending Tiemac's `Q-07` runtime key.
- **Vue context spine:** `frontend/src/App.vue` owns verified `/api/session` tenant identity and Guided Workflow Steps 1-7 state; `hostContext.ts` passes read-only `tenant_id`, `vcpps_id`, `run_id`, and `time_window` into the Workbench (`U-01b`).

## CI, security and license review

- **CI state (`W-03`):** `.gitlab-ci.yml` parses cleanly since November 8 (`f152294`) and passes all test stage jobs on GitLab instance runners since November 11 (`c82bd9e`, `9ebb3f2`, `db8d9df`), covering `backend`, `ws-b`, `ws-d`, `rag-ingest`, `embeddings`, Seed matrix/failure suites, `W-05` goldens (`12/12`), 100-row `ws-c` Director matrix, `DG-03` `MIG-15/16` contracts, five-source HTTP E2E, `QA-1` scoped evidence isolation (`8aa0e6a`), `QA-2` source-failure verification (`5e6b709`), demo rehearsal, frontend tests/build, `pip-audit` across all 7 service requirement files, and `npm audit --omit=dev`. Deploy jobs run only on `main` (skipping scheduled `SYNC_MAIN_TO_INTEGRATION` pipelines).
- **Security & startup switches (`C-01`, `L-01`, `DEP-01`):** `WsASecurity` (`bind_ws_a_security`) enforces live session and exact-ID vCPPS membership on `ws-b` (both Workbench and legacy `/rag/query` via `L-01`) and `ws-c`; unbound `HostContextAuthorizer` and `identity.py` fallbacks were removed. `TAAIB_WORKBENCH_ENVIRONMENT=production` fails closed at startup unless `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY`, `TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER`, and `TAAIB_WORKBENCH_VERIFY_TLS` are all `true`. Both source HTTP and LLM HTTP enforce TLS verification, and upstream proxy failure strings (`LLMProxyError`, `1c6e199`) trigger extractive fallback instead of false answers.
- **Secret & dependency findings:** Application code (`448` files) passes `scripts/security_scan.py` with `0` findings. After merging `main` (`31b861b`, `72aff16`), Mongo admin credentials in `deploy-database` and Node-RED flow secrets moved to host env variables, reducing inherited compose credential literals in `docker-compose.yml` / `overrides/` from `52` to `39` (tracked in `scripts/track1-review/release-blockers.md`).
- **License inventory (`W-01`):** `scripts/track1-review/license-inventory.csv` resolves `49/49` declared Python, npm, and embedding-model components with `0` `UNKNOWN` entries (`test_license_inventory.py`), and `services/ws-d-knowledge-rag` passes `pip-audit` with `0` vulnerabilities.
