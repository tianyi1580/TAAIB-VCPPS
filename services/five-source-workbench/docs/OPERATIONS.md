# Governed Workbench operations and release verification

This is a source-level handoff for the current Agentic Workbench. Commands and
local tests do not establish deployment or client acceptance. Deploy only through
the platform owner's approved environment and release procedure. ERP stays off
without reviewed bindings; no credential or business data belongs in this guide.

## Runtime ownership and source map

```mermaid
flowchart LR
  UI[Vue Workbench and Guided Workflow] --> B[ws-b authenticated boundary]
  B --> A[ws-a session and selected-vCPPS membership]
  B --> C[ws-c existing AgenticService]
  C --> D[Existing Director]
  D --> H[Existing Helpers and source adapters]
  H --> R[ws-d document retrieval]
  R --> M[Mongo cards and document system of record]
  R --> Q[Qdrant index and local embeddings]
  H --> E[ERP Source-5 with server binding]
  H --> K[Existing Buckets]
  K --> P[Existing Booster and Enforcement]
  P --> S[Existing StoryGame and private answer model]
  S --> F[Release checks, callbacks and retained replay]
```

| Boundary / port | Running implementation |
| --- | --- |
| Vue module, status, plan/execute, evidence, readiness/export | `frontend/src/modules/five-source-workbench/` |
| Session identity and context authorization | `integration/ws_a_security.py`, backed by ws-a `/api/session` and `/api/vcpps-list`; the browser actor is not trusted |
| Public API to existing Agentic execution | `services/ws-b-knowledge-rag/workbench_bindings/execution.py` and `backend/app/workbench_api.py` |
| Director | `backend/app/rag/agentic_director.py` and `workbench_director_rules.json`; no Seed development Director in production query execution |
| Helpers | `backend/app/rag/agentic_helpers.py`, using source invocation/policy utilities |
| Helpers_Utils | `backend/app/rag/agentic_helpers_utils.py`, scope validation and normalization helpers |
| A | ws-a vCPPS context/hierarchy from `workbench_bindings/bindings.json`; this alone is not direct BaSyx wire verification |
| T | `integration/ws_a_telemetry.py` and `backend/app/telemetry_evidence.py`; exact authorized saved-run window |
| D | `integration/saved_run_descriptive.py`; saved-run dashboard/pipeline outputs, evidence-only reads and provenance/status labels |
| R | `normalization/sources.py`, private ws-d `/rag/search` and `/rag/cards`, Mongo/Qdrant scope/lifecycle recheck |
| ERP-origin R eligibility | `integration/document_governance.py`, retrieval and pre-release metadata checks; explicit server content-version mapping |
| E | `integration/erp_source5.py`, `erp_client.py`, `erp_contract.py` and catalog-derived `erp_routes.json` |
| Buckets | `backend/app/rag/agentic_buckets.py`; canonical response/replay remains memory-lifetime |
| Booster | `backend/app/rag/agentic_booster.py`, bounded permitted-evidence packet |
| Enforcement | `backend/app/rag/agentic_enforcement.py`, pre-answer scope/approval/freshness and post-answer citations |
| StoryGame / AnswerComposer | `backend/app/rag/agentic_storygame.py` through `AgenticService.compose_workbench_answer` |

The Guided Workflow's numbered setup fields are not the seven Agentic modules.
The saved run is resolved/authorized server-side: selected models, goals, stream,
horizon, SKU selection and time window constrain T/D. No UI value establishes an
ERP business mapping or an AAS module mapping.

## Configuration review before release

1. Record commit/image, environment, previous release/rollback image, ingress and
   service owners. Reconcile current platform main through the team's reviewed
   integration process; do not force-update branches.
2. Set `TAAIB_WORKBENCH_ENVIRONMENT=production` and explicitly enable
   `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY`,
   `TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER`, and
   `TAAIB_WORKBENCH_VERIFY_TLS`. Verify startup rejects missing switches and the
   gateway's forwarded-identity trust is appropriate to the deployment.
3. Set `TAAIB_RELEASE_VERSION` on the host services and
   `TAAIB_WORKBENCH_RELEASE_VERSION` consistently. Verify health, Workbench status
   and retained replay identify the intended release rather than `unreleased`.
4. Review existing deployment topology before adding services. Root
   `docker-compose.yml` is the CI deployment artifact; optional/local Compose
   files do not deploy themselves. Qdrant/embeddings/ingestion must stay internal
   and require approved resources, image/model acquisition and persistence.
5. Record the approved Mongo host/logical database/collections, retention,
   backup/restore and PDF storage. The plant `vcpps` database is not a knowledge
   or replay namespace. Keep current memory behavior until persistence is reviewed.
6. Supply server-side ERP keys/bindings only when authorized. Both diagnostic and
   execution services need the binding. `TAAIB_ERP_ENABLED=false` remains the
   default. Follow [ERP configuration](ERP_SOURCE5.md), including callback consent.
   Never substitute platform/LLM credentials for ERP credentials.
7. For ERP-origin documents, review `document_bindings` for the local doc ID and
   SHA-256, ERP `document_key` and exact `version_label`. Empty/unresolved mappings
   block those passages. This gate does not import or approve ERP documents.

Example mapping shape inside a server binding (values are placeholders):

```json
{"document_bindings":{"LOCAL-DOCUMENT-ID":{"document_key":"ERP-DOCUMENT-KEY","version_label":"REVIEWED-VERSION","content_sha256":"REPLACE_WITH_64_LOWERCASE_HEX_CHARACTERS"}}}
```

The placeholder hash intentionally fails validation. Do not activate it.

## Ingest, approve, re-index and withdraw

Use `services/rag-ingest/cli.py --help` and each command's `--help` for the current
contract. Run ingestion only on approved document storage and namespaces.

```sh
python services/rag-ingest/cli.py sync --help
python services/rag-ingest/cli.py status --help
python services/rag-ingest/cli.py approve --help
python services/rag-ingest/cli.py retire --help
```

The live source requires `VCPPS_API_BASE_URL`/`VCPPS_API_KEY` server-side and a
strict, complete listing whose tenant/vCPPS matches the selected scope. Listing
failure is not an empty list or permission to retire everything. Review a scoped
dry run before a write. Fixture/offline flags are for labelled local validation.

For platform documents, a signed-in Tenant Admin records AI approval in the
platform. Workbench writes it through ws-a, which resolves the actual platform
user/role and membership; ws-d mirrors that decision. Ingestion mirrors it at the
next sync too. Do not use fixture `--approve` to override a live platform decision.
Withdrawal updates Mongo/cards first, keeping stale Qdrant points out through the
read recheck even if the index update fails. Retry the scoped sync after the
dependency recovers and verify the withdrawn document is absent from search.

Re-index with the existing sync lifecycle in the reviewed namespace; new content
versions supersede old ones. A changed embedding model/dimension requires a new
collection and full re-index, not mixed vectors. Do not run destructive collection
administration or a proposed bootstrap script as routine troubleshooting. Record
each vCPPS ingest report, version/hash, page/chunk locations, failures and approval
source. OCR is optional/off by default and its dependencies must be approved.

## Query, evidence, audit and replay

Public Workbench prefix is `/intelligence/rag/workbench` behind the gateway. The
caller needs an authenticated host session; the request supplies selected scope,
not authoritative user/tenant access claims.

```json
{"question":"What does the manual say about startup?","context":{"tenant_id":"EXAMPLE-TENANT","vcpps_id":"EXAMPLE-VCPPS"}}
```

`POST /query/plan` selects sources without executing them. `POST /query/execute`
returns the correlation ID, authorized context, source plan/status/trace, evidence,
policy decisions, gaps and answer. Inspect citation/version/page and safe-next-step
fields; a 200 response can contain a truthful refusal, not a successful answer.

`GET /evidence/{correlation_id}` reauthorizes the recorded tenant/vCPPS and returns
historical values without model/source calls or callback resend. Cross-scope is
403; authorized expiry is 410; unknown/lost records are 404. Records are lost on
restart. The UI describes the current 24-hour memory lifetime. Historical replay
does not assert current document eligibility or current ERP policy.

Only final cited E business records generate `rag-audit` and `usage`; safe
callbacks carry references/summary and correlation ID, never prompts, secrets or
document bodies. The UI reports both outcomes and attempts. Attempts default to
three and are configurable one to five through `TAAIB_ERP_CALLBACK_ATTEMPTS`.
Connection failures and 429/502/503/504 retry within that bound; ambiguous accepted
requests (read timeouts/dropped responses) are not resent. These conservative local
rules do not prove server-side idempotency; confirm runtime receipt/duplicate
semantics before activation. A successful audit can precede failed usage; both
remain visible and the answer is withheld. No durable outbox is provisioned.

## Repeatable local verification

Use isolated installed dependencies, disable dotenv/bytecode, and keep generated
reports outside the checkout or in an ignored output path. Never load production
credentials for these synthetic checks. Commands below use the actual code path;
stores, host identity, embeddings/model and ERP use labelled local seams.

```sh
export PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 RUN_COMPUTE_EXECUTOR=thread
export PYTHONPATH=.:backend:services/five-source-workbench/src:services/ws-b-knowledge-rag
python -m pytest -q --asyncio-mode=auto backend/tests services/five-source-workbench/tests services/ws-b-knowledge-rag/tests
python scripts/source-failure-verification/run.py --out-dir /tmp/workbench-source-failures
python -m unittest discover -s services/ws-d-knowledge-rag/tests -v
python scripts/track1-regression/run.py
python scripts/track1-review/run_director_matrix.py --out-dir /tmp/workbench-director
python scripts/track1-review/run_five_source_e2e_check.py --out /tmp/workbench-representative
python scripts/train_descriptive_models.py --smoke-test --verify-contracts
# From an isolated frontend copy with matching package-lock dependencies:
npm run test:workbench
npm run build
```

The trainer smoke uses generated inputs and cannot establish validated client
models. Real artifacts need approved Gold/Silver inputs, reviewed backtests,
version/provenance manifest and persistent placement. Preserve runtime-baseline
or unavailable labels until those artifacts exist.

## Acceptance and rollback

Pin final evidence to commit/image/environment, record actual screenshots and
correlation IDs, and distinguish each result as local-synthetic, deployed/live,
blocked or explicitly waived. On the agreed release verify: login/logout and
navigation; authorized AAS/vCPPS hierarchy against the API; subscriptions; dashboard;
Guided Workflow/saved runs; legacy GenAI; Workbench source selection, evidence,
citations, scope switching, failures and replay. Compare hierarchy lineage and
analytics/GRASP/throughput provenance rather than treating a UI label as a validated
measurement. A blocked source is not accepted live five-source coverage.

Rollback uses the recorded previous image/config through the platform owner's
release procedure, then health/security switches and the same smoke checks. For
this change there is no schema migration or required data rewrite. After rollback,
ERP-origin documents must stay excluded until a governance-aware release is used;
otherwise older code can bypass the new gate. ERP can be disabled to stop business
source calls, but disabling E alone does not secure ERP-origin R in an older build.
If this is the first installation, absence of a known-good rollback artifact is an
explicit release blocker, not permission to pick an arbitrary image. Do not
restore credentials to source or erase persistent documents to roll back a query
feature. Memory replay disappears on restart; report this before release.

Live acceptance still needs approved runtime identity/ingress, real scoped source
data, reviewed persistence/model placement, actual ERP binding/policy/diagnostics
and the final platform smoke evidence. This document creates none of those approvals.
