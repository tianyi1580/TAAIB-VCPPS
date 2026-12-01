# CP06 server integration: security, source contracts, storage and replay

## Identity and browser targeting

`integration/host-hooks.js` exposes three matching Node-RED settings hooks. The deployer must supply `verifyAuthenticatedSession`, `checkPermission` and `readCurrentConfiguration` using the existing backend identity authority. Returned verified session shape: `{principalId,tenantId,vcppsIds:[...],verifiedClientId}`. The **actual server** is responsible for associating `verifiedClientId` with the authenticated UI Builder socket/tab. The client ID must be returned from its secure session registry rather than echoed from `msg._uib` or `msg.payload`. The code checks tenant/vCPPS membership and per-operation permissions; invalid operations, denied scopes and missing sessions fail closed. The UI cannot invoke `load`, `validate`, `readTelemetry`, `ackTelemetry`, `restore`, or `telemetryPublish` directly. Use the trusted host `uiValidateCurrent` resolver for published master data.

UI Builder v7 supports client-targeted `_uib.clientId`, tabId/pageName and socket routing; host must verify supported client API and routing behavior in its actual version, and specifically test that `_uib` targeted reply messages reach existing `onChange('msg')` listeners. See the vendor's UIBUILDER documentation. Do not connect output 1 to an unfiltered global broadcast stream if verified route behavior cannot be established.

## Configuration conversion without altering existing tabs

`integration/host-config-resolver.js` accepts two authoritative host-sourced projections with a shared as-built revision. It allows explicit per-array `mappers` for noncanonical data but does not guess Excel columns, silently discard unsupported expressions, or query ERP CRM SQL. All six required arrays are validated against compiler schema, cross-references, units, limits and permission scope.

Example of accepted source projection for a native as-built scaffold: `{plantId:'P1',revision:'scaf-r12',processAreas:[...],machines:[...],sensors:[...],actuators:[...],plcs:[...]}`. Smart Manufacturing: `{plantId:'P1',scaffoldRevision:'scaf-r12',modelVersion:'sm-r26',rules:[...],machineModels:[...],bpProfiles:[...],ambpProfiles:[...],skuModels:[...]}`. The returned canonical object is **read-only** from the source database's perspective. Node-RED engine `load` compiles this snapshot into a version hash, it does not write back to current UI Builder configuration tabs.

## Storage, telemetry and journal limits

The custom Node-RED node's server-only `telemetryPublish` command invokes `integration/publish-telemetry-batch.js`, reads a bounded contiguous outbox batch, supplies an idempotencyKey per record, calls existing `taaibEngineWriteTelemetryBatch` and acknowledges only after **full durable commit**. A partial commit or error leaves all records unacknowledged. This is **at-least-once** delivery: the host must implement idempotent upserts using the provided key. If a single node/process crashes *before* local checkpoint, volatile data can be lost; high-availability production services must use existing platform journal/event persistence. The bounded outbox and in-memory replay journal intentionally reject new scans when full; neither is an infinite production historian.

`checkpoint`/`restore` use optional host-provisioned absolute local directory and atomic envelope digest. The restored run is **paused**, version and config hash are checked, and exact RNG, BP/AMBP, PLC timers/flags, control ramp dynamics, SKU totals and telemetry cursors are preserved. Restores do not schedule or write physical PLCs. If a deployment requires multi-node recovery and journal rotation, Marek must bind/extend the production persistence backend and verify durability before enabling long runs.

## Ownership and no-regression boundaries

- Existing Node-RED UI Builder contains the new tab; existing tabs stay authoritative.
- Existing Node-RED flow integration and Master I/O Switch retain their old roles; no direct device control added.
- Existing AAS/Mongo and Timescale boundaries remain; seed supplies adapter ports, not alternate data authorities.
- The server-only Node-RED host hooks must **never** be loaded as browser-side JS.
- **No production approval** without current host code and complete golden-flow verification.
