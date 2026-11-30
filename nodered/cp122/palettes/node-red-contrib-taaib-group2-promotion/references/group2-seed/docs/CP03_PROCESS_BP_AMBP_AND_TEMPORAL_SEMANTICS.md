# CP03 — process-response, BP, AMBP, timer and latch execution contract

**Status:** implementation seed, not a deployable standalone TAAIB feature. Designed for **one final integrated Group 2 rollout** after CP04–CP06. No existing Smart Manufacturing UI Builder tabs or Node-RED flows are replaced.

## Backward compatibility and activation

- Existing `taaib.engine.config/1` schema and the original CP01/CP02 fixtures remain accepted, with optional CP03 fields **absent by default**. The existing custom node type `taaib-vcpps-execution-engine`, host authorization hook, reply/event outputs, and disabled default are unchanged.
- The package/capability version is `0.3.0-cp03`. The `engineVersion` field intentionally remains `0.2.0-cp02` until coordinated version-contract migration, preserving CP02 contract tests. New `capabilityVersion` identifies this CP03 implementation. Do not advertise v0.2 as production stability.
- Every added CP03 field is explicit and strictly validated. Unknown configuration, unknown action types, invalid units/ranges, unresolved references, conflicting resource owners, invalid timer/latch usage, cyclic process flows, and more than one AMBP/BP per target are rejected **before activation**. Runtime range conflicts reject an entire scan, including RNG and profiles.

## Configuration sections (all optional)

| Section | Fields | Semantics |
|---|---|---|
| `machineModels[]` | `machineId`, `efficiency` [0,1], `controls[]`, `upstream[]` | Explicit response for machine production capacity, not a universal physical law |
| `controls[]` | `actuatorId`, `effect`, optional `exponent` | Typed actuator to physical model bindings; actuator must belong to modeled machine |
| `upstream[]` | `machineId`, `ratio` | Acyclic dependency. Capacity cannot exceed any required upstream achievable capacity times the ratio; source and target units must currently match |
| `bpProfiles[]` | `id`, `sensorId`, `kind`, `base`, optional shape/bounds | Per-scan sensor observations: `constant`, `sine`, or seeded `uniform` |
| `ambpProfiles[]` | `id`, `machineId`, `distribution`, `repairMs`, optional `enabled` | Operational failure/repair; fixed or sampled Weibull time to failure; only applies when explicitly configured/enabled |
| `plcTimers[]` | `id`, `plcId`, `mode`, `presetMs`, `when` | TON non-retentive and RTO retentive on-delay; input evaluated each scan; committed status visible next scan |
| `plcLatches[]` | `id`, `plcId`, `initial` | PLC-owned latched Boolean flags, next-scan visibility |

### Supported control effects

- `gate`: Boolean false stops machine (status `TRIPPED`), true permits operation. **Only** an explicitly bound gate impacts machine operation.
- `capacityFraction`: numeric percentage or normalized analog command, optionally raised to a configured exponent (0.2..5), bounds achievable rate to rated × fraction^exponent.
- `derateFraction`: subtract rated × fraction^exponent from effective capacity.
- `derateAbsolute`: subtract the actuator numeric value, provided the actuator engineering unit equals the machine capacity unit.
- `capacitySetpoint`: cap achievable capacity at a numeric setpoint (same engineering units).
- Model efficiency scales the base rated capacity. Capacity cannot exceed rated; multiple constraints compose deterministically. Inter-machine `upstream` constraints propagate in topological order and enforce the most restrictive dependency.

**Physical-model fidelity limitation:** this is a declared, engineer-configured, bounded operational approximation; real valve opening is not presumed proportional to flow unless the engineer binds an appropriate response model. No CFD, turbine transient simulation, electrical network calculation or physical plant calibration is claimed. Machines without explicit `machineModels` are not assigned fabricated production rates.

### Sensor BP behavior

- At each scan, a BP generates a sensor observation at the new simulation time; `sine` uses a period/phase and `uniform` uses the seeded per-run RNG. Bounds clamp generated values.
- Explicit host `sensorUpdates` override generated values **for that scan only**; the engine records the source and does not overwrite the BP definition. This prevents hidden profile values overriding trusted current observations.
- BP values can influence PLC conditions and therefore production only through configured rules and bound machine response models. A BP profile alone does not automatically trip equipment.

### Machine AMBP behavior

- A fixed failure model trips when healthy-age reaches `failureAfterMs`; Weibull times are sampled deterministically from the configured `shape`, `scaleMs` and `rngSeed`. The profile is optional and `enabled:false` disables its effects.
- During a failure the modeled machine becomes `UNAVAILABLE` and contributes **zero** achievable capacity. Repair occurs when `repairMs` elapsed. A recovered machine samples its next failure interval and resumes only if permitted by current PLC commands/process constraints.
- `ambp-failure`, `ambp-recovery`, and `machine-state` events carry the actual machine/AMBP sources; reliability must not be treated as dashboard-only telemetry. Failure and trip are distinct causes. The cycle state is versioned per tenant/vCPPS/run.
- AMBP distributions model runtime-to-failure as an independent renewal process. This does not yet include maintenance decisions, degradation-driven continuous derating, or industry-specific wear physics; these require explicit later model extensions, not hardcoding CCPP.

### PLC timers and latches

- Conditions add `{kind:'timer',id,property:'done'|'elapsedMs'}` and `{kind:'latch',id}`. Timer/latch writes are visible at the next scan boundary, consistent with CP02 cross-PLC variable semantics.
- Actions add `{type:'setLatch',latchId}`, `{type:'resetLatch',latchId}`, and `{type:'resetTimer',timerId}`. Only owning PLC can issue them. Same-target contradictory equal-priority writes are rejected atomically; higher-priority commands win.
- `TON` accumulates time while its enabling expression remains true and resets elapsed/done on false. `RTO` accumulates while true and retains elapsed/done while false until reset. Timebase = selected simulation `periodMs`, **not** wall-clock time.
- Zero/invalid timer presets, unsupported timer types (e.g. `TOF` or `TONR` imported as arbitrary tags), unresolved references, or cycles in machine routing are blocking diagnostics. Do not silently map incompatible industrial timer semantics onto these primitives.

## Deterministic scan sequence

1. Clone last committed scan. Compute next logical clock and create a scan-local ordered event buffer; there is no mutation of previous committed state.
2. Generate BP observations; validate/merge trusted external sensor updates with explicit override precedence.
3. Freeze a rule read snapshot: existing PLC variables, timer outputs, latches, and actuator values are those from the last committed scan, while current BP/external observations are available to rule conditions.
4. Evaluate ordered PLC rules/branches, arbitrate typed commands by priority, reject contradictory equal-priority commands, apply accepted actuator/variable/latch writes.
5. Advance/resets timers, simulate operational AMBP failures/repairs using the run-scoped RNG, then propagate the configured machine/process capacity graph.
6. Commit the scan atomically and expose the current-state snapshot and event list. Rules, BP sources, timer/latch transitions, machine availability, operating modes, cause descriptors, and source references can be inspected.

Multi-count `step` calls commit *each valid scan*; if a later scan fails, earlier scans remain committed. CP04 will add durable checkpoints/event histories and production SKU outputs; CP05 will present the evidence in the new Node-RED UI Builder Execution Engine tab.

## Evidence contract and limitations

- Current `snapshot.ruleEvaluations` reports selected branch and up to 64 observed rule operands, including BP source IDs where applicable. Observed bindings are bounded and flagged as truncated, never silently claimed complete.
- Current `snapshot.machineStates` exposes rate/unit/status and structured causes (`plc-gate`, `control-capacity`, `control-derate`, `control-setpoint`, `ambp-failure`, `upstream-constraint`). `step.events` include profiles, overrides, PLC command changes, timer and latch changes, AMBP failures/recoveries, and machine-state changes.
- This is **deterministic operational execution evidence**, not AI inference or verified causal attribution of actual plant KPIs. The root-cause UI and Intelligence Layer must distinguish simulation-generated causes from measured plant causes.
- Events are scan-local at CP03, not yet a durable audit log. CP04 must add committed history, replay, checkpoints, storage/telemetry and multi-SKU accounting.

## Test target

Run `npm run check` and `npm run smoke:cp03` on Node.js 20+. CP03 tests cover non-CCPP grain packaging, timers/latches, failure/repair effects, capacity/derating, upstream propagation, BP override and seeded replay, compile-time and runtime fail-closed behavior, and all prior CP01/CP02 regression tests. This does **not** establish regression freedom in Marek's live Node-RED flows, which have not been supplied.
