#!/bin/bash
# rotate-influx-token.sh
# Rotate the InfluxDB 3 Core admin token that was exposed through git
# (influxdb/admin-token.json). Run as root, by hand, on each VM. NOT part of CI.
#
# Design (InfluxDB 3 Core 3.8.2 facts, tested):
#   * Core allows several named admin tokens. The built-in "_admin" (operator) token
#     cannot be deleted, only regenerated (old value is rejected immediately).
#   * --admin-token-file is only used when NO admin token exists yet, so editing the
#     file never rotates anything. Rotation = create/regenerate through the API.
#   * Plan: (1) create a NEW named admin token for the platform, switch every consumer
#     to it (no downtime), (2) only then regenerate "_admin" to kill the exposed value.
#     "_admin" stays on the Database VM only (root-only file).
#
# Phases:
#   .83  --stage                  create token "taaib-platform-<date>", write INFLUX_ADMIN_TOKEN to .env,
#                                 recreate influx-token-proxy. The OLD token still works.
#   .83  --print-token            show the new token on YOUR terminal for the manual transfer (never in chat)
#   .82 / .90  --apply-consumer   read the token from a silent prompt (or stdin), write INFLUX_TOKEN to .env,
#                                 recreate only the services that use it
#   .83  --revoke-old             regenerate "_admin": the exposed token is dead from this moment
#   .83  --refresh-tenant-influx  (after .90 is done) drop stale encrypted copies of the old token in Mongo
#                                 so tenant Grafana datasources re-bootstrap from the new INFLUX_TOKEN
#   any  --verify | --rollback    see README-rotate-influx-token.md
# --dry-run changes nothing (alone: shows the state and the plan).
# Secrets: generated/received only on the server, written to root-only files (0600) or .env in place,
# handed to tools through the environment (never argv). Only lengths/fingerprints are printed.
#
# TAAIB-INFLUX-TOKEN-ROTATION version 1
set -euo pipefail
umask 077

VERSION="1"
SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ENV_FILE="${ENV_FILE:-${REPO_DIR}/.env}"
TOKEN_FILE="${TOKEN_FILE:-${REPO_DIR}/influxdb/admin-token.json}"
STATE_DIR="${STATE_DIR:-/root/taaib-influx-rotation}"
DOCKER="${TAAIB_DOCKER:-docker}"                       # test aid only
INFLUX_CONTAINER="${INFLUX_CONTAINER:-influxdb}"
PROXY_CONTAINER="${PROXY_CONTAINER:-influx-token-proxy}"
MONGO_CONTAINER="${MONGO_CONTAINER:-mongo}"
INFLUX_URL_IN_CONTAINER="${INFLUX_URL_IN_CONTAINER:-http://localhost:8086}"
INFLUX_URL_HOST="${INFLUX_URL_HOST:-http://127.0.0.1:8086}"   # db role: published port on the host
PROXY_URL_IN_CONTAINER="${PROXY_URL_IN_CONTAINER:-http://127.0.0.1:8080}"
CONSUMER_TOKEN_NAME="${CONSUMER_TOKEN_NAME:-taaib-platform-$(date +%Y%m%d)}"
CHECK_PATH="/api/v3/configure/database?format=json"

ACTION=""
DRY_RUN=0
ASSUME_YES=0
TOKEN_STDIN=0
TO_STDOUT=0
ROLE=""
SKIP_ROOT_CHECK=0   # test aid only

LOGFD=1   # becomes 2 with --print-token --stdout so that stdout carries only the token
log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&"$LOGFD"; }
die() { printf '%s ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; exit 1; }
status() { log "STATUS: $*"; }
warn() { log "WARN: $*"; }
dry() { log "DRY: $*"; }

usage() {
    cat <<'EOS'
rotate-influx-token.sh - rotate the InfluxDB 3 Core admin token (run as root, by hand)

Database VM (.83):
  --dry-run                    Read-only: state, token checks and the plan
  --stage                      Create the new named admin token, write INFLUX_ADMIN_TOKEN, recreate influx-token-proxy
  --print-token [--stdout]     Show the new token on this terminal (confirm with SHOW), or print it raw to a pipe
  --revoke-old [--yes]         Regenerate "_admin": the exposed token stops working. Run AFTER .82 and .90 are switched
  --refresh-tenant-influx [--yes]
                               After .90 is switched: delete stale encrypted copies of the old token in Mongo
                               (influx_* platform configs) and mark READY tenants for a datasource refresh
  --verify                     Checks only: new tokens work, old token rejected (after --revoke-old), proxy works
  --rollback                   Before --revoke-old only: delete the new token, restore .env, recreate the proxy

Application VM (.82) / WebServer VM (.90):
  --apply-consumer [--token-stdin]
                               Read the new token (silent prompt, or stdin), check it against InfluxDB,
                               write INFLUX_TOKEN to .env, recreate only grafana+nodered (.82) /
                               server+telegraf+ws-a+ws-a-run-compute-worker (.90)
  --verify                     Checks only
  --rollback                   Restore the previous INFLUX_TOKEN and recreate the services (works only while the old token is valid)

Common: --dry-run  --role db|application|webserver  --env-file PATH  --state-dir PATH  --help
Never prints secret values (lengths and 12-char fingerprints only).
EOS
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --dry-run) DRY_RUN=1; shift ;;
        --stage|--print-token|--revoke-old|--verify|--rollback|--apply-consumer|--refresh-tenant-influx)
            [[ -z "$ACTION" ]] || die "only one action at a time (got ${ACTION} and ${1#--})"
            ACTION="${1#--}"; shift ;;
        --yes) ASSUME_YES=1; shift ;;
        --token-stdin) TOKEN_STDIN=1; shift ;;
        --stdout) TO_STDOUT=1; shift ;;
        --role) [[ $# -ge 2 ]] || die "--role requires an argument"; ROLE="$2"; shift 2 ;;
        --env-file) [[ $# -ge 2 ]] || die "--env-file requires an argument"; ENV_FILE="$2"; shift 2 ;;
        --state-dir) [[ $# -ge 2 ]] || die "--state-dir requires an argument"; STATE_DIR="$2"; shift 2 ;;
        --no-root-check) SKIP_ROOT_CHECK=1; shift ;;   # test aid only
        --help|-h) usage; exit 0 ;;
        *) die "unknown argument: $1 (try --help)" ;;
    esac
done
[[ -n "$ACTION" || "$DRY_RUN" == 1 ]] || { usage; exit 2; }
[[ -n "$ACTION" ]] || ACTION="plan"
[[ "$TO_STDOUT" == 0 || "$ACTION" == "print-token" ]] || die "--stdout only goes with --print-token"
[[ "$TO_STDOUT" == 0 ]] || LOGFD=2
[[ "$TOKEN_STDIN" == 0 || "$ACTION" == "apply-consumer" ]] || die "--token-stdin only goes with --apply-consumer"

# ---------------------------------------------------------------- helpers
SECRETS_TO_SCRUB=()
register_secret() { [[ -n "${1:-}" ]] && SECRETS_TO_SCRUB+=("$1"); return 0; }
scrub() {
    local s="$1" v
    for v in "${SECRETS_TO_SCRUB[@]+"${SECRETS_TO_SCRUB[@]}"}"; do s="${s//"$v"/***}"; done
    printf '%s' "$s"
}

fp() { printf '%s' "$1" | sha256sum | cut -c1-12; }
valid_token() { [[ "${1:-}" =~ ^apiv3_[A-Za-z0-9_=+/-]{20,}$ ]]; }
json_token() { sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1; }

env_get() {
    local key="$1" line val
    [[ -r "$ENV_FILE" ]] || return 0
    line="$(grep -E "^${key}=" "$ENV_FILE" | tail -n 1 || true)"
    [[ -n "$line" ]] || return 0
    val="${line#*=}"; val="${val%$'\r'}"
    if [[ "$val" == \"*\" && "${#val}" -ge 2 ]]; then val="${val:1:${#val}-2}"; fi
    if [[ "$val" == \'*\' && "${#val}" -ge 2 ]]; then val="${val:1:${#val}-2}"; fi
    printf '%s' "$val"
}

# Replace/append KEY=VALUE in .env IN PLACE (same inode, owner and mode), dropping duplicates of KEY.
env_set() {
    local key="$1" val="$2" tmp
    [[ -w "$ENV_FILE" ]] || die "cannot write ${ENV_FILE}"
    tmp="$(mktemp "${STATE_DIR}/env.XXXXXX")"
    K="$key" V="$val" awk 'BEGIN{k=ENVIRON["K"]; v=ENVIRON["V"]; d=0}
        index($0, k "=")==1 { if(!d){ print k "=" v; d=1 } ; next }
        { print }
        END{ if(!d) print k "=" v }' "$ENV_FILE" >"$tmp"
    cat "$tmp" >"$ENV_FILE"
    rm -f "$tmp"
}
env_remove() {
    local key="$1" tmp
    tmp="$(mktemp "${STATE_DIR}/env.XXXXXX")"
    K="$key" awk 'index($0, ENVIRON["K"] "=")!=1' "$ENV_FILE" >"$tmp"
    cat "$tmp" >"$ENV_FILE"
    rm -f "$tmp"
}

state_get() { [[ -r "${STATE_DIR}/state" ]] && sed -n "s/^$1=//p" "${STATE_DIR}/state" | tail -n 1 || true; }
state_set() {
    local k="$1" v="$2" tmp
    tmp="$(mktemp "${STATE_DIR}/state.XXXXXX")"
    { [[ -r "${STATE_DIR}/state" ]] && grep -v "^${k}=" "${STATE_DIR}/state" || true; printf '%s=%s\n' "$k" "$v"; } >"$tmp"
    cat "$tmp" >"${STATE_DIR}/state"; rm -f "$tmp"
}

write_secret_file() { # write_secret_file <path> <value>   (root-only, atomic enough: tmp + mv)
    local f="$1" v="$2" tmp
    tmp="$(mktemp "${f}.XXXXXX")"
    printf '%s\n' "$v" >"$tmp"; chmod 0600 "$tmp"; mv -f "$tmp" "$f"
}
read_secret_file() { [[ -s "$1" ]] && { local v; v="$(<"$1")"; printf '%s' "$v"; } || true; }

ensure_state_dir() {
    [[ -d "$STATE_DIR" ]] && return 0
    mkdir -p "$STATE_DIR"; chmod 0700 "$STATE_DIR"
    log "created ${STATE_DIR} (0700)"
}

# HTTP status of an authenticated call; token goes through curl's config on stdin (not argv).
http_code() { # http_code <token> <base-url>
    printf 'header = "Authorization: Bearer %s"\n' "$1" |
        curl -sS -o /dev/null -w '%{http_code}' --max-time 10 -K - "${2%/}${CHECK_PATH}" 2>/dev/null || true
}

container_exists() { "$DOCKER" inspect -f '{{.Name}}' "$1" >/dev/null 2>&1; }
container_running() { [[ "$("$DOCKER" inspect -f '{{.State.Running}}' "$1" 2>/dev/null || true)" == "true" ]]; }

# influxdb3 CLI inside the container; token handed over as env var, never argv.
# influx_cli <token> <stdin-text> <args...>  -> stdout in $CLI_OUT, rc returned
CLI_OUT=""
influx_cli() {
    local tok="$1" input="$2"; shift 2
    local errf rc
    errf="$(mktemp "${STATE_DIR}/err.XXXXXX")"
    set +e
    CLI_OUT="$(printf '%s' "$input" | INFLUXDB3_AUTH_TOKEN="$tok" "$DOCKER" exec -i -e INFLUXDB3_AUTH_TOKEN "$INFLUX_CONTAINER" influxdb3 "$@" --host "$INFLUX_URL_IN_CONTAINER" 2>"$errf")"
    rc=$?
    set -e
    if [[ $rc -ne 0 ]]; then
        warn "influxdb3 $1 $2 failed: $(scrub "$(head -c 400 "$errf")")"
    fi
    rm -f "$errf"
    return $rc
}

compose() { # compose <override-key> <args...>   (run in the repo dir, same files as CI)
    local key="$1"; shift
    ( cd "$REPO_DIR" && "$DOCKER" compose -f docker-compose.yml -f "overrides/${key}/docker-compose.override.yml" "$@" )
}

detect_role() {
    [[ -n "$ROLE" ]] && return 0
    if container_exists "$INFLUX_CONTAINER"; then ROLE="db"
    elif container_exists grafana; then ROLE="application"
    elif container_exists telegraf || container_exists server; then ROLE="webserver"
    else die "cannot tell which VM this is (no influxdb / grafana / telegraf container). Use --role db|application|webserver"; fi
}

# ---------------------------------------------------------------- preflight
if [[ "$SKIP_ROOT_CHECK" == 0 && "$(id -u)" != "0" ]]; then die "run as root"; fi
command -v "$DOCKER" >/dev/null 2>&1 || die "docker not found"
command -v curl >/dev/null 2>&1 || die "curl not found"
command -v sha256sum >/dev/null 2>&1 || die "sha256sum not found"
detect_role
case "$ROLE" in db|application|webserver) ;; *) die "--role must be db, application or webserver" ;; esac
if [[ "$DRY_RUN" == 1 && ! -d "$STATE_DIR" ]]; then
    # dry-run must not create anything: use a throw-away dir for mktemp users
    STATE_DIR_REAL="$STATE_DIR"; STATE_DIR="$(mktemp -d)"
else
    STATE_DIR_REAL="$STATE_DIR"; ensure_state_dir
fi
trap '[[ "$STATE_DIR" != "$STATE_DIR_REAL" ]] && rm -rf "$STATE_DIR"' EXIT

MODE="$ACTION"; [[ "$DRY_RUN" == 1 && "$ACTION" != plan ]] && MODE="${ACTION} (dry-run)"
status "TAAIB InfluxDB token rotation v${VERSION}, role=${ROLE}, mode=${MODE}"
status "env file: ${ENV_FILE}; state dir: ${STATE_DIR_REAL}"

case "$ROLE:$ACTION" in
    db:plan|db:stage|db:print-token|db:revoke-old|db:refresh-tenant-influx|db:verify|db:rollback) ;;
    application:plan|application:apply-consumer|application:verify|application:rollback) ;;
    webserver:plan|webserver:apply-consumer|webserver:verify|webserver:rollback) ;;
    *) die "action '${ACTION}' does not apply to role '${ROLE}' (see --help)" ;;
esac

# ================================================================== DB VM
STATE_STAGED="" ; OLD_TOKEN="" ; NEW_TOKEN=""

load_db_tokens() {
    OLD_TOKEN="$(json_token <"$TOKEN_FILE" 2>/dev/null || true)"
    [[ -n "$OLD_TOKEN" ]] || OLD_TOKEN="$(env_get INFLUX_ADMIN_TOKEN)"
    register_secret "$OLD_TOKEN"
    NEW_TOKEN="$(read_secret_file "${STATE_DIR}/consumer-token")"
    register_secret "$NEW_TOKEN"
    STATE_STAGED="$(state_get staged_at)"
}

proxy_status_line() { # prints the HTTP status line the proxy returns for an authenticated Influx call
    "$DOCKER" exec "$PROXY_CONTAINER" wget -S -q -O /dev/null "${PROXY_URL_IN_CONTAINER}${CHECK_PATH}" 2>&1 | grep -m1 'HTTP/' | tr -d '\r' || true
}
proxy_ok() { [[ "$(proxy_status_line)" == *" 200"* ]]; }
wait_proxy_ok() { local n=0; while [[ $n -lt 8 ]]; do proxy_ok && return 0; sleep 2; n=$((n + 1)); done; return 1; }

show_tokens() {
    [[ -n "$1" ]] || return 0
    if influx_cli "$1" "" show tokens; then
        printf '%s\n' "$CLI_OUT" | sed 's/^/    /'
    fi
}

db_plan() {
    status "---- InfluxDB (${INFLUX_CONTAINER}) ----"
    container_running "$INFLUX_CONTAINER" || die "container '${INFLUX_CONTAINER}' is not running"
    load_db_tokens
    local fcode envtok
    if [[ -r "$TOKEN_FILE" ]]; then
        local ft; ft="$(json_token <"$TOKEN_FILE")"
        status "token file ${TOKEN_FILE}: present, token ${#ft} chars (fingerprint $(fp "$ft"))"
        fcode="$(http_code "$ft" "$INFLUX_URL_HOST")"
        status "token file token against InfluxDB: HTTP ${fcode:-none}  (200 = accepted, 401 = rejected)"
    else
        warn "token file ${TOKEN_FILE}: missing"
    fi
    envtok="$(env_get INFLUX_ADMIN_TOKEN)"
    if [[ -n "$envtok" ]]; then
        status ".env INFLUX_ADMIN_TOKEN: present, ${#envtok} chars (fingerprint $(fp "$envtok")), HTTP $(http_code "$envtok" "$INFLUX_URL_HOST")"
    else
        status ".env INFLUX_ADMIN_TOKEN: not set"
    fi
    status "staged: ${STATE_STAGED:-no}; revoked: $(state_get revoked_at || true)"
    [[ -n "$OLD_TOKEN" ]] && { status "named tokens on the server (names and 9-char hash prefixes only):"; show_tokens "$OLD_TOKEN"; }
    if container_running "$PROXY_CONTAINER"; then status "proxy ${PROXY_CONTAINER} answers: $(proxy_status_line)"; else warn "proxy ${PROXY_CONTAINER} not running"; fi
    mongo_tenant_check_safe
    if [[ "$ACTION" == plan ]]; then
        status "PLAN (nothing is changed by --dry-run):"
        status "  1. --stage: create admin token ${CONSUMER_TOKEN_NAME}; save it to ${STATE_DIR_REAL}/consumer-token (0600); set INFLUX_ADMIN_TOKEN in .env; recreate ${PROXY_CONTAINER} only"
        status "  2. --print-token here, then --apply-consumer on .90 and on .82 (token typed into a silent prompt)"
        status "  3. --revoke-old: regenerate _admin; the exposed token stops working; new _admin goes to ${TOKEN_FILE} (0600)"
        status "  4. --refresh-tenant-influx: stale encrypted copies in Mongo are removed; tenant Grafana datasources refresh themselves"
        status "  5. --verify"
        status "dry-run complete; nothing was changed"
    fi
}

do_stage() {
    container_running "$INFLUX_CONTAINER" || die "container '${INFLUX_CONTAINER}' is not running"
    container_exists "$PROXY_CONTAINER" || die "container '${PROXY_CONTAINER}' does not exist (deploy first)"
    load_db_tokens
    valid_token "$OLD_TOKEN" || die "no usable current admin token in ${TOKEN_FILE} or INFLUX_ADMIN_TOKEN"
    [[ "$(http_code "$OLD_TOKEN" "$INFLUX_URL_HOST")" == 200 ]] || die "the current admin token is not accepted by InfluxDB (HTTP $(http_code "$OLD_TOKEN" "$INFLUX_URL_HOST")); cannot stage"
    status "current admin token accepted (${#OLD_TOKEN} chars, fingerprint $(fp "$OLD_TOKEN"))"
    [[ -z "$(state_get revoked_at)" ]] || die "the old token was already revoked on $(state_get revoked_at); nothing to stage"
    if [[ -n "$STATE_STAGED" && -n "$NEW_TOKEN" ]]; then
        status "already staged at ${STATE_STAGED} (token ${#NEW_TOKEN} chars); re-applying .env and proxy idempotently"
        [[ "$(http_code "$NEW_TOKEN" "$INFLUX_URL_HOST")" == 200 ]] || die "staged token is not accepted by InfluxDB; use --rollback and stage again"
    else
        if [[ "$DRY_RUN" == 1 ]]; then
            dry "create admin token '${CONSUMER_TOKEN_NAME}' (influxdb3 create token --admin --name ...), saved to ${STATE_DIR_REAL}/consumer-token (0600)"
            dry "back up .env and the old token (0600) under ${STATE_DIR_REAL}; set INFLUX_ADMIN_TOKEN in .env in place"
            dry "docker compose up -d --no-deps --force-recreate ${PROXY_CONTAINER}   (no --remove-orphans)"
            dry "verify: new token HTTP 200 directly and through the proxy; old token still HTTP 200"
            return 0
        fi
        if influx_cli "$OLD_TOKEN" "" show tokens && printf '%s\n' "$CLI_OUT" | grep -q "[| ]${CONSUMER_TOKEN_NAME} "; then
            die "a token named ${CONSUMER_TOKEN_NAME} already exists on the server but ${STATE_DIR}/consumer-token is missing (token values are shown only once). Use --rollback to delete it, then --stage again."
        fi
        influx_cli "$OLD_TOKEN" "" create token --admin --name "$CONSUMER_TOKEN_NAME" --format json || die "could not create the new admin token"
        NEW_TOKEN="$(printf '%s\n' "$CLI_OUT" | json_token)"
        valid_token "$NEW_TOKEN" || die "unexpected output from 'create token' (no token found)"
        register_secret "$NEW_TOKEN"
        write_secret_file "${STATE_DIR}/consumer-token" "$NEW_TOKEN"     # first thing: it is shown only once
        status "created admin token ${CONSUMER_TOKEN_NAME}: ${#NEW_TOKEN} chars (fingerprint $(fp "$NEW_TOKEN")) -> ${STATE_DIR}/consumer-token (0600)"
        # keep what we need for --verify / --rollback
        write_secret_file "${STATE_DIR}/old-token" "$OLD_TOKEN"
        state_set old_fp "$(fp "$OLD_TOKEN")"
        state_set consumer_token_name "$CONSUMER_TOKEN_NAME"
        cp -p "$ENV_FILE" "${STATE_DIR}/env.$(date +%Y%m%d%H%M%S).bak"; chmod 0600 "${STATE_DIR}"/env.*.bak
        prev="$(env_get INFLUX_ADMIN_TOKEN)"
        if [[ -n "$prev" ]]; then write_secret_file "${STATE_DIR}/env.INFLUX_ADMIN_TOKEN.prev" "$prev"; else printf 'ABSENT\n' >"${STATE_DIR}/env.INFLUX_ADMIN_TOKEN.prev"; fi
        state_set staged_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    fi
    if [[ "$DRY_RUN" == 1 ]]; then dry "set INFLUX_ADMIN_TOKEN in .env; recreate ${PROXY_CONTAINER}"; return 0; fi
    env_set INFLUX_ADMIN_TOKEN "$NEW_TOKEN"
    status ".env: INFLUX_ADMIN_TOKEN set in place (${#NEW_TOKEN} chars)"
    compose database up -d --no-deps --force-recreate "$PROXY_CONTAINER" >/dev/null 2>&1 || die "docker compose could not recreate ${PROXY_CONTAINER} (rollback with --rollback)"
    status "recreated ${PROXY_CONTAINER} (only this container)"
    [[ "$(http_code "$NEW_TOKEN" "$INFLUX_URL_HOST")" == 200 ]] || die "verify: new token is NOT accepted directly (HTTP $(http_code "$NEW_TOKEN" "$INFLUX_URL_HOST"))"
    status "verify: new token accepted by InfluxDB (HTTP 200)"
    wait_proxy_ok || die "verify: ${PROXY_CONTAINER} does not return 200 with the new token ($(proxy_status_line))"
    status "verify: influx-token-proxy returns 200 with the new token"
    [[ "$(http_code "$OLD_TOKEN" "$INFLUX_URL_HOST")" == 200 ]] && status "old token still accepted (expected until --revoke-old)"
    status "STAGED. Next: --print-token here, then --apply-consumer on .90 and .82, then --revoke-old"
}

do_print_token() {
    load_db_tokens
    [[ -n "$STATE_STAGED" && -n "$NEW_TOKEN" ]] || die "nothing staged yet: run --stage first"
    if [[ "$DRY_RUN" == 1 ]]; then dry "would print the new token (${#NEW_TOKEN} chars) after you type SHOW"; return 0; fi
    if [[ "$TO_STDOUT" == 1 ]]; then
        [[ ! -t 1 ]] || die "--stdout is meant for a pipe (e.g. into another ssh session); stdout is a terminal. Use --print-token without --stdout."
        printf '%s\n' "$NEW_TOKEN"; return 0
    fi
    [[ -t 0 && -t 1 ]] || die "needs a terminal. For a pipe use --print-token --stdout"
    printf '\nThe token will appear on THIS terminal only. Do not paste it into chat, tickets or mail.\nType SHOW and press Enter: '
    local ans; read -r ans
    [[ "$ans" == "SHOW" ]] || die "cancelled"
    printf '\n%s\n\n' "$NEW_TOKEN"
    printf 'Copy it now. Press Enter to clear the screen and scrollback...'
    read -r ans
    printf '\033[2J\033[3J\033[H'
    status "token shown once and cleared from the screen"
}

mongo_load_admin() {
    local u p
    u="$(env_get MONGO_ROOT_USER)"; p="$(env_get MONGO_ROOT_PASSWORD)"
    [[ -n "$u" ]] || u="$("$DOCKER" exec "$MONGO_CONTAINER" printenv MONGO_INITDB_ROOT_USERNAME 2>/dev/null || true)"
    [[ -n "$p" ]] || p="$("$DOCKER" exec "$MONGO_CONTAINER" printenv MONGO_INITDB_ROOT_PASSWORD 2>/dev/null || true)"
    [[ -n "$u" && -n "$p" ]] || return 1
    local appdb; appdb="$(env_get MONGO_APP_DB)"
    export TAAIB_ADMIN_USER="$u" TAAIB_ADMIN_PASS="$p" TAAIB_APP_DB="${appdb:-vcpps}"
    register_secret "$p"
}

MONGO_JS='
const A = db.getSiblingDB("admin");
A.auth(process.env.TAAIB_ADMIN_USER, process.env.TAAIB_ADMIN_PASS);
const D = db.getSiblingDB(process.env.TAAIB_APP_DB);
const mode = process.env.TAAIB_MODE;
const re = /^influx_(admin_token|grafana_read_token|read_token_)/;
const cfg = D.getCollection("platform_configurations");
const keys = cfg.find({ configKey: { $regex: re } }, { configKey: 1 }).toArray().map(d => d.configKey).sort();
const prov = D.getCollection("grafana_tenant_provisioning");
const ready = prov.countDocuments({ status: "READY" });
if (mode === "check") {
  print("RESULT keys=" + keys.length + " ready_tenants=" + ready);
  keys.forEach(k => print("KEY " + k.replace(/^(influx_read_token_).*/, "$1<tenant>")));
} else if (mode === "dump") {
  print("DUMP " + EJSON.stringify(cfg.find({ configKey: { $regex: re } }).toArray()));
} else if (mode === "apply") {
  const d = cfg.deleteMany({ configKey: { $regex: re } });
  const u = prov.updateMany({ status: "READY" }, { $set: { "details.influxHealthOk": false } });
  print("RESULT deleted=" + d.deletedCount + " tenants_marked=" + u.modifiedCount);
} else { throw new Error("bad mode"); }
'
mongo_run() { # mongo_run <mode> ; output in $MONGO_OUT
    export TAAIB_MODE="$1"
    local rc
    set +e
    MONGO_OUT="$("$DOCKER" exec -i -e TAAIB_ADMIN_USER -e TAAIB_ADMIN_PASS -e TAAIB_APP_DB -e TAAIB_MODE "$MONGO_CONTAINER" mongosh --quiet --norc --eval "$MONGO_JS" 2>&1)"
    rc=$?
    set -e
    MONGO_OUT="$(scrub "$MONGO_OUT")"
    return $rc
}
mongo_tenant_check_safe() {
    container_running "$MONGO_CONTAINER" || { warn "mongo container not running; skipped tenant Influx check"; return 0; }
    if ! mongo_load_admin; then warn "mongo admin credentials not found; skipped tenant Influx check"; return 0; fi
    if mongo_run check; then
        status "mongo (${TAAIB_APP_DB}): $(printf '%s\n' "$MONGO_OUT" | grep '^RESULT ' | tail -n 1 | sed 's/^RESULT //')"
        printf '%s\n' "$MONGO_OUT" | grep '^KEY ' | sort | uniq -c | sed 's/^ */    /' || true
    else
        warn "mongo tenant Influx check failed: $(printf '%s' "$MONGO_OUT" | head -c 300)"
    fi
}

do_refresh_tenant() {
    container_running "$MONGO_CONTAINER" || die "mongo container '${MONGO_CONTAINER}' is not running"
    mongo_load_admin || die "mongo admin credentials not found"
    mongo_run check || die "mongo check failed: $(printf '%s' "$MONGO_OUT" | head -c 300)"
    status "mongo (${TAAIB_APP_DB}): $(printf '%s\n' "$MONGO_OUT" | grep '^RESULT ' | tail -n 1 | sed 's/^RESULT //')"
    printf '%s\n' "$MONGO_OUT" | grep '^KEY ' | sort | uniq -c | sed 's/^ */    /' || true
    if [[ "$DRY_RUN" == 1 ]]; then
        dry "back up the listed influx_* platform configs (still encrypted) to ${STATE_DIR_REAL}/mongo-influx-configs.<ts>.json (0600)"
        dry "delete them; set details.influxHealthOk=false on READY tenants so the dashboard server re-creates the Grafana datasources from its new INFLUX_TOKEN within ~1 minute"
        return 0
    fi
    if [[ "$ASSUME_YES" == 0 ]]; then
        [[ -t 0 ]] || die "needs a terminal (or --yes)"
        printf 'Only run this AFTER the WebServer VM (.90) uses the NEW INFLUX_TOKEN (otherwise the old token is copied back). Type REFRESH to continue: '
        local ans; read -r ans; [[ "$ans" == "REFRESH" ]] || die "cancelled"
    fi
    local bak; bak="${STATE_DIR}/mongo-influx-configs.$(date +%Y%m%d%H%M%S).json"
    mongo_run dump || die "mongo dump failed"
    printf '%s\n' "$MONGO_OUT" | sed -n 's/^DUMP //p' >"$bak"; chmod 0600 "$bak"
    status "backup of the stale configs (encrypted values only): ${bak} ($(wc -c <"$bak") bytes)"
    mongo_run apply || die "mongo apply failed: $(printf '%s' "$MONGO_OUT" | head -c 300)"
    status "mongo: $(printf '%s\n' "$MONGO_OUT" | grep '^RESULT ' | tail -n 1 | sed 's/^RESULT //')"
    status "the dashboard server (.90) now rebuilds tenant Influx datasources from its INFLUX_TOKEN; check 'docker logs server' on .90 or run --verify there"
}

do_revoke_old() {
    container_running "$INFLUX_CONTAINER" || die "container '${INFLUX_CONTAINER}' is not running"
    load_db_tokens
    [[ -n "$STATE_STAGED" && -n "$NEW_TOKEN" ]] || die "nothing staged: run --stage first and switch .82/.90"
    [[ -z "$(state_get revoked_at)" ]] || die "already revoked on $(state_get revoked_at); use --verify"
    local cur; cur="$(json_token <"$TOKEN_FILE" 2>/dev/null || true)"; valid_token "$cur" || cur="$OLD_TOKEN"
    register_secret "$cur"
    [[ "$(http_code "$cur" "$INFLUX_URL_HOST")" == 200 ]] || die "the current _admin token is not accepted (HTTP $(http_code "$cur" "$INFLUX_URL_HOST")); cannot regenerate"
    [[ "$(http_code "$NEW_TOKEN" "$INFLUX_URL_HOST")" == 200 ]] || die "the staged token is not accepted; cannot revoke the old one safely"
    if [[ "$DRY_RUN" == 1 ]]; then
        dry "regenerate _admin (influxdb3 create token --admin --regenerate): the exposed token is rejected immediately"
        dry "new _admin token -> ${STATE_DIR_REAL}/admin-token.new (0600) first, then ${TOKEN_FILE} in place (0600), then removed"
        dry "verify: old token HTTP 401, new _admin HTTP 200, ${CONSUMER_TOKEN_NAME} HTTP 200, proxy HTTP 200"
        return 0
    fi
    if [[ "$ASSUME_YES" == 0 ]]; then
        [[ -t 0 ]] || die "needs a terminal (or --yes)"
        printf 'This kills the exposed token for EVERYONE still using it. Did you switch .90 and .82 (--apply-consumer)? Type REVOKE to continue: '
        local ans; read -r ans; [[ "$ans" == "REVOKE" ]] || die "cancelled"
    fi
    influx_cli "$cur" "yes
" create token --admin --regenerate --format json || die "regenerate failed; nothing was changed (the old token is still valid)"
    local fresh; fresh="$(printf '%s\n' "$CLI_OUT" | json_token)"
    valid_token "$fresh" || die "regenerate returned no token. Check 'influxdb3 show tokens' before trying again"
    register_secret "$fresh"
    write_secret_file "${STATE_DIR}/admin-token.new" "$fresh"     # shown only once: persist before anything else
    status "regenerated _admin: ${#fresh} chars (fingerprint $(fp "$fresh")) -> ${STATE_DIR}/admin-token.new (0600)"
    mkdir -p "$(dirname "$TOKEN_FILE")"
    printf '{\n  "token": "%s",\n  "name": "_admin",\n  "description": "Admin token for InfluxDB 3 Core"\n}\n' "$fresh" >"$TOKEN_FILE"
    chmod 0600 "$TOKEN_FILE"
    if [[ -f "$ENV_FILE" ]]; then chown --reference="$ENV_FILE" "$TOKEN_FILE" 2>/dev/null || true; fi
    status "token file ${TOKEN_FILE} updated in place (0600, owner as .env)"
    local old; old="$(read_secret_file "${STATE_DIR}/old-token")"; [[ -n "$old" ]] || old="$cur"
    local c_old c_adm c_con
    c_old="$(http_code "$old" "$INFLUX_URL_HOST")"; c_adm="$(http_code "$fresh" "$INFLUX_URL_HOST")"; c_con="$(http_code "$NEW_TOKEN" "$INFLUX_URL_HOST")"
    status "verify: old token HTTP ${c_old} (want 401), new _admin HTTP ${c_adm} (want 200), ${CONSUMER_TOKEN_NAME} HTTP ${c_con} (want 200)"
    [[ "$c_old" == 401 && "$c_adm" == 200 && "$c_con" == 200 ]] || die "verification FAILED; the new _admin token is saved in ${STATE_DIR}/admin-token.new"
    wait_proxy_ok || warn "proxy did not answer 200 (status: $(proxy_status_line))"
    state_set revoked_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    rm -f "${STATE_DIR}/admin-token.new"
    status "REVOKED. The exposed token is dead. Next: --refresh-tenant-influx (after .90 is switched), then --verify"
}

do_rollback_db() {
    container_running "$INFLUX_CONTAINER" || die "container '${INFLUX_CONTAINER}' is not running"
    load_db_tokens
    [[ -z "$(state_get revoked_at)" ]] || die "the old token was revoked on $(state_get revoked_at); it cannot be restored (it is public in git history, that is the point). Roll forward: fix any consumer with --apply-consumer using the current token (--print-token)."
    [[ -n "$STATE_STAGED" ]] || die "nothing staged; nothing to roll back"
    local name; name="$(state_get consumer_token_name)"; name="${name:-$CONSUMER_TOKEN_NAME}"
    local old; old="$(read_secret_file "${STATE_DIR}/old-token")"; [[ -n "$old" ]] || old="$OLD_TOKEN"
    register_secret "$old"
    if [[ "$DRY_RUN" == 1 ]]; then
        dry "delete admin token ${name} on the server; restore INFLUX_ADMIN_TOKEN in .env; recreate ${PROXY_CONTAINER}; clear the staged state"
        return 0
    fi
    [[ "$(http_code "$old" "$INFLUX_URL_HOST")" == 200 ]] || die "the old admin token is not accepted any more; rollback is not possible"
    influx_cli "$old" "yes
" delete token --token-name "$name" || die "could not delete token ${name}; .env and the proxy were NOT touched"
    if influx_cli "$old" "" show tokens && printf '%s\n' "$CLI_OUT" | grep -q "[| ]${name} "; then die "token ${name} still exists on the server after delete"; fi
    status "deleted admin token ${name} on the server"
    local prev; prev="$(read_secret_file "${STATE_DIR}/env.INFLUX_ADMIN_TOKEN.prev")"
    if [[ "$prev" == "ABSENT" || -z "$prev" ]]; then env_remove INFLUX_ADMIN_TOKEN; env_set INFLUX_ADMIN_TOKEN "$old"
    else env_set INFLUX_ADMIN_TOKEN "$prev"; fi
    status ".env: INFLUX_ADMIN_TOKEN restored"
    compose database up -d --no-deps --force-recreate "$PROXY_CONTAINER" >/dev/null 2>&1 || die "could not recreate ${PROXY_CONTAINER}"
    wait_proxy_ok && status "proxy returns 200 with the restored token" || warn "proxy check failed: $(proxy_status_line)"
    rm -f "${STATE_DIR}/consumer-token"
    state_set staged_at ""
    status "ROLLED BACK (new token deleted, .env and proxy restored). Remember: the old token is still exposed."
}

do_verify_db() {
    container_running "$INFLUX_CONTAINER" || die "container '${INFLUX_CONTAINER}' is not running"
    load_db_tokens
    local fail=0 ft envtok c
    ft="$(json_token <"$TOKEN_FILE" 2>/dev/null || true)"
    if [[ -n "$ft" ]]; then c="$(http_code "$ft" "$INFLUX_URL_HOST")"; status "verify: token file token HTTP ${c} (want 200)"; [[ "$c" == 200 ]] || fail=1; else warn "token file missing"; fail=1; fi
    envtok="$(env_get INFLUX_ADMIN_TOKEN)"
    if [[ -n "$envtok" ]]; then c="$(http_code "$envtok" "$INFLUX_URL_HOST")"; status "verify: .env INFLUX_ADMIN_TOKEN HTTP ${c} (want 200)"; [[ "$c" == 200 ]] || fail=1; else warn ".env INFLUX_ADMIN_TOKEN not set"; fi
    if [[ -n "$(state_get revoked_at)" ]]; then
        local old; old="$(read_secret_file "${STATE_DIR}/old-token")"
        if [[ -n "$old" ]]; then c="$(http_code "$old" "$INFLUX_URL_HOST")"; status "verify: OLD (exposed) token HTTP ${c} (want 401)"; [[ "$c" == 401 ]] || fail=1
        else warn "old token copy not in ${STATE_DIR}; cannot re-test rejection"; fi
        [[ -n "$ft" && "$ft" != "$envtok" ]] || { warn "_admin token and INFLUX_ADMIN_TOKEN are identical; they should differ after the rotation"; fail=1; }
    else
        status "verify: not revoked yet (revoked_at empty); the exposed token is STILL VALID"
        fail=1
    fi
    if container_running "$PROXY_CONTAINER"; then
        wait_proxy_ok && status "verify: ${PROXY_CONTAINER} returns 200" || { warn "verify: ${PROXY_CONTAINER}: $(proxy_status_line)"; fail=1; }
    fi
    [[ -n "$ft" ]] && { status "named tokens on the server:"; show_tokens "$ft"; }
    mongo_tenant_check_safe
    [[ "$fail" == 0 ]] && status "VERIFY OK" || die "VERIFY found problems (see above)"
}

# ================================================================== consumer VMs (.82 / .90)
CONSUMER_SVCS=""; CONSUMER_OVERRIDE=""
consumer_setup() {
    if [[ "$ROLE" == application ]]; then CONSUMER_OVERRIDE="application"; CONSUMER_SVCS="grafana nodered"
    else CONSUMER_OVERRIDE="webserver"; CONSUMER_SVCS="server telegraf ws-a ws-a-run-compute-worker"; fi
}
INFLUX_URL_CONSUMER=""
consumer_url() {
    local u; u="$(env_get INFLUX_PROVISIONING_URL)"; INFLUX_URL_CONSUMER="${INFLUX_URL_OVERRIDE:-${u:-http://45.17.104.83:8086}}"
}
consumer_existing_svcs() { local s; for s in $CONSUMER_SVCS; do container_exists "$s" && printf '%s ' "$s"; done; echo; }

container_fp() { # fingerprint of $INFLUX_TOKEN inside a container
    "$DOCKER" exec "$1" sh -c 'printf %s "$INFLUX_TOKEN" | sha256sum | cut -c1-12' 2>/dev/null | tr -d '\r\n' || true
}

consumer_plan() {
    consumer_setup; consumer_url
    local tok; tok="$(env_get INFLUX_TOKEN)"
    if [[ -n "$tok" ]]; then
        status ".env INFLUX_TOKEN: present, ${#tok} chars (fingerprint $(fp "$tok")), InfluxDB ${INFLUX_URL_CONSUMER} says HTTP $(http_code "$tok" "$INFLUX_URL_CONSUMER") (200 = accepted, 401 = rejected)"
    else warn ".env INFLUX_TOKEN: NOT set"; fi
    local s want="" have
    want="$(consumer_existing_svcs)"
    status "services that use the token and exist here: ${want:-none}"
    for s in $want; do
        have="$(container_fp "$s")"
        status "  ${s}: running token fingerprint ${have:-unknown} $([[ -n "$tok" && "$have" == "$(fp "$tok")" ]] && echo '(matches .env)' || echo '(DIFFERS from .env or unreadable)')"
    done
    if [[ "$ACTION" == plan ]]; then
        status "PLAN (nothing is changed by --dry-run): --apply-consumer asks for the new token in a silent prompt, checks it against ${INFLUX_URL_CONSUMER},"
        status "  backs up .env (0600), sets INFLUX_TOKEN in place, then runs: docker compose -f docker-compose.yml -f overrides/${CONSUMER_OVERRIDE}/docker-compose.override.yml up -d --no-deps --no-build ${want}"
        status "dry-run complete; nothing was changed"
    fi
}

read_new_token() {
    local t=""
    if [[ "$TOKEN_STDIN" == 1 ]]; then IFS= read -r t || true
    else
        [[ -t 0 ]] || die "needs a terminal for the silent prompt, or use --token-stdin"
        printf 'Paste the NEW InfluxDB token (input is hidden), then Enter: ' >&2
        IFS= read -rs t; printf '\n' >&2
    fi
    t="${t//[[:space:]]/}"
    valid_token "$t" || die "that does not look like an InfluxDB 3 token (expected apiv3_..., got ${#t} chars)"
    printf '%s' "$t"
}

do_apply_consumer() {
    consumer_setup; consumer_url
    local svcs; svcs="$(consumer_existing_svcs)"
    [[ -n "${svcs// /}" ]] || die "none of: ${CONSUMER_SVCS} exist as containers here"
    if [[ "$DRY_RUN" == 1 ]]; then
        dry "read the new token (silent prompt); require HTTP 200 from ${INFLUX_URL_CONSUMER}"
        dry "back up .env to ${STATE_DIR_REAL}; save the previous INFLUX_TOKEN (0600) for --rollback; set INFLUX_TOKEN in .env in place"
        dry "docker compose -f docker-compose.yml -f overrides/${CONSUMER_OVERRIDE}/docker-compose.override.yml up -d --no-deps --no-build ${svcs}   (no --remove-orphans)"
        dry "verify: running containers report the new token fingerprint"
        return 0
    fi
    local tok code
    tok="$(read_new_token)"; register_secret "$tok"
    code="$(http_code "$tok" "$INFLUX_URL_CONSUMER")"
    [[ "$code" == 200 ]] || die "InfluxDB at ${INFLUX_URL_CONSUMER} answered HTTP ${code:-none} for the new token (want 200). Is it the token printed by --print-token on .83 (after --stage)? Nothing was changed."
    status "new token accepted by ${INFLUX_URL_CONSUMER} (${#tok} chars, fingerprint $(fp "$tok"))"
    cp -p "$ENV_FILE" "${STATE_DIR}/env.$(date +%Y%m%d%H%M%S).bak"; chmod 0600 "${STATE_DIR}"/env.*.bak
    local prev; prev="$(env_get INFLUX_TOKEN)"
    if [[ -n "$prev" ]]; then write_secret_file "${STATE_DIR}/env.INFLUX_TOKEN.prev" "$prev"; else printf 'ABSENT\n' >"${STATE_DIR}/env.INFLUX_TOKEN.prev"; fi
    env_set INFLUX_TOKEN "$tok"
    status ".env: INFLUX_TOKEN set in place (${#tok} chars)"
    # shellcheck disable=SC2086
    compose "$CONSUMER_OVERRIDE" up -d --no-deps --no-build $svcs >/dev/null 2>&1 || die "docker compose failed; restore with --rollback"
    status "recreated only: ${svcs}"
    state_set applied_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    consumer_check_running "$tok" || warn "some services do not report the new token yet (see above); run --verify in a minute"
    status "APPLIED on ${ROLE}. Check the apps, then continue with the next VM."
}

consumer_check_running() {
    local tok="$1" s have fail=0 want; want="$(fp "$tok")"
    sleep 3
    for s in $(consumer_existing_svcs); do
        container_running "$s" || { warn "  ${s}: not running"; fail=1; continue; }
        have="$(container_fp "$s")"
        if [[ "$have" == "$want" ]]; then status "  ${s}: running with the new token (fingerprint ${have})"
        else warn "  ${s}: token fingerprint ${have:-unreadable} does not match .env (${want})"; fail=1; fi
    done
    if [[ "$ROLE" == application ]] && container_running nodered; then
        have="$("$DOCKER" exec nodered sh -c 'printf %s "$NODERED_INFLUX_AUTHORIZATION" | sha256sum | cut -c1-12' 2>/dev/null | tr -d '\r\n' || true)"
        [[ "$have" == "$(fp "Bearer ${tok}")" ]] && status "  nodered: NODERED_INFLUX_AUTHORIZATION matches" || { warn "  nodered: NODERED_INFLUX_AUTHORIZATION does not match"; fail=1; }
    fi
    return "$fail"
}

do_verify_consumer() {
    consumer_setup; consumer_url
    local tok code; tok="$(env_get INFLUX_TOKEN)"
    [[ -n "$tok" ]] || die ".env INFLUX_TOKEN is not set"
    code="$(http_code "$tok" "$INFLUX_URL_CONSUMER")"
    status "verify: .env INFLUX_TOKEN against ${INFLUX_URL_CONSUMER}: HTTP ${code:-none} (want 200)"
    local fail=0; [[ "$code" == 200 ]] || fail=1
    consumer_check_running "$tok" || fail=1
    if [[ "$ROLE" == webserver ]] && container_running server; then
        local logs; logs="$("$DOCKER" logs --since 15m server 2>&1 | grep -c 'tenant Influx datasource ready' || true)"
        local bad; bad="$("$DOCKER" logs --since 15m server 2>&1 | grep 'tenant Influx datasource ready' | grep -c 'health=false' || true)"
        status "verify: server log, last 15 min: ${logs} tenant datasource refreshes, ${bad} with health=false"
    fi
    [[ "$fail" == 0 ]] && status "VERIFY OK" || die "VERIFY found problems (see above)"
}

do_rollback_consumer() {
    consumer_setup; consumer_url
    local prev; prev="$(read_secret_file "${STATE_DIR}/env.INFLUX_TOKEN.prev")"
    [[ -n "$prev" ]] || die "no previous INFLUX_TOKEN saved in ${STATE_DIR}; nothing to roll back"
    register_secret "$prev"
    local svcs; svcs="$(consumer_existing_svcs)"
    if [[ "$DRY_RUN" == 1 ]]; then dry "restore the previous INFLUX_TOKEN in .env and recreate: ${svcs}"; return 0; fi
    if [[ "$prev" == "ABSENT" ]]; then env_remove INFLUX_TOKEN
    else
        [[ "$(http_code "$prev" "$INFLUX_URL_CONSUMER")" == 200 ]] || warn "the previous token is NOT accepted by InfluxDB any more (revoked?). Rolling back would break the services."
        [[ "$ASSUME_YES" == 1 || "$(http_code "$prev" "$INFLUX_URL_CONSUMER")" == 200 ]] || die "refusing; use --yes to restore anyway"
        env_set INFLUX_TOKEN "$prev"
    fi
    # shellcheck disable=SC2086
    compose "$CONSUMER_OVERRIDE" up -d --no-deps --no-build $svcs >/dev/null 2>&1 || die "docker compose failed"
    status "ROLLED BACK: previous INFLUX_TOKEN restored, recreated: ${svcs}"
}

# ================================================================== dispatch
case "$ROLE:$ACTION" in
    db:plan) db_plan ;;
    db:stage) do_stage ;;
    db:print-token) do_print_token ;;
    db:revoke-old) do_revoke_old ;;
    db:refresh-tenant-influx) do_refresh_tenant ;;
    db:verify) do_verify_db ;;
    db:rollback) do_rollback_db ;;
    *:plan) consumer_plan ;;
    *:apply-consumer) do_apply_consumer ;;
    *:verify) do_verify_consumer ;;
    *:rollback) do_rollback_consumer ;;
esac
[[ "$DRY_RUN" == 1 && "$ACTION" != plan ]] && status "dry-run complete; nothing was changed"
exit 0
