# TAAIB-vCPPS repository instructions

## Purpose and source of truth

This repository contains the TAAIB-vCPPS platform and its Intelligence Layer. Treat repository documentation and code as separate kinds of evidence: a documented design is not proof of deployed behavior.

Read the relevant material before changing code:

1. [`docs/README.md`](docs/README.md) is the platform documentation index.
2. Use the matching platform specification: [`docs/architecture.md`](docs/architecture.md), [`docs/data-model.md`](docs/data-model.md), [`docs/api.md`](docs/api.md), [`docs/security.md`](docs/security.md), [`docs/project-specific.md`](docs/project-specific.md), and the UI specifications in [`docs/design/`](docs/design/).
3. For RAG Track 1 work, read every file in [`docs/rag-track1/`](docs/rag-track1/). The `client-plan.md` (31 October revision) and `delivery-plan.md` define the current scope; their decisions supersede the 11 October plan. Its RAG-specific decisions take precedence over general platform documentation. Distinguish target contracts from implemented/deployed behaviour.
4. Inspect the actual route, service, schema, deployment configuration, and tests affected by the task. If documentation and code disagree, report the conflict and stop for team direction rather than silently choosing one.

The RAG Track 1 documents are a draft until their listed open questions are resolved. This does not prohibit work that is independent of an unresolved question: use local fixtures, fakes, or reversible configuration where the specification permits, and record the assumption. Do not connect to live client systems, deploy a dependent service, activate a policy, or present a draft interface, access path, or deployment assumption as client-approved until the required question is resolved.

## Core constraints

- Preserve existing application routes, authentication, subscription, dashboard, AAS, and agentic flows unless the task explicitly changes them. Prefer additive, backward-compatible changes.
- Keep tenancy and selected-vCPPS context server-authoritative. Never trust tenant, actor, or access scope supplied by a browser without resolving identity and authorizing the selected vCPPS.
- Fail closed when identity or context authorization cannot be verified. Missing scope must yield a clear blocked or no-data state, never an unscoped result.
- Treat AI output as advisory and evidence-grounded. Do not add direct plant-control behavior.
- Keep secrets, API keys, tokens, customer records, and protected payloads out of source, commits, fixtures, browser storage, logs, and documentation. Use the repository's server-side configuration and secret mechanisms.
- Do not expose internal service endpoints, databases, or administrative interfaces through a public gateway without an approved design change.
- Do not weaken existing role checks, tenant isolation, subscription gates, or network restrictions to simplify local testing.

## RAG Track 1 rules

For work under `docs/rag-track1/`:

- Preserve legacy `/intelligence/rag/query` compatibility while applying required authorization before it can return real document evidence.
- Keep the workbench boundary in `ws-b`. W-05 maps both existing seven-module paths and records regression baselines. The Seed code set is used end to end, and Tiemac's clarification of 31 Oct directs B-02/B-03 to bind or wrap the modules on the existing Agentic path (diagram label ws-c, pending runtime verification in V-01) from the Seed execution service's ports, replacing only the development stubs. ws-d serves R retrieval and owns none of Buckets, Booster or Enforcement. Do not clone modules, create a competing Director or a shortcut answer path, or merge the two implementations without the agreed task.
- Verify first, bind second, prove no regression. Reuse or extend approved infrastructure; a new database or container needs a documented gap and Tiemac's review. `plant_knowledge` and other default names are working names, not approved. Do not provision or write data on a shared environment before V-02 records the verified topology with Marek.
- Reuse session-owned tenant identity and Guided Workflow Steps 1-7 context. U-01b removes editable/hard-coded scope and automatic live-to-demo fallbacks. T-01 and D-01 consume the selected telemetry/model/GRASP outputs; A/T/D/R/E are all MVP scope.
- E-01/E-02 require ERP contract 1.1 / ERP 8.5.2, server-owned deployment binding/credentials, allowed-resource and freshness/realityClass checks, and correlation-linked rag-audit. Label simulators/recorded evidence and retain live acceptance gaps.
- DEP-01 updates the root compose actually deployed by CI, explicitly enables/checks host identity, context authorization and TLS verification, and follows L-01 authorization of real legacy retrieval. Do not equate current defaults or fixture tests with production readiness.
- Apply required tenant and `vcpps_id` filters before retrieval scoring, then re-check scope against MongoDB before returning evidence.
- MongoDB is the document/evidence system of record; Qdrant is an index. Retrieval must only return active, approved, in-scope content.
- Preserve document provenance, version, page/location citation data, correlation IDs, source-plan reason codes, gaps, and replay authorization.
- A source that is unavailable or not bound must be visible as a gap. Never fabricate a successful source result, citation, KPI, or answer.

## Workflow for nontrivial tasks

1. State the task goal, relevant specification, affected services/routes/data, security boundary, and acceptance criteria.
2. Trace the current behavior through the actual code and deployment configuration. Record uncertainties and incompatibilities.
3. Propose the smallest design that satisfies the task and preserves compatibility. For a planning task, stop before implementation when requested.
4. Implement only after the design/plan is approved when approval is required.
5. Review the diff for unintended changes, secret exposure, scope bypasses, and compatibility regressions.
6. Verify both the intended behavior and relevant failure cases. Report commands, outcomes, and remaining limitations.

When a requirement, security policy, service contract, deployment target, or authority is unclear, do not guess. Identify the specific question, the affected behavior, and the decision needed from the team or client.

## Verification expectations

Run the narrowest relevant checks first, then the broader checks affected by the change. Follow the commands and acceptance criteria in the applicable documentation; common RAG Track 1 expectations include:

- Python unit and contract tests for changed backend/service code.
- `npm run build` in `frontend/` for frontend changes.
- Integration checks for service boundaries and data stores when the required local environment is available.
- Tenant/vCPPS isolation tests, missing-scope tests, no-data tests, dependency-down behavior, and regression checks for touched existing flows.
- For document retrieval, verify citations, approval/lifecycle filtering, correlation/replay behavior, and cross-tenant/cross-vCPPS leakage prevention.

Do not claim a deployment, integration, or runtime test passed unless it was actually run against the stated environment. Label mocks, fixtures, and fallback data clearly.

## Repository hygiene

- Keep changes focused; do not reformat or modify unrelated files.
- Do not commit, push, change remotes, deploy, or modify external systems unless explicitly instructed.
- Never use destructive Git operations that discard work without explicit approval.
- Update the relevant in-repository specification, test, or runbook when an approved implementation changes a documented contract or operational behavior.
