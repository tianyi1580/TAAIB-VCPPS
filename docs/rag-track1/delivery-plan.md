# RAG Track 1: Delivery Plan

**Project:** TIEMAC vCPPS | **Team:** 6347 | **Client:** Michael Treasure, TIEMAC  
**Members:** Usman Rashid, Keyang (Niki) Lyu, Tianyi Ma, Bohan Zhang

> **2 December handoff updates:**
> - [Niki handoff and DD v2 contribution](handoff/2026-12-02-niki/README.md) records published feature `2efa90e` / MR !69, completed feasible offline governance/QA-4 work and Niki's H-01 inputs.
> - [Tianyi handoff and DD v2 contribution](handoff/2026-12-02-tianyi/README.md) records reconciled branch `35342d7` (`georgia-tech/production` `390cc2f` + `main` `ec61390`), `32,768`-context / `4,096`-reply Booster/Enforcement/StoryGame alignment, `OrchestrationFlow.vue` `"Answer withheld"` UI fix, `DG-03` convergence-clean `.pkl` trainer + `15/15` `MIG-15/MIG-16` contract proof, `US3`/`S6` scoped `vcpps_states` throughput KPI + empty-window `"No data"` guards, `ws-d` 26-CVE `pip-audit` remediation (`0` CVEs), final offline `QA-3`/`S2` 100-question matrix report, reconciled `baseline-audit.md`, `DEP-01` rollback checklist, `49/49` SPDX license verification, Steps 1–7 / 7-module / API contract examples, MR !69 review, and Tianyi's `DD v2` inputs.
> - Neither branch is merged to `main` or deployed; live ERP (`Q-07`) and final platform/release/handoff acceptance (`Q-12`, `Q-16`, `Q-18`, `V-03`) remain open. The older dated story rows below retain their stated evidence scope.

This page follows the Iteration Plan (28 Sep): the same features, user stories, tasks and acceptance criteria, each with its status on **12 Nov 2026** (user stories 5 and 9-11 and the G4/G6 testing rows updated on 28 Nov) and the person who did the work, taken from the commits on `georgia-tech/production` (at `2cbc034`, CI green). Task IDs in brackets refer to [delivery-plan-detail.md](delivery-plan-detail.md), which keeps the client's direction, sprint exit criteria, test strategy, handoff package and definition of done.

| Status | Meaning |
|---|---|
| **Done** | Works on the local stack with synthetic data |
| **Code only** | Merged and tested against fixtures; not run against the real system |
| **Partly**, **Not done** | As stated in the row |

Nothing is on `main` and nothing is deployed. In the acceptance criteria, a ticked box is met; an empty box gives the reason.

## Global Setup & Infrastructure

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| G1 Project management | Scope, branch and merge-request conventions, GitLab access; design session with Marek (IR-01, 27 Oct) | All; session arranged by Tianyi; plan and client plan by Bohan | Done |
| G1 | Merge `main` into the branch about weekly | Bohan `a4043d7` `476f027` `fffb543` `bb87430`; Niki `438db63` | Ongoing |
| G2 Deployment | Inventory of repository, routes and deployed services: baseline audit (W-01), trace (V-01), baseline map confirmed with Marek on 3 Nov (V-02) | Tianyi `ce57070` `6ec769a`; Bohan (trace, map, data-flow diagram) | Done |
| G2 | Review package for Tiemac before integration is merged (V-03) | Bohan | Drafted 8 Nov, not sent |
| G3 Data and services | Seed code vendored and mounted in ws-b (W-04, B-01); LLM credentials read from the environment (W-02) | Tianyi `f4dd5a8` `0d52408` `df9c7e8` | Done |
| G3 | Local RAG stack: MongoDB, Qdrant, embeddings service (DOC-02) | Bohan `7849bd9` `b4474eb` | Done |
| G3 | Workbench bound to the existing Agentic path: Director, Helpers, Buckets, Booster, Enforcement, StoryGame (B-02) | Niki `e664f5d`; integration fixes Bohan `07dd449` `8a44756` `55165af` `b8bd2cc` | Done |
| G3 | Local demo environment (DEMO-01) | Bohan | Done, outside the repository |
| G4 Testing and CI | CI test stage: backend, ws-d, ingestion and Seed tests, frontend build, secret and dependency scans (W-03) | Tianyi `ce57070` `647b213` `db8d9df`; fixes Bohan `c9e2e75` `f152294` `c82bd9e` `eb63211` | Done, green since 11 Nov |
| G4 | Regression baseline for `/rag/query` and `/agentic/*` (W-05); review tooling | Bohan `66533aa` `56706b7` | Done, 12 of 12 on 8 Nov |
| G4 | Matrix harness: 100 rows, plan and execute over HTTP (QA-3); licence inventory | Tianyi `6ec769a` `d2ede47` `8c702c2` `db8d9df` | Done with a stand-in answer model; run on a deployed stack not done |
| G4 | Isolation and leakage suite (QA-1); failure cases for every source, including ERP 401, 403, 404, 503 and stale data (QA-2) | Niki `8aa0e6a` `5e6b709` | Done locally and in CI; synthetic stores, not a deployed check |
| G4 | Smoke checklist for login, AAS, subscription and the other platform screens (QA-4) | Niki (assigned) | Not done |
| G5 ERP handoff | ERP contract, credential storage, test policy | Niki | Contract coded (US6); runtime key not issued |
| G6 Release and access | Start-up fail-fast switches, release version in `/health`, deployment & non-destructive rollback checklist (DEP-01) | Tianyi `6ec769a` `db8d9df` `5a9071c` | Code & rollback runbook done ([dep01 notes](handoff/2026-12-02-tianyi/dep01-security-and-release-notes.md)) |
| G6 | Legacy `/rag/query` checks the session and the selected vCPPS like the Workbench; `plantId` is the vCPPS ID (L-01) | Niki `56fda20` `1a59cb8` | Done |
| G6 | Live deployment, final handoff assembly (H-01) | Tianyi, Niki, Bohan (assigned; Niki & Tianyi inputs published) | Live deploy awaits `Q-12`/`Q-16`; Bohan leads final `H-01` assembly |

**Global acceptance criteria**

- [x] A teammate can start the services from the documented setup without committing secrets.
- [x] Routes, embedding dimensions and scoped test assets are documented.
- [ ] Automated checks run locally and in CI, and baseline platform flows have recorded results: CI is green and the `/rag/query` and `/agentic/*` responses are recorded; login, AAS and subscription flows are not.
- [ ] The release approach preserves rollback and requires the agreed review: we never push to `main`, Tiemac merges, and the rollback checklist is published (`dep01-deployment-and-rollback-checklist.md`); `V-03` review sign-off from Tiemac remains pending.

## Feature 1: Reliable Asset Context

Sprint 1, user stories 1-4.

### User Story 1

As an operator, I want to select one authorized vCPPS and time window so that all answers are consistent and can be cited to their sources.

Planned owner: Usman | Built by: Niki, Bohan, Tianyi | **Done**

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| Frontend / UI | 1.1 Show the active context across views; Workbench context read-only from the session and Guided Workflow (U-01b) | Bohan `34bcf7b` | Done |
| Backend | 1.2 Validate the authorised context: identity and context authoriser bindings (C-01); session identity and vCPPS membership on every Workbench call | Niki `1a9c24d`; Bohan `30a5b10` | Done |
| Database / Data | 1.3 Three test vCPPS in two tenants with mapped identifiers (C-02) | Niki `1a9c24d` | Done |
| Testing | 1.4 Unauthorised, missing-scope and context-switch checks | Tianyi `ce57070` | Done |

- [x] The selected vCPPS and time window stay visible across the Intelligence Layer.
- [x] Switching context clears earlier results (checked on screen on 12 Nov: switching to Line 02 empties the Workbench).
- [x] Unresolved or unauthorised context stops retrieval and says why (another tenant's vCPPS returns 403).
- [x] Three test vCPPS return only their own data (two lines of one tenant, one of another).

### User Story 2

As an engineer, I want to browse the current AAS hierarchy for my selected vCPPS, so that I can identify the correct module and submodule.

Planned owner: Usman | Built by: Tiemac's platform; Bohan (names) | **Platform feature, not our build**

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| Frontend / UI | Replace manual tree mapping; loading, empty and error states | Tiemac (Plant Hierarchy on `main`) | Not ours |
| Backend | Connect the hierarchy endpoint to real AAS data | Tiemac | Not ours |
| Security | Restrict node selection to authorised users | — | Not done |
| Testing | Tree against sample AAS data; keyboard navigation | — | Not done |
| Added 9 Nov | Machine names next to machine IDs (U-04) | Bohan `aa671a7` | Done |

- [ ] The tree shows the shell, submodels, modules and submodules: Tiemac's view shows process areas and machines with their sensor counts; shell and submodel levels do not appear on the synthetic plant.
- [ ] Selecting a node keeps the lineage for later steps: the Workbench works at plant level only.
- [ ] Missing data and API errors are shown clearly: not checked.
- [ ] Tree nodes are keyboard-accessible: not checked.

### User Story 3

As an operations planner, I want to view throughput for the selected asset and time window, so that I can assess production using measurements from the factory machines.

Planned owner: Tianyi | Built by: Tianyi (`4d748d1`) | **Done on the branch**

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| Frontend / UI | Throughput display with unit, time window, source and UTC timestamp provenance; empty windows and unconfigured `0` daily targets render `"No data"` (`KPICards.vue`, `kpiPresentation.ts`) | Tianyi `4d748d1` | Done |
| Backend | Scoped MongoDB `vcpps_states` + TimescaleDB machine-counter throughput aggregation (`aggregate_vcpps_states_throughput`, `load_vcpps_states_window_throughput`), shared into `kpi_proxy["throughput"]` for Descriptive AI & GRASP; empty-window `no_data` guard in `build_dashboard` | Tianyi `4d748d1` | Done |
| Testing | Window/process-area/machine scoping, counter-reset rollover, cross-tenant denial, empty-window non-reuse of stale runs, and `KPICards` provenance (`test_us3_throughput_kpi.py`, `workbench.test.mjs`) | Tianyi `4d748d1` | Done |

- [x] The display identifies units, time window, source and timestamp (`sourceLabel`, `windowLabel`, `timestampUtc` on `KPIStat` and `KPICards.vue`).
- [x] An empty window is labelled no data: empty windows and `total`-mode `dailyVolume=0` plants without a counter show `"No data"` (`sourceMode="no_data"`) instead of `"0 units, From vCPPS skuProduction"`, and never reuse an earlier run's numbers.
- [x] Changing context changes the query, and existing analytics still pass (`391` backend + `46` frontend tests green, `DG-02` `unavailable` GRASP+RL guard preserved).

### User Story 4

As an engineer, I want to view existing analytics and optimization results for the selected vCPPS, so that I can understand its performance and evaluate possible improvements.

Planned owner: Niki | Built by: Tianyi | **Done, without validated model files**

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| Frontend / UI | Label rule-based and runtime-trained results in the dashboard and the assistant (DG-02) | Tianyi `aaeef71` | Done |
| Backend | Read the analytics of the selected vCPPS and saved run: D adapter (D-01), staleness check | Tianyi `aaeef71` `db8d9df` | Done |
| Integration | Gap audit of the Descriptive AI and GRASP+RL pipelines (DG-01); a missing input gives "unavailable", not 0 (DG-02) | Tianyi, Bohan (audit); Tianyi `aaeef71` | Done |
| Testing | Model input contracts, empty and sparse cases | Tianyi `db8d9df` | Done, 15 of 15 |
| Added 4 Nov | Offline trainer for anomaly, forecast and predictive maintenance (DG-03); validated model files on a persistent volume | Tianyi `aaeef71` `db8d9df` `5a9071c` | Trainer + canonical `.pkl` demo bundle generator (`TAAIB_MODELS_LIVE_DIR`, `synthetic_demo_baseline`) & `15/15` contracts done; live client-data `.pkl` placement awaits `Q-18` |

- [x] Switching assets clears earlier results (Workbench).
- [x] Existing outputs stay available; one deliberate change: a missing input is "unavailable", not 0.
- [x] Missing or unavailable results show an explicit status.
- [x] Results from another vCPPS are never shown.
- [x] Analytics identify their vCPPS and time window.

On the Overview tab the forecast reads "Provenance: Runtime-trained baseline (unvalidated)", and anomaly, health monitoring and behaviour profiles read "unavailable". With the Tiemac answer model, demo question Q011 was answered in 8 of 8 runs.

## Feature 2 (Star Feature): Explainable Five-Source Answers

Sprint 2, user stories 5-8.

### User Story 5

As a maintenance engineer, I want answers to cite the manual page they came from, so that I can check a procedure before I follow it.

Planned owner: Usman | Built by: Bohan, Usman, Niki | **Done on the local stack**

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| Backend | 5.1 Parse manuals with OpenDataLoader; chunk, register, index, supersede; CLI (DOC-01) | Bohan `d2aa87a` `146a6c2` `5cbe160` `256ea01` | Done |
| Backend | 5.1 Search only approved documents of the selected vCPPS (DOC-03) | Usman `30b5c41` | Done; the shared environment still runs the mock repository |
| Backend | 5.1 Live document source; `approve` and `retire` commands (DOC-04) | Usman `56b109c` (from `ecaade2`) | On the branch; live run waits for the complete listing to be deployed |
| AI / Evidence | 5.2 Document name, version and page kept with each passage; grounded answer with a citation check (B-03) | Bohan (cards, in DOC-01); Niki `e664f5d` | Done |
| Frontend / UI | 5.3 Citations open the PDF at the page; document list with status (U-02) | Bohan `ddb766e` | Done |
| Testing | 5.4 Test manuals with known-page questions, out-of-scope questions and canary documents (C-02); retrieval evaluation (DOC-06) | Niki `1a9c24d`; Usman `ecaade2` | Correct page in the top 5 for 20 of 20; evaluation script not merged |

- [x] Sample answers cite the correct document, version and page (Q001 p. 1, Q002 p. 2, Q066 p. 4).
- [x] Clicking a citation opens the cited page.
- [x] Documents from other assets and unapproved documents never appear: the isolation suite asks each canary document's question under the other vCPPS and finds nothing (Niki `8aa0e6a`, synthetic stores).
- [x] With no matching document the assistant says so.

### User Story 6

As a production planner, I want answers to include current stock levels and product details from ERP, so that I can judge the business impact of a plant problem.

Planned owner: Niki | Built by: Niki | **Code only**

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| Backend / Security | 6.1 Server-side ERP connection, tenant and vCPPS mapping, policy discovery (E-01) | Niki `23bc095` | Code only |
| Backend | 6.2 ERP context with source, time and actual-or-forecast label; E routed in the Workbench (E-02) | Niki `23bc095` | Code only |
| Testing | 6.3 Wrong account, blocked data, outdated or missing data | Niki `23bc095` | Fixtures only |

- [x] The ERP access key never reaches the browser (server-side by design).
- [ ] Stock levels are current or clearly marked: fixtures only.
- [ ] Data that ERP blocks never appears: fixtures only.
- [ ] Each ERP value records its source and retrieval time: fixtures only.

Blocked: Tiemac has not issued the ERP runtime key. The integration stays disabled until it is configured.

### User Story 7

As an engineer, I want to see which of the five sources were used or skipped and why, so that I can judge whether the answer used the right information.

Planned owner: Tianyi | Built by: Niki, Tianyi, Bohan | **Done for four sources**

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| Backend | 7.1 Choose the sources for each question, with a reason code (ORC-01) | Niki `e664f5d` | Done |
| Backend | 7.2 Readiness check for each source; bindings for A and R (B-01) and for telemetry (T-01) | Tianyi `f4dd5a8`; Niki `bf28151` `0136a73` | Done; E reports "not connected" |
| Frontend / UI | 7.3 One tile per source with status and reason; "Why these sources?" (U-01) | Tianyi `f4dd5a8` | Done |
| Testing | 7.4 Selected sources on the client's 100-question list | Tianyi `6ec769a` | 100 of 100 match |
| Added 3 Nov | Saved telemetry in the existing GenAI Assistant | Niki `7f14359`; reply-length fix Bohan `9be8263` | Done |

- [x] Every answer shows all five sources, each with a status and a one-line reason.
- [x] A working source that is not needed shows as skipped.
- [x] The assistant does not call every source for every question.
- [ ] Across the test questions each source is used at least once: A, T, D and R are (Q001, Q006, Q011); E is not connected.

The rules match the wording of the client's list; a reworded question can select different sources.

### User Story 8

As a quality engineer, I want to open the evidence behind an answer, so that I can tell facts from forecasts and see what is missing.

Planned owner: Bohan | Built by: Tianyi, Niki, Bohan | **Done** (keyboard fix `39031dc`, 16 Nov)

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| Backend | 8.1 One evidence format; evidence saved under each answer ID | Tianyi `f4dd5a8` (Seed format); Niki `e664f5d` | Done |
| Frontend / UI | 8.2 Evidence view: result per source, citations, date, actual or forecast | Tianyi `f4dd5a8`; Bohan `34bcf7b` `ddb766e` | Done |
| Security | 8.3 Keep passwords, keys and restricted data out of the view | Tianyi `ce57070` (secret scan) | Done by design |
| Testing | 8.4 The view matches what the system did; keyboard use | Bohan (frontend tests; keyboard fix and test, 16 Nov, local) | Done; fix not yet pushed |

- [x] Each answer shows its answer ID and what each source contributed.
- [x] Forecasts are labelled separately from actual figures.
- [x] Blocked or missing data is explained without showing protected values.
- [x] The view works by keyboard and does not rely on colour alone (checked on screen on 16 Nov: question run, cards expanded and citation opened with Tab, Enter and Space; every status has a text label).

## Feature 3: Audit and Operational Readiness

Sprint 3, user stories 9-12.

### User Story 9

As a quality reviewer, I want to reopen the evidence behind a previous answer, so that I can audit what information supported it at the time.

Planned owner: Bohan | Built by: Niki, Bohan | **Done, not durable**

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| Frontend / UI | 9.1 Replay view with original timestamps and versions | Tianyi `f4dd5a8` (Seed view) | Done |
| Backend | 9.2 Save the answer, source plan and policy results under a correlation ID (EV-01) | Niki `e664f5d` | Done in memory for 24 hours; durable storage waits for Tiemac's review |
| Security | 9.3 Retention and redaction rules by ID and role: kept 24 hours in memory; any member of the recorded tenant and vCPPS may replay it, in every mode; the record holds no requester identity or credentials, and evidence withheld at answer time stays withheld | Bohan `aec574a` | Done; durable retention waits for Tiemac's review |
| Testing | 9.4 Replay is accurate and refused for another tenant; expiry and unknown IDs | Tianyi `d2ede47`; Bohan `aec574a` | Done |

- [x] A correlation ID connects the recorded answer and its source plan.
- [x] Historical values carry their original timestamps.
- [x] Users cannot replay evidence outside their authorised context (403).
- [x] Expired or unavailable evidence is clearly marked: an expired record says so (only to a user of its tenant and vCPPS), an unknown ID says it may be mistyped, older than 24 hours or lost in a restart, and a loaded record shows until when it can be replayed. Records are still lost on restart.

### User Story 10

As an integration administrator, I want to see whether ERP evidence was used and its audit was recorded, so that I can give the right business-context access to the right people.

Planned owner: Niki | Built by: Niki, Bohan | **Code only**: tested against the synthetic ERP; no live key

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| Frontend / UI | Show the audit status with the correlation ID: Replay / Audit panel shows not used, recorded or not recorded, each callback and its attempts, and the ID to find in the ERP diagnostics log | Bohan `aec574a` | Done |
| Backend | Send the audit and usage callbacks for ERP-assisted answers | Niki `23bc095` | Code only |
| Database / Data | Track delivery status and retries: a callback the ERP did not accept (no connection, 429, 502, 503, 504) is sent again, three attempts by default (code configurable from one to five; operational bound needs review before activation); the status stays with the answer record | Bohan `aec574a` | Done in memory; no durable outbox |
| Testing | Safe payloads, visible failures | Niki `23bc095` | Fixtures only |

- [ ] Every ERP-assisted answer has an audit record or a failure: in code a failed callback withholds the answer; not run live.
- [x] Callbacks carry references and summaries, never prompts or credentials (tests against the synthetic ERP).
- [x] The audit separates evidence returned from evidence used: only cited ERP evidence is reported, and unused evidence sends no callback (synthetic ERP).
- [x] Failed callbacks retry within limits: only when the ERP did not accept them, three attempts by default, configurable from one to five; an ambiguous read timeout or a refusal is not resent (synthetic ERP).

### User Story 11

As an operator, I want to see missing evidence and safe next steps when a source fails, so that I do not mistake an incomplete answer for a verified conclusion.

Planned owner: Usman | Built by: Niki, Tianyi, Bohan | **Mostly done**

| Component / Concern | Task | Done by | Status |
|---|---|---|---|
| Frontend / UI | Source-specific messages for blocked, stale or missing evidence; failed policy read shown in the governance views (U-03) | Tianyi `f4dd5a8`; Bohan `fd11c1a` | Done |
| Backend | Checks for unresolved context, unavailable sources and insufficient evidence | Niki `e664f5d` `0136a73`; Bohan `30a5b10` | Done |
| Testing | Fault injection per source; isolation; recheck of login, AAS and subscription flows | Tianyi `f4dd5a8` `d2ede47`; Niki `8aa0e6a` `5e6b709` | Partly: fault and isolation suites done; platform smoke check not done |
| Other | Demo of selective sourcing, known limits, operator runbook | Bohan (local demo and question list) | Demo ready; runbook not written |

- [x] Unresolved context stops the answer; missing ERP data blocks business-impact claims (Q010 and Q099 are withheld).
- [x] Every failed or empty source gives a specific explanation and a safe next step.
- [ ] Isolation and regression tests pass for all three vCPPS: the isolation suite passes; the platform smoke check is not done.
- [ ] Demos cover all five sources: four are covered; E is not connected.

### User Story 12

As an infrastructure administrator, I want to view private-extension readiness and health of software system in a separate app, so that I can identify access or connectivity problems before operations.

Planned owner: Tianyi | **Dropped.** The client removed Track 2; no work was done.

## Not merged and not started

| Item | Who | State |
|---|---|---|
| `georgia-tech/usman-doc04-doc06` (`ecaade2`): DOC-04, DOC-06 | Usman | Applied on the branch on 27 Nov as `56b109c`; its `vcpps-api/server.js` change was replaced by Zayn's identical one on `main` (`ec61390`) |
| Merge request 14, `feature/ci-validation-and-baseline-audit`: CI validation jobs and runtime baseline | Niki, 4 commits, 27 Oct | Open |
| `bohan/b03-answer-composer`: first answer composer | Bohan, 6 commits, 3-4 Nov | Superseded by `e664f5d`; four of its fixes were re-applied on the branch |
| Stretch S3: OCR for scanned PDFs (optional local OCR server; off by default) | Bohan `55810a7` | On `georgia-tech/production`: the scanned test PDF is indexed with page and position, marked as read by OCR, and the Documents list shows "OCR text". Not deployed; citations do not show the mark yet |
| Stretch S1: document approval from the UI | Bohan, Tianyi | Tiemac answered on 16 Nov; Zayn's approval API is on `main` (17 Nov) and merged into the branch. Done on the branch: the register keeps upload source, approver, role and where the approval was recorded (`def8f6a`); sync mirrors the platform's approval onto documents, cards and points, and a withdrawal removes a document from search (`91a4ef6`); the Documents list shows the approver. The API is live since 23 Nov. On `georgia-tech/production` since 27 Nov: Usman's live source (`56b109c`) reads the approval (`2915d2c`); a withdrawal leaves search even if Qdrant fails (`6418503`); a Tenant Admin can approve or withdraw from the Workbench Documents panel, written to the platform as the signed-in user and then mirrored into search (`110cf00`). Open: the complete listing is on `main` (Zayn, 26 Nov) but not deployed; not run against the live platform yet |
| Stretch S2: 100 questions in execute mode | Tianyi `db8d9df` `35342d7` | Offline 100-row HTTP plan + execute harness (`run_full_matrix_execute.py`, `100/100` assertions + `74` Seed `SIMULATED` ERP rows) complete; live deployed run awaits `DEP-01` & `Q-07` |
| Stretch S6: AAS hierarchy UI rework & MongoDB throughput KPI | Tianyi `4d748d1` | Scoped MongoDB `vcpps_states` + TimescaleDB factory machine-counter throughput KPI, unit/window/source/timestamp provenance, and empty-window `"No data"` guards done on the branch (`US3`); AAS hierarchy tree remains platform-owned (`US2`) |
| Stretch S4-S5: performance/observability & document scope per module | — | Not started (`S5` awaits sub-plant upload slots in `vcpps-api`) |
