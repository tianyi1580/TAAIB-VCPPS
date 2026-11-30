# Group 2 requirements / acceptance traceability

Architecture authority: updated 67-slide v1.1 deck. These are **one integrated implementation release**, not six independent deliverables or phased deployments.

| Requirement | Design reference | CP01 | CP02 | Final integrated acceptance |
|---|---|---|---|
| G2-01 Analog/partial commands and derating | Slides 20–21, 27–28 | Not implemented; blocked if requested | Typed binary, analog, percentage, setpoint command registers, bounds and units; no ramp/slew or machine response | Typed commands, ramp/slew, machine response, capacity and production impact, arbitrary valid use case |
| G2-02 Inter-PLC variables, latched flags and scan state | Slides 22–24 | Simple sensor/actuator state only | Owned PLC variables (Boolean/numeric), same-scan snapshot and next-scan visibility; no timer/latch primitives yet | Typed/owned namespace, scan-boundary visibility, timers/latches, priority and conflict evidence |
| G2-03 Cross-process-area rules | Slides 18–19, 25, 29 | Not implemented; unsupported references rejected | Cross-area/PLC reference validation and static binding graph; not yet process-flow physics | Full validated AAS/asset graph resolution and cross-PLC/area constraint behavior |
| G2-04 ELSE and symbolic threshold names | Slides 20, 26 | Basic IF/ELSE only, no symbol table | Compound all/any/not, comparison, IF/ELSE-IF/ELSE, global and sensor-local symbols, blocking diagnostics | Compound branch tree, named alarm/trip/symbol resolution, missing-value/fail policy, no silent flattening |
| G2-05 Sensor BP + machine AMBP affect production | Slides 30–33, 57–59 | Blocked | Not implemented; profiles still fail closed, pending CP03 | Reproducible BP/AMBP-driven events modify physical machine state, routing, throughput, causal evidence |
| G2-06 Concurrent productive and derived SKU calculation | Slides 34–37, 57–58 | Not implemented | Not implemented; pending CP04 | Same-snapshot multi-SKU calculation, dependency DAG, non-additive metrics, consistent accounting |
| UI-01 New Execution Engine top-level tab | Slides 44–53 | Contract only | Paginated inspect and semantic summary contracts only; UI Builder pending CP05 | Existing tabs unchanged; 5 subviews match wireframes with fully wired actions/read models |
| ENG-01 Node-RED custom node / adapter | Slides 15–19, 39–42 | Implemented, mock-tested | Custom node unchanged and disabled by default; compiler/runtime upgraded; 37 isolated tests pass | Native host-tested, authorized, run-isolated, durable versioned integration |
| SAF-01 Non-regression and no physical writeback | Slides 43, 56–58, 63–64 | Seed isolated and disabled | CP01 regression tests pass, unknown fields/range/ownership blocked; host untested | Host golden-flow tests, tenant/routing/authorization boundaries, no unauthorized writeback |
| OPS-01 Performance, recovery and evidence | Slides 47, 53–54, 60–63 | Basic snapshot/scan tests | Per-scan atomic commit, rule evaluation and binding introspection; persistence/replay pending | Replay/checkpoint integrity, bounded telemetry, load tests and operational dashboards |

## One integrated release gate

No Group 2 capability is considered delivered until all six are implemented and collectively tested, the five-tab engine UI is working in the existing UI Builder shell, regression checks against Marek's actual Node-RED flows are available, and all security, replay, resource usage and rollback criteria pass. CP01 and CP02 by themselves are **not deployable substitutes** for the existing Smart Manufacturing runtime.

## Source access limitation

We have the approved v1.1 architecture deck, images, conversation screenshots, and older demonstration video. We do **not** have Marek's current Node-RED flow JSON, custom nodes, UI Builder source, production data schemas, current auth code, or validated golden-run fixtures. No automated test in this package can prove non-regression for those absent modules. Therefore final integration points are explicit and opt-in rather than guessed or overwritten.


## CP03 cumulative implementation evidence

- **G2-01:** PLC analog/percentage/setpoint control now can bind to explicitly configured machine capacity constraints (gate, capacity fraction/exponent, derate fraction/absolute, setpoint). **Ramp/slew is not yet modeled**; it remains a final acceptance item and must not be silently assumed.
- **G2-02:** PLC timers (TON/RTO), Boolean latched flags, owner-only set/reset actions and previous-commit scan visibility. A timer's behavior is supported only when its exact modeled semantics match the desired PLC semantics.
- **G2-03:** Acyclic cross-process-area machine constraints propagate bounded achievable rates; this is a configured throughput model, not an automated AAS/Excel transformation.
- **G2-04:** CP02 semantic compiler and fail-closed reference/branch logic remain intact and regression-tested.
- **G2-05:** BP sensors now affect actual PLC conditions, and AMBP fixed/Weibull events make equipment unavailable with repair/recovery and causal events. SKU total impacts remain CP04.
- **G2-06:** Productive/derived SKU calculations remain CP04 and are **not claimed complete**.
- **UI-01:** The additive five-view UI Builder workspace remains CP05; existing tabs are not changed in CP03.
- **OPS-01:** Deterministic seeded in-memory state and structured per-scan evidence are provided; durable replay/persistence is CP04.

Until the final integrated release passes all gates, CP03 does not replace any current production flow or establish regression-free host deployment.

## CP04 traceability — implementation versus remaining integration

- Concurrent productive SKU output — `src/cp04-sku.js`, `skuModels` in same canonical configuration, per-machine allocation ≤100%, same-scan quantity/cumulative accounting. Verified by `tests/cp04-sku-recovery.test.js`; host SKU-tab model mapping remains CP06.
- Derived SKU dependency accounting — unit-validated DAG evaluation for rate, quantity, cumulative and derived values; division-by-zero scan rollback. Verified in grain fixture and non-CCPP energy conversion test. Extensive industrial KPI categories and multi-resource routing remain final acceptance.
- Operational BP/AMBP effect on products — CP03 physical machine state flows directly into CP04 SKU accounting, so AMBP unavailability drops quantities to zero while preserving totals; tested with deterministic repair.
- Recovery and deterministic replay — complete bounded input/state-hash journal, seeded scan replay, optional host-local atomic checkpoint store including RNG, PLC state, BP/AMBP and telemetry cursors. Passes restart/restore/mismatch/corruption tests. Durable rotating event history and host Timescale/Mongo integration remain CP06.
- Telemetry and backpressure — per-scan outbox, monotonic read/ack, overflow prevents scan commit, durable-writer callback only acknowledges complete persisted batches; no silent drops. Host persistence and scale validation remain CP06.
- Node-RED integration — existing disabled custom node now optionally binds the host-owned checkpoint directory; no existing UI Builder tab altered. Full new five-view additive Engine workspace remains CP05.

## CP05 cumulative implementation evidence (not yet host-accepted)

- **UI-01: New additive tab** — `ui-builder/taaib-engine/workspace.mjs`, `styles.mjs`, `host-tab-example.mjs` implement all five interactive wireframe-aligned workspaces inside a new `<taaib-engine-workspace>` Shadow DOM component. Registration is delegated to Marek's **existing** Smart Manufacturing tab registry; no existing tabs are rewritten or a new production UIBUILDER instance created.
- **UI-02: Actual wiring** — `ui-builder/taaib-engine/bridge.mjs` uses UIBUILDER send/onChange with correlation IDs; the custom Node-RED node now implements trusted `uiQuery` and `uiValidateCurrent`. Its replies include `_uib.clientId` only for recipients verified by `taaibEngineUiRoute`, with every action gated by the existing trusted `taaibEngineAuthorize` setting.
- **UI-03: Observability** — `src/cp05-ui-projection.js` produces real tenant-scoped bounded projections from committed run state, rule evaluations, machine/SKU state, sample telemetry and input journal. Replay verification calls the real CP04 execution kernel, not mocked numbers.
- **G2-01 through G2-06:** CP05 does not alter the CP04 physical or accounting kernel; its job is to expose, operate, validate, diagnose, and replay implemented semantics. Ramp/slew physical execution and comprehensive host mapping are **still final acceptance requirements**, not silently claimed complete.
- **SAF-01:** Existing source flows were not supplied and therefore could not be regression-tested. CP05 UI is opt-in, Shadow DOM styled, custom node disabled by default, host route fail-closed, no PLC physical I/O.
- **OPS-01:** Bounded volatile UI trace/history (1,500 events, 240 points/run) plus current CP04 checkpoint/outbox contracts; production historical evidence still depends on existing storage bridge.
- **Testing:** `tests/cp05-ui-backend.test.js` and `tests/cp05-browser-component.test.js` exercise all five views, actual run operations, host routing and denial, tenant isolation, escaping and UIBUILDER request correlation. `scripts/smoke-cp05.js` verifies loopback HTTP with the actual engine. Pixel-level Chromium validation was blocked by sandbox browser policy; must be performed in Marek's dev environment.

**No final acceptance, deployment authorization, or non-regression certification is implied by a completed CP05 checkpoint.**

## CP06 final integrated seed evidence and outstanding host acceptance

- **G2-01 / CP06:** `machineModels[].controls[].rampPerSecond` provides validated analog/percentage/setpoint physical command slew, with distinct PLC command and applied value, committed state `controlDynamics`, event `actuator-applied`, checkpoint and replay. Optional configuration means legacy nonramped runs retain previous state shape. Verified in CP06 water-treatment tests.
- **G2-02–04 / all checkpoints:** original compiler, branch/rule priority, symbols, variables, cross-area graph, next-scan visibility, timer/latch semantics retained. All CP01–CP05 automated tests passing unchanged.
- **G2-05 / CP03–CP06:** BP input and AMBP failure/repair alter actual machine capacity and SKU totals, with deterministic causality and explicit plant constraints. Not a CFD or transient physics simulator.
- **G2-06 / CP04–CP06:** productive and derived SKU totals from same committed scan, shared-machine allocations checked, unit/timebase validated, cross-industry water/grain fixtures passing.
- **UI-01 / CP05–CP06:** five native wired views implemented as one additive Execution Engine top-level tab, with isolated Shadow DOM and host tab-registry callback. Current host source missing; real browser pixel/route checks remain a blocking host acceptance item.
- **SAF-01 / CP06:** operation allowlist for UI, server-verified tenant/RBAC and UI target hooks, authoritative versioned source crosswalk, fail-closed telemetry writer and opt-in node. Physical PLC writes absent. Actual security, tenancy, routing and regression must be tested against host.
- **OPS-01 / CP06:** synthetic eight-area benchmark, new multi-industry water scenario, full cumulative regression and SHA-256 archive. Host SLO and long-lived rotating journal remain unqualified; cannot treat synthetic result as plant performance guarantee.

The CP06 package is **an integrated, implementation-ready development seed** requiring host-specific adapter wiring and sign-off, **not certified production-ready** in the absence of Marek's current source. Checkpoints 01–06 are cumulative engineering safeguards, not separate rollout phases.
