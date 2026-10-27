# Tire line (101010)

- `Smart_Manufacturing_Tire_Line_101010.json` / `.xlsx` – FILLED pack (PLC Logic → Import), 2 SKUs, 4 machines per SKU. xlsx == json.
- `*_EMPTY.json` / `.xlsx` – empty catalog for AI filling (unchanged).

## fix v6: rule safety

The authored pack produced nothing: Tire Builder's rule sensor `Ply Tension` (100–150) was linked `direct` to `Bead Clamp` (0–1), the actuator the same rules drive (self-loop) and `gte 120` could never be reached (the sensor read 0–1). Now every rule sensor is an independent time-based sinusoidal signal (common rate 1), ON `gt` 20 % / OFF `lt` 10 % of range, sensor/actuator by id. Capacities unchanged: Compound Mixer 120/h, Tire Builder 80/h, Curing Press 60/h (bottleneck = 1440/day), Inspection 100/h; `discrete` (tyres are counted).

Expected in the harness (5 s cycle): first tyre around cycle 31, 14 tyres after 400 cycles; at the live 45 s cycle roughly 25–30 tyres per hour.

Regenerate (idempotent, rewrites the json in place and writes the xlsx; refuses to write if a rule is unsafe):

```
node industry-templates/tire_line/fill-tire-line.js
```

`../_shared/pack-json-to-xlsx.js <pack.json>` still converts any pack json to the xlsx layout.
