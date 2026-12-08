# TAAIB-vCPPS Platform Documentation

Welcome to the **TAAIB-vCPPS** (Trustworthy AI-driven Asset Administration Shell & Virtual Cyber-Physical Production System) technical documentation repository.

## Purpose & Developer Guardrails

This documentation suite captures all established architecture, data contracts, security models, and design decisions across the TAAIB-vCPPS platform. 

> **Guiding Principle for Developers:**  
> *What does a developer need to know to implement or extend this system without making important design decisions on our behalf?*  
> If an interface, ID derivation, database schema, or authorization rule is documented here, implement it **exactly as specified**. Do not invent alternative ID formats, ad-hoc API patterns, or unapproved network paths.

---

## Customer release documents

- [Release 1.0 notes](../README.md)
- [Installation guide](../INSTALLATION.md)
- [Final Detailed Design v2 (PDF)](Detailed_Design_v2.pdf)

## Documentation Index

| Document | Purpose & Key Topics |
|---|---|
| [architecture.md](architecture.md) | High-level 3-server topology, component responsibilities, Docker orchestration, and inter-service networking. |
| [data-model.md](data-model.md) | MongoDB collections, TimescaleDB schema-per-tenant, InfluxDB buckets, Lakehouse Parquet layers (Bronze/Silver/Gold), and BaSyx deterministic AAS ID schemes. |
| [api.md](api.md) | External Partner API (`api.tiemac.com`), Dashboard internal API (`client.tiemac.com/api`), Node-RED runtime endpoints, and Spark/Mistral LLM completions. |
| [security.md](security.md) | Keycloak OIDC, OAuth2-proxy gates, API keys, Node-RED `platform_super_admin` canvas lock, trial expiry lifecycle revocation, and host-level raw iptables firewalls. |
| [project-specific.md](project-specific.md) | AAS Projection Gateway mechanics, Node-RED PLC Logic & Behavior Profile contract, and live Industrial Lakehouse pipelines. |
| [design/ui-spec.md](design/ui-spec.md) | UI design system, Vue 3 / Vite architecture, color palettes, telemetry dashboards, and component hierarchy. |
| [design/user-flows.md](design/user-flows.md) | End-to-end user workflows: tenant signup, plant simulation creation & projection, document management, runtime monitoring, and subscription lifecycle. |
| [rag-track1/](rag-track1/README.md) | **RAG Track 1 & Five-Source Adapter Workbench**: specifications, runtime architecture, API contracts, Q001–Q100 standardized matrix, and delivery plan. |

---

## Quick Reference: Platform Endpoints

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
| Five-Source Workbench API (target integration; deployment not verified here) | `https://intelligence.tiemac.com/intelligence/rag/workbench/*` | Gateway OIDC / Forwarded Identity headers |
| Distributed LLM API | `https://llm-api.tiemac.com` | Bearer `LLM_API_KEY` |

## Track 1 planning baseline

Use [client-plan.md](rag-track1/client-plan.md) and [delivery-plan.md](rag-track1/delivery-plan.md), revised 23 October 2026 (Word v5). All A/T/D/R/E sources are MVP work, with execution through the existing seven-module path and context inherited from Guided Workflow Steps 1-7. W-05/IR-01 settle the exact integration map; source plans, fixture reports and mounted Seed routes do not prove live integration. Track 2 is dropped. See the [Track 1 specification](rag-track1/README.md) for the current stretch order and client decisions still pending.
