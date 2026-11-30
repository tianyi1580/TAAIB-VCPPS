# Final Group 2 release acceptance gates and zero-regression rollback

**Status: Not certified against Marek's host**. These are mandatory host sign-off gates. Automated seed checks are supporting evidence, not authorization to deploy.

| Gate | Required evidence | Acceptance | Reject / rollback trigger |
|---|---|---|---|
| Baseline preservation | Hashes/export of current Node-RED flows, existing UIBUILDER src, package locks, settings (minus secrets), working version | Exact baseline recoverable and existing tabs unchanged | Missing restorable baseline |
| Semantics | Mapping of every supported No-Code PLC row, symbols, ELSE/ELSE-IF, timers/latches, cross-area/PLC reads | Rule coverage 100% of **supported** source definitions, unsupported source rules blocked with actionable diagnostics | Silent dropping or defaulting of unsupported logic |
| Physical behavior | Calibrated example cases for analog commands, stepwise/ramped derates, machine fail/repair, upstream constraints | Command vs applied state and SKU production causally consistent | Controls do not affect actual achievable output |
| SKU accounting | Concurrent productive/derived SKU tests, shared capacity, units/timebase, cross-dependencies | No over-allocation, no double-counting; all derived SKUs use same committed scan | Inconsistent timebase, circular graph or unit mismatch |
| Source revision | AAS/Mongo scaffold revision and Smart Manufacturing revision captured at compilation | Exact matching source revisions, approved model/config hash, no untrusted raw browser config | Revision drift or unresolved asset links |
| Identity & tenant | Authenticated and unauthenticated browser sessions, same/other tenant, authorized/unauthorized operation matrix | No cross-tenant or cross-client responses; no trusted client ID derived from browser text | Any broadcast of sensitive replies / forged access |
| Physical I/O | Explicit negative test for execution commands and live PLC adapters | No direct physical PLC writeback; existing Machine I/O Switch untouched | Any newly enabled physical write path |
| Node-RED UI Builder | Five new views on actual current host app, wide/narrow screens, keyboard/accessibility, navigation roundtrips | Only additive Execution Engine tab; unchanged existing tab state/layout/styles | Existing Smart Manufacturing module altered or broken |
| Simulation scheduler | Concurrency + reconnect + pause/resume tests | Single server-owned clock; deterministic scan-boundary state and version lock | Duplicate scans, race or unintended real-time control |
| Telemetry / recovery | Idempotent DB writer, network failure, rollback, checkpoint after restart, journal/backpressure, retention | Durable commit before ack; restart in PAUSED state; no loss or silent journal drop | Unacknowledged data discarded, stale restart |
| Performance | Realistic maximal plant/rule/tenant run loads; capture p50/p95/p99 scan duration, heap, queue depth and storage latency | Set and meet plant-specific SLO; synthetic benchmark not proof of SLO | Unbounded queue, OOM, unacceptable latency |
| Deployment/rollback | Restore rehearsal of full original flows/source/settings; developer and operator sign-off | Fast rollback proven, with old tenant runs preserved or safely paused | Restoration fails or existing feature regressions |

## Safe installation and verification sequence (one deployment, no phased production releases)

1. Work in a new feature branch / isolated test Node-RED `userDir`. Save, label and hash existing baseline. Do not touch protected startup scripts or platform deployment mechanics.
2. Install package locally, import **disabled** connector, add host settings callbacks, mount one new UI Builder tab. Do not activate before server auth is proven.
3. Export source-model artifacts from the existing Smart Manufacturing storage and test `scripts/verify-host-export.js`. Fix mapping errors in the host adapters; do not modify canonical source rows to merely satisfy the compiler.
4. Run `npm run check` and `npm run bench:cp06`, then run golden scenarios for CCPP, grain/food and water; assert full rule coverage, cross-machine effects, telemetry integrity and deterministic replay.
5. Run UI Builder browsers on the actual app against five approved wireframes. Verify existing tabs before and after new-tab mount/unmount, browser reconnection, two simultaneous users and tenant changes.
6. Exercise transient storage failures and recovery **before** enabling any long-lived runs. Confirm operational journaling/rotation/retention and the manual restart path.
7. Obtain engineering + platform operator sign-off. Enable exactly one new execution node and scheduler integration with existing rights. Capture rollback readiness and before/after metrics.

## Rollback instructions

- Immediately pause/stop the **new isolated simulated** Group 2 runs and stop host scheduling new `step` messages to the extension.
- Disable the additive Node-RED connector tab and the custom engine node. Restore the previous Smart Manufacturing tab registry registration and remove/disable only the added Execution Engine tab route and `src/taaib-engine/` folder.
- Restore the previously exported existing flows and UIBUILDER source **only if** host behavior has changed; avoid broad file replacement if the addon can be cleanly disabled.
- Restore prior server settings callbacks and package registration. Keep the original configuration/AAS/Mongo data unchanged. **Do not delete durable evidence or overwrite old checkpoints.**
- Re-run the original golden functional tests and existing UI tab comparison. Confirm old platform returns to the exact baseline. Log incident/correlation IDs and telemetry cursor.

## Explicit remaining host blockers

The actual Marek repository, current Node-RED/Node.js and UIBUILDER versions, host tab registry, real production auth/session code, AAS/Mongo field shapes, Timescale telemetry writer and checkpoint/rotation services were not supplied. Accordingly **neither plug-and-play into his specific live codebase nor host non-regression can be certified from this sandbox**. The integration is intentionally opt-in so these gaps do not silently break the existing product. This is a comprehensive code-bearing seed, not a proven production deployment.
