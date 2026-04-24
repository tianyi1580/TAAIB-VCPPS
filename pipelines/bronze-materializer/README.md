# Bronze Materializer

This pipeline folder is the Phase-3-oriented preprocessing entry point for live platform telemetry:

`InfluxDB / MongoDB -> Bronze / Silver / Gold -> Parquet -> downstream model training or inference`

## Scope

This folder is intentionally separated from:

- `Anomaly Detection/` and `Temporal Forecasting/`:
  legacy FF-demo model development and artifacts
- `backend/app/`:
  API serving and run orchestration

Use this pipeline area when you want to materialize run-scoped or historical live telemetry into the
client-aligned Bronze / Silver / Gold layout based on the actual Influx schema.

## Current live schema assumption

The pipeline is designed around the current live telemetry shape returned from Influx:

- `time`
- `pa`
- `machine`
- `machineName`
- `sensor`
- `value`
- `activeSku`
- `userId`
- `vcppsId`

## Layer semantics

- `Bronze`: normalized raw telemetry rows with lineage metadata
- `Silver`: bucketed aggregates and wide feature frame derived from `pa/machine/sensor/value`
- `Gold`: model-ready bucket-level features with DQI/regime proxies

## Legacy Fallback (Non-Production)

From repo root:

```bash
python "pipelines/bronze-materializer/materialize_bronze.py" --vcpps-id "<vcpps-id>" --hours 72
```

The script writes Parquet outputs under `backend/runtime_data/run_layers/<run-id>/`.

This pandas path is kept only as a debugging fallback. It is not the production path for client delivery.

## Spark Materialization (Required path)

For client-aligned Spark execution and multi-source Bronze ingestion (Influx + Mongo), run:

```bash
python "pipelines/bronze-materializer/spark_materialize.py" \
  --vcpps-id "<vcpps-id>" \
  --tenant-id "<tenant-id>" \
  --stream-id "<stream-id>" \
  --start-time "<ISO-UTC-start>" \
  --end-time "<ISO-UTC-end>" \
  --sku-mode "single|family|all" \
  --sku-values "SKU_A,SKU_B" \
  --user-id "<user-id>" \
  --user-type "<role>" \
  --source both \
  --hours 72
```

Outputs are written to `backend/runtime_data/lakehouse/` with:

- partitioned Bronze datasets (`/bronze/tenant_id=.../vcpps_id=.../stream_id=.../source=.../dataset=.../date=...`)
- partitioned Silver datasets (`/silver/...`)
- partitioned Gold datasets (`/gold/...`)
- immutable run manifest (`/job_metadata/run_id=<run-id>/manifest.json`)
- validation report (`/job_metadata/run_id=<run-id>/validation_report.json`)
- watermark registry (`/_watermarks.json`)

Required runtime:

- `pyspark` installed and available to Python
- Influx credentials: `INFLUX_HOST`, `INFLUX_DATABASE`, `INFLUX_TOKEN`
- Mongo credentials (for Mongo datasets): `MONGODB_URI` or `MONGO_URI`

Backend run-compute integration defaults to Spark-first:

- `RUN_COMPUTE_SPARK_REQUIRED=1`
- `SPARK_MATERIALIZE_ON_RUN=1`
- `SPARK_MATERIALIZE_SOURCE=both`
- `SPARK_LAKEHOUSE_OUTPUT_ROOT=<lakehouse-root>`
