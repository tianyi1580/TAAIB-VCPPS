# TAAIB vCPPS Track 1: Delivery Plan

Georgia Tech Team 6347 · Plan update of 27 October 2026, revised after the client comments of the same day on the Seed code and the ERP handoff · Branch `georgia-tech/production` at commit `476f027`

This update replaces the 11 October plan. The Five-Source Workbench builds on the existing Intelligence implementation instead of running beside it:

- The Seed code set is used end to end. Its router, context spine, source registry and policy, execution service, five source adapters, evidence envelope, audit and replay, Vue module and regression harness all run in the delivered workbench. The Seed is pluggable but not playable: we make it playable inside the existing code base by binding each of its ports to the existing implementation and replacing only its development stubs.
- The tenant comes from the platform session, and the vCPPS and modeling context come from Guided Workflow Steps 1-7. The workbench offers no tenant selection.
- The Seed execution service runs the workbench's Agentic Orchestration Flow through the existing seven-module Agentic path: Director, Buckets, Booster, Helpers, Helpers_Utils, Enforcement and StoryGame.
- Telemetry and Descriptive AI + GRASP evidence come from the outputs of Steps 2-7.
- The new PDF document pipeline plugs into the existing retrieval, so the GenAI Assistant and `/rag/query` keep their behaviour.
- ERP is the fifth source with live data from the ERP Source-5 RAG API, within the selected vCPPS's ERP deployment. We implement against the ERP 8.5.2 / contract 1.1 developer package described in the Source-5 RAG API Integration Guide (Version 2) and downloaded from the ERP Developer Handoff page. The Seed ERP simulators remain for offline tests and until the runtime key is issued.

Every existing path is compared against a recorded baseline before and after each change. The MVP is delivered on `georgia-tech/production` with a release label, ready for Tiemac's review and merge, and covers the eight Track 1 acceptance criteria of Kickoff p.80. References to "Kickoff", "Workbench v2" and "Seed" point to the material Tiemac provided.

## 1. Timeline and team

| Period | Sprint | Goal |
|---|---|---|
| 14-27 October | Sprint 1 | Documents in; integration design agreed with Tiemac |
| 28 October - 10 November | Sprint 2 | Workbench on the existing seven-module path; ask and cite; ERP connected |
| 11-24 November | Sprint 3 | Prove it and ship it |
| 25 November - 1 December | Handoff | Deliverables in section 3 |

| Person | Primary area | Backup for |
|---|---|---|
| Usman Rashid | Documents (R): search, live document source, retrieval quality; ERP source | Orchestration |
| Tianyi Ma | Orchestration: binding the workbench to the seven-module path, Descriptive AI source, CI, deployment | Documents |
| Bohan Zhang | Evidence and UI: workbench context, answer composition, replay, citations, demo environment. Delivered document ingestion and embeddings. | Documents, Integration and QA |
| Keyang (Niki) Lyu | Integration and QA: identity and vCPPS authorisation, Telemetry source, ERP source, regression baseline, isolation and failure tests | Evidence and UI |

## 2. Sprint plan

### Sprint 1, 14-27 October: "Documents in; integration design agreed"

| ID | Task | Owner | Status |
|---|---|---|---|
| W-01 | Baseline audit of the running stack: entry points, routes, collections, seven-module functions | Tianyi | In review |
| W-02 | Remove the hard-coded LLM URL and token from `backend/app/llm.py` and `backend/app/agentic_service.py`; read them from the environment | Tianyi | Done |
| W-03 | CI test stage, separate from the deploy jobs: secret and dependency scans; backend, rag-ingest and embeddings tests; Seed tests and fixture matrix; frontend build | Tianyi | In review |
| W-04 | Vendor the Seed workbench: backend, test data, docs and Vue module | Bohan / Tianyi | Done (22 Oct) |
| W-05 | Map Guided Workflow Steps 2-7 and both existing seven-module paths (the GenAI Assistant's `/agentic/*` and `/rag/query`) to the code. Record the current responses of these routes on fixed test contexts as the regression baseline. | Bohan + Niki | Done (25 Oct) |
| IR-01 | Integration design session with Marek: workbench context; which seven-module path the flow runs through; how Steps 2-7 outputs feed T and D; where document retrieval plugs in; whether acceptance criteria 3 and 4 (Plant Hierarchy, Descriptive AI + GRASP and throughput KPI) are covered by Tiemac's main-line work | All | Held 27 Oct; decisions being recorded |
| DOC-01 | Ingestion job: document registry, OpenDataLoader parsing, chunking, Qdrant indexing, `sync` and `status` commands, local stack | Bohan | Done (19 Oct) |
| DOC-02 | Embeddings service: `/embed`, `/tokenize`, `/health`, model baked into the image | Bohan | Done (19 Oct) |
| C-01 | Identity and vCPPS authorisation bindings, failing closed | Niki / Tianyi | Done |
| C-02 | Test data: 3 vCPPS in 2 tenants, one canary document per vCPPS, one scanned PDF, manifests, 20 questions with known pages and 5 out-of-scope questions | Niki | Done (21 Oct) |
| U-01b | Workbench context, read-only: tenant from the platform session, vCPPS and modeling context from Guided Workflow Steps 1-7; no tenant, site or plant entry; blocked until the workflow is complete; a failed live call shows as a gap, never as demo data | Bohan / Tianyi | Done (25 Oct) |

**Sprint 1 review (27 October):** the agreed integration design from IR-01, the W-05 map and regression baseline, ingestion of all 3 vCPPS with MongoDB and Qdrant contents side by side, the green CI pipeline, and the authorisation test results.

### Sprint 2, 28 October - 10 November: "Workbench on the existing path; ask and cite; ERP connected"

| ID | Task | Owner | Status |
|---|---|---|---|
| B-02 | Make the Seed execution path playable on the existing seven-module path as agreed in IR-01. The Seed execution service runs every workbench query, and its Director, Buckets, Booster and Enforcement ports are bound to the existing modules: Director plans the sources; Helpers and Helpers_Utils call them with the selected-vCPPS filters; Buckets keeps evidence handles and correlation IDs; Booster builds the evidence packet; Enforcement checks before and after the answer. Only the Seed's development stubs are replaced. | Tianyi + Niki | After IR-01 |
| B-03 | Answer composition through the Seed answer-composer port, bound to the existing answer path: StoryGame asks a clarifying question when the evidence is ambiguous; otherwise the private LLM writes a cited answer that Enforcement checks. Extractive fallback when the LLM is down; no LLM call without evidence. When no document covers the question, the answer names the scope searched and asks for a document upload or approval. | Bohan | Needs Q-06 |
| T-01 | Telemetry (T) through the Seed telemetry adapter, bound to the existing path: the Step 7 telemetry window for the selected vCPPS, read-only, with freshness | Niki | After IR-01 |
| D-01 | Descriptive AI + GRASP (D) through the Seed Descriptive AI adapter, bound to the existing path: outputs of the models selected in Step 2 and the GRASP/RL artifacts, scoped by the goals, stream, horizon and SKUs of Steps 3-6 | Tianyi | After IR-01 |
| DOC-03 | Document search with mandatory tenant, vCPPS, active and approved filters inside Qdrant and a MongoDB re-check, plugged into the existing retrieval interface in place of its placeholder repository and behind the Seed document adapter, so the workbench, `/rag/query` and the GenAI Assistant use the same documents, with unchanged contracts for the existing routes | Usman (Bohan backup) | Next; merge request by 3 Nov |
| DOC-04 | Live document source: list and download through vcpps-api, plus `approve` and `retire` commands | Usman | Needs Q-05 |
| DOC-06 | Retrieval tuning on the 20-question set: `top_k`, minimum score, chunk size | Usman | After DOC-03 |
| EV-01 | Replay by correlation ID through the Seed audit store and replay route, authorised against the stored context. The record holds question, context, intent, source plan, trace, evidence, policy results, gaps, answer, and the release and model versions (Workbench v2 s.38). | Bohan | Planned |
| E-01 | ERP Source 5 (E) through the Seed ERP adapter, with live data from the ERP Source-5 RAG API (ERP 8.5.2, contract 1.1). We implement against the developer package from the ERP Developer Handoff page (Word contract, OpenAPI, resource and module catalogs, Quick Start, 100-question validation matrix), as the Integration Guide (Version 2) describes: base URL, `deploymentCode` and `X-API-Key` held server-side only; handshake check (contract 1.1 and ERP 8.5.2, failing closed); module map and allowed-resource registry with prohibited resources excluded; LIVE resources fetched at reasoning time, INDEX resources kept current through the change feed; composite retrieval through `POST /context`; every result wrapped as an evidence block with reality class, freshness and authoritative source; `POST /rag-audit` with the correlation ID. First proof, as the guide lists it: `/handshake`, `/modules`, `/resources`, one live module call, one composite request, one audit callback and one diagnostics record. Tested offline against the Seed simulators until the runtime key is issued. | Usman + Niki | Guide reviewed; runtime key needed (Q-07) |
| DEMO-01 | Demo environment and data: the environment agreed in Q-12; if there is none, the local stack with a recorded run of Guided Workflow Steps 2-7 (telemetry window and model outputs exported read-only and labelled as recorded) and the Q-06 LLM endpoint | Bohan | Decide by 4 Nov |
| ORC-01 | Source-plan rules and `/rag/plan`, with a plan-only run of the 100-row matrix; re-pointed to the Director agreed in IR-01 | Tianyi | Done; re-point after IR-01 |
| B-01 | Mount the Seed router in ws-b | Tianyi | Done |
| U-01 | Workbench tab: source tiles, why these sources, trace, answer, evidence inspector, replay | Bohan / Tianyi | Done |

**Sprint 2 review (10 November):** a manual question answered through the existing seven-module path with citations to the correct document and page; the 20-question report (correct page in the top 5 for at least 80 %, all 5 out-of-scope questions answered with a gap and no LLM call); the plan-only matrix report; a replay, including a cross-tenant attempt that returns 403; Q006 answered from the Step 7 telemetry window; Q010 answered with live ERP evidence and its correlation ID in the ERP diagnostics log (simulator evidence, marked as such, if the Q-07 runtime key has not been issued); the W-05 regression baseline still matching for `/rag/query` and `/agentic/*`.

### Sprint 3, 11-24 November: "Prove it and ship it"

| ID | Task | Owner | Depends on |
|---|---|---|---|
| E-02 | ERP in the workbench flow: the Director selects E with reason codes, Helpers call it within the selected vCPPS's deployment, ERP calls, freshness, reality class and policy results appear in the trace and the answer evidence, and `knowledge-governance` is checked for document AI-eligibility (Q-03) | Usman + Niki | B-02, E-01 |
| L-01 | Add the same authorisation check to the legacy `/rag/query`, which now returns real documents, and map `plantId` to the vCPPS | Niki | C-01, DOC-03 |
| U-02 | Document status list in the UI, document file routes, citations that open the PDF at the cited page | Bohan + Usman | DOC-03 |
| U-03 | Seed governance views in the workbench, fed by the live bindings: Operator, Developer, Admin and Evidence Export modes; source readiness with credential and mapping status; read-only policy view; evidence export as JSON | Bohan + Tianyi | B-02, U-02 |
| DEP-01 | Deployment: add Qdrant, embeddings and rag-ingest to the compose file that CI deploys, on the internal network only; switch on `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY`, `TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER` and `TAAIB_WORKBENCH_VERIFY_TLS` and check them at start-up; release label in `/intelligence/health`; post-deploy smoke (Kickoff p.47-48); ingest the real documents | Tianyi + Niki | Q-01, Q-02, Q-10, Q-12, L-01 |
| QA-1 | Automated isolation and leakage suite | Niki | C-02, B-02 |
| QA-2 | Failure permutations for every source, including stale data and unavailable sources; for ERP also 401, 403 prohibited resource, 404 and missing data, each shown as a gap | Niki | B-02, E-02 |
| QA-3 | Matrix with the Seed regression harness: plan-only report for all 100 rows, and execute mode for the five representative questions Q001, Q006, Q093, Q010 and Q099; waiver file | Tianyi | DEP-01, T-01, D-01, E-02 |
| QA-4 | Regression and acceptance evidence: the W-05 baseline for `/rag/query` and `/agentic/*`; the smoke checklist for login, navigation, AAS and subscription screens, dashboard, Guided Workflow and GenAI Assistant (Kickoff p.77); evidence for repo sync (release hash), Plant Hierarchy against the current AAS hierarchy (tree vs API payload), and the Descriptive AI + GRASP pipelines and throughput KPI source | All, Niki leads | DEP-01 |

### Stretch goals

These cover the remaining Track 1 requirements. They start in this order once the Sprint 2 results are confirmed at the start of Sprint 3 (11 November), and never ahead of the Sprint 3 MVP tasks. Anything not finished goes into the known limitations with next steps.

| ID | Stretch goal | Owner | Depends on |
|---|---|---|---|
| S1 | Document approval from the UI (the Seed governance views themselves are MVP task U-03) | Bohan + Tianyi | U-03, Q-03 |
| S2 | All 100 matrix questions in execute mode on the deployed stack, with reviewed waivers | Tianyi | DEP-01, E-02 |
| S3 | OCR for scanned PDFs (OpenDataLoader hybrid mode, local), so scanned manuals are indexed instead of failing | Bohan | DOC-01 |
| S4 | Performance and observability: latency and concurrency of search and execute, MongoDB and Qdrant load, logs in the platform's existing format | Niki | DEP-01 |
| S5 | Document scope per machine or module (Kickoff p.60 #02), once vcpps-api can attach documents below plant level | Usman | Tiemac upload API |
| S6 | AAS hierarchy UI rework (Kickoff p.51-52) and MongoDB throughput KPI (Kickoff p.53-56), where IR-01 shows they are not covered by Tiemac's main-line work | Tianyi + Niki | IR-01, MVP green |

**Handoff, 25 November - 1 December:** H-01 assembles the deliverables in section 3 (all, Bohan leads).

## 3. Deliverables

### 3.1 Handoff package (Workbench v2 s.74; Kickoff p.79-81)

1. Code on `georgia-tech/production`, synced with `main`, with a release label in `/intelligence/health`, ready for Tiemac's review and merge
2. Implementation memo: architecture touched and files changed, why the changes are safe, assumptions and risks, the map of Guided Workflow Steps 1-7 and the seven modules to the workbench flow, the map of every Seed component and port to the code that runs it, source bindings and decisions, deployment and rollback notes
3. Acceptance evidence for each Track 1 criterion of Kickoff p.80: release hash; selected-vCPPS context in UI and API requests; Plant Hierarchy against the current AAS hierarchy; Descriptive AI + GRASP pipelines and throughput KPI source; RAG ingest log and chunk metadata; leakage test and citations; ERP trace, answer usage and the matching ERP diagnostics log entry; smoke checklist
4. API contracts with request and response examples
5. Runbook: ingest, approve, re-index, roll back
6. Ingestion report per vCPPS, including the failed scanned PDF
7. Isolation and leakage report: questions, filters applied, results, release label
8. Failure-permutation report with a screenshot of each source state
9. Matrix report: plan-only for 100 rows, execute results for the five representative questions, waivers
10. Retrieval-quality report on the 20 questions
11. Replay demonstration: correlation ID, stored record, cross-tenant 403
12. Regression report: the W-05 baseline against the final responses of `/rag/query` and `/agentic/*`, and the smoke checklist with screenshots
13. Security notes: secret and dependency scans, isolation results, production switches, read-only source bindings
14. Developer notes: setup, code map and open items, so a future team can continue without rediscovery
15. Known limitations and recommended next steps

### 3.2 Final demo (Workbench v2 s.73)

Start from the Guided Workflow: the tenant comes from the session, then Steps 1-7 set the vCPPS and modeling context. In the workbench, ask one question from each pattern:

1. Manual lookup, Q001 (A+R): answer with citations; the cited PDF opens at the page.
2. Current state, Q006 (A+T): telemetry from the Step 7 window, with its freshness.
3. Root cause, Q093 (A+T+D+R): telemetry, the Step 2 model outputs and documents together.
4. Business consequence, Q010 (A+T+D+E): live ERP evidence with its reality class and freshness; no invented cost or order data.
5. High-stakes sign-off, Q099 (all five): every source considered, gaps and policy results shown; the correlation ID is then found in the ERP diagnostics log.

Then switch to another vCPPS to show isolation, replay the first correlation ID, and show that the GenAI Assistant still answers as before.

### 3.3 Acceptance

We follow the Track 1 acceptance criteria of Kickoff p.80 and the definition of done in the Seed handoff guide (§10), including no regression of the existing Intelligence paths against the W-05 baseline. Deviations, to be confirmed in Q-08:

- The 100-question baseline is plan-only for all rows and execute mode for the five representative questions; the full execute run is stretch S2.
- If the ERP runtime key and `deploymentCode` (Q-07) are issued after 11 November, ERP evidence comes from the Seed simulators, marked as such, until they are.
- RAG indexes the plant-level document slots that vcpps-api supports; module and submodule attachment is stretch S5.

## 4. What we need from Tiemac

| ID | Item | Needed by |
|---|---|---|
| Q-07 | ERP runtime access: the binding-scoped `X-API-Key` that Tiemac manages, and the `deploymentCode` of the ERP deployment bound to each demo tenant and vCPPS. The developer package itself comes from the ERP Developer Handoff page (Integration Guide, Version 2, p.6-13), which our ERP accounts in the Tiemac Internal tenancy can open. | Now (E-01 starts 28 Oct) |
| Q-14 | A working session with Marek on the integration design (IR-01) | Done (27 Oct) |
| Q-05 | A vcpps-api key scoped to Georgia Tech, for server-side document listing and download | Received 27 Oct |
| Q-06 | The LLM endpoint for answer composition (received 27 Oct), and rotation of the token that was previously hard-coded (the token shared on 27 Oct is that same token) | Rotation: 28 Oct |
| Q-12 | Is there a test environment for `georgia-tech/production`? If not, we validate on our local stack and hand the branch over for review and merge into `main`. | 4 Nov |
| Q-01 | Approval to add two internal containers, Qdrant and an embeddings service, with no published ports | 11 Nov |
| Q-02 | Approval for a separate MongoDB database, `plant_knowledge`, on the platform MongoDB | 11 Nov |
| Q-10 | May the embeddings image download its model from Hugging Face at build time, pinned to one revision? | 11 Nov |
| Q-04 | Approved text manuals for 3 demo vCPPS (testing already uses our synthetic corpus) | Sprint 3 |
| Q-13 | May real client documents be processed on team laptops for local testing? (Kickoff p.130 #06) | Before documents are shared |
| Q-03 | Who approves a document for AI use? We propose a tenant admin, recorded in our registry. | Sprint 2 |
| Q-11 | How long may replay records be kept? We propose 90 days. | Sprint 2 |
| Q-08 | Confirmation of the stretch order in section 2 and of the deviations in 3.3 | Sprint 2 |
