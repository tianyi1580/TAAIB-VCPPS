# Installation guide — Intelligence Layer 1.0

This guide installs the Five-Source Workbench on a developer machine using this branch's source and local-environment scripts. It also identifies requirements for an authorized Tiemac platform deployment. Read the [release notes and known issues](README.md) first. The [final detailed design](docs/Detailed_Design_v2.pdf) describes the architecture and data flows.

## Choose a path

| Goal | Path |
| --- | --- |
| Use the hosted app | Open [Intelligence](https://intelligence.tiemac.com/intelligence/), sign in with Tiemac-provided access, select an authorized plant and open **Five-Source Workbench**. An active subscription is required. No local installation is needed. |
| Install a local evaluation | Follow the steps below. UI/services use real application code; identity, membership and plant data use synthetic stand-ins. Documents are on; ERP stays off. |
| Deploy to customer infrastructure | Follow [Platform deployment](#platform-deployment) with the platform owner. Local authentication stand-ins are unsuitable for shared deployment. |

## Prerequisites

| Requirement | Installation or check |
| --- | --- |
| Linux/macOS, or Windows with WSL2 | Commands use Bash. On Windows, use the WSL Linux filesystem. [Install WSL](https://learn.microsoft.com/en-us/windows/wsl/install). |
| Git and private repository access | [Install Git](https://github.com/git-guides/install-git); run `git --version`. Obtain access to the team GitHub repository and configure a credential manager or SSH key. |
| Docker Engine/Desktop and Compose **v2.24.4 or newer** | [Install Compose](https://docs.docker.com/compose/install/); run `docker info` and `docker compose version`. Legacy v1 and older v2 cannot parse the optional `env_file`/`!reset` configuration. |
| Python **3.11**, curl and Bash | [Install Python](https://www.python.org/downloads/); check `python3 --version`, `curl --version`, `bash --version`. Host seed/request scripts use Python's standard library. |
| CPU, memory and disk | Start with roughly 4 CPUs, 8 GB RAM and at least 15 GB free Docker disk, plus room for build caches. These are planning estimates, not measured minimums. No GPU is needed. |
| First-build network access | GitHub, container registries, Python/npm registries and the pinned `BAAI/bge-small-en-v1.5` model download. Offline use requires cached images/model files. |
| Free localhost ports | `8088` UI, `27017` Mongo, `6333` Qdrant, `8080` embeddings. `LOCAL_PORT` changes only the UI port. |

No host Node, Java, MongoDB or PostgreSQL installation is required for the Docker path. Images install Node 20 for the frontend, Python 3.11 for APIs, Java for PDF parsing, MongoDB 7, Qdrant and embeddings. The local service named `timescale` is **PostgreSQL 16**, not a TimescaleDB extension installation. ERP and a local LLM server are not prerequisites.

## 1. Download

From your projects directory:

```bash
git clone --branch release-notes/track1-v1.0 --single-branch \
  https://github.com/tianyi1580/TAAIB-VCPPS.git TAAIB-vCPPS-release
cd TAAIB-vCPPS-release
git rev-parse HEAD
```

Record the commit. This branch combines GitLab `main` `adfca2b` application source with GitHub `docs` `352eb01`, the final design PDF and these guides. The current handoff ZIP is included alongside matching extracted files for the commands below. Source folders are directly browsable. Do not switch to the older GitHub `main` to follow this guide.

## 2. Configure local paths and data

Use a fresh checkout. The launcher preserves an existing `intelligence/.env`; copied production settings can accidentally select live services. The commands below stop if it exists so you can review it.

From the repository root:

```bash
test ! -e intelligence/.env || { echo 'Review existing intelligence/.env before local setup'; exit 1; }
cp intelligence/.env.local.example intelligence/.env
export TAAIB_REPO="$(pwd -P)"
cd docs/rag-track1/final-handoff/local-env
python3 - <<'PY'
import os, secrets, shlex
from pathlib import Path
p = Path('.env')
if p.exists():
    raise SystemExit('Local .env exists; review it instead of overwriting it.')
values = {
    'TAAIB_REPO': os.environ['TAAIB_REPO'],
    'LOCAL_PORT': '8088',
    'APP_PROJECT': 'taaib-release-local',
    'RAG_PROJECT': 'taaib-release-local-rag',
    'TIMESCALE_PASSWORD': secrets.token_hex(12),
}
p.write_text(''.join(f'{k}={shlex.quote(v)}\n' for k, v in values.items()))
p.chmod(0o600)
PY
```

This avoids the inherited script's machine-specific default path. `.env` is shell-sourced; preserve quoting around paths. Project names isolate Docker resources, but do not avoid published port conflicts. Check `docker ps` if another demo is running.

The configuration/generated files are Git-ignored. Do not commit `intelligence/.env`, local `.env`, `.generated/` or `run-context.json`.

### Optional answer model

With no model settings, the app reports `LLM_UNAVAILABLE` and can show quoted evidence rather than a model-composed answer. You can still inspect source selection, retrieval and authorization. For generated answers, obtain an authorized chat-completions URL/token and export them in this shell:

```bash
read -r -p 'Authorized chat-completions URL: ' LLM_API_URL
read -r -s -p 'Authorized LLM token: ' LLM_API_TOKEN
printf '\n'
export LLM_API_URL LLM_API_TOKEN
```

Selected evidence can be sent to that endpoint; use an approved service. Settings pass into containers. Do not use repository credential literals. Leave both unset for a fully synthetic session; ERP stays disabled.

## 3. Build, install and start

Still in `docs/rag-track1/final-handoff/local-env/`:

```bash
./local.sh setup
```

Allow roughly 10–20 minutes; first downloads may take longer. Setup builds/starts MongoDB, Qdrant and embeddings; seeds three synthetic vCPPS records; ingests synthetic manuals; builds the UI, ws-a/worker, ws-b, ws-c and ws-d; starts local platform/authentication stand-ins and PostgreSQL; writes telemetry and a saved run; asks a test question. Python/npm dependencies are installed inside the images from checked-in manifests.

No executable is copied into `/usr/bin`. Application files stay in the checkout/images; local data uses the two Compose projects' named volumes. Generated settings stay in `local-env`. Keep the checkout because configuration and PDFs are bind-mounted.

**Check source results as well as the exit code.** The inherited ingest helper tolerates individual sync failures, including the intentionally scanned PDF. A successful shell exit or HTTP 200 alone does not prove retrieval or a generated answer works.

Open **http://127.0.0.1:8088/intelligence/** → select **Synthetic Line 01 (demo)** → **Open Dashboard** → wait about 30 seconds → **Five-Source Workbench**. Local requests use the synthetic tenant-a operator; real Keycloak credentials are not needed.

## 4. Verify

```bash
./local.sh status
curl -fsS http://127.0.0.1:8088/intelligence/health
curl -fsS http://127.0.0.1:8088/intelligence/ready
./local.sh ask 'What is the correct startup procedure for the selected packaging line?' line-01
./local.sh ask 'What is the correct startup procedure for the selected packaging line?' line-02
./local.sh ask 'What is the correct startup procedure for the selected packaging line?' line-03
```

| Check | Expected |
| --- | --- |
| Health/readiness | Healthy/ready responses; inspect components. Local labels may say `unreleased`. |
| line-01 | A/R evidence for this line. With an optional model, the cited answer includes **AMBER-READY**, manual page 1. `R_CORPUS_INCOMPLETE` is expected for the scanned fixture without OCR. |
| line-02 | Its own manual/evidence, **COBALT-READY**; no line-01 passages. |
| line-03 | HTTP **403**, `CONTEXT_UNAUTHORIZED`; belongs to tenant-b. CLI exits nonzero for this expected denial. |
| Telemetry | After `refresh`, ask “What is happening right now on the selected line?” Inspect T evidence, window, gaps and correlation ID. |
| Descriptive AI | Open Dashboard first, then ask a throughput question in the UI. Inspect A/T/D evidence/provenance; terminal questions can lack dashboard-computed D outputs. |
| ERP | Visible unbound/unavailable E gap and a withheld answer. No live ERP access is expected. |

For a combined pre-flight check, run `./local.sh check` after setup or refresh. Inspect its PASS, WARN and FAIL results; without an optional model it can warn that only quoted evidence is available.

The updated handoff reports a fresh synthetic installation and checks on December 8: 15/15 in local mode and 14/14 with production settings. Model wording varies: check scope, references and gaps. Record your own commit/results and correlation IDs.

## Normal use, restart and uninstall

From the same `local-env` directory:

| Command | Purpose |
| --- | --- |
| `./local.sh up` | Start the existing environment; export optional model settings again in a new shell. |
| `./local.sh up --production-settings` | Use the platform's ws-b/ws-c/ws-d settings with synthetic local services; documents are off. `./local.sh up` returns to local settings. |
| `./local.sh check` | Check source results, scope and replay for the current mode after setup/refresh. |
| `./local.sh refresh` | Refresh telemetry/saved run within an hour before a demo; local freshness allowance is 3,600 seconds. |
| `./local.sh ask 'question' line-01` | Inspect a response from the terminal. |
| `./local.sh logs ws-c` | Last service logs; also accepts `ws-a`, `ws-b`, `ws-d-rag`, `gateway`. |
| `./local.sh down` | Stop while preserving data. |
| `./local.sh reset` | Remove the two configured projects and data volumes after interactive confirmation. **Deletes this environment's synthetic data.** Check project names first. |

To update, preserve configuration, stop this local stack, run `git pull --ff-only` on this branch, then `./local.sh setup` to rebuild application/retrieval images and refresh fixtures. Preserve unrelated work before changing branches. For full uninstall, `reset`, then remove only this disposable checkout after saving anything needed. Do not globally prune Docker to uninstall one application.

## Troubleshooting

| Symptom | Correction |
| --- | --- |
| Clone not found / authentication failed | Obtain repository access and configure a credential manager or SSH; do not put tokens in the URL. |
| Docker missing/unreachable | Install/start Desktop or the Linux engine; confirm `docker info`. |
| Unknown `!reset`, invalid `env_file`, missing `--wait` | Upgrade Compose plugin to v2.24.4 or later; check the version actually used. Do not remove isolation settings to satisfy an old parser. |
| Wrong `TAAIB_REPO` / `no .env yet` | Complete step 2 with an absolute checkout path. The launcher's default `$HOME/TAAIB-vCPPS` may not be yours. |
| Port allocated | Check existing services. Coordinate before stopping another demo. `LOCAL_PORT` changes UI only; store port changes need consistent Compose edits. |
| Retrieval/indexing fails | Inspect setup output, `./local.sh logs ws-d-rag`, and store health/model-download access. One scanned-PDF failure is expected; failure of all manuals is not. Fix the dependency and rerun setup. |
| `R_NO_MATCH` when R was not selected / bare `NOT_COVERED` in the answer | Known model-decline labeling issue. Inspect the evidence, rephrase a question whose premise it contradicts, and consult the [limitations](docs/rag-track1/final-handoff/KNOWN_LIMITATIONS.md). |
| `LLM_UNAVAILABLE`, withheld answer, initial 500 | Expected degraded mode without a model. If configured, verify endpoint/credential with its owner and inspect ws-c logs without sharing tokens. |
| Stale telemetry / missing run | `./local.sh refresh`; open the dashboard and select the new run. |
| D has no data | Open Dashboard and wait; ask in that UI context. Validated anomaly/maintenance models remain unavailable until supplied. |
| Hosted `Forbidden` | Request subscription/entitlement from Tiemac; local stubs cannot fix hosted access. |
| 502 after containers restart | Check gateway and ws-a/ws-b/ws-c health/logs. This source includes December 8 dynamic DNS routing; verify the running image. Hosted operation belongs to the platform owner. |
| `unreleased` / `seed-v1.0.0` | Service/Workbench labels are separately configured; see below. |
| Docker out of memory/disk or failed downloads | Increase resources and check registry/model access. Remove only known disposable artifacts; preserve other stacks. |

## Developer checks

Dependency authorities are checked-in `requirements.txt` files, Workbench `pyproject.toml` and frontend `package-lock.json`. For host frontend work use Node **20** (matching Docker), then `npm ci`, `npm run test:workbench`, `npm run build` in `frontend/`. Use a disposable checkout: `frontend/dist` is tracked and builds change it.

For Python checks use 3.11 virtual environments; keep ws-d dependencies separate from backend/Seed pins. The [developer notes](docs/rag-track1/final-handoff/DEVELOPER_NOTES.md#3-build-and-test) give dependency/test commands. In an appropriately installed backend environment, from repository root:

```bash
export PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 RUN_COMPUTE_EXECUTOR=thread
python3 scripts/track1-regression/run.py
python3 scripts/track1-review/run_director_matrix.py --out-dir /tmp/taaib-director-check
```

These check 12 recorded legacy responses and 100 source plans, not live services. Full isolation/failure/ingestion commands are in the [verification runbook](services/five-source-workbench/docs/OPERATIONS.md#repeatable-local-verification) and `.gitlab-ci.yml`.

## Platform deployment

Customer deployment uses **root `docker-compose.yml`, host overrides and GitLab CI**, rather than the local stand-in stack. The former README is preserved as [PLATFORM_DEPLOYMENT.md](PLATFORM_DEPLOYMENT.md). Use the [deployment/rollback checklist](scripts/track1-review/dep01-deployment-and-rollback-checklist.md) and [operations guide](services/five-source-workbench/docs/OPERATIONS.md) with Tiemac.

Identify target commit/images, previous known-good release, host owners, private networks, TLS/Keycloak/subscription integration, approved data placement and backups. These instructions do not deploy a release. Account for MR !71's squash merge rather than assuming integration history is an ancestor of main.

| Area | Owner configuration/verification |
| --- | --- |
| Identity/scope | Trusted ingress and ws-a membership checks. Review `TAAIB_WORKBENCH_ENVIRONMENT=production` and explicitly enable `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY`, `TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER`, `TAAIB_WORKBENCH_VERIFY_TLS`. The handoff records a platform decision to leave those startup switches unset; the access checks still run. Changes belong in platform review. |
| API/model | Approved endpoints/server keys, valid TLS, `LLM_API_URL`/`LLM_API_TOKEN`, telemetry connection and reviewed files under `TAAIB_MODELS_LIVE_DIR`. Repository literals are not approved secrets. |
| Documents | Approved knowledge Mongo database outside plant `vcpps`, `MONGO_URI`, `MONGO_DB_NAME`, Qdrant/embeddings and PDFs. Enable `RAG_REPOSITORY=qdrant` only after services, scoped ingest and approvals are verified. Root CI does not provision these automatically. |
| Replay | Memory default is 24 hours/restart-volatile. Optional `TAAIB_WORKBENCH_AUDIT_STORE=mongo` needs approved URI/database, retention and restore checks. The current replay endpoint still depends on the in-memory job; selecting Mongo alone does not make it survive a restart. |
| ERP | Keep `TAAIB_ERP_ENABLED=false` under the recorded decision. Future activation requires the [Source-5 runbook](services/five-source-workbench/docs/ERP_SOURCE5.md), effective policy, server mappings/keys and callback acceptance. |
| Release identity | December 8 CI sets `TAAIB_RELEASE_VERSION` from a server setting or deployed commit; the handoff reports `track1-2026.12.08-adfca2be`. Check health on ws-a/ws-b/ws-c. Also check `TAAIB_WORKBENCH_RELEASE_VERSION` in Workbench status/replay. |

After an authorized rollout, verify health/readiness **and** the signed-in [platform smoke checklist](docs/rag-track1/final-handoff/ACCEPTANCE_EVIDENCE.md#3-platform-smoke-checklist): authentication, subscriptions, navigation, AAS, dashboard/saved runs, legacy GenAI, Workbench scope/citations/failures and replay. Unavailable documents/ERP are not live acceptance. Roll back with reviewed images/configuration while preserving document governance; do not delete source data to undo an application release.
