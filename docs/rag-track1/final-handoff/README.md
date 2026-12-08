# TAAIB-vCPPS Track 1: Final Handoff Package

Georgia Tech Team 6347 · Five-Source Workbench for the Intelligence Layer · prepared 7 December 2026, updated 8 December 2026

The Five-Source Workbench is in `main` and running in production. Marek merged MR !71 on 7 December 2026 (merge commit `954c7b3`), and pipeline 3162924324 tested it and deployed it to the platform. On 8 December Tiemac added two platform fixes on top (MR !73, release label at deploy; MR !74, gateway routing after redeploys); `main` `adfca2b` now runs with the same Workbench code and the same test results. This package holds the six items the Phase 2 Kickoff guide asks back at the end of Track 1 (p.81), written to the memo outline of p.79 and the acceptance criteria of p.80.

## Release

| Item | Value |
|---|---|
| Repository | [tiemac1/TAAIB-vCPPS](https://gitlab.com/tiemac1/TAAIB-vCPPS), branch `main` |
| Release commit | `954c7b3` (merge of [MR !71](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/merge_requests/71), squash commit `dff163d`). Its tree is identical to `georgia-tech/production` at `2545d7b`. |
| Tests and deployment | [Pipeline 3162924324](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/pipelines/3162924324), 7 Dec 2026: 5 test jobs, then `deploy-webserver`, `deploy-application` and `deploy-database` passed (`deploy-database` on a retry). |
| Running now | `main` `adfca2b`, deployed by [pipeline 3168468934](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/pipelines/3168468934) on 8 Dec 2026: the release above plus Tiemac's [MR !73](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/merge_requests/73) and [MR !74](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/merge_requests/74), which change deployment and the gateway only. Same test results; the deploy's gateway check passed. |
| Running at | https://intelligence.tiemac.com/intelligence/, tab **Five-Source Workbench** (Keycloak sign-in) |
| Release label | Set at every deploy since 8 Dec (MR !73): `track1-<UTC commit date>-<short commit>`. `/intelligence/health` reports it; the current deploy's label is `track1-2026.12.08-adfca2be` (deploy log). A fixed label can be pinned with `TAAIB_RELEASE_VERSION` in the server `.env`. |
| Rollback | `git revert -m 1 954c7b3` on `main`; the next pipeline redeploys the previous code. On `adfca2b` the revert applies without conflicts and keeps MR !73 and !74 (tested 8 Dec). The merge added no data store, so no data is restored. |

## What is in this package

| Kickoff p.81 item | File | What it holds |
|---|---|---|
| 1. Running and deployed code | This page, [Release](#release) | Commit, pipeline, URL, rollback |
| 2. Implementation memo | [IMPLEMENTATION_MEMO.md](IMPLEMENTATION_MEMO.md) | Architecture touched with a diagram, changed files, why the changes are safe, assumptions, risks, deployment and rollback |
| 3. Test evidence | [ACCEPTANCE_EVIDENCE.md](ACCEPTANCE_EVIDENCE.md) and [evidence/](evidence/) | Evidence for each of the 8 acceptance criteria (p.80), the Seed definition of done, test results |
| 4. Known limitations | [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) | Open items and what each one needs, next steps with a suggested owner, decision register |
| 5. Demo path | [DEMO_PATH.md](DEMO_PATH.md) | Step-by-step walkthrough of selected-vCPPS isolation, on the platform and on a local stack |
| 6. Developer notes | [DEVELOPER_NOTES.md](DEVELOPER_NOTES.md) | Code map, configuration, build and test, how to continue |

The documentation items of p.125 are covered as follows: architecture diagram in the memo (§1); build guide in the developer notes (§3); test report in the acceptance evidence; runbooks in the repository ([OPERATIONS.md](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/954c7b34ad44692dcfd3665b9a3f43d5d2608da7/services/five-source-workbench/docs/OPERATIONS.md) and the [deployment and rollback checklist](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/954c7b34ad44692dcfd3665b9a3f43d5d2608da7/scripts/track1-review/dep01-deployment-and-rollback-checklist.md)); decision register in the known limitations (§3). Infrastructure evidence (p.125 item 2) is not part of Track 1.

## Evidence files

All evidence was produced with synthetic plant data and synthetic manuals; it contains no client data and no credentials.

| File | Content |
|---|---|
| [evidence/ingestion-report.md](evidence/ingestion-report.md) | Documents ingested per vCPPS, the failed scanned PDF, chunk metadata |
| [evidence/retrieval-quality-report.md](evidence/retrieval-quality-report.md) | 20 document questions and 5 out-of-scope questions, per top-k and score floor |
| [evidence/question-matrix-report.md](evidence/question-matrix-report.md) | Your 100-question list: source selection and execution results |
| [evidence/isolation-and-failure-report.md](evidence/isolation-and-failure-report.md) | Cross-vCPPS leakage tests and source-failure permutations |
| [evidence/screenshots/](evidence/screenshots/) | Each source in the unavailable state, document approval and withdrawal, ERP audit states, mobile view |
| [evidence/api-examples/](evidence/api-examples/) | Request and response examples: status, plan, execute, replay, cross-tenant 403, documents |
| [evidence/security-notes.md](evidence/security-notes.md) | Secret scan, dependency audits, licence inventory, read-only boundary, access checks |
| [evidence/production-check-2026-12-07.md](evidence/production-check-2026-12-07.md) | Health and readiness of the deployed release on 7 Dec; redeploy with the release label on 8 Dec |

## Access

- **Code, runbooks and CI evidence** are in Tiemac's GitLab repository above. The team pushed as `Georgia_Tech_Team_6347`.
- **Platform UI.** A user needs a platform account created on client.tiemac.com and approved in Tiemac's admin panel; the Intelligence UI's subscription check then lets the account in.
- **This package** is the copy of record for the handoff.
- **No credentials** are in this package or in the handoff email. ERP keys, document API keys and LLM tokens stay in Tiemac's own stores; the developer notes name the settings that need them.

## Team 6347

| Member | Main areas |
|---|---|
| Bohan Zhang | Document ingestion and search, Workbench documents and approval, replay and ERP audit status, branch sync and merge, handoff |
| Keyang (Niki) Lyu | ERP Source 5 adapter and document governance, isolation and source-failure tests, operations runbook |
| Tianyi Ma | Seed integration, source selection and answer path, Descriptive AI and throughput KPI, CI and security, 100-question matrix |
| Usman Rashid | Scoped document retrieval, live document source from the platform |
