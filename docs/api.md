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

The Five-Source Adapter Workbench standardizes multi-source context, source planning, evidence normalization, policy enforcement, and audit replay across the platform's five operational planes: **A** (AAS), **T** (Telemetry), **D** (Descriptive AI + GRASP), **R** (RAG Documents), and **E** (ERP APIs).

- **Public Reverse-Proxy Ingress:** `https://intelligence.tiemac.com/intelligence/rag/workbench/*`
- **Internal Host Service:** `ws-b` (`services/ws-b-knowledge-rag` on port 8001, mounted under `/rag/workbench/*`)
- **Authentication:** Gateway OIDC session or trusted headers (`X-Forwarded-User`, `X-Forwarded-Groups`, `X-TAAIB-Tenant-ID`, `X-TAAIB-User-ID`).

### 5.1. `GET /intelligence/rag/workbench/status`
Returns deployment status, release version, and bound adapter capabilities without revealing secrets.
- **Response `200 OK`:**
  ```json
  {
    "release_version": "seed-v1.0.0",
    "service_name": "taaib-five-source-workbench",
    "adapters_bound": ["A", "T", "D", "R", "E"],
    "director_bound": true,
    "identity_bound": true,
    "context_authorizer_bound": true,
    "audit_store": "InMemoryAuditStore"
  }
  ```

### 5.2. `GET /intelligence/rag/workbench/sources/health`
Checks the readiness and operational availability of all five source adapters for the authorized tenant and vCPPS context.
- **Query Parameters:** `tenant_id={tenantId}&vcpps_id={vcppsId}` (mandatory)
- **Response `200 OK`:**
  ```json
  [
    {
      "source": "A",
      "available": true,
      "eligible": "eligible",
      "configured": true,
      "lifecycle_state": "ready",
      "capabilities": ["resolve_asset", "describe_context"],
      "health_message": "AAS source adapter healthy",
      "checked_at": "2026-10-15T05:00:00Z"
    },
    {
      "source": "R",
      "available": true,
      "eligible": "eligible",
      "configured": true,
      "lifecycle_state": "ready",
      "capabilities": ["search", "get_card"]
    },
    {
      "source": "T",
      "available": false,
      "eligible": "eligible",
      "configured": false,
      "lifecycle_state": "unavailable",
      "health_message": "Source adapter has no deployed binding yet"
    }
  ]
  ```

### 5.3. `POST /intelligence/rag/workbench/query/plan`
Generates a deterministic, reason-coded source plan without executing source queries or calling the LLM.
- **Request Body:**
  ```json
  {
    "question": "What is the procedure in the pump manual?",
    "context": {
      "tenant_id": "tenant-A",
      "vcpps_id": "vcpps-01"
    }
  }
  ```
- **Response `200 OK`:**
  ```json
  {
    "plan": {
      "intent_class": "manual_lookup",
      "confidence": 1.0,
      "plan_version": "ws-d-v1",
      "decisions": [
        { "source": "A", "selected": true, "reason_code": "CONTEXT_SPINE_REQUIRED", "state": "ready" },
        { "source": "T", "selected": false, "reason_code": "NO_LIVE_STATE_INTENT", "state": "skipped" },
        { "source": "D", "selected": false, "reason_code": "NO_ANALYTICS_INTENT", "state": "skipped" },
        { "source": "R", "selected": true, "reason_code": "DOCUMENT_EVIDENCE_REQUIRED", "state": "ready" },
        { "source": "E", "selected": false, "reason_code": "NO_BUSINESS_INTENT", "state": "skipped" }
      ]
    }
  }
  ```

### 5.4. `POST /intelligence/rag/workbench/query/execute`
Executes source orchestration: validates tenant context, executes source plan, normalizes evidence envelopes, applies field redaction / freshness policies, evaluates sufficiency, composes answer with citations, and commits transaction to the audit replay store.
- **Request Body:**
  ```json
  {
    "question": "What is the operating procedure for pump shutdown?",
    "context": {
      "tenant_id": "tenant-A",
      "vcpps_id": "vcpps-01"
    },
    "requested_mode": "operator"
  }
  ```
- **Response `200 OK`:**
  ```json
  {
    "correlation_id": "corr-8fa1240d-715a-433e-8631-541c13ee9dd8",
    "request_id": "req-18237190",
    "context": { "tenant_id": "tenant-A", "vcpps_id": "vcpps-01" },
    "plan": { "intent_class": "manual_lookup", "decisions": [...] },
    "trace": [...],
    "evidence": [...],
    "policy_decisions": [],
    "gaps": [],
    "sufficiency": "sufficient",
    "answer": {
      "text": "Before initiating shutdown, depressurize line 1 and follow steps outlined in ... [1]",
      "cited_evidence_ids": ["ev-98124"],
      "uncertainty": null
    }
  }
  ```

### 5.5. `GET /intelligence/rag/workbench/evidence/{correlation_id}`
Retrieves a full historical replay bundle using its unique correlation ID.
- **Query Parameters:** `tenant_id={tenantId}&vcpps_id={vcppsId}` (mandatory server-side authorization check)
- **Response `200 OK`:** Complete JSON replay bundle (question, context, plan, trace, evidence, gaps, sufficiency, and answer).

### 5.6. Internal Director Planning Endpoint (`ws-d:9000`)
- **Path:** `POST /rag/plan` (internal Docker network only)
- **Request Body:** `{ "query": "string", "user_context": { ... } }`
- **Response `200 OK`:** SourcePlan dictionary containing `intent_class`, `plan_version`, and `decisions` for sources A, T, D, R, and E.

