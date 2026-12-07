# Integration Guide — bind to the deployed environment, do not replace it

## Step 0 — audit first

Before editing production code, record:
- actual Python application entry point;
- FastAPI/Flask routes and helper function names;
- existing Director/Buckets/Booster/Enforcement implementation points;
- MongoDB collections and indexes used by knowledge cards;
- Qdrant collection, vector dimensions and filter payloads;
- embeddings service route/function;
- Vue route tree, store strategy and existing Intelligence Layer API client;
- AAS, telemetry, DAI/GRASP and ERP access paths;
- identity/role headers already trusted by the service.

## Python integration pattern

Do not replace the existing `app` object. Create `WorkbenchServices`, bind adapters and existing seven-module ports, then mount:

```python
from taaib_workbench.integration.mount import mount_workbench

# existing_app is the already deployed FastAPI application
mount_workbench(existing_app, workbench_services, prefix="/api/intelligence")
```

If the deployed service is Flask, keep the domain/services package and create a thin Flask blueprint using the same models. The API paths in the deck are behavioral contracts, not assumed production routes.

## Seven-module binding rule

The seed has Protocol ports rather than hard-coded imports. Team 6347 should create small wrappers around the implemented functions/classes after audit. This is the key anti-regression mechanism.

## Adapter binding rule

An adapter may call:
- an existing in-process Python helper;
- a local/private HTTP service;
- the existing database/vector client;
- a governed ERP API.

The adapter must not decide whether it *should* be called. It only reports health/readiness and executes a capability selected by the Director.

## Vue integration pattern

Copy/mount only `frontend/src/modules/five-source-workbench` into the existing Vue project, then:
- reuse the existing router/layout;
- reuse the existing authenticated API client if one exists;
- map the current tenant/vCPPS/AAS selection into `ContextSpine`;
- point `WorkbenchApi.baseUrl` at the mounted Python API prefix.

Do not add a second authentication flow.
