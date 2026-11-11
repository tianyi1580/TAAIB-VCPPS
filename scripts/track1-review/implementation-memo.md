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

Booster releases only scoped permitted evidence, with a stable citation map and explicit omissions. A configured embeddings tokenizer supplies counts; failure rebuilds under a labelled conservative byte budget. If the bounded packet loses an entire selected source, the composer receives a required gap rather than generating from incomplete evidence.

Existing Enforcement now checks scope/governance/freshness/required-source coverage before the StoryGame callback, with a separate structural citation check afterward. Required gaps prevent LLM calls. Signoff/authority questions cannot approve plant changes and are directed to the existing control workflow. Citation membership and the conservative lexical coverage gate are not general claim-entailment or industrial-safety proofs. The three positive synthetic refusals remain visible; real corpus validation is required.

The B-03 StoryGame path owns clarification, cited answers and labelled extractive fallback. TLS certificate failures do not trigger an insecure retry. Real model/ERP/telemetry availability is not fabricated.

## Build, CI and review boundary

ws-c installs shared Seed contracts and shared source binding configuration; ws-b/ws-c install Mongo optional dependencies for persistent mode. CI now parses, runs isolated service jobs, enforces audit exit codes, retains reports, and deploys only from main. The frontend loader uses Node 20-compatible ESM registration; tests and build were checked with Node 20. Existing broader compose credentials were deliberately left unchanged at the user's direction and continue to fail the redacted gate.

See `source-manifest.json` for the exact changed-file inventory/hashes, `verification.md` for results and `release-blockers.md` for unresolved gates. The container overlay and bootstrap are review artifacts only. Client provisioning, writes, external messages, integration merge and deployment have not occurred. Reverting reviewed images/configuration is the rollback action; persistent data must not be deleted as a rollback shortcut.
