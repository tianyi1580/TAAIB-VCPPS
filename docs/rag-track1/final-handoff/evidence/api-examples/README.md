# API examples

Request and response records captured from the real service routes with synthetic identity, data, ERP and model. They contain no client data and no credentials. They were captured on earlier commits of the release branch (named in each file as `tested_commit`); the routes and response shapes are the same in `main` `954c7b3`.

| File | Content |
|---|---|
| [workbench-plan-execute-replay.json](workbench-plan-execute-replay.json) | `/intelligence/health`; Workbench `status`; dashboard read with `evidenceOnly=true` (KPIs with source, window and time; throughput "No data" for an empty window); `query/plan` for Q093; `query/execute` for Q001, Q037, Q010 and Q099; replay of an own answer (200); a request for another tenant's vCPPS (403) |
| [documents-erp-and-source-failures.json](documents-erp-and-source-failures.json) | Each source unavailable (A, T, D, R, E), approved, revoked and release-revoked ERP-origin documents, ERP audit callback recorded and failed |
| [replay-record.json](replay-record.json) | One complete stored replay record: context, source availability, plan, trace, evidence, gaps and answer |

In the `status` response, `director_bound`, `booster_bound` and the other module flags describe ws-b's own in-process ports, which stay unbound on purpose: ws-b hands plan, execute and replay to the existing modules in ws-c (`execution_bound: true`).
