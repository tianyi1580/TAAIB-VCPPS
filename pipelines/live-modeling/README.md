# Live Modeling

This folder contains training entry points for models that target the real platform telemetry contract,
not the legacy FF demo schema.

## Current scope

- `train_anomaly_live.py`
  - reads Influx-native Gold Parquet artifacts
  - trains a live anomaly model using the current Gold feature contract
  - writes artifacts under `models/live/anomaly/`

- `train_forecast_live.py`
  - reads Influx-native Gold Parquet artifacts
  - trains a live throughput forecast model on the live Gold feature contract
  - writes artifacts under `models/live/forecast/`

- `train_pdm_live.py`
  - reads Influx-native Silver-long Parquet artifacts
  - trains a live predictive-maintenance interruption-risk model on machine-bucket features
  - writes artifacts under `models/live/pdm/`

- `retrain_live_models.py`
  - combines the most recent run-layer artifacts
  - retrains forecast + anomaly + PdM in one pass
  - supports optional external maintenance-event labels for PdM

## Usage

```bash
python "pipelines/live-modeling/train_anomaly_live.py" --run-id "<run-id>"
python "pipelines/live-modeling/train_forecast_live.py" --run-id "<run-id>"
python "pipelines/live-modeling/train_pdm_live.py" --run-id "<run-id>"
python "pipelines/live-modeling/retrain_live_models.py" --limit-recent-runs 20
```

If `--run-id` is omitted, the script trains on the most recent Gold artifact under:

`backend/runtime_data/run_layers/`
