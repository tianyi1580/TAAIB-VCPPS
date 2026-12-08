# Project-Specific Architecture & Operational Contracts

This document specifies platform-specific systems that are unique to TAAIB-vCPPS, including the **AAS Projection Gateway**, the **Smart Manufacturing / Node-RED Configuration Contract**, and the **Industrial Lakehouse Machine Learning Pipelines**.

---

## 1. AAS Projection Gateway (`aas-projection-gateway`)

### 1.1. Architectural Purpose
A complete industrial plant definition contains dozens of machines, hundreds of sensors/actuators, and multiple submodels. Writing these directly to BaSyx via synchronous frontend HTTP calls resulted in browser timeouts, partial failures, and orphaned shells. 

The **AAS Projection Gateway** (`port 5010`) acts as an asynchronous transactional projection engine between the web application and the BaSyx AAS Environment.

```mermaid
stateDiagram-v2
    [*] --> PENDING: Job Created
    PENDING --> TASKS_CREATED: Plan Fragmented into Tasks
    TASKS_CREATED --> PROJECTING: Worker Starts Execution
    PROJECTING --> COMPLETED: All Tasks Succeeded
    PROJECTING --> FAILED_PROJECTION: Task Exceeded Retries
    PENDING --> FAILED_PLAN: Invalid Topology Payload
    PROJECTING --> CANCELLED: Operator Cancelled
```

### 1.2. Job Lifecycle & Save Locks
- **Save Lock Invariant:** When a job is active (`PENDING`, `TASKS_CREATED`, `PROJECTING`), the gateway acquires a lock on the key `lockKey = "${tenantId}:${vcppsId}"`.
- **Concurrency Guard:** Any subsequent save request for the same plant while a lock is held is rejected with `409 Conflict`.
- **Terminal States:** Locks are released only when the job reaches `COMPLETED`, `FAILED_*`, or `CANCELLED`.
- **UI Progress Reporting:** The dashboard polls `GET /jobs/:id` which returns `totalTasks`, `completedTasks`, `tasksInDb`, and `fragmentsInDb` for visual progress tracking.

### 1.3. Task Decomposition and Self-Healing
The gateway breaks a plant definition into atomic projection tasks:
1. **Shell Upsert:** Registers the primary `SimulationAAS` digital twin shell in the AAS Registry and Environment.
2. **Submodel Upsert:** Registers Machinery, ProcessArea, PLC, Sensors, Actuators, and Document submodels.
3. **Element Upsert:** Populates the hierarchical DotAAS tree (`P# -> M# -> S#/A#`).
4. **Self-Healing Fallback:** If BaSyx returns `404 ElementDoesNotExistException`, the worker does not crash; it automatically executes a fallback `POST` to create the missing parent collection before retrying the element upsert.

### 1.4. Retention and Cleanup Policy
- When a simulation is deleted in the dashboard, `gatewayJobPurgeService.purgeGatewayJobsForRefs` immediately purges all linked records in `aas_gateway_jobs`, `aas_gateway_fragments`, and `aas_gateway_tasks`.
- Terminal jobs older than 30 days are purged by platform maintenance crons. Master API keys (`aas_gateway_api_keys`) are permanent and never deleted.

---

## 2. Smart Manufacturing / Node-RED Configuration Contract

> **CRITICAL DEVELOPER & AI RULE:**  
> When generating or editing PLC Logic, rules, or behavior profiles, developers and automated agents must adhere **strictly** to the field lookup rules below. Mismatched field keys will cause the simulation to execute without errors while silently failing to trigger rule actions.

### 2.1. Exact Identity Lookup Rules

Sensor states in the Node-RED runtime engine are keyed as:
$$\text{sensorStates}[\text{processArea}.\mathbf{id}][\text{machine}.\mathbf{name}][\text{sensor}.\mathbf{name}\text{ or }\mathbf{id}]$$

| Payload Field | Required Value | Evaluation Behavior | Common Failure Mode |
|---|---|---|---|
| `condition.processArea` | Process Area **`id`** (e.g. `"P1"`) | Evaluated via `sensorStates[cond.processArea]`. | Using the PA display name (e.g. `"Bottling Area"`) causes `undefined` lookup. |
| `action.processArea` | Process Area **`id`** (e.g. `"P1"`) | Matches PA array entry by `id`. | Using the PA name fails lookup. |
| `condition.machine` | Machine **`name`** (e.g. `"Liquid Filler"`) | Match condition is `m.name === action.machine`. | **Using machine ID (`"M1"`) fails.** Must use name. |
| `action.machine` | Machine **`name`** (e.g. `"Liquid Filler"`) | Match condition is `m.name === action.machine`. | **Using machine ID (`"M1"`) fails.** Must use name. |
| `condition.sensor` | Sensor **`name`** (e.g. `"FlowRate"`) | Lookup checks `s.name || s.id`. | Inventing non-catalog names. |
| `action.actuator` | Actuator **`name`** (e.g. `"ValvePump"`) | Lookup checks `a.name || a.id`. | Inventing non-catalog names. |
| `rule.sku` | SKU **`id`** (e.g. `"SKU1"`) | Used by `material-flow.js` for throughput thresholds. | Omitting breaks SKU switching. |

### 2.2. PLC Rule Schema Example
```json
{
  "ruleId": "RULE_P1_M1_01",
  "name": "High Pressure Emergency Valve Relief",
  "sku": "SKU1",
  "plc": "PLC1",
  "condition": {
    "processArea": "P1",
    "machine": "Liquid Filler",
    "sensor": "PressureSensor",
    "operator": ">",
    "threshold": 85.5
  },
  "action": {
    "processArea": "P1",
    "machine": "Liquid Filler",
    "actuator": "ReliefValve",
    "command": "OPEN",
    "value": 1.0
  }
}
```

### 2.3. Material Flow & SKU Switching
- **Switching Modes:**
  - `"daily"`: Simulates daily batch targets (`dailyVolume`, `dailyMinimumVolume`). Node-RED shifts SKU when `dailyTarget` is satisfied.
  - `"total"`: Runs until cumulative simulation target volume (`volume`, `minimumSimulationVolume`) is met.
- **WIP Bins:** Discrete units move between machines according to `inputSources` and `outputDestinations`. If a downstream machine's `wipBinCapacity` is reached, upstream machines throttle production (backpressure simulation).

---

## 3. Industrial Lakehouse & Live Modeling Pipeline

```mermaid
flowchart LR
    subgraph Ingestion["Ingestion Layer"]
        Timescale["TimescaleDB (Hypertable)"]
        Mongo["MongoDB (vCPPS Docs)"]
    end

    subgraph SparkJob["Spark Lakehouse Pipeline"]
        Bronze["Bronze Layer (Parquet)\nRaw Telemetry + Lineage"]
        Silver["Silver Layer (Parquet)\nResampled Aggregates & Wide Features"]
        Gold["Gold Layer (Parquet)\nModel-Ready Features + DQI"]
    end

    subgraph Models["Live Model Training"]
        Anomaly["Anomaly Detection\nIsolation Forest"]
        Forecast["Throughput Forecast\nLightGBM / Regressors"]
        PdM["Predictive Maintenance\nInterruption Risk Model"]
    end

    subgraph Serving["Runtime Inference"]
        FastApi["FastAPI Backend (:8000)\nInference-Only Engine"]
        DashboardUi["Intelligence Vue Dashboard"]
    end

    Timescale --> Bronze
    Mongo --> Bronze
    Bronze --> Silver
    Silver --> Gold

    Gold --> Anomaly
    Gold --> Forecast
    Silver --> PdM

    Anomaly --> FastApi
    Forecast --> FastApi
    PdM --> FastApi
    FastApi --> DashboardUi
```

### 3.1. Lakehouse Layer Semantics
1. **Bronze (`pipelines/bronze-materializer/`):**
   - Ingests raw sensor readings from TimescaleDB/InfluxDB and plant topology from MongoDB.
   - Normalizes column names into a uniform format (`time`, `pa`, `machine`, `sensor`, `value`, `activeSku`, `vcppsId`).
   - Appends ingestion watermarks (`_watermarks.json`) and run manifests (`job_metadata/run_id=.../manifest.json`).
2. **Silver:**
   - Cleans anomalous dropouts and resamples raw asynchronous readings onto uniform time-grids.
   - Generates both **Silver Long** (statistical summaries per sensor window) and **Silver Wide** (multivariate sensor matrices aligned by timestamp).
3. **Gold:**
   - Creates model-ready training matrices including Data Quality Indicators (DQI), operating regime flags, rolling means, volatility metrics, and trend features.

### 3.2. Model Lifecycle & Serving Policy
- **Inference-Only Runtime:** The operational backend (`backend/app/` serving `GET /api/dashboard`) is strictly **inference-only**. It scores incoming telemetry against pre-trained model artifacts (`models/live/`). If a model artifact is missing, it returns deterministic heuristics rather than blocking the user request to train on-the-fly.
- **Governed Retraining:** Model retraining runs asynchronously via governed batch scripts (`pipelines/live-modeling/retrain_live_models.py`) triggered by MLOps scheduled jobs or platform admin actions.
