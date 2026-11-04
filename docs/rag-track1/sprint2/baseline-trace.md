# V-01 Trace and inventory (code stage)

31 October 2026. Checked on `georgia-tech/production` `647b213`; the checks in §3 were also run on `main` `86b1ecf` and `feature/intelligence-cp04`.

**What this is.** A read of the code and deployment configuration, plus one local run of ws-c with the network blocked ([trace_ws_c.py](trace_ws_c.py)). No live system was contacted. **Nothing here proves what is running in production.** The running containers, databases and environment values needed Marek (V-02, §7); his answers of 3 November are in §7a. V-01 is shared with Tianyi, who has not reviewed this yet.

## 1. Main result

Tiemac's direction (31 Oct) binds the Seed ports to the existing Director, Buckets, Booster, Enforcement and StoryGame on ws-c, and describes what each retains. The code on ws-c does not match that description:

- **Only Buckets, Booster and Enforcement run on ws-c.** `AgenticService` creates a Director, Helpers, Helpers_Utils and StoryGame in its constructor and never calls them.
- **ws-c has no source selection to retain.** Its evidence plan is a fixed dictionary, and all its evidence arrives in the request body from the browser.
- **ws-c has no document or ERP evidence, no citations and no persistent store.**
- ws-d has a fully wired seven-module set that fits the Seed ports much better, but Tiemac says ws-d is not an alternative owner.

So B-02 cannot be only "wrap the existing modules". It has to extend modules on ws-c that are not used today. B-02's 24 h is probably too low.

**3 November: confirmed by Tiemac (§7a).** ws-c `AgenticService` is the seven-module path; we may extend its modules without creating new ones or changing `/agentic/*`, and ws-b may call ws-c on new internal routes, provided nothing regresses. Qdrant, embeddings and knowledge cards are not running anywhere.

## 2. Request paths

| Path | Route | Who calls it | Status |
|---|---|---|---|
| Agentic | Gateway `/intelligence/agentic/*` → ws-c `/agentic/explain\|recommend\|draft-logic` → `AgenticService.handle_*` | `GenAIAssistant.vue` (`explainViaAgentic`, `recommendViaAgentic`, `draftLogicViaAgentic`) | The live assistant path |
| Legacy RAG | Gateway `/intelligence/rag/query` → ws-b `/rag/query` → ws-d `/rag/retrieve` → `RAGOrchestrator` | `useGenAi.explain` exists, but **no component calls it** | Route exists; no UI caller found. Mock repository unless configured |
| Workbench | Gateway `/intelligence/rag/workbench/*` → ws-b Seed router → `WorkbenchExecutionService` | `FiveSourceWorkbench.vue` | On `georgia-tech/production` only, not on `main` |
| Context | Gateway `/intelligence/api/*` → ws-a | App, Guided Workflow, dashboard | Identity, tenant/vCPPS membership, Steps 1-7, runs |

## 3. What actually runs: seven modules

Evidence for ws-c: an AST scan of `backend/app/agentic_service.py` finds no attribute use of `self.director`, `self.helpers`, `self.utils` or `self.storygame`. `execute_workflow`, `handle_user_message`, `format_final_response` and `get_helper` have no callers in backend or ws-c code. The local run of all three handlers recorded 0 business calls to these four modules (only their constructors). The LLM was blocked in that run, so it took the fallback branch; the AST result covers every branch.

| Module | ws-c `AgenticService` | ws-d `RAGOrchestrator` |
|---|---|---|
| Director | **Not called.** Stages are advanced inline in each handler; the evidence plan is a fixed dictionary | `analyze_request` runs; `plan_sources` serves `/rag/plan` and the workbench today |
| Buckets | **Runs.** `Job`, `InMemoryBucketStore`, keyed by `job_id`; evidence kinds aas, telemetry, model, grasp_rl only | Runs: session evidence, in memory |
| Booster | **Runs.** `PromptPackageBuilder` and helpers; no document or ERP input | Runs: `package_evidence`, `compile_evidence_prompt` |
| Helpers | **Not called.** Evidence comes in the request body | Runs: `rag_search`, `rag_get_by_asset` |
| Helpers_Utils | **Not called** | Injected into Helpers |
| Enforcement | **Runs after the output only.** Tenant, schema, evidence sufficiency, actuator and policy checks; no citation check | Runs: `validate_output`, `block_output`, citation requirement |
| StoryGame / answer | **Not called.** The answer comes from `_simulate_llm_*` → `_call_llm`, then fallback and sanitising | Runs: `detect_ambiguity`, `ask_clarification` |

## 4. Seed port against the code it should bind to

| Port (Seed signature) | Candidate on ws-c | Gap |
|---|---|---|
| `DirectorPort.plan(request, availability) → SourcePlan` | `AgenticDirector`, `EvidencePlanStage` | No A/T/D/R/E plan or reason codes, and not on the live path. The plan exists only in ws-d (ORC-01), reached through `WsDDirectorAdapter` |
| `BucketsPort.retain_evidence_handles(correlation_id, evidence)` | `BucketStore`, `Job.add_evidence` | Keyed by `job_id`, not correlation ID. No document or ERP kinds. `JobScope` requires machine, time and role fields. `add_evidence` silently ignores unknown kinds |
| `BoosterPort.build_evidence_packet(request, evidence)` | `PromptPackageBuilder.build_package` | Takes AAS slices, telemetry, models, GRASP and constraints only; output types are explain, recommend and draft_logic |
| `EnforcementPort.evaluate(request, plan, evidence) → (policy, gaps, evidence)` | `AgenticEnforcement.validate_output` | Checks a finished output; the Seed calls this port before the answer. No citation check, no gaps returned |
| `AnswerComposerPort.compose(request, packet, evidence, gaps) → str` | `_call_llm`, `AgenticStoryGame` | LLM call is private to `AgenticService`; output contracts have no citations; StoryGame's clarification is unused |
| Audit store | `BucketStore` | Abstract class documents MongoDB as intended, but the only implementation is in memory |

**Wrapper boundary: no design yet.** ws-c exposes only the three `/agentic/*` routes plus health. Two options:

- **A, additive internal routes on ws-c (proposal).** A prefix other than `/agentic/`, which the gateway does not forward, so it stays private; ws-b calls it over the internal network. The wrappers share the one `AgenticService` and its store, and `/agentic/*` does not change.
- **B, import in-process with the Seed's `bind_existing_modules`.** The ws-b image does not contain `backend/`. Adding it would create a second bucket store in another process, which is the parallel state Tiemac rules out. Not recommended.

## 5. T and D

- T and D reach ws-c as request-body fields built in the browser (`buildTelemetryContext`, `buildModelOutputsContext`, `buildGraspRlArtifactsContext`). These are dashboard summaries, not the full Step 7 window or a stored artifact set (W-05 §2).
- Candidate server routes for the Seed adapters, all on ws-a: `/api/telemetry-window` and `/api/telemetry-signal-stats` for T; `/api/dashboard` and `/api/run-pipeline?runId=` for D. `POST /api/modeling-context` returns the `run_id` (W-05 §1). Stored runs are keyed by unique `run_id` in `run_dashboard_outputs` and `run_pipeline_layers`.
- These adapters are not bound: `bindings.json` covers A and R only. The source of persisted GRASP/RL artifacts is unconfirmed.

## 6. Inventory

| Asset | In the code | In root compose / CI | Needs Marek |
|---|---|---|---|
| Intelligence services | gateway, ws-a, worker, ws-b, ws-c, ws-d | All in the `deploy-webserver` job, from `main` only | Confirm the running host |
| MongoDB `vcpps` | ws-a and the worker: `modeling_context_sessions`, `run_pipeline_layers`, `run_dashboard_outputs`, `hitl_review_requests` | Database VM; URI set for ws-a and the worker | Confirm |
| Knowledge cards | `rag-ingest`, ws-d `QdrantMongoRepository` (DOC-03) only; `knowledge_cards`, `rag_documents` | **ws-d-rag has no environment at all**, so it runs the mock repository | Any cards anywhere? Which server and database? |
| `plant_knowledge` | Code default since April 2026 (`e57ae90`), also in the previous team's repo; that code only ever used a mock | Not set | Is it real, or just a default? |
| Qdrant | `rag-ingest`, ws-d; collection `rag_chunks__bge_small_en_v1_5__384` | **Absent**; local compose only | Anything running outside this repo? |
| Embeddings | `services/embeddings`, bge-small, 384 dimensions | **Absent**; local compose only | Same |
| Replay | Seed `AuditStore`: memory by default, optional Mongo with collection `agentic_evidence_replay`, database unset. `rag_replay_records` appears only in our docs | `TAAIB_WORKBENCH_*` not set | Namespace and retention |
| Inherited Steps 2-7 | `ContextSelector.vue` → `POST /api/modeling-context` → run compute (W-05 §1) | Deployed | Confirm nothing else is expected |

## 7. Questions for Marek (Q-15 agenda)

1. In `AgenticService`, Director, Helpers, Helpers_Utils and StoryGame are created but not called. Is this the path Tiemac means, or is another implementation deployed?
2. If it is this path: may we extend those modules on ws-c, leaving `/agentic/*` behaviour unchanged? That means an A/T/D/R/E plan in `AgenticDirector`, document and ERP evidence in Buckets and Booster, a citation check in Enforcement, and an answer composer on StoryGame.
3. May ws-b call ws-c through additive internal routes that the gateway does not expose (§4 option A)?
4. Which containers run on which host, and with what environment? Are Qdrant, embeddings or knowledge cards running anywhere outside this repo?
5. Which MongoDB server, logical database and collections for knowledge cards? Is `plant_knowledge` real?
6. Replay: the existing store is in memory. May we add a persistent `BucketStore`, in which namespace, with what retention (we propose 90 days)?
7. Legacy `/rag/query` has no UI caller in this code. Does anything else use it? We keep it unchanged unless told otherwise.
8. Not in the 31 Oct reply: the test environment before merge (Q-12) and the ERP `X-API-Key` (Q-07).

## 7a. Answers, 3 November

Written replies on Teams from Tiemac and from Marek, with two files from Marek (`Client Files/DEPLOYED_HOST_TOPOLOGY.md`, `Client Files/BASELINE_MAP_FEEDBACK.md`, checked against the CI deploy lists on `main` and `docker ps` on the three hosts). Marek said he does not know the Intelligence Layer's design intent; Tiemac answered questions 1-3.

| # | Answer | Consequence |
|---|---|---|
| 1 | Yes: the seven-module path is ws-c `AgenticService`. ws-d has a separate seven-module-style stack behind ws-b `/rag`; do not merge the two designs | B-02 and B-03 bind on ws-c |
| 2 | Yes: extend the modules on ws-c, without creating new ones or changing `/agentic/*` behaviour. The internal wiring is ours to choose | B-02 unblocked; ORC-01 rules move into `AgenticDirector` |
| 3 | Yes: ws-b may call ws-c through internal routes the gateway does not expose, as needed, provided there is no regression upstream or downstream | B-03 route stands; regression evidence goes with the review package |
| 4 | All Intelligence services run on the WebServer VM; Qdrant, embeddings, rag-ingest and any knowledge-card service run nowhere. ws-d's Mongo path is mock | They are documented gaps (baseline map §5) |
| 5 | One Mongo server for plant data, on the Database VM (a second `mongo` container on WebServer is not the authority). Keep Seed data outside `vcpps`. Database, collections and replay retention are ours to choose; tell Tiemac what we bind | Team picks the names and the 90-day TTL, records them, and reports back before writing |
| 6 | Bucket store is in memory; retention is not defined anywhere | Persistent `BucketStore` in our database (EV-01) |
| 7, 8 | Not answered | `/rag/query` stays unchanged; test environment and ERP key remain open, not with Marek |

The topology is confirmed for `main`, not for `georgia-tech/production` or our branches.

## 8. Corrections made

- `services/five-source-workbench/docs/baseline-audit.md` and `BASELINE_AUDIT_CHECKLIST.md` in the platform repo attributed all seven modules to ws-d, used class names that do not exist there, named a Qdrant collection the code does not use, listed Qdrant and embeddings without saying they are not deployed, and said CI credentials were eliminated (`.gitlab-ci.yml` still has literal `--password` arguments). They are corrected in the working tree of `georgia-tech/production`, uncommitted, pending Tianyi's review.
- `HostContextAuthorizer` in `workbench_bindings/context.py` is not bound; the workbench uses `WsASecurity` through `bind_ws_a_security`. Tianyi's `test_host_context_authorizer.py` tests the unbound class.

## 9. B-03 integration runs, 31 Oct - 1 Nov

`scripts/workbench-answer-check/run.py` on the local branch `bohan/b03-answer-composer` runs ws-b, ws-c and ws-d as separate processes over HTTP with the real Seed router, adapters, normalizers, ws-d repository and ws-c answer path. ws-a is always a stand-in. With `--real-stores` it uses the local MongoDB, Qdrant and embeddings with the synthetic corpus ingested through `rag-ingest` (OpenDataLoader, 39 cards, scanned PDF failing with `PARSE_EMPTY`). `--real-llm` uses the Tiemac LLM endpoint with synthetic content only and TLS verification on.

**Synthetic, local evidence: not deployment or live acceptance.** The corpus is 12 short PDFs written to be separable, so expect real documents to score lower. Evidence: `regression-output/workbench-answer-check-2026-11-01/` (git-ignored).

| Check | Result |
|---|---|
| Retrieval alone: labelled document and page in the top 5 | 20/20, all at rank 1 (top scores 0.69-0.94) |
| Through the whole path: R selected by the Director | 15/20 |
| Those 15, real LLM: labelled page cited | 15/15 (14 answered, 1 fell back to passages before the `[2, 3]` fix; rerun of the first 11 questions: all 10 with R answered) |
| Isolation, real LLM: other vCPPS's marker absent, model declines | 6/6 |
| Out-of-scope, real LLM: model declines, no passages shown | 5/5 |
| vCPPS with no documents | "No approved document", scope named, 0 LLM calls |
| Replay | Same tenant 200, question kept; other tenant 403 |

**Sprint 2 exit criterion 2 is not met as written.** It says the 5 out-of-scope questions return a gap *without an LLM call*. All 5 got search results and reached the LLM, which then declined. A score threshold cannot fix this: their scores are 0.44, 0.58, 0.81, 0.82 and 0.84, while real answers start at 0.69. `RAG_MIN_SCORE` near 0.65 would stop the two unrelated subjects on this corpus, but the three questions naming another line look just like that line's real question. Tuning belongs to DOC-06 on real documents. The team should decide whether to keep the wording, or accept "declines with a gap, shows no passages" and ask Tiemac through Q-08.

Bugs found and fixed on the branch:

1. **R evidence lost its text and pages.** `/rag/search` nests passages under `card`; the Seed normalizer read only top-level fields.
2. **Every R search would have been rejected.** The Seed adapter sends `{context, parameters: {question}}`; `/rag/search` read a top-level `query`.
3. **Only A was ever required.** `plan_sources` set `required` only for AAS, against §4 rule 3 of the architecture, so a document miss still called the LLM.
4. **An honest refusal looked ungrounded.** A model saying the evidence does not cover the question has no citation, so it fell back to showing unrelated passages. It now replies `NOT_COVERED`, shown as a gap with no passages.
5. **Citation markers alone passed the check,** so a reply of just `[2]` counted as an answer, and `[2, 3]` was not parsed. Both fixed; the prompt now asks for full sentences.

Still open:

- **5 of the 20 labelled questions do not select R** (three "scope-isolation marker" and two "release the demonstration batch" questions), so the path honestly declines although retrieval ranks the right page first. Add cues to the rule table when B-02 moves the plan.
- `_call_llm` hard-codes `verify=False`, so `LLM_VERIFY_TLS` has no effect. The endpoint passed with verification on, so the override can go. Not changed: it alters an existing route's call.
- The no-document message omits the indexed-document count, because the Seed adapter drops `searched_scope`.
- The clarification rule (two documents within 0.01) is provisional; it did not fire in these runs.
- Enforcement and Booster are still development stubs, so the citation check runs but the pre-answer gate does not (B-02).
- Seed core changed in three places beyond the stubs: `AnswerRecord` from the composer, R passage flattening, and `question` on the replay record. These need stating in the V-03 package.

Local stack: the `default` Colima VM rejects its SSH key and was left stopped and untouched. These runs use a new profile, `colima start track1`, which also became the current Docker context.
