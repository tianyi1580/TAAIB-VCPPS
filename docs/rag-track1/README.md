# RAG Track 1: Specification and MVP Scope

| | |
|---|---|
| Team | DCC-6347 (Keyang Lyu, Tianyi Ma, Usman Rashid, Bohan Zhang) |
| Client | Dr. Michael Treasure, Tiemac (TCOMT Corporation) |
| Status | Team working specification; client decisions and acceptance deviations remain open. |
| Plan baseline | 31 October 2026 revision of the client plan (last Word export: v5, 23 October) |
| Documentation aligned | 31 October 2026 for the seven-module binding and the storage direction; other sections 24-27 October |

This folder describes the Track 1 target and its delivery sequence. [client-plan.md](client-plan.md) is the client-facing plan; [delivery-plan.md](delivery-plan.md) contains the engineering tasks and acceptance checks. Both replace the 11 October plan. Their current scope takes precedence over earlier technical decisions. Architecture and API details that depend on the baseline verification (V-01, V-02) remain proposals, not approved interfaces or deployed behaviour.

| File | Purpose |
|---|---|
| [architecture.md](architecture.md) | Existing paths, target integration, source bindings, failure behaviour and security |
| [data-model.md](data-model.md) | Document registry, chunks, vector index, replay and lifecycle |
| [api.md](api.md) | External contracts, proposed internal interfaces and CLI status |
| [delivery-plan.md](delivery-plan.md) | Status by user story and task, in the Iteration Plan's layout: who did what, acceptance criteria |
| [Final handoff package (zip)](Team6347_Track1_Final_Handoff.zip) | Client handoff for the release in `main` (`954c7b3`, 7 Dec; running as `adfca2b` since 8 Dec): implementation memo, acceptance evidence, known limitations, demo path, developer notes, local environment and evidence. Start with `README.md` inside |
| [Niki handoff and DD v2 contribution](handoff/2026-12-02-niki/README.md) | December 2 feature/MR, local QA-4 evidence, acceptance checklist, runbook and remaining owners; no live ERP/deployment claim |
| [Tianyi handoff and DD v2 contribution](handoff/2026-12-02-tianyi/README.md) | Reconciled branch (`35342d7`), `32k`/`4,096` LLM budget alignment, `US3`/`S6` `vcpps_states` throughput KPI & `"No data"` guards, `ws-d` `0`-CVE remediation, `QA-3`/`S2` 100-question matrix report, `DG-03` convergence-clean `.pkl` trainer & `15/15` contracts, `DEP-01` rollback/security notes, Steps 1–7 / 7-module / API contract examples, MR !69 review, and `DD v2` inputs |
| [delivery-plan-detail.md](delivery-plan-detail.md) | Task descriptions, dependencies, sprint exit criteria, tests, handoff package and demo |
| [client-plan.md](client-plan.md) | Current client-facing schedule, scope and questions |
| [local-env/](local-env/README.md) | Team local environment: the same Intelligence Layer stack with stand-ins and synthetic data on every machine (`./local.sh setup`) |
| [Sprint 1 review records](sprint1/closeout-status.md) | Implementation evidence, review history, local validation and remaining closure work |
| [sprint2/baseline-trace.md](sprint2/baseline-trace.md) | V-01 code-stage trace and inventory: what actually runs, port gaps, questions for Marek |
| [sprint3/diagram/](sprint3/diagram/TAAIB_Intelligence_Data_Flow_2026-11-19.png) | Data-flow diagram of the Intelligence Layer and the five sources, revised 19 Nov for `georgia-tech/production` `8561059` (`.drawio`, PNG, PDF; panel "Changed since 8 Nov") |
| [sprint2/diagram/](sprint2/diagram/TAAIB_Intelligence_Data_Flow_2026-11-08.png) | Earlier versions of the same diagram: 8 Nov and 3 Nov |
| [sprint2/v03-review-package.md](sprint2/v03-review-package.md) | Review package for Tiemac before integration reaches `main`: diagram, baseline map, evidence and replay example, regression |
| [sprint2/dg01-d-gap-audit.md](sprint2/dg01-d-gap-audit.md) | First pass of the Descriptive AI and GRASP+RL gap audit (DG-01) |
| [sprint3/nov19-checkin-package.md](sprint3/nov19-checkin-package.md) | November 19 check-in & technical demo readiness package (4-source Booster/Enforcement/StoryGame fixes, `DG-03` `.pkl` bundles, `DEP-01` rollback checklist, `10/10` demo rehearsal) |
| [client-access.md](client-access.md) | Client API endpoints and credentials received on 27 Oct (vcpps-api, LLM, Spark master) |

## 1. Goal

Complete the Five-Source Workbench inside the existing Intelligence Layer. The tenant comes from the authenticated platform session; the selected vCPPS and modeling context come from Guided Workflow Steps 1-7. Every answer must show its source decisions, permitted evidence, citations, freshness and gaps, and be replayable by correlation ID.

The five sources are A (AAS), T (Telemetry), D (Descriptive AI + GRASP), R (RAG Documents) and E (ERP business context). All five are in the MVP. T and D reuse the outputs of Steps 2-7. R adds OpenDataLoader parsing and real scoped retrieval. E uses the ERP RAG API, contract 1.1 / ERP 8.5.2, within the selected vCPPS's server-side deployment binding.

The workbench must run through the existing seven-module path: Director, Buckets, Booster, Helpers, Helpers_Utils, Enforcement and StoryGame. The Seed code set is used end to end (client requirement, 27 Oct): its execution service runs every workbench query, with its ports bound to these existing modules through narrow wrappers, and only its development stubs are replaced. Tiemac's clarification of 31 Oct places those modules on the existing Agentic path (ws-c `AgenticService`, confirmed 3 Nov); ws-d serves R retrieval. The existing Director stays the source-selection authority.

## 2. Baseline and implementation status

The plan records `georgia-tech/production` at `647b213`. This is a code/planning baseline, not proof of deployment. The course mirror and platform checkout can contain different commits; inspect the target checkout before implementation.

| Area | Baseline / recorded progress | Remaining work |
|---|---|---|
| Inherited paths | GenAI Assistant uses ws-c `AgenticService` / `backend/app/rag/agentic_*`; legacy `/rag/query` reaches ws-b → ws-d `RAGOrchestrator`. Two seven-module implementations exist. | W-05 maps both paths and records golden responses. Tiemac directs the Seed ports to the Agentic path (31 Oct); V-01 confirms its call graph. |
| Document preparation | DOC-01 fixture ingestion and DOC-02 local embeddings completed 19 Oct. MongoDB registry/cards, OpenDataLoader, chunking and Qdrant indexing exist on the platform branch. | DOC-04 live vcpps-api source and lifecycle commands; production integration. |
| Retrieval | DOC-03 merged 28 Oct (`ef8d767`): `QdrantMongoRepository` behind the existing interface, default still `RAG_REPOSITORY=mock`. | V-02 confirms the real data stores before any shared use; DOC-06 tunes quality. |
| Seed and UI | W-04, B-01, ORC-01 and U-01 recorded complete; router, initial source planning and Vue tab are grafted. | B-02 replaces development port stubs with wrappers on the existing Agentic path and moves the ORC-01 plan onto the existing Director. |
| Context | C-01 host identity/context bindings recorded complete. | U-01b removes editable scope, hard-coded context and automatic demo fallback. Production identity switches must be set and checked by DEP-01. |
| Security and CI | W-02 credential parameterisation complete. W-01 audit and W-03 CI are on the branch; the audit needs correcting (V-01) and `.gitlab-ci.yml` is invalid at line 105. | Client token rotation Q-06, scans, production flags and full regression evidence. |
| Test corpus | C-02 synthetic corpus completed 21 Oct: 3 vCPPS, 2 tenants, canaries, a scan and labelled questions. | Run and retain isolation, retrieval-quality and deployed evidence. Fixture PASS is not live-source acceptance. |

## 3. Scope and acceptance

### 3.1 MVP

| ID | Capability | Acceptance |
|---|---|---|
| M1 | Session-owned tenant and read-only Workflow Steps 1-7 context; server-side tenant/vCPPS authorization on every relevant call | Incomplete workflow is blocked; unauthorized scope touches no source; identity-service failure fails closed. |
| M2 | Plant-level document registration, OpenDataLoader parsing, chunking, local embeddings, indexing, approval and retirement | Three vCPPS indexed with provenance; unchanged sync is idempotent; replaced files supersede old versions; scanned PDF fails with no cards/points. |
| M3 | Shared real document retrieval for Workbench, `/rag/query` and GenAI Assistant | Qdrant filters tenant/vCPPS/active/approved before scoring; MongoDB re-check; no leakage. L-01 authorizes legacy retrieval before deployment. |
| M4 | Existing StoryGame/answer path with bounded evidence, clarification, private LLM and pre/post Enforcement | Correct document and page in top 5 for ≥80% of 20 labelled questions; all 5 out-of-scope questions return gaps without an LLM call; LLM failure gives labelled extractive evidence. |
| M5 | A/T/D/R/E bindings and reason-coded planning through the existing seven-module path | A selected in 100/100 plan-only rows, R agreement ≥90/100, mismatches reviewed; representative execute paths below. T/D use the selected workflow outputs. |
| M6 | Persistent evidence and replay | Record question, authorized context, intent, plan, trace, evidence, policy, gaps, answer and versions; replay stored results without regeneration; other tenant gets 403. |
| M7 | Workbench within the current Vue shell | Read-only context, source tiles, reasons, trace, evidence inspector, document status, page citations and replay; live errors remain visible gaps. |
| M8 | ERP governance, release and proof | Live ERP evidence, deployment isolation, freshness/realityClass and `rag-audit`; regression against W-05; hierarchy, D+GRASP and throughput evidence per QA-4; release ready for Tiemac review/merge or deployed in an agreed environment. |

Representative execute paths: Q001 (A+R), Q006 (A+T), Q093 (A+T+D+R), Q010 (A+T+D+E), Q099 (all five). Plan-only coverage is all 100 rows; full execute coverage is stretch S2. Do not infer that all 100 questions are answerable just because bindings exist.

### 3.2 Stretch order

Start only after the Sprint 2 checks remain green at the start of Sprint 3 (11 Nov), and never ahead of Sprint 3 MVP tasks.

| ID | Stretch | Owner |
|---|---|---|
| S1 | Operator/Developer/Admin/Evidence modes, readiness, read-only policy, UI document approval, JSON evidence export | Bohan + Tianyi |
| S2 | All 100 matrix questions in deployed execute mode with reviewed waivers | Tianyi |
| S3 | Local OCR for scanned PDFs | Bohan |
| S4 | Performance and observability validation | Niki |
| S5 | Machine/module document scope once the upload API supports it | Usman |
| S6 | AAS hierarchy UI rework and MongoDB throughput implementation where IR-01 finds gaps in Tiemac main-line coverage | Tianyi + Niki |

### 3.3 Boundaries and deviations requiring Q-08 confirmation

- Track 2 and the separate Azure/IaC status app are dropped.
- The proposed matrix baseline is 100 plan-only rows plus the five representative execute paths; full execute is S2.
- Live ERP is the MVP target. The ERP handoff is the developer package in the Integration Guide, Version 2; Q-07 now asks only for the runtime key and `deploymentCode`. Use explicitly labelled Seed simulators until they are issued; the plan requests a deviation if that happens after 11 Nov. Simulator results are not live ERP acceptance.
- Documents attach to plant-level slots today. Machine/module attachment is S5; do not invent module IDs.
- Hierarchy and throughput acceptance still require QA-4 evidence. IR-01 determines ownership; these criteria are not simply removed from acceptance.

## 4. Decision register

| ID | Current decision | Status / reference |
|---|---|---|
| D-01 | Feature branches and reviewed MRs into `georgia-tech/production`; Tiemac merges to `main` and controls live deployment. | delivery-plan-detail §1 |
| D-02 | Preserve existing routes and request/response contracts; use W-05 golden responses before/after changes. Legacy `/rag/query` gains authorization before serving real documents. | W-05, L-01 |
| D-03 | Workbench boundary stays in ws-b at `/rag/workbench/*`, behind the existing gateway. Reuse the current app shell and authenticated session. | B-01, U-01b |
| D-04 | Workbench execution uses the existing seven-module path. **Decided by Tiemac, 31 Oct:** the Seed ports bind or wrap the modules on the existing Agentic path (diagram label ws-c), never clone them; ws-d serves R retrieval and owns none of Buckets, Booster or Enforcement. **Confirmed 3 Nov:** the path is ws-c `AgenticService`; its modules are extended, none created, `/agentic/*` unchanged; ws-b may call ws-c on internal routes the gateway does not expose, provided nothing regresses. | Clarification p.2-4, V-01, V-02, B-02 |
| D-05 | Existing Director remains source-selection authority; no second Director on the workbench path. The ORC-01 rules and reason codes move onto it; the workbench's current ws-d adapter is transitional. | Clarification p.4, ORC-01, B-02 |
| D-06 | Uploaded documents live in AAS: BaSyx File attachments in the plant-level submodels (HandoverDocumentation, HandoverDocumentationPA, Maintenance, BOM per SKU), written by vcpps-api or the dashboard Upload Doc. R reads document bytes and metadata only from there, through server-side vcpps-api; MongoDB and Qdrant hold the derived registry, cards and vectors. Starter Documents and ERP knowledge documents are not R sources. No new document-upload UI in MVP. | IR-01 (27 Oct), DOC-04, Q-05 |
| D-07 | OpenDataLoader local CPU parsing preserves reading order, pages and bounding boxes. Failed parsing yields no searchable partial document. | data-model §4 |
| D-08 | Local `BAAI/bge-small-en-v1.5`, 384 dimensions; pinned model baked into image. Changing model requires a new collection and re-index. | DOC-02, Q-10 |
| D-09 | MongoDB knowledge cards are the system of record; Qdrant holds vectors, `card_id` and hard scope filters only; local embeddings are compute. **Server confirmed 3 Nov:** the Database VM MongoDB, outside `vcpps`. The logical database, collections and replay retention are ours to choose and report to Tiemac before writing (Q-16); `plant_knowledge` is the code default until we decide. Qdrant and embeddings run nowhere today, so they are documented gaps. | Clarification p.5-6, Q-02, V-02, data-model §2-3 |
| D-10 | Structure-aware chunks target 350 tokens, hard max 480, at most 2 consecutive pages; tune with labelled questions and re-index. | data-model §4, DOC-06 |
| D-11 | Scope/lifecycle/approval filters inside Qdrant before scoring, followed by MongoDB scope re-check. | DOC-03 |
| D-12 | A Tenant Admin approves a document for AI use (Tiemac, 16 Nov). The platform records the approval for documents attached to the AAS and returns it through the document API; ERP knowledge-governance decides for ERP documents (E-02). Our registry mirrors both, keyed by vCPPS ID, and is not an approval authority. No approval record means not searchable. | data-model §6 |
| D-13 | Internal one-shot ingestion CLI; UI document status/file access authorized by host context. | DOC-01, DOC-04, U-02 |
| D-14 | Host identity and vCPPS authorization fail closed. DEP-01 explicitly enables/checks identity, context authorization and TLS verification; current ws-b identity-switch defaults are false. | C-01, DEP-01 |
| D-15 | New workbench/storage fields use snake_case; legacy routes retain camelCase. | api §6, data-model §8 |
| D-16 | Reuse or extend approved infrastructure; a new database or container needs a documented gap and Tiemac's review. Replay extends the existing Buckets / evidence records with correlation IDs. Gate before integration is merged: no parallel Agentic path, no replacement RAG, no cross-vCPPS leakage, no unapproved persistence. | Clarification p.6-7, V-02, V-03, EV-01 |

## 5. Constraints

1. Read-only source evidence: no plant, PLC, BaSyx or ERP business writes. Read-semantic POST and the required ERP audit POST remain allowed; no source PUT/PATCH/DELETE bindings.
2. Tenant and selected-vCPPS scope are server-authoritative, including replay, document files and ERP deployment mapping.
3. Secrets stay in server-side configuration, outside browser code, prompts, traces and evidence.
4. Production Qdrant/embeddings/ingestion have no published ports. DEP-01 modifies root `docker-compose.yml`, the deployment artifact used by CI, not only the optional intelligence compose.
5. Missing, blocked, unavailable, stale or unbound sources create visible gaps. Never manufacture zeros or replace live errors with demo evidence.
6. Existing flows remain regression-clean against W-05. Verify first, bind second, prove no regression: the V-01 and V-02 results are recorded before the live path changes.
7. No provisioning or writes on a shared environment until Tiemac has reviewed the documented gaps and our database choice (Q-16); the topology was confirmed on 3 Nov. Deployed code and container configuration override names in a draft drawing.

## 6. Client questions

The current request list and deadlines are maintained in [client-plan.md §4](client-plan.md#4-what-we-need-from-tiemac): Q-01 containers; Q-02 database; Q-03 approval authority (answered 16 Nov); Q-04 approved manuals; Q-05 document API key (received 27 Oct); Q-06 LLM endpoint (received 27 Oct) and token rotation; Q-07 ERP runtime key and deploymentCode; Q-08 stretch/deviations; Q-10 model download; Q-11 retention; Q-12 environment; Q-13 laptop processing; Q-14 integration session (held 27 Oct); Q-15 written topology confirmation (received 3 Nov); Q-16 review of the gaps and our database choice; Q-19 Workbench approval write-back (answered, live 23 Nov); Q-20 complete document listing for the live sync. Tiemac answered our binding and storage questions on 31 Oct and 3 Nov; Q-07, Q-12 and Q-16 are still open.

Q-09 is historical: plant-level slots are documented in `docu/AAS_DOCUMENT_UPLOAD_GUIDANCE.md` (19 Oct). Machine/module attachment remains S5. No open question is treated as answered by this documentation update.

## 7. Risks and dependencies

| Risk | Effect | Response |
|---|---|---|
| Runtime trace differs from the ws-c label, or ws-c has no per-port interface | B-02 design changes; T-01 and D-01 wait | Closed 3 Nov: Tiemac confirmed the path and the internal-route boundary. |
| Q-05/Q-06/Q-07 missing | Live document, LLM or ERP acceptance blocked | Develop against fixtures/simulators, label them, retain the live acceptance gap. |
| Q-12 no test environment | Cannot prove deployed integration | Decide DEMO-01 by 10 Nov; use local stack with labelled recorded Steps 2-7 outputs and agreed LLM, hand over branch for review/merge. |
| Topology unverified, or no existing Qdrant, embeddings or persistent evidence store | Deployment blocked; a documented gap needs Tiemac's review, and DOC-01 work may need rework | Confirmed 3 Nov: none exist. Validate locally; hold shared writes; send the gaps for review (Q-16). |
| Small-model retrieval misses | Incorrect document/page | DOC-06 labelled evaluation, tune score/top_k/chunks, re-index if changed. |
| Capacity | About 215 h remain against about 170 h available (31 Oct estimate) | Decide what to trim by 5 Nov; protect verification, binding and proof work. |

## 8. Sources and traceability

Current planning authority: client-plan (31 Oct revision), delivery-plan, client feedback incorporated there, and Tiemac's architecture clarification (`Client Files/TAAIB-vCPPS_Team6347_Architecture_Clarification.pdf`). Original inputs: Kickoff, Workbench v2, Seed handoff/CP05, ERP guide v2 (contract 1.1 / ERP 8.5.2), team Iteration Plan, DD v1 and user research. For ERP, the authoritative file is `Client Files/TAAIB-vCPPS_Platform-ERP-Source5-RAG-API-GT-Track1-Development-Guide-Version2.pdf` together with the Developer Package 1.1 it points to; `ERP Platform RAG API Integration Guide.md` is a short summary of it, and the earlier 8.4.8 PDF is superseded. Original client materials and earlier dated deliverables are historical sources, not rewritten specifications.

| Acceptance area | Tasks / evidence |
|---|---|
| Release reconciliation (Kickoff #1) | DEP-01, QA-4, release hash and rollback notes |
| Selected context (#2) | C-01, U-01b, W-05, isolation checks |
| Hierarchy / D+GRASP / throughput (#3-4) | IR-01 ownership, T-01, D-01, QA-4 |
| Document ingest and scoped retrieval (#5-6) | DOC-01–04, DOC-06, L-01, U-02, QA-1 |
| Live ERP (#7) | E-01/E-02, deployment binding, evidence and matching rag-audit |
| No regression (#8) | W-05 baseline, QA-4 and smoke screenshots |
| Seed DoD / matrix | delivery-plan-detail §5-7; five representative execute paths; Q-08 deviations explicitly pending |
