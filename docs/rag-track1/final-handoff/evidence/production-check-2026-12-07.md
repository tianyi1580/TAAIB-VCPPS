# Production check, 7 December 2026

Georgia Tech Team 6347 · release `main` `954c7b3` · checked in a signed-in browser after pipeline 3162924324

The deployed services are up and ready. The Intelligence UI itself was not reachable with our account: the platform's subscription check answers "Forbidden". The UI walkthrough and the smoke checklist wait for an account with access.

| Check | Result |
|---|---|
| Pipeline 3162924324 | Passed: 5 test jobs, `deploy-webserver` (intelligence, ws-a, ws-a-run-compute-worker, ws-b, ws-c, ws-d-rag rebuilt and recreated, healthy; the platform `server` container was recreated too, code unchanged), `deploy-application`, `deploy-database` (passed on a retry after a runner file-permission error in the existing database token script) |
| `GET /intelligence/health` | `status: ok`; `release_version: "unreleased"` (no release label set) |
| `GET /intelligence/ready` | `ready`; mode strict; gateway identity headers trusted; no missing live configuration; telemetry on TimescaleDB; peers ws-b and ws-c ready (HTTP 200); LLM endpoint ok |
| `GET /intelligence/` (UI) | Plain-text "Forbidden" from the gateway's subscription check for our account and tenant; asked Marek to enable access or name a test account |
| Signed out | Every `/intelligence/` path, including health, redirects to the Keycloak sign-in |

To repeat after access is granted: the platform smoke checklist in [ACCEPTANCE_EVIDENCE.md](../ACCEPTANCE_EVIDENCE.md) §3 and Part A of the [demo path](../DEMO_PATH.md).
