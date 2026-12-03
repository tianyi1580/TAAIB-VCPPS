# Final Meeting Brief & Speaker Run Sheet — Tianyi Ma (3 December 2026)

## 1. Pre-Meeting Local Stack Checklist (15 Minutes Before)

1. Ensure `docs/rag-track1/local-env/.env` points `TAAIB_REPO` at your local client repository checkout (at reconciled commit `5a9071c`).
2. Start and refresh synthetic telemetry + saved run (telemetry expires after 1 hour):
   ```bash
   cd docs/rag-track1/local-env
   ./local.sh up --build
   ./local.sh refresh
   ```
3. *(Optional if demonstrating all 3 `DG-03` models locally instead of `"Anomaly model unavailable"`):*
   ```bash
   cd "$TAAIB_REPO"
   python3 scripts/train_descriptive_models.py --smoke-test --verify-contracts --output-dir models/live
   ```
   *(Note: In the standard team demo sequence, leaving `models/live` empty on the Overview tab intentionally proves **MIG-16** — Anomaly & PdM show `"unavailable"` rather than a fabricated `0`, while Forecast shows `"Provenance: Runtime-trained baseline (unvalidated)"`!)*
4. Open `http://127.0.0.1:8088/intelligence/` → **Select plant: Synthetic Line 01 (demo)** → **Open Dashboard** (wait ~30s for Step 7 run compute to finish before asking `Q037` or `Q011`).

---

## 2. Tianyi's Key Talking Points During the Demo Sequence

| Demo Beat | What to Point At | Tianyi's Concise Talking Point |
| --- | --- | --- |
| **Step 1 (`Q001`) — US7 Source Selection** | Source tiles (`A, R` used; `T, D, E` skipped with `NO_LIVE_STATE_INTENT`, `NO_ANALYTICS_INTENT`, `NO_BUSINESS_INTENT`) | *"All five sources run through the single existing `ws-c` `AgenticDirector`. Across the client's 100-question validation matrix, our word-boundary rule table matches expected source selection 100 out of 100 with zero waivers."* |
| **Step 2 (`Overview` tab) — US3 & US4 (`DG-01`/`DG-02`)** | Production Snapshot (`No data` + `Source` / `Window` / `As of` metadata), Trend Outlook (`Runtime-trained baseline (unvalidated)`), AI Insight (`Anomaly model unavailable`), GRASP+RL (`unavailable`) | *"For US3 & US4, KPI cards now display unit, time window, source, and observation timestamp, aggregate machine counters from TimescaleDB and tenant-verified MongoDB `vcpps_states`, and show `'No data'` on empty windows or unconfigured `total`-mode targets instead of `'0 units'`. And under `DG-02`/`MIG-16`, GRASP+RL reports `'unavailable'` with zero fabricated candidates when KPI inputs are unavailable."* |
| **Step 3 (`Q037` or `Q011`) — US4 Source `D` & Multi-Source Booster** | `D` tile `RETURNED`; 13–18 evidence cards across `A, T, D, R`; complete per-sentence cited answer | *"`SavedRunDescriptiveAdapter` (`D-01`) reads the authorized Step 7 run with `evidenceOnly=true`—never triggering background compute or mutating plant scope—and stamps `provenance_modes` and `freshness_status`. We also compacted Booster's multi-source prompt packet (`16,384` tokens / `64 KB` UTF-8) and lifted pre-Nov-18 character caps to align with Marek's `32,768`-token context and `4,096`-token reply budgets."* |
| **Step 4 (`Q010` / `Q099`) — Zero-LLM Fail-Closed Gating** | `"No answer released"` / `"Answer withheld"`, `SOURCE_UNAVAILABLE`, `PLANT_AUTHORITY_NOT_BOUND` | *"Across all 81 unanswerable or unbound rows in our 100-question HTTP execute run, Enforcement blocks before StoryGame—making zero LLM calls—while `Source5Adapter` is verified against Contract 1.1 fixtures and stays disabled (`TAAIB_ERP_ENABLED=false`) until `Q-07`."* |
| **Release & CI Posture (`W-03` / `DEP-01`)** | `/intelligence/health` release version & `.gitlab-ci.yml` | *"Every push runs 728 Python tests (`0` `ConvergenceWarning`s), 46 frontend tests, `QA-1`/`QA-2` isolation and failure suites, `12/12` `W-05` legacy goldens, `15/15` `DG-03` model input contracts, `49/49` SPDX license checks (`0 UNKNOWN`), `0` `ws-d` `pip-audit` CVEs, and `CP05 §9` startup fail-fast checks, backed by a `<2 min` non-destructive containment rollback."* |

---

## 3. Ready Answers for Client / Professor Q&A

### "What did you personally build?" (Tianyi Ma)
> *"I owned Seed workbench integration, orchestration hardening, Descriptive AI (`US4`), scoped throughput KPIs (`US3`/`S6`), CI/security gates, and the 100-question `QA-3` evaluation:*
> 1. *Vendored the Seed workbench (`W-04`), externalized hard-coded LLM credentials (`W-02`), mounted `/rag/workbench` on `ws-b` (`B-01`), reconciled the canonical baseline audit and `49/49` SPDX license inventory (`W-01`/`V-01`), and built the multi-stage GitLab CI test/security pipeline (`W-03`).*
> 2. *Co-authored the `DG-01` Descriptive AI & GRASP+RL gap audit, built the fail-closed `SavedRunDescriptiveAdapter` (`D-01`) with `evidenceOnly=true` and staleness gating, eliminated `0`-coercion score fabrication and added honest provenance badges (`DG-02`), and built the offline `DG-03` `.pkl` trainer verifying `15/15` `MIG-15/MIG-16` input contracts.*
> 3. *Fixed 4-source Booster packet compaction + single-pass `/tokenize` budgeting (`16,384` tokens / `64 KB`), multi-source Enforcement coverage, and complete cited StoryGame synthesis aligned with Tiemac's `32k` context / `4,096`-token reply budgets (`B-02`/`B-03`), implemented `US3`/`S6` scoped throughput KPI & empty-window `'No data'` guards, remediated all `26` `ws-d` CVEs, implemented `DEP-01` `CP05 §9` startup switches & rollback runbook, and ran the `100/100` `QA-3`/`S2` HTTP plan-and-execute matrix."*

### "Why aren't validated `.pkl` model files deployed yet (`DG-03`)?"
> *"We confirmed `train_live_{anomaly,pdm,forecast}_model` are the sole trainers in the repo and built `scripts/train_descriptive_models.py` to emit canonical `trained_model.pkl` + `scaler.pkl` + chronological backtest reports, passing all `15/15` `MIG-15/MIG-16` empty/sparse/scope contracts. Mounting `validated_model_artifact` files in production requires real client Gold/Silver Parquet exports and Marek's `Q-18` check of `/app/models/live/` on WebServerVM—so until then, runtime outputs label themselves `runtime_trained_baseline` or `unavailable` rather than claiming validation."*

### "How did the team verify Niki's ERP-origin document governance (`MR !69`) and `S1` approval?"
> *"I reviewed both changes against our orchestration invariants: `S1` (`110cf00`) writes Tenant Admin approvals through `ws-a` as the authenticated user and withdraws revoked documents from search even if Qdrant is unreachable; `MR !69` (`2efa90e`) checks server-managed ERP document hashes/versions against fresh ERP `knowledge-governance` twice—before Booster reasoning and before answer release—without altering Director source plans or leaking ERP-origin documents onto the legacy `/rag/query` route."*
