# DEP-01 Deployment, Rollback, Security & License Notes (Handoff §3.1 #1, #2, #5, #13)

**Owners:** Tianyi Ma, Keyang (Niki) Lyu  
**Reconciled Commit:** `35342d7c47fbe63f31048c15c3c065f6ce140a2e` (`georgia-tech/production` `390cc2f` + `main` `ec61390`)  
**Canonical Repo Files:** `scripts/track1-review/dep01-deployment-and-rollback-checklist.md`, `scripts/track1-review/compose.proposed.yml`, `scripts/track1-review/bootstrap-knowledge.js`, `docu/baseline-audit.md`, `scripts/track1-review/license-inventory.csv`

---

## 1. Release Readiness & Pre-Merge Gate Status (`DEP-01` / Kickoff p.80 #1)

| Gate | Requirement | Status on `35342d7` |
| --- | --- | --- |
| **`G-SYNC` (`main` reconciliation)** | Clean merge with latest `main` (`ec61390`), `12/12` `W-05` goldens, green CI `test` stage | **Complete** (`0` tracked `frontend/dist` conflicts; `.gitlab/ci/branch-sync.yml` preserved) |
| **`CP05 §9` Fail-Closed Startup** | `TAAIB_WORKBENCH_ENVIRONMENT=production` aborts startup if `/rag/workbench` mount fails or any of `REQUIRE_HOST_IDENTITY`, `REQUIRE_CONTEXT_AUTHORIZER`, `VERIFY_TLS` is unset/false | **Complete & tested** (`assert_production_security_switches`, dead `identity.py` fallback removed) |
| **Release Hash Parity** | `/intelligence/health`, `ws-a`, `ws-b`, `ws-c` `/health`, and `/rag/workbench/status` report identical `TAAIB_RELEASE_VERSION` (default `"unreleased"`) | **Complete & tested** (`verify_tianyi_sprint3_gates.py` Gate #1) |
| **`L-01` Legacy `/rag/query` Auth** | Live host-session & vCPPS membership check + `plantId -> vcpps_id` shim on legacy `POST /rag/query` before `RAG_REPOSITORY=qdrant` activation | **Complete & tested** (`56fda20` / `b28203f`; `12/12` goldens intact) |
| **`V-03` Architecture Review** | Client review of revised data-flow diagram, `baseline-map.md`, replay correlation proof, and representative matrix results | **Ready for Tiemac sign-off** (`sprint2/v03-review-package.md` + `sprint3/diagram/`) |
| **`Q-16` Storage & Internal Containers** | Tiemac/Marek sign-off on Database VM `plant_knowledge` DB (outside `vcpps`) and internal-only `qdrant`, `embeddings`, `rag-ingest` containers | **Inactive proposals ready** (`bootstrap-knowledge.js`, `compose.proposed.yml`; zero host port bindings) |
| **`Q-07` & `Q-18`** | ERP runtime `X-API-Key` / `deploymentCode` (`Q-07`) and WebServerVM `/app/models/live/` check (`Q-18`) | **External client gates** (`TAAIB_ERP_ENABLED=false` default preserved) |

---

## 2. Production Cutover & Non-Destructive Rollback Summary (Handoff §3.1 #5)

### Target Cutover Sequence (Execute Only After `V-03` & `Q-16` Sign-Off)

1. **Database VM (`plant_knowledge`, strictly outside `vcpps`):**
   - Inspect existing databases (`db.getMongo().getDBNames()`), provision least-privilege `reader` (`ws-d`) and `writer` (`rag-ingest`, `ws-b`/`ws-c` replay/buckets) users (no runtime `dbAdmin`), and run `mongosh "$TRACK1_ADMIN_MONGO_URI/plant_knowledge" scripts/track1-review/bootstrap-knowledge.js` once to create schema validators, scope indexes, and 90-day TTL indexes.
2. **WebServerVM Compose (`docker-compose.yml` — internal network only, `0` published ports):**
   - Merge reviewed `qdrant` (named volume `track1_qdrant_storage`), `embeddings` (pinned `BAAI/bge-small-en-v1.5` `@ 5c38ec7c...`), `rag-ingest` (`profiles: ["jobs"]`, `restart: "no"`), and optional `track1_live_models:/app/models/live:ro` into root `docker-compose.yml`.
   - Confirm `intelligence/gateway` and `nginxapp` never proxy `/internal/workbench/*` and always overwrite client-supplied `X-TAAIB-*` headers.
3. **Environment Activation:**
   - Set `TAAIB_RELEASE_VERSION=<git-tag>` across `ws-a`, `ws-a-worker`, `ws-b`, `ws-c`; set `TAAIB_WORKBENCH_ENVIRONMENT=production` and all three `CP05 §9` switches to `true` on `ws-b`; run one-shot `rag-ingest sync` for approved manuals; then switch `RAG_REPOSITORY=qdrant` on `ws-d`. Keep `TAAIB_ERP_ENABLED=false` until `Q-07` credentials are mounted in `/run/secrets/erp-bindings.json`.

### Two-Tier Non-Destructive Rollback

1. **Tier 1 — Immediate Feature Containment (`< 2 minutes`, zero image rebuild):**
   - Set `RAG_REPOSITORY=mock` on `ws-d` and `TAAIB_ERP_ENABLED=false` on `ws-b`/`ws-c`, then run `docker compose up -d ws-d-rag ws-b ws-c`. Legacy `/rag/query` and `/agentic/*` revert immediately to pre-cutover behaviour while keeping the platform online.
2. **Tier 2 — Full Image & Compose Rollback (`< 5 minutes`):**
   - Revert `main` to the prior green merge commit and re-run `deploy-webserver` (or redeploy previous immutable image tags), then verify `GET /intelligence/health` and the `12/12` `W-05` golden responses.
3. **Data-Preservation Invariant:**
   - **Never** drop `plant_knowledge` collections, delete `track1_qdrant_storage` / `track1_live_models` volumes, or touch `vcpps` during rollback; retained audit/replay records are preserved for post-incident review.

---

## 3. Security, Dependency & Open-Source License Posture (Handoff §3.1 #13)

| Check | Result on `35342d7` | Notes / Disposition |
| --- | --- | --- |
| **Application Secret Scan (`scripts/security_scan.py`)** | **PASS (`450` files, `0` findings)** | Scans `backend/`, `services/`, `frontend/src/`, `pipelines/`, `scripts/`, `intelligence/`, and `.gitlab-ci.yml`. Hard-coded LLM URLs/tokens removed (`W-02`). |
| **Compose Credential Scan (`--include-compose`)** | **`39` inherited matches** (down from `52` after `main` `31b861b`/`72aff16`) | Pre-existing platform compose literals outside Track 1 scope; tracked in `release-blockers.md` for platform admin rotation. |
| **Read-Only Source & TLS Enforcement** | **PASS** | Zero plant, BaSyx, PLC, or ERP business write routes (`PUT`/`PATCH`/`DELETE` absent; only governed ERP `rag-audit`/`usage` callbacks and Tenant Admin platform `ai-approval` pass-through). TLS verification enforced on both source HTTP and LLM HTTP without insecure retry. |
| **Frontend Runtime Audit (`npm audit --omit=dev`)** | **`0` vulnerabilities** | Enforced in `.gitlab-ci.yml` `test:frontend`. (`5` dev-only Vite/esbuild toolchain advisories do not ship in the static Nginx bundle.) |
| **Python Dependency Audit (`pip-audit`)** | **`ws-d` remediated to `0` vulnerabilities** (`26` CVEs fixed in `4d748d1`) | Upgraded `services/ws-d-knowledge-rag` & `services/embeddings` runtime pins (`fastapi>=0.135`, `starlette>=1.3.1`, `anyio>=4.14.2`, `pymongo>=4.18.3`, `python-dotenv>=1.2.2`, `pandas>=2.2.3`, `httpx>=0.28.0`). |
| **SPDX License Inventory (`W-01`, `inventory_licenses.py`)** | **`49 / 49` components verified (`0` `UNKNOWN`)** | Covers `backend` + all 7 `services/*/requirements.txt` (MIT, BSD-3-Clause, Apache-2.0, LGPL-3.0-or-later for `psycopg2-binary`), `frontend/package.json`, and `BAAI/bge-small-en-v1.5` (`MIT`), enforced in CI by `test_license_inventory.py`. |
