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
- **Rules:** per machine complementary `gt` / `lt` on sensor0 mid → first actuator `true` / `false` (~564 rules)
- **BP:** first sensor linked to first actuator; others random; actuators linear/constant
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
