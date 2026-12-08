# RAG Track 1: Delivery Plan, task detail

Status by user story and task is in [delivery-plan.md](delivery-plan.md), which follows the Iteration Plan. This file keeps what that page leaves out: the client's direction, the sprint tables with task descriptions and exit criteria, the test strategy, the handoff package, the definition of done and the final demo script. Effort figures are rough team-hour estimates, not commitments. The client-facing version is [client-plan.md](client-plan.md).

## Tiemac's direction of 31 Oct

Source: `Client Files/TAAIB-vCPPS_Team6347_Architecture_Clarification.pdf`, in reply to the data-flow diagram. Tiemac answered our questions 1 and 2 and asks us to confirm operational details directly with Marek.

**Settled design.**

- Extend the deployed Intelligence Layer: no second orchestrator, no second RAG system.
- Bind or wrap the Seed ports, never clone. DirectorPort → Director, BucketsPort → Buckets, BoosterPort → Booster, EnforcementPort → Enforcement, AnswerComposerPort → StoryGame / answer path, each through a narrow compatibility wrapper. All of them are on the existing Agentic path, ws-c `AgenticService` (**confirmed 3 Nov**).
- ws-d serves R retrieval (`/rag/search`). It is not an alternative owner for Buckets, Booster or Enforcement.
- ws-a stays the authority for identity and for the tenant, site, plant and selected-vCPPS context.
- MongoDB knowledge cards are the system of record, local embeddings are compute, and Qdrant is an index only (vectors, `card_id`, hard scope filters). Replay extends the existing Buckets / evidence records with correlation IDs.
- Preserve the inherited RAG Steps 2-7.

**Verified with Tiemac and Marek, 3 Nov** ([sprint2/baseline-map.md](sprint2/baseline-map.md); `Client Files/DEPLOYED_HOST_TOPOLOGY.md`, `BASELINE_MAP_FEEDBACK.md`):

- We may extend the modules on ws-c, not create new ones, and must not change `/agentic/*`. ws-b may call ws-c on internal routes the gateway does not expose, provided nothing regresses upstream or downstream.
- ws-d's seven-module-style stack stays separate; do not merge the two designs.
- All Intelligence services run on the WebServer VM. Qdrant, embeddings, rag-ingest and any knowledge-card service run nowhere; ws-d's Mongo path is mock. The bucket store is in memory.
- One MongoDB for plant data, on the Database VM. Seed data stays outside `vcpps`. The logical database, collections and replay retention are ours to choose and report before writing. `plant_knowledge` is still only a code default until we decide.
- The topology is confirmed for `main`.

**Decision rule.** Reuse or extend approved infrastructure. A new database or container needs a documented gap and Tiemac's review.

**Order of work.** Trace → inventory → document → bind → validate (V-01, V-02, B-02/B-03, V-03).

**Gate before integration is merged.** No parallel Agentic path, no replacement RAG, no cross-vCPPS leakage, no unapproved persistence.

**Still open.** Tiemac's review of the gaps and our database choice (Q-16), the ERP runtime key (Q-07, not Marek's area) and the test environment (Q-12). The optional read-only MongoDB user and the end of the InfluxDB dual-write are also unanswered.

**V-01 code stage, 31 Oct** ([sprint2/baseline-trace.md](sprint2/baseline-trace.md); code and a local run, not the running stack; not yet reviewed by Tianyi):

- **On ws-c only Buckets, Booster and Enforcement run.** `AgenticService` creates Director, Helpers, Helpers_Utils and StoryGame but never calls them. The evidence plan is a fixed dictionary and evidence arrives in the request body. Confirmed on `main` too.
- ws-c has no A/T/D/R/E plan, no document or ERP evidence, no citation check and no persistent store. So B-02 has to **extend** modules that are unused today, not only wrap them. Tiemac's table of retained behaviour does not match this code; Tiemac confirmed on 3 Nov that extending them is expected.
- ws-c exposes only the three `/agentic/*` routes. Proposed boundary: additive internal routes on ws-c that the gateway does not forward.
- Root compose gives ws-d no environment, so it runs the mock repository. Qdrant, embeddings and rag-ingest are absent from root compose. `plant_knowledge` is an inherited code default.
- W-01's audit and checklist had these wrong. Bohan's correction of 31 Oct was never committed; Tianyi rewrote both files on 11 Nov (`9ebb3f2`), and that version is in the repository. The two sets of changes are compared in [sprint2/baseline-audit-reconciliation.md](sprint2/baseline-audit-reconciliation.md), with Bohan's version kept alongside.

## Descriptive AI and GRASP+RL (D), 4 Nov

**Direction (Dr. Treasure, Teams, 4 Nov).** Checking and closing any gaps in the Descriptive AI and GRASP+RL pipelines is part of our work, so that source D works and gives the RAG accurate functions and features. D is therefore an audit and a fix, not only an adapter binding (D-01).

**Findings, 4 Nov** (code, plus a local run on synthetic telemetry; the live host is not verified), against the Timescale conformance deck slide 17 (MIG-15, MIG-16), slide 20 (A-G03) and `docu/OPEN_POINTS.md` I1, where Gate A and CP01 passed with the model files waived:

- **Anomaly and PdM:** `train_live_anomaly_model()` and `train_live_pdm_model()` exist in `backend/app/live_*_model.py`, but nothing calls them, and no script or deploy step produces `models/live/{anomaly,pdm}/trained_model.pkl` and `scaler.pkl`. Without them the UI says the model is unavailable and shows no score, which meets MIG-16.
- **Forecast:** when the file is missing, scoring trains a model on the same run's data and writes the `.pkl` inside the worker container (no persistent volume; it auto-retrains). It is not a validated, delivered model, and the UI does not say so (MIG-15, A-G03).
- **GRASP+RL:** `_build_grasp_rl_artifacts()` is rule-based ("GRASP+RL-style"); there is no GRASP optimisation or RL training. An unavailable quality yield counts as 0, so the regime becomes "degraded" and policy candidates with numeric improvements are shown. This conflicts with MIG-16 and A-G03.
- **KPIs:** OEE, downtime and quality yield are unavailable on the vCPPS document; throughput reads 0 on the synthetic plant.
- **Workbench:** the D adapter is not bound, so D never reaches the RAG.

Work: DG-01 to DG-03 below; D-01 now depends on DG-01. Live-host check: Q-18.

## Document approval for AI use, 16 Nov

Tiemac's answer to Q-03 (Teams, 16 Nov):

- **Who approves.** A user with the tenant **Admin** role. The role comes from the session user running the selected vCPPS. Today any user who creates front-end scaffolding can upload documents, and every upload is available to AI through the document API.
- **Platform change (Zayn).** A Tenant Admin view of the documents attached to a scaffolding / AAS, with a checkbox to approve a document for AI use. The document API will also return (a) approved for AI, (b) the approver's role (Admin only for now, more roles later), (c) the approver's user ID or name.
- **Two document sources.** AAS manuals are operational manuals tied to an asset, process, SKU or PLC. They are not necessarily in the ERP. Capture documents by **vCPPS ID** and account for both sources, ERP and vCPPS.
- **Workbench.** Tiemac prefers the approve action to sit in the Workbench as well, because it gives a verifiable, trackable audit of the AI's sources.

What this changes for us:

- The platform is the approval authority for AAS documents; ERP `knowledge-governance` is the authority for ERP documents. We read both and keep no approval authority of our own. A document with no approval record is not searchable.
- The register records where a document was uploaded (`source_system`), who approved it, the approver's role, and where the approval was recorded (`approval_source`).
- `sync --approve` and the `approve` command (DOC-04) are interim tools for test data until the platform flag exists.
- Open with Tiemac (Q-19): whether a Workbench approval writes back to the platform, which needs a write endpoint and the Admin role in `/user-context`.

## Findings from the local run, 12 Nov

Local stack on `9be8263` with synthetic data and the Tiemac answer model. The four commits after it (telemetry validation, ERP integration) passed CI and have not been run locally.

- **Client's 100-question list.** The selected sources match the expected sources on 100 of 100. 12 questions are answered with citations, 74 need ERP and are withheld, 14 others are not answered. The rules match the wording of the list.
- **The answer model is the weak point.** The QA-3 harness uses a stand-in model and stand-in stores, so its "answered" results do not carry over. With the Tiemac model, Q093 is never answered and Q008 is answered about 2 times in 3; Q011 was answered 8 of 8.
- **Four-source questions exceed the evidence limit.** Evidence from A, T, D and R together is about 20 KB; the limit is 16 KB (`WORKBENCH_EVIDENCE_BYTE_BUDGET`), and anything over it withholds the answer. Q037 answers only where the limit is raised.
- **Model replies are cut at about 512 tokens** by the Tiemac endpoint. `9be8263` keeps the GenAI Assistant's saved-telemetry answers inside that limit.
- **D numbers mean nothing on synthetic data.** They come from a baseline trained at run time.
- **Tech demo questions** (word for word from the list): Q065, Q001, Q066, Q006, Q011, Q037, then Q010 and Q099 as intended refusals.

## 1. Working model

- **Repository and branches (D-01).**
  - Feature branches come off `georgia-tech/production` in Tiemac's GitLab. Each merge request needs one teammate's review, green CI, and the W-05 regression baseline for anything touching an existing route.
  - GT merges `main` into `georgia-tech/production` about weekly and before every review (`docu/GEORGIA_TECH_BRANCH.md`, since 16 Oct). We never push to `main`; Tiemac reviews and merges, and live deploys run from `main`. The team's GitHub repository mirrors the branch for course review.
- **Calendar.**
  - Sprint 1: 14-27 Oct
  - Sprint 2: 28 Oct-10 Nov
  - Sprint 3: 11-24 Nov
  - 25 Nov-1 Dec: handoff and DD v2 (due 1 Dec)
- **Cadence (Kickoff p.129).** Plan on Monday. Send a short evidence memo each Thursday or Friday. Bring blockers to the weekly client meeting, and review designs with Marek between meetings rather than waiting for Thursday (client request, 23 Oct).
- **Capacity.** About 4 people × 15 h/week, with about 20 % going to course work: roughly 170 h from 31 Oct to 24 Nov. The MVP is planned at about 366 h (99 + 182 + 85). The 31 Oct direction adds about 30 h: V-01 to V-03, a larger B-02 and a larger EV-01. About 151 h are done (DOC-03 merged; W-01 counted as done, with its correction moved to V-01), so about 215 h remain, about 45 h more than the capacity. Dr. Treasure's 4 Nov direction on D adds about 30 h (DG-01 to DG-03), so about 245 h remain, about 75 h more than the capacity. **There is no slack for stretch work: decide what to trim at the team check by 5 Nov.**
- **AI-assisted development (Kickoff p.122).**
  - Agents propose plans and code. A person reviews, runs and explains every change before merge.
  - No credentials, tokens or customer data go into prompts.
  - Meaningful AI assistance is noted in the merge request description.

## 2. Roles (updated 12 Nov, from the commit history)

The areas below are what each person has built, not the split planned on 23 Oct. Each person's tasks and commits are in [delivery-plan.md](delivery-plan.md). Open work keeps the assignments of the sprint tables.

| Person | Area in practice | Open work |
|---|---|---|
| Usman Rashid | **Documents (R), retrieval**: DOC-03 merged; DOC-04 and DOC-06 on a branch | Get DOC-04 and DOC-06 reviewed and merged |
| Tianyi Ma | **Seed integration, CI and Descriptive AI**: W-04, B-01, W-03, D-01, DG-02, DG-03, B-02/B-03 multi-source packet/reply bounds, QA-3/S2 harness, DEP-01 hardening & rollback runbook, W-01 audit & 45/45 licenses | Live DEP-01 (`Q-12`/`Q-16`), live-ERP QA-3 (`Q-07`), client-data `.pkl` placement (`Q-18`). Offline reconciliation & H-01/DD v2 package published in [Tianyi handoff and DD v2 contribution](handoff/2026-12-02-tianyi/README.md) |
| Bohan Zhang | **Document ingestion, context and Workbench UI**: DOC-01, DOC-02, U-01b, W-05, U-02, U-03, U-04, CI fixes, weekly merges of `main`, local demo, plan and client documents | V-03 to Tiemac, H-01 handoff, demo |
| Keyang (Niki) Lyu | **Orchestration on the existing Agentic path, telemetry and ERP**: C-01, C-02, B-02, B-03, replay (EV-01), T-01, E-01 and E-02 code | ERP live proof/governance activation review (Q-07); shared DEP-01/DG-03; final QA-4 lead and H-01 inputs. L-01/QA-1/QA-2 engineering completed; [Niki handoff and DD v2 contribution](handoff/2026-12-02-niki/README.md) |

## 3. Sprint plan

### Sprint 0, before 14 Oct (historical)

| Task | Owner |
|---|---|
| Submit Development Readiness: these specs, `AGENTS.md`, first-task plan review | All |
| Send all open questions (README §6) to Tiemac; ask for the test vCPPS and documents (Q-04) and the vcpps-api key (Q-05) | Bohan |
| Go/No-Go review (Tue 13 Oct): walk through the scope, this plan and the role split | All |

### Sprint 1, 14-27 Oct: "Documents in; integration design agreed"

**Goal.** Sample manuals for 3 vCPPS are indexed in MongoDB and Qdrant on the local stack. The Seed is in the repo and its tests run in CI. The context spine is enforced in code. The integration design with the existing seven-module path is agreed with Tiemac.

| ID | Task | Owner (who did it, for finished work) | ~h | Depends on | Status |
|---|---|---|---|---|---|
| W-01 | **Baseline audit on the running stack.** Complete the Seed `BASELINE_AUDIT_CHECKLIST.md` (entry points, routes, collections, seven-module functions) and write `baseline-audit.md`. Before merge, cover all 15 items of Handoff §2, including the DAI/GRASP and ERP access paths, the Vue route tree and state owners, and the open-source licence inventory. | Tianyi (+ all) | 8 | — | **Completed** (`ce57070`, corrected by `V-01` in `9ebb3f2`; `scripts/track1-review/license-inventory.csv` verified across all `44` declared components with `0` `UNKNOWN` on `feature/tianyi-sprint3-hardening-qa`) |
| W-02 | Remove the hard-coded LLM URL and token from `backend/app/llm.py` and `backend/app/agentic_service.py` (read from env) | Tianyi | 3 | — | **Completed** |
| W-03 | **CI test stage** in `.gitlab-ci.yml`, separate from the deploy jobs: backend pytest, ws-d tests, rag-ingest and embeddings tests, Seed tests + fixture matrix + failure permutations, secret scan, dependency scan (CP05 §10), `npm run build` | Tianyi; CI fixes Bohan (`f152294`, `c82bd9e`) | 8 | W-04 | **Working since 11 Nov (`c82bd9e`, `9ebb3f2`), hardened on `feature/tianyi-sprint3-hardening-qa`.** Until 8 Nov `.gitlab-ci.yml` was invalid at line 105 and pipeline #1085 failed on the configuration. Now the file parses (`f152294`, 8 Nov), Marek turned on instance runners (10 Nov), and the test jobs pass all five jobs (`c82bd9e`); `feature/tianyi-sprint3-hardening-qa` adds `ws-b` tests, `W-05` legacy goldens, `100/100` ws-c Director matrix, `DG-03` `--smoke-test --verify-contracts`, five-source E2E check, all 6 service requirement files in `pip-audit`, and `npm audit --omit=dev` |
| W-04 | **Vendor the Seed**: backend to `services/five-source-workbench/`, test data, docs, and the Vue module to `frontend/src/modules/five-source-workbench/`; fix known `vue-tsc` errors | Tianyi (`f4dd5a8`) | 6 | — | **Completed** (22 Oct) |
| W-05 | **Map Steps 2-7 and both seven-module paths; record the regression baseline** (client feedback). Trace Guided Workflow Steps 2-7 (`frontend/src/views/ContextSelector.vue`) to the compute runs and to the GenAI Assistant (`frontend/src/composables/useGenAi.ts`): ws-c `/agentic/explain\|recommend\|draft-logic` → `AgenticService` (`backend/app/agentic_service.py`, `backend/app/rag/agentic_*`), and `/api/rag/query` → ws-b → ws-d `/rag/retrieve` (`rag_orchestrator.py`). Record the responses of these routes on fixed contexts as golden files; rerun after every change. | Bohan | 8 | — | **Completed** (25 Oct, `66533aa`) |
| IR-01 | **Integration design session with Marek** (client request). Agenda: read-only context; which seven-module path the workbench flow runs through (ws-c `AgenticService` or the ws-d orchestrator; reopens D-04); how Steps 2-7 outputs feed T and D; where DOC-03 plugs in; whether Kickoff p.80 criteria 3-4 (hierarchy; D+GRASP and throughput KPI from MongoDB) are covered by Tiemac's main-line work | All | 2 | W-05 | **Held** 27 Oct (arranged by Tianyi). Tiemac answered the path and storage questions on 31 Oct; remaining items move to V-01 and V-02. Decisions are in `sprint1/ir-01-brief.md` |
| DOC-01 | **RAG storage and ingestion skeleton (fixture source).** Card in §4. | Bohan | 30 | — | **Completed** (19 Oct; criteria 1-7 met on the local stack, 8 waits for W-03) |
| DOC-02 | **Embeddings service** (`services/embeddings`): `/embed`, `/tokenize`, `/health`, bge-small baked into the image | Bohan | 8 | Q-10 | **Completed** (19 Oct) |
| C-01 | **Identity and context authorisation bindings.** `IdentityPort` → `HostIdentityAdapter`; `ContextAuthorizerPort` → `HostContextAuthorizer` (ws-a check, fail-closed) | Niki (`1a9c24d`); ws-b enforcement Bohan (`30a5b10`); tests Tianyi (`ce57070`) | 12 | — | **Completed** |
| C-02 | **Test data.** 3 vCPPS (2 tenants), 3-5 text PDFs each, one canary document per vCPPS, one scanned PDF, `manifest.json` files, 20 questions with known pages plus 5 out-of-scope questions | Niki (`1a9c24d`) | 8 | Q-04 | **Completed** (21 Oct, `services/rag-ingest/fixtures/synthetic/`) |
| U-01b | **Workbench context, read-only** (client feedback; Handoff Phase F, CP05 §1). Tenant from `/intelligence/api/session`; vCPPS and modeling context from Guided Workflow Steps 1-7, passed from `App.vue`. Remove the editable tenant/site/plant/vCPPS inputs in the Seed `ContextHeader.vue` and the hard-coded fallbacks in `App.vue` (`workbenchContext`, `workbenchActor`); block until the workflow is complete; failed live calls become gaps, never `DemoWorkbenchApi` data; policy editing stays disabled. | Bohan | 6 | U-01 | **Completed** (25 Oct, `34bcf7b`) |
| | **Sprint 1 total** | | **≈ 99** | | |

**Exit criteria (Sprint 1 review, 27 Oct):**
1. `rag-ingest sync --source …` indexes the synthetic corpus for all 3 vCPPS. Each card has every field in data-model §2.2, and the Qdrant point count equals the active card count for every document. *Run this before the review.*
2. Re-running is a no-op. A changed file supersedes the old version. The scanned PDF ends `failed / PARSE_EMPTY` with zero cards and zero points.
3. CI is green: Seed tests, fixture matrix, failure permutations, rag-ingest and embeddings tests, frontend build, secret and dependency scans.
4. Authorisation tests pass:
   - own vCPPS → allowed
   - another tenant's vCPPS → `CONTEXT_UNAUTHORIZED`
   - ws-a down → `CONTEXT_CHECK_UNAVAILABLE`
5. `backend/app/llm.py` contains no credential.
6. The IR-01 decisions are recorded in README §4, and the W-05 golden files are committed.

**Demo:** an ingestion run with the MongoDB and Qdrant contents side by side, the CI pipeline, and the W-05 map.

### Sprint 2, 28 Oct-10 Nov: "Workbench on the existing path; ask and cite; ERP connected"

**Goal.** The deployed path and data stores are verified with Marek first. Then manual-lookup questions are answered with correct citations through the existing seven-module path and the Vue workbench. T and D come from the Steps 2-7 outputs. ERP is connected with live data. Every answer can be replayed. The review package goes to Tiemac before integration is merged.

| ID | Task | Owner (who did it, for finished work) | ~h | Depends on | Status |
|---|---|---|---|---|---|
| V-01 | **Trace and inventory on the running stack** (Tiemac steps 01-02). Confirm the ws-a, ws-c and ws-d call graph and entry points from the deployed code and containers. Locate the inherited Steps 2-7, MongoDB cards, Qdrant, embeddings and Buckets. List the deployed function behind each Seed port and how a wrapper reaches it. Correct W-01's `baseline-audit.md`. Read-only: no provisioning and no writes. | Tianyi + Bohan | 8 | W-05 | **Completed** (`sprint2/baseline-trace.md` 31 Oct; topology confirmed 3 Nov §7a; Tianyi review and `baseline-audit.md` correction merged in `9ebb3f2`, 11 Nov) |
| V-02 | **Verified baseline map with Marek** (Tiemac step 03). Per component: server, logical database, collections, endpoints, model and dimension, persistent volumes, audit store, indexes and retention. Any new database or container is listed here as a documented gap for Tiemac's review. | Bohan + Tianyi | 4 | V-01, Q-15 | **Confirmed** 3 Nov (`sprint2/baseline-map.md`). Remaining: agree our database, collections and TTL and send them with the container gaps (Q-16) by 5 Nov |
| B-02 | **Bind the Seed ports to the existing Agentic path** (Tiemac step 04; Seed end to end, 27 Oct). The Seed `WorkbenchExecutionService` runs every workbench query. DirectorPort → Director, BucketsPort → Buckets, BoosterPort → Booster, EnforcementPort → Enforcement, HelpersPort and filters → Helpers and Helpers_Utils, each through a narrow compatibility wrapper around the module on the path V-01 confirms (diagram label ws-c). Bind or wrap, never clone. Re-point DirectorPort away from `WsDDirectorAdapter` by extending the existing Director with the A/T/D/R/E plan and reason codes from ORC-01, so only one Director remains on the workbench path. Replace only the development stubs (`development/stubs.py`, the `Development*` assignments in `workbench_bindings/__init__.py`). ws-d keeps R retrieval and legacy `/rag/query`. Work on a feature branch; merge after V-03. | Niki | 24 | V-01, Q-15, W-05 | **Done on `georgia-tech/production`** (Niki, `e664f5d`, 5 Nov): ws-b forwards plan, execute and replay to ws-c `/internal/workbench/*`; the existing Director, Helpers, Buckets, Booster, Enforcement and StoryGame run every Workbench query. Merged before V-03, not on `main` |
| B-03 | **Answer composition through the Seed AnswerComposerPort, bound to the StoryGame / answer path** on the same Agentic path (Handoff Phase C), with no shortcut answer path: StoryGame returns a clarifying question when evidence is ambiguous; otherwise citation prompt, LLM call, post-answer citation check through the existing Enforcement, extractive fallback. The no-evidence path makes no LLM call, names the scope searched and asks for a document upload or approval (Deck v2 s.40). | Niki (in the B-02 merge); checks Bohan | 14 | B-02, Q-06 | **Done**: the answer path is part of Niki's merge (`compose_grounded_answer`, citation check, no-evidence path). Local run on `2d2bffd`, 8 Nov: Q001, Q002, Q004 and Q066 answered with citations (`sprint2/v03-review-package.md`). The `bohan/b03-answer-composer` branch is superseded and will not be merged |
| T-01 | **T through the Seed telemetry adapter, bound to the existing path**: the Step 7 telemetry window for the selected vCPPS, as the GenAI Assistant passes `telemetry_data` today; read-only, with freshness | Niki | 8 | V-01 | **Done** (`bf28151`, `7f14359`, 3-4 Nov; validation `0136a73`, 12 Nov): saved Step 7 window through ws-a `/api/telemetry-evidence`, exact saved run and window. Local run 12 Nov: Q006 answered from 6 telemetry records in 4 of 4 runs |
| D-01 | **D through the Seed Descriptive AI adapter, bound to the existing path**: `model_outputs` of the models selected in Step 2 and `grasp_rl_artifacts`, scoped by Steps 3-6 (goals, stream, horizon, SKUs), as the GenAI Assistant passes them today. Each D evidence record carries its real provenance and status from DG-01 (model, rule-based, runtime-trained or unavailable) | Tianyi | 8 | V-01, DG-01 | **Done on `georgia-tech/production`** (`157d04e` / `9ebb3f2`, 11 Nov), with staleness attribution/`D_SAVED_RUN_STALE` gate added on `feature/tianyi-sprint3-hardening-qa`. `SavedRunDescriptiveAdapter` reads saved Step 7 run context + `evidenceOnly=true` dashboard/pipeline outputs; Q008 (`A+T+D`) and Q093 (`A+T+D+R`) answered with citations and provenance in the harness, which uses a stand-in answer model. With the Tiemac model on the local stack (12 Nov): Q011 answered 8 of 8, Q008 about 2 of 3, Q093 never (withheld as not covered) |
| DG-01 | **Gap audit of the Descriptive AI and GRASP+RL pipelines** (MIG-15; Dr. Treasure, 4 Nov). Per module (anomaly, forecast, PdM, KPIs, GRASP+RL): what runs, input contract from Timescale, output fields, provenance shown in the UI, status when inputs or model files are missing, and the gap with a proposed fix. First findings are in the D section above. Ask Marek what `/app/models/live/` holds on the Intelligence host (Q-18) | Tianyi + Bohan | 8 | Q-18 | **Audit and per-model MIG-15/MIG-16 input contracts completed** (`sprint2/dg01-d-gap-audit.md`, 11 Nov; `15/15` contract cases verified). External platform check `Q-18` (live WebServerVM `/app/models/live/` contents) remains open with Marek |
| DG-02 | **Non-misleading D statuses** (MIG-16, A-G03): GRASP+RL reports the regime as unavailable and proposes no policy candidates when its inputs are unavailable, instead of treating them as 0; GRASP+RL and runtime-trained forecast are labelled as such in the dashboard, the GenAI Assistant and D evidence. Fixes to existing code, so they can go to `georgia-tech/production` with tests | Tianyi | 6 | DG-01 | **Done on `georgia-tech/production`** (`157d04e` / `9ebb3f2`, 11 Nov), hardened with empty/sparse/scope `MIG-15/16` guards on `feature/tianyi-sprint3-hardening-qa` (`38/38` backend/adapter tests + `26/26` frontend tests) |
| DOC-03 | `QdrantMongoRepository`: ws-d `/rag/search` and `/rag/cards` with mandatory filters, MongoDB re-check and `searched_scope` (api.md §3.1). It replaces `MockMongoRepository` behind the existing `KnowledgeRepository` interface, and the Seed R adapter (`bindings.json`) calls the same routes, so the workbench, legacy `/rag/query` and the GenAI Assistant read the same documents with unchanged contracts. | Usman (Bohan backup) | 12 | DOC-01, DOC-02 | **Merged** 28 Oct (`ef8d767`); default stays `RAG_REPOSITORY=mock`. Use on a shared environment waits for V-02. `DOC03.md` still cites team documents and needs rewording |
| DOC-04 | rag-ingest **live source**: vcpps-api list and download (plant-level slots per `docu/AAS_DOCUMENT_UPLOAD_GUIDANCE.md`), plus the `approve` and `retire` commands | Usman | 8 | Q-05, V-02 | **On a branch, not merged** (`georgia-tech/usman-doc04-doc06`, `ecaade2`, 12 Nov, CI green): live source and the `approve` and `retire` commands. The commit also adds a `strict` option to the documents route in `vcpps-api/server.js`, a platform file, so it needs Tiemac's review. A live sync still waits for Q-16 |
| DOC-06 | **Retrieval tuning** on the 20-question set: `top_k`, `RAG_MIN_SCORE`, a chunk-size check; record the values in the decision log | Usman | 6 | DOC-03, C-02 | **On the same branch** (`ecaade2`): a retrieval evaluation script. Not merged |
| EV-01 | **Replay** through the Seed audit store and replay route, persisted by extending the existing Buckets / evidence records with correlation IDs (Tiemac, 31 Oct): authorisation against the stored context, `/evidence/{id}`. Record fields per Deck v2 s.38: intent, source plan, trace, policy, gaps, answer, release/model/service/UI versions. `moduleId`/`submoduleId` do not apply at plant-level slots. The existing store is in memory, so persistence is a documented gap for Tiemac's review. Namespace, collection, indexes and retention are ours to choose (3 Nov) on the Database VM MongoDB outside `vcpps`; shared environments keep the store in memory until Tiemac has seen the choice (Q-16). | Niki (replay, in the B-02 merge) | 10 | B-02, V-02, Q-11 | **Partly done**: replay by correlation ID works from the in-memory Agentic Bucket job (24 h, rechecks membership); local run 8 Nov returned the same answer, 404 for unknown IDs. Durable persistence waits for the database choice (Q-16) |
| E-01 | **ERP Source 5 with live data, through the Seed ERP adapter** (Kickoff p.80 #7; ERP Source-5 RAG API Integration Guide, Version 2, contract 1.1 / ERP 8.5.2: `Client Files/TAAIB-vCPPS_Platform-ERP-Source5-RAG-API-GT-Track1-Development-Guide-Version2.pdf`, which supersedes the earlier 8.4.8 PDF; `ERP Platform RAG API Integration Guide.md` is only a summary of it). This guide is the ERP handoff. Start by downloading Developer Package 1.1 from the ERP Developer Handoff page or `https://erp.tiemac.com/contracts/erp-source5/v1.1/` (Word contract, OpenAPI, resource catalog, module/API catalog, Quick Start, 100-question validation matrix, developer ZIP; guide p.8-11): the Word contract is the human guide, the OpenAPI and examples are the implementation source. Our ERP accounts are in the Tiemac Internal tenancy (guide p.6, p.13). `deploymentCode` and `X-API-Key` held server-side only; `GET /handshake` fails closed on a version mismatch; `/modules` and `/resources` build the allowed registry without PROHIBITED resources; LIVE resources fetched at reasoning time, INDEX resources kept current through `/changes`; `POST /context`; EvidenceBlock with realityClass, freshness and authoritativeSource; `POST /rag-audit` with the correlation ID. First proof (guide p.13): `/handshake`, `/modules`, `/resources`, one live module call, one composite request, one audit callback and one diagnostics record. Use the Seed simulators until the Q-07 runtime key is issued. | Niki (`23bc095`) | 20 | Q-07 (runtime key and `deploymentCode` only) | **Code merged 12 Nov, no live data**: server-side tenant and vCPPS mappings, policy discovery, contract provenance and freshness checks, change feed and the evidence-use callback, tested against synthetic contract fixtures. Disabled until configured; the first proof against the live ERP waits for the runtime key (Q-07) |
| DEMO-01 | **Demo environment and data**: the environment from Q-12; otherwise the local stack plus a recorded Step 2-7 run (telemetry window and model outputs exported read-only, labelled as recorded) and the Q-06 LLM endpoint. The local stack has no Timescale/Influx and cannot run the Ministral GPU model. | Bohan | 6 | Q-12, Q-06 | **Done locally**: the local stack runs `georgia-tech/production` (`9be8263`) with production-like identity and synthetic data (no Q-12 environment). Tech demo questions chosen from the client's list on 12 Nov: Q065, Q001, Q066, Q006, Q011, Q037, then Q010 and Q099 as intended refusals |
| ORC-01 | `Director.plan_sources()`, `director_rules.json` and `/rag/plan`, with a script that runs the 100 matrix rows in plan-only mode and reports agreement per source | Niki (ws-c rules, `e664f5d`); matrix check Tianyi | 14 | W-04 | **Completed** (`9ebb3f2`): ws-c `AgenticDirector.plan_sources()` matches `100/100` matrix rows (`scripts/track1-review/run_director_matrix.py`) and selects `R` on `20/20` answerable document questions (`scripts/workbench-answer-check/run.py`) |
| B-01 | **Mount the Seed router in ws-b** and bind the ports, the A and R adapters (`bindings.json`), the normalisation helper (`utils.py`) and the Seed audit store (in memory until V-02) | Tianyi | 16 | ORC-01, C-01 | **Completed** |
| U-01 | **Vue workbench tab** inside `App.vue`: tiles, why-sources panel, trace, answer with citations, evidence inspector, replay panel | Tianyi (vendored Seed module, `f4dd5a8`); context rework Bohan | 18 | W-04 | **Completed** (context reworked by U-01b) |
| V-03 | **Return for review before integration is merged** (Tiemac's four items): revised `.drawio` (solid deployed, dashed planned); baseline map (ports, hosts, databases, endpoints); evidence and replay example (correlation ID and provenance); regression results for Q001, Q006, Q093, Q010 and Q099 from the feature branch. Label simulated or recorded evidence as such. | Bohan (lead) + Niki | 6 | V-02, B-02, B-03, T-01, D-01, EV-01, E-01 | **Drafted** 8 Nov (`sprint2/v03-review-package.md`): 8 Nov diagram, baseline map, evidence and replay example, matrix regression and W-05 goldens 12/12. To send to Tiemac after the team check |
| | **Sprint 2 total** | | **≈ 196** (48 h already done early; DG-01 and DG-02 added 4 Nov) | | |

**Exit criteria (Sprint 2 review, 10 Nov):**
1. On the local stack or the DEMO-01 environment, Q001, Q002, Q004 and Q066 are answered through the existing seven-module path, with citations to the correct document and page for each vCPPS whose documents cover them.
2. On the 20-question set, the correct document and page appear in the top 5 for ≥ 80 % of questions. All 5 out-of-scope questions return `R_NO_SCOPED_EVIDENCE` or `R_NO_MATCH` **without** an LLM call.
   *Synthetic run, 1 Nov: top 5 is 20/20. The out-of-scope questions return `R_NO_MATCH`, but after an LLM call, because a score threshold cannot separate them; see `sprint2/baseline-trace.md` §9. Team decision needed.*
3. The plan-only matrix report from the existing Director: A selected in 100/100 rows, R agreeing in ≥ 90/100 rows, every mismatch listed with a fix or a waiver.
4. Replaying a correlation ID shows the same plan, evidence and answer. Replay as another tenant returns 403.
5. Q006 is answered from the Step 7 telemetry window, or shows a no-data gap where there is no telemetry.
6. Q010 is answered with live ERP evidence, and its correlation ID appears in the ERP diagnostics log. Simulator evidence, marked as such, is acceptable only if the Q-07 runtime key has not been issued.
7. The W-05 golden responses for `/rag/query` and `/agentic/*` still match.
8. The baseline map is agreed with Marek, and nothing was provisioned or written on a shared environment before that.
9. The V-03 package is with Tiemac, and the gate holds: no parallel Agentic path, no replacement RAG, no cross-vCPPS leakage, no unapproved persistence.
10. The DG-01 audit is written up, and no D output shows a fabricated or misattributed score (DG-02): unavailable inputs give an unavailable status, and rule-based or runtime-trained results are labelled.

**Demo:** the revised diagram and baseline map, then Q001, Q006 and Q010 through the workbench, and one replay.

### Sprint 3, 11-24 Nov: "Prove it and ship it"

**Goal.** The MVP is deployed, or is ready for Tiemac's merge if Q-12 gives no test environment, and the handoff package (§6) is complete. Stretch work starts **only** after the week-5 check that the Sprint 2 exit criteria still hold.

| ID | Task | Owner (who did it, for finished work) | ~h | Depends on | Status |
|---|---|---|---|---|---|
| E-02 | **ERP in the workbench flow**: the Director selects E with reason codes, and Helpers call it within the vCPPS's `deploymentCode`. ERP trace, freshness, realityClass and policy results appear in the trace and the answer evidence. `knowledge-governance` is checked for document AI-eligibility (Q-03). | Niki | 10 | B-02, E-01 | **Routing integrated; offline governance extension published** at `2efa90e`, [MR !69](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/merge_requests/69): ERP-origin R exact document/hash/version binding, policy/eligibility checks before reasoning and release, revocation/redaction and legacy-bypass tests. Feature not yet integrated; live binding/key/policy/diagnostics remain open (Q-07). See [Niki handoff and DD v2 contribution](handoff/2026-12-02-niki/README.md) |
| L-01 | **Harden legacy `/rag/query`**: add the authorisation checks and the `plantId` → `vcpps_id` shim (api.md §6). Re-test the GenAI Assistant. **Must merge before DEP-01.** | Niki | 5 | C-01, DOC-03 | **Completed and published**: `1a59cb8` merged as `b28203f` (17 Nov); final local feature legacy goldens remain 12/12. Live authenticated GenAI acceptance remains separate. |
| U-02 | **Documents**: status list in the UI, ws-b `/rag/documents` and `/rag/documents/{id}/file`, citations that open the PDF at the page | Bohan | 8 | DOC-03 | **Code done**, on `georgia-tech/production` (`aa671a7`, 11 Nov), CI green; not on `main`. ws-d private register and file routes, ws-b `/rag/documents` and `/rag/documents/{id}/file`, Documents panel in the governance view, citations open the PDF at the cited page. No persistence added: reads the existing document records; a file is served only for an indexed, approved PDF whose SHA-256 matches. Open: where ws-d runs on the mock repository the register reports unavailable, and the location of the production PDF files is a question for Tiemac |
| U-03 | **Seed governance views**, moved from stretch S1 on 27 Oct because the Seed is used end to end: the vendored `ModeTabs.vue` (Operator, Developer, Admin, Evidence Export), `SourceReadinessPanel.vue` (credential and mapping status), `PolicyAdminPanel.vue` read-only, evidence export as JSON, all fed by the live bindings | Bohan | 8 | B-02, U-02 | **Code done**, on `georgia-tech/production` (`aa671a7`, 11 Nov), CI green. The vendored views already run on the live bindings; the one change is that a failed policy read is shown inside the policy panel. Open: policy profiles return 501 until an admin authorizer is bound; which platform role is the Workbench admin is a question for Tiemac |
| U-04 | **Machine names next to IDs** (Marek, 9 Nov; Michael saw "M1" without a name at the meeting). Where the Intelligence UI shows a machine, sensor or actuator ID, show the friendly name from the vcpps-api catalogs (`bp/catalog` and `ambp/catalog` return `id` and `name`; ws-a already proxies them), looked up by `id`; A's `resolve_asset` evidence carries the name too. First confirm which screen showed "M1". Details: [sprint2/baseline-map.md §3](sprint2/baseline-map.md#3-sources) | Bohan | 3 | — | **Code done**, on `georgia-tech/production` (`aa671a7`, 11 Nov), CI green. "Name (ID)" from the vcpps-api catalogs in the plant hierarchy, the saved telemetry evidence and the Workbench telemetry source; the ID alone where the catalog has no name. Seen on the local stack on 12 Nov (Plant Hierarchy and telemetry answers). Open: which screen showed "M1" is unconfirmed |
| DEP-01 | **Deploy according to the baseline map** (V-02). Reuse or extend what the map shows. Add `qdrant`, `embeddings` or `rag-ingest` to the root `docker-compose.yml` that CI deploys from `main`, on the internal network only, only for gaps Tiemac has reviewed (`intelligence/docker-compose.intelligence.yml` is not what CI deploys). Set platform env. Set `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY`, `TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER` and `TAAIB_WORKBENCH_VERIFY_TLS` to true (CP05 §9; ws-b defaults the first two to false) and check them at start-up. Release label in `/intelligence/health`, post-deploy smoke (Kickoff p.47-48), ingest the real documents. | Tianyi + Niki | 12 | V-02, V-03, Q-10, Q-12, L-01 | **Code-side hardening & non-destructive rollback runbook complete on `5a9071c`** ([dep01 notes](handoff/2026-12-02-tianyi/dep01-security-and-release-notes.md)): `CP05 §9` production startup fail-fast switches, dead `identity.py` removal, `release_version` parity across `ws-a`/`ws-b`/`ws-c` `/health`, `L-01` merged (`b28203f`), and `<2 min` / `<5 min` rollback checklist (`dep01-deployment-and-rollback-checklist.md`). Root `docker-compose.yml` edits and live deploy wait for `V-03`, `Q-12`, and `Q-16` |
| QA-1 | **Isolation and leakage suite**, automated (§5) | Niki | 8 | C-02, B-02 | **Completed and published**: `8aa0e6a` / `f6bb08e`. Revalidated in the December 2 failure runner, with six directed canaries and three new native-index ERP-document governance checks; synthetic stores/native Qdrant Local, no deployed acceptance. |
| QA-2 | **Failure permutations** for every source, including stale data and unavailable sources; for ERP also 401, 403 prohibited resource, 404 and missing data, each shown as a gap (architecture §8) | Niki | 8 | B-02, E-02 | **Completed and published**: `5e6b709` / `8561059`. December 2 failure runner passes 360 overlapping pytest cases plus 41 repository cases; screenshots for all five unavailable sources and ERP audit/governance states in [Niki handoff and DD v2 contribution](handoff/2026-12-02-niki/README.md). No live outage acceptance. |
| QA-3 | **Matrix** with the Seed regression harness: plan-only report for all 100 rows, plus execute mode for the Handoff §9 representative rows Q001, Q006, Q093, Q010 and Q099. First run on the feature branch for V-03 (simulated ERP evidence labelled if Q-07 is still open); final run on the deployed stack with live ERP; waiver file | Tianyi | 6 | T-01, D-01, E-01; final run DEP-01, E-02 | **Reconciled `5a9071c` matrix report published** ([qa3-matrix-report.md](handoff/2026-12-02-tianyi/qa3-matrix-report.md)): `100/100` `ws-c` Director plan (`0` waivers), `100/100` HTTP execute contract assertions (`19` cited answers including `Q001, Q006, Q008, Q011, Q037, Q066, Q093`; `81` `0`-LLM refusals including `Q010, Q099`; `200`/`403` replay), `10/10` demo + Contract-1.1 `Source5Adapter` rehearsal, and `74` labelled Seed `SIMULATED` ERP rows. Final deployed live-ERP run waits for `DEP-01` and `Q-07` |
| QA-4 | **Regression and acceptance evidence**: the W-05 golden responses for `/rag/query` and `/agentic/*`; evidence for Kickoff p.80 criteria 1, 3 and 4 (release hash, hierarchy tree vs API payload, D+GRASP pipelines and throughput KPI source); the smoke checklist for login, navigation, AAS and subscription screens, dashboard, Guided Workflow and GenAI Assistant, with screenshots (Kickoff p.77) | All (Niki leads) | 8 | DEP-01 | **Feasible offline verification/evidence complete** for feature `2efa90e`: 709 broad tests, 51 frontend tests/build, 12 goldens, 100 Director source sets, six representative HTTP cases and ten labelled browser cases. Full authenticated platform smoke/hierarchy/analytics evidence remains pending the final agreed release/environment. See [Niki handoff and DD v2 contribution](handoff/2026-12-02-niki/README.md) |
| DG-03 | **Model files for anomaly, forecast and PdM** (I1, MIG-15): train offline with the existing trainers on the validated Timescale contract, backtest, version and review the results, then deploy to a persistent volume reviewed by Tiemac; or recover earlier files if Q-18 finds them. Forecast scores only from a validated file, or is labelled as a runtime baseline. The file location is a documented gap for review | Tianyi + Niki | 16 | DG-01, Q-18 | **Offline canonical `.pkl` trainer, `TAAIB_MODELS_LIVE_DIR` loader & `15/15` `MIG-15/MIG-16` contract checks complete on `5a9071c`** ([dg03 provenance report](handoff/2026-12-02-tianyi/dg03-descriptive-ai-provenance.md)). Mounting client-data `validated_model_artifact` `.pkl` files on WebServerVM persistent volume waits for `Q-18` and Tiemac review |
| H-01 | **Handoff**: the handoff package in §6, plus DD v2 inputs | All (Bohan leads) | 12 | — | **Niki and Tianyi contributions published**: [Niki handoff and DD v2 contribution](handoff/2026-12-02-niki/README.md) and [Tianyi handoff and DD v2 contribution](handoff/2026-12-02-tianyi/README.md) supply `DD v2` text, code/port maps, operational/rollback runbooks, `QA-3`/`QA-4` & `DG-03` reports, `45/45` SPDX licenses, API/replay/audit examples, and owned limitations. Bohan leads full-team assembly and submission |
| | **Sprint 3 MVP total** | | **≈ 104** (DG-03 added 4 Nov; U-04 added 9 Nov) | | |

### Stretch, in order, only after the week-5 check

Same list as the client plan. Track 2 is dropped, and ERP live data moved into Sprint 2 (E-01).

| ID | Stretch goal | Owner | Depends on |
|---|---|---|---|
| S1 | Document approval from the UI. Q-03 answered 16 Nov; Q-19 answered by Zayn's `bcdbbe3` on `main` (17 Nov): document list returns `approvedForAi`, approver role, ID, name and time; `/user-context` returns `role`; `POST …/ai-approval` writes back to the same record. **Done on the branch**: `def8f6a` (register fields, Documents panel), `91a4ef6` (sync mirrors the platform approval; Admin role and approver required; withdrawal clears; `--approve` refused for such a source). 23 Nov: the API is live on `api.tiemac.com` (Zayn); local branch `bohan/s1-live-approval` (Usman's branch merged) maps the five fields in the live source: a missing or non-boolean flag is not approved, empty strings are absent fields; checked on the live rows. The live API has no `?strict=true` listing (Usman's vcpps-api change), so the live sync stops before indexing until Tiemac takes it (Q-20). Pushed 27 Nov to `georgia-tech/production` (`56b109c`, `2915d2c`, `6418503`, `110cf00`, on top of the merge of `main` `0058ae2`). Workbench approve action: ws-a `/api/session` returns the platform `role` and user ID; internal ws-a route writes `ai-approval` as the session user after its own Admin and vCPPS-membership checks; ws-b `POST /rag/documents/{id}/ai-approval`; ws-d mirrors the recorded answer (approval: index first; withdrawal: register and cards first); Documents panel button for Admins. Tests: backend 410, ws-b 129, ws-d 39, rag-ingest 80, frontend 47. Open: Q-20; a run against the live platform | Bohan + Tianyi | U-03, live source |
| S2 | All 100 matrix questions in execute mode on the deployed stack, with reviewed waivers (HTTP harness ready on `feature/tianyi-sprint3-hardening-qa`: `scripts/track1-review/run_full_matrix_execute.py --base-url ...`) | Tianyi | DEP-01, E-02 |
| S3 | OCR for scanned PDFs (OpenDataLoader hybrid mode, local). **Code done 16 Nov, local, not pushed**: `INGEST_OCR_URL` (off by default), optional `rag-ocr` service in the local stack, `parser.ocr` on the document record, `OCR_ERROR` failure code; 72 tests pass and the scanned fixture is indexed end to end. The Documents panel shows "OCR text" (ws-d register field `ocr`). Open: the mark on citations | Bohan | DOC-01 |
| S4 | Performance and observability: latency and concurrency of search and execute, MongoDB and Qdrant load, logs in the platform's format (Seed known limitations §11-12) | Niki | DEP-01 |
| S5 | Document scope per machine or module (Kickoff p.60 #02), once vcpps-api can attach documents below plant level | Usman | Tiemac upload API |
| S6 | AAS hierarchy UI rework (Kickoff p.51-52) and MongoDB throughput KPI (Kickoff p.53-56), where IR-01 shows they are not covered by Tiemac's main-line work | Tianyi + Niki | IR-01, MVP green |

**Exit criteria (final review, end of week 6)** are the MVP definition of done in §7.

## 4. First implementation task: DOC-01, RAG storage and ingestion skeleton

**Completed on 19 Oct** (`d2aa87a`..`b4474eb` on `georgia-tech/production`). The card is kept for reference.

**Why first.** Every MVP capability depends on real, scoped, indexed documents. It touches no existing route, so the regression risk is low.

**In scope:**
- `intelligence/docker-compose.rag-local.yml` with local `mongo`, `qdrant` (pinned tag), `embeddings` (from DOC-02) and the `rag-ingest` image (Python 3.11 + Java 17 JRE + `opendataloader-pdf` at a pinned version).
- `services/rag-ingest/` with:
  - `ids.py`: data-model §1
  - `registry.py`: `rag_documents` and the state machine in data-model §6
  - `source_fixture.py`: folder + `manifest.json`
  - `parser_odl.py`
  - `chunker.py`: data-model §4
  - `embed_client.py`
  - `indexer.py`: create the collection and payload indexes if missing, upsert, delete by `doc_id`
  - `cli.py`: `sync`, `status`
- Tests:
  - unit tests for the chunker (heading boundaries, 350/480-token limits, table split with header repeated, ≤ 2 pages, `locations`), the IDs and the registry transitions
  - one integration test that ingests 2 text PDFs and 1 image-only PDF

**Out of scope:** the live vcpps-api source (DOC-04), the search API (DOC-03), the `approve` and `retire` commands (DOC-04), any UI, any deployment change.

**Acceptance criteria:**
1. `docker compose -f intelligence/docker-compose.rag-local.yml up -d mongo qdrant embeddings` brings all three up healthy. Host ports are published only in this local file.
2. `rag-ingest sync --tenant tenant-A --vcpps vcpps-line-01 --source /fixtures/tenant-A/line-01 --approve --by test@example.com` exits 0 and prints the job counts. Each PDF has one `rag_documents` record with status `indexed`, and its `knowledge_cards` have every data-model §2.2 field filled.
3. Every active card has a Qdrant point with the same ID and the data-model §3 payload fields; per document, the point count equals `chunk_count`.
4. Every card has `token_count ≤ 480`, and its `locations` cover at most 2 pages within `1..page_count`.
5. Running the same command again changes nothing (`skipped_unchanged`).
6. Replacing a fixture PDF with different content supersedes the old version and deletes its points.
7. The image-only PDF ends `failed / PARSE_EMPTY` with 0 cards and 0 points, and the command exits 1.
8. All new tests pass in CI. No secrets are committed. `services/rag-ingest/README.md` explains how to run the job.

## 5. Test strategy and verification

| Level | What | Pass signal | Client source |
|---|---|---|---|
| Unit | IDs, chunker, registry transitions, `director_rules.json`, Qdrant filter builder (rejects missing scope), context authoriser, citation post-check, ERP evidence-block normaliser | `pytest` green | Kickoff p.74 |
| Contract | ws-d `/rag/search` returns 400 without scope; Seed API tests; ERP handshake and allowed-registry checks against the simulators | `pytest` green | Workbench v2 s.37; ERP guide §4 |
| Integration | Ingestion end to end (docker); `query/execute` through the seven-module path for A+R and A+T+D+R+E | Sprint exit criteria | Kickoff p.75 |
| **Isolation** | For each canary document in vCPPS X, ask its unique question under every other vCPPS: the result must be `R_NO_*` with no evidence from X. Replay and file routes across tenants → 403. ERP calls stay within the vCPPS's `deploymentCode`. Logs show the applied filters. | 100 % pass, required | Kickoff p.76; ERP guide §3 |
| Failure | Qdrant, embeddings, LLM, ws-a, ws-d or ERP down; no documents; failed or superseded document; stale data; ERP 401, 403, 404 or missing data | Each yields a visible gap (architecture §8) | Workbench v2 s.40; ERP guide §8 |
| Matrix | Seed fixture run; plan-only agreement over 100 rows; execute mode for Q001, Q006, Q093, Q010, Q099 | Report plus waivers | Workbench v2 s.44, s.71 |
| Quality | 20 questions with known pages | Correct document and page in the top 5 for ≥ 80 % | Kickoff p.75; Iteration Plan US5 |
| Regression | W-05 golden responses for `/rag/query` and `/agentic/*`; existing backend tests; frontend build; smoke checklist on the deployed stack | No new failures | Kickoff p.77 |

**Commands.**

```bash
# Python unit and contract tests
pytest backend/tests services/ws-d-knowledge-rag/tests services/rag-ingest/tests services/embeddings/tests

# Seed package: tests, harness matrix, failure permutations
cd services/five-source-workbench
PYTHONPATH=src pytest
PYTHONPATH=src python scripts/run_question_matrix.py --mode fixture --out-dir regression-output
PYTHONPATH=src python scripts/run_failure_permutations.py --out-dir regression-output

# Frontend type-check and build (vue-tsc -b && vite build)
cd frontend && npm ci && npm run build

# Local RAG stack and a sync of one synthetic vCPPS
docker-compose -f intelligence/docker-compose.rag-local.yml up -d mongo qdrant embeddings
docker-compose -f intelligence/docker-compose.rag-local.yml run --rm rag-ingest status --tenant tenant-a --vcpps line-01
```

## 6. Handoff package (Kickoff p.79-81; Workbench v2 s.74)

1. Code on `georgia-tech/production`, synced with `main`, with a release label in `/intelligence/health`, ready for Tiemac's review and merge
2. Implementation memo: architecture touched and files changed, why the changes are safe, assumptions and risks, the map of Guided Workflow Steps 1-7 and the seven modules to the workbench flow, the map of every Seed component and port to the code that runs it, the baseline map reviewed by Tiemac (ports, hosts, databases, endpoints), source bindings and decisions, deployment and rollback notes
3. Acceptance evidence for each Kickoff p.80 criterion: release hash; selected-vCPPS context in UI and API requests; Plant Hierarchy against the current AAS hierarchy; D+GRASP pipelines and throughput KPI source; RAG ingest log and chunk metadata; leakage test and citations; ERP trace, answer usage and the ERP diagnostics log entry; smoke checklist
4. API contracts with request and response examples
5. Runbook: ingest, approve, re-index, roll back
6. Ingestion report per vCPPS, including the failed scanned PDF
7. Isolation and leakage report
8. Failure-permutation report with a screenshot of each source state
9. Matrix report: plan-only for 100 rows, execute results for the five representative questions, waivers
10. Retrieval-quality report on the 20 questions
11. Replay demonstration: correlation ID, stored record, cross-tenant 403
12. Regression report: W-05 baseline against the final responses, and the smoke checklist with screenshots
13. Security notes: secret and dependency scans, isolation results, production switches, read-only source bindings
14. Developer notes: setup, code map, open items
15. Known limitations (architecture §10) and recommended next steps, plus the decision register (README §4 plus tuned values)

## 7. MVP definition of done

Mapped to Kickoff p.80 (criteria #1-#8) and the Seed handoff §10.

- [ ] Deployed with a release label from the reconciled repository state, or ready for Tiemac's merge if Q-12 gives no test environment (Kickoff #1)
- [ ] The Seed code set runs end to end: router, context spine, source registry and policy, execution service, the five adapters, evidence envelope, audit and replay, Vue module including the governance views, and the regression harness; every port is bound to existing code and no development stub remains on the live path (client requirement, 27 Oct)
- [ ] The tenant comes from the session, the vCPPS and modeling context from Guided Workflow Steps 1-7, and both are authorised on every workbench call (Seed DoD 1; Kickoff #2)
- [ ] Plant Hierarchy uses the current AAS hierarchy, and the D+GRASP pipelines and throughput KPI work, as shown by QA-4 evidence; ownership is confirmed in IR-01 (Kickoff #3, #4)
- [ ] RAG indexes the plant-level AAS document slots of the vCPPS, with ingest logs and chunk metadata (Kickoff #5; module level is stretch S5)
- [ ] RAG retrieval is selected-vCPPS scoped, proven by the leakage test and citations (Kickoff #6; Seed DoD 12)
- [ ] ERP is the fifth source with live data, an ERP trace, answer usage and `rag-audit` entries (Kickoff #7)
- [ ] The existing Director selects or skips all five sources with reason codes, and no second Director is on the workbench path (Seed DoD 2; Tiemac, 31 Oct)
- [ ] Tiemac has reviewed the baseline map and the V-03 package; no parallel Agentic path, no replacement RAG, no cross-vCPPS leakage, no unapproved persistence (Tiemac, 31 Oct)
- [ ] Policy and freshness are evaluated; only configured capabilities are invoked; evidence keeps provenance and citations (Seed DoD 3-5)
- [ ] Blocked, unavailable, stale, no-data and not-bound sources create visible gaps (Seed DoD 6)
- [ ] Booster receives a bounded packet; Enforcement checks evidence before the answer and citations after it (Seed DoD 7-8)
- [ ] The UI shows used, skipped, blocked and unavailable states accurately (Seed DoD 9)
- [ ] Plan, trace, evidence, gaps and answer replay by correlation ID (Seed DoD 10)
- [ ] The matrix baseline is reproducible: plan-only for 100 rows, execute mode for Q001, Q006, Q093, Q010, Q099 (Seed DoD 11, **partial**; full run is stretch S2)
- [ ] No secret exposure, shown by the secret scan (Seed DoD 12)
- [ ] No write capability added (Seed DoD 13)
- [ ] Existing flows are regression-clean against the W-05 baseline and the smoke checklist (Seed DoD 14; Kickoff #8)

## 8. Mapping to the Iteration Plan (28 Sep)

Story to task mapping. Completion against each story's acceptance criteria is in [delivery-plan.md](delivery-plan.md).

| Story | Status in this plan |
|---|---|
| US1 Select one vCPPS and time window | **MVP**: C-01, U-01b (tenant from session, context from Guided Workflow Steps 1-7) |
| US2 Browse current AAS hierarchy | Tiemac's hierarchy v2 already serves this; QA-4 evidence. UI rework is stretch S6 if IR-01 shows a gap. |
| US3 Throughput from MongoDB | Confirm ownership in IR-01; QA-4 evidence; otherwise stretch S6 |
| US4 Existing analytics for the vCPPS | **MVP**: D-01 |
| US5 Answers cite the manual page | **MVP core**: DOC-01 to DOC-04, DOC-06, B-03, U-02 |
| US6 ERP stock and product context | **MVP**: E-01, E-02 |
| US7 Sources used or skipped, and why | **MVP**: ORC-01, B-01, B-02, U-01 |
| US8 Open the evidence behind an answer | **MVP**: B-02, U-01, EV-01 |
| US9 Replay an earlier answer | **MVP**: EV-01, U-01 |
| US10 ERP audit status | **MVP**: E-01 (`POST /rag-audit`), E-02 |
| US11 Missing evidence and safe next steps | **MVP**: B-03, QA-2 |
| US12 Separate status app | **Dropped** (Track 2 no longer exists) |

Team requirements covered by the MVP: R-05-R-08 (context), R-18-R-23 (document RAG), R-24-R-31 (ERP), R-32-R-40 (workbench, including the Seed governance views in U-03; document approval from the UI is stretch S1), R-55-R-58 (constraints).

## 9. Final demo script (about 8 minutes; Workbench v2 s.73)

1. Open the Intelligence Layer. The tenant comes from the session; complete Guided Workflow Steps 1-7 for the demo vCPPS (Q-04).
2. Open the workbench. The read-only context header shows tenant, vCPPS, AAS path and time window.
3. **Documents** list: indexed documents, one pending approval, and the scanned PDF failed with its reason.
4. Q001 (A+R), *"What is the correct startup procedure for the selected packaging line?"*: A and R used, T, D and E skipped with reasons; clicking a citation opens the PDF at the page.
5. Evidence inspector: passage text, document version, page, bbox, approval status, freshness.
6. Q006 (A+T): telemetry from the Step 7 window, with its freshness.
7. Q093 (A+T+D+R): telemetry, the Step 2 model outputs and documents together.
8. Q010 (A+T+D+E): live ERP evidence with reality class and freshness; no invented cost or order data.
9. Q099 (all five): every source considered, gaps and policy results shown; then find its correlation ID in the ERP diagnostics log.
10. Switch to another vCPPS and ask the first vCPPS's canary question: no evidence, with the scope searched named.
11. Replay the first correlation ID: same plan, evidence and answer. Try it as another tenant's user: 403.
12. The GenAI Assistant still answers as before (W-05 baseline). Show the release label at `/intelligence/health`.

## Revision history

- **2 Dec 2026.** Published [Niki handoff and DD v2 contribution](handoff/2026-12-02-niki/README.md) (`2efa90e` / MR !69) and [Tianyi handoff and DD v2 contribution](handoff/2026-12-02-tianyi/README.md) (`5a9071c`, merging `georgia-tech/production` `390cc2f` + `main` `ec61390` + 4-source Booster/Enforcement/StoryGame fixes, `DG-03` canonical `.pkl` loader & `15/15` contracts, `100/100` `QA-3` HTTP matrix, `DEP-01` rollback runbook, `45/45` SPDX licenses, and reconciled `baseline-audit.md`).
- **27 Nov 2026.** `main` merged (`0058ae2`, includes Zayn's complete listing `ec61390`, Q-20). S1 pushed: Usman's live source and our approval mapping, withdrawal ordering and Workbench approve action.
- **23 Nov 2026.** Zayn's approval API is live (Q-19 answered). Approval fields mapped in the live source on a local branch; Q-20 added (complete listing). `main` merged into the branch (`390cc2f`).
- **16 Nov 2026.** Tiemac answered Q-03 (document approval for AI use); see the section of 16 Nov. S1 updated, Q-19 added. S3 (OCR) code done locally.
- **12 Nov 2026.** Split in two: [delivery-plan.md](delivery-plan.md) now follows the Iteration Plan (user stories and tasks with status); this file keeps the task detail. Owners in §2 and §3 changed to who did the work. Branch at `2cbc034`.
- **11 Nov 2026.** `georgia-tech/production` includes `9ebb3f2` plus `feature/tianyi-sprint3-hardening-qa` merged onto the branch (D-01, DG-02, DG-03, U-02, U-03, U-04, `DEP-01` startup fail-fast, `15/15` `MIG-15/16` model contracts, `W-01` zero-`UNKNOWN` license inventory, and `QA-3`/`S2` 100-row HTTP plan+execute harness; CI green; not on `main`).
- **31 Oct 2026.** Status (`georgia-tech/production` at `647b213`). Revised on 31 Oct after Tiemac's architecture clarification (`Client Files/TAAIB-vCPPS_Team6347_Architecture_Clarification.pdf`), which answers our questions on the seven-module binding and on RAG and replay storage; see the next section. Earlier revision on 27 Oct after Dr. Treasure's Teams comments: the Seed code set must be used end to end (it is "pluggable but not playable", so we make it playable inside the existing code base), and the ERP handoff is the developer package described in the ERP Source-5 RAG API Integration Guide, Version 2 (`Client Files/TAAIB-vCPPS_Platform-ERP-Source5-RAG-API-GT-Track1-Development-Guide-Version2.pdf`). Earlier revision on 23 Oct after three reviews: the comparison with the Seed and Workbench v2 handoff files, the client feedback after the 22-23 Oct weekly meeting, and a final check against the Track 1 acceptance criteria (Kickoff p.80). The client plan was exported as `Track1_Delivery_Plan_2026-10-23_v5`.
