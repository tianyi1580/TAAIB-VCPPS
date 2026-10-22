# Team 6347 baseline audit checklist

Completed as part of Sprint 1 Task W-01 baseline stack verification.

## Python / orchestration
- [x] Locate current app entry point and deployment startup command.
  - ws-a backend: `backend/app/main.py:1` (`uvicorn backend.app.main:app --host 0.0.0.0 --port 8000`)
  - ws-b RAG boundary: `services/ws-b-knowledge-rag/app.py:1` (`uvicorn app:app --host 0.0.0.0 --port 8001`)
  - ws-d RAG runtime: `services/ws-d-knowledge-rag/app.py:1` (`uvicorn app:app --host 0.0.0.0 --port 9000`)
- [x] Locate Director source/tool-selection code.
  - `services/ws-d-knowledge-rag/director.py` (`AgenticDirector.plan_sources(question, context)` backed by `director_rules.json` and legacy `analyze_request()`)
- [x] Locate Buckets/session evidence storage.
  - `services/ws-d-knowledge-rag/buckets.py` (`Buckets`, `InMemoryBucketStore` keyed by correlation/session ID)
- [x] Locate Booster evidence-packet builder.
  - `services/ws-d-knowledge-rag/booster.py` (`Booster.package_evidence()`, `compile_evidence_prompt()`)
- [x] Locate Helpers and Helpers_Utils.
  - `services/ws-d-knowledge-rag/helpers.py` (`HelpersRegistry`) and `helpers_utils.py` (`AgenticHelpersUtils`)
- [x] Locate Enforcement/gatekeeper logic.
  - `services/ws-d-knowledge-rag/enforcement.py` (`AgenticEnforcement.validate_content()`, `validate_citations()`)
- [x] Locate StoryGame/UI interaction contracts.
  - `services/ws-d-knowledge-rag/storygame.py` (`AgenticStoryGame`, `ClarificationStrategy`) and `backend/app/rag/output_contracts.py`

## RAG Documents
- [x] MongoDB database/collection names.
  - Database: `plant_knowledge`
  - Collections: `rag_documents` (metadata & status lifecycle), `knowledge_cards` (text chunks, tokens, bbox, approval), `rag_replay_records` (TTL indexed correlation replay)
- [x] Required governance fields: tenant, vCPPS/AAS scope, approval, version, retirement, source refs.
  - Verified in `services/rag-ingest/models.py`, `pipeline.py`, and data-model §2.1 & §2.2
- [x] Qdrant collection name/vector size/filter payload.
  - Collection: `plant_knowledge_cards`
  - Dimension: 384 (cosine distance)
  - Indexed payload filters: `tenant_id`, `vcpps_id`, `doc_id`, `approval_status`, `active`
- [x] Local embedding model/route/vector dimension.
  - Model: `BAAI/bge-small-en-v1.5`
  - Service: `services/embeddings/app.py` (`/embed`, `/tokenize`, `/health`, vector dim: 384)
- [x] Search/card-fetch/packet helper signatures.
  - `services/ws-d-knowledge-rag/app.py` (`POST /rag/search`, `POST /rag/cards`, `POST /rag/packet`, `POST /rag/evidence-check`)

## Other sources
- [x] AAS API/client and ID mapping.
  - ws-a `GET /api/vcpps-context?vcppsId=...`, `GET /api/plant-hierarchy/v2`, `services/ws-b-knowledge-rag/workbench_bindings/context.py`
- [x] Telemetry API/client, measurement naming and time-window handling.
  - ws-a `GET /api/telemetry-window`, `GET /api/zone-status`, InfluxDB/TimescaleDB queries
- [x] Descriptive AI + GRASP callable/API result contracts.
  - ws-a `GET /api/insight`, `/api/forecast`, `/api/behavior-profiles`, `/api/optimization/comparison`
- [x] ERP Source 5 handshake, resource catalog, policies and freshness model.
  - Specification in `docs/rag-track1/architecture.md §3` & `delivery-plan.md §3` (stretch S3 via `DynamicHeaderTransport`)

## Vue
- [x] Existing routing/layout convention.
  - Vue 3 + Vite + vue-router (`frontend/src/router/index.ts`, `frontend/src/App.vue`, `TopNav.vue`)
- [x] Existing tenant/plant/vCPPS selector state.
  - `frontend/src/composables/useModelingContext.ts`, `frontend/src/views/ContextSelector.vue`
- [x] Existing API client/auth interceptor.
  - `frontend/src/services/api.ts` (bearer token handling, tenancy forwarding, session validation)
- [x] Existing theme/tokens/components to reuse.
  - `frontend/src/styles/index.css`, UI tokens, `frontend/src/modules/five-source-workbench/`
