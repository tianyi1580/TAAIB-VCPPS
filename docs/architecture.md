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
- **Intelligence Microservices (WebServer VM):**
  - **`ws-a` (`backend/` on port 8000):** Intelligence Layer primary backend; provides Keycloak session lookup (`/api/session`), tenant vCPPS authorization (`/api/vcpps-list`), and AAS/telemetry context spine.
  - **`ws-b` (`services/ws-b-knowledge-rag` on port 8001):** RAG API gateway and host boundary. Houses the newly grafted **Five-Source Adapter Workbench** (`services/five-source-workbench`), mounted under `/rag/workbench/*`. Integrates host identity (`HostIdentityAdapter`), server-authoritative context authorization (`HostContextAuthorizer`), and ws-d Director integration (`WsDDirectorAdapter`).
  - **`ws-c` (`services/ws-c-agentic-orchestration` on port 8002):** Module 7 agentic orchestration and multi-step goal execution.
  - **`ws-d` (`services/ws-d-knowledge-rag` on port 9000):** Authoritative RAG runtime and Director module. Extended with `POST /rag/plan` and `Director.plan_sources` with deterministic `director_rules.json` intent mapping across the 5 operational planes.
- **Five-Source Adapter Architecture:**
  - **A — AAS:** Semantic asset identity and selected-vCPPS context spine (connected to ws-a).
  - **T — Telemetry:** Live/event/time-series evidence (TimescaleDB).
  - **D — Descriptive AI + GRASP:** Analytics, diagnosis, and optimization evidence.
  - **R — RAG Documents:** Governed manuals, SOPs, specifications, and citations (connected to ws-d).
  - **E — ERP APIs:** Business Operating Reality (orders, inventory, finance).
- **Frontend UI Module (`frontend/src/modules/five-source-workbench`):**
  - Embeddable Vue 3 module embedded directly in `App.vue` and `TopNav.vue` under the "Five-Source Workbench" navigation tab.
  - Consumes live context spine from `useModelingContext` and communicates through the reverse proxy to `/intelligence/rag/workbench/*`.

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
| `ws-b` | `ws-d` (Runtime) | HTTP / 9000 (REST) | Director source planning (`/rag/plan`) and RAG retrieval. |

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
