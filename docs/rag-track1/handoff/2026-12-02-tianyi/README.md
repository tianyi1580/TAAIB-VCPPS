# Tianyi Ma's handoff / DD v2 contribution — 2 December 2026

**State:** all feasible offline engineering, release reconciliation, `QA-3`/`S2` 100-question matrix verification, `DG-03` model contract checks, `DEP-01` rollback/security documentation, and `DD v2` inputs owned by **Tianyi Ma** are complete and published here for `H-01` assembly (led by Bohan Zhang) ahead of the final meeting on **3 December 2026**. Live client deployment (`Q-12`), live ERP runtime activation (`Q-07`), Database VM / container sign-off (`Q-16`), and live WebServerVM `/app/models/live/` inspection (`Q-18`) remain external client gates.

**Reconciled code commit:** **`35342d7c47fbe63f31048c15c3c065f6ce140a2e`** (`feature/tianyi-final-handoff` / local `georgia-tech/production`, merging `georgia-tech/production` `390cc2f` + `main` `ec61390` + reconciled Sprint 3 orchestration, `32,768`-context / `4,096`-reply LLM budget alignment, `OrchestrationFlow.vue` `"Answer withheld"` UI fix, `DG-03` convergence fix, `ws-d` CVE remediation, `US3`/`S6` scoped throughput KPI & empty-window `"No data"` guards, baseline audit, and `DEP-01` updates).

---

## 1. What Was Reconciled & Delivered

| Area / Ticket | Summary of Engineering & Handoff Closure |
| --- | --- |
| **Release & `main` Reconciliation (`G-SYNC` / Area #1)** | Merged `main` (`ec61390`, including Zayn's `?strict=true` complete document listing and `31b861b`/`72aff16` Mongo/Node-RED secret externalization) cleanly with `georgia-tech/production` (`390cc2f`), preserving `1c6e199` (`LLMProxyError`), `56fda20` (`L-01`), `8aa0e6a` (`QA-1`), `5e6b709` (`QA-2`), `55810a7` (`S3` OCR), and `def8f6a`/`91a4ef6` document approval sync with zero tracked `frontend/dist` churn. |
| **Multi-Source Orchestration (`B-02` / `B-03`)** | Compacted `PromptPackageBuilder.build_workbench_packet` (`~6–8 KB` for 18 multi-source envelopes), wired optional `EMBEDDINGS_URL` `/tokenize` fast-path (`16,384` tokens) with `65,536`-byte UTF-8 fallback aligned with Tiemac's `32,768`-token `llama.cpp` context window (eliminating false `EVIDENCE_BUDGET_LIMIT` blocks on 4- & 5-source and high-`RAG_TOP_K` queries), preserved strict `R`-only lexical gating on `A+R` (`5/5` `0`-LLM out-of-scope refusals) while evaluating `T`/`D`/`E` + `R` multi-source coverage, and aligned `StoryGame` (`grounded-answer-v1`) and `_call_llm` (`LLM_TIMEOUT_SECONDS=180`, optional `LLM_MAX_TOKENS`) with Tiemac's `4,096`-token `MISTRAL_MAX_TOKENS` reply budget. |
| **Descriptive AI, Provenance & Offline Trainer (`D-01`, `DG-01`–`DG-03`, Area #4)** | Bound `SavedRunDescriptiveAdapter` (`evidenceOnly=true`, fail-closed run ownership, `D_SAVED_RUN_STALE` freshness attribution), eliminated `0.0 -> "degraded"` GRASP+RL fabrication (`DG-02`), eliminated all `HuberRegressor` L-BFGS-B `ConvergenceWarning`s across target scales via causal `t=0` lag padding and `TransformedTargetRegressor` (`4d748d1`), enforced `15/15` `MIG-15`/`MIG-16` empty/sparse/scope contracts, and updated `scripts/train_descriptive_models.py` + `TAAIB_MODELS_LIVE_DIR` to emit canonical `{anomaly,pdm,forecast}/{trained_model.pkl,scaler.pkl,evaluation_metrics.json,backtest_report.json}` bundles stamped `synthetic_demo_baseline` vs `validated_model_artifact`. |
| **`US3` / Stretch `S6` Scoped Machine Throughput KPI & Empty-Window Guards** | Implemented scoped MongoDB `vcpps_states` + TimescaleDB factory machine-counter throughput aggregation (`aggregate_vcpps_states_throughput`, `load_vcpps_states_window_throughput` with tenant-ownership verification, shared into `kpi_proxy["throughput"]`), empty-window and `total`-mode `dailyVolume=0` `"No data"` (`sourceMode="no_data"`) guards (preventing `"0 units, From vCPPS skuProduction"` and preventing stale prior-run reuse on empty windows), and `Source` / `Window` / `As of` UTC timestamp display in `KPICards.vue`. |
| **`QA-3` & Stretch `S2` Matrix Package (Handoff §3.1 #9)** | Executed full 100-row `ws-c` Director plan (`100/100`, `0` waivers) and 100-row HTTP execute harness (`19` grounded cited answers, `81` `0`-LLM refusals, `200`/`403` replay) plus labelled pre-`Q-07` Seed `SIMULATED` ERP check (`74` rows) and 10-stage technical demo rehearsal (`10/10`). |
| **`DEP-01` Rollback, `ws-d` CVE Remediation & Baseline Audit (`W-01`/`V-01`/`G6`, Handoff §3.1 #1, #2, #5, #13)** | Upgraded `services/ws-d-knowledge-rag` & `embeddings` pins (`pip-audit` reduced from `26` CVEs to **`0` vulnerabilities**), published `dep01-deployment-and-rollback-checklist.md`, reconciled `docu/baseline-audit.md` + `BASELINE_AUDIT_CHECKLIST.md`, verified `49/49` SPDX component licenses (`0` `UNKNOWN`), and confirmed `0` secret findings across `450` application files. |
| **Teammate Code Review (`MR !69` & `S1`)** | Reviewed Niki's [GitLab MR !69](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/merge_requests/69) (`2efa90e`, ERP-origin Source `R` pre-reasoning & pre-release governance checks + UI `"Answer withheld"` status fix; see §3 below) and Bohan/Usman's `S1` Tenant Admin document approval write-back (`110cf00`). |

---

## 2. Artifact Index

| File | Handoff §3.1 / Acceptance Coverage |
| --- | --- |
| [DD_V2_INPUT.md](DD_V2_INPUT.md) | Ready-to-merge `DD v2` contribution for Seed integration, CI/security, Descriptive AI (`D-01`/`DG-01`–`DG-03`), `US3`/`S6` throughput KPI, orchestration fixes, `QA-3` matrix, and `DEP-01` release readiness |
| [architecture-and-developer-guide.md](architecture-and-developer-guide.md) | **Handoff §3.1 #2 & #14**: Guided Workflow Steps 1–7 -> Workbench `ContextSpine` map, Seven-Module & Seed-Port -> production class crosswalk, env var reference, and developer verification commands |
| [api-contract-examples.json](api-contract-examples.json) | **Handoff §3.1 #3, #4, #9, #11**: Captured synthetic request/response contract payloads for `/intelligence/health` release parity, `US3` `KPIStat` provenance, `/query/plan`, `/query/execute` (`Q001, Q006, Q037, Q093, Q010, Q099`), and `200`/`403` replay |
| [qa3-matrix-report.md](qa3-matrix-report.md) | **Handoff §3.1 #9**: 100-row Director plan (`100/100`), representative + full 100-row HTTP execute results, waivers (`0` required), Seed simulated-ERP comparison, and live CLI runbook |
| [dg03-descriptive-ai-provenance.md](dg03-descriptive-ai-provenance.md) | **Kickoff p.80 #4 / Handoff §3.1 #3**: per-module `MIG-15`/`MIG-16` contract & provenance crosswalk, `15/15` contract statuses, `US3` `vcpps_states` + `skuProduction` throughput boundary, and `Q-18` model volume spec |
| [dep01-security-and-release-notes.md](dep01-security-and-release-notes.md) | **Kickoff p.80 #1 / Handoff §3.1 #1, #2, #5, #13**: `DEP-01` pre-merge gates, `CP05 §9` startup switches, non-destructive rollback runbook, `49/49` SPDX licenses, `ws-d` `0`-CVE remediation, secret scan (`450` files), and `baseline-audit.md` summary |
| [release-evidence.json](release-evidence.json) | Portable machine-readable verification summary (zero local host paths): test counts, `4/4` Sprint 3 gates, `15/15` `DG-03` contracts, `10/10` demo rehearsal, and `QA-3` matrix invariants |
| [final-meeting-brief-tianyi.md](final-meeting-brief-tianyi.md) | Speaker cues, demo checkpoints (`US3`, `US4`, `US7`, `QA-3`, `CI`/`DEP-01`), MR !69 review notes, and personal Q&A talking points for the 3 December final meeting |
| [artifact-sha256.json](artifact-sha256.json) | SHA-256 integrity manifest for all files in this handoff package on `35342d7` |

---

## 3. Teammate Review Sign-Off Notes (`MR !69` & `S1`)

Per the AI-assisted development guardrail (`delivery-plan-detail.md` §1) and Niki's request in [handoff/2026-12-02-niki/README.md](../handoff/2026-12-02-niki/README.md):

1. **`MR !69` (`feature/governed-document-release`, `2efa90e`):**
   - **Design fit:** Keeps source selection in `ws-c` `AgenticDirector` untouched and treats ERP `knowledge-governance` strictly as a read-only authorization dependency on ERP-origin Source `R` chunks inside `Helpers` (pre-Booster) and `Enforcement` (pre-release), never conflating `R` document eligibility with Source `E` business context or triggering spurious ERP business-usage callbacks.
   - **Fail-closed & anti-bypass invariants:** Requires server-managed parent document origin/SHA-256/version mappings; revocations during LLM generation strip passage text and citation links from API output, Bucket handles, replay, and JSON export; legacy `/rag/query` excludes `source_system="erp"` documents because it lacks the governance binding.
   - **Merge compatibility with `5a9071c`:** Orthogonal in `backend/app/agentic_service.py` and `backend/tests/test_workbench_agentic_flow.py` (`_workbench_token_counter()` + `selected_sources` compose cleanly after pre-reasoning governance filtering and before post-generation release recheck). Ready to merge once integrated onto the final `georgia-tech/production` tip.
2. **Stretch `S1` (`110cf00`, Tenant Admin UI Document Approval):**
   - Preserves platform authority (`ws-a` checks session Tenant Admin role + vCPPS membership before forwarding `POST .../ai-approval`, and `ws-d` mirrors the platform's recorded decision with safe withdrawal-first ordering even on Qdrant outage).

---

## 4. Verification Summary (`4d748d1`)

- **Python unit & contract suites:** **725 passed, 0 failed, 0 `ConvergenceWarning`s** (`388` `backend` + `113` `five-source-workbench` + `113` `ws-b` + `4` `track1-review` + `70` `rag-ingest` [`8` Docker/ODL skipped] + `4` `embeddings` + `33` `ws-d`).
- **Isolation (`QA-1`) & failure (`QA-2`) runners:** **PASS** (`36` integrated + `91` host boundaries + `45` source-failure cases + `82` ERP contract cases + `26` saved-D + `21` replay + `12/12` legacy goldens).
- **Frontend tests, build & runtime audit:** **45/45 passed**, `vue-tsc -b && vite build` clean, `npm audit --omit=dev` **`0` vulnerabilities**, `ws-d` `pip-audit` **`0` vulnerabilities**.
- **`QA-3` / `S2` & Sprint 3 harnesses:** `12/12` `W-05` goldens, `100/100` `ws-c` Director plans (`0` waivers), `100/100` HTTP matrix execute assertions (`19` cited answers + `81` `0`-LLM refusals + `74` labelled Seed `SIMULATED` ERP rows), `15/15` `DG-03` `MIG-15/MIG-16` model contracts, `10/10` demo rehearsal stages, `4/4` Kickoff p.80 gates (`#1, #3, #4, #8`), `49/49` SPDX component licenses (`0` `UNKNOWN`), `450`-file app secret scan (`0` findings).
