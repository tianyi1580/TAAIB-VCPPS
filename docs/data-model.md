# Data Model & Storage Contracts

This document specifies the persistent data stores, database entities, schema constraints, deterministic identifier schemes, and Asset Administration Shell (AAS) digital twin representations across TAAIB-vCPPS.

---

## 1. Storage Architecture Overview

The platform uses a polyglot storage architecture:

| Storage Engine | Instance / DB | Primary Purpose | Lifecycle / Policy |
|---|---|---|---|
| **MongoDB 7.0** | `mongodb://.../vcpps` | Application entities, user profiles, plant topology metadata, simulation definitions, and AAS Projection Gateway tasks. | Persistent source of truth. |
| **TimescaleDB** | `taaib_telemetry` (Port 6543) | Primary industrial sensor and actuator time-series telemetry; SQL analytical backend for Grafana. | Hypertables partitioned by time; multi-tenant schemas. |
| **InfluxDB 2.x** | `basyx` & tenant buckets | Parallel/legacy time-series telemetry stream via Node-RED dual-write. | Co-exists with Timescale during phased transition. |
| **Lakehouse (Parquet)** | File / Object storage | Partitioned Bronze/Silver/Gold datasets for ML training and offline analytical pipelines. | Immutable run manifests and partitioned Parquet files. |
| **Eclipse BaSyx** | AAS Environment (MongoDB backed) | RAMI 4.0 compliant Digital Twin shells, submodels, element hierarchies, and binary attachments. | Synchronized with plant definitions. |

---

## 2. MongoDB Document Schemas (`vcpps` Database)

### 2.1. `SimulationHistory`
The master record defining a plant simulation configuration, created when a user builds or imports a simulation in the dashboard.

```typescript
interface SimulationHistory {
  _id: ObjectId;
  simulationName: string;            // Human-readable process name
  companyID: string;                 // Tenant identifier (e.g., "66e2c3a1...")
  userId: string;                    // Keycloak user subject ID
  userName: string;                  // Creator username
  status: "draft" | "running" | "stopped" | "failed";
  
  // Deterministic BaSyx Submodel Identifiers (Base64URL encoded)
  simulationSMID: string;            // Decodes to: https://tiemaccorporation.com/ids/AAS/SimulationAAS_{companyId}_{simName}
  machinarySMID: string;             // Decodes to: https://tiemaccorporation.com/ids/Submodel/Machinery_{companyId}_{simName}
  processAreaSMID: string;          // Decodes to: https://tiemaccorporation.com/ids/Submodel/ProcessArea_{companyId}_{simName}
  plcSMID: string;                   // Decodes to: https://tiemaccorporation.com/ids/Submodel/PLC_{companyId}_{simName}
  sensorSMID: string;                // Decodes to: https://tiemaccorporation.com/ids/Submodel/Sensors_{companyId}_{simName}
  actuatorSMID: string;              // Decodes to: https://tiemaccorporation.com/ids/Submodel/Actuators_{companyId}_{simName}
  
  // Full plant configuration payload
  simulationData: {
    processAreas: ProcessAreaDefinition[];
    plcs: PlcDefinition[];
    skus: SkuDefinition[];
    skuProduction: Record<string, SkuProductionVolume>;
    skuSwitchingMode: "total" | "daily";
    communicationProtocol: string;
  };
  
  createdAt: Date;
  updatedAt: Date;
}
```

### 2.2. `Vcpps`
Represents the live runtime state of a vCPPS plant actively simulated or consumed by Node-RED and external APIs.

```typescript
interface Vcpps {
  _id: ObjectId;
  topic: string;                     // e.g. "vcpps/state"
  payload: {
    vcppsId: string;                 // Matches SimulationHistory ID
    status: "running" | "stopped";   // Master runtime execution toggle
    aiControl?: boolean;             // Whether AI closed-loop control is engaged
    
    // Plant hierarchy mirror
    data: {
      processAreas: Record<string, ProcessAreaRuntime[]>; // Keyed by SKUn (e.g. "SKU1")
      plcs: PlcDefinition[];
      communicationProtocol: string;
    };
    
    // Configured PLC rules
    plcLogic: PlcRule[];
    
    // Submodel ID references
    simulationSMID: string;
    machinarySMID: string;
    processAreaSMID: string;
  };
  updatedAt: Date;
}
```

### 2.3. Multi-Tenant Account Schemas

- **`Companies`:**
  ```typescript
  interface Company {
    _id: ObjectId;
    companyName: string;
    domain: string;
    subscriptionStatus: "active" | "trial" | "suspended" | "expired";
    trialEndsAt: Date;
    grafanaOrgId: number;           // Tenant's isolated Grafana Organization ID
    timescaleSchema: string;        // e.g. "taaib_tenant_3a8f10bc"
  }
  ```
- **`Users`:**
  ```typescript
  interface User {
    _id: ObjectId;
    keycloakId: string;              // Subject UUID in Keycloak
    email: string;
    companyID: string;
    role: "platform_super_admin" | "company_admin" | "operator" | "viewer";
    status: "active" | "inactive";
  }
  ```

### 2.4. AAS Projection Gateway Collections

- **`aas_gateway_jobs`:**
  ```typescript
  interface GatewayJob {
    _id: string;                     // UUID
    tenantId: string;
    vcppsId: string;
    status: "PENDING" | "TASKS_CREATED" | "PROJECTING" | "COMPLETED" | "FAILED_PLAN" | "FAILED_PROJECTION" | "CANCELLED";
    totalTasks: number;
    completedTasks: number;
    failedTasks: number;
    lockKey: string;                 // "tenantId:vcppsId" (unique active lock)
    createdAt: Date;
    completedAt?: Date;
  }
  ```
- **`aas_gateway_tasks`:**
  ```typescript
  interface GatewayTask {
    _id: string;                     // Composite: `${jobId}_${taskIndex}`
    jobId: string;
    targetType: "SHELL" | "SUBMODEL" | "ELEMENT";
    targetId: string;
    action: "PUT" | "POST" | "PATCH";
    basyxPath: string;
    status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";
    retryCount: number;
  }
  ```

---

## 3. TimescaleDB Telemetry Schema (`taaib_telemetry`)

### 3.1. Tenant Schema Isolation
To ensure hard tenant data isolation, TimescaleDB uses **schema-per-tenant**:
- Schema name pattern: `taaib_tenant_{8hex}` (e.g., `taaib_tenant_c47f91a2`).
- Generated deterministically from the tenant's MongoDB `companyID`.

### 3.2. Hypertable Definition (`sensor_telemetry`)

Within each tenant schema, telemetry is stored in the `sensor_telemetry` hypertable:

```sql
CREATE SCHEMA IF NOT EXISTS taaib_tenant_c47f91a2;

CREATE TABLE taaib_tenant_c47f91a2.sensor_telemetry (
    time          TIMESTAMPTZ NOT NULL,
    pa            TEXT NOT NULL,            -- Process Area ID (e.g., 'P1')
    machine       TEXT NOT NULL,            -- Machine ID (e.g., 'M1')
    machine_name  TEXT,                     -- Human-readable machine name (e.g., 'Liquid Filler')
    sensor        TEXT NOT NULL,            -- Sensor/Actuator ID or Name (e.g., 'S1', 'FlowRate')
    value         DOUBLE PRECISION NOT NULL,-- Measured numerical sensor/actuator state
    active_sku    TEXT,                     -- Currently manufactured SKU (e.g., 'SKU1')
    user_id       TEXT,                     -- Associated user/operator context
    vcpps_id      TEXT NOT NULL             -- Simulation/vCPPS identifier
);

-- Convert to Timescale hypertable chunked by 1-day intervals
SELECT create_hypertable('taaib_tenant_c47f91a2.sensor_telemetry', 'time', chunk_time_interval => INTERVAL '1 day');

-- Compound indexes for rapid analytical queries and Grafana panel filtering
CREATE INDEX idx_telemetry_query ON taaib_tenant_c47f91a2.sensor_telemetry (vcpps_id, pa, machine, sensor, time DESC);
```

---

## 4. Lakehouse Data Contract (Bronze / Silver / Gold Parquet)

The analytical data lakehouse is partitioned under `backend/runtime_data/lakehouse/`:

```
lakehouse/
├── bronze/tenant_id={id}/vcpps_id={id}/stream_id={id}/date={YYYY-MM-DD}/part-*.parquet
├── silver/tenant_id={id}/vcpps_id={id}/date={YYYY-MM-DD}/
│   ├── long/part-*.parquet
│   └── wide/part-*.parquet
├── gold/tenant_id={id}/vcpps_id={id}/part-*.parquet
└── job_metadata/run_id={run_id}/
    ├── manifest.json
    └── validation_report.json
```

### 4.1. Layer Data Contracts
- **Bronze (Raw Normalized):**
  - Columns: `time`, `pa`, `machine`, `machineName`, `sensor`, `value`, `activeSku`, `userId`, `vcppsId`, `_ingest_time`, `_source`.
  - Represents append-only raw readings with immutable provenance.
- **Silver (Resampled & Cleaned):**
  - **Silver Long:** Standardized uniform time-grid buckets (e.g., 1-second, 5-second) aggregated with `avg`, `min`, `max`, `stddev`.
  - **Silver Wide:** Pivoted matrix where columns represent individual sensors (`P1_M1_S1`, `P1_M2_S1`) synchronized along time index.
- **Gold (Model-Ready):**
  - Cleaned feature matrix enriched with Data Quality Indicators (DQI), operating regime flags, rolling statistical moments, and lagged predictors ready for Scikit-learn and PyTorch model ingestion.

---

## 5. Deterministic Asset Administration Shell (BaSyx) Model

> **Critical Implementation Constraint:**  
> External systems, AI agents, and internal microservices rely on **deterministic ID derivation**. Developers must never use random UUIDs for AAS Shells or Submodels.

### 5.1. ID Formulation Rule

All identifiers follow the canonical URI pattern:
$$\text{URI} = \text{https://tiemaccorporation.com/ids/}\{\text{Type}\}/\{\text{companyId}\}\_ \{\text{simName}\}$$

Where:
- `companyId`: Tenant ID string (from Keycloak / MongoDB Company).
- `simName`: Sanitized process name: `processName.toLowerCase().replace(/[^a-z0-9]/g, '_')`.

### 5.2. Core Shell & Submodel Identifiers

| AAS Object | Type in URI | Full Identifier Format |
|---|---|---|
| **Simulation AAS Shell** | `AAS` | `https://tiemaccorporation.com/ids/AAS/SimulationAAS_{companyId}_{simName}` |
| **Machinery Submodel** | `Submodel` | `https://tiemaccorporation.com/ids/Submodel/Machinery_{companyId}_{simName}` |
| **Process Area Submodel** | `Submodel` | `https://tiemaccorporation.com/ids/Submodel/ProcessArea_{companyId}_{simName}` |
| **PLC Logic Submodel** | `Submodel` | `https://tiemaccorporation.com/ids/Submodel/PLC_{companyId}_{simName}` |
| **Sensors Submodel** | `Submodel` | `https://tiemaccorporation.com/ids/Submodel/Sensors_{companyId}_{simName}` |
| **Actuators Submodel** | `Submodel` | `https://tiemaccorporation.com/ids/Submodel/Actuators_{companyId}_{simName}` |
| **Machinery Handover Docs** | `Submodel` | `https://tiemaccorporation.com/ids/Submodel/HandoverDocumentation_{companyId}_{simName}` |
| **Process Area Handover Docs**| `Submodel` | `https://tiemaccorporation.com/ids/Submodel/HandoverDocumentationPA_{companyId}_{simName}` |
| **Maintenance Submodel** | `Submodel` | `https://tiemaccorporation.com/ids/Submodel/Maintenance_{companyId}_{simName}` |
| **Bill of Materials (BOM)** | `Submodel` | `https://tiemaccorporation.com/ids/Submodel/BOM_{skuId}_{companyId}_{simName}` |

### 5.3. Base64URL Encoding for BaSyx REST Endpoints
When interacting with BaSyx HTTP APIs, submodel IDs must be encoded in Base64URL (no padding, `+` replaced with `-`, `/` replaced with `_`):
```javascript
function toBase64Url(id) {
  return Buffer.from(id, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
```

### 5.4. Suffix Extraction Algorithm
To look up document submodels from an active simulation without relying on local state, services extract the `{companyId}_{simName}` suffix from decoded `machinarySMID` or `simulationSMID`:

```javascript
function extractSuffixFromSMID(machinarySMID) {
  const MACHINERY_PREFIX = 'https://tiemaccorporation.com/ids/Submodel/Machinery_';
  const b64 = machinarySMID.replace(/-/g, '+').replace(/_/g, '/');
  const decoded = Buffer.from(b64, 'base64').toString('utf8');
  if (decoded.startsWith(MACHINERY_PREFIX)) {
    return decoded.slice(MACHINERY_PREFIX.length); // Yields '{companyId}_{simName}'
  }
  throw new Error('Invalid Machinery SMID format');
}
```

### 5.5. BaSyx Asset Hierarchy (Nested DotAAS Pattern)
Equipment elements inside Machinery/Sensors/Actuators submodels are organized in a strict 3-tier hierarchy:
$$\text{Process Area (P\#)} \longrightarrow \text{Machine (M\#)} \longrightarrow \text{Sensor (S\#) / Actuator (A\#)}$$

- **Node-RED Runtime Path:** `P1.M1.S1.SKU1.currentValue`
- **Companion Metadata Collection:** Every file element (e.g., `OperatingManual`) has a sibling SubmodelElementCollection named `{idShort}_Meta` storing doc title, version, effective date, vendor, tags, and uploader.
