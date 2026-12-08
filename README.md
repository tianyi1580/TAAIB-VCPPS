# TAAIB vCPPS Intelligence Layer — Release 1.0

**Customer release notes · December 8, 2026 · Georgia Tech Team 6347**

The Five-Source Workbench helps an operator ask questions about a selected virtual cyber-physical production system (vCPPS), inspect the evidence and understand why an answer is withheld. It extends Tiemac's existing Intelligence Layer, Guided Workflow and Agentic modules. Recommendations are advisory; the Workbench does not approve or execute plant-control changes.

**Start here:** [Installation guide](INSTALLATION.md) · [Final detailed design (PDF)](docs/Detailed_Design_v2.pdf) · [Source code](backend/) · [Workbench UI](frontend/src/modules/five-source-workbench/) · [Customer handoff](docs/rag-track1/final-handoff/README.md) · [Platform documentation](docs/README.md)

## Release identity and delivery status

Version **1.0** identifies the team's first customer handoff of the Five-Source Workbench. It does not renumber the pre-existing Tiemac platform, Seed library or npm packages. No earlier customer release of this Workbench is asserted, so the development fixes below belong to this first release.

| Item | Release information |
| --- | --- |
| Application source in this branch | GitLab `main` **`adfca2be34f605aa1f344ddab5febd6b297f6176`**, fetched December 8; includes the December 7 Workbench merge and December 8 platform fixes |
| Team integration baseline | GitLab `georgia-tech/production` **`2545d7b057537506764f59e42a051526919e4c7c`**; mirrored to the same GitHub branch |
| Documentation baseline | GitHub `docs` **`352eb01f696951e6ed872646734a9a2ee75c0d3c`**; current handoff ZIP and matching extracted files are included |
| Final detailed design | [Detailed Design v2 (PDF)](docs/Detailed_Design_v2.pdf), the team's final 50-page document |
| Reported deployment | `adfca2b`, deployed December 8 by [pipeline 3168468934](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/pipelines/3168468934), following the December 7 Workbench release; see the [updated handoff evidence](docs/rag-track1/final-handoff/evidence/production-check-2026-12-07.md) |
| User entry point | [Intelligence Layer](https://intelligence.tiemac.com/intelligence/), **Five-Source Workbench** tab; Keycloak sign-in and an active subscription are required |
| Verification limit | The handoff reports passing December 8 deploy/readiness checks and approval of a team account. The signed-in platform smoke checklist remains pending. These are the team's reported results; this documentation update did not repeat the deployment or hosted walkthrough. |

The December 7 application tree equals integration `2545d7b`. The December 8 deployment adds CI, release-label, gateway-routing and backup-host fixes without changing Workbench application code. The updated handoff reports health label `track1-2026.12.08-adfca2be`. Workbench status has a separate label, so check both when identifying a running installation.

## New features in 1.0

| Feature | What the user can do |
| --- | --- |
| Selected-vCPPS questions | Ask from a saved Guided Workflow context. The session determines identity/tenant; the server checks membership in the selected vCPPS. Switching context clears the old answer. |
| Five-source planning | See which of AAS (A), telemetry (T), Descriptive AI / GRASP (D), documents (R) and ERP (E) were selected or skipped, with reasons. Unavailable sources produce visible gaps. |
| Evidence-grounded answers | Inspect references, document versions/pages, freshness, policy decisions and correlation IDs. Unsupported questions are withheld rather than answered from invented evidence. |
| Saved-window telemetry | Ask about the exact authorized saved run/window. Invalid, missing or stale telemetry is reported explicitly. |
| Descriptive AI and GRASP evidence | Read saved outputs without starting a computation. See model provenance, freshness and unavailable-input states. Runtime-trained baselines are labeled unvalidated. |
| Throughput and KPI provenance | View unit, selected window, source and observation time. Throughput uses valid TimescaleDB machine counters, with scoped MongoDB `vcpps_states` as fallback; an empty window shows **No data**. |
| Document ingestion and retrieval | Parse, chunk and embed approved manuals locally; search with tenant/vCPPS, lifecycle and approval filters; open citations at the source PDF page. MongoDB is the record, Qdrant the index. Optional OCR handles scans. |
| Document approval and withdrawal | A signed-in Tenant Admin can approve/withdraw AI use through the platform authority. Search excludes withdrawn content even when an index update fails. |
| Governed ERP adapter | Source-5 contract 1.1 support includes server-owned bindings, discovery, policy/freshness checks, normalized evidence and audit/usage callbacks. ERP-origin document eligibility is checked before model input and before release. **ERP is disabled and has no live acceptance evidence.** |
| Replay and audit inspection | Inspect an authorized answer's plan, evidence, trace, gaps and policies by correlation ID. Callback status and attempts are visible. Default replay lasts up to 24 hours in service memory and is lost on restart. |
| Preserved existing flows | Workbench delegates to the existing Director, Helpers, Buckets, Booster, Enforcement and StoryGame path; legacy GenAI/Agentic routes remain available with authorization checks. |

Document retrieval, OCR, optional persistence and ERP support are implemented capabilities, **not all enabled production services**. The installation guide separates local evaluation from platform configuration.

## Bugs discovered and fixed during development

| Problem before the fix | Behavior in this release |
| --- | --- |
| Failed legacy GenAI requests could display cached/example evidence as an answer. | Failures show an explicit error; fabricated fallback citations are removed. |
| Missing/browser-supplied context could bypass the intended evidence boundary. | Identity and selected-vCPPS membership are resolved server-side for queries, files and replay; unauthorized scope is refused. |
| Saved telemetry could use incomplete contracts, lose machine labels or escape the intended window. | Validation preserves machine identity and the saved window, reporting unusable data as gaps. |
| Withdrawn documents could survive as stale vector-index entries. | Record-level approval/lifecycle checks suppress them even when index withdrawal fails. |
| ERP-origin manuals could enter ordinary retrieval without current ERP eligibility. | Exact server document/hash/version mappings and retrieval/release checks block denied passages, including legacy bypasses. Denied content is removed from answers, retained evidence and export. |
| Source/model failures could produce success-looking UI states. | Refusal, unavailable, blocked, partial and incomplete-corpus states are visible. Out-of-scope questions are withheld without a model call. |
| Missing Descriptive AI scores/GRASP inputs could resemble valid degraded results. | Missing models/inputs show unavailable; runtime forecasts show unvalidated provenance. Huber fitting and model-loader convergence handling were corrected. |
| Throughput could retain another window's values or show numbers for an empty selection. | Scoped aggregation handles counter resets, labels its source and returns **No data** for empty windows. |
| Evidence packets/replies could exceed model context. | Evidence is bounded to 16,384 tokens, or 65,536 bytes without a tokenizer, leaving room for the reply. Omitted required evidence fails closed. |
| Slow Workbench requests could time out at the gateway. | Workbench gateway requests allow 300 seconds. Answer output no longer leaks inline coverage tags or literal Markdown emphasis markers. |
| New CI script text could be misinterpreted by YAML. | The readiness-gate command is quoted; handoff checks cover source/failure cases. |

The fixes and regressions are browsable in [backend tests](backend/tests/), [ws-b tests](services/ws-b-knowledge-rag/tests/), [retrieval tests](services/ws-d-knowledge-rag/tests/), [frontend tests](frontend/tests/) and [verification scripts](scripts/track1-review/).

### Included upstream platform fixes

These are Tiemac/platform changes in the synchronized source, not additional Team 6347 accomplishments:

- December 8 gateway DNS resolution follows recreated services; deployment restarts/checks the gateway to address stale-upstream `502` responses ([MR !74](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/merge_requests/74)).
- December 8 release-label wiring and backup-host SSH configuration handling were corrected ([MR !73](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/merge_requests/73)).
- Earlier integrated platform work improves Timescale volume persistence, tenant schema/Grafana synchronization, Influx token handling and backup identities. Consult the individual runbooks before operating them.

## Known bugs, defects and missing functionality

| Issue or unmet delivery item | User impact and next action |
| --- | --- |
| **Document search is off in reported production.** No approved knowledge store, Qdrant or embedding deployment is established. | Manual-dependent/mixed-source answers are withheld. Tiemac must approve placement, deploy internal services, ingest approved manuals and enable `RAG_REPOSITORY=qdrant`. Synthetic local retrieval is available. |
| **ERP is disconnected.** The recorded December 4 client decision leaves it off. | E-dependent questions are withheld. Full five-source live coverage is not delivered. Future activation needs a reviewed binding/key, effective policy and callback verification. |
| **Documents can say READY while search returns 503 in mock mode.** | The health probe overstates retrieval readiness; inspect query traces/gaps. A repository-aware readiness check is still needed. |
| **Platform UI acceptance is incomplete.** | The first account was denied access; the updated handoff reports a team account approved on December 8. The [platform smoke checklist](docs/rag-track1/final-handoff/ACCEPTANCE_EVIDENCE.md#3-platform-smoke-checklist) still needs to be completed with approved accounts. |
| **Replay/callback status is not restart-safe.** | Memory records are lost on restart; an unknown/lost ID returns 404, an authorized expired retained record can return 410. An optional Mongo component can save replay objects, but the current replay endpoint still needs the in-memory job. Storage approval and endpoint integration are needed for restart-safe replay. No durable callback outbox is provided. |
| **No validated plant-trained model artifacts are supplied.** | Anomaly/maintenance can be unavailable; runtime forecasts are unvalidated. Approved data, reviewed backtests and model placement are needed. |
| **Policy Admin has no bound admin authorizer.** | Policy viewing/editing is refused until the owner defines/binds the authorized role. |
| **Retrieval quality is measured on synthetic manuals.** | Real-manual recall, scanned-PDF coverage and individual module-shell attachment coverage are not accepted. Evaluate approved manuals and decide whether to enable OCR. |
| **Approval/sign-off questions are withheld.** | Workbench cannot approve plant changes; human review and authorized platform actions remain necessary. |
| **A model decline can be mislabeled as a document miss.** | The updated handoff reports `R_NO_MATCH` even when documents were not selected, especially when the question assumes something the evidence contradicts. A bare `NOT_COVERED` line can also remain in an answer. Review the evidence and rephrase the question; a separate decline code and output cleanup are still needed. |
| **Health and Workbench release labels may differ.** | The handoff reports health label `track1-2026.12.08-adfca2be`; Workbench also uses `TAAIB_WORKBENCH_RELEASE_VERSION` (default `seed-v1.0.0`). Verify both against the deployed commit. |
| **Inherited credential literals and development-tool advisories remain.** | Platform owners must remove/rotate exposed literals and plan the Vite/esbuild upgrade. Do not use repository literals as supplied credentials. See the [dated security evidence](docs/rag-track1/final-handoff/evidence/security-notes.md) for audit limits. |

The [limitations register, updated December 8](docs/rag-track1/final-handoff/KNOWN_LIMITATIONS.md), records the remaining issues, decisions and suggested owners.

## Verification and reproduction

The [handoff report](docs/rag-track1/final-handoff/ACCEPTANCE_EVIDENCE.md) reports the same results on the December 7 release (`954c7b3` / integration `2545d7b`) and December 8 pipeline (`adfca2b`): backend 480, ws-b 129, Workbench library 113, ws-d 41 and embeddings 4 passed; ingestion 80 passed with 8 dependency/service skips; frontend 52 passed and built; legacy recorded comparisons 12/12; Director source selection 100/100. Different suites should not be presented as a single unique-test total.

The synthetic 100-question execution report records **19 cited answers and 81 refusals**, with no model calls for the refusals. Its production-settings comparison predicts **88 withheld questions** with documents/ERP unavailable; this is a local harness result, not a production UI measurement. See the [matrix report](docs/rag-track1/final-handoff/evidence/question-matrix-report.md).

The updated [local setup report](docs/rag-track1/final-handoff/local-env/README.md#checks-that-should-pass-on-every-machine) also records a fresh synthetic installation and pre-flight checks: 15/15 in local mode and 14/14 with production settings. These are reported team results, not new runs by this documentation update.

December 8 validation on this branch passed source parity, document links, shell syntax, execution of the documented local configuration block and Compose v2.39.4 parsing/exposure checks. Fresh offline checks passed the actual Director matrix (100/100) and recorded legacy responses (12/12), using Python 3.11 in an existing dependency image with this source mounted read-only and networking disabled. A Starlette/httpx deprecation warning remains. The full suite and a fresh end-to-end Docker installation were not rerun; earlier results are not relabeled as a new full-suite run on `adfca2b`. See [developer checks](INSTALLATION.md#developer-checks) to reproduce verification.

## Installation, upgrades and support

Follow [INSTALLATION.md](INSTALLATION.md) for prerequisites, clone/build/setup commands, smoke checks, use, shutdown and troubleshooting. Hosted users need an entitled account. The local setup uses synthetic data and an authentication stand-in and must remain on a developer machine.

The Workbench handoff requires no schema migration. Back up approved stores and retain previous images/configuration before a platform upgrade. Rollback must preserve document governance; consult the [operations runbook](services/five-source-workbench/docs/OPERATIONS.md#acceptance-and-rollback) and [deployment/rollback checklist](scripts/track1-review/dep01-deployment-and-rollback-checklist.md) with the platform owner.

For a defect report, provide source commit, environment, selected vCPPS/window, correlation ID, observed/expected behavior and sanitized gap details. Route access, deployment, persistence and model-placement questions through the existing Tiemac support channel. Never attach credentials or protected payloads.

## Team and documentation

Team 6347: **Bohan Zhang, Keyang (Niki) Lyu, Tianyi Ma and Usman Rashid**. Contributions cover ingestion/approval/replay, governed ERP evidence, isolation/failure QA, Seed/Agentic integration, Descriptive AI/KPIs, source selection and scoped retrieval. Tiemac and the preceding team supplied the platform, existing Agentic modules and other upstream components; this release extends their work.

- [Customer handoff](docs/rag-track1/final-handoff/README.md): architecture, evidence and developer notes.
- [Installation guide](INSTALLATION.md): separate from these release notes.
- [Preserved platform deployment reference](PLATFORM_DEPLOYMENT.md): former root README; multi-host operator procedures, not the local first-run path.
- [Final detailed design (PDF)](docs/Detailed_Design_v2.pdf): architecture, data design, interfaces, UI and technical appendices. This is the supplied final document, copied unchanged. Release notes describe the current delivery status and known limitations.
- [Handoff ZIP](docs/rag-track1/Team6347_Track1_Final_Handoff.zip): current team package. Its matching extracted contents are also available under `docs/rag-track1/final-handoff/` so the installation commands and evidence links work directly from a clone.
