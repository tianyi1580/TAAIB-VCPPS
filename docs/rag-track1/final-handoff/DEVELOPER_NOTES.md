# Developer notes: continuing the Workbench

Georgia Tech Team 6347 · release `main` `954c7b3` · 7 December 2026

Start from `main`, run the local stack in [local-env/](local-env/), and read [OPERATIONS.md](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/954c7b34ad44692dcfd3665b9a3f43d5d2608da7/services/five-source-workbench/docs/OPERATIONS.md) for the port-to-code map and the operating procedures. This page lists where the code is, which settings matter, how to build and test, and the conventions the platform owner asked us to keep.

## 1. Code map

| What | Where |
|---|---|
| Workbench UI (Seed Vue module, mounted in the Intelligence app) | `frontend/src/modules/five-source-workbench/`, mounted from `frontend/src/App.vue` |
| Overview KPI cards (throughput) | `frontend/src/components/KPICards.vue` |
| Public Workbench API in ws-b | `services/ws-b-knowledge-rag/workbench_bindings/` (bindings, identity and context checks via ws-a, execution via ws-c), documents routes in `services/ws-b-knowledge-rag/documents.py` |
| Seed library: contracts, router, source registry, policy, replay, regression harness | `services/five-source-workbench/src/taaib_workbench/` |
| Source adapters: A, T, D, R, E | `services/five-source-workbench/src/taaib_workbench/integration/` and `normalization/` (T `ws_a_telemetry.py`, D `saved_run_descriptive.py`, E `erp_source5.py`, document governance `document_governance.py`) |
| Seven Agentic modules in ws-c | `backend/app/rag/agentic_director.py` (+ `workbench_director_rules.json`), `agentic_helpers.py`, `agentic_helpers_utils.py`, `agentic_buckets.py`, `agentic_booster.py`, `agentic_enforcement.py`, `agentic_storygame.py`; service and private routes in `backend/app/agentic_service.py` and `backend/app/workbench_api.py` |
| ws-a additions | Saved-run context, `evidenceOnly` dashboard read, telemetry evidence (`backend/app/telemetry_evidence.py`), throughput KPI, model loader, document approval (`backend/app/document_approval.py`) |
| Document search and documents API | `services/ws-d-knowledge-rag/` |
| Ingestion, embeddings, OCR | `services/rag-ingest/` (CLI `cli.py`: `sync`, `status`, `approve`, `retire`), `services/embeddings/`, `services/rag-ocr/` |
| Model trainer | `scripts/train_descriptive_models.py` |
| CI checks | `scripts/track1-regression/` (recorded responses), `scripts/scoped-evidence-isolation/`, `scripts/source-failure-verification/`, `scripts/track1-review/` (matrix, release checks, licence inventory, review notes) |
| Gateway | `intelligence/gateway/templates/default.conf.template` |

The Seed's own guides are in `services/five-source-workbench/docs/` (architecture, adapter contract, ERP Source 5, security boundaries, known limitations).

## 2. Settings that matter

No value below is a secret except where marked; secrets come from the platform's secret store, never from the repository.

| Service | Setting | Default | Purpose |
|---|---|---|---|
| ws-a | `TAAIB_RELEASE_VERSION` | `unreleased` | Release label in `/intelligence/health`. The deploy job sets it to `track1-<UTC commit date>-<short commit>` unless the server `.env` pins a value (MR !73) |
| ws-a | `TAAIB_MODELS_LIVE_DIR` | `/app/models/live` | Folder of Descriptive AI model files |
| ws-a | `TELEMETRY_EVIDENCE_MAX_AGE_SECONDS` | 300 | When telemetry counts as stale |
| ws-b | `WS_C_BASE_URL`, `WS_A_BASE_URL` | internal service URLs | Where ws-b sends plan, execute and identity checks |
| ws-b | `WS_C_QUERY_TIMEOUT_SECONDS` | 240 | How long ws-b waits for an answer |
| ws-b | `TAAIB_WORKBENCH_ENVIRONMENT`, `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY`, `…_REQUIRE_CONTEXT_AUTHORIZER`, `…_VERIFY_TLS` | unset | With `production`, ws-b refuses to start unless the three switches are `true`. Left unset in production by decision of 7 Dec; access checks run regardless |
| ws-b, ws-c | `TAAIB_RELEASE_VERSION` | `unreleased` | Release label in their `/health`; set by the deploy job as for ws-a |
| ws-b | `TAAIB_WORKBENCH_RELEASE_VERSION` | `seed-v1.0.0` | Release label in Workbench status and replay |
| ws-b, ws-c | `TAAIB_WORKBENCH_AUDIT_STORE` (`memory` or `mongo`), `TAAIB_WORKBENCH_MONGO_URI` (secret), `TAAIB_WORKBENCH_MONGO_DATABASE` | `memory` | Where replay and evidence handles are kept |
| ws-c | `LLM_API_URL`, `LLM_API_TOKEN` (secret), `LLM_TIMEOUT_SECONDS`, `LLM_MAX_TOKENS`, `LLM_VERIFY_TLS` | timeout 180 (120 in root compose) | LLM call |
| ws-c | `WORKBENCH_EVIDENCE_TOKEN_BUDGET`, `WORKBENCH_EVIDENCE_BYTE_BUDGET`, `EMBEDDINGS_URL` | 16384, 65536, unset | Booster packet limit; with `EMBEDDINGS_URL` tokens are counted exactly |
| ws-c | `TAAIB_DESCRIPTIVE_FRESHNESS_LIMIT_SECONDS`, `TAAIB_DESCRIPTIVE_REJECT_STALE` | 86400, false | Freshness of saved runs for D |
| ws-b, ws-c | `TAAIB_ERP_ENABLED`, `TAAIB_ERP_BINDINGS_FILE` (path to the server binding with keys; secret), `TAAIB_ERP_CALLBACK_ATTEMPTS` | false, unset, 3 | ERP Source 5 (see `ERP_SOURCE5.md`) |
| ws-d | `RAG_REPOSITORY` | `mock` | `qdrant` turns document search on |
| ws-d | `RAG_TOP_K`, `RAG_MIN_SCORE` | 5, 0.35 | Document results per search (1 to 20) and score floor |
| ws-d | `MONGO_URI` (secret), `MONGO_DB_NAME`, `QDRANT_URL`, `EMBEDDINGS_URL`, `RAG_DOCUMENT_FILE_ROOT` | unset | Knowledge database, index, embeddings, PDF folder |
| rag-ingest | `VCPPS_API_BASE_URL`, `VCPPS_API_KEY` (secret), `INGEST_OCR_URL` | unset | Live document listing; optional OCR |

## 3. Build and test

**What CI runs.** Every push to any branch runs five untagged jobs on GitLab's shared runners: backend and RAG tests, Workbench question matrix, frontend tests and build, dependency scan, secret scan. On `main` the deploy jobs follow only if they pass; the dependency scan is marked allowed to fail, so its findings are reported without blocking the deploy.

**The same checks locally**, from the repository root (Python 3.11 or 3.12, separate virtual environments because ws-d pins differ from the Seed):

```sh
export PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 RUN_COMPUTE_EXECUTOR=thread
python3 -m venv /tmp/wb && /tmp/wb/bin/pip install -e 'services/five-source-workbench[test,mongo]' \
  -r backend/requirements.txt pytest pytest-asyncio pyyaml mongomock
/tmp/wb/bin/python -m pytest backend/tests
/tmp/wb/bin/python -m pytest services/five-source-workbench/tests services/ws-b-knowledge-rag/tests \
  scripts/track1-review/tests --import-mode=importlib
/tmp/wb/bin/python scripts/track1-regression/run.py                       # recorded responses of existing routes
/tmp/wb/bin/python scripts/track1-review/run_director_matrix.py --out-dir /tmp/reports/director   # 100 questions

python3 -m venv /tmp/wsd && /tmp/wsd/bin/pip install -r services/ws-d-knowledge-rag/requirements-test.txt
/tmp/wsd/bin/python -m pytest services/ws-d-knowledge-rag/tests --import-mode=importlib \
  --rootdir=. --confcutdir=services/ws-d-knowledge-rag/tests

python3 -m venv /tmp/ing && /tmp/ing/bin/pip install -r services/rag-ingest/requirements.txt pytest
PYTHONPATH=services/rag-ingest /tmp/ing/bin/python -m pytest services/rag-ingest/tests

(cd frontend && npm ci && npm run test:workbench && npm run build && npm audit --omit=dev)
python3 scripts/security_scan.py
```

The full list, including the isolation, failure and readiness scripts, is in [`scripts/track1-review/README.md`](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/954c7b34ad44692dcfd3665b9a3f43d5d2608da7/scripts/track1-review/README.md) and in `.gitlab-ci.yml`.

**Run the whole stack locally** with [local-env/](local-env/): UI and ws-a to ws-d built from your checkout, synthetic plant data, documents on.

**Deploy** only through `main`: an MR into `main`, reviewed and merged by Tiemac, then the normal pipeline. Since MR !74 the deploy job restarts the Intelligence gateway after the containers are up and fails if `/intelligence/health`, `/intelligence/ready` or the ws-b and ws-c readiness endpoints do not answer 200.

## 4. Conventions to keep

- **CI on Tiemac's runners:** test jobs stay untagged and never carry the server tags (`application-server`, `web-server`, `database-server`); keep CI minutes low (Marek, 9 Nov).
- **Check the CI file before pushing:** parse `.gitlab-ci.yml` and check each script line with `bash -n`; an unquoted `#` in a YAML script line once broke the pipeline.
- **`frontend/dist` is tracked but stale.** The gateway image rebuilds the UI from source; restore `frontend/dist` after a local build instead of committing it.
- **Test environment leaks:** run backend tests with `RUN_COMPUTE_EXECUTOR=thread` and `PYTHON_DOTENV_DISABLED=1`, as CI does.
- **No secrets in code, tests or evidence.** Static source headers that look like credentials are rejected by the adapter factory.
- **Workbench data stays outside the plant `vcpps` database.**
- **Read-only evidence plane:** no source capability may write to the plant, PLC or ERP business data.
- **Start new work from `main`.** `georgia-tech/production` was squash-merged and is not an ancestor of `main`.

## 5. Where to continue

The ordered next steps, with suggested owners, are in [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) §2. The first developer task is document search in production (steps 2 to 4): the code, ingestion pipeline, proposed compose services (`scripts/track1-review/compose.proposed.yml`) and database bootstrap (`scripts/track1-review/bootstrap-knowledge.js`) are ready and wait for Tiemac's approval of the store.
