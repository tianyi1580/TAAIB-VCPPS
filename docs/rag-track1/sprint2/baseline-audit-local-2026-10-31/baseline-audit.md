# Baseline Stack Audit

Reviewed 31 October 2026 on `georgia-tech/production` `647b213`.

This audit reads the code and the deployment configuration. It does not establish what is running in production: running containers, databases, collections and environment values still have to be confirmed with Tiemac.

## 1. Services

| Service | Port | Entry point | Responsibility | Deployment |
|---|---|---|---|---|
| ws-a | 8000 | `backend/app/main.py` | Identity, tenant and vCPPS membership, Guided Workflow Steps 1-7, plant hierarchy, telemetry, model runs | Root compose, `deploy-webserver` |
| ws-a worker | none | `backend/` | Run compute | Root compose, `deploy-webserver` |
| ws-b | 8001 | `services/ws-b-knowledge-rag/app.py` | `/rag/query`; Five-Source Workbench router at `/rag/workbench/*` | Root compose, `deploy-webserver` |
| ws-c | 8002 | `services/ws-c-agentic-orchestration/app.py`, forwarding to `backend/app/agentic_service.py` | `/agentic/explain`, `/agentic/recommend`, `/agentic/draft-logic` | Root compose, `deploy-webserver` |
| ws-d | 9000 | `services/ws-d-knowledge-rag/app.py` | `/rag/retrieve`, `/rag/search`, `/rag/cards`, `/rag/plan` | Root compose, `deploy-webserver`; no environment set, so it uses the mock repository |
| Embeddings | 8080 | `services/embeddings/app.py` | `bge-small-en-v1.5`, 384 dimensions | Local compose only (`intelligence/docker-compose.rag-local.yml`) |
| Qdrant | 6333 | `qdrant/qdrant` image | Vector index, collection `rag_chunks__bge_small_en_v1_5__384` | Local compose only |
| rag-ingest | none | `services/rag-ingest/` | Document parsing, chunking and indexing | Local compose only |
| Frontend | 5173 in development | `frontend/src/main.ts` | Vue 3 app, Guided Workflow, GenAI Assistant, Five-Source Workbench | Built into the gateway image |

The workbench router is on `georgia-tech/production` and not on `main`.

## 2. Seven modules

There are two separate implementations.

| Module | ws-c: `backend/app/rag/agentic_*`, used by `AgenticService` | ws-d: `services/ws-d-knowledge-rag/`, used by `RAGOrchestrator` |
|---|---|---|
| Director | `AgenticDirector`, created but not called; handlers advance the stages inline | `Director`: `analyze_request`, `plan_sources` with `director_rules.json` |
| Buckets | `Job`, `InMemoryBucketStore`, called | `Buckets`, in memory, called |
| Booster | `PromptPackageBuilder` and helper classes, called | `Booster`: `package_evidence`, `compile_evidence_prompt`, called |
| Helpers | `HelpersRegistry`, created but not called | `Helpers`: `rag_search`, `rag_get_by_asset`, called |
| Helpers_Utils | `AgenticHelpersUtils`, created but not called | Injected into `Helpers` |
| Enforcement | `AgenticEnforcement.validate_output`, called after the output; no citation check | `Enforcement`: `validate_output`, `block_output`, citation requirement, called |
| StoryGame | `AgenticStoryGame`, created but not called; the answer comes from `AgenticService._call_llm` | `StoryGame`: `detect_ambiguity`, `ask_clarification`, called |

The GenAI Assistant calls ws-c. `useGenAi.explain`, which calls `/rag/query`, has no caller in the frontend components.

## 3. Documents and data

- `services/rag-ingest` and the ws-d `QdrantMongoRepository` use the collections `rag_documents` and `knowledge_cards`. The database defaults to `plant_knowledge`, which is a code default; the approved database has not been confirmed.
- ws-d defaults to `RAG_REPOSITORY=mock`.
- Qdrant payload filters: `tenant_id`, `vcpps_id`, `doc_id`, `approval_status`, `active`.
- The workbench audit store is in memory by default. The optional Mongo store uses the collection `agentic_evidence_replay`; its database is unset.

## 4. Security

- Identity and context authorization for the workbench: `WsASecurity` in `services/five-source-workbench/src/taaib_workbench/integration/ws_a_security.py`, bound by `bind_ws_a_security`. Cross-tenant requests fail closed. `HostContextAuthorizer` in `workbench_bindings/context.py` is not bound.
- LLM credentials in `backend/app/llm.py` and `agentic_service.py` are read from the environment. `.gitlab-ci.yml` still contains literal `--password` arguments in its deploy jobs.
- `scripts/security_scan.py` runs in CI. `.gitlab-ci.yml` on this commit does not parse (line 105), so CI does not currently run.
