# Sprint 1 Local Validation Follow-up

25 October 2026. Tested platform commit `56706b7`, followed by a compatible update to `frontend/package-lock.json` that remains uncommitted. This is local evidence for the Sprint 1 review, not a hosted CI result or client deployment acceptance. The earlier implementation and review history remain in [closeout-status.md](closeout-status.md).

## Functional checks

| Check | Result | Environment and limits |
|---|---|---|
| All Seed tests plus actual ws-b factory/router tests | 112 passed | Isolated Python environment; host session/directory transport is mocked in authorization tests |
| Existing backend tests | 76 passed | Current source mounted read-only in the cached ws-a image; external networking disabled |
| Fixture question matrix | 100/100 passed, no waivers | Seed simulator, plan-only; does not establish the existing Director's integration or live execute coverage |
| Fixture failure permutations | 7/7 passed | Deterministic simulator scenarios; not outages of client services |
| Ingestion test suite | 67 passed, no skips | Current source mounted read-only in the local ingest image; includes real OpenDataLoader and `RAG_E2E=1` against local MongoDB, Qdrant and embeddings |
| Embeddings test suite | 4 passed | Actual service module with a fake encoder for API-contract assertions; real model ingestion was verified separately in the earlier evidence |
| Legacy response goldens | 12 matched | Offline synthetic requests; optional Seed mount intentionally omitted |
| Frontend tests after lockfile refresh | 15 passed | Clean install from the updated lockfile; includes readiness reload and late-request checks |
| Frontend type check and production build after lockfile refresh | Passed | Generated dist output restored to its pre-build state |
| Seed release security/hygiene script | Passed, 130 files scanned | Limited to the vendored Seed directory; not a repository-wide secret or dependency scan |

The real-service ingestion lifecycle test creates and removes only its own uniquely named test database and collection. The retained three-vCPPS review stores from the earlier run were not removed.

Together, the five test suites above contain 274 passing tests. The matrix, failure permutations and legacy goldens are reported separately. The planned `services/ws-d-knowledge-rag/tests` directory does not exist at this commit; ws-d is exercised by the legacy harness, but a separate ws-d test suite was not reported as passing.

## Compatible frontend dependency repair

The initial `npm audit --json` reported 13 affected dependency entries: 10 high and 3 moderate. `npm audit fix --package-lock-only --ignore-scripts` updated versions within the existing declared dependency ranges. Changes include Vue 3.5.30 to 3.5.44, PostCSS 8.5.8 to 8.5.31, and compatible transitive dependency fixes. `package.json` declarations are unchanged.

A clean install, all 15 frontend tests and `vue-tsc -b && vite build` pass with the updated lockfile. The final audit reports **5 affected entries: 1 high and 4 moderate**:

| Remaining dependency path | Audit result | Required follow-up |
|---|---|---|
| Vite / esbuild | Vite high; esbuild moderate | Review a toolchain migration, supported Node versions, Vue plugin compatibility and development-server behavior; rerun build and UI regression |
| Tailwind / postcss-nested / postcss-selector-parser | Three moderate entries | Review the Tailwind/PostCSS migration and verify existing styles and layout |

These are dependency-entry counts, including affected parent packages, not counts of distinct CVEs. No forced major-version upgrade or waiver was applied. The lockfile repair reduces the reported findings but does not make the dependency gate pass.

## Python image dependency audit

`pip-audit` queried public PyPI advisory data against exact installed package inventories extracted from the local images. Dependency resolution and image execution used no client credentials. These results describe the cached images audited on this date, not newly rebuilt or deployed images.

| Local image scope | Advisory records / affected packages | Affected packages |
|---|---|---|
| Ingestion | 21 / 3 | pip, pymongo, setuptools |
| Embeddings | 102 / 10 | anyio, certifi, fastapi, filelock, pip, sentence-transformers, setuptools, starlette, torch, transformers |
| ws-b review image | 15 / 2 | pip, setuptools |

Counts overlap across images and must not be added as distinct vulnerabilities. Runtime reachability and exploitability were not assessed. The scan excludes OS packages, Java dependencies, model artifacts and the remaining platform images. Fix versions, advisory IDs and per-package details are retained in the raw JSON reports.

Tianyi's W-03 dependency gate remains open. Remediation requires image rebuilds and compatible dependency resolution. Ingestion changes need the real-parser/lifecycle tests; embeddings changes need the pinned model, tokenizer, vector shape/normalization and ingestion regression checks. No model-runtime pins or deployment images were changed in this follow-up.

## Deployment credential findings

A focused check of `.gitlab-ci.yml` and the previously parameterized LLM files found three existing literal credential arguments in `.gitlab-ci.yml`, at lines 16, 18 and 26 of platform commit `56706b7`. The evidence records locations and rule names only; values are redacted. This check is not a complete secret scan, and a passing Seed-only hygiene scan does not clear the deployment file.

W-01/W-03 owners and the client administrator need to provision protected server-side variables, remove the literals, rotate the affected credentials and verify deployment. This follow-up did not replace deployment credentials with unprovisioned variables or modify the deployment jobs.

## Evidence and remaining closure order

Raw outputs are in the platform checkout's gitignored `regression-output/sprint1-ci-local-2026-10-25/`, with its sibling evidence archive. The directory contains command/result manifests, logs, JUnit, matrix/failure reports, before/after npm audits, Python inventories/audits, redacted credential locations, provenance and `SHA256SUMS`. Verify the hashes before sharing the archive.

1. Review the compatible frontend lockfile change and the functional evidence.
2. Resolve the security findings with W-01/W-03 owners; the last recorded GitLab pipeline, #1072, did not start jobs because the account was unverified. No new hosted pipeline was requested or verified in this follow-up. The checked-out `.gitlab-ci.yml` contains deploy jobs; the separate test-stage branch recorded in the plan still needs review/integration.
3. Complete [IR-01](ir-01-brief.md), record actual decisions and owners, and validate the agreed environment.

Sprint 1 remains open for hosted CI, security remediation, peer review and the actual integration-design decisions. Local functional PASS must not be reported as a passing release/security gate. No commits, pushes, external messages, deployment or client-data access were performed in this follow-up.
