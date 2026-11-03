# Platform open points (telemetry, Grafana, hardening)

Living checklist of **still open / deferred** items.  
**Done history:** [`CLOSED_POINTS.md`](./CLOSED_POINTS.md) (includes original Timescale cutover 1–10).

---

## Telemetry / Timescale / Influx

### T1-temp. TimescaleDB TCP `6543` allowlist temporarily opened for student local development

**Status:** open (temporary dev override — re-lock after Intelligence Layer dev phase)  
**Priority:** high (security hardening before final production lock)

Port `6543` on Database VM (`45.17.104.83`) is temporarily open (`taaib-timescale-6543-allowlist.service` disabled and `TAAIB-TS-6543` raw chain flushed) so the Intelligence Layer team can query TimescaleDB directly from local dev environments using the read-only PostgreSQL role `taaib_students_ro` (`pg_read_all_data`).

**To close & restore lockdown when local dev finishes:**
1. Re-enable and start the allowlist on `.83`:
   ```bash
   sudo systemctl enable --now taaib-timescale-6543-allowlist.service
   sudo /usr/local/sbin/taaib-timescale-6543-allowlist.sh
   ```
2. Optionally drop or lock the shared student read-only role:
   ```bash
   docker exec -i timescaledb psql -U taaib_admin -d taaib_telemetry -c "ALTER ROLE taaib_students_ro NOLOGIN;"
   ```
*(Note: `.gitlab-ci.yml` `deploy-database` **temporarily skips** the allowlist re-apply while this T1-temp window is open. When closing T1-temp, uncomment that step again so every `main` deploy to `.83` re-locks `6543`.)*

---

### T3. Grafana Overview — stale vCPPS IDs (No data)

**Status:** open (UX)  
**Priority:** medium

Dropdown can list old `vcpps_id` from Timescale history after Mongo delete → “No data” in Last 1h.

**Options later:** filter to `vcpps_labels` / last N days, or purge Timescale on vCPPS delete.

Template **v9** already uses Timescale panels + name·id labels (live Overview OK when sim exists).

---

## AAS Projection Gateway

See also `aas-projection-gateway/OPEN_POINTS.md`.

### G1. Dashboard `/aas-gateway/*` proxy does not validate JWT

**Status:** open  
**Priority:** medium

`gatewayProxy.js` only checks Bearer is **present**, not signature/expiry. Port `4000` exposure + fake Bearer = bypass of Keycloak at the proxy layer (gateway still has API key / network assumptions).

---

### G2. Gateway retention / purge (30 days)

**Status:** partial — **manual admin purge done**; auto cron still deferred  
**Priority:** auto-cron before heavy production load  

**Done:** Platform Admin → **Gateway Jobs** tab (`gatewayJobPurgeService`): scan + purge with safety gates (never active/in-use statuses; default **orphans only** = sim/vCPPS already gone). Also: **delete-simulation** now purges linked `aas_gateway_*` jobs (previously left debris). Never deletes `aas_gateway_api_keys`.  

**Still open:** automatic daily purge of terminal jobs older than 30 days (even when sim still live). Details: gateway OPEN_POINTS §7.

---

### G3. Operator retry/cancel job endpoints

**Status:** deferred  
**Priority:** post-B3  

Missing `POST /jobs/{id}/retry` and `POST /jobs/{id}/cancel`. Without cancel, an active save lock blocks a second save for the same sim name — workaround: new process name per test. Details: gateway OPEN_POINTS §6.

---

## Subscription edge hosts

### E1. Edge-access gate for streamsheets / llm-ui / spark-master

**Status:** open  
**Priority:** medium (intelligence done 2026-10-07)

`intelligence.tiemac.com` uses nginx `auth_request` → `/api/subscription/internal/edge-access` after oauth2.  
Same pattern still needed for `streamsheets.tiemac.com`, `llm-ui.tiemac.com`, `spark-master.tiemac.com` (today: Keycloak login only). Grafana covered by org revoke on expire/suspend.

---

## Intelligence Layer (Gate A / CP01)

Tracked in detail: `docu/intelligence-update/INTELLIGENCE_LAYER_WORKLOG.md`.

### I1. Live model files (`trained_model.pkl` / `scaler.pkl`)

**Status:** open — deferred (ML / deploy). **Does not block Gate A or CP01.**  
**Priority:** medium (scores when ML delivers)  
**Owns:** anomaly / forecast / PdM **scores** only. Slide 17 MIG-15/16. **Not** CP02. **Not** CP03 job queue.  
**Closed without this item:** Gate A + **CP01 PASS** 2026-10-20 — see worklog entry *Gate A / CP01 PASS (models waived → I1)*.

**Still missing on the live Intelligence host (when someone wants real scores):**

- `/app/models/live/anomaly/trained_model.pkl` + `scaler.pkl`
- Same for forecast / PdM under `models/live/{forecast,pdm}/`

**Already correct (MIG-16):** UI says model unavailable; no fabricated score. That is enough for Gate A close. Dropping `.pkl` later is this open point, not a reopen of CP01.

### I2. CP04 remainder (after NEG-04)

**Status:** in progress (started 2026-10-30)  
**Priority:** next after CP03 PASS (2026-10-20)  

**Closed already:** NEG-04 (unit test + immutable plant — see CLOSED_POINTS / worklog 2026-10-20).  

**Done so far:** Timescale-down-after-save preflight; CCPP resource notes + Spark heap fail class; e2e checklist + **live CCPP matrix filled 2026-11-02** on `main` @ `69f1804` (window 31 Oct 10:00–14:00, 289,920; Current / Timescale / 0 of 906) — see `CP04_CCPP_E2E_EVIDENCE.md` + `evidence/2026-11-02-cp04-*`.  

**Still open for CP04:** other NEG-* (confirm against deck slide 33); **formal CP04 PASS** after review. Live Tire_Line E7 done 2026-11-02. Do not invent a 10k plant.

### I3. CP05 Release validation (Intelligence Layer)

**Status:** in progress (started 2026-11-02)  
**Priority:** after CP04 evidence review (may proceed in parallel on pack/gaps)  
**Not** Azure Backup CP05.

**Done so far:** `CP05_RELEASE_EVIDENCE.md` filled (RG-01…07, OBS-01, NEG-01…06); `CP05_ROLLBACK_RUNBOOK.md` paper dry-run ticked; `backend/tests/test_cp05_release_gaps.py`; combined pytest **61 passed**; Keycloak auth-gate noted.

**Reuse:** RG-01…05 from CP01–CP04 / 2026-11-02 live e2e.  

**Still open for CP05:** **formal CP05 PASS** after Marek GO (optional live Network/`run_id` SS or staging rollback only if he requires). Do not invent a 10k plant. I1 models stay separate.

---

## Hygiene (optional)

- Remove dead Influx UI emphasis once Timescale is default everywhere; keep dual-write until confirmed stable.
- Grain / large starters: prefer SKU1-only FILLED packs if Mongo BSON ~16 MB limit bites.

