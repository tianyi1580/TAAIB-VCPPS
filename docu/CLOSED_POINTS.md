# Platform closed points (history for humans + AI agents)

Short log of **finished** platform work. Prefer this over digging git alone.  
Still open → [`OPEN_POINTS.md`](./OPEN_POINTS.md).

Format: `ID — one-line what / where to look`.

---

## 2026-09 — Timescale cutover + hardening

- **T1** — Timescale host port `6543` allowlist on Database VM (`.83`): only App `.82` + Web `.90`. Docker DNAT rewrites port so INPUT/`DOCKER-USER --dport 6543` never matched; fixed with `iptables -t raw` chain `TAAIB-TS-6543` **before** DNAT. Script `scripts/timescale-6543-allowlist.sh` + systemd; `deploy-database` in `.gitlab-ci.yml` re-applies after compose. Docs: `README.md` → TimescaleDB firewall.
- **T2** — Intelligence telemetry backend = Timescale (`intelligence-ws-a` `/ready` → `telemetry_backend: timescale`). Check **ws-a**, not nginx `intelligence` gateway.
- **T5** — Dedicated pgAdmin UI dropped; use in-app **Telemetry Console** (Keycloak + Level 3+, SELECT-only). Path: Browser → `.90` → `.83:6543`.
- **T6** — Grafana Keycloak auto-login: `GF_AUTH_OAUTH_AUTO_LOGIN` default true; break-glass `/login?disableAutoLogin=true`. Compose + `.env.example`.
- **Grafana Overview v9** — single vCPPS picker showing friendly name + id (`__text`/`__value`); Timescale panels.
- **BaSyx orphans** — admin scan/delete orphans (BaSyx without Mongo) via dashboard admin tab + `basyxOrphanService`.
- **Industry Starter delete** — hard-block delete when simulation is Industry Starter source (even force).
- **S1 Beverage FILLED** — `industry-templates/automated_bevarage_bottling_line/*_FILLED.xlsx` import path for marked starter.
- **S2 Grain/Tire packs** — templates under `industry-templates/`; large Grain → SKU1-only if BSON limit.
- **Create vCPPS / large plants** — stop attaching full AAS `simulationHistoryMetadata` on create (Mongo ~16 MB BSON); search/cache merge fixed after Deploy cleared `start-simulation` cache.
- **Timescale dual-write + Grafana tenant DS** — Node-RED dual-write; WebServer `TIMESCALE_*` on `server`; tenant Postgres DS provisioning (CI asserts env on web deploy).

---

## Ops notes (keep true)

- Do **not** bind Timescale to `127.0.0.1:6543` — breaks cross-VM App/Web.
- Firewall allowlist is **host** work on `.83` only; not enforceable inside compose alone.
- After first install of allowlist systemd unit, pipeline re-start is enough; if WARN in CI logs, re-install script once on Database VM.
