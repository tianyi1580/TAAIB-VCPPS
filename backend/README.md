# TAAIB-vCPPS Intelligence Layer — Demo Backend

FastAPI service for the Intelligence Layer UI.

It now supports both:

- legacy local artifact-backed demo endpoints
- live Influx-driven run processing with Mongo-backed run persistence

## Quick Start

```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload
```

The API will be available at **http://127.0.0.1:8000**.

Interactive docs: http://127.0.0.1:8000/docs

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Health check |
| GET | `/api/kpis` | KPI cards from run-scoped persisted outputs |
| GET | `/api/zone-status` | Zone cards from live telemetry heuristics (no demo artifact dependency) |
| GET | `/api/insight` | Insight from run-scoped anomaly outputs |
| GET | `/api/forecast` | Forecast summary from run-scoped outputs |
| GET | `/api/dashboard` | Combined: kpis + zoneStatus + insight + forecast |
| GET | `/api/telemetry-window` | Live telemetry discovery window for a vCPPS |
| GET | `/api/model-compatibility` | Reports Influx-native preprocessing/model readiness |
| GET | `/api/run-pipeline` | Returns persisted Bronze/Silver/Gold summaries for a run |
| GET | `/api/modeling-context/echo` | Echoes `tenantId`, `vcppsId`, `streamId`, `runId` query params |

## Retained Local Fallback Data

| File | Description |
|------|-------------|
| `demo_data/vcpps_sample.json` | Local vCPPS payload fallback used for hierarchy/context fallback paths |
| `demo_data/modeling_context_sessions.json` | Local context-session fallback store |
| `demo_data/behavior_profiles.json` | Optional behavior profile fallback payload |

## Architecture

```
Live Influx telemetry / local demo artifacts
  → FastAPI backend (this service)
    → Bronze / Silver / Gold materialization
    → Mongo run summaries + dashboard outputs
    → /api/dashboard
      → Vue frontend (Intelligence Layer UI)
```

## Model Lifecycle Policy

The backend runtime path is intentionally **inference-only**:

- User/dashboard requests score data with existing model artifacts.
- If artifacts are missing, runtime returns explicit fallback/proxy outputs.
- Runtime can emit advisory retraining signals, but does **not** train models on request.

Training belongs upstream in governed Workstream A pipelines (Bronze/Silver/Gold + regime conditioning).

## Runtime Layer Outputs

Run-scoped live preprocessing outputs are written under:

`backend/runtime_data/run_layers/<run-id>/`

Artifacts currently include:

- `bronze.parquet`
- `silver_long.parquet`
- `silver_wide.parquet`
- `gold_model_ready.parquet`

Live model artifacts are written under:

- `models/live/anomaly/`
- `models/live/forecast/`
- `models/live/pdm/`

## Running the Full Demo

**Terminal 1 — Backend:**
```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload
```

**Terminal 2 — Frontend:**
```bash
# From project root
npm install
npm run dev
```

Then open http://localhost:5173 in your browser.

The frontend is pre-configured to call `http://127.0.0.1:8000` when
`VITE_API_PROVIDER_MODE=http` is set (see `.env` at project root).
