# Rotate the InfluxDB admin token (`rotate-influx-token.sh`)

`influxdb/admin-token.json` (the InfluxDB 3 Core admin token) was tracked in git, and the same token was also
hard-coded in `docker-compose.yml` (ws-a, ws-a-run-compute-worker), `grafana/provisioning/datasources/influxdb.yml`,
`nginxdb/influx-token-proxy.conf` and `telegraf/telegraf.conf`. History is **not** rewritten, so the old token is
public for everyone with repo access and must be **revoked**. This MR removes every copy from the working tree and
adds a root script that rotates the token on the servers.

## What the MR changes in the repo

| Change | Why |
|---|---|
| `influxdb/admin-token.json` untracked + `.gitignore` | the file now exists on the server only |
| `nginxdb/influx-token-proxy.conf` -> `.conf.template`, token = `${INFLUX_ADMIN_TOKEN}` | rendered at container start by the official nginx image (envsubst, filter `^INFLUX_ADMIN_TOKEN$`, so nginx's own `$host` etc. are untouched) |
| telegraf: `token = "${INFLUX_TOKEN}"` + `INFLUX_TOKEN` env | read from root `.env` on .90 |
| grafana datasource: `Token $INFLUX_TOKEN` + `INFLUX_TOKEN` env | Grafana expands env vars in provisioning files; root `.env` on .82 |
| ws-a, ws-a-run-compute-worker: `INFLUX_TOKEN=${INFLUX_TOKEN:-}` | root `.env` on .90 |
| `scripts/host/influx-token-ensure.sh` + 3 CI lines | fail-closed guard (see below) |
| `scripts/host/rotate-influx-token.sh` (this runbook) | the rotation |

### Why a CI guard is needed
When the commit that stops tracking the file is checked out on the runner, git **deletes** the working-tree copy.
`deploy-database` therefore first runs `influx-token-ensure.sh db`: it restores `influxdb/admin-token.json` (0600) from the
still-running `influxdb` container (its bind mount keeps the old file alive) or from `INFLUX_ADMIN_TOKEN` in `.env`, and adds
`INFLUX_ADMIN_TOKEN` to `.env` when missing. `deploy-application` / `deploy-webserver` run `influx-token-ensure.sh consumer`: it
fails **before anything is changed** when `INFLUX_TOKEN` is missing in the root `.env` or InfluxDB answers 401/403 for it
(an unreachable DB VM only warns). No token value is ever printed.

## Who uses the token

| VM | Container | Reads it from |
|---|---|---|
| .83 DB | `influxdb` | `influxdb/admin-token.json` (only used at start-up for the `basyx` database check; Core ignores the file once an admin token exists) |
| .83 DB | `influx-token-proxy` (public influxdb.tiemac.com after Keycloak login) | `INFLUX_ADMIN_TOKEN` in `.env` (rendered into nginx.conf) |
| .83 DB | CI `deploy-database`, `prepare-backup-db-users.sh` | `.env` INFLUX_ADMIN_TOKEN / token file |
| .82 App | `grafana` (Main-org datasource) | `INFLUX_TOKEN` in `.env` |
| .82 App | `nodered` (`INFLUX_TOKEN`, `NODERED_INFLUX_AUTHORIZATION=Bearer ...`) | `INFLUX_TOKEN` in `.env` |
| .90 Web | `server` (dashboard API: creates tenant Influx databases, bootstraps tenant datasources) | `INFLUX_TOKEN` in `.env` |
| .90 Web | `telegraf` (writes MQTT telemetry to Influx) | `INFLUX_TOKEN` in `.env` |
| .90 Web | `ws-a`, `ws-a-run-compute-worker` (intelligence) | `INFLUX_TOKEN` in `.env` |
| .83 Mongo (data!) | `platform_configurations`: `influx_admin_token`, `influx_grafana_read_token`, `influx_read_token_<tenant>` | encrypted copies made by the `server` (bootstrapped from INFLUX_TOKEN) |
| .82 Grafana DB | one Influx datasource per tenant org | token copied from the Mongo entry above |

Not covered by the repo (manual use): Spark jobs in `pipelines/*` (take `INFLUX_TOKEN` from their environment) and any
personal scripts/notebooks that use the old token. Other secrets that are still hard-coded in compose
(`GATEWAY_API_KEY`, `API_KEY`/`TIEMAC_API_KEY` `tsk_...`, `LLM_API_TOKEN`) are **out of scope** here but should be next.

## How rotation works (InfluxDB 3 Core 3.8.2, tested)

* Core accepts several **named admin tokens**. The built-in `_admin` token can only be **regenerated** (old value rejected at once), not deleted.
* `--admin-token-file` is read only when **no** admin token exists. Editing the file does **not** rotate anything.
* So: (1) create a new named admin token `taaib-platform-<date>` while the old one still works, (2) switch all consumers to it
  (no downtime), (3) regenerate `_admin` which kills the exposed token. After that `_admin` lives only on .83 in the root-only
  token file; consumers use the named token and can be rotated again later without touching `_admin`.
* The token is generated **on the server**, written to a root-only file (0600) **before** anything else (it is shown only once),
  and is never printed (only length and a 12-char SHA-256 fingerprint). It reaches tools through environment variables, never argv.
  `.env` is edited in place (same owner/mode); backups are in `/root/taaib-influx-rotation/` (0600).

## Before merging (one-time checks, they print only a count)

On .82 and .90 (in the build dir) the root `.env` must contain a working `INFLUX_TOKEN`:

    grep -c '^INFLUX_TOKEN=.' /srv/gitlab-runner/builds/<id>/0/tiemac1/TAAIB-vCPPS/.env

`1` is good. If it is `0`, the deploy of that VM stops by design (nothing is changed). Ask before merging.

## Runbook (after the MR is merged and the three deploys are green)

1. **.83 dry-run** (changes nothing): `bash <build-dir>/scripts/host/rotate-influx-token.sh --dry-run`
2. **.83 stage** (old token still valid, zero downtime; only `influx-token-proxy` is recreated, a few seconds): `--stage`
3. **.83 show the token** on your terminal: `--print-token` (type `SHOW`). Select and copy it. Never paste it into chat.
4. **.90**: `bash <build-dir>/scripts/host/rotate-influx-token.sh --apply-consumer` -> paste into the **hidden** prompt, Enter.
   Recreates only `server telegraf ws-a ws-a-run-compute-worker` (`--no-deps --no-build`, no `--remove-orphans`).
5. **.82**: same command. Recreates only `grafana nodered`.
6. **.83 revoke**: `--revoke-old` (type `REVOKE`). The exposed token is rejected from this moment. The script checks old = 401,
   new `_admin` = 200, platform token = 200, proxy = 200.
7. **.83 tenants** (only after step 4): `--refresh-tenant-influx` (type `REFRESH`). Removes the stale encrypted copies in Mongo and
   marks READY tenants, so the `server` re-creates every tenant Grafana datasource from its new `INFLUX_TOKEN` within about a minute.
8. **verify**: `--verify` on .83, .82 and .90 (on .90 it also counts the tenant datasource refreshes in the server log).

Handing the token over (no SSH between the VMs): copy it from the .83 terminal (step 3), paste it into the hidden prompt of
step 4/5 (nothing is echoed), then **close the Notepad window without saving** if you used it as a scratch pad, and clear
the clipboard (copy any other text). Alternative without any copy: from your own machine,
`ssh root@.83 '<script> --print-token --stdout' | ssh root@.90 '<script> --apply-consumer --token-stdin'`.

## Downtime / risk

* Steps 1-3: none (proxy recreate: the Influx web login at influxdb.tiemac.com is unavailable for a few seconds).
* Steps 4-5: the containers listed are recreated: `server` (dashboard API) and `nodered` about 10-30 s, `grafana`, `telegraf`
  seconds. Telegraf buffers up to 10 000 points while it is down. Both tokens work during the whole window, so nothing gets 401.
* Step 6: nothing that was switched is affected. **Anything still holding the old token (Spark jobs, notebooks, a forgotten VM) gets 401.**
* Tenant Grafana datasources keep the old token until step 7; between step 6 and 7 tenant dashboards show a data-source error
  for at most a minute or two after step 7 runs. Run 7 right after 6.
* If `server` is recreated *after* step 7 with an old `.env` it would copy the old token back into Mongo (and be rejected). Keep the order.

## Rollback

* Before `--revoke-old`: `--rollback` on .83 deletes the new token, restores `INFLUX_ADMIN_TOKEN` in `.env` and recreates the proxy.
  `--rollback` on .82/.90 restores the previous `INFLUX_TOKEN` and recreates the same services (refuses when the previous token is already rejected, unless `--yes`).
* After `--revoke-old` the exposed token cannot and must not be restored. Roll forward: fix a consumer with `--apply-consumer`.
* Emergency (all admin tokens lost): start `influxdb` once with `INFLUXDB3_ADMIN_TOKEN_RECOVERY_HTTP_BIND_ADDR=127.0.0.1:8182`
  and run `influxdb3 create token --admin --regenerate --host http://127.0.0.1:8182` inside the container. That endpoint is unauthenticated; remove it again afterwards.

## Cleaning up afterwards

`/root/taaib-influx-rotation/old-token` is the already-public, now revoked token (kept only so `--verify` can re-prove it is
rejected); delete it whenever you like. `env.*.bak` contain secrets: delete after you are happy. The old token still exists in git history, which is harmless once revoked.
