# Keycloak Backup & Restore

Backup of the Keycloak realm **TAAIBRealm** (users, clients, secrets) from the
web server. Keycloak runs in dev mode with an embedded **H2** database stored in
the `keycloak_data/` bind mount on the host.

## Files in this folder

| File | What it is | Use for |
|------|------------|---------|
| `keycloak_data-2026-06-26-0630.tar.gz` | Full H2 data dir (1:1 copy) | **Primary** — exact restore |
| `TAAIBRealm-realm.json` | Realm export incl. users + credentials | Portable import (e.g. new server / Postgres) |

Both contain the same realm: 15 users (developer, zayn, gt_user1-5, ...) and
2 clients (`taaib-vcpps`, `taaib-vcpps-public`).

> NOTE: The container runs as UID **1000**. After any restore, the files in
> `keycloak_data/` must be owned by 1000, otherwise H2 becomes read-only and
> login fails with "Internal server error".

---

## Option A — Restore from the tar (recommended, exact 1:1)

Run on the server, in the project root (where `docker-compose.yml` lives):

```bash
# 1. Stop Keycloak
docker compose -f docker-compose.yml -f overrides/webserver/docker-compose.override.yml stop keycloak

# 2. Replace the data dir with the backup
rm -rf keycloak_data
tar xzf /path/to/keycloak_data-2026-06-26-0630.tar.gz      # recreates ./keycloak_data

# 3. Fix ownership (container runs as UID 1000) and remove stale H2 locks
sudo chown -R 1000:1000 keycloak_data
rm -f keycloak_data/h2/*.lock.db

# 4. Start Keycloak
docker compose -f docker-compose.yml -f overrides/webserver/docker-compose.override.yml up -d keycloak

# 5. Verify it can write and is healthy
docker exec keycloak touch /opt/keycloak/data/h2/.write-test && echo OK
docker exec keycloak rm -f /opt/keycloak/data/h2/.write-test
docker logs keycloak --tail 20
```

Then log in at https://client.tiemac.com to confirm.

---

## Option B — Import from the realm JSON (portable)

Use this on a fresh/empty Keycloak, or to move the realm to another backend
(e.g. PostgreSQL). Import must run with the server stopped (no H2 lock conflict).

```bash
# 1. Stop the running Keycloak (frees the H2 lock)
docker compose -f docker-compose.yml -f overrides/webserver/docker-compose.override.yml stop keycloak

# 2. Put the JSON where a one-shot container can read it
mkdir -p keycloak_data/import
cp /path/to/TAAIBRealm-realm.json keycloak_data/import/

# 3. Import with a one-shot container (uses the same image)
docker run --rm \
  -v "$(pwd)/keycloak_data:/opt/keycloak/data:z" \
  quay.io/keycloak/keycloak:26.5.3 \
  import --file /opt/keycloak/data/import/TAAIBRealm-realm.json --override true

# 4. Fix ownership and start
sudo chown -R 1000:1000 keycloak_data
docker compose -f docker-compose.yml -f overrides/webserver/docker-compose.override.yml up -d keycloak
```

NOTE: the import step triggers a ~1-2 min Quarkus build ("Updating the server
image") before it runs — this is normal, just wait for it.

---

## How these backups were made (for reference)

```bash
# tar (full H2) - container must be stopped for a consistent copy:
docker compose ... stop keycloak
tar czf keycloak_data-$(date +%F-%H%M).tar.gz keycloak_data
docker compose ... up -d keycloak

# realm JSON export - run with the container stopped (avoids H2 lock):
docker compose ... stop keycloak
docker run --rm -v "$(pwd)/keycloak_data:/opt/keycloak/data:z" \
  quay.io/keycloak/keycloak:26.5.3 \
  export --dir /opt/keycloak/data/export --realm TAAIBRealm --users realm_file
docker compose ... up -d keycloak
```

## Quick integrity check of the tar

```bash
tar tzf keycloak_data-2026-06-26-0630.tar.gz | head
# should list: keycloak_data/h2/keycloakdb.mv.db
```
