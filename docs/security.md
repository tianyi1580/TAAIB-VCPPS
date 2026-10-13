# Security, Authentication & Access Control

This document details the security architecture, authentication schemes, role-based authorization policies, multi-tenant isolation barriers, and network hardening measures implemented across TAAIB-vCPPS.

---

## 1. Authentication Architecture

The platform employs a layered authentication matrix tailored to the caller type:

```mermaid
flowchart TD
    subgraph Users["Interactive Users (Web Browser)"]
        UserBrowser["Tenant Operator / Admin"]
    end

    subgraph Integrators["Machine Integrators"]
        PartnerApi["Georgia Tech / ML Scripts"]
    end

    subgraph IAM["Identity & Access Management"]
        Keycloak["Keycloak IAM (TAAIBRealm)"]
        OAuthProxy["OAuth2-Proxy Sidecars"]
    end

    subgraph Services["Protected Core Services"]
        Dashboard["Dashboard UI & Server"]
        NodeRedEditor["Node-RED Canvas (/)"]
        Grafana["Grafana Telemetry"]
        Intelligence["Intelligence Platform"]
        VcppsApi["vcpps-api (:5000)"]
    end

    UserBrowser -->|OIDC Auth Code| Keycloak
    Keycloak -->|JWT Token| UserBrowser
    UserBrowser -->|Bearer JWT| Dashboard
    UserBrowser -->|Session Cookie| OAuthProxy
    OAuthProxy -->|X-Forwarded-Access-Token| NodeRedEditor
    UserBrowser -->|OAuth Auto-Login| Grafana
    UserBrowser -->|Nginx auth_request Edge Gate| Intelligence

    PartnerApi -->|X-API-Key Header| VcppsApi
```

### 1.1. User Identity: Keycloak OIDC
- **Identity Provider:** Keycloak 26.5.3 hosted at `https://keycloak.tiemac.com`.
- **Realm:** `TAAIBRealm`.
- **Client Configuration:**
  - `taaib-vcpps-public`: Public SPA client using OAuth 2.0 PKCE Authorization Code flow for `dashboard/client`.
  - `taaib-vcpps`: Confidential client used by `oauth2-proxy` instances and backend token verification.
- **Audience Mapping:** The `taaib-vcpps` client includes an Audience Mapper ensuring `aud` contains the client ID. Without this, OAuth2-Proxy v7.6 throws `500 Internal Server Error` during `/oauth2/callback`.

### 1.2. Machine Clients: API Keys
- **External Partner Ingress (`vcpps-api`):** Authenticates callers via HTTP header `X-API-Key: <key>`. Decoupled from Keycloak interactive redirects to ensure high-throughput headless integration.
- **Distributed LLM API (`spark-api`):** Authenticates callers via HTTP header `Authorization: Bearer <LLM_API_KEY>`.

### 1.3. Service-to-Service Internal Shared Secrets
- `GATEWAY_API_KEY`: Protects the AAS Projection Gateway (`aas-projection-gateway:5010`) from unauthenticated internal network requests.
- `GRAFANA_INTERNAL_API_KEY` / `EDGE_ACCESS_API_KEY`: Authenticates Nginx reverse proxy `auth_request` checks against `dashboard/server`.

---

## 2. Role-Based Access Control (RBAC)

### 2.1. Realm Role Hierarchy
- `platform_super_admin`: Total platform authority. Can access raw database tooling, manage all tenants, purge projection tasks, and edit Node-RED canvas flows.
- `company_admin`: Tenant administrator. Can invite users, manage billing, create simulations, and provision industrial plants.
- `operator`: Can start/stop simulations, edit PLC rules, upload engineering documents, and inspect telemetry.
- `viewer`: Read-only access to running simulations and Grafana dashboards.

---

### 2.2. Node-RED Access Model (Phase 1 Policy)

Node-RED serves two distinct audiences: platform engineers editing flow wiring, and end-tenant operators running plants.

```mermaid
flowchart LR
    Incoming["Incoming Request to nodered.tiemac.com"]
    
    CheckPath{"Path Match?"}
    Incoming --> CheckPath
    
    CheckPath -->|"/preprocessing", "/dashboard", "/plc-logic", "/start-simulation"| Direct["Bypass OAuth Proxy -> Direct to Node-RED (Tenant UIBUILDER)"]
    CheckPath -->|"/" (Flow Editor)| Proxy["OAuth2-Proxy (OIDC Login)"]
    
    Proxy --> Mw{"httpAdminMiddleware (Keycloak Token Check)"}
    Mw -->|"Has platform_super_admin"| AllowEditor["200 OK -> Flow Canvas"]
    Mw -->|"Missing role"| DenyEditor["403 Forbidden"]
```

#### Why Tenant Flow Editor Access is Locked
1. **Single Shared Canvas:** Node-RED runs as a single platform-wide container instance. Providing even read-only editor access to tenants would expose flows, credentials, and integration URLs across all companies.
2. **Product Decoupling:** Tenants consume dedicated runtime apps (`/preprocessing`, `/dashboard`, `/plc-logic`); they do not need to view Node-RED wiring nodes.
3. **Enforcement Implementation:**
   - Enforced by `httpAdminMiddleware` in `nodered/admin-auth-keycloak.js` inspecting `X-Forwarded-Access-Token`.
   - Node-RED native `adminAuth` is explicitly **disabled** because its credential form does not support single sign-on from `oauth2-proxy`.

---

## 3. Subscription & Trial Expiry Lifecycle Security

When a tenant subscription expires or is suspended, `tenantAccessRevocationService.revokeTenantRuntimeAccess` automatically enforces the following isolation measures:

1. **Grafana Access Revocation:** The tenant's users are removed from their associated Grafana organization (`suspendTenantGrafanaAccess`), immediately terminating telemetry dashboard visibility.
2. **Simulation Execution Pause:** All running simulations for that tenant transition from `status: "running"` to `status: "stopped"`. Node-RED cyclic execution ceases dispatching sensor telemetry. Starter simulations and configurations are **never deleted**, preserving the tenant's digital twin state for renewal.
3. **Edge Access Verification Gate:**
   - External gateways (e.g., `intelligence.tiemac.com`) execute Nginx `auth_request` to:
     ```
     GET https://client.tiemac.com/api/subscription/internal/edge-access
     Headers: X-Forwarded-Email, X-Edge-Api-Key
     ```
   - If the tenant is inactive or expired, Nginx returns a hard **`403 Forbidden`** before the request reaches the underlying intelligence container. Platform administrators bypass this gate automatically.

---

## 4. Multi-Tenant Data Isolation

The platform enforces strict boundaries across all storage layers:

| Layer | Multi-Tenancy Enforcement Mechanism |
|---|---|
| **MongoDB** | Queries filter on `companyID` (derived from validated Keycloak JWT or API key tenant binding). |
| **TimescaleDB** | **Schema-per-tenant:** Telemetry writes and reads target `taaib_tenant_{8hex}.sensor_telemetry`. SQL users cannot cross schemas without administrative privileges. |
| **Grafana** | Isolated Grafana Organizations (`orgId`). Data sources are provisioned to query only that organization's specific Timescale schema. |
| **BaSyx AAS** | Submodel URIs embed the `companyId` prefix (`.../ids/{Type}/{companyId}_{simName}`). |

---

## 5. Network Hardening & Host Security

### 5.1. TimescaleDB TCP 6543 Firewall Allowlist

Docker publishes port `6543:5432` on the Database VM (`45.17.104.83`). Because Docker utilizes `PREROUTING` DNAT, standard firewalld or `DOCKER-USER` filtering does not catch packets addressed to `6543`.

The platform implements host-level packet filtering in **`iptables -t raw PREROUTING`**:

```bash
# Executed via scripts/timescale-6543-allowlist.sh on Database VM
iptables -t raw -N TAAIB-TS-6543
iptables -t raw -A PREROUTING -p tcp --dport 6543 -j TAAIB-TS-6543

# Allow Application VM (Node-RED, Grafana)
iptables -t raw -A TAAIB-TS-6543 -s 45.17.104.82 -j ACCEPT

# Allow WebServer VM (Dashboard Server, Intelligence)
iptables -t raw -A TAAIB-TS-6543 -s 45.17.104.90 -j ACCEPT

# Drop all other inbound traffic to 6543
iptables -t raw -A TAAIB-TS-6543 -j DROP
```

This rule is installed as a systemd service (`taaib-timescale-6543-allowlist.service`) to persist across reboots and Docker daemon restarts.

### 5.2. Distributed Spark Firewall
Driver-to-worker ports `4040/tcp` and `4041/tcp` on the Application VM are restricted to Database VM (`.83`) and approved Spark worker nodes, preventing arbitrary PySpark code execution from untrusted networks.
