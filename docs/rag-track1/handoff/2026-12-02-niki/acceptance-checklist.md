# Release-bound acceptance checklist

This is Niki's QA-4 checklist and local evidence crosswalk. “Local pass” always means synthetic/local seams, not client acceptance. Replace the environment/commit only after revalidating the final integrated release. No pending row is an approved waiver.

| Client acceptance area | Local evidence available | Final acceptance still needed | Owner |
| --- | --- | --- | --- |
| 1. Reconciled release and rollback | Feature source hashes, tests, health/version/startup tests, operational review/runbook | Latest-main reconciliation; approved deployment or merge-ready handoff path; image/health/release parity and known rollback artifact | Bohan/Tianyi/Niki; Tiemac deployment owner |
| 2. Selected authorized vCPPS | Session/membership, context switch, missing/foreign scope and replay checks; synthetic two-tenant/three-vCPPS canaries | Authenticated gateway identity and real selected-scope UI/API evidence on the agreed release | Niki leads; all |
| 3. Current hierarchy | Existing code path identified; friendly names/ID fallback preserved | Tree/lineage vs actual AAS/API payload; scope/errors/keyboard and screen evidence | Platform owner/Bohan; Niki coordinates QA-4 |
| 4. D+GRASP and throughput provenance | Saved-run T/D, stale/empty/scope/provenance contracts; Q006/Q008/Q093 local positives; model trainer/input contracts | Actual saved runs and source records, units/window/KPI provenance, reviewed real-data model artifacts or accurate unavailable/baseline labels | Tianyi/Niki; data/platform owners |
| 5. Real document ingestion | Scoped lifecycle/approval/withdrawal unit tests; native local index checks; live-source implementation and runbook | Deployed complete strict listing, approved manuals/data-processing/storage, actual parser/embedding ingestion log/chunks and evaluation | Usman/Bohan; Tiemac approvals |
| 6. Scoped retrieval/citations | Six directed non-vacuous canaries; source-R approvals/revocation/hash/page links; ERP-origin governance gate and denied-content export | Approved real-source retrieval/page evaluation and real-server scope/failure evidence; reviewed persistence/retention | Niki isolation; Usman retrieval/Bohan UI |
| 7. ERP fifth source/audit | Configured synthetic ERP policy/callback tests, visible audit/status/retries; default-disabled E refusal; document release recheck | Actual key/binding/effective policy; wire parity; module/composite and all required resources; cited E answer plus matching audit/usage/diagnostics | Niki/Usman; Tiemac ERP owner |
| 8. Existing platform regression | 709 broad tests, failure/isolation checks, 12 unchanged goldens, 51 frontend tests/build, labelled Workbench screenshots | Authenticated login/logout/navigation, AAS, subscriptions, dashboard, Guided Workflow and GenAI smoke with screenshots on the final release | All; Niki leads |

## Platform smoke record to complete on the agreed release

| Check | Required evidence | Current state |
| --- | --- | --- |
| Login/logout/session refusal | Correct account/role, gateway session, denied access stays denied | Pending client environment; synthetic route refusals pass |
| Navigation and context switch | Screenshots; stale answer cleared; authorized selection carried across screens | Local context tests pass; full-platform screen proof pending |
| AAS hierarchy and asset selection | Tree vs API source payload; lineage and errors | Pending actual approved source/environment |
| Subscription screens | Allowed and denied entitlement behavior | Pending actual environment/roles |
| Dashboard / D+GRASP / throughput | Run ID/window/model status, KPI units/source and unavailable/baseline labels | Local adapter/contracts pass; real run/source proof pending |
| Guided Workflow / saved run | Steps/model selection to saved scope/window; missing/foreign run blocked | Local route tests pass; deployed workflow screen proof pending |
| GenAI Assistant / legacy routes | Authenticated selected-vCPPS answer/error; unchanged request/response behavior | Local goldens/auth tests pass; full-app acceptance pending |
| Workbench sources and failures | Q001/Q006/Q093/Q010/Q099 plan/execute, state/gaps, citations, export | Local representative/source-state evidence available; live release run pending |
| Replay and expiry | Correlation ID, historical timestamps, cross-tenant 403, authorized 410, lost/unknown 404 | Local API/tests pass; durable replay is not implemented |
| ERP evidence use | Same execution ID in response, safe callbacks and real ERP diagnostics | Synthetic only; live proof blocked |
| Post-deploy/rollback smoke | Previous/current artifact, health/version and repeated checks | No deployment performed; owner-approved path required |

For each final result record date, reviewer, commit/image, environment, selected tenant/vCPPS/run (safely redacted), expected/actual behavior, correlation ID, API evidence, screenshot, source/diagnostics reference, remaining gap and waiver authority if any. A 200 refusal is not a successful E answer; a green planning matrix is not source execution; a screenshot of a fixture is not client signoff.
