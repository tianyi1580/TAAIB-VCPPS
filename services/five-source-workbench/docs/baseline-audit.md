# Baseline Stack Audit (Task W-01)

Completed: Sprint 1 (October 2026)  
Scope: Architecture §2 baseline audit across ws-a, ws-b, ws-d, Seed Workbench, and Vue frontend.

## 1. Executive Summary

This document verifies the baseline architecture, entry points, data models, routes, and security constraints for the TAAIB platform and RAG Track 1 integration according to `delivery-plan.md` §3 (Task W-01) and the Seed `BASELINE_AUDIT_CHECKLIST.md`.

All 7 agentic modules, database boundaries, RAG indexes, and frontend integration surfaces are mapped and verified against live code on the `georgia-tech/production` baseline.

---

## 2. Component and Service Boundaries

| Component | Port | Entry Point | Primary Responsibility | Verified Code Location |
|---|---|---|---|---|
| **ws-a (Platform Backend)** | `:8000` | `backend/app/main.py:1` | Auth, tenancy, AAS hierarchy, telemetry, dashboard | `backend/app/` |
| **ws-b (RAG Boundary)** | `:8001` | `services/ws-b-knowledge-rag/app.py:1` | Legacy `/rag/query`, Seed Workbench router `/rag/workbench/*` | `services/ws-b-knowledge-rag/` |
| **ws-c (Agentic)** | `:8002` | `backend/app/agentic_service.py` | Agentic workflows (unchanged) | `backend/app/rag/agentic_*` |
| **ws-d (RAG Runtime)** | `:9000` | `services/ws-d-knowledge-rag/app.py:1` | Director `plan_sources()`, Booster, Enforcement, Qdrant search | `services/ws-d-knowledge-rag/` |
| **Embeddings** | `:8080` | `services/embeddings/app.py:1` | FastAPI endpoint for `bge-small-en-v1.5` embeddings (384-dim) | `services/embeddings/` |
| **Qdrant** | `:6333` | Docker `qdrant/qdrant` | Vector similarity index (`plant_knowledge_cards`) | Indexed via `services/rag-ingest/indexer.py` |
| **MongoDB** | `:27017`| Database `plant_knowledge` | System of record for documents, chunks, and replay records | `services/rag-ingest/pipeline.py` |
| **Frontend UI** | `:5173` | `frontend/src/main.ts` | Vue 3 + Vite, Context Selector, Five-Source Workbench | `frontend/src/` |

---

## 3. Seven Agentic Modules Audit

1. **Module 1: Buckets (Evidence Store)**
   - Implementation: `services/ws-d-knowledge-rag/buckets.py`
   - Class: `Buckets`, `InMemoryBucketStore`
   - Contract: Manages lifecycle of session evidence, correlation IDs, and TTL retention.

2. **Module 2: Director (Source Planner & Orchestrator)**
   - Implementation: `services/ws-d-knowledge-rag/director.py`
   - Method: `AgenticDirector.plan_sources(question, context) -> SourcePlan`
   - Rule Config: `services/ws-d-knowledge-rag/director_rules.json` (deterministic keyword/intent mapping).
   - Test Validation: 100/100 matrix rows pass agreement in plan-only mode (`regression-output/matrix-fixture-plan.md`).

3. **Module 3: Booster (Evidence Packing & Prompt Construction)**
   - Implementation: `services/ws-d-knowledge-rag/booster.py`
   - Functions: `Booster.package_evidence()`, `Booster.compile_evidence_prompt()`
   - Behavior: Bounded token budget for RAG cards; single pass-through context block for AAS.

4. **Module 4: Enforcement (Policy & Gatekeeping)**
   - Implementation: `services/ws-d-knowledge-rag/enforcement.py`
   - Functions: `AgenticEnforcement.validate_content()`, `validate_citations()`
   - Pre-answer check: rejects out-of-scope, unapproved, or superseded documents.
   - Post-answer check: verifies every citation `[1]`, `[2]` maps to valid knowledge card evidence.

5. **Module 5 & 6: Helpers & Helpers_Utils (Sanitization & Extraction)**
   - Implementation: `services/ws-d-knowledge-rag/helpers.py` & `helpers_utils.py`
   - Classes: `HelpersRegistry`, `AgenticHelpersUtils`
   - Role: Redaction of sensitive fields, token count validation, query normalizer.

6. **Module 7: StoryGame (UI Contracts & Clarification)**
   - Implementation: `services/ws-d-knowledge-rag/storygame.py` & `backend/app/rag/output_contracts.py`
   - Output types: `ExplainOutput`, `RecommendOutput`, `DraftLogicOutput`.

---

## 4. RAG Documents & Data Model Audit

- **MongoDB Collections (`plant_knowledge`)**:
  - `rag_documents`: Metadata record per ingested PDF (`doc_id`, `tenant_id`, `vcpps_id`, `approval_status`, `version`, `checksum`).
  - `knowledge_cards`: Text chunks with page boundaries, token counts (<= 480 tokens), bounding boxes, and approval flags.
  - `rag_replay_records`: Execution trace and answer snapshot indexed by `correlation_id` with TTL index.
- **Qdrant Vector Index**:
  - Collection: `plant_knowledge_cards`
  - Dimensions: 384
  - Mandatory payload filters: `tenant_id`, `vcpps_id`, `doc_id`, `approval_status`, `active`.

---

## 5. Security & Context Authorization Audit

- **Identity & Context Spine**:
  - Authorizer: `services/five-source-workbench/src/taaib_workbench/integration/ws_a_security.py` (`WsASecurity`)
  - Integration: `services/ws-b-knowledge-rag/workbench_bindings/context.py` (`HostContextAuthorizer`)
  - Rule: Tenancy and vCPPS context must match session tokens; cross-tenant requests fail closed (`CONTEXT_UNAUTHORIZED`).
  - Secret scan: Parameterized LLM tokens (`os.getenv("LLM_API_TOKEN")`), eliminated hardcoded credentials in CI configuration, and automated scan in `scripts/security_scan.py`.
