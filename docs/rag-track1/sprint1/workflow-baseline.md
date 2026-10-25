# W-05 Workflow and legacy orchestration baseline

24 October 2026. Code inspected on `georgia-tech/production`, inherited HEAD `89b17d7`. Planning authority is the 23 October delivery plan (Word v5), maintained in the course-review checkout under `docs/rag-track1/`. This file records actual code and local evidence; it does not establish client approval or deployed behaviour.

W-05 local mapping and offline golden responses are prepared. Capturing the running client stack and actual Workflow output remains open until Q-12 and authorized test context are available. IR-01 must decide which existing seven-module path to bind. The mapping work did not change Director/orchestration ownership or legacy contracts. A separate 25 October closeout wires the existing strict host-authorization binding into ws-b; see the addendum below.

## 1. Context and Workflow Steps 1-7

| Step | State / source | Where it goes |
|---|---|---|
| Host session | `ContextSelector.loadSessionProfile`, `/intelligence/api/session`, `backend/app/session_proxy.py` | Canonical tenant prefers SubscriptionTenant ID; user display from host session. U-01b shares this reader with App, without a second token or tenant store. |
| 1 Plant | `ContextSelector.vue`: `vcppsId`, `fetchVcppsList`, `fetchVcppsContext` | Saved contract `vcppsId`; legacy API calls use `plantId` / `plant_id` for that ID. This naming shim is not an AAS mapping. |
| 2 Models | `selectedDescriptiveModels`, `agenticEnabled`, legacy `modelingTypeId` | Saved through `createModelingContext`, carried to dashboard run selection. |
| 3 Goals | `modelingGoals` / `goals` | Stored contract; forwarded to assistant APIs. |
| Modeling stream | `streamId` (selector conditionally hidden) | Saved scope and dashboard query; does not identify an AAS module. |
| 4 Horizon | `horizon` | Saved scope and dashboard query. |
| 5 SKU mode | `skuMode` | Single/family/all semantics preserved in `createModelingContext`. |
| 6 SKU values | `sku`, `skuValues`, `targetSkus` | Persisted normalized selection; all mode can have no explicit SKU value. |
| 7 Time window | `timeRangeStartUtc`, `timeRangeEndUtc`; `fetchTelemetryWindow` used during setup | Explicit UTC window; run ID returned by modeling-context API. |
| Save/open | `ContextSelector.submitContract` → `api/dashboard.createModelingContext` → `POST /api/modeling-context` → App `onSetContext` → `useModelingContext.setContext` | Dashboard context is created only after the save API returns; asynchronous compute may still be running. A saved run is not proof of complete model outputs. |

`useModelingContext` starts empty on boot and stores the chosen contract in localStorage; it does not automatically resume it. This existing workflow persistence is not an authorization source. `useDashboardData` queries `/api/dashboard` with tenant/vCPPS, runId, selected models, workflow area/machine scope, stream, horizon and SKU selection, and polls compute state. `backend/app/main.py` uses modeling-context/run compute and persisted outputs. No separate Workbench compute run is needed.

## 2. Actual assistant evidence assembly

`frontend/src/components/GenAIAssistant.vue` owns the assistant scope and packages dashboard data for `useGenAi`. It can further narrow areas/machines/time, and has a separate five-stage HITL UI; those stages are not the seven setup steps.

| Builder | Actual input / payload | Limitation for IR-01 |
|---|---|---|
| `buildTelemetryContext` | dashboard insight zone, actual/predicted/residual/anomaly/threshold/timestamp | Summary values, not the complete Step 7 telemetry window. T-01 must retain source/time/freshness provenance. |
| `buildModelOutputsContext` | anomaly, forecast points, maintenance health | Some missing values default to zero/false. D-01 must distinguish absent data from measured zero and respect selected models. |
| `buildAASContext` | zone IDs and status labels | Dashboard summary, not an authoritative AAS shell/module tree. Do not infer moduleId from streamId. |
| `buildGraspRlArtifactsContext` | regime, anomaly/confidence, residual/threshold/DQI and policy-profile name | Reconstructed from insight fields, not necessarily a full persisted GRASP/RL artifact set. Confirm run references and artifact ownership. |

The outer App and GenAIAssistant each call `useDashboardData`; they do not share a single dashboard ref. W-05 identifies this baseline but does not refactor the existing assistant.

## 3. Two legacy request paths

### Agentic

`GenAIAssistant` → `useGenAi.explainViaAgentic / recommendViaAgentic / draftLogicViaAgentic` → `${VITE_API_BASE_URL}/api/agentic/*`. With the production base `/intelligence`, gateway aliases redirect `/intelligence/api/agentic/*` to `/intelligence/agentic/*`, which proxies to ws-c `/agentic/*`.

`services/ws-c-agentic-orchestration/app.py` validates the request and forwards to `backend/app/agentic_service.py` `AgenticService.handle_explain_request`, `handle_recommend_request`, `handle_draft_logic_request`. Tenant/machine/time/SKU/goals and `telemetry_data`, `model_outputs`, `aas_context`, `grasp_rl_artifacts` are preserved. Explain additionally accepts interaction/workflow/scope/evidence-plan fields. These calls use their own stores and orchestration; do not equate them with workbench execute.

| Module | Actual implementation used by AgenticService |
|---|---|
| Director | `rag/agentic_director.py`, `AgenticDirector`; the service also explicitly advances job stages. Initial source plan does not yet implement the target A/T/D/R/E contract. |
| Buckets | `rag/agentic_buckets.py`, `Job`, `JobScope`, `InMemoryBucketStore` |
| Booster | `rag/agentic_booster.py`, `PromptPackageBuilder`, `TelemetryCompressor`, `AASSlicingEngine`, `GRASPRLIntegrator`, `ConstraintBuilder` |
| Helpers | `rag/agentic_helpers.py`, `HelpersRegistry` |
| Helpers_Utils | `rag/agentic_helpers_utils.py`, `AgenticHelpersUtils` |
| Enforcement | `rag/agentic_enforcement.py`, `AgenticEnforcement`, called through `_run_enforcement` |
| StoryGame / answer | `rag/agentic_storygame.py`, `AgenticStoryGame`; service `_simulate_llm_*` / `_call_llm`, fallback/sanitization and final formatting. A class being instantiated does not prove its clarification method governs every route. |

### Legacy document RAG

`useGenAi.explain` → `${VITE_API_BASE_URL}/api/rag/query` → gateway alias `/intelligence/rag/query` → ws-b `/rag/query` → `_http_json(POST, /rag/retrieve)` → ws-d `RAGOrchestrator.process_request`.

ws-b accepts camelCase tenant/vCPPS-as-plantId, asset, stream, horizon, SKU, goals and time fields. It currently forwards only user, tenant, plant, asset IDs and role into ws-d `user_context`; the accepted stream/horizon/SKU/goals/time are dropped on this path. There is no vcpps_id field. L-01/DOC-03 must preserve the legacy external contract while securing real retrieval.

ws-d's seven modules are `director.py`, `helpers.py`, `helpers_utils.py`, `buckets.py`, `booster.py`, `enforcement.py`, `storygame.py`, coordinated in `rag_orchestrator.py`. Its repository is explicitly `MockMongoRepository`. The mock card schema does not provide the target tenant/vCPPS metadata. `/rag/retrieve` returns cards/prompt, not a cited LLM answer. ws-b maps cards into `mongo_evidence`, passes prompt text as explanation and returns empty telemetry/no injected AAS. This is not the same answer path as AgenticService.

## 4. Workbench baseline and U-01b changes

The Seed is mounted in ws-b `/rag/workbench`. `workbench_bindings/__init__.py` initially points DirectorPort to ws-d and still assigns DevelopmentBuckets/Booster/Enforcement/AnswerComposer. B-02 must replace these and the Seed execution route with the existing path selected in IR-01.

U-01b now uses the shared host session reader and saved workflow context; fields are read-only, context is not invented, policy editing is disabled, live failures remain errors, and switched/blocked contexts invalidate old evidence and inflight results. Replay keeps its stored scope without changing the host's selection. Site/plant/AAS values remain unavailable where the host has not provided an authoritative mapping. Full model/goals/run serialization to T/D adapters still belongs to W-05/IR-01 and B-02, not speculative request fields added here.

## 5. Local evidence

- `scripts/track1-regression/requests.json` and `golden.json`: 12 exact route snapshots, real ws-b/ws-c/ws-d code, synthetic contexts, MockMongoRepository, private LLM forced unavailable, outbound network prohibited. Test runtime/pins are in the adjacent requirements and README.
- Missing identity returns 401 and header/body tenant mismatch returns 403 with trusted-header mode enabled. These are wrapper-contract checks, not vCPPS membership or real OIDC isolation proof.
- Current manual question returns no document evidence. Missing-evidence Agentic requests and broad HITL can return Enforcement failures. The evidence-bearing explain returns the real service's fallback response.
- `frontend/tests/workbench.test.mjs`: context/session/step gating, stale response rejection, replay scope, disabled policy writes and live errors. Run with Node >=22.15: `node --import ./tests/register-typescript.mjs --test tests/workbench.test.mjs` from frontend.
- `npm run build` before and after U-01b: passed. Local WebKit component QA checked read-only context, blocked workflow controls and a forced 503 with gap/correlation text and no demo answer. The temporary QA harness was removed afterward. No runtime/production test or private LLM acceptance is implied.

## 6. Findings requiring follow-up

1. **C-01 historical finding, repaired locally on 25 October.** At the 24 October audit, HostIdentityAdapter reads headers with a fallback user instead of calling `/api/session`; HostContextAuthorizer queries the requested tenant's directory, does not compare it with a resolved session tenant, accepts directory names, and permits dependency failure unless `TAAIB_STRICT_CONTEXT_CHECK=true` (default false). The two REQUIRE_* defaults are also false. Frontend gating is not a backend security fix. Reconcile C-01 and test real identity/context isolation before binding confidential evidence or deployment; do not claim C-01 production acceptance from the plan's Done label.
2. Legacy retrieval uses placeholders and drops modeling scope. DOC-03/L-01 are required before returning real documents.
3. `ENABLE_GENAI_TOPIC_RESTRICTION=false` means the existing conditional HITL scope gate is skipped. Broad questions do not reliably trigger StoryGame clarification; B-03 must wire the agreed answer path.
4. Existing assistant `useGenAi.explain` still has offline cached output, and its `recommend` helper is simulated. U-01b removed fallback from Workbench only. Changing the assistant requires explicit regression review under the integration work.
5. Q-12 environment, Q-06 LLM, Q-05 document key and Q-07 ERP bindings are not established by this local run. Keep live acceptance open.

Follow-up: the [client requirements audit](client-requirements-audit.md) distinguishes this iteration’s frontend subset from end-to-end client acceptance and records the original composition defect and its subsequent local repair.

## 7. 25 October closeout evidence

The ws-b factory now binds existing `WsASecurity`, with both authorization requirements mandatory. 78 host-security tests pass, including 22 actual factory/router tests. The 12 offline golden responses still match. Actual local ws-b/ws-c/ws-d HTTP captures before/after the repair also match after generated IDs/times/durations are normalized; request-provided timestamps remain exact. These HTTP services use synthetic contexts, the existing mock R repository and an unavailable LLM, and do not prove client deployment or saved-run output integration. The final mounted-container check and environment provenance are indexed in [Sprint 1 closeout](closeout-status.md).
