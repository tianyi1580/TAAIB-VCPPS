# Implementation memo

## Integration authority and compatibility

The Seed execution service remains the workbench coordinator. Narrow HTTP ports call the existing singleton ws-c `AgenticService`; no second Director, BucketStore instance or LLM answer path is introduced. ws-c Helpers dispatches each selected Seed source adapter once and Helpers_Utils checks the returned scope. ws-d remains the shared document repository plus its separate legacy RAG implementation. Fixed `/rag/query` and `/agentic/*` response goldens are preserved.

The source rules were moved onto `AgenticDirector.plan_sources(request, availability)`. Ordered semantic policies and word boundaries correct substring collisions such as `commit` inside `commitments`; rules do not look up question IDs or expected answers. The actual module, independently of the fixture Director, agrees with all 100 matrix source sets. This does not establish live source availability or execution quality.

## Contract changes

- Additive `ContextSpine.run_id` in Python/TypeScript, propagated from the saved Guided Workflow run and through source health. Existing requests remain parseable; D refuses without an authoritative run.
- Additive replay `question` and answer outcome/prompt-version fields from the compatible B-03 branch. The execution service accepts `AnswerRecord`, marks only actually cited evidence as contributing, and persists the question.
- Private ws-c module/source routes are outside gateway forwarding prefixes. Missing/mismatched trusted hop identity is denied even under permissive legacy defaults. Module outages fail without local planning fallback.
- Existing ws-a run-based dashboard/pipeline reads resolve the existing session, verify run ownership and live membership, and reject unavailable authoritative storage. Browser X-TAAIB assertions cannot establish identity. Allowed authentication headers travel through private source hops in request-local context only, never evidence/audit JSON.
- Additive `/internal/workbench/runs/{run_id}/context` returns a minimized authorized contract. Additive dashboard `evidenceOnly=true` returns that run's persisted output without compute, refresh or machine-scope writes. Normal valid dashboard behavior and successful response schemas remain compatible apart from documented additive metadata.
- Additive `/intelligence/health` release field comes from ws-a `TAAIB_RELEASE_VERSION`, default `unreleased`.
- Seed source normalization lifts ws-d nested card text/page citations and makes A metadata readable. Context-derived source query scope overrides conflicting planner parameters.

## Evidence, persistence and safety

The existing BucketStore retains scoped workbench handles and rejects correlation reuse across scopes. Legacy jobs retain in-memory behavior. Mongo replay and buckets use the proposed separate database and retain original creation dates across updates; replay reads enforce 90-day age even before physical TTL cleanup. Runtime code does not create the proposed knowledge indexes/validators; the normal ingestion CLI no longer invokes Mongo index creation, so the writer does not need index-administrator privileges.

Booster (`PromptPackageBuilder.build_workbench_packet`) compacts envelope metadata and releases only scoped permitted evidence, with a stable citation map and explicit omissions. When `EMBEDDINGS_URL` is set on `ws-c`, `AgenticService` queries its `/tokenize` endpoint (fast-path single call when all rows fit) under `WORKBENCH_EVIDENCE_TOKEN_BUDGET=16384`; on tokenizer failure or when unset, it falls back cleanly to `WORKBENCH_EVIDENCE_BYTE_BUDGET` (`65536` UTF-8 bytes), matching Tiemac's `32,768`-token `llama.cpp` context window and preventing 4- and 5-source `A+T+D+R(+E)` or high-`RAG_TOP_K` queries from falsely triggering `EVIDENCE_BUDGET_LIMIT` while still failing closed whenever any item is omitted.

Existing Enforcement checks scope/governance/freshness/required-source coverage before the StoryGame callback, keeping strict `R`-only lexical coverage on `A+R` document queries (`5/5` zero-LLM out-of-scope refusals) while evaluating multi-source `T`/`D`/`E` + `R` coverage across all permitted operational evidence, followed by structural citation validation and governed ERP `rag-audit`/`usage` callback confirmation (`23bc095`) afterward. Required gaps prevent LLM calls. Signoff/authority questions (`Q099`) cannot approve plant changes and are directed to the existing control workflow.

The B-03 StoryGame path (`grounded-answer-v1`) owns clarification, complete per-sentence cited answers aligned with Tiemac's `4,096`-token `MISTRAL_MAX_TOKENS` reply budget (`LLM_TIMEOUT_SECONDS` default `180`s, `WS_C_QUERY_TIMEOUT_SECONDS` default `240`s, optional `LLM_MAX_TOKENS`), and labelled extractive fallback. TLS certificate failures do not trigger an insecure retry. Offline `DG-03` model training (`scripts/train_descriptive_models.py` + `TAAIB_MODELS_LIVE_DIR`) emits canonical `{anomaly,pdm,forecast}/{trained_model.pkl,scaler.pkl}` artifacts and stamps `synthetic_demo_baseline` on synthetic demo builds vs `validated_model_artifact` on real Gold/Silver parquet inputs.

## Build, CI and review boundary

`georgia-tech/production` is synced with `main` (`ec61390`) and `390cc2f`. ws-c installs shared Seed contracts and shared source binding configuration; ws-b/ws-c install Mongo optional dependencies for persistent mode. CI parses, runs isolated service jobs (including `W-05` goldens, 100-row Director matrix, `DG-03` contracts, five-source E2E, `QA-1` scoped isolation, `QA-2` source-failure verification, and the demo rehearsal), retains reports, and deploys only from `main`. Existing broader compose credentials (`39` matches) were deliberately left unchanged and continue to fail `--include-compose` (`release-blockers.md`).

See `source-manifest.json` for the changed-file inventory/hashes, `verification.md` and `nov19-checkin-package.md` for local verification and demo results, `dep01-deployment-and-rollback-checklist.md` for the deployment and non-destructive rollback runbook, and `release-blockers.md` for remaining external gates.
