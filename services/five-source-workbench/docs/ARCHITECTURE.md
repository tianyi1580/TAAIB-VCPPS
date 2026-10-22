# Architecture — Five-Source Adapter Workbench

## 1. Architectural role

The workbench is **not a new agent framework** and is **not a replacement RAG service**. It is the enterprise source-services, transparency and evidence subsystem used by the existing TAAIB seven-module Agentic Intelligence layer.

```text
TAAIB Intelligence Layer
  Existing Agentic Intelligence
    Buckets
    Director  <--- source-selection authority
    Booster
    Helpers / Helpers_Utils
    Enforcement
    StoryGame / answer path
          |
          v
  Five-Source Adapter Workbench
    Source Registry
    Context Spine
    Source Access Policy
    Invocation Manager
    A / T / D / R / E Adapters
    Evidence Normalization
    Trace + Gaps
    Replay/Audit
          |
          +--> AAS
          +--> Telemetry
          +--> Descriptive AI + GRASP
          +--> RAG Documents
          +--> ERP APIs
```

## 2. Relationship to the seven modules

| Existing module | Workbench relationship |
|---|---|
| Buckets | Receives evidence handles/IDs and correlation state through a port. |
| Director | Remains authoritative for source selection, reason codes, required evidence and capability intent. |
| Helpers | Can invoke the workbench adapter boundary or be wrapped as callable source operations. |
| Helpers_Utils | Existing normalization/filter utilities can be reused behind compatibility wrappers. |
| Booster | Receives normalized accepted evidence and compresses it into the grounded packet. |
| Enforcement | Remains final authority for semantic policy, safety, BP/AMBP, citation and release sufficiency. |
| StoryGame / answer path | Receives grounded result/gaps and drives operator interaction/clarification. |

## 3. Source lifecycle

The source lifecycle is intentionally more precise than a simple selected/not-selected flag:

`ready -> selected -> invoked -> returned -> used`

with alternate terminal states:

- `skipped`
- `blocked`
- `unavailable`
- `no_data`
- `partial`

The UI can therefore distinguish a source that was healthy but not needed from a source that was required but failed.

## 4. Enterprise source-services concerns

1. **Source Registry** — names, source classes, capabilities and readiness metadata.
2. **Context Spine** — tenant/site/plant/vCPPS/AAS/time window on every transaction.
3. **Policy / Eligibility** — mechanical authorization and source/capability restrictions before invocation.
4. **Invocation** — execute only the Director-selected source plan.
5. **Evidence Normalization** — one stable envelope across unlike source technologies.
6. **Observability** — latency, status, counts, freshness, no-data and safe errors.
7. **Audit / Replay** — persisted transaction keyed by correlation ID.
8. **UI Rendering** — machine-readable state rendered for operator/developer/admin/reviewer modes.

## 5. Transport independence

An adapter can use:

- `CallableTransport` for an already-deployed in-process Python helper;
- `HttpJsonTransport` for an internal service/API;
- `CompositeTransport` while capabilities are migrated incrementally.

The workbench should not create a new network hop merely to make the architecture look uniform.

## 6. Configuration rather than endpoint assumptions

The source registry describes **capabilities**. Endpoint/function bindings are supplied after baseline audit. If `R.search` exists at an inherited Python helper, bind that helper. If ERP context is an HTTP API, bind its audited path. The seed does not assume `/rag/search`, `/erp/context`, `/aas/...`, or any other production route.

## 7. No deployment reset

Production integration should mount the router into the existing service and register the Vue module in the existing front end. The seed does not prescribe changes to authentication, tenancy, reverse proxy, container names, ports, startup scripts, packaging or migration behavior.
