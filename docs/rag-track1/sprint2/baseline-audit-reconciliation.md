# Baseline audit: two sets of changes, reconciled

Bohan, 12 November 2026. Platform repository `georgia-tech/production` at `9be8263`.

Two people changed the same two audit files from the same starting point. This note records what each side changed, which version is now in the repository, and what is left to decide.

## What happened

| | Starting point | Bohan's correction | Tianyi's rewrite |
|---|---|---|---|
| When | 22 Oct (`ce57070`, Tianyi, task W-01) | 31 Oct, during the V-01 code trace | 11 Nov (`6ec769a`, merged in `9ebb3f2`) |
| Code it describes | The branch on 22 Oct | `647b213` (31 Oct) | `2e996d7`, plus the 3 Nov topology confirmation |
| State | Committed | **Never committed**; left in the platform working tree for Tianyi's review | Committed and pushed |
| `services/five-source-workbench/docs/baseline-audit.md` | 83 lines | Rewritten, 50 lines | Reduced to a 3-line pointer |
| `services/five-source-workbench/docs/BASELINE_AUDIT_CHECKLIST.md` | 57 lines | Corrected, 63 lines | Rewritten, 25 lines |
| `docu/baseline-audit.md` | Did not exist | Not touched | **New**, 46 lines; now the canonical audit |

On 12 November a rebase onto Tianyi's commits made both files conflict. Tianyi's rewrite moved the content to a new file, so the two versions cannot be merged line by line.

**Now in the repository:** Tianyi's committed version, unchanged. **Bohan's version:** kept in full in [baseline-audit-local-2026-10-31/](baseline-audit-local-2026-10-31/) and as a `git stash` entry in Bohan's platform checkout. Nothing was lost and nothing of Tianyi's was edited.

## What each side changed

**Bohan, 31 Oct** (fixing the 22 Oct audit against the code):

1. Stated that there are two separate seven-module implementations (ws-c `agentic_*` and ws-d), with a table of each module, its class, and whether it is called.
2. Recorded that on ws-c only Buckets, Booster and Enforcement ran; Director, Helpers, Helpers_Utils and StoryGame were created and never called.
3. Added a deployment column: ws-d runs the mock repository; Qdrant, embeddings and rag-ingest are in the local compose only.
4. Marked `plant_knowledge` as a code default, not an approved database.
5. Corrected the security binding: `WsASecurity` is bound, `HostContextAuthorizer` is not.
6. Noted that CI did not parse and that the deploy jobs carry literal `--password` arguments.
7. Checklist: a file path and function for every item, on both stacks; ERP left unchecked.

**Tianyi, 11 Nov** (rewrite after the 3 Nov confirmation and the Sprint 2 integration):

1. One canonical audit in `docu/`; the Workbench copy became a pointer so the two cannot disagree.
2. Split every claim into source, local test and deployed acceptance.
3. Added the private `/internal/workbench/*` routes on ws-c and their trusted-header requirement.
4. Added the persistence proposal: Database VM, logical database, five collections, 90-day TTL, Qdrant and embeddings settings, client review before provisioning.
5. Added the source interfaces for A, T, D, R and E, including the saved-run path for D.
6. Added Vue context ownership, TLS settings, citation-check limits and the licence inventory.
7. Checklist: 14 items checked from source; 5 left open for deployment, Q-16, hosted CI, V-03 and AAS ownership.

## Point by point

| Topic | Bohan, 31 Oct | Tianyi, 11 Nov | Status |
|---|---|---|---|
| Two seven-module stacks, not to be merged | Yes, with a per-module table | Yes, as class lists | **Both agree.** Tianyi's is current |
| Which ws-c modules run | Only Buckets, Booster, Enforcement | "Not all invoked by the inherited legacy flow"; the Workbench now binds them | **Superseded.** True on 31 Oct; the Workbench now calls `plan_sources` on ws-c. Bohan's version is the record of the earlier state |
| ws-d mock; Qdrant, embeddings, rag-ingest not deployed | Yes | Yes | **Both agree** |
| `plant_knowledge` | Code default, not confirmed | Team proposal, client review first | **Both agree** it is not approved |
| Security binding | `WsASecurity` bound | Same | **Both agree** |
| Ports and entry points | All services | ws-a to ws-d | **Both agree** on the four services |
| Per-module ws-d method names (`plan_sources`, `package_evidence`, `block_output`, ...) | Listed | Class names only | **Only in Bohan's** |
| ws-a compute worker, frontend build, embeddings port 8080 | Listed | Not listed | **Only in Bohan's** |
| ws-d legacy routes `/rag/retrieve`, `/rag/plan` | Listed | Only "legacy `/rag/query` stack" | **Only in Bohan's.** Both routes exist today; ws-d has no `/rag/query` route of its own (it is on ws-b) |
| GenAI Assistant calls ws-c, not `/rag/query` | Stated | Not stated | **Only in Bohan's** |
| Literal `--password` in the deploy jobs | Stated | "Existing findings block the gate" | **Only in Bohan's** as a specific finding; still 2 occurrences in `.gitlab-ci.yml` |
| Vue: no vue-router, page switch in `App.vue`, API client file | Listed | `App.vue` and `hostContext.ts` | **Only in Bohan's** for the router and API client |
| Checklist file paths per item | Yes | No | **Only in Bohan's** |
| CI state | "Does not parse (line 105)" | "Hosted CI" unchecked | **Both out of date.** CI parses since 8 Nov and passes since 11 Nov |
| T binding | "Not bound"; candidates `/api/telemetry-window` | Candidates `/api/telemetry-window`, `/api/telemetry-signal-stats` | **Both out of date.** T is bound through `/api/telemetry-evidence` (saved Step 7 window) |
| Source baseline | `647b213` | `2e996d7`, "on an unmerged feature branch" | **Both out of date.** The work is merged; the branch is at `9be8263` |
| Private routes, persistence proposal, D saved-run path, TLS, licences | Not covered | Covered | **Only in Tianyi's** |

## What is left to decide

1. **Tianyi (Done, reconciled on `5a9071c`):** carried the missing 31 Oct rows (`ws-d` `/rag/retrieve` & `/rag/plan` routes and per-module methods, GenAI Assistant calling `ws-c` `/agentic/*`, `ws-a` compute worker and embeddings `:8080`, Vue `App.vue`/`dashboard.ts` ownership, and inherited compose credential notes) into `docu/baseline-audit.md` and `BASELINE_AUDIT_CHECKLIST.md`.
2. **Tianyi (Done, reconciled on `5a9071c` / `35342d7`):** updated CI state, `T` (`WsATelemetryAdapter`), `R` (`L-01` legacy auth `b28203f`, `S3` optional `rag-ocr` `55810a7`, Tenant Admin approval sync `91a4ef6`), `E` (`Source5Adapter` `23bc095`), `US3`/`S6` `vcpps_states` throughput KPI, `49/49` SPDX licenses (`0` `UNKNOWN`), and the `main`-synced source baseline (`390cc2f` + `ec61390`) in `docu/baseline-audit.md`.
3. **Bohan:** drop the `git stash` entry once `5a9071c` is merged. The copy in this folder stays.

The delivery plan still says the correction is "uncommitted, for Tianyi's review"; that line now points here.
