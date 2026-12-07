# Checkpoint 02 Code Walkthrough

This document explains how the backend seed is intended to be read and integrated by Georgia Tech Team 6347.

## 1. Domain contracts — `domain/`

`models.py` is the shared vocabulary between the current seven-module agentic layer, five source adapters, replay store, and Vue UI.

Key contracts:

- `ContextSpine` — selected tenant/site/plant/vCPPS/AAS/time-window scope. It travels with every source request and every evidence object.
- `SourceAvailability` — configuration, health, eligibility, capabilities and lifecycle state.
- `SourceDecision` / `SourcePlan` — the Director's visible source-selection record. Checkpoint 02 adds `capability`, `parameters`, and `required` so a Director selection can become an executable source-services instruction without inventing another source-selection layer.
- `EvidenceEnvelope` — transport-neutral normalized evidence.
- `SourceTrace` — observable helper/API execution record. Raw request parameters are replaced by a SHA-256 hash.
- `PolicyDecision` and `GapRecord` — explicit governance and partial-evidence outcomes.
- `ReplayRecord` — the complete audit artifact.

## 2. Source registry — `core/source_registry.py`

The registry defines A/T/D/R/E as stable capability domains. It does not define concrete production endpoints.

Examples:

- AAS: `describe_context`, `resolve_asset`, `resolve_module`;
- Telemetry: `get_current_state`, `query_time_window`, `get_events`;
- DAI/GRASP: `diagnose_deviation`, `rank_constraints`, `evaluate_alternatives`;
- RAG: `search`, `get_card`, `get_by_asset`, `get_template`, `get_bp_ambp`;
- ERP: order, inventory, finance, quality, maintenance and customer context.

Students may extend the capability list after auditing current code. They should not add ad-hoc source logic to Vue components.

## 3. Adapter layer — `adapters/`

Each source has a named adapter class:

- `AASAdapter`
- `TelemetryAdapter`
- `DescriptiveAIAdapter`
- `RAGDocumentsAdapter`
- `ERPAdapter`

All inherit `ConfiguredSourceAdapter` and therefore share the same lifecycle, trace and evidence contract.

### Transport choices

`HttpJsonTransport` is for current internal/private APIs.

`CallableTransport` is for already-deployed Python helpers. This is important because Version 2 explicitly says to preserve the inherited Python service and not force new endpoints where direct helper reuse is cleaner.

`CompositeTransport` allows a source to use both styles while students migrate or wrap functions incrementally.

### Configuration-driven bindings

`CapabilityBinding` describes method, audited path/operation, query fields and timeout. No endpoint path is synthesized from a capability name.

This is deliberate: the deck states that endpoint names are behavioral contracts, not assumptions.

## 4. Normalization — `normalization/`

`FlexibleEvidenceNormalizer` understands several common JSON response shapes and maps them into the common evidence envelope. It preserves unknown source data under `structured_data`.

The source-specific normalizer classes currently set source identity and expected freshness class. After baseline audit, students should add exact field extraction for the real deployed schemas, especially:

- telemetry timestamps/tag identity;
- AAS shell/submodel references;
- DAI/GRASP model/optimizer identity;
- RAG card/source/page/bbox citation fields;
- ERP resource IDs, freshness and policy metadata.

## 5. Mechanical source policy — `services/policy.py`

This policy service exists at the adapter boundary to prevent obviously disallowed source calls and protected fields from entering downstream prompts.

It supports:

- source enable/disable;
- allowed roles;
- allowed capabilities;
- field-path redaction;
- maximum evidence age.

It does **not** replace the existing `Enforcement` module. Final semantic, safety, BP/AMBP and governed-answer decisions still belong to Enforcement.

## 6. Health/readiness — `services/health.py`

Health is evaluated for all five persistent source tiles. Each result carries registry metadata so the UI can display source class/evidence domain consistently.

A source may be:

- configured and healthy;
- configured but blocked by role/source policy;
- configured but unavailable;
- not yet bound to the deployed environment.

No fake green health response is produced for an unbound adapter.

## 7. Invocation manager — `services/invocation.py`

The manager is the execution side of the Director's plan.

It:

1. accepts `SourcePlan` from the existing Director;
2. applies mechanical access policy;
3. skips decisions marked unselected;
4. executes only selected, eligible source capabilities;
5. normalizes evidence;
6. records trace/status/gaps;
7. preserves partial failure instead of throwing away the full transaction.

The manager deliberately does not add sources that the Director failed to select.

## 8. Execution service — `services/execution.py`

This is the end-to-end workbench transaction coordinator.

Order:

`health -> Director -> invocation -> redaction/freshness -> Buckets -> Enforcement -> Booster -> answer path -> sufficiency -> replay`

Important points:

- If `DirectorPort` is absent, plan/execute fails with an explicit integration-not-ready condition.
- If Enforcement is absent, evidence can still be exercised for integration testing, but an error gap is recorded.
- If Booster is absent, a raw normalized packet is used only for development visibility and a warning gap is recorded.
- The answer is released only when both Enforcement and an answer composer are bound.

## 9. Existing-module bridges — `orchestration/bridges.py`

These are compatibility facades for current Python code. They accept synchronous or asynchronous functions and coerce dictionary results into the workbench Pydantic contracts.

They should be used only where the current function signatures are reasonably close. If the inherited service has a materially different contract, write a small explicit adapter rather than contorting production code around the seed.

## 10. Replay — `storage/`

`InMemoryAuditStore` is for local development.

`MongoAuditStore` uses an existing MongoDB deployment and persists complete replay records by correlation ID. It is optional so the seed imports cleanly before the student's deployed MongoDB details are known.

The workbench does not change the inherited RAG MongoDB knowledge-card system-of-record role. The replay collection is a separate audit concern.

## 11. API layer — `api/router.py`

The router is mountable under the current service.

Implemented contracts:

- `/status`
- `/sources/health`
- `/query/plan`
- `/query/execute`
- `/evidence/{correlationId}`
- `/sources/{source}/test`
- `/admin/policy`

A controlled source test can execute one read-oriented capability and returns only safe summary diagnostics such as evidence count, policy reason codes and gaps.

Admin policy mutation is disabled until an authorization bridge is supplied.

## 12. Local development stubs — `development/`

The deterministic `DevelopmentDirector` and related stubs exist only to run the seed before current modules are bound. They are intentionally obvious and marked development-only.

They should never be confused with the production seven-module implementation.

## 13. Frontend contracts updated in CP02

Checkpoint 02 updates Vue/TypeScript types and the API client to match the new backend fields, including policy profiles, status, plan preview, replay, source tests and admin policy calls.

The complete visual implementation of the approved 3D mockup is Checkpoint 03.
