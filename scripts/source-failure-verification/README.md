# Source failure verification

This suite exercises source and model failures through the existing ws-b → ws-c
Agentic path, plus the scoped ws-d repository. It reuses host, replay, telemetry,
Descriptive AI, ERP, citation and isolation fixtures; no replacement execution
loop or source simulator is added to application runtime.

## Reproduce

Use the normal backend/Workbench test environment (locally Python 3.12).
Additional test-only dependencies are shared with the scoped isolation suite:

```sh
python -m pip install -r scripts/source-failure-verification/requirements.txt
python scripts/source-failure-verification/run.py --out-dir /tmp/source-failures
```

The runner sanitizes source/model credentials and bindings, disables dotenv and
uses memory audit storage. New tests reject external network calls. It emits
JUnit/logs, `report.json`, `report.md` and `api-responses.json` containing only
synthetic test data. Reports record exact versions, commands, source hashes,
coverage across all five sources and every case's gap/trace contract. Mandatory
failures, skips, empty groups or missing isolation controls fail the run.
The existing backend/RAG CI job runs this before ingestion/embeddings dependencies
are changed and collects `reports/source-failures/*.xml`.

## Failure contracts

| Boundary | Checks |
| --- | --- |
| A/T/D/R/E unavailable | All required adapters unbound; A/R upstream 503/504; T/D transport failure. Required evidence failure cannot release an answer or invoke the model. |
| Identity and execution | Host session timeout/503; internal planning/execution outage. Safe HTTP error, no sources/jobs/model, no Seed fallback. |
| Saved evidence | Telemetry stale, truncated or empty; descriptive stale metadata and strict rejection. Existing saved-run validation and failure tests are also reused. |
| Document repository | Embeddings, Qdrant and Mongo outages; empty scope versus threshold miss; pending/failed/superseded documents. Outages are not misreported as no-match. |
| Incomplete corpus | Other failed/unsupported/unapproved documents cause a scoped `R_CORPUS_INCOMPLETE` warning and partial R state while approved evidence remains usable. Warning is nonblocking, survives replay, and does not disclose another scope's counts. Retired/superseded historical versions do not count as an incomplete current corpus. |
| ERP | 401, prohibited 403, missing 404, unavailable 503, empty/stale records, discovery policy drift; existing callback/policy/replay/field-redaction checks. No retries or cross-deployment fallback. |
| Model | Actual LLM client with synthetic timeout/TLS/HTTP 503/HTTP-200 failure text/echo, uncited text and bad citations. A labelled extractive answer retains only permitted citations and a warning. No insecure retry. |

Existing public gap codes remain stable: unbound sources use
`SOURCE_UNAVAILABLE`; transport failures use `SOURCE_CALL_FAILED` with the
specific error in the trace; ERP credential 401 is unavailable, prohibited 403
is blocked, and missing 404 is no-data. These are distinct from the planning
document's example aliases. The suite asserts the actual safe mapping rather
than renaming runtime codes. It does not waive client acceptance requirements.

## Frontend verification

`npm run test:workbench` includes source failure presentation tests. To feed the
actual Python-runner API records through the Workbench composable as well:

```sh
cd frontend
SOURCE_FAILURE_RESPONSES=/tmp/source-failures/api-responses.json npm run test:workbench
npm run build
```

Tests cover unavailable/blocked/no-data/partial presentation, blocking versus
warning gaps, extractive citations, and clearing an earlier transaction on an
execution error. These are local tests, not authenticated deployed acceptance.

## Limits

Host session, model, ERP and Mongo are synthetic; vector operations use native
Qdrant Local and orthogonal fixture vectors, not a server or BGE recall check.
No customer data, real credentials, client calls or persistent service is needed.
Replay uses existing Bucket memory lifetime; approved durable storage and restart
proof remain separate. Actual ERP wire/policy/mappings, client UI/ingress access,
hosted CI and real-server failure checks still require an agreed environment.
