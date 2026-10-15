# TAAIB-vCPPS Platform Documentation

Welcome to the **TAAIB-vCPPS** (Trustworthy AI-driven Asset Administration Shell & Virtual Cyber-Physical Production System) technical documentation repository.

## Purpose & Developer Guardrails

This documentation suite captures all established architecture, data contracts, security models, and design decisions across the TAAIB-vCPPS platform. 

> **Guiding Principle for Developers:**  
> *What does a developer need to know to implement or extend this system without making important design decisions on our behalf?*  
> If an interface, ID derivation, database schema, or authorization rule is documented here, implement it **exactly as specified**. Do not invent alternative ID formats, ad-hoc API patterns, or unapproved network paths.

---

## Documentation Index

| Document | Purpose & Key Topics |
|---|---|
| [architecture.md](file:///Users/tianyima/Downloads/TAAIB-VCPPS/docs/architecture.md) | High-level 3-server topology, component responsibilities, Docker orchestration, and inter-service networking. |
| [data-model.md](file:///Users/tianyima/Downloads/TAAIB-VCPPS/docs/data-model.md) | MongoDB collections, TimescaleDB schema-per-tenant, InfluxDB buckets, Lakehouse Parquet layers (Bronze/Silver/Gold), and BaSyx deterministic AAS ID schemes. |
| [api.md](file:///Users/tianyima/Downloads/TAAIB-VCPPS/docs/api.md) | External Partner API (`api.tiemac.com`), Dashboard internal API (`client.tiemac.com/api`), Node-RED runtime endpoints, and Spark/Mistral LLM completions. |
| [security.md](file:///Users/tianyima/Downloads/TAAIB-VCPPS/docs/security.md) | Keycloak OIDC, OAuth2-proxy gates, API keys, Node-RED `platform_super_admin` canvas lock, trial expiry lifecycle revocation, and host-level raw iptables firewalls. |
| [project-specific.md](file:///Users/tianyima/Downloads/TAAIB-VCPPS/docs/project-specific.md) | AAS Projection Gateway mechanics, Node-RED PLC Logic & Behavior Profile contract, and live Industrial Lakehouse pipelines. |
| [design/ui-spec.md](file:///Users/tianyima/Downloads/TAAIB-VCPPS/docs/design/ui-spec.md) | UI design system, Vue 3 / Vite architecture, color palettes, telemetry dashboards, and component hierarchy. |
| [design/user-flows.md](file:///Users/tianyima/Downloads/TAAIB-VCPPS/docs/design/user-flows.md) | End-to-end user workflows: tenant signup, plant simulation creation & projection, document management, runtime monitoring, and subscription lifecycle. |
| [rag-track1/](file:///Users/tianyima/Downloads/TAAIB-VCPPS/docs/rag-track1/README.md) | **RAG Track 1 & Five-Source Adapter Workbench**: specifications, runtime architecture, API contracts, Q001–Q100 standardized matrix, and delivery plan. |

---

## Quick Reference: Core Production Endpoints

| Service / Ingress | Host URL | Authentication Scheme |
|---|---|---|
| Dashboard Web App | `https://client.tiemac.com` | Keycloak OIDC (User Login) |
| External Partner API | `https://api.tiemac.com` | Header `X-API-Key` |
| Swagger API Docs | `https://api.tiemac.com/api-docs` | Public / Key-tested |
| BaSyx Web UI | `https://aas.tiemac.com` | OAuth2-Proxy / Keycloak OIDC |
| BaSyx AAS Environment | `https://basyx.tiemac.com` | Internal / Docker network |
| Keycloak IAM | `https://keycloak.tiemac.com` | OpenID Connect (`TAAIBRealm`) |
| Node-RED Editor | `https://nodered.tiemac.com` | OAuth2 + `platform_super_admin` |
| Node-RED Tenant Apps | `https://nodered.tiemac.com/{app}` | Direct Nginx pass-through |
| Grafana Telemetry | `https://grafana.tiemac.com` | Keycloak OAuth auto-login |
| Intelligence Platform | `https://intelligence.tiemac.com` | OIDC + Subscription edge-access gate |
| Five-Source Workbench API | `https://intelligence.tiemac.com/intelligence/rag/workbench/*` | Gateway OIDC / Forwarded Identity headers |
| Distributed LLM API | `https://llm-api.tiemac.com` | Bearer `LLM_API_KEY` |
