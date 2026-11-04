# Smart Manufacturing / Node-RED configuration contract (for AI)

Use this file as the **only allowed output schema** when generating Smart Manufacturing (PLC Logic UI) configuration from a vCPPS scaffold.

Source of truth (re-checked against code):

- Save payload: `endpoints/plc-logic/index.js` (`buildPayloadForSave`)
- Runtime: `nodes/plc-logic-subflow/evaluate-rules.js`, `simulate-sensors.js`, `simulate-actuators.js`, `material-flow.js`
- Live Mongo dumps used as ground truth:
  - `test-example/data/grain-official/working-plc-logic/sprite.json` (running Sprite Line)
  - `docu/example.json` in TAAIB-vCPPS (running tire/mixer)
  - `code/data/10112025/production/grain-cereal-test-example.json` (linked / time-based BP)

Loadable gateway-test pack (Create Simulation checkbox **Prefill gateway test simulation** / `GWT_*`):

- `docu/Smart_Manufacturing_Gateway_Test_Pack.xlsx` — editable sheets matching this contract
- `docu/Smart_Manufacturing_Gateway_Test_Pack.json` — same pack as AI output shape
- PLC Logic SKUs tab: **Load Smart Manufacturing pack** (built-in) or import the xlsx/json

Do **not** invent fields from Excel support-structure workbooks, AAS paths, MQTT topic maps, BoundedNormal prose, OPEN/TRIP/MODULATE commands, ELSE branches, or Intelligence Layer / HIL text. Those are not stored by this UI.

**Runtime vs UI:** the PLC Logic tabs store more than the subflow evaluates. Generate the UI shape (so Commit/load round-trips), but only the fields marked “runtime uses this” actually change simulation.

---

## How to prompt the model

Give the model, in this order:

1. This contract.
2. A **catalog** extracted from the scaffold (not the full AAS package): SKU ids/names, process area ids/names, machine ids/names, sensor ids/names + `from`/`to`/`unit`, actuator ids/names + `from`/`to`/`unit`, PLC ids.
3. Optional: human intent (English IF/THEN, alarm bounds). Translate only what fits the enums below. Put leftovers in `comment`.

Ask for **one JSON object** matching “AI output shape” at the bottom. No markdown, no extra keys.

---

## What already exists (do not recreate)

`create_vcpps` already copies plant topology from `SimulationHistory`:

- `data.processAreas[SKUn][]` with `id`, `name`, `machineries[]`, nested `sensors[]` / `actuators[]`
- `data.plcs[]`
- SMIDs, `skuProduction` volume/time seeds
- `plcLogic: []` empty
- machines usually have **no** usable `mbpConfig` / `ambp`

AI must **patch** that document. Keep existing `id` / `name` values. Do not add/remove/rename process areas, machines, sensors, or actuators.

---

## Identity rules (critical)

Do **not** write dotted tags like `P1.M1.S1` into rules. Sensor state is keyed `sensorStates[pa.id][machine.name][sensor.id || sensor.name]`.

| Field | Required value | Runtime lookup |
|---|---|---|
| `condition.processArea` / `action.processArea` | process area **`id`** (`"P1"`) | `evaluate-rules` also accepts PA name when finding config, but then reads `sensorStates[cond.processArea]` which is keyed by **id**. Using the name here silently fails. |
| `condition.machine` / `action.machine` | machine **`name`** (`"Liquid Filler"`) | `m.name === action.machine` only — **id will not match** |
| `condition.sensor` | sensor **`id`** recommended for generated packs (UI stores the name; both work) | `s.name` or `s.id` |
| `action.actuator` | actuator **`id`** recommended for generated packs (UI stores the name; both work) | same |
| `rule.sku` | SKU **`id`** (`"SKU1"`) | **Not used by `evaluate-rules`.** Used by `material-flow` when deriving actuator production threshold. Still set it — UI copy-SKU and threshold logic need it. |
| `rule.plc` | PLC **`id`** or `""` | stored only |
| `inputSources[].processArea` / `outputDestinations[].processArea` | process area **`name`**, or `"System"` for start/end bins | `resolveProcessArea` accepts id or name |
| `mbpConfig.sensors` / `.actuators` keys | `component.id` or `component.name` | Sprite uses `S1` / `A1`. Grain dump often has **empty** maps — runtime still works from the arrays. Always write the maps for Commit/BaSyx. |

Names must match the catalog **exactly** (case and spacing). Unknown names = invalid.

**Ids must be unique, names need not be (v6).** Real catalogs repeat names: Grain 2 has two process areas named `"Sifting"` (P6 in every SKU, P8 in the SKUs with secondary milling) and machines with several sensors of the same name (`Moisture Control System 1`: three `"Moisture/Humidity Sensors"`, P4M1S1/S6/S7). Rules:
- Every PA / machine / sensor / actuator `id` must be unique in its parent. Never reuse an id for a different object.
- PLC Logic import (UI, since fix v6) matches a pack item to the plant item **by id first**; the name is only a fallback when no plant item has that id. Before v6 it took the first item whose id **or** name matched: P8's settings and flows went onto P6, P8 stayed unwired (SKU2 chain broken, 0 output), and only the first of the same-name sensors got its behaviour. So a pack must carry the catalog ids, otherwise duplicate names are ambiguous again.
- Rules: reference sensor and actuator by **id** (a name like `"Moisture/Humidity Sensors"` is ambiguous).
- Flows (`inputSources` / `outputDestinations`) reference the PA by name; with duplicate PA names the runtime picks the area that contains the referenced machine, so machine names must stay unique across same-name areas (Sifter 1–5 in P6, Sifter 6–9 in P8). Prefer unique PA names in new catalogs.

**Names: trim and prefer ids in rules.** Some catalogs carry leading/trailing spaces (CCPP EMPTY had 37 PA names and 3 sensor names like `" LNG inlet pressure"`). When generating a pack, trim `name` on PAs, machines, sensors and actuators. But PLC Logic import matches existing plant objects by id or name and does **not** rename them, so a live plant may still hold the untrimmed name. Rules should therefore reference **sensor and actuator by `id`** (`"P1M1S1"`, `"P1M1A1"`), which the runtime accepts and which spacing cannot break. `condition.machine` / `action.machine` must stay the machine **name** (no id lookup there), so machine names must be trimmed consistently in the pack and the plant.

---

## User identity and access (security, critical)

Applies to PLC Logic (`/plc-logic`) and every flow behind it (P0 identity, `nodered/cp07-p0-identity/README.md`).

- **Who the user is comes only from the Keycloak access token.** nginx asks `oauth2-nodered` (`auth_request`) and forwards the token to Node-RED; `nodered/settings.js` verifies it once when the socket connects (JWKS, issuer, `azp`).
- **Never trust `userId`, `companyId`, `tenantId` or `vcppsId` from the page URL or from `msg.payload`.** They are hints at most. The owner/company/tenant always come from the stored vCPPS document. A pack, a generated payload or a UI message that carries another `userId` changes nothing.
- **The "TAAIB auth gate" function node (`7a1d0c07a0e60001`) must sit between "PLC Logic UI" and "PLC Logic Router".** A new flow that reads or writes vCPPS data from a uibuilder page must go through the same gate (or call `global.get('taaibAuth').authorize(msg, op, vcppsId)` itself). Do not wire a uibuilder node straight to a Mongo node.
- Rights: `platform_super_admin` may do everything. Everyone else must be the vCPPS owner. With an Active tenant role the slide-14 matrix applies (change: `tenant_admin`, `simulation_admin`, `simulation_user`; view only: `dashboard_viewer`, `read_only_user`; any other role cannot open simulations). An owner without a tenant role keeps today's rights (logged). A suspended/cancelled/expired tenant or a suspended/deactivated/locked membership is refused.
- The rights can differ per simulation (owner, tenant role, tenant status). AI output must not try to grant, copy or change them; the patch only touches `data.*`.

---

## UI tabs → payload fields

| Tab | What to generate |
|---|---|
| SKUs | `skuSwitchingMode`, `skuProduction[sku].volume`, `dailyVolume` (also mirror `minimumSimulationVolume` / `dailyMinimumVolume`) |
| Process Areas | per PA: `outputType`, `wipBinCapacity`, **`wipBins`**, `skuName`, `skuDisplayName`, `skuData`; per machine: `capacity`, `isGrouped`, `groupWith`, `batchSize`, `inputSources`, `outputDestinations` |
| Rules | `plcLogic[]` |
| Behavior Profile | write on each **sensor/actuator array item** (runtime). Also copy a subset into `machine.mbpConfig` (Commit/BaSyx). |
| AMBP Analytics | `machine.ambp` (BaSyx / dashboard; not the PLC evaluator) |
| Protocol | `data.communicationProtocol` |
| Review | nothing extra |

---

## 1) SKUs

`skuSwitchingMode`: `"total"` | `"daily"`

Real Sprite Mongo (`skuProduction`) has **no** `name` field. Display name lives on each process area as `skuDisplayName`.

```json
"skuSwitchingMode": "daily",
"skuProduction": {
  "SKU1": {
    "volume": 50000,
    "dailyVolume": 556,
    "minimumSimulationVolume": 50000,
    "dailyMinimumVolume": 556,
    "dailyTarget": 556,
    "maximumSimulationVolume": 50000,
    "defaultPercentage": 1.11
  }
}
```

- Keys are SKU **ids**.
- UI Commit writes `volume` / `dailyVolume` / `minimumSimulationVolume` / `dailyMinimumVolume` / `maximumSimulationVolume`. Sprite also has `dailyTarget` (same as daily volume in daily mode) plus live counters `total`, `dailyTotal`, `defects`, `lastDayChecked` — **do not generate live counters**.
- Do not invent extra SKU keys.
- **Optional (runtime fix v4)** per SKU, in `skuProduction[sku]` **and** in `skuData` of the SKU's first PA (init reads `skuData` of the first PA):
  - `totalTarget` — per-SKU total target for `skuSwitchingMode: "total"`. Takes precedence over the legacy `maximumSimulationVolume` (which stays the fallback). Omit (do not write 0) for SKUs without a target. In total mode the simulation stops with `stopReason` "All SKU total targets met" when every SKU that has a target reached it.
  - `additive` — `false` for derived / aggregate SKUs (e.g. plant total = sum of trains). Only additive SKUs count toward the plant-level `totalProductionTarget`. Default `true`.
  - `productionUnit` — unit of the finished product (e.g. `"MWh"`, `"t"`, `"bottles"`); shown in `productionCounts[...].unit`, `skuProduction[sku].unit` and the dashboard. Default `"units"` (v5; v4 showed `"parts"`).
- These fields are **generic** (any simulation, not CCPP-specific). Safe defaults when missing: `totalTarget` → `maximumSimulationVolume` (old behaviour), `additive` → `true`, `productionUnit` → `"units"`.
- Since v5 they survive **both** imports: JSON (`skuProduction[sku]` and/or `skuData`) and xlsx (optional columns, see **Optional xlsx columns (v5)** below). Importing writes them into `skuData` of every area of that SKU.
- **Optional plant-level fields (v5)** at the top level of the pack (next to `skuSwitchingMode`), stored in `data.*` of the vCPPS document:
  - `totalProductionTarget` — plant target (sum of additive SKUs). `0` = no plant target. Omit to keep the plant's current value (the template must not override the plant by accident).
  - `cycleTimeSeconds` — model seconds per simulation cycle (wins when > 0). Omit → runtime default: the measured interval between cycles (fallback 5 s).
  - `cycleTimeSource` — only `"fixed"` has a meaning: legacy 5 model seconds per cycle when `cycleTimeSeconds` is not set. Omit → measured interval.

### Optional xlsx columns (v5)

All new columns are **optional**. Missing column or empty cell = "not set" → the importer uses the old default, so xlsx files without these columns import exactly as before. Booleans: `TRUE`/`FALSE` (also `true`/`false`/`1`/`0`/`yes`/`no`); numbers may be numeric or text cells.

| Sheet | Column | Meaning | Empty → |
|---|---|---|---|
| SKUs | `totalTarget` | per-SKU total target | `maximumSimulationVolume` |
| SKUs | `additive` | counts toward plant target | `true` |
| SKUs | `productionUnit` | unit label of the finished product | `"units"` |
| SKUs | `totalProductionTarget` | plant target (first row with a value is used; write it on every row or on the first) | plant value unchanged |
| SKUs | `cycleTimeSeconds` | model seconds per cycle (plant-level, same rule) | runtime default |
| SKUs | `cycleTimeSource` | `fixed` = legacy 5 s per cycle (plant-level, same rule) | measured interval |
| ProcessAreas | `skuDataJson` | the area's `skuData` object as JSON text | not changed |
| Flow | `share` | relative weight of an **output** destination (e.g. 3 and 1 = 75 %/25 %) | equal split |
| Flow | `machineJson` | `{"isGrouped":true,"groupWith":"…","batchSize":4}` (only non-default grouping) | `false` / `""` / `1` |
| Sensors | `timeParamsJson` | sensor `timeParams` as JSON | `{rate:1,min:from,max:to}` |
| Sensors | `linkParamsJson` | sensor `linkParams` as JSON | `{multiplier:1,offset:0}` |
| Sensors | `constantValue` | constant sensor value (`0` is a valid value) | `null` |
| Sensors | `errorRate` | sensor error rate | `0` |
| AMBP | `paramsJson` | full AMBP family parameters as JSON (`enabled` comes from the `enabled` column) | built-in defaults |

The PLC Logic UI export and the fill scripts (`industry-templates/_shared/sm-pack-workbook.js`) write all of these columns; an xlsx written this way imports to exactly the same configuration as the matching JSON (tested field by field: `tests/xlsx/run-xlsx-tests.js`).

---

## 2) Process areas (material flow)

Per process area:

```json
{
  "id": "P1",
  "name": "Bottling Area",
  "skuName": "SKU1",
  "skuDisplayName": "Sprite 300ml",
  "outputType": "discrete",
  "isContinuous": false,
  "wipBinCapacity": 100,
  "skuData": {
    "minSimulationVolume": 50000,
    "dailyMinSimulationVolume": 0,
    "defaultPercentage": 1.11,
    "maximumSimulationVolume": 50000
  },
  "wipBins": [
    { "name": "Process Start", "capacity": 50000, "type": "input" }
  ]
}
```

- `outputType`: `"discrete"` | `"continuous"` — **this is what `material-flow` uses**. `isContinuous` is stored on the PA but not the production-mode switch.
- `skuName` / `skuDisplayName` are on **every** PA in Mongo (Sprite: `"Sprite 300ml"` / `"Sprite 500ml"`).
- **`wipBins` is required at runtime.** `init.js` / `material-flow.resolveWipBin` look up `pa.wipBins` by name. `wipBinCapacity` alone is not enough for Process Start/End.
- `Handle Commit vCPPS` will synthesize missing bins from `inputSources` / `outputDestinations`. Compact **draft** save **drops** `wipBins` and `skuData`. Generate them anyway so a Mongo patch is runtime-ready without depending on Commit.

Sprite (2 PAs):

- first PA: `{ "name": "Process Start", "capacity": <sku volume>, "type": "input" }`
- last PA: `{ "name": "Process End", "capacity": <sku volume>, "type": "finished" }`

Single-PA Mongo (`example.json`): both bins on that one PA.

Per machine — keep existing sensors/actuators; add flow + capacity.

Safe default = `applyDefaultSequentialFlow()` (source-buffer chain):

1. Order PAs/machines by `id`.
2. First machine input: `{ type: "wipBin", name: "Process Start", processArea: "System" }`.
3. Every later machine input: previous machine `{ type: "machine", name: "<prev machine name>", processArea: "<prev PA name>" }`.
4. **Every non-last machine outputs to itself** (source buffer): `{ type: "machine", name: "<this machine name>", processArea: "<this PA name>" }`.
5. Last machine output: `{ type: "wipBin", name: "Process End", processArea: "System" }`.

```json
{
  "id": "M1",
  "name": "Liquid Filler",
  "capacity": 120,
  "isGrouped": false,
  "groupWith": "",
  "batchSize": 1,
  "inputSources": [
    { "type": "wipBin", "name": "Process Start", "processArea": "System" }
  ],
  "outputDestinations": [
    { "type": "machine", "name": "Liquid Filler", "processArea": "Bottling Area" }
  ]
}
```

- `inputSources[].type` / `outputDestinations[].type`: `"wipBin"` | `"machine"`
- `processArea` here is the **name** (`"Bottling Area"`), not `P1`, except `"System"` for start/end.
- **Runtime fix v4:** a machine with several `outputDestinations` splits its output between them (material is conserved). Optional `share` per destination is a relative weight (e.g. `3` and `1` = 75 % / 25 %); without `share` the split is equal. Earlier runtimes copied the full output to every destination. xlsx: column `share` on the Flow sheet (output rows, v5).
- **Runtime fix v4:** the `finished` bin (Process End) never blocks the line: when it reaches its capacity it is dispatched (emptied) into `finishedArchive.bySku[sku]` (`added`, `dispatched`, `dispatches`). Size `Process Start` (type `input`) for the whole run, it is the raw/fuel supply.
- Hybrid machines (`productionMode: "hybrid"`, `inputMode`, `outputMode`, `conversionRatio`): `conversionRatio` = output units per input unit and applies to the material sent downstream (v4).
- Do **not** wire “this machine output → next machine”. The next machine’s **input** points at the previous machine; the previous machine’s **output** is itself until the last hop.

---

## 3) PLC rules (`plcLogic`)

This is the only rule shape the runtime evaluates.

```json
{
  "id": 1776862053839,
  "groupLogic": "AND",
  "conditions": [
    {
      "processArea": "P1",
      "machine": "Liquid Filler",
      "sensor": "Proximity Sensors",
      "comparison": "gt",
      "value": 20,
      "evaluationMode": "real-time",
      "duration": 0,
      "hysteresis": 0,
      "fuzzyThreshold": 0.1,
      "spcRule": "none"
    }
  ],
  "actions": [
    {
      "processArea": "P1",
      "machine": "Liquid Filler",
      "actuator": "Hydraulic Actuators",
      "command": "true",
      "pulseDuration": 0,
      "safetyInterlock": "none"
    }
  ],
  "sku": "SKU1",
  "plc": "",
  "priority": 1,
  "comment": "Enable filler when proximity > 20",
  "isContinuous": false,
  "wipBinCapacity": 100
}
```

Typical pair (same **independent** sensor, complementary commands, see §3a):

- `gt` ON-threshold → `command: "true"`
- `lt` OFF-threshold → `command: "false"`, with OFF-threshold below ON-threshold (gap = hysteresis; inside the gap no rule fires and the actuator holds its last value)
- Safe default: ON at `from + 0.2·(to−from)`, OFF at `from + 0.1·(to−from)` of the **sensor** range.

### Allowed enums (rules)

| Field | Allowed |
|---|---|
| `groupLogic` | `AND` `OR` |
| `comparison` | `gt` `lt` `eq` `ne` `gte` `lte` |
| `evaluationMode` | `real-time` `event-driven` `time-based` `sequential` (stored; evaluator ignores) |
| `spcRule` | `none` `outlier` `trend` `shift` (stored; evaluator ignores) |
| `command` | `"true"` `"false"` (strings, Sprite + UI). Grain dump stores booleans `true`/`false`; runtime accepts both (`parseCommandToPrimitive`). **Generate strings.** **Not** `pulse`. **Not** OPEN/CLOSE/START/TRIP/AUTO/60% |
| `safetyInterlock` | `none` `lock` `fail-safe` (stored; evaluator ignores) |

### Runtime uses vs stored-only (rules)

`evaluate-rules.js` actually uses: `groupLogic`, `conditions[].processArea|machine|sensor|comparison|value|fuzzyThreshold|hysteresis`, `actions[].processArea|machine|actuator|command`.

Stored by UI, **ignored by the evaluator**: `evaluationMode`, `duration`, `spcRule`, `safetyInterlock`, `pulseDuration`, `priority`, `comment`, `isContinuous`, `wipBinCapacity`, `plc`, `template`.

- Prefer `evaluationMode: "real-time"` and `spcRule: "none"` anyway (UI defaults).
- `command` must be the strings `"true"` or `"false"`. `pulse` is skipped. Numeric setpoints are not a command type.
- UI `ne` is accepted; runtime also treats `neq` / `!=`. Prefer `ne`.
- `fuzzyThreshold` default in UI is `0.1`. Fuzzy math only applies when `comparison` is `eq`; for `gt`/`lt` it falls through to normal compare.
- `value` must be a **number** inside the sensor `from`–`to`. Map `"No Leak"` / `NORMAL` / `TRUE` to 0/1 only if the sensor range is 0–1.
- `id` = unique millisecond timestamp.
- One rule object = one `sku` id. Repeat per SKU. Do not put `SKU-E1|SKU-E2` in `sku`.
- **`evaluate-rules` does not skip other SKUs.** If two SKUs share the same PA id + machine name, both SKUs’ rules can fire. Keep machine names unique per PA, or accept that limitation.

### Forbidden in rules (drop or comment only)

ELSE, HOLD, PUBLISH, BALANCE, MODULATE, RAMP, TRIP, SET variable, BETWEEN (split into `gte` + `lte` with `AND`), string equals on non-numeric sensors, MQTT, alerts, SKU-E9 curtailment narratives.

Example translation:

Intent: `IF P1.M1.S1 Tank level > 25 AND P1.M1.S2 Pressure < 18 THEN SET P1.M1.A4 = OPEN`

Only if catalog names exist:

```json
{
  "groupLogic": "AND",
  "conditions": [
    { "processArea": "P1", "machine": "<exact machine name for M1>", "sensor": "<exact S1 name>", "comparison": "gt", "value": 25, "evaluationMode": "real-time", "duration": 0, "hysteresis": 0, "fuzzyThreshold": 0.1, "spcRule": "none" },
    { "processArea": "P1", "machine": "<exact machine name for M1>", "sensor": "<exact S2 name>", "comparison": "lt", "value": 18, "evaluationMode": "real-time", "duration": 0, "hysteresis": 0, "fuzzyThreshold": 0.1, "spcRule": "none" }
  ],
  "actions": [
    { "processArea": "P1", "machine": "<exact machine name for M1>", "actuator": "<exact A4 name>", "command": "true", "pulseDuration": 0, "safetyInterlock": "none" }
  ],
  "comment": "Excel ELSE HOLD / ALERT dropped — not supported"
}
```

If A4 is analog 0–100 and intent is “set 60%”: still use `"true"`/`"false"`. There is no setpoint command. Optionally set actuator BP `motionType: "constant"` / `motionParams.value: 60` instead.

---

## 3a) Rule safety — no self-loops, reachable thresholds (critical)

A pack can be 100 % schema-valid and still produce **nothing**. These rules prevent that. Check every rule against them before output.

### Rule S1 — a rule's condition sensor must never depend on the actuator the same rule drives

Forbidden: rule condition on sensor **S**, rule action on actuator **A**, and **S** is `behaviorType: "linked"` with `linkedActuator` = **A** (directly), or linked to another actuator that is itself only switched by rules whose sensors depend on **A** (indirectly, any chain length).

Why (PLC view): this is a self-holding circuit with no start contact. In ladder terms: `A1 := (S1 > 12.5)` where `S1 := A1`. At start-up every actuator is at its `from` value (usually 0), so:

1. A1 = 0 → linked sensor S1 (`linkFunction: "direct"`) reads 0
2. `S1 lt 12.5` is true → rule writes A1 = `"false"` → A1 stays 0
3. `S1 gt 12.5` can never become true → A1 never switches on
4. `material-flow` produces on a machine only when **all** its actuators are ON → the machine never produces → every downstream machine starves → plant output 0, `Process Start` bin never drains.

Nothing crashes and no error is logged. The simulation just runs with all counters at 0. It is a deadlock, not a bug in Node-RED.

**Real case — Combined Cycle Power Plant (CCPP) FILLED pack (fixed Oct 2026):** the generator set every machine's sensor0 to `linked` + `direct` on actuator A1 and created `sensor0 gt mid → A1 "true"` / `sensor0 lt mid → A1 "false"`. Live Mongo after 21 500+ cycles: 282 / 282 primary actuators at 0, every production count 0, `Process Start` still 10000. The Automated Beverage Bottling Line FILLED pack had the same loop on Rotary Rinser and High-Torque Capper (8 of 12 rules).

Wrong (self-loop — S1 linked to A1, and the rules on S1 drive A1):

```json
"sensors": [{
  "id": "P1M1S1", "name": "LNG inlet pressure", "from": 0, "to": 25,
  "behaviorType": "linked", "linkedActuator": "P1M1A1", "linkFunction": "direct"
}],
"plcLogic": [
  { "conditions": [{ "processArea": "P1", "machine": "LNG Receiving Header", "sensor": "P1M1S1", "comparison": "gt", "value": 12.5 }],
    "actions":    [{ "processArea": "P1", "machine": "LNG Receiving Header", "actuator": "P1M1A1", "command": "true" }] },
  { "conditions": [{ "processArea": "P1", "machine": "LNG Receiving Header", "sensor": "P1M1S1", "comparison": "lt", "value": 12.5 }],
    "actions":    [{ "processArea": "P1", "machine": "LNG Receiving Header", "actuator": "P1M1A1", "command": "false" }] }
]
```

Correct (condition sensor is an independent process variable; thresholds with hysteresis):

```json
"sensors": [{
  "id": "P1M1S1", "name": "LNG inlet pressure", "from": 0, "to": 25,
  "behaviorType": "time-based", "timePattern": "sinusoidal",
  "timeParams": { "rate": 0.5, "min": 0, "max": 25 },
  "linkedActuator": "", "linkFunction": "direct"
}],
"plcLogic": [
  { "conditions": [{ "processArea": "P1", "machine": "LNG Receiving Header", "sensor": "P1M1S1", "comparison": "gt", "value": 5 }],
    "actions":    [{ "processArea": "P1", "machine": "LNG Receiving Header", "actuator": "P1M1A1", "command": "true" }] },
  { "conditions": [{ "processArea": "P1", "machine": "LNG Receiving Header", "sensor": "P1M1S1", "comparison": "lt", "value": 2.5 }],
    "actions":    [{ "processArea": "P1", "machine": "LNG Receiving Header", "actuator": "P1M1A1", "command": "false" }] }
]
```

(Rules abridged: real output still needs every field from §3.)

Allowed alternatives for the condition sensor: `random`, `time-based` (any pattern), `constant`, or `linked` to a **different** actuator that does not depend on the driven one. A linked sensor is fine as feedback/monitoring as long as **no rule uses it to switch the actuator it is linked to**. In a long **series chain** (default sequential flow) use **one common `timeParams.rate`** for these rule sensors (a shared plant load / dispatch profile): a chained machine produces only while all its actuators are ON and the hop buffers hold at most one cycle of the next machine's capacity, so independent ON/OFF phases multiply the downtime (CCPP, 99 machines with rates 0.5–1.4: ~6 units / 1000 cycles; common rate: ~41 units / 1000 cycles = 40/h × ~73 % duty). Different rates are only reasonable for short lines or machines separated by real buffers (WIP bins).

If the intent really is "keep running once started" (self-holding), the start condition must come from an independent sensor: add a rule `independentSensor gt X → A "true"` and never add an OFF rule on the linked sensor.

Runtime guard (since branch `fix/ccpp-production-hardening`): `evaluate-rules` emits one `[RULE SELF-LOOP]` warning and a yellow status, and PLC Logic import/save shows a warning. Do not rely on it. Generate loop-free rules.

### Rule S2 — thresholds must be reachable

- A condition `value` must lie strictly **inside** the condition sensor's `from`–`to`, so that both `gt` and `lt` can become true.
- If the sensor is `linked`, the sensor value is the **actuator** value (`direct`: `S = A`, no scaling, no clamping to the sensor range). The threshold must then be inside the **actuator** range too. Real case: Bottling Line Rotary Rinser, `Proximity Sensors` 0–50 linked `direct` to `Solenoid Water Valve` 0–5, rule `gt 25`. The valve max is 5, so S never exceeds 5 and the ON rule can never fire (besides being a self-loop).
- `inverse` gives `S = sensor.to − A`; `percentage` gives `S = A / sensor.to · 100`; `linear` gives `S = A·multiplier + offset`. Compute the reachable band before choosing thresholds.
- Do not round thresholds to integers on small ranges. Bottling SKU2 had a 0–1 sensor with `Math.round(0.5) = 1` → `gt 1` never true. Use `from + 0.2·range` / `from + 0.1·range` and keep decimals.
- For numeric actuators the runtime maps `"true"` to the actuator maximum (`motionParams.end` / `to`) and `"false"` to 0 (hardening branch). Production then requires `currentValue > 0`, or `>= minOperationalValue` if that is set on the actuator. A `minOperationalValue` above the actuator `to` makes the machine permanently OFF.

### Rule S3 — monitoring machines and capacity

- `material-flow` chains machines in series; the slowest machine sets the plant rate. `capacity` is units per **hour**, scaled by cycle time (`capacity · cycleSeconds / 3600` per cycle).
- Pure monitoring/auxiliary equipment (analysers, CEMS, metering, fire & gas, control rooms, transformers, water treatment side streams…) should **not** be in the material chain. If the tool forces them into the chain, give them a high `capacity` (≥ the line's real throughput, e.g. 10× the main machine) so they never bottleneck. CCPP SKU1 chains 99 machines; several have `capacity: 1` → max ≈ 1 unit/h for the whole plant, and with discrete output and a 45 s cycle the first unit appears only after many cycles.
- **Keep the real bottleneck, remove fake ones.** Set the main value-adding train to the rate that matches the SKU target (`dailyVolume / 24` units per hour), and lift everything that does not limit output in reality. Policy used for CCPP (fill script v2, Oct 2026):
  - main energy train (combustion turbines, generators, exhaust diverters, HRSG sections, steam turbine, STG, main transformers): catalog **40/h** kept (= SKU1 daily target 960 / 24 h)
  - monitoring / control (capacity ≤ 1, gas detection, weather station, CEMS, SCADA/historian, protection & ESD panels, synchronization, grid/portfolio signal nodes, AI console): **10000/h**
  - auxiliary support below the train rate (cooling tower cells 25/h, lube oil, AVR/excitation, startup packages, aux heat exchanger, SCR, MCC/UPS): **500/h**
- **Material conservation (runtime, fix/material-conservation).** `material-flow` reads and consumes a machine's input from the same buffer: the upstream machine's own buffer when it outputs to itself (source-buffer wiring), or the current machine's inbox when the upstream machine outputs to it (destination-buffer wiring). Before this fix a machine whose upstream buffer was empty produced from its own buffer without consuming anything, so downstream machines in destination-buffer chains (e.g. CCPP) produced far more than they received (last machine 366 units vs 1.8 from the 40/h train in 150 cycles). Expected throughput is now ≈ bottleneck capacity × fraction of time the whole chain is ON.
- **Pipeline fill time.** With `discrete` output every chained machine must finish a whole unit before passing it on; a 40/h machine at a 5 s cycle needs ≈ 18 ON-cycles per unit, so ~17 such machines in series delay the first finished unit by several hundred cycles (CCPP v1: ~600 cycles even after the 1/h fix; at a 45 s wall-clock inject that is ~7.5 h). Check: first output cycle ≈ Σ over chained machines of `3600 / (capacity · cycleSeconds · dutyCycle)`, keep it in the low hundreds.
- Every actuator of a chained machine must be able to be ON (all-actuators-ON rule), so do not put never-switched or always-0 actuators on chained machines, or give them a `constant` motion with `value > 0`.

### Rule S4 — `outputType`

- Use `"continuous"` for process-industry areas where the product is a flow or quantity (MWh, m³, t, kg, Nm³): power plants, gas, chemicals, grain milling, liquids before filling. Continuous output adds fractional amounts every cycle, so counters move immediately. CCPP FILLED v2 uses `continuous` on all 46 areas.
- Use `"discrete"` only for countable units (bottles, tyres, cartons). Discrete output accumulates fractional work and only counts whole parts, so with low capacity it can look like "nothing happens" for a long time.
- For hybrid lines (continuous in, discrete out, e.g. liquid → bottles) use `"discrete"` on the filling/packing PA and `"continuous"` upstream.

### Rule S5 — input bin vs plant target (v6)

On a fresh run in `total` mode the runtime (`init`) tops every `input` bin (`Process Start`) up to `data.totalProductionTarget` when that is larger than the bin level, and `material-flow` then clamps the bin to its `capacity` (known issue BUG-08: the excess disappears in cycle 0, harmless but it shows as a conservation loss). Give `Process Start` a capacity that covers the whole run: ≥ the largest SKU `totalTarget` and ≥ the plant `totalProductionTarget` you expect (CCPP and Grain 2: 100000).

### Real cases fixed in v6 (same pattern as CCPP)

- **Grain and Cereal 2 FILLED** (2164 rules): the fill script set sensor0 `linked`/`direct` to A1 and wrote `sensor0 gt mid → A1 true / lt mid → A1 false` → 2164 self-loops (S1), 1526 thresholds unreachable (S2, sensor reads 0–1). Plus the series chain held utilities with 12–15/h (Water Softener, Maintenance Hoist, Sanitation) and every area `discrete`. Result: 0 output. Fixed in `fill-grain-empty.js`: sensor0 time-based sinusoidal (common rate 1), ON `gt` 20 % / OFF `lt` 10 % of range, ids; support / utility / QC analyzers 10000/h; value-adding train kept (bottleneck Palletizing 35/h); all areas `continuous`; Process Start 100000.
- **Tire Line 101010**: Tire Builder rule sensor `Ply Tension` (100–150) linked `direct` to `Bead Clamp` (0–1) = the actuator the rule drives (S1) and `gte 120` unreachable (S2). The machine never started, Curing Press and Inspection starved. Fixed in `tire_line/fill-tire-line.js` with the shared helper; capacities kept (Curing Press 60/h = 1440/day is the real bottleneck).

**Automatic check:** `industry-templates/_shared/rule-safety.js` → `checkRuleSafety(pack)` returns every S1 (direct and indirect self-loop) and S2 (unreachable threshold, ON ≤ OFF) violation; `applyRuleSafety(pack, { rate })` rewrites a pack's rules the safe way (independent time-based sinusoidal condition sensor, ON 20 % / OFF 10 %, ids). The grain and tire fill scripts refuse to write a pack with violations. Run it on every generated pack.

### Pre-output checklist for rules

1. For each rule: condition sensor ≠ linked (directly or via chain) to any actuator in its actions.
2. ON/OFF thresholds inside the reachable band of the condition sensor (for linked sensors, also the actuator range), ON > OFF.
3. Sensor/actuator referenced by `id`; PA by `id`; machine by trimmed `name`.
4. No machine in the chain with a capacity far below its neighbours unless intended.
5. Ids unique per parent; no rule references an object by a name that occurs twice.
6. `checkRuleSafety(pack)` (see `_shared/rule-safety.js`) returns an empty list.

---

## 4) Behavior Profile (sensors + actuators + `mbpConfig`)

**Runtime reads the arrays** `machine.sensors[]` / `machine.actuators[]` (`simulate-sensors.js` / `simulate-actuators.js`). It does **not** read `mbpConfig`.

Commit still copies a subset into `mbpConfig` for BaSyx. Write both. Fields that exist only on the array item (and are **dropped** from the mbpConfig map on save): `linkedActuator`, `linkFunction`, `timePattern`, `randomness`, `errorRate`. If those are only in `mbpConfig`, linked/time-based sensors will silently become random.

### Actuator

`motionType`: `random` | `linear` | `sinusoidal` | `stepped` | `constant`

```json
{
  "id": "A1",
  "name": "Hydraulic Actuators",
  "unit": "",
  "motionType": "linear",
  "from": 0,
  "to": 100,
  "motionParams": { "start": 0, "end": 100, "step": 5 }
}
```

`motionParams` by type:

- `random` — use `from` / `to` only; `motionParams` can be `{}`
- `linear` — `start`, `end`, `step`
- `sinusoidal` — `amplitude`, `period`, `offset`
- `stepped` — `stepSize`, `stepsPerCycle`, `min`, `max`
- `constant` — `value`

### Sensor

`behaviorType`: `random` | `linked` | `time-based` | `constant`  
`faultType`: `drift` | `stuck` | `noise` | `outOfRange`

```json
{
  "id": "S1",
  "name": "Proximity Sensors",
  "from": 5,
  "to": 100,
  "unit": "",
  "randomness": 5,
  "errorRate": 6,
  "behaviorType": "random",
  "linkedActuator": "",
  "linkFunction": "direct",
  "linkParams": { "multiplier": 1, "offset": 0 },
  "timePattern": "linear",
  "timeParams": { "rate": 1, "min": 0, "max": 100 },
  "constantValue": null,
  "enableFaults": false,
  "faultProbability": 5,
  "faultType": "drift",
  "faultParams": { "driftAmount": 5, "stuckValue": 0, "noiseLevel": 2 }
}
```

- `linked`: set `linkedActuator` on the **sensor array item**. Grain Mongo uses the actuator **id** (`"A1"`). UI dropdown stores the **name**. Runtime accepts either. Prefer **id** when ids are unique on the machine (matches grain dump).
- `time-based`: `timePattern` `linear` | `sinusoidal` | `stepped` on the sensor array item (see grain `timePattern: "linear"` / `"sinusoidal"`). Runtime sinusoidal uses `timeParams.rate / 10` — UI `frequencyMultiplier` is not read.
- `constant`: `constantValue` on the array item. Grain bool sensors store `false`; analog should be a number. Runtime `constantValue || 50` treats `0`/`false`/`""` as unset → 50, so do not use `0` as a real constant.
- `from` / `to` in Mongo are sometimes strings (`"5"`) and sometimes numbers. Both work (`parseFloat`).

### `mbpConfig` map (Commit / BaSyx only)

Keys = `component.id || component.name`. `type` may be `""` (generic). Legacy preset types `liquid_filler` / `conveyor` overwrite maps in the UI — **leave `type` empty** unless you intentionally want those presets.

```json
"mbpConfig": {
  "type": "",
  "actuators": {
    "A1": {
      "name": "Hydraulic Actuators",
      "motionType": "random",
      "motionParams": {},
      "from": 5,
      "to": 15
    }
  },
  "sensors": {
    "S1": {
      "name": "Proximity Sensors",
      "behaviorType": "random",
      "linkParams": { "multiplier": 1, "offset": 0 },
      "timeParams": { "rate": 1, "min": 0, "max": 100 },
      "faultParams": { "driftAmount": 5, "stuckValue": 0, "noiseLevel": 2 },
      "enableFaults": false,
      "faultProbability": 5,
      "faultType": "drift",
      "constantValue": null,
      "from": 5,
      "to": 100
    }
  }
}
```

Heuristics if the user did not specify BP:

- temperature / flow / moisture / pressure → `time-based`, `timePattern: "sinusoidal"`, min/max = catalog `from`/`to`
- proximity / switch / encoder → `linked` to the first actuator on that machine if one exists, else `random`
- valve / motor / pump / conveyor actuator → `linear` 0–100 (or catalog from/to)
- e-stop / binary 0–1 → `stepped` or `constant`
- default everything else → `random` using catalog `from`/`to`
- `enableFaults: false` unless asked

There is **no** `BoundedNormal(μ, σ, min, max)` field. Approximate with `random` + `from=min` + `to=max` + `randomness`.

---

## 5) AMBP (per machine)

Always emit the full object on the **machine** (`machine.ambp`). Used by BaSyx export / dashboard, not by `evaluate-rules`. Enable only families that match the machine (pump → liquidFlow; motor → energy; inventory/silo → supplyChain; rotating equipment → mttf; packing/fill → quality). If unknown, keep all `enabled: false`.

```json
"ambp": {
  "mttf": {
    "enabled": true,
    "distribution": "weibull",
    "beta": 1.5,
    "eta": 50000,
    "lambda": 0.00002
  },
  "liquidFlow": {
    "enabled": false,
    "distribution": "normal",
    "mean": 100,
    "stdDev": 5,
    "shape": 2,
    "scale": 50
  },
  "energy": {
    "enabled": false,
    "distribution": "normal",
    "mean": 500,
    "stdDev": 20,
    "shape": 3,
    "scale": 100,
    "lambda": 0.00001
  },
  "quality": {
    "enabled": false,
    "distribution": "binomial",
    "trials": 100,
    "probability": 0.02,
    "lambda": 0.005
  },
  "supplyChain": {
    "enabled": false,
    "distribution": "exponential",
    "lambda": 0.0001,
    "mean": 100,
    "stdDev": 10
  }
}
```

### Allowed AMBP enums

| Family | `distribution` | Extra fields when enabled |
|---|---|---|
| `mttf` | `weibull` `poisson` | `eta` (machine MTTF cycles), keep `beta`/`lambda` defaults |
| `liquidFlow` | `normal` `gamma` | normal: `mean` `stdDev`; gamma: `shape` `scale`; optional `valveInterdependency` `valvePosition` |
| `energy` | `normal` `gamma` `exponential` | normal: `mean` `stdDev`; gamma: `shape` `scale`; exp: `lambda` `basePower` `cycleCount`; optional `motorEfficiency` 0.1–1.0 |
| `quality` | `binomial` `poisson` | binomial: `trials` `probability`; poisson: `lambda`; optional `bpFaultMultiplier` `faultIncrease` |
| `supplyChain` | `exponential` `normal` | exp: `lambda`; normal: `mean` `stdDev` |

Do not create `AMBP_Inventory_Buffer` as a type string. That is Excel library naming, not this payload.

---

## 6) Protocol

Exactly one of:

`"MQTT"` | `"OPC-UA"` | `"Modbus TCP/RTU"` | `"EtherNet/IP"`

Store it as **`data.communicationProtocol`**. Match the UI radio: `"MQTT"` | `"OPC-UA"` | `"Modbus TCP/RTU"` | `"EtherNet/IP"`.

Mongo dumps do **not** keep PLC `protocol` in sync with this field:

- Sprite / tire: `data.communicationProtocol` = `"EtherNet/IP"`, `plcs[0].protocol` = `"Ethernet/IP"`
- `example.json`: `"MQTT"` vs PLC `"OPC UA"`
- Grain: `"mixed"` and PLC `"opcua"` — **do not emit `mixed`**. It is not a PLC Logic radio value.

Do not emit per-tag MQTT topics. Do not overwrite `data.productionTime` / `simulationSpeedMultiplier` / `totalProductionTarget` unless asked — `create_vcpps` already set them. (Pack-level `totalProductionTarget` / `cycleTimeSeconds` / `cycleTimeSource` are optional — emit them only when the user asks for them.)

---

## AI output shape

Return **only** this object. Nested `processAreas` must include **every** SKU and **every** PA/machine from the catalog (pass-through + patches). Do not omit machines.

```json
{
  "skuSwitchingMode": "total",
  "communicationProtocol": "MQTT",
  "skuProduction": {},
  "plcLogic": [],
  "processAreas": {},
  "dropped": [
    "why a requested IF/THEN could not be represented"
  ]
}
```

Importer must copy `communicationProtocol` onto `payload.data.communicationProtocol` (not only a root sibling).

`processAreas` uses the same nesting as Mongo `payload.data.processAreas`:

```json
{
  "SKU1": [
    {
      "id": "P1",
      "name": "Bottling Area",
      "skuName": "SKU1",
      "skuDisplayName": "Sprite 300ml",
      "outputType": "discrete",
      "isContinuous": false,
      "wipBinCapacity": 100,
      "wipBins": [
        { "name": "Process Start", "capacity": 50000, "type": "input" }
      ],
      "machineries": [
        {
          "id": "M1",
          "name": "Liquid Filler",
          "capacity": 0,
          "isGrouped": false,
          "groupWith": "",
          "batchSize": 1,
          "inputSources": [],
          "outputDestinations": [],
          "sensors": [ { } ],
          "actuators": [ { } ],
          "mbpConfig": { "type": "", "actuators": {}, "sensors": {} },
          "ambp": { }
        }
      ]
    }
  ]
}
```

Copy sensor/actuator `id`, `name`, `unit`, `from`, `to` from the catalog; only add behavior fields.

---

## Minimal worked example (Sprite-style)

Catalog (abridged): SKU1 “Sprite 300ml”; P1 Bottling Area / M1 Liquid Filler / S1 Proximity Sensors 5–100 / A1 Hydraulic Actuators 5–15.

Generated SM extras:

```json
{
  "skuSwitchingMode": "daily",
  "communicationProtocol": "MQTT",
  "skuProduction": {
    "SKU1": {
      "volume": 50000,
      "dailyVolume": 556,
      "minimumSimulationVolume": 50000,
      "dailyMinimumVolume": 556,
      "dailyTarget": 556,
      "maximumSimulationVolume": 50000
    }
  },
  "plcLogic": [
    {
      "id": 1776862053839,
      "groupLogic": "AND",
      "conditions": [
        {
          "processArea": "P1",
          "machine": "Liquid Filler",
          "sensor": "Proximity Sensors",
          "comparison": "gt",
          "value": 20,
          "evaluationMode": "real-time",
          "duration": 0,
          "hysteresis": 0,
          "fuzzyThreshold": 0.1,
          "spcRule": "none"
        }
      ],
      "actions": [
        {
          "processArea": "P1",
          "machine": "Liquid Filler",
          "actuator": "Hydraulic Actuators",
          "command": "true",
          "pulseDuration": 0,
          "safetyInterlock": "none"
        }
      ],
      "sku": "SKU1",
      "plc": "",
      "priority": 1,
      "comment": "Run filler when bottle present",
      "isContinuous": false,
      "wipBinCapacity": 100
    },
    {
      "id": 1776862067865,
      "groupLogic": "AND",
      "conditions": [
        {
          "processArea": "P1",
          "machine": "Liquid Filler",
          "sensor": "Proximity Sensors",
          "comparison": "lt",
          "value": 20,
          "evaluationMode": "real-time",
          "duration": 0,
          "hysteresis": 0,
          "fuzzyThreshold": 0.1,
          "spcRule": "none"
        }
      ],
      "actions": [
        {
          "processArea": "P1",
          "machine": "Liquid Filler",
          "actuator": "Hydraulic Actuators",
          "command": "false",
          "pulseDuration": 0,
          "safetyInterlock": "none"
        }
      ],
      "sku": "SKU1",
      "plc": "",
      "priority": 1,
      "comment": "Stop filler when no bottle",
      "isContinuous": false,
      "wipBinCapacity": 100
    }
  ],
  "dropped": []
}
```

Rule `value: 20` is inside S1 range 5–100. Command is only `"true"` / `"false"`. Proximity Sensors here must be `random`/`time-based` (or linked to some actuator other than Hydraulic Actuators). If it were linked to Hydraulic Actuators this pair would be the §3a self-loop. For a production pack, also use an OFF threshold below the ON threshold (hysteresis), e.g. `gt 24.0` / `lt 14.5`.

---

## Validation before accepting model output

1. Every `plcLogic` processArea is a PA **id**; machine is a **name**; sensor/actuator is an **id** (name also works).
2. Flow `inputSources`/`outputDestinations` use PA **name** (or `System`). Each SKU’s PAs have `wipBins` (`Process Start` type `input` on first PA, `Process End` type `finished` on last PA).
3. Display names go on `skuDisplayName` / `skuName` of the PA, not `skuProduction.name` (Sprite Mongo has no such field).
4. Every `comparison` / `command` / `motionType` / `behaviorType` / AMBP `distribution` is in the enums above.
5. Numeric thresholds sit inside that sensor’s `from`–`to`.
6. `linkedActuator` / `linkFunction` / `timePattern` / `randomness` sit on the **sensor array item**, not only in `mbpConfig`. Grain Mongo uses `linkedActuator: "A1"`.
7. `mbpConfig` keys are `id` or `name`; `mbpConfig.type` is `""`.
8. No OPEN, TRIP, PUBLISH, BoundedNormal, MQTT topic, AAS path, ELSE, new plant objects, or live fields (`currentValue`, `total`, `actualTime`, `lastUpdated`).
9. Every machine has a full `ambp` object (enabled flags may be false).
10. Default flow uses self-buffer outputs, not “output to next machine”.
11. `dropped[]` lists anything from the intent that was not encoded.
12. **No self-loops (§3a S1):** no rule's condition sensor is linked, directly or through other rules, to an actuator that rule drives.
13. **Reachable thresholds (§3a S2):** both the ON and OFF condition can become true given the sensor range, and for linked sensors the actuator range.
14. **No bottleneck by accident (§3a S3):** monitoring/aux machines out of the chain or high capacity.
15. `outputType` matches the product (`continuous` for flows/energy/bulk, `discrete` for countable units).
16. Names trimmed; rules reference sensor/actuator by `id`.

If validation fails, regenerate only the failing SKU/PLC chunk — do not dump the whole plant into one unconstrained prompt.

---

## Mongo dump quirks (do not copy live state)

These are real running documents. Copy **config**, not counters.

| Dump | What to copy | What to ignore |
|---|---|---|
| Sprite `working-plc-logic/sprite.json` | `skuSwitchingMode: daily`; PA `skuDisplayName`; first-PA `Process Start` / last-PA `Process End`; self-buffer flow; string commands `"true"`/`"false"`; `mbpConfig` keys `S1`/`A1`; `data.communicationProtocol: EtherNet/IP` | `currentValue`, `lastUpdated`, `total` / `dailyTotal` / `defects`, `actualTime`, `wipBinCounts` |
| Tire `working-plc-logic/tire.json` | Same PA / `wipBins` / `skuDisplayName` pattern as Sprite; `skuSwitchingMode: total` | same live fields |
| `docu/example.json` | Single PA has **both** Process Start and Process End; `from`/`to`/`randomness` as strings; `skuDisplayName: winter tire` | `currentValue` |
| Grain `grain-cereal-test-example.json` | `linkedActuator: "A1"` on the **array item**; `behaviorType: linked`; `linkFunction: direct`; boolean commands also work | `communicationProtocol: mixed`; empty `mbpConfig` maps; do not emit live counters |

Compact UI draft save omits `wipBins`, `skuData`, `linkedActuator`, `linkFunction`, `timePattern`. Full Commit preserves them. AI output must be the **Commit / running Mongo** shape, not the draft shape.
