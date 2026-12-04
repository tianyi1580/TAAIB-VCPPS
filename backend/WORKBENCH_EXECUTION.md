# Workbench execution through the existing Agentic service

The mounted ws-b Workbench delegates `/query/plan`, `/query/execute` and `/evidence/{correlation_id}` to internal ws-c endpoints. Existing `AgenticService` owns query stages. Production does not install a ws-d Director or development Buckets, Booster or Enforcement ports, and does not invoke the Seed `WorkbenchExecutionService` loop. The isolated Seed infrastructure and its tests remain available.

## Authority and request flow

1. ws-b resolves the host session and verifies live selected tenant/vCPPS membership.
2. The query facade forwards only the original allowlisted identity headers to ws-c. Browser actor/role claims are omitted. ws-c independently resolves identity and verifies current membership; body context cannot override authenticated tenant scope.
3. The existing Director's additive `plan_sources` selects tools. Existing legacy workflow handlers keep their contracts; ws-d supplies document retrieval only.
4. Existing Helpers invokes configured AAS/document adapters and the authorized saved-run telemetry adapter. Source policy utilities perform mechanical eligibility, method and redaction checks. Helpers/Utils reject mixed context, correlation and explicit source-scope mismatches.
5. The existing Bucket job supplies the correlation ID and retains original scoped evidence, stage history and the released record. Existing Enforcement filters inactive/unapproved, stale, policy-rejected or out-of-scope evidence and blocks missing required sources. Truncated or stale telemetry cannot establish current state.
6. Existing Booster builds a bounded evidence packet. Missing required evidence or budget omissions stop model invocation. StoryGame returns a cited answer, clarification, explicit no-evidence response or labelled extractive fallback. Existing Enforcement checks the final answer's references against the released packet. Citation validity does not establish semantic correctness of every free-text claim.
7. The response preserves source plan, trace, gaps, policy decisions and actual cited IDs. The UI distinguishes answer, clarification, refusal and source-passages outcomes. D and ERP are explicit unavailable sources until their own verified contracts are bound.

The source helpers and answer path are advisory and read-only. No simulation, plant-control or ERP write capability is added.

## Replay and lifetime

Replay reads the record retained in the **existing in-memory Agentic Bucket job**, then rechecks current session and stored tenant/vCPPS membership. It does not rerun retrieval or the model. It preserves the original question, answer, evidence and version metadata, and adds `expires_at`, the time it stops being replayable. An unknown correlation ID is 404 `REPLAY_NOT_FOUND`. An expired record is 410 `REPLAY_EXPIRED`, but only after the caller is authorised for its recorded tenant/vCPPS, so other tenants learn nothing about it; after cleanup an expired job keeps only that recorded scope (bounded, memory only) for this answer. Revoked membership is denied. The record holds no requester identity, token or credential; it carries the evidence as released, so redactions and withheld ERP records stay withheld. Any member of the recorded tenant/vCPPS may replay it, whatever their Workbench mode.

This is **temporary replay**, not durable storage: service restart loses records, replicas do not share memory, and the existing job TTL applies (24 hours by default). Expired Workbench jobs are cleaned when another query executes. `WORKBENCH_MAX_ACTIVE_JOBS` bounds retained active Workbench jobs (default 1000); reaching capacity fails closed without evicting active jobs or changing legacy-job retention. No MongoDB database, collection or TTL index is introduced. Approved persistence/retention and multi-replica replay require separate integration work.

## Configuration and deployment boundary

- Deploy compatible ws-b and ws-c code together. An old/unavailable ws-c yields a visible service error; there is no development fallback.
- `WS_C_BASE_URL` defaults to `http://ws-c:8002`. The facade rejects credential-bearing/invalid service URLs, does not follow redirects and uses a configurable query timeout (`WS_C_QUERY_TIMEOUT_SECONDS`, default 240 seconds).
- ws-c's image includes the Workbench contracts/infrastructure and the existing source binding file. `WORKBENCH_SOURCE_BINDINGS_FILE` can select an approved binding file. Existing source URL/binding environment overrides are retained. Platform source TLS verification is required.
- `WS_A_BASE_URL` and the existing host session/membership boundary must be reachable from ws-c as well as ws-b. Saved telemetry still requires the exact authorized saved run and timezone-aware window. Finer AAS shell/path/module/submodule selections currently return `WORKBENCH_SCOPE_MAPPING_UNAVAILABLE` (422) before source invocation; the plant-level bindings must not silently widen such a selection.
- `WORKBENCH_EVIDENCE_BYTE_BUDGET` defaults to 65536 UTF-8 bytes for serialized evidence (aligned with Tiemac's 32,768-token context window and 4,096-token reply cap). It is a byte bound, not a measured model token count. The optional Booster tokenizer interface (`EMBEDDINGS_URL/tokenize`) uses `WORKBENCH_EVIDENCE_TOKEN_BUDGET` (default 16384); `_call_llm` honors `LLM_TIMEOUT_SECONDS` (default 180s) and optional `LLM_MAX_TOKENS`.
- The existing model HTTP client now verifies TLS certificates and never retries insecurely. A certificate/model failure produces an extractive fallback in the Workbench. No client credential is embedded or newly supplied by this feature.
- Existing release/model/UI environment settings supply version labels; configure them for the tested build. Configuration/readiness labels do not prove live source access.

The new `/internal/workbench/*` endpoints use the existing internal ws-c port. Keep ws-a/ws-c behind the trusted service/gateway boundary: forwarded identity is not independent JWT validation. The public gateway must not expose `/internal` routes. No container, published port, deployment or infrastructure relocation is added here.

## Verification

With backend, Workbench and test dependencies available, from repository root:

```sh
export PYTHONDONTWRITEBYTECODE=1
export PYTHONPATH=.:backend:services/five-source-workbench/src:services/ws-b-knowledge-rag
python -m pytest -p no:cacheprovider -o asyncio_mode=auto \
  backend/tests/test_workbench_agentic_flow.py backend/tests/test_grounded_answer.py \
  backend/tests/test_saved_telemetry_agentic.py backend/tests/test_telemetry_evidence.py \
  services/ws-b-knowledge-rag/tests services/five-source-workbench/tests
python -m unittest discover -s services/ws-d-knowledge-rag/tests -p 'test_*.py'
python scripts/track1-regression/run.py
```

Use `unittest` for the inherited hyphenated ws-d package test layout; a combined pytest collection can fail importing its package initializer. Do not rewrite the reviewed legacy golden file to hide regressions. Run the frontend's `npm run test:workbench` and `npm run build` separately.

Tests exercise actual ws-b/ws-c routes and Agentic modules with synthetic host, source and model seams; they forbid entering the Seed query loop. Live source/model behavior, agreed-environment regression acceptance and deployed identity propagation need environment-specific verification.
