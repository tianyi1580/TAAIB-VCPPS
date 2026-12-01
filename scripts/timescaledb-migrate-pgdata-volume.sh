#!/usr/bin/env bash
# Copy live TimescaleDB PGDATA from the timescaledb-ha container layer
# onto the named Docker volume, then leave the volume ready for
# PGDATA=/var/lib/postgresql/data (see docker-compose.yml).
#
# Why: timescale/timescaledb-ha:pg16 defaults to
# PGDATA=/home/postgres/pgdata/data, which is NOT the compose mount
# (timescaledb_data -> /var/lib/postgresql/data). Recreating the
# container wipes tenant schemas. This script is idempotent and
# fail-closed: if migration is required and cannot complete, it exits
# non-zero so CI must NOT run `docker compose up` for timescaledb.
#
# Usage on Database VM (.83), from the compose project directory:
#   bash scripts/timescaledb-migrate-pgdata-volume.sh
#
# Backups (mode 700/600) go to /var/backups/taaib-timescaledb — outside
# the GitLab build dir so git clean will not delete them. The dump file
# contains roles; do not print, commit, or copy it off-box casually.
#
# Env (optional):
#   CONTAINER_NAME   default timescaledb
#   TARGET_PGDATA    default /var/lib/postgresql/data (must match compose)
#   DEFAULT_HA_PGDATA default /home/postgres/pgdata/data
#   BACKUP_ROOT      default /var/backups/taaib-timescaledb
#   POSTGRES_UID     default 1000 (HA image postgres user)
#   HELPER_IMAGE     default alpine:3.20
#   TAAIB_TS_MIGRATE_CONFIRM_VOLUME=1
#     only if the named volume already has a cluster AND the container
#     layer still has one, and you have confirmed the volume copy is the
#     one to keep (otherwise the script refuses).
#
# This script does not start the container. CI / compose up follows.

set -euo pipefail

CONTAINER_NAME="${CONTAINER_NAME:-timescaledb}"
TARGET_PGDATA="${TARGET_PGDATA:-/var/lib/postgresql/data}"
DEFAULT_HA_PGDATA="${DEFAULT_HA_PGDATA:-/home/postgres/pgdata/data}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/taaib-timescaledb}"
POSTGRES_UID="${POSTGRES_UID:-1000}"
HELPER_IMAGE="${HELPER_IMAGE:-alpine:3.20}"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERROR: $*"; exit 1; }

container_exists() {
  docker inspect "$CONTAINER_NAME" >/dev/null 2>&1
}

container_running() {
  [[ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER_NAME" 2>/dev/null || echo false)" == "true" ]]
}

# Works for running and stopped containers. Does not print file contents.
container_has_pg_version() {
  local path="$1"
  local tmp
  tmp="$(mktemp)"
  if docker cp "${CONTAINER_NAME}:${path}/PG_VERSION" "$tmp" >/dev/null 2>&1 && [[ -s "$tmp" ]]; then
    rm -f "$tmp"
    return 0
  fi
  rm -f "$tmp"
  return 1
}

volume_has_pg_version() {
  local vol="$1"
  docker run --rm --user 0:0 -v "${vol}:/dest" "$HELPER_IMAGE" test -f /dest/PG_VERSION
}

container_pgdata_env() {
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$CONTAINER_NAME" 2>/dev/null \
    | awk -F= '/^PGDATA=/{print substr($0,8); exit}'
}

resolve_volume() {
  local name=""
  if container_exists; then
    name="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "'"$TARGET_PGDATA"'"}}{{.Name}}{{end}}{{end}}' "$CONTAINER_NAME")"
    if [[ -n "$name" ]]; then
      printf '%s\n' "$name"
      return 0
    fi
  fi
  local -a vols=()
  # shellcheck disable=SC2207
  vols=($(docker volume ls -q | grep -E 'timescaledb_data$' || true))
  if [[ ${#vols[@]} -eq 1 ]]; then
    printf '%s\n' "${vols[0]}"
    return 0
  fi
  if [[ ${#vols[@]} -gt 1 ]]; then
    die "multiple Docker volumes match timescaledb_data; set the mount via a running ${CONTAINER_NAME} container"
  fi
  return 1
}

chown_volume() {
  local vol="$1"
  docker run --rm --user 0:0 -v "${vol}:/dest" "$HELPER_IMAGE" \
    sh -c "chown -R ${POSTGRES_UID}:${POSTGRES_UID} /dest && chmod 700 /dest"
}

ensure_backup_root() {
  mkdir -p "$BACKUP_ROOT"
  chmod 700 "$BACKUP_ROOT"
}

marker_path() {
  local vol="$1"
  printf '%s/migrated-%s\n' "$BACKUP_ROOT" "$vol"
}

if ! command -v docker >/dev/null 2>&1; then
  die "docker is not available"
fi

VOLUME_NAME=""
if VOLUME_NAME="$(resolve_volume)"; then
  log "Named volume: ${VOLUME_NAME}"
else
  VOLUME_NAME=""
  log "Named volume not found yet (fresh host or container not created)"
fi

VOL_OK=0
if [[ -n "$VOLUME_NAME" ]] && volume_has_pg_version "$VOLUME_NAME"; then
  VOL_OK=1
fi

LIVE_PGDATA=""
LIVE_OLD=0
LIVE_NEW=0
if container_exists; then
  LIVE_PGDATA="$(container_pgdata_env || true)"
  if [[ -z "$LIVE_PGDATA" ]]; then
    LIVE_PGDATA="$DEFAULT_HA_PGDATA"
  fi
  log "Container PGDATA: ${LIVE_PGDATA}"
  if [[ "$LIVE_PGDATA" == "$TARGET_PGDATA" ]] && container_has_pg_version "$TARGET_PGDATA"; then
    LIVE_NEW=1
  elif container_has_pg_version "$LIVE_PGDATA"; then
    if [[ "$LIVE_PGDATA" != "$TARGET_PGDATA" ]]; then
      LIVE_OLD=1
    else
      LIVE_NEW=1
    fi
  elif container_has_pg_version "$DEFAULT_HA_PGDATA" && [[ "$DEFAULT_HA_PGDATA" != "$TARGET_PGDATA" ]]; then
    LIVE_PGDATA="$DEFAULT_HA_PGDATA"
    LIVE_OLD=1
  fi
fi

if [[ "$LIVE_NEW" -eq 1 && "$VOL_OK" -eq 1 ]]; then
  log "Already persisting on the named volume (${TARGET_PGDATA}); nothing to migrate"
  exit 0
fi

if [[ "$LIVE_OLD" -eq 0 && "$VOL_OK" -eq 1 ]]; then
  log "Named volume already has a cluster and no ephemeral container-layer cluster was found; nothing to migrate"
  exit 0
fi

if [[ "$LIVE_OLD" -eq 0 && "$VOL_OK" -eq 0 ]]; then
  if [[ -n "$VOLUME_NAME" ]]; then
    log "No existing cluster detected; ensuring volume ownership ${POSTGRES_UID}:${POSTGRES_UID} for a future initdb"
    chown_volume "$VOLUME_NAME" || die "could not chown empty volume"
  else
    log "No container cluster and no volume yet; compose up may initialize a new empty database"
  fi
  exit 0
fi

# LIVE_OLD=1 from here.
if [[ -z "$VOLUME_NAME" ]]; then
  die "live cluster is in the container layer, but the named volume could not be resolved"
fi

if [[ "$VOL_OK" -eq 1 ]]; then
  MARKER="$(marker_path "$VOLUME_NAME")"
  if [[ -f "$MARKER" || "${TAAIB_TS_MIGRATE_CONFIRM_VOLUME:-}" == "1" ]]; then
    log "Volume already has a cluster and a previous migration marker (or confirm override) is present; safe to compose up"
    exit 0
  fi
  die "named volume ${VOLUME_NAME} already has PG_VERSION, and the container still has a cluster at ${LIVE_PGDATA}. Refusing to overwrite the volume or drop the container layer. Inspect both, restore from /var/backups/taaib-timescaledb if needed, and rerun with TAAIB_TS_MIGRATE_CONFIRM_VOLUME=1 only if the volume copy is the one to keep"
fi

ensure_backup_root
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP="${BACKUP_ROOT}/pg_dumpall-${STAMP}.sql"
STAGE="${BACKUP_ROOT}/pgdata-${STAMP}"
MARKER="$(marker_path "$VOLUME_NAME")"

log "Live cluster is in the container layer (${LIVE_PGDATA}); named volume is empty. Starting fail-closed migration"

if container_running; then
  log "Waiting for Postgres to accept connections before dump"
  if ! docker exec "$CONTAINER_NAME" sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >/dev/null 2>&1; then
    for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
      sleep 5
      docker exec "$CONTAINER_NAME" sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >/dev/null 2>&1 && break
    done
  fi
  docker exec "$CONTAINER_NAME" sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >/dev/null 2>&1 \
    || die "timescaledb is running but not ready; not stopping or copying a dirty cluster"
  log "Writing logical backup (pg_dumpall) to ${DUMP}"
  docker exec "$CONTAINER_NAME" sh -c 'pg_dumpall -U "$POSTGRES_USER"' >"$DUMP"
  chmod 600 "$DUMP"
  [[ -s "$DUMP" ]] || die "pg_dumpall produced an empty file"
  log "Logical backup size: $(wc -c <"$DUMP") bytes"
  log "Stopping ${CONTAINER_NAME} for a consistent physical copy (container is kept, not removed)"
  docker stop -t 60 "$CONTAINER_NAME" >/dev/null || die "docker stop failed"
else
  log "Container is already stopped; skipping pg_dumpall and copying PGDATA as-is"
fi

mkdir -p "$STAGE"
chmod 700 "$STAGE"
log "Physical copy of ${LIVE_PGDATA} to ${STAGE}"
docker cp "${CONTAINER_NAME}:${LIVE_PGDATA}/." "${STAGE}/" || die "docker cp of PGDATA failed"
[[ -s "${STAGE}/PG_VERSION" ]] || die "physical copy is missing PG_VERSION"

log "Copying PGDATA onto volume ${VOLUME_NAME} and chown ${POSTGRES_UID}:${POSTGRES_UID}"
docker run --rm --user 0:0 \
  -v "${VOLUME_NAME}:/dest" \
  -v "${STAGE}:/src:ro" \
  "$HELPER_IMAGE" \
  sh -c "set -e
    if [ -f /dest/PG_VERSION ]; then
      echo 'destination volume already has PG_VERSION' >&2
      exit 1
    fi
    mkdir -p /dest
    tar -C /src -cf - . | tar -C /dest -xf -
    chown -R ${POSTGRES_UID}:${POSTGRES_UID} /dest
    chmod 700 /dest
    test -f /dest/PG_VERSION
  " || die "copy onto named volume failed"

date -u +%Y-%m-%dT%H:%M:%SZ >"$MARKER"
chmod 600 "$MARKER"
log "Migration complete. Volume ${VOLUME_NAME} has PG_VERSION. Backups: ${DUMP:-none} and ${STAGE}"
log "Safe to docker compose up timescaledb with PGDATA=${TARGET_PGDATA}. Leaving the container stopped; do not docker start the old container if it would write new data to the ephemeral layer"
exit 0
