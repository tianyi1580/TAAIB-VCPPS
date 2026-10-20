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
- **BP:** first sensor is an independent `time-based` / `sinusoidal` signal over its range (rate varies per machine), **not** linked to the actuator its rule drives (the old `linked`+`direct` setup was a self-holding loop with no start condition: A1=0 → S1=0 → OFF rule → A1 stays 0, zero production). Other sensors random; actuators linear/constant. Note: xlsx import has no `timeParams` column, so via xlsx every machine gets rate 1 (still produces); JSON import keeps the per-machine rates.
- **Names:** leading/trailing spaces in PA / machine / sensor / actuator names are trimmed.
- **AMBP:** light MTTF + energy enabled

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
