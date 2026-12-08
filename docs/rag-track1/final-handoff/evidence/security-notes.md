# Security notes

Georgia Tech Team 6347 · release `main` `954c7b3`

The release adds no write path to plant, PLC or ERP business data, keeps every Workbench call behind the user's session and vCPPS membership, and ships with a clean secret scan of application code and zero known vulnerabilities in the runtime dependencies we changed.

| Area | Result | Notes |
|---|---|---|
| Secret scan of application code (`scripts/security_scan.py`, CI job) | 0 findings | Covers `backend/`, `services/`, `frontend/src/`, `pipelines/`, `scripts/`, `intelligence/` and `.gitlab-ci.yml`. Our application code reads the LLM token from the environment; the compose literal is in the next row. |
| Existing platform compose files (`--include-compose`) | 39 matches, pre-existing | Credential literals in the root compose and its local override, outside Track 1 and not changed by this merge. They include the LLM token that the root compose passes to ws-a and ws-c, so the deployed Workbench uses a token that is visible in the repository. Values are never copied into reports. The platform owner should move them to secret variables and rotate them. |
| Python dependencies of ws-d and embeddings (`pip-audit`) | 0 known vulnerabilities | Upgraded from 26 findings (FastAPI, Starlette, AnyIO, PyMongo, python-dotenv, pandas, httpx). |
| Frontend runtime dependencies (`npm audit --omit=dev`, CI job) | 0 vulnerabilities | Five advisories remain in development tooling (Vite, esbuild, vue-tsc); they need major upgrades and do not ship in the UI image. |
| Licence inventory (`scripts/track1-review/inventory_licenses.py`, CI test) | 49 of 49 components with a declared licence, 0 unknown | MIT, BSD-3-Clause, Apache-2.0; LGPL-3.0-or-later for `psycopg2-binary`; MIT for the embedding model. Full list: `scripts/track1-review/license-inventory.csv`. |
| Read-only evidence plane | Confirmed | The source-binding factory rejects PUT, PATCH and DELETE. The only writes are the Tenant Admin's document approval through the platform API (as the signed-in user) and ERP audit and usage callbacks (ERP off). |
| Identity and tenancy | Always on | Every Workbench call resolves the session with ws-a and checks vCPPS membership; the browser's actor value is ignored; other tenants get 403. Private `/internal/workbench/*` routes are not routed by the gateway and require verified identity. |
| Credentials in sources | Rejected | Static source headers that look like credentials are refused; source credentials are injected at request time and never stored in evidence, trace, replay or the UI. |
| TLS | Verified | Source and LLM calls verify certificates; a TLS failure is not retried insecurely. |
| Optional startup switches | Unset in production (Marek, 7 Dec) | With `TAAIB_WORKBENCH_ENVIRONMENT=production`, ws-b refuses to start unless host identity, context authorizer and TLS verification are explicitly on. |
| Data at rest | No new store | Replay and evidence handles in service memory only (24 hours). |
