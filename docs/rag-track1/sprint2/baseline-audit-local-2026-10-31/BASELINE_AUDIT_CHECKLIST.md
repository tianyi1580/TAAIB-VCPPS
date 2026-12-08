# Team 6347 baseline audit checklist

Reviewed 31 October 2026 against the code and deployment configuration. Running containers, databases and environment values are not confirmed here; see `baseline-audit.md`.

## Python / orchestration
- [x] Locate current app entry point and deployment startup command.
  - ws-a backend: `backend/app/main.py:1` (`uvicorn backend.app.main:app --host 0.0.0.0 --port 8000`)
  - ws-b RAG boundary: `services/ws-b-knowledge-rag/app.py:1` (`uvicorn app:app --host 0.0.0.0 --port 8001`)
  - ws-c Agentic: `services/ws-c-agentic-orchestration/app.py` (`uvicorn ws_c_app:app --host 0.0.0.0 --port 8002`), forwarding to `backend/app/agentic_service.py`
  - ws-d RAG runtime: `services/ws-d-knowledge-rag/app.py:1` (`uvicorn app:app --host 0.0.0.0 --port 9000`)
- [x] Locate Director source/tool-selection code.
  - ws-c: `backend/app/rag/agentic_director.py` (`AgenticDirector`), created by `AgenticService` but not called; its evidence plan is a fixed dictionary.
  - ws-d: `services/ws-d-knowledge-rag/director.py` (`Director.plan_sources()` with `director_rules.json`, and `analyze_request()`).
- [x] Locate Buckets/session evidence storage.
  - ws-c: `backend/app/rag/agentic_buckets.py` (`Job`, abstract `BucketStore`, `InMemoryBucketStore` keyed by job ID), called.
  - ws-d: `services/ws-d-knowledge-rag/buckets.py` (`Buckets`, in memory), called.
- [x] Locate Booster evidence-packet builder.
  - ws-c: `backend/app/rag/agentic_booster.py` (`PromptPackageBuilder.build_package()`), called.
  - ws-d: `services/ws-d-knowledge-rag/booster.py` (`Booster.package_evidence()`, `compile_evidence_prompt()`), called.
- [x] Locate Helpers and Helpers_Utils.
  - ws-c: `backend/app/rag/agentic_helpers.py` (`HelpersRegistry`) and `agentic_helpers_utils.py` (`AgenticHelpersUtils`), created but not called.
  - ws-d: `services/ws-d-knowledge-rag/helpers.py` (`Helpers`) and `helpers_utils.py`, called.
- [x] Locate Enforcement/gatekeeper logic.
  - ws-c: `backend/app/rag/agentic_enforcement.py` (`AgenticEnforcement.validate_output()`), called after the output; no citation check.
  - ws-d: `services/ws-d-knowledge-rag/enforcement.py` (`Enforcement.validate_output()`, `block_output()`), called.
- [x] Locate StoryGame/UI interaction contracts.
  - ws-c: `backend/app/rag/agentic_storygame.py` (`AgenticStoryGame`), created but not called; the answer comes from `AgenticService._call_llm`. Output contracts: `backend/app/rag/output_contracts.py`.
  - ws-d: `services/ws-d-knowledge-rag/storygame.py` (`StoryGame.detect_ambiguity()`, `ask_clarification()`), called.

## RAG Documents
- [x] MongoDB database/collection names.
  - Code default only, not confirmed: database `plant_knowledge`, collections `rag_documents` and `knowledge_cards`. Replay: Seed audit store, in memory by default, optional Mongo collection `agentic_evidence_replay`.
- [x] Required governance fields: tenant, vCPPS/AAS scope, approval, version, retirement, source refs.
  - In `services/rag-ingest/models.py` and `pipeline.py`.
- [x] Qdrant collection name/vector size/filter payload.
  - Collection: `rag_chunks__bge_small_en_v1_5__384` (code default; Qdrant is in the local compose only)
  - Dimension: 384 (cosine distance)
  - Indexed payload filters: `tenant_id`, `vcpps_id`, `doc_id`, `approval_status`, `active`
- [x] Local embedding model/route/vector dimension.
  - Model: `BAAI/bge-small-en-v1.5`
  - Service: `services/embeddings/app.py` (`/embed`, `/tokenize`, `/health`, vector dim: 384; local compose only)
- [x] Search/card-fetch/packet helper signatures.
  - `services/ws-d-knowledge-rag/retrieval_api.py` (`POST /rag/search`, `POST /rag/cards`)

## Other sources
- [x] AAS API/client and ID mapping.
  - ws-a `GET /api/vcpps-context?vcppsId=...`, `GET /api/plant-hierarchy/v2`, `services/ws-b-knowledge-rag/workbench_bindings/context.py`
- [x] Telemetry API/client, measurement naming and time-window handling.
  - ws-a `GET /api/telemetry-window`, `GET /api/zone-status`, InfluxDB/TimescaleDB queries
- [x] Descriptive AI + GRASP callable/API result contracts.
  - ws-a `GET /api/insight`, `/api/forecast`, `/api/behavior-profiles`, `/api/optimization/comparison`
- [ ] ERP Source 5 handshake, resource catalog, policies and freshness model.
  - Not bound. The Seed ERP adapter exists; the contract is in the ERP Source-5 RAG API Integration Guide, Version 2. The runtime key is outstanding.

## Vue
- [x] Existing routing/layout convention.
  - Vue 3 + Vite, no vue-router: `frontend/src/App.vue` switches pages through `activePage` and `components/TopNav.vue`.
- [x] Existing tenant/plant/vCPPS selector state.
  - `frontend/src/composables/useModelingContext.ts`, `frontend/src/views/ContextSelector.vue`
- [x] Existing API client/auth interceptor.
  - `frontend/src/api/dashboard.ts` for ws-a calls; the gateway handles sign-in through oauth2-proxy.
- [x] Existing theme/tokens/components to reuse.
  - `frontend/src/styles/index.css`, UI tokens, `frontend/src/modules/five-source-workbench/`
