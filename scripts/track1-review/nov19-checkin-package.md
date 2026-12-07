# November 19 Check-In & Technical Demo Package — Track 1 Orchestration, Descriptive AI & QA-3

Prepared by **Tianyi Ma** (Team DCC-6347) for the **Thursday, 19 November 2026 check-in and technical demo**.

## 1. Branch & Main-Sync Baseline

- **`georgia-tech/production` (`bb09c3e`, local):** Fast-forwarded to `origin/georgia-tech/production` (`2cbc034` — integrating `9be8263` saved-telemetry reply limit, `0136a73` saved-window telemetry validation, and `23bc095` governed ERP Source-5 `Source5Adapter`) and merged cleanly with `origin/main` (`7a0f5f4` — CP12.2 `calculator/` and `nodered/cp122/` updates; `0` merge conflicts).
- **Implementation branch:** `feature/tianyi-nov19-checkin-demo` (branched off `georgia-tech/production` `bb09c3e`).
- **Safety boundary:** Zero unapproved database/container provisioning, zero writes to `vcpps`, `RAG_REPOSITORY=mock` and `TAAIB_ERP_ENABLED=false` preserved as runtime defaults, and `12/12` `W-05` legacy `/agentic/*` + `/rag/query` golden responses unchanged.

---

## 2. What Was Closed for the November 19 Check-In & Technical Demo

| Area / Ticket | November 12–16 Finding / Gap | Closure Implemented on `feature/tianyi-nov19-checkin-demo` |
|---|---|---|
| **4-Source Booster Packet Budget (`B-02` / `Booster`)** | `A+T+D+R` envelopes serialized to ~20 KB > 16 KB (`WORKBENCH_EVIDENCE_BYTE_BUDGET`), blocking `Q037` and `Q093` with `EVIDENCE_BUDGET_LIMIT`. | Compacted prompt-packet rows in `PromptPackageBuilder.build_workbench_packet` (~6–8 KB across 18 envelopes), wired optional `EMBEDDINGS_URL` `/tokenize` fast-path counter in `AgenticService._workbench_token_counter()` (`WORKBENCH_EVIDENCE_TOKEN_BUDGET=16384`) with automatic fallback to `65536`-byte UTF-8 budget aligned with Tiemac's `32,768`-token context window, and preserved fail-closed `EVIDENCE_BUDGET_LIMIT` when genuinely exceeded (`WORKBENCH_EVIDENCE_BYTE_BUDGET=1`). |
| **Multi-Source Coverage Gate (`B-02` / `Enforcement`)** | `AgenticEnforcement.evaluate_workbench` ran an `R`-only lexical check even when `T`/`D`/`E` were selected, falsely blocking `Q093` (`QUESTION_NOT_COVERED`) before LLM generation. | Kept strict `R`-only lexical refusal on pure `A+R` document lookups (`5/5` out-of-scope queries still refuse with `0` LLM calls) while evaluating multi-source `T`/`D`/`E` + `R` coverage across all permitted operational evidence + Training meta-source questions (`Q037`, `Q093` pass cleanly; 100-row HTTP execute answers rose from `17` to `19` with `81` `0`-LLM refusals). |
| **Tiemac `4,096`-Token LLM Reply Budget (`B-03` / `StoryGame`)** | Initial `ministral-chat` replies truncated around ~512 tokens before Marek raised `MISTRAL_MAX_TOKENS=4096` (`9ec44f3`). | Updated `GROUNDED_ANSWER_SYSTEM_MESSAGE` and `_grounded_prompt` (`grounded-answer-v1`, keeping `spark-api` `{"messages": [...]}` schema untouched with optional `LLM_MAX_TOKENS` and `LLM_TIMEOUT_SECONDS=180`) to include `Selected sources:` and compose complete per-sentence cited answers within the `4,096`-token reply budget, reporting partial/unavailable sub-models honestly rather than falsely returning `NOT_COVERED`. |
| **`DG-03` Canonical `.pkl` Bundles & `TAAIB_MODELS_LIVE_DIR`** | *"Trainer done; no model files produced or deployed"*; Anomaly & PdM showed `"unavailable"` on the local demo stack, and `--output-dir` wrote `*_trained_model.joblib` instead of `trained_model.pkl`. | Fixed `scripts/train_descriptive_models.py` `--output-dir` to emit canonical `{anomaly,pdm,forecast}/{trained_model.pkl,scaler.pkl,evaluation_metrics.json,backtest_report.json}`, added `TAAIB_MODELS_LIVE_DIR` env override in `live_{anomaly,pdm,forecast}_model.py` (`/models/live/` gitignored), stamped `synthetic_demo_baseline` (`"Synthetic demo model artifact (unvalidated)"`) on `--smoke-test --output-dir` builds vs `validated_model_artifact` on real Gold/Silver parquet inputs, and documented `track1_live_models:/app/models/live:ro` in `compose.proposed.yml`. |
| **Baseline Audit Reconciliation (`W-01` / `V-01`) & `DEP-01` Rollback** | Bohan's `sprint2/baseline-audit-reconciliation.md` flagged 3 stale lines and missing 31 Oct trace items in `docu/baseline-audit.md`; `delivery-plan.md` `G6` noted missing rollback checklist. | Reconciled `docu/baseline-audit.md` and `BASELINE_AUDIT_CHECKLIST.md` (`ws-d` `/rag/retrieve` & `/rag/plan`, GenAI Assistant -> `ws-c`, `WsATelemetryAdapter`, `Source5Adapter`, 16 Nov `Q-03` Tenant Admin + ERP approval rule, CI state, `2` deploy `--password` flags) and added `scripts/track1-review/dep01-deployment-and-rollback-checklist.md`. |
| **Post-`2cbc034` Local Rehearsal & Node Test Loader (`QA-3` / `DEMO-01`)** | Commits after `9be8263` (`0136a73` telemetry + `23bc095` ERP) had not been run locally end-to-end; `frontend/tests/register-typescript.mjs` required Node `>= 22.15`. | Added `scripts/track1-review/run_nov19_demo_rehearsal.py` (`10/10` stage checks, wired into `.gitlab-ci.yml`) and added `module.register` fallback to `register-typescript.mjs` so `npm run test:workbench` passes on Node 20.6–22.14 as well as Node 22.15+. |

---

## 3. November 19 Technical Demo Run Sheet & Rehearsal Results

### Pre-Demo Local Setup (`DEMO-01`)
```sh
# 1. Generate gitignored local demo .pkl bundles (Anomaly, PdM, Forecast) in <2s:
python3 scripts/train_descriptive_models.py --smoke-test --verify-contracts --output-dir models/live

# 2. Export TAAIB_MODELS_LIVE_DIR for ws-a / ws-a-worker so Overview & Source D score all 3 models
#    with honest "Synthetic demo model artifact (unvalidated)" provenance:
export TAAIB_MODELS_LIVE_DIR="$(pwd)/models/live"
```

### Live Demo Question Sequence (`run_nov19_demo_rehearsal.py` — `10/10` Passed)

| Step | Question ID | Prompt (Exact Matrix Wording) | Selected | Demo / HTTP Rehearsal Outcome |
|---|---|---|---|---|
| 1 | `Q065` | *What identifiers must travel with this answer?* | `A` | **Answered** (`1` citation: tenant, vCPPS, context spine) |
| 2 | `Q001` | *What is the correct startup procedure for the selected packaging line?* | `A, R` | **Answered** (`2` citations; clickable PDF `#page=1`) |
| 3 | `Q066` | *What does the equipment manual say about the alarm threshold?* | `A, R` | **Answered** (`2` citations; clickable PDF `#page=4`, 37 training degrees) |
| 4 | `Q006` | *What is happening right now on the selected line?* | `A, T` | **Answered** (`2` citations across `A` + `7` validated saved-window telemetry series) |
| 5 | `Q008` | *Is the selected asset showing symptoms of impending failure?* | `A, T, D` | **Answered** (`3` citations; Anomaly, PdM & Forecast `synthetic_demo_baseline`) |
| 6 | `Q011` | *Why is throughput down on this vCPPS compared with the prior window?* | `A, T, D` | **Answered** (`3` citations; saved telemetry + decreasing shift forecast) |
| 7 | `Q037` | *Which constraint is limiting the selected vCPPS most strongly?* | `A, T, D, R` | **Answered** (`4` citations across all 4 sources; `0` `EVIDENCE_BUDGET_LIMIT` gaps; `< 300` chars) |
| 8 | `Q093` | *What sources should be used for a root-cause question?* | `A, T, D, R` | **Answered** (`4` citations across `A+T+D+R`; `0` `QUESTION_NOT_COVERED` blocks) |
| 9 | `Q010` | *Is current plant operation putting business commitments at risk?* | `A, T, D, E` | **Intended Refusal** while `Q-07` key pending (`0` LLM calls, `SOURCE_UNAVAILABLE` on `E`). *Contract-1.1 `Source5Adapter` fixture proof (`SYNTHETIC_CONTRACT_FIXTURE`): **Answered** across `A,D,E,T` with `rag-audit` + `usage` callbacks confirmed under `correlationId`.* |
| 10 | `Q099` | *Can this AI recommendation be approved for execution?* | `A, T, D, R, E` | **Intended Refusal** (`0` LLM calls, `0` ERP callbacks, `PLANT_AUTHORITY_NOT_BOUND`) |
| 11 | Isolation | Ask `line-01` canary question under `line-02` | `A, R` | **Refused** (`0` LLM calls, zero canary leakage) |
| 12 | Replay | Replay `Q037` `correlation_id` as `tenant-a` vs `tenant-b` | — | **`200`** own tenant (exact question & answer preserved, `0` LLM calls) / **`403`** cross-tenant |

---

## 4. Verification Summary (`feature/tianyi-nov19-checkin-demo`)

- **Python tests:** **685 passed** (`379` backend + `207` workbench/`ws-b` + `4` review/license + `30` `ws-d` + `61` `rag-ingest` + `4` `embeddings`; `0` failures).
- **Frontend tests, build & runtime audit:** **26/26 passed**, `vue-tsc -b && vite build` clean, `npm audit --omit=dev` **`0` vulnerabilities**.
- **Regression & matrix harnesses:** `12/12` `W-05` legacy goldens, `100/100` `ws-c` Director plans, `100/100` HTTP matrix execute assertions (`19` cited answers + `81` `0`-LLM refusals + `74` labelled Seed ERP simulator rows), `10/10` Nov 19 demo rehearsal stages, `4/4` Kickoff p.80 gates (`#1, #3, #4, #8`), `44/44` component licenses (`0` `UNKNOWN`), `434`-file app secret scan clean.

---

## 5. Remaining External Client Gates

1. **`Q-07` Live ERP Runtime Key & `deploymentCode`:** Needed from Tiemac to switch `TAAIB_ERP_ENABLED=true` against live ERP 8.5.2.
2. **`Q-16` Database VM & Internal Containers Sign-Off:** Needed before running `bootstrap-knowledge.js` on `plant_knowledge`, adding `qdrant`/`embeddings`/`rag-ingest` to root `docker-compose.yml`, or switching `RAG_REPOSITORY=qdrant` (together with Niki's `L-01`).
3. **`Q-18` Live WebServerVM `/app/models/live/` Check & `V-03` Review:** Confirm existing host model files with Marek before mounting validated `.pkl` artifacts, and obtain Tiemac's `V-03` sign-off before merging `georgia-tech/production` into `main`.
