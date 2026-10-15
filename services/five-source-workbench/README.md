# TAAIB – vCPPS Five-Source Adapter Workbench — Development Seed

This repository is a **development seed**, not a replacement deployment. It is designed to be grafted into the currently deployed TAAIB Intelligence Layer after Georgia Tech Team 6347 audits the actual Python/Vue implementation.

## Architectural intent

The Five-Source Adapter Workbench is enterprise connective tissue **inside the existing seven-module Agentic Intelligence layer**. It standardizes access, context propagation, evidence, policy outcomes, observability and replay across:

- **A — AAS**: semantic asset identity and selected-vCPPS context spine
- **T — Telemetry**: live/event/time-series evidence
- **D — Descriptive AI + GRASP**: analytics, diagnosis and optimization evidence
- **R — RAG Documents**: governed manuals, SOPs, specifications and citations
- **E — ERP APIs**: Business Operating Reality

The workbench must **not create a second Director**. The existing Director remains authoritative for source selection. The workbench exposes and executes the Director's source plan, normalizes evidence, records trace data, and renders the result in Vue.

## Preserve-first integration principle

The code is deliberately built as an **overlay / compatibility facade**:

1. Audit the currently deployed service.
2. Bind the provided ports to existing Director, Buckets, Booster, Helpers/Helpers_Utils, Enforcement and answer/StoryGame functions.
3. Bind each source adapter to the actual deployed AAS, telemetry, DAI/GRASP, RAG and ERP routes/functions.
4. Mount the router into the existing Python service rather than replacing its startup, migration, identity, tenancy, packaging or deployment path.
5. Mount the Vue module into the existing Intelligence Layer route tree rather than replacing the front end.

## Checkpoint status

### Checkpoint 01 — Foundation and contracts — complete

- common domain/API contracts;
- source registry and context spine;
- adapter interfaces;
- seven-module integration ports;
- mountable API and Vue foundations.

### Checkpoint 02 — Backend source services — complete

- concrete modular AAS, Telemetry, Descriptive AI/GRASP, RAG Documents and ERP adapter classes;
- HTTP, in-process callable and composite source transports;
- configuration-driven capability bindings with **no assumed production endpoint names**;
- normalized `EvidenceEnvelope` records and source traces;
- source health/readiness service;
- Director-plan invocation manager with selected/skipped/blocked/unavailable/no-data lifecycle;
- role/capability/source policy, field redaction and freshness rejection;
- explicit partial-evidence/gap handling;
- common evidence sufficiency indicator;
- plan, execute, health, source-test, replay and admin-policy APIs;
- MongoDB replay store plus in-memory development store;
- compatibility bridges for current Director/Buckets/Booster/Enforcement/answer functions;
- local-only deterministic development stubs;
- 15 passing Python tests.

### Checkpoint 03 — Full Vue UI/UX — complete

- complete embeddable `FiveSourceWorkbench.vue` root module;
- selected Tenant/Site/Plant/vCPPS/AAS/Time Window context header;
- five persistent A/T/D/R/E source tiles with lifecycle state;
- Question + Intent → Director → Helpers → Gatekeeper → Answer orchestration visualization;
- Why These Sources structured rationale;
- grounded Answer + Evidence and Policy + Gaps surfaces;
- execution trace with latency/freshness/status;
- normalized Evidence Inspector with citations and source filtering;
- Source Selection Decision Record;
- correlation replay plus trace/evidence/decision/complete JSON export;
- Admin Source Readiness controlled tests;
- Admin Governance policy editor (mutation disabled by default);
- Operator Transparency, Developer Trace, Admin Governance and Evidence Export modes;
- optional Plant Operating Reality / Business Operating Reality context rail;
- responsive enterprise visual system modeled on the approved mockup;
- deterministic local `DemoWorkbenchApi` + demo host for UI work before live bindings;
- framework-neutral module descriptor for existing route/menu integration;
- strict extracted-TypeScript validation and static security/integration validation.

The production module deliberately does **not** recreate the application's global navigation/authentication shell. Those remain inherited from the deployed Intelligence Layer.

### Checkpoint 04 — Standardization Matrix & Regression Toolkit — complete

- exact Q001–Q100 Version 2 matrix extracted into machine-readable JSON;
- strict completeness/order/profile validation;
- deterministic `MatrixFixtureDirector` for harness-only testing, never production routing;
- deterministic A/T/D/R/E simulators for success, unavailable, error, no-data, stale and slow behaviors;
- source-policy permutations for blocked sources, freshness rejection and field redaction;
- all-five-source source-plan assertions and explicit documented-waiver mechanism for intentional deployed-Director deviations;
- plan-only and execute-mode matrix runner;
- deployed HTTP acceptance client that calls the existing mounted API without replacing its Director;
- JSON, CSV, Markdown and JUnit report generation with CI-friendly exit codes;
- failure-permutation catalog for Telemetry unavailable, DAI/GRASP error, RAG no-data, ERP blocked/stale/redacted and RAG stale;
- five representative production-demo fixtures matching manual lookup, current condition, root cause, business consequence and high-stakes approval;
- frontend demo fixture catalog using the same representative source profiles;
- CP04 CI/deployed-validation, data-dictionary and regression integration guides;
- backend suite expanded to 22 passing tests.

The matrix remains a **test/training baseline**, not hard-coded production source-selection logic. The deployed Director remains authoritative and differences must be reason-coded, reviewed and either corrected or explicitly waived.

### Checkpoint 05 — Final reconciliation, hardening and release — complete

- final package versions normalized to `1.0.0` / `seed-v1.0.0`;
- host `IdentityPort` and `ContextAuthorizerPort` production integration hooks;
- optional fail-closed identity/context settings;
- selected-vCPPS authorization applied to plan, execute, health, source-test and replay;
- evidence-plane source-method boundary blocks PUT/PATCH/DELETE source bindings;
- static secret-bearing source headers are rejected;
- request-scoped `DynamicHeaderTransport` added for host-managed short-lived credentials;
- admin policy list/update both require explicit platform admin authorization;
- integration smoke test, security/hygiene audit and final validation script;
- final student handoff, security boundary, traceability and known-limitations guides;
- backend suite expanded to 28 passing tests;
- full Q001-Q100 regression 100/100 PASS;
- five representative execute paths 5/5 PASS;
- seven failure/partial-evidence permutations 7/7 PASS;
- Python wheel build/install/import smoke PASS;
- complete release manifest/checksums and final ZIP.

## Final release usage

Start with `docs/FINAL_STUDENT_HANDOFF_GUIDE.md`. It provides the recommended preserve-first integration sequence from deployed-code audit through source binding, seven-module binding, host identity/tenancy integration, Vue grafting, regression, and definition of done.

Then use:

- `docs/BASELINE_AUDIT_CHECKLIST.md` — inventory the actual deployed implementation before editing;
- `docs/CP02_BACKEND_INTEGRATION_GUIDE.md` — backend source/adaptor integration details;
- `docs/CP03_UI_UX_INTEGRATION_GUIDE.md` — full UI/UX grafting guidance;
- `docs/CP04_MATRIX_REGRESSION_GUIDE.md` — Q001–Q100 regression and acceptance;
- `docs/CP05_SECURITY_AND_PRODUCTION_BOUNDARIES.md` — final security/read-write/identity boundaries;
- `docs/V2_DECK_TO_CODE_TRACEABILITY.md` — requirement-to-code map;
- `docs/KNOWN_LIMITATIONS_AND_FINISHING_WORK.md` — remaining integration work that cannot be safely assumed by the seed;
- `VALIDATION_CP05_FINAL.txt` — final executed validation evidence.
- `scripts/verify_release_manifest.py` — verify packaged release files against the SHA-256 manifest after extraction.

The complete repository is a **material development seed**. It should be adapted into the deployed TAAIB repository, not deployed as a parallel replacement application.
