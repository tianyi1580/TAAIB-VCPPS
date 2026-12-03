# Descriptive AI, GRASP+RL & Throughput Provenance Report (Acceptance Area #4 / `DG-01`–`DG-03`)

**Owners:** Tianyi Ma, Keyang (Niki) Lyu (audit first pass with Bohan Zhang)  
**Reconciled Commit:** `35342d7c47fbe63f31048c15c3c065f6ce140a2e`

---

## 1. Per-Module Provenance & Missing-Input Contract Crosswalk (`MIG-15`, `MIG-16`, `A-G03`)

| Module & Code Owner | Runtime Path | Input Contract | Provenance Label Emitted | Missing / Invalid Input Behaviour | Gap Status |
| --- | --- | --- | --- | --- | --- |
| **Anomaly Detection** (`backend/app/live_anomaly_model.py`) | `ws-a` `run_compute.py` -> saved run -> `SavedRunDescriptiveAdapter` | Scoped single-tenant, single-vCPPS Gold frame (`timestamp`, `>= 8` valid buckets, `>= 50%` non-null feature coverage) | `validated_model_artifact` (real `.pkl`), `synthetic_demo_baseline` (`--smoke-test` `.pkl`), or `unavailable` | Returns `provenance_mode="unavailable"`, regime `UNAVAILABLE`, zero fabricated scores when `.pkl` is absent or frame fails validation | **Closed in code**; live `.pkl` host check pending `Q-18` |
| **Predictive Maintenance** (`backend/app/live_pdm_model.py`) | `ws-a` `run_compute.py` -> saved run -> `SavedRunDescriptiveAdapter` | Scoped Silver-Long frame (`timestamp`, `machine_id`, `>= 2` time buckets, non-sparse signal coverage) | `validated_model_artifact`, `synthetic_demo_baseline`, or `unavailable` | Returns empty maintenance list, `provenance_mode="unavailable"`, zero fabricated risk probabilities | **Closed in code**; live `.pkl` host check pending `Q-18` |
| **Throughput Forecast** (`backend/app/live_forecast_model.py`) | `ws-a` `run_compute.py` -> Overview `TrendAnalysis.vue` + GenAI + `SavedRunDescriptiveAdapter` | Scoped Gold frame (`timestamp`, valid non-sparse target window, `>= 8` rows) | `validated_model_artifact` (persistent `.pkl`), `synthetic_demo_baseline` (smoke `.pkl`), `runtime_trained_baseline` (ephemeral worker fit), or `unavailable` | Labels ephemeral worker fits `"Runtime-trained baseline (unvalidated)"` in Overview, GenAI Assistant, and Source `D` evidence; optional `TAAIB_FORECAST_REQUIRE_VALIDATED_ARTIFACT=true` blocks unvalidated runtime fits | **Closed in code** (`DG-02` + `DG-03`) |
| **GRASP+RL Optimization** (`backend/app/grasp_rl_loop.py`, `run_compute.py`) | `ws-a` `run_compute._build_grasp_rl_artifacts` -> `gold.grasp_rl_artifacts` -> `SavedRunDescriptiveAdapter` | Requires measured/valid KPI inputs (`throughput`, `quality-yield`, `downtime`) | `rule_based_heuristic` when inputs exist; `unavailable` when any required KPI is `unavailable`/NaN | **Fixed (`DG-02`):** no longer coerces missing `quality-yield` to `0.0` (`"degraded"`); returns `status="unavailable"`, `current_regime="unavailable"`, `policy_candidates=[]`, `selected_policy=None` | **Closed in code** |
| **Dashboard KPIs & US3 Throughput** (`backend/app/vcpps_sku.py`, `telemetry_adapter.py`, `KPICards.vue`) | Platform dashboard (`GET /api/dashboard`) | Priority: (1) TimescaleDB machine counter -> (2) tenant-verified MongoDB `vcpps_states` machine counter -> (3) configured positive `vcpps.skuProduction` target | `sourceMode="measured"` with explicit `sourceLabel`, `windowLabel`, and `timestampUtc`; `sourceMode="no_data"` (`"No data"`) on empty windows or unconfigured `total`-mode `dailyVolume=0`; `sourceMode="unavailable"` for `oee`, `downtime`, `quality-yield` | Empty windows never reuse stale earlier runs and never show `"0 units, From vCPPS skuProduction"`; measured machine throughput is shared into `kpi_proxy["throughput"]` for Descriptive AI & GRASP | **Closed in code (`4d748d1`)** |

---

## 2. `DG-03` Offline Model Trainer & `15/15` `MIG-15/MIG-16` Contract Verification

Command executed on `35342d7` (`0` `ConvergenceWarning`s across all target scales via causal `t=0` lag padding and `TransformedTargetRegressor(StandardScaler())`, enforced in CI via `-W error::sklearn.exceptions.ConvergenceWarning`):

```sh
PYTHON_DOTENV_DISABLED=1 python3 scripts/train_descriptive_models.py \
  --smoke-test --verify-contracts --output-dir /tmp/track1-final/models-live
```

### Verified Edge-Case Contract Matrix (`15/15` Passed)

| Model | Empty Input | Multi-Scope / Foreign Frame | Missing / Invalid Timestamps | Too Few Time Buckets | Sparse Feature / Target Window |
| --- | --- | --- | --- | --- | --- |
| **Anomaly (`IsolationForest`)** | `empty_gold_frame` | `scope_validation_failed` | `no_valid_time_rows` | `insufficient_data` | `sparse_feature_coverage` |
| **PdM (`LogisticRegression`)** | `empty_silver_frame` | `scope_validation_failed` | `empty_machine_bucket_frame` | `insufficient_data` | `sparse_feature_coverage` |
| **Forecast (`Huber/Ridge/RF`)** | `empty_gold_frame` | `scope_validation_failed` | `sparse_or_invalid_target_window` | `insufficient_data` | `sparse_or_invalid_target_window` |

Every failure case above returns `provenance_mode="unavailable"` with zero numeric predictions.

### Canonical `.pkl` Artifact Layout & `TAAIB_MODELS_LIVE_DIR`

`--output-dir <dir>` writes the exact directory structure expected by `ws-a` and `ws-a-run-compute-worker`:

```text
<dir>/
├── training_manifest.json              # Provenance mode, holdout metrics, and 15/15 MIG-15/16 check record
├── anomaly/
│   ├── trained_model.pkl
│   ├── scaler.pkl
│   ├── evaluation_metrics.json
│   └── backtest_report.json
├── pdm/
│   ├── trained_model.pkl
│   ├── scaler.pkl
│   ├── evaluation_metrics.json
│   └── backtest_report.json
└── forecast/
    ├── trained_model.pkl
    ├── scaler.pkl
    ├── evaluation_metrics.json
    └── backtest_report.json
```

- **Synthetic local demo builds (`--smoke-test --output-dir models/live`):** Stamp `provenance_mode="synthetic_demo_baseline"` (`"Synthetic demo model artifact (unvalidated)"`), gitignored via `/models/live/`.
- **Real Lakehouse Parquet builds (`--gold-parquet ... --silver-long-parquet ... --output-dir ...`):** Perform chronological train/validation/test splits, write `backtest_report.json`, and stamp `provenance_mode="validated_model_artifact"`.

---

## 3. Source `D` Authorization & Staleness Guarantees (`D-01`)

1. **Fail-Closed Run Ownership (`backend/app/workbench_run_access.py`):** `SavedRunDescriptiveAdapter` resolves `ContextSpine.run_id` through `/internal/workbench/runs/{run_id}/context`, verifying the authenticated host session, exact `tenant_id` and `vcpps_id` match, and completed run state before reading `/api/dashboard?runId=...&evidenceOnly=true` and `/api/run-pipeline?runId=...`. Foreign, missing, or incomplete runs return explicit gaps (`403` / `SOURCE_NO_DATA`) without triggering compute or mutating plant scope.
2. **Freshness & Staleness Attribution:** Each `D` evidence record stamps `freshness_status` (`fresh` vs `stale` against `TAAIB_DESCRIPTIVE_FRESHNESS_LIMIT_SECONDS`, default `86400`s); setting `TAAIB_DESCRIPTIVE_REJECT_STALE=true` withholds stale saved runs with gap code `D_SAVED_RUN_STALE`.

---

## 4. Remaining External Gate (`Q-18` & Persistent Volume Placement)

1. Confirm with Marek (`Q-18`) whether `/app/models/live/` on WebServerVM currently holds any legacy `.pkl` files.
2. Obtain approved Gold and Silver-Long Parquet exports from a real vCPPS run, execute `scripts/train_descriptive_models.py --gold-parquet ... --silver-long-parquet ... --verify-contracts --output-dir ...`, review `backtest_report.json` with Tiemac, and mount read-only via `track1_live_models:/app/models/live:ro` (`scripts/track1-review/compose.proposed.yml`) with `TAAIB_MODELS_LIVE_DIR=/app/models/live` on `ws-a` and `ws-a-run-compute-worker`.
