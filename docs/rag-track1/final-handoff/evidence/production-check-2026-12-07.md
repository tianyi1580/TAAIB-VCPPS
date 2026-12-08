# Production check, 7 December 2026 (updated 8 December)

Georgia Tech Team 6347 · release `main` `954c7b3` · checked in a signed-in browser after pipeline 3162924324

The deployed services are up and ready. The Intelligence UI itself was not reachable with our account: the platform's subscription check answers "Forbidden". The UI walkthrough and the smoke checklist wait for an account with access.

| Check | Result |
|---|---|
| Pipeline 3162924324 | Passed: 5 test jobs, `deploy-webserver` (intelligence, ws-a, ws-a-run-compute-worker, ws-b, ws-c, ws-d-rag rebuilt and recreated, healthy; the platform `server` container was recreated too, code unchanged), `deploy-application`, `deploy-database` (passed on a retry after a runner file-permission error in the existing database token script) |
| `GET /intelligence/health` | `status: ok`; `release_version: "unreleased"` (no release label set) |
| `GET /intelligence/ready` | `ready`; mode strict; gateway identity headers trusted; no missing live configuration; telemetry on TimescaleDB; peers ws-b and ws-c ready (HTTP 200); LLM endpoint ok |
| `GET /intelligence/` (UI) | Plain-text "Forbidden" from the gateway's subscription check for our account and tenant; asked Marek to enable access or name a test account |
| Signed out | Every `/intelligence/` path, including health, redirects to the Keycloak sign-in |

## Update, 8 December 2026

Tiemac merged MR !73 (release label at deploy) and MR !74 (gateway routing after redeploys) into `main`. Not re-checked in a browser by us; the results below are from the GitLab pipeline log and from Marek.

| Check | Result |
|---|---|
| [Pipeline 3168468934](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/pipelines/3168468934), `main` `adfca2b` | Passed: 5 test jobs with the same results as on 7 Dec; `deploy-webserver` recreated `intelligence`, `ws-a`, `ws-a-run-compute-worker`, `ws-b` and `ws-c` (ws-a, ws-b and ws-c reported healthy); `deploy-application` and `deploy-database` passed |
| Gateway check after the deploy | HTTP 200 from `/intelligence/health`, `/intelligence/ready`, ws-b `/ready` and ws-c `/ready` on the first attempt |
| Release label | Deploy log: `track1-2026.12.08-adfca2be`, derived from the commit; Marek confirmed that `/intelligence/health` now reports the label on every deploy |
| UI access | Platform accounts are created on client.tiemac.com and approved in Tiemac's admin panel (Marek); a team account was approved on 8 Dec |
| Replay records | Records made before this redeploy are gone, as expected while replay is kept in service memory |

To repeat after access is granted: the platform smoke checklist in [ACCEPTANCE_EVIDENCE.md](../ACCEPTANCE_EVIDENCE.md) §3 and Part A of the [demo path](../DEMO_PATH.md).
