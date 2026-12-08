# API & Interface Contracts

This document specifies the core API surfaces across the TAAIB-vCPPS platform, detailing endpoint paths, request/response schemas, authentication mechanisms, and data contracts.

---

## 1. External Partner Integration API (`vcpps-api`)

- **Base URL:** `https://api.tiemac.com`
- **Interactive Documentation:** `https://api.tiemac.com/api-docs`
- **Authentication:** Header `X-API-Key: <YOUR_API_KEY>` (All endpoints return `401 Unauthorized` if omitted or invalid).

```mermaid
sequenceDiagram
    participant Partner as External Partner / Georgia Tech
    participant Gateway as vcpps-api (:5000)
    participant Mongo as MongoDB (vcpps)
    participant BaSyx as BaSyx AAS Environment

    Partner->>Gateway: POST /vcpps/:id/documents/upload (X-API-Key, multipart)
    Gateway->>Mongo: Lookup vcpps & decode machinarySMID
    Gateway->>BaSyx: PUT /submodels/{id}/submodel-elements/{idShort} (File)
    Gateway->>BaSyx: PUT /submodels/{id}/submodel-elements/{idShort}/attachment (Binary)
    Gateway->>BaSyx: PUT /submodels/{id}/submodel-elements/{idShort}_Meta (SMC)
    Gateway-->>Partner: 200 OK { success: true, message: "..." }
```

### 1.1. Discovery & Context Endpoints

#### `GET /user-context` (Aliases: `/users`, `/tenant-context`)
Returns tenant and user scopes accessible by the provided API key.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "user": {
      "userId": "66e2c3a1...",
      "username": "research_operator",
      "companyId": "66e2c01b..."
    },
    "companies": [
      {
        "companyId": "66e2c01b...",
        "companyName": "Acme Manufacturing",
        "subscriptionStatus": "active"
      }
    ]
  }
  ```

#### `GET /vcpps-list`
Lists all plant simulations for the authorized company.
- **Query Params:** `?companyId={id}` (optional)
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "count": 2,
    "data": [
      {
        "vcppsId": "6701a4e2...",
        "processName": "Automated Beverage Bottling",
        "status": "running",
        "createdAt": "2026-10-01T12:00:00.000Z"
      }
    ]
  }
  ```

#### `GET /vcpps-status/:vcppsId`
Retrieves live execution and AI closed-loop control status.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "vcppsId": "6701a4e2...",
    "status": "running",
    "aiControl": false,
    "activeSku": "SKU1",
    "updatedAt": "2026-10-11T17:30:00.000Z"
  }
  ```

#### `PATCH /vcpps/:vcppsId`
Controls simulation runtime state or engages AI control.
- **Request Body:**
  ```json
  {
    "status": "stopped",       // "running" | "stopped"
    "aiControl": true         // boolean
  }
  ```

---

### 1.2. Engineering Document Hub Endpoints

The Document Hub allows external partners and automated pipelines to upload and retrieve engineering manuals, technical drawings, and BOM files stored directly inside BaSyx Asset Administration Shells.

#### Supported Document Types (`docType`)
Every upload must supply a valid `docType` from this strict enumeration:

| `docType` Value | Target BaSyx Submodel | BaSyx Element `idShort` | Scope / Notes |
|---|---|---|---|
| `OperatingManual` | `HandoverDocumentation` | `OperatingManual` | Machinery or Process Area |
| `SafetyDataSheet` | `HandoverDocumentation` | `SafetyDataSheet` | Machinery or Process Area |
| `Certifications` | `HandoverDocumentation` | `Certifications` | Machinery or Process Area |
| `Drawings` | `HandoverDocumentation` | `Drawings` | CAD / Mechanical Schematics |
| `SOP` | `HandoverDocumentation` | `SOP` | Standard Operating Procedure |
| `VendorManual` | `HandoverDocumentation` | `VendorManual` | OEM Vendor Manual |
| `Other` | `HandoverDocumentation` | `Other` | General Handover Document |
| `MaintenanceDoc` | `Maintenance` | `MaintenanceDoc` | Preventative/Corrective Guide |
| `BOMSourceFile` | `BOM_{skuId}` | `SourceFile` | Bill of Materials (Note: `SourceFile` in BaSyx) |

> **Single-Slot Overwrite Rule:**  
> Each `idShort` slot is unique per submodel. Uploading a document with an existing `docType` replaces both the attachment bytes and its companion `{idShort}_Meta` metadata. This ensures digital twins always present the current valid revision.

#### `POST /vcpps/:vcppsId/documents/upload`
Uploads a document file and metadata.
- **Content-Type:** `multipart/form-data`
- **Form Fields:**
  - `file`: Binary file (PDF, DWG, XLSX, etc.)
  - `docType`: One of the 9 enum values above (Required).
  - `target`: `"machinery"` (default) or `"process-area"` (Required if docType is Handover doc).
  - `skuId`: Target SKU (Required for `BOMSourceFile` if simulation has multiple SKUs).
  - `docTitle`: Human-friendly title.
  - `docVersion`: Version tag (e.g. `"v2.1"`).
  - `effectiveDate`: ISO date string.
  - `vendor`: Equipment vendor name.
  - `description`: Text summary.
  - `tags`: Comma-separated tags.
  - `uploadedBy`: Uploader name/email.
- **BOM Resolution Behavior:**
  - If `docType === "BOMSourceFile"` and `skuId` is omitted:
    - If the plant has exactly **one** SKU, the API auto-selects it.
    - If the plant has **multiple** SKUs, returns `400 Bad Request` with `availableSkuIds: ["SKU1", "SKU2"]`.
- **Self-Healing Submodel Logic:**
  - If BaSyx returns `404 Not Found` for the target submodel, the gateway automatically registers the missing submodel shell and retries the file upsert.

#### `GET /vcpps/:vcppsId/documents`
Lists all documents attached across all submodels (Machinery, Process Area, Maintenance, and all BOMs) for a given simulation.
- **Response `200 OK`:**
  ```json
  {
    "success": true,
    "availableSkuIds": ["SKU1", "SKU2"],
    "documents": [
      {
        "submodel": "machinery",
        "submodelId": "https://tiemaccorporation.com/ids/Submodel/HandoverDocumentation_...",
        "idShort": "OperatingManual",
        "fileName": "filler_manual_v2.pdf",
        "contentType": "application/pdf",
        "metadata": {
          "docTitle": "Liquid Filler Operating Manual",
          "docVersion": "v2.1",
          "effectiveDate": "2026-01-15",
          "vendor": "Krones AG"
        }
      }
    ]
  }
  ```

#### `GET /vcpps/:vcppsId/documents/:submodel/:idShort/download`
Streams the binary document attachment.
- **URL Parameters:**
  - `submodel`: `"machinery"` | `"process-area"` | `"maintenance"` | `"bom"` | `"bom-{skuId}"`
  - `idShort`: The BaSyx element ID (e.g., `OperatingManual`, `SourceFile`, `MaintenanceDoc`)
- **Query Params:** `?skuId={id}` (only required if submodel is `"bom"` instead of `"bom-{skuId}"`)
- **Headers Returned:**
  - `Content-Disposition: attachment; filename="{cleanFilename}"`
  - `Content-Type`: Proxied or sniffed (if BaSyx returns `application/json` but payload begins with `%PDF` magic bytes, correctly overridden to `application/pdf`).

---

### 1.3. PLC Logic & Behavior Profile Endpoints

- `GET /vcpps/:vcppsId/plc-rules/catalog` — Returns available PAs, machines, sensors, and actuators for rule construction.
- `GET /vcpps/:vcppsId/plc-rules` — Returns active PLC IF/THEN rules.
- `PATCH /vcpps/:vcppsId/plc-rules/:ruleId` — Updates condition parameters, thresholds, or action targets.
- `GET /vcpps/:vcppsId/bp` & `PATCH /vcpps/:vcppsId/bp/:sku/:processAreaId/:machineId` — Reads/updates machine behavior profiles.
- `GET /vcpps/:vcppsId/ambp` & `PATCH ...` — Reads/updates Advanced Machine Behavior Profiles (degradation rates, failure thresholds).

---

## 2. Dashboard Internal Backend API (`dashboard/server`)

- **Base URL:** `https://client.tiemac.com/api`
- **Authentication:** Keycloak Bearer JWT (`Authorization: Bearer <access_token>`).

### 2.1. Server-Side Paged Simulations

#### `POST /api/getsimulations-paged`
Provides high-performance pagination and search for the tenant dashboard.
- **Request Body:**
  ```json
  {
    "companyID": "66e2c01b...",
    "page": 1,
    "pageSize": 10,
    "search": "Beverage",
    "status": "running"
  }
  ```
- **Response `200 OK`:**
  ```json
  {
    "page": 1,
    "pageSize": 10,
    "total": 42,
    "totalPages": 5,
    "simulations": [
      {
        "_id": "6701a4e2...",
        "simulationName": "Automated Beverage Bottling",
        "status": "running",
        "createdAt": "2026-10-01T12:00:00.000Z"
      }
    ]
  }
  ```

#### `POST /api/getsimulationdrafts-paged`
Retrieves paginated drafts with identical request/response semantics.

### 2.2. Simulation Lifecycle Actions

- `POST /api/savesimulation` — Commits plant simulation to MongoDB `SimulationHistory` and initializes runtime document `Vcpps`.
- `POST /api/deletesimulation` — Deletes plant record and purges linked `aas_gateway_*` projection tasks.
- `POST /api/uploaddocument` — Internal multipart upload proxying documents to BaSyx using Keycloak user context.

---

## 3. Node-RED PLC Automation Runtime

- **Base URL:** `https://nodered.tiemac.com`
- **Access Routing:**
  - Flow canvas (`/`): Restricted to Keycloak role `platform_super_admin` via OAuth2.
  - Tenant UIBUILDER apps (`/preprocessing`, `/dashboard`, `/plc-logic`): Directly proxied via Nginx.

### `POST /start-simulation`
Triggers simulated physical process execution in the Node-RED runtime engine.
- **Request Body:** Full `Vcpps.payload` document containing plant topology, active SKU targets, and configured PLC rules.
- **Response `200 OK`:** `{ "status": "started", "vcppsId": "..." }`

---

## 4. Distributed Spark & Mistral LLM API (`spark-api`)

- **Base URL:** `https://llm-api.tiemac.com`
- **Authentication:** `Authorization: Bearer <LLM_API_KEY>`

### `POST /v1/chat/completions`
Dispatches distributed prompt jobs across Apache Spark executors.
- **Request Body:**
  ```json
  {
    "messages": [
      { "role": "system", "content": "You are an industrial plant engineer." },
      { "role": "user", "content": "Analyze temperature variance on P1 Filler." }
    ],
    "temperature": 0.2
  }
  ```
- **Response `200 OK`:**
  ```json
  {
    "result": "Based on the sensor telemetry in Process Area P1...",
    "model": "mistral-7b-instruct-q4",
    "executionTimeMs": 1420
  }
  ```

---

## 5. Five-Source Adapter Workbench & Intelligence Layer APIs

**Aligned with the 23 October 2026 plan (Word v5), updated 24 October.** The target workbench covers AAS, Telemetry, Descriptive AI + GRASP, RAG Documents and ERP. Detailed payloads, gap codes, implementation status and legacy compatibility are maintained in [Track 1 API contracts](rag-track1/api.md); that specification takes precedence for this component.

The gateway exposes `/intelligence/rag/workbench/*` through the existing ws-b host boundary (`/rag/workbench/*`, :8001). The tenant/actor come from the existing trusted platform session and the selected vCPPS/modeling scope from Guided Workflow Steps 1-7. Server-side membership authorization is required; a browser-supplied actor or `X-TAAIB-Tenant-ID` is not authorization. Incomplete workflow blocks execution. U-01b/B-02/DEP-01 still need to close the baseline context, stub and production-configuration gaps.

### 5.1. Status and source readiness

`GET /intelligence/rag/workbench/status` reports the actual release, ports, adapters and audit store, without secrets. Registration alone does not prove a live source is ready. MVP replay requires MongoDB, not an in-memory store.

`GET /intelligence/rag/workbench/sources/health` reports actual A/T/D/R/E readiness within the authorized context. T-01 and D-01 use the selected workflow's telemetry/model/GRASP outputs; E-01/E-02 require a valid ERP deployment binding and handshake. Unbound, stale, blocked, unavailable and no-data sources remain visible; they do not fall back to demo evidence.

### 5.2. Source planning

`POST /intelligence/rag/workbench/query/plan` returns reason-coded decisions for all five sources without retrieving source evidence or invoking an LLM. ORC-01 initially binds ws-d `/rag/plan`; B-02 re-points to the existing Director agreed in IR-01. W-05 records the baseline shapes before wrappers are changed.

### 5.3. Query execution and replay

`POST /intelligence/rag/workbench/query/execute` validates identity/scope and runs the existing seven-module path selected in IR-01. Existing Helpers obtain scoped evidence, Buckets retains handles, Booster builds a bounded packet, Enforcement checks evidence/citations, and StoryGame handles clarification and answer composition. Seed development stubs and its independent execution service are not the live target. No evidence means no LLM call; generation failure yields labelled extractive evidence.

`GET /intelligence/rag/workbench/evidence/{correlation_id}` returns the stored question/context/plan/trace/evidence/policy/gaps/answer/version record. Authorization uses the record's stored tenant/vCPPS, regardless of request query parameters. Replay never regenerates an answer; cross-tenant access returns 403.

### 5.4. Documents and legacy compatibility

Planned U-02 document status/file routes are `/intelligence/rag/documents` and `/intelligence/rag/documents/{doc_id}/file`, with host authorization and page-linked citations. DOC-01 fixture sync/status and DOC-02 local embeddings exist on the platform branch; DOC-04 live source and standalone approval/retirement remain planned. The ingestion CLI is internal and introduces no public upload endpoint.

DOC-03 replaces the mock repository behind the existing retrieval interface so Workbench, `/intelligence/rag/query` and GenAI Assistant share documents. Legacy camelCase contracts remain compatible; L-01 adds authorization and maps `plantId` to `vcpps_id` before deployment. Compare both `/rag/query` and `/agentic/*` against W-05 golden responses.

### 5.5. ERP and internal boundaries

ERP is MVP work under E-01/E-02, contract 1.1 / ERP 8.5.2. Credentials and vCPPS-to-`deploymentCode` mappings stay server-side. Preserve allowed-resource policy, freshness, realityClass, provenance and correlation-linked `rag-audit`; do not query ERP SQL or expose protected payloads. Simulator evidence is explicitly labelled until Q-07 and does not prove live acceptance.

Proposed internal `/rag/search`, `/rag/cards` and module wrappers are documented in the Track 1 contract. Exact seven-module callables/transport await IR-01; they remain private and must not be added to the public gateway. DEP-01 updates root compose and explicitly enables/checks host identity, context authorization and TLS verification.
