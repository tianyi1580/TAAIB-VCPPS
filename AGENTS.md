# TAAIB-vCPPS repository instructions

## Purpose and source of truth

This repository contains the TAAIB-vCPPS platform and its Intelligence Layer (including the Five-Source Workbench shipped in RAG Track 1 on `main` `954c7b3`, merged 7 December 2026 via MR !71). Treat repository documentation and code as separate kinds of evidence: a documented design is not proof of deployed behavior.

Read the relevant material before changing code:

1. [`docs/README.md`](docs/README.md) is the platform documentation index.
2. Use the matching platform specification: [`docs/architecture.md`](docs/architecture.md), [`docs/data-model.md`](docs/data-model.md), [`docs/api.md`](docs/api.md), [`docs/security.md`](docs/security.md), [`docs/project-specific.md`](docs/project-specific.md), and the UI specifications in [`docs/design/`](docs/design/).
3. For RAG Track 1 / Five-Source Workbench work, start with the final handoff package in [`docs/rag-track1/final-handoff/`](docs/rag-track1/final-handoff/):
   - [`IMPLEMENTATION_MEMO.md`](docs/rag-track1/final-handoff/IMPLEMENTATION_MEMO.md) (deployed architecture, service boundaries, and APIs)
   - [`DEVELOPER_NOTES.md`](docs/rag-track1/final-handoff/DEVELOPER_NOTES.md) (code map, runtime settings, and local/CI test commands)
   - [`KNOWN_LIMITATIONS.md`](docs/rag-track1/final-handoff/KNOWN_LIMITATIONS.md) (open operational items, next steps, and client decision register)
   - [`ACCEPTANCE_EVIDENCE.md`](docs/rag-track1/final-handoff/ACCEPTANCE_EVIDENCE.md) and [`DEMO_PATH.md`](docs/rag-track1/final-handoff/DEMO_PATH.md)
   - Historical sprint history and requirement traces remain in [`docs/rag-track1/delivery-plan.md`](docs/rag-track1/delivery-plan.md) and [`docs/rag-track1/client-plan.md`](docs/rag-track1/client-plan.md).
4. Inspect the actual route, service, schema, deployment configuration, and tests affected by the task. If documentation and code disagree, report the conflict and stop for team direction rather than silently choosing one.

## Current system architecture & runtime state (`main` `954c7b3`)

- **Request path:** Intelligence UI (`frontend/src/modules/five-source-workbench/`, mounted in `frontend/src/App.vue`) → `intelligence/gateway` (`/intelligence/rag/`, 300 s timeout) → `ws-b` (`services/ws-b-knowledge-rag/workbench_bindings/`, public Seed router) → `ws-a` (`backend/`, session identity, vCPPS membership, saved run context, `evidenceOnly=true` dashboard/KPIs, document approvals) and private `/internal/workbench/*` on `ws-c` (`services/ws-c-agentic-orchestration` + `backend/app/rag/agentic_*.py`).
- **Single seven-module path:** `ws-c` `AgenticService` runs the canonical seven modules (`AgenticDirector`, `Helpers`, `Buckets`, `Booster`, `Enforcement`, `StoryGame`) via the Seed ports (`services/five-source-workbench/src/taaib_workbench/`). `ws-d` (`services/ws-d-knowledge-rag/`) serves document retrieval (`R`) only and owns none of Buckets, Booster, or Enforcement. Do not clone modules, create a competing Director, or add a shortcut answer path.
- **Production vs. local topology:**
  - **Active in production:** Sources `A` (AAS plant hierarchy v2 & vCPPS context), `T` (TimescaleDB telemetry for the saved run window), and `D` (read-only `SavedRunDescriptiveAdapter` with `evidenceOnly=true` + TimescaleDB/MongoDB `vcpps_states` throughput KPI).
  - **Built and verified locally, switched off in production:** Source `R` (`ws-d` runs with `RAG_REPOSITORY=mock` in production; `services/rag-ingest`, `services/embeddings`, `services/rag-ocr`, Qdrant, and the proposed knowledge database in `scripts/track1-review/compose.proposed.yml` and `bootstrap-knowledge.js` wait for platform approval).
  - **Built and contract-tested, disabled by client decision (4 Dec 2026):** Source `E` (ERP Contract 1.1 adapter in `erp_source5.py`) stays `TAAIB_ERP_ENABLED=false`; ERP-dependent queries fail closed with `SOURCE_UNAVAILABLE` and zero LLM calls.
  - **Persistence & models:** Production replay and evidence handles stay in service memory (24 h TTL; 90-day Mongo store implemented behind `TAAIB_WORKBENCH_AUDIT_STORE=mongo` once a knowledge DB is approved). Validated `.pkl` Descriptive AI artifacts are not yet mounted at `/app/models/live/`; unmounted Anomaly/PdM/GRASP report `unavailable`, and live-fitted forecasts report `runtime_trained_baseline` (offline trainer: `scripts/train_descriptive_models.py`).
- **Existing routes preserved:** Legacy `/intelligence/rag/query` (authorized against host context) and `/agentic/*` remain intact and covered by the 12-case golden regression suite (`scripts/track1-regression/run.py`).

## Core constraints

- Preserve existing application routes, authentication, subscription, dashboard, AAS, and agentic flows unless the task explicitly changes them. Prefer additive, backward-compatible changes.
- Keep tenancy and selected-vCPPS context server-authoritative. Never trust tenant, actor, or role claims supplied by a browser; resolve identity and authorize `vcpps_id` membership via `WsASecurity` on both `ws-b` and `ws-c`.
- Fail closed when identity, context authorization, or required evidence cannot be verified. Missing scope, missing models, empty time windows, or unavailable sources must yield an explicit blocked, `no_data`, or `unavailable` state—never a fabricated `0`, unscoped result, or uncited answer.
- Keep the evidence plane strictly read-only: reject `PUT`, `PATCH`, and `DELETE` on source bindings, keep `SavedRunDescriptiveAdapter` on `evidenceOnly=true`, and treat all AI output as advisory (no direct plant control or approval sign-off). The only permitted writes are Tenant Admin document approvals through the platform API as the signed-in user and (when ERP is enabled) ERP audit/usage callbacks.
- Keep secrets, API keys, tokens, customer records, and protected payloads out of source, commits, fixtures, browser storage, logs, evidence envelopes, traces, replay records, and documentation. Static credential headers on source configs are rejected; inject credentials at request time and verify TLS without insecure retries.
- Do not expose internal service endpoints (`/internal/workbench/*`), databases, or administrative interfaces through the public gateway without an approved design change.
- Keep Workbench storage separate from the platform `vcpps` database. Do not add new databases, containers, or root `docker-compose.yml` services without explicit platform approval.
- Do not weaken existing role checks, tenant isolation, subscription gates, or network restrictions to simplify local testing.

## RAG & Workbench implementation rules

- **Deterministic source routing:** Maintain `AgenticDirector.plan_sources` (`backend/app/rag/agentic_director.py` + `workbench_director_rules.json`) with word-boundary rules and explicit skip reason codes; keep 100/100 agreement on Tiemac's question matrix (`scripts/track1-review/run_director_matrix.py`, zero waivers in `selection_waivers.json`).
- **Evidence budgeting & grounding:** Keep Booster packets bounded (`WORKBENCH_EVIDENCE_TOKEN_BUDGET=16384`, `WORKBENCH_EVIDENCE_BYTE_BUDGET=65536`) to fit the LLM's 32,768-token context and 4,096-token reply limits; run pre-LLM Enforcement so unanswerable/unbound queries make zero LLM calls; require every released sentence in StoryGame to be backed by permitted, scope-checked citations.
- **Document retrieval (`R`) & governance:** Apply mandatory `tenant_id` and `vcpps_id` filters before Qdrant vector scoring, then re-verify active/approved status against MongoDB (the system of record; Qdrant is only an index). Preserve AAS shell/submodel/slot provenance, version, hash, page/location citation metadata, and Tenant Admin approval/withdrawal syncing (withdrawals must remove search visibility even if Qdrant fails). Keep ERP-origin documents isolated from legacy `/rag/query`.
- **Descriptive AI (`D`) & KPIs (`US3`):** Preserve honest provenance badges (`validated_model_artifact` vs `runtime_trained_baseline` vs `unavailable`), 24 h freshness checks, unit/window/source/timestamp KPI metadata, empty-window `"No data"` guards, and zero `HuberRegressor` `ConvergenceWarning`s across target scales.
- **Startup security switches:** Keep `assert_production_security_switches` intact in `services/ws-b-knowledge-rag/workbench_bindings/__init__.py` (when `TAAIB_WORKBENCH_ENVIRONMENT=production`, `ws-b` fails closed unless host identity, context authorizer, and TLS verification are all `true`).

## Workflow for nontrivial tasks

1. State the task goal, relevant specification, affected services/routes/data, security boundary, and acceptance criteria.
2. Trace current behavior through actual code and deployment configuration. Record uncertainties and incompatibilities.
3. Propose the smallest design that satisfies the task and preserves compatibility. Stop before implementation when planning/approval is requested.
4. Review the diff for unintended changes, secret exposure, scope bypasses, and compatibility regressions.
5. Verify both happy paths and failure/isolation cases. Report exact commands, outcomes, and remaining limitations.

When a requirement, security policy, service contract, deployment target, or authority is unclear, do not guess—identify the question, affected behavior, and decision needed.

## Verification expectations & CI conventions

Run the narrowest relevant checks first, then the broader affected suites. Use `PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 RUN_COMPUTE_EXECUTOR=thread` for Python backend/workbench tests (separate virtualenvs for `ws-d` vs. workbench because dependency pins differ):

- **Backend & Descriptive AI:** `pytest backend/tests -o asyncio_mode=auto -W error::sklearn.exceptions.ConvergenceWarning`
- **Workbench, `ws-b`, & Track 1 review tests:** `pytest services/five-source-workbench/tests services/ws-b-knowledge-rag/tests scripts/track1-review/tests --import-mode=importlib -o asyncio_mode=auto`
- **Isolated `ws-d`, `rag-ingest`, & `embeddings` tests:** run each service's test suite in its own environment (`services/ws-d-knowledge-rag/tests`, `services/rag-ingest/tests`, `services/embeddings/tests`).
- **Regression, matrix, isolation & failure suites:**
  - `python3 scripts/track1-regression/run.py` (12/12 legacy `/rag/query` & `/agentic/*` goldens)
  - `python3 scripts/track1-review/run_director_matrix.py` (100/100 source selection)
  - `python3 scripts/track1-review/run_full_matrix_execute.py --include-seed-erp-sim` (100/100 HTTP execute contract + replay)
  - `scripts/scoped-evidence-isolation/` (cross-vCPPS & cross-tenant isolation) and `scripts/source-failure-verification/` (per-source failure modes)
  - `python3 scripts/train_descriptive_models.py --smoke-test --verify-contracts` (15/15 `MIG-15`/`MIG-16` model input contracts)
- **Frontend & security/supply-chain gates:** `(cd frontend && npm run test:workbench && npm run build && npm audit --omit=dev)`, `python3 scripts/security_scan.py`, and `python3 scripts/track1-review/inventory_licenses.py`.
- **Full local stack:** Use `docs/rag-track1/final-handoff/local-env/` (`./local.sh up --build` and `./local.sh refresh` within 1 hour of testing).
- **CI runner rules:** Keep GitLab CI test jobs untagged so they run on shared runners—never add server tags (`application-server`, `web-server`, `database-server`) to test jobs. Parse `.gitlab-ci.yml` and validate shell lines with `bash -n` before pushing (quote lines containing `#`).

Do not claim a deployment, integration, or runtime test passed unless it was actually run against the stated environment. Label mocks, fixtures, simulators, and synthetic data clearly.

## Repository hygiene

- **Branching:** Start new work from `main`. `georgia-tech/production` was squash-merged into `main` (`954c7b3`) and is not an ancestor of `main`.
- **Frontend build artifacts:** `frontend/dist` is tracked in git but rebuilt from source by the gateway image; restore `frontend/dist` after local builds rather than committing stale build output.
- Keep changes focused; do not reformat or modify unrelated files.
- Do not commit, push, change remotes, deploy, or modify external systems unless explicitly instructed.
- Never use destructive Git operations that discard work without explicit approval.
- Update the relevant in-repository specification, `AGENTS.md`, test, or runbook whenever an approved implementation changes a documented contract or operational behavior.
