#!/bin/sh
# Apply CP12.2 Node-RED host files onto the live nodered_data volume.
# Idempotent: copies and edits only when missing or different.
# Designed so a rebuilt Node-RED or a brand-new server with an empty
# nodered_data volume ends up the same as an already-patched host.
#
# Source of truth is baked into the image at /opt/taaib-cp122/ (and the
# group2 host-service.js at /opt/taaib-cp122-palettes/...). Dockerfile COPY
# into /data only seeds an empty volume; this script syncs existing volumes
# after every deploy-application `up -d`.
#
# Does not print settings.js, env, or unfiltered logs.
set -eu

CONTAINER="${NODERED_CONTAINER:-nodered}"
HOOKS_SRC="/opt/taaib-cp122/settings-hooks.candidate.js"
WAIT_SECS="${CP122_VERIFY_WAIT_SECS:-90}"

log() { echo "[cp122-apply] $*"; }

die() {
    echo "[cp122-apply] ERROR: $*" >&2
    exit 1
}

wait_running() {
    n=0
    while [ "$n" -lt 30 ]; do
        if [ "$(docker inspect --format='{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" = "true" ]; then
            return 0
        fi
        n=$((n + 1))
        sleep 2
    done
    die "container $CONTAINER is not running"
}

filtered_logs() {
    since_arg="${1:-}"
    if [ -n "$since_arg" ]; then
        docker logs --since "$since_arg" "$CONTAINER" 2>&1 || true
    else
        docker logs --tail 4000 "$CONTAINER" 2>&1 || true
    fi | grep -E '\[taaib-cp122\]|Started flows|Error loading settings|host hooks' | grep -v BaSyx || true
}

verify_hooks() {
    mode="$1"
    if [ "$mode" = "recent" ]; then
        elapsed=0
        while [ "$elapsed" -lt "$WAIT_SECS" ]; do
            lines=$(filtered_logs 3m)
            if echo "$lines" | grep -q '\[taaib-cp122\] host hooks registered' \
                && echo "$lines" | grep -q 'Started flows'; then
                echo "$lines" | grep -E '\[taaib-cp122\] host hooks registered|Started flows|Error loading settings' | head -20
                log "verified: CP12.2 host hooks registered and flows started"
                return 0
            fi
            if echo "$lines" | grep -q 'Error loading settings'; then
                echo "$lines" | grep -E 'Error loading settings|\[taaib-cp122\]|host hooks' | head -20
                return 1
            fi
            sleep 5
            elapsed=$((elapsed + 5))
        done
        echo "$lines" | grep -E '\[taaib-cp122\]|Started flows|Error loading settings|host hooks' | head -20
        return 1
    fi
    lines=$(filtered_logs)
    echo "$lines" | grep -E '\[taaib-cp122\] host hooks registered|Started flows|Error loading settings' | tail -10
    echo "$lines" | grep -q '\[taaib-cp122\] host hooks registered'
}

rollback_settings() {
    log "rolling back /data/settings.js from backup and restarting $CONTAINER"
    docker exec -u 0 "$CONTAINER" sh -c '
        set -eu
        if [ -f /data/settings.js.pre-apply-last ]; then
            cp /data/settings.js.pre-apply-last /data/settings.js
        elif [ -f /data/settings.js.pre-cp122.bak ]; then
            cp /data/settings.js.pre-cp122.bak /data/settings.js
        else
            echo "[cp122-apply] ERROR: no settings.js backup to restore" >&2
            exit 1
        fi
    '
    docker restart "$CONTAINER" >/dev/null
}

# --- in-container apply (writes only as root, then chowns to node-red) ---
apply_inner() {
    docker exec -u 0 "$CONTAINER" sh -s <<'INNER'
set -eu

log() { echo "[cp122-apply] $*"; }

CHANGED=0
RESTART=0
SETTINGS_TOUCHED=0

file_hash() {
    sha256sum "$1" | awk '{print $1}'
}

sync_file() {
    src="$1"
    dst="$2"
    bak="${3:-}"
    if [ ! -f "$src" ]; then
        echo "[cp122-apply] ERROR: missing source $src" >&2
        exit 1
    fi
    mkdir -p "$(dirname "$dst")"
    if [ -f "$dst" ]; then
        if [ "$(file_hash "$src")" = "$(file_hash "$dst")" ]; then
            log "unchanged $(basename "$dst")"
            return 0
        fi
        if [ -n "$bak" ] && [ ! -f "$bak" ]; then
            cp "$dst" "$bak"
            log "backed up $dst -> $bak"
        fi
    fi
    cp "$src" "$dst"
    chown node-red:node-red "$dst"
    chmod 644 "$dst"
    CHANGED=1
    log "updated $dst"
    return 0
}

insert_before_body() {
    html="$1"
    needle="$2"
    tag="$3"
    if [ ! -f "$html" ]; then
        log "WARN: $html is missing; skipping script tag $needle"
        return 0
    fi
    if grep -qF "$needle" "$html"; then
        log "script tag already present: $needle in $html"
        return 0
    fi
    if ! grep -qi '</body>' "$html"; then
        echo "[cp122-apply] ERROR: $html has no </body> to insert before" >&2
        exit 1
    fi
    bak="${html}.pre-cp122.bak"
    if [ ! -f "$bak" ]; then
        cp "$html" "$bak"
        log "backed up $html -> $bak"
    fi
    tmp="${html}.cp122.tmp"
    awk -v tag="$tag" '
        tolower($0) ~ /<\/body>/ && !done {
            print tag
            done = 1
        }
        { print }
    ' "$html" > "$tmp"
    mv "$tmp" "$html"
    chown node-red:node-red "$html"
    chmod 644 "$html"
    CHANGED=1
    log "inserted script tag $needle into $html"
}

if [ ! -f /opt/taaib-cp122/settings-hooks.candidate.js ] || [ ! -f /opt/taaib-cp122/calculator-client.js ]; then
    echo "[cp122-apply] ERROR: baked /opt/taaib-cp122 files missing; rebuild the nodered image" >&2
    exit 1
fi

if [ ! -f /data/settings.js ]; then
    echo "[cp122-apply] ERROR: /data/settings.js is missing" >&2
    exit 1
fi

if ! grep -q 'createTaaibHostHooks' /data/settings.js; then
    echo "[cp122-apply] ERROR: /data/settings.js lacks createTaaibHostHooks; refusing to append CP12.2 hooks" >&2
    exit 2
fi

mkdir -p /data/cp122
chown node-red:node-red /data/cp122

hooks_before=""
if [ -f /data/cp122/settings-hooks.candidate.js ]; then
    hooks_before=$(file_hash /data/cp122/settings-hooks.candidate.js)
fi
client_before=""
if [ -f /data/cp122/calculator-client.js ]; then
    client_before=$(file_hash /data/cp122/calculator-client.js)
fi

sync_file /opt/taaib-cp122/settings-hooks.candidate.js /data/cp122/settings-hooks.candidate.js
sync_file /opt/taaib-cp122/calculator-client.js /data/cp122/calculator-client.js

hooks_after=$(file_hash /data/cp122/settings-hooks.candidate.js)
client_after=$(file_hash /data/cp122/calculator-client.js)
if [ "$hooks_before" != "$hooks_after" ] || [ "$client_before" != "$client_after" ]; then
    RESTART=1
fi

if grep -q 'cp122/settings-hooks' /data/settings.js; then
    log "settings.js already requires CP12.2 hooks"
else
    if [ ! -f /data/settings.js.pre-cp122.bak ]; then
        cp /data/settings.js /data/settings.js.pre-cp122.bak
        log "created /data/settings.js.pre-cp122.bak"
    fi
    cp /data/settings.js /data/settings.js.pre-apply-last
    printf '\n%s\n' 'require("./cp122/settings-hooks.candidate.js")(module.exports);' >> /data/settings.js
    SETTINGS_TOUCHED=1
    CHANGED=1
    RESTART=1
    log "appended CP12.2 require line to settings.js"
fi

if [ ! -d /data/node_modules/node-red-contrib-taaib-group2-engine ]; then
    log "WARN: group2-engine package dir missing in the volume; skipping host-service.js patch"
elif [ ! -f /opt/taaib-cp122-palettes/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js ]; then
    log "WARN: baked group2 host-service.js missing; skipping"
else
    g2_before=""
    if [ -f /data/node_modules/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js ]; then
        g2_before=$(file_hash /data/node_modules/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js)
    fi
    sync_file \
        /opt/taaib-cp122-palettes/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js \
        /data/node_modules/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js \
        /data/node_modules/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js.cp07.bak
    g2_after=$(file_hash /data/node_modules/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js)
    if [ "$g2_before" != "$g2_after" ]; then
        RESTART=1
    fi
fi

for src in /opt/taaib-cp122/ui/plc-logic/*.mjs; do
    [ -f "$src" ] || continue
    sync_file "$src" "/data/uibuilder/plc-logic/src/$(basename "$src")"
done
for src in /opt/taaib-cp122/ui/dashboard/*.mjs; do
    [ -f "$src" ] || continue
    sync_file "$src" "/data/uibuilder/dashboard/src/$(basename "$src")"
done

insert_before_body /data/uibuilder/plc-logic/src/index.html \
    "nextgen-operator-workbenches.mjs" \
    '    <script type="module" src="./nextgen-operator-workbenches.mjs"></script>'
insert_before_body /data/uibuilder/plc-logic/src/index.html \
    "startup-config-dashboard.mjs" \
    '    <script type="module" src="./startup-config-dashboard.mjs"></script>'
insert_before_body /data/uibuilder/dashboard/src/index.html \
    "nextgen-operator-workbenches.mjs" \
    '    <script type="module" src="./nextgen-operator-workbenches.mjs"></script>'

echo "CHANGED=$CHANGED"
echo "RESTART=$RESTART"
echo "SETTINGS_TOUCHED=$SETTINGS_TOUCHED"
INNER
}

wait_running

if ! docker exec -u 0 "$CONTAINER" test -f "$HOOKS_SRC"; then
    die "baked $HOOKS_SRC missing inside $CONTAINER; rebuild the nodered image"
fi

log "syncing CP12.2 host files inside $CONTAINER"
status=$(apply_inner)
echo "$status" | grep -E '^\s*\[cp122-apply\]|^CHANGED=|^RESTART=|^SETTINGS_TOUCHED=' || true

CHANGED=$(echo "$status" | awk -F= '/^CHANGED=/ {print $2; exit}')
RESTART=$(echo "$status" | awk -F= '/^RESTART=/ {print $2; exit}')
SETTINGS_TOUCHED=$(echo "$status" | awk -F= '/^SETTINGS_TOUCHED=/ {print $2; exit}')
CHANGED=${CHANGED:-0}
RESTART=${RESTART:-0}
SETTINGS_TOUCHED=${SETTINGS_TOUCHED:-0}

if [ "$RESTART" = "1" ]; then
    log "restarting $CONTAINER because settings, hooks, or host-service.js changed"
    docker restart "$CONTAINER" >/dev/null
    wait_running
    if ! verify_hooks recent; then
        log "verification failed after restart"
        if [ "$SETTINGS_TOUCHED" = "1" ] || [ "$RESTART" = "1" ]; then
            rollback_settings || true
        fi
        die "did not see '[taaib-cp122] host hooks registered' and 'Started flows' after restart; settings.js rolled back if a backup existed"
    fi
else
    log "no Node-RED restart needed"
    if ! verify_hooks historical; then
        die "CP12.2 files are in place but logs do not show '[taaib-cp122] host hooks registered'"
    fi
    log "verified from existing logs: CP12.2 host hooks were registered"
fi

log "done (changed=$CHANGED restart=$RESTART)"
