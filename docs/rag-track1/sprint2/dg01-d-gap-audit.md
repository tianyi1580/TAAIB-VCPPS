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

- Input contract per model against the validated Timescale contract (MIG-15 "validated input contract"), including sparse and stale windows (MIG-16).
- The live host's actual statuses and any model files there.
- Accuracy of GRASP+RL recommendations against a reference, if one exists.
