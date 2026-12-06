# Read-only database backup identities on the Database VM (.83)

Script: `prepare-backup-db-users.sh` (letter items 4-5: Mongo and Timescale backup identities, Influx plan).

Run **as root, by hand, on .83 only**. It is **not** part of the CI deploy (CI only copies it into the build dir, like `prepare-backup-host.sh`).
It does everything through `docker exec` into the existing containers `mongo`, `timescaledb` and `influxdb`. It never publishes ports, never touches the live data, never creates a superuser.

## What it creates

| System | Identity | Rights |
|---|---|---|
| MongoDB 7.0 | user `taaib_backup_ro` on db `admin`, role `backup@admin` | read of all data, plus what `mongodump` needs (users/roles/version metadata, collection and index listing). No write on data. |
| TimescaleDB (PG16) | LOGIN role `taaib_backup_ro` | member of `pg_read_all_data`, `CONNECT` on the telemetry DB. `NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`, `CONNECTION LIMIT 5`, `default_transaction_read_only = on`. |
| InfluxDB 3 Core | **nothing is created** | The script only lists databases (see below). |

### Why Mongo `backup` and not `readAnyDatabase`

`readAnyDatabase` cannot read `admin.system.users` / `admin.system.roles` / `admin.system.version`, so `mongodump --dumpDbUsersAndRoles` and a complete dump of the admin database fail. `backup` is the built-in role MongoDB documents for `mongodump` of a whole instance. It is read-only for application data. (Its definition includes insert/update on the internal `config.settings` collection, which is used for balancer settings and is meaningless on this single standalone `mongod`. No application data is writable.) The script verifies the actual result: the identity can read every collection and cannot insert or create users.

### Timescale notes (pg_dump with hypertables)

- Use `pg_dump` from the **same major version as the server** (PG16). The easy way is `docker exec timescaledb pg_dump ...` (the container has it). A PG17 client against PG16 also works, an older client does not.
- Use `-Fc` (or `-Fd -j N`). Hypertable chunks (`_timescaledb_internal.*`) are ordinary tables for pg_dump; the TimescaleDB catalog is dumped through the extension's config tables. Compressed chunks are dumped as they are (compressed) and restore with the same extension version.
- **Restore** needs a superuser and the same TimescaleDB version: create the empty DB, `CREATE EXTENSION timescaledb`, `SELECT timescaledb_pre_restore();`, `pg_restore`, `SELECT timescaledb_post_restore();`. Do not restore into a DB where the extension has been used already.
- `pg_dump` does not include roles. `pg_dumpall --roles-only` needs `pg_authid` (superuser) unless `--no-role-passwords` is used; with that flag the backup role can run it (checked by `--verify`). Tenant role passwords are then **not** in the backup, only the roles and their memberships/grants.
- `pg_read_all_data` does **not** bypass row level security. The script warns if any table has RLS enabled (none expected). If that ever happens, `pg_dump` would fail loudly instead of silently dumping partial data.
- TCP 6543 is limited by the host firewall to App/Web IPs. The role could in principle log in from there too (pg_hba allows scram from anywhere the firewall lets through). The backup user is meant to be used locally on .83 (`docker exec`), and the password file is root-only.
- The new password is set with `ALTER ROLE ... PASSWORD`. In that session the script sets `log_statement=none`, `log_min_error_statement=panic`, `pg_stat_statements.track=none`, `pgaudit.log=none`, so the password is not written to the server log, pg_stat_statements or pgaudit. Any psql error text is scrubbed before it can reach the terminal.

### InfluxDB

The compose file runs `influxdb:3.8.2-core`, i.e. **InfluxDB 3 Core** (not 1.x/2.x).

- Core only has **admin tokens**. Read-only / per-database tokens exist only in InfluxDB 3 **Enterprise**. So **no token is created** here; handing out the admin token would be a full-control credential and is not acceptable for a backup identity.
- The script prints the version and a read-only list of databases (`influxdb3 show databases`). The admin token is read **inside the container** from the mounted token file and passed to the CLI as an environment variable. It is never printed and never on a command line. Expected: `basyx` (created by CI) and `_internal`.
- Options for backing it up (to decide with Michael, separate step):
  1. A root-owned wrapper on .83 (the existing `taaib-backup-exec-wrapper` mechanism, an approved command file in `bin/approved/`) that runs the export inside the container and writes into `/var/lib/taaib-backup/artifacts`. The admin token never leaves the host. Recommended.
  2. File-level copy of `influxdb/data3` (object store = plain files on the host) with the container stopped or from a snapshot.
  3. Upgrade to Enterprise for resource tokens (licence cost, not planned).
- Separately noticed: `influxdb/admin-token.json` is tracked in git. Treat that token as exposed; rotation is handled by `rotate-influx-token.sh` (see README-rotate-influx-token.md); after it, the file holds the new root-only `_admin` token and is no longer tracked.

## Passwords and secrets

- Generated on the server with `openssl rand -hex 32` (64 hex characters).
- Stored root-only: `/root/taaib-backup-secrets/` (0700), files `mongo-taaib_backup_ro.pass` and `timescale-taaib_backup_ro.pass` (0600). **Only the lengths are printed.**
- Admin credentials are read from `<build dir>/.env` (`MONGO_ROOT_USER`, `MONGO_ROOT_PASSWORD`, `TIMESCALE_USER`, `TIMESCALE_PASSWORD`, `TIMESCALE_DB`) with a plain parser (the file is not `source`d), falling back to the container environment (as the CI job does). They are handed to the containers with `docker exec -e NAME` (no value on the command line, so nothing in `ps`), and all output is scrubbed.
- No secret is in the repository. The script contains no credentials.

## Tested

On a scratch machine with the same software versions (no docker there, so `docker exec` was simulated by a shim that runs the same commands against local servers): MongoDB 7.0.14 (auth on), PostgreSQL 16.16 with TimescaleDB 2.30.0 (9 tenant schemas, hypertables incl. a compressed one and a continuous aggregate, 12 `taaib_*` roles), InfluxDB 3 Core 3.8.2. Checked: dry-run, apply, second apply (nothing changes, secret files untouched), recovery after an interrupted run, `--rotate-passwords` (old password stops working), `--verify`, `--rollback` (twice, plus `--delete-secrets`), re-apply from kept secret files, wrong admin password (clean error, nothing leaked), non-root refusal. A real `mongodump` and a real full `pg_dump -Fc` (with data) as `taaib_backup_ro` both worked; the Timescale dump restored into a fresh DB with `timescaledb_pre_restore()` / `timescaledb_post_restore()` with identical row counts. Writes were denied in both databases. No password appeared in the script output, in `ps`/cmdline samples, or in the PostgreSQL server log (also with `log_statement=all`).

Not tested (needs the real host): the exact `docker exec` behaviour of the real containers, `pg_hba.conf` of the `timescale/timescaledb-ha:pg16` image, and any `pgaudit` / `pg_stat_statements` configuration there.

## Backup contents are sensitive

A `mongodump` of the whole instance includes `admin.system.users` (Mongo password hashes of all users). Timescale dumps contain all tenant telemetry. Treat the artifacts like the databases themselves.

## Usage (as root on .83)

```bash
bash scripts/host/prepare-backup-db-users.sh --dry-run
```

Dry-run is read-only: it logs in to the databases with the admin credentials, reads the current state, lists Influx databases, and prints what would change. It writes nothing (not even the secrets dir).

```bash
bash scripts/host/prepare-backup-db-users.sh
```

Apply: creates/ensures the identities, writes the password files, then runs `--verify` automatically. Idempotent: a second run changes nothing and keeps the passwords.

```bash
bash scripts/host/prepare-backup-db-users.sh --verify
```

Read-only checks **as the backup identities**: Mongo (authenticate, read every collection, writes are denied) and Timescale (password login over TCP, read-only session, no privileged flags, `CREATE TABLE` denied, `pg_dump -s` and `pg_dumpall --roles-only --no-role-passwords` work). Run a **full data** `pg_dump` and `mongodump` once as the first real backup test.

```bash
bash scripts/host/prepare-backup-db-users.sh --rotate-passwords   # new passwords for existing identities
bash scripts/host/prepare-backup-db-users.sh --only mongo         # or timescale / influx / mongo,timescale
bash scripts/host/prepare-backup-db-users.sh --rollback --dry-run
bash scripts/host/prepare-backup-db-users.sh --rollback           # drops the Mongo user and the PG role
bash scripts/host/prepare-backup-db-users.sh --rollback --delete-secrets
```

Rollback drops `taaib_backup_ro` in Mongo and Timescale (`REVOKE CONNECT`, `DROP OWNED BY`, `DROP ROLE`). The password files are kept unless `--delete-secrets`.

## How a backup would use the identities (reference, run later by the approved wrapper, not by this script)

```bash
# Timescale (inside the container; password from the root-only file)
docker exec -e PGPASSWORD="$(cat /root/taaib-backup-secrets/timescale-taaib_backup_ro.pass)" timescaledb \
  pg_dump -h 127.0.0.1 -U taaib_backup_ro -d taaib_telemetry -Fc > /var/lib/taaib-backup/staging/timescale.dump
```

Note: `docker exec -e NAME=value` puts the value on the `docker` command line (visible in `ps` for the moment it runs). The real wrapper should use `-e NAME` with the variable exported, as this script does.

Mongo: `mongodump --uri mongodb://taaib_backup_ro@HOST:27017/?authSource=admin` and let mongodump read the password from stdin (omit `--password`), so it does not appear in `ps`.
