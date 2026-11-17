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
# Never modifies /data/flows.json or /data/flows_cred.json; it only makes
# timestamped backups of them first (newest 10 kept).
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
    since_arg="${2:-}"
    if [ "$mode" = "recent" ]; then
        [ -n "$since_arg" ] || die "restart verification requires a since-timestamp (container StartedAt)"
        elapsed=0
        lines=""
        while [ "$elapsed" -lt "$WAIT_SECS" ]; do
            lines=$(filtered_logs "$since_arg")
            if echo "$lines" | grep -q '\[taaib-cp122\] host hooks registered' \
                && echo "$lines" | grep -q 'Started flows'; then
                echo "$lines" | grep -E '\[taaib-cp122\] host hooks registered|Started flows|Error loading settings' | head -20
                log "verified: CP12.2 host hooks registered and flows started (logs since $since_arg)"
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

# --- flows protection: runs before any other change inside the container ---
# The live /data/flows.json is not in GitLab. Keep timestamped copies in the
# volume (flows_cred.json too, if present) and keep only the newest 10 of each.
# Contents are never printed; only file names are logged.
backup_flows() {
    docker exec -i -u 0 "$CONTAINER" sh -s <<'BACKUP'
set -eu
ts=$(date +%Y%m%d%H%M%S)
keep=10
for f in /data/flows.json /data/flows_cred.json; do
    if [ ! -f "$f" ]; then
        echo "[cp122-apply] flows backup: $f not present, skipped"
        continue
    fi
    cp -p "$f" "$f.bak-$ts"
    echo "[cp122-apply] flows backup: created $f.bak-$ts"
    ls -1 "$f".bak-* 2>/dev/null | sort -r | tail -n +$((keep + 1)) | while read -r old; do
        rm -f "$old"
        echo "[cp122-apply] flows backup: pruned $old"
    done
done
BACKUP
}

# --- in-container apply (writes only as root, then chowns to node-red) ---
# docker exec must use -i so the heredoc actually reaches `sh -s`.
# Without -i, stdin is dropped, the inner script is a no-op, and the
# container prints nothing.
apply_inner() {
    docker exec -i -u 0 "$CONTAINER" sh -s <<'INNER'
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

# Live UI pages: hash-compare and overwrite from the image. Backup once.
# UI file updates do not require a Node-RED restart (browser refresh is enough).
ui_pages="
/opt/taaib-cp122/ui/plc-logic/index.html:/data/uibuilder/plc-logic/src/index.html
/opt/taaib-cp122/ui/plc-logic/index.js:/data/uibuilder/plc-logic/src/index.js
/opt/taaib-cp122/ui/dashboard/index.html:/data/uibuilder/dashboard/src/index.html
/opt/taaib-cp122/ui/dashboard/index.js:/data/uibuilder/dashboard/src/index.js
"
for pair in $ui_pages; do
    src=${pair%%:*}
    dst=${pair#*:}
    if [ ! -f "$src" ]; then
        echo "[cp122-apply] ERROR: missing baked UI file $src; rebuild the nodered image" >&2
        exit 1
    fi
    sync_file "$src" "$dst" "${dst}.pre-cp122ui.bak"
done

echo "CHANGED=$CHANGED"
echo "RESTART=$RESTART"
echo "SETTINGS_TOUCHED=$SETTINGS_TOUCHED"
INNER
}

parse_flag() {
    # $1 = name, $2 = file
    awk -F= -v name="$1" '$0 ~ "^" name "=" {print $2; exit}' "$2"
}

valid_flag() {
    case "$1" in
        0|1) return 0 ;;
        *) return 1 ;;
    esac
}

wait_running

# First action on the host: protect flows.json before anything else.
log "backing up /data/flows.json (and flows_cred.json) before any change"
backup_flows || die "flows backup failed; refusing to continue"

if ! docker exec -u 0 "$CONTAINER" test -f "$HOOKS_SRC"; then
    die "baked $HOOKS_SRC missing inside $CONTAINER; rebuild the nodered image"
fi

log "syncing CP12.2 host files inside $CONTAINER"
inner_out=$(mktemp)
trap 'rm -f "$inner_out"' EXIT
set +e
apply_inner > "$inner_out"
inner_rc=$?
set -e
if [ -s "$inner_out" ]; then
    cat "$inner_out"
else
    log "inner apply produced no stdout"
fi
[ "$inner_rc" -eq 0 ] || die "inner apply failed (exit $inner_rc)"

CHANGED=$(parse_flag CHANGED "$inner_out")
RESTART=$(parse_flag RESTART "$inner_out")
SETTINGS_TOUCHED=$(parse_flag SETTINGS_TOUCHED "$inner_out")
if ! valid_flag "${CHANGED:-}" || ! valid_flag "${RESTART:-}" || ! valid_flag "${SETTINGS_TOUCHED:-}"; then
    die "inner apply did not emit CHANGED/RESTART/SETTINGS_TOUCHED=0|1 markers (got CHANGED=${CHANGED:-missing} RESTART=${RESTART:-missing} SETTINGS_TOUCHED=${SETTINGS_TOUCHED:-missing})"
fi

if [ "$RESTART" = "1" ]; then
    log "restarting $CONTAINER because settings, hooks, or host-service.js changed"
    docker restart "$CONTAINER" >/dev/null
    wait_running
    started=$(docker inspect --format='{{.State.StartedAt}}' "$CONTAINER")
    [ -n "$started" ] || die "could not read $CONTAINER StartedAt after restart"
    if ! verify_hooks recent "$started"; then
        log "verification failed after restart (checked logs since $started)"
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
