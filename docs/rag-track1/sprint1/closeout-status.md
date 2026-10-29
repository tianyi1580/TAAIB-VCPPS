# Sprint 1 Closeout Status (2026-10-25)

Work that could be completed independently in the local environment was finished in this order: ingestion evidence, W-05, U-01b, and IR-01 preparation. This report records Bohan's delivery progress; it does not claim client acceptance or a passing CI pipeline.

| Item | Local result | Remaining work |
|---|---|---|
| DOC-01 / DOC-02 review evidence | Passed against actual local OpenDataLoader, embeddings, MongoDB and Qdrant services for three vCPPS across two tenants | Team review and CI; DOC-03 retrieval and DOC-04 client-document integration are outside this evidence |
| W-04 Seed import | Retains the delivery completed on 22 October | This review does not establish that full integration is complete |
| W-05 mapping and fixed-request regression | Steps 1–7 and both seven-module paths documented; 12 offline golden responses matched; 12 actual local HTTP responses matched before and after the repair | Commit goldens, obtain peer review and pass CI; verify the client environment and actual Workflow outputs separately |
| U-01b read-only context | Shared host session, workflow-completeness gate, read-only fields, disabled policy writes, stale-result clearing and removal of automatic Workbench demo fallback; 13 frontend tests and the build passed | Peer review; the complete AAS/run-output contract awaits IR-01, so end-to-end context propagation remains open |
| C-01 supporting repair | Bound existing strict WsASecurity to the actual ws-b factory; 78 relevant tests passed, including 22 actual factory/router tests; eight additional denial checks passed against the actual review container | Niki/Tianyi review, CI, trusted-ingress and deployment verification; no client-system integration was performed |
| IR-01 | Agenda, evidence, pending decisions and decision-record template prepared | Hold the requested 26–27 October session, obtain Marek's confirmation and record team decisions; no meeting has been held or invitation sent in this record |

## 1. Actual ingestion for three vCPPS

All inputs were synthetic fixtures from the repository. No client documents or credentials were used.

| Tenant / vCPPS | Initial document records | Indexed / failed | MongoDB cards | Qdrant points |
|---|---:|---:|---:|---:|
| tenant-a / line-01 | 5 | 4 / 1 | 13 | 13 |
| tenant-a / line-02 | 4 | 4 / 0 | 13 | 13 |
| tenant-b / line-03 | 4 | 4 / 0 | 13 | 13 |
| Total | 13 | 12 / 1 | 39 | 39 |

- Repeating sync for all three scopes produced identical document, card and point snapshots. New job records were created as expected.
- The scanned PDF ended in `failed / PARSE_EMPTY` with zero cards and zero points. Exit code 1 is expected for the sync containing that scanned PDF.
- Replacing the operating manual in line-01 retained the old version as superseded, removed all its points and indexed the replacement. The final state contains 14 document records, 40 historical/current cards and 35 active points. The point count decreased because the old manual's five chunks were replaced by one new chunk.
- Checks covered per-document MongoDB/point counts, tenant/vCPPS/AAS lineage, page numbers and bounding boxes, a maximum two-page span, the 480-token limit using the actual tokenizer, finite normalized 384-dimensional vectors and index payloads without document text.
- Answer excerpts for all 20 questions with known pages were preserved in the corresponding cards/pages. This verifies ingestion fidelity; **it does not measure top-5 retrieval recall or establish answer-quality acceptance**.

The retained local review database is `sprint1_review_20261025T185427Z_c42023a0`; the Qdrant collection is `sprint1_review_20261025T185427Z_c42023a0__bge_small_en_v1_5__384`. No existing database or vector collection was deleted.

## 2. Regression and authorization evidence

| Check | Result | Scope and limits |
|---|---|---|
| Strict host security, host contract and actual ws-b factory/router mount | 78 passed | Fake session/directory transport; own-vCPPS access allowed; cross-tenant, wrong-vCPPS, fallback-directory and dependency-failure cases denied; replay reauthorizes stored scope |
| Actual review-container endpoints | 8 passed | Four endpoint types return 401 without identity and 503 when ws-a is unavailable; the status endpoint confirms both mandatory authorization checks are enabled |
| Legacy offline goldens | 12 matched | Actual legacy route code, fixed clock/UUIDs, no outbound network; Seed is not mounted |
| Legacy local HTTP | 12 matched before/after | Actual ws-b/ws-c/ws-d; only generated IDs/times/durations are normalized; request-provided timestamps remain exact |
| Vue Workbench tests | 13 passed | Session/workflow gating, context switching, late replies, failure cleanup, replay, disabled policy writes and error propagation |
| Vue type check and build | Passed | Generated dist files were not included in the changes; the outdated Browserslist-data notice did not prevent the build |

The initially cached ws-b image lacked `httpx`, causing its optional Workbench mount to be skipped. A separate image, `cx3803-sprint1-ws-b:20261025`, was therefore built. Successful mounting was confirmed through `/rag/workbench/status` and actual denial paths, followed by another HTTP comparison. The earlier `http-before.json` / `http-after.json` demonstrate legacy compatibility only; the final mounted-service evidence is `http-mounted-final.json` and `host-denials-http.json`. Image content IDs and actual dependency versions are recorded in the provenance file.

The HTTP review network publishes no host ports and blocks external egress. ws-a and the private LLM are deliberately unavailable, and ws-d retains the existing MockMongoRepository. These results do not establish OIDC, client-deployment, R-retrieval or complete five-source execution acceptance.

## 3. Evidence and review entry points

- Raw evidence directory `regression-output/sprint1-2026-10-25/` in TAAIB-vCPPS (git-ignored): `ingestion.json`, MongoDB/point snapshots for three lifecycle stages, `initial-documents.csv`, jobs, HTTP requests/responses, test logs/JUnit, `provenance.json` and `SHA256SUMS`.
- Reproduction and cleanup instructions: `scripts/sprint1-closeout/README.md` in TAAIB-vCPPS. Raw run outputs are under the gitignored `regression-output` directory; committing source does not include them automatically. Attach the separate evidence archive for review.
- [W-05 code and field mapping](workflow-baseline.md), fixed requests and goldens (`scripts/track1-regression/README.md` in TAAIB-vCPPS), and [client requirements audit](client-requirements-audit.md).
- [IR-01 briefing and pending decisions](ir-01-brief.md).

The review covers U-01b in `frontend/`, the ws-b factory and actual mount tests, `scripts/track1-regression/`, and this directory. Strict authorization reuses the existing host security adapter without adding an identity store. The legacy `/rag/query` and `/agentic/*` contracts remain consistent with the regression baseline. Development* implementations, the R mock, unbound T/D/E sources, persistent audit storage and full AAS/run-output propagation remain work for the subsequent integration plan.

## 4. Remaining Sprint 1 closure sequence

1. Have Niki/Tianyi review the pushed changes and evidence, and get CI running (it is blocked by the unverified GitLab account). The code and goldens are on `georgia-tech/production` since 25 October (see section 5); no MR to `main` or deployment has been made.
2. Complete IR-01: confirm ownership of the existing seven-module execution path and StoryGame; authoritative AAS and selected-run/model/goal/stream/horizon/SKU mappings; T/D output references; the shared DOC-03 retrieval boundary; and hierarchy/throughput ownership.
3. Record actual meeting decisions, owners and dates in the team decision register. Add CI links and checks from the authorized environment before closing Sprint 1. Completion labels in the 23 October plan do not establish that these local patches have merged or received client acceptance.

The remaining closure work involves team review, meeting decisions and environment verification. Later-sprint tasks such as B-03, EV-01 and U-02 are not counted as unfinished Sprint 1 development. AAS IDs, run-output interfaces and final seven-module ownership must remain unresolved until IR-01 provides the authoritative decisions.

## 5. Review follow-up (25 October, later)

A review of the local changes found three items that had to be fixed before a merge request. All three were fixed and then pushed with the rest of this work.

| Finding | Fix | Check |
|---|---|---|
| Internal task IDs, the course number and a workstation path in client-repo files | This status report, the W-05 map, the IR-01 brief and the requirements audit moved to this folder. The client-repo runbooks, `frontend/README.md`, `run.py` and a ws-b code comment were rewritten in plain words. | A search for team IDs, `cx3803` and `/Users/` over all changed client-repo files returns nothing. |
| U-01b left an ungated "Showcase Five-Source Workbench" button. It wrote a hard-coded `tenant-demo` context into the global workflow context and localStorage. | Button, `launchDemo` event and `launchDemoWorkbench()` removed; the Guided Workflow header is back to its markup before the button was added. | `vue-tsc -b` and `vite build` pass. |
| Source readiness stayed empty after a vCPPS switch or a session refresh: only the first mount loaded it, and a request left over from the old scope blocked the new one. | `useWorkbench` reloads readiness (and policies in Admin mode) whenever a new scope becomes ready. A scope change cancels the loading state of old calls and stops them from blocking or answering the new scope. | 15 frontend tests pass; the 2 new tests fail on the previous code. |

### Commits on `georgia-tech/production` (25 October, `89b17d7..56706b7`)

| Commit | Content |
|---|---|
| `30a5b10` fix(ws-b) | ws-b workbench factory binds `WsASecurity`; both checks always on; real factory/router mount tests |
| `34bcf7b` feat(frontend) | U-01b read-only context, demo launch removed, readiness reload on scope change, 15 frontend tests |
| `66533aa` test(intelligence) | W-05 offline goldens for `/rag/query` and `/agentic/*` |
| `56706b7` test(rag) | Local review tooling: ingestion verification, HTTP capture, review compose, runbook |

Each commit passed its tests when checked out on its own. Pipeline #1072 for `56706b7` failed before any job started ("user not being verified"), like #1065-#1070.

## 6. Local validation and dependency follow-up

The [local validation follow-up](local-validation.md) records the checks against `56706b7`: 112 Seed/host tests, 76 existing backend tests, 67 ingestion tests including real services, 4 embeddings tests, the 100-row fixture plan matrix, 7 fixture failure scenarios and 12 legacy goldens all passed. After a compatible frontend lockfile update, a clean install, 15 frontend tests and the build also passed.

The security gate remains open: the frontend audit decreased from 13 affected dependency entries to 5; Python image audits and a focused deployment-file credential check also reported findings. The report lists the scope, evidence and W-01/W-03 follow-up without exposing credentials. The lockfile update and these documentation changes have not been committed or pushed; no new hosted pipeline was verified. Peer review, security remediation, CI and the actual IR-01 decisions are still required before Sprint 1 closure.
