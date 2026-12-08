# Production host prep for backup access (items 1–3)

Idempotent script: `prepare-backup-host.sh`

Run **as root** on **each** production VM (Application `.82`, Database `.83`, WebServer `.90`; SUSE/openSUSE-like). Do not run it from GitLab CI as part of the ordinary `main` deploy.

This script is **not yet in the GitLab repository** and has **not** been installed on the VMs. Review it, copy it to the host, dry-run, then apply. Azure public keys and the source IP are still outstanding, so backup SSH stays disabled after a successful apply.

It does **not** create MongoDB or TimescaleDB backup identities (letter items 4–5; separate step).

## What it changes

- System users `taaib-backup-exec` and `taaib-backup-pull`: no password (locked), no account expiry, `nologin` shell, **not** in `docker` / `sudo` / `wheel`. No sudoers entries.
- Directory tree under `/var/lib/taaib-backup/`:
  - `bin/` and `bin/approved/` — root-owned wrappers (accounts cannot modify them)
  - `staging/` — exec only (incomplete exports)
  - `artifacts/` and `manifests/` — exec writes, pull may read
  - `logs/` — exec only
  - `sftp/` — root-owned **ChrootDirectory** (0755). OpenSSH requires root-owned, non-writable parents.
  - `sftp/artifacts` and `sftp/manifests` — **read-only bind mounts** of the real dirs, so SFTP cannot see staging, logs, keys, or the rest of the host
  - `ssh/<user>/authorized_keys` — root-owned; **placeholder only, no keys**
- `sshd` drop-in `/etc/ssh/sshd_config.d/50-taaib-backup.conf` when `Include` is supported (OpenSSH ≥ 8.2 or an existing `Include` of that directory). Otherwise a **marked** `Match` block is appended to `/etc/ssh/sshd_config`. Main `PermitRootLogin` / `AllowUsers` / developer keys are not touched.
- `Match User` for both backup accounts: `PasswordAuthentication no`, no TCP/agent/X11 forwarding, `PermitTTY no`, `LogLevel VERBOSE`.
  - pull: `ChrootDirectory …/sftp` and `ForceCommand internal-sftp -R`
  - exec: `ForceCommand` `/var/lib/taaib-backup/bin/taaib-backup-exec-wrapper` (denies every command until a root-owned file is placed in `bin/approved/` after Marek’s review)
- Until `--source-cidr` **and** reviewed public keys are provided, **login as these users is impossible** (empty authorized_keys). The script never sets global `AllowUsers` / `DenyUsers`.
- `sshd -t` is required to pass **before** any reload. On failure the sshd config is rolled back and sshd is **not** reloaded or restarted.
- Optional `auditd` rules in `/etc/audit/rules.d/50-taaib-backup.rules` if that directory exists; skipped if `auditd` is absent.

## First command (dry-run, one VM)

Copy `prepare-backup-host.sh` to the host (for example `/root/prepare-backup-host.sh`). As root:

```bash
bash /root/prepare-backup-host.sh --dry-run
```

Read the planned changes. Then, only after review:

```bash
bash /root/prepare-backup-host.sh
```

Repeat on the other two VMs. When the Azure outbound IP is provided, re-run with:

```bash
bash /root/prepare-backup-host.sh --source-cidr A.B.C.D/32
```

Install reviewed public keys only after that restriction is in place, into:

- `/var/lib/taaib-backup/ssh/taaib-backup-exec/authorized_keys`
- `/var/lib/taaib-backup/ssh/taaib-backup-pull/authorized_keys`

(root-owned, mode 0600, keys only, no other text that sshd would treat as a key). Then `sshd -t` and `systemctl reload sshd` (or ask the script maintainer to extend the script to install keys).

## Rollback

Removes sshd drop-in / marked blocks, bind mounts, fstab entries, and audit rules; runs `sshd -t` and reloads only if the test passes. **Keeps** the two users and the data under `/var/lib/taaib-backup`.

```bash
bash /root/prepare-backup-host.sh --rollback --dry-run
bash /root/prepare-backup-host.sh --rollback
```

To delete the users and the directory tree after rollback, do that as a separate, reviewed step (not the default).

## Safety

- Does not lock out `developer` or `root`.
- Does not print secrets.
- Does not open database ports.
- Idempotent: safe to re-run.

## v2 changes (2026-12-08): `/etc/ssh/sshd_config` side effect fixed

v1 created `/etc/ssh/sshd_config` containing only the marked `Include /etc/ssh/sshd_config.d/*.conf` block. On openSUSE, the existence of `/etc/ssh/sshd_config` makes sshd **ignore** the vendor file `/usr/etc/ssh/sshd_config` (which already has that `Include` and `UsePAM yes`). sshd then ran on defaults with `UsePAM no` and password SSH logins broke on `.82`, `.83` and `.90` (log: `Could not get shadow information for <user>`). Key logins kept working, which hid the problem on `.82` / `.83`.

v2 behaviour:

- If `/etc/ssh/sshd_config` does not exist and the vendor file already `Include`s `sshd_config.d`, the script **never creates** `/etc/ssh/sshd_config` (the drop-in alone is enough).
- If `/etc/ssh/sshd_config` consists **only of this script's own marker block** (the v1 leftover), it is removed after a backup copy `/etc/ssh/sshd_config.taaib-bak.<timestamp>`. `--dry-run` only reports it. `--rollback` removes it the same way instead of leaving an empty file.
- If a real, admin-owned `/etc/ssh/sshd_config` exists without an `Include` of `sshd_config.d`, the marked `Include` block is inserted at the **top** of it (an `Include` after a `Match` block would only apply inside that block).
- If the vendor file exists but does **not** `Include` `sshd_config.d` and `/etc/ssh/sshd_config` is absent, the script stops before changing anything instead of creating a file that would mask the vendor config.
- `sshd -t` always runs before the reload. On failure the drop-in and `/etc/ssh/sshd_config` are restored to their state before the run, and sshd is not reloaded.
- After the reload the script prints the effective `UsePAM` and `PasswordAuthentication` for user `developer` (`sshd -T -C user=developer,...`) before and after, and warns if `UsePAM` changed. `no -> yes` is expected when a v1 leftover is removed. Run as root for this check.
- The backup-user `Match` blocks are unchanged (the drop-in header comment now says v2, so the drop-in is rewritten once on the next run).

This script is not run by GitLab CI. It is only copied to the hosts and run by hand as root.

To clean up a host by hand, the same fix as v2 does automatically is: move `/etc/ssh/sshd_config` (marker block only) away, `sshd -t`, `systemctl reload sshd`.
