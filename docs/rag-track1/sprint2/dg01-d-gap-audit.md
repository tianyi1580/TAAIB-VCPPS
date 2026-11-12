# DG-01: Descriptive AI and GRASP+RL gap audit (first pass)

Bohan, 8 November 2026, for Tianyi's review. Code on `georgia-tech/production` `2d2bffd` plus local runs on synthetic telemetry (Synthetic Line 01). The live Intelligence host was not inspected; Q-18 asks Marek what `/app/models/live/` holds there.

**Why.** Dr. Treasure, 4 November: checking and closing gaps in the Descriptive AI and GRASP+RL pipelines is part of our work, so that D gives the RAG accurate functions and features. The checks follow the Timescale conformance deck: slide 17 MIG-15 (each module emits real provenance and a validated input contract), MIG-16 (distinct no-data, stale, sparse, backend-unavailable and model-unavailable statuses; no fabricated scores) and slide 20 A-G03 (model reads use the validated Timescale contract; UI attribution is accurate). `docu/OPEN_POINTS.md` I1 tracks the missing model files; Gate A and CP01 passed with them waived.

## Per module

| Module | Runs? | Model files | Status when inputs or files are missing | Gap | Proposed fix |
|---|---|---|---|---|---|
| Anomaly detection (`live_anomaly_model.py`) | Yes, scoring step runs | Needs `models/live/anomaly/trained_model.pkl` and `scaler.pkl`. `train_live_anomaly_model()` exists; nothing calls it; no script or deploy step ships the files | "Anomaly model could not score…", regime `UNAVAILABLE` | Meets MIG-16. No scores until files exist (I1) | DG-03: train offline, backtest, review, deploy to an approved persistent location |
| Predictive maintenance (`live_pdm_model.py`) | Yes | Same layout under `models/live/pdm/`; `train_live_pdm_model()` has no caller | Maintenance list empty, no score | Meets MIG-16; no scores (I1) | DG-03 |
| Forecast (`live_forecast_model.py`) | Yes | When missing, scoring **trains a model at run time** on the same run's data and writes the `.pkl` inside the worker container (no persistent volume); it can auto-retrain | Returns forecast points as if from a model | MIG-15 and A-G03: provenance shown is not "runtime-trained baseline"; the model is not validated or delivered | DG-02: label runtime-trained output in the dashboard, the GenAI Assistant and D evidence; DG-03: score only from a validated file |
| KPIs (OEE, downtime, quality yield, throughput) | Yes | — | OEE, downtime and quality yield marked unavailable ("Not on the vCPPS document"); throughput 0 on the synthetic plant | Statuses are honest; values depend on fields the vCPPS document does not carry | Confirm with Tiemac which document or telemetry fields should feed them |
| GRASP+RL (`run_compute._build_grasp_rl_artifacts`) | Yes | None; rule-based ("GRASP+RL-style" in the code): regime by thresholds, feature importance by a weighted instability score, policy candidates from templates. No GRASP optimisation or RL training | Unavailable quality yield counts as 0 → regime "degraded" → policy candidates with numeric improvements (e.g. throughput +1.3 %) labelled "GRASP candidate" | **MIG-16 and A-G03 conflict**: a missing input produces a confident result and a misleading label | DG-02: unavailable inputs give an unavailable regime and no candidates; label the output as rule-based |
| Workbench D source | No | — | `ADAPTER_NOT_BOUND`; Q010, Q093 and Q099 decline with a gap | Expected until bound | D-01, after DG-02, carrying each record's real provenance and status |

## Open questions

1. **Which "ML pipeline" produces the model files?** Tianyi's reply to Marek (8 November) says the files come from the ML pipeline, not from Descriptive AI or GRASP+RL. The repository's `train_live_*_model` functions are the only trainers found, and nothing calls them. If the pipeline is elsewhere, who runs it and where are its outputs? This decides whether DG-03 is our training work or waiting for delivered files.
2. **Q-18:** what does `/app/models/live/` hold on the Intelligence host, and where did it come from?
3. **KPI sources:** which fields should OEE, downtime and quality yield read?

## Not yet checked

- The live host's actual statuses and any model files there (`Q-18`).
- Accuracy of GRASP+RL recommendations against a reference, if one exists.

---

## Tianyi review & November 12 implementation closure (11 November 2026)

Reviewed against `georgia-tech/production` (`9ebb3f2`, which merged `aa671a7` + `157d04e`) and finalized in code on `feature/tianyi-sprint3-hardening-qa`.

### 1. MIG-15 / MIG-16 input contract & trainer ownership review
- **Trainer ownership (Open Question 1):** Confirmed `train_live_anomaly_model`, `train_live_pdm_model`, and `train_live_forecast_model` in `backend/app/` are the sole repository trainers; no external ML repository ships `.pkl` bundles into `models/live/`. Added `scripts/train_descriptive_models.py` (`DG-03`) to execute offline training, chronological holdout backtesting, and `training_manifest.json` emission (`anomaly_gold_v1`, `pdm_gold_v1`, `forecast_gold_v1`) with `provenance_mode="validated_model_artifact"`.
- **Per-model MIG-15 / MIG-16 input contract, scope validation, sparse & stale windows (closed on `feature/tianyi-sprint3-hardening-qa`):**
  - Added `_validate_scoped_frame` across `live_anomaly_model.py`, `live_pdm_model.py`, and `live_forecast_model.py` to reject multi-tenant, multi-vCPPS, multi-stream, or multi-run frames (`status="scope_validation_failed"`, `provenance_mode="unavailable"`, zero fabricated scores).
  - Enforced explicit empty-frame (`empty_gold_frame` / `empty_silver_frame` / `empty_input`), missing-timestamp (`missing_timestamp` / `missing_or_invalid_timestamps`), too-few-bucket (`insufficient_data`), and sparse-coverage (`sparse_feature_coverage` / `sparse_or_invalid_target_window`) guards returning `provenance_mode="unavailable"` with zero fabricated scores, plus `_numeric_col` fallback when optional Spark Gold proxy columns (`instability_proxy`, `thermal_load_proxy`, `energy_stress_proxy`) are absent.
  - Added configurable staleness handling in `SavedRunDescriptiveAdapter` (`TAAIB_DESCRIPTIVE_FRESHNESS_LIMIT_SECONDS`, default `86400`s, and `TAAIB_DESCRIPTIVE_REJECT_STALE`, default `false`), stamping `freshness_status` (`"fresh"` vs `"stale"`) in `D` structured evidence and summaries by default and returning `D_SAVED_RUN_STALE` when strict stale rejection is enabled.
  - Added `--verify-contracts` to `scripts/train_descriptive_models.py`, verifying `15/15` synthetic edge-case contracts across all three trainers/scorers and recording `mig15_mig16_contract_checks` in `training_manifest.json`.
- **Live host status (Open Question 2 / Q-18) & KPI field mapping (Open Question 3):** Remain tracked as external platform/client confirmations (`Q-18` with Marek; non-throughput KPI document mapping with Tiemac — note `backend/app/vcpps_sku.py` already derives `throughput` as `sourceMode="measured"` when `data.skuProduction` is present on the vCPPS document while keeping `quality-yield`, `downtime`, and `oee` honest `unavailable`). Until validated artifacts are mounted onto `/app/models/live/` on WebServerVM, runtime outputs report honest provenance rather than masquerading as validated ML models.

### 2. Gaps closed in code (`DG-02`, `D-01`, `DG-03`)

| Ticket | Closure summary | Verification |
|---|---|---|
| **DG-02** | `run_compute._detect_missing_grasp_kpi_inputs` and `grasp_rl_loop.optimize_grasp_rl_recommendations` return `status="unavailable"`, `current_regime="unavailable"`, `policy_candidates=[]`, `selected_policy=None` whenever required KPI cards (`quality-yield`, `downtime`, `throughput`) are `sourceMode="unavailable"` or NaN/missing (eliminating the `0.0 -> "degraded"` fabrication). Available GRASP+RL outputs and every candidate stamp `provenance_mode="rule_based_heuristic"`. `live_forecast_model`, `live_anomaly_model`, and `live_pdm_model` enforce explicit `MIG-15/16` empty/sparse/scope contracts (`provenance_mode="unavailable"`), stamp `runtime_trained_baseline` vs `validated_model_artifact` (with optional `TAAIB_FORECAST_REQUIRE_VALIDATED_ARTIFACT=true` strict gate), and surface `provenanceLabel` in `TrendAnalysis.vue`, `GenAIAssistant.vue`, `useGenAi.ts`, and `D` structured evidence. | `backend/tests/test_dg02_descriptive_provenance.py` & `services/ws-b-knowledge-rag/tests/test_saved_run_descriptive.py` (38/38 passed); frontend `npm run test:workbench` (26/26 passed) & `npm run build` |
| **D-01** | Added fail-closed saved-run authorization (`backend/app/workbench_run_access.py`), `evidenceOnly=true` on `GET /api/dashboard` (never triggers compute or mutates scope), and `GET /internal/workbench/runs/{run_id}/context`. Bound `SourceCode.DESCRIPTIVE_AI` to `SavedRunDescriptiveAdapter` in `backend/app/workbench_runtime.py` and `services/ws-b-knowledge-rag/workbench_bindings/__init__.py`, preserving `provenance_modes` and `freshness_status` through `PromptPackageBuilder.build_workbench_packet`. | `backend/tests/test_workbench_run_access.py`, `services/ws-b-knowledge-rag/tests/test_saved_run_descriptive.py`, `backend/tests/test_workbench_agentic_flow.py`, and `scripts/track1-review/run_five_source_e2e_check.py` (`Q008` `A+T+D` & `Q093` `A+T+D+R` answered with citations and provenance) |
| **DG-03** | Added `scripts/train_descriptive_models.py` (`--gold-parquet`, `--silver-long-parquet`, `--output-dir`, `--smoke-test`, `--verify-contracts`) producing validated `.pkl` bundles + `training_manifest.json` (`provenance_mode="validated_model_artifact"` and `15/15` `mig15_mig16_contract_checks`). | `python3 scripts/train_descriptive_models.py --smoke-test --verify-contracts` (`status="ok"`, `checked_cases=15`, `passed=true`) |
