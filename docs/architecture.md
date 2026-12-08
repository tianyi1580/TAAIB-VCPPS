# System Architecture

## 1. High-Level Overview

**TAAIB-vCPPS** (Trustworthy AI-driven Asset Administration Shell & Virtual Cyber-Physical Production System) is an enterprise industrial IoT and digital twin platform. It provides end-to-end digital plant modeling, real-time cyber-physical process simulation, standard-compliant Asset Administration Shells (RAMI 4.0 / Eclipse BaSyx), real-time sensor telemetry ingestion, and distributed AI analytics.

```mermaid
flowchart TB
    subgraph Clients["Clients & Edge Consumers"]
        Browser["Tenant Web Browser (Vue 3)"]
        Partner["Georgia Tech / External Integrators"]
    end

    subgraph WebVM["WebServer VM (.90)"]
        DashboardClient["dashboard/client (Port 3000)"]
        DashboardServer["dashboard/server (Port 4000)"]
        VcppsApi["vcpps-api (Port 5000)"]
        ProjectionGw["aas-projection-gateway (Port 5010)"]
        Keycloak["Keycloak IAM (Port 8080)"]
        AasEnv["BaSyx AAS Environment (Port 8081)"]
        AasReg["AAS & SM Registries (Ports 8082/8083)"]
        AasWebUi["BaSyx AAS Web UI (Port 3000)"]
        IntelGw["Intelligence Gateway & Services (Port 8000)"]
    end

    subgraph AppVM["Application VM (.82)"]
        NginxApp["NginxApp Reverse Proxy"]
        NodeRed["Node-RED PLC Engine (Port 1880)"]
        Mosquitto["Mosquitto MQTT Broker (Port 1883)"]
        Grafana["Grafana Telemetry UI (Port 3000)"]
        SparkMaster["Apache Spark Master (Port 7077/8080)"]
        SparkApi["Spark-API FastAPI (Port 8000)"]
        OAuthProxiesApp["OAuth2 Proxies (Node-RED, Grafana, LLM)"]
    end

    subgraph DbVM["Database VM (.83)"]
        Mongo["MongoDB 7.0 (vcpps, Port 27017)"]
        Timescale["TimescaleDB (taaib_telemetry, Port 6543)"]
        Influx["InfluxDB (Port 8086)"]
        SparkWorker["Spark Worker 1"]
        Mistral["Mistral LLM Service (llama.cpp)"]
    end

    Browser -->|HTTPS| DashboardClient
    Browser -->|OIDC / Auth| Keycloak
    Browser -->|Telemetry UI| Grafana
    Partner -->|HTTPS X-API-Key| VcppsApi

    DashboardClient -->|/api/*| DashboardServer
    DashboardServer --> Mongo
    DashboardServer -->|REST| ProjectionGw
    DashboardServer -->|REST /start-simulation| NodeRed

    VcppsApi --> Mongo
    VcppsApi -->|AAS REST| AasEnv
    ProjectionGw -->|AAS REST| AasEnv

    NodeRed -->|MQTT| Mosquitto
    NodeRed -->|Dual-Write Telemetry| Timescale
    NodeRed -->|Dual-Write Telemetry| Influx

    Grafana -->|SQL Queries| Timescale
    SparkApi -->|PySpark Jobs| SparkMaster
    SparkMaster --> SparkWorker
    SparkWorker --> Mistral
    IntelGw --> Timescale
```

---

## 2. Infrastructure & 3-Server Deployment Topology

Production runs across three isolated virtual machines connected over private and public IP routing:

| Host VM | Primary IP | Primary Function | Core Services Hosted |
|---|---|---|---|
| **Database Server** | `45.17.104.83` | Persistent State & Compute | `mongo`, `mongo-express`, `influxdb`, `timescaledb`, `spark-worker`, `mistral`, `nginxdb` |
| **Application Server** | `45.17.104.82` | Runtime Automation & Analytics | `nginxapp`, `mosquitto`, `grafana`, `streamsheets`, `nodered`, `spark-master`, `spark-api`, `oauth2-*` proxies |
| **Web / Control Server** | `45.17.104.90` | Ingress, UI, IAM, & Twin APIs | `keycloak`, `dashboard/client`, `dashboard/server`, `vcpps-api`, `aas-projection-gateway`, `aas-env`, `aas-registry`, `sm-registry`, `aas-web-ui`, `intelligence` |

### Docker Compose Profiles & Deployment Commands

Each VM executes Docker Compose using override files tailored to its operational role:

- **Database Server (.83):**
  ```bash
  docker compose -f docker-compose.yml -f overrides/database/docker-compose.override.yml up -d \
    mongo mongo-express influxdb oauth2-proxy oauth2-influxdb nginxdb spark-worker mistral
  ```
- **Application Server (.82):**
  ```bash
  docker compose -f docker-compose.yml -f overrides/application/docker-compose.override.yml up -d \
    nginxapp mosquitto grafana streamsheets nodered oauth2-nodered oauth2-streamsheets \
    spark-master spark-api oauth2-llm oauth2-spark-master
  ```
- **WebServer (.90):**
  ```bash
  docker compose -f docker-compose.yml -f overrides/webserver/docker-compose.override.yml up -d \
    keycloak aas-env aas-registry sm-registry aas-web-ui databridge telegraf dashboard \
    server oauth2-aas intelligence oauth2-intelligence vcpps-api oauth2-vcpps aas-projection-gateway
  ```

---

## 3. Major Components and Responsibilities

### 3.1. Dashboard Web Application (`dashboard/client` & `dashboard/server`)
- **Technology Stack:** Vue 3 (Vite, TypeScript, Pinia, Tailwind CSS) frontend; Node.js Express backend with Mongoose.
- **Responsibilities:**
  - Manages tenant accounts, user registration, and Keycloak synchronization.
  - Multi-tenant CRUD operations for industrial plants, processes, and simulation configurations.
  - Server-side pagination for simulation histories and drafts (`POST /getsimulations-paged`).
  - Document Hub: uploads engineering documentation and CAD files, proxying them into BaSyx submodel element attachments.
  - Subscription lifecycle management: enforces trial expirations, triggers tenant deactivation, and pauses running simulations.

### 3.2. External Partner Gateway (`vcpps-api`)
- **Technology Stack:** Node.js (Express, Mongoose, Swagger JSDoc, Multer).
- **Responsibilities:**
  - Exposes headless, secure, machine-to-machine REST APIs for external research partners (Georgia Tech) and automation pipelines at `https://api.tiemac.com`.
  - Authenticated purely via static header `X-API-Key` (bypassing Keycloak interactive redirect flows).
  - Provides plant discovery, simulation status inspection, and dynamic patch operations on PLC rules, Behavior Profiles (BP), and Advanced Machine Behavior Profiles (AMBP).
  - External document ingress: uploads and retrieves handover manuals and BOM source files mapped to BaSyx submodels.

### 3.3. Asset Administration Shell (BaSyx Suite)
- **Technology Stack:** Eclipse BaSyx 2.0 (Milestone-08 release family) running in Java containers.
- **Components:**
  - `aas-env`: Central AAS environment hosting Shell and Submodel repositories.
  - `aas-registry` & `sm-registry`: MongoDB-backed discovery registries for AAS shells and submodels.
  - `aas-web-ui`: Vue 3 + Vuetify client providing standard-compliant tree visualization of digital twins.
- **Responsibilities:**
  - Standardized digital twin representation compliant with Platform Industrie 4.0 / IDTA specifications.
  - Stores hierarchical equipment trees (Process Areas → Machinery → Sensors/Actuators).
  - Hosts technical submodels: `HandoverDocumentation`, `Maintenance`, `BOM`, and operation parameters.

### 3.4. AAS Projection Gateway (`aas-projection-gateway`)
- **Technology Stack:** Node.js microservice (`port 5010`).
- **Responsibilities:**
  - Decouples large plant configuration saves from slow, multi-call BaSyx HTTP round-trips.
  - Breaks monolithic simulation definitions into structured projection tasks.
  - Manages atomic save locks (`tenantId:vcppsId`) to prevent concurrent race conditions during simulation commits.
  - Self-healing element creation: auto-creates missing submodel scaffolds when receiving 404s.

### 3.5. Simulation & PLC Automation Runtime (`nodered`)
- **Technology Stack:** Node-RED with custom subflows (`simulate-sensors.js`, `evaluate-rules.js`, `material-flow.js`, `simulate-actuators.js`).
- **Responsibilities:**
  - Simulates physical production lines, discrete material movements, WIP bin capacities, and recipe transitions.
  - Evaluates configurable PLC rule logic (IF condition THEN action) per machine cycle.
  - **Dual-write telemetry engine:** Dispatches simulated sensor and actuator readings simultaneously to InfluxDB and TimescaleDB using `node-red-contrib-postgresql`.
  - Publishes real-time telemetry to MQTT (`mosquitto`).

### 3.6. Telemetry & Metric Storage (TimescaleDB & InfluxDB)
- **TimescaleDB (`taaib_telemetry` on port 6543):**
  - PostgreSQL 16 with Timescale hypertable extensions.
  - Multi-tenant database design: isolated schemas per tenant (`taaib_tenant_{8hex}`).
  - Primary analytical engine querying historical sensor time-series for Grafana panels and AI feature extraction.
- **InfluxDB (port 8086):**
  - Legacy/parallel time-series store running dual-write during phased platform migration.

### 3.7. AI & Lakehouse Pipelines (`intelligence`, `spark-api`, `mistral`)
- **Lakehouse Pipeline (`pipelines/`):**
  - **Bronze:** Raw normalized telemetry with ingestion watermarks.
  - **Silver:** Cleaned, wide/long resampled feature tables indexed by plant hierarchy.
  - **Gold:** Model-ready feature vectors with Data Quality Indicators (DQI) for anomaly detection and forecasting.
- **Spark & Mistral LLM Lane:**
  - `spark-api`: FastAPI service coordinating single-row PySpark DataFrame jobs across the Spark cluster (`spark-master` and `spark-worker`).
  - Python UDFs query local `mistral` (quantized GGUF running on NVIDIA runtime via `llama.cpp`) to deliver distributed GenAI completions.

### 3.8. Intelligence Layer & Five-Source Adapter Workbench (`intelligence/`, `services/`)

**Track 1 planning baseline: 23 October 2026 (Word v5); documentation aligned 24 October.** See [Track 1 architecture](rag-track1/architecture.md) and [delivery plan](rag-track1/delivery-plan.md). The following distinguishes the inherited paths from the target integration; it is not deployment verification.

- **Inherited services:** ws-a (`backend/`, :8000) supplies session, tenant/vCPPS membership and Intelligence data; ws-b (`services/ws-b-knowledge-rag`, :8001) hosts the RAG boundary and grafted workbench router; ws-c (:8002) reaches `AgenticService` / `backend/app/rag/agentic_*`; legacy ws-b `/rag/query` reaches the separate ws-d `RAGOrchestrator` (:9000).
- **Existing seven-module authority:** W-05 maps both paths and records regression baselines. IR-01 chooses the existing Director, Buckets, Booster, Helpers/Helpers_Utils, Enforcement and StoryGame bindings. B-02/B-03 use this path instead of the Seed execution engine and development stubs. The initial ws-d `plan_sources` binding is not a final service-ownership decision.
- **Five sources in the MVP:** A uses existing AAS context; T uses Step 7 telemetry; D uses Step 2 model outputs and GRASP/RL artifacts scoped by Steps 3-6; R adds OpenDataLoader ingestion and real scoped retrieval shared by existing assistant routes; E adds live ERP RAG API evidence with contract 1.1 / ERP 8.5.2, deployment binding, policy/freshness/realityClass and audit.
- **Document preparation and retrieval:** DOC-01/02 fixture ingestion and local embeddings exist on the platform branch. DOC-03 replaces the mock repository behind the shared retrieval interface. MongoDB is the record store; Qdrant holds vectors/filter fields. Production container/database approval remains open.
- **Vue integration:** reuse the current shell/session and Guided Workflow Steps 1-7. U-01b must remove editable/hard-coded context and automatic live-to-demo fallback. No tenant selector, second login/router/store, or fabricated success is introduced.
- **Deployment:** DEP-01 modifies root `docker-compose.yml`, the artifact used by CI; internal Qdrant/embeddings/ingestion have no published ports. Explicitly enable/check host identity, context authorization and TLS verification; current ws-b identity-switch defaults are false. L-01 authorizes real legacy retrieval before deployment. Tiemac controls merge/deployment from `main`; Q-12 determines the test environment.

---

## 4. Inter-Service Communication Protocols

| Source | Destination | Protocol / Port | Purpose |
|---|---|---|---|
| Dashboard Client | Dashboard Server | HTTPS / 4000 (`/api/*`) | User actions, simulation lifecycle, document uploads. |
| External Partner | `vcpps-api` | HTTPS / 5000 | Headless programmatic control and data exchange. |
| Dashboard Server | `aas-projection-gateway` | HTTP / 5010 | Asynchronous AAS projection job dispatch. |
| Projection Gateway | BaSyx `aas-env` | HTTP / 8081 (REST) | Submodel element and attachment upsert. |
| Dashboard Server | Node-RED | HTTP / 1880 (`/start-simulation`) | Triggers plant simulation runtime initiation. |
| Node-RED | TimescaleDB | TCP / 6543 (PostgreSQL wire) | Sensor telemetry high-frequency dual-write. |
| Node-RED | InfluxDB | HTTP / 8086 | Telemetry backup stream write. |
| Node-RED | Mosquitto | TCP / 1883 (MQTT) | Edge sensor message broadcast. |
| Grafana | TimescaleDB | TCP / 6543 (PostgreSQL wire) | Real-time panel rendering across tenant schemas. |
| Spark API | Spark Master | TCP / 7077 | Distributed job execution orchestration. |
| Spark Worker | Mistral | HTTP / 8080 (REST) | Local LLM inference evaluation via PySpark UDF. |
| Web Gateway | Edge Services | HTTP (`auth_request`) | Subscription-aware edge verification. |
| Browser / UI | `ws-b` via Gateway | HTTPS / 8001 (`/intelligence/rag/workbench/*`) | Five-Source Adapter Workbench queries, plans, and replays. |
| `ws-b` | `ws-a` (Backend) | HTTP / 8000 (REST) | Host identity resolution, tenant-vCPPS authorization, and AAS context. |
| `ws-b` | `ws-d` (inherited RAG runtime) | HTTP / 9000 (REST) | Existing legacy retrieval and initial `/rag/plan` binding; final seven-module orchestration mapping awaits IR-01. |

---

## 5. Network Hardening & Firewall Architecture

### 5.1. TimescaleDB TCP 6543 Hardening (`scripts/timescale-6543-allowlist.sh`)
- **Vulnerability Context:** Docker publishes host port `0.0.0.0:6543` using `iptables` DNAT (`6543 -> <container>:5432`). Standard `INPUT` or `DOCKER-USER` firewall rules evaluate after DNAT and fail to intercept incoming packets.
- **Architectural Solution:** Traffic is filtered in **`iptables -t raw PREROUTING`** *before* DNAT occurs.
- **Tracked Allowlist:**
  - `45.17.104.82` (Application VM: Node-RED, Grafana): **ALLOWED**.
  - `45.17.104.90` (WebServer VM: Dashboard Server, Intelligence): **ALLOWED**.
  - Public Internet / External clients: **DROPPED**.
- **Persistence:** Managed by systemd unit `taaib-timescale-6543-allowlist.service` on the Database VM.

### 5.2. Apache Spark Firewall
- Internal executor communication ports `4040/tcp` and `4041/tcp` on the Spark driver/API host are restricted strictly to Spark worker IP addresses using host-level firewall policies.
