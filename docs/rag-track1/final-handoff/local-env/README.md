# Local environment (Track 1 Intelligence Layer)

Runs the Intelligence UI and ws-a, ws-b, ws-c and ws-d built from your checkout of `tiemac1/TAAIB-vCPPS`, with stand-ins for the platform and synthetic data, so that every developer gets the same results. With documents on, all four sources A, T, D and R work; ERP stays off.

**Not the deployed system.** Nothing here talks to Tiemac services except the LLM endpoint, and only if you export its settings. The stand-ins and local settings live in this folder; they are not part of the client repository.

## What runs

| Piece | Where it comes from | Local stand-in or data |
|---|---|---|
| UI, ws-a, ws-b, ws-c, ws-d | Client repo, `intelligence/docker-compose.intelligence.yml` | Built from your checkout |
| Sign-in (oauth2-proxy) | `stubs/auth-proxy.conf.template` | Signs every request in as one demo operator of tenant-a |
| Platform API (vcpps-api) | `stubs/platform-stub.conf` | `/vcpps-list` with three lines, `/user-context` for tenant-a |
| Subscription check | `stubs/edge-stub.conf` | Always active |
| Telemetry | `timescale` service in `compose.local.yml` | 7 days of synthetic signals, `seed/seed_telemetry.py` |
| Plant documents | MongoDB from the client repo's `intelligence/docker-compose.rag-local.yml` | Three synthetic vCPPS, `seed/seed_vcpps.py` |
| Manuals | Same MongoDB, Qdrant, embeddings | Synthetic PDFs from `services/rag-ingest/fixtures/synthetic`, indexed by the real `rag-ingest` |
| LLM | Tiemac endpoint | From `LLM_API_URL` and `LLM_API_TOKEN` in your shell; without them, answers show quoted evidence |

The synthetic plant: **Synthetic Line 01** and **Line 02** belong to tenant-a (the demo user); **Line 03** belongs to tenant-b and must always be refused. Line 01 has five manuals, one of them a scanned PDF that fails on purpose.

Settings that differ from production, on purpose: document search is on (`RAG_REPOSITORY=qdrant`); the ws-b startup switches are on; telemetry counts as fresh for an hour (default 5 minutes), because `refresh` writes it once instead of streaming it.

## Two modes

| Mode | Start with | ws-b, ws-c, ws-d-rag get | Use it for |
|---|---|---|---|
| Local settings (default) | `./local.sh up` | The settings above: document search on | All four sources; [demo path](../DEMO_PATH.md) Part B |
| Production settings | `./local.sh up --production-settings` | Exactly the environment that the root `docker-compose.yml` of `main` gives them on the web server ([compose.production-settings.yml](compose.production-settings.yml)): document search off, ws-b startup switches off, default evidence budgets | Seeing what the platform does, without a platform account; [demo path](../DEMO_PATH.md) Part A. Questions that need R or E are withheld, as on the platform |

Switching takes about 15 seconds in either direction and keeps all data. `./local.sh status` prints the current mode. In both modes the platform, sign-in and data are the local stand-ins described above; ws-a keeps the local settings (its readiness check is not in strict mode).

## Requirements

- Docker with Compose 2.24 or later (Docker Desktop, or Colima on a Mac: `brew install colima docker docker-compose`, then `colima start --cpu 4 --memory 8`). About 8 GB of memory and 15 GB of disk for the images.
- `python3` (3.9 or later, standard library only) and `curl`.
- A checkout of `tiemac1/TAAIB-vCPPS` on `main`.
- Optional, for composed answers: the LLM chat-completions URL and a token, from Tiemac's secret store.

## First run (10 to 20 minutes)

```bash
cd local-env
export LLM_API_URL='<chat completions URL>' LLM_API_TOKEN='<token>'   # optional
./local.sh setup
```

The first `setup` writes `local-env/.env` from `env.example`. Check `TAAIB_REPO` in it; if it was wrong, fix it and run `./local.sh setup` again. Setup then starts the stores, writes the synthetic plant, indexes the manuals, builds and starts the services, writes telemetry and asks one test question. It ends with `HTTP 200` and the URL.

Open http://127.0.0.1:8088/intelligence/ → **Select plant** Synthetic Line 01 (demo) → **Open Dashboard** → wait 30 s.

## Every day

| Command | What it does |
|---|---|
| `./local.sh up` | Start everything. After pulling new code: `./local.sh up --build` |
| `./local.sh up --production-settings` | Start with the platform's settings for ws-b, ws-c and ws-d-rag (see [Two modes](#two-modes)) |
| `./local.sh refresh` | Fresh telemetry and a new saved run. **Run within the hour before a demo**: older telemetry is reported as stale |
| `./local.sh check` | Pre-flight check for the current mode, PASS / WARN / FAIL per item (about a minute). Run it after `refresh` |
| `./local.sh ask "question" [line-01\|line-02\|line-03]` | Ask the Workbench from the terminal |
| `./local.sh status` / `./local.sh logs ws-c` | Containers and logs |
| `./local.sh down` | Stop (data kept) |
| `./local.sh reset` | Delete all local data of this environment (asks first) |

## Checks that should pass on every machine

`./local.sh check` runs the whole set below and more: pages and health, source tiles, the documents panel, the dashboard run, four Workbench questions, cross-tenant refusals and replay. It expects documents to be answered in local settings and withheld in production settings. It ends with `Result: N passed, 0 warnings, 0 failed`.

The single checks by hand:

```bash
./local.sh ask "What is the correct startup procedure for the selected packaging line?" line-01
```

Sources A and R; cites Line 01's operating manual, page 1 (checklist word AMBER-READY). Gap `R_CORPUS_INCOMPLETE`: the scanned PDF of Line 01 is not indexed.

```bash
./local.sh ask "What is the correct startup procedure for the selected packaging line?" line-02
```

Cites Line 02's own manual (COBALT-READY), never Line 01's.

```bash
./local.sh ask "What is the correct startup procedure for the selected packaging line?" line-03
```

HTTP 403 `CONTEXT_UNAUTHORIZED`: Line 03 belongs to another tenant.

Checked on 8 Dec 2026 from scratch: a fresh clone of `main` (`954c7b3`), this folder, `./local.sh setup` with empty Docker volumes (6.5 minutes on a 4-CPU Colima VM, with the Python and Node base images already downloaded), then `./local.sh check` in both modes: 15 of 15 passed with local settings, 14 of 14 with production settings. The Workbench steps of the demo path were also run in the browser in both modes.

In the UI, after **Open Dashboard** and 30 seconds: Overview shows "Provenance: Runtime-trained baseline (unvalidated)" and "Anomaly model unavailable"; in the Workbench, *Why is throughput down on this vCPPS compared with the prior window?* selects A, T and D, and the D tile reads RETURNED. Ask D questions from the UI: from the terminal D returns nothing, because D reads the dashboard output that Open Dashboard creates.

## When something is wrong

| Symptom | Cause and fix |
|---|---|
| `no .env yet` | Run `./local.sh setup` |
| `Docker is not running` | `colima start` or open Docker Desktop |
| Port 8088, 27017, 6333 or 8080 in use | Another copy is running: `docker ps`; stop it, or set `LOCAL_PORT` in `.env` (the store ports are fixed by the client repo's compose file) |
| Answers say `LLM_UNAVAILABLE` | `LLM_API_URL` / `LLM_API_TOKEN` not exported, or the endpoint is down. Everything else still works |
| An answer returns HTTP 500 right after start | Usually a wrong LLM token; check the ws-c log with `./local.sh logs ws-c` |
| An answer is withheld with only the gap `R_NO_MATCH`, after 2 to 3 seconds, though R was not selected | The model replied `NOT_COVERED` (see [Known limitations](../KNOWN_LIMITATIONS.md) #13): it does this mostly when the question assumes something the evidence contradicts, for example *Why is throughput down…?* while Descriptive AI reports a stable trend. Ask again. `check` retries once and reports WARN |
| HTTP 502 right after switching modes | `up` reloads the proxies; run `./local.sh up` (or `up --production-settings`) once more |
| Telemetry answers withheld as stale | Run `./local.sh refresh` |
| A D question is withheld (`SOURCE_NO_DATA`) | Click **Open Dashboard** and wait 30 seconds; ask from the UI |
| Builds fail with "no space left on device" | Docker's disk is full: `docker system prune` (removes unused images), or give Colima more disk |
| A Python image fails with "content digest not found" | `docker pull python:3.11-slim`, then `./local.sh up --build` |

## Credentials

Nothing secret is stored here. The LLM settings are read from your shell when the services start. `.env` (paths and a random local database password) and `.generated/` (the stand-in's config) are created on your machine and ignored by git. The demo sign-in token is unsigned and carries only synthetic claims.
