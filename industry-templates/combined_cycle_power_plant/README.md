# Combined Cycle Power Plant — SM pack

## Import (full — all 10 SKUs)

1. Open the marked Industry Starter plant in **PLC Logic**.
2. **Import Excel/JSON** →  
   `Smart_Manufacturing_Combined_cycle_power_plant_FILLED.xlsx`  
   (or `Smart_Manufacturing_Combined_cycle_power_plant_FILLED.json`)
3. **Save Final Configuration**.

Do **not** overwrite the EMPTY files — those stay the AI catalog.

FILLED full is ~3.6 MB JSON / ~2.2 MB xlsx (lighter than Grain’s huge packs). Use SKU1-only only if Commit hits Mongo BSON ~16 MB.

## Fallback (SKU1 only)

`*_FILLED_SKU1.*` — CT1 Gross Power only, if full Commit fails.

## What is filled (contract)

- **SKUs:** SKU1–SKU10 (volumes from EMPTY catalog)
- **Flow:** Process Start → sequential machine chain → Process End (per SKU)
- **Rules:** per machine `sensor0 > 20 % of range` → first actuator `true`, `sensor0 < 10 % of range` → `false` (~564 rules). Between 10–20 % no rule fires, so the actuator holds (hysteresis). Rules reference sensor/actuator by **id** (e.g. `P1M1S1` / `P1M1A1`); in the xlsx `Rules` sheet the `sensorName`/`actuatorName` columns therefore hold ids, which the runtime accepts.
- **BP:** first sensor is an independent `time-based` / `sinusoidal` signal over its range (one common rate 1, see v3 below), **not** linked to the actuator its rule drives (the old `linked`+`direct` setup was a self-holding loop with no start condition: A1=0 → S1=0 → OFF rule → A1 stays 0, zero production). Other sensors random; actuators linear/constant. Since v5 the xlsx carries `timeParamsJson`, so xlsx == JSON.
- **Names:** leading/trailing spaces in PA / machine / sensor / actuator names are trimmed.
- **Capacity (v2):** units per hour. Main energy train (CT1/CT2 turbines + generators, exhaust diverters, HRSG1/2, steam turbine, STG, main transformers) stays at the catalog **40/h** = SKU1 daily target 960 / 24 h, so it remains the real bottleneck. Monitoring / control equipment (gas detection zones, weather station, CEMS, SCADA, protection/ESD, sync panel, grid/portfolio nodes, AI console; anything with capacity ≤ 1) → **10000/h**; auxiliary support that sat below the train rate (cooling tower cells 25/h, lube oil, AVR/excitation, startup packages, aux heat exchanger, SCR, MCC/UPS) → **500/h**. Why: the default flow puts every machine in one series chain, so a 1/h gas detector capped the whole plant at ~1 unit per ~1000 cycles (live: material stuck at machine 72 *Gas Detection Zone 1*).
- **Rule sensor rate (v3):** all rule sensors share one sinusoidal rate (`timeParams.rate = 1`, a common plant load profile). The 99 machines form one series chain, so per-machine phases meant the chain was almost never fully ON (~6 units / 1000 cycles); synchronized it is ON ~73 % of the time → ~29 units/h model time (40/h × duty). Requires the material-flow conservation fix (nodered patch `material-flow.js`, fix/material-conservation); without it totals are inflated by phantom production.
- **Expected numbers (5 s model cycle, speed 1):** ~0.04 units per cycle, ~41 units per 1000 cycles. The plant-level `totalProductionTarget` set at Create (live CCPP: 1000) is reached after ~25 000 cycles (~13 days wall clock at the 45 s inject). The daily target 960 (= 40/h × 24 h) is ~73 % reachable (~700/model-day) because machines switch off below 10 % of the sensor range.
- **outputType:** `continuous` on all areas (product = energy). Output accrues every cycle; with `discrete` the first unit needed ~600 cycles to pass 99 chained machines.
- **AMBP:** light MTTF + energy enabled
- **v4 fields (runtime fix v4, needs the v4 Node-RED patches):**
  - `skuData` / `skuProduction`: `productionUnit: "MWh"` on all SKUs; `additive: false` for SKU4–SKU10 (E4–E10 are derived/aggregate signals, not added to the plant total); `totalTarget` = SKU volume (SKU1 28 800, SKU2/3 960, SKU4/5/6/8 2 880; SKU7/9/10 volume 0 -> no `totalTarget`, legacy `maximumSimulationVolume` 1 440 applies).
  - `Process Start` capacity 100 000 (fuel supply for a whole 30-day run). `Process End` stays 10 000 and is dispatched to `finishedArchive` when full (no stall).
  - xlsx or JSON: with the PLC Logic UI from fix v5/v6 both import the same configuration (the UI reads the `totalTarget` / `additive` / `productionUnit` columns). Only an older UI ignores these xlsx columns → then use JSON.
  - Plant `totalProductionTarget` (live CCPP: 1000) now really stops the simulation (status `stopped`, `stopReason`). Set it to `0`/empty to run on per-SKU targets, or to the plant figure you want (e.g. 86 400 MWh = 120 MW × 24 h × 30 d).
  - With v4 and no `cycleTimeSeconds`, model time per cycle = measured inject interval (live: 45 s), i.e. ~9× more MWh per cycle than with the old fixed 5 s. Set `cycleTimeSource: "fixed"` in vCPPS data to keep 5 s.

Regenerate:

```bash
node industry-templates/combined_cycle_power_plant/fill-combined-cycle-empty.js
```

## Files

| File | Role |
|------|------|
| `*_EMPTY.json` / `*_EMPTY.xlsx` | Catalog (AI / regenerate fill) |
| `*_FILLED.xlsx` / `*_FILLED.json` | **Import this (full plant)** |
| `*_FILLED_SKU1.*` | Fallback if BSON blows up |
| `fill-combined-cycle-empty.js` | Regenerator |

## v5: optional runtime columns

The FILLED json/xlsx carry the generic runtime fields (any simulation): per SKU `totalTarget`
(= `maximumSimulationVolume`, the runtime fallback anyway), `additive` (`true` unless a SKU is derived),
`productionUnit`; optional per-destination `share` and plant-level `totalProductionTarget` /
`cycleTimeSeconds` / `cycleTimeSource` (left empty = plant settings unchanged). The xlsx uses the same
optional columns as the PLC Logic UI export (`../_shared/sm-pack-workbook.js`), so xlsx and json import to
the same configuration. Old xlsx files without these columns still import exactly as before.
