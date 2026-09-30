# Platform open points (telemetry, Grafana, hardening)

Living checklist of **still open / deferred** items.  
**Done history:** [`CLOSED_POINTS.md`](./CLOSED_POINTS.md).

---

## Telemetry / Timescale / Influx

### T3. Grafana Overview — stale vCPPS IDs (No data)

**Status:** open (UX)  
**Priority:** medium

Dropdown uses `DISTINCT vcpps_id` from Timescale (any history). Deleted Mongo sims leave orphan IDs → “No data” in Last 1h.

**Options later:** filter to `vcpps_labels` / last N days, or purge Timescale on vCPPS delete.

Template **v9** already uses Timescale panels + name·id labels.

---

### T4. WebServer `TIMESCALE_*` for Grafana DS provisioning

**Status:** verify on prod (CI asserts vars on `server`)  
**Priority:** low if tenant orgs already show Postgres/Timescale DS

---

## AAS Projection Gateway

See also `aas-projection-gateway/OPEN_POINTS.md`.

### G1. Dashboard `/aas-gateway/*` proxy does not validate JWT

**Status:** open  
**Priority:** medium

`gatewayProxy.js` only checks Bearer is **present**, not signature/expiry. Port `4000` exposure + fake Bearer = bypass of Keycloak at the proxy layer (gateway still has API key / network assumptions).

---

### G2. Gateway retention / purge (30 days)

**Status:** deferred  
**Priority:** before heavy production load  

See gateway OPEN_POINTS §7.

---

### G3. Operator retry/cancel job endpoints

**Status:** deferred  
**Priority:** post-B3

---

## Hygiene (optional)

- Remove dead Influx UI emphasis once Timescale is default everywhere; keep dual-write until confirmed stable.
- Grain / large starters: prefer SKU1-only FILLED packs if Mongo BSON ~16 MB limit bites.
