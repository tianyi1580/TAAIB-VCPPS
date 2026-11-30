# Safety and regression contract

1. **Never mutate Marek's current Smart Manufacturing deployment just by installing seed files.** Custom node defaults to off; example tab and debug nodes default to disabled. No startup scripts, protected Node-RED host flows, AAS schema, databases, or existing UI Builder screens are modified here.
2. **Server-origin identity only.** Browser payloads, JWT-like strings copied into messages, and `role` / `tenantId` values claimed by a UI client are not authorization. A host-side hook must verify identity, tenant/vCPPS/run scope, and operation permissions from the current authoritative auth/session system.
3. **No physical PLC writes.** There is no physical I/O adapter in CP01. Future adapter connections must retain protected Machine I/O Switch authorization and must never infer physical authority from simulation start or actuator commands.
4. **Fail closed.** An unsupported rule expression, unknown binding, invalid value, conflicting equal-priority command, missing host verifier, or wrong run scope cannot be silently ignored or treated as false.
5. **No claim of accurate production yet.** CP01 is a skeleton for logic, lifecycle and event handling. The complete engine must have machine response models, BP/AMBP operational effects, and SKU/KPI attribution before production-facing use.
6. **Regression evidence.** Automated CP01 tests demonstrate behavior of this isolated seed alone. Real non-regression requires baseline source, current Node-RED/UI Builder versions, golden-run fixtures, and staged integration tests from Marek's codebase.
7. **Resource safety.** CP01 bounds run contexts and requested steps, and uses a single authoritative writer per run. Later checkpoints must add data limits, durable checkpointing, performance budgets, and DoS/overflow protection before final acceptance.
8. **UI Builder mounting.** Insert a single Execution Engine tab after Review & Edit; do not rewrite SKU, Process Areas, Rules, BP, AMBP, Protocol, Review & Edit, or dashboards. Reuse current UI Builder styling, tenant selection, route mounting, and auth.

## CP02 added guarantees and boundaries

CP02 adds lexical identifier restrictions against prototype-related keys; bounded rule AST/command structures; strict type/ownership/range checks; scan-wide commit-or-reject for each individual scan; next-scan cross-PLC variable visibility; paginated, host-authorized reference inspection; blocked activation after the latest draft failed validation. No real PLC writeback is provided. CP02 has **not** yet validated compatibility or non-regression in Marek's unprovided live Node-RED/UI Builder flows.

## CP04 review boundary

No host flows or existing UI Builder tabs changed. The Node-RED custom node remains disabled by default and the authorization hook remains fail-closed. Optional local checkpoint directory comes from trusted server settings only, never UI requests. Checkpoints are scoped to tenant/vCPPS/run and gated to a matching immutable active configuration hash and kernel version. State is not auto-resumed after restart. The digest guards accidental corruption, **not malicious host-filesystem modification**; production OS/backup hardening and host-specific review are still needed. CP04 storage publishing is an interface contract, not installed Timescale/Mongo code. Before production, Marek must verify auth, retention, journal rotation, resource pressure, physical I/O switch boundaries, and his golden-flow regression suite.

## CP05 additional trust and UI boundaries

- New browser UIBUILDER topic `taaib.engine.ui.request` cannot execute without BOTH a trusted `taaibEngineAuthorize` approval and `taaibEngineUiRoute` recipient validation. UI replies are never emitted to an unaddressed broadcast channel when the route is unavailable.
- UIBUILDER replies contain only a host-confirmed `_uib.clientId`; do not derive identity or permitted tenancy from client-controlled data. The bridge uses bounded correlated responses with a timeout and does not forward tokens in the UI payload.
- `uiValidateCurrent` invokes an explicit trusted server-side current-configuration resolver. Browser-supplied configuration does not become the authoritative PLC/BP/AMBP/SKU model.
- Shadow DOM scoping isolates component styles from host tabs; adding the tab requires an explicit host mount callback. Copying the component files alone has no effect on current pages.
- The loopback fixture server is **for testing only**, binds to 127.0.0.1 and must never be mounted as a production route or treated as a substitute for existing platform authentication.
- Client trends/trace are memory-limited and are not durable audit evidence. The production host must integrate existing telemetry/Timescale/Mongo retention, tenant isolation, and report permissions before final use.
