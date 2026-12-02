#!/bin/bash
# influx-token-ensure.sh - CI deploy guard for the InfluxDB admin token.
# Used by .gitlab-ci.yml. Never prints a token value.
#
#   bash scripts/host/influx-token-ensure.sh db         # Database VM (.83)
#   bash scripts/host/influx-token-ensure.sh consumer   # Application (.82) / WebServer (.90)
#
# Why: influxdb/admin-token.json is no longer tracked in git. When the commit that
# stops tracking it is checked out on the runner, git DELETES the working-tree copy.
# The token must exist on the server only. This guard (db mode) makes sure that:
#   - influxdb/admin-token.json exists (restored from the running influxdb container,
#     whose bind mount still holds the old inode, or built from INFLUX_ADMIN_TOKEN in .env), and
#   - INFLUX_ADMIN_TOKEN exists in the root .env (used by the influx-token-proxy and CI).
# Consumer mode only checks that INFLUX_TOKEN is present in the root .env and is
# accepted by InfluxDB (fail-closed on 401/403; an unreachable DB VM only warns).
#
# TAAIB-INFLUX-TOKEN-ENSURE version 1
set -euo pipefail
umask 077

MODE="${1:-}"
SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ENV_FILE="${ENV_FILE:-${REPO_DIR}/.env}"
TOKEN_FILE="${TOKEN_FILE:-${REPO_DIR}/influxdb/admin-token.json}"
DOCKER="${TAAIB_DOCKER:-docker}"
INFLUX_CONTAINER="${INFLUX_CONTAINER:-influxdb}"
INFLUX_TOKEN_FILE_IN_CONTAINER="${INFLUX_TOKEN_FILE_IN_CONTAINER:-/etc/influxdb3/admin-token.json}"

say() { printf 'influx-token-ensure: %s\n' "$*"; }
die() { printf 'influx-token-ensure: ERROR: %s\n' "$*" >&2; exit 1; }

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

json_token() { sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1; }
valid_token() { [[ "${1:-}" =~ ^apiv3_[A-Za-z0-9_=+/-]{20,}$ ]]; }

http_code() { # http_code <token> <base-url>
    printf 'header = "Authorization: Bearer %s"\n' "$1" |
        curl -sS -o /dev/null -w '%{http_code}' --max-time 10 -K - "${2%/}/api/v3/configure/database?format=json" 2>/dev/null || true
}

case "$MODE" in
db)
    ftok=""
    [[ -r "$TOKEN_FILE" ]] && ftok="$(json_token <"$TOKEN_FILE")"
    if ! valid_token "$ftok"; then
        rec=""
        if "$DOCKER" inspect -f '{{.State.Running}}' "$INFLUX_CONTAINER" >/dev/null 2>&1; then
            rec="$("$DOCKER" exec "$INFLUX_CONTAINER" cat "$INFLUX_TOKEN_FILE_IN_CONTAINER" 2>/dev/null | json_token || true)"
            [[ -n "$rec" ]] && say "token file missing here; recovered it from the running ${INFLUX_CONTAINER} container"
        fi
        if ! valid_token "$rec"; then
            rec="$(env_get INFLUX_ADMIN_TOKEN)"
            [[ -n "$rec" ]] && say "token file missing here; rebuilt it from INFLUX_ADMIN_TOKEN in .env"
        fi
        valid_token "$rec" || die "no usable InfluxDB token: ${TOKEN_FILE} is missing and neither the ${INFLUX_CONTAINER} container nor .env (INFLUX_ADMIN_TOKEN) has one. Nothing was deployed. Create ${TOKEN_FILE} as root (see scripts/host/README-rotate-influx-token.md)."
        mkdir -p "$(dirname "$TOKEN_FILE")"
        [[ ! -d "$TOKEN_FILE" ]] || die "${TOKEN_FILE} is a directory (a failed bind mount created it). Remove it as root, then re-run."
        printf '{\n  "token": "%s",\n  "name": "_admin",\n  "description": "Admin token for InfluxDB 3 Core"\n}\n' "$rec" >"$TOKEN_FILE" ||
            die "cannot write ${TOKEN_FILE} (owner/permissions?). Run as root: see scripts/host/README-rotate-influx-token.md"
        ftok="$rec"
    fi
    chmod 0600 "$TOKEN_FILE" 2>/dev/null || true
    if [[ -z "$(env_get INFLUX_ADMIN_TOKEN)" ]]; then
        [[ -w "$ENV_FILE" ]] || die "INFLUX_ADMIN_TOKEN is missing in ${ENV_FILE} and the file is not writable here. Add it as root (see scripts/host/README-rotate-influx-token.md). Nothing was deployed."
        [[ -s "$ENV_FILE" && "$(tail -c1 "$ENV_FILE" | wc -l)" == 0 ]] && printf '\n' >>"$ENV_FILE"
        printf 'INFLUX_ADMIN_TOKEN=%s\n' "$ftok" >>"$ENV_FILE"
        say "added INFLUX_ADMIN_TOKEN to .env (${#ftok} chars, value not shown)"
    fi
    say "ok: token file present (${#ftok} chars), INFLUX_ADMIN_TOKEN present in .env"
    ;;
consumer)
    tok="$(env_get INFLUX_TOKEN)"
    [[ -n "$tok" ]] || die "INFLUX_TOKEN is missing or empty in ${ENV_FILE}. Services that need InfluxDB would start without a token. Nothing was deployed. See scripts/host/README-rotate-influx-token.md."
    valid_token "$tok" || die "INFLUX_TOKEN in ${ENV_FILE} does not look like an InfluxDB 3 token (expected apiv3_...). Nothing was deployed."
    url="$(env_get INFLUX_PROVISIONING_URL)"; url="${url:-http://45.17.104.83:8086}"
    code="$(http_code "$tok" "$url")"
    case "$code" in
        200) say "ok: INFLUX_TOKEN (${#tok} chars) is accepted by ${url}" ;;
        401|403) die "INFLUX_TOKEN in ${ENV_FILE} is REJECTED by ${url} (HTTP ${code}). Nothing was deployed." ;;
        *) say "WARN: could not verify INFLUX_TOKEN against ${url} (HTTP ${code:-none}); continuing" ;;
    esac
    ;;
*) die "usage: influx-token-ensure.sh db|consumer" ;;
esac
