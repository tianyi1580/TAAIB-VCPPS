# Team local environment (Track 1 Intelligence Layer)

One way for everyone on the team to run the same thing locally: the Intelligence UI and ws-a/b/c/d built from the
client repository's `georgia-tech/production`, with stand-ins for the platform and synthetic data. Same code, same
data, same results on every machine.

**Not the deployed system.** Nothing here talks to Tiemac services except the LLM endpoint, and only if you have the
team's `client-access.md`. The stand-ins and the local settings live in this folder only; they are not part of the
client repository.

## What runs

| Piece | Where it comes from | Local stand-in or data |
|---|---|---|
| UI, ws-a, ws-b, ws-c, ws-d | Client repo, `intelligence/docker-compose.intelligence.yml` | Built from your checkout |
| Sign-in (oauth2-proxy) | `stubs/auth-proxy.conf.template` | Signs every request in as one demo operator of tenant-a |
| Platform API (vcpps-api) | `stubs/platform-stub.conf` | `/vcpps-list` with three lines, `/user-context` for tenant-a |
| Subscription check | `stubs/edge-stub.conf` | Always active |
| Telemetry | `timescale` service in `compose.local.yml` | 7 days of synthetic signals, `seed/seed_telemetry.py` |
| Plant documents | MongoDB from the client repo's `docker-compose.rag-local.yml` | Three synthetic vCPPS, `seed/seed_vcpps.py` |
| Manuals | Same MongoDB, Qdrant, embeddings | Synthetic PDFs from `services/rag-ingest/fixtures/synthetic`, indexed by the real `rag-ingest` |
| LLM | Tiemac endpoint | Read from your `client-access.md` at start; without it, answers show quoted evidence |

The synthetic plant: **Synthetic Line 01** and **Line 02** belong to tenant-a (the demo user); **Line 03** belongs to
tenant-b and must always be refused. Line 01 has five manuals, one of them a scanned PDF that fails on purpose.

Settings that differ from production, on purpose: telemetry counts as fresh for an hour (default 5 minutes), because it
is written once by `refresh`, not streamed; the Workbench evidence limit is 24 KB (default 16 KB), so four-source
questions are not withheld.

## Requirements

- Docker with Compose (Docker Desktop, or Colima on a Mac: `brew install colima docker docker-compose`, then
  `colima start --cpu 4 --memory 8`). About 8 GB of memory and 15 GB of disk for the images.
- `python3` (3.9 or later, standard library only) and `curl`.
- A checkout of the client repository on `georgia-tech/production`.
- Optional: the team's `client-access.md`, for the LLM.

## First run (10-20 minutes)

```bash
cd docs/rag-track1/local-env
./local.sh setup
```

The first `setup` writes `local-env/.env` from `env.example`. Check the two paths in it (`TAAIB_REPO`,
`CLIENT_ACCESS_MD`); if one was wrong, fix it and run `./local.sh setup` again. Setup then starts the stores, writes the
synthetic plant, indexes the manuals, builds and starts the services, writes telemetry and asks one test question. It
ends with `HTTP 200` and the URL.

Open http://127.0.0.1:8088/intelligence/ → **Select plant** Synthetic Line 01 (demo) → **Open Dashboard** → wait 30 s.

## Every day

| Command | What it does |
|---|---|
| `./local.sh up` | Start everything. After pulling new code: `./local.sh up --build` |
| `./local.sh refresh` | Fresh telemetry and a new saved run. **Run within the hour before a demo**: older telemetry is reported as stale |
| `./local.sh ask "question" [line-01\|line-02\|line-03]` | Ask the Workbench from the terminal |
| `./local.sh status` / `./local.sh logs ws-c` | Containers and logs |
| `./local.sh down` | Stop (data kept) |
| `./local.sh reset` | Delete all local data of this environment (asks first) |

## Checks that should pass on every machine

```bash
./local.sh ask "What is the correct startup procedure for the selected packaging line?" line-01
```

Sources A and R; cites Line 01's operating manual, page 1 ("CartonFox 100 belongs only to Amber Carton Line").

```bash
./local.sh ask "What is the correct startup procedure for the selected packaging line?" line-02
```

Cites Line 02's own manual ("COBALT-READY").

```bash
./local.sh ask "What is the correct startup procedure for the selected packaging line?" line-03
```

HTTP 403 `CONTEXT_UNAUTHORIZED`: Line 03 belongs to another tenant.

In the UI, after **Open Dashboard** and 30 seconds: Overview shows "Provenance: Runtime-trained baseline (unvalidated)"
and "Anomaly model unavailable"; in the Workbench, *Why is throughput down on this vCPPS compared with the prior window?*
selects A, T and D, and the D tile reads RETURNED. Ask D questions from the UI: from the terminal D returns nothing,
because D reads the dashboard output that Open Dashboard creates.

## When something is wrong

| Symptom | Cause and fix |
|---|---|
| `no .env yet` | Run `./local.sh setup` |
| `Docker is not running` | `colima start` or open Docker Desktop |
| Port 8088, 27017, 6333 or 8080 in use | Another copy is running: `docker ps`; stop it, or set `LOCAL_PORT` in `.env` (the store ports are fixed by the client repo's compose file) |
| Answers say `LLM_UNAVAILABLE` | No LLM settings, or the Tiemac endpoint is down. Everything else still works |
| Telemetry answers withheld as stale | Run `./local.sh refresh` |
| A D question is withheld (`SOURCE_NO_DATA`) | Click **Open Dashboard** and wait 30 seconds; ask from the UI |
| A Python image fails with "content digest not found" | `docker pull python:3.11-slim`, then `./local.sh up --build` |

## Credentials

Nothing secret is stored here. The LLM token is read from `client-access.md` into the process environment when the
services start. `.env` (paths and a random local database password) and `.generated/` (the stand-in's config) are
created on your machine and ignored by git. The demo sign-in token is unsigned and carries only synthetic claims.
