# Node-RED Admin API and flow deploy

For Antigravity and other developers working on TAAIB-vCPPS. Production Node-RED runs on the Application VM (.82), port `1880` bound to `127.0.0.1` only.

## Workflow (source of truth is Git)

1. Edit `nodered/flows.json` in a Git branch (keep node ids stable; do not put secrets in the file).
2. Open a merge request to `main` and get a Maintainer to merge it.
3. CI job `deploy-application` runs `scripts/nodered-deploy-flows.sh` on .82:
   - timestamped backup of live `/data/flows.json` (and prunes old backups);
   - `POST /flows` with header `Node-RED-Deployment-Type: full` to `http://127.0.0.1:1880` **from inside the `nodered` container**;
   - health check (`GET /flows` and container health);
   - on failure, rollback from the backup (POST, or file restore + restart).

Do not edit production flows in the editor and leave them only on the server. A later CI deploy will overwrite `/data/flows.json` with the repo file. If you must try something in the editor, export back to git (or re-apply from git) before the next deploy.

## Who can call the Admin API

- **adminAuth is disabled.** Editor and Admin API access from outside the container is gated by oauth2-proxy plus `httpAdminMiddleware` in `nodered/admin-auth-keycloak.js` (Keycloak role `platform_super_admin`).
- **Loopback only inside the container:** requests to `127.0.0.1:1880` from *inside* `nodered` are allowed so CI can deploy. Other containers on the Docker network still hit the middleware.
- There is no extra admin token to set in `.env` for this path.

## Read-only calls (from .82)

The Node-RED image may not include `curl`. Use Node from inside the container (same approach as the deploy script). Examples:

```sh
# List all flows (large). Do not paste the output into tickets if it may contain leftover secrets.
docker exec nodered node -e 'require("http").get("http://127.0.0.1:1880/flows",r=>{let b="";r.on("data",d=>b+=d);r.on("end",()=>console.log(r.statusCode,b.length+" bytes"));})'

# One flow / tab by id
docker exec nodered node -e 'require("http").get("http://127.0.0.1:1880/flow/TAB_OR_FLOW_ID",r=>{let b="";r.on("data",d=>b+=d);r.on("end",()=>console.log(r.statusCode+"\n"+b));})'

# Installed node types
docker exec nodered node -e 'require("http").get("http://127.0.0.1:1880/nodes",r=>{let b="";r.on("data",d=>b+=d);r.on("end",()=>console.log(r.statusCode,b.length+" bytes"));})'

# Runtime settings (no credentials). Useful as a cheap health check.
docker exec nodered node -e 'require("http").get("http://127.0.0.1:1880/settings",r=>{let b="";r.on("data",d=>b+=d);r.on("end",()=>console.log(r.statusCode+"\n"+b));})'
```

Replace `TAB_OR_FLOW_ID` with a tab or flow id from `nodered/flows.json`. Prefer `GET`; use `POST /flows` only via the CI script.

## Verify live matches the repo

On .82, in the GitLab runner checkout (or any up-to-date clone of `main`):

```sh
docker exec nodered md5sum /data/flows.json
md5sum nodered/flows.json
```

The hashes should match after a successful CI deploy (the script posts the repo file as-is). If they differ, someone may have deployed from the editor, or a deploy failed and rolled back.

## Secrets stay in environment, not in `flows.json`

Compose builds or injects these into the `nodered` service. Do not put values in git or in the flow file:

- `NODERED_MONGO_URI` (composed from `MONGO_*`; the mongodb4 `uri` field must be exactly `${NODERED_MONGO_URI}`)
- `GRAFANA_INTERNAL_API_KEY` (function nodes: `env.get('GRAFANA_INTERNAL_API_KEY')`)
- `NODERED_INFLUX_AUTHORIZATION` (composed as `Bearer ${INFLUX_TOKEN}`)
- `TIMESCALE_PASSWORD` (Timescale nodes / env)

Set the root names (`MONGO_*`, `GRAFANA_INTERNAL_API_KEY`, `INFLUX_TOKEN`, `TIMESCALE_PASSWORD`) in the Application VM `.env`. Do not set `NODERED_MONGO_URI` or `NODERED_INFLUX_AUTHORIZATION` there — docker-compose builds them.

## Known limitation / recommendation

A single `nodered/flows.json` is hard to review and hard to track. It is one large file, and AI or editor edits often produce a huge diff even when only a few nodes changed. Previously, Marek split nodes into separate files (per tab and per function) so a change could be checked by hand. A later improvement should re-introduce that split plus a CI round-trip (split for the merge request, join back to one JSON before `POST /flows`) so reviews stay readable without changing the runtime format.
