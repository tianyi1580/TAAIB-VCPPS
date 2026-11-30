# CP02 — Canonical Rule Language, Typed PLC State and Semantic Compiler

**Status:** Tested cumulative DEVELOPMENT checkpoint; **not** deployment-ready, no physical writes. Based on approved TAAIB–vCPPS Smart Manufacturing v1.1 architecture/Execution Engine UI Builder wireframes. The user-required six Group 2 capabilities are delivered only in **one final integrated package**, not in production phases.

## What CP02 implements

- Versioned `taaib.engine.config/1` configuration preserved (CP01 payloads still load without modification).
- Strict schema/semantic validator: missing cross-asset references, unresolved symbols, incompatible types, unknown properties/constructs, priority range violations, invalid PLC ownership, invalid analog bounds, and unsafe identifiers are **blocking errors**.
- Deterministic conditional AST interpreter for `all`, `any`, `not`, `gt`, `gte`, `lt`, `lte`, `eq`, `ne`, with single selected IF → ELSE-IF (ordered) → ELSE branch.
- Typed operand access to numeric/Boolean literals, sensors, actuator commanded values, PLC variables, global numeric symbols, and sensor-bound threshold symbols.
- Cross-PLC reads of **run-scoped** PLC variables; only the variable's declaring PLC can write it. All conditions and command values read the same pre-command scan snapshot. Writes are committed at the scan boundary and become visible to the next scan.
- Typed actuator command definitions: `binary`, `analog`, `percentage`, `setpoint`. Configured numeric ranges and units are validated. Commands change the **simulated actuator command register only** in CP02; machine response and SKU production impact are pending CP03–CP04.
- Priority resolution: higher numeric priority wins. Equal-priority commands with differing values to one target fail the entire scan atomically; deterministic lexicographic IDs break ordering ties where values agree.
- Compiled, immutable-by-cloning `configHash`, per-rule dependency/binding graph for cross-area/cross-PLC visualization, and paginated `inspect` API for the future Semantic Validation UI Builder view.
- Backward-compatible existing lifecycle, scopes, Node-RED adapter type and disabled-by-default posture. A rejected latest draft cannot accidentally be activated by using an older staged candidate.

## Canonical JSON contract

The full working specimen is `examples/config/cp02-food-packaging.json` (NOT CCPP). Core original fields remain: `schemaVersion`, `plantId`, `modelVersion`, `processAreas`, `machines`, `sensors`, `actuators`, `plcs`, `rules`, and optional `description`.

New optional typed additions are:

| Location | Added supported fields | Meaning |
|---|---|---|
| `plcs[]` | `processAreaId` | Declared PLC area for binding graph; cross-area reads remain valid |
| `machines[]` | `capacityUnit` | Engineering metadata only, no physical response yet |
| `sensors[]` | `thresholds:{name:finiteNumber}` | Sensor-local alarm/trip/symbol names; e.g. `alarm_low`, `trip_high` |
| `actuators[]` | `type:'binary'|'analog'|'percentage'|'setpoint'`, `min`, `max`, `initial`, `unit` | Binary has optional Boolean initial; numeric types require min/max/unit; percentage **exactly** 0–100 |
| `plcVariables[]` | `{id,plcId,type:'boolean'|'number',initial}` | Run-scoped PLC register, PLC writer ownership, read-access across PLCs |
| `symbols` | `{symbolId:finiteNumber}` | Global named numeric thresholds/setpoints |
| `rules[]` | optional `processAreaId`, `elseIf:[{when,then}]` | Rule area context and ordered ELSE-IF clauses |

**Typed condition grammar** (JSON objects):

- Comparison: `{op:'lt', left:{kind:'sensor',id:'S_TEMP'}, right:{kind:'symbol',id:'alarm_high',sensorId:'S_TEMP'}}`.
- Compound AND: `{all:[condition,condition,...]}`; OR: `{any:[condition,...]}`; NOT: `{not:condition}`.
- Other operand forms: `{kind:'number',value:60}`; `{kind:'boolean',value:true}`; `{kind:'variable',id:'FEED_READY'}`; `{kind:'actuator',id:'A_ENABLE'}`; `{kind:'symbol',id:'TEMP_WARN'}`.
- Boolean comparisons permit only `eq` / `ne`, not numeric ordering. A comparison must have matching operand types. Empty conjunctions/disjunctions, ambiguous AST nodes, missing references, excessive nesting, and unsupported fields are errors.

**Typed command grammar:**

- Binary actuator: `{type:'binary',actuatorId:'A_ENABLE',value:true}`.
- Percentage: `{type:'percentage',actuatorId:'A_VALVE',value:60}`.
- Analog or setpoint: `{type:'analog',actuatorId:'A_SPEED',value:120}` or `{type:'setpoint',actuatorId:'A_TEMP_SP',value:{kind:'symbol',id:'TEMP_SP'}}`.
- PLC register: `{type:'setVariable',variableId:'FEED_READY',value:{kind:'boolean',value:true}}`.
- For all commands, `value` may be a correctly typed reference. Dynamic numeric values are **range checked at execution** as well as type-checked at validation (unknown future sensor readings cannot be statically range-proven).

A rule has `id`, `plcId`, `priority` (integer 0..1,000,000), `when`, `then:[]`, `else:[]`, optional `elseIf:[]`, `processAreaId`, and `description`.

## Scan semantics (explicit)

1. Receive authorized run-scoped `step` with optional validated `sensorUpdates`.
2. Clone the current run state and apply sensor input changes to the tentative state.
3. Freeze the input snapshot for **all** PLC/rule evaluations this scan.
4. Iterate rules in descending priority and ID ascending order. Each rule evaluates exactly one of `then`, ordered `elseIf` matches, or `else`. An empty ELSE executes **no action**; it never automatically turns outputs off.
5. Resolve each action value **against the same read snapshot** (there is no incidental Node-RED message-order visibility). Check dynamic ranges and type correctness.
6. Stage and arbitrate target commands; equal-priority contradictory commands reject the scan. Only owning PLC may write declared variables.
7. On success, atomically commit actuator command registers, PLC variables, event list, rule-branch decisions, scan ID, and simulation time. Cross-PLC reads see those committed values at **the next scan**.
8. On error, no partial state changes, sensor input updates, command events, or time increments from the failed scan are persisted.

**Multi-step nuance:** `step(count:N)` commits **each individual scan atomically**. If scan K fails, earlier completed scans 1..K−1 remain committed; the failed scan commits nothing. This API is **not** an all-or-nothing N-cycle transaction.

**Initial-state semantics:** Binary actuator defaults to `false` if no initial value; numeric actuators default to declared minimum. All PLC variables initialize from their declared `initial` values. Missing/invalid inputs are blocked rather than coerced.

## Node-RED custom node usage and UI Builder preparation

The existing custom-node type `taaib-vcpps-execution-engine` remains unchanged; package version is `0.2.0-cp02` and the actual runtime imports the upgraded compiler/engine automatically. It has one trusted backend input, reply output, and event output. **It remains disabled by default** and requires the server-resolved authorization hook documented in `INTEGRATION_CONTRACT.md`; no flow, auth, UI Builder tab, or existing host configuration is overwritten.

New operation: `inspect` with `{operation:'inspect',tenantId,vcppsId,stage:'draft'|'active',offset:0,limit:100}` returns `{engineVersion,stage,configHash,modelVersion,semanticSummary,total,offset,limit,bindings:[...]}`. This API provides paginated reference data for Semantic Validation and configuration lineage UI; a host must authorize it exactly as it authorizes other engine calls. Maximum `limit` is 500.

`validate` and `load` return `ruleCoverage` + `semanticSummary`, while a valid `compile` produces `bindingGraph:[{ruleId,plcId,processAreaId,reads,outputs}]`; for each resolved read, `crossPlc` and `crossArea` flags may be present. Cross-area reference detection uses configured PLC/rule area and the current sensor/machine/process area relationship. This is configuration-reference verification, **not** yet full physical routing / graph propagation (CP03).

The UI Builder app will later add one **additive** top-level Execution Engine tab with Overview, Semantic Validation, Live Execution, Trace & Diagnostics, and Replay & Performance. CP02 exposes the backend rule compiler needed for those views; none of those screens is claimed delivered yet. Existing Rules/Behavior Profile/AMBP/SKU/Process Areas/Protocol/Review & Edit tabs remain authoritative.

## Tests and practical limitations

Run from the package root with Node.js >=20:

```bash
npm run check
```

Includes CP01 baseline tests, CP02 compiler/rule/run/authorization tests, original sandbox smoke, and food-packaging smoke. There is **no** external runtime/server/db dependency for this isolated QA.

CP02 **does not** yet implement PLC timers or latches, cross-area process routing physics, machine/plant state resolvers, AMBP reliability failure/repair, BP-generated sensor trajectories, actuator slew/ramping, command-to-capacity transformation, productive/derived SKU accounting, durable checkpoint/replay, streaming telemetry, production UI Builder screens, or Marek's live code integration. Unknown fields for these capabilities must fail validation. Nothing emitted in CP02 grants authorization to a real PLC output.

The source schema here is a canonical **seed** format: integration with Marek's actual Excel/Addendum_2 columns and existing Node-RED UI Builder model must be adapted using authoritative source mappings, not invented from screenshots. Final non-regression cannot be declared without those host artifacts and golden reference runs.
