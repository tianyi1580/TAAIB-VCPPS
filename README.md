# BaSyx TAAIB Setup

## 3-server deployment (with overrides)

- Database server:
```bash
docker compose -f docker-compose.yml -f overrides/database/docker-compose.override.yml up -d mongo mongo-express influxdb oauth2-proxy oauth2-influxdb nginxdb spark-worker mistral
```

Pre-checks on Database server (`.83`) before deploy:

```bash
ls -l /opt/ai/models/model.gguf
docker info | rg -i "Runtimes|nvidia"
```

`spark-worker1` connects to:
`spark://45.17.104.88:7077`

- Application server (includes LLM/Spark):
```bash
docker network inspect taaib-vcpps_default >/dev/null 2>&1 || docker network create taaib-vcpps_default
docker compose -f docker-compose.yml -f overrides/application/docker-compose.override.yml up -d nginxapp mosquitto grafana streamsheets nodered oauth2-nodered oauth2-streamsheets spark-master spark-api oauth2-llm oauth2-spark-master
```

- Web server:
```bash
docker compose -f docker-compose.yml -f overrides/webserver/docker-compose.override.yml up -d keycloak aas-env aas-registry sm-registry aas-web-ui databridge telegraf dashboard server oauth2-aas intelligence oauth2-intelligence vcpps-api oauth2-vcpps
```

## Access the containers

- LLM API: `https://llm-api.tiemac.com/health`, `https://llm-api.tiemac.com/v1/chat/completions`
- LLM UI (OIDC): `https://llm-ui.tiemac.com`
- Spark Master UI (OIDC): `https://spark-master.tiemac.com`
- Mongo Express (OIDC): `https://mongo.tiemac.com`
- InfluxDB (OIDC): `https://influxdb.tiemac.com`
- Node-RED: `https://nodered.tiemac.com` — **flow editor** (`/`) Super Admin only; tenant apps `/preprocessing`, `/dashboard`, `/plc-logic` bypass editor gate (see [repo-context-and-operations.md](repo-context-and-operations.md) → Node-RED access)
- Streamsheets (OIDC): `https://streamsheets.tiemac.com`
- AAS UI (OIDC): `https://aas.tiemac.com`
- Intelligence (OIDC): `https://intelligence.tiemac.com`
- vCPPS API gateway (OIDC): `https://api.tiemac.com`

## Spark firewall (manual, concise)

Open `4040/tcp` and `4041/tcp` on the server where `spark-api` runs, only from Spark worker IPs.

### UFW example
```bash
ufw allow proto tcp from <WORKER_IP_1> to any port 4040
ufw allow proto tcp from <WORKER_IP_1> to any port 4041
ufw allow proto tcp from <WORKER_IP_2> to any port 4040
ufw allow proto tcp from <WORKER_IP_2> to any port 4041
```

### firewalld example
```bash
firewall-cmd --permanent --add-rich-rule='rule family=ipv4 source address=<WORKER_IP_1>/32 port protocol=tcp port=4040 accept'
firewall-cmd --permanent --add-rich-rule='rule family=ipv4 source address=<WORKER_IP_1>/32 port protocol=tcp port=4041 accept'
firewall-cmd --permanent --add-rich-rule='rule family=ipv4 source address=<WORKER_IP_2>/32 port protocol=tcp port=4040 accept'
firewall-cmd --permanent --add-rich-rule='rule family=ipv4 source address=<WORKER_IP_2>/32 port protocol=tcp port=4041 accept'
firewall-cmd --reload
```

## TimescaleDB data volume

`timescale/timescaledb-ha:pg16` defaults to `PGDATA=/home/postgres/pgdata/data` (container writable layer). Compose sets `PGDATA=/var/lib/postgresql/data` so the named volume `timescaledb_data` persists the cluster (postgres UID `1000`).

Before the first `docker compose up` that applies this change, on the Database VM:

```
bash scripts/timescaledb-migrate-pgdata-volume.sh
```

`deploy-database` runs this automatically (fail-closed, idempotent). Do **not** recreate `timescaledb` until live PGDATA has been copied onto the volume — a bare compose up would start an empty cluster and drop tenant schemas. Logical + physical backups are written outside the GitLab checkout (so `git clean` cannot delete them). The script uses the first writable path among `$TIMESCALE_BACKUP_ROOT` (or `$BACKUP_ROOT`), `/var/backups/taaib-timescaledb`, `/srv/gitlab-runner/backups/taaib-timescaledb` (preferred default on the Database runner; `builds/` is already writable under `/srv/gitlab-runner`), and `$HOME/taaib-timescaledb-backups`, and exits if none can be created. It also checks free disk space (dump + physical copy, plus the volume copy when they share a filesystem) and refuses if there is not enough room. If a previous run left files on the named volume without a migration marker, and the live cluster is still in the container layer (valid `PG_VERSION`), the script treats the volume as leftover (not live data), wipes it, and re-copies. The copy is streamed with `docker cp` into a helper that has only the named volume mounted (no host bind mounts — the runner backup dir is not readable inside helpers under userns/rootless-like Docker). File count and size are verified against a stream inventory before the marker is written. The authoritative marker lives on the volume (`.taaib-pgdata-migrated`); a copy is also written under the backup root. If the script fails after stopping `timescaledb`, it starts the existing container again so the database comes back from the container layer; do not `compose up` timescaledb in that case. Init SQL under `timescaledb/init/` runs only when PGDATA is empty (no `PG_VERSION`).

## TimescaleDB firewall allowlist (TCP `6543`)

**Where:** only on **Database VM** (`45.17.104.83`) — host that publishes `timescaledb` `6543:5432`.  
Do **not** set these rules on WebServer/Keycloak/App hosts; that does not close Timescale.  
Do **not** put this in `docker-compose` / bind `127.0.0.1:6543` — App (.82) and Web (.90) must reach the published port.

### Tracked allowlist (prod)

| Source IP | Role | Needs `6543`? | Why |
|---|---|---|---|
| `45.17.104.82` | Application (Node-RED, Grafana) | **yes** | dual-write + Grafana Postgres DS |
| `45.17.104.90` | WebServer (dashboard `server`, intelligence-ws-a) | **yes** | Telemetry Console SQL, schema/DS provision, Intelligence telemetry |
| `45.17.104.83` | Database | n/a | Timescale listens here (docker network uses `timescaledb:5432` internally) |
| public / your laptop | — | **no** | browser never talks to 6543; UI goes via WebServer |

Telemetry Console / Dashboard Timescale tab: **Browser → `.90` → `.83:6543`**. Allowing `.90` keeps that working.

### Why `iptables -t raw` (not INPUT / DOCKER-USER `--dport 6543`)

Docker publishes `0.0.0.0:6543` via **DNAT** (`6543 → <container>:5432`). After DNAT the packet’s dest port is **5432**, so:

- firewalld / nft **INPUT** rules on `6543` see **0 packets** (traffic goes **FORWARD**, not INPUT)
- `DOCKER-USER --dport 6543` also sees **0 packets** (port already rewritten)

Lock must happen in **`raw PREROUTING` before DNAT**, while `--dport 6543` still matches. Script: `scripts/timescale-6543-allowlist.sh`.

### Install + persist on Database VM (openSUSE)

From the repo checkout on `.83` (or copy the two files):

```bash
# Confirm you are on Database (.83):
hostname -I | tr ' ' '\n' | grep 45.17.104.83
ss -lntp | grep 6543

sudo install -m 755 scripts/timescale-6543-allowlist.sh /usr/local/sbin/taaib-timescale-6543-allowlist.sh
sudo install -m 644 scripts/taaib-timescale-6543-allowlist.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now taaib-timescale-6543-allowlist.service

# Show chain (expect ALLOW .82/.90 then DROP; counters move on traffic):
sudo iptables -t raw -L TAAIB-TS-6543 -n -v --line-numbers
# or: sudo iptables-legacy -t raw -L TAAIB-TS-6543 -n -v --line-numbers
```

**One-shot without systemd** (same effect, lost on reboot until re-run):

```bash
sudo /usr/local/sbin/taaib-timescale-6543-allowlist.sh
# or from repo: sudo bash scripts/timescale-6543-allowlist.sh
```

**After `docker compose up -d` / Docker restart** on `.83`, re-apply (Docker may rewrite iptables):

```bash
sudo systemctl start taaib-timescale-6543-allowlist.service
```

GitLab job **`deploy-database`** does this automatically after Timescale is healthy (falls back to the script, or prints WARN if not installed yet).

Optional allowlist override: `sudo ALLOW_IPS="45.17.104.82 45.17.104.90" /usr/local/sbin/taaib-timescale-6543-allowlist.sh`

### Verify (safe order)

```bash
# From Application (.82) and WebServer (.90) — must succeed:
nc -zv 45.17.104.83 6543

# From your laptop / public — must fail:
# Test-NetConnection 45.17.104.83 -Port 6543   → TcpTestSucceeded=False

# On .83, DROP/ACCEPT counters should increase:
sudo iptables -t raw -L TAAIB-TS-6543 -n -v

# Smoke (must still work):
# - Dashboard → TimescaleDB console → SELECT 1 / list tables
# - Grafana tenant Overview panels
# - Node-RED Format Timescale insert logs
# - docker exec intelligence-ws-a python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/ready').read().decode())"
#   → telemetry_backend: timescale
```

firewalld rich-rules / `DOCKER-USER --dport 6543` are **not** sufficient on this stack (DNAT). Prefer the script above.

### Temporary local development access (Read-Only student role + open `6543`)

When developers need direct read-only access from local machines (e.g. Intelligence Layer local testing), you can temporarily pause the `raw PREROUTING` allowlist on `.83` and use a read-only PostgreSQL role (`taaib_students_ro` with `pg_read_all_data`):

```bash
# 1. Temporarily open port 6543 on .83:
sudo systemctl disable --now taaib-timescale-6543-allowlist.service
sudo iptables -t raw -F TAAIB-TS-6543 2>/dev/null || true
sudo iptables-legacy -t raw -F TAAIB-TS-6543 2>/dev/null || true

# 2. Create/update read-only role (SELECT across all taaib_tenant_* schemas, no write/DDL):
docker exec -i timescaledb psql -U taaib_admin -d taaib_telemetry << 'EOF'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'taaib_students_ro') THEN
    CREATE ROLE taaib_students_ro WITH LOGIN PASSWORD '<STRONG_PASSWORD>' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE taaib_students_ro WITH LOGIN PASSWORD '<STRONG_PASSWORD>';
  END IF;
END
$$;
GRANT CONNECT ON DATABASE taaib_telemetry TO taaib_students_ro;
GRANT pg_read_all_data TO taaib_students_ro;
EOF

# 3. Re-enable lockdown once local dev phase is complete (see docu/OPEN_POINTS.md → T1-temp):
sudo systemctl enable --now taaib-timescale-6543-allowlist.service
sudo /usr/local/sbin/taaib-timescale-6543-allowlist.sh
```
*(While **T1-temp** is open, `deploy-database` in `.gitlab-ci.yml` skips re-applying the allowlist so a `main` push does not close `6543` again. Uncomment that CI step when restoring lockdown.)*
