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
| `condition.sensor` | sensor **`name`** (UI). Id also works | `s.name` or `s.id` |
| `action.actuator` | actuator **`name`** (UI). Id also works | same |
| `rule.sku` | SKU **`id`** (`"SKU1"`) | **Not used by `evaluate-rules`.** Used by `material-flow` when deriving actuator production threshold. Still set it — UI copy-SKU and threshold logic need it. |
| `rule.plc` | PLC **`id`** or `""` | stored only |
| `inputSources[].processArea` / `outputDestinations[].processArea` | process area **`name`**, or `"System"` for start/end bins | `resolveProcessArea` accepts id or name |
| `mbpConfig.sensors` / `.actuators` keys | `component.id` or `component.name` | Sprite uses `S1` / `A1`. Grain dump often has **empty** maps — runtime still works from the arrays. Always write the maps for Commit/BaSyx. |

Names must match the catalog **exactly** (case and spacing). Unknown names = invalid.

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

Typical pair (same sensor, complementary commands):

- `gt` threshold → `command: "true"`
- `lt` same threshold → `command: "false"`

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

Do not emit per-tag MQTT topics. Do not overwrite `data.productionTime` / `simulationSpeedMultiplier` / `totalProductionTarget` unless asked — `create_vcpps` already set them.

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

Rule `value: 20` is inside S1 range 5–100. Command is only `"true"` / `"false"`.

---

## Validation before accepting model output

1. Every `plcLogic` processArea is a PA **id**; machine is a **name**; sensor/actuator is a name (id also ok).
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
