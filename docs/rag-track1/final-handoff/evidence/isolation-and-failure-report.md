# Isolation and source-failure report

Georgia Tech Team 6347 · release tree `2545d7b` = `main` `954c7b3` · synthetic data

No passage, citation or model input crosses from one vCPPS to another in any test, and every source failure produces a visible gap instead of an answer. Both suites run in GitLab CI on every push (backend and RAG job) and passed on the release tree, locally on 3 and 6 Dec and in pipelines 3161388489 and 3162924324.

## Isolation

Suite: `scripts/scoped-evidence-isolation/` ([README](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/954c7b34ad44692dcfd3665b9a3f43d5d2608da7/scripts/scoped-evidence-isolation/README.md)). A failed or skipped mandatory check fails the run.

| Check | Pass condition |
|---|---|
| Six directed canary cases | Each synthetic vCPPS has a manual with a unique marker. Asked in its own vCPPS, the marker is found; asked under each of the two other vCPPS (including another vCPPS of the same tenant), no passage, ID, citation or model call of the first vCPPS appears, and the source reports no scoped evidence. |
| Vector and document-database filters | The production search repository runs against a local Qdrant engine and a test MongoDB. Injected foreign hits, wrong card or parent scope and a store that ignores the query filter cannot reach the answer or the model. |
| Legacy route and cards | `/rag/query` and `/rag/cards` return only own-scope cards; foreign card IDs are rejected. |
| Documents register and PDF files | Own lists contain only own documents; another tenant gets 403; an unknown or foreign document ID inside an authorized context gets 404, so existence is not disclosed. |
| Replay and authorization | Replay uses the stored context, refuses other tenants and revoked membership, and never reruns sources or the model. A missing or forged identity cannot start a job or call a source. |
| Concurrency | Concurrent questions keep their own evidence and model packets; three ERP bindings, two of them in one tenant, keep their own deployment and keys. |

**HTTP-level confirmation** (ws-b → ws-c → ws-d with stand-in stores): 6 of 6 isolation cases declined with no foreign passage; replay 200 for the owner and 403 for another tenant.

**On the running local stack (7 Dec):** the same startup question answered from Line 01's own manual on Line 01, from Line 02's own manual on Line 02, and returned 403 `CONTEXT_UNAUTHORIZED` on Line 03, which belongs to another tenant.

## Source failures

Suite: `scripts/source-failure-verification/` ([README](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/954c7b34ad44692dcfd3665b9a3f43d5d2608da7/scripts/source-failure-verification/README.md)) and the Seed's failure permutations (7 of 7).

| Failure | Expected and observed behaviour |
|---|---|
| A, T, D, R or E not bound | Visible gap `SOURCE_UNAVAILABLE`; a required source blocks the answer and the model is not called |
| A or R upstream 503 or 504; T or D transport failure | `SOURCE_CALL_FAILED`, answer withheld |
| Session service timeout or 503; ws-c outage | Safe HTTP error; no source, job or model call; no fallback path |
| Telemetry stale, truncated or empty; Descriptive AI stale | Gap with the reason; strict mode rejects stale D |
| Embeddings, Qdrant or MongoDB down | Reported as an outage, never as "no match" |
| Failed, unapproved or superseded documents in scope | Warning `R_CORPUS_INCOMPLETE`, R shown as PARTIAL; approved evidence still used |
| ERP 401, 403, 404, 503, empty or stale data, policy drift | Gap with the ERP reason; no retry against another deployment |
| LLM timeout, TLS error, 503, uncited or wrongly cited text | Labelled extractive answer with only permitted citations, or withheld; never an insecure retry |

Screenshots of each source in the unavailable state and of the ERP audit and document-governance states are in [screenshots/](screenshots/); the matching API records are in [api-examples/](api-examples/).

## Limits

The test stores are a local Qdrant engine and a test MongoDB, not the deployed services; identity, ERP and model transports are synthetic. Gateway header replacement and an authenticated browser run on the platform are part of the platform smoke checklist ([ACCEPTANCE_EVIDENCE.md](../ACCEPTANCE_EVIDENCE.md) §3).
