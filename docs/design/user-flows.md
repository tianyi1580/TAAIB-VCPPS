# End-to-End User Workflows

This document outlines the core user interactions, system state transitions, and sequence diagrams across key operational workflows in TAAIB-vCPPS.

---

## 1. Tenant Onboarding & User Authentication Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as New Tenant / Operator
    participant Client as Dashboard Web Client
    participant Keycloak as Keycloak IAM
    participant Server as Dashboard Server
    participant Mongo as MongoDB (vcpps)
    participant Timescale as TimescaleDB

    User->>Client: Access https://client.tiemac.com
    Client->>Keycloak: Redirect to OIDC Login (TAAIBRealm)
    User->>Keycloak: Submit Credentials
    Keycloak-->>Client: Return Authorization Code & Tokens (JWT)
    
    Client->>Server: POST /api/verifyuser (Bearer JWT)
    Server->>Mongo: Find or create User & Company record
    alt First User for Tenant
        Server->>Timescale: Ensure schema taaib_tenant_{8hex} exists
        Server->>Mongo: Assign default trial plan (30 days)
    end
    Server-->>Client: Return user roles, companyID, companyName
    Client->>Client: Store company context in localStorage
    Client-->>User: Render Dashboard Home
```

---

## 2. Plant Simulation Creation & AAS Projection Flow

This workflow illustrates how a user creates an industrial digital twin, projects it asynchronously to BaSyx using the Projection Gateway, and initiates live Node-RED execution.

```mermaid
sequenceDiagram
    autonumber
    actor User as Plant Engineer
    participant Client as Dashboard Client
    participant Server as Dashboard Server
    participant Gateway as AAS Projection Gateway
    participant BaSyx as BaSyx AAS Environment
    participant NodeRed as Node-RED Runtime Engine

    User->>Client: Configure Plant (PAs, Machines, Sensors, PLC Rules)
    User->>Client: Click "Create & Start Simulation"
    
    Client->>Gateway: POST /jobs (Plant JSON topology, X-API-Key)
    Gateway-->>Client: 201 Created { jobId: "uuid", status: "PENDING" }
    
    loop Poll Projection Progress
        Client->>Gateway: GET /jobs/:jobId
        Gateway->>BaSyx: Upsert Shells, Submodels, and Element Hierarchies
        Gateway-->>Client: 200 OK { status: "PROJECTING", completedTasks: 18, totalTasks: 22 }
    end
    
    Gateway-->>Client: 200 OK { status: "COMPLETED" }
    
    Client->>NodeRed: POST /start-simulation (Full plant payload)
    NodeRed-->>Client: 200 OK { status: "started" }
    
    Client->>Server: POST /api/savesimulation (Record SimulationHistory)
    Server-->>Client: 200 OK
    
    Client-->>User: Open Node-RED Preprocessing tab & Redirect to Dashboard
```

---

## 3. Engineering Document Management Flow

Demonstrates uploading engineering manuals or BOM files and accessing them through either the Dashboard or the external partner API.

```mermaid
sequenceDiagram
    autonumber
    actor User as Maintenance Tech / Georgia Tech
    participant Gateway as External API / Dashboard Server
    participant Mongo as MongoDB (vcpps)
    participant BaSyx as BaSyx AAS Environment

    User->>Gateway: Upload File (docType, metadata, binary)
    Gateway->>Mongo: Find vCPPS & decode machinarySMID
    Gateway->>Gateway: Compute target submodel URI & idShort
    
    Gateway->>BaSyx: GET /submodels/{smId}/submodel-elements/{idShort}
    alt Element or Submodel Missing (404)
        Gateway->>BaSyx: POST /submodels (Self-heal: create submodel scaffold)
    end
    
    Gateway->>BaSyx: PUT /submodels/{smId}/submodel-elements/{idShort} (File element)
    Gateway->>BaSyx: PUT /submodels/{smId}/submodel-elements/{idShort}/attachment (Binary bytes)
    Gateway->>BaSyx: PUT /submodels/{smId}/submodel-elements/{idShort}_Meta (Metadata SMC)
    
    Gateway-->>User: 200 OK (Upload confirmed)
    
    Note over User,BaSyx: Subsequent Download Flow
    User->>Gateway: GET /vcpps/:id/documents/:submodel/:idShort/download
    Gateway->>BaSyx: Fetch attachment bytes
    Gateway->>Gateway: Sniff content-type (override to PDF if %PDF magic bytes found)
    Gateway-->>User: Binary Stream with Content-Disposition: attachment; filename="..."
```

---

## 4. Real-Time Telemetry & Monitoring Flow

Illustrates how simulated sensor events propagate from Node-RED to persistent stores and render on user dashboards.

```mermaid
sequenceDiagram
    autonumber
    participant NodeRed as Node-RED Simulation Loop
    participant Timescale as TimescaleDB (Host 6543)
    participant Influx as InfluxDB (Host 8086)
    participant Grafana as Grafana Telemetry Dashboard
    actor Operator as Plant Operator

    loop Every Simulation Cycle (e.g., 1000ms)
        NodeRed->>NodeRed: Calculate physics, sensor noise, material flow
        NodeRed->>Timescale: Dual-Write SQL INSERT into taaib_tenant_{8hex}.sensor_telemetry
        NodeRed->>Influx: Dual-Write Line Protocol to basyx bucket
    end

    Operator->>Grafana: Open Telemetry Dashboard (via client iframe)
    Grafana->>Grafana: Authenticate via Keycloak Auto-Login
    Grafana->>Timescale: Execute SQL queries filtering on vcpps_id and time window
    Timescale-->>Grafana: Return sensor aggregate time-series
    Grafana-->>Operator: Render real-time charts and gauge alerts
```

---

## 5. Subscription Expiry & Lifecycle Revocation Flow

Illustrates the protective pause and gate enforcement when a tenant's trial or billing period ends.

```mermaid
sequenceDiagram
    autonumber
    participant Cron as Lifecycle Cron Service
    participant Revoker as tenantAccessRevocationService
    participant Mongo as MongoDB
    participant Grafana as Grafana Admin API
    participant Edge as Intelligence Nginx Gateway
    actor Operator as Expired Tenant Operator

    Cron->>Revoker: Check expired subscriptions (trialEndsAt < NOW)
    Revoker->>Grafana: Remove tenant users from Grafana organization
    Revoker->>Mongo: Find all tenant simulations with status: "running"
    Revoker->>Mongo: Update status to "stopped" (Pause without deleting)
    Revoker->>Mongo: Update subscription status to "expired"
    
    Note over Operator,Edge: Operator Attempts to Access Intelligence URL
    Operator->>Edge: Access https://intelligence.tiemac.com
    Edge->>Server: auth_request GET /api/subscription/internal/edge-access
    Server-->>Edge: 403 Forbidden (Tenant subscription expired)
    Edge-->>Operator: Return 403 Forbidden Page
```
