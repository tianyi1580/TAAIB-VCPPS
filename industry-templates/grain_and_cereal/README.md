# Grain and Cereal Manufacturing 2 — SM pack

## Files

| File | Use |
|---|---|
| `Smart_Manufacturing_Grain_and_Cereal_Manufacturing_2_FILLED_SKU1.xlsx` / `.json` | **recommended import**: SKU1 only (~2.3 MB) |
| `Smart_Manufacturing_Grain_and_Cereal_Manufacturing_2_FILLED_SKU2.xlsx` / `.json` | SKU2 only: the line with Secondary Milling and the second "Sifting" area (P8) |
| `Smart_Manufacturing_Grain_and_Cereal_Manufacturing_2_FILLED.xlsx` / `.json` | all 10 SKUs (~26 MB json): too big for one Mongo document / Commit, only if you know you need it |
| `Smart_Manufacturing_Grain_and_Cereal_Manufacturing_2_EMPTY.json` / `.xlsx` | catalog for AI filling (unchanged) |

xlsx and json import to exactly the same configuration (tested field by field).

## Import

1. Open the Grain and Cereal 2 plant in **PLC Logic** (the plant must already contain the catalog: same SKUs, PA ids, machine names, sensor/actuator ids).
2. **Import xlsx/json** → pick `..._FILLED_SKU1.xlsx` (or `_SKU2`, or the `.json`).
3. **Commit / Save**, then start the simulation.

Needs the PLC Logic UI from fix v6 (id-first match). With an older UI the second "Sifting" area (P8) does not get its flows and SKU2 produces nothing.

## What is filled (contract, fix v6)

- Flow: Process Start → source-buffer chain over all machines (sorted by PA id) → Process End.
- Rules: per machine sensor0 > 20 % of its range → A1 `true`, < 10 % → A1 `false` (10–20 % = hysteresis). Sensor/actuator by **id** (names repeat in this catalog).
- BP: sensor0 time-based sinusoidal with one common rate (1) for all machines — independent of A1, no self-loop; other sensors random; actuators linear/constant.
- Capacity: dust collection, air handling, utilities, sanitation, safety, QC analyzers → 10000/h (not throughput-limiting in a real mill); value-adding train as in the catalog, real bottleneck Palletizing 35/h.
- outputType `continuous` on all areas; Process Start 100000; AMBP: MTTF + energy.
- Generic runtime fields: `totalTarget` (= `maximumSimulationVolume`), `additive: true`, `productionUnit: units`; plant-level columns empty (import does not override plant settings).

Expected in the harness (5 s model cycle, speed 10 as on the live document): first output in cycle 0, ≈ 106 units after 300 cycles (= 35/h bottleneck × ≈ 73 % ON time).

Regenerate: `node industry-templates/grain_and_cereal/fill-grain-empty.js` (needs the `xlsx` module; `XLSX_MODULE=/path/to/node_modules/xlsx` if it is not found). The script refuses to write a pack with rule-safety violations (`../_shared/rule-safety.js`).
