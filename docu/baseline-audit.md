# Intelligence and workbench baseline audit

## Evidence boundary

Source baseline: `georgia-tech/production` at `2e996d7`; revised source changes are on an unmerged feature branch. Deployed topology is documented from the November 3 Tiemac/Marek confirmations for `main`. Source availability, local tests and deployed acceptance are separate claims.

## Services and orchestration authority

| Service | Entrypoint / port | Role |
|---|---|---|
| ws-a | `backend/app/main.py`, 8000 | Host identity/context, workflow runs, hierarchy, telemetry and persisted analytics |
| ws-b | `services/ws-b-knowledge-rag/app.py`, 8001 | Public RAG boundary and Seed mount `/rag/workbench` |
| ws-c | `services/ws-c-agentic-orchestration/app.py`, 8002 | Existing singleton `AgenticService`, authoritative workbench seven-module path |
| ws-d | `services/ws-d-knowledge-rag/app.py`, 9000 | Document retrieval `/rag/search`, `/rag/cards`; separate legacy `/rag/query` stack |

ws-c modules are in `backend/app/rag/agentic_*.py`: `AgenticDirector`, `InMemoryBucketStore`/`BucketStore`, `PromptPackageBuilder`, `HelpersRegistry`, `AgenticHelpersUtils`, `AgenticEnforcement`, `AgenticStoryGame`. They were instantiated but not all invoked by the inherited legacy flow. The revised workbench binds them additively; legacy handlers and output validation remain separate compatibility contracts. Director source selection is now on ws-c; no ws-b local fallback.

The ws-d legacy classes are `Director`, `Buckets`, `Booster`, `Helpers`, `HelpersUtils`, `Enforcement`, `StoryGame`. These must not be confused with ws-c classes or merged into a new architecture.

Private workbench routes: `/internal/workbench/plan`, `/buckets/retain`, `/booster/packet`, `/enforcement/evaluate`, `/sources/health`, `/sources/invoke`, `/compose` under the same prefix. They use the same service and require trusted host tenant/user headers even if legacy development defaults are permissive. They are outside gateway forwarding prefixes; private networks and ingress header replacement remain deployment requirements.

## Persistence and deployment status

No Qdrant, embeddings, rag-ingest or live knowledge-card store was deployed in the November 3 confirmation; ws-d uses mock retrieval. Existing code or local compose is not deployment evidence.

Team proposal: Database VM `mongo`, logical database `plant_knowledge`, strictly outside `vcpps`; not the WebServer `mongo`. Collections: `rag_documents`, `knowledge_cards`, operational `rag_ingest_jobs`, `agentic_evidence_replay`, workbench `agentic_buckets`. Documents/cards retain existing schemas; Mongo card lifecycle is `status=active`. Replay/buckets require BSON creation dates and 90-day TTL; indexes/validators are the reviewed bootstrap artifact, never runtime provisioning. Legacy buckets remain in memory.

Qdrant index: `rag_chunks__bge_small_en_v1_5__384`, cosine, 384 dimensions. Scope/governance payload: tenant/vCPPS/document/approval/active, followed by Mongo re-check. Embeddings: `BAAI/bge-small-en-v1.5`, revision pinned in Dockerfile, 384 dimensions. Both internal only; Qdrant persistent volume and no host ports. Ingestion is an explicit job. Client review precedes provisioning/live writes.

## Source interfaces and context

- A: ws-a `/api/vcpps-context`, `/api/plant-hierarchy/v2`; current reads are vCPPS metadata/telemetry-derived identifiers, not proof of direct BaSyx hierarchy acceptance.
- T: candidate `/api/telemetry-window`, `/api/telemetry-signal-stats`; live binding belongs to the telemetry assignment.
- D: authorized saved run, `/internal/workbench/runs/{run_id}/context`, `/api/dashboard?runId=...&evidenceOnly=true`, `/api/run-pipeline?runId=...`. GRASP/RL is persisted at Gold/dashboard metadata. Public run reads resolve the existing host session, not browser identity assertions. Allowed identity headers are forwarded in request-local metadata through private calls; credentials never enter evidence/audit JSON. Missing models/artifacts are gaps; no inference or previous-run substitution.
- R: ws-d shared repository; real mode explicitly `RAG_REPOSITORY=qdrant`, pending deployment/legacy authorization gates.
- E: ERP Source-5 contract 1.1 / ERP 8.5.2; runtime key/deployment mapping pending. Simulators are labelled, not live acceptance.

Vue host owns session and Guided Workflow state in `App.vue`; `integration/hostContext.ts` maps read-only context to the workbench. Tenant comes from the verified session; selected run/vCPPS and Step 1-7 selections come from workflow. Browser actor fields are not authorization. No inferred AAS module IDs from stream IDs.

## Security and evidence

Actual mounted binding: `WsASecurity` through `bind_ws_a_security`, not the removed unbound `HostContextAuthorizer`. Session and live exact-ID membership are checked before plan/execute/source health/test, and replay checks stored scope. Existing trusted-ingress token validation requires deployed review.

TLS settings for workbench source HTTP and the existing LLM HTTP call are independent; both default to verified TLS. New private route contracts use installed Seed types. Mechanical source policy does not replace semantic/safety Enforcement. Citation membership checks do not establish entailment.

Local scan success is not elimination of credentials or a hosted CI pass. The revised scanner includes compose/overrides and redacts matches; existing findings block the gate. Historical exposure needs administrator rotation evidence. Review artifacts and exact local outcomes are recorded in `scripts/track1-review/verification.md`. Licenses are inventoried separately; UNKNOWN entries require release review.
