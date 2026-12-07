# Governed ERP Source-5 integration

The platform adapter implements Source-5 contract **1.1** / ERP **8.5.2** under
the existing ws-c Agentic Helpers. It adds no query controller, database,
collection, container, public route or plant-control operation. Legacy RAG and
Agentic request contracts are unchanged. The generic development `ERPAdapter`
remains available for its existing callers.

## Configuration and activation

ERP is disabled by default. Set `TAAIB_ERP_ENABLED=true` and
`TAAIB_ERP_BINDINGS_FILE` to a server-managed JSON array following
[`erp-bindings.example.json`](../config/erp-bindings.example.json). Both ws-b
diagnostics and ws-c execution need their own accessible configuration. Do not
commit the configured file or credentials. Each binding contains:

- An exact authorized `tenant_id` / `vcpps_id` and unique ERP `deployment_code`.
- The canonical credential-free HTTPS Source-5 base URL.
- `api_key_file`, resolved relative to the binding file if not absolute.
  A server-managed `api_key` value is also supported; it is excluded from model
  serialization and representation. Use one credential form per binding.
- Reviewed `business_keys` (`sku`, `assetKey`, `productionRunKey`, `scenarioId`,
  `documentKey`, `projectKey`). A selected saved run requires its own explicit
  `run_business_keys[run_id]`; the adapter never substitutes another run's SKU.
- Optional `capability_resources` and flat `allowed_fields` overrides. Resource
  selection is bounded to 12 distinct known codes. Catalog presence does not
  grant permission. Runtime discovery must approve every selected resource.
- `callbacks_enabled=true` only after the deployment owner authorizes the
  evidence-use/usage callbacks. Otherwise query invocation remains blocked.
  Readiness discovery is read-only and does not invoke callbacks.

The example identifiers are placeholders, not deployment mappings. Missing,
disabled, malformed or ambiguous configuration fails closed. No platform key,
browser login or planner/header value substitutes for a binding credential.

## Discovery, retrieval and evidence

Each invocation independently rechecks host membership and performs handshake,
module discovery, resource discovery and effective-policy retrieval. Contract,
release, source type, advertised capabilities, deployment and policy hashes must
agree. Resources must appear consistently in both module and flat discovery;
PROHIBITED or missing resources are not retrieved. No discovery result is cached
across requests. Current policy is checked again before evidence-use callbacks.

The existing Director chooses ERP capabilities without changing source-selection
sets. Capability routes and required business keys come from the Source-5
catalog. `erp_routes.json` contains derived routing/key/module/reality metadata
for its 30 resources; static posture never authorizes access. Default approved
field names are limited to scalar fields documented in the synthetic package
examples. Resources without documented fields require a reviewed field allowlist.
Planner parameters, prompt text, tenant IDs and arbitrary URLs are never sent.

Single resources use their documented GET route; multiple resources use bounded
`POST /context`, which is read-semantic aggregation. Every composite member must
contain a complete, correctly scoped source envelope. Placeholder aggregates are
rejected. LIVE evidence is fetched for the reasoning request. INDEX evidence is
also freshly fetched in the current runtime; there is no unapproved ERP cache.

Normalized records preserve business key, ERP URI, record version, module,
as-of/retrieved timestamps, freshness, authoritative source, reality class,
warnings, effective policy and both local/upstream correlation references.
Non-actual reality classes are explicit in prompt-visible summaries and citation
labels. Unknown/incomplete provenance, wrong deployment/resource/key URI,
duplicate records, future/stale timestamps, excessive records/response size and
policy mismatches return explicit failures. No provenance is invented.

Knowledge governance returns approved metadata only. Document bodies, extracted
text and storage internals are excluded from allowed facts; Source 4 remains the
document content authority. Returned knowledge must report Published, Approved,
Ready and AI-eligible state with content-body/extracted-text exclusion flags.
This does not independently grant Source-4 eligibility or replace its approval
rules. The existing Agentic Helpers additionally check ERP-origin Source-4
passages through `integration/document_governance.py` before model input and
again before answer release. Platform documents retain platform approval authority.

Each server-managed binding may define `document_bindings`, keyed by local
document ID, with `document_key`, `version_label` and `content_sha256`. These
reviewed links pin the exact local content version to the ERP governance record;
an empty mapping permits no ERP-origin document. See the example configuration.
ws-d obtains origin, hash and version from the Mongo parent document, overriding
stale card values. The check requires an exact ERP business key/version, ACTUAL
reality, current policy/freshness and the eligibility flags described above.
Each phase has a shared 15-second deadline and checks at most 100 distinct
documents, reusing its result for repeated passages of the same document.
Unknown origins, missing mappings, unavailable ERP or policy/record changes
during composition withhold the answer. Denied passage text and links are removed
from returned evidence and replay. The inherited legacy RAG route has no such
binding and excludes ERP-origin documents. No ERP content importer is added.

Governance checks are read-only authorization dependencies of R, traced as R;
they do not change Director source selection, become prompt-visible E business
evidence or generate business-evidence usage callbacks. Historical authorized
replay returns the recorded decision without a new ERP request. It does not
claim the historical document is currently eligible. Checks occur at two points
in the request; there is no distributed atomic lock against later revocation.

## Answer release and evidence-use callbacks

Existing Enforcement checks released citations. A question requiring the
configured Source-5 adapter must cite ERP evidence before its answer is released.
Only the final cited ERP records trigger `rag-audit` and `usage`, with the same
execution correlation ID. Payloads contain documented OpenAPI callback fields:
resource codes, evidence references, retrieval mode, outcome and a fixed safe
summary. No prompt, answer text, credential or raw business payload is sent.

Policy revocation, stale evidence, failed callbacks or unconfirmed callback
acknowledgement withhold the answer and expose an audit gap/trace. A callback is
sent again only when the ERP did not accept it: no connection, or HTTP 429, 502,
503 or 504. It is attempted at most `TAAIB_ERP_CALLBACK_ATTEMPTS` times (1-5,
default 3) with a short backoff inside the same request. A read timeout, a dropped
response or any other status may follow an accepted request, so it is not resent.
Discovery and evidence reads are never retried. Each callback trace records the
number of attempts, and the Workbench Replay / Audit panel shows the result of
`rag-audit` and `usage` with the correlation ID to look up in ERP diagnostics.
Replay does not retrieve data, invoke the model or resend callbacks. Failed
`usage` can follow an accepted `rag-audit`; both outcomes remain visible. Delivery
status lives in the answer record (memory lifetime); no durable outbox is
provisioned.

Local field redaction of Source-5 evidence withholds the entire record, including
summary and citation copies, before it reaches the model or replay. This avoids
leaving a sensitive field in free text after structured-data-only redaction.

## Change feed and approved indexing

`ERPClient.changes` validates cursor ordering, bounds, timestamps and deployment;
401/403/404, expiry (410), throttling and service outages remain distinct errors.
`ERPClient.synchronize` hands a bounded page of update/deletion notices and the
current effective INDEX resource policy to an injected async
`apply(events, cursor, policy)` operation. It converts revoked/non-INDEX resources
to deletion notices. The approved store must reconcile its policy, perform
updates/invalidation and commit the cursor atomically. A failed apply never
returns an advanced checkpoint. Expired cursors require an approved resync;
they are never silently reset.

No index store, scheduler or persistent cursor is activated here. Production
currently avoids stale index copies by fetching INDEX resources on demand.
Durable indexing needs an approved existing storage/lifecycle implementation.

## Verification and live acceptance

From the repository root in an isolated environment with backend requirements
and Workbench test dependencies installed:

```sh
export PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 RUN_COMPUTE_EXECUTOR=thread
export PYTHONPATH=.:services/five-source-workbench/src:services/ws-b-knowledge-rag
python -m pytest --asyncio-mode=auto --import-mode=importlib \
  backend/tests/test_erp_source5.py backend/tests/test_workbench_agentic_flow.py
python scripts/track1-regression/run.py
```

The coherent fixtures are explicitly synthetic. They include required item
versions/timestamps absent from some abbreviated developer-package examples.
The supplied composite example contains incomplete nested placeholders; it must
not become accepted evidence. The callback example uses `sourceCodes` and
`outcomeState`, whereas OpenAPI declares `resourceCodes` and `outcome`; the client
uses the OpenAPI names. Runtime confirmation of these differences remains needed.

Live acceptance requires the approved binding/key, actual effective policy and
populated business keys, an authorized environment/release, comparison of source
records with API/UI evidence, and the execution correlation ID in ERP diagnostics.
Local tests do not establish these facts or authorize ERP writes/deployment.

See [operations and release verification](OPERATIONS.md) for the runtime/port map,
configuration review, ingestion/approval, replay, acceptance and rollback runbook.
