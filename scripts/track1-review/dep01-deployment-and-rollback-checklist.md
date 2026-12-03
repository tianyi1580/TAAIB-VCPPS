# DEP-01 Deployment, Post-Deploy Smoke & Non-Destructive Rollback Checklist

This runbook governs the transition from local/feature-branch verification on `georgia-tech/production` to reviewed deployment from `main` (`DEP-01`, Global Setup `G6`, Kickoff pp. 47–48 & 77, `CP05 §9`). **No step in §2–§3 may execute on a shared host before every gate in §1 is signed off.**

---

## 1. Mandatory Pre-Merge & Pre-Provisioning Gates

| Gate ID | Requirement | Owner | Current Status |
|---|---|---|---|
| `G-SYNC` | `georgia-tech/production` merged cleanly with latest `main` (`ec61390`), CI `test` stage green, `12/12` `W-05` legacy goldens matching | Tianyi / Bohan | **Done on branch** (`390cc2f` + `ec61390` + Sprint 3 reconciliation) |
| `L-01` | Session/membership authorization + `plantId -> vcpps_id` shim enforced on legacy `POST /rag/query` before `RAG_REPOSITORY=qdrant` is enabled | Niki | **Done in code** (`56fda20` / `b28203f`; zero fabricated evidence on failure) |
| `V-03` | Architecture review package (revised `.drawio`, `baseline-map.md`, replay correlation proof, representative matrix results) reviewed by Tiemac | Bohan / All | Package drafted; awaiting Tiemac sign-off |
| `Q-16` | Tiemac/Marek approval of Database VM `plant_knowledge` logical DB (outside `vcpps`) and internal-only `qdrant`, `embeddings`, and `rag-ingest` containers | All / Tiemac | Inactive specs in `bootstrap-knowledge.js` & `compose.proposed.yml`; awaiting sign-off |
| `Q-18` | Inspect existing `/app/models/live/` on WebServerVM with Marek before mounting `track1_live_models:/app/models/live:ro` (`DG-03`) | Tianyi / Marek | Open with Marek |
| `Q-07` | Server-side ERP Source-5 runtime `X-API-Key` and per-vCPPS `deploymentCode` bindings (`TAAIB_ERP_BINDINGS_FILE`) | Niki / Tiemac | Code ready (`23bc095`); disabled (`TAAIB_ERP_ENABLED=false`) until key issued |

---

## 2. Target Production Configuration (`DEP-01` / `CP05 §9`)

Apply only in the reviewed `main` merge request after §1 closes:

1. **Database VM (`plant_knowledge`, never `vcpps`):**
   - Inspect existing databases/collections first (`db.getMongo().getDBNames()`).
   - Provision least-privilege service credentials (`reader` for `ws-d`, `writer` for `rag-ingest` and `ws-b`/`ws-c` audit/buckets; **no** `dbAdmin` needed at runtime).
   - Run `mongosh "$TRACK1_ADMIN_MONGO_URI/plant_knowledge" scripts/track1-review/bootstrap-knowledge.js` once to create validators, scope indexes, and the 90-day TTL indexes on `agentic_evidence_replay` and `agentic_buckets`.
2. **WebServerVM Compose (`docker-compose.yml` — internal Docker network only, zero host port bindings):**
   - Merge reviewed `qdrant` (pinned digest, named volume `track1_qdrant_storage`), `embeddings` (baked `BAAI/bge-small-en-v1.5`, pinned HF revision), `rag-ingest` (`profiles: ["jobs"]`, `restart: "no"`), and optional `track1_live_models:/app/models/live:ro` from `scripts/track1-review/compose.proposed.yml` into root `docker-compose.yml` and `.gitlab-ci.yml` `deploy-webserver`.
   - Confirm `/internal/workbench/*` is **not** proxied by `intelligence/gateway` or `nginxapp`.
   - Confirm OIDC/gateway ingress strips/overwrites incoming `X-TAAIB-Tenant-ID` and `X-TAAIB-User-ID` headers from untrusted clients.
3. **Service Environment Variables:**
   - `ws-a` & `ws-a-worker`: `TAAIB_RELEASE_VERSION=<git-release-tag>`, `TRUST_GATEWAY_IDENTITY_HEADERS=true`, `TAAIB_MODELS_LIVE_DIR=/app/models/live` (once `Q-18`/`DG-03` artifacts are placed).
   - `ws-b`:
     - `TAAIB_WORKBENCH_ENVIRONMENT=production` (enforces fail-closed startup via `assert_production_security_switches`)
     - `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY=true`
     - `TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER=true`
     - `TAAIB_WORKBENCH_VERIFY_TLS=true`
     - `TAAIB_RELEASE_VERSION=<git-release-tag>` and `TAAIB_WORKBENCH_RELEASE_VERSION=<git-release-tag>`
     - `WS_A_BASE_URL=http://ws-a:8000`, `WS_C_BASE_URL=http://ws-c:8002`, `WS_D_BASE_URL=http://ws-d-rag:9000`
     - `TAAIB_WORKBENCH_AUDIT_STORE=mongo`, `TAAIB_WORKBENCH_MONGO_DATABASE=plant_knowledge` (only after `Q-16`)
   - `ws-c`:
     - `TAAIB_RELEASE_VERSION=<git-release-tag>`, `TRUST_GATEWAY_IDENTITY_HEADERS=true`
     - `WS_A_BASE_URL=http://ws-a:8000`, `EMBEDDINGS_URL=http://embeddings:8080`
     - `LLM_API_URL`, `LLM_API_TOKEN`, `LLM_VERIFY_TLS=true`
     - `TAAIB_ERP_ENABLED=true`, `TAAIB_ERP_BINDINGS_FILE=/run/secrets/erp-bindings.json` (only after `Q-07`)
   - `ws-d`:
     - Keep `RAG_REPOSITORY=mock` until `L-01` + `Q-16` + initial ingestion pass; then switch `RAG_REPOSITORY=qdrant` with `MONGO_DB_NAME=plant_knowledge`, `QDRANT_URL=http://qdrant:6333`, `EMBEDDINGS_URL=http://embeddings:8080`.

---

## 3. Post-Deploy Smoke Sequence (Kickoff pp. 47–48, 77, 80)

1. **Health & release parity:** Verify `GET /intelligence/health` and internal `ws-a`, `ws-b`, `ws-c` `/health` + `/intelligence/api/rag/workbench/status` return the exact `<git-release-tag>` (never `"unreleased"`).
2. **Startup security verification:** Confirm `ws-b` logs clean startup with `TAAIB_WORKBENCH_ENVIRONMENT=production` and zero published ports on `qdrant` (`6333`) or `embeddings` (`8080`) via `docker ps`.
3. **Scoped ingestion job:** Run explicit one-shot `docker compose run --rm rag-ingest sync ...` and `status` for approved vCPPS manuals; verify Qdrant point count equals active MongoDB `knowledge_cards` count per document.
4. **Platform non-regression (`W-05` & Kickoff p.77):** Smoke-check Keycloak login, AAS screens, subscription gate, Guided Workflow Steps 1–7, Plant Hierarchy `"Name (ID)"` labels, Overview KPIs/provenance badges, and GenAI Assistant Explain/Recommend/Draft-Logic.
5. **Five-source Workbench & isolation (`QA-3` / `S2`):** Run `scripts/track1-review/run_full_matrix_execute.py --mode http --base-url ... --api-prefix /intelligence/api/rag/workbench --token-env WORKBENCH_REVIEW_TOKEN`, verify cross-vCPPS canary refusal, `200`/`403` correlation-ID replay, and ERP `rag-audit` correlation ID in ERP diagnostics (once `Q-07` is active).

---

## 4. Non-Destructive Rollback Procedure

Trigger rollback immediately if any legacy route regresses against `W-05`, any cross-tenant/cross-vCPPS scope check fails, or `ws-a`/`ws-b`/`ws-c`/`ws-d` fails health checks:

1. **Immediate feature containment (no redeploy needed, < 2 min):**
   - Set `RAG_REPOSITORY=mock` on `ws-d` and `TAAIB_ERP_ENABLED=false` on `ws-b`/`ws-c`, then `docker compose up -d ws-d-rag ws-b ws-c`. Legacy `/rag/query` and `/agentic/*` immediately revert to pre-cutover mock/in-memory behavior while keeping the platform online.
2. **Full image & configuration rollback (< 5 min):**
   - Revert `main` to the previous green merge commit and re-run `deploy-webserver` (or redeploy the previous immutable image tags for `intelligence`, `ws-a`, `ws-a-worker`, `ws-b`, `ws-c`, `ws-d-rag`).
   - Verify `GET /intelligence/health` and the `W-05` golden check against `/agentic/*` and `/rag/query`.
3. **Strict data-preservation rule:**
   - **Never** drop `plant_knowledge` collections, delete `track1_qdrant_storage` / `track1_live_models` volumes, or touch the `vcpps` application database during rollback. Retained audit/replay and ingestion records are required for post-incident forensics and safe re-enablement.
