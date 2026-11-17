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
WAIT_SECS="${CP122_VERIFY_WAIT_SECS:-180}"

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
    # Logs since a given container start only (never a tail window).
    docker logs --since "$1" "$CONTAINER" 2>&1 | grep -E '\[taaib-cp122\]|Started flows|Error loading settings|host hooks' | grep -v BaSyx || true
}

# --- runtime verification (no log tail dependency) ---
# settings-hooks.candidate.js writes /data/cp122/.runtime-ready.json from inside
# the Node-RED process when settings.js loads. We accept it only if:
#   - the pid in the marker is alive in the container, is node-red, and its
#     kernel start time equals the recorded one (so a marker from an earlier
#     process or container start can never pass),
#   - the hooks file hash it loaded equals the file now on disk,
#   - hooks and the read-only operator gateway registered,
# plus Docker health = healthy, plus (after a restart) 'Started flows' in the
# logs since this container start. Works after restart, without restart,
# after editor flow deploys, on a fresh volume, and after log rotation.
runtime_check() {
    docker exec -i "$CONTAINER" node - <<'NODE'
const fs = require('fs');
const crypto = require('crypto');
const out = (ok, msg) => { console.log((ok ? 'RUNTIME_OK ' : 'RUNTIME_FAIL ') + msg); process.exit(ok ? 0 : 1); };
try {
    const dir = '/data/cp122';
    const settings = fs.readFileSync('/data/settings.js', 'utf8');
    if (!/require\(["']\.\/cp122\/settings-hooks\.candidate\.js["']\)\(module\.exports\)/.test(settings)) out(false, 'settings.js does not require cp122 hooks');
    let m;
    try { m = JSON.parse(fs.readFileSync(dir + '/.runtime-ready.json', 'utf8')); } catch (_) { out(false, 'readiness marker missing or unreadable (hooks not loaded by the running process)'); }
    if (!m || m.schema !== 'taaib.cp122.runtime-ready.v1' || !Number.isSafeInteger(m.pid) || typeof m.procStart !== 'string') out(false, 'readiness marker invalid');
    let stat, cmd;
    try {
        stat = fs.readFileSync('/proc/' + m.pid + '/stat', 'utf8');
        cmd = fs.readFileSync('/proc/' + m.pid + '/cmdline', 'utf8').replace(/\0/g, ' ');
    } catch (_) { out(false, 'marker pid ' + m.pid + ' is not running (stale marker from an earlier start)'); }
    const start = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
    if (start !== m.procStart) out(false, 'marker pid ' + m.pid + ' was reused by another process (stale marker)');
    // The runtime renames itself (process.title) so cmdline reads 'node-red';
    // accept that or the plain node .../node-red/red.js form. The healthcheck
    // process (node /healthcheck.js) never matches.
    const c = cmd.trim();
    if (!(/^node-red(\s|$)/.test(c) || /[\/]node-red[\/]red\.js(\s|$)/.test(c))) out(false, 'marker pid ' + m.pid + ' is not the node-red runtime (stale marker)');
    const sha = crypto.createHash('sha256').update(fs.readFileSync(dir + '/settings-hooks.candidate.js')).digest('hex');
    if (sha !== m.hooksSha256) out(false, 'running process loaded an older hooks file (restart required)');
    // settings.js is bind-mounted from the repo; a settings-only change also needs a restart.
    if (m.settingsSha256 && crypto.createHash('sha256').update(fs.readFileSync('/data/settings.js')).digest('hex') !== m.settingsSha256) out(false, 'running process loaded an older settings.js (restart required)');
    if (m.hooksRegistered !== true) out(false, 'hooks not registered: ' + (m.reason || 'unknown'));
    if (m.operatorGateway !== true) out(false, 'operator gateway not registered: ' + (m.reason || 'unknown'));
    // A reader that the hooks tried to map but could not is a failed deploy (older markers lack the field).
    if (m.evidenceReaderError) out(false, 'evidence reader failed to register: ' + String(m.evidenceReaderError).slice(0, 160));
    out(true, 'pid=' + m.pid + ' loadedAt=' + m.writtenAt + ' hooks=' + sha.slice(0, 12) + ' operatorGateway=registered evidenceReader=' + (m.evidenceReaderMapped ? 'mapped' + (m.evidenceReader ? ' (' + m.evidenceReader + ')' : '') : 'NOT mapped') +
        ' startupAdmin=' + (m.startupAdmin ? 'mapped' : 'NOT mapped') + ' startupStore=' + (m.startupStore ? 'mapped' : 'NOT mapped') + ' startupDiscovery=' + (m.startupDiscovery ? 'mapped' : 'NOT mapped'));
} catch (e) { out(false, 'check error: ' + String((e && e.message) || e).slice(0, 200)); }
NODE
}

health_status() {
    docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$CONTAINER" 2>/dev/null || echo unknown
}

# $1 = max seconds to wait; $2 = container StartedAt to also require
# 'Started flows' since that start (used after a restart), or empty.
verify_runtime() {
    max="$1"
    since_arg="${2:-}"
    elapsed=0
    while :; do
        rc=0
        out=$(runtime_check 2>&1) || rc=$?
        health=$(health_status)
        flows_ok=1
        if [ -n "$since_arg" ]; then
            lines=$(filtered_logs "$since_arg")
            if echo "$lines" | grep -q 'Error loading settings'; then
                echo "$lines" | grep -E 'Error loading settings|\[taaib-cp122\]' | head -20
                log "runtime check: Node-RED reported 'Error loading settings'"
                return 1
            fi
            echo "$lines" | grep -q 'Started flows' || flows_ok=0
        fi
        if [ "$rc" -eq 0 ] && [ "$health" = "healthy" ] && [ "$flows_ok" -eq 1 ]; then
            log "$out"
            log "verified: CP12.2 hooks live in the running Node-RED (health=$health)"
            return 0
        fi
        if [ "$elapsed" -ge "$max" ]; then
            log "$out"
            log "runtime check failed after ${elapsed}s (health=$health flowsStarted=$flows_ok)"
            return 1
        fi
        sleep 5
        elapsed=$((elapsed + 5))
    done
}

# Rollback restores only what THIS run changed: files listed in
# /data/cp122/.rollback-list get their .prev copy back. /data/settings.js is a
# bind mount of the repo checkout (docker-compose.yml), so it is never written
# here; it is only restored if this run itself appended to a non-mounted file.
rollback_host() {
    log "rolling back CP12.2 files changed in this run"
    n=$(docker exec -i -u 0 -e ST="${SETTINGS_TOUCHED:-0}" "$CONTAINER" sh -s <<'RB'
set -eu
n=0
if [ -f /data/cp122/.rollback-list ]; then
    while read -r dst; do
        [ -n "$dst" ] && [ -f "$dst.prev" ] || continue
        cp -p "$dst.prev" "$dst"
        chown node-red:node-red "$dst"
        echo "[cp122-apply] restored $dst" >&2
        n=$((n + 1))
    done < /data/cp122/.rollback-list
fi
if [ "$ST" = "1" ] && [ -f /data/settings.js.pre-apply-last ]; then
    if awk '$5 == "/data/settings.js" {f = 1} END {exit !f}' /proc/self/mountinfo; then
        echo "[cp122-apply] settings.js is bind-mounted; not touched" >&2
    else
        cat /data/settings.js.pre-apply-last > /data/settings.js
        echo "[cp122-apply] restored /data/settings.js" >&2
        n=$((n + 1))
    fi
fi
echo "$n"
RB
) || { log "ERROR: rollback script failed"; return 1; }
    if [ "${n:-0}" -eq 0 ]; then
        log "nothing was changed in this run; no rollback restart"
        return 0
    fi
    log "restarting $CONTAINER with restored files"
    docker restart "$CONTAINER" >/dev/null
    wait_running
    elapsed=0
    while [ "$(health_status)" != "healthy" ] && [ "$elapsed" -lt "$WAIT_SECS" ]; do
        sleep 5
        elapsed=$((elapsed + 5))
    done
    log "after rollback: health=$(health_status)"
}

# --- flows protection: runs before any other change inside the container ---
# The live /data/flows.json is not in GitLab. Keep timestamped copies in the
# volume (flows_cred.json too, if present) and keep only the newest 20 of each.
# Pruning matches only "$f".bak-* (never flows.json itself).
# Contents are never printed; only file names are logged.
backup_flows() {
    docker exec -i -u 0 "$CONTAINER" sh -s <<'BACKUP'
set -eu
ts=$(date +%Y%m%d%H%M%S)
keep=20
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
rm -f /data/cp122/.rollback-list

# Keep the current version as <file>.prev when this run is about to replace it,
# and record it so a failed verification can restore exactly these files.
keep_prev() {
    src="$1"
    dst="$2"
    if [ -f "$dst" ] && [ -f "$src" ] && [ "$(file_hash "$src")" != "$(file_hash "$dst")" ]; then
        cp -p "$dst" "$dst.prev"
        echo "$dst" >> /data/cp122/.rollback-list
        log "kept previous $dst as .prev"
    fi
}

SETTINGS_BIND=0
if awk '$5 == "/data/settings.js" {f = 1} END {exit !f}' /proc/self/mountinfo; then
    SETTINGS_BIND=1
fi

hooks_before=""
if [ -f /data/cp122/settings-hooks.candidate.js ]; then
    hooks_before=$(file_hash /data/cp122/settings-hooks.candidate.js)
fi
client_before=""
if [ -f /data/cp122/calculator-client.js ]; then
    client_before=$(file_hash /data/cp122/calculator-client.js)
fi

keep_prev /opt/taaib-cp122/settings-hooks.candidate.js /data/cp122/settings-hooks.candidate.js
keep_prev /opt/taaib-cp122/calculator-client.js /data/cp122/calculator-client.js
sync_file /opt/taaib-cp122/settings-hooks.candidate.js /data/cp122/settings-hooks.candidate.js
sync_file /opt/taaib-cp122/calculator-client.js /data/cp122/calculator-client.js

hooks_after=$(file_hash /data/cp122/settings-hooks.candidate.js)
client_after=$(file_hash /data/cp122/calculator-client.js)
if [ "$hooks_before" != "$hooks_after" ] || [ "$client_before" != "$client_after" ]; then
    RESTART=1
fi

if grep -q 'cp122/settings-hooks' /data/settings.js; then
    log "settings.js already requires CP12.2 hooks"
elif [ "$SETTINGS_BIND" = "1" ]; then
    echo "[cp122-apply] ERROR: /data/settings.js is bind-mounted from the repo checkout and lacks the CP12.2 require line; commit it to nodered/settings.js instead of editing the mount" >&2
    exit 3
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
    keep_prev \
        /opt/taaib-cp122-palettes/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js \
        /data/node_modules/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js
    sync_file \
        /opt/taaib-cp122-palettes/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js \
        /data/node_modules/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js \
        /data/node_modules/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js.cp07.bak
    g2_after=$(file_hash /data/node_modules/node-red-contrib-taaib-group2-engine/code/integrations/group2/ui/host-service.js)
    if [ "$g2_before" != "$g2_after" ]; then
        RESTART=1
    fi
fi

# CP12.2 rule review: the addendum2-import palette lives in the volume (it is not installed by the
# Dockerfile). Patch only its gateway/compiler files, and only when every live file is either the
# known CP12.1 original (sha256 below), the new baked version, or absent for new files. Anything
# else means the volume holds a different palette build: warn and leave the whole set untouched.
A2_LIVE=/data/node_modules/node-red-contrib-taaib-addendum2-import
A2_SRC=/opt/taaib-cp122-palettes/node-red-contrib-taaib-addendum2-import
A2_DIR=code/integrations/group2/addendum
a2_files="
cp05-gateway/service.js:da68feccbde0e4fc3b2cbbe400238a6666f3adfd1cdc39f4b5be0f8ab474849d
cp05-gateway/node-red.js:8e872edd8efa579102a58326b5cd13c10b7e491bacdd11dbf88b846b4c3c8ab7
cp02-analyze.js:a9e03cbe8ab6171dbce0b0b892e922cb8ce12a27c20d28b0d17420367829add2
cp02-semantic.js:31a2cf269881821becfbc2f7bcb0a52e267726c77fc48ab0b916d06b20228921
cp05-gateway/rule-review.js:new
cp02-compiler-context.js:new
"
if [ ! -d "$A2_LIVE/$A2_DIR" ]; then
    log "addendum2-import palette not installed in the volume; skipping rule-review palette patch"
elif [ ! -f "$A2_LIVE/references/group2-seed/src/compiler.js" ]; then
    log "WARN: addendum2-import palette has no engine compiler reference; skipping rule-review palette patch"
else
    a2_ok=1
    for item in $a2_files; do
        rel=${item%%:*}
        orig=${item#*:}
        src="$A2_SRC/$A2_DIR/$rel"
        dst="$A2_LIVE/$A2_DIR/$rel"
        if [ ! -f "$src" ]; then
            log "WARN: baked $src missing; skipping rule-review palette patch"
            a2_ok=0
            break
        fi
        if [ ! -f "$dst" ] && [ "$orig" = "new" ]; then
            continue
        fi
        if [ ! -f "$dst" ]; then
            log "WARN: live $rel missing; skipping rule-review palette patch"
            a2_ok=0
            break
        fi
        h=$(file_hash "$dst")
        if [ "$h" != "$(file_hash "$src")" ] && [ "$h" != "$orig" ]; then
            log "WARN: live $rel differs from the known CP12.1 original and from this build; skipping rule-review palette patch"
            a2_ok=0
            break
        fi
    done
    if [ "$a2_ok" = "1" ]; then
        for item in $a2_files; do
            rel=${item%%:*}
            src="$A2_SRC/$A2_DIR/$rel"
            dst="$A2_LIVE/$A2_DIR/$rel"
            a2_before=""
            [ -f "$dst" ] && a2_before=$(file_hash "$dst")
            keep_prev "$src" "$dst"
            sync_file "$src" "$dst" "$dst.cp121.bak"
            if [ "$a2_before" != "$(file_hash "$dst")" ]; then
                RESTART=1
            fi
        done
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

# --- deploy-time host facts for Startup Configuration discovery (read-only) ---
# Facts Node-RED cannot see from inside its container: the calculator wheel
# SHA-256 and worker counts, Spark containers, the deployed git commit. Read with
# docker inspect / sha256sum only; the calculator env is filtered by an allowlist
# BEFORE it is stored, so CALCULATOR_HMAC is never read into a variable or printed.
# Written to /data/cp122-host/host-facts.json, owned by root (Node-RED runs as
# node-red and can read but not change it). Rewritten only when the facts change.
# Never fails the deploy; a missing file just leaves the discovery item open.
# host_facts_doc prints the JSON document (also used by the read-only
# startup-discovery-dryrun CI job); collect_host_facts stores it.
host_facts_doc() {
    calc="${CALCULATOR_CONTAINER:-taaib-calculator}"
    running=false; health=missing; image=""; iw=""; bw=""; iq=""; spark_en=""; wheel_sha=""; wheel_name=""
    if docker inspect "$calc" >/dev/null 2>&1; then
        running=$(docker inspect --format '{{.State.Running}}' "$calc" 2>/dev/null | tr -cd 'a-z')
        health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$calc" 2>/dev/null | tr -cd 'a-z')
        image=$(docker inspect --format '{{.Config.Image}}' "$calc" 2>/dev/null | tr -cd 'A-Za-z0-9._:/@-' | cut -c1-80)
        envs=$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$calc" 2>/dev/null \
            | grep -E '^(TAAIB_CALC_INTERACTIVE_WORKERS|TAAIB_CALC_BACKGROUND_WORKERS|TAAIB_CALC_INTERACTIVE_QUEUE|TAAIB_SPARK_ENABLED)=' || true)
        iw=$(printf '%s\n' "$envs" | sed -n 's/^TAAIB_CALC_INTERACTIVE_WORKERS=\([0-9]\{1,5\}\)$/\1/p' | head -1)
        bw=$(printf '%s\n' "$envs" | sed -n 's/^TAAIB_CALC_BACKGROUND_WORKERS=\([0-9]\{1,5\}\)$/\1/p' | head -1)
        iq=$(printf '%s\n' "$envs" | sed -n 's/^TAAIB_CALC_INTERACTIVE_QUEUE=\([0-9]\{1,5\}\)$/\1/p' | head -1)
        spark_en=$(printf '%s\n' "$envs" | sed -n 's/^TAAIB_SPARK_ENABLED=\([a-z]\{4,5\}\)$/\1/p' | head -1)
        whl=$(docker exec "$calc" sh -c 'for f in /opt/taaib/calculator/dist/*.whl; do [ -f "$f" ] && sha256sum "$f"; done' 2>/dev/null | head -1 || true)
        wheel_sha=$(printf '%s' "$whl" | awk '{print $1}' | grep -E '^[a-f0-9]{64}$' || true)
        wheel_name=$(printf '%s' "$whl" | awk '{print $2}' | sed 's#.*/##' | tr -cd 'A-Za-z0-9._-' | cut -c1-80)
    fi
    spark=$(docker ps --format '{{.Names}}' 2>/dev/null | grep -E '^spark' | tr -cd 'a-z0-9_.\n-' | head -5 | sed 's/.*/"&"/' | paste -sd, - || true)
    commit=$(printf '%s' "${CI_COMMIT_SHA:-}" | grep -E '^[a-f0-9]{40}$' || true)
    # Canonical JSON (sorted keys, no spaces, string values) so Node-RED can re-check factsSha256.
    facts=$(printf '{"calculator":{"backgroundWorkers":"%s","health":"%s","image":"%s","interactiveQueue":"%s","interactiveWorkers":"%s","running":"%s","sparkEnabled":"%s","wheelName":"%s","wheelSha256":"%s"},"commitSha":"%s","sparkContainers":[%s]}' \
        "$bw" "$health" "$image" "$iq" "$iw" "$running" "$spark_en" "$wheel_name" "$wheel_sha" "$commit" "$spark")
    fsha=$(printf '%s' "$facts" | sha256sum | awk '{print $1}')
    printf '{"schema":"taaib.cp122.host-facts.v1","collectedAt":"%s","factsSha256":"%s","facts":%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$fsha" "$facts"
}

collect_host_facts() {
    doc=$(host_facts_doc) || return 1
    fsha=$(printf '%s' "$doc" | sed -n 's/.*"factsSha256":"\([a-f0-9]\{64\}\)".*/\1/p')
    [ -n "$fsha" ] || return 1
    printf '%s\n' "$doc" | docker exec -i -u 0 -e FSHA="$fsha" "$CONTAINER" sh -c '
set -eu
d=/data/cp122-host; f=$d/host-facts.json
mkdir -p "$d"; chown 0:0 "$d"; chmod 755 "$d"
if [ -f "$f" ] && grep -q "\"factsSha256\":\"$FSHA\"" "$f"; then cat >/dev/null; echo "[cp122-apply] host facts unchanged"; exit 0; fi
cat > "$f.tmp"; chown 0:0 "$f.tmp"; chmod 644 "$f.tmp"; mv "$f.tmp" "$f"
echo "[cp122-apply] host facts written to $f"
'
    log "host facts: $(printf '%s' "$doc" | sed -n 's/.*"backgroundWorkers":"\([0-9]*\)".*"interactiveWorkers":"\([0-9]*\)".*"wheelSha256":"\([a-f0-9]\{0,12\}\).*/calculator workers=\2\/\1 wheel=\3/p')"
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

collect_host_facts || log "WARN: host facts not collected (Startup Configuration keeps those items open)"

CHANGED=$(parse_flag CHANGED "$inner_out")
RESTART=$(parse_flag RESTART "$inner_out")
SETTINGS_TOUCHED=$(parse_flag SETTINGS_TOUCHED "$inner_out")
if ! valid_flag "${CHANGED:-}" || ! valid_flag "${RESTART:-}" || ! valid_flag "${SETTINGS_TOUCHED:-}"; then
    die "inner apply did not emit CHANGED/RESTART/SETTINGS_TOUCHED=0|1 markers (got CHANGED=${CHANGED:-missing} RESTART=${RESTART:-missing} SETTINGS_TOUCHED=${SETTINGS_TOUCHED:-missing})"
fi

restart_and_verify() {
    log "restarting $CONTAINER ($1)"
    docker restart "$CONTAINER" >/dev/null
    wait_running
    started=$(docker inspect --format='{{.State.StartedAt}}' "$CONTAINER")
    [ -n "$started" ] || die "could not read $CONTAINER StartedAt after restart"
    if ! verify_runtime "$WAIT_SECS" "$started"; then
        log "verification failed after restart (container start $started)"
        rollback_host || true
        die "CP12.2 hooks are not live after restart; rollback of files changed in this run attempted (see above)"
    fi
}

if [ "$RESTART" = "1" ]; then
    restart_and_verify "settings, hooks, or host-service.js changed"
else
    log "no Node-RED restart needed; verifying the running process"
    rc=0
    out=$(runtime_check 2>&1) || rc=$?
    case "$out" in
        *"restart required"*|*"stale marker"*|*"marker missing"*)
            # Files on disk are correct but the running process did not load
            # them (e.g. it predates this check). Self-heal with one verified
            # restart instead of skipping verification.
            log "$out"
            RESTART=1
            restart_and_verify "running process has not loaded the current CP12.2 hooks"
            ;;
        *)
            if ! verify_runtime "$WAIT_SECS" ""; then
                die "CP12.2 hooks are not live in the running Node-RED (see runtime check above)"
            fi
            ;;
    esac
fi

log "done (changed=$CHANGED restart=$RESTART)"
