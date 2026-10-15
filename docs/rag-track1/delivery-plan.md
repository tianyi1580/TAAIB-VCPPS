# RAG Track 1: Delivery Plan (3 sprints, 6 weeks)

This plan builds on our Iteration Plan (28 Sep, user stories US1-US12) and adjusts it to the client's 4 Oct Track 1 scope. MVP and stretch definitions are in [README.md](README.md) §3. Effort figures are **rough team-hour estimates** for capacity checking, not commitments.

## 1. Working model

- **Repository and branches (D-01).**
  - Feature branches come off `georgia-tech/production` in Tiemac's GitLab. Each merge request needs one teammate's review, green CI and the regression smoke for anything touching an existing route.
  - Tiemac merges to `main` for deployment. The team's GitHub repository mirrors the branch for course review.
- **Calendar (tentative).** Dates follow the course schedule after the Go/No-Go review on 13 Oct.
  - Sprint 1: 14-27 Oct
  - Sprint 2: 28 Oct-10 Nov
  - Sprint 3: 11-24 Nov
  - The last week before DD v2 (due 1 Dec) is reserved for the handoff and DD v2.
- **Cadence (Kickoff p.129).** Plan on Monday. Send a short evidence memo each Thursday or Friday (screenshots, logs, test output). Bring blockers to the weekly recorded client meeting.
- **Capacity.** About 4 people × 15 h/week × 6 weeks ≈ 360 h. About 20 % goes to course deliverables and meetings. The MVP is planned at about 245 h (83 + 98 + 65), leaving room for stretch S1-S2.
- **AI-assisted development (Kickoff p.122).**
  - Agents propose plans and code. A person reviews, runs and explains every change before merge.
  - No credentials, tokens or customer data go into prompts.
  - Meaningful AI assistance is noted in the merge request description.

## 2. Roles: proposal, to confirm at Go/No-Go

Each area has a primary owner and a backup (Kickoff p.128).

| Person | Primary area | Backup for | Iteration Plan stories carried over |
|---|---|---|---|
| Usman Rashid | **Documents (R)**: ingestion, OpenDataLoader, chunking, embeddings, Qdrant/MongoDB, retrieval quality | Orchestration | US5 (citations) |
| Tianyi Ma | **Orchestration**: Seed backend graft in ws-b, port bindings, Director `plan_sources`, CI, deployment | Documents | US7 (five-source panel) |
| Bohan Zhang | **Evidence and UI**: answer composer, replay, Vue workbench graft, citations UI, handoff docs | Integration and QA | US8 (evidence view), US9 (replay) |
| Keyang (Niki) Lyu | **Integration and QA**: identity and context authorisation, A adapter, isolation and failure tests, regression smoke; stretch T, D and E adapters | Evidence and UI | US1 (context), US4, US6, US10, US11 |

## 3. Sprint plan

### Sprint 0: this week (before development starts)

| Task | Owner |
|---|---|
| Submit Development Readiness: these specs, `AGENTS.md`, first-task plan review | All |
| Send all open questions (README §6) to Tiemac; ask for the test vCPPS and documents (Q-04) and the vcpps-api key (Q-05) **in week 1** | Bohan |
| Go/No-Go review (Tue 13 Oct): walk through §3 scope, this plan and the role split | All |

### Sprint 1, weeks 1-2: "Documents in, scope locked"

**Goal.** Sample manuals for 3 vCPPS are indexed in MongoDB and Qdrant with full metadata, on the local stack. The Seed is in the repo and its tests run in CI. The context spine is enforced in code.

| ID | Task | Owner | ~h | Depends on | Status |
|---|---|---|---|---|---|
| W-01 | **Baseline audit on the running stack.** Verify README §2. Complete the Seed `BASELINE_AUDIT_CHECKLIST.md` (entry points, routes, collections, seven-module functions). Write `docs/rag-track1/baseline-audit.md`. | Tianyi (+ all) | 8 | — | Complete |
| W-02 | Remove the hard-coded LLM URL and token from `backend/app/llm.py` and `backend/app/agentic_service.py` (read from env). | Tianyi | 3 | — | **Completed** |
| W-03 | **CI test stage** in `.gitlab-ci.yml`, separate from the deploy jobs: backend pytest, ws-d tests, rag-ingest tests, Seed tests + fixture matrix + failure permutations, secret scan, `npm run build` | Tianyi | 8 | W-04 | In progress |
| W-04 | **Vendor the Seed.** Copy its `backend/` contents to `services/five-source-workbench/`, its `testdata/` to `services/five-source-workbench/testdata/`, its `docs/` to `services/five-source-workbench/docs/`, and the Vue module to `frontend/src/modules/five-source-workbench/`. Fix known `vue-tsc` errors. | Bohan / Tianyi | 6 | — | **Completed** |
| **DOC-01** | **First implementation task: RAG storage and ingestion skeleton (fixture source).** Full card in §4. | Usman | 30 | — | In progress |
| DOC-02 | **Embeddings service** (`services/embeddings`): `/embed`, `/tokenize`, `/health`, with bge-small baked into the image | Usman (Tianyi backup) | 8 | Q-10 | In progress |
| C-01 | **Identity and context authorisation bindings.** `IdentityPort` → `HostIdentityAdapter`. `ContextAuthorizerPort` → `HostContextAuthorizer` (ws-a check, fail-closed). | Niki / Tianyi | 12 | — | **Completed** |
| C-02 | **Test data.** 3 vCPPS (2 tenants), 3-5 text PDFs each, one canary document per vCPPS with a unique phrase, one scanned PDF, `manifest.json` files, and 20 questions with known pages plus 5 out-of-scope questions | Niki + Usman | 8 | Q-04 | In progress |
| | **Sprint 1 total** | | **≈ 83** | | |

**Exit criteria (Sprint 1 review):**
1. `rag-ingest sync --source …` indexes the sample manuals for all 3 vCPPS. Each card has every field in data-model §2.2, and the Qdrant point count equals the active card count for every document.
2. Re-running is a no-op. A changed file supersedes the old version. The scanned PDF ends `failed / PARSE_EMPTY` with zero cards and zero points.
3. CI is green: Seed tests (28), fixture matrix, failure permutations, rag-ingest tests, frontend build with the vendored module, secret scan.
4. Authorisation tests pass:
   - own vCPPS → allowed
   - another tenant's vCPPS → `CONTEXT_UNAUTHORIZED`
   - ws-a down → `CONTEXT_CHECK_UNAVAILABLE`
5. `backend/app/llm.py` contains no credential.

**Demo:** an ingestion run with the MongoDB and Qdrant contents shown side by side, and the CI pipeline.

### Sprint 2, weeks 3-4: "Ask and cite"

**Goal.** Manual-lookup questions (A+R) are answered with correct citations through the workbench API and Vue UI on the local stack. Every answer can be replayed.

| ID | Task | Owner | ~h | Depends on | Status |
|---|---|---|---|---|---|
| DOC-03 | `QdrantMongoRepository`: ws-d `/rag/search` and `/rag/cards` with mandatory filters, MongoDB re-check and `searched_scope` (api.md §3.1) | Usman | 12 | DOC-01, DOC-02 | Scheduled |
| DOC-04 | rag-ingest **live source**: vcpps-api list and download, plus the `approve` and `retire` commands | Usman | 8 | Q-05 | Scheduled |
| ORC-01 | `Director.plan_sources()`, `director_rules.json` and `/rag/plan`. Script that runs the 100 matrix rows in plan-only mode and reports agreement per source. | Tianyi | 14 | W-04 | **Completed** |
| DOC-06 | **Retrieval tuning** on the 20-question set: `top_k`, `RAG_MIN_SCORE`, a chunk-size sanity check. Record the values in the decision log. | Usman | 6 | DOC-03, C-02 | Scheduled |
| B-01 | **Mount the Seed router in ws-b** and bind the ports (architecture §3 table), the A and R adapters (`bindings.json`), source normalization helper (`utils.py`), and the MongoDB audit store | Tianyi | 16 | DOC-03, ORC-01, C-01 | **Completed** |
| B-02 | ws-d `/rag/evidence-check`, `/rag/packet`, and `correlation_id` support on `/enforcement/validate` | Niki | 8 | DOC-03 | Scheduled |
| B-03 | **Answer composer**: citation prompt, LLM call, post-answer citation check, extractive fallback, no-evidence path without an LLM call | Bohan | 10 | B-01, Q-06 | Scheduled |
| EV-01 | **Replay**: TTL index, authorisation against the stored context, `/evidence/{id}` | Bohan | 6 | B-01 | Scheduled |
| U-01 | **Vue workbench tab** inside `App.vue`. Map the existing context selector to `ContextSpine`, reuse the existing API client, and show the tiles, why-sources panel, answer with citations, evidence inspector and replay panel. Development can start against the Seed's `DemoWorkbenchApi`. | Bohan / Tianyi | 18 | W-04 (B-01 for live data) | **Completed** |
| | **Sprint 2 total** | | **≈ 98** | | |

**Exit criteria (Sprint 2 review):**
1. On the local stack, Q001, Q002, Q004 and Q066 return answers whose citations point to the correct document and page, for each vCPPS whose documents cover them. T, D and E tiles show `skipped` with a reason, or `not connected` when they would be needed.
2. On the 20-question set, the correct document and page appear in the top 5 for ≥ 80 % of questions. All 5 out-of-scope questions return `R_NO_SCOPED_EVIDENCE` or `R_NO_MATCH` **without** an LLM call.
3. The plan-only matrix report exists. A is selected in 100/100 rows. R selection agrees with the matrix in ≥ 90/100 rows, and every mismatch is listed with a fix or a waiver.
4. Replaying a correlation ID shows the same plan, evidence and answer. Replay as another tenant returns 403.

**Demo:** the manual-lookup part of the §9 script on the local stack.

### Sprint 3, weeks 5-6: "Prove it and ship it"

**Goal.** The MVP is deployed on `georgia-tech/production` and the evidence pack (§6) is complete. Stretch work starts **only** after the week-5 check that Sprint 2 exit criteria still hold.

| ID | Task | Owner | ~h | Depends on |
|---|---|---|---|---|
| L-01 | **Harden legacy `/rag/query`**: add the authorisation checks and the `plantId` → `vcpps_id` shim (api.md §6). Re-test the existing GenAI panel. **Must merge before DEP-01.** | Niki | 5 | C-01, DOC-03 |
| U-02 | **Documents**: status list in the UI, ws-b `/rag/documents` and `/rag/documents/{id}/file`, clickable citations that open the PDF at the page | Bohan + Usman | 8 | DOC-03 |
| DEP-01 | **Deploy.** Add `qdrant`, `embeddings` and `rag-ingest` to the intelligence compose (internal only), set platform env, open the MR to `georgia-tech/production`, show the release label in `/intelligence/health`, run the post-deploy smoke (Kickoff p.47-48), ingest the real documents | Tianyi + Niki | 12 | Q-01, Q-02, L-01 |
| QA-1 | **Isolation and leakage suite**, automated (§5) | Niki | 8 | C-02, B-01 |
| QA-2 | **Failure permutations** for R and for unbound sources (architecture §8), automated where possible | Niki | 8 | B-01 |
| QA-3 | **Matrix**: plan-only report for all 100 rows plus execute mode for the 10 A and A+R rows on the deployed stack; waiver file | Tianyi | 6 | DEP-01 |
| QA-4 | **Regression smoke** on the deployed stack: login, navigation, AAS and subscription screens, dashboard, GenAI panel, agentic explain. Checklist with screenshots (Kickoff p.77). | All (Niki leads) | 6 | DEP-01 |
| H-01 | **Handoff**: implementation memo, decision register, runbook (ingest, approve, re-index, rollback), demo script, known limitations, DD v2 inputs | All (Bohan leads) | 12 | — |
| | **Sprint 3 MVP total** | | **≈ 65** | |
| S1 | *Stretch*: bind **T** (telemetry) through ws-a `/api/telemetry-window` and `/api/zone-status`, read-only | Niki | 10 | MVP green |
| S2 | *Stretch*: bind **D** through ws-a `/api/insight`, `/api/forecast`, `/api/behavior-profiles` and `/api/optimization/comparison` | Tianyi | 10 | MVP green |
| S3 | *Stretch*: **ERP adapter** (handshake, resources, composite context, envelope with `realityClass`, `rag-audit`), against the Seed simulators until Q-07 is answered | Niki + Usman | 30-40 | Q-07 |

**Exit criteria (final review, end of week 6)** are the MVP definition of done in §7.

## 4. First implementation task: DOC-01, RAG storage and ingestion skeleton

**Why first.** Every MVP capability depends on real, scoped, indexed documents. This is the "approved database and shared foundation" task the course asks for. It touches no existing route, so the regression risk is low.

**In scope:**
- `intelligence/docker-compose.rag-local.yml` with local `mongo`, `qdrant` (pinned tag recorded in the decision log), `embeddings` (from DOC-02; until it is ready, unit tests use a deterministic fake) and the `rag-ingest` image (Python 3.11 + Java 17 JRE + `opendataloader-pdf` at a pinned version).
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

**Out of scope:** the live vcpps-api source (DOC-04), the search API (DOC-03), the `approve` and `retire` commands (DOC-04; DOC-01 uses `sync --approve` only), any UI, any deployment change.

**Acceptance criteria:**
1. `docker compose -f intelligence/docker-compose.rag-local.yml up -d mongo qdrant embeddings` brings all three up healthy. Host ports are published **only** in this local file, never in `docker-compose.intelligence.yml`.
2. `docker compose -f intelligence/docker-compose.rag-local.yml run --rm rag-ingest sync --tenant tenant-A --vcpps vcpps-line-01 --source /fixtures/tenant-A/line-01 --approve --by test@example.com` exits 0 and prints the job counts. Each PDF has one `rag_documents` record with status `indexed`. Its `knowledge_cards` have every data-model §2.2 field filled; only optional fields may be null.
3. Every active card has a Qdrant point with the same ID and the data-model §3 payload fields. For each document, the number of points with that `doc_id` equals its `chunk_count`.
4. Every card has `token_count ≤ 480`. Its `locations` pages lie within `1..page_count` and cover at most 2 pages.
5. Running the same command again changes nothing. Counts show `skipped_unchanged`, and no new documents, cards or points appear.
6. Replacing a fixture PDF with different content marks the old version `superseded` and deletes its points. The new version is indexed.
7. The image-only PDF ends `failed / PARSE_EMPTY` with 0 cards and 0 points, and the command exits 1.
8. All new tests pass in CI. No secrets are committed. `services/rag-ingest/README.md` explains how to run the job.

**Agent planning step (Development Readiness item 4).**
1. Give the coding agent this task card, README §2-§4, data-model §1-§6, architecture §5 and api.md §4.
2. Ask it to inspect `services/ws-d-knowledge-rag/` and `intelligence/`, propose an implementation plan, and **stop before implementing**.
3. The team reviews the plan against the acceptance criteria above and records what it changed in `docs/rag-track1/r01-plan-review.md`.

## 5. Test strategy and verification

| Level | What | Pass signal | Client source |
|---|---|---|---|
| Unit | IDs, chunker, registry transitions, `director_rules.json`, Qdrant filter builder (rejects missing scope), context authoriser, citation post-check | `pytest` green | Kickoff p.74 |
| Contract | ws-d `/rag/search` returns 400 without scope. Seed API tests (28). Response models validate. | `pytest` green | Workbench v2 s.37 |
| Integration | Ingestion end to end (docker); `query/execute` for A+R on the local stack | Exit criteria above | Kickoff p.75 |
| **Isolation** | For each canary document in vCPPS X, ask its unique question under every other vCPPS: the result must be `R_NO_*` with **no** evidence from X. Replay and file routes across tenants → 403. Logs show the applied filters. | 100 % pass, required | Kickoff p.76 |
| Failure | Qdrant down, embeddings down, no documents, failed document, superseded document, LLM down, ws-a down, ws-d down | Each yields the state and gap in architecture §8 | Workbench v2 s.40 |
| Matrix | Seed fixture run (harness check); plan-only agreement for our Director over 100 rows; execute mode for the A and A+R rows | Report plus waivers | Workbench v2 s.44, s.71 |
| Quality | 20 questions with known pages | Correct document and page in the top 5 for ≥ 80 % | Iteration Plan US5 |
| Regression | Existing backend tests, frontend build, smoke checklist on the deployed stack | No new failures | Kickoff p.77 |

**Commands.** Paths become real as tasks W-03, W-04, DOC-01 and ORC-01 land.

```bash
# Python unit and contract tests
pytest backend/tests services/ws-d-knowledge-rag/tests services/rag-ingest/tests

# Seed package: tests, harness matrix, failure permutations
cd services/five-source-workbench
PYTHONPATH=src pytest
PYTHONPATH=src python scripts/run_question_matrix.py --mode fixture --out-dir regression-output
PYTHONPATH=src python scripts/run_failure_permutations.py --out-dir regression-output

# Frontend type-check and build (vue-tsc -b && vite build)
cd frontend && npm ci && npm run build

# Local stack, then plan-only matrix against our Director
docker compose -f intelligence/docker-compose.intelligence.yml -f intelligence/docker-compose.rag-local.yml up -d
python scripts/rag_track1/run_plan_matrix.py --base-url http://localhost:8080/intelligence/rag/workbench \
  --matrix services/five-source-workbench/testdata/question_matrix_v2.json --out reports/plan-matrix.md
```

## 6. Evidence pack handed to Tiemac at the end of week 6

Kickoff p.79-81 and p.125; Workbench v2 s.74.

1. Ingestion report per vCPPS (job counts and status list), including the failed scanned PDF
2. Leakage and isolation report: questions, filters applied, results, timestamps, release label
3. Failure-permutation report, with screenshots of each tile state
4. Plan-only matrix report (100 rows) plus waivers, and the execute-mode results for the A and A+R rows
5. Retrieval-quality report on the 20 questions
6. Replay demonstration (correlation ID, record, cross-tenant 403)
7. Regression smoke checklist with screenshots
8. Deployment evidence: MR, commit, release label in `/intelligence/health`, rollback note
9. Decision register (README §4 plus tuned values) and known limitations (architecture §10)

## 7. MVP definition of done

Mapped to the Seed handoff §10 and Kickoff p.80.

- [ ] The selected tenant and vCPPS context is applied and authorised on every workbench call (Seed DoD 1; Kickoff #2)
- [ ] The existing (ws-d) Director selects or skips **all five** sources with reason codes (Seed DoD 2)
- [ ] Policy and freshness are evaluated; only configured capabilities are invoked; evidence keeps provenance and citations (Seed DoD 3-5)
- [ ] Blocked, unavailable, no-data and not-bound sources create visible gaps (Seed DoD 6)
- [ ] Booster receives a bounded packet; Enforcement checks evidence before the answer and citations after it (Seed DoD 7-8)
- [ ] The UI shows used, skipped, blocked and unavailable states accurately (Seed DoD 9)
- [ ] Plan, trace, evidence, gaps and answer replay by correlation ID (Seed DoD 10)
- [ ] The matrix baseline is reproducible: plan-only for 100 rows, execute mode for A and A+R rows (Seed DoD 11, **partial**)
- [ ] No cross-vCPPS leakage and no secret exposure, proven by the isolation suite and secret scan (Seed DoD 12; Kickoff #6)
- [ ] No write capability added (Seed DoD 13)
- [ ] Existing flows are regression-clean (Seed DoD 14; Kickoff #8)
- [ ] RAG indexes the AAS documents of the vCPPS, with ingest logs and chunk metadata (Kickoff #5)
- [ ] Deployed on `georgia-tech/production` with a release label (Kickoff #1, for the RAG component)

## 8. Mapping to the Iteration Plan (28 Sep)

| Story | Status in this plan |
|---|---|
| US1 Select one vCPPS and time window | **MVP**: C-01, U-01 (server-side enforcement plus the workbench context header) |
| US2 Browse current AAS hierarchy | **Deferred**, pending client confirmation (README §3.3). The A adapter reads existing context and hierarchy endpoints. |
| US3 Throughput from MongoDB | **Deferred**, pending client confirmation |
| US4 Existing analytics for the vCPPS | **Stretch S2** (D binding) |
| US5 Answers cite the manual page | **MVP core**: DOC-01…DOC-04, DOC-06, B-03, U-02 |
| US6 ERP stock and product context | **Stretch S3**, blocked on Q-07 |
| US7 Sources used or skipped, and why | **MVP**: ORC-01, B-01, U-01. All five tiles; T, D and E honest states. |
| US8 Open the evidence behind an answer | **MVP**: B-01, U-01 (evidence inspector). Actual-vs-forecast labels apply once D or E are bound. |
| US9 Replay an earlier answer | **MVP**: EV-01, U-01 |
| US10 ERP audit status | **Stretch S3** |
| US11 Missing evidence and safe next steps | **MVP**: architecture §6 and §8, QA-2 |
| US12 Separate status app | **Deferred** (Track 2) |

Team requirements covered by the MVP: R-05-R-08 (context), R-18-R-23 (document RAG), R-32-R-40 (workbench, in part), R-55-R-58 (constraints). R-24-R-31 (ERP) are stretch.

## 9. Final demo script (about 6 minutes; Workbench v2 s.73)

1. Open the Intelligence Layer and select **Tenant A / Line 01** with the last 8 hours. The context header shows tenant, vCPPS and AAS path.
2. **Documents** tab: 3 indexed, 1 pending approval, 1 failed (scanned) with its reason.
3. Ask *"What is the correct startup procedure for the selected packaging line?"* (Q001).
   - Tiles: A and R used; T, D and E skipped with reasons.
   - The answer carries `[1][2]`. Clicking `[1]` opens the PDF at page 23.
4. **Evidence inspector**: passage text, document version, page, bbox, approval status, freshness.
5. Switch to **Line 02** and ask Line 01's canary question. The answer reads "No approved document for Line 02 covers this question. Searched: …". Isolation is shown.
6. Ask *"What is happening right now on the selected line?"* (Q006). T is required. It shows **not connected in this release**, or real telemetry if S1 is done. No invented numbers.
7. (Development stack) Stop Qdrant and ask again: R `unavailable` gap. Restart it.
8. **Replay** the first correlation ID: identical plan, evidence and answer. Try it as a Tenant B user: 403.
9. Show the release label at `/intelligence/health`.
