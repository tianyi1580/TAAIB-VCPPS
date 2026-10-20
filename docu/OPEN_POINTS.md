# Platform open points (telemetry, Grafana, hardening)

Living checklist of **still open / deferred** items.  
**Done history:** [`CLOSED_POINTS.md`](./CLOSED_POINTS.md) (includes original Timescale cutover 1–10).

---

## Telemetry / Timescale / Influx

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

**Status:** open  
**Priority:** low while CP03 is with the other developer  

**Closed already:** NEG-04 (unit test + immutable plant — see CLOSED_POINTS / worklog 2026-10-20).  

**Still open for CP04 later:** other NEG-* (e.g. Timescale down after save), resource notes on CCPP, formal CP04 PASS. Do not invent a 10k plant. Do not touch run_jobs / Spark while CP03 is in flight.

---

## Hygiene (optional)

- Remove dead Influx UI emphasis once Timescale is default everywhere; keep dual-write until confirmed stable.
- Grain / large starters: prefer SKU1-only FILLED packs if Mongo BSON ~16 MB limit bites.
