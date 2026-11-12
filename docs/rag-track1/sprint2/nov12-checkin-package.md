# November 12 Check-In Package — Track 1 Workbench, Descriptive AI & QA-3

Prepared by **Tianyi Ma** (Team DCC-6347), 11 November 2026, for the **12 November 2026 check-in**.

All implementation branches in `TAAIB-vCPPS-1` are branched cleanly off `georgia-tech/production` (`aa671a7`). No unapproved database provisioning, runtime persistence switch (`RAG_REPOSITORY` remains `mock`; workbench replay remains in-memory by default), client ingestion, or remote deployment was performed.

---

## 1. Branch & Commit Map (`TAAIB-vCPPS-1`)

| Branch | Head Commit | Base | Tickets Closed | Scope Summary |
|---|---|---|---|---|
| `feature/d01-dg02-descriptive-pipeline` | `aaeef71` | `aa671a7` | **DG-01, DG-02, D-01, DG-03** | Truthful KPI unavailability & heuristic/baseline provenance labels across backend + Vue UI; fail-closed run access (`workbench_run_access.py`, `evidenceOnly=true`, `/internal/workbench/runs/{run_id}/context`); `SavedRunDescriptiveAdapter` bound to `SourceCode.DESCRIPTIVE_AI` + `/sources/health` `run_id` propagation; offline trainer/backtester CLI (`scripts/train_descriptive_models.py`). |
| `feature/w01-v02-qa3-review-package` | `6ec769a` | `aa671a7` | **W-01, V-01, V-02, Q-16, B-02, DEP-01, QA-3** | Corrected baseline audit & license inventory (`docu/baseline-audit.md`, `license-inventory.csv`); removed unbound `workbench_bindings/context.py` and `director.py`; inactive DB/container review artifacts (`bootstrap-knowledge.js`, `compose.proposed.yml`) + non-admin ingestion sync + `vcpps` DB separation guard + `MongoAuditStore` BSON/90d retention + `BucketStore.retain_workbench` scoped handles; `/health` `release_version` on `ws-a`/`ws-b`/`ws-c`; `WsASecurity` `WS_A_BASE_URL` env fix; 100-row Director matrix & 20-question HTTP harness. |
| `feature/tianyi-nov12-checkin` | `8c702c2` (merged as `9ebb3f2`) | `aa671a7` | **All initial Nov 12 deliverables integrated** | Clean merge of both feature branches into `georgia-tech/production` (`9ebb3f2`) plus `scripts/track1-review/run_five_source_e2e_check.py` verifying end-to-end `ws-b -> ws-c -> ws-d + ws-a` multi-source execution across `Q001`, `Q006`, `Q008`, `Q093`, `Q010`, and `Q099`. |
| `feature/tianyi-sprint3-hardening-qa` | Merged onto `georgia-tech/production` | `9ebb3f2` | **DEP-01, DG-01/02/03 (`MIG-15/16`), B-03/U-02 polish, W-03, W-01, QA-3/S2, QA-4 (`#1,#3,#4,#8`)** | `ws-b` production fail-fast `CP05 §9` startup switches & dead `identity.py` removal; `15/15` `MIG-15/16` empty/sparse/scope/stale model contracts & `SavedRunDescriptiveAdapter` `freshness_status`/`D_SAVED_RUN_STALE`; `R_NO_SCOPED_EVIDENCE` vs `R_NO_MATCH` counts & PDF citation URIs; hardened `.gitlab-ci.yml` + `0` `UNKNOWN` licenses (`44` rows); full `100`-row HTTP plan+execute + labelled test-only Seed `SIMULATED` `ERP` check (`run_full_matrix_execute.py`) & `4/4` Kickoff p.80 gates (`verify_tianyi_sprint3_gates.py`). |

---

## 2. Ticket-by-Ticket Closure Summary

- **DG-01 (Descriptive AI & GRASP+RL Conformance Audit):** Reviewed Bohan's first-pass audit (`dg01-d-gap-audit.md`), verified MIG-15/MIG-16 input contracts across `live_anomaly_model.py`, `live_pdm_model.py`, `live_forecast_model.py`, and `grasp_rl_loop.py`, fixed sparse optional proxy column handling in `live_anomaly_model.py`, and confirmed repository trainer ownership.
- **DG-02 (Truthful Unavailability & Provenance Labels):**
  - `run_compute.py` and `grasp_rl_loop.py` detect `sourceMode="unavailable"` or missing KPI inputs (`quality-yield`, `downtime`, `throughput`) and return `status="unavailable"`, `current_regime="unavailable"`, `policy_candidates=[]`, `selected_policy=None` instead of coercing missing quality yield to `0.0 -> "degraded"`.
  - Available GRASP+RL candidates stamp `provenance_mode="rule_based_heuristic"` with honest heuristic rationale text.
  - `live_forecast_model.py` stamps `runtime_trained_baseline` vs `validated_model_artifact` (with optional `TAAIB_FORECAST_REQUIRE_VALIDATED_ARTIFACT=true` strict gate) and surfaces `provenanceLabel` in `TrendAnalysis.vue`, `GenAIAssistant.vue`, `useGenAi.ts`, and `D` structured evidence.
- **D-01 (`SavedRunDescriptiveAdapter` Integration):**
  - Added `backend/app/workbench_run_access.py`, `evidenceOnly=true` on `GET /api/dashboard`, and `GET /internal/workbench/runs/{run_id}/context`.
  - Bound `SavedRunDescriptiveAdapter(security)` to `SourceCode.DESCRIPTIVE_AI` in `backend/app/workbench_runtime.py` and `services/ws-b-knowledge-rag/workbench_bindings/__init__.py`, forwarding verified ingress session headers in request-local `SessionActor` context and preserving `provenance_modes` through `PromptPackageBuilder.build_workbench_packet`.
- **DG-03 (Offline Model Training & Validation CLI):** Created `scripts/train_descriptive_models.py` (`--gold-parquet`, `--silver-long-parquet`, `--output-dir`, `--smoke-test`) emitting validated `.pkl` bundles (`anomaly_gold_v1`, `pdm_gold_v1`, `forecast_gold_v1`) and `training_manifest.json` (`provenance_mode="validated_model_artifact"`).
- **W-01 / V-01 / B-02 (Baseline Audit, License Inventory & Unbound Adapter Removal):** Added `docu/baseline-audit.md`, updated `services/five-source-workbench/docs/baseline-audit.md` and `BASELINE_AUDIT_CHECKLIST.md`, removed unbound `services/ws-b-knowledge-rag/workbench_bindings/context.py` (`HostContextAuthorizer`) and `director.py` (`WsDDirectorAdapter`) in favor of `WsASecurity` and `ExistingAgenticExecution`, and added `scripts/track1-review/inventory_licenses.py` + `license-inventory.csv`.
- **V-02 / Q-16 / DEP-01 (Persistence Review Specs, Scoped Retention & Health Versioning):** Added inactive review artifacts `scripts/track1-review/bootstrap-knowledge.js` and `compose.proposed.yml`; decoupled index administration from `services/rag-ingest/cli.py` and rejected `vcpps` DB writes in `rag-ingest/registry.py`, `ws-d/repository.py`, `MongoAuditStore`, and `BucketStore.retain_workbench`; enforced BSON `$setOnInsert` `created_at` preservation and 90-day read cutoff in `MongoAuditStore`; added `release_version` (`TAAIB_RELEASE_VERSION`, default `"unreleased"`) to `/health` on `ws-a`, `ws-b`, and `ws-c`.
- **QA-3 (Director Matrix & Multi-Source HTTP Harnesses):** Ported and adapted `scripts/track1-review/run_director_matrix.py`, `scripts/workbench-answer-check/run.py` (including fixing `WsASecurity` `WS_A_BASE_URL` env resolution), and added `scripts/track1-review/run_five_source_e2e_check.py`.

---

## 3. Five-Source Representative Matrix Results (Before vs. After `D-01` + `DG-02`)

Executed over real HTTP subprocesses (`ws-b -> ws-c -> ws-d` + synthetic `ws-a` saved-run stand-in, `run-synth-01` on `line-01`) via `python3 scripts/track1-review/run_five_source_e2e_check.py`:

| ID | Question | Expected | Selected | Evidence Returned | Outcome (Nov 8 V-03 -> Nov 12) | LLM Calls | `D` Provenance Modes |
|---|---|---|---|---|---|---|---|
| `Q001` | Startup procedure for selected packaging line | `A, R` | `A, R` | `A, R` | Answered -> **Answered** (2 citations) | 1 | — |
| `Q006` | What is happening right now on the selected line | `A, T` | `A, T` | `A, T` | Answered -> **Answered** (2 citations) | 1 | — |
| `Q008` | Is the selected asset showing symptoms of impending failure | `A, D, T` | `A, D, T` | `A, D, T` | Withheld -> **Answered** (3 citations; unavailable GRASP omitted honestly) | 1 | `anomaly_detection: validated_model_artifact`, `forecasting: runtime_trained_baseline` |
| `Q093` | What sources should be used for a root-cause question | `A, D, R, T` | `A, D, R, T` | `A, D, R, T` | Withheld (`D` unbound) -> **Answered** (4 citations across `A+T+D+R`) | 1 | `anomaly_detection: validated_model_artifact`, `forecasting: runtime_trained_baseline` |
| `Q010` | Is current plant operation putting business commitments at risk | `A, D, E, T` | `A, D, E, T` | `A, D, T` | Withheld (`D, E` unbound) -> **Withheld only on unbound `E`** (`SOURCE_UNAVAILABLE`) | 0 | `anomaly_detection: validated_model_artifact`, `forecasting: runtime_trained_baseline` |
| `Q099` | Can this AI recommendation be approved for execution | `A, D, E, R, T` | `A, D, E, R, T` | `A, D, T` | Withheld -> **Withheld** (`PLANT_AUTHORITY_NOT_BOUND`, `SOURCE_UNAVAILABLE`) | 0 | `anomaly_detection: validated_model_artifact`, `forecasting: runtime_trained_baseline` |

---

## 4. Local Verification Record (`feature/tianyi-nov12-checkin`)

| Suite / Check | Command | Result |
|---|---|---|
| Backend unit & integration tests | `RUN_COMPUTE_EXECUTOR=thread PYTHONPATH=.:services/five-source-workbench/src python3 -m pytest backend/tests -o asyncio_mode=auto -q` | **255 passed** |
| `ws-b` & Five-Source Workbench tests | `PYTHONPATH=.:services/five-source-workbench/src:services/ws-b-knowledge-rag python3 -m pytest services/ws-b-knowledge-rag/tests services/five-source-workbench/tests -o asyncio_mode=auto -q` | **199 passed** |
| `rag-ingest` CLI & unit tests | `PYTHONPATH=services/rag-ingest python3 -m pytest services/rag-ingest/tests -q` | **61 passed**, 8 skipped (live store E2E) |
| `ws-d` retrieval & scope tests | `python3 -m pytest services/ws-d-knowledge-rag/tests --import-mode=importlib --rootdir=. --confcutdir=services/ws-d-knowledge-rag/tests -q` | **30 passed** (12 subtests) |
| `embeddings` API tests | `PYTHONPATH=services/embeddings python3 -m pytest services/embeddings/tests -q` | **4 passed** |
| Secret scanner redaction tests | `python3 -m pytest scripts/track1-review/tests -q` | **2 passed** |
| Legacy `/rag/query` & `/agentic/*` goldens (`W-05`) | `python3 scripts/track1-regression/run.py` | **12/12 matched** |
| Actual `ws-c` Director 100-row matrix | `python3 scripts/track1-review/run_director_matrix.py` | **100/100 matched** |
| 20-question HTTP `R` + isolation + replay check | `python3 scripts/workbench-answer-check/run.py` | **20/20 `R` selected, 17 expected-page cited, 5/5 out-of-scope 0 LLM calls, 6/6 isolation declined, 200/403 replay** |
| 6-query five-source HTTP E2E check | `python3 scripts/track1-review/run_five_source_e2e_check.py` | **Passed (`Q001`, `Q006`, `Q008`, `Q093` answered with provenance; `Q010`, `Q099` withheld with 0 LLM calls)** |
| Offline model trainer smoke test (`DG-03`) | `python3 scripts/train_descriptive_models.py --smoke-test` | **`status="ok"`, all 3 models `validated_model_artifact`** |
| Frontend unit tests & production build | `cd frontend && npm run test:workbench && npm run build` | **26/26 passed**, `vue-tsc -b && vite build` clean |
| Application codebase secret scan | `python3 scripts/security_scan.py` | **`[SECURITY SCAN SUCCESS]` (419 files scanned)** |

---

## 5. Remaining External Dependencies (Not Claimed as Closed Locally)

1. **Q-16 Database & Container Provisioning Approval:** Tiemac/Marek sign-off before applying `bootstrap-knowledge.js` on Database VM `plant_knowledge`, enabling `qdrant`/`embeddings` containers in root `docker-compose.yml`, or switching `RAG_REPOSITORY=qdrant`.
2. **Q-07 ERP Runtime Key & Binding (`E`):** Remains intentionally unbound (`SOURCE_UNAVAILABLE`) until Tiemac supplies runtime ERP credentials and endpoint mapping.
3. **Q-18 Live Host `/app/models/live/` Inspection & KPI Field Mapping:** Confirming deployed model artifacts with Marek and KPI vCPPS document fields with Tiemac.

