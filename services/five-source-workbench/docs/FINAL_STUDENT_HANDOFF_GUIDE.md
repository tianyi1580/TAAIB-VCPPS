# Final Student Handoff Guide — TAAIB – vCPPS Five-Source Adapter Workbench

## 1. Purpose of this seed

This repository is intentionally a **development seed and compatibility overlay**, not a replacement deployment. Its job is to materially accelerate Georgia Tech Team 6347 while preserving the currently deployed TAAIB Intelligence Layer, including the prior team's Python RAG/orchestration service and the existing seven-module Agentic architecture.

The finished student implementation should make the five-source evidence path **enterprise-grade, observable, governable and replayable** across:

- **A — AAS** — semantic asset identity and the selected-vCPPS context spine;
- **T — Telemetry** — live/event/time-series operating evidence;
- **D — Descriptive AI + GRASP** — behavior, diagnosis, optimization and scenario evidence;
- **R — RAG Documents** — governed manuals, SOPs, specifications and citations;
- **E — ERP APIs** — Business Operating Reality.

The seed deliberately does not create a second intelligence architecture. The current Director remains the source-selection authority. Buckets, Booster, Helpers/Helpers_Utils, Enforcement and StoryGame/answer composition remain authoritative in their existing roles.

## 2. Start here — do not start by copying code

Before merging any file, complete `docs/BASELINE_AUDIT_CHECKLIST.md` against the actual deployed repository. The Version 2 deck and this seed intentionally treat endpoint/function names as **behavioral contracts**, not assumptions about what the previous team named things.

The minimum baseline map should record:

1. current Python app entry point and router composition;
2. actual Director class/function and input/output shape;
3. actual Buckets/evidence-session behavior;
4. actual Booster/prompt packet behavior;
5. actual Helpers and Helpers_Utils functions;
6. actual Enforcement/gatekeeper behavior;
7. StoryGame/answer generation path;
8. current MongoDB knowledge-card collections and indexes;
9. current Qdrant collection(s), payload filters and vector dimension;
10. current local embedding endpoint/function/model;
11. AAS access path;
12. Telemetry access path;
13. Descriptive AI/GRASP access path;
14. ERP Source 5 contracts and tenancy mapping;
15. current Vue route tree, app shell, auth/session store and selected-vCPPS state owner.

Only after this map exists should the team choose which seed components are imported directly, wrapped, renamed or adapted.

## 3. Recommended integration order

### Phase A — establish contracts without changing runtime behavior

1. Copy the backend `taaib_workbench/domain`, `core`, `orchestration/ports.py`, and adapter contracts into an isolated branch/module.
2. Map existing objects to the ports in `orchestration/ports.py`.
3. Use `orchestration/bridges.py` only where a compatibility wrapper is needed.
4. Do not modify production Director decisions yet.
5. Run the current application regression suite before and after the import.

Expected result: no production behavior change; only compatibility types/ports exist.

### Phase B — bind the five evidence sources

For each A/T/D/R/E source:

1. identify its actual deployed callable/API;
2. map a source capability to that existing function/route;
3. decide whether the source should use an in-process callable transport, internal HTTP transport, or a composite transport;
4. preserve selected-vCPPS/AAS context in every invocation;
5. normalize the response into `EvidenceEnvelope`;
6. capture source trace and freshness;
7. validate policy/redaction before Booster input;
8. add a controlled source-readiness test.

**Do not invent a new route simply because the seed contains an example binding.** Prefer a compatibility wrapper around the actual deployed function if that reduces regression risk.

### Phase C — connect the existing seven modules

Bind in this order:

1. **DirectorPort** — required before deployed query planning/execution;
2. **BucketsPort** — retain evidence handles and avoid unnecessary re-retrieval;
3. **BoosterPort** — package only normalized, permitted evidence;
4. **EnforcementPort** — remain the semantic/safety authority;
5. **AnswerComposerPort** — connect the current StoryGame/answer path.

The workbench's source policy layer is **mechanical governance** (eligibility, role/capability policy, freshness and redaction). It does not replace Enforcement's semantic and industrial-safety responsibilities.

### Phase D — bind host identity and selected-vCPPS authorization

Production integrations should bind both:

- `IdentityPort` — resolve trusted actor identity from the host application's existing authenticated request/session;
- `ContextAuthorizerPort` — enforce tenant/site/plant/vCPPS access using the host platform's existing tenancy/authorization service.

Then construct settings with:

```text
TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY=true
TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER=true
```

Do not trust `actor` values supplied by the browser once host identity is bound. The router automatically replaces the compatibility/body actor with the actor returned by `IdentityPort`.

See `examples/host_identity_and_tenancy_binding.py`.

### Phase E — mount, do not replace

Use `mount_workbench()` to include the router in the **existing FastAPI application**. Do not replace:

- app startup;
- database migration behavior;
- identity/login behavior;
- tenancy middleware;
- deployment packaging;
- environment naming;
- reverse-proxy configuration.

The intended API boundary remains `/api/intelligence` by default, but use the current application's route conventions if needed.

### Phase F — graft the Vue module into the current Intelligence Layer

Mount `FiveSourceWorkbench.vue` inside the existing app shell. Reuse the deployed:

- router;
- authenticated session/claims;
- tenant selector;
- selected site/plant/vCPPS state;
- AAS selection state;
- global typography/theme if required;
- API client/interceptors;
- error telemetry.

Do **not** introduce a second SPA, router, login screen, token store, navigation shell or tenant store.

`frontend/src/modules/five-source-workbench/integration/module.ts` is intentionally framework-neutral so students can wire the module to the route/menu system already in use.

## 4. Five-source source capability philosophy

The source layer should expose **capabilities**, not database/vendor implementation details. Examples in the seed include:

### AAS

- `resolve_asset`
- `resolve_module`
- `resolve_submodule`
- `describe_context`

### Telemetry

- `get_current_state`
- `query_time_window`
- `get_events`
- `get_kpi_window`

### Descriptive AI + GRASP

- `describe_behavior`
- `diagnose_deviation`
- `rank_constraints`
- `evaluate_alternatives`

### RAG Documents

- `search`
- `get_card`
- `get_by_asset`
- `get_template`
- `get_bp_ambp`

### ERP

- `get_order_context`
- `get_inventory_context`
- `get_financial_context`
- `get_quality_context`
- `get_maintenance_context`
- `get_customer_context`

These are **seed capability names**, not a demand to rename deployed functions. Map existing functions to these contracts or adapt the contract to the existing code if doing so preserves behavior and supportability.

## 5. Evidence-plane safety boundary

The Five-Source Adapter Workbench is a **read/evidence plane**. The source-binding factory rejects HTTP `PUT`, `PATCH` and `DELETE` capability bindings. `POST` remains permitted because search, analytics and retrieval services commonly use read-semantic POST requests.

This seed does not provide source capabilities such as:

- write PLC value;
- change motor speed;
- start/stop equipment;
- change recipe/setpoint;
- release a quality hold;
- change an ERP order;
- execute a recommendation.

Those belong in a separately governed future agency/action plane with propose → simulate → authorize → execute → verify → rollback semantics.

The one intentional mutating workbench API is **Admin Governance policy configuration**. It is not a plant/ERP write and remains disabled unless an `AdminAuthorizerPort` is explicitly bound.

## 6. Secrets and source authentication

Never place bearer tokens, cookies, API keys or other credentials in `TAAIB_SOURCE_STATIC_HEADERS_JSON`. The adapter factory rejects common secret-bearing header names.

If a source requires a credential:

1. obtain it through the existing approved platform secret/token service;
2. inject it at request time with `DynamicHeaderTransport` or the host's equivalent transport/interceptor;
3. never persist it in trace/evidence/audit records;
4. never return it to Vue.

See `examples/dynamic_credential_transport_example.py`.

## 7. UI/UX implementation map

The approved mockup is stored at:

`docs/assets/five-source-adapter-workbench-ui-mockup.png`

The implemented workbench is intentionally decomposed so teams can adopt or restyle individual pieces without rewriting logic:

- `ContextHeader.vue` — Tenant/Site/Plant/vCPPS/AAS/Time Window;
- `SourceStatusGrid.vue` / `SourceTile.vue` — A/T/D/R/E lifecycle state;
- `OrchestrationFlow.vue` — Question → Director → Helpers → Gatekeeper → Answer;
- `WhySourcesPanel.vue` — selected/skipped reason codes and concise rationale;
- `ExecutionTraceTimeline.vue` — calls, status, latency and freshness;
- `EvidenceInspector.vue` — normalized evidence, citations, redaction and source references;
- `SourceDecisionTable.vue` — auditable source selection record;
- `ReplayAuditPanel.vue` — correlation replay and evidence exports;
- `SourceReadinessPanel.vue` — controlled source tests;
- `PolicyAdminPanel.vue` — policy view/edit surface;
- `AnswerEvidencePanel.vue` / `GapPolicyPanel.vue` — grounded answer, gaps and policy state;
- `ModeTabs.vue` — Operator / Developer / Admin / Evidence modes.

The UI must render structured rationale and evidence state. It must **not expose hidden LLM chain-of-thought**.

## 8. Required source lifecycle

The workbench distinguishes:

`AVAILABLE → ELIGIBLE → SELECTED → INVOKED → RETURNED → CONTRIBUTED`

Additional visible states include:

- READY;
- USED;
- SKIPPED;
- BLOCKED;
- UNAVAILABLE;
- NO DATA / PARTIAL as appropriate.

A skipped source is not a failure. A required source that is blocked, unavailable, stale or returns no evidence must create a visible gap.

## 9. Regression and acceptance strategy

### Local deterministic mode

Use the CP04 harness before source integration is complete:

```bash
cd backend
PYTHONPATH=src python scripts/run_question_matrix.py --mode fixture --out-dir regression-output
PYTHONPATH=src python scripts/run_failure_permutations.py --out-dir regression-output
```

### Representative execute paths

Run at minimum:

- Q001 — A+R manual/procedure lookup;
- Q006 — A+T current-state condition;
- Q093 — A+T+D+R root cause;
- Q010 — A+T+D+E business consequence;
- Q099 — A+T+D+R+E high-stakes approval.

### Deployed-HTTP mode

After mounting the workbench in a controlled deployed environment, run the same matrix against the existing application. Obtain authentication through the current approved flow; never place bearer tokens on the command line or in repository files.

A mismatch with the matrix is not automatically a defect. Review the deployed Director's structured rationale. Fix genuine defects or record a narrow reviewed waiver for an intentional contextual difference.

## 10. Definition of done for Team 6347

The student implementation is not done because a chatbot produces an answer. It is done when reviewers can prove, for a selected vCPPS:

1. the correct tenant/site/plant/vCPPS/AAS context was applied;
2. the existing Director selected or skipped every relevant A/T/D/R/E source with structured reason codes;
3. policies and freshness requirements were evaluated;
4. helpers invoked only configured source capabilities;
5. normalized evidence retained provenance and citations;
6. blocked/unavailable/no-data/stale sources created visible gaps;
7. Booster received a bounded evidence packet;
8. Enforcement governed the answer;
9. the UI showed selected, skipped, blocked and unavailable sources accurately;
10. the complete source plan, trace, evidence, gaps, policy state and answer can be replayed by correlation ID;
11. the 100-question regression baseline is reproducible;
12. no cross-vCPPS leakage or secret exposure is observed;
13. no source/plant write capability has been introduced through this evidence workbench;
14. current deployed application behavior outside the workbench remains regression-clean.

## 11. Recommended ownership split

For a four-student technical team, a practical division is:

- **Student A — existing-service audit + seven-module bindings**;
- **Student B — AAS/Telemetry/DAI adapters + normalization/health**;
- **Student C — RAG/ERP adapters + policy/replay/security integration**;
- **Student D — Vue UI/UX + regression/demo integration**.

Every student should still understand the common contracts and the selected-vCPPS context spine so the subsystem does not fragment into five unrelated integrations.

## 12. Final caution

Do not optimize for making the seed run unchanged. Optimize for **preserving the deployed TAAIB architecture while adopting the reusable contracts, observability, evidence, governance and UI patterns that improve it**.
