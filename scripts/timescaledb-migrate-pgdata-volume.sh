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
# Backups (mode 700/600) go outside the GitLab checkout so git clean
# will not delete them. The runner cannot write /var/backups (deploy-
# database !61: Permission denied). First writable directory wins:
#   $TIMESCALE_BACKUP_ROOT (or $BACKUP_ROOT if set)
#   /var/backups/taaib-timescaledb
#   /srv/gitlab-runner/backups/taaib-timescaledb
#   $HOME/taaib-timescaledb-backups
# The dump file contains roles; do not print, commit, or copy it
# off-box casually.
#
# Env (optional):
#   CONTAINER_NAME    default timescaledb
#   TARGET_PGDATA     default /var/lib/postgresql/data (must match compose)
#   DEFAULT_HA_PGDATA default /home/postgres/pgdata/data
#   TIMESCALE_BACKUP_ROOT  preferred backup directory (must be writable)
#   BACKUP_ROOT       alias for TIMESCALE_BACKUP_ROOT
#   POSTGRES_UID      default 1000 (HA image postgres user)
#   HELPER_IMAGE      default alpine:3.20
#   TAAIB_TS_MIGRATE_CONFIRM_VOLUME=1
#     keep the named volume and skip the copy when the volume already
#     has a cluster AND the container layer still has one. Default
#     without a migration marker is to treat the volume as leftover
#     from a failed copy (not live data), wipe it, and re-copy from
#     the container layer, but only if that layer has a valid PG_VERSION.
#
# A successful run leaves the container stopped so CI can compose up
# with PGDATA on the volume. If the script fails after stopping
# timescaledb, it starts the existing container again so the
# container-layer cluster comes back; do not compose up in that case.
# Host-side work never chown's container files; volume ownership (UID
# 1000) is set inside a helper container running as root (--user 0:0).
# Named-volume mounts in those helpers work (job 18533668684: volume
# empty-check and the wipe of /dest completed; only a host bind of the
# runner backup dir failed with "ls: can't open '/src': Permission
# denied" — userns/rootless-like). Helpers therefore never bind-mount
# host paths. The live cluster is streamed with
# `docker cp container:PGDATA - | docker run -i ... -v volume:/dest`.
# A host-side `docker cp` to the backup root is kept (host writes as
# the runner user work). The authoritative migration marker lives on
# the volume (`.taaib-pgdata-migrated`) so a different backup root
# cannot hide a completed copy; a host-side marker is also written.

set -euo pipefail

CONTAINER_NAME="${CONTAINER_NAME:-timescaledb}"
TARGET_PGDATA="${TARGET_PGDATA:-/var/lib/postgresql/data}"
DEFAULT_HA_PGDATA="${DEFAULT_HA_PGDATA:-/home/postgres/pgdata/data}"
POSTGRES_UID="${POSTGRES_UID:-1000}"
HELPER_IMAGE="${HELPER_IMAGE:-alpine:3.20}"
# Capture env before resolve_backup_root reuses BACKUP_ROOT as the chosen path.
# Do not default here: an empty assignment would hide a caller-set BACKUP_ROOT.
ENV_TIMESCALE_BACKUP_ROOT="${TIMESCALE_BACKUP_ROOT:-}"
ENV_BACKUP_ROOT="${BACKUP_ROOT:-}"
BACKUP_ROOT=""

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERROR: $*"; exit 1; }

# If set after the container has been stopped for the copy, EXIT restarts
# it so a failed migration does not leave Timescale down.
RESTORE_CONTAINER=0
# shellcheck disable=SC2317 # invoked via trap EXIT
on_exit() {
  local rc=$?
  trap - EXIT
  if [[ "${RESTORE_CONTAINER:-0}" -eq 1 ]]; then
    RESTORE_CONTAINER=0
    log "Migration did not finish after stopping ${CONTAINER_NAME}; starting it to restore availability from the container-layer cluster"
    if docker start "$CONTAINER_NAME" >/dev/null; then
      log "Started ${CONTAINER_NAME} (live PGDATA is still in the container layer). Do not docker compose up timescaledb until a later run completes the migration."
    else
      log "ERROR: docker start ${CONTAINER_NAME} failed; the database may be down — start the existing container by hand, do not compose up timescaledb"
    fi
  fi
  exit "$rc"
}
trap on_exit EXIT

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

# True if the volume has anything besides an empty root (and lost+found).
volume_is_nonempty() {
  local vol="$1"
  docker run --rm --user 0:0 -v "${vol}:/dest" "$HELPER_IMAGE" \
    sh -c 'find /dest -mindepth 1 ! -name lost+found ! -path "/dest/lost+found/*" -print -quit 2>/dev/null | grep -q .'
}

# Authoritative completed-migration marker, stored on the named volume
# (not only under BACKUP_ROOT) so a later run with a different backup
# root still sees it. Hidden file at the PGDATA root; Postgres ignores
# unknown top-level files. Also written under BACKUP_ROOT as a copy.
VOLUME_MARKER_NAME=".taaib-pgdata-migrated"

volume_has_marker() {
  local vol="$1"
  docker run --rm --user 0:0 -v "${vol}:/dest" "$HELPER_IMAGE"     test -f "/dest/${VOLUME_MARKER_NAME}"
}

write_volume_marker() {
  local vol="$1"
  docker run --rm --user 0:0     -e "POSTGRES_UID=${POSTGRES_UID}"     -e "VOLUME_MARKER_NAME=${VOLUME_MARKER_NAME}"     -v "${vol}:/dest" "$HELPER_IMAGE"     sh -c '
      set -e
      date -u +%Y-%m-%dT%H:%M:%SZ >"/dest/${VOLUME_MARKER_NAME}"
      chown "${POSTGRES_UID}:${POSTGRES_UID}" "/dest/${VOLUME_MARKER_NAME}"
      chmod 600 "/dest/${VOLUME_MARKER_NAME}"
      test -s "/dest/${VOLUME_MARKER_NAME}"
    '
}

# File count and content-byte sum of the container-layer PGDATA, by
# streaming `docker cp ... -` into a helper that only reads stdin
# (no host bind, no --volumes-from: that would attach the named volume
# at TARGET_PGDATA, not the ephemeral layer).
inventory_container_pgdata_stream() {
  docker cp "${CONTAINER_NAME}:${LIVE_PGDATA}" - | docker run -i --rm "$HELPER_IMAGE"     sh -c 'tar -tv | awk '"'"'$1 ~ /^-/ { files++; bytes += $3 } END { printf "%d %d\n", files+0, bytes+0 }'"'"''
}

# Stream the container-layer PGDATA onto the named volume. No host path
# is bind-mounted into the helper. Extract into a subdir (not onto /dest
# itself) so busybox tar never restores attributes on the volume
# mountpoint. Flags: -o (no owner) and --no-same-permissions (alpine
# busybox tar has these; we chown/chmod afterwards).
copy_pgdata_onto_volume() {
  local vol="$1"
  docker cp "${CONTAINER_NAME}:${LIVE_PGDATA}" - | docker run -i --rm --user 0:0     -e "POSTGRES_UID=${POSTGRES_UID}"     -e "VOLUME_MARKER_NAME=${VOLUME_MARKER_NAME}"     -v "${vol}:/dest"     "$HELPER_IMAGE"     sh -c '
      set -e
      if [ "$(id -u)" != "0" ]; then
        echo "helper is not root (uid=$(id -u))" >&2
        exit 1
      fi
      find /dest -mindepth 1 -maxdepth 1 ! -name lost+found -exec rm -rf {} +
      mkdir -p /dest/.taaib-unpack
      tar -C /dest/.taaib-unpack -xf - -o --no-same-permissions
      UN=/dest/.taaib-unpack
      SRCROOT=""
      if [ -f "$UN/PG_VERSION" ]; then
        SRCROOT="$UN"
      elif [ -f "$UN/data/PG_VERSION" ]; then
        SRCROOT="$UN/data"
      else
        top=$(find "$UN" -mindepth 1 -maxdepth 1 -type d)
        ntop=$(printf "%s\n" "$top" | sed "/^$/d" | wc -l | tr -d " ")
        if [ "$ntop" = "1" ] && [ -f "$top/PG_VERSION" ]; then
          SRCROOT="$top"
        else
          echo "extracted archive has no PG_VERSION" >&2
          find "$UN" -maxdepth 3 >&2 || true
          exit 1
        fi
      fi
      find "$SRCROOT" -mindepth 1 -maxdepth 1 -exec mv {} /dest/ \;
      rm -rf /dest/.taaib-unpack
      chown -R "${POSTGRES_UID}:${POSTGRES_UID}" /dest
      chmod 700 /dest
      if [ ! -s /dest/PG_VERSION ]; then
        echo "copy is missing PG_VERSION" >&2
        exit 1
      fi
      dest_n=$(find /dest -type f ! -name "$VOLUME_MARKER_NAME" ! -path "/dest/lost+found/*" | wc -l | tr -d " ")
      dest_b=$(find /dest -type f ! -name "$VOLUME_MARKER_NAME" ! -path "/dest/lost+found/*" -exec wc -c {} \; | awk "{ s += \$1 } END { printf \"%d\\n\", s+0 }")
      echo "copy verify: dest ${dest_n} files / ${dest_b} bytes"
      if [ -z "$dest_n" ] || [ "$dest_n" -lt 1 ]; then
        echo "could not count copied files" >&2
        exit 1
      fi
    '
}

# Compare volume-only dest counts with the earlier stream inventory.
verify_volume_copy() {
  local vol="$1"
  local src_n="$2"
  local src_b="$3"
  local info dest_n dest_b delta tol
  info="$(
    docker run --rm --user 0:0       -e "VOLUME_MARKER_NAME=${VOLUME_MARKER_NAME}"       -v "${vol}:/dest"       "$HELPER_IMAGE"       sh -c '
        set -e
        if [ ! -s /dest/PG_VERSION ]; then
          echo "volume copy is missing PG_VERSION" >&2
          exit 1
        fi
        dest_n=$(find /dest -type f ! -name "$VOLUME_MARKER_NAME" ! -path "/dest/lost+found/*" | wc -l | tr -d " ")
        dest_b=$(find /dest -type f ! -name "$VOLUME_MARKER_NAME" ! -path "/dest/lost+found/*" -exec wc -c {} \; | awk "{ s += \$1 } END { printf \"%d\\n\", s+0 }")
        echo "${dest_n} ${dest_b}"
      '
  )"
  dest_n="${info%% *}"
  dest_b="${info##* }"
  log "Volume verify: dest ${dest_n} files / ${dest_b} bytes; stream inventory ${src_n} files / ${src_b} bytes"
  if [[ ! "$dest_n" =~ ^[1-9][0-9]*$ || ! "$src_n" =~ ^[1-9][0-9]*$ ]]; then
    die "could not compare file counts (dest=${dest_n} stream=${src_n})"
  fi
  if [[ "$dest_n" -lt "$src_n" || $((dest_n - src_n)) -gt 2 ]]; then
    die "file count mismatch: stream ${src_n} vs volume ${dest_n}"
  fi
  if [[ ! "$dest_b" =~ ^[1-9][0-9]*$ || ! "$src_b" =~ ^[1-9][0-9]*$ ]]; then
    die "could not compare sizes (dest=${dest_b} stream=${src_b})"
  fi
  if [[ "$src_b" -gt "$dest_b" ]]; then
    delta=$((src_b - dest_b))
  else
    delta=$((dest_b - src_b))
  fi
  tol=$((src_b / 20))
  if [[ "$tol" -lt 1048576 ]]; then
    tol=1048576
  fi
  if [[ "$delta" -gt "$tol" ]]; then
    die "size mismatch: stream ${src_b} vs volume ${dest_b} (delta ${delta}, tol ${tol})"
  fi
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
  # chown must run inside Docker as root (UID 0). The CI runner is not root
  # and must not chown host paths under /var/lib/docker.
  docker run --rm --user 0:0 -v "${vol}:/dest" "$HELPER_IMAGE" \
    sh -c "chown -R ${POSTGRES_UID}:${POSTGRES_UID} /dest && chmod 700 /dest"
}

checkout_dir() {
  local d="${CI_PROJECT_DIR:-}"
  if [[ -z "$d" ]]; then
    d="$(pwd)"
  fi
  (cd "$d" && pwd -P) 2>/dev/null || printf '%s\n' "$d"
}

path_is_inside_checkout() {
  local dir="$1"
  local checkout resolved
  checkout="$(checkout_dir)"
  resolved="$(cd "$dir" 2>/dev/null && pwd -P)" || return 1
  [[ -n "$checkout" && ( "$resolved" == "$checkout" || "$resolved" == "$checkout"/* ) ]]
}

# mkdir, chmod 700, and a write probe. Refuse paths inside the git checkout
# (git clean would delete backups).
backup_root_usable() {
  local dir="$1"
  [[ -n "$dir" ]] || return 1
  mkdir -p "$dir" 2>/dev/null || return 1
  if path_is_inside_checkout "$dir"; then
    log "Skipping backup path ${dir}: it is inside the git checkout"
    return 1
  fi
  chmod 700 "$dir" 2>/dev/null || return 1
  local probe="${dir}/.taaib-write-test.$$"
  if ! : >"$probe" 2>/dev/null; then
    return 1
  fi
  rm -f "$probe"
  return 0
}

resolve_backup_root() {
  local -a candidates=()
  local c chosen=""
  [[ -n "${ENV_TIMESCALE_BACKUP_ROOT:-}" ]] && candidates+=("${ENV_TIMESCALE_BACKUP_ROOT}")
  [[ -n "${ENV_BACKUP_ROOT:-}" ]] && candidates+=("${ENV_BACKUP_ROOT}")
  candidates+=(
    /var/backups/taaib-timescaledb
    /srv/gitlab-runner/backups/taaib-timescaledb
  )
  if [[ -n "${HOME:-}" ]]; then
    candidates+=("${HOME}/taaib-timescaledb-backups")
  fi

  local -A seen=()
  for c in "${candidates[@]}"; do
    [[ -n "$c" ]] || continue
    [[ -z "${seen[$c]:-}" ]] || continue
    seen[$c]=1
    if backup_root_usable "$c"; then
      chosen="$c"
      break
    fi
    log "Backup path not writable: ${c}"
  done

  if [[ -z "$chosen" ]]; then
    die "no writable backup directory. Tried \$TIMESCALE_BACKUP_ROOT / \$BACKUP_ROOT, /var/backups/taaib-timescaledb, /srv/gitlab-runner/backups/taaib-timescaledb, and \$HOME/taaib-timescaledb-backups. Create one of those for the runner user (outside the git checkout) and rerun; not starting the migration"
  fi
  BACKUP_ROOT="$chosen"
  log "Using backup root: ${BACKUP_ROOT}"
}

fs_avail_bytes() {
  local path="$1"
  local kb
  kb="$(df -Pk "$path" 2>/dev/null | awk 'NR==2 {print $4}')"
  [[ "$kb" =~ ^[0-9]+$ ]] || return 1
  printf '%s\n' "$((kb * 1024))"
}

fs_device() {
  df -Pk "$1" 2>/dev/null | awk 'NR==2 {print $1}'
}

# Size of LIVE_PGDATA in bytes. Prefer du inside a running container.
# For a stopped container, SizeRw is a conservative upper bound.
pgdata_size_bytes() {
  local path="$1"
  local n=""
  if container_running; then
    n="$(docker exec "$CONTAINER_NAME" sh -c "du -sb \"$path\" 2>/dev/null" | awk '{print $1}')"
  fi
  if [[ ! "$n" =~ ^[1-9][0-9]*$ ]]; then
    n="$(docker inspect --size --format '{{.SizeRw}}' "$CONTAINER_NAME" 2>/dev/null || true)"
  fi
  [[ "$n" =~ ^[1-9][0-9]*$ ]] || return 1
  printf '%s\n' "$n"
}

# Fail-closed if backup (dump + physical copy) or the volume filesystem
# lacks room. Same filesystem needs both plus the volume copy (3x).
# Globals kept for the post-dump re-check.
DISK_PG_BYTES=0
DISK_MARGIN=0
DISK_SAME_FS=0

require_disk_space() {
  local backup_need volume_need combined_need
  local bak_avail vol_mp vol_avail bak_dev vol_dev docker_root
  DISK_PG_BYTES="$(pgdata_size_bytes "$LIVE_PGDATA")" \
    || die "could not measure PGDATA size at ${LIVE_PGDATA}; refusing to migrate"
  DISK_MARGIN=$((DISK_PG_BYTES / 10))
  if [[ "$DISK_MARGIN" -lt 268435456 ]]; then
    DISK_MARGIN=268435456
  fi
  backup_need=$((DISK_PG_BYTES * 2 + DISK_MARGIN))
  volume_need=$((DISK_PG_BYTES + DISK_MARGIN))
  combined_need=$((DISK_PG_BYTES * 3 + DISK_MARGIN))

  bak_avail="$(fs_avail_bytes "$BACKUP_ROOT")" \
    || die "df failed on backup root ${BACKUP_ROOT}"

  vol_mp="$(docker volume inspect -f '{{.Mountpoint}}' "$VOLUME_NAME" 2>/dev/null || true)"
  vol_avail=""
  bak_dev="$(fs_device "$BACKUP_ROOT" || true)"
  vol_dev=""
  DISK_SAME_FS=0
  docker_root="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"
  if [[ -n "$vol_mp" ]]; then
    vol_avail="$(fs_avail_bytes "$vol_mp" 2>/dev/null || true)"
    vol_dev="$(fs_device "$vol_mp" || true)"
  fi
  # The runner often cannot df /var/lib/docker/volumes/... ; fall back to DockerRootDir.
  if [[ ( -z "$vol_avail" || -z "$vol_dev" ) && -n "$docker_root" ]]; then
    [[ -n "$vol_avail" ]] || vol_avail="$(fs_avail_bytes "$docker_root" 2>/dev/null || true)"
    [[ -n "$vol_dev" ]] || vol_dev="$(fs_device "$docker_root" || true)"
    [[ -n "$vol_mp" ]] || vol_mp="$docker_root"
  fi

  if [[ -n "$vol_avail" && -n "$bak_dev" && -n "$vol_dev" && "$bak_dev" == "$vol_dev" ]]; then
    DISK_SAME_FS=1
    log "Backup and Docker volume share filesystem ${bak_dev}; needing dump + physical copy + volume copy"
    if [[ "$bak_avail" -lt "$combined_need" ]]; then
      die "insufficient free space on ${BACKUP_ROOT} (same fs as the Docker volume): have ${bak_avail} bytes, need ${combined_need} (PGDATA ${DISK_PG_BYTES}, dump, physical copy, volume copy, and 256MiB/10% margin)"
    fi
  else
    if [[ "$bak_avail" -lt "$backup_need" ]]; then
      die "insufficient free space on ${BACKUP_ROOT}: have ${bak_avail} bytes, need ${backup_need} (PGDATA ${DISK_PG_BYTES}, dump, physical copy, and 256MiB/10% margin)"
    fi
    if [[ -n "$vol_avail" && "$vol_avail" -lt "$volume_need" ]]; then
      die "insufficient free space on Docker volume filesystem (${vol_mp}): have ${vol_avail} bytes, need ${volume_need} (PGDATA ${DISK_PG_BYTES} plus margin)"
    fi
    if [[ -z "$vol_avail" ]]; then
      log "Could not df the Docker volume mountpoint or Docker root; checked backup filesystem only"
    fi
  fi
  log "Disk check OK: PGDATA=${DISK_PG_BYTES}B, backup free=${bak_avail}B (need ${backup_need}B)"
}

require_space_after_dump() {
  local bak_avail post_need
  bak_avail="$(fs_avail_bytes "$BACKUP_ROOT")" \
    || die "df failed on backup root ${BACKUP_ROOT} after dump"
  post_need=$((DISK_PG_BYTES + DISK_MARGIN))
  if [[ "$DISK_SAME_FS" -eq 1 ]]; then
    post_need=$((DISK_PG_BYTES * 2 + DISK_MARGIN))
  fi
  if [[ "$bak_avail" -lt "$post_need" ]]; then
    die "insufficient free space on ${BACKUP_ROOT} after dump: have ${bak_avail} bytes, need ${post_need} for the physical copy (and volume copy if on the same filesystem)"
  fi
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
  if [[ -n "$VOLUME_NAME" ]] && volume_is_nonempty "$VOLUME_NAME"; then
    die "named volume ${VOLUME_NAME} has leftover files but no PG_VERSION, and no live cluster was found in the container layer. Refusing to treat it as an empty volume for initdb; inspect or wipe it by hand"
  fi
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

VOL_NONEMPTY=0
if volume_is_nonempty "$VOLUME_NAME" || [[ "$VOL_OK" -eq 1 ]]; then
  VOL_NONEMPTY=1
fi
VOL_MARKED=0
if volume_has_marker "$VOLUME_NAME"; then
  VOL_MARKED=1
fi

# Volume-side marker is authoritative (does not depend on BACKUP_ROOT).
if [[ "$VOL_OK" -eq 1 && "$VOL_MARKED" -eq 1 ]]; then
  log "Named volume already has a cluster and a volume-side migration marker; safe to compose up"
  exit 0
fi
if [[ "$VOL_OK" -eq 1 && "${TAAIB_TS_MIGRATE_CONFIRM_VOLUME:-}" == "1" ]]; then
  log "Volume already has a cluster and TAAIB_TS_MIGRATE_CONFIRM_VOLUME=1 is set; safe to compose up"
  exit 0
fi

# Host-side marker is a fallback for copies completed before the
# volume-side marker existed. Needs a writable backup root to locate it.
resolve_backup_root
HOST_MARKER="$(marker_path "$VOLUME_NAME")"

if [[ "$VOL_NONEMPTY" -eq 1 ]]; then
  if [[ -f "$HOST_MARKER" ]]; then
    log "Named volume already has a cluster and a host-side migration marker at ${HOST_MARKER}; recording a volume-side marker and treating the copy as done"
    write_volume_marker "$VOLUME_NAME" || log "WARNING: could not write volume-side marker; host marker will still be used"
    exit 0
  fi
  # No marker: leftover from a failed copy. The live cluster is the
  # container layer (LIVE_OLD=1 means a valid PG_VERSION there).
  log "Named volume ${VOLUME_NAME} is not empty but has no migration marker; live cluster is in the container layer (${LIVE_PGDATA}). Treating the volume as leftover (not live data) and will wipe it before re-copying."
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP="${BACKUP_ROOT}/pg_dumpall-${STAMP}.sql"
STAGE="${BACKUP_ROOT}/pgdata-${STAMP}"

if [[ "$VOL_NONEMPTY" -eq 1 ]]; then
  log "Live cluster is in the container layer (${LIVE_PGDATA}); named volume has leftover files. Starting fail-closed migration (dump, stop, wipe volume, re-copy)"
else
  log "Live cluster is in the container layer (${LIVE_PGDATA}); named volume is empty. Starting fail-closed migration"
fi
require_disk_space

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
  require_space_after_dump
  log "Stopping ${CONTAINER_NAME} for a consistent physical copy (container is kept, not removed)"
  docker stop -t 60 "$CONTAINER_NAME" >/dev/null || die "docker stop failed"
  RESTORE_CONTAINER=1
else
  log "Container is already stopped; skipping pg_dumpall and copying PGDATA as-is"
  # If the copy fails, start it again so the container-layer cluster comes back.
  RESTORE_CONTAINER=1
fi

mkdir -p "$STAGE"
chmod 700 "$STAGE"
log "Physical copy of ${LIVE_PGDATA} to ${STAGE} via docker cp"
docker cp "${CONTAINER_NAME}:${LIVE_PGDATA}/." "${STAGE}/" || die "docker cp of PGDATA failed"
[[ -s "${STAGE}/PG_VERSION" ]] || die "physical copy is missing PG_VERSION"

log "Inventory of container-layer ${LIVE_PGDATA} via docker cp stream (no host bind)"
STREAM_INV="$(inventory_container_pgdata_stream)" || die "could not inventory container-layer PGDATA from docker cp stream"
STREAM_FILES="${STREAM_INV%% *}"
STREAM_BYTES="${STREAM_INV##* }"
log "Stream inventory: ${STREAM_FILES} files / ${STREAM_BYTES} bytes"
[[ "$STREAM_FILES" =~ ^[1-9][0-9]*$ && "$STREAM_BYTES" =~ ^[1-9][0-9]*$ ]]   || die "invalid stream inventory: ${STREAM_INV}"

log "Streaming container-layer ${LIVE_PGDATA} onto volume ${VOLUME_NAME} (named volume only, no host bind; then chown ${POSTGRES_UID}:${POSTGRES_UID})"
copy_pgdata_onto_volume "$VOLUME_NAME" || die "copy onto named volume failed"
verify_volume_copy "$VOLUME_NAME" "$STREAM_FILES" "$STREAM_BYTES"

write_volume_marker "$VOLUME_NAME" || die "copy verified but could not write the volume-side migration marker"
date -u +%Y-%m-%dT%H:%M:%SZ >"$HOST_MARKER"
chmod 600 "$HOST_MARKER"
RESTORE_CONTAINER=0
log "Migration complete. Volume ${VOLUME_NAME} has a verified PG_VERSION and volume-side marker. Backups: ${DUMP:-none} and ${STAGE}"
log "Safe to docker compose up timescaledb with PGDATA=${TARGET_PGDATA}. Leaving the container stopped; do not docker start the old container if it would write new data to the ephemeral layer"
exit 0
