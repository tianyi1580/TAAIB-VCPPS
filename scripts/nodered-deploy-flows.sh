#!/bin/sh
# Deploy nodered/flows.json to the live Node-RED on this host via the Admin API.
# Backup -> POST /flows (full) -> health check; restore the backup on failure.
# Does not print flow contents or credentials. Requires the call to come from
# inside the container (127.0.0.1:1880); see nodered/admin-auth-keycloak.js.
set -eu

CONTAINER="${NODERED_CONTAINER:-nodered}"
SRC="${NODERED_FLOWS_SRC:-nodered/flows.json}"
KEEP="${NODERED_FLOWS_BACKUP_KEEP:-20}"

log() { echo "[nodered-flows] $*"; }
die() { echo "[nodered-flows] ERROR: $*" >&2; exit 1; }

[ -f "$SRC" ] || die "missing $SRC"

if [ "$(docker inspect --format='{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" != "true" ]; then
    die "container $CONTAINER is not running"
fi

# Timestamped backup of the live file (same pattern as apply-host.sh). Contents never printed.
BACKUP_NAME=$(docker exec -u 0 "$CONTAINER" sh -c '
set -eu
ts=$(date +%Y%m%d%H%M%S)
f=/data/flows.json
[ -f "$f" ] || { echo "MISSING"; exit 0; }
cp -p "$f" "$f.bak-$ts"
ls -1 "$f".bak-* 2>/dev/null | sort -r | tail -n +$(( '"$KEEP"' + 1 )) | while read -r old; do
    rm -f "$old"
    echo "pruned $(basename "$old")" >&2
done
echo "flows.json.bak-$ts"
') || die "backup failed"
[ -n "$BACKUP_NAME" ] || die "backup produced no name"
if [ "$BACKUP_NAME" = "MISSING" ]; then
    die "/data/flows.json is missing; refusing to deploy"
fi
log "backup $BACKUP_NAME"

# Copy repo flows into the container (not onto /data yet — Admin API is the deploy path).
docker cp "$SRC" "$CONTAINER":/tmp/flows-deploy.json
docker exec -u 0 "$CONTAINER" chown node-red:node-red /tmp/flows-deploy.json

# POST /flows and GET /flows via node (curl is not in the image). Never print bodies.
deploy_flows() {
    # $1 = path inside the container
    docker exec "$CONTAINER" node -e '
const fs = require("fs");
const http = require("http");
const file = process.argv[1];
const body = fs.readFileSync(file);
const req = http.request({
    host: "127.0.0.1",
    port: 1880,
    path: "/flows",
    method: "POST",
    headers: {
        "Content-Type": "application/json",
        "Content-Length": body.length,
        "Node-RED-Deployment-Type": "full"
    }
}, (res) => {
    res.resume();
    res.on("end", () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
            console.log("POST /flows " + res.statusCode);
            process.exit(0);
        }
        console.error("POST /flows failed: HTTP " + res.statusCode);
        process.exit(1);
    });
});
req.on("error", (err) => { console.error("POST /flows error: " + err.message); process.exit(1); });
req.end(body);
' "$1"
}

health_ok() {
    docker exec "$CONTAINER" node -e '
const http = require("http");
const req = http.request({ host: "127.0.0.1", port: 1880, path: "/flows", method: "GET" }, (res) => {
    res.resume();
    res.on("end", () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
            console.log("GET /flows " + res.statusCode);
            process.exit(0);
        }
        console.error("GET /flows failed: HTTP " + res.statusCode);
        process.exit(1);
    });
});
req.on("error", (err) => { console.error("GET /flows error: " + err.message); process.exit(1); });
req.end();
'
    health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$CONTAINER" 2>/dev/null || echo unknown)
    if [ "$health" != "healthy" ] && [ "$health" != "none" ]; then
        echo "container health=$health" >&2
        return 1
    fi
    return 0
}

rollback() {
    log "rolling back to $BACKUP_NAME"
    if deploy_flows "/data/$BACKUP_NAME"; then
        log "rollback POST /flows ok"
        return 0
    fi
    log "rollback POST failed; restoring file and restarting $CONTAINER"
    docker exec -u 0 "$CONTAINER" sh -c "cp -p /data/$BACKUP_NAME /data/flows.json && chown node-red:node-red /data/flows.json"
    docker restart "$CONTAINER" >/dev/null
    log "restarted $CONTAINER after file restore"
}

if ! deploy_flows /tmp/flows-deploy.json; then
    rollback || true
    die "deploy failed; rollback attempted"
fi

# Give Node-RED a moment to start the new flows, then check.
sleep 3
if ! health_ok; then
    rollback || true
    die "health check failed; rollback attempted"
fi

log "deployed $SRC (health ok)"
