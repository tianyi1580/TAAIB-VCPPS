# IR-01 integration working-session brief

Prepared 24 October; updated 25 October 2026 for the 26–27 October session with Marek, and on 27 October with the decisions recorded so far. Only rows marked as decided in the decision record are agreed; the rest of this briefing remains a proposal. Evidence: [W-05 map and findings](workflow-baseline.md), offline regression harness (`scripts/track1-regression/README.md` in TAAIB-vCPPS).

## Outcome required before B-02

Record the selected existing orchestration path, exact module/function bindings, Workflow output references, document retrieval insertion point and acceptance ownership. Keep the old `/rag/query` and `/agentic/*` contracts stable. Do not select an architecture simply because an initial Seed adapter already points at ws-d.

| Decision | Evidence / specific question | Affected work |
|---|---|---|
| Existing execution authority | ws-c uses AgenticService and its own seven modules; ws-d has a separate RAGOrchestrator. Which existing path should own workbench execution, and which callable should each Seed port wrap? | B-02, ORC-01 re-pointing |
| Answer / clarification | Which StoryGame method owns ambiguous-query clarification, and what wire shape does the host already support? Existing broad HITL scope gate is conditional on a disabled flag. | B-03; no new answer engine |
| T output | Where is the complete selected-run Step 7 telemetry window, with source/time/freshness? Current assistant forwards only dashboard summary values. | T-01 |
| D/GRASP output | Which persisted run outputs correspond to Step 2 model choices, goals, stream, horizon and SKUs? Current GRASP input is reconstructed from insight fields. | D-01, B-02 |
| Shared document retrieval | Confirm the existing KnowledgeRepository insertion point in ws-d and how AgenticService uses the same scoped cards, with no second retrieval authority. Legacy ws-b currently drops accepted modeling/time fields. | DOC-03, L-01, B-02 |
| Identity / scope | The actual ws-b factory now binds existing strict WsASecurity; 78 local tests pass, including actual mounted-route denial and stored-scope replay checks. Confirm deployment/trusted-ingress validation and the authoritative AAS/run mapping; do not infer AAS IDs from frontend fields. | C-01 team/deployment review; F2 AAS/run mapping; blocks live confidential evidence until validated |
| Acceptance #3/#4 | Which main-line changes already provide current AAS hierarchy, D+GRASP and MongoDB throughput? Identify the exact commit/source and owner of any gap. | QA-4, stretch S6 ownership |
| Environment | Is there a GT test environment for the branch? Who provisions document/ERP/LLM credentials and approved demo scope? | Q-05/06/07/12, DEMO-01 |

## Proposed proof at the session

1. Walk the Step 1-7 → saved run → dashboard → assistant field map, including actual payload examples from synthetic requests.
2. Compare ws-c and ws-d module owners and identify only the wrappers needed for B-02.
3. Show the 12 offline golden responses and local HTTP before/after captures, including current no-evidence/refusal behaviour. These are not live RAG quality or OIDC isolation acceptance.
4. Show U-01b read-only context, incomplete-session/workflow gating, disabled policy writes and errors without demo fallback.
5. Show the actual three-vCPPS ingest: 39 initial cards/points, identical reruns, supersession and failed scan with no cards/points. Ground-truth chunk/page preservation is not top-5 retrieval recall.
6. Agree the next fixed-context capture environment and where approved redacted evidence will be retained.

## Decision record to complete with Marek

| Item | Decision / owner / due date |
|---|---|
| Document storage and R source | **Decided 27 Oct.** Uploaded documents live in AAS: BaSyx File attachments in the plant-level submodels `HandoverDocumentation_{suffix}`, `HandoverDocumentationPA_{suffix}`, `Maintenance_{suffix}` and `BOM_{skuId}_{suffix}`, written by vcpps-api `POST /vcpps/{vcppsId}/documents/upload` or the dashboard Upload Doc. R reads only this source, through server-side vcpps-api list and download; the MongoDB registry/cards and Qdrant points are derived indexes. Starter Documents (dashboard, keyed by industry template, stored on disk and in MongoDB) and ERP knowledge documents are not R sources. Checked against Kickoff p.24, 32, 38, 57 and 80, Workbench deck p.49, the ERP guide p.40 and 43, and `docu/AAS_DOCUMENT_UPLOAD_GUIDANCE.md`. Owner: Usman (DOC-04), Sprint 2; needs Q-05 |
| Existing orchestration entry point and seven ports | **Decided by Tiemac, 31 Oct** (architecture clarification): the Seed ports bind or wrap the modules on the existing Agentic path (diagram label ws-c), never clone them; no second Director or answer path. Pending runtime verification of the call graph (V-01). Owner: Tianyi + Bohan, 3 Nov |
| Shared R repository call boundary | **Decided by Tiemac, 31 Oct:** ws-d serves R retrieval (`/rag/search`, R-source tool) and owns none of Buckets, Booster or Enforcement. **3 Nov:** the Database VM MongoDB, outside `vcpps`; database and collections are ours to choose and report (Q-16) |
| T window and D/GRASP run references | Pending IR-01 |
| StoryGame clarification contract and answer route | **Direction from Tiemac, 31 Oct:** AnswerComposerPort binds to the StoryGame / answer path, grounded response with citations and gaps, no shortcut. The clarification contract is still to be traced in V-01 |
| C-01 strict binding | Local repair/test evidence ready; Niki/Tianyi review, CI and deployed validation pending |
| Hierarchy/throughput acceptance ownership | Pending IR-01 |
| Q-12 environment and baseline capture scope | Pending Tiemac |

## DEMO-01 preparation

Deferred on 31 October; decide by 10 November. Preferred evidence is the agreed Q-12 environment with a real saved Workflow run and scoped live sources. If no environment is available, use the local RAG stack plus an approved recorded run of Steps 2-7, label telemetry/models as recorded, and use the agreed Q-06 LLM endpoint. The local stack alone has neither telemetry services nor the GPU model. Keep synthetic, recorded and live evidence visibly distinct. A separate ingestion-demo web page is not required.

Q-05/Q-06/Q-07 values belong in approved server-side secret configuration, never this briefing or source fixtures. Local processing of real client documents still requires Q-13. This document requests decisions; it does not authorize new access paths, external messages or deployment.

## Review package and meeting status

[25 October closeout](closeout-status.md) contains the implementation scope and evidence index. The IR-01 session with Marek has taken place (reported 27 October). Decisions are entered in the table above as they are confirmed, and mirrored in the team decision register (README §4); rows still marked Pending have no recorded outcome yet. Do not turn a proposal into an approval by editing this briefing.
