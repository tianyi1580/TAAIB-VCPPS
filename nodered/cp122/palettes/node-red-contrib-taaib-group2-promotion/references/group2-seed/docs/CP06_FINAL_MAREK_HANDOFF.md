# TAAIB–vCPPS Smart Manufacturing — Group 2 execution engine, FINAL Marek developer handoff

**Integrated developer seed v1.0.0 • 27 October 2026**  
**Deployment status: HOST ACCEPTANCE REQUIRED / NOT YET APPROVED FOR PRODUCTION**

## Executive implementation contract

This cumulative package contains **one integrated Group 2 solution** (the CP01–CP06 checkpoints were only private development/recovery gates). It extends the existing Node-RED environment via a reusable, custom `taaib-vcpps-execution-engine` node. Node-RED continues to own orchestration, transport and integration. The new **Execution Engine** UI is **one additional tab** inside the *existing* Smart Manufacturing Node-RED UIBUILDER instance, with **five subviews** (Overview, Semantic Validation, Live Execution, Trace & Diagnostics, Replay & Performance). It does not replace or redesign Dashboard, SKU, Process Areas, Rules, Behavior Profile, AMBP Analytics, Protocol, or Review & Edit.

The solution includes: generalized cross-PLC/cross-area rule semantics; typed analog/binary/percentage/setpoint commands; IF/ELSE-IF/ELSE, symbol resolution, timers/latches; optional physically modeled capacity response and ramp/slew; BP/AMBP effects on equipment and throughput; simultaneous productive/derived SKU accounting; deterministic replay and optional local checkpoints; a bounded telemetry outbox and callback for the existing durable writer; a trusted-host authorization and model crosswalk; and the five-view UIBUILDER component. Simulation outputs **never** write real PLCs.

## Minimum direct plug-in work for Marek (host-owned modifications)

| Step | Host-owned work | Files / boundary | Expected output |
|---|---|---|---|
| 0 | Capture current Smart Manufacturing flows, UIBUILDER source, package-lock, custom nodes, tenant/RBAC settings, and golden scenarios. Work in isolated branch/test Node-RED instance. | Existing source only; no broad refactor | Rollback baseline and golden comparison |
| 1 | Install this package **locally** into isolated Node-RED `userDir`; import disabled connector tab. Keep node and tab disabled. | `package.json`, `nodes/*`, `integration/flows/CP05-additive-engine-links.json` | New palette node visible, nothing is wired or executes |
| 2 | Connect existing server identity/tenant/RBAC service and UI client registry to the supplied host hooks. Supply existing authenticated AAS/Mongo Smart Manufacturing readers and durable Timescale/Mongo writer callbacks. | `integration/host-hooks.js`, `host-config-resolver.js`, `examples/compose-host-settings.js` | All untrusted or wrong-scope requests fail closed |
| 3 | Translate existing persisted Smart Manufacturing data into canonical form. No spreadsheet parsing in every scan. Resolve plant/machine/sensor/actuator/PLC IDs and BP, AMBP, SKU, routing, symbols, conditions, commands. Fail on unsupported semantics. | `docs/CP02*`, `CP03*`, `CP04*`, `scripts/verify-host-export.js` | Validated versioned configuration with matching scaffold revision |
| 4 | Add only **one** sibling navigation tab after Review & Edit; copy isolated engine component into existing UIBUILDER instance `src/taaib-engine/`. Pass the existing `uibuilder` object and tenant selector; do not initialize UIBUILDER again. | `ui-builder/taaib-engine/*`, `host-tab-example.mjs` | Execution Engine tab shows five views; unchanged existing tabs |
| 5 | Wire current UIBUILDER node's outgoing authenticated request through the secure Engine node, and return Engine output 1 to its incoming stream using existing host links. Output 2 routes to existing governed telemetry/evidence writer only. Keep identity/session routing verified **server-side**. | `integration/flows/CP05-additive-engine-links.json` | Verified client-targeted replies and event sink, no broadcast |
| 6 | Connect the **existing single simulation scheduler** to server-trusted `step` calls. Do not start a second engine clock; no physical PLC writeback. Configure durable outbox draining and checkpoint/rotation operational controls. | Node-RED existing simulation and storage paths | One owner of simulated time, observable backlog, restart protocol |
| 7 | Run all package checks plus host golden-flow, multi-tenant, RBAC, cross-industry, UI visual/responsive, replay, storage-failure, recovery, and performance tests, **then activate** in an isolated test tenant. | `docs/CP06_RELEASE_GATES_AND_ROLLBACK.md` | Formal host evidence and sign-off |

### Local package validation

Node.js 20+ is assumed; do not change the currently protected platform boot/deployment scripts merely to meet the seed's environment. The package has no third-party runtime dependencies.

```bash
npm run check
npm run bench:cp06
# Optional offline host export check after the host exports two trusted JSON projections:
node scripts/verify-host-export.js ./scaffold-authoritative.json ./smart-manufacturing-authoritative.json
```

To test all five screens locally using the **illustrative** fixture, run `npm run preview` and open the printed localhost URL in an authorized developer browser; this is not a production UI Builder replacement. Production must use the **existing** UIBUILDER instance and identity boundary. Real wireframe context is in `references/`.

### Node-RED settings callback wiring (no credentials in this ZIP)

1. Load/export `composeHostSettings` from `integration/examples/compose-host-settings.js` in the existing Node-RED settings environment.
2. Supply the callbacks below from **existing** platform APIs. Attach its returned fields to Node-RED settings, without replacing existing settings or Easy Auth/Keycloak policies.

`verifyAuthenticatedSession({msg,operation})` must resolve an authenticated session from a **server-owned** registry and return `principalId`, `tenantId`, allowed `vcppsIds`, and **server-bound** `verifiedClientId`. It must never simply accept `msg.payload.user`, `msg.role`, forged `_uib.clientId`, or unsigned tokens.

`checkPermission({principalId,tenantId,vcppsId,operation,permission,session})` must consult existing RBAC authority. Permission classes include engine.read/configure/activate/control/replay/recovery/storage. A denied or missing callback blocks the request.

`readScaffold(scope)` returns the as-built, tenant-authorized projection `{plantId,revision,processAreas,machines,sensors,actuators,plcs}`.

`readSmartManufacturing(scope)` returns the versioned configuration `{plantId,scaffoldRevision,modelVersion,rules,plcVariables?,symbols?,machineModels?,bpProfiles?,ambpProfiles?,plcTimers?,plcLatches?,skuModels?}`. `scaffoldRevision` **must equal** `revision` from the as-built projection; otherwise reject the mixed-version load. Default rows are already canonical; pass **explicit** `mappers` for any legacy columns that differ. No guesswork, no dropped unknown fields.

`writeTelemetryBatch(records,scope)` must durably, idempotently commit all records to existing storage and only then return `{durablyCommitted:true,count:records.length}`. Call server-only `telemetryPublish` on an existing scheduler to drain the engine outbox. A partial transaction must fail and leave records pending. Choose idempotency upsert/unique key per record. The package itself contains **no credentials** or direct MongoDB/TimescaleDB SQL.

`taaibEngineCheckpointDirectory` is optional **trusted Node-RED server-side** local recovery storage. Backups, shared-node recovery, journal rotation, and production durability must be engineered/approved within existing storage services: the seed's local atomic file checkpoints and finite replay journal are not automatically a production-grade distributed durable store.

### Deployment gates and limits

**NO-GO** until host acceptance proves no regression, verified identity/tenant routing, data revision consistency, scan scheduler single ownership, actual UIBUILDER behavior, idempotent durable storage, long-run capacity/backpressure, physical I/O isolation and rollback. The seed cannot prove host-level regression against source that was not provided. GUI browser screenshots were not automatically validated in this sandbox; compare rendered UI against supplied wireframes in Marek's dev browser at common resolutions.

The optional `rampPerSecond` machine-control property is in **actuator command units per simulation second** and changes the applied physical command, not the PLC command register. Run-state `controlDynamics` only exists for configured ramps; zero-ramp legacy configurations preserve their previous state shape and replay/checkpoint semantics. Physical process response remains **bounded configurable simulation**, not CFD or electrical-transient fidelity.

## Package directory map

- `src/` — pure compiler, deterministic execution kernel, BP/AMBP machine/process model, SKU accounting, checkpoint/telemetry and UI read projection.
- `nodes/` — custom Node-RED palette node; disabled by default, host-authenticated, no physical PLC adapter.
- `ui-builder/taaib-engine/` — five-view new tab web component, isolated CSS, existing-client transport, host tab registration example.
- `integration/` — trusted-host hooks, canonical source crosswalk, durable writer callback, disabled flow import, local-only preview.
- `examples/config/` — CCPP-neutral PLC, grain/food, and CP06 water-treatment models; examples are **not calibrated plants**.
- `scripts/` and `tests/` — CP01–CP06 cumulative regression, real-engine integration smoke, synthetic benchmark and offline host export checker.
- `checkpoints/` — persisted build evidence, manifest and recovery history.
- `references/` — approved architecture deck and five original conceptual wireframes for visual alignment only.
- `docs/` — semantics, migration, security, troubleshooting, release gates, handoff and recovery.
