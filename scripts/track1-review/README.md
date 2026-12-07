# Workbench integration review and reproduction

This branch is an unmerged compatibility extension synced with `main` (`ec61390`) and `georgia-tech/production` (`390cc2f`). No client provisioning, data ingestion, message sending or deployment is performed by these review tools. Local results are in [verification.md](verification.md), the November 19 check-in & demo package is in [nov19-checkin-package.md](nov19-checkin-package.md), the deployment/rollback runbook is in [dep01-deployment-and-rollback-checklist.md](dep01-deployment-and-rollback-checklist.md), and remaining gates are in [release-blockers.md](release-blockers.md).

## Runtime path

The gateway mounts ws-b `/rag/workbench`. `WorkbenchExecutionService` retains source policy, trace, execution and replay. Its private HTTP ports call the **existing singleton ws-c AgenticService**:

```mermaid
flowchart LR
  UI[Read-only Guided Workflow context + saved run] --> B[ws-b Seed execution service]
  B -. private module ports .-> C[ws-c existing AgenticService]
  C --> Director[AgenticDirector source plan]
  C --> Helpers[Helpers + Helpers_Utils scoped dispatch]
  Helpers --> Sources[Existing A / T / D / R / E Seed adapters]
  Sources --> A[ws-a saved run and host sources]
  Sources --> R[ws-d governed document repository]
  C --> Buckets[Existing store + workbench handles]
  C --> Booster[Bounded prompt packet]
  C --> Enforcement[Pre-answer gate + citation checks]
  C --> StoryGame[Existing StoryGame / LLM path]
```

The dashed integration is implemented on this branch, not deployed. Legacy `/agentic/*` and ws-d `/rag/query` remain distinct paths, protected by fixed goldens.

Private prefix `/internal/workbench`: `query/plan`, `query/execute`, and `evidence/{correlation_id}` mounted on ws-c via `mount_agentic_workbench`, plus `/internal/workbench/runs/{run_id}/context` on ws-a. All require verified session or trusted hop identity headers. Source retrieval/normalization runs once in ws-c `WorkbenchRuntime` Helpers (`WsATelemetryAdapter` for `T`, `SavedRunDescriptiveAdapter` for `D`, and configured `A`/`R` adapters); ws-b delegates query plan/execute/replay via `ExistingAgenticExecution`. Do not expose `/internal/workbench/*` routes through the public gateway or published host ports.

D resolves `ContextSpine.run_id` to an authorized saved contract, then reads `/api/dashboard?runId=...&evidenceOnly=true` and `/api/run-pipeline?runId=...`. `evidenceOnly` is essential: the normal dashboard path may enqueue compute even with refresh disabled. Public run reads resolve the existing host session and compare scope; browser X-TAAIB assertions cannot establish identity. Private source calls forward allowed identity headers through request-local context, never JSON or audit records. The saved-only branch neither computes nor writes machine scope. GRASP uses `gold.grasp_rl_artifacts`; a same-run dashboard artifact is used only if pipeline materialization is unavailable. Missing/unselected models and uncertain scope remain gaps.

## Configuration

- ws-b: `WS_C_BASE_URL=http://ws-c:8002`, `WS_A_BASE_URL=http://ws-a:8000`.
- ws-c Dockerfile installs Seed contracts and copies the shared source bindings. In source execution, the same JSON is read from its repository location; override with `WORKBENCH_SOURCE_BINDINGS_FILE` if necessary.
- Source URL overrides and `TAAIB_SOURCE_CAPABILITY_BINDINGS_JSON` are applied in ws-c. Existing A/R defaults remain in the shared bindings JSON. T/E remain unconfigured until their owning integrations supply reviewed bindings.
- `WORKBENCH_EVIDENCE_TOKEN_BUDGET=16384`. If ws-c `EMBEDDINGS_URL` is configured, Booster (`PromptPackageBuilder.build_workbench_packet`) calls its `/tokenize` endpoint (fast-path single call when all items fit); on tokenizer failure or when `EMBEDDINGS_URL` is unset, it compacts envelope metadata and measures against `WORKBENCH_EVIDENCE_BYTE_BUDGET` (default `65536` UTF-8 bytes) and labels the unit honestly. StoryGame (`grounded-answer-v1`) composes complete per-sentence cited replies aligned with Tiemac's `32,768`-token context / `4,096`-token reply budget, and `_call_llm` honors `LLM_TIMEOUT_SECONDS` (default `180`s) and optional `LLM_MAX_TOKENS`.
- `LLM_VERIFY_TLS=true` controls the existing LLM call. Workbench source TLS must also remain verified.
- Set `TAAIB_WORKBENCH_ENVIRONMENT=production` in ws-b to make a failed mount or any unset/false `CP05 §9` security switch (`TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY`, `TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER`, `TAAIB_WORKBENCH_VERIFY_TLS`) a fail-closed startup error (`assert_production_security_switches`). Factory identity/context checks are always required, and the legacy unbound `workbench_bindings/identity.py` fallback has been removed.
- `SavedRunDescriptiveAdapter` (`D`) stamps `freshness_status` (`fresh` vs `stale` against `TAAIB_DESCRIPTIVE_FRESHNESS_LIMIT_SECONDS`, default `86400`s) and supports strict stale rejection (`TAAIB_DESCRIPTIVE_REJECT_STALE=true` -> `D_SAVED_RUN_STALE`). Set `TAAIB_MODELS_LIVE_DIR` to point `ws-a` / `ws-a-worker` at canonical `{anomaly,pdm,forecast}/{trained_model.pkl,scaler.pkl}` artifacts. Offline model training (`scripts/train_descriptive_models.py --smoke-test --verify-contracts --output-dir models/live`) validates 15 `MIG-15`/`MIG-16` empty, sparse, missing-timestamp, and multi-scope input contracts and stamps `synthetic_demo_baseline` on synthetic demo artifacts (reserving `validated_model_artifact` for real Gold/Silver parquet inputs).
- Set `TAAIB_RELEASE_VERSION` on ws-a and the corresponding `TAAIB_WORKBENCH_RELEASE_VERSION` on ws-b to the reviewed release label. `/intelligence/health` forwards ws-a's additive release field; default `unreleased` never claims a deployment release.
- Replay and workbench Buckets: `TAAIB_WORKBENCH_AUDIT_STORE=mongo`, `TAAIB_WORKBENCH_MONGO_DATABASE=plant_knowledge`, service-specific `TAAIB_WORKBENCH_MONGO_URI` credentials. Bootstrap indexes/validators after review; ordinary ingestion sync no longer creates Mongo indexes or requires index-administrator privileges.

## Local checks

Run from the repository root. Set `PYTHON_DOTENV_DISABLED=1` to prevent tests from loading local client credentials. Use isolated Python environments; ws-d has incompatible pins with the Seed and must have its own environment.

```sh
export PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 RUN_COMPUTE_EXECUTOR=thread
python3.12 -m venv /tmp/track1-implementation
/tmp/track1-implementation/bin/pip install -e 'services/five-source-workbench[test,mongo]' \
  -r backend/requirements.txt pytest pytest-asyncio pyyaml pip-audit mongomock

/tmp/track1-implementation/bin/python -m pytest backend/tests
/tmp/track1-implementation/bin/python -m pytest services/five-source-workbench/tests \
  services/ws-b-knowledge-rag/tests scripts/track1-review/tests --import-mode=importlib
python3.12 -m venv /tmp/track1-ingest
/tmp/track1-ingest/bin/pip install -r services/rag-ingest/requirements.txt pytest
PYTHONPATH=services/rag-ingest /tmp/track1-ingest/bin/python -m pytest services/rag-ingest/tests
# Embeddings API-only checks may use the isolated ws-d environment below, which has matching FastAPI/Pydantic pins.
# Full model/normalization acceptance requires the reviewed embeddings image separately.

python3.12 -m venv /tmp/track1-wsd
/tmp/track1-wsd/bin/pip install -r services/ws-d-knowledge-rag/requirements-test.txt
/tmp/track1-wsd/bin/python -m pytest services/ws-d-knowledge-rag/tests --import-mode=importlib \
  --rootdir=. --confcutdir=services/ws-d-knowledge-rag/tests
PYTHONPATH=services/embeddings /tmp/track1-wsd/bin/python -m pytest services/embeddings/tests

/tmp/track1-implementation/bin/python scripts/track1-regression/run.py
/tmp/track1-implementation/bin/python scripts/track1-review/run_director_matrix.py --out-dir /tmp/track1-reports/director
/tmp/track1-implementation/bin/python scripts/train_descriptive_models.py --smoke-test --verify-contracts --output-dir /tmp/track1-reports/models-live
/tmp/track1-implementation/bin/python scripts/track1-review/run_five_source_e2e_check.py --out /tmp/track1-reports/five-source-e2e
/tmp/track1-implementation/bin/python scripts/track1-review/run_nov19_demo_rehearsal.py --out /tmp/track1-reports/nov19-demo
/tmp/track1-implementation/bin/python scripts/track1-review/run_full_matrix_execute.py --include-seed-erp-sim --out-dir /tmp/track1-reports/matrix-100-http
/tmp/track1-implementation/bin/python scripts/track1-review/verify_tianyi_sprint3_gates.py --out-dir /tmp/track1-reports/tianyi-gates
/tmp/track1-implementation/bin/python services/five-source-workbench/scripts/run_question_matrix.py --mode fixture --out-dir /tmp/track1-reports/matrix
/tmp/track1-implementation/bin/python services/five-source-workbench/scripts/run_failure_permutations.py --out-dir /tmp/track1-reports/failures
/tmp/track1-implementation/bin/python scripts/workbench-answer-check/run.py --out /tmp/track1-http-review
python scripts/security_scan.py
python scripts/track1-review/inventory_licenses.py
/tmp/track1-implementation/bin/python services/five-source-workbench/scripts/security_audit.py
(cd frontend && npm ci && npm run test:workbench && npm run build && npm audit --omit=dev)
```

The HTTP harness binds localhost ports 19000-19003 and runs temporary processes and stand-in stores, never Docker provisioning. Its default LLM and embeddings are fake; `--real-stores` and `--real-llm` require separately approved environments. Do not use those modes automatically. The 20-question stand-in result does not establish real document recall or live LLM correctness.

Audit each resolved CI environment, including tooling, with `python -m pip_audit --format json --output reports/pip-audit.json`. Frontend: `npm ci` then `npm audit --json`. Nonzero advisory or audit-service errors fail the gate. No waivers are supplied. The redacted secret scan intentionally fails for existing compose findings; do not suppress them to obtain green CI.

For the real HTTP matrix, supply authorized context/run mappings using `--matrix`, `--mode http`, `--base-url`, `--api-prefix /intelligence/api/rag/workbench`, and `--token-env WORKBENCH_REVIEW_TOKEN`. Run all 100 plan rows and execute Q001/Q006/Q093/Q010/Q099. The direct local ws-b prefix is `/rag/workbench`. Do not send simulator tenant IDs to an unrelated live environment or disable TLS.

## Reviewed deployment / rollback gates

1. Obtain Q-16 review and Database VM scoped credentials. Inspect existing collections/indexes before applying `bootstrap-knowledge.js`; physical TTL deletion and authorization need real-store verification. No `vcpps` writes.
2. Apply reviewed infrastructure to the root compose and WebServer build/start lists. `compose.proposed.yml` is an inactive proposal; resolve immutable image references before use. Keep Qdrant/embeddings without published ports and Qdrant on its named volume. Run ingestion only as an explicit job.
3. Confirm source URLs on ws-c, strict ws-b startup/identity/context/TLS, verified ingress header replacement, L-01 legacy authorization and release labels. Enable `RAG_REPOSITORY=qdrant` only after these checks.
4. Record before/after legacy goldens, real-binding matrix, zero-LLM out-of-scope cases, replay isolation, real 20-question recall, UI smoke and correlated ERP diagnostics. Finish V-03 review before integration merge.
5. Roll back to the previous reviewed images/configuration; keep Qdrant/Mongo volumes and evidence. Do not delete persistent data as a rollback step. Keep real retrieval off if legacy authorization or scoped storage cannot be verified.

Governance modes and JSON export already exist and now consume the bound execution results. Admin policy reads/writes remain denied until a host-authorized AdminAuthorizerPort exists; do not invent roles. The existing 90-day replay guard is implemented for Mongo; local memory replay is a development store.
