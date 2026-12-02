#!/bin/bash
# prepare-backup-db-users.sh
# Read-only DATABASE backup identities on the Database VM (.83) for the
# TAAIB-vCPPS backup hand-off (Michael's letter items 4-5).
# Run as root on .83 only, by hand. NOT part of the CI deploy.
#
#   MongoDB      user  taaib_backup_ro  (built-in role "backup" on admin)
#   TimescaleDB  role  taaib_backup_ro  (LOGIN, pg_read_all_data, no superuser,
#                                        no createrole/createdb, read-only sessions)
#   InfluxDB 3   LIST databases only. InfluxDB 3 Core has no read-only tokens,
#                so NO token is created (see README).
#
# Everything is done with `docker exec` into the existing containers
# (helper containers on .83 cannot read host bind mounts).
#
# Secrets: the new passwords are generated here (openssl rand) into root-only
# files under /root/taaib-backup-secrets/ (0600). Only lengths are printed.
# Admin credentials come from the compose .env in the build dir and are never
# printed. They are handed to the containers through `docker exec -e VAR`
# (no value on the command line), the new passwords the same way.
#
# Usage:
#   bash prepare-backup-db-users.sh --dry-run
#   bash prepare-backup-db-users.sh
#   bash prepare-backup-db-users.sh --verify         (checks only, changes nothing)
#   bash prepare-backup-db-users.sh --rotate-passwords
#   bash prepare-backup-db-users.sh --rollback [--delete-secrets]
#   bash prepare-backup-db-users.sh --only mongo,timescale,influx
#
# TAAIB-BACKUP-DB-USERS version 1
set -euo pipefail
umask 077

VERSION="1"
BACKUP_USER="taaib_backup_ro"
SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/../../.env"
SECRETS_DIR="/root/taaib-backup-secrets"
DOCKER="${TAAIB_DOCKER:-docker}"          # test aid only
MONGO_CONTAINER="${MONGO_CONTAINER:-mongo}"
TS_CONTAINER="${TIMESCALE_CONTAINER:-timescaledb}"
INFLUX_CONTAINER="${INFLUX_CONTAINER:-influxdb}"
INFLUX_TOKEN_FILE_IN_CONTAINER="${INFLUX_TOKEN_FILE_IN_CONTAINER:-/etc/influxdb3/admin-token.json}"
INFLUX_URL_IN_CONTAINER="${INFLUX_URL_IN_CONTAINER:-http://localhost:8086}"
MONGO_BACKUP_ROLE="backup"

DRY_RUN=0
DO_ROLLBACK=0
DO_VERIFY=0
ROTATE=0
DELETE_SECRETS=0
ONLY="mongo,timescale,influx"
SKIP_ROOT_CHECK=0   # test aid only (--no-root-check)

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { printf '%s ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; exit 1; }
status() { log "STATUS: $*"; }
warn() { log "WARN: $*"; }

usage() {
    cat <<'EOS'
prepare-backup-db-users.sh - read-only DB backup identities on the DB VM (.83)

  --dry-run            Read-only look at the current state; show what would change
  --verify             Only run the read-only checks as the backup identities
  --rotate-passwords   Generate NEW passwords for existing identities
  --rollback           Drop taaib_backup_ro in Mongo and Timescale
                       (keeps the secret files unless --delete-secrets)
  --delete-secrets     With --rollback: also delete the password files
  --only LIST          Comma list of: mongo,timescale,influx (default: all)
  --env-file PATH      Compose .env (default: <repo>/.env next to scripts/)
  --secrets-dir PATH   Default /root/taaib-backup-secrets
  --help               This help

Must run as root (apply, rollback, verify). Never prints secret values.
EOS
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --dry-run) DRY_RUN=1; shift ;;
        --verify) DO_VERIFY=1; shift ;;
        --rotate-passwords) ROTATE=1; shift ;;
        --rollback) DO_ROLLBACK=1; shift ;;
        --delete-secrets) DELETE_SECRETS=1; shift ;;
        --only) [[ $# -ge 2 ]] || die "--only requires an argument"; ONLY="$2"; shift 2 ;;
        --env-file) [[ $# -ge 2 ]] || die "--env-file requires an argument"; ENV_FILE="$2"; shift 2 ;;
        --secrets-dir) [[ $# -ge 2 ]] || die "--secrets-dir requires an argument"; SECRETS_DIR="$2"; shift 2 ;;
        --no-root-check) SKIP_ROOT_CHECK=1; shift ;;   # test aid only
        --help|-h) usage; exit 0 ;;
        *) die "unknown argument: $1 (try --help)" ;;
    esac
done

[[ "$DO_ROLLBACK" == 1 && "$DO_VERIFY" == 1 ]] && die "--rollback and --verify cannot be combined"
[[ "$DO_ROLLBACK" == 1 && "$ROTATE" == 1 ]] && die "--rollback and --rotate-passwords cannot be combined"
[[ "$DELETE_SECRETS" == 1 && "$DO_ROLLBACK" == 0 ]] && die "--delete-secrets only makes sense with --rollback"

want() { [[ ",${ONLY}," == *",$1,"* ]]; }
for t in ${ONLY//,/ }; do
    case "$t" in mongo|timescale|influx) ;; *) die "--only: unknown target '$t'" ;; esac
done

# ---------------------------------------------------------------- helpers

# Replace known secret values in text before it can reach the terminal.
SECRETS_TO_SCRUB=()
register_secret() { [[ -n "${1:-}" ]] && SECRETS_TO_SCRUB+=("$1"); return 0; }
scrub() {
    local s="$1" v
    for v in "${SECRETS_TO_SCRUB[@]+"${SECRETS_TO_SCRUB[@]}"}"; do
        s="${s//"$v"/***}"
    done
    printf '%s' "$s"
}

# Read KEY from the .env file without sourcing it. Quotes stripped, CR removed.
env_get() {
    local key="$1" line val
    [[ -r "$ENV_FILE" ]] || { return 0; }
    line="$(grep -E "^${key}=" "$ENV_FILE" | tail -n 1 || true)"
    [[ -n "$line" ]] || return 0
    val="${line#*=}"
    val="${val%$'\r'}"
    if [[ "$val" == \"*\" && "${#val}" -ge 2 ]]; then val="${val:1:${#val}-2}"; fi
    if [[ "$val" == \'*\' && "${#val}" -ge 2 ]]; then val="${val:1:${#val}-2}"; fi
    printf '%s' "$val"
}

container_running() {
    [[ "$("$DOCKER" inspect -f '{{.State.Running}}' "$1" 2>/dev/null || true)" == "true" ]]
}

pw_len() { local f="$1" n; n="$(wc -c <"$f")"; echo $((n - 1)); }

gen_password() { openssl rand -hex 32; }

ensure_secrets_dir() {
    [[ -d "$SECRETS_DIR" ]] && return 0
    if [[ "$DRY_RUN" == 1 ]]; then log "DRY: mkdir -p ${SECRETS_DIR} && chmod 0700 ${SECRETS_DIR}"; return 0; fi
    mkdir -p "$SECRETS_DIR"
    chmod 0700 "$SECRETS_DIR"
    log "created ${SECRETS_DIR} (0700)"
}

# Run a command in a container, scrub secrets from stdout+stderr, return its status.
# usage: dexec <container> <env-names-comma> <cmd...>   (stdin is forwarded)
dexec() {
    local c="$1" envs="$2"; shift 2
    local args=() e out rc
    for e in ${envs//,/ }; do args+=(-e "$e"); done
    set +e
    out="$("$DOCKER" exec -i "${args[@]+"${args[@]}"}" "$c" "$@" 2>&1)"
    rc=$?
    set -e
    scrub "$out"; [[ -n "$out" ]] && printf '\n'
    return "$rc"
}
# Same but capture scrubbed output into a variable named by $1 (no terminal output).
dexec_capture() {
    local __var="$1" __c="$2" __envs="$3"; shift 3
    local __args=() __e __out __rc
    for __e in ${__envs//,/ }; do __args+=(-e "$__e"); done
    set +e
    __out="$("$DOCKER" exec -i "${__args[@]+"${__args[@]}"}" "$__c" "$@" 2>&1)"
    __rc=$?
    set -e
    printf -v "$__var" '%s' "$(scrub "$__out")"
    return "$__rc"
}

# ---------------------------------------------------------------- preflight

if [[ "$SKIP_ROOT_CHECK" == 0 && "$(id -u)" != "0" ]]; then
    die "run as root (needs docker and /root for the secret files). Dry-run needs root too because it reads .env and queries the containers read-only."
fi
command -v "$DOCKER" >/dev/null 2>&1 || die "docker not found"
command -v openssl >/dev/null 2>&1 || die "openssl not found"
[[ -r "$ENV_FILE" ]] || warn "cannot read ${ENV_FILE}; will fall back to container environments for admin credentials"

MODE="apply"
[[ "$DRY_RUN" == 1 ]] && MODE="dry-run"
[[ "$DO_VERIFY" == 1 ]] && MODE="verify"
if [[ "$DO_ROLLBACK" == 1 ]]; then
    MODE="rollback"
    [[ "$DRY_RUN" == 1 ]] && MODE="rollback (dry-run)"
fi
status "TAAIB backup DB identities v${VERSION}, mode=${MODE}, targets=${ONLY}"
status "identity: ${BACKUP_USER}; env file: ${ENV_FILE}; secrets dir: ${SECRETS_DIR}"

# Decide per identity: secret file handling.
# prepare_secret <name> -> sets NEW_PASS, SET_PASS (0/1), SECRET_FILE, SECRET_TMP
prepare_secret() {
    local name="$1" exists="$2"
    SECRET_FILE="${SECRETS_DIR}/${name}-${BACKUP_USER}.pass"
    SECRET_TMP=""
    NEW_PASS=""
    SET_PASS=0
    if [[ -s "$SECRET_FILE" && "$ROTATE" == 0 ]]; then
        NEW_PASS="$(<"$SECRET_FILE")"
        register_secret "$NEW_PASS"
        if [[ "$exists" == 1 ]]; then
            SET_PASS=0
            status "${name}: identity exists, password file present ($(pw_len "$SECRET_FILE") chars), password left unchanged"
        else
            SET_PASS=1
            status "${name}: using existing password file ($(pw_len "$SECRET_FILE") chars) for the new identity"
        fi
        return 0
    fi
    if [[ "$exists" == 1 && "$ROTATE" == 0 ]]; then
        die "${name}: ${BACKUP_USER} already exists but ${SECRET_FILE} is missing. Re-run with --rotate-passwords to set a new password (or --rollback first)."
    fi
    SET_PASS=1
    if [[ "$DRY_RUN" == 1 ]]; then
        status "${name}: DRY would generate a new password (64 hex chars) into ${SECRET_FILE} (0600)"
        NEW_PASS="dry-run-placeholder"
        return 0
    fi
    NEW_PASS="$(gen_password)"
    register_secret "$NEW_PASS"
    SECRET_TMP="${SECRET_FILE}.new"
    ( umask 077; printf '%s\n' "$NEW_PASS" >"$SECRET_TMP" )
    chmod 0600 "$SECRET_TMP"
    status "${name}: generated a new password (${#NEW_PASS} chars) into ${SECRET_TMP}"
}
commit_secret() {
    [[ -n "$SECRET_TMP" && -f "$SECRET_TMP" ]] || return 0
    mv -f "$SECRET_TMP" "$SECRET_FILE"
    chmod 0600 "$SECRET_FILE"
    status "password file in place: ${SECRET_FILE} ($(pw_len "$SECRET_FILE") chars)"
}
discard_secret() { [[ -n "${SECRET_TMP:-}" && -f "$SECRET_TMP" ]] && rm -f "$SECRET_TMP"; return 0; }

# ================================================================== MongoDB
MONGO_JS='
const A = db.getSiblingDB("admin");
A.auth(process.env.TAAIB_ADMIN_USER, process.env.TAAIB_ADMIN_PASS);
const name = process.env.TAAIB_BACKUP_USER, mode = process.env.TAAIB_MODE;
const roleWanted = process.env.TAAIB_ROLE;
const u = A.getUser(name);
const roles = u ? u.roles.map(r => r.role + "@" + r.db).sort().join(",") : "";
const want = roleWanted + "@admin";
if (mode === "check") {
  print("RESULT exists=" + (u ? 1 : 0) + " roles=" + roles + " version=" + db.version());
} else if (mode === "apply") {
  if (!u) {
    A.createUser({ user: name, pwd: process.env.TAAIB_NEW_PASS, roles: [{ role: roleWanted, db: "admin" }] });
    print("RESULT created");
  } else if (roles === want && process.env.TAAIB_SET_PASS !== "1") {
    print("RESULT unchanged roles=" + roles);
  } else {
    const upd = { roles: [{ role: roleWanted, db: "admin" }] };
    if (process.env.TAAIB_SET_PASS === "1") upd.pwd = process.env.TAAIB_NEW_PASS;
    A.updateUser(name, upd);
    print("RESULT updated roles_before=" + roles + " password_changed=" + (process.env.TAAIB_SET_PASS === "1" ? 1 : 0));
  }
} else if (mode === "rollback") {
  if (u) { A.dropUser(name); print("RESULT dropped"); } else { print("RESULT absent"); }
} else { throw new Error("bad mode"); }
'

mongo_run() { # mongo_run <mode>  (uses ADMIN creds + NEW_PASS in env)
    export TAAIB_MODE="$1"
    dexec "$MONGO_CONTAINER" \
        TAAIB_ADMIN_USER,TAAIB_ADMIN_PASS,TAAIB_BACKUP_USER,TAAIB_MODE,TAAIB_ROLE,TAAIB_NEW_PASS,TAAIB_SET_PASS \
        mongosh --quiet --norc --eval "$MONGO_JS"
}

load_mongo_admin() {
    local u p
    u="$(env_get MONGO_ROOT_USER)"
    p="$(env_get MONGO_ROOT_PASSWORD)"
    if [[ -z "$u" ]]; then u="$("$DOCKER" exec "$MONGO_CONTAINER" printenv MONGO_INITDB_ROOT_USERNAME 2>/dev/null || true)"; fi
    if [[ -z "$p" ]]; then p="$("$DOCKER" exec "$MONGO_CONTAINER" printenv MONGO_INITDB_ROOT_PASSWORD 2>/dev/null || true)"; fi
    [[ -n "$u" && -n "$p" ]] || die "mongo: admin credentials not found in ${ENV_FILE} nor in the container environment"
    export TAAIB_ADMIN_USER="$u" TAAIB_ADMIN_PASS="$p" TAAIB_BACKUP_USER="$BACKUP_USER" TAAIB_ROLE="$MONGO_BACKUP_ROLE"
    export TAAIB_NEW_PASS="" TAAIB_SET_PASS="0"
    register_secret "$p"
    status "mongo: admin credentials loaded (values not shown)"
}

mongo_state() { # sets MONGO_STATE to the RESULT line
    local out
    export TAAIB_MODE=check
    dexec_capture out "$MONGO_CONTAINER" \
        TAAIB_ADMIN_USER,TAAIB_ADMIN_PASS,TAAIB_BACKUP_USER,TAAIB_MODE,TAAIB_ROLE,TAAIB_NEW_PASS,TAAIB_SET_PASS \
        mongosh --quiet --norc --eval "$MONGO_JS" || die "mongo: cannot query state: ${out}"
    MONGO_STATE="$(printf '%s\n' "$out" | grep '^RESULT ' | tail -n 1 || true)"
    [[ -n "$MONGO_STATE" ]] || die "mongo: unexpected output while reading state: ${out}"
}

verify_mongo() {
    local f="${SECRETS_DIR}/mongo-${BACKUP_USER}.pass" pw out
    [[ -s "$f" ]] || { warn "mongo verify: ${f} missing, skipped"; return 0; }
    pw="$(<"$f")"; register_secret "$pw"
    export TAAIB_NEW_PASS="$pw"
    local js='
const a = db.getSiblingDB("admin");
a.auth(process.env.TAAIB_BACKUP_USER, process.env.TAAIB_NEW_PASS);
const dbs = a.adminCommand({ listDatabases: 1, nameOnly: true }).databases.map(d => d.name);
let readable = 0, denied = 0, total = 0;
for (const n of dbs) { if (n === "local" || n === "config") continue;
  const d = a.getSiblingDB(n);
  for (const c of d.getCollectionNames()) { total++; try { d.getCollection(c).findOne(); readable++; } catch (e) { denied++; } } }
let writeDenied = 0;
try { a.getSiblingDB("taaib_backup_verify").probe.insertOne({ x: 1 }); } catch (e) { writeDenied++; }
try { a.getSiblingDB("admin").createUser({ user: "taaib_should_fail", pwd: "x", roles: [] }); } catch (e) { writeDenied++; }
print("RESULT databases=" + dbs.length + " collections=" + total + " readable=" + readable + " read_denied=" + denied + " writes_denied=" + writeDenied + "/2");
'
    if dexec_capture out "$MONGO_CONTAINER" TAAIB_BACKUP_USER,TAAIB_NEW_PASS mongosh --quiet --norc --eval "$js"; then
        local r; r="$(printf '%s\n' "$out" | grep '^RESULT ' | tail -n 1)"
        status "mongo verify as ${BACKUP_USER}: ${r#RESULT }"
        [[ "$r" == *"read_denied=0"* && "$r" == *"writes_denied=2/2"* ]] || die "mongo verify FAILED: ${r:-$out}"
    else
        die "mongo verify FAILED to authenticate or run: ${out}"
    fi
    export TAAIB_NEW_PASS=""
}

do_mongo() {
    want mongo || return 0
    status "---- MongoDB (${MONGO_CONTAINER}) ----"
    container_running "$MONGO_CONTAINER" || die "mongo: container '${MONGO_CONTAINER}' is not running"
    load_mongo_admin
    mongo_state
    status "mongo: current state: ${MONGO_STATE#RESULT }"
    local exists=0; [[ "$MONGO_STATE" == *"exists=1"* ]] && exists=1

    if [[ "$DO_VERIFY" == 1 ]]; then verify_mongo; return 0; fi

    if [[ "$DO_ROLLBACK" == 1 ]]; then
        if [[ "$DRY_RUN" == 1 ]]; then
            [[ $exists == 1 ]] && log "DRY: mongo: dropUser ${BACKUP_USER} on admin" || log "DRY: mongo: ${BACKUP_USER} absent, nothing to drop"
            return 0
        fi
        mongo_run rollback | sed 's/^/mongo: /'
        return 0
    fi

    prepare_secret mongo "$exists"
    if [[ "$DRY_RUN" == 1 ]]; then
        if [[ $exists == 1 ]]; then
            log "DRY: mongo: would ensure ${BACKUP_USER} has exactly role ${MONGO_BACKUP_ROLE}@admin$([[ $SET_PASS == 1 ]] && echo ' and set a new password')"
        else
            log "DRY: mongo: would create ${BACKUP_USER} on admin with role ${MONGO_BACKUP_ROLE}@admin"
        fi
        return 0
    fi
    export TAAIB_NEW_PASS="$NEW_PASS" TAAIB_SET_PASS="$SET_PASS"
    if mongo_run apply | sed 's/^/mongo: /'; then
        commit_secret
    else
        discard_secret
        export TAAIB_NEW_PASS=""
        die "mongo: apply failed"
    fi
    export TAAIB_NEW_PASS="" TAAIB_SET_PASS="0"
    verify_mongo
}

# ================================================================ Timescale
TS_ADMIN_USER=""; TS_DB=""

load_ts_admin() {
    local u p d
    u="$(env_get TIMESCALE_USER)"; u="${u:-taaib_admin}"
    p="$(env_get TIMESCALE_PASSWORD)"
    d="$(env_get TIMESCALE_DB)"; d="${d:-taaib_telemetry}"
    if [[ -z "$p" ]]; then p="$("$DOCKER" exec "$TS_CONTAINER" printenv POSTGRES_PASSWORD 2>/dev/null || true)"; fi
    [[ -n "$p" ]] || die "timescale: admin password not found in ${ENV_FILE} nor in the container environment"
    [[ "$u" =~ ^[A-Za-z0-9_]+$ && "$d" =~ ^[A-Za-z0-9_]+$ ]] || die "timescale: unexpected characters in TIMESCALE_USER/TIMESCALE_DB"
    TS_ADMIN_USER="$u"; TS_DB="$d"
    export PGPASSWORD="$p"
    register_secret "$p"
    status "timescale: admin credentials loaded (user ${u}, db ${d}; password not shown)"
}

# psql inside the container as admin. SQL on stdin.
ts_psql() { # ts_psql <db> [extra psql args...]
    local db="$1"; shift
    dexec "$TS_CONTAINER" PGPASSWORD,TAAIB_NEW_PASS,TAAIB_SET_PASS \
        psql -X -q -v ON_ERROR_STOP=1 -U "$TS_ADMIN_USER" -d "$db" "$@"
}
ts_query() { # ts_query <var> <db> <sql>
    local __v="$1" db="$2" sql="$3" out
    dexec_capture out "$TS_CONTAINER" PGPASSWORD,TAAIB_NEW_PASS \
        psql -X -q -At -v ON_ERROR_STOP=1 -U "$TS_ADMIN_USER" -d "$db" -c "$sql" || die "timescale: query failed: ${out}"
    printf -v "$__v" '%s' "$out"
}

# Run a command as the backup role inside the timescale container, over TCP
# (container IP, or $TAAIB_TS_VERIFY_HOST) so the password is really checked
# (the local socket may be "trust" in pg_hba.conf). Args after "--" go to the tool.
ts_as_backup() { # ts_as_backup <var> <tool-and-pipeline-with-$H> <args...>
    local __v="$1" body="$2"; shift 2
    local envs="TAAIB_NEW_PASS"
    [[ -n "${TAAIB_TS_VERIFY_HOST:-}" ]] && { export TAAIB_TS_VERIFY_HOST; envs="TAAIB_NEW_PASS,TAAIB_TS_VERIFY_HOST"; }
    local pre='set -o pipefail; H="${TAAIB_TS_VERIFY_HOST:-$(hostname -i 2>/dev/null | cut -d" " -f1)}"; H="${H:-127.0.0.1}"; export PGPASSWORD="$TAAIB_NEW_PASS"; '
    dexec_capture "$__v" "$TS_CONTAINER" "$envs" bash -c "${pre}${body}" _ "$@"
}

verify_ts() {
    local f="${SECRETS_DIR}/timescale-${BACKUP_USER}.pass" pw out
    [[ -s "$f" ]] || { warn "timescale verify: ${f} missing, skipped"; return 0; }
    pw="$(<"$f")"; register_secret "$pw"
    export TAAIB_NEW_PASS="$pw"
    # 1) identity flags + read-only session
    local sql="select current_user, current_setting('transaction_read_only'), (select rolsuper or rolcreaterole or rolcreatedb or rolbypassrls or rolreplication from pg_roles where rolname=current_user), pg_has_role(current_user,'pg_read_all_data','member')"
    ts_as_backup out 'psql -X -q -At -F "|" -v ON_ERROR_STOP=1 -h "$H" -U "$1" -d "$2" -c "$3"' \
        "$BACKUP_USER" "$TS_DB" "$sql" || die "timescale verify FAILED to log in as ${BACKUP_USER} (password over TCP): ${out}"
    status "timescale verify: password login ok; (user|read_only_session|has_privileged_flags|pg_read_all_data) = ${out}"
    [[ "$out" == "${BACKUP_USER}|on|f|t" ]] || die "timescale verify FAILED: unexpected identity flags"
    # 2) writes are denied (even with default_transaction_read_only overridden)
    if ts_as_backup out 'psql -X -q -At -v ON_ERROR_STOP=1 -h "$H" -U "$1" -d "$2" -c "set default_transaction_read_only=off; create table taaib_backup_write_probe(x int)"' \
        "$BACKUP_USER" "$TS_DB"; then
        die "timescale verify FAILED: ${BACKUP_USER} could create a table"
    fi
    status "timescale verify: write attempt (CREATE TABLE) denied as expected"
    # 3) pg_dump as the backup role. Schema-only here (cheap, but touches every schema,
    #    hypertable and extension object). Run a full data dump as the first real backup test.
    if ts_as_backup out 'pg_dump -s -Fc -h "$H" -U "$1" -d "$2" | wc -c' "$BACKUP_USER" "$TS_DB"; then
        status "timescale verify: pg_dump -s -Fc of ${TS_DB} as ${BACKUP_USER} ok (${out//[^0-9]/} bytes)"
        [[ "${out//[^0-9]/}" -gt 1000 ]] || die "timescale verify FAILED: pg_dump output suspiciously small"
    else
        die "timescale verify FAILED: pg_dump as ${BACKUP_USER} failed: ${out}"
    fi
    if ts_as_backup out 'pg_dumpall --roles-only --no-role-passwords -d "host=$H user=$1 dbname=$2" | wc -l' "$BACKUP_USER" "$TS_DB"; then
        status "timescale verify: pg_dumpall --roles-only --no-role-passwords ok (${out//[^0-9]/} lines)"
    else
        warn "timescale verify: pg_dumpall --roles-only failed (roles would need another export path): ${out}"
    fi
    export TAAIB_NEW_PASS=""
}

read -r -d '' TS_SQL_APPLY <<'EOSQL' || true
-- keep the new password out of server logs / pg_stat_statements / pgaudit for this session
SET log_statement = none;
SET log_min_duration_statement = -1;
SET log_min_error_statement = panic;
SET pg_stat_statements.track = none;
SET pgaudit.log = none;
\getenv newpass TAAIB_NEW_PASS
\getenv setpass TAAIB_SET_PASS
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 5', :'bkuser')
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'bkuser') \gexec
SELECT format('ALTER ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 5', :'bkuser') \gexec
SELECT format('ALTER ROLE %I SET default_transaction_read_only = on', :'bkuser') \gexec
SELECT format('GRANT pg_read_all_data TO %I', :'bkuser') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'bkdb', :'bkuser') \gexec
SELECT (:'setpass' = '1') AS setp \gset
\if :setp
SELECT format('ALTER ROLE %I PASSWORD %L', :'bkuser', :'newpass') \gexec
\endif
EOSQL

# per database: remove everything the role holds there
read -r -d '' TS_SQL_ROLLBACK_DB <<'EOSQL' || true
SET log_statement = none;
SELECT format('REVOKE CONNECT ON DATABASE %I FROM %I', :'bkdb', :'bkuser')
  WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'bkuser') \gexec
SELECT format('DROP OWNED BY %I', :'bkuser')
  WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'bkuser') \gexec
EOSQL

# once, after every database was cleaned
read -r -d '' TS_SQL_ROLLBACK_ROLE <<'EOSQL' || true
SELECT format('DROP ROLE %I', :'bkuser')
  WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'bkuser') \gexec
EOSQL

do_timescale() {
    want timescale || return 0
    status "---- TimescaleDB (${TS_CONTAINER}) ----"
    container_running "$TS_CONTAINER" || die "timescale: container '${TS_CONTAINER}' is not running"
    load_ts_admin
    local ver tsv dbs state exists=0
    ts_query ver "$TS_DB" "select current_setting('server_version')"
    ts_query tsv "$TS_DB" "select coalesce((select extversion from pg_extension where extname='timescaledb'),'not installed')"
    ts_query dbs "$TS_DB" "select string_agg(datname, ',' order by datname) from pg_database where not datistemplate"
    status "timescale: PostgreSQL ${ver}, timescaledb extension ${tsv}; databases: ${dbs}"
    [[ "${ver%%.*}" -ge 14 ]] || die "timescale: PostgreSQL >= 14 is required for pg_read_all_data (found ${ver})"
    local nschemas nroles
    ts_query nschemas "$TS_DB" "select count(*) from pg_namespace where nspname like 'taaib\\_tenant\\_%'"
    ts_query nroles "$TS_DB" "select count(*) from pg_roles where rolname like 'taaib\\_%'"
    status "timescale: ${nschemas} tenant schemas, ${nroles} roles named taaib_* (all are covered by pg_read_all_data)"
    ts_query state "$TS_DB" "select coalesce((select rolname||' super='||rolsuper||' login='||rolcanlogin||' createrole='||rolcreaterole||' createdb='||rolcreatedb||' bypassrls='||rolbypassrls||' read_all_data='||pg_has_role(rolname,'pg_read_all_data','member')||' password_set='||(select (rolpassword is not null) from pg_authid a where a.rolname=r.rolname) from pg_roles r where rolname='${BACKUP_USER}'),'absent')"
    status "timescale: current state of ${BACKUP_USER}: ${state}"
    [[ "$state" == "absent" ]] || exists=1
    # a role left over from an interrupted run (no password yet) counts as "not yet usable"
    local exists_pw=$exists
    [[ "$state" == *"password_set=false"* ]] && exists_pw=0
    local rls; ts_query rls "$TS_DB" "select count(*) from pg_class where relrowsecurity and relnamespace::regnamespace::text not in ('pg_catalog','information_schema')"
    if [[ "$rls" != "0" ]]; then warn "timescale: ${rls} table(s) have row level security enabled; pg_dump as ${BACKUP_USER} would fail on them (it has no BYPASSRLS). Review before relying on backups."; fi

    if [[ "$DO_VERIFY" == 1 ]]; then verify_ts; return 0; fi

    if [[ "$DO_ROLLBACK" == 1 ]]; then
        if [[ "$DRY_RUN" == 1 ]]; then
            [[ $exists == 1 ]] && log "DRY: timescale: REVOKE CONNECT, DROP OWNED BY and DROP ROLE ${BACKUP_USER}" || log "DRY: timescale: ${BACKUP_USER} absent, nothing to drop"
            return 0
        fi
        local d
        for d in $(printf '%s' "$dbs" | tr ',' ' '); do
            [[ "$d" =~ ^[A-Za-z0-9_]+$ ]] || continue
            printf '%s\n' "$TS_SQL_ROLLBACK_DB" | ts_psql "$d" -v bkuser="$BACKUP_USER" -v bkdb="$d" >/dev/null \
                || warn "timescale: cleanup in database ${d} failed (may be not connectable); continuing"
        done
        printf '%s\n' "$TS_SQL_ROLLBACK_ROLE" | ts_psql "$TS_DB" -v bkuser="$BACKUP_USER" >/dev/null
        ts_query state "$TS_DB" "select count(*) from pg_roles where rolname='${BACKUP_USER}'"
        [[ "$state" == "0" ]] || die "timescale: rollback failed, role still exists"
        status "timescale: role ${BACKUP_USER} dropped"
        return 0
    fi

    prepare_secret timescale "$exists_pw"
    if [[ "$DRY_RUN" == 1 ]]; then
        log "DRY: timescale: would $([[ $exists == 1 ]] && echo ensure || echo create) LOGIN role ${BACKUP_USER} (NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS, CONNECTION LIMIT 5, default_transaction_read_only=on)"
        log "DRY: timescale: would GRANT pg_read_all_data and CONNECT on ${TS_DB} to ${BACKUP_USER}$([[ $SET_PASS == 1 ]] && echo '; set a new password')"
        return 0
    fi
    export TAAIB_NEW_PASS="$NEW_PASS" TAAIB_SET_PASS="$SET_PASS"
    if printf '%s\n' "$TS_SQL_APPLY" | ts_psql "$TS_DB" -v bkuser="$BACKUP_USER" -v bkdb="$TS_DB"; then
        commit_secret
        status "timescale: role ${BACKUP_USER} ensured"
    else
        discard_secret
        export TAAIB_NEW_PASS=""
        die "timescale: apply failed"
    fi
    export TAAIB_NEW_PASS="" TAAIB_SET_PASS="0"
    verify_ts
}

# ================================================================== InfluxDB
do_influx() {
    want influx || return 0
    status "---- InfluxDB (${INFLUX_CONTAINER}) - list only, nothing is created ----"
    container_running "$INFLUX_CONTAINER" || { warn "influx: container '${INFLUX_CONTAINER}' is not running; skipped"; return 0; }
    local ver img out
    dexec_capture ver "$INFLUX_CONTAINER" "" influxdb3 --version || ver="unknown"
    img="$("$DOCKER" inspect -f '{{.Config.Image}}' "$INFLUX_CONTAINER" 2>/dev/null || echo unknown)"
    status "influx: image ${img}; binary: ${ver}"
    case "$img$ver" in
        *influxdb:3*|*influxdb3*) status "influx: InfluxDB 3 detected. Core edition has admin tokens only (no read-only / per-database tokens; those are Enterprise-only). NO token will be created." ;;
        *) warn "influx: not recognised as InfluxDB 3 - check manually" ;;
    esac
    # The token stays inside the container: read from the mounted token file, passed as env to the CLI.
    if dexec_capture out "$INFLUX_CONTAINER" "" sh -c '
        tok="$(sed -n "s/.*\"token\"[[:space:]]*:[[:space:]]*\"\\([^\"]*\\)\".*/\\1/p" "'"$INFLUX_TOKEN_FILE_IN_CONTAINER"'")"
        [ -n "$tok" ] || { echo "no token found in token file" >&2; exit 3; }
        INFLUXDB3_AUTH_TOKEN="$tok" influxdb3 show databases --host "'"$INFLUX_URL_IN_CONTAINER"'" --format csv'; then
        status "influx: databases (read-only listing):"
        printf '%s\n' "$out" | sed 's/^/    /'
    else
        warn "influx: could not list databases: ${out}"
    fi
    status "influx: backup plan - see README (section InfluxDB): no dedicated identity is created by this script"
}

# ====================================================================== main
if [[ "$DRY_RUN" == 1 ]]; then ensure_secrets_dir; fi
if [[ "$DRY_RUN" == 0 && "$DO_VERIFY" == 0 && "$DO_ROLLBACK" == 0 ]]; then ensure_secrets_dir; fi

do_mongo
do_timescale
do_influx

case "$MODE" in
    dry-run*|rollback*\(dry-run\)) status "dry-run complete; nothing was changed" ;;
    verify) status "verify complete" ;;
    rollback)
        if [[ "$DELETE_SECRETS" == 1 ]]; then
            rm -f "${SECRETS_DIR}/mongo-${BACKUP_USER}.pass" "${SECRETS_DIR}/timescale-${BACKUP_USER}.pass"
            status "password files deleted"
        else
            status "rollback done; password files kept in ${SECRETS_DIR} (use --delete-secrets to remove)"
        fi ;;
    *) status "applied. Secret files in ${SECRETS_DIR} (root only). Nothing was printed except lengths." ;;
esac
