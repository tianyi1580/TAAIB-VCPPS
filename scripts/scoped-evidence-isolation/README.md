# Scoped evidence isolation verification

This suite proves local tenant/vCPPS separation through the existing Workbench
Agentic path and the legacy RAG/document boundaries. It extends the existing
host, repository, replay and ERP tests; it does not introduce a runtime adapter,
query controller or storage service. It runs in the backend/RAG CI job before
its ingestion/embeddings dependency changes. A failed or skipped mandatory check
fails the report; all six directed canary cases must be present and pass.

## Run

Use Python 3.12 with the normal backend and Workbench test dependencies installed.
The CI job uses its existing Python 3.11 environment. Additional dependencies
below are test-only; they do not change service images or production pins.

```sh
python -m pip install -r scripts/scoped-evidence-isolation/requirements.txt
python scripts/scoped-evidence-isolation/run.py --out-dir /tmp/scoped-isolation
```

The runner removes source/model credential and binding environment overrides,
disables dotenv loading, and uses memory audit storage. New integration tests
reject external requests; only in-process ASGI/TestClient and synthetic ERP
transports are used. No client credentials, Docker, cloud database or LLM access
is needed. Existing test groups run in separate processes to avoid flat-module
and dependency collisions. Reports include JUnit, JSON, Markdown, exact commands,
versions, source hashes and the applied vector/Mongo filters. Preserve the JSON
artifact/status/manifest when associating results with a later commit.

## Coverage

| Check | Implementation and pass condition |
| --- | --- |
| Six directed canary cases | All three original synthetic PDF canaries are parsed; own-context retrieval and model-input controls pass before testing the two other contexts per origin. Foreign scope returns no R evidence, `R_NO_MATCH`/`R_NO_SCOPED_EVIDENCE`, no foreign IDs/text/citations or model call. Replay remains clean. Includes same-tenant/different-vCPPS cases. |
| Vector and Mongo boundaries | Production `QdrantMongoRepository` uses Qdrant Local's native filter engine with orthogonal fixture vectors. Parent/card checks use mongomock. Injected foreign hits, wrong card/parent scope, rejected parent and query-ignoring store responses cannot reach the answer/model. Logs include the safe `SECURITY_FILTER_MISMATCH` reason; report properties include applied filters. |
| Legacy and card rehydration | Six positive/negative legacy queries share that repository. Legacy queries add a procedural cue to exercise its inherited Director. Own card ID must be returned; foreign scope has no cards. `/rag/cards` also rejects foreign IDs. |
| File and register | Own lists contain only own documents; own file bytes match the fixture PDF hash. A foreign tenant requesting the owner's selected context gets 403. A foreign/unknown document ID within an otherwise authorized selected context gets scoped 404, avoiding an existence disclosure. |
| Replay and authorization | Replay uses stored context, rejects other tenants and revoked membership, and does not rerun sources/model. Missing/forged identity and missing/unowned context cannot create jobs or invoke sources. Existing host/legacy tests are reused. |
| Concurrency | Concurrent Workbench queries retain their own evidence/model packets. Three ERP bindings, including two vCPPS in one tenant, retain independent deployments, server-side keys and business mappings under concurrent invocation; browser overrides have no authority. Host checks are real, ERP HTTP responses synthetic. |
| Existing contracts | Existing repository/file checks, synthetic corpus verification, ERP boundary tests and unchanged legacy goldens are run alongside the new suite. |

## Evidence limits

Qdrant Local is not a Qdrant server/container or deployment wire test. Mongo is a
test store; fixture vectors are not BGE embeddings or a retrieval-quality score.
The PDF read is not a fresh end-to-end ingestion run. Identity, ERP and model
transports are synthetic; no live account, ERP diagnostics or gateway-header
replacement is verified. Replay checks use the existing Bucket memory lifetime,
not durable restart/TTL acceptance. No authenticated browser/deployment acceptance
is implied. Real-store and agreed-environment checks remain separate; no runtime
storage provisioning or approval follows from this local suite.
