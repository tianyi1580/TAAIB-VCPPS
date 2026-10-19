# Automated Beverage Bottling Line — SM pack

## Import

1. Open the marked Industry Starter plant in PLC Logic  
2. **Import xlsx/json** →  
   `Smart_Manufacturing_Automated_Beverage_Bottling_Line_FILLED.xlsx`  
   (or `.json`)  
3. Commit / Save  

Do **not** overwrite the EMPTY xlsx — that is the catalog for AI.

## What is filled (contract)

- **SKUs:** SKU1 still water 500ml, SKU2 sparkling water 500ml (`total`, protocol `OPC-UA`)
- **Flow:** Process Start → Rotary Rinser → Linear Gravity Filler → High-Torque Capper → Process End (source-buffer)
- **Rules:** 12 — per machine: first sensor `> 20 %` of its range → first actuator `true`, `< 10 %` → `false` (10–20 % = hysteresis). Sensor/actuator referenced by **id**; in the xlsx `Rules` sheet the `sensorName`/`actuatorName` columns therefore hold ids (runtime accepts them).
- **BP:** the rule sensor (first sensor of each machine) is an independent `time-based` / `sinusoidal` signal, **never linked to the actuator its rule drives**. Before, Rotary Rinser and High-Torque Capper had `Proximity Sensors` linked `direct` to their own actuator: valve 0 → sensor 0 → OFF rule → valve stays 0, so nothing was ever produced (and the rinser valve max 5 could never reach the old `gt 25` threshold). Other proximity/switch sensors may be linked (no rule uses them); level sensors sinusoidal; actuators linear. xlsx import has no `timeParams` column, so via xlsx every sensor gets rate 1 (still produces).
- **Names:** leading/trailing spaces trimmed.
- **AMBP:** rinser/filler liquidFlow; filler/capper quality+energy; capper mttf

Regenerate: `node industry-templates/automated_bevarage_bottling_line/fill-beverage-empty.js`
