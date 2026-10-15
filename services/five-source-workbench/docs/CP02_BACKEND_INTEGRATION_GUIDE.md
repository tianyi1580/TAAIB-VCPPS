# Checkpoint 02 — Backend Integration Guide

## Purpose

Checkpoint 02 converts the CP01 contracts into a working **enterprise source-services execution foundation** while preserving the authority of the currently deployed seven-module Agentic Intelligence implementation.

The code is intentionally a **development seed**, not an assumed replacement runtime. It is designed so Team 6347 can bind it to the actual deployed Python helpers, API routes, MongoDB, Vue host application, and existing Director/Buckets/Booster/Enforcement/StoryGame behavior discovered during baseline audit.

## Authority boundary

The workbench owns:

- source registration and health/readiness visibility;
- audited capability bindings;
- selected-vCPPS context propagation;
- source invocation lifecycle and trace records;
- evidence normalization into a common `EvidenceEnvelope`;
- mechanical source-access policy and field redaction;
- partial-evidence/gap records;
- replay persistence;
- stable API contracts to the Vue workbench.

The workbench **does not** own final cognitive source selection or final safety/semantic authority.

- **Director** remains the source-selection authority.
- **Buckets** remains session/evidence-handle storage where currently implemented.
- **Booster** remains the evidence packet/context packaging authority.
- **Enforcement** remains final policy/safety/evidence-sufficiency authority.
- **StoryGame / existing answer path** remains the user interaction/answer path.

The `Development*` classes are local-only stubs to exercise the seed before the deployed modules are bound. Do not deploy them as production replacements.

## Integration sequence

1. Complete `BASELINE_AUDIT_CHECKLIST.md` against the deployed Intelligence Layer.
2. Identify the actual callable or HTTP contract for each existing A/T/D/R/E helper.
3. Populate `TAAIB_SOURCE_CAPABILITY_BINDINGS_JSON` only with verified routes, or use `build_callable_source_adapter()` for in-process helpers.
4. Build `WorkbenchServices` with `build_seed_services()`.
5. Bind the existing seven-module functions with either:
   - custom bridge classes implementing the Protocol ports; or
   - `bind_existing_modules()` when the current call signatures are close to the seed signatures.
6. Bind the host platform's workbench-admin authorization before enabling policy mutation.
7. Mount `mount_workbench(existing_fastapi_app, services)` under the existing service lifecycle. Do not create a second production app if the current service already owns startup/auth/tenancy.
8. Start with the in-memory audit store only for local development. Set `TAAIB_WORKBENCH_AUDIT_STORE=mongo` after confirming the existing MongoDB database/collection conventions.
9. Verify source isolation by repeating the same query under different tenant/vCPPS/AAS contexts.
10. Run the source permutation and failure matrix before connecting the final Vue UI.

## Source capability binding configuration

No production endpoint names are assumed. Example only:

```json
{
  "A": {
    "describe_context": {"method": "POST", "path": "/actual/aas/context"}
  },
  "T": {
    "get_current_state": {"method": "POST", "path": "/actual/telemetry/current"}
  },
  "D": {
    "diagnose_deviation": {"method": "POST", "path": "/actual/analytics/diagnose"}
  },
  "R": {
    "search": {"method": "POST", "path": "/actual/rag/search"}
  },
  "E": {
    "get_order_context": {"method": "POST", "path": "/actual/erp/orders/context"}
  }
}
```

That JSON is illustrative. Students must replace every path with an audited current path or helper.

## In-process source helper example

```python
from taaib_workbench.adapters.factory import build_callable_source_adapter
from taaib_workbench.domain.enums import SourceCode

services.adapters[SourceCode.RAG_DOCUMENTS] = build_callable_source_adapter(
    source=SourceCode.RAG_DOCUMENTS,
    registry=services.registry,
    operations={
        "search": existing_rag_search_helper,
        "get_card": existing_rag_card_helper,
    },
)
```

The existing helper receives keyword arguments `operation`, `query`, `body`, and `headers`. If the deployed helper has a different signature, create a narrow compatibility wrapper instead of editing the helper itself.

## Seven-module bridge example

```python
from taaib_workbench.orchestration import ExistingModuleBindings, bind_existing_modules

bind_existing_modules(
    services,
    ExistingModuleBindings(
        director_plan="current.agentic.director:plan",
        buckets_retain="current.agentic.buckets:retain_evidence_handles",
        booster_build_packet="current.agentic.booster:build_packet",
        enforcement_evaluate="current.agentic.enforcement:evaluate",
        answer_compose="current.agentic.storygame:compose_answer",
    ),
)
```

These module names are deliberately fictitious. Bind only names verified in the current repository/deployment.

## Failure behavior

Selected sources can end in:

- `returned` — usable normalized evidence returned;
- `no_data` — call succeeded but returned no scoped evidence;
- `blocked` — source/capability/role policy prevented access;
- `unavailable` — adapter missing or upstream call failed safely.

Required-source failures create required `GapRecord`s. Optional failures create warnings. Evidence does not silently disappear.

## Security notes

- Invocation traces persist a hash of parameters rather than raw protected parameters.
- Static source headers are intended only for non-secret metadata. Production auth tokens should be injected by the existing identity/network integration, not stored in the workbench config or emitted to Vue.
- Admin policy mutation returns HTTP 501 until a real admin authorization port is bound.
- The workbench does not create plant-control write APIs.
- Source normalizers preserve unknown source fields in `structured_data`; configure redaction and source-specific normalization before exposing protected payloads in a production UI.
