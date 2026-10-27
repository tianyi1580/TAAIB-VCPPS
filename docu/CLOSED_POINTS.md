# Platform closed points (history for humans + AI agents)

Short log of **finished** platform work. Prefer this over digging git alone.  
Still open → [`OPEN_POINTS.md`](./OPEN_POINTS.md).

---

## Timescale cutover checklist (original 1–10)

Source list from mid-cutover planning; status below is **as of 2026-09-30**.

### Done (infra → write path → Grafana)

1. **Infra Timescale** — TimescaleDB (Postgres+Timescale) beside Influx on Database VM; CI `deploy-database` brings it up; host port **6543**. Mongo unchanged.
2. **Node-RED dual-write** — PLC telemetry still → Influx (`basyx` + tenant DBs) **and** → Timescale tenant schemas `taaib_tenant_{8hex}.sensor_telemetry` (same naming idea as Influx DBs). Package: `node-red-contrib-postgresql`.
3. **Tenant schema isolation** — schemas for existing tenants; ensure-on-first-vCPPS for new tenants. Schema ≠ new database (Postgres schema inside DB `taaib_telemetry`).
4. **Grafana DS provisioning** — `dashboard/server` auto-creates per-tenant Grafana **Postgres/Timescale** datasource beside Influx (commit `c23ca5c`). Soft-skip if `TIMESCALE_*` unset so Influx path stays safe.
5. **Env placeholders** — `TIMESCALE_*` documented (`.env.example` + compose); Node-RED postgres contrib for writes.

### Formerly “in progress” — now closed

6. **WebServer `TIMESCALE_*` on `server`** (**was T4**) — compose + CI assert env on web deploy; live Grafana tenant orgs show Postgres/Timescale DS; Overview panels query Timescale (verified UI 2026-09-30, e.g. beverage line sensors/actuators).
7. **Grafana panel cutover** — Overview template **v9** Timescale SQL panels + single name·id vCPPS picker (not optional stub anymore for Overview).
8. **Intelligence** (**was T2**) — reads Timescale when configured; prod `intelligence-ws-a` `/ready` → `telemetry_backend: timescale` (not the nginx `intelligence` gateway).
9. **Network hardening `6543`** (**was T1**) — allowlist App `.82` + Web `.90` only; `raw PREROUTING` before Docker DNAT; systemd + `deploy-database` re-apply. See `README.md` / `scripts/timescale-6543-allowlist.sh`.
10. **pgAdmin Tier 3+** (**was T5**) — **superseded** by in-app **Telemetry Console** (Keycloak + L3+, SELECT-only). Dedicated pgAdmin+oauth not required.

---

## Intelligence Layer (2026-10-20)

- **CP00 PASS** — baseline + CCPP traces + gap list + working SLO (60s nginx / save-compute split). Server log for 13 Oct 504 waived (recreates). Detail: worklog 2026-10-20.
- **Gate A + CP01 PASS** — Timescale conformance on CCPP (289,920; `P10M1S4`; 0/906 gaps); Tire_Line A-G04; 504 mitigated. Live model **scores** deferred → still open [`OPEN_POINTS.md` I1](./OPEN_POINTS.md#i1-live-model-files-trained_modelpkl--scalerpkl). Detail: `intelligence-update/INTELLIGENCE_LAYER_WORKLOG.md`.
- **CP02 PASS** — hierarchy manifest/pages; largest live plant = CCPP; no 10k plant.
- **CP03 PASS** — external `ws-a-run-compute-worker` claims Mongo queued jobs; compute outside uvicorn. Evidence: `intelligence-update/evidence/2026-10-20-cp03-worker-started.png`, `…-cp03-worker-claimed-run.png`. Spark heap OOM on large windows stays a separate risk.
- **NEG-04** — revision conflict on hierarchy paging. Live Mongo mid-page mutate not used (plant immutable). Covered by unit test `test_revision_mismatch_when_document_equipment_changes`.
- **GenAI Failed to fetch (2026-10-20)** — `POST /intelligence/agentic/explain` → 200. Was gateway 308 on legacy `/api/agentic/*` + POST fetch. Evidence: `intelligence-update/evidence/2026-10-20-genai-explain-ok.png`. Not a slide-34 checkpoint.

## Other closed (same period)

- **T6** — Grafana Keycloak auto-login (`GF_AUTH_OAUTH_AUTO_LOGIN` default true; break-glass `/login?disableAutoLogin=true`).
- **BaSyx orphans** — admin scan/delete (BaSyx without Mongo).
- **Industry Starter delete** — hard-block when sim is starter source.
- **S1 Beverage FILLED** — pack under `industry-templates/automated_bevarage_bottling_line/`.
- **S2 Grain/Tire** — templates available; large Grain → SKU1-only if Mongo BSON ~16 MB.
- **Create vCPPS / large plants** — no full AAS `simulationHistoryMetadata` on create; Deploy/search cache merge fix.
- **G2 manual** — Platform Admin **Gateway Jobs** purge (orphans / aged terminal); delete-simulation cleans linked `aas_gateway_*` (was missing before).
- **Node-RED editor lock (Phase 1, 2026-10-07)** — Tenants: `/preprocessing`, `/dashboard`, `/plc-logic`, `/start-simulation` (nginx → Node-RED direct). Editor: oauth2 **`oidc`** + **`httpAdminMiddleware`** (`platform_super_admin`); **no `adminAuth`** (credentials form never SSO’d). Avoid `keycloak-oidc` without KC audience mapper (500 callback). **No L3+ read-only** — [`repo-context-and-operations.md`](../repo-context-and-operations.md).
- **Trial expiry runtime revoke (2026-10-07)** — Expire/suspend: Grafana org revoke + pause sims (`stopped`, keep starter) + feature suspend. Intelligence: gateway `auth_request` → `/api/subscription/internal/edge-access`. Streamsheets/LLM/Spark edge gate still open follow-up.

---

## Ops notes (keep true)

- Do **not** bind Timescale to `127.0.0.1:6543` — breaks cross-VM App/Web.
- Firewall allowlist is **host** work on `.83` only; not enforceable inside compose alone.
- After first install of allowlist systemd unit, pipeline re-start is enough; if WARN in CI logs, re-install script once on Database VM.
