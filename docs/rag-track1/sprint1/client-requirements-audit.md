# Client requirements audit

24 October 2026. Reviewed current `TAAIB-vCPPS` working tree on `georgia-tech/production` (inherited HEAD `89b17d7`), including the W-05/U-01b changes. This is a local source and test audit. It makes no claim about client production, credentials, authorization at the live gateway, or client acceptance of proposed scope reductions. No runtime implementation was changed during the 24 October audit. The 25 October follow-up below records the subsequent repair.

The frontend changes support the client's preserve-first/context/error requirements. The integrated system does not yet satisfy Track 1 acceptance. W-05 has a useful local baseline but still needs deployed-state evidence; U-01b closes its frontend subset. The 25 October follow-up closes the local host-authorization composition defect; full context propagation and deployed acceptance remain open.

## 1. Primary requirements inspected

Files under workspace `Client Files/`, kept unchanged:

- `Final Student Handoff Guide — TAAIB – vCPPS Five-Source Adapter Workbench.docx`, sections 1-3, 5-10 and 12.
- `Delivery Manifest - CP05 Security and Production Boundaries.docx`, sections 1-10.
- `Delivery Manifest — Final Reconciliation, Hardening & Release.docx`, host bindings, seed-versus-integration distinction and final acceptance principle.
- `TAAIB_vCPPS_Phase2_GT_Kickoff_Development_Guide.pdf`, verified PDF pages 57-61 and 74-81, especially the eight acceptance criteria on page 80.
- `TAAIB-vCPPS_Platform-Five-Source-Adapter-Workbench-GT-Track1-Development-Deck-v2.pptx`, displayed slide labels 28, 38-40, 42, 71, 73-74. The displayed labels differ from physical slide order; this audit uses the slide's displayed label.
- `ERP Platform RAG API Integration Guide.md`, contract 1.1 / ERP 8.5.2, startup/retrieval/evidence/audit/acceptance requirements.

The 23 October Word v5 team plan is a scheduling/scope proposal. It does not by itself override the client's original acceptance criteria. Exceptions still awaiting Q-08 cannot be reported as client-approved.

## 2. Findings in priority order

### F1 P0 Host authorization composition — repaired locally on 25 October

**25 October follow-up:** the actual ws-b factory now invokes existing `bind_ws_a_security`, requiring both checks even when environment flags are false. The old fallback adapters are no longer selected by that factory. 78 focused tests pass, including 22 tests of the actual factory/router mount: own-scope access, cross-tenant and wrong-vCPPS denial, unavailable/fallback directory denial, browser actor replacement and replay membership re-checks. Upstream session/directory responses in those tests are fakes. Client deployment, trusted-ingress configuration and live OIDC acceptance remain unverified. See [Sprint 1 closeout](closeout-status.md).

**Original 24 October finding (historical, preceding the repair):**

Requirement: CP05 sections 1-2/9 and Handoff Phase D require host identity, authorized selected-vCPPS scope and fail-closed behaviour. The requirement applies to plan, execute, health, source-test and replay, with replay authorized using stored scope.

Evidence:

- `services/ws-b-knowledge-rag/workbench_bindings/__init__.py:62-78` defaults both REQUIRE_* switches to false and instantiates `HostIdentityAdapter` / `HostContextAuthorizer`.
- `identity.py:18-45` returns fallback user `platform-user` and role `operator` even for empty headers, rather than resolving the host session.
- `context.py:28-59` uses the requested tenant's directory without a session-tenant comparison, accepts names as membership, does not reject fallback directory data and permits upstream failure unless STRICT_CONTEXT_CHECK is enabled (default false).
- Local reproduction of this exact composition produced an actor with empty identity headers, allowed a simulated ws-a outage, and allowed a fallback directory match for a request-selected tenant. All upstream responses were local fakes; this is not an assertion that live customer data was accessed.

An existing implementation, `services/five-source-workbench/src/taaib_workbench/integration/ws_a_security.py`, resolves the session, compares tenant, rejects non-live directory data and requires stable membership. Its `bind_ws_a_security` hook is currently referenced in tests, not the actual ws-b composition. Its 56 focused security/host-contract tests passed locally. That result does not certify the active route.

Next after the local repair: teammate review, CI and deployed host/session verification; explicitly enforce deployment switches including TLS. Do not claim C-01 production Done or expose real document evidence before this passes.

### F2 P1 The full selected workflow and resolved AAS context do not yet reach execution

Requirement: Kickoff page 80 #2, Handoff Phases B/F and Deck label 40 require the selected context to travel with evidence calls; unresolved AAS context blocks an answer. The current plan additionally requires T/D to consume the selected Workflow outputs.

Evidence:

- `frontend/src/modules/five-source-workbench/integration/hostContext.ts:8-13` passes tenant, vCPPS and time window only. No authoritative AAS mapping is present; `blockedReason` does not test AAS resolution.
- `workflowKey` at line 36 invalidates old results when model/run choices change, but it is a frontend-only key. `services/api.ts:74-82` sends neither the run ID nor model/goal/stream/horizon/SKU/run-output references.
- Legacy ws-b `app.py:154-163` also drops accepted modeling/time fields before ws-d retrieval.

The new frontend correctly avoids fabricating AAS/module IDs and removes editable scope. This is partial compliance, not proof that every source used the full authorized context.

Next: establish the authoritative AAS and run/output mapping in IR-01; block unresolved required AAS and pass server-validated workflow/run references through the agreed contract. Missing site/module information must remain unavailable, not be guessed.

### F3 P1 Existing seven-module authority is not fully bound

Requirement: Handoff sections 1/3 Phase C/12 and Kickoff page 61 require preserving the existing Director, Buckets, Booster, Helpers/Helpers_Utils, Enforcement and StoryGame/answer path.

Evidence: active ws-b composition binds DevelopmentBuckets, DevelopmentBooster, DevelopmentEnforcement and DevelopmentAnswerComposer. The initial ws-d Director is real, but the final relationship with ws-c AgenticService remains IR-01 work. A Seed workbench orchestration object is not automatically prohibited; the failure is that its ports do not yet invoke the existing authorities and selected live evidence path.

Next: agree existing service/function ownership in IR-01 and implement B-02/B-03 wrappers, pre/post checks, clarification and grounded fallback. Preserve both old API contracts and compare their recorded responses.

### F4 P1 Document preparation exists, but live retrieval and citations are incomplete

Requirement: Kickoff pages 57-60 and page 80 #5-6; CP05 section 7 require AAS-document ingestion, OpenDataLoader structure/page/bbox, approved active content, tenant/vCPPS filters before retrieval, MongoDB authoritative text and proven citations/isolation.

Evidence:

- `services/rag-ingest/` and `services/embeddings/` implement fixture registration/parsing/chunking/embedding/indexing with scope/provenance fields and tests.
- `services/rag-ingest/cli.py:80-81` explicitly rejects live sync without `--source`; standalone approve/retire/reindex are not shipped.
- `services/ws-d-knowledge-rag/rag_orchestrator.py:87` still constructs MockMongoRepository.
- The R source binding names `/rag/search` and `/rag/cards`, but those routes are not implemented by the current ws-d app. Configuration alone is not a live binding.

Next: DOC-03 real scoped repository/search/card fetch, DOC-04 authorized live source and lifecycle, L-01 legacy authorization, then citation/document-file UI and the three-vCPPS leakage proof. The local parser/indexer work is not evidence that runtime retrieval meets the client's filters.

### F5 P1 T/D/ERP and persistent replay remain integration work

Requirement: Handoff Phase B/section 10, Kickoff page 80 #4/#7 and ERP guide require five governed evidence sources; Deck label 38 requires reproducible records.

Evidence: active `bindings.json` contains only A/R paths. T/D/E source capabilities are not bound. The ERP adapter class exists in the Seed, but the host has no configured contract handshake, deployment-scoped live retrieval or correlated rag-audit proof. Current factory uses InMemoryAuditStore with its default settings, so a registered replay route is not durable MongoDB replay.

Next: T-01/D-01 mapped Workflow outputs; E-01/E-02 handshake, allowed resources, freshness/realityClass, governance and audit; EV-01 Mongo persistence/retention and stored-context authorization. Q-05/06/07/11/12 still govern live dependencies and evidence.

### F6 P1 Existing regression and acceptance evidence are only partial

Requirement: Handoff sections 9-10 and Kickoff pages 75-77/80 require deployed regression, three-vCPPS isolation, source failure permutations and representative execute paths.

Evidence at the 24 October audit: 12 exact offline legacy snapshots and 13 frontend tests pass. The 25 October follow-up adds real local HTTP before/after captures and 78 host-security tests; see the closeout report for the environment and limits. They do not implement the 100-question matrix or Q001/Q006/Q093/Q010/Q099 end-to-end proof. The new legacy harness deliberately omits optional Seed mounting; real mounted Workbench plus gateway integration is outside its scope. Existing Seed fixture/matrix tooling is present but is not proof of live routing or data. Deployed login/navigation/subscription/AAS smoke and private LLM acceptance were not run.

Next after the 25 October host-composed tests: retain the local baseline, run the agreed environment's representative execute and failure/isolation suite, and attach reviewed waivers and release-labelled evidence. Never regenerate golden files just to absorb unintended regressions.

## 3. This iteration versus the client requirements

| Requirement | Current result | Limit |
|---|---|---|
| Reuse existing Vue shell/session/workflow; no second SPA/login/token store | Frontend subset met | Shared session reader reuses the current endpoint; local backend composition repaired, deployment remains unverified. |
| Selected context is read-only and no hard-coded tenant/actor fallback | Frontend subset met | Full AAS and workflow/run propagation is F2. |
| Missing workflow/session blocks execution | Frontend subset met | Direct backend calls now use the strict host binding locally; unresolved AAS remains F2. |
| Live Workbench failures do not turn into demo success | Frontend subset met | Source-specific missing/stale/blocked gaps still require real bindings; old GenAI Assistant fallback was not changed. |
| Context switch clears stale evidence/results | Frontend subset met | Tested across vCPPS/session/run/model changes, including late replies. |
| Admin policy mutation disabled without admin authorizer | Frontend subset met; Seed route hook present | No claim that admin role/production integration is complete. |
| Exact replay preserves host selection | Frontend subset met | Durable storage and actual stored-context access are F1/F5. |
| W-05 deployed baseline and complete source audit | Partial | Code mapping and synthetic snapshots available; no live baseline/OSS/production infrastructure certification. |
| Ingestion demo web page | Not required by the cited acceptance | Removing that local page does not remove the required real document ingest/status/citation evidence. |

## 4. Kickoff page 80 acceptance crosswalk

| # | Client criterion | Current assessment | Evidence still needed |
|---|---|---|---|
| 1 | Deployment reflects reconciled repository state | Not verified for this working tree | Release hash, clean artifact, actual UI/API comparison and rollback evidence |
| 2 | Selected vCPPS visible and propagated | Partial | F1/F2; authorized AAS and selected-run scope in real source requests |
| 3 | Plant Hierarchy uses current AAS hierarchy | Existing route/code, no acceptance proof in this audit | Current hierarchy tree versus authoritative AAS API payload |
| 4 | D+GRASP maintained/working; throughput from MongoDB | Existing code, no acceptance proof in this audit | Actual run outputs, KPI query/source metadata, no-data correctness |
| 5 | RAG indexes AAS module/submodule documents | Partial fixture pipeline | Live source ingest log/chunk provenance; plant-only deviation remains Q-08/S5 |
| 6 | RAG retrieval selected-vCPPS scoped | Not complete | Real repository, filters, 3-vCPPS leakage suite and cited answers |
| 7 | ERP implemented as fifth source | Not integrated in current host bindings | ERP trace, freshness/reality class, answer contribution and matching rag-audit |
| 8 | Existing flows have no regression | Partial local proof | Deployed login/navigation/AAS/subscription/health/assistant smoke |

## 5. Plan deviations are not automatically client-approved

- Full 100-question execute coverage is client baseline work. The team's proposed 100 plan-only plus five execute compromise remains Q-08, not a confirmed waiver.
- UI modes/readiness/policy view/evidence export appear in the client's Workbench requirements. Calling them stretch S1 is a team priority decision; it does not remove their eventual acceptance requirement without client agreement.
- Live ERP is required. Explicitly labelled simulators are useful development tools; the late-package exception remains proposed, not live-ERP acceptance.
- Plant-level slots are the current supported upload boundary. Machine/module narrowing is conditional on authoritative metadata; acceptance of plant-only delivery still needs the proposed deviation confirmed.
- Track 2 is dropped in the latest team plan. This audit does not have independent client confirmation of that later scope decision and does not treat old Kickoff Azure requirements as current implementation tasks without clarification.

## 6. Historical local checks performed in the 24 October audit

- `npm run test:workbench`: 13 passed.
- `python scripts/track1-regression/run.py` using the isolated Python 3.12 environment: 12 offline cases matched existing goldens.
- Seed `tests/test_ws_a_security.py` and `tests/test_ws_a_host_contract.py`: 56 passed with mocked transport; the actual host composition remains unwired to that binding.
- Local active-composition reproduction: default REQUIRE_* false, InMemoryAuditStore, fallback actor from empty headers, ws-a failure allowed, fallback-directory membership allowed. No client system calls were made.
- Source inspection, primary client document extraction and git whitespace checks completed. No new build/deploy or live acceptance was claimed.

Recommended implementation order: F1 authorization composition and route-level tests → F2 complete context/AAS contract → IR-01/B-02/B-03 and DOC-03/04 → T/D/E plus persistent replay → release-labelled isolation/failure/matrix/regression evidence. Continue independent local work while external decisions/access remain open; do not silently invent interface or deployment authority.

## 7. 25 October closeout addendum

The three-vCPPS ingestion review now ran against actual local OpenDataLoader, pinned embeddings, MongoDB and Qdrant: 39 initial cards/points, exact no-op reruns, successful supersession, and scanned PDF `PARSE_EMPTY` with zero cards/points. This proves fixture preparation/lifecycle, not retrieval leakage or citation quality. F2–F5 integration gaps and client acceptance criteria remain open. Detailed evidence, final local checks and pending IR-01 decisions are indexed in [Sprint 1 closeout](closeout-status.md).
