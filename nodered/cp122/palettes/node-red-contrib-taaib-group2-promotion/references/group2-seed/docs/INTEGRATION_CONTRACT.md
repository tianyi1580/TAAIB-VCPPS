# CP01 Node-RED boundary and eventual UI Builder contract

## Architectural ownership

Existing Smart Manufacturing Node-RED UI Builder tabs remain authoritative for user-edited Rules, Sensor Behavior Profiles (BP), Machine AMBP profiles, SKU definitions, process areas, protocols, and review/edit. The new Engine tab consumes validated, versioned **server-side** configuration and exposes controls and evidence.

The engine is a reusable Node-RED module (`taaib-vcpps-execution-engine`) with a pure execution core. It **does not** connect directly to any physical PLC/I/O. Node-RED retains the orchestration/protocol role. No new tenant identity provider, frontend app, parallel data store, or direct ERP SQL integration is introduced.

## Node-RED custom node

Palette label: `vCPPS Engine`. Node type: `taaib-vcpps-execution-engine`. Input: one trusted backend message. Output 1: one reply; output 2: zero or more events. The node is disabled by default. An imported example tab is also disabled.

**Input:** `msg.payload` is a JSON-compatible object. Required for non-health operations: `operation`, `tenantId`, `vcppsId`; run operations also require `runId`. `correlationId` may be supplied at top level. Supported CP01 operations:

| Operation | Additional request fields | Result |
|---|---|---|
| `health` | none | `engineVersion`, `productionReady:false`, run count |
| `validate` | `configuration` | validation errors + rule coverage |
| `load` | `configuration` | staged draft hash or issue list; active version unaffected on error |
| `activate` | optionally `expectedConfigHash` | active immutable package version; refuses if active run |
| `createRun` | `runId`, optional `periodMs` | ready run snapshot |
| `start`, `pause`, `resume`, `stop` | `runId` | lifecycle change + snapshot |
| `step` | `runId`, optional `count`, optional `sensorUpdates` | bounded deterministic scan, snapshot + events |
| `snapshot` | `runId` | current run snapshot |

**Reply:** `topic:'taaib.engine.reply'`, `correlationId`, `payload:{ok:true,operation,result}` or `{ok:false,error:{code,message}}`. CP01 adapter deliberately strips original browser message fields and any raw credential headers. **A trusted host adapter** must match replies to browser sessions: the engine node itself does not broadcast replies to all UI Builder clients.

**Event:** `topic:'taaib.engine.event'`, `context:{tenantId,vcppsId,runId}`, `payload:{id,scanId,simTimeMs,type,actuatorId,previous,value,ruleId}`.

## Host authorization is mandatory

The Node-RED **server settings** must supply a function `taaibEngineAuthorize({msg,nodeId,operation,context})` that returns `true` only after verifying the **trusted authentication/session context established by the existing server side**, and resolving tenant/vCPPS membership and operation-specific permissions from authoritative host mechanisms. This hook is not a browser `role` string checker.

Do not grant permission based on `msg.role`, `msg.payload.tenantId`, an unsigned browser `principal`, or any other spoofable field. The hook must compare requested `tenantId`/`vcppsId` with the server-resolved scope. Route management is a host responsibility. Host rejection and missing hook both **fail closed**.

`integration/host-authorization-deny-all.js` is a deliberately non-functional secure placeholder, not a production authorization provider. Until Marek attaches the existing auth machinery, the custom node cannot accept any commands, even health checks.

## CP01 configuration schema (deliberately narrow)

`schemaVersion:'taaib.engine.config/1'`, `plantId`, `modelVersion`, `processAreas:[{id}]`, `machines:[{id,processAreaId,ratedCapacity}]`, `sensors:[{id,machineId,value}]`, `actuators:[{id,machineId,type:'binary'}]`, `plcs:[{id}]`, `rules:[{id,plcId,priority,when,then,else,description?}]`.

Conditions in CP01: `when:{op:gt|gte|lt|lte|eq|ne,left:{kind:'sensor',id},right:{kind:'number',value}}`; commands: `{type:'binary',actuatorId,value:boolean}`. The single selected branch fires. Priority sorts high first, ID is deterministic tie-break; contradictory equal-priority commands reject the scan **atomically**. For control semantics beyond this minimal core, compilation must reject rather than silently drop rules.

This seed model is **not** intended as a final canonical Group 2 schema. Next checkpoints extend this model in a versioned, backward-compatible way, preserving documented semantics and compatibility gates.

## UI Builder integration target (not yet delivered in CP01)

The **existing** UI Builder shell gains exactly one top-level tab **Execution Engine**, positioned after Review & Edit in the wireframe. It contains **five subviews**: Overview; Semantic Validation; Live Execution; Trace & Diagnostics; Replay & Performance. Use existing UI Builder client ↔ Node-RED message transport with a secure host-side adapter and tenant-aware reply routing. Existing configuration and dashboard tabs are not replaced or given a competing master-data store.

The rendered wireframe images depict UI structure and sample data; do not copy example timestamps, KPI values, device counts or screen names as operational truth. Physical PLC writeback controls shown in wireframes are conceptual only; simulation must never bypass the existing Machine I/O Switch authorization boundary.

## CP02 additions (development contract only)

- Package version `0.2.0-cp02` retains the exact original custom node type and secure two-output adapter.
- Config `taaib.engine.config/1` remains compatible; optional `plcVariables`, `symbols`, typed actuator attributes, sensors.thresholds, PLC area relationships, and rule.elseIf are now supported. See `CP02_RULE_LANGUAGE_AND_EXECUTION.md`.
- New operation `inspect` is a trusted backend command that returns paginated rule-reference bindings and semantic summary for either staged (`draft`) or `active` configuration. It is never a public unauthenticated endpoint.
- Action values are simulated command registers. They MUST NOT be routed directly to a physical PLC or interpreted as validated machine-production response.
- Host auth hook must resolve tenant/vCPPS membership and authorize `inspect` as well as `validate/load/activate/createRun/step/...`.
- On invalid latest configuration load, activation is blocked even if an earlier valid draft remains staged. Explicitly resubmit a corrected valid draft.

## CP04 extension — production accounting, recovery and telemetry

The existing two-output custom Node-RED node and authoritative host authorization requirements remain unchanged. New operations (`checkpoint`, `restore`, `replay`, `readTelemetry`, `ackTelemetry`) are **not** public browser endpoints. They must be mediated by the same existing authenticated server-side UI Builder adapter used for previous commands. Mutation or recovery authority cannot be inferred from untrusted `msg.payload` fields.

`RED.settings.taaibEngineCheckpointDirectory` is the only supplied local recovery location; it must be provisioned by the host operator and be an absolute directory. The directory is never obtained from `msg`, `request`, or client state. No setting = unavailable recovery operations; the disabled custom node creates no files. A user-supplied `restore` request only selects its authorized tenant/vCPPS/run tuple, never arbitrary bytes/paths.

The new `readTelemetry`/`ackTelemetry` host contract uses monotonically increasing sequence numbers. The adapter in `integration/publish-telemetry-batch.js` gives Marek a direct callback point for TAAIB's existing durable TimescaleDB/MongoDB stack; it must be supplied with a **trusted idempotent writer** that confirms full durable commit before ack. A Node-RED message output alone does not count as durable storage. Local checkpoint snapshots are a recovery seed rather than a substitute for the current persistence pipeline. See `CP04_SKU_DURABLE_RECOVERY_AND_TELEMETRY.md`.

## CP05 additive five-view UIBUILDER contract

The actual ready-to-mount component, client bridge, optional host registration adaptor, disabled Node-RED connector example, and full wiring guide are in `ui-builder/taaib-engine/`, `integration/flows/CP05-additive-engine-links.json` and `docs/CP05_UI_BUILDER_INTEGRATION_AND_WIRING.md`.

`uiQuery` returns one of `overview`,`validation`,`live`,`trace`,`replay`,`runs` projections from authorized run/config state, never a second master data store. `uiValidateCurrent` obtains server-authoritative configuration through the required Node-RED setting `taaibEngineResolveConfiguration`. When messages have `topic:'taaib.engine.ui.request'`, the mandatory host `taaibEngineUiRoute` must return a **verified** recipient `clientId` before execution. Result response carries `_uib:{clientId:...}` from that trusted resolver. The existing `taaibEngineAuthorize` hook is still mandatory and is responsible for per-operation tenant/run RBAC. The disabled-by-default custom node must not be wired to existing Smart Manufacturing UIBUILDER or enabled until those hooks are installed and host acceptance has passed.

The all-five-view preview is a **local simulation fixture only**, not an alternate production application. The front end uses the same existing UI Builder client's `send`/`onChange('msg')` messaging primitives and is designed to occupy one added `Execution Engine` tab in the current Smart Manufacturing shell.
