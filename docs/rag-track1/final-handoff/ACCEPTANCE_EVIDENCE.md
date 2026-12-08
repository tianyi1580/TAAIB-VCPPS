# Acceptance evidence: Track 1 criteria

Georgia Tech Team 6347 · release `main` `954c7b3`, running as `adfca2b` · updated 8 December 2026

Of the eight Track 1 acceptance criteria (Kickoff p.80), all eight have test evidence from the release code, and criterion 1 is shown on the platform. Criteria 2 to 6 and 8 were shown on a local stack built from the release tree with synthetic plant data; the platform walkthrough and smoke checklist are still to be run. Our first account was refused by the platform's subscription check; platform accounts must be created on client.tiemac.com and approved by Tiemac, and a team account was approved on 8 Dec. Criterion 7 is not met: ERP will not be connected, by Tiemac's decision of 4 Dec. Documents (criteria 5 and 6) are switched off in production until a document store is approved.

## 1. The eight criteria

| # | Criterion (p.80) | Evidence required | What we hand over | Status |
|---|---|---|---|---|
| 1 | Deployment reflects reconciled repository state | Release hash + UI/API verification | `main` `954c7b3`, same tree as the tested branch `2545d7b`, which already contained `main` `390f545`. Deployed by pipeline 3162924324. Health and readiness checked on 7 Dec ([production check](evidence/production-check-2026-12-07.md)). Redeployed on 8 Dec as `adfca2b` with Tiemac's release label and gateway fixes; Workbench code unchanged. | **Shown on the platform** (release label `track1-2026.12.08-adfca2be`), except the UI check |
| 2 | Selected vCPPS context is visible and propagated | UI + API request evidence | Context header in the Workbench (tenant, site, plant, vCPPS, AAS, time window from the session and the saved run); every request carries that context and is checked against the user's vCPPS membership ([API examples](evidence/api-examples/)) | **Shown locally** with production settings; platform walkthrough pending |
| 3 | Plant Hierarchy uses current AAS hierarchy | Tree/API payload comparison | Source A reads ws-a's plant hierarchy v2 and vCPPS context, the platform's current hierarchy; machines show as "Name (ID)" where the platform data carries a name. Release check passed for the hierarchy payload and names. | **Shown locally**; tree-versus-payload comparison on the platform pending |
| 4 | Descriptive AI + GRASP pipelines maintained and working; throughput KPI from MongoDB | API response + source metadata | Source D reads the user's saved run without starting a computation, with provenance and freshness on each item. Throughput comes from the TimescaleDB machine counters of the window and, when those give no valid signal, from MongoDB `vcpps_states`; the card names which, with unit, window and time; an empty window reads "No data". GRASP reports "unavailable" instead of made-up candidates when its inputs are missing. Model trainer passes 15 of 15 input checks. | **Shown locally**; no validated model files, so anomaly and maintenance read "unavailable" |
| 5 | RAG indexes AAS module/submodule documents | Ingest log + chunk metadata | 13 manuals over 3 vCPPS: 12 indexed (27 pages, 39 chunks), the scanned PDF failed as expected and is shown as incomplete. Every chunk keeps AAS shell, submodel, slot, document version, hash, page and position ([ingestion report](evidence/ingestion-report.md)). | **Shown locally** on synthetic manuals; off in production |
| 6 | RAG retrieval is selected-vCPPS scoped | Leakage test + citations | Isolation tests: another vCPPS's marker passages are never returned or cited. 20 of 20 document questions find the right document and page in the top 3; citations open the PDF at the page ([retrieval report](evidence/retrieval-quality-report.md), [isolation report](evidence/isolation-and-failure-report.md)). | **Shown locally and in CI**; off in production |
| 7 | ERP is implemented as fifth source | ERP API trace + answer usage evidence | ERP Source 5 adapter built to contract 1.1: discovery, policy, evidence, audit and usage callbacks with retries, governance of ERP-origin documents. Tested against synthetic ERP fixtures only. Questions that need ERP are withheld with the gap "Selected source ERP is not bound to the deployed environment." | **Not met**: ERP not connected (Tiemac, 4 Dec) |
| 8 | Existing flows have no regression | Smoke checklist | 12 of 12 recorded responses of `/rag/query` and `/agentic/*` unchanged; all existing test suites pass in CI. The platform smoke checklist is in §3. | **Automated checks passed**; platform smoke checklist pending |

## 2. Evidence by criterion

### 1. Release and deployment

- **Reconciled state.** `georgia-tech/production` was merged with `main` `390f545` on 6 Dec without conflicts (`9bdecc5`); MR !71 merged it into `main` on 7 Dec. `git diff 954c7b3 2545d7b` is empty: production runs exactly the tree that was tested.
- **Pipeline.** [3162924324](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/pipelines/3162924324): five test jobs, then the three deploy jobs, all passed.
- **API.** On 7 Dec `/intelligence/health` answered `status: ok` and `/intelligence/ready` answered `ready`, with ws-b and ws-c ready and telemetry on TimescaleDB ([production check](evidence/production-check-2026-12-07.md)).
- **Redeploy, 8 Dec.** Tiemac's MR !73 sets the release label at every deploy and MR !74 makes the gateway follow recreated containers. [Pipeline 3168468934](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/pipelines/3168468934) deployed `main` `adfca2b` with the same test results; its post-deploy gateway check got HTTP 200 from `/intelligence/health`, `/intelligence/ready` and the ws-b and ws-c readiness endpoints. `git diff 954c7b3 adfca2b` touches only the CI deploy job, the root compose (release label variable), the gateway template and a backup-host script with its notes.
- **Release label.** `track1-2026.12.08-adfca2be` (`track1-<UTC commit date>-<short commit>`) according to the deploy log; `/intelligence/health` reports the label of each deploy (Marek, 8 Dec).
- **Open:** the UI check.

### 2. Selected-vCPPS context

- **UI.** The Workbench context header shows the tenant from the session and the vCPPS and time window from the user's saved Guided Workflow run; there is no tenant selector. Switching the vCPPS clears the previous answer.
- **API.** Plan, execute and replay requests carry the context (tenant, vCPPS, run). ws-b resolves the user with ws-a on every call and checks vCPPS membership; the browser's actor value is ignored.
- **Results on the release tree, production settings:** another tenant's vCPPS, or a tenant id that does not match the session → 403; a second vCPPS of the same tenant → 200; replay as another tenant → 403; replay of an unknown id → 404.

### 3. Plant hierarchy

- Source A uses ws-a `/api/vcpps-context` and `/api/plant-hierarchy/v2`; the Workbench does not build its own hierarchy.
- Machines appear as "Name (ID)" where the platform data carries a name, and as the ID alone otherwise.
- The release check script (`scripts/track1-review/verify_tianyi_sprint3_gates.py`) passed its hierarchy check on synthetic data. A side-by-side of the platform tree and the API payload is part of the smoke checklist.

### 4. Descriptive AI, GRASP and throughput

- **Saved run only.** D reads `/api/dashboard?runId=…&evidenceOnly=true` and the run's pipeline outputs. `evidenceOnly` returns the stored outputs and never queues a computation or writes machine scope.
- **Provenance and freshness.** Each D item carries its provenance and `fresh` or `stale` against a 24-hour limit; a stale run can be rejected (`TAAIB_DESCRIPTIVE_REJECT_STALE=true`).
- **Honest labels.** Without validated model files, anomaly and maintenance read "unavailable", the forecast reads "Runtime-trained baseline (unvalidated)", and GRASP reports "unavailable" with no candidates when KPI inputs are missing. Before, a missing score was turned into 0 and shown as "degraded".
- **Throughput KPI.** Computed for the selected vCPPS and window from the TimescaleDB machine counters; when those give no valid signal, from MongoDB `vcpps_states`, after checking the vCPPS belongs to the tenant. MongoDB is therefore the fallback, not the first source; the card's source label says which one was used. The card shows unit, window, source and UTC time; an empty window reads "No data", and an earlier run's numbers are never reused.
- **Model files.** `scripts/train_descriptive_models.py` writes model and scaler files in the layout the service loads (`TAAIB_MODELS_LIVE_DIR`); 15 of 15 input checks pass (empty, sparse, missing timestamps, wrong scope). Files trained on synthetic data are labelled as such.

### 5. Document ingestion

- Pipeline: list the vCPPS's documents, parse with OpenDataLoader, chunk by heading, embed with `BAAI/bge-small-en-v1.5` (384 dimensions), index in Qdrant, mirror the platform's AI approval.
- Ingest log and chunk metadata for 13 synthetic manuals over 3 vCPPS: [ingestion report](evidence/ingestion-report.md). The scanned PDF without text fails with `PARSE_EMPTY` and the Workbench shows the document source as PARTIAL; the optional OCR pass indexes it.
- Only approved documents are searchable. A Tenant Admin approves or withdraws a document in the platform or in the Workbench Documents panel; the decision is written to the platform's record as that user.

### 6. Scoped retrieval and citations

- Every search is filtered to the question's tenant, vCPPS, active status and approval, and ws-c checks the scope of every returned item again.
- Leakage tests ask one vCPPS's unique marker question under another vCPPS: no passage of the first is returned, cited or sent to the model. They run in CI on every push ([isolation report](evidence/isolation-and-failure-report.md)).
- Retrieval quality: 20 of 20 answerable questions have the right document and page in the top 3 at the default score floor; out-of-scope questions are refused by Enforcement with `QUESTION_NOT_COVERED` and no model call ([retrieval report](evidence/retrieval-quality-report.md)).
- Citations carry document, version and page, and open the PDF at that page.

### 7. ERP

- Built to the ERP Source-5 RAG API contract 1.1: handshake and version check, module and resource discovery without prohibited resources, live and indexed resources, evidence blocks with reality class and freshness, `rag-audit` and usage callbacks under the correlation ID, retried only when not delivered (3 attempts by default).
- ERP-origin documents are used only while the ERP's governance allows them, checked before reasoning and again before the answer is released.
- Tested only against synthetic contract fixtures. In production the adapter is disabled; the 74 ERP questions of your list are withheld with the gap "Selected source ERP is not bound to the deployed environment", and the Replay / Audit panel shows that no ERP evidence was used.

### 8. No regression

- The 12 recorded responses of the existing `/rag/query` and `/agentic/*` routes are identical before and after the change.
- The existing backend tests pass with the Workbench added (480 backend tests in total).
- The platform smoke checklist below is the remaining evidence.

## 3. Platform smoke checklist

To be run on https://intelligence.tiemac.com with a Tenant Admin and a normal user, with accounts created on client.tiemac.com and approved by Tiemac. Each row records date, account role, vCPPS, correlation ID and a screenshot.

| Check | Expected | Result |
|---|---|---|
| Sign in, sign out, refused session | Keycloak sign-in works; a refused session stays refused | Pending |
| Navigation and context switch | Selected vCPPS carried across screens; the Workbench answer is cleared on switch | Pending |
| AAS hierarchy | Tree matches the `/api/plant-hierarchy/v2` payload | Pending |
| Subscription screens | Allowed and denied entitlement as before | Pending |
| Dashboard and Guided Workflow | Saved run computes; throughput card shows unit, window, source, time | Pending |
| GenAI Assistant | Answers as before | Pending |
| Workbench Q006 (telemetry) | Answered with citations | Pending |
| Workbench Q001 (manual) | Withheld: document source unavailable | Pending |
| Workbench Q010 (ERP) | Withheld: ERP source not bound | Pending |
| Replay | Own correlation ID → record; unknown ID → not found | Pending |
| Health | `status: ok`; release label of the deployed commit | `status: ok` on 7 Dec; label `track1-2026.12.08-adfca2be` since the 8 Dec deploy |

## 4. Seed definition of done (handoff guide §10)

| Item | Status |
|---|---|
| Correct tenant, site, plant, vCPPS and AAS context applied | Met: from the session and the saved run, checked on every call |
| Existing Director selects or skips every source with reason codes | Met: 100 of 100 questions on your list select the expected sources, no waivers |
| Policies and freshness evaluated | Met: policy, approval and freshness checked before evidence reaches Booster |
| Helpers invoke only configured capabilities | Met: an unconfigured source gives the gap `SOURCE_UNAVAILABLE` (trace `ADAPTER_NOT_BOUND`); PUT, PATCH, DELETE bindings refused |
| Evidence keeps provenance and citations | Met |
| Blocked, unavailable, no-data and stale sources create visible gaps | Met: 7 of 7 failure permutations; screenshots of each source unavailable |
| Booster receives a bounded packet | Met: 16,384 tokens, or 65,536 bytes when no tokenizer is reachable; anything omitted fails closed |
| Enforcement governs the answer | Met: coverage before the answer, citations after it; 81 refusals made no model call |
| UI shows selected, skipped, blocked and unavailable sources accurately | Met locally; platform check pending |
| Plan, trace, evidence, gaps, policy and answer replay by correlation ID | Met, in memory for 24 hours; lost on restart until a store is approved |
| 100-question regression baseline reproducible | Met: plan for 100 rows in CI; execution of all 100 in the local harness (19 answered with citations, 81 refused with no model call) |
| No cross-vCPPS leakage or secret exposure | Met: isolation tests and secret scan in CI |
| No source or plant write capability introduced | Met |
| Deployed behaviour outside the Workbench regression-clean | Automated checks met; platform smoke checklist pending |

## 5. Test results on the release tree

GitLab CI runs five jobs on every push: backend and RAG tests, Workbench question matrix, frontend tests and build, dependency scan (allowed to fail), secret scan. Results of [pipeline 3162924324](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/pipelines/3162924324) on `954c7b3`, the same as our local runs on `2545d7b` and as [pipeline 3168468934](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/pipelines/3168468934) on `adfca2b`:

| Area | Result |
|---|---|
| Backend (ws-a, ws-c) | 480 passed |
| ws-b | 129 passed |
| Workbench library (Seed) | 113 passed |
| ws-d | 41 passed |
| Ingestion | 80 passed, 8 skipped (they need the OpenDataLoader PDF parser with Java, or running MongoDB, Qdrant and embeddings; not installed in CI) |
| Embeddings | 4 passed |
| Frontend | 52 passed; production build OK; `npm audit` 0 vulnerabilities |
| Recorded responses of existing routes | 12 of 12 unchanged |
| Source selection on your 100 questions | 100 of 100 |
| Failure permutations | 7 of 7 |
| Isolation, source-failure and readiness scripts | All pass |

Answers on the local stack with Tiemac's LLM endpoint, team settings (documents on) and production settings (documents off):

| Question | Documents on | Production settings |
|---|---|---|
| Q006 "What is happening right now on the selected line?" | Answered, 7 citations | Answered, 7 citations |
| Throughput question (A, T, D) | Answered | Answered, 7 citations |
| Document questions (Q001 startup procedure, alarm threshold) | Answered from the manuals | Withheld: document source returned 503 |
| Four-source root-cause question (A, T, D, R) | Answered, 12 citations | Withheld: needs documents |
| Q010, Q099 (ERP) | Withheld: ERP unavailable | Withheld: ERP unavailable |

The full 100-question results are in the [matrix report](evidence/question-matrix-report.md).
