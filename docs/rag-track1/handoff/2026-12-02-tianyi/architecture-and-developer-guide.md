# Architecture Crosswalk & Developer Continuity Guide (Handoff §3.1 #2 & #14)

**Owner:** Tianyi Ma (Team DCC-6347)  
**Scope:** Guided Workflow Steps 1–7 -> Five-Source Workbench map, Seven-Module & Seed-Port execution crosswalk, service environment reference, and zero-rediscovery developer runbook.

---

## 1. Guided Workflow Steps 1–7 to Five-Source Workbench Crosswalk (Handoff §3.1 #2)

The Workbench introduces **zero tenant, site, or plant inputs**. Every query inherits verified platform identity and Guided Workflow scope read-only (`frontend/src/App.vue` -> `frontend/src/modules/five-source-workbench/integration/hostContext.ts` -> `ContextSpine`):

| Origin / Step | UI / Host State Owner | Propagated `ContextSpine` / Run Field | Consuming Workbench Source(s) & Enforcement Rule |
| --- | --- | --- | --- |
| **Platform OIDC Session** | `GET /intelligence/api/session` (`backend/app/session_proxy.py`, `WsASecurity`) | `tenant_id` (canonical `SubscriptionTenant`), verified `user_id` & platform `role` | **All sources (`A, T, D, R, E`)** + replay (`/evidence/{correlation_id}`); browser `actor`/`roles` claims are stripped at `ws-b` ingress |
| **Step 1 — Plant / vCPPS** | `ContextSelector.vue` + `GET /api/vcpps-list` | `vcpps_id` (exact membership verified via `WsASecurity.assert_context_access`) | **`A`** (`/api/vcpps-context`, `/api/plant-hierarchy/v2`), **`T`**, **`D`**, **`R`** (mandatory Qdrant + Mongo filter), **`E`** (`deploymentCode` lookup) |
| **Step 2 — Analytics & AI Selection** | `selected_descriptive_models`, `agentic_enabled` | Persisted on `modeling_context_sessions` (`run_id`) | **`D`** (`SavedRunDescriptiveAdapter` surfaces selected Anomaly, PdM, Forecast & GRASP outputs; unselected/missing models report explicit gaps) |
| **Step 3 — Optimization Goals** | `goals` (`anomaly_detection`, `forecasting`, `predictive_maintenance`, `sop_retrieval`, etc.) | Persisted on `run_id` | **`D`** (`run_compute._build_grasp_rl_artifacts` & `SavedRunDescriptiveAdapter`), legacy GenAI Assistant `/agentic/*` |
| **Step 4 — Process / Machine Scope** | `stream`, `process_area_ids`, `machine_ids` | Persisted on `run_id`; finer AAS module/submodule selections checked before invocation | **`T`** (`POST /api/telemetry-evidence` series scope), **`D`** & **`US3`** (`aggregate_vcpps_states_throughput` + `kpi_proxy["throughput"]`); unmapped sub-plant AAS scope fails closed with `422 WORKBENCH_SCOPE_MAPPING_UNAVAILABLE` |
| **Step 5 — Forecast Horizon** | `horizon` (`shift`, `day`, etc.) | Persisted on `run_id` | **`D`** (`live_forecast_model.score_live_forecast_frame` horizon bucket count) |
| **Step 6 — SKU Scope** | `sku_mode` (`all` / `selected` / `total`), `target_skus` | Persisted on `run_id` | **`US3` KPI & `D`** (`vcpps_sku.py` `skuProduction` scaling + `"No data"` guard when `dailyVolume=0` without machine counters) |
| **Step 7 — Time Window & Saved Run** | `time_window` (`start`, `end` ISO-8601 UTC) + `run_id` | `ContextSpine.run_id` & `ContextSpine.time_window` | **`T`** (`WsATelemetryAdapter` read-only TimescaleDB window) & **`D`** (`GET /internal/workbench/runs/{run_id}/context` + `GET /api/dashboard?runId=...&evidenceOnly=true`, zero background compute or scope mutation) |

---

## 2. Seven-Module Agentic Path & Seed Port Crosswalk (Handoff §3.1 #2)

Per Tiemac's November 3 architecture confirmation (`Q-15`), `ws-b` mounts the Seed router (`mount_workbench`) and delegates `/query/plan`, `/query/execute`, and `/evidence/{correlation_id}` over private trusted-header HTTP to the singleton **`ws-c` `AgenticService`**. `Seed`'s `WorkbenchExecutionService` loop is **never** entered in production, and legacy `ws-d` seven-module classes remain isolated behind `ws-b POST /rag/query -> ws-d /rag/retrieve`:

| Seed Port / Component (`services/five-source-workbench`) | Bound Production Class & Method | File Location | Operational Role & Fail-Closed Guarantee |
| --- | --- | --- | --- |
| **Ingress Router & Startup Gate** (`mount_workbench`) | `build_platform_workbench_services` + `assert_production_security_switches` | `services/ws-b-knowledge-rag/workbench_bindings/__init__.py` | Fails closed at startup when `TAAIB_WORKBENCH_ENVIRONMENT=production` if any `CP05 §9` switch (`REQUIRE_HOST_IDENTITY`, `REQUIRE_CONTEXT_AUTHORIZER`, `VERIFY_TLS`) is unset/false |
| **`IdentityPort` & `ContextAuthorizerPort`** | `WsASecurity` (`actor_from_headers`, `assert_context_access`) | `services/five-source-workbench/src/taaib_workbench/integration/ws_a_security.py` | Independently enforced on **both** `ws-b` and `ws-c`; rejects unauthenticated sessions (`401`) and non-member/display-name `vcpps_id`s (`403`) |
| **`QueryExecutionPort`** (`plan`, `execute`, `replay`) | `ExistingAgenticExecution` -> `ws-c` `/internal/workbench/*` (`AgenticService.plan_workbench`, `execute_workbench`, `workbench_record`) | `services/ws-b-knowledge-rag/workbench_bindings/execution.py` & `backend/app/agentic_service.py` | Forwards only allowlisted identity headers (`WS_C_QUERY_TIMEOUT_SECONDS=240`); zero fallback to Seed stubs on upstream outage (`503`) |
| **Module 1 — `Buckets` (`AuditStorePort`)** | `InMemoryBucketStore` (`create_job`, `retain_workbench`, `workbench_record`) / optional MongoDB `plant_knowledge` (`Q-16`) | `backend/app/rag/agentic_buckets.py` | Supplies `correlation_id`, retains scoped raw + permitted evidence and `ReplayRecord` (`24h` memory TTL; `WORKBENCH_MAX_ACTIVE_JOBS=1000`); re-authorizes stored tenant/vCPPS on replay |
| **Module 2 — `Director` (`DirectorPort`)** | `AgenticDirector.plan_sources` | `backend/app/rag/agentic_director.py` | Deterministic word-boundary source planner (`100/100` match on `question_matrix_v2.json`, `0` waivers) emitting per-source `selected`, `required`, and `reason_code` |
| **Module 3 — `Booster` (`BoosterPort`)** | `PromptPackageBuilder.build_workbench_packet` + `AgenticService._workbench_token_counter` | `backend/app/rag/agentic_booster.py` & `backend/app/agentic_service.py` | Strips transport boilerplate, measures via single-pass `EMBEDDINGS_URL/tokenize` (`16,384` tokens) or `65,536`-byte UTF-8 fallback (`32k` LLM context), and emits `EVIDENCE_BUDGET_LIMIT` if any item is omitted |
| **Module 4 — `Enforcement` (`EnforcementPort`)** | `AgenticEnforcement.evaluate_workbench`, `validate_citations`, `validate_workbench_answer` | `backend/app/rag/agentic_enforcement.py` | Pre-answer scope/approval/staleness/coverage gate (`PLANT_AUTHORITY_NOT_BOUND` on `Q099`, strict `R`-only lexical gate on `A+R`, multi-source `T/D/E+R` check) + post-answer `[n]` citation subset & ERP callback gate |
| **Modules 5 & 6 — `Helpers` & `Helpers_Utils`** | `HelpersRegistry` (`workbench_health`, `retrieve_workbench`) + `AgenticHelpersUtils` (`validate_workbench_evidence`) | `backend/app/rag/agentic_helpers.py` & `agentic_helpers_utils.py` | Invokes `AASAdapter` (`A`), `WsATelemetryAdapter` (`T`), `SavedRunDescriptiveAdapter` (`D`), `RagDocumentsAdapter` (`R` -> `ws-d`), and `ErpSource5Adapter` (`E`), enforcing scope & redaction |
| **Module 7 — `StoryGame` (`AnswerComposerPort`)** | `AgenticStoryGame.compose_grounded_answer` (`grounded-answer-v1`) -> `AgenticService._call_llm` | `backend/app/rag/agentic_storygame.py` & `backend/app/agentic_service.py` | Clarification on ambiguous docs, `0` LLM calls when required gaps exist, complete `[n]`-cited answers within `spark-api` `4,096`-token reply cap, and extractive fallback on `LLMProxyError`/HTTP `503`/TLS error |

---

## 3. Environment & Runtime Configuration Reference (Handoff §3.1 #14)

| Variable | Service(s) | Default | Production / Operational Guidance |
| --- | --- | --- | --- |
| `TAAIB_RELEASE_VERSION` / `TAAIB_WORKBENCH_RELEASE_VERSION` | `ws-a`, `ws-a-worker`, `ws-b`, `ws-c` | `"unreleased"` | Set to immutable Git release tag at deploy so `/intelligence/health`, `/health`, and `/rag/workbench/status` match |
| `TAAIB_WORKBENCH_ENVIRONMENT` | `ws-b` | `"development"` | Set to `"production"` to enforce `CP05 §9` fail-closed startup switch validation |
| `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY`, `REQUIRE_CONTEXT_AUTHORIZER`, `VERIFY_TLS` | `ws-b`, `ws-c` | `"true"` in factory | Must all remain `"true"` in production (`assert_production_security_switches`) |
| `WORKBENCH_EVIDENCE_TOKEN_BUDGET` / `WORKBENCH_EVIDENCE_BYTE_BUDGET` | `ws-c` | `16384` / `65536` | Input evidence budget (`tokens` when `EMBEDDINGS_URL` is set, else `utf8_bytes`), sized for `llama-server` `--ctx-size 32768` |
| `LLM_API_URL`, `LLM_API_TOKEN`, `LLM_VERIFY_TLS`, `LLM_TIMEOUT_SECONDS`, `LLM_MAX_TOKENS` | `ws-c` | `llm-api.tiemac.com`, `""`, `true`, `180`, unset (`4096` server cap) | Never hard-code tokens (`W-02`); `spark-api` enforces `MISTRAL_MAX_TOKENS=4096` and `MISTRAL_TIMEOUT_SEC=300` |
| `WS_C_QUERY_TIMEOUT_SECONDS` | `ws-b` | `240` | Private `ws-b -> ws-c` query timeout, nested between `LLM_TIMEOUT_SECONDS` (`180s`) and gateway `proxy_read_timeout` (`300s`) |
| `TAAIB_MODELS_LIVE_DIR` | `ws-a`, `ws-a-worker` | `/app/models/live` | Directory containing `{anomaly,pdm,forecast}/{trained_model.pkl,scaler.pkl}` (`DG-03`); mount read-only after `Q-18` |
| `TAAIB_DESCRIPTIVE_FRESHNESS_LIMIT_SECONDS` / `TAAIB_DESCRIPTIVE_REJECT_STALE` | `ws-c` | `86400` / `false` | Marks saved runs older than 24h `stale`; set `REJECT_STALE=true` to block with `D_SAVED_RUN_STALE` |
| `RAG_REPOSITORY`, `QDRANT_URL`, `EMBEDDINGS_URL`, `MONGO_DB_NAME`, `RAG_TOP_K` | `ws-d` | `mock`, `qdrant:6333`, `embeddings:8080`, `plant_knowledge`, `5` (`1..20`) | Keep `RAG_REPOSITORY=mock` on shared hosts until `Q-16` & `V-03` close; never set `MONGO_DB_NAME=vcpps` |
| `TAAIB_ERP_ENABLED`, `TAAIB_ERP_BINDINGS_FILE` | `ws-b`, `ws-c` | `false`, unset | Keep `false` until Tiemac issues `Q-07` scoped `X-API-Key` and per-vCPPS `deploymentCode` |

---

## 4. Developer Verification & Continuity Commands (Handoff §3.1 #14)

Run from the code repository root (`PYTHON_DOTENV_DISABLED=1` prevents tests from reading local `.env` credentials):

```sh
# 1. Core backend, Seed, ws-b, and review suites (621 tests, 0 ConvergenceWarnings)
PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 RUN_COMPUTE_EXECUTOR=thread \
  PYTHONPATH=.:services/five-source-workbench/src \
  pytest backend/tests -o asyncio_mode=auto -W error::sklearn.exceptions.ConvergenceWarning
PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 PYTHONPATH=services/five-source-workbench/src \
  pytest services/five-source-workbench/tests -o asyncio_mode=auto
PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 \
  PYTHONPATH=.:services/five-source-workbench/src:services/ws-b-knowledge-rag \
  pytest services/ws-b-knowledge-rag/tests scripts/track1-review/tests -o asyncio_mode=auto

# 2. Isolated ws-d, rag-ingest, and embeddings suites (107 tests)
PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 python3 -m unittest discover -s services/ws-d-knowledge-rag/tests -p 'test_*.py'
PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 PYTHONPATH=services/rag-ingest pytest services/rag-ingest/tests
PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 PYTHONPATH=services/embeddings pytest services/embeddings/tests

# 3. W-05 legacy goldens (12/12), Kickoff p.80 gates (4/4), DG-03 trainer (15/15), Demo rehearsal (10/10), & 100-row HTTP QA-3 matrix
PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 python3 scripts/track1-regression/run.py
PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 python3 scripts/track1-review/verify_tianyi_sprint3_gates.py
PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 python3 scripts/track1-review/run_nov19_demo_rehearsal.py
PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 python3 scripts/track1-review/run_full_matrix_execute.py --include-seed-erp-sim

# 4. Frontend tests (46/46), TypeScript + Vite production build, and dependency/secret/license checks
(cd frontend && npm run test:workbench && npm run build && npm audit --omit=dev)
python3 scripts/security_scan.py
python3 scripts/track1-review/inventory_licenses.py
```
