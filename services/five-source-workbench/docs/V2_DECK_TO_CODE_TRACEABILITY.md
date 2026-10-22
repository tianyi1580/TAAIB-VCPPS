# Version 2 Deck → Code Traceability

This document provides reviewers a direct map from the Five-Source Adapter Workbench development intent to the seed implementation.

| Development requirement | Seed implementation |
|---|---|
| Preserve the existing seven-module Agentic architecture | `orchestration/ports.py`, `orchestration/bridges.py`; no production Director implementation is introduced |
| AAS as selected-vCPPS context spine | `domain/models.py::ContextSpine`, source registry and every adapter invocation |
| Five persistent sources A/T/D/R/E | `core/source_registry.py`, concrete adapter classes, Vue `SourceStatusGrid.vue` |
| Selective source use rather than call-all | Existing `DirectorPort` supplies `SourcePlan`; UI renders selected/skipped decisions |
| Available/Eligible/Selected/Invoked/Returned/Contributed lifecycle | domain enums/models, invocation manager, source tiles and decision table |
| Structured Source Selection Decision Record | `SourceDecision`, `SourcePlan`, `SourceDecisionTable.vue` |
| Existing RAG Mongo/Qdrant/embeddings path preserved | RAG adapter wraps a capability; seed does not replace Mongo/Qdrant/embedding implementation |
| ERP as governed Source 5 | `ERPAdapter`, ERP normalizer, source policy, freshness/redaction behavior |
| Evidence normalization | `normalization/base.py`, `normalization/sources.py`, `EvidenceEnvelope` |
| Source health/readiness | `services/health.py`, `/sources/health`, `SourceReadinessPanel.vue` |
| Policy/gaps and safe degradation | `services/policy.py`, `services/sufficiency.py`, invocation/execution services, `GapPolicyPanel.vue` |
| Replay/correlation evidence | audit store interfaces, memory/Mongo stores, `/evidence/{correlation_id}`, `ReplayAuditPanel.vue` |
| Operator/Developer/Admin/Evidence UX modes | `FiveSourceWorkbench.vue`, `ModeTabs.vue` and specialized panels |
| "Why these sources?" | `WhySourcesPanel.vue` using structured rationale/reason codes |
| Execution trace | `SourceTrace`, `ExecutionTraceTimeline.vue` |
| Evidence inspector and citations | `EvidenceEnvelope`, `Citation`, `EvidenceInspector.vue` |
| Do not expose hidden chain-of-thought | UI uses reason codes/rationale/evidence only; no CoT field exists |
| 100-question matrix | `regression/data/question_matrix_v2.json`, `testdata/question_matrix_v2.json`, regression runner |
| Failure/partial evidence acceptance | deterministic failure scenarios + `run_failure_permutations.py` |
| Production demo source profiles | `production_demo_fixtures_v1.json`, frontend `matrixFixtures.ts` |
| Do not assume production endpoints | configuration-driven bindings and callable adapters; empty by default |
| Preserve host identity/tenancy | final `IdentityPort` + `ContextAuthorizerPort`; no new login/session stack |
| No source writes in evidence workbench | GET/HEAD/POST source-method boundary; PUT/PATCH/DELETE binding rejection |
| Admin governance is separately authorized | `AdminAuthorizerPort`, protected policy list/update endpoints |
| Secret-safe source auth | static secret-header rejection + `DynamicHeaderTransport` example |

## Reviewer principle

The code should be evaluated as **enterprise connective tissue around the currently deployed Agentic Intelligence layer**, not as a standalone replacement application. A successful integration preserves existing behavior and makes source choice, evidence, governance, failures and replay visible.
