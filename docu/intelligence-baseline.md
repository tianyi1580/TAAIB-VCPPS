# Intelligence baseline: implementation and local runtime

Inspected 27 October 2026 from `georgia-tech/production` base `476f0276b58f52877b865d4f867bb06cf04ed183`, with unmerged validation/dependency changes on `feature/ci-validation-and-baseline-audit`. This is an audit of actual source and disposable local services. It does not identify the client's deployed release or certify live authentication, source data, production stores or client acceptance. An unavailable source is a recorded finding, not an invented binding.

Reproduce the local contract inventory with `python scripts/ci/baseline_probe.py --out reports/baseline.json` in the backend/Workbench test environment. It starts actual FastAPI apps, disables dotenv/outbound socket calls, records routes and health, checks actual Workbench mounting, identifies the mock repository and inventories installed-package/frontend-lock licence metadata. Local real ingestion is separately reproduced by `scripts/sprint1-closeout/verify_ingestion.py`. Raw results are review artifacts, not source fixtures.

## Baseline map (all fifteen areas)

### 1. Entry points, router composition and deployment

- ws-a: `backend/app/main.py`, FastAPI `app`, Docker startup `uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port 8000`. It provides host session/context, hierarchy, dashboard/compute, telemetry and review routes. Separate `backend/app/run_compute_worker.py` handles claimed jobs when configured.
- ws-b: `services/ws-b-knowledge-rag/app.py`, `uvicorn app:app` on 8001. Legacy `/rag/query` calls ws-d; `mount_workbench(..., prefix="/rag/workbench")` grafts the Workbench without replacing the app. Optional mounting failures are logged, so `/health` alone is not proof of mounting.
- ws-c: `services/ws-c-agentic-orchestration/app.py`, FastAPI wrapper around `backend/app/agentic_service.py` on 8002.
- ws-d: `services/ws-d-knowledge-rag/app.py`, `uvicorn app:app` on 9000; lifespan constructs RAGOrchestrator. Existing routes include `/rag/process`, `/rag/retrieve`, `/rag/plan`, `/enforcement/validate`, `/session/{session_id}/summary`, `/modules/status`, health/readiness and the stream websocket. `/rag/search`, `/rag/cards`, `/rag/packet`, `/rag/evidence-check` are absent, returning 404 locally.
- Validation jobs require a Docker-executor project runner tagged `intelligence-validation`. Actual GitLab execution showed existing deployment shell runners accept untagged jobs and ignore image/services, so validation is explicitly separated from their host tags. GitLab-hosted account verification is a separate scheduling prerequisite; local project-runner proof does not establish always-on runner availability. Root `docker-compose.yml`, per-host `overrides/` and `.gitlab-ci.yml` determine deployment. CI deploy jobs retain main-only rules and require supplied deployment credentials; branch publication is not deployment. Local validation starts no deployment jobs.

### 2–7. Two existing seven-module paths

Do not mix classes from these paths or infer the final Workbench integration authority from the initial adapter.

| Responsibility | ws-c / AgenticService | ws-d / RAGOrchestrator |
| --- | --- | --- |
| Director | `backend/app/rag/agentic_director.py`: AgenticDirector.execute_workflow, stage input/output types; AgenticService also advances stages | `director.py`: Director.analyze_request(request_text, user_context), returning legacy trigger/strategy/scope; additive plan_sources(question, context) returns a five-source decision dictionary |
| Buckets | `agentic_buckets.py`: Job/JobScope and InMemoryBucketStore.create_job/get_job/update_job; process memory and cleanup, not durable replay | `buckets.py`: Buckets(session_id, scope_context), EvidenceCard, scoped session evidence caching; not Mongo TTL replay |
| Booster | `agentic_booster.py`: PromptPackageBuilder.build_package, TelemetryCompressor, AASSlicingEngine, GRASPRLIntegrator, ConstraintBuilder | `booster.py`: Booster.package_evidence(raw_cards) -> EvidencePacket list; compile_evidence_prompt; preserve the actual method signatures |
| Helpers | `agentic_helpers.py`: HelpersRegistry.get_helper/list_helpers and source-specific helper classes | `helpers.py`: KnowledgeRepository.semantic_search/get_by_asset/get_by_incident; Helpers.rag_search and related methods; constructed repository is MockMongoRepository |
| Helpers utilities | `agentic_helpers_utils.py`: AgenticHelpersUtils aggregates normalization/statistics/time-window/hash/logging helpers | `helpers_utils.py`: HelpersUtils provides query, evidence and filter validation helpers |
| Enforcement | `agentic_enforcement.py`: AgenticEnforcement.validate_output and generate_enforcement_report, using tenant/evidence/schema/safety/policy validators | `enforcement.py`: Enforcement.validate_output(output, evidence, user_scope, ...); no AgenticEnforcement.validate_content/validate_citations pair at this path |
| StoryGame / answer | `agentic_storygame.py`: AgenticStoryGame.handle_user_message/format_final_response, ClarificationEngine/ResponseFormatter; AgenticService constructs LLM requests and deterministic fallback/sanitization | `storygame.py`: StoryGame.detect_ambiguity/ask_clarification/process_clarification_response; retrieval returns cards/prompt, not an automatically cited LLM answer |

Files in the right column are under `services/ws-d-knowledge-rag/`; left-column agentic modules are under `backend/app/rag/`. `AgenticService.handle_explain_request`, handle_recommend_request and handle_draft_logic_request are the actual ws-c entry callables. A constructed StoryGame object alone does not show clarification is used for every route. The Workbench factory still installs DevelopmentBuckets/Booster/Enforcement/AnswerComposer. The existing module/answer ownership decision remains open; this audit does not select a new architecture.

### 8. Mongo records and indexes

`services/rag-ingest/config.py`: default `MONGO_DB_NAME=plant_knowledge`. `registry.py` defines actual document/card/job operations and indexes for `rag_documents`, `knowledge_cards` and `rag_ingest_jobs`. Approval/version/status/source scope are stored with the registry/card data; inspect ensure_indexes rather than inferring runtime indexes from diagrams. Fixture approval is a local testing action, not client approval.

Workbench `core/settings.py` defaults to `audit_store=memory`; `services/factory.py` selects InMemoryAuditStore unless configured for MongoAuditStore. `storage/mongo.py` requires an actual URI/database; default collection is `agentic_evidence_replay`. It does not automatically establish a production TTL index or the previously documented `rag_replay_records` collection. Retention and deployment ownership remain open.

### 9. Qdrant collection, dimension and filters

Ingestion defaults to `rag_chunks__bge_small_en_v1_5__384`, not `plant_knowledge_cards`. Config can override the collection; a declared default is not proof a production collection exists. `indexer.py` holds collection creation, indexed payload fields, point upserts and per-document removal. Vectors have 384 dimensions; Mongo retains the authoritative text and Qdrant payloads omit text. The indexing metadata contains tenant/vCPPS/document/version/lifecycle/approval provenance. Runtime ws-d still uses MockMongoRepository; approved/active/tenant/vCPPS search-time filters and authoritative card rechecks are integration work, not an audited deployed feature.

### 10. Embeddings and ingestion

`services/embeddings/app.py`: `/embed`, `/tokenize`, `/health`; BAAI/bge-small-en-v1.5, pinned model revision `5c38ec7c405ec4b44b94cc5a9bb96e735b38267a`, 384 dimensions, normalized CPU vectors; retrieval instruction is added only to queries. Docker bakes the model and disables runtime model downloads. Dependency security upgrades preserve the model revision and require real model/lifecycle checks.

`rag-ingest` supplies manifest reading, stable IDs, OpenDataLoader parsing, bounded page/chunk metadata, embeddings/indexing and sync/status commands. Live API source and standalone approval/retirement lifecycle are not supplied merely by the fixture path. Java and actual parser availability are asserted by CI rather than silently accepting skipped parser tests.

### 11. AAS/context access

ws-a exposes context/hierarchy and BaSyx projection helpers; `session_proxy.py` resolves the platform session. Workbench A bindings are in `workbench_bindings/bindings.json`; inspect the actual query schema and authoritative shell/submodel references before assuming mappings. The frontend does not supply an authoritative AAS path merely by selecting a stream.

The ws-b factory binds `integration/ws_a_security.py` through bind_ws_a_security: actor resolved through `/api/session`, tenant compared and stable vCPPS membership checked through `/api/vcpps-list`; non-live/fallback/unavailable data fails closed. Both host checks are mandatory. Legacy HostIdentityAdapter/HostContextAuthorizer files remain inherited but are not selected by that factory. New tests exercise the actual factory, including a browser-supplied actor and stored-scope replay. Trusted gateway/OIDC behavior is not proved by fake-host tests.

### 12. Telemetry access

ws-a `/api/telemetry-window`, telemetry_adapter.py and influx_adapter.py define selected-window reads. Configured Timescale is preferred; absent Timescale configuration selects Influx, rather than automatic runtime failover. Step 7 selected-run telemetry provenance must be mapped into Workbench T. Current configured A/R bindings do not establish a T source. Live history/authorization/service availability is not inferred from compose or a synthetic local run.

### 13. Descriptive AI / GRASP access

`ContextSelector.vue` saves modeling context through the existing API/store. `useDashboardData.ts` and ws-a dashboard/run_compute/model/optimization modules provide saved run results. `useGenAi.ts` builds telemetry_data/model_outputs/aas_context/grasp_rl_artifacts for ws-c requests. Workbench D must use authoritative selected model/run/artifact references and source freshness. The full run-output contract remains unresolved; this audit makes no claim that Workbench D is bound or that throughput dailyTarget/dailyVolume is confirmed actual output.

### 14. ERP contracts and tenant mapping

`services/five-source-workbench/src/taaib_workbench/adapters/erp.py` provides generic capabilities and evidence normalization. The platform bindings do not configure an ERP base URL/deployment/credentials, handshake, resource policy, change feed or correlated audit callback. There is no verified deploymentCode-to-selected-vCPPS mapping in this checkout. Record these as unavailable pending the actual contract/effective runtime policy; simulators do not establish live ERP acceptance. Credentials stay server-side and no ERP client writes were performed for this audit.

### 15. Vue shell, routes, session and selected context

There are two frontends: the platform portal (`dashboard/client`, router `src/router/index.ts`) and Intelligence (`frontend/src/App.vue`). Intelligence's top navigation and active section live in App.vue; there is no `frontend/src/router/index.ts` to invent. The Workbench is embedded in the existing App shell, not a second SPA/router/login.

`frontend/src/composables/usePlatformSession.ts` reads the existing session endpoint; `useModelingContext.ts` owns the saved selection (localStorage is persistence, not authorization). `ContextSelector.vue` owns Steps 1–7 editing; `useDashboardData.ts` reads the selected run. App.vue derives Workbench identity/context through `integration/hostContext.ts`, blocks incomplete/mismatched session/workflow, disables policy mutation and uses `/intelligence/rag/workbench` with credentials. ContextHeader is read-only. Scope changes clear stale results/readiness and late replies. Only tenant/vCPPS/time are currently serialized into the basic context; full AAS/run/output propagation remains open.

`useGenAi.ts` constructs `/{rag,agentic}/...` under the configured gateway base, avoiding older `/api` aliases for those AI routes. Review routes remain on ws-a. Both existing API paths are protected by fixed offline regression goldens; real gateway/OIDC/source behavior requires the agreed environment.

## Licence and attribution inventory

`baseline_probe.py` emits installed Python distribution name/version/licence metadata and every frontend lockfile package/version/licence entry. These describe the review environment and lockfile, not all deployed transitive packages. Preserve all inherited licence/notices, including `basyx-aas-web-ui/LICENSE`, `nodered/plclogic/LICENSE` and Grafana plugin notices. The company root has no newly inferred redistribution licence. The embedding model's card/licence and packages missing licence metadata must be reviewed before redistributing model/image artifacts. The inventory is evidence of what is declared and unknown, not legal approval. Dependency audit reports are separate from licence review.

## Observed local evidence and remaining environment limits

The isolated local app probe starts actual ws-a/ws-b/ws-c/ws-d and observes health 200, Workbench status 200 with bound identity/authorizer, MockMongoRepository and 404 for the four planned ws-d routes. Outbound source sockets and dotenv loading are disabled. Separate internal-network containers run actual MongoDB, Qdrant, the pinned embeddings model and real OpenDataLoader against the synthetic three-vCPPS corpus. Reports record model/parser versions, ingestion counts, no-op reruns, supersession and empty-scan failure. The initial local run used MongoDB 7.0.16 and Qdrant 1.12.4. A subsequent pull of the CI-targeted Qdrant 1.19.1 succeeded; the explicit real-services test and full three-vCPPS lifecycle both passed on 1.19.1, including the CI loopback embeddings layout. The earlier Docker Hub DNS failure is resolved; an actual GitLab pipeline remains unverified. Fake-host authorization checks are distinct from these real local services.

No client deployment release, trusted ingress/OIDC, live telemetry/model/ERP data, production Mongo/Qdrant existence, document AI-approval authority or retention policy was established. Those limits are baseline findings to resolve before production integration; checked audit items mean inspected/mapped, not acceptance-complete source integrations. Actual remote CI cannot be claimed before the unmerged changes are submitted and a pipeline runs.
