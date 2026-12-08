#!/bin/bash
# prepare-backup-host.sh
# Idempotent host preparation for TAAIB-vCPPS production backup access
# (Michael's letter items 1–3). Run as root on each of .82, .83 and .90.
#
# This script does not:
#   - open backup SSH until public keys (and optionally a source CIDR) are installed
#   - create MongoDB / TimescaleDB users
#   - add anyone to sudo, docker, wheel or trusted groups
#   - modify developer/root SSH settings, AllowUsers, or PermitRootLogin
#   - print secrets
#
# v2 (2026-12-08): never creates /etc/ssh/sshd_config when the vendor file
# /usr/etc/ssh/sshd_config already Includes sshd_config.d (openSUSE). A
# /etc/ssh/sshd_config makes sshd ignore the vendor file (UsePAM yes), so v1's
# Include-only /etc/ssh/sshd_config silently turned UsePAM off and broke
# password SSH logins. v2 also removes (backs up first) that v1 leftover,
# always runs sshd -t before reload, rolls back on failure, and prints the
# effective UsePAM before/after.
# Not invoked from GitLab CI; run by hand as root on .82, .83, .90.
#
# Usage:
#   bash prepare-backup-host.sh --dry-run
#   bash prepare-backup-host.sh
#   bash prepare-backup-host.sh --source-cidr 203.0.113.10/32
#   bash prepare-backup-host.sh --rollback
#
# TAAIB-BACKUP-HOST-PREP version 2
set -euo pipefail

VERSION="2"
EXEC_USER="taaib-backup-exec"
PULL_USER="taaib-backup-pull"
BASE="/var/lib/taaib-backup"
SSHD_CONFIG="/etc/ssh/sshd_config"
SSHD_VENDOR_CONFIG="/usr/etc/ssh/sshd_config"
SSHD_DROPIN_DIR="/etc/ssh/sshd_config.d"
SSHD_DROPIN="${SSHD_DROPIN_DIR}/50-taaib-backup.conf"
FSTAB="/etc/fstab"
AUDIT_RULES="/etc/audit/rules.d/50-taaib-backup.rules"
MARKER_BEGIN="# TAAIB-BACKUP-HOST-PREP-BEGIN"
MARKER_END="# TAAIB-BACKUP-HOST-PREP-END"
WRAPPER="${BASE}/bin/taaib-backup-exec-wrapper"
APPROVED_DIR="${BASE}/bin/approved"
NEEDED_CMDS=(bash getent awk sed grep install cat cp mv rm mkdir chmod chown ls id)

DRY_RUN=0
DO_ROLLBACK=0
SOURCE_CIDR=""
INSTALL_ROOT=""
MAIN_BACKUP=""
BEFORE_USEPAM=""
BEFORE_PASSWORDAUTH=""

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { printf '%s ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; exit 1; }
status() { log "STATUS: $*"; }

usage() {
    cat <<'EOF'
prepare-backup-host.sh — items 1–3 (SSH accounts, staging, sshd restrictions)

  --dry-run              Show planned changes; write nothing
  --source-cidr CIDR     Optional. When set, backup users may authenticate
                         only from this CIDR (e.g. 203.0.113.10/32).
                         Until public keys are installed, login stays impossible
                         even with a CIDR. Leave unset until Azure IP is provided.
  --rollback             Remove sshd drop-in / marked blocks, bind mounts,
                         fstab entries and audit rules. Reload sshd only after
                         sshd -t. Keeps users and /var/lib/taaib-backup data.
  --help                 This help

Must run as root for apply or rollback (dry-run may be non-root).
Does not lock out developer or root. Does not install SSH public keys.
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --dry-run) DRY_RUN=1; shift ;;
        --rollback) DO_ROLLBACK=1; shift ;;
        --source-cidr)
            [[ $# -ge 2 ]] || die "--source-cidr requires an argument"
            SOURCE_CIDR="$2"
            shift 2
            ;;
        --install-root)
            # Test aid only: prefix host paths. Not for production.
            [[ $# -ge 2 ]] || die "--install-root requires an argument"
            INSTALL_ROOT="$2"
            shift 2
            ;;
        --help|-h) usage; exit 0 ;;
        *) die "unknown argument: $1 (try --help)" ;;
    esac
done

if [[ -n "$INSTALL_ROOT" ]]; then
    INSTALL_ROOT="${INSTALL_ROOT%/}"
    [[ "$INSTALL_ROOT" == /* ]] || die "--install-root must be an absolute path"
    BASE="${INSTALL_ROOT}/var/lib/taaib-backup"
    SSHD_CONFIG="${INSTALL_ROOT}/etc/ssh/sshd_config"
    SSHD_VENDOR_CONFIG="${INSTALL_ROOT}/usr/etc/ssh/sshd_config"
    SSHD_DROPIN_DIR="${INSTALL_ROOT}/etc/ssh/sshd_config.d"
    SSHD_DROPIN="${SSHD_DROPIN_DIR}/50-taaib-backup.conf"
    FSTAB="${INSTALL_ROOT}/etc/fstab"
    AUDIT_RULES="${INSTALL_ROOT}/etc/audit/rules.d/50-taaib-backup.rules"
    WRAPPER="${BASE}/bin/taaib-backup-exec-wrapper"
    APPROVED_DIR="${BASE}/bin/approved"
fi

# Reject obviously bad CIDR spellings; empty is allowed (keys stay empty).
valid_cidr() {
    local c="$1"
    [[ "$c" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}(/([0-9]|[12][0-9]|3[0-2]))?$ ]] || return 1
    local ip="${c%/*}"
    local IFS=.
    # shellcheck disable=SC2086
    set -- $ip
    local o
    for o in "$@"; do
        [[ "$o" -ge 0 && "$o" -le 255 ]] || return 1
    done
    return 0
}
if [[ -n "$SOURCE_CIDR" ]]; then
    valid_cidr "$SOURCE_CIDR" || die "invalid --source-cidr (expect IPv4 or IPv4/n): ${SOURCE_CIDR}"
    [[ "$SOURCE_CIDR" == */* ]] || SOURCE_CIDR="${SOURCE_CIDR}/32"
fi

require_cmds() {
    local c
    for c in "${NEEDED_CMDS[@]}"; do
        command -v "$c" >/dev/null 2>&1 || die "required command not found: $c"
    done
}

is_root() { [[ "$(id -u)" -eq 0 ]]; }

find_sshd() {
    local c
    if [[ -n "${SSHD_BIN:-}" ]]; then
        if [[ -x "$SSHD_BIN" ]]; then
            printf '%s\n' "$SSHD_BIN"
            return 0
        fi
        die "SSHD_BIN is set but not executable: $SSHD_BIN"
    fi
    for c in /usr/sbin/sshd /usr/sbin/sshd-session /sbin/sshd; do
        if [[ -x "$c" ]]; then
            printf '%s\n' "$c"
            return 0
        fi
    done
    if command -v sshd >/dev/null 2>&1; then
        command -v sshd
        return 0
    fi
    return 1
}

sshd_major_minor() {
    # Prints e.g. 8.2 from OpenSSH_8.2p1 / OpenSSH_9.6. Empty if unknown.
    local bin="$1" out ver
    out="$("$bin" -V 2>&1 || true)"
    # Portable (mawk/gawk): OpenSSH_10.0p2 Debian-..., OpenSSL ...
    ver="$(printf '%s\n' "$out" | sed -n 's/.*OpenSSH_\([0-9][0-9]*\)\.\([0-9][0-9]*\).*/\1.\2/p' | head -n 1)"
    printf '%s\n' "$ver"
}

version_ge() {
    # version_ge 8.2 8.2 -> 0; compares major.minor
    awk -v a="$1" -v b="$2" 'BEGIN {
        split(a, x, "."); split(b, y, ".");
        xa = x[1]+0; xb = x[2]+0; ya = y[1]+0; yb = y[2]+0;
        if (xa > ya || (xa == ya && xb >= yb)) exit 0; else exit 1
    }'
}

main_config_has_include() {
    local f="$1"
    [[ -f "$f" ]] || return 1
    grep -Eq '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\.d/' "$f" \
        || grep -Eq '^[[:space:]]*Include[[:space:]]+.*/sshd_config\.d/' "$f"
}

# True when the vendor config (openSUSE: /usr/etc/ssh/sshd_config) already
# Includes sshd_config.d. In that case /etc/ssh/sshd_config must not be created:
# once it exists, sshd ignores the vendor file and falls back to defaults
# (UsePAM no), which breaks password logins.
vendor_config_has_include() {
    [[ -r "$SSHD_VENDOR_CONFIG" ]] || return 1
    grep -Eq '^[[:space:]]*Include[[:space:]]+.*sshd_config\.d/' "$SSHD_VENDOR_CONFIG"
}

# True when the file consists only of this script's own marker block, containing
# at most blank lines, comments and an Include of sshd_config.d (the v1 leftover).
# Anything else (admin settings, Match blocks) means it is admin-owned.
main_config_is_own_leftover() {
    local f="$1"
    [[ -f "$f" ]] || return 1
    grep -qxF "$MARKER_BEGIN" "$f" || return 1
    grep -qxF "$MARKER_END" "$f" || return 1
    awk -v begin="$MARKER_BEGIN" -v end="$MARKER_END" '
        BEGIN { inb=0; bad=0 }
        $0 == begin { inb=1; next }
        $0 == end { inb=0; next }
        inb { if ($0 !~ /^[[:space:]]*($|#)/ && $0 !~ /^[[:space:]]*Include[[:space:]]+[^[:space:]]*sshd_config\.d\/[^[:space:]]*[[:space:]]*$/) bad=1; next }
        { if ($0 !~ /^[[:space:]]*$/) bad=1 }
        END { exit bad }
    ' "$f"
}

# Remember a copy of the main sshd_config once per run, before the first change.
snapshot_main_config() {
    [[ "$DRY_RUN" -eq 0 ]] || return 0
    [[ -z "$MAIN_BACKUP" ]] || return 0
    [[ -f "$SSHD_CONFIG" ]] || return 0
    MAIN_BACKUP="${SSHD_CONFIG}.taaib-bak.$(date -u +%Y%m%dT%H%M%SZ)"
    cp -a "$SSHD_CONFIG" "$MAIN_BACKUP"
    log "backup of $SSHD_CONFIG: $MAIN_BACKUP"
}

remove_own_leftover() {
    if [[ "$DRY_RUN" -eq 1 ]]; then
        log "would remove $SSHD_CONFIG: it only contains this script's marker block, and its existence makes sshd ignore ${SSHD_VENDOR_CONFIG} (UsePAM falls back to no); a backup copy would be kept"
        return 0
    fi
    snapshot_main_config
    rm -f "$SSHD_CONFIG"
    log "removed leftover $SSHD_CONFIG (own marker block only); backup: ${MAIN_BACKUP}"
}

# Put the marked Include block at the TOP of the main config (an Include placed
# after a Match block would only apply inside that Match). Replaces an existing
# marked block in place; creates the file if missing.
insert_include_block_top() {
    local file="$1" block="$2" tmp
    if [[ -f "$file" ]] && grep -qxF "$MARKER_BEGIN" "$file"; then
        replace_marked_block "$file" "$block"
        return 0
    fi
    if [[ "$DRY_RUN" -eq 1 ]]; then
        log "would insert the marked Include block at the top of $file"
        return 0
    fi
    snapshot_main_config
    tmp="$(mktemp "${TMPDIR:-/tmp}/taaib-prep.XXXXXX")"
    {
        printf '%s\n' "$block"
        if [[ -f "$file" ]]; then
            printf '\n'
            cat "$file"
        fi
    } >"$tmp"
    if [[ -f "$file" ]]; then
        cat "$tmp" >"$file"
        rm -f "$tmp"
    else
        install -m 0644 "$tmp" "$file"
        rm -f "$tmp"
    fi
    log "inserted marked Include block at the top of $file"
}

# Effective sshd value for a login as developer (needs root; empty when unknown).
sshd_effective_value() {
    local bin="$1" key="$2" out=""
    out="$("$bin" -T -C user=developer,host=localhost,addr=127.0.0.1 2>/dev/null | awk -v k="$key" 'tolower($1) == k { print tolower($2); exit }')" || true
    printf '%s' "$out"
}

capture_effective_before() {
    local bin="$1"
    BEFORE_USEPAM=""
    BEFORE_PASSWORDAUTH=""
    [[ -n "$bin" && -z "$INSTALL_ROOT" ]] || return 0
    if ! is_root; then
        log "note: not root, cannot read effective sshd settings (sshd -T)"
        return 0
    fi
    BEFORE_USEPAM="$(sshd_effective_value "$bin" usepam)"
    BEFORE_PASSWORDAUTH="$(sshd_effective_value "$bin" passwordauthentication)"
    log "effective sshd settings for user developer (before): usepam=${BEFORE_USEPAM:-unknown} passwordauthentication=${BEFORE_PASSWORDAUTH:-unknown}"
}

# After the reload: print the effective values and warn when they changed.
verify_sshd_effective() {
    local bin="$1" after_usepam after_pw
    if [[ "$DRY_RUN" -eq 1 || -n "$INSTALL_ROOT" || -z "$bin" ]] || ! is_root; then
        log "verify: skipped (dry-run, install-root, no sshd binary or not root)"
        return 0
    fi
    after_usepam="$(sshd_effective_value "$bin" usepam)"
    after_pw="$(sshd_effective_value "$bin" passwordauthentication)"
    status "verify: effective sshd for user developer: usepam ${BEFORE_USEPAM:-unknown} -> ${after_usepam:-unknown}; passwordauthentication ${BEFORE_PASSWORDAUTH:-unknown} -> ${after_pw:-unknown}"
    if [[ "$BEFORE_USEPAM" == "no" && "$after_usepam" == "yes" ]]; then
        log "NOTE: effective UsePAM changed no -> yes (expected when the v1 leftover $SSHD_CONFIG was removed). Test a NEW password login before closing your current session."
    elif [[ -n "$BEFORE_USEPAM" && "$after_usepam" != "$BEFORE_USEPAM" ]]; then
        log "WARNING: effective UsePAM changed (${BEFORE_USEPAM} -> ${after_usepam:-unknown}). Keep your current SSH session open and test a NEW password login before closing it."
    fi
    if [[ -n "$BEFORE_PASSWORDAUTH" && "$after_pw" != "$BEFORE_PASSWORDAUTH" ]]; then
        log "WARNING: effective PasswordAuthentication changed (${BEFORE_PASSWORDAUTH} -> ${after_pw:-unknown})."
    fi
    if [[ "$after_usepam" == "no" && "$BEFORE_USEPAM" != "no" ]]; then
        log "WARNING: UsePAM is now no for user developer: password logins may fail."
    fi
}

# --- file helpers -----------------------------------------------------------

would_or_did() {
    if [[ "$DRY_RUN" -eq 1 ]]; then
        printf 'DRY: %s\n' "$*"
    else
        printf 'RUN: %s\n' "$*"
    fi
}

ensure_dir() {
    local path="$1" mode="$2" owner="$3"
    if is_mounted "$path" 2>/dev/null; then
        log "skip chmod/chown on mounted path: $path"
        return 0
    fi
    if [[ ! -d "$path" ]]; then
        would_or_did "mkdir -p $path && chmod $mode && chown $owner"
        if [[ "$DRY_RUN" -eq 0 ]]; then
            install -d -m "$mode" "$path"
            chown "$owner" "$path"
        fi
    else
        would_or_did "chmod $mode && chown $owner -- $path (exists)"
        if [[ "$DRY_RUN" -eq 0 ]]; then
            chmod "$mode" "$path"
            chown "$owner" "$path"
        fi
    fi
}

install_file() {
    # install_file dest mode owner content
    local dest="$1" mode="$2" owner="$3" content="$4"
    local tmp existing=""
    if [[ -f "$dest" ]]; then
        existing="$(cat "$dest")"
    fi
    if [[ "$existing" == "$content" && -f "$dest" ]]; then
        log "unchanged: $dest"
        if [[ "$DRY_RUN" -eq 0 ]]; then
            chmod "$mode" "$dest"
            chown "$owner" "$dest"
        fi
        return 0
    fi
    if [[ "$DRY_RUN" -eq 1 ]]; then
        if [[ -f "$dest" ]]; then
            log "would update: $dest (mode $mode owner $owner)"
        else
            log "would create: $dest (mode $mode owner $owner)"
        fi
        return 0
    fi
    tmp="$(mktemp "${TMPDIR:-/tmp}/taaib-prep.XXXXXX")"
    printf '%s' "$content" >"$tmp"
    # Ensure trailing newline
    [[ "$content" == *$'\n' ]] || printf '\n' >>"$tmp"
    install -m "$mode" -o "${owner%:*}" -g "${owner#*:}" "$tmp" "$dest"
    rm -f "$tmp"
    log "wrote: $dest"
}

replace_marked_block() {
    local file="$1" block="$2"
    local tmp new existing=""
    if [[ -f "$file" ]]; then
        existing="$(cat "$file")"
    fi
    if printf '%s\n' "$existing" | grep -qF "$MARKER_BEGIN"; then
        new="$(awk -v begin="$MARKER_BEGIN" -v end="$MARKER_END" -v blk="$block" '
            BEGIN { p=1 }
            $0 == begin { print blk; p=0; next }
            $0 == end { p=1; next }
            p { print }
        ' "$file")"
    else
        if [[ -n "$existing" && "$existing" != *$'\n' ]]; then
            existing="${existing}"$'\n'
        fi
        if [[ -n "$existing" ]]; then
            new="${existing}"$'\n'"${block}"
        else
            new="${block}"
        fi
    fi
    if [[ -f "$file" && "$(cat "$file")" == "$new" ]]; then
        log "unchanged marked block in $file"
        return 0
    fi
    if [[ "$DRY_RUN" -eq 1 ]]; then
        log "would update marked block in $file"
        return 0
    fi
    if [[ -f "$file" ]]; then
        cp -a "$file" "${file}.taaib-bak.$(date -u +%Y%m%dT%H%M%SZ)"
    fi
    tmp="$(mktemp "${TMPDIR:-/tmp}/taaib-prep.XXXXXX")"
    printf '%s\n' "$new" >"$tmp"
    # Preserve owner/mode when replacing an existing file
    if [[ -f "$file" ]]; then
        cat "$tmp" >"$file"
        rm -f "$tmp"
    else
        install -m 0644 "$tmp" "$file"
        rm -f "$tmp"
    fi
    log "updated marked block in $file"
}

remove_marked_block() {
    local file="$1"
    [[ -f "$file" ]] || { log "no file to strip: $file"; return 0; }
    grep -qF "$MARKER_BEGIN" "$file" || { log "no marked block in $file"; return 0; }
    if [[ "$DRY_RUN" -eq 1 ]]; then
        log "would remove marked block from $file"
        return 0
    fi
    cp -a "$file" "${file}.taaib-bak.$(date -u +%Y%m%dT%H%M%SZ)"
    awk -v begin="$MARKER_BEGIN" -v end="$MARKER_END" '
        $0 == begin { p=1; next }
        $0 == end { p=0; next }
        !p { print }
    ' "$file" >"${file}.taaib-new"
    cat "${file}.taaib-new" >"$file"
    rm -f "${file}.taaib-new"
    log "removed marked block from $file"
}

# --- users ------------------------------------------------------------------

nologin_shell() {
    local s
    for s in /usr/sbin/nologin /sbin/nologin /usr/bin/nologin; do
        if [[ -x "$s" ]]; then
            printf '%s\n' "$s"
            return 0
        fi
    done
    printf '%s\n' "/bin/false"
}

ensure_system_group() {
    local name="$1"
    if getent group "$name" >/dev/null 2>&1; then
        log "group exists: $name"
        return 0
    fi
    would_or_did "groupadd --system $name"
    if [[ "$DRY_RUN" -eq 0 ]]; then
        if groupadd --system "$name" 2>/dev/null; then
            :
        elif groupadd -r "$name" 2>/dev/null; then
            :
        else
            die "failed to create group $name"
        fi
    fi
}

ensure_system_user() {
    local name="$1" shell="$2" comment="$3"
    if getent passwd "$name" >/dev/null 2>&1; then
        log "user exists: $name"
        if [[ "$DRY_RUN" -eq 0 ]]; then
            usermod -s "$shell" -c "$comment" "$name" >/dev/null 2>&1 || usermod -s "$shell" "$name"
        else
            log "would ensure shell $shell on $name"
        fi
    else
        would_or_did "useradd --system --gid $name --shell $shell --home $BASE --no-create-home $name"
        if [[ "$DRY_RUN" -eq 0 ]]; then
            if useradd --system --gid "$name" --shell "$shell" --home "$BASE" --no-create-home --comment "$comment" "$name" 2>/dev/null; then
                :
            elif useradd -r -g "$name" -s "$shell" -d "$BASE" -M -c "$comment" "$name"; then
                :
            else
                die "failed to create user $name"
            fi
        fi
    fi
    # Lock password only (never expire the account — expiry can also block SSH keys).
    if [[ "$DRY_RUN" -eq 0 ]]; then
        passwd -l "$name" >/dev/null 2>&1 || true
        usermod -L "$name" >/dev/null 2>&1 || true
        # Empty password field remains locked (! or *). Do not passwd -d.
    else
        log "would lock password for $name (passwd -l); will not expire the account"
    fi
}

strip_admin_groups() {
    local name="$1" g
    for g in docker sudo wheel trusted lpadmin; do
        if getent group "$g" >/dev/null 2>&1 && id -nG "$name" 2>/dev/null | tr ' ' '\n' | grep -qx "$g"; then
            would_or_did "gpasswd -d $name $g  (must not be in $g)"
            if [[ "$DRY_RUN" -eq 0 ]]; then
                gpasswd -d "$name" "$g" >/dev/null || true
            fi
        fi
    done
}

# --- content generators -----------------------------------------------------

wrapper_content() {
    cat <<EOF
#!/bin/sh
# Restricted command wrapper for ${EXEC_USER}.
# Owned by root and not writable by the backup accounts.
# Approved commands, once reviewed by Marek, go in:
#   ${APPROVED_DIR}/
# Only a safe basename (letters, digits, dot, underscore, hyphen) is accepted.
# No shell, no arguments, no path components.
set -eu
LOG="${BASE}/logs/exec-wrapper.log"
APPROVED="${APPROVED_DIR}"
ts=\$(date -u +%Y-%m-%dT%H:%M:%SZ)
raw=\${SSH_ORIGINAL_COMMAND:-}
# First token only; reject anything that is not a simple name.
cmd=\$(printf '%s' "\$raw" | awk '{print \$1}')
args=\$(printf '%s' "\$raw" | awk '{ \$1=""; sub(/^ /,""); print }')
log_line() {
    printf '%s %s\n' "\$ts" "\$*" >>"\$LOG" 2>/dev/null || true
    logger -t taaib-backup-exec -- "\$*" 2>/dev/null || true
}
deny() {
    log_line "DENY user=\${USER:-?} reason=\$1 cmd=\${cmd:-<empty>}"
    printf 'taaib-backup-exec: access denied (%s).\\n' "\$1" >&2
    exit 1
}
if [ -z "\$cmd" ]; then
    deny "no command and no approved default"
fi
case "\$cmd" in
    *[!A-Za-z0-9._-]*|.*|*/*) deny "invalid command name" ;;
esac
if [ -n "\$args" ]; then
    deny "arguments are not permitted"
fi
target="\$APPROVED/\$cmd"
if [ ! -f "\$target" ] || [ ! -x "\$target" ]; then
    deny "no approved wrapper installed yet"
fi
# Refuse to run a wrapper the backup account could have replaced.
owner=\$(stat -c '%u:%g' "\$target" 2>/dev/null || stat -f '%u:%g' "\$target")
mode=\$(stat -c '%a' "\$target" 2>/dev/null || stat -f '%OLp' "\$target")
if [ "\$owner" != "0:0" ]; then
    deny "approved wrapper is not root-owned"
fi
# Last two octal digits are group and other; deny if either is writable (2,3,6,7).
og=\$(printf '%s' "\$mode" | awk '{print substr(\$0,length(\$0)-1)}')
case "\$og" in
    *[2367]*) deny "approved wrapper is group/other-writable" ;;
esac
log_line "ALLOW user=\${USER:-?} cmd=\$cmd"
exec "\$target"
EOF
}

sshd_dropin_content() {
    local ver="$1"
    local kbd_line=""
    if [[ -n "$ver" ]] && version_ge "$ver" "8.7"; then
        kbd_line="    KbdInteractiveAuthentication no"
    else
        # Pre-8.7 name; on 8.7+ this may still be accepted as a deprecated alias
        # on some builds. Prefer the old name only when we know we are old.
        kbd_line="    ChallengeResponseAuthentication no"
        if [[ -n "$ver" ]] && version_ge "$ver" "8.7"; then
            kbd_line="    KbdInteractiveAuthentication no"
        fi
    fi
    # Keys live in a root-owned path, not under a user-writable home.
    local addr_block=""
    if [[ -n "$SOURCE_CIDR" ]]; then
        addr_block=$(cat <<EOF

# Connections from any address other than the Azure source CIDR cannot
# present a key. This Match is additive and does not affect other users.
Match User ${EXEC_USER},${PULL_USER} Address !${SOURCE_CIDR}
    PubkeyAuthentication no
    AuthorizedKeysFile /dev/null
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    AuthenticationMethods publickey
EOF
)
        # If sshd is old, swap Kbd line in the address block too
        if ! { [[ -n "$ver" ]] && version_ge "$ver" "8.7"; }; then
            addr_block="${addr_block//    KbdInteractiveAuthentication no/    ChallengeResponseAuthentication no}"
        fi
    fi

    cat <<EOF
${MARKER_BEGIN}
# Managed by prepare-backup-host.sh v${VERSION}. Do not edit by hand.
# These Match blocks apply only to the two backup users.
# They do not set AllowUsers, DenyUsers, or PermitRootLogin.

Match User ${PULL_USER}
    PasswordAuthentication no
${kbd_line}
    AuthenticationMethods publickey
    PubkeyAuthentication yes
    AuthorizedKeysFile ${BASE}/ssh/${PULL_USER}/authorized_keys
    AllowTcpForwarding no
    AllowAgentForwarding no
    X11Forwarding no
    PermitTunnel no
    GatewayPorts no
    PermitTTY no
    PermitUserRC no
    ChrootDirectory ${BASE}/sftp
    ForceCommand internal-sftp -R
    LogLevel VERBOSE

Match User ${EXEC_USER}
    PasswordAuthentication no
${kbd_line}
    AuthenticationMethods publickey
    PubkeyAuthentication yes
    AuthorizedKeysFile ${BASE}/ssh/${EXEC_USER}/authorized_keys
    AllowTcpForwarding no
    AllowAgentForwarding no
    X11Forwarding no
    PermitTunnel no
    GatewayPorts no
    PermitTTY no
    PermitUserRC no
    ForceCommand ${WRAPPER}
    LogLevel VERBOSE
${addr_block}
${MARKER_END}
EOF
}

authorized_keys_placeholder() {
    cat <<'EOF'
# No public keys installed.
# Backup SSH remains disabled until Marek installs reviewed Codex public keys.
# Do not add keys here without a source-IP restriction.
EOF
}

fstab_block() {
    cat <<EOF
${MARKER_BEGIN}
# Read-only bind of completed artifacts and manifests into the SFTP chroot.
${BASE}/artifacts  ${BASE}/sftp/artifacts  none  bind,ro,nofail  0  0
${BASE}/manifests  ${BASE}/sftp/manifests  none  bind,ro,nofail  0  0
${MARKER_END}
EOF
}

audit_rules_content() {
    cat <<EOF
${MARKER_BEGIN}
# Optional auditd rules for TAAIB backup staging and the exec user.
# Skipped automatically when auditd is not installed.
-w ${BASE} -p wa -k taaib-backup
-a always,exit -F arch=b64 -F uid=${EXEC_USER} -S execve -k taaib-backup-exec
-a always,exit -F arch=b32 -F uid=${EXEC_USER} -S execve -k taaib-backup-exec
${MARKER_END}
EOF
}

# --- sshd apply / test / reload ---------------------------------------------

sshd_test() {
    local bin="$1"
    if [[ -n "$INSTALL_ROOT" ]]; then
        # Test the generated drop-in against a synthetic config.
        local testconf
        testconf="$(mktemp "${TMPDIR:-/tmp}/taaib-sshd-t.XXXXXX")"
        {
            printf 'Port 22\nProtocol 2\nHostKey %s/etc/ssh/ssh_host_ed25519_key\n' "$INSTALL_ROOT"
            printf 'PidFile %s/sshd.pid\n' "$INSTALL_ROOT"
            printf 'Include %s/*.conf\n' "$SSHD_DROPIN_DIR"
        } >"$testconf"
        # HostKey may not exist; sshd -t often wants it. Create a throwaway one if ssh-keygen exists.
        if [[ ! -f "${INSTALL_ROOT}/etc/ssh/ssh_host_ed25519_key" ]] && command -v ssh-keygen >/dev/null 2>&1; then
            mkdir -p "${INSTALL_ROOT}/etc/ssh"
            ssh-keygen -t ed25519 -N "" -f "${INSTALL_ROOT}/etc/ssh/ssh_host_ed25519_key" >/dev/null 2>&1 || true
        fi
        if ! "$bin" -t -f "$testconf" 2>"${testconf}.err"; then
            if grep -q "Privilege separation user sshd does not exist" "${testconf}.err" \
               && ! grep -Eiv "Privilege separation user sshd does not exist" "${testconf}.err" | grep -Eqi "error|fatal|bad|deprecated configuration"; then
                log "WARN: sshd -t could not finish (no privilege-separation user in this test environment); config parse produced no other errors"
                cat "${testconf}.err" >&2 || true
                rm -f "$testconf" "${testconf}.err"
                return 0
            fi
            log "sshd -t failed:"
            cat "${testconf}.err" >&2 || true
            rm -f "$testconf" "${testconf}.err"
            return 1
        fi
        rm -f "$testconf" "${testconf}.err"
        log "sshd -t passed (install-root synthetic config)"
        return 0
    fi
    local err rc=0
    err="$("$bin" -t 2>&1)" || rc=$?
    if [[ -n "$err" ]]; then
        printf '%s\n' "$err" >&2
    fi
    if [[ "$rc" -ne 0 ]] || printf '%s\n' "$err" | grep -Ei 'error|fatal' >/dev/null 2>&1; then
        return 1
    fi
    log "sshd -t passed"
    return 0
}

reload_sshd() {
    local bin="$1"
    if [[ -n "$INSTALL_ROOT" ]]; then
        log "skip sshd reload (install-root test mode)"
        return 0
    fi
    if [[ "$DRY_RUN" -eq 1 ]]; then
        log "would reload sshd after a successful sshd -t"
        return 0
    fi
    local unit=""
    if command -v systemctl >/dev/null 2>&1; then
        for unit in sshd.service ssh.service sshd ssh; do
            if systemctl is-active --quiet "$unit" 2>/dev/null; then
                would_or_did "systemctl reload $unit"
                systemctl reload "$unit"
                log "reloaded $unit"
                return 0
            fi
        done
    fi
    if command -v service >/dev/null 2>&1; then
        for unit in sshd ssh; do
            if service "$unit" status >/dev/null 2>&1; then
                would_or_did "service $unit reload"
                service "$unit" reload
                log "reloaded service $unit"
                return 0
            fi
        done
    fi
    if command -v rcsshd >/dev/null 2>&1; then
        would_or_did "rcsshd reload"
        rcsshd reload
        log "reloaded via rcsshd"
        return 0
    fi
    log "WARN: sshd configuration tested clean, but no active sshd service was found to reload. Existing sessions are unchanged; the new file will apply when sshd next starts. Not starting sshd from this script."
    return 0
}

rollback_sshd_dropin() {
    local bin="$1"
    if [[ -f "$SSHD_DROPIN" ]]; then
        if [[ "$DRY_RUN" -eq 1 ]]; then
            log "would remove $SSHD_DROPIN"
        else
            rm -f "$SSHD_DROPIN"
            log "removed $SSHD_DROPIN after failed sshd -t"
        fi
    fi
    # If we added an Include via marked block and that is what failed, strip it.
    # Only strip our Include-only block, not unrelated Match we just added in fallback.
    if [[ -f "$SSHD_CONFIG" ]] && grep -qF "$MARKER_BEGIN" "$SSHD_CONFIG"; then
        remove_marked_block "$SSHD_CONFIG"
    fi
}

# --- mounts -----------------------------------------------------------------

is_mounted() {
    local mp="$1"
    awk -v mp="$mp" '$5 == mp { found=1 } END { exit found?0:1 }' /proc/self/mountinfo 2>/dev/null \
        || mount | awk -v mp="$mp" '$3 == mp { found=1 } END { exit found?0:1 }'
}

ensure_bind_mounts() {
    local src dest
    for src in artifacts manifests; do
        dest="${BASE}/sftp/${src}"
        if is_mounted "$dest" 2>/dev/null; then
            log "already mounted: $dest"
            continue
        fi
        would_or_did "mount --bind ${BASE}/${src} $dest && mount -o remount,bind,ro $dest"
        if [[ "$DRY_RUN" -eq 0 ]]; then
            mount --bind "${BASE}/${src}" "$dest"
            mount -o remount,bind,ro "$dest"
            log "mounted ro bind: $dest"
        fi
    done
}

unmount_binds() {
    local dest src
    for src in artifacts manifests; do
        dest="${BASE}/sftp/${src}"
        if is_mounted "$dest" 2>/dev/null; then
            would_or_did "umount $dest"
            if [[ "$DRY_RUN" -eq 0 ]]; then
                umount "$dest" || umount -l "$dest" || die "failed to unmount $dest"
                log "unmounted $dest"
            fi
        fi
    done
}

# --- auditd -----------------------------------------------------------------

maybe_audit() {
    if [[ ! -d "$(dirname "$AUDIT_RULES")" ]]; then
        log "auditd rules directory absent; skipping audit rules"
        return 0
    fi
    install_file "$AUDIT_RULES" 0640 "root:root" "$(audit_rules_content)"
    if [[ "$DRY_RUN" -eq 1 ]]; then
        return 0
    fi
    if ! command -v auditctl >/dev/null 2>&1; then
        log "auditctl not present; rule file written if directory existed, not loaded"
        return 0
    fi
    if command -v augenrules >/dev/null 2>&1; then
        augenrules --load >/dev/null 2>&1 || log "WARN: augenrules --load failed; leaving rule file in place"
    else
        auditctl -R "$AUDIT_RULES" >/dev/null 2>&1 || log "WARN: auditctl -R failed; leaving rule file in place"
    fi
}

remove_audit() {
    if [[ -f "$AUDIT_RULES" ]]; then
        if [[ "$DRY_RUN" -eq 1 ]]; then
            log "would remove $AUDIT_RULES"
        else
            rm -f "$AUDIT_RULES"
            log "removed $AUDIT_RULES"
            if command -v augenrules >/dev/null 2>&1; then
                augenrules --load >/dev/null 2>&1 || true
            fi
        fi
    fi
}

# --- rollback / apply -------------------------------------------------------

do_rollback() {
    require_cmds
    is_root || [[ "$DRY_RUN" -eq 1 ]] || die "rollback must run as root (or use --dry-run)"
    local sshd_bin=""
    sshd_bin="$(find_sshd || true)"
    status "rollback: sshd drop-in, marked sshd/fstab blocks, bind mounts, audit rules"
    status "rollback will keep users ${EXEC_USER}, ${PULL_USER} and data under ${BASE}"
    unmount_binds
    remove_marked_block "$FSTAB"
    if [[ -f "$SSHD_DROPIN" ]]; then
        if [[ "$DRY_RUN" -eq 1 ]]; then
            log "would remove $SSHD_DROPIN"
        else
            rm -f "$SSHD_DROPIN"
            log "removed $SSHD_DROPIN"
        fi
    fi
    if main_config_is_own_leftover "$SSHD_CONFIG"; then
        # Stripping the block would leave an empty file, which still masks the vendor config.
        remove_own_leftover
    elif [[ -f "$SSHD_CONFIG" ]] && grep -qF "$MARKER_BEGIN" "$SSHD_CONFIG"; then
        remove_marked_block "$SSHD_CONFIG"
        if [[ "$DRY_RUN" -eq 0 ]] && ! grep -Eqv '^[[:space:]]*$' "$SSHD_CONFIG"; then
            rm -f "$SSHD_CONFIG"
            log "removed now-empty $SSHD_CONFIG (an empty file would mask ${SSHD_VENDOR_CONFIG})"
        fi
    fi
    remove_audit
    if [[ -z "$sshd_bin" ]]; then
        log "WARN: sshd binary not found; configuration files were reverted, but sshd -t / reload was skipped"
        return 0
    fi
    if [[ "$DRY_RUN" -eq 1 ]]; then
        log "would run sshd -t and reload"
        return 0
    fi
    if ! sshd_test "$sshd_bin"; then
        die "sshd -t failed after rollback edits; sshd was NOT reloaded. Restore the newest ${SSHD_CONFIG}.taaib-bak.* by hand if needed."
    fi
    reload_sshd "$sshd_bin"
    status "rollback complete"
}

ensure_empty_keys() {
    local user="$1"
    local dir="${BASE}/ssh/${user}"
    ensure_dir "$dir" 0755 "root:root"
    install_file "${dir}/authorized_keys" 0600 "root:root" "$(authorized_keys_placeholder)"
}

do_apply() {
    require_cmds
    if [[ "$DRY_RUN" -eq 0 ]]; then
        is_root || die "apply must run as root (try --dry-run first)"
    fi

    local sshd_bin="" sshd_ver="" use_dropin=0
    sshd_bin="$(find_sshd || true)"
    if [[ -z "$sshd_bin" && -z "$INSTALL_ROOT" && "$DRY_RUN" -eq 0 ]]; then
        die "sshd binary not found; aborting before any sshd config change"
    fi
    if [[ -n "$sshd_bin" ]]; then
        sshd_ver="$(sshd_major_minor "$sshd_bin")"
        log "sshd: $sshd_bin version ${sshd_ver:-unknown}"
    else
        log "WARN: sshd not found (dry-run or install-root); will still describe planned config"
        sshd_ver="9.6"
    fi

    capture_effective_before "$sshd_bin"

    # Decide what to do with the main sshd_config BEFORE changing anything.
    #   leftover: only our own marker block (v1 bug) -> remove (backup kept)
    #   admin:    real admin-owned file -> Include block at the top if missing
    #   absent:   never create it when the vendor config already Includes sshd_config.d
    local main_kind="" main_leftover=0 main_needs_include=0 main_created=0
    if [[ -f "$SSHD_CONFIG" ]]; then
        if main_config_is_own_leftover "$SSHD_CONFIG"; then
            main_kind="leftover"
            main_leftover=1
        else
            main_kind="admin"
            if ! main_config_has_include "$SSHD_CONFIG"; then main_needs_include=1; fi
        fi
    else
        main_kind="absent"
    fi
    if [[ "$main_kind" != "admin" ]]; then
        # No admin-owned main config (absent, or leftover about to be removed)
        if vendor_config_has_include; then
            log "main config: $SSHD_CONFIG ${main_kind}; vendor ${SSHD_VENDOR_CONFIG} already Includes sshd_config.d, so it will not be created"
            use_dropin=1
        elif [[ -e "$SSHD_VENDOR_CONFIG" ]]; then
            if [[ "$DRY_RUN" -eq 1 && ! -r "$SSHD_VENDOR_CONFIG" ]]; then
                log "WARN: cannot read ${SSHD_VENDOR_CONFIG} (not root); run the dry-run as root for an accurate plan"
            else
                [[ "$DRY_RUN" -eq 1 ]] || die "${SSHD_VENDOR_CONFIG} exists but does not Include sshd_config.d. Creating or keeping ${SSHD_CONFIG} would make sshd ignore it. Nothing was changed; add the Include by hand."
                log "WARN: ${SSHD_VENDOR_CONFIG} exists but does not Include sshd_config.d; a real run would stop here"
            fi
        else
            log "main config: no vendor config found; a minimal $SSHD_CONFIG with an Include will be created (as v1)"
            main_needs_include=1
        fi
    fi
    if [[ -z "$sshd_ver" ]] || version_ge "$sshd_ver" "8.2"; then
        use_dropin=1
    fi
    if [[ "$main_kind" == "admin" && "$main_needs_include" -eq 0 ]]; then
        use_dropin=1
    fi

    if [[ -n "$INSTALL_ROOT" ]]; then
        ensure_dir "${INSTALL_ROOT}/etc/ssh" 0755 "root:root"
        ensure_dir "$SSHD_DROPIN_DIR" 0755 "root:root"
        ensure_dir "$(dirname "$FSTAB")" 0755 "root:root"
        if [[ "$DRY_RUN" -eq 0 && ! -f "$FSTAB" ]]; then
            : >"$FSTAB"
        fi
        if [[ "$DRY_RUN" -eq 0 && ! -f "$SSHD_CONFIG" && "$main_needs_include" -eq 1 ]]; then
            printf '# test sshd_config generated by prepare-backup-host.sh\nPort 22\n' >"$SSHD_CONFIG"
        fi
    fi

    status "preparing backup access on this host (dry-run=${DRY_RUN})"
    status "users: ${EXEC_USER} (wrapper), ${PULL_USER} (read-only SFTP)"
    status "staging root: ${BASE}"
    if [[ -n "$SOURCE_CIDR" ]]; then
        status "source CIDR restriction: ${SOURCE_CIDR}"
    else
        status "source CIDR: not set; authorized_keys stay empty so backup SSH remains disabled"
    fi

    local pull_shell
    pull_shell="$(nologin_shell)"

    if [[ -z "$INSTALL_ROOT" ]]; then
        ensure_system_group "$EXEC_USER"
        ensure_system_group "$PULL_USER"
        ensure_system_user "$EXEC_USER" "$pull_shell" "TAAIB backup exec (restricted wrapper)"
        ensure_system_user "$PULL_USER" "$pull_shell" "TAAIB backup pull (read-only SFTP)"
        strip_admin_groups "$EXEC_USER"
        strip_admin_groups "$PULL_USER"
        # Confirm no sudoers drop-in exists for them
        if compgen -G "/etc/sudoers.d/*" >/dev/null 2>&1; then
            if grep -R --line-number -E "^[^#]*(${EXEC_USER}|${PULL_USER})" /etc/sudoers.d/ 2>/dev/null | grep -v "prepare-backup" >/dev/null; then
                log "WARN: a sudoers.d file mentions a backup user; this script did not add sudo and will not edit sudoers. Review by hand."
            fi
        fi
    else
        log "install-root mode: skipping useradd (no passwd in the prefix)"
    fi

    # Directory tree. Parents of the chroot and the chroot itself are root:root 0755
    # (OpenSSH ChrootDirectory requirement: root-owned, not group/other-writable).
    ensure_dir "$BASE" 0755 "root:root"
    ensure_dir "${BASE}/bin" 0755 "root:root"
    ensure_dir "${APPROVED_DIR}" 0755 "root:root"
    ensure_dir "${BASE}/state" 0700 "root:root"
    ensure_dir "${BASE}/ssh" 0755 "root:root"
    ensure_dir "${BASE}/sftp" 0755 "root:root"
    ensure_dir "${BASE}/sftp/artifacts" 0755 "root:root"
    ensure_dir "${BASE}/sftp/manifests" 0755 "root:root"
    # Data dirs live outside the chroot. Pull cannot see staging, bin, logs, ssh.
    if [[ -n "$INSTALL_ROOT" ]]; then
        ensure_dir "${BASE}/staging" 0750 "root:root"
        ensure_dir "${BASE}/artifacts" 0750 "root:root"
        ensure_dir "${BASE}/manifests" 0750 "root:root"
        ensure_dir "${BASE}/logs" 0750 "root:root"
    else
        ensure_dir "${BASE}/staging" 0750 "${EXEC_USER}:${EXEC_USER}"
        # exec writes, pull reads (group). New files should be 0640 / 0750.
        ensure_dir "${BASE}/artifacts" 0750 "${EXEC_USER}:${PULL_USER}"
        ensure_dir "${BASE}/manifests" 0750 "${EXEC_USER}:${PULL_USER}"
        ensure_dir "${BASE}/logs" 0750 "${EXEC_USER}:${EXEC_USER}"
        if [[ "$DRY_RUN" -eq 0 ]]; then
            # setgid so new artifacts inherit the pull group
            chmod 2750 "${BASE}/artifacts" "${BASE}/manifests"
            # Default ACL if available: pull gets r-x on new files/dirs
            if command -v setfacl >/dev/null 2>&1; then
                setfacl -m "g:${PULL_USER}:rx" "${BASE}/artifacts" "${BASE}/manifests" || true
                setfacl -d -m "g:${PULL_USER}:rx" "${BASE}/artifacts" "${BASE}/manifests" || true
                setfacl -d -m "g:${EXEC_USER}:rwx" "${BASE}/artifacts" "${BASE}/manifests" || true
            fi
        else
            log "would chmod 2750 artifacts/manifests and apply default ACLs if setfacl exists"
        fi
    fi

    install_file "$WRAPPER" 0755 "root:root" "$(wrapper_content)"
    # Wrapper must not be writable by backup accounts (0755 root:root).
    ensure_empty_keys "$EXEC_USER"
    ensure_empty_keys "$PULL_USER"

    replace_marked_block "$FSTAB" "$(fstab_block)"
    if [[ -n "$INSTALL_ROOT" ]] && ! is_root; then
        log "skip bind mounts (install-root and not root)"
    else
        ensure_bind_mounts
    fi

    local dropin
    dropin="$(sshd_dropin_content "$sshd_ver")"

    # Remove the v1 leftover first (backup kept, or only reported in dry-run).
    if [[ "$main_leftover" -eq 1 ]]; then
        remove_own_leftover
    fi

    # Record previous drop-in so a failed sshd -t can be rolled back precisely.
    local dropin_backup=""
    if [[ "$use_dropin" -eq 1 ]]; then
        if [[ "$DRY_RUN" -eq 0 ]]; then
            install -d -m 0755 "$SSHD_DROPIN_DIR"
            if [[ -f "$SSHD_DROPIN" ]]; then
                dropin_backup="${SSHD_DROPIN}.taaib-bak.$(date -u +%Y%m%dT%H%M%SZ)"
                cp -a "$SSHD_DROPIN" "$dropin_backup"
            fi
        fi
        # If the live sshd_config does not yet Include the drop-in directory, add it
        # with markers. Check the REAL config path (not the prefix) when possible.
        if [[ "$main_needs_include" -eq 1 ]]; then
            if [[ -n "$sshd_ver" ]] && version_ge "$sshd_ver" "8.2"; then
                [[ -f "$SSHD_CONFIG" ]] || main_created=1
                insert_include_block_top "$SSHD_CONFIG" "$(printf '%s\nInclude %s/*.conf\n%s\n' "$MARKER_BEGIN" "$SSHD_DROPIN_DIR" "$MARKER_END")"
            else
                use_dropin=0
            fi
        fi
        if [[ "$use_dropin" -eq 1 ]]; then
            install_file "$SSHD_DROPIN" 0644 "root:root" "$dropin"
        fi
    fi
    if [[ "$use_dropin" -eq 0 ]]; then
        log "sshd drop-in Include not available; appending Match blocks to $SSHD_CONFIG with markers"
        [[ -f "$SSHD_CONFIG" ]] || main_created=1
        snapshot_main_config
        replace_marked_block "$SSHD_CONFIG" "$dropin"
    fi

    if [[ "$DRY_RUN" -eq 1 ]]; then
        status "dry-run complete; no sshd reload attempted"
        status "after a real run, backup SSH stays disabled until reviewed public keys are installed"
        return 0
    fi

    if [[ -z "$sshd_bin" ]]; then
        die "sshd binary not found after writing config; cannot test. Inspect files and run sshd -t by hand. sshd was not reloaded."
    fi

    if ! sshd_test "$sshd_bin"; then
        log "sshd -t failed — rolling back sshd configuration only; sshd will not be reloaded"
        if [[ -n "$dropin_backup" && -f "$dropin_backup" ]]; then
            cp -a "$dropin_backup" "$SSHD_DROPIN"
            log "restored previous drop-in from $dropin_backup"
        elif [[ -f "$SSHD_DROPIN" && "$use_dropin" -eq 1 ]]; then
            rm -f "$SSHD_DROPIN"
            log "removed new drop-in $SSHD_DROPIN"
        fi
        # Put the main sshd_config back exactly as it was before this run.
        if [[ -n "$MAIN_BACKUP" && -f "$MAIN_BACKUP" ]]; then
            cp -a "$MAIN_BACKUP" "$SSHD_CONFIG"
            log "restored $SSHD_CONFIG from $MAIN_BACKUP"
            if [[ "$main_leftover" -eq 1 ]]; then
                log "WARN: the v1 leftover $SSHD_CONFIG was restored (it makes sshd ignore ${SSHD_VENDOR_CONFIG}); fix the sshd -t error above, then re-run"
            fi
        elif [[ "$main_created" -eq 1 && -f "$SSHD_CONFIG" ]]; then
            rm -f "$SSHD_CONFIG"
            log "removed $SSHD_CONFIG created by this run"
        fi
        die "sshd -t failed; configuration rolled back; sshd was not reloaded"
    fi

    reload_sshd "$sshd_bin"
    verify_sshd_effective "$sshd_bin"
    maybe_audit

    status "applied. users locked, keys empty, pull chrooted to ${BASE}/sftp (artifacts+manifests ro)"
    status "exec ForceCommand is ${WRAPPER}; approved/ is empty so all exec commands are denied"
    status "backup SSH is disabled until reviewed public keys are installed"
    if [[ -z "$SOURCE_CIDR" ]]; then
        status "when the Azure IP is provided, re-run with --source-cidr <ip>/32 and then install keys"
    fi
    status "this script did not create database backup identities"
}

if [[ "$DO_ROLLBACK" -eq 1 ]]; then
    do_rollback
else
    do_apply
fi
