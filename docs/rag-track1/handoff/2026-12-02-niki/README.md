# Niki's handoff / DD v2 contribution — 2 December 2026

**State:** feasible offline engineering and this contribution are complete and published for review. Full project acceptance, integration, deployment and the team's final DD v2 submission remain open. Bohan leads H-01; this package is Niki's contribution, not a submission receipt.

Review: [GitLab MR !69](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/merge_requests/69), targeting `georgia-tech/production`.

Company code: **`2efa90edc8201dbdb1e56658c01daf5017bc2596`**, branch `feature/governed-document-release`, from production `2785fd0`. The feature has not been merged into production/main. Review and reconcile the final integration release before treating this as release acceptance. AI assistance: Codex implemented, tested and assembled this package under Niki's authorization; a team member still needs to review and explain the changes.

## What changed and why

ERP governance metadata was validated as Source E evidence but did not authorize ERP-origin Source R passages. The feature adds read-only document eligibility checks within the **existing Agentic Helpers/Enforcement path** before model input and again before answer release. Mongo parent origin/hash/version and explicit server-managed content-to-ERP mappings are required; no prompt/browser/title-derived mappings are accepted. Missing, revoked, stale, mismatched or unavailable governance withholds evidence. Denied text/links are stripped from API responses, Bucket copies, replay and export. The legacy RAG path excludes ERP-origin documents because it has no governance binding. Platform document approval remains the platform Admin's decision.

The check uses at most 100 distinct documents and one 15-second budget per phase, reusing successful checks for repeated passages. It preserves Director source selections; governance reads are R authorization dependencies, not E business evidence or callback writes. Historical replay retains the recorded decision, not a current-eligibility assertion. No ERP content importer, new database/container, durable outbox or approved retention was added.

Local UI inspection also found a returned refusal object labelled “Answer available.” The feature now labels it “Answer withheld”; governance-denied R decisions show blocked policy/state. Bohan's audit retries/status remain in place: three default attempts, configurable one–five. The code/configuration bound is now documented accurately; actual ERP receipt/idempotency behavior still needs live review.

## Evidence and operational handoff

| Artifact | Purpose |
| --- | --- |
| [Acceptance checklist](acceptance-checklist.md) | Eight client acceptance areas, local proof and named remaining gates |
| [Release evidence](release-evidence.json) | Tested commit, environment, counts, real-route representative results and source hashes |
| [Synthetic API examples](api-examples.json) | Allowed/denied/release-revoked documents, source outages and callback success/failure; no client data |
| [Screenshots](screenshots/) | Five unavailable sources, approved/revoked documents, release revocation, recorded/failed audit and mobile view; all explicitly synthetic |
| [DD v2 text](DD_V2_INPUT.md) | Niki's ready-to-use implementation/evaluation/limitations contribution |
| [Company operations/runbook](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/2efa90edc8201dbdb1e56658c01daf5017bc2596/services/five-source-workbench/docs/OPERATIONS.md) | Seven-module/Seed-port/source map, configuration, ingestion/approval/re-index/withdrawal, API/replay, acceptance, rollback and model-artifact preparation |
| [ERP contract/configuration notes](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/2efa90edc8201dbdb1e56658c01daf5017bc2596/services/five-source-workbench/docs/ERP_SOURCE5.md) | Opt-in activation, reviewed document mapping, policy/freshness, safe callbacks, retries and live proof requirements |
| [Governance verification](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/2efa90edc8201dbdb1e56658c01daf5017bc2596/backend/tests/test_document_governance.py) | Actual public/internal query/replay path; synthetic transport/model seams; revocation during generation, scope/hash/version, timeout and redaction checks |
| [Native repository/isolation verification](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/2efa90edc8201dbdb1e56658c01daf5017bc2596/scripts/scoped-evidence-isolation/tests/test_isolation.py) | Native Qdrant Local + mongomock; approved ERP-document positive control then revocation/outage/missing-map denial and legacy bypass prevention |

## Results and interpretation

- **709** broad Python tests pass; **360** failure-runner pytest cases plus **41** repository cases pass, including all six directed canaries. Groups overlap.
- **51** frontend tests and vue-tsc/Vite build pass; captured actual synthetic API records are checked in the frontend.
- Legacy responses remain **12/12** unchanged. Actual Director source selection is **100/100**, planning only.
- Actual local ws-b/ws-c/ws-d HTTP representative checks pass: Q001 A+R, Q006 A+T, Q008 A+T+D and Q093 A+T+D+R answered/cited; Q010 and Q099 truthfully withheld for unbound E, with zero model calls. Separately, configured synthetic ERP unit/integrated tests exercise cited E answers and confirmed callbacks. Neither proves live ERP.
- Ingestion: **80 pass, eight skips, six passing subtests**. Real parser/service E2E was not established by this run. Trainer smoke and **15/15** input contracts pass on generated inputs; convergence warnings remain, and no validated client model artifact is delivered.
- **Ten** desktop component cases pass; mobile has no horizontal overflow, keyboard focus is present, denied export contains no passage, and no page errors occurred. This is actual Vue code with captured synthetic route records, not authenticated full-platform browser acceptance.
- Secret scan passes across **456** files. npm production audit reports zero findings. Local Python audit initially found dnspython/pip issues; an isolated copy of the validation environment was updated (original preserved), re-audited at zero known findings across 55 packages, and the final regression suites passed there. No production image/all-service dependency audit is implied; no application dependency declarations changed.

The published commit matches all 16 changed-file hashes and all 315 failure-runner source hashes. Logs/JUnit remain in private workspace evidence; portable summaries/examples/screenshots here contain synthetic records and repository-relative paths. Initial fixture setup failure did not recur on focused/final runs; its diagnostic was improved. Existing Python deprecation and trainer convergence warnings remain.

## Remaining assignments and external gates

| Work | State / next owner |
| --- | --- |
| E-02 feasible local governance/release tests | Complete in feature; Niki/Usman review the implementation and actual runtime mapping before integration/activation |
| E-01/E-02 live proof | Tiemac supplies scoped key/binding/policy/business mappings and callback authorization; Niki/Usman execute discovery, module/composite, cited answer, audit/usage and matching diagnostics proof |
| DEP-01 | Tianyi + Niki package/deploy only after environment-or-local-handoff agreement, reviewed internal resources/model acquisition/storage/retention, rollback artifact and latest-main reconciliation; Bohan coordinates V-03/main sync |
| DG-03 | Tianyi + Niki obtain approved real input/model inventory, review backtests/versioning and persistent placement; synthetic smoke is already complete |
| QA-3 | Tianyi owns final release-bound representative run/waivers; this package supplies local supporting evidence |
| QA-4 | Local feasible checks/evidence complete; Niki leads final authenticated platform smoke/hierarchy/analytics provenance on the agreed release with all owners |
| EV-01 / durable delivery | Existing Bucket replay/status remain in memory and disappear on restart; persistence/outbox/retention require reviewed placement and ownership, not a new solo database provision |
| H-01 / DD v2 | Niki contribution ready; Bohan assembles the team's package/runbook/report set and records actual review/submission/delivery |

S4 performance and S6 hierarchy/throughput rework remain stretch. Existing L-01/QA-1/QA-2 engineering remains completed and published; this work revalidates it rather than assigning it again. No ERP login/MFA, callback or client-system write was attempted, and no application/main merge or deployment was performed.
