# Five-Source Adapter Contract

Every A/T/D/R/E adapter implements the same three conceptual operations:

1. `health(context, actor)` — source readiness for the selected vCPPS context.
2. `invoke(capability, context, actor, parameters, correlation_id)` — execute a Director-selected capability.
3. `readiness_test(...)` — controlled source test for admin/developer UI.

## Critical rule

An adapter **must not decide whether it should be used**. That decision remains with the existing Director. The adapter only reports capability, readiness, evidence, provenance, freshness, and failure state.

## Input guarantees

Every invocation receives the full `ContextSpine`:

- tenant ID;
- site/plant when present;
- selected vCPPS ID;
- AAS shell/path/module/submodule when present;
- requested time window when present.

The adapter should translate these fields into the actual deployed source filter contract without broadening scope.

## Output guarantee

All source-specific results are normalized to zero or more `EvidenceEnvelope` records and exactly one `SourceTrace`.

The `EvidenceEnvelope` is the common enterprise evidence shape used by the workbench, Booster, Enforcement, replay, and UI. Source-specific raw fields remain under `structured_data` until source-specific normalizers are completed.

## Supported integration styles

- Existing Python helper through `CallableTransport`.
- Existing internal REST/FastAPI service through `HttpJsonTransport`.
- Mixed migration through `CompositeTransport`.

Do not introduce a new network hop when the current deployed helper is already safely callable in-process unless there is an architectural reason to do so.
