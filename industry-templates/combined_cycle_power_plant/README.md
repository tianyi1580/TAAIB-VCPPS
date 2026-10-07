# Combined Cycle Power Plant — SM pack

## Import (recommended)

Plant is large (10 SKUs / ~285 machines). Use **SKU1-only** for PLC Logic Import + Save Final (Mongo BSON ~16 MB risk on full pack):

1. Open the marked Industry Starter plant in **PLC Logic** (same source you exported EMPTY from).
2. **Import Excel/JSON** →  
   `Smart_Manufacturing_Combined_cycle_power_plant_FILLED_SKU1.xlsx`  
   (or `.json`)
3. Walk tabs / **Save Final Configuration**.

Do **not** overwrite the EMPTY files — those stay the AI catalog.

## Full pack (optional)

`*_FILLED.json` / `*_FILLED.xlsx` include all 10 SKUs. Only import if you accept possible Commit/BSON failures (same lesson as Grain).

## What is filled (contract)

- **Flow:** Process Start → sequential machine chain (P1…P46 on SKU1) → Process End  
- **Rules:** per machine complementary `gt` / `lt` on sensor0 mid → first actuator `true` / `false`  
- **BP:** first sensor linked to first actuator; others random; actuators linear/constant  
- **AMBP:** light MTTF + energy enabled  

Regenerate:

```bash
node industry-templates/combined_cycle_power_plant/fill-combined-cycle-empty.js
```

## Files

| File | Role |
|------|------|
| `*_EMPTY.json` / `*_EMPTY.xlsx` | Catalog export (AI / regenerate fill) |
| `*_FILLED_SKU1.*` | **Import this** for runtime |
| `*_FILLED.*` | All SKUs (heavy) |
| `fill-combined-cycle-empty.js` | Regenerator |
